/* Park Pulse History calendar add-ons (pairs with assets/css/special-events.css).
   1. Special ticketed event badges: a small seasonal icon in the top-right of a day cell, for the selected park.
      Reads special_events from the same /api/history-calendar month payload the calendar uses.
      Only ticketed nights are marked: Early Entry, Extended Evening and festivals are not.
   2. All parks view: an "All parks" switch (same look as the Animations switch). When on, the Explore dropdown lists
      every attraction from every park, and its first option, "All parks average", shows one equal-weight average of
      the four park averages per day. Picking an attraction shows that attraction's daily averages.
      Event badges are hidden in this view because an event belongs to one park.
   Both add-ons only read the month payload and decorate the calendar that history.js draws. */
(() => {
  'use strict';
  const API = 'https://wdw-queue-probe.jacocksr.workers.dev/api/history-calendar?month=';
  const MONTH_NAMES = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
  const PARKS = [
    ['magic_kingdom', 'Magic Kingdom'],
    ['epcot', 'EPCOT'],
    ['hollywood_studios', 'Hollywood Studios'],
    ['animal_kingdom', 'Animal Kingdom'],
  ];
  const parkName = (key) => PARKS.find((p) => p[0] === key)?.[1] || key;
  const months = new Map();
  let queued = false;
  let allParks = false;
  let allRide = 'park';
  let parkWhenOn = null;
  let selectedAllDay = null;

  function loadPayload(month) {
    if (!months.has(month)) {
      const work = fetch(API + month)
        .then((r) => {
          if (!r.ok) throw new Error('HTTP ' + r.status);
          return r.json();
        })
        .catch(() => {
          months.delete(month);
          return null;
        });
      months.set(month, work);
    }
    return months.get(month);
  }

  function shownMonth() {
    const text = (document.querySelector('.pp-month-navigation h3')?.textContent || '').trim().toLowerCase();
    const m = text.match(/([a-z]+)\s+(\d{4})/);
    const index = m ? MONTH_NAMES.indexOf(m[1]) : -1;
    return index < 0 ? null : { year: m[2], month: String(index + 1).padStart(2, '0') };
  }

  function cellDay(cell, shown) {
    const stamp = cell.querySelector('time')?.getAttribute('datetime') || '';
    if (/^\d{4}-\d{2}-\d{2}/.test(stamp)) return stamp.slice(0, 10);
    const n = parseInt(cell.querySelector('time')?.textContent || '', 10);
    return Number.isInteger(n) && shown ? shown.year + '-' + shown.month + '-' + String(n).padStart(2, '0') : null;
  }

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
  function clearBadges(calendar) {
    calendar.querySelectorAll('.pp-event-badge, .pp-event-text').forEach((n) => n.remove());
    document.querySelectorAll('.pp-event-legend').forEach((n) => n.remove());
  }

  function decorateBadges(calendar, shown, payload) {
    const park = typeof activeParkKey !== 'undefined' ? activeParkKey : null;
    const days = (payload?.special_events || {})[park] || {};
    const icons = new Set();
    calendar.querySelectorAll('.pp-calendar-cell').forEach((cell) => {
      const day = cellDay(cell, shown);
      const event = day && days[day];
      const badge = cell.querySelector('.pp-event-badge');
      if (!event) {
        if (badge) {
          badge.remove();
          cell.querySelector('.pp-event-text')?.remove();
        }
        return;
      }
      icons.add(event.icon || '✨');
      if (badge && badge.dataset.day === day && badge.textContent === (event.icon || '✨')) return;
      cell.querySelectorAll('.pp-event-badge, .pp-event-text').forEach((n) => n.remove());
      const icon = document.createElement('span');
      icon.className = 'pp-event-badge';
      icon.dataset.day = day;
      icon.setAttribute('aria-hidden', 'true');
      icon.textContent = event.icon || '✨';
      const text = document.createElement('span');
      text.className = 'pp-sr-only pp-event-text';
      text.textContent = 'Special ticketed event: ' + (event.name || 'Special Ticketed Event');
      cell.append(icon, text);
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
  function ensureSwitch() {
    const actions = document.querySelector('.pp-history-actions');
    if (!actions || document.getElementById('ppAllParks')) return;
    const label = document.createElement('label');
    label.className = 'pp-motion-control pp-allparks-control';
    label.htmlFor = 'ppAllParks';
    label.innerHTML =
      '<span class="pp-motion-label">All parks</span>' +
      '<input type="checkbox" role="switch" class="pp-motion-input" id="ppAllParks">' +
      '<span class="pp-motion-track" aria-hidden="true"></span>' +
      '<span class="pp-motion-state" aria-hidden="true">Off</span>';
    actions.prepend(label);
    label.querySelector('input').addEventListener('change', (e) => setAllParks(e.target.checked));
    document.getElementById('ppHistoryRefresh')?.addEventListener('click', () => {
      months.clear();
      schedule();
    });
    document.getElementById('ppHistoryAttraction')?.addEventListener('change', (e) => {
      if (!allParks) return;
      allRide = e.target.value || 'park';
      selectedAllDay = null;
      document.getElementById('ppCalendar')?.querySelectorAll('.pp-all-marker').forEach((n) => n.remove());
      schedule();
    });
  }

  function syncSwitch() {
    const input = document.getElementById('ppAllParks');
    if (!input) return;
    input.checked = allParks;
    const state = input.parentElement?.querySelector('.pp-motion-state');
    if (state) state.textContent = allParks ? 'On' : 'Off';
  }

  function ridesByPark(payload) {
    const groups = new Map(PARKS.map(([key]) => [key, []]));
    for (const [id, r] of Object.entries(payload?.rides || {})) {
      if (r?.name && r.park && r.qualifies_for_park_average && groups.has(r.park)) groups.get(r.park).push([id, r.name]);
    }
    for (const list of groups.values()) list.sort((a, b) => a[1].localeCompare(b[1]));
    return groups;
  }

  function fillAllOptions(payload) {
    const select = document.getElementById('ppHistoryAttraction');
    if (!select || select.querySelector('optgroup')) return;
    if (allRide !== 'park' && !payload?.rides?.[allRide]) allRide = 'park';
    let html = '<option value="park">All parks average</option>';
    for (const [key, list] of ridesByPark(payload)) {
      if (!list.length) continue;
      html += '<optgroup label="' + esc(parkName(key)) + '">' + list.map(([id, name]) => '<option value="' + esc(id) + '">' + esc(name) + '</option>').join('') + '</optgroup>';
    }
    select.innerHTML = html;
    select.value = allRide;
  }

  function fillParkOptions(payload) {
    const select = document.getElementById('ppHistoryAttraction');
    if (!select) return;
    const park = typeof activeParkKey !== 'undefined' ? activeParkKey : null;
    const list = ridesByPark(payload).get(park) || [];
    select.innerHTML =
      '<option value="park">Park average</option>' + list.map(([id, name]) => '<option value="' + esc(id) + '">' + esc(name) + '</option>').join('');
    select.value = 'park';
  }

  async function setAllParks(on) {
    allParks = on;
    allRide = 'park';
    selectedAllDay = null;
    parkWhenOn = typeof activeParkKey !== 'undefined' ? activeParkKey : null;
    syncSwitch();
    const calendar = document.getElementById('ppCalendar');
    const select = document.getElementById('ppHistoryAttraction');
    if (calendar) {
      if (on) calendar.dataset.ppAll = 'on';
      else delete calendar.dataset.ppAll;
    }
    if (on) {
      select?.querySelectorAll('optgroup').forEach((n) => n.remove());
      calendar?.querySelectorAll('.pp-all-marker').forEach((n) => n.remove());
      if (calendar) clearBadges(calendar);
      schedule();
      return;
    }
    document.getElementById('ppDayOverview')?.replaceChildren();
    const shown = shownMonth();
    const payload = shown ? await loadPayload(shown.year + '-' + shown.month) : null;
    fillParkOptions(payload);
    // Let history.js redraw its own calendar for the selected park.
    select?.dispatchEvent(new Event('change'));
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

  function renderAll(calendar, shown, payload) {
    const today = etDay();
    const year = Number(shown.year);
    const month = Number(shown.month);
    const first = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
    const count = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const isPark = allRide === 'park';
    let html = weekdays.map((w) => '<div class="pp-weekday" aria-hidden="true">' + w + '</div>').join('');
    for (let i = 0; i < first; i++) html += '<div class="pp-calendar-blank" aria-hidden="true"></div>';
    for (let d = 1; d <= count; d++) {
      const date = shown.year + '-' + shown.month + '-' + String(d).padStart(2, '0');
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
    calendar.innerHTML = html + '<span class="pp-all-marker" hidden></span>';
    const coverage = document.getElementById('ppHistoryCoverage');
    if (coverage) {
      const r = payload?.rides?.[allRide];
      coverage.textContent = isPark
        ? 'All parks · Equal-weight average of the park averages that have a recorded summary that day (each park is itself an equal-weight average of qualifying attraction-day means). Recorded observations do not establish a complete day. Calendar dates use Eastern park time.'
        : (r?.name || 'Attraction') + ' · ' + parkName(r?.park) + ' · Positive open-wait readings from completed hourly rollups. Recorded observations do not establish a complete day. Calendar dates use Eastern park time.';
    }
    if (selectedAllDay && selectedAllDay.slice(0, 7) === shown.year + '-' + shown.month) renderDetail(payload, selectedAllDay);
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

  /* ---------- Orchestration ---------- */
  async function decorate() {
    queued = false;
    ensureSwitch();
    const calendar = document.getElementById('ppCalendar');
    const shown = shownMonth();
    if (!calendar || !shown) return;
    const month = shown.year + '-' + shown.month;
    const park = typeof activeParkKey !== 'undefined' ? activeParkKey : null;
    if (allParks && park !== parkWhenOn) {
      setAllParks(false);
      return;
    }
    const hasCells = calendar.querySelector('.pp-calendar-cell');
    if (allParks) {
      if (!hasCells || calendar.querySelector('.pp-all-marker')) return;
      const payload = await loadPayload(month);
      if (!allParks || !calendar.isConnected) return;
      if (!payload) {
        setAllParks(false);
        const coverage = document.getElementById('ppHistoryCoverage');
        if (coverage) coverage.textContent = 'The all-parks view could not load this month. Showing the selected park.';
        return;
      }
      if (shownMonth()?.month !== shown.month || calendar.querySelector('.pp-all-marker')) return;
      fillAllOptions(payload);
      renderAll(calendar, shown, payload);
      return;
    }
    if (!park || !hasCells) return;
    const payload = await loadPayload(month);
    if (!calendar.isConnected || !payload || allParks) return;
    decorateBadges(calendar, shown, payload);
  }

  function schedule() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(decorate);
  }

  function start() {
    const panel = document.querySelector('.heatmap-panel');
    if (!panel) return;
    panel.addEventListener('click', (e) => {
      const graph = e.target.closest?.('.pp-all-graph');
      if (graph) {
        // history.js opens the graph; correct the park name it shows for another park's attraction.
        setTimeout(() => {
          const land = document.getElementById('rideModalLand');
          const wrong = parkData?.parks?.[activeParkKey]?.name;
          const right = parkData?.parks?.[graph.dataset.ppRidePark]?.name;
          if (land && wrong && right && wrong !== right && land.textContent.includes(wrong)) land.textContent = land.textContent.replace(wrong, right);
        }, 0);
        return;
      }
      const cell = e.target.closest?.('[data-pp-allday]');
      if (!cell || !allParks) return;
      selectedAllDay = cell.dataset.ppAllday;
      panel.querySelectorAll('[data-pp-allday]').forEach((b) => b.setAttribute('aria-pressed', String(b === cell)));
      const shown = shownMonth();
      if (shown) loadPayload(shown.year + '-' + shown.month).then((p) => p && renderDetail(p, selectedAllDay));
    });
    new MutationObserver(schedule).observe(panel, { childList: true, subtree: true });
    window.addEventListener('pageshow', schedule);
    schedule();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
})();
