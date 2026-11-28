import { check, first, id, iso, type Db, type Row } from './db';
import { evaluate, type Report, type Rule } from './rules';
import { guestSessionTopic, guestStayTopic, staffTopic } from './live';

export const PROPERTY = process.env.RELAY_PROPERTY_ID || 'mitte';

export async function event(
  d: Db,
  kind: string,
  description: string,
  actor = 'Relay',
  caseId: string | null = null,
  incidentId: string | null = null,
  details: Row = {},
) {
  const eventId = id('event');
  const at = iso();
  const scope = details.propertyId
    ? null
    : caseId
      ? await first(
          d,
          'SELECT u.property_id FROM cases c JOIN units u ON u.id=c.unit_id WHERE c.id=$1',
          [caseId],
        )
      : incidentId
        ? await first(
            d,
            'SELECT property_id FROM incident_properties WHERE incident_id=$1 ORDER BY property_id LIMIT 1',
            [incidentId],
          )
        : null;
  const propertyId = details.propertyId || scope?.property_id || PROPERTY;
  await d.rows('INSERT INTO events VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)', [
    eventId,
    kind,
    propertyId,
    caseId,
    incidentId,
    actor,
    description,
    JSON.stringify(details),
    at,
  ]);
  const payload = {
    id: eventId,
    at,
    kind,
    propertyId,
    caseId,
    incidentId,
    category: details.category,
    durationSeconds: details.durationSeconds,
  };
  await d.rows("INSERT INTO outbox(id,kind,payload) VALUES($1,'analytics',$2)", [
    eventId,
    JSON.stringify(payload),
  ]);
  d.notify?.(staffTopic(propertyId));
}

export async function message(
  d: Db,
  c: Row,
  author: string,
  body: string,
  channel = 'text',
  visibility = 'guest',
) {
  const mid = id('msg');
  await d.rows('INSERT INTO messages VALUES($1,$2,$3,$4,$5,$6,$7)', [
    mid,
    c.conversation_id,
    author,
    channel,
    visibility,
    body,
    iso(),
  ]);
  await d.rows('INSERT INTO case_messages VALUES($1,$2)', [c.id, mid]);
  const [audience] = await d.rows(
    `UPDATE cases c SET updated=now()
     FROM conversations v, units u
     WHERE c.id=$1 AND v.id=c.conversation_id AND u.id=c.unit_id
     RETURNING u.property_id, c.unit_id, v.session_id, v.stay_id`,
    [c.id],
  );
  if (audience) {
    d.notify?.(staffTopic(audience.property_id));
    if (visibility === 'guest') {
      if (audience.stay_id) d.notify?.(guestStayTopic(audience.stay_id));
      else if (audience.session_id) {
        d.notify?.(guestSessionTopic(audience.unit_id, audience.session_id));
      }
    }
  }
  return mid;
}

export async function milestone(d: Db, c: Row, body: string) {
  const mid = await message(d, c, 'system', body);
  if (c.consent)
    await d.rows("INSERT INTO outbox(id,kind,payload) VALUES($1,'sms',$2)", [
      mid,
      JSON.stringify({ caseId: c.id, messageId: mid }),
    ]);
}

export async function makeTask(
  d: Db,
  incidentId: string,
  title: string,
  team: string,
  units: string[],
  state = 'ready',
  depends?: string,
) {
  const tid = id('work');
  await d.rows(
    'INSERT INTO tasks(id,incident_id,title,team,status,due) VALUES($1,$2,$3,$4,$5,$6)',
    [tid, incidentId, title, team, state, iso(30)],
  );
  for (const u of units)
    await d.rows('INSERT INTO task_units VALUES($1,$2) ON CONFLICT DO NOTHING', [tid, u]);
  if (depends) await d.rows('INSERT INTO dependencies VALUES($1,$2)', [tid, depends]);
  return tid;
}

export async function dispatch(d: Db, c: Row) {
  let previous = await first(
    d,
    `
      SELECT
        i.id
      FROM
        incidents i
        JOIN incident_cases ic ON ic.incident_id = i.id
      WHERE
        ic.case_id = $1
        AND i.state = 'open'
    `,
    [c.id],
  );
  if (previous) return previous.id as string;
  const iid = id('inc');
  const team =
    c.category === 'housekeeping'
      ? 'Housekeeping'
      : c.category === 'wifi'
        ? 'Maintenance'
        : 'Guest care';
  await d.rows("INSERT INTO incidents VALUES($1,$2,$3,'open')", [iid, c.title, c.category]);
  await d.rows('INSERT INTO incident_cases VALUES($1,$2)', [iid, c.id]);
  await d.rows('INSERT INTO incident_units VALUES($1,$2)', [iid, c.unit_id]);
  await d.rows('INSERT INTO incident_properties SELECT $1,property_id FROM units WHERE id=$2', [
    iid,
    c.unit_id,
  ]);
  await d.rows(
    'INSERT INTO incident_stays SELECT $1,stay_id FROM conversations WHERE id=$2 AND stay_id IS NOT NULL',
    [iid, c.conversation_id],
  );
  await makeTask(
    d,
    iid,
    c.category === 'wifi'
      ? 'Investigate apartment connection'
      : c.category === 'housekeeping'
        ? 'Deliver fresh towels'
        : c.title,
    team,
    [c.unit_id],
  );
  await d.rows("UPDATE cases SET status='investigating',next_update=$2 WHERE id=$1", [
    c.id,
    iso(30),
  ]);
  await event(
    d,
    'incident.opened',
    'Opened a ' + team.toLowerCase() + ' task',
    'Relay',
    c.id,
    iid,
    { category: c.category },
  );
  return iid;
}

export async function activeRule(d: Db, property = PROPERTY) {
  return first(d, 'SELECT * FROM rules WHERE property_id=$1 ORDER BY version DESC LIMIT 1', [
    property,
  ]);
}

export async function matches(d: Db, propertyId = PROPERTY) {
  const rule = await activeRule(d, propertyId);
  if (!rule) return [];
  const all = await d.rows(
    `
    SELECT
      c.id,
      c.unit_id AS unit,
      u.property_id AS property,
      c.category,
      c.opened,
      a.name AS gateway,
      a.id AS asset
    FROM
      cases c
      JOIN units u ON u.id = c.unit_id
      JOIN coverage cv ON cv.unit_id = u.id
      JOIN assets a ON a.id = cv.asset_id
    WHERE
      c.category = 'wifi'
      AND u.property_id = $1
      AND c.status IN ('open', 'investigating')
    ORDER BY
      c.opened,
      c.id
  `,
    [propertyId],
  );
  const reports: Report[] = all.map((r) => ({
    id: r.id,
    unit: r.unit,
    gateway: r.asset,
    property: r.property,
    category: r.category,
    at: new Date(r.opened).getTime(),
  }));
  const suggestions: Row[] = [];
  for (let i = 1; i < reports.length; i++) {
    const r = reports[i],
      result = evaluate(rule.spec, reports.slice(0, i + 1), r);
    if (!result.matched) continue;
    const sourceIds = result.caseIds.filter((c) => c !== r.id);
    const target = await first(
      d,
      `
        SELECT
          t.id AS task_id,
          i.id AS incident_id
        FROM
          tasks t
          JOIN incidents i ON i.id = t.incident_id
          JOIN incident_cases ic ON ic.incident_id = i.id
        WHERE
          ic.case_id = ANY ($1::text[])
          AND i.state = 'open'
          AND t.status IN ('ready', 'accepted', 'in_progress', 'blocked')
          AND NOT EXISTS (
            SELECT
              1
            FROM
              dependencies dep
            WHERE
              dep.task_id = t.id
          )
        ORDER BY
          t.due
        LIMIT
          1
      `,
      [sourceIds],
    );
    if (!target) continue;
    if (
      await first(d, 'SELECT 1 FROM incident_cases WHERE incident_id=$1 AND case_id=$2', [
        target.incident_id,
        r.id,
      ])
    )
      continue;
    suggestions.push({
      ...result,
      ...target,
      ruleId: rule.id,
      version: rule.version,
      team: rule.spec.team,
      caseId: r.id,
      asset: all[i].asset,
      gateway: all[i].gateway,
      priorId: sourceIds[0],
    });
  }
  return suggestions;
}

export async function linkCase(
  d: Db,
  caseId: string,
  ruleId: string,
  expectedTask: string,
  actor: string,
  propertyId = PROPERTY,
) {
  const suggestion = (await matches(d, propertyId)).find(
    (s) => s.caseId === caseId && s.ruleId === ruleId && s.task_id === expectedTask,
  );
  check(suggestion, 409, 'The evidence changed. Refresh the case and review the current match.');
  const s = suggestion!;
  const rule = (await activeRule(d, propertyId))!.spec as Rule;
  const c = await first(d, 'SELECT * FROM cases WHERE id=$1', [caseId]);
  const t = await first(d, 'SELECT * FROM tasks WHERE id=$1', [s.task_id]);
  const duplicate = await first(
    d,
    `
      SELECT
        i.id
      FROM
        incidents i
        JOIN incident_cases ic ON ic.incident_id = i.id
      WHERE
        ic.case_id = $1
        AND i.state = 'open'
    `,
    [caseId],
  );
  if (duplicate) {
    const busy = await first(
      d,
      "SELECT id FROM tasks WHERE incident_id=$1 AND status NOT IN ('ready','waiting')",
      [duplicate.id],
    );
    check(
      !busy,
      409,
      'This case already has field work underway. Review its assignment before linking.',
    );
    await d.rows("UPDATE incidents SET state='superseded' WHERE id=$1", [duplicate.id]);
    await event(
      d,
      'incident.superseded',
      'Replaced by the shared repair',
      actor,
      caseId,
      duplicate.id,
    );
  }
  const existingCheck = await first(
    d,
    'SELECT task_id AS id FROM dependencies WHERE requires_id=$1',
    [t.id],
  );
  await d.rows('INSERT INTO incident_cases VALUES($1,$2)', [s.incident_id, caseId]);
  await d.rows('INSERT INTO incident_units VALUES($1,$2) ON CONFLICT DO NOTHING', [
    s.incident_id,
    c.unit_id,
  ]);
  await d.rows(
    `
      INSERT INTO
        incident_stays
      SELECT
        $1,
        stay_id
      FROM
        conversations
      WHERE
        id = $2
        AND stay_id IS NOT NULL
      ON CONFLICT DO NOTHING
    `,
    [s.incident_id, c.conversation_id],
  );
  await d.rows('INSERT INTO incident_assets VALUES($1,$2) ON CONFLICT DO NOTHING', [
    s.incident_id,
    s.asset,
  ]);
  await d.rows('INSERT INTO task_units VALUES($1,$2) ON CONFLICT DO NOTHING', [t.id, c.unit_id]);
  await d.rows(
    `
      UPDATE tasks
      SET
        title = $2,
        team = $3,
        worker_id = CASE
          WHEN team = $3 THEN worker_id
          ELSE NULL
        END,
        status = CASE
          WHEN team = $3 THEN status
          ELSE 'ready'
        END,
        version = version + 1
      WHERE
        id = $1
    `,
    [t.id, rule.fieldAction, rule.team],
  );
  const actualUnits = (await d.rows('SELECT unit_id FROM task_units WHERE task_id=$1', [t.id])).map(
    (r) => r.unit_id,
  );
  const followId =
    existingCheck?.id ||
    (await makeTask(
      d,
      s.incident_id,
      'Verify connectivity in affected apartments',
      'Local team',
      actualUnits,
      'waiting',
      t.id,
    ));
  if (existingCheck)
    await d.rows('INSERT INTO task_units VALUES($1,$2) ON CONFLICT DO NOTHING', [
      followId,
      c.unit_id,
    ]);
  await d.rows('INSERT INTO links VALUES($1,$2,$3,$4,$5,true,$6)', [
    id('link'),
    s.incident_id,
    caseId,
    ruleId,
    JSON.stringify({
      task: t,
      followId,
      createdCheck: !existingCheck,
      duplicate: duplicate?.id || null,
      asset: s.asset,
    }),
    iso(),
  ]);
  const cases = await d.rows(
    'SELECT c.* FROM cases c JOIN incident_cases ic ON ic.case_id=c.id WHERE ic.incident_id=$1',
    [s.incident_id],
  );
  for (const item of cases) {
    await d.rows("UPDATE cases SET status='investigating',next_update=$2 WHERE id=$1", [
      item.id,
      iso(30),
    ]);
    await milestone(d, item, rule.guestMessage);
  }
  await event(
    d,
    'incident.linked',
    'Linked apartment ' + c.unit_id + ' to the shared repair',
    actor,
    caseId,
    s.incident_id,
    { ruleId, version: s.version, units: actualUnits },
  );
}

export async function unlinkCase(d: Db, linkId: string, actor: string, propertyId = PROPERTY) {
  const l = await first(
    d,
    'SELECT l.* FROM links l JOIN rules r ON r.id=l.rule_id WHERE l.id=$1 AND l.active AND r.property_id=$2',
    [linkId, propertyId],
  );
  check(l, 409, 'This link is no longer active.');
  const c = await first(d, 'SELECT * FROM cases WHERE id=$1', [l.case_id]);
  const p = l.previous;
  const latest = await first(
    d,
    'SELECT id FROM links WHERE incident_id=$1 AND active ORDER BY created DESC LIMIT 1',
    [l.incident_id],
  );
  check(latest.id === linkId, 409, 'Undo newer links first.');
  const t = await first(d, 'SELECT * FROM tasks WHERE id=$1', [p.task.id]);
  const follow = await first(d, 'SELECT status FROM tasks WHERE id=$1', [p.followId]);
  check(
    t.version === p.task.version + 1 && follow?.status === 'waiting',
    409,
    'Field work changed since linking. Keep its record and open a separate follow-up.',
  );
  await d.rows('DELETE FROM incident_cases WHERE incident_id=$1 AND case_id=$2', [
    l.incident_id,
    c.id,
  ]);
  const remaining = await first(
    d,
    `
      SELECT
        1
      FROM
        incident_cases ic
        JOIN cases c ON c.id = ic.case_id
      WHERE
        ic.incident_id = $1
        AND c.unit_id = $2
    `,
    [l.incident_id, c.unit_id],
  );
  if (!remaining) {
    await d.rows('DELETE FROM incident_units WHERE incident_id=$1 AND unit_id=$2', [
      l.incident_id,
      c.unit_id,
    ]);
    await d.rows('DELETE FROM task_units WHERE task_id=ANY($1::text[]) AND unit_id=$2', [
      [t.id, p.followId],
      c.unit_id,
    ]);
  }
  await d.rows(
    `
      DELETE FROM incident_stays s
      WHERE
        incident_id = $1
        AND NOT EXISTS (
          SELECT
            1
          FROM
            incident_cases ic
            JOIN cases c ON c.id = ic.case_id
            JOIN conversations v ON v.id = c.conversation_id
          WHERE
            ic.incident_id = $1
            AND v.stay_id = s.stay_id
        )
    `,
    [l.incident_id],
  );
  if (p.createdCheck) {
    await d.rows('DELETE FROM dependencies WHERE task_id=$1', [p.followId]);
    await d.rows('DELETE FROM task_units WHERE task_id=$1', [p.followId]);
    await d.rows('DELETE FROM tasks WHERE id=$1', [p.followId]);
    await d.rows('DELETE FROM incident_assets WHERE incident_id=$1 AND asset_id=$2', [
      l.incident_id,
      p.asset,
    ]);
  }
  await d.rows('UPDATE tasks SET title=$2,team=$3,worker_id=$4,status=$5,version=$6 WHERE id=$1', [
    t.id,
    p.task.title,
    p.task.team,
    p.task.worker_id,
    p.task.status,
    p.task.version,
  ]);
  await d.rows('UPDATE links SET active=false WHERE id=$1', [linkId]);
  if (p.duplicate) {
    await d.rows("UPDATE incidents SET state='open' WHERE id=$1", [p.duplicate]);
    await event(d, 'incident.restored', 'Reopened the separate repair', actor, c.id, p.duplicate);
  } else await dispatch(d, c);
  await milestone(
    d,
    c,
    'Our team is now tracking your apartment separately. Your report is still open.',
  );
  await event(d, 'incident.unlinked', 'Restored individual repair', actor, c.id, l.incident_id);
}

export async function outcome(d: Db, c: Row, working: boolean) {
  if (working) {
    if (c.status === 'resolved') return;
    await d.rows("UPDATE cases SET status='resolved',next_update=NULL WHERE id=$1", [c.id]);
    const anyIncident = await first(
      d,
      `
        SELECT
          incident_id
        FROM
          incident_cases ic
          JOIN incidents i ON i.id = ic.incident_id
        WHERE
          case_id = $1
          AND i.state <> 'superseded'
      `,
      [c.id],
    );
    const sec = Math.max(0, Math.round((Date.now() - new Date(c.opened).getTime()) / 1000));
    await event(
      d,
      'case.recovered',
      'Guest confirmed recovery',
      'Guest',
      c.id,
      anyIncident?.incident_id,
      { category: c.category, durationSeconds: sec },
    );
    if (!anyIncident && !c.human)
      await event(
        d,
        'case.self_service',
        'Resolved with approved instructions',
        'Relay',
        c.id,
        null,
        { category: c.category },
      );
    await milestone(d, c, 'Glad it’s working. Your case is closed. You can reopen it here.');
    if (anyIncident) await closeIfDone(d, anyIncident.incident_id);
  } else {
    const inc = await first(
      d,
      `
        SELECT
          i.id
        FROM
          incidents i
          JOIN incident_cases ic ON ic.incident_id = i.id
        WHERE
          ic.case_id = $1
          AND i.state <> 'superseded'
        ORDER BY
          (i.state = 'open') DESC
        LIMIT
          1
      `,
      [c.id],
    );
    const wasResolved = ['resolved', 'waiting_confirmation'].includes(c.status);
    await d.rows("UPDATE cases SET status='investigating',human=true,next_update=$2 WHERE id=$1", [
      c.id,
      iso(30),
    ]);
    if (!inc) await dispatch(d, c);
    else {
      await d.rows("UPDATE incidents SET state='open' WHERE id=$1", [inc.id]);
      const existing = await first(
        d,
        `
          SELECT
            t.id
          FROM
            tasks t
            JOIN task_units tu ON t.id = tu.task_id
          WHERE
            t.incident_id = $1
            AND tu.unit_id = $2
            AND t.status NOT IN ('complete', 'waiting')
        `,
        [inc.id, c.unit_id],
      );
      if (!existing)
        await makeTask(d, inc.id, 'Follow up in apartment ' + c.unit_id, 'Local team', [c.unit_id]);
    }
    if (wasResolved)
      await event(d, 'case.reopened', 'Guest still needs help', 'Guest', c.id, inc?.id, {
        category: c.category,
      });
    await milestone(d, c, 'Your case is with the team. We’ve included what you already tried.');
  }
}

async function closeIfDone(d: Db, iid: string) {
  const open = await first(
    d,
    `
      SELECT
        c.id
      FROM
        cases c
        JOIN incident_cases ic ON ic.case_id = c.id
      WHERE
        ic.incident_id = $1
        AND c.status <> 'resolved'
    `,
    [iid],
  );
  const work = await first(d, "SELECT id FROM tasks WHERE incident_id=$1 AND status<>'complete'", [
    iid,
  ]);
  if (!open && !work) await d.rows("UPDATE incidents SET state='closed' WHERE id=$1", [iid]);
}

export async function transition(d: Db, t: Row, next: string, actor: Row, note: string) {
  const allowed: Record<string, string[]> = {
    ready: ['accepted'],
    accepted: ['in_progress', 'blocked'],
    in_progress: ['blocked', 'complete'],
    blocked: ['in_progress'],
  };
  check(
    allowed[t.status]?.includes(next),
    409,
    'That action is no longer available. Refresh the task.',
  );
  if (actor.role === 'field')
    check(
      actor.team === t.team && (!t.worker_id || t.worker_id === actor.worker_id),
      403,
      'This task belongs to another worker.',
    );
  if (['blocked', 'complete'].includes(next))
    check(note.trim(), 400, 'Add a reason or completion evidence.');
  let worker = t.worker_id || (actor.role === 'field' ? actor.worker_id : null);
  if (!worker) {
    const w = await first(
      d,
      `
        SELECT
          w.id
        FROM
          workers w
          LEFT JOIN tasks t ON t.worker_id = w.id
          AND t.status <> 'complete'
        WHERE
          w.team = $1
          AND w.on_shift
          AND w.property_id = $2
        GROUP BY
          w.id
        ORDER BY
          COUNT(t.id),
          w.id
        LIMIT
          1
      `,
      [t.team, actor.property_id || PROPERTY],
    );
    check(w, 409, 'No eligible worker is on shift. The duty operator owns the escalation.');
    worker = w.id;
  }
  await d.rows(
    `
      UPDATE tasks
      SET
        status = $2,
        worker_id = $3,
        reason = CASE
          WHEN $2 = 'blocked' THEN $4
          ELSE ''
        END,
        evidence = CASE
          WHEN $2 = 'complete' THEN $4
          ELSE evidence
        END,
        version = version + 1
      WHERE
        id = $1
    `,
    [t.id, next, worker, note],
  );
  const cases = await d.rows(
    'SELECT c.* FROM cases c JOIN incident_cases ic ON ic.case_id=c.id WHERE ic.incident_id=$1',
    [t.incident_id],
  );
  if (next === 'accepted')
    for (const c of cases) {
      if (
        !(await first(d, "SELECT 1 FROM events WHERE case_id=$1 AND kind='staff.first_action'", [
          c.id,
        ]))
      )
        await event(
          d,
          'staff.first_action',
          actor.role === 'operator' ? 'Operator assigned a worker' : 'Worker accepted the task',
          actor.name,
          c.id,
          t.incident_id,
          {
            durationSeconds: Math.max(
              0,
              Math.round((Date.now() - new Date(c.opened).getTime()) / 1000),
            ),
          },
        );
    }
  if (next === 'complete') {
    await d.rows(
      `
        UPDATE tasks t
        SET
          status = 'ready',
          version = version + 1
        WHERE
          status = 'waiting'
          AND incident_id = $1
          AND NOT EXISTS (
            SELECT
              1
            FROM
              dependencies dep
              JOIN tasks parent ON parent.id = dep.requires_id
            WHERE
              dep.task_id = t.id
              AND parent.status <> 'complete'
          )
      `,
      [t.incident_id],
    );
    const open = await first(
      d,
      "SELECT id FROM tasks WHERE incident_id=$1 AND status<>'complete'",
      [t.incident_id],
    );
    if (!open)
      for (const c of cases.filter((c) => c.status !== 'resolved')) {
        await d.rows("UPDATE cases SET status='waiting_confirmation',next_update=$2 WHERE id=$1", [
          c.id,
          iso(30),
        ]);
        await milestone(
          d,
          c,
          'The team has finished its checks. Is everything working in your apartment?',
        );
      }
    await closeIfDone(d, t.incident_id);
  }
  if (next === 'blocked')
    for (const c of cases.filter((c) => c.status !== 'resolved')) {
      await d.rows('UPDATE cases SET human=true,next_update=$2 WHERE id=$1', [c.id, iso(10)]);
      await milestone(d, c, 'The team needs an additional step. Guest care is following up.');
    }
  await event(
    d,
    'task.' + next,
    t.title + ' · ' + next.replaceAll('_', ' '),
    actor.name,
    null,
    t.incident_id,
    { taskId: t.id, note },
  );
}
