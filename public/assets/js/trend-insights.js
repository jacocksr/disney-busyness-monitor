/* Preliminary timing guidance, not a wait forecast. No live data or model
   response can fill missing historical buckets. */
(() => {
  'use strict';
  // A queue dip is only useful if a visitor can act on it. Late-day
  // averages often shrink naturally as the park empties, so exclude the
  // final 90 minutes after a proposed hour and keep advice in the next
  // three hours. Treat every extra hour of delay as an eight-minute
  // opportunity cost, rather than optimizing for the absolute daily low.
  const CLOSE_BUFFER_MINUTES = 90;
  const LOOKAHEAD_MINUTES = 180;
  const DELAY_COST_PER_HOUR = 8;
  const MIN_PRACTICAL_GAIN = 5;
  const mean = values => Math.round(values.reduce((a, b) => a + b, 0) / values.length);
  const validWait = n => Number.isFinite(n) && n > 0 && n <= 999;
  const parseHour = (s, maxHour = 23) => {
    if (!/^\d{1,2}:\d{2}$/.test(s || '')) return null;
    const [h, m] = s.split(':').map(Number);
    return h <= maxHour && m < 60 ? h * 60 + m : null;
  };
  function calculate({ rides, summary, clock, hours, now, liveAt, scope = 'ride' }) {
    const fresh = (stamp, limit) => Number.isFinite(Date.parse(stamp)) &&
      now - Date.parse(stamp) >= -60000 && now - Date.parse(stamp) <= limit;
    if (!clock || !hours || (hours.day && hours.day !== clock.day) ||
        !fresh(liveAt, 20 * 60000) || !fresh(summary?.updated_at, 2 * 3600000)) return null;
    const open = parseHour(hours.open), end = parseHour(hours.close, 47);
    if (open === null || end === null || end === open) return null;
    // A next-day close may be reported as 01:00 or 25:00. Do not
    // discard an otherwise valid daytime window. The hour candidates
    // below remain same-day; overnight forecasts need separate evidence.
    const close = end < open ? end + 1440 : end;
    if (close - open > 1440 || clock.minuteOfDay < open || clock.minuteOfDay >= close) return null;
    // Compare only fresh, open, positive-wait attractions with documented
    // same-weekday samples in BOTH hours. No assumed operating hours.
    const floor = Math.max(15, Number(summary.min_samples_for_reliable) || 0);
    const baseline = (ride, hour) => {
      const b = summary.rides?.[String(ride.id)]?.buckets?.[clock.weekday + '_' + String(hour).padStart(2, '0')];
      return validWait(b?.avg_wait) && Number.isInteger(b.samples) && b.samples >= floor ? b.avg_wait : null;
    };
    const eligible = rides.filter(r => r.is_open === true && validWait(r.wait_time) &&
      fresh(r.last_updated, 20 * 60000));
    const required = scope === 'park' ? Math.max(3, Math.ceil(rides.length * .6)) : 1;
    if (eligible.length < required) return null;
    const current = eligible.filter(r => baseline(r, clock.hour) !== null);
    if (current.length < required) return null;
    const opportunity = (a, b) => a - b >= 10 && b <= a * .8;
    const later = [];
    for (let h = clock.hour + 1; h < 24 &&
        h * 60 - clock.minuteOfDay <= LOOKAHEAD_MINUTES &&
        (h + 1) * 60 + CLOSE_BUFFER_MINUTES <= close; h++) {
      const matched = current.filter(r => baseline(r, h) !== null);
      if (matched.length < Math.max(required, Math.ceil(current.length * .8))) continue;
      const posted = mean(matched.map(r => r.wait_time));
      const usual = mean(matched.map(r => baseline(r, clock.hour)));
      const typical = mean(matched.map(r => baseline(r, h)));
      later.push({ hour: h, current: posted, usual, typical, count: matched.length });
    }
    // A later window must be historically quieter, save meaningful wait
    // time against today's posted reports, AND be worth the delay. These
    // are ranking heuristics, not a prediction of how many minutes to save.
    const cost = x => x.typical + DELAY_COST_PER_HOUR * (x.hour * 60 - clock.minuteOfDay) / 60;
    const windows = later.filter(x => opportunity(x.usual, x.typical) &&
      opportunity(x.current, x.typical) && cost(x) <= x.current - MIN_PRACTICAL_GAIN)
      .sort((a,b) => cost(a) - cost(b) || a.hour - b.hour);
    if (windows.length) {
      return { kind: 'later', scope, ...windows[0] };
    }
    const posted = mean(current.map(r => r.wait_time)), usual = mean(current.map(r => baseline(r, clock.hour)));
    // A good current wait is actionable; avoid inviting someone into a queue
    // that may consume nearly all their remaining park time.
    if (opportunity(usual, posted) && close - clock.minuteOfDay >= Math.max(30, posted + 15))
      return { kind: 'now', scope, hour: clock.hour, current: posted, usual, typical: usual, count: current.length };
    return null; // No compelling signal: keep the chart uncluttered.
  }

  const hourLabel = h => (h % 12 || 12) + (h >= 12 && h < 24 ? ' PM' : ' AM');
  function copy(fact, style = 'timing') {
    const park = fact.scope === 'park';
    const observed = park ? 'Comparable rides now average ' : 'Posted wait: ';
    const window = hourLabel(fact.hour) + '–' + hourLabel(fact.hour + 1) + ' ET';
    const headline = fact.kind === 'later'
      ? (style === 'comparison' ? 'Historically quieter: ' : 'Consider checking again at ') + window
      : park ? 'Waits look favorable right now' : 'Now looks like a good time to ride';
    const data = fact.kind === 'later'
      ? (style === 'comparison'
        ? 'Typical waits then: ' + fact.typical + ' min vs ' + fact.current + ' min now.'
        : observed + fact.current + ' min. This window typically averages ' + fact.typical + ' min.')
      : (style === 'comparison'
        ? fact.usual + ' min typical for this hour vs ' + fact.current + ' min now.'
        : observed + fact.current + ' min vs ' + fact.usual + ' min typical for this hour.');
    return { headline, data, note: (park ? fact.count + ' comparable attractions · ' : '') +
      'Same-weekday historical average, not a forecast. Check posted waits and ride availability.' };
  }
  const api = { calculate, copy };
  if (typeof module !== 'undefined' && module.exports) { module.exports = api; return; }
  if (typeof document === 'undefined') return;

  const cache = new Map(), pending = new Map();
  let timer, blockedUntil = 0;
  const voice = () => window.PulseInsights?.currentVoice?.() || 'guide';
  function paint(node, fact, choice) {
    if (!fact) { node.hidden = true; return; }
    const { headline, data, note } = copy(fact, choice);
    for (const [selector, value] of [['.pp-trend-headline',headline],['.pp-trend-data',data],['.pp-trend-note',note]]) {
      const el = node.querySelector(selector);
      if (el.textContent !== value) el.textContent = value;
    }
    node.querySelector('.pp-trend-ai').hidden = !choice;
    node.hidden = false;
  }
  function render(node, fact, identity, allowAI = true) {
    if (!node || !fact) { if (node) paint(node, null); return; }
    const { kind, scope, current, usual, typical, hour } = fact;
    const turn = Math.floor(Date.now() / PulseAnalytics.insightWindow);
    const payload = { mode: 'trend', tone: voice(), kind, scope, current, usual, typical, hour };
    const key = JSON.stringify([turn, identity, payload]);
    paint(node, fact, cache.get(key));
    if (!allowAI || location.hostname !== PulseAnalytics.previewHost || document.hidden || Date.now() < blockedUntil ||
        cache.has(key) || pending.has(key)) return;
    pending.set(key, Date.now());
    fetch('/api/insights', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload), signal: AbortSignal.timeout?.(6000) }).then(res => {
      if (res.status === 429 || res.status === 403) blockedUntil = Date.now() + 60000;
      return res.ok ? res.json() : null;
    }).then(data => {
      const choice = data?.source === 'ai-assisted' && ['timing','comparison'].includes(data.choice)
        ? data.choice : null;
      if (cache.size >= 32) cache.delete(cache.keys().next().value);
      cache.set(key, choice);
      // Re-read current route, selection and evidence rather than rendering
      // an older async response into a different park or date.
      schedule();
    }).catch(() => { cache.set(key, null); }).finally(() => pending.delete(key));
  }
  function refresh() {
    const parkNode = document.getElementById('ppTrendParkInsight');
    const rideNode = document.getElementById('ppTrendRideInsight');
    const hmNode = document.getElementById('ppTrendHmInsight');
    if (!parkNode || document.hidden) return;
    const onTrends = document.body.dataset.ppView === 'trends';
    const now = Date.now(), clock = curveET(new Date(now));
    const freshReport = !isDataUnavailable() && !snapshotIsFromPreviousDay() &&
      navigator.onLine !== false && !liveFetchFailed;
    const common = { now, clock, summary: historicalSummary, liveAt: parkData.updated_at };
    const eligible = park => getStandardRides(park).filter(PulseAnalytics.attractionEligible);
    const park = parkData.parks[activeParkKey];
    const currentModal = ['ride','hm'].find(k => dayNavState[k] &&
      document.getElementById(k === 'ride' ? 'rideModalOverlay' : 'hmModalOverlay').classList.contains('active'));
    const parkFact = onTrends && freshReport && park ? calculate({ ...common,
      rides: eligible(park), scope:'park', hours: resolveHours(activeParkKey, park) }) : null;
    // Do not dispatch a park AI call behind an open ride graph.
    render(parkNode, parkFact, activeParkKey, !currentModal);
    for (const [kind,node] of [['ride',rideNode],['hm',hmNode]]) {
      const state = dayNavState[kind];
      if (!onTrends || !freshReport || kind !== currentModal || state.selected !== clock.day) { paint(node, null); continue; }
      const key = state._ppHistory?.parkKey || activeParkKey;
      const selectedPark = parkData.parks[key];
      const ride = selectedPark && eligible(selectedPark).find(r => String(r.id) === state.rideId);
      render(node, ride && calculate({ ...common, rides:[ride], hours:resolveHours(key,selectedPark) }), String(state.rideId));
    }
  }
  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(refresh, 100);
  }
  PPUI.trendInsights = { schedule };
  window.addEventListener('parkpulse:voicechange',schedule);
  window.addEventListener('hashchange',schedule);
  window.addEventListener('offline',schedule);
  window.addEventListener('online',schedule);
  document.addEventListener('visibilitychange',schedule);
  document.addEventListener('DOMContentLoaded',schedule);
})();
