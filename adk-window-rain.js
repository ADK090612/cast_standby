/* Illustrative rain on partially wetting window glass. Reference observations:
 * MIT wettability/contact-angle hysteresis; MPI-P sliding threshold;
 * Argonne APS, "How Two Drops Become One". No remote images or media at runtime.
 * https://web.mit.edu/nnf/education/wettability/wetting.html
 * https://www.mpip-mainz.mpg.de/59748/PM2017-17
 * https://www.aps.anl.gov/APS-Science-Highlight/2008-04-24/how-two-drops-become-one
 * https://pmc.ncbi.nlm.nih.gov/articles/PMC2717581/
 * https://pmc.ncbi.nlm.nih.gov/articles/PMC4759530/
 * https://home.hiroshima-u.ac.jp/kin/publications/CA93/wdroplet.pdf
 * https://sites.mpip-mainz.mpg.de/246486/microscopy_of_sliding_droplets
 * Visual comparison: https://www.flickr.com/photos/horiavarlan/4303835161/
 * and https://commons.wikimedia.org/wiki/File:Rain_on_window_pane_P1320871.jpg
 * Contact footprint and wetting/flow dependence (not a calibrated width law):
 * https://www.nature.com/articles/s41598-024-62194-w
 * https://doi.org/10.1063/5.0013572
 * Geometry and time are display scales, not measured glass material constants.
 */
(()=>{
 'use strict';
 const clamp=(v,a,b)=>Math.max(a,Math.min(b,v)),finite=(v,f=0)=>Number.isFinite(v)?v:f,empty=Object.freeze([]);
 const ease=t=>{t=clamp(t,0,1);return t*t*(3-2*t);};
 const SIZE_SCALE=2,CELL=96,WET_CELL=24,TRACK_LIFE=7,MARGIN=64,SVG_NS='http://www.w3.org/2000/svg';let maskSerial=0;
 const slidingContours=Array.from({length:9},(_,i)=>{
  if(!i)return 'none';
  const t=i/8,neck=18-14*t,shoulder=14+8*t,base=32+10*t;
  return `path("M32 0 C${32+neck} 0 ${32+neck} ${t*14} ${54-7*t} ${shoulder} Q63 ${shoulder+9} 63 ${base} C63 57 49 64 32 64 C15 64 1 57 1 ${base} Q1 ${shoulder+9} ${10+7*t} ${shoulder} C${32-neck} ${t*14} ${32-neck} 0 32 0 Z")`;
 });
 const filmVisibility=age=>.88*Math.exp(-Math.max(0,age-.1)*1.8)+.12*(1-ease(age/TRACK_LIFE));
 const filmWidth=(width,fade,y,seed)=>width*(.18+.81*fade)*(.93+.18*Math.sin(y*.118+seed*53));
 // Continuous relative motion catches two moving drops, not just a moving
 // centre against the other drop's final position. Only contacts need a root.
 function contactTime(a,b){
  const x=a.px-b.px,y=a.py-b.py,dx=a.x-a.px-(b.x-b.px),dy=a.y-a.py-(b.y-b.py),r=(a.r+b.r)*.995,c=x*x+y*y-r*r;
  if(c<=0)return 0;const speed=dx*dx+dy*dy;if(speed<1e-12)return null;
  const dot=x*dx+y*dy,t=clamp(-dot/speed,0,1),cx=x+dx*t,cy=y+dy*t;
  if(cx*cx+cy*cy>r*r)return null;
  const discriminant=dot*dot-speed*c;if(discriminant<0)return null;
  const hit=(-dot-Math.sqrt(discriminant))/speed;return hit>=0&&hit<=1?hit:null;
 }
 function createModel(random=Math.random,sizeScale=SIZE_SCALE){
  const scale=clamp(finite(sizeScale,SIZE_SCALE),.5,3),volumeScale=scale**3;
  const drops=[],grid=new Map(),wet=new Map(),buckets=[],tracks=[],wetBuckets=[];let width=1,height=1,cols=3,wetCols=7,serial=0,time=0,spawnCredit=0,dry=0,merges=0,checks=0,totalChecks=0,spawned=0,limit=140,depositedMass=0;
  function add(x,y,r,pin){
   if(drops.length>=limit)return null;
   const critical=Math.cbrt(pin??Math.pow((2.5+random()*2.3)*scale,3));
   const drop={id:++serial,x,y,px:x,py:y,mass:r*r*r,r,pin:critical**3,pinning:critical*critical,vx:0,vy:0,aspect:1,age:0,seed:random(),moving:false,merge:null,track:null,dead:false,gx:0,gy:0};drops.push(drop);spawned++;return drop;
  }
  function clearTracks(){for(const t of tracks)t.active=false;tracks.length=0;wet.clear();wetBuckets.length=0;for(const d of drops)d.track=null;}
  function resize(w,h){if(width>1&&height>1)for(const d of drops){d.x*=w/width;d.y*=h/height;d.px=d.x;d.py=d.y;}width=Math.max(1,w);height=Math.max(1,h);cols=Math.ceil((width+MARGIN*2)/CELL)+1;wetCols=Math.ceil((width+MARGIN*2)/WET_CELL)+1;grid.clear();clearTracks();}
  function unindexTrack(t){const bucket=wet.get(t.key);if(!bucket)return;const i=bucket.indexOf(t);if(i>=0)bucket.splice(i,1);if(!bucket.length){wet.delete(t.key);wetBuckets.push(bucket);}}
  function indexTrack(t){const key=Math.floor(((t.ay+t.y)/2+MARGIN)/WET_CELL)*wetCols+Math.floor(((t.ax+t.x)/2+MARGIN)/WET_CELL);if(t.key===key)return;if(t.key!==null)unindexTrack(t);t.key=key;let bucket=wet.get(key);if(!bucket){bucket=wetBuckets.pop()||[];wet.set(key,bucket);}bucket.push(t);}
  function join(a,b,hit,dt){
   const ma=a.mass,mb=b.mass,mass=ma+mb,ax=a.px+(a.x-a.px)*hit,ay=a.py+(a.y-a.py)*hit,bx=b.px+(b.x-b.px)*hit,by=b.py+(b.y-b.py)*hit,x=(ax*ma+bx*mb)/mass,y=(ay*ma+by*mb)/mass,r=Math.cbrt(mass);
   a.merge={age:0,duration:clamp(.3+.035*r/scale,.36,.72),ra:a.r,rb:b.r,ax:ax-x,ay:ay-y,bx:bx-x,by:by-y,distance:Math.hypot(ax-bx,ay-by),spanX:(Math.max(ax+a.r,bx+b.r)-Math.min(ax-a.r,bx-b.r))/2};
   a.vx=(a.vx*ma+b.vx*mb)/mass;a.vy=(a.vy*ma+b.vy*mb)/mass;
   a.pinning=(a.pinning*a.r+b.pinning*b.r)/(a.r+b.r);a.pin=a.pinning**1.5;
   a.x=a.px=x+a.vx*dt*(1-hit);a.y=a.py=y+a.vy*dt*(1-hit);a.mass=mass;a.r=r;a.age=Math.max(a.age,b.age);b.dead=true;merges++;
  }
  function wetPath(d){
   const gx=Math.floor((d.x+MARGIN)/WET_CELL),gy=Math.floor((d.y+MARGIN)/WET_CELL);let nearest=null,best=Infinity;
   for(let y=Math.max(0,gy-1);y<=gy+1;y++)for(let x=Math.max(0,gx-1);x<=Math.min(wetCols-1,gx+1);x++){
    for(const entry of wet.get(y*wetCols+x)||empty){if(entry.until<time)continue;
    const projection=entry.invLength?clamp(((d.x-entry.ax)*entry.dx+(d.y-entry.ay)*entry.dy)*entry.invLength,0,1):0,dx=d.x-entry.ax-entry.dx*projection,dy=d.y-entry.ay-entry.dy*projection,distance=dx*dx+dy*dy,reach=entry.width*.5+d.r*.6;
    if(distance<reach*reach&&distance<best){best=distance;nearest=entry;}
   }}return nearest;
  }
  function step(delta,input={}){
   const dt=clamp(finite(delta),0,.1),strength=input.kind==='rain'?clamp(finite(input.strength),0,1):0;
   if(!dt)return;time+=dt;checks=0;limit=input.reduced?55:Math.round(140*clamp(finite(input.workScale,1),.55,1));
   dry=strength>0?0:dry+dt;
   if(strength>0){spawnCredit+=dt*(1.1+strength*9);while(spawnCredit>=1&&drops.length<limit){
    spawnCredit--;const x=random()*width,y=random()*height;
    add(x,y,scale*(1.1+Math.pow(random(),2)*(2.2+strength*2.2)));
   }spawnCredit=Math.min(spawnCredit,2);}
   const wind=clamp(finite(input.windX),-1,1),velocityMix=1-Math.exp(-dt*3.2),lateralMix=1-Math.exp(-dt*2),shapeMix=1-Math.exp(-dt*7);let maxRadius=0,maxTravel=0;
   for(const d of drops){
    d.px=d.x;d.py=d.y;d.age+=dt;if(d.merge){d.merge.age+=dt;if(d.merge.age>=d.merge.duration)d.merge=null;}
    d.mass+=strength*dt*volumeScale*(.45+.035*(d.r/scale)**2);d.r=Math.cbrt(d.mass);
    const path=wetPath(d),footprint=d.merge?d.r+(d.merge.spanX-d.r)*(1-ease(d.merge.age/d.merge.duration)):d.r;
    // Furmidge-type balance: gravity scales with volume, pinning with footprint
    // width and contact-angle hysteresis. Sliding resistance is lower than the
    // initial depinning resistance; an actual nearby wet track reduces it.
    const retention=d.pinning*footprint*(path?.72:1),ratio=d.mass/Math.max(.001,retention);
    if(input.reduced)d.moving=false;else if(d.age>.35&&ratio>1)d.moving=true;
    if(d.moving&&!input.reduced){
     const target=clamp(30*Math.sqrt(Math.max(0,ratio-.64))+(d.r>26?60:0),0,180);
     d.vy+=(target-d.vy)*velocityMix;
     const projection=path?clamp(((d.x-path.ax)*path.dx+(d.y-path.ay)*path.dy)*path.invLength,0,1):0;
     const wobble=Math.sin(d.y*.06+d.seed*20)+.65*Math.sin(d.y*.137+d.seed*13);
     const lateral=wind*3+wobble*clamp(d.r-2,1,6)+(path?clamp((path.ax+path.dx*projection-d.x)*.8,-5,5):0);
     d.vx+=(lateral-d.vx)*lateralMix;d.x+=d.vx*dt;d.y+=d.vy*dt;
     if(ratio<.64&&d.vy<1){d.moving=false;d.vx=d.vy=0;}
     const travel=Math.hypot(d.x-d.px,d.y-d.py);
     if(travel>.1){
      // A thin wet film takes a little volume from the moving head. Existing wet
      // paths take less; the head can slow and pin again instead of sliding forever.
      // Coefficients are display scales, not calibrated material measurements.
      const speed=clamp(d.vy/100,0,1),contactWidth=2*d.r/Math.sqrt(Math.max(1,d.aspect)),waterWidth=contactWidth*(.18+.16*ease(speed));
      const film=Math.min(d.mass*.012,travel*waterWidth*scale*.035*(.65+.55*speed)*(path?.35:1));d.mass-=film;d.r=Math.cbrt(d.mass);depositedMass+=film;
      // The grid only finds nearby wet paths. Each segment belongs to one drop
      // and keeps real coordinates, so sharing a cell cannot connect two paths.
      const last=d.track,connected=last?.active&&Math.hypot(last.x-d.px,last.y-d.py)<.25;let t=connected&&last.length<14+waterWidth*2?last:null;
      if(!t){
       if(tracks.length>=256){const oldest=tracks.shift();unindexTrack(oldest);oldest.active=false;}
       const startWidth=connected?last.endWidth:waterWidth;
       t={owner:d.id,active:true,key:null,ax:d.px,ay:d.py,x:d.x,y:d.y,startWidth,endWidth:waterWidth,started:time-dt,updated:time,mass:0,seed:d.seed,length:0};tracks.push(t);d.track=t;
      }
      t.x=d.x;t.y=d.y;t.dx=d.x-t.ax;t.dy=d.y-t.ay;t.length+=travel;t.invLength=1/Math.max(1e-8,t.dx*t.dx+t.dy*t.dy);t.updated=time;t.until=time+TRACK_LIFE;t.endWidth=waterWidth;t.width=Math.max(t.startWidth,t.endWidth);t.mass+=film;indexTrack(t);
     }
    }else{d.vx=d.vy=0;}
    d.aspect+=(1+Math.min(.8,d.vy/120)-d.aspect)*shapeMix;
    if(d.y>height+MARGIN||d.x<-MARGIN||d.x>width+MARGIN||dry>32)d.dead=true;
    d.gx=Math.floor((d.x+MARGIN)/CELL);d.gy=Math.floor((d.y+MARGIN)/CELL);maxRadius=Math.max(maxRadius,d.r);maxTravel=Math.max(maxTravel,Math.abs(d.x-d.px),Math.abs(d.y-d.py));
   }
   // Local spatial hashing and an absolute candidate budget prevent all-pairs work.
   let usedBuckets=0;grid.clear();for(let i=0;i<drops.length;i++){const d=drops[i];if(d.dead)continue;const key=d.gy*cols+d.gx;let bucket=grid.get(key);if(!bucket){bucket=buckets[usedBuckets]||(buckets[usedBuckets]=[]);usedBuckets++;bucket.length=0;grid.set(key,bucket);}bucket.push(i);}
   outer:for(let i=0;i<drops.length;i++){
    const a=drops[i];if(a.dead||a.merge)continue;const gx=a.gx,gy=a.gy,reach=Math.max(1,Math.ceil((a.r+maxRadius+maxTravel)/CELL));
    contact:for(let y=Math.max(0,gy-reach);y<=gy+reach;y++)for(let x=Math.max(0,gx-reach);x<=Math.min(cols-1,gx+reach);x++)for(const j of grid.get(y*cols+x)||empty){
     if(j<=i)continue;if(checks>=1200)break outer;checks++;const b=drops[j];if(b.dead||b.merge)continue;
     const hit=contactTime(a,b);if(hit!==null){join(a,b,hit,dt);break contact;}
    }
   }
   totalChecks+=checks;let n=0;for(const d of drops)if(!d.dead)drops[n++]=d;drops.length=Math.min(n,limit);
   if(Math.floor((time-dt)/2)!==Math.floor(time/2)){let n=0;for(const t of tracks)if(t.until>=time)tracks[n++]=t;else{unindexTrack(t);t.active=false;}tracks.length=n;}
  }
  function clear(){clearTracks();drops.length=0;grid.clear();buckets.length=0;spawnCredit=0;dry=0;depositedMass=0;}
  return {drops,add,resize,step,clear,get tracks(){return tracks.values();},get active(){return drops.length>0||tracks.length>0;},get time(){return time;},get opacity(){return dry<6?1:clamp(1-(dry-6)/26,0,1);},snapshot:()=>({drops:drops.length,moving:drops.filter(d=>d.moving).length,merging:drops.filter(d=>d.merge).length,merges,spawned,candidateChecks:checks,totalCandidateChecks:totalChecks,gridCells:grid.size,wetCells:wet.size,trackSegments:tracks.length,depositedMass,limit,sizeScale:scale})};
 }
 function capUnionMass(a,b,d){
  if(d>=a+b)return a*a*a+b*b*b;if(d<=Math.abs(a-b))return Math.max(a*a*a,b*b*b);
  const sum=a+b,diff=a-b;return a*a*a+b*b*b-(sum-d)**2*(d*d+2*d*sum-3*diff*diff)/(16*d);
 }
 function mergeShape(drop,includeSvg=true){
  const m=drop.merge;if(!m)return null;const t=clamp(m.age/m.duration,0,1),collapse=t<.22?1-.1*Math.sqrt(t/.22):.9*(1-ease((t-.22)/.78));
  const distance=m.distance*collapse,unit=drop.r,a=m.ra/unit,b=m.rb/unit,d=distance/unit;let lo=1,hi=Math.cbrt(1/Math.max(a**3,b**3));
  for(let i=0;i<8;i++){const s=(lo+hi)/2;if(capUnionMass(a*s,b*s,d)<1)lo=s;else hi=s;}
  const volumeScale=(lo+hi)/2,ra=m.ra*volumeScale,rb=m.rb*volumeScale;
  const ax=m.ax*collapse,ay=m.ay*collapse,bx=m.bx*collapse,by=m.by*collapse;
  const extent=Math.max(Math.abs(ax)+ra,Math.abs(ay)+ra,Math.abs(bx)+rb,Math.abs(by)+rb,drop.r)*1.12;
  const scale=27/extent;
  // Only the 64px alpha mask is filtered. The live backdrop uses the existing
  // liquid-glass filter, outside this SVG, so no full-screen goo pass is created.
  const q=v=>Math.round(v*4)/4,values=[q(32+ax*scale),q(32+ay*scale),q(ra*scale),q(32+bx*scale),q(32+by*scale),q(rb*scale)];
  return {extent,key:values.join(','),values,volume:capUnionMass(ra,rb,distance),svg:includeSvg?'<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64"><defs><filter id="g" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="1.5"/><feColorMatrix values="1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 0 0 0 18 -8"/></filter></defs><g fill="white" filter="url(#g)"><circle cx="'+values[0]+'" cy="'+values[1]+'" r="'+values[2]+'"/><circle cx="'+values[3]+'" cy="'+values[4]+'" r="'+values[5]+'"/></g></svg>':null};
 }
 function createRenderer(canvas,parent,random=Math.random){
  const model=createModel(random),ctx=canvas.getContext('2d'),pool=[],assigned=new Map(),maskCache=new Map(),candidates=[],wanted=new Set(),trackGroups=Array.from({length:6},()=>[]);
  let width=0,height=0,ratio=1,lastAt=0,lastDraw=0,frames=0,steps=0,atlas=null,atlasKey='',maskBuilds=0,maskUpdates=0,maskSvg=null,lastCostMs=0,totalCpuMs=0,maxCpuMs=0;
  function svgNode(tag,attributes={}){const node=document.createElementNS(SVG_NS,tag);for(const [key,value]of Object.entries(attributes))node.setAttribute(key,value);return node;}
  function maskPool(cap){
   // Stable local SVG masks retain exactly the same 64px blur/alpha operation.
   // Updating six circle coordinates avoids encoding/decoding a fresh SVG image
   // for every coalescence frame, and bounds the browser's image resources too.
   maskSvg?.remove();maskCache.clear();const prefix='adk-rain-mask-'+(++maskSerial),defs=svgNode('defs'),filter=svgNode('filter',{id:prefix+'-goo',x:-13,y:-13,width:90,height:90,filterUnits:'userSpaceOnUse','color-interpolation-filters':'sRGB'});
   filter.appendChild(svgNode('feGaussianBlur',{stdDeviation:1.5}));filter.appendChild(svgNode('feColorMatrix',{values:'1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 0 0 0 18 -8'}));defs.appendChild(filter);
   maskSvg=svgNode('svg',{'aria-hidden':'true',width:0,height:0,focusable:'false'});maskSvg.style.cssText='position:absolute;width:0;height:0;overflow:hidden;pointer-events:none';maskSvg.appendChild(defs);parent.appendChild(maskSvg);
   for(let i=0;i<cap;i++){
    const id=prefix+'-'+i,mask=svgNode('mask',{id,maskUnits:'userSpaceOnUse',maskContentUnits:'userSpaceOnUse',x:0,y:0,width:64,height:64,'mask-type':'alpha'}),group=svgNode('g',{fill:'#fff',filter:'url(#'+prefix+'-goo)'}),circles=[svgNode('circle'),svgNode('circle')];
    for(const circle of circles)group.appendChild(circle);mask.appendChild(group);defs.appendChild(mask);maskCache.set(i,{url:'url("#'+id+'")',circles,key:''});maskBuilds++;
   }
  }
  function poolStart(reduced){
   const cap=reduced?6:18;if(pool.length===cap)return;
   for(const n of pool)n.remove();pool.length=0;assigned.clear();maskPool(cap);
   for(let i=0;i<cap;i++){const n=document.createElement('span');n.className='weather-window-drop';n.hidden=true;n.rainMaskEntry=maskCache.get(i);n.setAttribute('aria-hidden','true');parent.appendChild(n);pool.push(n);}
   window.ADKLiquidGlass?.setRainDrops?.(pool);
  }
  function resize(w,h){
   if(width===w&&height===h&&canvas.width)return;
   width=w;height=h;ratio=Math.min(1,1280/Math.max(1,w),720/Math.max(1,h));canvas.width=Math.max(1,Math.round(w*ratio));canvas.height=Math.max(1,Math.round(h*ratio));model.resize(w,h);
  }
  function sprites(sky,reduced){
   const light=reduced?null:window.ADKLiquidGlass?.paneLight?.();
   const daylight=Array.isArray(sky)?sky.reduce((a,b)=>a+b,0)>344:true;
   const offsetX=light?Math.round(light.offsetX*.24):-4,offsetY=light?Math.round(light.offsetY*.24):-5;
   const shine=light?Math.round(light.shine*16)/16:daylight?.72:.46;
   const key=[daylight,offsetX,offsetY,shine,light?.color].join(':');if(atlas&&atlasKey===key)return;
   const color=light?.color||'rgb(235 246 255)';
   if(!atlas)atlas=document.createElement('canvas');atlas.width=128;atlas.height=32;const c=atlas.getContext('2d');
   for(let i=0;i<4;i++){
    const x=i*32+16,y=16,cy=i<2?16:19;
    // Fade to clear before the silhouette. A bright final stop also floods
    // the stretched tip because the canvas extends that stop beyond the radius.
    const g=c.createRadialGradient(x-offsetX*.4,cy+5,1,x,cy,i<2?12:11);
    g.addColorStop(0,color.replace(')',' / '+(daylight?.42:.24)+')'));
    g.addColorStop(.27,'rgba(199,220,240,.09)');
    g.addColorStop(.48,'rgba(12,28,43,.19)');
    g.addColorStop(.69,'rgba(5,16,27,.29)');
    g.addColorStop(1,'rgba(5,16,27,0)');
    c.fillStyle=g;c.beginPath();
    if(i<2)c.ellipse(x,y,12-i*.9,12.6+i*.7,i?.21:-.12,0,Math.PI*2);
    else{
     c.moveTo(x,1);c.quadraticCurveTo(x+2,6,x+8,11);c.quadraticCurveTo(x+17,22,x+6,28);
     c.quadraticCurveTo(x,31,x-6,28);c.quadraticCurveTo(x-17,22,x-8,11);c.quadraticCurveTo(x-2,6,x,1);
    }
    c.fill();
    const hx=x+offsetX*.82,hy=cy+offsetY*.82;
    const reflection=c.createRadialGradient(hx,hy,0,hx,hy,4.5);
    reflection.addColorStop(0,color);
    reflection.addColorStop(.4,color.replace(')',' / .36)'));
    reflection.addColorStop(1,color.replace(')',' / 0)'));
    c.fillStyle=reflection;c.globalAlpha=Math.min(.96,.35+shine);c.fill();c.globalAlpha=1;
   }atlasKey=key;
  }
  function draw(input,now){
   const before=performance.now(),reduced=input.reduced===true,drops=model.drops;
   poolStart(reduced);sprites(input.sky,reduced);
   const lensBudget=Math.min(pool.length,Math.max(4,Math.round(width*height/115200*clamp(finite(input.workScale,1),.55,1))));
   candidates.length=0;wanted.clear();
   for(const drop of drops)if((drop.r>=3||drop.merge)&&drop.x+drop.r>0&&drop.x-drop.r<width&&drop.y+drop.r>0&&drop.y-drop.r<height)candidates.push(drop);
   candidates.sort((first,second)=>(second.merge?10000:0)+second.mass-((first.merge?10000:0)+first.mass));
   candidates.length=Math.min(candidates.length,lensBudget);
   for(const drop of candidates)wanted.add(drop.id);
   let changed=false;for(const [id,n]of assigned)if(!wanted.has(id)){n.hidden=true;n.style.removeProperty('mask-image');n.style.removeProperty('-webkit-mask-image');n.rainMask=null;assigned.delete(id);changed=true;}
   for(const d of candidates){
    let n=assigned.get(d.id),fresh=false;if(!n){n=pool.find(node=>node.hidden);if(!n)continue;assigned.set(d.id,n);n.style.transition='none';n.rainFresh=true;n.hidden=false;fresh=changed=true;}
    const animated=d.moving||!!d.merge;
    if(!fresh&&(n.rainFresh||n.rainAnimated!==animated)){n.style.transition=animated?'transform .05s linear,opacity .25s linear':'opacity .25s linear';n.style.willChange=animated?'transform':'auto';n.rainFresh=false;n.rainAnimated=animated;}
    // Subpixel growth of a pinned bead does not need a continuous compositor
    // animation. Moving drops and the coalescence shape retain full precision.
    const merge=mergeShape(d,false),radius=animated?d.r:Math.round(d.r*20)/20,extent=merge?merge.extent*32/27:radius,relax=d.merge?ease((d.merge.age/d.merge.duration-.5)*2):1,stretch=1+(d.aspect-1)*relax,sx=extent/32/Math.sqrt(stretch),sy=extent/32*stretch;
    const pull=merge||!animated?0:ease((stretch-1.06)/.48),profile=Math.round(pull*8);
    if(n.rainProfile!==profile){
     n.style.clipPath=slidingContours[profile];n.style.borderRadius=profile?'0':'50%';
     n.className=profile?'weather-window-drop is-sliding':'weather-window-drop';n.rainProfile=profile;
    }
    const tilt=profile?-Math.atan2(d.vx,Math.max(24,d.vy)):0;
    const transform='translate3d('+(d.x-32).toFixed(2)+'px,'+(d.y-32-sy*10*pull).toFixed(2)+'px,0) rotate('+tilt.toFixed(3)+'rad) scale('+sx.toFixed(4)+','+(sy*(1+.12*pull)).toFixed(4)+')',opacity=(model.opacity*ease(d.age/.8)*.88).toFixed(3);
    if(n.rainTransform!==transform){n.style.transform=transform;n.rainTransform=transform;}
    if(n.rainOpacity!==opacity){n.style.opacity=opacity;n.rainOpacity=opacity;}
    if(merge){const entry=n.rainMaskEntry;if(entry.key!==merge.key){for(let i=0;i<2;i++)for(let j=0;j<3;j++){const key=['cx','cy','r'][j],value=String(merge.values[i*3+j]);if(entry.circles[i].getAttribute(key)!==value)entry.circles[i].setAttribute(key,value);}entry.key=merge.key;maskUpdates++;}if(n.rainMask!==entry.url){n.style.maskImage=entry.url;n.style.webkitMaskImage=entry.url;n.rainMask=entry.url;}}
    else if(n.rainMask){n.style.removeProperty('mask-image');n.style.removeProperty('-webkit-mask-image');n.rainMask=null;}
    if(fresh)n.rainMask=merge?n.rainMask:null;
   }
   if(changed)window.ADKLiquidGlass?.refreshRainDrops?.();
   if(now-lastDraw<(reduced?100:66)){lastCostMs=performance.now()-before;return;}lastDraw=now;frames++;
   ctx.setTransform(ratio,0,0,ratio,0,0);ctx.clearRect(0,0,width,height);
   // The same bounded wet-path grid drives both subsequent drops and rendering.
   // Unlike a head-owned polyline, this film survives coalescence or the head
   // leaving the pane. Six opacity groups keep rendering at <=12 film draws.
   for(const group of trackGroups)group.length=0;
   for(const track of model.tracks){
    const fade=filmVisibility(model.time-track.updated),startFade=filmVisibility(model.time-track.started),length=Math.hypot(track.dx,track.dy);track.fade=fade;if(fade<.025||length<.1)continue;
    track.nx=track.dy/length;track.ny=-track.dx/length;
    track.drawStart=filmWidth(track.startWidth,startFade,track.ay,track.seed);
    track.drawEnd=track.updated===model.time?0:filmWidth(track.endWidth,fade,track.y,track.seed);
    trackGroups[Math.min(5,Math.floor(fade*6))].push(track);
   }
   ctx.lineCap='round';
   for(let i=0;i<trackGroups.length;i++){
    const group=trackGroups[i];if(!group.length)continue;ctx.globalAlpha=model.opacity*(i+.5)/6;ctx.beginPath();
    for(const t of group){const a=t.drawStart*.5,b=t.drawEnd*.5,m=(a+b)/2,mx=(t.ax+t.x)/2,my=(t.ay+t.y)/2;ctx.moveTo(t.ax+t.nx*a,t.ay+t.ny*a);ctx.quadraticCurveTo(mx+t.nx*m,my+t.ny*m,t.x+t.nx*b,t.y+t.ny*b);ctx.lineTo(t.x-t.nx*b,t.y-t.ny*b);ctx.quadraticCurveTo(mx-t.nx*m,my-t.ny*m,t.ax-t.nx*a,t.ay-t.ny*a);}
    ctx.fillStyle='rgba(7,22,33,.105)';ctx.fill();ctx.beginPath();
    // A filled edge scales with the water ribbon. A constant pixel stroke made
    // tiny and large trails look equally wide and exposed every segment joint.
    for(const t of group){const a=t.drawStart*.5,b=t.drawEnd*.5,ea=t.drawStart*.13,eb=t.drawEnd*.13,m=(a+b)/2,em=(ea+eb)/2,mx=(t.ax+t.x)/2,my=(t.ay+t.y)/2;ctx.moveTo(t.ax-t.nx*a,t.ay-t.ny*a);ctx.quadraticCurveTo(mx-t.nx*m,my-t.ny*m,t.x-t.nx*b,t.y-t.ny*b);ctx.lineTo(t.x-t.nx*(b-eb),t.y-t.ny*(b-eb));ctx.quadraticCurveTo(mx-t.nx*(m-em),my-t.ny*(m-em),t.ax-t.nx*(a-ea),t.ay-t.ny*(a-ea));}
    ctx.fillStyle='rgba(224,241,250,.36)';ctx.fill();
   }
   for(const t of model.tracks)if(t.fade>0&&t.mass>1&&(t.seed+t.ay*.023)%1>.68){
    const remnant=1-ease((model.time-t.started-1)/4),size=clamp(Math.cbrt(t.mass)*1.6,1.6,4.2)*remnant;
    if(size<.6)continue;
    ctx.globalAlpha=model.opacity*remnant*.85;
    ctx.drawImage(atlas,Math.floor(t.seed*2)*32,0,32,32,t.ax-size/2+t.startWidth*(t.seed-.5),t.ay-size/2,size,size*1.12);
   }
   for(const d of drops){
    ctx.globalAlpha=model.opacity*ease(d.age/.8);
    if(!assigned.has(d.id)){
     const pull=d.moving?ease((d.aspect-1.06)/.48):0,frame=Math.floor(d.seed*2)+(pull>.3?2:0);
     const w=d.r*2.6/Math.sqrt(d.aspect),h=d.r*2.6*d.aspect;
     ctx.drawImage(atlas,frame*32,0,32,32,d.x-w/2,d.y-h*(.5+.1*pull),w,h);
    }
   }ctx.globalAlpha=1;lastCostMs=performance.now()-before;
  }
  function render(input,now,w,h){
   const rain=input.kind==='rain'&&input.strength>0;
   if(!rain&&!model.active){if(canvas.width)release();return;}
   const elapsed=lastAt?clamp(now-lastAt,0,100):50;if(lastAt&&elapsed<(input.reduced?100:50))return;lastAt=now;
   const before=performance.now();resize(w,h);model.step(elapsed/1000,input);steps++;draw(input,now);lastCostMs=performance.now()-before;totalCpuMs+=lastCostMs;maxCpuMs=Math.max(maxCpuMs,lastCostMs);
  }
  function release(){model.clear();for(const n of pool)n.remove();pool.length=0;assigned.clear();maskSvg?.remove();maskSvg=null;maskCache.clear();candidates.length=0;wanted.clear();for(const group of trackGroups)group.length=0;window.ADKLiquidGlass?.setRainDrops?.([]);if(atlas)atlas.width=atlas.height=0;atlas=null;atlasKey='';canvas.width=canvas.height=0;width=height=0;lastAt=lastDraw=0;}
  return {model,render,release,snapshot:()=>({...model.snapshot(),canvasPixels:canvas.width*canvas.height,spriteBytes:atlas?128*32*4:0,lenses:assigned.size,lensPool:pool.length,maskCache:maskCache.size,maskBuilds,maskUpdates,frames,steps,lastCostMs,meanCpuMs:steps?totalCpuMs/steps:0,maxCpuMs})};
 }
 let renderer=null;
 const motion=typeof matchMedia==='function'?matchMedia('(prefers-reduced-motion: reduce)'):null;
 function render(canvas,parent,input,now,w,h){
  if(!canvas||!parent)return;if(!renderer&&!(input.kind==='rain'&&input.strength>0))return;
  if(!renderer)renderer=createRenderer(canvas,parent);
  renderer.render({...input,reduced:input.reduced||motion?.matches===true},now,w,h);
 }
 function release(){renderer?.release();renderer=null;}
 window.ADKWindowRain=Object.freeze({createModel,createRenderer,contactTime,capUnionMass,mergeShape,sizeScale:SIZE_SCALE,render,release,snapshot:()=>renderer?.snapshot()||{drops:0,merges:0,canvasPixels:0,spriteBytes:0,lenses:0,lensPool:0,maskCache:0,sizeScale:SIZE_SCALE}});
})();
