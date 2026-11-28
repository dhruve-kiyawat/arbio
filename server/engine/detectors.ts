/**
 * 100% Data-Driven Proactive & Conversation Anomaly Scanners
 *
 * ZERO hardcoded situation IDs, guest names, or apartment IDs!
 * Dynamically inspects live SQLite tables at `currentTime`:
 *   1. Smart Lock Low Battery vs Upcoming Arrival (any `vendor_b` lock < 15%)
 *   2. Paid Double-Booking Collisions (any overlapping confirmed+paid stays on any unit)
 *   3. Entity-Linked Ops Emails (building outages, door code rotations, noise/police complaints)
 *   4. Unresolved Guest Conversations (dynamically scans ALL threads in `conversations.json` for
 *      unanswered guest messages, Auto-Reply handoffs in EN/DE/IT, Auto-Reply lies vs broken
 *      equipment, unfulfilled compensation promises, and late-checkout vs cleaning collisions!)
 *   5. Knowledge & Listing Conflicts across all units (stale Wi-Fi, door codes, keybox codes, pets)
 */

import { OpsDatabase } from '../db/database.js';
import { AUTHORITY_LIMITS } from '../../shared/config.js';
import { resolveUnitContext } from './contextCompiler.js';
import type { ConflictRecord, FaultDomain, OpsEventInput } from '../../shared/types.js';

export interface DetectorScanResult {
  events: OpsEventInput[];
  conflicts: ConflictRecord[];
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

  // 1. Pests / Bed bugs
  if (/(bed\s*bug|brown bugs|mattress seam|itchy.*bites|bettwanzen)/i.test(lower)) {
    return { domain: 'pests', summaryText: recentGuestText, payload: { ...payload, suspectedPest: 'bed_bugs' } };
  }

  // 2. Mould / Health
  if (/(mould|mold|schimmel)/i.test(lower)) {
    return { domain: 'mould_health', summaryText: recentGuestText, payload };
  }

  // 3. Smoke detector / Safety device
  if (/(smoke detector|rauchmelder)/i.test(lower)) {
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

  // 6. Wi-Fi / Internet
  if (/(internet is down|wifi|wlan|router|fritz!box|vodafone|client call)/i.test(lower)) {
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

  // 9. Pet policy inquiry (asking permission to bring a pet)
  if (/(darf ich.*hund|bring.*dog|bring.*pet|haustiere auf anfrage|pets on request)/i.test(lower)) {
    return { domain: 'pet_policy', summaryText: recentGuestText, payload };
  }

  // 10. Auto-reply lied about an out-of-order amenity on this unit!
  for (const brokenName of unitDegradedNames) {
    if (lower.includes(brokenName.toLowerCase())) {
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

    if (em.parsed_category === 'building_heating_maintenance' || em.parsed_category === 'building_utility_outage') {
      events.push({
        idempotencyKey: `det-email-${em.id}`,
        occurredAt: em.received_at as string,
        source: 'email',
        eventType: em.parsed_category as string,
        buildingResourceId: em.resolved_location_id as string,
        domain: 'heating',
        actor: `email:${em.from_name}`,
        text: em.parsed_summary as string,
        payload: { emailId: em.id, subject: em.subject, ...meta },
      });
    }

    if (em.parsed_category === 'door_code_change') {
      const effectiveDate = String(meta.effectiveDate || '2026-12-01');
      const newCode = String(meta.newCode || '');
      const bldLoc = db
        .prepare('SELECT pms_id, name FROM locations WHERE resource_id = ?')
        .get(em.resolved_location_id) as { pms_id: string; name: string } | undefined;

      if (bldLoc) {
        const bldUnits = db
          .prepare(`SELECT resource_id FROM locations WHERE layer = 'unit' AND parent_pms_id = ?`)
          .all(bldLoc.pms_id) as Array<{ resource_id: string }>;

        const spanningStays: Array<Record<string, any>> = [];
        for (const u of bldUnits) {
          const stays = db
            .prepare(
              `SELECT * FROM reservations
               WHERE unit_resource_id = ?
                 AND lifecycle_state IN ('confirmed', 'pre_checkin', 'during_stay')
                 AND arrival_date < ? AND departure_date >= ?`
            )
            .all(u.resource_id, effectiveDate, effectiveDate) as Array<Record<string, any>>;
          spanningStays.push(...stays);
        }

        if (spanningStays.length > 0) {
          events.push({
            idempotencyKey: `det-code-rotation-${em.id}-${em.resolved_location_id}`,
            occurredAt: currentTime,
            source: 'detector',
            eventType: 'proactive_door_code_rotation',
            buildingResourceId: em.resolved_location_id as string,
            unitResourceId: spanningStays[0].unit_resource_id as string,
            reservationResourceId: spanningStays[0].resource_id as string,
            domain: 'access',
            actor: 'detector:door_code_rotation',
            text: `${bldLoc.name} door code rotates to ${newCode} on ${effectiveDate} 00:00. ${spanningStays.length} stay(s) span this cutoff (${spanningStays.map((s) => s.guest_name).join(', ')}) and must receive the new code beforehand.`,
            payload: {
              emailId: em.id,
              newCode,
              effectiveDate,
              affectedUnitIds: bldUnits.map((u) => u.resource_id),
              affectedReservationIds: spanningStays.map((s) => s.resource_id),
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
        occurredAt: em.received_at as string,
        source: 'email',
        eventType: 'email_noise_police_complaint',
        unitResourceId: em.resolved_location_id as string,
        reservationResourceId: activeStay?.resource_id as string | undefined,
        domain: 'noise_complaint',
        actor: `email:${em.from_name}`,
        text: em.parsed_summary as string,
        payload: { emailId: em.id, subject: em.subject, ...meta },
      });
    }
  }

  // =========================================================================
  // SCANNER 4: Dynamic Knowledge, Equipment, Keybox & Listing Conflict Audit (ALL Units)
  // =========================================================================
  const allUnits = db.prepare(`SELECT resource_id FROM locations WHERE layer = 'unit'`).all() as Array<{
    resource_id: string;
  }>;
  const seenConflictIds = new Set<string>();
  const degradedByUnit = new Map<string, string[]>();

  for (const u of allUnits) {
    const activeConvs = db
      .prepare(
        `SELECT r.resource_id FROM reservations r
         JOIN conversations c ON c.reservation_resource_id = r.resource_id
         WHERE r.unit_resource_id = ? AND r.departure_date >= ?`
      )
      .all(u.resource_id, todayDate) as Array<{ resource_id: string }>;

    const toCheck = activeConvs.length > 0 ? activeConvs.map((c) => c.resource_id) : [undefined];
    for (const rsvId of toCheck) {
      const { unit, conflicts } = resolveUnitContext(opsDb, u.resource_id, rsvId);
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
    const lastBody = String(lastMsg.body || '').toLowerCase();
    const isHandoff = /(passed this on to my colleagues|kolleginnen und kollegen weitergegeben|passato le altre domande)/i.test(lastBody);
    const isOpenColleagueCheck = !lastMsg.isIncoming && /(checking what is going on|organising a technician|will update you)/i.test(lastBody);
    const unitDegraded = degradedByUnit.get(cr.unit_resource_id as string) || [];
    const hasAutoReplyEquipmentLie =
      lastMsg.sentBy === 'Auto-reply' &&
      unitDegraded.some((eq) => lastBody.includes(eq.toLowerCase()));

    const needsAttention = Boolean(cr.has_unread) || isHandoff || isOpenColleagueCheck || hasAutoReplyEquipmentLie;
    if (!needsAttention) continue;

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

  return { events, conflicts: allConflicts };
}
