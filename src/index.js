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
  chaos: 'wildly overcommitted, absurd and deadpan. Turn a tiny park dilemma into a ridiculous escalating scene with a sharp final twist. Keep it family-friendly and tease the situation, not the visitor',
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
  fastest: 'Offer the shortest current standby wait as a park-wide time-saving option.',
  favorite: 'Highlight another saved favorite with a verified posted wait, even if there is a shorter park-wide option.',
  alternative: 'Offer another open priority ride as a backup, with its actual posted standby wait.',
};

const chaosMotifs = [
  'a Dole Whip putting a family to a vote',
  'a poncho starting a weather investigation',
  'a turkey leg acting like a medieval scepter',
  'a stroller GPS overruling the family group chat',
  'a Mickey pretzel caught up in an absurd legal dispute',
  'a souvenir popcorn bucket auditioning for office',
  'a gift-shop receipt staging a financial intervention',
  'a churro turning up as an unreliable witness',
  'a lone sock organizing the entire itinerary',
  'a Mickey ice cream bar resigning under pressure',
  'a park map holding a deeply unnecessary press conference',
  'an oversized cinnamon roll declaring itself a landmark',
  'a belt bag challenging the family spreadsheet',
  'a pair of tired sneakers demanding representation',
];

function chaosMotif(surface) {
  const turn = Math.floor(Date.now() / insightWindow);
  return chaosMotifs[(turn + (surface === 'attractions' ? 5 : 0)) % chaosMotifs.length];
}

function chaosDirection(surface) {
  return ' Use this rotating premise: ' + chaosMotif(surface) +
    '. Build a new joke from it, not a copy of the premise. Vary the setup, rhythm, and punchline; ' +
    'do not default to snack jokes, repeat stock phrases, or mention churros unless they are the assigned premise.';
}

function overviewMessages({ tone, situation }) {
  const themes = ['favorite rides', 'the park map', 'snack stops', 'comfortable shoes', 'the family vote', 'a wish list', 'the next adventure'];
  const theme = themes[Math.floor(Date.now() / insightWindow) % themes.length];
  return [
    { role: 'system', content: 'Write one original, family-friendly reaction for a theme park visitor. Maximum 12 words. Output only the sentence. No facts, numbers, names, headings, quotes, hashtags, operational claims or promises. The app supplies the data separately.' },
    { role: 'user', content: situations[situation] + ' Tone: ' + tones[tone] + (tone === 'chaos' ? chaosDirection('overview') : '. Draw inspiration from ' + theme + '.') },
  ];
}

function validReaction(text, expanded = false) {
  return typeof text === 'string' && text.length <= (expanded ? 190 : 86) &&
    /^[A-Za-z][a-zA-Z ,’'!?.—-]{4,188}[!.?]$/.test(text) &&
    !/\b(?:open|closed?|closing|minutes?|hours?|today|tomorrow|tickets?|admission|free|guaranteed?|will|always|never|zero|one|two|three|four|five|six|seven|eight|nine|ten|no lines?|empty|Epcot|Disney|kingdom|studios|magic kingdom|damn|hell|crap|shit|fuck|ride is|skip|percent|dollars?|response|assistant)\b/i.test(text);
}

function attractionReply(text, details, tone) {
  const match = typeof text === 'string' && /^D(\d)\.?(?:\s*\|\s*(.+))?$/i.exec(text);
  if (!match || !details[Number(match[1])]) return null;
  const candidate = match[2];
  const sentences = candidate?.split(/(?<=[.!?])\s+/) || [];
  const allowsChurro = tone !== 'chaos' || !/\bchurros?\b/i.test(candidate || '') || /churro/.test(chaosMotif('attractions'));
  const line = allowsChurro && validReaction(candidate, true) && candidate.split(/\s+/).length <= 30 &&
    sentences.length <= 2 && sentences.every(sentence => validReaction(sentence, true)) ? candidate : null;
  return { index: Number(match[1]), line };
}

function attractionMessages(facts) {
  return [
    { role: 'system', content: 'Pick the most useful verified supporting angle for a theme park visitor. ' +
      'Favor saved favorites when useful, but do not ignore a much shorter alternative. ' +
      'Format: D0 | A family-friendly reaction in one or two sentences, maximum 30 words. Use this personality: ' + tones[facts.tone] +
      '. React to the decision context: explain the appeal of favoring a must-do or taking the easier win without restating any facts. ' +
      'No numbers, ride or park names, operational claims, promises, or invented facts. Food names are okay in jokes. The app supplies all wait data.' +
      (facts.tone === 'chaos' ? chaosDirection('attractions') : '') },
    { role: 'user', content: [facts.summary, ...facts.details.map((line, i) => 'D' + i + ': ' + line)].join('\n') },
  ];
}

async function generate(ai, facts) {
  const focus = ['a priority ride', 'a practical next step', 'the biggest wait difference',
    'a schedule tradeoff', 'a limitation of the estimate'][Math.floor(Date.now() / insightWindow) % 5];
  let timer;
  try {
    const result = await Promise.race([
      ai.run(model, {
        messages: facts.overview ? overviewMessages(facts) : facts.attractions ? attractionMessages(facts) : [
          { role: 'system', content: 'Complete the visitor summary with the most helpful supporting detail. ' +
            'When available, highlight ' + focus + '. Reply only with the chosen detail code, for example D0.' },
          { role: 'user', content: [facts.summary, ...facts.details.map((line, i) => 'D' + i + ': ' + line)].join('\n') },
        ],
        max_tokens: facts.attractions ? 85 : facts.overview ? 40 : 24,
        temperature: facts.overview || facts.attractions ? 0.65 : 0,
      }),
      new Promise(resolve => { timer = setTimeout(() => resolve(null), 2400); }),
    ]);
    // Overview and Attractions allow bounded flavor text. Operational details come from the app.
    const output = result?.response ?? result?.choices?.[0]?.message?.content;
    if (typeof output !== 'string') return null;
    const text = output.trim().replace(/\s+/g, ' ');
    if (facts.overview) {
      const line = text.replace(/^["“](.*)["”]$/, '$1').replaceAll('–', '—');
      return validReaction(line) && (facts.tone !== 'chaos' || !/\bchurros?\b/i.test(line) ||
        /churro/.test(chaosMotif('overview'))) ? line : null;
    }
    if (facts.attractions) {
      const selected = attractionReply(text, facts.details, facts.tone);
      return selected ? 'D' + selected.index + (selected.line ? ' | ' + selected.line : '') : null;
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
    url = origin + '/__insights/v3/' + id;
    const hit = await cache.match(url);
    if (hit) {
      const detail = await hit.text();
      if (facts.overview ? validReaction(detail) : facts.attractions ? attractionReply(detail, facts.details, facts.tone) : facts.details.includes(detail)) return detail;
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
    const { choices, tone = 'guide', scene = 'general', useAI } = body;
    const scenes = {
      general: 'There is no favorite in play. The visitor has a clear current standby pick.',
      favorite: 'A saved favorite is the recommendation, even though another ride might have a shorter line.',
      value: 'A saved favorite has a meaningfully lower posted wait than it usually does.',
      quick: 'An easier current standby pick wins, but a saved favorite may still be worth the tradeoff.',
    };
    if (useAI !== true || typeof scene !== 'string' || !Object.hasOwn(scenes, scene) || typeof tone !== 'string' || !Object.hasOwn(tones, tone) ||
        !Array.isArray(choices) || choices.length < 1 || choices.length > 3 ||
        new Set(choices).size !== choices.length ||
        choices.some(code => typeof code !== 'string' || !Object.hasOwn(attractionOptions, code))) {
      return json({ error: 'invalid_attractions' }, 400);
    }
    // Fixed choices only: no visitor searches, ride names, or client-authored prompts reach the model.
    const codes = choices.slice().sort();
    const facts = { attractions: true, tone, summary: scenes[scene],
      details: codes.map(code => attractionOptions[code]) };
    const detail = env.AI ? await chooseDetail(env, facts, url.origin, ctx).catch(() => null) : null;
    const selected = attractionReply(detail, facts.details, facts.tone);
    const choice = selected ? codes[selected.index] : null;
    return json({ source: choice ? 'ai-assisted' : 'calculated', choice, line: selected?.line || null });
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
