/**
 * Express REST + Server-Sent Events (SSE) API Server — Arbio Ops Brain (Layer 3)
 *
 * Exposes the shared cross-layer HTTP contracts consumed by:
 *   - Layer 1 (Guest Auto-Solve & Intake): GET /api/context/:reservationId, POST /api/events, POST /api/ai/draft-reply
 *   - Layer 2 (Agent Copilot): GET /api/incidents/:id, POST /api/approvals/:id/decide, POST /api/conflicts/:id/patch-kb
 *   - Layer 3 (Ops Command Board): GET /api/snapshot, POST /api/clock/advance|step|reset, GET /api/stream (SSE)
 */

import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import cors from 'cors';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { OpsDatabase } from '../db/database.js';
import { PostgresMirrorAdapter } from '../db/postgresAdapter.js';
import { MongoVectorStoreAdapter } from '../db/mongoVectorStore.js';
import { ControlPlaneEngine } from '../engine/controlPlane.js';
import { ReplayClock } from '../engine/replayClock.js';
import { getRecentLogs, logEvent } from '../engine/logger.js';
import { AI_CONFIG } from '../../shared/config.js';
import {
  draftGuestSafeReply,
  extractStructuredEvent,
  getAiBudgetStats,
  summarizeInternalHandoff,
} from '../ai/geminiService.js';
import { runTruthReconciledRag } from '../ai/ragPipeline.js';
import { doesIncidentApplyToReservation, registerCrossLayerRoutes } from './crossLayerRoutes.js';
import type { IncidentDetail, SystemSnapshotResponse, TicketStatus } from '../../shared/types.js';

const FAULT_DOMAIN_ENUM = z.enum([
  'heating',
  'access',
  'mould_health',
  'cleanliness',
  'appliance',
  'safety_smoke_detector',
  'safety_emergency',
  'building_utility',
  'turnover_conflict',
  'extension',
  'double_booking',
  'wifi',
  'noise_complaint',
  'pests',
  'compensation_claim',
  'pet_policy',
  'guest_request',
  'knowledge_drift',
]);

const isoTimestampSchema = z
  .string()
  .refine(
    (s) => {
      const m = s.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/);
      if (!m) return false;
      const y = Number(m[1]);
      const mo = Number(m[2]);
      const d = Number(m[3]);
      const hh = Number(m[4]);
      const mm = Number(m[5]);
      const ss = m[6] !== undefined ? Number(m[6]) : 0;
      if (mo < 1 || mo > 12 || d < 1 || d > 31 || hh > 23 || mm > 59 || ss > 59) return false;
      const dt = new Date(Date.UTC(y, mo - 1, d));
      if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return false;
      return !Number.isNaN(Date.parse(s));
    },
    { message: 'Must be a valid calendar ISO-8601 timestamp with timezone offset' }
  );

function httpStatusForError(err: any, fallback = 400): number {
  if (typeof err?.statusCode === 'number') return err.statusCode;
  const msg = String(err?.message || '');
  if (/not found/i.test(msg)) return 404;
  if (/closed|already|cannot|not pending|conflict|firewall|forbidden|owner/i.test(msg)) return 409;
  return fallback;
}

export function createApp(options?: { dbPath?: string; dataDir?: string }) {
  const opsDb = new OpsDatabase(options?.dbPath || process.env.DB_PATH || ':memory:');
  const postgresMirror = new PostgresMirrorAdapter();
  const vectorStore = new MongoVectorStoreAdapter();
  const engine = new ControlPlaneEngine(opsDb, options?.dataDir);
  const clock = new ReplayClock(engine);
  engine.initializeSnapshot();

  // Optional live PostgreSQL + MongoDB Atlas Vector DB boot (graceful local fallback when env vars unset)
  void postgresMirror.connectIfConfigured();
  void vectorStore.connectIfConfigured().then(() => vectorStore.syncFromOpsDb(opsDb));

  // Track active SSE clients so bridge routes (e.g. teachback_created) can push live events too
  const sseClients = new Set<Response>();
  const broadcastSse = (type: string, payload: unknown) => {
    const chunk = `event: ${type}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const client of sseClients) {
      try {
        client.write(chunk);
      } catch {
        sseClients.delete(client);
      }
    }
  };

  // Mirror incident updates to PostgreSQL & re-sync vector store on KB conflict patches / resets
  engine.subscribe((evt) => {
    if (evt.type === 'conflict_resolved' || evt.type === 'snapshot_reset') {
      void vectorStore.syncFromOpsDb(opsDb);
    }
    if (postgresMirror.enabled && evt.payload && typeof evt.payload === 'object' && 'id' in (evt.payload as any)) {
      const maybeInc = evt.payload as any;
      if (typeof maybeInc.id === 'string' && maybeInc.id.startsWith('inc-')) {
        void postgresMirror.mirrorIncident(maybeInc);
      }
    }
  });

  const app = express();
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });
  app.use(cors());
  app.use(express.json({ limit: '512kb' }));

  // Unified Cross-Layer Bridge (Layer 1 Front Desk ↔ Layer 2 Sous ↔ Layer 3 Control Plane)
  registerCrossLayerRoutes(app, engine, broadcastSse);

  // Serve synthetic data pack & integrated Layer 1/2 Arbio Ark prototype on the exact same origin
  const dataRoot = path.resolve(process.cwd(), 'data');
  if (fs.existsSync(dataRoot) && process.env.DISABLE_PUBLIC_DATA !== 'true') {
    app.use('/data', express.static(dataRoot));
    app.use('/arbio-bbh-2026/data', express.static(dataRoot));
  }
  const prototypeRoot = path.resolve(process.cwd(), 'prototype');
  if (fs.existsSync(prototypeRoot)) {
    app.use(
      '/prototype',
      express.static(prototypeRoot, {
        etag: false,
        setHeaders: (res) => {
          res.setHeader('Cache-Control', 'no-store');
        },
      })
    );
  }

  const buildSnapshot = (): SystemSnapshotResponse => {
    const incidents = engine.listIncidents();
    const conflicts = engine.listConflicts();
    const turnoverLocks = engine.listTurnoverLocks();
    const outboundSyncs = engine.listOutboundSyncs();
    const openIncidents = incidents.filter((i) => i.status !== 'closed');
    const pendingApprovals = incidents.reduce(
      (sum, inc) => sum + inc.approvals.filter((a) => a.status === 'pending').length,
      0
    );
    const replanEvents = incidents.reduce((sum, inc) => sum + inc.replanCount, 0);

    return {
      clock: clock.getClockState(),
      incidents,
      conflicts,
      turnoverLocks,
      outboundSyncs,
      aiBudget: getAiBudgetStats(),
      stats: {
        openIncidents: openIncidents.length,
        urgentIncidents: openIncidents.filter((i) => i.severity === 'urgent').length,
        pendingApprovals,
        activeConflicts: conflicts.filter((c) => !c.resolved).length,
        replanEvents,
        preventedCrises: engine.getPreventedCrisesCount(),
      },
    };
  };

  // Health & Arbio Stack Telemetry
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'arbio-ops-brain-layer3',
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
      clock: clock.getClockState().currentTime,
      stack: {
        runtime: 'Express + TypeScript + React',
        relationalDb: postgresMirror.enabled ? 'PostgreSQL (Live Mirror) + SQLite' : 'Postgres-Compatible SQLite (Local)',
        vectorDb: vectorStore.usingLiveMongo ? 'MongoDB Vector DB (Live)' : 'MongoDB-Compatible Local Vector Store',
        aiOrchestrator: 'LangChain TypeScript (@langchain/core + @langchain/google-genai)',
        langSmithTracing: AI_CONFIG.langSmith.enabled ? AI_CONFIG.langSmith.project : 'disabled (set LANGCHAIN_API_KEY)',
        issueTrackerSync: 'Linear GraphQL Outbound Sync',
      },
    });
  });

  // OpenAPI 3.0 machine-readable contract for Layer 1 & Layer 2 teammates (TS or Python)
  app.get('/api/openapi.json', (_req, res) => {
    res.json({
      openapi: '3.0.3',
      info: {
        title: 'Arbio Ops Brain — Layer 3 Control Plane API',
        version: '1.0.0',
        description: 'Cross-layer REST + SSE contract for Layer 1 (Guest Auto-Solve), Layer 2 (Agent Copilot), and Layer 3 (Ops Control Plane).',
      },
      paths: {
        '/api/health': { get: { summary: 'Health, simulated clock, and active Arbio stack telemetry' } },
        '/api/snapshot': { get: { summary: 'Full operational snapshot (incidents, tickets, approvals, conflicts, locks, outbound syncs)' } },
        '/api/context/{reservationId}': { get: { summary: 'Layer 1/2 Grounded Fact Ledger, quarantined stale KB, guest-safe incidents, and autoReplyPermit' } },
        '/api/rag/compare': { post: { summary: 'Compare Naive MongoDB Vector RAG vs Layer 3 Truth-Reconciled LangChain RAG' } },
        '/api/events': { post: { summary: 'Idempotently ingest guest/device/agent events with correlation & dynamic re-planning' } },
        '/api/approvals/{id}/decide': { post: { summary: 'Approve (execute saga) or Reject (with mandatory overrideReason)' } },
        '/api/incidents/{id}/relocation-consent': { post: { summary: 'Process 10 Relocation Saga Step 2: Commit (move + cleanings + manual guide) or Rollback (release hold + refund)' } },
        '/api/incidents/{id}/verify-fix': { post: { summary: 'Mark physical/operational fix verified (Close Guard step 1)' } },
        '/api/incidents/{id}/notify-guest': { post: { summary: 'Record guest notification after fix via Conduit (Close Guard step 2)' } },
        '/api/incidents/{id}/close': { post: { summary: 'Attempt guarded close (returns HTTP 409 with exact blockers if invariants unmet)' } },
        '/api/conflicts/{id}/patch-kb': { post: { summary: 'Self-heal stale knowledge entry in SQLite + MongoDB Vector Store' } },
        '/api/clock/advance': { post: { summary: 'Advance Replay Clock to ISO timestamp with counterfactual crisis prevention' } },
        '/api/clock/step': { post: { summary: 'Step Replay Clock forward by one scheduled event' } },
        '/api/clock/reset': { post: { summary: 'Reset Replay Clock & SQLite projections back to Sat 28 Nov 10:00 CET' } },
        '/api/ai/draft-reply': { post: { summary: 'LangChain + Gemini guest-safe multilingual reply strictly bounded by non-quarantined facts' } },
        '/api/ai/handoff-brief': { post: { summary: 'LangChain + Gemini 3-bullet internal shift handoff summary' } },
        '/api/stream': { get: { summary: 'Server-Sent Events (SSE) live state stream' } },
      },
    });
  });

  // Truth-Reconciled MongoDB Vector RAG vs Naive RAG Comparison Endpoint
  const ragCompareSchema = z.object({
    reservationResourceId: z.string().trim().min(4),
    query: z.string().trim().min(2).max(1000),
  });
  app.post('/api/rag/compare', async (req, res) => {
    const parsed = ragCompareSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid RAG compare input', issues: parsed.error.issues });
    }
    try {
      const comparison = await runTruthReconciledRag({
        opsDb,
        vectorStore,
        reservationResourceId: parsed.data.reservationResourceId,
        query: parsed.data.query,
        currentTime: engine.getCurrentTime(),
      });
      res.json(comparison);
    } catch (err: any) {
      res.status(httpStatusForError(err, 404)).json({ error: err.message });
    }
  });

  // Full Layer 3 Ops Command Board snapshot
  app.get('/api/snapshot', (_req, res) => {
    res.json(buildSnapshot());
  });

  // Live visual portfolio projection (Cities -> Properties -> Buildings -> Units + live battery/guest/case status)
  app.get('/api/portfolio', (_req, res) => {
    const db = opsDb.db;
    const allLocs = db.prepare('SELECT * FROM locations ORDER BY pms_id ASC').all() as Array<Record<string, any>>;
    const openIncs = engine.listIncidents().filter((i) => i.status !== 'closed');
    const today = engine.getCurrentTime().slice(0, 10);

    const properties = allLocs.filter((l) => l.layer === 'property');
    const buildings = allLocs.filter((l) => l.layer === 'building');
    const units = allLocs.filter((l) => l.layer === 'unit');

    const result = properties.map((p) => {
      const propRaw = JSON.parse(p.raw_json as string);
      const propBlds = buildings
        .filter((b) => b.parent_pms_id === p.pms_id)
        .map((b) => {
          const bldIncidents = openIncs.filter(
            (inc) => inc.primaryScopeType === 'building' && inc.primaryScopeId === b.resource_id
          );
          const bldUnits = units
            .filter((u) => u.parent_pms_id === b.pms_id)
            .map((u) => {
              const lock = db
                .prepare(`SELECT battery_level, lock_state FROM smart_lock_devices WHERE location_resource_id = ? AND provider = 'vendor_b' LIMIT 1`)
                .get(u.resource_id) as { battery_level: number | null; lock_state: string } | undefined;
              const currentStay = db
                .prepare(
                  `SELECT resource_id, guest_name, lifecycle_state, arrival_date, departure_date FROM reservations
                   WHERE unit_resource_id = ? AND lifecycle_state IN ('during_stay', 'confirmed', 'pre_checkin')
                     AND arrival_date <= date(?, '+1 day') AND departure_date >= ?
                   ORDER BY arrival_date ASC LIMIT 1`
                )
                .get(u.resource_id, today, today) as Record<string, any> | undefined;
              const unitIncs = openIncs.filter((inc) => inc.unitResourceIds.includes(u.resource_id as string));
              const highestSeverity = unitIncs.some((i) => i.severity === 'urgent')
                ? 'urgent'
                : unitIncs.some((i) => i.severity === 'high')
                  ? 'high'
                  : unitIncs.length > 0
                    ? 'medium'
                    : 'ok';

              return {
                unitResourceId: u.resource_id as string,
                name: u.name as string,
                batteryLevel: lock?.battery_level ?? null,
                lockState: lock?.lock_state ?? null,
                currentGuest: currentStay
                  ? {
                      reservationId: currentStay.resource_id as string,
                      guestName: currentStay.guest_name as string,
                      status: currentStay.lifecycle_state as string,
                    }
                  : null,
                status: highestSeverity,
                openIncidents: unitIncs.map((i) => ({
                  id: i.id,
                  title: i.title,
                  domain: i.domain,
                  severity: i.severity,
                  scopeType: i.primaryScopeType,
                  pendingApprovals: i.approvals.filter((a) => a.status === 'pending').length,
                  replanCount: i.replanCount,
                })),
              };
            });

          return {
            buildingResourceId: b.resource_id as string,
            name: b.name as string,
            buildingAlerts: bldIncidents.map((i) => ({
              id: i.id,
              title: i.title,
              severity: i.severity,
              affectedGuests: i.displayMeta.guestNames.map((g) => g.guestName),
            })),
            units: bldUnits,
          };
        });

      return {
        propertyResourceId: p.resource_id as string,
        name: p.name as string,
        city: p.city as string,
        address: propRaw?.profile?.address?.publicAddress || '',
        buildings: propBlds,
      };
    });

    res.json(result);
  });

  // Reference data for L1 Guest Simulator & UI pickers
  app.get('/api/reservations', (_req, res) => {
    const rows = opsDb.db
      .prepare(
        `SELECT r.resource_id, r.unit_resource_id, l.name as unit_name, l.city,
                r.guest_name, r.guest_language, r.channel_name, r.lifecycle_state,
                r.payment_state, r.arrival_date, r.departure_date
         FROM reservations r
         JOIN locations l ON l.resource_id = r.unit_resource_id
         WHERE r.departure_date >= '2026-11-10' AND r.arrival_date <= '2026-12-10'
         ORDER BY r.arrival_date ASC`
      )
      .all();
    res.json(rows);
  });

  app.get('/api/replay-events', (_req, res) => {
    res.json({
      clock: clock.getClockState(),
      events: clock.getAllReplayEvents(),
    });
  });

  app.get('/api/logs', (_req, res) => {
    res.json(getRecentLogs(100));
  });

  // =========================================================================
  // LAYER 1 & LAYER 2 CONTRACT: Grounded Context Compiler & Auto-Reply Permit
  // =========================================================================
  app.get('/api/context/:reservationId', (req, res) => {
    try {
      const ctx = engine.getCompiledContext(req.params.reservationId);
      res.json(ctx);
    } catch (err: any) {
      res.status(httpStatusForError(err, 404)).json({ error: err.message });
    }
  });

  // Ingest ANY new plain-text ops email dynamically at runtime (entityMatcher links to unit/building!)
  const emailIngestSchema = z.object({
    fromName: z.string().trim().min(1),
    fromEmail: z.string().trim().min(3),
    subject: z.string().trim().min(1),
    body: z.string().trim().min(1),
    receivedAt: isoTimestampSchema.optional(),
  });
  app.post('/api/emails', (req, res) => {
    const parsed = emailIngestSchema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ error: 'Invalid email payload', issues: parsed.error.issues });
    try {
      const out = engine.ingestPlainTextEmail(parsed.data);
      res.json(out);
    } catch (err: any) {
      res.status(httpStatusForError(err, 400)).json({ error: err.message });
    }
  });

  // =========================================================================
  // IDEMPOTENT EVENT INGESTION (Layer 1, Layer 2, Webhooks)
  // =========================================================================
  const eventSchema = z.object({
    idempotencyKey: z.string().optional(),
    occurredAt: isoTimestampSchema.optional(),
    source: z.enum([
      'snapshot',
      'detector',
      'replay',
      'layer1_guest',
      'layer2_agent',
      'email',
      'iot_device',
      'external_tool',
      'timer',
    ]),
    eventType: z.string().trim().min(1),
    situationId: z.string().optional(),
    reservationResourceId: z.string().optional(),
    unitResourceId: z.string().optional(),
    buildingResourceId: z.string().optional(),
    domain: FAULT_DOMAIN_ENUM.optional(),
    actor: z.string().optional(),
    text: z.string().optional(),
    payload: z.record(z.unknown()).optional(),
    useAiExtraction: z.boolean().optional(),
  });

  app.post('/api/events', async (req, res) => {
    const parsed = eventSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid OpsEventInput', issues: parsed.error.issues });
    }

    const body = parsed.data;

    try {
      // Pre-validate referenced entity IDs so unknown IDs return 404 without writing orphan/unprocessed events
      if (body.reservationResourceId) {
        const resExists = opsDb.db
          .prepare('SELECT resource_id FROM reservations WHERE resource_id = ?')
          .get(body.reservationResourceId);
        if (!resExists) {
          return res.status(404).json({ error: `Reservation not found: ${body.reservationResourceId}` });
        }
      }
      if (body.unitResourceId) {
        const unitExists = opsDb.db
          .prepare("SELECT resource_id FROM locations WHERE resource_id = ? AND layer = 'unit'")
          .get(body.unitResourceId);
        if (!unitExists) {
          return res.status(404).json({ error: `Unit not found: ${body.unitResourceId}` });
        }
      }
      if (body.buildingResourceId) {
        const bldExists = opsDb.db
          .prepare("SELECT resource_id FROM locations WHERE resource_id = ? AND layer = 'building'")
          .get(body.buildingResourceId);
        if (!bldExists) {
          return res.status(404).json({ error: `Building not found: ${body.buildingResourceId}` });
        }
      }

      let domain = body.domain;
      let extraction = null;

      if (body.useAiExtraction && body.text) {
        extraction = await extractStructuredEvent(body.text);
        if (!domain) domain = extraction.domain;
      }

      const result = engine.ingestEvent({ ...body, domain });
      const context = body.reservationResourceId
        ? engine.getCompiledContext(body.reservationResourceId)
        : null;

      res.json({ ...result, extraction, guestContext: context });
    } catch (err: any) {
      res.status(httpStatusForError(err, 400)).json({ error: err.message });
    }
  });

  // =========================================================================
  // INCIDENTS, TICKETS, APPROVALS & CLOSE GUARD
  // =========================================================================
  app.get('/api/incidents/:id', (req, res) => {
    try {
      res.json(engine.getIncidentDetail(req.params.id));
    } catch (err: any) {
      res.status(httpStatusForError(err, 404)).json({ error: err.message });
    }
  });

  app.post('/api/tickets/:id/status', (req, res) => {
    const schema = z.object({
      status: z.enum(['open', 'in_progress', 'blocked', 'waiting_owner', 'waiting_approval', 'verification_failed', 'done', 'cancelled']),
      actor: z.string().trim().min(1, 'actor must be a non-empty string').default('Ops Agent'),
      note: z.string().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid ticket update payload', issues: parsed.error.issues });
    try {
      const detail = engine.updateTicketStatus(req.params.id, parsed.data.status as TicketStatus, parsed.data.actor, parsed.data.note);
      res.json(detail);
    } catch (err: any) {
      res.status(httpStatusForError(err, 409)).json({ error: err.message });
    }
  });

  app.post('/api/approvals/:id/decide', (req, res) => {
    const schema = z.object({
      decision: z.enum(['approved', 'rejected']),
      decidedBy: z.string().trim().min(1).default('Sophie Wendt'),
      overrideReason: z.string().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid approval decision payload', issues: parsed.error.issues });
    if (parsed.data.decision === 'rejected' && (!parsed.data.overrideReason || parsed.data.overrideReason.trim().length < 3)) {
      return res.status(400).json({ error: 'overrideReason (at least 3 characters) is required when rejecting an approval.' });
    }
    try {
      const out = engine.decideApproval({ approvalId: req.params.id, ...parsed.data });
      res.json(out);
    } catch (err: any) {
      res.status(httpStatusForError(err, 400)).json({ error: err.message });
    }
  });

  app.post('/api/incidents/:id/relocation-consent', (req, res) => {
    const schema = z.object({
      accepted: z.boolean(),
      actor: z.string().trim().min(1).default('Guest Communication'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid relocation consent payload', issues: parsed.error.issues });
    try {
      res.json(
        engine.resolveRelocationConsent({
          incidentId: req.params.id,
          accepted: parsed.data.accepted,
          actor: parsed.data.actor,
        })
      );
    } catch (err: any) {
      res.status(httpStatusForError(err, 409)).json({ error: err.message });
    }
  });

  app.post('/api/incidents/:id/verify-fix', (req, res) => {
    const schema = z.object({
      verifiedBy: z.string().trim().min(1).default('Property Management'),
      note: z.string().max(1000).optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ error: 'Invalid verify-fix payload', issues: parsed.error.issues });
    try {
      res.json(engine.verifyIncidentFix(req.params.id, parsed.data.verifiedBy, parsed.data.note));
    } catch (err: any) {
      res.status(httpStatusForError(err, 404)).json({ error: err.message });
    }
  });

  app.post('/api/incidents/:id/notify-guest', (req, res) => {
    const schema = z.object({
      sentBy: z.string().trim().min(1).default('Guest Communication'),
      messageBody: z
        .string()
        .trim()
        .min(1)
        .max(4000)
        .default('Your issue has been resolved. Please let us know if you need anything else!'),
      targetReservationIds: z.array(z.string().min(4)).optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ error: 'Invalid notify-guest payload', issues: parsed.error.issues });
    try {
      const notifyFn = engine.notifyIncidentGuest.bind(engine) as (
        incidentId: string,
        sentBy: string,
        messageBody: string,
        targetReservationIds?: string[]
      ) => IncidentDetail;
      res.json(
        notifyFn(req.params.id, parsed.data.sentBy, parsed.data.messageBody, parsed.data.targetReservationIds)
      );
    } catch (err: any) {
      res.status(httpStatusForError(err, 404)).json({ error: err.message });
    }
  });

  app.post('/api/incidents/:id/close', (req, res) => {
    const schema = z.object({ actor: z.string().trim().min(1).default('Ops Lead') });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ error: 'Invalid close payload', issues: parsed.error.issues });
    try {
      const result = engine.closeIncident(req.params.id, parsed.data.actor);
      if (!result.closed) {
        return res.status(409).json(result);
      }
      res.json(result);
    } catch (err: any) {
      res.status(httpStatusForError(err, 404)).json({ error: err.message });
    }
  });

  app.post('/api/conflicts/:id/patch-kb', (req, res) => {
    const schema = z.object({ actor: z.string().trim().min(1).default('Property Management') });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ error: 'Invalid patch-kb payload', issues: parsed.error.issues });
    try {
      res.json(engine.patchKnowledgeConflict(req.params.id, parsed.data.actor));
    } catch (err: any) {
      res.status(httpStatusForError(err, 404)).json({ error: err.message });
    }
  });

  // =========================================================================
  // REPLAY CLOCK (Time Slider & Counterfactual Demo Controls)
  // =========================================================================
  app.post('/api/clock/advance', (req, res) => {
    const schema = z.object({
      targetTimeIso: isoTimestampSchema,
      situationFilter: z.array(z.string()).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid targetTimeIso or situationFilter', issues: parsed.error.issues });

    try {
      const out = clock.advanceTo(parsed.data.targetTimeIso, {
        situationFilter: parsed.data.situationFilter,
      });
      broadcastSse('clock_advanced', {
        clock: out.clock,
        firedEvents: out.firedEvents.length,
        preventedEvents: out.preventedEvents.length,
        firedTimers: out.firedTimers,
      });
      res.json({ ...out, snapshot: buildSnapshot() });
    } catch (err: any) {
      res.status(httpStatusForError(err, 400)).json({ error: err.message });
    }
  });

  app.post('/api/clock/step', (req, res) => {
    const schema = z.object({
      situationFilter: z.array(z.string()).optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ error: 'Invalid situationFilter', issues: parsed.error.issues });

    try {
      const out = clock.stepNext(parsed.data.situationFilter);
      broadcastSse('clock_advanced', {
        clock: out.clock,
        firedEvents: out.firedEvents.length,
        preventedEvents: out.preventedEvents.length,
        firedTimers: out.firedTimers,
      });
      res.json({ ...out, snapshot: buildSnapshot() });
    } catch (err: any) {
      res.status(httpStatusForError(err, 400)).json({ error: err.message });
    }
  });

  app.post('/api/clock/reset', (_req, res) => {
    clock.reset();
    res.json(buildSnapshot());
  });

  // =========================================================================
  // GEMINI AI BOUNDARY ENDPOINTS (Grounded Guest Draft & Shift Handoff Brief)
  // =========================================================================
  app.post('/api/ai/draft-reply', async (req, res) => {
    const schema = z.object({
      reservationResourceId: z.string().trim().min(4),
      incidentId: z.string().optional(),
      guestMessage: z.string().max(2000).optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ error: 'Invalid draft-reply payload', issues: parsed.error.issues });
    try {
      const ctx = engine.getCompiledContext(parsed.data.reservationResourceId);
      const inc = parsed.data.incidentId ? engine.getIncidentDetail(parsed.data.incidentId) : null;
      if (inc && !doesIncidentApplyToReservation(inc, ctx, engine.getCurrentTime())) {
        return res.status(403).json({
          error: 'Forbidden: incidentId does not belong to this reservation or active stay.',
        });
      }
      const draft = await draftGuestSafeReply(ctx, inc, parsed.data.guestMessage);
      res.json(draft);
    } catch (err: any) {
      res.status(httpStatusForError(err, 404)).json({ error: err.message });
    }
  });

  app.post('/api/ai/handoff-brief', async (req, res) => {
    const schema = z.object({ incidentId: z.string().trim().min(4) });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ error: 'Invalid handoff-brief payload', issues: parsed.error.issues });
    try {
      const inc = engine.getIncidentDetail(parsed.data.incidentId);
      const brief = await summarizeInternalHandoff(inc);
      res.json(brief);
    } catch (err: any) {
      res.status(httpStatusForError(err, 404)).json({ error: err.message });
    }
  });

  // =========================================================================
  // REAL-TIME SSE STREAM (Layer 2 Copilot & Layer 3 Ops Board)
  // =========================================================================
  app.get('/api/stream', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    sseClients.add(res);
    res.write(`event: connected\ndata: ${JSON.stringify({ at: clock.getClockState().currentTime })}\n\n`);
    const unsub = engine.subscribe((evt) => {
      res.write(`event: ${evt.type}\ndata: ${JSON.stringify(evt.payload)}\n\n`);
    });

    req.on('close', () => {
      sseClients.delete(res);
      unsub();
      res.end();
    });
  });

  // JSON 404 for unknown /api/* routes (never fall through to HTML)
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API route not found' });
  });

  // Serve built React frontend in production mode
  const webDist = path.resolve(process.cwd(), 'web', 'dist');
  if (fs.existsSync(webDist)) {
    app.use(express.static(webDist));
    app.get('*', (req, res, next) => {
      if (
        req.path.startsWith('/api') ||
        req.path.startsWith('/prototype') ||
        req.path.startsWith('/data') ||
        req.path.startsWith('/arbio-bbh-2026')
      ) {
        return next();
      }
      res.sendFile(path.join(webDist, 'index.html'));
    });
  }

  // Express JSON error-handling middleware (never leaks HTML stack traces or local filesystem paths)
  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    const status =
      typeof err?.status === 'number'
        ? err.status
        : typeof err?.statusCode === 'number'
          ? err.statusCode
          : err?.type === 'entity.too.large'
            ? 413
            : err?.type === 'entity.parse.failed'
              ? 400
              : 500;
    const message =
      err?.type === 'entity.parse.failed'
        ? 'Malformed JSON request body'
        : err?.type === 'entity.too.large'
          ? 'Request payload too large'
          : status >= 500
            ? 'Internal server error'
            : String(err?.message || 'Bad request');
    if (res.headersSent) return;
    res.status(status).json({ error: message });
  });

  return { app, opsDb, engine, clock };
}

// Direct server boot when run via `tsx server/api/server.ts` or `node dist/server/api/server.js`
const isMain =
  process.argv[1] &&
  (path.resolve(process.argv[1]).endsWith(path.join('api', 'server.ts')) ||
    path.resolve(process.argv[1]).endsWith(path.join('api', 'server.js')));
if (isMain) {
  const port = Number(process.env.PORT || 3001);
  const { app } = createApp({ dbPath: process.env.DB_PATH || './arbio_ops.db' });
  app.listen(port, () => {
    logEvent('info', 'server', 'listening', {
      port,
      url: `http://localhost:${port}`,
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
    });
  });
}
