import { first, type Db } from './db';
import { activeRule, matches, PROPERTY } from './workflow';
import { partnerStatus } from './partners';

export async function desk(d: Db, propertyId = PROPERTY) {
  const property = await first(d, 'SELECT * FROM properties WHERE id=$1', [propertyId]);
  const cases = await d.rows(
    `
      SELECT
        c.*,
        u.label,
        COALESCE(
          (
            SELECT
              i.id
            FROM
              incident_cases ic
              JOIN incidents i ON i.id = ic.incident_id
            WHERE
              ic.case_id = c.id
              AND i.state <> 'superseded'
            LIMIT
              1
          ),
          ''
        ) AS incident
      FROM
        cases c
        JOIN units u ON u.id = c.unit_id
      WHERE
        u.property_id = $1
      ORDER BY
        (c.status = 'resolved'),
        c.opened DESC
    `,
    [propertyId],
  );
  const units = await d.rows(
    `
      SELECT
        u.id,
        u.label,
        a.name AS gateway,
        b.source_id AS building_id,
        COALESCE(b.payload->'profile'->>'name', b.payload->'profile'->>'buildingName', b.payload->>'idReference') AS building
      FROM
        units u
        LEFT JOIN coverage cv ON cv.unit_id = u.id
        LEFT JOIN assets a ON a.id = cv.asset_id
        LEFT JOIN arbio_units au ON au.unit_id = u.id
        LEFT JOIN arbio_records b ON b.kind='building' AND b.source_id=au.building_id
      WHERE
        u.property_id = $1
      ORDER BY
        u.label
    `,
    [propertyId],
  );
  const links = await d.rows(
    `
      SELECT
        l.id,
        l.incident_id,
        l.case_id,
        l.rule_id
      FROM
        links l
        JOIN rules r ON r.id = l.rule_id
      WHERE
        active
        AND r.property_id = $1
    `,
    [propertyId],
  );
  const positions = units.map((u) => {
    const active = cases.find(
      (c) => c.unit_id === u.id && c.status !== 'resolved' && c.category === 'wifi',
    );
    const restored = cases.find(
      (c) =>
        c.unit_id === u.id &&
        c.status === 'resolved' &&
        links.some((l) => l.incident_id === c.incident),
    );
    const linked = active && links.some((l) => l.incident_id === active.incident);
    return {
      ...u,
      status: active ? (linked ? 'linked' : 'reported') : restored ? 'restored' : 'quiet',
    };
  });
  const tasks = await d.rows(
    `
      SELECT
        t.*,
        i.title AS incident_title,
        w.name AS worker,
        j.payload->>'notes' AS source_notes,
        j.payload->>'scheduledDate' AS source_date,
        j.payload->>'scheduledTime' AS source_time,
        ARRAY(
          SELECT
            u.label
          FROM
            task_units tu
            JOIN units u ON u.id = tu.unit_id
          WHERE
            tu.task_id = t.id
          ORDER BY
            u.label
        ) AS units,
        ARRAY(
          SELECT
            requires_id
          FROM
            dependencies
          WHERE
            task_id = t.id
        ) AS requires
      FROM
        tasks t
        JOIN incidents i ON i.id = t.incident_id
        JOIN incident_properties ip ON ip.incident_id = i.id
        LEFT JOIN workers w ON w.id = t.worker_id
        LEFT JOIN arbio_records j ON j.kind='job' AND t.id='arbio-job-' || j.source_id
      WHERE
        i.state <> 'superseded'
        AND ip.property_id = $1
      ORDER BY
        (t.status = 'complete'),
        t.due
    `,
    [propertyId],
  );
  const events = await d.rows(
    'SELECT * FROM events WHERE property_id=$1 ORDER BY created DESC LIMIT 80',
    [propertyId],
  );
  const rules = await d.rows('SELECT * FROM rules WHERE property_id=$1 ORDER BY version DESC', [
    propertyId,
  ]);
  const workers = await d.rows('SELECT * FROM workers WHERE property_id=$1 ORDER BY name', [
    propertyId,
  ]);
  const issues = await d.rows(`
    SELECT
      kind,
      state,
      count(*)::int AS total
    FROM
      outbox
    WHERE
      state IN ('pending', 'retry', 'unknown')
    GROUP BY
      kind,
      state
  `);
  return {
    property,
    situationCount: (
      await first(d, 'SELECT count(*)::int AS total FROM situation_models WHERE property_id=$1', [
        propertyId,
      ])
    ).total,
    cases,
    units: positions,
    tasks,
    events,
    rules,
    links,
    workers,
    issues,
    suggestions: await matches(d, propertyId),
    rule: await activeRule(d, propertyId),
    partners: partnerStatus(),
    now: new Date().toISOString(),
  };
}

export async function caseDetail(d: Db, id: string, propertyId = PROPERTY) {
  const c = await first(
    d,
    'SELECT c.* FROM cases c JOIN units u ON u.id=c.unit_id WHERE c.id=$1 AND u.property_id=$2',
    [id, propertyId],
  );
  if (!c) return null;
  const messages = await d.rows(
    `
      SELECT
        m.*
      FROM
        case_messages cm
        JOIN messages m ON m.id = cm.message_id
      WHERE
        cm.case_id = $1
      ORDER BY
        m.created,
        m.id
    `,
    [id],
  );
  const events = await d.rows(
    `
      SELECT
        *
      FROM
        events
      WHERE
        case_id = $1
        OR incident_id IN (
          SELECT
            incident_id
          FROM
            incident_cases
          WHERE
            case_id = $1
        )
      ORDER BY
        created DESC
    `,
    [id],
  );
  const facts = await first(
    d,
    `
      SELECT
        u.label AS apartment,
        p.name AS property,
        au.building_id,
        au.city_id,
        b.payload->>'idReference' AS building,
        s.reservation_id,
        s.arrival,
        s.departure,
        r.payload->>'channelName' AS channel,
        r.payload->>'lifecycleState' AS lifecycle,
        COALESCE(sm.background,source.payload->>'whatIsGoingOn') AS situation,
        sm.id AS situation_id,
        ARRAY(
          SELECT
            a.name
          FROM
            coverage cv
            JOIN assets a ON a.id = cv.asset_id
          WHERE
            cv.unit_id = u.id
        ) AS gateways
      FROM
        units u
        JOIN properties p ON p.id = u.property_id
        JOIN cases c ON c.unit_id=u.id
        JOIN conversations v ON v.id=c.conversation_id
        LEFT JOIN stays s ON s.id=v.stay_id
        LEFT JOIN arbio_records r ON r.kind='reservation' AND r.source_id=s.reservation_id
        LEFT JOIN arbio_units au ON au.unit_id=u.id
        LEFT JOIN arbio_records b ON b.kind='building' AND b.source_id=au.building_id
        LEFT JOIN situation_cases sc ON sc.case_id=c.id
        LEFT JOIN situation_models sm ON sm.id=sc.situation_id
        LEFT JOIN arbio_records source ON source.kind='situation'
          AND c.id='arbio-situation-' || source.source_id
      WHERE
        c.id = $1
    `,
    [id],
  );
  const related = await d.rows(
    `
      SELECT
        i.id,
        i.title,
        i.state,
        t.title AS task,
        t.team,
        t.status
      FROM
        incident_cases ic
        JOIN incidents i ON ic.incident_id = i.id
        LEFT JOIN tasks t ON t.incident_id = i.id
      WHERE
        ic.case_id = $1
        AND i.state <> 'superseded'
      ORDER BY
        t.due
    `,
    [id],
  );
  const knowledge = facts?.building_id
    ? await d.rows(
        `SELECT k.source_id AS id, k.payload->'latestRevision'->>'title' AS title,
           k.payload->'latestRevision'->>'bodyMarkdown' AS body
         FROM arbio_records k
         WHERE k.kind='knowledge' AND k.payload->>'status'='published'
         AND EXISTS (SELECT 1 FROM jsonb_array_elements(k.payload->'links') link
           WHERE link->>'linkMode'='include' AND link->>'resourceId'=ANY($1::text[]))
         AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(k.payload->'links') link
           WHERE link->>'linkMode'='exclude' AND link->>'resourceId'=ANY($1::text[]))
         ORDER BY title`,
        [[c.unit_id, facts.building_id, propertyId, facts.city_id]],
      )
    : [];
  const stayJobs =
    facts?.reservation_id && facts?.building_id
      ? await d.rows(
          `SELECT t.id,t.title,t.status,t.team,j.payload->>'scheduledDate' AS date
         FROM arbio_records j JOIN tasks t ON t.id='arbio-job-' || j.source_id
         WHERE j.kind='job' AND j.property_id=$1
           AND j.payload->>'reservationResourceId'=$2
         ORDER BY t.due NULLS LAST`,
          [propertyId, facts.reservation_id],
        )
      : [];
  return { case: c, messages, events, facts, related, knowledge, stayJobs };
}
