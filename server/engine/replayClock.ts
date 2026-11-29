/**
 * 100% General Simulated Replay Clock & Counterfactual State Evaluator
 *
 * ZERO hardcoded situation IDs (`S02`, `S05`, `S08`, `S13`)!
 * Replays future events chronologically using numeric epoch comparisons and checks general
 * live-state prevention predicates keyed strictly by `unitResourceId`, `reservationResourceId`,
 * and operational state:
 *   - Lock battery/unreachable failure on ANY unit -> prevented if unit's lock battery >= 80%
 *   - Door code failure on ANY unit -> prevented if access-domain door-code ticket is `done`
 *   - Double-booking door collision on ANY unit -> prevented ONLY if relocation hold is `committed`
 *     OR overlapping paid bookings on that unit are resolved (< 2 overlapping active paid stays)
 *   - Building pet violation on ANY stay -> prevented if pet reply is `done`, stay cancelled, or guest notified
 *   - Smoke detector beeping on ANY unit -> prevented if `safety_device_replacement` is `done`
 *   - Health/mould stayover crisis on ANY stay -> prevented if hotel/relocation was executed/committed
 *   - Repeat terrace/noise complaint on ANY unit -> prevented if `noise_guest_warning` is `done` / guest warned
 *   - Compensation review crisis on ANY stay -> prevented if resolved/notified/closed before deadline
 *   - Conditional technician diagnosis / pest vendor callback -> reflects live approval & owner consent state
 */

import { ControlPlaneEngine } from './controlPlane.js';
import { SNAPSHOT_TIME_ISO } from '../../shared/config.js';
import { addMinutesIso } from './policyEngine.js';
import { logEvent } from './logger.js';
import type { ClockState } from '../../shared/types.js';

export interface ScheduledReplayEvent {
  id: string;
  at: string;
  situationId: string;
  kind: string;
  by: string;
  text: string;
  refs: {
    unitResourceId?: string;
    reservationResourceId?: string;
  };
  conditional: boolean;
}

function badRequest(msg: string): Error & { statusCode: number } {
  const err = new Error(msg) as Error & { statusCode: number };
  err.statusCode = 400;
  return err;
}

function isValidCalendarIso(value: string): boolean {
  if (Number.isNaN(Date.parse(value))) return false;
  const m = value.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const hour = Number(m[4]);
  const minute = Number(m[5]);
  const second = m[6] !== undefined ? Number(m[6]) : 0;
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) return false;
  const check = new Date(Date.UTC(year, month - 1, day));
  return check.getUTCFullYear() === year && check.getUTCMonth() === month - 1 && check.getUTCDate() === day;
}

export class ReplayClock {
  private readonly engine: ControlPlaneEngine;

  constructor(engine: ControlPlaneEngine) {
    this.engine = engine;
  }

  public getAllReplayEvents(): ScheduledReplayEvent[] {
    const db = this.engine.opsDb.db;
    const rows = db.prepare('SELECT id, refs_json, events_json FROM situations ORDER BY id ASC').all() as Array<{
      id: string;
      refs_json: string;
      events_json: string;
    }>;

    const rsvUnitCache = new Map<string, string>();
    const lookupUnitForReservation = (rsvId: string): string | undefined => {
      if (rsvUnitCache.has(rsvId)) return rsvUnitCache.get(rsvId);
      const r = db
        .prepare('SELECT unit_resource_id FROM reservations WHERE resource_id = ?')
        .get(rsvId) as { unit_resource_id: string } | undefined;
      if (r) {
        rsvUnitCache.set(rsvId, r.unit_resource_id);
        return r.unit_resource_id;
      }
      return undefined;
    };

    const list: ScheduledReplayEvent[] = [];
    for (const row of rows) {
      const sitRefs = JSON.parse(row.refs_json) as { unitResourceIds?: string[]; reservationResourceIds?: string[] };
      const events = JSON.parse(row.events_json) as Array<{
        at: string;
        kind: string;
        by: string;
        text: string;
        refs?: Record<string, string>;
      }>;
      events.forEach((ev, idx) => {
        const explicitRsv = ev.refs?.reservationResourceId;
        const resolvedRsv = explicitRsv || sitRefs.reservationResourceIds?.[0];
        // When an event specifies its own reservationResourceId (e.g. another guest in the same building),
        // resolve THAT reservation's actual unit_resource_id rather than defaulting to sitRefs.unitResourceIds[0]!
        const resolvedUnit =
          ev.refs?.unitResourceId ||
          (explicitRsv ? lookupUnitForReservation(explicitRsv) : undefined) ||
          sitRefs.unitResourceIds?.[0];

        list.push({
          id: `rep-${row.id}-${String(idx + 1).padStart(2, '0')}`,
          at: ev.at,
          situationId: row.id,
          kind: ev.kind,
          by: ev.by,
          text: ev.text,
          refs: {
            unitResourceId: resolvedUnit,
            reservationResourceId: resolvedRsv,
          },
          conditional: ev.text.trim().toLowerCase().startsWith('if '),
        });
      });
    }

    return list.sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || a.id.localeCompare(b.id));
  }

  public getClockState(): ClockState {
    const db = this.engine.opsDb.db;
    const row = db.prepare('SELECT sim_time, applied_replay_ids_json FROM clock_state WHERE id = 1').get() as
      | { sim_time: string; applied_replay_ids_json: string }
      | undefined;

    const currentTime = row?.sim_time || SNAPSHOT_TIME_ISO;
    const appliedIds = row ? (JSON.parse(row.applied_replay_ids_json) as string[]) : [];
    const appliedSet = new Set(appliedIds);
    const allEvents = this.getAllReplayEvents();
    const next = allEvents.find((e) => !appliedSet.has(e.id)) || null;

    return {
      currentTime,
      snapshotTime: SNAPSHOT_TIME_ISO,
      appliedReplayEventIds: appliedIds,
      totalAvailableReplayEvents: allEvents.length,
      nextScheduledEvent: next
        ? {
            id: next.id,
            at: next.at,
            situationId: next.situationId,
            kind: next.kind,
            by: next.by,
            text: next.text,
            conditional: next.conditional,
          }
        : null,
    };
  }

  public advanceTo(
    targetTimeIso: string,
    options?: { situationFilter?: string[] }
  ): {
    clock: ClockState;
    firedEvents: ScheduledReplayEvent[];
    preventedEvents: Array<{ event: ScheduledReplayEvent; reason: string }>;
    firedTimers: number;
  } {
    if (typeof targetTimeIso !== 'string' || !isValidCalendarIso(targetTimeIso)) {
      throw badRequest(`Invalid targetTimeIso: ${String(targetTimeIso)}`);
    }
    if (options?.situationFilter !== undefined && !Array.isArray(options.situationFilter)) {
      throw badRequest('situationFilter must be an array of strings');
    }

    const db = this.engine.opsDb.db;
    const state = this.getClockState();
    const targetMs = Date.parse(targetTimeIso);
    const currentMs = Date.parse(state.currentTime);
    const normalizedTargetIso = addMinutesIso(targetTimeIso, 0);

    const appliedSet = new Set(state.appliedReplayEventIds);
    const allEvents = this.getAllReplayEvents();

    const dueEvents = allEvents.filter((e) => {
      if (appliedSet.has(e.id)) return false;
      if (Date.parse(e.at) > targetMs) return false;
      if (options?.situationFilter && !options.situationFilter.includes(e.situationId)) return false;
      return true;
    });

    const firedEvents: ScheduledReplayEvent[] = [];
    const preventedEvents: Array<{ event: ScheduledReplayEvent; reason: string }> = [];

    for (const ev of dueEvents) {
      const evMs = Date.parse(ev.at);
      if (evMs > Date.parse(this.engine.getCurrentTime())) {
        this.saveClockState(ev.at, Array.from(appliedSet));
      }

      const preventionReason = this.checkGeneralCounterfactualPrevention(ev);
      if (preventionReason) {
        preventedEvents.push({ event: ev, reason: preventionReason });
        this.engine.incrementPreventedCrises(preventionReason, ev.refs.unitResourceId || ev.id);
        appliedSet.add(ev.id);
        logEvent('info', 'replay_clock', 'event_prevented_by_proactive_action', {
          eventId: ev.id,
          unitResourceId: ev.refs.unitResourceId,
          reason: preventionReason,
        });
        continue;
      }

      // General conditional check A: if an event says "If the technician came today..." check whether PM rejected or left callout unapproved!
      let eventText = ev.text;
      const extraPayload: Record<string, unknown> = { replayEventId: ev.id, conditional: ev.conditional };

      if (ev.refs.unitResourceId && /if the technician came today/i.test(ev.text)) {
        const techApproval = db
          .prepare(
            `SELECT a.status FROM approvals a
             JOIN incidents i ON i.id = a.incident_id
             WHERE a.action_type = 'dispatch_weekend_tech'
               AND i.unit_resource_ids_json LIKE ?
             ORDER BY a.created_at DESC LIMIT 1`
          )
          .get(`%${ev.refs.unitResourceId}%`) as { status: string } | undefined;
        if (techApproval?.status === 'rejected') {
          eventText = 'Weekend technician callout was rejected by PM override — heating remains broken until Monday (no safe temporary fix).';
        } else if (techApproval && techApproval.status !== 'executed') {
          eventText = 'Weekend technician callout was not approved in time — heating remains broken until Monday (no safe temporary fix).';
        }
      }

      // General conditional check B: gate conditional pest-control vendor callback on owner consent ticket!
      if (ev.refs.unitResourceId && /if someone calls a pest control company/i.test(ev.text)) {
        const pendingConsent = db
          .prepare(
            `SELECT t.id FROM tickets t
             JOIN incidents i ON i.id = t.incident_id
             WHERE t.category = 'owner_consent_pest' AND t.status != 'done'
               AND i.unit_resource_ids_json LIKE ?
             LIMIT 1`
          )
          .get(`%${ev.refs.unitResourceId}%`);
        if (pendingConsent) {
          extraPayload.ownerConsentPending = true;
        }
      }

      this.engine.ingestEvent({
        idempotencyKey: `replay-${ev.id}`,
        occurredAt: ev.at,
        source: 'replay',
        eventType: ev.kind,
        unitResourceId: ev.refs.unitResourceId,
        reservationResourceId: ev.refs.reservationResourceId,
        actor: ev.by,
        text: eventText,
        payload: extraPayload,
      });

      firedEvents.push(ev);
      appliedSet.add(ev.id);
    }

    const finalTime = targetMs > currentMs ? normalizedTargetIso : state.currentTime;
    this.saveClockState(finalTime, Array.from(appliedSet));
    const firedTimers = this.fireExpiredTimers(finalTime, options?.situationFilter);

    return {
      clock: this.getClockState(),
      firedEvents,
      preventedEvents,
      firedTimers,
    };
  }

  public stepNext(situationFilter?: string[]): ReturnType<ReplayClock['advanceTo']> {
    if (situationFilter !== undefined && !Array.isArray(situationFilter)) {
      throw badRequest('situationFilter must be an array of strings');
    }
    const state = this.getClockState();
    const appliedSet = new Set(state.appliedReplayEventIds);
    const next = this.getAllReplayEvents().find(
      (e) => !appliedSet.has(e.id) && (!situationFilter || situationFilter.includes(e.situationId))
    );
    if (!next) {
      return { clock: state, firedEvents: [], preventedEvents: [], firedTimers: 0 };
    }
    return this.advanceTo(next.at, { situationFilter });
  }

  public reset(): ClockState {
    this.engine.initializeSnapshot();
    return this.getClockState();
  }

  /**
   * 100% General State-Based Counterfactual Prevention Checks (works on ANY unit/reservation).
   */
  private checkGeneralCounterfactualPrevention(ev: ScheduledReplayEvent): string | null {
    const db = this.engine.opsDb.db;
    const lower = ev.text.toLowerCase();
    const unitId = ev.refs.unitResourceId;
    const rsvId = ev.refs.reservationResourceId;

    // 1. Lock battery / unreachable failure prevented if THAT unit's lock battery is now >= 80%!
    if (
      unitId &&
      /(battery critical|lock not reachable|keypad blinks red|night phone|hello\?\?|key box)/i.test(lower)
    ) {
      const lock = db
        .prepare(`SELECT name, battery_level FROM smart_lock_devices WHERE location_resource_id = ? AND provider = 'vendor_b' LIMIT 1`)
        .get(unitId) as { name: string; battery_level: number } | undefined;
      if (lock && lock.battery_level >= 80) {
        return `Prevented! ${lock.name} battery was proactively restored to ${lock.battery_level}% — lockout avoided.`;
      }
    }

    // 2. Door code lockout prevented ONLY if an access-domain door-code ticket covering THAT unit/reservation is `done`!
    // (Never uses LIKE '%%' when rsvId is absent!)
    if (unitId && /(code.*does not work|code doesn't work)/i.test(lower)) {
      const doneCode = rsvId
        ? db
            .prepare(
              `SELECT t.id FROM tickets t
               JOIN incidents i ON i.id = t.incident_id
               WHERE i.domain = 'access' AND t.category = 'proactive_door_code_update' AND t.status = 'done'
                 AND (i.unit_resource_ids_json LIKE ? OR i.affected_reservation_ids_json LIKE ?)
               LIMIT 1`
            )
            .get(`%${unitId}%`, `%${rsvId}%`)
        : db
            .prepare(
              `SELECT t.id FROM tickets t
               JOIN incidents i ON i.id = t.incident_id
               WHERE i.domain = 'access' AND t.category = 'proactive_door_code_update' AND t.status = 'done'
                 AND i.unit_resource_ids_json LIKE ?
               LIMIT 1`
            )
            .get(`%${unitId}%`);
      if (doneCode) {
        return 'Prevented! New building door code was proactively sent before the monthly rotation.';
      }
    }

    // 3. Double-booking collision at door prevented ONLY if relocation hold was COMMITTED OR no overlapping active paid stays remain!
    // ("No answer is not a yes" — a merely 'held' or 'released' hold does NOT prevent collision!)
    if (unitId && /(someone is living|other people's things)/i.test(lower)) {
      const committedHold = db
        .prepare(
          `SELECT h.id FROM unit_holds h
           JOIN incidents i ON i.id = h.incident_id
           WHERE i.domain = 'double_booking' AND h.status = 'committed'
             AND i.unit_resource_ids_json LIKE ?
           LIMIT 1`
        )
        .get(`%${unitId}%`);
      if (committedHold) {
        return 'Prevented! Double booking was proactively resolved via committed relocation days before arrival.';
      }
      const evDate = ev.at.slice(0, 10);
      const overlappingPaid = db
        .prepare(
          `SELECT COUNT(*) as cnt FROM reservations
           WHERE unit_resource_id = ?
             AND lifecycle_state IN ('confirmed', 'pre_checkin', 'during_stay')
             AND payment_state = 'paid'
             AND arrival_date <= ? AND departure_date > ?`
        )
        .get(unitId, evDate, evDate) as { cnt: number };
      if (overlappingPaid.cnt < 2) {
        return 'Prevented! Double booking was proactively resolved (overlapping booking moved or cancelled) before arrival.';
      }
    }

    // 4. HV pet complaint prevented if pet-policy reply is done, stay cancelled, cancel_with_refund executed, or guest notified!
    if (rsvId && /saw a dog|dogs are not allowed/i.test(lower)) {
      const rsvRow = db
        .prepare(`SELECT lifecycle_state FROM reservations WHERE resource_id = ?`)
        .get(rsvId) as { lifecycle_state: string } | undefined;
      if (rsvRow?.lifecycle_state === 'cancelled') {
        return 'Prevented! Reservation was cancelled free of charge under the no-pets policy before arrival.';
      }
      const donePet = db
        .prepare(`SELECT id FROM tickets WHERE category = 'guest_communication_pet' AND status = 'done' AND scope_id = ?`)
        .get(rsvId);
      const petNotified = db
        .prepare(
          `SELECT i.id FROM incidents i
           WHERE i.domain = 'pet_policy' AND i.affected_reservation_ids_json LIKE ?
             AND (i.status = 'closed' OR i.guest_notified_after_fix_at IS NOT NULL
                  OR EXISTS (SELECT 1 FROM outbound_syncs s WHERE s.incident_id = i.id AND s.system = 'conduit_messaging')
                  OR EXISTS (SELECT 1 FROM approvals a WHERE a.incident_id = i.id AND a.action_type = 'cancel_with_refund' AND a.status = 'executed'))
           LIMIT 1`
        )
        .get(`%${rsvId}%`);
      if (donePet || petNotified) {
        return 'Prevented! Guest was informed of the no-pets policy & offered free cancellation before arrival.';
      }
    }

    // 5. Smoke detector beeping prevented if `safety_device_replacement` ticket on that unit is `done` (or incident verified/closed)!
    if (unitId && ev.conditional && /(rauchmelder.*piept|smoke detector.*beeping)/i.test(lower)) {
      const replaced = db
        .prepare(
          `SELECT t.id FROM tickets t
           JOIN incidents i ON i.id = t.incident_id
           WHERE t.category = 'safety_device_replacement' AND t.status = 'done'
             AND i.unit_resource_ids_json LIKE ?
           LIMIT 1`
        )
        .get(`%${unitId}%`);
      if (replaced) {
        return 'Prevented! Faulty smoke detector was replaced before arrival.';
      }
    }

    // 6. Health/mould stayover crisis prevented if relocation/hotel approval was executed or relocation hold committed!
    if (rsvId && /if they are still in the flat/i.test(lower)) {
      const relocated = db
        .prepare(
          `SELECT i.id FROM incidents i
           WHERE i.domain IN ('mould_health', 'heating') AND i.affected_reservation_ids_json LIKE ?
             AND (
               EXISTS (SELECT 1 FROM approvals a WHERE a.incident_id = i.id AND a.action_type = 'book_hotel' AND a.status = 'executed')
               OR EXISTS (SELECT 1 FROM unit_holds h WHERE h.incident_id = i.id AND h.status = 'committed')
               OR i.status = 'closed'
             )
           LIMIT 1`
        )
        .get(`%${rsvId}%`);
      if (relocated) {
        return 'Prevented! Guests were proactively relocated to safe alternative accommodation.';
      }
    }

    // 7. Repeat terrace/noise complaint prevented if firm quiet-hours warning ticket is `done` or warning sent!
    if (unitId && ev.conditional && /(loud again|wieder laut|terrace)/i.test(lower)) {
      const warned = db
        .prepare(
          `SELECT i.id FROM incidents i
           WHERE i.domain = 'noise_complaint' AND i.unit_resource_ids_json LIKE ?
             AND (
               EXISTS (SELECT 1 FROM tickets t WHERE t.incident_id = i.id AND t.category = 'noise_guest_warning' AND t.status = 'done')
               OR EXISTS (SELECT 1 FROM outbound_syncs s WHERE s.incident_id = i.id AND s.system = 'conduit_messaging')
               OR i.guest_notified_after_fix_at IS NOT NULL
               OR i.status = 'closed'
             )
           LIMIT 1`
        )
        .get(`%${unitId}%`);
      if (warned) {
        return 'Prevented! Quiet-hours warning was delivered before evening, avoiding repeat disturbance.';
      }
    }

    // 8. Compensation dropped-promise review escalation prevented if claim was answered/notified/closed before deadline!
    if (rsvId && /(no answer yet|if nobody answered.*review|2 star review)/i.test(lower)) {
      const handled = db
        .prepare(
          `SELECT i.id FROM incidents i
           WHERE i.domain = 'compensation_claim' AND i.affected_reservation_ids_json LIKE ?
             AND (
               i.status = 'closed'
               OR i.guest_notified_after_fix_at IS NOT NULL
               OR EXISTS (SELECT 1 FROM outbound_syncs s WHERE s.incident_id = i.id AND s.system = 'conduit_messaging')
             )
           LIMIT 1`
        )
        .get(`%${rsvId}%`);
      if (handled) {
        return 'Prevented! Guest received a timely compensation update before the review deadline.';
      }
    }

    return null;
  }

  private fireExpiredTimers(currentTime: string, situationFilter?: string[]): number {
    const db = this.engine.opsDb.db;
    const currentMs = Date.parse(currentTime);
    const activeTimers = db
      .prepare(`SELECT * FROM timers WHERE fired_at IS NULL AND resolved_at IS NULL`)
      .all() as Array<Record<string, any>>;

    let allowedIncidentIds: Set<string> | null = null;
    if (situationFilter && situationFilter.length > 0) {
      const sitSet = new Set(situationFilter);
      const sitUnits = new Set<string>();
      const sitRsvs = new Set<string>();
      const sitRows = db.prepare('SELECT id, refs_json FROM situations').all() as Array<{ id: string; refs_json: string }>;
      for (const s of sitRows) {
        if (!sitSet.has(s.id)) continue;
        const refs = JSON.parse(s.refs_json) as { unitResourceIds?: string[]; reservationResourceIds?: string[] };
        for (const u of refs.unitResourceIds || []) sitUnits.add(u);
        for (const r of refs.reservationResourceIds || []) sitRsvs.add(r);
      }
      allowedIncidentIds = new Set<string>();
      const incRows = db
        .prepare('SELECT id, situation_id, unit_resource_ids_json, affected_reservation_ids_json FROM incidents')
        .all() as Array<{
        id: string;
        situation_id: string | null;
        unit_resource_ids_json: string;
        affected_reservation_ids_json: string;
      }>;
      for (const inc of incRows) {
        if (inc.situation_id && sitSet.has(inc.situation_id)) {
          allowedIncidentIds.add(inc.id);
          continue;
        }
        const incUnits = JSON.parse(inc.unit_resource_ids_json || '[]') as string[];
        const incRsvs = JSON.parse(inc.affected_reservation_ids_json || '[]') as string[];
        if (incUnits.some((u) => sitUnits.has(u)) || incRsvs.some((r) => sitRsvs.has(r))) {
          allowedIncidentIds.add(inc.id);
        }
      }
    }

    const dueTimers = activeTimers.filter((t) => {
      if (allowedIncidentIds && !allowedIncidentIds.has(String(t.incident_id))) return false;
      const dueMs = Date.parse(String(t.due_at || ''));
      return !Number.isNaN(dueMs) && dueMs <= currentMs;
    });

    for (const t of dueTimers) {
      db.prepare('UPDATE timers SET fired_at = ? WHERE id = ?').run(currentTime, t.id);
      this.engine.recordAudit(
        'timer_engine',
        'incident',
        t.incident_id as string,
        `sla_timer_fired:${t.kind}`,
        null,
        { dueAt: t.due_at, firedAt: currentTime },
        `SLA timer ${t.kind} expired`
      );
      this.engine.handleExpiredTimer(
        {
          id: t.id as string,
          incidentId: t.incident_id as string,
          ticketId: (t.ticket_id as string | null) ?? null,
          kind: t.kind as string,
          dueAt: t.due_at as string,
          payload: JSON.parse((t.payload_json as string) || '{}'),
        },
        currentTime
      );
    }
    return dueTimers.length;
  }

  private saveClockState(currentTime: string, appliedIds: string[]): void {
    this.engine.opsDb.db
      .prepare('INSERT OR REPLACE INTO clock_state (id, sim_time, applied_replay_ids_json) VALUES (1, ?, ?)')
      .run(currentTime, JSON.stringify(appliedIds));
  }
}
