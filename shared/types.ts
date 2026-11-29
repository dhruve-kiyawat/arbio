/**
 * Shared Cross-Layer Contract — Arbio Ops Brain (Layers 1, 2, and 3)
 *
 * Frozen TypeScript interfaces shared across:
 *  - Layer 1 (Guest Auto-Solve & Intake)
 *  - Layer 2 (Agent Copilot & Truth Reconciliation)
 *  - Layer 3 (Operational Control Plane, Scoped Tickets, Sagas, Replay Clock)
 *
 * All layers exchange strictly typed payloads through these shapes so teammates
 * can develop independently and merge seamlessly.
 */

export type LocationLayer = 'city' | 'property' | 'building' | 'unit';
export type ScopeType = 'reservation' | 'unit' | 'building' | 'property' | 'multi_stay';
export type Severity = 'urgent' | 'high' | 'medium' | 'low';
export type AutonomyLevel = 'act' | 'suggest' | 'ask';

export type IncidentStatus =
  | 'open'
  | 'in_progress'
  | 'contained'
  | 'waiting_approval'
  | 'resolved'
  | 'closed';

export type TicketStatus =
  | 'open'
  | 'in_progress'
  | 'blocked'
  | 'waiting_owner'
  | 'waiting_approval'
  | 'verification_failed'
  | 'done'
  | 'cancelled';

export type ApprovalStatus = 'pending' | 'approved' | 'rejected' | 'executed';

export type FaultDomain =
  | 'heating'
  | 'access'
  | 'mould_health'
  | 'cleanliness'
  | 'appliance'
  | 'safety_smoke_detector'
  | 'safety_emergency'
  | 'building_utility'
  | 'turnover_conflict'
  | 'extension'
  | 'double_booking'
  | 'wifi'
  | 'noise_complaint'
  | 'pests'
  | 'compensation_claim'
  | 'pet_policy'
  | 'guest_request'
  | 'knowledge_drift';

export type EventSource =
  | 'snapshot'
  | 'detector'
  | 'replay'
  | 'layer1_guest'
  | 'layer2_agent'
  | 'email'
  | 'iot_device'
  | 'external_tool'
  | 'timer';

export type OutboundSystem =
  | 'conduit_messaging'
  | 'channel_manager'
  | 'cleaning_repair_plan'
  | 'smart_lock_provider'
  | 'knowledge_base'
  | 'owner_email_pm_only'
  | 'finops_payment'
  | 'linear_issue_tracker';

export interface RagComparisonResult {
  query: string;
  reservationResourceId: string;
  unitResourceId: string;
  vectorBackend: 'mongodb_atlas_vector' | 'mongodb_compatible_local_vector';
  embeddingModel: string;
  /** What Arbio's existing naive RAG retrieves (includes stale/contradictory chunks!) */
  naiveVectorHits: Array<{
    documentId: string;
    title: string;
    score: number;
    sourceType: 'knowledge' | 'unit_structured' | 'email';
    snippet: string;
    quarantined: boolean;
    quarantineReason?: string;
  }>;
  /** What Layer 3's Truth-Reconciled RAG passes to LangChain (stale chunks stripped, Rank 1-3 injected) */
  reconciledSafeHits: Array<{
    documentId: string;
    title: string;
    score: number;
    trustRank: 1 | 2 | 3 | 4;
    sourceType: 'knowledge' | 'unit_structured' | 'email' | 'telemetry';
    snippet: string;
  }>;
  quarantinedCount: number;
  langSmithTraceUrl?: string | null;
}

export interface FactEntry {
  factId: string;
  key: string;
  value: unknown;
  trustRank: 1 | 2 | 3 | 4;
  sourceType: 'telemetry' | 'unit_structured' | 'incident' | 'email' | 'job' | 'knowledge' | 'reservation';
  sourceId: string;
  updatedAt: string;
  quarantined?: boolean;
  supersededBy?: string;
  quarantineReason?: string;
  /** Marks internal/owner/staff/vendor-only facts that MUST be excluded from guest-facing replies & guest RAG */
  internalOnly?: boolean;
}

/** Alias for FactEntry used by knowledge/fact-ledger consumers */
export type KnowledgeFact = FactEntry;

export interface TeachBackRule {
  id: string;
  caseId?: string;
  reservationResourceId?: string;
  title: string;
  rule: string;
  appliesTo: string;
  actor: string;
  createdAt: string;
}

export interface ConflictRecord {
  id: string;
  unitResourceId: string;
  category: string;
  authoritativeSourceId: string;
  authoritativeSummary: string;
  conflictingSourceId: string;
  conflictingSummary: string;
  proposedKnowledgePatch?: {
    knowledgeResourceId: string;
    suggestedAction: 'update' | 'archive' | 'disable_ai_eligible';
    proposedContent: string;
  };
  resolved: boolean;
}

export interface ResolvedCheckInStep {
  resourceId: string;
  sourceLayer: LocationLayer;
  order: number;
  name: string;
  description: string;
  accessPoint: string;
  smartLockResourceId?: string;
  lockProvider?: string;
  batteryLevel?: number | null;
  lockState?: string;
  accessCode?: string;
}

export interface ResolvedUnitContext {
  unitResourceId: string;
  pmsId: string;
  name: string;
  sku: string;
  city: string;
  propertyName: string;
  buildingName: string;
  ownerName: string | null;
  cityResourceId: string;
  propertyResourceId: string;
  buildingResourceId: string;
  maxOccupancy: number;
  bedrooms: number;
  maxPetsAllowed: number;
  wifiDetails: {
    ssid: string;
    password: string;
    routerLocation: string;
    instructions: string | null;
  } | null;
  technical: Record<string, unknown>;
  facilities: Record<string, unknown>;
  availableAmenities: Array<{ resourceId: string; name: string; status: string; notes: string | null }>;
  degradedAmenities: Array<{ resourceId: string; name: string; status: string; statusNote: string | null }>;
  checkInSteps: ResolvedCheckInStep[];
  backupKeyCodes: Array<{ code: string; source: string }>;
  locks: Array<{
    resourceId: string;
    name: string;
    provider: string;
    batteryLevel: number | null;
    lockState: string;
    lastSeenAt: string;
  }>;
  ownerConstraints: string[];
  buildingNotes: string[];
  linkedEmails: Array<{
    id: string;
    receivedAt: string;
    fromName: string;
    subject: string;
    summary: string;
    category: string;
  }>;
}

/**
 * Contract returned by GET /api/context/:reservationId (consumed by Layer 1 & Layer 2).
 * Guarantees factual grounding and prevents Layer 1 from auto-replying during emergencies
 * or using quarantined/stale knowledge entries.
 */
export interface CompiledGuestContext {
  compiledAt: string;
  reservation: {
    resourceId: string;
    unitResourceId: string;
    guestName: string;
    preferredLanguage: string;
    channelName: string;
    lifecycleState: string;
    paymentState: string;
    arrivalDate: string;
    departureDate: string;
    checkInTime: string;
    checkOutTime: string;
    nightlyRate: number;
    totalPrice: number;
    composition: {
      numberOfGuests: number;
      adults: number;
      children: number;
      infants: number;
      pets: number;
    };
    invoiceTo: string | null;
  };
  unit: ResolvedUnitContext;
  /** Strictly ranked Fact Ledger — LLM must cite factIds and ignore quarantined entries */
  factLedger: FactEntry[];
  /** Quarantined stale knowledge entries & live contradictions */
  conflicts: ConflictRecord[];
  /** Active incidents touching this reservation, unit, OR parent building (guest-safe view only!) */
  activeIncidentsGuestSafe: Array<{
    incidentId: string;
    scopeType: ScopeType;
    domain: FaultDomain;
    severity: Severity;
    guestSafeStatus: string;
    approvedGuestFacts: string[];
  }>;
  /** Hard permit controlled by Layer 3: Layer 1 MUST respect allowed === false */
  autoReplyPermit: {
    allowed: boolean;
    blockedReasons: string[];
    allowedTopics: string[];
    blockedTopics: string[];
  };
}

export interface OpsEventInput {
  idempotencyKey?: string;
  occurredAt?: string;
  source: EventSource;
  eventType: string;
  situationId?: string;
  reservationResourceId?: string;
  unitResourceId?: string;
  buildingResourceId?: string;
  domain?: FaultDomain;
  actor?: string;
  text?: string;
  payload?: Record<string, unknown>;
}

export interface OpsEventRecord {
  id: string;
  idempotencyKey: string;
  occurredAt: string;
  source: EventSource;
  eventType: string;
  situationId: string | null;
  scopeType: ScopeType;
  scopeId: string;
  domain: FaultDomain | null;
  actor: string;
  text: string;
  payload: Record<string, unknown>;
  processed: boolean;
  deduplicated?: boolean;
}

export interface OutboundSyncPayload {
  id: string;
  createdAt: string;
  incidentId: string;
  ticketId?: string;
  system: OutboundSystem;
  method: 'POST' | 'PATCH' | 'DELETE';
  endpoint: string;
  payload: Record<string, unknown>;
  status: 'queued' | 'dispatched' | 'blocked_pending_approval';
}

export interface TicketRecord {
  id: string;
  incidentId: string;
  scopeType: ScopeType;
  scopeId: string;
  ownerTeam: string;
  assignedPerson: string | null;
  title: string;
  category: string;
  status: TicketStatus;
  required: boolean;
  urgency: Severity;
  dueAt: string;
  blockedBy: string | null;
  /** Constraint checked on every new event to trigger automatic re-planning */
  validityConstraint: Record<string, unknown> | null;
  /** STRICTLY INTERNAL: never sent to Layer 1 guest chat */
  internalNotes: string[];
  /** STRICTLY GUEST-SAFE: the only status Layer 1 may expose to guests */
  guestSafeStatus: string;
  evidenceRefs: string[];
  createdAt: string;
  updatedAt: string;
}

export interface ApprovalRecord {
  id: string;
  incidentId: string;
  ticketId: string | null;
  actionType:
    | 'dispatch_weekend_tech'
    | 'relocate_guest'
    | 'book_hotel'
    | 'approve_compensation'
    | 'contact_owner_pm'
    | 'block_unit'
    | 'patch_knowledge_base'
    | 'send_guest_update'
    | 'cancel_with_refund'
    | 'extend_stay'
    | 'page_on_call';
  autonomyLevel: AutonomyLevel;
  requiredTeam: string;
  status: ApprovalStatus;
  title: string;
  reason: string;
  policyRule: string;
  proposedPayload: Record<string, unknown>;
  decidedBy: string | null;
  decidedAt: string | null;
  overrideReason: string | null;
  createdAt: string;
}

export interface TimerRecord {
  id: string;
  incidentId: string;
  ticketId: string | null;
  kind: string;
  dueAt: string;
  firedAt: string | null;
  resolvedAt: string | null;
  payload: Record<string, unknown>;
}

export interface TurnoverLockRecord {
  unitResourceId: string;
  date: string;
  departingReservationId: string | null;
  arrivingReservationId: string | null;
  checkoutTime: string;
  earliestCleanStart: string;
  earliestReadyTime: string;
  cleaningDelayMinutes: number;
  hasSafetyBlocker: boolean;
  conflicts: string[];
}

export interface IncidentRecord {
  id: string;
  situationId: string | null;
  title: string;
  playbookId: string;
  domain: FaultDomain;
  severity: Severity;
  status: IncidentStatus;
  primaryScopeType: ScopeType;
  primaryScopeId: string;
  unitResourceIds: string[];
  affectedReservationIds: string[];
  /** Strictly internal summary for Layer 2 & Layer 3 */
  internalSummary: string;
  /** Strictly guest-safe projection for Layer 1 */
  guestSafeStatus: string;
  approvedGuestFacts: string[];
  policyWarnings: string[];
  conflictIds: string[];
  fixVerifiedAt: string | null;
  fixVerifiedBy: string | null;
  guestNotifiedAfterFixAt: string | null;
  replanCount: number;
  slaDueAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface IncidentCloseCheck {
  canClose: boolean;
  blockers: string[];
}

export interface UnitHoldRecord {
  id: string;
  incidentId: string;
  unitResourceId: string;
  forReservationId: string;
  startDate: string;
  endDate: string;
  status: 'held' | 'committed' | 'released' | 'blocked';
  createdAt: string;
}

export interface GeminiBudgetStats {
  liveCallsThisSession: number;
  liveCallsLastMinute: number;
  maxCallsPerMinute: number;
  maxCallsPerSession: number;
  circuitOpen: boolean;
}

export interface IncidentDetail extends IncidentRecord {
  /** Human-readable display metadata resolved from SQLite (so UI never shows ugly raw IDs) */
  displayMeta: {
    scopeLabel: string;
    unitNames: string[];
    guestNames: Array<{ reservationId: string; guestName: string; unitName: string; language: string }>;
    city: string;
    ownerName: string | null;
  };
  tickets: TicketRecord[];
  approvals: ApprovalRecord[];
  timers: TimerRecord[];
  unitHolds: UnitHoldRecord[];
  outboundSyncs: OutboundSyncPayload[];
  conflicts: ConflictRecord[];
  closeCheck: IncidentCloseCheck;
  auditLogs: AuditLogRecord[];
}

export interface AuditLogRecord {
  id: string;
  timestamp: string;
  actor: string;
  entityType: 'incident' | 'ticket' | 'approval' | 'knowledge' | 'clock' | 'ai_call' | 'saga';
  entityId: string;
  action: string;
  beforeState: unknown;
  afterState: unknown;
  rationale: string;
}

export interface ClockState {
  currentTime: string;
  snapshotTime: string;
  appliedReplayEventIds: string[];
  totalAvailableReplayEvents: number;
  nextScheduledEvent: {
    id: string;
    at: string;
    situationId: string;
    kind: string;
    by: string;
    text: string;
    conditional: boolean;
  } | null;
}

export interface SystemSnapshotResponse {
  clock: ClockState;
  incidents: IncidentDetail[];
  conflicts: ConflictRecord[];
  turnoverLocks: TurnoverLockRecord[];
  outboundSyncs: OutboundSyncPayload[];
  aiBudget?: GeminiBudgetStats;
  stats: {
    openIncidents: number;
    urgentIncidents: number;
    pendingApprovals: number;
    activeConflicts: number;
    replanEvents: number;
    preventedCrises: number;
  };
}
