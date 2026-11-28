import { first, type Db } from './db';

export async function listSituations(d: Db, propertyId: string) {
  return d.rows(
    `SELECT s.id,s.title,s.snapshot_at,
       (SELECT count(*)::int FROM situation_cases c WHERE c.situation_id=s.id AND c.case_id IS NOT NULL) AS cases
     FROM situation_models s WHERE s.property_id=$1 ORDER BY s.id`,
    [propertyId],
  );
}

export async function situationDetail(d: Db, id: string, propertyId: string) {
  const situation = await first(
    d,
    'SELECT * FROM situation_models WHERE id=$1 AND property_id=$2',
    [id, propertyId],
  );
  if (!situation) return null;

  const [reservations, incidents, cases, work, events, relations, sources] = await Promise.all([
    d.rows(
      `SELECT sr.reservation_id, sr.role, u.label AS apartment, s.arrival, s.departure,
         r.payload->'guest'->>'fullName' AS guest, r.payload->>'lifecycleState' AS lifecycle
       FROM situation_reservations sr
       LEFT JOIN arbio_records r ON r.kind='reservation' AND r.source_id=sr.reservation_id
       LEFT JOIN units u ON u.id=r.payload->>'unitResourceId'
       LEFT JOIN LATERAL (
         SELECT arrival,departure FROM stays WHERE reservation_id=sr.reservation_id
         ORDER BY eligible DESC, arrival DESC LIMIT 1
       ) s ON true
       WHERE sr.situation_id=$1 ORDER BY s.arrival, sr.reservation_id`,
      [id],
    ),
    d.rows(
      `SELECT si.*, i.state, ARRAY(SELECT label FROM units WHERE id=ANY(si.unit_ids) ORDER BY label) AS apartments
       FROM situation_incidents si LEFT JOIN incidents i ON i.id=si.incident_id
       WHERE si.situation_id=$1 ORDER BY si.incident_id IS NULL,si.key`,
      [id],
    ),
    d.rows(
      `SELECT sc.*,c.status FROM situation_cases sc LEFT JOIN cases c ON c.id=sc.case_id
       WHERE sc.situation_id=$1 ORDER BY sc.case_id IS NULL,sc.key`,
      [id],
    ),
    d.rows(
      `SELECT sw.*, t.status, previous.title AS after_title FROM situation_work sw
       LEFT JOIN tasks t ON t.id=sw.task_id
       LEFT JOIN situation_work previous ON previous.situation_id=sw.situation_id AND previous.key=sw.after_key
       WHERE sw.situation_id=$1
       ORDER BY sw.phase='possible',sw.key`,
      [id],
    ),
    d.rows(
      `SELECT e.*, ARRAY(
          SELECT i.title FROM situation_event_incidents link
          JOIN situation_incidents i ON i.situation_id=link.target_situation_id AND i.key=link.incident_key
          WHERE link.situation_id=e.situation_id AND link.ordinal=e.ordinal ORDER BY i.title
        ) AS tracks
       FROM situation_events e WHERE e.situation_id=$1 ORDER BY ordinal`,
      [id],
    ),
    d.rows(
      `SELECT r.related_id, r.kind, r.explanation, s.title
       FROM situation_relations r JOIN situation_models s ON s.id=r.related_id
       WHERE r.situation_id=$1 ORDER BY r.related_id`,
      [id],
    ),
    d.rows(
      `SELECT ss.kind,ss.source_id,ss.role,r.payload->>'subject' AS title,
         r.payload->>'receivedAt' AS received_at,r.payload->>'body' AS body
       FROM situation_sources ss JOIN arbio_records r
       ON r.kind=ss.kind AND r.source_id=ss.source_id WHERE ss.situation_id=$1`,
      [id],
    ),
  ]);
  return { situation, reservations, incidents, cases, work, events, relations, sources };
}
