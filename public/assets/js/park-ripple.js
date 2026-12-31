/* One gold packet follows the winning quadrant's native rounded border.
   Shares the dock's spring, phase and reveal; never scales the tile itself. */
(() => {
  'use strict';
  const ORBIT = 7200;
  const PAD = 8;
  const STEPS = 48;
  const phase = (n, period) => ((n % period) + period) % period;

  // Walk the actual straight edges and circular corner arcs at constant speed.
  // The normal stays continuous at every join, including the clockwise seam.
  function roundedRect(width, height, radius, border) {
    const inset = border / 2;
    const left = PAD + inset, top = PAD + inset;
    const w = width - border, h = height - border;
    const r = Math.max(.01, Math.min(radius - inset, w / 2, h / 2));
    const x = left, y = top, right = x + w, bottom = y + h;
    const segments = [];
    let length = 0;
    const segment = (distance, point) => { segments.push({ start: length, distance, point }); length += distance; };
    const line = (ax, ay, bx, by, nx, ny) =>
      segment(Math.hypot(bx - ax, by - ay), t => ({ x: ax + (bx - ax) * t, y: ay + (by - ay) * t, nx, ny }));
    const arc = (cx, cy, angle) => segment(r * Math.PI / 2, t => {
      const a = angle + Math.PI / 2 * t, nx = Math.cos(a), ny = Math.sin(a);
      return { x: cx + nx * r, y: cy + ny * r, nx, ny };
    });
    line(x+r,y,right-r,y,0,-1); arc(right-r,y+r,-Math.PI/2);
    line(right,y+r,right,bottom-r,1,0); arc(right-r,bottom-r,0);
    line(right-r,bottom,x+r,bottom,0,1); arc(x+r,bottom-r,Math.PI/2);
    line(x,bottom-r,x,y+r,-1,0); arc(x+r,y+r,Math.PI);
    return { length, point(distance) {
      const s = phase(distance,length);
      const seg = segments.find(p => s < p.start + p.distance) || segments[segments.length-1];
      return seg.point((s-seg.start)/seg.distance);
    } };
  }

  function packet(rect, distance, height) {
    const span = Math.min(112, rect.length * .35);
    const settle = height < 0 ? 1 + height / 3.4 : 1;
    const outer = [], inner = [];
    const format = (p, offset) => (p.x+p.nx*offset).toFixed(2)+' '+(p.y+p.ny*offset).toFixed(2);
    for (let i=0; i<=STEPS; i++) {
      const t = i/STEPS, p = rect.point(distance+(t-.5)*span);
      const taper = Math.pow(Math.max(0,Math.sin(Math.PI*t)),.8);
      const crest = Math.exp(-.5*Math.pow((t-.47)/.085,2));
      outer.push(format(p, taper*settle*(2.15+Math.max(0,height)*crest)));
      inner.push(format(p,-1.10*taper));
    }
    return { d:'M '+outer.join(' L ')+' L '+inner.reverse().join(' L ')+' Z',
      start:rect.point(distance-span/2), end:rect.point(distance+span/2) };
  }

  if (typeof module !== 'undefined' && module.exports) { module.exports = { roundedRect, packet, ORBIT, PAD }; return; }
  const spring = window.ParkPulseDockRipple;
  if (!spring) return;
  const epoch = performance.now();
  let sequence = 0;
  function mount(card) {
    const id = 'pp-park-ripple-'+(++sequence);
    const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
    svg.setAttribute('class','pp-best-park-ripple');
    svg.setAttribute('aria-hidden','true');
    svg.setAttribute('focusable','false');
    svg.innerHTML = '<defs><linearGradient id="'+id+'-light" gradientUnits="userSpaceOnUse">'+
      '<stop offset="0" stop-color="var(--pp-gold-ripple-edge)" stop-opacity="0"/>'+
      '<stop offset=".18" stop-color="var(--pp-gold-ripple-light)" stop-opacity=".35"/>'+
      '<stop offset=".42" stop-color="var(--pp-gold-ripple-light)" stop-opacity=".95"/>'+
      '<stop offset=".63" stop-color="var(--pp-gold-ripple-core)"/>'+
      '<stop offset=".84" stop-color="var(--pp-gold-ripple-light)" stop-opacity=".7"/>'+
      '<stop offset="1" stop-color="var(--pp-gold-ripple-edge)" stop-opacity="0"/>'+
      '</linearGradient><filter id="'+id+'-glow" filterUnits="userSpaceOnUse" x="0" y="0">'+
      '<feGaussianBlur stdDeviation="1.05"/></filter><path id="'+id+'-shape"/></defs>'+
      '<use href="#'+id+'-shape" fill="url(#'+id+'-light)" opacity=".72" filter="url(#'+id+'-glow)"/>'+
      '<use href="#'+id+'-shape" fill="url(#'+id+'-light)"/>';
    const path = svg.querySelector('path'), gradient = svg.querySelector('linearGradient'), filter=svg.querySelector('filter');
    let running=false, frame=0, revealedAt=0, rect=null;
    function measure() {
      const css=getComputedStyle(card), width=parseFloat(css.width), height=parseFloat(css.height),
        border=parseFloat(css.borderTopWidth), radius=parseFloat(css.borderTopLeftRadius);
      if (!(width>10 && height>10 && border>0 && radius>0)) { rect=null; return; }
      rect=roundedRect(width,height,radius,border);
      svg.style.left=-(PAD+border)+'px'; svg.style.top=-(PAD+border)+'px';
      svg.style.width=(width+2*PAD)+'px'; svg.style.height=(height+2*PAD)+'px';
      svg.setAttribute('viewBox','0 0 '+(width+2*PAD)+' '+(height+2*PAD));
      filter.setAttribute('width',width+2*PAD); filter.setAttribute('height',height+2*PAD);
    }
    function paint(now) {
      if (!rect) return;
      const elapsed=now-epoch;
      const light=packet(rect,phase(elapsed,ORBIT)/ORBIT*rect.length,
        spring.visibleDisplacement(elapsed,now-revealedAt));
      path.setAttribute('d',light.d);
      for (const [name,value] of [['x1',light.start.x],['y1',light.start.y],['x2',light.end.x],['y2',light.end.y]])
        gradient.setAttribute(name,value.toFixed(2));
    }
    function draw(now) {
      if (!running) return;
      paint(now);
      frame=requestAnimationFrame(draw);
    }
    const resize=new ResizeObserver(()=>{ if(running) measure(); });
    return { sync(active) {
      if (active===running) return;
      running=active;
      if (active) {
        revealedAt=performance.now();
        card.append(svg); measure(); paint(revealedAt);
        resize.observe(card); frame=requestAnimationFrame(draw);
      } else {
        cancelAnimationFrame(frame); resize.disconnect(); svg.remove(); rect=null;
      }
    } };
  }
  if (window.ResizeObserver) window.ParkPulseParkRipple={ mount, ORBIT };
})();
