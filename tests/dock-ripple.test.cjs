const assert = require('node:assert/strict');
const { test } = require('node:test');
const { displacement, contour, PERIOD, SETTLE } = require('../public/assets/js/dock-ripple.js');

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
