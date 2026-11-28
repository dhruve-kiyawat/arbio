/**
 * Truth-Reconciled LangChain RAG Pipeline (MongoDB Vector DB + Layer 3 Quarantine Filter)
 *
 * Solves the exact root cause of Arbio's Auto-Reply factual errors:
 *   - Naive MongoDB Vector RAG retrieves semantic matches from `knowledge.json` (e.g. for S09
 *     "internet is down", it returns stale 2025 `kne-4ce8284acf81` saying "Vodafone Station").
 *   - Truth-Reconciled RAG wraps the exact same MongoDB Vector Store with Layer 3's
 *     Deterministic Context Compiler:
 *       1. Identifies every QUARANTINED knowledge document ID from `CompiledGuestContext`.
 *       2. Strips quarantined vector chunks BEFORE they reach the LangChain prompt.
 *       3. Injects Trust Rank 1-3 structured ground truth (live `wifiDetails` FRITZ!Box,
 *          `equipment.status === 'out_of_order'`, `maxPetsAllowed: 0`, linked ops emails)
 *          at the top of the retrieved context!
 */

import { OpsDatabase } from '../db/database.js';
import { MongoVectorStoreAdapter } from '../db/mongoVectorStore.js';
import { compileGuestContext } from '../engine/contextCompiler.js';
import { AI_CONFIG } from '../../shared/config.js';
import { logEvent } from '../engine/logger.js';
import type { RagComparisonResult } from '../../shared/types.js';

export async function runTruthReconciledRag(params: {
  opsDb: OpsDatabase;
  vectorStore: MongoVectorStoreAdapter;
  reservationResourceId: string;
  query: string;
  currentTime: string;
}): Promise<RagComparisonResult> {
  const ctx = compileGuestContext(params.opsDb, params.reservationResourceId, params.currentTime);
  const lineage = [
    ctx.unit.cityResourceId,
    ctx.unit.propertyResourceId,
    ctx.unit.buildingResourceId,
    ctx.unit.unitResourceId,
  ].filter(Boolean);

  // Ensure vector store reflects latest SQLite knowledge state (e.g. after 1-click Self-Heal KB!)
  await params.vectorStore.syncFromOpsDb(params.opsDb);

  // 1. Naive Vector Search (how Arbio's current RAG works: semantic search over knowledge.json only)
  const rawKnowledgeHits = await params.vectorStore.semanticSearch({
    query: params.query,
    lineageResourceIds: lineage,
    sourceTypes: ['knowledge'],
    topK: 4,
  });

  // Lookup quarantine map from Layer 3's Deterministic Context Compiler
  const quarantineMap = new Map<string, string>();
  for (const f of ctx.factLedger) {
    if (f.quarantined) {
      quarantineMap.set(f.sourceId, f.quarantineReason || 'Contradicted by higher-trust structured source');
    }
  }

  const naiveVectorHits = rawKnowledgeHits.map((h) => {
    const qReason = quarantineMap.get(h.doc.documentId);
    return {
      documentId: h.doc.documentId,
      title: h.doc.title,
      score: h.score,
      sourceType: h.doc.sourceType,
      snippet: h.doc.content.replace(/\n/g, ' ').slice(0, 180),
      quarantined: Boolean(qReason),
      quarantineReason: qReason,
    };
  });

  // 2. Truth-Reconciled Retrieval:
  //    Inject Trust Rank 1-3 authoritative facts FIRST + keep ONLY non-quarantined vector hits!
  const reconciledSafeHits: RagComparisonResult['reconciledSafeHits'] = [];
  const qLower = params.query.toLowerCase();

  // Rank 1-3 structured injections matched by query topic
  if (ctx.unit.wifiDetails && /wifi|wlan|internet|router|fiber|network|call/.test(qLower)) {
    reconciledSafeHits.push({
      documentId: `${ctx.unit.unitResourceId}:wifiDetails`,
      title: `Authoritative Unit Wi-Fi (${ctx.unit.name})`,
      score: 1.0,
      trustRank: 3,
      sourceType: 'unit_structured',
      snippet: `SSID: ${ctx.unit.wifiDetails.ssid} | Password: ${ctx.unit.wifiDetails.password} | Router: ${ctx.unit.wifiDetails.instructions || ctx.unit.wifiDetails.routerLocation}`,
    });
  }

  for (const eq of ctx.unit.degradedAmenities) {
    if (qLower.includes('wash') || qLower.includes('laundry') || qLower.includes(eq.name.toLowerCase())) {
      reconciledSafeHits.push({
        documentId: eq.resourceId,
        title: `Live Equipment Status: ${eq.name} [${eq.status.toUpperCase()}]`,
        score: 1.0,
        trustRank: 1,
        sourceType: 'unit_structured',
        snippet: `${eq.name} is ${eq.status}: ${eq.statusNote || 'Not available'}`,
      });
    }
  }

  if (/dog|hund|pet|haustier/.test(qLower)) {
    reconciledSafeHits.push({
      documentId: `${ctx.unit.unitResourceId}:maxPetsAllowed`,
      title: `Structured Unit Pet Policy (${ctx.unit.name})`,
      score: 1.0,
      trustRank: 1,
      sourceType: 'unit_structured',
      snippet: `maxPetsAllowed = ${ctx.unit.maxPetsAllowed} (overrides any conflicting OTA "pets on request" text).`,
    });
  }

  // Inject entity-linked Rank 2 ops emails retrieved via semantic search
  const emailHits = await params.vectorStore.semanticSearch({
    query: params.query,
    lineageResourceIds: lineage,
    sourceTypes: ['email'],
    topK: 2,
  });
  for (const eh of emailHits) {
    if (eh.score > 0.05) {
      reconciledSafeHits.push({
        documentId: eh.doc.documentId,
        title: eh.doc.title,
        score: eh.score,
        trustRank: 2,
        sourceType: 'email',
        snippet: eh.doc.content.replace(/\n/g, ' ').slice(0, 180),
      });
    }
  }

  // Append ONLY non-quarantined knowledge hits
  for (const hit of naiveVectorHits) {
    if (!hit.quarantined) {
      reconciledSafeHits.push({
        documentId: hit.documentId,
        title: hit.title,
        score: hit.score,
        trustRank: 4,
        sourceType: 'knowledge',
        snippet: hit.snippet,
      });
    }
  }

  const quarantinedCount = naiveVectorHits.filter((h) => h.quarantined).length;

  logEvent('info', 'rag_pipeline', 'truth_reconciled_retrieval', {
    reservationResourceId: params.reservationResourceId,
    vectorBackend: params.vectorStore.usingLiveMongo ? 'mongodb_atlas_vector' : 'mongodb_compatible_local_vector',
    embeddingModel: params.vectorStore.embeddingModelUsed,
    naiveHitCount: naiveVectorHits.length,
    quarantinedCount,
    safeHitCount: reconciledSafeHits.length,
    langSmithProject: AI_CONFIG.langSmith.enabled ? AI_CONFIG.langSmith.project : 'local_trace',
  });

  return {
    query: params.query,
    reservationResourceId: params.reservationResourceId,
    unitResourceId: ctx.unit.unitResourceId,
    vectorBackend: params.vectorStore.usingLiveMongo ? 'mongodb_atlas_vector' : 'mongodb_compatible_local_vector',
    embeddingModel: params.vectorStore.embeddingModelUsed,
    naiveVectorHits,
    reconciledSafeHits,
    quarantinedCount,
    langSmithTraceUrl: AI_CONFIG.langSmith.enabled
      ? `https://smith.langchain.com/o/default/projects/p/${AI_CONFIG.langSmith.project}`
      : null,
  };
}
