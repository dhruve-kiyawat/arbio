import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const baseURL = process.env.RELAY_URL || 'http://127.0.0.1:3000';
const executablePath =
  process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const browser = await chromium.launch({ executablePath });
const click = (page, name) => page.getByRole('button', { name, exact: true }).click();

async function get(page, path) {
  const response = await page.request.get('/api' + path);
  assert.ok(response.ok(), await response.text());
  return response.json();
}

try {
  const page = await browser.newPage({ baseURL });
  await page.goto('/');
  const info = await get(page, '/info');
  assert.equal(info.demoProperties.length, 4);
  assert.ok(info.demoProperties.every((property) => property.id.startsWith('prp-')));
  const all = new Map();

  for (const property of info.demoProperties) {
    await page.getByRole('combobox', { name: 'Property', exact: true }).selectOption(property.id);
    await click(page, 'Sign in');
    await page.getByRole('heading', { name: 'Operations overview' }).waitFor();
    await click(page, 'Arbio situations');
    await page.getByRole('heading', { name: 'Situations', exact: true }).waitFor();
    const situations = await get(page, '/situations');
    assert.ok(situations.length);
    for (const situation of situations) {
      const detail = await get(page, '/situations/' + situation.id);
      assert.equal(detail.situation.property_id, property.id);
      assert.ok(detail.situation.analysis.length >= 3);
      assert.ok(detail.reservations.length && detail.incidents.length && detail.work.length);
      for (const record of detail.cases) {
        assert.ok(detail.incidents.some((incident) => incident.key === record.incident_key));
        assert.ok(
          detail.reservations.some((stay) => stay.reservation_id === record.reservation_id),
        );
        assert.equal(record.case_id !== null, record.phase === 'snapshot');
      }
      for (const item of detail.work) {
        assert.ok(detail.incidents.some((incident) => incident.key === item.incident_key));
        if (item.after_key) assert.ok(detail.work.some((step) => step.key === item.after_key));
      }
      assert.ok(detail.events.every((event) => event.tracks.length > 0));
      all.set(situation.id, detail);
    }

    if (property.name === 'Stadtbahnbogen') {
      await page.getByRole('heading', { name: 'S11 · Bites in the bed' }).waitFor();
      await page.getByText(/Mateusz Wójcik · Apartment/).waitFor();
      await page.getByRole('heading', { name: 'Possible events after the snapshot' }).waitFor();
      assert.equal(await page.locator('.situation-timeline li').count(), 5);
      await click(page, 'Bites in the bed');
      await page.getByRole('dialog', { name: 'Bites in the bed' }).waitFor();
      const live = await get(page, '/cases/arbio-situation-S11');
      assert.ok(live.messages.every((entry) => !entry.body.includes('148 EUR')));
      await click(page, 'Close');
      assert.equal((await page.request.get('/api/situations/S06')).status(), 404);
    }

    await page.getByRole('button', { name: /profile$/ }).click();
    await click(page, 'Switch demo user');
  }

  assert.equal(all.size, 14);
  assert.equal(
    [...all.values()].reduce((sum, item) => sum + item.events.length, 0),
    73,
  );
  assert.equal(all.get('S02').cases.filter((item) => item.case_id).length, 0);
  assert.equal(all.get('S04').incidents.find((x) => x.key === 'heat').apartments.length, 2);
  assert.equal(
    all.get('S05').work.find((x) => x.key === 'existing-repair').task_id,
    'arbio-job-31143390',
  );
  assert.equal(all.get('S06').cases.filter((item) => item.case_id).length, 3);
  assert.equal(all.get('S08').cases.filter((item) => item.case_id).length, 0);
  assert.equal(all.get('S08').incidents[0].scope, 'unit');
  assert.ok(all.get('S10').sources.some((item) => item.kind === 'email'));
  assert.equal(all.get('S11').work.find((x) => x.key === 'reimburse').details.hotelAmount, 148);
  assert.equal(all.get('S11').events[2].reservation_id, 'rsv-640448e63676');
  assert.equal(all.get('S12').incidents[0].scope, 'reservation');
  assert.equal(all.get('S14').cases.filter((item) => item.case_id).length, 2);

  const guest = await browser.newPage({ baseURL });
  assert.equal((await guest.request.get('/api/situations/S11')).status(), 401);
  assert.equal((await guest.request.get('/api/guest/context?unit=204')).status(), 404);
  assert.equal((await get(guest, '/guest/context?unit=unt-cab3955b7c25')).case, null);
  console.log('Verified all 14 situation models and 73 possible events in the browser.');
} finally {
  await browser.close();
}
