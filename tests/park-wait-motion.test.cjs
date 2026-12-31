const {test}=require('node:test');
const assert=require('node:assert/strict');
const {geometry,markerStyle,birthTime,TRAVEL_MS,SWEEP_MS,BLOOM_MS}=require('../public/assets/js/park-wait-motion.js');
const {pulseSegments}=require('../public/assets/js/ride-timeline.js');
test('one time-axis reveal supplies the same edge for observed and historical data',()=>{
 const today=[{x:10,y:25},{x:40,y:20},{x:110,y:40},{x:150,y:NaN,skip:true}];
 const typical=[{x:10,y:45},{x:110,y:50},{x:150,y:30},{x:210,y:35}];
 const early=geometry(10,210,TRAVEL_MS*.35);
 for(const data of [today,typical])assert.equal(pulseSegments(data,early.edge,early.width).at(-1).x2,early.edge);
 const late=geometry(10,210,TRAVEL_MS*.85);
 assert.equal(pulseSegments(today,late.edge,late.width).length,0);
 assert.equal(pulseSegments(typical,late.edge,late.width).at(-1).x2,late.edge);
 assert.equal(geometry(10,210,SWEEP_MS).edge,210);
 assert.equal(geometry(10,210,SWEEP_MS).fade,0);
});
test('closure dots bloom once at their hour and settle without drifting',()=>{
 const initial=geometry(0,300,0),x=160,t=birthTime(initial,x);
 assert.equal(markerStyle(geometry(0,300,t-1),x).opacity,0);
 const partial=markerStyle(geometry(0,300,t+BLOOM_MS/2),x);
 assert(partial.opacity>0&&partial.scale>.65&&partial.scale<1.1&&partial.halo>0);
 const settled=markerStyle(geometry(0,300,t+BLOOM_MS+1),x);
 assert(Math.abs(settled.scale-1)<1e-9&&Math.abs(settled.halo)<1e-9&&settled.opacity===1);
 assert(birthTime(initial,250)>t);
 assert.equal(markerStyle(null,x).opacity,1);
});
