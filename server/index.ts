import express, { type Request } from 'express';
import { createServer } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { resolve } from 'node:path';
import QRCode from 'qrcode';
import { z, ZodError } from 'zod';
import { connect, transaction, read, first, id, iso, check, Fault, close } from './db';
import { seed, demoMode } from './seed';
import { caseDetail, desk } from './views';
import { listSituations, situationDetail } from './situation-views';
import { registerGuest, cookie, guestAccess, setSession } from './guest';
import {
  activeRule,
  event,
  linkCase,
  message,
  milestone,
  PROPERTY,
  transition,
  unlinkCase,
} from './workflow';
import { parseFixtureRule, preview, ruleSchema, teams } from './rules';
import {
  createVoiceToken,
  extractRule,
  partnerStatus,
  readInsights,
  suggestReply,
} from './partners';
import { tick } from './worker';
import { closeLiveStreams, openLiveStream, staffTopic } from './live';

await connect();
await transaction(seed);
const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '32kb' }));
app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  if (req.method !== 'GET') {
    const origin = req.get('origin');
    if (
      req.get('sec-fetch-site') === 'cross-site' ||
      (origin &&
        origin !== req.protocol + '://' + req.get('host') &&
        origin !== process.env.PUBLIC_BASE_URL)
    ) {
      res.status(403).json({ error: 'Use the original Relay page to send requests.' });
      return;
    }
  }
  next();
});
const limiter = new Map<string, { count: number; until: number }>();

function rate(key: string, max: number, seconds: number) {
  const time = Date.now();
  if (limiter.size > 1000) for (const [k, v] of limiter) if (v.until <= time) limiter.delete(k);
  let value = limiter.get(key);
  if (!value || value.until <= time) {
    value = { count: 0, until: time + seconds * 1000 };
    limiter.set(key, value);
  }
  check(++value.count <= max, 429, 'Too many requests. Try again shortly.');
}

app.use('/api/guest/verify/start', (req, _res, next) => {
  try {
    rate('verify:' + req.ip + ':' + String(req.body?.unit).slice(0, 120), 12, 900);
    next();
  } catch (e) {
    next(e);
  }
});
app.use('/api/guest/message', (req, _res, next) => {
  try {
    rate('report:' + req.ip, 60, 60);
    next();
  } catch (e) {
    next(e);
  }
});

async function staffAccess(req: Request, role?: string) {
  const key = cookie(req, 'relay_staff');
  const row = key
    ? await first(
        read(),
        `
          SELECT
            s.*,
            w.name,
            w.team,
            w.property_id,
            w.on_shift
          FROM
            sessions s
            JOIN workers w ON w.id = s.worker_id
          WHERE
            s.id = $1
            AND s.role IN ('operator', 'field')
            AND s.expires > now()
        `,
        [key],
      )
    : undefined;
  check(row, 401, 'Sign in to open the staff workspace.');
  if (role) check(row!.role === role, 403, 'This action requires guest care access.');
  return row!;
}

app.get('/api/info', async (_req, res) => {
  const demoProperties = demoMode
    ? await read().rows(
        `SELECT p.id,p.name,p.city FROM properties p
       WHERE EXISTS (SELECT 1 FROM workers w WHERE w.property_id=p.id) ORDER BY (p.id=$1) DESC,p.city,p.name`,
        [PROPERTY],
      )
    : [];
  const demoWorkers = demoMode
    ? await read().rows('SELECT id,name,team,property_id FROM workers ORDER BY name')
    : [];
  res.json({
    demo: demoMode,
    propertyId: PROPERTY,
    partners: partnerStatus(),
    demoProperties,
    demoWorkers,
  });
});

app.post('/api/staff/login', async (req, res) => {
  rate('login:' + req.ip, 30, 60);
  const { workerId, password } = z
    .object({ workerId: z.string().min(1).max(100), password: z.string().max(256).optional() })
    .parse(req.body);
  if (!demoMode) {
    const configured =
      process.env['STAFF_PASSWORD_' + workerId.toUpperCase().replaceAll(/[^A-Z0-9]/g, '_')];
    const entered = password || '';
    check(
      configured &&
        Buffer.byteLength(configured) === Buffer.byteLength(entered) &&
        timingSafeEqual(Buffer.from(configured), Buffer.from(entered)),
      401,
      'Staff credentials did not match.',
    );
  }
  const worker = await first(read(), 'SELECT * FROM workers WHERE id=$1', [workerId]);
  check(worker, 401, 'Staff credentials did not match.');
  const role = worker.team === 'Guest care' ? 'operator' : 'field',
    key = id('staff') + id('');
  await transaction(async (d) => {
    const old = cookie(req, 'relay_staff');
    if (old)
      await d.rows("DELETE FROM sessions WHERE id=$1 AND role IN ('operator','field')", [old]);
    await d.rows('INSERT INTO sessions(id,role,worker_id,expires) VALUES($1,$2,$3,$4)', [
      key,
      role,
      worker.id,
      iso(480),
    ]);
  });
  setSession(res, 'relay_staff', key, 480);
  res.json({ role, workerId });
});
registerGuest(app);
app.post('/api/voice/token', async (req, res) => {
  const guest = await guestAccess(req);
  if (!guest) await staffAccess(req);
  rate('voice:' + req.ip, 30, 60);
  check(partnerStatus().gradium, 503, 'Voice is unavailable. You can continue in text.');
  res.json(
    await createVoiceToken().catch(() => {
      throw new Fault(503, 'Voice is unavailable. You can continue in text.');
    }),
  );
});
const publicActor = (actor: Awaited<ReturnType<typeof staffAccess>>) => ({
  name: actor.name,
  team: actor.team,
  role: actor.role,
  worker_id: actor.worker_id,
});
app.get('/api/staff/session', async (req, res) => {
  const actor = await staffAccess(req);
  res.json(publicActor(actor));
});
app.get('/api/staff/live', async (req, res) => {
  const actor = await staffAccess(req);
  openLiveStream(res, [staffTopic(actor.property_id)], new Date(actor.expires).getTime());
});

app.get('/api/desk', async (req, res) => {
  const actor = await staffAccess(req, 'operator');
  res.json({ ...(await desk(read(), actor.property_id)), actor: publicActor(actor) });
});
app.get('/api/situations', async (req, res) => {
  const actor = await staffAccess(req, 'operator');
  res.json(await listSituations(read(), actor.property_id));
});
app.get('/api/situations/:id', async (req, res) => {
  const actor = await staffAccess(req, 'operator');
  const situation = await situationDetail(read(), req.params.id, actor.property_id);
  check(situation, 404, 'Situation not found for this property.');
  res.json(situation);
});
app.get('/api/field', async (req, res) => {
  const actor = await staffAccess(req);
  const { tasks, property, workers } = await desk(read(), actor.property_id);
  const visible =
    actor.role === 'operator'
      ? tasks
      : tasks.filter(
          (t) => t.team === actor.team && (!t.worker_id || t.worker_id === actor.worker_id),
        );
  const enriched = await Promise.all(
    visible.map(async (task) => {
      const context = await read().rows(
        `
          SELECT
            c.title,
            u.label,
            (
              SELECT
                m.body
              FROM
                messages m
                JOIN case_messages cm ON cm.message_id = m.id
              WHERE
                cm.case_id = c.id
                AND m.author = 'guest'
              ORDER BY
                m.created DESC
              LIMIT
                1
            ) AS symptom
          FROM
            cases c
            JOIN incident_cases ic ON ic.case_id = c.id
            JOIN units u ON u.id = c.unit_id
          WHERE
            ic.incident_id = $1
            AND c.unit_id IN (
              SELECT
                unit_id
              FROM
                task_units
              WHERE
                task_id = $2
            )
        `,
        [task.incident_id, task.id],
      );
      return { ...task, context };
    }),
  );
  res.json({
    actor: publicActor(actor),
    tasks: enriched,
    property,
    ...(actor.role === 'operator' ? { workers } : {}),
  });
});
app.get('/api/cases/:id', async (req, res) => {
  const actor = await staffAccess(req, 'operator');
  const data = await caseDetail(read(), req.params.id, actor.property_id);
  check(data, 404, 'Case not found.');
  res.json(data);
});
app.post('/api/cases/:id/takeover', async (req, res) => {
  const actor = await staffAccess(req, 'operator');
  await transaction(async (d) => {
    const detail = await caseDetail(d, req.params.id, actor.property_id);
    check(detail, 404, 'Case not found.');
    await d.rows(
      `
        UPDATE cases
        SET
          human = true,
          status = CASE
            WHEN status = 'open' THEN 'investigating'
            ELSE status
          END,
          next_update = CASE
            WHEN status = 'resolved' THEN NULL
            ELSE $2::timestamptz
          END
        WHERE
          id = $1
      `,
      [detail!.case.id, iso(15)],
    );
    await event(
      d,
      'case.takeover',
      'Guest care took over the conversation',
      actor.name,
      detail!.case.id,
    );
  });
  res.json({ ok: true });
});
app.post('/api/cases/:id/reply', async (req, res) => {
  const actor = await staffAccess(req, 'operator');
  const { text, internal } = z
    .object({ text: z.string().trim().min(1).max(1600), internal: z.boolean().optional() })
    .parse(req.body);
  await transaction(async (d) => {
    const detail = await caseDetail(d, req.params.id, actor.property_id);
    check(detail, 404, 'Case not found.');
    await message(d, detail!.case, 'operator', text, 'text', internal ? 'internal' : 'guest');
    if (!internal) await d.rows('UPDATE cases SET human=true WHERE id=$1', [detail!.case.id]);
    await event(
      d,
      internal ? 'case.note' : 'case.reply',
      internal ? 'Added an internal note' : 'Sent a guest reply',
      actor.name,
      detail!.case.id,
    );
  });
  res.json({ ok: true });
});
app.post('/api/cases/:id/suggest', async (req, res) => {
  const actor = await staffAccess(req, 'operator');
  const detail = await caseDetail(read(), req.params.id, actor.property_id);
  check(detail, 404, 'Case not found.');
  const messages = detail!.messages.map((m) => ({ role: m.author, text: m.body }));
  const suggestion = partnerStatus().gemini
    ? await suggestReply({ messages, verified: false, unitFacts: [] }).catch(() => null)
    : null;
  res.json(
    suggestion || {
      summary: messages.filter((m) => m.role === 'guest').at(-1)?.text || detail!.case.title,
      reply:
        'Thanks for letting us know. I’m reviewing what you’ve already tried and will follow up here.',
      model: null,
    },
  );
});
app.post('/api/rules/draft', async (req, res) => {
  const actor = await staffAccess(req, 'operator');
  const { text } = z.object({ text: z.string().trim().min(3).max(2000) }).parse(req.body);
  if (partnerStatus().gemini) {
    const output = await extractRule(text, actor.property_id, teams).catch(() => null);
    if (output) {
      res.json(output);
      return;
    }
  }
  res.json({ fields: parseFixtureRule(text, actor.property_id), model: null });
});
app.post('/api/rules/preview', async (req, res) => {
  const actor = await staffAccess(req, 'operator');
  const rule = ruleSchema.parse(req.body);
  check(rule.propertyId === actor.property_id, 400, 'Choose the current property.');
  res.json({ examples: preview(rule) });
});
app.post('/api/rules/publish', async (req, res) => {
  const actor = await staffAccess(req, 'operator');
  const { spec, instruction } = z
    .object({ spec: ruleSchema, instruction: z.string().trim().max(2000) })
    .parse(req.body);
  check(spec.propertyId === actor.property_id, 400, 'Choose the current property.');
  const result = await transaction(async (d) => {
    const current = await activeRule(d, actor.property_id),
      version = (current?.version || 0) + 1,
      key = id('rule');
    await d.rows('INSERT INTO rules VALUES($1,$2,$3,$4,$5,now())', [
      key,
      actor.property_id,
      version,
      JSON.stringify(spec),
      instruction,
    ]);
    await event(
      d,
      'rule.published',
      'Shared Wi-Fi rule v' + version + ' published for ' + spec.team,
      actor.name,
      null,
      null,
      { ruleId: key, version, propertyId: actor.property_id },
    );
    return { id: key, version, spec };
  });
  res.json(result);
});
app.post('/api/incidents/link', async (req, res) => {
  const actor = await staffAccess(req, 'operator');
  const body = z
    .object({ caseId: z.string(), ruleId: z.string(), taskId: z.string() })
    .parse(req.body);
  await transaction((d) =>
    linkCase(d, body.caseId, body.ruleId, body.taskId, actor.name, actor.property_id),
  );
  res.json({ ok: true });
});
app.post('/api/incidents/unlink', async (req, res) => {
  const actor = await staffAccess(req, 'operator');
  const { linkId } = z.object({ linkId: z.string() }).parse(req.body);
  await transaction((d) => unlinkCase(d, linkId, actor.name, actor.property_id));
  res.json({ ok: true });
});
app.post('/api/tasks/:id/transition', async (req, res) => {
  const actor = await staffAccess(req);
  const { status, note, version } = z
    .object({
      status: z.enum(['accepted', 'in_progress', 'blocked', 'complete']),
      note: z.string().max(600).default(''),
      version: z.number().int(),
    })
    .parse(req.body);
  await transaction(async (d) => {
    const task = await first(
      d,
      `
        SELECT
          t.*
        FROM
          tasks t
          JOIN incident_properties ip ON ip.incident_id = t.incident_id
          JOIN incidents i ON i.id = t.incident_id
        WHERE
          t.id = $1
          AND ip.property_id = $2
          AND i.state = 'open'
      `,
      [req.params.id, actor.property_id],
    );
    check(
      task && task.version === version,
      409,
      'The task has changed. Refresh before continuing.',
    );
    if (actor.role === 'field')
      check(actor.on_shift, 403, 'You need an active shift to claim or update work.');
    await transition(d, task, status, actor, note);
  });
  res.json({ ok: true });
});
app.post('/api/tasks/:id/reassign', async (req, res) => {
  const actor = await staffAccess(req, 'operator');
  const { team, workerId, version } = z
    .object({ team: z.enum(teams), workerId: z.string().nullable(), version: z.number().int() })
    .parse(req.body);
  await transaction(async (d) => {
    if (workerId)
      check(
        await first(
          d,
          'SELECT id FROM workers WHERE id=$1 AND team=$2 AND property_id=$3 AND on_shift',
          [workerId, team, actor.property_id],
        ),
        400,
        'Choose a worker on shift for this team.',
      );
    const [task] = await d.rows(
      `
        UPDATE tasks
        SET
          team = $2,
          worker_id = $3,
          status = CASE
            WHEN status = 'waiting' THEN status
            WHEN $3::text IS NULL THEN 'ready'
            ELSE 'accepted'
          END,
          version = version + 1
        WHERE
          id = $1
          AND version = $4
          AND status <> 'complete'
          AND incident_id IN (
            SELECT
              incident_id
            FROM
              incident_properties
            WHERE
              property_id = $5
          )
        RETURNING
          *
      `,
      [req.params.id, team, workerId, version, actor.property_id],
    );
    check(task, 409, 'The task has changed. Refresh before continuing.');
    await event(
      d,
      'task.reassigned',
      'Task reassigned to ' + team,
      actor.name,
      null,
      task.incident_id,
      { taskId: task.id },
    );
  });
  res.json({ ok: true });
});
app.get('/api/insights', async (req, res) => {
  const actor = await staffAccess(req, 'operator');
  const postgres = await first(
    read(),
    `
      SELECT
        (
          SELECT
            count(*)::int
          FROM
            cases c
            JOIN units u ON u.id = c.unit_id
          WHERE
            u.property_id = $1
        ) AS cases,
        (
          SELECT
            count(*)::int
          FROM
            incidents i
            JOIN incident_properties ip ON ip.incident_id = i.id
          WHERE
            ip.property_id = $1
            AND i.state <> 'superseded'
        ) AS incidents,
        count(DISTINCT case_id) FILTER (
          WHERE
            kind = 'case.self_service'
        )::int AS self_service,
        count(DISTINCT case_id) FILTER (
          WHERE
            kind = 'case.reopened'
        )::int AS reopened,
        avg((details ->> 'durationSeconds')::numeric) FILTER (
          WHERE
            kind = 'staff.first_action'
        )::float8 AS avg_first_action_seconds,
        avg((details ->> 'durationSeconds')::numeric) FILTER (
          WHERE
            kind = 'case.recovered'
        )::float8 AS avg_recovery_seconds
      FROM
        events
      WHERE
        property_id = $1
    `,
    [actor.property_id],
  );
  const breakdown = await read().rows(
    `
      SELECT
        c.category,
        count(*)::int AS total
      FROM
        cases c
        JOIN units u ON u.id = c.unit_id
      WHERE
        u.property_id = $1
      GROUP BY
        c.category
      ORDER BY
        total DESC
    `,
    [actor.property_id],
  );
  const clickhouse = partnerStatus().clickhouse
    ? await readInsights(actor.property_id).catch(() => null)
    : null;
  res.json({
    source: clickhouse ? 'ClickHouse' : 'PostgreSQL',
    metrics: clickhouse || postgres,
    breakdown,
  });
});
app.get('/api/qr/:unit', async (req, res) => {
  check(
    await first(read(), 'SELECT 1 FROM units WHERE id=$1', [req.params.unit]),
    404,
    'Apartment not found.',
  );
  const base = process.env.PUBLIC_BASE_URL || req.protocol + '://' + req.get('host');
  const link = new URL('/guest/' + encodeURIComponent(req.params.unit), base).toString();
  res.type('png').send(
    await QRCode.toBuffer(link, {
      width: 320,
      margin: 3,
      color: { dark: '#24243b', light: '#ffffff' },
    }),
  );
});
app.get('/api/health', (_req, res) => res.json({ ok: true }));
app.use('/api', (_req, res) => res.status(404).json({ error: 'Endpoint not found.' }));
app.use((err: unknown, _req: Request, res: express.Response, _next: express.NextFunction) => {
  if (err instanceof ZodError) {
    res.status(400).json({
      error: err.issues.map((issue) => issue.path.join('.') + ' ' + issue.message).join('. '),
    });
    return;
  }
  if (err instanceof Fault) {
    res.status(err.status).json({ error: err.message });
    return;
  }
  console.error(err instanceof Error ? err.message.split('\n')[0] : 'Unexpected application error');
  res.status(500).json({ error: 'Something went wrong. Please try again.' });
});
const server = createServer(app);
let closeVite: (() => Promise<void>) | undefined;
if (process.env.NODE_ENV === 'production') {
  app.use(express.static(resolve('dist')));
  app.get(/.*/, (_req, res) => res.sendFile(resolve('dist/index.html')));
} else {
  const { createServer: createVite } = await import('vite');
  const vite = await createVite({ server: { middlewareMode: true, hmr: { server } } });
  app.use(vite.middlewares);
  closeVite = () => vite.close();
}
let pendingTick: Promise<void> | undefined;
const timer = setInterval(() => {
  if (pendingTick) return;
  pendingTick = tick()
    .catch((err) =>
      console.error('Background worker:', err instanceof Error ? err.message.split('\n')[0] : err),
    )
    .finally(() => {
      pendingTick = undefined;
    });
}, 2000);
timer.unref();

let stopping = false;
async function shutdown() {
  if (stopping) return;
  stopping = true;
  clearInterval(timer);
  closeLiveStreams();

  // Vite attaches live-reload sockets to the HTTP server. End those before waiting for close.
  await closeVite?.();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await pendingTick;
  await close();
}

for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    void shutdown().catch((error) => {
      console.error('Shutdown failed:', error);
      process.exitCode = 1;
    });
  });
}
const port = Number(process.env.PORT || 3000);
server.listen(port, process.env.HOST || '127.0.0.1', () =>
  console.log('Relay available at http://localhost:' + port),
);
