/**
 * Truth-Reconciled LangChain RAG Pipeline (MongoDB Vector DB + Layer 3 Quarantine Filter)
 *
 * Solves the exact root cause of Arbio's Auto-Reply factual errors:
 *   - Naive MongoDB Vector RAG retrieves semantic matches from `knowledge.json` (e.g. for S09
 *     "internet is down", it returns stale 2025 `kne-4ce8284acf81` saying "Vodafone Station").
 *   - Truth-Reconciled RAG wraps the exact same MongoDB Vector Store with Layer 3's
 *     Deterministic Context Compiler:
 *       1. Identifies every QUARANTINED and INTERNAL-ONLY knowledge document ID from `CompiledGuestContext`.
 *       2. Enforces stay-window gating (`computeStayWindow`) so cleartext Wi-Fi passwords & door codes
 *          are NEVER returned outside an active stay window.
 *       3. Strips quarantined, non-AI-eligible, and internal-only vector chunks BEFORE they reach the prompt.
 *       4. Injects Trust Rank 1-3 guest-safe structured ground truth (live `wifiDetails` FRITZ!Box,
 *          `equipment.status === 'out_of_order'`, `maxPetsAllowed: 0`, live lock status, guest-safe incidents)
 *          at the top of the retrieved context!
 */

import { OpsDatabase } from '../db/database.js';
import { MongoVectorStoreAdapter } from '../db/mongoVectorStore.js';
import { compileGuestContext, computeStayWindow, sanitizeGuestKbMarkdown } from '../engine/contextCompiler.js';
import { AI_CONFIG } from '../../shared/config.js';
import { logEvent } from '../engine/logger.js';
import type { RagComparisonResult } from '../../shared/types.js';

const AMENITY_QUERY_SYNONYMS: Array<{ canonical: RegExp; query: RegExp }> = [
  {
    canonical: /washing|washer|laundry/i,
    query: /\b(washing\s*machine|washer|washing|laundry|lavadora|waschmaschine|w[äa]sche|lave[- ]linge|lavatrice|ropa)\b/i,
  },
  {
    canonical: /dish\s*wash/i,
    query: /\b(dish\s*washer|sp[üu]lmaschine|geschirrsp[üu]ler|lavavajillas|lave[- ]vaisselle|lavastoviglie)\b/i,
  },
  {
    canonical: /dryer/i,
    query: /\b(dryer|trockner|secadora|s[èe]che[- ]linge|asciugatrice)\b/i,
  },
  {
    canonical: /air\s*cond|\bac\b/i,
    query: /\b(air\s*conditioning|air\s*con|ac|klimaanlage|aire\s*acondicionado|climatisation)\b/i,
  },
  {
    canonical: /\btv\b|television/i,
    query: /\b(tv|television|fernseher|televisor)\b/i,
  },
  {
    canonical: /coffee|nespresso/i,
    query: /\b(coffee|nespresso|kaffee|caf[eé])\b/i,
  },
  {
    canonical: /dehumidif/i,
    query: /\b(dehumidif|entfeuchter|deshumidificador)\b/i,
  },
];

function matchesDegradedAmenityQuery(amenityName: string, qLower: string): boolean {
  const eqLower = amenityName.toLowerCase();
  if (qLower.includes(eqLower)) return true;
  for (const syn of AMENITY_QUERY_SYNONYMS) {
    if (syn.canonical.test(eqLower) && syn.query.test(qLower)) {
      return true;
    }
  }
  return false;
}

const WIFI_QUERY_RX =
  /(?:wi-?fi|wlan|internet|router|fiber|fibre|network|netzwerk|fritz!?box|fritz|vodafone|ssid|broadband|passwor[td])/i;

const PET_QUERY_RX =
  /\b(dogs?|hunde?|pets?|haustiere?|cats?|katzen?|perros?|mascotas?|chiens?|animaux|cani|animali)\b/i;

const ACCESS_QUERY_RX =
  /(?:lock|keypad|door\s*code|t[üu]rcode|tuercode|t[üu]r|schl[üu]ssel|access|entry|check[- ]?in|battery|batterie|blinks?\s+red|key\s*box|kiosk|trafik|code)/i;

export async function runTruthReconciledRag(params: {
  opsDb: OpsDatabase;
  vectorStore: MongoVectorStoreAdapter;
  reservationResourceId: string;
  query: string;
  currentTime: string;
}): Promise<RagComparisonResult> {
  const ctx = compileGuestContext(params.opsDb, params.reservationResourceId, params.currentTime);
  const accessCodeRows = params.opsDb.db
    .prepare('SELECT valid_from, valid_until FROM access_codes WHERE reservation_resource_id = ?')
    .all(params.reservationResourceId) as Array<{ valid_from: string; valid_until: string }>;
  const stayWindow = computeStayWindow(ctx.reservation, accessCodeRows, params.currentTime);

  const lineage = [
    ctx.unit.cityResourceId,
    ctx.unit.propertyResourceId,
    ctx.unit.buildingResourceId,
    ctx.unit.unitResourceId,
  ].filter(Boolean);

  // Ensure vector store reflects latest SQLite knowledge state (e.g. after 1-click Self-Heal KB!)
  await params.vectorStore.syncFromOpsDb(params.opsDb);

  // 1. Naive Vector Search (how Arbio's legacy RAG works: semantic search over knowledge.json only)
  const rawKnowledgeHits = await params.vectorStore.semanticSearch({
    query: params.query,
    lineageResourceIds: lineage,
    sourceTypes: ['knowledge'],
    topK: 4,
  });

  // Lookup quarantine, internal-only & sanitized content maps from Layer 3's Deterministic Context Compiler
  const quarantineMap = new Map<string, string>();
  const internalOnlySet = new Set<string>();
  const factBodyById = new Map<string, string>();
  for (const f of ctx.factLedger) {
    if (f.quarantined) {
      quarantineMap.set(f.sourceId, f.quarantineReason || 'Contradicted by higher-trust structured source');
    }
    if (f.internalOnly) {
      internalOnlySet.add(f.sourceId);
    }
    if (f.sourceType === 'knowledge' && f.value && typeof f.value === 'object') {
      const val = f.value as { bodyMarkdown?: string };
      if (typeof val.bodyMarkdown === 'string') {
        factBodyById.set(f.sourceId, val.bodyMarkdown);
      }
    }
  }

  const rawContentById = new Map<string, string>(rawKnowledgeHits.map((h) => [h.doc.documentId, h.doc.content]));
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
  //    Inject Trust Rank 1-3 authoritative guest-safe facts FIRST + keep ONLY non-quarantined, non-internal vector hits!
  const reconciledSafeHits: RagComparisonResult['reconciledSafeHits'] = [];
  const qLower = params.query.toLowerCase();

  // Check if the query explicitly mentions an outdated SSID from a quarantined stale Wi-Fi KB (e.g. "Kanalblick-12")
  // Never rely on property-name collision in vector buckets (so "Kanalblick garage" never leaks Wi-Fi credentials!).
  const quarantinedStaleWifiHit = ctx.conflicts.some((c) => {
    if (c.category !== 'stale_wifi_knowledge') return false;
    const kbText = factBodyById.get(c.conflictingSourceId) || rawContentById.get(c.conflictingSourceId) || '';
    const ssidMatches = Array.from(kbText.matchAll(/(?:wlan|wi-?fi|ssid)\s*[:=]\s*\*?\*?([a-z0-9][a-z0-9._-]{2,})/gi));
    return ssidMatches.some((m) => qLower.includes(m[1].toLowerCase()));
  });

  // Rank 3 Wi-Fi injection — STRICTLY gated by stay window (`ctx.unit.wifiDetails` is null outside stay window!)
  if (stayWindow.canAccessCredentials && ctx.unit.wifiDetails && (WIFI_QUERY_RX.test(qLower) || quarantinedStaleWifiHit)) {
    reconciledSafeHits.push({
      documentId: `${ctx.unit.unitResourceId}:wifiDetails`,
      title: `Authoritative Unit Wi-Fi (${ctx.unit.name})`,
      score: 1.0,
      trustRank: 3,
      sourceType: 'unit_structured',
      snippet: `SSID: ${ctx.unit.wifiDetails.ssid} | Password: ${ctx.unit.wifiDetails.password} | Router: ${ctx.unit.wifiDetails.instructions || ctx.unit.wifiDetails.routerLocation}`,
    });
  }

  // Rank 1 Degraded amenity injection — matched per amenity with multilingual synonyms (zero unrelated leakage!)
  for (const eq of ctx.unit.degradedAmenities) {
    if (matchesDegradedAmenityQuery(eq.name, qLower)) {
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

  // Rank 1 Structured pet policy injection
  if (PET_QUERY_RX.test(qLower)) {
    reconciledSafeHits.push({
      documentId: `${ctx.unit.unitResourceId}:maxPetsAllowed`,
      title: `Structured Unit Pet Policy (${ctx.unit.name})`,
      score: 1.0,
      trustRank: 1,
      sourceType: 'unit_structured',
      snippet: `maxPetsAllowed = ${ctx.unit.maxPetsAllowed} (overrides any conflicting OTA "pets on request" text).`,
    });
  }

  // Rank 1 Live smart-lock telemetry & guest-safe door-code rotation info (NEVER exposes backup keybox codes or codes outside stay window!)
  if (ACCESS_QUERY_RX.test(qLower)) {
    for (const lock of ctx.unit.locks) {
      reconciledSafeHits.push({
        documentId: lock.resourceId,
        title: `Live Smart Lock Telemetry: ${lock.name}`,
        score: 0.95,
        trustRank: 1,
        sourceType: 'telemetry',
        snippet: `Lock "${lock.name}" state: ${lock.lockState || 'unknown'}${lock.batteryLevel !== null ? ` (battery ${lock.batteryLevel}%)` : ''}.`,
      });
    }

    // Only include sanitized door-code rotation notice when inside stay window AND stay spans effectiveDate!
    if (stayWindow.canAccessCredentials) {
      const doorEmail = params.opsDb.db
        .prepare(
          `SELECT id, received_at, raw_json FROM emails
           WHERE parsed_category = 'door_code_change'
             AND resolved_location_id IN (${lineage.map(() => '?').join(',')})
           ORDER BY received_at DESC LIMIT 1`
        )
        .get(...lineage) as { id: string; received_at: string; raw_json: string } | undefined;

      if (doorEmail) {
        const meta = JSON.parse(doorEmail.raw_json)?.extractedMetadata || {};
        const effDate = String(meta.effectiveDate || '');
        const newCode = String(meta.newCode || '');
        if (newCode && (!effDate || ctx.reservation.departureDate >= effDate)) {
          reconciledSafeHits.push({
            documentId: doorEmail.id,
            title: `Scheduled Building Door Code Update (${ctx.unit.buildingName})`,
            score: 0.98,
            trustRank: 2,
            sourceType: 'email',
            snippet: `Building entrance code changes to ${newCode} starting ${effDate || 'soon'} 00:00.`,
          });
        }
      }
    }
  }

  // Append ONLY non-quarantined, non-internal, AI-eligible knowledge hits with guest-safe sanitized snippets!
  for (const hit of naiveVectorHits) {
    if (!hit.quarantined && !internalOnlySet.has(hit.documentId)) {
      const rawContent = rawContentById.get(hit.documentId) || hit.snippet;
      const sanitizedSnippet = sanitizeGuestKbMarkdown(rawContent).replace(/\n/g, ' ').slice(0, 180);
      if (sanitizedSnippet) {
        reconciledSafeHits.push({
          documentId: hit.documentId,
          title: hit.title,
          score: hit.score,
          trustRank: 4,
          sourceType: 'knowledge',
          snippet: sanitizedSnippet,
        });
      }
    }
  }

  const quarantinedCount = naiveVectorHits.filter((h) => h.quarantined).length;

  logEvent('info', 'rag_pipeline', 'truth_reconciled_retrieval', {
    reservationResourceId: params.reservationResourceId,
    stayWindowPhase: stayWindow.phase,
    vectorBackend: params.vectorStore.usingLiveMongo ? 'mongodb_atlas_vector' : 'mongodb_compatible_local_vector',
    embeddingModel: params.vectorStore.embeddingModelUsed,
    naiveHitCount: naiveVectorHits.length,
    quarantinedCount,
    internalFilteredCount: naiveVectorHits.filter((h) => !h.quarantined && internalOnlySet.has(h.documentId)).length,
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
