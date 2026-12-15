(() => {
  'use strict';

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
      copy.replaceChildren(paragraph(facts.summary));
      if (facts.savings) {
        copy.append(paragraph('Potential time savings', 'strong'), paragraph(facts.savings));
      }
      if (detail) copy.append(paragraph(detail));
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
      update(evidence, parks, rides) {
        const options = evidence.map(({ park, day }) => ({ park, day }));
        const request = { options, rides: rides.map(ride => ride.id), useAI: true };
        current = { facts: window.PulseAnalytics.insightFacts(evidence, parks, rides), request };
        if (!body.inert) reveal();
      },
    };
  }

  window.PulseInsights = { mount };
})();
