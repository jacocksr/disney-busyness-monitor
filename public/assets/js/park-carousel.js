/* One live pane per view; adjacent park cards are navigation previews, not
   duplicate charts or live-data requests. A temporary inert visual snapshot
   lets the outgoing and incoming panes slide together on release. */
(() => {
  'use strict';

  const EASING = 'cubic-bezier(.18,.78,.24,1)';
  const INTENT = 10;
  const STEP_GAP = 4;
  const CONTROLS = 'a, button, input, select, textarea, summary, label, [role="button"], [contenteditable], canvas, .chart-wrap, .heatmap-scroll, .pp-history-table-container';

  function direction(dx) { return dx < 0 ? 1 : -1; }

  function decision(dx, width, velocity = 0) {
    const threshold = Math.min(92, Math.max(48, width * .20));
    return Math.abs(dx) >= threshold ||
      (Math.abs(dx) >= 28 && Math.abs(velocity) >= .45 && Math.sign(dx) === Math.sign(velocity))
      ? direction(dx) : 0;
  }

  function accepts(target, deck) {
    if (!(target instanceof Element)) return false;
    if (target.closest(CONTROLS) && !target.closest('.pp-park-peek')) return false;
    for (let el = target; el && el !== deck; el = el.parentElement) {
      if (el.scrollWidth > el.clientWidth + 2 && /auto|scroll/.test(getComputedStyle(el).overflowX)) return false;
    }
    return true;
  }

  function mount({ pane, track, parks, icons, onSelect, motionOn }) {
    const keys = Object.keys(parks);
    const deck = document.createElement('div');
    deck.className = 'pp-park-carousel';
    const strip = document.createElement('div');
    strip.className = 'pp-park-carousel-strip';
    track.before(deck);
    deck.append(strip);
    strip.append(track);
    track.classList.add('pp-park-carousel-track');

    const previews = new Map();
    let selected = null;
    let enabled = false;
    let gesture = null;
    let offset = 0;
    let animation = null;
    let committing = false;
    let suppressClickUntil = 0;

    function neighbor(dir) {
      const index = keys.indexOf(selected);
      return index < 0 ? null : keys[index + dir] || null;
    }

    function createPreview(dir) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'pp-park-peek ' + (dir === -1 ? 'pp-park-peek-prev' : 'pp-park-peek-next');
      button.hidden = true;
      const heading = document.createElement('span');
      heading.className = 'pp-park-peek-heading';
      const image = document.createElement('img');
      image.alt = '';
      image.width = 36;
      image.height = 36;
      const name = document.createElement('span');
      heading.append(image, name);
      const caption = document.createElement('small');
      caption.textContent = 'Swipe to explore';
      heading.append(caption);
      const chevron = document.createElement('span');
      chevron.className = 'pp-park-peek-chevron';
      chevron.setAttribute('aria-hidden', 'true');
      chevron.innerHTML = '<svg viewBox="0 0 12 18" focusable="false"><path d="' +
        (dir === -1 ? 'M8 4 3 9l5 5' : 'm4 4 5 5-5 5') +
        '" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
      button.append(heading, chevron);
      // Mouse/tap navigation must not focus-scroll a full-height side card.
      // Keyboard users can still Tab to it and activate it normally.
      button.addEventListener('mousedown', event => event.preventDefault());
      button.addEventListener('click', event => {
        if (performance.now() < suppressClickUntil &&
            (event.pointerType === 'touch' || event.sourceCapabilities?.firesTouchEvents)) return;
        switchPark(dir);
      });
      strip.append(button);
      previews.set(dir, { button, image, name });
    }
    createPreview(-1);
    createPreview(1);

    function setOffset(value) {
      offset = value;
      strip.style.transform = value ? 'translate3d(' + value + 'px,0,0)' : '';
    }

    function settle() {
      const mine = animation;
      animation = null;
      if (mine) {
        mine.anims.forEach(a => a.cancel());
        mine.ghost?.remove();
      }
      setOffset(0);
      deck.classList.remove('pp-park-swiping');
    }

    function animate(items, ghost = null, duration = 270) {
      if (!motionOn() || !strip.animate) {
        ghost?.remove();
        settle();
        return;
      }
      deck.classList.add('pp-park-swiping');
      const mine = {
        ghost,
        anims: items.map(({ el, from, to }) => el.animate(
          [{ transform: 'translate3d(' + from + 'px,0,0)' },
           { transform: 'translate3d(' + to + 'px,0,0)' }],
          { duration, easing: EASING, fill: 'both' }
        )),
      };
      animation = mine;
      const finish = () => { if (animation === mine) settle(); };
      Promise.all(mine.anims.map(a => a.finished)).then(finish, finish);
    }

    function retract() {
      if (!offset) { settle(); return; }
      const from = offset;
      animate([{ el: strip, from, to: 0 }], null, 220);
    }

    // IDs and controls belong exclusively to the real pane. Preserve visual
    // rules on ID-styled elements and copy canvas pixels before re-rendering.
    function outgoingSnapshot() {
      const clone = track.cloneNode(true);
      const originals = [track, ...track.querySelectorAll('[id], canvas')];
      const copies = [clone, ...clone.querySelectorAll('[id], canvas')];
      for (let i = 0; i < originals.length; i++) {
        const src = originals[i], dst = copies[i];
        if (src.id) {
          const style = getComputedStyle(src);
          for (const prop of ['display','position','width','height','max-width','min-width','padding','margin','gap','border-radius','background','border','color','font-size','font-weight','opacity','overflow','grid-template-columns','align-items','justify-content']) {
            dst.style.setProperty(prop, style.getPropertyValue(prop));
          }
        }
        dst.removeAttribute('id');
        if (src instanceof HTMLCanvasElement && dst instanceof HTMLCanvasElement) {
          dst.width = src.width;
          dst.height = src.height;
          try { dst.getContext('2d').drawImage(src, 0, 0); } catch {}
        }
      }
      clone.querySelectorAll('[name]').forEach(el => el.removeAttribute('name'));
      const ghost = document.createElement('div');
      ghost.className = 'pp-park-carousel-ghost';
      ghost.inert = true;
      ghost.setAttribute('aria-hidden', 'true');
      ghost.style.left = strip.offsetLeft + 'px';
      ghost.style.width = strip.offsetWidth + 'px';
      ghost.append(clone);
      return ghost;
    }

    function switchPark(dir) {
      if (!enabled) return;
      const key = neighbor(dir);
      if (!key) { retract(); return; }
      if (animation) settle();
      const from = offset;
      const step = strip.offsetWidth + STEP_GAP;
      const shouldAnimate = step > 0 && motionOn() && !!strip.animate;
      const ghost = shouldAnimate ? outgoingSnapshot() : null;
      const scroll = window.scrollY;
      const root = document.documentElement;
      root.classList.add('pp-park-carousel-routing');
      committing = true;
      try {
        // The same router/header selection path renders only the new park;
        // the snapshot is never inserted until IDs have been stripped.
        onSelect(key);
      } finally {
        committing = false;
      }
      window.scrollTo({ top: scroll, behavior: 'auto' });
      // The new park can change the document height. Settle the scroll
      // offset on the first paint before releasing native scroll anchoring.
      requestAnimationFrame(() => {
        if (enabled && selected === key) window.scrollTo({ top: scroll, behavior: 'auto' });
        requestAnimationFrame(() => root.classList.remove('pp-park-carousel-routing'));
      });
      if (!shouldAnimate || !enabled || selected !== key) { settle(); return; }
      deck.append(ghost);
      setOffset(from + dir * step);
      const duration = Math.round(220 + 90 * Math.min(1, Math.abs(from + dir * step) / step));
      animate([
        { el: ghost, from, to: -dir * step },
        { el: strip, from: from + dir * step, to: 0 },
      ], ghost, duration);
    }

    function sync(park, active) {
      const nextEnabled = !!active && keys.includes(park);
      if (!committing && (selected !== park || enabled !== nextEnabled)) {
        gesture = null;
        settle();
      }
      selected = park;
      enabled = nextEnabled;
      deck.classList.toggle('pp-park-carousel-active', enabled);
      pane.classList.toggle('pp-park-carousel-enabled', enabled);
      for (const [dir, preview] of previews) {
        const key = enabled ? neighbor(dir) : null;
        preview.button.hidden = !key;
        if (key && preview.button.dataset.park !== key) {
          preview.button.dataset.park = key;
          preview.button.setAttribute('aria-label', 'View ' + parks[key]);
          preview.button.title = 'View ' + parks[key];
          preview.name.textContent = parks[key];
          preview.image.src = 'images/' + icons[key];
        }
      }
    }

    deck.addEventListener('touchstart', event => {
      if (!enabled || event.touches.length !== 1 || !accepts(event.target, deck)) {
        if (gesture) { gesture = null; retract(); }
        return;
      }
      if (animation) settle();
      const t = event.touches[0];
      gesture = { id: t.identifier, x: t.clientX, y: t.clientY, lastX: t.clientX, lastAt: performance.now(), velocity: 0, locked: false, dx: 0 };
    }, { passive: true });

    deck.addEventListener('touchmove', event => {
      if (!gesture) return;
      if (event.touches.length !== 1) { gesture = null; retract(); return; }
      const t = Array.from(event.touches).find(touch => touch.identifier === gesture.id);
      if (!t) return;
      const dx = t.clientX - gesture.x, dy = t.clientY - gesture.y;
      if (!gesture.locked) {
        if (Math.abs(dy) > INTENT && Math.abs(dy) >= Math.abs(dx) / 1.35) { gesture = null; return; }
        if (Math.abs(dx) < INTENT || Math.abs(dx) < Math.abs(dy) * 1.35) return;
        gesture.locked = true;
        deck.classList.add('pp-park-swiping');
      }
      if (event.cancelable) event.preventDefault();
      const now = performance.now();
      if (now > gesture.lastAt) gesture.velocity = (t.clientX - gesture.lastX) / (now - gesture.lastAt);
      gesture.lastAt = now;
      gesture.lastX = t.clientX;
      gesture.dx = dx;
      const step = strip.offsetWidth + STEP_GAP;
      const travel = neighbor(direction(dx)) ? Math.min(step, Math.abs(dx)) : Math.min(30, Math.abs(dx) * .18);
      if (motionOn()) setOffset(Math.sign(dx) * travel);
    }, { passive: false });

    deck.addEventListener('touchend', event => {
      if (!gesture) return;
      const mine = gesture;
      gesture = null;
      if (!mine.locked) return;
      if (event.cancelable) event.preventDefault();
      suppressClickUntil = performance.now() + 350;
      const dir = decision(mine.dx, strip.offsetWidth, performance.now() - mine.lastAt < 100 ? mine.velocity : 0);
      if (dir && neighbor(dir)) switchPark(dir);
      else retract();
    }, { passive: false });

    deck.addEventListener('touchcancel', () => { if (gesture) { gesture = null; retract(); } }, { passive: true });
    window.addEventListener('resize', () => { gesture = null; settle(); });
    window.addEventListener('parkpulse:motionchange', () => { if (!motionOn()) { gesture = null; settle(); } });

    return { deck, sync };
  }

  const api = { mount, decision };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.ParkPulseParkCarousel = api;
})();
