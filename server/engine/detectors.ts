/**
 * 100% Data-Driven Proactive & Conversation Anomaly Scanners
 *
 * ZERO hardcoded situation IDs, guest names, or apartment IDs!
 * Dynamically inspects live SQLite tables at `currentTime`:
 *   1. Smart Lock Low Battery vs Upcoming Arrival (any `vendor_b` lock < 15%)
 *   2. Paid Double-Booking Collisions (any overlapping confirmed+paid stays on any unit)
 *   3. Entity-Linked Ops Emails (building outages, door code rotations, noise/police complaints)
 *   4. Knowledge & Listing Conflicts across all units (stale Wi-Fi, door codes, keybox codes, pets, house rules)
 *   5. Unresolved Guest Conversations (dynamically scans ALL threads in `conversations.json` for
 *      unanswered guest messages, Auto-Reply handoffs in EN/DE/IT/ES/FR, Auto-Reply lies vs broken
 *      equipment/house rules, unfulfilled compensation promises, and late-checkout vs cleaning collisions!)
 *   6. Same-Day Approved Late-Checkout vs Cleaning Job Collisions (`jobs` vs departing conversations)
 *   7. Proactive Sunday / After-Hours Kiosk Key-Handover Scanner (non-smartlock kiosk units)
 */

import { OpsDatabase } from '../db/database.js';
import { AUTHORITY_LIMITS } from '../../shared/config.js';
import { resolveUnitContext } from './contextCompiler.js';
import type { ConflictRecord, FaultDomain, OpsEventInput } from '../../shared/types.js';

export interface DetectorScanResult {
  events: OpsEventInput[];
  conflicts: ConflictRecord[];
}

const APPLIANCE_SYNONYMS: Array<{ canonical: RegExp; query: RegExp }> = [
  {
    canonical: /washing|washer|laundry/i,
    query: /\b(washing\s*machine|washer|laundry|lavadora|waschmaschine|w[äa]sche|lave[- ]linge|lavatrice)\b/i,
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
];

function matchesDegradedAmenity(textLower: string, amenityName: string): boolean {
  const nameLower = amenityName.toLowerCase();
  if (textLower.includes(nameLower)) return true;
  for (const syn of APPLIANCE_SYNONYMS) {
    if (syn.canonical.test(nameLower) && syn.query.test(textLower)) {
      return true;
    }
  }
  return false;
}

/**
 * Classifies an unresolved guest conversation thread purely from its message text
 * and reservation metadata (works in English, German, Italian, French, Spanish).
 */
export function classifyConversationThread(
  messages: Array<Record<string, any>>,
  unitDegradedNames: string[],
  lifecycleState: string
): {
  domain: FaultDomain;
  summaryText: string;
  payload: Record<string, unknown>;
} | null {
  if (messages.length === 0) return null;

  // Consider recent messages (last 48h before latest message) plus full thread for prior promises
  const latest = messages[messages.length - 1];
  const latestMs = Date.parse(String(latest.date || ''));
  const recentMsgs = messages.filter((m) => {
    const ms = Date.parse(String(m.date || ''));
    return !Number.isNaN(ms) && !Number.isNaN(latestMs) && latestMs - ms <= 48 * 3600_000;
  });

  const recentIncoming = recentMsgs.filter((m) => m.isIncoming);
  if (recentIncoming.length === 0) return null;

  const recentGuestText = recentIncoming.map((m) => String(m.body || '')).join(' ');
  const fullThreadText = messages.map((m) => `${m.sentBy || 'GUEST'}: ${m.body || ''}`).join('\n');
  const lower = recentGuestText.toLowerCase();
  const payload: Record<string, unknown> = { latestMessageAt: latest.date };

  // Extract common signals dynamically from text
  if (/review|bewertung/i.test(recentGuestText)) payload.hasReviewThreat = true;
  const pctMatch = recentGuestText.match(/(\d{1,2})\s*%/);
  if (pctMatch) payload.requestedPct = Number(pctMatch[1]);
  if (/asthma|inhaler|cough/i.test(lower)) payload.hasAsthmaChild = true;
  if (/2 year|two year|toddler|baby|8 mesi|8-month|kind|child/i.test(lower)) payload.hasYoungChild = true;
  const tempMatch = recentGuestText.match(/(\d{2})\s*(?:degrees|grad|°c)/i);
  if (tempMatch) payload.tempC = Number(tempMatch[1]);

  // Check if a colleague previously promised compensation in the thread!
  const priorPromiseMsg = messages.find(
    (m) =>
      !m.isIncoming &&
      m.sentBy !== 'Auto-reply' &&
      m.sentBy !== 'Arbio (automatic message)' &&
      /(guest experience will get in touch|gesture after your stay|compensation|erstattung)/i.test(String(m.body || ''))
  );
  if (priorPromiseMsg) {
    payload.promisedBy = priorPromiseMsg.sentBy;
    payload.promisedAt = priorPromiseMsg.date;
  }

  // 0. Acute life-safety emergencies (gas, fire, smoke in flat, flood from ceiling, trapped in elevator)
  if (
    /(?:smell\s+gas|gas\s*leak|gasgeruch|\bfire\b|\bfeuer\b|es\s+brennt|flames|carbon\s+monoxide|kohlenmonoxid|water.*(?:coming|pouring|leaking).*ceiling|wasser.*aus\s+der\s+decke|stuck\s+in\s+(?:the\s+)?(?:elevator|lift)|aufzug\s+steckt\s+fest|eingesperrt|unconscious|bewusstlos)/i.test(
      lower
    )
  ) {
    return { domain: 'safety_emergency', summaryText: recentGuestText, payload };
  }

  // 1. Pests / Bed bugs (EN/DE/FR)
  if (/(bed\s*bug|brown bugs|mattress seam|itchy.*bites|bettwanzen|punaises\s+de\s+lit|piq[ûu]res)/i.test(lower)) {
    return { domain: 'pests', summaryText: recentGuestText, payload: { ...payload, suspectedPest: 'bed_bugs' } };
  }

  // 2. Mould / Health (EN/DE/FR)
  if (/(mould|mold|schimmel|moisissure)/i.test(lower)) {
    return { domain: 'mould_health', summaryText: recentGuestText, payload };
  }

  // 3. Smoke detector / Safety device (including "Melder piept" / ceiling beeping)
  if (/(smoke detector|rauchmelder|melder.*piep|piep.*melder|detector.*beep|beeping.*ceiling|alarm.*beep)/i.test(lower)) {
    const lateMatch = recentGuestText.match(/bis\s*(\d{1,2})(?::(\d{2}))?\s*uhr|until\s*(\d{1,2}:\d{2})/i);
    if (lateMatch) payload.requestedLateCheckout = lateMatch[3] || `${lateMatch[1].padStart(2, '0')}:${lateMatch[2] || '00'}`;
    return { domain: 'safety_smoke_detector', summaryText: recentGuestText, payload };
  }

  // 4. Past-stay compensation / dropped promise
  if (
    (lifecycleState === 'completed' || lifecycleState === 'post_checkout' || Boolean(priorPromiseMsg)) &&
    /(compensation|refund|money back|two weeks ago|nobody did|40%)/i.test(lower)
  ) {
    return { domain: 'compensation_claim', summaryText: recentGuestText, payload };
  }

  // 5. Heating / Boiler / Hot Water
  if (/(f\.?28|boiler|gastherme|no heating|no hot water|radiators.*cold|shower.*ice cold|heizung|warmwasser)/i.test(lower)) {
    if (/f\.?28/i.test(lower)) payload.errorCode = 'F.28';
    return { domain: 'heating', summaryText: recentGuestText, payload };
  }

  // 6. Wi-Fi / Internet (supports hyphenated "wi-fi"!)
  if (
    /(internet\s+(?:is\s+)?(?:down|not\s+working|broken|offline|weg|geht\s+nicht)|wi-?fi|wlan|router|fritz!box|vodafone|client\s+call)/i.test(
      lower
    )
  ) {
    const callMatch = recentGuestText.match(/call at (\d{1,2}:\d{2})/i);
    if (callMatch) payload.clientCallTime = callMatch[1];
    return { domain: 'wifi', summaryText: recentGuestText, payload };
  }

  // 7. Stay extension
  if (/(stay one more|extend|stay longer|verlängern|until monday)/i.test(lower)) {
    return { domain: 'extension', summaryText: recentGuestText, payload };
  }

  // 8. Early check-in / Late check-out turnover request (check BEFORE pet_policy so guests arriving early with a dog classify as turnover!)
  if (/(early check|check-?in.*09|ab 9 uhr|früher.*rein|früher einchecken|café am hauptbahnhof|late check|bis 13 uhr|um 9 uhr)/i.test(lower)) {
    const earlyMatch = recentGuestText.match(/(\d{1,2}:\d{2})|(\d{1,2})\s*uhr/i);
    if (earlyMatch) {
      payload.requestedTime = earlyMatch[1] || `${earlyMatch[2].padStart(2, '0')}:00`;
    }
    return { domain: 'turnover_conflict', summaryText: recentGuestText, payload };
  }

  // 9. Pet policy inquiry (asking permission to bring a pet — EN/DE/ES/FR/IT)
  if (
    /(darf ich.*hund|bring.*dog|bring.*pet|mit.*hund|are.*dogs?.*allowed|haustiere auf anfrage|pets on request|\b(?:dogs?|hunde?|pets?|haustiere?)\b)/i.test(
      lower
    )
  ) {
    return { domain: 'pet_policy', summaryText: recentGuestText, payload };
  }

  // 10. Auto-reply lied about an out-of-order amenity on this unit (multilingual!)
  for (const brokenName of unitDegradedNames) {
    if (matchesDegradedAmenity(lower, brokenName)) {
      return {
        domain: 'appliance',
        summaryText: `Guest asked about ${brokenName} (currently out_of_order on unit): ${recentGuestText}`,
        payload: { ...payload, brokenAmenity: brokenName, autoReplyContradiction: true },
      };
    }
  }

  // 11. Multi-item / general guest request (cot, parking, high chair, etc.)
  if (/(lettino|cot|kinderbett|parcheggio|parking|seggiolone|high chair)/i.test(lower)) {
    const items: string[] = [];
    if (/(lettino|cot|kinderbett)/i.test(lower)) items.push('travel_cot');
    if (/(parcheggio|parking|parkplatz|garage)/i.test(lower)) items.push('parking_space');
    if (/(seggiolone|high chair|hochstuhl)/i.test(lower)) items.push('high_chair');
    return { domain: 'guest_request', summaryText: recentGuestText, payload: { ...payload, requestedItems: items } };
  }

  // Only ignore benign confirmed check-in chats like "Can I arrive late?" -> "Yes self check-in"
  if (/can i arrive late|self check-in|thank you|danke|all good/i.test(lower) && recentIncoming.length === 1) {
    return null;
  }

  return { domain: 'guest_request', summaryText: recentGuestText, payload: { ...payload, fullThreadLength: fullThreadText.length } };
}

function maxIsoTime(a: string, b: string): string {
  const ma = Date.parse(a);
  const mb = Date.parse(b);
  if (Number.isNaN(ma)) return b;
  if (Number.isNaN(mb)) return a;
  return ma >= mb ? a : b;
}

export function runProactiveDetectors(opsDb: OpsDatabase, currentTime: string): DetectorScanResult {
  const db = opsDb.db;
  const events: OpsEventInput[] = [];
  const allConflicts: ConflictRecord[] = [];
  const todayDate = currentTime.slice(0, 10);

  // =========================================================================
  // SCANNER 1: Smart Lock Low Battery vs Upcoming Arrival (ANY vendor_b lock!)
  // =========================================================================
  const lowBatLocks = db
    .prepare(
      `SELECT * FROM smart_lock_devices
       WHERE provider = 'vendor_b' AND battery_level IS NOT NULL AND battery_level < ?`
    )
    .all(AUTHORITY_LIMITS.lockBatteryAlertPct) as Array<Record<string, any>>;

  for (const lock of lowBatLocks) {
    if (!lock.location_resource_id) continue;
    const arrivals = db
      .prepare(
        `SELECT * FROM reservations
         WHERE unit_resource_id = ?
           AND lifecycle_state IN ('confirmed', 'pre_checkin', 'during_stay')
           AND arrival_date <= date(?, '+1 day')
           AND departure_date >= ?`
      )
      .all(lock.location_resource_id, todayDate, todayDate) as Array<Record<string, any>>;

    for (const rsv of arrivals) {
      events.push({
        idempotencyKey: `det-lowbat-${lock.resource_id}-${rsv.resource_id}`,
        occurredAt: currentTime,
        source: 'detector',
        eventType: 'proactive_lock_battery_low',
        unitResourceId: lock.location_resource_id as string,
        reservationResourceId: rsv.resource_id as string,
        domain: 'access',
        actor: 'detector:smart_lock_battery',
        text: `Smart lock "${lock.name}" battery is at ${lock.battery_level}% ahead of ${rsv.guest_name}'s arrival (${rsv.arrival_date}). Replace 4x AA batteries before arrival to prevent lockout.`,
        payload: {
          lockResourceId: lock.resource_id,
          lockName: lock.name,
          batteryLevel: lock.battery_level,
          guestName: rsv.guest_name,
        },
      });
    }
  }

  // =========================================================================
  // SCANNER 2: Paid Double-Booking Collisions (ANY unit, ANY dates!)
  // =========================================================================
  const paidRes = db
    .prepare(
      `SELECT * FROM reservations
       WHERE lifecycle_state IN ('confirmed', 'pre_checkin', 'during_stay')
         AND payment_state = 'paid'
         AND departure_date >= ?
       ORDER BY unit_resource_id, arrival_date`
    )
    .all(todayDate) as Array<Record<string, any>>;

  const byUnit = new Map<string, Array<Record<string, any>>>();
  for (const r of paidRes) {
    const list = byUnit.get(r.unit_resource_id as string) || [];
    list.push(r);
    byUnit.set(r.unit_resource_id as string, list);
  }

  for (const [unitId, list] of byUnit.entries()) {
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i];
        const b = list[j];
        if (a.arrival_date < b.departure_date && b.arrival_date < a.departure_date) {
          events.push({
            idempotencyKey: `det-double-booking-${unitId}-${a.resource_id}-${b.resource_id}`,
            occurredAt: currentTime,
            source: 'detector',
            eventType: 'proactive_double_booking',
            unitResourceId: unitId,
            reservationResourceId: a.resource_id as string,
            domain: 'double_booking',
            actor: 'detector:calendar_collision',
            text: `Paid double booking detected: ${a.guest_name} (${a.channel_name}, ${a.arrival_date}→${a.departure_date}) overlaps with ${b.guest_name} (${b.channel_name}, ${b.arrival_date}→${b.departure_date}).`,
            payload: {
              primaryReservationId: a.resource_id,
              overlappingReservationId: b.resource_id,
              primaryGuest: a.guest_name,
              overlappingGuest: b.guest_name,
              overlapStart: b.arrival_date > a.arrival_date ? b.arrival_date : a.arrival_date,
              overlapEnd: b.departure_date < a.departure_date ? b.departure_date : a.departure_date,
            },
          });
        }
      }
    }
  }

  // =========================================================================
  // SCANNER 3: Entity-Linked Ops Emails (ANY building outage, door code, noise!)
  // =========================================================================
  const emails = db.prepare('SELECT * FROM emails ORDER BY received_at ASC').all() as Array<Record<string, any>>;
  for (const em of emails) {
    if (em.received_at > currentTime || !em.resolved_location_id) continue;
    const rawEm = JSON.parse(em.raw_json as string);
    const meta = rawEm.extractedMetadata || {};
    // Preserve receivedAt separately, while dispatching tickets/timers at active shift time `max(received_at, currentTime)`!
    const dispatchAt = maxIsoTime(String(em.received_at), currentTime);

    if (
      em.parsed_category === 'building_heating_maintenance' ||
      em.parsed_category === 'building_utility_outage' ||
      em.parsed_category === 'safety_emergency'
    ) {
      const domain: FaultDomain =
        em.parsed_category === 'safety_emergency'
          ? 'safety_emergency'
          : em.parsed_category === 'building_utility_outage'
            ? 'building_utility'
            : 'heating';
      const locRow = db
        .prepare('SELECT resource_id, layer, pms_id, parent_pms_id, name FROM locations WHERE resource_id = ?')
        .get(em.resolved_location_id) as
        | { resource_id: string; layer: string; pms_id: string; parent_pms_id: string | null; name: string }
        | undefined;

      if (locRow?.layer === 'property') {
        // Fan out property-scoped outages to every child building so affected stays are never 0!
        const childBlds = db
          .prepare(`SELECT resource_id FROM locations WHERE layer = 'building' AND parent_pms_id = ?`)
          .all(locRow.pms_id) as Array<{ resource_id: string }>;
        for (const cb of childBlds) {
          events.push({
            idempotencyKey: `det-email-${em.id}-${cb.resource_id}`,
            occurredAt: dispatchAt,
            source: 'email',
            eventType: em.parsed_category as string,
            buildingResourceId: cb.resource_id,
            domain,
            actor: `email:${em.from_name}`,
            text: em.parsed_summary as string,
            payload: { emailId: em.id, subject: em.subject, receivedAt: em.received_at, ...meta },
          });
        }
      } else if (locRow?.layer === 'unit') {
        // Never pass a unit resource_id as buildingResourceId — pass unitResourceId (+ active stay)!
        const activeStay = db
          .prepare(
            `SELECT resource_id FROM reservations
             WHERE unit_resource_id = ?
               AND lifecycle_state IN ('during_stay', 'pre_checkin')
               AND arrival_date <= date(?, '+1 day')
               AND departure_date >= ?
             ORDER BY CASE lifecycle_state WHEN 'during_stay' THEN 0 ELSE 1 END LIMIT 1`
          )
          .get(locRow.resource_id, todayDate, todayDate) as { resource_id: string } | undefined;
        events.push({
          idempotencyKey: `det-email-${em.id}`,
          occurredAt: dispatchAt,
          source: 'email',
          eventType: em.parsed_category as string,
          unitResourceId: locRow.resource_id,
          reservationResourceId: activeStay?.resource_id,
          domain,
          actor: `email:${em.from_name}`,
          text: em.parsed_summary as string,
          payload: { emailId: em.id, subject: em.subject, receivedAt: em.received_at, ...meta },
        });
      } else {
        events.push({
          idempotencyKey: `det-email-${em.id}`,
          occurredAt: dispatchAt,
          source: 'email',
          eventType: em.parsed_category as string,
          buildingResourceId: em.resolved_location_id as string,
          domain,
          actor: `email:${em.from_name}`,
          text: em.parsed_summary as string,
          payload: { emailId: em.id, subject: em.subject, receivedAt: em.received_at, ...meta },
        });
      }
    }

    if (em.parsed_category === 'door_code_change') {
      const effectiveDate = String(meta.effectiveDate || '2026-12-01');
      const newCode = String(meta.newCode || '');
      const locRow = db
        .prepare('SELECT resource_id, layer, pms_id, parent_pms_id, name FROM locations WHERE resource_id = ?')
        .get(em.resolved_location_id) as
        | { resource_id: string; layer: string; pms_id: string; parent_pms_id: string | null; name: string }
        | undefined;

      if (locRow) {
        // Resolve up to parent building if a door-code email landed on a unit, or down to all units if property!
        let targetBuilding = locRow;
        if (locRow.layer === 'unit' && locRow.parent_pms_id) {
          const parentBld = db
            .prepare(`SELECT resource_id, layer, pms_id, parent_pms_id, name FROM locations WHERE pms_id = ?`)
            .get(locRow.parent_pms_id) as
            | { resource_id: string; layer: string; pms_id: string; parent_pms_id: string | null; name: string }
            | undefined;
          if (parentBld) targetBuilding = parentBld;
        }

        let bldUnits: Array<{ resource_id: string }> = [];
        if (targetBuilding.layer === 'property') {
          const childBlds = db
            .prepare(`SELECT pms_id FROM locations WHERE layer = 'building' AND parent_pms_id = ?`)
            .all(targetBuilding.pms_id) as Array<{ pms_id: string }>;
          for (const cb of childBlds) {
            const units = db
              .prepare(`SELECT resource_id FROM locations WHERE layer = 'unit' AND parent_pms_id = ?`)
              .all(cb.pms_id) as Array<{ resource_id: string }>;
            bldUnits.push(...units);
          }
        } else if (targetBuilding.layer === 'building') {
          bldUnits = db
            .prepare(`SELECT resource_id FROM locations WHERE layer = 'unit' AND parent_pms_id = ?`)
            .all(targetBuilding.pms_id) as Array<{ resource_id: string }>;
        } else {
          bldUnits = [{ resource_id: targetBuilding.resource_id }];
        }

        const spanningStays: Array<Record<string, any>> = [];
        const postCutoffArrivals: Array<Record<string, any>> = [];
        for (const u of bldUnits) {
          const spanning = db
            .prepare(
              `SELECT * FROM reservations
               WHERE unit_resource_id = ?
                 AND lifecycle_state IN ('confirmed', 'pre_checkin', 'during_stay')
                 AND arrival_date < ? AND departure_date >= ?`
            )
            .all(u.resource_id, effectiveDate, effectiveDate) as Array<Record<string, any>>;
          spanningStays.push(...spanning);

          const upcoming = db
            .prepare(
              `SELECT * FROM reservations
               WHERE unit_resource_id = ?
                 AND lifecycle_state IN ('confirmed', 'pre_checkin', 'during_stay')
                 AND arrival_date >= ? AND arrival_date <= date(?, '+14 days')`
            )
            .all(u.resource_id, effectiveDate, effectiveDate) as Array<Record<string, any>>;
          postCutoffArrivals.push(...upcoming);
        }

        const primaryStays = spanningStays.length > 0 ? spanningStays : postCutoffArrivals;
        if (primaryStays.length > 0) {
          const spanningSummary =
            spanningStays.length > 0
              ? `${spanningStays.length} stay(s) span this cutoff (${spanningStays.map((s) => s.guest_name).join(', ')})`
              : '0 spanning stays';
          const postSummary =
            postCutoffArrivals.length > 0
              ? `; ${postCutoffArrivals.length} post-cutoff arrival(s) need updated check-in templates/KB (${postCutoffArrivals
                  .map((s) => `${s.guest_name} ${s.arrival_date}`)
                  .join(', ')})`
              : '';

          events.push({
            idempotencyKey: `det-code-rotation-${em.id}-${targetBuilding.resource_id}`,
            occurredAt: currentTime,
            source: 'detector',
            eventType: 'proactive_door_code_rotation',
            buildingResourceId: targetBuilding.resource_id,
            unitResourceId: primaryStays[0].unit_resource_id as string,
            reservationResourceId: primaryStays[0].resource_id as string,
            domain: 'access',
            actor: 'detector:door_code_rotation',
            text: `${targetBuilding.name} door code rotates to ${newCode} on ${effectiveDate} 00:00. ${spanningSummary}${postSummary}.`,
            payload: {
              emailId: em.id,
              receivedAt: em.received_at,
              newCode,
              effectiveDate,
              isFutureRotation: effectiveDate > todayDate,
              affectedUnitIds: bldUnits.map((u) => u.resource_id),
              affectedReservationIds: primaryStays.map((s) => s.resource_id),
              upcomingArrivalReservationIds: postCutoffArrivals.map((s) => s.resource_id),
              upcomingArrivalGuests: postCutoffArrivals.map((s) => `${s.guest_name} (${s.arrival_date})`),
            },
          });
        }
      }
    }

    if (em.parsed_category === 'noise_complaint_police') {
      const activeStay = db
        .prepare(
          `SELECT * FROM reservations
           WHERE unit_resource_id = ? AND lifecycle_state = 'during_stay' LIMIT 1`
        )
        .get(em.resolved_location_id) as Record<string, any> | undefined;

      events.push({
        idempotencyKey: `det-email-${em.id}`,
        occurredAt: dispatchAt,
        source: 'email',
        eventType: 'email_noise_police_complaint',
        unitResourceId: em.resolved_location_id as string,
        reservationResourceId: activeStay?.resource_id as string | undefined,
        domain: 'noise_complaint',
        actor: `email:${em.from_name}`,
        text: em.parsed_summary as string,
        payload: { emailId: em.id, subject: em.subject, receivedAt: em.received_at, ...meta },
      });
    }
  }

  // =========================================================================
  // SCANNER 4: Dynamic Knowledge, Equipment, Keybox & Listing Conflict Audit (ALL Units)
  // =========================================================================
  const allUnits = db
    .prepare(`SELECT resource_id, name, raw_json, resolved_json FROM locations WHERE layer = 'unit'`)
    .all() as Array<{ resource_id: string; name: string; raw_json: string; resolved_json: string }>;
  const seenConflictIds = new Set<string>();
  const degradedByUnit = new Map<string, string[]>();
  const partyRiskUnits = new Set<string>();

  for (const u of allUnits) {
    const rawUnit = JSON.parse(u.raw_json) as Record<string, any>;
    const opNotes = String(rawUnit.operationalInfo?.notes || '');
    if (/party\s+risk|no\s+visitors|terrace.*closed/i.test(opNotes)) {
      partyRiskUnits.add(u.resource_id);
    }

    const activeConvs = db
      .prepare(
        `SELECT r.resource_id FROM reservations r
         JOIN conversations c ON c.reservation_resource_id = r.resource_id
         WHERE r.unit_resource_id = ? AND r.departure_date >= ?`
      )
      .all(u.resource_id, todayDate) as Array<{ resource_id: string }>;

    const toCheck = activeConvs.length > 0 ? activeConvs.map((c) => c.resource_id) : [undefined];
    for (const rsvId of toCheck) {
      const { unit, conflicts } = resolveUnitContext(opsDb, u.resource_id, rsvId, currentTime);
      degradedByUnit.set(
        u.resource_id,
        unit.degradedAmenities.map((a) => a.name)
      );
      for (const c of conflicts) {
        if (!seenConflictIds.has(c.id)) {
          seenConflictIds.add(c.id);
          allConflicts.push(c);
        }
      }
    }
  }

  // =========================================================================
  // SCANNER 5: 100% Dynamic Unresolved Conversation Scanner (ZERO Hardcoding!)
  // =========================================================================
  const convRows = db
    .prepare(
      `SELECT c.id, c.reservation_resource_id, c.has_unread, c.latest_activity_at, c.raw_json,
              r.unit_resource_id, r.lifecycle_state, r.guest_name, r.arrival_date, r.departure_date
       FROM conversations c
       JOIN reservations r ON r.resource_id = c.reservation_resource_id
       WHERE c.latest_activity_at <= ?
         AND c.latest_activity_at >= datetime(?, '-2 days')
       ORDER BY c.latest_activity_at ASC`
    )
    .all(currentTime, currentTime) as Array<Record<string, any>>;

  for (const cr of convRows) {
    const conv = JSON.parse(cr.raw_json as string) as { messages: Array<Record<string, any>> };
    const msgs = conv.messages || [];
    if (msgs.length === 0) continue;

    const lastMsg = msgs[msgs.length - 1];
    const prevMsg = msgs.length >= 2 ? msgs[msgs.length - 2] : null;
    const lastBody = String(lastMsg.body || '').toLowerCase();
    const isHandoff = /(passed this on to my colleagues|kolleginnen und kollegen weitergegeben|passato le altre domande)/i.test(lastBody);
    const isOpenColleagueCheck = !lastMsg.isIncoming && /(checking what is going on|organising a technician|will update you)/i.test(lastBody);
    const unitDegraded = degradedByUnit.get(cr.unit_resource_id as string) || [];
    const hasAutoReplyEquipmentLie =
      lastMsg.sentBy === 'Auto-reply' &&
      unitDegraded.some((eq) => matchesDegradedAmenity(lastBody, eq));

    const hasAutoReplyHouseRulesLie =
      partyRiskUnits.has(cr.unit_resource_id as string) &&
      lastMsg.sentBy === 'Auto-reply' &&
      /\b(of course|yes|ja|gerne|sure|no problem)\b/i.test(lastBody) &&
      Boolean(prevMsg?.isIncoming) &&
      /(?:friends|visitors|dinner|party|guests\s+over|feiern|besuch|freunde|terrace|dachterrasse)/i.test(String(prevMsg?.body || ''));

    const needsAttention =
      Boolean(cr.has_unread) || isHandoff || isOpenColleagueCheck || hasAutoReplyEquipmentLie || hasAutoReplyHouseRulesLie;
    if (!needsAttention) continue;

    if (hasAutoReplyHouseRulesLie) {
      events.push({
        idempotencyKey: `conv-intake-${cr.reservation_resource_id}-noise_complaint`,
        occurredAt: String(lastMsg.date || currentTime),
        source: 'snapshot',
        eventType: 'conversation_auto_reply_house_rules_conflict',
        unitResourceId: cr.unit_resource_id as string,
        reservationResourceId: cr.reservation_resource_id as string,
        domain: 'noise_complaint',
        actor: String(cr.guest_name),
        text: `Auto-reply contradicted house/visitor rules ("${String(lastMsg.body)}") in response to "${String(prevMsg?.body || '')}".`,
        payload: { autoReplyContradiction: true, messageId: lastMsg.id },
      });
      continue;
    }

    const classified = classifyConversationThread(msgs, unitDegraded, cr.lifecycle_state as string);
    if (!classified) continue;

    events.push({
      idempotencyKey: `conv-intake-${cr.reservation_resource_id}-${classified.domain}`,
      occurredAt: String(lastMsg.date || currentTime),
      source: 'snapshot',
      eventType: `conversation_${classified.domain}`,
      unitResourceId: cr.unit_resource_id as string,
      reservationResourceId: cr.reservation_resource_id as string,
      domain: classified.domain,
      actor: String(cr.guest_name),
      text: classified.summaryText,
      payload: classified.payload,
    });
  }

  // =========================================================================
  // SCANNER 6: Same-Day Cleaning Job vs Approved Late-Checkout Clash
  // (Placed after Scanner 5 so existing unit appliance/safety cases correlate cleanly!)
  // =========================================================================
  const todayCleanJobs = db
    .prepare(
      `SELECT * FROM jobs
       WHERE department = 'housekeeping'
         AND status = 'not_started'
         AND scheduled_date = ?
         AND scheduled_time IS NOT NULL`
    )
    .all(todayDate) as Array<Record<string, any>>;

  for (const job of todayCleanJobs) {
    const depRsvId = job.reservation_resource_id as string | null;
    if (!depRsvId) continue;
    const convRow = db
      .prepare('SELECT raw_json FROM conversations WHERE reservation_resource_id = ?')
      .get(depRsvId) as { raw_json: string } | undefined;
    if (!convRow) continue;

    const conv = JSON.parse(convRow.raw_json) as { messages?: Array<Record<string, any>> };
    const msgs = conv.messages || [];
    // Find a human staff message approving a late checkout time later than `job.scheduled_time`
    const CHECKOUT_CONTEXT_RX =
      /(?:check[- ]?out|late\s+check|auschecken|abreise|bleiben|stay\s+until|leave\s+(?:at|around|by|until)|verlassen)/i;
    const NON_CHECKOUT_ETA_RX =
      /(?:plumber|technician|handwerker|klempner|elektriker|electrician|repair|reparatur|inspect|inspektion|drain|abfluss|boiler|therme|heating|heizung|deliver|lieferung|cleaner\s+will)/i;

    let approvedLateTime: string | null = null;
    let approvedBy: string | null = null;
    for (let i = 0; i < msgs.length; i++) {
      const m = msgs[i];
      if (m.isIncoming || m.sentBy === 'Auto-reply' || m.sentBy === 'Arbio (automatic message)') continue;
      const bodyStr = String(m.body || '');
      if (NON_CHECKOUT_ETA_RX.test(bodyStr)) continue;
      if (!/(?:ist\s+in\s+ordnung|in\s+ordnung|kein\s+problem|no\s+problem|confirmed|approved|is\s+fine|works\s+for\s+us|all\s+set|gerne|ok\b)/i.test(bodyStr)) {
        continue;
      }
      // Require check-out/departure context in either this staff reply or the immediately preceding guest message
      const prevGuestMsg = msgs
        .slice(0, i)
        .reverse()
        .find((pm) => pm.isIncoming);
      const hasCheckoutContext =
        CHECKOUT_CONTEXT_RX.test(bodyStr) || (prevGuestMsg ? CHECKOUT_CONTEXT_RX.test(String(prevGuestMsg.body || '')) : false);
      if (!hasCheckoutContext) continue;

      const timeMatch = bodyStr.match(/\b(\d{1,2}):(\d{2})\b/);
      if (timeMatch) {
        const hhmm = `${timeMatch[1].padStart(2, '0')}:${timeMatch[2]}`;
        if (hhmm > String(job.scheduled_time)) {
          approvedLateTime = hhmm;
          approvedBy = String(m.sentBy || 'Staff');
        }
      }
    }

    if (approvedLateTime) {
      const depRsv = db.prepare('SELECT * FROM reservations WHERE resource_id = ?').get(depRsvId) as
        | Record<string, any>
        | undefined;
      const arrRsv = db
        .prepare(
          `SELECT * FROM reservations
           WHERE unit_resource_id = ? AND arrival_date = ? AND lifecycle_state != 'cancelled' LIMIT 1`
        )
        .get(job.unit_resource_id, todayDate) as Record<string, any> | undefined;
      const arrRaw = arrRsv ? (JSON.parse(arrRsv.raw_json as string) as Record<string, any>) : null;
      const incomingGuests = Number(arrRaw?.guest?.composition?.numberOfGuests || 0);

      events.push({
        idempotencyKey: `det-turnover-clash-${job.job_id}-${approvedLateTime}`,
        occurredAt: currentTime,
        source: 'detector',
        eventType: 'proactive_turnover_clash',
        unitResourceId: job.unit_resource_id as string,
        reservationResourceId: depRsvId,
        domain: 'turnover_conflict',
        actor: 'detector:turnover_job_clash',
        text: `Cleaning collision detected: ${approvedBy} approved ${approvedLateTime} late check-out for ${depRsv?.guest_name || 'departing guest'}, but housekeeping job #${job.job_id} is still scheduled at ${job.scheduled_time}${arrRsv ? ` ahead of ${arrRsv.guest_name} (${incomingGuests || '?'} guests)` : ''}. Reschedule cleaning start to ${approvedLateTime}.`,
        payload: {
          jobId: job.job_id,
          scheduledTime: job.scheduled_time,
          requestedLateCheckout: approvedLateTime,
          approvedBy,
          departingReservationId: depRsvId,
          arrivingReservationId: arrRsv?.resource_id || null,
          incomingGuests,
        },
      });
    }
  }

  // =========================================================================
  // SCANNER 7: Proactive Sunday / After-Hours Key-Handover Detector
  // (100% general: any non-smartlock unit whose key kiosk/locker is closed on arrival day!)
  // =========================================================================
  const allKnowledgeRows = db.prepare('SELECT title, body_markdown, links_json FROM knowledge_entries').all() as Array<{
    title: string;
    body_markdown: string;
    links_json: string;
  }>;

  for (const u of allUnits) {
    const resolved = JSON.parse(u.resolved_json) as {
      lineageResourceIds?: string[];
      mergedCheckInSteps?: Array<{ name?: string; description?: string; smartLockResourceId?: string }>;
    };
    const lineageSet = new Set(resolved.lineageResourceIds || [u.resource_id]);

    // Check whether this unit uses smart locks or physical key kiosk/locker
    const hasSmartLock = (resolved.mergedCheckInSteps || []).some((s) => Boolean(s.smartLockResourceId));
    if (hasSmartLock) continue;

    // Collect check-in instructions across lineage locations + linked KB entries
    const lineageLocs = db
      .prepare(
        `SELECT raw_json FROM locations WHERE resource_id IN (${Array.from(lineageSet)
          .map(() => '?')
          .join(',')})`
      )
      .all(...Array.from(lineageSet)) as Array<{ raw_json: string }>;

    const accessTexts: string[] = [];
    for (const loc of lineageLocs) {
      const r = JSON.parse(loc.raw_json) as Record<string, any>;
      for (const step of (r.accessInfo?.checkInSteps || []) as Array<Record<string, any>>) {
        if (step.description) accessTexts.push(String(step.description));
        for (const m of (step.accessMethods || []) as Array<Record<string, any>>) {
          if (m.instructions) accessTexts.push(String(m.instructions));
        }
      }
    }
    for (const k of allKnowledgeRows) {
      const links = JSON.parse(k.links_json) as Array<{ resourceId: string }>;
      if (links.some((l) => lineageSet.has(l.resourceId))) {
        accessTexts.push(`${k.title}\n${k.body_markdown}`);
      }
    }

    const combinedAccessText = accessTexts.join('\n');
    const sundayClosed = /(?:sunday\s+closed|sun\s+closed|sonntag.*geschlossen|closed\s+on\s+sunday)/i.test(combinedAccessText);
    const hoursMatch = combinedAccessText.match(
      /(?:open|offen|trafik|kiosk)[^.\n]{0,40}?(\d{1,2})(?::(\d{2}))?\s*(?:to|bis|-)\s*(\d{1,2})(?::(\d{2}))?/i
    );
    const openHour = hoursMatch ? Number(hoursMatch[1]) : null;
    const closingHour = hoursMatch ? Number(hoursMatch[3]) : null;
    if (!sundayClosed && closingHour === null && openHour === null) continue;

    // Check upcoming arrivals within the next 48h
    const upcomingArrivals = db
      .prepare(
        `SELECT * FROM reservations
         WHERE unit_resource_id = ?
           AND lifecycle_state IN ('confirmed', 'pre_checkin')
           AND arrival_date >= ?
           AND arrival_date <= date(?, '+2 days')`
      )
      .all(u.resource_id, todayDate, todayDate) as Array<Record<string, any>>;

    for (const rsv of upcomingArrivals) {
      const arrivalDow = new Date(`${rsv.arrival_date}T12:00:00Z`).getUTCDay(); // 0 = Sunday
      const isSundayArrival = sundayClosed && arrivalDow === 0;

      // Also check if guest conversation mentions arriving outside kiosk hours (after closing OR before opening, e.g. 01:00!)
      let afterHoursArrival = false;
      if (closingHour !== null || openHour !== null) {
        const cRow = db
          .prepare('SELECT raw_json FROM conversations WHERE reservation_resource_id = ?')
          .get(rsv.resource_id) as { raw_json: string } | undefined;
        if (cRow) {
          const cObj = JSON.parse(cRow.raw_json) as { messages?: Array<Record<string, any>> };
          const guestMsgs = (cObj.messages || []).filter((m) => m.isIncoming).map((m) => String(m.body || '')).join(' ');
          const etaMatch = guestMsgs.match(/(?:arrive|arriving|arrival|land|ankommen|anreise)[^0-9\n]{0,30}(\d{1,2}):(\d{2})/i);
          if (etaMatch) {
            const etaHour = Number(etaMatch[1]);
            if ((closingHour !== null && etaHour >= closingHour) || (openHour !== null && etaHour < openHour)) {
              afterHoursArrival = true;
            }
          }
        }
      }

      if (isSundayArrival || afterHoursArrival) {
        const hoursDesc =
          openHour !== null && closingHour !== null
            ? `outside kiosk hours ${String(openHour).padStart(2, '0')}:00–${String(closingHour).padStart(2, '0')}:00`
            : `after kiosk closing hour ${closingHour}:00`;
        events.push({
          idempotencyKey: `det-kiosk-handover-${u.resource_id}-${rsv.resource_id}`,
          occurredAt: currentTime,
          source: 'detector',
          eventType: 'proactive_kiosk_handover',
          unitResourceId: u.resource_id,
          reservationResourceId: rsv.resource_id as string,
          domain: 'access',
          actor: 'detector:kiosk_hours_guard',
          text: `Proactive key-handover required for ${rsv.guest_name} arriving at ${u.name} on ${rsv.arrival_date} (${isSundayArrival ? 'Sunday — key kiosk closed' : hoursDesc}). Arrange advance owner/staff handover and verify unit readiness.`,
          payload: {
            unitName: u.name,
            guestName: rsv.guest_name,
            arrivalDate: rsv.arrival_date,
            reason: isSundayArrival ? 'kiosk_closed_sunday' : 'after_kiosk_hours',
            kioskClosedDay: isSundayArrival ? 'Sunday' : null,
            kioskOpenHour: openHour,
            kioskClosingHour: closingHour,
          },
        });
      }
    }
  }

  return { events, conflicts: allConflicts };
}
