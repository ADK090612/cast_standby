import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';

const runtime=await readFile(new URL('../adk-liquid-glass.js',import.meta.url),'utf8');
const coreContext={window:{}};vm.runInNewContext(await readFile(new URL('../adk-liquid-glass-core.js',import.meta.url),'utf8'),coreContext);
const core=coreContext.window.ADKLiquidGlassCore;

test('overlapping pill geometry transitions suppress intermediate rebuilds and settle once, including cancellation',()=>{
  const attributes=new Set(),child={},pill={id:'dynamic-bottom-bar',contains:node=>node===pill||node===child,hasAttribute:key=>attributes.has(key),toggleAttribute(key,on){on?attributes.add(key):attributes.delete(key);}};
  let queued=0,settled=0;const image={};pill.getBoundingClientRect=()=>({width:200,height:50});
  const refs=new WeakMap();refs.set(pill,{entry:{source:image}});
  const c={pillMotion:new Map(),geometryTransitions:new Set(['width','padding-left','max-width']),document:{getElementById:()=>pill},queue:()=>queued++,surfaceEntries:refs,attr:(node,key,value)=>node[key]=value,geometry:new WeakMap(),window:{dispatchEvent:()=>settled++},Event:class{}};
  vm.createContext(c);vm.runInContext(runtime.slice(runtime.indexOf('    function pillTransition('),runtime.indexOf('    function surface(')),c);
  const event=(type,target,propertyName)=>c.pillTransition({type,target,propertyName});
  event('transitionrun',pill,'width');event('transitionrun',child,'max-width');
  assert.equal(queued,0);assert.ok(pill.hasAttribute('data-lg-resizing'));
  for(let frame=0;frame<120;frame++)c.resized([{target:pill,borderBoxSize:[{inlineSize:200+frame,blockSize:50}]}]);
  assert.equal(queued,0,'120 intermediate sizes must not schedule 120 optical rebuilds');
  assert.equal(image.width,319);assert.equal(image.height,50);assert.ok(c.geometry.has(pill),'the live filter viewport still follows every intermediate size');
  event('transitionend',pill,'width');assert.equal(settled,0);
  event('transitioncancel',child,'max-width');assert.equal(settled,1);assert.equal(queued,1);assert.equal(c.pillMotion.size,0);assert.equal(pill.hasAttribute('data-lg-resizing'),false);
  event('transitionend',child,'max-width');assert.equal(settled,1);
  c.resized([{target:{id:'simple-meal'}}]);assert.equal(queued,2,'other cards still react to content changes');
});

test('optical geometry images reuse repeated sizes and evict old sizes after sixteen entries',()=>{
  const code=runtime.slice(runtime.indexOf('    function normalImage('),runtime.indexOf('    function visible('));
  let built=0;const data={width:2,height:2,data:new Uint8ClampedArray(16),caustic:new Uint8ClampedArray(16)};
  const c={opticalImages:new Map(),mapsBuilt:0,core:{bezelDisplacement:()=>{built++;return data;}},ImageData:class{},document:{createElement:()=>({getContext:()=>({putImageData(){}}),toDataURL:()=>String(built)})}};
  vm.createContext(c);vm.runInContext(code,c);
  const first=c.normalImage(200,60,30,true);assert.equal(c.normalImage(200,60,30,true),first);assert.equal(built,1);
  for(let n=0;n<20;n++)c.normalImage(300+n,60,30,true);
  assert.equal(c.opticalImages.size,16);const count=built;c.normalImage(319,60,30,true);assert.equal(built,count);c.normalImage(200,60,30,true);assert.equal(built,count+1);
});

test('clear glass maps have bounded allocations, inward rays and reflections derived from full curved surfaces',()=>{
  for(const [width,height,radius] of [[320,54,27],[440,300,20],[160,210,15],[900,64,32],[4000,2000,24]]){
    const m=core.bezelDisplacement(width,height,radius);assert.ok(m.width<=256&&m.height<=256);assert.equal(m.caustic.length,m.data.length);
    const cy=Math.floor(m.height/2),index=x=>(cy*m.width+x)*4;
    assert.equal(m.data[index(0)],128);assert.equal(m.data[index(m.width-1)],128);assert.ok(Array.from({length:Math.floor(m.width/2)},(_,x)=>m.data[index(x)]).some(value=>value>128));
    const edge=m.caustic[index(0)+3],middle=m.caustic[index(Math.floor(m.width/2))+3];
    assert.ok(middle>0,'curvature extends through the dome centre');for(let i=3;i<m.caustic.length;i+=4)assert.ok(m.caustic[i]<=141,'reflection remains a translucent colour filter');assert.equal(edge,0);
  }
});

test('panel optical depth grows with size without changing tint, disabling controls or allocation limits',()=>{
  const pill=core.clearMaterial({},'pill'),small=core.panelMaterial({},180,100),meal=core.panelMaterial({},440,300),transit=core.panelMaterial({},440,420);
  assert.equal(small.scale,pill.scale);assert.ok(meal.scale>pill.scale*2.5);assert.ok(transit.scale>=meal.scale);assert.equal(meal.cover,pill.cover);assert.equal(transit.cover,pill.cover);assert.ok(meal.blur<pill.blur);
  let previous=-1;for(let distortion=0;distortion<=100;distortion++){const m=core.panelMaterial({distortion},440,300);assert.ok(m.scale>=previous&&m.scale<=96);previous=m.scale;}
  assert.equal(core.panelMaterial({distortion:0},440,300).scale,0);
  const reduced=core.panelMaterial({distortion:100},440,300,true);assert.equal(reduced.scale,0);assert.equal(reduced.blur,0);
  assert.ok(core.panelMaterial({},NaN,Infinity).scale<=96);
});

test('arched glyph volumes bend through stroke interiors while preserving holes and bounded geometry',()=>{
  const w=15,h=21,rgba=new Uint8ClampedArray(w*h*4);for(let y=2;y<19;y++)for(let x=4;x<11;x++)rgba[(y*w+x)*4+3]=255;
  const m=core.glyphVolume(rgba,w,h),at=x=>(10*w+x)*4;
  assert.ok(m.normal[at(4)]>128);assert.ok(m.normal[at(5)]>128,'the inner stroke must have a curved normal, not only a thin edge');assert.equal(m.normal[at(7)],128);assert.ok(m.normal[at(9)]<128);
  assert.ok(m.volume[at(7)+3]>m.volume[at(5)+3]);assert.equal(m.volume[at(0)+3],0);assert.equal(m.normal[at(0)],128);
  rgba[at(7)+3]=0;const hole=core.glyphVolume(rgba,w,h);assert.equal(hole.volume[at(7)+3],0);
  assert.throws(()=>core.glyphVolume(rgba,385,h),/Invalid glyph/);
});

test('dispersion follows the SCHOTT refractive-index curve and blue bends more than red',()=>{
  assert.ok(Math.abs(core.glassIndex(587.5618)-1.5168)<.00001);
  assert.ok(core.glassIndex(450)>core.glassIndex(550));assert.ok(core.glassIndex(550)>core.glassIndex(650));
  const water=core.spectralRefraction(40,1.333),glass=core.spectralRefraction(40,1.52);
  for(const value of [water,glass]){assert.ok(value.scales[0]<value.scales[1]&&value.scales[1]<value.scales[2]);assert.ok(value.indices[0]<value.indices[1]&&value.indices[1]<value.indices[2]);}
  assert.ok(glass.scales[1]>water.scales[1]);assert.ok(glass.scales[2]-glass.scales[0]>water.scales[2]-water.scales[0]);
  for(const value of [water,glass]){const physical=value.indices.map(n=>40*(1-1/n)/(1-1/1.333));assert.ok(Math.abs(value.scales[1]-physical[1])<1e-10,'central bending stays unchanged');assert.ok(Math.abs((value.scales[2]-value.scales[0])/(physical[2]-physical[0])-4)<1e-10,'colour separation is four times wider');}
  for(const value of [core.spectralRefraction(0,1.52),core.spectralRefraction(40,1)])assert.deepEqual(Array.from(value.scales),[0,0,0]);
  assert.ok(core.spectralRefraction(NaN,Infinity).scales.every(Number.isFinite));
});

test('different stroke widths keep rounded crests instead of inheriting a pointed global bevel',()=>{
  const w=47,h=39,rgba=new Uint8ClampedArray(w*h*4);
  for(let y=2;y<h-2;y++)for(let x=0;x<w;x++)if(x>=3&&x<=9||x>=21&&x<=41)rgba[(y*w+x)*4+3]=255;
  const m=core.glyphVolume(rgba,w,h),height=x=>m.volume[(19*w+x)*4+3];
  for(const centre of [6,31]){
    const crest=height(centre),near=height(centre-1),next=height(centre-2);
    assert.ok(crest>=near&&near>next);assert.ok(crest-near<(near-next)*.65,'the slope must ease to zero at the crest of each stroke width');
  }
});

test('the secondary reflection moves against the scene and fades at both sides of the bezel',()=>{
  const {width,height,rim}=core.bezelDisplacement(176,176,38);
  const at=x=>4*(Math.floor(height/2)*width+x);
  const source=x=>(x+.5)*176/width+(rim.data[at(x)]/255-.5)*rim.band*4;
  assert.equal(rim.band,16);
  assert.ok(source(4)>source(10)+7);
  assert.equal(rim.data[at(4)]+rim.data[at(width-5)],256);
  assert.ok(rim.data[at(4)+2]>245&&rim.data[at(0)+2]<25);
  assert.equal(rim.data[at(width/2)+2],0);
  assert.equal(rim.data[2],0);
  assert.equal(core.bezelDisplacement(16,16,5).rim,null);
  assert.equal(core.displacement(176,176,38).rim,undefined);
});

test('subpixel dispersion coalesces to one live sample and visible dispersion reuses three wavelength samples',()=>{
  class Node{constructor(tag){this.tagName=tag;this.attributes={};this.children=[];}getAttribute(k){return this.attributes[k]??null;}setAttribute(k,v){this.attributes[k]=String(v);}append(...nodes){for(const n of nodes){n.remove();n.parent=this;this.children.push(n);}}remove(){if(this.parent)this.parent.children=this.parent.children.filter(n=>n!==this);this.parent=null;}}
  const defs=new Node('defs'),filters=new Map(),c={core,prefs:{distortion:38},filters,defs,sequence:0,definitions(){},svgNode:(tag,attrs={})=>{const n=new Node(tag);for(const [k,v] of Object.entries(attrs))n.setAttribute(k,v);return n;},attr:(n,k,v)=>n.setAttribute(k,v)};
  vm.createContext(c);vm.runInContext(runtime.slice(runtime.indexOf('    function tuneFilter('),runtime.indexOf('    function specularFilter(')),c);
  const small=c.makeFilter('faint',220,54,'normal',4);assert.equal(small.bends.length,1);
  const rimmed=c.makeFilter('bezel:176',176,176,'normal',38,1,{band:16,image:'rim'});
  assert.equal(rimmed.filter.children.at(-1).getAttribute('in2'),'transmitted');
  c.prefs.dispersion=0;c.tuneFilter(rimmed,38);
  assert.equal(rimmed.filter.children.at(-1).getAttribute('in2'),'green');
  c.tuneFilter(rimmed,0);assert.equal(rimmed.filter.children.length,3);
  c.prefs.dispersion=50;c.tuneFilter(rimmed,38);
  assert.equal(rimmed.filter.children.at(-1),rimmed.rim.over);
  const preview=c.makeFilter('preview:176',176,176,'normal',38,1,{band:16,image:'rim'});
  c.setWeatherLoad(true);
  assert.equal(preview.filter.children.at(-1),preview.rim.over);
  assert.equal(rimmed.filter.children.at(-1),rimmed.channels.at(-1));
  c.setWeatherLoad(false);
  assert.equal(rimmed.filter.children.at(-1),rimmed.rim.over);
  const pill=c.makeFilter('pill',220,54,'normal',23.56);assert.equal(pill.bends.length,3,'normal-size pills now show the stronger dispersion');
  const signal=c.makeFilter('signal-pill',220,54,'normal',23.56,3),clock=c.makeFilter('clock-time',220,54,'normal',23.56);
  const clockBend=clock.bend.getAttribute('scale'),signalBend=signal.bend.getAttribute('scale');
  c.prefs.clockGlass={distortion:88,dispersion:0};c.tuneFilter(clock,23.56);c.tuneFilter(signal,23.56);
  assert.equal(clock.bends.length,1);assert.notEqual(clock.bend.getAttribute('scale'),clockBend);
  assert.equal(signal.bends.length,3);assert.equal(signal.bend.getAttribute('scale'),signalBend);
  c.prefs.clockGlass={distortion:38,dispersion:50};c.tuneFilter(clock,23.56);
  assert.equal(clock.bends.length,3);assert.equal(clock.bend.getAttribute('scale'),clockBend);
  const spread=entry=>Number(entry.blue.getAttribute('scale'))-Number(entry.red.getAttribute('scale'));
  for(const [entry,multiplier] of [[signal,3],[clock,12]]){assert.equal(entry.bend.getAttribute('scale'),pill.bend.getAttribute('scale'),'central refraction remains unchanged');assert.ok(Math.abs(spread(entry)/spread(pill)-multiplier)<.001,'clock and notification dispersion use their separate strengths');assert.equal(entry.bends.length,pill.bends.length,'dispersion strength adds no ray samples');}
  assert.ok(Math.abs(spread(clock)/spread(signal)-4)<.001,'clock colour separation is boosted independently of the unchanged notification strength');
  const signalChannels=signal.channels;c.tuneFilter(signal,23.56,1);assert.equal(signal.bend.getAttribute('scale'),pill.bend.getAttribute('scale'));assert.equal(spread(signal),spread(pill));c.tuneFilter(signal,23.56,3);assert.equal(signal.channels,signalChannels,'strength changes reuse the channel nodes');
  const smallSignal=c.makeFilter('signal-small',90,24,'normal',3,3);assert.equal(smallSignal.bends.length,3,'small notification pills also retain the boosted colour separation');c.tuneFilter(smallSignal,0);assert.equal(smallSignal.bends.length,1);
  const date=c.makeFilter('clock-simple-weather-date',110,22,'normal',3);assert.equal(date.bends.length,3,'small glyphs retain wavelength sampling below the surface area and separation thresholds');
  c.tuneFilter(date,0);assert.equal(date.bends.length,1,'zero distortion still disables colour separation');
  const large=c.makeFilter('panel',440,300,'normal',80);assert.equal(large.bends.length,3);const channels=large.channels;
  assert.ok(large.bends.every(n=>n.getAttribute('in')==='SourceGraphic'));assert.ok(Number(large.red.getAttribute('scale'))<Number(large.bend.getAttribute('scale')));assert.ok(Number(large.blue.getAttribute('scale'))>Number(large.bend.getAttribute('scale')));
  c.tuneFilter(large,4);assert.equal(large.bends.length,1);assert.equal(large.filter.children.length,3);
  c.tuneFilter(large,80);assert.equal(large.bends.length,3);assert.equal(large.channels,channels,'changing strength reuses the bounded channel nodes');
  c.tuneFilter(large,0);assert.equal(large.bends.length,1);assert.equal(Number(large.bend.getAttribute('scale')),0);
  c.tuneFilter(signal,23.56,3);const normalSpread=spread(signal),central=signal.bend.getAttribute('scale'),keptChannels=signal.channels;
  c.prefs.dispersion=0;c.tuneFilter(signal,23.56,3);assert.equal(signal.bends.length,1);assert.equal(signal.bend.getAttribute('scale'),central,'zero colour separation preserves refraction');
  c.prefs.dispersion=100;c.tuneFilter(signal,23.56,3);assert.equal(signal.bends.length,3);assert.equal(signal.channels,keptChannels);assert.ok(Math.abs(spread(signal)/normalSpread-2)<.001);assert.equal(signal.bend.getAttribute('scale'),central);
  c.prefs.dispersion=50;c.tuneFilter(signal,23.56,3);assert.ok(Math.abs(spread(signal)-normalSpread)<.001,'the default retains the existing appearance');
});

test('glyph optics keep white frost legible and constrain bending to each font size',()=>{
  const time=core.glyphMaterial({},80),date=core.glyphMaterial({},14,true);assert.ok(time.scale>38*.19*2.2*1.6);assert.ok(time.scale<=80*.46);assert.ok(date.scale>14*.32);assert.ok(date.scale<=14*.46);assert.ok(date.cover>=.68);
  assert.equal(core.glyphMaterial({distortion:0},80).scale,0);assert.equal(core.glyphMaterial({transparency:0},80).cover,1);
});

test('clock opacity changes only face tint while cached glyph refraction and reflections remain full strength',()=>{
  for(const [id,fontSize,width,height] of [['simple-weather-time',80,200,100],['weather-modern-seconds',20,35,25],['current-date',16,110,20]]){
    const style={fontFamily:'Pretendard',fontSize:fontSize+'px',fontWeight:'800',fontStyle:'normal',letterSpacing:'normal'},owner={dataset:{lgColorMode:'auto'},opacity:'1'},attributes=new Map();
    const node={id,textContent:'08:36',closest:()=>owner,setAttribute:(k,v)=>attributes.set(k,v),hasAttribute:k=>attributes.has(k)},rect={left:20,top:30,width,height},w=width+6,h=height+6;
    let writes=0,materialCalls=0;
    const css=()=>new Proxy({values:new Map(),setProperty(k,v){writes++;this.values.set(k,v);}},{set(object,key,value){writes++;object[key]=value;return true;}}),entry={key:'clock-'+id,normal:'cached-normal',mask:'cached-glyph',heightMask:'cached-volume',fill:{style:css()},specular:{style:css(),hidden:false},layer:{style:css(),hidden:false},signature:['08:36',w,h,style.fontFamily,style.fontSize,style.fontWeight,style.fontStyle,style.letterSpacing,1,true].join('|')};
    const scales=[],c={core:{...core,glyphMaterial(...args){materialCalls++;return core.glyphMaterial(...args);}},prefs:core.preferences(),clocks:new Map([[node,entry]]),reduced:()=>false,maskSupported:true,svgBackdrops:true,visible:()=>true,devicePixelRatio:1,geometry:new WeakMap(),getComputedStyle:e=>e===owner?{opacity:owner.opacity}:style,document:{createRange:()=>({selectNodeContents(){},getBoundingClientRect:()=>rect}),createElement(){throw Error('Opacity must not rebuild the cached glyph');}},makeFilter:(key,fw,fh,normal,scale)=>{assert.equal(normal,'cached-normal');scales.push(scale);return {id:'same-lens'};},specularFilter:()=>({key:'same-reflection',id:'same-gloss'})};
    vm.createContext(c);vm.runInContext(runtime.slice(runtime.indexOf('    function clock('),runtime.indexOf('    function syncControls(')),c);
    const cover=core.glyphMaterial({},fontSize,id.includes('date')).cover;
    for(const opacity of [1,.5,.2]){owner.opacity=String(opacity);c.clock(node,new Set());assert.equal(entry.layer.style.opacity,'1');assert.ok(Math.abs(Number(entry.fill.style.values.get('--lg-clock-cover'))-cover*opacity)<1e-10);assert.equal(entry.fill.style.values.get('--lg-clock-optics'),'url("#same-lens") blur(.45px) saturate(1.12)');assert.equal(entry.specular.style.filter,'url("#same-gloss")');assert.equal(entry.specular.hidden,false);}
    assert.ok(scales.every(scale=>scale===scales[0]));assert.equal(entry.normal,'cached-normal');assert.ok(attributes.has('data-lg-clock-source'));
    const previousWrites=writes;for(let tick=0;tick<60;tick++)c.clock(node,new Set());
    assert.equal(writes,previousWrites,'unchanged clock passes must not rewrite styles');assert.equal(materialCalls,1);
    rect.left+=10;c.clock(node,new Set());assert.equal(entry.layer.style.left,rect.left-3+'px','position changes remain live');
    c.prefs=core.preferences({distortion:10});c.clock(node,new Set());assert.equal(materialCalls,2);assert.ok(scales.at(-1)<scales[0],'changing optical settings invalidates the material');
  }
});

test('unchanged lens and reflection images reuse metadata without reading SVG attributes or copying filter objects',()=>{
  class Node{constructor(tag){this.tagName=tag;this.attributes={};this.children=[];this.style={};}getAttribute(k){return this.attributes[k]??null;}setAttribute(k,v){this.attributes[k]=String(v);}append(...nodes){for(const n of nodes){n.remove();n.parent=this;this.children.push(n);}}remove(){if(this.parent)this.parent.children=this.parent.children.filter(n=>n!==this);this.parent=null;}}
  let updates=0;const defs=new Node('defs'),c={core,prefs:{distortion:38},filters:new Map(),defs,sequence:0,definitions(){},svgNode:(tag,values={})=>{const n=new Node(tag);for(const [k,v]of Object.entries(values))n.setAttribute(k,v);return n;},attr:(node,key,value)=>{updates++;node.setAttribute(key,value);}};
  vm.createContext(c);vm.runInContext(runtime.slice(runtime.indexOf('    function tuneFilter('),runtime.indexOf('    function animateNumber(')),c);
  const entry={key:'clock-date',mask:'mask-1',heightMask:'height-1',volumeDepth:1.52},lens=c.makeFilter(entry.key,135,25,'normal-1',7.36),gloss=c.specularFilter(entry,135,25);updates=0;
  for(let tick=0;tick<500;tick++){assert.equal(c.makeFilter(entry.key,135,25,'normal-1',7.36),lens);assert.equal(c.specularFilter(entry,135,25),gloss);}
  assert.equal(updates,0);
  entry.mask='mask-2';entry.heightMask='height-2';entry.volumeDepth=2;c.makeFilter(entry.key,140,26,'normal-2',9);c.specularFilter(entry,140,26);
  assert.equal(lens.source.getAttribute('href'),'normal-2');assert.equal(gloss.source.getAttribute('href'),'mask-2');assert.equal(gloss.heightSource.getAttribute('href'),'height-2');assert.equal(gloss.shine.getAttribute('surfaceScale'),'2');assert.equal(gloss.heightSource.getAttribute('width'),'140');
});

test('discarded light samples skip colour work while accepted directions, colours and cadence remain unchanged',()=>{
  let now=0,environmentCalls=0,frames=0;const c={settingsScope:false,eligible:()=>true,reduced:()=>false,light:null,lastLightAt:0,performance:{now:()=>now},core:{environment(...args){environmentCalls++;return core.environment(...args);}},requestFrame:()=>frames++};
  vm.createContext(c);vm.runInContext(runtime.slice(runtime.indexOf('    function setLight('),runtime.indexOf('    function observeContent(')),c);
  const sample={kind:'sun',x:642,y:198,strength:.9,color:[228,240,248],skyColor:[139,191,226],environment:{sky:[139,191,226],brightness:1,weather:'none'}};
  c.setLight(sample);const first=JSON.stringify(c.light);assert.equal(frames,1);assert.equal(environmentCalls,1);
  for(let i=1;i<250;i++){now=i;c.setLight({...sample,x:i,y:i});}
  assert.equal(environmentCalls,1);assert.equal(frames,1);assert.equal(JSON.stringify(c.light),first);
  now=250;c.setLight(sample);assert.equal(frames,1,'an equal quantized sample does not request a frame');
  c.setLight({...sample,x:654});assert.equal(frames,2);assert.equal(c.light.x,654);assert.equal(c.light.color,'rgb(228 240 248)');assert.equal(c.light.environment.tint,core.environment(sample.environment).tint);
  now=500;c.setLight({...sample,x:654,skyColor:[140,191,226]});assert.equal(frames,3,'an actual sky-colour change still reaches the material');
});

test('painted fog changes refresh clock tint even when the sun and raw sky are unchanged',()=>{
 let now=0,revision=1,frames=0;const c={settingsScope:false,eligible:()=>true,reduced:()=>false,light:null,lastLightAt:0,performance:{now:()=>now},core,window:{ADKWeatherAtmosphere:{backdropRevision:()=>revision}},requestFrame:()=>frames++};
 vm.createContext(c);vm.runInContext(runtime.slice(runtime.indexOf('    function setLight('),runtime.indexOf('    function observeContent(')),c);
 const sample={kind:'sun',x:640,y:200,strength:.6,skyColor:[140,190,220],environment:{sky:[140,190,220]}};
 c.setLight(sample);assert.equal(frames,1);now=300;c.setLight(sample);assert.equal(frames,1);
 revision++;c.setLight(sample);assert.equal(frames,2);assert.equal(c.light.backdropRevision,2);
 now=350;revision++;c.setLight(sample);assert.equal(frames,2,'fog changes retain the existing update throttle');
 now=600;c.setLight(sample);assert.equal(frames,3);
});

test('adaptive clock tint updates only its colour mix while keeping optics and reflection filters intact',()=>{
 let background=[235,238,240],writes=0;const values=new Map(),layer={hidden:false,style:{setProperty(k,v){values.set(k,v);writes++;}}},entry={layer,key:'clock-date'},rect={x:10,y:100,width:220,height:30};
 const c={settingsScope:false,eligible:()=>true,reduced:()=>false,light:{kind:'sun',x:500,y:200,strength:.6,color:'#fff',backgroundSky:[140,190,220]},surfaces:[],rainDrops:[],clocks:new Map([[{},entry]]),geometry:new Map([[layer,rect]]),filters:new Map(),svg:null,core,innerHeight:720,lightUpdates:0,window:{ADKWeatherAtmosphere:{sampleBackground:()=>background}}};
 // The surface pass is independent; isolate the clock pass to count colour writes.
 layer.matches=()=>false;layer.style.getPropertyValue=k=>values.get(k)||'';
 vm.createContext(c);vm.runInContext(runtime.slice(runtime.indexOf('    function applyLighting('),runtime.indexOf('    function setLight(')),c);
 c.applyLighting();assert.equal(values.get('--lg-clock-darken'),'1.00');
 const first=writes;for(let i=0;i<10;i++)c.applyLighting();assert.equal(writes,first);
 background=[140,190,220];c.applyLighting();assert.equal(values.get('--lg-clock-darken'),'0.00');assert.equal(writes,first+1);
 assert.equal(entry.normal,undefined);assert.equal(c.filters.size,0,'tint does not build or replace optical filters');
});

test('time and year-month-day share the same tint target across mixed backgrounds, including auxiliary clocks',()=>{
 const owners=[{id:'simple-weather-clock'},{id:'meal-aux-clock'}],clocks=new Map(),geometry=new Map();
 const entries=[];for(let group=0;group<2;group++)for(let part=0;part<2;part++){
  const node={closest:()=>owners[group]},values=new Map(),layer={hidden:false,matches:()=>false,style:{getPropertyValue:k=>values.get(k)||'',setProperty:(k,v)=>values.set(k,v)}};
  const entry={layer,key:'clock-'+group+'-'+part,values};clocks.set(node,entry);geometry.set(layer,{x:0,y:part?220:100,width:200,height:30});entries.push(entry);
 }
 let bright=true;const c={settingsScope:false,eligible:()=>true,reduced:()=>false,light:{kind:'sun',x:500,y:200,strength:.6,color:'#fff',backgroundSky:[140,190,220]},surfaces:[],rainDrops:[],clocks,geometry,filters:new Map(),svg:null,core,innerHeight:720,lightUpdates:0,window:{ADKWeatherAtmosphere:{sampleBackground:(base,y)=>bright&&y>.25?[235,238,240]:base}}};
 vm.createContext(c);vm.runInContext(runtime.slice(runtime.indexOf('    function applyLighting('),runtime.indexOf('    function setLight(')),c);
 c.applyLighting();for(const entry of entries)assert.equal(entry.values.get('--lg-clock-darken'),'1.00');
 bright=false;c.applyLighting();for(const entry of entries)assert.equal(entry.values.get('--lg-clock-darken'),'0.00');
 assert.match(runtime,/const clockSelector=[^;]*\.aux-time,\.aux-date/);assert.match(runtime,/isDate=node\.id\.includes\('date'\)\|\|node\.classList\?\.contains\('aux-date'\)/);
});

test('clear material preserves reduced-effects and explicit off endpoints without changing the clock material',()=>{
  for(const kind of ['card','pill']){
    let previous=2;for(let transparency=0;transparency<=100;transparency++){const m=core.clearMaterial({transparency},kind);assert.ok(m.cover<=previous&&m.cover>=0);previous=m.cover;}
    assert.equal(core.clearMaterial({transparency:0},kind).cover,1);assert.equal(core.clearMaterial({distortion:0},kind).scale,0);
    const reduced=core.clearMaterial({distortion:100},kind,true);assert.equal(reduced.scale,0);assert.equal(reduced.blur,0);
  }
  assert.equal(core.material({},'clock').scale,38*.19);
});

test('rain-only updates coalesce without relighting every card or losing simultaneous light changes',()=>{
 const pending=[];
 let rain=0,lights=0;
 const context={prefs:{enabled:true},eligible:()=>true,settingsScope:false,frame:null,needsPaint:false,needsRainPaint:false,
  requestAnimationFrame:callback=>pending.push(callback),applyLighting:()=>lights++,paintRainDrops:()=>rain++};
 const schedule=runtime.slice(runtime.indexOf('    let needsLighting='),runtime.indexOf('    function queue()'));
 const refresh=runtime.slice(runtime.indexOf('    function refreshRainDrops('),runtime.indexOf('    let paneLight='));
 vm.runInNewContext(schedule+refresh,context);
 for(let update=0;update<100;update++)context.refreshRainDrops();
 assert.equal(pending.length,1);pending.shift()();assert.equal(rain,1);assert.equal(lights,0);
 context.refreshRainDrops();context.requestFrame(false);context.refreshRainDrops();
 assert.equal(pending.length,1);pending.shift()();assert.equal(rain,2);assert.equal(lights,1);
 context.refreshRainDrops(true);pending.shift()();assert.equal(lights,2);
});

test('rain lens registration refreshes only the rain materials and releases their filter without disturbing UI filters',()=>{
 let refreshes=0,removed=0;const clockFilter={},rainFilter={filter:{remove:()=>removed++}},rainDrops=new Set(),c={rainDrops,geometry:new WeakMap(),filters:new Map([['clock-time',clockFilter],['window-drop:64:64:32',rainFilter]]),refreshRainDrops:()=>refreshes++};
 const nodes=Array.from({length:18},()=>({style:{removeProperty(){}}}));vm.createContext(c);vm.runInContext(runtime.slice(runtime.indexOf('    function setRainDrops('),runtime.indexOf('    function sync(){')),c);
 c.setRainDrops(nodes);assert.equal(refreshes,1);assert.equal(rainDrops.size,18);c.setRainDrops(nodes);assert.equal(refreshes,1);
 c.setRainDrops([]);assert.equal(refreshes,2);assert.equal(removed,1);assert.equal(c.filters.get('clock-time'),clockFilter);assert.equal(rainDrops.size,0);
});

test('pooled rain domes share one unchanged optical filter without synchronous layout reads or repeated style writes',()=>{
 let writes=0,maps=0,builds=0;const filters=new Map(),nodes=Array.from({length:18},()=>{
  const values=new Map();return {hidden:false,get offsetWidth(){throw Error('synchronous layout read');},getBoundingClientRect(){throw Error('transformed geometry read');},style:{getPropertyValue:k=>values.get(k)||'',setProperty(k,v){writes++;values.set(k,v);},removeProperty:k=>values.delete(k)}};
 });
 const c={reduced:()=>false,core,prefs:core.preferences(),rainDrops:new Set(nodes),svgBackdrops:true,filters,normalImage(w,h,r,bezel){maps++;assert.deepEqual([w,h,r,bezel],[64,64,32,'water']);return {normal:'shared-dome'};},makeFilter(key,w,h,image,scale){builds++;const entry={id:'rain',scale};filters.set(key,entry);return entry;},tuneFilter(entry,scale){assert.equal(entry.scale,scale);}};
 vm.createContext(c);vm.runInContext(runtime.slice(runtime.indexOf('    function rainSurfaces('),runtime.indexOf('    function clearClock(')),c);
 const used=new Set();c.rainSurfaces(used);assert.equal(used.size,1);assert.equal(builds,1);assert.equal(maps,1);assert.equal(writes,18);
 for(let i=0;i<100;i++)c.rainSurfaces(new Set());assert.equal(builds,1);assert.equal(maps,1);assert.equal(writes,18);
 nodes[0].hidden=true;c.rainSurfaces(new Set());nodes[0].hidden=false;c.rainSurfaces(new Set());assert.equal(writes,19);
});

test('water-cap optics refract through the interior, stay symmetric and neutral outside, and vanish at equal indices',()=>{
 const map=core.dropletDisplacement(64,64),at=(m,x,y)=>m.data[(y*m.width+x)*4],neutral=core.dropletDisplacement(64,64,1);
 assert.equal(map.data.length,64*64*4);assert.ok(at(map,47,31)<110);assert.ok(at(map,16,31)>145);assert.equal(at(map,0,0),128);
 for(let y=0;y<64;y++)for(let x=0;x<64;x++){assert.ok(Math.abs(at(map,x,y)+at(map,63-x,y)-256)<=1);assert.equal(at(neutral,x,y),128);}
 const large=core.dropletDisplacement(3840,2160);assert.ok(large.width*large.height<=4096);
 for(const dims of [[Infinity,-1],[NaN,0]]){const bounded=core.dropletDisplacement(...dims);assert.ok(bounded.width>=2&&bounded.height>=2&&bounded.data.length<=64*64*4);}
});
