const {test} = require('node:test');
const assert = require('node:assert/strict');
const {decision, previewQueueContext, canScrollHorizontally} = require('../public/assets/js/park-carousel.js');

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

test('adjacent queues keep park-access restrictions and report freshness visible', () => {
  assert.deepEqual(previewQueueContext(null, false), {empty: 'Wait report unavailable.'});
  assert.deepEqual(previewQueueContext({phase: 'closed-for-day'}, false), {empty: 'Closed for the day.'});
  assert.deepEqual(previewQueueContext({phase: 'pre-open', openNow: true}, true), {empty: 'Awaiting today’s first wait report.'});
  assert.deepEqual(previewQueueContext({phase: 'open'}, false), {label:'Posted standby waits', notice:null});
  assert.deepEqual(previewQueueContext({phase: 'early-entry'}, false), {label:'Posted standby waits', notice:'Early Entry only (resort guests)'});
  assert.deepEqual(previewQueueContext({phase: 'open', clearingQueues:true}, true), {label:'Last reported standby waits', notice:'Park closed · final queues clearing'});
  assert.deepEqual(previewQueueContext({phase: 'open', specialEvent:{name:'After Hours'}}, false), {label:'Posted standby waits', notice:'After Hours · special event in progress'});
});

test('wide scroll regions keep column scrolling until the matching edge', () => {
  const region={scrollWidth:600,clientWidth:300,scrollLeft:0};
  assert.equal(canScrollHorizontally(region,-100),true);
  assert.equal(canScrollHorizontally(region,100),false);
  region.scrollLeft=150;
  assert.equal(canScrollHorizontally(region,-100),true);
  assert.equal(canScrollHorizontally(region,100),true);
  region.scrollLeft=300;
  assert.equal(canScrollHorizontally(region,-100),false);
  assert.equal(canScrollHorizontally(region,100),true);
});
