/* All-parks history and ticketed-event badges for the active calendar payload. */
(() => {
  'use strict';
  const PARKS = [
    ['magic_kingdom', 'Magic Kingdom'],
    ['epcot', 'EPCOT'],
    ['hollywood_studios', 'Hollywood Studios'],
    ['animal_kingdom', 'Animal Kingdom'],
  ];
  const parkName = (key) => PARKS.find((p) => p[0] === key)?.[1] || key;
  let allParks = false;
  let allRide = 'park';
  let selectedAllDay = null;

  const esc = (s) =>
    String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const finite = (n) => typeof n === 'number' && Number.isFinite(n);
  const band = (v) => (!finite(v) ? 'none' : v < 15 ? 'short' : v < 30 ? 'medium' : v < 45 ? 'long' : v < 60 ? 'longer' : 'longest');
  function etDay() {
    const p = Object.fromEntries(
      new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' })
        .formatToParts(new Date())
        .map((x) => [x.type, x.value]),
    );
    return p.year + '-' + p.month + '-' + p.day;
  }
  function dateLabel(day) {
    return new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }).format(
      new Date(day + 'T12:00:00Z'),
    );
  }

  /* ---------- Special event badges ---------- */
  function decorateBadges(calendar, park, payload) {
    const days = payload.special_events?.[park] || {};
    const icons = new Set();
    calendar.querySelectorAll('.pp-calendar-cell').forEach((cell) => {
      const event = days[cell.querySelector('time')?.dateTime];
      if (!event) return;
      const badge = document.createElement('span');
      badge.className = 'pp-event-badge';
      badge.setAttribute('aria-hidden', 'true');
      badge.textContent = event.icon || '✨';
      icons.add(badge.textContent);
      cell.append(badge);
      cell.setAttribute('aria-label', cell.getAttribute('aria-label') + ' · ' + (event.name || 'Special Ticketed Event'));
    });
    const legend = document.querySelector('.pp-history-legend');
    const existing = legend?.querySelector('.pp-event-legend');
    const label = [...icons].join(' ') + ' Special ticketed event';
    if (legend && icons.size && !existing) {
      const item = document.createElement('span');
      item.className = 'pp-event-legend';
      item.textContent = label;
      legend.append(item);
    } else if (existing && !icons.size) existing.remove();
    else if (existing && existing.textContent !== label) existing.textContent = label;
  }

  /* ---------- All parks switch and dropdown ---------- */
  function mount(root, redraw) {
    const label = document.createElement('label');
    label.className = 'pp-motion-control pp-allparks-control';
    label.htmlFor = 'ppAllParks';
    label.innerHTML =
      '<span class="pp-motion-label">All parks</span>' +
      '<input type="checkbox" role="switch" class="pp-motion-input" id="ppAllParks">' +
      '<span class="pp-motion-track" aria-hidden="true"></span>' +
      '<span class="pp-motion-state" aria-hidden="true">Off</span>';
    root.querySelector('.pp-history-actions').prepend(label);
    label.querySelector('input').addEventListener('change', (event) => {
      allParks = event.target.checked;
      resetSelection();
      redraw();
    });
  }

  function resetSelection() {
    allRide = 'park';
    selectedAllDay = null;
    const input = document.getElementById('ppAllParks');
    input.checked = allParks;
    input.parentElement.querySelector('.pp-motion-state').textContent = allParks ? 'On' : 'Off';
  }

  function ridesByPark(payload, qualifies) {
    const groups = new Map(PARKS.map(([key]) => [key, []]));
    for (const [id, r] of Object.entries(payload?.rides || {})) {
      if (r?.name && r.park && r.qualifies_for_park_average && qualifies(r) && groups.has(r.park)) groups.get(r.park).push([id, r.name]);
    }
    for (const list of groups.values()) list.sort((a, b) => a[1].localeCompare(b[1]));
    return groups;
  }

  function fillAllOptions(select, payload, qualifies) {
    const groups = ridesByPark(payload, qualifies);
    if (![...groups.values()].some((list) => list.some(([id]) => id === allRide))) allRide = 'park';
    let html = '<option value="park">All parks average</option>';
    for (const [key, list] of groups) {
      if (!list.length) continue;
      html += '<optgroup label="' + esc(parkName(key)) + '">' + list.map(([id, name]) => '<option value="' + esc(id) + '">' + esc(name) + '</option>').join('') + '</optgroup>';
    }
    select.innerHTML = html;
    select.value = allRide;
  }

  /* ---------- All parks rendering ---------- */
  function aggregate(payload, day) {
    const values = [];
    for (const [key] of PARKS) {
      const v = payload?.parks?.[key]?.days?.[day];
      if (finite(v?.avg_wait)) values.push({ key, avg: v.avg_wait });
    }
    if (!values.length) return null;
    return { avg: values.reduce((a, b) => a + b.avg, 0) / values.length, count: values.length, values };
  }

  function dayData(payload, day) {
    if (allRide === 'park') return aggregate(payload, day);
    const v = payload?.rides?.[allRide]?.days?.[day];
    return finite(v?.avg_wait) ? { avg: v.avg_wait, count: 1, ride: v } : null;
  }

  function renderAll(calendar, monthKey, payload) {
    const today = etDay();
    const [year, month] = monthKey.split('-').map(Number);
    const first = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
    const count = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const isPark = allRide === 'park';
    let html = weekdays.map((w) => '<div class="pp-weekday" aria-hidden="true">' + w + '</div>').join('');
    for (let i = 0; i < first; i++) html += '<div class="pp-calendar-blank" aria-hidden="true"></div>';
    for (let d = 1; d <= count; d++) {
      const date = monthKey + '-' + String(d).padStart(2, '0');
      const future = date > today;
      const agg = future ? null : dayData(payload, date);
      const isToday = date === today;
      const partialNote = isToday ? 'Today · partial' : isPark && agg && agg.count < PARKS.length ? agg.count + ' of 4 parks' : '';
      const description = future
        ? 'Future — not a forecast'
        : agg
          ? Math.round(agg.avg) + ' minute average' + (isPark ? ' across ' + agg.count + ' parks' : '') + (isToday ? ', partial day' : '')
          : 'No recorded positive-wait summary';
      const inner =
        '<time datetime="' + date + '">' + d + '</time><span class="pp-cell-value">' +
        (future ? 'Future' : agg ? '<span class="pp-cell-number">' + Math.round(agg.avg) + '</span><small class="pp-cell-unit">min</small>' : '—') +
        '</span>' + (partialNote ? '<small class="pp-cell-partial">' + partialNote + '</small>' : '');
      const classes = 'pp-calendar-cell pp-band-' + (agg ? band(agg.avg) : 'none') + (future ? ' pp-future' : '');
      html += agg
        ? '<button type="button" class="' + classes + '" data-pp-allday="' + date + '" aria-pressed="' + String(selectedAllDay === date) +
          '" aria-label="' + esc(dateLabel(date) + ': ' + description) + '">' + inner + '</button>'
        : '<div class="' + classes + '" aria-label="' + esc(dateLabel(date) + ': ' + description) + '">' + inner + '</div>';
    }
    calendar.innerHTML = html;
    const coverage = document.getElementById('ppHistoryCoverage');
    if (coverage) {
      const r = payload?.rides?.[allRide];
      coverage.textContent = isPark
        ? 'All parks · Equal-weight average of the park averages that have a recorded summary that day (each park is itself an equal-weight average of qualifying attraction-day means). Recorded observations do not establish a complete day. Calendar dates use Eastern park time.'
        : (r?.name || 'Attraction') + ' · ' + parkName(r?.park) + ' · Positive open-wait readings from completed hourly rollups. Recorded observations do not establish a complete day. Calendar dates use Eastern park time.';
    }
    if (selectedAllDay && selectedAllDay.slice(0, 7) === monthKey) renderDetail(payload, selectedAllDay);
    else document.getElementById('ppDayOverview')?.replaceChildren();
  }

  function renderDetail(payload, day) {
    const host = document.getElementById('ppDayOverview');
    if (!host) return;
    if (allRide === 'park') {
      const agg = aggregate(payload, day);
      if (!agg) return;
      const rows = PARKS.map(([key, name]) => {
        const v = agg.values.find((x) => x.key === key);
        return '<tr><td>' + esc(name) + '</td><td>' + (v ? Math.round(v.avg) + ' min' : '—') + '</td></tr>';
      }).join('');
      host.innerHTML =
        '<div class="pp-history-list-header"><h3>' + esc(dateLabel(day)) + '</h3><p>Park averages for this day. The all-parks number is their equal-weight mean.</p></div>' +
        '<table class="pp-history-table pp-all-table"><thead><tr><th>Park</th><th>Average wait</th></tr></thead><tbody>' + rows + '</tbody></table>';
      return;
    }
    const r = payload?.rides?.[allRide];
    const v = r?.days?.[day];
    if (!r || !finite(v?.avg_wait)) return;
    host.innerHTML =
      '<div class="pp-history-list-header"><h3>' + esc(r.name) + '</h3><p>' + esc(parkName(r.park)) + ' · ' + esc(dateLabel(day)) + ' · ' +
      Math.round(v.avg_wait) + ' min average' + (finite(v.peak_wait) ? ', peak ' + Math.round(v.peak_wait) + ' min' : '') + '</p></div>' +
      '<button type="button" class="pp-all-graph" data-pp-ride="' + esc(allRide) + '" data-pp-ride-day="' + esc(day) + '" data-pp-ride-park="' + esc(r.park) + '">View graph</button>';
  }

  PPUI.calendarExtras = {
    mount,
    isAllParks: () => allParks,
    fillAllOptions,
    renderAll,
    decorateBadges,
    resetPark() {
      allParks = false;
      resetSelection();
    },
    selectRide(value) {
      allRide = value;
      selectedAllDay = null;
    },
    selectDay(root, payload, day) {
      selectedAllDay = day;
      root.querySelectorAll('[data-pp-allday]').forEach((button) => {
        button.setAttribute('aria-pressed', String(button.dataset.ppAllday === day));
      });
      renderDetail(payload, day);
    },
  };
})();
