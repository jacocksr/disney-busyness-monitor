/* Detailed ride history uses the same Chart.js instance and recorded data as
   the compact ride card. The opening pulse reveals the line and area together
   without changing recorded values or bridging missing data. */
(() => {
  'use strict';
  const GAP_MS = 8 * 60000, SWEEP_MS = 3800, SETTLE_MS = 460, LOOP_MS = 7200;
  const ms = value => typeof value === 'number' ? value : Date.parse(value);
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const smooth = v => { const t = clamp(v,0,1); return t*t*(3-2*t); };
  const finite = Number.isFinite;

  function makeModel(info) {
    const {start,end} = info;
    const readings = info.data.filter(p=>finite(p.x)&&finite(p.y)&&p.x>=start&&p.x<end)
      .sort((a,b)=>a.x-b.x);
    const events = info.events.map(event=>({
      event, first:ms(event.first_closed_at), last:ms(event.last_closed_at),
      reopen:event.state==='completed'?ms(event.first_reopened_at):NaN,
    })).filter(e=>finite(e.first)&&finite(e.last)&&e.last>=e.first&&e.first<end&&e.last>=start)
      .sort((a,b)=>a.first-b.first);
    const raw = info.points.map(p=>({x:ms(p[0]),y:p[1]}))
      .filter(p=>finite(p.x)&&finite(p.y)&&p.x>=start&&p.x<end).sort((a,b)=>a.x-b.x);
    const gaps=[];
    for(let i=1;i<raw.length;i++){
      const a=raw[i-1].x,b=raw[i].x;
      if(b-a<=GAP_MS) continue;
      // Only separate uncovered portions of a long interval. A reopening
      // report is not evidence that the entire interval was closed.
      let pieces=[[a,b]];
      for(const e of events){
        pieces=pieces.flatMap(([l,r])=>{
          if(e.last<=l||e.first>=r) return [[l,r]];
          return [[l,Math.max(l,e.first)],[Math.min(r,e.last),r]];
        });
      }
      for(const [l,r] of pieces) if(r-l>GAP_MS) gaps.push({start:l,end:r});
    }
    const times=[...raw.map(p=>p.x), ...events.flatMap(e=>[clamp(e.first,start,end),clamp(e.last,start,end),...(finite(e.reopen)&&e.reopen>=start&&e.reopen<=end?[e.reopen]:[])])];
    return {readings,events,gaps,min:times.length?Math.min(...times):null,max:times.length?Math.max(...times):null};
  }

  function inspect(model,time) {
    const event=model.events.find(e=>time>=e.first&&time<=e.last);
    if(event) return {type:'closure',time,event};
    const gap=model.gaps.find(g=>time>g.start&&time<g.end);
    if(gap) return {type:'gap',time,gap};
    let nearest=null;
    for(const p of model.readings) if(!nearest||Math.abs(p.x-time)<Math.abs(nearest.x-time)) nearest=p;
    return nearest&&Math.abs(nearest.x-time)<=GAP_MS/2 ? {type:'wait',time:nearest.x,wait:nearest.y} : {type:'none',time};
  }

  // Continuous screen-space segments of the *actual* dataset. Nulls split
  // the packet as well as the data line; nothing bridges unknown wait gaps.
  // Its brightest tip sits at the reveal edge, and all of the luminous
  // stroke geometry trails it. No bright line runs ahead of the area fill.
  function pulseSegments(points, edge, width) {
    const out=[];
    for(let i=1;i<points.length;i++){
      const a=points[i-1],b=points[i];
      if(a.skip||b.skip||!finite(a.x)||!finite(a.y)||!finite(b.x)||!finite(b.y)||b.x<=a.x) continue;
      const left=Math.max(a.x,edge-width),right=Math.min(b.x,edge);
      if(right<=left) continue;
      const y=x=>a.y+(b.y-a.y)*(x-a.x)/(b.x-a.x);
      for(let x=left;x<right;){
        const to=Math.min(right,x+3), t=((x+to)/2-(edge-width))/width;
        out.push({x1:x,y1:y(x),x2:to,y2:y(to),alpha:Math.pow(Math.sin(Math.PI/2*clamp(t,0,1)),2.2)});
        x=to;
      }
    }
    return out;
  }

  // The glow peaks at the same horizontal position as the reveal. A short
  // final dwell lets the glow dissolve into the fully painted chart.
  function lineBounds(points){
    if(!points.some((p,i)=>i&&!p.skip&&!points[i-1].skip&&finite(p.x)&&finite(p.y)&&
      finite(points[i-1].x)&&finite(points[i-1].y)&&p.x>points[i-1].x))return null;
    const visible=points.filter(p=>!p.skip&&finite(p.x)&&finite(p.y));
    return {l:visible[0].x,r:visible.at(-1).x};
  }
  function sweepGeometry(points, elapsed) {
    const bounds=lineBounds(points);
    if(!bounds)return null;
    const {l,r}=bounds,w=clamp((r-l)*.23,24,100);
    const progress=smooth(elapsed/(SWEEP_MS-SETTLE_MS));
    const edge=l+(r-l)*progress;
    return {edge,width:w,complete:progress===1,
      fade:smooth(elapsed/300)*smooth((SWEEP_MS-elapsed)/SETTLE_MS)};
  }

  // Like the best-park rim, the expanded chart carries a feathered packet
  // at a constant cadence. Enter and leave beyond the actual line ends so
  // wrapping the virtual orbit cannot cause a flash or a backwards jump.
  function loopSegments(points,elapsed,height,orbit=LOOP_MS){
    const bounds=lineBounds(points);if(!bounds)return [];
    const {l,r}=bounds,span=Math.min(112,(r-l)*.35);
    const phase=((elapsed%orbit)+orbit)%orbit/orbit;
    const head=l+(r-l+span)*phase,settle=height<0?1+height/3.4:1;
    return pulseSegments(points,head,span).map(p=>{
      const t=clamp(((p.x1+p.x2)/2-(head-span))/span,0,1);
      const taper=Math.pow(Math.max(0,Math.sin(Math.PI*t)),.8);
      const crest=Math.exp(-.5*Math.pow((t-.47)/.085,2));
      return {...p,alpha:taper,thickness:1.2+taper*settle*(2.15+Math.max(0,height)*crest)};
    });
  }
  // A tiny version of the dock logo's fixed-rim, traveling spring packet.
  // The recorded point is never displaced: only its surrounding rim swells.
  const MARKER_RADIUS=6.2;
  function markerRibbon(x,y,elapsed,height,orbit=4800){
    const angle=((elapsed%orbit)+orbit)%orbit/orbit*Math.PI*2-Math.PI/2;
    const settle=height<0?1+height/3.4:1,inner=[],outer=[];
    for(let i=0;i<=32;i++){
      const t=i/32,theta=angle+(t-.5)*155*Math.PI/180;
      const taper=Math.pow(Math.max(0,Math.sin(Math.PI*t)),.8);
      const crest=Math.exp(-.5*Math.pow((t-.47)/.085,2));
      const point=r=>({x:x+Math.cos(theta)*r,y:y+Math.sin(theta)*r});
      inner.push(point(MARKER_RADIUS));
      outer.push(point(MARKER_RADIUS+taper*settle*(1.6+Math.max(0,height)*.55*crest)));
    }
    return {inner,outer,start:inner[0],end:inner.at(-1)};
  }
  const helpers={makeModel,inspect,pulseSegments,sweepGeometry,loopSegments,markerRibbon,MARKER_RADIUS,GAP_MS,SWEEP_MS,SETTLE_MS,LOOP_MS};
  if(typeof module!=='undefined'&&module.exports){module.exports=helpers;return;}
  const states=new Map();
  const motion=matchMedia('(prefers-reduced-motion: reduce)');
  const allowsMotion=()=>!motion.matches&&window.ParkPulseMotion?.enabled!==false&&!document.hidden;
  const create=(tag,cls,text)=>{
    const el=document.createElement(tag);if(cls)el.className=cls;if(text!=null)el.textContent=text;return el;
  };
  const duration=n=>{const m=Math.round(n);return m<1?'Less than 1 min':m<60?m+' min':Math.floor(m/60)+'h '+m%60+'m';};
  function timeLabel(s,time){
    if(!finite(time))return 'Not recorded';
    const opts={month:'short',day:'numeric',hour:'numeric',minute:'2-digit'};
    if(selectedTz!=='local')opts.timeZone=selectedTz;
    return new Date(time).toLocaleString([],opts);
  }
  function stop(s,finish=true){
    cancelAnimationFrame(s.frame);s.frame=0;s.started=null;
    if(finish)s.pending=false;
    if(s.chart?.ctx)s.chart.draw();
  }
  function stopLoop(s){
    cancelAnimationFrame(s.loopFrame);s.loopFrame=0;
    s.loopCanvas?.remove();s.loopCanvas=null;
  }
  function markerAt(s,chart){
    if(!s.model||!finite(s.selection)||!chart?.chartArea)return null;
    const p=inspect(s.model,s.selection);
    if(p.type!=='wait')return null;
    const x=chart.scales.x.getPixelForValue(p.time),y=chart.scales.y.getPixelForValue(p.wait);
    return finite(x)&&finite(y)?{x,y}:null;
  }
  function canLoop(s){
    return s.expanded&&s.overlay.classList.contains('active')&&allowsMotion()&&
      s.chart?.ctx&&s.chart.chartArea&&(lineBounds(s.chart.getDatasetMeta(0).data)||markerAt(s,s.chart));
  }
  function paintMarker(ctx,marker,elapsed,height,orbit,fade,light){
    if(!marker)return;
    const {x,y}=marker,ribbon=markerRibbon(x,y,elapsed,height,orbit);
    // Keep the whole small ring visible at the last/first reading; it is
    // constrained by the canvas, not cut in half at the plot boundary.
    ctx.save();ctx.globalAlpha=fade*.62;
    ctx.strokeStyle=light?'#006e73':'#53e3d1';ctx.lineWidth=.9;
    ctx.beginPath();ctx.arc(x,y,MARKER_RADIUS,0,Math.PI*2);ctx.stroke();
    const grad=ctx.createLinearGradient(ribbon.start.x,ribbon.start.y,ribbon.end.x,ribbon.end.y);
    const glow=light?'22,191,176':'118,246,222';
    grad.addColorStop(0,'rgba('+glow+',0)');
    grad.addColorStop(.18,'rgba('+glow+',.45)');
    grad.addColorStop(.48,'rgb('+glow+')');
    grad.addColorStop(.65,light?'#d5fff5':'#e4fff9');
    grad.addColorStop(.84,'rgba('+glow+',.8)');
    grad.addColorStop(1,'rgba('+glow+',0)');
    ctx.beginPath();ctx.moveTo(ribbon.outer[0].x,ribbon.outer[0].y);
    for(const p of ribbon.outer.slice(1))ctx.lineTo(p.x,p.y);
    for(let i=ribbon.inner.length-1;i>=0;i--)ctx.lineTo(ribbon.inner[i].x,ribbon.inner[i].y);
    ctx.closePath();ctx.globalAlpha=fade;ctx.fillStyle=grad;
    ctx.shadowColor=light?'#16bfb0':'#76f6de';ctx.shadowBlur=2;ctx.fill();
    ctx.restore();
  }
  function syncLoop(s){
    if(!canLoop(s)){stopLoop(s);return;}
    if(s.loopFrame)return;
    const spring=window.ParkPulseDockRipple;
    if(!spring)return;
    const orbit=window.ParkPulseParkRipple?.ORBIT||LOOP_MS;
    const canvas=create('canvas','pp-ride-loop-light');
    canvas.setAttribute('aria-hidden','true');
    const ctx=canvas.getContext('2d');if(!ctx)return;
    s.loopCanvas=canvas;
    s.stage.append(canvas);
    const revealedAt=performance.now();
    if(s.loopEpoch===null)s.loopEpoch=revealedAt;
    // Draw *only* the transparent light layer. The underlying chart (and its
    // selected reading, closure bands, and fill) is not cleared or redrawn.
    function frame(now){
      if(!canLoop(s)){stopLoop(s);return;}
      const chart=s.chart,a=chart.chartArea;
      if(canvas.width!==chart.canvas.width)canvas.width=chart.canvas.width;
      if(canvas.height!==chart.canvas.height)canvas.height=chart.canvas.height;
      const w=chart.width,h=chart.height;
      if(w>0&&h>0){
        ctx.setTransform(canvas.width/w,0,0,canvas.height/h,0,0);
        ctx.clearRect(0,0,w,h);
        ctx.save();ctx.beginPath();ctx.rect(a.left,a.top,a.right-a.left,a.bottom-a.top);ctx.clip();
        const elapsed=now-s.loopEpoch;
        const displacement=spring.visibleDisplacement(elapsed,now-revealedAt);
        const segs=loopSegments(chart.getDatasetMeta(0).data,elapsed,displacement,orbit);
        const light=document.documentElement.dataset.theme==='light';
        const fade=smooth((now-revealedAt)/spring.REVEAL);
        ctx.lineCap='round';ctx.lineJoin='round';
        ctx.strokeStyle=light?'#dc920e':'#ffd477';
        ctx.shadowColor=light?'#c98200':'#ffbd42';ctx.shadowBlur=light?4:6;
        for(const p of segs){
          ctx.globalAlpha=p.alpha*fade*.75;ctx.lineWidth=p.thickness;
          ctx.beginPath();ctx.moveTo(p.x1,p.y1);ctx.lineTo(p.x2,p.y2);ctx.stroke();
        }
        ctx.shadowBlur=0;ctx.strokeStyle=light?'#fff0be':'#fff5d0';
        for(const p of segs){
          ctx.globalAlpha=p.alpha*fade*.9;ctx.lineWidth=.85+p.thickness*.38;
          ctx.beginPath();ctx.moveTo(p.x1,p.y1);ctx.lineTo(p.x2,p.y2);ctx.stroke();
        }
        ctx.restore();
        // The marker follows the selected measured wait on the very same
        // overlay. Closure/gap selections have a crosshair, but no false dot.
        paintMarker(ctx,markerAt(s,chart),elapsed,displacement,spring.ORBIT_PERIOD,fade,light);
      }
      s.loopFrame=requestAnimationFrame(frame);
    }
    s.loopFrame=requestAnimationFrame(frame);
  }
  function mount(kind){
    const prefix=kind==='ride'?'rideModal':'hmModal', overlay=document.getElementById(prefix+'Overlay');
    const wrap=overlay.querySelector('.ride-modal-sparkline-wrap'), stage=wrap.querySelector('.pp-ride-chart-stage');
    const detail=document.getElementById(prefix+'Timeline'), button=wrap.querySelector('.pp-ride-chart-expand');
    const s={kind,overlay,wrap,stage,detail,button,range:detail.querySelector('input'),panel:detail.querySelector('.pp-ride-inspect'),
      reading:detail.querySelector('.pp-ride-reading'),expanded:false,pending:false,started:null,frame:0,chart:null,info:null,model:null,selection:null,identity:null,
      loopFrame:0,loopCanvas:null,loopEpoch:null,dateChanged:false};
    s.transition=window.ParkPulseRideTransitions?.create(s,allowsMotion);
    states.set(kind,s);
    button.addEventListener('click',()=>toggle(s,!s.expanded,true));
    // On the quick glance chart, tap anywhere to open the fuller view.
    stage.addEventListener('click',()=>{if(!s.expanded)toggle(s,true,true);});
    const point=e=>{
      if(!s.expanded||!s.chart?.chartArea||!s.model)return;
      const box=s.chart.canvas.getBoundingClientRect(),a=s.chart.chartArea;
      const x=clamp((e.clientX-box.left)*s.chart.width/Math.max(1,box.width),a.left,a.right);
      select(s,s.chart.scales.x.getValueForPixel(x));
    };
    let active=null;
    stage.addEventListener('pointerdown',e=>{
      if(!s.expanded||e.button!==0||e.target!==s.chart?.canvas)return;
      active=e.pointerId;point(e);
      try{stage.setPointerCapture(e.pointerId);}catch{}
    });
    stage.addEventListener('pointermove',e=>{if(e.pointerId===active)point(e);});
    for(const event of ['pointerup','pointercancel','lostpointercapture'])stage.addEventListener(event,()=>{active=null;});
    s.range.addEventListener('input',()=>{
      const {min,max}=s.model||{};if(finite(min)&&finite(max))select(s,min+(max-min)*Number(s.range.value)/1000);
    });
    return s;
  }
  const get=kind=>states.get(kind)||mount(kind);

  function select(s,time,redraw=true){
    if(!s.model||!finite(s.model.min)||!finite(s.model.max))return;
    s.selection=clamp(time,s.model.min,s.model.max);
    const result=inspect(s.model,s.selection);
    const at=s.info.formatTime(result.time);
    let value;
    if(result.type==='wait')value=result.wait+' min posted wait';
    else if(result.type==='closure')value=result.event.event.category==='unknown'?'Unclassified closure report':'Recorded closure';
    else if(result.type==='gap')value='No wait readings in this interval';
    else value='No nearby wait reading';
    s.reading.querySelector('strong').textContent=at;
    s.reading.querySelector('span').textContent=value;
    s.range.value=1000*(s.selection-s.model.min)/Math.max(1,s.model.max-s.model.min);
    s.range.setAttribute('aria-valuetext',at+' · '+value);
    if(redraw&&s.chart?.ctx){s.chart.draw();syncLoop(s);}
  }

  function paintDetails(s){
    if(!s.info||!s.expanded)return;
    const {info,model,detail}=s;
    const coverage=detail.querySelector('.pp-ride-timeline-coverage');
    const messages=[];
    if(info.partial)messages.push('Partial wait history for this date.');
    if(!info.closureLoaded)messages.push(info.closureFailed?'Closure reports could not be loaded.':'Closure reports are loading.');
    else if(finite(ms(info.trackingStartedAt))&&ms(info.trackingStartedAt)>info.start)
      messages.push('Closure tracking began '+timeLabel(s,ms(info.trackingStartedAt))+'; earlier interruptions may not be recorded.');
    if(info.closureDelayed)messages.push('Closure reports are delayed; latest status may differ.');
    messages.push('Times follow your selected time zone. Shading shows observed closed reports; gaps do not prove a closure.');
    coverage.textContent=messages.join(' ');
    const events=detail.querySelector('.pp-ride-timeline-events');
    events.replaceChildren();
    for(const e of model.events){
      const item=create('article','pp-ride-event');
      item.dataset.category=e.event.category;
      const header=create('div','pp-ride-event-heading');
      const label=e.event.category==='unknown'?'Unclassified interruption':'Temporary closure';
      header.append(create('strong',null,label),create('span','pp-ride-event-status',e.event.state==='completed'?'Reopened':e.event.state==='interrupted'?'Tracking interrupted':'Reopening not recorded'));
      const rows=create('dl','pp-ride-event-times');
      const add=(label,value)=>rows.append(create('dt',null,label),create('dd',null,value));
      add(e.event.start_uncertain?'First observed closed (start unknown)':'First observed closed',timeLabel(s,e.first));
      add('Last observed closed',timeLabel(s,e.last));
      if(finite(e.reopen))add('First observed reopened',timeLabel(s,e.reopen));
      else add('Reopening','Not recorded');
      const observed=duration((e.last-e.first)/60000);
      const estimate=finite(e.reopen)&&!e.event.start_uncertain?
        '≈ '+duration((e.reopen-e.first)/60000)+' between first closed and reopened reports.':
        'Closed reports span '+observed+'; full duration unknown.';
      item.append(header,rows,create('p','pp-ride-event-duration',estimate));events.append(item);
    }
    if(!model.events.length)events.append(create('p','pp-ride-empty',info.closureLoaded?'No interruptions recorded for this date.':'No closure data loaded for this date.'));
    const gaps=detail.querySelector('.pp-ride-timeline-gaps');gaps.replaceChildren();
    for(const g of model.gaps){
      const item=create('div','pp-ride-gap');
      item.append(create('span',null,info.formatTime(g.start)+' – '+info.formatTime(g.end)),
        create('strong',null,duration((g.end-g.start)/60000)+' between reports'));
      gaps.append(item);
    }
    if(!model.gaps.length)gaps.append(create('p','pp-ride-empty',model.readings.length<2?'Not enough readings to assess gaps.':'No unexplained gaps over 8 min between available readings.'));
    s.panel.hidden=!(s.chart&&finite(model.min)&&finite(model.max)&&model.max>model.min);
    if(!s.panel.hidden)select(s,finite(s.selection)?s.selection:(model.readings.at(-1)?.x??model.max),false);
  }

  function applyScale(s){
    if(!s.chart?.ctx||!s.info||!s.model)return;
    const x=s.chart.options.scales.x,points=s.info.data;
    const lo=points.length?Math.min(...points.map(p=>p.x)):undefined;
    const hi=points.length?Math.max(...points.map(p=>p.x)):undefined;
    x.min=s.expanded&&finite(s.model.min)?s.model.min:lo;
    x.max=s.expanded&&finite(s.model.max)&&s.model.max>s.model.min?s.model.max:hi>lo?hi:undefined;
    x.ticks.maxTicksLimit=s.expanded&&window.innerWidth>600?8:5;
    s.chart.options.plugins.tooltip.enabled=!s.expanded;
    s.chart.resize();
    s.chart.update('none');
  }
  function toggle(s,expanded,focus=false){
    if(s.expanded===expanded)return;
    const previous=focus?s.transition?.capture(s.expanded):null;
    // Entering detailed mode always settles the one-pass compact reveal.
    // The expanded line stays painted, even if opened mid-sweep.
    if(expanded){stop(s);s.loopEpoch=null;}
    else {stopLoop(s);s.loopEpoch=null;}
    s.expanded=expanded;
    s.overlay.classList.toggle('pp-ride-expanded',expanded);
    s.detail.hidden=!expanded;
    s.button.setAttribute('aria-expanded',String(expanded));
    s.button.querySelector('.pp-ride-chart-expand-label').textContent=expanded?'Collapse chart':'Expand chart';
    s.button.querySelector('[aria-hidden]').textContent=expanded?'⤡':'⤢';
    if(expanded){
      paintDetails(s);
      s.overlay.querySelector('.ride-modal').scrollTop=0;
    }
    applyScale(s);
    if(expanded)syncLoop(s);
    if(focus){
      s.button.focus({preventScroll:true});
      if(!expanded)s.button.scrollIntoView({block:'nearest',behavior:'instant'});
      s.transition?.layout(previous,expanded);
    }
  }

  function beginSweep(s,chart) {
    if(s.expanded||!s.pending||!chart?.ctx||!chart.chartArea)return;
    // Start in the very first drawable frame, including the Chart constructor.
    // Otherwise the fully drawn graph would flash before the reveal starts.
    s.pending=false;
    if(!allowsMotion()||!sweepGeometry(chart.getDatasetMeta(0).data,0))return;
    s.started=performance.now();
    const frame=now=>{
      if(!s.chart?.ctx||!s.overlay.classList.contains('active')||!allowsMotion()||now-s.started>=SWEEP_MS){stop(s);return;}
      s.chart.draw();s.frame=requestAnimationFrame(frame);
    };
    s.frame=requestAnimationFrame(frame);
  }
  function plugin(kind){
    // Each chart owns the clip state across its dataset pass. Axes, closure
    // shading and missing-reading hatching remain fully visible throughout.
    let sweep=null,clipped=false;
    return {
      id:'ppRideTimeline',
      beforeDatasetsDraw(chart){
        const s=get(kind);if(!chart.chartArea)return;
        const {ctx,chartArea:a,scales:{x}}=chart,light=document.documentElement.dataset.theme==='light';
        if(s.expanded&&s.model){
          ctx.save();ctx.beginPath();ctx.rect(a.left,a.top,a.right-a.left,a.bottom-a.top);ctx.clip();
          ctx.fillStyle=light?'rgba(80,115,145,.13)':'rgba(140,176,205,.12)';
          ctx.strokeStyle=light?'rgba(80,115,145,.30)':'rgba(140,176,205,.30)';ctx.lineWidth=1;
          for(const g of s.model.gaps){
            const l=x.getPixelForValue(g.start),r=x.getPixelForValue(g.end);
            if(r<=l)continue;
            ctx.fillRect(l,a.top,r-l,a.bottom-a.top);
            ctx.save();ctx.beginPath();ctx.rect(l,a.top,r-l,a.bottom-a.top);ctx.clip();
            for(let k=l-(a.bottom-a.top);k<r;k+=8){ctx.beginPath();ctx.moveTo(k,a.bottom);ctx.lineTo(k+a.bottom-a.top,a.top);ctx.stroke();}
            ctx.restore();
          }
          ctx.restore();
        }
        beginSweep(s,chart);
        const elapsed=s.started===null?null:performance.now()-s.started;
        sweep=elapsed!==null&&allowsMotion()?sweepGeometry(chart.getDatasetMeta(0).data,elapsed):null;
        clipped=!!sweep&&!sweep.complete;
        if(clipped){
          // Chart.js's filler and line draw inside this same clip. Keeping
          // their original geometry preserves exact waits and null gaps.
          ctx.save();ctx.beginPath();
          ctx.rect(a.left,a.top,clamp(sweep.edge-a.left,0,a.right-a.left),a.bottom-a.top);
          ctx.clip();
        }
      },
      afterDatasetsDraw(chart){
        const s=get(kind),a=chart.chartArea;if(!a)return;
        const {ctx}=chart,light=document.documentElement.dataset.theme==='light';
        if(clipped){ctx.restore();clipped=false;}
        ctx.save();ctx.beginPath();ctx.rect(a.left,a.top,a.right-a.left,a.bottom-a.top);ctx.clip();
        if(sweep){
          const {edge,width,fade}=sweep;
          const elapsed=performance.now()-s.started;
          const spring=window.ParkPulseDockRipple?.displacement(elapsed)||0;
          const segs=pulseSegments(chart.getDatasetMeta(0).data,edge,width);
          ctx.lineCap='round';ctx.lineJoin='round';ctx.strokeStyle=light?'#bd7806':'#ffe5a0';
          ctx.shadowColor=light?'#dca12d':'#ffd166';ctx.shadowBlur=light?5:8;
          for(const p of segs){ctx.globalAlpha=p.alpha*fade*.84;ctx.lineWidth=3.1+Math.max(0,spring)*.55;
            ctx.beginPath();ctx.moveTo(p.x1,p.y1);ctx.lineTo(p.x2,p.y2);ctx.stroke();}
          ctx.shadowBlur=0;ctx.strokeStyle=light?'#f6c35c':'#fff6d7';
          for(const p of segs){ctx.globalAlpha=p.alpha*fade;ctx.lineWidth=1.6;
            ctx.beginPath();ctx.moveTo(p.x1,p.y1);ctx.lineTo(p.x2,p.y2);ctx.stroke();}
        }
        if(s.expanded&&finite(s.selection)&&s.model){
          const p=inspect(s.model,s.selection),x=chart.scales.x.getPixelForValue(p.time);
          ctx.globalAlpha=1;ctx.strokeStyle=light?'#006e73':'#53e3d1';ctx.lineWidth=1.5;
          ctx.setLineDash([4,4]);ctx.beginPath();ctx.moveTo(x,a.top);ctx.lineTo(x,a.bottom);ctx.stroke();ctx.setLineDash([]);
        }
        ctx.restore();
        // The static center remains visible even with reduced motion, at
        // each endpoint as well as in the middle of the plot.
        const marker=s.expanded?markerAt(s,chart):null;
        if(marker){ctx.save();ctx.fillStyle=light?'#006e73':'#53e3d1';ctx.beginPath();
          ctx.arc(marker.x,marker.y,4,0,Math.PI*2);ctx.fill();ctx.restore();}

      },
    };
  }

  PPUI.rideTimeline={
    open(kind){const s=get(kind);for(const state of states.values())state.transition?.cancel();
      stopLoop(s);stop(s);s.chart=null;s.info=null;s.model=null;s.selection=null;s.identity=null;s.dateChanged=false;toggle(s,false);s.pending=allowsMotion();s.overlay.querySelector('.ride-modal').scrollTop=0;},
    enter(kind){get(kind).transition?.enter();},
    close(kind,animate=true){const s=states.get(kind);if(!s||!s.overlay.classList.contains('active'))return;
      if(animate)s.transition?.exit();else s.transition?.cancel();
      stopLoop(s);stop(s);s.chart=null;s.info=null;s.model=null;s.selection=null;s.identity=null;s.dateChanged=false;toggle(s,false);},
    prepare(kind,info){
      const s=get(kind),identity=[info.context.key,info.context.id,info.context.day].join(':');
      if(s.identity&&s.identity!==identity){stop(s);s.selection=null;s.dateChanged=true;}
      stopLoop(s);
      s.identity=identity;s.info=info;s.model=makeModel(info);s.chart=null;
    },
    attach(kind,chart){const s=get(kind);s.chart=chart;if(s.expanded){paintDetails(s);applyScale(s);syncLoop(s);}else if(chart)beginSweep(s,chart);
      if(s.dateChanged){s.dateChanged=false;s.transition?.dateChange();}},
    isExpanded(kind){return !!states.get(kind)?.expanded;},
    collapseActive(){
      for(const s of states.values())if(s.expanded&&s.overlay.classList.contains('active')){toggle(s,false,true);return true;}
      return false;
    },
    plugin,
    motion:{pulseSegments,SWEEP_MS,SETTLE_MS},
  };
  const cancel=()=>{for(const s of states.values()){
    if(!allowsMotion()){stop(s);stopLoop(s);s.transition?.cancel();}else syncLoop(s);
  }};
  motion.addEventListener('change',cancel);window.addEventListener('parkpulse:motionchange',cancel);document.addEventListener('visibilitychange',cancel);
})();
