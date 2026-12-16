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

async function getMonth(month, service) {
  const url = historyURL + '?month=' + month;
  const options = { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(5000) };
  const response = service ? await service.fetch(url, options) : await fetch(url, options);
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

const pending = new Map();
const { previewHost, insightWindow } = analytics;
let pausedUntil = 0;

const tones = {
  brief: 'concise, practical',
  guide: 'warm and encouraging like a trusted friend',
  playful: 'whimsical and magical',
  dry: 'dry, gently sarcastic about standing in line',
  chaos: 'absurdly dramatic and hilariously sarcastic about queues, family friendly',
};
const situations = {
  quiet: 'Waits here are below normal. Celebrate the breathing room.',
  normal: 'Waits are near normal. Keep it low key.',
  busy: 'Even the best option has longer waits than usual. Encourage patience.',
  close: 'The leading parks are close. Suggest choosing by favorite rides.',
  tied: 'The parks are tied. Suggest a fun tiebreaker.',
};

const attractionOptions = {
  alternate: 'Give the visitor another ride with one of the shortest posted standby waits in this list.',
  nearby: 'Offer another short posted wait in the same land as the first pick, reducing backtracking.',
  quick: 'Show how many current standby options in the visitor’s list have posted waits of twenty minutes or less.',
  value: 'Highlight a priority ride that is meaningfully below its usual wait for this weekday and hour.',
  fastest: 'Offer the shortest current wait among the saved priority rides for a visitor who wants to save time.',
  alternative: 'Offer another open priority ride as a backup, with its actual posted standby wait.',
};

function overviewMessages({ tone, situation }) {
  const themes = ['favorite rides', 'the park map', 'snack stops', 'comfortable shoes', 'the family vote', 'a wish list', 'the next adventure'];
  const theme = themes[Math.floor(Date.now() / insightWindow) % themes.length];
  return [
    { role: 'system', content: 'Write one original, family-friendly reaction for a theme park visitor. Maximum 12 words. Output only the sentence. No facts, numbers, names, headings, quotes, hashtags, operational claims or promises. The app supplies the data separately.' },
    { role: 'user', content: situations[situation] + ' Tone: ' + tones[tone] + '. Draw inspiration from ' + theme + '.' },
  ];
}

function validReaction(text) {
  return typeof text === 'string' && /^[A-Za-z][a-zA-Z ,’'!?.—-]{4,84}[!.?]$/.test(text) &&
    !/\b(?:open|closed?|closing|minutes?|hours?|today|tomorrow|tickets?|admission|free|guaranteed?|will|always|never|zero|one|two|three|four|five|six|seven|eight|nine|ten|no lines?|empty|Epcot|Disney|kingdom|studios|magic kingdom|damn|hell|crap|shit|fuck|ride is|skip|percent|dollars?|response|assistant)\b/i.test(text);
}

async function generate(ai, facts) {
  const focus = ['a priority ride', 'a practical next step', 'the biggest wait difference',
    'a schedule tradeoff', 'a limitation of the estimate'][Math.floor(Date.now() / insightWindow) % 5];
  let timer;
  try {
    const result = await Promise.race([
      ai.run(model, {
        messages: facts.overview ? overviewMessages(facts) : [
          { role: 'system', content: 'Complete the visitor summary with the most helpful supporting detail. ' +
            (facts.attractions ? 'Help a visitor choose their next attraction. Favor the visitor’s stated priorities over unselected rides. ' : 'When available, highlight ' + focus + '. ') +
            'Reply only with the chosen detail code, for example D0.' },
          { role: 'user', content: [facts.summary, ...facts.details.map((line, i) => 'D' + i + ': ' + line)].join('\n') },
        ],
        max_tokens: facts.overview ? 40 : 24,
        temperature: facts.overview ? 0.65 : 0,
      }),
      new Promise(resolve => { timer = setTimeout(() => resolve(null), 2400); }),
    ]);
    // Only Overview can use short generated flavor text. Compare always uses verified facts.
    const output = result?.response ?? result?.choices?.[0]?.message?.content;
    if (typeof output !== 'string') return null;
    const text = output.trim().replace(/\s+/g, ' ');
    if (facts.overview) {
      const line = text.replace(/^["“](.*)["”]$/, '$1').replaceAll('–', '—');
      return validReaction(line) ? line : null;
    }
    const code = /^D(\d)\.?$/i.exec(text);
    if (code) return facts.details[Number(code[1])] || null;
    return facts.details.find((detail, i) =>
      text === detail || text === 'D' + i + ': ' + detail || text === facts.summary + ' ' + detail
    ) || null;
  } catch (error) {
    if (error.status === 429 || error.code === 3036) pausedUntil = Date.now() + 60000;
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function chooseDetail(env, facts, origin, ctx) {
  const key = JSON.stringify([Math.floor(Date.now() / insightWindow), facts]);
  const cache = globalThis.caches?.default;
  let url;
  if (cache) {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
    const id = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
    url = origin + '/__insights/v2/' + id;
    const hit = await cache.match(url);
    if (hit) {
      const detail = await hit.text();
      if (facts.overview ? validReaction(detail) : facts.details.includes(detail)) return detail;
    }
  }
  if (Date.now() < pausedUntil) return null;
  if (!pending.has(key)) {
    const task = generate(env.AI, facts).then(detail => {
      if (cache && detail) {
        const response = new Response(detail, { headers: { 'Cache-Control': 'public, max-age=' + insightWindow / 1000 } });
        ctx.waitUntil(cache.put(url, response).catch(() => {}));
      }
      return detail;
    }).finally(() => pending.delete(key));
    pending.set(key, task);
  }
  return pending.get(key);
}

async function insights(request, env, ctx) {
  if (request.method !== 'POST') return json({ error: 'post_required' }, 405);
  const url = new URL(request.url);
  const token = env.INSIGHTS_PREVIEW_TOKEN;
  const privateTest = token && token.length >= 32 && request.headers.get('Authorization') === 'Bearer ' + token;
  if (!privateTest) {
    if (url.hostname !== previewHost) return json({ error: 'preview_disabled', host: url.hostname }, 403);
    if (request.headers.get('Origin') !== url.origin) return json({ error: 'origin_required' }, 403);
    if (!env.INSIGHT_LIMIT) return json({ error: 'rate_limit_unavailable' }, 503);
    const { success } = await env.INSIGHT_LIMIT.limit({ key: request.headers.get('CF-Connecting-IP') || 'unknown' });
    if (!success) return json({ error: 'rate_limited' }, 429);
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
  if (url.pathname === '/api/insights/feedback') {
    if (typeof body?.helpful !== 'boolean') return json({ error: 'invalid_vote' }, 400);
    console.info('Pulse Insights feedback', { helpful: body.helpful });
    return new Response(null, { status: 204 });
  }
  if (body?.mode === 'overview') {
    const { tone, situation } = body;
    if (typeof tone !== 'string' || !Object.hasOwn(tones, tone) ||
        typeof situation !== 'string' || !Object.hasOwn(situations, situation) || body.useAI !== true) {
      return json({ error: 'invalid_overview' }, 400);
    }
    // Only a finite set of tone and situation combinations reaches the model.
    const line = env.AI ? await chooseDetail(env, { overview: true, tone, situation }, url.origin, ctx).catch(() => null) : null;
    return json({ source: line ? 'ai-assisted' : 'calculated', line });
  }
  if (body?.mode === 'attractions') {
    const { choices, useAI } = body;
    if (useAI !== true || !Array.isArray(choices) || choices.length < 2 || choices.length > 3 ||
        new Set(choices).size !== choices.length ||
        choices.some(code => typeof code !== 'string' || !Object.hasOwn(attractionOptions, code))) {
      return json({ error: 'invalid_attractions' }, 400);
    }
    // Fixed choices only: no visitor searches, ride names, or client-authored prompts reach the model.
    const codes = choices.slice().sort();
    const facts = { attractions: true, summary: 'The app already shows a next-ride recommendation using its verified wait data and any visitor priorities.',
      details: codes.map(code => attractionOptions[code]) };
    const detail = env.AI ? await chooseDetail(env, facts, url.origin, ctx).catch(() => null) : null;
    const choice = codes[facts.details.indexOf(detail)] || null;
    return json({ source: choice ? 'ai-assisted' : 'calculated', choice });
  }
  const { rides = [], useAI = false } = body || {};
  const planner = body?.mode === 'planner';
  const options = planner ? analytics.plannerOptions(body.parks, body.days) : body?.options;
  if ((planner ? !options || (body.days.length === 1 && rides?.length) : !analytics.validOptions(options)) || !Array.isArray(rides) || rides.length > analytics.MAX_RIDES ||
      new Set(rides).size !== rides.length || rides.some((id) => typeof id !== 'string' || !analytics.validRideId(id)) ||
      typeof useAI !== 'boolean') return json({ error: 'invalid_comparison' }, 400);

  const evidence = await analytics.loadEvidence(options, easternDate.format(new Date()), month => getMonth(month, env.PARK_HISTORY), planner);
  if (planner) {
    const facts = analytics.plannerFacts(evidence, rides);
    const selected = useAI && env.AI && facts.details.length > 1
      ? await chooseDetail(env, facts, url.origin, ctx).catch(() => null) : null;
    return json({ source: selected ? 'ai-assisted' : 'calculated', summary: facts.summary,
      detail: selected || facts.details[0] || null, decision: facts.decision });
  }
  const parks = analytics.parkWaitStats(evidence);
  const rideStats = analytics.selectedRideStats(evidence, rides);
  const facts = analytics.insightFacts(evidence, parks, rideStats);
  const { summary, details, decision } = facts;
  const selected = useAI && env.AI && details.length > 1
    ? await chooseDetail(env, facts, url.origin, ctx).catch(() => null) : null;
  return json({
    source: selected ? 'ai-assisted' : 'calculated',
    summary, detail: selected || details[0] || null,
    decision, parks, rides: rideStats.map(({ id, stats }) => ({ id, stats })),
  });
}

export default {
  fetch(request, env, ctx) {
    const path = new URL(request.url).pathname;
    if (path === '/api/insights' || path === '/api/insights/feedback') return insights(request, env, ctx);
    return env.ASSETS.fetch(request);
  },
};
