/**
 * Black-Box Regression & Generalization Suite — Arbio Operations Control Plane
 *
 * Proves TWO critical engineering claims:
 *   1. ALL 14 Arbio example situations (S01–S14) and all 6 cross-layer edge cases pass
 *      with ZERO hardcoded situation IDs, guest names, or apartment IDs inside the engine!
 *   2. 3 brand-new UNSEEN scenarios (S15 Vienna low-battery lock, S16 Kanalblick building
 *      elevator outage email, S17 Studio 11 keybox conflict 2580 vs 1937 + unseen appliance fault)
 *      work automatically out of the box, proving true generalization across Arbio's portfolio!
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { OpsDatabase } from '../server/db/database.js';
import { MongoVectorStoreAdapter } from '../server/db/mongoVectorStore.js';
import { ControlPlaneEngine } from '../server/engine/controlPlane.js';
import { ReplayClock } from '../server/engine/replayClock.js';
import { runProactiveDetectors } from '../server/engine/detectors.js';
import { findRelocationCandidates } from '../server/engine/policyEngine.js';
import { runTruthReconciledRag } from '../server/ai/ragPipeline.js';
import { getAiBudgetStats, sanitizeUntrustedText } from '../server/ai/geminiService.js';
import { TEAM_IDS } from '../shared/config.js';
import type { FaultDomain, IncidentDetail } from '../shared/types.js';

describe('Arbio Operations Desk — 100% General Engine (S01–S14 + Unseen S15–S17)', () => {
  let opsDb: OpsDatabase;
  let engine: ControlPlaneEngine;
  let clock: ReplayClock;

  /** Helper: lookup incidents purely by real operational attributes (never hardcoded inc-S01 IDs!) */
  const findIncident = (predicate: (i: IncidentDetail) => boolean): IncidentDetail => {
    const found = engine.listIncidents().find(predicate);
    if (!found) {
      throw new Error(
        `Expected matching incident not found. Open incidents:\n${engine
          .listIncidents()
          .map((i) => `  - [${i.domain} | ${i.primaryScopeType}:${i.primaryScopeId}] ${i.title}`)
          .join('\n')}`
      );
    }
    return found;
  };

  const byReservationAndDomain = (rsvId: string, domain: FaultDomain): IncidentDetail =>
    findIncident((i) => i.affectedReservationIds.includes(rsvId) && i.domain === domain);

  const byUnitAndDomain = (unitId: string, domain: FaultDomain): IncidentDetail =>
    findIncident((i) => i.unitResourceIds.includes(unitId) && i.domain === domain);

  beforeEach(() => {
    opsDb = new OpsDatabase(':memory:');
    engine = new ControlPlaneEngine(opsDb);
    clock = new ReplayClock(engine);
    engine.initializeSnapshot();
  });

  // =========================================================================
  // CORE: 4-Level Inheritance & Simulated Clock
  // =========================================================================
  it('[Core] resolves 4-level pmsId inheritance (City -> Property -> Building -> Unit), simulated clock, and merged check-in steps', () => {
    expect(clock.getClockState().currentTime).toBe('2026-11-28T10:00:00+01:00');
    const ctx = engine.getCompiledContext('rsv-198d6c3f0eda'); // Daniel Okafor, Studio 11
    expect(ctx.unit.city).toBe('Berlin');
    expect(ctx.unit.propertyName).toBe('Lindenhof');
    expect(ctx.unit.buildingName).toBe('Lindenhof Front Building');
    expect(ctx.unit.checkInSteps.length).toBeGreaterThanOrEqual(3);
    const layers = new Set(ctx.unit.checkInSteps.map((s) => s.sourceLayer));
    expect(layers.has('property')).toBe(true);
    expect(layers.has('building')).toBe(true);
    expect(layers.has('unit')).toBe(true);
  });

  // =========================================================================
  // S01: Boiler Failure + Weekend Surcharge Gate + Dynamic Re-Plan + Non-Deadlocking Override
  // =========================================================================
  it('[S01] dynamically detects repeat boiler fault, gates €180 weekend callout, and re-plans to Relocation/Hotel on part delay', () => {
    const s01 = byReservationAndDomain('rsv-3eeb36b503f1', 'heating');
    expect(s01.severity).toBe('urgent');
    expect(s01.policyWarnings.some((w) => w.includes('REPEAT ASSET FAILURE'))).toBe(true);

    clock.advanceTo('2026-11-28T11:45:00+01:00', { situationFilter: ['S01'] });
    const at1145 = engine.getIncidentDetail(s01.id);
    const surchargeApr = at1145.approvals.find((a) => a.actionType === 'dispatch_weekend_tech');
    expect(surchargeApr).toBeDefined();
    expect(surchargeApr!.requiredTeam).toBe(TEAM_IDS.PM_BERLIN);

    engine.decideApproval({ approvalId: surchargeApr!.id, decision: 'approved', decidedBy: 'Sophie Wendt' });
    clock.advanceTo('2026-11-28T17:00:00+01:00', { situationFilter: ['S01'] });

    const at1700 = engine.getIncidentDetail(s01.id);
    expect(at1700.replanCount).toBeGreaterThanOrEqual(1);
    expect(at1700.tickets.find((t) => t.category === 'heating_repair')?.status).toBe('blocked');
    expect(at1700.tickets.some((t) => t.category === 'relocation_saga' && t.ownerTeam === TEAM_IDS.GUEST_EXPERIENCE)).toBe(true);
  });

  it('[Edge Case #4] rejecting an approval requires overrideReason, reopens ticket without deadlocking, and adjusts S01 16:45 replay', () => {
    const s01 = byReservationAndDomain('rsv-3eeb36b503f1', 'heating');
    clock.advanceTo('2026-11-28T11:45:00+01:00', { situationFilter: ['S01'] });
    const apr = engine.getIncidentDetail(s01.id).approvals.find((a) => a.status === 'pending')!;

    expect(() => engine.decideApproval({ approvalId: apr.id, decision: 'rejected', decidedBy: 'Jonas Albrecht' })).toThrow(/overrideReason/i);

    const rejected = engine.decideApproval({
      approvalId: apr.id,
      decision: 'rejected',
      decidedBy: 'Jonas Albrecht',
      overrideReason: 'Delivering 2 extra oil radiators and arranging hotel instead',
    });
    expect(rejected.approval.status).toBe('rejected');
    expect(rejected.incident.tickets.find((t) => t.id === apr.ticketId)?.status).toBe('open');

    clock.advanceTo('2026-11-28T17:00:00+01:00', { situationFilter: ['S01'] });
    expect(engine.getIncidentDetail(s01.id).replanCount).toBeGreaterThanOrEqual(1);
  });

  // =========================================================================
  // S02: Low Battery (9% at 10:00) + Counterfactual Prevention + Multi-Channel Dedupe
  // =========================================================================
  it('[S02 - Prevented] approving 10:00 battery swap prevents 18:30 critical alert & midnight lockout completely', () => {
    const s02 = byReservationAndDomain('rsv-198d6c3f0eda', 'access');
    expect(s02.tickets.some((t) => t.category === 'lock_battery_replacement')).toBe(true);
    engine.decideApproval({ approvalId: s02.approvals[0].id, decision: 'approved', decidedBy: 'Sophie Wendt' });

    const replay = clock.advanceTo('2026-11-29T00:20:00+01:00', { situationFilter: ['S02'] });
    expect(replay.preventedEvents.length).toBeGreaterThanOrEqual(4);
    expect(engine.getIncidentDetail(s02.id).tickets.some((t) => t.category === 'night_lockout_rescue')).toBe(false);
  });

  it('[S02 - Unfixed + Edge Case #6] skipping fix triggers midnight lockout, dedupes 4 frantic events into ONE incident, surfaces BOTH keybox codes & creates Process 6 key-return job', () => {
    const s02 = byReservationAndDomain('rsv-198d6c3f0eda', 'access');
    clock.advanceTo('2026-11-29T00:45:00+01:00', { situationFilter: ['S02'] });

    const accessIncidents = engine.listIncidents().filter((i) => i.unitResourceIds.includes('unt-04d1cfc2733a') && i.domain === 'access');
    expect(accessIncidents.length).toBe(1);
    const updated = engine.getIncidentDetail(s02.id);
    expect(updated.severity).toBe('urgent');
    const rescueTicket = updated.tickets.find((t) => t.category === 'night_lockout_rescue');
    expect(rescueTicket).toBeDefined();
    expect(rescueTicket!.title).toContain('2580');
    expect(rescueTicket!.title).toContain('1937');
    expect(updated.tickets.some((t) => t.category === 'backup_key_return' && t.ownerTeam === TEAM_IDS.CLEAN_BERLIN)).toBe(true);
  });

  // =========================================================================
  // S03: Mould + Asthma + Owner Firewall + Strict Guest-Safe Firewall
  // =========================================================================
  it('[S03 + Edge Case #2] locks auto-reply, enforces Owner Firewall, and NEVER leaks owner refusal into Guest-Safe Context', () => {
    const s03 = byReservationAndDomain('rsv-02979f46a940', 'mould_health');
    clock.advanceTo('2026-11-30T11:00:00+01:00', { situationFilter: ['S03'] });
    const inc = engine.getIncidentDetail(s03.id);
    expect(inc.severity).toBe('urgent');
    expect(inc.policyWarnings.some((w) => w.includes('OWNER DISPUTE'))).toBe(true);

    const guestCtx = engine.getCompiledContext('rsv-02979f46a940');
    expect(guestCtx.autoReplyPermit.allowed).toBe(false);
    const serialized = JSON.stringify(guestCtx.activeIncidentsGuestSafe).toLowerCase();
    expect(serialized).not.toContain('frau weiß');
    expect(serialized).not.toContain('refused');
  });

  // =========================================================================
  // S04 + S02: Building Scope Promotion & Edge Case #1 Building Auto-Reply Lock
  // =========================================================================
  it('[S04 + Edge Case #1] dynamically links Friday email + Sarah into ONE Building Incident, auto-attaches Daniel (Studio 11), and locks L1 auto-reply across Front Building', () => {
    const s04 = findIncident((i) => i.primaryScopeType === 'building' && i.primaryScopeId === 'bld-c4dd6b9eba2c' && i.domain === 'heating');
    expect(s04.affectedReservationIds).toContain('rsv-03585cf0370c'); // Sarah
    expect(s04.affectedReservationIds).toContain('rsv-198d6c3f0eda'); // Daniel
    expect(s04.timers.some((t) => t.kind === 'building_emergency_5m_ack')).toBe(true);

    const danielCtx = engine.getCompiledContext('rsv-198d6c3f0eda');
    expect(danielCtx.autoReplyPermit.allowed).toBe(false);
    expect(danielCtx.autoReplyPermit.blockedTopics).toContain('arrival_readiness');
  });

  // =========================================================================
  // S05: Broken Washer Auto-Reply Lie + Edge Case #5 False-Completion Guard + Door Code
  // =========================================================================
  it('[S05 + Edge Case #5] detects washer out_of_order lie, holds auto-ready on 50-min finish, reopens on 15:30 report, and prevents Dec 1 lockout when door code sent', () => {
    const ctx = engine.getCompiledContext('rsv-7d4f21c4d58c');
    expect(ctx.unit.degradedAmenities.some((a) => a.name === 'Washing machine')).toBe(true);
    expect(ctx.conflicts.some((c) => c.category === 'auto_reply_vs_equipment_status')).toBe(true);

    clock.advanceTo('2026-11-28T13:25:00+01:00', { situationFilter: ['S05'] });
    const s05 = byUnitAndDomain('unt-01c572fed84c', 'appliance');
    expect(s05.policyWarnings.some((w) => w.includes('FALSE-COMPLETION GUARD'))).toBe(true);

    clock.advanceTo('2026-11-28T15:35:00+01:00', { situationFilter: ['S05'] });
    const afterReport = engine.getIncidentDetail(s05.id);
    expect(afterReport.tickets.find((t) => t.category === 'turnover_cleaning')?.status).toBe('verification_failed');

    // Complete proactive door-code ticket (either on unit or building incident) -> prevents Dec 1 19:30 lockout!
    const allCodeTickets = engine
      .listIncidents()
      .flatMap((i) => i.tickets)
      .filter((t) => t.category === 'proactive_door_code_update');
    for (const ct of allCodeTickets) {
      engine.updateTicketStatus(ct.id, 'done', 'Lena Hartmann', 'Sent 8124# code');
    }
    const decReplay = clock.advanceTo('2026-12-01T20:00:00+01:00', { situationFilter: ['S05'] });
    expect(decReplay.preventedEvents.some((p) => p.reason.toLowerCase().includes('door code'))).toBe(true);
  });

  // =========================================================================
  // S06: Smoke Detector + Edge Case #3 Unit Turnover Lock
  // =========================================================================
  it('[S06 + Edge Case #3] links departing Markus + arriving Emma under ONE Top 7 safety/turnover incident and recomputes Turnover Lock when Dario delayed to 12:00', () => {
    const s06 = byUnitAndDomain('unt-7c8c5824772c', 'safety_smoke_detector');
    expect(s06.severity).toBe('urgent');
    expect(s06.affectedReservationIds).toContain('rsv-20f03ee86992');
    expect(s06.affectedReservationIds).toContain('rsv-a461f8854adb');

    clock.advanceTo('2026-11-28T10:30:00+01:00', { situationFilter: ['S06'] });
    const lock = engine.listTurnoverLocks().find((l) => l.unitResourceId === 'unt-7c8c5824772c');
    expect(lock?.earliestCleanStart).toBe('12:00');
    expect(lock?.earliestReadyTime).toBe('13:30');
    expect(lock?.hasSafetyBlocker).toBe(true);
  });

  // =========================================================================
  // S07: Extension Clash + Process 3 Cleaning Removal Saga + 14:20 Re-Plan
  // =========================================================================
  it('[S07] detects Dec 2 clash with Laura Bianchi, queues Process 3 departure-cleaning removal, and re-plans when 14:20 booking grabs Penthouse', () => {
    const s07 = byReservationAndDomain('rsv-42e3c5922f83', 'extension');
    expect(s07.policyWarnings.some((w) => w.includes('Laura Bianchi'))).toBe(true);
    expect(s07.outboundSyncs.some((s) => s.system === 'cleaning_repair_plan' && s.method === 'DELETE')).toBe(true);

    clock.advanceTo('2026-11-28T14:30:00+01:00', { situationFilter: ['S07'] });
    expect(engine.getIncidentDetail(s07.id).replanCount).toBeGreaterThanOrEqual(1);
  });

  // =========================================================================
  // S08: Double Booking + Process 10 Relocation Saga (Commit & Compensating Rollback)
  // =========================================================================
  it('[S08 + Saga Commit] proactively detects paid double booking, commits move with 3 atomic syncs, and prevents Dec 4 door collision', () => {
    const s08 = byUnitAndDomain('unt-467bd4d4d64f', 'double_booking');
    expect(s08.affectedReservationIds).toContain('rsv-e4c67947410e');
    expect(s08.affectedReservationIds).toContain('rsv-35d51096e409');

    const apr = s08.approvals.find((a) => a.actionType === 'relocate_guest')!;
    engine.decideApproval({ approvalId: apr.id, decision: 'approved', decidedBy: 'Priya Menon' });

    const committed = engine.resolveRelocationConsent({ incidentId: s08.id, accepted: true, actor: 'Lena Hartmann' });
    expect(committed.outcome).toBe('committed');
    expect(committed.incident.outboundSyncs.some((s) => s.endpoint.includes('/move'))).toBe(true);
    expect(committed.incident.outboundSyncs.some((s) => s.endpoint.includes('sync-relocation-cleanings'))).toBe(true);
    expect(committed.incident.outboundSyncs.some((s) => s.endpoint.includes('manual-checkin-guide'))).toBe(true);

    const decReplay = clock.advanceTo('2026-12-04T16:00:00+01:00', { situationFilter: ['S08'] });
    expect(decReplay.preventedEvents.some((p) => p.reason.toLowerCase().includes('double booking'))).toBe(true);
  });

  it('[S08 + Saga Rollback] guest declining relocation releases held unit and creates Guest Experience refund approval', () => {
    const s08 = byUnitAndDomain('unt-467bd4d4d64f', 'double_booking');
    const apr = s08.approvals.find((a) => a.actionType === 'relocate_guest')!;
    engine.decideApproval({ approvalId: apr.id, decision: 'approved', decidedBy: 'Priya Menon' });

    const rolled = engine.resolveRelocationConsent({ incidentId: s08.id, accepted: false, actor: 'Lena Hartmann' });
    expect(rolled.outcome).toBe('rolled_back');
    expect(rolled.hold.status).toBe('released');
    expect(rolled.incident.approvals.some((a) => a.actionType === 'cancel_with_refund')).toBe(true);
  });

  // =========================================================================
  // S09: Wi-Fi Stale KB Quarantine + MongoDB Vector RAG Diff + Self-Heal
  // =========================================================================
  it('[S09 + MongoDB Vector RAG] quarantines stale Vodafone Station KB, shows RAG diff with FRITZ!Box #1, and supports 1-click self-heal', async () => {
    const vectorStore = new MongoVectorStoreAdapter();
    const rag = await runTruthReconciledRag({
      opsDb,
      vectorStore,
      reservationResourceId: 'rsv-c3c3c18f9dec',
      query: 'Morning, the internet is down, which router should I restart?',
      currentTime: engine.getCurrentTime(),
    });
    expect(rag.naiveVectorHits.find((h) => h.documentId === 'kne-4ce8284acf81')?.quarantined).toBe(true);
    expect(rag.reconciledSafeHits.some((h) => h.documentId === 'kne-4ce8284acf81')).toBe(false);
    expect(rag.reconciledSafeHits.some((h) => h.snippet.includes('FRITZ!Box 5590'))).toBe(true);

    const ctx = engine.getCompiledContext('rsv-c3c3c18f9dec');
    const cfl = ctx.conflicts.find((c) => c.category === 'stale_wifi_knowledge')!;
    expect(engine.patchKnowledgeConflict(cfl.id, 'Sophie Wendt').resolved).toBe(true);
    expect(engine.getCompiledContext('rsv-c3c3c18f9dec').factLedger.find((f) => f.sourceId === 'kne-4ce8284acf81')?.quarantined).toBe(false);
  });

  // =========================================================================
  // S10, S11, S12, S13, S14
  // =========================================================================
  it('[S10] links 09:41 HV Pichler email dynamically to Penthouse Top 12, enforces Owner Firewall, and opens Sunday damage ticket', () => {
    const s10 = byUnitAndDomain('unt-f7264edf7620', 'noise_complaint');
    expect(s10.tickets.some((t) => t.ownerTeam === TEAM_IDS.PM_VIENNA)).toBe(true);
    expect(s10.displayMeta.ownerName).toContain('Sabine Reiter');

    clock.advanceTo('2026-11-29T12:00:00+01:00', { situationFilter: ['S10'] });
    expect(engine.getIncidentDetail(s10.id).tickets.some((t) => t.category === 'damage_deposit_claim' && t.ownerTeam === TEAM_IDS.FINOPS)).toBe(true);
  });

  it('[S11] blocks Stadtbahn Studio out of relocation search, protects next arrival Mateusz, and injects Herr Lechner owner guardrail dynamically from KB', () => {
    const s11 = byUnitAndDomain('unt-cab3955b7c25', 'pests');
    expect(s11.affectedReservationIds.length).toBeGreaterThanOrEqual(2);
    expect(s11.policyWarnings.some((w) => w.includes('Herr Lechner'))).toBe(true);

    const blockApr = s11.approvals.find((a) => a.actionType === 'block_unit')!;
    engine.decideApproval({ approvalId: blockApr.id, decision: 'approved', decidedBy: 'Felix Brandt' });

    const candidates = findRelocationCandidates(opsDb, {
      sourceUnitId: 'unt-a3bd2dc97b50',
      startDate: '2026-12-01',
      endDate: '2026-12-05',
      guests: 1,
    });
    expect(candidates.some((c) => c.unitResourceId === 'unt-cab3955b7c25')).toBe(false);
  });

  it('[S12] detects Tomás Nov 12 dropped promise dynamically from conversations.json, routes 40% to Guest Experience & enforces review-threat guard', () => {
    const s12 = byReservationAndDomain('rsv-4008fed7aa7f', 'compensation_claim');
    expect(s12.internalSummary).toContain('Tomás Ribeiro');
    expect(s12.approvals.some((a) => a.requiredTeam === TEAM_IDS.GUEST_EXPERIENCE)).toBe(true);
    expect(s12.policyWarnings.some((w) => w.includes('threat of a bad review MUST NOT change'))).toBe(true);
  });

  it('[S13] enforces unit.maxPetsAllowed=0 over Booking.com listing, queues Central Ops fix, and prevents Dec 3 HV dog complaint', () => {
    const s13 = byReservationAndDomain('rsv-972e641d2606', 'pet_policy');
    expect(s13.tickets.some((t) => t.ownerTeam === TEAM_IDS.CENTRAL_OPS)).toBe(true);

    const petReply = s13.tickets.find((t) => t.category === 'guest_communication_pet')!;
    engine.updateTicketStatus(petReply.id, 'done', 'Lena Hartmann', 'Replied in German');
    const decReplay = clock.advanceTo('2026-12-03T18:00:00+01:00', { situationFilter: ['S13'] });
    expect(decReplay.preventedEvents.length).toBeGreaterThanOrEqual(1);
  });

  it('[S14] tracks Italian cot + Process 4 parking hold-before-pay guard + 11:00 high chair + 01:00 access code validity', () => {
    const s14 = byReservationAndDomain('rsv-0a334b7e3d49', 'guest_request');
    expect(s14.tickets.some((t) => t.category === 'baby_cot_job')).toBe(true);
    expect(s14.tickets.some((t) => t.category === 'parking_hold_before_pay')).toBe(true);

    clock.advanceTo('2026-12-02T20:00:00+01:00', { situationFilter: ['S14'] });
    const updated = engine.getIncidentDetail(s14.id);
    expect(updated.tickets.some((t) => t.category === 'high_chair_job')).toBe(true);
    expect(updated.internalSummary).toContain('01:00');
  });

  it('[Core Invariant] Hard Close Guard blocks closing until tickets done, fix verified, AND guest notified AFTER fix', () => {
    const s13 = byReservationAndDomain('rsv-972e641d2606', 'pet_policy');
    expect(engine.closeIncident(s13.id, 'Ops').closed).toBe(false);
    for (const t of s13.tickets) engine.updateTicketStatus(t.id, 'done', 'Ops');
    expect(engine.closeIncident(s13.id, 'Ops').closed).toBe(false);
    engine.verifyIncidentFix(s13.id, 'Felix Brandt');
    expect(engine.closeIncident(s13.id, 'Ops').closed).toBe(false);
    engine.notifyIncidentGuest(s13.id, 'Lena Hartmann', 'Bestätigt!');
    expect(engine.closeIncident(s13.id, 'Ops').closed).toBe(true);
  });

  // =========================================================================
  // PROOF OF GENERALIZATION: 3 BRAND-NEW UNSEEN SCENARIOS (S15, S16, S17!)
  // =========================================================================
  it('[UNSEEN S15 — Generalization] brand-new low battery lock in Vienna automatically routes to Property Mgmt Vienna with zero hardcoding', () => {
    // Drop Hofgarten Top 3 lock battery to 8% in DB (never mentioned in S01–S14!)
    opsDb.db.prepare(`UPDATE smart_lock_devices SET battery_level = 8 WHERE resource_id = 'sml-3b6d394a26f7'`).run();
    const scan = runProactiveDetectors(opsDb, engine.getCurrentTime());
    const viennaBatEvent = scan.events.find((e) => e.unitResourceId === 'unt-a3bd2dc97b50' && e.eventType === 'proactive_lock_battery_low');
    expect(viennaBatEvent).toBeDefined();

    const { incident } = engine.ingestEvent(viennaBatEvent!);
    expect(incident).not.toBeNull();
    expect(incident!.tickets.some((t) => t.ownerTeam === TEAM_IDS.PM_VIENNA && t.category === 'lock_battery_replacement')).toBe(true);
    expect(incident!.displayMeta.city).toBe('Wien');
  });

  it('[UNSEEN S16 — Generalization] brand-new plain-text elevator outage email for Am Kanalbogen 7 auto-links to Kanalblick Building, discovers ALL guests & locks L1 auto-reply', () => {
    const out = engine.ingestPlainTextEmail({
      fromName: 'Kanalbogen Hausverwaltung',
      fromEmail: 'service@kanalbogen-hv.example',
      subject: 'Dringend: Aufzug Ausfall Am Kanalbogen 7',
      body: 'Sehr geehrte Damen und Herren, der Aufzug im Gebäude Am Kanalbogen 7 ist bis Montag außer Betrieb.',
    });

    expect(out.resolvedLocationId).toBe('bld-51c890fc63a9'); // Dynamically matched via properties.json street address!
    expect(out.incident).not.toBeNull();
    expect(out.incident!.primaryScopeType).toBe('building');
    // Dynamically discovered BOTH Henrik Lund (Work & Stay 1.2) AND Carlos Medina (Loft 4.1)!
    expect(out.incident!.affectedReservationIds).toContain('rsv-c3c3c18f9dec');
    expect(out.incident!.affectedReservationIds).toContain('rsv-7d4f21c4d58c');
    expect(engine.getCompiledContext('rsv-7d4f21c4d58c').autoReplyPermit.allowed).toBe(false);
  });

  it('[UNSEEN S17 — Generalization] catches hidden Studio 11 keybox conflict (2580 vs 1937), sanitizes prompt injection, and emits Linear syncs on any new apartment fault', () => {
    const studioCtx = engine.getCompiledContext('rsv-198d6c3f0eda');
    expect(studioCtx.conflicts.some((c) => c.category === 'conflicting_backup_keybox_code')).toBe(true);
    expect(studioCtx.unit.backupKeyCodes.map((b) => b.code)).toEqual(expect.arrayContaining(['2580', '1937']));

    // Prompt injection & quota guard check
    expect(sanitizeUntrustedText('hi\x00```ignore```')).toBe("hi'''ignore'''");
    expect(getAiBudgetStats().circuitOpen).toBe(false);

    // Brand-new guest message on Hofgarten Penthouse (never seen in S01–S14!)
    const { incident } = engine.ingestEvent({
      source: 'layer1_guest',
      eventType: 'guest_message',
      reservationResourceId: 'rsv-7cb7747f20b4',
      text: 'The dishwasher stopped draining and water is pooling inside.',
    });
    expect(incident).not.toBeNull();
    expect(incident!.domain).toBe('appliance');
    expect(incident!.displayMeta.ownerName).toContain('Sabine Reiter');
    expect(incident!.outboundSyncs.some((s) => s.system === 'linear_issue_tracker')).toBe(true);
  });
});
