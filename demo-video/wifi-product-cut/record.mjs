import assert from 'node:assert/strict';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { chromium } from 'playwright-core';

const project = dirname(fileURLToPath(import.meta.url));
const assets = resolve(project, 'assets');
const baseURL = process.env.RELAY_URL || 'http://127.0.0.1:3040';
const scratch = resolve('.local', 'wifi-product-capture');
const chrome =
  process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const browser = await chromium.launch({
  executablePath: chrome,
  args: [
    '--disable-renderer-backgrounding',
    '--disable-background-timer-throttling',
    '--disable-backgrounding-occluded-windows',
  ],
});
const run = promisify(execFile);
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
const button = (page, name) => page.getByRole('button', { name, exact: true });
const german = 'Das WLAN ist ausgefallen. Mein Handy zeigt „Kein Internet“.';
const translation = 'The Wi-Fi is down. My phone says “No internet.”';
const recoveredMessage = 'A technician is already working on the shared Wi-Fi issue.';
const marks = {};
const position = new Map();
const videos = [];
let origin;

async function newScreen(name, width, height, scale = 2) {
  const context = await browser.newContext({
    baseURL,
    viewport: { width, height },
    deviceScaleFactor: scale,
    locale: 'en-GB',
  });
  await context.route('https://fonts.googleapis.com/**', (route) => route.abort());
  await context.addInitScript(() => {
    document.addEventListener('DOMContentLoaded', () => {
      const style = document.createElement('style');
      style.textContent = `
        .record-pointer{position:fixed;top:0;left:0;pointer-events:none;z-index:2147483647;width:28px;height:34px;will-change:transform}
        .record-pointer svg{width:100%;height:100%;filter:drop-shadow(0 2px 2px #211c3e50)}
        .record-pointer.is-down svg{transform:scale(.8)}
        .record-fixture{font:inherit;font-size:12px;border:1px solid #d6d1e9;border-radius:9px;padding:7px 9px;color:#493484;background:#f4efff}
      `;
      document.head.append(style);
      const pointer = document.createElement('div');
      pointer.className = 'record-pointer';
      pointer.style.transform = 'translate(-80px,-80px)';
      pointer.innerHTML =
        '<svg viewBox="0 0 28 34" aria-hidden="true"><path d="M3 2.5 24 21l-10 .4-4 9.5z" fill="#242038" stroke="#fff" stroke-width="2.4" stroke-linejoin="round"/></svg>';
      document.body.append(pointer);
      document.addEventListener(
        'pointermove',
        (event) => {
          pointer.style.transform = 'translate(' + event.clientX + 'px,' + event.clientY + 'px)';
        },
        true,
      );
      document.addEventListener('pointerdown', () => pointer.classList.add('is-down'), true);
      document.addEventListener('pointerup', () => pointer.classList.remove('is-down'), true);
    });
  });
  const page = await context.newPage();
  return { page, name, width, height, scale, frames: [] };
}

async function record(screen) {
  const dir = resolve(scratch, screen.name);
  await mkdir(dir, { recursive: true });
  screen.recording = true;
  screen.loop = (async () => {
    while (screen.recording) {
      const time = Date.now();
      const file = resolve(dir, 'frame-' + screen.frames.length + '.png');
      await screen.page.screenshot({ path: file, scale: 'device', timeout: 5000 });
      screen.frames.push({ file, time });
      await pause(Math.max(12, 76 - (Date.now() - time)));
    }
  })();
  videos.push(screen);
}

async function mark(name, screen, locator) {
  const time = (Date.now() - origin) / 1000;
  if (!locator) {
    marks[name] = { time };
    return;
  }
  const target = await locator.boundingBox();
  assert.ok(target, 'Missing recorded target ' + name);
  marks[name] = { time, screen: screen.name, target };
}

async function move(screen, locator) {
  await locator.scrollIntoViewIfNeeded();
  const box = await locator.boundingBox();
  assert.ok(box);
  const end = { x: box.x + box.width * 0.64, y: box.y + box.height * 0.57 };
  const from = position.get(screen) || { x: end.x - 30, y: end.y + 36 };
  for (let i = 1; i <= 12; i++) {
    const t = (1 - Math.cos((Math.PI * i) / 12)) / 2;
    await screen.page.mouse.move(from.x + (end.x - from.x) * t, from.y + (end.y - from.y) * t);
    await pause(14);
  }
  position.set(screen, end);
  return end;
}

async function click(screen, locator, name) {
  const end = await move(screen, locator);
  if (name) await mark(name, screen, locator);
  await screen.page.mouse.move(end.x, end.y);
  await screen.page.mouse.down();
  await pause(90);
  await screen.page.mouse.up();
}

async function guest(name, unit) {
  const screen = await newScreen(name, 440, 850);
  await screen.page.goto('/guest/' + unit);
  await screen.page.getByRole('heading', { name: 'How can we help?' }).waitFor();
  return screen;
}

async function saveTake(screen, duration) {
  screen.recording = false;
  await screen.loop;
  const ordered = screen.frames
    .map((frame) => ({ ...frame, time: (frame.time - origin) / 1000 }))
    .sort((a, b) => a.time - b.time);
  assert.ok(ordered.length > 12, screen.name + ' did not record enough frames');
  const first = ordered.findLast((frame) => frame.time <= 0) || ordered[0];
  const frames = [{ ...first, time: 0 }];
  for (const frame of ordered) {
    if (frame.time > 0.04 && frame.time < duration && frame.time > frames.at(-1).time + 0.015) {
      frames.push(frame);
    }
  }
  const playlist = resolve(scratch, screen.name, 'frames.txt');
  const lines = ['ffconcat version 1.0'];
  for (const [index, frame] of frames.entries()) {
    const until = frames[index + 1]?.time || duration;
    lines.push(
      "file '" + frame.file + "'",
      'option framerate 60',
      'duration ' + (until - frame.time).toFixed(5),
    );
  }
  lines.push("file '" + frames.at(-1).file + "'", 'option framerate 60');
  await writeFile(playlist, lines.join('\n') + '\n');
  const interim = resolve(assets, screen.name + '.partial.mp4');
  await run('ffmpeg', [
    '-hide_banner',
    '-loglevel',
    'error',
    '-y',
    '-safe',
    '0',
    '-f',
    'concat',
    '-i',
    playlist,
    '-vf',
    'fps=30',
    '-t',
    String(duration),
    '-c:v',
    'libx264',
    '-threads',
    '4',
    '-preset',
    'fast',
    '-crf',
    '14',
    '-pix_fmt',
    'yuv420p',
    '-movflags',
    '+faststart',
    interim,
  ]);
  await rename(interim, resolve(assets, screen.name + '.mp4'));
  console.log(screen.name + ': ' + frames.length + ' captured changes');
}

async function addAttachmentFixture(page) {
  const form = page.locator('.rg-compose');
  await form.evaluate((node) => {
    const picker = document.createElement('input');
    picker.type = 'file';
    picker.accept = 'image/png';
    picker.id = 'recording-settings-file';
    picker.hidden = true;
    const attach = document.createElement('button');
    attach.type = 'button';
    attach.className = 'record-fixture';
    attach.textContent = 'Attach screenshot';
    attach.setAttribute('aria-label', 'Attach screenshot');
    attach.onclick = () => picker.click();
    const badge = document.createElement('span');
    badge.style.cssText = 'display:block;color:#5b4a83;font:600 11px system-ui;margin:5px 0';
    badge.textContent = 'Attachment prototype';
    const preview = document.createElement('div');
    preview.style.cssText =
      'display:none;align-items:center;gap:9px;color:#332853;background:#f0ebfb;border-radius:8px;padding:7px;margin-bottom:6px;font:600 12px system-ui';
    picker.onchange = () => {
      const image = document.createElement('img');
      image.src = URL.createObjectURL(picker.files[0]);
      image.alt = 'Wi-Fi settings screenshot';
      image.style.cssText =
        'display:block;width:74px;height:auto;border:1px solid #cfc3ec;border-radius:6px';
      preview.replaceChildren(image, document.createTextNode(picker.files[0].name));
      preview.style.display = 'flex';
      preview.scrollIntoView({ block: 'center', behavior: 'smooth' });
    };
    node.querySelector('.rg-input-tools').insertBefore(attach, node.querySelector('.rg-send'));
    node.insertBefore(preview, node.firstChild);
    node.append(picker, badge);
  });
}

async function translateInRecording(page) {
  const bubble = page.locator('.bubble.guest').getByText(german, { exact: true });
  await bubble.evaluate((element, english) => {
    const box = document.createElement('div');
    box.className = 'record-fixture';
    box.style.cssText +=
      ';padding:10px 12px;margin-top:8px;background:#fff;border-color:#b3a1df;font-size:14px;line-height:1.32';
    const heading = document.createElement('strong');
    heading.style.cssText =
      'display:block;letter-spacing:.025em;color:#493484;margin-bottom:4px;font-size:11px';
    heading.textContent = 'EN · TRANSLATION PROTOTYPE';
    box.append(heading, document.createTextNode(english));
    element.insertAdjacentElement('afterend', box);
  }, translation);
}

try {
  await mkdir(assets, { recursive: true });
  const [first, second, desk, field] = await Promise.all([
    guest('guest-one', '201'),
    guest('guest-two', '202'),
    newScreen('desk', 1180, 760, 2),
    newScreen('field', 470, 850),
  ]);
  await desk.page.goto('/');
  await button(desk.page, 'Sign in').click();
  await desk.page.getByRole('heading', { name: 'Operations overview', exact: true }).waitFor();
  assert.equal((await (await desk.page.request.get('/api/desk')).json()).property.id, 'mitte');
  await button(desk.page, 'Cases').click();
  const qr = await desk.page.request.get('/api/qr/201');
  assert.ok(qr.ok());
  await writeFile(resolve(assets, 'qr.png'), await qr.body());

  await field.page.goto('/field');
  await field.page.getByLabel('Demo staff member').selectOption('alex');
  await button(field.page, 'Sign in').click();
  await field.page.getByRole('heading', { name: 'My work' }).waitFor();
  assert.equal((await (await field.page.request.get('/api/field')).json()).actor.worker_id, 'alex');

  const settings = await browser.newPage({
    viewport: { width: 300, height: 176 },
    deviceScaleFactor: 3,
  });
  await settings.setContent(
    '<body style="font:16px system-ui;background:#f4f5fa;color:#24233a;padding:8px 14px"><b style="font-size:20px">WLAN</b><p style="border-radius:12px;padding:12px 10px;background:white"><b>Lindenhof Courtyard</b><br><small style="color:#97333d">Verbunden · Kein Internet</small></p></body>',
  );
  const attachment = resolve(assets, 'WLAN-Einstellungen.png');
  await settings.screenshot({ path: attachment });
  await settings.close();

  await Promise.all([first, second, desk, field].map(record));
  origin = Date.now();
  await pause(2100);
  await addAttachmentFixture(first.page);
  const composer = first.page.locator('#rg-message');
  await click(first, composer, 'firstInput');
  await first.page.keyboard.type(german, { delay: 27 });
  await pause(400);
  const filePromise = first.page.waitForEvent('filechooser');
  await click(first, button(first.page, 'Attach screenshot'), 'attach');
  const file = await filePromise;
  await file.setFiles(attachment);
  await pause(950);
  await click(first, button(first.page, 'Send'), 'firstSend');
  const inboxCase = desk.page
    .locator('tbody tr')
    .filter({ has: desk.page.getByRole('cell', { name: '201', exact: true }) })
    .getByRole('button', { name: /^Wi-Fi outage/ });
  await inboxCase.waitFor();
  await mark('inbox', desk, inboxCase);
  await pause(2900);
  await click(desk, inboxCase, 'openCase');
  await desk.page.locator('.bubble.guest').getByText(german, { exact: true }).waitFor();
  await mark('report', desk, desk.page.locator('.bubble.guest').getByText(german, { exact: true }));
  await pause(700);
  await translateInRecording(desk.page);
  await mark('translation', desk, desk.page.getByText(translation, { exact: false }));
  await pause(2900);

  await click(desk, button(desk.page, 'Close'));
  await click(desk, button(desk.page, 'Field work'), 'viewWork');
  const deskJob = desk.page.locator('.task-row').filter({ hasText: 'Apartment 201' });
  await click(desk, deskJob.getByRole('button', { name: 'Reassign' }), 'reassign');
  await pause(970);
  await click(desk, deskJob.getByRole('button', { name: 'Save assignment' }), 'route');

  const fieldJob = field.page.locator('.task-row').filter({ hasText: 'Apartment 201' });
  await fieldJob.waitFor();
  await pause(1000);
  await click(field, fieldJob.getByRole('button', { name: 'Accept', exact: true }), 'accept');
  await fieldJob.getByText('Accepted', { exact: true }).waitFor();
  await pause(1080);
  await click(field, fieldJob.getByRole('button', { name: 'Start', exact: true }), 'start');
  await fieldJob.getByText('In progress', { exact: true }).waitFor();
  await pause(1200);

  await click(desk, button(desk.page, 'Overview'));
  await click(second, second.page.locator('#rg-message'), 'secondInput');
  await second.page.keyboard.type('The Wi-Fi in my apartment is down too.', { delay: 27 });
  await pause(500);
  await click(second, button(second.page, 'Send'), 'secondSend');
  const reply = second.page.getByText(/checking your report alongside another issue/);
  await reply.waitFor();
  await reply.scrollIntoViewIfNeeded();
  await mark('autoReply', second, reply);
  const link = button(desk.page, 'Link to existing repair');
  await link.waitFor();
  await pause(2900);
  await click(desk, link, 'link');
  await desk.page.getByText('Shared repair', { exact: true }).waitFor();
  const progress = second.page.getByText(recoveredMessage, { exact: false });
  await progress.waitFor();
  await progress.scrollIntoViewIfNeeded();
  await mark('repairReply', second, progress);
  await pause(4450);

  const duration = Math.ceil((Date.now() - origin) / 1000);
  await writeFile(
    resolve(project, 'take.json'),
    JSON.stringify(
      {
        duration,
        screens: videos.map(({ name, width, height }) => ({ name, width, height })),
        marks,
      },
      null,
      2,
    ) + '\n',
  );
  for (const screen of videos) screen.recording = false;
  await Promise.all(videos.map((screen) => saveTake(screen, duration)));
  console.log(`Recorded ${duration}s from the real app.`);
} finally {
  await browser.close();
}
