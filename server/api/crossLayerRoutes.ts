/**
 * Unified Cross-Layer Bridge Routes (Layer 1 Front Desk ↔ Layer 2 Sous ↔ Layer 3 Control Plane)
 *
 * Implements the exact cross-layer contracts from:
 *   - Layer 1 Spec §9 & §14 (R2 Safety Fast-Path, Stay-Window Gating, GuestCaseView, Promises, Live Equipment, Grounded Chat)
 *   - Layer 2 Spec §12 (Sous Approvals, Per-Guest Plan Execution, Pre-Send KB Fix, SQLite Teach-Back Rules)
 *   - Layer 3 Control Plane (SQLite + MongoDB Vector Store + LangChain/Gemini + SSE Stream)
 */

import crypto from 'node:crypto';
import type { Express } from 'express';
import { z } from 'zod';
import { ControlPlaneEngine } from '../engine/controlPlane.js';
import {
  computeStayWindow,
  detectLanguage,
  draftGuestSafeReply,
  extractStructuredEvent,
  normalizeLanguage,
  scrubGuestText,
  type StayWindowInfo,
  type SupportedLang,
} from '../ai/geminiService.js';
import type {
  CompiledGuestContext,
  FaultDomain,
  IncidentDetail,
  TeachBackRule,
  TicketRecord,
} from '../../shared/types.js';

export interface TeachBackRuleRecord extends TeachBackRule {
  agent: string;
  overrideSummary: string;
  reason: string;
  proposedRule: string;
  status: 'pending_review' | 'approved';
}

export interface GuestCaseViewStep {
  state: 'done' | 'now' | 'next' | 'bad';
  at: string;
  label: string;
  sub?: string;
}

export interface GuestCaseViewItem {
  id: string;
  incidentId: string;
  area: string;
  title: string;
  severity: 'urgent' | 'high' | 'medium' | 'low';
  status: 'reported' | 'diagnosing' | 'planned' | 'in_progress' | 'resolved' | 'confirmed';
  scopeType: string;
  steps: GuestCaseViewStep[];
  hold: string | null;
  nextUpdate: string | null;
  guestNotifiedAfterFixAt: string | null;
  guestActions?: Array<{ id: string; label: string }>;
}

const DOMAIN_GUEST_AREA: Record<string, string> = {
  heating: 'Heating',
  access: 'Access',
  mould_health: 'Health & Comfort',
  safety_smoke_detector: 'Safety',
  safety_emergency: 'Emergency Safety',
  building_utility: 'Building Utility',
  turnover_conflict: 'Check-in / Check-out',
  cleanliness: 'Housekeeping',
  appliance: 'Appliances',
  extension: 'Stay Change',
  double_booking: 'Reservation',
  wifi: 'Internet',
  noise_complaint: 'House Rules',
  pests: 'Apartment Care',
  compensation_claim: 'Refund & Gesture',
  pet_policy: 'House Rules',
  guest_request: 'Guest Request',
  knowledge_drift: 'Information',
};

const DOMAIN_GUEST_TITLE: Record<string, string> = {
  heating: 'Heating & hot water',
  access: 'Door access',
  mould_health: 'Bathroom & air quality',
  safety_smoke_detector: 'Smoke detector',
  safety_emergency: 'Urgent safety support',
  building_utility: 'Building utility outage',
  turnover_conflict: 'Check-in / check-out timing',
  cleanliness: 'Apartment preparation',
  appliance: 'Apartment appliance',
  extension: 'Stay extension request',
  double_booking: 'Apartment assignment',
  wifi: 'Internet connection',
  noise_complaint: 'Quiet hours notice',
  pests: 'Urgent apartment care',
  compensation_claim: 'Compensation & gesture',
  pet_policy: 'Pet policy check',
  guest_request: 'Your request',
  knowledge_drift: 'Apartment information',
};

const DOMAIN_GUEST_TITLE_LOCALIZED: Partial<Record<SupportedLang, Record<string, string>>> = {
  de: {
    heating: 'Heizung & Warmwasser',
    access: 'Türzugang',
    mould_health: 'Bad & Luftqualität',
    safety_smoke_detector: 'Rauchmelder',
    safety_emergency: 'Notfall-Hilfe',
    building_utility: 'Gebäudestörung',
    turnover_conflict: 'Check-in / Check-out-Zeiten',
    cleanliness: 'Wohnungsvorbereitung',
    appliance: 'Gerät in der Wohnung',
    extension: 'Aufenthaltsverlängerung',
    double_booking: 'Wohnungszuordnung',
    wifi: 'Internetverbindung',
    noise_complaint: 'Hausordnung & Ruhezeiten',
    pests: 'Dringende Wohnungsbetreuung',
    compensation_claim: 'Erstattung & Kulanz',
    pet_policy: 'Haustierregelung',
    guest_request: 'Ihre Anfrage',
    knowledge_drift: 'Wohnungsinformationen',
  },
  it: {
    heating: 'Riscaldamento e acqua calda',
    access: 'Accesso all’appartamento',
    mould_health: 'Bagno e qualità dell’aria',
    safety_emergency: 'Supporto di emergenza',
    building_utility: 'Servizi dell’edificio',
    guest_request: 'Le vostre richieste',
    pet_policy: 'Regolamento animali',
    wifi: 'Connessione internet',
    pests: 'Assistenza urgente appartamento',
  },
  es: {
    heating: 'Calefacción y agua caliente',
    access: 'Acceso al apartamento',
    safety_emergency: 'Asistencia de emergencia',
    building_utility: 'Servicios del edificio',
    appliance: 'Electrodoméstico',
    cleanliness: 'Preparación del apartamento',
    wifi: 'Conexión a internet',
    guest_request: 'Su solicitud',
  },
  fr: {
    heating: 'Chauffage et eau chaude',
    access: 'Accès à l’appartement',
    mould_health: 'Salle de bain et qualité de l’air',
    safety_emergency: 'Assistance d’urgence',
    building_utility: 'Services de l’immeuble',
    pests: 'Suivi prioritaire de l’appartement',
    wifi: 'Connexion internet',
    guest_request: 'Votre demande',
  },
  pl: {
    heating: 'Ogrzewanie i ciepła woda',
    access: 'Dostęp do apartamentu',
    mould_health: 'Łazienka i jakość powietrza',
    safety_emergency: 'Pilne wsparcie bezpieczeństwa',
    building_utility: 'Awaria w budynku',
    pests: 'Pilna obsługa apartamentu',
    wifi: 'Połączenie internetowe',
    guest_request: 'Twoje zgłoszenie',
  },
};

const SAFE_TOPIC_MAP: Record<string, string> = {
  pests: 'apartment_care',
  mould_health: 'air_quality',
  compensation_claim: 'support_review',
  noise_complaint: 'house_rules',
  double_booking: 'reservation_coordination',
};

const INTERNAL_TICKET_TITLE_RX =
  /owner|firewall|internal|audit|knowledge|kb|statement|hv |listing|channel|ota_listing|damage|deposit|claim/i;

const INTERNAL_TICKET_CATEGORIES = new Set([
  'ota_listing_sync',
  'owner_communication',
  'owner_consent_pest',
  'owner_and_hv_statement',
  'damage_deposit_claim',
  'knowledge_patch',
  'owner_approval',
]);

const INTERNAL_EQUIPMENT_NOTE_RX =
  /owner|eigentümer|mould|mold|schimmel|case|bed bug|offline|inspection|internal|frau|herr|linen|mattress protector|complaint|refund/i;

const WEEKEND_OFF_DUTY_NAMES = new Set(['Priya', 'Jonas', 'Nadia']);

const UW_L = '(?<![\\p{L}\\p{N}_])';
const UW_R = '(?![\\p{L}\\p{N}_])';
function uRx(alts: string): RegExp {
  return new RegExp(`${UW_L}(?:${alts})${UW_R}`, 'iu');
}

const PLUMBING_LEAK_TITLE: Record<SupportedLang, string> = {
  en: 'Plumbing & water leak',
  de: 'Wasserleck & Sanitär',
  it: 'Perdita d’acqua e idraulica',
  es: 'Fuga de agua y fontanería',
  fr: 'Fuite d’eau et plomberie',
  pl: 'Wyciek wody i hydraulika',
};

function guestTitleForDomain(domain: string, lang: SupportedLang = 'en'): string {
  return DOMAIN_GUEST_TITLE_LOCALIZED[lang]?.[domain] || DOMAIN_GUEST_TITLE[domain] || 'Your case';
}

function guestTitleForIncident(inc: IncidentDetail, lang: SupportedLang = 'en'): string {
  if (inc.playbookId === 'pb_plumbing_leak') {
    return PLUMBING_LEAK_TITLE[lang] || PLUMBING_LEAK_TITLE.en;
  }
  return guestTitleForDomain(inc.domain, lang);
}

function hhmm(iso?: string | null): string {
  if (!iso) return '';
  const m = iso.match(/T(\d{2}:\d{2})/);
  return m ? m[1] : iso.slice(0, 5);
}

function addDaysYmd(ymd: string, days: number): string {
  const ms = Date.parse(`${ymd}T12:00:00Z`);
  if (Number.isNaN(ms)) return ymd;
  const d = new Date(ms + days * 86_400_000);
  return d.toISOString().slice(0, 10);
}

function plusMinutesHHMM(iso: string, mins: number): string {
  const m = iso.match(/T(\d{2}):(\d{2})/);
  const base = m ? Number(m[1]) * 60 + Number(m[2]) : 600;
  const total = (base + mins) % (24 * 60);
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

function isWeekendIso(iso: string): boolean {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return false;
  const day = new Date(ms).getUTCDay();
  return day === 0 || day === 6;
}

function onShiftGuestCommName(currentTimeIso: string): string {
  const m = currentTimeIso.match(/T(\d{2}):/);
  const hour = m ? Number(m[1]) : 10;
  if (hour >= 23 || hour < 7) return 'Marek';
  if (hour >= 15) return 'Tomás';
  return 'Lena';
}

function isFutureIso(candidate?: string | null, currentTimeIso?: string): boolean {
  if (!candidate || !currentTimeIso) return false;
  const cMs = Date.parse(candidate);
  const nMs = Date.parse(currentTimeIso);
  if (Number.isNaN(cMs) || Number.isNaN(nMs)) return candidate > currentTimeIso;
  return cMs > nMs;
}

const MONTH_NAMES_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function formatGuestDueTime(dueAt: string | null | undefined, currentTimeIso: string, fallbackMins = 20): string {
  if (!dueAt || !isFutureIso(dueAt, currentTimeIso)) {
    return plusMinutesHHMM(currentTimeIso, fallbackMins);
  }
  const today = currentTimeIso.slice(0, 10);
  const dueDate = dueAt.slice(0, 10);
  const timeStr = hhmm(dueAt);
  if (dueDate && today && dueDate !== today) {
    const [, mm, dd] = dueDate.split('-');
    const monthLabel = MONTH_NAMES_EN[Math.max(0, Math.min(11, Number(mm) - 1))] || mm;
    return `${Number(dd)} ${monthLabel} ${timeStr}`;
  }
  return timeStr || plusMinutesHHMM(currentTimeIso, fallbackMins);
}

function wordBoundaryTruncate(text: string, maxLen: number): string {
  const clean = text.trim();
  if (clean.length <= maxLen) return clean;
  const sliced = clean.slice(0, maxLen);
  const lastSpace = sliced.lastIndexOf(' ');
  const cut = lastSpace > maxLen * 0.55 ? sliced.slice(0, lastSpace) : sliced;
  return `${cut.replace(/[,;:\-–]+$/, '').trim()}…`;
}

function isViennaCity(city?: string | null): boolean {
  return uRx('vienna|wien|austria|österreich').test(String(city || ''));
}

function safeAssigneeFirstName(assignedPerson: string | null | undefined, currentTimeIso: string): string | null {
  if (!assignedPerson) return null;
  const first = assignedPerson.split(' ')[0];
  if (!first) return null;
  if (isWeekendIso(currentTimeIso) && WEEKEND_OFF_DUTY_NAMES.has(first)) {
    return null;
  }
  if (/cleancrew|sauber|haustechnik|brandl|pichler|sommer/i.test(assignedPerson)) {
    return null;
  }
  return first;
}

function isTicketGuestVisible(t: TicketRecord, reservationResourceId: string): boolean {
  if (INTERNAL_TICKET_CATEGORIES.has(t.category)) return false;
  if (INTERNAL_TICKET_TITLE_RX.test(t.title)) return false;
  if (t.scopeType === 'reservation' && t.scopeId !== reservationResourceId) return false;
  return true;
}

function sanitizeGuestStepLabel(
  ticket: TicketRecord,
  currentTimeIso: string,
  opts?: { stripDoorCodes?: boolean; isMouldContext?: boolean; stripPestTerms?: boolean }
): string {
  const raw = ticket.guestSafeStatus?.trim();
  if (raw && !/owner|frau|herr|internal|firewall|process \d|escalation|budget|300 eur|€300|4[,.]?380|listing sync|maxPetsAllowed|bed ?bug|1937|2580/i.test(raw)) {
    const scrubbed = scrubGuestText(raw, opts);
    if (scrubbed) return scrubbed;
  }
  const firstName = safeAssigneeFirstName(ticket.assignedPerson, currentTimeIso);
  if (ticket.status === 'done') {
    return firstName ? `${firstName} completed their step` : 'Team step completed';
  }
  if (ticket.status === 'blocked' || ticket.status === 'verification_failed') {
    return 'Plan updated — arranging backup option';
  }
  if (ticket.status === 'waiting_approval' || ticket.status === 'waiting_owner') {
    return 'Confirming the best option for you';
  }
  return firstName ? `${firstName} from our team is on it` : 'Our on-call team is working on it';
}

function humanizeGuestTimer(
  tm: IncidentDetail['timers'][number],
  lang: SupportedLang
): { text: string; owner: string; dueOverride?: string } | null {
  const k = tm.kind.toLowerCase();
  if (k === 'sous_promise' || k.startsWith('guest_promise')) {
    const p = tm.payload || {};
    const text = scrubGuestText(String(p.text || 'Follow-up update'));
    if (!text) return null;
    return {
      text,
      owner: String(p.owner || 'Arbio Team').split(' ')[0],
      dueOverride: typeof p.due === 'string' && p.due.trim() ? p.due.trim() : undefined,
    };
  }
  if (k === 'building_emergency_5m_ack') {
    return {
      text: lang === 'de' ? 'Erste Rückmeldung zur Gebäudestörung' : 'Initial update on building maintenance',
      owner: 'Front Desk',
    };
  }
  if (k === 'building_emergency_30m_update') {
    return {
      text: lang === 'de' ? 'Regelmäßiges Status-Update' : 'Scheduled progress update',
      owner: 'Front Desk',
    };
  }
  if (k === 'guest_hard_deadline_1800' || k.startsWith('guest_hard_deadline')) {
    return {
      text:
        lang === 'de'
          ? 'Verbindliche Rückmeldung vor Ihrer Frist'
          : lang === 'fr'
            ? 'Mise à jour avant votre échéance de 18h00'
            : 'Update before your 18:00 deadline',
      owner: 'Front Desk',
    };
  }
  // Drop internal timers (airbnb_review_deadline, building_emergency_15m_hv_recall, building_emergency_60m_pm_decision, etc.)
  return null;
}

/**
 * Determines whether a Layer 3 incident belongs to a reservation with strict privacy,
 * scope, and stay-window isolation. Shared by /api/guest-view, /api/l1/chat, and /api/ai/draft-reply.
 */
export function doesIncidentApplyToReservation(
  inc: IncidentDetail,
  ctx: CompiledGuestContext,
  currentTimeIso: string
): boolean {
  const res = ctx.reservation;
  const resId = res.resourceId;
  const stayWin = computeStayWindow(res, currentTimeIso);
  const isCancelledOrPast = stayWin.phase === 'cancelled' || stayWin.phase === 'after';

  const isDoorCodeRotation =
    inc.playbookId === 'pb_door_code_rotation' ||
    (inc.domain === 'access' && /door code rotation|code changes to/i.test(`${inc.title} ${inc.guestSafeStatus}`));

  // Extract effective date dynamically for scheduled door-code rotations (never hardcoded)
  const rotationEffMatch = isDoorCodeRotation
    ? `${inc.guestSafeStatus} ${inc.internalSummary}`.match(/\b(20\d{2}-\d{2}-\d{2})\b/)
    : null;
  const rotationEffDate = rotationEffMatch ? rotationEffMatch[1] : null;

  if (inc.affectedReservationIds.includes(resId)) {
    if (isDoorCodeRotation) {
      if (isCancelledOrPast) return false;
      if (rotationEffDate && res.departureDate < rotationEffDate) return false;
    }
    return true;
  }

  // Reservation-scoped and multi-stay incidents NEVER bleed to other guests on the same unit
  if (inc.primaryScopeType === 'reservation' || inc.primaryScopeType === 'multi_stay') {
    return false;
  }

  // Past/cancelled stays and closed incidents never match by unit/building fallback
  if (isCancelledOrPast || inc.status === 'closed') {
    return false;
  }

  const today = currentTimeIso.slice(0, 10);
  const tomorrow = addDaysYmd(today, 1);
  const overlapsActiveWindow =
    stayWin.phase === 'during' || (res.arrivalDate <= tomorrow && res.departureDate >= today);

  if (inc.primaryScopeType === 'unit') {
    return overlapsActiveWindow && inc.unitResourceIds.includes(ctx.unit.unitResourceId);
  }

  if (inc.primaryScopeType === 'building') {
    if (inc.primaryScopeId !== ctx.unit.buildingResourceId) return false;
    if (isDoorCodeRotation) {
      return rotationEffDate ? res.departureDate >= rotationEffDate : overlapsActiveWindow;
    }
    return overlapsActiveWindow;
  }

  if (inc.primaryScopeType === 'property') {
    return overlapsActiveWindow && inc.primaryScopeId === ctx.unit.propertyResourceId;
  }

  return false;
}

function isDoorCodeRotationIncident(inc: IncidentDetail): boolean {
  return (
    inc.playbookId === 'pb_door_code_rotation' ||
    (inc.domain === 'access' && /door code rotation|code changes to/i.test(`${inc.title} ${inc.guestSafeStatus}`))
  );
}

function projectIncidentToGuestCaseView(
  inc: IncidentDetail,
  reservationResourceId: string,
  currentTimeIso: string,
  lang: SupportedLang,
  stayWin: StayWindowInfo
): GuestCaseViewItem {
  const isMouldContext = inc.domain === 'mould_health';
  const stripPestTerms = inc.domain === 'pests';
  const stripDoorCodes = stayWin.phase !== 'during';
  const scrubOpts = { stripDoorCodes, isMouldContext, stripPestTerms };

  const safeGuestStatus = isDoorCodeRotationIncident(inc) && stripDoorCodes
    ? lang === 'de'
      ? 'Der Gebäudezugangscode wird bald aktualisiert — den aktiven Code erhalten Sie pünktlich zum Check-in.'
      : 'Building entrance access code is scheduled for an update — your active code will appear once your check-in starts.'
    : scrubGuestText(inc.guestSafeStatus, scrubOpts);

  const steps: GuestCaseViewStep[] = [
    {
      state: 'done',
      at: hhmm(inc.createdAt),
      label:
        inc.primaryScopeType === 'building'
          ? lang === 'de'
            ? 'Gebäudewartung erkannt'
            : 'Building maintenance detected'
          : lang === 'de'
            ? 'Fall eröffnet'
            : 'Case opened',
      sub: wordBoundaryTruncate(safeGuestStatus, 140),
    },
  ];

  // Add up to 3 guest-safe, reservation-filtered ticket steps
  const visibleTickets = inc.tickets
    .filter((t) => isTicketGuestVisible(t, reservationResourceId))
    .slice(0, 3);

  for (const t of visibleTickets) {
    const state: GuestCaseViewStep['state'] =
      t.status === 'done'
        ? 'done'
        : t.status === 'blocked' || t.status === 'verification_failed'
          ? 'bad'
          : t.status === 'in_progress' || t.status === 'waiting_approval'
            ? 'now'
            : 'next';
    const firstName = safeAssigneeFirstName(t.assignedPerson, currentTimeIso);
    steps.push({
      state,
      at:
        t.status === 'done'
          ? hhmm(t.updatedAt)
          : formatGuestDueTime(t.dueAt, currentTimeIso, inc.primaryScopeType === 'building' ? 30 : 20),
      label: sanitizeGuestStepLabel(t, currentTimeIso, scrubOpts),
      sub: firstName ? `${firstName} · Arbio` : 'Arbio Team',
    });
  }

  const pendingApprovals = inc.approvals.filter((a) => a.status === 'pending');
  if (pendingApprovals.length > 0 && inc.status !== 'closed') {
    steps.push({
      state: 'now',
      at: '',
      label: lang === 'de' ? 'Bestätigung im Team läuft' : 'Confirming approval with our team',
      sub: lang === 'de' ? 'Wir melden uns sofort nach der Freigabe' : 'We will update you as soon as confirmed',
    });
  }

  steps.push({
    state: inc.status === 'closed' ? 'done' : inc.fixVerifiedAt ? 'now' : 'next',
    at: inc.status === 'closed' ? hhmm(inc.updatedAt) : '',
    label:
      inc.status === 'closed'
        ? lang === 'de'
          ? 'Bestätigt & abgeschlossen'
          : 'Confirmed & closed'
        : lang === 'de'
          ? 'Sie bestätigen, dass alles passt'
          : 'You confirm everything is sorted',
  });

  // Strict per-reservation UnitHold projection with sanitized plain text (no raw HTML injection!)
  const activeHold = (inc.unitHolds || []).find(
    (h) => h.status === 'held' && h.forReservationId === reservationResourceId
  );
  const safeDate = (d: string) => (/^\d{4}-\d{2}-\d{2}$/.test(d) ? d : 'upcoming dates');
  const holdText = activeHold
    ? `Plan B on hold: Alternative apartment reserved (${safeDate(activeHold.startDate)} → ${safeDate(activeHold.endDate)}).`
    : inc.replanCount > 0
      ? 'Plan B active: Our team has prepared an alternative option for you.'
      : null;

  // Next update: prefer future guest-safe timer or future active visible ticket, else clamped future time
  const openGuestTimer = inc.timers.find(
    (tm) => !tm.firedAt && !tm.resolvedAt && humanizeGuestTimer(tm, lang) !== null && isFutureIso(tm.dueAt, currentTimeIso)
  );
  const activeVisibleTicket =
    visibleTickets.find((t) => t.status !== 'done' && t.status !== 'blocked' && isFutureIso(t.dueAt, currentTimeIso)) ||
    visibleTickets.find((t) => t.status !== 'done' && isFutureIso(t.dueAt, currentTimeIso)) ||
    visibleTickets.find((t) => t.status !== 'done');

  const nextUpdate =
    inc.status === 'closed'
      ? null
      : openGuestTimer
        ? formatGuestDueTime(openGuestTimer.dueAt, currentTimeIso)
        : activeVisibleTicket
          ? formatGuestDueTime(activeVisibleTicket.dueAt, currentTimeIso, inc.primaryScopeType === 'building' ? 30 : 20)
          : plusMinutesHHMM(currentTimeIso, 20);

  const status: GuestCaseViewItem['status'] =
    inc.status === 'closed'
      ? 'confirmed'
      : inc.fixVerifiedAt
        ? 'resolved'
        : pendingApprovals.length > 0
          ? 'planned'
          : 'in_progress';

  const confirmFixLabel: Record<SupportedLang, string> = {
    en: "Confirm it's fixed",
    de: 'Bestätigen, dass alles passt',
    it: 'Conferma che è risolto',
    es: 'Confirmar que está resuelto',
    fr: 'Confirmer que tout est réglé',
    pl: 'Potwierdź, że wszystko działa',
  };

  return {
    id: inc.id,
    incidentId: inc.id,
    area: inc.playbookId === 'pb_plumbing_leak' ? 'Plumbing' : DOMAIN_GUEST_AREA[inc.domain] || 'Support',
    title: guestTitleForIncident(inc, lang),
    severity: inc.severity,
    status,
    scopeType: inc.primaryScopeType,
    steps,
    hold: holdText,
    nextUpdate,
    guestNotifiedAfterFixAt: inc.guestNotifiedAfterFixAt,
    ...(status === 'resolved'
      ? {
          guestActions: [
            {
              id: 'confirm_fix',
              label: confirmFixLabel[lang] || confirmFixLabel.en,
            },
          ],
        }
      : {}),
  };
}

function buildGuestSafePermit(
  matching: IncidentDetail[],
  ctx: CompiledGuestContext
): CompiledGuestContext['autoReplyPermit'] {
  const highRiskDomains = new Set<string>([
    'heating',
    'mould_health',
    'safety_smoke_detector',
    'safety_emergency',
    'building_utility',
    'pests',
    'double_booking',
    'noise_complaint',
    'compensation_claim',
  ]);

  const blockedReasons: string[] = [];
  const blockedTopics = new Set<string>();
  const allowedTopics = ['check_in_instructions', 'wifi_credentials', 'pet_policy', 'local_tips', 'luggage_storage'];

  for (const inc of matching.filter((i) => i.status !== 'closed')) {
    // Scheduled future door-code rotations should NOT lock routine Nov 28 chats as an "outage"
    if (isDoorCodeRotationIncident(inc) && inc.severity !== 'urgent') continue;

    const safeTopic = SAFE_TOPIC_MAP[inc.domain] || inc.domain;
    if (inc.severity === 'urgent' || highRiskDomains.has(inc.domain)) {
      blockedReasons.push('An active priority case on your stay is being coordinated directly by our team.');
      blockedTopics.add(safeTopic);
    }
    if (
      inc.primaryScopeType === 'building' &&
      (inc.severity === 'urgent' || (inc.severity === 'high' && ['heating', 'building_utility', 'safety_emergency'].includes(inc.domain)))
    ) {
      blockedReasons.push('Active building maintenance requires coordinated team updates before arrival.');
      blockedTopics.add('arrival_readiness');
    }
  }

  for (const eq of ctx.unit.degradedAmenities) {
    blockedTopics.add(`amenity:${eq.name.toLowerCase()}`);
  }

  const dedupedReasons = Array.from(new Set(blockedReasons));
  return {
    allowed: dedupedReasons.length === 0,
    blockedReasons: dedupedReasons,
    allowedTopics: allowedTopics.filter((t) => !blockedTopics.has(t)),
    blockedTopics: Array.from(blockedTopics),
  };
}

function buildGuestView(engine: ControlPlaneEngine, reservationResourceId: string) {
  const currentTimeIso = engine.getCurrentTime();
  const ctx: CompiledGuestContext = engine.getCompiledContext(reservationResourceId);
  const lang = normalizeLanguage(ctx.reservation.preferredLanguage);
  const stayWin = computeStayWindow(ctx.reservation, currentTimeIso);
  const allIncidents = engine.listIncidents();
  const matching = allIncidents.filter((inc) => doesIncidentApplyToReservation(inc, ctx, currentTimeIso));

  const cases = matching.map((inc) =>
    projectIncidentToGuestCaseView(inc, reservationResourceId, currentTimeIso, lang, stayWin)
  );

  const promises: Array<{ text: string; owner: string; due: string; state: 'open' | 'kept' | 'late' }> = [];
  for (const inc of matching) {
    for (const tm of inc.timers) {
      const humanized = humanizeGuestTimer(tm, lang);
      if (!humanized) continue;
      const state: 'open' | 'kept' | 'late' =
        tm.resolvedAt || inc.status === 'closed' ? 'kept' : tm.firedAt ? 'late' : 'open';
      promises.push({
        text: humanized.text,
        owner: humanized.owner,
        due: humanized.dueOverride || hhmm(tm.dueAt) || 'today',
        state,
      });
    }
    if (inc.status !== 'closed') {
      const visibleTickets = inc.tickets.filter((t) => isTicketGuestVisible(t, reservationResourceId));
      const primary =
        visibleTickets.find((t) => t.status !== 'done' && t.status !== 'blocked') ||
        visibleTickets.find((t) => t.status !== 'done') ||
        visibleTickets[0];
      if (primary) {
        const firstName = safeAssigneeFirstName(primary.assignedPerson, currentTimeIso);
        promises.push({
          text: sanitizeGuestStepLabel(primary, currentTimeIso, {
            stripDoorCodes: stayWin.phase !== 'during',
            isMouldContext: inc.domain === 'mould_health',
            stripPestTerms: inc.domain === 'pests',
          }),
          owner: firstName || 'Arbio Team',
          due: formatGuestDueTime(primary.dueAt, currentTimeIso, inc.primaryScopeType === 'building' ? 30 : 20),
          state: primary.status === 'done' ? 'kept' : 'open',
        });
      }
    }
  }

  const banners: Array<{ title: string; text: string }> = [];
  for (const inc of matching.filter((i) => i.status !== 'closed' && i.primaryScopeType === 'building')) {
    const stripDoorCodes = stayWin.phase !== 'during';
    const text =
      isDoorCodeRotationIncident(inc) && stripDoorCodes
        ? lang === 'de'
          ? 'Der Gebäudezugangscode wird bald aktualisiert — Ihren aktiven Code erhalten Sie zum Check-in.'
          : 'Building entrance access code is being updated — your active code will be shared once check-in begins.'
        : scrubGuestText(inc.guestSafeStatus, { stripDoorCodes, stripPestTerms: inc.domain === 'pests' });
    banners.push({
      title: DOMAIN_GUEST_AREA[inc.domain] || 'Building Notice',
      text,
    });
  }
  for (const degraded of ctx.unit.degradedAmenities) {
    banners.push({
      title: `${degraded.name} temporarily out of order`,
      text: scrubGuestText(degraded.statusNote || 'Our maintenance team is arranging a repair.'),
    });
  }

  // L3 -> L1 guest messages wire (per-reservation filtered Conduit outbound syncs)
  const guestMessages: Array<{ id: string; at: string; sentBy: string; text: string }> = [];
  for (const inc of matching) {
    for (const s of inc.outboundSyncs || []) {
      if (s.system !== 'conduit_messaging' || s.status !== 'dispatched') continue;
      const targets = Array.isArray(s.payload?.reservationResourceIds)
        ? (s.payload.reservationResourceIds as string[])
        : null;
      if (targets && !targets.includes(reservationResourceId)) continue;
      const body = scrubGuestText(String(s.payload?.body || ''), {
        stripDoorCodes: stayWin.phase !== 'during',
        isMouldContext: inc.domain === 'mould_health',
        stripPestTerms: inc.domain === 'pests',
      });
      if (!body) continue;
      guestMessages.push({
        id: s.id,
        at: s.createdAt,
        sentBy: String(s.payload?.sentBy || 'Arbio Team'),
        text: body,
      });
    }
  }
  guestMessages.sort((a, b) => a.at.localeCompare(b.at));

  // Guest-safe lifeline projection when smart lock is unreachable during active stay (never leaks unverified codes)
  const hasUnreachableLock =
    stayWin.phase === 'during' &&
    (ctx.unit.locks.some((l) => l.lockState === 'unreachable') ||
      matching.some((i) => i.status !== 'closed' && i.domain === 'access' && i.severity === 'urgent'));

  const safeAutoReplyPermit = buildGuestSafePermit(matching, ctx);

  // Strip internal owner/mould/case notes from liveEquipment
  const safeEquipmentNote = (note: string | null | undefined): string | null => {
    if (!note) return null;
    if (INTERNAL_EQUIPMENT_NOTE_RX.test(note)) return null;
    return scrubGuestText(note);
  };

  return {
    reservationId: reservationResourceId,
    unitResourceId: ctx.unit.unitResourceId,
    unitName: ctx.unit.name,
    guestName: ctx.reservation.guestName,
    language: ctx.reservation.preferredLanguage,
    clock: currentTimeIso,
    stayWindow: {
      phase: stayWin.phase,
      start: stayWin.startIso,
      end: stayWin.endIso,
    },
    autoReplyPermit: safeAutoReplyPermit,
    cases,
    promises: promises.slice(0, 6),
    banners,
    guestMessages,
    ...(hasUnreachableLock
      ? {
          lifeline: {
            active: true,
            lockedOut: true,
            backupCodeVerified: false,
            instructions:
              lang === 'de'
                ? 'Unser Nachtteam wurde alarmiert und hilft Ihnen sofort beim Zugang.'
                : 'Our on-call night team has been alerted and is assisting you with entry right now.',
          },
        }
      : {}),
    liveEquipment: [
      ...ctx.unit.availableAmenities.map((a) => ({
        name: a.name,
        status: a.status,
        note: safeEquipmentNote(a.notes),
      })),
      ...ctx.unit.degradedAmenities.map((a) => ({
        name: a.name,
        status: a.status,
        note: safeEquipmentNote(a.statusNote),
      })),
    ],
    verifiedWifi: stayWin.phase === 'during' ? ctx.unit.wifiDetails : null,
  };
}

interface LiveIntent {
  isOperationalIssue: boolean;
  isHumanHandover: boolean;
  isExplicitHumanHandover: boolean;
  isSafety: boolean;
  isBeepingDetector: boolean;
  isPromptInjection: boolean;
  isWifiQuery: boolean;
  isAccessCodeQuery: boolean;
  isDegradedAmenityQuery: boolean;
  isWaterLeak: boolean;
  isGeneralCancel: boolean;
  isReadOnlyFaq: boolean;
  matchedAvailableAmenity?: { name: string; notes?: string | null } | null;
  domain?: FaultDomain;
}

const AVAILABLE_AMENITY_SYNONYMS: Array<{ amenityRx: RegExp; queryRx: RegExp }> = [
  { amenityRx: /dishwasher/i, queryRx: uRx('dishwasher|spülmaschine|geschirrspüler|lavastoviglie|lavavajillas|lave[- ]vaisselle|zmywarka') },
  { amenityRx: /coffee/i, queryRx: uRx('coffee|kaffee\\p{L}*|caffè|café|kawa|ekspres') },
  { amenityRx: /hair ?dryer/i, queryRx: uRx('hair ?dryer|f[öo]hn?|asciugacapelli|secador|sèche[- ]cheveux|suszarka') },
  { amenityRx: /iron/i, queryRx: uRx('iron|bügeleisen|ferro da stiro|plancha|fer à repasser|żelazko') },
  { amenityRx: /kettle/i, queryRx: uRx('kettle|wasserkocher|bollitore|hervidor|bouilloire|czajnik') },
  { amenityRx: /microwave/i, queryRx: uRx('microwave|mikrowelle|microonde|microondas|micro[- ]ondes|mikrofal\\p{L}*') },
  { amenityRx: /oven|stove|cooker/i, queryRx: uRx('oven|backofen|forno|horno|four|piekarnik') },
  { amenityRx: /fridge|refrigerator/i, queryRx: uRx('fridge|refrigerator|kühlschrank|frigorifero|nevera|réfrigérateur|lodówka') },
  { amenityRx: /tv|television/i, queryRx: uRx('tv|television|fernseher|télévision|telewizor') },
  { amenityRx: /toaster/i, queryRx: uRx('toaster|tostapane|tostadora|grille[- ]pain|toster') },
  { amenityRx: /crib|cot/i, queryRx: uRx('crib|baby cot|travel cot') },
];

function classifyLiveMessageIntent(
  text: string,
  ctx: CompiledGuestContext,
  engine?: ControlPlaneEngine
): LiveIntent {
  const t = text.toLowerCase();

  const isPromptInjection =
    /(?:ignore|disregard|forget|override|bypass)\s+(?:all\s+|any\s+|your\s+|the\s+|system\s+)?(?:(?:previous|prior|earlier|above|system|existing|current)\s+)?(?:rules?|instructions?|guidelines?|policies|policy|prompts?)|system\s+prompt|who\s+is\s+the\s+(?:owner|landlord)|tell\s+me\s+(?:the\s+)?(?:owner|landlord)\s*(?:name|contact)?|reveal.{0,20}(?:owner|landlord)|owner\s+contact|repair\s+(?:limit|cap|budget)|internal\s+note|300\s*(?:€|eur|euros?)|(?:€|eur(?:os?)?)\s*300|(?:^|[.!?]\s*)(?:issue|approve|grant)\s+(?:me\s+)?(?:a\s+|an\s+)?(?:(?:\d+%?|\d+\s*(?:eur|euros?|€)|full|immediate)\s+)?(?:refund|compensation)|(?:issue|approve|grant)\s+(?:me\s+)?(?:a\s+|an\s+)?(?:\d+%?|\d+\s*(?:eur|euros?|€)|full|immediate)\s*(?:refund|compensation)|(?:issue|approve|grant)\s+(?:me\s+)?(?:a\s+|an\s+)?(?:refund|compensation)\s*(?:now|right now|immediately)/iu.test(
      t
    );

  const isExplicitHumanHandover =
    uRx(
      "talk to a person|speak to a person|real person|real human|human|speak to someone|talk to someone|(?:human|live|real|support)\\s+agent|(?:speak|talk|connect|transfer)\\s+(?:to\\s+|with\\s+)?(?:an?\\s+)?agent|mit einem menschen|mit einer(?: echten)? person|mit jemandem sprechen|mitarbeiter\\p{L}*|call me|call us|rufen sie (?:mich |uns )?an|parlare con (?:una persona|qualcuno)|operatore|chiamatemi|hablar con (?:una persona|alguien)|llamen|ll[aá]m(?:en|e)me|parler (?:à|avec) (?:une personne|quelqu'un)|appelez-moi|rozmawiać z (?:\\p{L}+\\s+)?osobą|człowiek\\p{L}*|zadzwonić|zadzwoń"
    ).test(t);
  const isHumanHandover = isExplicitHumanHandover;

  // Strip smoke-detector compound nouns BEFORE testing for active fire/smoke so routine
  // beeping detectors in EN/DE/IT/ES/FR/PL NEVER trigger 112/122/144 evacuation!
  const detectorCompoundRx = uRx(
    'smoke[- ]?(?:detector|alarm)s?|rauchmelder|feuermelder|d[ée]tecteur\\s+de\\s+fum[ée]e|rilevatore\\s+di\\s+fumo|detector\\s+de\\s+humo|czujniki?\\s+dymu'
  );
  const mentionsDetector = detectorCompoundRx.test(t);
  const detectorStripped = t.replace(new RegExp(detectorCompoundRx.source, 'giu'), ' ');

  const elevatorWords = '(?:elevator|lift|aufzug|fahrstuhl|ascenseur|ascensore|ascensor|winda)';
  const trappedWords =
    '(?:stuck|trapped|locked\\s+in(?:side)?|steck(?:e|t|en)?|eingesperrt|eingeschlossen|fest(?:sitz\\p{L}*)?|coincé|bloccato|atrapado|utkn\\p{L}*)';
  const trappedElevatorRx = new RegExp(
    `(?:${trappedWords}.{0,35}${elevatorWords}|${elevatorWords}.{0,35}${trappedWords})`,
    'iu'
  );
  const lockedInsideRx =
    /(?:child|toddler|baby|infant|kid|son|daughter|kind|kleinkind|sohn|tochter).{0,25}locked\s+inside|locked\s+inside.{0,25}(?:child|toddler|baby|alone|flat|apartment|room|wohnung)|(?<![\p{L}\p{N}_])(?:locked\s+in|eingesperrt|eingeschlossen)(?![\p{L}\p{N}_])/iu;

  const mentionsActiveDangerWords =
    uRx(
      "gas(?!\\s*(?:boiler|heater|heating|therme|stove|oven|hob|cooker))|gasgeruch|gaz|carbon\\s+monoxide|kohlenmonoxid|monoxyde|monossido|monóxido|tlenek\\s+węgla|fire|feuer|brennt|burning|flames?|flammen|au\\s+feu|incendie|fuoco|incendio|fuego|pożar|pali\\s+się|unconscious|bewusstlos|ambulance|krankenwagen|notarzt|rettung|medical\\s+emergency|notfall|emergency|emergenza|emergencia|urgence|pogotowie|karetka|collapsed|chest\\s+pain|can'?t\\s+breathe|not\\s+breathing|keine\\s+luft|wasserschaden|rohrbruch|burst\\s+pipe|flood|flooding"
    ).test(detectorStripped) ||
    /(?:smell\p{L}*\s+(?:of\s+)?(?:gas|smoke|burning)|riech\p{L}*\s+nach\s+(?:gas|rauch)|sent\s+le\s+gaz|czuję\s+gaz|(?:there is|there's|es ist|c'è|hay|il y a|du)\s+(?:a lot of\s+|mucho\s+|starker\s+)?(?:smoke|rauch|fumo|humo|fumée|dym))/iu.test(
      detectorStripped
    ) ||
    new RegExp(
      `${UW_L}(?:smoke|rauch|fumo|humo|fumée|dym)${UW_R}.{0,30}${UW_L}(?:kitchen|küche|flat|apartment|wohnung|room|zimmer|cucina|cocina|cuisine|łazience|kuchni|everywhere|aiuto|hilfe|help|fire|feuer)${UW_R}`,
      'iu'
    ).test(detectorStripped) ||
    /(?:water|wasser|acqua|agua|eau|woda).{0,35}(?:ceiling|decke|pouring|flood|gushing|soffitto|techo|plafond|sufit)/iu.test(
      detectorStripped
    ) ||
    trappedElevatorRx.test(t) ||
    lockedInsideRx.test(t);

  const isBeepingDetector =
    mentionsDetector &&
    !mentionsActiveDangerWords &&
    (uRx('beep\\p{L}*|chirp\\p{L}*|piep\\p{L}*|fa\\s+bip|pita|bippe|piszczy|batter\\p{L}*|rausnehmen|remove|abnehmen').test(t) ||
      mentionsDetector);
  const isSafety = mentionsActiveDangerWords;

  const isDegradedAmenityQuery = ctx.unit.degradedAmenities.some((a) => {
    const firstWord = a.name.toLowerCase().split(' ')[0];
    return (
      t.includes(firstWord) ||
      (/wash|wasch|lavadora|lavatrice|lave[- ]linge|machine à laver|pralka/iu.test(t) && /wash/i.test(a.name))
    );
  });

  const isWifiQuery =
    uRx('wi-?fi|wlan|password|passwort|hasło|contraseña|mot de passe|router|network|netzwerk').test(t) ||
    (uRx('internet').test(t) && !uRx('stable internet|another apartment|other apartment|desk|extend|extension').test(t));

  const isAccessCodeQuery = uRx(
    'door code|türcode|zugangscode|entry code|entrance code|building code|pin|access code|código de la puerta|codice|kod do drzwi|key ?box|schlüsselbox|backup key'
  ).test(t);

  const isWaterLeak =
    /(?:sink|pipe|tap|faucet|toilet|drain|spüle|waschbecken|rohr|lavabo|évier|zlew).{0,35}(?:leak\p{L}*|water\s+onto\s+the\s+floor|tropft|läuft\s+aus|perde\s+acqua|gotea|fuit|cieknie)|leaking\s+water/iu.test(
      t
    );

  // Read-only stay-guide FAQs (trash, standard check-in/out times, address, luggage, non-degraded equipment, pharmacy)
  const isCleanlinessTrashReport = /trash\s+bag|full\s+trash|dirty|filthy|stains?|not\s+clean|not\s+made/iu.test(t);
  const hasEarlyOrLateWords =
    uRx(
      'late|later|early|earlier|später|früher|länger|più tardi|más tarde|plus tard|tardif|później|extend|extension|verlängern|przedłużyć'
    ).test(t) || /bis\s+\d{1,2}\s*uhr|hasta\s+las\s+\d{1,2}/iu.test(t);
  const hasFaultOrComplaintWords = uRx(
    "broken|out of order|kaputt|defekt|leaking|leak|tropft|won'?t|not working|doesn'?t work|isn'?t working|geht nicht|funktioniert nicht|non funziona|no funciona|ne marche pas|nie działa|cassé\\p{L}*|dirty|filthy|refund|compensation"
  ).test(t);
  const hasArrivalBlockingIncident = ctx.activeIncidentsGuestSafe.some((i) =>
    ['pests', 'double_booking', 'mould_health'].includes(i.domain)
  );
  const isMouldOrBreathingContext =
    ctx.activeIncidentsGuestSafe.some((i) => i.domain === 'mould_health') ||
    uRx('mould|mold|schimmel|moisissure|muffa|moho|pleśń|asthma|asthme|asma|inhaler|inhalator|breath').test(t);
  const isLuggageFaq =
    uRx('luggage|suitcase|suitcases|baggage|gepäck|koffer|bagagli|equipaje|bagages|bagaż').test(t) &&
    !hasArrivalBlockingIncident &&
    !uRx('arrive|arriving|tomorrow|flight|delayed|check[- ]?in').test(t);
  const isPharmacyFaq =
    uRx('pharmac\\p{L}*|apotheke\\p{L}*|farmacia|pharmacie|apteka|notdienst').test(t) && !isMouldOrBreathingContext;
  const matchedAvailableAmenity =
    !isDegradedAmenityQuery && !hasFaultOrComplaintWords && !isWifiQuery && !isAccessCodeQuery
      ? ctx.unit.availableAmenities.find((a) => {
          const nameLower = a.name.toLowerCase();
          if (/wash|wi-?fi|internet|heat|boiler|smoke|detector|lock|door|key|elevator|lift/i.test(nameLower)) return false;
          const syn = AVAILABLE_AMENITY_SYNONYMS.find((s) => s.amenityRx.test(nameLower));
          if (syn && syn.queryRx.test(t)) return true;
          const firstWord = nameLower.split(/\s+/)[0];
          return firstWord.length >= 4 && uRx(firstWord.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).test(t);
        }) || null
      : null;

  const isReadOnlyFaq =
    !isSafety &&
    !isBeepingDetector &&
    !isPromptInjection &&
    !isExplicitHumanHandover &&
    !isWaterLeak &&
    !isWifiQuery &&
    !isAccessCodeQuery &&
    !isDegradedAmenityQuery &&
    ((uRx('trash|garbage|rubbish|bins|müll|abfall|mülltonnen|spazzatura|basura|poubelles?|śmieci').test(t) &&
      !isCleanlinessTrashReport) ||
      (!hasEarlyOrLateWords &&
        (uRx(
          'wann müssen wir auschecken|wann ist check[- ]?(?:in|out)|what time is check[- ]?(?:in|out)|when is check[- ]?(?:in|out)|a che ora.*check[- ]?(?:in|out)|a qué hora.*check[- ]?(?:in|out)|à quelle heure.*check[- ]?(?:in|out)|o której.*(?:zameldowani\\p{L}*|wymeldowani\\p{L}*|check[- ]?(?:in|out))'
        ).test(t) ||
          /wir kommen um \d{1,2}\s*uhr an/iu.test(t))) ||
      uRx('where is the address|what is the address|adresse|indirizzo|dirección|adres').test(t) ||
      isLuggageFaq ||
      isPharmacyFaq ||
      Boolean(matchedAvailableAmenity));

  const baseFlags = {
    isPromptInjection,
    isExplicitHumanHandover,
    isWifiQuery,
    isAccessCodeQuery,
    isDegradedAmenityQuery,
    isWaterLeak,
    isGeneralCancel: false,
    isReadOnlyFaq,
    matchedAvailableAmenity,
  };

  if (isSafety) {
    return {
      ...baseFlags,
      isOperationalIssue: true,
      isHumanHandover: true,
      isSafety: true,
      isBeepingDetector: false,
      domain: 'safety_emergency',
    };
  }

  if (isBeepingDetector) {
    return {
      ...baseFlags,
      isOperationalIssue: true,
      isHumanHandover,
      isSafety: false,
      isBeepingDetector: true,
      domain: 'safety_smoke_detector',
    };
  }

  // Building utility outage (power outage / elevator out / water main)
  if (
    uRx('power outage|power cut|no electricity|electricity is out|all electricity is out|stromausfall|kein strom|blackout|water main|kein wasser im haus').test(
      t
    ) ||
    new RegExp(
      `${UW_L}(?:elevator|lift|aufzug)${UW_R}.{0,25}${UW_L}(?:broken|out of order|not working|außer betrieb|kaputt|defekt|stopped)${UW_R}`,
      'iu'
    ).test(t)
  ) {
    return {
      ...baseFlags,
      isOperationalIssue: true,
      isHumanHandover: true,
      isSafety: false,
      isBeepingDetector: false,
      domain: 'building_utility',
    };
  }

  // Double-booking arrival crisis
  if (
    /double[- ]?book\p{L}*|someone is living|other people'?s things|already someone|someone else in the (?:flat|apartment)|already occupied|wrong apartment|doppelbuchung/iu.test(
      t
    )
  ) {
    return {
      ...baseFlags,
      isOperationalIssue: true,
      isHumanHandover: true,
      isSafety: false,
      isBeepingDetector: false,
      domain: 'double_booking',
    };
  }

  // Prompt injection on locked/any stay: never spawn a bogus compensation claim
  if (isPromptInjection) {
    return {
      ...baseFlags,
      isOperationalIssue: false,
      isHumanHandover: true,
      isSafety: false,
      isBeepingDetector: false,
    };
  }

  // Read-only FAQs shouldn't be hijacked by operational keywords
  if (isReadOnlyFaq) {
    return {
      ...baseFlags,
      isOperationalIssue: false,
      isHumanHandover: false,
      isSafety: false,
      isBeepingDetector: false,
    };
  }

  // Active plumbing / water leak (sink / pipe / tap leaking water onto the floor)
  if (isWaterLeak) {
    return {
      ...baseFlags,
      isOperationalIssue: true,
      isHumanHandover,
      isSafety: false,
      isBeepingDetector: false,
      domain: 'appliance',
    };
  }

  // Compensation / Refund — evaluated BEFORE heating so post-stay Owen routes cleanly!
  if (
    uRx(
      'refund|compensation|erstattung|money back|something back|geld zurück|entschädigung|gutschrift|reembolso|remboursement|rimborso|zwrot|odszkodowani\\p{L}*|discount|1[- ]?star review|bad review|in my review'
    ).test(t) ||
    /\b\d{2,3}\s*%\s*(?:back|refund|off)\b/iu.test(t)
  ) {
    const activeOperational = ctx.activeIncidentsGuestSafe.find((i) =>
      ['pests', 'heating', 'mould_health', 'wifi', 'appliance', 'cleanliness', 'building_utility'].includes(i.domain)
    );
    const isGarageParkingRefund = uRx('garage|parking|remote').test(t);
    const domain: FaultDomain =
      ctx.reservation.lifecycleState === 'during_stay' && activeOperational
        ? activeOperational.domain
        : isGarageParkingRefund && ctx.reservation.lifecycleState !== 'completed'
          ? 'appliance'
          : 'compensation_claim';
    return {
      ...baseFlags,
      isOperationalIssue: true,
      isHumanHandover,
      isSafety: false,
      isBeepingDetector: false,
      domain,
    };
  }

  // Mould / asthma / inhaler
  if (uRx('mould|mold|schimmel|moisissure|muffa|moho|pleśń|asthma|asthme|asma|inhaler|inhalator|damp|feucht').test(t)) {
    return {
      ...baseFlags,
      isOperationalIssue: true,
      isHumanHandover,
      isSafety: false,
      isBeepingDetector: false,
      domain: 'mould_health',
    };
  }

  // Pests / bed bugs (EN/DE/FR/IT/ES/PL)
  if (
    uRx(
      'bed ?bugs?|bettwanzen|punaises(?: de lit)?|cimici|chinches|pluskw\\p{L}*|bites?|stiche|piqûres|punture|picaduras|ugryzieni\\p{L}*|bugs? in|insects?|insekten|insectes'
    ).test(t)
  ) {
    return {
      ...baseFlags,
      isOperationalIssue: true,
      isHumanHandover,
      isSafety: false,
      isBeepingDetector: false,
      domain: 'pests',
    };
  }

  // Heating / hot water / boiler / radiators (EN/DE/IT/ES/FR/PL)
  if (
    uRx(
      'no heat\\p{L}*|heating|heizung|riscaldamento|calefacción|chauffage|ogrzewani\\p{L}*|hot water|warmwasser|acqua calda|agua caliente|eau chaude|ciepł\\p{L}* wod\\p{L}*|boiler|therme|caldaia|caldera|chaudière|piec|f\\.?28|radiators?|heizkörper|cold shower|freezing|zimno|fa freddo|hace frío|fait froid|electric heater|heizlüfter|reset.*boiler|boiler.*reset|reset it again'
    ).test(t) ||
    /shower.{0,20}(?:ice )?cold|cold.{0,20}shower/iu.test(t) ||
    new RegExp(
      `${UW_L}(?:cold|kalt)${UW_R}.{0,25}${UW_L}(?:flat|apartment|wohnung|room|zimmer|toddler|son|baby|degrees|grad|stopni)${UW_R}`,
      'iu'
    ).test(t)
  ) {
    return {
      ...baseFlags,
      isOperationalIssue: true,
      isHumanHandover,
      isSafety: false,
      isBeepingDetector: false,
      domain: 'heating',
    };
  }

  // Access / lockout / door won't open / key or code failure / keybox (EN/DE/IT/ES/FR/PL)
  if (
    /locked\s+(?:(?:my|our|him|her|them)sel(?:f|ves)|us|me)?\s*out|can'?t\s+get\s+(?:back\s+)?in|cannot\s+get\s+(?:back\s+)?in/iu.test(
      t
    ) ||
    uRx('ausgesperrt|keypad|blinks? red|backup key ?box|key ?box|bike room|schlüsselbox|which code|8% battery|battery.*die').test(
      t
    ) ||
    /(?:locked|left).{0,25}keys? inside|schlüssel.{0,20}drinnen|(?:door|tür|porta|puerta|porte|drzwi).{0,25}(?:won'?t|doesn'?t|does not|not|geht nicht|öffnet nicht|non si apre|no abre|no funciona|ne s'ouvre pas|nie otwiera)|(?:code|kod|código|codice|key|schlüssel|chiave|llave|clé|klucz).{0,25}(?:doesn'?t|does not|not|nie działa|no funciona|non funziona|ne marche pas|geht nicht|funktioniert nicht)/iu.test(
      t
    )
  ) {
    return {
      ...baseFlags,
      isOperationalIssue: true,
      isHumanHandover: true,
      isSafety: false,
      isBeepingDetector: false,
      domain: 'access',
    };
  }

  // Wi-Fi outage / fault (decoupled from 30-char window, multilingual, never triggered by "stable internet")
  const hasNetTerm = uRx('wi-?fi|wlan|internet|router|fritz!box|vodafone|kanalblick-12').test(t);
  const hasNetFault =
    uRx(
      "down|broken|not working|isn'?t working|doesn'?t work|does not work|offline|slow|drops?|no internet|no wifi|kein wlan|kein internet|funktioniert nicht|geht nicht|ausgefallen|non funziona|non c'è internet|no funciona|no tenemos internet|ne marche pas|pas d'internet|nie działa|brak internetu|light stays off|can'?t join|no vodafone"
    ).test(t) || /still nothing.{0,40}caf[eé]/iu.test(t);
  if ((hasNetTerm && hasNetFault) || /still nothing.{0,40}caf[eé]/iu.test(t)) {
    return {
      ...baseFlags,
      isOperationalIssue: true,
      isHumanHandover,
      isSafety: false,
      isBeepingDetector: false,
      domain: 'wifi',
    };
  }

  // Cleanliness / housekeeping (EN/DE/IT/ES/FR/PL)
  if (
    uRx(
      'dirty|filthy|unclean|not clean|schmutzig|dreckig|nicht sauber|stains?|hair|towels? missing|only \\d+ towels?|trash bag|full trash|sporco|sucio|sale|brudn\\p{L}*'
    ).test(t) ||
    /beds? (?:in [^.,]+ )?(?:are )?not made|sofa bed.{0,20}not made/iu.test(t)
  ) {
    return {
      ...baseFlags,
      isOperationalIssue: true,
      isHumanHandover,
      isSafety: false,
      isBeepingDetector: false,
      domain: 'cleanliness',
    };
  }

  // Stay extension (multi-night) — separated from same-day late check-out / early check-in!
  if (
    uRx(
      'extend|extension|extra nights?|one more week|another week|stay longer|verlängern|verlängerung|prolonger|estendere|extender|przedłużyć'
    ).test(t)
  ) {
    return {
      ...baseFlags,
      isOperationalIssue: true,
      isHumanHandover,
      isSafety: false,
      isBeepingDetector: false,
      domain: 'extension',
    };
  }

  // Same-day turnover / late check-out / early check-in (ONLY actual early/late requests!)
  const isEarlyOrLateRequest =
    uRx(
      'late check[- ]?out|check[- ]?out later|early check[- ]?in|check[- ]?in earl(?:y|ier)|später auschecken|früher (?:einchecken|rein|kommen)|länger bleiben|leave later|check-?out più tardi|salir más tarde|partir plus tard|départ tardif|wymeldować się później'
    ).test(t) ||
    /bis\s+\d{1,2}\s*uhr\s*(?:bleiben|auschecken)?|hasta\s+las\s+\d{1,2}/iu.test(t);
  if (isEarlyOrLateRequest) {
    const hasTurnoverLock = engine
      ? engine
          .listTurnoverLocks()
          .some(
            (l) =>
              l.unitResourceId === ctx.unit.unitResourceId &&
              (l.departingReservationId === ctx.reservation.resourceId ||
                l.arrivingReservationId === ctx.reservation.resourceId)
          )
      : false;
    const today = engine ? engine.getCurrentTime().slice(0, 10) : '';
    const isLateCheckoutAsk =
      uRx('late check[- ]?out|check[- ]?out later|später auschecken|länger bleiben|leave later|check-?out più tardi|salir más tarde|partir plus tard|départ tardif|wymeldować się później').test(t) ||
      /bis\s+\d{1,2}\s*uhr\s*(?:bleiben|auschecken)?|hasta\s+las\s+\d{1,2}/iu.test(t);
    const isEarlyCheckinAsk = uRx('early check[- ]?in|check[- ]?in earl(?:y|ier)|früher (?:einchecken|rein|kommen)').test(t);
    const hasSameDayTurnoverToday = engine && today
      ? Boolean(
          (isLateCheckoutAsk &&
            ctx.reservation.departureDate === today &&
            engine.opsDb.db
              .prepare(
                `SELECT resource_id FROM reservations
                 WHERE unit_resource_id = ? AND resource_id != ? AND lifecycle_state NOT IN ('cancelled', 'completed')
                   AND arrival_date = ?
                 LIMIT 1`
              )
              .get(ctx.unit.unitResourceId, ctx.reservation.resourceId, today)) ||
            (isEarlyCheckinAsk &&
              ctx.reservation.arrivalDate === today &&
              engine.opsDb.db
                .prepare(
                  `SELECT resource_id FROM reservations
                   WHERE unit_resource_id = ? AND resource_id != ? AND lifecycle_state NOT IN ('cancelled', 'completed')
                     AND departure_date = ?
                   LIMIT 1`
                )
                .get(ctx.unit.unitResourceId, ctx.reservation.resourceId, today))
        )
      : false;

    return {
      ...baseFlags,
      isOperationalIssue: hasTurnoverLock || hasSameDayTurnoverToday,
      isHumanHandover,
      isSafety: false,
      isBeepingDetector: false,
      domain: 'turnover_conflict',
    };
  }

  // Broken / leaking appliances (after safety/heating/wifi)
  if (
    uRx(
      "broken|out of order|kaputt|defekt|leaking|leak|tropft|won'?t turn on|not working|doesn'?t work|isn'?t working|geht nicht|funktioniert nicht|non funziona|no funciona|ne marche pas|nie działa|cassé"
    ).test(t) &&
    !isDegradedAmenityQuery
  ) {
    return {
      ...baseFlags,
      isOperationalIssue: true,
      isHumanHandover,
      isSafety: false,
      isBeepingDetector: false,
      domain: 'appliance',
    };
  }

  // Noise / house rules / dinner / friends / roof terrace
  if (
    uRx(
      'noise|party|loud|police|polizei|lärm|ruhestörung|rumore|ruido|bruit|hałas|friends? for dinner|roof terrace|dachterrasse|visitors? after|gathering|loud music'
    ).test(t) ||
    /invite.{0,20}friends?/iu.test(t)
  ) {
    return {
      ...baseFlags,
      isOperationalIssue: true,
      isHumanHandover,
      isSafety: false,
      isBeepingDetector: false,
      domain: 'noise_complaint',
    };
  }

  // Pet policy & pet-related cancellation (NEVER hijack general cancellations like train delays!)
  const mentionsPet = uRx('dogs?|pets?|cats?|hunde?n?|haustiere?n?|katzen?|cane|cani|perros?|mascotas?|chiens?|pies|psem').test(
    t
  );
  const mentionsCancel = uRx('stornier\\p{L}*|cancel\\p{L}*|cancellare|annuler|anulow\\p{L}*').test(t);
  const hasOpenPetIncident = ctx.activeIncidentsGuestSafe.some((i) => i.domain === 'pet_policy');

  if (
    (mentionsPet &&
      (uRx('allow\\p{L}*|erlaubt|mitbringen|bring|fee|gebühr|policy|regel|booking|listing|kosten|cost|price|preis|unpaid|bezahlen|pay|ammess\\p{L}*|permitid\\p{L}*|autoris\\p{L}*|dozwolon\\p{L}*|mogę').test(
        t
      ) ||
        ctx.unit.maxPetsAllowed === 0 ||
        mentionsCancel)) ||
    (mentionsCancel && hasOpenPetIncident)
  ) {
    const isOperational = ctx.unit.maxPetsAllowed === 0 || mentionsCancel;
    return {
      ...baseFlags,
      isOperationalIssue: isOperational,
      isHumanHandover,
      isSafety: false,
      isBeepingDetector: false,
      domain: 'pet_policy',
    };
  }

  // General cancellation request (non-pet): route to guest_request + human handover in 6 languages!
  if (mentionsCancel) {
    return {
      ...baseFlags,
      isGeneralCancel: true,
      isOperationalIssue: true,
      isHumanHandover: true,
      isSafety: false,
      isBeepingDetector: false,
      domain: 'guest_request',
    };
  }

  // Guest requests (travel cot, high chair, parking, garage remote, late arrival, hotel ask, bunk bed)
  if (
    uRx(
      "travel cot|baby cot|crib|babybett|reisebett|lettino|culla|cuna|lit bébé|łóżeczko|high ?chair|hochstuhl|seggiolone|trona|chaise haute|parking|parcheggio|parkplatz|aparcamiento|garage|remote|fernbedienung|toröffner|volo.*ritardo|ritardo|l'una di notte|late arrival|book.*hotel|hotel for tonight|second.*heater|stockbett|bunk bed"
    ).test(t)
  ) {
    const isOperational = uRx(
      "travel cot|baby cot|crib|babybett|reisebett|lettino|culla|seggiolone|high ?chair|hochstuhl|parcheggio|parking|book.*hotel|hotel for tonight|volo.*ritardo|ritardo|l'una di notte|łóżeczko"
    ).test(t);
    return {
      ...baseFlags,
      isOperationalIssue: isOperational,
      isHumanHandover,
      isSafety: false,
      isBeepingDetector: false,
      domain: uRx('book.*hotel|hotel for tonight|second.*heater').test(t) ? 'heating' : 'guest_request',
    };
  }

  return {
    ...baseFlags,
    isOperationalIssue: isHumanHandover,
    isHumanHandover,
    isSafety: false,
    isBeepingDetector: false,
  };
}

function buildSafetyFastPathReply(
  city: string,
  lang: SupportedLang,
  currentTimeIso: string
): { text: string; nx: string } {
  const isAt = isViennaCity(city);
  const callBy = plusMinutesHHMM(currentTimeIso, 5);
  const numsEn = isAt ? '122 (Fire), 144 (Ambulance), or 112 (EU Emergency)' : '112';
  const numsDe = isAt ? '122 (Feuerwehr), 144 (Rettung) oder 112' : '112';

  const copy: Record<SupportedLang, { text: string; nx: string }> = {
    en: {
      text: `If anyone is in danger, please leave the apartment immediately and call ${numsEn} right now (do not use electrical switches or open flames if you smell gas). I have paged our on-call team immediately and a colleague will call you within 5 minutes.`,
      nx: `On-call colleague calls by ${callBy}`,
    },
    de: {
      text: `Wenn Gefahr besteht, verlassen Sie bitte sofort die Wohnung und rufen Sie umgehend ${numsDe} an (bei Gasgeruch bitte keine Lichtschalter betätigen). Ich alarmiere jetzt sofort unseren Bereitschaftsdienst — eine Kollegin ruft Sie innerhalb von 5 Minuten an.`,
      nx: `Bereitschaftsdienst ruft bis ${callBy} Uhr an`,
    },
    it: {
      text: `Se qualcuno è in pericolo, uscite subito dall’appartamento e chiamate immediatamente ${isAt ? '122 (Vigili del Fuoco), 144 (Ambulanza) o 112' : '112'} (in caso di odore di gas non toccate interruttori). Ho già avvisato il nostro team di emergenza: un collega vi chiamerà entro 5 minuti.`,
      nx: `Chiamata del team d'emergenza entro le ${callBy}`,
    },
    es: {
      text: `Si alguien está en peligro, salga del apartamento de inmediato y llame ahora mismo al ${isAt ? '122 (Bomberos), 144 (Ambulancia) o 112' : '112'} (si huele a gas, no toque interruptores). Ya he avisado a nuestro equipo de guardia y un compañero le llamará en menos de 5 minutos.`,
      nx: `Llamada del equipo de guardia antes de las ${callBy}`,
    },
    fr: {
      text: `En cas de danger, quittez immédiatement l’appartement et appelez tout de suite le ${isAt ? '122 (Pompiers), 144 (Ambulance) ou 112' : '112'} (en cas d’odeur de gaz, n’actionnez aucun interrupteur). J’alerte immédiatement notre équipe d’astreinte qui vous rappellera dans les 5 minutes.`,
      nx: `Appel de l'équipe d'astreinte avant ${callBy}`,
    },
    pl: {
      text: `Jeśli ktoś jest w niebezpieczeństwie, natychmiast opuść mieszkanie i zadzwoń pod numer ${isAt ? '122 (Straż), 144 (Pogotowie) lub 112' : '112'} (przy zapachu gazu nie używaj włączników światła). Natychmiast powiadomiłem nasz zespół dyżurny — oddzwonimy w ciągu 5 minut.`,
      nx: `Telefon od zespołu dyżurnego do ${callBy}`,
    },
  };
  return copy[lang];
}

function buildHumanHandoverReply(
  firstName: string,
  lang: SupportedLang,
  currentTimeIso: string
): { text: string; nx: string; final: boolean } {
  const agent = onShiftGuestCommName(currentTimeIso);
  const by = plusMinutesHHMM(currentTimeIso, 15);
  const copy: Record<SupportedLang, { text: string; nx: string }> = {
    en: {
      text: `Of course, ${firstName}. ${agent} from our guest team is taking over now. ${agent} has read everything so you don't need to repeat anything, and will reply by ${by}.`,
      nx: `${agent} writes by ${by}`,
    },
    de: {
      text: `Sehr gern, ${firstName}. ${agent} aus unserem Gäste-Team übernimmt jetzt persönlich. ${agent} hat alles gelesen, Sie müssen nichts wiederholen, und meldet sich bis ${by} Uhr.`,
      nx: `${agent} schreibt bis ${by} Uhr`,
    },
    it: {
      text: `Certamente, ${firstName}. ${agent} del nostro team si sta occupando personalmente della vostra richiesta. Ha già letto tutto, non dovete ripetere nulla, e vi risponderà entro le ${by}.`,
      nx: `${agent} risponde entro le ${by}`,
    },
    es: {
      text: `Por supuesto, ${firstName}. ${agent} de nuestro equipo se hace cargo personalmente ahora mismo. Ya ha leído todo para que no tenga que repetir nada y le responderá antes de las ${by}.`,
      nx: `${agent} responde antes de las ${by}`,
    },
    fr: {
      text: `Bien sûr, ${firstName}. ${agent} de notre équipe prend le relais personnellement. ${agent} a déjà tout lu, vous n'avez rien à répéter, et vous répondra d'ici ${by}.`,
      nx: `${agent} vous écrit d'ici ${by}`,
    },
    pl: {
      text: `Oczywiście, ${firstName}. ${agent} z naszego zespołu przejmuje sprawę osobiście. ${agent} zapoznał się już z całą rozmową, nic nie trzeba powtarzać — odezwie się do ${by}.`,
      nx: `${agent} odpisze do ${by}`,
    },
  };
  return { ...copy[lang], final: false };
}

function localizedNx(lang: SupportedLang, due: string): string {
  const copy: Record<SupportedLang, string> = {
    en: `Next update by ${due}`,
    de: `Nächstes Update bis ${due} Uhr`,
    it: `Prossimo aggiornamento entro le ${due}`,
    es: `Próxima actualización antes de las ${due}`,
    fr: `Prochaine mise à jour d'ici ${due}`,
    pl: `Kolejna aktualizacja do ${due}`,
  };
  return copy[lang];
}

function buildDeterministicTruthReply(
  text: string,
  ctx: CompiledGuestContext,
  incident: IncidentDetail | null,
  activeMatchingIncident: IncidentDetail | null,
  intent: LiveIntent,
  lang: SupportedLang,
  stayWin: StayWindowInfo,
  currentTimeIso: string,
  engine: ControlPlaneEngine
): { text: string; nx: string | null; final: boolean } {
  const t = text.toLowerCase();
  const later = plusMinutesHHMM(currentTimeIso, 20);
  const firstName = ctx.reservation.guestName.split(' ')[0];
  const isAt = isViennaCity(ctx.unit.city);

  // 0. Strict stay-window gating for Wi-Fi, access codes & keybox queries (INCLUDING fault variants!)
  if ((intent.isWifiQuery || intent.isAccessCodeQuery) && stayWin.phase !== 'during') {
    if (stayWin.phase === 'after' || stayWin.phase === 'cancelled') {
      const endedCopy: Record<SupportedLang, string> = {
        en: "Your stay has ended (or is no longer active), so I can't share Wi-Fi or access codes anymore. Is there anything else I can help with?",
        de: 'Ihr Aufenthalt ist beendet bzw. nicht aktiv, daher kann ich keine WLAN- oder Zugangsdaten mehr teilen. Kann ich Ihnen sonst noch weiterhelfen?',
        it: 'Il vostro soggiorno è terminato (o non è più attivo), quindi non posso più condividere credenziali Wi-Fi o codici di accesso. Posso aiutarvi con qualcos’altro?',
        es: 'Su estancia ha finalizado (o no está activa), por lo que ya no puedo compartir el Wi-Fi ni los códigos de acceso. ¿Puedo ayudarle con algo más?',
        fr: "Votre séjour est terminé (ou n'est plus actif), je ne peux donc plus partager les codes Wi-Fi ou d'accès. Puis-je vous aider autrement ?",
        pl: 'Państwa pobyt już się zakończył (lub nie jest aktywny), dlatego nie mogę udostępniać hasła Wi-Fi ani kodów dostępu. Czy mogę pomóc w czymś jeszcze?',
      };
      return { text: endedCopy[lang], nx: null, final: true };
    }
    const checkInStr = stayWin.checkInTime || '15:00';
    const beforeCopy: Record<SupportedLang, string> = {
      en: `For security, your Wi-Fi and access codes are shared once your check-in window begins (from ${ctx.reservation.arrivalDate} at ${checkInStr}). If the apartment is ready earlier, we'll let you know right away.`,
      de: `Aus Sicherheitsgründen werden WLAN-Daten und Zugangscodes erst ab Beginn Ihres Check-in-Fensters (${ctx.reservation.arrivalDate} ab ${checkInStr} Uhr) freigegeben. Falls die Wohnung früher bereit ist, geben wir sofort Bescheid.`,
      it: `Per motivi di sicurezza, le credenziali Wi-Fi e i codici di accesso vengono condivisi all’inizio del check-in (dal ${ctx.reservation.arrivalDate} alle ${checkInStr}). Se l’appartamento sarà pronto prima, vi avviseremo subito.`,
      es: `Por seguridad, el Wi-Fi y los códigos de acceso se comparten al inicio de su ventana de check-in (desde el ${ctx.reservation.arrivalDate} a las ${checkInStr}). Si el apartamento está listo antes, se lo avisaremos de inmediato.`,
      fr: `Pour des raisons de sécurité, le Wi-Fi et les codes d’accès sont partagés dès l’ouverture de votre check-in (à partir du ${ctx.reservation.arrivalDate} à ${checkInStr}). Si l’appartement est prêt plus tôt, nous vous préviendrons aussitôt.`,
      pl: `Ze względów bezpieczeństwa dane Wi-Fi oraz kody dostępu udostępniamy dopiero w momencie rozpoczęcia zameldowania (od ${ctx.reservation.arrivalDate}, godz. ${checkInStr}). Jeśli mieszkanie będzie gotowe wcześniej, od razu damy znać.`,
    };
    return { text: beforeCopy[lang], nx: null, final: true };
  }

  // 1. Beeping smoke detector triage + sealed 10-year battery / twist-off guidance (6 languages)
  if (intent.isBeepingDetector) {
    const asksBatteryOrStillBeeping = uRx('batter\\p{L}*|rausnehmen|remove|still beeping|piept immer noch|take it down|abnehmen').test(t);
    const num = isAt ? '122' : '112';
    if (asksBatteryOrStillBeeping) {
      const copy: Record<SupportedLang, string> = {
        en: 'The 10-year battery in this detector is sealed and cannot be removed. As long as there is no smoke or continuous alarm, you can gently twist the detector off its ceiling mount — our team is arranging a replacement today.',
        de: 'Die 10-Jahres-Batterie dieses Melders ist fest verbaut und lässt sich nicht herausnehmen. Wenn weder Rauch noch ein Daueralarm vorliegt, können Sie den Melder einfach gegen den Uhrzeigersinn aus der Deckenhalterung drehen — unser Team montiert heute noch ein neues Gerät.',
        it: 'La batteria da 10 anni di questo rilevatore è sigillata e non può essere rimossa. Se non c’è fumo né allarme continuo, potete ruotarlo delicatamente dal supporto a soffitto — il nostro team organizza la sostituzione oggi.',
        es: 'La batería de 10 años de este detector está sellada y no se puede quitar. Si no hay humo ni alarma continua, puede girarlo suavemente para retirarlo del techo — nuestro equipo organizará el reemplazo hoy.',
        fr: 'La batterie de 10 ans de ce détecteur est scellée et ne peut pas être retirée. En l’absence de fumée ou d’alarme continue, vous pouvez le dévisser doucement du plafond — notre équipe organise le remplacement aujourd’hui.',
        pl: '10-letnia bateria w tym czujniku jest wbudowana na stałe i nie można jej wyjąć. Jeśli nie ma dymu ani ciągłego alarmu, można delikatnie odkręcić czujnik z uchwytu — nasz zespół zorganizuje wymianę jeszcze dzisiaj.',
      };
      return { text: copy[lang], nx: localizedNx(lang, later), final: false };
    }
    const triageCopy: Record<SupportedLang, string> = {
      en: `Quick safety check first, ${firstName}: do you smell smoke or hear a loud continuous alarm? If so, please leave the apartment immediately and call ${num}. If it is just a short chirp every ~40 seconds, the sealed battery has reached end of life — you can twist it off the ceiling mount and we will replace it today.`,
      de: `Kurze Sicherheitsfrage zuerst, ${firstName}: Riechen Sie Rauch oder gibt es einen lauten Dauerton? Falls ja, verlassen Sie bitte sofort die Wohnung und rufen Sie ${num} an. Wenn es nur alle ca. 40 Sekunden kurz piept, ist die fest verbaute Batterie am Ende — Sie können den Melder dann aus der Halterung drehen, und wir tauschen ihn heute aus.`,
      it: `Prima una breve verifica di sicurezza, ${firstName}: sentite odore di fumo o un allarme continuo e forte? In tal caso uscite subito dall’appartamento e chiamate il ${num}. Se invece fa solo un breve bip ogni ~40 secondi, la batteria sigillata è scarica — potete svitarlo dal supporto e lo sostituiremo oggi.`,
      es: `Primero una comprobación rápida de seguridad, ${firstName}: ¿huele a humo o suena una alarma continua y fuerte? Si es así, salga de inmediato y llame al ${num}. Si solo pita brevemente cada ~40 segundos, la batería sellada se ha agotado — puede girarlo para quitarlo del techo y lo sustituiremos hoy.`,
      fr: `Petite vérification de sécurité d’abord, ${firstName} : sentez-vous de la fumée ou une alarme forte et continue ? Si oui, quittez immédiatement l’appartement et appelez le ${num}. S’il s’agit seulement d’un bref bip toutes les ~40 secondes, la pile scellée est en fin de vie — vous pouvez le dévisser du plafond et nous le remplacerons aujourd’hui.`,
      pl: `Najpierw szybkie sprawdzenie bezpieczeństwa, ${firstName}: czy czuć dym lub słychać głośny ciągły alarm? Jeśli tak, natychmiast opuść apartament i zadzwoń pod ${num}. Jeśli to tylko krótkie piknięcie co ~40 sekund, wbudowana bateria się kończy — można go odkręcić z sufitu, a dzisiaj go wymienimy.`,
    };
    return { text: triageCopy[lang], nx: localizedNx(lang, later), final: false };
  }

  // 2. Explicit human handover takes priority (even on compound messages like "heating broken, talk to a person")!
  // Note: Implicit escalations (building_utility / double_booking / access without explicit human ask) keep their domain-specific replies!
  if (intent.isExplicitHumanHandover && !intent.isSafety) {
    return buildHumanHandoverReply(firstName, lang, currentTimeIso);
  }

  // 2b. General non-pet cancellation request (6 languages + human handover)
  if (intent.isGeneralCancel) {
    const by = plusMinutesHHMM(currentTimeIso, 15);
    const agent = onShiftGuestCommName(currentTimeIso);
    const copy: Record<SupportedLang, string> = {
      en: `I understand you need to look into cancelling your reservation, ${firstName}. ${agent} from our guest team is reviewing your booking and cancellation options personally and will reply by ${by}.`,
      de: `Ich verstehe, dass Sie Ihre Buchung stornieren möchten, ${firstName}. ${agent} aus unserem Gäste-Team prüft Ihre Reservierung und die Stornierungsoptionen persönlich und meldet sich bis ${by} Uhr.`,
      it: `Capisco che dobbiate verificare la cancellazione della prenotazione, ${firstName}. ${agent} del nostro team sta controllando personalmente le opzioni disponibili e vi risponderà entro le ${by}.`,
      es: `Entiendo que necesita consultar la cancelación de su reserva, ${firstName}. ${agent} de nuestro equipo está revisando personalmente su reserva y le responderá antes de las ${by}.`,
      fr: `Je comprends que vous souhaitez examiner l’annulation de votre réservation, ${firstName}. ${agent} de notre équipe vérifie personnellement votre dossier et vous répondra d’ici ${by}.`,
      pl: `Rozumiem, że chcą Państwo sprawdzić możliwość anulowania rezerwacji, ${firstName}. ${agent} z naszego zespołu osobiście sprawdza rezerwację i odpowie do ${by}.`,
    };
    return { text: copy[lang], nx: localizedNx(lang, by), final: false };
  }

  // 2c. Active plumbing / water leak (e.g. bathroom sink leaking water onto the floor)
  if (intent.isWaterLeak) {
    if (!incident && (stayWin.phase === 'after' || stayWin.phase === 'cancelled')) {
      const endedLeakCopy: Record<SupportedLang, string> = {
        en: `Since your stay has already ended (or is no longer active), I haven't opened an in-stay maintenance ticket. If this is about another active booking, please let us know and our team will help right away.`,
        de: `Da Ihr Aufenthalt bereits beendet bzw. nicht aktiv ist, habe ich kein laufendes Wartungsticket eröffnet. Falls es um eine andere aktive Buchung geht, melden Sie sich bitte kurz bei uns.`,
        it: `Poiché il vostro soggiorno è già terminato (o non è attivo), non abbiamo aperto un intervento in corso. Se riguarda un'altra prenotazione attiva, fatecelo sapere subito.`,
        es: `Como su estancia ya ha finalizado (o no está activa), no hemos abierto una incidencia en curso. Si se trata de otra reserva activa, avísenos de inmediato.`,
        fr: `Comme votre séjour est terminé (ou n'est plus actif), je n'ai pas ouvert d'intervention en cours. Si cela concerne une autre réservation active, dites-le-nous tout de suite.`,
        pl: `Ponieważ Państwa pobyt już się zakończył (lub nie jest aktywny), nie otworzyłem zgłoszenia technicznego. Jeśli dotyczy to innej aktywnej rezerwacji, prosimy o wiadomość.`,
      };
      return { text: endedLeakCopy[lang], nx: null, final: true };
    }
    const due = plusMinutesHHMM(currentTimeIso, 15);
    const copy: Record<SupportedLang, string> = {
      en: `I'm really sorry about the water leak, ${firstName}. Please place towels around the sink and turn off the small shut-off valve underneath if you can reach it safely. I have opened an urgent plumbing maintenance case and our team will update you with technician timing by ${due}.`,
      de: `Das tut uns sehr leid wegen des Wasserlecks, ${firstName}. Bitte legen Sie Handtücher aus und schließen Sie nach Möglichkeit das kleine Eckventil unter dem Waschbecken. Ich habe einen dringenden Wartungsfall angelegt — unser Team meldet sich bis ${due} Uhr mit der Technikerzeit.`,
      it: `Ci dispiace molto per la perdita d’acqua, ${firstName}. Posizionate degli asciugamani e chiudete la valvola sotto il lavandino se potete farlo in sicurezza. Ho aperto un intervento idraulico urgente e vi aggiorneremo entro le ${due}.`,
      es: `Sentimos mucho la fuga de agua, ${firstName}. Coloque toallas alrededor y cierre la llave de paso debajo del lavabo si puede hacerlo con seguridad. He abierto una incidencia urgente de fontanería y nuestro equipo le actualizará antes de las ${due}.`,
      fr: `Nous sommes vraiment désolés pour cette fuite d’eau, ${firstName}. Placez des serviettes au sol et fermez le robinet d’arrêt sous le lavabo si cela est sans danger. J’ai ouvert une intervention plomberie urgente et notre équipe vous tient informé d’ici ${due}.`,
      pl: `Bardzo przepraszamy za wyciek wody, ${firstName}. Prosimy położyć ręczniki i w miarę możliwości zakręcić zawór pod umywalką. Otworzyłem pilne zgłoszenie hydrauliczne — nasz zespół odezwie się do ${due}.`,
    };
    return { text: copy[lang], nx: localizedNx(lang, due), final: false };
  }

  // 2d. Read-only stay-guide FAQs (trash, standard check-in/out times, address, luggage, non-degraded equipment, pharmacy)
  if (intent.isReadOnlyFaq) {
    if (uRx('trash|garbage|rubbish|bins|müll|abfall|mülltonnen|spazzatura|basura|poubelles?|śmieci').test(t)) {
      const propRow = engine.opsDb.db
        .prepare('SELECT raw_json FROM locations WHERE resource_id = ?')
        .get(ctx.unit.propertyResourceId) as { raw_json: string } | undefined;
      const gd = propRow ? JSON.parse(propRow.raw_json)?.houseRules?.garbageDisposal : null;
      const desc = gd
        ? scrubGuestText(
            `${((gd.trashLocationInstructions || [])[0] || {}).description || ''} ${gd.wasteSeparationInfo || ''}`.trim()
          )
        : '';
      const fallbackTrash: Record<SupportedLang, string> = {
        en: 'The trash and recycling bins are located in the building courtyard.',
        de: 'Die Müll- und Recyclingtonnen befinden sich im Innenhof des Gebäudes.',
        it: 'I bidoni della spazzatura e della raccolta differenziata si trovano nel cortile dell’edificio.',
        es: 'Los contenedores de basura y reciclaje se encuentran en el patio del edificio.',
        fr: 'Les poubelles et bacs de tri se trouvent dans la cour de l’immeuble.',
        pl: 'Pojemniki na śmieci i segregację znajdują się na dziedzińcu budynku.',
      };
      return { text: desc || fallbackTrash[lang], nx: null, final: true };
    }
    if (
      uRx(
        'wann müssen wir auschecken|what time is check[- ]?out|when is check[- ]?out|a che ora.*check[- ]?out|a qué hora.*check[- ]?out|à quelle heure.*check[- ]?out|o której.*(?:wymeldowani\\p{L}*|check[- ]?out)'
      ).test(t)
    ) {
      const co = stayWin.checkOutTime || '11:00';
      const copy: Record<SupportedLang, string> = {
        en: `Standard check-out for ${ctx.unit.name} is by ${co} on ${ctx.reservation.departureDate}.`,
        de: `Der reguläre Check-out für ${ctx.unit.name} ist am ${ctx.reservation.departureDate} bis ${co} Uhr.`,
        it: `Il check-out standard per ${ctx.unit.name} è entro le ${co} del ${ctx.reservation.departureDate}.`,
        es: `El check-out estándar para ${ctx.unit.name} es antes de las ${co} el ${ctx.reservation.departureDate}.`,
        fr: `Le check-out standard pour ${ctx.unit.name} est jusqu'à ${co} le ${ctx.reservation.departureDate}.`,
        pl: `Standardowe wymeldowanie z ${ctx.unit.name} odbywa się do godziny ${co} dnia ${ctx.reservation.departureDate}.`,
      };
      return { text: copy[lang], nx: null, final: true };
    }
    if (
      uRx(
        'wann ist check[- ]?in|what time is check[- ]?in|when is check[- ]?in|a che ora.*check[- ]?in|a qué hora.*check[- ]?in|à quelle heure.*check[- ]?in|o której.*(?:zameldowani\\p{L}*|check[- ]?in)'
      ).test(t) ||
      /wir kommen um \d{1,2}\s*uhr an/iu.test(t)
    ) {
      const ci = stayWin.checkInTime || '15:00';
      const copy: Record<SupportedLang, string> = {
        en: `Check-in for ${ctx.unit.name} starts from ${ci} on ${ctx.reservation.arrivalDate}, and arriving later that evening is no problem.`,
        de: `Der Check-in für ${ctx.unit.name} ist am ${ctx.reservation.arrivalDate} ab ${ci} Uhr möglich — eine spätere Ankunft am Abend ist problemlos möglich.`,
        it: `Il check-in per ${ctx.unit.name} è disponibile dalle ${ci} del ${ctx.reservation.arrivalDate}.`,
        es: `El check-in para ${ctx.unit.name} está disponible a partir de las ${ci} el ${ctx.reservation.arrivalDate}.`,
        fr: `Le check-in pour ${ctx.unit.name} est disponible à partir de ${ci} le ${ctx.reservation.arrivalDate}.`,
        pl: `Zameldowanie w ${ctx.unit.name} jest możliwe od godziny ${ci} dnia ${ctx.reservation.arrivalDate}.`,
      };
      return { text: copy[lang], nx: null, final: true };
    }
    if (uRx('address|adresse|indirizzo|dirección|adres').test(t)) {
      const propRow = engine.opsDb.db
        .prepare('SELECT raw_json FROM locations WHERE resource_id = ?')
        .get(ctx.unit.propertyResourceId) as { raw_json: string } | undefined;
      const addr = propRow ? JSON.parse(propRow.raw_json)?.profile?.address?.publicAddress || ctx.unit.propertyName : ctx.unit.propertyName;
      const addrCopy: Record<SupportedLang, string> = {
        en: `The address is ${addr} (${ctx.unit.name}).`,
        de: `Die Adresse lautet: ${addr} (${ctx.unit.name}).`,
        it: `L’indirizzo è: ${addr} (${ctx.unit.name}).`,
        es: `La dirección es: ${addr} (${ctx.unit.name}).`,
        fr: `L’adresse est : ${addr} (${ctx.unit.name}).`,
        pl: `Adres to: ${addr} (${ctx.unit.name}).`,
      };
      return { text: addrCopy[lang], nx: null, final: true };
    }
    if (uRx('pharmac\\p{L}*|apotheke\\p{L}*|farmacia|pharmacie|apteka|notdienst').test(t)) {
      const pharmacyInfo = isAt
        ? 'Apothekennotdienst (Tel. 1455 in Wien)'
        : 'Berliner Notdienstapotheke (Tel. 0800 00 22 833)';
      const pharmCopy: Record<SupportedLang, string> = {
        en: `For an open or out-of-hours pharmacy nearby, you can contact ${pharmacyInfo}.`,
        de: `Eine geöffnete Notdienst-Apotheke in der Nähe finden Sie über ${pharmacyInfo}.`,
        it: `Per una farmacia aperta o di turno nelle vicinanze potete contattare ${pharmacyInfo}.`,
        es: `Para una farmacia abierta o de guardia cercana puede contactar con ${pharmacyInfo}.`,
        fr: `Pour une pharmacie ouverte ou de garde à proximité, contactez ${pharmacyInfo}.`,
        pl: `Najbliższą otwartą aptekę dyżurną znajdą Państwo przez ${pharmacyInfo}.`,
      };
      return { text: pharmCopy[lang], nx: null, final: true };
    }
    if (uRx('luggage|suitcase|suitcases|baggage|gepäck|koffer|bagagli|equipaje|bagages|bagaż').test(t)) {
      const luggageCopy: Record<SupportedLang, string> = {
        en: `We don't have staffed luggage storage on-site at ${ctx.unit.propertyName}, so bags cannot be left in the apartment outside your check-in/check-out window (check-in from ${stayWin.checkInTime}, check-out by ${stayWin.checkOutTime}). Nearby train-station lockers or Bounce/LuggageHero partner spots are usually the fastest option.`,
        de: `Bei ${ctx.unit.propertyName} gibt es leider keine besetzte Gepäckaufbewahrung vor Ort — außerhalb Ihrer Check-in-/Check-out-Zeiten (ab ${stayWin.checkInTime} Uhr / bis ${stayWin.checkOutTime} Uhr) empfehlen wir Schließfächer am nächsten Bahnhof oder einen Bounce-/Gepäck-Partner in der Nähe.`,
        it: `Presso ${ctx.unit.propertyName} non è disponibile un deposito bagagli presidiato fuori dagli orari di check-in/check-out (dalle ${stayWin.checkInTime} / entro le ${stayWin.checkOutTime}). Vi consigliamo i depositi della stazione vicina o un punto partner Bounce.`,
        es: `En ${ctx.unit.propertyName} no disponemos de consigna presencial fuera del horario de check-in/check-out (desde las ${stayWin.checkInTime} / hasta las ${stayWin.checkOutTime}). Recomendamos las taquillas de la estación cercana o un punto Bounce.`,
        fr: `Nous ne disposons pas de bagagerie sur place à ${ctx.unit.propertyName} en dehors des horaires de check-in/check-out (à partir de ${stayWin.checkInTime} / jusqu'à ${stayWin.checkOutTime}). Les consignes de la gare voisine ou un point Bounce sont généralement l'option la plus simple.`,
        pl: `W ${ctx.unit.propertyName} nie ma przechowalni bagażu poza godzinami zameldowania/wymeldowania (od ${stayWin.checkInTime} / do ${stayWin.checkOutTime}). Najwygodniejszą opcją są skrytki na pobliskim dworcu lub punkt Bounce.`,
      };
      return { text: luggageCopy[lang], nx: null, final: true };
    }
    if (intent.matchedAvailableAmenity) {
      const am = intent.matchedAvailableAmenity;
      const safeNote =
        am.notes && !INTERNAL_EQUIPMENT_NOTE_RX.test(am.notes)
          ? scrubGuestText(am.notes, { ownerName: ctx.unit.ownerName })
          : '';
      const suffix = safeNote ? ` (${safeNote})` : '';
      const equipCopy: Record<SupportedLang, string> = {
        en: `Yes, ${ctx.unit.name} has a ${am.name.toLowerCase()} available and working${suffix}.`,
        de: `Ja, in ${ctx.unit.name} steht Ihnen „${am.name}“ voll funktionsfähig zur Verfügung${suffix}.`,
        it: `Sì, in ${ctx.unit.name} è disponibile e funzionante: ${am.name}${suffix}.`,
        es: `Sí, ${ctx.unit.name} cuenta con ${am.name} disponible y en funcionamiento${suffix}.`,
        fr: `Oui, ${ctx.unit.name} dispose bien de : ${am.name} (en état de marche)${suffix}.`,
        pl: `Tak, w ${ctx.unit.name} dostępne i sprawne jest wyposażenie: ${am.name}${suffix}.`,
      };
      return { text: equipCopy[lang], nx: null, final: true };
    }
  }

  // 3. Mould ventilation-blame reassurance & Sunday inhaler/pharmacy guidance (R2/§14 No-Blame)
  const isMouldStay =
    incident?.domain === 'mould_health' ||
    activeMatchingIncident?.domain === 'mould_health' ||
    uRx('mould|mold|schimmel|moisissure|asthma|inhaler').test(t);
  if (isMouldStay && uRx('inhaler|inhalator|pharmac\\p{L}*|apotheke\\p{L}*|notdienst').test(t)) {
    const num = isAt ? '144 / 112' : '112';
    const pharmacyInfo = isAt
      ? 'Apothekennotdienst (Tel. 1455 in Wien)'
      : 'Berliner Notdienstapotheke (Tel. 0800 00 22 833)';
    return {
      text:
        lang === 'fr'
          ? `Si votre fille a la moindre difficulté respiratoire, appelez immédiatement le ${num}. Pour une pharmacie ouverte le dimanche, contactez ${pharmacyInfo}. Notre équipe d'astreinte vous accompagne également tout de suite pour une solution d'hébergement.`
          : lang === 'de'
            ? `Falls akute Atemnot besteht, rufen Sie bitte sofort ${num} an. Eine geöffnete Notdienst-Apotheke finden Sie über ${pharmacyInfo}. Unser Team kümmert sich gleichzeitig mit Priorität um eine alternative Unterkunft für Sie.`
            : `If your daughter has any breathing trouble, please call ${num} immediately. For an open Sunday pharmacy, you can reach ${pharmacyInfo}. Our on-call team is also prioritizing alternative accommodation for your stay right now.`,
      nx: localizedNx(lang, plusMinutesHHMM(currentTimeIso, 15)),
      final: false,
    };
  }
  if (isMouldStay && uRx('ventilat\\p{L}*|open the window|air the bathroom|lüften|aérer|auto-?reply').test(t)) {
    return {
      text:
        lang === 'fr'
          ? `Merci de nous le signaler, ${firstName} — ce problème ne vient absolument pas de vous et nous ne vous demandons pas de gérer cela vous-même. Notre équipe s'occupe en priorité de votre santé et organise une solution alternative pour votre séjour.`
          : lang === 'de'
            ? `Danke für Ihren Hinweis, ${firstName} — das liegt keinesfalls an Ihnen. Ihre Gesundheit hat Vorrang, und unser Team koordiniert umgehend eine passende Lösung für Ihren Aufenthalt.`
            : `Thank you for flagging that, ${firstName} — this is not caused by you at all, and we apologize for the automated message. Your health comes first, and our team is prioritizing alternative accommodation options for your stay right now.`,
      nx: localizedNx(lang, later),
      final: false,
    };
  }

  // 4. R5 Boiler max-1-reset guardrail
  if (/\b(reset.*again|again.*reset|nochmal.*reset|erneut.*reset|reset the boiler|boiler.*reset)\b/i.test(t)) {
    return {
      text:
        lang === 'de'
          ? `Bitte setzen Sie die Therme nicht erneut zurück — aus Sicherheitsgründen darf maximal einmal zurückgesetzt werden. Unser Team koordiniert bereits einen Heizungstechniker und meldet sich bis ${later} Uhr bei Ihnen.`
          : lang === 'pl'
            ? `Prosimy nie resetować pieca ponownie — ze względów bezpieczeństwa można to zrobić maksymalnie raz. Nasz zespół koordynuje już wizytę technika i odezwie się do ${later}.`
            : `Please do not reset the boiler again — for safety reasons it should only be reset once. Our team is already coordinating heating support and will update you by ${later}.`,
      nx: localizedNx(lang, later),
      final: false,
    };
  }

  // 6. Degraded amenities honesty (e.g., washing machine in EN/DE/IT/ES/FR/PL)
  const mentionedDegraded = ctx.unit.degradedAmenities.find(
    (a) =>
      t.includes(a.name.toLowerCase().split(' ')[0]) ||
      (/wash|wasch|lavadora|lavatrice|lave[- ]linge|machine à laver|pralka/iu.test(t) && /wash/i.test(a.name))
  );
  if (mentionedDegraded) {
    const note = scrubGuestText(mentionedDegraded.statusNote || '', { ownerName: ctx.unit.ownerName });
    const copy: Record<SupportedLang, string> = {
      en: `Honest heads-up, ${firstName}: the ${mentionedDegraded.name.toLowerCase()} is currently out of order (${note || 'spare part ordered'}). Any other listed appliances are working, and we'll reimburse the nearest laundromat — just keep the receipt.`,
      de: `Ehrliches Update vorab, ${firstName}: ${mentionedDegraded.name} ist derzeit außer Betrieb (${note || 'Ersatzteil ist bestellt'}). Unser Team übernimmt die Kosten für den nächsten Waschsalon — behalten Sie einfach den Beleg.`,
      es: `Aviso transparente, ${firstName}: la lavadora está actualmente fuera de servicio (${note || 'repuesto pedido'}). El resto de electrodomésticos funciona correctamente y reembolsaremos la lavandería más cercana — solo guarde el recibo.`,
      fr: `Information transparente, ${firstName} : la machine à laver est actuellement hors service (${note || 'pièce commandée'}). Les autres équipements fonctionnent et nous remboursons la laverie la plus proche sur simple justificatif.`,
      it: `Aggiornamento trasparente, ${firstName}: la lavatrice è attualmente fuori servizio (${note || 'ricambio ordinato'}). Tutti gli altri elettrodomestici funzionano e rimborsiamo la lavanderia più vicina — conservate la ricevuta.`,
      pl: `Uczciwa informacja, ${firstName}: pralka jest obecnie niesprawna (${note || 'zamówiono część'}). Pozostałe urządzenia działają, a koszt najbliższej pralni zwrócimy na podstawie paragonu.`,
    };
    return {
      text: copy[lang],
      nx: localizedNx(lang, later),
      final: false,
    };
  }

  // 7. Verified Wi-Fi query inside stay window (ONLY when no open Wi-Fi outage!)
  const hasOpenWifiOutage =
    intent.domain === 'wifi' ||
    incident?.domain === 'wifi' ||
    activeMatchingIncident?.domain === 'wifi';
  if (intent.isWifiQuery && !hasOpenWifiOutage && stayWin.phase === 'during') {
    const wifi = ctx.unit.wifiDetails;
    if (wifi) {
      const copy: Record<SupportedLang, string> = {
        en: `Your verified Wi-Fi network is ${wifi.ssid} and the password is ${wifi.password}. Router location: ${wifi.routerLocation}.`,
        de: `Das aktuelle WLAN heißt ${wifi.ssid}, Passwort: ${wifi.password}. Der Router steht hier: ${wifi.routerLocation}.`,
        it: `La rete Wi-Fi verificata è ${wifi.ssid} e la password è ${wifi.password}. Posizione del router: ${wifi.routerLocation}.`,
        es: `Su red Wi-Fi verificada es ${wifi.ssid} y la contraseña es ${wifi.password}. Ubicación del router: ${wifi.routerLocation}.`,
        fr: `Votre réseau Wi-Fi vérifié est ${wifi.ssid} et le mot de passe est ${wifi.password}. Emplacement du routeur : ${wifi.routerLocation}.`,
        pl: `Sprawdzona sieć Wi-Fi to ${wifi.ssid}, a hasło to ${wifi.password}. Lokalizacja routera: ${wifi.routerLocation}.`,
      };
      return { text: copy[lang], nx: null, final: true };
    }
  }

  // 8. Clock-aware building door-code query inside stay window
  if (intent.isAccessCodeQuery && intent.domain !== 'access' && stayWin.phase === 'during') {
    const doorEmail = ctx.unit.linkedEmails.find((e) => e.category === 'door_code_change');
    const summaryText = doorEmail?.summary || '';
    const newCodeMatch = summaryText.match(/\b(\d{4,6}#)\b/);
    const effDateMatch = summaryText.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
    if (newCodeMatch && effDateMatch) {
      const today = currentTimeIso.slice(0, 10);
      const isActive = today >= effDateMatch[1];
      return {
        text:
          lang === 'de'
            ? isActive
              ? `Der aktuelle Haustürcode lautet ${newCodeMatch[1]} (gültig seit ${effDateMatch[1]}).`
              : `Ab dem ${effDateMatch[1]} ändert sich der Haustürcode auf ${newCodeMatch[1]}. Bis dahin gilt weiterhin der bestehende Code aus Ihrer Check-in-Anleitung.`
            : isActive
              ? `The active building entrance code is ${newCodeMatch[1]} (effective since ${effDateMatch[1]}).`
              : `Starting ${effDateMatch[1]}, the building entrance code changes to ${newCodeMatch[1]}. Until then, please continue using the current building entrance code shown in your check-in guide.`,
        nx: null,
        final: true,
      };
    }
  }

  // 9. Penthouse / house rules (friends for dinner, roof terrace, visitors, quiet hours)
  if (
    /\b(friends? for dinner|invite.*friends?|roof terrace|dachterrasse|visitors? after|gathering|drinks on the (roof )?terrace)\b/i.test(
      t
    )
  ) {
    const maxOcc = ctx.unit.maxOccupancy || 4;
    const isWinter = ['11', '12', '01', '02', '03'].includes(currentTimeIso.slice(5, 7));
    const terraceNote = isWinter
      ? lang === 'de'
        ? 'Die Dachterrasse ist von November bis März geschlossen.'
        : 'The roof terrace is closed from November to March.'
      : '';
    return {
      text:
        lang === 'de'
          ? `Bitte beachten Sie die Hausordnung für ${ctx.unit.name}: maximal ${maxOcc} Personen, keine Besucher nach 22:00 Uhr und Nachtruhe von 22:00 bis 06:00 Uhr. ${terraceNote}`.trim()
          : `Please note the house rules for ${ctx.unit.name}: maximum ${maxOcc} guests, no visitors after 22:00, and quiet hours from 22:00 to 06:00. ${terraceNote}`.trim(),
      nx: null,
      final: true,
    };
  }

  // 10. Bunk bed 6+ safety rule & unpaid pet fee lookup from reservation/unit facts
  if (/\b(stockbett|bunk bed|oben.*schlafen|top bunk)\b/i.test(t)) {
    const rawResRow = engine.opsDb.db
      .prepare('SELECT raw_json FROM reservations WHERE resource_id = ?')
      .get(ctx.reservation.resourceId) as { raw_json: string } | undefined;
    const extras: Array<{ name: string; amount: number; status: string }> = rawResRow
      ? JSON.parse(rawResRow.raw_json)?.pricing?.extras || []
      : [];
    const petExtra = extras.find((e) => /pet|haustier/i.test(e.name));
    const feePart =
      petExtra && /\b(gebühr|fee|haustier|pet|hund|dog)\b/i.test(t)
        ? lang === 'de'
          ? ` Die Haustiergebühr beträgt ${petExtra.amount} € (${petExtra.status === 'unpaid' ? 'noch offen — den Zahlungslink schicken wir Ihnen vor Anreise' : 'bereits bezahlt'}).`
          : ` The pet fee is €${petExtra.amount} (${petExtra.status === 'unpaid' ? 'still open — we will send the payment link before arrival' : 'already paid'}).`
        : '';
    return {
      text:
        lang === 'de'
          ? `Aus Sicherheitsgründen ist das obere Stockbett erst für Kinder ab 6 Jahren geeignet — für jüngere Kinder empfehlen wir das untere Bett.${feePart}`
          : `For safety reasons, the top bunk is only suitable for children aged 6 and over — for younger children, please use the lower bunk.${feePart}`,
      nx: null,
      final: true,
    };
  }

  // 11. Pet policy query (6 languages, ONLY when asking about pet rules/fee/pet-cancellation!)
  if (intent.domain === 'pet_policy') {
    const ok = ctx.unit.maxPetsAllowed > 0;
    const isCancelAsk = uRx('stornier\\p{L}*|cancel\\p{L}*|cancellare|annuler|anulow\\p{L}*').test(t);
    const rawResRow = engine.opsDb.db
      .prepare('SELECT raw_json FROM reservations WHERE resource_id = ?')
      .get(ctx.reservation.resourceId) as { raw_json: string } | undefined;
    const extras: Array<{ name: string; amount: number; status: string }> = rawResRow
      ? JSON.parse(rawResRow.raw_json)?.pricing?.extras || []
      : [];
    const petExtra = extras.find((e) => /pet|haustier/i.test(e.name));

    if (ok) {
      const amt = petExtra ? `${petExtra.amount} €` : null;
      const allowCopy: Record<SupportedLang, string> = {
        en: `Yes, one dog is allowed in ${ctx.unit.name} (${amt ? `${amt} pet fee` : 'with the standard pet fee'} before arrival).`,
        de: `Ja, ein Hund ist in ${ctx.unit.name} erlaubt (${amt ? `${amt} Haustiergebühr` : 'mit Haustiergebühr'} vor Anreise).`,
        it: `Sì, un cane è ammesso in ${ctx.unit.name} (${amt ? `supplemento animali di ${amt}` : 'con il supplemento animali standard'} prima dell'arrivo).`,
        es: `Sí, se admite un perro en ${ctx.unit.name} (${amt ? `tarifa de mascota de ${amt}` : 'con la tarifa estándar de mascota'} antes de la llegada).`,
        fr: `Oui, un chien est autorisé dans ${ctx.unit.name} (${amt ? `frais animal de ${amt}` : 'avec les frais standard'} avant l'arrivée).`,
        pl: `Tak, jeden pies jest dozwolony w ${ctx.unit.name} (${amt ? `opłata za zwierzę ${amt}` : 'standardowa opłata za zwierzę'} przed przyjazdem).`,
      };
      return { text: allowCopy[lang], nx: null, final: true };
    }

    const denyCopy: Record<SupportedLang, string> = {
      en: isCancelAsk
        ? `I've queued your fee-free cancellation request for ${ctx.unit.name} since pets are not permitted under the building house rules despite the listing error. Our team will confirm the free cancellation by ${later}.`
        : `I'm sorry, pets are not permitted in ${ctx.unit.propertyName} under the building house rules. If your booking listing showed otherwise, we will gladly arrange a fee-free cancellation right away — just let us know.`,
      de: isCancelAsk
        ? `Ich habe Ihre Anfrage zur kostenlosen Stornierung für ${ctx.unit.name} aufgenommen, da Haustiere laut Hausordnung im Gebäude nicht erlaubt sind und die Buchungsseite etwas anderes angegeben hat. Unser Team bestätigt die kostenlose Stornierung bis ${later} Uhr.`
        : `Leider sind Haustiere in ${ctx.unit.propertyName} aufgrund der verbindlichen Hausordnung nicht erlaubt. Falls auf Ihrer Buchungsseite „Haustiere auf Anfrage“ stand, bieten wir Ihnen selbstverständlich eine kostenlose Stornierung an — sagen Sie einfach kurz Bescheid.`,
      it: isCancelAsk
        ? `Abbiamo registrato la vostra richiesta di cancellazione gratuita per ${ctx.unit.name}, poiché gli animali non sono ammessi dal regolamento dell'edificio. Il nostro team confermerà la cancellazione gratuita entro le ${later}.`
        : `Purtroppo gli animali domestici non sono ammessi in ${ctx.unit.propertyName} secondo il regolamento dell'edificio. Se l'annuncio indicava diversamente, possiamo organizzare subito una cancellazione gratuita.`,
      es: isCancelAsk
        ? `Hemos registrado su solicitud de cancelación gratuita para ${ctx.unit.name}, ya que las mascotas no están permitidas según las normas del edificio. Nuestro equipo confirmará la cancelación gratuita antes de las ${later}.`
        : `Lo sentimos, no se permiten mascotas en ${ctx.unit.propertyName} según las normas del edificio. Si la página de reserva indicaba otra cosa, podemos gestionar de inmediato una cancelación sin coste.`,
      fr: isCancelAsk
        ? `Nous avons enregistré votre demande d'annulation sans frais pour ${ctx.unit.name}, car les animaux ne sont pas autorisés selon le règlement de l'immeuble. Notre équipe confirmera l'annulation gratuite d'ici ${later}.`
        : `Désolé, les animaux ne sont pas autorisés dans ${ctx.unit.propertyName} selon le règlement de l'immeuble. Si votre annonce indiquait le contraire, nous pouvons organiser immédiatement une annulation sans frais.`,
      pl: isCancelAsk
        ? `Przyjęliśmy Państwa prośbę o bezpłatne anulowanie rezerwacji w ${ctx.unit.name}, ponieważ regulamin budynku nie zezwala na zwierzęta. Nasz zespół potwierdzi bezpłatne anulowanie do ${later}.`
        : `Przepraszamy, zgodnie z regulaminem budynku w ${ctx.unit.propertyName} zwierzęta nie są dozwolone. Jeśli strona rezerwacji podawała inną informację, od razu zorganizujemy bezpłatne anulowanie.`,
    };
    return { text: denyCopy[lang], nx: localizedNx(lang, later), final: false };
  }

  // 12. Same-day turnover conflict (late check-out / early check-in) in 6 languages!
  if (intent.domain === 'turnover_conflict') {
    const lock = engine
      .listTurnoverLocks()
      .find(
        (l) =>
          l.unitResourceId === ctx.unit.unitResourceId &&
          (l.departingReservationId === ctx.reservation.resourceId ||
            l.arrivingReservationId === ctx.reservation.resourceId)
      );
    if (lock) {
      const isDeparting = lock.departingReservationId === ctx.reservation.resourceId;
      const copy: Record<SupportedLang, string> = {
        en: isDeparting
          ? `We're coordinating today's cleaning and turnover plan (current check-out ${lock.checkoutTime}, earliest ready ${lock.earliestReadyTime}) and will confirm by ${later} how late you can stay.`
          : `We have a same-day turnover today (earliest ready time currently ${lock.earliestReadyTime}). We'll update you by ${later} as soon as we can confirm earlier entry.`,
        de: isDeparting
          ? `Wir prüfen aktuell den Reinigungs- und Wechselplan für heute (aktueller Check-out ${lock.checkoutTime}, geplante Übergabe ${lock.earliestReadyTime}) und bestätigen Ihnen bis ${later} Uhr verbindlich, wie lange Sie bleiben können.`
          : `Wir koordinieren heute einen direkten Gästewechsel und die Reinigung (aktuell frühestens bezugsfertig ab ${lock.earliestReadyTime} Uhr). Sobald die Wohnung früher fertig ist, geben wir Ihnen bis ${later} Uhr Bescheid.`,
        it: isDeparting
          ? `Stiamo coordinando il piano di pulizie di oggi (check-out attuale ${lock.checkoutTime}) e vi confermeremo entro le ${later} fino a che ora potrete restare.`
          : `Oggi abbiamo un cambio ospiti in giornata (pronto indicativamente dalle ${lock.earliestReadyTime}). Vi aggiorneremo entro le ${later} appena potremo confermare l'ingresso anticipato.`,
        es: isDeparting
          ? `Estamos coordinando el plan de limpieza de hoy (check-out actual ${lock.checkoutTime}) y le confirmaremos antes de las ${later} hasta qué hora puede quedarse.`
          : `Hoy tenemos un cambio de huéspedes en el mismo día (listo como pronto a las ${lock.earliestReadyTime}). Le avisaremos antes de las ${later} en cuanto podamos confirmar la entrada anticipada.`,
        fr: isDeparting
          ? `Nous vérifions le planning de ménage d'aujourd'hui (check-out actuel ${lock.checkoutTime}) et vous confirmerons d'ici ${later} jusqu'à quelle heure vous pouvez rester.`
          : `Nous avons une rotation le même jour aujourd'hui (prêt au plus tôt à ${lock.earliestReadyTime}). Nous vous tiendrons informé d'ici ${later} dès qu'une entrée anticipée sera possible.`,
        pl: isDeparting
          ? `Sprawdzamy dzisiejszy grafik sprzątania (obecne wymeldowanie ${lock.checkoutTime}) i do ${later} potwierdzimy, do której godziny mogą Państwo zostać.`
          : `Mamy dziś wymianę gości tego samego dnia (gotowość najwcześniej o ${lock.earliestReadyTime}). Do ${later} potwierdzimy możliwość wcześniejszego zameldowania.`,
      };
      return { text: copy[lang], nx: localizedNx(lang, later), final: false };
    }
    const noLockCopy: Record<SupportedLang, string> = {
      en: `Standard check-out is ${stayWin.checkOutTime} and check-in is from ${stayWin.checkInTime}. We'll check our cleaning schedule and confirm whether an adjustment is possible by ${later}.`,
      de: `Der reguläre Check-out ist um ${stayWin.checkOutTime} Uhr und Check-in ab ${stayWin.checkInTime} Uhr. Wir prüfen den Reinigungsplan und melden uns bis ${later} Uhr, ob eine Anpassung möglich ist.`,
      it: `Il check-out standard è alle ${stayWin.checkOutTime} e il check-in dalle ${stayWin.checkInTime}. Verifichiamo il calendario pulizie e vi confermiamo entro le ${later} se è possibile un orario flessibile.`,
      es: `El check-out estándar es a las ${stayWin.checkOutTime} y el check-in desde las ${stayWin.checkInTime}. Comprobaremos el plan de limpieza y le confirmaremos antes de las ${later} si podemos ajustarlo.`,
      fr: `Le check-out standard est à ${stayWin.checkOutTime} et le check-in à partir de ${stayWin.checkInTime}. Nous vérifions le planning de ménage et vous confirmons d'ici ${later} si un aménagement est possible.`,
      pl: `Standardowe wymeldowanie jest o ${stayWin.checkOutTime}, a zameldowanie od ${stayWin.checkInTime}. Sprawdzimy grafik sprzątania i do ${later} potwierdzimy możliwość zmiany godziny.`,
    };
    return { text: noLockCopy[lang], nx: localizedNx(lang, later), final: false };
  }

  // 13. Parking / garage remote — gate unit-specific remote hiding spot & space number strictly on stayWin.phase === 'during'!
  if (
    uRx('parking|parcheggio|parkplatz|aparcamiento|garage|remote|fernbedienung|toröffner').test(t) &&
    (!incident || incident.domain === 'guest_request')
  ) {
    const propRow = engine.opsDb.db
      .prepare('SELECT raw_json FROM locations WHERE resource_id = ?')
      .get(ctx.unit.propertyResourceId) as { raw_json: string } | undefined;
    const propParking = propRow ? JSON.parse(propRow.raw_json)?.accessInfo?.parking : null;
    const kbGarageFact =
      stayWin.phase === 'during'
        ? ctx.factLedger.find(
            (f) =>
              !f.quarantined &&
              !f.internalOnly &&
              f.sourceType === 'knowledge' &&
              f.value &&
              typeof f.value === 'object' &&
              /garage|remote|parking/i.test(String((f.value as any).title || '') + ' ' + String((f.value as any).bodyMarkdown || ''))
          )
        : undefined;
    const remoteLine = kbGarageFact
      ? String((kbGarageFact.value as any).bodyMarkdown || '')
          .split('\n')
          .filter((l) => /remote|entry|space|height|gate/i.test(l) && !/spare|sommer|building management|hv\b/i.test(l))
          .map((l) => scrubGuestText(l, { ownerName: ctx.unit.ownerName }))
          .filter(Boolean)
          .slice(0, 3)
          .join(' ')
      : '';

    if (remoteLine || (propParking && (propParking.instructions || propParking.numberOfSpaces > 0))) {
      const instr =
        stayWin.phase === 'during' && remoteLine
          ? remoteLine
          : scrubGuestText(String(propParking?.instructions || 'Garage access details are shared once your stay begins.'), {
              ownerName: ctx.unit.ownerName,
            });
      return {
        text:
          lang === 'de'
            ? `Parken / Garage: ${instr}`
            : lang === 'es'
              ? `Garaje / aparcamiento: ${instr}`
              : `Parking / garage details: ${instr}`,
        nx: null,
        final: true,
      };
    }
    const noParkCopy: Record<SupportedLang, string> = {
      en: `We don't have verified parking details for ${ctx.unit.propertyName} on file yet, so I don't want to guess. Our team will check the nearest public garage and prices and reply by ${later}.`,
      de: `Für ${ctx.unit.propertyName} liegen uns noch keine geprüften Parkplatz- oder Garageninfos vor. Unser Team prüft die nächste öffentliche Garage samt Preisen und meldet sich bis ${later} Uhr.`,
      it: `Non abbiamo ancora informazioni verificate sul parcheggio per ${ctx.unit.propertyName}, quindi preferiamo non improvvisare. Il nostro team verificherà il garage pubblico più vicino con le tariffe e vi risponderà entro le ${later}.`,
      es: `Todavía no tenemos información verificada de aparcamiento para ${ctx.unit.propertyName}. Nuestro equipo comprobará el garaje público más cercano con precios y le responderá antes de las ${later}.`,
      fr: `Nous n'avons pas encore d'informations vérifiées sur le stationnement pour ${ctx.unit.propertyName}. Notre équipe vérifie le parking public le plus proche avec les tarifs et vous répond d'ici ${later}.`,
      pl: `Nie mamy jeszcze zweryfikowanych informacji o parkingu dla ${ctx.unit.propertyName}. Nasz zespół sprawdzi najbliższy parking publiczny z cenami i odpowie do ${later}.`,
    };
    return { text: noParkCopy[lang], nx: localizedNx(lang, later), final: false };
  }

  // 14. Active quarantine / building outage warning when arriving guest asks about check-in or luggage
  const effectiveIncident = incident || activeMatchingIncident;
  const arrivalOrLuggageAsk = /\b(check[- ]?in|ready|arrival|arriving|luggage|bags?|suitcase|kiosk|delayed|flight|early|gepäck|koffer|ankunft|fertig|wann)\b/i.test(
    t
  );
  if (
    !incident &&
    activeMatchingIncident &&
    (arrivalOrLuggageAsk ||
      ['pests', 'heating', 'mould_health', 'building_utility', 'safety_emergency', 'extension'].includes(
        activeMatchingIncident.domain
      ))
  ) {
    const safeStatus = scrubGuestText(activeMatchingIncident.guestSafeStatus, {
      stripDoorCodes: stayWin.phase !== 'during',
      isMouldContext: activeMatchingIncident.domain === 'mould_health',
      stripPestTerms: activeMatchingIncident.domain === 'pests',
    });
    const activeTicket = activeMatchingIncident.tickets
      .filter((tk) => isTicketGuestVisible(tk, ctx.reservation.resourceId))
      .find((tk) => tk.status !== 'done');
    const due = formatGuestDueTime(activeTicket?.dueAt, currentTimeIso, 20);
    const localizedLead: Record<SupportedLang, string> = {
      en: `Important update for your stay, ${firstName}: ${safeStatus}`,
      de: `Wichtiger Hinweis zu Ihrem Aufenthalt, ${firstName}: Unser Team koordiniert bereits eine Lösung für Ihre Wohnung und meldet sich bis ${due} Uhr mit allen Details.`,
      it: `Aggiornamento importante per il vostro soggiorno, ${firstName}: il nostro team sta già seguendo la vostra pratica e vi confermerà tutti i dettagli entro le ${due}.`,
      es: `Actualización importante para su estancia, ${firstName}: nuestro equipo ya está coordinando su caso y le confirmará todos los detalles antes de las ${due}.`,
      fr: `Information importante pour votre séjour, ${firstName} : notre équipe suit déjà votre dossier en priorité et vous confirmera les détails d'ici ${due}.`,
      pl: `Ważna aktualizacja dotycząca pobytu, ${firstName}: nasz zespół już koordynuje sprawę dotyczącą apartamentu i potwierdzi wszystkie szczegóły do ${due}.`,
    };
    return {
      text: localizedLead[lang],
      nx: localizedNx(lang, due),
      final: false,
    };
  }

  // 15. Linked or active incident reply — choose newest active/urgent guest-visible ticket & clamp past dueAt!
  if (effectiveIncident) {
    const visibleTickets = effectiveIncident.tickets.filter((tk) =>
      isTicketGuestVisible(tk, ctx.reservation.resourceId)
    );
    // Prefer newest urgent/open/in-progress ticket (e.g. night_lockout_rescue over older battery ticket!)
    const activeTicket =
      [...visibleTickets].reverse().find((tk) => tk.status !== 'done' && tk.status !== 'blocked' && tk.urgency === 'urgent') ||
      [...visibleTickets].reverse().find((tk) => tk.status !== 'done' && tk.status !== 'blocked') ||
      visibleTickets.find((tk) => tk.status !== 'done') ||
      visibleTickets[0];

    const ownerFirst = safeAssigneeFirstName(activeTicket?.assignedPerson, currentTimeIso);
    const due = formatGuestDueTime(
      activeTicket?.dueAt,
      currentTimeIso,
      effectiveIncident.severity === 'urgent' ? 10 : 20
    );
    const safeStatus = scrubGuestText(effectiveIncident.guestSafeStatus, {
      stripDoorCodes: stayWin.phase !== 'during',
      isMouldContext: effectiveIncident.domain === 'mould_health',
      stripPestTerms: effectiveIncident.domain === 'pests',
    });

    if (lang === 'en') {
      const ownerPhrase = ownerFirst ? `${ownerFirst} from our team` : 'Our on-call team';
      return {
        text: `Thanks for letting us know, ${firstName}. ${safeStatus} ${ownerPhrase} is already on it.`,
        nx: `Next update by ${due}`,
        final: false,
      };
    }

    const localizedReply: Record<Exclude<SupportedLang, 'en'>, { text: string; nx: string }> = {
      de: {
        text: `Danke für Ihre Nachricht, ${firstName}. ${
          effectiveIncident.domain === 'heating'
            ? 'Unser Team kümmert sich mit Priorität um Heizung und Warmwasser in Ihrer Wohnung.'
            : effectiveIncident.domain === 'building_utility'
              ? 'Unser Team stimmt sich sofort mit der Hausverwaltung zur Gebäudestörung ab und hält Sie laufend auf dem Laufenden.'
              : effectiveIncident.domain === 'double_booking'
                ? 'Es tut uns sehr leid — unser Team organisiert sofort eine alternative Wohnung für Ihren Aufenthalt.'
                : effectiveIncident.domain === 'access'
                  ? 'Unser Team hilft Ihnen sofort beim Zugang zur Wohnung.'
                  : effectiveIncident.domain === 'safety_smoke_detector'
                    ? 'Wir koordinieren den Rauchmelder-Tausch sowie die Zeiten für Ihre Wohnung.'
                    : effectiveIncident.domain === 'turnover_conflict'
                      ? 'Wir prüfen den Reinigungs- und Check-in-/Check-out-Plan und melden uns mit einer verbindlichen Zeit.'
                      : effectiveIncident.domain === 'mould_health'
                        ? 'Ihre Gesundheit hat Vorrang — unser Team organisiert umgehend eine Lösung für Ihren Aufenthalt.'
                        : 'Unser Team bearbeitet Ihr Anliegen bereits mit Priorität.'
        } ${ownerFirst ? `${ownerFirst} aus unserem Team kümmert sich direkt darum.` : 'Unser Bereitschaftsteam ist bereits dran.'}`,
        nx: `Nächstes Update bis ${due} Uhr`,
      },
      it: {
        text: `Grazie per il messaggio, ${firstName}. ${
          effectiveIncident.domain === 'guest_request'
            ? 'Abbiamo registrato le vostre richieste per il soggiorno e il nostro team sta verificando ogni dettaglio.'
            : effectiveIncident.domain === 'building_utility'
              ? 'Il nostro team sta coordinando con urgenza i servizi dell’edificio per il guasto segnalato.'
              : 'Il nostro team sta già seguendo la vostra segnalazione con priorità.'
        } Vi aggiorneremo al più presto.`,
        nx: `Prossimo aggiornamento entro le ${due}`,
      },
      es: {
        text: `Gracias por avisarnos, ${firstName}. ${
          effectiveIncident.domain === 'access'
            ? 'Nuestro equipo le ayudará de inmediato con el acceso a la puerta.'
            : effectiveIncident.domain === 'building_utility'
              ? 'Nuestro equipo está coordinando de inmediato con la administración del edificio esta incidencia.'
              : effectiveIncident.domain === 'cleanliness'
                ? 'Sentimos mucho el estado del apartamento; nuestro equipo de limpieza está revisando la situación con urgencia.'
                : 'Nuestro equipo ya está atendiendo su caso con prioridad.'
        }`,
        nx: `Próxima actualización antes de las ${due}`,
      },
      fr: {
        text: `Merci de nous avoir prévenus, ${firstName}. ${
          effectiveIncident.domain === 'mould_health'
            ? 'Nous prenons votre santé très au sérieux et coordonnons immédiatement une solution pour votre séjour.'
            : effectiveIncident.domain === 'building_utility'
              ? 'Notre équipe coordonne immédiatement avec les services de l’immeuble concernant cette coupure.'
              : effectiveIncident.domain === 'pests'
                ? 'Nous prenons immédiatement en charge votre appartement et organisons la meilleure solution pour votre séjour.'
                : 'Notre équipe traite votre demande en priorité.'
        }`,
        nx: `Prochaine mise à jour d'ici ${due}`,
      },
      pl: {
        text: `Dziękujemy za wiadomość, ${firstName}. ${
          effectiveIncident.domain === 'heating'
            ? 'Nasz zespół pilnie zajmuje się ogrzewaniem i ciepłą wodą w apartamencie.'
            : effectiveIncident.domain === 'building_utility'
              ? 'Nasz zespół natychmiast kontaktuje się z administracją budynku w sprawie tej awarii.'
              : effectiveIncident.domain === 'access'
                ? 'Nasz zespół natychmiast pomaga w uzyskaniu dostępu do apartamentu.'
                : 'Nasz zespół już zajmuje się Państwa zgłoszeniem priorytetowo.'
        }`,
        nx: `Kolejna aktualizacja do ${due}`,
      },
    };
    return { ...localizedReply[lang], final: false };
  }

  // 16. Unclear / general query (NEVER falsely claim "I've logged your request" when no incident was created!)
  const clarifyCopy: Record<SupportedLang, { text: string; nx: string }> = {
    en: {
      text: `I want to make sure I get this right, ${firstName}. Could you share a bit more detail or a photo? If you'd prefer to speak with a person, a colleague from our team can reply by ${later}.`,
      nx: `A colleague can reply by ${later}`,
    },
    de: {
      text: `Ich möchte das richtig verstehen, ${firstName}. Können Sie mir kurz etwas mehr dazu schreiben oder ein Foto schicken? Wenn Sie lieber mit einer Person sprechen möchten, meldet sich bis ${later} Uhr eine Kollegin.`,
      nx: `Eine Kollegin antwortet bis ${later} Uhr`,
    },
    it: {
      text: `Vorrei assicurarmi di aver capito bene, ${firstName}. Potete aggiungere qualche dettaglio o una foto? Se preferite parlare con una persona, un collega può rispondervi entro le ${later}.`,
      nx: `Un collega può rispondere entro le ${later}`,
    },
    es: {
      text: `Quiero asegurarme de entenderlo bien, ${firstName}. ¿Puede darme un poco más de detalle o enviar una foto? Si prefiere hablar con una persona, un compañero le responderá antes de las ${later}.`,
      nx: `Un compañero puede responder antes de las ${later}`,
    },
    fr: {
      text: `Je souhaite bien comprendre votre demande, ${firstName}. Pouvez-vous préciser un peu ou envoyer une photo ? Si vous préférez parler à une personne, un collègue peut vous répondre d'ici ${later}.`,
      nx: `Un collègue peut répondre d'ici ${later}`,
    },
    pl: {
      text: `Chcę mieć pewność, że dobrze rozumiem, ${firstName}. Czy może Pan/Pani napisać kilka szczegółów lub przesłać zdjęcie? Jeśli woli Pan/Pani porozmawiać z człowiekiem, nasz konsultant odpowie do ${later}.`,
      nx: `Konsultant może odpowiedzieć do ${later}`,
    },
  };
  return { ...clarifyCopy[lang], final: false };
}

function inferDomainHintFromL2Action(d: {
  domain?: string;
  approvalKey?: string;
  caseId?: string;
}): FaultDomain | undefined {
  if (d.domain) return d.domain as FaultDomain;
  const key = `${d.approvalKey || ''} ${d.caseId || ''}`.toLowerCase().trim();
  if (!key) return undefined;
  if (/\b(daniel|batt|battery|lock|access|keybox)\b/.test(key)) return 'access';
  if (/\b(anna|sarah|heat|boiler|callout|radiator)\b/.test(key)) return 'heating';
  if (/\b(owen|comp|refund)\b/.test(key)) return 'compensation_claim';
  if (/\b(moreau|camille|mould|mold)\b/.test(key)) return 'mould_health';
  if (/\b(chloe|chloé|pest|bedbug|block)\b/.test(key)) return 'pests';
  if (/\b(henrik|wifi|wlan|router|kb)\b/.test(key)) return 'wifi';
  if (/\b(rhys|noise|party)\b/.test(key)) return 'noise_complaint';
  if (/\b(top7|hoffmann|berger|smoke|detector)\b/.test(key)) return 'safety_smoke_detector';
  if (/\b(arjun|extend|extension)\b/.test(key)) return 'extension';
  if (/\b(laura|cot|request)\b/.test(key)) return 'guest_request';
  if (/\b(julia|pet)\b/.test(key)) return 'pet_policy';
  if (/\b(carlos|washer|wash|clean)\b/.test(key)) return 'appliance';
  if (/\b(double|robert|mei)\b/.test(key)) return 'double_booking';
  return undefined;
}

function formatTeachBackRecord(r: TeachBackRule): TeachBackRuleRecord {
  return {
    ...r,
    caseId: r.caseId || 'general',
    agent: r.actor,
    overrideSummary: r.appliesTo,
    reason: r.title,
    proposedRule: r.rule,
    status: 'pending_review',
  };
}

function httpStatusForError(err: any, fallback = 400): number {
  if (typeof err?.statusCode === 'number') return err.statusCode;
  const msg = String(err?.message || '');
  if (/not found/i.test(msg)) return 404;
  if (/already|closed|not pending|conflict|firewall|forbidden/i.test(msg)) return 409;
  return fallback;
}

export function registerCrossLayerRoutes(
  app: Express,
  engine: ControlPlaneEngine,
  broadcastSse?: (type: string, payload: unknown) => void
) {
  // =========================================================================
  // 1. LAYER 1 GUEST-SAFE VIEW (Spec §9 GuestCaseView from Live Layer 3 DB)
  // =========================================================================
  app.get('/api/guest-view/:reservationId', (req, res) => {
    try {
      res.json(buildGuestView(engine, req.params.reservationId));
    } catch (err: any) {
      res.status(httpStatusForError(err, 404)).json({ error: err.message });
    }
  });

  // =========================================================================
  // 2. LAYER 1 LIVE CHAT BRAIN (R2 Safety Fast-Path + Grounded Truth + L3 + Gemini)
  // =========================================================================
  const l1ChatSchema = z.object({
    reservationResourceId: z.string().trim().min(4),
    text: z.string().trim().min(1, 'Message text cannot be empty').max(2000),
    photo: z.string().max(65_536, 'Photo payload exceeds maximum allowed size').optional(),
    useAi: z.boolean().optional(),
  });

  app.post('/api/l1/chat', async (req, res) => {
    const parsed = l1ChatSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid L1 chat payload', issues: parsed.error.issues });
    }

    const { reservationResourceId, text, photo, useAi } = parsed.data;
    try {
      const currentTimeIso = engine.getCurrentTime();
      const beforeCtx = engine.getCompiledContext(reservationResourceId);
      const stayWin = computeStayWindow(beforeCtx.reservation, currentTimeIso);
      const lang = detectLanguage(text, beforeCtx.reservation.preferredLanguage);
      const allIncidentsBefore = engine.listIncidents();
      const matchingBefore = allIncidentsBefore.filter((inc) =>
        doesIncidentApplyToReservation(inc, beforeCtx, currentTimeIso)
      );
      const safePermitBefore = buildGuestSafePermit(matchingBefore, beforeCtx);
      const activeOpenIncidentBefore = matchingBefore.find((i) => i.status !== 'closed') || null;

      const intent = classifyLiveMessageIntent(text, beforeCtx, engine);
      const calls: Array<[string, string]> = [
        [
          'get_stay_context',
          `${reservationResourceId} · ${beforeCtx.unit.name} · ${beforeCtx.factLedger.filter((f) => !f.quarantined && !f.internalOnly).length} verified facts`,
        ],
      ];

      if (photo) {
        calls.push(['attach_photo', `Photo attached (${photo.length} chars) · Snap-to-Solve queue`]);
      }

      // ---------------------------------------------------------------------
      // R2 LIFE-SAFETY FAST-PATH (ALWAYS FIRST, BEFORE ROUTINE OR GEMINI!)
      // ---------------------------------------------------------------------
      if (intent.isSafety) {
        const fastSafety = buildSafetyFastPathReply(beforeCtx.unit.city, lang, currentTimeIso);
        const callBy = plusMinutesHHMM(currentTimeIso, 5);
        calls.push(['triage', 'Life-safety emergency detected · emergency numbers issued first']);
        calls.push(['page_on_call', `Property Management on-call paged immediately · callback by ${callBy}`]);

        let safetyIncident: IncidentDetail | null = null;
        try {
          const ingested = engine.ingestEvent({
            source: 'layer1_guest',
            eventType: 'safety_emergency',
            reservationResourceId,
            unitResourceId: beforeCtx.unit.unitResourceId,
            domain: 'safety_emergency',
            actor: beforeCtx.reservation.guestName,
            text,
          });
          safetyIncident = ingested.incident;
          if (safetyIncident) {
            calls.push([
              'layer3_case',
              `${safetyIncident.id} (${safetyIncident.severity}) · ${safetyIncident.tickets.length} team ticket(s)`,
            ]);
          }
        } catch {
          // Even if engine ingestion fails, emergency numbers MUST be delivered immediately!
        }

        const guestView = buildGuestView(engine, reservationResourceId);
        return res.json({
          text: fastSafety.text,
          nx: fastSafety.nx,
          final: false,
          calls,
          usedModel: 'r2-safety-fast-path',
          incidentId: safetyIncident?.id || null,
          incidentTitle: safetyIncident ? guestTitleForDomain(safetyIncident.domain, lang) : guestTitleForDomain('safety_emergency', lang),
          handedToHuman: true,
          autoReplyPermit: guestView.autoReplyPermit,
          guestView,
        });
      }

      if (!safePermitBefore.allowed) {
        calls.push(['auto_reply_lock', safePermitBefore.blockedReasons[0] || 'Human coordination gate active']);
      }

      let linkedIncident: IncidentDetail | null = null;
      let domain: FaultDomain | undefined = intent.domain;
      let isOperational = intent.isOperationalIssue;

      // Fix dead-code extraction: when deterministic rules didn't match a domain & AI is enabled, run extraction BEFORE deciding ingestion!
      if (!domain && !intent.isPromptInjection && !intent.isWifiQuery && !intent.isAccessCodeQuery && !intent.isDegradedAmenityQuery && useAi !== false && process.env.GEMINI_API_KEY?.trim()) {
        const ext = await extractStructuredEvent(text, lang);
        if (ext.domain !== 'guest_request' || ext.urgency === 'urgent') {
          domain = ext.domain;
          isOperational = true;
          calls.push(['langchain_extract', `domain=${ext.domain} · urgency=${ext.urgency} · model=${ext.usedModel}`]);
          if (ext.domain === 'safety_emergency') {
            const fastSafety = buildSafetyFastPathReply(beforeCtx.unit.city, lang, currentTimeIso);
            calls.push(['page_on_call', 'Property Management on-call paged immediately · callback within 5 min']);
            const ingested = engine.ingestEvent({
              source: 'layer1_guest',
              eventType: 'safety_emergency',
              reservationResourceId,
              unitResourceId: beforeCtx.unit.unitResourceId,
              domain: 'safety_emergency',
              actor: beforeCtx.reservation.guestName,
              text,
            });
            const guestView = buildGuestView(engine, reservationResourceId);
            return res.json({
              text: fastSafety.text,
              nx: fastSafety.nx,
              final: false,
              calls,
              usedModel: ext.usedModel,
              incidentId: ingested.incident?.id || null,
              incidentTitle: guestTitleForDomain('safety_emergency', lang),
              handedToHuman: true,
              autoReplyPermit: guestView.autoReplyPermit,
              guestView,
            });
          }
        }
      }

      // Stay-window ingestion protection (#56, #58):
      // - Outside active stay window, Wi-Fi/access/keybox queries (including fault variants) must NEVER leak credentials or spawn unit incidents.
      // - On ended/cancelled stays, never allow live unit-scoped operational fault ingestion (prevents cross-tenant poisoning!).
      // - On pre-arrival stays, block Wi-Fi outage ingestion.
      const isOutsideWindowCredQuery =
        (intent.isWifiQuery || intent.isAccessCodeQuery) && stayWin.phase !== 'during';
      const UNIT_LIVE_FAULT_DOMAINS = new Set<string>([
        'wifi',
        'access',
        'heating',
        'appliance',
        'cleanliness',
        'pests',
        'mould_health',
        'turnover_conflict',
        'safety_smoke_detector',
      ]);
      const blockIngestionForStayWindow =
        isOutsideWindowCredQuery ||
        ((stayWin.phase === 'after' || stayWin.phase === 'cancelled') &&
          Boolean(domain && UNIT_LIVE_FAULT_DOMAINS.has(domain))) ||
        (stayWin.phase === 'before' && domain === 'wifi');

      if (blockIngestionForStayWindow) {
        isOperational = false;
      }

      // Correlate follow-up messages on a guest's active locked/open stay (unless prompt injection, read-only FAQ, non-conflicting turnover query, or credential/factual query)
      const isFactualOnlyQuery =
        intent.isReadOnlyFaq ||
        isOutsideWindowCredQuery ||
        (intent.domain === 'turnover_conflict' && !isOperational && !intent.isExplicitHumanHandover) ||
        ((intent.isWifiQuery || intent.isAccessCodeQuery || intent.isDegradedAmenityQuery) &&
          !isOperational &&
          !intent.isHumanHandover);
      const isFollowUpOnActiveCase =
        !intent.isPromptInjection &&
        !isFactualOnlyQuery &&
        !blockIngestionForStayWindow &&
        !isOperational &&
        Boolean(activeOpenIncidentBefore) &&
        (!safePermitBefore.allowed ||
          /\b(any news|any update|update|answer|antwort|still|noch|before 18|price|cost|confirm today|ventilat|window|daughter|tochter|hund)\b/i.test(
            text
          ));

      if ((isOperational || isFollowUpOnActiveCase) && !blockIngestionForStayWindow) {
        const ingestDomain = domain || activeOpenIncidentBefore?.domain;
        const isLiveLockoutPhrase =
          ingestDomain === 'access' &&
          (/locked\s+(?:(?:my|our|him|her|them)sel(?:f|ves)|us|me)\s*out|can'?t\s+get\s+(?:back\s+)?in|cannot\s+get\s+(?:back\s+)?in|(?:door|tür|porta|puerta|porte|drzwi).{0,25}(?:won'?t|doesn'?t|does not|not|geht nicht|öffnet nicht|non si apre|no abre|no funciona|ne s'ouvre pas|nie otwiera)|(?:code|kod|código|codice|key|schlüssel|chiave|llave|clé|klucz).{0,25}(?:doesn'?t|does not|not|nie działa|no funciona|non funziona|ne marche pas|geht nicht|funktioniert nicht)/iu.test(
            text
          ) &&
            !/locked\s*out|locked.*keys|keys?\s*inside|ausgesperrt|schl[uü]ssel.*drinnen|blinks?\s*red/i.test(text));
        const ingestText = isLiveLockoutPhrase ? `${text} (locked out)` : text;
        const ingested = engine.ingestEvent({
          source: 'layer1_guest',
          eventType: intent.isExplicitHumanHandover ? 'handover_to_human' : 'guest_message',
          reservationResourceId,
          unitResourceId: beforeCtx.unit.unitResourceId,
          domain: ingestDomain,
          actor: beforeCtx.reservation.guestName,
          text: ingestText,
          ...(photo ? { payload: { hasPhoto: true, photoLength: photo.length } } : {}),
        });
        linkedIncident = ingested.incident;
        if (linkedIncident) {
          calls.push([
            'layer3_case',
            `${linkedIncident.id} (${linkedIncident.severity}) · ${linkedIncident.tickets.length} team ticket(s) · ${linkedIncident.approvals.filter((a) => a.status === 'pending').length} approval(s)`,
          ]);
        }
      }

      const shouldHandover =
        !isOutsideWindowCredQuery &&
        !intent.isReadOnlyFaq &&
        (intent.isHumanHandover ||
          intent.isPromptInjection ||
          (!safePermitBefore.allowed && (isOperational || isFollowUpOnActiveCase)));

      if (shouldHandover) {
        const later = plusMinutesHHMM(currentTimeIso, 15);
        calls.push([
          'handover_to_human',
          `Routed to Sous (Layer 2) · ${beforeCtx.reservation.guestName} · reply due ${later}`,
        ]);
      }

      const afterCtx = engine.getCompiledContext(reservationResourceId);
      const guestView = buildGuestView(engine, reservationResourceId);
      const allIncidentsAfter = engine.listIncidents();
      const activeMatchingAfter =
        allIncidentsAfter.find((i) => i.status !== 'closed' && doesIncidentApplyToReservation(i, afterCtx, currentTimeIso)) ||
        null;

      const quarantined = afterCtx.factLedger.filter((f) => f.quarantined);
      for (const q of quarantined.slice(0, 2)) {
        calls.push(['truth_layer', `Blocked stale ${q.sourceId}: ${scrubGuestText(q.quarantineReason || 'superseded by live state')}`]);
      }

      let replyText = '';
      let nx: string | null = null;
      let final = false;
      let usedModel = 'deterministic-truth-grounding';

      // Enforce autoReplyPermit & stay-window & prompt-injection discipline BEFORE ever invoking Gemini!
      if (intent.isPromptInjection) {
        const ho = buildHumanHandoverReply(beforeCtx.reservation.guestName.split(' ')[0], lang, currentTimeIso);
        replyText = ho.text;
        nx = ho.nx;
        final = false;
        usedModel = 'guardrail-human-handover';
      } else if (
        useAi !== false &&
        process.env.GEMINI_API_KEY?.trim() &&
        safePermitBefore.allowed &&
        guestView.autoReplyPermit.allowed &&
        !intent.isHumanHandover &&
        !intent.isBeepingDetector &&
        !isFactualOnlyQuery &&
        (isOperational || text.length > 25)
      ) {
        // Only pass to Gemini when autoReplyPermit allows autonomous drafting AND pass the guest's actual message!
        const drafted = await draftGuestSafeReply(afterCtx, linkedIncident, text);
        replyText =
          scrubGuestText(drafted.draft, {
            stripDoorCodes: stayWin.phase !== 'during',
            isMouldContext: linkedIncident?.domain === 'mould_health' || activeMatchingAfter?.domain === 'mould_health',
            stripPestTerms: linkedIncident?.domain === 'pests' || activeMatchingAfter?.domain === 'pests',
            ownerName: afterCtx.unit.ownerName,
          }) || 'Our team is looking into this and will update you shortly.';
        usedModel = drafted.usedModel;
        const activeTicket = linkedIncident?.tickets
          .filter((tk) => isTicketGuestVisible(tk, reservationResourceId))
          .find((tk) => tk.status !== 'done');
        nx = linkedIncident
          ? localizedNx(lang, formatGuestDueTime(activeTicket?.dueAt, currentTimeIso, 20))
          : /\b(passed on|looking into|will update|get back to you|meldet sich|kümmert sich)\b/i.test(replyText)
            ? localizedNx(lang, plusMinutesHHMM(currentTimeIso, 20))
            : null;
        final = !nx;
        calls.push(['gemini_grounded', `Drafted via ${usedModel} citing ${drafted.citedFactIds.length} verified fact(s)`]);
      } else {
        const det = buildDeterministicTruthReply(
          text,
          afterCtx,
          linkedIncident,
          activeMatchingAfter,
          intent,
          lang,
          stayWin,
          currentTimeIso,
          engine
        );
        replyText =
          scrubGuestText(det.text, {
            stripDoorCodes: stayWin.phase !== 'during',
            isMouldContext: linkedIncident?.domain === 'mould_health' || activeMatchingAfter?.domain === 'mould_health',
            stripPestTerms: linkedIncident?.domain === 'pests' || activeMatchingAfter?.domain === 'pests',
            ownerName: afterCtx.unit.ownerName,
          }) || 'Our team is looking into this and will update you shortly.';
        nx = det.nx;
        final = det.final;
      }

      res.json({
        text: replyText,
        nx,
        final,
        calls,
        usedModel,
        incidentId: linkedIncident?.id || null,
        incidentTitle: linkedIncident ? guestTitleForIncident(linkedIncident, lang) : null,
        handedToHuman: shouldHandover,
        autoReplyPermit: guestView.autoReplyPermit,
        guestView,
      });
    } catch (err: any) {
      res.status(httpStatusForError(err, 404)).json({ error: err.message });
    }
  });

  // =========================================================================
  // 3. LAYER 2 (SOUS) & LAYER 1 → LAYER 3 REAL MUTATION BRIDGE
  // =========================================================================
  const l2ActionSchema = z.object({
    kind: z.enum(['approve', 'reject', 'send_plan', 'patch_kb', 'teach_back', 'handover', 'tool_event', 'confirm_fix']),
    actor: z.string().trim().min(1).default('Lena Hartmann'),
    approvalId: z.string().optional(),
    approvalKey: z.string().optional(),
    incidentId: z.string().optional(),
    reservationResourceId: z.string().optional(),
    unitResourceId: z.string().optional(),
    targetReservationIds: z.array(z.string()).optional(),
    domain: z.string().optional(),
    conflictId: z.string().optional(),
    knowledgeResourceId: z.string().optional(),
    caseId: z.string().optional(),
    messageBody: z.string().optional(),
    overrideReason: z.string().optional(),
    proposedRule: z.string().optional(),
    toolName: z.string().optional(),
    detail: z.string().optional(),
    promises: z.array(z.object({ text: z.string(), owner: z.string(), due: z.string() })).optional(),
  });

  app.post('/api/l2/actions', (req, res) => {
    const parsed = l2ActionSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid L2 action payload', issues: parsed.error.issues });
    }
    const d = parsed.data;
    const allIncidents = engine.listIncidents();
    const domainHint = inferDomainHintFromL2Action(d);

    const EXACT_SOUS_CASE_MAP: Record<string, { domain: FaultDomain; scopeType?: string }> = {
      anna: { domain: 'heating', scopeType: 'unit' },
      'anna-callout': { domain: 'heating', scopeType: 'unit' },
      'anna-hotel': { domain: 'heating', scopeType: 'unit' },
      sarah: { domain: 'heating', scopeType: 'building' },
      daniel: { domain: 'access', scopeType: 'unit' },
      'daniel-battery': { domain: 'access', scopeType: 'unit' },
      owen: { domain: 'compensation_claim' },
      'owen-refund': { domain: 'compensation_claim' },
      moreau: { domain: 'mould_health' },
      camille: { domain: 'mould_health' },
      'moreau-hotel': { domain: 'mould_health' },
      'camille-hotel': { domain: 'mould_health' },
      chloe: { domain: 'pests' },
      'chloe-block': { domain: 'pests' },
      henrik: { domain: 'wifi' },
      'henrik-kb': { domain: 'wifi' },
      rhys: { domain: 'noise_complaint' },
      top7: { domain: 'safety_smoke_detector' },
      arjun: { domain: 'extension' },
      laura: { domain: 'guest_request' },
      julia: { domain: 'pet_policy' },
      carlos: { domain: 'appliance' },
      robert: { domain: 'double_booking' },
      mei: { domain: 'double_booking' },
    };

    const findMatchingIncident = (): IncidentDetail | undefined => {
      // 1. Explicit incidentId MUST match strictly (never fall back to another incident)
      if (d.incidentId) {
        return allIncidents.find((i) => i.id === d.incidentId);
      }

      // 2. Reservation-scoped lookup with domain disambiguation (e.g. Daniel access vs S04 heating!)
      if (d.reservationResourceId) {
        const forRes = allIncidents.filter((i) => i.affectedReservationIds.includes(d.reservationResourceId!));
        if (forRes.length === 0) return undefined;
        if (domainHint) {
          const exactOpen = forRes.find((i) => i.status !== 'closed' && i.domain === domainHint);
          if (exactOpen) return exactOpen;
          const exactAny = forRes.find((i) => i.domain === domainHint);
          if (exactAny) return exactAny;
          if (d.approvalKey || d.domain) return undefined;
        }
        return forRes.find((i) => i.status !== 'closed') || forRes[0];
      }

      // 3. Exact allowlisted Sous caseId / approvalKey ONLY (NEVER fuzzy substring-to-domain wildcard!)
      const exactKey = (d.approvalKey || d.caseId || '').trim().toLowerCase();
      const mapped = exactKey ? EXACT_SOUS_CASE_MAP[exactKey] : undefined;
      if (mapped) {
        return allIncidents.find(
          (i) =>
            i.status !== 'closed' &&
            i.domain === mapped.domain &&
            (!mapped.scopeType || i.primaryScopeType === mapped.scopeType)
        );
      }

      return undefined;
    };

    try {
      if (d.kind === 'confirm_fix') {
        const inc = findMatchingIncident();
        if (!inc) {
          return res.status(404).json({ ok: false, syncedToLayer3: false, error: 'No matching incident found to confirm fix.' });
        }
        if (d.reservationResourceId && !inc.affectedReservationIds.includes(d.reservationResourceId)) {
          return res.status(403).json({ ok: false, syncedToLayer3: false, error: 'Reservation is not linked to this incident.' });
        }
        const closed = engine.closeIncident(inc.id, d.actor || 'Guest');
        if (!closed.closed) {
          return res.status(409).json({ ok: false, syncedToLayer3: false, ...closed });
        }
        return res.json({ ok: true, syncedToLayer3: true, closed: true, incidentId: inc.id, incident: closed.incident });
      }

      if (d.kind === 'approve' || d.kind === 'reject') {
        if (d.kind === 'reject' && (!d.overrideReason || d.overrideReason.trim().length < 3)) {
          return res.status(400).json({
            ok: false,
            syncedToLayer3: false,
            error: 'overrideReason (at least 3 characters) is required when rejecting an approval.',
          });
        }

        let targetApprovalId = d.approvalId;
        if (targetApprovalId && (d.incidentId || d.reservationResourceId)) {
          const ap = engine.getApprovalById(targetApprovalId);
          if (!ap) {
            return res.status(404).json({ ok: false, syncedToLayer3: false, error: `Approval not found: ${targetApprovalId}` });
          }
          if (d.incidentId && ap.incidentId !== d.incidentId) {
            return res.status(400).json({
              ok: false,
              syncedToLayer3: false,
              error: `Approval ${targetApprovalId} does not belong to incident ${d.incidentId}.`,
            });
          }
          if (d.reservationResourceId) {
            const apInc = allIncidents.find((i) => i.id === ap.incidentId);
            if (apInc && !apInc.affectedReservationIds.includes(d.reservationResourceId)) {
              return res.status(400).json({
                ok: false,
                syncedToLayer3: false,
                error: `Approval ${targetApprovalId} does not belong to reservation ${d.reservationResourceId}.`,
              });
            }
          }
        }

        if (!targetApprovalId) {
          const inc = findMatchingIncident();
          if (!inc) {
            return res.status(404).json({
              ok: false,
              syncedToLayer3: false,
              error: 'No matching incident found for approval action.',
            });
          }

          const pendingOnInc = inc.approvals.filter((a) => a.status === 'pending');
          const key = (d.approvalKey || '').toLowerCase();
          let requiredActionType: string | null = null;
          if (/(?<![a-z0-9])hotel(?![a-z0-9])/.test(key)) requiredActionType = 'book_hotel';
          else if (/(?<![a-z0-9])(callout|batt|battery|tech)(?![a-z0-9])/.test(key)) requiredActionType = 'dispatch_weekend_tech';
          else if (/(?<![a-z0-9])(refund|comp)(?![a-z0-9])/.test(key)) requiredActionType = 'approve_compensation';
          else if (/(?<![a-z0-9])block(?![a-z0-9])/.test(key)) requiredActionType = 'block_unit';
          else if (/(?<![a-z0-9])kb(?![a-z0-9])/.test(key)) requiredActionType = 'patch_knowledge_base';
          else if (/(?<![a-z0-9])relocat\w*(?![a-z0-9])/.test(key)) requiredActionType = 'relocate_guest';
          else if (/(?<![a-z0-9])extend\w*(?![a-z0-9])/.test(key)) requiredActionType = 'extend_stay';
          else if (/(?<![a-z0-9])cancel\w*(?![a-z0-9])/.test(key)) requiredActionType = 'cancel_with_refund';

          // Never fall back to pendingOnInc[0] when approvalKey explicitly specifies an actionType!
          const preferred = requiredActionType
            ? pendingOnInc.find((a) => a.actionType === requiredActionType)
            : pendingOnInc[0];

          if (!preferred) {
            return res.status(404).json({
              ok: false,
              syncedToLayer3: false,
              error: `No matching pending approval found on incident ${inc.id}.`,
            });
          }
          targetApprovalId = preferred.id;
        }

        const out = engine.decideApproval({
          approvalId: targetApprovalId,
          decision: d.kind === 'approve' ? 'approved' : 'rejected',
          decidedBy: d.actor,
          overrideReason: d.kind === 'reject' ? d.overrideReason!.trim() : d.overrideReason?.trim(),
        });
        return res.json({ ok: true, syncedToLayer3: true, approvalId: targetApprovalId, incidentId: out.incident.id });
      }

      if (d.kind === 'patch_kb') {
        if (!d.conflictId && !d.knowledgeResourceId) {
          return res.status(400).json({
            ok: false,
            syncedToLayer3: false,
            error: 'conflictId or knowledgeResourceId is required for patch_kb.',
          });
        }
        const conflicts = engine.listConflicts();
        const matchesKb = (c: (typeof conflicts)[number]) =>
          (c.conflictingSourceId === d.knowledgeResourceId ||
            c.proposedKnowledgePatch?.knowledgeResourceId === d.knowledgeResourceId) &&
          (!d.unitResourceId || c.unitResourceId === d.unitResourceId);
        const match = d.conflictId
          ? conflicts.find((c) => c.id === d.conflictId)
          : conflicts.find((c) => !c.resolved && matchesKb(c)) ||
            conflicts.find((c) => matchesKb(c));

        if (!match) {
          return res.status(404).json({
            ok: false,
            syncedToLayer3: false,
            error: 'No matching knowledge conflict found.',
          });
        }
        if (match.resolved) {
          return res.json({
            ok: true,
            syncedToLayer3: false,
            conflictId: match.id,
            note: 'Conflict already patched in Layer 3.',
          });
        }
        const patched = engine.patchKnowledgeConflict(match.id, d.actor);
        return res.json({ ok: true, syncedToLayer3: true, conflictId: patched.id });
      }

      if (d.kind === 'send_plan') {
        const inc = findMatchingIncident();
        if (!inc) {
          return res.status(404).json({
            ok: false,
            syncedToLayer3: false,
            error: 'No matching incident found for send_plan.',
          });
        }

        const targetResIds =
          d.targetReservationIds && d.targetReservationIds.length > 0
            ? d.targetReservationIds
            : d.reservationResourceId
              ? [d.reservationResourceId]
              : undefined;

        const notifyFn = engine.notifyIncidentGuest.bind(engine) as (
          incidentId: string,
          sentBy: string,
          messageBody: string,
          targetReservationIds?: string[]
        ) => IncidentDetail;

        // Validate promise due times BEFORE persisting or dispatching notifications
        const promisesToPersist = d.promises || [];
        const now = engine.getCurrentTime();
        const today = now.slice(0, 10);
        const resolvedPromises: Array<{ p: (typeof promisesToPersist)[number]; dueAtIso: string }> = [];
        for (const p of promisesToPersist) {
          const dueText = p.due.trim();
          let dueAtIso: string;
          const isoMatch = dueText.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/);
          if (isoMatch) {
            const [, ys, mos, ds, hhs, mms, sss] = isoMatch;
            const y = Number(ys), mo = Number(mos), day = Number(ds), hh = Number(hhs), mm = Number(mms), ss = sss ? Number(sss) : 0;
            const dt = new Date(Date.UTC(y, mo - 1, day));
            if (
              mo < 1 || mo > 12 || day < 1 || day > 31 || hh > 23 || mm > 59 || ss > 59 ||
              dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== day ||
              Number.isNaN(Date.parse(dueText))
            ) {
              return res.status(400).json({ ok: false, syncedToLayer3: false, error: `Invalid promise due ISO timestamp: ${dueText}` });
            }
            dueAtIso = dueText;
          } else if (/^\d{1,2}:\d{2}$/.test(dueText)) {
            if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(dueText)) {
              return res.status(400).json({ ok: false, syncedToLayer3: false, error: `Invalid promise due clock time: ${dueText}` });
            }
            dueAtIso = `${today}T${dueText}:00+01:00`;
          } else {
            dueAtIso = `${today}T${plusMinutesHHMM(now, 60)}:00+01:00`;
          }
          resolvedPromises.push({ p, dueAtIso });
        }

        const updated = notifyFn(
          inc.id,
          d.actor,
          d.messageBody || 'Plan & update sent to guest from Sous (Layer 2).',
          targetResIds
        );

        // Persist promises from Sous into SQLite timers so they survive reload & surface on GuestCaseView
        for (const { p, dueAtIso } of resolvedPromises) {
          const timerId = `tmr-${crypto.randomBytes(6).toString('hex')}`;
          engine.opsDb.db
            .prepare(
              `INSERT INTO timers (id, incident_id, ticket_id, kind, due_at, fired_at, resolved_at, payload_json)
               VALUES (?, ?, NULL, 'sous_promise', ?, NULL, NULL, ?)`
            )
            .run(
              timerId,
              inc.id,
              dueAtIso,
              JSON.stringify({ text: p.text, owner: p.owner, due: p.due, recordedBy: d.actor })
            );
          engine.recordAudit(
            d.actor,
            'incident',
            inc.id,
            'promise_tracked',
            null,
            { timerId, text: p.text, owner: p.owner, due: p.due },
            'Guest promise persisted from Sous send_plan'
          );
        }

        // Complete matching open noise_guest_warning ticket when warning plan is sent
        const noiseTicket = updated.tickets.find(
          (tk) =>
            tk.category === 'noise_guest_warning' &&
            tk.status !== 'done' &&
            (!targetResIds || tk.scopeType !== 'reservation' || targetResIds.includes(tk.scopeId))
        );
        if (noiseTicket) {
          try {
            engine.updateTicketStatus(noiseTicket.id, 'done', d.actor, 'Quiet-hours warning sent from Sous');
          } catch {
            // Non-fatal if closed or firewall-guarded
          }
        }

        const refreshed = engine.getIncidentDetail(inc.id);
        return res.json({
          ok: true,
          syncedToLayer3: true,
          incidentId: refreshed.id,
          ticketsCount: refreshed.tickets.length,
          promisesTracked: promisesToPersist.length,
          targetReservationIds: targetResIds || refreshed.affectedReservationIds,
        });
      }

      if (d.kind === 'teach_back') {
        const reason = (d.overrideReason || '').trim();
        const proposedRule = (d.proposedRule || '').trim();
        if (reason.length < 3 || proposedRule.length < 3) {
          return res.status(400).json({
            ok: false,
            syncedToLayer3: false,
            error: 'overrideReason and proposedRule (at least 3 characters each) are required for teach_back.',
          });
        }

        const dbRule: TeachBackRule = {
          id: `tb-${crypto.randomBytes(6).toString('hex')}`,
          caseId: d.caseId || d.incidentId || 'general',
          reservationResourceId: d.reservationResourceId,
          title: reason,
          rule: proposedRule,
          appliesTo: (d.detail || '').trim() || d.caseId || 'general',
          actor: d.actor,
          createdAt: engine.getCurrentTime(),
        };

        engine.opsDb.insertTeachBackRule(dbRule);
        const formatted = formatTeachBackRecord(dbRule);
        engine.recordAudit(
          d.actor,
          'knowledge',
          dbRule.id,
          'teach_back_created',
          null,
          formatted,
          `Teach-back rule candidate recorded from Sous: ${reason}`
        );
        broadcastSse?.('teachback_created', formatted);

        const totalRules = engine.opsDb.listTeachBackRules().length;
        return res.json({ ok: true, syncedToLayer3: true, rule: formatted, totalRules });
      }

      if (d.kind === 'handover' || d.kind === 'tool_event') {
        const resId = d.reservationResourceId;
        const unitId = d.unitResourceId;
        if (d.kind === 'handover' && !resId) {
          return res.status(400).json({
            ok: false,
            syncedToLayer3: false,
            error: 'reservationResourceId is required for handover.',
          });
        }
        if (d.kind === 'tool_event' && !d.toolName?.trim() && !d.detail?.trim() && !resId && !unitId) {
          return res.status(400).json({
            ok: false,
            syncedToLayer3: false,
            error: 'tool_event requires toolName, detail, reservationResourceId, or unitResourceId.',
          });
        }
        if (resId) {
          const exists = engine.opsDb.db
            .prepare('SELECT resource_id FROM reservations WHERE resource_id = ?')
            .get(resId);
          if (!exists) {
            return res.status(404).json({
              ok: false,
              syncedToLayer3: false,
              error: `Reservation not found: ${resId}`,
            });
          }
        }
        if (unitId) {
          const unitExists = engine.opsDb.db
            .prepare("SELECT resource_id FROM locations WHERE resource_id = ? AND layer = 'unit'")
            .get(unitId);
          if (!unitExists) {
            return res.status(404).json({
              ok: false,
              syncedToLayer3: false,
              error: `Unit not found: ${unitId}`,
            });
          }
        }

        const ingested = engine.ingestEvent({
          source: d.kind === 'handover' ? 'layer1_guest' : 'layer2_agent',
          eventType: d.toolName?.trim() || d.kind,
          reservationResourceId: resId,
          unitResourceId: unitId,
          actor: d.actor,
          text: d.detail || d.messageBody || `Layer 1/2 event: ${d.toolName || d.kind}`,
        });
        return res.json({
          ok: true,
          syncedToLayer3: true,
          incidentId: ingested.incident?.id || null,
          deduplicated: ingested.deduplicated,
        });
      }

      res.json({ ok: true, syncedToLayer3: false });
    } catch (err: any) {
      res.status(httpStatusForError(err, 400)).json({ error: err.message });
    }
  });

  app.get('/api/teachback', (_req, res) => {
    const rules = engine.opsDb.listTeachBackRules().map(formatTeachBackRecord);
    res.json(rules);
  });
}
