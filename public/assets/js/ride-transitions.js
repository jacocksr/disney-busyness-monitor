/* Attraction details use one live layout. FLIP transforms animate geometry
   after the layout and Chart.js have settled, rather than resizing the chart
   every frame. Exit snapshots let logical close/focus/routing remain immediate. */
(() => {
  'use strict';
  const EASE='cubic-bezier(.2,.78,.22,1)';
  const COMPANIONS=['.ride-modal-header','.chart-title-row','.pc-chart-note'];
  const rect=el=>el.getBoundingClientRect();
  const usable=r=>r&&r.width>1&&r.height>1;
  const visible=(r,b)=>usable(r)&&r.right>b.left&&r.left<b.right&&r.bottom>b.top&&r.top<b.bottom;
  function flip(from,to,parentFrom,parentTo){
    if(!usable(from)||!usable(to))return null;
    let x=from.left-to.left,y=from.top-to.top,sx=from.width/to.width,sy=from.height/to.height;
    if(parentFrom&&parentTo){
      const px=parentFrom.width/parentTo.width,py=parentFrom.height/parentTo.height;
      x=(from.left-parentFrom.left)/px-(to.left-parentTo.left);
      y=(from.top-parentFrom.top)/py-(to.top-parentTo.top);
      sx/=px;sy/=py;
    }
    if(![x,y,sx,sy].every(Number.isFinite))return null;
    return {x,y,sx,sy};
  }
  if(typeof module!=='undefined'&&module.exports){module.exports={flip};return;}
  const transform=f=>'translate('+f.x+'px,'+f.y+'px) scale('+f.sx+','+f.sy+')';
  const size=(el,r)=>Object.assign(el.style,{position:'absolute',left:r.left+'px',top:r.top+'px',
    width:r.width+'px',height:r.height+'px',maxWidth:'none',maxHeight:'none',margin:'0',transform:'none',animation:'none',boxSizing:'border-box'});

  // Snapshot canvas pixels and runtime input values. Strip identifiers and
  // interaction from visual-only copies, including nested chart controls.
  function snapshot(source){
    const copy=source.cloneNode(true);
    const originals=[source,...source.querySelectorAll('*')],copies=[copy,...copy.querySelectorAll('*')];
    for(let i=0;i<copies.length;i++){
      const a=originals[i],b=copies[i];
      for(const attr of [...b.attributes])if(attr.name==='id'||attr.name==='name'||attr.name==='for'||attr.name.startsWith('on'))b.removeAttribute(attr.name);
      if(a instanceof HTMLCanvasElement){
        b.width=a.width;b.height=a.height;
        if(a.width&&a.height)try{b.getContext('2d')?.drawImage(a,0,0);}catch{}
      }
      if(a instanceof HTMLInputElement){b.value=a.value;b.checked=a.checked;}
    }
    copy.inert=true;copy.setAttribute('aria-hidden','true');
    return {copy,scroll(){for(let i=0;i<copies.length;i++)if(originals[i].scrollTop||originals[i].scrollLeft){
      copies[i].scrollTop=originals[i].scrollTop;copies[i].scrollLeft=originals[i].scrollLeft;
    }}};
  }
  function create(s,allowsMotion){
    const modal=s.overlay.querySelector('.ride-modal');
    const animations=new Set(),ghosts=new Set();
    let exitGhost=null;
    const allowed=()=>allowsMotion()&&typeof modal.animate==='function';
    function removeGhost(el){el?.remove();ghosts.delete(el);if(exitGhost===el)exitGhost=null;}
    function cancel(){
      for(const a of animations)a.cancel();
      animations.clear();
      for(const g of ghosts)g.remove();
      ghosts.clear();exitGhost=null;
    }
    function play(el,frames,duration,delay=0,retain=false){
      if(!el||!allowed())return null;
      const a=el.animate(frames,{duration,delay,easing:EASE,fill:'both'});
      animations.add(a);
      a.finished.then(()=>{animations.delete(a);if(!retain)a.cancel();},()=>animations.delete(a));
      return a;
    }
    function move(el,f,duration){
      if(!f)return;
      return play(el,[{transformOrigin:'0 0',transform:transform(f)},{transformOrigin:'0 0',transform:'none'}],duration);
    }
    function enter(){
      if(!allowed())return;
      cancel();
      play(s.overlay,[{opacity:0},{opacity:1}],300);
      play(modal,[{transform:'translateY(12px) scale(.975)'},{transform:'none'}],360);
    }
    function exit(){
      if(!allowed()||!s.overlay.classList.contains('active')){cancel();return;}
      const r=rect(modal);
      if(!usable(r)){cancel();return;}
      // Capture the current painted frame, even if opening or morphing.
      const opacity=Number(getComputedStyle(s.overlay).opacity);
      const css=getComputedStyle(s.overlay),snap=snapshot(s.overlay),copy=snap.copy,card=copy.querySelector('.ride-modal');
      copy.classList.remove('modal-overlay','active');
      copy.classList.add('pp-ride-exit-ghost');
      Object.assign(copy.style,{opacity:String(opacity),background:css.background,backdropFilter:css.backdropFilter});
      // Clone the original layout dimensions and carry its current scale,
      // rather than reflowing text into a smaller mid-transition rectangle.
      const w=modal.offsetWidth,h=modal.offsetHeight,sx=r.width/w,sy=r.height/h;
      size(card,{left:r.left,top:r.top,width:w,height:h});
      card.style.transformOrigin='0 0';
      card.style.transform='scale('+sx+','+sy+')';
      for(const selector of [...COMPANIONS,'.ride-modal-sparkline-wrap','.pp-ride-timeline','.ride-modal-stats','.pp-trend-insight','.pp-ride-chart-stage']){
        const original=modal.querySelector(selector),cloned=card.querySelector(selector);
        if(original&&cloned){
          const style=getComputedStyle(original);
          cloned.style.transform=style.transform;cloned.style.transformOrigin=style.transformOrigin;
          cloned.style.opacity=style.opacity;
        }
      }
      cancel();
      document.body.append(copy);snap.scroll();ghosts.add(copy);exitGhost=copy;
      const fade=play(copy,[{opacity},{opacity:0}],270,0,true);
      const shrink=play(card,[{transform:'scale('+sx+','+sy+')'},{transform:'translateY(9px) scale('+sx*.975+','+sy*.975+')'}],270,0,true);
      Promise.allSettled([fade?.finished,shrink?.finished]).then(()=>{removeGhost(copy);fade?.cancel();shrink?.cancel();});
    }
    function capture(expanded){
      if(!allowed()||!s.overlay.classList.contains('active'))return null;
      const card=rect(modal),wrap=rect(s.wrap);
      if(!usable(card))return null;
      const companions=COMPANIONS.map(selector=>{
        const el=modal.querySelector(selector);
        return {selector,from:el?rect(el):null};
      });
      const outgoing=expanded?[s.detail]:[...modal.querySelectorAll('.ride-modal-stats,.pp-trend-insight')];
      // Capture only the sections that are actually visible, in a clipped
      // inert layer. Their departure is a quick fade, not a layout jump.
      const layer=document.createElement('div');
      layer.className='pp-ride-part-ghost';layer.inert=true;layer.setAttribute('aria-hidden','true');
      const header=modal.querySelector('.ride-modal-header');
      const top=expanded?Math.max(card.top,rect(header).bottom):card.top;
      const box={top,left:card.left,width:card.width,height:Math.max(0,card.bottom-top),right:card.right,bottom:card.bottom};
      Object.assign(layer.style,{left:box.left+'px',top:box.top+'px',width:box.width+'px',height:box.height+'px'});
      for(const el of outgoing){
        const r=rect(el);
        if(!visible(r,box))continue;
        const {copy}=snapshot(el);
        copy.style.display=getComputedStyle(el).display;
        copy.style.opacity=getComputedStyle(el).opacity;
        size(copy,{left:r.left-box.left,top:r.top-box.top,width:r.width,height:r.height});
        layer.append(copy);
      }
      // Measuring before cancel is important: rapid reversal starts from
      // the visible position, not the previous animation's target.
      const opacity=Number(getComputedStyle(s.overlay).opacity);
      cancel();
      return {card,wrap,layer,opacity,companions};
    }
    function layout(previous,expanded){
      if(!previous||!allowed())return;
      const card=rect(modal),wrap=rect(s.wrap),duration=expanded?420:350;
      // The graph's label and closure controls travel with it; otherwise
      // those final-layout elements would cross through the moving graph.
      const companions=previous.companions.map(({selector,from})=>{
        const el=modal.querySelector(selector);
        return {el,from,to:el?rect(el):null};
      });
      if(previous.opacity<.99)play(s.overlay,[{opacity:previous.opacity},{opacity:1}],180);
      move(modal,flip(previous.card,card),duration);
      if(visible(previous.wrap,previous.card)&&usable(wrap)){
        // Compensate for the parent's scale/translation. The graph travels
        // from its own previous bounds to its new bounds within the card.
        move(s.wrap,flip(previous.wrap,wrap,previous.card,card),duration);
        for(const {el,from,to} of companions)if(el&&visible(from,previous.card)&&usable(to))
          move(el,flip(from,to,previous.card,card),duration);
      }
      if(previous.layer.childElementCount){
        const layer=previous.layer;
        document.body.append(layer);ghosts.add(layer);
        const a=play(layer,[{opacity:1},{opacity:0,transform:'translateY(-5px)'}],145,0,true);
        a?.finished.then(()=>{removeGhost(layer);a.cancel();},()=>removeGhost(layer));
      }
      const incoming=expanded?[s.detail]:[...modal.querySelectorAll('.ride-modal-stats,.pp-trend-insight')];
      for(const el of incoming)if(usable(rect(el))){
        // Reveal the summary from its top as the graph makes room below.
        // The lower rows cannot briefly overlap the traveling graph title.
        if(!expanded&&el.classList.contains('ride-modal-stats'))
          play(el,[{opacity:0,clipPath:'inset(0 0 100% 0)'},{opacity:1,clipPath:'inset(0 0 0 0)'}],270,40);
        else play(el,[{opacity:0,transform:'translateY(7px)'},{opacity:1,transform:'none'}],240,expanded?160:100);
      }
    }
    function dateChange(){
      if(allowed()&&s.overlay.classList.contains('active')){
        // Only explicit date changes, not the periodic live-data refresh.
        for(const a of s.stage.getAnimations())a.cancel();
        play(s.stage,[{opacity:.64},{opacity:1}],220);
      }
    }
    return {enter,exit,capture,layout,dateChange,cancel};
  }
  window.ParkPulseRideTransitions={create};
})();
