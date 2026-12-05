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

test('clear glass maps have bounded allocations, inward lens edges and a coloured-light mask focused inside the bending shoulder',()=>{
  for(const [width,height,radius] of [[320,54,27],[440,300,20],[160,210,15],[900,64,32],[4000,2000,24]]){
    const m=core.bezelDisplacement(width,height,radius);assert.ok(m.width<=256&&m.height<=256);assert.equal(m.caustic.length,m.data.length);
    const cy=Math.floor(m.height/2),index=x=>(cy*m.width+x)*4;
    assert.ok(m.data[index(0)]>128);assert.ok(m.data[index(m.width-1)]<128);
    const edge=m.caustic[index(0)+3],middle=m.caustic[index(Math.floor(m.width/2))+3];
    assert.equal(middle,0);const shoulderPeak=Math.max(...Array.from({length:Math.ceil(m.width/4)},(_,x)=>m.caustic[index(x)+3]));assert.ok(shoulderPeak>0);if(width<=500)assert.ok(shoulderPeak>edge);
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

test('subpixel dispersion coalesces to one live sample and visible dispersion reuses three wavelength samples',()=>{
  class Node{constructor(tag){this.tagName=tag;this.attributes={};this.children=[];}getAttribute(k){return this.attributes[k]??null;}setAttribute(k,v){this.attributes[k]=String(v);}append(...nodes){for(const n of nodes){n.remove();n.parent=this;this.children.push(n);}}remove(){if(this.parent)this.parent.children=this.parent.children.filter(n=>n!==this);this.parent=null;}}
  const defs=new Node('defs'),filters=new Map(),c={core,prefs:{distortion:38},filters,defs,sequence:0,definitions(){},svgNode:(tag,attrs={})=>{const n=new Node(tag);for(const [k,v] of Object.entries(attrs))n.setAttribute(k,v);return n;},attr:(n,k,v)=>n.setAttribute(k,v)};
  vm.createContext(c);vm.runInContext(runtime.slice(runtime.indexOf('    function tuneFilter('),runtime.indexOf('    function specularFilter(')),c);
  const small=c.makeFilter('faint',220,54,'normal',4);assert.equal(small.bends.length,1);
  const pill=c.makeFilter('pill',220,54,'normal',23.56);assert.equal(pill.bends.length,3,'normal-size pills now show the stronger dispersion');
  const signal=c.makeFilter('signal-pill',220,54,'normal',23.56,3),clock=c.makeFilter('clock-time',220,54,'normal',23.56);
  const spread=entry=>Number(entry.blue.getAttribute('scale'))-Number(entry.red.getAttribute('scale'));
  for(const [entry,multiplier] of [[signal,3],[clock,9]]){assert.equal(entry.bend.getAttribute('scale'),pill.bend.getAttribute('scale'),'central refraction remains unchanged');assert.ok(Math.abs(spread(entry)/spread(pill)-multiplier)<.001,'clock and notification dispersion use their separate strengths');assert.equal(entry.filter.children.length,pill.filter.children.length,'the boost adds no rendering passes');}
  assert.ok(Math.abs(spread(clock)/spread(signal)-3)<.001,'clock colour separation is three times the unchanged notification strength');
  const signalChannels=signal.channels;c.tuneFilter(signal,23.56,1);assert.equal(signal.bend.getAttribute('scale'),pill.bend.getAttribute('scale'));assert.equal(spread(signal),spread(pill));c.tuneFilter(signal,23.56,3);assert.equal(signal.channels,signalChannels,'strength changes reuse the channel nodes');
  const smallSignal=c.makeFilter('signal-small',90,24,'normal',3,3);assert.equal(smallSignal.bends.length,3,'small notification pills also retain the boosted colour separation');c.tuneFilter(smallSignal,0);assert.equal(smallSignal.bends.length,1);
  const date=c.makeFilter('clock-simple-weather-date',110,22,'normal',3);assert.equal(date.bends.length,3,'small glyphs retain wavelength sampling below the surface area and separation thresholds');
  c.tuneFilter(date,0);assert.equal(date.bends.length,1,'zero distortion still disables colour separation');
  const large=c.makeFilter('panel',440,300,'normal',80);assert.equal(large.bends.length,3);const channels=large.channels;
  assert.ok(large.bends.every(n=>n.getAttribute('in')==='SourceGraphic'));assert.ok(Number(large.red.getAttribute('scale'))<Number(large.bend.getAttribute('scale')));assert.ok(Number(large.blue.getAttribute('scale'))>Number(large.bend.getAttribute('scale')));
  c.tuneFilter(large,4);assert.equal(large.bends.length,1);assert.equal(large.filter.children.length,2);
  c.tuneFilter(large,80);assert.equal(large.bends.length,3);assert.equal(large.channels,channels,'changing strength reuses the bounded channel nodes');
  c.tuneFilter(large,0);assert.equal(large.bends.length,1);assert.equal(Number(large.bend.getAttribute('scale')),0);
});

test('glyph optics keep white frost legible and constrain bending to each font size',()=>{
  const time=core.glyphMaterial({},80),date=core.glyphMaterial({},14,true);assert.ok(time.scale>core.material({},'clock').scale);assert.ok(time.scale<=80*.32);assert.ok(date.scale<=14*.32);assert.ok(date.cover>=.68);
  assert.equal(core.glyphMaterial({distortion:0},80).scale,0);assert.equal(core.glyphMaterial({transparency:0},80).cover,1);
});

test('clock opacity changes only face tint while cached glyph refraction and reflections remain full strength',()=>{
  for(const [id,fontSize,width,height] of [['simple-weather-time',80,200,100],['weather-modern-seconds',20,35,25],['current-date',16,110,20]]){
    const style={fontFamily:'Pretendard',fontSize:fontSize+'px',fontWeight:'800',fontStyle:'normal',letterSpacing:'normal'},owner={dataset:{lgColorMode:'auto'},opacity:'1'},attributes=new Map();
    const node={id,textContent:'08:36',closest:()=>owner,setAttribute:(k,v)=>attributes.set(k,v)},rect={left:20,top:30,width,height},w=width+6,h=height+6;
    const css=()=>({values:new Map(),setProperty(k,v){this.values.set(k,v);}}),entry={key:'clock-'+id,normal:'cached-normal',mask:'cached-glyph',heightMask:'cached-volume',fill:{style:css()},specular:{style:css()},layer:{style:css()},signature:['08:36',w,h,style.fontFamily,style.fontSize,style.fontWeight,style.fontStyle,style.letterSpacing,1,true].join('|')};
    const scales=[],c={core,prefs:core.preferences(),clocks:new Map([[node,entry]]),reduced:()=>false,maskSupported:true,svgBackdrops:true,visible:()=>true,devicePixelRatio:1,geometry:new WeakMap(),getComputedStyle:e=>e===owner?{opacity:owner.opacity}:style,document:{createRange:()=>({selectNodeContents(){},getBoundingClientRect:()=>rect}),createElement(){throw Error('Opacity must not rebuild the cached glyph');}},makeFilter:(key,fw,fh,normal,scale)=>{assert.equal(normal,'cached-normal');scales.push(scale);return {id:'same-lens'};},specularFilter:()=>({key:'same-reflection',id:'same-gloss'})};
    vm.createContext(c);vm.runInContext(runtime.slice(runtime.indexOf('    function clock('),runtime.indexOf('    function syncControls(')),c);
    const cover=core.glyphMaterial({},fontSize,id.includes('date')).cover;
    for(const opacity of [1,.5,.2]){owner.opacity=String(opacity);c.clock(node,new Set());assert.equal(entry.layer.style.opacity,'1');assert.ok(Math.abs(Number(entry.fill.style.values.get('--lg-clock-cover'))-cover*opacity)<1e-10);assert.equal(entry.fill.style.values.get('--lg-clock-optics'),'url("#same-lens") blur(.45px) saturate(1.12)');assert.equal(entry.specular.style.filter,'url("#same-gloss")');assert.equal(entry.specular.hidden,false);}
    assert.ok(scales.every(scale=>scale===scales[0]));assert.equal(entry.normal,'cached-normal');assert.ok(attributes.has('data-lg-clock-source'));
  }
});

test('clear material preserves reduced-effects and explicit off endpoints without changing the clock material',()=>{
  for(const kind of ['card','pill']){
    let previous=2;for(let transparency=0;transparency<=100;transparency++){const m=core.clearMaterial({transparency},kind);assert.ok(m.cover<=previous&&m.cover>=0);previous=m.cover;}
    assert.equal(core.clearMaterial({transparency:0},kind).cover,1);assert.equal(core.clearMaterial({distortion:0},kind).scale,0);
    const reduced=core.clearMaterial({distortion:100},kind,true);assert.equal(reduced.scale,0);assert.equal(reduced.blur,0);
  }
  assert.equal(core.material({},'clock').scale,38*.19);
});
