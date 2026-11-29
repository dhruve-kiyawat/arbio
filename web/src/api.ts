/**
 * Frontend API Client — Arbio Ops Brain (Layer 3 Command Board + L1/L2 Harnesses)
 */

import type {
  CompiledGuestContext,
  ConflictRecord,
  IncidentDetail,
  RagComparisonResult,
  SystemSnapshotResponse,
  TicketStatus,
} from '../../shared/types';

async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
    ...init,
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || `HTTP ${res.status}`);
  }
  return data as T;
}

export interface ReservationSummary {
  resource_id: string;
  unit_resource_id: string;
  unit_name: string;
  city: string;
  guest_name: string;
  guest_language: string;
  channel_name: string;
  lifecycle_state: string;
  payment_state: string;
  arrival_date: string;
  departure_date: string;
}

export interface PortfolioProperty {
  propertyResourceId: string;
  name: string;
  city: string;
  address: string;
  buildings: Array<{
    buildingResourceId: string;
    name: string;
    buildingAlerts: Array<{
      id: string;
      title: string;
      severity: string;
      affectedGuests: string[];
    }>;
    units: Array<{
      unitResourceId: string;
      name: string;
      batteryLevel: number | null;
      lockState: string | null;
      currentGuest: { reservationId: string; guestName: string; status: string } | null;
      status: 'urgent' | 'high' | 'medium' | 'ok';
      openIncidents: Array<{
        id: string;
        title: string;
        domain: string;
        severity: string;
        scopeType: string;
        pendingApprovals: number;
        replanCount: number;
      }>;
    }>;
  }>;
}

export const api = {
  getPortfolio: () => apiJson<PortfolioProperty[]>('/api/portfolio'),
  getHealth: () =>
    apiJson<{
      ok: boolean;
      geminiConfigured: boolean;
      clock: string;
      stack?: {
        runtime: string;
        relationalDb: string;
        vectorDb: string;
        aiOrchestrator: string;
        langSmithTracing: string;
        issueTrackerSync: string;
      };
    }>('/api/health'),
  getSnapshot: () => apiJson<SystemSnapshotResponse>('/api/snapshot'),
  getReservations: () => apiJson<ReservationSummary[]>('/api/reservations'),
  getContext: (reservationId: string) => apiJson<CompiledGuestContext>(`/api/context/${reservationId}`),
  getIncident: (id: string) => apiJson<IncidentDetail>(`/api/incidents/${id}`),

  advanceClock: (targetTimeIso: string, situationFilter?: string[]) =>
    apiJson<{
      clock: SystemSnapshotResponse['clock'];
      firedEvents: Array<{ id: string; at: string; situationId: string; text: string }>;
      preventedEvents: Array<{ event: { id: string; situationId: string; text: string }; reason: string }>;
      firedTimers: number;
      snapshot: SystemSnapshotResponse;
    }>('/api/clock/advance', {
      method: 'POST',
      body: JSON.stringify({ targetTimeIso, situationFilter }),
    }),

  stepClock: (situationFilter?: string[]) =>
    apiJson<{
      clock: SystemSnapshotResponse['clock'];
      firedEvents: Array<{ id: string; at: string; situationId: string; text: string }>;
      preventedEvents: Array<{ event: { id: string; situationId: string; text: string }; reason: string }>;
      firedTimers: number;
      snapshot: SystemSnapshotResponse;
    }>('/api/clock/step', {
      method: 'POST',
      body: JSON.stringify({ situationFilter }),
    }),

  resetClock: () => apiJson<SystemSnapshotResponse>('/api/clock/reset', { method: 'POST' }),

  updateTicketStatus: (ticketId: string, status: TicketStatus, actor = 'Ops Lead', note?: string) =>
    apiJson<IncidentDetail>(`/api/tickets/${ticketId}/status`, {
      method: 'POST',
      body: JSON.stringify({ status, actor, note }),
    }),

  decideApproval: (approvalId: string, decision: 'approved' | 'rejected', decidedBy: string, overrideReason?: string) =>
    apiJson<{ approval: unknown; incident: IncidentDetail }>(`/api/approvals/${approvalId}/decide`, {
      method: 'POST',
      body: JSON.stringify({ decision, decidedBy, overrideReason }),
    }),

  resolveRelocationConsent: (incidentId: string, accepted: boolean, actor = 'Guest Communication') =>
    apiJson<{ outcome: 'committed' | 'rolled_back'; hold: unknown; incident: IncidentDetail }>(
      `/api/incidents/${incidentId}/relocation-consent`,
      {
        method: 'POST',
        body: JSON.stringify({ accepted, actor }),
      }
    ),

  verifyFix: (incidentId: string, verifiedBy = 'Sophie Wendt', note = 'Verified physically / operationally') =>
    apiJson<IncidentDetail>(`/api/incidents/${incidentId}/verify-fix`, {
      method: 'POST',
      body: JSON.stringify({ verifiedBy, note }),
    }),

  notifyGuest: (
    incidentId: string,
    sentBy = 'Lena Hartmann',
    messageBody: string,
    targetReservationIds?: string[]
  ) =>
    apiJson<IncidentDetail>(`/api/incidents/${incidentId}/notify-guest`, {
      method: 'POST',
      body: JSON.stringify({
        sentBy,
        messageBody,
        ...(targetReservationIds && targetReservationIds.length > 0 ? { targetReservationIds } : {}),
      }),
    }),

  closeIncident: async (incidentId: string, actor = 'Ops Lead') => {
    const res = await fetch(`/api/incidents/${incidentId}/close`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ actor }),
    });
    const data = await res.json();
    return data as { closed: boolean; closeCheck: { canClose: boolean; blockers: string[] }; incident: IncidentDetail };
  },

  patchConflictKb: (conflictId: string, actor = 'Sophie Wendt') =>
    apiJson<ConflictRecord>(`/api/conflicts/${conflictId}/patch-kb`, {
      method: 'POST',
      body: JSON.stringify({ actor }),
    }),

  simulateGuestMessage: (payload: {
    reservationResourceId: string;
    text: string;
    useAiExtraction?: boolean;
  }) =>
    apiJson<{
      event: unknown;
      incident: IncidentDetail | null;
      deduplicated: boolean;
      extraction: { domain: string; language: string; urgency: string; safetyFlags: string[]; usedModel: string } | null;
      guestContext: CompiledGuestContext | null;
    }>('/api/events', {
      method: 'POST',
      body: JSON.stringify({
        source: 'layer1_guest',
        eventType: 'guest_message',
        actor: 'Simulated Guest (L1)',
        ...payload,
      }),
    }),

  draftGuestReply: (reservationResourceId: string, incidentId?: string) =>
    apiJson<{
      language: string;
      draft: string;
      citedFactIds: string[];
      autoSendPermitted: boolean;
      blockedReasons: string[];
      usedModel: string;
    }>('/api/ai/draft-reply', {
      method: 'POST',
      body: JSON.stringify({ reservationResourceId, incidentId }),
    }),

  getHandoffBrief: (incidentId: string) =>
    apiJson<{ brief: string; usedModel: string; orchestrator?: string; langSmithTraced?: boolean }>('/api/ai/handoff-brief', {
      method: 'POST',
      body: JSON.stringify({ incidentId }),
    }),

  compareRag: (reservationResourceId: string, query: string) =>
    apiJson<RagComparisonResult>('/api/rag/compare', {
      method: 'POST',
      body: JSON.stringify({ reservationResourceId, query }),
    }),

  ingestEmail: (payload: { fromName: string; fromEmail: string; subject: string; body: string }) =>
    apiJson<{ matchedLocation: unknown; incident: IncidentDetail | null }>('/api/emails', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getTeachBackRules: () =>
    apiJson<
      Array<{
        id: string;
        createdAt: string;
        agent?: string;
        actor?: string;
        caseId?: string;
        reservationResourceId?: string;
        overrideSummary?: string;
        title?: string;
        reason?: string;
        appliesTo?: string;
        proposedRule?: string;
        rule?: string;
        status?: string;
      }>
    >('/api/teachback'),
};
