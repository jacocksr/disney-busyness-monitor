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
const previewHost = 'pp-update-park-pulse.jacocksr.workers.dev';
let pausedUntil = 0;

async function generate(ai, facts) {
  let timer;
  try {
    const result = await Promise.race([
      ai.run(model, {
        messages: [
          { role: 'system', content: 'Complete the visitor summary with the most helpful supporting detail. Prioritize a priority ride tradeoff or the largest wait gap, then limitations. Reply only with the chosen detail code, for example D0.' },
          { role: 'user', content: [facts.summary, ...facts.details.map((line, i) => 'D' + i + ': ' + line)].join('\n') },
        ],
        max_tokens: 24,
        temperature: 0,
      }),
      new Promise(resolve => { timer = setTimeout(() => resolve(null), 2400); }),
    ]);
    // Accept only complete, server-verified statements. Never display raw model output.
    const output = result?.response ?? result?.choices?.[0]?.message?.content;
    if (typeof output !== 'string') return null;
    const text = output.trim().replace(/\s+/g, ' ');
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
  const key = JSON.stringify(facts);
  const cache = globalThis.caches?.default;
  let url;
  if (cache) {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
    const id = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
    url = origin + '/__insights/v2/' + id;
    const hit = await cache.match(url);
    if (hit) {
      const detail = await hit.text();
      if (facts.details.includes(detail)) return detail;
    }
  }
  if (Date.now() < pausedUntil) return null;
  if (!pending.has(key)) {
    const task = generate(env.AI, facts).then(detail => {
      if (cache && detail) {
        const response = new Response(detail, { headers: { 'Cache-Control': 'public, max-age=21600' } });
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
  const { options, rides = [], useAI = false } = body || {};
  if (!analytics.validOptions(options) || !Array.isArray(rides) || rides.length > analytics.MAX_RIDES ||
      new Set(rides).size !== rides.length || rides.some((id) => typeof id !== 'string' || !analytics.validRideId(id)) ||
      typeof useAI !== 'boolean') return json({ error: 'invalid_comparison' }, 400);

  const evidence = await analytics.loadEvidence(options, easternDate.format(new Date()), month => getMonth(month, env.PARK_HISTORY));
  const parks = analytics.parkWaitStats(evidence);
  const rideStats = rides.map((id) => ({ id, stats: evidence.map((item) => analytics.rideWaitStats(item, id)) }));
  const facts = analytics.insightFacts(evidence, parks, rideStats);
  const { summary, details, decision } = facts;
  const selected = useAI && env.AI && details.length > 1
    ? await chooseDetail(env, facts, url.origin, ctx).catch(() => null) : null;
  return json({
    source: selected ? 'ai-assisted' : 'calculated',
    summary, detail: selected || details[0] || null,
    decision, parks, rides: rideStats,
  });
}

export default {
  fetch(request, env, ctx) {
    const path = new URL(request.url).pathname;
    if (path === '/api/insights' || path === '/api/insights/feedback') return insights(request, env, ctx);
    return env.ASSETS.fetch(request);
  },
};
