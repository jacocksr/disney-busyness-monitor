/* Park Pulse park card expansion (Overview): a Pulse park card grows into its detailed card.
   The real #parkGrid (and its handlers) is moved into the panel while open and returned on close.
   While an animation plays, #ppParkExpand gets data-motion=run for compositor hints
   and to keep decorative motion from competing with the transition.
   On touch devices it also lazy-loads park-parallax.js (opt-in tilt parallax for the artwork).
   Load after app-shell.js and snapshot.js. Styles live in assets/css/park-expand.css. */
(() => {
  'use strict';
  if (window.ParkPulseParkExpand) return;

  const OPEN_MS = 520;
  const CLOSE_MS = 420;
  // A gently accelerating, long-tail curve rather than a front-loaded jump.
  const MORPH_EASE = 'cubic-bezier(.32,.06,.24,1)';
  const FADE_EASE = 'cubic-bezier(.35,0,.65,1)';
  const NAMES = {
    magic_kingdom: 'Magic Kingdom',
    epcot: 'EPCOT',
    hollywood_studios: 'Hollywood Studios',
    animal_kingdom: 'Animal Kingdom',
  };
  const INERT_IDS = ['ppNavigationHeader', 'ppNavigationContent', 'ppNavigation'];
  const FOCUSABLE = 'a[href],button:not([disabled]),summary,input:not([disabled]),select:not([disabled]),[tabindex="0"]';

  let home = null;
  let overlay = null;
  let backdrop = null;
  let panel = null;
  let art = null;
  let ghost = null;
  let toolbar = null;
  let closeButton = null;
  let scroller = null;
  let actions = null;
  let state = 'closed';
  let token = 0;
  let anims = [];
  let activeKey = null;
  let sourceCard = null;
  let gridHome = null;
  let gridNext = null;
  let previousOverflow = '';
  let inertRestore = [];
  let pendingWeather = false;

  function motionOn() {
    const allowed = window.ParkPulseMotion
      ? window.ParkPulseMotion.enabled
      : !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    return allowed && !window.matchMedia('(prefers-reduced-motion: reduce)').matches &&
      !!panel && typeof panel.animate === 'function';
  }

  function overlayZ() {
    const modal = document.getElementById('parkWaitModalOverlay');
    const z = modal ? parseInt(getComputedStyle(modal).zIndex, 10) : NaN;
    return Number.isFinite(z) && z > 101 ? Math.min(150, z - 1) : 150;
  }

  function setMotion(on) {
    if (!overlay) return;
    if (on) overlay.dataset.motion = 'run';
    else delete overlay.dataset.motion;
  }

  function build() {
    if (overlay) return;
    overlay = document.createElement('div');
    overlay.id = 'ppParkExpand';
    overlay.hidden = true;
    overlay.innerHTML =
      '<div class="pp-expand-backdrop" aria-hidden="true"></div>' +
      '<div class="pp-expand-panel" role="dialog" aria-modal="true" tabindex="-1">' +
      '<div class="pp-expand-art" aria-hidden="true"></div>' +
      '<div class="pp-expand-source-ghost" aria-hidden="true" inert></div>' +
      '<div class="pp-expand-toolbar"><span class="pp-expand-eyebrow">Park details</span>' +
      '<button type="button" class="pp-expand-close" aria-label="Close park details">\u2715</button></div>' +
      '<div class="pp-expand-scroll"></div>' +
      '<div class="pp-expand-actions">' +
      '<a class="pp-expand-action" data-target="attractions">View attractions \u2192</a>' +
      '<a class="pp-expand-action" data-target="trends">Wait trends \u2192</a></div>' +
      '</div>';
    document.body.appendChild(overlay);
    backdrop = overlay.querySelector('.pp-expand-backdrop');
    panel = overlay.querySelector('.pp-expand-panel');
    art = panel.querySelector('.pp-expand-art');
    ghost = panel.querySelector('.pp-expand-source-ghost');
    toolbar = overlay.querySelector('.pp-expand-toolbar');
    closeButton = overlay.querySelector('.pp-expand-close');
    scroller = overlay.querySelector('.pp-expand-scroll');
    actions = overlay.querySelector('.pp-expand-actions');

    backdrop.addEventListener('click', () => close());
    closeButton.addEventListener('click', () => close());
    actions.addEventListener('click', (event) => {
      if (event.target.closest('.pp-expand-action')) close({ immediate: true, noFocus: true });
    });
    // Weather links inside the card used to scroll to the weather panel; send them to the More tab instead.
    panel.addEventListener(
      'click',
      (event) => {
        if (!event.target.closest('.pulse-weather-details, .pulse-weather-pill')) return;
        event.preventDefault();
        event.stopPropagation();
        openWeather();
      },
      true,
    );
  }

  function hideLegacy() {
    const legacy = document.getElementById('ppDetailedParkConditions');
    if (legacy && !legacy.hidden) {
      legacy.open = false;
      legacy.hidden = true;
      legacy.inert = true;
    }
  }

  function decorate() {
    if (!home) return;
    home.querySelectorAll('.pp1b-card[data-park]').forEach((card) => {
      if (card.dataset.ppExpand) return;
      card.dataset.ppExpand = '1';
      card.setAttribute('role', 'button');
      card.setAttribute('aria-haspopup', 'dialog');
      card.setAttribute('aria-expanded', 'false');
      card.setAttribute('aria-description', 'Opens the detailed park card');
    });
    const more = home.querySelector('.pp1b-more');
    if (more && /Detailed park conditions/.test(more.textContent)) more.textContent = 'Weather, closures and tools \u2192';
  }

  function setInert(on) {
    if (on) {
      inertRestore = INERT_IDS.map((id) => document.getElementById(id))
        .filter(Boolean)
        .map((el) => ({ el, was: el.inert }));
      inertRestore.forEach((item) => {
        item.el.inert = true;
      });
    } else {
      inertRestore.forEach((item) => {
        item.el.inert = item.was;
      });
      inertRestore = [];
    }
  }

  function disableCardClicks() {
    const grid = document.getElementById('parkGrid');
    if (!grid) return;
    // The card's own click handler selects the park and navigates; inside the panel it must do nothing.
    grid.querySelectorAll('.park-card').forEach((card) => {
      card.onclick = null;
    });
  }

  function restoreGrid() {
    const grid = document.getElementById('parkGrid');
    if (!grid || !gridHome || grid.parentNode === gridHome) return;
    if (gridNext && gridNext.parentNode === gridHome) gridHome.insertBefore(grid, gridNext);
    else gridHome.appendChild(grid);
  }

  function cancelAnims() {
    anims.forEach((animation) => {
      try {
        animation.cancel();
      } catch (error) {
        /* already finished */
      }
    });
    anims = [];
  }

  // Static visual copy of only the source tile, not the detailed DOM or its
  // handlers. Copy the small set of computed layout/paint properties before
  // writing anything so the first frame is the real tile, including its text.
  const COPY_PROPS = [
    'display', 'position', 'box-sizing', 'width', 'height', 'min-width', 'min-height',
    'max-width', 'max-height', 'padding', 'margin', 'border', 'border-radius',
    'background', 'background-origin', 'background-clip', 'box-shadow', 'overflow',
    'color', 'font-family', 'font-size', 'font-weight', 'font-style', 'line-height',
    'text-align', 'text-shadow', 'text-transform', 'text-decoration', 'letter-spacing',
    'white-space', 'overflow-wrap', 'word-break', 'text-overflow', 'vertical-align',
    'align-items', 'align-content', 'align-self', 'justify-items', 'justify-content',
    'justify-self', 'flex', 'flex-direction', 'flex-wrap', 'gap', 'grid-template-columns',
    'grid-template-rows', 'grid-column', 'grid-row', 'top', 'right', 'bottom', 'left',
    'object-fit', 'object-position', 'filter', 'opacity', 'transform', 'transform-origin',
    'fill', 'stroke', 'stroke-width', '-webkit-line-clamp', '-webkit-box-orient',
  ];

  function captureSource(g) {
    const copy = sourceCard.cloneNode(true);
    const originals = [sourceCard, ...sourceCard.querySelectorAll('*')];
    const clones = [copy, ...copy.querySelectorAll('*')];
    const styles = originals.map(el => {
      const style = getComputedStyle(el);
      return COPY_PROPS.map(name => [name, style.getPropertyValue(name)]);
    });
    clones.forEach((el, i) => {
      el.removeAttribute('id');
      el.removeAttribute('href');
      el.removeAttribute('tabindex');
      el.removeAttribute('role');
      el.removeAttribute('aria-label');
      el.removeAttribute('aria-description');
      el.classList.remove('pp-expand-source');
      for (const [name, value] of styles[i]) if (value) el.style.setProperty(name, value);
      el.style.setProperty('animation', 'none', 'important');
      el.style.setProperty('transition', 'none', 'important');
    });
    copy.querySelectorAll('.pp-best-foil, .pp-best-park-ripple').forEach(el => el.remove());
    Object.assign(copy.style, {
      width: '100%', height: '100%', margin: '0', position: 'relative',
      inset: 'auto', transform: 'none', visibility: 'visible', pointerEvents: 'none',
      // The moving art itself supplies the background and continuous rim.
      // Duplicate only the source content, not a second small framed card.
      background: 'transparent', borderColor: 'transparent', boxShadow: 'none',
    });
    ghost.replaceChildren(copy);
    Object.assign(ghost.style, {
      left: (g.ix - g.borders.left) + 'px', top: (g.iy - g.borders.top) + 'px',
      width: g.src.width + 'px', height: g.src.height + 'px',
    });
  }

  function geometry() {
    const src = sourceCard.getBoundingClientRect();
    const box = panel.getBoundingClientRect();
    const sourceStyle = getComputedStyle(sourceCard);
    const panelStyle = getComputedStyle(panel);
    const panelRadius = panelStyle.borderTopLeftRadius;
    const borders = Object.fromEntries(['top', 'right', 'bottom', 'left'].map(side =>
      [side, parseFloat(panelStyle.getPropertyValue('border-' + side + '-width')) || 0]));
    const inset = (top, right, bottom, left) =>
      [top - borders.top, right - borders.right, bottom - borders.bottom, left - borders.left]
        .map(n => n + 'px').join(' ');
    const dx = src.left + src.width / 2 - (box.left + box.width / 2);
    const dy = src.top + src.height / 2 - (box.top + box.height / 2);
    const ix = Math.max(0, (box.width - src.width) / 2);
    const iy = Math.max(0, (box.height - src.height) / 2);
    const detailNode = scroller.querySelector('.park-card[data-park-key="' + activeKey + '"]');
    const detail = detailNode?.getBoundingClientRect() || box;
    const clip = scroller.getBoundingClientRect();
    // When closing a scrolled card, the visible detail region is the anchor.
    const detailRadius = detailNode ? getComputedStyle(detailNode).borderTopLeftRadius : panelRadius;
    art.style.borderColor = sourceStyle.borderTopColor;
    art.style.borderWidth = sourceStyle.borderTopWidth;
    const artFrames = [
      { inset: inset(iy, ix, iy, ix), borderRadius: sourceStyle.borderTopLeftRadius },
      { inset: inset(Math.max(detail.top, clip.top) - box.top, box.right - detail.right,
          box.bottom - Math.min(detail.bottom, clip.bottom), detail.left - box.left),
        borderRadius: detailRadius },
    ];
    return {
      src, ix, iy, borders, artFrames,
      from: {
        transform: 'translate3d(' + dx + 'px,' + dy + 'px,0)',
        clipPath: 'inset(' + iy + 'px ' + ix + 'px ' + iy + 'px ' + ix + 'px round ' + sourceStyle.borderTopLeftRadius + ')',
      },
      to: { transform: 'translate3d(0px,0px,0)', clipPath: 'inset(0px round ' + panelRadius + ')' },
    };
  }

  // One synchronized timeline for geometry, the original card, art, detail
  // content and backdrop. Reverse those exact frames on closing; no delayed
  // animations that can flash when the user changes direction halfway through.
  function fadeFrames(points, reverse) {
    const frames = points.map(([offset, opacity]) => ({ offset, opacity, easing: FADE_EASE }));
    if (!reverse) return frames;
    return frames.reverse().map(frame => ({ ...frame, offset: 1 - frame.offset }));
  }

  function playMorph(t, closing = false) {
    const g = geometry();
    captureSource(g);
    setMotion(true);
    const duration = closing ? CLOSE_MS : OPEN_MS;
    const morph = { duration, easing: MORPH_EASE, fill: 'both' };
    const fade = (el, points) => el.animate(fadeFrames(points, closing), { duration, fill: 'both' });
    const direction = frames => closing ? [...frames].reverse() : frames;
    const edge = art.style.borderColor;
    let edgeFrames = [
      { offset: 0, borderColor: edge }, { offset: .16, borderColor: edge },
      { offset: .50, borderColor: 'transparent' }, { offset: 1, borderColor: 'transparent' },
    ];
    if (closing) edgeFrames = edgeFrames.reverse().map(frame => ({ ...frame, offset: 1 - frame.offset }));
    anims = [
      panel.animate(direction([g.from, g.to]), morph),
      art.animate(direction(g.artFrames), morph),
      art.animate(edgeFrames, { duration, easing: FADE_EASE, fill: 'both' }),
      fade(art, [[0, 1], [.20, 1], [.78, 0], [1, 0]]),
      fade(ghost, [[0, 1], [.06, 1], [.38, 0], [1, 0]]),
      fade(scroller, [[0, 0], [.20, 0], [.78, 1], [1, 1]]),
      fade(toolbar, [[0, 0], [.38, 0], [.95, 1], [1, 1]]),
      fade(actions, [[0, 0], [.38, 0], [.95, 1], [1, 1]]),
      fade(backdrop, [[0, 0], [1, 1]]),
    ];
    Promise.all(anims.map(animation => animation.finished)).then(() => {
      if (t !== token) return;
      if (closing) finalize(true);
      else settleOpen();
    }).catch(() => {});
  }

  function settleOpen() {
    token += 1;
    cancelAnims();
    ghost?.replaceChildren();
    setMotion(false);
    state = 'open';
  }

  function finalize(focus) {
    token += 1;
    cancelAnims();
    ghost?.replaceChildren();
    setMotion(false);
    const card = sourceCard;
    state = 'closed';
    if (overlay) overlay.hidden = true;
    PPUI.snapshot?.syncExpanded?.();
    restoreGrid();
    document.body.style.overflow = previousOverflow;
    setInert(false);
    if (card) {
      card.classList.remove('pp-expand-source');
      card.setAttribute('aria-expanded', 'false');
      if (focus && card.isConnected) card.focus({ preventScroll: true });
    }
    sourceCard = null;
    activeKey = null;
  }

  function openFor(card) {
    if (state !== 'closed') return;
    const key = card.dataset.park;
    const grid = document.getElementById('parkGrid');
    const live =
      !!grid &&
      !isDataUnavailable() &&
      !!grid.querySelector('.park-card[data-park-key="' + key + '"]');
    if (!live) {
      // No detailed card to show (feed unavailable): keep the old behavior and go to Attractions.
      location.hash = card.getAttribute('href') || '#/park/' + key + '/attractions';
      return;
    }
    build();
    hideLegacy();
    fetchRollingHistory();
    activeKey = key;
    sourceCard = card;
    gridHome = grid.parentNode;
    gridNext = grid.nextSibling;
    scroller.appendChild(grid);
    disableCardClicks();
    overlay.dataset.park = key;
    overlay.style.zIndex = String(overlayZ());
    panel.setAttribute('aria-label', (NAMES[key] || 'Park') + ' details');
    actions.querySelectorAll('.pp-expand-action').forEach((link) => {
      link.setAttribute('href', '#/park/' + key + '/' + link.dataset.target);
    });
    previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    setInert(true);
    card.setAttribute('aria-expanded', 'true');
    card.classList.add('pp-expand-source');
    overlay.hidden = false;
    scroller.scrollTop = 0;
    PPUI.snapshot?.syncExpanded?.();
    token += 1;
    const t = token;
    if (motionOn()) {
      state = 'opening';
      playMorph(t);
    } else {
      state = 'open';
    }
    closeButton.focus({ preventScroll: true });
  }

  function close(options) {
    if (state === 'closed') return;
    const opts = options || {};
    if (opts.immediate || !motionOn()) {
      finalize(!opts.noFocus);
      return;
    }
    if (state === 'closing') return;
    const interrupted = state === 'opening';
    state = 'closing';
    const t = ++token;
    if (!interrupted) return playMorph(t, true);
    // A quick second tap should return from the current frame, never snap fully open.
    const returning = anims.filter(animation => animation.currentTime != null && animation.currentTime > 0);
    if (!returning.length) return finalize(true);
    for (const animation of returning) animation.reverse();
    Promise.allSettled(returning.map(animation => animation.finished)).then(() => {
      if (t === token) finalize(true);
    });
  }

  function revealWeather() {
    const weather = document.getElementById('weatherPanel');
    if (!weather) return;
    weather.open = true;
    weather.scrollIntoView({ behavior: motionOn() ? 'smooth' : 'auto', block: 'start' });
  }

  function openWeather() {
    const key = activeKey;
    if (!key) return;
    const target = '#/park/' + key + '/more';
    close({ immediate: true, noFocus: true });
    if (location.hash === target) {
      revealWeather();
    } else {
      pendingWeather = true;
      location.hash = target;
    }
  }

  document.addEventListener('click', (event) => {
    if (!home || !event.target.closest) return;
    const card = event.target.closest('#ppCompactOverview .pp1b-card[data-park]');
    if (!card || event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    openFor(card);
  });

  document.addEventListener('keydown', (event) => {
    if (state === 'closed') {
      if ((event.key === ' ' || event.key === 'Spacebar') && home && event.target.matches && event.target.matches('.pp1b-card[data-park]')) {
        event.preventDefault();
        openFor(event.target);
      }
      return;
    }
    if (document.querySelector('.modal-overlay.active')) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
    } else if (event.key === 'Tab' && panel) {
      const nodes = [...panel.querySelectorAll(FOCUSABLE)].filter((node) => node.getClientRects().length);
      if (!nodes.length) {
        event.preventDefault();
        panel.focus({ preventScroll: true });
        return;
      }
      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === panel)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  });

  window.addEventListener('hashchange', () => {
    close({ immediate: true, noFocus: true });
    if (pendingWeather) {
      pendingWeather = false;
      requestAnimationFrame(() => requestAnimationFrame(revealWeather));
    }
  });
  window.addEventListener('pagehide', () => close({ immediate: true, noFocus: true }));
  // If motion becomes unavailable mid-transition, settle in the intended
  // end state immediately instead of leaving a half-rendered or inert view.
  function finishWhenMotionStops() {
    if (motionOn()) return;
    if (state === 'opening') settleOpen();
    else if (state === 'closing') finalize(true);
  }
  window.addEventListener('parkpulse:motionchange', finishWhenMotionStops);
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  if (reducedMotion.addEventListener) reducedMotion.addEventListener('change', finishWhenMotionStops);
  else reducedMotion.addListener(finishWhenMotionStops);


  function start() {
    home = document.getElementById('ppCompactOverview');
    if (!home) {
      const waiter = new MutationObserver(() => {
        if (document.getElementById('ppCompactOverview')) {
          waiter.disconnect();
          start();
        }
      });
      waiter.observe(document.body, { childList: true, subtree: true });
      return;
    }
    decorate();
    hideLegacy();
    new MutationObserver(decorate).observe(home, { childList: true, subtree: true });
    const grid = document.getElementById('parkGrid');
    if (grid) {
      new MutationObserver(() => {
        if (state !== 'closed') disableCardClicks();
      }).observe(grid, { childList: true });
    }
  }

  // Opt-in tilt parallax for the artwork: only fetched on touch devices that report motion events.
  // The ?v= value is bumped with park-parallax.js so a phone never keeps running an older cached copy.
  function loadParallax() {
    if (window.ParkPulseParallax || !window.DeviceOrientationEvent || !window.matchMedia('(pointer: coarse)').matches) return;
    const script = document.createElement('script');
    script.src = '/assets/js/park-parallax.js?v=1.3.0';
    script.async = true;
    document.head.appendChild(script);
  }

  window.ParkPulseParkExpand = Object.freeze({
    version: '1.1.0',
    open: (key) => {
      const card = home && home.querySelector('.pp1b-card[data-park="' + key + '"]');
      if (card) openFor(card);
    },
    close: () => close(),
    isOpen: () => state !== 'closed',
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => queueMicrotask(start), { once: true });
  } else {
    queueMicrotask(start);
  }
  loadParallax();
})();
