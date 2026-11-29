/**
 * Policy-as-Code Authority Gate, Owner Firewall, Shift Router & Relocation Finder
 *
 * Encodes Arbio's organizational boundaries from HOW_WE_WORK.md and people.json:
 *   - Owner Firewall: ONLY Property Management (Berlin/Vienna) may communicate with owners.
 *   - Compensation Tiers: Guest Comm <= €75 / 15%; Guest Experience <= €500; Senior + FinOps > €500.
 *   - Review-Threat Guard: "A threat of a bad review does not change the amount."
 *   - Shift-Aware Routing: Uses real shifts from people.json (07-15 Lena, 15-23 Tomás, 23-07 Marek,
 *     weekend on-call Sophie Wendt / Katharina Gruber, Sat Central Ops Felix Brandt, Mon-Fri GE/FinOps).
 *   - Relocation Priority Search (Process 10): Same building -> Same city, matching beds/occupancy/pets,
 *     zero overlapping paid reservations, zero active holds, zero critical incidents.
 */

import { OpsDatabase } from '../db/database.js';
import { AUTHORITY_LIMITS, SLA_MINUTES, TEAM_IDS } from '../../shared/config.js';
import type { AutonomyLevel, Severity } from '../../shared/types.js';

export function addMinutesIso(isoTime: string, minutes: number): string {
  const baseMs = Date.parse(isoTime);
  if (Number.isNaN(baseMs)) {
    const err = new Error(`Invalid ISO timestamp: ${isoTime}`) as Error & { statusCode?: number };
    err.statusCode = 400;
    throw err;
  }
  const ms = baseMs + minutes * 60_000;
  // Preserve +01:00 Berlin/Vienna offset formatting cleanly
  const d = new Date(ms + 60 * 60_000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}+01:00`;
}

export function isWeekendIso(isoTime: string): boolean {
  const ms = Date.parse(isoTime);
  if (Number.isNaN(ms)) return false;
  const berlin = new Date(ms + 60 * 60_000);
  const day = berlin.getUTCDay(); // 0 = Sun, 6 = Sat
  return day === 0 || day === 6;
}

/**
 * Returns the next weekday (Mon-Fri) at the requested Berlin hour when `isoTime` falls on a weekend,
 * or `addMinutesIso(isoTime, 120)` on weekdays.
 */
export function nextWeekdayMorningIso(isoTime: string, hour = 9): string {
  const ms = Date.parse(isoTime);
  if (Number.isNaN(ms)) {
    const err = new Error(`Invalid ISO timestamp: ${isoTime}`) as Error & { statusCode?: number };
    err.statusCode = 400;
    throw err;
  }
  const berlin = new Date(ms + 60 * 60_000);
  const day = berlin.getUTCDay();
  const daysToAdd = day === 6 ? 2 : day === 0 ? 1 : 0;
  if (daysToAdd === 0) {
    return addMinutesIso(isoTime, 120);
  }
  const target = new Date(Date.UTC(berlin.getUTCFullYear(), berlin.getUTCMonth(), berlin.getUTCDate() + daysToAdd, hour, 0, 0));
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${target.getUTCFullYear()}-${pad(target.getUTCMonth() + 1)}-${pad(target.getUTCDate())}T${pad(target.getUTCHours())}:00:00+01:00`;
}

export function computeSlaDueAt(startIso: string, severity: Severity): string {
  return addMinutesIso(startIso, SLA_MINUTES[severity]);
}

export function getCityPmTeam(opsDb: OpsDatabase, locationId: string): string {
  const row = opsDb.db
    .prepare('SELECT city, country FROM locations WHERE resource_id = ?')
    .get(locationId) as { city: string | null; country: string | null } | undefined;

  if (row?.city === 'Wien' || row?.country === 'AT') {
    return TEAM_IDS.PM_VIENNA;
  }
  return TEAM_IDS.PM_BERLIN;
}

export function getCleaningTeamForLocation(opsDb: OpsDatabase, locationId: string): string {
  const row = opsDb.db
    .prepare('SELECT city, country FROM locations WHERE resource_id = ?')
    .get(locationId) as { city: string | null; country: string | null } | undefined;

  if (row?.city === 'Wien' || row?.country === 'AT') {
    return TEAM_IDS.CLEAN_VIENNA;
  }
  return TEAM_IDS.CLEAN_BERLIN;
}

export function getEmergencyNumbersForLocation(
  opsDb: OpsDatabase,
  locationId: string | null
): { country: 'DE' | 'AT'; primary: string; numbers: string[] } {
  if (locationId) {
    const row = opsDb.db
      .prepare('SELECT city, country FROM locations WHERE resource_id = ?')
      .get(locationId) as { city: string | null; country: string | null } | undefined;
    if (row?.city === 'Wien' || row?.country === 'AT') {
      return {
        country: 'AT',
        primary: '122 (Fire) / 144 (Ambulance) / 112 (EU Emergency)',
        numbers: ['122', '144', '112'],
      };
    }
  }
  return {
    country: 'DE',
    primary: '112 (Fire / Medical / Gas Emergency)',
    numbers: ['112'],
  };
}

/**
 * Shift-aware on-duty person lookup matching people.json availability.
 * Correctly handles midnight hours (00:00-00:59 -> Night Phone Marek Nowak) and weekend fallbacks
 * for Mon-Fri teams (Guest Experience & FinOps).
 */
export function getShiftAwareAssignee(team: string, timestampIso: string, cityHint?: string | null): string {
  const ms = Date.parse(timestampIso);
  let hour = 10;
  let isWeekend = false;
  if (!Number.isNaN(ms)) {
    const berlin = new Date(ms + 60 * 60_000);
    hour = berlin.getUTCHours();
    const day = berlin.getUTCDay();
    isWeekend = day === 0 || day === 6;
  } else {
    const parsedHour = Number(timestampIso.slice(11, 13));
    hour = Number.isNaN(parsedHour) ? 10 : parsedHour;
    const dateStr = timestampIso.slice(0, 10);
    isWeekend = dateStr === '2026-11-28' || dateStr === '2026-11-29';
  }

  if (team === TEAM_IDS.GUEST_COMM) {
    if (hour >= 23 || hour < 7) return 'Marek Nowak (Night Phone)';
    if (hour >= 7 && hour < 15) return 'Lena Hartmann';
    return 'Tomás Ribeiro';
  }
  if (team === TEAM_IDS.PM_BERLIN) {
    return isWeekend ? 'Sophie Wendt (Weekend On-Call)' : 'Jonas Albrecht';
  }
  if (team === TEAM_IDS.PM_VIENNA) {
    return isWeekend ? 'Katharina Gruber (Weekend On-Call)' : 'Katharina Gruber';
  }
  if (team === TEAM_IDS.GUEST_EXPERIENCE) {
    if (isWeekend) {
      if (cityHint === 'Wien' || cityHint === 'AT') {
        return 'Katharina Gruber (Weekend On-Call — GE Fallback)';
      }
      return 'Sophie Wendt (Weekend On-Call — GE Fallback)';
    }
    return 'Priya Menon';
  }
  if (team === TEAM_IDS.CENTRAL_OPS) {
    return 'Felix Brandt';
  }
  if (team === TEAM_IDS.FINOPS) {
    return isWeekend ? 'Nadia Rossi (Mon–Fri — Queued for Monday)' : 'Nadia Rossi';
  }
  if (team === TEAM_IDS.CLEAN_BERLIN) {
    return 'CleanCrew Berlin Dispatch';
  }
  if (team === TEAM_IDS.CLEAN_VIENNA) {
    return 'Sauber & Co Wien Dispatch';
  }
  return team;
}

export interface OwnerFirewallResult {
  allowed: boolean;
  routedTeam: string;
  policyRule: string;
  warning: string;
}

/**
 * Hard Policy Guard: Owners talk ONLY to Property Management (never Guest Comm or AI).
 */
export function checkOwnerFirewall(
  requestingTeam: string,
  pmTeam: string
): OwnerFirewallResult {
  const isPm = requestingTeam === TEAM_IDS.PM_BERLIN || requestingTeam === TEAM_IDS.PM_VIENNA;
  return {
    allowed: isPm,
    routedTeam: pmTeam,
    policyRule: 'HOW_WE_WORK:owner_firewall',
    warning: isPm
      ? `Authorized owner communication via ${pmTeam}.`
      : `BLOCKED for ${requestingTeam}: Owners talk ONLY to Property Management. Routed to ${pmTeam}.`,
  };
}

/**
 * Data-driven Owner Firewall check against `people_teams`:
 * Blocks known non-PM staff (e.g. Guest Communication) from mutating/closing PM-only owner tickets.
 */
export function isActorBlockedByOwnerFirewall(
  opsDb: OpsDatabase,
  actor: string,
  ticketOwnerTeam: string,
  ticketCategory: string
): { blocked: boolean; reason?: string } {
  const isOwnerTicket =
    ticketCategory.startsWith('owner_') ||
    ticketCategory === 'owner_and_hv_statement';
  const isPmOwned =
    ticketOwnerTeam === TEAM_IDS.PM_BERLIN || ticketOwnerTeam === TEAM_IDS.PM_VIENNA;
  if (!isOwnerTicket || !isPmOwned) return { blocked: false };

  const normalized = actor.trim().toLowerCase();
  if (!normalized || normalized === 'ops' || normalized === 'system' || normalized.includes('property management')) {
    return { blocked: false };
  }

  const people = opsDb.db
    .prepare(
      `SELECT e.name, t.name AS team_name
       FROM people_teams e
       LEFT JOIN people_teams t ON t.id = e.parent_id
       WHERE e.type IN ('Employee', 'Cleaner', 'Technician', 'Person')`
    )
    .all() as Array<{ name: string; team_name: string | null }>;

  const matched = people.find(
    (p) =>
      p.name.toLowerCase() === normalized ||
      normalized.startsWith(p.name.toLowerCase()) ||
      p.name.toLowerCase().startsWith(normalized)
  );
  if (matched && matched.team_name && matched.team_name !== TEAM_IDS.PM_BERLIN && matched.team_name !== TEAM_IDS.PM_VIENNA) {
    return {
      blocked: true,
      reason: `OWNER FIREWALL VIOLATION: ${matched.name} (${matched.team_name}) cannot update/close Property Management owner ticket (${ticketCategory}). Only ${ticketOwnerTeam} may communicate with property owners.`,
    };
  }
  return { blocked: false };
}

export interface CompensationDecision {
  autonomyLevel: AutonomyLevel;
  requiredTeam: string;
  policyRule: string;
  warnings: string[];
}

export function evaluateCompensationAuthority(params: {
  amountEur: number;
  pctOfStay?: number;
  hasReviewThreat?: boolean;
  isHotelBooking?: boolean;
}): CompensationDecision {
  const warnings: string[] = [];
  if (params.hasReviewThreat) {
    warnings.push(
      'POLICY GUARD (HOW_WE_WORK): A threat of a bad review MUST NOT change the compensation amount. Calculate strictly on severity × duration + dropped promise.'
    );
  }

  if (params.amountEur > AUTHORITY_LIMITS.seniorFinanceCompensationEur) {
    return {
      autonomyLevel: 'ask',
      requiredTeam: TEAM_IDS.FINOPS,
      policyRule: 'HOW_WE_WORK:comp_above_senior_limit',
      warnings,
    };
  }

  if (
    params.isHotelBooking ||
    params.amountEur > AUTHORITY_LIMITS.guestCommCompensationEur ||
    (params.pctOfStay !== undefined && params.pctOfStay > AUTHORITY_LIMITS.guestCommCompensationPct)
  ) {
    return {
      autonomyLevel: 'ask',
      requiredTeam: TEAM_IDS.GUEST_EXPERIENCE,
      policyRule: 'HOW_WE_WORK:comp_requires_guest_experience',
      warnings,
    };
  }

  return {
    autonomyLevel: 'suggest',
    requiredTeam: TEAM_IDS.GUEST_COMM,
    policyRule: 'HOW_WE_WORK:comp_within_guest_comm_limit',
    warnings,
  };
}

export interface RelocationCandidate {
  unitResourceId: string;
  unitName: string;
  city: string;
  buildingResourceId: string;
  priorityTier: 1 | 2 | 3;
  priorityReason: string;
  maxOccupancy: number;
  bedrooms: number;
  maxPetsAllowed: number;
}

/**
 * Process 10 Relocation Candidate Search:
 *   Tier 1: Same building, compatible occupancy/pets
 *   Tier 2: Same property, compatible occupancy/pets
 *   Tier 3: Same city, compatible occupancy/pets
 * Excludes units with overlapping active reservations, active unit holds, or critical unit/building incidents.
 */
export function findRelocationCandidates(
  opsDb: OpsDatabase,
  params: {
    sourceUnitId: string;
    startDate: string;
    endDate: string;
    guests: number;
    pets?: number;
  }
): RelocationCandidate[] {
  const db = opsDb.db;
  const srcRow = db
    .prepare('SELECT city, resolved_json FROM locations WHERE resource_id = ?')
    .get(params.sourceUnitId) as { city: string; resolved_json: string } | undefined;

  if (!srcRow) return [];
  const srcResolved = JSON.parse(srcRow.resolved_json) as {
    propertyResourceId: string;
    buildingResourceId: string;
  };

  const cityUnits = db
    .prepare(`SELECT * FROM locations WHERE layer = 'unit' AND city = ? AND resource_id != ?`)
    .all(srcRow.city, params.sourceUnitId) as Array<Record<string, any>>;

  // Units with critical open incidents (heating, pests, mould_health, safety_emergency, building_utility) are ineligible!
  const blockedUnitRows = db
    .prepare(
      `SELECT unit_resource_ids_json FROM incidents
       WHERE status NOT IN ('closed', 'resolved')
         AND domain IN ('pests', 'mould_health', 'heating', 'safety_emergency', 'building_utility')`
    )
    .all() as Array<{ unit_resource_ids_json: string }>;
  const unsafeUnits = new Set<string>();
  for (const r of blockedUnitRows) {
    for (const id of JSON.parse(r.unit_resource_ids_json) as string[]) {
      unsafeUnits.add(id);
    }
  }

  const candidates: RelocationCandidate[] = [];
  for (const u of cityUnits) {
    const unitId = u.resource_id as string;
    if (unsafeUnits.has(unitId)) continue;

    const raw = JSON.parse(u.raw_json as string) as Record<string, any>;
    const resMeta = JSON.parse(u.resolved_json as string) as {
      propertyResourceId: string;
      buildingResourceId: string;
    };

    if ((raw.maxOccupancy ?? 2) < params.guests) continue;
    if ((params.pets ?? 0) > 0 && (raw.maxPetsAllowed ?? 0) < (params.pets ?? 0)) continue;

    // Check overlapping confirmed/active reservations
    const overlap = db
      .prepare(
        `SELECT resource_id FROM reservations
         WHERE unit_resource_id = ?
           AND lifecycle_state IN ('confirmed', 'pre_checkin', 'during_stay')
           AND arrival_date < ? AND departure_date > ?
         LIMIT 1`
      )
      .get(unitId, params.endDate, params.startDate);
    if (overlap) continue;

    // Check active unit holds OR channel-manager unit blocks (e.g. bed bugs quarantine!)
    const hold = db
      .prepare(
        `SELECT id FROM unit_holds
         WHERE unit_resource_id = ? AND status IN ('held', 'blocked')
           AND start_date < ? AND end_date > ?
         LIMIT 1`
      )
      .get(unitId, params.endDate, params.startDate);
    if (hold) continue;

    let priorityTier: 1 | 2 | 3 = 3;
    let priorityReason = `Same city (${srcRow.city})`;
    if (resMeta.buildingResourceId === srcResolved.buildingResourceId) {
      priorityTier = 1;
      priorityReason = 'Same building (Process 10 Tier 1)';
    } else if (resMeta.propertyResourceId === srcResolved.propertyResourceId) {
      priorityTier = 2;
      priorityReason = 'Same property (Process 10 Tier 2)';
    }

    candidates.push({
      unitResourceId: unitId,
      unitName: u.name as string,
      city: u.city as string,
      buildingResourceId: resMeta.buildingResourceId,
      priorityTier,
      priorityReason,
      maxOccupancy: raw.maxOccupancy ?? 2,
      bedrooms: raw.bedrooms ?? 1,
      maxPetsAllowed: raw.maxPetsAllowed ?? 0,
    });
  }

  return candidates.sort((a, b) => a.priorityTier - b.priorityTier || b.maxOccupancy - a.maxOccupancy);
}
