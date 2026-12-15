'use strict';

// An optional two-stop plan. The comparison and its shared dates stay untouched.
PPUI.parkHopper = function ({ root, dateLabel, loadPeriods, typicalWaits }) {
  const { parkNames, hopOrder } = PulseAnalytics;
  const toggle = root.querySelector('#ppHopToggle');
  const panel = root.querySelector('#ppHop');
  const pair = panel.querySelector('#ppHopPair');
  const date = panel.querySelector('#ppHopDay');
  const output = panel.querySelector('#ppHopOutput');
  const finish = panel.querySelector('#ppHopFinish');
  let days, favorites, data, revision = 0;

  function close() {
    revision++;
    data = null;
    panel.inert = true;
    toggle.setAttribute('aria-checked', 'false');
  }

  function reset() {
    close();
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
    const order = hopOrder(groups, end);
    if (!order) {
      output.textContent = hopOrder(groups, 3 - end)
        ? 'Too few readings for this time. Try ' + (end === 1 ? 'evening.' : 'midday.')
        : 'Too few readings to compare both park orders.';
      return;
    }
    const { first, difference, similar, waits } = order;
    const stops = [first, 1 - first].map((index, step) => {
      const park = parks[index];
      const count = groups[index].length;
      const period = step === 0 ? 'Morning' : end === 1 ? 'Midday' : 'Evening';
      const time = step === 0 ? 'Before 11 am' : end === 1 ? '11 am–5 pm' : 'From 5 pm';
      return `<div class="pp-hop-stop">
        <img src="${PARK_EMOJI_IMAGES[park]}" width="32" height="32" alt="">
        <div><small>${period} · ${time}</small><strong>${parkNames[park]}</strong></div>
        <div><strong>${Math.round(waits[step])} min</strong><small>${starter ? 'per ride' : count + (count === 1 ? ' ride' : ' rides')}</small></div>
      </div>`;
    });
    const summary = similar ? 'Similar waits in either order' :
      'About ' + Math.round(difference) + ' min less in line than the reverse order';
    output.innerHTML = `<p class="pp-hop-date">${starter ? 'Typical waits' : item.future ? 'Estimated' : 'Recorded'} · ${dateLabel(item.day)}</p>
      ${stops.join('')}<strong class="pp-hop-summary">${summary}</strong>
      <p>${starter ? 'Assumes one ride per park. Add favorites to personalize.' : 'Posted waits for one visit per ride.'} Travel time excluded. Check park hours and admission.</p>`;
  }

  async function plan() {
    const ticket = ++revision;
    const active = () => revision === ticket && !panel.inert;
    data = null;
    const parks = pair.value.split(',');
    const item = days.get(date.value);
    if (!item || !active()) return;
    if (parks.every(park => !favorites.get(park).length)) {
      const groups = parks.map(park => [typicalWaits(park, item.day)]);
      data = { item, parks, groups, starter: true };
      render();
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
    const queue = parks.flatMap((park, i) => favorites.get(park).map(({ id }) => ({ park, i, id })));
    const total = queue.length;
    async function nextRide() {
      while (active() && queue.length) {
        const { park, i, id } = queue.shift();
        const { periods, failed } = await loadPeriods({ ...item, park }, id, active);
        if (!active()) return;
        if (failed) throw Error('Incomplete history');
        groups[i].push(periods);
        if (total > 2) output.textContent = 'Checking rides · ' + (groups[0].length + groups[1].length) + ' of ' + total;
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
    plan();
  });
  pair.addEventListener('change', plan);
  date.addEventListener('change', plan);
  finish.addEventListener('change', render);

  function choices(select, options) {
    const previous = select.value;
    select.replaceChildren(...options);
    if (options.some(option => option.value === previous)) select.value = previous;
    select.hidden = options.length < 2;
  }

  function update(evidence, groups) {
    days = new Map(evidence.map(item => [item.day, item]));
    favorites = new Map(evidence.map(({ park }, i) => [park, groups[i].list]));
    const parks = [...favorites.keys()].sort((a, b) => Number(!favorites.get(a).length) - Number(!favorites.get(b).length));
    toggle.hidden = parks.length < 2;
    if (toggle.hidden) return reset();
    choices(pair, parks.flatMap((a, i) => parks.slice(i + 1).map(b =>
      new Option(parkNames[a] + ' + ' + parkNames[b], [a, b].join(',')))));
    choices(date, [...days.keys()].map(day => new Option('Hop on ' + dateLabel(day), day)));
    if (!panel.inert) plan();
  }
  return { reset, update, refresh: () => { if (data?.starter) plan(); } };
};
