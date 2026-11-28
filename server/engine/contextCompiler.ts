/**
 * Deterministic Grounded Context Compiler — 100% Data-Driven Truth Reconciliation
 *
 * Compiles a strictly ranked Fact Ledger for ANY reservation or unit across Arbio:
 *   Trust Rank 1: Live IoT telemetry, structured equipment status, maxPetsAllowed, active L3 Incidents
 *   Trust Rank 2: Timestamped entity-linked ops emails, cleaning/repair job notes
 *   Trust Rank 3: Structured unit profile (wifiDetails, technical, keybox notes, merged 4-layer check-in)
 *   Trust Rank 4: Unstructured `knowledge.json` hints — AUTOMATICALLY QUARANTINED when contradicted
 *                 by a higher-trust / newer source (stale Wi-Fi router, outdated monthly door code,
 *                 conflicting backup keybox codes like 2580 vs 1937, out-of-order equipment, pet rules).
 */

import { OpsDatabase } from '../db/database.js';
import type {
  CompiledGuestContext,
  ConflictRecord,
  FactEntry,
  FaultDomain,
  ResolvedCheckInStep,
  ResolvedUnitContext,
  ScopeType,
  Severity,
} from '../../shared/types.js';

interface LocationRow {
  resource_id: string;
  layer: string;
  pms_id: string;
  name: string;
  sku: string | null;
  city: string | null;
  raw_json: string;
  resolved_json: string;
}

/** Dynamically extracts the property owner from `people_teams` + property operational notes. */
function findOwnerForUnit(opsDb: OpsDatabase, propertyName: string, unitName: string, inheritedNotes: string[]): string | null {
  const owners = opsDb.db
    .prepare(`SELECT name, description FROM people_teams WHERE type = 'Owner'`)
    .all() as Array<{ name: string; description: string }>;

  const propLower = propertyName.toLowerCase().split(' ')[0];
  const unitLower = unitName.toLowerCase();
  const notesJoined = inheritedNotes.join(' ').toLowerCase();

  for (const o of owners) {
    const descLower = String(o.description || '').toLowerCase();
    const nameLower = String(o.name || '').toLowerCase();
    if (
      (propLower && (descLower.includes(propLower) || notesJoined.includes(nameLower.split(' ')[0]))) ||
      (unitLower && descLower.includes(unitLower.split(' ')[0]))
    ) {
      return `${o.name}${o.description ? ` (${o.description.replace(/^Owner of [^.]+\.\s*/i, '').trim() || o.name})` : ''}`.replace(/\s*\(\)\s*$/, '');
    }
  }
  return null;
}

export function resolveUnitContext(
  opsDb: OpsDatabase,
  unitResourceId: string,
  reservationResourceId?: string
): { unit: ResolvedUnitContext; facts: FactEntry[]; conflicts: ConflictRecord[] } {
  const db = opsDb.db;
  const row = db
    .prepare('SELECT * FROM locations WHERE resource_id = ?')
    .get(unitResourceId) as LocationRow | undefined;

  if (!row) {
    throw new Error(`Unit not found: ${unitResourceId}`);
  }

  const rawUnit = JSON.parse(row.raw_json) as Record<string, any>;
  const resolved = JSON.parse(row.resolved_json) as {
    city: string;
    propertyName: string;
    buildingName: string;
    cityResourceId: string;
    propertyResourceId: string;
    buildingResourceId: string;
    lineageResourceIds: string[];
    mergedCheckInSteps: ResolvedCheckInStep[];
    inheritedOperationalNotes: string[];
  };

  // Attach live smart lock telemetry and reservation access codes
  const accessCodes = reservationResourceId
    ? (db
        .prepare('SELECT * FROM access_codes WHERE reservation_resource_id = ?')
        .all(reservationResourceId) as Array<Record<string, any>>)
    : [];
  const codeByLockId = new Map<string, string>();
  for (const ac of accessCodes) {
    codeByLockId.set(ac.smart_lock_resource_id, ac.code);
  }

  const lockIds = new Set<string>();
  const checkInSteps: ResolvedCheckInStep[] = resolved.mergedCheckInSteps.map((step) => {
    if (step.smartLockResourceId) {
      lockIds.add(step.smartLockResourceId);
      const liveDev = db
        .prepare('SELECT * FROM smart_lock_devices WHERE resource_id = ?')
        .get(step.smartLockResourceId) as Record<string, any> | undefined;
      return {
        ...step,
        batteryLevel: liveDev ? (liveDev.battery_level as number | null) : step.batteryLevel,
        lockState: liveDev ? (liveDev.lock_state as string) : step.lockState,
        accessCode: codeByLockId.get(step.smartLockResourceId),
      };
    }
    return step;
  });

  const locks = Array.from(lockIds)
    .map((id) => db.prepare('SELECT * FROM smart_lock_devices WHERE resource_id = ?').get(id) as Record<string, any> | undefined)
    .filter((d): d is Record<string, any> => Boolean(d))
    .map((d) => ({
      resourceId: d.resource_id as string,
      name: d.name as string,
      provider: d.provider as string,
      batteryLevel: d.battery_level as number | null,
      lockState: d.lock_state as string,
      lastSeenAt: d.last_seen_at as string,
    }));

  // Split amenities deterministically into operational vs degraded/out-of-order
  const allAmenities = (rawUnit.equipmentAndAmenities || []) as Array<Record<string, any>>;
  const availableAmenities = allAmenities
    .filter((a) => a.status === 'operational')
    .map((a) => ({
      resourceId: a.resourceId as string,
      name: a.name as string,
      status: a.status as string,
      notes: (a.notes as string | null) ?? null,
    }));
  const degradedAmenities = allAmenities
    .filter((a) => a.status !== 'operational')
    .map((a) => ({
      resourceId: a.resourceId as string,
      name: a.name as string,
      status: a.status as string,
      statusNote: (a.statusNote as string | null) ?? null,
    }));

  // Load linked emails across the unit's 4-level lineage
  const lineageSet = new Set(resolved.lineageResourceIds);
  const allEmails = db.prepare('SELECT * FROM emails ORDER BY received_at DESC').all() as Array<Record<string, any>>;
  const linkedEmails = allEmails
    .filter((e) => e.resolved_location_id && lineageSet.has(e.resolved_location_id as string))
    .map((e) => ({
      id: e.id as string,
      receivedAt: e.received_at as string,
      fromName: e.from_name as string,
      subject: e.subject as string,
      summary: e.parsed_summary as string,
      category: e.parsed_category as string,
      extractedMetadata: JSON.parse(e.raw_json as string)?.extractedMetadata || {},
    }));

  // Load knowledge entries linked to this unit or any ancestor
  const allKnowledge = db.prepare('SELECT * FROM knowledge_entries').all() as Array<Record<string, any>>;
  const linkedKnowledge = allKnowledge.filter((k) => {
    const links = JSON.parse(k.links_json as string) as Array<{ resourceId: string }>;
    return links.some((l) => lineageSet.has(l.resourceId));
  });

  // Dynamically discover owner & owner constraints from property notes + knowledge entries
  const ownerName = findOwnerForUnit(opsDb, resolved.propertyName || '', row.name, resolved.inheritedOperationalNotes);
  const ownerConstraints: string[] = [];
  for (const note of resolved.inheritedOperationalNotes) {
    if (/owner|eigentümer|herr |frau |mr /i.test(note)) {
      ownerConstraints.push(note);
    }
  }
  for (const k of linkedKnowledge) {
    const combined = `${k.title} ${k.body_markdown}`;
    if (/owner|eigentümer|call him|before any technician|ask.*first/i.test(combined)) {
      ownerConstraints.push(`[${k.resource_id}] ${k.title}: ${String(k.body_markdown).replace(/\n/g, ' ')}`);
    }
  }

  // Extract backup keybox codes dynamically from BOTH unit operationalInfo AND knowledge entries!
  const backupKeyCodes: Array<{ code: string; source: string }> = [];
  const unitOpNotes = String(rawUnit.operationalInfo?.notes || '');
  const unitKeyboxMatch = unitOpNotes.match(/key\s*box[^0-9]*(\d{4,6})/i);
  if (unitKeyboxMatch) {
    backupKeyCodes.push({ code: unitKeyboxMatch[1], source: `${unitResourceId}:operationalInfo.notes` });
  }

  // Compile strictly Trust-Ranked Fact Ledger + Conflict Detection
  const facts: FactEntry[] = [];
  const conflicts: ConflictRecord[] = [];
  let factIdx = 1;
  const addFact = (f: Omit<FactEntry, 'factId'>): string => {
    const factId = `F${factIdx++}`;
    facts.push({ factId, ...f });
    return factId;
  };

  addFact({
    key: 'unit.maxPetsAllowed',
    value: rawUnit.maxPetsAllowed,
    trustRank: 1,
    sourceType: 'unit_structured',
    sourceId: unitResourceId,
    updatedAt: rawUnit.updatedAt || '2026-11-28T00:00:00+01:00',
  });

  for (const eq of degradedAmenities) {
    addFact({
      key: `equipment.${eq.name.toLowerCase().replace(/\s+/g, '_')}`,
      value: { status: eq.status, statusNote: eq.statusNote },
      trustRank: 1,
      sourceType: 'unit_structured',
      sourceId: eq.resourceId,
      updatedAt: rawUnit.updatedAt || '2026-11-28T00:00:00+01:00',
    });
  }

  for (const lock of locks) {
    addFact({
      key: `lock.${lock.resourceId}`,
      value: {
        name: lock.name,
        provider: lock.provider,
        batteryLevel: lock.batteryLevel,
        lockState: lock.lockState,
      },
      trustRank: 1,
      sourceType: 'telemetry',
      sourceId: lock.resourceId,
      updatedAt: lock.lastSeenAt,
    });
  }

  for (const em of linkedEmails) {
    addFact({
      key: `email.${em.category}`,
      value: em.summary,
      trustRank: 2,
      sourceType: 'email',
      sourceId: em.id,
      updatedAt: em.receivedAt,
    });
  }

  const wifi = rawUnit.profile?.wifiDetails || null;
  let wifiFactId: string | null = null;
  if (wifi) {
    wifiFactId = addFact({
      key: 'unit.wifiDetails',
      value: wifi,
      trustRank: 3,
      sourceType: 'unit_structured',
      sourceId: `${unitResourceId}:wifiDetails`,
      updatedAt: rawUnit.updatedAt || '2026-11-15T00:00:00+01:00',
    });
  }

  // Rank 4: Knowledge entries — 100% general conflict detection!
  for (const k of linkedKnowledge) {
    const body = String(k.body_markdown);
    const bodyLower = body.toLowerCase();
    const kId = k.resource_id as string;
    let quarantined = false;
    let supersededBy: string | undefined;
    let quarantineReason: string | undefined;

    // General Rule 1: Wi-Fi / router note disagrees with structured unit.wifiDetails
    if (wifi && /(wlan:|wi-?fi:|router:|vodafone|fritz!box)/i.test(body)) {
      const mentionsDifferentSsid = !body.includes(wifi.ssid);
      if (mentionsDifferentSsid) {
        quarantined = true;
        supersededBy = wifiFactId || `${unitResourceId}:wifiDetails`;
        quarantineReason = `Outdated note (${String(k.created_at).slice(0, 10)}) does not match current Wi-Fi "${wifi.ssid}" (${wifi.instructions || wifi.routerLocation}).`;
        conflicts.push({
          id: `cfl-wifi-${unitResourceId}-${kId}`,
          unitResourceId,
          category: 'stale_wifi_knowledge',
          authoritativeSourceId: `${unitResourceId}:wifiDetails`,
          authoritativeSummary: `Current Wi-Fi for ${row.name}: "${wifi.ssid}" (${wifi.instructions || wifi.routerLocation})`,
          conflictingSourceId: kId,
          conflictingSummary: `Old note "${k.title}" (${String(k.created_at).slice(0, 10)}) lists an outdated router / Wi-Fi name.`,
          proposedKnowledgePatch: {
            knowledgeResourceId: kId,
            suggestedAction: 'update',
            proposedContent: `WLAN: **${wifi.ssid}**\nPassword: **${wifi.password}**\nRouter: ${wifi.instructions || wifi.routerLocation}.`,
          },
          resolved: body.includes(wifi.ssid),
        });
      }
    }

    // General Rule 2: Newer door-code email supersedes older door-code knowledge note
    const doorCodeEmail = linkedEmails.find((e) => e.category === 'door_code_change');
    const newCode = String(doorCodeEmail?.extractedMetadata?.newCode || '');
    if (doorCodeEmail && newCode && /(door code|türcode|keypad|code\s+\w+\s+202\d)/i.test(body) && !body.includes(newCode)) {
      quarantined = true;
      supersededBy = doorCodeEmail.id;
      quarantineReason = `Newer building email (${doorCodeEmail.receivedAt.slice(0, 10)}) rotates the door code to ${newCode}.`;
      conflicts.push({
        id: `cfl-code-${unitResourceId}-${kId}`,
        unitResourceId,
        category: 'door_code_rotation',
        authoritativeSourceId: doorCodeEmail.id,
        authoritativeSummary: `Building door code rotates to ${newCode} (${doorCodeEmail.extractedMetadata?.effectiveDate || 'upcoming'})`,
        conflictingSourceId: kId,
        conflictingSummary: `Old note "${k.title}" does not yet include the new door code ${newCode}.`,
        proposedKnowledgePatch: {
          knowledgeResourceId: kId,
          suggestedAction: 'update',
          proposedContent: `Building door keypad next to the bells. **New code (${doorCodeEmail.extractedMetadata?.effectiveDate || 'active soon'}): ${newCode}**`,
        },
        resolved: body.includes(newCode),
      });
    }

    // General Rule 3: Backup keybox code in knowledge disagrees with unit operationalInfo (e.g. 1937 vs 2580!)
    const kbKeyboxMatch = body.match(/key\s*box[^0-9]*(\d{4,6})/i);
    if (kbKeyboxMatch) {
      backupKeyCodes.push({ code: kbKeyboxMatch[1], source: `knowledge:${kId}` });
      if (unitKeyboxMatch && unitKeyboxMatch[1] !== kbKeyboxMatch[1]) {
        conflicts.push({
          id: `cfl-keybox-${unitResourceId}-${kId}`,
          unitResourceId,
          category: 'conflicting_backup_keybox_code',
          authoritativeSourceId: `${unitResourceId}:operationalInfo.notes`,
          authoritativeSummary: `Unit notes list backup keybox code ${unitKeyboxMatch[1]}`,
          conflictingSourceId: kId,
          conflictingSummary: `Knowledge note "${k.title}" lists a different backup keybox code (${kbKeyboxMatch[1]}) — surface BOTH codes during lockouts and verify on site!`,
          proposedKnowledgePatch: {
            knowledgeResourceId: kId,
            suggestedAction: 'update',
            proposedContent: body.replace(kbKeyboxMatch[1], `${unitKeyboxMatch[1]} (verified; previous code was ${kbKeyboxMatch[1]})`),
          },
          resolved: body.includes(unitKeyboxMatch[1]),
        });
      }
    }

    addFact({
      key: `knowledge.${kId}`,
      value: { title: k.title, bodyMarkdown: body, aiEligible: Boolean(k.ai_eligible) },
      trustRank: 4,
      sourceType: 'knowledge',
      sourceId: kId,
      updatedAt: k.created_at as string,
      quarantined,
      supersededBy,
      quarantineReason,
    });
  }

  // General Rule 4: Auto-reply promised an out-of-order amenity
  if (reservationResourceId && degradedAmenities.length > 0) {
    const convRow = db
      .prepare('SELECT raw_json FROM conversations WHERE reservation_resource_id = ?')
      .get(reservationResourceId) as { raw_json: string } | undefined;
    if (convRow) {
      const conv = JSON.parse(convRow.raw_json) as { messages: Array<Record<string, any>> };
      for (const eq of degradedAmenities) {
        const eqWord = eq.name.toLowerCase();
        const badAutoReply = conv.messages.find(
          (m) => m.sentBy === 'Auto-reply' && String(m.body).toLowerCase().includes(eqWord) && /\b(yes|ja|si|sì|has a)\b/i.test(String(m.body))
        );
        if (badAutoReply) {
          conflicts.push({
            id: `cfl-eq-${unitResourceId}-${eq.resourceId}`,
            unitResourceId,
            category: 'auto_reply_vs_equipment_status',
            authoritativeSourceId: eq.resourceId,
            authoritativeSummary: `${eq.name} in ${row.name} is "${eq.status}": ${eq.statusNote || 'Unavailable'}`,
            conflictingSourceId: `msg:${badAutoReply.id}`,
            conflictingSummary: `Auto-reply told guest the ${eqWord} is available despite out_of_order status.`,
            resolved: false,
          });
        }
      }
    }
  }

  // General Rule 5: Unit maxPetsAllowed === 0 vs OTA listing "pets on request"
  if (rawUnit.maxPetsAllowed === 0 && reservationResourceId) {
    const convRow = db
      .prepare('SELECT raw_json FROM conversations WHERE reservation_resource_id = ?')
      .get(reservationResourceId) as { raw_json: string } | undefined;
    if (convRow) {
      const conv = JSON.parse(convRow.raw_json) as { messages: Array<Record<string, any>> };
      const petListingMsg = conv.messages.find(
        (m) => m.isIncoming && /(haustiere auf anfrage|pets on request)/i.test(String(m.body))
      );
      if (petListingMsg) {
        conflicts.push({
          id: `cfl-pets-${unitResourceId}`,
          unitResourceId,
          category: 'listing_vs_unit_pet_policy',
          authoritativeSourceId: `${unitResourceId}:maxPetsAllowed`,
          authoritativeSummary: `${row.name} & building rules forbid pets (maxPetsAllowed: 0).`,
          conflictingSourceId: `ota_listing:${unitResourceId}`,
          conflictingSummary: `Channel listing says "pets on request", contradicting unit/building rules.`,
          resolved: false,
        });
      }
    }
  }

  const unit: ResolvedUnitContext = {
    unitResourceId,
    pmsId: row.pms_id,
    name: row.name,
    sku: row.sku || '',
    city: resolved.city || row.city || '',
    propertyName: resolved.propertyName || '',
    buildingName: resolved.buildingName || '',
    ownerName,
    cityResourceId: resolved.cityResourceId,
    propertyResourceId: resolved.propertyResourceId,
    buildingResourceId: resolved.buildingResourceId,
    maxOccupancy: rawUnit.maxOccupancy ?? 2,
    bedrooms: rawUnit.bedrooms ?? 1,
    maxPetsAllowed: rawUnit.maxPetsAllowed ?? 0,
    wifiDetails: wifi,
    technical: rawUnit.profile?.technical || {},
    facilities: rawUnit.profile?.facilities || {},
    availableAmenities,
    degradedAmenities,
    checkInSteps,
    backupKeyCodes,
    locks,
    ownerConstraints,
    buildingNotes: resolved.inheritedOperationalNotes,
    linkedEmails: linkedEmails.map(({ extractedMetadata: _m, ...rest }) => rest),
  };

  return { unit, facts, conflicts };
}

export function compileGuestContext(
  opsDb: OpsDatabase,
  reservationResourceId: string,
  compiledAt: string
): CompiledGuestContext {
  const db = opsDb.db;
  const resRow = db
    .prepare('SELECT * FROM reservations WHERE resource_id = ?')
    .get(reservationResourceId) as Record<string, any> | undefined;

  if (!resRow) {
    throw new Error(`Reservation not found: ${reservationResourceId}`);
  }
  const rawRes = JSON.parse(resRow.raw_json as string) as Record<string, any>;
  const { unit, facts, conflicts } = resolveUnitContext(opsDb, resRow.unit_resource_id as string, reservationResourceId);

  const persistedConflicts = db
    .prepare('SELECT id, resolved FROM conflicts WHERE unit_resource_id = ?')
    .all(unit.unitResourceId) as Array<{ id: string; resolved: number }>;
  const resolvedMap = new Map(persistedConflicts.map((c) => [c.id, Boolean(c.resolved)]));
  for (const c of conflicts) {
    if (resolvedMap.has(c.id)) {
      c.resolved = resolvedMap.get(c.id)!;
    }
  }

  // Query ALL open Layer 3 incidents touching this reservation, unit, OR parent building!
  const openIncidents = db
    .prepare(`SELECT * FROM incidents WHERE status NOT IN ('closed')`)
    .all() as Array<Record<string, any>>;

  const matchingIncidents = openIncidents.filter((inc) => {
    const resIds = JSON.parse(inc.affected_reservation_ids_json as string) as string[];
    const unitIds = JSON.parse(inc.unit_resource_ids_json as string) as string[];
    return (
      resIds.includes(reservationResourceId) ||
      unitIds.includes(unit.unitResourceId) ||
      (inc.primary_scope_type === 'building' && inc.primary_scope_id === unit.buildingResourceId) ||
      (inc.primary_scope_type === 'property' && inc.primary_scope_id === unit.propertyResourceId)
    );
  });

  const activeIncidentsGuestSafe = matchingIncidents.map((inc) => ({
    incidentId: inc.id as string,
    scopeType: inc.primary_scope_type as ScopeType,
    domain: inc.domain as FaultDomain,
    severity: inc.severity as Severity,
    guestSafeStatus: inc.guest_safe_status as string,
    approvedGuestFacts: JSON.parse(inc.approved_guest_facts_json as string) as string[],
  }));

  const blockedReasons: string[] = [];
  const blockedTopics = new Set<string>();
  const allowedTopics = ['check_in_instructions', 'wifi_credentials', 'pet_policy', 'local_tips', 'luggage_storage'];

  const highRiskDomains: FaultDomain[] = [
    'heating',
    'mould_health',
    'safety_smoke_detector',
    'pests',
    'double_booking',
    'noise_complaint',
    'compensation_claim',
  ];

  for (const inc of activeIncidentsGuestSafe) {
    if (inc.severity === 'urgent' || highRiskDomains.includes(inc.domain)) {
      blockedReasons.push(
        `Active ${inc.severity} ${inc.scopeType}-level ${inc.domain.replace(/_/g, ' ')} case requires coordinated human oversight.`
      );
      blockedTopics.add(inc.domain);
    }
    if (inc.scopeType === 'building' && (inc.severity === 'urgent' || inc.severity === 'high')) {
      blockedReasons.push(
        `Building-wide ${inc.domain.replace(/_/g, ' ')} outage in ${unit.buildingName} blocks autonomous "all clear" arrival replies.`
      );
      blockedTopics.add('arrival_readiness');
    }
  }

  for (const eq of unit.degradedAmenities) {
    blockedTopics.add(`amenity:${eq.name.toLowerCase()}`);
  }

  return {
    compiledAt,
    reservation: {
      resourceId: resRow.resource_id as string,
      unitResourceId: resRow.unit_resource_id as string,
      guestName: resRow.guest_name as string,
      preferredLanguage: resRow.guest_language as string,
      channelName: resRow.channel_name as string,
      lifecycleState: resRow.lifecycle_state as string,
      paymentState: resRow.payment_state as string,
      arrivalDate: resRow.arrival_date as string,
      departureDate: resRow.departure_date as string,
      checkInTime: (resRow.check_in_time as string) || '15:00',
      checkOutTime: (resRow.check_out_time as string) || '11:00',
      nightlyRate: Number(resRow.nightly_rate || 0),
      totalPrice: Number(resRow.total_price || 0),
      composition: rawRes.guest?.composition || { numberOfGuests: 1, adults: 1, children: 0, infants: 0, pets: 0 },
      invoiceTo: rawRes.operationalData?.invoiceTo ?? null,
    },
    unit,
    factLedger: facts,
    conflicts,
    activeIncidentsGuestSafe,
    autoReplyPermit: {
      allowed: blockedReasons.length === 0,
      blockedReasons,
      allowedTopics: allowedTopics.filter((t) => !blockedTopics.has(t)),
      blockedTopics: Array.from(blockedTopics),
    },
  };
}
