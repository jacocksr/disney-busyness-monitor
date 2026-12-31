const {test} = require('node:test');
const assert = require('node:assert/strict');
const {decision} = require('../public/assets/js/park-carousel.js');

test('park swipe requires distance or a coherent flick', () => {
  assert.equal(decision(-80, 340), 1);
  assert.equal(decision(80, 340), -1);
  assert.equal(decision(-30, 340, -.8), 1);
  assert.equal(decision(30, 340, .8), -1);
  assert.equal(decision(30, 340, -.8), 0);
  assert.equal(decision(-15, 340, -.8), 0);
  assert.equal(decision(50, 340), 0);
  assert.equal(decision(100, 1200), -1);
});
