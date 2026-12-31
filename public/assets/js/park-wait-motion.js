/* One shared time-axis sweep for Today's Wait Pulse. The original data,
   gaps, point coordinates and historical/observed distinction never change. */
(() => {
  'use strict';
  const shared=typeof module!=='undefined'&&module.exports
    ? require('./ride-timeline.js') : window.PPUI?.rideTimeline?.motion;
  // PPUI is a top-level lexical binding in the dashboard.
  const motion=shared||(typeof PPUI!=='undefined'?PPUI.rideTimeline?.motion:null);
  if(!motion)return;
  const {pulseSegments,SWEEP_MS,SETTLE_MS}=motion;
  const TRAVEL_MS=SWEEP_MS-SETTLE_MS, BLOOM_MS=340;
  const clamp=(v,lo=0,hi=1)=>Math.max(lo,Math.min(hi,v));
  const smooth=v=>{const t=clamp(v);return t*t*(3-2*t);};
  function geometry(left,right,elapsed){
    const progress=smooth(elapsed/TRAVEL_MS);
    return {left,right,edge:left+(right-left)*progress,elapsed,complete:progress===1,
      width:clamp((right-left)*.23,24,100),
      fade:smooth(elapsed/300)*smooth((SWEEP_MS-elapsed)/SETTLE_MS)};
  }
  function birthTime(frame,x){
    const target=clamp((x-frame.left)/Math.max(1,frame.right-frame.left));
    let low=0,high=1;
    for(let i=0;i<18;i++){
      const mid=(low+high)/2;
      if(smooth(mid)<target)low=mid;else high=mid;
    }
    return (low+high)/2*TRAVEL_MS;
  }
  // A tiny, one-time bloom: the dot grows into its usual size and a single
  // soft ring dissipates. It never flashes, migrates, or obscures the wait.
  function markerStyle(frame,x){
    if(!frame)return {opacity:1,scale:1,halo:0,haloScale:1.6};
    const since=frame.elapsed-birthTime(frame,x);
    if(since<=0)return {opacity:0,scale:.65,halo:0,haloScale:1};
    const t=clamp(since/BLOOM_MS),e=smooth(t);
    return {opacity:smooth(t*1.65),scale:.65+.35*e+.055*Math.sin(Math.PI*t),
      halo:.26*Math.sin(Math.PI*t),haloScale:1.05+.65*e};
  }
  if(typeof module!=='undefined'&&module.exports){
    module.exports={geometry,markerStyle,birthTime,TRAVEL_MS,SWEEP_MS,BLOOM_MS};return;
  }
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  const allowed=()=>!reduced.matches&&window.ParkPulseMotion?.enabled!==false&&!document.hidden;
  let state={view:null,park:null,pending:false,started:null,chart:null,raf:0};
  function finish(s,redraw=true){
    cancelAnimationFrame(s.raf);s.raf=0;s.pending=false;s.started=null;
    const chart=s.chart;
    if(chart)chart.$ppParkSweep=null;
    if(redraw&&chart?.ctx)chart.draw();
  }
  function route(view,park){
    if(state.view===view&&state.park===park)return;
    finish(state);
    state={view,park,pending:view==='trends'&&!!park&&allowed(),started:null,chart:null,raf:0};
  }
  function current(key){return state.view==='trends'&&state.park===key;}
  function animate(s,chart){
    if(s.chart!==chart){cancelAnimationFrame(s.raf);s.raf=0;s.chart=chart;}
    if(s.raf)return;
    s.raf=requestAnimationFrame(now=>{
      s.raf=0;
      if(state!==s||!chart.ctx||s.chart!==chart)return;
      if(!allowed()||s.started===null||now-s.started>=SWEEP_MS){finish(s);return;}
      chart.draw(); // schedules only the next frame while the sweep is active
    });
  }
  function packet(ctx,points,frame,palette,spring){
    const segs=pulseSegments(points,frame.edge,frame.width);
    ctx.lineCap='round';ctx.lineJoin='round';ctx.setLineDash([]);
    ctx.strokeStyle=palette.glow;ctx.shadowColor=palette.shadow;ctx.shadowBlur=palette.blur;
    for(const p of segs){
      ctx.globalAlpha=p.alpha*frame.fade*.84;ctx.lineWidth=3.1+Math.max(0,spring)*.55;
      ctx.beginPath();ctx.moveTo(p.x1,p.y1);ctx.lineTo(p.x2,p.y2);ctx.stroke();
    }
    ctx.shadowBlur=0;ctx.strokeStyle=palette.core;
    for(const p of segs){
      ctx.globalAlpha=p.alpha*frame.fade;ctx.lineWidth=1.6;
      ctx.beginPath();ctx.moveTo(p.x1,p.y1);ctx.lineTo(p.x2,p.y2);ctx.stroke();
    }
  }
  function plugin(key){
    let frame=null,clipped=false,lastIndex=null;
    function unclip(chart){if(clipped){chart.ctx.restore();clipped=false;}}
    return {
      id:'ppParkWaitSweep',
      beforeDatasetsDraw(chart){
        frame=null;chart.$ppParkSweep=null;
        if(!current(key)||!chart.chartArea)return;
        const s=state;
        if(!allowed()){finish(s,false);return;}
        const metas=chart.getSortedVisibleDatasetMetas();
        if(s.pending&&metas.some(m=>m.data.some(p=>!p.skip&&Number.isFinite(p.x)&&Number.isFinite(p.y)))){
          s.pending=false;s.started=performance.now();
        }
        if(s.started===null)return;
        const elapsed=performance.now()-s.started;
        if(elapsed>=SWEEP_MS){finish(s,false);return;}
        const {ctx,chartArea:a}=chart;
        frame=geometry(a.left,a.right,elapsed);
        chart.$ppParkSweep=frame;
        animate(s,chart);
        lastIndex=metas[0]?.index;
        if(!frame.complete&&lastIndex!==undefined){
          // One shared clip covers the original gold gradient fill, both
          // polylines and their data-point symbols. It excludes the axes.
          ctx.save();ctx.beginPath();
          ctx.rect(a.left,a.top,Math.max(0,frame.edge-a.left),a.bottom-a.top);
          ctx.clip();clipped=true;
        }
      },
      afterDatasetDraw(chart,args){
        // Restore and paint the light after the two original datasets,
        // before the global closure plugin draws its interactive dots.
        if(args.index!==lastIndex)return;
        unclip(chart);
        if(!frame||!chart.chartArea)return;
        const {ctx,chartArea:a}=chart,light=document.documentElement.dataset.theme==='light';
        const spring=window.ParkPulseDockRipple?.displacement(frame.elapsed)||0;
        const gold=light?{glow:'#bd7806',shadow:'#dca12d',core:'#f6c35c',blur:5}:
          {glow:'#ffe5a0',shadow:'#ffd166',core:'#fff6d7',blur:8};
        const violet=light?{glow:'#8055d1',shadow:'#9a76eb',core:'#dbcaff',blur:5}:
          {glow:'#cbb4ff',shadow:'#a78bfa',core:'#f0e6ff',blur:8};
        ctx.save();ctx.beginPath();ctx.rect(a.left,a.top,a.right-a.left,a.bottom-a.top);ctx.clip();
        if(chart.isDatasetVisible(0))packet(ctx,chart.getDatasetMeta(0).data,frame,gold,spring);
        if(chart.isDatasetVisible(1))packet(ctx,chart.getDatasetMeta(1).data,frame,violet,spring);
        ctx.restore();
      },
      afterDatasetsDraw(chart){unclip(chart);},
      beforeEvent(chart,args){
        // A deliberate click/tap settles immediately so inspection, legend
        // toggles and closure-hit interactions are never held up by motion.
        if(current(key)&&state.started!==null&&['click','touchstart'].includes(args.event?.type))finish(state);
      },
      afterDestroy(chart){
        if(state.chart===chart){
          cancelAnimationFrame(state.raf);state.raf=0;state.chart=null;
        }
      },
    };
  }
  function attach(chart,key){
    // The router can reuse an existing Chart.js instance on return; start a
    // fresh reveal in that case, not on each periodic refresh or resize.
    if(chart?.ctx&&current(key)&&state.pending&&allowed())chart.draw();
  }
  function preferenceChanged(){if(!allowed())finish(state);}
  reduced.addEventListener('change',preferenceChanged);
  window.addEventListener('parkpulse:motionchange',preferenceChanged);
  document.addEventListener('visibilitychange',preferenceChanged);
  PPUI.parkWaitMotion={route,plugin,attach,markerStyle};
})();
