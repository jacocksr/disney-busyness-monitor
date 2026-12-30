const assert = require('node:assert/strict');
const { test } = require('node:test');
const { displacement, visibleDisplacement, phase, contour, PERIOD, SETTLE, ORBIT_PERIOD, ATTACK, REVEAL } = require('../public/assets/js/dock-ripple.js');

test('one impulse rises, dips and rebounds with progressively less energy', () => {
  const t = [0, 191, 633, 1076, 1518, SETTLE, PERIOD];
  const h = t.map(displacement);
  assert.equal(h[0], 0);
  assert(h[1] > 2 && h[1] < 3);
  assert(h[2] < -1 && Math.abs(h[2]) < h[1]);
  assert(h[3] > .4 && h[3] < Math.abs(h[2]));
  assert(h[4] < 0 && Math.abs(h[4]) < h[3]);
  assert.equal(h[5], 0);
  assert.equal(h[6], 0);
});
test('the contour retains its inner radius and stays within the halo viewport', () => {
  const points = d => [...d.matchAll(/(-?[\d.]+) (-?[\d.]+)/g)].map(m => m.slice(1).map(Number));
  const calm = points(contour(0));
  const crest = points(contour(displacement(191)));
  const trough = points(contour(displacement(633)));
  const outer = calm.length / 2;
  assert.deepEqual(calm.slice(outer), crest.slice(outer));
  assert.deepEqual(calm.slice(outer), trough.slice(outer));
  const maxRadius = p => Math.max(...p.map(([x,y])=>Math.hypot(x-38,y-38)));
  assert(maxRadius(crest) > maxRadius(calm) + 2);
  assert(maxRadius(crest) < 36);
  assert(maxRadius(trough) < maxRadius(calm));
  // No second spatial crest during any phase of the temporal bounce.
  for (const pts of [calm, crest, trough]) {
    const radii = pts.slice(0, outer).map(([x,y]) => Math.hypot(x-38,y-38));
    const peak = radii.indexOf(Math.max(...radii));
    assert(radii.slice(1, peak+1).every((r,i) => r >= radii[i] - .02));
    assert(radii.slice(peak+1).every((r,i) => r <= radii[peak+i] + .02));
  }
});

test('the narrow crest rises above the rim over less than a tenth of its circumference', () => {
  const outerRadii = d => {
    // Use the same point extraction as the contour regression above.
    const coords = [...d.matchAll(/(-?[\d.]+) (-?[\d.]+)/g)].map(m => m.slice(1).map(Number));
    return coords.slice(0, coords.length / 2).map(([x,y]) => Math.hypot(x-38,y-38));
  };
  const calm = outerRadii(contour(0));
  const peak = outerRadii(contour(displacement(191)));
  const rises = peak.map((r,i) => r - calm[i]);
  const max = Math.max(...rises);
  const halfHeightDegrees = rises.filter(r => r >= max / 2).length * 155 / (rises.length - 1);
  assert(max > 2.4, max);
  assert(halfHeightDegrees > 25 && halfHeightDegrees < 36, halfHeightDegrees);
});

test('the first crest starts gently while preserving its full spring peak', () => {
  assert(Math.abs(displacement(1)) < .001);
  assert(displacement(50) < .35);
  assert(displacement(100) > displacement(50));
  assert(displacement(ATTACK) > 2);
  assert(displacement(191) > 2.4);
});

test('orbit and spring phases use elapsed time rather than the time of reactivation', () => {
  assert.equal(phase(1000, ORBIT_PERIOD), 1000);
  assert.equal(phase(1000 + ORBIT_PERIOD * 3, ORBIT_PERIOD), 1000);
  assert.equal(phase(1000 + 1350, ORBIT_PERIOD), 2350);
  assert.equal(phase(PERIOD + 191, PERIOD), 191);
  assert.equal(phase(ORBIT_PERIOD * 17 + 4799, ORBIT_PERIOD), 4799);
});

test('reappearing in the middle of any spring phase eases from rest without restarting the impulse', () => {
  for (let elapsed=0; elapsed<PERIOD; elapsed+=17) {
    assert.equal(Math.abs(visibleDisplacement(elapsed, 0)), 0);
    assert(Math.abs(visibleDisplacement(elapsed, 16)) < .02);
    assert(Math.abs(visibleDisplacement(elapsed, 70)) < .22);
    assert.equal(visibleDisplacement(elapsed, REVEAL), displacement(elapsed));
    assert.equal(visibleDisplacement(elapsed + PERIOD * 10, REVEAL + 500), displacement(elapsed));
  }
  assert.equal(visibleDisplacement(SETTLE + 50, 0), 0);
  assert.equal(visibleDisplacement(SETTLE + 50, REVEAL), 0);
  assert.equal(contour(visibleDisplacement(191,0)), contour(0));
});

test('mounted orbit resumes at the elapsed angle, ramps its geometry, and does no hidden frame work', () => {
  const { readFileSync } = require('node:fs');
  const { runInNewContext } = require('node:vm');
  let now = 0, id = 0;
  const frames = new Map(), timers = new Map(), classes = new Set(), style = new Map();
  let pathData;
  const path = { setAttribute(name, value) { if (name === 'd') pathData = value; } };
  const svg = {
    setAttribute() {},
    querySelector() { return path; },
    classList: { add(name) { classes.add(name); }, remove(name) { classes.delete(name); } },
    style: { setProperty(name, value) { style.set(name,value); } },
  };
  const sandbox = {
    module: { exports: {} },
    document: { createElementNS() { return svg; } },
    performance: { now: () => now },
    requestAnimationFrame(fn) { frames.set(++id,fn); return id; },
    cancelAnimationFrame(key) { frames.delete(key); },
    setTimeout(fn) { timers.set(++id,fn); return id; },
    clearTimeout(key) { timers.delete(key); },
    getComputedStyle() { return { animationName: 'none' }; },
  };
  runInNewContext(readFileSync(require.resolve('../public/assets/js/dock-ripple.js'), 'utf8'), sandbox);
  const api = sandbox.module.exports;
  const ripple = api.mount({ appendChild() {} });
  const draw = time => {
    now=time;
    const callbacks=[...frames.values()]; frames.clear();
    callbacks.forEach(fn=>fn(time));
  };
  now=191; ripple.sync(true);
  assert.equal(style.get('--pp-orbit-delay'), '-191ms');
  assert(classes.has('pp-orbit-running'));
  assert.equal(pathData, api.contour(0));
  draw(207);
  assert.equal(pathData, api.contour(api.visibleDisplacement(207,16)));
  draw(611);
  assert.equal(pathData, api.contour(api.displacement(611)));
  ripple.sync(false);
  assert(!classes.has('pp-orbit-running'));
  assert.equal(frames.size,0);
  assert.equal(timers.size,0);
  assert.equal(pathData,api.contour(0));

  // Return during the virtual quiet phase; the retired timer and frame
  // are not retained, and the orbit angle includes the time spent away.
  now=2100; ripple.sync(true);
  assert.equal(style.get('--pp-orbit-delay'), '-2100ms');
  draw(2116);
  assert.equal(pathData,api.contour(0));
  assert.equal(frames.size,0);
  assert.equal(timers.size,1);
  ripple.sync(false);
  assert.equal(timers.size,0);
  now=5310; ripple.sync(true);
  assert.equal(style.get('--pp-orbit-delay'), '-510ms');
  assert.equal(pathData,api.contour(0));
  draw(5326);
  assert.equal(pathData,api.contour(api.visibleDisplacement(5326,16)));
  ripple.sync(false);
  assert.equal(frames.size,0);
  assert.equal(timers.size,0);
});
