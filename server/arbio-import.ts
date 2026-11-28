import { readFile, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { first, hashPin, type Db, type Row } from './db';
import { demoMode } from './seed';
import { teams } from './rules';
import { event } from './workflow';

const collections = [
  'properties',
  'units',
  'reservations',
  'conversations',
  'knowledge',
  'people',
  'cleaning_and_repairs',
  'smart_locks',
  'emails',
  'situations',
  '_meta',
] as const;

export async function readArbioPack(directory: string) {
  const child = resolve(directory, 'data');
  const root = (await stat(child).catch(() => null))?.isDirectory() ? child : directory;
  const entries = await Promise.all(
    collections.map(async (kind) => {
      const data = JSON.parse(await readFile(resolve(root, kind + '.json'), 'utf8'));
      if (!['_meta', 'smart_locks'].includes(kind) && !Array.isArray(data)) {
        throw new Error(kind + '.json must contain an array');
      }
      return [kind, data] as const;
    }),
  );
  return Object.fromEntries(entries) as Record<(typeof collections)[number], any>;
}

type Pack = Awaited<ReturnType<typeof readArbioPack>>;
const dormantStays = new Set(['cancelled', 'expired', 'no_show']);
const privateFields =
  /^(?:code|defaultCode|password|phone|reservationPagePhone|email|guestEmail|hostEmail|recipientEmail|contacts)$/i;
function omitCredentials(value: unknown, redact: (text: string) => string): unknown {
  if (typeof value === 'string') return redact(value);
  if (Array.isArray(value)) return value.map((entry) => omitCredentials(entry, redact));
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !privateFields.test(key))
      .map(([key, entry]) => [key, omitCredentials(entry, redact)]),
  );
}

async function saveRecord(
  d: Db,
  kind: string,
  id: string,
  propertyId: string | null,
  payload: unknown,
) {
  if (!id) throw new Error('Missing source identifier for ' + kind);
  await d.rows(
    `INSERT INTO arbio_records(kind,source_id,property_id,payload) VALUES($1,$2,$3,$4)
     ON CONFLICT(kind,source_id) DO UPDATE SET property_id=excluded.property_id,payload=excluded.payload`,
    [kind, id, propertyId, JSON.stringify(payload)],
  );
}

function localTime(date: string, time: string | null, fallback: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}(?::\d{2})?$/.test(time || fallback)) {
    throw new Error('Invalid local date or time in Arbio pack');
  }
  return date + 'T' + (time || fallback);
}

const actorFor = (person: Row, team?: Row) => {
  if (person.type === 'Cleaner') return 'Housekeeping';
  if (person.type === 'Technician') return 'Maintenance';
  if (person.type !== 'Employee') return null;
  if (team?.name === 'guest_comm_de_at') return 'Guest care';
  if (team?.name === 'guest_experience') return 'Guest Experience';
  if (team?.name === 'central_ops') return 'Central Ops';
  if (team?.name === 'finops') return 'FinOps';
  if (team?.name.startsWith('property_management_')) return 'Local team';
  return null;
};

export async function importArbioPack(d: Db, pack: Pack, createReviewCases = true) {
  for (const team of teams) {
    await d.rows('INSERT INTO teams VALUES($1) ON CONFLICT DO NOTHING', [team]);
  }

  const places = new Map<string, Row>(pack.properties.map((place: Row) => [place.pmsId, place]));
  const people = new Map<string, Row>(pack.people.map((person: Row) => [person._id, person]));
  const peopleByName = new Map<string, Row>(
    pack.people.map((person: Row) => [person.name, person]),
  );
  const unitScopes = new Map<string, { unit: Row; building: Row; property: Row; city: Row }>();
  const credentials = new Set<string>();
  for (const code of pack.smart_locks.accessCodes) credentials.add(code.code);
  for (const unit of pack.units) credentials.add(unit.profile?.wifiDetails?.password);
  for (const place of [...pack.properties, ...pack.units]) {
    for (const step of place.accessInfo?.checkInSteps || [])
      credentials.add(step.lock?.defaultCode);
  }
  const secretTokens = [...credentials]
    .filter((token) => typeof token === 'string' && token.length >= 4)
    .sort((a, b) => b.length - a.length);
  const redact = (text: string) =>
    secretTokens.reduce((result, token) => result.replaceAll(token, '[credential removed]'), text);
  const record = (kind: string, id: string, property: string | null, payload: unknown) =>
    saveRecord(d, kind, id, property, omitCredentials(payload, redact));

  for (const place of places.values()) {
    if (place.layer !== 'property') continue;
    const city = places.get(place.parent);
    if (!city) throw new Error('Missing city for ' + place.pmsId);
    await d.rows(
      `INSERT INTO properties(id,name,city) VALUES($1,$2,$3)
       ON CONFLICT(id) DO UPDATE SET name=excluded.name,city=excluded.city`,
      [place.resourceId, place.profile.name, city.city],
    );
    for (const person of people.values()) {
      const team = actorFor(person, people.get(person.parent));
      const belongsToCity =
        person.attributes?.city === city.city ||
        ['Guest Experience', 'Central Ops', 'FinOps'].includes(team || '');
      if (!team || person.status !== 'active' || (team !== 'Guest care' && !belongsToCity))
        continue;
      // The roster supplies prose availability. Leave scheduling decisions to the operator.
      await d.rows(
        `INSERT INTO workers(id,name,team,property_id,on_shift) VALUES($1,$2,$3,$4,$5)
         ON CONFLICT(id) DO UPDATE SET name=excluded.name,team=excluded.team`,
        [person._id + ':' + place.resourceId, person.name, team, place.resourceId, demoMode],
      );
    }
  }

  for (const place of places.values()) {
    const parent = places.get(place.parent);
    const propertyId =
      place.layer === 'property'
        ? place.resourceId
        : place.layer === 'building'
          ? parent?.resourceId
          : null;
    await record(place.layer, place.resourceId, propertyId || null, place);
  }
  for (const unit of pack.units) {
    const building = places.get(unit.parent);
    const property = building && places.get(building.parent);
    const city = property && places.get(property.parent);
    if (!building || !property || !city)
      throw new Error('Missing unit hierarchy for ' + unit.resourceId);
    unitScopes.set(unit.resourceId, { unit, building, property, city });
    await d.rows(
      `INSERT INTO units(id,property_id,label,network) VALUES($1,$2,$3,$4)
       ON CONFLICT(id) DO UPDATE SET label=excluded.label,network=excluded.network,property_id=excluded.property_id`,
      [
        unit.resourceId,
        property.resourceId,
        unit.profile.unitNumber,
        unit.profile.wifiDetails?.ssid ??
          building.profile?.wifiDetails?.ssid ??
          property.profile?.wifiDetails?.ssid ??
          city.profile?.wifiDetails?.ssid ??
          null,
      ],
    );
    await d.rows(
      `INSERT INTO arbio_units VALUES($1,$2,$3,$4) ON CONFLICT(unit_id) DO UPDATE SET
       building_id=excluded.building_id,city_id=excluded.city_id,pms_id=excluded.pms_id`,
      [unit.resourceId, building.resourceId, city.resourceId, unit.pmsId],
    );
    await record('unit', unit.resourceId, property.resourceId, unit);
  }

  const stays = new Map<string, { id: string; unitId: string; propertyId: string }>();
  const importedPin = hashPin(
    demoMode ? process.env.DEMO_STAY_PIN || '2468' : randomBytes(32).toString('hex'),
  );
  for (const reservation of pack.reservations) {
    const scope = unitScopes.get(reservation.unitResourceId);
    if (!scope) throw new Error('Reservation references an unknown unit');
    const reservationId = reservation.resourceId;
    const propertyId = scope.property.resourceId;
    await record('reservation', reservationId, propertyId, reservation);
    await d.rows(
      'INSERT INTO reservations(id,pin_hash,phone) VALUES($1,$2,$3) ON CONFLICT(id) DO NOTHING',
      [reservationId, importedPin, demoMode ? process.env.DEMO_GUEST_PHONE || null : null],
    );
    const eligible = reservation.isCurrent && !dormantStays.has(reservation.lifecycleState);
    // Keep historical assignments for audit and revoke access through old room links.
    await d.rows(
      'UPDATE stays SET eligible=false WHERE reservation_id=$1 AND eligible AND (unit_id<>$2 OR NOT $3::boolean)',
      [reservationId, reservation.unitResourceId, eligible],
    );
    if (!eligible) continue;
    const stayId = reservationId + ':' + reservation.unitResourceId;
    stays.set(reservationId, { id: stayId, unitId: reservation.unitResourceId, propertyId });
    await d.rows(
      `INSERT INTO stays(id,reservation_id,unit_id,arrival,departure)
       VALUES($1,$2,$3,$4::timestamp AT TIME ZONE $6,$5::timestamp AT TIME ZONE $6)
       ON CONFLICT(id) DO UPDATE SET arrival=excluded.arrival,departure=excluded.departure,eligible=true`,
      [
        stayId,
        reservationId,
        reservation.unitResourceId,
        localTime(reservation.arrivalDate, reservation.checkInTime, '15:00'),
        localTime(reservation.departureDate, reservation.checkOutTime, '10:00'),
        pack._meta.timezone,
      ],
    );
  }

  const conversations = new Map<string, Row>();
  for (const conversation of pack.conversations) {
    const stay = stays.get(conversation.reservationResourceId);
    await record('conversation', conversation.id, stay?.propertyId || null, conversation);
    if (!stay) continue;
    conversations.set(conversation.reservationResourceId, conversation);
    await d.rows('INSERT INTO conversations VALUES($1,NULL,$2,$3) ON CONFLICT(id) DO NOTHING', [
      conversation.id,
      stay.unitId,
      stay.id,
    ]);
    for (const message of conversation.messages) {
      const author = message.isIncoming ? 'guest' : message.isAutomation ? 'assistant' : 'operator';
      await d.rows(
        `INSERT INTO messages VALUES($1,$2,$3,$4,'source',$5,$6) ON CONFLICT(id) DO UPDATE SET visibility='source' WHERE messages.conversation_id=excluded.conversation_id AND messages.visibility<>'source'`,
        [
          message.id,
          conversation.id,
          author,
          message.communicationType || 'text',
          redact(message.body || ''),
          message.date,
        ],
      );
    }
  }

  let casesCreated = 0;
  for (const situation of pack.situations) {
    const reference = situation.refs?.unitResourceIds?.[0];
    const scope = unitScopes.get(reference);
    await record('situation', situation.id, scope?.property.resourceId || null, situation);
    if (!createReviewCases) continue;
    const reservationId = situation.refs?.reservationResourceIds?.find((key: string) =>
      conversations.has(key),
    );
    const conversation = conversations.get(reservationId);
    const stay = stays.get(reservationId);
    if (!stay || !conversation) continue;
    const caseId = 'arbio-situation-' + situation.id;
    const subject = situation.title;
    const category =
      situation.id === 'S09'
        ? 'wifi'
        : situation.id === 'S01' || situation.id === 'S04'
          ? 'comfort'
          : 'other';
    const created = await d.rows(
      `INSERT INTO cases(id,conversation_id,unit_id,title,category,priority,status,owner_team,human,opened,updated)
       VALUES($1,$2,$3,$4,$5,'Normal','open','Guest care',true,$6,$6) ON CONFLICT(id) DO NOTHING RETURNING id`,
      [caseId, conversation.id, stay.unitId, subject, category, pack._meta.snapshotAt],
    );
    casesCreated += created.length;
    if (created.length) {
      await event(
        d,
        'case.imported',
        'Created from Arbio situation ' + situation.id,
        'Arbio import',
        caseId,
        null,
        { category, propertyId: stay.propertyId },
      );
    }
    for (const message of conversation.messages) {
      await d.rows('INSERT INTO case_messages VALUES($1,$2) ON CONFLICT DO NOTHING', [
        caseId,
        message.id,
      ]);
    }
  }

  for (const job of pack.cleaning_and_repairs) {
    const scope = unitScopes.get(job.unitResourceId);
    if (!scope) throw new Error('Job references an unknown unit');
    const propertyId = scope.property.resourceId;
    await record('job', String(job.jobId), propertyId, job);
    const incidentId = 'arbio-job-' + job.jobId;
    const category = job.department === 'housekeeping' ? 'housekeeping' : 'maintenance';
    const team = category === 'housekeeping' ? 'Housekeeping' : 'Maintenance';
    const complete = job.status === 'finished';
    const isNew = await d.rows(
      'INSERT INTO incidents VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING id',
      [incidentId, job.name, category, complete ? 'closed' : 'open'],
    );
    await d.rows('INSERT INTO incident_properties VALUES($1,$2) ON CONFLICT DO NOTHING', [
      incidentId,
      propertyId,
    ]);
    await d.rows('INSERT INTO incident_units VALUES($1,$2) ON CONFLICT DO NOTHING', [
      incidentId,
      job.unitResourceId,
    ]);
    const stay = stays.get(job.reservationResourceId);
    if (stay)
      await d.rows('INSERT INTO incident_stays VALUES($1,$2) ON CONFLICT DO NOTHING', [
        incidentId,
        stay.id,
      ]);
    const person = peopleByName.get(job.assignees?.[0]);
    const worker =
      person &&
      (await first(d, 'SELECT id FROM workers WHERE id=$1 AND team=$2', [
        person._id + ':' + propertyId,
        team,
      ]));
    await d.rows(
      `INSERT INTO tasks(id,incident_id,title,team,worker_id,status,due,evidence)
       VALUES($1,$1,$2,$3,$4,$5,$6::timestamp AT TIME ZONE $7,$8) ON CONFLICT(id) DO NOTHING`,
      [
        incidentId,
        job.name,
        team,
        worker?.id || null,
        complete ? 'complete' : 'ready',
        job.scheduledDate ? localTime(job.scheduledDate, job.scheduledTime, '12:00') : null,
        pack._meta.timezone,
        complete ? redact(job.notes || '') : '',
      ],
    );
    await d.rows('INSERT INTO task_units VALUES($1,$2) ON CONFLICT DO NOTHING', [
      incidentId,
      job.unitResourceId,
    ]);
    if (
      isNew.length &&
      !(await first(d, "SELECT 1 FROM events WHERE incident_id=$1 AND kind='job.imported'", [
        incidentId,
      ]))
    )
      await event(
        d,
        'job.imported',
        'Imported scheduled work from Arbio',
        'Arbio import',
        null,
        incidentId,
        { category, propertyId },
      );
  }

  for (const entry of pack.knowledge) await record('knowledge', entry.resourceId, null, entry);
  for (const person of people.values()) await record('person', person._id, null, person);
  for (const email of pack.emails) await record('email', email.id, null, email);
  for (const device of pack.smart_locks.devices)
    await record('lock', device.resourceId, null, device);
  for (const code of pack.smart_locks.accessCodes) {
    await record(
      'lock_access',
      code.resourceId,
      stays.get(code.reservationResourceId)?.propertyId || null,
      code,
    );
  }
  await record('snapshot', 'arbio-bbh-2026', null, pack._meta);

  return {
    properties: pack.properties.filter((p: Row) => p.layer === 'property').length,
    buildings: pack.properties.filter((p: Row) => p.layer === 'building').length,
    units: pack.units.length,
    reservations: pack.reservations.length,
    conversations: pack.conversations.length,
    jobs: pack.cleaning_and_repairs.length,
    situations: pack.situations.length,
    newReviewCases: casesCreated,
  };
}
