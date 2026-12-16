'use strict';

// The last hour is the end of the data window, not a scheduled closing time.
PPUI.parkWaitPeriod = function (wait, index, hours) {
  if (!Number.isFinite(wait)) return '—';
  const evening = hours === 7 ? '5 pm–12 am' : '5–' + (5 + hours) + ' pm';
  const range = ['Before 11 am', '11 am–5 pm', evening][index];
  return `<strong>${Math.round(wait)} min</strong><small>${range}</small>`;
};

// Shared dates live in the comparison fragment. Legacy option links keep their own dates.
PPUI.comparePlanner = function ({ root, form, optionGrid, edited, rideCatalog, dateLabel, typicalWaits, minuteFormat, scheduleNote, hopper, insights }) {
  const { parkNames, monthFor, validDate, parkWaitStats, rideWaitStats, MIN_REFERENCE_DAYS } = PulseAnalytics;
  const keys = Object.keys(parkNames);
  const icons = ['MK', 'EPCOT', 'HS', 'AK'];
  const local = (day, options) => new Date(day + 'T12:00Z').toLocaleDateString('en-US', { ...options, timeZone: 'UTC' });
  const weekday = day => local(day, { weekday: 'short' });
  const stamp = day => local(day, { month: 'short', day: 'numeric' });
  const offset = (day, n) => shiftEasternDay(day, n);
  const layout = new URLSearchParams(location.search).get('layout');
  const legacy = ['classic', 'compact'].includes(layout);
  const intro = root.querySelector('.pp-compare-intro');
  const original = intro.textContent;
  const submit = form.querySelector('[type=submit]');
  const controls = document.createElement('div');
  controls.id = 'ppPlan';
  controls.hidden = true;
  controls.innerHTML = `<div class="pp-mode" role="group" aria-label="Comparison dates">
    <button type="button" aria-pressed="true">Single Day</button>
    <button type="button" aria-pressed="false">Multiple Days</button>
  </div>
  <div class="pp-date-controls"><div class="pp-date-pair">
    <label><span>Park date</span><input type="date" id="ppPlanStart" required max="9999-12-31"></label>
    <label hidden>End date<input type="date" id="ppPlanEnd" required></label>
  </div>
  <div class="pp-days" hidden>
    <p><strong></strong> · Tap dates to skip or restore</p>
    <div role="group" aria-label="Days to include"></div>
  </div>
  </div><div class="pp-park-title"><strong>Choose your parks</strong><span></span></div>
  <div class="pp-park-choices" role="group" aria-label="Parks to compare">
    ${keys.map((key, i) => `<button type="button" data-park="${key}" aria-pressed="false"
      style="--dark:url('/images/${icons[i]}CardDark-small.webp');--light:url('/images/${icons[i]}CardLight-small.webp')">
      <img src="${PARK_EMOJI_IMAGES[key]}" width="33" height="33" alt="">
      <span>${parkNames[key]}</span><i aria-hidden="true"></i></button>`).join('')}
  </div><p class="pp-plan-message" role="status"></p>`;
  form.prepend(controls);
  const output = document.createElement('section');
  output.id = 'ppOutlook';
  output.hidden = true;
  form.after(output);
  const [single, multi] = controls.querySelectorAll('.pp-mode button');
  const [start, end] = controls.querySelectorAll('input');
  const strip = controls.querySelector('.pp-days');
  const dates = strip.querySelector('div');
  const cards = controls.querySelectorAll('[data-park]');
  const message = controls.querySelector('.pp-plan-message');
  let multiple = false, parks = [], skip = new Set(), cells, selected, rides;
  const enabled = () => !controls.hidden;
  const range = () => enabled() && multiple;
  function span(from, to) {
    if (!validDate(from) || !validDate(to)) return [];
    const length = (Date.parse(to) - Date.parse(from)) / 86400000 + 1;
    return length >= 2 && length <= 14 ? Array.from({ length }, (_, i) => offset(from, i)) : [];
  }

  function parse(params) {
    const from = params.get('from'), to = params.get('to');
    const picks = (params.get('parks') || '').split(',');
    const all = span(from, to);
    const excluded = params.getAll('skip');
    const days = all.filter(day => !excluded.includes(day));
    if (!picks.every(key => keys.includes(key)) || new Set(picks).size !== picks.length ||
        !excluded.every(day => all.includes(day)) || days.length < 2) return null;
    return { from, to, parks: picks, excluded, days };
  }

  function route(ids) {
    const params = new URLSearchParams({ parks: parks.join(','), from: start.value, to: end.value });
    for (const day of skip) params.append('skip', day);
    ids.forEach(id => params.append('ride', id));
    return '#/compare?' + params;
  }

  function validate() {
    if (!validDate(start.value)) return 'Choose a valid start date.';
    if (multiple && !span(start.value, end.value).length) return 'Choose a range of 2 to 14 consecutive days.';
    if (multiple && span(start.value, end.value).length - skip.size < 2) return 'Include at least two days.';
    if (parks.length < (multiple ? 1 : 2)) return multiple ? 'Choose at least one park.' : 'Choose at least two parks.';
    return '';
  }
  function paint() {
    controls.classList.toggle('multiple', multiple);
    single.setAttribute('aria-pressed', String(!multiple));
    multi.setAttribute('aria-pressed', String(multiple));
    start.previousElementSibling.textContent = multiple ? 'Start date' : 'Park date';
    end.parentElement.hidden = end.disabled = !multiple;
    const all = multiple ? span(start.value, end.value) : [];
    if (validDate(start.value)) {
      end.min = offset(start.value, 1);
      end.max = offset(start.value, 13);
    }
    strip.hidden = !all.length;
    strip.querySelector('strong').textContent = (all.length - skip.size) + ' of ' + all.length + ' days';
    if (dates.dataset.span !== all.join()) {
      dates.dataset.span = all.join();
      dates.innerHTML = all.map(day => `<button type="button" data-date="${day}" aria-label="${dateLabel(day)}">
        <small>${weekday(day)}</small>${Number(day.slice(-2))}</button>`).join('');
    }
    for (const day of dates.children) day.setAttribute('aria-pressed', String(!skip.has(day.dataset.date)));
    for (const card of cards) card.setAttribute('aria-pressed', String(parks.includes(card.dataset.park)));
    controls.querySelector('.pp-park-title span').textContent = parks.length + ' selected';
    message.textContent = validate();
    submit.disabled = Boolean(message.textContent);
    submit.textContent = multiple ? 'Compare days' : 'Compare parks';
  }
  function change() {
    paint();
    edited();
  }
  const dateControls = controls.querySelector('.pp-date-controls');
  let resize;
  function mode(next) {
    if (next === multiple) return;
    const before = dateControls.getBoundingClientRect().height;
    resize?.cancel();
    multiple = next;
    if (next && validDate(start.value) && !span(start.value, end.value).length) end.value = offset(start.value, 4);
    change();
    if (motion()) {
      const after = dateControls.getBoundingClientRect().height;
      resize = dateControls.animate([
        { height: before + 'px', overflow: 'hidden' }, { height: after + 'px', overflow: 'hidden' },
      ], { duration: 280, easing: 'ease' });
      if (next) strip.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 280 });
    }
  }
  single.onclick = () => mode(false);
  multi.onclick = () => mode(true);
  for (const input of [start, end]) {
    input.addEventListener('click', () => {
      try { input.showPicker?.(); } catch { /* Native date interaction remains available. */ }
    });
    input.addEventListener('input', () => {
      skip.clear();
      if (input === start && validDate(start.value) && !span(start.value, end.value).length) end.value = offset(start.value, 4);
      change();
    });
  }
  dates.onclick = event => {
    const day = event.target.closest('button')?.dataset.date;
    if (!day) return;
    if (skip.has(day)) skip.delete(day);
    else skip.add(day);
    change();
  };
  cards.forEach(card => card.onclick = () => {
    const park = card.dataset.park;
    parks = keys.filter(key => key === park ? !parks.includes(key) : parks.includes(key));
    change();
  });

  function restore(parsed, tomorrow) {
    const plan = parsed?.plan;
    const shared = Boolean(plan) || (!legacy && (!parsed || parsed.options.every(o => o.day === parsed.options[0].day)));
    controls.hidden = start.disabled = end.disabled = !shared;
    optionGrid.hidden = shared;
    for (const field of optionGrid.querySelectorAll('fieldset')) field.disabled = shared;
    form.querySelector('.pp-option-controls').hidden = shared || root.classList.contains('pp-compact-days');
    intro.textContent = shared ? 'Pick your dates and compare posted waits across parks.' : original;
    if (!shared) {
      submit.disabled = false;
      submit.textContent = 'Compare options';
      return;
    }
    parks = plan?.parks || parsed?.options.map(o => o.park) || keys.slice(0, 2);
    multiple = Boolean(plan);
    start.value = plan?.from || parsed?.options[0].day || tomorrow;
    end.value = plan?.to || offset(start.value, 4);
    skip = new Set(plan?.excluded);
    paint();
  }

  const motion = () => window.ParkPulseMotion?.enabled && !matchMedia('(prefers-reduced-motion: reduce)').matches;
  const bands = ['short', 'medium', 'long', 'longer', 'longest'];
  const value = n => Number.isFinite(n) ? Math.round(n) : '—';
  const available = (item, stat) => stat.count >= (item.future ? MIN_REFERENCE_DAYS : 1) && !item.incomplete;
  function context({ score, favorites, coverage }) {
    const pct = Math.round(Math.abs(score) * 100);
    const change = score === null ? '' : pct === 0 ? 'About usual' :
      pct + (score < 0 ? '% below usual' : '% above usual');
    const basis = favorites ? 'Your favorites' :
      coverage ? coverage + ' rides tracked' : 'Park average';
    return [change, basis].filter(Boolean).join(' · ');
  }

  function schedule() {
    const evidence = cells.map(cell => cell.item);
    const scores = PulseAnalytics.tripScores(evidence, rides);
    const mixed = evidence.some(e => e.future !== evidence[0].future);
    const plan = !mixed && PulseAnalytics.tripPlan(scores, parks.length);
    const stops = plan?.stops;
    const panel = output.querySelector('.pp-trip');
    insights?.placeAfter(panel);
    insights?.planner(evidence, rides, scores);
    output.querySelector('.pp-map-intro').textContent = 'Average posted waits. ' +
      (stops ? 'Stars mark suggested visits. ' : '') + 'Tap a cell for details.';
    const buttons = output.querySelectorAll('.pp-map-day button');
    cells.forEach((cell, i) => {
      cell.score = scores[i];
      const chosen = Boolean(stops && stops.includes(i));
      buttons[i].classList.toggle('pp-stop', chosen);
      buttons[i].setAttribute('aria-label', buttons[i].dataset.label + (chosen ? ', suggested visit' : ''));
    });
    if (!stops) {
      const reason = evidence.some(e => e.partial) ? 'Today is still in progress. Skip today to plan completed or future days.' :
        mixed ? 'Choose only recorded days or only future days to build a plan.' :
        'Too little history for a reliable plan. Check the dates or try fewer favorites.';
      panel.innerHTML = '<strong>Trip plan unavailable</strong><p>' + reason + '</p>';
      return;
    }
    const extra = evidence.length / parks.length - parks.length;
    const heading = parks.length === 1 ? 'Suggested day' : 'Suggested park days';
    const note = extra > 0 ? extra + (extra === 1 ? ' day left flexible.' : ' days left flexible.') :
      extra < 0 ? 'More parks than days. This plan picks one park per day.' : '';
    const basis = rides.length ? 'Uses favorites where selected and park averages elsewhere.' :
      'Compares each park with its own usual waits.';
    panel.innerHTML = `<h3>${heading}</h3>
      ${stops.map(i => {
        const { park, day } = evidence[i];
        return `<button type="button" data-stop="${i}">
          <span>${weekday(day)}<small>${stamp(day)}</small></span>
          <img alt="" width="28" height="28" src="${PARK_EMOJI_IMAGES[park]}">
          <span>${parkNames[park]}<small>${context(scores[i])}</small></span>
          <span aria-hidden="true">›</span></button>`;
      }).join('')}
      <p>${basis} ${note} ${plan.tied ? 'Another schedule scores equally well. ' : ''}Check hours and ticketed events before booking.</p>`;
  }

  function updateHopper() {
    if (!selected || parks.length < 2) return;
    const { item } = cells[Number(selected.dataset.index)];
    const day = cells.filter(c => c.item.day === item.day).map(c => c.item);
    const picks = PulseAnalytics.selectedRideStats(day, rides);
    hopper.update(day, PulseAnalytics.favorites(day, picks), picks, item.park);
  }

  function details() {
    if (!selected) return;
    const { item, stat, row, score } = cells[Number(selected.dataset.index)];
    const { park, day, future, partial } = item;
    const label = future ? 'Estimated' : partial ? 'Partial day' : 'Recorded';
    const count = stat.count;
    const daily = available(item, stat) ? minuteFormat.format(stat.median) + ' min' : 'Unavailable';
    const samples = monthFor(item, day)?.parks?.[park]?.days?.[day]?.samples;
    const coverage = item.incomplete ? 'Some history could not load. Try again.' :
      future ? count + ' of ' + item.days.length + ' matching weekdays' + (count < MIN_REFERENCE_DAYS ? ' · At least four needed' : '') :
        !count ? 'No recorded average' : partial ? 'Today’s readings are still coming in.' :
          Number.isFinite(samples) ? samples.toLocaleString('en-US') + ' posted wait readings' : 'Average posted wait for this date';
    const windowInfo = {};
    const periods = typicalWaits(park, day, windowInfo);
    const schedule = scheduleNote(item);
    const comparable = cells.filter(c => c.item.park === park && c.score.score !== null);
    const lowest = Math.min(...comparable.map(c => c.score.score));
    const bestDays = comparable.filter(c => c.score.score === lowest).map(c => stamp(c.item.day));
    const best = comparable.length === cells.length / parks.length && !cells.some(c => c.item.future !== future)
      ? '<p>Lowest ' + (score.favorites ? 'favorite' : 'park') + ' waits · ' +
        (bestDays.length === comparable.length ? 'All dates tied' : bestDays.join(', ')) + '</p>' : '';
    const favorites = rides.map(id => {
      const ride = rideCatalog.get(id);
      if (ride?.park !== park) return '';
      const stats = rideWaitStats(item, id);
      return `<li>${escapeHtml(ride.name || 'Ride ' + id)}<strong>${available(item, stats) ? value(stats.median) + ' min' : '—'}</strong></li>`;
    }).join('');
    const box = output.querySelector('.pp-cell-info');
    const content = box.querySelector('.pp-day-summary');
    box.querySelector('.pp-day-park').innerHTML = `<img src="${PARK_EMOJI_IMAGES[park]}" alt="" width="32" height="32">
      <div><h3>${parkNames[park]}</h3>${dateLabel(day)}</div>`;
    content.innerHTML = `
      <p><strong>${label} · ${daily}</strong><br>${coverage}</p>
      <p>${context(score)}${score.usual ? ' · Usually ' + value(score.usual) + ' min' : ''}</p>
      ${best}
      <p>Typical ${local(day, { weekday: 'long' })} waits · Eastern time</p>
      <div class="pp-periods">${['Morning','Midday','Evening'].map((name, i) =>
        `<div>${name}${PPUI.parkWaitPeriod(periods[i], i, windowInfo.hours)}</div>`).join('')}</div>
      <p>${periods[2] == null ? 'Evening needs two consecutive hours of reliable waits after 5 pm.' : 'The evening range shows when waits were measured. Check park hours separately.'}</p>
      ${favorites ? '<strong>Priority rides</strong><ul>' + favorites + '</ul>' : ''}
      <p>${schedule ? escapeHtml(schedule) : 'No confirmed hours or events on file for this date.'}</p>`;
    if (row.nextElementSibling !== box.parentElement) row.after(box.parentElement);
  }
  function close() {
    if (!selected) return;
    selected.setAttribute('aria-expanded', 'false');
    selected = null;
    hopper.reset();
    const wrap = output.querySelector('.pp-cell-wrap');
    wrap.inert = true;
    wrap.classList.remove('open');
  }
  output.onclick = event => {
    const button = event.target.closest('button');
    if (!button || button.closest('.pp-day-hop, #ppInsights')) return;
    if (button.dataset.stop) {
      const cell = output.querySelector('[data-index="' + button.dataset.stop + '"]');
      if (cell !== selected) cell.click();
      cell.focus({ preventScroll: true });
      cell.scrollIntoView({ block: 'start', behavior: motion() ? 'smooth' : 'instant' });
      return;
    }
    if (button === selected || !button.dataset.index) {
      selected?.focus({ preventScroll: true });
      close();
      return;
    }
    selected?.setAttribute('aria-expanded', 'false');
    selected = button;
    button.setAttribute('aria-expanded', 'true');
    const wrap = output.querySelector('.pp-cell-wrap');
    hopper.reset();
    details();
    updateHopper();
    wrap.inert = false;
    wrap.getBoundingClientRect();
    wrap.classList.add('open');
    if (motion()) wrap.firstElementChild.animate([{ opacity: .3 }, { opacity: 1 }], { duration: 240 });
    Promise.allSettled(wrap.getAnimations().map(a => a.finished)).then(() => {
      if (selected !== button || output.hidden || !wrap.getClientRects().length) return;
      const dock = document.querySelector('#ppNavigation .pp-tab-center .pp-tab-icon');
      const overflow = Math.min(button.getBoundingClientRect().top - 12,
        wrap.getBoundingClientRect().bottom - (dock?.getBoundingClientRect().top || innerHeight) + 10);
      if (overflow > 0) window.scrollBy({ top: overflow, behavior: motion() ? 'smooth' : 'instant' });
    });
  };
  output.onkeydown = event => {
    if (event.key === 'Escape' && selected) {
      const toggle = output.querySelector('#ppHopToggle[aria-checked=true]');
      if (event.target.closest('.pp-day-hop') && toggle) {
        toggle.click();
        toggle.focus({ preventScroll: true });
        return;
      }
      selected.focus({ preventScroll: true });
      close();
    }
  };

  function show(plan, evidence, ids) {
    selected = null;
    rides = ids;
    const stats = parkWaitStats(evidence);
    const estimated = evidence.some(item => item.future);
    output.style.setProperty('--parks', parks.length);
    const datesLabel = new Intl.DateTimeFormat('en-US', {
      month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC',
    }).formatRange(new Date(plan.from), new Date(plan.to));
    output.innerHTML = `<h2>Your park outlook</h2>
      <p><strong>${datesLabel}</strong> · ${plan.days.length} days</p>
      <section class="pp-trip" aria-live="polite"></section>
      <p class="pp-map-intro"></p>
      <div class="pp-map-row pp-map-head"><span>Date</span>${parks.map(park =>
        `<span><img alt="${parkNames[park]}" width="28" height="28" src="${PARK_EMOJI_IMAGES[park]}">${icons[keys.indexOf(park)]}</span>`).join('')}</div>
      ${plan.days.map((day, d) => {
        const item = evidence[d * parks.length];
        return `<div class="pp-map-row pp-map-day"><span>${weekday(day)}<small>${stamp(day)}</small>
          ${item.partial ? '<small>Partial</small>' : item.future ? '<small>Est.</small>' : ''}</span>
          ${parks.map((park, j) => {
            const i = d * parks.length + j;
            const wait = available(evidence[i], stats[i]) ? value(stats[i].median) : '—';
            const band = wait === '—' ? 'none' : bands[Math.min(4, Math.floor(wait / 15))];
            const text = wait === '—' ? 'No average' : wait + ' min';
            return `<button type="button" data-index="${i}" class="pp-band-${band}" aria-expanded="false" aria-controls="ppCellDetail"
              data-label="${parkNames[park]}, ${dateLabel(day)}, ${item.future ? 'estimated' : item.partial ? 'partial' : 'recorded'}, ${text}">${wait}${wait === '—' ? '' : ' <span>min</span>'}</button>`;
          }).join('')}</div>`;
      }).join('')}
      <div class="pp-cell-wrap" inert id="ppCellDetail"><div class="pp-cell-info">
        <div class="pp-detail-top">
          <div class="pp-day-park"></div>
          <div class="pp-day-hop"></div>
          <button type="button" aria-label="Close day details">×</button>
        </div>
        <div class="pp-day-summary"></div>
      </div></div>
      <div class="pp-map-key">${bands.map((b, i) => `<span class="pp-band-${b}">${['<15','15–29','30–44','45–59','60+'][i]}</span>`).join('')}</div>
      <p>— Insufficient history. ${estimated ? 'Estimates use up to eight matching weekdays. Future dates on the same weekday use the same history.' : ''}</p>`;
    if (parks.length > 1) hopper.attach(output.querySelector('.pp-day-hop'));
    const rows = output.querySelectorAll('.pp-map-day');
    cells = evidence.map((item, i) => ({ item, stat: stats[i], row: rows[Math.floor(i / parks.length)] }));
    schedule();
    output.hidden = false;
    if (motion()) output.animate([{ opacity: .3, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], { duration: 240 });
  }
  return { enabled, context, range, parse, route, restore, validate, show,
    options: () => parks.map(park => ({ park, day: start.value })),
    visible: () => !output.hidden,
    hide() {
      if (output.querySelector('#ppInsights')) insights?.placeAfter(null);
      if (output.querySelector('#ppHop')) hopper.attach(null);
      output.hidden = true;
      selected = cells = null;
      output.replaceChildren();
    },
    refresh() {
      if (selected && !output.hidden) {
        details();
        hopper.refresh();
      }
    },
    update(ids) {
      rides = ids;
      const panel = output.querySelector('.pp-trip');
      const before = panel.offsetHeight;
      schedule();
      details();
      updateHopper();
      if (motion()) panel.animate([
        { height: before + 'px', opacity: .6, overflow: 'hidden' },
        { height: panel.offsetHeight + 'px', opacity: 1, overflow: 'hidden' },
      ], { duration: 250, easing: 'ease' });
    },
    reveal() { output.scrollIntoView({ block: 'start', behavior: motion() ? 'smooth' : 'instant' }); },
  };
};
