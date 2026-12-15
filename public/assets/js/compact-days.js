'use strict';
/* Compact Compare cards. The existing form still owns all selections. */
PPUI.compactDays = function ({ root, fields, optionGrid, parkKeys, parkNames }) {
  const art = ['MK', 'EPCOT', 'HS', 'AK'];
  const date = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
  const panel = document.createElement('div');
  panel.className = 'pp-day-editor';
  panel.id = 'ppDayEditor';
  panel.inert = true;
  panel.innerHTML = `<div><div class="pp-editor-content">
    <div class="pp-editor-title"><strong></strong><button type="button">Done</button></div>
    <div class="pp-editor-inputs"></div>
  </div></div>`;
  const inputs = panel.querySelector('.pp-editor-inputs');
  const title = panel.querySelector('strong');
  const animationsEnabled = () => window.ParkPulseMotion?.enabled && !matchMedia('(prefers-reduced-motion: reduce)').matches;
  const fade = node => {
    if (!animationsEnabled()) return;
    node.getAnimations().find(a => a.id === 'pp-day-change')?.cancel();
    node.animate([{ opacity: .45 }, { opacity: 1 }],
      { id: 'pp-day-change', duration: 240, easing: 'cubic-bezier(.22,.61,.36,1)' });
  };
  let active;
  root.classList.add('pp-compact-days');
  root.querySelector('.pp-compare-intro').textContent = 'Tap a card to change the park or date.';
  const add = root.querySelector('#ppAddOption');
  add.parentElement.hidden = true;
  optionGrid.append(panel, add);

  function paint(field) {
    const { tile, park, day } = field;
    const label = 'Edit Option ' + field.option + ', ' + parkNames[park] + ', ' + day.value;
    if (tile.getAttribute('aria-label') === label) return;
    if (tile.hasAttribute('aria-label')) fade(tile);
    const prefix = '/images/' + art[parkKeys.indexOf(park)] + 'Card';
    tile.style.setProperty('--day-dark', 'url("' + prefix + 'Dark-small.webp")');
    tile.style.setProperty('--day-light', 'url("' + prefix + 'Light-small.webp")');
    tile.querySelector('img').src = PARK_EMOJI_IMAGES[park];
    tile.querySelector('strong').textContent = parkNames[park];
    tile.querySelector('time').textContent = day.value ? date.format(new Date(day.value + 'T12:00:00Z')) : 'Choose date';
    tile.setAttribute('aria-label', label);
  }
  function restoreControls() {
    for (const item of fields) {
      if (inputs.contains(item.controls)) item.card.append(item.controls);
    }
  }
  function close(focus = true) {
    if (!active) return;
    const field = active;
    active = null;
    field.tile.setAttribute('aria-expanded', 'false');
    panel.inert = true;
    panel.classList.remove('expanded');
    if (focus) field.tile.focus({ preventScroll: true });
    const animations = panel.getAnimations();
    if (!animations.length) restoreControls();
    else Promise.allSettled(animations.map(animation => animation.finished)).then(() => {
      if (!active) restoreControls();
    });
  }
  function open(field) {
    if (active === field) return close();
    const switching = Boolean(active);
    close(false);
    restoreControls();
    active = field;
    inputs.append(field.controls);
    panel.dataset.option = field.option;
    panel.style.gridRow = fields.indexOf(field) < 2 ? '2' : '4';
    title.textContent = 'Option ' + field.option;
    panel.inert = false;
    field.tile.setAttribute('aria-expanded', 'true');
    panel.classList.add('expanded');
    if (switching) fade(panel.querySelector('.pp-editor-content'));
    field.group.querySelector(':checked')?.focus({ preventScroll: true });
    // Keep the date above the dock on short screens after the panel opens.
    Promise.allSettled(panel.getAnimations().map(animation => animation.finished)).then(() => {
      if (active !== field) return;
      const bottom = document.querySelector('#ppNavigation .pp-tab-center .pp-tab-icon')?.getBoundingClientRect().top || innerHeight;
      const overflow = panel.getBoundingClientRect().bottom - bottom + 16;
      if (overflow > 0) window.scrollBy({ top: overflow, behavior: animationsEnabled() ? 'smooth' : 'instant' });
    });
  }
  fields.forEach((field, index) => {
    const { card, option, group, day } = field;
    const controls = field.controls = document.createElement('div');
    controls.append(group.previousElementSibling, group, day.closest('label'));
    const tile = field.tile = document.createElement('button');
    tile.type = 'button';
    tile.className = 'pp-day-tile';
    tile.setAttribute('aria-expanded', 'false');
    tile.setAttribute('aria-controls', panel.id);
    tile.innerHTML = `<span class="pp-day-letter">Option ${option}</span>
      <span class="pp-day-name"><img width="32" height="32" alt=""><strong></strong></span>
      <span class="pp-tile-footer"><time></time>
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
          <path d="m15 5 4 4M4 20l5-1L21 7a2.83 2.83 0 0 0-4-4L5 15z"/>
        </svg>
      </span>`;
    card.dataset.option = option;
    card.style.gridArea = (index < 2 ? 1 : 3) + ' / ' + (index % 2 + 1);
    card.querySelector('legend').after(tile);
    card.append(controls);
    tile.addEventListener('click', () => open(field));
    day.addEventListener('invalid', () => { if (active !== field) open(field); });
  });
  panel.querySelector('button').addEventListener('click', () => {
    if (active?.day.reportValidity()) close();
  });
  panel.addEventListener('keydown', event => {
    if (event.key === 'Escape') { event.preventDefault(); close(); }
  });
  return { open, close, paint };
};
