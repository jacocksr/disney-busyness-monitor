/* One live pane per view; adjacent cards are lightweight, read-only previews
   built from the same cached park reports, without additional API requests. A temporary inert visual snapshot
   lets the outgoing and incoming panes slide together on release. */
(() => {
  'use strict';

  const EASING = 'cubic-bezier(.18,.78,.24,1)';
  const INTENT = 10;
  const STEP_GAP = 4;
  const EDITABLE = 'input:not([type=button]):not([type=checkbox]):not([type=radio]), textarea, [contenteditable]:not([contenteditable=false])';

  function direction(dx) { return dx < 0 ? 1 : -1; }

  function decision(dx, width, velocity = 0) {
    const threshold = Math.min(92, Math.max(48, width * .20));
    return Math.abs(dx) >= threshold ||
      (Math.abs(dx) >= 28 && Math.abs(velocity) >= .45 && Math.sign(dx) === Math.sign(velocity))
      ? direction(dx) : 0;
  }

  function accepts(target, deck) {
    if (!(target instanceof Element) || !deck.contains(target)) return false;
    // A focused text field is for editing. Everywhere else, a tap is still
    // a tap, but a deliberate horizontal gesture belongs to the carousel.
    const editor = target.closest(EDITABLE);
    return !editor || (editor.type !== 'range' && !editor.contains(document.activeElement));
  }

  function horizontalScrollers(target, deck) {
    const result = [];
    for (let el = target; el && el !== deck; el = el.parentElement) {
      if (el.scrollWidth - el.clientWidth > 6 && /auto|scroll/.test(getComputedStyle(el).overflowX)) result.push(el);
    }
    return result;
  }

  function canScrollHorizontally(scroller, dx) {
    const max = scroller.scrollWidth - scroller.clientWidth;
    const left = scroller.scrollLeft;
    return dx < 0 ? left < max - 2 : left > 2;
  }

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const curveCache = new Map();
  const curvePending = new Map();
  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  };

  function previewChart(series) {
    const chart = el('span', 'pp-peek-chart');
    const legend = el('span', 'pp-peek-chart-legend');
    legend.append(el('span', 'pp-peek-observed', 'Today · observed'), el('span', 'pp-peek-typical', 'Same weekday · historical average'));
    chart.append(legend);
    if (!series || ![...series.today, ...series.typical].some(Number.isFinite)) {
      chart.append(el('span','pp-peek-empty',series === undefined ? 'Preparing wait history…' : 'No qualifying wait history yet.'));
      return chart;
    }
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 340 166');
    svg.setAttribute('aria-hidden', 'true');
    const add = (tag, attrs, text) => {
      const n = document.createElementNS(SVG_NS, tag);
      Object.entries(attrs).forEach(([k,v]) => n.setAttribute(k,String(v)));
      if (text != null) n.textContent=text;
      svg.append(n);
    };
    const {hours, today, typical} = series;
    const max = Math.max(10, ...today.filter(Number.isFinite), ...typical.filter(Number.isFinite));
    const stride = Math.max(5, Math.ceil(max / 4 / 5) * 5);
    const limit = stride * 4;
    const x = i => 28 + 300 * i / Math.max(1, hours.length - 1);
    const y = v => 142 - 124 * v / limit;
    for (let i=0;i<=4;i++) {
      const v = stride*i;
      add('line',{x1:28,x2:328,y1:y(v),y2:y(v),class:'pp-peek-chart-grid'});
      add('text',{x:23,y:y(v)+3,'text-anchor':'end',class:'pp-peek-axis'},v+'m');
    }
    const labelEvery=Math.max(1,Math.ceil(hours.length/8));
    hours.forEach((h,i) => {
      if (i%labelEvery===0 || i===hours.length-1) add('text',{x:x(i),y:158,'text-anchor':'middle',class:'pp-peek-axis'},(h%12||12)+(h>=12?'p':'a'));
    });
    for (const [values, cls] of [[typical,'typical'],[today,'observed']]) {
      let path='', prior=false;
      values.forEach((v,i)=>{
        if (!Number.isFinite(v)) { prior=false; return; }
        path+=(prior?' L':' M')+x(i)+' '+y(v);
        prior=true;
      });
      if(path) add('path',{d:path,class:'pp-peek-curve '+cls,fill:'none'});
      values.forEach((v,i)=>{ if (Number.isFinite(v)) add('circle',{cx:x(i),cy:y(v),r:2.3,class:'pp-peek-point '+cls}); });
    }
    chart.append(svg, el('small','pp-peek-chart-caption','Eastern park time · hourly buckets'));
    return chart;
  }

  function getPreviewCurve(key, park) {
    const now = new Date(), clock = curveET(now);
    const inputs = [park, history24h, historicalSummary, clock.day, clock.hour];
    const cached = curveCache.get(key);
    if (cached && inputs.every((v,i)=>v===cached.inputs[i])) return cached.series;
    if (!history24h && !historicalSummary) return null;
    const pending = curvePending.get(key);
    if (!pending || !inputs.every((v,i)=>v===pending[i])) {
      curvePending.set(key,inputs);
      const compute = () => {
        if (curvePending.get(key)!==inputs) return;
        curvePending.delete(key);
        if (park !== parkData?.parks?.[key] ||
            history24h !== inputs[1] || historicalSummary !== inputs[2]) return;
        const series=buildParkWaitCurve(park, now, key);
        curveCache.set(key,{inputs,series});
        window.dispatchEvent(new Event('parkpulse:carousel-preview'));
      };
      // The two preview curves use exactly the live chart's math but are
      // prepared off the gesture's critical path. No additional fetches.
      if (window.requestIdleCallback) requestIdleCallback(compute,{timeout:800});
      else setTimeout(compute,40);
    }
    return undefined;
  }

  function previewQueueContext(phase, stale) {
    if (!phase) return { empty: 'Wait report unavailable.' };
    if (phase.phase === 'closed-for-day') return { empty: 'Closed for the day.' };
    if (phase.phase === 'pre-open') return {
      empty: phase.openNow ? 'Awaiting today’s first wait report.' : 'Live waits return when the park opens.',
    };
    const label = stale ? 'Last reported standby waits' : 'Posted standby waits';
    const notice = phase.clearingQueues ? 'Park closed · final queues clearing' :
      phase.specialEvent ? phase.specialEvent.name + ' · special event in progress' :
      phase.phase === 'early-entry' ? 'Early Entry only (resort guests)' : null;
    return { label, notice };
  }

  function previewRows(park, key, count = 12, context) {
    const body = el('span','pp-peek-queue');
    if (context.empty) {
      body.append(el('span','pp-peek-empty',context.empty));
      return body;
    }
    if (context.notice) body.append(el('span','pp-peek-queue-notice',context.notice));
    body.append(el('span','pp-peek-queue-label',context.label));
    const rows = getStandardRides(park).filter(r=>r.is_open && Number.isFinite(r.wait_time) && r.wait_time >= 0)
      .sort((a,b)=>b.wait_time-a.wait_time || a.name.localeCompare(b.name)).slice(0,count);
    if (!rows.length) body.append(el('span','pp-peek-empty','No posted standby waits.'));
    for (const ride of rows) {
      const row=el('span','pp-peek-queue-row');
      const name=el('span','pp-peek-ride-name',ride.name);
      if (ride.land) name.append(el('small',null,ride.land));
      const wait=el('span','wait-pill',ride.wait_time+' min');
      const style=getWaitPillStyle(ride.wait_time);
      wait.style.background=style.bg; wait.style.color=style.color;
      row.append(name,wait); body.append(row);
    }
    return body;
  }

  function previewCalendar(record) {
    const grid=el('span','pp-peek-calendar');
    if (!record?.month) {
      grid.append(el('span','pp-peek-empty','Recorded history loads when this view opens.'));
      return grid;
    }
    const [year,month]=record.month.split('-').map(Number);
    const date=new Date(Date.UTC(year,month-1,1));
    if (!Number.isFinite(date.getTime())) return grid;
    grid.append(el('strong','pp-peek-month',date.toLocaleDateString('en-US',{month:'long',year:'numeric',timeZone:'UTC'})));
    const days=el('span','pp-peek-calendar-grid');
    for (const d of ['S','M','T','W','T','F','S']) days.append(el('small','pp-peek-weekday',d));
    for(let i=0;i<date.getUTCDay();i++) days.append(el('span','pp-peek-day-blank'));
    const end=new Date(Date.UTC(year,month,0)).getUTCDate();
    for(let d=1;d<=end;d++){
      const day=el('span','pp-peek-day');
      const avg=record.days?.[record.month+'-'+String(d).padStart(2,'0')]?.avg_wait;
      day.append(el('small',null,d));
      if(Number.isFinite(avg)) {
        day.append(el('strong',null,Math.round(avg)+'m'));
        day.dataset.recorded='true';
      }
      days.append(day);
    }
    grid.append(days,el('small','pp-peek-chart-caption','Recorded daily average waits'));
    return grid;
  }

  function previewContent(key, role, parks, icons, dir, record, curve, context) {
    const park = parkData?.unavailable ? null : parkData?.parks?.[key];
    const card = el('span','pp-park-peek-card');
    card.dataset.role = role;
    card.setAttribute('aria-hidden','true');
    const heading = el('span','pp-park-peek-heading');
    const icon = el('img','pp-park-peek-icon');
    icon.src='images/'+icons[key]; icon.alt=''; icon.width=36; icon.height=36;
    const name=park?.name || parks[key];
    const title = role==='chart' ? 'Today’s Wait Pulse' :
      role==='heatmap' ? 'Ride Waits Today' :
      role==='calendar' ? 'Explore Recorded History' :
      role==='weekly' ? 'Weekly Patterns' : name+' Standby Queue';
    heading.append(icon, el('span','pp-park-peek-title',title));
    card.append(heading);
    if (role!=='queue') card.append(el('span','pp-park-peek-identity',name));
    if (role==='chart') {
      card.append(previewChart(curve));
    } else if (role==='calendar') {
      card.append(previewCalendar(record));
    } else if (role==='weekly') {
      card.append(el('span','pp-peek-history-note','Explore recorded wait patterns by day of the week.'));
    } else {
      card.append(previewRows(park,key,role==='queue'?18:9,context));
    }
    const chevron=el('span','pp-park-peek-chevron');
    chevron.setAttribute('aria-hidden','true');
    chevron.innerHTML='<svg viewBox="0 0 12 18" focusable="false"><path d="'+
      (dir===-1?'M8 4 3 9l5 5':'m4 4 5 5-5 5')+
      '" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    card.prepend(chevron);
    return card;
  }

  function mount({ pane, track, parks, icons, onSelect, motionOn }) {
    const keys = Object.keys(parks);
    const deck = document.createElement('div');
    deck.className = 'pp-park-carousel';
    const strip = document.createElement('div');
    strip.className = 'pp-park-carousel-strip';
    track.before(deck);
    deck.append(strip);
    strip.append(track);
    track.classList.add('pp-park-carousel-track');

    const previews = new Map();
    let selected = null;
    let mode = null;
    let previewFrame = 0;
    let enabled = false;
    let gesture = null;
    let offset = 0;
    let animation = null;
    let committing = false;
    let suppressClickUntil = 0;

    function neighbor(dir) {
      const index = keys.indexOf(selected);
      return index < 0 ? null : keys[index + dir] || null;
    }

    function createPreview(dir) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'pp-park-peek ' + (dir === -1 ? 'pp-park-peek-prev' : 'pp-park-peek-next');
      button.hidden = true;
      // Mouse/tap navigation must not focus-scroll a full-height side card.
      // Keyboard users can still Tab to it and activate it normally.
      button.addEventListener('mousedown', event => event.preventDefault());
      button.addEventListener('click', event => {
        if (performance.now() < suppressClickUntil &&
            (event.pointerType === 'touch' || event.sourceCapabilities?.firesTouchEvents)) return;
        switchPark(dir);
      });
      strip.append(button);
      previews.set(dir, { button, cards: [], inputs: null });
    }
    createPreview(-1);
    createPreview(1);

    function panelRole(panel) {
      if (panel === track && panel.classList.contains('panel')) return 'queue';
      if (panel.id === 'ppWeeklyCard') return 'weekly';
      if (panel.classList.contains('heatmap-panel')) return mode === 'history' ? 'calendar' : 'heatmap';
      return 'chart';
    }

    function layoutPreviews() {
      previewFrame=0;
      if (!enabled || !strip.offsetWidth) return;
      const bounds=strip.getBoundingClientRect();
      const panels=(track.classList.contains('panel')?[track]:[...track.children].filter(p=>p.classList.contains('panel')))
        .filter(p=>!p.hidden && p.getBoundingClientRect().height>0);
      const geometry=panels.map(p=>{
        const r=p.getBoundingClientRect();
        return {role:panelRole(p),top:r.top-bounds.top,height:r.height};
      });
      const roles=geometry.map(g=>g.role).join('|');
      for(const [dir,p] of previews){
        const key=neighbor(dir);
        if (!key || p.button.hidden) continue;
        const record=mode==='history'?PPUI.history?.previewMonth?.(key):null;
        const park=parkData?.unavailable?null:parkData?.parks?.[key];
        const curve=mode==='trends'&&park?getPreviewCurve(key,park):null;
        const clock=curveET(new Date());
        const stamp=Date.parse(parkData?.updated_at);
        const stale=!Number.isFinite(stamp) || Date.now()-stamp>20*60000;
        const context=previewQueueContext(park?getParkPhase(key,park,clock):null,stale);
        const inputs=[key,mode,roles,parkData,mode==='trends'?history24h:null,
          mode==='trends'?historicalSummary:null,record?.month,record?.days,curve,clock.day,clock.hour,context.label,context.notice,context.empty];
        if(!p.inputs || !inputs.every((v,i)=>v===p.inputs[i])){
          p.cards=geometry.map(g=>previewContent(key,g.role,parks,icons,dir,record,curve,context));
          p.button.replaceChildren(...p.cards);
          p.inputs=inputs;
        }
        geometry.forEach((g,i)=>{
          p.cards[i].style.top=g.top+'px';
          p.cards[i].style.height=g.height+'px';
        });
      }
    }

    function schedulePreviews() {
      if (!previewFrame && enabled) previewFrame=requestAnimationFrame(layoutPreviews);
    }

    const resizeObserver=new ResizeObserver(schedulePreviews);
    resizeObserver.observe(track);
    window.addEventListener('parkpulse:carousel-preview',schedulePreviews);
    new MutationObserver(schedulePreviews).observe(track,{childList:true,subtree:true});

    function setOffset(value) {
      offset = value;
      strip.style.transform = value ? 'translate3d(' + value + 'px,0,0)' : '';
    }

    function settle() {
      const mine = animation;
      animation = null;
      if (mine) {
        mine.anims.forEach(a => a.cancel());
        mine.ghost?.remove();
      }
      for (const p of previews.values()) p.button.style.visibility='';
      setOffset(0);
      deck.classList.remove('pp-park-swiping');
    }

    function animate(items, ghost = null, duration = 270) {
      if (!motionOn() || !strip.animate) {
        ghost?.remove();
        settle();
        return;
      }
      deck.classList.add('pp-park-swiping');
      const mine = {
        ghost,
        anims: items.map(({ el, from, to }) => el.animate(
          [{ transform: 'translate3d(' + from + 'px,0,0)' },
           { transform: 'translate3d(' + to + 'px,0,0)' }],
          { duration, easing: EASING, fill: 'both' }
        )),
      };
      animation = mine;
      const finish = () => { if (animation === mine) settle(); };
      Promise.all(mine.anims.map(a => a.finished)).then(finish, finish);
    }

    function retract() {
      if (!offset) { settle(); return; }
      const from = offset;
      animate([{ el: strip, from, to: 0 }], null, 220);
    }

    // IDs and controls belong exclusively to the real pane. Preserve visual
    // rules on ID-styled elements and copy canvas pixels before re-rendering.
    function outgoingSnapshot() {
      const clone = track.cloneNode(true);
      const originals = [track, ...track.querySelectorAll('[id], canvas')];
      const copies = [clone, ...clone.querySelectorAll('[id], canvas')];
      for (let i = 0; i < originals.length; i++) {
        const src = originals[i], dst = copies[i];
        if (src.id) {
          const style = getComputedStyle(src);
          for (const prop of ['display','position','width','height','max-width','min-width','padding','margin','gap','border-radius','background','border','color','font-size','font-weight','opacity','overflow','grid-template-columns','align-items','justify-content']) {
            dst.style.setProperty(prop, style.getPropertyValue(prop));
          }
        }
        dst.removeAttribute('id');
        if (src instanceof HTMLCanvasElement && dst instanceof HTMLCanvasElement) {
          dst.width = src.width;
          dst.height = src.height;
          try { dst.getContext('2d').drawImage(src, 0, 0); } catch {}
        }
      }
      clone.querySelectorAll('[name]').forEach(el => el.removeAttribute('name'));
      const ghost = document.createElement('div');
      ghost.className = 'pp-park-carousel-ghost';
      ghost.inert = true;
      ghost.setAttribute('aria-hidden', 'true');
      ghost.style.left = strip.offsetLeft + 'px';
      ghost.style.width = strip.offsetWidth + 'px';
      ghost.append(clone);
      return ghost;
    }

    function switchPark(dir) {
      if (!enabled) return;
      const key = neighbor(dir);
      if (!key) { retract(); return; }
      if (animation) settle();
      const from = offset;
      const step = strip.offsetWidth + STEP_GAP;
      const shouldAnimate = step > 0 && motionOn() && !!strip.animate;
      const ghost = shouldAnimate ? outgoingSnapshot() : null;
      const scroll = window.scrollY;
      const root = document.documentElement;
      root.classList.add('pp-park-carousel-routing');
      committing = true;
      try {
        // The same router/header selection path renders only the new park;
        // the snapshot is never inserted until IDs have been stripped.
        onSelect(key);
      } finally {
        committing = false;
      }
      window.scrollTo({ top: scroll, behavior: 'auto' });
      // The new park can change the document height. Settle the scroll
      // offset on the first paint before releasing native scroll anchoring.
      requestAnimationFrame(() => {
        if (enabled && selected === key) window.scrollTo({ top: scroll, behavior: 'auto' });
        requestAnimationFrame(() => root.classList.remove('pp-park-carousel-routing'));
      });
      if (!shouldAnimate || !enabled || selected !== key) { settle(); return; }
      if (previewFrame) cancelAnimationFrame(previewFrame);
      layoutPreviews();
      deck.append(ghost);
      // The outgoing visual and its corresponding side preview share the
      // same coordinates; never paint them on top of one another.
      previews.get(-dir).button.style.visibility='hidden';
      setOffset(from + dir * step);
      const duration = Math.round(220 + 90 * Math.min(1, Math.abs(from + dir * step) / step));
      animate([
        { el: ghost, from, to: -dir * step },
        { el: strip, from: from + dir * step, to: 0 },
      ], ghost, duration);
    }

    function sync(park, active, view) {
      const nextEnabled = !!active && keys.includes(park);
      if (!committing && (selected !== park || enabled !== nextEnabled)) {
        gesture = null;
        settle();
      }
      selected = park;
      enabled = nextEnabled;
      mode = view;
      deck.classList.toggle('pp-park-carousel-active', enabled);
      pane.classList.toggle('pp-park-carousel-enabled', enabled);
      for (const [dir, preview] of previews) {
        const key = enabled ? neighbor(dir) : null;
        preview.button.hidden = !key;
        if (key && preview.button.dataset.park !== key) {
          preview.button.dataset.park = key;
          preview.button.setAttribute('aria-label', 'View ' + parks[key]);
          preview.button.title = 'View ' + parks[key];
          preview.inputs = null;
        }
      }
      schedulePreviews();
    }

    // Captured only after a real swipe so row links, tooltips, favorites and
    // other normal touch/click actions still work when tapped.
    deck.addEventListener('click', event => {
      if (performance.now() < suppressClickUntil &&
          (event.pointerType === 'touch' || event.sourceCapabilities?.firesTouchEvents)) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    }, true);

    deck.addEventListener('touchstart', event => {
      suppressClickUntil = 0;
      if (!enabled || event.touches.length !== 1 || !accepts(event.target, deck)) {
        if (gesture) { gesture = null; retract(); }
        return;
      }
      if (animation) settle();
      const t = event.touches[0];
      gesture = { id: t.identifier, x: t.clientX, y: t.clientY, lastX: t.clientX, lastAt: performance.now(), velocity: 0, locked: false, dx: 0, scrollers: horizontalScrollers(event.target, deck) };
    }, { passive: true });

    deck.addEventListener('touchmove', event => {
      if (!gesture) return;
      if (event.touches.length !== 1) { gesture = null; retract(); return; }
      const t = Array.from(event.touches).find(touch => touch.identifier === gesture.id);
      if (!t) return;
      const dx = t.clientX - gesture.x, dy = t.clientY - gesture.y;
      if (!gesture.locked) {
        if (Math.abs(dy) > INTENT && Math.abs(dy) >= Math.abs(dx) / 1.35) { gesture = null; return; }
        if (Math.abs(dx) < INTENT || Math.abs(dx) < Math.abs(dy) * 1.35) return;
        // A genuinely wide table keeps its native column-scrolling gesture.
        // At either horizontal edge, the same gesture switches parks.
        if (gesture.scrollers.some(scroller => canScrollHorizontally(scroller, dx))) {
          gesture = null;
          return;
        }
        gesture.locked = true;
        deck.classList.add('pp-park-swiping');
      }
      if (event.cancelable) event.preventDefault();
      event.stopPropagation();
      const now = performance.now();
      if (now > gesture.lastAt) gesture.velocity = (t.clientX - gesture.lastX) / (now - gesture.lastAt);
      gesture.lastAt = now;
      gesture.lastX = t.clientX;
      gesture.dx = dx;
      const step = strip.offsetWidth + STEP_GAP;
      const travel = neighbor(direction(dx)) ? Math.min(step, Math.abs(dx)) : Math.min(30, Math.abs(dx) * .18);
      if (motionOn()) setOffset(Math.sign(dx) * travel);
    }, { passive: false, capture: true });

    deck.addEventListener('touchend', event => {
      if (!gesture) return;
      const mine = gesture;
      gesture = null;
      if (!mine.locked) return;
      if (event.cancelable) event.preventDefault();
      event.stopPropagation();
      suppressClickUntil = performance.now() + 350;
      const dir = decision(mine.dx, strip.offsetWidth, performance.now() - mine.lastAt < 100 ? mine.velocity : 0);
      if (dir && neighbor(dir)) switchPark(dir);
      else retract();
    }, { passive: false, capture: true });

    deck.addEventListener('touchcancel', () => { if (gesture) { gesture = null; retract(); } }, { passive: true });
    window.addEventListener('resize', () => { gesture = null; settle(); });
    window.addEventListener('parkpulse:motionchange', () => { if (!motionOn()) { gesture = null; settle(); } });

    return { deck, sync, refresh: schedulePreviews };
  }

  const api = { mount, decision, previewQueueContext, canScrollHorizontally };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.ParkPulseParkCarousel = api;
})();
