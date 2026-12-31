import assert from 'node:assert/strict';
import test from 'node:test';
import worker from '../src/index.js';

const token = 'private-test-token'.repeat(2);
const options = [
  { park: 'epcot', day: '2026-12-09' },
  { park: 'epcot', day: '2026-12-10' },
];
const payload = { options, rides: ['42'], useAI: true };
const env = { INSIGHTS_PREVIEW_TOKEN: token };
const analytics = globalThis.PulseAnalytics;

function request(body = payload) {
  return new Request('https://example.org/api/insights', {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
  });
}

function monthFixture(month) {
  const days = {};
  const rideDays = {};
  for (let i = 1; i <= 31; i++) {
    const day = month + '-' + String(i).padStart(2, '0');
    const wednesday = new Date(day + 'T12:00:00Z').getUTCDay() === 3;
    days[day] = { avg_wait: wednesday ? 20 : 23 };
    rideDays[day] = { avg_wait: wednesday ? 35 : 25 };
  }
  return {
    schema_version: 1, month, available_history: { earliest_month: '2025-01', latest_month: month },
    parks: { epcot: { days } }, rides: { 42: { park: 'epcot', days: rideDays } },
  };
}

test('preview is private and static requests still work', async () => {
  assert.equal((await worker.fetch(request(), {})).status, 403);
  assert.equal((await worker.fetch(request(), { INSIGHTS_PREVIEW_TOKEN: 'x'.repeat(40) })).status, 403);
  const assets = { fetch: () => new Response('asset') };
  assert.equal(await (await worker.fetch(new Request('https://example.org/'), { ASSETS: assets })).text(), 'asset');
});

test('rejects invalid selections before reading history', async () => {
  for (const body of [
    { options: [options[0], options[0]] },
    { options: [options[0], { park: 'epcot', day: '2026-02-30' }] },
    { options, rides: Array.from({ length: 21 }, (_, i) => String(i)) },
    { options, rides: ['1','1'] },
    { options, rides: ['invalid'] },
  ]) assert.equal((await worker.fetch(request(body), env)).status, 400);
});

test('eight prior weekdays, exact threshold, priority reversal and missing evidence', async () => {
  const months = [];
  const evidence = await analytics.loadEvidence(options, '2026-12-08', async month => {
    months.push(month);
    return monthFixture(month);
  });
  assert.deepEqual(months, [...new Set(months)]);
  assert.equal(evidence[0].days.length, 8);
  assert.equal(evidence[0].days.at(-1), '2026-12-02');
  const parks = analytics.parkWaitStats(evidence);
  assert.equal(analytics.recommend(evidence, parks, []).winner, 'A');
  const rides = [{ stats: evidence.map(item => analytics.rideWaitStats(item, '42')) }];
  assert.equal(analytics.recommend(evidence, parks, rides).winner, 'B');
  rides[0].stats[0].count = 3;
  assert.equal(analytics.recommend(evidence, parks, rides).reason, 'ride_coverage');
  parks[0].median = 22;
  assert.equal(analytics.recommend(evidence, parks, []).winner, null);
  for (const [today, reason] of [['2026-12-09', 'partial_day'], ['2026-12-10', 'partial_day']]) {
    const data = await analytics.loadEvidence(options, today, async month => monthFixture(month));
    assert.equal(analytics.recommend(data, analytics.parkWaitStats(data), []).reason, reason);
  }
});

test('trusted facts only, opt-in model, fallback on invalid output or unavailable history', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-09T02:00:00Z') });
  const history = t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(new URL(url).hostname, 'wdw-queue-probe.jacocksr.workers.dev');
    return Response.json(monthFixture(new URL(url).searchParams.get('month')));
  });
  const run = t.mock.fn(async (model, input) => {
    assert.match(model, /granite/);
    assert.match(input.messages[1].content, /D0:/);
    return { choices: [{ message: { content: 'D0' } }] };
  });
  const send = async body => (await worker.fetch(request(body), { ...env, AI: { run } })).json();
  assert.equal((await send({ options })).source, 'calculated');
  assert.equal(run.mock.callCount(), 0);
  const answer = await send({ ...payload, prompt: 'untrusted text' });
  assert.equal(answer.source, 'ai-assisted');
  assert.equal(answer.decision.winner, 'B');
  assert.equal(answer.parks[0].count, 8);
  assert.doesNotMatch(JSON.stringify(run.mock.calls), /untrusted text/);
  run.mock.mockImplementation(async () => ({ response: 'D1' }));
  assert.equal((await send(payload)).source, 'ai-assisted');
  run.mock.mockImplementation(async () => ({ response: 'D9' }));
  assert.equal((await send(payload)).source, 'calculated');
  run.mock.mockImplementation(async () => ({ response: 'Option A saves 99 minutes' }));
  assert.equal((await send(payload)).source, 'calculated');
  run.mock.mockImplementation(async () => { throw Error('quota'); });
  assert.equal((await send(payload)).source, 'calculated');
  history.mock.mockImplementation(async () => new Response('offline', { status: 503 }));
  assert.equal((await send(payload)).decision.reason, 'history_unavailable');
  assert.equal(run.mock.callCount(), 5);
});

test('priority savings use the full unrounded sum and identify the largest gap', async () => {
  const evidence = await analytics.loadEvidence(options, '2026-12-08', async month => monthFixture(month));
  const parks = analytics.parkWaitStats(evidence);
  const rides = [
    { id: '42', stats: [{ count: 8, median: 60.7 }, { count: 8, median: 73 }] },
    { id: '43', stats: [{ count: 8, median: 54 }, { count: 8, median: 60.3 }] },
  ];
  const facts = analytics.insightFacts(evidence, parks, rides);
  assert.match(facts.savings, /19 fewer minutes.*Option A/);
  assert.match(facts.summary, /9.3 minutes/);
  rides[0].stats[0].count = 3;
  assert.equal(analytics.insightFacts(evidence, parks, rides).savings, undefined);
});

test('branch preview limits anonymous inference and requires same origin', async () => {
  const origin = 'https://pp-update-park-pulse.jacocksr.workers.dev';
  const limit = async () => ({ success: false });
  for (const referer of [origin, 'https://example.org']) {
    const input = new Request(origin + '/api/insights', { method: 'POST', headers: { Origin: referer } });
    const response = await worker.fetch(input, { INSIGHT_LIMIT: { limit } });
    assert.equal(response.status, referer === origin ? 429 : 403);
  }
});

test('preview reads the fixed calendar route through the queue service binding', async () => {
  const service = { fetch: async url => {
    const endpoint = new URL(url);
    assert.equal(endpoint.pathname, '/api/history-calendar');
    return Response.json(monthFixture(endpoint.searchParams.get('month')));
  } };
  const result = await worker.fetch(request({ options }), { ...env, PARK_HISTORY: service });
  assert.equal((await result.json()).decision.winner, 'A');
});

test('unequal lists rank by per-ride mean, preserve park tradeoffs and require coverage', async () => {
  const day = '2026-11-04';
  const choices = ['magic_kingdom', 'epcot'].map(park => ({ park, day }));
  const days = avg_wait => ({ [day]: { avg_wait } });
  const evidence = await analytics.loadEvidence(choices, '2026-12-14', async () => ({
    parks: { magic_kingdom: { days: days(30) }, epcot: { days: days(20) } },
    rides: Object.fromEntries([31.7, 68, 50.4, 52.2, 63.5].map((wait, i) =>
      [String(i), { park: choices[Number(i > 2)].park, name: 'Ride ' + i, days: days(wait) }])),
  }));
  const rides = analytics.selectedRideStats(evidence, ['0', '1', '2', '3', '4']);
  const parks = analytics.parkWaitStats(evidence);
  const facts = analytics.insightFacts(evidence, parks, rides);
  assert.equal(facts.decision.winner, 'A');
  assert.deepEqual(facts.decision.averages.map(n => n.toFixed(2)), ['50.03', '57.85']);
  assert.match(facts.details[0], /park average favors Option B/);
  assert.ok(!facts.savings);
  assert.equal(analytics.recommend(evidence, parks, rides.slice(0, 3)).reason, 'missing_favorites');
  rides[0].stats[0].count = 0;
  assert.equal(analytics.recommend(evidence, parks, rides).reason, 'ride_coverage');
});

test('four park Worker request uses 20 favorites, closest challenger and verified Granite details', async () => {
  const day = '2025-12-01';
  const options = Object.keys(analytics.parkNames).map(park => ({ park, day }));
  const rides = Array.from({ length: 20 }, (_, i) => String(i));
  const days = avg_wait => ({ [day]: { avg_wait } });
  const fixture = {
    ...monthFixture('2025-12'),
    parks: Object.fromEntries(options.map(({ park }, i) => [park, { days: days(20 + i * 5) }])),
    rides: Object.fromEntries(rides.map((id, i) => [id, {
      name: 'Favorite ' + id, park: options[i % 4].park, days: days([50, 40, 25, 15][i % 4]),
    }])),
  };
  const PARK_HISTORY = { fetch: async () => Response.json(fixture) };
  const AI = { run: async () => ({ response: 'D0' }) };
  const send = async () => (await worker.fetch(request({ options, rides, useAI: true }), { ...env, PARK_HISTORY, AI })).json();
  const result = await send();
  assert.equal(result.source, 'ai-assisted');
  assert.equal(result.decision.winner, 'D');
  assert.equal(result.decision.difference, 10);
  assert.match(result.summary, /runner-up Option C/);
  assert.match(result.detail, /selected rides favor Option D/);
  assert.equal(result.rides.length, 20);
  assert.ok(!result.rides[0].ride);
  for (const [id, ride] of Object.entries(fixture.rides)) if (+id % 4 === 2) ride.days = days(17);
  assert.equal((await send()).decision.winner, null);
  assert.ok(analytics.validOptions(options.slice(0, 3)));
  assert.ok(!analytics.validOptions([...options, { ...options[0], day: '2025-12-03' }]));
  assert.ok(!analytics.validOptions([...options.slice(0, 3), options[1]]));
});

test('ride periods use local boundaries and exclude closures, sparse samples and other dates', () => {
  const eastern = date => ({ day: date.getUTCHours() < 5 ? 'previous' : 'today', hour: date.getUTCHours() - 5 });
  const readings = [{ day: 'today', points: [
    [0, 90], [54000, 10], [54300, 20], [54600, 30], [54900, null], [55200, 0],
    [57600, 40], [57900, 50], [79200, 10], [79500, 15], [79800, 20],
  ] }];
  assert.deepEqual(PulseAnalytics.waitPeriods(readings, false, eastern), [20, null, 15]);
});

test('future period medians weight each matching day equally and require four covered days', () => {
  const readings = [5, 10, 30, 80].map((wait, i) => ({
    day: String(i), points: Array.from({ length: i === 3 ? 40 : 3 }, (_, j) => [86400 * i + j * 300, wait]),
  }));
  const eastern = date => ({ day: String(Math.floor(date.getTime() / 86400000)), hour: 14 });
  assert.deepEqual(PulseAnalytics.waitPeriods(readings.slice(0, 3), true, eastern), [null, null, null]);
  assert.deepEqual(PulseAnalytics.waitPeriods(readings, true, eastern), [null, 20, null]);
});

test('hopper compares both orders for every selected ride and the chosen finish window', () => {
  const groups = [[[12, 40, 35], [18, 45, 40]], [[20, 80, 25]]];
  assert.deepEqual(PulseAnalytics.hopOrder(groups, 2),
    { first: 0, waits: [30, 25], difference: 40, similar: false });
  assert.deepEqual(PulseAnalytics.hopOrder(groups, 1),
    { first: 1, waits: [20, 85], difference: 5, similar: false });
});

test('hopper needs both windows for every favorite and flags small differences', () => {
  const groups = [[[10, 15, null]], [[20, 23, 35]]];
  assert.equal(PulseAnalytics.hopOrder(groups, 2), null);
  assert.equal(PulseAnalytics.hopOrder([groups[0], []], 1), null);
  assert.equal(PulseAnalytics.hopOrder(groups, 1).similar, true);
});

test('park starter averages reliable hours per ride, then gives standard rides equal weight', () => {
  const ride = (wait, samples = 20) => ({ park: 'epcot', buckets: {
    wed_08: { avg_wait: wait, samples }, wed_11: { avg_wait: 22, samples: 15 },
    wed_17: { avg_wait: 55, samples: 14 }, thu_10: { avg_wait: 90, samples: 100 },
  } });
  const rides = [ride(10), ride(20), ride(30, 80), { ...ride(90), show: true },
    { ...ride(95), park: 'animal_kingdom' }];
  rides[0].buckets.wed_09 = { avg_wait: 30, samples: 60 };
  rides[0].buckets.wed_10 = { avg_wait: 0, samples: 80 };
  const result = PulseAnalytics.parkPeriods({ rides }, 'epcot', 'wed', r => !r.show);
  assert.deepEqual(result, [25, 22, null]);
});

test('park starter leaves thin or missing periods blank and declines incomplete routes', () => {
  const summary = { rides: [1, 2].map(() => ({ park: 'epcot', buckets: {
    tue_10: { avg_wait: 11, samples: 90 },
  } })) };
  for (const source of [summary, null]) {
    const periods = PulseAnalytics.parkPeriods(source, 'epcot', 'tue', () => true);
    assert.deepEqual(periods, [null, null, null]);
    assert.equal(PulseAnalytics.hopOrder([[periods], [[15, 10, 25]]], 2), null);
  }
});

test('close favorites surface a park-wide tiebreaker and a specific ride to check', async () => {
  const day = '2026-11-03';
  const choices = ['magic_kingdom', 'epcot'].map(park => ({ park, day }));
  const days = avg_wait => ({ [day]: { avg_wait } });
  const evidence = await analytics.loadEvidence(choices, '2026-12-14', async () => ({
    parks: { magic_kingdom: { days: days(20.8) }, epcot: { days: days(29) } },
    rides: {
      1: { park: 'magic_kingdom', name: 'TRON', days: days(53.8) },
      2: { park: 'epcot', name: 'Remy', days: days(45.7) },
      3: { park: 'epcot', name: 'Test Track', days: days(58.4) },
    },
  }));
  const stats = analytics.selectedRideStats(evidence, ['1', '2', '3']);
  const facts = analytics.insightFacts(evidence, analytics.parkWaitStats(evidence), stats);
  assert.equal(facts.decision.winner, null);
  assert.match(facts.details[0], /Magic Kingdom.*8.2 minutes less than at EPCOT/);
  assert.match(facts.details[1], /Test Track.*58.4/);
  const route = analytics.hopOrder([[[43.095, 53, 57.931]], [[39.815, 47, 46.413], [50.926, 58, 63.295]]], 2);
  assert.equal(route.first, 1);
  assert.deepEqual(route.waits.map(Math.round), [91, 58]);
  assert.equal(Math.round(route.difference), 4);
});

test('short evening data cannot win a Hopper comparison', () => {
  const summary = { rides: [1, 2, 3].map(() => ({ park: 'animal_kingdom', buckets: {
    tue_17: { avg_wait: 20, samples: 18 }, tue_18: { avg_wait: 10, samples: 18 },
    tue_21: { avg_wait: 1, samples: 20 },
  } })) };
  const coverage = {};
  const periods = close => analytics.parkPeriods(summary, 'animal_kingdom', 'tue', () => true, coverage, close);
  assert.equal(periods(18)[2], null);
  assert.equal(coverage.hours, 1);
  assert.equal(periods(24)[2], 15);
  assert.equal(coverage.hours, 2);
  for (const ride of summary.rides) {
    for (let hour = 11; hour < 17; hour++) ride.buckets['tue_' + hour] = { avg_wait: 32, samples: 100 };
  }
  assert.equal(periods(24)[2], null, 'occasional late openings are not typical');
  delete summary.rides[2].buckets.tue_18;
  assert.equal(periods(24)[2], null);
  const readings = [{ day: 'today', points: [[0, 10], [300, 10], [600, 10]] }];
  const clock = () => ({ day: 'today', hour: 17 });
  assert.equal(analytics.waitPeriods(readings, false, clock, true)[2], null);
});

test('trip plan trades a small loss for a larger gain, flags ties and refuses gaps', () => {
  const plan = (values, width) => analytics.tripPlan(values.map(score => ({ score })), width);
  assert.deepEqual(plan([-.4, -.39, -.35, .4], 2), { stops: [1, 2], tied: false });
  assert.deepEqual(plan([-.2, -.2, .1], 1), { stops: [0], tied: true });
  assert.deepEqual(plan([0, 0, 0, 0], 2), { stops: [0, 3], tied: true });
  assert.deepEqual(plan([0, -.1, .1, .2, .3, -.2], 3).stops, [1, 5]);
  assert.equal(plan([-.2, null], 1), null);
  assert.equal(plan([-.2, 0], 0), null);
  assert.equal(plan(Array(56).fill(.2), 4).stops.length, 4);
});

test('trip baselines use only preceding days, score favorites separately and reject sparse history', async () => {
  const park = 'animal_kingdom';
  const day = '2026-12-01';
  const options = [{ park, day }];
  const getData = async month => {
    const days = avg_wait => Object.fromEntries(Array.from({ length: 21 }, (_, i) =>
      [month + '-' + String(i + 1).padStart(2, '0'), { avg_wait, ride_count: 6 }]));
    const history = (usual, wait) => month === '2026-11' ? days(usual) : month === '2026-12' ? days(wait) : {};
    return { parks: { [park]: { days: history(20, 15) } },
      rides: { 1: { park, days: history(40, 50) } } };
  };
  const evidence = await analytics.loadEvidence(options, '2026-12-10', getData, true);
  const score = ids => analytics.tripScores(evidence, ids)[0];
  assert.equal(evidence[0].reference.at(-1), '2026-10-06');
  assert.equal(score([]).score, -.25);
  assert.equal(score([]).coverage, 6);
  assert.equal(score(['1']).score, .25);
  assert.equal(score(['2']).score, null);
  delete analytics.monthFor(evidence[0], '2026-11-01').parks[park].days['2026-11-01'];
  assert.equal(score([]).score, null);
  evidence[0].partial = true;
  assert.equal(score(['1']).score, null);
});

test('planner accepts up to four parks across fourteen days and rejects ambiguous grids', () => {
  const parks = ['epcot', 'magic_kingdom', 'animal_kingdom', 'hollywood_studios'];
  const dates = Array.from({ length: 14 }, (_, i) => '2026-12-' + String(i + 1).padStart(2, '0'));
  assert.equal(analytics.plannerOptions(parks, dates).length, 56);
  for (const days of [[], dates.slice().reverse(), [dates[0], dates[0]], [dates[0], '2026-12-15']]) {
    assert.equal(analytics.plannerOptions(parks, days), null);
  }
  assert.equal(analytics.plannerOptions(['epcot', 'epcot'], dates), null);
  assert.equal(analytics.plannerOptions(['epcot'], [dates[0]]), null);
  assert.equal(analytics.relativeLeader([{ score: -.2 }, { score: -.15 }]), 0);
  assert.equal(analytics.relativeLeader([{ score: -.2 }, { score: -.16 }]), null);
});

test('trip insight follows priority rides and only accepts calculated supporting details', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-09T02:00:00Z') });
  const PARK_HISTORY = { fetch: async url => {
    const month = monthFixture(new URL(url).searchParams.get('month'));
    month.rides['42'].name = 'Test Track';
    return Response.json(month);
  } };
  const body = { mode: 'planner', days: options.map(o => o.day), parks: ['epcot'], rides: ['42'], useAI: true };
  const send = async response => (await worker.fetch(request(body), { ...env, PARK_HISTORY, AI: { run: async () => ({ response }) } })).json();
  const result = await send('D0');
  assert.equal(result.source, 'ai-assisted');
  assert.deepEqual(result.decision.stops, [1]);
  assert.match(result.summary, /10 min lower/);
  assert.match(result.detail, /Test Track/);
  const rejected = await send('Go on Wednesday.');
  assert.equal(rejected.source, 'calculated');
  assert.equal(rejected.summary, result.summary);
  body.rides = [];
  assert.deepEqual((await send('D0')).decision.stops, [0]);
});

test('overview uses fixed prompts and rejects invented claims or invalid voices', async () => {
  const body = { mode: 'overview', useAI: true, situation: 'quiet', tone: 'dry', prompt: 'untrusted text' };
  const send = async response => worker.fetch(request(body), { ...env, AI: { run: async (_, input) => {
    assert.doesNotMatch(JSON.stringify(input), /untrusted text/);
    return { response };
  } } });
  assert.deepEqual(await (await send('“Your feet approve.”')).json(), { line: 'Your feet approve.', source: 'ai-assisted' });
  for (const output of ['Only 42 minutes!', 'Tickets are free!', '<b>Fun</b>', 'The park is closed.']) {
    assert.deepEqual(await (await send(output)).json(), { line: null, source: 'calculated' });
  }
  body.tone = 'custom';
  assert.equal((await send('Test.')).status, 400);
});

test('Overview rotates every half hour across voices, including the next morning and repeated AI replies', async () => {
  const { readFileSync } = await import('node:fs');
  const { runInNewContext } = await import('node:vm');
  const script = readFileSync(new URL('../public/assets/js/pulse-insights.js', import.meta.url), 'utf8');
  const start = Date.parse('2026-12-16T14:00Z');
  const hour = 3600000;
  let now = start, calls = 0;
  const saved = new Map();
  function load(voice, preview = false) {
    const window = {};
    runInNewContext(script, {
      window, Date: { now: () => now }, AbortSignal,
      location: { hostname: preview ? analytics.previewHost : 'example.org' },
      PulseAnalytics: analytics,
      localStorage: {
        getItem: key => key === 'pp_insight_voice' ? voice : saved.get(key),
        setItem: (key, value) => saved.set(key, value),
      },
      fetch: async () => {
        calls++;
        return Response.json({ source: 'ai-assisted', line: 'Your feet approve.' });
      },
    });
    return (gap, expanded = true) => window.PulseInsights.overview(
      [-40, -40 + gap].map(pctDiff => ({ comp: { pctDiff } })), false, expanded, () => {});
  }
  for (const voice of ['brief', 'guide', 'playful', 'dry', 'chaos']) {
    for (const gap of [0, 2, 14]) {
      now = start;
      const show = load(voice);
      const first = show(gap).text;
      assert.match(first, /^Waits here are 40% below usual/);
      now += 29 * 60000;
      assert.equal(load(voice)(gap).text, first);
      now = start + 30 * 60000;
      assert.notEqual(show(gap).text, first);
      now = start + 24 * hour;
      assert.notEqual(show(gap).text, first);
    }
  }
  now = start;
  const preview = load('chaos', true);
  preview(14, false);
  assert.equal(calls, 0);
  preview(14);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(preview(14).assisted, true);
  assert.equal(calls, 1);
  now += 30 * 60000;
  const reopened = load('chaos', true);
  reopened(14);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(reopened(14).assisted, false);
  assert.equal(reopened(14).text, load('chaos')(14).text);
  assert.equal(calls, 2);
});

test('Worker reuses verified replies within a half hour and varies the next prompt at the boundary', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-16T14:00:00Z') });
  const entries = new Map();
  const prompts = [];
  const prior = globalThis.caches;
  t.after(() => {
    if (prior === undefined) delete globalThis.caches;
    else globalThis.caches = prior;
  });
  globalThis.caches = { default: {
    match: async key => entries.get(key)?.clone(),
    put: async (key, response) => entries.set(key, response),
  } };
  const AI = { run: async (_, input) => {
    prompts.push(input.messages[1].content);
    return { response: 'Your feet approve.' };
  } };
  const body = { mode: 'overview', useAI: true, situation: 'quiet', tone: 'dry' };
  const send = async () => (await worker.fetch(request(body), { ...env, AI }, { waitUntil() {} })).json();
  assert.equal((await send()).source, 'ai-assisted');
  t.mock.timers.tick(1799999);
  assert.equal((await send()).source, 'ai-assisted');
  assert.equal(prompts.length, 1);
  t.mock.timers.tick(1);
  assert.equal((await send()).source, 'ai-assisted');
  assert.equal(prompts.length, 2);
  assert.notEqual(prompts[0], prompts[1]);
  assert.equal(entries.size, 2);
});

test('Park Hopper rotates every half hour for every voice, finish window and close call', async () => {
  const { readFileSync } = await import('node:fs');
  const { runInNewContext } = await import('node:vm');
  const script = readFileSync(new URL('../public/assets/js/pulse-insights.js', import.meta.url), 'utf8');
  for (const voice of ['brief', 'guide', 'playful', 'dry', 'chaos']) {
    const window = {};
    let now;
    runInNewContext(script, {
      window, Date: { now: () => now }, PulseAnalytics: analytics,
      localStorage: { getItem: () => voice },
    });
    for (const end of ['midday', 'evening']) {
      for (const similar of [false, true]) {
        const plan = { first: 'EPCOT', last: 'Magic Kingdom', gap: 14, end, similar };
        let previous;
        for (let i = 0; i < 50; i++) {
          now = Date.parse('2026-12-17T14:00Z') + i * 1800000;
          const text = window.PulseInsights.hopAdvice(plan);
          assert.notEqual(text, previous, voice);
          if (similar) assert.doesNotMatch(text, /14 min/);
          else for (const fact of ['EPCOT', 'Magic Kingdom', end, '14 min']) assert.ok(text.includes(fact), text);
          now += 1799999;
          assert.equal(window.PulseInsights.hopAdvice(plan), text);
          previous = text;
        }
      }
    }
  }
});

test('Attractions AI uses the requested personality and only verified option codes', async () => {
  let calls = 0;
  const AI = { async run(_model, options) {
    calls++;
    const prompt = JSON.stringify(options.messages);
    assert.match(prompt, /dry, gently sarcastic/);
    assert.doesNotMatch(prompt, /visitor private search/i);
    return { response: 'D1 | Your feet requested a vote.' };
  } };
  const body = { mode: 'attractions', useAI: true, tone: 'dry', choices: ['quick', 'alternate'], search: 'visitor private search' };
  const bindings = { ...env, AI, PARK_HISTORY: { fetch() { throw new Error('No history needed'); } } };
  const response = await worker.fetch(request(body), bindings, {});
  assert.deepEqual(await response.json(), { source: 'ai-assisted', choice: 'quick', line: 'Your feet requested a vote.' });
  assert.equal(calls, 1);
  for (const choices of [[], ['alternate', 'alternate'], ['nearby', 'custom prompt']]) {
    assert.equal((await worker.fetch(request({ ...body, choices }), bindings, {})).status, 400);
  }
  assert.equal((await worker.fetch(request({ ...body, tone:'made-up' }), bindings, {})).status, 400);
  assert.equal(calls, 1);
  const unsafeLine = { AI: { run: () => ({ response: 'D0 | Every ride will open tomorrow.' }) } };
  assert.deepEqual(await (await worker.fetch(request(body), { ...env, ...unsafeLine }, {})).json(),
    { source: 'ai-assisted', choice: 'alternate', line: null });
  const invalid = { AI: { run: () => ({ response: 'D9 | That was fun.' }) } };
  assert.deepEqual(await (await worker.fetch(request(body), { ...env, ...invalid }, {})).json(),
    { source: 'calculated', choice: null, line: null });
  assert.deepEqual(await (await worker.fetch(request(body), env, {})).json(),
    { source: 'calculated', choice: null, line: null });
});


test('Attractions favorite advice weighs long and unreported waits without sending ride names', async () => {
  let calls = 0;
  const body = { mode: 'attractions', useAI: true, tone: 'guide', choices: ['favorite', 'tradeoff'], parkWait: 10,
    favoriteWaits: [{ wait: 55, typical: 65, name: 'Private ride name' }, { wait: null, typical: null }] };
  const AI = { async run(_model, { messages }) {
    calls++;
    assert.match(messages[0].content, /even if its wait is longer/);
    assert.match(messages[1].content, /"parkWait":10/);
    assert.match(messages[1].content, /"wait":55,"typical":65/);
    assert.match(messages[1].content, /"wait":null,"typical":null/);
    assert.doesNotMatch(messages[1].content, /Private ride name/);
    return { response: 'D1 | A detached joke must not show.' };
  } };
  const response = await worker.fetch(request(body), { ...env, AI }, {});
  assert.deepEqual(await response.json(), { source: 'ai-assisted', choice: 'tradeoff', line: null });
  for (const change of [{ choices: ['nearby'] }, { favoriteWaits: [{ wait: '55', typical: null }] },
    { favoriteWaits: Array(6).fill({ wait: 35, typical: null }) }, { parkWait: -1 }]) {
    assert.equal((await worker.fetch(request({ ...body, ...change }), { ...env, AI }, {})).status, 400);
  }
  assert.equal(calls, 1);
});


test('Attractions excludes the named landmarks but not the Main Street railroad', () => {
  for (const name of ['Swiss Family Treehouse', 'Casey’s Splash and Soak', "Casey Jr. Splash 'N' Soak Station",
    'Cinderella’s Castle', 'Main Street, U.S.A.', 'Main Street Vehicles']) assert.equal(analytics.attractionEligible({ name }), false, name);
  for (const name of ['Walt Disney World Railroad - Main Street, U.S.A.', 'Enchanted Tales with Belle'])
    assert.equal(analytics.attractionEligible({ name }), true, name);
});

test('Attractions uses a single model-written paragraph with strictly verified slots', async () => {
  const body = { mode: 'attraction_copy', tone: 'playful', parkWait: 10, pick: { wait: 20, typical: 40, favorite: true },
    alternate: { wait: 10, typical: null, favorite: false }, favorites: [{ wait: 20, typical: 40 }, { wait: 55, typical: null }] };
  const paragraph = 'Begin your adventure with [[PICK]]. For a change of scenery, try [[ALT]].';
  const AI = { run(_model, { messages }) {
    assert.match(messages[0].content, /whimsical and magical/);
    assert.match(messages[1].content, /"wait":55/);
    return { response: paragraph };
  } };
  const result = await worker.fetch(request(body), { ...env, AI }, {});
  assert.deepEqual(await result.json(), { source: 'ai-assisted', copy: paragraph });
  for (const copy of ['Try [[PICK]] and [[PICK]].', 'Try [[ALT]] before [[PICK]].', 'Try [[PICK]] now.',
    'Try [[PICK]] or Swiss Family Treehouse at five minutes.', 'Try [[PICK]]. [[ALT]] will reopen soon.',
    'Try [[PICK]] or [[ALT]] at 5.']) {
    assert.equal(analytics.validAttractionCopy(copy, true), false, copy);
    const fallback = await worker.fetch(request(body), { ...env, AI: { run: () => ({ response: copy }) } }, {});
    assert.deepEqual(await fallback.json(), { source: 'calculated', copy: null });
  }
});

test('Attractions weighs unusual waits and only offers a distinct alternative', () => {
  const tour = { id: 120, name: 'Star Tours', wait_time: 5 };
  const film = { id: 98, name: 'Vacation Fun – An Original Animated Short with Mickey & Minnie', wait_time: 10 };
  const coaster = { id: 5476, name: 'Slinky Dog Dash', wait_time: 10 };
  const plan = (list, ids = [], search = false) =>
    analytics.attractionPlan(list, new Set(ids), r => r === coaster ? 45 : null, search);
  const quick = plan([film, tour]);
  assert.equal(quick.lead.ride, tour);
  assert.ok(!quick.alternate);
  assert.equal(plan([film]), null);
  assert.equal(plan([film], [], true).lead.ride, film);
  assert.equal(plan([film, tour], ['98']).lead.ride, film);
  const opportunity = plan([tour, film, coaster]);
  assert.equal(opportunity.lead.ride, coaster);
  assert.equal(opportunity.lead.delta, 35);
  assert.equal(opportunity.alternate.ride, tour);
  coaster.wait_time = 75;
  const busy = plan([tour, coaster], ['5476']);
  assert.equal(busy.lead.ride, tour);
  assert.equal(busy.alternate.ride, coaster);
  assert.equal(plan([tour, { ...coaster, wait_time: 5 }]).tied, true);
});

test('Attractions rejects generic, off-topic and misleading single-ride copy', () => {
  for (const text of ['The itinerary has spoken: [[PICK]].', 'Try [[PICK]].',
    '[[PICK]] a whimsical carousel ride.', '[[PICK]] a leisurely carriage ride.',
    'Try [[PICK]] for a scenic route.', 'Hurry to [[PICK]].', 'Try [[PICK]] nearby.', 'Go to [[PICK]] and [[ALT]].']) {
    assert.equal(analytics.validAttractionCopy(text, false, 'chaos'), false);
  }
  assert.equal(analytics.validAttractionCopy('Try [[PICK]].', false, 'brief'), true);
});

test('Attractions substitutes only a final ride marker and rejects invented descriptions', async () => {
  const body = { mode: 'attraction_copy', tone: 'dry', parkWait: 5,
    pick: { wait: 5, typical: 10, favorite: false }, alternate: null, favorites: [] };
  const send = async response => (await worker.fetch(request(body), {
    ...env, AI: { run: () => ({ response }) },
  })).json();
  assert.equal((await send('My exhausted feet have nominated Zippy.')).copy, 'My exhausted feet have nominated [[PICK]].');
  for (const reply of ['Zippy is a carousel.', 'I choose Zippy for the scenery.', 'Zippy or Zippy.']) {
    assert.equal((await send(reply)).source, 'calculated');
  }
});

test('Trends uses existing Granite model with bounded data, rejects unsupported cases and has safe fallback', async () => {
  const input={mode:'trend',tone:'guide',kind:'later',scope:'ride',current:65,usual:55,typical:35,hour:13};
  const ctx={waitUntil(){}};
  let n=0;
  const ai={run:async (model,opts)=>{n++;assert.equal(model,'@cf/ibm-granite/granite-4.0-h-micro');assert.ok(opts.messages[1].content.includes('"typical":35'));assert.ok(!opts.messages[1].content.includes('untrusted'));return {response:'D1'};}};
  const good=await worker.fetch(request({...input,untrusted:'untrusted'}),{...env,AI:ai},ctx);
  assert.deepEqual(await good.json(),{source:'ai-assisted',choice:'comparison'});
  assert.equal(n,1);
  const fallback=await worker.fetch(request(input),env,ctx);
  assert.deepEqual(await fallback.json(),{source:'calculated',choice:null});
  for (const bad of [{...input,typical:54},{...input,hour:24},{...input,tone:'other'},{...input,current:'65'},{...input,kind:'now'}])
    assert.equal((await worker.fetch(request(bad),{...env,AI:ai},ctx)).status,400);
  assert.equal(n,1);
  const hallucination=await worker.fetch(request(input),{...env,AI:{run:async()=>({response:'D8'})}},ctx);
  assert.deepEqual(await hallucination.json(),{source:'calculated',choice:null});
});
