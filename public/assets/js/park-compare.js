/* Park-day planning with shareable selections and the existing monthly history cache. */
(() => {
  'use strict';

  function mount() {
    const root = document.getElementById('ppParkCompare');
    if (!root) return;
    const form = document.getElementById('ppCompareForm');
    const { letters, selectedRideStats, favorites } = globalThis.PulseAnalytics;
    const optionGrid = form.querySelector('.pp-compare-options');
    const addOption = form.querySelector('#ppAddOption');
    const template = optionGrid.querySelector('fieldset');
    const fields = [...letters].map((option, index) => {
      const card = optionGrid.querySelectorAll('fieldset')[index] || template.cloneNode(true);
      const group = card.querySelector('[data-compare-parks]');
      const name = card.querySelector('[data-compare-park-name]');
      const day = card.querySelector('input[type=date]');
      card.querySelector('legend').textContent = 'Option ' + option;
      group.dataset.compareParks = name.dataset.compareParkName = option;
      name.parentElement.id = 'ppComparePark' + option + 'Label';
      group.setAttribute('aria-labelledby', name.parentElement.id);
      day.name = 'day' + option;
      day.id = 'ppCompareDay' + option;
      day.closest('label').htmlFor = day.id;
      return { card, group, name, day, option, park: 'magic_kingdom' };
    });
    let optionCount = 2;
    const advice = document.getElementById('ppCompareAdvice');
    const insights = window.PulseInsights?.mount(root.querySelector('#ppInsights'));
    const firstSwap = form.querySelector('#ppCompareSwap');
    const swaps = fields.slice(1).map(({ option }, i) => {
      const button = i ? firstSwap.cloneNode(true) : firstSwap;
      const pair = letters[i] + option;
      if (i) button.id = 'ppCompareSwap' + pair;
      button.className = 'pp-day-swap';
      button.dataset.pair = pair;
      button.title = 'Swap Option ' + letters[i] + ' and Option ' + option;
      button.setAttribute('aria-label', button.title);
      button.addEventListener('click', () => swapDays(i));
      return button;
    });
    fields.forEach(({ card, option }, i) => {
      if (i < 2) return;
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'pp-day-remove';
      remove.title = 'Remove Option ' + option;
      remove.setAttribute('aria-label', remove.title);
      remove.addEventListener('click', () => removeDay(i));
      card.append(remove);
    });
    const help = document.getElementById('ppCompareHelp');
    const helpDialog = document.getElementById('ppCompareHelpDialog');
    const header = document.getElementById('ppNavigationHeader');
    if (help && header) header.insertBefore(help, header.querySelector('#ppGlobalSettingsButton'));
    const status = document.getElementById('ppCompareStatus');
    const results = document.getElementById('ppCompareResults');
    const cards = document.getElementById('ppCompareCards');
    const rideResults = document.getElementById('ppCompareRideResults');
    const rideTable = document.getElementById('ppCompareRideTable');
    const priorities = document.getElementById('ppComparePriorities');
    const popularPanel = document.getElementById('ppComparePopular');
    const popularContent = popularPanel.querySelector('[data-disclosure-content]');
    let popularKey;
    const ridePicker = document.getElementById('ppCompareRide');
    const ridePickerText = document.getElementById('ppCompareRideText');
    const rideList = document.getElementById('ppCompareRideList');
    const rideFeedback = document.getElementById('ppCompareRideFeedback');
    const useFavorites = document.getElementById('ppCompareUseFavorites');
    const favoriteCount = document.getElementById('ppCompareFavoriteCount');
    const copy = document.getElementById('ppCompareCopy');
    const reset = document.getElementById('ppCompareReset');
    const shareFallback = document.getElementById('ppCompareShareFallback');
    const shareUrl = document.getElementById('ppCompareShareUrl');

    const {
      parkNames, MAX_RIDES, validRideId, validOptions, monthFor, loadEvidence,
      parkWaitStats, recommend,
    } = globalThis.PulseAnalytics;
    const parkKeys = Object.keys(parkNames);
    const compact = new URLSearchParams(location.search).get('layout') !== 'classic' && PPUI.compactDays
      ? PPUI.compactDays({ root, fields, optionGrid, parkKeys, parkNames }) : null;
    const dateFormat = new Intl.DateTimeFormat('en-US', {
      timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric', year: 'numeric',
    });
    const minuteFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });
    let selectedRides = [];
    const rideCatalog = new Map();
    let loadingCatalog = false;
    let displayed;
    let lastRoute;
    let comparisonRoute;
    let draftRoute;
    let revealRoute;
    let generation = 0;

    const dateLabel = (day) => dateFormat.format(new Date(day + 'T12:00:00Z'));
    function closingHour(park, day) {
      const hours = parkData?.parks?.[park]?.hours;
      if (hours?.day !== day || !normalizeHours(hours, day)) return 24;
      const close = hhmmToMins(hours.close);
      return close < hhmmToMins(hours.open) ? 24 : close / 60;
    }
    const shortEvening = (park, day) => closingHour(park, day) < 19;
    function typicalWaits(park, day, coverage) {
      const { weekday } = curveET(new Date(day + 'T12:00:00Z'));
      return PulseAnalytics.parkPeriods(historicalSummary, park, weekday,
        ride => getRideKind(ride) === 'standard', coverage, Math.floor(closingHour(park, day)));
    }
    const hopper = PPUI.parkHopper({ root, dateLabel, loadPeriods, typicalWaits, shortEvening,
      onPlan: plan => insights?.setPlan(plan),
    });

    const planner = PPUI.comparePlanner({ root, form, optionGrid, edited: flagEdited, rideCatalog, dateLabel,
      typicalWaits, minuteFormat, scheduleNote, hopper, insights });

    function routeFor(options, rides) {
      const params = new URLSearchParams();
      options.forEach(({ park, day }, i) => {
        const key = letters[i].toLowerCase();
        params.set(key, park);
        params.set(key + 'd', day);
      });
      rides.forEach((ride) => params.append('ride', ride));
      return '#/compare?' + params.toString();
    }

    function readRoute(hash) {
      const params = new URLSearchParams(hash.split('?')[1]);
      const rides = [...new Set(params.getAll('ride').filter(validRideId))].slice(0, MAX_RIDES);
      if (params.has('parks')) {
        const plan = planner.parse(params);
        if (!plan) return null;
        return { plan, rides, options: plan.days.flatMap(day => plan.parks.map(park => ({ park, day }))) };
      }
      const keys = [...letters.toLowerCase()].filter(key => params.has(key) || params.has(key + 'd'));
      if (!letters.toLowerCase().startsWith(keys.join(''))) return null;
      const options = keys.map((key) => ({ park: params.get(key), day: params.get(key + 'd') }));
      if (!validOptions(options)) return null;
      return { options, rides };
    }

    function waitLabel(evidence, stats) {
      if (stats.count) return minuteFormat.format(stats.median) + ' min';
      return evidence.incomplete ? 'History unavailable' : 'No recorded waits';
    }

    function renderAdvice(evidenceList, parkStats, rideStats, scores) {
      const { winner, reason, order, averages } = recommend(evidenceList, parkStats, rideStats);
      delete advice.dataset.option;
      advice.classList.toggle('pp-compare-advice-warning', Boolean(reason));
      if (reason) {
        advice.textContent = reason === 'mixed_dates' ? 'Choose all past or all future dates.'
          : reason === 'partial_day' ? 'Today’s waits are still coming in.'
          : reason === 'history_unavailable' ? 'Wait history couldn’t load. Try again.'
          : reason === 'missing_favorites' ? 'Choose a favorite at each park to compare rides.'
          : reason === 'ride_coverage' ? 'Too little history for a selected ride.' : 'Not enough data to recommend an option.';
        return;
      }

      if (scores && !rideStats.length) {
        if (scores.some(s => s.score === null)) {
          advice.classList.add('pp-compare-advice-warning');
          advice.textContent = 'Too little history to compare with usual waits.';
          return;
        }
        const leader = PulseAnalytics.relativeLeader(scores);
        if (leader === null) {
          advice.textContent = 'Similar waits relative to each park’s usual day';
        } else {
          advice.dataset.option = letters[leader];
          advice.textContent = parkNames[evidenceList[leader].park] + ' · Best relative to usual waits';
        }
        return;
      }
      if (!winner) {
        advice.textContent = 'Similar lowest waits · ' +
          order.filter(i => averages[i] - averages[order[0]] < 3).map(i => letters[i]).join(' & ');
        return;
      }
      advice.dataset.option = winner;
      advice.textContent = 'Option ' + winner + (evidenceList[0].future ? ' looks better for shorter waits' : ' had shorter waits') +
        (rideStats.length ? ' for your priority rides.' : ' overall.');
    }

    function collectRides(month, overwrite = true) {
      for (const [id, ride] of Object.entries(month?.rides || {})) {
        if (validRideId(id) && parkKeys.includes(ride.park) && ride.qualifies_for_park_average &&
            ride.name && !isExcludedRide(ride.name) && getRideKind(ride) === 'standard') {
          if (overwrite || !rideCatalog.has(id)) rideCatalog.set(id, { park: ride.park, name: ride.name });
        }
      }
    }

    // Seed all parks so editing a day never requires submitting a comparison.
    function collectLiveRides() {
      for (const park of parkKeys) {
        for (const ride of getStandardRides(parkData.parks?.[park] || {})) {
          const id = String(ride.id);
          if (validRideId(id) && ride.name && !rideCatalog.has(id)) {
            rideCatalog.set(id, { park, name: ride.name });
          }
        }
      }
    }

    async function prepareRidePicker(today) {
      collectLiveRides();
      const parks = new Set([...rideCatalog.values()].map(ride => ride.park));
      // Having one live ride per park does not mean all saved favorites
      // are present. Resolve missing IDs from the existing History cache.
      if (loadingCatalog || (parkKeys.every(park => parks.has(park)) && !unresolvedSavedIds(parkKeys).length)) {
        return renderRidePicker();
      }
      loadingCatalog = true;
      renderRidePicker();
      try {
        // Share the History cache when opening Compare directly or while live data is offline.
        collectRides(await PPUI.history.getMonth(today.slice(0, 7)), false);
      } catch {
        // Comparison still works without favorites. The next live refresh can populate them.
      } finally {
        loadingCatalog = false;
        if (location.hash.split('?')[0] === '#/compare') {
          const active = document.activeElement;
          const chipId = active?.dataset.removeRide;
          const quickId = popularContent.contains(active) && active.matches('input') ? active.value : null;
          renderRidePicker();
          // The catalog can complete while the user is selecting a ride.
          if (!active?.isConnected) {
            const equivalent = chipId
              ? [...rideList.querySelectorAll('[data-remove-ride]')].find(node => node.dataset.removeRide === chipId)
              : quickId ? [...popularContent.querySelectorAll('input')].find(node => node.value === quickId) : null;
            (equivalent || (chipId || quickId ? useFavorites : null))?.focus({ preventScroll: true });
          }
        }
      }
    }

    function selectPark(field, park) {
      field.park = park;
      field.group.style.setProperty('--compare-park-index', parkKeys.indexOf(park));
      field.name.textContent = parkNames[park];
      for (const input of field.group.querySelectorAll('input')) input.checked = input.value === park;
    }

    function setOptions(options) {
      compact?.close(false);
      optionCount = options.length;
      addOption.hidden = optionCount === fields.length;
      if (compact) optionGrid.dataset.days = optionCount;
      swaps.forEach((button, i) => {
        if (i + 1 >= optionCount) button.remove();
      });
      fields.forEach((field, index) => {
        if (index >= optionCount) return field.card.remove();
        if (!field.card.isConnected) optionGrid.append(swaps[index - 1], field.card);
        selectPark(field, options[index].park);
        field.day.value = options[index].day;
        compact?.paint(field);
      });
    }

    function renderPopularPicks(parks, atLimit) {
      const shortcuts = window.ParkPulseRidePicks;
      const namesByPark = new Map(parks.map(park => [park, new Map()]));
      for (const [id, { park, name }] of rideCatalog) namesByPark.get(park)?.set(id, name);
      const groups = [...namesByPark]
        .map(([park, names]) => [park, shortcuts.list(park, names)])
        .filter(([, picks]) => picks.length)
        .sort(([a], [b]) => parkNames[a].localeCompare(parkNames[b]));
      const key = JSON.stringify(groups);
      popularPanel.hidden = !groups.length;
      // Do not replace controls when checking/unchecking; keep focus and the transition.
      if (key !== popularKey) {
        popularKey = key;
        popularContent.replaceChildren(...groups.map(([park, picks]) => {
          const group = document.createElement('fieldset');
          group.className = 'pp-ride-quick-group';
          const legend = document.createElement('legend');
          legend.textContent = parkNames[park];
          const grid = document.createElement('div');
          grid.className = 'pp-ride-quick-grid';
          grid.append(...picks.map(([id, name]) => shortcuts.checkbox(id, name, (ride, checked) => {
            const current = selectedRides.includes(ride);
            if (checked !== current && (!checked || selectedRides.length < MAX_RIDES)) {
              changePriorityRides(checked ? [...selectedRides, ride] : selectedRides.filter(id => id !== ride));
            }
          })));
          group.append(legend, grid);
          return group;
        }));
      }
      for (const box of popularContent.querySelectorAll('input')) {
        box.checked = selectedRides.includes(box.value);
        box.disabled = atLimit && !box.checked;
      }
    }

    function unresolvedSavedIds(parks) {
      return [...new Set(parks.flatMap(park => window.PulseInsights?.savedFavorites(park) || [])
        .filter(id => !rideCatalog.has(id) && PulseAnalytics.attractionEligible({ id, name: 'Saved ride' })))];
    }

    function savedFavoritesForParks(parks = [...new Set(selectedOptions().map(option => option.park))]) {
      return [...new Set(parks.flatMap(park => (window.PulseInsights?.savedFavorites(park) || [])
        .filter(id => {
          const ride = rideCatalog.get(id);
          return ride?.park === park && PulseAnalytics.attractionEligible({ id, name: ride.name });
        })))];
    }

    function renderFavoritesShortcut(parks) {
      const saved = savedFavoritesForParks(parks);
      const missing = saved.filter(id => !selectedRides.includes(id));
      const count = Math.min(missing.length, MAX_RIDES - selectedRides.length);
      const unresolved = unresolvedSavedIds(parks).length;
      useFavorites.setAttribute('aria-disabled', String(!count));
      favoriteCount.textContent = count
        ? 'Add ' + count + ' saved ' + (count === 1 ? 'ride' : 'rides') +
          (unresolved ? loadingCatalog ? ' · checking more…' : ' · ' + unresolved + ' unavailable' : '')
        : missing.length ? 'Priority rides full'
          : unresolved ? loadingCatalog ? 'Loading saved favorites…' : unresolved + ' saved ' + (unresolved === 1 ? 'ride' : 'rides') + ' unavailable'
            : saved.length ? 'All saved favorites added'
              : loadingCatalog ? 'Loading saved favorites…' : 'No saved favorites for these parks';
    }

    function renderRidePicker() {
      const parks = [...new Set(selectedOptions().map(option => option.park))];
      const available = [...rideCatalog].filter(([id, ride]) => parks.includes(ride.park) && !selectedRides.includes(id))
        .sort(([, a], [, b]) => parkNames[a.park].localeCompare(parkNames[b.park]) || a.name.localeCompare(b.name));
      ridePicker.replaceChildren(new Option('Choose a ride', ''));
      const groups = new Map();
      for (const [id, ride] of available) {
        if (!groups.has(ride.park)) {
          const group = document.createElement('optgroup');
          group.label = parkNames[ride.park];
          groups.set(ride.park, group);
          ridePicker.append(group);
        }
        groups.get(ride.park).append(new Option(ride.name, id));
      }
      rideList.replaceChildren(...selectedRides.map((id) => {
        const item = document.createElement('li');
        const button = document.createElement('button');
        const name = rideCatalog.get(id)?.name || 'Ride ' + id;
        button.type = 'button';
        button.dataset.removeRide = id;
        button.setAttribute('aria-label', 'Remove ' + name);
        button.textContent = name + ' ×';
        item.append(button);
        return item;
      }));
      const atLimit = selectedRides.length >= MAX_RIDES;
      renderPopularPicks(parks, atLimit);
      renderFavoritesShortcut(parks);
      ridePicker.disabled = atLimit || !available.length;
      root.querySelector('#ppRideCount').textContent = selectedRides.length + ' / ' + MAX_RIDES;
      if (atLimit) ridePicker.options[0].textContent = MAX_RIDES + ' rides selected';
      else if (!available.length) ridePicker.options[0].textContent = loadingCatalog
        ? 'Loading rides…' : selectedRides.length ? 'All available rides selected' : 'Rides unavailable';
      ridePickerText.textContent = ridePicker.selectedOptions[0].text;
    }

    function scheduleNote(evidence) {
      const liveHours = parkData?.parks?.[evidence.park]?.hours;
      const hours = liveHours?.day === evidence.day ? normalizeHours(liveHours, evidence.day) : null;
      const event = monthFor(evidence, evidence.day)?.special_events?.[evidence.park]?.[evidence.day]
        || (hours && getParkScheduledEvent(evidence.park, parkData.parks[evidence.park]));
      const details = [];
      if (hours) details.push('Park hours ' + fmtClock(hours.open) + ' – ' + fmtClock(hours.close) + ' ET');
      if (event?.name) {
        const window = /^\d{1,2}:\d{2}$/.test(event.open || '') && /^\d{1,2}:\d{2}$/.test(event.close || '')
          ? ' · ' + fmtClock(event.open) + ' – ' + fmtClock(event.close) + ' ET'
          : '';
        details.push(event.name + window);
      }
      return details.join(' · ');
    }

    function refreshSchedules() {
      planner.refresh();
      displayed?.forEach((evidence, index) => {
        const node = cards.querySelector('[data-compare-schedule="' + index + '"]');
        if (node) node.textContent = scheduleNote(evidence);
      });
    }

    function averageLabel(average) {
      return average === null ? 'Insufficient data' : minuteFormat.format(average) + ' min';
    }

    function renderParkTable(evidence) {
      const shortDate = new Intl.DateTimeFormat('en-US', {
        timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric',
      });
      const coverage = evidence.map(() => ({}));
      const periods = evidence.map(({ park, day }, i) => typicalWaits(park, day, coverage[i]));
      rideResults.querySelector('.pp-time-hint').textContent = 'Typical waits by weekday in Eastern time.' +
        (periods.some(row => row.includes(null)) ? ' A dash means limited coverage. Evenings need two consecutive reliable hours.' : '');
      rideTable.innerHTML = `<table class="pp-park-times" aria-labelledby="ppCompareRideTitle">
        <thead><tr><th scope="col">Park day</th><th scope="col">Morning</th><th scope="col">Midday</th><th scope="col">Evening</th></tr></thead>
        <tbody>${evidence.map(({ park, day }, i) => {
          const waits = periods[i];
          const best = Math.min(...waits);
          const highlight = waits.every(Number.isFinite) && Math.max(...waits) - best >= 3;
          return `<tr><th scope="row">
            <span><img src="${PARK_EMOJI_IMAGES[park]}" width="23" height="23" alt="${parkNames[park]}">${letters[i]}</span>
            <small>${shortDate.format(new Date(day + 'T12:00:00Z'))}</small></th>
            ${waits.map((value, j) => {
              const bestTime = highlight && (j !== 2 || coverage[i].hours >= 3) && value === best;
              return `<td class="${bestTime ? 'pp-best-time' : ''}">${PPUI.parkWaitPeriod(value, j, coverage[i].hours)}</td>`;
            }).join('')}</tr>`;
        }).join('')}</tbody></table>
        <p class="pp-time-hint">Evening ranges show when waits were measured. Check park hours separately.</p>`;
    }

    PPUI.parkCompare.refreshPeriods = () => {
      planner.refresh();
      if (!displayed || results.hidden || selectedRides.length) return;
      renderParkTable(displayed);
      hopper.refresh();
    };

    function renderRideResults(evidenceList, parkStats = parkWaitStats(evidenceList)) {
      const rides = selectedRideStats(evidenceList, selectedRides);
      const scores = planner.enabled() ? PulseAnalytics.tripScores(evidenceList, selectedRides) : null;
      cards.querySelectorAll('.pp-relative').forEach((el, i) => {
        el.textContent = scores ? planner.context(scores[i]) : '';
      });
      renderAdvice(evidenceList, parkStats, rides, scores);
      if (scores && !rides.length) insights?.planner(evidenceList, [], scores);
      else insights?.update(evidenceList, parkStats, rides);
      rideResults.hidden = false;
      rideResults.querySelector('h2').textContent = rides.length ? 'Your priority rides' : 'Park waits';
      if (rides.length) rideResults.querySelector('.pp-time-hint').textContent =
        'Tap a ride for morning, midday and evening waits.';
      const groups = favorites(evidenceList, rides);
      hopper.update(evidenceList, groups, rides);
      const metrics = cards.querySelectorAll('.pp-favorite-average');
      const samePair = evidenceList.length === 2 && evidenceList[0].park === evidenceList[1].park;
      const rideButton = (ride, id) => `<button type="button" class="pp-time-toggle" data-ride="${id}"
        aria-expanded="false">${escapeHtml(ride?.name || 'Ride ' + id)}</button>`;
      if (!rides.length) renderParkTable(evidenceList);
      else if (samePair) {
        rideTable.innerHTML = `<table>
          <caption>${parkNames[evidenceList[0].park]}</caption>
          <thead><tr><th scope="col">Attraction</th><th scope="col">Option A</th><th scope="col">Option B</th></tr></thead>
          <tbody>${rides.map(({ ride, id, stats }) =>
            '<tr><th scope="row">' + rideButton(ride, id) + '</th>' +
            stats.map((stat, i) => '<td><strong>' + waitLabel(evidenceList[i], stat) + '</strong></td>').join('') + '</tr>'
          ).join('')}</tbody>
          <tfoot><tr><th scope="row">Average per ride</th>${groups.map(({ average }) =>
            '<td>' + averageLabel(average) + '</td>').join('')}</tr></tfoot>
        </table>`;
      } else {
        rideTable.innerHTML = `<table class="pp-favorites-table" aria-labelledby="ppCompareRideTitle">
          <thead><tr><th scope="col">Park day</th><th scope="col">Attraction</th><th scope="col">Average wait</th></tr></thead>
          ${groups.map(({ list }, i) => {
            const { park, day } = evidenceList[i];
            const label = 'Option ' + letters[i] + ' · ' + parkNames[park] + ' · ' + dateLabel(day);
            const heading = `<th scope="rowgroup" rowspan="${Math.max(1, list.length)}">
              <span class="pp-sr-only">${escapeHtml(label)}</span>
              <span class="pp-day-badge" aria-hidden="true" title="${escapeHtml(label)}">
                <img src="${PARK_EMOJI_IMAGES[park]}" width="26" height="26" alt="">${letters[i]}
              </span>
              <span class="pp-day-description" aria-hidden="true">${parkNames[park]}<small>${escapeHtml(dateLabel(day))}</small></span>
            </th>`;
            const rows = list.length ? list.map(({ ride, id, stats }, row) =>
              '<tr>' + (row ? '' : heading) + '<th scope="row">' + rideButton(ride, id) +
              '</th><td><strong>' + waitLabel(evidenceList[i], stats[i]) + '</strong></td></tr>'
            ).join('') : '<tr>' + heading + '<td colspan="2">Add a favorite at ' + parkNames[park] + '.</td></tr>';
            return '<tbody data-day="' + letters[i] + '">' + rows + '</tbody>';
          }).join('')}
        </table>`;
      }
      groups.forEach(({ list, average }, i) => {
        const metric = metrics[i];
        metric.hidden = !rides.length;
        metric.textContent = !list.length ? 'No favorites selected' : list.length +
          (list.length === 1 ? ' favorite' : ' favorites') + ' · ' +
          (average === null ? 'Insufficient data' : minuteFormat.format(average) + ' min per ride');
      });
    }

    // Keep just the three computed periods per ride after History evicts the
    // raw days. Discard them on a new comparison and never cache partial loads.
    const periodCache = new WeakMap();
    async function loadPeriods(item, id, active) {
      if (!periodCache.has(item.months)) periodCache.set(item.months, new Map());
      const cache = periodCache.get(item.months);
      const key = [item.park, item.day, id].join('/');
      const cached = cache.get(key);
      if (cached && cached.until > Date.now()) return cached;
      const days = item.days.filter(day => {
        const ride = monthFor(item, day)?.rides[id];
        const summary = ride?.days[day];
        return ride?.park === item.park && summary?.avg_wait > 0 && summary.archived_graph_available !== false;
      });
      const readings = [];
      let failed = false;
      while (days.length && active()) {
        const batch = await Promise.allSettled(days.splice(0, 2).map(day => PPUI.history.getDay(id, day)));
        for (const response of batch) {
          if (response.status === 'rejected') failed = true;
          else if (response.value.status === 'available') readings.push(response.value);
        }
      }
      const result = { periods: PulseAnalytics.waitPeriods(readings, item.future, curveET, true), failed };
      if (shortEvening(item.park, item.day)) result.periods[2] = null;
      if (!failed && !days.length && !item.partial && active()) {
        cache.set(key, { ...result, until: Date.now() + 300000 });
      }
      return result;
    }

    async function showPeriods(panel, id, index) {
      const item = displayed[index];
      const title = document.createElement('strong');
      title.textContent = letters[index] + ' · ' + dateLabel(item.day);
      const note = document.createElement('p');
      const labels = ['Morning', 'Midday', 'Evening'];
      const ranges = ['Before 11am', '11am–5pm', 'From 5pm'];
      const grid = document.createElement('div');
      grid.className = 'pp-periods';
      const cells = labels.map((label, i) => {
        const cell = document.createElement('div');
        cell.innerHTML = label + '<strong>…</strong><small>' + ranges[i] + '</small>';
        grid.append(cell);
        return cell;
      });
      const basis = item.future ? 'Estimated from matching weekdays' : item.partial ? 'Recorded so far' : 'Recorded waits';
      note.textContent = basis + ' · Eastern time';
      grid.setAttribute('aria-busy', 'true');
      panel.append(title, grid, note);
      const { periods, failed } = await loadPeriods(item, id,
        () => panel.isConnected && !results.hidden && root.getClientRects().length);
      if (!panel.isConnected) return;
      const best = Math.min(...periods.map(value => value ?? Infinity));
      periods.forEach((value, i) => {
        const cell = cells[i];
        if (value === best && periods.every(Number.isFinite) && Math.max(...periods) - best >= 3) {
          cell.className = 'pp-low-wait';
        }
        cell.querySelector('strong').textContent = value === null ? '—' : minuteFormat.format(value) + ' min';
      });
      grid.setAttribute('aria-busy', 'false');
      if (failed) note.textContent += ' · Some readings failed to load. Reopen to retry.';
      else if (periods.includes(null)) note.textContent += ' · — means limited data or a short evening.';
      if (motionEnabled()) grid.animate([{ opacity: 0 }, { opacity: 1 }], dayMotion);
    }

    rideTable.addEventListener('click', event => {
      const row = event.target.closest('tr');
      const toggle = row?.querySelector('.pp-time-toggle');
      if (!toggle || !displayed || results.hidden) return;
      const group = row.parentElement;
      const badge = group.querySelector('[scope=rowgroup]');
      const open = toggle.getAttribute('aria-expanded') === 'true';
      toggle.setAttribute('aria-expanded', String(!open));
      const detail = open ? row.nextElementSibling : document.createElement('tr');
      if (!open) {
        detail.className = 'pp-time-detail';
        detail.innerHTML = '<td colspan="' + (badge ? 2 : 3) + '"><div role="status"></div></td>';
        row.after(detail);
        if (badge) badge.rowSpan++;
      }
      const body = detail.querySelector('div');
      if (!open) {
        for (const i of badge ? [letters.indexOf(group.dataset.day)] : [0, 1]) {
          const panel = document.createElement('div');
          body.append(panel);
          showPeriods(panel, toggle.dataset.ride, i);
        }
      }
      const finish = () => {
        if (!open) {
          if (!detail.isConnected || toggle.getAttribute('aria-expanded') !== 'true') return;
          const dock = document.querySelector('#ppNavigation .pp-tab-center .pp-tab-icon');
          const bottom = dock?.getBoundingClientRect().top ?? innerHeight;
          const distance = Math.min(row.getBoundingClientRect().top - 12, detail.getBoundingClientRect().bottom - bottom + 12);
          if (distance > 0) window.scrollBy({ top: distance, behavior: motionEnabled() ? 'smooth' : 'instant' });
          return;
        }
        if (badge) badge.rowSpan--;
        detail.remove();
      };
      if (!motionEnabled()) return finish();
      const frames = [{ height: '0px', opacity: 0 }, { height: body.scrollHeight + 'px', opacity: 1 }];
      body.animate(open ? frames.reverse() : frames, dayMotion).finished.then(finish, finish);
    });

    function renderResults(evidenceList) {
      const parkStats = parkWaitStats(evidenceList);

      cards.innerHTML = evidenceList.map((evidence, index) => {
        const stats = parkStats[index];
        const option = 'Option ' + letters[index];
        return `<article class="pp-compare-result" aria-labelledby="ppCompareResult${index}">
          <p class="pp-compare-option-label">${option}</p>
          <div class="pp-compare-identity">
            <img src="${PARK_EMOJI_IMAGES[evidence.park]}" width="40" height="40" alt="">
            <div><h2 id="ppCompareResult${index}">${parkNames[evidence.park]}</h2>
            <time datetime="${evidence.day}">${escapeHtml(dateLabel(evidence.day))}</time></div>
          </div>
          <p class="pp-favorite-average" hidden></p>
          <p class="pp-relative"></p>
          <p class="pp-compare-label">${evidence.future ? 'Typical posted wait' : 'Recorded average wait'}</p>
          <p class="pp-compare-value">${waitLabel(evidence, stats)}</p>
          ${evidence.partial ? '<p class="pp-compare-note">Partial day</p>' : ''}
          <p class="pp-compare-schedule" data-compare-schedule="${index}"></p>
        </article>`;
      }).join('');
      renderRideResults(evidenceList, parkStats);
      refreshSchedules();
    }

    function stopRideMotion() {
      for (const animation of root.getAnimations?.({ subtree: true }) || []) {
        if (animation.id === 'pp-compare-ride-change') animation.cancel();
      }
    }

    function renderRideChange(rides) {
      const animate = motionEnabled() && typeof root.animate === 'function';
      const updateResults = !results.hidden && displayed;
      const rideOutput = rideResults.parentElement;
      const panels = updateResults ? [priorities, advice.parentElement, cards, rideOutput] : [priorities];
      const chips = () => [...rideList.querySelectorAll('[data-remove-ride]')];
      const panelBounds = new Map(animate ? panels.map((panel) => [panel, panel.getBoundingClientRect()]) : []);
      const previousChips = animate ? chips() : [];
      const positions = new Map(previousChips.map((chip) =>
        [chip.dataset.removeRide, chip.getBoundingClientRect()]));
      const previousAdvice = advice.textContent;
      const active = document.activeElement;
      const removed = active?.dataset.removeRide;
      const oldIndex = selectedRides.indexOf(removed);
      const previousLength = selectedRides.length;
      const added = rides.find((id) => !selectedRides.includes(id));
      const dropped = selectedRides.find((id) => !rides.includes(id));
      stopRideMotion();

      selectedRides = rides;
      renderRidePicker();
      if (updateResults) renderRideResults(displayed);

      if (added && rideList.scrollHeight > rideList.clientHeight) {
        rideList.scrollTo({ top: rideList.scrollHeight, behavior: animate ? 'smooth' : 'instant' });
      }
      if (active === ridePicker || removed) {
        const fallback = ridePicker.disabled ? form.querySelector('[type="submit"]') : ridePicker;
        const next = removed ? chips()[Math.min(oldIndex, rides.length - 1)] : null;
        (next || fallback).focus({ preventScroll: true });
      }
      if (rideFeedback) {
        const name = rideCatalog.get(added || dropped)?.name;
        const addedCount = rides.length - previousLength;
        rideFeedback.textContent = addedCount > 1 ? addedCount + ' saved rides added to priority rides.'
          : name ? name + (added ? ' added to priority rides.' : ' removed from priority rides.') : '';
      }
      if (!animate) return;

      const motion = (element, frames) => element.animate(frames, {
        id: 'pp-compare-ride-change', duration: 240, easing: 'cubic-bezier(.22,.61,.36,1)',
      });
      function fadeOut(node, bounds, panel, origin) {
        node.removeAttribute('id');
        node.removeAttribute('data-remove-ride');
        node.querySelectorAll('[id]').forEach((child) => child.removeAttribute('id'));
        node.inert = true;
        node.setAttribute('aria-hidden', 'true');
        Object.assign(node.style, {
          position: 'absolute', margin: 0, pointerEvents: 'none',
          top: (bounds.top - origin.top) + 'px', left: (bounds.left - origin.left) + 'px',
          width: bounds.width + 'px',
        });
        panel.append(node);
        const fade = motion(node, [{ opacity: 1 }, { opacity: 0, transform: 'translateY(-4px)' }]);
        fade.finished.then(() => node.remove(), () => node.remove());
      }

      const destinations = new Map(chips().map((chip) => [chip, chip.getBoundingClientRect()]));
      panels.forEach((panel) => {
        const height = panel.getBoundingClientRect().height;
        const before = panelBounds.get(panel).height;
        if (Math.abs(before - height) < 1) return;
        panel.classList.add('pp-compare-ride-resizing');
        const resize = motion(panel, [
          { height: before + 'px' },
          { height: height + 'px' },
        ]);
        const release = () => {
          if (!panel.getAnimations().some((animation) => animation.id === resize.id)) {
            panel.classList.remove('pp-compare-ride-resizing');
          }
        };
        resize.finished.then(release, release);
      });
      for (const chip of chips()) {
        const before = positions.get(chip.dataset.removeRide);
        if (!before) {
          motion(chip, [
            { opacity: .35, transform: 'translateY(5px)', backgroundColor: 'var(--teal)', color: 'var(--header-bg-solid)' },
            { opacity: 1, transform: 'none' },
          ]);
          continue;
        }
        const after = destinations.get(chip);
        if (before.x !== after.x || before.y !== after.y) {
          motion(chip, [{ transform: 'translate(' + (before.x - after.x) + 'px,' + (before.y - after.y) + 'px)' },
            { transform: 'none' }]);
        }
      }
      for (const chip of previousChips) {
        const id = chip.dataset.removeRide;
        if (!rides.includes(id)) fadeOut(chip, positions.get(id), priorities, panelBounds.get(priorities));
      }
      if (added) motion(ridePicker.parentElement, [{ borderColor: 'var(--teal)', boxShadow: '0 0 0 2px var(--teal)' }, {}]);
      if (updateResults) motion(rideTable, [{ opacity: .55 }, { opacity: 1 }]);
      if (previousAdvice !== advice.textContent) motion(advice, [{ opacity: .55 }, { opacity: 1 }]);
    }

    async function compare(options, token, swapping, plan) {
      const today = curveET(new Date()).day;
      const rides = selectedRides;
      const evidence = await loadEvidence(options, today, (month) => PPUI.history.getMonth(month), planner.enabled());
      if (token !== generation) return;
      for (const { value } of evidence[0].months.values()) collectRides(value);
      collectLiveRides();
      renderRidePicker();
      if (plan) {
        planner.show(plan, evidence, rides);
        status.textContent = '';
        results.setAttribute('aria-busy', 'false');
        copy.disabled = false;
        if (revealRoute === location.hash) planner.reveal();
        revealRoute = null;
        return;
      }
      displayed = evidence;
      cards.classList.toggle('pp-compare-swapping', swapping);
      renderResults(displayed);
      const current = selectedOptions();
      const formChanged = rides !== selectedRides || options.length !== current.length || options.some((option, index) =>
        option.park !== current[index].park || option.day !== current[index].day
      );
      results.hidden = formChanged;
      results.setAttribute('aria-busy', 'false');
      if (!formChanged) {
        if (!swapping) {
          status.textContent = '';
          if (motionEnabled()) results.animate([
            { opacity: .35, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' },
          ], dayMotion);
        }
        copy.disabled = false;
        if (revealRoute === location.hash && matchMedia('(max-width: 680px)').matches) {
          const dock = document.getElementById('ppNavigation');
          if (dock && advice.getBoundingClientRect().bottom > dock.getBoundingClientRect().top) {
            advice.scrollIntoView({
              block: 'start',
              behavior: window.ParkPulseMotion?.enabled ? 'smooth' : 'instant',
            });
          }
        }
      }
      revealRoute = null;
    }

    function syncRoute(force = false, { swapping = false } = {}) {
      const hash = location.hash;
      if (!force && hash === lastRoute) return;
      const previousRoute = lastRoute;
      lastRoute = hash;
      const token = ++generation;
      if (hash !== revealRoute) revealRoute = null;
      const inCompare = hash.split('?')[0] === '#/compare';
      if (help) help.hidden = !inCompare;
      if (!inCompare) {
        compact?.close(false);
        insights?.reset();
        hopper.reset();
        stopRideMotion();
        if (helpDialog?.open) helpDialog.close();
        return;
      }

      // A tab visit leaves the form mounted. Restore edits only for that same route.
      if (!force && draftRoute === hash && !previousRoute?.startsWith('#/compare')) {
        prepareRidePicker(curveET(new Date()).day);
        return;
      }
      draftRoute = null;
      const parsed = readRoute(hash);
      shareFallback.hidden = true;
      if (!force && parsed?.plan && planner.visible() && planner.route(parsed.rides) === hash) {
        comparisonRoute = hash;
        renderRideChange(parsed.rides);
        planner.update(parsed.rides);
        return;
      }
      if (!force && parsed && !parsed.plan && previousRoute?.startsWith('#/compare?') && !results.hidden && displayed &&
          displayed.length === parsed.options.length && displayed.every((option, index) => option.park === parsed.options[index].park &&
            option.day === parsed.options[index].day)) {
        comparisonRoute = hash;
        renderRideChange(parsed.rides);
        return;
      }

      stopRideMotion();
      insights?.reset();
      hopper.reset();
      copy.disabled = true;
      if (!swapping) results.hidden = true;
      displayed = null;
      planner.hide();
      compact?.close(false);
      planner.restore(parsed, shiftEasternDay(curveET(new Date()).day, 1));
      if (!parsed) {
        comparisonRoute = null;
        const today = curveET(new Date()).day;
        if (!planner.enabled()) setOptions([1, 2].map((offset) => ({ park: compact && offset === 2 ? 'epcot' : 'magic_kingdom', day: shiftEasternDay(today, offset) })));
        selectedRides = [];
        prepareRidePicker(today);
        results.setAttribute('aria-busy', 'false');
        status.textContent = hash === '#/compare' ? '' : 'This link has invalid park or date options. Choose at least two options to continue.';
        return;
      }
      comparisonRoute = hash;
      if (!planner.enabled()) setOptions(parsed.options);
      selectedRides = parsed.rides;
      if (unresolvedSavedIds([...new Set(parsed.options.map(option => option.park))]).length) {
        prepareRidePicker(curveET(new Date()).day);
      } else renderRidePicker();
      if (!swapping) status.textContent = 'Loading recorded wait data…';
      results.setAttribute('aria-busy', 'true');
      compare(parsed.options, token, swapping, parsed.plan).catch(() => {
        if (token !== generation) return;
        results.hidden = true;
        results.setAttribute('aria-busy', 'false');
        status.textContent = 'The comparison could not load. Use Compare options to try again.';
      });
    }

    const selectedOptions = () => planner.enabled() ? planner.options() : fields.slice(0, optionCount).map((field) => ({ park: field.park, day: field.day.value }));

    function ridesForParks(options, rides) {
      return rides.filter(id => !rideCatalog.has(id) || options.some(o => o.park === rideCatalog.get(id).park));
    }

    function submitComparison({ reveal = false, rides = selectedRides } = {}) {
      const options = selectedOptions();
      // Drop favorites from parks that were removed when applying edited options.
      const kept = ridesForParks(options, rides);
      if (planner.enabled() && planner.validate()) return;
      const hash = planner.range() ? planner.route(kept) : routeFor(options, kept);
      if (!readRoute(hash)) {
        status.textContent = 'Choose a different park or date for each option.';
        return;
      }
      revealRoute = reveal ? hash : null;
      if (location.hash === hash) syncRoute(true);
      else location.hash = hash;
    }

    function flagEdited({ refreshPicker = true } = {}) {
      planner.hide();
      draftRoute = location.hash;
      ++generation;
      revealRoute = null;
      results.setAttribute('aria-busy', 'false');
      stopRideMotion();
      insights?.reset();
      hopper.reset();
      copy.disabled = true;
      shareFallback.hidden = true;
      results.hidden = true;
      const kept = ridesForParks(selectedOptions(), selectedRides);
      if (kept.length !== selectedRides.length) renderRideChange(kept);
      else if (refreshPicker) renderRidePicker();
      status.textContent = compact ? '' : 'Compare options to update the results and share link.';
    }

    for (const field of fields) {
      const indicator = document.createElement('span');
      indicator.className = 'pp-compare-park-indicator';
      indicator.setAttribute('aria-hidden', 'true');
      field.group.prepend(indicator);

      for (const [key, name] of Object.entries(parkNames)) {
        const label = document.createElement('label');
        label.title = name;
        const radio = document.createElement('input');
        radio.type = 'radio';
        radio.name = 'park' + field.option;
        radio.value = key;
        radio.setAttribute('aria-label', name);
        const icon = document.createElement('img');
        icon.src = PARK_EMOJI_IMAGES[key];
        icon.alt = '';
        icon.width = 34;
        icon.height = 34;
        label.append(radio, icon);
        field.group.append(label);
      }
      field.group.addEventListener('change', (event) => {
        selectPark(field, event.target.value);
        compact?.paint(field);
        flagEdited();
      });
      field.day.closest('.pp-compare-date')?.addEventListener('click', (event) => {
        if (typeof field.day.showPicker !== 'function') return;
        try {
          field.day.showPicker();
          event.preventDefault();
        } catch {
          // Let browsers that restrict showPicker use their native date field.
        }
      });
      field.day.addEventListener('input', () => { compact?.paint(field); flagEdited(); });
    }

    function replaceCompareRoute(hash, options) {
      history.replaceState(history.state, '', hash);
      syncRoute(true, options);
      document.querySelector('#ppNavigation [data-tab="compare"]')?.setAttribute('href', hash);
    }

    const dayMotion = { duration: 240, easing: 'cubic-bezier(.22,.61,.36,1)' };
    const motionEnabled = () => window.ParkPulseMotion?.enabled && !matchMedia('(prefers-reduced-motion: reduce)').matches;

    function resizeDays(options, index) {
      optionGrid.querySelector('[data-departing]')?.remove();
      const before = optionGrid.getBoundingClientRect();
      const adding = options.length > optionCount;
      const animate = motionEnabled();
      const field = fields[index];
      // Capture the chosen card before D can move into C's slot.
      const outgoing = !adding && animate ? field.card.getBoundingClientRect() : null;
      const ghost = outgoing && field.card.cloneNode(true);
      const next = outgoing && fields[index + 1]?.card.isConnected
        ? fields[index + 1].card.getBoundingClientRect() : null;
      const compared = !adding && !results.hidden;
      setOptions(options);
      if (compared) {
        const kept = ridesForParks(options, selectedRides);
        replaceCompareRoute(routeFor(options, kept), { swapping: true });
      } else {
        flagEdited();
      }
      const focus = adding ? (field.tile || field.group.querySelector(':checked')) : addOption;
      focus.focus({ preventScroll: true });
      if (!animate) return;
      const delta = before.height - optionGrid.getBoundingClientRect().height;
      if (delta) optionGrid.animate([
        { marginBottom: delta + 'px', clipPath: 'inset(-8px -8px ' + (-delta - 8) + 'px)' },
        { marginBottom: '0px', clipPath: 'inset(-8px)' },
      ], dayMotion);
      if (field.card.isConnected) {
        const from = next ? 'translate(' + (next.left - outgoing.left) + 'px,' +
          (next.top - outgoing.top) + 'px)' : 'translateY(8px)';
        field.card.animate([{ opacity: adding ? 0 : .65, transform: from }, { opacity: 1, transform: 'none' }], dayMotion);
      }
      if (adding) swaps[index - 1].animate([{ opacity: 0 }, { opacity: 1 }], dayMotion);
      if (outgoing) {
        // Keep a non-interactive copy while the cleared space closes.
        // Ignore the original grid placement and margins when positioning this overlay.
        Object.assign(ghost.style, { gridArea: 'auto', margin: '0', zIndex: '2' });
        ghost.inert = true;
        ghost.dataset.departing = '';
        ghost.setAttribute('aria-hidden', 'true');
        ghost.querySelectorAll('[id]').forEach(node => node.removeAttribute('id'));
        ghost.querySelectorAll('input').forEach(node => { node.disabled = true; node.removeAttribute('name'); });
        Object.assign(ghost.style, { position: 'absolute', left: outgoing.left - before.left + 'px',
          top: outgoing.top - before.top + 'px', width: outgoing.width + 'px', pointerEvents: 'none' });
        optionGrid.append(ghost);
        const exit = ghost.animate([
          { opacity: 1, transform: 'scale(1)' },
          { opacity: 0, transform: 'scale(.72)' },
        ], { ...dayMotion, id: 'pp-day-remove' });
        exit.finished.then(() => ghost.remove(), () => ghost.remove());
      }
    }

    addOption.addEventListener('click', () => {
      const options = selectedOptions();
      if (options.length >= fields.length) return;
      const park = parkKeys.find(key => !options.some(item => item.park === key));
      resizeDays([...options, { park, day: options[0].day }], optionCount);
      compact?.open(fields[optionCount - 1]);
    });

    function removeDay(index) {
      if (index < 2 || index >= optionCount) return;
      resizeDays(selectedOptions().filter((_, i) => i !== index), index);
      status.textContent = 'Removed Option ' + letters[index] + '.';
    }

    function swapDays(i) {
      const compared = !results.hidden;
      const options = selectedOptions();
      [options[i], options[i + 1]] = [options[i + 1], options[i]];
      setOptions(options);
      swaps[i].toggleAttribute('data-swapped');
      if (!compact && motionEnabled()) {
        for (const field of fields.slice(i, i + 2)) {
          for (const node of [field.name, field.day]) node.animate([{ opacity: .35 }, { opacity: 1 }], dayMotion);
        }
      }
      if (compared) {
        replaceCompareRoute(routeFor(options, selectedRides), { swapping: true });
      } else {
        flagEdited();
      }
      status.textContent = 'Swapped Option ' + letters[i] + ' and Option ' + letters[i + 1] + '.';
    }

    reset?.addEventListener('click', () => {
      comparisonRoute = null;
      swaps.forEach(button => button.removeAttribute('data-swapped'));
      replaceCompareRoute('#/compare');
      cards.replaceChildren();
      rideResults.hidden = true;
      rideTable.replaceChildren();
      advice.textContent = '';
      status.textContent = 'Comparison reset.';
    });

    if (help && helpDialog) {
      let closing;
      function closeHelp(event) {
        event.preventDefault();
        if (!helpDialog.open || closing) return;
        helpDialog.classList.add('pp-compare-help-closing');
        const transitions = helpDialog.getAnimations?.() || [];
        if (!transitions.length) {
          helpDialog.close();
          return;
        }
        // Leave the dialog modal and the page locked until the exit has finished.
        const pending = Promise.allSettled(transitions.map((transition) => transition.finished));
        closing = pending;
        pending.then(() => {
          if (closing === pending && helpDialog.open) helpDialog.close();
        });
      }

      help.addEventListener('click', () => {
        if (helpDialog.open) return;
        closing = null;
        helpDialog.classList.remove('pp-compare-help-closing');
        helpDialog.showModal();
      });
      helpDialog.addEventListener('cancel', closeHelp);
      helpDialog.addEventListener('submit', closeHelp);
      helpDialog.addEventListener('close', () => {
        if (!helpDialog.open && !help.hidden) help.focus({ preventScroll: true });
      });
      helpDialog.addEventListener('click', (event) => {
        if (event.target !== helpDialog) return;
        const { left, right, top, bottom } = helpDialog.getBoundingClientRect();
        if (event.clientX < left || event.clientX >= right ||
            event.clientY < top || event.clientY >= bottom) closeHelp(event);
      });
    }

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      compact?.close(false);
      submitComparison({ reveal: true });
    });
    function changePriorityRides(rides) {
      if (results.hidden && !planner.visible()) {
        flagEdited({ refreshPicker: false });
        renderRideChange(rides);
        return;
      }
      submitComparison({ rides });
    }

    useFavorites.addEventListener('click', () => {
      const additions = savedFavoritesForParks().filter(id => !selectedRides.includes(id))
        .slice(0, MAX_RIDES - selectedRides.length);
      if (!additions.length) return;
      changePriorityRides([...selectedRides, ...additions]);
    });
    ridePicker.addEventListener('change', () => {
      const id = ridePicker.value;
      if (id && rideCatalog.has(id) && !selectedRides.includes(id) && selectedRides.length < MAX_RIDES) {
        changePriorityRides([...selectedRides, id]);
      }
    });
    rideList.addEventListener('click', (event) => {
      const id = event.target.closest('[data-remove-ride]')?.dataset.removeRide;
      if (!id) return;
      if (!selectedRides.includes(id)) return;
      changePriorityRides(selectedRides.filter((ride) => ride !== id));
    });
    copy.addEventListener('click', async () => {
      const url = location.href;
      shareFallback.hidden = true;
      status.textContent = '';
      if (navigator.share) {
        try {
          await navigator.share({ title: 'Park Pulse · Compare park days', url });
          return;
        } catch (error) {
          if (error.name === 'AbortError' || location.href !== url || copy.disabled) return;
        }
      }
      try {
        await navigator.clipboard.writeText(url);
        if (location.href === url && !copy.disabled) status.textContent = 'Comparison link copied.';
      } catch {
        if (location.href !== url || copy.disabled) return;
        shareUrl.value = url;
        shareFallback.hidden = false;
        shareUrl.focus();
        shareUrl.select();
        status.textContent = 'Copy the selected link to share this comparison.';
      }
    });

    PPUI.parkCompare.route = () => comparisonRoute;
    PPUI.parkCompare.refreshSchedules = () => {
      refreshSchedules();
      if (location.hash.split('?')[0] !== '#/compare') return;
      const count = rideCatalog.size;
      collectLiveRides();
      if (rideCatalog.size !== count) renderRidePicker();
    };
    window.addEventListener('hashchange', () => syncRoute());
    window.addEventListener('parkpulse:motionchange', () => {
      if (!window.ParkPulseMotion.enabled) stopRideMotion();
    });
    syncRoute();
  }

  PPUI.parkCompare = { mount };
})();
