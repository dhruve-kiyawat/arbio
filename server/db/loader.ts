/**
 * Data Pack Loader & 4-Level pmsId Inheritance Resolver
 *
 * Hydrates SQLite directly from `data/*.json` (without mutating the source pack),
 * resolves the City -> Property -> Building -> Unit hierarchy by `pmsId` / `parent`,
 * merges check-in steps + smart lock devices across layers, and links plain-text ops
 * emails dynamically via `entityMatcher.ts` (zero hardcoded IDs).
 */

import fs from 'node:fs';
import path from 'node:path';
import { OpsDatabase } from './database.js';
import { matchEmailToLocation } from './entityMatcher.js';
import { logEvent } from '../engine/logger.js';
import type { LocationLayer, ResolvedCheckInStep } from '../../shared/types.js';

interface RawProperty {
  resourceId: string;
  layer: LocationLayer;
  pmsId: string;
  idReference: string;
  parent: string | null;
  city?: string;
  country?: string;
  profile?: { name?: string; address?: Record<string, unknown>; [key: string]: unknown };
  nearby?: unknown[];
  operationalInfo?: { notes?: string; faqs?: unknown[]; checkInHints?: string | null };
  accessInfo?: { checkInSteps?: RawCheckInStep[] };
  [key: string]: unknown;
}

interface RawCheckInStep {
  resourceId: string;
  order: number;
  name: string;
  description: string;
  accessPoint: string;
  accessMethods?: unknown[];
  lock?: { smartLockResourceId?: string } | null;
}

interface RawUnit extends RawProperty {
  sku: string;
  maxOccupancy: number;
  bedrooms: number;
  maxPetsAllowed: number;
  profile: {
    name: string;
    wifiDetails?: { ssid: string; password: string; routerLocation: string; instructions: string | null } | null;
    technical?: Record<string, unknown>;
    facilities?: Record<string, unknown>;
    [key: string]: unknown;
  };
  equipmentAndAmenities?: Array<{
    resourceId: string;
    name: string;
    status: string;
    statusNote?: string | null;
    notes?: string | null;
  }>;
}

export function loadDataPack(opsDb: OpsDatabase, dataDir = path.resolve(process.cwd(), 'data')): void {
  const readJson = <T>(file: string): T =>
    JSON.parse(fs.readFileSync(path.join(dataDir, file), 'utf8')) as T;

  const properties = readJson<RawProperty[]>('properties.json');
  const units = readJson<RawUnit[]>('units.json');
  const reservations = readJson<Array<Record<string, any>>>('reservations.json');
  const conversations = readJson<Array<Record<string, any>>>('conversations.json');
  const smartLocks = readJson<{ devices: Array<Record<string, any>>; accessCodes: Array<Record<string, any>> }>(
    'smart_locks.json'
  );
  const jobs = readJson<Array<Record<string, any>>>('cleaning_and_repairs.json');
  const knowledge = readJson<Array<Record<string, any>>>('knowledge.json');
  const people = readJson<Array<Record<string, any>>>('people.json');
  const emails = readJson<Array<Record<string, any>>>('emails.json');
  const situations = readJson<Array<Record<string, any>>>('situations.json');

  const db = opsDb.db;
  opsDb.resetAll();

  const byPmsId = new Map<string, RawProperty | RawUnit>();
  for (const p of properties) byPmsId.set(p.pmsId, p);
  for (const u of units) byPmsId.set(u.pmsId, u);

  const lockLocationMap = new Map<string, string>();
  for (const loc of [...properties, ...units]) {
    const steps = loc.accessInfo?.checkInSteps || [];
    for (const step of steps) {
      if (step.lock?.smartLockResourceId) {
        lockLocationMap.set(step.lock.smartLockResourceId, loc.resourceId);
      }
    }
  }

  const deviceById = new Map<string, Record<string, any>>();
  for (const dev of smartLocks.devices) {
    deviceById.set(dev.resourceId, dev);
  }

  const insertLoc = db.prepare(`
    INSERT INTO locations (resource_id, layer, pms_id, parent_pms_id, name, sku, city, country, raw_json, resolved_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const resolveLineage = (loc: RawProperty | RawUnit): Array<RawProperty | RawUnit> => {
    const chain: Array<RawProperty | RawUnit> = [];
    let curr: RawProperty | RawUnit | undefined = loc;
    while (curr) {
      chain.unshift(curr);
      curr = curr.parent ? byPmsId.get(curr.parent) : undefined;
    }
    return chain;
  };

  for (const loc of [...properties, ...units]) {
    const chain = resolveLineage(loc);
    const cityNode = chain.find((n) => n.layer === 'city');
    const propNode = chain.find((n) => n.layer === 'property');
    const bldNode = chain.find((n) => n.layer === 'building');

    const mergedSteps: ResolvedCheckInStep[] = [];
    let stepOrder = 1;
    for (const ancestor of chain) {
      const steps = ancestor.accessInfo?.checkInSteps || [];
      for (const s of steps) {
        const lockId = s.lock?.smartLockResourceId;
        const dev = lockId ? deviceById.get(lockId) : undefined;
        mergedSteps.push({
          resourceId: s.resourceId,
          sourceLayer: ancestor.layer,
          order: stepOrder++,
          name: s.name,
          description: s.description,
          accessPoint: s.accessPoint,
          smartLockResourceId: lockId,
          lockProvider: dev?.provider,
          batteryLevel: dev?.batteryLevel ?? null,
          lockState: dev?.lockState,
        });
      }
    }

    const inheritedNotes = chain
      .map((n) => (n.operationalInfo?.notes ? `[${n.layer}:${n.resourceId}] ${n.operationalInfo.notes}` : null))
      .filter((x): x is string => Boolean(x));

    const propName = propNode?.profile?.name || propNode?.idReference || '';
    const bldNotesLower = String(bldNode?.operationalInfo?.notes || '').toLowerCase();
    const bldLabel = bldNotesLower.includes('front building')
      ? `${propName} Front Building`
      : bldNotesLower.includes('back building')
        ? `${propName} Back Building`
        : `${propName} Building`;

    const unitObj = loc.layer === 'unit' ? (loc as RawUnit) : null;
    const name =
      loc.layer === 'unit'
        ? unitObj!.profile.name
        : loc.layer === 'building'
          ? bldLabel
          : loc.profile?.name || loc.city || loc.idReference || loc.resourceId;

    const resolvedPayload = {
      city: cityNode?.city || null,
      country: cityNode?.country || null,
      propertyName: propName,
      buildingName: bldLabel,
      cityResourceId: cityNode?.resourceId || null,
      propertyResourceId: propNode?.resourceId || null,
      buildingResourceId: bldNode?.resourceId || null,
      lineageResourceIds: chain.map((c) => c.resourceId),
      lineagePmsIds: chain.map((c) => c.pmsId),
      mergedCheckInSteps: mergedSteps,
      inheritedOperationalNotes: inheritedNotes,
    };

    insertLoc.run(
      loc.resourceId,
      loc.layer,
      loc.pmsId,
      loc.parent,
      name,
      unitObj?.sku || null,
      cityNode?.city || null,
      cityNode?.country || null,
      JSON.stringify(loc),
      JSON.stringify(resolvedPayload)
    );
  }

  // Reservations
  const insertRes = db.prepare(`
    INSERT INTO reservations (
      resource_id, unit_resource_id, channel_name, lifecycle_state, payment_state,
      arrival_date, departure_date, check_in_time, check_out_time,
      guest_name, guest_language, nightly_rate, total_price, raw_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const r of reservations) {
    insertRes.run(
      r.resourceId,
      r.unitResourceId,
      r.channelName,
      r.lifecycleState,
      r.paymentState,
      r.arrivalDate,
      r.departureDate,
      r.checkInTime || '15:00',
      r.checkOutTime || '11:00',
      r.guest?.fullName || `${r.guest?.firstName || ''} ${r.guest?.lastName || ''}`.trim(),
      r.guest?.preferredLanguage || 'en',
      r.pricing?.nightlyRate ?? 0,
      r.totalPrice ?? 0,
      JSON.stringify(r)
    );
  }

  // Conversations
  const insertConv = db.prepare(`
    INSERT INTO conversations (id, reservation_resource_id, has_unread, latest_activity_at, raw_json)
    VALUES (?, ?, ?, ?, ?)
  `);
  for (const c of conversations) {
    insertConv.run(c.id, c.reservationResourceId, c.hasUnreadMessages ? 1 : 0, c.latestActivityAt || null, JSON.stringify(c));
  }

  // Smart lock devices
  const insertDev = db.prepare(`
    INSERT INTO smart_lock_devices (resource_id, provider, name, battery_level, lock_state, last_seen_at, location_resource_id, raw_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const d of smartLocks.devices) {
    insertDev.run(
      d.resourceId,
      d.provider,
      d.name,
      d.batteryLevel ?? null,
      d.lockState || 'unknown',
      d.lastSeenAt || null,
      lockLocationMap.get(d.resourceId) || null,
      JSON.stringify(d)
    );
  }

  // Access codes
  const insertCode = db.prepare(`
    INSERT INTO access_codes (resource_id, smart_lock_resource_id, reservation_resource_id, code, valid_from, valid_until, status, raw_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const ac of smartLocks.accessCodes) {
    insertCode.run(
      ac.resourceId,
      ac.smartLockResourceId,
      ac.reservationResourceId,
      ac.code,
      ac.validFrom,
      ac.validUntil,
      ac.status,
      JSON.stringify(ac)
    );
  }

  // Jobs
  const insertJob = db.prepare(`
    INSERT INTO jobs (job_id, unit_resource_id, reservation_resource_id, name, department, status, scheduled_date, scheduled_time, finished_at, assignees_json, notes, raw_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const j of jobs) {
    insertJob.run(
      j.jobId,
      j.unitResourceId,
      j.reservationResourceId || null,
      j.name,
      j.department,
      j.status,
      j.scheduledDate || null,
      j.scheduledTime || null,
      j.finishedAt || null,
      JSON.stringify(j.assignees || []),
      j.notes || '',
      JSON.stringify(j)
    );
  }

  // Knowledge entries
  const insertKne = db.prepare(`
    INSERT INTO knowledge_entries (resource_id, status, ai_eligible, title, created_at, created_by, body_markdown, links_json, raw_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const k of knowledge) {
    insertKne.run(
      k.resourceId,
      k.status,
      k.aiEligible ? 1 : 0,
      k.latestRevision?.title || k.resourceId,
      k.latestRevision?.createdAt || '',
      k.latestRevision?.createdBy || null,
      k.latestRevision?.bodyMarkdown || '',
      JSON.stringify(k.links || []),
      JSON.stringify(k)
    );
  }

  // People & teams
  const insertPerson = db.prepare(`
    INSERT INTO people_teams (id, type, name, parent_id, availability, languages_json, description, raw_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const p of people) {
    insertPerson.run(
      p._id,
      p.type,
      p.name,
      p.parent || null,
      p.attributes?.availability || null,
      JSON.stringify(p.attributes?.languages || []),
      p.description || '',
      JSON.stringify(p)
    );
  }

  // Emails — 100% dynamically entity-linked against the live `locations` table!
  const insertEmail = db.prepare(`
    INSERT INTO emails (id, received_at, from_name, from_email, subject, body, resolved_location_id, resolved_scope_type, parsed_category, parsed_summary, raw_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const e of emails) {
    const parsed = matchEmailToLocation(db, {
      subject: String(e.subject || ''),
      body: String(e.body || ''),
      from: { name: String(e.from?.name || ''), email: String(e.from?.email || '') },
    });
    insertEmail.run(
      e.id,
      e.receivedAt,
      e.from?.name || '',
      e.from?.email || '',
      e.subject,
      e.body,
      parsed.resolvedLocationId,
      parsed.resolvedScopeType,
      parsed.parsedCategory,
      parsed.parsedSummary,
      JSON.stringify({ ...e, extractedMetadata: parsed.extractedMetadata })
    );
  }

  // Situations (used ONLY by ReplayClock for timed future simulation — never hardcoded into engine rules!)
  const insertSit = db.prepare(`
    INSERT INTO situations (id, title, what_is_going_on, refs_json, events_json)
    VALUES (?, ?, ?, ?, ?)
  `);
  for (const s of situations) {
    insertSit.run(s.id, s.title, s.whatIsGoingOn, JSON.stringify(s.refs), JSON.stringify(s.whatCanStillHappen || []));
  }

  logEvent('info', 'loader', 'data_pack_loaded', {
    locations: properties.length + units.length,
    reservations: reservations.length,
    conversations: conversations.length,
    locks: smartLocks.devices.length,
    jobs: jobs.length,
    knowledge: knowledge.length,
    emails: emails.length,
    situations: situations.length,
  });
}
