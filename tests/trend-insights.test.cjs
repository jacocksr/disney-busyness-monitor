const {test} = require('node:test');
const assert = require('node:assert/strict');
const {calculate,copy} = require('../public/assets/js/trend-insights.js');
const stamp='2026-12-08T16:00:00Z';
function fixture() {
 const rides=Array.from({length:5},(_,i)=>({id:i+1,is_open:true,wait_time:65,last_updated:stamp}));
 const summary={updated_at:stamp,min_samples_for_reliable:15,rides:Object.fromEntries(rides.map(r=>[r.id,{buckets:{
   tue_11:{avg_wait:55,samples:50},tue_12:{avg_wait:48,samples:50},
   tue_13:{avg_wait:35,samples:50},tue_14:{avg_wait:32,samples:50},
   tue_15:{avg_wait:70,samples:50},tue_16:{avg_wait:10,samples:3},
   tue_17:{avg_wait:5,samples:50}
 }}]))};
 return {rides,summary,now:Date.parse(stamp),liveAt:stamp,clock:{day:'2026-12-08',weekday:'tue',hour:11,minuteOfDay:660},
  hours:{day:'2026-12-08',open:'09:00',close:'17:30'},scope:'park'};
}
test('earliest near-best later window uses same rides, and respects hours, support and uncertainty',()=>{
 const f=fixture(), a=calculate(f);
 assert.deepEqual(a,{kind:'later',scope:'park',hour:13,current:65,usual:55,typical:35,count:5});
 assert.match(copy(a).headline,/1 PM–2 PM ET/);
 assert.match(copy(a).note,/not a forecast/);
});
test('ride-specific current opportunity and stale/closed/missing suppression',()=>{
 const f=fixture(); f.scope='ride';f.rides=f.rides.slice(0,1);f.rides[0].wait_time=20;
 assert.equal(calculate(f).kind,'now');
 for (const mutate of [
  f=>f.rides[0].is_open=false, f=>f.rides[0].last_updated='2026-12-08T14:00:00Z',
  f=>f.liveAt='2026-12-08T14:00:00Z',f=>f.summary.updated_at='2026-12-07T16:00:00Z',
  f=>f.hours=null,f=>f.hours.day='2026-12-07',f=>f.clock.minuteOfDay=1080,
  f=>delete f.summary.rides[1].buckets.tue_11
 ]) { const f=fixture();f.scope='ride';f.rides=f.rides.slice(0,1);f.rides[0].wait_time=20;mutate(f);assert.equal(calculate(f),null); }
});
test('insufficient matched data or no real dip means no recommendation',()=>{
 const f=fixture(); for (const r of f.rides) {const bs=f.summary.rides[r.id].buckets;delete bs.tue_13;delete bs.tue_14;delete bs.tue_12;}
 assert.equal(calculate(f),null);
 const g=fixture();g.rides[0].is_open=false;g.rides[1].is_open=false;g.rides[2].is_open=false;
 assert.equal(calculate(g),null);
 const h=fixture();h.rides.forEach(r=>r.wait_time=54);for(const record of Object.values(h.summary.rides))record.buckets.tue_13.avg_wait=52,record.buckets.tue_14.avg_wait=50;
 assert.equal(calculate(h),null);
});

test('close-time dip cannot beat an earlier useful window, even on a late-closing day',()=>{
 for(const scope of ['park','ride']) {
  const f=fixture();f.scope=scope;if(scope==='ride')f.rides=f.rides.slice(0,1);
  f.hours.close='21:00';
  for(const r of Object.values(f.summary.rides)) {
   r.buckets.tue_12.avg_wait=35;r.buckets.tue_13.avg_wait=32;r.buckets.tue_14.avg_wait=30;
   r.buckets.tue_19={avg_wait:12,samples:100};r.buckets.tue_20={avg_wait:5,samples:100};
  }
  assert.equal(calculate(f).hour,12);
  f.hours.close='24:00';
  assert.equal(calculate(f).hour,12);
 }
});
test('only near-close improvement is suppressed, and closing buffer is relative to schedule',()=>{
 const f=fixture();f.scope='ride';f.rides=f.rides.slice(0,1);
 f.clock.hour=18;f.clock.minuteOfDay=18*60+30;
 f.summary.rides[1].buckets={
  tue_18:{avg_wait:65,samples:100},tue_19:{avg_wait:45,samples:100},
  tue_20:{avg_wait:12,samples:100},tue_21:{avg_wait:5,samples:100}};
 f.hours.close='21:00';
 assert.equal(calculate(f),null); // even 7–8pm leaves just one hour
 f.hours.close='23:00';
 assert.equal(calculate(f).hour,20); // 8–9pm is reasonable if two hours remain
 f.hours.close='22:30';
 assert.equal(calculate(f).hour,20); // inclusive 90-minute buffer
 f.hours.close='22:29';
 assert.equal(calculate(f).hour,19);
});
test('time spent waiting for a dip matters, and a genuinely favorable current wait can win',()=>{
 const f=fixture();f.scope='ride';f.rides=f.rides.slice(0,1);f.hours.close='21:00';
 const b=f.summary.rides[1].buckets;b.tue_11.avg_wait=65;b.tue_12.avg_wait=46;
 b.tue_13.avg_wait=45;b.tue_14.avg_wait=39;
 assert.equal(calculate(f).hour,12);
 f.rides[0].wait_time=35;b.tue_12.avg_wait=25;b.tue_13.avg_wait=24;b.tue_14.avg_wait=22;
 assert.equal(calculate(f).kind,'now');
 f.clock.minuteOfDay=11*60+45;f.hours.close='12:15';
 assert.equal(calculate(f),null); // not enough time to act on even a favorable wait
});

test('next-day closing clocks preserve daytime advice without suggesting midnight or guessing hours',()=>{
 const f=fixture();f.scope='ride';f.rides=f.rides.slice(0,1);
 f.clock.hour=18;f.clock.minuteOfDay=18*60+30;
 f.hours.open='08:00';
 f.summary.rides[1].buckets={
  tue_18:{avg_wait:65,samples:100},tue_20:{avg_wait:20,samples:100},
  tue_21:{avg_wait:40,samples:100}};
 for (const close of ['00:00','24:00','00:30','24:30','01:00','25:00']) {
  f.hours.close=close;assert.equal(calculate(f)?.hour,20,close);
 }
 for (const close of ['21:00','08:00','25:60','48:00','33:00']) {
  f.hours.close=close;assert.equal(calculate(f),null,close);
 }
 f.hours.close='25:00';f.hours.day='2026-12-07';assert.equal(calculate(f),null);
});
