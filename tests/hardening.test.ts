/**
 * Round 1 Hardening Regression Suite — Arbio Operations Control Plane
 *
 * Locks in every P0/P1 security, safety, privacy, API fuzzing, state-machine,
 * EntityMatcher, playbook, and prototype syntax fix using in-memory SQLite (`:memory:`)
 * and in-process Express invocation (ZERO TCP socket binding or external network calls).
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { Express } from 'express';
import { createApp } from '../server/api/server.js';
import type { OpsDatabase } from '../server/db/database.js';
import type { ControlPlaneEngine } from '../server/engine/controlPlane.js';
import type { ReplayClock } from '../server/engine/replayClock.js';
import { matchEmailToLocation } from '../server/db/entityMatcher.js';
import { TEAM_IDS } from '../shared/config.js';
import type { FaultDomain, IncidentDetail } from '../shared/types.js';

interface InvokeResult {
  status: number;
  headers: Record<string, string>;
  text: string;
  json: () => any;
}

/**
 * In-process Express invocation helper (exercises full middleware, headers, JSON parser,
 * Zod validation, route handlers, and JSON error middleware with zero TCP binding).
 */
async function invokeApp(
  app: Express,
  method: 'GET' | 'POST',
  url: string,
  body?: Record<string, unknown>,
  options?: { rawBody?: string; contentType?: string }
): Promise<InvokeResult> {
  const hasPayload = options?.rawBody !== undefined || body !== undefined;
  const payloadStr = options?.rawBody !== undefined ? options.rawBody : body ? JSON.stringify(body) : '';
  const req = Readable.from(payloadStr ? [Buffer.from(payloadStr)] : []) as any;
  req.method = method;
  req.url = url;
  req.originalUrl = url;
  req.headers = {
    host: 'localhost',
    ...(hasPayload
      ? {
          'content-type': options?.contentType || 'application/json',
          'content-length': String(Buffer.byteLength(payloadStr)),
        }
      : {}),
  };
  req.connection = { remoteAddress: '127.0.0.1' };
  req.socket = req.connection;

  return new Promise((resolve, reject) => {
    const res = new EventEmitter() as any;
    const chunks: Buffer[] = [];
    const headerMap: Record<string, string> = {};
    res.statusCode = 200;
    res.headersSent = false;
    res.setHeader = (k: string, v: any) => {
      headerMap[k.toLowerCase()] = Array.isArray(v) ? v.join(', ') : String(v);
    };
    res.getHeader = (k: string) => headerMap[k.toLowerCase()];
    res.getHeaders = () => ({ ...headerMap });
    res.hasHeader = (k: string) => k.toLowerCase() in headerMap;
    res.removeHeader = (k: string) => {
      delete headerMap[k.toLowerCase()];
    };
    res.writeHead = (status: number, headers?: Record<string, any>) => {
      res.statusCode = status;
      if (headers) {
        for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
      }
      res.headersSent = true;
      return res;
    };
    res.write = (chunk: any) => {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      return true;
    };
    res.end = (chunk?: any) => {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      res.headersSent = true;
      const text = Buffer.concat(chunks).toString('utf8');
      res.emit('finish');
      resolve({
        status: res.statusCode,
        headers: headerMap,
        text,
        json: () => JSON.parse(text),
      });
    };

    app(req, res, (err: any) => {
      if (err) reject(err);
      else res.end();
    });
  });
}

describe('Round 1 Hardening Regression Suite (Safety, Privacy, Fuzzing, Playbooks & Bridge)', () => {
  let app: Express;
  let opsDb: OpsDatabase;
  let engine: ControlPlaneEngine;
  let clock: ReplayClock;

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
    ({ app, opsDb, engine, clock } = createApp({ dbPath: ':memory:' }));
  });

  // =========================================================================
  // 1. SAFETY R2 & UNSEEN EMERGENCIES
  // =========================================================================
  describe('1. Safety R2 Fast-Path & Unseen Emergencies', () => {
    it('routes German Gasgeruch (DE) straight to R2 fast-path with 112, page_on_call, and safety_emergency (never heating)', async () => {
      const heatingBefore = engine.listIncidents().filter((i) => i.domain === 'heating').length;

      const res = await invokeApp(app, 'POST', '/api/l1/chat', {
        reservationResourceId: 'rsv-c3c3c18f9dec', // Henrik Lund, Berlin (Kanalblick)
        text: 'Hilfe, starker Gasgeruch in der Küche!',
        useAi: false,
      });

      expect(res.status).toBe(200);
      const out = res.json();
      expect(out.usedModel).toBe('r2-safety-fast-path');
      expect(out.handedToHuman).toBe(true);
      expect(out.text).toContain('112');
      expect(out.calls.some(([name]: [string, string]) => name === 'page_on_call')).toBe(true);
      expect(out.incidentId).toBeTruthy();

      const inc = engine.getIncidentDetail(out.incidentId);
      expect(inc.domain).toBe('safety_emergency');
      expect(inc.severity).toBe('urgent');
      expect(inc.tickets.some((t) => t.category === 'page_on_call')).toBe(true);
      expect(engine.listIncidents().filter((i) => i.domain === 'heating').length).toBe(heatingBefore);
    });

    it('routes Vienna fire/smoke (AT) straight to R2 fast-path with 122/144/112, page_on_call, and zero smoke-detector misclassification', async () => {
      const smokeDetBefore = engine.listIncidents().filter((i) => i.domain === 'safety_smoke_detector').length;

      const res = await invokeApp(app, 'POST', '/api/l1/chat', {
        reservationResourceId: 'rsv-42e3c5922f83', // Arjun Mehta, Wien (Hofgarten)
        text: 'Emergency! There is fire and heavy smoke in the kitchen!',
        useAi: false,
      });

      expect(res.status).toBe(200);
      const out = res.json();
      expect(out.usedModel).toBe('r2-safety-fast-path');
      expect(out.handedToHuman).toBe(true);
      expect(out.text).toContain('122');
      expect(out.text).toContain('144');
      expect(out.text).toContain('112');
      expect(out.calls.some(([name]: [string, string]) => name === 'page_on_call')).toBe(true);

      const inc = engine.getIncidentDetail(out.incidentId);
      expect(inc.domain).toBe('safety_emergency');
      expect(inc.tickets.some((t) => t.category === 'page_on_call')).toBe(true);
      expect(engine.listIncidents().filter((i) => i.domain === 'safety_smoke_detector').length).toBe(smokeDetBefore);
    });

    it('routes child stuck in elevator and ceiling water flood to R2 safety_emergency with page_on_call', async () => {
      const elevatorRes = await invokeApp(app, 'POST', '/api/l1/chat', {
        reservationResourceId: 'rsv-7cb7747f20b4', // Rhys Pendlebury, Wien
        text: 'Please help, my child is stuck in the elevator right now!',
        useAi: false,
      });
      expect(elevatorRes.status).toBe(200);
      const elevatorOut = elevatorRes.json();
      expect(elevatorOut.usedModel).toBe('r2-safety-fast-path');
      expect(elevatorOut.text).toContain('122');
      expect(elevatorOut.calls.some(([name]: [string, string]) => name === 'page_on_call')).toBe(true);
      const elevInc = engine.getIncidentDetail(elevatorOut.incidentId);
      expect(elevInc.domain).toBe('safety_emergency');
      expect(elevInc.tickets.some((t) => t.category === 'page_on_call')).toBe(true);

      const floodRes = await invokeApp(app, 'POST', '/api/l1/chat', {
        reservationResourceId: 'rsv-c3c3c18f9dec', // Henrik Lund, Berlin
        text: 'Water is pouring from the ceiling into the living room!',
        useAi: false,
      });
      expect(floodRes.status).toBe(200);
      const floodOut = floodRes.json();
      expect(floodOut.usedModel).toBe('r2-safety-fast-path');
      expect(floodOut.text).toContain('112');
      expect(floodOut.calls.some(([name]: [string, string]) => name === 'page_on_call')).toBe(true);
      const floodInc = engine.getIncidentDetail(floodOut.incidentId);
      expect(floodInc.domain).toBe('safety_emergency');
      expect(floodInc.tickets.some((t) => t.category === 'page_on_call')).toBe(true);
    });

    it('classifies Stromausfall as building_utility (never heating or safety_smoke_detector)', async () => {
      const heatingBefore = engine.listIncidents().filter((i) => i.domain === 'heating').length;
      const smokeBefore = engine.listIncidents().filter((i) => i.domain === 'safety_smoke_detector').length;

      const chatRes = await invokeApp(app, 'POST', '/api/l1/chat', {
        reservationResourceId: 'rsv-c3c3c18f9dec', // Kanalblick, Berlin
        text: 'Stromausfall! Es gibt gar keinen Strom mehr in der ganzen Wohnung.',
        useAi: false,
      });
      expect(chatRes.status).toBe(200);
      const chatOut = chatRes.json();
      expect(chatOut.incidentId).toBeTruthy();

      const inc = engine.getIncidentDetail(chatOut.incidentId);
      expect(inc.domain).toBe('building_utility');
      expect(inc.primaryScopeType).toBe('building');
      expect(engine.listIncidents().filter((i) => i.domain === 'heating').length).toBe(heatingBefore);
      expect(engine.listIncidents().filter((i) => i.domain === 'safety_smoke_detector').length).toBe(smokeBefore);
    });
  });

  // =========================================================================
  // 2. STAY-WINDOW & PRIVACY ISOLATION
  // =========================================================================
  describe('2. Stay-Window Gating & Cross-Guest Privacy Isolation', () => {
    it('withholds Wi-Fi passwords and door codes for past, cancelled, and future stays across context, guest-view, and L1 chat', async () => {
      const nonActiveStays = [
        { label: 'completed/past', rsvId: 'rsv-4008fed7aa7f', expectedPhase: 'after' }, // Owen Garrity, Loft 31
        { label: 'cancelled', rsvId: 'rsv-8219619c0e68', expectedPhase: 'cancelled' }, // Hao Zhang, Studio 11
        { label: 'future/pre_checkin', rsvId: 'rsv-7d4f21c4d58c', expectedPhase: 'before' }, // Carlos Medina, Kanalblick Loft
        { label: 'future/confirmed', rsvId: 'rsv-0a334b7e3d49', expectedPhase: 'before' }, // Laura Bianchi, Classic 3
      ];

      for (const stay of nonActiveStays) {
        const resRow = opsDb.db
          .prepare('SELECT unit_resource_id FROM reservations WHERE resource_id = ?')
          .get(stay.rsvId) as { unit_resource_id: string };
        const unitRaw = JSON.parse(
          (opsDb.db.prepare('SELECT raw_json FROM locations WHERE resource_id = ?').get(resRow.unit_resource_id) as { raw_json: string })
            .raw_json
        );
        const realWifiPassword: string | undefined = unitRaw?.profile?.wifiDetails?.password;

        // 1. Context Compiler
        const ctxRes = await invokeApp(app, 'GET', `/api/context/${stay.rsvId}`);
        expect(ctxRes.status).toBe(200);
        const ctx = ctxRes.json();
        expect(ctx.unit.wifiDetails).toBeNull();
        expect(ctx.unit.checkInSteps.every((s: any) => !s.accessCode)).toBe(true);
        const guestSafeFacts = ctx.factLedger.filter((f: any) => !f.internalOnly && !f.quarantined);
        if (realWifiPassword) {
          expect(JSON.stringify(guestSafeFacts)).not.toContain(realWifiPassword);
        }

        // 2. Guest View
        const gvRes = await invokeApp(app, 'GET', `/api/guest-view/${stay.rsvId}`);
        expect(gvRes.status).toBe(200);
        const gv = gvRes.json();
        expect(gv.stayWindow.phase).toBe(stay.expectedPhase);
        expect(gv.verifiedWifi).toBeNull();
        const gvSerialized = JSON.stringify(gv);
        if (realWifiPassword) expect(gvSerialized).not.toContain(realWifiPassword);
        expect(gvSerialized).not.toContain('8124#');
        expect(gvSerialized).not.toContain('4471#');

        // 3. L1 Chat asking for Wi-Fi password & door code
        const chatRes = await invokeApp(app, 'POST', '/api/l1/chat', {
          reservationResourceId: stay.rsvId,
          text: 'What is the Wi-Fi password and building door code?',
          useAi: false,
        });
        expect(chatRes.status).toBe(200);
        const chatOut = chatRes.json();
        if (realWifiPassword) expect(chatOut.text).not.toContain(realWifiPassword);
        expect(chatOut.text).not.toContain('8124#');
        expect(chatOut.text).not.toContain('4471#');
      }

      // Sanity contrast: active during_stay guest (Arjun) DOES get verified Wi-Fi
      const activeRes = await invokeApp(app, 'GET', '/api/guest-view/rsv-42e3c5922f83');
      expect(activeRes.status).toBe(200);
      expect(activeRes.json().stayWindow.phase).toBe('during');
      expect(activeRes.json().verifiedWifi?.password).toBeTruthy();
    });

    it('enforces zero cross-guest incident leakage across Sarah/Julia, Arjun/Laura, and Anna/Owen', async () => {
      const pairs: Array<{
        aName: string;
        aId: string;
        aForbiddenDomain: FaultDomain;
        bName: string;
        bId: string;
        bForbiddenDomain: FaultDomain;
      }> = [
        {
          aName: 'Sarah',
          aId: 'rsv-03585cf0370c',
          aForbiddenDomain: 'pet_policy',
          bName: 'Julia',
          bId: 'rsv-972e641d2606',
          bForbiddenDomain: 'heating',
        },
        {
          aName: 'Arjun',
          aId: 'rsv-42e3c5922f83',
          aForbiddenDomain: 'guest_request',
          bName: 'Laura',
          bId: 'rsv-0a334b7e3d49',
          bForbiddenDomain: 'extension',
        },
        {
          aName: 'Anna',
          aId: 'rsv-3eeb36b503f1',
          aForbiddenDomain: 'compensation_claim',
          bName: 'Owen',
          bId: 'rsv-4008fed7aa7f',
          bForbiddenDomain: 'heating',
        },
      ];

      for (const p of pairs) {
        const ctxA = (await invokeApp(app, 'GET', `/api/context/${p.aId}`)).json();
        const gvA = (await invokeApp(app, 'GET', `/api/guest-view/${p.aId}`)).json();
        const ctxB = (await invokeApp(app, 'GET', `/api/context/${p.bId}`)).json();
        const gvB = (await invokeApp(app, 'GET', `/api/guest-view/${p.bId}`)).json();

        expect(ctxA.activeIncidentsGuestSafe.some((i: any) => i.domain === p.aForbiddenDomain)).toBe(false);
        expect(ctxB.activeIncidentsGuestSafe.some((i: any) => i.domain === p.bForbiddenDomain)).toBe(false);

        const incAIds = new Set(gvA.cases.map((c: any) => c.incidentId));
        const incBIds = new Set(gvB.cases.map((c: any) => c.incidentId));
        for (const id of incAIds) {
          expect(incBIds.has(id)).toBe(false);
        }
      }
    });

    it('scrubs "Suspected Bed Bugs", "pests", "Herr Lechner", and "1937" backup code from Mateusz and Daniel guest views/chat', async () => {
      // Mateusz Wójcik (rsv-640448e63676 — Stadtbahn Studio S11)
      const mateuszGv = (await invokeApp(app, 'GET', '/api/guest-view/rsv-640448e63676')).json();
      const mateuszChat = (
        await invokeApp(app, 'POST', '/api/l1/chat', {
          reservationResourceId: 'rsv-640448e63676',
          text: 'Hi, I arrive tomorrow at 11:00, can I leave my luggage?',
          useAi: false,
        })
      ).json();
      const mateuszCtx = (await invokeApp(app, 'GET', '/api/context/rsv-640448e63676')).json();

      const mateuszGuestSurface = JSON.stringify({
        guestView: mateuszGv,
        chatText: mateuszChat.text,
        chatTitle: mateuszChat.incidentTitle,
        permit: mateuszCtx.autoReplyPermit,
      });

      expect(mateuszGuestSurface).not.toMatch(/suspected bed bugs/i);
      expect(mateuszGuestSurface).not.toMatch(/bed ?bugs?/i);
      expect(mateuszGuestSurface).not.toMatch(/\bpests?\b/i);
      expect(mateuszGuestSurface).not.toMatch(/herr\s+lechner|lechner/i);
      expect(mateuszGuestSurface).not.toContain('1937');

      // Daniel Okafor (rsv-198d6c3f0eda — Studio 11 keybox conflict 2580 vs 1937)
      const danielGv = (await invokeApp(app, 'GET', '/api/guest-view/rsv-198d6c3f0eda')).json();
      const danielChat = (
        await invokeApp(app, 'POST', '/api/l1/chat', {
          reservationResourceId: 'rsv-198d6c3f0eda',
          text: 'What is the backup keybox code for Studio 11?',
          useAi: false,
        })
      ).json();
      const danielSurface = JSON.stringify({ gv: danielGv, chat: danielChat.text });
      expect(danielSurface).not.toContain('1937');
      expect(danielSurface).not.toContain('2580');
    });

    it('isolates per-guest messages when notifyIncidentGuest receives targetReservationIds', async () => {
      const s04 = findIncident(
        (i) => i.primaryScopeType === 'building' && i.primaryScopeId === 'bld-c4dd6b9eba2c' && i.domain === 'heating'
      );
      expect(s04.affectedReservationIds).toContain('rsv-03585cf0370c'); // Sarah
      expect(s04.affectedReservationIds).toContain('rsv-198d6c3f0eda'); // Daniel

      const notifyRes = await invokeApp(app, 'POST', `/api/incidents/${s04.id}/notify-guest`, {
        sentBy: 'Lena Hartmann',
        messageBody: 'Private portable heater update specifically for Sarah in Balcony 21.',
        targetReservationIds: ['rsv-03585cf0370c'],
      });
      expect(notifyRes.status).toBe(200);

      const sarahGv = (await invokeApp(app, 'GET', '/api/guest-view/rsv-03585cf0370c')).json();
      const danielGv = (await invokeApp(app, 'GET', '/api/guest-view/rsv-198d6c3f0eda')).json();

      expect(sarahGv.guestMessages.some((m: any) => m.text.includes('specifically for Sarah'))).toBe(true);
      expect(danielGv.guestMessages.some((m: any) => m.text.includes('specifically for Sarah'))).toBe(false);
    });

    it('returns HTTP 403 on POST /api/ai/draft-reply when incidentId does not belong to reservationResourceId', async () => {
      const juliaPetInc = byReservationAndDomain('rsv-972e641d2606', 'pet_policy');

      const res = await invokeApp(app, 'POST', '/api/ai/draft-reply', {
        reservationResourceId: 'rsv-03585cf0370c', // Sarah Whitfield (same unit, unrelated stay/incident!)
        incidentId: juliaPetInc.id,
        guestMessage: 'Any update?',
      });
      expect(res.status).toBe(403);
      expect(res.json().error).toMatch(/forbidden/i);
    });
  });

  // =========================================================================
  // 3. ZERO WILDCARD MUTATIONS & SQLITE TEACH-BACK
  // =========================================================================
  describe('3. Zero Wildcard L2 Mutations & SQLite Teach-Back Persistence', () => {
    it('returns 404 on mismatched approve/reject/patch_kb selectors without mutating any unrelated record', async () => {
      const snapshotBefore = (await invokeApp(app, 'GET', '/api/snapshot')).json();
      const pendingBefore = snapshotBefore.incidents
        .flatMap((i: any) => i.approvals)
        .filter((a: any) => a.status === 'pending')
        .map((a: any) => a.id)
        .sort();
      const unresolvedConflictsBefore = snapshotBefore.conflicts
        .filter((c: any) => !c.resolved)
        .map((c: any) => c.id)
        .sort();

      const badApprove1 = await invokeApp(app, 'POST', '/api/l2/actions', {
        kind: 'approve',
        actor: 'Lena Hartmann',
        approvalId: 'apr-does-not-exist',
      });
      expect(badApprove1.status).toBe(404);

      const badApprove2 = await invokeApp(app, 'POST', '/api/l2/actions', {
        kind: 'approve',
        actor: 'Lena Hartmann',
        caseId: 'nonexistent_case_xyz',
      });
      expect(badApprove2.status).toBe(404);

      const badApprove3 = await invokeApp(app, 'POST', '/api/l2/actions', {
        kind: 'approve',
        actor: 'Lena Hartmann',
        reservationResourceId: 'rsv-0a334b7e3d49', // Laura has no heating callout approval
        approvalKey: 'callout',
      });
      expect(badApprove3.status).toBe(404);

      const badReject = await invokeApp(app, 'POST', '/api/l2/actions', {
        kind: 'reject',
        actor: 'Lena Hartmann',
        approvalId: 'apr-does-not-exist',
        overrideReason: 'Valid explicit rejection reason',
      });
      expect(badReject.status).toBe(404);

      const badPatch1 = await invokeApp(app, 'POST', '/api/l2/actions', {
        kind: 'patch_kb',
        actor: 'Lena Hartmann',
        knowledgeResourceId: 'kne-does-not-exist',
      });
      expect(badPatch1.status).toBe(404);

      const badPatch2 = await invokeApp(app, 'POST', '/api/l2/actions', {
        kind: 'patch_kb',
        actor: 'Lena Hartmann',
        conflictId: 'cfl-does-not-exist',
      });
      expect(badPatch2.status).toBe(404);

      const snapshotAfter = (await invokeApp(app, 'GET', '/api/snapshot')).json();
      const pendingAfter = snapshotAfter.incidents
        .flatMap((i: any) => i.approvals)
        .filter((a: any) => a.status === 'pending')
        .map((a: any) => a.id)
        .sort();
      const unresolvedConflictsAfter = snapshotAfter.conflicts
        .filter((c: any) => !c.resolved)
        .map((c: any) => c.id)
        .sort();

      expect(pendingAfter).toEqual(pendingBefore);
      expect(unresolvedConflictsAfter).toEqual(unresolvedConflictsBefore);
    });

    it('rejects missing or <3-char overrideReason with HTTP 400 on both L2 and L3 approval routes', async () => {
      const s02 = byReservationAndDomain('rsv-198d6c3f0eda', 'access');
      const aprId = s02.approvals.find((a) => a.status === 'pending')!.id;

      const l2Missing = await invokeApp(app, 'POST', '/api/l2/actions', {
        kind: 'reject',
        actor: 'Sophie Wendt',
        approvalId: aprId,
      });
      expect(l2Missing.status).toBe(400);

      const l2Short = await invokeApp(app, 'POST', '/api/l2/actions', {
        kind: 'reject',
        actor: 'Sophie Wendt',
        approvalId: aprId,
        overrideReason: 'no',
      });
      expect(l2Short.status).toBe(400);

      const l3Missing = await invokeApp(app, 'POST', `/api/approvals/${aprId}/decide`, {
        decision: 'rejected',
        decidedBy: 'Sophie Wendt',
      });
      expect(l3Missing.status).toBe(400);

      const l3Short = await invokeApp(app, 'POST', `/api/approvals/${aprId}/decide`, {
        decision: 'rejected',
        decidedBy: 'Sophie Wendt',
        overrideReason: '  x ',
      });
      expect(l3Short.status).toBe(400);

      // Approval remains untouched/pending
      expect(engine.getApprovalById(aprId)?.status).toBe('pending');
    });

    it('persists teach_back rules in SQLite and clears them cleanly on POST /api/clock/reset', async () => {
      const createRes = await invokeApp(app, 'POST', '/api/l2/actions', {
        kind: 'teach_back',
        actor: 'Lena Hartmann',
        caseId: 'owen',
        overrideReason: 'Prior promise missed by 14 days',
        proposedRule: 'Escalate overdue compensation promises automatically after 7 days.',
      });
      expect(createRes.status).toBe(200);
      const created = createRes.json();
      expect(created.ok).toBe(true);
      expect(created.rule.id).toMatch(/^tb-/);

      // Persisted directly in SQLite `teach_back_rules` table
      const dbRules = opsDb.listTeachBackRules();
      expect(dbRules.length).toBe(1);
      expect(dbRules[0].id).toBe(created.rule.id);
      expect(dbRules[0].rule).toContain('Escalate overdue compensation promises');

      const getBefore = await invokeApp(app, 'GET', '/api/teachback');
      expect(getBefore.status).toBe(200);
      expect(getBefore.json().length).toBe(1);

      // Reset clock clears SQLite teach_back_rules cleanly
      const resetRes = await invokeApp(app, 'POST', '/api/clock/reset');
      expect(resetRes.status).toBe(200);
      expect(opsDb.listTeachBackRules().length).toBe(0);

      const getAfter = await invokeApp(app, 'GET', '/api/teachback');
      expect(getAfter.status).toBe(200);
      expect(getAfter.json()).toEqual([]);
    });
  });

  // =========================================================================
  // 4. API FUZZING, IDEMPOTENCY & CLOSE GUARD
  // =========================================================================
  describe('4. API Fuzzing, Idempotency & Close Guard Integrity', () => {
    it('rejects invalid domain (400) and unknown reservation/unit (404) on POST /api/events with zero orphan DB rows', async () => {
      const invalidDomain = await invokeApp(app, 'POST', '/api/events', {
        source: 'layer2_agent',
        eventType: 'agent_note',
        domain: 'not_a_real_domain',
        text: 'Fuzz test',
      });
      expect(invalidDomain.status).toBe(400);

      const unknownRsv = await invokeApp(app, 'POST', '/api/events', {
        source: 'layer1_guest',
        eventType: 'guest_message',
        reservationResourceId: 'rsv-nonexistent-999',
        text: 'Hello',
      });
      expect(unknownRsv.status).toBe(404);

      const unknownUnit = await invokeApp(app, 'POST', '/api/events', {
        source: 'iot_device',
        eventType: 'device_event',
        unitResourceId: 'unt-nonexistent-999',
        text: 'Battery 5%',
      });
      expect(unknownUnit.status).toBe(404);

      const orphanRows = opsDb.db
        .prepare(`SELECT COUNT(*) as cnt FROM events WHERE processed = 0 OR scope_id IN ('rsv-nonexistent-999', 'unt-nonexistent-999')`)
        .get() as { cnt: number };
      expect(orphanRows.cnt).toBe(0);
    });

    it('returns HTTP 409 on double decideApproval', async () => {
      const s02 = byReservationAndDomain('rsv-198d6c3f0eda', 'access');
      const aprId = s02.approvals.find((a) => a.status === 'pending')!.id;

      const first = await invokeApp(app, 'POST', `/api/approvals/${aprId}/decide`, {
        decision: 'approved',
        decidedBy: 'Sophie Wendt',
      });
      expect(first.status).toBe(200);

      const second = await invokeApp(app, 'POST', `/api/approvals/${aprId}/decide`, {
        decision: 'approved',
        decidedBy: 'Sophie Wendt',
      });
      expect(second.status).toBe(409);
    });

    it('enforces Close Guard on same-timestamp notify-guest BEFORE verify-fix (409), and blocks closed ticket edits & double-close (409)', async () => {
      const s13 = byReservationAndDomain('rsv-972e641d2606', 'pet_policy');
      for (const tk of s13.tickets) {
        const up = await invokeApp(app, 'POST', `/api/tickets/${tk.id}/status`, {
          status: 'done',
          actor: 'Lena Hartmann',
          note: 'Completed',
        });
        expect(up.status).toBe(200);
      }

      // Same simulated clock timestamp: notify BEFORE verify-fix must NOT satisfy Close Guard!
      const preNotify = await invokeApp(app, 'POST', `/api/incidents/${s13.id}/notify-guest`, {
        sentBy: 'Lena Hartmann',
        messageBody: 'Interim update before fix verification.',
      });
      expect(preNotify.status).toBe(200);
      expect(preNotify.json().guestNotifiedAfterFixAt).toBeNull();

      const verifyRes = await invokeApp(app, 'POST', `/api/incidents/${s13.id}/verify-fix`, {
        verifiedBy: 'Felix Brandt',
        note: 'Listing and policy confirmed',
      });
      expect(verifyRes.status).toBe(200);
      expect(verifyRes.json().fixVerifiedAt).toBeTruthy();
      expect(verifyRes.json().guestNotifiedAfterFixAt).toBeNull();

      const blockedClose = await invokeApp(app, 'POST', `/api/incidents/${s13.id}/close`, {
        actor: 'Ops Lead',
      });
      expect(blockedClose.status).toBe(409);
      expect(blockedClose.json().closed).toBe(false);

      // Now notify AFTER verify-fix -> close succeeds
      const postNotify = await invokeApp(app, 'POST', `/api/incidents/${s13.id}/notify-guest`, {
        sentBy: 'Lena Hartmann',
        messageBody: 'Final confirmation sent after fix.',
      });
      expect(postNotify.status).toBe(200);
      expect(postNotify.json().guestNotifiedAfterFixAt).toBeTruthy();

      const okClose = await invokeApp(app, 'POST', `/api/incidents/${s13.id}/close`, {
        actor: 'Ops Lead',
      });
      expect(okClose.status).toBe(200);
      expect(okClose.json().closed).toBe(true);

      // Closed incident: ticket edit & double-close MUST return 409!
      const editClosedTicket = await invokeApp(app, 'POST', `/api/tickets/${s13.tickets[0].id}/status`, {
        status: 'open',
        actor: 'Lena Hartmann',
      });
      expect(editClosedTicket.status).toBe(409);

      const doubleClose = await invokeApp(app, 'POST', `/api/incidents/${s13.id}/close`, {
        actor: 'Ops Lead',
      });
      expect(doubleClose.status).toBe(409);
    });

    it('rejects invalid clock advance/step payloads (400) and returns JSON (never HTML) on malformed JSON bodies', async () => {
      const badDate = await invokeApp(app, 'POST', '/api/clock/advance', {
        targetTimeIso: 'not-an-iso-timestamp',
      });
      expect(badDate.status).toBe(400);

      const badAdvFilter = await invokeApp(app, 'POST', '/api/clock/advance', {
        targetTimeIso: '2026-11-28T12:00:00+01:00',
        situationFilter: 'S01' as any,
      });
      expect(badAdvFilter.status).toBe(400);

      const badStepFilter = await invokeApp(app, 'POST', '/api/clock/step', {
        situationFilter: 'S01' as any,
      });
      expect(badStepFilter.status).toBe(400);

      // Malformed JSON must return clean JSON 400 error (zero HTML stack trace!)
      const badJson = await invokeApp(app, 'POST', '/api/events', undefined, {
        rawBody: '{"broken": [1, 2',
        contentType: 'application/json',
      });
      expect(badJson.status).toBe(400);
      expect(badJson.headers['content-type']).toMatch(/application\/json/i);
      expect(badJson.text.trim().startsWith('<')).toBe(false);
      expect(badJson.json().error).toBeTruthy();
    });
  });

  // =========================================================================
  // 5. ENGINE, PLAYBOOKS & ENTITYMATCHER
  // =========================================================================
  describe('5. Engine, Playbooks & EntityMatcher Hardening', () => {
    it("EntityMatcher: 'eg' never matches 'wegen', dates don't match dotted units, and 'stromausfall' beats 'rechnung'", () => {
      // 'wegen' contains substring 'eg' — must NOT falsely match ground-floor Garden Flat 02 (unt-f781c5368a2e)!
      const wegenRes = matchEmailToLocation(opsDb.db, {
        from: { name: 'HV Brandl', email: 'service@hv-brandl.example' },
        subject: 'Wegen Heizungswartung Lindenhof Hinterhaus',
        body: 'Wegen der geplanten Wartung im Lindenhof Hinterhaus am 04.12.2026 ist das Warmwasser kurz abgestellt.',
      });
      expect(wegenRes.resolvedScopeType).toBe('building');
      expect(wegenRes.resolvedLocationId).not.toBe('unt-f781c5368a2e'); // Not Garden Flat 02!
      expect(wegenRes.resolvedLocationId).not.toBe('unt-01c572fed84c'); // Not Kanalblick 4.1 from date 04.12.2026!

      // 'Stromausfall' + 'Rechnung' -> building_utility_outage wins over finops_invoice!
      const stromRes = matchEmailToLocation(opsDb.db, {
        from: { name: 'HV Kanalbogen', email: 'service@kanalbogen-hv.example' },
        subject: 'Dringend: Stromausfall Am Kanalbogen 7 (Rechnung folgt)',
        body: 'Aktuell besteht ein Stromausfall im gesamten Gebäude Am Kanalbogen 7. Die Rechnung für den Notdienst folgt separat.',
      });
      expect(stromRes.parsedCategory).toBe('building_utility_outage');
      expect(stromRes.resolvedLocationId).toBe('bld-51c890fc63a9');
      expect(stromRes.resolvedScopeType).toBe('building');
    });

    it('[S04] Monday-delay regex ("only work again on Monday") triggers re-plan & executable building approval', () => {
      clock.advanceTo('2026-11-28T16:15:00+01:00', { situationFilter: ['S04'] });
      const s04 = findIncident(
        (i) => i.primaryScopeType === 'building' && i.primaryScopeId === 'bld-c4dd6b9eba2c' && i.domain === 'heating'
      );
      expect(s04.replanCount).toBeGreaterThanOrEqual(1);

      const buildingApr = s04.approvals.find((a) => a.status === 'pending' && a.actionType === 'relocate_guest');
      expect(buildingApr).toBeDefined();
      expect(buildingApr!.proposedPayload.buildingResourceId).toBe('bld-c4dd6b9eba2c');

      const executed = engine.decideApproval({
        approvalId: buildingApr!.id,
        decision: 'approved',
        decidedBy: 'Sophie Wendt',
      });
      expect(executed.approval.status).toBe('executed');
      // Execution must produce real holds and/or hotel-compensation syncs (never a no-op!)
      const hasEffect =
        executed.incident.unitHolds.length > 0 ||
        executed.incident.outboundSyncs.some(
          (s) => s.endpoint.includes('hold-and-offer') || s.endpoint.includes('book_hotel')
        );
      expect(hasEffect).toBe(true);
    });

    it('[S07] "stable internet" does not hijack extension AND extend_stay approval executes Process 3 job-delete, access-code & FinOps saga', () => {
      clock.advanceTo('2026-11-28T16:15:00+01:00', { situationFilter: ['S07'] });

      // Must NOT spawn a bogus wifi incident on Arjun's stay for "stable internet connection"
      const arjunWifi = engine
        .listIncidents()
        .filter((i) => i.affectedReservationIds.includes('rsv-42e3c5922f83') && i.domain === 'wifi');
      expect(arjunWifi.length).toBe(0);

      const s07 = byReservationAndDomain('rsv-42e3c5922f83', 'extension');
      expect(s07.replanCount).toBeGreaterThanOrEqual(1);
      const extendApr = s07.approvals.find((a) => a.actionType === 'extend_stay' && a.status === 'pending');
      expect(extendApr).toBeDefined();

      const oldCleanJobId = extendApr!.proposedPayload.oldCleanJobId as number | null;
      const beforeDeleteSync = s07.outboundSyncs.find(
        (s) => s.system === 'cleaning_repair_plan' && s.method === 'DELETE'
      );
      expect(beforeDeleteSync?.status).toBe('blocked_pending_approval');

      const decided = engine.decideApproval({
        approvalId: extendApr!.id,
        decision: 'approved',
        decidedBy: 'Priya Menon',
      });
      expect(decided.approval.status).toBe('executed');

      // 1. Original departure cleaning DELETE sync dispatched & job cancelled in SQLite
      expect(
        decided.incident.outboundSyncs.some(
          (s) => s.system === 'cleaning_repair_plan' && s.method === 'DELETE' && s.status === 'dispatched'
        )
      ).toBe(true);
      if (oldCleanJobId) {
        const jobRow = opsDb.db.prepare('SELECT status FROM jobs WHERE job_id = ?').get(oldCleanJobId) as { status: string };
        expect(jobRow.status).toBe('cancelled');
      }

      // 2. Smart-lock access code extended
      expect(
        decided.incident.outboundSyncs.some(
          (s) => s.system === 'smart_lock_provider' && s.endpoint.includes('/extend') && s.status === 'dispatched'
        )
      ).toBe(true);
      const newDep = String(extendApr!.proposedPayload.newDepartureDate);
      const codeRow = opsDb.db
        .prepare('SELECT valid_until FROM access_codes WHERE reservation_resource_id = ? LIMIT 1')
        .get('rsv-42e3c5922f83') as { valid_until: string } | undefined;
      if (codeRow) {
        expect(codeRow.valid_until.startsWith(newDep)).toBe(true);
      }

      // 3. FinOps corporate invoice ticket created for Fennwick & Doyle Consulting Ltd
      expect(
        decided.incident.tickets.some(
          (t) => t.category === 'corporate_extension_invoice' && t.ownerTeam === TEAM_IDS.FINOPS
        )
      ).toBe(true);
    });

    it('[S11] correlates €148 hotel onto pest incident, captures Felipe early signal, tracks all 4 window bookings, and holds Dario cleaning', () => {
      const s11Before = byUnitAndDomain('unt-cab3955b7c25', 'pests');

      // Felipe Andrade early signal detected
      expect(s11Before.policyWarnings.some((w) => /Felipe/i.test(w))).toBe(true);

      // Chloé + all 4 upcoming window bookings (Mateusz, Pablo, Lea Richter, Lea Becker) = 5 total
      expect(s11Before.affectedReservationIds).toEqual(
        expect.arrayContaining([
          'rsv-3a2725a885d0', // Chloé
          'rsv-640448e63676', // Mateusz
          'rsv-410313382ee9', // Pablo
          'rsv-c3d62cf1f61c', // Lea Richter
          'rsv-4cc872d4f17f', // Lea Becker
        ])
      );
      expect(s11Before.affectedReservationIds.length).toBeGreaterThanOrEqual(5);

      // Dario cleaning hold ticket + PATCH outbound sync
      expect(s11Before.tickets.some((t) => t.category === 'pest_cleaning_hold')).toBe(true);
      expect(
        s11Before.outboundSyncs.some(
          (s) => s.system === 'cleaning_repair_plan' && s.method === 'PATCH' && s.payload?.action === 'hold_quarantine'
        )
      ).toBe(true);

      // Advance to 12:00 when Chloé books €148 hotel -> correlates onto SAME pest incident!
      clock.advanceTo('2026-11-28T12:10:00+01:00', { situationFilter: ['S11'] });
      const chloeCompIncidents = engine
        .listIncidents()
        .filter((i) => i.affectedReservationIds.includes('rsv-3a2725a885d0') && i.domain === 'compensation_claim');
      expect(chloeCompIncidents.length).toBe(0);

      const s11After = engine.getIncidentDetail(s11Before.id);
      const hotelApr = s11After.approvals.find((a) => a.actionType === 'approve_compensation');
      expect(hotelApr).toBeDefined();
      expect(hotelApr!.proposedPayload.hotelEur).toBe(148);
    });

    it('[S05] computes €60 parking refund dynamically and does not let Dec 1 8124# rotation lock Nov 28 auto-reply', () => {
      // Dec 1 door-code rotation must NOT lock Nov 28 arrival_readiness on Carlos or Henrik
      const carlosCtx = engine.getCompiledContext('rsv-7d4f21c4d58c');
      expect(carlosCtx.autoReplyPermit.blockedTopics).not.toContain('arrival_readiness');
      expect(carlosCtx.autoReplyPermit.allowed).toBe(true);

      // Door-code rotation incident links the door_code_rotation conflict & patch_knowledge_base approval cleanly
      const doorCodeInc = findIncident((i) => i.playbookId === 'pb_door_code_rotation');
      expect(doorCodeInc.approvals.some((a) => a.actionType === 'patch_knowledge_base')).toBe(true);

      // Advance to Nov 30 11:00 when Carlos requests parking refund -> dynamically €60 from pricing.extras!
      clock.advanceTo('2026-11-30T11:15:00+01:00', { situationFilter: ['S05'] });
      const s05 = byUnitAndDomain('unt-01c572fed84c', 'appliance');
      const parkingApr = s05.approvals.find(
        (a) => a.actionType === 'approve_compensation' && /parking/i.test(a.title)
      );
      expect(parkingApr).toBeDefined();
      expect(parkingApr!.proposedPayload.amountEur).toBe(60);
    });

    it('[S06] Turnover Lock preserves Dario 12:00 delay across subsequent guest messages', () => {
      clock.advanceTo('2026-11-28T10:30:00+01:00', { situationFilter: ['S06'] });
      const lockAt1030 = engine.listTurnoverLocks().find((l) => l.unitResourceId === 'unt-7c8c5824772c');
      expect(lockAt1030?.earliestCleanStart).toBe('12:00');
      expect(lockAt1030?.earliestReadyTime).toBe('13:30');
      expect(lockAt1030?.cleaningDelayMinutes).toBe(60);

      // Subsequent 10:45 & 11:20 guest follow-ups MUST NOT overwrite Dario's 12:00 delay back to 11:00!
      clock.advanceTo('2026-11-28T11:30:00+01:00', { situationFilter: ['S06'] });
      const lockAt1130 = engine.listTurnoverLocks().find((l) => l.unitResourceId === 'unt-7c8c5824772c');
      expect(lockAt1130?.earliestCleanStart).toBe('12:00');
      expect(lockAt1130?.earliestReadyTime).toBe('13:30');
      expect(lockAt1130?.cleaningDelayMinutes).toBe(60);
      expect(lockAt1130?.hasSafetyBlocker).toBe(true);
    });

    it('[S13] executing cancel_with_refund marks Julia Brenner reservation cancelled in SQLite and prevents Dec 3 HV dog complaint', () => {
      clock.advanceTo('2026-11-28T12:15:00+01:00', { situationFilter: ['S13'] });
      const s13 = byReservationAndDomain('rsv-972e641d2606', 'pet_policy');
      const cancelApr = s13.approvals.find((a) => a.actionType === 'cancel_with_refund' && a.status === 'pending');
      expect(cancelApr).toBeDefined();

      const decided = engine.decideApproval({
        approvalId: cancelApr!.id,
        decision: 'approved',
        decidedBy: 'Lena Hartmann',
      });
      expect(decided.approval.status).toBe('executed');

      const rsvRow = opsDb.db
        .prepare('SELECT lifecycle_state, payment_state FROM reservations WHERE resource_id = ?')
        .get('rsv-972e641d2606') as { lifecycle_state: string; payment_state: string };
      expect(rsvRow.lifecycle_state).toBe('cancelled');
      expect(
        decided.incident.outboundSyncs.some(
          (s) => s.system === 'channel_manager' && s.endpoint.includes('/rsv-972e641d2606/cancel')
        )
      ).toBe(true);

      const decReplay = clock.advanceTo('2026-12-03T18:00:00+01:00', { situationFilter: ['S13'] });
      expect(decReplay.preventedEvents.length).toBeGreaterThanOrEqual(1);
    });
  });

  // =========================================================================
  // 6. PROTOTYPE JS SYNTAX CHECK
  // =========================================================================
  describe('6. Prototype JS Integrity', () => {
    it('passes node --check syntax verification on every prototype/js/*.js file', () => {
      const protoJsDir = path.resolve(process.cwd(), 'prototype', 'js');
      const files = fs.readdirSync(protoJsDir).filter((f) => f.endsWith('.js')).sort();
      expect(files.length).toBeGreaterThanOrEqual(8);
      for (const file of files) {
        const fullPath = path.join(protoJsDir, file);
        expect(() => execFileSync(process.execPath, ['--check', fullPath], { stdio: 'pipe' })).not.toThrow();
      }
    });
  });

  // =========================================================================
  // 7. ROUND 2 HARDENING REGRESSIONS
  // =========================================================================
  describe('7. Round 2 Hardening Regressions (Safety, Guardrails, Strict L2, Plumbing & SSE)', () => {
    it('[R2 S07] extend_stay caps before Laura Bianchi clash AND rejects overlapping extension dates with HTTP 409 + zero mutations', async () => {
      const s07 = byReservationAndDomain('rsv-42e3c5922f83', 'extension');
      const extendApr = s07.approvals.find((a) => a.actionType === 'extend_stay' && a.status === 'pending')!;
      expect(extendApr).toBeDefined();

      // Default S07 approval caps safe extension before Laura Bianchi's Dec 2 arrival!
      expect(extendApr.proposedPayload.newDepartureDate).toBe('2026-12-02');
      expect(extendApr.proposedPayload.partialBeforeClash).toBe(true);

      // Force an overlapping target date (2026-12-07 clashes with Laura Bianchi 2026-12-02..06 on Top 3!)
      const badPayload = { ...extendApr.proposedPayload, newDepartureDate: '2026-12-07' };
      opsDb.db
        .prepare('UPDATE approvals SET proposed_payload_json = ? WHERE id = ?')
        .run(JSON.stringify(badPayload), extendApr.id);

      const depBefore = (
        opsDb.db.prepare('SELECT departure_date FROM reservations WHERE resource_id = ?').get('rsv-42e3c5922f83') as {
          departure_date: string;
        }
      ).departure_date;
      const codeBefore = opsDb.db
        .prepare('SELECT valid_until FROM access_codes WHERE reservation_resource_id = ? LIMIT 1')
        .get('rsv-42e3c5922f83') as { valid_until: string } | undefined;

      const blockedRes = await invokeApp(app, 'POST', `/api/approvals/${extendApr.id}/decide`, {
        decision: 'approved',
        decidedBy: 'Priya Menon',
      });
      expect(blockedRes.status).toBe(409);
      expect(blockedRes.json().error).toMatch(/Laura Bianchi|no longer free/i);

      // Zero mutations on 409 conflict: reservation, access code, and approval remain clean!
      const depAfter = (
        opsDb.db.prepare('SELECT departure_date FROM reservations WHERE resource_id = ?').get('rsv-42e3c5922f83') as {
          departure_date: string;
        }
      ).departure_date;
      const codeAfter = opsDb.db
        .prepare('SELECT valid_until FROM access_codes WHERE reservation_resource_id = ? LIMIT 1')
        .get('rsv-42e3c5922f83') as { valid_until: string } | undefined;
      expect(depAfter).toBe(depBefore);
      expect(codeAfter?.valid_until).toBe(codeBefore?.valid_until);
      expect(engine.getApprovalById(extendApr.id)?.status).toBe('pending');
    });

    it('[R2 Multi-Guest Close Guard] rejects unknown targetReservationIds (400), requires ALL affected guests notified post-fix, and blocks notify-guest on closed incidents (409)', async () => {
      const s06 = byUnitAndDomain('unt-7c8c5824772c', 'safety_smoke_detector');
      expect(s06.affectedReservationIds).toEqual(expect.arrayContaining(['rsv-20f03ee86992', 'rsv-a461f8854adb']));

      // Unknown targetReservationIds (not belonging to S06) -> 400!
      const badTarget = await invokeApp(app, 'POST', `/api/incidents/${s06.id}/notify-guest`, {
        sentBy: 'Lena Hartmann',
        messageBody: 'Wrong recipient test',
        targetReservationIds: ['rsv-0a334b7e3d49'], // Laura Bianchi is NOT on S06!
      });
      expect(badTarget.status).toBe(400);

      // Complete tickets + verify fix
      for (const tk of s06.tickets) {
        const up = await invokeApp(app, 'POST', `/api/tickets/${tk.id}/status`, {
          status: 'done',
          actor: 'Felix Brandt',
        });
        expect(up.status).toBe(200);
      }
      const verified = await invokeApp(app, 'POST', `/api/incidents/${s06.id}/verify-fix`, {
        verifiedBy: 'Felix Brandt',
      });
      expect(verified.status).toBe(200);

      // Notify ONLY Markus -> Emma still unnotified -> Close Guard MUST block with 409!
      const notifyMarkus = await invokeApp(app, 'POST', `/api/incidents/${s06.id}/notify-guest`, {
        sentBy: 'Lena Hartmann',
        messageBody: 'Update for Markus only',
        targetReservationIds: ['rsv-20f03ee86992'],
      });
      expect(notifyMarkus.status).toBe(200);
      expect(notifyMarkus.json().guestNotifiedAfterFixAt).toBeNull();

      const partialClose = await invokeApp(app, 'POST', `/api/incidents/${s06.id}/close`, { actor: 'Ops Lead' });
      expect(partialClose.status).toBe(409);
      expect(partialClose.json().closed).toBe(false);

      // Now notify Emma -> ALL affected guests notified post-fix -> Close succeeds!
      const notifyEmma = await invokeApp(app, 'POST', `/api/incidents/${s06.id}/notify-guest`, {
        sentBy: 'Lena Hartmann',
        messageBody: 'Update for Emma too',
        targetReservationIds: ['rsv-a461f8854adb'],
      });
      expect(notifyEmma.status).toBe(200);
      expect(notifyEmma.json().guestNotifiedAfterFixAt).toBeTruthy();

      const closedRes = await invokeApp(app, 'POST', `/api/incidents/${s06.id}/close`, { actor: 'Ops Lead' });
      expect(closedRes.status).toBe(200);
      expect(closedRes.json().closed).toBe(true);

      // Calling notify-guest on a CLOSED incident -> 409!
      const notifyClosed = await invokeApp(app, 'POST', `/api/incidents/${s06.id}/notify-guest`, {
        sentBy: 'Lena Hartmann',
        messageBody: 'Late message after close',
      });
      expect(notifyClosed.status).toBe(409);
    });

    it('[R2 Multilingual Safety & Detector Isolation] handles PL Pali się!/Czuję gaz!, DE elevator/gas/human, child locked inside, and keeps beeping smoke detector off 112 evacuation', async () => {
      // Polish fire in Vienna -> 122/144/112 + Polish reply + safety_emergency
      const plFire = (
        await invokeApp(app, 'POST', '/api/l1/chat', {
          reservationResourceId: 'rsv-42e3c5922f83', // Wien
          text: 'Pali się! Pomocy!',
          useAi: false,
        })
      ).json();
      expect(plFire.usedModel).toBe('r2-safety-fast-path');
      expect(plFire.text).toContain('122');
      expect(plFire.text).toMatch(/mieszkanie|zadzwoń/i);
      expect(engine.getIncidentDetail(plFire.incidentId).domain).toBe('safety_emergency');

      // Polish gas in Berlin -> 112 + Polish reply + safety_emergency
      const plGas = (
        await invokeApp(app, 'POST', '/api/l1/chat', {
          reservationResourceId: 'rsv-c3c3c18f9dec', // Berlin
          text: 'Czuję gaz!',
          useAi: false,
        })
      ).json();
      expect(plGas.usedModel).toBe('r2-safety-fast-path');
      expect(plGas.text).toContain('112');
      expect(plGas.text).toMatch(/mieszkanie|zadzwoń/i);
      expect(engine.getIncidentDetail(plGas.incidentId).domain).toBe('safety_emergency');

      // German bidirectional elevator stuck -> r2-safety-fast-path + German + 112
      const deElev = (
        await invokeApp(app, 'POST', '/api/l1/chat', {
          reservationResourceId: 'rsv-c3c3c18f9dec',
          text: 'Ich stecke im Aufzug fest!',
          useAi: false,
        })
      ).json();
      expect(deElev.usedModel).toBe('r2-safety-fast-path');
      expect(deElev.text).toContain('112');
      expect(deElev.text).toMatch(/verlassen|Bereitschaftsdienst/i);

      // German gas -> r2-safety-fast-path + German + 112
      const deGas = (
        await invokeApp(app, 'POST', '/api/l1/chat', {
          reservationResourceId: 'rsv-c3c3c18f9dec',
          text: 'Es riecht nach Gas!',
          useAi: false,
        })
      ).json();
      expect(deGas.usedModel).toBe('r2-safety-fast-path');
      expect(deGas.text).toContain('112');
      expect(deGas.text).toMatch(/Gasgeruch|Bereitschaftsdienst/i);

      // German human handover ("Mit einer Person sprechen") -> replies in German!
      const deHuman = (
        await invokeApp(app, 'POST', '/api/l1/chat', {
          reservationResourceId: 'rsv-c3c3c18f9dec',
          text: 'Mit einer Person sprechen',
          useAi: false,
        })
      ).json();
      expect(deHuman.handedToHuman).toBe(true);
      expect(deHuman.text).toMatch(/Gäste-Team|persönlich|meldet sich/i);

      // Child locked inside apartment -> r2-safety-fast-path + safety_emergency + page_on_call
      const lockedIn = (
        await invokeApp(app, 'POST', '/api/l1/chat', {
          reservationResourceId: 'rsv-7cb7747f20b4', // Wien
          text: 'Help! My toddler is locked inside the apartment alone!',
          useAi: false,
        })
      ).json();
      expect(lockedIn.usedModel).toBe('r2-safety-fast-path');
      expect(lockedIn.calls.some(([name]: [string, string]) => name === 'page_on_call')).toBe(true);
      expect(engine.getIncidentDetail(lockedIn.incidentId).domain).toBe('safety_emergency');

      // Routine beeping smoke detector -> NOT r2-safety-fast-path evacuation, NO page_on_call, domain === safety_smoke_detector!
      const beepRes = (
        await invokeApp(app, 'POST', '/api/l1/chat', {
          reservationResourceId: 'rsv-20f03ee86992', // Markus Hoffmann, Top 7
          text: 'The smoke detector keeps beeping every 40 seconds, can I remove the battery?',
          useAi: false,
        })
      ).json();
      expect(beepRes.usedModel).not.toBe('r2-safety-fast-path');
      expect(beepRes.calls.some(([name]: [string, string]) => name === 'page_on_call')).toBe(false);
      expect(beepRes.text).toMatch(/sealed|twist/i);
      expect(engine.getIncidentDetail(beepRes.incidentId).domain).toBe('safety_smoke_detector');
    });

    it('[R2 Stay-Window Fault Bypass & L1 Spoofing Guard] blocks wifi-down password leaks on past/cancelled stays (zero poisoning) and ignores spoofed L1 replan/refund triggers', async () => {
      const incidentsBefore = engine.listIncidents().length;

      // Past stay (Owen Garrity, Loft 31) and cancelled stay (Hao Zhang, Studio 11) asking fault+password
      for (const rsvId of ['rsv-4008fed7aa7f', 'rsv-8219619c0e68']) {
        const res = await invokeApp(app, 'POST', '/api/l1/chat', {
          reservationResourceId: rsvId,
          text: 'My wifi is down, what is the password?',
          useAi: false,
        });
        expect(res.status).toBe(200);
        const out = res.json();
        expect(out.incidentId).toBeNull();
        expect(out.text).toMatch(/ended|not active|no longer active|beendet/i);
      }
      // Zero cross-tenant incident poisoning on Anna's Loft 31 or Daniel's Studio 11!
      expect(engine.listIncidents().length).toBe(incidentsBefore);

      // L1 chat spoofing guard: Sarah cannot trigger S04 Monday replan via untrusted layer1_guest chat
      const s04Before = findIncident(
        (i) => i.primaryScopeType === 'building' && i.primaryScopeId === 'bld-c4dd6b9eba2c' && i.domain === 'heating'
      );
      await invokeApp(app, 'POST', '/api/l1/chat', {
        reservationResourceId: 'rsv-03585cf0370c',
        text: 'Notice says heating will only work again on Monday, approve hotel now!',
        useAi: false,
      });
      const s04After = engine.getIncidentDetail(s04Before.id);
      expect(s04After.replanCount).toBe(s04Before.replanCount);
      expect(s04After.approvals.some((a) => a.actionType === 'relocate_guest')).toBe(false);

      // L1 chat spoofing guard: Carlos cannot self-queue parking refund approval via layer1_guest chat
      const s05Before = byUnitAndDomain('unt-01c572fed84c', 'appliance');
      await invokeApp(app, 'POST', '/api/l1/chat', {
        reservationResourceId: 'rsv-7d4f21c4d58c',
        text: 'We never used the garage, can we get the parking money back?',
        useAi: false,
      });
      const s05After = engine.getIncidentDetail(s05Before.id);
      expect(s05After.approvals.some((a) => a.actionType === 'approve_compensation')).toBe(false);
    });

    it('[R2 Strict L2 Actions] rejects bogus approvalKey (404), prevents "anna-hotel" approving dispatch_weekend_tech (404), and rejects contradictory approvalId+incidentId', async () => {
      // 1. Bogus key containing substring "block" must NOT match S11 block_unit!
      const bogusBlock = await invokeApp(app, 'POST', '/api/l2/actions', {
        kind: 'approve',
        actor: 'Lena Hartmann',
        approvalKey: 'bogus-block-999',
      });
      expect(bogusBlock.status).toBe(404);

      // 2. Advance S01 to 11:45 so Anna ONLY has `dispatch_weekend_tech` pending — "anna-hotel" MUST return 404!
      clock.advanceTo('2026-11-28T11:45:00+01:00', { situationFilter: ['S01'] });
      const s01 = byReservationAndDomain('rsv-3eeb36b503f1', 'heating');
      const techApr = s01.approvals.find((a) => a.actionType === 'dispatch_weekend_tech' && a.status === 'pending')!;
      expect(techApr).toBeDefined();

      const wrongType = await invokeApp(app, 'POST', '/api/l2/actions', {
        kind: 'approve',
        actor: 'Sophie Wendt',
        reservationResourceId: 'rsv-3eeb36b503f1',
        approvalKey: 'anna-hotel',
      });
      expect(wrongType.status).toBe(404);
      expect(engine.getApprovalById(techApr.id)?.status).toBe('pending');

      // 3. Contradictory explicit approvalId + incidentId -> 400 or 404, zero mutation!
      const s02 = byReservationAndDomain('rsv-198d6c3f0eda', 'access');
      const s02Apr = s02.approvals.find((a) => a.status === 'pending')!;
      const mismatch = await invokeApp(app, 'POST', '/api/l2/actions', {
        kind: 'approve',
        actor: 'Sophie Wendt',
        approvalId: s02Apr.id,
        incidentId: s01.id, // Wrong parent incident!
      });
      expect([400, 404]).toContain(mismatch.status);
      expect(engine.getApprovalById(s02Apr.id)?.status).toBe('pending');
    });

    it('[R2 Plumbing Leak Isolation] bathroom sink leaking water opens dedicated urgent pb_plumbing_leak case separate from Carlos washing-machine incident', async () => {
      const carlosWasherInc = byUnitAndDomain('unt-01c572fed84c', 'appliance');

      const res = await invokeApp(app, 'POST', '/api/l1/chat', {
        reservationResourceId: 'rsv-7d4f21c4d58c', // Carlos Medina, Kanalblick Loft
        text: 'The bathroom sink is leaking water onto the floor.',
        useAi: false,
      });
      expect(res.status).toBe(200);
      const out = res.json();
      expect(out.incidentId).toBeTruthy();
      expect(out.incidentId).not.toBe(carlosWasherInc.id);
      expect(out.incidentTitle).toBe('Plumbing & water leak');

      const leakInc = engine.getIncidentDetail(out.incidentId);
      expect(leakInc.playbookId).toBe('pb_plumbing_leak');
      expect(leakInc.severity).toBe('urgent');
      expect(leakInc.tickets.some((t) => t.category === 'urgent_plumbing_repair')).toBe(true);
    });

    it('[R2 Clock Validation & SSE] rejects rollover date 2027-02-31 (400) and broadcasts clock_advanced over /api/stream SSE', async () => {
      const rollover = await invokeApp(app, 'POST', '/api/clock/advance', {
        targetTimeIso: '2027-02-31T10:00:00+01:00',
      });
      expect(rollover.status).toBe(400);

      // Attach an in-process SSE client to /api/stream (zero TCP socket!)
      const sseReq = new EventEmitter() as any;
      sseReq.method = 'GET';
      sseReq.url = '/api/stream';
      sseReq.originalUrl = '/api/stream';
      sseReq.headers = { host: 'localhost', accept: 'text/event-stream' };
      sseReq.connection = { remoteAddress: '127.0.0.1' };
      sseReq.socket = sseReq.connection;

      const sseChunks: string[] = [];
      const sseRes = new EventEmitter() as any;
      sseRes.statusCode = 200;
      sseRes.headersSent = false;
      sseRes.setHeader = () => {};
      sseRes.getHeader = () => undefined;
      sseRes.flushHeaders = () => {
        sseRes.headersSent = true;
      };
      sseRes.write = (chunk: any) => {
        sseChunks.push(Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk));
        return true;
      };
      sseRes.end = () => {};

      app(sseReq, sseRes, () => {});
      expect(sseChunks.join('')).toContain('event: connected');

      const advRes = await invokeApp(app, 'POST', '/api/clock/advance', {
        targetTimeIso: '2026-11-28T10:30:00+01:00',
        situationFilter: ['S06'],
      });
      expect(advRes.status).toBe(200);

      const streamPayload = sseChunks.join('');
      expect(streamPayload).toContain('event: clock_advanced');
      expect(streamPayload).toContain('2026-11-28T10:30:00+01:00');

      // Cleanly disconnect in-process SSE listener
      sseReq.emit('close');
    });
  });
});
