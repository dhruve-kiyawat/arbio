import { first, type Db, type Row } from './db';
import { importArbioPack, type readArbioPack } from './arbio-import';
import { eventIncidents, plans } from './situation-plans';

type SourcePack = Awaited<ReturnType<typeof readArbioPack>>;
const historicalJobs = new Set([31917320, 31918727, 31267109, 31370298, 31360996, 31906841]);
const evidenceMail: Record<string, [string, string]> = {
  S01: ['521d6787-9c6b-4b4b-a3f9-3f61714bd89f', 'Prior boiler quote'],
  S04: ['9acba215-6b9d-4140-afae-b387688639c7', 'Front-building heating maintenance'],
  S05: ['809c7b4d-424e-4c9c-a73a-828c40769c48', 'December access change'],
  S10: ['0c68605f-8d65-4806-a1b4-3efcace2cf91', 'Building-management complaint'],
};
const sourceMail = new Set(Object.values(evidenceMail).map(([id]) => id));

function relevantPack(pack: SourcePack) {
  const reservations = new Set(plans.flatMap((plan) => Object.keys(plan.stays)));
  const units = new Set<string>();
  const jobIds = new Set(historicalJobs);
  for (const plan of plans) {
    for (const item of plan.work) {
      if (item.sourceJob) jobIds.add(item.sourceJob);
    }
    for (const incident of plan.incidents) {
      for (const unit of incident.units || []) units.add(unit);
    }
  }
  for (const situation of pack.situations) {
    for (const unit of situation.refs.unitResourceIds) units.add(unit);
    for (const reservation of situation.refs.reservationResourceIds) reservations.add(reservation);
    for (const event of situation.whatCanStillHappen) {
      if (event.refs?.unitResourceId) units.add(event.refs.unitResourceId);
      if (event.refs?.reservationResourceId) reservations.add(event.refs.reservationResourceId);
    }
  }

  const selected = pack.reservations.filter((row: Row) => reservations.has(row.resourceId));
  for (const row of selected) units.add(row.unitResourceId);
  return {
    ...pack,
    units: pack.units.filter((unit: Row) => units.has(unit.resourceId)),
    reservations: selected,
    conversations: pack.conversations.filter((row: Row) =>
      reservations.has(row.reservationResourceId),
    ),
    cleaning_and_repairs: pack.cleaning_and_repairs.filter(
      (job: Row) =>
        units.has(job.unitResourceId) &&
        (jobIds.has(job.jobId) || reservations.has(job.reservationResourceId)),
    ),
    emails: pack.emails.filter((row: Row) => sourceMail.has(row.id)),
    smart_locks: {
      devices: pack.smart_locks.devices,
      accessCodes: pack.smart_locks.accessCodes.filter((row: Row) =>
        reservations.has(row.reservationResourceId),
      ),
    },
  };
}

export async function loadSituationDataset(d: Db, original: SourcePack) {
  const pack = relevantPack(original);
  const counts = await importArbioPack(d, pack, false);
  const snapshot = pack._meta.snapshotAt;
  const source = new Map<string, Row>(
    (
      await d.rows("SELECT source_id,property_id,payload FROM arbio_records WHERE kind='situation'")
    ).map((row) => [row.source_id, row]),
  );
  if (source.size !== plans.length) throw Error('The data pack and scenario plans do not match.');

  let caseCount = 0;
  let eventCount = 0;
  for (const plan of plans) {
    const record = source.get(plan.id);
    if (!record?.property_id) throw Error('Missing property for ' + plan.id);
    const situation = record.payload;
    const propertyId = record.property_id;
    await d.rows('INSERT INTO situation_models VALUES($1,$2,$3,$4,$5,$6)', [
      plan.id,
      propertyId,
      situation.title,
      snapshot,
      situation.whatIsGoingOn,
      JSON.stringify(plan.analysis),
    ]);
    for (const [reservation, role] of Object.entries(plan.stays)) {
      await d.rows('INSERT INTO situation_reservations VALUES($1,$2,$3)', [
        plan.id,
        reservation,
        role,
      ]);
    }

    if (evidenceMail[plan.id]) {
      const [sourceId, role] = evidenceMail[plan.id];
      await d.rows("INSERT INTO situation_sources VALUES($1,'email',$2,$3)", [
        plan.id,
        sourceId,
        role,
      ]);
    }

    const incidentIds = new Map<string, string>();
    for (const incident of plan.incidents) {
      const units = incident.units || situation.refs.unitResourceIds;
      const scope = await d.rows(
        'SELECT unit_id, building_id FROM arbio_units WHERE unit_id=ANY($1::text[])',
        [units],
      );
      const buildings = [...new Set(scope.map((row) => row.building_id))];
      const job = plan.work.find((work) => work.incident === incident.key && work.sourceJob);
      const reusedIncident = plan.id === 'S05' && incident.key === 'washer' && job?.sourceJob;
      const incidentId = incident.possible
        ? null
        : reusedIncident
          ? 'arbio-job-' + job.sourceJob
          : 'situation-' + plan.id + '-' + incident.key;
      if (incidentId) {
        incidentIds.set(incident.key, incidentId);
        if (!reusedIncident) {
          await d.rows("INSERT INTO incidents VALUES($1,$2,$3,'open')", [
            incidentId,
            incident.title,
            incident.category,
          ]);
          await d.rows('INSERT INTO incident_properties VALUES($1,$2)', [incidentId, propertyId]);
          for (const unit of units) {
            await d.rows('INSERT INTO incident_units VALUES($1,$2)', [incidentId, unit]);
          }
        }
        const activeReservations =
          incident.reservations ||
          plan.cases
            .filter((track) => track.incident === incident.key && !track.possible)
            .map((track) => track.reservation);
        await d.rows(
          'INSERT INTO incident_stays SELECT $1,id FROM stays WHERE reservation_id=ANY($2::text[]) ON CONFLICT DO NOTHING',
          [incidentId, activeReservations],
        );
      }
      await d.rows('INSERT INTO situation_incidents VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)', [
        plan.id,
        incident.key,
        incidentId,
        incident.title,
        incident.category,
        incident.scope,
        incident.possible ? 'possible' : 'snapshot',
        units,
        buildings,
        incident.asset || null,
      ]);
    }

    for (const track of plan.cases) {
      const caseId = track.possible
        ? null
        : 'arbio-situation-' + plan.id + (track.key === 'main' ? '' : '-' + track.key);
      if (caseId) {
        const related = await first(
          d,
          `SELECT v.id AS conversation_id,v.unit_id FROM conversations v
           JOIN stays s ON s.id=v.stay_id WHERE s.reservation_id=$1 ORDER BY v.id LIMIT 1`,
          [track.reservation],
        );
        if (!related) throw Error('No source conversation for active case ' + caseId);
        const incident = plan.incidents.find((entry) => entry.key === track.incident)!;
        await d.rows(
          `INSERT INTO cases(id,conversation_id,unit_id,title,category,priority,status,owner_team,human,opened,updated)
           VALUES($1,$2,$3,$4,$5,$6,'open','Guest care',true,$7,$7)`,
          [
            caseId,
            related.conversation_id,
            related.unit_id,
            track.title,
            incident.category,
            track.priority,
            snapshot,
          ],
        );
        await d.rows('INSERT INTO incident_cases VALUES($1,$2)', [
          incidentIds.get(track.incident),
          caseId,
        ]);
        const transcript = await d.rows(
          'SELECT id FROM messages WHERE conversation_id=$1 ORDER BY created,id',
          [related.conversation_id],
        );
        const messages = track.messages
          ? track.messages.map((number) => transcript[number - 1])
          : transcript;
        for (const message of messages) {
          if (!message) throw Error('Missing transcript message for ' + caseId);
          await d.rows('INSERT INTO case_messages VALUES($1,$2)', [caseId, message.id]);
        }
        caseCount++;
      }
      await d.rows('INSERT INTO situation_cases VALUES($1,$2,$3,$4,$5,$6,$7,$8)', [
        plan.id,
        track.key,
        track.incident,
        caseId,
        track.reservation,
        track.title,
        track.priority,
        track.possible ? 'possible' : 'snapshot',
      ]);
    }

    for (const work of plan.work) {
      const incidentId = incidentIds.get(work.incident);
      let taskId: string | null = work.sourceJob ? 'arbio-job-' + work.sourceJob : null;
      if (work.kind === 'task' && !work.possible && !taskId) {
        if (!incidentId) throw Error('Active task needs an active incident: ' + work.key);
        taskId = 'situation-' + plan.id + '-work-' + work.key;
        const dueDay = work.details?.dueDay;
        await d.rows(
          "INSERT INTO tasks(id,incident_id,title,team,status,due) VALUES($1,$2,$3,$4,'ready',$5)",
          [taskId, incidentId, work.title, work.team, dueDay ? dueDay + 'T17:00:00+01:00' : null],
        );
        await d.rows(
          'INSERT INTO task_units SELECT $1,unit_id FROM incident_units WHERE incident_id=$2',
          [taskId, incidentId],
        );
      }
      await d.rows('INSERT INTO situation_work VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)', [
        plan.id,
        work.key,
        work.incident,
        taskId,
        work.reservation || null,
        work.title,
        work.team,
        work.kind,
        work.possible ? 'possible' : 'snapshot',
        work.after || null,
        JSON.stringify(work.details || {}),
      ]);
    }

    const timelineScopes = eventIncidents[plan.id];
    if (timelineScopes.length !== situation.whatCanStillHappen.length) {
      throw Error('Every possible event needs an incident track in ' + plan.id);
    }
    for (const [index, item] of situation.whatCanStillHappen.entries()) {
      const condition = item.text.match(/^(If [^:]+):/i)?.[1] || null;
      await d.rows('INSERT INTO situation_events VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)', [
        plan.id,
        index + 1,
        item.at,
        item.kind,
        item.by,
        item.text,
        condition,
        item.refs?.reservationResourceId || null,
        item.refs?.unitResourceId || null,
        item.refs?.smartLockResourceId || null,
        JSON.stringify(item.refs?.attachments || []),
      ]);
      for (const track of timelineScopes[index]) {
        const [target, key] = track.includes(':') ? track.split(':') : [plan.id, track];
        await d.rows('INSERT INTO situation_event_incidents VALUES($1,$2,$3,$4)', [
          plan.id,
          index + 1,
          target,
          key,
        ]);
      }
      eventCount++;
    }
  }

  for (const plan of plans) {
    for (const relation of plan.relations || []) {
      await d.rows('INSERT INTO situation_relations VALUES($1,$2,$3,$4)', [
        plan.id,
        relation.target,
        relation.kind,
        relation.explanation,
      ]);
    }
  }
  return { ...counts, openCases: caseCount, scenarioEvents: eventCount };
}
