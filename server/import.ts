import { readFile, stat } from 'node:fs/promises';
import { z } from 'zod';
import { connect, transaction, hashPin, close } from './db';
import { demoMode, seed } from './seed';
import { importArbioPack, readArbioPack } from './arbio-import';
const str = z.string().min(1);
const format = z.object({
  properties: z.array(z.object({ id: str, name: str, city: str })),
  units: z.array(
    z.object({ id: str, propertyId: str, label: str, network: str.nullable().optional() }),
  ),
  stays: z.array(
    z.object({
      id: str,
      reservationId: str,
      unitId: str,
      arrival: z.iso.datetime({ offset: true }),
      departure: z.iso.datetime({ offset: true }),
      pin: str.optional(),
      phone: z
        .string()
        .regex(/^\+[1-9]\d{6,14}$/)
        .nullable()
        .optional(),
    }),
  ),
  assets: z
    .array(z.object({ id: str, propertyId: str, name: str, unitIds: z.array(str) }))
    .default([]),
  workers: z
    .array(
      z.object({
        id: str,
        name: str,
        team: z.enum(['Guest care', 'Maintenance', 'Local team', 'Housekeeping']),
        propertyId: str,
        onShift: z.boolean(),
      }),
    )
    .default([]),
});
const sourcePath = process.argv[2];
if (!sourcePath) throw new Error('Pass an Arbio data directory or a normalized JSON file.');
const fromPack = (await stat(sourcePath)).isDirectory();
const json = fromPack ? null : format.parse(JSON.parse(await readFile(sourcePath, 'utf8')));
await connect();
try {
  if (!json) {
    const pack = await readArbioPack(sourcePath);
    const result = await transaction(async (d) => {
      if (demoMode) await seed(d);
      return importArbioPack(d, pack);
    });
    console.log(JSON.stringify(result, null, 2));
  } else
    await transaction(async (d) => {
      await seed(d);
      for (const p of json.properties)
        await d.rows(
          `
          INSERT INTO
            properties
          VALUES
            ($1, $2, $3)
          ON CONFLICT (id) DO UPDATE
          SET
            name = excluded.name,
            city = excluded.city
        `,
          [p.id, p.name, p.city],
        );
      for (const u of json.units)
        await d.rows(
          `
          INSERT INTO
            units
          VALUES
            ($1, $2, $3, $4)
          ON CONFLICT (id) DO UPDATE
          SET
            label = excluded.label,
            network = excluded.network
        `,
          [u.id, u.propertyId, u.label, u.network || null],
        );
      for (const s of json.stays) {
        if (s.pin)
          await d.rows(
            `
            INSERT INTO
              reservations
            VALUES
              ($1, $2, $3)
            ON CONFLICT (id) DO UPDATE
            SET
              pin_hash = excluded.pin_hash,
              phone = excluded.phone
          `,
            [s.reservationId, hashPin(s.pin), s.phone || null],
          );
        await d.rows(
          `
          INSERT INTO
            stays
          VALUES
            ($1, $2, $3, $4, $5)
          ON CONFLICT (id) DO UPDATE
          SET
            arrival = excluded.arrival,
            departure = excluded.departure
        `,
          [s.id, s.reservationId, s.unitId, s.arrival, s.departure],
        );
      }
      for (const a of json.assets) {
        await d.rows(
          'INSERT INTO assets VALUES($1,$2,$3) ON CONFLICT(id) DO UPDATE SET name=excluded.name',
          [a.id, a.propertyId, a.name],
        );
        await d.rows('DELETE FROM coverage WHERE asset_id=$1', [a.id]);
        for (const u of a.unitIds) await d.rows('INSERT INTO coverage VALUES($1,$2)', [a.id, u]);
      }
      for (const w of json.workers)
        await d.rows(
          `
          INSERT INTO
            workers
          VALUES
            ($1, $2, $3, $4, $5)
          ON CONFLICT (id) DO UPDATE
          SET
            name = excluded.name,
            team = excluded.team,
            property_id = excluded.property_id,
            on_shift = excluded.on_shift
        `,
          [w.id, w.name, w.team, w.propertyId, w.onShift],
        );
    });
  console.log('Property data imported.');
} finally {
  await close();
}
