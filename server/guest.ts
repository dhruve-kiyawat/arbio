import type { Express, Request, Response } from 'express';
import { randomInt } from 'node:crypto';
import { z } from 'zod';
import {
  check,
  Fault,
  first,
  hashPin,
  id,
  iso,
  read,
  transaction,
  verifyPin,
  type Db,
  type Row,
} from './db';
import { checkVerification, partnerStatus, startVerification, triageGuest } from './partners';
import { demoMode } from './seed';
import { dispatch, event, matches, message, outcome } from './workflow';
import { guestSessionTopic, guestStayTopic, openLiveStream } from './live';

export function cookie(req: Request, name: string) {
  return req.headers.cookie
    ?.split(';')
    .map((value) => value.trim())
    .find((value) => value.startsWith(name + '='))
    ?.slice(name.length + 1);
}

export function setSession(res: Response, name: string, key: string, duration: number) {
  res.cookie(name, key, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.SECURE_COOKIE === 'true',
    maxAge: duration * 60000,
  });
}

async function currentGuestSession(req: Request) {
  const key = cookie(req, 'relay_guest');
  if (!key) return;
  return first(read(), "SELECT * FROM sessions WHERE id=$1 AND role='guest' AND expires>now()", [
    key,
  ]);
}

async function guestSession(req: Request, res: Response) {
  const existing = await currentGuestSession(req);
  if (existing) return existing;
  const next = id('guest') + id('');
  const [created] = await transaction((d) =>
    d.rows("INSERT INTO sessions(id,role,expires) VALUES($1,'guest',$2) RETURNING *", [
      next,
      iso(4320),
    ]),
  );
  setSession(res, 'relay_guest', next, 4320);
  return created;
}

async function unitRecord(d: Db, unit: string) {
  const row = await first(
    d,
    `
      SELECT
        u.*,
        p.name AS property_name
      FROM
        units u
        JOIN properties p ON p.id = u.property_id
      WHERE
        u.id = $1
    `,
    [unit],
  );
  check(row, 404, 'This apartment link is unavailable.');
  return row;
}

async function boundStay(d: Db, session: Row, unit: string) {
  return (
    session.stay_id &&
    (await first(
      d,
      'SELECT * FROM stays WHERE id=$1 AND unit_id=$2 AND eligible AND arrival<=now() AND departure>now()',
      [session.stay_id, unit],
    ))
  );
}

async function currentCase(d: Db, session: Row, unit: string) {
  const stay = await boundStay(d, session, unit);
  return first(
    d,
    `
      SELECT
        c.*
      FROM
        cases c
        JOIN conversations v ON v.id = c.conversation_id
      WHERE
        c.unit_id = $1
        AND (
          (
            v.session_id = $2
            AND v.stay_id IS NULL
          )
          OR v.stay_id = $3
        )
      ORDER BY
        c.opened DESC
      LIMIT
        1
    `,
    [unit, session.id, stay?.id || null],
  );
}

async function openCase(d: Db, session: Row, unit: Row, title: string, category: string) {
  const stay = await boundStay(d, session, unit.id);
  const cid = id('case'),
    vid = id('conv');
  await d.rows('INSERT INTO conversations VALUES($1,$2,$3,$4)', [
    vid,
    session.id,
    unit.id,
    stay?.id || null,
  ]);
  const [c] = await d.rows(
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
          'open',
          'Guest care',
          now(),
          now(),
          $7
        )
      RETURNING
        *
    `,
    [cid, vid, unit.id, title, category, category === 'wifi' ? 'High' : 'Normal', iso(30)],
  );
  await event(
    d,
    'case.opened',
    'Apartment ' + unit.label + ' reported ' + title.toLowerCase(),
    'Guest',
    cid,
    null,
    { category, propertyId: unit.property_id },
  );
  return c;
}

const unitInput = z.string().min(1).max(120);
const payload = z.object({
  unit: unitInput,
  text: z.string().trim().min(1).max(1600),
  channel: z.enum(['text', 'voice']),
  requestId: z.string().min(1).max(150),
});

export async function guestAccess(req: Request) {
  const key = cookie(req, 'relay_guest');
  return key
    ? first(read(), "SELECT * FROM sessions WHERE id=$1 AND role='guest' AND expires>now()", [key])
    : undefined;
}

export function registerGuest(app: Express) {
  app.get('/api/guest/live', async (req, res) => {
    const unit = await unitRecord(read(), unitInput.parse(req.query.unit));
    const session = await currentGuestSession(req);
    if (!session) throw new Fault(401, 'Open guest support before connecting to updates.');
    const stay = await boundStay(read(), session, unit.id);
    const topics = [guestSessionTopic(unit.id, session.id)];
    let expires = new Date(session.expires).getTime();
    if (stay) {
      topics.push(guestStayTopic(stay.id));
      expires = Math.min(expires, new Date(stay.departure).getTime());
    }
    openLiveStream(res, topics, expires);
  });
  app.get('/api/guest/context', async (req, res) => {
    const reservation = z.string().optional().parse(req.query.reservation);
    let unit = z.string().optional().parse(req.query.unit);
    if (reservation)
      unit = (
        await first(
          read(),
          `
            SELECT
              unit_id
            FROM
              stays
            WHERE
              reservation_id = $1
              AND eligible
              AND arrival <= now()
              AND departure > now()
            ORDER BY
              arrival DESC
            LIMIT
              1
          `,
          [reservation],
        )
      )?.unit_id;
    const row = await unitRecord(read(), unitInput.parse(unit));
    const session = await guestSession(req, res);
    const stay = await boundStay(read(), session, row.id);
    const c = await currentCase(read(), session, row.id);
    const updates = c
      ? await read().rows(
          `
            SELECT
              m.id,
              m.author,
              m.body AS text,
              m.created AS time
            FROM
              messages m
              JOIN case_messages cm ON cm.message_id = m.id
            WHERE
              cm.case_id = $1
              AND m.visibility = 'guest'
            ORDER BY
              m.created,
              m.id
          `,
          [c.id],
        )
      : [];
    res.json({
      unit: row.id,
      unitLabel: row.label,
      propertyName: row.property_name,
      authenticated: !!stay,
      voiceEnabled: partnerStatus().gradium,
      demo: demoMode,
      demoPin: demoMode ? process.env.DEMO_STAY_PIN || '2468' : undefined,
      case: c
        ? {
            id: c.id,
            status: c.status,
            owner: c.owner_team,
            nextUpdateAt: c.next_update,
            verified: !!stay,
            consent: c.consent,
            updates,
          }
        : null,
    });
  });
  app.post('/api/guest/message', async (req, res) => {
    const input = payload.parse(req.body),
      d = read();
    const session = await guestSession(req, res),
      unit = await unitRecord(d, input.unit);
    const key = 'report:' + session.id + ':' + input.requestId;
    const stay = await boundStay(d, session, unit.id),
      existing = await currentCase(d, session, unit.id);
    const text = input.text;
    const wifi = /wi[- ]?fi|internet|network|offline|wlan/i.test(text);
    const towels = /towels?|handt[üu]ch|serviette/i.test(text);
    const hasHuman =
      /\b(?:human|talk to (?:staff|a person)|mit einem menschen|feuer|rauch|fire|smoke|flood|medical emergency)\b/i.test(
        text,
      );
    const wantsNetwork =
      /network (?:name|should)|which (?:wi[- ]?fi|network)|password|ssid|welcome card|netzwerkname|passwort/i.test(
        text,
      );
    let ai: Awaited<ReturnType<typeof triageGuest>> | null | undefined;
    if (
      partnerStatus().gemini &&
      !existing?.human &&
      !(await first(d, 'SELECT id FROM commands WHERE id=$1', [key]))
    ) {
      const previous = existing
        ? await d.rows(
            `
              SELECT
                author AS role,
                body AS text
              FROM
                messages
              WHERE
                conversation_id = $1
                AND visibility = 'guest'
              ORDER BY
                created
              LIMIT
                24
            `,
            [existing.conversation_id],
          )
        : [];
      ai = await triageGuest({
        messages: [
          ...previous.map((row) => ({ role: row.role, text: row.text })),
          { role: 'guest', text },
        ],
        unitFacts: stay && unit.network ? ['Approved Wi-Fi network name: ' + unit.network] : [],
        verified: !!stay,
      }).catch(() => null);
    }
    await transaction(async (tx) => {
      if (await first(tx, 'SELECT id FROM commands WHERE id=$1', [key])) return;
      let category = wifi
        ? 'wifi'
        : towels
          ? 'housekeeping'
          : ai?.category === 'wifi' || ai?.category === 'housekeeping'
            ? ai.category
            : existing?.status !== 'resolved' && existing?.category
              ? existing.category
              : 'other';
      if (!wifi && !towels && ai?.category === 'other' && existing?.status === 'resolved')
        category = 'other';
      const latest = await currentCase(tx, session, unit.id);
      const hasPrevious = latest && latest.status !== 'resolved' && latest.category === category;
      const c = hasPrevious
        ? latest
        : await openCase(
            tx,
            session,
            unit,
            category === 'wifi'
              ? wantsNetwork
                ? 'Finding the guest network'
                : 'Wi-Fi outage'
              : category === 'housekeeping'
                ? 'Fresh towels requested'
                : 'Guest needs assistance',
            category,
          );
      const mid = await message(tx, c, 'guest', text, input.channel);
      if (wifi && towels) {
        const second = await openCase(tx, session, unit, 'Fresh towels requested', 'housekeeping');
        await tx.rows('INSERT INTO case_messages VALUES($1,$2)', [second.id, mid]);
        await dispatch(tx, second);
        await message(tx, second, 'assistant', 'Housekeeping has your towel request.');
      }
      const safeStep =
        !hasHuman &&
        !c.human &&
        category === 'wifi' &&
        (wantsNetwork || ai?.nextAction === 'self_service');
      if (ai)
        await event(
          tx,
          'triage.suggested',
          'Gemini reviewed the guest’s report',
          'Relay',
          c.id,
          null,
          {
            category,
            model: ai.model,
            suggestion: ai.nextAction,
            summary: ai.summary,
            evidence: ai.evidence,
            propertyId: unit.property_id,
          },
        );
      if (safeStep && stay && unit.network) {
        await message(
          tx,
          c,
          'assistant',
          'Connect to ' + unit.network + ' on your device. Does that get you online?',
        );
        await tx.rows("UPDATE cases SET status='waiting_confirmation' WHERE id=$1", [c.id]);
      } else if (safeStep && !stay) {
        await message(
          tx,
          c,
          'assistant',
          'Verify your stay to see the approved Wi-Fi network for this apartment.',
        );
      } else if (c.human && hasPrevious) {
        await tx.rows('UPDATE cases SET next_update=$2 WHERE id=$1', [c.id, iso(15)]);
      } else {
        await tx.rows('UPDATE cases SET human=$2,next_update=$3 WHERE id=$1', [
          c.id,
          hasHuman || category === 'other' || ai === null,
          iso(30),
        ]);
        const match =
          category === 'wifi' &&
          (await matches(tx, unit.property_id)).some((result) => result.caseId === c.id);
        if (!match) await dispatch(tx, c);
        await message(
          tx,
          c,
          'assistant',
          category === 'housekeeping'
            ? 'Housekeeping has your towel request.'
            : match
              ? 'Guest care is checking your report alongside another issue in the building. We’ll update you here.'
              : category === 'wifi'
                ? 'Our team has your Wi-Fi report. You can follow the investigation here.'
                : 'Guest care has your message and will follow up here.',
        );
      }
      await tx.rows("INSERT INTO commands VALUES($1,'{}')", [key]);
    });
    res.json({ ok: true });
  });
  app.post('/api/guest/verify/start', async (req, res) => {
    const { unit, pin } = z
      .object({ unit: unitInput, pin: z.string().min(1).max(100) })
      .parse(req.body);
    await unitRecord(read(), unit);
    const session = await guestSession(req, res);
    const attempts = await first(
      read(),
      'SELECT count(*)::int AS n FROM commands WHERE id LIKE $1',
      ['pin:' + session.id + ':' + Math.floor(Date.now() / 900000) + ':%'],
    );
    check(attempts.n < 5, 429, 'Too many attempts. Please try again in 15 minutes.');
    await transaction((d) =>
      d.rows("INSERT INTO commands VALUES($1,'{}')", [
        'pin:' + session.id + ':' + Math.floor(Date.now() / 900000) + ':' + id('a'),
      ]),
    );
    const active = await read().rows(
      `
        SELECT
          s.*,
          r.pin_hash,
          r.phone
        FROM
          stays s
          JOIN reservations r ON r.id = s.reservation_id
        WHERE
          s.unit_id = $1
          AND s.eligible
          AND s.arrival <= now()
          AND s.departure > now()
        ORDER BY
          s.arrival DESC
        LIMIT
          10
      `,
      [unit],
    );
    const stay = active.find((s) => verifyPin(pin, s.pin_hash));
    check(stay, 401, 'That stay PIN did not match.');
    const challenge = id('otp');
    const live = partnerStatus().vonageVerify && stay!.phone;
    if (!live && !demoMode)
      throw new Fault(503, 'Verification is unavailable. You can still reach guest care.');
    const provider = live
      ? await startVerification(stay!.phone).catch(() => {
          throw new Fault(503, 'We couldn’t send a verification code. Try again shortly.');
        })
      : null;
    const demoCode = live ? undefined : String(randomInt(100000, 1000000));
    await transaction((d) =>
      d.rows(
        `
          INSERT INTO
            challenges (
              id,
              session_id,
              stay_id,
              provider_id,
              demo_hash,
              expires
            )
          VALUES
            ($1, $2, $3, $4, $5, $6)
        `,
        [challenge, session.id, stay!.id, provider, demoCode ? hashPin(demoCode) : null, iso(5)],
      ),
    );
    res.json({ requestId: challenge, demoCode });
  });
  app.post('/api/guest/verify/check', async (req, res) => {
    const { unit, requestId, code } = z
      .object({
        unit: unitInput,
        requestId: z.string().max(120),
        code: z.string().regex(/^\d{4,10}$/),
      })
      .parse(req.body);
    const session = await guestSession(req, res);
    const challenge = await transaction(async (d) => {
      const [c] = await d.rows(
        `
          UPDATE challenges c
          SET
            attempts = attempts + 1
          FROM
            stays s
          WHERE
            c.id = $1
            AND c.session_id = $2
            AND s.id = c.stay_id
            AND s.unit_id = $3
            AND c.expires > now()
            AND s.eligible
            AND s.departure > now()
            AND c.attempts < 5
            AND NOT used
          RETURNING
            c.*
        `,
        [requestId, session.id, unit],
      );
      return c;
    });
    check(challenge, 401, 'This code has expired. Request a new code.');
    const valid = challenge.provider_id
      ? await checkVerification(challenge.provider_id, code).catch(() => {
          throw new Fault(503, 'Verification is temporarily unavailable.');
        })
      : verifyPin(code, challenge.demo_hash);
    check(valid, 401, 'That code did not match.');
    await transaction(async (d) => {
      const [claimed] = await d.rows(
        'UPDATE challenges SET used=true WHERE id=$1 AND NOT used RETURNING id',
        [requestId],
      );
      check(claimed, 409, 'This verification code was already used.');
      await d.rows('UPDATE sessions SET stay_id=$2 WHERE id=$1', [session.id, challenge.stay_id]);
      await d.rows(
        'UPDATE conversations SET stay_id=$2 WHERE session_id=$1 AND stay_id IS NULL AND unit_id=$3',
        [session.id, challenge.stay_id, unit],
      );
      const c = await currentCase(d, { ...session, stay_id: challenge.stay_id }, unit);
      const row = await unitRecord(d, unit);
      if (c?.status === 'open' && c.title === 'Finding the guest network' && row.network) {
        await message(
          d,
          c,
          'assistant',
          'Connect to ' + row.network + ' on your device. Does that get you online?',
        );
        await d.rows("UPDATE cases SET status='waiting_confirmation' WHERE id=$1", [c.id]);
      }
    });
    res.json({ ok: true });
  });
  app.post('/api/guest/consent', async (req, res) => {
    const { unit, enabled } = z.object({ unit: unitInput, enabled: z.boolean() }).parse(req.body);
    const session = await guestSession(req, res);
    await transaction(async (d) => {
      check(
        await boundStay(d, session, unit),
        403,
        'Verify your stay before changing text updates.',
      );
      const c = await currentCase(d, session, unit);
      check(c, 404, 'Start a report first.');
      await d.rows('UPDATE cases SET consent=$2 WHERE id=$1', [c.id, enabled]);
    });
    res.json({ ok: true });
  });
  app.post('/api/guest/outcome', async (req, res) => {
    const { unit, working } = z.object({ unit: unitInput, working: z.boolean() }).parse(req.body);
    const session = await guestSession(req, res);
    await transaction(async (d) => {
      const c = await currentCase(d, session, unit);
      check(c, 404, 'Start a report first.');
      await outcome(d, c, working);
    });
    res.json({ ok: true });
  });
  app.post('/api/guest/handoff', async (req, res) => {
    const { unit } = z.object({ unit: unitInput }).parse(req.body);
    const session = await guestSession(req, res);
    await transaction(async (d) => {
      const row = await unitRecord(d, unit);
      const found = await currentCase(d, session, unit);
      const c =
        found && found.status !== 'resolved'
          ? found
          : await openCase(d, session, row, 'Requested guest care', 'other');
      await d.rows(
        "UPDATE cases SET human=true,status='investigating',next_update=$2 WHERE id=$1",
        [c.id, iso(15)],
      );
      await message(d, c, 'assistant', 'A member of guest care will follow up here.');
      await event(d, 'case.handoff', 'Guest requested a person', 'Guest', c.id, null, {
        propertyId: row.property_id,
      });
    });
    res.json({ ok: true });
  });
}
