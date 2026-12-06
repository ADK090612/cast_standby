import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
const source=await readFile(new URL('../adk-window-rain.js',import.meta.url),'utf8');
const html=await readFile(new URL('../adk-app.html',import.meta.url),'utf8');
function harness(){
 const canvases=[],nodes=[],svgNodes=[],registrations=[];let refreshes=0;
 const context=()=>({globalAlpha:1,createRadialGradient:()=>({addColorStop(){}}),beginPath(){},ellipse(){},fill(){},stroke(){},moveTo(){},lineTo(){},quadraticCurveTo(){},setTransform(){},clearRect(){},drawImage(){}});
 const document={createElement(tag){const n={width:0,height:0,hidden:false,style:{setProperty(k,v){this[k]=v;},removeProperty(k){delete this[k];}},setAttribute(){},remove(){this.removed=true;},getContext:()=>n.ctx||(n.ctx=context())};(tag==='canvas'?canvases:nodes).push(n);return n;},createElementNS(_ns,tag){const attributes={},n={tag,style:{},children:[],setAttribute(k,v){attributes[k]=String(v);},getAttribute:k=>attributes[k]??null,appendChild(child){this.children.push(child);},remove(){this.removed=true;}};svgNodes.push(n);return n;}};
 const window={ADKLiquidGlass:{setRainDrops:n=>registrations.push(n.length),refresh:()=>refreshes++}},c={window,document,performance:{now:()=>0},encodeURIComponent};vm.runInNewContext(source,c);
 return {api:window.ADKWindowRain,document,canvases,nodes,svgNodes,registrations,get refreshes(){return refreshes;}};
}
function seeded(){let s=8471;return ()=>((s=(Math.imul(s,1664525)+1013904223)>>>0)/4294967296);}

test('default rain beads have twice the radius, with correspondingly scaled volume and depinning radius',()=>{
 const h=harness(),small=h.api.createModel(seeded(),1),large=h.api.createModel(seeded());small.resize(1280,720);large.resize(1280,720);
 for(let i=0;i<3;i++){small.step(.05,{kind:'rain',strength:1});large.step(.05,{kind:'rain',strength:1});}
 assert.equal(small.drops.length,1);assert.equal(large.drops.length,1);assert.ok(Math.abs(large.drops[0].r/small.drops[0].r-2)<1e-12);assert.ok(Math.abs(large.drops[0].mass/small.drops[0].mass-8)<1e-12);assert.ok(Math.abs(large.drops[0].pin/small.drops[0].pin-8)<1e-12);assert.equal(h.api.sizeScale,2);
});

test('continuous relative collision detects two passing drops and rejects separate parallel tracks',()=>{
 const {api}=harness(),a={px:0,py:0,x:20,y:0,r:2},b={px:20,py:0,x:0,y:0,r:2};
 assert.ok(api.contactTime(a,b)>.39&&api.contactTime(a,b)<.41);assert.equal(api.contactTime(a,{...b,py:5,y:5}),null);assert.equal(api.contactTime(a,{...a,py:8,y:8}),null);
});

test('unequal moving drops conserve collision momentum and volume up to the external drag integration',()=>{
 const {api}=harness(),m=api.createModel(seeded());m.resize(800,600);const a=m.add(100,100,3,1),b=m.add(104.9,100,2,1);a.age=b.age=2;a.moving=b.moving=true;a.vx=10;b.vx=-10;a.vy=20;b.vy=50;
 const mass=a.mass+b.mass,px=a.mass*a.vx+b.mass*b.vx,py=a.mass*a.vy+b.mass*b.vy;
 m.step(1e-9,{kind:'none'});assert.equal(m.drops.length,1);const d=m.drops[0];assert.ok(Math.abs(d.mass-mass)<1e-10);assert.ok(Math.abs(d.vx*mass-px)<1e-4);assert.ok(Math.abs(d.vy*mass-py)<1e-4);
});

test('two-lobe coalescence retains cap volume while the bridge grows before the outer silhouette contracts',()=>{
 const {api}=harness(),m=api.createModel(seeded());m.resize(800,600);m.add(100,100,6,1e6);m.add(108.9,100,3,1e6);m.step(.001,{kind:'none'});
 const d=m.drops[0];assert.equal(m.drops.length,1);let firstExtent=0;
 for(let i=0;i<=20;i++){d.merge.age=d.merge.duration*i/20;const shape=api.mergeShape(d);assert.ok(Math.abs(shape.volume-d.mass)/d.mass<.004);assert.ok(shape.values.every(Number.isFinite));if(!i)firstExtent=shape.extent;if(i===4)assert.ok(shape.extent>firstExtent*.85);}
 assert.ok(api.mergeShape(d).extent<firstExtent);assert.equal(api.mergeShape(d,false).svg,null);
});

test('only a nearby wet track assists sliding, while a bead in the same coarse cell stays pinned',()=>{
 const {api}=harness(),m=api.createModel(seeded());m.resize(800,600);const leader=m.add(100,50,6,1);leader.age=1;leader.moving=true;leader.vy=80;
 for(let i=0;i<20;i++)m.step(.05,{kind:'none'});const near=m.add(101,80,3,40),far=m.add(122,80,3,40);near.age=far.age=1;
 m.step(.001,{kind:'none'});assert.equal(near.moving,true);assert.equal(far.moving,false);
});
test('contact conserves volume and momentum and keeps a finite bridge before relaxing to one drop',()=>{
 const h=harness(),m=h.api.createModel(seeded());m.resize(800,600);const a=m.add(100,100,3,1e6),b=m.add(105.9,100,3,1e6),mass=a.mass+b.mass;
 m.step(.001,{kind:'none'});assert.equal(m.drops.length,1);assert.ok(Math.abs(m.drops[0].mass-mass)<1e-10);assert.ok(Math.abs(m.drops[0].r-Math.cbrt(mass))<1e-10);
 const d=m.drops[0],first=h.api.mergeShape(d);assert.ok(first);assert.match(first.svg,/feGaussianBlur/);assert.match(first.svg,/18 -8/);assert.equal((first.svg.match(/<circle/g)||[]).length,2);
 for(let i=0;i<8;i++)m.step(.1,{kind:'none'});assert.equal(h.api.mergeShape(d),null);assert.equal(m.snapshot().merges,1);
});
test('small drops pin while a coalesced drop crosses the sliding threshold and leaves a bounded wet track',()=>{
 const h=harness(),m=h.api.createModel(seeded());m.resize(800,600);m.add(100,100,3,40);m.add(105.9,100,3,40);
 for(let i=0;i<80;i++)m.step(.05,{kind:'none'});
 assert.equal(m.drops.length,1);assert.ok(m.drops[0].moving);assert.ok(m.drops[0].y>110);assert.ok(m.drops[0].trail.length<=12);assert.ok(m.snapshot().wetCells>0);
 const pinned=h.api.createModel();pinned.resize(800,600);pinned.add(200,100,1.5,40);for(let i=0;i<80;i++)pinned.step(.05,{kind:'none'});assert.equal(pinned.drops[0].y,100);
});
test('steady rain naturally produces coalescence and drainage within fixed particle and collision bounds',()=>{
 const {api}=harness(),m=api.createModel(seeded());m.resize(1280,720);let maxChecks=0,maxCount=0;
 for(let i=0;i<1800;i++){m.step(.05,{kind:'rain',strength:.9,windX:.1});const s=m.snapshot();maxChecks=Math.max(maxChecks,s.candidateChecks);maxCount=Math.max(maxCount,s.drops);assert.ok(s.wetCells<=256);}
 assert.ok(m.snapshot().merges>10);assert.ok(maxCount<=140);assert.ok(maxChecks<=1200);assert.ok(m.snapshot().spawned>140,'draining frees particle slots');
 for(let i=0;i<700;i++)m.step(.05,{kind:'none'});assert.equal(m.drops.length,0);
});
test('reduced motion keeps stationary drops and resize preserves normalized positions without resume jumps',()=>{
 const {api}=harness(),m=api.createModel(seeded());m.resize(800,600);const d=m.add(100,200,5,10);
 for(let i=0;i<20;i++)m.step(.05,{kind:'rain',strength:1,reduced:true});assert.equal(d.y,200);assert.equal(m.snapshot().limit,55);
 m.resize(1600,1200);assert.equal(d.x,200);assert.equal(d.y,400);m.step(60,{kind:'rain',strength:1});assert.ok(d.y<420);
});

test('rain stopping retains pinned beads briefly, fades them continuously, then frees optical nodes and buffers',()=>{
 const h=harness(),canvas=h.document.createElement('canvas'),r=h.api.createRenderer(canvas,{appendChild(){}},seeded());
 r.model.resize(1280,720);r.model.add(200,200,3,1e6);r.render({kind:'rain',strength:.1},100,1280,720);
 const spawned=r.snapshot().spawned;let now=100;
 for(let i=0;i<100;i++)r.render({kind:'none',strength:0},now+=50,1280,720);
 assert.equal(r.model.opacity,1);assert.equal(r.snapshot().drops,1);assert.equal(r.snapshot().spawned,spawned);
 let previous=1;for(let i=0;i<280;i++){r.render({kind:'none',strength:0},now+=50,1280,720);assert.ok(r.model.opacity<=previous);assert.ok(previous-r.model.opacity<.003);previous=r.model.opacity;}
 assert.ok(Math.abs(r.model.opacity-.5)<.005);assert.ok(h.nodes.some(n=>Number(n.style.opacity)>.4&&Number(n.style.opacity)<.5));
 for(let i=0;i<280;i++)r.render({kind:'none',strength:0},now+=50,1280,720);
 const s=r.snapshot();assert.equal(s.drops,0);assert.equal(s.canvasPixels,0);assert.equal(s.spriteBytes,0);assert.equal(s.lensPool,0);assert.equal(s.maskCache,0);assert.equal(h.registrations.at(-1),0);
});
test('renderer pools shared liquid glass, confines goo masks to 64px, bounds 4K buffers and releases everything',()=>{
 const h=harness(),canvas=h.document.createElement('canvas'),parent={appendChild(){}},r=h.api.createRenderer(canvas,parent,seeded());
 r.render({kind:'none',strength:0},100,3840,2160);assert.equal(canvas.width,0);assert.equal(h.nodes.length,0);
 r.model.resize(3840,2160);r.model.add(100,100,3,1e6);r.model.add(105.9,100,3,1e6);
 for(let i=0;i<25;i++)r.render({kind:'rain',strength:.5,sky:[130,170,200]},100+i*50,3840,2160);
 const s=r.snapshot();assert.ok(s.canvasPixels<=1280*720);assert.equal(s.lensPool,18);assert.ok(s.lenses<=18);assert.ok(s.maskCache<=32);assert.ok(s.maskBuilds>0);assert.equal(h.registrations[0],18);assert.equal(s.spriteBytes,16384);
 const count=h.nodes.length,maskCount=h.svgNodes.length;for(let i=25;i<70;i++)r.render({kind:'rain',strength:.5,sky:[130,170,200]},100+i*50,3840,2160);assert.equal(h.nodes.length,count,'motion reuses DOM lenses');assert.equal(h.svgNodes.length,maskCount,'coalescence reuses its SVG mask nodes');assert.equal(r.snapshot().maskBuilds,18);
 r.release();const cleared=r.snapshot();assert.equal(cleared.canvasPixels,0);assert.equal(cleared.spriteBytes,0);assert.equal(cleared.lensPool,0);assert.equal(cleared.maskCache,0);assert.equal(h.registrations.at(-1),0);assert.ok(h.nodes.every(n=>n.removed));assert.ok(h.svgNodes.filter(n=>n.tag==='svg').every(n=>n.removed));
});
test('the pane is behind all UI and uses the existing animation loop and optical cache',async()=>{
 assert.match(html,/<canvas id="weather-window-rain" width="0" height="0"><\/canvas>/);assert.match(html,/#weather-scene #weather-window-rain\{[^}]*z-index:11/);
 assert.match(html,/window\.ADKWindowRain\?\.release\(\)/);assert.match(html,/window\.ADKWindowRain\?\.render\(/);
 assert.doesNotMatch(source,/requestAnimationFrame|setInterval|setTimeout|getImageData|getContext\(['"]webgl/);
 const glass=await readFile(new URL('../adk-liquid-glass.js',import.meta.url),'utf8');assert.match(glass,/rainSurfaces\(used\)/);assert.match(glass,/normalImage\(64,64,32,'water'\)/);
});

test('developer API presets expose distinct wetting, fog, temperature, wind and cloud cases',()=>{
 const start=html.indexOf('            const developerWeatherPresets='),end=html.indexOf("            document.getElementById('dev-scene-preset')",start),c={};
 vm.runInNewContext(html.slice(start,end).replace('const developerWeatherPresets=','globalThis.presets='),c);
 const p=c.presets,select=html.match(/id="dev-scene-preset"[\s\S]*?<\/select>/)[0],values=[...select.matchAll(/<option value="([^"]+)"/g)].map(m=>m[1]).filter(v=>v!=='custom');
 for(const value of values)assert.ok(p[value],value);for(const value of Object.keys(p))assert.ok(values.includes(value),value);
 assert.ok(p['glass-beads'].rain<p['glass-merge'].rain&&p['glass-merge'].rain<p['glass-flow'].rain);assert.equal(p['glass-night'].time,'night');
 assert.ok(p['cold-dry'].temperature<0&&p['cold-dry'].humidity<40&&p['cold-dry'].visibility>=30000);assert.equal(p['radiation-fog'].humidity,100);assert.ok(p['radiation-fog'].cloud<20);
 assert.ok(p['snow-blowing'].wind>=50&&p['snow-blowing'].visibility<=500);assert.equal(p['shape-cirrus'].highType,'cirrus');assert.equal(p['shape-cumulonimbus'].lowType,'cumulonimbus');
 assert.match(html,/time:p\.time\?\?'day'/);assert.match(html,/유리창 프리셋은 20~40초/);
});
