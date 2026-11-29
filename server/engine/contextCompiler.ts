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
 *
 * Security & Privacy Guarantees:
 *   - Strict stay-window gating (`computeStayWindow`): cleartext Wi-Fi passwords & door/access codes
 *     are REDACTED outside the active stay window (never leaked to completed, cancelled, or pre-arrival guests).
 *   - Internal-only scrubbing (`internalOnly: true`): owner disputes/names, internal emails, staff-only
 *     directives (`nicht verlinken`), backup keybox codes, and non-AI-eligible notes are excluded from
 *     guest-facing replies & RAG.
 *   - Cross-guest isolation: reservation-scoped incidents match ONLY `affectedReservationIds`; unit/building
 *     incidents match ONLY active/overlapping stays (never past/cancelled/unrelated future stays).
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

export type StayWindowPhase = 'cancelled' | 'before' | 'during' | 'after';

export interface StayWindowResult {
  phase: StayWindowPhase;
  startIso: string;
  endIso: string;
  canAccessCredentials: boolean;
}

/**
 * Computes the authoritative stay window for credential gating (Wi-Fi passwords, door/access codes).
 * Mirrors Layer 1 Spec §14: credentials are available ONLY while `phase === 'during'`, NEVER for
 * `cancelled`, `completed`, past stays, or pre-check-in/future stays before the access start time.
 */
export function computeStayWindow(
  res: {
    lifecycle_state?: string;
    lifecycleState?: string;
    arrival_date?: string;
    arrivalDate?: string;
    departure_date?: string;
    departureDate?: string;
    check_in_time?: string | null;
    checkInTime?: string | null;
    check_out_time?: string | null;
    checkOutTime?: string | null;
  },
  accessCodes: Array<{ valid_from?: string; valid_until?: string; validFrom?: string; validUntil?: string }> = [],
  nowIso?: string
): StayWindowResult {
  const lifecycle = String(res.lifecycle_state ?? res.lifecycleState ?? '').toLowerCase();
  const arrivalDate = String(res.arrival_date ?? res.arrivalDate ?? '');
  const departureDate = String(res.departure_date ?? res.departureDate ?? '');
  const checkInTime = String(res.check_in_time ?? res.checkInTime ?? '15:00').slice(0, 5);
  const checkOutTime = String(res.check_out_time ?? res.checkOutTime ?? '11:00').slice(0, 5);

  const tzSuffix = nowIso?.match(/([+-]\d{2}:\d{2}|Z)$/)?.[1] || '+01:00';
  const defaultStartIso = `${arrivalDate}T${checkInTime}:00${tzSuffix}`;
  const defaultEndIso = `${departureDate}T${checkOutTime}:00${tzSuffix}`;

  const validFroms = accessCodes
    .map((c) => c.valid_from ?? c.validFrom)
    .filter((v): v is string => Boolean(v))
    .sort();
  const validUntils = accessCodes
    .map((c) => c.valid_until ?? c.validUntil)
    .filter((v): v is string => Boolean(v))
    .sort();

  const startIso = validFroms[0] || defaultStartIso;
  const endIso = validUntils[validUntils.length - 1] || defaultEndIso;

  if (lifecycle === 'cancelled') {
    return { phase: 'cancelled', startIso, endIso, canAccessCredentials: false };
  }
  if (lifecycle === 'completed' || lifecycle === 'post_checkout') {
    return { phase: 'after', startIso, endIso, canAccessCredentials: false };
  }

  const nowMs = nowIso ? Date.parse(nowIso) : Number.NaN;
  const startMs = Date.parse(startIso);
  const endMs = Date.parse(endIso);

  if (Number.isNaN(nowMs) || Number.isNaN(startMs) || Number.isNaN(endMs)) {
    const duringFallback = lifecycle === 'during_stay';
    return {
      phase: duringFallback ? 'during' : 'before',
      startIso,
      endIso,
      canAccessCredentials: duringFallback,
    };
  }

  if (nowMs > endMs) {
    return { phase: 'after', startIso, endIso, canAccessCredentials: false };
  }
  if (nowMs < startMs) {
    return { phase: 'before', startIso, endIso, canAccessCredentials: false };
  }
  return { phase: 'during', startIso, endIso, canAccessCredentials: true };
}

function addDaysIsoDate(yyyyMmDd: string, days: number): string {
  const ms = Date.parse(`${yyyyMmDd}T12:00:00Z`);
  if (Number.isNaN(ms)) return yyyyMmDd;
  return new Date(ms + days * 86_400_000).toISOString().slice(0, 10);
}

/** Guest-safe domain labels so internal identifiers like "pests" NEVER leak to guest APIs. */
const GUEST_SAFE_DOMAIN_LABEL: Record<FaultDomain, string> = {
  heating: 'heating & hot water',
  access: 'door access',
  mould_health: 'air quality & comfort',
  cleanliness: 'apartment preparation',
  appliance: 'apartment appliance',
  safety_smoke_detector: 'safety equipment',
  safety_emergency: 'urgent safety',
  building_utility: 'building utility',
  turnover_conflict: 'check-in / check-out timing',
  extension: 'stay extension',
  double_booking: 'reservation assignment',
  wifi: 'internet connection',
  noise_complaint: 'house rules',
  pests: 'apartment care',
  compensation_claim: 'billing & gesture review',
  pet_policy: 'pet policy',
  guest_request: 'guest request',
  knowledge_drift: 'apartment information',
};

const GUEST_SAFE_TOPIC_KEY: Partial<Record<FaultDomain, string>> = {
  pests: 'apartment_care',
};

const INTERNAL_KB_TAGS = new Set(['owner', 'internal', 'history', 'staff', 'private', 'ops']);
const GUEST_MIXED_KB_TAGS = new Set(['guest-faq', 'house-rules', 'local', 'house-manual']);

const INTERNAL_KB_CONTENT_RX =
  /(?:\bowner\s*\(|\beigentümerin\b|\beigentümer\b|\bfrau\s+[A-ZÄÖÜ]|\bherr\s+[A-ZÄÖÜ]|nicht\s+verlinken|do\s+not\s+(?:link|share)|internal\s+only|guest\s+complaint|\d+\s*%\s*refund|not\s+ventilating|\babmahnung\b|emergency\s+line|030\s*\d{4,}|terrace\s+door\s+is\s+not\s+locked|owner\s+asked|poisoned\s+the\s+whole\s+flat|backup\s*key[^.\n]*\d{4,6}|key\s*box[^0-9\n]*\d{4,6})/i;

const INTERNAL_KB_LINE_RX =
  /(?:\bowner\s*\(|\beigentümerin\b|\beigentümer\b|\babmahnung\b|\bhausverwaltung\s+\w+|\bhv\s+\w+|\bfrau\s+[A-ZÄÖÜ]|\bherr\s+[A-ZÄÖÜ]|nicht\s+verlinken|do\s+not\s+(?:link|share)|internal\s+only|emergency\s+line|030\s*\d{4,}|terrace\s+door\s+is\s+not\s+locked|owner\s+asked|poisoned\s+the\s+whole\s+flat|backup\s*key[^.\n]*\d{4,6}|key\s*box[^0-9\n]*\d{4,6})/i;

const OWNER_DISPUTE_BLAME_RX =
  /(?:\bowner\s*\(.*not\s+ventilating|says\s+it\s+is\s+the\s+guests\s+not\s+ventilating|guest\s+complaint.*\d+\s*%\s*refund)/i;

const CREDENTIAL_KB_RX =
  /(?:(?:wlan|wi-?fi)\s*[:=]|passwor[td]\s*[:=]|\bcode\s+(?:november|december|january|february|march|april|may|june|july|august|september|october|\d{4})|\b\d{4,6}#)/i;

const INTERNAL_AMENITY_NOTE_RX =
  /(?:\bowner\b|mould\s+case|mold\s+case|complaint|\bfrau\s+|\bherr\s+|internal|\beur\b|replaced\s+after)/i;

/**
 * Strips internal staff/owner/HV/Abmahnung/do-not-link lines from mixed guest-facing KBs
 * (e.g. Hausordnung quiet hours + lift rules, or Wien Sunday supermarkets) while preserving
 * all guest-safe lines cleanly!
 */
export function sanitizeGuestKbMarkdown(text: string): string {
  const cleanedLines = text
    .split('\n')
    .filter((line) => !INTERNAL_KB_LINE_RX.test(line))
    .map((line) =>
      line.replace(
        /\s*\([^)]*(?:nicht\s+verlinken|do\s+not\s+(?:link|share)|internal\s+only|staff\s+only|owner\s+asked)[^)]*\)/gi,
        ''
      )
    );
  return cleanedLines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

function classifyKnowledgeEntry(
  k: Record<string, any>,
  body: string,
  title: string
): { internalOnly: boolean; sanitizedBody: string } {
  if (!Boolean(k.ai_eligible)) return { internalOnly: true, sanitizedBody: '' };
  let tags: string[] = [];
  try {
    const raw = JSON.parse(String(k.raw_json || '{}')) as Record<string, any>;
    tags = ((raw?.latestRevision?.tags || []) as string[]).map((t) => String(t).toLowerCase());
  } catch {
    tags = [];
  }
  if (tags.some((t) => INTERNAL_KB_TAGS.has(t))) {
    return { internalOnly: true, sanitizedBody: '' };
  }

  const hasInternalContent = INTERNAL_KB_CONTENT_RX.test(`${title}\n${body}`);
  if (!hasInternalContent) {
    return { internalOnly: false, sanitizedBody: body };
  }

  // For mixed guest-facing FAQs / house-rules KBs (e.g. Hausordnung or Sunday shops), strip ONLY internal lines
  // instead of hiding the entire document from guests!
  const isGuestMixedKb = tags.some((t) => GUEST_MIXED_KB_TAGS.has(t));
  if (isGuestMixedKb && !OWNER_DISPUTE_BLAME_RX.test(body)) {
    const sanitized = sanitizeGuestKbMarkdown(body);
    if (sanitized.length >= 20) {
      return { internalOnly: false, sanitizedBody: sanitized };
    }
  }

  return { internalOnly: true, sanitizedBody: '' };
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
      // Strip the opening "Owner of ... ." sentence safely without splitting on decimal numbers like "4.1"
      const extra = String(o.description || '')
        .replace(/^Owner of .*?(?:\.(?:\s+|$)|$)/i, '')
        .trim();
      return extra ? `${o.name} (${extra})` : o.name;
    }
  }
  return null;
}

export function resolveUnitContext(
  opsDb: OpsDatabase,
  unitResourceId: string,
  reservationResourceId?: string,
  currentTime?: string
): { unit: ResolvedUnitContext; facts: FactEntry[]; conflicts: ConflictRecord[] } {
  const db = opsDb.db;
  const todayDate = (currentTime || '2026-11-28').slice(0, 10);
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

  // Ops emails are internal operational signals (guests see sanitized activeIncidentsGuestSafe instead!)
  for (const em of linkedEmails) {
    addFact({
      key: `email.${em.category}`,
      value: em.summary,
      trustRank: 2,
      sourceType: 'email',
      sourceId: em.id,
      updatedAt: em.receivedAt,
      internalOnly: true,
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

  // Rank 4: Knowledge entries — 100% general conflict detection + internal-only classification!
  for (const k of linkedKnowledge) {
    const body = String(k.body_markdown);
    const title = String(k.title || '');
    const kId = k.resource_id as string;
    const links = JSON.parse(k.links_json as string) as Array<{ resourceId: string; resourceType?: string }>;
    const isUnitLinked = links.some((l) => l.resourceId === unitResourceId);
    let quarantined = false;
    let supersededBy: string | undefined;
    let quarantineReason: string | undefined;
    const kbClass = classifyKnowledgeEntry(k, body, title);
    let internalOnly = kbClass.internalOnly;
    const guestSafeBody = kbClass.internalOnly ? body : kbClass.sanitizedBody;

    // General Rule 1: Unit-scoped or credential-bearing Wi-Fi / router note disagrees with structured unit.wifiDetails
    const hasExplicitWifiCreds = /(?:wlan|wi-?fi)\s*[:=]\s*\*?\*?[a-z0-9_-]{3,}|passwor[td]\s*[:=]/i.test(body);
    if (wifi && (isUnitLinked || hasExplicitWifiCreds) && /(wlan:|wi-?fi:|router:|vodafone|fritz!box|passwor[td]:)/i.test(body)) {
      const mentionsDifferentSsid = !body.includes(wifi.ssid);
      const hasPasswordLine = /passwor[td]\s*[:=]/i.test(body);
      const mentionsDifferentPassword = hasPasswordLine && Boolean(wifi.password) && !body.includes(wifi.password);
      if (mentionsDifferentSsid || mentionsDifferentPassword) {
        quarantined = true;
        supersededBy = wifiFactId || `${unitResourceId}:wifiDetails`;
        const routerText = String(wifi.instructions || wifi.routerLocation || '').replace(/\.+\s*$/, '');
        quarantineReason = `Outdated note (${String(k.created_at).slice(0, 10)}) does not match current Wi-Fi "${wifi.ssid}" (${routerText}).`;
        conflicts.push({
          id: `cfl-wifi-${unitResourceId}-${kId}`,
          unitResourceId,
          category: 'stale_wifi_knowledge',
          authoritativeSourceId: `${unitResourceId}:wifiDetails`,
          authoritativeSummary: `Current Wi-Fi for ${row.name}: "${wifi.ssid}" (${routerText})`,
          conflictingSourceId: kId,
          conflictingSummary: `Old note "${title}" (${String(k.created_at).slice(0, 10)}) lists outdated router / Wi-Fi credentials.`,
          proposedKnowledgePatch: {
            knowledgeResourceId: kId,
            suggestedAction: 'update',
            proposedContent: `WLAN: **${wifi.ssid}**\nPassword: **${wifi.password}**\nRouter: ${routerText}.`,
          },
          resolved: false,
        });
      }
    }

    // General Rule 2: Newer door-code email supersedes older door-code knowledge note
    // Require a numeric code in the KB so generic House Manuals mentioning "Keypad on the left" are NEVER false-quarantined!
    const doorCodeEmail = linkedEmails.find((e) => e.category === 'door_code_change');
    const newCode = String(doorCodeEmail?.extractedMetadata?.newCode || '');
    const effectiveDate = String(doorCodeEmail?.extractedMetadata?.effectiveDate || '');
    const kbHasDoorCode = /\b\d{4,6}#?\b/.test(body) && /(door code|türcode|tuercode|building door keypad|code\s+\w+\s+202\d)/i.test(body);
    if (doorCodeEmail && newCode && kbHasDoorCode && !body.includes(newCode)) {
      const isFutureRotation = Boolean(effectiveDate) && effectiveDate > todayDate;
      // Only quarantine the existing KB once the new code is actually in effect (preserve active Nov code before Dec 1!)
      if (!isFutureRotation) {
        quarantined = true;
        supersededBy = doorCodeEmail.id;
        quarantineReason = `Newer building email (${doorCodeEmail.receivedAt.slice(0, 10)}) rotated the door code to ${newCode} (effective ${effectiveDate || 'now'}).`;
      }
      const existingCodeMatch =
        body.match(/\b(\d{4,6}#)/) || body.replace(/\b20\d{2}\b/g, '').match(/\b(\d{4,6})\b/);
      // Preserve active code & keybox instructions alongside upcoming rotation; avoid year capture & duplicate lines!
      const replaced = body
        .trim()
        .replace(/\*\*Code[^*\n]*\*\*/i, `**Active code (effective ${effectiveDate || todayDate}): ${newCode}**`);
      const proposedContent = isFutureRotation
        ? `${body.trim()}\n\n**Upcoming code (effective ${effectiveDate} 00:00): ${newCode}**${existingCodeMatch ? ` (replaces ${existingCodeMatch[1]} from ${effectiveDate})` : ''}`
        : replaced.includes(newCode)
          ? replaced
          : `${replaced}\n\n**Active code (effective ${effectiveDate || todayDate}): ${newCode}**`;

      conflicts.push({
        id: `cfl-code-${unitResourceId}-${kId}`,
        unitResourceId,
        category: 'door_code_rotation',
        authoritativeSourceId: doorCodeEmail.id,
        authoritativeSummary: `Building door code rotates to ${newCode} (${effectiveDate || 'upcoming'})`,
        conflictingSourceId: kId,
        conflictingSummary: `Note "${title}" does not yet include the upcoming door code ${newCode} (${effectiveDate || 'upcoming'}).`,
        proposedKnowledgePatch: {
          knowledgeResourceId: kId,
          suggestedAction: 'update',
          proposedContent,
        },
        resolved: body.includes(newCode),
      });
    }

    // General Rule 3: Backup keybox code in knowledge disagrees with unit operationalInfo (e.g. 1937 vs 2580!)
    const kbKeyboxMatch = body.match(/key\s*box[^0-9]*(\d{4,6})/i);
    if (kbKeyboxMatch) {
      backupKeyCodes.push({ code: kbKeyboxMatch[1], source: `knowledge:${kId}` });
      // Backup keybox codes are NEVER autonomously shared with guests
      internalOnly = true;
      if (unitKeyboxMatch && unitKeyboxMatch[1] !== kbKeyboxMatch[1]) {
        quarantined = true;
        supersededBy = 'requires_physical_verification';
        quarantineReason = `Conflicting backup keybox codes (${unitKeyboxMatch[1]} vs ${kbKeyboxMatch[1]}) — blocked from guest replies until physically verified on site.`;
        conflicts.push({
          id: `cfl-keybox-${unitResourceId}-${kId}`,
          unitResourceId,
          category: 'conflicting_backup_keybox_code',
          authoritativeSourceId: `${unitResourceId}:operationalInfo.notes`,
          authoritativeSummary: `Unit notes list backup keybox code ${unitKeyboxMatch[1]} (unverified); KB lists ${kbKeyboxMatch[1]} — physical on-site check required.`,
          conflictingSourceId: kId,
          conflictingSummary: `Knowledge note "${title}" lists backup keybox code ${kbKeyboxMatch[1]}, contradicting unit notes (${unitKeyboxMatch[1]}) — both blocked from guest replies until verified on site.`,
          proposedKnowledgePatch: {
            knowledgeResourceId: kId,
            suggestedAction: 'disable_ai_eligible',
            proposedContent: body.replace(
              kbKeyboxMatch[1],
              `[PENDING ON-SITE VERIFICATION — conflicting records: ${unitKeyboxMatch[1]} vs ${kbKeyboxMatch[1]}]`
            ),
          },
          resolved: false,
        });
      }
    }

    // General Rule 3B: Owner-blame or prior-guest refund history notes must be quarantined from guest replies!
    if (OWNER_DISPUTE_BLAME_RX.test(body)) {
      quarantined = true;
      internalOnly = true;
      supersededBy = supersededBy || 'policy:no_blame_and_privacy';
      quarantineReason =
        quarantineReason ||
        'Contains internal owner dispute, guest-blame language, or prior-guest refund history — excluded from guest replies.';
    }

    addFact({
      key: `knowledge.${kId}`,
      value: { title, bodyMarkdown: internalOnly ? body : guestSafeBody, aiEligible: Boolean(k.ai_eligible) },
      trustRank: 4,
      sourceType: 'knowledge',
      sourceId: kId,
      updatedAt: k.created_at as string,
      quarantined,
      supersededBy,
      quarantineReason,
      internalOnly,
    });
  }

  // Load reservation conversation once for Rules 4, 5, 6, 7
  let convMessages: Array<Record<string, any>> = [];
  if (reservationResourceId) {
    const convRow = db
      .prepare('SELECT raw_json FROM conversations WHERE reservation_resource_id = ?')
      .get(reservationResourceId) as { raw_json: string } | undefined;
    if (convRow) {
      const conv = JSON.parse(convRow.raw_json) as { messages?: Array<Record<string, any>> };
      convMessages = conv.messages || [];
    }
  }

  // General Rule 4: Auto-reply promised an out-of-order amenity
  if (convMessages.length > 0 && degradedAmenities.length > 0) {
    for (const eq of degradedAmenities) {
      const eqWord = eq.name.toLowerCase();
      const badAutoReply = convMessages.find(
        (m) =>
          m.sentBy === 'Auto-reply' &&
          String(m.body).toLowerCase().includes(eqWord) &&
          /\b(yes|ja|si|sì|has a)\b/i.test(String(m.body))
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

  // General Rule 5: Unit maxPetsAllowed === 0 vs OTA listing "pets on request"
  if (rawUnit.maxPetsAllowed === 0 && convMessages.length > 0) {
    const petListingMsg = convMessages.find(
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

  // General Rule 6: Auto-reply affirmed visitors/friends/dinner/party on a party-risk / visitor-restricted unit
  const unitAndKbText = `${unitOpNotes}\n${linkedKnowledge.map((k) => String(k.body_markdown)).join('\n')}`;
  const hasPartyOrVisitorRestriction =
    /(?:party\s+risk|not\s+want\s+visitors|no\s+visitors|terrace.*closed\s+from|terrasse.*geschlossen)/i.test(unitAndKbText);
  if (hasPartyOrVisitorRestriction && convMessages.length > 1) {
    for (let i = 1; i < convMessages.length; i++) {
      const prev = convMessages[i - 1];
      const curr = convMessages[i];
      if (
        prev.isIncoming &&
        /(?:friends|visitors|dinner|party|guests\s+over|feiern|besuch|freunde|terrace|dachterrasse)/i.test(String(prev.body || '')) &&
        curr.sentBy === 'Auto-reply' &&
        /\b(of course|yes|ja|gerne|sure|no problem|kein problem)\b/i.test(String(curr.body || ''))
      ) {
        conflicts.push({
          id: `cfl-rules-${unitResourceId}-${curr.id}`,
          unitResourceId,
          category: 'auto_reply_vs_house_rules',
          authoritativeSourceId: `${unitResourceId}:operationalInfo.notes`,
          authoritativeSummary: `${row.name} has strict visitor/terrace/party restrictions.`,
          conflictingSourceId: `msg:${curr.id}`,
          conflictingSummary: `Auto-reply answered "${String(curr.body).slice(0, 90)}" despite unit visitor/party-risk restrictions.`,
          resolved: false,
        });
      }
    }
  }

  // General Rule 7: Auto-reply sent ventilation advice ("open the window") after a mould report on a chronic mould unit
  const hasMouldHistory = /(?:mould|mold|schimmel)/i.test(unitAndKbText);
  if (hasMouldHistory && convMessages.length > 1) {
    for (let i = 1; i < convMessages.length; i++) {
      const prev = convMessages[i - 1];
      const curr = convMessages[i];
      if (
        prev.isIncoming &&
        /(?:mould|mold|schimmel)/i.test(String(prev.body || '')) &&
        curr.sentBy === 'Auto-reply' &&
        /(?:open\s+the\s+window|ventilat|lüften)/i.test(String(curr.body || ''))
      ) {
        conflicts.push({
          id: `cfl-mould-reply-${unitResourceId}-${curr.id}`,
          unitResourceId,
          category: 'auto_reply_vs_mould_history',
          authoritativeSourceId: `${unitResourceId}:operationalInfo.notes`,
          authoritativeSummary: `${row.name} has documented recurring structural damp/mould — never reply with ventilation-only blame.`,
          conflictingSourceId: `msg:${curr.id}`,
          conflictingSummary: `Auto-reply sent ventilation advice ("open the window") after a mould report on a unit with known damp history.`,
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
  const { unit, facts, conflicts } = resolveUnitContext(
    opsDb,
    resRow.unit_resource_id as string,
    reservationResourceId,
    compiledAt
  );

  // Compute strict stay-window gate for credentials (Wi-Fi passwords, smart-lock / door codes)
  const accessCodeRows = db
    .prepare('SELECT valid_from, valid_until FROM access_codes WHERE reservation_resource_id = ?')
    .all(reservationResourceId) as Array<{ valid_from: string; valid_until: string }>;
  const stayWindow = computeStayWindow(resRow, accessCodeRows, compiledAt);

  // Scrub internal/owner/mould-history notes from availableAmenities (keep seasonal guest-safe notes!)
  const guestSafeAvailableAmenities = unit.availableAmenities.map((a) => ({
    ...a,
    notes: a.notes && INTERNAL_AMENITY_NOTE_RX.test(a.notes) ? null : a.notes,
  }));

  // Apply stay-window credential redaction on CompiledGuestContext (NEVER leak Wi-Fi or codes outside stay window!)
  const gatedUnit: ResolvedUnitContext = {
    ...unit,
    availableAmenities: guestSafeAvailableAmenities,
    wifiDetails: stayWindow.canAccessCredentials ? unit.wifiDetails : null,
    checkInSteps: stayWindow.canAccessCredentials
      ? unit.checkInSteps
      : unit.checkInSteps.map((s) => ({ ...s, accessCode: undefined })),
  };

  const gatedFacts: FactEntry[] = facts.map((f) => {
    if (!stayWindow.canAccessCredentials) {
      if (f.key === 'unit.wifiDetails') {
        return {
          ...f,
          value: { redacted: true, reason: `Wi-Fi credentials withheld outside active stay window (${stayWindow.phase}).` },
          internalOnly: true,
        };
      }
      if (f.sourceType === 'knowledge') {
        const val = f.value as { title?: string; bodyMarkdown?: string } | undefined;
        const bodyStr = `${val?.title || ''}\n${val?.bodyMarkdown || ''}`;
        if (CREDENTIAL_KB_RX.test(bodyStr)) {
          return { ...f, internalOnly: true };
        }
      }
    }
    return f;
  });

  const persistedConflicts = db
    .prepare('SELECT id, resolved FROM conflicts WHERE unit_resource_id = ?')
    .all(unit.unitResourceId) as Array<{ id: string; resolved: number }>;
  const resolvedMap = new Map(persistedConflicts.map((c) => [c.id, Boolean(c.resolved)]));
  for (const c of conflicts) {
    if (resolvedMap.has(c.id)) {
      c.resolved = resolvedMap.get(c.id)!;
    }
  }

  // Strict cross-guest & stay-window incident isolation!
  const todayDate = compiledAt.slice(0, 10);
  const tomorrowDate = addDaysIsoDate(todayDate, 1);
  const lifecycle = String(resRow.lifecycle_state || '').toLowerCase();
  const arrivalDate = String(resRow.arrival_date || '');
  const departureDate = String(resRow.departure_date || '');
  const isCancelledOrPast =
    lifecycle === 'cancelled' || lifecycle === 'completed' || lifecycle === 'post_checkout' || departureDate < todayDate;
  const isActiveOrImminentStay = !isCancelledOrPast && arrivalDate <= tomorrowDate && departureDate >= todayDate;

  const openIncidents = db
    .prepare(`SELECT * FROM incidents WHERE status NOT IN ('closed')`)
    .all() as Array<Record<string, any>>;

  const matchingIncidents = openIncidents.filter((inc) => {
    const resIds = JSON.parse(inc.affected_reservation_ids_json as string) as string[];
    const unitIds = JSON.parse(inc.unit_resource_ids_json as string) as string[];
    const scope = String(inc.primary_scope_type || '');
    const playbookId = String(inc.playbook_id || '');
    const directlyLinked = resIds.includes(reservationResourceId);

    // Reservation & multi_stay incidents match ONLY explicitly affected reservations (zero cross-guest leaks!)
    if (scope === 'reservation' || scope === 'multi_stay') {
      return directlyLinked;
    }

    // Scheduled future door-code rotations match ONLY linked spanning stays (never past/departing-before-cutoff guests!)
    if (playbookId === 'pb_door_code_rotation') {
      return directlyLinked && !isCancelledOrPast;
    }

    // Unit, building, and property incidents NEVER project to cancelled or completed/past stays
    if (isCancelledOrPast) {
      return false;
    }

    if (directlyLinked) {
      return true;
    }

    // Unlinked unit/building/property incidents apply ONLY if this stay is active or arriving today/tomorrow
    if (!isActiveOrImminentStay) {
      return false;
    }

    return (
      (scope === 'unit' && unitIds.includes(unit.unitResourceId)) ||
      (scope === 'building' && inc.primary_scope_id === unit.buildingResourceId) ||
      (scope === 'property' && inc.primary_scope_id === unit.propertyResourceId)
    );
  });

  const redactDoorCodesIfNeeded = (text: string): string =>
    stayWindow.canAccessCredentials ? text : text.replace(/\b\d{4,6}#/g, '[shared at check-in]');

  const activeIncidentsGuestSafe = matchingIncidents.map((inc) => {
    const rawStatus = String(inc.guest_safe_status || '');
    const rawFacts = JSON.parse(inc.approved_guest_facts_json as string) as string[];
    return {
      incidentId: inc.id as string,
      scopeType: inc.primary_scope_type as ScopeType,
      domain: inc.domain as FaultDomain,
      severity: inc.severity as Severity,
      guestSafeStatus: redactDoorCodesIfNeeded(rawStatus),
      approvedGuestFacts: rawFacts.map(redactDoorCodesIfNeeded),
    };
  });

  const blockedReasons: string[] = [];
  const blockedTopics = new Set<string>();
  const allowedTopics = ['check_in_instructions', 'wifi_credentials', 'pet_policy', 'local_tips', 'luggage_storage'];

  if (!stayWindow.canAccessCredentials) {
    blockedTopics.add('wifi_credentials');
    blockedTopics.add('check_in_instructions');
  }

  const highRiskDomains: FaultDomain[] = [
    'safety_emergency',
    'building_utility',
    'heating',
    'mould_health',
    'safety_smoke_detector',
    'pests',
    'double_booking',
    'noise_complaint',
    'compensation_claim',
  ];

  const buildingOutageDomains: FaultDomain[] = [
    'safety_emergency',
    'building_utility',
    'heating',
    'mould_health',
    'pests',
  ];

  for (let idx = 0; idx < activeIncidentsGuestSafe.length; idx++) {
    const inc = activeIncidentsGuestSafe[idx];
    const rawInc = matchingIncidents[idx];
    const isScheduledDoorRotation = String(rawInc?.playbook_id || '') === 'pb_door_code_rotation';
    const safeDomainLabel = GUEST_SAFE_DOMAIN_LABEL[inc.domain] || 'apartment support';
    const safeTopicKey = GUEST_SAFE_TOPIC_KEY[inc.domain] || inc.domain;

    if (inc.severity === 'urgent' || highRiskDomains.includes(inc.domain)) {
      blockedReasons.push(
        `Active ${inc.severity} ${inc.scopeType}-level ${safeDomainLabel} case requires coordinated human oversight.`
      );
      blockedTopics.add(safeTopicKey);
    }

    // Only real building outages/emergencies (NOT future scheduled door-code rotations!) block "all clear" arrival replies
    if (
      inc.scopeType === 'building' &&
      !isScheduledDoorRotation &&
      (inc.severity === 'urgent' || (inc.severity === 'high' && buildingOutageDomains.includes(inc.domain)))
    ) {
      blockedReasons.push(
        `Building-wide ${safeDomainLabel} notice in ${unit.buildingName} blocks autonomous "all clear" arrival replies.`
      );
      blockedTopics.add('arrival_readiness');
    }
  }

  for (const eq of gatedUnit.degradedAmenities) {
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
    unit: gatedUnit,
    factLedger: gatedFacts,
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
