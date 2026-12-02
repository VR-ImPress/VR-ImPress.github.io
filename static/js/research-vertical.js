'use strict';

// Highlight the current stage and show how far through it the reader is: on the side rail on wide screens, on the
// stacked sticky title bars otherwise.
(() => {
  const root = document.querySelector('.research-v');
  if (!root) return;
  const bars = [...root.querySelectorAll('.v-bar')];
  const bodies = [...root.querySelectorAll('.v-body')];
  const rail = [...root.querySelectorAll('.v-rail button')];
  const n = bars.length;
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const railMode = () => rail.length && getComputedStyle(root.querySelector('.v-rail')).display !== 'none';
  let active = -1, frame = 0;

  function setActive(i) {
    if (i === active) return;
    active = i;
    bars.forEach((bar, j) => {
      bar.classList.toggle('is-active', j === i);
      bar.querySelector('button').setAttribute('aria-current', j === i ? 'step' : 'false');
    });
    rail.forEach((b, j) => b.setAttribute('aria-current', j === i ? 'step' : 'false'));
  }

  function update() {
    frame = 0;
    const vh = window.innerHeight;
    if (railMode()) {
      // the stage whose heading has passed a third of the way down the window; progress from its heading to its end
      let i = 0;
      bars.forEach((b, j) => { if (b.getBoundingClientRect().top <= vh / 3) i = j; });
      setActive(i);
      rail.forEach((b, j) => {
        const top = bars[j].getBoundingClientRect().top, bottom = bodies[j].getBoundingClientRect().bottom;
        const range = bottom - top - vh;
        const p = range > 0 ? clamp(-top / range, 0, 1) : (top <= 0 ? 1 : 0);
        b.querySelector('.v-rail-progress').style.setProperty('--p', p.toFixed(4));
      });
      return;
    }
    const hs = bars[0].offsetHeight;
    // Current stage: the last one whose body has reached the slot just below its own title bar.
    let i = 0;
    bodies.forEach((b, j) => { if (b.getBoundingClientRect().top <= (j + 1) * hs + 2) i = j; });
    setActive(i);
    bars.forEach((bar, j) => {
      const r = bodies[j].getBoundingClientRect();
      const top = (j + 1) * hs;                       // body's resting top, just under its bar
      const view = vh - top - (n - 1 - j) * hs;       // room between the top and bottom bar stacks
      const range = r.height - view;
      const p = range > 0 ? clamp((top - r.top) / range, 0, 1) : (r.top <= top + 2 ? 1 : 0);
      bar.style.setProperty('--p', p.toFixed(4));
    });
  }
  const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };

  const go = (j) => (railMode() ? bars[j] : bodies[j]).scrollIntoView({ behavior: 'smooth', block: 'start' });
  bars.forEach((bar, j) => bar.querySelector('button').addEventListener('click', () => go(j)));
  rail.forEach((b, j) => b.addEventListener('click', () => go(j)));

  window.addEventListener('scroll', schedule, { passive: true });
  window.addEventListener('resize', schedule);
  update();
})();
