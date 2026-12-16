'use strict';

// An optional two-stop plan. The comparison and its shared dates stay untouched.
PPUI.parkHopper = function ({ root, dateLabel, loadPeriods, typicalWaits, shortEvening, onPlan }) {
  const { parkNames, hopOrder } = PulseAnalytics;
  const toggle = root.querySelector('#ppHopToggle');
  const panel = root.querySelector('#ppHop');
  const pair = panel.querySelector('#ppHopPair');
  const date = panel.querySelector('#ppHopDay');
  const output = panel.querySelector('#ppHopOutput');
  const finish = panel.querySelector('#ppHopFinish');
  // Share one set of controls between the mutually exclusive Compare views.
  const home = toggle.parentElement;
  let anchor, activePlan;
  function updateAdvice() {
    const summary = output.querySelector('.pp-hop-summary');
    if (!activePlan || !summary || panel.inert) return;
    const text = PulseInsights.hopAdvice(activePlan);
    if (summary.textContent === text) return;
    const animate = summary.textContent && window.ParkPulseMotion?.enabled &&
      !matchMedia('(prefers-reduced-motion: reduce)').matches;
    summary.textContent = text;
    if (animate) summary.animate([{ opacity: .4 }, { opacity: 1 }], { duration: 200 });
  }
  window.addEventListener('parkpulse:voicechange', updateAdvice);
  window.addEventListener('parkpulse:insightrefresh', updateAdvice);
  function attach(host) {
    reset();
    anchor = null;
    if (host) host.append(toggle, panel);
    else {
      home.append(toggle);
      home.after(panel);
    }
  }
  let days, favorites, data, missingRide, revision = 0;

  function close() {
    revision++;
    data = null;
    activePlan = null;
    onPlan(null);
    panel.inert = true;
    toggle.setAttribute('aria-checked', 'false');
  }

  function reset() {
    close();
    delete pair.dataset.chosen;
    pair.selectedIndex = date.selectedIndex = -1;
    finish.value = '2';
  }

  function render() {
    const height = output.getBoundingClientRect().height;
    draw();
    if (window.ParkPulseMotion?.enabled && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      output.getAnimations().forEach(animation => animation.cancel());
      output.animate([
        { height: height + 'px', opacity: .35 },
        { height: output.scrollHeight + 'px', opacity: 1 },
      ], { duration: 250, easing: 'cubic-bezier(.22,.61,.36,1)' });
    }
  }

  function draw() {
    if (!data) return;
    const { item, parks, groups, starter } = data;
    const end = Number(finish.value);
    const limited = end === 2 && parks.find(park => shortEvening(park, item.day));
    if (limited) {
      onPlan(null);
      output.textContent = parkNames[limited] + ' closes before 7 pm. Try midday for a fair comparison.';
      return;
    }
    const order = hopOrder(groups, end);
    if (!order) {
      onPlan(null);
      output.textContent = hopOrder(groups, 3 - end)
        ? 'Limited coverage for this time. Try ' + (end === 1 ? 'evening.' : 'midday.')
        : 'Too few readings to compare both park orders.';
      return;
    }
    const { first, difference, similar, waits } = order;
    const total = waits[0] + waits[1];
    const reverse = total + difference;
    const sequence = [first, 1 - first];
    activePlan = { first: parkNames[parks[first]], last: parkNames[parks[1 - first]],
      end: end === 1 ? 'midday' : 'evening', gap: Math.round(difference), similar,
      date: dateLabel(item.day), starter };
    onPlan(activePlan);
    const stops = sequence.map((index, step) => {
      const park = parks[index];
      const count = groups[index].length;
      const period = step === 0 ? 'Morning' : end === 1 ? 'Midday' : 'Evening';
      const time = step === 0 ? 'Before 11 am' : end === 1 ? '11 am–5 pm' : 'From 5 pm';
      return `<div class="pp-hop-stop">
        <img src="${PARK_EMOJI_IMAGES[park]}" width="32" height="32" alt="">
        <div><small>${period} · ${time}</small><strong>${parkNames[park]}</strong></div>
        <div><strong>${Math.round(waits[step])} min</strong><small>${starter ? 'per ride' : count === 1 ? '1 ride' : 'total for ' + count + ' rides'}</small></div>
      </div>`;
    });
    const basis = data.partialList ? 'Using park averages. Pick a favorite in both parks to compare your rides.' :
      starter ? 'Assumes one ride per park. Add favorites to personalize.' : 'Posted waits for one visit per ride.';
    output.innerHTML = `<p class="pp-hop-date">${starter ? 'Typical waits' : item.future ? 'Estimated' : 'Recorded'} · ${dateLabel(item.day)}</p>
      ${stops.join('')}<strong class="pp-hop-summary"></strong>
      <p class="pp-hop-totals">${Math.round(total)} min total · ${Math.round(reverse)} min in reverse</p>
      <p>${basis} Travel time excluded. Check park hours and admission.</p>`;
    updateAdvice();
    if (starter) return;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'pp-hop-math';
    button.textContent = 'Waits by ride';
    button.setAttribute('aria-expanded', 'false');
    const breakdown = document.createElement('div');
    breakdown.className = 'pp-hop-breakdown';
    breakdown.inert = true;
    const list = document.createElement('div');
    breakdown.append(list);
    const row = (...values) => {
      const line = document.createElement('div');
      for (const value of values) {
        const cell = document.createElement('span');
        cell.textContent = value;
        line.append(cell);
      }
      list.append(line);
    };
    row('Minutes', 'This order', 'Reverse');
    const minutes = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });
    sequence.forEach((index, step) => {
      favorites.get(parks[index]).forEach(({ ride }, i) => {
        const periods = groups[index][i];
        row(ride.name, minutes.format(periods[step ? end : 0]), minutes.format(periods[step ? 0 : end]));
      });
    });
    row('Total', minutes.format(total), minutes.format(reverse));
    const note = document.createElement('p');
    note.textContent = 'One wait per ride in its time window. Totals and savings are rounded after adding the unrounded waits.';
    list.append(note);
    button.addEventListener('click', () => {
      breakdown.inert = !breakdown.inert;
      button.setAttribute('aria-expanded', String(!breakdown.inert));
      if (breakdown.inert) return;
      Promise.allSettled(breakdown.getAnimations().map(animation => animation.finished)).then(() => {
        if (breakdown.inert || panel.inert || !breakdown.isConnected) return;
        const dock = document.querySelector('#ppNavigation .pp-tab-center .pp-tab-icon');
        const distance = Math.min(button.getBoundingClientRect().top - 12,
          breakdown.getBoundingClientRect().bottom - (dock?.getBoundingClientRect().top ?? innerHeight) + 12);
        if (distance > 0) window.scrollBy({ top: distance, behavior: window.ParkPulseMotion?.enabled ? 'smooth' : 'instant' });
      });
    });
    output.append(button, breakdown);
  }

  async function plan() {
    const ticket = ++revision;
    const active = () => revision === ticket && !panel.inert;
    data = null;
    activePlan = null;
    onPlan(null);
    const parks = pair.value.split(',');
    const item = days.get(date.value);
    if (!item || !active()) return;
    if (missingRide) {
      output.textContent = 'A selected ride is unavailable for these parks. Remove it or choose another date to compare routes.';
      return;
    }
    const partialList = anchor && parks.filter(park => favorites.get(park).length).length === 1;
    if (partialList || parks.every(park => !favorites.get(park).length)) {
      const groups = parks.map(park => [typicalWaits(park, item.day)]);
      data = { item, parks, groups, starter: true, partialList };
      render();
      return;
    }
    if (item.incomplete) {
      output.textContent = 'Some wait history couldn’t load. Compare again before choosing a route.';
      return;
    }
    if (item.partial) {
      output.textContent = 'Today is still in progress. Choose a completed or future date.';
      return;
    }
    if (parks.some(park => !favorites.get(park).length)) {
      output.textContent = 'Select at least one priority ride in each park to compare the two routes.';
      return;
    }
    output.textContent = 'Checking both park orders…';
    const groups = [[], []];
    // Only two rides at a time, each sharing History's two-date batches.
    const queue = parks.flatMap((park, i) => favorites.get(park).map(({ id }, index) => ({ park, i, id, index })));
    const total = queue.length;
    let completed = 0;
    async function nextRide() {
      while (active() && queue.length) {
        const { park, i, id, index } = queue.shift();
        const { periods, failed } = await loadPeriods({ ...item, park }, id, active);
        if (!active()) return;
        if (failed) throw Error('Incomplete history');
        groups[i][index] = periods;
        completed++;
        if (total > 2) output.textContent = 'Checking rides · ' + completed + ' of ' + total;
      }
    }
    try {
      await Promise.all([nextRide(), nextRide()]);
      if (!active()) return;
      data = { parks, groups, item };
      render();
    } catch {
      if (!active()) return;
      revision++;
      output.textContent = 'Some waits couldn’t load. Turn Park Hopper off and on to retry.';
    }
  }

  toggle.addEventListener('click', () => {
    if (!panel.inert) return close();
    panel.inert = false;
    toggle.setAttribute('aria-checked', 'true');
    const pending = plan();
    if (anchor) {
      const ticket = revision;
      panel.getBoundingClientRect();
      Promise.allSettled([pending, ...panel.getAnimations().map(a => a.finished)]).then(async () => {
        if (ticket !== revision) return;
        await Promise.allSettled(output.getAnimations().map(a => a.finished));
        if (ticket !== revision || panel.inert || !panel.getClientRects().length) return;
        const dock = document.querySelector('#ppNavigation .pp-tab-center .pp-tab-icon');
        const top = toggle.getBoundingClientRect().top;
        if (top > innerHeight) return;
        const delta = Math.min(top - 14,
          panel.getBoundingClientRect().bottom - (dock?.getBoundingClientRect().top || innerHeight) + 10);
        const animate = window.ParkPulseMotion?.enabled && !matchMedia('(prefers-reduced-motion: reduce)').matches;
        if (delta > 0) window.scrollBy({ top: delta, behavior: animate ? 'smooth' : 'instant' });
      });
    }
  });
  pair.addEventListener('change', () => { pair.dataset.chosen = ''; plan(); });
  date.addEventListener('change', plan);
  finish.addEventListener('change', render);

  function choices(select, options) {
    const previous = select.value;
    select.replaceChildren(...options);
    if (options.some(option => option.value === previous)) select.value = previous;
    select.hidden = options.length < 2;
  }

  function update(evidence, groups, rides, park = null) {
    anchor = park;
    days = new Map(evidence.map(item => [item.day, item]));
    favorites = new Map(evidence.map(({ park }, i) => [park, groups[i].list]));
    missingRide = rides.some(({ ride }) => !favorites.has(ride?.park));
    const parks = [...favorites.keys()];
    toggle.hidden = parks.length < 2;
    if (toggle.hidden) return reset();
    // Keep option values in card order so editing favorites cannot reverse a
    // pair's key. Prefer populated pairs only when making an initial choice.
    const pairs = anchor ? parks.filter(p => p !== anchor).map(p => [anchor, p]) :
      parks.flatMap((a, i) => parks.slice(i + 1).map(b => [a, b]));
    const score = options => options.filter(park => favorites.get(park).length).length;
    if (panel.inert) {
      pairs.sort((a, b) => score(b) - score(a));
      if (!pair.matches('[data-chosen]')) pair.selectedIndex = -1;
    }
    choices(pair, pairs.map(([a, b]) => new Option(anchor ? 'With ' + parkNames[b] : parkNames[a] + ' + ' + parkNames[b], [a, b].join(','))));
    choices(date, [...days.keys()].map(day => new Option('Hop on ' + dateLabel(day), day)));
    if (!panel.inert) plan();
  }
  return { attach, reset, update, refresh: () => { if (data?.starter) plan(); } };
};
