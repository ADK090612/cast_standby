/* Illustrative rain on partially wetting window glass. Reference observations:
 * MIT wettability/contact-angle hysteresis; MPI-P sliding threshold;
 * Argonne APS, "How Two Drops Become One". No remote images or media at runtime.
 * https://web.mit.edu/nnf/education/wettability/wetting.html
 * https://www.mpip-mainz.mpg.de/59748/PM2017-17
 * https://www.aps.anl.gov/APS-Science-Highlight/2008-04-24/how-two-drops-become-one
 */
(()=>{
 'use strict';
 const clamp=(v,a,b)=>Math.max(a,Math.min(b,v)),finite=(v,f=0)=>Number.isFinite(v)?v:f,empty=Object.freeze([]);
 const ease=t=>{t=clamp(t,0,1);return t*t*(3-2*t);};
 function createModel(random=Math.random){
  const drops=[],grid=new Map(),wet=new Map(),buckets=[];let width=1,height=1,serial=0,time=0,spawnCredit=0,dry=0,merges=0,checks=0,totalChecks=0,spawned=0,limit=140;
  function add(x,y,r,pin){
   if(drops.length>=limit)return null;
   const drop={id:++serial,x,y,px:x,py:y,mass:r*r*r,r,pin:pin??Math.pow(2.5+random()*2.3,3),vx:0,vy:0,age:0,seed:random(),moving:false,merge:null,trail:[],dead:false};drops.push(drop);spawned++;return drop;
  }
  function resize(w,h){if(width>1&&height>1)for(const d of drops){d.x*=w/width;d.y*=h/height;d.px=d.x;d.py=d.y;d.trail.length=0;}width=Math.max(1,w);height=Math.max(1,h);grid.clear();wet.clear();}
  function join(a,b){
   const ma=a.mass,mb=b.mass,mass=ma+mb,x=(a.x*ma+b.x*mb)/mass,y=(a.y*ma+b.y*mb)/mass;
   a.merge={age:0,ra:a.r,rb:b.r,ax:a.x-x,ay:a.y-y,bx:b.x-x,by:b.y-y};
   a.vx=(a.vx*ma+b.vx*mb)/mass;a.vy=(a.vy*ma+b.vy*mb)/mass;
   a.x=a.px=x;a.y=a.py=y;a.mass=mass;a.r=Math.cbrt(mass);a.pin=Math.min(a.pin,b.pin);a.age=Math.max(a.age,b.age);b.dead=true;merges++;
  }
  function step(delta,input={}){
   const dt=clamp(finite(delta),0,.1),strength=input.kind==='rain'?clamp(finite(input.strength),0,1):0;
   if(!dt)return;time+=dt;checks=0;limit=input.reduced?55:Math.round(140*clamp(finite(input.workScale,1),.55,1));
   dry=strength>0?0:dry+dt;
   if(strength>0){spawnCredit+=dt*(1.1+strength*9);while(spawnCredit>=1&&drops.length<limit){
    spawnCredit--;const anchor=drops.length&&random()<.24?drops[Math.floor(random()*drops.length)]:null;
    const x=anchor?clamp(anchor.x+(random()-.5)*12,3,width-3):random()*width,y=anchor?clamp(anchor.y+(random()-.5)*14,3,height-3):random()*height;
    add(x,y,1.1+Math.pow(random(),2)*(2.2+strength*2.2));
   }spawnCredit=Math.min(spawnCredit,2);}
   const wind=clamp(finite(input.windX),-1,1);
   for(const d of drops){
    d.px=d.x;d.py=d.y;d.age+=dt;if(d.merge){d.merge.age+=dt;if(d.merge.age>.72)d.merge=null;}
    d.mass+=strength*dt*(.75+d.seed*.65);d.r=Math.cbrt(d.mass);
    const key=Math.floor(d.x/48)+':'+Math.floor(d.y/48),lubricated=(wet.get(key)||0)>time;
    const threshold=d.pin*(lubricated?.72:1);
    if(!input.reduced&&d.age>.6&&(d.mass>threshold||d.moving&&d.mass>threshold*.58))d.moving=true;
    if(d.moving&&!input.reduced){
     const target=clamp(22*Math.sqrt(Math.max(.04,d.mass/threshold-.4)),9,110);
     d.vy+=(target-d.vy)*(1-Math.exp(-dt*3.2));
     const lateral=wind*3+Math.sin(time*.8+d.seed*20)*1.8;
     d.vx+=(lateral-d.vx)*(1-Math.exp(-dt*2));d.x+=d.vx*dt;d.y+=d.vy*dt;
     if(!d.trail.length||Math.hypot(d.x-d.trail.at(-1).x,d.y-d.trail.at(-1).y)>6){d.trail.push({x:d.x,y:d.y,t:time});if(d.trail.length>12)d.trail.shift();}
     wet.set(key,time+7);if(wet.size>256)wet.delete(wet.keys().next().value);
    }else{d.vx=d.vy=0;}
    while(d.trail.length&&time-d.trail[0].t>2.5)d.trail.shift();
    if(d.y>height+30||d.x<-30||d.x>width+30||dry>32||d.r>13)d.dead=true;
   }
   // Local spatial hashing and an absolute candidate budget prevent all-pairs work.
   let usedBuckets=0;grid.clear();for(let i=0;i<drops.length;i++){const d=drops[i];if(d.dead)continue;const key=Math.floor(d.x/48)+':'+Math.floor(d.y/48);let bucket=grid.get(key);if(!bucket){bucket=buckets[usedBuckets]||(buckets[usedBuckets]=[]);usedBuckets++;bucket.length=0;grid.set(key,bucket);}bucket.push(i);}
   outer:for(let i=0;i<drops.length;i++){
    const a=drops[i];if(a.dead||a.merge)continue;const gx=Math.floor(a.x/48),gy=Math.floor(a.y/48);
    contact:for(let x=gx-1;x<=gx+1;x++)for(let y=gy-1;y<=gy+1;y++)for(const j of grid.get(x+':'+y)||empty){
     if(j<=i)continue;if(checks>=1200)break outer;checks++;const b=drops[j];if(b.dead||b.merge)continue;
     const dx=a.x-a.px,dy=a.y-a.py,length=dx*dx+dy*dy,t=length?clamp(((b.x-a.px)*dx+(b.y-a.py)*dy)/length,0,1):1;
     const distance=Math.hypot(b.x-a.px-dx*t,b.y-a.py-dy*t);
     if(distance<(a.r+b.r)*1.03){join(a,b);break contact;}
    }
   }
   totalChecks+=checks;let n=0;for(const d of drops)if(!d.dead)drops[n++]=d;drops.length=Math.min(n,limit);
   if(Math.floor((time-dt)/2)!==Math.floor(time/2))for(const [key,until]of wet)if(until<time)wet.delete(key);
  }
  function clear(){drops.length=0;grid.clear();wet.clear();buckets.length=0;spawnCredit=0;dry=0;}
  return {drops,add,resize,step,clear,get time(){return time;},get opacity(){return dry<6?1:clamp(1-(dry-6)/26,0,1);},snapshot:()=>({drops:drops.length,moving:drops.filter(d=>d.moving).length,merging:drops.filter(d=>d.merge).length,merges,spawned,candidateChecks:checks,totalCandidateChecks:totalChecks,gridCells:grid.size,wetCells:wet.size,limit})};
 }
 function mergeShape(drop){
  const m=drop.merge;if(!m)return null;const t=ease(m.age/.72),ra=m.ra+(drop.r-m.ra)*t,rb=m.rb+(drop.r-m.rb)*t;
  const ax=m.ax*(1-t),ay=m.ay*(1-t),bx=m.bx*(1-t),by=m.by*(1-t);
  const extent=Math.max(Math.abs(ax)+ra,Math.abs(ay)+ra,Math.abs(bx)+rb,Math.abs(by)+rb,drop.r)*1.12;
  const scale=27/extent;
  // Only the 64px alpha mask is filtered. The live backdrop uses the existing
  // liquid-glass filter, outside this SVG, so no full-screen goo pass is created.
  const q=v=>Math.round(v*2)/2,values=[q(32+ax*scale),q(32+ay*scale),q(ra*scale),q(32+bx*scale),q(32+by*scale),q(rb*scale)];
  return {extent,key:values.join(','),svg:'<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64"><defs><filter id="g" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="1.5"/><feColorMatrix values="1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 0 0 0 18 -8"/></filter></defs><g fill="white" filter="url(#g)"><circle cx="'+values[0]+'" cy="'+values[1]+'" r="'+values[2]+'"/><circle cx="'+values[3]+'" cy="'+values[4]+'" r="'+values[5]+'"/></g></svg>'};
 }
 function createRenderer(canvas,parent,random=Math.random){
  const model=createModel(random),ctx=canvas.getContext('2d'),pool=[],assigned=new Map(),maskCache=new Map(),candidates=[],wanted=new Set();
  let width=0,height=0,ratio=1,lastAt=0,lastDraw=0,frames=0,steps=0,atlas=null,atlasKey='',maskBuilds=0,lastCostMs=0,totalCpuMs=0,maxCpuMs=0;
  function poolStart(reduced){
   const cap=reduced?6:18;if(pool.length===cap)return;
   for(const n of pool)n.remove();pool.length=0;assigned.clear();
   for(let i=0;i<cap;i++){const n=document.createElement('span');n.className='weather-window-drop';n.hidden=true;n.setAttribute('aria-hidden','true');parent.appendChild(n);pool.push(n);}
   window.ADKLiquidGlass?.setRainDrops?.(pool);
  }
  function resize(w,h){
   if(width===w&&height===h&&canvas.width)return;
   width=w;height=h;ratio=Math.min(1,1280/Math.max(1,w),720/Math.max(1,h));canvas.width=Math.max(1,Math.round(w*ratio));canvas.height=Math.max(1,Math.round(h*ratio));model.resize(w,h);
  }
  function sprites(sky){
   const brightness=Array.isArray(sky)?sky.reduce((a,b)=>a+b,0)/765:.65,key=brightness>.45?'day':'night';if(atlas&&atlasKey===key)return;
   if(!atlas)atlas=document.createElement('canvas');atlas.width=128;atlas.height=32;const c=atlas.getContext('2d');
   for(let i=0;i<4;i++){
    const x=i*32+16,y=16,g=c.createRadialGradient(x-4,y-5,1,x,y,13);
    g.addColorStop(0,'rgba(255,255,255,.52)');g.addColorStop(.22,'rgba(225,242,250,.11)');g.addColorStop(.65,'rgba(45,67,79,.02)');g.addColorStop(.88,'rgba(15,30,44,.18)');g.addColorStop(1,'rgba(220,238,249,.12)');
    c.fillStyle=g;c.beginPath();c.ellipse(x,y,12,12.6+i*.2,0,0,Math.PI*2);c.fill();c.strokeStyle=key==='day'?'rgba(255,255,255,.5)':'rgba(220,236,255,.3)';c.lineWidth=.7;c.beginPath();c.ellipse(x-1,y-1,10,10,0,3.7,5.2);c.stroke();
   }atlasKey=key;
  }
  function draw(input,now){
   const before=performance.now(),reduced=input.reduced===true,drops=model.drops;
   poolStart(reduced);sprites(input.sky);
   candidates.length=0;wanted.clear();for(const d of drops)if(d.r>=2.1||d.merge)candidates.push(d);
   candidates.sort((a,b)=>(b.merge?10000:0)+b.mass-((a.merge?10000:0)+a.mass));candidates.length=Math.min(candidates.length,pool.length);for(const d of candidates)wanted.add(d.id);
   let changed=false;for(const [id,n]of assigned)if(!wanted.has(id)){n.hidden=true;n.style.removeProperty('mask-image');n.style.removeProperty('-webkit-mask-image');n.rainMask=null;assigned.delete(id);changed=true;}
   for(const d of candidates){
    let n=assigned.get(d.id),fresh=false;if(!n){n=pool.find(node=>node.hidden);if(!n)continue;assigned.set(d.id,n);n.style.transition='none';n.rainFresh=true;n.hidden=false;fresh=changed=true;}
    const animated=d.moving||!!d.merge;
    if(!fresh&&(n.rainFresh||n.rainAnimated!==animated)){n.style.transition=animated?'transform .075s linear,opacity .25s linear':'opacity .25s linear';n.style.willChange=animated?'transform':'auto';n.rainFresh=false;n.rainAnimated=animated;}
    // Subpixel growth of a pinned bead does not need a continuous compositor
    // animation. Moving drops and the coalescence shape retain full precision.
    const merge=mergeShape(d),radius=animated?d.r:Math.round(d.r*20)/20,extent=merge?merge.extent*32/27:radius,stretch=d.merge?1:1+Math.min(.7,d.vy/125),sx=extent/32/Math.sqrt(stretch),sy=extent/32*stretch;
    const transform='translate3d('+(d.x-32).toFixed(2)+'px,'+(d.y-32).toFixed(2)+'px,0) scale('+sx.toFixed(4)+','+sy.toFixed(4)+')',opacity=(model.opacity*ease(d.age/.8)*.88).toFixed(3);
    if(n.rainTransform!==transform){n.style.transform=transform;n.rainTransform=transform;}
    if(n.rainOpacity!==opacity){n.style.opacity=opacity;n.rainOpacity=opacity;}
    if(merge){let mask=maskCache.get(merge.key);if(!mask){mask='url("data:image/svg+xml,'+encodeURIComponent(merge.svg)+'")';maskCache.set(merge.key,mask);maskBuilds++;if(maskCache.size>32)maskCache.delete(maskCache.keys().next().value);}if(n.rainMask!==mask){n.style.maskImage=mask;n.style.webkitMaskImage=mask;n.rainMask=mask;}}
    else if(n.rainMask){n.style.removeProperty('mask-image');n.style.removeProperty('-webkit-mask-image');n.rainMask=null;}
    if(fresh)n.rainMask=merge?n.rainMask:null;
   }
   if(changed)window.ADKLiquidGlass?.refreshRainDrops?.();
   if(now-lastDraw<(reduced?100:66)){lastCostMs=performance.now()-before;return;}lastDraw=now;frames++;
   ctx.setTransform(ratio,0,0,ratio,0,0);ctx.clearRect(0,0,width,height);
   ctx.lineCap='round';ctx.strokeStyle='rgba(211,231,241,.075)';
   for(const d of drops){
    ctx.globalAlpha=model.opacity*ease(d.age/.8);
    if(d.trail.length>1){ctx.beginPath();ctx.moveTo(d.trail[0].x,d.trail[0].y);for(const p of d.trail)ctx.lineTo(p.x,p.y);ctx.lineWidth=clamp(d.r*.28,.5,2);ctx.stroke();}
    if(!assigned.has(d.id)){const size=d.r*2.6;ctx.drawImage(atlas,Math.floor(d.seed*4)*32,0,32,32,d.x-size/2,d.y-size/2,size,size*(1+Math.min(.5,d.vy/160)));}
   }ctx.globalAlpha=1;lastCostMs=performance.now()-before;
  }
  function render(input,now,w,h){
   const rain=input.kind==='rain'&&input.strength>0;
   if(!rain&&!model.drops.length){if(canvas.width)release();return;}
   const elapsed=lastAt?clamp(now-lastAt,0,100):50;if(lastAt&&elapsed<(input.reduced?100:50))return;lastAt=now;
   const before=performance.now();resize(w,h);model.step(elapsed/1000,input);steps++;draw(input,now);lastCostMs=performance.now()-before;totalCpuMs+=lastCostMs;maxCpuMs=Math.max(maxCpuMs,lastCostMs);
  }
  function release(){model.clear();for(const n of pool)n.remove();pool.length=0;assigned.clear();maskCache.clear();candidates.length=0;wanted.clear();window.ADKLiquidGlass?.setRainDrops?.([]);if(atlas)atlas.width=atlas.height=0;atlas=null;atlasKey='';canvas.width=canvas.height=0;width=height=0;lastAt=lastDraw=0;}
  return {model,render,release,snapshot:()=>({...model.snapshot(),canvasPixels:canvas.width*canvas.height,spriteBytes:atlas?128*32*4:0,lenses:assigned.size,lensPool:pool.length,maskCache:maskCache.size,maskBuilds,frames,steps,lastCostMs,meanCpuMs:steps?totalCpuMs/steps:0,maxCpuMs})};
 }
 let renderer=null;
 const motion=typeof matchMedia==='function'?matchMedia('(prefers-reduced-motion: reduce)'):null;
 function render(canvas,parent,input,now,w,h){
  if(!canvas||!parent)return;if(!renderer&&!(input.kind==='rain'&&input.strength>0))return;
  if(!renderer)renderer=createRenderer(canvas,parent);
  renderer.render({...input,reduced:input.reduced||motion?.matches===true},now,w,h);
 }
 function release(){renderer?.release();renderer=null;}
 window.ADKWindowRain=Object.freeze({createModel,createRenderer,mergeShape,render,release,snapshot:()=>renderer?.snapshot()||{drops:0,merges:0,canvasPixels:0,spriteBytes:0,lenses:0,lensPool:0,maskCache:0}});
})();
