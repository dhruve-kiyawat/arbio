/**
 * MongoDB Vector DB Store Adapter (Arbio AI Stack Alignment)
 *
 * Matches Arbio's RAG pipeline using MongoDB Vector DB for semantic search over
 * `knowledge.json`, unit profiles, and entity-linked emails.
 *
 * Execution modes:
 *   1. Live MongoDB (`MONGODB_URI` set): Persists embedded documents into MongoDB
 *      and runs `$vectorSearch` (Atlas) with automatic fallback to MongoDB cosine search.
 *   2. Zero-setup Local Mode (default): Runs the exact same MongoDB-compatible vector
 *      document index in-memory using Gemini Embeddings (`@langchain/google-genai`
 *      `text-embedding-004`) when `GEMINI_API_KEY` is present, or deterministic
 *      hashed n-gram cosine vectors in offline/test mode.
 */

import { MongoClient } from 'mongodb';
import { GoogleGenerativeAIEmbeddings } from '@langchain/google-genai';
import { AI_CONFIG, STORAGE_CONFIG } from '../../shared/config.js';
import { OpsDatabase } from './database.js';
import { logEvent } from '../engine/logger.js';

export interface VectorKnowledgeDoc {
  documentId: string;
  sourceType: 'knowledge' | 'unit_structured' | 'email';
  title: string;
  content: string;
  linkedResourceIds: string[];
  aiEligible: boolean;
  createdAt: string;
  embedding: number[];
}

export interface VectorSearchHit {
  doc: VectorKnowledgeDoc;
  score: number;
}

const LOCAL_DIM = 128;

const DOMAIN_SYNONYM_BUCKETS: Array<{ idx: number; rx: RegExp }> = [
  { idx: 0, rx: /^(?:wifi|wlan|internet|router|fiber|fibre|vodafone|fritz|fritzbox|network|netzwerk|ssid|broadband)/ },
  { idx: 1, rx: /^(?:wash|laundry|dryer|lavadora|waschmaschine|trockner|dishwasher|spülmaschine|geschirrspüler|defekt)/ },
  { idx: 2, rx: /^(?:heat|heizung|boiler|therme|gastherme|warmwasser|cold|hot|water|shower|radiator|f28|f29|f22|f75)/ },
  { idx: 3, rx: /^(?:lock|keypad|code|door|key|keybox|battery|batterie|türcode|tür|schlüssel|access|kiosk|trafik|locker|pickup|pin)/ },
  { idx: 4, rx: /^(?:dog|hund|pet|haustier|cat|katze|perro|chien|cane)/ },
  { idx: 5, rx: /^(?:mould|mold|schimmel|asthma|damp|feucht|bathroom|ventilat|lüften|dehumidif)/ },
  { idx: 6, rx: /^(?:smoke|rauch|detector|melder|rauchmelder|beep|piep|alarm|fire|feuer|gas|notfall)/ },
  { idx: 7, rx: /^(?:bed|bug|bite|pest|mattress|wanze|bettwanze|punaise|itch|juck|insect)/ },
  { idx: 8, rx: /^(?:park|garage|remote|fernbedienung|parcheggio|car|auto)/ },
  { idx: 9, rx: /^(?:luggage|bag|gepäck|sunday|sonntag|pharmacy|apotheke|supermarket|supermarkt|supermärkte|grocer|shop|späti|billa|spar|geschäfte|wien|vienna)/ },
  { idx: 10, rx: /^(?:noise|lärm|party|music|musik|quiet|ruhe|ruhezeiten|terrace|terrasse|dachterrasse|polizei|police|hausordnung|rule|rules|elevator|aufzug|lift)/ },
];

/** Deterministic normalized bag-of-words + multilingual domain-stem vector for zero-quota offline & unit-test cosine search. */
export function deterministicEmbed(text: string): number[] {
  const vec = new Array<number>(LOCAL_DIM).fill(0);
  const normalized = text
    .toLowerCase()
    .replace(/\bwi[-\s]?fi\b/g, 'wifi')
    .replace(/\bf[\.\s]?(28|29|22|75)\b/g, 'f$1')
    .replace(/\bfritz!?\s*box\b/g, 'fritzbox')
    .replace(/\bkey[-\s]?box\b/g, 'keybox')
    .replace(/\bcheck[-\s]?in\b/g, 'checkin')
    .replace(/\bcheck[-\s]?out\b/g, 'checkout')
    .replace(/\btuercode\b/g, 'türcode')
    .replace(/\blaerm\b/g, 'lärm');

  const tokens = normalized
    .replace(/[^a-z0-9äöüß+#]+/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2);

  for (const tok of tokens) {
    let h = 2166136261;
    for (let i = 0; i < tok.length; i++) {
      h ^= tok.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    const idx = Math.abs(h) % LOCAL_DIM;
    vec[idx] += 1;

    // Stem/multilingual domain synonym boosts for clean semantic recall offline
    for (const bucket of DOMAIN_SYNONYM_BUCKETS) {
      if (bucket.rx.test(tok)) {
        vec[bucket.idx] += 1.5;
      }
    }
  }

  const norm = Math.sqrt(vec.reduce((sum, x) => sum + x * x, 0)) || 1;
  return vec.map((x) => x / norm);
}

export function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

export class MongoVectorStoreAdapter {
  private client: MongoClient | null = null;
  private localDocs: VectorKnowledgeDoc[] = [];
  private embedder: GoogleGenerativeAIEmbeddings | null = null;
  public usingLiveMongo = false;
  public embeddingModelUsed = 'deterministic-cosine-128d';

  private initEmbedder(): GoogleGenerativeAIEmbeddings | null {
    if (this.embedder) return this.embedder;
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey || process.env.VITEST === 'true') return null;
    this.embedder = new GoogleGenerativeAIEmbeddings({
      apiKey,
      modelName: AI_CONFIG.embeddingModel,
    });
    this.embeddingModelUsed = AI_CONFIG.embeddingModel;
    return this.embedder;
  }

  private async embedText(text: string): Promise<number[]> {
    const emb = this.initEmbedder();
    if (emb) {
      try {
        const vector = await emb.embedQuery(text);
        if (vector && vector.length > 0) return vector;
      } catch (err: any) {
        logEvent('warn', 'mongo_vector', 'gemini_embed_fallback', {
          error: String(err?.message || err).slice(0, 120),
        });
      }
    }
    this.embeddingModelUsed = 'deterministic-cosine-128d';
    return deterministicEmbed(text);
  }

  public async connectIfConfigured(): Promise<boolean> {
    if (!STORAGE_CONFIG.mongodbUri) return false;
    try {
      this.client = new MongoClient(STORAGE_CONFIG.mongodbUri);
      await this.client.connect();
      this.usingLiveMongo = true;
      logEvent('info', 'mongo_vector', 'connected', {
        db: STORAGE_CONFIG.mongodbDbName,
        collection: STORAGE_CONFIG.mongodbVectorCollection,
      });
      return true;
    } catch (err: any) {
      logEvent('warn', 'mongo_vector', 'connect_failed_local_fallback', {
        error: String(err?.message || err).slice(0, 140),
      });
      this.client = null;
      this.usingLiveMongo = false;
      return false;
    }
  }

  /**
   * Indexes all published `knowledge_entries` and entity-linked `emails` from OpsDatabase into
   * MongoDB Vector DB (or MongoDB-compatible local vector store).
   */
  public async syncFromOpsDb(opsDb: OpsDatabase): Promise<number> {
    const db = opsDb.db;
    const knowledgeRows = db.prepare('SELECT * FROM knowledge_entries').all() as Array<Record<string, any>>;
    const docs: VectorKnowledgeDoc[] = [];

    for (const k of knowledgeRows) {
      if (k.status && String(k.status).toLowerCase() !== 'published') continue;
      const links = JSON.parse(k.links_json as string) as Array<{ resourceId: string }>;
      const content = `${k.title}\n${k.body_markdown}`;
      docs.push({
        documentId: k.resource_id as string,
        sourceType: 'knowledge',
        title: k.title as string,
        content,
        linkedResourceIds: links.map((l) => l.resourceId),
        aiEligible: Boolean(k.ai_eligible),
        createdAt: k.created_at as string,
        embedding: await this.embedText(content),
      });
    }

    const emailRows = db.prepare('SELECT * FROM emails').all() as Array<Record<string, any>>;
    for (const e of emailRows) {
      if (!e.resolved_location_id) continue;
      const content = `${e.subject}\n${e.parsed_summary}\n${e.body}`;
      docs.push({
        documentId: e.id as string,
        sourceType: 'email',
        title: `Email: ${e.subject}`,
        content,
        linkedResourceIds: [e.resolved_location_id as string],
        aiEligible: true,
        createdAt: e.received_at as string,
        embedding: await this.embedText(content),
      });
    }

    this.localDocs = docs;

    if (this.usingLiveMongo && this.client) {
      try {
        const col = this.client
          .db(STORAGE_CONFIG.mongodbDbName)
          .collection(STORAGE_CONFIG.mongodbVectorCollection);
        await col.deleteMany({});
        if (docs.length > 0) {
          await col.insertMany(docs.map((d) => ({ _id: d.documentId as any, ...d })));
        }
      } catch (err: any) {
        logEvent('warn', 'mongo_vector', 'mongo_upsert_failed', { error: String(err?.message || err).slice(0, 120) });
      }
    }

    return docs.length;
  }

  /**
   * Executes semantic vector search scoped to the unit's 4-level lineage
   * (city, property, building, unit), mirroring MongoDB Atlas `$vectorSearch` pre-filtering.
   * Enforces `aiEligible === true` by default and strips zero-similarity padding hits.
   */
  public async semanticSearch(params: {
    query: string;
    lineageResourceIds: string[];
    sourceTypes?: Array<VectorKnowledgeDoc['sourceType']>;
    topK?: number;
    includeNonAiEligible?: boolean;
  }): Promise<VectorSearchHit[]> {
    const topK = params.topK ?? 5;
    const includeNonAiEligible = params.includeNonAiEligible ?? false;
    const queryVec = await this.embedText(params.query);
    const lineageSet = new Set(params.lineageResourceIds);

    // Attempt native MongoDB Atlas $vectorSearch when connected to Atlas
    if (this.usingLiveMongo && this.client) {
      try {
        const col = this.client
          .db(STORAGE_CONFIG.mongodbDbName)
          .collection(STORAGE_CONFIG.mongodbVectorCollection);
        const filter: Record<string, unknown> = {
          linkedResourceIds: { $in: params.lineageResourceIds },
        };
        if (!includeNonAiEligible) {
          filter.aiEligible = true;
        }
        if (params.sourceTypes && params.sourceTypes.length > 0) {
          filter.sourceType = { $in: params.sourceTypes };
        }
        const pipeline = [
          {
            $vectorSearch: {
              index: STORAGE_CONFIG.mongodbVectorIndex,
              path: 'embedding',
              queryVector: queryVec,
              numCandidates: 30,
              limit: topK,
              filter,
            },
          },
          { $addFields: { score: { $meta: 'vectorSearchScore' } } },
        ];
        const atlasDocs = await col.aggregate(pipeline).toArray();
        if (atlasDocs.length > 0) {
          return atlasDocs
            .map((d: any) => ({
              doc: d as VectorKnowledgeDoc,
              score: Number(d.score || 0),
            }))
            .filter((h) => h.score > 0);
        }
      } catch {
        // Local MongoDB 7 without Atlas Search index falls through smoothly to cosine similarity
      }
    }

    const candidates = this.localDocs.filter((d) => {
      if (!includeNonAiEligible && !d.aiEligible) return false;
      if (params.sourceTypes && !params.sourceTypes.includes(d.sourceType)) return false;
      if (d.linkedResourceIds.length === 0) return false;
      return d.linkedResourceIds.some((id) => lineageSet.has(id));
    });

    const scored = candidates
      .map((doc) => ({
        doc,
        score: Number(cosineSimilarity(queryVec, doc.embedding).toFixed(4)),
      }))
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, topK);

    return scored;
  }

  public async close(): Promise<void> {
    if (this.client) {
      await this.client.close();
      this.client = null;
      this.usingLiveMongo = false;
    }
  }
}
