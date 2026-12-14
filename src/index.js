import '../public/assets/js/pulse-analytics.js';

const analytics = globalThis.PulseAnalytics;
const historyURL = 'https://wdw-queue-probe.jacocksr.workers.dev/api/history-calendar';
const model = '@cf/ibm-granite/granite-4.0-h-micro';
const easternDate = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
});

function json(data, status = 200) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } });
}

async function getMonth(month) {
  const response = await fetch(historyURL + '?month=' + month, { signal: AbortSignal.timeout(5000) });
  const body = await response.json();
  if (!response.ok) {
    throw Object.assign(new Error('History unavailable'), { code: body.error });
  }
  if (body.schema_version !== 1 || body.month !== month || !body.parks || !body.rides ||
      !body.available_history?.earliest_month || !body.available_history?.latest_month) {
    throw new Error('Invalid history response');
  }
  return body;
}

const unavailable = {
  partial_day: 'Today is still in progress. Compare two completed days or two future dates.',
  mixed_dates: 'Choose two past dates or two future dates to compare the same kind of wait data.',
  history_unavailable: 'Some wait history could not be loaded. Try again later.',
  park_coverage: 'There are too few recorded park waits for a reliable comparison.',
  ride_coverage: 'At least one selected ride lacks enough history for both options.',
};

function explain(evidence, parks, rides, decision) {
  if (decision.reason) return [unavailable[decision.reason]];
  const future = evidence[0].future;
  const basis = rides.length ? 'across your priority rides' : 'across the park';
  const measure = future ? 'Typical waits on matching weekdays' : 'Recorded average waits';
  const gap = Number(decision.difference.toFixed(1));
  const conclusion = decision.winner
    ? measure + ' ' + basis + ' were about ' + gap + ' minutes shorter for Option ' + decision.winner + '.'
    : measure + ' ' + basis + ' differed by less than three minutes.';
  const details = [];
  if (future) {
    details.push('The estimates use recent matching weekdays and may differ from the waits on your visit.');
    details.push('Option A draws on ' + parks[0].count + ' park days and Option B on ' + parks[1].count + '.');
  } else {
    details.push('These averages describe the posted waits on the selected dates.');
  }
  if (rides.length) {
    const overall = analytics.recommend(evidence, parks, []);
    if (overall.winner && decision.winner && overall.winner !== decision.winner) {
      details.unshift('The park average favors Option ' + overall.winner + ', but your ride choices reverse the result.');
    }
    details.push('Each of your selected rides carries equal weight in this comparison.');
  }
  return [conclusion, ...details];
}

// Let the model prioritize the most useful context. Only verified sentences reach the client.
async function chooseDetail(ai, details) {
  let timer;
  try {
    const result = await Promise.race([
      ai.run(model, {
        messages: [
          { role: 'system', content: 'Pick the most useful detail for a park visitor. Prioritize tradeoffs and uncertainty. Reply only with its integer index.' },
          { role: 'user', content: details.map((detail, i) => i + '. ' + detail).join('\n') },
        ],
        max_tokens: 12,
        temperature: 0,
      }),
      new Promise((resolve) => { timer = setTimeout(() => resolve(null), 3000); }),
    ]);
    const index = result?.response?.trim();
    if (/^\d$/.test(index) && Number(index) < details.length) return details[Number(index)];
  } catch {
    // Model errors and quota exhaustion use the same calculated explanation.
  } finally {
    clearTimeout(timer);
  }
  return null;
}

async function insights(request, env) {
  if (request.method !== 'POST') return json({ error: 'post_required' }, 405);
  // Private preview only. No credential or model invocation in the public dashboard.
  const token = env.INSIGHTS_PREVIEW_TOKEN;
  if (!token || token.length < 32 || request.headers.get('Authorization') !== 'Bearer ' + token) {
    return json({ error: 'preview_disabled' }, 403);
  }
  if (request.headers.get('Content-Type')?.split(';')[0].trim() !== 'application/json') {
    return json({ error: 'json_required' }, 415);
  }
  if (Number(request.headers.get('Content-Length')) > 2048) return json({ error: 'invalid_size' }, 413);
  const input = await request.text();
  if (input.length > 2048) return json({ error: 'invalid_size' }, 413);
  let body;
  try {
    body = JSON.parse(input);
  } catch {
    return json({ error: 'invalid_json' }, 400);
  }
  const { options, rides = [], useAI = false } = body || {};
  if (!analytics.validOptions(options) || !Array.isArray(rides) || rides.length > analytics.MAX_RIDES ||
      new Set(rides).size !== rides.length || rides.some((id) => typeof id !== 'string' || !analytics.validRideId(id)) ||
      typeof useAI !== 'boolean') return json({ error: 'invalid_comparison' }, 400);

  const evidence = await analytics.loadEvidence(options, easternDate.format(new Date()), getMonth);
  const parks = analytics.parkWaitStats(evidence);
  const rideStats = rides.map((id) => ({ id, stats: evidence.map((item) => analytics.rideWaitStats(item, id)) }));
  const decision = analytics.recommend(evidence, parks, rideStats);
  const [summary, ...details] = explain(evidence, parks, rideStats, decision);
  const selected = useAI && env.AI && details.length > 1 ? await chooseDetail(env.AI, details) : null;
  return json({
    source: selected ? 'ai-assisted' : 'calculated',
    summary, detail: selected || details[0] || null,
    decision, parks, rides: rideStats,
  });
}

export default {
  fetch(request, env) {
    if (new URL(request.url).pathname === '/api/insights') return insights(request, env);
    return env.ASSETS.fetch(request);
  },
};
