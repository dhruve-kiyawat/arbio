import { chromium, devices } from 'playwright-core';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';

const baseURL = process.env.RELAY_URL || 'http://127.0.0.1:3001';
const executablePath =
  process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const browser = await chromium.launch({ executablePath, headless: true });
const output = process.env.CAPTURE_DIR;
if (output) await mkdir(output, { recursive: true });
const screenshot = async (page, name) => {
  if (output) await page.screenshot({ path: output + '/' + name + '.png', animations: 'disabled' });
};
const makeContext = (options = {}) => browser.newContext({ baseURL, ...options });
const deskContext = await makeContext({ viewport: { width: 1440, height: 1000 } });
const desk = await deskContext.newPage();
const phoneA = await (await makeContext(devices['iPhone 13'])).newPage();
const phoneB = await (await makeContext(devices['iPhone 13'])).newPage();
const phoneFix = await (await makeContext(devices['iPhone 13'])).newPage();
const field = await (await makeContext({ viewport: { width: 900, height: 880 } })).newPage();
const reportedErrors = [];
for (const page of [desk, phoneA, phoneB, phoneFix, field])
  page.on('pageerror', (e) => reportedErrors.push(e.message));
const click = (page, name) => page.getByRole('button', { name, exact: true }).click();
async function post(context, path, data) {
  const res = await context.request.post('/api' + path, { data });
  const payload = await res.json();
  assert.ok(res.ok(), JSON.stringify(payload));
  return payload;
}
async function get(context, path) {
  const res = await context.request.get('/api' + path);
  assert.ok(res.ok(), await res.text());
  return res.json();
}
async function verify(page, unit) {
  const context = page.context();
  if (process.env.RELAY_UI_AUDIT) {
    await page.getByRole('button', { name: /Verify my stay/ }).click();
    await page.getByLabel('Private stay PIN').fill('0000');
    await click(page, 'Request code');
    await page.getByText('That stay PIN did not match.', { exact: true }).waitFor();
    await page.getByLabel('Private stay PIN').fill('2468');
    await click(page, 'Request code');
    await click(page, 'Start again');
    await click(page, 'Request code');
    await page.getByLabel('SMS verification code').waitFor();
    const code = await page
      .locator('.rg-demo-note')
      .filter({ hasText: 'Local demo code' })
      .locator('b')
      .innerText();
    await page.getByLabel('SMS verification code').fill(code === '111111' ? '222222' : '111111');
    await click(page, 'Verify code');
    await page.getByText('That code did not match.', { exact: true }).waitFor();
    await page.getByLabel('SMS verification code').fill(code);
    await click(page, 'Verify code');
    await page.getByText('Stay verified', { exact: true }).waitFor();
    return;
  }
  const challenge = await post(context, '/guest/verify/start', { unit, pin: '2468' });
  const denied = await context.request.post('/api/guest/verify/check', {
    data: {
      unit,
      requestId: challenge.requestId,
      code: challenge.demoCode === '111111' ? '222222' : '111111',
    },
  });
  assert.equal(denied.status(), 401);
  await post(context, '/guest/verify/check', {
    unit,
    requestId: challenge.requestId,
    code: challenge.demoCode,
  });
  await page.getByText('Stay verified', { exact: true }).waitFor();
}
async function report(page, text) {
  await page.locator('#rg-message').fill(text);
  await click(page, 'Send');
}
async function watchLive(context) {
  await context.addInitScript(() => {
    window.liveStream = { connected: false, changes: 0 };
    window.EventSource = class extends window.EventSource {
      constructor(...args) {
        super(...args);
        this.addEventListener('open', () => (window.liveStream.connected = true));
        this.addEventListener('error', () => (window.liveStream.connected = false));
        this.addEventListener('change', () => window.liveStream.changes++);
      }
    };
  });
}
try {
  await desk.goto('/');
  await click(desk, 'Sign in');
  await desk.getByRole('heading', { name: 'Operations overview' }).waitFor();
  await screenshot(desk, 'overview');
  if (process.env.RELAY_UI_AUDIT) {
    const alex = await (await makeContext()).newPage();
    await alex.goto('/');
    await alex.getByLabel('Demo staff member').selectOption('alex');
    await click(alex, 'Sign in');
    await alex.getByRole('heading', { name: 'My work' }).waitFor();
    assert.equal(new URL(alex.url()).pathname, '/field');
    const alexField = await get(alex.context(), '/field');
    assert.equal(alexField.actor.worker_id, 'alex');
    assert.ok(alexField.tasks.some((task) => task.units.includes('204')));
    assert.ok(alexField.tasks.every((task) => task.team === 'Maintenance'));
    assert.equal((await alex.context().request.get('/api/desk')).status(), 403);

    const wrongTeam = (await get(deskContext, '/desk')).tasks.find(
      (task) => task.team === 'Housekeeping',
    );
    assert.ok(wrongTeam);
    const denied = await alex.context().request.post('/api/tasks/' + wrongTeam.id + '/transition', {
      data: { status: 'accepted', version: wrongTeam.version },
    });
    assert.equal(denied.status(), 403);
    await alex.goto('/cases');
    await alex.getByRole('heading', { name: 'My work' }).waitFor();
    assert.equal(new URL(alex.url()).pathname, '/field');
    await alex.getByRole('button', { name: 'Alex Weber profile' }).click();
    assert.equal(await alex.getByRole('link', { name: 'Operations workspace' }).count(), 0);
    await click(alex, 'Switch demo user');
    await alex.getByLabel('Demo staff member').selectOption('mara');
    await click(alex, 'Sign in');
    await alex.getByRole('heading', { name: 'Operations overview' }).waitFor();
    assert.equal(new URL(alex.url()).pathname, '/');
    await alex.context().close();

    await desk.getByRole('button', { name: 'Recent activity' }).click();
    await desk.getByRole('dialog', { name: 'Recent activity' }).waitFor();
    await desk.keyboard.press('Escape');
    await click(desk, 'Guest QR');
    const qr = desk.getByRole('dialog', { name: 'Guest QR code' });
    await qr.getByLabel('Apartment').selectOption('204');
    assert.equal(
      await qr.getByRole('img', { name: 'QR code for apartment 204' }).getAttribute('alt'),
      'QR code for apartment 204',
    );
    await qr.getByRole('img', { name: 'QR code for apartment 204' }).evaluate(async (image) => {
      await image.decode();
      if (!image.naturalWidth) throw Error('QR image is empty');
    });
    const download = desk.waitForEvent('download');
    await qr.getByRole('link', { name: 'Download PNG' }).click();
    assert.equal((await download).suggestedFilename(), 'relay-204.png');
    const newTab = desk.context().waitForEvent('page');
    await qr.getByRole('link', { name: 'Open guest page' }).click();
    const guestTab = await newTab;
    await guestTab.getByRole('heading', { name: 'How can we help?' }).waitFor();
    await guestTab.close();
    await click(desk, 'Close');
    await desk.getByRole('button', { name: /Apartment 202,/ }).click();
    await click(desk, 'Apartment 202');
    assert.equal(await qr.getByLabel('Apartment').inputValue(), '202');
    await click(desk, 'Close');
    await click(desk, 'All cases');
    await click(desk, 'Open');
    assert.equal(await desk.locator('tbody tr').count(), 3);
    await click(desk, 'Resolved');
    assert.equal(await desk.locator('tbody tr').count(), 1);
    await click(desk, 'Needs attention');
    await desk.getByText('No cases match these filters.').waitFor();
    await click(desk, 'All cases');
    await desk.getByLabel('Search cases').fill('Wi-Fi');
    assert.equal(await desk.locator('tbody tr').count(), 1);
    await desk.getByLabel('Search cases').clear();
    await click(desk, 'Overview');
    await desk.getByRole('button', { name: 'Open playbooks' }).click();
    await desk.getByRole('heading', { name: 'Published versions' }).waitFor();
    await click(desk, 'Overview');
    await desk.getByRole('button', { name: 'Mara Fischer profile' }).click();
    await desk.getByRole('link', { name: 'Open field workspace' }).waitFor();
    await click(desk, 'Switch demo user');
    await click(desk, 'Sign in');
    await desk.getByRole('heading', { name: 'Operations overview' }).waitFor();
  }
  const before = await get(deskContext, '/desk');
  const task = before.tasks.find((t) => t.units.includes('204'));
  assert.ok(task);
  await click(desk, 'Teach a rule');
  await click(desk, 'Use demo instruction');
  await click(desk, 'Extract draft');
  await click(desk, 'Try on past cases');
  await desk.getByText('Separate gateways', { exact: true }).waitFor();
  await screenshot(desk, 'rule');
  if (process.env.RELAY_UI_AUDIT) {
    await desk.getByLabel('Within minutes').fill('6');
    assert.equal(await desk.getByRole('button', { name: 'Publish rule' }).isDisabled(), true);
    await click(desk, 'Try on past cases');
    assert.equal(await desk.locator('.replay .matches').count(), 0);
    await desk.getByLabel('Within minutes').fill('15');
    await click(desk, 'Try on past cases');
    await desk.locator('.replay .matches').waitFor();
  }
  await click(desk, 'Publish rule');
  await desk.getByText('Published rule v2 for Local team', { exact: true }).waitFor();

  await phoneFix.goto('/guest/201');
  await phoneFix.locator('#rg-message').waitFor();
  await report(phoneFix, 'Which Wi-Fi network should I use?');
  await phoneFix
    .getByText('Verify your stay to see the approved Wi-Fi network for this apartment.', {
      exact: true,
    })
    .waitFor();
  await verify(phoneFix, '201');
  await phoneFix
    .getByText('Connect to Lindenhof Courtyard on your device. Does that get you online?', {
      exact: true,
    })
    .waitFor();
  await screenshot(phoneFix, 'self-service');
  await click(phoneFix, 'Working again');
  await phoneFix
    .getByText('Glad it’s working. Your case is closed. You can reopen it here.', { exact: true })
    .waitFor();
  assert.equal((await get(deskContext, '/desk')).tasks.length, before.tasks.length);

  await phoneA.goto('/guest/204');
  await phoneA.locator('#rg-message').waitFor();
  assert.equal((await get(phoneA.context(), '/guest/context?unit=204')).case, null);
  await verify(phoneA, '204');
  await phoneB.goto('/guest/206');
  await phoneB.locator('#rg-message').waitFor();
  await report(phoneB, 'Our Wi-Fi just went out too.');
  await desk.getByText('Possible shared outage', { exact: true }).waitFor();
  await screenshot(desk, 'signal');
  await verify(phoneB, '206');
  if (process.env.RELAY_UI_AUDIT) {
    const sms = phoneB.getByLabel('Text me important updates');
    await Promise.all([
      phoneB.waitForResponse((r) => r.url().endsWith('/api/guest/consent') && r.ok()),
      sms.check(),
    ]);
    assert.equal((await get(phoneB.context(), '/guest/context?unit=206')).case.consent, true);
    await Promise.all([
      phoneB.waitForResponse((r) => r.url().endsWith('/api/guest/consent') && r.ok()),
      sms.uncheck(),
    ]);
    const caseId = (await get(phoneB.context(), '/guest/context?unit=206')).case.id;
    await click(desk, 'Cases');
    await desk.getByRole('button', { name: /Wi-Fi outage/ }).click();
    await click(desk, 'Property context');
    await desk.getByText('Gateway A', { exact: true }).waitFor();
    await click(desk, 'Timeline');
    await click(desk, 'Conversation');
    await click(desk, 'Take over');
    await desk.getByRole('button', { name: 'Guest care in control' }).waitFor();
    await click(desk, 'Draft reply');
    await desk.getByLabel('Reply').fill('Internal repair detail from the audit.');
    await desk.getByLabel('Internal note').check();
    await click(desk, 'Save note');
    await desk.getByText('Internal repair detail from the audit.', { exact: true }).waitFor();
    assert.ok(
      !(await get(phoneB.context(), '/guest/context?unit=206')).case.updates.some((u) =>
        u.text.includes('Internal repair detail'),
      ),
    );
    await desk.getByLabel('Internal note').uncheck();
    await desk.getByLabel('Reply').fill('We are checking the connection.');
    await desk.route(
      '**/api/cases/*/reply',
      (route) => route.fulfill({ status: 409, json: { error: 'Temporary audit failure' } }),
      { times: 1 },
    );
    await click(desk, 'Send reply');
    await desk.getByRole('dialog').getByRole('alert').waitFor();
    assert.equal(await desk.getByLabel('Reply').inputValue(), 'We are checking the connection.');
    await click(desk, 'Send reply');
    await phoneB.getByText('We are checking the connection.', { exact: true }).waitFor();
    await click(desk, 'Close');
    await click(desk, 'Overview');
    await click(desk, 'Link to existing repair');
    await desk.getByText('Shared repair', { exact: true }).waitFor();
    await click(desk, 'Cases');
    await desk.getByRole('button', { name: /Wi-Fi outage/ }).click();
    await click(desk, 'Undo link');
    await phoneB
      .getByText('Our team is now tracking your apartment separately. Your report is still open.', {
        exact: true,
      })
      .waitFor();
    assert.equal((await get(phoneB.context(), '/guest/context?unit=206')).case.id, caseId);
    await click(desk, 'Close');
    await click(desk, 'Overview');
  }
  await click(desk, 'Link to existing repair');
  await desk.getByText('Shared repair', { exact: true }).waitFor();
  await screenshot(desk, 'linked');
  const linked = await get(deskContext, '/desk');
  assert.equal(linked.tasks.find((t) => t.id === task.id).team, 'Local team');
  assert.deepEqual(linked.tasks.find((t) => t.id === task.id).units, ['204', '206']);
  const dependent = linked.tasks.find((t) => t.requires.includes(task.id));
  assert.equal(dependent.status, 'waiting');

  await field.goto('/');
  await field.getByLabel('Demo staff member').selectOption('luca');
  await click(field, 'Sign in');
  await field.getByRole('heading', { name: 'My work' }).waitFor();
  const repair = field.locator('.task-row').filter({ hasText: task.id });
  await repair.getByRole('button', { name: 'Accept', exact: true }).click();
  await repair.getByRole('button', { name: 'Start', exact: true }).click();
  if (process.env.RELAY_UI_AUDIT) {
    await repair.getByRole('button', { name: 'Mark blocked' }).click();
    await repair.getByLabel('Block reason').fill('Waiting for a cabinet key.');
    await repair.getByRole('button', { name: 'Cancel', exact: true }).click();
    await repair.getByRole('button', { name: 'Mark blocked' }).click();
    assert.equal(await repair.getByLabel('Block reason').inputValue(), '');
    await repair.getByLabel('Block reason').fill('Waiting for a cabinet key.');
    await repair.getByRole('button', { name: 'Confirm block' }).click();
    await repair.getByText('Waiting for a cabinet key.', { exact: true }).waitFor();
    await repair.getByRole('button', { name: 'Resume' }).click();
  }
  await repair.getByRole('button', { name: 'Complete', exact: true }).click();
  await repair
    .getByLabel('Completion evidence')
    .fill('Gateway A responded after reconnecting the service cable.');
  await repair.getByRole('button', { name: 'Complete', exact: true }).click();
  const check = field.locator('.task-row').filter({ hasText: dependent.id });
  await check.getByRole('button', { name: 'Accept', exact: true }).click();
  await screenshot(field, 'field');
  await check.getByRole('button', { name: 'Start', exact: true }).click();
  await check.getByRole('button', { name: 'Complete', exact: true }).click();
  await check.getByLabel('Completion evidence').fill('Network is visible in both apartments.');
  await check.getByRole('button', { name: 'Complete', exact: true }).click();
  await phoneA
    .getByText('The team has finished its checks. Is everything working in your apartment?', {
      exact: true,
    })
    .waitFor();
  await phoneB
    .getByText('The team has finished its checks. Is everything working in your apartment?', {
      exact: true,
    })
    .waitFor();
  await click(phoneA, 'Working again');
  await click(phoneB, 'Still offline');
  await phoneA
    .getByText('Glad it’s working. Your case is closed. You can reopen it here.', { exact: true })
    .waitFor();
  await phoneB
    .getByText('Your case is with the team. We’ve included what you already tried.', {
      exact: true,
    })
    .waitFor();
  await screenshot(phoneB, 'guest-update');
  const end = await get(deskContext, '/desk');
  assert.equal(end.cases.find((c) => c.id === 'case-1042').status, 'resolved');
  assert.equal(end.cases.find((c) => c.unit_id === '206').status, 'investigating');
  assert.equal(end.tasks.filter((t) => t.incident_id === dependent.incident_id).length, 3);
  assert.equal((await get(phoneB.context(), '/guest/context?unit=204')).case, null);
  await screenshot(desk, 'recovery');
  await click(desk, 'Insights');
  await desk.getByText('Operational events · PostgreSQL', { exact: true }).waitFor();
  await screenshot(desk, 'insights');
  if (process.env.RELAY_UI_AUDIT) {
    await desk.getByRole('button', { name: /Connectivity/ }).click();
    assert.equal(await desk.getByLabel('Search cases').inputValue(), 'Connectivity');
    await click(desk, 'Field work');
    const towels = desk.locator('.task-row').filter({ hasText: 'Deliver fresh towels' });
    await towels.getByRole('button', { name: 'Reassign' }).click();
    await towels.getByLabel('Worker').selectOption('nina');
    await towels.getByRole('button', { name: 'Save assignment' }).click();
    await towels.locator('.task-top small').filter({ hasText: 'Nina Vogt' }).waitFor();

    const ninaContext = await makeContext();
    await watchLive(ninaContext);
    const nina = await ninaContext.newPage();
    await nina.goto('/');
    await nina.getByLabel('Demo staff member').selectOption('nina');
    await click(nina, 'Sign in');
    await nina.getByRole('heading', { name: 'My work' }).waitFor();
    assert.equal(new URL(nina.url()).pathname, '/field');
    const ninaField = await get(nina.context(), '/field');
    assert.equal(ninaField.actor.worker_id, 'nina');
    assert.ok(ninaField.tasks.every((task) => task.team === 'Housekeeping'));
    const delivery = nina.locator('.task-row').filter({ hasText: 'Deliver fresh towels' });
    await delivery.getByRole('button', { name: 'Start', exact: true }).click();
    await delivery.getByRole('button', { name: 'Complete', exact: true }).click();
    await delivery.getByLabel('Completion evidence').fill('Delivered two towels.');
    await delivery.getByRole('button', { name: 'Complete', exact: true }).click();
    await delivery.getByText('Repair evidence · Delivered two towels.').waitFor();
    const filters = desk.getByRole('group', { name: 'Filter tasks' });
    const department = filters.getByRole('combobox', { name: 'Department', exact: true });
    const employee = filters.getByRole('combobox', { name: 'Employee', exact: true });
    const status = filters.getByRole('combobox', { name: 'Status', exact: true });
    await department.selectOption('Housekeeping');
    await employee.selectOption('nina');
    await status.selectOption('complete');
    await towels.getByText('Complete', { exact: true }).waitFor();
    assert.equal(await desk.locator('.task-row').count(), 1);
    await status.selectOption('blocked');
    await desk.getByText('No tasks match these filters.', { exact: true }).waitFor();
    await department.selectOption('Local team');
    assert.equal(await employee.inputValue(), '');
    await click(desk, 'Clear filters');
    assert.equal(await department.inputValue(), '');
    assert.equal(await status.inputValue(), '');
    assert.ok((await desk.locator('.task-row').count()) > 1);
    await nina.getByRole('combobox', { name: 'Status', exact: true }).selectOption('complete');
    await delivery.getByText('Complete', { exact: true }).waitFor();
    await click(nina, 'Clear filters');

    const liveGuestContext = await makeContext(devices['iPhone 13']);
    await watchLive(liveGuestContext);
    const liveGuest = await liveGuestContext.newPage();
    await liveGuest.goto('/guest/201');
    await Promise.all(
      [nina, liveGuest].map((page) => page.waitForFunction(() => window.liveStream.connected)),
    );
    const liveTask = nina
      .locator('.task-row')
      .filter({ hasText: 'Deliver fresh towels' })
      .filter({ hasText: 'Apartment 201' });
    assert.equal(await liveTask.count(), 0);
    const staffChanges = await nina.evaluate(() => window.liveStream.changes);
    await report(liveGuest, 'I need two fresh towels.');
    await nina.waitForFunction((count) => window.liveStream.changes > count, staffChanges);
    await liveTask.waitFor({ timeout: 3000 });
    await liveGuest.getByText('Housekeeping has your towel request.', { exact: true }).waitFor();

    const guestChanges = await liveGuest.evaluate(() => window.liveStream.changes);
    await liveTask.getByRole('button', { name: 'Accept', exact: true }).click();
    await liveTask.getByRole('button', { name: 'Start', exact: true }).click();
    await liveTask.getByRole('button', { name: 'Complete', exact: true }).click();
    await liveTask.getByLabel('Completion evidence').fill('Towels delivered to apartment 201.');
    await liveTask.getByRole('button', { name: 'Complete', exact: true }).click();
    await liveGuest.waitForFunction((count) => window.liveStream.changes > count, guestChanges);
    await liveGuest
      .getByText('The team has finished its checks. Is everything working in your apartment?', {
        exact: true,
      })
      .waitFor({ timeout: 3000 });
    await liveGuestContext.close();
    await nina.context().close();

    const small = await (
      await makeContext({ viewport: { width: 320, height: 680 }, isMobile: true, hasTouch: true })
    ).newPage();
    await small.goto('/stay/DEMO-202');
    await small.getByRole('heading', { name: 'How can we help?' }).waitFor();
    await click(small, 'Access');
    assert.match(await small.locator('#rg-message').inputValue(), /getting into/);
    await click(small, 'Housekeeping');
    assert.match(await small.locator('#rg-message').inputValue(), /towels/);
    await click(small, 'Wi-Fi');
    assert.match(await small.locator('#rg-message').inputValue(), /Wi-Fi/);
    await click(small, 'Speak');
    await small.getByRole('alert').filter({ hasText: 'Voice is unavailable' }).waitFor();
    await click(small, 'Dismiss message');
    await click(small, 'Talk to a person');
    await small.getByText('A member of guest care will follow up here.', { exact: true }).waitFor();
    const fits = (page) =>
      page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
    assert.ok(await fits(small), 'Guest screen overflows a 320 px viewport');
    await screenshot(small, 'audit-guest-320');
    await desk.setViewportSize({ width: 320, height: 720 });
    await click(desk, 'Overview');
    assert.ok(await fits(desk), 'Operator screen overflows a 320 px viewport');
    assert.ok(
      (await desk.locator('.sidebar').boundingBox()).height <= 65,
      'Mobile navigation wraps',
    );
    await screenshot(desk, 'audit-desk-320');
    await click(desk, 'Teach a rule');
    assert.ok(await fits(desk), 'Rule editor overflows a 320 px viewport');
    await click(desk, 'Close');
    await small.goto('/guest/missing');
    await small.getByRole('heading', { name: 'We couldn’t open this stay' }).waitFor();
    await click(small, 'Try again');
  }
  assert.deepEqual(reportedErrors, []);
  console.log(
    process.env.RELAY_UI_AUDIT ? 'Extended UI audit passed.' : 'Browser walkthrough passed.',
  );
} finally {
  await browser.close();
}
