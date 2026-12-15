(() => {
  'use strict';

  const key = 'pp_insight_voice';
  const voices = {
    guide: {
      name: 'Friendly guide',
      example: '“I’d start at EPCOT and save Magic Kingdom for later.”',
      tie: (a, b) => 'I’d call it a draw between ' + a + ' and ' + b + '.',
      pick: a => 'For shorter lines, I’d go with ' + a + '.',
      hop: (a, b, time) => 'I’d start at ' + a + ' and save ' + b + ' for ' + (time === 'midday' ? 'midday.' : 'the evening.'),
    },
    brief: {
      name: 'Straight to the point', compact: true,
      example: '“EPCOT first. Magic Kingdom later.”',
      tie: (a, b) => a + ' and ' + b + ' are nearly tied.',
      pick: a => 'Shortest waits at ' + a + '.',
      hop: (a, b, time) => a + ' first, then ' + b + ' for the ' + time + ' stop.',
    },
    playful: {
      name: 'Pixie dust',
      example: '“Kick off the magic at EPCOT, then make your way to Magic Kingdom!”',
      tie: (a, b) => 'Photo finish! ' + a + ' and ' + b + ' are neck and neck.',
      pick: a => 'My pick for a little less line time? ' + a + '!',
      hop: (a, b, time) => 'Kick off the morning at ' + a + ', then make ' + b + ' your ' + time + ' stop!',
    },
  };
  let voice = 'guide';
  try {
    const saved = localStorage.getItem(key);
    if (Object.hasOwn(voices, saved)) voice = saved;
  } catch { /* Keep the default when storage is blocked. */ }

  function settings(dialog) {
    const section = document.createElement('section');
    section.className = 'pp-settings-section';
    section.innerHTML = '<h3><label for="ppInsightVoice">Pulse Insights personality</label></h3>' +
      '<select id="ppInsightVoice" aria-describedby="ppVoiceExample"></select><p id="ppVoiceExample"></p>';
    const select = section.querySelector('select');
    const sample = section.querySelector('p');
    for (const [id, style] of Object.entries(voices)) select.add(new Option(style.name, id));
    select.value = voice;
    sample.textContent = voices[voice].example;
    select.addEventListener('change', () => {
      voice = select.value;
      sample.textContent = voices[voice].example;
      try { localStorage.setItem(key, voice); } catch { /* Session only. */ }
      window.dispatchEvent(new Event('parkpulse:voicechange'));
    });
    dialog.append(section);
  }

  function introduction(current) {
    const { facts, request, future } = current;
    const { reason, winner, order, difference } = facts.decision;
    if (reason) return facts.summary;
    if (current.relative) return current.relative.replace(/\.$/, '') + '. ' + facts.summary +
      ' Those minutes compare different ride lineups. The park comparison above uses each park’s own history.';
    const style = voices[voice];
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
        let route = plan.similar ? 'Either order works. Start with the park you’re most excited about.'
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
