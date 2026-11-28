import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const take = JSON.parse(readFileSync('take.json', 'utf8'));
const at = (mark) => take.marks[mark].time;
const narrations = [
  [
    'scan',
    0.42,
    'A guest in apartment two oh one scans the room’s QR code and reports the outage in German.',
  ],
  ['send', at('firstSend') + 0.55, 'As soon as they hit send, a new case appears in Guest Care.'],
  [
    'work',
    at('viewWork') - 0.05,
    'Guest Care routes the repair to Maintenance. Alex accepts it and starts work.',
  ],
  [
    'match',
    at('secondInput') - 0.18,
    'Next door, a second guest reports the same outage. Relay spots the shared gateway.',
  ],
  [
    'link',
    at('repairReply') + 0.15,
    'Guest Care confirms the link. The guest can see that a technician is already on it.',
  ],
];
const durationOf = (file) =>
  Number(
    execFileSync(
      'ffprobe',
      ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file],
      { encoding: 'utf8' },
    ),
  );
const audio = [];
for (const [name, start, text] of narrations) {
  const stem = resolve('assets', 'voice-' + name + '.mp3');
  const previous = 'assets/voice-' + name + '.txt';
  if (!existsSync(stem) || !existsSync(previous) || readFileSync(previous, 'utf8') !== text) {
    const temp = resolve('assets', 'voice-' + name + '.aiff');
    execFileSync('say', ['-v', 'Daniel', '-r', '184', '-o', temp, text]);
    execFileSync('ffmpeg', [
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      '-i',
      temp,
      '-af',
      'highpass=f=72,loudnorm=I=-17:LRA=6:TP=-2',
      '-ar',
      '44100',
      '-q:a',
      '2',
      stem,
    ]);
    execFileSync('rm', [temp]);
    writeFileSync(previous, text);
  }
  const duration = Math.min(durationOf(stem) - 0.021, take.duration - start);
  audio.push(
    `      <audio id="voice-${name}" src="assets/voice-${name}.mp3" data-start="${start.toFixed(3)}" data-duration="${duration.toFixed(3)}" data-track-index="5" data-volume="1"></audio>`,
  );
}

const cue = resolve('assets', 'handoff-tone.mp3');
if (!existsSync(cue)) {
  execFileSync('ffmpeg', [
    '-hide_banner',
    '-loglevel',
    'error',
    '-y',
    '-f',
    'lavfi',
    '-i',
    'aevalsrc=0.12*sin(2*PI*740*t)*exp(-t*12)+0.06*sin(2*PI*1110*t)*exp(-t*19):s=44100:d=0.32',
    '-af',
    'afade=t=in:d=0.009,afade=t=out:st=0.22:d=0.1',
    '-q:a',
    '3',
    cue,
  ]);
}
for (const [id, start] of [
  ['arrival', at('inbox') + 0.3],
  ['connected', at('repairReply') + 0.18],
]) {
  audio.push(
    `      <audio id="${id}" src="assets/handoff-tone.mp3" data-start="${start.toFixed(3)}" data-duration="0.30" data-track-index="6" data-volume="0.52"></audio>`,
  );
}

const videos = take.screens.map(({ name, width, height }, index) => {
  const label = {
    'guest-one': 'Apartment 201',
    'guest-two': 'Apartment 202',
    desk: 'Guest Care',
    field: 'Alex · Maintenance',
  }[name];
  return `      <div id="screen-${name}" class="screen ${name === 'desk' ? 'desktop' : 'mobile'}" style="--screen-width: ${width}px; --screen-height: ${height}px" data-layout-allow-overflow>
        <div class="frame-label"><span></span>${label}</div>
        <video id="video-${name}" class="clip source" src="assets/${name}.mp4" data-start="0" data-duration="${take.duration}" data-track-index="${index}" muted playsinline></video>
      </div>`;
});
const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <title>Relay — live Wi-Fi walkthrough</title>
    <link rel="stylesheet" href="style.css">
    <script src="assets/gsap.min.js"></script>
    <script id="take" type="application/json">${JSON.stringify(take)}</script>
  </head>
  <body>
    <main id="film" data-composition-id="wifi-product-cut" data-width="1920" data-height="1080" data-duration="${take.duration}">
      <div class="wordmark"><img src="assets/relay.svg" alt="">relay<span>.</span></div>
      <aside id="qr" aria-label="Apartment QR card">
        <p>Apartment 201</p>
        <div id="qr-area"><img src="assets/qr.png" alt="Relay QR code for apartment 201"><i id="qr-scan"></i></div>
        <small>Scan for guest support</small>
      </aside>
${videos.join('\n')}
      <div id="packet">Wi-Fi report <span>· 201</span></div>
      <div id="attachment-zoom" aria-label="Magnified view of the attached settings screenshot">
        <img src="assets/WLAN-Einstellungen.png" alt="Lindenhof Courtyard Wi-Fi settings showing no internet">
      </div>
      <div id="focus-first" class="focus"></div>
      <div id="focus-second" class="focus"></div>
      <div id="focus-final" class="focus"></div>
${audio.join('\n')}
    </main>
    <script src="camera.js"></script>
  </body>
</html>
`;
writeFileSync('index.html', html);
console.log(
  'Built the ' + take.duration + '-second composition from the captured interaction timings.',
);
