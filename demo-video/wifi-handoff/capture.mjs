import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';

const baseURL = process.env.RELAY_URL || 'http://127.0.0.1:3039';
const browser = await chromium.launch({
  executablePath:
    process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
});
const assets = new URL('./assets/', import.meta.url);
const photo = (locator, name) =>
  locator.screenshot({ path: new URL(name + '.png', assets).pathname, animations: 'disabled' });
const button = (page, name) => page.getByRole('button', { name, exact: true });
const german = 'Das WLAN ist ausgefallen. Mein Handy zeigt „Kein Internet“.';

async function report(page, text) {
  await page.locator('#rg-message').fill(text);
  const response = page.waitForResponse(
    (reply) => reply.ok() && reply.url().endsWith('/api/guest/message'),
  );
  await button(page, 'Send').click();
  await response;
}

async function openGuest(unit) {
  const context = await browser.newContext({
    baseURL,
    viewport: { width: 410, height: 820 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  });
  const page = await context.newPage();
  await page.goto('/guest/' + unit);
  await page.getByRole('heading', { name: 'How can we help?' }).waitFor();
  return page;
}

try {
  const operator = await browser.newPage({ baseURL, viewport: { width: 1390, height: 940 } });
  await operator.goto('/');
  await button(operator, 'Sign in').click();
  await operator.getByRole('heading', { name: 'Operations overview', exact: true }).waitFor();
  assert.equal((await (await operator.request.get('/api/desk')).json()).property.id, 'mitte');
  const qr = await operator.request.get('/api/qr/201');
  assert.ok(qr.ok());
  await writeFile(new URL('apartment-201-qr.png', assets), await qr.body());

  const first = await openGuest('201');
  await photo(first.locator('.rg-app'), 'guest-landing');
  await report(first, german);
  const staffReport = operator
    .locator('tbody tr')
    .filter({ has: operator.getByRole('cell', { name: '201', exact: true }) })
    .getByRole('button', { name: /^Wi-Fi outage/ });
  await button(operator, 'Cases').click();
  await staffReport.click();
  await operator.locator('.bubble.guest').getByText(german, { exact: true }).waitFor();
  await photo(operator.getByRole('dialog', { name: 'Wi-Fi outage' }), 'operator-case');
  await first.getByText(german, { exact: true }).waitFor();
  await photo(first.locator('.rg-chat'), 'guest-report');

  await button(operator, 'Close').click();
  await button(operator, 'Field work').click();
  const repair = operator.locator('.task-row').filter({ hasText: 'Apartment 201' });
  await repair.getByRole('button', { name: 'Reassign', exact: true }).click();
  await repair.getByRole('combobox', { name: 'Team', exact: true }).selectOption('Maintenance');
  await photo(repair, 'route-to-maintenance');
  await repair.getByRole('button', { name: 'Save assignment', exact: true }).click();
  await repair.getByText('Ready', { exact: true }).waitFor();

  const field = await browser.newPage({ baseURL, viewport: { width: 845, height: 850 } });
  await field.goto('/field');
  await field.getByLabel('Demo staff member').selectOption('alex');
  await button(field, 'Sign in').click();
  const job = field.locator('.task-row').filter({ hasText: 'Apartment 201' });
  await job.getByRole('button', { name: 'Accept', exact: true }).click();
  await job.getByText('Accepted', { exact: true }).waitFor();
  await photo(job, 'technician-accepted');
  await job.getByRole('button', { name: 'Start', exact: true }).click();
  await job.getByText('In progress', { exact: true }).waitFor();
  await photo(job, 'technician-started');

  const second = await openGuest('202');
  await report(second, 'The Wi-Fi in my apartment is down too.');
  await second.getByText(/checking your report alongside another issue/).waitFor();
  await photo(second.locator('.rg-chat'), 'guest-shared');
  await button(operator, 'Overview').click();
  await operator.getByText('Possible shared outage', { exact: true }).waitFor();
  await photo(operator.locator('.building-card'), 'building');
  await photo(operator.locator('.signals'), 'shared-match');
  await button(operator, 'Link to existing repair').click();
  await operator.getByText('Shared repair', { exact: true }).waitFor();
  await photo(operator.locator('.signals'), 'shared-repair');
  console.log('Captured both guests, the operator, and the technician from Relay.');
} finally {
  await browser.close();
}
