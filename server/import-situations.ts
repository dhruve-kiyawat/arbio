import { connect, transaction, close, first } from './db';
import { readArbioPack } from './arbio-import';
import { demoMode } from './seed';
import { loadSituationDataset } from './situation-data';

const directory = process.argv[2];
if (!directory) throw Error('Pass the path to the Arbio data pack.');
if (!demoMode || process.env.DATABASE_URL) {
  throw Error('Situation fixtures can only be loaded into a local demo database.');
}
const pack = await readArbioPack(directory);

await connect();
try {
  const summary = await transaction(async (d) => {
    const existing = await first(d, 'SELECT 1 FROM properties LIMIT 1');
    if (existing) throw Error('Use RELAY_DATA_DIR to select a new, empty database directory.');
    return loadSituationDataset(d, pack);
  });
  console.log(JSON.stringify(summary, null, 2));
} finally {
  await close();
}
