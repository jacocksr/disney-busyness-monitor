const {test}=require('node:test');
const assert=require('node:assert/strict');
const {makeModel,inspect,pulseSegments}=require('../public/assets/js/ride-timeline.js');
const minute=60000;
const start=Date.parse('2026-12-08T05:00:00Z'), end=start+24*60*minute;
const at=m=>start+m*minute;
const event=(a,b,c,category='temporary')=>({first_closed_at:at(a),last_closed_at:at(b),first_reopened_at:at(c),state:'completed',category});
test('recorded closure and actual missing periods stay distinct; observed zero is valid',()=>{
 const points=[[at(10),0],[at(15),25],[at(55),40],[at(60),45]];
 const data=points.map(([x,y])=>({x,y}));
 const model=makeModel({start,end,points,data,events:[event(20,35,40)]});
 assert.deepEqual(model.gaps,[{start:at(35),end:at(55)}]);
 assert.equal(inspect(model,at(10)).wait,0);
 assert.equal(inspect(model,at(25)).type,'closure');
 assert.equal(inspect(model,at(42)).type,'gap');
 assert.equal(inspect(model,at(60)).wait,45);
 assert.equal(model.min,at(10));assert.equal(model.max,at(60));
});
test('selected date clips time bounds but retains actual cross-midnight event reports',()=>{
 const points=[[at(5),30],[at(10),32],[at(1500),80]];
 const model=makeModel({start,end,points,data:points.map(([x,y])=>({x,y})),events:[event(-10,3,4,'unknown'),event(1430,1450,1460)]});
 assert.equal(model.min,start);assert.equal(model.max,end);
 assert.equal(model.events[0].first,at(-10));assert.equal(model.events[1].last,at(1450));
 assert.equal(model.readings.length,2);assert.equal(inspect(model,at(2)).type,'closure');
 assert.equal(inspect(model,at(100)).type,'none');
});
test('sweep follows actual line segments and never bridges a gap or changes values',()=>{
 const pts=[{x:0,y:10},{x:20,y:30},{x:30,y:NaN,skip:true},{x:70,y:30},{x:100,y:60}];
 const seg=pulseSegments(pts,90,90);
 assert(seg.length>0);
 assert(seg.every(p=>p.x2<=20||p.x1>=70));
 assert(seg.every(p=>p.alpha>=0&&p.alpha<=1));
 assert(seg.every(p=>p.x2<=90));
 assert(seg.filter(p=>p.x1<20).every(p=>Math.abs(p.y1-(10+p.x1))<.01));
 assert.equal(pts[1].y,30);
});
test('gold pulse peaks at the progressive line/area reveal and settles at the final reading',()=>{
 const {sweepGeometry,SWEEP_MS}=require('../public/assets/js/ride-timeline.js');
 const pts=[{x:10,y:30},{x:60,y:40},{x:70,y:NaN,skip:true},{x:90,y:50},{x:210,y:70}];
 const start=sweepGeometry(pts,0),mid=sweepGeometry(pts,(SWEEP_MS-230)/2),end=sweepGeometry(pts,SWEEP_MS-230);
 assert.equal(start.edge,10);assert.equal(start.fade,0);
 assert.equal(mid.edge,110);assert.equal(mid.head-mid.width/2,mid.edge);
 assert.equal(mid.complete,false);
 assert.equal(end.edge,210);assert.equal(end.complete,true);
 assert.equal(sweepGeometry(pts,SWEEP_MS).fade,0);
 assert.equal(sweepGeometry([pts[0],pts[2],pts[3]],0),null);
});
