/* Park Pulse lean-card presentation: Attractions snapshot and Best Park evidence.
   Load after app-shell.js. Uses existing live stats/comparisons without changing ranking or API logic.
   The Overview park-card expansion lives in assets/js/park-expand.js. */
(() => {
  'use strict';

  const SEP = ' \u00b7 ';
  let snap;
  let avgSrc;
  let cmpSrc;
  let metaSrc;
  let head;
  let trend;
  let meta;
  let matchNote;
  let queued = false;
  let ready = false;
  let syncBestGlint;
  const parkSparkles = new WeakMap();
  let detailedWinner = null, detailedSparkles = null, currentBestKey = null;

  function leanSchedule(text) {
    return text.replace(/^Scheduled close/, 'Closes').replace(/\b(\d{1,2}):00 ([AP]M)/g, '$1 $2');
  }

  /* "Today · 9:00 AM EST" becomes "Updated 9:00 AM". */
  function leanFresh(text) {
    const m = text.match(
      /^(Today|Yesterday|[A-Z][a-z]{2} \d{1,2}(?:, \d{4})?) \u00b7 (\d{1,2}:\d{2} [AP]M)(?: ([A-Za-z]{2,5}))?$/,
    );
    if (m) {
      const day = m[1] === 'Today' ? '' : m[1] === 'Yesterday' ? 'yesterday ' : m[1] + ', ';
      const zone = m[3] && !/^E[SD]T$/.test(m[3]) ? ' ' + m[3] : '';
      return 'Updated ' + day + m[2] + zone;
    }
    const ago = text.match(/^Snapshot (\d+) min ago$/);
    if (ago) return 'Updated ' + ago[1] + ' min ago';
    return text === 'older report' ? 'Older report' : text;
  }

  function toneOf(text) {
    const t = text.toLowerCase();
    if (/busier|higher|more crowded|above/.test(t)) return 'busy';
    if (/quieter|lower|lighter|less crowded|below/.test(t)) return 'quiet';
    return 'typical';
  }

  function connect() {
    snap = document.getElementById('ppSelectedParkSnapshot');
    if (!snap) return false;
    const a = snap.querySelector('[data-average]');
    const c = snap.querySelector('[data-comparison]');
    const m = snap.querySelector('[data-meta]');
    if (!a || !c || !m) return false;

    if (!ready) {
      avgSrc = a;
      cmpSrc = c;
      metaSrc = m;
      head = document.createElement('div');
      head.className = 'pp-snap-headline';
      trend = document.createElement('div');
      trend.className = 'pp-snap-trend';
      meta = document.createElement('div');
      meta.className = 'pp-snap-meta';
      const explanation = snap.querySelector('.pp1b-explanation');
      matchNote = document.createElement('p');
      matchNote.className = 'pp-snap-match';
      matchNote.hidden = true;
      if (explanation) explanation.append(matchNote);
      const watcher = new MutationObserver(schedule);
      [a, c, m].forEach((node) => watcher.observe(node, { childList: true, characterData: true, subtree: true }));
      new MutationObserver(schedule).observe(snap, { childList: true });
      snap.classList.add('pp-snap-lean');
      ready = true;
    }
    if (head.previousElementSibling !== avgSrc) avgSrc.after(head);
    if (trend.previousElementSibling !== cmpSrc) cmpSrc.after(trend);
    if (meta.previousElementSibling !== metaSrc) metaSrc.after(meta);
    return true;
  }

  function setText(node, value) {
    if (node && node.textContent !== value) node.textContent = value;
  }

  function relativeWait(pct) {
    if (pct === 0) return 'At usual levels';
    return Math.abs(pct) + '% ' + (pct < 0 ? 'below' : 'above') + ' usual';
  }

  function closingContext(key, park) {
    const hours = normalizeHours(park.hours);
    if (!hours || hours.day !== curveET(new Date()).day) return 'Today\u2019s closing time unverified';
    const match = String(hours.close).match(/^(\d{1,2}):(\d{2})$/);
    if (!match || Number(match[1]) > 47 || Number(match[2]) > 59) return 'Today\u2019s closing time unverified';
    const now = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/New_York' }));
    const remaining = Number(match[1]) * 60 + Number(match[2]) - now.getHours() * 60 - now.getMinutes();
    const phase = getParkPhase(key, park);
    if (remaining <= 0 || phase.isSpecialEvent || phase.clearingQueues) return 'Regular hours ended; check event/admission details';
    const h = Math.floor(remaining / 60), m = remaining % 60;
    const left = [h ? h + 'h' : '', m ? m + 'm' : ''].filter(Boolean).join(' ');
    return 'Closes ' + fmtClock(hours.close).replace(':00 ', ' ') + ' ET' + SEP + left + ' left';
  }

  // Keep the reveal state on the banner, not on the contents that live updates replace.
  function watchBestGlint(banner, sparkleOnly = false, detail = false) {
    if (!window.IntersectionObserver) return;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    const dockClearance = 66;
    const foil = document.createElement('span');
    foil.className = detail ? 'pp-best-foil pp-best-detail-sparkles' :
      sparkleOnly ? 'pp-best-foil pp-best-park-sparkles' : 'pp-best-foil';
    foil.setAttribute('aria-hidden', 'true');
    foil.innerHTML = '<svg class="pp-best-star" viewBox="0 0 20 20" focusable="false"><path d="M10 .8 12.2 7.8 19.2 10 12.2 12.2 10 19.2 7.8 12.2 .8 10 7.8 7.8Z"/></svg>';
    const stars = [foil.firstElementChild];
    while (stars.length < 3) {
      const star = stars[0].cloneNode(true);
      foil.append(star);
      stars.push(star);
    }
    const ripple = sparkleOnly && !detail ? window.ParkPulseParkRipple?.mount(banner) : null;
    let lastStar;
    let live = false, visible = false, swept = false;
    let wasExpanded, toggleSweep = false;
    let sweepTimer = null, starTimer = null;

    const motionAllowed = () => {
      if (!live || !foil.isConnected || banner.hidden || document.hidden || reduced.matches ||
          window.ParkPulseMotion?.enabled === false || document.body.dataset.ppView !== 'overview') return false;
      const overlay = document.getElementById('ppParkExpand');
      const expanded = !!overlay && !overlay.hidden;
      return detail ? expanded && overlay.contains(banner) && overlay.dataset.motion !== 'run' &&
        !document.querySelector('.modal-overlay.active') : !expanded;
    };
    const canGlint = () => visible && motionAllowed();

    function canSweep() {
      if (sparkleOnly || !motionAllowed()) return false;
      if (visible) return true;
      if (!toggleSweep) return false;
      // On a short screen the body can extend below the dock as the card opens.
      const header = banner.querySelector('.pp-best-toggle')?.getBoundingClientRect();
      return !!header?.height && header.bottom > 0 && header.top < innerHeight - dockClearance;
    }

    function scheduleSweep(delay, onToggle = false) {
      clearTimeout(sweepTimer);
      foil.classList.remove('is-sweeping');
      toggleSweep = onToggle;
      sweepTimer = setTimeout(() => {
        sweepTimer = null;
        if (canSweep()) {
          swept = true;
          foil.classList.add('is-sweeping');
        } else {
          toggleSweep = false;
        }
      }, delay);
    }

    function scheduleSparkles(afterGlint = false) {
      if (starTimer !== null || foil.classList.contains('is-glinting')) return;
      starTimer = setTimeout(() => {
        starTimer = null;
        if (!canGlint()) return;
        // When the detailed card scrolls, place the edge sparkles on the
        // visible part of that card (no floating effects over the dialog).
        const box = detail ? banner.getBoundingClientRect() : null;
        const clip = detail ? banner.closest('.pp-expand-scroll')?.getBoundingClientRect() : null;
        const top = box && clip ? Math.max(box.top, clip.top, 0) : null;
        const bottom = box && clip ? Math.min(box.bottom, clip.bottom, innerHeight) : null;
        const edges = [0, 1, 2, 3].filter(side => !box || !clip || side > 1 ||
          (side === 0 ? box.top + 5 >= top : box.bottom - 5 <= bottom));
        const count = 1 + Math.floor(Math.random() * Math.min(stars.length, edges.length));
        stars.forEach((star, index) => {
          star.classList.toggle('is-lit', index < count);
          if (index >= count) return;
          // Different edges keep the stars apart, even on a compact card.
          const [side] = edges.splice(Math.floor(Math.random() * edges.length), 1);
          let along = 22 + Math.random() * 56;
          if (box && clip && side > 1 && bottom - top >= 16) {
            along = 100 * (top - box.top + 8 + Math.random() * (bottom - top - 16)) / box.height;
          }
          const position = along.toFixed(1) + '%';
          star.style.left = side < 2 ? position : side === 2 ? '5px' : 'calc(100% - 5px)';
          star.style.top = side > 1 ? position : side === 0 ? '5px' : 'calc(100% - 5px)';
          star.style.setProperty('--pp-best-star-size', (10 + Math.random() * 3).toFixed(1) + 'px');
          star.style.setProperty('--pp-best-star-delay', (index * 110) + 'ms');
        });
        lastStar = stars[count - 1];
        foil.classList.add('is-glinting');
      }, afterGlint ? 950 + Math.random() * 950 : 1450 + Math.random() * 500);
    }

    function sync() {
      ripple?.sync(canGlint());
      if (!canSweep()) {
        clearTimeout(sweepTimer);
        sweepTimer = null;
        toggleSweep = false;
        foil.classList.remove('is-sweeping');
      } else if (!swept && sweepTimer === null) {
        scheduleSweep(500);
      }
      if (canGlint()) {
        scheduleSparkles();
      } else {
        clearTimeout(starTimer);
        starTimer = null;
        foil.classList.remove('is-glinting');
      }
    }

    foil.addEventListener('animationend', (event) => {
      if (event.animationName === 'ppBestMetalSweep') {
        toggleSweep = false;
        foil.classList.remove('is-sweeping');
      }
      if (event.animationName === 'ppBestEdgeGlint' && event.target === lastStar) {
        foil.classList.remove('is-glinting');
        if (canGlint()) scheduleSparkles(true);
      }
    });
    const threshold = detail ? .15 : .55;
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        visible = entry.isIntersecting && entry.intersectionRatio >= threshold;
        if (!entry.isIntersecting || entry.intersectionRatio < .2) swept = false;
      }
      sync();
    }, { threshold: [0, .15, .2, .55], rootMargin: detail ? '0px' : '0px 0px -' + dockClearance + 'px 0px' });
    observer.observe(banner);
    window.addEventListener('parkpulse:motionchange', sync);
    reduced.addEventListener('change', sync);
    document.addEventListener('visibilitychange', sync);

    const update = (hasLivePick, expanded) => {
      const toggled = !sparkleOnly && live && hasLivePick && wasExpanded !== expanded;
      live = hasLivePick;
      wasExpanded = expanded;
      if (live && foil.parentElement !== banner) {
        // Don't restart a CSS animation if a feed update replaced the card body.
        foil.classList.remove('is-sweeping', 'is-glinting');
        banner.append(foil);
      }
      // Let the panel start to move before the highlight travels across it.
      if (toggled && motionAllowed()) scheduleSweep(90, true);
      sync();
      if (sparkleOnly && !live) foil.remove();
    };
    // Detailed cards are recreated on live refresh. Unsubscribe discarded
    // nodes, unlike the persistent banner and four persistent overview tiles.
    update.destroy = () => {
      live = false;
      sync();
      observer.disconnect();
      window.removeEventListener('parkpulse:motionchange', sync);
      reduced.removeEventListener('change', sync);
      document.removeEventListener('visibilitychange', sync);
      foil.remove();
    };
    return update;
  }

  // Use the same winning row as the gold recommendation below. This is only
  // presentation: no second ranking or change to the existing park cards.
  function syncBestParkOutline(key) {
    currentBestKey = key;
    const overlay = document.getElementById('ppParkExpand');
    const expanded = !!overlay && !overlay.hidden;
    document.querySelectorAll('#ppCompactOverview .pp1b-card[data-park]').forEach(card => {
      const selected = card.dataset.park === key;
      card.classList.toggle('pp-best-park-outline', selected);
      if (selected) card.setAttribute('aria-description', 'Best Park Right Now');
      else card.removeAttribute('aria-description');
      if (selected && !parkSparkles.has(card)) parkSparkles.set(card, watchBestGlint(card, true));
      parkSparkles.get(card)?.(selected && !expanded);
    });

    // Only the actual detailed recommended park gets the border. Its modal
    // shell and all other park cards keep their original art and styling.
    const detail = expanded && key && overlay.dataset.park === key
      ? overlay.querySelector('#parkGrid .park-card[data-park-key="' + key + '"]') : null;
    if (detail !== detailedWinner) {
      detailedSparkles?.destroy();
      detailedWinner?.classList.remove('pp-best-detail-outline');
      detailedWinner?.removeAttribute('aria-description');
      detailedWinner = detail;
      detailedSparkles = detail ? watchBestGlint(detail, true, true) : null;
      detail?.classList.add('pp-best-detail-outline');
      detail?.setAttribute('aria-description', 'Best Park Right Now');
    }
    detailedSparkles?.(true);
  }

  /* Enhance the existing collapsible card after app-shell mounts it. No global function wrapping. */
  function renderBestEvidence() {
    const banner = document.getElementById('bestParkBanner');
    const inner = banner?.querySelector('.pp-best-more-inner');
    if (!inner || isDataUnavailable()) {
      syncBestGlint?.(false);
      syncBestParkOutline(null);
      return;
    }
    const rows = PARK_ORDER.map((key) => ({ key, park: parkData.parks[key] }))
      .filter((row) => row.park)
      .map((row) => ({ ...row, comp: getParkComparison(row.key, row.park) }))
      .filter((row) => row.comp.status === 'ready' && Number.isFinite(row.comp.pctDiff))
      .sort((a, b) => a.comp.pctDiff - b.comp.pctDiff);
    if (!rows.length) {
      delete banner.dataset.bestPark;
      syncBestGlint?.(false);
      syncBestParkOutline(null);
      return;
    }
    const best = rows[0], runner = rows[1];
    const stamp = Date.parse(parkData.updated_at), now = Date.now();
    const known = Number.isFinite(stamp) && stamp <= now + 60000;
    const age = known ? Math.max(0, Math.floor((now - stamp) / 60000)) : null;
    const olderDay = known && curveET(new Date(stamp)).day !== curveET(new Date(now)).day;
    const delayed = !known || olderDay || age > STALE_THRESHOLD_MINUTES;
    syncBestParkOutline(delayed || banner.hidden ? null : best.key);
    let badge = banner.querySelector('.pp-best-assisted');
    if (!badge) {
      badge = document.createElement('span');
      badge.className = 'pp-best-assisted';
      badge.textContent = '✦ AI-assisted';
      banner.querySelector('.pp-best-label').append(badge);
    }
    let body = inner.querySelector('.pp-best-evidence');
    if (!body) {
      body = document.createElement('div');
      body.className = 'pp-best-evidence';
      body.innerHTML = '<p class="pp-best-reason"></p><dl class="pp-best-facts"><div data-best-runner-row><dt data-best-runner-label>Next closest</dt><dd data-best-runner></dd></div></dl><p class="pp-best-hours"></p><a class="pp-best-link"></a>';
      inner.replaceChildren(body);
    }
    banner.classList.add('pp-best-evidence-card');
    syncBestGlint?.(!delayed, inner.parentElement.dataset.open === 'true');
    if (banner.dataset.bestPark !== best.key) banner.dataset.bestPark = best.key;
    const title = banner.querySelector('.best-park-title');
    const shortName = best.park.name.replace(/^Disney['’]s /, '');
    if (title.textContent !== best.park.name || !title.dataset.formatted) {
      const prefix = document.createElement('span');
      prefix.className = 'pp-best-prefix';
      prefix.textContent = best.park.name.slice(0, -shortName.length);
      title.replaceChildren(prefix, shortName);
      title.dataset.formatted = 'true';
    }
    setText(banner.querySelector('.best-park-eyebrow'), delayed ? 'Best Park \u00b7 Last Available Report' : 'Best Park Right Now');
    const reason = body.querySelector('.pp-best-reason');
    const open = inner.parentElement.dataset.open === 'true' && banner.getClientRects().length > 0;
    const insight = window.PulseInsights?.overview(rows, delayed, open, schedule);
    const text = insight?.text || relativeWait(best.comp.pctDiff);
    if (reason.textContent !== text) {
      const animate = open && reason.textContent && window.ParkPulseMotion?.enabled &&
        !matchMedia('(prefers-reduced-motion: reduce)').matches;
      const visible = open && reason.textContent && banner.getBoundingClientRect().bottom <= innerHeight;
      setText(reason, text);
      if (visible) requestAnimationFrame(() => inner.parentElement?.dispatchEvent(new Event('parkpulse:insightresize')));
      if (animate) reason.animate([{ opacity: .4 }, { opacity: 1 }], { duration: 200 });
    }
    badge.hidden = !open || !insight?.assisted;
    body.querySelector('[data-best-runner-row]').hidden = !runner;
    if (runner) {
      setText(body.querySelector('[data-best-runner-label]'), runner.comp.pctDiff === best.comp.pctDiff ? 'Also tied' : 'Next closest');
      setText(body.querySelector('[data-best-runner]'), runner.park.name + SEP + relativeWait(runner.comp.pctDiff));
    }
    setText(body.querySelector('.pp-best-hours'), closingContext(best.key, best.park));
    const link = body.querySelector('.pp-best-link');
    const href = '#/park/' + best.key + '/trends';
    if (link.getAttribute('href') !== href) link.setAttribute('href', href);
    link.setAttribute('aria-label', 'See ' + best.park.name + ' wait trends');
    setText(link, shortName + ' wait trends\u00a0→');
  }

  function render() {
    queued = false;
    renderBestEvidence();
    if (!connect()) return;
    const avg = avgSrc.textContent.trim();
    const i = avg.indexOf(SEP);
    const value = i < 0 ? avg : avg.slice(0, i);
    const label = i < 0 ? '' : avg.slice(i + SEP.length);
    const strong = document.createElement('strong');
    strong.textContent = value;
    const tail = label === 'Average posted wait' ? ' avg wait' : label ? SEP + label : '';
    head.replaceChildren(strong, document.createTextNode(tail));
    const cmp = cmpSrc.textContent.trim();
    const mm = cmp.match(/^(.*?) \u00b7 matched (\d+)\/(\d+) qualifying attractions$/);
    const phrase = mm ? mm[1] : cmp;
    trend.replaceChildren();
    if (phrase) {
      if (/unavailable/i.test(phrase)) {
        const note = document.createElement('span');
        note.className = 'pp-snap-muted';
        note.textContent = phrase;
        trend.append(note);
      } else {
        const pill = document.createElement('span');
        pill.className = 'pp-pill';
        pill.dataset.tone = toneOf(phrase);
        pill.textContent = phrase;
        trend.append(pill);
      }
    }
    if (mm) {
      matchNote.textContent = 'This comparison covers ' + mm[2] + ' of ' + mm[3] + ' qualifying attractions.';
      matchNote.hidden = false;
    } else {
      matchNote.hidden = true;
    }
    const mt = metaSrc.textContent.trim();
    const j = mt.indexOf(SEP);
    const schedule = j < 0 ? mt : mt.slice(0, j);
    const fresh = j < 0 ? '' : mt.slice(j + SEP.length);
    meta.textContent = [leanSchedule(schedule), fresh && leanFresh(fresh)].filter(Boolean).join(SEP);
  }

  function schedule() {
    if (queued) return;
    queued = true;
    queueMicrotask(render);
  }

  function start() {
    const banner = document.getElementById('bestParkBanner');
    if (banner) {
      syncBestGlint = watchBestGlint(banner);
      new MutationObserver(schedule).observe(banner, {
        childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ['data-open'],
      });
    }
    const grid = document.getElementById('parkGrid');
    if (grid) new MutationObserver(schedule).observe(grid, { childList: true });
    const watchExpanded = () => {
      const overlay = document.getElementById('ppParkExpand');
      if (!overlay) return false;
      new MutationObserver(schedule).observe(overlay, {
        attributes: true, attributeFilter: ['hidden', 'data-park', 'data-motion', 'data-transition'],
      });
      schedule();
      return true;
    };
    if (!watchExpanded()) {
      const waiter = new MutationObserver(() => { if (watchExpanded()) waiter.disconnect(); });
      waiter.observe(document.body, { childList: true });
    }
    // Nested wait-trend and closure dialogs obscure the expanded card.
    const nestedModalWatcher = new MutationObserver(schedule);
    document.querySelectorAll('.modal-overlay').forEach(modal =>
      nestedModalWatcher.observe(modal, { attributes: true, attributeFilter: ['class', 'hidden'] }));
    window.addEventListener('parkpulse:voicechange', schedule);
    PPUI.snapshot = {
      schedule,
      // The opening animation reads geometry synchronously. Paint the latest
      // already-verified winner before measuring its destination card.
      syncExpanded() {
        syncBestParkOutline(currentBestKey);
        const expanded = document.querySelector('#bestParkBanner .pp-best-more')?.dataset.open === 'true';
        syncBestGlint?.(!!currentBestKey, expanded);
      },
    };
    if (connect()) {
      render();
    } else {
      const waiter = new MutationObserver(() => {
        if (connect()) {
          waiter.disconnect();
          render();
        }
      });
      waiter.observe(document.body, { childList: true, subtree: true });
    }
    window.addEventListener('hashchange', schedule);
    window.addEventListener('pageshow', schedule);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => queueMicrotask(start), { once: true });
  } else {
    queueMicrotask(start);
  }
})();
