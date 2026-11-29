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
  fuzzyStreetWords: string[];
  zipCode: string;
  wing: 'front' | 'back' | null;
  wingTokens: string[];
  strongUnitTokens: string[];
  dottedUnitNumbers: string[];
  floorUnitTokens: string[];
  propertyName: string;
  city: string;
}

const GENERIC_PROP_WORDS = new Set([
  'residenz',
  'building',
  'house',
  'haus',
  'berlin',
  'wien',
  'vienna',
  'apartment',
  'apartments',
  'studio',
  'suites',
  'hotel',
  'strasse',
  'gasse',
  'platz',
  'allee',
  'weg',
]);

function norm(s: string): string {
  return s
    .toLowerCase()
    .replace(/straße/g, 'str')
    .replace(/strasse/g, 'str')
    .replace(/ß/g, 'ss')
    .replace(/\s+/g, ' ')
    .trim();
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Unicode-aware word boundary token match so 'eg' NEVER matches inside 'wegen'/'regards'/'stiegenhaus'. */
function hasToken(haystack: string, token: string): boolean {
  if (!token) return false;
  const rx = new RegExp(`(?<![a-z0-9äöüß])${escapeRegex(token)}(?![a-z0-9äöüß])`, 'i');
  return rx.test(haystack);
}

/** Date-safe matcher for dotted numeric unit numbers like '4.1' or '1.2' (never matches '04.12.2026' or '21.2.2026'). */
function hasDottedUnitToken(haystack: string, dottedNum: string): boolean {
  if (!dottedNum) return false;
  const rx = new RegExp(`(?<![0-9a-zäöüß]|\\d\\.)${escapeRegex(dottedNum)}(?![0-9a-zäöüß]|\\.\\d)`, 'i');
  return rx.test(haystack);
}

/** Computes bounded Levenshtein distance for street/property typo tolerance. */
function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > 2) return 99;
  const m = a.length;
  const n = b.length;
  let prev = new Array<number>(n + 1);
  let curr = new Array<number>(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    [prev, curr] = [curr, prev];
  }
  return prev[n];
}

function hasFuzzyWordMatch(haystackWords: string[], targets: string[]): boolean {
  for (const target of targets) {
    if (target.length < 7) continue;
    const maxDist = target.length >= 10 ? 2 : 1;
    for (const w of haystackWords) {
      if (w.length < 6) continue;
      if (levenshtein(w, target) <= maxDist) return true;
    }
  }
  return false;
}

function hasZipInPostalContext(haystack: string, zip: string, city: string): boolean {
  if (!zip) return false;
  const cityNames = city.toLowerCase().includes('wien') || city.toLowerCase().includes('vienna')
    ? 'wien|vienna'
    : escapeRegex(norm(city) || 'berlin');
  // Accept ONLY explicit "1150 Wien", "AT-1150", "D-10437", "PLZ 1150", "ZIP 1150" — NEVER bare comma amounts like "Hallo, 1150,00 netto" or "1150 EUR"
  const postalRx = new RegExp(
    `(?:(?<![0-9a-zäöüß])${escapeRegex(zip)}\\s+(?:${cityNames})(?![a-zäöüß])|(?:plz|zip|at-|d-)\\s*${escapeRegex(zip)}(?![0-9a-zäöüß]|,\\d{1,2}|\\s*(?:eur|€|euro|usd|chf|netto|brutto)))`,
    'i'
  );
  return postalRx.test(haystack);
}

function ordinal(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  if (n % 10 === 1) return `${n}st`;
  if (n % 10 === 2) return `${n}nd`;
  if (n % 10 === 3) return `${n}rd`;
  return `${n}th`;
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
    let cursor: Record<string, any> | undefined = r;
    while (cursor && cursor.layer !== 'property') {
      if (cursor.layer === 'building') bldRaw = JSON.parse(cursor.raw_json as string);
      cursor = cursor.parent_pms_id ? byPms.get(cursor.parent_pms_id as string) : undefined;
      if (cursor && cursor.layer === 'property') propRaw = JSON.parse(cursor.raw_json as string);
    }

    const propName = String(propRaw?.profile?.name || propRaw?.idReference || '');
    const propSku = String(propRaw?.sku || '');
    const street = String(propRaw?.profile?.address?.street || '');
    const houseNo = String(propRaw?.profile?.address?.houseNumber || '');
    const zip = String(propRaw?.profile?.address?.zipCode || '');

    const streetTokens: string[] = [];
    const fuzzyStreetWords: string[] = [];

    if (propName) {
      const nProp = norm(propName);
      streetTokens.push(nProp);
      for (const word of nProp.split(/[^a-z0-9äöüß]+/)) {
        if (word.length >= 5 && !GENERIC_PROP_WORDS.has(word)) {
          streetTokens.push(word);
          if (word.length >= 7) fuzzyStreetWords.push(word);
        }
      }
    }

    // Also index distinctive alphabetic SKU segment (e.g. AT_VIE_904_STADTBAHN -> "stadtbahn")
    if (propSku) {
      for (const seg of norm(propSku).split(/[^a-z0-9äöüß]+/)) {
        if (seg.length >= 6 && /^[a-zäöüß]+$/.test(seg) && !GENERIC_PROP_WORDS.has(seg)) {
          streetTokens.push(seg);
          if (seg.length >= 7) fuzzyStreetWords.push(seg);
        }
      }
    }

    if (street) {
      const nStreet = norm(street);
      streetTokens.push(nStreet);
      if (houseNo) streetTokens.push(`${nStreet} ${houseNo}`);
      for (const w of nStreet.split(/[^a-z0-9äöüß]+/)) {
        if (w.length >= 6 && !GENERIC_PROP_WORDS.has(w)) {
          streetTokens.push(w);
          if (w.length >= 7) fuzzyStreetWords.push(w);
        }
      }
    }

    // Building wing tokens derived dynamically from operationalInfo.notes & SKU
    const wingTokens: string[] = [];
    let wing: 'front' | 'back' | null = null;
    const bldNotes = norm(String(bldRaw?.operationalInfo?.notes || ''));
    const skuNorm = norm(String(raw?.sku || ''));
    if (bldNotes.includes('vorderhaus') || bldNotes.includes('front building') || skuNorm.includes('_vh_')) {
      wing = 'front';
      wingTokens.push('vorderhaus', 'front building', 'vh');
    } else if (bldNotes.includes('hinterhaus') || bldNotes.includes('back building') || skuNorm.includes('_hh_')) {
      wing = 'back';
      wingTokens.push('hinterhaus', 'back building', 'hh');
    }

    // Unit-specific identifiers derived dynamically from unit profile
    const strongUnitTokens: string[] = [];
    const dottedUnitNumbers: string[] = [];
    const floorUnitTokens: string[] = [];

    if (layer === 'unit') {
      const uName = norm(String(raw?.profile?.name || ''));
      const uNum = norm(String(raw?.profile?.unitNumber || ''));
      const floor = raw?.profile?.floor;
      if (uName) {
        strongUnitTokens.push(uName);
        // If unit name shares distinctive first word with property (e.g. "Stadtbahn Studio"), add to streetTokens too
        const firstWord = uName.split(' ')[0];
        if (firstWord && firstWord.length >= 6 && norm(propName).startsWith(firstWord)) {
          streetTokens.push(firstWord);
        }
      }
      if (uNum) {
        if (/^\d+$/.test(uNum)) {
          // Never match bare 2-digit numbers (e.g. "11" inside "28.11.2026"!) — require an explicit unit prefix
          const variants = Array.from(new Set([uNum, String(Number(uNum))]));
          for (const v of variants) {
            strongUnitTokens.push(
              `flat ${v}`,
              `apartment ${v}`,
              `apt ${v}`,
              `apt. ${v}`,
              `unit ${v}`,
              `wohnung ${v}`,
              `whg ${v}`,
              `whg. ${v}`,
              `studio ${v}`,
              `loft ${v}`,
              `balcony ${v}`,
              `top ${v}`,
              `box ${v}`,
              `nr ${v}`,
              `nr. ${v}`
            );
          }
        } else if (/^\d+\.\d+$/.test(uNum)) {
          dottedUnitNumbers.push(uNum);
          strongUnitTokens.push(
            `apartment ${uNum}`,
            `apt ${uNum}`,
            `apt. ${uNum}`,
            `unit ${uNum}`,
            `wohnung ${uNum}`,
            `whg ${uNum}`,
            `whg. ${uNum}`,
            `loft ${uNum}`,
            `box ${uNum}`,
            `top ${uNum}`
          );
        } else {
          strongUnitTokens.push(uNum);
        }
      }
      if (typeof floor === 'number') {
        if (floor === 0) {
          floorUnitTokens.push('eg', 'erdgeschoss', 'ground floor');
        } else {
          floorUnitTokens.push(
            `${floor}. og`,
            `${floor}.og`,
            `${floor}. stock`,
            `${floor}. etage`,
            `${ordinal(floor)} floor`
          );
        }
      }
    }

    indexed.push({
      resourceId: r.resource_id as string,
      layer,
      pmsId: r.pms_id as string,
      parentPmsId: (r.parent_pms_id as string | null) ?? null,
      name: r.name as string,
      streetTokens: Array.from(new Set(streetTokens.filter(Boolean))),
      fuzzyStreetWords: Array.from(new Set(fuzzyStreetWords.filter(Boolean))),
      zipCode: zip,
      wing,
      wingTokens: Array.from(new Set(wingTokens.filter(Boolean))),
      strongUnitTokens: Array.from(new Set(strongUnitTokens.filter(Boolean))),
      dottedUnitNumbers: Array.from(new Set(dottedUnitNumbers.filter(Boolean))),
      floorUnitTokens: Array.from(new Set(floorUnitTokens.filter(Boolean))),
      propertyName: propName,
      city: String(resolved.city || r.city || ''),
    });
  }

  return indexed;
}

/** Detects whether an email sender belongs to an Owner registered in `people_teams` or property `pointOfContacts`. */
function detectOwnerSender(
  db: DatabaseSync,
  from: { name: string; email: string }
): { isOwner: boolean; ownerName: string | null } {
  const fromNameNorm = norm(from.name || '');
  const fromEmailLower = (from.email || '').toLowerCase().trim();

  const owners = db
    .prepare(`SELECT name, description FROM people_teams WHERE type = 'Owner'`)
    .all() as Array<{ name: string; description: string }>;

  for (const o of owners) {
    const oNameNorm = norm(o.name || '');
    const oDescNorm = norm(o.description || '');
    if (oNameNorm && fromNameNorm && (fromNameNorm.includes(oNameNorm) || oNameNorm.includes(fromNameNorm))) {
      return { isOwner: true, ownerName: o.name };
    }
    // Check surname match if fromName has multiple words (e.g. "S. Weiß" vs "Contact person Frau Weiß")
    const oLast = oNameNorm.split(' ').pop() || '';
    if (oLast.length >= 4 && fromNameNorm && hasToken(fromNameNorm, oLast)) {
      return { isOwner: true, ownerName: o.name };
    }
    const contactMatch = oDescNorm.match(/(?:frau|herr|mr|ms)\s+([a-zäöüß]{3,})/i);
    if (contactMatch && fromNameNorm && hasToken(fromNameNorm, contactMatch[1])) {
      return { isOwner: true, ownerName: o.name };
    }
  }

  if (fromEmailLower) {
    const props = db
      .prepare(`SELECT raw_json FROM locations WHERE layer = 'property'`)
      .all() as Array<{ raw_json: string }>;
    for (const p of props) {
      const raw = JSON.parse(p.raw_json) as Record<string, any>;
      const contacts = (raw.pointOfContacts || []) as Array<Record<string, any>>;
      for (const c of contacts) {
        if (c.type === 'owner' && String(c.email || '').toLowerCase().trim() === fromEmailLower) {
          const fullName = `${c.firstName || ''} ${c.lastName || ''}`.trim() || from.name;
          return { isOwner: true, ownerName: fullName };
        }
      }
    }
  }

  return { isOwner: false, ownerName: null };
}

/**
 * Classifies email category & extracts structured metadata (door codes, EUR amounts, dates)
 * purely from natural-language content — works on existing AND brand-new emails.
 */
function classifyEmailContent(
  subject: string,
  body: string,
  ownerInfo: { isOwner: boolean; ownerName: string | null }
): {
  category: string;
  metadata: Record<string, unknown>;
} {
  const raw = `${subject}\n${body}`;
  const t = raw.toLowerCase();
  const metadata: Record<string, unknown> = {};
  if (ownerInfo.isOwner) {
    metadata.isOwnerSender = true;
    if (ownerInfo.ownerName) metadata.ownerName = ownerInfo.ownerName;
  }

  // Extract 4-6 digit door code (with '#' or after explicit code keyword without '#')
  const hashCodeMatch = raw.match(/\b(\d{4,6}#)/);
  if (hashCodeMatch) {
    metadata.newCode = hashCodeMatch[1];
  } else if (/(?:türcode|tuercode|door\s*code|haustürcode|haustuercode|zugangscode|keypad)/i.test(raw)) {
    // Strip DD.MM.YYYY dates before scanning for a bare 4-6 digit PIN code
    const withoutDates = raw.replace(/\b\d{1,2}\.\d{1,2}\.\d{4}\b/g, ' ');
    const plainCodeMatch = withoutDates.match(
      /(?:türcode|tuercode|door\s*code|haustürcode|haustuercode|zugangscode|code|pin)\b[^\n\d]{0,40}\b(\d{4,6}#?)(?!\s*(?:eur|€|berlin|wien|vienna))/i
    );
    if (plainCodeMatch && !/^20[23]\d$/.test(plainCodeMatch[1])) {
      metadata.newCode = plainCodeMatch[1];
    }
  }

  // Strip forwarded email metadata header lines ("Datum: 20.11.2026", "Date: ...") before extracting effectiveDate!
  const bodyForDates = `${subject}\n${body}`.replace(
    /^\s*(?:datum|date|gesendet|sent|von|from|an|to)\s*:.*$/gim,
    ''
  );
  const dateMatch = bodyForDates.match(/\b(\d{1,2})\.(\d{1,2})\.(\d{4})\b/);
  if (dateMatch) {
    const dd = dateMatch[1].padStart(2, '0');
    const mm = dateMatch[2].padStart(2, '0');
    const yyyy = dateMatch[3];
    metadata.effectiveDate = `${yyyy}-${mm}-${dd}`;
    metadata.effectiveAt = `${metadata.effectiveDate}T00:00:00+01:00`;
  }

  // Extract EUR quote / amount (supports German 4.380,00 EUR or 180 EUR or 1150 €)
  const eurMatch = raw.match(/(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{2}))?\s*(?:eur|€)/i);
  if (eurMatch) {
    const whole = Number(eurMatch[1].replace(/\./g, ''));
    metadata.amountEur = whole;
  }

  // Priority 0: Acute life-safety emergencies (gas leak, fire, smoke in building, carbon monoxide)
  if (
    /(?:gasgeruch|gas\s*leak|gasleitung|feuer|(?<![a-zäöüß])(?:haus|wohnungs|zimmer|dach|keller)?brand(?![a-zäöüß])|fire\s+in|rauch\s+im|kohlenmonoxid|carbon\s*monoxide)/i.test(
      t
    )
  ) {
    return { category: 'safety_emergency', metadata };
  }

  // Priority 1: Door code rotation
  if (
    /(?:türcode|tuercode|door\s*code|haustürcode|haustuercode|zugangscode)/i.test(t) ||
    (/\bcode\b/i.test(t) && Boolean(metadata.newCode))
  ) {
    return { category: 'door_code_change', metadata };
  }

  // Priority 2: Noise / police / house-rules disturbance
  if (
    /(?:lärm|laerm|noise|polizei|police|ruhestörung|ruhestorung)/i.test(t) ||
    (/(?:\blaut\b|party|musik|music|hausordnung)/i.test(t) &&
      /(?:dachterrasse|terrasse|stiegenhaus|nachbar|bewohner|beschwerde|complaint|top\s*\d+|wohnung)/i.test(t))
  ) {
    return { category: 'noise_complaint_police', metadata };
  }

  // Priority 3: Building / central heating & hot water outages/maintenance (BEFORE quotes & invoices!)
  if (
    /(?:wartung|ausfall|outage|maintenance|defekt|störung|stoerung|kein\s+warmwasser|keine\s+heizung|no\s+heating|no\s+hot\s+water|notdienst|umwälzpumpe)/i.test(
      t
    ) &&
    /(?:heizung|heating|warmwasser|hot\s+water|umwälzpumpe|zentralheizung)/i.test(t)
  ) {
    return { category: 'building_heating_maintenance', metadata };
  }

  // Priority 4: Building utility / power / elevator / water outages (BEFORE quotes & invoices!)
  if (
    /(?:stromausfall|power\s*cut|power\s*outage|blackout|\blift\b|aufzug|elevator|water\s*shutoff|wassersperre|wasserschaden|rohrbruch|wasser\s+aus\s+der\s+decke|water\s+(?:from|coming\s+from|leaking\s+from)\s+(?:the\s+)?ceiling|burst\s+pipe)/i.test(
      t
    )
  ) {
    return { category: 'building_utility_outage', metadata };
  }

  // Priority 5: Vendor repair quotes (e.g. boiler replacement offer)
  if (/(?:angebot|quote|kostenvoranschlag|\baustausch\b)/i.test(t)) {
    return { category: 'vendor_repair_quote', metadata };
  }

  // Priority 6: Finance / commission invoices (only when no operational emergency or quote matched)
  if (/(?:invoice|commission|rechnung|abrechnung|gutschrift)/i.test(t)) {
    return { category: 'finops_invoice', metadata: { ...metadata, team: 'finops' } };
  }

  // Priority 7: Direct owner inquiry email (routes strictly via PM Owner Firewall)
  if (ownerInfo.isOwner) {
    return { category: 'owner_inquiry', metadata };
  }

  return { category: 'general_ops_email', metadata };
}

/**
 * Checks whether ALL occurrences of `token` in `haystack` are preceded by complainant phrases
 * like "Bewohner von Top 3" or "Nachbarn aus Top 11" so noise complaints don't match the complainant.
 */
function isOnlyComplainantMention(haystack: string, token: string): boolean {
  const rx = new RegExp(`(?<![a-z0-9äöüß])${escapeRegex(token)}(?![a-z0-9äöüß])`, 'gi');
  let found = 0;
  let complainantCount = 0;
  let m: RegExpExecArray | null;
  while ((m = rx.exec(haystack)) !== null) {
    found++;
    const before = haystack.slice(Math.max(0, m.index - 40), m.index);
    if (/(?:bewohner|nachbar(?:n|in|innen)?|mieter(?:n|in)?|beschwerde)\s+(?:von|aus|in)\s+$/i.test(before)) {
      complainantCount++;
    }
  }
  return found > 0 && complainantCount === found;
}

/**
 * Dynamically matches ANY plain-text email against the live SQLite locations hierarchy
 * (unit > building > property) without a single hardcoded ID.
 */
export function matchEmailToLocation(
  db: DatabaseSync,
  email: { subject: string; body: string; from: { name: string; email: string } }
): EmailMatchResult {
  const ownerInfo = detectOwnerSender(db, email.from);
  const { category, metadata } = classifyEmailContent(email.subject, email.body, ownerInfo);
  const subjectNorm = norm(email.subject || '');
  const subjectBodyNorm = ` ${norm(`${email.subject} ${email.body}`)} `;
  const haystack = ` ${norm(`${email.subject} ${email.body} ${email.from.name}`)} `;
  const haystackWords = Array.from(new Set(haystack.split(/[^a-z0-9äöüß]+/).filter((w) => w.length >= 6)));

  if (category === 'finops_invoice') {
    return {
      resolvedLocationId: null,
      resolvedScopeType: null,
      parsedCategory: category,
      parsedSummary: `${email.from.name}: ${email.subject}`,
      extractedMetadata: metadata,
    };
  }

  // Explicit city signals computed from subject + body ONLY (never sender org name like "Arbio Ops Berlin"!)
  const mentionsBerlin = hasToken(subjectBodyNorm, 'berlin');
  const mentionsVienna = hasToken(subjectBodyNorm, 'wien') || hasToken(subjectBodyNorm, 'vienna');
  const mentionsFrontWing =
    hasToken(haystack, 'vorderhaus') || hasToken(haystack, 'front building') || hasToken(haystack, 'vh');
  const mentionsBackWing =
    hasToken(haystack, 'hinterhaus') || hasToken(haystack, 'back building') || hasToken(haystack, 'hh');

  const isBuildingWideCategory = [
    'safety_emergency',
    'building_heating_maintenance',
    'building_utility_outage',
    'door_code_change',
  ].includes(category);

  const index = buildLocationIndex(db);
  const scoredCandidates: Array<{ loc: IndexedLocation; score: number }> = [];

  for (const loc of index) {
    // Reject cross-wing contradictions (e.g. "Vorderhaus" email must never match a "Back Building" unit/building!)
    if (mentionsFrontWing && !mentionsBackWing && loc.wing === 'back') continue;
    if (mentionsBackWing && !mentionsFrontWing && loc.wing === 'front') continue;

    let score = 0;

    // 1. Property / street / postal-ZIP match (required anchor so generic "Top 3" or "3. OG" never mismatches cities)
    const exactStreet = loc.streetTokens.some((tok) => hasToken(haystack, tok));

    // Apply cross-city guard ONLY when `!exactStreet` (protects ZIP/fuzzy anchors without dropping explicit street addresses!)
    if (!exactStreet) {
      const locCityLower = loc.city.toLowerCase();
      const locIsBerlin = locCityLower.includes('berlin');
      const locIsVienna = locCityLower.includes('wien') || locCityLower.includes('vienna');
      if (mentionsBerlin && !mentionsVienna && locIsVienna) continue;
      if (mentionsVienna && !mentionsBerlin && locIsBerlin) continue;
    }

    const postalZip = !exactStreet && hasZipInPostalContext(haystack, loc.zipCode, loc.city);
    const fuzzyStreet = !exactStreet && !postalZip && hasFuzzyWordMatch(haystackWords, loc.fuzzyStreetWords);
    if (!exactStreet && !postalZip && !fuzzyStreet) continue;
    score += exactStreet ? 10 : postalZip ? 9 : 8;

    // 2. Wing match (Vorderhaus / Hinterhaus / VH / HH with proper word boundaries!)
    const matchedWing = loc.wingTokens.some((w) => hasToken(haystack, w));
    if (loc.wingTokens.length > 0 && matchedWing) {
      score += 8;
    }

    // 3. Unit token match (Top 12, 3. OG, 4.1, Studio 11, Whg. 11, Apt 21)
    if (loc.layer === 'unit') {
      const matchedStrong = loc.strongUnitTokens.filter((u) => hasToken(haystack, u));
      const matchedDotted = loc.dottedUnitNumbers.filter((d) => hasDottedUnitToken(haystack, d));
      const matchedFloor = loc.floorUnitTokens.filter((f) => hasToken(haystack, f));

      const allStrongMatched = [...matchedStrong, ...matchedDotted];
      // For building-wide notices (heating outage, power outage, door code), do NOT let bare floor words override building scope!
      const hasValidUnitMatch =
        allStrongMatched.length > 0 || (!isBuildingWideCategory && matchedFloor.length > 0);
      if (!hasValidUnitMatch) continue;

      score += allStrongMatched.length > 0 ? 15 : 13;

      // Subject-line unit bonus (e.g. "Lärmbeschwerde Hofgartengasse 12, Top 12")
      const matchedInSubject =
        loc.strongUnitTokens.some((u) => hasToken(subjectNorm, u)) ||
        loc.dottedUnitNumbers.some((d) => hasDottedUnitToken(subjectNorm, d));
      if (matchedInSubject) {
        score += 10;
      }

      // Down-weight if every occurrence of this unit is solely as the complainant ("Bewohner von Top 3")
      if (allStrongMatched.length > 0 && !matchedInSubject) {
        const onlyComplainant = allStrongMatched.every((tok) => isOnlyComplainantMention(haystack, tok));
        if (onlyComplainant) {
          score -= 12;
        }
      }
    }

    // 4. For building-wide notices (door code, heating maintenance, utility outage), prefer building layer
    if (loc.layer === 'building' && isBuildingWideCategory) {
      score += 6;
    }

    // Specificity tie-breaker: unit > building > property
    const layerBonus = loc.layer === 'unit' ? 2 : loc.layer === 'building' ? 1 : 0;
    const total = score + layerBonus;

    scoredCandidates.push({ loc, score: total });
  }

  scoredCandidates.sort((a, b) => b.score - a.score);
  let resolvedLoc: IndexedLocation | null = scoredCandidates[0]?.loc || null;

  // If top two candidates are tied sibling buildings under the same property (e.g. ambiguous "Lindenhofer Str. 38" with no VH/HH),
  // resolve to the parent property rather than silently guessing the first DB row!
  if (
    scoredCandidates.length >= 2 &&
    scoredCandidates[0].score === scoredCandidates[1].score &&
    scoredCandidates[0].loc.layer === 'building' &&
    scoredCandidates[1].loc.layer === 'building' &&
    scoredCandidates[0].loc.parentPmsId &&
    scoredCandidates[0].loc.parentPmsId === scoredCandidates[1].loc.parentPmsId
  ) {
    const parentProp = index.find(
      (l) => l.layer === 'property' && l.pmsId === scoredCandidates[0].loc.parentPmsId
    );
    if (parentProp) {
      resolvedLoc = parentProp;
    }
  }

  // If best matched a property that has a single building (e.g. Kanalblick), promote to its building for building-level notices
  if (resolvedLoc && resolvedLoc.layer === 'property' && isBuildingWideCategory) {
    const childBlds = index.filter((l) => l.layer === 'building' && l.parentPmsId === resolvedLoc!.pmsId);
    if (childBlds.length === 1) {
      resolvedLoc = childBlds[0];
    }
  }

  // Strip forwarded email boilerplate ("-------- Weitergeleitete Nachricht --------") while preserving key operational facts (up to 480 chars)
  const cleanRaw = email.body
    .replace(/[-]{3,}.*?Betreff:[^\n]*/gis, '')
    .replace(/Sehr geehrte[^,\n]*,/gi, '')
    .replace(/Mit freundlichen Grüßen[\s\S]*/gi, '')
    .replace(/Freundliche Grüße[\s\S]*/gi, '')
    .replace(/\s+/g, ' ')
    .trim();

  let cleanBody = cleanRaw;
  if (cleanBody.length > 700) {
    const cut = cleanBody.slice(0, 700);
    const lastSpace = cut.lastIndexOf(' ');
    cleanBody = `${(lastSpace > 360 ? cut.slice(0, lastSpace) : cut).trim()}…`;
  }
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
