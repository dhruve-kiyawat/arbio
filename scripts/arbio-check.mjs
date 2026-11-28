import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const baseURL = process.env.RELAY_URL || 'http://127.0.0.1:3000';
const executablePath =
  process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const browser = await chromium.launch({ executablePath });
const read = async (page, path) => {
  const result = await page.request.get('/api' + path);
  assert.ok(result.ok(), await result.text());
  return result.json();
};
const click = (page, name) => page.getByRole('button', { name, exact: true }).click();

try {
  const desk = await browser.newPage({ baseURL });
  await desk.goto('/');
  const info = await read(desk, '/info');
  const imported = info.demoProperties.filter((property) => property.id.startsWith('prp-'));
  assert.equal(imported.length, 4);

  const counts = { units: 0, cases: 0, jobs: 0 };
  for (const property of imported) {
    await desk.getByRole('combobox', { name: 'Property', exact: true }).selectOption(property.id);
    await click(desk, 'Sign in');
    await desk.getByRole('heading', { name: 'Operations overview' }).waitFor();

    const data = await read(desk, '/desk');
    assert.equal(data.property.id, property.id);
    assert.ok(
      data.units.every((unit) => unit.id.startsWith('unt-') && unit.building_id.startsWith('bld-')),
    );
    assert.ok(data.cases.every((entry) => data.units.some((unit) => unit.id === entry.unit_id)));
    counts.units += data.units.length;
    counts.cases += data.cases.filter((entry) => entry.id.startsWith('arbio-situation-')).length;
    counts.jobs += data.tasks.filter((entry) => entry.id.startsWith('arbio-job-')).length;

    if (property.name === 'Kanalblick') {
      const wifi = await read(desk, '/cases/arbio-situation-S09');
      assert.equal(wifi.case.category, 'wifi');
      assert.equal(wifi.facts.apartment, '1.2');
      assert.equal(wifi.facts.reservation_id, 'rsv-c3c3c18f9dec');
      assert.ok(wifi.knowledge.some((entry) => entry.title.includes('internet')));
      assert.ok(wifi.messages.some((entry) => entry.author === 'guest'));
      assert.ok(wifi.messages.every((entry) => entry.visibility !== 'guest'));
      assert.equal((await desk.request.get('/api/cases/arbio-situation-S01')).status(), 404);

      await desk.getByRole('button', { name: /Internet down before an important call/ }).click();
      await click(desk, 'Property context');
      await desk.getByText('Kanalblick 1.2 internet', { exact: true }).waitFor();
      await click(desk, 'Close');

      const guest = await browser.newPage({ baseURL });
      await guest.goto('/guest/' + wifi.case.unit_id);
      await guest.getByRole('heading', { name: 'How can we help?' }).waitFor();
      const context = await read(guest, '/guest/context?unit=' + wifi.case.unit_id);
      assert.equal(context.unitLabel, '1.2');
      assert.equal(context.case, null);
      const qr = await guest.request.get('/api/qr/' + wifi.case.unit_id);
      assert.match(qr.headers()['content-type'], /image\/png/);
      await guest.context().close();
    }

    await desk.getByRole('button', { name: /profile$/ }).click();
    await click(desk, 'Switch demo user');
  }

  assert.deepEqual(counts, { units: 10, cases: 14, jobs: 99 });
  console.log('Arbio import browser check passed across four properties.');
} finally {
  await browser.close();
}
