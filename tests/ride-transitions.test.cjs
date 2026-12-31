const {test}=require('node:test');
const assert=require('node:assert/strict');
const {flip}=require('../public/assets/js/ride-transitions.js');
const rect=(left,top,width,height)=>({left,top,width,height});
test('modal FLIP maps final geometry exactly to the current visible rectangle',()=>{
 const from=rect(40,150,320,500),to=rect(12,20,376,760);
 const f=flip(from,to);
 assert.equal(to.left+f.x,from.left);
 assert.equal(to.top+f.y,from.top);
 assert.equal(to.width*f.sx,from.width);
 assert(Math.abs(to.height*f.sy-from.height)<1e-9);
 assert.equal(flip(rect(0,0,0,10),to),null);
});
test('nested graph transform compensates for the modal morph on both axes',()=>{
 const oldCard=rect(300,120,500,600),newCard=rect(140,50,820,800);
 const oldGraph=rect(330,450,440,150),newGraph=rect(170,170,760,360);
 const p=flip(oldCard,newCard),f=flip(oldGraph,newGraph,oldCard,newCard);
 assert(Math.abs(oldCard.left+(newGraph.left-newCard.left+f.x)*p.sx-oldGraph.left)<1e-9);
 assert(Math.abs(oldCard.top+(newGraph.top-newCard.top+f.y)*p.sy-oldGraph.top)<1e-9);
 assert(Math.abs(newGraph.width*p.sx*f.sx-oldGraph.width)<1e-9);
 assert(Math.abs(newGraph.height*p.sy*f.sy-oldGraph.height)<1e-9);
});
