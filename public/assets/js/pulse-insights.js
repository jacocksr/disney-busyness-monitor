(() => {
  'use strict';

  const key = 'pp_insight_voice';
  const voices = {
    guide: {
      name: 'Friendly Guide',
      emoji: '🙂',
      relative: ['Here’s how the day stacks up.', 'Let’s look at your options.',
        'Here’s what I’d keep in mind.', 'Let’s start with the wait times.', 'Here’s my take.'],
      example: '“I’d start at EPCOT and save Magic Kingdom for later.”',
      tie: (a, b) => 'I’d call it a draw between ' + a + ' and ' + b + '.',
      pick: a => 'For shorter lines, I’d go with ' + a + '.',
    },
    brief: {
      name: 'Direct', compact: true,
      emoji: '➡️',
      example: '“EPCOT first. Magic Kingdom later.”',
      tie: (a, b) => a + ' and ' + b + ' are nearly tied.',
      pick: a => 'Shortest waits at ' + a + '.',
    },
    playful: {
      name: 'Pixie Dust',
      emoji: '✨',
      relative: ['A little pixie dust for your park plans!', 'Let’s peek behind the magic!',
        'Time to unfold the map!', 'The wait times have a story to tell!', 'Your next adventure awaits!'],
      example: '“Kick off the magic at EPCOT, then make your way to Magic Kingdom!”',
      tie: (a, b) => 'Photo finish! ' + a + ' and ' + b + ' are neck and neck.',
      pick: a => 'My pick for a little less line time? ' + a + '!',
    },
    dry: {
      name: 'Dry Wit',
      emoji: '😏',
      example: '“EPCOT first. The line at Magic Kingdom can miss us for a bit.”',
      relative: [
        'Apparently every park has its own definition of a short line.',
        'The turnstiles have declined to comment.',
        'Your feet asked me to look into this.',
        'I checked the waits. The souvenir shops have generously offered to fill any spare time.',
        'Good news. Standing still is entirely optional for some of your vacation.',
      ],
      pick: a => 'I’d pick ' + a + '. We can admire the railings another time.',
      tie: (a, b) => a + ' and ' + b + ' are practically tied. At last, a job for the snack menu.',
    },
    chaos: {
      name: 'Full Chaos',
      emoji: '🔥',
      example: '“EPCOT first. I did not refinance the house to stare at the back of Gary’s neck.”',
      relative: [
        'The family group chat has had six weeks to decide. I’m staging a coup.',
        'I ran the numbers twice. Once for you, once for the uncle who insists he knows a shortcut.',
        'We paid to ride a roller coaster. Why are we in a committed relationship with a handrail?',
        'I have reviewed the queues and will be filing for joint custody of your remaining daylight.',
        'I refuse to spend this vacation slowly learning a stranger’s entire family history from the back of a matching T-shirt.',
        'I’ve convened a summit of three ponchos and a suspiciously warm water bottle.',
        'The spreadsheet has spoken. Anyone who says “let’s just wing it” is carrying the stroller.',
      ],
      pick: a => a + ' wins. Someone tell the switchbacks we’re seeing other railings.',
      tie: (a, b) => a + ' and ' + b + ' are tied for custody of your afternoon. The stroller has been subpoenaed.',
    },
  };
  const voiceOrder = ['brief', 'guide', 'playful', 'dry', 'chaos'];
  let voice = 'guide';
  try {
    const saved = localStorage.getItem(key);
    if (Object.hasOwn(voices, saved)) voice = saved;
  } catch { /* Keep the default when storage is blocked. */ }

  function settings(dialog) {
    const section = document.createElement('section');
    section.className = 'pp-settings-section';
    section.innerHTML = `<h3><label for="ppInsightVoice">Pulse Insights personality</label></h3>
      <div class="pp-voice-scale">
        <input type="range" id="ppInsightVoice" min="0" max="${voiceOrder.length - 1}" step="1" aria-describedby="ppVoiceExample">
        <div class="pp-voice-track" aria-hidden="true">${voiceOrder.map(() => '<i></i>').join('')}</div>
        <div class="pp-voice-stops">${voiceOrder.map(id => `<button type="button" tabindex="-1" data-voice="${id}">
          <span class="pp-voice-emoji" aria-hidden="true">${voices[id].emoji}</span>
          <span>${voices[id].name}</span></button>`).join('')}</div>
      </div>
      <p id="ppVoiceExample"></p>`;
    const slider = section.querySelector('input');
    const stops = section.querySelectorAll('button');
    const sample = section.querySelector('p');
    function choose(id) {
      const index = voiceOrder.indexOf(id);
      slider.value = index;
      slider.setAttribute('aria-valuetext', voices[id].name);
      section.style.setProperty('--voice-position', index * 100 / (voiceOrder.length - 1) + '%');
      stops.forEach(stop => stop.setAttribute('aria-pressed', String(stop.dataset.voice === id)));
      sample.textContent = voices[id].example;
      if (voice === id) return;
      voice = id;
      if (window.ParkPulseMotion?.enabled && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
        sample.animate([{ opacity: .35 }, { opacity: 1 }], { duration: 200 });
      }
      try { localStorage.setItem(key, voice); } catch { /* Session only. */ }
      window.dispatchEvent(new Event('parkpulse:voicechange'));
    }
    choose(voice);
    slider.addEventListener('input', () => choose(voiceOrder[slider.valueAsNumber]));
    stops.forEach(stop => stop.addEventListener('click', () => {
      choose(stop.dataset.voice);
      slider.focus({ preventScroll: true });
    }));
    dialog.append(section);
  }

  const { insightWindow } = PulseAnalytics;
  const slot = () => Math.floor(Date.now() / insightWindow);
  const expires = () => (slot() + 1) * insightWindow;

  function introduction(current) {
    const { facts, request, future } = current;
    const { reason, winner, order, difference } = facts.decision;
    if (reason) return facts.summary;
    const style = voices[voice];
    const turn = slot();
    const opening = style.relative?.[turn % style.relative.length];
    if (request.mode === 'planner') {
      if (style.compact) return facts.summary;
      return opening + ' ' + facts.summary;
    }
    const [best, next] = order;
    const label = i => {
      const { day, park } = request.options[i];
      const name = PulseAnalytics.parkNames[park];
      if (request.options.filter(o => o.park === park).length === 1) return name;
      return name + ' on ' + new Date(day + 'T12:00Z').toLocaleDateString('en-US',
        { month: 'short', day: 'numeric', timeZone: 'UTC' });
    };
    const a = label(best), b = label(next);
    const gap = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 }).format(difference);
    const unit = gap === '1' ? ' minute' : ' minutes';
    const subject = request.rides.length ? 'Your picks' : 'Park-wide waits';
    const basis = future ? ' typically average ' : ' averaged ';
    const amount = gap + unit;
    if (style.compact) {
      const result = winner ? a + ' leads ' + b + '.' : style.tie(a, b);
      const metric = future ? 'Estimated gap' : 'Recorded gap';
      return [result + ' ' + metric + ' per ride is ' + amount + '.',
        metric + ' of ' + amount + ' per ride. ' + result,
        result + ' ' + amount + ' apart per ride' + (future ? ' (estimated).' : '.')][turn % 3];
    }
    const pick = winner ? a + ' has the shorter waits.' : a + ' and ' + b + ' are close.';
    const lead = turn % 5 === 2 ? (winner ? style.pick(a) : style.tie(a, b)) : opening + ' ' + pick;
    if (winner) {
      const comparison = turn % 2
        ? 'At ' + b + ', ' + subject.toLowerCase() + basis + amount + ' more per ride.'
        : subject + basis + amount + ' less per ride than at ' + b + '.';
      return lead + ' ' + comparison;
    }
    if (difference < .05) return lead + ' ' + subject + basis + 'the same wait.';
    return lead + ' ' + (future ? 'The estimated gap' : 'The gap') +
      (request.rides.length ? ' for your favorites' : '') + ' is just ' + amount + ' per ride.';
  }

  const reactions = new Map();
  let pauseUntil = 0;
  // Both the inline route and the expanded insight use the same half-hour slot.
  const hopLines = {
    brief: [
      (a, b, t) => `${a} first, then ${b} for the ${t} stop.`,
      (a, b, t) => `Morning at ${a}. ${b} for ${t}.`,
      (a, b, t) => `Start at ${a}. Make ${b} your ${t} stop.`,
      (a, b, t) => `Go from ${a} in the morning to ${b} for ${t}.`,
      (a, b, t) => `Save ${b} for ${t}. Visit ${a} first.`,
    ],
    guide: [
      (a, b, t) => `I’d start at ${a} and make ${b} your ${t} stop.`,
      (a, b, t) => `I’d save ${b} for ${t} and spend the morning at ${a}.`,
      (a, b, t) => `How about a morning at ${a}, then ${b} for ${t}?`,
      (a, b, t) => `Try ${a} first. Give yourself time to get to ${b} for ${t}.`,
      (a, b, t) => `My pick is ${a} in the morning, with ${b} as your ${t} stop.`,
    ],
    playful: [
      (a, b, t) => `Kick off the morning at ${a}, then make ${b} your ${t} stop!`,
      (a, b, t) => `First chapter, ${a}. The ${t} sequel takes you to ${b}!`,
      (a, b, t) => `Start the magic at ${a}. Save ${b} for your ${t} adventure!`,
      (a, b, t) => `Give ${a} the opening act and ${b} the ${t} spotlight!`,
      (a, b, t) => `Put a star by ${a} for the morning and ${b} for ${t}!`,
    ],
    dry: [
      'A rare win for feet.',
      'The queue railings will try to move on.',
      'A little less time to study the back of a stranger’s hat.',
      'Your shoes have approved the itinerary.',
      'The family meeting is hereby adjourned.',
      'Less time in line. A bold vacation strategy.',
      'Please hold your applause until everyone has found the stroller.',
    ],
    chaos: [
      'The snack council has spoken. Dissenters will be issued a single warm grape.',
      'Tell Dad to stand down. His shortcut involves a lake.',
      'The stroller convoy has its orders. Somebody wake the navigator.',
      'I’ve briefed the matching shirts. One of them is already facing the wrong way.',
      'The popcorn bucket called an emergency meeting. This was the only motion that passed.',
      'Put the spreadsheet down, Gary. We’re going outside.',
      'My work here is done. I shall now retire to a bench in the shade.',
    ],
  };
  const hopTies = {
    brief: ['Either order works.', 'Similar waits both ways.', 'No clear advantage either way.',
      'Both routes are close.', 'Little difference in line time.'],
    guide: ['Either order works. Start with the park you’re most excited about.',
      'It’s close. Which park is easier to reach first?', 'Similar waits either way. Let your reservations decide.',
      'Both routes look good. I’d start with your favorite ride.', 'It’s a close call. Check park hours before choosing.'],
    playful: ['Photo finish! Let your favorite ride decide.', 'Both routes sparkle. Pick your opening act!',
      'It’s close! Which park gets the first wish?', 'Either order works. Follow your snack map!',
      'Two routes, nearly the same waits. Let the youngest explorer choose!'],
    dry: ['Either order works. Let the nearest bakery break the tie.', 'It’s close. Your feet have a vote.',
      'Similar waits both ways. A win for whoever booked lunch.', 'Either order works. Try the radical option of starting nearby.',
      'Too close to call. The snack menu finally gets a say.'],
    chaos: ['Either order works. Give the map to the toddler. We ride at dawn.',
      'Too close to call. Release the ceremonial coin.', 'Both orders work. Whoever packed the ponchos is now in charge.',
      'It’s close. Settle this like adults. Rock, paper, scissors. Best of seventeen.',
      'Either order works. The council has dissolved into a heated debate about waffles.'],
  };

  function hopAdvice({ first, last, end, gap, similar }) {
    const turn = slot();
    const lines = (similar ? hopTies : hopLines)[voice];
    const line = lines[turn % lines.length];
    if (similar) return line;
    const route = typeof line === 'function' ? line(first, last, end) :
      `${first} first. Then ${last} for the ${end} stop. ${line}`;
    return route + ' About ' + gap + ' min less in line than the reverse order.';
  }

  const clearLead = {
    brief: [
      'Check priority rides.', 'Review closing time.', 'Compare ride waits.',
      'Check ride availability.', 'Review wait trends.', 'Check your top ride.', 'Allow for travel time.',
    ],
    guide: [
      'I’d check your must-do ride before heading over.',
      'Take a peek at the wait trends before you go.',
      'How much time would you have before closing?',
      'Check how your favorites stack up against the park average.',
      'I’d start with the ride you’d hate to miss.',
      'If you’re hopping, factor in the trip over.',
      'See which of your favorites are running right now.',
    ],
    playful: [
      'Let your wish list lead the way!',
      'Give your must-do ride a little moment in the spotlight.',
      'A quick peek at the ride board can save a little magic.',
      'Which adventure gets the first spot on your map?',
      'Check the clock before you set off on your quest!',
      'Every great adventure deserves a snack stop.',
      'Give your favorite ride first dibs on the day.',
    ],
    dry: [
      'Your feet requested a second opinion.',
      'The queue railings can cope without you.',
      'A glance at your favorite ride might spare us a plot twist.',
      'Consult the wait board before declaring victory.',
      'The map has a plan. Your shoes may have amendments.',
      'A park average has yet to ride anything.',
      'Check the closing time. The clock remains quite stubborn.',
    ],
    chaos: [
      'The family group chat can stand down. The spreadsheet has spoken.',
      'Somebody tell the stroller convoy we have coordinates.',
      'Check your favorite ride before Dad starts speed-walking with intent.',
      'The council of overheated ankles has reached a verdict.',
      'Fold the map. The turkey leg is our flag now.',
      'Alert the matching shirts. We have a destination.',
      'I’ve consulted the numbers and a deeply opinionated popcorn bucket.',
    ],
  };
  const closeRace = {
    brief: ['Compare favorites.', 'Check travel time.', 'Check park hours.', 'Compare ride availability.', 'Consider reservations.'],
    guide: [
      'I’d let your must-do rides decide.', 'Which park is closer?',
      'Check which park gives you more time before closing.',
      'I’d go where you have a dining reservation.', 'See which favorites are running first.',
    ],
    playful: [
      'Let your favorite ride cast the deciding spell!', 'Which snack is calling your name?',
      'Give the youngest explorer the deciding vote!', 'Follow the shortest path to your next adventure!',
      'Let your wish list pick the winner!',
    ],
    dry: [
      'A rare chance to let lunch settle the debate.', 'Your feet vote for whichever is closer.',
      'A perfectly respectable excuse to pick by dessert.', 'The reservation has veto power.',
      'Your favorite ride may have a stronger opinion.',
    ],
    chaos: [
      'Hand the map to the toddler. Democracy has failed.',
      'Quick, which park has the snack you’ve been talking about since March?',
      'Release the emergency family poll. Give them twelve seconds.',
      'The Dole Whip is melting. The committee has lost its chair.',
      'The numbers have abandoned us. Summon the person with the reservations.',
    ],
  };

  // Remember only the last generated reply per voice and situation, never park or ride history.
  function reactionExpiry(key, line) {
    try {
      const id = 'pp_last_reaction/' + key;
      const last = JSON.parse(localStorage.getItem(id) || 'null');
      if (last?.line === line && last.until <= expires()) return last.until;
      localStorage.setItem(id, JSON.stringify({ line, until: expires() }));
    } catch { /* Rotation still works without persistent storage. */ }
    return expires();
  }

  function overview(rows, delayed, expanded, refresh) {
    const pct = rows[0].comp.pctDiff;
    const gap = rows[1] ? rows[1].comp.pctDiff - pct : Infinity;
    const relative = pct === 0 ? 'right around normal' : Math.abs(pct) + '% ' + (pct < 0 ? 'below' : 'above') + ' usual';
    const fact = (delayed ? 'At the last update, waits were ' : 'Waits here are ') + relative + '.';
    if (delayed || !rows[1]) return { text: fact + (!rows[1] ? ' Only this park has enough data to compare.' : '') };
    const situation = gap === 0 ? 'tied' : gap <= 3 ? 'close' : pct > 0 ? 'busy' : pct < -10 ? 'quiet' : 'normal';
    const context = situation === 'tied' ? ' It’s a tie on rounded waits versus usual.' :
      situation === 'close' ? ' Just ' + gap + ' percentage point' + (gap === 1 ? '' : 's') + ' ahead.' :
      situation === 'busy' ? ' That’s the smallest increase among these parks.' : '';
    const lines = (gap <= 3 ? closeRace : clearLead)[voice];
    const local = lines[slot() % lines.length];
    const key = voice + '/' + situation;
    const windowEnd = expires();
    let entry = reactions.get(key);
    const previous = entry?.line || entry?.previous;
    if (entry?.until <= Date.now()) entry = null;
    if (expanded && !entry && location.hostname === PulseAnalytics.previewHost && Date.now() >= pauseUntil) {
      entry = { previous, until: Math.min(windowEnd, Date.now() + 60000) };
      reactions.set(key, entry);
      fetch('/api/insights', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'overview', tone: voice, situation, useAI: true }),
        signal: AbortSignal.timeout?.(3200),
      }).then(response => {
        if (response.status === 429 || response.status === 403) pauseUntil = Date.now() + 60000;
        return response.ok ? response.json() : null;
      }).then(result => {
        if (result?.source !== 'ai-assisted' || typeof result.line !== 'string' || !result.line || result.line.length > 86) return;
        const now = Date.now();
        if (now >= windowEnd || reactions.get(key) !== entry) return;
        const until = reactionExpiry(key, result.line);
        if (until <= now || previous === result.line) {
          entry.until = expires();
          return;
        }
        entry.until = until;
        entry.line = result.line;
        // Re-read the active park and voice instead of writing into an old card.
        refresh();
      }).catch(() => {});
    }
    return { text: [fact + context, entry?.line || local].filter(Boolean).join(' '), assisted: Boolean(entry?.line) };
  }

  const attractionChoices = new Map();
  let attractionContext;
  let attractionPanel;
  let attractionTimer;
  let favoritesPanel;
  const popularRides = {
    animal_kingdom: ['4439', '113'],
    epcot: ['10093', '8956', '160', '2679'],
    magic_kingdom: ['11527', '129', '130', '13630'],
    hollywood_studios: ['5476', '123', '16342', '6361'],
  };
  const rideVoice = {
    brief: ['Start there. Keep the alternative in mind.'],
    guide: ['I’d start there and keep a backup in mind. You don’t have to decide the whole park day at once.',
      'Make that your first stop if you’re nearby. You can reassess once you’ve checked it off.'],
    playful: ['Give your ride list a little pixie dust. Start there and let the rest of the adventure unfold.',
      'Call it the opening scene. You can decide what gets the sequel after that.'],
    dry: ['Your feet have filed their recommendation. For once, they make a compelling case.',
      'We have a plan, which is inconvenient for everyone enjoying the debate.'],
    chaos: [
      'I asked the Dole Whip for advice. It melted on the witness stand.',
      'The poncho has formed a committee. Its only finding is that everyone should stop unfolding it.',
      'The turkey leg has declared itself king. It would like the itinerary delivered on a velvet napkin.',
      'The stroller GPS said recalculating. The toddler took it personally and now runs transportation.',
      'The Mickey pretzel has retained counsel. It insists the salt was planted.',
      'The souvenir popcorn bucket has entered the chat. It demands a speaking role and its own seat.',
      'The gift shop receipt has called a family meeting. Nobody can afford to attend.',
      'The churro says it saw everything. Unfortunately, the witness has been eaten.',
      'A wet sock has offered to lead the expedition. Morale is low, but attendance is mandatory.',
      'The Mickey ice cream bar has stepped down. It cited irreconcilable differences with the sun.',
      'The park map is holding a press conference. The only reporter is a furious pigeon.',
      'The cinnamon roll has obstructed the road. Local authorities are calling it breakfast.',
      'The belt bag has seized the itinerary. It refuses to release the sunscreen without a vote.',
      'The sneakers have unionized. They want a bench and an apology delivered in writing.',
    ],
  };
  const priorityLimit = 5;
  const priorityStorageKey = 'pp_attraction_priorities';
  const priorities = new Map();
  let priorityPickerKey;
  try {
    const saved = JSON.parse(localStorage.getItem(priorityStorageKey) || '{}');
    for (const park of ['magic_kingdom', 'epcot', 'hollywood_studios', 'animal_kingdom']) {
      const ids = saved?.[park];
      if (Array.isArray(ids)) priorities.set(park, [...new Set(ids.filter(id => typeof id === 'string' && PulseAnalytics.validRideId(id)))].slice(0, priorityLimit));
    }
  } catch { /* Storage is optional. */ }

  function changePriority(id, remove, restoreCheckbox = false) {
    const context = attractionContext;
    if (!context?.parkKey) return;
    const selected = priorities.get(context.parkKey) || [];
    if (remove) {
      if (!selected.includes(id)) return;
      priorities.set(context.parkKey, selected.filter(value => value !== id));
    } else {
      if (!id || selected.length >= priorityLimit || selected.includes(id) ||
          !context.catalog.some(ride => String(ride.id) === id)) return;
      priorities.set(context.parkKey, [...selected, id]);
    }
    try {
      localStorage.setItem(priorityStorageKey, JSON.stringify(Object.fromEntries(priorities)));
    } catch { /* Keep choices for this session. */ }
    renderAttractions();
    if (restoreCheckbox || remove || favoritesPanel.querySelector('select').disabled) {
      const checkbox = restoreCheckbox && [...favoritesPanel.querySelectorAll('input')].find(input => input.value === id);
      (checkbox || favoritesPanel.querySelector('select:not(:disabled), input:not(:disabled), .pp-attraction-priority-list button'))
        ?.focus({ preventScroll: true });
    }
  }

  function renderPriorityPicker(context, ids) {
    const catalog = context?.catalog || [];
    favoritesPanel.hidden = !context?.parkKey;
    const key = JSON.stringify([context?.parkKey, ids, catalog.map(r => [String(r.id), r.name])]);
    if (key === priorityPickerKey) return;
    priorityPickerKey = key;
    const picker = favoritesPanel.querySelector('#ppAttractionPriority');
    const list = favoritesPanel.querySelector('.pp-attraction-priority-list');
    const names = new Map(catalog.map(r => [String(r.id), r.name]));
    const popular = (popularRides[context?.parkKey] || []).filter(id => names.has(id));
    const full = ids.length >= priorityLimit;
    const group = favoritesPanel.querySelector('#ppAttractionPopular');
    group.hidden = !popular.length;
    group.querySelector('div').replaceChildren(...popular.map(id => {
      const label = document.createElement('label');
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.value = id;
      box.checked = ids.includes(id);
      box.disabled = full && !box.checked;
      box.addEventListener('change', () => changePriority(id, !box.checked, true));
      label.append(box, document.createTextNode(names.get(id)));
      return label;
    }));
    const options = [...names].filter(([id]) => !ids.includes(id) && !popular.includes(id))
      .sort((a, b) => a[1].localeCompare(b[1]));
    picker.replaceChildren(new Option(full ? 'Five rides selected' : options.length ? 'Choose a ride' : 'No more rides available', ''),
      ...options.map(([id, name]) => new Option(name, id)));
    picker.disabled = full || options.length === 0;
    favoritesPanel.querySelector('#ppAttractionCount').textContent = ids.length + ' / ' + priorityLimit;
    list.replaceChildren(...ids.filter(id => !popular.includes(id)).map(id => {
      const item = document.createElement('li');
      const button = document.createElement('button');
      const name = names.get(id) || 'Unavailable ride';
      button.type = 'button';
      button.textContent = name + ' ×';
      button.setAttribute('aria-label', 'Remove ' + name);
      button.addEventListener('click', () => changePriority(id, true));
      item.append(button);
      return item;
    }));
  }

  function attractions(context) {
    attractionContext = context;
    if (!attractionPanel) {
      attractionPanel = document.getElementById('ppAttractionInsights');
      favoritesPanel = document.getElementById('ppAttractionFavorites');
      if (!attractionPanel || !favoritesPanel) return;
      attractionPanel.addEventListener('toggle', renderAttractions);
      const picker = favoritesPanel.querySelector('#ppAttractionPriority');
      picker.addEventListener('change', () => changePriority(picker.value, false));
      window.addEventListener('hashchange', () => queueMicrotask(renderAttractions));
      document.addEventListener('visibilitychange', renderAttractions);
      window.addEventListener('parkpulse:voicechange', renderAttractions);
    }
    renderAttractions();
  }

  function renderAttractions() {
    clearTimeout(attractionTimer);
    if (!attractionPanel || !favoritesPanel || document.hidden) return;
    const context = attractionContext;
    const ids = priorities.get(context?.parkKey) || [];
    renderPriorityPicker(context, ids);
    if (!attractionPanel.open || !attractionPanel.getClientRects().length) return;
    const pick = attractionPanel.querySelector('.pp-attraction-pick');
    const detail = attractionPanel.querySelector('.pp-attraction-detail');
    const source = attractionPanel.querySelector('.pp-attraction-source');
    const scope = attractionPanel.querySelector('.pp-attraction-scope');
    const unavailable = attractionPanel.querySelector('.pp-attraction-unavailable');
    const personality = attractionPanel.querySelector('.pp-attraction-voice');
    const why = attractionPanel.querySelector('.pp-attraction-why');
    const selected = new Set(ids);
    const hasPriorities = ids.length > 0;
    const candidates = hasPriorities ? context?.catalog : context?.rides;
    const put = (node, text) => { if (node.textContent !== text) node.textContent = text; };
    const now = Date.now();
    const maxAge = 20 * 60000;
    const stamp = Date.parse(context?.stamp);
    const isFresh = (time) => Number.isFinite(time) && time <= now + 60000 && time + maxAge > now;
    const phase = context?.phase;
    const regularHours = phase?.phase === 'open' && !phase.clearingQueues && !phase.isSpecialEvent;
    const rides = regularHours && isFresh(stamp)
      ? (candidates || []).filter(r => r.is_open === true && Number.isFinite(r.wait_time) && r.wait_time > 0 &&
        isFresh(Date.parse(r.last_updated))).sort((a, b) => a.wait_time - b.wait_time || a.name.localeCompare(b.name))
      : [];
    put(scope, context?.park
      ? context.park + (hasPriorities ? ' · Park-wide waits, weighted for your favorites' : context.filtered ? ' · Matching attractions' : ' · Posted standby waits')
      : 'Posted standby waits');
    let message = '';
    let tip = '';
    let assisted = false;
    let missing = '';
    let reaction = '';
    let reason = '';
    let scene = 'general';
    if (hasPriorities && regularHours && isFresh(stamp)) {
      const reported = new Set(rides.map(r => String(r.id)));
      const names = new Map((candidates || []).map(r => [String(r.id), r.name]));
      const notReporting = ids.filter(id => !reported.has(id)).map(id => names.get(id) || 'an unavailable ride');
      if (notReporting.length) missing = 'No fresh posted wait for ' + notReporting.join(', ') + '.';
    }
    if (!rides.length) {
      message = !hasPriorities && context?.filtered && regularHours && isFresh(stamp)
        ? 'No fresh posted standby waits match this search.'
        : 'Ride picks are available when attractions are posting fresh standby waits during regular park hours.';
    } else {
      const [first, second] = rides;
      const line = r => r.name + ' · ' + r.wait_time + ' min';
      const choices = new Map();
      if (hasPriorities) {
        // A favorite can justify a modestly longer line, not an arbitrarily long one.
        const ranked = rides.map(ride => {
          const favorite = selected.has(String(ride.id));
          const saving = Math.max(0, (context.typical?.(ride.id) || 0) - ride.wait_time);
          return { ride, favorite, saving, score: ride.wait_time - (favorite ? 12 : 0) - Math.min(12, saving * .4) };
        }).sort((a, b) => a.score - b.score || Number(b.favorite) - Number(a.favorite) || a.ride.wait_time - b.ride.wait_time);
        const best = ranked[0];
        const favoriteBackup = ranked.find(row => row.favorite && row !== best);
        if (best.favorite) {
          scene = best.saving >= 10 ? 'value' : 'favorite';
          const extra = best.ride.wait_time - first.wait_time;
          if (extra > 0) reason = 'The posted wait is ' + extra + ' min longer than the quickest option, ' +
            (best.saving >= 10 ? 'but this favorite is still running below its usual wait.' : 'but it’s a ride you saved.');
          else reason = 'You can check off a favorite without passing up a shorter posted wait.';
        } else if (favoriteBackup) {
          scene = 'quick';
          const extra = favoriteBackup.ride.wait_time - best.ride.wait_time;
          if (extra > 0) reason = 'This saves ' + extra + ' min of posted standby wait versus the next best favorite. ' +
            'If that favorite is a must-do, the extra line time may still be worth it.';
        }
        const savingText = row => line(row.ride) + ', about ' + row.saving + ' min below its usual wait at this hour.';
        message = (best.favorite ? 'Favorite worth riding now: ' : 'Best option right now: ') +
          (best.saving >= 10 ? savingText(best) : line(best.ride) + '.');
        if (favoriteBackup) choices.set('favorite', (best.favorite ? 'Another favorite: ' : 'Prefer a favorite? ') +
          (favoriteBackup.saving >= 10 ? savingText(favoriteBackup) : line(favoriteBackup.ride) + '.'));
        if (first !== best.ride && first !== favoriteBackup?.ride)
          choices.set('fastest', 'Want the shortest line instead? ' + line(first) + '.');
        const backup = ranked.find(row => row !== best && row.ride !== first && row !== favoriteBackup);
        if (backup) choices.set('alternative', 'Another option: ' + line(backup.ride) + '.');
      } else {
        message = (second?.wait_time === first.wait_time ? 'Tied for shortest: ' : 'Shortest posted wait: ') + line(first) + '.';
        if (second) choices.set('alternate', 'Next shortest posted wait: ' + line(second) + '.');
        const nearby = first.land && rides.slice(2).find(r => r.land === first.land && r.wait_time <= Math.min(30, first.wait_time + 10));
        if (nearby) choices.set('nearby', 'Staying in ' + first.land + '? ' + line(nearby) + '.');
        const quick = rides.filter(r => r.wait_time <= 20).length;
        if (quick >= 2) choices.set('quick', quick + ' listed attractions are posting waits of 20 min or less.');
      }
      const codes = [...choices.keys()].sort();
      let reply;
      const variations = rideVoice[voice];
      const turn = slot();
      reaction = variations[(turn + (voice === 'chaos' ? 5 : 0)) % variations.length];
      if (codes.length && location.hostname === PulseAnalytics.previewHost) {
        const key = voice + '/' + scene + '/' + codes.join('/');
        reply = attractionChoices.get(key);
        if (reply?.turn !== turn) reply = null;
        if (!reply && now >= pauseUntil) {
          reply = { turn };
          attractionChoices.set(key, reply);
          const pending = reply;
          fetch('/api/insights', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ mode: 'attractions', choices: codes, tone: voice, scene, useAI: true }),
            signal: AbortSignal.timeout?.(3200),
          }).then(response => {
            if (response.status === 429 || response.status === 403) pauseUntil = Date.now() + 60000;
            return response.ok ? response.json() : null;
          }).then(result => {
            if (turn !== slot() || result?.source !== 'ai-assisted' || !codes.includes(result.choice)) return;
            pending.choice = result.choice;
            if (typeof result.line === 'string' && result.line.length <= 190 &&
                reactionExpiry('attractions/' + key, result.line) > Date.now()) pending.line = result.line;
            renderAttractions(); // Re-read the current park and filter before showing any advice.
          }).catch(() => {});
        }
      }
      assisted = Boolean(reply?.choice && choices.has(reply.choice));
      if (assisted && reply.line) reaction = reply.line;
      tip = (assisted ? choices.get(reply.choice) : choices.values().next().value) || '';
      const refreshAt = Math.min(expires(), stamp + maxAge, ...rides.map(r => Date.parse(r.last_updated) + maxAge));
      attractionTimer = setTimeout(renderAttractions, Math.max(20, refreshAt - now));
    }
    put(pick, message);
    put(detail, tip);
    detail.hidden = !tip;
    put(why, reason);
    why.hidden = !reason;
    put(personality, reaction);
    personality.hidden = !reaction;
    put(unavailable, missing);
    unavailable.hidden = !missing;
    source.hidden = !assisted;
  }

  function mount(panel) {
    if (!panel) return;
    const toggle = panel.querySelector('button');
    const body = panel.querySelector('#ppInsightsBody');
    const copy = panel.querySelector('.pp-insight-copy');
    const loading = panel.querySelector('.pp-insight-loading');
    const vote = panel.querySelector('.pp-insight-vote');
    const cache = new Map();
    let current;
    let controller;
    function repaint() {
      if (current?.rendered && !body.inert && loading.hidden) {
        render(current.facts, current.rendered.detail, current.rendered.assisted);
      }
    }
    window.addEventListener('parkpulse:voicechange', repaint);
    const home = panel.parentElement;
    const next = panel.nextElementSibling;

    function render(facts, detail, assisted) {
      const before = body.getBoundingClientRect().height;
      const paragraph = (text, tag = 'p') => {
        const element = document.createElement(tag);
        element.textContent = text;
        return element;
      };
      loading.hidden = true;
      vote.hidden = !assisted;
      for (const button of vote.querySelectorAll('button')) {
        button.setAttribute('aria-pressed', String(button.dataset.vote === current.vote));
      }
      vote.querySelector('span').textContent = current.vote ? 'Thanks for your feedback' : 'Was this helpful?';
      current.rendered = { detail, assisted, turn: slot() };
      const intro = introduction(current);
      const detailFirst = voice === 'brief' && current.request.mode === 'planner' && slot() % 2 && detail;
      copy.replaceChildren(paragraph(detailFirst ? detail : intro));
      if (facts.savings) {
        copy.append(paragraph('Potential time savings', 'strong'), paragraph(facts.savings));
      }
      if (detail) copy.append(paragraph(detailFirst ? intro : detail));
      const plan = current.plan;
      if (plan && !facts.decision.reason) {
        const style = voices[voice];
        let route = hopAdvice(plan);
        if (plan.starter) route += ' That assumes one ride per park.';
        route += !style.compact && !plan.similar && plan.gap <= 5
          ? ' That’s a small enough difference to let a dining reservation decide.' : ' Travel time is extra.';
        copy.append(paragraph('Park Hopper · ' + plan.date, 'strong'), paragraph(route));
      }
      copy.append(paragraph(assisted ? 'AI-assisted · Park Pulse history' : 'Based on Park Pulse history', 'small'));
      body.setAttribute('aria-busy', 'false');
      if (window.ParkPulseMotion?.enabled && body.animate && before > 0) {
        const height = body.scrollHeight;
        body.animate([{ height: before + 'px' }, { height: height + 'px' }],
          { duration: 220, easing: 'ease-out' });
        copy.animate([{ opacity: .3 }, { opacity: 1 }], { duration: 200 });
      }
    }

    // Refresh open cards in place. Suspended tabs catch up on return.
    let timer;
    function refreshVisible() {
      clearTimeout(timer);
      if (document.hidden) return;
      window.dispatchEvent(new Event('parkpulse:insightrefresh'));
      if (current?.rendered && !body.inert && panel.getClientRects().length &&
          current.rendered.turn !== slot() && body.getAttribute('aria-busy') !== 'true') {
        current.vote = null;
        reveal(true);
      }
      if (document.querySelector('.pp-best-more[data-open="true"]')?.getClientRects().length) {
        PPUI.snapshot?.schedule();
      }
      timer = setTimeout(refreshVisible, expires() - Date.now() + 50);
    }
    document.addEventListener('visibilitychange', refreshVisible);
    window.addEventListener('pageshow', refreshVisible);
    window.addEventListener('hashchange', () => requestAnimationFrame(refreshVisible));
    refreshVisible();

    // Keep only a fingerprint and index for the last comparison across page reloads.
    function chooseVerifiedDetail(facts, suggested, cached) {
      const choices = facts.details;
      const turn = slot();
      let index = choices.indexOf(suggested);
      const signature = JSON.stringify(choices).split('').reduce(
        (hash, ch) => Math.imul(hash ^ ch.charCodeAt(0), 16777619), 2166136261);
      let previous = choices.indexOf(cached?.detail);
      try {
        const last = JSON.parse(sessionStorage.getItem('pp_last_detail') || 'null');
        if (last?.signature === signature && Number.isInteger(last.index) && choices[last.index]) {
          if (last.turn === turn) return choices[last.index];
          previous = last.index;
        }
      } catch { /* In-memory cache still works. */ }
      if (index === previous) index = (index + 1) % choices.length;
      try {
        sessionStorage.setItem('pp_last_detail', JSON.stringify({ signature, index, turn }));
      } catch { /* Storage is optional. */ }
      return choices[index];
    }

    async function reveal(background = false) {
      controller?.abort();
      controller = null;
      const { facts, request } = current;
      const key = JSON.stringify([request, facts]);
      const cached = cache.get(key);
      const turn = slot();
      if (current.rendered?.turn !== turn) current.vote = null;
      const fallback = () => render(facts, facts.details.length ? facts.details[slot() % facts.details.length] : null, false);
      if (cached && cached.until > Date.now()) return render(facts, cached.detail, cached.assisted);
      if (location.hostname !== window.PulseAnalytics.previewHost || facts.decision.reason || facts.details.length < 2 || Date.now() < pauseUntil) return fallback();

      const active = new AbortController();
      controller = active;
      body.setAttribute('aria-busy', 'true');
      vote.hidden = true;
      if (!background) {
        copy.replaceChildren();
        loading.hidden = false;
      }
      const timeout = setTimeout(() => active.abort(), 3000);
      try {
        const response = await fetch('/api/insights', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(request), signal: active.signal,
        });
        if (active !== controller) return;
        if (response.status === 429 || response.status === 403) pauseUntil = Date.now() + 60000;
        if (!response.ok) throw Error('Insights unavailable');
        const result = await response.json();
        if (active !== controller) return;
        if (result.source !== 'ai-assisted' || result.summary !== facts.summary ||
            (request.mode === 'planner' && JSON.stringify(result.decision) !== JSON.stringify(facts.decision)) ||
            !facts.details.includes(result.detail)) return fallback();
        if (cache.size >= 32) cache.delete(cache.keys().next().value);
        if (turn !== slot()) return fallback();
        // If Granite repeats itself, use the next verified fact and label it locally.
        const detail = chooseVerifiedDetail(facts, result.detail, cached);
        const assisted = detail === result.detail;
        cache.set(key, { detail, until: expires(), assisted });
        render(facts, detail, assisted);
      } catch {
        if (active === controller) fallback();
      } finally {
        clearTimeout(timeout);
      }
    }

    function close() {
      controller?.abort();
      controller = null;
      body.inert = true;
      body.setAttribute('aria-busy', 'false');
      toggle.setAttribute('aria-expanded', 'false');
    }

    vote.addEventListener('click', async event => {
      const button = event.target.closest('[data-vote]');
      if (!button || !current || current.vote) return;
      const selection = current;
      selection.vote = button.dataset.vote;
      button.setAttribute('aria-pressed', 'true');
      const label = vote.querySelector('span');
      try {
        const response = await fetch('/api/insights/feedback', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ helpful: selection.vote === 'yes' }),
        });
        if (!response.ok) throw Error('Feedback unavailable');
        if (selection === current) label.textContent = 'Thanks for your feedback';
      } catch {
        if (selection !== current) return;
        selection.vote = null;
        button.setAttribute('aria-pressed', 'false');
        label.textContent = 'Please try again';
      }
    });

    toggle.addEventListener('click', () => {
      if (!body.inert) return close();
      if (!current) return;
      toggle.setAttribute('aria-expanded', 'true');
      body.inert = false;
      reveal();
    });
    return {
      placeAfter(node) {
        if (node) {
          if (node.nextElementSibling !== panel) node.after(panel);
        }
        else home.insertBefore(panel, next);
      },
      planner(evidence, ids, scores) {
        const parks = [...new Set(evidence.map(item => item.park))];
        const days = [...new Set(evidence.map(item => item.day))];
        const request = { mode: 'planner', parks, days, rides: ids, useAI: true };
        current = { request, facts: PulseAnalytics.plannerFacts(evidence, ids, scores) };
        if (!body.inert) reveal();
      },
      reset() {
        close();
        current = null;
      },
      setPlan(plan) {
        if (!current || current.plan === plan) return;
        current.plan = plan;
        repaint();
      },
      update(evidence, parks, rides) {
        const options = evidence.map(({ park, day }) => ({ park, day }));
        const request = { options, rides: rides.map(ride => ride.id), useAI: true };
        current = { future: evidence[0].future, facts: window.PulseAnalytics.insightFacts(evidence, parks, rides), request };
        if (!body.inert) reveal();
      },
    };
  }

  window.PulseInsights = { mount, settings, overview, hopAdvice, attractions };
})();
