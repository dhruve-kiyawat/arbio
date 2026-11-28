const timeline = gsap.timeline({ paused: true });
const scenes = [
  ['scan', 0],
  ['report', 6],
  ['handoff', 13.25],
  ['work', 22],
  ['match', 29.25],
  ['repair', 36.5],
];

for (const [id, start] of scenes) {
  timeline.fromTo(
    document.querySelectorAll('#' + id + ' .enter'),
    { opacity: 0, y: 17 },
    { opacity: 1, y: 0, duration: 0.55, stagger: 0.13, ease: 'power2.out' },
    start + 0.06,
  );
}

timeline
  .fromTo('.scan-line', { opacity: 0, y: 0 }, { opacity: 1, y: 11, duration: 0.22 }, 1.35)
  .to('.scan-line', { y: 227, duration: 1.1, ease: 'power1.inOut' }, 1.57)
  .to('.scan-line', { opacity: 0, duration: 0.2 }, 2.67)
  .fromTo(
    '.scan-phone',
    { opacity: 0, y: 23 },
    { opacity: 1, y: 0, duration: 0.65, ease: 'power2.out' },
    2.18,
  )
  .fromTo(
    '.evidence-card',
    { opacity: 0, x: 32 },
    { opacity: 1, x: 0, duration: 0.55, ease: 'power2.out' },
    8.15,
  )
  .fromTo('.packet', { opacity: 0, x: 0, y: 15 }, { opacity: 1, y: 0, duration: 0.22 }, 14.6)
  .fromTo(
    '.transfer-line',
    { opacity: 0, scaleX: 0, transformOrigin: 'left' },
    { opacity: 1, scaleX: 1, duration: 0.65 },
    14.7,
  )
  .to('.packet', { x: 355, duration: 0.85, ease: 'power3.inOut' }, 14.95)
  .to(['.packet', '.transfer-line'], { opacity: 0, duration: 0.23 }, 15.88)
  .fromTo('.translation', { opacity: 0, y: 12 }, { opacity: 1, y: 0, duration: 0.5 }, 16.15)
  .set('.started', { opacity: 0 }, 22)
  .to('.accepted', { opacity: 0, duration: 0.35 }, 25.35)
  .fromTo('.started', { opacity: 0, y: 10 }, { opacity: 1, y: 0, duration: 0.42 }, 25.35)
  .fromTo('#match .units', { opacity: 0, y: 12 }, { opacity: 1, y: 0, duration: 0.5 }, 32.35)
  .fromTo('.suggested', { opacity: 0, y: 16 }, { opacity: 1, y: 0, duration: 0.45 }, 36.83)
  .to('.suggested', { opacity: 0, duration: 0.3 }, 38.5)
  .fromTo('.confirmed-state', { opacity: 0, y: 10 }, { opacity: 1, y: 0, duration: 0.45 }, 38.5);

window.__timelines = window.__timelines || {};
window.__timelines['wifi-handoff'] = timeline;
