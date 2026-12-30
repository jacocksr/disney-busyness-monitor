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
  fastest: 'Offer the shortest current standby wait as a park-wide time-saving option.',
  favorite: 'Highlight another saved favorite with a verified posted wait, even if there is a shorter park-wide option.',
  alternative: 'Offer another open priority ride as a backup, with its actual posted standby wait.',
  tradeoff: 'Compare the strongest saved favorite with the shorter park-wide option. State the difference in posted waits, without promising future changes.',
  favorite_backup: 'Highlight a second saved favorite if it is useful as a practical alternative.',
  favorite_timing: 'Explain the current standby opportunity for the saved favorite without predicting a shorter line later.',
  favorite_status: 'Call out the saved favorites with no fresh standby reports. Do not infer whether the rides are closed, or when a wait might appear.',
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

function attractionReply(text, details) {
  const match = typeof text === 'string' && /^D(\d)\.?(?:\s*\|\s*(.+))?$/i.exec(text);
  if (!match || !details[Number(match[1])]) return null;
  const candidate = match[2];
  return { index: Number(match[1]), line: validReaction(candidate) && candidate.split(/\s+/).length <= 12 ? candidate : null };
}

function attractionMessages(facts) {
  return [
    { role: 'system', content: 'Pick the most useful verified supporting angle for a theme park visitor. ' +
      'Favor saved favorites when useful, but do not ignore a much shorter alternative. ' +
      (facts.favoriteEvidence
        ? 'Consider every saved ride in the verified snapshot, even if its wait is longer than the park-wide option. A null wait means no fresh report, not a closure. ' +
          'Choose the code whose advice best fits that evidence in this personality: ' + tones[facts.tone] +
          '. Reply with the code only. The app renders the named recommendation and the wait facts.'
        : 'Format: D0 | One brief family-friendly reaction. Use this personality: ' + tones[facts.tone] +
          '. The reaction must have at most 12 words and contain no numbers, proper names, operational claims, promises, or invented facts. The app supplies all wait data.') },
    { role: 'user', content: [facts.summary,
      ...(facts.favoriteEvidence ? ['Verified snapshot (minutes; favorites are in selection order): ' + JSON.stringify(facts.favoriteEvidence)] : []),
      ...facts.details.map((line, i) => 'D' + i + ': ' + line)].join('\n') },
  ];
}

function rideCopyMessages(facts) {
  const styles = {
    brief: 'Lead with an action. Keep it under eight words. No jokes.',
    guide: 'Speak like a friend who knows the park. Offer a gentle suggestion in the first person.',
    playful: 'Give the ride a playful entrance with a little storybook imagery. Avoid slogans.',
    dry: 'Use deadpan understatement. Make a wry observation about the ritual of choosing a ride.',
    chaos: 'Make a wildly disproportionate but affectionate joke about making this decision. Be vivid and ridiculous. Never insult guests.',
  };
  const angles = ['group indecision', 'a well-worn park map', 'snack logistics', 'tired feet', 'the family itinerary', 'matching shirts', 'souvenir shopping'];
  const angle = angles[Math.floor(Date.now() / insightWindow) % angles.length];
  const saved = facts.pick.favorite ? 'This is a saved favorite.' : 'Do not imply this is a favorite.';
  const context = facts.pick.typical !== null && facts.pick.typical - facts.pick.wait >= 10
    ? 'The wait looks appealing for this ride.' : 'Avoid urgency or implying the line is short.';
  if (!facts.alternate) {
    const examples = {
      brief: 'Go for Zippy.',
      guide: 'If it were my afternoon, I’d choose Zippy.',
      playful: 'My little compass points straight to Zippy!',
      dry: 'After an exhaustive debate with my feet, I vote for Zippy.',
      chaos: 'By unanimous vote of the stroller rebellion, we ride Zippy!',
    };
    return [
      { role: 'system', content: 'Write a fresh variation of this sentence: "' + examples[facts.tone] +
        '" Keep Zippy as the final word. One sentence, at most fourteen words. ' + tones[facts.tone] + '. ' +
        styles[facts.tone] + ' Never describe Zippy or name a place. No facts, numbers or quotes. Output only the sentence.' },
      { role: 'user', content: saved + ' ' + context +
        (['dry', 'chaos', 'playful'].includes(facts.tone) ? ' Draw inspiration from ' + angle + '.' : '') },
    ];
  }
  return [
    { role: 'system', content: 'Recommend a ride to a family. Write under twenty words. ' +
      'Use the exact marker [[PICK]] once in the first sentence in place of the ride name and wait.' +
      (facts.alternate ? ' Then include [[ALT]] once for the alternative.' : '') +
      ' No numbers, names, wait claims, predictions or headings. Output only the recommendation. ' +
      'Tone: ' + tones[facts.tone] + '. ' + styles[facts.tone] },
    { role: 'user', content: saved + ' ' + context +
      (['dry', 'chaos', 'playful'].includes(facts.tone) ? ' Optional inspiration: ' + angle + '.' : '') +
      (facts.alternate ? JSON.stringify({pick: facts.pick, alternate: facts.alternate, favorites: facts.favorites}) : '') },
  ];
}

async function generate(ai, facts) {
  const focus = ['a priority ride', 'a practical next step', 'the biggest wait difference',
    'a schedule tradeoff', 'a limitation of the estimate'][Math.floor(Date.now() / insightWindow) % 5];
  let timer;
  try {
    const result = await Promise.race([
      ai.run(model, {
        messages: facts.rideCopy ? rideCopyMessages(facts) : facts.overview ? overviewMessages(facts) : facts.attractions ? attractionMessages(facts) : facts.trend ? [
          { role: 'system', content: 'Choose the most helpful framing for the verified standby-wait timing guidance. ' +
            'Never forecast a guaranteed wait or imply an attraction is guaranteed open. ' +
            'Use the visitor personality (' + tones[facts.tone] + ') to choose the clearer supporting angle. Output the code D0 or D1 only.' },
          { role: 'user', content: [facts.summary, ...facts.details.map((line, i) => 'D' + i + ': ' + line)].join('\n') },
        ] : [
          { role: 'system', content: 'Complete the visitor summary with the most helpful supporting detail. ' +
            'When available, highlight ' + focus + '. Reply only with the chosen detail code, for example D0.' },
          { role: 'user', content: [facts.summary, ...facts.details.map((line, i) => 'D' + i + ': ' + line)].join('\n') },
        ],
        max_tokens: facts.rideCopy ? 56 : facts.overview || facts.attractions ? 40 : 24,
        temperature: facts.rideCopy ? (facts.tone === 'brief' ? .3 : .78) : facts.overview || facts.attractions ? 0.65 : 0,
      }),
      new Promise(resolve => { timer = setTimeout(() => resolve(null), facts.rideCopy ? 6500 : 2400); }),
    ]);
    // Overview and Attractions allow bounded flavor text. Operational details come from the app.
    const output = result?.response ?? result?.choices?.[0]?.message?.content;
    if (typeof output !== 'string') return null;
    const text = output.trim().replace(/\s+/g, ' ');
    if (facts.rideCopy) {
      let copy = text.replace(/^["“](.*)["”]$/, '$1').replace(/\*\*(\[\[PICK\]\])\*\*/g, '$1')
        .replaceAll('–', '—');
      if (!facts.alternate) {
        copy = copy.replace(/\bZippy([.!?]?)$/i, (_, mark) => '[[PICK]]' + (mark || '.'));
        if (/zippy/i.test(copy)) return null;
      }
      return analytics.validAttractionCopy(copy, !!facts.alternate, facts.tone) ? copy : null;
    }
    if (facts.overview) {
      const line = text.replace(/^["“](.*)["”]$/, '$1').replaceAll('–', '—');
      return validReaction(line) ? line : null;
    }
    if (facts.attractions) {
      const selected = attractionReply(text, facts.details);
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
    url = origin + '/__insights/v2/' + id;
    const hit = await cache.match(url);
    if (hit) {
      const detail = await hit.text();
      if (facts.rideCopy ? analytics.validAttractionCopy(detail, !!facts.alternate, facts.tone) : facts.overview ? validReaction(detail) : facts.attractions ? attractionReply(detail, facts.details) : facts.details.includes(detail)) return detail;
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
  if (body?.mode === 'trend') {
    const { tone, kind, scope, current, usual, typical, hour } = body;
    const wait = n => Number.isInteger(n) && n > 0 && n <= 999;
    const gap = (a, b) => a - b >= 10 && b <= a * .8;
    if (typeof tone !== 'string' || !Object.hasOwn(tones, tone) ||
        !['now','later'].includes(kind) || !['park','ride'].includes(scope) ||
        ![current, usual, typical].every(wait) || !Number.isInteger(hour) || hour < 0 || hour > 23 ||
        (kind === 'now' ? typical !== usual || !gap(usual, current) :
          !gap(usual, typical) || !gap(current, typical))) {
      return json({ error: 'invalid_trend' }, 400);
    }
    // Only bounded numeric evidence reaches Granite. The browser owns every
    // wait, hour, attraction name and qualification; output selects framing.
    const facts = { trend: true, tone, summary: JSON.stringify({ kind, scope, current, usual, typical, hour }),
      details: ['Lead with the practical timing opportunity, followed by the wait comparison.',
        'Lead with the contrast between current posted wait and the same-weekday average.'] };
    const choice = env.AI ? await chooseDetail(env, facts, url.origin, ctx).catch(() => null) : null;
    return json({ source: choice ? 'ai-assisted' : 'calculated',
      choice: choice === facts.details[0] ? 'timing' : choice === facts.details[1] ? 'comparison' : null });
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
  if (body?.mode === 'attraction_copy') {
    const { tone, pick, alternate, favorites, parkWait } = body;
    const wait = value => Number.isInteger(value) && value >= 0 && value <= 999;
    const maybeWait = value => value === null || wait(value);
    const ride = value => value && typeof value === 'object' && wait(value.wait) &&
      maybeWait(value.typical) && typeof value.favorite === 'boolean';
    if (typeof tone !== 'string' || !Object.hasOwn(tones, tone) || !ride(pick) || !wait(parkWait) ||
        !(alternate === null || ride(alternate)) || !Array.isArray(favorites) || favorites.length > 5 ||
        favorites.some(item => !item || !maybeWait(item.wait) || !maybeWait(item.typical))) {
      return json({ error: 'invalid_attraction_copy' }, 400);
    }
    const project = ({ wait, typical, favorite }) => ({ wait, typical, favorite });
    const facts = { rideCopy: true, tone, parkWait, pick: project(pick), alternate: alternate ? project(alternate) : null,
      favorites: favorites.map(({ wait, typical }) => ({ wait, typical })) };
    const copy = env.AI ? await chooseDetail(env, facts, url.origin, ctx).catch(() => null) : null;
    return json({ source: copy ? 'ai-assisted' : 'calculated', copy });
  }
  if (body?.mode === 'attractions') {
    const { choices, tone = 'guide', useAI, favoriteWaits, parkWait } = body;
    const planned = favoriteWaits !== undefined;
    const waitValue = value => value === null || (Number.isInteger(value) && value >= 0 && value <= 999);
    const savedChoices = ['favorite', 'tradeoff', 'favorite_backup', 'favorite_timing', 'favorite_status'];
    if (useAI !== true || typeof tone !== 'string' || !Object.hasOwn(tones, tone) ||
        !Array.isArray(choices) || choices.length < 1 || choices.length > 3 ||
        new Set(choices).size !== choices.length ||
        choices.some(code => typeof code !== 'string' || !Object.hasOwn(attractionOptions, code)) ||
        (planned && (!Array.isArray(favoriteWaits) || !favoriteWaits.length || favoriteWaits.length > 5 ||
          !waitValue(parkWait) || choices.some(code => !savedChoices.includes(code)) ||
          favoriteWaits.some(item => !item || typeof item !== 'object' || !waitValue(item.wait) || !waitValue(item.typical))))) {
      return json({ error: 'invalid_attractions' }, 400);
    }
    // Fixed choices only: no visitor searches, ride names, or client-authored prompts reach the model.
    const codes = choices.slice().sort();
    const facts = { attractions: true, tone, summary: 'The app already shows a next-ride recommendation using its verified wait data and any visitor priorities.',
      details: codes.map(code => attractionOptions[code]) };
    if (planned) facts.favoriteEvidence = {
      parkWait, favorites: favoriteWaits.map(({ wait, typical }) => ({ wait, typical })),
    };
    const detail = env.AI ? await chooseDetail(env, facts, url.origin, ctx).catch(() => null) : null;
    const selected = attractionReply(detail, facts.details);
    const choice = selected ? codes[selected.index] : null;
    return json({ source: choice ? 'ai-assisted' : 'calculated', choice, line: planned ? null : selected?.line || null });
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
