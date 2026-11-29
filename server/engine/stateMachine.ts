/**
 * Guarded Finite State Machines & Operational Invariants (Layer 3)
 *
 * Pure deterministic transition guards that enforce Arbio's core operational rules in code:
 *   1. Hard Incident Close Guard: cannot close until required tickets are terminal,
 *      no pending approvals, no active unconsented unit holds, no blocked_pending_approval syncs,
 *      physical/operational fix is verified, and guest has been notified AFTER verification
 *      ("a refund alone does not close a case").
 *   2. Strict Ticket Transition Table: prevents invalid status jumps by AI or UI.
 *   3. False-Completion Guard (S05): flags suspiciously short turnovers or degraded equipment
 *      when housekeeping marks a cleaning `finished`.
 *   4. Unit Turnover Lock Calculator (S06): detects collisions between late checkout,
 *      cleaning delays, safety blockers, and early check-in on the same unit+date.
 */

import { AUTHORITY_LIMITS } from '../../shared/config.js';
import type {
  ApprovalRecord,
  IncidentCloseCheck,
  IncidentRecord,
  OutboundSyncPayload,
  TicketRecord,
  TicketStatus,
  TurnoverLockRecord,
  UnitHoldRecord,
} from '../../shared/types.js';

const ALLOWED_TICKET_TRANSITIONS: Record<TicketStatus, TicketStatus[]> = {
  open: ['in_progress', 'waiting_approval', 'waiting_owner', 'blocked', 'done', 'cancelled'],
  in_progress: ['blocked', 'waiting_owner', 'waiting_approval', 'verification_failed', 'done', 'cancelled'],
  blocked: ['open', 'in_progress', 'waiting_approval', 'waiting_owner', 'cancelled'],
  waiting_owner: ['open', 'in_progress', 'blocked', 'waiting_approval', 'cancelled'],
  waiting_approval: ['open', 'in_progress', 'blocked', 'done', 'cancelled'],
  verification_failed: ['open', 'in_progress', 'blocked', 'done', 'cancelled'],
  done: ['verification_failed', 'open'], // Re-openable if guest proves fix failed (S05 / S07 pitfall)
  cancelled: [],
};

export function canTransitionTicket(from: TicketStatus, to: TicketStatus): boolean {
  if (from === to) return true;
  return ALLOWED_TICKET_TRANSITIONS[from]?.includes(to) ?? false;
}

export function assertValidTicketTransition(from: TicketStatus, to: TicketStatus, ticketId: string): void {
  if (!canTransitionTicket(from, to)) {
    const err = new Error(`Invalid ticket transition for ${ticketId}: ${from} -> ${to}`) as Error & {
      statusCode?: number;
    };
    err.statusCode = 409;
    throw err;
  }
}

/**
 * Arbio Golden Rule: "A case is done only when the fix is confirmed and the guest has been told.
 * A refund alone does not close a case."
 */
export function evaluateIncidentCloseGuard(
  incident: IncidentRecord,
  tickets: TicketRecord[],
  approvals: ApprovalRecord[],
  unitHolds: UnitHoldRecord[] = [],
  outboundSyncs: OutboundSyncPayload[] = []
): IncidentCloseCheck {
  const blockers: string[] = [];

  const openRequired = tickets.filter(
    (t) => t.required && t.status !== 'done' && t.status !== 'cancelled'
  );
  if (openRequired.length > 0) {
    blockers.push(
      `${openRequired.length} required ticket(s) still open: ${openRequired.map((t) => `${t.title} [${t.status}]`).join(', ')}`
    );
  }

  const pendingApprovals = approvals.filter((a) => a.status === 'pending');
  if (pendingApprovals.length > 0) {
    blockers.push(`${pendingApprovals.length} pending human approval(s) must be decided first.`);
  }

  const activeHolds = unitHolds.filter((h) => h.status === 'held');
  if (activeHolds.length > 0) {
    blockers.push(
      `${activeHolds.length} active unit hold(s) still awaiting guest relocation consent (commit or roll back before closing).`
    );
  }

  const blockedSyncs = outboundSyncs.filter((s) => s.status === 'blocked_pending_approval');
  if (blockedSyncs.length > 0) {
    blockers.push(
      `${blockedSyncs.length} outbound sync action(s) remain blocked pending approval (${blockedSyncs.map((s) => `${s.method} ${s.endpoint}`).join(', ')}).`
    );
  }

  if (!incident.fixVerifiedAt) {
    blockers.push('Fix has not been verified (a refund or ticket edit alone cannot close an incident).');
  }

  const verifiedMs = incident.fixVerifiedAt ? Date.parse(incident.fixVerifiedAt) : NaN;
  const postFixConduitSyncs =
    !Number.isNaN(verifiedMs)
      ? outboundSyncs.filter(
          (s) =>
            s.system === 'conduit_messaging' &&
            s.payload?.postFixConfirmation === true &&
            Date.parse(s.createdAt) >= verifiedMs
        )
      : [];
  const postFixNotifiedIds = new Set<string>();
  for (const s of postFixConduitSyncs) {
    const ids = Array.isArray(s.payload?.reservationResourceIds)
      ? (s.payload.reservationResourceIds as string[])
      : [];
    for (const id of ids) postFixNotifiedIds.add(id);
  }
  const missingPostFixGuests =
    incident.fixVerifiedAt && incident.affectedReservationIds.length > 0
      ? incident.affectedReservationIds.filter((id) => !postFixNotifiedIds.has(id))
      : [];

  if (!incident.guestNotifiedAfterFixAt) {
    if (postFixNotifiedIds.size > 0 && missingPostFixGuests.length > 0) {
      blockers.push(
        `Not all affected guests have been notified after fix verification — missing: ${missingPostFixGuests.join(', ')}.`
      );
    } else {
      blockers.push('Affected guest(s) have not been notified after fix verification.');
    }
  } else if (
    incident.fixVerifiedAt &&
    Date.parse(incident.guestNotifiedAfterFixAt) < Date.parse(incident.fixVerifiedAt)
  ) {
    blockers.push('Guest notification predates fix verification — send a final confirmation update.');
  } else if (postFixConduitSyncs.length > 0 && missingPostFixGuests.length > 0) {
    blockers.push(
      `Not all affected guests have been notified after fix verification — missing: ${missingPostFixGuests.join(', ')}.`
    );
  }

  return {
    canClose: blockers.length === 0,
    blockers,
  };
}

export interface FalseCompletionResult {
  suspicious: boolean;
  holdAutoReadyMessage: boolean;
  reasons: string[];
}

/**
 * Edge Case #5 (S05): Prevents blindly firing "Your apartment is ready!" when a cleaner
 * marks a job `finished` unrealistically fast or when critical unit equipment is broken.
 */
export function evaluateFalseCompletionGuard(params: {
  previousCheckoutAtIso?: string;
  finishedAtIso: string;
  guestOccupancy: number;
  degradedEquipmentNames: string[];
}): FalseCompletionResult {
  const reasons: string[] = [];

  if (params.previousCheckoutAtIso) {
    const startMs = Date.parse(params.previousCheckoutAtIso);
    const endMs = Date.parse(params.finishedAtIso);
    if (!Number.isNaN(startMs) && !Number.isNaN(endMs)) {
      const durationMin = Math.round((endMs - startMs) / 60000);
      const minExpected =
        params.guestOccupancy >= 4
          ? AUTHORITY_LIMITS.minLargeUnitTurnoverMinutes
          : AUTHORITY_LIMITS.minStandardTurnoverMinutes;
      if (durationMin < minExpected) {
        reasons.push(
          `Cleaning marked finished in ${durationMin} min after late departure (minimum expected for ${params.guestOccupancy}-guest unit: ${minExpected} min).`
        );
      }
    }
  }

  if (params.degradedEquipmentNames.length > 0) {
    reasons.push(
      `Unit has out-of-order equipment (${params.degradedEquipmentNames.join(', ')}) — cannot send unconditional "all ready" message.`
    );
  }

  return {
    suspicious: reasons.length > 0,
    holdAutoReadyMessage: reasons.length > 0,
    reasons,
  };
}

function parseHHMM(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

function formatHHMM(totalMinutes: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, totalMinutes));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/**
 * Edge Case #3 (S06): Single shared timeline per unit+date so two agents cannot promise
 * contradictory late check-out and early check-in times.
 */
export function recomputeTurnoverLock(params: {
  unitResourceId: string;
  date: string;
  departingReservationId: string | null;
  arrivingReservationId: string | null;
  standardCheckoutTime: string;
  requestedLateCheckout?: string;
  requestedEarlyCheckin?: string;
  cleanerAvailableFrom?: string;
  cleaningDurationMinutes?: number;
  hasSafetyBlocker: boolean;
  safetyBlockerNote?: string;
}): TurnoverLockRecord {
  const cleanDuration = params.cleaningDurationMinutes ?? 90;
  const effectiveCheckoutMin = parseHHMM(params.requestedLateCheckout || params.standardCheckoutTime);
  const cleanerAvailMin = parseHHMM(params.cleanerAvailableFrom || '11:00');
  const standardCleanStartMin = parseHHMM('11:00');

  const earliestCleanStartMin = Math.max(effectiveCheckoutMin, cleanerAvailMin);
  const earliestReadyMin = earliestCleanStartMin + cleanDuration;
  const cleaningDelayMinutes = Math.max(0, cleanerAvailMin - standardCleanStartMin);

  const conflicts: string[] = [];

  if (params.requestedEarlyCheckin) {
    const reqEarlyMin = parseHHMM(params.requestedEarlyCheckin);
    if (reqEarlyMin < earliestReadyMin) {
      conflicts.push(
        `Arriving guest requested ${params.requestedEarlyCheckin} check-in, but earliest clean-ready time is ${formatHHMM(earliestReadyMin)} (clean starts ${formatHHMM(earliestCleanStartMin)} + ${cleanDuration}m).`
      );
    }
  }

  if (params.requestedLateCheckout && params.arrivingReservationId) {
    const lateMin = parseHHMM(params.requestedLateCheckout);
    if (lateMin + cleanDuration > parseHHMM('14:00')) {
      conflicts.push(
        `Granting ${params.requestedLateCheckout} late check-out pushes arrival readiness to ${formatHHMM(lateMin + cleanDuration)} while arriving guest is already waiting.`
      );
    }
  }

  if (params.hasSafetyBlocker) {
    const note = (params.safetyBlockerNote || 'Unresolved safety device fault').trim().replace(/\.$/, '');
    conflicts.push(
      /before\s+.*check-?in/i.test(note)
        ? `SAFETY BLOCKER: ${note}.`
        : `SAFETY BLOCKER: ${note} must be fixed before new guest check-in.`
    );
  }

  return {
    unitResourceId: params.unitResourceId,
    date: params.date,
    departingReservationId: params.departingReservationId,
    arrivingReservationId: params.arrivingReservationId,
    checkoutTime: formatHHMM(effectiveCheckoutMin),
    earliestCleanStart: formatHHMM(earliestCleanStartMin),
    earliestReadyTime: formatHHMM(earliestReadyMin),
    cleaningDelayMinutes,
    hasSafetyBlocker: params.hasSafetyBlocker,
    conflicts,
  };
}
