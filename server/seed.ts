import { first, hashPin, iso, type Db } from './db';
import { defaultRule, teams } from './rules';
import { dispatch, event, message } from './workflow';
export const demoMode =
  process.env.DEMO_MODE === 'true' ||
  (process.env.DEMO_MODE !== 'false' && process.env.NODE_ENV !== 'production');

export async function seed(d: Db) {
  if (await first(d, 'SELECT 1 FROM properties LIMIT 1')) return;
  for (const name of teams) await d.rows('INSERT INTO teams VALUES($1)', [name]);
  await d.rows("INSERT INTO properties VALUES('mitte','Lindenhof Apartments','Berlin, Mitte')");
  if (!demoMode) return;
  for (const [idx, unit] of ['201', '202', '204', '206'].entries()) {
    await d.rows("INSERT INTO units VALUES($1,'mitte',$1,$2)", [
      unit,
      unit === '201' ? 'Lindenhof Courtyard' : 'Lindenhof Guest',
    ]);
    await d.rows('INSERT INTO reservations VALUES($1,$2,$3)', [
      'DEMO-' + unit,
      hashPin(process.env.DEMO_STAY_PIN || '2468'),
      process.env.DEMO_GUEST_PHONE || null,
    ]);
    await d.rows('INSERT INTO stays VALUES($1,$2,$3,$4,$5)', [
      'stay-' + unit,
      'DEMO-' + unit,
      unit,
      iso(-1440 - idx),
      iso(4320),
    ]);
  }
  for (const label of ['A', 'B'])
    await d.rows("INSERT INTO assets VALUES($1,'mitte',$2)", ['gw-' + label, 'Gateway ' + label]);
  for (const unit of ['201', '202', '204', '206'])
    await d.rows('INSERT INTO coverage VALUES($1,$2)', [
      ['204', '206'].includes(unit) ? 'gw-A' : 'gw-B',
      unit,
    ]);
  for (const [id, name, team] of [
    ['mara', 'Mara Fischer', 'Guest care'],
    ['alex', 'Alex Weber', 'Maintenance'],
    ['luca', 'Luca Stein', 'Local team'],
    ['nina', 'Nina Vogt', 'Housekeeping'],
  ])
    await d.rows("INSERT INTO workers VALUES($1,$2,$3,'mitte',true)", [id, name, team]);
  await d.rows(
    `
      INSERT INTO
        rules
      VALUES
        (
          'rule-wifi-1',
          'mitte',
          1,
          $1,
          'Starter rule for shared connectivity reports',
          $2
        )
    `,
    [JSON.stringify({ ...defaultRule, team: 'Maintenance' }), iso(-1440)],
  );
  for (const [unit, num, title, category, priority, status, mins, text] of [
    [
      '204',
      '1042',
      'Wi-Fi keeps disconnecting',
      'wifi',
      'High',
      'investigating',
      7,
      'I can join the guest network but it drops on both my phone and laptop.',
    ],
    [
      '202',
      '1041',
      'Fresh towels requested',
      'housekeeping',
      'Normal',
      'investigating',
      21,
      'Could we have two fresh bath towels, please?',
    ],
    [
      '201',
      '1040',
      'Heating feels too low',
      'comfort',
      'Normal',
      'waiting_confirmation',
      46,
      'The living room feels cold even after changing the thermostat.',
    ],
    [
      '201',
      '1039',
      'Finding the guest network',
      'wifi',
      'Low',
      'resolved',
      90,
      'Which network should I connect to?',
    ],
  ] as const) {
    const cid = 'case-' + num,
      vid = 'conv-' + num;
    await d.rows('INSERT INTO conversations VALUES($1,NULL,$2,$3)', [vid, unit, 'stay-' + unit]);
    await d.rows(
      `
        INSERT INTO
          cases (
            id,
            conversation_id,
            unit_id,
            title,
            category,
            priority,
            status,
            owner_team,
            opened,
            updated,
            next_update
          )
        VALUES
          (
            $1,
            $2,
            $3,
            $4,
            $5,
            $6,
            $7,
            'Guest care',
            $8,
            $8,
            $9
          )
      `,
      [
        cid,
        vid,
        unit,
        title,
        category,
        priority,
        status,
        iso(-mins),
        status === 'resolved' ? null : iso(30 - (mins % 20)),
      ],
    );
    const c = await first(d, 'SELECT * FROM cases WHERE id=$1', [cid]);
    await message(d, c, 'guest', text);
    await event(d, 'case.opened', 'Guest reported ' + title.toLowerCase(), 'Guest', cid, null, {
      category,
    });
    if (status === 'investigating') {
      await dispatch(d, c);
      await message(
        d,
        c,
        'assistant',
        category === 'wifi'
          ? 'Thanks for trying both devices. Maintenance has your report and will check the connection.'
          : 'Housekeeping has your request for two towels.',
      );
    }
    if (status === 'waiting_confirmation')
      await message(
        d,
        c,
        'operator',
        'The local team checked the heating. Is the apartment warming up now?',
      );
    if (status === 'resolved') {
      await message(d, c, 'assistant', 'Use the network named on the welcome card.');
      await message(d, c, 'guest', 'That worked, thank you!');
      await event(d, 'case.self_service', 'Confirmed with no staff task', 'Relay', cid, null, {
        category,
      });
    }
    await d.rows('UPDATE cases SET updated=$2 WHERE id=$1', [cid, iso(-mins)]);
    await d.rows('UPDATE messages SET created=$2 WHERE conversation_id=$1', [vid, iso(-mins)]);
    await d.rows('UPDATE events SET created=$2 WHERE case_id=$1', [cid, iso(-mins)]);
  }
}
