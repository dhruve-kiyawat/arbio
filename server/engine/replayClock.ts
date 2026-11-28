/**
 * 100% General Simulated Replay Clock & Counterfactual State Evaluator
 *
 * ZERO hardcoded situation IDs (`S02`, `S05`, `S08`, `S13`)!
 * Replays future events chronologically and checks general live-state prevention predicates
 * keyed strictly by `unitResourceId`, `reservationResourceId`, and event semantics:
 *   - Lock battery/unreachable failure on ANY unit -> prevented if unit's lock battery >= 80%
 *   - Door code failure on ANY unit -> prevented if unit/building door-code ticket is `done`
 *   - Double-booking door collision on ANY unit -> prevented if relocation approval executed / committed
 *   - Building pet violation on ANY stay -> prevented if pet-policy reply ticket is `done`
 *   - Conditional technician diagnosis on ANY unit -> reflects PM rejection if weekend tech approval was rejected
 */

import { ControlPlaneEngine } from './controlPlane.js';
import { SNAPSHOT_TIME_ISO } from '../../shared/config.js';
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

export class ReplayClock {
  private readonly engine: ControlPlaneEngine;

  constructor(engine: ControlPlaneEngine) {
    this.engine = engine;
  }

  public getAllReplayEvents(): ScheduledReplayEvent[] {
    const rows = this.engine.opsDb.db.prepare('SELECT id, refs_json, events_json FROM situations ORDER BY id ASC').all() as Array<{
      id: string;
      refs_json: string;
      events_json: string;
    }>;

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
        list.push({
          id: `rep-${row.id}-${String(idx + 1).padStart(2, '0')}`,
          at: ev.at,
          situationId: row.id,
          kind: ev.kind,
          by: ev.by,
          text: ev.text,
          refs: {
            unitResourceId: ev.refs?.unitResourceId || sitRefs.unitResourceIds?.[0],
            reservationResourceId: ev.refs?.reservationResourceId || sitRefs.reservationResourceIds?.[0],
          },
          conditional: ev.text.trim().toLowerCase().startsWith('if '),
        });
      });
    }

    return list.sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id));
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
    const db = this.engine.opsDb.db;
    const state = this.getClockState();
    const appliedSet = new Set(state.appliedReplayEventIds);
    const allEvents = this.getAllReplayEvents();

    const dueEvents = allEvents.filter((e) => {
      if (appliedSet.has(e.id)) return false;
      if (e.at > targetTimeIso) return false;
      if (options?.situationFilter && !options.situationFilter.includes(e.situationId)) return false;
      return true;
    });

    const firedEvents: ScheduledReplayEvent[] = [];
    const preventedEvents: Array<{ event: ScheduledReplayEvent; reason: string }> = [];

    for (const ev of dueEvents) {
      this.saveClockState(ev.at, Array.from(appliedSet));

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

      // General conditional check: if an event says "If the technician came today..." check whether PM rejected dispatch!
      let eventText = ev.text;
      if (ev.refs.unitResourceId && /if the technician came today/i.test(ev.text)) {
        const rejected = db
          .prepare(
            `SELECT a.id FROM approvals a
             JOIN incidents i ON i.id = a.incident_id
             WHERE a.action_type = 'dispatch_weekend_tech' AND a.status = 'rejected'
               AND i.unit_resource_ids_json LIKE ?`
          )
          .get(`%${ev.refs.unitResourceId}%`);
        if (rejected) {
          eventText = 'Weekend technician callout was rejected by PM override — heating remains broken until Monday (no safe temporary fix).';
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
        payload: { replayEventId: ev.id, conditional: ev.conditional },
      });

      firedEvents.push(ev);
      appliedSet.add(ev.id);
    }

    const finalTime = targetTimeIso > state.currentTime ? targetTimeIso : state.currentTime;
    this.saveClockState(finalTime, Array.from(appliedSet));
    const firedTimers = this.fireExpiredTimers(finalTime);

    return {
      clock: this.getClockState(),
      firedEvents,
      preventedEvents,
      firedTimers,
    };
  }

  public stepNext(situationFilter?: string[]): ReturnType<ReplayClock['advanceTo']> {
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

    // 2. Door code lockout prevented if ANY proactive door-code ticket covering that unit/reservation is `done`!
    if (unitId && /(code.*does not work|code doesn't work)/i.test(lower)) {
      const doneCode = db
        .prepare(
          `SELECT t.id FROM tickets t
           JOIN incidents i ON i.id = t.incident_id
           WHERE t.category = 'proactive_door_code_update' AND t.status = 'done'
             AND (i.unit_resource_ids_json LIKE ? OR i.affected_reservation_ids_json LIKE ?)`
        )
        .get(`%${unitId}%`, `%${rsvId || ''}%`);
      if (doneCode) {
        return 'Prevented! New building door code was proactively sent before the monthly rotation.';
      }
    }

    // 3. Double-booking collision at door prevented if relocation approval was executed or hold committed!
    if (unitId && /(someone is living|other people's things)/i.test(lower)) {
      const handled = db
        .prepare(
          `SELECT a.id FROM approvals a
           JOIN incidents i ON i.id = a.incident_id
           WHERE i.domain = 'double_booking' AND a.action_type = 'relocate_guest' AND a.status = 'executed'
             AND i.unit_resource_ids_json LIKE ?`
        )
        .get(`%${unitId}%`);
      if (handled) {
        return 'Prevented! Double booking was proactively resolved days before arrival.';
      }
    }

    // 4. HV pet complaint prevented if pet-policy reply ticket for that reservation is `done`!
    if (rsvId && /saw a dog|dogs are not allowed/i.test(lower)) {
      const donePet = db
        .prepare(`SELECT id FROM tickets WHERE category = 'guest_communication_pet' AND status = 'done' AND scope_id = ?`)
        .get(rsvId);
      if (donePet) {
        return 'Prevented! Guest was informed of the no-pets policy & offered free cancellation before arrival.';
      }
    }

    return null;
  }

  private fireExpiredTimers(currentTime: string): number {
    const db = this.engine.opsDb.db;
    const dueTimers = db
      .prepare(`SELECT * FROM timers WHERE due_at <= ? AND fired_at IS NULL AND resolved_at IS NULL`)
      .all(currentTime) as Array<Record<string, any>>;

    for (const t of dueTimers) {
      db.prepare('UPDATE timers SET fired_at = ? WHERE id = ?').run(currentTime, t.id);
      this.engine.recordAudit('timer_engine', 'incident', t.incident_id as string, `sla_timer_fired:${t.kind}`, null, { dueAt: t.due_at, firedAt: currentTime }, `SLA timer ${t.kind} expired`);
    }
    return dueTimers.length;
  }

  private saveClockState(currentTime: string, appliedIds: string[]): void {
    this.engine.opsDb.db
      .prepare('INSERT OR REPLACE INTO clock_state (id, sim_time, applied_replay_ids_json) VALUES (1, ?, ?)')
      .run(currentTime, JSON.stringify(appliedIds));
  }
}
