/* Park-day planning with shareable selections and the existing monthly history cache. */
(() => {
  'use strict';

  function mount() {
    const root = document.getElementById('ppParkCompare');
    if (!root) return;
    const form = document.getElementById('ppCompareForm');
    const fields = ['A', 'B'].map((option) => ({
      park: 'magic_kingdom',
      group: root.querySelector('[data-compare-parks="' + option + '"]'),
      name: root.querySelector('[data-compare-park-name="' + option + '"]'),
      day: form.elements['day' + option],
      option,
    }));
    const advice = document.getElementById('ppCompareAdvice');
    const swap = document.getElementById('ppCompareSwap');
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
    const ridePicker = document.getElementById('ppCompareRide');
    const ridePickerText = document.getElementById('ppCompareRideText');
    const addRide = document.getElementById('ppCompareAddRide');
    const rideList = document.getElementById('ppCompareRideList');
    const rideFeedback = document.getElementById('ppCompareRideFeedback');
    const copy = document.getElementById('ppCompareCopy');
    const reset = document.getElementById('ppCompareReset');
    const shareFallback = document.getElementById('ppCompareShareFallback');
    const shareUrl = document.getElementById('ppCompareShareUrl');

    const parkNames = {
      magic_kingdom: 'Magic Kingdom',
      epcot: 'EPCOT',
      hollywood_studios: 'Hollywood Studios',
      animal_kingdom: 'Animal Kingdom',
    };
    const parkKeys = Object.keys(parkNames);
    const dateFormat = new Intl.DateTimeFormat('en-US', {
      timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric', year: 'numeric',
    });
    const minuteFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });
    const MAX_RIDES = 5;
    const REFERENCE_WEEKS = 8;
    const MIN_REFERENCE_DAYS = 4;
    const MIN_WAIT_DIFFERENCE = 3;
    let selectedRides = [];
    let rideCatalog = new Map();
    let displayed;
    let lastRoute;
    let comparisonRoute;
    let revealRoute;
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
      const waits = [];
      for (const day of evidence.days) {
        const payload = monthFor(evidence, day);
        const wait = payload && daysForRide(payload)?.[day]?.avg_wait;
        if (Number.isFinite(wait) && wait > 0) waits.push(wait);
      }
      waits.sort((a, b) => a - b);
      const middle = Math.floor(waits.length / 2);
      const median = waits.length % 2 ? waits[middle] : (waits[middle - 1] + waits[middle]) / 2;
      return { count: waits.length, median };
    }

    function waitLabel(evidence, stats) {
      if (stats.count) return minuteFormat.format(stats.median) + ' min';
      return evidence.incomplete ? 'History unavailable' : 'No recorded waits';
    }

    function rideWaitStats(evidence, id) {
      return waitStats(evidence, (payload) => {
        const entry = payload.rides[id];
        return entry?.park === evidence.park ? entry.days : null;
      });
    }

    function renderAdvice(evidenceList, parkStats, rideStats) {
      const [a, b] = evidenceList;
      // A recommendation compares two completed observations or two historical estimates.
      // Every chosen ride must have enough evidence on both sides to drive a recommendation.
      const enough = (evidence, stats) =>
        !evidence.partial && !evidence.incomplete && stats.count >= (evidence.future ? MIN_REFERENCE_DAYS : 1);
      const comparable = a.future === b.future &&
        evidenceList.every((evidence, index) => enough(evidence, parkStats[index]) &&
          rideStats.every((ride) => enough(evidence, ride.stats[index])));
      delete advice.dataset.option;
      advice.classList.toggle('pp-compare-advice-warning', !comparable);
      if (!comparable) {
        advice.textContent = 'Not enough data to recommend an option.';
        return;
      }

      const averages = rideStats.length
        ? evidenceList.map((_, index) =>
          rideStats.reduce((sum, ride) => sum + ride.stats[index].median, 0) / rideStats.length)
        : parkStats.map((stats) => stats.median);
      const difference = averages[0] - averages[1];
      if (Math.abs(difference) < MIN_WAIT_DIFFERENCE) {
        advice.textContent = 'Waits look similar for both options.';
        return;
      }
      const better = difference > 0 ? 'B' : 'A';
      advice.dataset.option = better;
      advice.textContent = 'Option ' + better + (a.future ? ' looks better for shorter waits' : ' had shorter waits') +
        (rideStats.length ? ' for your priority rides.' : ' overall.');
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

    function selectPark(field, park) {
      field.park = park;
      field.group.style.setProperty('--compare-park-index', parkKeys.indexOf(park));
      field.name.textContent = parkNames[park];
      for (const input of field.group.querySelectorAll('input')) input.checked = input.value === park;
    }

    function setOptions(options) {
      fields.forEach((field, index) => {
        selectPark(field, options[index].park);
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
      return details.join(' · ');
    }

    function refreshSchedules() {
      displayed?.forEach((evidence, index) => {
        const node = cards.querySelector('[data-compare-schedule="' + index + '"]');
        if (node) node.textContent = scheduleNote(evidence);
      });
    }

    const parkWaitStats = (evidenceList) => evidenceList.map((evidence) =>
      waitStats(evidence, (payload) => payload.parks[evidence.park]?.days));

    function renderRideResults(evidenceList, parkStats = parkWaitStats(evidenceList)) {
      const rides = selectedRides.map((id) => ({
        id,
        ride: rideCatalog.get(id),
        stats: evidenceList.map((evidence) => rideWaitStats(evidence, id)),
      }));
      renderAdvice(evidenceList, parkStats, rides);
      rideResults.hidden = !selectedRides.length;
      rideTable.innerHTML = selectedRides.length ? `<table>
        <thead><tr><th scope="col">Attraction</th><th scope="col">Option A</th><th scope="col">Option B</th></tr></thead>
        <tbody>${rides.map(({ id, ride, stats }) => {
          const cells = evidenceList.map((evidence, index) => {
            if (ride && ride.park !== evidence.park) return '<td>Different park</td>';
            return '<td><strong>' + waitLabel(evidence, stats[index]) + '</strong></td>';
          }).join('');
          return '<tr><th scope="row">' + escapeHtml(ride?.name || 'Ride ' + id) + '</th>' + cells + '</tr>';
        }).join('')}</tbody>
      </table>` : '';
    }

    function renderResults(evidenceList) {
      const parkStats = parkWaitStats(evidenceList);
      renderRideResults(evidenceList, parkStats);
      cards.innerHTML = evidenceList.map((evidence, index) => {
        const stats = parkStats[index];
        const option = index === 0 ? 'Option A' : 'Option B';
        return `<article class="pp-compare-result" aria-labelledby="ppCompareResult${index}">
          <p class="pp-compare-option-label">${option}</p>
          <div class="pp-compare-identity">
            <img src="${PARK_EMOJI_IMAGES[evidence.park]}" width="40" height="40" alt="">
            <div><h2 id="ppCompareResult${index}">${parkNames[evidence.park]}</h2>
            <time datetime="${evidence.day}">${escapeHtml(dateLabel(evidence.day))}</time></div>
          </div>
          <p class="pp-compare-label">${evidence.future ? 'Typical posted wait' : 'Recorded average wait'}</p>
          <p class="pp-compare-value">${waitLabel(evidence, stats)}</p>
          ${evidence.partial ? '<p class="pp-compare-note">Partial day</p>' : ''}
          <p class="pp-compare-schedule" data-compare-schedule="${index}"></p>
        </article>`;
      }).join('');
      refreshSchedules();
    }

    function stopRideMotion() {
      for (const animation of root.getAnimations?.({ subtree: true }) || []) {
        if (animation.id === 'pp-compare-ride-change') animation.cancel();
      }
    }

    function renderRideChange(rides) {
      const animate = window.ParkPulseMotion?.enabled && typeof root.animate === 'function';
      const updateResults = !results.hidden && displayed;
      const rideOutput = rideResults.parentElement;
      const panels = updateResults ? [priorities, advice.parentElement, rideOutput] : [priorities];
      const chips = () => [...rideList.querySelectorAll('[data-remove-ride]')];
      const panelBounds = new Map(animate ? panels.map((panel) => [panel, panel.getBoundingClientRect()]) : []);
      const previousChips = animate ? chips() : [];
      const positions = new Map(previousChips.map((chip) =>
        [chip.dataset.removeRide, chip.getBoundingClientRect()]));
      const previousAdvice = advice.textContent;
      const active = document.activeElement;
      const removed = active?.dataset.removeRide;
      const oldIndex = selectedRides.indexOf(removed);
      const added = rides.find((id) => !selectedRides.includes(id));
      const dropped = selectedRides.find((id) => !rides.includes(id));
      const leavingResults = animate && updateResults && !rides.length && !rideResults.hidden ? {
        node: rideResults.cloneNode(true), bounds: rideResults.getBoundingClientRect(),
      } : null;
      stopRideMotion();

      selectedRides = rides;
      renderRidePicker();
      if (updateResults) renderRideResults(displayed);

      if (active === addRide || removed) {
        const fallback = ridePicker.disabled ? form.querySelector('[type="submit"]') : ridePicker;
        const next = removed ? chips()[Math.min(oldIndex, rides.length - 1)] : null;
        (next || fallback).focus({ preventScroll: true });
      }
      if (rideFeedback) {
        const name = rideCatalog.get(added || dropped)?.name;
        rideFeedback.textContent = name ? name + (added ? ' added to priority rides.' : ' removed from priority rides.') : '';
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
      if (leavingResults) {
        fadeOut(leavingResults.node, leavingResults.bounds, rideOutput, panelBounds.get(rideOutput));
      }
      if (added) motion(addRide, [{ borderColor: 'var(--teal)', boxShadow: '0 0 0 2px var(--teal)' }, {}]);
      if (updateResults && rides.length) motion(rideTable, [{ opacity: .55 }, { opacity: 1 }]);
      if (previousAdvice !== advice.textContent) motion(advice, [{ opacity: .55 }, { opacity: 1 }]);
    }

    async function compare(options, token, swapping) {
      const today = curveET(new Date()).day;
      const rides = selectedRides;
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
      cards.classList.toggle('pp-compare-swapping', swapping);
      renderResults(displayed);
      const formChanged = rides !== selectedRides || options.some((option, index) =>
        option.park !== fields[index].park || option.day !== fields[index].day.value
      );
      results.hidden = formChanged;
      results.setAttribute('aria-busy', 'false');
      if (!formChanged) {
        if (!swapping) status.textContent = '';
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
        stopRideMotion();
        if (helpDialog?.open) helpDialog.close();
        return;
      }

      const parsed = readRoute(hash);
      shareFallback.hidden = true;
      if (!force && parsed && previousRoute?.startsWith('#/compare?') && !results.hidden && displayed &&
          displayed.every((option, index) => option.park === parsed.options[index].park &&
            option.day === parsed.options[index].day)) {
        comparisonRoute = hash;
        renderRideChange(parsed.rides);
        return;
      }

      stopRideMotion();
      copy.disabled = true;
      if (!swapping) results.hidden = true;
      displayed = null;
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
      if (!swapping) status.textContent = 'Loading recorded wait data…';
      results.setAttribute('aria-busy', 'true');
      compare(parsed.options, token, swapping).catch(() => {
        if (token !== generation) return;
        results.hidden = true;
        results.setAttribute('aria-busy', 'false');
        status.textContent = 'The comparison could not load. Use Compare options to try again.';
      });
    }

    const selectedOptions = () => fields.map((field) => ({ park: field.park, day: field.day.value }));

    function submitComparison({ reveal = false, rides = selectedRides } = {}) {
      const hash = routeFor(selectedOptions(), rides);
      if (!readRoute(hash)) {
        status.textContent = 'Choose a different park or date for each option.';
        return;
      }
      revealRoute = reveal ? hash : null;
      if (location.hash === hash) syncRoute(true);
      else location.hash = hash;
    }

    function flagEdited() {
      stopRideMotion();
      copy.disabled = true;
      shareFallback.hidden = true;
      results.hidden = true;
      status.textContent = 'Compare options to update the results and share link.';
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
      field.day.addEventListener('input', flagEdited);
    }

    function replaceCompareRoute(hash, options) {
      history.replaceState(history.state, '', hash);
      syncRoute(true, options);
      document.querySelector('#ppNavigation [data-tab="compare"]')?.setAttribute('href', hash);
    }

    swap?.addEventListener('click', () => {
      const compared = !results.hidden;
      setOptions(selectedOptions().reverse());
      swap.toggleAttribute('data-swapped');
      if (compared) {
        replaceCompareRoute(routeFor(selectedOptions(), selectedRides), { swapping: true });
      } else {
        flagEdited();
      }
      status.textContent = 'Swapped Option A and Option B.';
    });

    reset?.addEventListener('click', () => {
      comparisonRoute = null;
      swap?.removeAttribute('data-swapped');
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
      submitComparison({ reveal: true });
    });
    ridePicker.addEventListener('change', () => {
      addRide.disabled = !ridePicker.value;
      ridePickerText.textContent = ridePicker.selectedOptions[0]?.text || '';
    });
    function changePriorityRides(rides) {
      if (results.hidden) {
        flagEdited();
        renderRideChange(rides);
        return;
      }
      submitComparison({ rides });
    }

    addRide.addEventListener('click', () => {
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
    window.addEventListener('parkpulse:motionchange', () => {
      if (!window.ParkPulseMotion.enabled) stopRideMotion();
    });
    syncRoute();
  }

  PPUI.parkCompare = { mount };
})();
