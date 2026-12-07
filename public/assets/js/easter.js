/* Park Pulse: five Pulse taps rain park icons. Impact blasts launch curved aerial shells. Touch devices also get a tilt and shake mode (input from easter-tilt.js, loaded on demand). */
(function () {
  'use strict';
  var NEED=5, WINDOW=2000, COUNT=30, MAX_SETS=10, SPAWN=1000, HOLD_MS=1250, FLOOR_MAX=7000, HARD_STOP=16000;
  var G=3800, E_BALL=.7, E_WALL=.7, E_FLOOR=.65, MU=.35, INERTIA=2/3, KF=1+1/INERTIA;
  var BOUNCE_MIN=40, STEP=1/240, ITER=5, SLOP=.2, PUSH=.8;
  var REST_V=50, REST_W=40, ROLL_K=4, ROLL_DEC=280, SPIN_K=4;
  var WAKE_V=80, SWIPE_R=24, TOUCH_SWIPE_R=36, MAX_V=2200, MIN_SWIPE=35, SWIPE_GAIN=1.25, SWIPE_RESPONSE=.85;
  var BTN_DELAY=1000, BLAST=3400, LIFT=1200, MAXB=3600, UPBIAS=.3;
  var TILT_DEAD=.08, TILT_WAKE=.06, TILT_MAX_MS=60000, TILT_MAX_BALLS=90, SHAKE_KICK=2600, FW_BACK_MS=1500;
  var ROCKET_R=9, ROCKET_GRAV=6000, ROCKET_V=1500, SAFETY_S=2;
  var DRIFT_MIN=50, DRIFT_MAX=130, TRAIL_N=6, STAGGER_MIN=80, STAGGER_MAX=220;
  var IMPACT_SCALE=2, ASCENT_MIN=400, ASCENT_MAX=600;
  var FX_FLASH_S=.5, SECOND_BURST_P=.5;
  var SHELLS=['peony','chrysanthemum','willow','ring','crossette'];
  var FW_EMOJI=['\uD83C\uDF87','\uD83E\uDDE8','\uD83C\uDF86'];
  var EMOJI_FILES=['MKEmoji_1_1023x1023.png','EPCOTEmoji_1_1023x1023.png','HSEmoji_1_1023x1023.png','AKEmoji_1_1023x1022.png'];
  var XMAS_FILES=['BlueXmas.webp','BoyXmas.webp','CCXmas.webp','GirlXmas.webp','GoldXmas.webp','GreenXmas.webp','RedXmas.webp','TreeXmas.webp'];
  var NY_FILES=['ConfettiNY.webp','HatNY.webp'];
  /* Seasonal icons replace the park emojis (device local time, every year): Christmas images from Nov 1 until 12:01 AM Dec 26, then New Year images (plus a sloshing champagne bottle) until 12:01 AM Jan 2. */
  function seasonMode(){var n=new Date(),y=n.getFullYear();if(n>=new Date(y,10,1)&&n<new Date(y,11,26,0,1))return 'xmas';if(n>=new Date(y,11,26,0,1)||n<new Date(y,0,2,0,1))return 'ny';return '';}
  var FW_VARS=['--pp-fw-gold','--pp-fw-pink','--pp-fw-teal','--pp-fw-purple'];
  var FW_FALLBACK=[[255,209,102],[255,111,181],[76,214,192],[180,140,255]], WHITE=[255,255,255];
  var taps=[], running=false, show=null, imgs=null, probe=null, tiltLoaded=false, bottleOn=false;
  function motionOff(){return window.matchMedia('(prefers-reduced-motion: reduce)').matches || (window.ParkPulseMotion && window.ParkPulseMotion.enabled===false);}
  function loadImgs(){if(imgs)return; var mode=seasonMode();bottleOn=mode==='ny'; imgs=(mode==='xmas'?XMAS_FILES:(mode==='ny'?NY_FILES:EMOJI_FILES)).map(function(f){var im=new Image();im.src='/images/'+f;return im;});}
  function loadTilt(){if(tiltLoaded||window.ParkPulseTilt)return;tiltLoaded=true;var s=document.createElement('script');s.src='/assets/js/easter-tilt.js';s.async=true;document.head.appendChild(s);}
  document.addEventListener('click',function(e){
    var a=e.target && e.target.closest ? e.target.closest('#ppNavigation a.pp-tab-center'):null;
    if(!a || motionOff())return;
    var now=Date.now();loadImgs();loadTilt();taps.push(now);taps=taps.filter(function(t){return now-t<=WINDOW;});
    if(taps.length>=NEED){taps=[];if(!running)start();else if(show && show.sets<MAX_SETS && !show.tilt())show.add();}
  },true);
  function bounce(e,v){var s=(v-BOUNCE_MIN)/300;return s<=0?0:Math.min(e,e*s);}
  function wake(b){if(b.sleep){b.sleep=false;b.rest=0;}}
  function segDist(px,py,ax,ay,bx,by){var dx=bx-ax,dy=by-ay,l2=dx*dx+dy*dy;var t=l2?((px-ax)*dx+(py-ay)*dy)/l2:0;t=Math.max(0,Math.min(1,t));return Math.hypot(px-(ax+t*dx),py-(ay+t*dy));}
  function rgba(c,a){return 'rgba('+Math.round(c[0])+','+Math.round(c[1])+','+Math.round(c[2])+','+a+')';}
  function mix(a,b,f){return [a[0]+(b[0]-a[0])*f,a[1]+(b[1]-a[1])*f,a[2]+(b[2]-a[2])*f];}
  function rnd(a,b){return a+Math.random()*(b-a);}
  function pickCount(){return 1+Math.floor(Math.random()*3);}
  function toRGB(color,fallback){try{if(!probe){var c=document.createElement('canvas');c.width=1;c.height=1;probe=c.getContext('2d',{willReadFrequently:true});}probe.clearRect(0,0,1,1);probe.fillStyle=color;probe.fillRect(0,0,1,1);var d=probe.getImageData(0,0,1,1).data;return d[3]?[d[0],d[1],d[2]]:fallback;}catch(err){return fallback;}}
  function fwPalette(){var cs=getComputedStyle(document.documentElement);return FW_VARS.map(function(n,i){var v=cs.getPropertyValue(n).trim();return v?toRGB(v,FW_FALLBACK[i]):FW_FALLBACK[i];});}
  function start(){
    if(motionOff())return;
    var dpr=Math.min(window.devicePixelRatio||1,2),W=window.innerWidth,H=window.innerHeight;
    var FXS=Math.max(.7,Math.min(1.3,Math.min(W,H*.8)/600));
    var cv=document.createElement('canvas');cv.setAttribute('aria-hidden','true');
    cv.style.cssText='position:fixed;left:0;top:0;width:100%;height:100%;pointer-events:none;z-index:101';
    cv.width=Math.round(W*dpr);cv.height=Math.round(H*dpr);
    var ctx=cv.getContext('2d');if(!ctx)return;
    running=true;document.body.appendChild(cv);
    var prevTouch=document.documentElement.style.touchAction;document.documentElement.style.touchAction='none';
    var balls=[],rockets=[],ascents=[],fxs=[],btns=[],box=null,btnArmed=true,ceilOn=false;
    var t0=performance.now(),last=t0,floorOn=true,closeAt=0,acc=0,raf=0,lp=null,simT=0,setAt=0,trigAt=0;
    var tilt=false,tiltGx=0,tiltGy=1,tiltMag=1,tiltAt=0,lastWx=0,lastWy=1,tiltBtn=null,doneBtn=null,noteEl=null,noteT=0;
    function spawnSet(base){for(var i=0;i<COUNT;i++){var r=rnd(17,26),ni=imgs?imgs.length:4,kk=Math.floor(Math.random()*(ni+(bottleOn?1:0)));balls.push({x:r+Math.random()*Math.max(1,W-2*r),y:-r-Math.random()*60,vx:rnd(-120,120),vy:Math.random()*200,r:r,m:r*r,a:rnd(-.6,.6),w:rnd(-3,3),at:base+i*SPAWN/COUNT+Math.random()*40,k:kk,bottle:bottleOn&&kk>=ni,s:0,sv:0,wa:0,wp:rnd(0,6),pvx:0,pvy:0,ga:0,live:false,gone:false,floor:false,touch:false,sleep:false,rest:0,freed:false,rocket:false});}}
    spawnSet(0);
    show={sets:1,tilt:function(){return tilt;},add:function(){var el=performance.now()-t0;show.sets++;setAt=el;trigAt=el;closeAt=0;btnArmed=true;ceilOn=false;spawnSet(el);if(!floorOn){floorOn=true;balls.forEach(function(b){if(!b.live||b.gone)return;if(b.y>H-b.r)b.gone=true;else if(b.x>b.r&&b.x<W-b.r)b.freed=false;});}}};
    function collide(p,q){
      if(p.rocket||q.rocket)return;
      var dx=q.x-p.x,dy=q.y-p.y,min=p.r+q.r,d2=dx*dx+dy*dy;if(d2>=min*min||d2===0)return;
      var d=Math.sqrt(d2),nx=dx/d,ny=dy/d,vn=(q.vx-p.vx)*nx+(q.vy-p.vy)*ny;
      if(vn<-WAKE_V){wake(p);wake(q);}
      var ip=p.sleep?0:1/p.m,iq=q.sleep?0:1/q.m,sum=ip+iq;if(!sum)return;
      var pen=min-d-SLOP;if(pen>0){var c=PUSH*pen/sum;p.x-=nx*c*ip;p.y-=ny*c*ip;q.x+=nx*c*iq;q.y+=ny*c*iq;}
      p.touch=true;q.touch=true;var jn=0;
      if(vn<0){jn=-(1+bounce(E_BALL,-vn))*vn/sum;p.vx-=jn*ip*nx;p.vy-=jn*ip*ny;q.vx+=jn*iq*nx;q.vy+=jn*iq*ny;}
      var tx=-ny,ty=nx,vt=(p.vx-q.vx)*tx+(p.vy-q.vy)*ty+p.w*p.r+q.w*q.r;
      var jt=-vt/(KF*sum),lim=MU*jn;jt=Math.max(-lim,Math.min(lim,jt));
      p.vx+=jt*ip*tx;p.vy+=jt*ip*ty;q.vx-=jt*iq*tx;q.vy-=jt*iq*ty;
      if(!p.sleep)p.w+=jt/(INERTIA*p.m*p.r);if(!q.sleep)q.w+=jt/(INERTIA*q.m*q.r);
    }
    function bounds(){for(var k=0;k<balls.length;k++){
      var b=balls[k];if(!b.live||b.gone||b.sleep)continue;
      if(b.rocket){if(b.y>H-b.r){b.y=H-b.r;b.vy=0;if(b.hitAt===null)b.hitAt=simT;}continue;}
      if(tilt||!b.freed){if(b.x<b.r){b.x=b.r;if(b.vx<0)b.vx=-b.vx*bounce(E_WALL,-b.vx);if(tilt)b.floor=true;}else if(b.x>W-b.r){b.x=W-b.r;if(b.vx>0)b.vx=-b.vx*bounce(E_WALL,b.vx);if(tilt)b.floor=true;}}
      if((ceilOn||tilt)&&b.y<b.r){b.y=b.r;if(b.vy<0)b.vy=-b.vy*bounce(E_WALL,-b.vy);if(tilt)b.floor=true;}
      if((floorOn||tilt)&&b.y>H-b.r){b.y=H-b.r;var jn=0;if(b.vy>0){var e=bounce(E_FLOOR,b.vy);jn=(1+e)*b.vy*b.m;b.vy=-e*b.vy;}var vs=b.vx-b.w*b.r,jt=-vs*b.m/KF,lim=MU*jn;jt=Math.max(-lim,Math.min(lim,jt));b.vx+=jt/b.m;b.w-=jt/(INERTIA*b.m*b.r);b.floor=true;}
    }}
    /* Champagne slosh (same lightweight model as the Onco Scanner vial): the liquid surface stays level to gravity while the bottle tumbles.
       A spring-damper swings it sideways when the bottle is pushed, and hard impacts start a decaying surface wave. Not a full fluid simulation. */
    function slosh(b,h,asleep){
      var gx=asleep?0:(tilt?G*tiltGx:0),gy=asleep?0:(tilt?G*tiltGy:G);
      var dvx=b.vx-b.pvx-gx*h,dvy=b.vy-b.pvy-gy*h,ta=(tilt&&tiltMag>0)?Math.atan2(tiltGx,tiltGy):(tilt?b.ga:0),d=ta-b.ga,ca=Math.cos(b.ga),sa=Math.sin(b.ga),dvt,dvn;
      b.pvx=b.vx;b.pvy=b.vy;
      d=Math.atan2(Math.sin(d),Math.cos(d));b.ga+=d*Math.min(1,10*h);
      dvt=dvx*ca-dvy*sa;dvn=dvx*sa+dvy*ca;
      b.sv-=dvt*.03;
      if(dvn<-60)b.wa=Math.min(b.r*.3,b.wa+b.r*Math.min(.25,-dvn/7000));
      b.sv+=(-70*b.s-3.2*b.sv)*h;b.s+=b.sv*h;
      if(b.s>.9){b.s=.9;if(b.sv>0)b.sv=0;}else if(b.s<-.9){b.s=-.9;if(b.sv<0)b.sv=0;}
      b.wp+=16*h;b.wa*=1-2.4*h;
    }
    function step(h,el){
      var k,m,b,it,dv,dw;simT+=h;
      for(k=0;k<balls.length;k++){
        b=balls[k];if(b.gone)continue;if(b.sleep){if(b.bottle)slosh(b,h,true);continue;}if(!b.live){if(el>=b.at)b.live=true;else continue;}if(b.bottle)slosh(b,h,false);
        if(b.rocket){b.vy+=ROCKET_GRAV*h;b.vx+=b.ax*h;}else if(tilt){b.vx+=G*tiltGx*h;b.vy+=G*tiltGy*h;}else b.vy+=G*h;
        if(!b.rocket){b.vx*=1-.1*h;b.w*=1-.1*h;if(b.floor){b.vx*=1-ROLL_K*h;b.w*=1-ROLL_K*h;}
          if(b.floor||b.touch){dv=ROLL_DEC*h;dw=dv/b.r;b.vx=b.vx>dv?b.vx-dv:(b.vx<-dv?b.vx+dv:0);b.w=b.w>dw?b.w-dw:(b.w<-dw?b.w+dw:0);}
          if(b.touch)b.w*=1-SPIN_K*h;
          if((b.floor||b.touch)&&b.vx*b.vx+b.vy*b.vy<REST_V*REST_V&&Math.abs(b.w*b.r)<REST_W)b.rest+=h;else b.rest=0;
          if(b.rest>.25){b.sleep=true;b.vx=0;b.vy=0;b.w=0;}}
        b.floor=false;b.touch=false;if(b.sleep)continue;b.x+=b.vx*h;b.y+=b.vy*h;b.a+=b.w*h;
      }
      for(it=0;it<ITER;it++){for(k=0;k<balls.length;k++){if(!balls[k].live||balls[k].gone)continue;for(m=k+1;m<balls.length;m++)if(balls[m].live&&!balls[m].gone)collide(balls[k],balls[m]);}bounds();}
    }
    function hit(ax,ay,px,py,pvx,pvy,reach){balls.forEach(function(b){if(!b.live||b.gone||b.rocket||segDist(b.x,b.y,ax,ay,px,py)>b.r+reach)return;wake(b);b.rest=0;b.vx+=(pvx*SWIPE_GAIN-b.vx)*SWIPE_RESPONSE;b.vy+=(pvy*SWIPE_GAIN-b.vy)*SWIPE_RESPONSE;var sp=Math.hypot(b.vx,b.vy);if(sp>MAX_V){b.vx*=MAX_V/sp;b.vy*=MAX_V/sp;}b.w+=((px-b.x)*pvy-(py-b.y)*pvx)/(b.r*b.r)*.3;if(sp>500)b.freed=true;});}
    function onDown(e){lp={x:e.clientX,y:e.clientY,t:performance.now()};}
    function onMove(e){var now=performance.now(),x=e.clientX,y=e.clientY;if(lp&&now>lp.t){var dt=Math.max(now-lp.t,8)/1000,vx=(x-lp.x)/dt,vy=(y-lp.y)/dt;if(Math.hypot(vx,vy)>MIN_SWIPE)hit(lp.x,lp.y,x,y,vx,vy,e.pointerType==='touch'?TOUCH_SWIPE_R:SWIPE_R);}lp={x:x,y:y,t:now};}
    function onEnd(){lp=null;}
    window.addEventListener('pointerdown',onDown,{passive:true});window.addEventListener('pointermove',onMove,{passive:true});window.addEventListener('pointerup',onEnd,{passive:true});window.addEventListener('pointercancel',onEnd,{passive:true});
    function openFloor(){floorOn=false;ceilOn=false;balls.forEach(function(b){if(b.gone)return;wake(b);b.vx+=rnd(-60,60);});}
    /* Tilt and shake mode: gravity follows the phone, the box stays closed until Done or the time limit. */
    function wakeAll(){balls.forEach(function(b){if(b.sleep&&!b.gone)wake(b);});}
    function note(msg){if(noteEl)noteEl.remove();noteEl=document.createElement('div');noteEl.setAttribute('role','status');noteEl.textContent=msg;noteEl.style.cssText='position:fixed;left:50%;top:max(68px,calc(env(safe-area-inset-top) + 64px));transform:translateX(-50%);z-index:102;max-width:min(88vw,22rem);padding:10px 14px;border-radius:12px;border:1px solid var(--card-border,#456);background:var(--card-bg-solid,#16294a);color:var(--text,#fff);font:600 .85rem/1.35 Poppins,sans-serif;text-align:center;box-shadow:0 6px 18px rgba(0,0,0,.35);pointer-events:none';document.body.appendChild(noteEl);clearTimeout(noteT);noteT=setTimeout(function(){if(noteEl){noteEl.remove();noteEl=null;}},5000);}
    function showDone(){doneBtn=document.createElement('button');doneBtn.type='button';doneBtn.textContent='Done';doneBtn.setAttribute('aria-label','Stop tilt mode');doneBtn.style.cssText='position:fixed;left:50%;top:max(12px,env(safe-area-inset-top));transform:translateX(-50%);z-index:102;min-height:44px;padding:8px 22px;border-radius:999px;border:2px solid var(--teal,#4cd6c0);background:var(--card-bg-solid,#16294a);color:var(--text,#fff);font:700 .95rem Poppins,sans-serif;box-shadow:0 6px 18px rgba(0,0,0,.35);cursor:pointer;touch-action:manipulation;pointer-events:auto';doneBtn.addEventListener('click',endTilt);document.body.appendChild(doneBtn);}
    function addTiltBtn(){var T=window.ParkPulseTilt;if(!box||tiltBtn||tilt||!T||!T.supported()||!window.matchMedia('(pointer: coarse)').matches)return;tiltBtn=document.createElement('button');tiltBtn.type='button';tiltBtn.textContent='\uD83D\uDCF1';tiltBtn.setAttribute('aria-label','Tilt and shake your phone to move the icons');tiltBtn.style.cssText='width:64px;height:64px;flex-shrink:0;padding:0;display:flex;align-items:center;justify-content:center;border-radius:50%;border:2px solid var(--gold,#ffd166);background:var(--card-bg-solid,#16294a);color:var(--text,#fff);font-size:2.1rem;line-height:1;box-shadow:0 6px 18px rgba(0,0,0,.35);cursor:pointer;touch-action:manipulation;pointer-events:auto';tiltBtn.addEventListener('click',pressTilt);box.appendChild(tiltBtn);if(tiltBtn.animate)tiltBtn.animate([{transform:'scale(0) rotate(-12deg)',opacity:0},{transform:'scale(1.15) rotate(3deg)',opacity:1,offset:.7},{transform:'scale(1) rotate(0)',opacity:1}],{duration:420,easing:'cubic-bezier(.3,1.4,.5,1)',fill:'both'});}
    function exitTiltBtn(){var el=tiltBtn;if(!el)return;tiltBtn=null;var before=btns.map(function(button){return {el:button,rect:button.getBoundingClientRect()};});var rect=el.getBoundingClientRect();if(el.getAnimations)el.getAnimations().forEach(function(animation){animation.cancel();});el.style.pointerEvents='none';el.style.position='fixed';el.style.left=rect.left+'px';el.style.top=rect.top+'px';el.style.right='auto';el.style.bottom='auto';el.style.margin='0';if(el.animate)el.animate([{opacity:1,transform:'scale(1)'},{opacity:0,transform:'scale(.6)'}],{duration:180,fill:'forwards'});before.forEach(function(item){if(!item.el.animate)return;var next=item.el.getBoundingClientRect(),dx=item.rect.left-next.left,dy=item.rect.top-next.top;if(dx||dy)item.el.animate([{transform:'translate('+dx+'px,'+dy+'px)'},{transform:'translate(0,0)'}],{duration:240,easing:'cubic-bezier(.22,.61,.36,1)'});});setTimeout(function(){el.remove();},200);}
    function pressTilt(){
      var T=window.ParkPulseTilt,el=tiltBtn;if(!T||tilt||!running)return;
      if(el)el.disabled=true;
      T.request().then(function(r){
        if(!running||tilt)return;
        if(r.tilt!=='granted'){if(el)el.disabled=false;note(r.tilt==='denied'?'Motion access was denied. To try again, quit and reopen Safari, then allow it when asked.':'Tilt is not available on this device or browser.');return;}
        beginTilt(r.shake==='granted');
      });
    }
    function beginTilt(shakeOk){
      var T=window.ParkPulseTilt,live;if(!T)return;
      tilt=true;tiltAt=performance.now();tiltGx=0;tiltGy=1;tiltMag=1;lastWx=0;lastWy=1;floorOn=true;closeAt=0;
      live=balls.filter(function(b){return b.live&&!b.gone&&!b.rocket;});for(var i=0;i<live.length-TILT_MAX_BALLS;i++)live[i].gone=true;
      wakeAll();
      exitTiltBtn();
      if(!btns.length)respawnFw();
      showDone();
      T.start({onTilt:onTiltInput,onShake:shakeOk?onShakeInput:null,onStatus:function(s){note(s==='nodata'?'No motion readings came through on this device.':'Motion sensors are not available here.');endTilt();}});
      note(shakeOk?'Tilt and shake your phone.':'Tilt your phone. Shake is not enabled.');
    }
    function endTilt(){if(!tilt)return;tilt=false;if(window.ParkPulseTilt)window.ParkPulseTilt.stop();if(doneBtn){doneBtn.remove();doneBtn=null;}setAt=performance.now()-t0;openFloor();}
    function onTiltInput(gx,gy){var m=Math.hypot(gx,gy);if(m<TILT_DEAD){tiltGx=0;tiltGy=0;tiltMag=0;}else{tiltGx=gx;tiltGy=gy;tiltMag=m;}if(Math.abs(tiltGx-lastWx)+Math.abs(tiltGy-lastWy)>TILT_WAKE){lastWx=tiltGx;lastWy=tiltGy;wakeAll();}}
    function onShakeInput(s){if(!tilt)return;balls.forEach(function(b){if(b.gone||!b.live||b.rocket)return;wake(b);b.rest=0;var a=rnd(0,Math.PI*2),kick=SHAKE_KICK*(.35+.65*s)*rnd(.5,1);b.vx+=Math.cos(a)*kick;b.vy+=Math.sin(a)*kick;b.w+=rnd(-8,8)*s;var sp=Math.hypot(b.vx,b.vy);if(sp>MAXB){b.vx*=MAXB/sp;b.vy*=MAXB/sp;}});if(navigator.vibrate){try{navigator.vibrate(15);}catch(e){}}}
    function hideBtns(slide){var list=btns.concat(tiltBtn?[tiltBtn]:[]),wrap=box;tiltBtn=null;btns=[];box=null;list.forEach(function(el,i){el.style.pointerEvents='none';if(el.animate)el.animate(slide?[{transform:'translateX(0)',opacity:1},{transform:'translateX(170%)',opacity:1}]:[{opacity:1,transform:'scale(1)'},{opacity:0,transform:'scale(.6)'}],{duration:slide?380:180,delay:slide?i*30:0,fill:'forwards'});});setTimeout(function(){if(wrap)wrap.remove();},slide?440+list.length*30:220);}
    function pressBtn(el){
      var at=btns.indexOf(el);if(at<0)return;
      var n=parseInt(el.dataset.fw,10)||1;
      var before=btns.map(function(button){return {el:button,rect:button.getBoundingClientRect()};});
      var rect=el.getBoundingClientRect();
      btns.forEach(function(button){if(button.getAnimations)button.getAnimations().forEach(function(animation){animation.cancel();});});
      btns.splice(at,1);el.style.pointerEvents='none';
      /* Remove the launched button from flex layout immediately; fade at its old screen position. */
      el.style.position='fixed';el.style.left=rect.left+'px';el.style.top=rect.top+'px';el.style.right='auto';el.style.bottom='auto';el.style.margin='0';
      if(el.animate)el.animate([{opacity:1,transform:'scale(1)'},{opacity:0,transform:'scale(.6)'}],{duration:180,fill:'forwards'});
      before.forEach(function(item){
        if(item.el===el||!item.el.animate)return;
        var next=item.el.getBoundingClientRect(),dx=item.rect.left-next.left,dy=item.rect.top-next.top;
        if(dx||dy)item.el.animate([{transform:'translate('+dx+'px,'+dy+'px)'},{transform:'translate(0,0)'}],{duration:240,easing:'cubic-bezier(.22,.61,.36,1)'});
      });
      setTimeout(function(){el.remove();},200);
      if(!btns.length&&box&&!tiltBtn&&!tilt){var wrap=box;box=null;setTimeout(function(){wrap.remove();},220);}volley(n);
      if(tilt)respawnFw();
    }
    /* In tilt mode the firework button returns FW_BACK_MS after each press, as a fresh random 1, 2 or 3 shot. */
    function respawnFw(){setTimeout(function(){if(!tilt||!running||!floorOn)return;var n=Math.max(1,Math.min(show?show.sets:1,MAX_SETS));if(btns.length>=n)return;if(!box)makeBox();addFw(0);},FW_BACK_MS);}
    function makeBox(){box=document.createElement('div');box.style.cssText='position:fixed;right:12px;bottom:25%;z-index:102;display:flex;flex-direction:column-reverse;flex-wrap:wrap-reverse;align-items:flex-end;gap:8px;max-height:calc(75vh - 12px);pointer-events:none';document.body.appendChild(box);}
    function addFw(i){
      var cnt=pickCount(),el=document.createElement('button');el.type='button';el.dataset.fw=String(cnt);el.textContent=FW_EMOJI[cnt-1];el.setAttribute('aria-label','Launch '+cnt+(cnt===1?' firework':' fireworks'));
      el.style.cssText='width:64px;height:64px;flex-shrink:0;padding:0;display:flex;align-items:center;justify-content:center;border-radius:50%;border:2px solid var(--teal,#4cd6c0);background:var(--card-bg-solid,#16294a);color:var(--text,#fff);font-size:2.1rem;line-height:1;box-shadow:0 6px 18px rgba(0,0,0,.35);cursor:pointer;touch-action:manipulation;pointer-events:auto';el.addEventListener('click',pressBtn.bind(null,el));box.appendChild(el);btns.push(el);if(el.animate)el.animate([{transform:'scale(0) rotate(-12deg)',opacity:0},{transform:'scale(1.15) rotate(3deg)',opacity:1,offset:.7},{transform:'scale(1) rotate(0)',opacity:1}],{duration:420,delay:i*60,easing:'cubic-bezier(.3,1.4,.5,1)',fill:'both'});
    }
    function showBtns(){var n=Math.max(1,Math.min(show?show.sets:1,MAX_SETS)),add=n-btns.length;btnArmed=false;if(add<=0)return;if(!box)makeBox();addTiltBtn();for(var i=0;i<add;i++)addFw(i);}
    function volley(n){var delay=0;for(var i=0;i<n;i++){dropRocket(delay);delay+=rnd(STAGGER_MIN,STAGGER_MAX);}}
    function dropRocket(delayMs){var pal=fwPalette(),i=Math.floor(Math.random()*pal.length),j=(i+1+Math.floor(Math.random()*(pal.length-1)))%pal.length;
      var r=ROCKET_R,d=H+10,tFall=(-ROCKET_V+Math.sqrt(ROCKET_V*ROCKET_V+2*ROCKET_GRAV*d))/ROCKET_GRAV;
      var x0=W*.1+Math.random()*W*.8,drift=(Math.random()<.5?-1:1)*rnd(DRIFT_MIN,DRIFT_MAX);if(x0+drift<20||x0+drift>W-20)drift=-drift;var vx0=drift/(.6*tFall);
      var b={x:x0,y:-r-10,vx:vx0,vy:ROCKET_V,ax:-.8*vx0/tFall,r:r,m:1,a:0,w:0,at:performance.now()-t0+delayMs,live:false,gone:false,floor:false,touch:false,sleep:false,rest:0,freed:false,rocket:true,hitAt:null,born:simT+delayMs/1000,fuse:tFall+SAFETY_S,c1:pal[i],c2:pal[j],pal:pal,trail:[]};rockets.push(b);balls.push(b);
    }
    function spark(list,x,y,ang,speed,o){list.push({x:x,y:y,vx:Math.cos(ang)*speed,vy:Math.sin(ang)*speed,col:o.col,size:o.size||2.4,drag:o.drag||1.5,grav:o.grav===undefined?380:o.grav,life:o.life,max:o.life,age:0,trail:[],trailN:o.trailN===undefined?10:o.trailN,glitter:!!o.glitter,hot:!!o.hot,ph:Math.random()*Math.PI*2,splitAt:o.splitAt||0,splitCol:o.splitCol||null});}
    function direction(f){return f.impact?-Math.PI*rnd(.03,.97):rnd(0,Math.PI*2);}
    function burst(f,type,scale,swap){var x=f.x,y=f.y-4,S=FXS*scale,list=f.parts,i,n,a,c1=swap?f.c2:f.c1,c2=swap?f.c1:f.c2,pale1=mix(c1,WHITE,.35),pale2=mix(c2,WHITE,.35);
      if(type==='pistil'){for(i=0;i<24;i++)spark(list,x,y,direction(f),rnd(90,260)*S,{col:WHITE,size:2,drag:2.4,grav:300,life:rnd(.35,.7),trailN:4,hot:true});}
      else if(type==='peony'){n=Math.round(72*scale);for(i=0;i<n;i++)spark(list,x,y,direction(f),rnd(380,560)*S,{col:i%5===0?WHITE:(i%2?c1:c2),size:2.6,drag:1.5,life:rnd(1.1,1.6),trailN:8});}
      else if(type==='chrysanthemum'){n=Math.round(88*scale);for(i=0;i<n;i++)spark(list,x,y,direction(f),rnd(300,580)*S,{col:i%2?c1:pale2,size:2.2,drag:1.35,life:rnd(1.5,2.2),trailN:16,glitter:i%4===0});}
      else if(type==='willow'){n=Math.round(58*scale);for(i=0;i<n;i++)spark(list,x,y,direction(f),rnd(260,470)*S,{col:i%3?pale1:WHITE,size:2.4,drag:2.1,grav:240,life:rnd(2.2,3),trailN:22});}
      else if(type==='ring'){n=Math.max(8,Math.round(40*scale));for(i=0;i<n;i++){a=i/n*Math.PI*2;spark(list,x,y,a,520*S,{col:c1,size:2.8,drag:1.6,life:rnd(1.1,1.4),trailN:9});}n=Math.max(6,Math.round(26*scale));for(i=0;i<n;i++){a=i/n*Math.PI*2;spark(list,x,y,a,300*S,{col:c2,size:2.4,drag:1.6,life:rnd(1,1.3),trailN:7});}}
      else if(type==='crossette'){n=Math.round(18*scale);for(i=0;i<n;i++)spark(list,x,y,direction(f),rnd(380,520)*S,{col:c1,size:3,drag:1.5,life:1.4,trailN:10,splitAt:rnd(.5,.7),splitCol:c2});}
    }
    function makeFx(x,y,b,now,impact){return {x:x,y:y,t:now,last:now,c1:b.c1,c2:b.c2,parts:[],queue:[],impact:!!impact};}
    /* Aerial impulse points away from the burst, including downward for emojis below it. */
    function aerialBlast(x,y){
      var reach=Math.max(W,H)*.9;
      balls.forEach(function(o){
        if(o.gone||!o.live||o.rocket)return;
        wake(o);o.rest=0;o.floor=false;o.touch=false;
        var dx=o.x-x,dy=o.y-y,d=Math.hypot(dx,dy),ux,uy;
        if(d<.001){var angle=rnd(0,Math.PI*2);ux=Math.cos(angle);uy=Math.sin(angle);}else{ux=dx/d;uy=dy/d;}
        var falloff=Math.max(.3,1-d/reach);
        o.vx+=ux*BLAST*falloff;o.vy+=uy*BLAST*falloff;
        var speed=Math.hypot(o.vx,o.vy);if(speed>MAXB){o.vx*=MAXB/speed;o.vy*=MAXB/speed;}
        o.w+=rnd(-10,10)*falloff;o.freed=false;
      });
    }
    function aerialBurst(a,now){aerialBlast(a.ex,a.ey);var fx=makeFx(a.ex,a.ey,a,now,false),main=SHELLS[Math.floor(Math.random()*SHELLS.length)];burst(fx,'pistil',1,false);burst(fx,main,1,false);if(Math.random()<SECOND_BURST_P){var other=SHELLS[(SHELLS.indexOf(main)+1+Math.floor(Math.random()*(SHELLS.length-1)))%SHELLS.length];fx.queue.push({at:rnd(.18,.32),type:other,scale:.65,done:false});}fxs.push(fx);closeAt=now+HOLD_MS;setAt=now-t0-SPAWN;}
    function explode(b,now){
      var bx=b.x,by=b.y,reach=Math.max(W,H)*.9,at=rockets.indexOf(b);if(at>=0)rockets.splice(at,1);b.gone=true;ceilOn=true;closeAt=0;setAt=now-t0-SPAWN;
      balls.forEach(function(o){if(o.gone||!o.live||o.rocket)return;wake(o);var dx=o.x-bx,dy=o.y-by,d=Math.hypot(dx,dy)||1,f=Math.max(.3,1-d/reach),ux=dx/d,uy=dy/d-UPBIAS,un=Math.hypot(ux,uy)||1;ux/=un;uy/=un;o.vx+=ux*BLAST*f;o.vy+=uy*BLAST*f-LIFT*f;var sp=Math.hypot(o.vx,o.vy);if(sp>MAXB){o.vx*=MAXB/sp;o.vy*=MAXB/sp;}o.w+=rnd(-10,10);o.freed=false;});
      var fx=makeFx(bx,by,b,now,true);for(var i=0;i<18;i++)spark(fx.parts,bx,by,direction(fx),rnd(90,240)*FXS*IMPACT_SCALE,{col:i%3?b.c1:WHITE,size:2*IMPACT_SCALE,drag:2.5,grav:300*IMPACT_SCALE,life:rnd(.18,.4),trailN:4});fxs.push(fx);
      var ex=rnd(W*.22,W*.78),ey=rnd(H*.25,H*.75),bend=rnd(-W*.2,W*.2);
      ascents.push({sx:bx,sy:by,ex:ex,ey:ey,cx:Math.max(W*.05,Math.min(W*.95,bx+bend)),cy:by-(by-ey)*.45,dx:Math.max(W*.05,Math.min(W*.95,ex-bend*.5)),dy:ey+(by-ey)*.12,t:now,duration:rnd(ASCENT_MIN,ASCENT_MAX),x:bx,y:by,r:7,c1:b.c1,c2:b.c2,trail:[]});
      if(navigator.vibrate){try{navigator.vibrate(80);}catch(e){}}
    }
    /* Champagne bottle: green glass, gold foil neck, wired cork, light yellow champagne filling it halfway, with rising bubbles. */
    function bottlePath(u){ctx.beginPath();ctx.moveTo(-.15*u,-1.05*u);ctx.lineTo(-.15*u,-.7*u);ctx.bezierCurveTo(-.15*u,-.4*u,-.46*u,-.5*u,-.46*u,-.1*u);ctx.lineTo(-.46*u,1.02*u);ctx.quadraticCurveTo(-.46*u,1.2*u,-.28*u,1.2*u);ctx.lineTo(.28*u,1.2*u);ctx.quadraticCurveTo(.46*u,1.2*u,.46*u,1.02*u);ctx.lineTo(.46*u,-.1*u);ctx.bezierCurveTo(.46*u,-.5*u,.15*u,-.4*u,.15*u,-.7*u);ctx.lineTo(.15*u,-1.05*u);ctx.closePath();}
    function drawBottle(b){
      var u=b.r*.95,sa=b.s+b.a+b.ga,dnx=Math.sin(sa),dny=Math.cos(sa),tnx=Math.cos(sa),tny=-Math.sin(sa),cy=.075*u,hh=2.25*u,span=2.7*u,big=6*u,nPts=14,sx=[],sy=[],j,i,uu,wv,t,q;
      ctx.save();ctx.translate(b.x,b.y);ctx.rotate(b.a);ctx.lineJoin='round';ctx.lineCap='round';
      bottlePath(u);ctx.fillStyle='rgba(78,128,92,.38)';ctx.fill();
      ctx.save();bottlePath(u);ctx.clip();
      for(j=0;j<=nPts;j++){uu=-span+2*span*j/nPts;wv=b.wa*.6*Math.sin(uu/b.r*2.6+b.wp);sx.push(-dnx*wv+tnx*uu);sy.push(cy-dny*wv+tny*uu);}
      ctx.beginPath();ctx.moveTo(sx[0],sy[0]);for(j=1;j<=nPts;j++)ctx.lineTo(sx[j],sy[j]);ctx.lineTo(sx[nPts]+dnx*big,sy[nPts]+dny*big);ctx.lineTo(sx[0]+dnx*big,sy[0]+dny*big);ctx.closePath();
      ctx.fillStyle='rgba(247,229,150,.92)';ctx.fill();
      ctx.beginPath();ctx.moveTo(sx[0],sy[0]);for(j=1;j<=nPts;j++)ctx.lineTo(sx[j],sy[j]);ctx.strokeStyle='rgba(255,255,255,.75)';ctx.lineWidth=1.2;ctx.stroke();
      ctx.fillStyle='rgba(255,255,255,.75)';
      for(i=0;i<6;i++){t=(simT*.4+i*.171)%1;q=(i%3-1)*.26*u+Math.sin(simT*5+i*2)*.04*u;ctx.beginPath();ctx.arc(q*tnx+dnx*(.95*u-t*.9*u),cy+q*tny+dny*(.95*u-t*.9*u),Math.max(.6,.045*u*(1+i%2)),0,6.2832);ctx.fill();}
      ctx.fillStyle='rgba(255,255,255,.38)';ctx.fillRect(-.36*u,-.05*u,.1*u,1.05*u);
      ctx.restore();
      bottlePath(u);ctx.strokeStyle='rgba(235,250,240,.92)';ctx.lineWidth=Math.max(1.3,u*.07);ctx.stroke();
      ctx.fillStyle='#d9b64a';ctx.fillRect(-.19*u,-1.02*u,.38*u,.3*u);ctx.strokeStyle='rgba(120,90,10,.7)';ctx.lineWidth=1;ctx.strokeRect(-.19*u,-1.02*u,.38*u,.3*u);
      ctx.fillStyle='#ecd9ae';ctx.beginPath();ctx.moveTo(-.17*u,-1.02*u);ctx.lineTo(-.17*u,-1.2*u);ctx.quadraticCurveTo(0,-1.3*u,.17*u,-1.2*u);ctx.lineTo(.17*u,-1.02*u);ctx.closePath();ctx.fill();ctx.stroke();
      ctx.restore();
    }
    function draw(b){if(b.bottle){drawBottle(b);return;}var im=imgs&&imgs[b.k],s=b.r*2.1;ctx.save();ctx.translate(b.x,b.y);ctx.rotate(b.a);if(im&&im.complete&&im.naturalWidth){var sc=s/Math.max(im.naturalWidth,im.naturalHeight),dw=im.naturalWidth*sc,dh=im.naturalHeight*sc;ctx.drawImage(im,-dw/2,-dh/2,dw,dh);}else{ctx.fillStyle='rgba(143,208,255,.9)';ctx.beginPath();ctx.arc(0,0,b.r,0,Math.PI*2);ctx.fill();}ctx.restore();}
    function drawRocket(b){var tr=b.trail,i,f,n;tr.push([b.x,b.y]);if(tr.length>(b.sx===undefined?TRAIL_N:12))tr.shift();n=tr.length;ctx.save();ctx.lineCap='round';ctx.lineJoin='round';for(i=1;i<n;i++){f=i/(n-1);ctx.strokeStyle=rgba(mix(b.c2,b.c1,f),.15+.8*f);ctx.lineWidth=2+5*f;ctx.beginPath();ctx.moveTo(tr[i-1][0],tr[i-1][1]);ctx.lineTo(tr[i][0],tr[i][1]);ctx.stroke();ctx.strokeStyle='rgba(255,255,255,'+(.1+.75*f)+')';ctx.lineWidth=1+1.6*f;ctx.stroke();}var h=ctx.createRadialGradient(b.x,b.y,0,b.x,b.y,b.r*1.8);h.addColorStop(0,'#fff');h.addColorStop(.35,rgba(b.c2,.9));h.addColorStop(1,rgba(b.c2,0));ctx.fillStyle=h;ctx.beginPath();ctx.arc(b.x,b.y,b.r*1.8,0,Math.PI*2);ctx.fill();ctx.restore();}
    function advanceAscents(now){ascents=ascents.filter(function(a){var p=Math.max(0,Math.min(1,(now-a.t)/a.duration)),u=1-p;a.x=u*u*u*a.sx+3*u*u*p*a.cx+3*u*p*p*a.dx+p*p*p*a.ex;a.y=u*u*u*a.sy+3*u*u*p*a.cy+3*u*p*p*a.dy+p*p*p*a.ey;if(p>=1){aerialBurst(a,now);return false;}return true;});}
    function drawFx(f,now){var el=(now-f.t)/1000,dt=Math.min(.05,(now-f.last)/1000),i,j,p,q,a,fade,tr,from,drag,keep=[],born=[],pending=false;f.last=now;
      for(i=0;i<f.queue.length;i++){q=f.queue[i];if(!q.done&&el>=q.at){q.done=true;burst(f,q.type,q.scale,true);f.flashAt=el;}if(!q.done)pending=true;}
      var fl=el/(f.impact?.22:FX_FLASH_S);if(fl<1){var rad=f.impact?(1+fl*80)*IMPACT_SCALE:1+fl*Math.min(W,H)*.55,g=ctx.createRadialGradient(f.x,f.y,0,f.x,f.y,rad);g.addColorStop(0,rgba(WHITE,(f.impact?.45:.65)*(1-fl)));g.addColorStop(.35,rgba(f.c1,.4*(1-fl)));g.addColorStop(1,rgba(f.c2,0));ctx.fillStyle=g;ctx.fillRect(f.x-rad,f.y-rad,rad*2,rad*2);ctx.strokeStyle=rgba(f.c2,.65*(1-fl));ctx.lineWidth=(4*(1-fl)+1)*(f.impact?IMPACT_SCALE:1);ctx.beginPath();ctx.arc(f.x,f.y,rad*.9,0,Math.PI*2);ctx.stroke();}
      if(f.flashAt!==undefined&&el-f.flashAt<.18){var k2=(el-f.flashAt)/.18,g2=ctx.createRadialGradient(f.x,f.y,0,f.x,f.y,90+140*k2);g2.addColorStop(0,rgba(WHITE,.35*(1-k2)));g2.addColorStop(1,rgba(f.c2,0));ctx.fillStyle=g2;ctx.beginPath();ctx.arc(f.x,f.y,90+140*k2,0,Math.PI*2);ctx.fill();}
      ctx.save();ctx.globalCompositeOperation='lighter';ctx.lineCap='round';ctx.lineJoin='round';
      for(i=0;i<f.parts.length;i++){p=f.parts[i];p.age+=dt;p.life-=dt;drag=Math.exp(-p.drag*dt);p.vx*=drag;p.vy=p.vy*drag+p.grav*dt;p.x+=p.vx*dt;p.y+=p.vy*dt;if(p.trailN){p.trail.push(p.x,p.y);if(p.trail.length>p.trailN*2)p.trail.splice(0,2);}
        if(p.splitAt&&p.age>=p.splitAt){a=Math.atan2(p.vy,p.vx);for(j=0;j<4;j++)spark(born,p.x,p.y,a+.785+j*1.5708,190*FXS,{col:p.splitCol||p.col,size:2.2,drag:1.8,life:rnd(.5,.85),trailN:7,glitter:true});continue;}
        if(p.life<=0||p.y>H+4)continue;keep.push(p);a=Math.max(0,p.life/p.max);fade=p.glitter?(.3+.7*Math.abs(Math.sin(p.age*26+p.ph)))*Math.min(1,a*2):Math.min(1,a*1.7);tr=p.trail;
        if(tr.length>=4){ctx.beginPath();ctx.moveTo(tr[0],tr[1]);for(j=2;j<tr.length;j+=2)ctx.lineTo(tr[j],tr[j+1]);ctx.lineTo(p.x,p.y);ctx.strokeStyle=rgba(p.col,.22*fade);ctx.lineWidth=p.size*1.8;ctx.stroke();from=(tr.length>>2)<<1;ctx.beginPath();ctx.moveTo(tr[from],tr[from+1]);for(j=from+2;j<tr.length;j+=2)ctx.lineTo(tr[j],tr[j+1]);ctx.lineTo(p.x,p.y);ctx.strokeStyle=rgba(p.col,.6*fade);ctx.lineWidth=p.size*.9;ctx.stroke();}
        ctx.fillStyle=rgba(p.hot?WHITE:mix(p.col,WHITE,.4),fade);ctx.beginPath();ctx.arc(p.x,p.y,p.size*(.55+.45*a),0,Math.PI*2);ctx.fill();
      }ctx.restore();f.parts=keep.concat(born);return f.parts.length>0||pending||fl<1;
    }
    function finish(){cancelAnimationFrame(raf);window.removeEventListener('pointerdown',onDown);window.removeEventListener('pointermove',onMove);window.removeEventListener('pointerup',onEnd);window.removeEventListener('pointercancel',onEnd);document.documentElement.style.touchAction=prevTouch;if(window.ParkPulseTilt)window.ParkPulseTilt.stop();tilt=false;tiltBtn=null;if(doneBtn){doneBtn.remove();doneBtn=null;}if(noteEl){noteEl.remove();noteEl=null;}clearTimeout(noteT);if(box)box.remove();box=null;btns=[];cv.remove();show=null;running=false;}
    function frame(now){
      if(motionOff()){finish();return;}
      if(tilt&&now-tiltAt>TILT_MAX_MS)endTilt();
      var dt=Math.min((now-last)/1000,.05),k,b;last=now;var el=now-t0;acc+=dt;while(acc>=STEP){step(STEP,el);acc-=STEP;}
      rockets.slice().forEach(function(o){if(o.gone){var i=rockets.indexOf(o);if(i>=0)rockets.splice(i,1);return;}if(o.hitAt!==null||simT-o.born>=o.fuse)explode(o,now);});
      advanceAscents(now);
      if(floorOn&&btnArmed&&(btns.length||el-setAt>BTN_DELAY))showBtns();
      if(floorOn&&!tilt&&closeAt&&!rockets.length&&!ascents.length&&now>=closeAt){closeAt=0;openFloor();}
      if(floorOn&&!tilt&&!closeAt&&!rockets.length&&!ascents.length&&el-trigAt>FLOOR_MAX)openFloor();
      if(btns.length&&!floorOn)hideBtns(true);
      for(k=0;k<balls.length;k++){b=balls[k];if(!b.live||b.gone)continue;if(b.x<-b.r-30||b.x>W+b.r+30||b.y<-H*3||(!floorOn&&!b.rocket&&b.y>H+b.r+20))b.gone=true;}
      if(balls.length>40)balls=balls.filter(function(x){return !x.gone;});
      var alive=0;ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,W,H);fxs=fxs.filter(function(f){return drawFx(f,now);});ascents.forEach(drawRocket);
      for(k=0;k<balls.length;k++){b=balls[k];if(b.gone)continue;alive++;if(b.live){if(b.rocket)drawRocket(b);else draw(b);}}
      if((alive===0&&!fxs.length&&!ascents.length)||(!tilt&&el-setAt>HARD_STOP)){finish();return;}raf=requestAnimationFrame(frame);
    }
    raf=requestAnimationFrame(frame);
  }
})();
