/* Shared popular ride shortcuts for Attractions and Compare. */
(() => {
  'use strict';

  const popular = {
    animal_kingdom: ['4439', '113', '4438', '110'],
    epcot: ['10093', '8956', '160', '2679'],
    magic_kingdom: ['11527', '129', '130', '13630'],
    hollywood_studios: ['5476', '123', '16342', '6361'],
  };

  function list(park, names) {
    return (popular[park] || []).filter(id => names.has(id))
      .map(id => [id, id === '110' ? 'Expedition Everest' : names.get(id)]);
  }

  function checkbox(id, name, onChange) {
    const label = document.createElement('label');
    const box = document.createElement('input');
    const mark = document.createElement('span');
    box.type = 'checkbox';
    box.value = id;
    mark.className = 'pp-attraction-check';
    mark.setAttribute('aria-hidden', 'true');
    box.addEventListener('change', () => onChange(id, box.checked));
    label.append(box, mark, document.createTextNode(name));
    return label;
  }

  window.ParkPulseRidePicks = { list, checkbox };
})();
