/* Park Pulse navigation: hash routes, content panes and the five-tab bottom dock.
   Owns PPUI.navigation. Loads after history.js and before app-shell.js.
   Tab order below is also the slide direction between panes.
   The header shows park picker buttons on Attractions, Trends, and More. The hidden park
   select stays in the DOM as the single source of the selected park for older code.
   Trends includes the current day and the History view. The History view keeps its existing links. */
(() => {
  'use strict';

  const PARKS = {
    magic_kingdom: 'Magic Kingdom',
    epcot: 'EPCOT',
    hollywood_studios: 'Hollywood Studios',
    animal_kingdom: 'Animal Kingdom',
  };

  const PARK_ICONS = {
    magic_kingdom: 'MKEmoji_1_1023x1023.png',
    epcot: 'EPCOTEmoji_1_1023x1023.png',
    hollywood_studios: 'HSEmoji_1_1023x1023.png',
    animal_kingdom: 'AKEmoji_1_1023x1022.png',
  };

  const TABS = [
    {
      view: 'attractions',
      label: 'Attractions',
      icon: '<path d="M4 5h16v4a3 3 0 0 0 0 6v4H4v-4a3 3 0 0 0 0-6Z"/><path d="M14 5v3m0 3v2m0 3v3"/>',
    },
    {
      view: 'trends',
      label: 'Trends',
      icon: '<path d="M4 20V4m0 16h16M8 15l4-5 4 2 5-7"/>',
    },
    {
      view: 'overview',
      label: 'Pulse',
      center: true,
      icon: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
    },
    {
      view: 'compare',
      label: 'Compare',
      icon: '<path d="M12 3v17M7 21h10M4 7h16M6 7l-3 6h6L6 7Zm12 0-3 6h6l-3-6Z"/>'
    },
    {
      view: 'more',
      label: 'More',
      dots: true,
      icon: '<circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/>',
    },
  ];

  const VIEWS = TABS.map((tab) => tab.view);
  const ROUTES = [...VIEWS, 'history'];
  const PARK_VIEWS = ROUTES.filter((view) => !['overview', 'compare'].includes(view));
  const NEEDS_PARK = ['attractions', 'trends', 'history'];
  const SIMPLE_ROUTE = new RegExp(`^#/(${ROUTES.join('|')})$`);
  const PARK_ROUTE = new RegExp(`^#/park/([a-z_]+)/(${PARK_VIEWS.join('|')})$`);
  const SLIDE_MS = 240;
  const SLIDE_PX = 28;
  const SLIDE_EASING = 'cubic-bezier(.22,.61,.36,1)';

  const panes = {};
  let current = { view: 'overview', park: null };
  let chosenPark = null;
  let applying = false;
  let routed = false;
  let slide = null;
  let nav;
  let indicator;
  let indicatorGeometry;
  let pulseHandoffFrame = 0;
  let dockRipple;
  let parkSelect;
  let parksGroup;
  let picker;
  let unavailable;
  let content;
  let ridesPanel;
  let chartPanel;
  let historyPanel;
  let weeklyCard;
  let trendsSwitch;
  let trendsIndicator;
  let trendsIndicatorAnimation;
  let trendsContent;
  let trendsTransition;
  let routeFrame = 0;
  let parkCarousels = {};

  const validPark = (key) => Object.prototype.hasOwnProperty.call(PARKS, key);
  const parkAvailable = (key) => !parkData?.unavailable && !!parkData?.parks?.[key];
  const paneView = (view) => view === 'history' ? 'trends' : view;
  const routeKey = (route) => `${route.view}|${route.park || ''}`;

  function parseRoute(hash) {
    if (hash.startsWith('#/compare?')) return { view: 'compare', park: null };
    const simple = hash.match(SIMPLE_ROUTE);
    if (simple) return { view: simple[1], park: null };

    const selected = hash.match(PARK_ROUTE);
    if (selected && validPark(selected[1])) return { view: selected[2], park: selected[1] };

    return { view: 'overview', park: null };
  }

  function routeURL(view, park) {
    if (view === 'overview') return '#/overview';
    if (view === 'compare') return PPUI.parkCompare?.route?.() || '#/compare';
    return validPark(park) ? `#/park/${park}/${view}` : `#/${view}`;
  }

  function navigate(view, park, replace = false) {
    const url = routeURL(view, park);

    if (replace || location.hash === url) {
      history.replaceState(history.state, '', url);
      applyRoute(parseRoute(url));
    } else {
      location.hash = url;
    }
  }

  function move(node, destination) {
    if (node) destination.appendChild(node);
  }

  function closeOpenDetails() {
    if (document.getElementById('rideModalOverlay')?.classList.contains('active')) closeRideModal(false);
    if (document.getElementById('hmModalOverlay')?.classList.contains('active')) closeHeatmapRideModal(false);
    if (document.getElementById('closureModalOverlay')?.classList.contains('active')) closeClosureModal();
    if (document.getElementById('parkWaitModalOverlay')?.classList.contains('active')) closeParkWaitModal();
  }

  function motionOn() {
    return window.ParkPulseMotion
      ? window.ParkPulseMotion.enabled
      : !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  /* ---- Pane slide ---- */

  function endSlide() {
    if (!slide) return;
    const { anims, outgoing } = slide;
    slide = null;
    anims.forEach((a) => a.cancel());
    outgoing.classList.remove('pp-pane-leaving');
    outgoing.inert = false;
    outgoing.hidden = outgoing !== panes[paneView(current.view)];
    content.classList.remove('pp-panes-sliding');
  }

  function showPane(nextRoute, previousRoute) {
    endSlide();
    const nextView = paneView(nextRoute);
    const previousView = paneView(previousRoute);
    document.body.dataset.ppView = nextView;

    for (const [view, pane] of Object.entries(panes)) pane.hidden = view !== nextView;

    const incoming = panes[nextView];
    const outgoing = panes[previousView];
    const animate =
      routed &&
      previousView !== nextView &&
      incoming &&
      outgoing &&
      typeof incoming.animate === 'function' &&
      motionOn();

    routed = true;
    if (!animate) return;

    const dir = VIEWS.indexOf(nextView) > VIEWS.indexOf(previousView) ? 1 : -1;
    outgoing.hidden = false;
    outgoing.inert = true;
    outgoing.classList.add('pp-pane-leaving');
    content.classList.add('pp-panes-sliding');

    const timing = { duration: SLIDE_MS, easing: SLIDE_EASING, fill: 'forwards' };
    const anims = [
      outgoing.animate(
        [
          { opacity: 1, transform: 'translateX(0)' },
          { opacity: 0, transform: `translateX(${-dir * SLIDE_PX}px)` },
        ],
        timing,
      ),
      incoming.animate(
        [
          { opacity: 0, transform: `translateX(${dir * SLIDE_PX}px)` },
          { opacity: 1, transform: 'translateX(0)' },
        ],
        timing,
      ),
    ];
    const mine = { anims, outgoing };
    slide = mine;
    Promise.all(anims.map((a) => a.finished))
      .then(() => {
        if (slide === mine) endSlide();
      })
      .catch(() => {});
  }

  function clearTrendsTransition() {
    trendsTransition = null;
    const root = document.documentElement;
    if (paneView(current.view) === 'trends') moveTrendsIndicator(current.view);
    root.classList.remove('pp-trends-transition');
    root.style.removeProperty('--pp-trends-offset');
    root.style.removeProperty('--pp-trends-duration');
    root.style.removeProperty('--pp-trends-easing');
  }

  function transitionTrends(next) {
    const root = document.documentElement;
    root.classList.add('pp-trends-transition');
    root.style.setProperty('--pp-trends-offset', next.view === 'history' ? '100%' : '-100%');
    root.style.setProperty('--pp-trends-duration', SLIDE_MS + 'ms');
    root.style.setProperty('--pp-trends-easing', SLIDE_EASING);

    // Today and History share the heatmap. The browser snapshots the original
    // pane before routing moves that table, while the view switch stays live.
    const transition = document.startViewTransition(() => {
      if (trendsTransition === transition) renderRoute(next, true, true);
    });
    trendsTransition = transition;
    transition.ready.then(() => {
      if (trendsTransition === transition) moveTrendsIndicator(next.view);
    }, () => {});
    const finish = () => {
      if (trendsTransition === transition) clearTrendsTransition();
    };
    transition.finished.then(finish, finish);
  }

  function moveTrendsIndicator(view) {
    const previous = trendsSwitch.dataset.view;
    if (previous === view) return;

    const position = (mode) => mode === 'history' ? 'translateX(calc(100% + 4px))' : 'translateX(0)';
    const start = trendsIndicatorAnimation?.playState === 'running'
      ? getComputedStyle(trendsIndicator).transform
      : position(previous);
    trendsIndicatorAnimation?.cancel();
    trendsSwitch.dataset.view = view;

    if (previous && !panes.trends.hidden && motionOn() && typeof trendsIndicator.animate === 'function') {
      trendsIndicatorAnimation = trendsIndicator.animate(
        [{ transform: start }, { transform: position(view) }],
        { duration: SLIDE_MS, easing: SLIDE_EASING },
      );
    }
  }

  function buildTrendsSwitch() {
    trendsSwitch = document.createElement('nav');
    trendsSwitch.className = 'pp-trends-switch';
    trendsSwitch.setAttribute('aria-label', 'Trends views');
    trendsSwitch.innerHTML =
      '<span class="pp-trends-indicator" aria-hidden="true"></span>' +
      '<a data-trends-view="trends" href="#/trends">Today</a>' +
      '<a data-trends-view="history" href="#/history">History</a>';
    trendsIndicator = trendsSwitch.firstElementChild;
    panes.trends.prepend(trendsSwitch);
  }

  /* The weekly view (Last 7 days and By day of week) is built by history.js inside a collapsed section of the
     monthly card. It is moved, not copied, into its own card so every id and listener keeps working. The
     collapsed section stays in place but hidden. This also adds the unit label to the monthly card, where the
     Recent 7 days button used to be (that button is hidden by CSS and left in the DOM because history.js still
     binds it). Safe to call repeatedly; it does nothing until history.js has built its markup. */
  function ensureWeeklyCard() {
    if (weeklyCard) return true;

    const host = document.getElementById('ppHistoryHost');
    const body = document.getElementById('ppLegacyBody');
    const patterns = document.getElementById('ppLegacyPatterns');
    if (!host || !body || !patterns) return false;

    const actions = host.querySelector('.pp-history-actions');
    if (actions && !actions.querySelector('.pp-history-unit')) {
      const unit = document.createElement('span');
      unit.className = 'pp-history-unit';
      unit.textContent = 'Average daily wait, in minutes';
      actions.prepend(unit);
    }

    weeklyCard = document.createElement('section');
    weeklyCard.id = 'ppWeeklyCard';
    weeklyCard.className = 'panel pp-weekly-card';
    weeklyCard.setAttribute('aria-labelledby', 'ppWeeklyTitle');
    weeklyCard.hidden = true;

    const header = document.createElement('div');
    header.className = 'panel-header';
    const title = document.createElement('h2');
    title.id = 'ppWeeklyTitle';
    title.textContent = 'Weekly Patterns';
    header.appendChild(title);

    weeklyCard.append(header, body);
    patterns.hidden = true;
    return true;
  }

  /* ---- Dock ---- */

  function setPulseReady(ready) {
    cancelAnimationFrame(pulseHandoffFrame);
    pulseHandoffFrame = 0;
    nav?.classList.toggle('pp-pulse-ready', ready);
    syncDockRipple();
  }

  function handoffToPulse(icon) {
    setPulseReady(false);
    const started = performance.now();
    function check(now) {
      if (indicator.dataset.target !== 'overview') return;
      const outline = indicator.getBoundingClientRect();
      const logo = icon.getBoundingClientRect();
      const distance = Math.hypot(
        outline.left + outline.width / 2 - logo.left - logo.width / 2,
        outline.top + outline.height / 2 - logo.top - logo.height / 2
      );
      // Match the expanding circle to the rim, not a fixed delay. A distant
      // tab lights the orbit later than a neighboring one at the same speed.
      const nearRim = distance <= 1.5 &&
        Math.abs(outline.width - logo.width - 4) <= 1 &&
        Math.abs(outline.height - logo.height - 4) <= 1 &&
        Math.abs(parseFloat(getComputedStyle(indicator).borderTopLeftRadius) - (logo.width + 4) / 2) <= 1;
      const settled = now - started >= 420 && !indicator.getAnimations().some(
        animation => animation.transitionProperty === 'transform' && animation.playState === 'running'
      );
      if (!motionOn() || nearRim || settled) {
        setPulseReady(true);
      } else {
        pulseHandoffFrame = requestAnimationFrame(check);
      }
    }
    pulseHandoffFrame = requestAnimationFrame(check);
  }

  function placeIndicator(animate) {
    if (!nav || !indicator) return;

    const active = nav.querySelector('a[aria-current="page"]');
    if (!active) {
      indicator.classList.remove('anim', 'on');
      delete indicator.dataset.target;
      indicatorGeometry = null;
      setPulseReady(false);
      return;
    }

    const dock = nav.getBoundingClientRect();
    const rect = active.getBoundingClientRect();
    if (!rect.width) return;

    const pulse = active.classList.contains('pp-tab-center');
    const icon = pulse ? active.querySelector('.pp-tab-icon') : null;
    // Use layout geometry rather than the momentary pressed/pop transform.
    // The 2px outer edge matches the logo's independent static rim.
    const edge = 2;
    const width = icon ? icon.offsetWidth + edge * 2 : rect.width;
    const height = icon ? icon.offsetHeight + edge * 2 : rect.height;
    const left = icon ? rect.left + (rect.width - width) / 2 : rect.left;
    const top = icon ? rect.top + active.clientTop + icon.offsetTop - edge : rect.top;
    const geometry = {
      width: `${width}px`,
      height: `${height}px`,
      borderRadius: pulse ? `${Math.min(width, height) / 2}px` : '18px',
      transform: `translate(${left - dock.left - nav.clientLeft}px, ${top - dock.top - nav.clientTop}px)`,
    };
    const target = active.dataset.tab;
    const geometryKey = JSON.stringify(geometry);
    const changed = indicator.dataset.target !== target || indicatorGeometry !== geometryKey;
    // A live report or ResizeObserver may remeasure during a transition.
    // Leave an unchanged destination alone so it cannot interrupt the morph.
    if (!motionOn()) {
      indicator.classList.remove('anim');
      setPulseReady(pulse);
    }
    if (!changed) return;

    const glide = !!animate && motionOn() && !!indicator.dataset.target;
    indicator.classList.toggle('anim', glide);
    indicator.classList.toggle('pulse-target', pulse);
    indicator.classList.toggle('on', !pulse);
    Object.assign(indicator.style, geometry);
    indicator.dataset.target = target;
    indicatorGeometry = geometryKey;
    if (!pulse) setPulseReady(false);
    else if (!glide || document.hidden) setPulseReady(true);
    else if (!nav.classList.contains('pp-pulse-ready')) handoffToPulse(icon);
  }

  function measureDock() {
    document.documentElement.style.setProperty('--pp-bottom', `${Math.ceil(nav.getBoundingClientRect().height)}px`);
  }

  function buildDock() {
    nav = document.createElement('nav');
    nav.id = 'ppNavigation';
    nav.className = 'pp-dock';
    nav.setAttribute('aria-label', 'Main navigation');

    indicator = document.createElement('span');
    indicator.className = 'pp-dock-ind';
    indicator.setAttribute('aria-hidden', 'true');
    nav.appendChild(indicator);

    for (const tab of TABS) {
      const link = document.createElement('a');
      link.className = tab.center ? 'pp-tab pp-tab-center' : 'pp-tab';
      link.dataset.tab = tab.view;
      link.innerHTML =
        '<span class="pp-tab-icon"><svg class="pp-ico' + (tab.dots ? ' pp-ico-fill' : '') +
        '" viewBox="0 0 24 24" aria-hidden="true" focusable="false">' + tab.icon + '</svg></span>' +
        '<span class="pp-tab-label">' + tab.label + '</span>';

      if (tab.center) dockRipple = window.ParkPulseDockRipple?.mount(link.querySelector('.pp-tab-icon'));

      link.addEventListener('click', (event) => {
        if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;

        event.preventDefault();

        if (tab.center && current.view === 'overview' && motionOn()) {
          link.classList.remove('pp-pop');
          void link.offsetWidth;
          link.classList.add('pp-pop');
        }

        navigate(tab.view, chosenPark);
      });

      nav.appendChild(link);
    }
  }

  /* ---- Routing ---- */

  function syncDockRipple() {
    dockRipple?.sync(current.view === 'overview' && nav?.classList.contains('pp-pulse-ready') && motionOn() && !document.hidden);
  }

  function updateNavigation() {
    nav.querySelectorAll('[data-tab]').forEach((link) => {
      const view = link.dataset.tab;
      link.href = routeURL(view, chosenPark);

      if (view === paneView(current.view)) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    });

    if (!trendsTransition && paneView(current.view) === 'trends') moveTrendsIndicator(current.view);
    trendsSwitch.querySelectorAll('a').forEach((link) => {
      const view = link.dataset.trendsView;
      link.href = routeURL(view, current.park || chosenPark);
      if (view === current.view) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    });

    parkSelect.value = current.park || chosenPark || '';
    const showParkControls = !['overview', 'compare'].includes(current.view);
    parkSelect.parentElement.hidden = !showParkControls;

    // Mark the selected park on views with header park controls.
    const activePark = current.park || chosenPark;
    parksGroup.hidden = !showParkControls;
    parksGroup.parentElement.hidden = !showParkControls;
    parksGroup.querySelectorAll('button').forEach((button) => {
      button.setAttribute('aria-pressed', String(button.dataset.parkKey === activePark));
    });

    const needsPark = NEEDS_PARK.includes(current.view);
    const requiresChoice = needsPark && !current.park;

    picker.hidden = !requiresChoice;
    const pane = panes[paneView(current.view)];
    const firstPanel = parkCarousels[paneView(current.view)]?.deck || pane.firstElementChild;
    if (requiresChoice) pane.insertBefore(picker, firstPanel);

    const missingReport = needsPark && !!current.park && !parkAvailable(current.park);

    unavailable.hidden = !missingReport;
    if (missingReport) {
      pane.insertBefore(unavailable, firstPanel);
      unavailable.textContent =
        `${PARKS[current.park]} reports are unavailable. ` +
        'No current waits or operating status are assumed.';
    }

    const blocked = requiresChoice || missingReport;

    ridesPanel.hidden = current.view !== 'attractions' || blocked;
    chartPanel.hidden = current.view !== 'trends' || blocked;
    historyPanel.hidden = !['trends', 'history'].includes(current.view) || blocked;

    // Weekly Patterns sits below the calendar in Trends → History.
    if (ensureWeeklyCard()) {
      if (weeklyCard.previousElementSibling !== historyPanel) historyPanel.after(weeklyCard);
      weeklyCard.hidden = current.view !== 'history' || blocked;
    }

    for (const [view, carousel] of Object.entries(parkCarousels)) {
      carousel.sync(current.park, paneView(current.view) === view && !blocked, current.view);
    }
    placeIndicator(true);
    syncDockRipple();
  }

  function applyRoute(next, preserveScroll = false) {
    const switchingTrends = current.view !== next.view && current.park === next.park &&
      paneView(current.view) === 'trends' && paneView(next.view) === 'trends';

    cancelAnimationFrame(routeFrame);
    if (trendsTransition) {
      trendsTransition.skipTransition();
      clearTrendsTransition();
    }

    if (switchingTrends && next.park && parkAvailable(next.park) && motionOn() &&
        typeof document.startViewTransition === 'function') {
      transitionTrends(next);
    } else {
      renderRoute(next, switchingTrends, preserveScroll, preserveScroll);
    }
  }

  function renderRoute(next, switchingTrends, snapshot = false, preserveScroll = false) {
    const previousView = current.view;
    const nextKey = routeKey(next);
    const changed = routeKey(current) !== nextKey;
    if (changed) {
      if (!switchingTrends && !preserveScroll) window.scrollTo({ top: 0, behavior: 'auto' });
      closeOpenDetails();
    }

    applying = true;

    try {
      current = next;
      PPUI.parkWaitMotion?.route(next.view, next.park);

      if (next.park) chosenPark = next.park;
      showPane(next.view, previousView);
      updateNavigation();

      let heatmapRendered = false;
      if (next.park && parkAvailable(next.park)) {
        if (activeParkKey !== next.park) {
          selectPark(next.park);
          heatmapRendered = true;
        } else if (next.view === 'attractions') renderDetails();
        if (paneView(next.view) === 'trends') {
          heatmapRendered = PPUI.history?.showView?.(next.view) || heatmapRendered;
        }
      }
      refreshViewData(next.park || next.view === 'more' ? next.view : null);

      const finishRoute = () => {
        if (routeKey(current) !== nextKey) return;

        if (next.view === 'trends' || next.view === 'history') {
          if (!heatmapRendered) renderHeatmap();
          if (next.view === 'trends' && next.park && parkAvailable(next.park))
            renderChart(parkData.parks[next.park]);
        }

        if (changed && !switchingTrends) content.focus({ preventScroll: true });
      };
      if (snapshot) finishRoute();
      else routeFrame = requestAnimationFrame(finishRoute);
    } finally {
      applying = false;
    }
  }

  /* ---- Setup ---- */

  function initialize() {
    if (document.getElementById('ppNavigation')) return;

    const container = document.querySelector('.container');

    ridesPanel = document.getElementById('ridesPanel');
    chartPanel = document.getElementById('trendChart')?.closest('.panel');
    historyPanel = document.querySelector('.heatmap-panel');

    if (!container || !ridesPanel || !chartPanel || !historyPanel) {
      console.error('Park Pulse navigation: required baseline nodes missing.');
      return;
    }

    const header = document.createElement('header');
    header.id = 'ppNavigationHeader';
    header.innerHTML = `
      <a href="#/overview">PARK PULSE</a>
      <label>
        Park
        <select id="ppNavigationPark" aria-label="Selected park">
          <option value="">Choose park</option>
        </select>
      </label>
      <div class="pp-header-live-tools" hidden>
        <div id="ppHeaderParks" class="pp-header-parks" role="group" aria-label="Choose a park" hidden></div>
      </div>
    `;

    parkSelect = header.querySelector('select');
    parksGroup = header.querySelector('#ppHeaderParks');

    for (const [key, name] of Object.entries(PARKS)) {
      const option = document.createElement('option');
      option.value = key;
      option.textContent = name;
      parkSelect.appendChild(option);

      // These buttons carry the park-select-btn class and data-park-key so the park-icon fireworks work on them too.
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'park-select-btn pp-header-park';
      button.dataset.parkKey = key;
      button.title = name;
      button.setAttribute('aria-label', name);
      button.setAttribute('aria-pressed', 'false');

      const image = document.createElement('img');
      image.src = 'images/' + PARK_ICONS[key];
      image.alt = '';
      image.width = 40;
      image.height = 40;
      image.decoding = 'async';
      button.appendChild(image);

      button.addEventListener('click', () => {
        navigate(current.view === 'overview' ? 'attractions' : current.view, key);
      });
      parksGroup.appendChild(button);
    }

    content = document.createElement('main');
    content.id = 'ppNavigationContent';
    content.tabIndex = -1;

    for (const view of VIEWS) {
      const pane = document.createElement('section');
      pane.dataset.ppPane = view;
      pane.setAttribute('aria-label', view);
      pane.hidden = true;
      panes[view] = pane;
      content.appendChild(pane);
    }

    move(document.getElementById('bestParkBanner'), panes.overview);
    const compareTemplate = document.getElementById('ppParkCompareTemplate');
    if (compareTemplate && PPUI.parkCompare?.mount) {
      panes.compare.append(compareTemplate.content.cloneNode(true));
    } else {
      move(document.getElementById('ppParkCompare'), panes.compare);
    }
    move(document.getElementById('parkGrid'), panes.overview);

    move(ridesPanel, panes.attractions);
    buildTrendsSwitch();
    trendsContent = document.createElement('div');
    trendsContent.className = 'pp-trends-content';
    trendsContent.append(chartPanel, historyPanel);
    panes.trends.append(trendsContent);

    // Swiping and tapping a neighboring card use the established hash router
    // and single selected-park state. Preserve the tab and scroll offset.
    const selectFromCarousel = key => {
      const url = routeURL(current.view, key);
      if (url === location.hash) return;
      history.pushState(history.state, '', url);
      applyRoute(parseRoute(url), true);
    };
    if (window.ParkPulseParkCarousel) {
      for (const [view, track] of [['attractions', ridesPanel], ['trends', trendsContent]]) {
        parkCarousels[view] = ParkPulseParkCarousel.mount({
          pane: panes[view], track, parks: PARKS, icons: PARK_ICONS,
          onSelect: selectFromCarousel, motionOn,
        });
      }
    }

    move(document.getElementById('ppStatusSource'), panes.more);
    move(document.getElementById('themeToggleBtn'), panes.more);
    move(document.getElementById('weatherPanel'), panes.more);
    move(document.getElementById('pcAvailabilityPanel'), panes.more);
    move(container.querySelector('footer'), panes.more);

    const oldGrid = container.querySelector('.content-grid');
    if (oldGrid) oldGrid.hidden = true;

    picker = document.createElement('div');
    picker.id = 'ppParkPicker';
    picker.innerHTML = '<h2>Choose your park</h2>';

    for (const [key, name] of Object.entries(PARKS)) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = name;
      button.addEventListener('click', () => navigate(current.view, key, true));
      picker.appendChild(button);
    }

    unavailable = document.createElement('p');
    unavailable.id = 'ppNavigationUnavailable';
    unavailable.setAttribute('role', 'status');
    unavailable.hidden = true;

    buildDock();

    container.prepend(header);
    header.after(content);
    PPUI.parkCompare?.mount?.();
    document.body.appendChild(nav);
    document.body.classList.add('pp-navigation-enabled');

    parkSelect.addEventListener('change', () => {
      if (!validPark(parkSelect.value)) return;
      navigate(current.view === 'overview' ? 'attractions' : current.view, parkSelect.value);
    });

    // Called from core selectPark() and renderAll().
    PPUI.navigation = {
      canSelect: validPark,
      refreshCarousels() {
        for (const carousel of Object.values(parkCarousels)) carousel.refresh();
      },
      view: () => (current.park || current.view === 'more' ? current.view : null),
      afterSelect(key) {
        chosenPark = key;
        if (!applying) navigate(current.view === 'overview' ? 'attractions' : current.view, key);
      },
      afterRenderAll() {
        // A direct Attractions link stays hidden until its first live report.
        // renderRideRows skips hidden panels, so paint once after unblocking it.
        const ridesWereHidden = ridesPanel.hidden;
        if (current.park && parkAvailable(current.park) && activeParkKey !== current.park) {
          applying = true;
          try {
            selectPark(current.park);
          } finally {
            applying = false;
          }
        }
        updateNavigation();
        if (ridesWereHidden && !ridesPanel.hidden) renderDetails();
        if (current.park && parkAvailable(current.park)) {
          if (paneView(current.view) === 'trends') PPUI.history?.showView?.(current.view);
          if (current.view === 'trends') renderChart(parkData.parks[current.park]);
        }
      },
    };

    window.addEventListener('hashchange', () => applyRoute(parseRoute(location.hash)));
    window.addEventListener('resize', () => placeIndicator(false));
    document.addEventListener('visibilitychange', syncDockRipple);
    window.addEventListener('parkpulse:motionchange', () => {
      syncDockRipple();
      if (!motionOn()) {
        trendsIndicatorAnimation?.cancel();
        trendsTransition?.skipTransition();
        placeIndicator(false);
      }
    });

    /* "About closure data" in the heatmap legend. The closure details it opens live in the Ride Closures card on
       the More tab. The existing click handler opens that card and its data-info section and schedules a scroll;
       this listener runs right after it and switches to More, so the opened section is on screen when the
       scroll fires. */
    document.addEventListener('click', (event) => {
      const help = event.target instanceof Element ? event.target.closest('[data-pc-help]') : null;
      if (!help || current.view === 'more') return;
      navigate('more', chosenPark);
    });

    new ResizeObserver(() => {
      measureDock();
      placeIndicator(false);
    }).observe(nav);

    document.fonts?.ready.then(() => placeIndicator(false));
    measureDock();

    if (!location.hash) history.replaceState(history.state, '', '#/overview');

    applyRoute(parseRoute(location.hash));
  }

  const start = () => queueMicrotask(initialize);

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
})();
