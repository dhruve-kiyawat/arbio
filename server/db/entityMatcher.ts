/**
 * 100% Data-Driven Location Indexer & Plain-Text Email Entity Linker
 *
 * ZERO hardcoded apartment IDs, addresses, or guest names.
 * Dynamically indexes every City -> Property -> Building -> Unit from SQLite
 * (`properties.json` + `units.json`) including street addresses, German/English
 * abbreviations (`Str.` / `Straße`, `Vorderhaus` / `VH`, `Hinterhaus` / `HH`,
 * `3. OG` / `Top 12`), and links ANY incoming plain-text email to its exact scope.
 */

import type { DatabaseSync } from 'node:sqlite';
import type { ScopeType } from '../../shared/types.js';

export interface EmailMatchResult {
  resolvedLocationId: string | null;
  resolvedScopeType: ScopeType | null;
  parsedCategory: string;
  parsedSummary: string;
  extractedMetadata: Record<string, unknown>;
}

interface IndexedLocation {
  resourceId: string;
  layer: 'city' | 'property' | 'building' | 'unit';
  pmsId: string;
  parentPmsId: string | null;
  name: string;
  streetTokens: string[];
  wingTokens: string[];
  unitTokens: string[];
  propertyName: string;
  city: string;
}

function norm(s: string): string {
  return s
    .toLowerCase()
    .replace(/straße/g, 'str')
    .replace(/strasse/g, 'str')
    .replace(/ß/g, 'ss')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildLocationIndex(db: DatabaseSync): IndexedLocation[] {
  const rows = db.prepare('SELECT * FROM locations').all() as Array<Record<string, any>>;
  const byPms = new Map<string, Record<string, any>>();
  for (const r of rows) byPms.set(r.pms_id as string, r);

  const indexed: IndexedLocation[] = [];

  for (const r of rows) {
    const raw = JSON.parse(r.raw_json as string) as Record<string, any>;
    const resolved = JSON.parse(r.resolved_json as string) as Record<string, any>;
    const layer = r.layer as IndexedLocation['layer'];
    if (layer === 'city') continue;

    // Walk up to property for street address & property name
    let propRaw: Record<string, any> = raw;
    let bldRaw: Record<string, any> | null = layer === 'building' ? raw : null;
    let cursor = r;
    while (cursor && cursor.layer !== 'property') {
      if (cursor.layer === 'building') bldRaw = JSON.parse(cursor.raw_json as string);
      cursor = cursor.parent_pms_id ? byPms.get(cursor.parent_pms_id as string)! : (undefined as any);
      if (cursor && cursor.layer === 'property') propRaw = JSON.parse(cursor.raw_json as string);
    }

    const propName = String(propRaw?.profile?.name || propRaw?.idReference || '');
    const street = String(propRaw?.profile?.address?.street || '');
    const houseNo = String(propRaw?.profile?.address?.houseNumber || '');
    const zip = String(propRaw?.profile?.address?.zipCode || '');

    const streetTokens: string[] = [];
    if (propName) streetTokens.push(norm(propName));
    if (street) {
      const nStreet = norm(street);
      streetTokens.push(nStreet);
      if (houseNo) streetTokens.push(`${nStreet} ${houseNo}`);
      // Match first distinctive word of street (e.g. "lindenhofer", "kanalbogen", "hofgartengasse", "stadtbahngasse")
      const mainWord = nStreet.split(' ').find((w) => w.length >= 6 && w !== 'strasse');
      if (mainWord) streetTokens.push(mainWord);
    }
    if (zip) streetTokens.push(zip);

    // Building wing tokens derived dynamically from operationalInfo.notes & SKU
    const wingTokens: string[] = [];
    const bldNotes = norm(String(bldRaw?.operationalInfo?.notes || ''));
    const skuNorm = norm(String(raw?.sku || ''));
    if (bldNotes.includes('vorderhaus') || bldNotes.includes('front building') || skuNorm.includes('_vh_')) {
      wingTokens.push('vorderhaus', 'front building', ' vh ');
    }
    if (bldNotes.includes('hinterhaus') || bldNotes.includes('back building') || skuNorm.includes('_hh_')) {
      wingTokens.push('hinterhaus', 'back building', ' hh ');
    }

    // Unit-specific identifiers derived dynamically from unit profile
    const unitTokens: string[] = [];
    if (layer === 'unit') {
      const uName = norm(String(raw?.profile?.name || ''));
      const uNum = norm(String(raw?.profile?.unitNumber || ''));
      const floor = raw?.profile?.floor;
      if (uName) unitTokens.push(uName);
      if (uNum) {
        if (/^\d+$/.test(uNum)) {
          // Never match bare 2-digit numbers (e.g. "11" inside "28.11.2026"!) — require an explicit unit prefix
          unitTokens.push(`flat ${uNum}`, `apartment ${uNum}`, `wohnung ${uNum}`, `studio ${uNum}`, `loft ${uNum}`, `balcony ${uNum}`, `top ${uNum}`);
        } else {
          unitTokens.push(uNum);
        }
      }
      if (typeof floor === 'number') {
        if (floor === 0) unitTokens.push('eg', 'erdgeschoss', 'ground floor');
        else unitTokens.push(`${floor}. og`, `${floor}.og`, `${floor}th floor`);
      }
    }

    indexed.push({
      resourceId: r.resource_id as string,
      layer,
      pmsId: r.pms_id as string,
      parentPmsId: (r.parent_pms_id as string | null) ?? null,
      name: r.name as string,
      streetTokens: Array.from(new Set(streetTokens.filter(Boolean))),
      wingTokens: Array.from(new Set(wingTokens.filter(Boolean))),
      unitTokens: Array.from(new Set(unitTokens.filter(Boolean))),
      propertyName: propName,
      city: String(resolved.city || r.city || ''),
    });
  }

  return indexed;
}

/**
 * Classifies email category & extracts structured metadata (door codes, EUR amounts, dates)
 * purely from natural-language content — works on existing AND brand-new emails.
 */
function classifyEmailContent(subject: string, body: string): {
  category: string;
  metadata: Record<string, unknown>;
} {
  const raw = `${subject}\n${body}`;
  const t = raw.toLowerCase();
  const metadata: Record<string, unknown> = {};

  // Extract 4-6 digit door code (e.g. 8124# — note '#' is non-word so no trailing \b)
  const codeMatch = raw.match(/\b(\d{4,6}#)/);
  if (codeMatch) metadata.newCode = codeMatch[1];

  // Extract DD.MM.YYYY date -> ISO
  const dateMatch = raw.match(/\b(\d{2})\.(\d{2})\.(\d{4})\b/);
  if (dateMatch) {
    metadata.effectiveDate = `${dateMatch[3]}-${dateMatch[2]}-${dateMatch[1]}`;
    metadata.effectiveAt = `${metadata.effectiveDate}T00:00:00+01:00`;
  }

  // Extract EUR quote / amount (supports German 4.380,00 EUR or 180 EUR)
  const eurMatch = raw.match(/(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{2}))?\s*eur/i);
  if (eurMatch) {
    const whole = Number(eurMatch[1].replace(/\./g, ''));
    metadata.amountEur = whole;
  }

  if (t.includes('invoice') || t.includes('commission') || t.includes('rechnung')) {
    return { category: 'finops_invoice', metadata: { ...metadata, team: 'finops' } };
  }
  if (t.includes('türcode') || t.includes('door code') || (t.includes('code') && Boolean(metadata.newCode))) {
    return { category: 'door_code_change', metadata };
  }
  if (t.includes('lärm') || t.includes('noise') || t.includes('polizei') || t.includes('police')) {
    return { category: 'noise_complaint_police', metadata };
  }
  if (t.includes('angebot') || t.includes('quote') || t.includes('austausch')) {
    return { category: 'vendor_repair_quote', metadata };
  }
  if (
    (t.includes('wartung') || t.includes('ausfall') || t.includes('outage') || t.includes('maintenance') || t.includes('defekt')) &&
    (t.includes('heizung') || t.includes('heating') || t.includes('warmwasser') || t.includes('hot water'))
  ) {
    return { category: 'building_heating_maintenance', metadata };
  }
  if (
    t.includes('lift') ||
    t.includes('aufzug') ||
    t.includes('elevator') ||
    t.includes('stromausfall') ||
    t.includes('power cut') ||
    t.includes('water shutoff') ||
    t.includes('wassersperre')
  ) {
    return { category: 'building_utility_outage', metadata };
  }
  return { category: 'general_ops_email', metadata };
}

/**
 * Dynamically matches ANY plain-text email against the live SQLite locations hierarchy
 * (unit > building > property) without a single hardcoded ID.
 */
export function matchEmailToLocation(
  db: DatabaseSync,
  email: { subject: string; body: string; from: { name: string; email: string } }
): EmailMatchResult {
  const { category, metadata } = classifyEmailContent(email.subject, email.body);
  const haystack = ` ${norm(`${email.subject} ${email.body} ${email.from.name}`)} `;

  if (category === 'finops_invoice') {
    return {
      resolvedLocationId: null,
      resolvedScopeType: null,
      parsedCategory: category,
      parsedSummary: `${email.from.name}: ${email.subject}`,
      extractedMetadata: metadata,
    };
  }

  const index = buildLocationIndex(db);
  let best: { loc: IndexedLocation; score: number } | null = null;

  for (const loc of index) {
    let score = 0;

    // 1. Property / street match (required anchor so generic "Top 3" or "3. OG" never mismatches cities)
    const matchedStreet = loc.streetTokens.some((tok) => haystack.includes(tok));
    if (!matchedStreet) continue;
    score += 10;

    // 2. Wing match (Vorderhaus / Hinterhaus)
    const matchedWing = loc.wingTokens.some((w) => haystack.includes(w));
    if (loc.wingTokens.length > 0 && matchedWing) {
      score += 8;
    }

    // 3. Unit token match (Top 12, 3. OG, 4.1, Studio 11)
    const matchedUnit = loc.unitTokens.some((u) => haystack.includes(u));
    if (loc.layer === 'unit') {
      if (!matchedUnit) continue; // Never guess a specific unit unless unit identifier actually appears!
      score += 15;
    }

    // 4. For building-wide notices (door code, heating maintenance, elevator outage), prefer building layer
    if (
      loc.layer === 'building' &&
      ['building_heating_maintenance', 'building_utility_outage', 'door_code_change'].includes(category)
    ) {
      score += 6;
    }

    // Specificity tie-breaker: unit > building > property
    const layerBonus = loc.layer === 'unit' ? 2 : loc.layer === 'building' ? 1 : 0;
    const total = score + layerBonus;

    if (!best || total > best.score) {
      best = { loc, score: total };
    }
  }

  // If best matched a property that has a single building (e.g. Kanalblick), promote to its building for building-level notices
  let resolvedLoc = best?.loc || null;
  if (
    resolvedLoc &&
    resolvedLoc.layer === 'property' &&
    ['building_heating_maintenance', 'building_utility_outage', 'door_code_change'].includes(category)
  ) {
    const childBlds = index.filter((l) => l.layer === 'building' && l.parentPmsId === resolvedLoc!.pmsId);
    if (childBlds.length === 1) {
      resolvedLoc = childBlds[0];
    }
  }

  // Strip forwarded email noise ("-------- Weitergeleitete Nachricht --------") for clean human summaries
  const cleanBody = email.body
    .replace(/[-]{3,}.*?Betreff:[^\n]*/gis, '')
    .replace(/Sehr geehrte[^,\n]*,/gi, '')
    .replace(/Mit freundlichen Grüßen[\s\S]*/gi, '')
    .replace(/Freundliche Grüße[\s\S]*/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140);
  const parsedSummary = `${email.subject} (${email.from.name}) — ${cleanBody}`;

  return {
    resolvedLocationId: resolvedLoc?.resourceId || null,
    resolvedScopeType: resolvedLoc ? (resolvedLoc.layer === 'city' ? 'property' : resolvedLoc.layer) : null,
    parsedCategory: category,
    parsedSummary,
    extractedMetadata: {
      ...metadata,
      matchedLocationName: resolvedLoc?.name || null,
    },
  };
}
