const take = JSON.parse(document.querySelector('#take').textContent);
const marks = take.marks;
const at = (name) => marks[name].time;
const timeline = gsap.timeline({ paused: true, defaults: { ease: 'power2.inOut' } });
const guest = '#screen-guest-one';
const desk = '#screen-desk';
const field = '#screen-field';
const nextGuest = '#screen-guest-two';

const intro = { x: 903, y: 92, scale: 1.02 };
const compose = { x: 640, y: -42, scale: 1.44 };
const firstSplit = { x: 108, y: 103, scale: 1.01 };
const inboxSplit = { x: 619, y: 158, scale: 1.04 };
const deskClose = { x: 82, y: 100, scale: 1.48 };
const routeSplit = { x: 78, y: 181, scale: 1.04 };
const technician = { x: 1331, y: 95, scale: 1.09 };
const secondSplit = { x: 106, y: 104, scale: 1.04 };
const building = { x: 625, y: 160, scale: 1.04 };
const closingDesk = { x: 787, y: 198, scale: 0.91 };
const reply = marks.repairReply.target;
const closingGuest = {
  x: 114,
  y: Math.max(-355, 856 - (reply.y + reply.height / 2 + 43) * 1.43),
  scale: 1.43,
};

function center(name, pose) {
  const { x, y, width, height } = marks[name].target;
  return {
    x: pose.x + (x + width / 2) * pose.scale,
    y: pose.y + (y + height / 2 + 43) * pose.scale,
  };
}

function labelTarget(selector, name, pose, start, hold, color) {
  const target = marks[name].target;
  const p = center(name, pose);
  const width = target.width * pose.scale + 22;
  const height = target.height * pose.scale + 17;
  timeline
    .set(
      selector,
      { x: p.x - width / 2, y: p.y - height / 2, width, height, borderColor: color },
      start,
    )
    .fromTo(selector, { opacity: 0, scale: 1.07 }, { opacity: 1, scale: 1, duration: 0.2 }, start)
    .to(selector, { opacity: 0, duration: 0.28 }, start + hold);
}

gsap.set(guest, { ...intro, x: intro.x + 45, opacity: 0 });
gsap.set(desk, { ...inboxSplit, x: 1980, opacity: 0 });
gsap.set(field, { ...technician, x: 1950, opacity: 0 });
gsap.set(nextGuest, { ...secondSplit, x: -490, opacity: 0 });
gsap.set(['#packet', '.focus', '#attachment-zoom'], { opacity: 0 });

timeline
  .to(guest, { ...intro, opacity: 1, duration: 0.58, ease: 'power2.out' }, 0.89)
  .fromTo('#qr-scan', { y: 1, opacity: 0 }, { y: 16, opacity: 1, duration: 0.23 }, 0.25)
  .to('#qr-scan', { y: 225, duration: 1.12, ease: 'power1.inOut' }, 0.48)
  .to('#qr-scan', { opacity: 0, duration: 0.17 }, 1.6)
  .to('#qr', { x: -238, opacity: 0, duration: 0.66 }, at('firstInput') - 0.74)
  .to('.wordmark', { opacity: 0, duration: 0.44 }, at('firstInput') - 0.5)
  .to(guest, { y: -146, duration: 0.42 }, at('attach') - 0.15)
  .to(guest, { ...compose, duration: 0.71 }, at('firstInput') - 0.72)
  .to(guest, { ...firstSplit, duration: 0.7 }, at('firstSend') - 0.62)
  .to(desk, { ...inboxSplit, opacity: 1, duration: 0.73 }, at('firstSend') - 0.61)
  .to(guest, { x: -431, opacity: 0, duration: 0.61 }, at('openCase') + 0.25)
  .to(desk, { ...deskClose, duration: 0.72 }, at('openCase') + 0.25)
  .to(desk, { ...routeSplit, duration: 0.59 }, at('route') + 0.14)
  .to(field, { ...technician, opacity: 1, duration: 0.61 }, at('route') + 0.12)
  .to(field, { x: 1930, opacity: 0, duration: 0.65 }, at('secondInput') - 0.67)
  .to(nextGuest, { ...secondSplit, opacity: 1, duration: 0.69 }, at('secondInput') - 0.68)
  .to(desk, { ...building, duration: 0.72 }, at('secondInput') - 0.68)
  .to(nextGuest, { ...closingGuest, duration: 0.74 }, at('repairReply') + 0.17)
  .to(desk, { ...closingDesk, duration: 0.74 }, at('repairReply') + 0.17);

const departure = center('firstSend', firstSplit);
const arrival = center('inbox', inboxSplit);
timeline
  .fromTo(
    '#packet',
    { x: departure.x - 82, y: departure.y - 45, opacity: 0, scale: 0.8 },
    { x: departure.x - 68, y: departure.y - 76, opacity: 1, scale: 1, duration: 0.16 },
    at('firstSend') + 0.16,
  )
  .to('#packet', { x: arrival.x - 72, y: arrival.y - 38, duration: 0.59 }, at('firstSend') + 0.31)
  .to('#packet', { opacity: 0, scale: 0.83, duration: 0.23 }, at('firstSend') + 0.9);

const attachmentStart = at('attach') + 0.41;
timeline
  .fromTo(
    '#attachment-zoom',
    { x: 706, y: 701, scale: 0.3, opacity: 0 },
    { x: 1258, y: 602, scale: 1, opacity: 1, duration: 0.46, ease: 'power2.out' },
    attachmentStart,
  )
  .to(
    '#attachment-zoom',
    { x: 1102, y: 654, scale: 0.62, opacity: 0, duration: 0.35 },
    at('firstSend') - 0.6,
  );

labelTarget('#focus-first', 'inbox', inboxSplit, at('firstSend') + 0.88, 0.73, '#7b5ab8');
labelTarget('#focus-second', 'autoReply', secondSplit, at('autoReply') + 0.24, 1.0, '#7b5ab8');
labelTarget('#focus-final', 'repairReply', closingGuest, at('repairReply') + 0.91, 1.1, '#7b5ab8');

window.__timelines = window.__timelines || {};
window.__timelines['wifi-product-cut'] = timeline;
