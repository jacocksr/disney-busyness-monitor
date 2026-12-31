const { test } = require('node:test');
const assert = require('node:assert/strict');
const {roundedRect,packet,PAD} = require('../public/assets/js/park-ripple.js');
const spring = require('../public/assets/js/dock-ripple.js');
test('gold wave follows native rounded rectangle at constant distance with continuous normals',()=>{
  for(const [w,h,r,b] of [[160,150,14,2],[172.3,193.8,14,2.25],[320,173,14,2]]) {
    const rect=roundedRect(w,h,r,b);
    const radius=r-b/2;
    assert.ok(Math.abs(rect.length-(2*(w-b+h-b)-8*radius+2*Math.PI*radius))<1e-8);
    const start=rect.point(0),end=rect.point(rect.length);
    assert.deepEqual(start,end);
    assert.equal(start.y,PAD+b/2);
    for(let s=0;s<rect.length;s+=.5) {
      const a=rect.point(s),c=rect.point(s+.5);
      const distance=Math.hypot(c.x-a.x,c.y-a.y);
      assert.ok(distance>.49&&distance<.50001);
      assert.ok(Math.abs(Math.hypot(a.nx,a.ny)-1)<1e-8);
      assert.ok(Math.hypot(c.nx-a.nx,c.ny-a.ny)<.05);
    }
  }
});
test('one localized peak shares the dock spring and stays within padded card geometry',()=>{
  const w=164,h=175,rect=roundedRect(w,h,14,2);
  const calm=packet(rect,40,0),peak=packet(rect,40,spring.displacement(200)),rebound=packet(rect,40,spring.displacement(650));
  assert.notEqual(peak.d,calm.d); assert.notEqual(rebound.d,peak.d);
  assert.deepEqual(packet(rect,rect.length+40,0),calm);
  for(let s=0;s<rect.length;s+=7) {
    const val=packet(rect,s,3);
    const nums=val.d.match(/-?\d+(?:\.\d+)?/g).map(Number);
    for(let i=0;i<nums.length;i+=2) assert.ok(nums[i]>=0 && nums[i]<=w+2*PAD && nums[i+1]>=0 && nums[i+1]<=h+2*PAD);
    assert.notEqual(val.start.x.toFixed(2)+val.start.y.toFixed(2),val.end.x.toFixed(2)+val.end.y.toFixed(2));
  }
});
