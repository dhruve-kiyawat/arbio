/**
 * Unified Cross-Layer Bridge Routes (Layer 1 Front Desk ↔ Layer 2 Sous ↔ Layer 3 Control Plane)
 *
 * Implements the exact cross-layer contracts from:
 *   - Layer 1 Spec §9 (GuestCaseView, Promises, Live Equipment, Grounded Chat)
 *   - Layer 2 Spec §12 (Sous Approvals, Plan Execution, Pre-Send KB Fix, Teach-Back Rules)
 *   - Layer 3 Control Plane (SQLite + MongoDB Vector Store + LangChain/Gemini + SSE Stream)
 */

import type { Express } from 'express';
import { z } from 'zod';
import { ControlPlaneEngine } from '../engine/controlPlane.js';
import { draftGuestSafeReply, extractStructuredEvent } from '../ai/geminiService.js';
import type { CompiledGuestContext, FaultDomain, IncidentDetail, TicketRecord } from '../../shared/types.js';

export interface TeachBackRuleRecord {
  id: string;
  createdAt: string;
  agent: string;
  caseId: string;
  reservationResourceId?: string;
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
}

const DOMAIN_GUEST_AREA: Record<string, string> = {
  heating: 'Heating',
  access: 'Access',
  mould_health: 'Health & Comfort',
  safety_smoke_detector: 'Safety',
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
};

function hhmm(iso?: string | null): string {
  if (!iso) return '';
  const m = iso.match(/T(\d{2}:\d{2})/);
  return m ? m[1] : iso.slice(0, 5);
}

function plusMinutesHHMM(iso: string, mins: number): string {
  const m = iso.match(/T(\d{2}):(\d{2})/);
  const base = m ? Number(m[1]) * 60 + Number(m[2]) : 600;
  const total = (base + mins) % (24 * 60);
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

function sanitizeGuestStepLabel(ticket: TicketRecord): string {
  const raw = ticket.guestSafeStatus?.trim();
  if (raw && !/owner|frau|herr|internal|firewall|process \d|escalation|budget|300 eur/i.test(raw)) {
    return raw;
  }
  const firstName = ticket.assignedPerson ? ticket.assignedPerson.split(' ')[0] : null;
  if (ticket.status === 'done') {
    return firstName ? `${firstName} completed their step` : 'Team step completed';
  }
  if (ticket.status === 'blocked' || ticket.status === 'verification_failed') {
    return 'Plan updated — arranging backup option';
  }
  if (ticket.status === 'waiting_approval' || ticket.status === 'waiting_owner') {
    return 'Confirming the best option for you';
  }
  return firstName ? `${firstName} from our team is on it` : 'Our team is working on it';
}

function projectIncidentToGuestCaseView(inc: IncidentDetail): GuestCaseViewItem {
  const steps: GuestCaseViewStep[] = [
    {
      state: 'done',
      at: hhmm(inc.createdAt),
      label: inc.primaryScopeType === 'building' ? 'Building maintenance detected' : 'Case opened',
      sub: inc.guestSafeStatus.slice(0, 120),
    },
  ];

  // Add up to 3 guest-safe ticket steps (never leak internal notes, owner disputes, or costs)
  const visibleTickets = inc.tickets
    .filter((t) => !/owner|firewall|internal|audit|knowledge|kb|statement|hv /i.test(t.title))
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
    steps.push({
      state,
      at: t.status === 'done' ? hhmm(t.updatedAt) : hhmm(t.dueAt),
      label: sanitizeGuestStepLabel(t),
      sub: t.assignedPerson ? `${t.assignedPerson.split(' ')[0]} · Arbio` : undefined,
    });
  }

  const pendingApprovals = inc.approvals.filter((a) => a.status === 'pending');
  if (pendingApprovals.length > 0 && inc.status !== 'closed') {
    steps.push({
      state: 'now',
      at: '',
      label: 'Confirming approval with our team',
      sub: 'We will update you as soon as confirmed',
    });
  }

  steps.push({
    state: inc.status === 'closed' ? 'done' : inc.fixVerifiedAt ? 'now' : 'next',
    at: inc.status === 'closed' ? hhmm(inc.updatedAt) : '',
    label: inc.status === 'closed' ? 'Confirmed & closed' : 'You confirm everything is sorted',
  });

  const activeHold = (inc.unitHolds || []).find((h) => h.status === 'held');
  const holdText = activeHold
    ? `<b>Plan B on hold:</b> Alternative apartment reserved (${activeHold.startDate} → ${activeHold.endDate}).`
    : inc.replanCount > 0
      ? '<b>Plan B active:</b> Our team has prepared an alternative option for you.'
      : null;

  const openTimer = inc.timers.find((tm) => !tm.firedAt && !tm.resolvedAt);
  const nextUpdate =
    inc.status === 'closed'
      ? null
      : openTimer
        ? hhmm(openTimer.dueAt)
        : inc.tickets.find((t) => t.status !== 'done')?.dueAt
          ? hhmm(inc.tickets.find((t) => t.status !== 'done')!.dueAt)
          : null;

  const status: GuestCaseViewItem['status'] =
    inc.status === 'closed'
      ? 'confirmed'
      : inc.fixVerifiedAt
        ? 'resolved'
        : pendingApprovals.length > 0
          ? 'planned'
          : 'in_progress';

  return {
    id: inc.id,
    incidentId: inc.id,
    area: DOMAIN_GUEST_AREA[inc.domain] || 'Support',
    title: DOMAIN_GUEST_TITLE[inc.domain] || inc.guestSafeStatus.slice(0, 64),
    severity: inc.severity,
    status,
    scopeType: inc.primaryScopeType,
    steps,
    hold: holdText,
    nextUpdate,
  };
}

function buildGuestView(engine: ControlPlaneEngine, reservationResourceId: string) {
  const ctx: CompiledGuestContext = engine.getCompiledContext(reservationResourceId);
  const allIncidents = engine.listIncidents();
  const matching = allIncidents.filter(
    (inc) =>
      inc.affectedReservationIds.includes(reservationResourceId) ||
      inc.unitResourceIds.includes(ctx.unit.unitResourceId) ||
      (inc.primaryScopeType === 'building' && inc.primaryScopeId === ctx.unit.buildingResourceId)
  );

  const cases = matching.map(projectIncidentToGuestCaseView);

  const promises: Array<{ text: string; owner: string; due: string; state: 'open' | 'kept' | 'late' }> = [];
  for (const inc of matching) {
    for (const tm of inc.timers) {
      promises.push({
        text: tm.kind.replace(/_/g, ' '),
        owner: 'Front Desk',
        due: hhmm(tm.dueAt) || 'today',
        state: tm.firedAt || tm.resolvedAt || inc.status === 'closed' ? 'kept' : 'open',
      });
    }
    if (inc.status !== 'closed' && inc.tickets.length > 0) {
      const primary = inc.tickets[0];
      promises.push({
        text: sanitizeGuestStepLabel(primary),
        owner: primary.assignedPerson ? primary.assignedPerson.split(' ')[0] : 'Arbio Team',
        due: hhmm(primary.dueAt) || 'today',
        state: primary.status === 'done' ? 'kept' : 'open',
      });
    }
  }

  const banners: Array<{ title: string; text: string }> = [];
  for (const inc of matching.filter((i) => i.status !== 'closed' && i.primaryScopeType === 'building')) {
    banners.push({
      title: DOMAIN_GUEST_AREA[inc.domain] || 'Building Notice',
      text: inc.guestSafeStatus,
    });
  }
  for (const degraded of ctx.unit.degradedAmenities) {
    banners.push({
      title: `${degraded.name} temporarily out of order`,
      text: degraded.statusNote || 'Our maintenance team is arranging a repair.',
    });
  }

  return {
    reservationId: reservationResourceId,
    unitResourceId: ctx.unit.unitResourceId,
    unitName: ctx.unit.name,
    guestName: ctx.reservation.guestName,
    language: ctx.reservation.preferredLanguage,
    clock: engine.getCurrentTime(),
    autoReplyPermit: ctx.autoReplyPermit,
    cases,
    promises: promises.slice(0, 6),
    banners,
    liveEquipment: [
      ...ctx.unit.availableAmenities.map((a) => ({ name: a.name, status: a.status, note: a.notes })),
      ...ctx.unit.degradedAmenities.map((a) => ({ name: a.name, status: a.status, note: a.statusNote })),
    ],
    verifiedWifi: ctx.unit.wifiDetails,
    quarantinedFactsCount: ctx.factLedger.filter((f) => f.quarantined).length,
    unresolvedConflictsCount: ctx.conflicts.filter((c) => !c.resolved).length,
  };
}

function classifyLiveMessageIntent(text: string): {
  isOperationalIssue: boolean;
  isHumanHandover: boolean;
  isSafety: boolean;
  domain?: FaultDomain;
} {
  const t = text.toLowerCase();
  const isSafety = /\b(gas|fire|feuer|smoke|rauch|flood|wasser.*decke|unconscious|locked in|emergency|notfall)\b/i.test(t);
  const isHumanHandover = /\b(talk to a person|real person|human|speak to someone|mit einem menschen|mitarbeiter|agent|call me)\b/i.test(t);
  if (isSafety) return { isOperationalIssue: true, isHumanHandover: true, isSafety: true, domain: 'safety_smoke_detector' };
  if (/\b(no heat|heating|heizung|cold|kalt|hot water|warmwasser|boiler|therme|f\.?28|radiator)\b/i.test(t)) {
    return { isOperationalIssue: true, isHumanHandover, isSafety: false, domain: 'heating' };
  }
  if (/\b(lock|locked out|door won'?t open|keypad|tür geht nicht|code doesn'?t work|backup key)\b/i.test(t)) {
    return { isOperationalIssue: true, isHumanHandover, isSafety: false, domain: 'access' };
  }
  if (/\b(mould|mold|schimmel|asthma|damp|feucht)\b/i.test(t)) {
    return { isOperationalIssue: true, isHumanHandover, isSafety: false, domain: 'mould_health' };
  }
  if (/\b(bed ?bugs?|bettwanzen|bites?|stiche|bugs? in|insects?)\b/i.test(t)) {
    return { isOperationalIssue: true, isHumanHandover, isSafety: false, domain: 'pests' };
  }
  if (/\b(smoke detector|rauchmelder|beeping|piept|chirp)\b/i.test(t)) {
    return { isOperationalIssue: true, isHumanHandover, isSafety: false, domain: 'safety_smoke_detector' };
  }
  if (/\b(wifi|wi-fi|wlan|internet|router)\b.{0,30}\b(down|broken|not working|offline|slow|kein|geht nicht)\b|\b(no internet|no wifi|kein wlan|kein internet)\b/i.test(t)) {
    return { isOperationalIssue: true, isHumanHandover, isSafety: false, domain: 'wifi' };
  }
  if (/\b(dirty|filthy|unclean|not clean|schmutzig|dreckig|stains?|hair|towels? missing)\b/i.test(t)) {
    return { isOperationalIssue: true, isHumanHandover, isSafety: false, domain: 'cleanliness' };
  }
  if (/\b(broken|out of order|kaputt|defekt|leaking|leak|tropft|won'?t turn on|not working|geht nicht)\b/i.test(t)) {
    return { isOperationalIssue: true, isHumanHandover, isSafety: false, domain: 'appliance' };
  }
  if (/\b(extend|extra night|one more week|länger bleiben|check[- ]?out later|late check|early check|früher einchecken)\b/i.test(t)) {
    return { isOperationalIssue: true, isHumanHandover, isSafety: false, domain: 'extension' };
  }
  if (/\b(refund|compensation|erstattung|money back|entschädigung|discount|review)\b/i.test(t)) {
    return { isOperationalIssue: true, isHumanHandover, isSafety: false, domain: 'compensation_claim' };
  }
  if (/\b(noise|party|loud|police|polizei|lärm)\b/i.test(t)) {
    return { isOperationalIssue: true, isHumanHandover, isSafety: false, domain: 'noise_complaint' };
  }
  if (/\b(dog|pet|hund|haustier)\b/i.test(t)) {
    return { isOperationalIssue: false, isHumanHandover, isSafety: false, domain: 'pet_policy' };
  }
  return { isOperationalIssue: isHumanHandover, isHumanHandover, isSafety: false };
}

function buildDeterministicTruthReply(
  text: string,
  ctx: CompiledGuestContext,
  incident: IncidentDetail | null,
  currentTimeIso: string
): { text: string; nx: string | null; final: boolean } {
  const t = text.toLowerCase();
  const isDe =
    ctx.reservation.preferredLanguage === 'de' ||
    /\b(ich|wir|bitte|danke|ist|wo|wie|können|wohnung|heizung|wlan|waschmaschine)\b/i.test(t);
  const later = plusMinutesHHMM(currentTimeIso, 20);
  const firstName = ctx.reservation.guestName.split(' ')[0];

  // Check degraded amenities explicitly (e.g., washing machine)
  const mentionedDegraded = ctx.unit.degradedAmenities.find((a) =>
    t.includes(a.name.toLowerCase().split(' ')[0]) ||
    (/wash|wasch/i.test(t) && /wash/i.test(a.name))
  );
  if (mentionedDegraded) {
    return {
      text: isDe
        ? `Ehrliches Update vorab, ${firstName}: ${mentionedDegraded.name} ist derzeit außer Betrieb (${mentionedDegraded.statusNote || 'Ersatzteil ist bestellt'}). Unser Team übernimmt die Kosten für den nächsten Waschsalon — behalten Sie einfach den Beleg.`
        : `Honest heads-up, ${firstName}: the ${mentionedDegraded.name.toLowerCase()} is currently out of order (${mentionedDegraded.statusNote || 'spare part ordered'}). Any other listed appliances are working, and we'll reimburse the nearest laundromat — just keep the receipt.`,
      nx: isDe ? `Bestätigung bis ${later}` : `Team follow-up by ${later}`,
      final: false,
    };
  }

  // Wi-Fi query (verified unit record beats stale KB!)
  if (/\b(wi-?fi|wlan|password|passwort|router|internet)\b/i.test(t) && !incident) {
    const wifi = ctx.unit.wifiDetails;
    if (wifi) {
      return {
        text: isDe
          ? `Das aktuelle WLAN heißt ${wifi.ssid}, Passwort: ${wifi.password}. Der Router steht hier: ${wifi.routerLocation}.`
          : `Your verified Wi-Fi network is ${wifi.ssid} and the password is ${wifi.password}. Router location: ${wifi.routerLocation}.`,
        nx: null,
        final: true,
      };
    }
  }

  // Pet policy query
  if (/\b(dog|dogs|pet|pets|hund|haustier)\b/i.test(t)) {
    const ok = ctx.unit.maxPetsAllowed > 0;
    return {
      text: ok
        ? isDe
          ? `Ja, ein Hund ist in ${ctx.unit.name} erlaubt (mit Haustiergebühr vor Anreise).`
          : `Yes, one dog is allowed in ${ctx.unit.name} with the standard pet fee before arrival.`
        : isDe
          ? `Leider sind Haustiere in ${ctx.unit.propertyName} aufgrund der Hausregeln nicht erlaubt. Falls Ihre Buchungsseite etwas anderes angegeben hat, helfen wir Ihnen sofort mit einer kostenlosen Lösung.`
          : `I'm sorry, pets are not permitted in ${ctx.unit.propertyName} under the building rules. If the booking listing showed otherwise, our team will help arrange a fee-free solution right away.`,
      nx: ok ? null : isDe ? `Rückmeldung bis ${later}` : `Colleague reply by ${later}`,
      final: ok,
    };
  }

  if (incident) {
    const ticket = incident.tickets[0];
    const owner = ticket?.assignedPerson ? ticket.assignedPerson.split(' ')[0] : 'our on-call team';
    const due = hhmm(ticket?.dueAt) || later;
    return {
      text: isDe
        ? `Danke für Ihre Nachricht, ${firstName}. ${incident.guestSafeStatus} ${owner} aus unserem Team kümmert sich direkt darum.`
        : `Thanks for letting us know, ${firstName}. ${incident.guestSafeStatus} ${owner} from our team is already on it.`,
      nx: isDe ? `Nächstes Update bis ${due}` : `Next update by ${due}`,
      final: false,
    };
  }

  return {
    text: isDe
      ? `Vielen Dank, ${firstName}. Ich habe Ihre Anfrage für ${ctx.unit.name} aufgenommen und direkt an unser Team weitergeleitet.`
      : `Thank you, ${firstName}. I've logged your request for ${ctx.unit.name} and linked it with our on-shift team so nothing gets missed.`,
    nx: isDe ? `Antwort bis ${later}` : `Update by ${later}`,
    final: false,
  };
}

export function registerCrossLayerRoutes(app: Express, engine: ControlPlaneEngine) {
  const teachBackRules: TeachBackRuleRecord[] = [];

  // =========================================================================
  // 1. LAYER 1 GUEST-SAFE VIEW (Spec §9 GuestCaseView from Live Layer 3 DB)
  // =========================================================================
  app.get('/api/guest-view/:reservationId', (req, res) => {
    try {
      res.json(buildGuestView(engine, req.params.reservationId));
    } catch (err: any) {
      res.status(404).json({ error: err.message });
    }
  });

  // =========================================================================
  // 2. LAYER 1 LIVE CHAT BRAIN (Grounded Truth + Layer 3 Ingest + Gemini)
  // =========================================================================
  const l1ChatSchema = z.object({
    reservationResourceId: z.string().min(4),
    text: z.string().min(1).max(2000),
    photo: z.string().optional(),
    useAi: z.boolean().optional(),
  });

  app.post('/api/l1/chat', async (req, res) => {
    const parsed = l1ChatSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid L1 chat payload', issues: parsed.error.issues });
    }

    const { reservationResourceId, text, useAi } = parsed.data;
    try {
      const beforeCtx = engine.getCompiledContext(reservationResourceId);
      const intent = classifyLiveMessageIntent(text);
      const calls: Array<[string, string]> = [
        [
          'get_stay_context',
          `${reservationResourceId} · ${beforeCtx.unit.name} · ${beforeCtx.factLedger.filter((f) => !f.quarantined).length} verified facts (${beforeCtx.factLedger.filter((f) => f.quarantined).length} stale stripped)`,
        ],
      ];

      if (!beforeCtx.autoReplyPermit.allowed) {
        calls.push(['auto_reply_lock', beforeCtx.autoReplyPermit.blockedReasons[0] || 'Human review gate active']);
      }

      let linkedIncident: IncidentDetail | null = null;
      let domain: FaultDomain | undefined = intent.domain;

      if (intent.isOperationalIssue) {
        if (useAi !== false && !domain) {
          const ext = await extractStructuredEvent(text, beforeCtx.reservation.preferredLanguage);
          domain = ext.domain;
          calls.push(['langchain_extract', `domain=${ext.domain} · urgency=${ext.urgency} · model=${ext.usedModel}`]);
        }

        const ingested = engine.ingestEvent({
          source: 'layer1_guest',
          eventType: intent.isHumanHandover ? 'handover_to_human' : 'guest_message',
          reservationResourceId,
          unitResourceId: beforeCtx.unit.unitResourceId,
          domain,
          actor: beforeCtx.reservation.guestName,
          text,
        });
        linkedIncident = ingested.incident;
        if (linkedIncident) {
          calls.push([
            'layer3_case',
            `${linkedIncident.id} (${linkedIncident.severity}) · ${linkedIncident.tickets.length} team ticket(s) · ${linkedIncident.approvals.filter((a) => a.status === 'pending').length} approval(s)`,
          ]);
        }
      }

      if (intent.isHumanHandover || !beforeCtx.autoReplyPermit.allowed) {
        const later = plusMinutesHHMM(engine.getCurrentTime(), 15);
        calls.push([
          'handover_to_human',
          `Routed to Sous (Layer 2) · ${beforeCtx.reservation.guestName} · reply due ${later}`,
        ]);
      }

      const afterCtx = engine.getCompiledContext(reservationResourceId);
      const quarantined = afterCtx.factLedger.filter((f) => f.quarantined);
      for (const q of quarantined.slice(0, 2)) {
        calls.push(['truth_layer', `Blocked stale ${q.sourceId}: ${q.quarantineReason || 'superseded by live state'}`]);
      }

      let replyText = '';
      let nx: string | null = null;
      let final = false;
      let usedModel = 'deterministic-truth-grounding';

      // Use LangChain + Gemini when configured and handling an operational issue or complex query
      if (useAi !== false && process.env.GEMINI_API_KEY?.trim() && (intent.isOperationalIssue || text.length > 25)) {
        const drafted = await draftGuestSafeReply(afterCtx, linkedIncident);
        replyText = drafted.draft;
        usedModel = drafted.usedModel;
        const later = plusMinutesHHMM(engine.getCurrentTime(), 20);
        nx = linkedIncident
          ? `Next update by ${hhmm(linkedIncident.tickets[0]?.dueAt) || later}`
          : intent.isHumanHandover
            ? `Lena writes by ${later}`
            : null;
        final = !nx;
        calls.push(['gemini_grounded', `Drafted via ${usedModel} citing ${drafted.citedFactIds.length} verified fact(s)`]);
      } else {
        const det = buildDeterministicTruthReply(text, afterCtx, linkedIncident, engine.getCurrentTime());
        replyText = det.text;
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
        incidentTitle: linkedIncident?.title || null,
        handedToHuman: intent.isHumanHandover || !afterCtx.autoReplyPermit.allowed,
        autoReplyPermit: afterCtx.autoReplyPermit,
        guestView: buildGuestView(engine, reservationResourceId),
      });
    } catch (err: any) {
      res.status(404).json({ error: err.message });
    }
  });

  // =========================================================================
  // 3. LAYER 2 (SOUS) & LAYER 1 → LAYER 3 REAL MUTATION BRIDGE
  // =========================================================================
  const l2ActionSchema = z.object({
    kind: z.enum(['approve', 'reject', 'send_plan', 'patch_kb', 'teach_back', 'handover', 'tool_event']),
    actor: z.string().default('Lena Hartmann'),
    approvalId: z.string().optional(),
    approvalKey: z.string().optional(),
    incidentId: z.string().optional(),
    reservationResourceId: z.string().optional(),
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

    const findMatchingIncident = (): IncidentDetail | undefined => {
      if (d.incidentId) return allIncidents.find((i) => i.id === d.incidentId);
      if (d.reservationResourceId) {
        return (
          allIncidents.find((i) => i.status !== 'closed' && i.affectedReservationIds.includes(d.reservationResourceId!)) ||
          allIncidents.find((i) => i.affectedReservationIds.includes(d.reservationResourceId!))
        );
      }
      if (d.approvalKey) {
        const key = d.approvalKey.toLowerCase();
        if (key.includes('anna')) return allIncidents.find((i) => i.domain === 'heating' && i.primaryScopeType === 'unit');
        if (key.includes('owen')) return allIncidents.find((i) => i.domain === 'compensation_claim');
      }
      return undefined;
    };

    try {
      if (d.kind === 'approve' || d.kind === 'reject') {
        let targetApprovalId = d.approvalId;
        if (!targetApprovalId) {
          const inc = findMatchingIncident();
          const pending =
            inc?.approvals.find((a) => a.status === 'pending') ||
            allIncidents.flatMap((i) => i.approvals).find((a) => a.status === 'pending');
          targetApprovalId = pending?.id;
        }
        if (targetApprovalId) {
          const out = engine.decideApproval({
            approvalId: targetApprovalId,
            decision: d.kind === 'approve' ? 'approved' : 'rejected',
            decidedBy: d.actor,
            overrideReason: d.overrideReason || (d.kind === 'reject' ? 'Rejected in Sous Layer 2' : undefined),
          });
          return res.json({ ok: true, syncedToLayer3: true, approvalId: targetApprovalId, incidentId: out.incident.id });
        }
        return res.json({ ok: true, syncedToLayer3: false, note: 'No matching pending approval in Layer 3 (already resolved).' });
      }

      if (d.kind === 'patch_kb') {
        const conflicts = engine.listConflicts();
        const match =
          conflicts.find((c) => d.conflictId && c.id === d.conflictId) ||
          conflicts.find(
            (c) =>
              !c.resolved &&
              d.knowledgeResourceId &&
              (c.conflictingSourceId === d.knowledgeResourceId ||
                c.proposedKnowledgePatch?.knowledgeResourceId === d.knowledgeResourceId)
          ) ||
          conflicts.find((c) => !c.resolved && c.proposedKnowledgePatch);
        if (match && !match.resolved) {
          const patched = engine.patchKnowledgeConflict(match.id, d.actor);
          return res.json({ ok: true, syncedToLayer3: true, conflictId: patched.id });
        }
        return res.json({ ok: true, syncedToLayer3: false, note: 'Conflict already patched in Layer 3.' });
      }

      if (d.kind === 'send_plan') {
        const inc = findMatchingIncident();
        if (inc) {
          const updated = engine.notifyIncidentGuest(
            inc.id,
            d.actor,
            d.messageBody || 'Plan & update sent to guest from Sous (Layer 2).'
          );
          return res.json({
            ok: true,
            syncedToLayer3: true,
            incidentId: updated.id,
            ticketsCount: updated.tickets.length,
            promisesTracked: d.promises?.length || 0,
          });
        }
        return res.json({ ok: true, syncedToLayer3: false, note: 'Plan logged (no open Layer 3 incident matched).' });
      }

      if (d.kind === 'teach_back') {
        const rule: TeachBackRuleRecord = {
          id: `tb-${Date.now().toString(36)}`,
          createdAt: engine.getCurrentTime(),
          agent: d.actor,
          caseId: d.caseId || d.incidentId || 'general',
          reservationResourceId: d.reservationResourceId,
          overrideSummary: d.detail || 'Agent override recorded in Sous',
          reason: d.overrideReason || 'Judgment override',
          proposedRule: d.proposedRule || `Rule candidate from ${d.actor}: ${d.overrideReason || 'override'}`,
          status: 'pending_review',
        };
        teachBackRules.unshift(rule);
        return res.json({ ok: true, syncedToLayer3: true, rule, totalRules: teachBackRules.length });
      }

      if (d.kind === 'handover' || d.kind === 'tool_event') {
        const resId = d.reservationResourceId;
        const ingested = engine.ingestEvent({
          source: d.kind === 'handover' ? 'layer1_guest' : 'layer2_agent',
          eventType: d.toolName || d.kind,
          reservationResourceId: resId,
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
      res.status(400).json({ error: err.message });
    }
  });

  app.get('/api/teachback', (_req, res) => {
    res.json(teachBackRules);
  });
}
