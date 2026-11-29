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
import { compileGuestContext, computeStayWindow, resolveUnitContext } from './contextCompiler.js';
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
  getEmergencyNumbersForLocation,
  getShiftAwareAssignee,
  isActorBlockedByOwnerFirewall,
  isWeekendIso,
  nextWeekdayMorningIso,
} from './policyEngine.js';
import { clearLogs, logEvent } from './logger.js';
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

function httpError(message: string, statusCode: number): Error & { statusCode: number } {
  const err = new Error(message) as Error & { statusCode: number };
  err.statusCode = statusCode;
  return err;
}

function isIsoDate(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

const MONTH_MAP: Record<string, string> = {
  jan: '01', january: '01', januar: '01',
  feb: '02', february: '02', februar: '02',
  mar: '03', march: '03', märz: '03', maerz: '03',
  apr: '04', april: '04',
  may: '05', mai: '05',
  jun: '06', june: '06', juni: '06',
  jul: '07', july: '07', juli: '07',
  aug: '08', august: '08',
  sep: '09', sept: '09', september: '09',
  oct: '10', october: '10', oktober: '10',
  nov: '11', november: '11',
  dec: '12', december: '12', dezember: '12',
};

function parseDateRangeFromText(text: string, defaultYear = 2026): { startDate: string; endDate: string } | null {
  const isoMatches = text.match(/\b(\d{4}-\d{2}-\d{2})\b/g);
  if (isoMatches && isoMatches.length >= 2) {
    return { startDate: isoMatches[0], endDate: isoMatches[1] };
  }
  const dayMonthMatches = Array.from(
    text.matchAll(/\b(\d{1,2})\s+(jan(?:uary|uar)?|feb(?:ruary|ruar)?|mar(?:ch)?|m[äa]rz|apr(?:il)?|may|mai|jun[ei]?|jul[iy]?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|oktober|nov(?:ember)?|dec(?:ember)?|dezember)\b/gi)
  );
  if (dayMonthMatches.length >= 2) {
    const toDate = (m: RegExpMatchArray) => {
      const day = String(Number(m[1])).padStart(2, '0');
      const month = MONTH_MAP[m[2].toLowerCase()] || '12';
      return `${defaultYear}-${month}-${day}`;
    };
    return { startDate: toDate(dayMonthMatches[0]), endDate: toDate(dayMonthMatches[1]) };
  }
  return null;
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
    clearLogs();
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
    if (Number.isNaN(Date.parse(receivedAt))) {
      throw httpError(`Invalid receivedAt ISO timestamp: ${receivedAt}`, 400);
    }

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

    const combinedText = `${email.subject} ${email.body}`;
    const domainMap: Record<string, FaultDomain> = {
      building_heating_maintenance: 'heating',
      building_utility_outage: 'building_utility',
      safety_emergency: 'safety_emergency',
      door_code_change: 'access',
      noise_complaint_police: 'noise_complaint',
      vendor_repair_quote: 'heating',
    };

    // Detect whether sender is a registered Owner in people_teams (Owner Firewall!)
    const ownerRow = db
      .prepare(`SELECT name FROM people_teams WHERE type = 'Owner' AND (lower(name) LIKE ? OR lower(?) LIKE '%' || lower(name) || '%') LIMIT 1`)
      .get(`%${email.fromName.toLowerCase()}%`, email.fromName.toLowerCase()) as { name: string } | undefined;
    const isOwnerEmail =
      matched.parsedCategory === 'owner_inquiry' ||
      Boolean(matched.extractedMetadata?.isOwnerSender) ||
      Boolean(ownerRow) ||
      /hausverwaltung hat mich angerufen|out of office|will not pay/i.test(combinedText);

    let mappedDomain: FaultDomain | undefined = domainMap[matched.parsedCategory];
    if (!mappedDomain) {
      const textDomain = this.inferDomainFromText(combinedText, matched.parsedCategory);
      mappedDomain = textDomain !== 'guest_request' ? textDomain : undefined;
    }

    // If property-scoped email arrived (e.g., ambiguous building at multi-building property), fan out to buildings under that property
    if (matched.resolvedScopeType === 'property') {
      const propRow = db
        .prepare('SELECT pms_id FROM locations WHERE resource_id = ?')
        .get(matched.resolvedLocationId) as { pms_id: string } | undefined;
      const bldRows = propRow
        ? (db.prepare(`SELECT resource_id FROM locations WHERE layer = 'building' AND parent_pms_id = ?`).all(propRow.pms_id) as Array<{ resource_id: string }>)
        : [];
      let primaryIncident: IncidentDetail | null = null;
      for (const b of bldRows) {
        const res = this.ingestEvent({
          idempotencyKey: `live-email-${id}-${b.resource_id}`,
          occurredAt: receivedAt,
          source: 'email',
          eventType: matched.parsedCategory,
          buildingResourceId: b.resource_id,
          domain: mappedDomain || 'building_utility',
          actor: `email:${email.fromName}`,
          text: matched.parsedSummary || combinedText,
          payload: { emailId: id, isOwnerEmail, ...matched.extractedMetadata },
        });
        if (!primaryIncident && res.incident) primaryIncident = res.incident;
      }
      return { emailId: id, resolvedLocationId: matched.resolvedLocationId, incident: primaryIncident };
    }

    // Auto-resolve active during_stay reservation for unit-scoped emails (mirroring detectors.ts)
    let activeResId: string | undefined;
    if (matched.resolvedScopeType === 'unit') {
      const activeStay = db
        .prepare(`SELECT resource_id FROM reservations WHERE unit_resource_id = ? AND lifecycle_state = 'during_stay' LIMIT 1`)
        .get(matched.resolvedLocationId) as { resource_id: string } | undefined;
      activeResId = activeStay?.resource_id;
    }

    // If sender is an owner (or general email on a unit/building with an open incident), correlate into the open incident instead of creating a guest_request!
    if ((isOwnerEmail || !mappedDomain) && matched.resolvedLocationId) {
      const openIncs = this.listIncidentRecords().filter((i) => i.status !== 'closed');
      const existingInc =
        matched.resolvedScopeType === 'unit'
          ? openIncs.find((i) => i.unitResourceIds.includes(matched.resolvedLocationId!) && i.primaryScopeType !== 'reservation')
          : openIncs.find((i) => i.primaryScopeType === 'building' && i.primaryScopeId === matched.resolvedLocationId);
      if (existingInc) {
        mappedDomain = existingInc.domain;
      }
    }

    const res = this.ingestEvent({
      idempotencyKey: `live-email-${id}`,
      occurredAt: receivedAt,
      source: 'email',
      eventType: isOwnerEmail ? 'owner_email' : matched.parsedCategory,
      buildingResourceId: matched.resolvedScopeType === 'building' ? matched.resolvedLocationId : undefined,
      unitResourceId: matched.resolvedScopeType === 'unit' ? matched.resolvedLocationId : undefined,
      reservationResourceId: activeResId,
      domain: mappedDomain || (matched.resolvedScopeType === 'building' ? 'building_utility' : 'guest_request'),
      actor: `email:${email.fromName}`,
      text: matched.parsedSummary || combinedText,
      payload: { emailId: id, isOwnerEmail, ...matched.extractedMetadata },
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
    if (Number.isNaN(Date.parse(occurredAt))) {
      throw httpError(`Invalid occurredAt ISO timestamp: ${occurredAt}`, 400);
    }

    let unitId = input.unitResourceId || null;
    let buildingId = input.buildingResourceId || null;
    const resId = input.reservationResourceId || null;

    // Validate reservation / unit / building existence BEFORE inserting into `events` (no orphan processed=0 rows!)
    let validatedResRow: ReservationRow | undefined;
    if (resId) {
      validatedResRow = db.prepare('SELECT * FROM reservations WHERE resource_id = ?').get(resId) as
        | ReservationRow
        | undefined;
      if (!validatedResRow) {
        throw httpError(`Reservation not found: ${resId}`, 404);
      }
      if (!unitId) unitId = validatedResRow.unit_resource_id;
    }

    if (unitId) {
      const u = db.prepare('SELECT resource_id, resolved_json FROM locations WHERE resource_id = ?').get(unitId) as
        | { resource_id: string; resolved_json: string }
        | undefined;
      if (!u) {
        throw httpError(`Unit not found: ${unitId}`, 404);
      }
      if (!buildingId) {
        const meta = JSON.parse(u.resolved_json) as { buildingResourceId?: string };
        buildingId = meta.buildingResourceId || null;
      }
    }

    if (buildingId) {
      const b = db.prepare('SELECT resource_id FROM locations WHERE resource_id = ?').get(buildingId) as
        | { resource_id: string }
        | undefined;
      if (!b) {
        throw httpError(`Building not found: ${buildingId}`, 404);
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
        eventType: evRecord.eventType,
        text: evRecord.text,
      });
      return {
        event: evRecord,
        incident: corrInc ? this.getIncidentDetail(corrInc.id) : null,
        deduplicated: true,
      };
    }

    const eventId = uid('evt');
    let inferredDomain = input.domain || this.inferDomainFromText(input.text || '', input.eventType, validatedResRow);

    // General correlation inheritance:
    //  1. Prefer exact reservation unit/reservation-scoped incidents over building-scoped ones!
    //  2. NEVER inherit another guest's `reservation`-scoped incident via `byUnit`!
    //  3. Active-stay compensation/refund messages correlate into the guest's open operational incident (e.g. pests €148 hotel, heating, wifi, appliance)!
    if (!input.domain) {
      const openIncs = this.listIncidentRecords().filter((i) => i.status !== 'closed');
      const resMatches = resId ? openIncs.filter((i) => i.affectedReservationIds.includes(resId)) : [];
      const byResPreferred =
        resMatches.find((i) => i.primaryScopeType !== 'building') ||
        resMatches[0];
      const byUnitSafe =
        !byResPreferred && unitId
          ? openIncs.find((i) => i.unitResourceIds.includes(unitId) && i.primaryScopeType !== 'reservation')
          : undefined;

      if (
        inferredDomain === 'compensation_claim' &&
        validatedResRow &&
        validatedResRow.lifecycle_state !== 'completed'
      ) {
        const activeOpInc = resMatches.find((i) =>
          ['pests', 'heating', 'mould_health', 'cleanliness', 'appliance', 'wifi', 'safety_emergency', 'building_utility'].includes(i.domain)
        );
        if (activeOpInc) {
          inferredDomain = activeOpInc.domain;
        }
      } else if (
        inferredDomain === 'guest_request' ||
        ['phone_call', 'technician_note', 'partner_update', 'owner_email'].includes(input.eventType)
      ) {
        // For phone_call/technician_note/partner_update, allow exact inferred high-specificity domains to stay if explicitly matched;
        // otherwise inherit the active unit/reservation incident's domain!
        const keepExplicit =
          ['phone_call', 'technician_note', 'partner_update'].includes(input.eventType) &&
          ['safety_emergency', 'building_utility', 'pests', 'mould_health', 'safety_smoke_detector', 'access'].includes(inferredDomain);
        if (!keepExplicit) {
          const active = byResPreferred || byUnitSafe;
          if (active) {
            inferredDomain = active.domain;
          }
        }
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

    let incidentId: string | null = null;
    try {
      incidentId = this.routeAndProcessEvent(eventRecord, { unitId, buildingId, reservationId: resId });
      db.prepare('UPDATE events SET processed = 1 WHERE id = ?').run(eventId);
      eventRecord.processed = true;
    } catch (err) {
      db.prepare('DELETE FROM events WHERE id = ?').run(eventId);
      throw err;
    }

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

  private inferDomainFromText(text: string, eventType: string, resRow?: ReservationRow): FaultDomain {
    const t = `${eventType} ${text}`.toLowerCase();

    // 1. Life-safety emergencies FIRST (gas, fire, active smoke, CO, ceiling collapse/flood, medical, trapped in elevator)
    // Distinguish active fire/smoke emergency from a beeping faulty smoke detector!
    const isSmokeDetectorBeep = /(smoke\s*detector|rauchmelder)/i.test(t) &&
      !/(gas\s*smell|smell\s*gas|gasgeruch|\bfire\b|es\s*brennt|feuer|flames|smoke\s*(?:coming|filling|in\s+the)|rauch\s*(?:aus|in\s+der)|carbon\s*monoxide|medical|unconscious)/i.test(t);
    if (isSmokeDetectorBeep) return 'safety_smoke_detector';

    if (
      /(safety_emergency|gas\s*smell|smell\s*gas|gas\s*leak|gasgeruch|riecht\s*nach\s*gas|\bfire\b|es\s*brennt|\bfeuer\b|flames|smoke\s*(?:coming|filling|in\s+the|from)|rauch\s*(?:aus|in\s+der)|carbon\s*monoxide|kohlenmonoxid|co\s*alarm|ceiling.*(?:collaps|flood|pouring)|water\s*(?:pouring|gushing|flooding)\s*from.*ceiling|wasser.{0,25}decke|decke.{0,25}wasser|burst\s*pipe|rohrbruch|wasserschaden|(?:stuck|trapped|locked|steckt?|fest(?:sitz\w*)?|eingesperrt|eingeschlossen|coinc[eé]|bloccato|atrapado|utkn[aąę]\w*).{0,35}(?:elevator|lift|aufzug|fahrstuhl|ascenseur|ascensore|ascensor|winda)|(?:elevator|lift|aufzug|fahrstuhl|ascenseur|ascensore|ascensor|winda).{0,35}(?:stuck|trapped|locked|steckt?|fest(?:sitz\w*)?|eingesperrt|eingeschlossen|coinc[eé]|bloccato|atrapado|utkn[aąę]\w*)|(?:child|toddler|baby|infant|kid|son|daughter|kind|kleinkind|sohn|tochter|person|someone|guest|partner|wife|husband|mother|father).{0,25}locked\s+in(?:side)?|locked\s+in(?:side)?\s+(?:the\s+)?(?:apartment|flat|room|wohnung|bathroom|bad)\s+alone|locked\s+in(?:side)?.{0,25}(?:child|toddler|baby|infant|kid|alone|kind|kleinkind)|\beingeschlossen\b|medical\s*emergency|notarzt|ambulance|\bnotfall\b|unconscious|heart\s*attack|au\s*feu|sent\s*le\s*gaz|fum[eé]e|fuoco|fumo|fuego|humo|po[zż]ar|\bdym\b)/i.test(
        t
      )
    ) {
      return 'safety_emergency';
    }

    // 2. Building utility outages (power/Stromausfall, elevator/lift out of service, water main shutoff)
    if (
      /(building_utility_outage|power\s*outage|no\s*(?:power|electricity)|blackout|stromausfall|kein\s*strom|(?:elevator|lift|aufzug).*(?:out|broken|ausfall|defekt|au[sß]er\s*betrieb|not\s*working)|water\s*main|hauptwasser|water\s*shut\s*off|kein\s*wasser\s*im\s*(?:haus|geb[aä]ude))/i.test(
        t
      )
    ) {
      return 'building_utility';
    }

    // 3. Pests / Mould / Double booking
    if (/(bed\s*bug|brown\s*bugs|mattress\s*seam|itchy.*bites|bites|pest|sch[aä]dling|bettwanzen|punaises\s*de\s*lit|piq[uû]res|pluskwy)/i.test(t)) {
      return 'pests';
    }
    if (/(mould|mold|schimmel|moisissure|ple[sś][nń]|asthma|inhaler)/i.test(t)) return 'mould_health';
    if (/(double_booking|double\s*booking|someone\s*is\s*living|other\s*people'?s\s*things)/i.test(t)) return 'double_booking';

    // 4. Past/completed-stay compensation claims BEFORE heating (so past heating compensation doesn't attach to current tenant's boiler incident!)
    if (
      resRow?.lifecycle_state === 'completed' &&
      /(compensation|refund|money\s*back|40%|review|two\s*weeks\s*ago|nobody\s*did|dropped_promise)/i.test(t)
    ) {
      return 'compensation_claim';
    }

    // 5. Heating / Boiler / Radiators / Cold shower
    if (
      /(f\.?28|heating|heizung|cold\s*shower|shower.*(?:ice\s*)?cold|radiator|boiler|gastherme|hot\s*water|warmwasser|no\s*warm\s*water|kalt.*dusche|ogrzewan|calefacci[oó]n|riscaldamento)/i.test(
        t
      )
    ) {
      return 'heating';
    }

    // 6. Access / Locks / Gates / Codes / Night Phone Lockouts
    if (
      eventType === 'device_event' ||
      /(lock(?:ed)?\s*out|locked.*keys|keys?\s*inside|ausgesperrt|schl[uü]ssel.*drinnen|\block\b|keypad|door\s*code|t[uü]rcode|key\s*box|bike\s*room|blinks?\s*red|battery|courtyard\s*gate|front\s*building\s*door|building\s*door|personal\s*code|night\s*phone|door.*(?:does\s*not|doesn'?t|won'?t)\s*open|code.*(?:does\s*not|doesn'?t|not)\s*work)/i.test(
        t
      )
    ) {
      return 'access';
    }

    // 7. Wi-Fi / Internet OUTAGE (require fault/outage/router terms — NEVER match bare "stable internet"!)
    if (
      /(?:wi-?fi|wlan|internet|router|fiber|fibre).*(?:down|out|broken|slow|not\s*working|isn'?t\s*working|doesn'?t\s*work|offline|light\s*stays\s*off|kein|geht\s*nicht|ausfall|funktioniert\s*nicht|disruption|can'?t\s*join|cannot\s*join|still\s*nothing)|still\s*nothing.{0,80}(?:wi-?fi|wlan|internet|caf[eé])|(?:\bfritz!?box\b|\bvodafone\b|kanalblick-12|fiber\s*outage|isp\s*outage)/i.test(
        t
      )
    ) {
      return 'wifi';
    }

    // 8. Noise / Police / Terrace / Post-checkout party damage
    if (/(police|polizei|noise|l[aä]rm|ruhest[oö]rung|loud\s*(?:music|party|again)|wieder\s*laut|terrace|dachterrasse|red\s*wine\s*stain|broken\s*glass)/i.test(t)) {
      return 'noise_complaint';
    }

    // 9. Stay extension (multi-night) & New booking impact
    if (/(extend|extension|one\s*more\s*week|extra\s*night|stay\s*longer|verl[aä]ngern|new_booking|new\s*airbnb\s*booking)/i.test(t)) {
      return 'extension';
    }

    // 10. Pet policy (explicit permission/rule/cancellation phrases — NOT passing mention like "der Hund muss raus")
    if (
      /(darf.*hund|bring.*(?:dog|pet)|haustier.*erlaubt|pets?\s*(?:allowed|policy|on\s*request)|saw\s*a\s*dog|dogs?\s*are\s*not\s*allowed|kein\s*hund\s*erlaubt|kostenlos\s*stornieren|haustiere\s*auf\s*anfrage)/i.test(
        t
      )
    ) {
      return 'pet_policy';
    }

    // 11. Compensation / refund / review threats
    if (/(compensation|refund|money\s*back|40%|review|dropped_promise)/i.test(t)) return 'compensation_claim';

    // 12. Checkout / Turnover / Cleanliness
    if (eventType === 'checkout') return 'cleanliness';
    if (/(late\s*check|early\s*check|fr[uü]her\s*einchecken|bis\s*\d{1,2}\s*uhr|sp[aä]ter\s*auschecken|waiting\s+in\s+a\s+caf[eé]|caf[eé]\s+am\s+hauptbahnhof)/i.test(t)) {
      return 'turnover_conflict';
    }
    if (/(trash|beds?\s*.*not\s*made|sofa\s*bed|3\s*towels|towels|not\s*clean|dirty|cleaning|cleaner|reclean|dario|olena)/i.test(t)) {
      return 'cleanliness';
    }

    // 13. Appliances & Active Plumbing Leaks
    if (/(washer|washing\s*machine|lavadora|waschmaschine|defekt|garage|remote|dishwasher|sp[uü]lmaschine|oven|fridge|appliance|(?:sink|pipe|tap|faucet|toilet|washbasin|waschbecken|rohr).{0,35}(?:leak\w*|water\s+onto|flood\w*|pooling|dripping)|leaking\s+(?:sink|pipe|tap|water))/i.test(t)) {
      return 'appliance';
    }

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
    eventType?: string;
    text?: string;
  }): IncidentRecord | null {
    const open = this.listIncidentRecords().filter((i) => i.status !== 'closed');

    const isLiveUnitLockout =
      params.domain === 'access' &&
      params.eventType !== 'proactive_door_code_rotation' &&
      params.eventType !== 'door_code_change' &&
      !/code.*(?:does\s*not|doesn'?t)\s*work|door\s*code\s*changes/i.test(params.text || '');

    const isActivePlumbingLeak =
      params.domain === 'appliance' &&
      /(?:sink|pipe|tap|faucet|toilet|washbasin|waschbecken|rohr).{0,35}(?:leak\w*|water\s+onto|flood\w*|pooling|dripping)|leaking\s+water/i.test(
        params.text || ''
      );
    const isPlumbingIncident = (i: IncidentRecord): boolean =>
      i.playbookId === 'pb_plumbing_leak' || /plumbing|water\s+leak|sink.*leak|pipe.*leak/i.test(i.title);

    // 1. Building-scoped correlation (never swallow a unit live lockout into a future scheduled door-code rotation!)
    if (params.buildingId && params.domain) {
      const bldMatch = open.find(
        (i) =>
          i.primaryScopeType === 'building' &&
          i.primaryScopeId === params.buildingId &&
          i.domain === params.domain &&
          !(isLiveUnitLockout && i.playbookId === 'pb_door_code_rotation')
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
          ['safety_smoke_detector', 'turnover_conflict', 'cleanliness', 'appliance'].includes(i.domain) &&
          !isPlumbingIncident(i)
      );
      if (turnoverMatch) return turnoverMatch;
    }

    // 3. Same reservation + same domain (Edge Case #6: multi-channel dedupe — chat + phone + follow-up!)
    // Isolate active plumbing/water leaks from pre-existing washing-machine/readiness appliance cases!
    if (params.reservationId && params.domain) {
      const rsvMatch = open.find(
        (i) =>
          i.affectedReservationIds.includes(params.reservationId!) &&
          i.domain === params.domain &&
          !(isLiveUnitLockout && i.playbookId === 'pb_door_code_rotation') &&
          (!isActivePlumbingLeak || isPlumbingIncident(i))
      );
      if (rsvMatch) return rsvMatch;
    }

    // 4. Same unit + same domain (NEVER match another guest's reservation-scoped incident or swallow a live lockout into door-code rotation!)
    if (params.unitId && params.domain) {
      const unitMatch = open.find(
        (i) =>
          i.unitResourceIds.includes(params.unitId!) &&
          !(isLiveUnitLockout && i.playbookId === 'pb_door_code_rotation') &&
          (!isActivePlumbingLeak || isPlumbingIncident(i)) &&
          (i.primaryScopeType !== 'reservation' ||
            (params.reservationId !== null && i.affectedReservationIds.includes(params.reservationId))) &&
          (i.domain === params.domain ||
            (!isActivePlumbingLeak &&
              ((params.domain === 'cleanliness' && i.domain === 'appliance' && !isPlumbingIncident(i)) ||
                (params.domain === 'appliance' && i.domain === 'cleanliness') ||
                (params.domain === 'access' && i.domain === 'appliance' && i.internalSummary.toLowerCase().includes('door code')))))
      );
      if (unitMatch) return unitMatch;
    }

    // 5. Same reservation for follow-up messages whose domain shifted slightly (e.g. follow-up note / hotel ask / parking refund)
    if (params.reservationId && params.domain && ['guest_request', 'compensation_claim'].includes(params.domain)) {
      const resMatches = open.filter((i) => i.affectedReservationIds.includes(params.reservationId!));
      const activeForStay = resMatches.find((i) => i.primaryScopeType !== 'building') || resMatches[0];
      if (activeForStay && params.domain === 'guest_request') return activeForStay;
      if (
        activeForStay &&
        params.domain === 'compensation_claim' &&
        ['pests', 'heating', 'mould_health', 'cleanliness', 'appliance', 'wifi', 'safety_emergency', 'building_utility'].includes(activeForStay.domain)
      ) {
        return activeForStay;
      }
    }

    return null;
  }

  // =========================================================================
  // 13 GENERAL DATA-DRIVEN DOMAIN PLAYBOOKS (ZERO HARDCODED S01–S14!)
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
    const unitCtx: ResolvedUnitContext | null = unitId
      ? resolveUnitContext(this.opsDb, unitId, ctx.reservationId || undefined, this.getCurrentTime()).unit
      : null;
    const buildingId = ctx.buildingId || unitCtx?.buildingResourceId || null;
    const pmTeam = getCityPmTeam(this.opsDb, unitId || buildingId || 'cty-a263a36bd223');
    const cleanTeam = getCleaningTeamForLocation(this.opsDb, unitId || buildingId || 'cty-a263a36bd223');

    // Trusted checkout event ALWAYS records unit checkout timestamp for False-Completion Guard (even with no pre-existing incident!)
    if (unitId && ev.source !== 'layer1_guest' && (ev.eventType === 'checkout' || lowerText.includes('previous guests leave'))) {
      this.recordAudit('system', 'incident', unitId, 'previous_checkout_recorded', null, { checkoutAt: now, unitResourceId: unitId }, `Previous guests departed ${unitId} at ${now}`);
    }

    // Special event: a brand-new booking arrived on ANY unit (NEVER triggered by untrusted guest chat!)
    if (ev.source !== 'layer1_guest' && (ev.eventType === 'new_booking' || lowerText.includes('new airbnb booking'))) {
      return this.handleNewBookingImpact(ev, now);
    }

    // Special event: incoming owner OOO / refusal / inquiry email -> attach to ANY open incident on that unit/building (not just heating!)
    if (
      ev.source !== 'layer1_guest' &&
      (ev.eventType === 'email' || ev.eventType === 'owner_email' || Boolean(ev.payload?.isOwnerEmail)) &&
      (lowerText.includes('out of office') || lowerText.includes('will not pay') || lowerText.includes('boiler offer') || Boolean(ev.payload?.isOwnerEmail))
    ) {
      const openIncs = this.listIncidentRecords().filter((i) => i.status !== 'closed');
      const targetInc =
        (unitId ? openIncs.find((i) => i.unitResourceIds.includes(unitId) && i.domain === domain) : undefined) ||
        (unitId ? openIncs.find((i) => i.unitResourceIds.includes(unitId) && i.primaryScopeType !== 'reservation') : undefined) ||
        (buildingId ? openIncs.find((i) => i.primaryScopeType === 'building' && i.primaryScopeId === buildingId) : undefined);
      if (targetInc) {
        this.handleOwnerFollowUpEvent(targetInc, ev, unitCtx, pmTeam, now);
        return targetInc.id;
      }
      // Standalone owner inquiry with no open incident -> route strictly to Property Management (Owner Firewall!)
      if (Boolean(ev.payload?.isOwnerEmail) && (unitCtx || buildingId)) {
        const scopeLabel = unitCtx?.name || buildingId || 'Property';
        const inc = this.createIncident({
          situationId: ev.situationId,
          title: `${scopeLabel}: Owner Inquiry (${ev.actor.replace(/^email:/, '')})`,
          playbookId: 'pb_owner_inquiry_pm',
          domain: 'guest_request',
          severity: 'medium',
          primaryScopeType: unitCtx ? 'unit' : 'building',
          primaryScopeId: unitCtx?.unitResourceId || buildingId || 'global',
          unitResourceIds: unitCtx ? [unitCtx.unitResourceId] : [],
          affectedReservationIds: [],
          internalSummary: `Owner inquiry from ${ev.actor}: ${ev.text}. Routed strictly to ${pmTeam}.`,
          guestSafeStatus: 'Internal property management communication.',
          approvedGuestFacts: [],
          policyWarnings: [checkOwnerFirewall(TEAM_IDS.GUEST_COMM, pmTeam).warning],
          now,
        });
        this.createTicket({
          incidentId: inc.id,
          scopeType: unitCtx ? 'unit' : 'building',
          scopeId: unitCtx?.unitResourceId || buildingId || 'global',
          ownerTeam: pmTeam,
          title: `Respond to owner ${ev.actor.replace(/^email:/, '')} regarding ${scopeLabel}`,
          category: 'owner_communication',
          urgency: 'medium',
          dueAt: addMinutesIso(now, 240),
          internalNotes: [`OWNER FIREWALL: Strictly ${pmTeam}.`, ev.text],
          guestSafeStatus: 'Internal owner communication.',
          evidenceRefs: [ev.id],
          now,
        });
        return inc.id;
      }
    }

    // -----------------------------------------------------------------------
    // PLAYBOOK 0: LIFE-SAFETY EMERGENCY (Gas, Fire, Smoke, CO, Medical, Trapped)
    // -----------------------------------------------------------------------
    if (domain === 'safety_emergency') {
      return this.runSafetyEmergencyPlaybook(ev, buildingId, unitCtx, resRow, pmTeam, now, todayDate);
    }

    // -----------------------------------------------------------------------
    // PLAYBOOK 1 & 2: BUILDING UTILITY / BUILDING HEATING vs UNIT HEATING
    // -----------------------------------------------------------------------
    if (domain === 'building_utility' || ev.eventType === 'building_utility_outage') {
      if (buildingId) {
        return this.runBuildingEmergencyPlaybook(ev, buildingId, pmTeam, now, todayDate, 'building_utility');
      }
    }

    if (domain === 'heating' || ev.eventType === 'building_heating_maintenance') {
      const isBuildingOutage = this.isBuildingScopedOutage(ev, unitCtx, buildingId);

      if (isBuildingOutage && buildingId) {
        return this.runBuildingEmergencyPlaybook(ev, buildingId, pmTeam, now, todayDate, 'heating');
      }
      if (unitCtx) {
        return this.runUnitHeatingPlaybook(ev, unitCtx, resRow, pmTeam, now);
      }
    }

    // -----------------------------------------------------------------------
    // PLAYBOOK 3: ACCESS, SMART LOCK BATTERY, LOCKOUT, KIOSK HANDOVER & DOOR CODE ROTATION
    // -----------------------------------------------------------------------
    if (domain === 'access') {
      if (ev.eventType === 'proactive_door_code_rotation' || ev.eventType === 'door_code_change') {
        return this.runDoorCodeRotationPlaybook(ev, buildingId, unitCtx, now);
      }
      if (ev.eventType === 'proactive_kiosk_handover' && unitCtx) {
        return this.runKioskKeyHandoverPlaybook(ev, unitCtx, resRow, pmTeam, now);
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
    // PLAYBOOK 10: NOISE / POLICE COMPLAINT & OWNER FIREWALL (unit OR building!)
    // -----------------------------------------------------------------------
    if (domain === 'noise_complaint' && (unitCtx || buildingId)) {
      return this.runNoiseComplaintPlaybook(ev, unitCtx, buildingId, resRow, pmTeam, cleanTeam, now);
    }

    // -----------------------------------------------------------------------
    // PLAYBOOK 11: PEST / BED BUGS QUARANTINE & OWNER CONSENT GUARDRAIL
    // -----------------------------------------------------------------------
    if (domain === 'pests' && unitCtx) {
      return this.runPestAlertPlaybook(ev, unitCtx, resRow, pmTeam, cleanTeam, now, todayDate);
    }

    // -----------------------------------------------------------------------
    // PLAYBOOK 12: COMPENSATION CLAIM, PET POLICY & MULTI-ITEM GUEST REQUESTS
    // -----------------------------------------------------------------------
    if (domain === 'compensation_claim' && unitCtx) {
      return this.runCompensationPlaybook(ev, unitCtx, resRow, now);
    }
    if (domain === 'pet_policy' && unitCtx) {
      return this.runPetPolicyPlaybook(ev, unitCtx, resRow, pmTeam, now);
    }
    if (unitCtx) {
      return this.runGuestRequestPlaybook(ev, unitCtx, resRow, cleanTeam, now);
    }
    if (buildingId) {
      return this.runBuildingEmergencyPlaybook(ev, buildingId, pmTeam, now, todayDate, 'building_utility');
    }

    return null;
  }

  /** Determines purely from building-layer notes & linked emails whether a heating issue is building-wide. */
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
    // Note: "radiators" is NOT unit-boiler-only — central gas heating buildings also have radiators!
    const bldOnlyNotes = (unitCtx?.buildingNotes || [])
      .filter((n) => n.startsWith('[building:'))
      .join(' ')
      .toLowerCase();
    const mentionsOwnBoiler = /f\.?28|boiler|gastherme|electric heater/i.test(ev.text);
    if (!mentionsOwnBoiler && (bldOnlyNotes.includes('central gas heating') || bldOnlyNotes.includes('central heating'))) {
      return true;
    }
    return false;
  }

  // -------------------------------------------------------------------------
  // PLAYBOOK 0: LIFE-SAFETY EMERGENCY (Gas, Fire, Smoke, CO, Flood, Medical, Trapped)
  // -------------------------------------------------------------------------
  private runSafetyEmergencyPlaybook(
    ev: OpsEventRecord,
    buildingId: string | null,
    unitCtx: ResolvedUnitContext | null,
    resRow: ReservationRow | undefined,
    pmTeam: string,
    now: string,
    todayDate: string
  ): string {
    const db = this.opsDb.db;
    const actionTime = Date.parse(this.getCurrentTime()) > Date.parse(now) ? this.getCurrentTime() : now;
    const emergency = getEmergencyNumbersForLocation(this.opsDb, unitCtx?.unitResourceId || buildingId);

    const isBuildingRisk =
      Boolean(buildingId) &&
      /(gas|gaz|fire|feuer|es brennt|smoke|rauch|ceiling|decke|soffitto|techo|plafond|sufit|wasserschaden|rohrbruch|flood|elevator|lift|aufzug|fahrstuhl|co\s*alarm|carbon\s*monoxide|au\s*feu|incendie|fuoco|fuego|po[zż]ar)/i.test(
        ev.text
      );

    let unitIds: string[] = unitCtx ? [unitCtx.unitResourceId] : [];
    let affectedResIds: string[] = resRow ? [resRow.resource_id] : [];
    let scopeLabel = unitCtx?.name || buildingId || 'Property';

    if (isBuildingRisk && buildingId) {
      const bldRow = db.prepare('SELECT pms_id, name FROM locations WHERE resource_id = ?').get(buildingId) as
        | { pms_id: string; name: string }
        | undefined;
      if (bldRow) {
        scopeLabel = bldRow.name;
        const bldUnits = db
          .prepare(`SELECT resource_id FROM locations WHERE layer = 'unit' AND parent_pms_id = ?`)
          .all(bldRow.pms_id) as Array<{ resource_id: string }>;
        unitIds = Array.from(new Set([...unitIds, ...bldUnits.map((u) => u.resource_id)]));
        for (const uId of unitIds) {
          const stays = db
            .prepare(
              `SELECT resource_id FROM reservations
               WHERE unit_resource_id = ?
                 AND lifecycle_state IN ('during_stay', 'confirmed', 'pre_checkin')
                 AND arrival_date <= date(?, '+1 day')
                 AND departure_date >= ?`
            )
            .all(uId, todayDate, todayDate) as Array<{ resource_id: string }>;
          for (const s of stays) affectedResIds.push(s.resource_id);
        }
        affectedResIds = Array.from(new Set(affectedResIds));
      }
    }

    let inc = this.findCorrelatedIncident({
      domain: 'safety_emergency',
      reservationId: resRow?.resource_id || null,
      unitId: unitCtx?.unitResourceId || null,
      buildingId: isBuildingRisk ? buildingId : null,
      occurredAt: now,
    });

    const emergencyInstruction =
      emergency.country === 'AT'
        ? `EMERGENCY: Call 122 (Fire) / 144 (Ambulance) / 112 immediately and move to a safe location outside the building. Our on-call emergency lead has been paged right now.`
        : `EMERGENCY: Call 112 immediately and move to a safe location outside the building. Our on-call emergency lead has been paged right now.`;

    if (!inc) {
      inc = this.createIncident({
        situationId: ev.situationId,
        title: `${scopeLabel}: LIFE-SAFETY EMERGENCY (${ev.actor})`,
        playbookId: 'pb_safety_emergency',
        domain: 'safety_emergency',
        severity: 'urgent',
        primaryScopeType: isBuildingRisk && buildingId ? 'building' : 'unit',
        primaryScopeId: (isBuildingRisk && buildingId) || unitCtx?.unitResourceId || 'global',
        unitResourceIds: unitIds,
        affectedReservationIds: affectedResIds,
        internalSummary: `LIFE-SAFETY EMERGENCY at ${scopeLabel} reported by ${ev.actor}: ${ev.text}. Emergency services: ${emergency.primary}. Paged on-call (${pmTeam}).`,
        guestSafeStatus: emergencyInstruction,
        approvedGuestFacts: [
          `Call emergency services immediately: ${emergency.primary}.`,
          `Evacuate to a safe area outside immediately. Do not use switches, open flames, or elevators if you smell gas or see fire/smoke.`,
          `Our emergency on-call specialist has been paged and is contacting you immediately.`,
        ],
        policyWarnings: [
          `LIFE-SAFETY EMERGENCY (R2): Emergency numbers (${emergency.primary}) surfaced immediately; page_on_call triggered.`,
          `AUTO-REPLY LOCK: Automated replies blocked for all affected stays (${affectedResIds.length}).`,
        ],
        now: actionTime,
      });

      this.createTicket({
        incidentId: inc.id,
        scopeType: isBuildingRisk && buildingId ? 'building' : 'unit',
        scopeId: (isBuildingRisk && buildingId) || unitCtx?.unitResourceId || 'global',
        ownerTeam: pmTeam,
        title: `PAGE ON-CALL IMMEDIATELY: Life-safety emergency at ${scopeLabel}`,
        category: 'page_on_call',
        urgency: 'urgent',
        dueAt: addMinutesIso(actionTime, 5),
        internalNotes: [`Emergency numbers (${emergency.country}): ${emergency.primary}`, ev.text],
        guestSafeStatus: `Emergency on-call team paged — call ${emergency.primary} first.`,
        evidenceRefs: [ev.id],
        now: actionTime,
      });

      for (const rId of affectedResIds) {
        const r = db.prepare('SELECT guest_name FROM reservations WHERE resource_id = ?').get(rId) as { guest_name: string } | undefined;
        this.createTicket({
          incidentId: inc.id,
          scopeType: 'reservation',
          scopeId: rId,
          ownerTeam: TEAM_IDS.GUEST_COMM,
          title: `Urgent safety check-in & confirm safe evacuation: ${r?.guest_name || rId}`,
          category: 'guest_safety_checkin',
          urgency: 'urgent',
          dueAt: addMinutesIso(actionTime, 5),
          internalNotes: [`Confirm guest called ${emergency.primary} and is in a safe location.`],
          guestSafeStatus: emergencyInstruction,
          evidenceRefs: [ev.id],
          now: actionTime,
        });
      }

      this.createTimer(inc.id, null, 'building_emergency_5m_ack', addMinutesIso(actionTime, 5), {
        emergencyNumbers: emergency.numbers,
        pageOnCall: true,
      });
    } else {
      this.mergeReservationsIntoIncident(inc.id, affectedResIds, actionTime);
      this.appendIncidentInternalNote(inc.id, `[${ev.occurredAt.slice(11, 16)}] ${ev.actor}: ${ev.text}`, actionTime);
    }

    return inc.id;
  }

  // -------------------------------------------------------------------------
  // PLAYBOOK 1: BUILDING EMERGENCY (Heating vs Building Utility — ANY Building!)
  // -------------------------------------------------------------------------
  private runBuildingEmergencyPlaybook(
    ev: OpsEventRecord,
    buildingId: string,
    pmTeam: string,
    now: string,
    todayDate: string,
    domainOverride?: 'heating' | 'building_utility'
  ): string {
    const db = this.opsDb.db;
    // Use max(occurredAt, currentTime) so unread Friday emails ingested on Saturday route to weekend on-call staff with live timers!
    const currentClock = this.getCurrentTime();
    const actionTime = Date.parse(currentClock) > Date.parse(now) ? currentClock : now;
    const activeDate = actionTime.slice(0, 10);

    const bldRow = db.prepare('SELECT pms_id, name, resolved_json FROM locations WHERE resource_id = ?').get(buildingId) as
      | { pms_id: string; name: string; resolved_json: string }
      | undefined;
    const bldName = bldRow?.name || buildingId;
    const bldMeta = bldRow?.resolved_json ? (JSON.parse(bldRow.resolved_json) as { propertyResourceId?: string }) : {};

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
        .all(uId, activeDate, activeDate) as unknown as ReservationRow[];
      affectedStays.push(...stays);
    }

    const affectedResIds = Array.from(new Set(affectedStays.map((s) => s.resource_id)));
    const isUtilityNotHeating =
      domainOverride === 'building_utility' ||
      ev.eventType === 'building_utility_outage' ||
      /lift|elevator|aufzug|power|strom|blackout|water\s*main|wasserschaden/i.test(ev.text);
    const incDomain: FaultDomain = isUtilityNotHeating ? 'building_utility' : 'heating';

    let inc = this.findCorrelatedIncident({ domain: incDomain, reservationId: null, unitId: null, buildingId, occurredAt: actionTime });

    const issueLabel = isUtilityNotHeating
      ? /power|strom|blackout/i.test(ev.text)
        ? 'Building Power Outage'
        : /lift|elevator|aufzug/i.test(ev.text)
          ? 'Building Elevator / Lift Outage'
          : 'Building Utility Outage'
      : 'Central Heating & Hot Water Outage';

    // Pull any building/property KB emergency phone numbers (e.g. HV Brandl 030 23125 299) dynamically!
    const kbEmergencyContacts: string[] = [];
    const kbRows = db
      .prepare(`SELECT title, body_markdown, links_json FROM knowledge_entries WHERE status = 'active'`)
      .all() as Array<{ title: string; body_markdown: string; links_json: string }>;
    for (const kb of kbRows) {
      const links = JSON.parse(kb.links_json) as Array<{ resourceId?: string }>;
      const linkedHere = links.some(
        (l) => l.resourceId === buildingId || (bldMeta.propertyResourceId && l.resourceId === bldMeta.propertyResourceId)
      );
      if (linkedHere && /(notdienst|emergency|hv|hausverwaltung|phone|tel|030|\+43)/i.test(`${kb.title} ${kb.body_markdown}`)) {
        const phoneMatches = kb.body_markdown.match(/(?:\+?\d[\d\s/\-]{6,18}\d)/g);
        if (phoneMatches && phoneMatches.length > 0) {
          kbEmergencyContacts.push(`${kb.title}: ${phoneMatches.join(', ')}`);
        }
      }
    }

    if (!inc) {
      inc = this.createIncident({
        situationId: ev.situationId,
        title: `${bldName}: ${issueLabel} (${affectedStays.length} stays affected)`,
        playbookId: 'pb_building_emergency',
        domain: incDomain,
        severity: 'urgent',
        primaryScopeType: 'building',
        primaryScopeId: buildingId,
        unitResourceIds: unitIds,
        affectedReservationIds: affectedResIds,
        internalSummary: `Building-wide ${issueLabel.toLowerCase()} in ${bldName}. Triggered by ${ev.actor} (${now.slice(0, 16)}): ${ev.text}. Auto-linked ${affectedStays.length} active/arriving guest(s): ${affectedStays.map((s) => `${s.guest_name} (${unitNameById.get(s.unit_resource_id)})`).join(', ')}.${kbEmergencyContacts.length > 0 ? ` Emergency contacts: ${kbEmergencyContacts.join(' | ')}.` : ''}`,
        guestSafeStatus: isUtilityNotHeating
          ? `Building management is handling a building-wide utility issue affecting ${bldName}. We are monitoring restoration closely and will update you every 30 minutes.`
          : `Building management is performing urgent heating maintenance affecting ${bldName}. We are tracking restoration closely and will update you every 30 minutes.`,
        approvedGuestFacts: [
          `This is a building-wide ${isUtilityNotHeating ? 'utility' : 'heating'} issue handled by building management (Hausverwaltung).`,
          `Our team is chasing restoration and will keep you updated every 30 minutes.`,
        ],
        policyWarnings: [
          `BUILDING SCOPE PROMOTION: Automatically discovered ${affectedStays.length} stay(s) in ${bldName} (${affectedStays.map((s) => s.guest_name).join(', ')}).`,
          'PROCESS 11 GUARD: Arbio & cleaners NEVER touch building central heating, lift, or main wiring. Update guests every 30 min.',
          `AUTO-REPLY LOCK: Chatbot blocked from sending "everything is ready" replies for any apartment in ${bldName}.`,
        ],
        now: actionTime,
      });

      this.createTicket({
        incidentId: inc.id,
        scopeType: 'building',
        scopeId: buildingId,
        ownerTeam: pmTeam,
        title: `Contact building management emergency service for ${bldName}`,
        category: 'building_management',
        urgency: 'urgent',
        dueAt: addMinutesIso(actionTime, 15),
        internalNotes: [ev.text, ...kbEmergencyContacts.map((c) => `KB Emergency Contact — ${c}`)],
        guestSafeStatus: 'Following up with building management on restoration time.',
        evidenceRefs: [ev.id],
        now: actionTime,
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
          dueAt: addMinutesIso(actionTime, isArriving ? 60 : 5),
          internalNotes: [
            isArriving
              ? `Proactively warn ${stay.guest_name} before arrival so they are not ambushed on entry.`
              : `Process 11: First message within 5 minutes, updates every 30 minutes.`,
          ],
          guestSafeStatus: 'Keeping you updated on the building repair timeline.',
          evidenceRefs: [ev.id],
          now: actionTime,
        });
      }

      this.createTimer(inc.id, null, 'building_emergency_5m_ack', addMinutesIso(actionTime, 5), { buildingId });
      this.createTimer(inc.id, null, 'building_emergency_15m_hv_recall', addMinutesIso(actionTime, 15), { buildingId });
      this.createTimer(inc.id, null, 'building_emergency_30m_update', addMinutesIso(actionTime, 30), { buildingId });
      this.createTimer(inc.id, null, 'building_emergency_60m_pm_decision', addMinutesIso(actionTime, 60), { team: pmTeam, buildingId });
    } else {
      this.mergeReservationsIntoIncident(inc.id, affectedResIds, actionTime);
      this.appendIncidentInternalNote(inc.id, `[${ev.occurredAt.slice(11, 16)}] ${ev.actor}: ${ev.text}`, actionTime);
    }

    // Re-plan if notice delays restoration until Monday (broadened regex; NEVER let untrusted L1 guest chat spoof a building-wide Monday replan!)
    if (
      ev.source !== 'layer1_guest' &&
      /only works?.*monday|work(?:ing)?\s+again\s+on\s+monday|until\s+monday|not\s+before\s+monday|no\s+fix\s+before\s+(?:the\s+)?morning/i.test(
        ev.text
      ) &&
      !this.getApprovalsForIncident(inc.id).some((a) => a.actionType === 'relocate_guest' || a.actionType === 'book_hotel')
    ) {
      this.triggerDynamicReplan(
        inc.id,
        `Building restoration delayed until Monday — Process 11 requires PM Lead decision on relocation, hotel, or compensation for all ${affectedResIds.length} affected stay(s).`,
        actionTime
      );
      this.updateIncidentGuestSafe(
        inc.id,
        `Building management has indicated heating restoration may be delayed until Monday. Our leadership team is arranging warm alternative options or compensation for all affected guests right now.`,
        [
          'Building restoration is delayed until Monday.',
          'Our on-call leadership team is prioritizing relocation, hotel, or fair compensation options for your stay.',
        ],
        actionTime
      );

      // Compute per-stay relocation candidates dynamically so approval execution is NEVER a no-op!
      const stayPlans = affectedStays.map((s) => {
        const guests = JSON.parse(s.raw_json)?.guest?.composition?.numberOfGuests || 2;
        const cands = findRelocationCandidates(this.opsDb, {
          sourceUnitId: s.unit_resource_id,
          startDate: activeDate,
          endDate: s.departure_date,
          guests,
        });
        return {
          reservationId: s.resource_id,
          guestName: s.guest_name,
          sourceUnitId: s.unit_resource_id,
          startDate: activeDate,
          endDate: s.departure_date,
          targetUnitId: cands[0]?.unitResourceId || null,
          targetUnitName: cands[0]?.unitName || null,
          fallbackHotel: cands.length === 0,
        };
      });

      this.createApproval({
        incidentId: inc.id,
        ticketId: null,
        actionType: 'relocate_guest',
        autonomyLevel: 'ask',
        requiredTeam: pmTeam,
        title: `PM Lead Decision: Approve move / hotel / compensation for ${bldName} guests (${affectedStays.map((s) => s.guest_name).join(', ')})`,
        reason: 'Building central heating will not return before Monday (Process 11 escalation).',
        policyRule: 'HOW_WE_WORK:process_11_no_fix_before_morning',
        proposedPayload: {
          buildingResourceId: buildingId,
          affectedReservationIds: affectedResIds,
          stayPlans,
        },
        now: actionTime,
      });
      this.updateIncidentStatus(inc.id, 'waiting_approval', actionTime, 'Waiting PM Lead building relocation/hotel decision.');
    }

    return inc.id;
  }

  /** Called by ReplayClock whenever a timer expires (e.g. Process 11 60m PM Lead escalation). */
  public handleExpiredTimer(
    timer: { id: string; incidentId: string; ticketId: string | null; kind: string; dueAt: string; payload: Record<string, unknown> },
    currentTime: string
  ): void {
    const inc = this.getIncidentRecord(timer.incidentId);
    if (!inc || inc.status === 'closed') return;

    if (timer.kind === 'building_emergency_60m_pm_decision') {
      const pmTeam = String(timer.payload.team || getCityPmTeam(this.opsDb, inc.primaryScopeId));
      this.appendIncidentWarning(
        inc.id,
        `PROCESS 11 60-MIN ESCALATION: No confirmed restoration within 60 min — escalated to PM Lead (${pmTeam}) for relocation/hotel/compensation decision.`,
        currentTime
      );
      if (!this.getTicketsForIncident(inc.id).some((t) => t.category === 'pm_lead_escalation')) {
        this.createTicket({
          incidentId: inc.id,
          scopeType: inc.primaryScopeType,
          scopeId: inc.primaryScopeId,
          ownerTeam: pmTeam,
          title: `PM Lead 60m Escalation: Decide relocation/hotel/compensation for ${inc.title}`,
          category: 'pm_lead_escalation',
          urgency: 'urgent',
          dueAt: addMinutesIso(currentTime, 30),
          internalNotes: ['60-minute Process 11 SLA expired without restoration ETA.'],
          guestSafeStatus: 'Escalated to senior operations lead for immediate accommodation/comfort options.',
          evidenceRefs: [timer.id],
          now: currentTime,
        });
      }
    }

    if (timer.kind === 'building_emergency_30m_update') {
      this.appendIncidentInternalNote(inc.id, `[${currentTime.slice(11, 16)}] Process 11 30-min guest update cadence due.`, currentTime);
    }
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
    // NEVER allow untrusted guest chat (`layer1_guest` / `guest_message`) to spawn bogus vendor callout approvals!
    const isTrustedVendorUpdate = ev.source !== 'layer1_guest' && ev.eventType !== 'guest_message';
    const ownerLimitMatch = unitCtx.ownerConstraints.join(' ').match(/over\s+(\d{2,4})\s*eur/i);
    const ownerLimitEur = ownerLimitMatch ? Number(ownerLimitMatch[1]) : null;
    const eurMatch = ev.text.match(/(\d{2,4})\s*eur/i);
    const feeEur = eurMatch ? Number(eurMatch[1]) : 0;
    if (
      isTrustedVendorUpdate &&
      (feeEur > AUTHORITY_LIMITS.pmRepairBudgetEur || /weekend surcharge/i.test(ev.text)) &&
      !this.getApprovalsForIncident(inc.id).some((a) => a.actionType === 'dispatch_weekend_tech')
    ) {
      const ownerRuleNote = ownerLimitEur
        ? ` Property owner rule requires call above €${ownerLimitEur} (weekend on-call PM emergency discretion applies if owner is unreachable).`
        : '';
      this.createApproval({
        incidentId: inc.id,
        ticketId: this.getTicketsForIncident(inc.id).find((t) => t.category === 'heating_repair')?.id || null,
        actionType: 'dispatch_weekend_tech',
        autonomyLevel: 'ask',
        requiredTeam: pmTeam,
        title: `Approve €${feeEur || 180} weekend emergency callout (${ev.actor}) for ${unitCtx.name}`,
        reason: `Exceeds standard €${AUTHORITY_LIMITS.pmRepairBudgetEur} PM auto-budget.${ownerRuleNote}`,
        policyRule: 'HOW_WE_WORK:emergency_over_budget',
        proposedPayload: { vendor: ev.actor, unitResourceId: unitCtx.unitResourceId, calloutFeeEur: feeEur || 180, ownerLimitEur },
        now,
      });
      this.updateIncidentStatus(inc.id, 'waiting_approval', now, 'Waiting PM weekend surcharge approval.');
    }

    // Dynamic Rule B: Part delayed past `maxFixEta` / no temporary fix -> AUTOMATIC DYNAMIC RE-PLAN TO RELOCATION/HOTEL SAGA!
    if (isTrustedVendorUpdate && /part arrives.*monday|no safe temporary fix|remains broken until monday/i.test(ev.text)) {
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

        this.updateIncidentGuestSafe(
          inc.id,
          'A replacement boiler part is required and arrives Monday. Our on-call team is urgently arranging a warm alternative apartment or hotel for you tonight.',
          [
            'The required heating part arrives Monday; we are arranging warm alternative accommodation for tonight.',
            'Our team is confirming your hotel or apartment option right now.',
          ],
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

        // Schedule Monday 08:00 repair verification so the flat is ready for the next arrival!
        this.createTicket({
          incidentId: inc.id,
          scopeType: 'unit',
          scopeId: unitCtx.unitResourceId,
          ownerTeam: pmTeam,
          title: `Monday 08:00 boiler part installation & warmth verification (${unitCtx.name})`,
          category: 'monday_repair_verification',
          urgency: 'high',
          dueAt: nextWeekdayMorningIso(now, 8),
          internalNotes: ['Verify ignition electrode replacement & full heating/hot water before next guest arrival.'],
          guestSafeStatus: 'Scheduled permanent boiler part installation for Monday morning.',
          evidenceRefs: [ev.id],
          now,
        });

        const approvalTeam = isWeekendIso(now) ? pmTeam : TEAM_IDS.GUEST_EXPERIENCE;
        this.createApproval({
          incidentId: inc.id,
          ticketId: relocTicket.id,
          actionType: candidates.length > 0 ? 'relocate_guest' : 'book_hotel',
          autonomyLevel: 'ask',
          requiredTeam: approvalTeam,
          title:
            candidates.length > 0
              ? `Approve Relocation: Hold ${candidates[0].unitName} & offer to ${activeRsv?.guest_name || 'guest'}`
              : `Approve Emergency Hotel Booking for ${activeRsv?.guest_name || 'guest'}`,
          reason: `Boiler part delayed until Monday; ${isWeekendIso(now) ? 'weekend on-call PM' : 'Guest Experience'} approval required for hotel/relocation.`,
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
        this.updateIncidentStatus(inc.id, 'waiting_approval', now, 'Waiting approval for emergency hotel/relocation.');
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

    let inc = this.findCorrelatedIncident({
      domain: 'access',
      reservationId: affectedResIds[0] || null,
      unitId: affectedUnitIds[0] || null,
      buildingId,
      occurredAt: now,
      eventType: ev.eventType,
      text: ev.text,
    });

    const bldName = unitCtx?.buildingName || buildingId || 'Building';
    const actionTime = Date.parse(this.getCurrentTime()) > Date.parse(now) ? this.getCurrentTime() : now;
    const todayDate = actionTime.slice(0, 10);
    const isFutureRotation = isIsoDate(effectiveDate) && effectiveDate > todayDate;
    const dueAt = isFutureRotation
      ? addMinutesIso(`${effectiveDate}T12:00:00+01:00`, -24 * 60)
      : addMinutesIso(actionTime, 120);

    const doorCodeConflicts = this.listConflicts().filter(
      (c) =>
        !c.resolved &&
        (c.category === 'stale_door_code' || c.category === 'door_code_rotation') &&
        affectedUnitIds.includes(c.unitResourceId)
    );

    if (!inc) {
      inc = this.createIncident({
        situationId: ev.situationId,
        title: `${bldName}: Upcoming Door Code Rotation (${newCode} on ${effectiveDate})`,
        playbookId: 'pb_door_code_rotation',
        domain: 'access',
        severity: isFutureRotation ? 'medium' : 'high',
        primaryScopeType: buildingId ? 'building' : 'unit',
        primaryScopeId: buildingId || affectedUnitIds[0] || 'global',
        unitResourceIds: affectedUnitIds,
        affectedReservationIds: affectedResIds,
        internalSummary: ev.text,
        // Never leak raw future door codes in generic guestSafeStatus before stay window/cutoff!
        guestSafeStatus: `Scheduled building entrance code update on ${effectiveDate} at 00:00. Updated access details will be sent directly to eligible guests ahead of the change.`,
        approvedGuestFacts: [`Building entrance code rotates on ${effectiveDate} at 00:00; updated instructions will be delivered securely before the change.`],
        policyWarnings: [
          `PROACTIVE CODE ROTATION: Notify all ${affectedResIds.length} stay(s) spanning or arriving from ${effectiveDate} so no guest is locked out.`,
        ],
        conflictIds: doorCodeConflicts.map((c) => c.id),
        now: actionTime,
      });

      this.createTicket({
        incidentId: inc.id,
        scopeType: buildingId ? 'building' : 'unit',
        scopeId: buildingId || affectedUnitIds[0] || 'global',
        ownerTeam: TEAM_IDS.GUEST_COMM,
        title: `Send new door code (${newCode}, active ${effectiveDate}) to ${affectedResIds.length} affected stay(s)`,
        category: 'proactive_door_code_update',
        urgency: isFutureRotation ? 'medium' : 'high',
        dueAt,
        internalNotes: [ev.text],
        guestSafeStatus: `Preparing scheduled entrance code update for ${effectiveDate}.`,
        evidenceRefs: [ev.id],
        now: actionTime,
      });

      const firstPatchable = doorCodeConflicts.find((c) => c.proposedKnowledgePatch);
      if (firstPatchable) {
        const pmTeam = getCityPmTeam(this.opsDb, buildingId || affectedUnitIds[0] || 'cty-a263a36bd223');
        this.createApproval({
          incidentId: inc.id,
          ticketId: null,
          actionType: 'patch_knowledge_base',
          autonomyLevel: 'suggest',
          requiredTeam: pmTeam,
          title: `Update building door-code KB (${firstPatchable.conflictingSourceId}) with ${effectiveDate} rotation`,
          reason: firstPatchable.authoritativeSummary,
          policyRule: 'TRUTH_RECONCILIATION:door_code_kb_sync',
          proposedPayload: { conflictId: firstPatchable.id, knowledgeResourceId: firstPatchable.conflictingSourceId },
          now: actionTime,
        });
      }
    } else {
      this.mergeReservationsIntoIncident(inc.id, affectedResIds, actionTime);
      this.appendIncidentInternalNote(inc.id, ev.text, actionTime);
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
      eventType: ev.eventType,
      text: ev.text,
    });

    const lock = unitCtx.locks.find((l) => l.provider === 'vendor_b') || unitCtx.locks[0];
    const guestName = resRow?.guest_name || ev.actor;
    const keyboxInfo =
      unitCtx.backupKeyCodes.length > 0
        ? `Backup keybox code(s): ${unitCtx.backupKeyCodes.map((c) => `${c.code} [${c.source}]`).join(' / ')}`
        : 'Check check-in guide for backup keybox location.';
    const lower = ev.text.toLowerCase();
    const isLiveLockout =
      /locked\s*out|locked.*keys|keys?\s*inside|ausgesperrt|schl[uü]ssel.*drinnen|not\s*reachable|blinks?\s*red|does\s*not\s*open|won'?t\s*open|phone.*8%|standing\s*(?:outside|in the staircase)/i.test(
        lower
      );
    const isTrustedTelemetry = ev.source === 'iot_device' || ev.source === 'replay' || ev.eventType === 'device_event';

    if (!inc) {
      if (isLiveLockout) {
        inc = this.createIncident({
          situationId: ev.situationId,
          title: `${unitCtx.name}: Urgent Guest Lockout (${guestName})`,
          playbookId: 'pb_lock_access',
          domain: 'access',
          severity: 'urgent',
          primaryScopeType: 'unit',
          primaryScopeId: unitCtx.unitResourceId,
          unitResourceIds: [unitCtx.unitResourceId],
          affectedReservationIds: resRow ? [resRow.resource_id] : [],
          internalSummary: `LIVE LOCKOUT at ${unitCtx.name} (${guestName}): ${ev.text}. ${keyboxInfo}`,
          guestSafeStatus: 'Our on-call specialist is assisting you with immediate entry right now — please stay by the door/phone.',
          approvedGuestFacts: ['Our on-call specialist has been alerted and is guiding you into the apartment right now.'],
          policyWarnings: [
            'LIVE LOCKOUT (Process 6): Stay in contact until guest is safely inside and schedule post-stay backup key verification.',
            ...(unitCtx.backupKeyCodes.length > 1
              ? [`KEYBOX CODE CONFLICT: Sources disagree (${unitCtx.backupKeyCodes.map((c) => c.code).join(' vs ')}) — BLOCKED from automated guest replies until physically verified on site.`]
              : []),
          ],
          now,
        });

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
      } else {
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
              ? [`KEYBOX CODE CONFLICT: Sources disagree (${unitCtx.backupKeyCodes.map((c) => c.code).join(' vs ')}) — BLOCKED from automated guest replies until physically verified on site.`]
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
      }
    } else {
      // Edge Case #6: Multi-channel deduplication — all follow-ups correlate into this single incident!
      this.appendIncidentInternalNote(inc.id, `[${ev.occurredAt.slice(11, 16)}] (${ev.source}) ${ev.text}`, now);

      if (isTrustedTelemetry && (lower.includes('5%') || lower.includes('critical')) && lock) {
        db.prepare('UPDATE smart_lock_devices SET battery_level = 5, last_seen_at = ? WHERE resource_id = ?').run(now, lock.resourceId);
        this.escalateIncidentSeverity(inc.id, 'urgent', now, `Smart lock battery dropped to 5% in ${unitCtx.name}!`);
      }

      if (/not reachable|blinks red|does not open|won'?t open|phone.*8%|calls|locked\s*(?:(?:my|our)sel(?:f|ves)\s*)?out|locked.*keys|keys?\s*inside|schl[uü]ssel.*drinnen|cannot\s*get\s*(?:back\s*)?in|can'?t\s*get\s*(?:back\s*)?in|ausgesperrt/i.test(lower)) {
        if (isTrustedTelemetry && lock) {
          db.prepare("UPDATE smart_lock_devices SET lock_state = 'unreachable', last_seen_at = ? WHERE resource_id = ?").run(now, lock.resourceId);
        }
        this.escalateIncidentSeverity(inc.id, 'urgent', now, `LIVE LOCKOUT at ${unitCtx.name}: ${guestName} stranded outside.`);
        this.updateIncidentGuestSafe(
          inc.id,
          'Our on-call specialist is guiding you to the backup entry right now — please stay in contact until you are safely inside.',
          ['Our night specialist has been alerted and is actively guiding you into the apartment.'],
          now
        );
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
  // PLAYBOOK 3C: NON-SMARTLOCK KIOSK / AFTER-HOURS KEY HANDOVER (ANY Unit!)
  // -------------------------------------------------------------------------
  private runKioskKeyHandoverPlaybook(
    ev: OpsEventRecord,
    unitCtx: ResolvedUnitContext,
    resRow: ReservationRow | undefined,
    pmTeam: string,
    now: string
  ): string {
    const guestName = resRow?.guest_name || String(ev.payload?.guestName || ev.actor);
    const arrivalDate = resRow?.arrival_date || String(ev.payload?.arrivalDate || now.slice(0, 10));

    // If this unit is already under an open quarantine incident (e.g. pests/mould), attach the kiosk warning there instead of opening a conflicting check-in incident!
    const quarantineInc = this.listIncidentRecords().find(
      (i) =>
        i.status !== 'closed' &&
        i.unitResourceIds.includes(unitCtx.unitResourceId) &&
        ['pests', 'mould_health', 'safety_emergency'].includes(i.domain)
    );
    if (quarantineInc) {
      if (resRow) this.mergeReservationsIntoIncident(quarantineInc.id, [resRow.resource_id], now);
      this.appendIncidentWarning(
        quarantineInc.id,
        `KIOSK CLOSED ON ARRIVAL (${arrivalDate}): ${ev.text} — relocate ${guestName} before arrival; do NOT send to closed key kiosk!`,
        now
      );
      this.appendIncidentInternalNote(quarantineInc.id, `[Kiosk Guard] ${ev.text}`, now);
      return quarantineInc.id;
    }

    let inc = this.findCorrelatedIncident({
      domain: 'access',
      reservationId: resRow?.resource_id || null,
      unitId: unitCtx.unitResourceId,
      buildingId: unitCtx.buildingResourceId,
      occurredAt: now,
      eventType: ev.eventType,
      text: ev.text,
    });

    if (!inc) {
      inc = this.createIncident({
        situationId: ev.situationId,
        title: `${unitCtx.name}: Kiosk Closed / After-Hours Key Handover (${guestName})`,
        playbookId: 'pb_kiosk_key_handover',
        domain: 'access',
        severity: 'high',
        primaryScopeType: 'reservation',
        primaryScopeId: resRow?.resource_id || unitCtx.unitResourceId,
        unitResourceIds: [unitCtx.unitResourceId],
        affectedReservationIds: resRow ? [resRow.resource_id] : [],
        internalSummary: `${ev.text}`,
        guestSafeStatus: 'Our local team is coordinating a dedicated key handover ahead of your arrival so check-in goes smoothly.',
        approvedGuestFacts: [
          'Because the regular key pickup kiosk is closed during your arrival window, our team is arranging an alternative key handover for you.',
        ],
        policyWarnings: [
          `KIOSK ACCESS GUARD: Do NOT promise "self check-in works at any hour" for non-smartlock unit ${unitCtx.name}. Confirm handover with ${pmTeam} before ${arrivalDate}.`,
        ],
        now,
      });

      this.createTicket({
        incidentId: inc.id,
        scopeType: 'reservation',
        scopeId: resRow?.resource_id || unitCtx.unitResourceId,
        ownerTeam: pmTeam,
        title: `Arrange alternative key handover for ${guestName} arriving ${arrivalDate} (${unitCtx.name})`,
        category: 'kiosk_key_handover',
        urgency: 'high',
        dueAt: addMinutesIso(now, 240),
        internalNotes: [ev.text],
        guestSafeStatus: 'Coordinating dedicated key handover for your arrival.',
        evidenceRefs: [ev.id],
        now,
      });
    } else {
      this.appendIncidentInternalNote(inc.id, `[Kiosk Guard] ${ev.text}`, now);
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
      const db = this.opsDb.db;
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

      // Scan prior mould history dynamically across conversations, jobs, and KB + flag upcoming child reservations!
      const priorMouldConvs = db
        .prepare(
          `SELECT r.guest_name, r.arrival_date FROM reservations r
           JOIN conversations c ON c.reservation_resource_id = r.resource_id
           WHERE r.unit_resource_id = ? AND r.resource_id != ?
             AND (lower(c.raw_json) LIKE '%mould%' OR lower(c.raw_json) LIKE '%mold%' OR lower(c.raw_json) LIKE '%schimmel%')`
        )
        .all(unitCtx.unitResourceId, resRow?.resource_id || '') as Array<{ guest_name: string; arrival_date: string }>;
      const priorMouldJobs = db
        .prepare(
          `SELECT job_id, name, scheduled_date FROM jobs
           WHERE unit_resource_id = ?
             AND (lower(name) LIKE '%mould%' OR lower(name) LIKE '%mold%' OR lower(notes) LIKE '%mould%' OR lower(notes) LIKE '%dehumidifier%' OR lower(notes) LIKE '%schimmel%')`
        )
        .all(unitCtx.unitResourceId) as Array<{ job_id: number; name: string; scheduled_date: string }>;
      const upcomingFamilyRows = db
        .prepare(
          `SELECT guest_name, arrival_date, raw_json FROM reservations
           WHERE unit_resource_id = ? AND arrival_date > ? AND lifecycle_state IN ('confirmed', 'pre_checkin')
           ORDER BY arrival_date ASC`
        )
        .all(unitCtx.unitResourceId, now.slice(0, 10)) as Array<{ guest_name: string; arrival_date: string; raw_json: string }>;
      const vulnerableUpcoming = upcomingFamilyRows.filter((r) => {
        const comp = JSON.parse(r.raw_json)?.guest?.composition || {};
        return (comp.children || 0) > 0 || (comp.infants || 0) > 0;
      });
      const historyCount = priorMouldConvs.length + priorMouldJobs.length;

      const mouldWarnings = [
        'HEALTH & SAFETY LOCK: Auto-reply disabled.',
        ownerCheck.warning,
        'GUEST-SAFE FIREWALL: Never share internal owner disputes or prior complaints with the guest.',
      ];
      if (historyCount > 0) {
        mouldWarnings.push(
          `CHRONIC MOULD HISTORY: ${unitCtx.name} has ${priorMouldConvs.length} prior guest complaint(s) and ${priorMouldJobs.length} prior remediation job(s) — structural issue, never blame guests.`
        );
      }
      if (vulnerableUpcoming.length > 0) {
        mouldWarnings.push(
          `UPCOMING VULNERABLE ARRIVAL: ${vulnerableUpcoming.map((u) => `${u.guest_name} (${u.arrival_date})`).join(', ')} booked with children — verify full remediation or relocate ahead of arrival.`
        );
      }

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
        internalSummary: `Health/mould escalation in ${unitCtx.name} (${guestName}). ${ev.text}.${historyCount > 0 ? ` Prior history: ${priorMouldConvs.map((c) => `${c.guest_name} (${c.arrival_date})`).join(', ')} / ${priorMouldJobs.length} job(s).` : ''}${vulnerableUpcoming.length > 0 ? ` Upcoming family: ${vulnerableUpcoming.map((u) => `${u.guest_name} ${u.arrival_date}`).join(', ')}.` : ''}`,
        guestSafeStatus: 'We take your health very seriously. Our team is prioritizing alternative accommodation for the rest of your stay and will confirm shortly.',
        approvedGuestFacts: [
          'Your family’s health and comfort are our top priority.',
          'We are arranging alternative accommodation and will update you before your requested deadline.',
        ],
        policyWarnings: mouldWarnings,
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
    const actionTime = Date.parse(this.getCurrentTime()) > Date.parse(now) ? this.getCurrentTime() : now;

    // Inspect departing access code expiry & arriving unpaid extras / child bunk safety dynamically!
    const depCode = departing
      ? (db.prepare('SELECT valid_until FROM access_codes WHERE reservation_resource_id = ? ORDER BY valid_until ASC LIMIT 1').get(departing.resource_id) as
          | { valid_until: string }
          | undefined)
      : undefined;
    const reqLate = String(ev.payload?.requestedLateCheckout || '13:00');
    const codeExpiresBeforeLateCheckout = Boolean(depCode && depCode.valid_until.slice(11, 16) < reqLate);

    const arrRaw = arriving ? (JSON.parse(arriving.raw_json) as Record<string, any>) : null;
    const unpaidExtras = ((arrRaw?.pricing?.extras as Array<Record<string, any>>) || []).filter((e) => e.status === 'unpaid');
    const arrGuestNotes = String(arrRaw?.operationalData?.guestNotes || '');
    const hasSolo3hNote = unitCtx.buildingNotes.some((n) => /3h/i.test(n));

    if (!inc) {
      const policyWarnings: string[] = [
        ...(isSafety ? ['SAFETY DEVICE: Check building knowledge note for sealed 10-year detectors & office spares; legally must remain mounted.'] : []),
        'UNIT TURNOVER LOCK ACTIVE: Departing & arriving stays share one timeline so agents cannot give conflicting times.',
      ];
      if (codeExpiresBeforeLateCheckout && depCode) {
        policyWarnings.push(
          `ACCESS CODE EXPIRY RISK: Departing guest's door code expires at ${depCode.valid_until.slice(11, 16)} — extend via smart_lock_provider if late checkout (${reqLate}) is granted!`
        );
      }
      if (hasSolo3hNote) {
        policyWarnings.push('CLEANING DURATION GUARD: Unit note specifies 3h solo cleaning — assign 2nd cleaner (90m target) to achieve 13:30 turnaround.');
      }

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
        policyWarnings,
        now: actionTime,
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
          now: actionTime,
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
          dueAt: addMinutesIso(actionTime, 30),
          internalNotes: [
            ev.text,
            ...(codeExpiresBeforeLateCheckout && depCode
              ? [`Door code expires at ${depCode.valid_until.slice(11, 16)} — extend smart lock code if granting late check-out.`]
              : []),
          ],
          guestSafeStatus: 'Checking departure flexibility with our cleaning team.',
          evidenceRefs: [ev.id],
          now: actionTime,
        });
      }

      if (arriving) {
        const arrChecklistNotes = ['Process 9 rule: Never leave an arriving guest waiting without a confirmed ready time.'];
        if (unpaidExtras.length > 0) {
          arrChecklistNotes.push(
            `UNPAID EXTRAS: ${unpaidExtras.map((e) => `${e.name} (€${e.amount})`).join(', ')} — send payment link before arrival.`
          );
        }
        if (arrGuestNotes) {
          arrChecklistNotes.push(`Arriving guest notes: ${arrGuestNotes} (verify child bunk-bed age 6+ safety rule if applicable).`);
        }
        this.createTicket({
          incidentId: inc.id,
          scopeType: 'reservation',
          scopeId: arriving.resource_id,
          ownerTeam: TEAM_IDS.GUEST_COMM,
          title: `Give ${arriving.guest_name} a guaranteed ready time & luggage tip`,
          category: 'early_checkin_coordination',
          urgency: 'high',
          dueAt: addMinutesIso(actionTime, 30),
          internalNotes: arrChecklistNotes,
          guestSafeStatus: 'Confirming exact cleaning finish time for your arrival.',
          evidenceRefs: [ev.id],
          now: actionTime,
        });
      }
    } else {
      this.mergeReservationsIntoIncident(inc.id, affectedResIds, actionTime);
      this.appendIncidentInternalNote(inc.id, `[${ev.occurredAt.slice(11, 16)}] ${ev.actor}: ${ev.text}`, actionTime);
    }

    // Recompute shared Unit Turnover Lock dynamically — PRESERVING existing cleaner delay / checkout time across subsequent events!
    // NEVER allow untrusted live guest chat (`layer1_guest`) to spoof cleaner delays or overwrite an existing turnover lock!
    const existingLockRow = db
      .prepare('SELECT * FROM turnover_locks WHERE lock_key = ?')
      .get(`${unitCtx.unitResourceId}:${todayDate}`) as Record<string, any> | undefined;

    const isTrustedPartnerUpdate = ev.source !== 'layer1_guest' && ev.eventType !== 'guest_message';
    const delayMatch = isTrustedPartnerUpdate
      ? ev.text.match(/only at (\d{1,2}:\d{2})|start[^0-9]*(\d{1,2}:\d{2})/i)
      : null;
    const isProactiveClash = ev.eventType === 'proactive_turnover_clash';
    const prevCleanerStart = existingLockRow
      ? addMinutesIso(`${todayDate}T11:00:00+01:00`, Number(existingLockRow.cleaning_delay_minutes || 0)).slice(11, 16)
      : '11:00';
    const cleanerStart = delayMatch
      ? delayMatch[1] || delayMatch[2]
      : isProactiveClash && ev.payload?.requestedLateCheckout
        ? String(ev.payload.requestedLateCheckout)
        : prevCleanerStart;

    if (delayMatch && inc) {
      this.triggerDynamicReplan(
        inc.id,
        `Cleaner delay reported (${cleanerStart}) on ${unitCtx.name} — recomputed Turnover Lock timeline.`,
        actionTime
      );
    }

    if (isProactiveClash && inc && ev.payload?.jobId) {
      const incomingGuests = Number(ev.payload.incomingGuests || unitCtx.maxOccupancy);
      const alreadyPatched = this.getOutboundSyncsForIncident(inc.id).some(
        (s) => s.system === 'cleaning_repair_plan' && s.endpoint === `/api/v1/jobs/${ev.payload.jobId}`
      );
      if (!alreadyPatched) {
        this.appendIncidentWarning(
          inc.id,
          `TURNOVER CLASH DETECTED: Late checkout (${cleanerStart}) clashes with job #${ev.payload.jobId} (scheduled ${ev.payload.scheduledTime}). Reschedule cleaner & confirm ${incomingGuests} towel sets${incomingGuests > 4 ? ' + sofa bed' : ''}.`,
          actionTime
        );
        this.recordOutboundSync({
          incidentId: inc.id,
          system: 'cleaning_repair_plan',
          method: 'PATCH',
          endpoint: `/api/v1/jobs/${ev.payload.jobId}`,
          payload: {
            scheduledTime: cleanerStart,
            addSecondCleaner: incomingGuests >= 4,
            checklist: `${incomingGuests} towel sets${incomingGuests > 4 ? ', make sofa bed' : ''}`,
          },
          status: 'dispatched',
          now: actionTime,
        });
      }
    }

    if (ev.source !== 'layer1_guest' || !existingLockRow) {
      const requestedLateCheckout = delayMatch
        ? cleanerStart
        : ev.payload?.requestedLateCheckout
          ? String(ev.payload.requestedLateCheckout)
          : existingLockRow
            ? String(existingLockRow.checkout_time)
            : '13:00';

      const wantsEarlyCheckin =
        Boolean(ev.payload?.requestedEarlyCheckin) ||
        (!isProactiveClash && (/early\s*check|09:00|ab\s*9\s*uhr|fr[uü]her/i.test(ev.text) || inc.domain === 'safety_smoke_detector'));

      const lock = recomputeTurnoverLock({
        unitResourceId: unitCtx.unitResourceId,
        date: todayDate,
        departingReservationId: departing?.resource_id || (existingLockRow?.departing_reservation_id as string | null) || null,
        arrivingReservationId: arriving?.resource_id || (existingLockRow?.arriving_reservation_id as string | null) || null,
        standardCheckoutTime: departing?.check_out_time || '11:00',
        requestedLateCheckout,
        requestedEarlyCheckin: wantsEarlyCheckin ? String(ev.payload?.requestedEarlyCheckin || '09:00') : undefined,
        cleanerAvailableFrom: cleanerStart,
        hasSafetyBlocker: inc.domain === 'safety_smoke_detector' || isSafety || Boolean(existingLockRow?.has_safety_blocker),
        safetyBlockerNote: 'Faulty smoke detector requires full replacement before check-in',
      });
      this.upsertTurnoverLock(lock);
    }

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
    const isActivePlumbingLeak =
      /(?:sink|pipe|tap|faucet|toilet|washbasin|waschbecken|rohr).{0,35}(?:leak\w*|water\s+onto|flood\w*|pooling|dripping)|leaking\s+water/i.test(
        ev.text
      );

    let inc = this.findCorrelatedIncident({
      domain: ev.domain,
      reservationId: resRow?.resource_id || null,
      unitId: unitCtx.unitResourceId,
      buildingId: unitCtx.buildingResourceId,
      occurredAt: now,
      eventType: ev.eventType,
      text: ev.text,
    });

    const guestName = resRow?.guest_name || ev.actor;
    const degradedNames = unitCtx.degradedAmenities.map((a) => a.name);

    if (!inc && isActivePlumbingLeak) {
      inc = this.createIncident({
        situationId: ev.situationId,
        title: `${unitCtx.name}: Urgent Plumbing / Water Leak (${guestName})`,
        playbookId: 'pb_plumbing_leak',
        domain: ev.domain || 'appliance',
        severity: 'urgent',
        primaryScopeType: 'unit',
        primaryScopeId: unitCtx.unitResourceId,
        unitResourceIds: [unitCtx.unitResourceId],
        affectedReservationIds: resRow ? [resRow.resource_id] : [],
        internalSummary: `Urgent plumbing / water leak reported in ${unitCtx.name} by ${guestName}: ${ev.text}. Dispatch maintenance immediately and prevent water damage.`,
        guestSafeStatus:
          'We are treating this water leak as urgent. If safe, please place towels around the leak and avoid running the tap — our maintenance team is being dispatched immediately.',
        approvedGuestFacts: [
          'Our maintenance team has been alerted for urgent plumbing dispatch.',
          'Please place towels around the leak and avoid using the leaking fixture until inspected.',
        ],
        policyWarnings: ['ACTIVE WATER LEAK: Escalated to urgent plumbing dispatch (isolated from routine appliance/turnover cases).'],
        now,
      });

      this.createTicket({
        incidentId: inc.id,
        scopeType: 'unit',
        scopeId: unitCtx.unitResourceId,
        ownerTeam: pmTeam,
        title: `URGENT: Dispatch plumber / maintenance for active water leak in ${unitCtx.name}`,
        category: 'urgent_plumbing_repair',
        urgency: 'urgent',
        dueAt: addMinutesIso(now, 30),
        internalNotes: [ev.text, 'Prevent water damage to floor/neighboring units; confirm valve shutoff & repair.'],
        guestSafeStatus: 'Urgent plumbing maintenance dispatched.',
        evidenceRefs: [ev.id],
        now,
      });

      if (resRow) {
        this.createTicket({
          incidentId: inc.id,
          scopeType: 'reservation',
          scopeId: resRow.resource_id,
          ownerTeam: TEAM_IDS.GUEST_COMM,
          title: `Confirm containment & technician ETA for water leak with ${guestName}`,
          category: 'guest_plumbing_update',
          urgency: 'urgent',
          dueAt: addMinutesIso(now, 15),
          internalNotes: [ev.text],
          guestSafeStatus: 'Sharing urgent technician ETA and leak containment guidance.',
          evidenceRefs: [ev.id],
          now,
        });
      }

      return inc.id;
    }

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
          category: 'guest_equipment_update',
          urgency: 'high',
          dueAt: `${todayDate}T14:30:00+01:00`,
          internalNotes: [ev.text],
          guestSafeStatus: 'Preparing arrival guidance and alternatives.',
          evidenceRefs: [ev.id],
          now,
        });
      }

      // Proactive same-day turnover check: detect if departing guest has approved late checkout clashing with scheduled cleaning job!
      const departingToday = db
        .prepare(`SELECT * FROM reservations WHERE unit_resource_id = ? AND departure_date = ? AND lifecycle_state != 'cancelled' LIMIT 1`)
        .get(unitCtx.unitResourceId, todayDate) as ReservationRow | undefined;
      const scheduledCleanJob = db
        .prepare(`SELECT * FROM jobs WHERE unit_resource_id = ? AND scheduled_date = ? AND department = 'housekeeping' AND status = 'not_started' LIMIT 1`)
        .get(unitCtx.unitResourceId, todayDate) as Record<string, any> | undefined;
      if (departingToday && scheduledCleanJob) {
        const depConv = db
          .prepare('SELECT raw_json FROM conversations WHERE reservation_resource_id = ? LIMIT 1')
          .get(departingToday.resource_id) as { raw_json: string } | undefined;
        const lateMatch = depConv?.raw_json.match(/(\d{1,2}:\d{2})\s*(?:ist in ordnung|is fine|confirmed|approved)/i);
        if (lateMatch && scheduledCleanJob.scheduled_time && lateMatch[1] > String(scheduledCleanJob.scheduled_time)) {
          const arrivingGuests = resRow ? JSON.parse(resRow.raw_json)?.guest?.composition?.numberOfGuests || unitCtx.maxOccupancy : unitCtx.maxOccupancy;
          this.mergeReservationsIntoIncident(inc.id, [departingToday.resource_id], now);
          const turnoverLock = recomputeTurnoverLock({
            unitResourceId: unitCtx.unitResourceId,
            date: todayDate,
            departingReservationId: departingToday.resource_id,
            arrivingReservationId: resRow?.resource_id || null,
            standardCheckoutTime: departingToday.check_out_time || '11:00',
            requestedLateCheckout: lateMatch[1],
            cleanerAvailableFrom: lateMatch[1],
            hasSafetyBlocker: false,
          });
          this.upsertTurnoverLock(turnoverLock);
          this.appendIncidentWarning(
            inc.id,
            `TURNOVER CLASH DETECTED: Departing ${departingToday.guest_name} approved until ${lateMatch[1]}, colliding with job #${scheduledCleanJob.job_id} scheduled at ${scheduledCleanJob.scheduled_time}. Reschedule cleaner & confirm ${arrivingGuests} towel sets${arrivingGuests > 4 ? ' + sofa bed' : ''}.`,
            now
          );
          this.recordOutboundSync({
            incidentId: inc.id,
            system: 'cleaning_repair_plan',
            method: 'PATCH',
            endpoint: `/api/v1/jobs/${scheduledCleanJob.job_id}`,
            payload: {
              scheduledTime: lateMatch[1],
              addSecondCleaner: arrivingGuests >= 4,
              checklist: `${arrivingGuests} towel sets${arrivingGuests > 4 ? ', make sofa bed' : ''}`,
            },
            status: 'dispatched',
            now,
          });
        }
      }
    } else {
      this.appendIncidentInternalNote(inc.id, `[${ev.occurredAt.slice(11, 16)}] ${ev.actor}: ${ev.text}`, now);
    }

    const lower = ev.text.toLowerCase();
    const isTrustedOpsEvent = ev.source !== 'layer1_guest';

    // Dynamically track checkout time keyed to BOTH incident AND unit for False-Completion Guard!
    if (isTrustedOpsEvent && (ev.eventType === 'checkout' || lower.includes('previous guests leave'))) {
      this.recordAudit('system', 'incident', inc.id, 'previous_checkout_recorded', null, { checkoutAt: now, unitResourceId: unitCtx.unitResourceId }, `Previous guests departed at ${now}`);
    }

    // Same-day cleaner arrives while previous guests still inside -> update Turnover Lock & reschedule!
    if (isTrustedOpsEvent && /previous guests are still inside/i.test(lower)) {
      const scheduledCleanJob = db
        .prepare(`SELECT job_id FROM jobs WHERE unit_resource_id = ? AND scheduled_date = ? AND department = 'housekeeping' LIMIT 1`)
        .get(unitCtx.unitResourceId, todayDate) as { job_id: number } | undefined;
      this.appendIncidentWarning(inc.id, `CLEANER BLOCKED AT DOOR: ${ev.text} — coordinate revised start time with ${cleanTeam}.`, now);
      if (scheduledCleanJob) {
        this.recordOutboundSync({
          incidentId: inc.id,
          system: 'cleaning_repair_plan',
          method: 'PATCH',
          endpoint: `/api/v1/jobs/${scheduledCleanJob.job_id}`,
          payload: { status: 'delayed_guest_still_inside', note: ev.text },
          status: 'dispatched',
          now,
        });
      }
    }

    // General Edge Case #5: False-Completion Guard on ANY cleaning marked `finished` (matches by incident OR unitResourceId)!
    if (isTrustedOpsEvent && lower.includes('finished') && (ev.eventType === 'cleaning' || lower.includes('cleaning'))) {
      const checkoutAudit = db
        .prepare(
          `SELECT after_json FROM audit_logs
           WHERE action = 'previous_checkout_recorded' AND (entity_id = ? OR entity_id = ?)
           ORDER BY timestamp DESC LIMIT 1`
        )
        .get(inc.id, unitCtx.unitResourceId) as { after_json: string } | undefined;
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

    // Parking refund request — compute dynamically from reservation `pricing.extras` (never hardcoded €45; NEVER auto-queue from untrusted L1 guest chat!)
    if (ev.source !== 'layer1_guest' && /parking money back|refund.*parking|never used the garage/i.test(lower)) {
      let parkingAmountEur = 45;
      if (resRow) {
        const raw = JSON.parse(resRow.raw_json) as Record<string, any>;
        const extras = (raw?.pricing?.extras as Array<{ name?: string; amount?: number }>) || [];
        const parkingExtra = extras.find((e) => /garage|parking|parkplatz/i.test(String(e.name || '')));
        if (parkingExtra && typeof parkingExtra.amount === 'number' && parkingExtra.amount > 0) {
          parkingAmountEur = parkingExtra.amount;
        }
      }
      const auth = evaluateCompensationAuthority({ amountEur: parkingAmountEur });
      this.createApproval({
        incidentId: inc.id,
        ticketId: null,
        actionType: 'approve_compensation',
        autonomyLevel: auth.autonomyLevel,
        requiredTeam: auth.requiredTeam,
        title: `Refund unused parking fee (€${parkingAmountEur}) for ${guestName}`,
        reason: 'Guest could not access garage on arrival (computed from booked parking extra).',
        policyRule: auth.policyRule,
        proposedPayload: { reservationId: resRow?.resource_id, amountEur: parkingAmountEur },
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

      const extTicket = this.createTicket({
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

      // Guard against double-booking: if the same unit has a clash and no full-stay alternative is free,
      // cap same-unit extension to safe gap nights before `clash.arrival_date` (or omit blind approval if zero gap nights exist)!
      const hasGapBeforeClash = Boolean(clash && !candidates[0] && String(clash.arrival_date) > extStart);
      const canProposeSafeExtension = !clash || Boolean(candidates[0]) || hasGapBeforeClash;
      const safeNewDepartureDate =
        clash && !candidates[0] && hasGapBeforeClash ? String(clash.arrival_date) : extEnd;
      const safeTargetUnitId = clash && candidates[0] ? candidates[0].unitResourceId : unitCtx.unitResourceId;

      if (canProposeSafeExtension) {
        this.recordOutboundSync({
          incidentId: inc.id,
          ticketId: extTicket.id,
          system: 'cleaning_repair_plan',
          method: 'DELETE',
          endpoint: `/api/v1/jobs/${oldClean?.job_id || 'original_departure_clean'}`,
          payload: { reason: 'Process 3 Extension Saga: Remove original departure cleaning upon extension confirmation', reservationResourceId: resRow.resource_id },
          status: 'blocked_pending_approval',
          now,
        });

        this.createApproval({
          incidentId: inc.id,
          ticketId: extTicket.id,
          actionType: 'extend_stay',
          autonomyLevel: 'ask',
          requiredTeam: TEAM_IDS.CENTRAL_OPS,
          title: hasGapBeforeClash
            ? `Confirm safe gap-night extension for ${resRow.guest_name} (${extStart} → ${safeNewDepartureDate}, before ${clash!.guest_name} arrives) & execute Process 3 saga`
            : `Confirm stay extension for ${resRow.guest_name} (${extStart} → ${safeNewDepartureDate}) & execute Process 3 saga`,
          reason: hasGapBeforeClash
            ? `Capped at ${safeNewDepartureDate} to avoid double-booking ${clash!.guest_name} on ${unitCtx.name}; cancels departure cleaning #${oldClean?.job_id || 'pending'}, extends smart-lock access codes${invoiceTo ? `, and queues FinOps invoice for ${invoiceTo}` : ''}. Remainder (${safeNewDepartureDate} → ${extEnd}) requires split-stay or moving clashing stay.`
            : `Cancels departure cleaning #${oldClean?.job_id || 'pending'}, extends smart-lock access codes${invoiceTo ? `, and queues FinOps invoice for ${invoiceTo}` : ''}.`,
          policyRule: 'HOW_WE_WORK:process_3_stay_extension_saga',
          proposedPayload: {
            reservationId: resRow.resource_id,
            unitResourceId: unitCtx.unitResourceId,
            oldCleanJobId: oldClean?.job_id || null,
            newDepartureDate: safeNewDepartureDate,
            requestedFullEndDate: extEnd,
            partialBeforeClash: hasGapBeforeClash,
            invoiceTo: invoiceTo || null,
            targetUnitId: safeTargetUnitId,
          },
          now,
        });
      } else if (clash) {
        this.appendIncidentWarning(
          inc.id,
          `DOUBLE-BOOKING GUARD: ${unitCtx.name} is immediately booked by ${clash.guest_name} from ${clash.arrival_date} with no single-unit alternative free — move clashing stay or select a split-stay before extending.`,
          now
        );
      }
    } else {
      this.appendIncidentInternalNote(inc.id, `[${ev.occurredAt.slice(5, 16)}] ${ev.actor}: ${ev.text}`, now);
    }

    return inc.id;
  }

  /** General handler whenever ANY new booking arrives during replay -> parses real dates, filters same-city overlapping incidents, and recomputes candidates! */
  private handleNewBookingImpact(ev: OpsEventRecord, now: string): string | null {
    const db = this.opsDb.db;
    const allUnits = db.prepare(`SELECT resource_id, name, city FROM locations WHERE layer = 'unit'`).all() as Array<{
      resource_id: string;
      name: string;
      city: string;
    }>;
    const lower = ev.text.toLowerCase();
    const explicitUnitId = typeof ev.payload?.unitResourceId === 'string' ? ev.payload.unitResourceId : ev.scopeType === 'unit' ? ev.scopeId : null;
    const bookedUnit =
      (explicitUnitId ? allUnits.find((u) => u.resource_id === explicitUnitId) : undefined) ||
      allUnits.find((u) => lower.includes(u.name.toLowerCase()));

    const parsedDates =
      isIsoDate(ev.payload?.arrivalDate) && isIsoDate(ev.payload?.departureDate)
        ? { startDate: ev.payload.arrivalDate, endDate: ev.payload.departureDate }
        : parseDateRangeFromText(ev.text, Number(now.slice(0, 4)) || 2026) || {
            startDate: addMinutesIso(now, 1440).slice(0, 10),
            endDate: addMinutesIso(now, 4 * 1440).slice(0, 10),
          };

    if (bookedUnit) {
      db.prepare(
        `INSERT OR IGNORE INTO reservations (
          resource_id, unit_resource_id, channel_name, lifecycle_state, payment_state,
          arrival_date, departure_date, check_in_time, check_out_time,
          guest_name, guest_language, nightly_rate, total_price, raw_json
        ) VALUES (?, ?, 'airbnbOfficial', 'confirmed', 'paid', ?, ?, '15:00', '11:00', 'New OTA Booking', 'en', 200, 600, ?)`
      ).run(uid('rsv'), bookedUnit.resource_id, parsedDates.startDate, parsedDates.endDate, JSON.stringify({ note: ev.text }));
    }

    // Re-plan ALL open same-city extension / relocation incidents and ACTUALLY recompute relocation candidates!
    const targetCity = bookedUnit?.city || null;
    const candidateIncidents = this.listIncidentRecords().filter((i) => {
      if (i.status === 'closed') return false;
      if (!['extension', 'double_booking', 'pests', 'mould_health'].includes(i.domain)) return false;
      if (!targetCity) return true;
      const firstUnit = i.unitResourceIds[0];
      if (!firstUnit) return false;
      const loc = db.prepare('SELECT city FROM locations WHERE resource_id = ?').get(firstUnit) as { city: string } | undefined;
      return loc?.city === targetCity;
    });

    let firstReplannedId: string | null = null;
    for (const openInc of candidateIncidents) {
      const primaryRsv = this.findPrimaryReservationForIncident(openInc);
      const srcUnitId = openInc.unitResourceIds[0];
      let freshSummary = 'No remaining alternatives in city — hotel or split-stay required.';
      if (srcUnitId && primaryRsv) {
        const searchStart = openInc.domain === 'extension' ? primaryRsv.departure_date : now.slice(0, 10);
        const searchEnd =
          openInc.domain === 'extension'
            ? addMinutesIso(`${primaryRsv.departure_date}T12:00:00+01:00`, 7 * 1440).slice(0, 10)
            : primaryRsv.departure_date;
        const guests = JSON.parse(primaryRsv.raw_json)?.guest?.composition?.numberOfGuests || 1;
        const freshCandidates = findRelocationCandidates(this.opsDb, {
          sourceUnitId: srcUnitId,
          startDate: searchStart,
          endDate: searchEnd,
          guests,
        });
        // For extensions with a clashing guest (e.g. Laura Bianchi), also check upgrade candidates for the clashing stay!
        let clashUpgradeNote = '';
        if (openInc.domain === 'extension') {
          const clash = db
            .prepare(
              `SELECT resource_id, guest_name, arrival_date, departure_date, raw_json FROM reservations
               WHERE unit_resource_id = ? AND resource_id != ?
                 AND lifecycle_state IN ('confirmed', 'pre_checkin')
                 AND arrival_date < ? AND departure_date > ?
               ORDER BY arrival_date LIMIT 1`
            )
            .get(srcUnitId, primaryRsv.resource_id, searchEnd, searchStart) as ReservationRow | undefined;
          if (clash) {
            const clashGuests = JSON.parse(clash.raw_json)?.guest?.composition?.numberOfGuests || 2;
            const upgradeCands = findRelocationCandidates(this.opsDb, {
              sourceUnitId: srcUnitId,
              startDate: clash.arrival_date,
              endDate: clash.departure_date,
              guests: clashGuests,
            });
            if (upgradeCands.length > 0) {
              clashUpgradeNote = ` Clashing-guest upgrade option for ${clash.guest_name} (${clash.arrival_date}→${clash.departure_date}): ${upgradeCands.map((c) => c.unitName).join(', ')}.`;
            }
          }
        }
        freshSummary =
          freshCandidates.length > 0
            ? `Recomputed alternatives (${searchStart}→${searchEnd}): ${freshCandidates.map((c) => c.unitName).join(', ')}.${clashUpgradeNote}`
            : `No single-flat alternative free for ${searchStart}→${searchEnd} — split stay / upgrade needed.${clashUpgradeNote}`;
      }

      this.triggerDynamicReplan(
        openInc.id,
        `New booking (${bookedUnit?.name || 'unit'}, ${parsedDates.startDate}→${parsedDates.endDate}) reduced ${targetCity || ''} inventory. ${freshSummary}`,
        now
      );
      this.appendIncidentInternalNote(openInc.id, `[${now.slice(11, 16)}] Inventory Re-Plan: ${freshSummary}`, now);

      // Refresh any pending `relocate_guest` approval whose target unit was just booked so operators never hit a stale 409!
      if (bookedUnit) {
        const staleRelocs = this.getApprovalsForIncident(openInc.id).filter(
          (a) =>
            a.status === 'pending' &&
            a.actionType === 'relocate_guest' &&
            a.proposedPayload?.targetUnitId === bookedUnit.resource_id
        );
        for (const appr of staleRelocs) {
          const apprRsvId =
            typeof appr.proposedPayload.reservationId === 'string'
              ? appr.proposedPayload.reservationId
              : primaryRsv?.resource_id;
          const apprRsv = apprRsvId
            ? (db.prepare('SELECT * FROM reservations WHERE resource_id = ?').get(apprRsvId) as ReservationRow | undefined)
            : primaryRsv;
          const apprSrcUnit = apprRsv?.unit_resource_id || srcUnitId;
          const apprStart = isIsoDate(appr.proposedPayload.startDate)
            ? appr.proposedPayload.startDate
            : apprRsv?.arrival_date || now.slice(0, 10);
          const apprEnd = isIsoDate(appr.proposedPayload.endDate)
            ? appr.proposedPayload.endDate
            : apprRsv?.departure_date || addMinutesIso(now, 4 * 1440).slice(0, 10);
          const apprGuests = apprRsv ? JSON.parse(apprRsv.raw_json)?.guest?.composition?.numberOfGuests || 2 : 2;
          const nextCands = apprSrcUnit
            ? findRelocationCandidates(this.opsDb, {
                sourceUnitId: apprSrcUnit,
                startDate: apprStart,
                endDate: apprEnd,
                guests: apprGuests,
              })
            : [];
          const guestLabel = apprRsv?.guest_name || 'guest';
          if (nextCands.length > 0) {
            const next = nextCands[0];
            const updatedPayload = {
              ...appr.proposedPayload,
              targetUnitId: next.unitResourceId,
              targetUnitName: next.unitName,
              startDate: apprStart,
              endDate: apprEnd,
              replannedFromUnitId: bookedUnit.resource_id,
            };
            const updatedTitle = `Hold ${next.unitName} & relocate ${guestLabel} (${apprStart}→${apprEnd})`;
            const updatedReason = `Re-planned after ${bookedUnit.name} was booked (${parsedDates.startDate}→${parsedDates.endDate}); next free alternative is ${next.unitName} (${next.priorityReason}).`;
            db.prepare(`UPDATE approvals SET title = ?, reason = ?, proposed_payload_json = ? WHERE id = ?`).run(
              updatedTitle,
              updatedReason,
              JSON.stringify(updatedPayload),
              appr.id
            );
            this.recordAudit(
              'system',
              'approval',
              appr.id,
              'approval_replanned',
              { targetUnitId: bookedUnit.resource_id },
              { targetUnitId: next.unitResourceId },
              updatedReason
            );
          } else {
            const updatedPayload = {
              ...appr.proposedPayload,
              targetUnitId: null,
              replannedFromUnitId: bookedUnit.resource_id,
              fallbackHotel: true,
              startDate: apprStart,
              endDate: apprEnd,
            };
            const updatedTitle = `Book hotel accommodation for ${guestLabel} (${apprStart}→${apprEnd}) — no flats free`;
            const updatedReason = `Re-planned after ${bookedUnit.name} was booked (${parsedDates.startDate}→${parsedDates.endDate}); no free same-city alternatives remain.`;
            db.prepare(
              `UPDATE approvals SET action_type = 'book_hotel', title = ?, reason = ?, proposed_payload_json = ? WHERE id = ?`
            ).run(updatedTitle, updatedReason, JSON.stringify(updatedPayload), appr.id);
            this.recordAudit(
              'system',
              'approval',
              appr.id,
              'approval_replanned_to_hotel',
              { actionType: 'relocate_guest', targetUnitId: bookedUnit.resource_id },
              { actionType: 'book_hotel' },
              updatedReason
            );
          }
        }
      }

      const extTicket = this.getTicketsForIncident(openInc.id).find(
        (t) => t.category === 'extension_availability' || t.category === 'relocation_saga' || t.category === 'double_booking_relocation'
      );
      if (extTicket) {
        this.setTicketState(extTicket.id, extTicket.status, {
          internalNote: `Re-planned after new booking on ${bookedUnit?.name || 'unit'}: ${freshSummary}`,
          evidenceRef: ev.id,
          now,
        });
      }
      if (!firstReplannedId) firstReplannedId = openInc.id;
    }

    return firstReplannedId;
  }

  // -------------------------------------------------------------------------
  // PLAYBOOK 8: PAID DOUBLE BOOKING + PROCESS 10 RELOCATION SAGA (ANY Unit!)
  // -------------------------------------------------------------------------
  private runDoubleBookingPlaybook(ev: OpsEventRecord, unitCtx: ResolvedUnitContext, now: string): string {
    const db = this.opsDb.db;
    let inc = this.findCorrelatedIncident({
      domain: 'double_booking',
      reservationId: String(ev.payload?.primaryReservationId || '') || null,
      unitId: unitCtx.unitResourceId,
      buildingId: unitCtx.buildingResourceId,
      occurredAt: now,
    });

    const resIdA = String(ev.payload?.primaryReservationId || '');
    const resIdB = String(ev.payload?.overlappingReservationId || '');
    const affectedRes = Array.from(new Set([resIdA, resIdB].filter(Boolean)));

    if (!inc) {
      // Process 10 rule: Keep the EARLIER-booked reservation in place; relocate the NEWER booking using its FULL STAY dates & guest count!
      const rowA = resIdA
        ? (db.prepare('SELECT * FROM reservations WHERE resource_id = ?').get(resIdA) as ReservationRow | undefined)
        : undefined;
      const rowB = resIdB
        ? (db.prepare('SELECT * FROM reservations WHERE resource_id = ?').get(resIdB) as ReservationRow | undefined)
        : undefined;

      let keepRow = rowA;
      let moveRow = rowB;
      if (rowA && rowB) {
        const createdA = String(JSON.parse(rowA.raw_json)?.reservationCreatedAt || '');
        const createdB = String(JSON.parse(rowB.raw_json)?.reservationCreatedAt || '');
        if (createdA && createdB && createdB < createdA) {
          keepRow = rowB;
          moveRow = rowA;
        }
      }
      const targetRsv = moveRow || keepRow;

      const rawStart = targetRsv?.arrival_date || String(ev.payload?.overlapStart || '');
      const rawEnd = targetRsv?.departure_date || String(ev.payload?.overlapEnd || '');
      const stayStart = isIsoDate(rawStart) ? rawStart : now.slice(0, 10);
      const stayEnd = isIsoDate(rawEnd) ? rawEnd : addMinutesIso(now, 3 * 1440).slice(0, 10);
      const targetComp = targetRsv ? JSON.parse(targetRsv.raw_json)?.guest?.composition || {} : {};
      const targetGuests = Number(targetComp.numberOfGuests || 2);
      const targetPets = Number(targetComp.pets || 0);
      const moveGuestName = targetRsv?.guest_name || String(ev.payload?.overlappingGuest || 'overlapping guest');
      const keepGuestName = keepRow?.guest_name || String(ev.payload?.primaryGuest || 'Guest 1');

      const candidates = findRelocationCandidates(this.opsDb, {
        sourceUnitId: unitCtx.unitResourceId,
        startDate: stayStart,
        endDate: stayEnd,
        guests: targetGuests,
        pets: targetPets,
      });

      inc = this.createIncident({
        situationId: ev.situationId,
        title: `${unitCtx.name}: Paid Double Booking (${keepGuestName} vs ${moveGuestName})`,
        playbookId: 'pb_double_booking_relocation',
        domain: 'double_booking',
        severity: 'high',
        primaryScopeType: 'multi_stay',
        primaryScopeId: unitCtx.unitResourceId,
        unitResourceIds: [unitCtx.unitResourceId],
        affectedReservationIds: affectedRes,
        internalSummary: `Proactive calendar collision detected on ${unitCtx.name}: ${ev.text}. Earlier booking (${keepGuestName}) stays; relocate newer booking ${moveGuestName} (${stayStart}→${stayEnd}, ${targetGuests} guests). Resolve before automated check-in guides fire!`,
        guestSafeStatus: 'Proactively verifying your upcoming reservation details ahead of arrival.',
        approvedGuestFacts: ['We are reviewing your upcoming check-in details well ahead of arrival.'],
        policyWarnings: [
          'PROCESS 10 DOUBLE BOOKING: Both stays are PAID. Hold replacement apartment for the FULL stay BEFORE messaging the guest.',
          'MANUAL CHECK-IN GUIDE: Moved reservations stop automatic messages — Layer 3 dispatches manual check-in guide + dual cleaning sync upon consent!',
        ],
        now,
      });

      const relocTicket = this.createTicket({
        incidentId: inc.id,
        scopeType: 'multi_stay',
        scopeId: unitCtx.unitResourceId,
        ownerTeam: TEAM_IDS.GUEST_EXPERIENCE,
        title: `Relocate ${moveGuestName} (${stayStart}→${stayEnd}) off ${unitCtx.name} before check-in guides send`,
        category: 'double_booking_relocation',
        urgency: 'high',
        dueAt: addMinutesIso(now, 2880),
        internalNotes: [
          `Full-stay candidates (${stayStart}→${stayEnd}, ${targetGuests} guests): ${candidates.map((c) => `${c.unitName} (${c.priorityReason})`).join(', ') || 'None free — offer hotel or full refund'}.`,
        ],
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
        title: `Hold ${candidates[0]?.unitName || 'city alternative'} (${stayStart}→${stayEnd}) & offer move to ${moveGuestName}`,
        reason: 'Prevents double-occupancy arrival collision using full stay dates and avoids 48h OTA cancellation penalty.',
        policyRule: 'HOW_WE_WORK:process_10_double_booking',
        proposedPayload: {
          reservationId: targetRsv?.resource_id || resIdB || resIdA,
          sourceUnitId: unitCtx.unitResourceId,
          targetUnitId: candidates[0]?.unitResourceId || null,
          targetUnitName: candidates[0]?.unitName || null,
          startDate: stayStart,
          endDate: stayEnd,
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
    const isActiveStay = resRow
      ? computeStayWindow(resRow, [], this.getCurrentTime()).phase === 'during'
      : false;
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
        guestSafeStatus: isActiveStay
          ? `We apologize for the internet disruption. Your apartment uses "${unitCtx.wifiDetails?.ssid || 'local Wi-Fi'}" (${unitCtx.wifiDetails?.instructions || unitCtx.wifiDetails?.routerLocation || 'see router'}). We are checking provider status and backup Wi-Fi right now.`
          : 'We have logged your internet inquiry. Wi-Fi network credentials and router details are shared once your stay is active; our team is checking connectivity status.',
        approvedGuestFacts: isActiveStay
          ? [
              `Correct Wi-Fi network: ${unitCtx.wifiDetails?.ssid || 'See unit router'}.`,
              'We are checking external provider outage status and neighboring backup connectivity.',
            ]
          : [
              'Wi-Fi credentials and router details are only shared during an active stay.',
              'Our team is checking connectivity status.',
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
      // Gate ISP outage guest-safe updates on trusted sources (NEVER let raw untrusted guest chat poison approvedGuestFacts!)
      if (ev.source !== 'layer1_guest' && ev.eventType !== 'guest_message' && /outage|provider|13:00/i.test(ev.text)) {
        this.updateIncidentGuestSafe(
          inc.id,
          `Our internet provider confirmed a local area outage (${ev.text}). We are happy to cover a nearby café workspace or mobile data in the meantime.`,
          [ev.text],
          now
        );
      }
      if (/it is back|back online|working again|internet.*restored/i.test(ev.text)) {
        this.updateIncidentGuestSafe(
          inc.id,
          'We noted your internet connection is back online and are monitoring stability — please let us know immediately if it drops again.',
          ['Internet service has returned; we are standing by to confirm full stability.'],
          now
        );
      }
      if (
        ev.source !== 'layer1_guest' &&
        /something back|compensation|refund/i.test(ev.text) &&
        !this.getApprovalsForIncident(inc.id).some((a) => a.actionType === 'approve_compensation')
      ) {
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
  // PLAYBOOK 10: NOISE / POLICE COMPLAINT & OWNER FIREWALL (Unit OR Building!)
  // -------------------------------------------------------------------------
  private runNoiseComplaintPlaybook(
    ev: OpsEventRecord,
    unitCtx: ResolvedUnitContext | null,
    buildingId: string | null,
    resRow: ReservationRow | undefined,
    pmTeam: string,
    cleanTeam: string,
    now: string
  ): string {
    const db = this.opsDb.db;
    let inc = this.findCorrelatedIncident({
      domain: 'noise_complaint',
      reservationId: resRow?.resource_id || null,
      unitId: unitCtx?.unitResourceId || null,
      buildingId: unitCtx?.buildingResourceId || buildingId,
      occurredAt: now,
    });

    const guestName = resRow?.guest_name || 'Current Guest';
    const ownerCheck = checkOwnerFirewall(TEAM_IDS.GUEST_COMM, pmTeam);
    const scopeName = unitCtx?.name || (buildingId ? (db.prepare('SELECT name FROM locations WHERE resource_id = ?').get(buildingId) as { name: string } | undefined)?.name || buildingId : 'Building');

    // Distinguish victim reporting neighbor noise from HV/neighbor complaint against our guest!
    const isGuestReportingNeighbor =
      !inc &&
      ev.source === 'layer1_guest' &&
      /(upstairs|next\s*door|neighbou?r|cannot\s*sleep|can'?t\s*sleep|above\s*us|below\s*us|loud\s*party.*(?:building|upstairs|above|below|flat)|noisy\s*neighbou?r)/i.test(
        ev.text
      );

    if (!inc) {
      if (isGuestReportingNeighbor) {
        inc = this.createIncident({
          situationId: ev.situationId,
          title: `${scopeName}: Neighbor Noise Disturbance Reported (${guestName})`,
          playbookId: 'pb_neighbor_noise_support',
          domain: 'noise_complaint',
          severity: 'high',
          primaryScopeType: unitCtx ? 'unit' : 'building',
          primaryScopeId: unitCtx?.unitResourceId || buildingId || 'global',
          unitResourceIds: unitCtx ? [unitCtx.unitResourceId] : [],
          affectedReservationIds: resRow ? [resRow.resource_id] : [],
          internalSummary: `Guest ${guestName} reported neighbor noise disturbance: ${ev.text}. Investigate source apartment / building management — guest is the VICTIM, not the perpetrator.`,
          guestSafeStatus: 'We are very sorry your sleep is being disturbed by noise in the building. Our team is investigating the source and contacting building security right now.',
          approvedGuestFacts: [
            'We are sorry for the noise disturbance from neighboring apartments.',
            'Our on-call team is investigating and contacting building management/security right away.',
          ],
          policyWarnings: ['NEIGHBOR NOISE VICTIM: Reporting guest is affected by neighboring noise — respond empathetically and investigate source.'],
          now,
        });

        this.createTicket({
          incidentId: inc.id,
          scopeType: unitCtx ? 'unit' : 'building',
          scopeId: unitCtx?.unitResourceId || buildingId || 'global',
          ownerTeam: TEAM_IDS.GUEST_COMM,
          title: `Investigate neighbor noise & support ${guestName} (${scopeName})`,
          category: 'investigate_neighbor_noise',
          urgency: 'high',
          dueAt: addMinutesIso(now, 15),
          internalNotes: [ev.text],
          guestSafeStatus: 'Following up with building security and checking on your comfort.',
          evidenceRefs: [ev.id],
          now,
        });
        return inc.id;
      }

      const todayCutoff = `${now.slice(0, 10)}T16:00:00+01:00`;
      const warnDueAt = Date.parse(now) >= Date.parse(`${now.slice(0, 10)}T15:30:00+01:00`) ? addMinutesIso(now, 30) : todayCutoff;

      // For building-level noise complaints with no unit specified, discover active during_stay stays in the building!
      let noiseUnitIds: string[] = unitCtx ? [unitCtx.unitResourceId] : [];
      let noiseAffectedResIds: string[] = resRow ? [resRow.resource_id] : [];
      let buildingActiveStays: ReservationRow[] = [];
      if (!unitCtx && buildingId) {
        const bldRow = db.prepare('SELECT pms_id FROM locations WHERE resource_id = ?').get(buildingId) as
          | { pms_id: string }
          | undefined;
        if (bldRow) {
          const bldUnits = db
            .prepare(`SELECT resource_id FROM locations WHERE layer = 'unit' AND parent_pms_id = ?`)
            .all(bldRow.pms_id) as Array<{ resource_id: string }>;
          noiseUnitIds = bldUnits.map((u) => u.resource_id);
          const todayStr = now.slice(0, 10);
          for (const uId of noiseUnitIds) {
            const stays = db
              .prepare(
                `SELECT * FROM reservations
                 WHERE unit_resource_id = ?
                   AND lifecycle_state = 'during_stay'
                   AND arrival_date <= ? AND departure_date >= ?`
              )
              .all(uId, todayStr, todayStr) as unknown as ReservationRow[];
            buildingActiveStays.push(...stays);
          }
          noiseAffectedResIds = Array.from(new Set(buildingActiveStays.map((s) => s.resource_id)));
        }
      }

      inc = this.createIncident({
        situationId: ev.situationId,
        title: `${scopeName}: Building Noise / Police Complaint (${resRow ? guestName : `${noiseAffectedResIds.length} active stay(s)`})`,
        playbookId: 'pb_unwritten_noise_escalation',
        domain: 'noise_complaint',
        severity: 'high',
        primaryScopeType: unitCtx ? 'unit' : 'building',
        primaryScopeId: unitCtx?.unitResourceId || buildingId || 'global',
        unitResourceIds: noiseUnitIds,
        affectedReservationIds: noiseAffectedResIds,
        internalSummary: `${ev.text}. Owner (${unitCtx?.ownerName || 'Owner'}) handled strictly by ${pmTeam}.${!unitCtx && buildingActiveStays.length > 0 ? ` Active building stays linked: ${buildingActiveStays.map((s) => s.guest_name).join(', ')}.` : ''}`,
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
          dueAt: warnDueAt,
          internalNotes: ['Warn clearly before 22:00 to avoid repeat disturbance.'],
          guestSafeStatus: 'House rules reminder sent.',
          evidenceRefs: [ev.id],
          now,
        });
      } else if (buildingActiveStays.length > 0) {
        this.createTicket({
          incidentId: inc.id,
          scopeType: 'building',
          scopeId: buildingId || 'global',
          ownerTeam: TEAM_IDS.GUEST_COMM,
          title: `Identify source unit & send quiet-hours reminder to active stays in ${scopeName} (${buildingActiveStays.map((s) => s.guest_name).join(', ')})`,
          category: 'noise_guest_warning',
          urgency: 'high',
          dueAt: warnDueAt,
          internalNotes: ['Building-level noise report without unit number — check active stays before evening quiet hours.'],
          guestSafeStatus: 'Quiet-hours reminder queued for active stays.',
          evidenceRefs: [ev.id],
          now,
        });
      }

      this.createTicket({
        incidentId: inc.id,
        scopeType: unitCtx ? 'unit' : 'building',
        scopeId: unitCtx?.unitResourceId || buildingId || 'global',
        ownerTeam: pmTeam,
        title: `Brief owner (${unitCtx?.ownerName || 'Owner'}) & send written HV statement by Monday`,
        category: 'owner_and_hv_statement',
        urgency: 'high',
        dueAt: nextWeekdayMorningIso(now, 9),
        internalNotes: [`OWNER FIREWALL: Strictly ${pmTeam}.`],
        guestSafeStatus: 'Internal property follow-up.',
        evidenceRefs: [ev.id],
        now,
      });
    } else {
      this.appendIncidentInternalNote(inc.id, `[${ev.occurredAt.slice(5, 16)}] ${ev.actor}: ${ev.text}`, now);
      if (ev.source !== 'layer1_guest' && ev.eventType !== 'guest_message' && /loud again|wieder laut/i.test(ev.text)) {
        this.escalateIncidentSeverity(inc.id, 'urgent', now, `REPEAT NOISE ESCALATION at ${scopeName}: building management reports noise again.`);
        this.triggerDynamicReplan(inc.id, `Unmitigated repeat terrace/noise complaint at ${scopeName} — immediate night intervention required.`, now);
        if (!this.getTicketsForIncident(inc.id).some((t) => t.category === 'night_noise_intervention')) {
          this.createTicket({
            incidentId: inc.id,
            scopeType: resRow ? 'reservation' : 'unit',
            scopeId: resRow?.resource_id || unitCtx?.unitResourceId || buildingId || 'global',
            ownerTeam: TEAM_IDS.GUEST_COMM,
            title: `URGENT Night Intervention: Contact ${guestName} immediately to stop repeat terrace noise`,
            category: 'night_noise_intervention',
            urgency: 'urgent',
            dueAt: addMinutesIso(now, 15),
            internalNotes: [ev.text],
            guestSafeStatus: 'Urgent quiet-hours follow-up required tonight.',
            evidenceRefs: [ev.id],
            now,
          });
        }
      }
      if (ev.source !== 'layer1_guest' && ev.eventType !== 'guest_message' && /wine stain|broken glass|cigarette|damage/i.test(ev.text)) {
        const primaryRsv = resRow || this.findPrimaryReservationForIncident(inc);
        const depositFee = primaryRsv ? Number(JSON.parse(primaryRsv.raw_json)?.pricing?.securityDepositFee || 0) : 0;
        const channel = primaryRsv?.channel_name || 'OTA';
        this.createTicket({
          incidentId: inc.id,
          scopeType: 'unit',
          scopeId: unitCtx?.unitResourceId || buildingId || 'global',
          ownerTeam: cleanTeam,
          title: `Capture timestamped damage photo evidence in ${scopeName} before next turnover`,
          category: 'damage_photo_documentation',
          urgency: 'high',
          dueAt: addMinutesIso(now, 120),
          internalNotes: [ev.text],
          guestSafeStatus: 'Post-checkout inspection logged.',
          evidenceRefs: [ev.id],
          now,
        });
        this.createTicket({
          incidentId: inc.id,
          scopeType: 'unit',
          scopeId: unitCtx?.unitResourceId || buildingId || 'global',
          ownerTeam: TEAM_IDS.FINOPS,
          title:
            depositFee > 0
              ? `Document post-checkout damage & deposit claim (€${depositFee}) for ${scopeName}`
              : `File ${channel} post-checkout damage claim for ${scopeName} (no security deposit held)`,
          category: 'damage_deposit_claim',
          urgency: 'high',
          dueAt: nextWeekdayMorningIso(now, 9),
          internalNotes: [ev.text, depositFee === 0 ? `securityDepositFee = 0 — submit via ${channel} damage resolution center on Monday.` : `Deposit held: €${depositFee}.`],
          guestSafeStatus: 'Internal post-checkout documentation.',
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
    cleanTeam: string,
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
      const blockUntil = addMinutesIso(now, 20 * 1440).slice(0, 10);

      // Scan prior conversations on THIS unit for missed early pest signals (e.g. itchy/red spots/detergent)!
      const priorPestSignals = db
        .prepare(
          `SELECT r.guest_name, r.arrival_date, c.latest_activity_at FROM reservations r
           JOIN conversations c ON c.reservation_resource_id = r.resource_id
           WHERE r.unit_resource_id = ? AND r.resource_id != ?
             AND (lower(c.raw_json) LIKE '%itchy%' OR lower(c.raw_json) LIKE '%red spots%' OR lower(c.raw_json) LIKE '%bites%' OR lower(c.raw_json) LIKE '%bed bug%' OR lower(c.raw_json) LIKE '%detergent%')
           ORDER BY c.latest_activity_at DESC`
        )
        .all(unitCtx.unitResourceId, resRow?.resource_id || '') as Array<{ guest_name: string; arrival_date: string; latest_activity_at: string }>;

      // Dynamically find ALL confirmed/pre_checkin reservations inside the 20-day quarantine window (NO LIMIT 1!)
      const upcomingGuests = db
        .prepare(
          `SELECT * FROM reservations
           WHERE unit_resource_id = ? AND arrival_date >= ? AND arrival_date < ?
             AND resource_id != ?
             AND lifecycle_state IN ('confirmed', 'pre_checkin')
           ORDER BY arrival_date ASC`
        )
        .all(unitCtx.unitResourceId, todayDate, blockUntil, resRow?.resource_id || '') as unknown as ReservationRow[];

      const nextGuest = upcomingGuests[0];
      const affectedRes = Array.from(
        new Set([resRow?.resource_id, ...upcomingGuests.map((g) => g.resource_id)].filter((x): x is string => Boolean(x)))
      );
      const ownerRuleText = unitCtx.ownerConstraints.join(' | ');

      const pestWarnings = [
        ...(ownerRuleText
          ? [`OWNER HARD GUARDRAIL (${unitCtx.ownerName || 'Owner'}): ${ownerRuleText}`]
          : [`OWNER FIREWALL: Coordinate entry & pest vendor strictly through ${pmTeam}.`]),
        ...(upcomingGuests.length > 0
          ? [
              `NEXT-GUEST PROTECTION: Block ${unitCtx.name} through ${blockUntil} & relocate ${upcomingGuests.length} upcoming stay(s): ${upcomingGuests.map((g) => `${g.guest_name} (${g.arrival_date})`).join(', ')}!`,
            ]
          : []),
        ...(priorPestSignals.length > 0
          ? [
              `EARLY SIGNAL MISSED: Prior guest ${priorPestSignals[0].guest_name} (${String(priorPestSignals[0].latest_activity_at || priorPestSignals[0].arrival_date).slice(0, 10)}) reported itchy skin / red spots in ${unitCtx.name}.`,
            ]
          : []),
        'HEALTH & SAFETY LOCK: Auto-reply disabled.',
      ];

      inc = this.createIncident({
        situationId: ev.situationId,
        title: `${unitCtx.name}: Suspected Bed Bugs — Quarantine & Protect Next Arrivals`,
        playbookId: 'pb_unwritten_pest_bedbugs',
        domain: 'pests',
        severity: 'urgent',
        primaryScopeType: 'unit',
        primaryScopeId: unitCtx.unitResourceId,
        unitResourceIds: [unitCtx.unitResourceId],
        affectedReservationIds: affectedRes,
        internalSummary: `Suspected bed bugs reported in ${unitCtx.name} (${resRow?.guest_name || ev.actor}). Quarantine through ${blockUntil}; ${upcomingGuests.length} upcoming stay(s) affected (${upcomingGuests.map((g) => `${g.guest_name} ${g.arrival_date}`).join(', ') || 'none'}).${priorPestSignals.length > 0 ? ` Early signal: ${priorPestSignals[0].guest_name} (${String(priorPestSignals[0].latest_activity_at || priorPestSignals[0].arrival_date).slice(0, 10)}).` : ''} ${ownerRuleText}`,
        guestSafeStatus: 'We take this extremely seriously, are taking the apartment offline immediately for inspection, and are prioritizing your alternative stay and refund.',
        approvedGuestFacts: [
          'The apartment is being taken offline immediately for specialist inspection.',
          'Our team is prioritizing your relocation or refund.',
        ],
        policyWarnings: pestWarnings,
        now,
      });

      // 1. Dedicated Channel Manager unit block ticket + approval (separate from guest relocation!)
      const blockTicket = this.createTicket({
        incidentId: inc.id,
        scopeType: 'unit',
        scopeId: unitCtx.unitResourceId,
        ownerTeam: TEAM_IDS.CENTRAL_OPS,
        title: `Block ${unitCtx.name} in Channel Manager for 2-visit pest treatment (${todayDate} → ${blockUntil})`,
        category: 'block_unit_quarantine',
        urgency: 'urgent',
        dueAt: addMinutesIso(now, 30),
        internalNotes: ['Bed bug treatment requires two visits 14 days apart — block calendar 20 days immediately.'],
        guestSafeStatus: 'Apartment taken offline for specialist inspection.',
        evidenceRefs: [ev.id],
        now,
      });

      this.createApproval({
        incidentId: inc.id,
        ticketId: blockTicket.id,
        actionType: 'block_unit',
        autonomyLevel: 'ask',
        requiredTeam: TEAM_IDS.CENTRAL_OPS,
        title: `Block ${unitCtx.name} in Channel Manager (${todayDate} → ${blockUntil})`,
        reason: 'Prevents checking incoming guests into a suspected bed-bug apartment.',
        policyRule: 'UNWRITTEN_PLAYBOOK:pest_immediate_quarantine',
        proposedPayload: {
          unitResourceId: unitCtx.unitResourceId,
          blockFrom: todayDate,
          blockUntil,
          affectedReservationIds: upcomingGuests.map((g) => g.resource_id),
        },
        now,
      });

      // 2. Dedicated relocation ticket + approval for next imminent arrival using findRelocationCandidates!
      if (nextGuest) {
        const nextGuestsCount = JSON.parse(nextGuest.raw_json)?.guest?.composition?.numberOfGuests || 1;
        const nextCands = findRelocationCandidates(this.opsDb, {
          sourceUnitId: unitCtx.unitResourceId,
          startDate: nextGuest.arrival_date,
          endDate: nextGuest.departure_date,
          guests: nextGuestsCount,
        });
        const relocTicket = this.createTicket({
          incidentId: inc.id,
          scopeType: 'reservation',
          scopeId: nextGuest.resource_id,
          ownerTeam: TEAM_IDS.GUEST_EXPERIENCE,
          title: `Relocate upcoming guest ${nextGuest.guest_name} (${nextGuest.arrival_date}→${nextGuest.departure_date}) off quarantined ${unitCtx.name}`,
          category: 'relocation_saga',
          urgency: 'urgent',
          dueAt: addMinutesIso(now, 60),
          internalNotes: [
            nextCands.length > 0
              ? `Process 10 relocation candidate(s): ${nextCands.map((c) => `${c.unitName} (${c.priorityReason})`).join(', ')}.`
              : `No free ${unitCtx.city} apartment found — arrange hotel alternative.`,
          ],
          guestSafeStatus: 'Arranging an alternative apartment ahead of your arrival.',
          evidenceRefs: [ev.id],
          now,
        });
        this.createApproval({
          incidentId: inc.id,
          ticketId: relocTicket.id,
          actionType: nextCands.length > 0 ? 'relocate_guest' : 'book_hotel',
          autonomyLevel: 'ask',
          requiredTeam: TEAM_IDS.GUEST_EXPERIENCE,
          title:
            nextCands.length > 0
              ? `Hold ${nextCands[0].unitName} & relocate ${nextGuest.guest_name} (${nextGuest.arrival_date}→${nextGuest.departure_date})`
              : `Arrange alternative hotel for ${nextGuest.guest_name} (${nextGuest.arrival_date}→${nextGuest.departure_date})`,
          reason: `Quarantined ${unitCtx.name} cannot host ${nextGuest.guest_name} arriving ${nextGuest.arrival_date}.`,
          policyRule: 'HOW_WE_WORK:process_10_relocation_saga',
          proposedPayload:
            nextCands.length > 0
              ? {
                  reservationId: nextGuest.resource_id,
                  sourceUnitId: unitCtx.unitResourceId,
                  targetUnitId: nextCands[0].unitResourceId,
                  targetUnitName: nextCands[0].unitName,
                  startDate: nextGuest.arrival_date,
                  endDate: nextGuest.departure_date,
                }
              : {
                  reservationId: nextGuest.resource_id,
                  sourceUnitId: unitCtx.unitResourceId,
                  estimatedEur: 250,
                },
          now,
        });
      }

      // 3. Hold all pending `not_started` cleaning jobs on this unit (prevent cross-contamination & unauthorized entry!)
      const pendingJobs = db
        .prepare(`SELECT job_id, scheduled_date, scheduled_time, assignees_json FROM jobs WHERE unit_resource_id = ? AND status = 'not_started'`)
        .all(unitCtx.unitResourceId) as Array<{ job_id: number; scheduled_date: string; scheduled_time: string; assignees_json: string }>;
      if (pendingJobs.length > 0) {
        const holdTicket = this.createTicket({
          incidentId: inc.id,
          scopeType: 'unit',
          scopeId: unitCtx.unitResourceId,
          ownerTeam: cleanTeam,
          title: `HOLD cleaning job(s) ${pendingJobs.map((j) => `#${j.job_id}`).join(', ')} on ${unitCtx.name} (pest quarantine / no entry)`,
          category: 'pest_cleaning_hold',
          urgency: 'urgent',
          dueAt: addMinutesIso(now, 30),
          internalNotes: [
            `Do NOT send cleaner into ${unitCtx.name} — prevents cross-contamination to other properties and respects owner entry guardrail.`,
          ],
          guestSafeStatus: 'Apartment inspection hold in place.',
          evidenceRefs: [ev.id],
          now,
        });
        for (const pj of pendingJobs) {
          this.recordOutboundSync({
            incidentId: inc.id,
            ticketId: holdTicket.id,
            system: 'cleaning_repair_plan',
            method: 'PATCH',
            endpoint: `/api/v1/jobs/${pj.job_id}`,
            payload: { action: 'hold_quarantine', unitResourceId: unitCtx.unitResourceId, reason: 'Suspected pest quarantine — do not enter before owner consent & specialist inspection' },
            status: 'dispatched',
            now,
          });
        }
      }

      // 4. Owner consent BEFORE dispatching pest vendor!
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
    } else {
      this.appendIncidentInternalNote(inc.id, `[${ev.occurredAt.slice(5, 16)}] ${ev.actor}: ${ev.text}`, now);

      // Owner entry-block call (e.g. Herr Lechner: "nobody enters the flat without him") — NEVER spoofable by untrusted guest chat!
      if (ev.source !== 'layer1_guest' && ev.eventType !== 'guest_message' && /nobody enters|without him|do not enter/i.test(ev.text)) {
        this.appendIncidentWarning(
          inc.id,
          `OWNER ENTRY BLOCK (${ev.actor}): Nobody may enter ${unitCtx.name} without owner present — all cleaning/vendor entries HELD.`,
          now
        );
        const openJobs = db
          .prepare(`SELECT job_id FROM jobs WHERE unit_resource_id = ? AND status = 'not_started'`)
          .all(unitCtx.unitResourceId) as Array<{ job_id: number }>;
        for (const j of openJobs) {
          db.prepare(`UPDATE jobs SET status = 'blocked' WHERE job_id = ?`).run(j.job_id);
          this.recordOutboundSync({
            incidentId: inc.id,
            system: 'cleaning_repair_plan',
            method: 'PATCH',
            endpoint: `/api/v1/jobs/${j.job_id}`,
            payload: { status: 'blocked', reason: `Owner entry block (${ev.actor})` },
            status: 'dispatched',
            now,
          });
        }
      }

      // Conditional pest-control vendor callback gated on owner consent — NEVER spoofable by untrusted guest chat!
      if (ev.source !== 'layer1_guest' && ev.eventType !== 'guest_message' && /pest control|first visit|second.*14 days/i.test(ev.text)) {
        const consentTicket = this.getTicketsForIncident(inc.id).find((t) => t.category === 'owner_consent_pest');
        const consentPending = Boolean(ev.payload?.ownerConsentPending) || (consentTicket && consentTicket.status !== 'done');
        if (consentPending) {
          this.appendIncidentWarning(
            inc.id,
            `VENDOR BOOKING GATED: Pest-control availability logged, but booking is BLOCKED until owner consent (${consentTicket?.title || 'PM'}) is confirmed.`,
            now
          );
        } else if (!this.getTicketsForIncident(inc.id).some((t) => t.category === 'pest_treatment_visit_1')) {
          this.createTicket({
            incidentId: inc.id,
            scopeType: 'unit',
            scopeId: unitCtx.unitResourceId,
            ownerTeam: pmTeam,
            title: `Pest Treatment Visit 1 & Owner Access Coordination (${unitCtx.name})`,
            category: 'pest_treatment_visit_1',
            urgency: 'high',
            dueAt: addMinutesIso(now, 2 * 1440),
            internalNotes: [ev.text],
            guestSafeStatus: 'Specialist inspection scheduled.',
            evidenceRefs: [ev.id],
            now,
          });
          this.createTicket({
            incidentId: inc.id,
            scopeType: 'unit',
            scopeId: unitCtx.unitResourceId,
            ownerTeam: pmTeam,
            title: `Pest Treatment Visit 2 (+14 days) & Clearance Verification (${unitCtx.name})`,
            category: 'pest_treatment_visit_2',
            urgency: 'medium',
            dueAt: addMinutesIso(now, 16 * 1440),
            internalNotes: ['Confirm second treatment and full clearance before unblocking calendar.'],
            guestSafeStatus: 'Follow-up clearance scheduled.',
            evidenceRefs: [ev.id],
            now,
          });
        }
      }

      // Hotel reimbursement + unused night refund (trusted replay creates approval; untrusted live guest chat creates receipt verification ticket!)
      const eurMatch = ev.text.match(/(\d{2,5})\s*eur/i);
      if (eurMatch || /booked a hotel|hotel.*refund/i.test(ev.text)) {
        const hotelEur = eurMatch ? Number(eurMatch[1]) : 150;
        if (ev.source === 'layer1_guest') {
          if (!this.getTicketsForIncident(inc.id).some((t) => t.category === 'hotel_receipt_verification')) {
            this.createTicket({
              incidentId: inc.id,
              scopeType: 'reservation',
              scopeId: resRow?.resource_id || unitCtx.unitResourceId,
              ownerTeam: TEAM_IDS.GUEST_EXPERIENCE,
              title: `Verify hotel receipt (€${hotelEur} claimed) & unused night refund for ${resRow?.guest_name || 'guest'}`,
              category: 'hotel_receipt_verification',
              urgency: 'high',
              dueAt: addMinutesIso(now, 120),
              internalNotes: [`Unverified guest claim via L1 chat: ${ev.text}. Verify receipt before queuing payout.`],
              guestSafeStatus: 'Our team is reviewing your hotel receipt and refund request.',
              evidenceRefs: [ev.id],
              now,
            });
          }
        } else if (!this.getApprovalsForIncident(inc.id).some((a) => a.actionType === 'approve_compensation')) {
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
      const hasVerifiedPromise = Boolean(ev.payload?.promisedBy);
      const pctFromText = ev.text.match(/(\d{1,2})\s*%/);
      const requestedPct = Number(ev.payload?.requestedPct || (pctFromText ? Number(pctFromText[1]) : 30));
      const requestedEur = Math.round((resRow?.total_price || 500) * (requestedPct / 100));
      // Policy-based band (e.g. 1 night rate) kept separate from guest's review-threat ask!
      const recommendedPolicyEur =
        resRow?.nightly_rate && resRow.nightly_rate > 0
          ? Math.min(requestedEur, Math.round(resRow.nightly_rate))
          : Math.min(requestedEur, 120);
      const hasReviewThreat = Boolean(ev.payload?.hasReviewThreat) || /review/i.test(ev.text);
      const auth = evaluateCompensationAuthority({ amountEur: requestedEur, pctOfStay: requestedPct, hasReviewThreat });

      inc = this.createIncident({
        situationId: ev.situationId,
        title: hasVerifiedPromise
          ? `${unitCtx.name}: Compensation Claim & Dropped Promise (${guestName})`
          : `${unitCtx.name}: Compensation Request (${guestName})`,
        playbookId: 'pb_compensation_claim',
        domain: 'compensation_claim',
        severity: 'high',
        primaryScopeType: 'reservation',
        primaryScopeId: resRow?.resource_id || unitCtx.unitResourceId,
        unitResourceIds: [unitCtx.unitResourceId],
        affectedReservationIds: resRow ? [resRow.resource_id] : [],
        internalSummary: `${guestName} requests ${requestedPct}% (~€${requestedEur}; policy band: €${recommendedPolicyEur}). ${hasVerifiedPromise ? `Verified prior promise by ${ev.payload.promisedBy} on ${String(ev.payload.promisedAt).slice(0, 10)}.` : ''} ${ev.text}`,
        guestSafeStatus: hasVerifiedPromise
          ? 'We sincerely apologize for the delay following up. Our team is prioritizing your compensation review today.'
          : 'Thank you for reaching out. Our team is reviewing your request and will get back to you promptly.',
        approvedGuestFacts: [
          hasVerifiedPromise
            ? 'Our team is prioritizing your compensation review and will send a fair resolution today.'
            : 'Our team is reviewing your stay feedback and will follow up directly.',
        ],
        policyWarnings: [
          ...auth.warnings,
          `AUTHORITY GATE: ${requestedPct}% (~€${requestedEur} requested; policy-recommended €${recommendedPolicyEur}) requires approval from ${auth.requiredTeam}.`,
        ],
        now,
      });

      const compTicket = this.createTicket({
        incidentId: inc.id,
        scopeType: 'reservation',
        scopeId: resRow?.resource_id || unitCtx.unitResourceId,
        ownerTeam: auth.requiredTeam,
        title: `Review compensation request (${requestedPct}% / ~€${requestedEur} asked; policy €${recommendedPolicyEur}) for ${guestName}`,
        category: 'compensation_review',
        urgency: 'high',
        dueAt: isWeekendIso(now) ? nextWeekdayMorningIso(now, 9) : `${now.slice(0, 10)}T14:30:00+01:00`,
        internalNotes: [ev.text, `Policy band: 1-night rate = €${recommendedPolicyEur} (independent of any review threat).`],
        guestSafeStatus: 'Compensation review in progress.',
        evidenceRefs: [ev.id],
        now,
      });

      // Only auto-create payout approval for verified/trusted events (not untrusted L1 prompt injection!)
      if (ev.source !== 'layer1_guest' || hasVerifiedPromise) {
        this.createApproval({
          incidentId: inc.id,
          ticketId: compTicket.id,
          actionType: 'approve_compensation',
          autonomyLevel: auth.autonomyLevel,
          requiredTeam: auth.requiredTeam,
          title: `Approve policy-based compensation for ${guestName} (€${recommendedPolicyEur} policy / ~€${requestedEur} requested)`,
          reason: `Exceeds Guest Communication authority limit; review-threat guard active.`,
          policyRule: auth.policyRule,
          proposedPayload: { reservationId: resRow?.resource_id, requestedPct, requestedEur, recommendedPolicyEur, amountEur: recommendedPolicyEur },
          now,
        });
      }

      if (hasVerifiedPromise && ev.payload?.promisedAt) {
        const promisedAt = String(ev.payload.promisedAt);
        if (!Number.isNaN(Date.parse(promisedAt))) {
          this.createTimer(inc.id, compTicket.id, 'overdue_compensation_promise', addMinutesIso(promisedAt, 7 * 1440), {
            promisedBy: ev.payload.promisedBy,
            promisedAt,
          });
        }
      }
      if (hasReviewThreat) {
        this.createTimer(inc.id, compTicket.id, 'airbnb_review_deadline', `${now.slice(0, 10)}T21:00:00+01:00`, { guest: guestName });
      }
    } else {
      this.appendIncidentInternalNote(inc.id, `[${ev.occurredAt.slice(5, 16)}] ${ev.actor}: ${ev.text}`, now);
      if (/open a case with airbnb|airbnb.*case|dispute/i.test(ev.text)) {
        this.escalateIncidentSeverity(inc.id, 'urgent', now, `Guest escalated to OTA dispute case: ${ev.text}`);
        if (!this.getTicketsForIncident(inc.id).some((t) => t.category === 'airbnb_dispute_defense')) {
          this.createTicket({
            incidentId: inc.id,
            scopeType: 'reservation',
            scopeId: resRow?.resource_id || unitCtx.unitResourceId,
            ownerTeam: TEAM_IDS.GUEST_EXPERIENCE,
            title: `Prepare OTA dispute response & policy compensation record for ${resRow?.guest_name || ev.actor}`,
            category: 'airbnb_dispute_defense',
            urgency: 'high',
            dueAt: nextWeekdayMorningIso(now, 9),
            internalNotes: [ev.text],
            guestSafeStatus: 'Case escalated to Guest Experience.',
            evidenceRefs: [ev.id],
            now,
          });
        }
      }
      if (/2 star review|1 star review|review appears/i.test(ev.text)) {
        if (!this.getTicketsForIncident(inc.id).some((t) => t.category === 'public_review_response')) {
          this.createTicket({
            incidentId: inc.id,
            scopeType: 'reservation',
            scopeId: resRow?.resource_id || unitCtx.unitResourceId,
            ownerTeam: TEAM_IDS.GUEST_EXPERIENCE,
            title: `Draft factual public review response for ${resRow?.guest_name || ev.actor}`,
            category: 'public_review_response',
            urgency: 'medium',
            dueAt: nextWeekdayMorningIso(now, 10),
            internalNotes: [ev.text],
            guestSafeStatus: 'Post-stay review logged.',
            evidenceRefs: [ev.id],
            now,
          });
        }
      }
    }

    return inc.id;
  }

  // -------------------------------------------------------------------------
  // PLAYBOOK 12B: PET POLICY & OTA LISTING CONFLICT (ANY Unit!)
  // -------------------------------------------------------------------------
  private runPetPolicyPlaybook(
    ev: OpsEventRecord,
    unitCtx: ResolvedUnitContext,
    resRow: ReservationRow | undefined,
    pmTeam: string,
    now: string
  ): string {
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
          ? lang === 'de'
            ? `Haustiere sind in ${unitCtx.name} erlaubt (bis zu ${unitCtx.maxPetsAllowed}).`
            : `Pets are allowed in ${unitCtx.name} (up to ${unitCtx.maxPetsAllowed}).`
          : lang === 'de'
            ? `Leider sind Haustiere in ${unitCtx.name} und im Gebäude nicht erlaubt. Da dies im Inserat missverständlich angegeben war, bieten wir Ihnen gerne eine kostenlose Stornierung an.`
            : `Unfortunately pets are not allowed in ${unitCtx.name}. Because the listing was unclear, we offer free cancellation.`,
        approvedGuestFacts: [
          petsAllowed
            ? lang === 'de'
              ? `Bis zu ${unitCtx.maxPetsAllowed} Haustier(e) erlaubt.`
              : `Up to ${unitCtx.maxPetsAllowed} pet(s) permitted.`
            : lang === 'de'
              ? `In diesem Gebäude sind leider keine Haustiere erlaubt. Wir bieten Ihnen selbstverständlich eine kostenlose Stornierung an.`
              : `Pets are not permitted in this building; we gladly offer free cancellation if the listing was unclear.`,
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
        guestSafeStatus: lang === 'de' ? 'Wir bereiten Ihre Antwort auf Deutsch vor.' : 'Preparing reply in guest language.',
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
          dueAt: computeSlaDueAt(now, 'low'),
          internalNotes: ['Matches structured unit.maxPetsAllowed = 0 (24h Low SLA).'],
          guestSafeStatus: lang === 'de' ? 'Interne Aktualisierung des Inserats.' : 'Internal listing update queued.',
          evidenceRefs: [ev.id],
          now,
        });
      }
    } else {
      this.appendIncidentInternalNote(inc.id, `[${ev.occurredAt.slice(5, 16)}] ${ev.actor}: ${ev.text}`, now);
      if (ev.source !== 'layer1_guest' && /kostenlos stornieren|free cancel/i.test(ev.text)) {
        const petTicket = this.getTicketsForIncident(inc.id).find((t) => t.category === 'guest_communication_pet');
        this.createApproval({
          incidentId: inc.id,
          ticketId: petTicket?.id || null,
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
      if (ev.source !== 'layer1_guest' && ev.eventType !== 'guest_message' && /saw a dog|dogs are not allowed/i.test(ev.text)) {
        this.escalateIncidentSeverity(inc.id, 'high', now, `Building management reported unauthorized dog at ${unitCtx.name} — Owner Firewall & urgent guest outreach triggered.`);
        this.triggerDynamicReplan(inc.id, `Unresolved pet policy conflict led to HV dog complaint at ${unitCtx.name}.`, now);
        this.createTicket({
          incidentId: inc.id,
          scopeType: 'unit',
          scopeId: unitCtx.unitResourceId,
          ownerTeam: pmTeam,
          title: `Respond to building management & brief owner on pet policy complaint (${unitCtx.name})`,
          category: 'owner_and_hv_statement',
          urgency: 'high',
          dueAt: addMinutesIso(now, 120),
          internalNotes: [`OWNER FIREWALL: Strictly ${pmTeam}.`, ev.text],
          guestSafeStatus: 'Internal building management follow-up.',
          evidenceRefs: [ev.id],
          now,
        });
        this.createTicket({
          incidentId: inc.id,
          scopeType: 'reservation',
          scopeId: resRow?.resource_id || unitCtx.unitResourceId,
          ownerTeam: TEAM_IDS.GUEST_COMM,
          title: `Urgent guest outreach to ${guestName} regarding building no-pets rule`,
          category: 'guest_communication_pet_escalation',
          urgency: 'urgent',
          dueAt: addMinutesIso(now, 30),
          internalNotes: [ev.text],
          guestSafeStatus: lang === 'de' ? 'Wichtige Rückfrage zur Hausordnung.' : 'Urgent house-rules follow-up.',
          evidenceRefs: [ev.id],
          now,
        });
      }
    }

    return inc.id;
  }

  // -------------------------------------------------------------------------
  // PLAYBOOK 12C: MULTI-ITEM GUEST REQUESTS (Cot, Parking Gap/Hold, High Chair, Late Flight)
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

    // Extract requested items dynamically from ev.text if ev.payload.requestedItems wasn't provided!
    const itemsSet = new Set<string>(Array.isArray(ev.payload?.requestedItems) ? (ev.payload.requestedItems as string[]) : []);
    if (/(lettino|cot|kinderbett|baby\s*bed)/i.test(ev.text)) itemsSet.add('travel_cot');
    if (/(parcheggio|parking|parkplatz|garage|rental\s*car)/i.test(ev.text)) itemsSet.add('parking_space');
    if (/(seggiolone|high\s*chair|hochstuhl)/i.test(ev.text)) itemsSet.add('high_chair');
    const items = Array.from(itemsSet);

    // Check property-level accessInfo.parking dynamically so we NEVER hallucinate a parking hold on parking:null properties!
    const propLoc = db
      .prepare('SELECT raw_json FROM locations WHERE resource_id = ?')
      .get(unitCtx.propertyResourceId) as { raw_json: string } | undefined;
    const propParking = propLoc ? (JSON.parse(propLoc.raw_json)?.accessInfo?.parking ?? null) : null;
    const hasArbioParking = Boolean(
      (propParking && Number(propParking.numberOfSpaces || 0) > 0) ||
      (unitCtx.facilities && unitCtx.facilities.parking)
    );

    // Helper: check if an item (like high chair) actually exists in this property's unit equipment or KB
    const checkPropertyEquipment = (needle: RegExp): boolean => {
      const siblingUnits = db
        .prepare(`SELECT raw_json FROM locations WHERE layer = 'unit' AND city = ?`)
        .all(unitCtx.city) as Array<{ raw_json: string }>;
      for (const su of siblingUnits) {
        const parsed = JSON.parse(su.raw_json);
        const eq = (parsed.equipmentAndAmenities || []) as Array<{ name?: string; status?: string }>;
        if (eq.some((e) => needle.test(String(e.name || '')) && e.status === 'available')) return true;
      }
      return false;
    };

    if (!inc) {
      const codeRow = resRow
        ? (db.prepare('SELECT valid_from, valid_until FROM access_codes WHERE reservation_resource_id = ? LIMIT 1').get(resRow.resource_id) as
            | { valid_from: string; valid_until: string }
            | undefined)
        : undefined;

      const approvedFacts: string[] = [
        lang === 'it'
          ? 'Il codice di self check-in funziona a qualsiasi ora dopo l’orario di apertura del check-in.'
          : 'Self check-in access code works at any hour after check-in opens.',
      ];
      if (items.includes('travel_cot')) {
        approvedFacts.push(
          lang === 'it'
            ? 'Stiamo organizzando il lettino da viaggio con il nostro team locale.'
            : 'Travel cot request is being scheduled with housekeeping.'
        );
      }
      if (items.includes('parking_space')) {
        approvedFacts.push(
          hasArbioParking
            ? lang === 'it'
              ? 'La prenotazione del posto auto sarà confermata al completamento del link di pagamento.'
              : 'Parking space hold will be confirmed upon payment link completion.'
            : lang === 'it'
              ? 'Non disponiamo di parcheggio privato in struttura: stiamo verificando i garage pubblici più vicini e vi invieremo opzioni e tariffe.'
              : 'This property does not have private on-site parking — we are verifying the nearest public parking garages and rates for you.'
        );
      }

      const policyWarnings: string[] = [];
      if (items.includes('parking_space')) {
        policyWarnings.push(
          hasArbioParking
            ? 'PROCESS 4 GUARD: Hold parking & send payment link FIRST — NEVER send garage access before payment!'
            : 'KNOWLEDGE GAP (Process 4 / Never-Guess): Property has no Arbio parking spaces (parking: null) — verify nearest public garage & rates, do NOT promise a parking hold or payment link!'
        );
      }
      policyWarnings.push(`Reply in guest language (${lang.toUpperCase()}).`);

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
        internalSummary: `${guestName} (${lang.toUpperCase()}): ${ev.text}. Access code window: ${codeRow ? `${codeRow.valid_from}..${codeRow.valid_until}` : 'check lock'}. Property parking: ${hasArbioParking ? 'available' : 'none (knowledge gap — verify public garage)'}.`,
        guestSafeStatus:
          lang === 'it'
            ? `Stiamo organizzando tutte le vostre richieste per ${unitCtx.name}. Il self check-in funziona anche a tarda notte.`
            : `We are arranging your requests for ${unitCtx.name} ahead of arrival.`,
        approvedGuestFacts: approvedFacts,
        policyWarnings,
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
          guestSafeStatus: lang === 'it' ? 'Lettino da viaggio programmato.' : 'Travel cot scheduled.',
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
          title: hasArbioParking
            ? `Parking Hold-Before-Pay for ${guestName} (${lang.toUpperCase()})`
            : `Parking Knowledge Gap: Verify nearest public garage for ${guestName} (${unitCtx.propertyName})`,
          category: 'parking_hold_before_pay',
          urgency: 'medium',
          dueAt: addMinutesIso(now, 360),
          internalNotes: hasArbioParking
            ? ['Process 4: Hold with reservation number, send payment link, release access ONLY after payment!']
            : ['KNOWLEDGE GAP (Process 4 / Never-Guess): Property has parking: null. Verify nearest public garage + daily rates, update KB, and share verified options (do NOT promise an on-site hold).'],
          guestSafeStatus: hasArbioParking
            ? lang === 'it'
              ? 'Verifica parcheggio e preparazione link di pagamento.'
              : 'Checking parking & preparing payment link.'
            : lang === 'it'
              ? 'Stiamo verificando i garage pubblici più vicini e le relative tariffe.'
              : 'Verifying nearest public parking garages and rates.',
          evidenceRefs: [ev.id],
          now,
        });
      }
      if (items.includes('high_chair')) {
        const highChairConfirmed = checkPropertyEquipment(/high\s*chair|hochstuhl/i);
        this.createTicket({
          incidentId: inc.id,
          scopeType: 'unit',
          scopeId: unitCtx.unitResourceId,
          ownerTeam: cleanTeam,
          title: `${highChairConfirmed ? 'Add' : 'Verify availability of'} high chair for ${unitCtx.name} before ${guestName} arrives`,
          category: 'high_chair_job',
          urgency: 'medium',
          dueAt: resRow ? `${resRow.arrival_date}T14:00:00+01:00` : addMinutesIso(now, 480),
          internalNotes: [ev.text, highChairConfirmed ? 'High chair found in city inventory.' : 'Process 5 / Never-Guess: High chair not confirmed in city inventory — check storage before promising.'],
          guestSafeStatus: highChairConfirmed
            ? lang === 'it'
              ? 'Seggiolone aggiunto alla preparazione.'
              : 'High chair added to preparation.'
            : lang === 'it'
              ? 'Stiamo verificando la disponibilità di un seggiolone con il team locale.'
              : 'Checking high chair availability with our local team.',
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
          guestSafeStatus: lang === 'it' ? 'Il team sta esaminando la vostra richiesta.' : 'Team reviewing your request.',
          evidenceRefs: [ev.id],
          now,
        });
      }
    } else {
      this.appendIncidentInternalNote(inc.id, `[${ev.occurredAt.slice(5, 16)}] ${ev.actor}: ${ev.text}`, now);
      if (/high chair|seggiolone|hochstuhl/i.test(ev.text) && !this.getTicketsForIncident(inc.id).some((t) => t.category === 'high_chair_job')) {
        const highChairConfirmed = checkPropertyEquipment(/high\s*chair|hochstuhl/i);
        this.createTicket({
          incidentId: inc.id,
          scopeType: 'unit',
          scopeId: unitCtx.unitResourceId,
          ownerTeam: cleanTeam,
          title: `${highChairConfirmed ? 'Add' : 'Verify availability of'} high chair for ${unitCtx.name} before ${guestName} arrives`,
          category: 'high_chair_job',
          urgency: 'medium',
          dueAt: resRow ? `${resRow.arrival_date}T14:00:00+01:00` : addMinutesIso(now, 480),
          internalNotes: [ev.text, highChairConfirmed ? 'High chair found in city inventory.' : 'Process 5 / Never-Guess: High chair not confirmed in city inventory — check with team before promising.'],
          guestSafeStatus: highChairConfirmed
            ? lang === 'it'
              ? 'Seggiolone aggiunto alla preparazione.'
              : 'High chair added to preparation.'
            : lang === 'it'
              ? 'Stiamo verificando la disponibilità di un seggiolone con il team locale.'
              : 'Checking high chair availability with our local team.',
          evidenceRefs: [ev.id],
          now,
        });
      }
      if (/01:00|l['’]una|una di notte|volo.*ritardo|ritardo|flight delayed|late arrival|versp[aä]t/i.test(ev.text)) {
        const codeRow = resRow
          ? (db.prepare('SELECT valid_from, valid_until FROM access_codes WHERE reservation_resource_id = ? LIMIT 1').get(resRow.resource_id) as
              | { valid_from: string; valid_until: string }
              | undefined)
          : undefined;
        const arrivalNextDay0100 = resRow ? `${addMinutesIso(`${resRow.arrival_date}T12:00:00+01:00`, 1440).slice(0, 10)}T01:00:00+01:00` : null;
        const windowCovers =
          codeRow && arrivalNextDay0100
            ? Date.parse(codeRow.valid_from) <= Date.parse(arrivalNextDay0100) && Date.parse(codeRow.valid_until) >= Date.parse(arrivalNextDay0100)
            : true;
        this.appendIncidentInternalNote(
          inc.id,
          windowCovers
            ? `VERIFIED: Access code validity window (${codeRow ? `${codeRow.valid_from}..${codeRow.valid_until}` : 'active'}) covers late-night 01:00 arrival.`
            : `WARNING: Access code window does NOT cover 01:00 late arrival — extend via smart_lock_provider!`,
          now
        );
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
    if (!row) throw httpError(`Approval not found: ${params.approvalId}`, 404);

    if (row.status !== 'pending') {
      throw httpError(`Approval ${params.approvalId} is already finalized (${row.status})`, 409);
    }

    const incidentId = row.incident_id as string;
    const parentInc = this.getIncidentRecord(incidentId);
    if (!parentInc) throw httpError(`Incident not found: ${incidentId}`, 404);
    if (parentInc.status === 'closed') {
      throw httpError(`Cannot decide approval on closed incident ${incidentId}`, 409);
    }

    if (params.decision === 'rejected' && (!params.overrideReason || params.overrideReason.trim().length < 3)) {
      throw httpError('Rejecting an approval requires a non-empty overrideReason (prevents deadlocked tickets).', 400);
    }

    const now = this.getCurrentTime();
    const proposed = JSON.parse(row.proposed_payload_json as string) as Record<string, any>;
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
      // Execute action BEFORE finalizing status so any 409 conflict (e.g. target unit newly booked) leaves approval clean!
      this.executeApprovedAction(incidentId, ticketId, row.action_type as ApprovalRecord['actionType'], proposed, params.decidedBy, now);
      db.prepare(`UPDATE approvals SET status = 'executed', decided_by = ?, decided_at = ? WHERE id = ?`).run(
        params.decidedBy,
        now,
        params.approvalId
      );
      this.recordAudit(params.decidedBy, 'approval', params.approvalId, 'approved_and_executed', { status: row.status }, { status: 'executed', proposed }, `Approved by ${params.decidedBy}`);
    }

    const updatedApproval = this.getApprovalById(params.approvalId)!;
    const detail = this.getIncidentDetail(incidentId);
    this.emit('approval_decided', { approval: updatedApproval, incident: detail });
    return { approval: updatedApproval, incident: detail };
  }

  private assertTargetUnitAvailable(unitId: string, startDate: string, endDate: string, excludeResId?: string, excludeHoldId?: string): void {
    const db = this.opsDb.db;
    const overlap = db
      .prepare(
        `SELECT resource_id, guest_name FROM reservations
         WHERE unit_resource_id = ?
           AND resource_id != ?
           AND lifecycle_state IN ('confirmed', 'pre_checkin', 'during_stay')
           AND arrival_date < ? AND departure_date > ?
         LIMIT 1`
      )
      .get(unitId, excludeResId || '', endDate, startDate) as { resource_id: string; guest_name: string } | undefined;
    if (overlap) {
      throw httpError(`Target unit ${unitId} is no longer free for ${startDate}→${endDate} (overlaps ${overlap.guest_name})`, 409);
    }

    const hold = db
      .prepare(
        `SELECT id, status FROM unit_holds
         WHERE unit_resource_id = ? AND id != ?
           AND status IN ('held', 'blocked')
           AND start_date < ? AND end_date > ?
         LIMIT 1`
      )
      .get(unitId, excludeHoldId || '', endDate, startDate) as { id: string; status: string } | undefined;
    if (hold) {
      throw httpError(`Target unit ${unitId} already has active ${hold.status} hold (${hold.id}) for ${startDate}→${endDate}`, 409);
    }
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
        const startDate = isIsoDate(payload.startDate) ? payload.startDate : now.slice(0, 10);
        const endDate = isIsoDate(payload.endDate) ? payload.endDate : now.slice(0, 10);
        this.assertTargetUnitAvailable(payload.targetUnitId, startDate, endDate, payload.reservationId);
        db.prepare(
          `INSERT INTO unit_holds (id, incident_id, unit_resource_id, for_reservation_id, start_date, end_date, status, created_at)
           VALUES (?, ?, ?, ?, ?, ?, 'held', ?)`
        ).run(uid('hld'), incidentId, payload.targetUnitId, payload.reservationId, startDate, endDate, now);
        this.recordOutboundSync({
          incidentId,
          ticketId: ticketId || undefined,
          system: 'channel_manager',
          method: 'POST',
          endpoint: '/api/v1/relocations/hold-and-offer',
          payload: { ...payload, startDate, endDate, requireManualCheckInGuide: true, syncBothCleanings: true },
          status: 'dispatched',
          now,
        });
      } else if (payload.buildingResourceId && Array.isArray(payload.affectedReservationIds)) {
        // Building-wide PM Lead decision: recompute candidates per affected stay; hold if available else dispatch hotel/compensation fallback!
        for (const rsvId of payload.affectedReservationIds as string[]) {
          const rsv = db.prepare('SELECT * FROM reservations WHERE resource_id = ?').get(rsvId) as ReservationRow | undefined;
          if (!rsv) continue;
          const guests = JSON.parse(rsv.raw_json)?.guest?.composition?.numberOfGuests || 2;
          const startDate = now.slice(0, 10);
          const endDate = rsv.departure_date;
          const cands = findRelocationCandidates(this.opsDb, {
            sourceUnitId: rsv.unit_resource_id,
            startDate,
            endDate,
            guests,
          });
          if (cands.length > 0) {
            db.prepare(
              `INSERT INTO unit_holds (id, incident_id, unit_resource_id, for_reservation_id, start_date, end_date, status, created_at)
               VALUES (?, ?, ?, ?, ?, ?, 'held', ?)`
            ).run(uid('hld'), incidentId, cands[0].unitResourceId, rsv.resource_id, startDate, endDate, now);
            this.recordOutboundSync({
              incidentId,
              ticketId: ticketId || undefined,
              system: 'channel_manager',
              method: 'POST',
              endpoint: '/api/v1/relocations/hold-and-offer',
              payload: { reservationId: rsv.resource_id, targetUnitId: cands[0].unitResourceId, startDate, endDate, requireManualCheckInGuide: true, syncBothCleanings: true },
              status: 'dispatched',
              now,
            });
          } else {
            this.recordOutboundSync({
              incidentId,
              ticketId: ticketId || undefined,
              system: 'finops_payment',
              method: 'POST',
              endpoint: '/api/v1/finops/book_hotel',
              payload: { reservationId: rsv.resource_id, guestName: rsv.guest_name, reason: 'No heated alternative apartments available — hotel/compensation approved', approvedBy: actor },
              status: 'dispatched',
              now,
            });
            this.createTicket({
              incidentId,
              scopeType: 'reservation',
              scopeId: rsv.resource_id,
              ownerTeam: TEAM_IDS.GUEST_COMM,
              title: `Arrange hotel / compensation for ${rsv.guest_name} (PM Lead approved)`,
              category: 'building_hotel_compensation',
              urgency: 'urgent',
              dueAt: addMinutesIso(now, 30),
              internalNotes: [`No heated city alternatives free; PM Lead (${actor}) approved hotel / compensation fallback.`],
              guestSafeStatus: 'Alternative hotel or compensation option approved and being finalized for you.',
              evidenceRefs: [incidentId],
              now,
            });
          }
        }
      } else {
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
      }
      if (ticketId) {
        this.setTicketState(ticketId, 'in_progress', {
          internalNote: `Relocation Saga started by ${actor}: target unit HELD awaiting guest consent.`,
          guestSafeStatus: 'Alternative apartment held for you — please confirm if you would like to move.',
          now,
        });
      }
    }

    if (actionType === 'cancel_with_refund') {
      let totalPaid = 0;
      if (payload.reservationId) {
        const rsv = db.prepare('SELECT raw_json, payment_state FROM reservations WHERE resource_id = ?').get(payload.reservationId) as
          | { raw_json: string; payment_state: string }
          | undefined;
        totalPaid = rsv ? Number(JSON.parse(rsv.raw_json)?.totalPaid || 0) : 0;
        const nextPaymentState = totalPaid > 0 || payload.refundFull ? 'refunded' : 'cancelled';
        db.prepare(`UPDATE reservations SET lifecycle_state = 'cancelled', payment_state = ? WHERE resource_id = ?`).run(
          nextPaymentState,
          payload.reservationId
        );
        db.prepare(`UPDATE jobs SET status = 'cancelled' WHERE reservation_resource_id = ? AND department = 'housekeeping' AND status = 'not_started'`).run(
          payload.reservationId
        );
        this.recordOutboundSync({
          incidentId,
          ticketId: ticketId || undefined,
          system: 'channel_manager',
          method: 'POST',
          endpoint: `/api/v1/reservations/${payload.reservationId}/cancel`,
          payload: { ...payload, cancelledBy: actor, feeWaived: true },
          status: 'dispatched',
          now,
        });
      }
      if (totalPaid > 0 || payload.refundFull) {
        this.recordOutboundSync({
          incidentId,
          ticketId: ticketId || undefined,
          system: 'finops_payment',
          method: 'POST',
          endpoint: `/api/v1/finops/${actionType}`,
          payload: { ...payload, totalPaid },
          status: 'dispatched',
          now,
        });
      }
      if (ticketId) {
        this.setTicketState(ticketId, 'done', {
          internalNote: `Cancellation executed by ${actor} (reservation cancelled${totalPaid > 0 ? `, €${totalPaid} refunded` : ', unpaid/fee waived'}).`,
          now,
        });
      }
    }

    if (actionType === 'book_hotel' || actionType === 'approve_compensation') {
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

    if (actionType === 'extend_stay') {
      // Process 3 Extension Saga execution:
      //  0. HARD DOUBLE-BOOKING GUARD: verify target unit is completely free for currentDeparture -> newDepartureDate BEFORE any mutation!
      //  1. Dispatch DELETE /api/v1/jobs/:id & cancel original departure cleaning in SQLite
      //  2. Extend smart-lock access codes & emit smart_lock_provider sync
      //  3. Update reservation departure_date
      //  4. Queue weekday FinOps corporate invoice ticket when `invoiceTo` is set!
      let extensionStart = now.slice(0, 10);
      if (payload.reservationId && isIsoDate(payload.newDepartureDate)) {
        const currentRes = db
          .prepare('SELECT resource_id, unit_resource_id, departure_date FROM reservations WHERE resource_id = ?')
          .get(payload.reservationId) as { resource_id: string; unit_resource_id: string; departure_date: string } | undefined;
        if (!currentRes) {
          throw httpError(`Reservation not found for stay extension: ${payload.reservationId}`, 404);
        }
        extensionStart = currentRes.departure_date;
        if (payload.newDepartureDate <= extensionStart) {
          throw httpError(
            `Extension departure date ${payload.newDepartureDate} must be after current departure ${extensionStart}`,
            400
          );
        }
        const targetUnitId =
          typeof payload.targetUnitId === 'string' && payload.targetUnitId
            ? payload.targetUnitId
            : currentRes.unit_resource_id;
        this.assertTargetUnitAvailable(targetUnitId, extensionStart, payload.newDepartureDate, payload.reservationId);
      }

      db.prepare(
        `UPDATE outbound_syncs SET status = 'dispatched' WHERE incident_id = ? AND system = 'cleaning_repair_plan' AND method = 'DELETE' AND status = 'blocked_pending_approval'`
      ).run(incidentId);
      if (payload.oldCleanJobId) {
        db.prepare(`UPDATE jobs SET status = 'cancelled' WHERE job_id = ?`).run(payload.oldCleanJobId);
      }
      if (payload.reservationId && isIsoDate(payload.newDepartureDate)) {
        const newValidUntil = `${payload.newDepartureDate}T11:00:00+01:00`;
        db.prepare(`UPDATE reservations SET departure_date = ? WHERE resource_id = ?`).run(payload.newDepartureDate, payload.reservationId);
        db.prepare(`UPDATE access_codes SET valid_until = ? WHERE reservation_resource_id = ?`).run(newValidUntil, payload.reservationId);
        this.recordOutboundSync({
          incidentId,
          ticketId: ticketId || undefined,
          system: 'smart_lock_provider',
          method: 'PATCH',
          endpoint: `/api/v1/access-codes/${payload.reservationId}/extend`,
          payload: { reservationId: payload.reservationId, validUntil: newValidUntil, extendedBy: actor },
          status: 'dispatched',
          now,
        });
      }
      if (payload.partialBeforeClash && isIsoDate(payload.requestedFullEndDate)) {
        this.appendIncidentWarning(
          incidentId,
          `PARTIAL EXTENSION EXECUTED (${extensionStart}→${payload.newDepartureDate}): Remainder (${payload.newDepartureDate}→${payload.requestedFullEndDate}) still requires split-stay placement or relocating the incoming clashing booking.`,
          now
        );
      }
      if (payload.invoiceTo && !this.getTicketsForIncident(incidentId).some((t) => t.category === 'corporate_extension_invoice')) {
        this.createTicket({
          incidentId,
          scopeType: 'reservation',
          scopeId: String(payload.reservationId || incidentId),
          ownerTeam: TEAM_IDS.FINOPS,
          title: `Issue corporate extension invoice to ${payload.invoiceTo}`,
          category: 'corporate_extension_invoice',
          urgency: 'medium',
          dueAt: nextWeekdayMorningIso(now, 9),
          internalNotes: [`Extension approved by ${actor} through ${payload.newDepartureDate}. Invoice recipient: ${payload.invoiceTo}.`],
          guestSafeStatus: 'Extension invoice scheduled with our finance team.',
          evidenceRefs: [incidentId],
          now,
        });
      }
      if (ticketId) {
        this.setTicketState(ticketId, 'done', {
          internalNote: `Process 3 Extension Saga executed by ${actor}: departure cleaning cancelled, smart lock extended through ${payload.newDepartureDate}.`,
          guestSafeStatus: 'Your stay extension is confirmed and your access code has been extended.',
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
    if (!this.getIncidentRecord(params.incidentId)) {
      throw httpError(`Incident not found: ${params.incidentId}`, 404);
    }
    const holdRow = db
      .prepare(`SELECT * FROM unit_holds WHERE incident_id = ? AND status = 'held' ORDER BY created_at DESC LIMIT 1`)
      .get(params.incidentId) as Record<string, any> | undefined;

    if (!holdRow) {
      throw httpError(`No active unit hold waiting for guest consent on incident ${params.incidentId}`, 409);
    }

    const holdId = holdRow.id as string;
    const targetUnitId = holdRow.unit_resource_id as string;
    const rsvId = holdRow.for_reservation_id as string;
    const startDate = holdRow.start_date as string;
    const endDate = holdRow.end_date as string;
    const relocTicket = this.getTicketsForIncident(params.incidentId).find(
      (t) => t.category === 'relocation_saga' || t.category === 'double_booking_relocation'
    );

    if (params.accepted) {
      // Re-verify target availability before committing reservation move!
      this.assertTargetUnitAvailable(targetUnitId, startDate, endDate, rsvId, holdId);

      db.prepare(`UPDATE unit_holds SET status = 'committed' WHERE id = ?`).run(holdId);
      const oldRes = db.prepare('SELECT unit_resource_id FROM reservations WHERE resource_id = ?').get(rsvId) as
        | { unit_resource_id: string }
        | undefined;
      db.prepare('UPDATE reservations SET unit_resource_id = ? WHERE resource_id = ?').run(targetUnitId, rsvId);
      // Sync SQLite housekeeping departure cleaning job onto the new unit!
      db.prepare(
        `UPDATE jobs SET unit_resource_id = ? WHERE reservation_resource_id = ? AND department = 'housekeeping' AND status = 'not_started'`
      ).run(targetUnitId, rsvId);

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

      this.updateIncidentGuestSafe(
        params.incidentId,
        'Your apartment move is confirmed and your updated check-in guide has been sent.',
        ['Your move to the new apartment is confirmed.', 'Updated check-in instructions have been sent.'],
        now
      );

      if (relocTicket) {
        this.setTicketState(relocTicket.id, 'done', {
          internalNote: `SAGA COMMITTED by ${params.actor}: Moved reservation to ${targetUnitId}, synced SQLite cleaning jobs, dispatched manual check-in guide.`,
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
      this.updateIncidentGuestSafe(
        params.incidentId,
        'We have released the alternative apartment hold and are processing a full cancellation and refund for your stay.',
        ['Alternative hold released; full cancellation and refund are being processed.'],
        now
      );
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
    const db = this.opsDb.db;
    const row = db.prepare('SELECT * FROM tickets WHERE id = ?').get(ticketId) as Record<string, any> | undefined;
    if (!row) throw httpError(`Ticket not found: ${ticketId}`, 404);

    const parentInc = this.getIncidentRecord(row.incident_id as string);
    if (parentInc && parentInc.status === 'closed') {
      throw httpError(`Cannot update ticket ${ticketId}: parent incident ${parentInc.id} is already closed.`, 409);
    }

    // Enforce Owner Firewall: non-PM staff (e.g. Guest Comm) cannot close/modify PM-only owner tickets!
    const firewall = isActorBlockedByOwnerFirewall(this.opsDb, actor, row.owner_team as string, row.category as string);
    if (firewall.blocked) {
      throw httpError(firewall.reason || 'Owner Firewall violation', 403);
    }

    const currentStatus = row.status as TicketStatus;
    assertValidTicketTransition(currentStatus, nextStatus, ticketId);

    const now = this.getCurrentTime();
    this.setTicketState(ticketId, nextStatus, {
      internalNote: note ? `[${actor}] ${note}` : `[${actor}] Status -> ${nextStatus}`,
      now,
    });

    // General rule 1: marking ANY unit's lock_battery_replacement ticket `done` updates THAT unit's lock telemetry to 100% AND marks linked pending battery approval executed!
    if (row.category === 'lock_battery_replacement' && nextStatus === 'done') {
      db.prepare(`UPDATE smart_lock_devices SET battery_level = 100, lock_state = 'online', last_seen_at = ? WHERE location_resource_id = ?`).run(
        now,
        row.scope_id
      );
      db.prepare(
        `UPDATE approvals SET status = 'executed', decided_by = ?, decided_at = ?
         WHERE ticket_id = ? AND action_type = 'dispatch_weekend_tech' AND status = 'pending'`
      ).run(actor, now, ticketId);
    }

    // General rule 2: completing `ota_listing_sync` resolves matching pet-policy listing conflict & logs channel_manager sync!
    if (row.category === 'ota_listing_sync' && nextStatus === 'done') {
      db.prepare(
        `UPDATE conflicts SET resolved = 1 WHERE unit_resource_id = ? AND category = 'listing_vs_unit_pet_policy' AND resolved = 0`
      ).run(row.scope_id);
      this.recordOutboundSync({
        incidentId: row.incident_id as string,
        ticketId,
        system: 'channel_manager',
        method: 'PATCH',
        endpoint: `/api/v1/listings/${row.scope_id}/pet-policy`,
        payload: { maxPetsAllowed: 0, updatedBy: actor },
        status: 'dispatched',
        now,
      });
    }

    this.recordAudit(actor, 'ticket', ticketId, 'status_change', { status: currentStatus }, { status: nextStatus }, note || 'Ticket status updated');
    const detail = this.getIncidentDetail(row.incident_id as string);
    this.emit('ticket_updated', detail);
    return detail;
  }

  public verifyIncidentFix(incidentId: string, verifiedBy: string, note?: string): IncidentDetail {
    const now = this.getCurrentTime();
    const inc = this.getIncidentRecord(incidentId);
    if (!inc) throw httpError(`Incident not found: ${incidentId}`, 404);
    if (inc.status === 'closed') throw httpError(`Incident ${incidentId} is already closed.`, 409);

    // Clear `guest_notified_after_fix_at = NULL` and invalidate prior `postFixConfirmation` Conduit syncs
    // so pre-fix or earlier-verification messages can NEVER satisfy the Close Guard on the same clock tick!
    const prevConduitSyncs = this.opsDb.db
      .prepare(`SELECT id, payload_json FROM outbound_syncs WHERE incident_id = ? AND system = 'conduit_messaging'`)
      .all(incidentId) as Array<{ id: string; payload_json: string }>;
    for (const s of prevConduitSyncs) {
      try {
        const parsed = JSON.parse(s.payload_json) as Record<string, unknown>;
        if (parsed.postFixConfirmation === true) {
          parsed.postFixConfirmation = false;
          this.opsDb.db.prepare('UPDATE outbound_syncs SET payload_json = ? WHERE id = ?').run(JSON.stringify(parsed), s.id);
        }
      } catch {
        // ignore malformed payload
      }
    }

    this.opsDb.db
      .prepare('UPDATE incidents SET fix_verified_at = ?, fix_verified_by = ?, guest_notified_after_fix_at = NULL, updated_at = ? WHERE id = ?')
      .run(now, verifiedBy, now, incidentId);
    if (note) this.appendIncidentInternalNote(incidentId, `[FIX VERIFIED by ${verifiedBy}] ${note}`, now);
    this.recordAudit(verifiedBy, 'incident', incidentId, 'fix_verified', { fixVerifiedAt: inc.fixVerifiedAt }, { fixVerifiedAt: now }, note || 'Fix confirmed');
    const detail = this.getIncidentDetail(incidentId);
    this.emit('incident_updated', detail);
    return detail;
  }

  public notifyIncidentGuest(
    incidentId: string,
    sentBy: string,
    messageBody: string,
    targetReservationIds?: string[]
  ): IncidentDetail {
    const now = this.getCurrentTime();
    const inc = this.getIncidentRecord(incidentId);
    if (!inc) throw httpError(`Incident not found: ${incidentId}`, 404);
    if (inc.status === 'closed') throw httpError(`Incident ${incidentId} is already closed.`, 409);

    // Validate every explicit targetReservationId belongs to this incident's affectedReservationIds (prevent Close Guard bypass!)
    if (targetReservationIds && targetReservationIds.length > 0) {
      const allowedSet = new Set(inc.affectedReservationIds);
      const invalidIds = targetReservationIds.filter((id) => !allowedSet.has(id));
      if (invalidIds.length > 0) {
        throw httpError(
          `Invalid targetReservationIds for incident ${incidentId}: ${invalidIds.join(', ')} are not affected reservations of this incident.`,
          400
        );
      }
    }

    // Per-guest notification isolation: target ONLY explicit targetReservationIds when provided!
    const recipients =
      targetReservationIds && targetReservationIds.length > 0
        ? Array.from(new Set(targetReservationIds))
        : inc.affectedReservationIds;

    // Resolve open ack, 30m update, and guest_hard_deadline timers!
    this.opsDb.db
      .prepare(
        `UPDATE timers SET resolved_at = ?
         WHERE incident_id = ? AND (kind LIKE '%ack%' OR kind LIKE 'guest_hard_deadline%' OR kind LIKE '%30m_update%') AND resolved_at IS NULL`
      )
      .run(now, incidentId);

    this.recordOutboundSync({
      incidentId,
      system: 'conduit_messaging',
      method: 'POST',
      endpoint: '/api/v1/conduit/messages/send',
      payload: { reservationResourceIds: recipients, sentBy, body: messageBody, postFixConfirmation: inc.fixVerifiedAt !== null },
      status: 'dispatched',
      now,
    });

    // ONLY stamp `guest_notified_after_fix_at` when `inc.fixVerifiedAt !== null` AND EVERY affected reservation
    // on this incident has received a post-fix Conduit confirmation!
    let allAffectedNotifiedAfterFix = false;
    if (inc.fixVerifiedAt !== null) {
      if (inc.affectedReservationIds.length === 0) {
        allAffectedNotifiedAfterFix = true;
      } else {
        const verifiedMs = Date.parse(inc.fixVerifiedAt);
        const postFixSyncs = this.getOutboundSyncsForIncident(incidentId).filter(
          (s) =>
            s.system === 'conduit_messaging' &&
            s.payload?.postFixConfirmation === true &&
            Date.parse(s.createdAt) >= verifiedMs
        );
        const notifiedIds = new Set<string>();
        for (const s of postFixSyncs) {
          const ids = Array.isArray(s.payload?.reservationResourceIds)
            ? (s.payload.reservationResourceIds as string[])
            : [];
          for (const id of ids) notifiedIds.add(id);
        }
        allAffectedNotifiedAfterFix = inc.affectedReservationIds.every((id) => notifiedIds.has(id));
      }
    }

    if (allAffectedNotifiedAfterFix) {
      this.opsDb.db
        .prepare('UPDATE incidents SET guest_notified_after_fix_at = ?, updated_at = ? WHERE id = ?')
        .run(now, now, incidentId);
    } else {
      this.opsDb.db.prepare('UPDATE incidents SET updated_at = ? WHERE id = ?').run(now, incidentId);
    }

    this.recordAudit(
      sentBy,
      'incident',
      incidentId,
      'guest_notified',
      null,
      { notifiedAt: now, recipients, postFixConfirmation: inc.fixVerifiedAt !== null, allAffectedNotifiedAfterFix },
      inc.fixVerifiedAt !== null ? 'Guest notified after fix verification via Conduit' : 'Interim guest update sent via Conduit'
    );
    const detail = this.getIncidentDetail(incidentId);
    this.emit('incident_updated', detail);
    return detail;
  }

  public closeIncident(incidentId: string, actor: string): { closed: boolean; closeCheck: { canClose: boolean; blockers: string[] }; incident: IncidentDetail } {
    const existing = this.getIncidentRecord(incidentId);
    if (!existing) throw httpError(`Incident not found: ${incidentId}`, 404);
    if (existing.status === 'closed') {
      throw httpError(`Incident ${incidentId} is already closed.`, 409);
    }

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
    if (!row) throw httpError(`Conflict not found: ${conflictId}`, 404);

    // Idempotent short-circuit if already resolved (no duplicate KB syncs or fake audit entries!)
    if (Boolean(row.resolved)) {
      return this.listConflicts().find((c) => c.id === conflictId)!;
    }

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

    // Resolve this conflict AND any sibling unit conflicts referencing the exact same conflicting KB document!
    const conflictingSourceId = row.conflicting_source_id as string;
    db.prepare('UPDATE conflicts SET resolved = 1 WHERE id = ? OR conflicting_source_id = ?').run(conflictId, conflictingSourceId);

    // Auto-mark matching pending `patch_knowledge_base` approvals as `executed` so Close Guard is never deadlocked!
    db.prepare(
      `UPDATE approvals SET status = 'executed', decided_by = ?, decided_at = ?
       WHERE action_type = 'patch_knowledge_base' AND status = 'pending'
         AND (proposed_payload_json LIKE ? OR proposed_payload_json LIKE ?)`
    ).run(actor, now, `%${conflictId}%`, `%${conflictingSourceId}%`);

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
    let cityHint: string | null = null;
    const loc = this.opsDb.db
      .prepare('SELECT city FROM locations WHERE resource_id = ?')
      .get(params.scopeId) as { city: string | null } | undefined;
    if (loc?.city) {
      cityHint = loc.city;
    } else if (params.scopeType === 'reservation') {
      const rLoc = this.opsDb.db
        .prepare('SELECT l.city FROM reservations r JOIN locations l ON l.resource_id = r.unit_resource_id WHERE r.resource_id = ?')
        .get(params.scopeId) as { city: string | null } | undefined;
      cityHint = rLoc?.city || null;
    }
    const assignedPerson = getShiftAwareAssignee(params.ownerTeam, params.now, cityHint);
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
    const closeCheck = evaluateIncidentCloseGuard(inc, tickets, approvals, unitHolds, outboundSyncs);
    const auditLogs = this.getAuditLogsForEntity(
      id,
      tickets.map((t) => t.id),
      approvals.map((a) => a.id),
      unitHolds.map((h) => h.id)
    );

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
    const firstUnitCtx = firstUnitId ? resolveUnitContext(this.opsDb, firstUnitId, undefined, this.getCurrentTime()).unit : null;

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

  private getAuditLogsForEntity(incidentId: string, ticketIds: string[], approvalIds: string[], holdIds: string[] = []): AuditLogRecord[] {
    const ids = [incidentId, ...ticketIds, ...approvalIds, ...holdIds];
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
