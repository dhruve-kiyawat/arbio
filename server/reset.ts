import { connect, transaction, close, first } from './db';
import { demoMode, seed } from './seed';
import { readArbioPack } from './arbio-import';
import { loadSituationDataset } from './situation-data';

if (!demoMode || process.env.DATABASE_URL) {
  throw Error(
    'Demo reset is available only for the local embedded database. Stop the server before resetting.',
  );
}

await connect();
try {
  const summary = await transaction(async (d) => {
    const situationMode = await first(d, 'SELECT id FROM situation_models LIMIT 1');
    const pack = situationMode ? await readArbioPack(process.argv[2] || '.local/arbio-pack') : null;
    await d.rows(
      'TRUNCATE properties,teams,reservations,sessions,incidents,outbox,commands CASCADE',
    );
    if (pack) return loadSituationDataset(d, pack);
    await seed(d);
    return null;
  });
  if (summary) console.log('Situation demo reset.', summary);
  else console.log('Demo reset. Apartment 204 has an open report.');
} finally {
  await close();
}
