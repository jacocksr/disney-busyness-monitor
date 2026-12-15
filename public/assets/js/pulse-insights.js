(() => {
  'use strict';

  const key = 'pp_insight_voice';
  const voices = {
    guide: {
      name: 'Friendly Guide',
      icon: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M8 14q4 5 8 0 M9 9v1 M15 9v1',
      relative: ['Here’s how the day stacks up.'],
      example: '“I’d start at EPCOT and save Magic Kingdom for later.”',
      tie: (a, b) => 'I’d call it a draw between ' + a + ' and ' + b + '.',
      pick: a => 'For shorter lines, I’d go with ' + a + '.',
      hop: (a, b, time) => 'I’d start at ' + a + ' and save ' + b + ' for ' + (time === 'midday' ? 'midday.' : 'the evening.'),
    },
    brief: {
      name: 'Direct', compact: true,
      icon: 'M3 12h17 M14 6l6 6-6 6',
      example: '“EPCOT first. Magic Kingdom later.”',
      tie: (a, b) => a + ' and ' + b + ' are nearly tied.',
      pick: a => 'Shortest waits at ' + a + '.',
      hop: (a, b, time) => a + ' first, then ' + b + ' for the ' + time + ' stop.',
    },
    playful: {
      name: 'Pixie Dust',
      icon: 'M10 3q0 9 8 9-8 0-8 9 0-9-8-9 8 0 8-9 M19 2v6 M16 5h6 M19 16v4 M17 18h4',
      relative: ['A little pixie dust for your park plans!'],
      example: '“Kick off the magic at EPCOT, then make your way to Magic Kingdom!”',
      tie: (a, b) => 'Photo finish! ' + a + ' and ' + b + ' are neck and neck.',
      pick: a => 'My pick for a little less line time? ' + a + '!',
      hop: (a, b, time) => 'Kick off the morning at ' + a + ', then make ' + b + ' your ' + time + ' stop!',
    },
    dry: {
      name: 'Dry Wit',
      icon: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M7 10h3 M14 9l3-1 M9 16q5 0 7-3',
      example: '“EPCOT first. The line at Magic Kingdom can miss us for a bit.”',
      relative: [
        'Apparently every park has its own definition of a short line.',
        'Your feet asked me to look into this.',
        'I checked the waits. The souvenir shops have generously offered to fill any spare time.',
        'Good news. Standing still is entirely optional for some of your vacation.',
      ],
      pick: a => 'I’d pick ' + a + '. We can admire the railings another time.',
      tie: (a, b) => a + ' and ' + b + ' are practically tied. At last, a job for the snack menu.',
      hop: (a, b, time) => a + ' first, then ' + b + ' for the ' + time + ' stop. A rare win for feet.',
      even: 'Either order works. Let the nearest bakery break the tie.',
    },
    chaos: {
      name: 'Full Chaos',
      icon: 'M13 2c2 7-5 7-3 12 2-1 4-3 5-6 4 3 5 6 4 9a7.5 7.5 0 0 1-14-1c-1-4 1-7 3-9 0 2 0 3 1 4 0-4 4-5 4-9Z',
      example: '“EPCOT first. I did not refinance the house to stare at the back of Gary’s neck.”',
      relative: [
        'The family group chat has had six weeks to decide. I’m staging a coup.',
        'I ran the numbers twice. Once for you, once for the uncle who insists he knows a shortcut.',
        'We paid to ride a roller coaster. Why are we in a committed relationship with a handrail?',
        'I have reviewed the queues and will be filing for joint custody of your remaining daylight.',
        'I refuse to spend this vacation slowly learning a stranger’s entire family history from the back of a matching T-shirt.',
        'The spreadsheet has spoken. Anyone who says “let’s just wing it” is carrying the stroller.',
      ],
      pick: a => a + ' wins. Someone tell the switchbacks we’re seeing other railings.',
      tie: (a, b) => a + ' and ' + b + ' are tied for custody of your afternoon. Let the churro cart arbitrate.',
      hop: (a, b, time) => a + ' first. Then ' + b + ' for the ' + time + ' stop. The snack council has spoken. Dissenters will be issued a single warm grape.',
      even: 'Either order works. Give the map to the toddler. We ride at dawn.',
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
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
            stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${voices[id].icon}"/></svg>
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

  function introduction(current) {
    const { facts, request, future } = current;
    const { reason, winner, order, difference } = facts.decision;
    if (reason) return facts.summary;
    const style = voices[voice];
    if (current.relative) {
      const result = current.relative.replace(/\.$/, '') + '. ' + facts.summary;
      if (style.compact) return result;
      // Keep the same opening when the user reopens a comparison.
      const day = Date.parse(request.options[0].day) / 86400000;
      const line = style.relative[Math.abs(day) % style.relative.length];
      return line + ' ' + result + ' The recommendation compares each park with its own usual waits.';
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
    if (style.compact) {
      const result = winner ? a + ' leads ' + b + '.' : style.tie(a, b);
      return result + ' ' + (future ? 'Estimated gap' : 'Gap') + ' per ride is ' + gap + unit + '.';
    }
    if (winner) return style.pick(a) + ' ' + subject + basis + gap + ' fewer minutes per ride than at ' + b + '.';
    const tie = style.tie(a, b);
    if (difference < .05) return tie + ' ' + subject + basis + 'the same wait.';
    return tie + ' ' + (future ? 'The estimated gap' : 'The gap') +
      (request.rides.length ? ' for your favorites' : '') + ' is just ' + gap + unit + ' per ride.';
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
    let retryAfter = 0;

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
      current.rendered = { detail, assisted };
      copy.replaceChildren(paragraph(introduction(current)));
      if (facts.savings) {
        copy.append(paragraph('Potential time savings', 'strong'), paragraph(facts.savings));
      }
      if (detail) copy.append(paragraph(detail));
      const plan = current.plan;
      if (plan && !facts.decision.reason) {
        const style = voices[voice];
        let route = plan.similar ? (style.even || 'Either order works. Start with the park you’re most excited about.')
          : style.hop(plan.first, plan.last, plan.end) + ' About ' + plan.gap + ' minutes less in line.';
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

    async function reveal() {
      controller?.abort();
      controller = null;
      const { facts, request } = current;
      const key = JSON.stringify([request, facts]);
      const cached = cache.get(key);
      const fallback = () => render(facts, facts.details[0], false);
      if (cached && cached.until > Date.now()) return render(facts, cached.detail, true);
      if (location.hostname !== window.PulseAnalytics.previewHost || facts.decision.reason || Date.now() < retryAfter) return fallback();

      const active = new AbortController();
      controller = active;
      body.setAttribute('aria-busy', 'true');
      vote.hidden = true;
      copy.replaceChildren();
      loading.hidden = false;
      const timeout = setTimeout(() => active.abort(), 3000);
      try {
        const response = await fetch('/api/insights', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(request), signal: active.signal,
        });
        if (active !== controller) return;
        if (response.status === 429 || response.status === 403) retryAfter = Date.now() + 60000;
        if (!response.ok) throw Error('Insights unavailable');
        const result = await response.json();
        if (active !== controller) return;
        if (result.source !== 'ai-assisted' || result.summary !== facts.summary ||
            !facts.details.includes(result.detail)) return fallback();
        if (cache.size >= 32) cache.delete(cache.keys().next().value);
        cache.set(key, { detail: result.detail, until: Date.now() + 21600000 });
        render(facts, result.detail, true);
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
      reset() {
        close();
        current = null;
      },
      setPlan(plan) {
        if (!current || current.plan === plan) return;
        current.plan = plan;
        repaint();
      },
      update(evidence, parks, rides, relative) {
        const options = evidence.map(({ park, day }) => ({ park, day }));
        const request = { options, rides: rides.map(ride => ride.id), useAI: true };
        current = { relative, future: evidence[0].future, facts: window.PulseAnalytics.insightFacts(evidence, parks, rides), request };
        if (!body.inert) reveal();
      },
    };
  }

  window.PulseInsights = { mount, settings };
})();
