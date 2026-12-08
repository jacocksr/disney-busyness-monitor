/* Park-day planning with shareable selections and the existing monthly history cache. */
(() => {
  'use strict';

  function mount() {
    const root = document.getElementById('ppParkCompare');
    if (!root) return;
    const form = document.getElementById('ppCompareForm');
    const fields = [
      { park: form.elements.parkA, day: form.elements.dayA },
      { park: form.elements.parkB, day: form.elements.dayB },
    ];
    const status = document.getElementById('ppCompareStatus');
    const results = document.getElementById('ppCompareResults');
    const cards = document.getElementById('ppCompareCards');
    const rideResults = document.getElementById('ppCompareRideResults');
    const rideTable = document.getElementById('ppCompareRideTable');
    const priorities = document.getElementById('ppComparePriorities');
    const ridePicker = document.getElementById('ppCompareRide');
    const ridePickerText = document.getElementById('ppCompareRideText');
    const addRide = document.getElementById('ppCompareAddRide');
    const rideList = document.getElementById('ppCompareRideList');
    const copy = document.getElementById('ppCompareCopy');
    const shareFallback = document.getElementById('ppCompareShareFallback');
    const shareUrl = document.getElementById('ppCompareShareUrl');

    const parkNames = {
      magic_kingdom: 'Magic Kingdom',
      epcot: 'EPCOT',
      hollywood_studios: 'Hollywood Studios',
      animal_kingdom: 'Animal Kingdom',
    };
    const dateFormat = new Intl.DateTimeFormat('en-US', {
      timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric', year: 'numeric',
    });
    const minuteFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });
    const MAX_RIDES = 5;
    const REFERENCE_WEEKS = 8;
    let selectedRides = [];
    let rideCatalog = new Map();
    let displayed;
    let lastRoute;
    let comparisonRoute;
    let generation = 0;

    const dateAtNoon = (day) => new Date(day + 'T12:00:00Z');
    const dateLabel = (day) => dateFormat.format(dateAtNoon(day));
    const validPark = (park) => Object.hasOwn(parkNames, park);
    const validRideId = (ride) => /^\d{1,12}$/.test(ride);
    function validDate(day) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day.startsWith('0000')) return false;
      const date = dateAtNoon(day);
      return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === day;
    }

    function routeFor(options, rides) {
      const [a, b] = options;
      const params = new URLSearchParams({ a: a.park, ad: a.day, b: b.park, bd: b.day });
      rides.forEach((ride) => params.append('ride', ride));
      return '#/compare?' + params.toString();
    }

    function readRoute(hash) {
      const params = new URLSearchParams(hash.split('?')[1]);
      const options = ['a', 'b'].map((key) => ({ park: params.get(key), day: params.get(key + 'd') }));
      if (options.some((option) => !validPark(option.park) || !validDate(option.day)) ||
          (options[0].park === options[1].park && options[0].day === options[1].day)) return null;
      const rides = [...new Set(params.getAll('ride').filter(validRideId))].slice(0, MAX_RIDES);
      return { options, rides };
    }

    function daysFor(option, today) {
      if (option.day <= today) return [option.day];
      const weekday = dateAtNoon(option.day).getUTCDay();
      const yesterday = shiftEasternDay(today, -1);
      const daysBack = (dateAtNoon(yesterday).getUTCDay() - weekday + 7) % 7;
      return Array.from({ length: REFERENCE_WEEKS }, (_, index) =>
        shiftEasternDay(yesterday, -(daysBack + index * 7))
      ).reverse();
    }

    const monthOf = (day) => day.slice(0, 7);
    function monthFor(evidence, day) {
      return evidence.months.get(monthOf(day))?.value;
    }

    function waitStats(evidence, daysForRide) {
      const values = [];
      for (const day of evidence.days) {
        const payload = monthFor(evidence, day);
        const row = payload && daysForRide(payload)?.[day];
        if (Number.isFinite(row?.avg_wait) && row.avg_wait > 0) values.push({ day, row });
      }
      const waits = values.map(({ row }) => row.avg_wait).sort((a, b) => a - b);
      const middle = Math.floor(waits.length / 2);
      const median = waits.length % 2 ? waits[middle] : (waits[middle - 1] + waits[middle]) / 2;
      return { values, waits, median };
    }

    function waitLabel(evidence, stats) {
      if (stats.waits.length) return minuteFormat.format(stats.median) + ' min';
      return evidence.incomplete ? 'History unavailable' : 'No recorded waits';
    }

    function describeSamples(evidence, stats) {
      if (!stats.waits.length) {
        if (evidence.incomplete) return 'Wait evidence could not be loaded.';
        return evidence.future ? 'No comparable weekdays in the available history.' : 'No qualifying summary for this date.';
      }
      if (!evidence.future) return evidence.partial ? 'Today · partial day' : 'Recorded daily average';
      const range = stats.waits.length > 1
        ? minuteFormat.format(stats.waits[0]) + '–' + minuteFormat.format(stats.waits.at(-1)) + ' min observed range'
        : 'Only one comparable day';
      return stats.waits.length + ' of ' + REFERENCE_WEEKS + ' weekdays · ' + range;
    }

    function collectRides(evidenceList) {
      const catalog = new Map();
      for (const evidence of evidenceList) {
        for (const { value } of evidence.months.values()) {
          for (const [id, ride] of Object.entries(value?.rides || {})) {
            if (validRideId(id) && ride.park === evidence.park && ride.qualifies_for_park_average &&
                ride.name && !isExcludedRide(ride.name) && getRideKind(ride) === 'standard') {
              catalog.set(id, ride);
            }
          }
        }
      }
      return catalog;
    }

    function setOptions(options) {
      fields.forEach((field, index) => {
        field.park.value = options[index].park;
        field.day.value = options[index].day;
      });
    }

    function renderRidePicker() {
      const available = [...rideCatalog].filter(([id]) => !selectedRides.includes(id))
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
      priorities.hidden = !available.length && !selectedRides.length;
      const atLimit = selectedRides.length >= MAX_RIDES;
      ridePicker.disabled = atLimit || !available.length;
      addRide.disabled = true;
      if (atLimit) ridePicker.options[0].textContent = 'Five rides selected';
      ridePickerText.textContent = ridePicker.options[0].text;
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
      return details.join(' · ') || 'No hours or ticketed event confirmed for this date.';
    }

    function refreshSchedules() {
      displayed?.forEach((evidence, index) => {
        const node = cards.querySelector('[data-compare-schedule="' + index + '"]');
        if (node) node.textContent = scheduleNote(evidence);
      });
    }

    function renderResults(evidenceList) {
      cards.innerHTML = evidenceList.map((evidence, index) => {
        const stats = waitStats(evidence, (payload) => payload.parks[evidence.park]?.days);
        const exactRideCount = stats.values[0]?.row.ride_count;
        const count = !evidence.future && Number.isFinite(exactRideCount)
          ? ' · ' + exactRideCount + ' qualifying attractions'
          : '';
        const sampleMarkup = evidence.future && stats.values.length
          ? '<details><summary>Recorded dates used</summary><ul>' +
            stats.values.map(({ day, row }) => {
              const event = monthFor(evidence, day)?.special_events?.[evidence.park]?.[day];
              return '<li>' + escapeHtml(dateLabel(day)) + ' · ' + minuteFormat.format(row.avg_wait) + ' min' +
                (event?.name ? ' · ' + escapeHtml(event.name) : '') + '</li>';
            }).join('') + '</ul></details>'
          : '';
        const historyMessage = evidence.incomplete
          ? '<p class="pp-compare-note">Some history could not be loaded. Use Compare options to retry.</p>'
          : '';
        return `<article class="pp-compare-result" aria-labelledby="ppCompareResult${index}">
          <div class="pp-compare-identity">
            <img src="${PARK_EMOJI_IMAGES[evidence.park]}" width="40" height="40" alt="">
            <div><h2 id="ppCompareResult${index}">${parkNames[evidence.park]}</h2>
            <time datetime="${evidence.day}">${escapeHtml(dateLabel(evidence.day))}</time></div>
          </div>
          <p class="pp-compare-label">${evidence.future ? 'Typical posted wait on comparable weekdays' : 'Recorded average posted wait'}</p>
          <p class="pp-compare-value">${waitLabel(evidence, stats)}</p>
          <p class="pp-compare-note">${describeSamples(evidence, stats)}${count}</p>
          <p class="pp-compare-schedule" data-compare-schedule="${index}"></p>
          ${sampleMarkup}${historyMessage}
        </article>`;
      }).join('');
      refreshSchedules();

      rideResults.hidden = !selectedRides.length;
      rideTable.innerHTML = selectedRides.length ? `<table>
        <thead><tr><th scope="col">Attraction</th><th scope="col">Option A</th><th scope="col">Option B</th></tr></thead>
        <tbody>${selectedRides.map((id) => {
          const ride = rideCatalog.get(id);
          const cells = evidenceList.map((evidence) => {
            if (ride && ride.park !== evidence.park) return '<td>Different park</td>';
            const stats = waitStats(evidence, (payload) => {
              const entry = payload.rides[id];
              return entry?.park === evidence.park ? entry.days : null;
            });
            return '<td><strong>' + waitLabel(evidence, stats) + '</strong><small>' +
              describeSamples(evidence, stats) + '</small></td>';
          }).join('');
          return '<tr><th scope="row">' + escapeHtml(ride?.name || 'Ride ' + id) + '</th>' + cells + '</tr>';
        }).join('')}</tbody>
      </table>` : '';
    }

    async function compare(options, token) {
      const today = curveET(new Date()).day;
      const dateSets = options.map((option) => daysFor(option, today));
      // A future event may already be present in a loaded month. Request no future history.
      const months = [...new Set(dateSets.flat().map(monthOf))];
      const settlements = await Promise.allSettled(months.map((month) => PPUI.history.getMonth(month)));
      if (token !== generation) return;
      const byMonth = new Map(months.map((month, index) => [month, settlements[index]]));
      displayed = options.map((option, index) => {
        const days = dateSets[index];
        const sources = [...new Set(days.map(monthOf))];
        return {
          ...option, days, months: byMonth, future: option.day > today, partial: option.day === today,
          incomplete: sources.some((month) => {
            const response = byMonth.get(month);
            return response.status === 'rejected' && response.reason?.code !== 'month_outside_supported_history';
          }),
        };
      });
      rideCatalog = collectRides(displayed);
      renderRidePicker();
      renderResults(displayed);
      const formChanged = options.some((option, index) =>
        option.park !== fields[index].park.value || option.day !== fields[index].day.value
      );
      results.hidden = formChanged;
      results.setAttribute('aria-busy', 'false');
      if (!formChanged) {
        status.textContent = 'Comparison ready.';
        copy.disabled = false;
      }
    }

    function syncRoute(force = false) {
      const hash = location.hash;
      if (!force && hash === lastRoute) return;
      lastRoute = hash;
      const token = ++generation;
      if (hash.split('?')[0] !== '#/compare') return;

      shareFallback.hidden = true;
      copy.disabled = true;
      results.hidden = true;
      displayed = null;
      const parsed = readRoute(hash);
      if (!parsed) {
        const today = curveET(new Date()).day;
        setOptions([1, 2].map((offset) => ({ park: 'magic_kingdom', day: shiftEasternDay(today, offset) })));
        selectedRides = [];
        rideCatalog = new Map();
        renderRidePicker();
        results.setAttribute('aria-busy', 'false');
        status.textContent = hash === '#/compare' ? '' : 'This link has invalid park or date options. Choose two options to continue.';
        return;
      }
      comparisonRoute = hash;
      setOptions(parsed.options);
      selectedRides = parsed.rides;
      renderRidePicker();
      status.textContent = 'Loading recorded wait data…';
      results.setAttribute('aria-busy', 'true');
      compare(parsed.options, token).catch(() => {
        if (token !== generation) return;
        results.setAttribute('aria-busy', 'false');
        status.textContent = 'The comparison could not load. Use Compare options to try again.';
      });
    }

    function submitComparison() {
      const options = fields.map((field) => ({ park: field.park.value, day: field.day.value }));
      const hash = routeFor(options, selectedRides);
      if (!readRoute(hash)) {
        status.textContent = 'Choose a different park or date for each option.';
        return;
      }
      if (location.hash === hash) syncRoute(true);
      else location.hash = hash;
    }

    for (const field of fields) {
      for (const [key, name] of Object.entries(parkNames)) field.park.add(new Option(name, key));
      for (const input of [field.park, field.day]) input.addEventListener('input', () => {
        copy.disabled = true;
        shareFallback.hidden = true;
        results.hidden = true;
        status.textContent = 'Compare options to update the results and share link.';
      });
    }

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      submitComparison();
    });
    ridePicker.addEventListener('change', () => {
      addRide.disabled = !ridePicker.value;
      ridePickerText.textContent = ridePicker.selectedOptions[0]?.text || '';
    });
    addRide.addEventListener('click', () => {
      const id = ridePicker.value;
      if (id && rideCatalog.has(id) && !selectedRides.includes(id) && selectedRides.length < MAX_RIDES) {
        selectedRides.push(id);
        submitComparison();
      }
    });
    rideList.addEventListener('click', (event) => {
      const id = event.target.closest('[data-remove-ride]')?.dataset.removeRide;
      if (!id) return;
      selectedRides = selectedRides.filter((ride) => ride !== id);
      submitComparison();
    });
    copy.addEventListener('click', async () => {
      const url = location.href;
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
    PPUI.parkCompare.refreshSchedules = refreshSchedules;
    window.addEventListener('hashchange', () => syncRoute());
    syncRoute();
  }

  PPUI.parkCompare = { mount };
})();
