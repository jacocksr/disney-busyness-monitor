/* A small spring-damper, inspired by the Easter egg's champagne slosh.
   The rim is fixed; only the width of a single traveling light packet changes. */
(() => {
  'use strict';

  const PERIOD = 3600;
  const SETTLE = 1950;
  const RADIUS = 30.7;
  const STEPS = 72;
  const samples = Array.from({ length: STEPS + 1 }, (_, i) => {
    const t = i / STEPS;
    const angle = (360 - 155 * t) * Math.PI / 180;
    return {
      x: Math.sin(angle), y: -Math.cos(angle),
      taper: Math.pow(Math.sin(Math.PI * t), .8),
      // A tighter crest concentrates the same spring response into ~9% of the rim.
      crest: Math.exp(-.5 * Math.pow((t - .47) / .085, 2)),
    };
  });
  const point = (sample, radius) =>
    (38 + sample.x * radius).toFixed(2) + ' ' + (38 + sample.y * radius).toFixed(2);
  const inner = samples.slice().reverse().map(p => point(p, RADIUS)).join(' L ');

  // Analytic underdamped spring response to one impulse. It crosses its
  // equilibrium naturally and each rebound loses energy. Ease the final
  // tiny oscillation to rest rather than abruptly truncating it.
  function displacement(ms) {
    if (ms <= 0 || ms >= SETTLE) return 0;
    const t = ms / 1000;
    const fade = Math.max(0, Math.min(1, (SETTLE - ms) / 450));
    return 3.55 * Math.exp(-1.62 * t) * Math.sin(7.1 * t) *
      fade * fade * (3 - 2 * fade);
  }

  function contour(height) {
    // Let the single localized crest rise, then lower the whole smooth
    // envelope on the inward swing. An inward notch would split the light
    // into two apparent bumps, which is not how this ripple should read.
    const settle = height < 0 ? 1 + height / 3.4 : 1;
    const outer = samples.map(s => point(s, RADIUS +
      s.taper * settle * (2.35 + Math.max(0, height) * s.crest))).join(' L ');
    return 'M ' + outer + ' L ' + inner + ' Z';
  }

  function mount(icon) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'pp-dock-ripple');
    svg.setAttribute('viewBox', '0 0 76 76');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    svg.innerHTML = `
      <defs>
        <linearGradient id="pp-dock-ripple-light" gradientUnits="userSpaceOnUse" x1="24" y1="67" x2="38" y2="7">
          <stop offset="0" stop-color="var(--pp-orbit-edge)" stop-opacity="0"/>
          <stop offset=".17" stop-color="var(--pp-orbit-light)" stop-opacity=".33"/>
          <stop offset=".42" stop-color="var(--pp-orbit-light)" stop-opacity=".90"/>
          <stop offset=".64" stop-color="var(--pp-orbit-core)"/>
          <stop offset=".81" stop-color="var(--pp-orbit-light)" stop-opacity=".83"/>
          <stop offset="1" stop-color="var(--pp-orbit-edge)" stop-opacity="0"/>
        </linearGradient>
        <filter id="pp-dock-ripple-glow" x="-20%" y="-20%" width="140%" height="140%">
          <feGaussianBlur stdDeviation="1.15"/>
        </filter>
        <path id="pp-dock-ripple-contour"/>
      </defs>
      <use href="#pp-dock-ripple-contour" fill="url(#pp-dock-ripple-light)" filter="url(#pp-dock-ripple-glow)" opacity=".83"/>
      <use href="#pp-dock-ripple-contour" fill="url(#pp-dock-ripple-light)"/>`;
    const path = svg.querySelector('path');
    const paint = height => path.setAttribute('d', contour(height));
    paint(0);
    icon.appendChild(svg);

    let running = false;
    let frame = 0, timer = 0, started = 0;
    function draw(now) {
      if (!running) return;
      const elapsed = now - started;
      if (elapsed >= SETTLE) {
        paint(0);
        // No geometry updates during the quiet portion; CSS keeps rotating.
        timer = setTimeout(begin, Math.max(0, PERIOD - elapsed));
        return;
      }
      paint(displacement(elapsed));
      frame = requestAnimationFrame(draw);
    }
    function begin() {
      if (!running) return;
      started = performance.now();
      frame = requestAnimationFrame(draw);
    }
    return {
      sync(active) {
        if (active === running) return;
        running = active;
        if (running) begin();
        else {
          cancelAnimationFrame(frame);
          clearTimeout(timer);
          paint(0);
        }
      },
    };
  }

  const api = { displacement, contour, mount, PERIOD, SETTLE };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.ParkPulseDockRipple = api;
})();
