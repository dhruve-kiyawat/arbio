import { close, connect, transaction } from '../../server/db';
import { seed } from '../../server/seed';

if (!process.env.RELAY_DATA_DIR?.startsWith('.local/wifi-product-') || process.env.DATABASE_URL) {
  throw Error('Use an isolated .local/wifi-product-* demo database.');
}

await connect();
try {
  await transaction(async (db) => {
    await seed(db);
    await db.rows("UPDATE rules SET spec=spec || $1::jsonb WHERE id='rule-wifi-1'", [
      JSON.stringify({
        guestMessage:
          'A technician is already working on the shared Wi-Fi issue. We’ll update you here.',
      }),
    ]);
  });
} finally {
  await close();
}
