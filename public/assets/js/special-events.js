/* Park Pulse special ticketed event badges for the History calendar.
   Reads special_events from the same /api/history-calendar month payload the calendar uses (the browser reuses the cached
   response), then adds a small seasonal icon to the top-right corner of matching day cells for the selected park.
   Only days with a ticketed night are marked: Early Entry, Extended Evening and festivals are not. */
(() => {
  'use strict';
  const API = 'https://wdw-queue-probe.jacocksr.workers.dev/api/history-calendar?month=';
  const MONTH_NAMES = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
  const months = new Map();
  let queued = false;

  function loadMonth(month) {
    if (!months.has(month)) {
      const work = fetch(API + month)
        .then((r) => {
          if (!r.ok) throw new Error('HTTP ' + r.status);
          return r.json();
        })
        .then((p) => (p && p.special_events) || {})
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

  async function decorate() {
    queued = false;
    const calendar = document.getElementById('ppCalendar');
    const shown = shownMonth();
    const park = typeof activeParkKey !== 'undefined' ? activeParkKey : null;
    if (!calendar || !shown || !park) return;
    const month = shown.year + '-' + shown.month;
    const events = await loadMonth(month);
    if (!calendar.isConnected || !events) return;
    const days = events[park] || {};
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

  function schedule() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(decorate);
  }

  function start() {
    const panel = document.querySelector('.heatmap-panel');
    if (!panel) return;
    new MutationObserver(schedule).observe(panel, { childList: true, subtree: true });
    window.addEventListener('pageshow', schedule);
    schedule();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
})();
