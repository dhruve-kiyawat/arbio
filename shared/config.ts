/**
 * Central Configuration — Arbio Ops Brain (Layer 3 Control Plane)
 *
 * Holds all model identifiers, operational SLA thresholds, authority budget limits,
 * and snapshot metadata in one place so policy and AI model tuning require zero hunting
 * across source files.
 */

export const SNAPSHOT_TIME_ISO = '2026-11-28T10:00:00+01:00';
export const DEFAULT_TIMEZONE = 'Europe/Berlin';

export const AI_CONFIG = {
  /** Active LangChain LLM provider (gemini primary; pluggable for claude/openai via LangChain) */
  provider: (process.env.LLM_PROVIDER || 'gemini') as 'gemini' | 'anthropic' | 'openai',
  /** Fast model for structured extraction, email entity linking, and short drafts */
  fastModel: process.env.GEMINI_MODEL_FAST || 'gemini-2.5-flash',
  /** Higher-reasoning model for complex multi-event briefs and conflict explanations */
  reasoningModel: process.env.GEMINI_MODEL_REASONING || 'gemini-2.5-pro',
  /** Embedding model for MongoDB Vector DB RAG pipeline */
  embeddingModel: process.env.GEMINI_EMBEDDING_MODEL || 'text-embedding-004',
  /** Fallback order when 503 overload occurs */
  fallbackModels: ['gemini-2.5-flash', 'gemini-2.0-flash'],
  maxRetries: 2,
  /** LangSmith LLMOps tracing settings (Arbio AI Stack) */
  langSmith: {
    enabled: process.env.LANGCHAIN_TRACING_V2 === 'true' && Boolean(process.env.LANGCHAIN_API_KEY),
    project: process.env.LANGCHAIN_PROJECT || 'arbio-ops-brain',
  },
} as const;

export const STORAGE_CONFIG = {
  /** PostgreSQL connection string (when set, mirrors relational control-plane tables to Postgres) */
  postgresUrl: process.env.DATABASE_URL?.trim() || null,
  /** MongoDB URI (when set, stores knowledge/people/vector embeddings in MongoDB Vector DB) */
  mongodbUri: process.env.MONGODB_URI?.trim() || null,
  mongodbDbName: process.env.MONGODB_DB_NAME || 'arbio_ops',
  mongodbVectorCollection: process.env.MONGODB_VECTOR_COLLECTION || 'knowledge_vectors',
  mongodbVectorIndex: process.env.MONGODB_VECTOR_INDEX || 'knowledge_embedding_idx',
} as const;

export const SLA_MINUTES = {
  urgent: 15, // immediate / building emergency ack is 5 min
  building_emergency_ack: 5,
  building_emergency_recall: 15,
  building_emergency_update: 30,
  building_emergency_pm_escalate: 60,
  high: 120, // 2 hours
  medium: 480, // same working day
  low: 1440, // 24 hours
} as const;

export const AUTHORITY_LIMITS = {
  /** Max compensation EUR Guest Communication may suggest/approve directly */
  guestCommCompensationEur: 75,
  /** Max compensation % of stay Guest Communication may approve */
  guestCommCompensationPct: 15,
  /** Max standard maintenance spend Property Management approves without owner consent */
  pmRepairBudgetEur: 150,
  /** Threshold above which FinOps + Senior approval is required */
  seniorFinanceCompensationEur: 500,
  /** Lock battery threshold triggering proactive replacement ticket before arrival */
  lockBatteryAlertPct: 15,
  /** Minimum turnover cleaning minutes expected for >= 4-guest loft */
  minLargeUnitTurnoverMinutes: 90,
  /** Minimum turnover cleaning minutes expected for standard unit */
  minStandardTurnoverMinutes: 60,
} as const;

export const TEAM_IDS = {
  GUEST_COMM: 'guest_comm_de_at',
  PM_BERLIN: 'property_management_de',
  PM_VIENNA: 'property_management_at',
  GUEST_EXPERIENCE: 'guest_experience',
  CENTRAL_OPS: 'central_ops',
  FINOPS: 'finops',
  CLEAN_BERLIN: 'CleanCrew Berlin',
  CLEAN_VIENNA: 'Sauber & Co Wien',
} as const;
