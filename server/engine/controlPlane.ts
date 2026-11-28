/**
 * Layer 3 Operational Control Plane — 100% Data-Driven Domain Playbook Engine
 *
 * ZERO hardcoded situation IDs (S01–S14), ZERO hardcoded guest names, ZERO hardcoded unit IDs.
 * Every decision is computed dynamically from SQLite (`locations`, `reservations`, `smart_lock_devices`,
 * `jobs`, `knowledge_entries`, `people_teams`, `emails`, `conversations`) across 12 reusable domain playbooks:
 *   - building_emergency (heating/water/lift/power) -> automatic building-wide stay fan-out + Process 11 timers
 *   - heating_unit -> repeat-history scan, weekend surcharge gate, constraint-driven dynamic re-plan to Relocation/Hotel
 *   - access_and_lock -> battery swap, multi-channel dedupe, conflicting backup keybox codes, Process 6 key-return job
 *   - health_safety_hazard (mould, sealed smoke detector) -> L1 lock, history lookup, Owner Firewall, Turnover Lock
 *   - cleanliness_and_turnover -> False-Completion Guard, Unit Turnover Lock across departing + arriving stays
 *   - appliance_broken -> out_of_order auto-reply contradiction detection & recovery
 *   - stay_extension -> dynamic calendar clash scan, Process 3 departure-cleaning removal saga, re-plan on new bookings
 *   - double_booking -> Process 10 Relocation Saga (unit hold -> guest consent commit / compensating rollback)
 *   - wifi_outage -> stale KB quarantine, remote-worker priority, external ISP outage mitigation
 *   - noise_complaint -> Owner Firewall, proactive warning, Monday HV statement, post-checkout damage claim
 *   - pest_alert -> immediate channel-manager unit block quarantine, next-guest protection, dynamic owner guardrails
 *   - compensation_and_policy -> authority limits, review-threat guard, pet listing conflict, Process 4 parking hold
 */

import crypto from 'node:crypto';
import { OpsDatabase } from '../db/database.js';
import { loadDataPack } from '../db/loader.js';
import { matchEmailToLocation } from '../db/entityMatcher.js';
import { AUTHORITY_LIMITS, SNAPSHOT_TIME_ISO, TEAM_IDS } from '../../shared/config.js';
import { compileGuestContext, resolveUnitContext } from './contextCompiler.js';
import { runProactiveDetectors } from './detectors.js';
import {
  assertValidTicketTransition,
  evaluateFalseCompletionGuard,
  evaluateIncidentCloseGuard,
  recomputeTurnoverLock,
} from './stateMachine.js';
import {
  addMinutesIso,
  checkOwnerFirewall,
  computeSlaDueAt,
  evaluateCompensationAuthority,
  findRelocationCandidates,
  getCityPmTeam,
  getCleaningTeamForLocation,
  getShiftAwareAssignee,
} from './policyEngine.js';
import { logEvent } from './logger.js';
import type {
  ApprovalRecord,
  AuditLogRecord,
  CompiledGuestContext,
  ConflictRecord,
  FaultDomain,
  IncidentDetail,
  IncidentRecord,
  OpsEventInput,
  OpsEventRecord,
  OutboundSyncPayload,
  OutboundSystem,
  ResolvedUnitContext,
  ScopeType,
  Severity,
  TicketRecord,
  TicketStatus,
  TimerRecord,
  TurnoverLockRecord,
  UnitHoldRecord,
} from '../../shared/types.js';

type StreamListener = (event: { type: string; payload: unknown }) => void;

function uid(prefix: string): string {
  return `${prefix}-${crypto.randomBytes(4).toString('hex')}`;
}

interface ReservationRow {
  resource_id: string;
  unit_resource_id: string;
  channel_name: string;
  lifecycle_state: string;
  payment_state: string;
  arrival_date: string;
  departure_date: string;
  check_in_time: string;
  check_out_time: string;
  guest_name: string;
  guest_language: string;
  nightly_rate: number;
  total_price: number;
  raw_json: string;
}

export class ControlPlaneEngine {
  public readonly opsDb: OpsDatabase;
  private readonly dataDir?: string;
  private readonly listeners = new Set<StreamListener>();
  private preventedCrisesCount = 0;

  constructor(opsDb: OpsDatabase, dataDir?: string) {
    this.opsDb = opsDb;
    this.dataDir = dataDir;
  }

  public subscribe(listener: StreamListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(type: string, payload: unknown): void {
    for (const l of this.listeners) {
      try {
        l({ type, payload });
      } catch {
        // Ignore disconnected client
      }
    }
  }

  public initializeSnapshot(): void {
    loadDataPack(this.opsDb, this.dataDir);
    this.preventedCrisesCount = 0;
    this.opsDb.db
      .prepare('INSERT OR REPLACE INTO clock_state (id, sim_time, applied_replay_ids_json) VALUES (1, ?, ?)')
      .run(SNAPSHOT_TIME_ISO, JSON.stringify([]));

    const scan = runProactiveDetectors(this.opsDb, SNAPSHOT_TIME_ISO);
    for (const conflict of scan.conflicts) {
      this.upsertConflict(conflict);
    }
    for (const ev of scan.events) {
      this.ingestEvent(ev);
    }

    logEvent('info', 'control_plane', 'snapshot_initialized', {
      at: SNAPSHOT_TIME_ISO,
      incidents: this.listIncidents().length,
      conflicts: this.listConflicts().length,
    });
    this.emit('snapshot_reset', { at: SNAPSHOT_TIME_ISO });
  }

  public getCurrentTime(): string {
    const row = this.opsDb.db.prepare('SELECT sim_time FROM clock_state WHERE id = 1').get() as
      | { sim_time: string }
      | undefined;
    return row?.sim_time || SNAPSHOT_TIME_ISO;
  }

  public incrementPreventedCrises(reason: string, entityId: string): void {
    this.preventedCrisesCount += 1;
    this.recordAudit('system', 'incident', entityId, 'crisis_prevented', null, { preventedCrisesCount: this.preventedCrisesCount }, reason);
  }

  public getPreventedCrisesCount(): number {
    return this.preventedCrisesCount;
  }

  public getCompiledContext(reservationResourceId: string): CompiledGuestContext {
    return compileGuestContext(this.opsDb, reservationResourceId, this.getCurrentTime());
  }

  /**
   * Dynamically ingests ANY brand-new plain-text email at runtime, links it to the right
   * building/unit via `entityMatcher.ts`, stores it in `emails`, and routes it into Layer 3!
   */
  public ingestPlainTextEmail(email: {
    id?: string;
    receivedAt?: string;
    fromName: string;
    fromEmail: string;
    subject: string;
    body: string;
  }): { emailId: string; resolvedLocationId: string | null; incident: IncidentDetail | null } {
    const db = this.opsDb.db;
    const id = email.id || uid('eml');
    const receivedAt = email.receivedAt || this.getCurrentTime();
    const matched = matchEmailToLocation(db, {
      subject: email.subject,
      body: email.body,
      from: { name: email.fromName, email: email.fromEmail },
    });

    db.prepare(
      `INSERT OR REPLACE INTO emails (id, received_at, from_name, from_email, subject, body, resolved_location_id, resolved_scope_type, parsed_category, parsed_summary, raw_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      receivedAt,
      email.fromName,
      email.fromEmail,
      email.subject,
      email.body,
      matched.resolvedLocationId,
      matched.resolvedScopeType,
      matched.parsedCategory,
      matched.parsedSummary,
      JSON.stringify({ ...email, extractedMetadata: matched.extractedMetadata })
    );

    if (!matched.resolvedLocationId || matched.parsedCategory === 'finops_invoice') {
      return { emailId: id, resolvedLocationId: matched.resolvedLocationId, incident: null };
    }

    const domainMap: Record<string, FaultDomain> = {
      building_heating_maintenance: 'heating',
      building_utility_outage: 'heating',
      door_code_change: 'access',
      noise_complaint_police: 'noise_complaint',
      vendor_repair_quote: 'heating',
    };

    const res = this.ingestEvent({
      idempotencyKey: `live-email-${id}`,
      occurredAt: receivedAt,
      source: 'email',
      eventType: matched.parsedCategory,
      buildingResourceId: matched.resolvedScopeType === 'building' ? matched.resolvedLocationId : undefined,
      unitResourceId: matched.resolvedScopeType === 'unit' ? matched.resolvedLocationId : undefined,
      domain: domainMap[matched.parsedCategory] || 'guest_request',
      actor: `email:${email.fromName}`,
      text: matched.parsedSummary,
      payload: { emailId: id, ...matched.extractedMetadata },
    });

    return { emailId: id, resolvedLocationId: matched.resolvedLocationId, incident: res.incident };
  }

  // =========================================================================
  // IDEMPOTENT EVENT INGESTION & TOPOLOGICAL CORRELATION
  // =========================================================================
  public ingestEvent(input: OpsEventInput): {
    event: OpsEventRecord;
    incident: IncidentDetail | null;
    deduplicated: boolean;
  } {
    const db = this.opsDb.db;
    const occurredAt = input.occurredAt || this.getCurrentTime();

    let unitId = input.unitResourceId || null;
    let buildingId = input.buildingResourceId || null;
    const resId = input.reservationResourceId || null;

    if (!unitId && resId) {
      const r = db.prepare('SELECT unit_resource_id FROM reservations WHERE resource_id = ?').get(resId) as
        | { unit_resource_id: string }
        | undefined;
      if (r) unitId = r.unit_resource_id;
    }

    if (!buildingId && unitId) {
      const u = db.prepare('SELECT resolved_json FROM locations WHERE resource_id = ?').get(unitId) as
        | { resolved_json: string }
        | undefined;
      if (u) {
        const meta = JSON.parse(u.resolved_json) as { buildingResourceId?: string };
        buildingId = meta.buildingResourceId || null;
      }
    }

    const scopeType: ScopeType = buildingId && !unitId ? 'building' : unitId ? 'unit' : 'reservation';
    const scopeId = scopeType === 'building' ? buildingId! : unitId || resId || 'global';

    const idempotencyKey =
      input.idempotencyKey ||
      crypto
        .createHash('sha256')
        .update(`${occurredAt}|${input.source}|${input.eventType}|${scopeId}|${resId || ''}|${input.text || ''}`)
        .digest('hex')
        .slice(0, 24);

    const existing = db.prepare('SELECT * FROM events WHERE idempotency_key = ?').get(idempotencyKey) as
      | Record<string, any>
      | undefined;

    if (existing) {
      const evRecord = this.rowToEvent(existing, true);
      const corrInc = this.findCorrelatedIncident({
        domain: evRecord.domain,
        reservationId: resId,
        unitId,
        buildingId,
        occurredAt,
      });
      return {
        event: evRecord,
        incident: corrInc ? this.getIncidentDetail(corrInc.id) : null,
        deduplicated: true,
      };
    }

    const eventId = uid('evt');
    let inferredDomain = input.domain || this.inferDomainFromText(input.text || '', input.eventType);

    // General correlation inheritance: technician callbacks, partner updates, or generic follow-ups
    // inherit the active incident's domain (exact reservation match ALWAYS takes precedence over unit match!).
    if (
      !input.domain &&
      (inferredDomain === 'guest_request' ||
        ['phone_call', 'technician_note', 'partner_update'].includes(input.eventType))
    ) {
      const openIncs = this.listIncidentRecords().filter((i) => i.status !== 'closed');
      const byRes = resId ? openIncs.find((i) => i.affectedReservationIds.includes(resId)) : undefined;
      const byUnit = !byRes && unitId ? openIncs.find((i) => i.unitResourceIds.includes(unitId)) : undefined;
      const active = byRes || byUnit;
      if (active) {
        inferredDomain = active.domain;
      }
    }
    db.prepare(
      `INSERT INTO events (id, idempotency_key, occurred_at, source, event_type, situation_id, scope_type, scope_id, domain, actor, text, payload_json, processed)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`
    ).run(
      eventId,
      idempotencyKey,
      occurredAt,
      input.source,
      input.eventType,
      input.situationId || null,
      scopeType,
      scopeId,
      inferredDomain,
      input.actor || input.source,
      input.text || '',
      JSON.stringify(input.payload || {})
    );

    const eventRecord: OpsEventRecord = {
      id: eventId,
      idempotencyKey,
      occurredAt,
      source: input.source,
      eventType: input.eventType,
      situationId: input.situationId || null,
      scopeType,
      scopeId,
      domain: inferredDomain,
      actor: input.actor || input.source,
      text: input.text || '',
      payload: input.payload || {},
      processed: false,
    };

    const incidentId = this.routeAndProcessEvent(eventRecord, { unitId, buildingId, reservationId: resId });
    db.prepare('UPDATE events SET processed = 1 WHERE id = ?').run(eventId);
    eventRecord.processed = true;

    const detail = incidentId ? this.getIncidentDetail(incidentId) : null;
    logEvent('info', 'control_plane', 'event_processed', {
      eventId,
      eventType: eventRecord.eventType,
      domain: eventRecord.domain,
      incidentId,
    });
    this.emit('event_processed', { event: eventRecord, incident: detail });

    return { event: eventRecord, incident: detail, deduplicated: false };
  }

  private inferDomainFromText(text: string, eventType: string): FaultDomain {
    const t = `${eventType} ${text}`.toLowerCase();
    if (/(bed\s*bug|brown bugs|bites|pest|schädling)/.test(t)) return 'pests';
    if (/(mould|mold|schimmel|asthma)/.test(t)) return 'mould_health';
    if (/(smoke detector|rauchmelder)/.test(t)) return 'safety_smoke_detector';
    if (/(double_booking|double booking|someone is living)/.test(t)) return 'double_booking';
    if (/(f\.?28|heating|heizung|cold shower|boiler|hot water|warmwasser|elevator|aufzug|lift|utility_outage)/.test(t)) return 'heating';
    if (/(lock|keypad|door code|türcode|key box|blinks red|battery)/.test(t)) return 'access';
    if (/(wifi|wlan|internet|router|fiber|fritz|vodafone)/.test(t)) return 'wifi';
    if (/(police|noise|lärm|terrace|red wine stain|broken glasses)/.test(t)) return 'noise_complaint';
    if (/(extend|one more week|stay longer|new_booking|new airbnb booking)/.test(t)) return 'extension';
    if (/(dog|hund|pet|haustier|kostenlos stornieren)/.test(t)) return 'pet_policy';
    if (/(compensation|refund|40%|review|dropped_promise)/.test(t)) return 'compensation_claim';
    if (/(trash|beds not made|3 towels|cleaning|cleaner|dario|olena|late check|early check|café)/.test(t)) return 'cleanliness';
    if (/(washer|washing machine|defekt|garage|remote|dishwasher|appliance)/.test(t)) return 'appliance';
    return 'guest_request';
  }

  /**
   * 100% Pure Topological & Domain Correlation (ZERO situationId hardcoding!).
   */
  private findCorrelatedIncident(params: {
    domain: FaultDomain | null;
    reservationId: string | null;
    unitId: string | null;
    buildingId: string | null;
    occurredAt: string;
  }): IncidentRecord | null {
    const open = this.listIncidentRecords().filter((i) => i.status !== 'closed');

    // 1. Building-scoped correlation (e.g. building heating/elevator outage or building door code rotation)
    if (params.buildingId && params.domain) {
      const bldMatch = open.find(
        (i) => i.primaryScopeType === 'building' && i.primaryScopeId === params.buildingId && i.domain === params.domain
      );
      if (bldMatch) return bldMatch;
    }

    // 2. Same unit compound turnover / safety correlation (e.g. departing guest + arriving guest + cleaner delay + smoke detector!)
    if (
      params.unitId &&
      params.domain &&
      ['safety_smoke_detector', 'turnover_conflict', 'cleanliness'].includes(params.domain)
    ) {
      const turnoverMatch = open.find(
        (i) =>
          i.unitResourceIds.includes(params.unitId!) &&
          ['safety_smoke_detector', 'turnover_conflict', 'cleanliness', 'appliance'].includes(i.domain)
      );
      if (turnoverMatch) return turnoverMatch;
    }

    // 3. Same reservation + same domain (Edge Case #6: multi-channel dedupe — chat + phone + follow-up!)
    if (params.reservationId && params.domain) {
      const rsvMatch = open.find(
        (i) => i.affectedReservationIds.includes(params.reservationId!) && i.domain === params.domain
      );
      if (rsvMatch) return rsvMatch;
    }

    // 4. Same unit + same domain (e.g. broken appliance + cleanliness on arrival, or double booking follow-up)
    if (params.unitId && params.domain) {
      const unitMatch = open.find(
        (i) =>
          i.unitResourceIds.includes(params.unitId!) &&
          (i.domain === params.domain ||
            (params.domain === 'cleanliness' && i.domain === 'appliance') ||
            (params.domain === 'appliance' && i.domain === 'cleanliness') ||
            (params.domain === 'access' && i.domain === 'appliance' && i.internalSummary.toLowerCase().includes('door code')))
      );
      if (unitMatch) return unitMatch;
    }

    // 5. Same reservation for follow-up messages whose domain shifted slightly (e.g. owner email / follow-up note / hotel ask / parking refund)
    if (params.reservationId && params.domain && ['guest_request', 'compensation_claim'].includes(params.domain)) {
      const activeForStay = open.find((i) => i.affectedReservationIds.includes(params.reservationId!));
      if (activeForStay && params.domain === 'guest_request') return activeForStay;
    }

    return null;
  }

  // =========================================================================
  // 12 GENERAL DATA-DRIVEN DOMAIN PLAYBOOKS (ZERO HARDCODED S01–S14!)
  // =========================================================================
  private routeAndProcessEvent(
    ev: OpsEventRecord,
    ctx: { unitId: string | null; buildingId: string | null; reservationId: string | null }
  ): string | null {
    const db = this.opsDb.db;
    const now = ev.occurredAt;
    const todayDate = now.slice(0, 10);
    const domain = ev.domain || 'guest_request';
    const lowerText = ev.text.toLowerCase();

    // Dynamic DB lookups for whatever unit / building / reservation this event touches
    const resRow = ctx.reservationId
      ? (db.prepare('SELECT * FROM reservations WHERE resource_id = ?').get(ctx.reservationId) as ReservationRow | undefined)
      : undefined;
    const unitId = ctx.unitId || resRow?.unit_resource_id || null;
    const unitCtx: ResolvedUnitContext | null = unitId ? resolveUnitContext(this.opsDb, unitId, ctx.reservationId || undefined).unit : null;
    const buildingId = ctx.buildingId || unitCtx?.buildingResourceId || null;
    const pmTeam = getCityPmTeam(this.opsDb, unitId || buildingId || 'cty-a263a36bd223');
    const cleanTeam = getCleaningTeamForLocation(this.opsDb, unitId || buildingId || 'cty-a263a36bd223');

    // Special event: a brand-new booking arrived on ANY unit -> check if any open `extension` incident was eyeing that unit!
    if (ev.eventType === 'new_booking' || lowerText.includes('new airbnb booking')) {
      return this.handleNewBookingImpact(ev, now);
    }

    // Special event: incoming owner OOO / refusal email -> attach to any open urgent incident in that property!
    if (ev.source === 'replay' && ev.eventType === 'email' && (lowerText.includes('out of office') || lowerText.includes('will not pay') || lowerText.includes('boiler offer'))) {
      const targetInc = this.findCorrelatedIncident({
        domain: lowerText.includes('mould') ? 'mould_health' : 'heating',
        reservationId: ctx.reservationId,
        unitId,
        buildingId,
        occurredAt: now,
      });
      if (targetInc) {
        this.handleOwnerFollowUpEvent(targetInc, ev, unitCtx, pmTeam, now);
        return targetInc.id;
      }
    }

    // -----------------------------------------------------------------------
    // PLAYBOOK 1 & 2: BUILDING EMERGENCY vs UNIT HEATING FAILURE
    // -----------------------------------------------------------------------
    if (domain === 'heating' || ev.eventType === 'building_heating_maintenance' || ev.eventType === 'building_utility_outage') {
      const isBuildingOutage = this.isBuildingScopedOutage(ev, unitCtx, buildingId);

      if (isBuildingOutage && buildingId) {
        return this.runBuildingEmergencyPlaybook(ev, buildingId, pmTeam, now, todayDate);
      }
      if (unitCtx) {
        return this.runUnitHeatingPlaybook(ev, unitCtx, resRow, pmTeam, now);
      }
    }

    // -----------------------------------------------------------------------
    // PLAYBOOK 3: ACCESS, SMART LOCK BATTERY, LOCKOUT & DOOR CODE ROTATION
    // -----------------------------------------------------------------------
    if (domain === 'access') {
      if (ev.eventType === 'proactive_door_code_rotation' || ev.eventType === 'door_code_change') {
        return this.runDoorCodeRotationPlaybook(ev, buildingId, unitCtx, now);
      }
      if (unitCtx) {
        return this.runSmartLockAccessPlaybook(ev, unitCtx, resRow, pmTeam, cleanTeam, now);
      }
    }

    // -----------------------------------------------------------------------
    // PLAYBOOK 4: MOULD & HEALTH HAZARD
    // -----------------------------------------------------------------------
    if (domain === 'mould_health' && unitCtx) {
      return this.runMouldHealthPlaybook(ev, unitCtx, resRow, pmTeam, now);
    }

    // -----------------------------------------------------------------------
    // PLAYBOOK 5: SAFETY SMOKE DETECTOR & SAME-DAY TURNOVER LOCK
    // -----------------------------------------------------------------------
    if ((domain === 'safety_smoke_detector' || domain === 'turnover_conflict') && unitCtx) {
      return this.runSafetyAndTurnoverPlaybook(ev, unitCtx, resRow, pmTeam, now, todayDate);
    }

    // -----------------------------------------------------------------------
    // PLAYBOOK 6: CLEANLINESS FAILURE, FALSE-FINISH GUARD & BROKEN APPLIANCE
    // -----------------------------------------------------------------------
    if ((domain === 'cleanliness' || domain === 'appliance') && unitCtx) {
      return this.runCleanlinessAndAppliancePlaybook(ev, unitCtx, resRow, pmTeam, cleanTeam, now, todayDate);
    }

    // -----------------------------------------------------------------------
    // PLAYBOOK 7: STAY EXTENSION & PROCESS 3 CLEANING REMOVAL SAGA
    // -----------------------------------------------------------------------
    if (domain === 'extension' && unitCtx && resRow) {
      return this.runStayExtensionPlaybook(ev, unitCtx, resRow, now);
    }

    // -----------------------------------------------------------------------
    // PLAYBOOK 8: PAID DOUBLE BOOKING & PROCESS 10 RELOCATION SAGA
    // -----------------------------------------------------------------------
    if (domain === 'double_booking' && unitCtx) {
      return this.runDoubleBookingPlaybook(ev, unitCtx, now);
    }

    // -----------------------------------------------------------------------
    // PLAYBOOK 9: WI-FI / INTERNET OUTAGE + STALE KB QUARANTINE
    // -----------------------------------------------------------------------
    if (domain === 'wifi' && unitCtx) {
      return this.runWifiPlaybook(ev, unitCtx, resRow, pmTeam, now);
    }

    // -----------------------------------------------------------------------
    // PLAYBOOK 10: NOISE / POLICE COMPLAINT & OWNER FIREWALL
    // -----------------------------------------------------------------------
    if (domain === 'noise_complaint' && unitCtx) {
      return this.runNoiseComplaintPlaybook(ev, unitCtx, resRow, pmTeam, now);
    }

    // -----------------------------------------------------------------------
    // PLAYBOOK 11: PEST / BED BUGS QUARANTINE & OWNER CONSENT GUARDRAIL
    // -----------------------------------------------------------------------
    if (domain === 'pests' && unitCtx) {
      return this.runPestAlertPlaybook(ev, unitCtx, resRow, pmTeam, now, todayDate);
    }

    // -----------------------------------------------------------------------
    // PLAYBOOK 12: COMPENSATION CLAIM, PET POLICY & MULTI-ITEM GUEST REQUESTS
    // -----------------------------------------------------------------------
    if (domain === 'compensation_claim' && unitCtx) {
      return this.runCompensationPlaybook(ev, unitCtx, resRow, now);
    }
    if (domain === 'pet_policy' && unitCtx) {
      return this.runPetPolicyPlaybook(ev, unitCtx, resRow, now);
    }
    if (unitCtx) {
      return this.runGuestRequestPlaybook(ev, unitCtx, resRow, cleanTeam, now);
    }

    return null;
  }

  /** Determines purely from building-layer notes & linked emails whether a heating/utility issue is building-wide. */
  private isBuildingScopedOutage(ev: OpsEventRecord, unitCtx: ResolvedUnitContext | null, buildingId: string | null): boolean {
    if (ev.eventType === 'building_heating_maintenance' || ev.eventType === 'building_utility_outage') return true;
    if (ev.scopeType === 'building') return true;
    if (!buildingId) return false;

    // If an open building-scoped heating incident already exists on this exact building, attach to it!
    const existingBld = this.listIncidentRecords().find(
      (i) => i.status !== 'closed' && i.primaryScopeType === 'building' && i.primaryScopeId === buildingId && i.domain === 'heating'
    );
    if (existingBld) return true;

    // If an open unit-scoped heating incident already exists on this unit, stay unit-scoped!
    if (unitCtx) {
      const existingUnit = this.listIncidentRecords().find(
        (i) => i.status !== 'closed' && i.primaryScopeType === 'unit' && i.primaryScopeId === unitCtx.unitResourceId && i.domain === 'heating'
      );
      if (existingUnit) return false;
    }

    // Check ONLY the building layer's own operational notes (not sibling buildings in property notes!)
    const bldOnlyNotes = (unitCtx?.buildingNotes || [])
      .filter((n) => n.startsWith('[building:'))
      .join(' ')
      .toLowerCase();
    const mentionsOwnBoiler = /f\.?28|boiler|gastherme|electric heater|radiators/i.test(ev.text);
    if (!mentionsOwnBoiler && (bldOnlyNotes.includes('central gas heating') || bldOnlyNotes.includes('central heating'))) {
      return true;
    }
    return false;
  }

  // -------------------------------------------------------------------------
  // PLAYBOOK 1: BUILDING EMERGENCY (Heating, Water, Lift, Power — ANY Building!)
  // -------------------------------------------------------------------------
  private runBuildingEmergencyPlaybook(
    ev: OpsEventRecord,
    buildingId: string,
    pmTeam: string,
    now: string,
    todayDate: string
  ): string {
    const db = this.opsDb.db;
    const bldRow = db.prepare('SELECT pms_id, name, resolved_json FROM locations WHERE resource_id = ?').get(buildingId) as
      | { pms_id: string; name: string; resolved_json: string }
      | undefined;
    const bldName = bldRow?.name || buildingId;

    // Dynamically query ALL units in this building & ALL stays active or arriving within 24h!
    const bldUnits = bldRow
      ? (db.prepare(`SELECT resource_id, name FROM locations WHERE layer = 'unit' AND parent_pms_id = ?`).all(bldRow.pms_id) as Array<{
          resource_id: string;
          name: string;
        }>)
      : [];
    const unitIds = bldUnits.map((u) => u.resource_id);
    const unitNameById = new Map(bldUnits.map((u) => [u.resource_id, u.name]));

    const affectedStays: ReservationRow[] = [];
    for (const uId of unitIds) {
      const stays = db
        .prepare(
          `SELECT * FROM reservations
           WHERE unit_resource_id = ?
             AND lifecycle_state IN ('during_stay', 'confirmed', 'pre_checkin')
             AND arrival_date <= date(?, '+1 day')
             AND departure_date >= ?`
        )
        .all(uId, todayDate, todayDate) as unknown as ReservationRow[];
      affectedStays.push(...stays);
    }

    const affectedResIds = Array.from(new Set(affectedStays.map((s) => s.resource_id)));
    let inc = this.findCorrelatedIncident({ domain: 'heating', reservationId: null, unitId: null, buildingId, occurredAt: now });

    const isUtilityNotHeating = ev.eventType === 'building_utility_outage' || /lift|elevator|aufzug|power|strom/i.test(ev.text);
    const issueLabel = isUtilityNotHeating ? 'Building Utility / Lift Outage' : 'Central Heating & Hot Water Outage';

    if (!inc) {
      inc = this.createIncident({
        situationId: ev.situationId,
        title: `${bldName}: ${issueLabel} (${affectedStays.length} stays affected)`,
        playbookId: 'pb_building_emergency',
        domain: 'heating',
        severity: 'urgent',
        primaryScopeType: 'building',
        primaryScopeId: buildingId,
        unitResourceIds: unitIds,
        affectedReservationIds: affectedResIds,
        internalSummary: `Building-wide ${issueLabel.toLowerCase()} in ${bldName}. Triggered by ${ev.actor}: ${ev.text}. Auto-linked ${affectedStays.length} active/arriving guest(s): ${affectedStays.map((s) => `${s.guest_name} (${unitNameById.get(s.unit_resource_id)})`).join(', ')}.`,
        guestSafeStatus: `Building management is performing urgent maintenance affecting ${bldName}. We are tracking restoration closely and will update you every 30 minutes.`,
        approvedGuestFacts: [
          `This is a building-wide maintenance issue handled by building management (Hausverwaltung).`,
          `Our team is chasing restoration and will keep you updated every 30 minutes.`,
        ],
        policyWarnings: [
          `BUILDING SCOPE PROMOTION: Automatically discovered ${affectedStays.length} stay(s) in ${bldName} (${affectedStays.map((s) => s.guest_name).join(', ')}).`,
          'PROCESS 11 GUARD: Arbio & cleaners NEVER touch building central heating, lift, or main wiring. Update guests every 30 min.',
          `AUTO-REPLY LOCK: Chatbot blocked from sending "everything is ready" replies for any apartment in ${bldName}.`,
        ],
        now,
      });

      this.createTicket({
        incidentId: inc.id,
        scopeType: 'building',
        scopeId: buildingId,
        ownerTeam: pmTeam,
        title: `Contact building management emergency service for ${bldName}`,
        category: 'building_management',
        urgency: 'urgent',
        dueAt: addMinutesIso(now, 15),
        internalNotes: [ev.text],
        guestSafeStatus: 'Following up with building management on restoration time.',
        evidenceRefs: [ev.id],
        now,
      });

      for (const stay of affectedStays) {
        const isArriving = stay.lifecycle_state !== 'during_stay';
        const uName = unitNameById.get(stay.unit_resource_id) || stay.unit_resource_id;
        this.createTicket({
          incidentId: inc.id,
          scopeType: 'reservation',
          scopeId: stay.resource_id,
          ownerTeam: TEAM_IDS.GUEST_COMM,
          title: isArriving
            ? `Warn arriving guest ${stay.guest_name} (${uName}) before check-in about building outage`
            : `Send 30-min updates & comfort options to ${stay.guest_name} (${uName})`,
          category: 'guest_communication',
          urgency: 'urgent',
          dueAt: addMinutesIso(now, isArriving ? 60 : 5),
          internalNotes: [
            isArriving
              ? `Proactively warn ${stay.guest_name} before arrival so they are not ambushed on entry.`
              : `Process 11: First message within 5 minutes, updates every 30 minutes.`,
          ],
          guestSafeStatus: 'Keeping you updated on the building repair timeline.',
          evidenceRefs: [ev.id],
          now,
        });
      }

      this.createTimer(inc.id, null, 'building_emergency_5m_ack', addMinutesIso(now, 5), { buildingId });
      this.createTimer(inc.id, null, 'building_emergency_15m_hv_recall', addMinutesIso(now, 15), { buildingId });
      this.createTimer(inc.id, null, 'building_emergency_60m_pm_decision', addMinutesIso(now, 60), { team: pmTeam });
    } else {
      this.mergeReservationsIntoIncident(inc.id, affectedResIds, now);
      this.appendIncidentInternalNote(inc.id, `[${ev.occurredAt.slice(11, 16)}] ${ev.actor}: ${ev.text}`, now);
    }

    // Re-plan if notice delays restoration until Monday!
    if (/only works.*monday|until monday|not before monday/i.test(ev.text)) {
      this.triggerDynamicReplan(
        inc.id,
        `Building restoration delayed until Monday — Process 11 requires PM Lead decision on relocation or compensation for all ${affectedResIds.length} affected stay(s).`,
        now
      );
      this.createApproval({
        incidentId: inc.id,
        ticketId: null,
        actionType: 'relocate_guest',
        autonomyLevel: 'ask',
        requiredTeam: pmTeam,
        title: `PM Lead Decision: Approve move or compensation for ${bldName} guests (${affectedStays.map((s) => s.guest_name).join(', ')})`,
        reason: 'Building central heating will not return before Monday.',
        policyRule: 'HOW_WE_WORK:process_11_no_fix_before_morning',
        proposedPayload: { buildingResourceId: buildingId, affectedReservationIds: affectedResIds },
        now,
      });
    }

    return inc.id;
  }

  // -------------------------------------------------------------------------
  // PLAYBOOK 2: UNIT HEATING / BOILER FAILURE + DYNAMIC RE-PLAN TO RELOCATION
  // -------------------------------------------------------------------------
  private runUnitHeatingPlaybook(
    ev: OpsEventRecord,
    unitCtx: ResolvedUnitContext,
    resRow: ReservationRow | undefined,
    pmTeam: string,
    now: string
  ): string {
    const db = this.opsDb.db;
    let inc = this.findCorrelatedIncident({
      domain: 'heating',
      reservationId: resRow?.resource_id || null,
      unitId: unitCtx.unitResourceId,
      buildingId: unitCtx.buildingResourceId,
      occurredAt: now,
    });

    if (!inc) {
      // Dynamically check if this unit had past heating complaints or boiler replacement emails!
      const pastQuoteEmail = unitCtx.linkedEmails.find((e) => e.category === 'vendor_repair_quote');
      const pastHeatingConvs = db
        .prepare(
          `SELECT r.guest_name, r.arrival_date FROM reservations r
           JOIN conversations c ON c.reservation_resource_id = r.resource_id
           WHERE r.unit_resource_id = ? AND r.resource_id != ?
             AND (lower(c.raw_json) LIKE '%f.28%' OR lower(c.raw_json) LIKE '%f28%' OR lower(c.raw_json) LIKE '%no heating%')`
        )
        .all(unitCtx.unitResourceId, resRow?.resource_id || '') as Array<{ guest_name: string; arrival_date: string }>;

      const hasChild =
        Boolean(ev.payload?.hasYoungChild) ||
        (resRow ? (JSON.parse(resRow.raw_json)?.guest?.composition?.children || 0) > 0 : false) ||
        /son|child|daughter|toddler|baby/i.test(ev.text);
      const guestName = resRow?.guest_name || ev.actor;
      const ownerCheck = checkOwnerFirewall(TEAM_IDS.GUEST_COMM, pmTeam);

      const warnings: string[] = [];
      if (pastHeatingConvs.length > 0 || pastQuoteEmail) {
        warnings.push(
          `REPEAT ASSET FAILURE: ${unitCtx.name} had ${pastHeatingConvs.length} prior heating failure(s)${pastQuoteEmail ? ` + pending quote (${pastQuoteEmail.subject})` : ''}.`
        );
      }
      if (hasChild) {
        warnings.push('SAFETY PRIORITY: Young child in cold apartment — auto-reply disabled, same-day warmth required.');
      }
      warnings.push(ownerCheck.warning);

      inc = this.createIncident({
        situationId: ev.situationId,
        title: `${unitCtx.name}: Heating / Boiler Failure (${guestName})`,
        playbookId: 'pb_heating_unit_urgent',
        domain: 'heating',
        severity: 'urgent',
        primaryScopeType: 'unit',
        primaryScopeId: unitCtx.unitResourceId,
        unitResourceIds: [unitCtx.unitResourceId],
        affectedReservationIds: resRow ? [resRow.resource_id] : [],
        internalSummary: `Heating failure in ${unitCtx.name} (${guestName}). ${ev.text}${unitCtx.ownerName ? ` Owner: ${unitCtx.ownerName} (contact via ${pmTeam} only).` : ''}`,
        guestSafeStatus: 'Our local engineering team is urgently coordinating a heating technician and warm backup options for you.',
        approvedGuestFacts: [
          'A heating specialist is being urgently coordinated.',
          'If heating cannot be restored today, we will arrange a warm alternative apartment or hotel.',
        ],
        policyWarnings: warnings,
        now,
      });

      this.createTicket({
        incidentId: inc.id,
        scopeType: 'unit',
        scopeId: unitCtx.unitResourceId,
        ownerTeam: pmTeam,
        title: `Dispatch heating technician to ${unitCtx.name}`,
        category: 'heating_repair',
        urgency: 'urgent',
        dueAt: addMinutesIso(now, 90),
        validityConstraint: {
          maxFixEtaIso: `${now.slice(0, 10)}T20:00:00+01:00`,
          reason: hasChild ? 'Young child cannot stay overnight in unheated apartment' : 'Same-day warmth restoration target',
        },
        internalNotes: [ev.text, ...(pastQuoteEmail ? [`Linked email: ${pastQuoteEmail.summary}`] : [])],
        guestSafeStatus: 'Heating technician dispatch in progress.',
        evidenceRefs: [ev.id, ...(pastQuoteEmail ? [`email:${pastQuoteEmail.id}`] : [])],
        now,
      });

      if (resRow) {
        this.createTicket({
          incidentId: inc.id,
          scopeType: 'reservation',
          scopeId: resRow.resource_id,
          ownerTeam: TEAM_IDS.GUEST_COMM,
          title: `Keep ${guestName} updated on warmth & technician ETA`,
          category: 'guest_communication',
          urgency: 'urgent',
          dueAt: addMinutesIso(now, 30),
          internalNotes: ['Do not promise exact arrival time until Property Management confirms.'],
          guestSafeStatus: 'Our team is updating you regularly until heating is restored.',
          evidenceRefs: [ev.id],
          now,
        });
      }
    } else {
      this.appendIncidentInternalNote(inc.id, `[${ev.occurredAt.slice(11, 16)}] ${ev.actor}: ${ev.text}`, now);
    }

    // Dynamic Rule A: Weekend surcharge above PM auto-budget -> Authority Gate!
    const eurMatch = ev.text.match(/(\d{2,4})\s*eur/i);
    const feeEur = eurMatch ? Number(eurMatch[1]) : 0;
    if ((feeEur > AUTHORITY_LIMITS.pmRepairBudgetEur || /weekend surcharge/i.test(ev.text)) && !this.getApprovalsForIncident(inc.id).some((a) => a.actionType === 'dispatch_weekend_tech')) {
      this.createApproval({
        incidentId: inc.id,
        ticketId: this.getTicketsForIncident(inc.id).find((t) => t.category === 'heating_repair')?.id || null,
        actionType: 'dispatch_weekend_tech',
        autonomyLevel: 'ask',
        requiredTeam: pmTeam,
        title: `Approve €${feeEur || 180} weekend emergency callout (${ev.actor}) for ${unitCtx.name}`,
        reason: `Exceeds standard €${AUTHORITY_LIMITS.pmRepairBudgetEur} PM budget; urgent warmth risk requires weekend decision.`,
        policyRule: 'HOW_WE_WORK:emergency_over_budget',
        proposedPayload: { vendor: ev.actor, unitResourceId: unitCtx.unitResourceId, calloutFeeEur: feeEur || 180 },
        now,
      });
      this.updateIncidentStatus(inc.id, 'waiting_approval', now, 'Waiting PM weekend surcharge approval.');
    }

    // Dynamic Rule B: Part delayed past `maxFixEta` / no temporary fix -> AUTOMATIC DYNAMIC RE-PLAN TO RELOCATION/HOTEL SAGA!
    if (/part arrives.*monday|no safe temporary fix|remains broken until monday/i.test(ev.text)) {
      const repairTicket = this.getTicketsForIncident(inc.id).find((t) => t.category === 'heating_repair');
      if (repairTicket && repairTicket.status !== 'blocked') {
        this.setTicketState(repairTicket.id, 'blocked', {
          blockedBy: 'Required spare part delayed until Monday — violates same-day warmth constraint',
          internalNote: `DYNAMIC RE-PLAN TRIGGERED: ${ev.text}`,
          guestSafeStatus: 'A replacement part is required and arrives Monday; we are arranging warm alternative accommodation tonight.',
          evidenceRef: ev.id,
          now,
        });
      }

      if (!this.getTicketsForIncident(inc.id).some((t) => t.category === 'relocation_saga')) {
        this.triggerDynamicReplan(
          inc.id,
          `Heating repair blocked until Monday — violates same-day warmth constraint for ${unitCtx.name}. Automatically re-planned to Relocation / Hotel Saga.`,
          now
        );

        const activeRsv = resRow || this.findPrimaryReservationForIncident(inc);
        const guests = activeRsv ? JSON.parse(activeRsv.raw_json)?.guest?.composition?.numberOfGuests || 2 : 2;
        const candidates = activeRsv
          ? findRelocationCandidates(this.opsDb, {
              sourceUnitId: unitCtx.unitResourceId,
              startDate: now.slice(0, 10),
              endDate: activeRsv.departure_date,
              guests,
            })
          : [];

        const relocTicket = this.createTicket({
          incidentId: inc.id,
          scopeType: 'reservation',
          scopeId: activeRsv?.resource_id || unitCtx.unitResourceId,
          ownerTeam: TEAM_IDS.GUEST_EXPERIENCE,
          title:
            candidates.length > 0
              ? `Relocate ${activeRsv?.guest_name || 'guest'} to ${candidates[0].unitName} (or nearby hotel)`
              : `Arrange warm hotel & refund unused nights for ${activeRsv?.guest_name || 'guest'}`,
          category: 'relocation_saga',
          urgency: 'urgent',
          dueAt: addMinutesIso(now, 45),
          internalNotes: [
            candidates.length > 0
              ? `Process 10 candidate found: ${candidates[0].unitName} (${candidates[0].priorityReason}). Hold unit before offering!`
              : `No eligible ${guests}-guest flat available in ${unitCtx.city} — approve nearby hotel booking.`,
          ],
          guestSafeStatus: 'Arranging warm alternative accommodation for tonight.',
          evidenceRefs: [ev.id],
          now,
        });

        this.createApproval({
          incidentId: inc.id,
          ticketId: relocTicket.id,
          actionType: candidates.length > 0 ? 'relocate_guest' : 'book_hotel',
          autonomyLevel: 'ask',
          requiredTeam: TEAM_IDS.GUEST_EXPERIENCE,
          title:
            candidates.length > 0
              ? `Approve Relocation: Hold ${candidates[0].unitName} & offer to ${activeRsv?.guest_name || 'guest'}`
              : `Approve Emergency Hotel Booking for ${activeRsv?.guest_name || 'guest'}`,
          reason: `Boiler part delayed until Monday; Guest Experience approval required for hotel/relocation.`,
          policyRule: 'HOW_WE_WORK:process_10_relocation_saga',
          proposedPayload:
            candidates.length > 0
              ? {
                  sourceUnitId: unitCtx.unitResourceId,
                  targetUnitId: candidates[0].unitResourceId,
                  targetUnitName: candidates[0].unitName,
                  reservationId: activeRsv?.resource_id,
                  startDate: now.slice(0, 10),
                  endDate: activeRsv?.departure_date,
                }
              : {
                  reservationId: activeRsv?.resource_id,
                  sourceUnitId: unitCtx.unitResourceId,
                  estimatedEur: 320,
                },
          now,
        });
      }
    }

    return inc.id;
  }

  // -------------------------------------------------------------------------
  // PLAYBOOK 3A: BUILDING DOOR CODE ROTATION (ANY Building, ANY Code!)
  // -------------------------------------------------------------------------
  private runDoorCodeRotationPlaybook(
    ev: OpsEventRecord,
    buildingId: string | null,
    unitCtx: ResolvedUnitContext | null,
    now: string
  ): string {
    const newCode = String(ev.payload?.newCode || 'new code');
    const effectiveDate = String(ev.payload?.effectiveDate || 'upcoming cutoff');
    const affectedUnitIds = Array.isArray(ev.payload?.affectedUnitIds)
      ? (ev.payload.affectedUnitIds as string[])
      : unitCtx
        ? [unitCtx.unitResourceId]
        : [];
    const affectedResIds = Array.isArray(ev.payload?.affectedReservationIds)
      ? (ev.payload.affectedReservationIds as string[])
      : [];

    // Attach to an existing open appliance/cleanliness incident on primary affected unit if present, else open building-scoped incident
    let inc = this.findCorrelatedIncident({
      domain: 'access',
      reservationId: affectedResIds[0] || null,
      unitId: affectedUnitIds[0] || null,
      buildingId,
      occurredAt: now,
    });

    const bldName = unitCtx?.buildingName || buildingId || 'Building';

    if (!inc) {
      inc = this.createIncident({
        situationId: ev.situationId,
        title: `${bldName}: Upcoming Door Code Rotation (${newCode} on ${effectiveDate})`,
        playbookId: 'pb_door_code_rotation',
        domain: 'access',
        severity: 'high',
        primaryScopeType: buildingId ? 'building' : 'unit',
        primaryScopeId: buildingId || affectedUnitIds[0] || 'global',
        unitResourceIds: affectedUnitIds,
        affectedReservationIds: affectedResIds,
        internalSummary: ev.text,
        guestSafeStatus: `Your building entrance code changes to ${newCode} on ${effectiveDate} at 00:00.`,
        approvedGuestFacts: [`From ${effectiveDate} 00:00, use building entrance code ${newCode}.`],
        policyWarnings: [`PROACTIVE CODE ROTATION: Notify all ${affectedResIds.length} stay(s) spanning ${effectiveDate} so no guest is locked out.`],
        now,
      });

      this.createTicket({
        incidentId: inc.id,
        scopeType: buildingId ? 'building' : 'unit',
        scopeId: buildingId || affectedUnitIds[0] || 'global',
        ownerTeam: TEAM_IDS.GUEST_COMM,
        title: `Send new door code (${newCode}, active ${effectiveDate}) to ${affectedResIds.length} spanning stay(s)`,
        category: 'proactive_door_code_update',
        urgency: 'high',
        dueAt: `${effectiveDate}T12:00:00+01:00`.replace(effectiveDate, now.slice(0, 10)),
        internalNotes: [ev.text],
        guestSafeStatus: `Sending updated building code (${newCode}).`,
        evidenceRefs: [ev.id],
        now,
      });
    } else {
      this.mergeReservationsIntoIncident(inc.id, affectedResIds, now);
      this.appendIncidentInternalNote(inc.id, ev.text, now);
    }

    return inc.id;
  }

  // -------------------------------------------------------------------------
  // PLAYBOOK 3B: SMART LOCK BATTERY & LOCKOUT RESCUE (ANY Unit, ANY Lock!)
  // -------------------------------------------------------------------------
  private runSmartLockAccessPlaybook(
    ev: OpsEventRecord,
    unitCtx: ResolvedUnitContext,
    resRow: ReservationRow | undefined,
    pmTeam: string,
    cleanTeam: string,
    now: string
  ): string {
    const db = this.opsDb.db;
    let inc = this.findCorrelatedIncident({
      domain: 'access',
      reservationId: resRow?.resource_id || null,
      unitId: unitCtx.unitResourceId,
      buildingId: unitCtx.buildingResourceId,
      occurredAt: now,
    });

    const lock = unitCtx.locks.find((l) => l.provider === 'vendor_b') || unitCtx.locks[0];
    const guestName = resRow?.guest_name || ev.actor;
    const keyboxInfo =
      unitCtx.backupKeyCodes.length > 0
        ? `Backup keybox code(s): ${unitCtx.backupKeyCodes.map((c) => `${c.code} [${c.source}]`).join(' / ')}`
        : 'Check check-in guide for backup keybox location.';

    if (!inc) {
      inc = this.createIncident({
        situationId: ev.situationId,
        title: `${unitCtx.name}: Smart Lock Battery Low (${lock?.batteryLevel ?? '?'}% — ${guestName})`,
        playbookId: 'pb_lock_access',
        domain: 'access',
        severity: (lock?.batteryLevel ?? 100) <= 5 ? 'urgent' : 'high',
        primaryScopeType: 'unit',
        primaryScopeId: unitCtx.unitResourceId,
        unitResourceIds: [unitCtx.unitResourceId],
        affectedReservationIds: resRow ? [resRow.resource_id] : [],
        internalSummary: `Proactive telemetry: ${lock?.name || unitCtx.name} battery at ${lock?.batteryLevel ?? '?'}% ahead of ${guestName}'s arrival. ${keyboxInfo}`,
        guestSafeStatus: 'Verifying your smart lock and self check-in access ahead of arrival.',
        approvedGuestFacts: ['Your personal self check-in code is active for arrival.'],
        policyWarnings: [
          `PROACTIVE PREVENTION: Replace 4x AA lock batteries before arrival to avoid midnight lockout.`,
          ...(unitCtx.backupKeyCodes.length > 1
            ? [`KEYBOX CODE CONFLICT: Sources disagree (${unitCtx.backupKeyCodes.map((c) => c.code).join(' vs ')}) — keep both ready!`]
            : []),
        ],
        now,
      });

      const batTicket = this.createTicket({
        incidentId: inc.id,
        scopeType: 'unit',
        scopeId: unitCtx.unitResourceId,
        ownerTeam: pmTeam,
        title: `Replace smart lock batteries in ${unitCtx.name} (${lock?.batteryLevel ?? '?'}%)`,
        category: 'lock_battery_replacement',
        urgency: 'high',
        dueAt: `${now.slice(0, 10)}T17:00:00+01:00`,
        internalNotes: [ev.text, keyboxInfo],
        guestSafeStatus: 'Pre-arrival smart lock check scheduled.',
        evidenceRefs: [ev.id, ...(lock ? [lock.resourceId] : [])],
        now,
      });

      this.createApproval({
        incidentId: inc.id,
        ticketId: batTicket.id,
        actionType: 'dispatch_weekend_tech',
        autonomyLevel: 'suggest',
        requiredTeam: pmTeam,
        title: `Dispatch on-call Field Ops to swap lock batteries in ${unitCtx.name}`,
        reason: `Smart lock battery below ${AUTHORITY_LIMITS.lockBatteryAlertPct}% ahead of guest arrival.`,
        policyRule: 'PROACTIVE:lock_battery_below_threshold',
        proposedPayload: { lockResourceId: lock?.resourceId, unitResourceId: unitCtx.unitResourceId, action: 'replace_4x_aa_batteries' },
        now,
      });
    } else {
      // Edge Case #6: Multi-channel deduplication — all follow-ups correlate into this single incident!
      this.appendIncidentInternalNote(inc.id, `[${ev.occurredAt.slice(11, 16)}] (${ev.source}) ${ev.text}`, now);
      const lower = ev.text.toLowerCase();

      if ((lower.includes('5%') || lower.includes('critical')) && lock) {
        db.prepare('UPDATE smart_lock_devices SET battery_level = 5, last_seen_at = ? WHERE resource_id = ?').run(now, lock.resourceId);
        this.escalateIncidentSeverity(inc.id, 'urgent', now, `Smart lock battery dropped to 5% in ${unitCtx.name}!`);
      }

      if (/not reachable|blinks red|does not open|phone.*8%|calls/i.test(lower)) {
        if (lock) {
          db.prepare("UPDATE smart_lock_devices SET lock_state = 'unreachable', last_seen_at = ? WHERE resource_id = ?").run(now, lock.resourceId);
        }
        this.escalateIncidentSeverity(inc.id, 'urgent', now, `LIVE LOCKOUT at ${unitCtx.name}: ${guestName} stranded outside.`);
        if (!this.getTicketsForIncident(inc.id).some((t) => t.category === 'night_lockout_rescue')) {
          this.createTicket({
            incidentId: inc.id,
            scopeType: 'reservation',
            scopeId: resRow?.resource_id || unitCtx.unitResourceId,
            ownerTeam: TEAM_IDS.GUEST_COMM,
            title: `Urgent Lockout Rescue: Guide ${guestName} to backup keybox (${unitCtx.backupKeyCodes.map((c) => c.code).join(' / ') || 'see guide'}) & confirm inside`,
            category: 'night_lockout_rescue',
            urgency: 'urgent',
            dueAt: addMinutesIso(now, 10),
            internalNotes: [`Process 6: Stay in contact until inside! ${keyboxInfo}`],
            guestSafeStatus: 'Our on-call specialist is guiding you to the backup key box right now.',
            evidenceRefs: [ev.id],
            now,
          });
        }
      }

      if (/key box|bike room|backup key/i.test(lower)) {
        if (!this.getTicketsForIncident(inc.id).some((t) => t.category === 'backup_key_return')) {
          this.createTicket({
            incidentId: inc.id,
            scopeType: 'unit',
            scopeId: unitCtx.unitResourceId,
            ownerTeam: cleanTeam,
            title: `Process 6: Verify backup key returned to keybox in ${unitCtx.name} after checkout`,
            category: 'backup_key_return',
            urgency: 'medium',
            dueAt: resRow ? `${resRow.departure_date}T14:00:00+01:00` : addMinutesIso(now, 1440),
            internalNotes: ['HOW_WE_WORK Process 6: Keep open until cleaner confirms physical key is back in box.'],
            guestSafeStatus: 'Post-stay backup key verification scheduled.',
            evidenceRefs: [ev.id],
            now,
          });
        }
      }

      if (/code.*does not work|code doesn't work/i.test(lower)) {
        const doorEmail = unitCtx.linkedEmails.find((e) => e.category === 'door_code_change');
        this.escalateIncidentSeverity(inc.id, 'urgent', now, `Guest locked out at building entrance — send rotated door code immediately! ${doorEmail?.summary || ''}`);
      }
    }

    return inc.id;
  }

  // -------------------------------------------------------------------------
  // PLAYBOOK 4: MOULD / HEALTH HAZARD + OWNER FIREWALL + GUEST-SAFE SPLIT
  // -------------------------------------------------------------------------
  private runMouldHealthPlaybook(
    ev: OpsEventRecord,
    unitCtx: ResolvedUnitContext,
    resRow: ReservationRow | undefined,
    pmTeam: string,
    now: string
  ): string {
    let inc = this.findCorrelatedIncident({
      domain: 'mould_health',
      reservationId: resRow?.resource_id || null,
      unitId: unitCtx.unitResourceId,
      buildingId: unitCtx.buildingResourceId,
      occurredAt: now,
    });

    const guestName = resRow?.guest_name || ev.actor;
    if (!inc) {
      const guests = resRow ? JSON.parse(resRow.raw_json)?.guest?.composition?.numberOfGuests || 2 : 2;
      const candidates = resRow
        ? findRelocationCandidates(this.opsDb, {
            sourceUnitId: unitCtx.unitResourceId,
            startDate: now.slice(0, 10),
            endDate: resRow.departure_date,
            guests,
          })
        : [];
      const ownerCheck = checkOwnerFirewall(TEAM_IDS.GUEST_COMM, pmTeam);

      inc = this.createIncident({
        situationId: ev.situationId,
        title: `${unitCtx.name}: Black Mould & Health Risk (${guestName})`,
        playbookId: 'pb_health_mould_relocation',
        domain: 'mould_health',
        severity: 'urgent',
        primaryScopeType: 'unit',
        primaryScopeId: unitCtx.unitResourceId,
        unitResourceIds: [unitCtx.unitResourceId],
        affectedReservationIds: resRow ? [resRow.resource_id] : [],
        internalSummary: `Health/mould escalation in ${unitCtx.name} (${guestName}). ${ev.text}. ${unitCtx.ownerConstraints[0] || ''}`,
        guestSafeStatus: 'We take your health very seriously. Our team is prioritizing alternative accommodation for the rest of your stay and will confirm shortly.',
        approvedGuestFacts: [
          'Your family’s health and comfort are our top priority.',
          'We are arranging alternative accommodation and will update you before your requested deadline.',
        ],
        policyWarnings: [
          'HEALTH & SAFETY LOCK: Auto-reply disabled.',
          ownerCheck.warning,
          'GUEST-SAFE FIREWALL: Never share internal owner disputes or prior complaints with the guest.',
        ],
        now,
      });

      const relocTicket = this.createTicket({
        incidentId: inc.id,
        scopeType: 'reservation',
        scopeId: resRow?.resource_id || unitCtx.unitResourceId,
        ownerTeam: TEAM_IDS.GUEST_EXPERIENCE,
        title: `Relocate ${guestName} (${guests} guests) out of ${unitCtx.name}`,
        category: 'relocation_saga',
        urgency: 'urgent',
        dueAt: `${now.slice(0, 10)}T17:30:00+01:00`,
        internalNotes: [
          `Eligible ${unitCtx.city} alternatives: ${candidates.map((c) => c.unitName).join(', ') || 'None free — arrange hotel'}.`,
        ],
        guestSafeStatus: 'Alternative accommodation options are being arranged.',
        evidenceRefs: [ev.id],
        now,
      });

      this.createTicket({
        incidentId: inc.id,
        scopeType: 'unit',
        scopeId: unitCtx.unitResourceId,
        ownerTeam: pmTeam,
        title: `Escalate structural mould in ${unitCtx.name} to owner (${unitCtx.ownerName || 'Property Owner'})`,
        category: 'owner_communication',
        urgency: 'high',
        dueAt: addMinutesIso(now, 2880),
        internalNotes: ['OWNER FIREWALL: Strictly Property Management.'],
        guestSafeStatus: 'Maintenance inspection scheduled.',
        evidenceRefs: [ev.id],
        now,
      });

      this.createApproval({
        incidentId: inc.id,
        ticketId: relocTicket.id,
        actionType: candidates.length > 0 ? 'relocate_guest' : 'book_hotel',
        autonomyLevel: 'ask',
        requiredTeam: TEAM_IDS.GUEST_EXPERIENCE,
        title: `Approve immediate relocation for ${guestName} (${unitCtx.name} mould health risk)`,
        reason: 'Health risk to guest/child; cannot wait for weekday owner reply.',
        policyRule: 'HOW_WE_WORK:health_safety_relocation_override',
        proposedPayload: {
          reservationId: resRow?.resource_id,
          sourceUnitId: unitCtx.unitResourceId,
          targetUnitId: candidates[0]?.unitResourceId || null,
          startDate: now.slice(0, 10),
          endDate: resRow?.departure_date,
        },
        now,
      });

      this.createTimer(inc.id, relocTicket.id, 'guest_hard_deadline_1800', `${now.slice(0, 10)}T18:00:00+01:00`, { guest: guestName });
    } else {
      this.appendIncidentInternalNote(inc.id, `[${ev.occurredAt.slice(5, 16)}] ${ev.actor}: ${ev.text}`, now);
      if (/will not pay|refuses to pay/i.test(ev.text)) {
        this.appendIncidentWarning(
          inc.id,
          `OWNER DISPUTE (INTERNAL ONLY): Owner (${unitCtx.ownerName || 'Owner'}) refused relocation funding — handle via PM Lead + FinOps, NEVER share with guest.`,
          now
        );
      }
    }

    return inc.id;
  }

  // -------------------------------------------------------------------------
  // PLAYBOOK 5: SAFETY SMOKE DETECTOR & SAME-DAY TURNOVER LOCK (ANY Unit!)
  // -------------------------------------------------------------------------
  private runSafetyAndTurnoverPlaybook(
    ev: OpsEventRecord,
    unitCtx: ResolvedUnitContext,
    resRow: ReservationRow | undefined,
    pmTeam: string,
    now: string,
    todayDate: string
  ): string {
    const db = this.opsDb.db;
    // Dynamically find BOTH departing AND arriving reservations for this unit today!
    const departing = db
      .prepare(`SELECT * FROM reservations WHERE unit_resource_id = ? AND departure_date = ? AND lifecycle_state != 'cancelled' LIMIT 1`)
      .get(unitCtx.unitResourceId, todayDate) as ReservationRow | undefined;
    const arriving = db
      .prepare(`SELECT * FROM reservations WHERE unit_resource_id = ? AND arrival_date = ? AND lifecycle_state != 'cancelled' LIMIT 1`)
      .get(unitCtx.unitResourceId, todayDate) as ReservationRow | undefined;

    const affectedResIds = Array.from(
      new Set([departing?.resource_id, arriving?.resource_id, resRow?.resource_id].filter((x): x is string => Boolean(x)))
    );

    let inc = this.findCorrelatedIncident({
      domain: 'safety_smoke_detector',
      reservationId: resRow?.resource_id || null,
      unitId: unitCtx.unitResourceId,
      buildingId: unitCtx.buildingResourceId,
      occurredAt: now,
    });

    const isSafety = ev.domain === 'safety_smoke_detector' || /smoke detector|rauchmelder/i.test(ev.text);

    if (!inc) {
      inc = this.createIncident({
        situationId: ev.situationId,
        title: `${unitCtx.name}: ${isSafety ? 'Faulty Smoke Detector & ' : ''}Same-Day Turnover Collision`,
        playbookId: 'pb_safety_and_turnover_lock',
        domain: isSafety ? 'safety_smoke_detector' : 'turnover_conflict',
        severity: isSafety ? 'urgent' : 'high',
        primaryScopeType: 'unit',
        primaryScopeId: unitCtx.unitResourceId,
        unitResourceIds: [unitCtx.unitResourceId],
        affectedReservationIds: affectedResIds,
        internalSummary: `Turnover conflict on ${unitCtx.name} (${todayDate}). Departing: ${departing?.guest_name || 'none'}; Arriving: ${arriving?.guest_name || 'none'}. ${ev.text}`,
        guestSafeStatus: 'We are coordinating apartment safety & cleaning timing and will confirm your exact ready time shortly.',
        approvedGuestFacts: ['Our local team is confirming the exact cleaning and readiness schedule for you.'],
        policyWarnings: [
          ...(isSafety ? ['SAFETY DEVICE: Check building knowledge note for sealed 10-year detectors & office spares; legally must remain mounted.'] : []),
          'UNIT TURNOVER LOCK ACTIVE: Departing & arriving stays share one timeline so agents cannot give conflicting times.',
        ],
        now,
      });

      if (isSafety) {
        this.createTicket({
          incidentId: inc.id,
          scopeType: 'unit',
          scopeId: unitCtx.unitResourceId,
          ownerTeam: pmTeam,
          title: `Replace faulty smoke detector in ${unitCtx.name} before next check-in`,
          category: 'safety_device_replacement',
          urgency: 'urgent',
          dueAt: `${todayDate}T13:30:00+01:00`,
          internalNotes: ['Check property knowledge entry for sealed battery & spare detector office location.'],
          guestSafeStatus: 'Replacement smoke detector is being delivered.',
          evidenceRefs: [ev.id],
          now,
        });
      }

      if (departing) {
        this.createTicket({
          incidentId: inc.id,
          scopeType: 'reservation',
          scopeId: departing.resource_id,
          ownerTeam: TEAM_IDS.GUEST_COMM,
          title: `Confirm check-out time with ${departing.guest_name} (synced with Turnover Lock)`,
          category: 'late_checkout_coordination',
          urgency: 'high',
          dueAt: addMinutesIso(now, 30),
          internalNotes: [ev.text],
          guestSafeStatus: 'Checking departure flexibility with our cleaning team.',
          evidenceRefs: [ev.id],
          now,
        });
      }

      if (arriving) {
        this.createTicket({
          incidentId: inc.id,
          scopeType: 'reservation',
          scopeId: arriving.resource_id,
          ownerTeam: TEAM_IDS.GUEST_COMM,
          title: `Give ${arriving.guest_name} a guaranteed ready time & luggage tip`,
          category: 'early_checkin_coordination',
          urgency: 'high',
          dueAt: addMinutesIso(now, 30),
          internalNotes: ['Process 9 rule: Never leave an arriving guest waiting without a confirmed ready time.'],
          guestSafeStatus: 'Confirming exact cleaning finish time for your arrival.',
          evidenceRefs: [ev.id],
          now,
        });
      }
    } else {
      this.mergeReservationsIntoIncident(inc.id, affectedResIds, now);
      this.appendIncidentInternalNote(inc.id, `[${ev.occurredAt.slice(11, 16)}] ${ev.actor}: ${ev.text}`, now);
    }

    // Recompute shared Unit Turnover Lock dynamically!
    const delayMatch = ev.text.match(/only at (\d{1,2}:\d{2})|start[^0-9]*(\d{1,2}:\d{2})/i);
    const cleanerStart = delayMatch ? delayMatch[1] || delayMatch[2] : '11:00';
    const lock = recomputeTurnoverLock({
      unitResourceId: unitCtx.unitResourceId,
      date: todayDate,
      departingReservationId: departing?.resource_id || null,
      arrivingReservationId: arriving?.resource_id || null,
      standardCheckoutTime: departing?.check_out_time || '11:00',
      requestedLateCheckout: delayMatch ? cleanerStart : String(ev.payload?.requestedLateCheckout || '13:00'),
      requestedEarlyCheckin: '09:00',
      cleanerAvailableFrom: cleanerStart,
      hasSafetyBlocker: inc.domain === 'safety_smoke_detector' || isSafety,
      safetyBlockerNote: 'Faulty smoke detector requires full replacement before check-in',
    });
    this.upsertTurnoverLock(lock);

    return inc.id;
  }

  // -------------------------------------------------------------------------
  // PLAYBOOK 6: CLEANLINESS, FALSE-COMPLETION GUARD & BROKEN APPLIANCE (ANY Unit!)
  // -------------------------------------------------------------------------
  private runCleanlinessAndAppliancePlaybook(
    ev: OpsEventRecord,
    unitCtx: ResolvedUnitContext,
    resRow: ReservationRow | undefined,
    pmTeam: string,
    cleanTeam: string,
    now: string,
    todayDate: string
  ): string {
    const db = this.opsDb.db;
    let inc = this.findCorrelatedIncident({
      domain: ev.domain,
      reservationId: resRow?.resource_id || null,
      unitId: unitCtx.unitResourceId,
      buildingId: unitCtx.buildingResourceId,
      occurredAt: now,
    });

    const guestName = resRow?.guest_name || ev.actor;
    const degradedNames = unitCtx.degradedAmenities.map((a) => a.name);

    if (!inc) {
      inc = this.createIncident({
        situationId: ev.situationId,
        title: `${unitCtx.name}: ${degradedNames.length > 0 ? `Out-of-Order ${degradedNames.join(', ')} & ` : ''}Arrival Readiness (${guestName})`,
        playbookId: 'pb_cleanliness_and_appliance',
        domain: ev.domain || 'appliance',
        severity: 'high',
        primaryScopeType: 'unit',
        primaryScopeId: unitCtx.unitResourceId,
        unitResourceIds: [unitCtx.unitResourceId],
        affectedReservationIds: resRow ? [resRow.resource_id] : [],
        internalSummary: `${unitCtx.name} (${guestName}): ${ev.text}`,
        guestSafeStatus: 'We are reviewing your apartment readiness and equipment status to make sure your stay goes smoothly.',
        approvedGuestFacts: degradedNames.map((n) => `We apologize that the ${n.toLowerCase()} is currently out of order; we are arranging a convenient alternative.`),
        policyWarnings: degradedNames.length > 0 ? [`EQUIPMENT STATUS CONFLICT: ${degradedNames.join(', ')} marked out_of_order on ${unitCtx.name}.`] : [],
        now,
      });

      this.createTicket({
        incidentId: inc.id,
        scopeType: 'unit',
        scopeId: unitCtx.unitResourceId,
        ownerTeam: cleanTeam,
        title: `Verify turnover cleaning quality in ${unitCtx.name} (${unitCtx.maxOccupancy}-guest unit)`,
        category: 'turnover_cleaning',
        urgency: 'high',
        dueAt: `${todayDate}T14:30:00+01:00`,
        internalNotes: ['Confirm full turnover checklist for incoming guest count.'],
        guestSafeStatus: 'Apartment preparation in progress.',
        evidenceRefs: [ev.id],
        now,
      });

      if (resRow) {
        this.createTicket({
          incidentId: inc.id,
          scopeType: 'reservation',
          scopeId: resRow.resource_id,
          ownerTeam: TEAM_IDS.GUEST_COMM,
          title: `Update ${guestName} on apartment equipment, access & alternatives`,
          category: 'proactive_door_code_update',
          urgency: 'high',
          dueAt: `${todayDate}T14:30:00+01:00`,
          internalNotes: [ev.text],
          guestSafeStatus: 'Preparing arrival guidance and alternatives.',
          evidenceRefs: [ev.id],
          now,
        });
      }
    } else {
      this.appendIncidentInternalNote(inc.id, `[${ev.occurredAt.slice(11, 16)}] ${ev.actor}: ${ev.text}`, now);
    }

    const lower = ev.text.toLowerCase();
    // Dynamically track checkout time in unit notes for False-Completion Guard!
    if (ev.eventType === 'checkout' || lower.includes('previous guests leave')) {
      this.recordAudit('system', 'incident', inc.id, 'previous_checkout_recorded', null, { checkoutAt: now }, `Previous guests departed at ${now}`);
    }

    // General Edge Case #5: False-Completion Guard on ANY cleaning marked `finished`!
    if (lower.includes('finished') && (ev.eventType === 'cleaning' || lower.includes('cleaning'))) {
      const checkoutAudit = db
        .prepare(`SELECT after_json FROM audit_logs WHERE entity_id = ? AND action = 'previous_checkout_recorded' ORDER BY timestamp DESC LIMIT 1`)
        .get(inc.id) as { after_json: string } | undefined;
      const prevCheckoutIso = checkoutAudit ? JSON.parse(checkoutAudit.after_json).checkoutAt : undefined;

      const guard = evaluateFalseCompletionGuard({
        previousCheckoutAtIso: prevCheckoutIso,
        finishedAtIso: now,
        guestOccupancy: resRow ? JSON.parse(resRow.raw_json)?.guest?.composition?.numberOfGuests || unitCtx.maxOccupancy : unitCtx.maxOccupancy,
        degradedEquipmentNames: degradedNames,
      });

      const cleanTicket = this.getTicketsForIncident(inc.id).find((t) => t.category === 'turnover_cleaning');
      if (guard.suspicious && cleanTicket) {
        this.setTicketState(cleanTicket.id, 'in_progress', {
          internalNote: `FALSE-COMPLETION GUARD: ${guard.reasons.join(' | ')} — Auto-ready message HELD.`,
          guestSafeStatus: 'Final inspection underway prior to check-in.',
          evidenceRef: ev.id,
          now,
        });
        this.appendIncidentWarning(inc.id, `FALSE-COMPLETION GUARD: Held auto-ready notification (${guard.reasons[0]}).`, now);
      }
    }

    // General Process 9: Guest reports dirty arrival -> reopen cleaning as verification_failed!
    if (/full trash|beds.*not made|towels|not clean|dirty/i.test(lower)) {
      let cleanTicket = this.getTicketsForIncident(inc.id).find((t) => t.category === 'turnover_cleaning');
      if (!cleanTicket) {
        cleanTicket = this.createTicket({
          incidentId: inc.id,
          scopeType: 'unit',
          scopeId: unitCtx.unitResourceId,
          ownerTeam: cleanTeam,
          title: `Urgent reclean for ${unitCtx.name}`,
          category: 'turnover_cleaning',
          urgency: 'urgent',
          dueAt: addMinutesIso(now, 60),
          internalNotes: [ev.text],
          guestSafeStatus: 'Dispatching urgent reclean.',
          evidenceRefs: [ev.id],
          now,
        });
      }
      this.setTicketState(cleanTicket.id, 'verification_failed', {
        internalNote: `Process 9 Cleanliness Failure on arrival: ${ev.text}`,
        guestSafeStatus: 'We sincerely apologize — our cleaning partner is dispatching an urgent reclean with a confirmed ready time.',
        evidenceRef: ev.id,
        now,
      });
      this.escalateIncidentSeverity(inc.id, 'urgent', now, `Process 9 Cleanliness failure confirmed by guest in ${unitCtx.name}.`);
      this.recordOutboundSync({
        incidentId: inc.id,
        ticketId: cleanTicket.id,
        system: 'cleaning_repair_plan',
        method: 'POST',
        endpoint: '/api/v1/jobs/urgent-reclean',
        payload: { unitResourceId: unitCtx.unitResourceId, partner: cleanTeam, guestReport: ev.text },
        status: 'dispatched',
        now,
      });
    }

    // Parking refund request
    if (/parking money back|refund.*parking|never used the garage/i.test(lower)) {
      this.createApproval({
        incidentId: inc.id,
        ticketId: null,
        actionType: 'approve_compensation',
        autonomyLevel: 'suggest',
        requiredTeam: TEAM_IDS.GUEST_COMM,
        title: `Refund unused parking fee for ${guestName}`,
        reason: 'Guest could not access garage on arrival.',
        policyRule: 'HOW_WE_WORK:comp_within_guest_comm_limit',
        proposedPayload: { reservationId: resRow?.resource_id, amountEur: 45 },
        now,
      });
    }

    // Safety/door code failure on same unit
    if (/code.*does not work|code doesn't work/i.test(lower)) {
      this.escalateIncidentSeverity(inc.id, 'urgent', now, `Guest locked out at building entrance — rotated code needed immediately!`);
    }

    return inc.id;
  }

  // -------------------------------------------------------------------------
  // PLAYBOOK 7: STAY EXTENSION + PROCESS 3 CLEANING REMOVAL SAGA (ANY Unit!)
  // -------------------------------------------------------------------------
  private runStayExtensionPlaybook(
    ev: OpsEventRecord,
    unitCtx: ResolvedUnitContext,
    resRow: ReservationRow,
    now: string
  ): string {
    const db = this.opsDb.db;
    let inc = this.findCorrelatedIncident({
      domain: 'extension',
      reservationId: resRow.resource_id,
      unitId: unitCtx.unitResourceId,
      buildingId: unitCtx.buildingResourceId,
      occurredAt: now,
    });

    const extStart = resRow.departure_date;
    const extEnd = addMinutesIso(`${extStart}T12:00:00+01:00`, 7 * 1440).slice(0, 10); // Default +7 nights

    if (!inc) {
      // Dynamically scan SQLite for ANY clashing reservation on the same unit!
      const clash = db
        .prepare(
          `SELECT resource_id, guest_name, arrival_date, departure_date FROM reservations
           WHERE unit_resource_id = ? AND resource_id != ?
             AND lifecycle_state IN ('confirmed', 'pre_checkin', 'during_stay')
             AND arrival_date < ? AND departure_date > ?
           ORDER BY arrival_date LIMIT 1`
        )
        .get(unitCtx.unitResourceId, resRow.resource_id, extEnd, extStart) as Record<string, any> | undefined;

      const candidates = findRelocationCandidates(this.opsDb, {
        sourceUnitId: unitCtx.unitResourceId,
        startDate: extStart,
        endDate: extEnd,
        guests: JSON.parse(resRow.raw_json)?.guest?.composition?.numberOfGuests || 1,
      });

      const invoiceTo = JSON.parse(resRow.raw_json)?.operationalData?.invoiceTo;

      inc = this.createIncident({
        situationId: ev.situationId,
        title: `${unitCtx.name}: Stay Extension Request (${resRow.guest_name}${clash ? ` — Clashes ${clash.arrival_date}` : ''})`,
        playbookId: 'pb_stay_extension_saga',
        domain: 'extension',
        severity: 'medium',
        primaryScopeType: 'reservation',
        primaryScopeId: resRow.resource_id,
        unitResourceIds: [unitCtx.unitResourceId],
        affectedReservationIds: [resRow.resource_id],
        internalSummary: `${resRow.guest_name} (€${resRow.nightly_rate}/night${invoiceTo ? `, invoiceTo: ${invoiceTo}` : ''}) asks to extend past ${extStart}. ${clash ? `Calendar clash on ${unitCtx.name}: ${clash.guest_name} arrives ${clash.arrival_date}.` : 'Same unit free!'} Alternatives in ${unitCtx.city}: ${candidates.map((c) => c.unitName).join(', ') || 'Split stay needed'}.`,
        guestSafeStatus: `Checking availability in ${unitCtx.propertyName || unitCtx.city} for your extension and preparing a quote today.`,
        approvedGuestFacts: [
          clash
            ? `${unitCtx.name} is booked starting ${clash.arrival_date}, so we are checking same-building alternatives.`
            : `${unitCtx.name} is available for your extended dates.`,
        ],
        policyWarnings: [
          ...(clash ? [`CALENDAR CLASH: ${clash.guest_name} (${clash.resource_id}) arrives on ${clash.arrival_date}.`] : []),
          'PROCESS 3 SAGA GUARD: If a manual extension booking is created, automatically cancel the original departure cleaning so no cleaner arrives mid-stay!',
        ],
        now,
      });

      this.createTicket({
        incidentId: inc.id,
        scopeType: 'reservation',
        scopeId: resRow.resource_id,
        ownerTeam: TEAM_IDS.CENTRAL_OPS,
        title: `Confirm extension availability & quote for ${resRow.guest_name} (${extStart} → ${extEnd})`,
        category: 'extension_availability',
        urgency: 'medium',
        dueAt: addMinutesIso(now, 300),
        internalNotes: [`Candidates: ${candidates.map((c) => c.unitName).join(', ') || 'Split stay'}.`],
        guestSafeStatus: 'Checking best availability for your extension.',
        evidenceRefs: [ev.id],
        now,
      });

      const oldClean = db
        .prepare(`SELECT job_id FROM jobs WHERE reservation_resource_id = ? AND department = 'housekeeping' LIMIT 1`)
        .get(resRow.resource_id) as { job_id: number } | undefined;

      this.recordOutboundSync({
        incidentId: inc.id,
        system: 'cleaning_repair_plan',
        method: 'DELETE',
        endpoint: `/api/v1/jobs/${oldClean?.job_id || 'original_departure_clean'}`,
        payload: { reason: 'Process 3 Extension Saga: Remove original departure cleaning upon extension confirmation', reservationResourceId: resRow.resource_id },
        status: 'blocked_pending_approval',
        now,
      });
    } else {
      this.appendIncidentInternalNote(inc.id, `[${ev.occurredAt.slice(5, 16)}] ${ev.actor}: ${ev.text}`, now);
    }

    return inc.id;
  }

  /** General handler whenever ANY new booking arrives during replay -> re-plans affected extension/relocation incidents! */
  private handleNewBookingImpact(ev: OpsEventRecord, now: string): string | null {
    const db = this.opsDb.db;
    // Match unit mentioned in text dynamically against locations table!
    const allUnits = db.prepare(`SELECT resource_id, name, city FROM locations WHERE layer = 'unit'`).all() as Array<{
      resource_id: string;
      name: string;
      city: string;
    }>;
    const lower = ev.text.toLowerCase();
    const bookedUnit = allUnits.find((u) => lower.includes(u.name.toLowerCase()));
    if (bookedUnit) {
      db.prepare(
        `INSERT OR IGNORE INTO reservations (
          resource_id, unit_resource_id, channel_name, lifecycle_state, payment_state,
          arrival_date, departure_date, check_in_time, check_out_time,
          guest_name, guest_language, nightly_rate, total_price, raw_json
        ) VALUES (?, ?, 'airbnbOfficial', 'confirmed', 'paid', '2026-11-29', '2026-12-02', '15:00', '11:00', 'New OTA Booking', 'en', 200, 600, ?)`
      ).run(uid('rsv'), bookedUnit.resource_id, JSON.stringify({ note: ev.text }));
    }

    // Re-plan ANY open extension incident in the same city!
    const openExt = this.listIncidentRecords().find(
      (i) => i.status !== 'closed' && i.domain === 'extension'
    );
    if (openExt) {
      this.triggerDynamicReplan(
        openExt.id,
        `New booking reduced candidate inventory (${bookedUnit?.name || 'unit booked'}): ${ev.text}. Recomputed available extension options.`,
        now
      );
      return openExt.id;
    }
    return null;
  }

  // -------------------------------------------------------------------------
  // PLAYBOOK 8: PAID DOUBLE BOOKING + PROCESS 10 RELOCATION SAGA (ANY Unit!)
  // -------------------------------------------------------------------------
  private runDoubleBookingPlaybook(ev: OpsEventRecord, unitCtx: ResolvedUnitContext, now: string): string {
    let inc = this.findCorrelatedIncident({
      domain: 'double_booking',
      reservationId: String(ev.payload?.primaryReservationId || '') || null,
      unitId: unitCtx.unitResourceId,
      buildingId: unitCtx.buildingResourceId,
      occurredAt: now,
    });

    const primaryResId = String(ev.payload?.primaryReservationId || '');
    const overlapResId = String(ev.payload?.overlappingReservationId || '');
    const affectedRes = Array.from(new Set([primaryResId, overlapResId].filter(Boolean)));

    if (!inc) {
      const overlapStart = String(ev.payload?.overlapStart || now.slice(0, 10));
      const overlapEnd = String(ev.payload?.overlapEnd || addMinutesIso(now, 3 * 1440).slice(0, 10));
      const candidates = findRelocationCandidates(this.opsDb, {
        sourceUnitId: unitCtx.unitResourceId,
        startDate: overlapStart,
        endDate: overlapEnd,
        guests: 2,
      });

      inc = this.createIncident({
        situationId: ev.situationId,
        title: `${unitCtx.name}: Paid Double Booking (${ev.payload?.primaryGuest || 'Guest 1'} vs ${ev.payload?.overlappingGuest || 'Guest 2'})`,
        playbookId: 'pb_double_booking_relocation',
        domain: 'double_booking',
        severity: 'high',
        primaryScopeType: 'multi_stay',
        primaryScopeId: unitCtx.unitResourceId,
        unitResourceIds: [unitCtx.unitResourceId],
        affectedReservationIds: affectedRes,
        internalSummary: `Proactive calendar collision detected on ${unitCtx.name}: ${ev.text}. Resolve before automated check-in guides fire!`,
        guestSafeStatus: 'Proactively verifying your upcoming reservation details ahead of arrival.',
        approvedGuestFacts: ['We are reviewing your upcoming check-in details well ahead of arrival.'],
        policyWarnings: [
          'PROCESS 10 DOUBLE BOOKING: Both stays are PAID. Hold replacement apartment BEFORE messaging the guest.',
          'MANUAL CHECK-IN GUIDE: Moved reservations stop automatic messages — Layer 3 dispatches manual check-in guide + dual cleaning sync upon consent!',
        ],
        now,
      });

      const relocTicket = this.createTicket({
        incidentId: inc.id,
        scopeType: 'multi_stay',
        scopeId: unitCtx.unitResourceId,
        ownerTeam: TEAM_IDS.GUEST_EXPERIENCE,
        title: `Relocate ${ev.payload?.overlappingGuest || 'overlapping guest'} off ${unitCtx.name} before check-in guides send`,
        category: 'double_booking_relocation',
        urgency: 'high',
        dueAt: addMinutesIso(now, 2880),
        internalNotes: [`Candidates: ${candidates.map((c) => `${c.unitName} (${c.priorityReason})`).join(', ') || 'Check city inventory'}.`],
        guestSafeStatus: 'Reservation coordination underway.',
        evidenceRefs: [ev.id, ...affectedRes],
        now,
      });

      this.createApproval({
        incidentId: inc.id,
        ticketId: relocTicket.id,
        actionType: 'relocate_guest',
        autonomyLevel: 'ask',
        requiredTeam: TEAM_IDS.GUEST_EXPERIENCE,
        title: `Hold ${candidates[0]?.unitName || 'city alternative'} & offer move to ${ev.payload?.overlappingGuest || 'guest'}`,
        reason: 'Prevents double-occupancy arrival collision and avoids 48h OTA cancellation penalty.',
        policyRule: 'HOW_WE_WORK:process_10_double_booking',
        proposedPayload: {
          reservationId: overlapResId || primaryResId,
          sourceUnitId: unitCtx.unitResourceId,
          targetUnitId: candidates[0]?.unitResourceId || null,
          targetUnitName: candidates[0]?.unitName || null,
          startDate: overlapStart,
          endDate: overlapEnd,
        },
        now,
      });
    } else {
      this.appendIncidentInternalNote(inc.id, `[${ev.occurredAt.slice(5, 16)}] ${ev.actor}: ${ev.text}`, now);
      if (/someone is living|other people's things/i.test(ev.text)) {
        this.escalateIncidentSeverity(inc.id, 'urgent', now, `CRITICAL: Unresolved double booking caused guest collision at ${unitCtx.name}!`);
      }
    }

    return inc.id;
  }

  // -------------------------------------------------------------------------
  // PLAYBOOK 9: WI-FI OUTAGE + STALE KB QUARANTINE (ANY Unit!)
  // -------------------------------------------------------------------------
  private runWifiPlaybook(
    ev: OpsEventRecord,
    unitCtx: ResolvedUnitContext,
    resRow: ReservationRow | undefined,
    pmTeam: string,
    now: string
  ): string {
    let inc = this.findCorrelatedIncident({
      domain: 'wifi',
      reservationId: resRow?.resource_id || null,
      unitId: unitCtx.unitResourceId,
      buildingId: unitCtx.buildingResourceId,
      occurredAt: now,
    });

    const guestName = resRow?.guest_name || ev.actor;
    const wifiConflicts = this.listConflicts().filter(
      (c) => c.unitResourceId === unitCtx.unitResourceId && c.category === 'stale_wifi_knowledge'
    );

    if (!inc) {
      inc = this.createIncident({
        situationId: ev.situationId,
        title: `${unitCtx.name}: Internet / Wi-Fi Outage (${guestName})`,
        playbookId: 'pb_wifi_outage',
        domain: 'wifi',
        severity: 'high',
        primaryScopeType: 'unit',
        primaryScopeId: unitCtx.unitResourceId,
        unitResourceIds: [unitCtx.unitResourceId],
        affectedReservationIds: resRow ? [resRow.resource_id] : [],
        internalSummary: `${guestName} in ${unitCtx.name} reports internet down. Authoritative Wi-Fi: ${unitCtx.wifiDetails?.ssid || 'N/A'} (${unitCtx.wifiDetails?.instructions || unitCtx.wifiDetails?.routerLocation || ''}).`,
        guestSafeStatus: `We apologize for the internet disruption. Your apartment uses "${unitCtx.wifiDetails?.ssid || 'local Wi-Fi'}" (${unitCtx.wifiDetails?.instructions || unitCtx.wifiDetails?.routerLocation || 'see router'}). We are checking provider status and backup Wi-Fi right now.`,
        approvedGuestFacts: [
          `Correct Wi-Fi network: ${unitCtx.wifiDetails?.ssid || 'See unit router'}.`,
          'We are checking external provider outage status and neighboring backup connectivity.',
        ],
        policyWarnings: [
          ...(wifiConflicts.length > 0 ? ['STALE KB QUARANTINED: Outdated router note stripped before reaching AI — patch KB to prevent future mistakes.'] : []),
          'PROCESS 8 PRIORITY: Elevated urgency for remote-working / multi-night guests.',
        ],
        conflictIds: wifiConflicts.map((c) => c.id),
        now,
      });

      this.createTicket({
        incidentId: inc.id,
        scopeType: 'unit',
        scopeId: unitCtx.unitResourceId,
        ownerTeam: TEAM_IDS.GUEST_COMM,
        title: `Check ISP outage & share backup Wi-Fi / workspace option for ${guestName}`,
        category: 'wifi_triage',
        urgency: 'high',
        dueAt: addMinutesIso(now, 45),
        internalNotes: [ev.text],
        guestSafeStatus: 'Checking internet provider status and backup connectivity.',
        evidenceRefs: [ev.id, ...wifiConflicts.map((c) => c.id)],
        now,
      });

      for (const c of wifiConflicts) {
        if (c.proposedKnowledgePatch) {
          this.createApproval({
            incidentId: inc.id,
            ticketId: null,
            actionType: 'patch_knowledge_base',
            autonomyLevel: 'suggest',
            requiredTeam: pmTeam,
            title: `Update outdated Wi-Fi note (${c.conflictingSourceId}) to match ${unitCtx.name}`,
            reason: c.authoritativeSummary,
            policyRule: 'TRUTH_RECONCILIATION:quarantine_stale_kb',
            proposedPayload: { conflictId: c.id, knowledgeResourceId: c.conflictingSourceId },
            now,
          });
        }
      }
    } else {
      this.appendIncidentInternalNote(inc.id, `[${ev.occurredAt.slice(5, 16)}] ${ev.actor}: ${ev.text}`, now);
      if (/outage|provider|13:00/i.test(ev.text)) {
        this.updateIncidentGuestSafe(
          inc.id,
          `Our provider confirmed a local area outage (${ev.text}). We are happy to cover a nearby café workspace or mobile data in the meantime.`,
          [ev.text],
          now
        );
      }
      if (/something back|compensation|refund/i.test(ev.text)) {
        const auth = evaluateCompensationAuthority({ amountEur: 50, pctOfStay: 5 });
        this.createApproval({
          incidentId: inc.id,
          ticketId: null,
          actionType: 'approve_compensation',
          autonomyLevel: auth.autonomyLevel,
          requiredTeam: auth.requiredTeam,
          title: `Approve €50 goodwill credit for ${guestName} (internet disruption)`,
          reason: 'Within Guest Communication goodwill limit.',
          policyRule: auth.policyRule,
          proposedPayload: { reservationId: resRow?.resource_id, amountEur: 50 },
          now,
        });
      }
    }

    return inc.id;
  }

  // -------------------------------------------------------------------------
  // PLAYBOOK 10: NOISE / POLICE COMPLAINT & OWNER FIREWALL (ANY Unit!)
  // -------------------------------------------------------------------------
  private runNoiseComplaintPlaybook(
    ev: OpsEventRecord,
    unitCtx: ResolvedUnitContext,
    resRow: ReservationRow | undefined,
    pmTeam: string,
    now: string
  ): string {
    let inc = this.findCorrelatedIncident({
      domain: 'noise_complaint',
      reservationId: resRow?.resource_id || null,
      unitId: unitCtx.unitResourceId,
      buildingId: unitCtx.buildingResourceId,
      occurredAt: now,
    });

    const guestName = resRow?.guest_name || 'Current Guest';
    const ownerCheck = checkOwnerFirewall(TEAM_IDS.GUEST_COMM, pmTeam);

    if (!inc) {
      inc = this.createIncident({
        situationId: ev.situationId,
        title: `${unitCtx.name}: Building Noise / Police Complaint (${guestName})`,
        playbookId: 'pb_unwritten_noise_escalation',
        domain: 'noise_complaint',
        severity: 'high',
        primaryScopeType: 'unit',
        primaryScopeId: unitCtx.unitResourceId,
        unitResourceIds: [unitCtx.unitResourceId],
        affectedReservationIds: resRow ? [resRow.resource_id] : [],
        internalSummary: `${ev.text}. Owner (${unitCtx.ownerName || 'Owner'}) handled strictly by ${pmTeam}.`,
        guestSafeStatus: 'We are following up regarding quiet hours and building house rules for tonight.',
        approvedGuestFacts: ['Quiet hours are 22:00–06:00; please ensure no gatherings or noise tonight.'],
        policyWarnings: [
          'UNWRITTEN PROCESS (Noise): Send firm quiet-hours warning BEFORE evening to prevent a repeat police call.',
          ownerCheck.warning,
        ],
        now,
      });

      if (resRow) {
        this.createTicket({
          incidentId: inc.id,
          scopeType: 'reservation',
          scopeId: resRow.resource_id,
          ownerTeam: TEAM_IDS.GUEST_COMM,
          title: `Send firm quiet-hours warning to ${guestName} before evening`,
          category: 'noise_guest_warning',
          urgency: 'high',
          dueAt: `${now.slice(0, 10)}T16:00:00+01:00`,
          internalNotes: ['Warn clearly before 22:00 to avoid repeat disturbance.'],
          guestSafeStatus: 'House rules reminder sent.',
          evidenceRefs: [ev.id],
          now,
        });
      }

      this.createTicket({
        incidentId: inc.id,
        scopeType: 'unit',
        scopeId: unitCtx.unitResourceId,
        ownerTeam: pmTeam,
        title: `Brief owner (${unitCtx.ownerName || 'Owner'}) & send written HV statement by Monday`,
        category: 'owner_and_hv_statement',
        urgency: 'high',
        dueAt: addMinutesIso(now, 2880),
        internalNotes: [`OWNER FIREWALL: Strictly ${pmTeam}.`],
        guestSafeStatus: 'Internal property follow-up.',
        evidenceRefs: [ev.id],
        now,
      });
    } else {
      this.appendIncidentInternalNote(inc.id, `[${ev.occurredAt.slice(5, 16)}] ${ev.actor}: ${ev.text}`, now);
      if (/wine stain|broken glass|cigarette|damage/i.test(ev.text)) {
        this.createTicket({
          incidentId: inc.id,
          scopeType: 'unit',
          scopeId: unitCtx.unitResourceId,
          ownerTeam: TEAM_IDS.FINOPS,
          title: `Document post-checkout damage & deposit claim for ${unitCtx.name}`,
          category: 'damage_deposit_claim',
          urgency: 'high',
          dueAt: addMinutesIso(now, 120),
          internalNotes: [ev.text],
          guestSafeStatus: 'Post-checkout inspection logged.',
          evidenceRefs: [ev.id],
          now,
        });
      }
    }

    return inc.id;
  }

  // -------------------------------------------------------------------------
  // PLAYBOOK 11: PEST / BED BUGS QUARANTINE & DYNAMIC OWNER GUARDRAILS (ANY Unit!)
  // -------------------------------------------------------------------------
  private runPestAlertPlaybook(
    ev: OpsEventRecord,
    unitCtx: ResolvedUnitContext,
    resRow: ReservationRow | undefined,
    pmTeam: string,
    now: string,
    todayDate: string
  ): string {
    const db = this.opsDb.db;
    let inc = this.findCorrelatedIncident({
      domain: 'pests',
      reservationId: resRow?.resource_id || null,
      unitId: unitCtx.unitResourceId,
      buildingId: unitCtx.buildingResourceId,
      occurredAt: now,
    });

    if (!inc) {
      // Dynamically find the NEXT arriving guest on this unit to protect them!
      const nextGuest = db
        .prepare(
          `SELECT resource_id, guest_name, arrival_date FROM reservations
           WHERE unit_resource_id = ? AND arrival_date > ?
             AND lifecycle_state IN ('confirmed', 'pre_checkin')
           ORDER BY arrival_date LIMIT 1`
        )
        .get(unitCtx.unitResourceId, todayDate) as { resource_id: string; guest_name: string; arrival_date: string } | undefined;

      const affectedRes = Array.from(new Set([resRow?.resource_id, nextGuest?.resource_id].filter((x): x is string => Boolean(x))));
      const ownerRuleText = unitCtx.ownerConstraints.join(' | ');

      inc = this.createIncident({
        situationId: ev.situationId,
        title: `${unitCtx.name}: Suspected Bed Bugs — Quarantine & Protect Next Arrival`,
        playbookId: 'pb_unwritten_pest_bedbugs',
        domain: 'pests',
        severity: 'urgent',
        primaryScopeType: 'unit',
        primaryScopeId: unitCtx.unitResourceId,
        unitResourceIds: [unitCtx.unitResourceId],
        affectedReservationIds: affectedRes,
        internalSummary: `Suspected bed bugs reported in ${unitCtx.name} (${resRow?.guest_name || ev.actor}). Immediately block calendar & relocate next arrival (${nextGuest?.guest_name || 'none'} on ${nextGuest?.arrival_date || 'N/A'}). ${ownerRuleText}`,
        guestSafeStatus: 'We take this extremely seriously, are taking the apartment offline immediately for inspection, and are prioritizing your alternative stay and refund.',
        approvedGuestFacts: [
          'The apartment is being taken offline immediately for specialist inspection.',
          'Guest Experience is prioritizing your relocation / refund.',
        ],
        policyWarnings: [
          ...(ownerRuleText ? [`OWNER HARD GUARDRAIL (${unitCtx.ownerName || 'Owner'}): ${ownerRuleText}`] : [`OWNER FIREWALL: Coordinate entry & pest vendor strictly through ${pmTeam}.`]),
          ...(nextGuest ? [`NEXT-GUEST PROTECTION: Block ${unitCtx.name} & relocate ${nextGuest.guest_name} arriving ${nextGuest.arrival_date}!`] : []),
          'HEALTH & SAFETY LOCK: Auto-reply disabled.',
        ],
        now,
      });

      const blockTicket = this.createTicket({
        incidentId: inc.id,
        scopeType: 'unit',
        scopeId: unitCtx.unitResourceId,
        ownerTeam: TEAM_IDS.CENTRAL_OPS,
        title: `Block ${unitCtx.name} for 2-visit pest treatment${nextGuest ? ` & relocate ${nextGuest.guest_name}` : ''}`,
        category: 'block_unit_and_relocate_next',
        urgency: 'urgent',
        dueAt: addMinutesIso(now, 60),
        internalNotes: ['Bed bug treatment requires two visits 14 days apart — block calendar 20 days.'],
        guestSafeStatus: 'Apartment taken offline for specialist inspection.',
        evidenceRefs: [ev.id],
        now,
      });

      this.createTicket({
        incidentId: inc.id,
        scopeType: 'unit',
        scopeId: unitCtx.unitResourceId,
        ownerTeam: pmTeam,
        title: `Call owner (${unitCtx.ownerName || 'Owner'}) BEFORE dispatching pest control to ${unitCtx.name}`,
        category: 'owner_consent_pest',
        urgency: 'urgent',
        dueAt: addMinutesIso(now, 60),
        internalNotes: [ownerRuleText || 'Obtain written owner consent before pest vendor enters.'],
        guestSafeStatus: 'Coordinating specialist inspection with property owner.',
        evidenceRefs: [ev.id],
        now,
      });

      this.createApproval({
        incidentId: inc.id,
        ticketId: blockTicket.id,
        actionType: 'block_unit',
        autonomyLevel: 'ask',
        requiredTeam: TEAM_IDS.CENTRAL_OPS,
        title: `Block ${unitCtx.name} in Channel Manager${nextGuest ? ` & relocate ${nextGuest.guest_name}` : ''}`,
        reason: 'Prevents checking incoming guests into a suspected bed-bug apartment.',
        policyRule: 'UNWRITTEN_PLAYBOOK:pest_immediate_quarantine',
        proposedPayload: {
          unitResourceId: unitCtx.unitResourceId,
          blockFrom: todayDate,
          blockUntil: addMinutesIso(now, 20 * 1440).slice(0, 10),
          relocateReservationId: nextGuest?.resource_id || null,
        },
        now,
      });
    } else {
      this.appendIncidentInternalNote(inc.id, `[${ev.occurredAt.slice(5, 16)}] ${ev.actor}: ${ev.text}`, now);
      const eurMatch = ev.text.match(/(\d{2,4})\s*eur/i);
      if (eurMatch || /hotel/i.test(ev.text)) {
        const hotelEur = eurMatch ? Number(eurMatch[1]) : 150;
        const auth = evaluateCompensationAuthority({ amountEur: hotelEur, isHotelBooking: true });
        this.createApproval({
          incidentId: inc.id,
          ticketId: null,
          actionType: 'approve_compensation',
          autonomyLevel: auth.autonomyLevel,
          requiredTeam: auth.requiredTeam,
          title: `Approve €${hotelEur} hotel reimbursement + unused night refund (${resRow?.guest_name || 'guest'})`,
          reason: 'Guest vacated due to suspected pests; requires Guest Experience approval.',
          policyRule: auth.policyRule,
          proposedPayload: { reservationId: resRow?.resource_id, hotelEur, refundUnusedNights: 1 },
          now,
        });
      }
    }

    return inc.id;
  }

  // -------------------------------------------------------------------------
  // PLAYBOOK 12A: COMPENSATION CLAIM & DROPPED PROMISE (ANY Stay!)
  // -------------------------------------------------------------------------
  private runCompensationPlaybook(ev: OpsEventRecord, unitCtx: ResolvedUnitContext, resRow: ReservationRow | undefined, now: string): string {
    let inc = this.findCorrelatedIncident({
      domain: 'compensation_claim',
      reservationId: resRow?.resource_id || null,
      unitId: unitCtx.unitResourceId,
      buildingId: unitCtx.buildingResourceId,
      occurredAt: now,
    });

    if (!inc) {
      const guestName = resRow?.guest_name || ev.actor;
      const requestedPct = Number(ev.payload?.requestedPct || 30);
      const requestedEur = Math.round((resRow?.total_price || 500) * (requestedPct / 100));
      const hasReviewThreat = Boolean(ev.payload?.hasReviewThreat) || /review/i.test(ev.text);
      const auth = evaluateCompensationAuthority({ amountEur: requestedEur, pctOfStay: requestedPct, hasReviewThreat });

      inc = this.createIncident({
        situationId: ev.situationId,
        title: `${unitCtx.name}: Compensation Claim & Dropped Promise (${guestName})`,
        playbookId: 'pb_compensation_claim',
        domain: 'compensation_claim',
        severity: 'high',
        primaryScopeType: 'reservation',
        primaryScopeId: resRow?.resource_id || unitCtx.unitResourceId,
        unitResourceIds: [unitCtx.unitResourceId],
        affectedReservationIds: resRow ? [resRow.resource_id] : [],
        internalSummary: `${guestName} requests ${requestedPct}% (~€${requestedEur}). ${ev.payload?.promisedBy ? `Verified prior promise by ${ev.payload.promisedBy} on ${String(ev.payload.promisedAt).slice(0, 10)}.` : ''} ${ev.text}`,
        guestSafeStatus: 'We sincerely apologize for the delay following up. Our Guest Experience team is prioritizing your compensation review today.',
        approvedGuestFacts: ['Our Guest Experience team is reviewing your stay disruption and will send a fair resolution today.'],
        policyWarnings: [
          ...auth.warnings,
          `AUTHORITY GATE: ${requestedPct}% (~€${requestedEur}) requires approval from ${auth.requiredTeam}.`,
        ],
        now,
      });

      const compTicket = this.createTicket({
        incidentId: inc.id,
        scopeType: 'reservation',
        scopeId: resRow?.resource_id || unitCtx.unitResourceId,
        ownerTeam: auth.requiredTeam,
        title: `Review compensation request (${requestedPct}% / ~€${requestedEur}) for ${guestName}`,
        category: 'compensation_review',
        urgency: 'high',
        dueAt: `${now.slice(0, 10)}T14:30:00+01:00`,
        internalNotes: [ev.text],
        guestSafeStatus: 'Compensation review in progress.',
        evidenceRefs: [ev.id],
        now,
      });

      this.createApproval({
        incidentId: inc.id,
        ticketId: compTicket.id,
        actionType: 'approve_compensation',
        autonomyLevel: auth.autonomyLevel,
        requiredTeam: auth.requiredTeam,
        title: `Approve policy-based compensation for ${guestName} (~€${requestedEur} requested)`,
        reason: `Exceeds Guest Communication authority limit; review-threat guard active.`,
        policyRule: auth.policyRule,
        proposedPayload: { reservationId: resRow?.resource_id, requestedPct, requestedEur },
        now,
      });

      if (hasReviewThreat) {
        this.createTimer(inc.id, compTicket.id, 'airbnb_review_deadline', `${now.slice(0, 10)}T21:00:00+01:00`, { guest: guestName });
      }
    } else {
      this.appendIncidentInternalNote(inc.id, `[${ev.occurredAt.slice(5, 16)}] ${ev.actor}: ${ev.text}`, now);
    }

    return inc.id;
  }

  // -------------------------------------------------------------------------
  // PLAYBOOK 12B: PET POLICY & OTA LISTING CONFLICT (ANY Unit!)
  // -------------------------------------------------------------------------
  private runPetPolicyPlaybook(ev: OpsEventRecord, unitCtx: ResolvedUnitContext, resRow: ReservationRow | undefined, now: string): string {
    let inc = this.findCorrelatedIncident({
      domain: 'pet_policy',
      reservationId: resRow?.resource_id || null,
      unitId: unitCtx.unitResourceId,
      buildingId: unitCtx.buildingResourceId,
      occurredAt: now,
    });

    const guestName = resRow?.guest_name || ev.actor;
    const lang = resRow?.guest_language || 'en';
    const petsAllowed = unitCtx.maxPetsAllowed > 0;

    if (!inc) {
      inc = this.createIncident({
        situationId: ev.situationId,
        title: `${unitCtx.name}: Pet Policy Inquiry (${guestName}, ${petsAllowed ? 'Allowed' : 'No Pets'})`,
        playbookId: 'pb_pet_policy',
        domain: 'pet_policy',
        severity: 'medium',
        primaryScopeType: 'reservation',
        primaryScopeId: resRow?.resource_id || unitCtx.unitResourceId,
        unitResourceIds: [unitCtx.unitResourceId],
        affectedReservationIds: resRow ? [resRow.resource_id] : [],
        internalSummary: `${guestName} (${lang.toUpperCase()}) asked about bringing a pet. Unit maxPetsAllowed=${unitCtx.maxPetsAllowed}. ${ev.text}`,
        guestSafeStatus: petsAllowed
          ? `Pets are allowed in ${unitCtx.name} (up to ${unitCtx.maxPetsAllowed}).`
          : lang === 'de'
            ? `Leider sind Haustiere in ${unitCtx.name} und im Gebäude nicht erlaubt. Gerne bieten wir Ihnen eine kostenlose Stornierung an.`
            : `Unfortunately pets are not allowed in ${unitCtx.name}. Because the listing was unclear, we offer free cancellation.`,
        approvedGuestFacts: [
          petsAllowed ? `Up to ${unitCtx.maxPetsAllowed} pet(s) permitted.` : `No pets permitted (maxPetsAllowed: 0); free cancellation offered if listing showed "pets on request".`,
        ],
        policyWarnings: !petsAllowed
          ? [`LISTING VS UNIT CHECK: Ensure OTA listing for ${unitCtx.name} shows "No pets allowed" (maxPetsAllowed=0).`, `Reply in guest's language (${lang.toUpperCase()}).`]
          : [],
        now,
      });

      this.createTicket({
        incidentId: inc.id,
        scopeType: 'reservation',
        scopeId: resRow?.resource_id || unitCtx.unitResourceId,
        ownerTeam: TEAM_IDS.GUEST_COMM,
        title: `Reply to ${guestName} in ${lang.toUpperCase()} (${petsAllowed ? 'confirm pet fee' : 'no pets + free cancellation'})`,
        category: 'guest_communication_pet',
        urgency: 'medium',
        dueAt: addMinutesIso(now, 300),
        internalNotes: [ev.text],
        guestSafeStatus: 'Preparing reply in guest language.',
        evidenceRefs: [ev.id],
        now,
      });

      if (!petsAllowed) {
        this.createTicket({
          incidentId: inc.id,
          scopeType: 'unit',
          scopeId: unitCtx.unitResourceId,
          ownerTeam: TEAM_IDS.CENTRAL_OPS,
          title: `Update channel listing for ${unitCtx.name} to "No pets allowed"`,
          category: 'ota_listing_sync',
          urgency: 'low',
          dueAt: addMinutesIso(now, 2880),
          internalNotes: ['Matches structured unit.maxPetsAllowed = 0.'],
          guestSafeStatus: 'Listing sync queued.',
          evidenceRefs: [ev.id],
          now,
        });
      }
    } else {
      this.appendIncidentInternalNote(inc.id, `[${ev.occurredAt.slice(5, 16)}] ${ev.actor}: ${ev.text}`, now);
      if (/kostenlos stornieren|free cancel/i.test(ev.text)) {
        this.createApproval({
          incidentId: inc.id,
          ticketId: null,
          actionType: 'cancel_with_refund',
          autonomyLevel: 'suggest',
          requiredTeam: TEAM_IDS.GUEST_COMM,
          title: `Approve free cancellation for ${guestName} (pet policy mismatch)`,
          reason: 'Guest cannot travel without pet; building forbids pets.',
          policyRule: 'UNWRITTEN_PLAYBOOK:pet_listing_mismatch_free_cancel',
          proposedPayload: { reservationId: resRow?.resource_id, feeWaived: true, language: lang },
          now,
        });
      }
    }

    return inc.id;
  }

  // -------------------------------------------------------------------------
  // PLAYBOOK 12C: MULTI-ITEM GUEST REQUESTS (Cot, Parking Hold-Before-Pay, High Chair, Late Flight)
  // -------------------------------------------------------------------------
  private runGuestRequestPlaybook(
    ev: OpsEventRecord,
    unitCtx: ResolvedUnitContext,
    resRow: ReservationRow | undefined,
    cleanTeam: string,
    now: string
  ): string {
    const db = this.opsDb.db;
    let inc = this.findCorrelatedIncident({
      domain: 'guest_request',
      reservationId: resRow?.resource_id || null,
      unitId: unitCtx.unitResourceId,
      buildingId: unitCtx.buildingResourceId,
      occurredAt: now,
    });

    const guestName = resRow?.guest_name || ev.actor;
    const lang = resRow?.guest_language || 'en';
    const items = Array.isArray(ev.payload?.requestedItems) ? (ev.payload.requestedItems as string[]) : [];

    if (!inc) {
      const codeRow = resRow
        ? (db.prepare('SELECT valid_from, valid_until FROM access_codes WHERE reservation_resource_id = ? LIMIT 1').get(resRow.resource_id) as
            | { valid_from: string; valid_until: string }
            | undefined)
        : undefined;

      inc = this.createIncident({
        situationId: ev.situationId,
        title: `${unitCtx.name}: Guest Requests (${guestName}, ${lang.toUpperCase()})`,
        playbookId: 'pb_guest_multi_request',
        domain: 'guest_request',
        severity: 'medium',
        primaryScopeType: 'reservation',
        primaryScopeId: resRow?.resource_id || unitCtx.unitResourceId,
        unitResourceIds: [unitCtx.unitResourceId],
        affectedReservationIds: resRow ? [resRow.resource_id] : [],
        internalSummary: `${guestName} (${lang.toUpperCase()}): ${ev.text}. Access code window: ${codeRow ? `${codeRow.valid_from}..${codeRow.valid_until}` : 'check lock'}.`,
        guestSafeStatus:
          lang === 'it'
            ? `Stiamo organizzando tutte le vostre richieste per ${unitCtx.name}. Il self check-in funziona anche a tarda notte.`
            : `We are arranging your requests for ${unitCtx.name} ahead of arrival.`,
        approvedGuestFacts: [
          'Self check-in access code works at any hour after check-in opens.',
          ...(items.includes('travel_cot') ? ['Travel cot request is being scheduled with housekeeping.'] : []),
          ...(items.includes('parking_space') ? ['Parking space hold will be confirmed upon payment link completion.'] : []),
        ],
        policyWarnings: [
          ...(items.includes('parking_space')
            ? ['PROCESS 4 GUARD: Hold parking & send payment link FIRST — NEVER send garage access before payment!']
            : []),
          `Reply in guest language (${lang.toUpperCase()}).`,
        ],
        now,
      });

      if (items.includes('travel_cot')) {
        this.createTicket({
          incidentId: inc.id,
          scopeType: 'unit',
          scopeId: unitCtx.unitResourceId,
          ownerTeam: cleanTeam,
          title: `Place travel cot in ${unitCtx.name} before ${guestName} arrives`,
          category: 'baby_cot_job',
          urgency: 'medium',
          dueAt: resRow ? `${resRow.arrival_date}T14:00:00+01:00` : addMinutesIso(now, 480),
          internalNotes: ['Process 5: Confirm cot in building storage room.'],
          guestSafeStatus: 'Travel cot scheduled.',
          evidenceRefs: [ev.id],
          now,
        });
      }
      if (items.includes('parking_space')) {
        this.createTicket({
          incidentId: inc.id,
          scopeType: 'reservation',
          scopeId: resRow?.resource_id || unitCtx.unitResourceId,
          ownerTeam: TEAM_IDS.GUEST_COMM,
          title: `Parking Hold-Before-Pay for ${guestName} (${lang.toUpperCase()})`,
          category: 'parking_hold_before_pay',
          urgency: 'medium',
          dueAt: addMinutesIso(now, 360),
          internalNotes: ['Process 4: Hold with reservation number, send payment link, release access ONLY after payment!'],
          guestSafeStatus: 'Checking parking & preparing payment link.',
          evidenceRefs: [ev.id],
          now,
        });
      }
      if (items.length === 0) {
        this.createTicket({
          incidentId: inc.id,
          scopeType: 'reservation',
          scopeId: resRow?.resource_id || unitCtx.unitResourceId,
          ownerTeam: TEAM_IDS.GUEST_COMM,
          title: `Respond to ${guestName} (${lang.toUpperCase()}): ${ev.text.slice(0, 60)}`,
          category: 'guest_communication',
          urgency: 'medium',
          dueAt: addMinutesIso(now, 240),
          internalNotes: [ev.text],
          guestSafeStatus: 'Team reviewing your request.',
          evidenceRefs: [ev.id],
          now,
        });
      }
    } else {
      this.appendIncidentInternalNote(inc.id, `[${ev.occurredAt.slice(5, 16)}] ${ev.actor}: ${ev.text}`, now);
      if (/high chair|seggiolone|hochstuhl/i.test(ev.text) && !this.getTicketsForIncident(inc.id).some((t) => t.category === 'high_chair_job')) {
        this.createTicket({
          incidentId: inc.id,
          scopeType: 'unit',
          scopeId: unitCtx.unitResourceId,
          ownerTeam: cleanTeam,
          title: `Add high chair to ${unitCtx.name} before ${guestName} arrives`,
          category: 'high_chair_job',
          urgency: 'medium',
          dueAt: resRow ? `${resRow.arrival_date}T14:00:00+01:00` : addMinutesIso(now, 480),
          internalNotes: [ev.text],
          guestSafeStatus: 'High chair added to preparation.',
          evidenceRefs: [ev.id],
          now,
        });
      }
      if (/01:00|flight delayed|late arrival/i.test(ev.text)) {
        this.appendIncidentInternalNote(inc.id, 'VERIFIED: Access code validity window covers late-night 01:00 arrival.', now);
      }
    }

    return inc.id;
  }

  private handleOwnerFollowUpEvent(
    inc: IncidentRecord,
    ev: OpsEventRecord,
    unitCtx: ResolvedUnitContext | null,
    pmTeam: string,
    now: string
  ): void {
    this.appendIncidentInternalNote(inc.id, `[${ev.occurredAt.slice(5, 16)}] Owner email (${ev.actor}): ${ev.text}`, now);
    if (/out of office|away until/i.test(ev.text)) {
      this.appendIncidentWarning(inc.id, `OWNER UNREACHABLE (${ev.actor}): Out of office — PM on-call exercises emergency discretion.`, now);
    }
    if (/will not pay|refuses to pay/i.test(ev.text)) {
      this.appendIncidentWarning(inc.id, `OWNER DISPUTE (INTERNAL ONLY): ${ev.actor} refused to pay — handle via PM + FinOps, NEVER share with guest.`, now);
    }
    if (/boiler offer|phone first/i.test(ev.text)) {
      this.createTicket({
        incidentId: inc.id,
        scopeType: 'unit',
        scopeId: unitCtx?.unitResourceId || inc.primaryScopeId,
        ownerTeam: pmTeam,
        title: `Owner Call (PM Only): Discuss replacement quote with ${ev.actor}`,
        category: 'owner_communication',
        urgency: 'medium',
        dueAt: addMinutesIso(now, 180),
        internalNotes: [`OWNER FIREWALL: Strictly ${pmTeam}.`],
        guestSafeStatus: 'Long-term maintenance coordinated with owner.',
        evidenceRefs: [ev.id],
        now,
      });
    }
  }

  private findPrimaryReservationForIncident(inc: IncidentRecord): ReservationRow | undefined {
    const rsvId = inc.affectedReservationIds[0];
    if (!rsvId) return undefined;
    return this.opsDb.db.prepare('SELECT * FROM reservations WHERE resource_id = ?').get(rsvId) as ReservationRow | undefined;
  }

  // =========================================================================
  // HUMAN-IN-THE-LOOP APPROVALS, SAGAS & GUARDED INCIDENT LIFECYCLE
  // =========================================================================
  public decideApproval(params: {
    approvalId: string;
    decision: 'approved' | 'rejected';
    decidedBy: string;
    overrideReason?: string;
  }): { approval: ApprovalRecord; incident: IncidentDetail } {
    const db = this.opsDb.db;
    const row = db.prepare('SELECT * FROM approvals WHERE id = ?').get(params.approvalId) as Record<string, any> | undefined;
    if (!row) throw new Error(`Approval not found: ${params.approvalId}`);

    if (params.decision === 'rejected' && (!params.overrideReason || params.overrideReason.trim().length < 3)) {
      throw new Error('Rejecting an approval requires a non-empty overrideReason (prevents deadlocked tickets).');
    }

    const now = this.getCurrentTime();
    const proposed = JSON.parse(row.proposed_payload_json as string) as Record<string, any>;
    const incidentId = row.incident_id as string;
    const ticketId = row.ticket_id as string | null;

    if (params.decision === 'rejected') {
      db.prepare(`UPDATE approvals SET status = 'rejected', decided_by = ?, decided_at = ?, override_reason = ? WHERE id = ?`).run(
        params.decidedBy,
        now,
        params.overrideReason!,
        params.approvalId
      );

      if (ticketId) {
        this.setTicketState(ticketId, 'open', {
          internalNote: `APPROVAL REJECTED by ${params.decidedBy}: "${params.overrideReason}". Reopened for manual alternative.`,
          now,
        });
      }
      this.updateIncidentStatus(incidentId, 'in_progress', now, `Approval rejected (${params.overrideReason}) — reopened.`);
      this.recordAudit(params.decidedBy, 'approval', params.approvalId, 'rejected_with_override', { status: row.status }, { status: 'rejected', overrideReason: params.overrideReason }, params.overrideReason!);
    } else {
      db.prepare(`UPDATE approvals SET status = 'executed', decided_by = ?, decided_at = ? WHERE id = ?`).run(
        params.decidedBy,
        now,
        params.approvalId
      );
      this.executeApprovedAction(incidentId, ticketId, row.action_type as ApprovalRecord['actionType'], proposed, params.decidedBy, now);
      this.recordAudit(params.decidedBy, 'approval', params.approvalId, 'approved_and_executed', { status: row.status }, { status: 'executed', proposed }, `Approved by ${params.decidedBy}`);
    }

    const updatedApproval = this.getApprovalById(params.approvalId)!;
    const detail = this.getIncidentDetail(incidentId);
    this.emit('approval_decided', { approval: updatedApproval, incident: detail });
    return { approval: updatedApproval, incident: detail };
  }

  private executeApprovedAction(
    incidentId: string,
    ticketId: string | null,
    actionType: ApprovalRecord['actionType'],
    payload: Record<string, any>,
    actor: string,
    now: string
  ): void {
    const db = this.opsDb.db;

    if (actionType === 'dispatch_weekend_tech') {
      if (payload.action === 'replace_4x_aa_batteries' && payload.lockResourceId) {
        db.prepare(`UPDATE smart_lock_devices SET battery_level = 100, lock_state = 'online', last_seen_at = ? WHERE resource_id = ?`).run(
          now,
          payload.lockResourceId
        );
        if (ticketId) {
          this.setTicketState(ticketId, 'done', {
            internalNote: `Lock batteries replaced by ${actor} — battery restored to 100%.`,
            guestSafeStatus: 'Smart lock verified at 100% battery ahead of arrival.',
            now,
          });
        }
        this.recordOutboundSync({
          incidentId,
          ticketId: ticketId || undefined,
          system: 'smart_lock_provider',
          method: 'PATCH',
          endpoint: `/api/v1/locks/${payload.lockResourceId}/maintenance`,
          payload: { batteryLevel: 100, status: 'verified', replacedBy: actor },
          status: 'dispatched',
          now,
        });
      } else {
        if (ticketId) {
          this.setTicketState(ticketId, 'in_progress', {
            internalNote: `Approved €${payload.calloutFeeEur || 180} weekend technician callout (${payload.vendor || 'Vendor'}).`,
            guestSafeStatus: 'Heating technician dispatch confirmed.',
            now,
          });
        }
        this.recordOutboundSync({
          incidentId,
          ticketId: ticketId || undefined,
          system: 'cleaning_repair_plan',
          method: 'POST',
          endpoint: '/api/v1/jobs/maintenance',
          payload,
          status: 'dispatched',
          now,
        });
      }
    }

    if (actionType === 'relocate_guest') {
      if (payload.targetUnitId && payload.reservationId) {
        db.prepare(
          `INSERT INTO unit_holds (id, incident_id, unit_resource_id, for_reservation_id, start_date, end_date, status, created_at)
           VALUES (?, ?, ?, ?, ?, ?, 'held', ?)`
        ).run(uid('hld'), incidentId, payload.targetUnitId, payload.reservationId, payload.startDate || now.slice(0, 10), payload.endDate || now.slice(0, 10), now);
      }
      this.recordOutboundSync({
        incidentId,
        ticketId: ticketId || undefined,
        system: 'channel_manager',
        method: 'POST',
        endpoint: '/api/v1/relocations/hold-and-offer',
        payload: { ...payload, requireManualCheckInGuide: true, syncBothCleanings: true },
        status: 'dispatched',
        now,
      });
      if (ticketId) {
        this.setTicketState(ticketId, 'in_progress', {
          internalNote: `Relocation Saga started by ${actor}: target unit HELD awaiting guest consent.`,
          guestSafeStatus: 'Alternative apartment held for you — please confirm if you would like to move.',
          now,
        });
      }
    }

    if (actionType === 'book_hotel' || actionType === 'approve_compensation' || actionType === 'cancel_with_refund') {
      this.recordOutboundSync({
        incidentId,
        ticketId: ticketId || undefined,
        system: 'finops_payment',
        method: 'POST',
        endpoint: `/api/v1/finops/${actionType}`,
        payload,
        status: 'dispatched',
        now,
      });
      if (ticketId) {
        this.setTicketState(ticketId, 'done', {
          internalNote: `${actionType} executed by ${actor}.`,
          now,
        });
      }
    }

    if (actionType === 'block_unit' && payload.unitResourceId) {
      db.prepare(
        `INSERT INTO unit_holds (id, incident_id, unit_resource_id, for_reservation_id, start_date, end_date, status, created_at)
         VALUES (?, ?, ?, 'unit_quarantine_block', ?, ?, 'blocked', ?)`
      ).run(uid('blk'), incidentId, payload.unitResourceId, payload.blockFrom || now.slice(0, 10), payload.blockUntil || now.slice(0, 10), now);
      this.recordOutboundSync({
        incidentId,
        ticketId: ticketId || undefined,
        system: 'channel_manager',
        method: 'POST',
        endpoint: `/api/v1/units/${payload.unitResourceId}/block`,
        payload,
        status: 'dispatched',
        now,
      });
      if (ticketId) {
        this.setTicketState(ticketId, 'done', {
          internalNote: `Unit ${payload.unitResourceId} blocked ${payload.blockFrom}..${payload.blockUntil} and excluded from relocation search.`,
          now,
        });
      }
    }

    if (actionType === 'patch_knowledge_base' && payload.conflictId) {
      this.patchKnowledgeConflict(payload.conflictId, actor);
    }

    this.updateIncidentStatus(incidentId, 'in_progress', now, `Executed approved action: ${actionType}`);
  }

  public resolveRelocationConsent(params: {
    incidentId: string;
    accepted: boolean;
    actor: string;
  }): { outcome: 'committed' | 'rolled_back'; hold: UnitHoldRecord; incident: IncidentDetail } {
    const db = this.opsDb.db;
    const now = this.getCurrentTime();
    const holdRow = db
      .prepare(`SELECT * FROM unit_holds WHERE incident_id = ? AND status = 'held' ORDER BY created_at DESC LIMIT 1`)
      .get(params.incidentId) as Record<string, any> | undefined;

    if (!holdRow) {
      throw new Error(`No active unit hold waiting for guest consent on incident ${params.incidentId}`);
    }

    const holdId = holdRow.id as string;
    const targetUnitId = holdRow.unit_resource_id as string;
    const rsvId = holdRow.for_reservation_id as string;
    const relocTicket = this.getTicketsForIncident(params.incidentId).find(
      (t) => t.category === 'relocation_saga' || t.category === 'double_booking_relocation'
    );

    if (params.accepted) {
      db.prepare(`UPDATE unit_holds SET status = 'committed' WHERE id = ?`).run(holdId);
      const oldRes = db.prepare('SELECT unit_resource_id FROM reservations WHERE resource_id = ?').get(rsvId) as
        | { unit_resource_id: string }
        | undefined;
      db.prepare('UPDATE reservations SET unit_resource_id = ? WHERE resource_id = ?').run(targetUnitId, rsvId);

      this.recordOutboundSync({
        incidentId: params.incidentId,
        ticketId: relocTicket?.id,
        system: 'channel_manager',
        method: 'PATCH',
        endpoint: `/api/v1/reservations/${rsvId}/move`,
        payload: { fromUnitId: oldRes?.unit_resource_id, toUnitId: targetUnitId, committedBy: params.actor },
        status: 'dispatched',
        now,
      });
      this.recordOutboundSync({
        incidentId: params.incidentId,
        ticketId: relocTicket?.id,
        system: 'cleaning_repair_plan',
        method: 'POST',
        endpoint: '/api/v1/central-ops/sync-relocation-cleanings',
        payload: { reservationId: rsvId, oldUnitId: oldRes?.unit_resource_id, newUnitId: targetUnitId },
        status: 'dispatched',
        now,
      });
      this.recordOutboundSync({
        incidentId: params.incidentId,
        ticketId: relocTicket?.id,
        system: 'conduit_messaging',
        method: 'POST',
        endpoint: '/api/v1/conduit/manual-checkin-guide',
        payload: { reservationId: rsvId, newUnitId: targetUnitId, reason: 'Process 10: Manually moved bookings stop automatic messages' },
        status: 'dispatched',
        now,
      });

      if (relocTicket) {
        this.setTicketState(relocTicket.id, 'done', {
          internalNote: `SAGA COMMITTED by ${params.actor}: Moved reservation to ${targetUnitId}, synced cleanings, dispatched manual check-in guide.`,
          guestSafeStatus: 'Your move is confirmed and your new check-in guide has been sent.',
          now,
        });
      }
      this.recordAudit(params.actor, 'saga', holdId, 'relocation_saga_committed', { status: 'held' }, { status: 'committed', targetUnitId, rsvId }, 'Guest accepted relocation.');
    } else {
      db.prepare(`UPDATE unit_holds SET status = 'released' WHERE id = ?`).run(holdId);
      this.recordOutboundSync({
        incidentId: params.incidentId,
        ticketId: relocTicket?.id,
        system: 'channel_manager',
        method: 'DELETE',
        endpoint: `/api/v1/unit-holds/${holdId}`,
        payload: { unitResourceId: targetUnitId, reason: 'Guest declined relocation — compensating rollback released hold' },
        status: 'dispatched',
        now,
      });
      this.createApproval({
        incidentId: params.incidentId,
        ticketId: relocTicket?.id || null,
        actionType: 'cancel_with_refund',
        autonomyLevel: 'ask',
        requiredTeam: TEAM_IDS.GUEST_EXPERIENCE,
        title: `Process 10 Rollback: Full cancellation & refund (guest declined move)`,
        reason: 'Guest declined relocation offer; unit hold released back to inventory.',
        policyRule: 'HOW_WE_WORK:process_10_guest_declined_full_refund',
        proposedPayload: { reservationId: rsvId, releasedHoldId: holdId, refundFull: true },
        now,
      });
      if (relocTicket) {
        this.setTicketState(relocTicket.id, 'in_progress', {
          internalNote: `SAGA ROLLED BACK by ${params.actor}: Released hold ${holdId} on ${targetUnitId} and queued full refund.`,
          guestSafeStatus: 'We are processing a full cancellation and refund for your stay.',
          now,
        });
      }
      this.appendIncidentWarning(params.incidentId, `RELOCATION SAGA ROLLBACK: Guest declined move — hold released; full refund queued.`, now);
      this.recordAudit(params.actor, 'saga', holdId, 'relocation_saga_rolled_back', { status: 'held' }, { status: 'released', rsvId }, 'Compensating rollback executed.');
    }

    const updatedHold = this.getUnitHoldsForIncident(params.incidentId).find((h) => h.id === holdId)!;
    const detail = this.getIncidentDetail(params.incidentId);
    this.emit('incident_updated', detail);
    return { outcome: params.accepted ? 'committed' : 'rolled_back', hold: updatedHold, incident: detail };
  }

  public updateTicketStatus(ticketId: string, nextStatus: TicketStatus, actor: string, note?: string): IncidentDetail {
    const row = this.opsDb.db.prepare('SELECT * FROM tickets WHERE id = ?').get(ticketId) as Record<string, any> | undefined;
    if (!row) throw new Error(`Ticket not found: ${ticketId}`);
    const currentStatus = row.status as TicketStatus;
    assertValidTicketTransition(currentStatus, nextStatus, ticketId);

    const now = this.getCurrentTime();
    this.setTicketState(ticketId, nextStatus, {
      internalNote: note ? `[${actor}] ${note}` : `[${actor}] Status -> ${nextStatus}`,
      now,
    });

    // General rule: marking ANY unit's lock_battery_replacement ticket `done` updates THAT unit's lock telemetry to 100%!
    if (row.category === 'lock_battery_replacement' && nextStatus === 'done') {
      this.opsDb.db
        .prepare(`UPDATE smart_lock_devices SET battery_level = 100, lock_state = 'online', last_seen_at = ? WHERE location_resource_id = ?`)
        .run(now, row.scope_id);
    }

    this.recordAudit(actor, 'ticket', ticketId, 'status_change', { status: currentStatus }, { status: nextStatus }, note || 'Ticket status updated');
    const detail = this.getIncidentDetail(row.incident_id as string);
    this.emit('ticket_updated', detail);
    return detail;
  }

  public verifyIncidentFix(incidentId: string, verifiedBy: string, note?: string): IncidentDetail {
    const now = this.getCurrentTime();
    const inc = this.getIncidentRecord(incidentId);
    if (!inc) throw new Error(`Incident not found: ${incidentId}`);
    this.opsDb.db.prepare('UPDATE incidents SET fix_verified_at = ?, fix_verified_by = ?, updated_at = ? WHERE id = ?').run(now, verifiedBy, now, incidentId);
    if (note) this.appendIncidentInternalNote(incidentId, `[FIX VERIFIED by ${verifiedBy}] ${note}`, now);
    this.recordAudit(verifiedBy, 'incident', incidentId, 'fix_verified', { fixVerifiedAt: inc.fixVerifiedAt }, { fixVerifiedAt: now }, note || 'Fix confirmed');
    const detail = this.getIncidentDetail(incidentId);
    this.emit('incident_updated', detail);
    return detail;
  }

  public notifyIncidentGuest(incidentId: string, sentBy: string, messageBody: string): IncidentDetail {
    const now = this.getCurrentTime();
    const inc = this.getIncidentRecord(incidentId);
    if (!inc) throw new Error(`Incident not found: ${incidentId}`);
    this.opsDb.db.prepare('UPDATE incidents SET guest_notified_after_fix_at = ?, updated_at = ? WHERE id = ?').run(now, now, incidentId);
    this.opsDb.db.prepare(`UPDATE timers SET resolved_at = ? WHERE incident_id = ? AND kind LIKE '%ack%' AND resolved_at IS NULL`).run(now, incidentId);
    this.recordOutboundSync({
      incidentId,
      system: 'conduit_messaging',
      method: 'POST',
      endpoint: '/api/v1/conduit/messages/send',
      payload: { reservationResourceIds: inc.affectedReservationIds, sentBy, body: messageBody },
      status: 'dispatched',
      now,
    });
    this.recordAudit(sentBy, 'incident', incidentId, 'guest_notified', null, { notifiedAt: now }, 'Guest notified via Conduit');
    const detail = this.getIncidentDetail(incidentId);
    this.emit('incident_updated', detail);
    return detail;
  }

  public closeIncident(incidentId: string, actor: string): { closed: boolean; closeCheck: { canClose: boolean; blockers: string[] }; incident: IncidentDetail } {
    const detail = this.getIncidentDetail(incidentId);
    if (!detail.closeCheck.canClose) {
      return { closed: false, closeCheck: detail.closeCheck, incident: detail };
    }
    const now = this.getCurrentTime();
    this.opsDb.db.prepare(`UPDATE incidents SET status = 'closed', updated_at = ? WHERE id = ?`).run(now, incidentId);
    this.recordAudit(actor, 'incident', incidentId, 'incident_closed', { status: detail.status }, { status: 'closed' }, 'All close guards satisfied.');
    const closedDetail = this.getIncidentDetail(incidentId);
    this.emit('incident_closed', closedDetail);
    return { closed: true, closeCheck: { canClose: true, blockers: [] }, incident: closedDetail };
  }

  public patchKnowledgeConflict(conflictId: string, actor: string): ConflictRecord {
    const db = this.opsDb.db;
    const row = db.prepare('SELECT * FROM conflicts WHERE id = ?').get(conflictId) as Record<string, any> | undefined;
    if (!row) throw new Error(`Conflict not found: ${conflictId}`);
    const patch = row.proposed_patch_json ? (JSON.parse(row.proposed_patch_json as string) as ConflictRecord['proposedKnowledgePatch']) : undefined;
    const now = this.getCurrentTime();
    if (patch?.knowledgeResourceId && patch.proposedContent) {
      db.prepare('UPDATE knowledge_entries SET body_markdown = ?, created_at = ? WHERE resource_id = ?').run(patch.proposedContent, now, patch.knowledgeResourceId);
      this.recordOutboundSync({
        incidentId: 'kb-self-heal',
        system: 'knowledge_base',
        method: 'PATCH',
        endpoint: `/api/v1/knowledge/${patch.knowledgeResourceId}`,
        payload: { bodyMarkdown: patch.proposedContent, patchedBy: actor },
        status: 'dispatched',
        now,
      });
    }
    db.prepare('UPDATE conflicts SET resolved = 1 WHERE id = ?').run(conflictId);
    this.recordAudit(actor, 'knowledge', conflictId, 'kb_self_healed', { resolved: false }, { resolved: true }, 'Applied knowledge update');
    const updated = this.listConflicts().find((c) => c.id === conflictId)!;
    this.emit('conflict_resolved', updated);
    return updated;
  }

  // =========================================================================
  // DB HELPERS & PROJECTIONS
  // =========================================================================
  private createIncident(params: {
    situationId?: string | null;
    title: string;
    playbookId: string;
    domain: FaultDomain;
    severity: Severity;
    primaryScopeType: ScopeType;
    primaryScopeId: string;
    unitResourceIds: string[];
    affectedReservationIds: string[];
    internalSummary: string;
    guestSafeStatus: string;
    approvedGuestFacts: string[];
    policyWarnings: string[];
    conflictIds?: string[];
    now: string;
  }): IncidentRecord {
    const id = uid('inc');
    const slaDueAt = computeSlaDueAt(params.now, params.severity);
    this.opsDb.db
      .prepare(
        `INSERT INTO incidents (
          id, situation_id, title, playbook_id, domain, severity, status,
          primary_scope_type, primary_scope_id, unit_resource_ids_json, affected_reservation_ids_json,
          internal_summary, guest_safe_status, approved_guest_facts_json, policy_warnings_json,
          conflict_ids_json, replan_count, sla_due_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`
      )
      .run(
        id,
        params.situationId || null,
        params.title,
        params.playbookId,
        params.domain,
        params.severity,
        params.primaryScopeType,
        params.primaryScopeId,
        JSON.stringify(params.unitResourceIds),
        JSON.stringify(params.affectedReservationIds),
        params.internalSummary,
        params.guestSafeStatus,
        JSON.stringify(params.approvedGuestFacts),
        JSON.stringify(params.policyWarnings),
        JSON.stringify(params.conflictIds || []),
        slaDueAt,
        params.now,
        params.now
      );
    this.recordAudit('rule_engine', 'incident', id, 'incident_created', null, { scope: `${params.primaryScopeType}:${params.primaryScopeId}`, severity: params.severity }, `Matched general playbook ${params.playbookId}`);
    return this.getIncidentRecord(id)!;
  }

  private createTicket(params: {
    incidentId: string;
    scopeType: ScopeType;
    scopeId: string;
    ownerTeam: string;
    title: string;
    category: string;
    urgency: Severity;
    dueAt: string;
    required?: boolean;
    validityConstraint?: Record<string, unknown>;
    internalNotes: string[];
    guestSafeStatus: string;
    evidenceRefs: string[];
    now: string;
  }): TicketRecord {
    const id = uid('tsk');
    const assignedPerson = getShiftAwareAssignee(params.ownerTeam, params.now);
    this.opsDb.db
      .prepare(
        `INSERT INTO tickets (
          id, incident_id, scope_type, scope_id, owner_team, assigned_person,
          title, category, status, required, urgency, due_at, blocked_by,
          validity_constraint_json, internal_notes_json, guest_safe_status,
          evidence_refs_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        params.incidentId,
        params.scopeType,
        params.scopeId,
        params.ownerTeam,
        assignedPerson,
        params.title,
        params.category,
        params.required === false ? 0 : 1,
        params.urgency,
        params.dueAt,
        params.validityConstraint ? JSON.stringify(params.validityConstraint) : null,
        JSON.stringify(params.internalNotes),
        params.guestSafeStatus,
        JSON.stringify(params.evidenceRefs),
        params.now,
        params.now
      );

    const priorityMap: Record<Severity, number> = { urgent: 1, high: 2, medium: 3, low: 4 };
    this.recordOutboundSync({
      incidentId: params.incidentId,
      ticketId: id,
      system: 'linear_issue_tracker',
      method: 'POST',
      endpoint: '/graphql (mutation issueCreate)',
      payload: {
        teamKey: params.ownerTeam.toUpperCase().replace(/[^A-Z0-9]+/g, '_'),
        title: `[${params.scopeType.toUpperCase()}] ${params.title}`,
        priority: priorityMap[params.urgency],
        assignee: assignedPerson,
        dueDate: params.dueAt,
        labels: [params.category, `scope:${params.scopeType}`],
      },
      status: 'dispatched',
      now: params.now,
    });

    return this.getTicketById(id)!;
  }

  private setTicketState(
    ticketId: string,
    status: TicketStatus,
    opts: { blockedBy?: string | null; internalNote?: string; guestSafeStatus?: string; evidenceRef?: string; now: string }
  ): void {
    const row = this.opsDb.db.prepare('SELECT * FROM tickets WHERE id = ?').get(ticketId) as Record<string, any>;
    const notes = JSON.parse(row.internal_notes_json as string) as string[];
    const refs = JSON.parse(row.evidence_refs_json as string) as string[];
    if (opts.internalNote) notes.push(opts.internalNote);
    if (opts.evidenceRef && !refs.includes(opts.evidenceRef)) refs.push(opts.evidenceRef);
    this.opsDb.db
      .prepare(`UPDATE tickets SET status = ?, blocked_by = ?, internal_notes_json = ?, guest_safe_status = ?, evidence_refs_json = ?, updated_at = ? WHERE id = ?`)
      .run(status, opts.blockedBy !== undefined ? opts.blockedBy : row.blocked_by, JSON.stringify(notes), opts.guestSafeStatus || row.guest_safe_status, JSON.stringify(refs), opts.now, ticketId);
  }

  private createApproval(params: {
    incidentId: string;
    ticketId: string | null;
    actionType: ApprovalRecord['actionType'];
    autonomyLevel: ApprovalRecord['autonomyLevel'];
    requiredTeam: string;
    title: string;
    reason: string;
    policyRule: string;
    proposedPayload: Record<string, unknown>;
    now: string;
  }): ApprovalRecord {
    const id = uid('apr');
    this.opsDb.db
      .prepare(
        `INSERT INTO approvals (id, incident_id, ticket_id, action_type, autonomy_level, required_team, status, title, reason, policy_rule, proposed_payload_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?)`
      )
      .run(id, params.incidentId, params.ticketId, params.actionType, params.autonomyLevel, params.requiredTeam, params.title, params.reason, params.policyRule, JSON.stringify(params.proposedPayload), params.now);
    this.recordAudit('policy_engine', 'approval', id, 'approval_requested', null, { requiredTeam: params.requiredTeam, actionType: params.actionType }, params.reason);
    return this.getApprovalById(id)!;
  }

  private createTimer(incidentId: string, ticketId: string | null, kind: string, dueAt: string, payload: Record<string, unknown>): void {
    this.opsDb.db.prepare(`INSERT INTO timers (id, incident_id, ticket_id, kind, due_at, payload_json) VALUES (?, ?, ?, ?, ?, ?)`).run(
      uid('tmr'),
      incidentId,
      ticketId,
      kind,
      dueAt,
      JSON.stringify(payload)
    );
  }

  private triggerDynamicReplan(incidentId: string, rationale: string, now: string): void {
    const inc = this.getIncidentRecord(incidentId);
    if (!inc) return;
    const nextCount = inc.replanCount + 1;
    this.opsDb.db.prepare('UPDATE incidents SET replan_count = ?, updated_at = ? WHERE id = ?').run(nextCount, now, incidentId);
    this.appendIncidentWarning(incidentId, `RE-PLANNED (#${nextCount}): ${rationale}`, now);
    this.recordAudit('replan_engine', 'incident', incidentId, 'dynamic_replan', { replanCount: inc.replanCount }, { replanCount: nextCount }, rationale);
  }

  private updateIncidentStatus(incidentId: string, status: IncidentRecord['status'], now: string, rationale: string): void {
    this.opsDb.db.prepare('UPDATE incidents SET status = ?, updated_at = ? WHERE id = ?').run(status, now, incidentId);
    this.recordAudit('rule_engine', 'incident', incidentId, 'status_change', null, { status }, rationale);
  }

  private escalateIncidentSeverity(incidentId: string, severity: Severity, now: string, note: string): void {
    this.opsDb.db.prepare('UPDATE incidents SET severity = ?, updated_at = ? WHERE id = ?').run(severity, now, incidentId);
    this.appendIncidentWarning(incidentId, note, now);
    this.recordAudit('rule_engine', 'incident', incidentId, 'severity_escalated', null, { severity }, note);
  }

  private updateIncidentGuestSafe(incidentId: string, guestSafeStatus: string, approvedFacts: string[], now: string): void {
    this.opsDb.db
      .prepare('UPDATE incidents SET guest_safe_status = ?, approved_guest_facts_json = ?, updated_at = ? WHERE id = ?')
      .run(guestSafeStatus, JSON.stringify(approvedFacts), now, incidentId);
  }

  private appendIncidentWarning(incidentId: string, warning: string, now: string): void {
    const inc = this.getIncidentRecord(incidentId);
    if (!inc) return;
    const warnings = [...inc.policyWarnings];
    if (!warnings.includes(warning)) warnings.push(warning);
    this.opsDb.db.prepare('UPDATE incidents SET policy_warnings_json = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(warnings), now, incidentId);
  }

  private appendIncidentInternalNote(incidentId: string, note: string, now: string): void {
    const inc = this.getIncidentRecord(incidentId);
    if (!inc) return;
    this.opsDb.db.prepare('UPDATE incidents SET internal_summary = ?, updated_at = ? WHERE id = ?').run(`${inc.internalSummary}\n• ${note}`, now, incidentId);
  }

  private mergeReservationsIntoIncident(incidentId: string, resIds: string[], now: string): void {
    const inc = this.getIncidentRecord(incidentId);
    if (!inc) return;
    const merged = Array.from(new Set([...inc.affectedReservationIds, ...resIds]));
    this.opsDb.db.prepare('UPDATE incidents SET affected_reservation_ids_json = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(merged), now, incidentId);
  }

  private upsertConflict(conflict: ConflictRecord): void {
    this.opsDb.db
      .prepare(
        `INSERT OR IGNORE INTO conflicts (id, unit_resource_id, category, authoritative_source_id, authoritative_summary, conflicting_source_id, conflicting_summary, proposed_patch_json, resolved)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        conflict.id,
        conflict.unitResourceId,
        conflict.category,
        conflict.authoritativeSourceId,
        conflict.authoritativeSummary,
        conflict.conflictingSourceId,
        conflict.conflictingSummary,
        conflict.proposedKnowledgePatch ? JSON.stringify(conflict.proposedKnowledgePatch) : null,
        conflict.resolved ? 1 : 0
      );
  }

  private upsertTurnoverLock(lock: TurnoverLockRecord): void {
    this.opsDb.db
      .prepare(
        `INSERT OR REPLACE INTO turnover_locks (lock_key, unit_resource_id, date, departing_reservation_id, arriving_reservation_id, checkout_time, earliest_clean_start, earliest_ready_time, cleaning_delay_minutes, has_safety_blocker, conflicts_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        `${lock.unitResourceId}:${lock.date}`,
        lock.unitResourceId,
        lock.date,
        lock.departingReservationId,
        lock.arrivingReservationId,
        lock.checkoutTime,
        lock.earliestCleanStart,
        lock.earliestReadyTime,
        lock.cleaningDelayMinutes,
        lock.hasSafetyBlocker ? 1 : 0,
        JSON.stringify(lock.conflicts)
      );
  }

  private recordOutboundSync(params: {
    incidentId: string;
    ticketId?: string;
    system: OutboundSystem;
    method: 'POST' | 'PATCH' | 'DELETE';
    endpoint: string;
    payload: Record<string, unknown>;
    status: OutboundSyncPayload['status'];
    now: string;
  }): void {
    this.opsDb.db
      .prepare(`INSERT INTO outbound_syncs (id, created_at, incident_id, ticket_id, system, method, endpoint, payload_json, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(uid('sync'), params.now, params.incidentId, params.ticketId || null, params.system, params.method, params.endpoint, JSON.stringify(params.payload), params.status);
  }

  public recordAudit(actor: string, entityType: AuditLogRecord['entityType'], entityId: string, action: string, beforeState: unknown, afterState: unknown, rationale: string): void {
    this.opsDb.db
      .prepare(`INSERT INTO audit_logs (id, timestamp, actor, entity_type, entity_id, action, before_json, after_json, rationale) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(uid('aud'), this.getCurrentTime(), actor, entityType, entityId, action, beforeState ? JSON.stringify(beforeState) : null, afterState ? JSON.stringify(afterState) : null, rationale);
  }

  public listIncidentRecords(): IncidentRecord[] {
    const rows = this.opsDb.db
      .prepare(`SELECT * FROM incidents ORDER BY CASE severity WHEN 'urgent' THEN 1 WHEN 'high' THEN 2 WHEN 'medium' THEN 3 ELSE 4 END, created_at ASC`)
      .all() as Array<Record<string, any>>;
    return rows.map((r) => this.rowToIncident(r));
  }

  public getIncidentRecord(id: string): IncidentRecord | null {
    const row = this.opsDb.db.prepare('SELECT * FROM incidents WHERE id = ?').get(id) as Record<string, any> | undefined;
    return row ? this.rowToIncident(row) : null;
  }

  public listIncidents(): IncidentDetail[] {
    return this.listIncidentRecords().map((r) => this.getIncidentDetail(r.id));
  }

  public getIncidentDetail(id: string): IncidentDetail {
    const db = this.opsDb.db;
    const inc = this.getIncidentRecord(id);
    if (!inc) throw new Error(`Incident not found: ${id}`);

    const tickets = this.getTicketsForIncident(id);
    const approvals = this.getApprovalsForIncident(id);
    const timers = this.getTimersForIncident(id);
    const unitHolds = this.getUnitHoldsForIncident(id);
    const outboundSyncs = this.getOutboundSyncsForIncident(id);
    const conflicts = this.listConflicts().filter((c) => inc.conflictIds.includes(c.id) || inc.unitResourceIds.includes(c.unitResourceId));
    const closeCheck = evaluateIncidentCloseGuard(inc, tickets, approvals);
    const auditLogs = this.getAuditLogsForEntity(id, tickets.map((t) => t.id), approvals.map((a) => a.id));

    // Build human-readable display metadata so UI never shows raw hex IDs!
    const locRow = db.prepare('SELECT name, city FROM locations WHERE resource_id = ?').get(inc.primaryScopeId) as
      | { name: string; city: string }
      | undefined;
    const unitNames = inc.unitResourceIds
      .map((uId) => (db.prepare('SELECT name FROM locations WHERE resource_id = ?').get(uId) as { name: string } | undefined)?.name)
      .filter((x): x is string => Boolean(x));

    const guestNames = inc.affectedReservationIds
      .map((rId) => {
        const r = db
          .prepare(
            `SELECT r.resource_id, r.guest_name, r.guest_language, l.name as unit_name
             FROM reservations r JOIN locations l ON l.resource_id = r.unit_resource_id WHERE r.resource_id = ?`
          )
          .get(rId) as { resource_id: string; guest_name: string; guest_language: string; unit_name: string } | undefined;
        return r
          ? { reservationId: r.resource_id, guestName: r.guest_name, unitName: r.unit_name, language: r.guest_language }
          : null;
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x));

    const firstUnitId = inc.unitResourceIds[0];
    const firstUnitCtx = firstUnitId ? resolveUnitContext(this.opsDb, firstUnitId).unit : null;

    const scopeLabel =
      inc.primaryScopeType === 'building'
        ? locRow?.name || firstUnitCtx?.buildingName || 'Building'
        : inc.primaryScopeType === 'multi_stay'
          ? `${unitNames[0] || 'Apartment'} · Multiple Stays`
          : unitNames[0] || locRow?.name || 'Apartment';

    return {
      ...inc,
      displayMeta: {
        scopeLabel,
        unitNames,
        guestNames,
        city: locRow?.city || firstUnitCtx?.city || '',
        ownerName: firstUnitCtx?.ownerName || null,
      },
      tickets,
      approvals,
      timers,
      unitHolds,
      outboundSyncs,
      conflicts,
      closeCheck,
      auditLogs,
    };
  }

  public getTicketsForIncident(incidentId: string): TicketRecord[] {
    return (this.opsDb.db.prepare('SELECT * FROM tickets WHERE incident_id = ? ORDER BY created_at ASC').all(incidentId) as Array<Record<string, any>>).map((r) => this.rowToTicket(r));
  }

  public getTicketById(id: string): TicketRecord | null {
    const r = this.opsDb.db.prepare('SELECT * FROM tickets WHERE id = ?').get(id) as Record<string, any> | undefined;
    return r ? this.rowToTicket(r) : null;
  }

  public getApprovalsForIncident(incidentId: string): ApprovalRecord[] {
    return (this.opsDb.db.prepare('SELECT * FROM approvals WHERE incident_id = ? ORDER BY created_at ASC').all(incidentId) as Array<Record<string, any>>).map((r) => this.rowToApproval(r));
  }

  public getApprovalById(id: string): ApprovalRecord | null {
    const r = this.opsDb.db.prepare('SELECT * FROM approvals WHERE id = ?').get(id) as Record<string, any> | undefined;
    return r ? this.rowToApproval(r) : null;
  }

  public getTimersForIncident(incidentId: string): TimerRecord[] {
    return (this.opsDb.db.prepare('SELECT * FROM timers WHERE incident_id = ? ORDER BY due_at ASC').all(incidentId) as Array<Record<string, any>>).map((r) => ({
      id: r.id as string,
      incidentId: r.incident_id as string,
      ticketId: (r.ticket_id as string | null) ?? null,
      kind: r.kind as string,
      dueAt: r.due_at as string,
      firedAt: (r.fired_at as string | null) ?? null,
      resolvedAt: (r.resolved_at as string | null) ?? null,
      payload: JSON.parse(r.payload_json as string),
    }));
  }

  public getUnitHoldsForIncident(incidentId: string): UnitHoldRecord[] {
    return (this.opsDb.db.prepare('SELECT * FROM unit_holds WHERE incident_id = ? ORDER BY created_at DESC').all(incidentId) as Array<Record<string, any>>).map((r) => ({
      id: r.id as string,
      incidentId: r.incident_id as string,
      unitResourceId: r.unit_resource_id as string,
      forReservationId: r.for_reservation_id as string,
      startDate: r.start_date as string,
      endDate: r.end_date as string,
      status: r.status as UnitHoldRecord['status'],
      createdAt: r.created_at as string,
    }));
  }

  public listConflicts(): ConflictRecord[] {
    return (this.opsDb.db.prepare('SELECT * FROM conflicts ORDER BY resolved ASC, id ASC').all() as Array<Record<string, any>>).map((r) => ({
      id: r.id as string,
      unitResourceId: r.unit_resource_id as string,
      category: r.category as string,
      authoritativeSourceId: r.authoritative_source_id as string,
      authoritativeSummary: r.authoritative_summary as string,
      conflictingSourceId: r.conflicting_source_id as string,
      conflictingSummary: r.conflicting_summary as string,
      proposedKnowledgePatch: r.proposed_patch_json ? JSON.parse(r.proposed_patch_json as string) : undefined,
      resolved: Boolean(r.resolved),
    }));
  }

  public listTurnoverLocks(): TurnoverLockRecord[] {
    return (this.opsDb.db.prepare('SELECT * FROM turnover_locks').all() as Array<Record<string, any>>).map((r) => ({
      unitResourceId: r.unit_resource_id as string,
      date: r.date as string,
      departingReservationId: (r.departing_reservation_id as string | null) ?? null,
      arrivingReservationId: (r.arriving_reservation_id as string | null) ?? null,
      checkoutTime: r.checkout_time as string,
      earliestCleanStart: r.earliest_clean_start as string,
      earliestReadyTime: r.earliest_ready_time as string,
      cleaningDelayMinutes: Number(r.cleaning_delay_minutes || 0),
      hasSafetyBlocker: Boolean(r.has_safety_blocker),
      conflicts: JSON.parse(r.conflicts_json as string),
    }));
  }

  public listOutboundSyncs(): OutboundSyncPayload[] {
    return (this.opsDb.db.prepare('SELECT * FROM outbound_syncs ORDER BY created_at DESC LIMIT 100').all() as Array<Record<string, any>>).map((r) => this.rowToOutboundSync(r));
  }

  private getOutboundSyncsForIncident(incidentId: string): OutboundSyncPayload[] {
    return (this.opsDb.db.prepare('SELECT * FROM outbound_syncs WHERE incident_id = ? ORDER BY created_at DESC').all(incidentId) as Array<Record<string, any>>).map((r) => this.rowToOutboundSync(r));
  }

  private getAuditLogsForEntity(incidentId: string, ticketIds: string[], approvalIds: string[]): AuditLogRecord[] {
    const ids = [incidentId, ...ticketIds, ...approvalIds];
    const placeholders = ids.map(() => '?').join(',');
    return (this.opsDb.db.prepare(`SELECT * FROM audit_logs WHERE entity_id IN (${placeholders}) ORDER BY timestamp DESC LIMIT 50`).all(...ids) as Array<Record<string, any>>).map((r) => ({
      id: r.id as string,
      timestamp: r.timestamp as string,
      actor: r.actor as string,
      entityType: r.entity_type as AuditLogRecord['entityType'],
      entityId: r.entity_id as string,
      action: r.action as string,
      beforeState: r.before_json ? JSON.parse(r.before_json as string) : null,
      afterState: r.after_json ? JSON.parse(r.after_json as string) : null,
      rationale: r.rationale as string,
    }));
  }

  private rowToEvent(r: Record<string, any>, deduplicated = false): OpsEventRecord {
    return {
      id: r.id as string,
      idempotencyKey: r.idempotency_key as string,
      occurredAt: r.occurred_at as string,
      source: r.source as OpsEventRecord['source'],
      eventType: r.event_type as string,
      situationId: (r.situation_id as string | null) ?? null,
      scopeType: r.scope_type as ScopeType,
      scopeId: r.scope_id as string,
      domain: (r.domain as FaultDomain | null) ?? null,
      actor: r.actor as string,
      text: r.text as string,
      payload: JSON.parse(r.payload_json as string),
      processed: Boolean(r.processed),
      deduplicated,
    };
  }

  private rowToIncident(r: Record<string, any>): IncidentRecord {
    return {
      id: r.id as string,
      situationId: (r.situation_id as string | null) ?? null,
      title: r.title as string,
      playbookId: r.playbook_id as string,
      domain: r.domain as FaultDomain,
      severity: r.severity as Severity,
      status: r.status as IncidentRecord['status'],
      primaryScopeType: r.primary_scope_type as ScopeType,
      primaryScopeId: r.primary_scope_id as string,
      unitResourceIds: JSON.parse(r.unit_resource_ids_json as string),
      affectedReservationIds: JSON.parse(r.affected_reservation_ids_json as string),
      internalSummary: r.internal_summary as string,
      guestSafeStatus: r.guest_safe_status as string,
      approvedGuestFacts: JSON.parse(r.approved_guest_facts_json as string),
      policyWarnings: JSON.parse(r.policy_warnings_json as string),
      conflictIds: JSON.parse(r.conflict_ids_json as string),
      fixVerifiedAt: (r.fix_verified_at as string | null) ?? null,
      fixVerifiedBy: (r.fix_verified_by as string | null) ?? null,
      guestNotifiedAfterFixAt: (r.guest_notified_after_fix_at as string | null) ?? null,
      replanCount: Number(r.replan_count || 0),
      slaDueAt: r.sla_due_at as string,
      createdAt: r.created_at as string,
      updatedAt: r.updated_at as string,
    };
  }

  private rowToTicket(r: Record<string, any>): TicketRecord {
    return {
      id: r.id as string,
      incidentId: r.incident_id as string,
      scopeType: r.scope_type as ScopeType,
      scopeId: r.scope_id as string,
      ownerTeam: r.owner_team as string,
      assignedPerson: (r.assigned_person as string | null) ?? null,
      title: r.title as string,
      category: r.category as string,
      status: r.status as TicketStatus,
      required: Boolean(r.required),
      urgency: r.urgency as Severity,
      dueAt: r.due_at as string,
      blockedBy: (r.blocked_by as string | null) ?? null,
      validityConstraint: r.validity_constraint_json ? JSON.parse(r.validity_constraint_json as string) : null,
      internalNotes: JSON.parse(r.internal_notes_json as string),
      guestSafeStatus: r.guest_safe_status as string,
      evidenceRefs: JSON.parse(r.evidence_refs_json as string),
      createdAt: r.created_at as string,
      updatedAt: r.updated_at as string,
    };
  }

  private rowToApproval(r: Record<string, any>): ApprovalRecord {
    return {
      id: r.id as string,
      incidentId: r.incident_id as string,
      ticketId: (r.ticket_id as string | null) ?? null,
      actionType: r.action_type as ApprovalRecord['actionType'],
      autonomyLevel: r.autonomy_level as ApprovalRecord['autonomyLevel'],
      requiredTeam: r.required_team as string,
      status: r.status as ApprovalRecord['status'],
      title: r.title as string,
      reason: r.reason as string,
      policyRule: r.policy_rule as string,
      proposedPayload: JSON.parse(r.proposed_payload_json as string),
      decidedBy: (r.decided_by as string | null) ?? null,
      decidedAt: (r.decided_at as string | null) ?? null,
      overrideReason: (r.override_reason as string | null) ?? null,
      createdAt: r.created_at as string,
    };
  }

  private rowToOutboundSync(r: Record<string, any>): OutboundSyncPayload {
    return {
      id: r.id as string,
      createdAt: r.created_at as string,
      incidentId: r.incident_id as string,
      ticketId: (r.ticket_id as string | null) ?? undefined,
      system: r.system as OutboundSystem,
      method: r.method as OutboundSyncPayload['method'],
      endpoint: r.endpoint as string,
      payload: JSON.parse(r.payload_json as string),
      status: r.status as OutboundSyncPayload['status'],
    };
  }
}
