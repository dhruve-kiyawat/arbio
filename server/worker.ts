import { first, iso, read, transaction } from './db';
import { exportEvent, partnerStatus, sendServiceSms } from './partners';
import { event } from './workflow';

let running = false;

export async function tick() {
  if (running) return;
  running = true;
  try {
    await transaction(async (d) => {
      const overdue = await d.rows(`
        SELECT
          c.*,
          u.property_id
        FROM
          cases c
          JOIN units u ON u.id = c.unit_id
        WHERE
          c.status <> 'resolved'
          AND c.next_update < now()
          AND NOT EXISTS (
            SELECT
              1
            FROM
              events e
            WHERE
              e.case_id = c.id
              AND e.kind = 'case.overdue'
              AND e.created >= c.next_update
          )
        LIMIT
          20
      `);
      for (const c of overdue)
        await event(d, 'case.overdue', 'Guest update is overdue', 'Relay', c.id, null, {
          propertyId: c.property_id,
        });
    });
    const status = partnerStatus();
    const jobs = await transaction(async (d) => {
      await d.rows(`
        UPDATE outbox
        SET
          state = CASE
            WHEN kind = 'sms' THEN 'unknown'
            ELSE 'retry'
          END
        WHERE
          state = 'sending'
          AND next_try < now()
      `);
      return d.rows(
        `
          UPDATE outbox
          SET
            state = 'sending',
            attempts = attempts + 1,
            next_try = $3
          WHERE
            id IN (
              SELECT
                id
              FROM
                outbox
              WHERE
                state IN ('pending', 'retry')
                AND next_try <= now()
                AND (
                  (
                    kind = 'analytics'
                    AND $1::boolean
                  )
                  OR (
                    kind = 'sms'
                    AND $2::boolean
                  )
                )
              ORDER BY
                next_try
              LIMIT
                5
            )
          RETURNING
            *
        `,
        [status.clickhouse, status.vonageSms, iso(3)],
      );
    });
    for (const job of jobs) {
      let next = 'sent',
        providerId = null;
      try {
        if (job.kind === 'analytics') await exportEvent(job.payload);
        else {
          const recipient = await first(
            read(),
            `
              SELECT
                r.phone,
                c.unit_id
              FROM
                cases c
                JOIN conversations v ON v.id = c.conversation_id
                JOIN stays s ON s.id = v.stay_id
                JOIN reservations r ON r.id = s.reservation_id
              WHERE
                c.id = $1
                AND c.consent
                AND s.eligible
                AND s.departure > now()
            `,
            [job.payload.caseId],
          );
          if (recipient?.phone) {
            const origin = process.env.PUBLIC_BASE_URL;
            const link = origin
              ? new URL('/guest/' + encodeURIComponent(recipient.unit_id), origin).toString()
              : null;
            const update = link
              ? 'Relay: There’s an update from guest care. ' + link
              : 'Relay: There’s an update from guest care. Open your original stay link to read it.';
            providerId = await sendServiceSms(recipient.phone, update, job.id);
          } else next = 'skipped';
        }
      } catch {
        next = job.kind === 'sms' ? 'unknown' : 'retry';
      }
      await transaction((d) =>
        d.rows('UPDATE outbox SET state=$2,provider_id=$3,next_try=$4 WHERE id=$1', [
          job.id,
          next,
          providerId,
          iso(Math.min(30, job.attempts)),
        ]),
      );
    }
  } finally {
    running = false;
  }
}
