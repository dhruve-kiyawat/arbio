import { chromium, devices } from 'playwright-core';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';

const baseURL = process.env.RELAY_URL || 'http://127.0.0.1:3001';
const executablePath = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const browser = await chromium.launch({ executablePath, headless:true });
const output = process.env.CAPTURE_DIR;
if (output) await mkdir(output,{recursive:true});
const screenshot = async (page, name) => {
  if (output) await page.screenshot({path:output+'/'+name+'.png',animations:'disabled'});
};
const makeContext = (options={}) => browser.newContext({baseURL,...options});
const deskContext = await makeContext({ viewport:{width:1440,height:1000} });
const desk = await deskContext.newPage();
const phoneA = await (await makeContext(devices['iPhone 13'])).newPage();
const phoneB = await (await makeContext(devices['iPhone 13'])).newPage();
const phoneFix = await (await makeContext(devices['iPhone 13'])).newPage();
const field = await (await makeContext({viewport:{width:900,height:880}})).newPage();
const reportedErrors = [];
for (const page of [desk, phoneA, phoneB, phoneFix, field]) page.on('pageerror',e=>reportedErrors.push(e.message));
const click = (page, name) => page.getByRole('button',{name,exact:true}).click();
async function post(context, path, data) {
  const res = await context.request.post('/api'+path,{data});
  const payload = await res.json();
  assert.ok(res.ok(), JSON.stringify(payload));
  return payload;
}
async function get(context, path) {
  const res = await context.request.get('/api'+path);
  assert.ok(res.ok(), await res.text());
  return res.json();
}
async function verify(page, unit) {
  const context = page.context();
  const challenge = await post(context, '/guest/verify/start', {unit,pin:'2468'});
  const denied = await context.request.post('/api/guest/verify/check',{data:{unit,requestId:challenge.requestId,code:challenge.demoCode==='111111'?'222222':'111111'}});
  assert.equal(denied.status(),401);
  await post(context,'/guest/verify/check',{unit,requestId:challenge.requestId,code:challenge.demoCode});
  await page.getByText('Stay verified',{exact:true}).waitFor();
}
async function report(page, text) {
  await page.locator('#rg-message').fill(text);
  await click(page,'Send');
}
try {
  await desk.goto('/');
  await click(desk,'Sign in');
  await desk.getByRole('heading',{name:'Operations overview'}).waitFor();
  await screenshot(desk,'overview');
  const before = await get(deskContext,'/desk');
  const task = before.tasks.find(t=>t.units.includes('204'));
  assert.ok(task);
  await click(desk,'Teach a rule');
  await click(desk,'Use demo instruction');
  await click(desk,'Extract draft');
  await click(desk,'Try on past cases');
  await desk.getByText('Separate gateways',{exact:true}).waitFor();
  await screenshot(desk,'rule');
  await click(desk,'Publish rule');
  await desk.getByText('Published rule v2 for Local team',{exact:true}).waitFor();

  await phoneFix.goto('/guest/201');
  await phoneFix.locator('#rg-message').waitFor();
  await report(phoneFix,'Which Wi-Fi network should I use?');
  await phoneFix.getByText('Verify your stay to see the approved Wi-Fi network for this apartment.',{exact:true}).waitFor();
  await verify(phoneFix,'201');
  await phoneFix.getByText('Connect to Lindenhof Courtyard on your device. Does that get you online?',{exact:true}).waitFor();
  await screenshot(phoneFix,'self-service');
  await click(phoneFix,'Working again');
  await phoneFix.getByText('Glad it’s working. Your case is closed. You can reopen it here.',{exact:true}).waitFor();
  assert.equal((await get(deskContext,'/desk')).tasks.length,before.tasks.length);

  await phoneA.goto('/guest/204');
  await phoneA.locator('#rg-message').waitFor();
  assert.equal((await get(phoneA.context(),'/guest/context?unit=204')).case,null);
  await verify(phoneA,'204');
  await phoneB.goto('/guest/206');
  await phoneB.locator('#rg-message').waitFor();
  await report(phoneB,'Our Wi-Fi just went out too.');
  await desk.getByText('Possible shared outage',{exact:true}).waitFor();
  await screenshot(desk,'signal');
  await verify(phoneB,'206');
  await click(desk,'Link to existing repair');
  await desk.getByText('Shared repair',{exact:true}).waitFor();
  await screenshot(desk,'linked');
  const linked=await get(deskContext,'/desk');
  assert.equal(linked.tasks.find(t=>t.id===task.id).team,'Local team');
  assert.deepEqual(linked.tasks.find(t=>t.id===task.id).units,['204','206']);
  const dependent=linked.tasks.find(t=>t.requires.includes(task.id));
  assert.equal(dependent.status,'waiting');

  await field.goto('/field');
  await click(field,'Sign in');
  await field.getByRole('heading',{name:'My work'}).waitFor();
  const repair=field.locator('.task-row').filter({hasText:task.id});
  await repair.getByRole('button',{name:'Accept',exact:true}).click();
  await repair.getByRole('button',{name:'Start',exact:true}).click();
  await repair.getByRole('button',{name:'Complete',exact:true}).click();
  await repair.getByLabel('Completion evidence').fill('Gateway A responded after reconnecting the service cable.');
  await repair.getByRole('button',{name:'Complete',exact:true}).click();
  const check=field.locator('.task-row').filter({hasText:dependent.id});
  await check.getByRole('button',{name:'Accept',exact:true}).click();
  await screenshot(field,'field');
  await check.getByRole('button',{name:'Start',exact:true}).click();
  await check.getByRole('button',{name:'Complete',exact:true}).click();
  await check.getByLabel('Completion evidence').fill('Network is visible in both apartments.');
  await check.getByRole('button',{name:'Complete',exact:true}).click();
  await phoneA.getByText('The team has finished its checks. Is everything working in your apartment?',{exact:true}).waitFor();
  await phoneB.getByText('The team has finished its checks. Is everything working in your apartment?',{exact:true}).waitFor();
  await click(phoneA,'Working again');
  await click(phoneB,'Still offline');
  await phoneA.getByText('Glad it’s working. Your case is closed. You can reopen it here.',{exact:true}).waitFor();
  await phoneB.getByText('Your case is with the team. We’ve included what you already tried.',{exact:true}).waitFor();
  await screenshot(phoneB,'guest-update');
  const end=await get(deskContext,'/desk');
  assert.equal(end.cases.find(c=>c.id==='case-1042').status,'resolved');
  assert.equal(end.cases.find(c=>c.unit_id==='206').status,'investigating');
  assert.equal(end.tasks.filter(t=>t.incident_id===dependent.incident_id).length,3);
  assert.equal((await get(phoneB.context(),'/guest/context?unit=204')).case,null);
  await screenshot(desk,'recovery');
  await click(desk,'Insights');
  await desk.getByText('Operational events · PostgreSQL',{exact:true}).waitFor();
  await screenshot(desk,'insights');
  assert.deepEqual(reportedErrors,[]);
  console.log('Browser walkthrough passed: rule replay, separate guest sessions, shared repair, team handoff, dependent task, recovery and insights.');
} finally {
  await browser.close();
}
