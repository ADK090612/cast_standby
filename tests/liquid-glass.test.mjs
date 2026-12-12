import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
const source=await readFile(new URL('../adk-liquid-glass-core.js',import.meta.url),'utf8'),context={window:{}};
vm.runInNewContext(source,context);const core=context.window.ADKLiquidGlassCore;

test('preview and large cards have no alternating pressure cells in the reflection mask',()=>{
 for(const [width,height,radius] of [[176,176,38],[156,156,34],[440,310,20],[440,390,20],[160,210,20],[560,210,42]]){
  const map=core.bezelDisplacement(width,height,radius);
  let low=255,high=0;
  for(let row=Math.floor(map.height*.35);row<map.height*.65;row++){
   for(let column=Math.floor(map.width*.35);column<map.width*.65;column++){
    const value=map.caustic[(row*map.width+column)*4+3];
    low=Math.min(low,value);high=Math.max(high,value);
   }
  }
  assert.ok(low>30&&high-low<=6,'interior variation '+low+'–'+high+' for '+width+'×'+height);
 }
});

test('water spectrum matches the IAPWS reference and grazing reflection increases',()=>{
 assert.ok(Math.abs(core.waterIndex(589,273.15,999.843)-1.334344)<1e-6);
 const index=core.waterIndex(550),rays=core.spectralRefraction(30,index,true);
 assert.ok(Math.abs(rays.indices[0]-core.waterIndex(650))<1e-12);
 assert.ok(rays.scales[0]<rays.scales[1]&&rays.scales[1]<rays.scales[2]);
 assert.ok(Math.abs(core.fresnelReflectance(1,index)-((index-1)/(index+1))**2)<1e-12);
 assert.equal(core.fresnelReflectance(0,index),1);
 assert.ok(core.fresnelReflectance(.15,index)>core.fresnelReflectance(.7,index));
});

test('a convex highlight crosses the face continuously and mirrors the projected light',()=>{
 const rect={x:0,y:0,width:300,height:140};
 const at=x=>core.lightAt(rect,{x,y:70,strength:1,depth:200});
 const left=at(-260),centre=at(150),right=at(560);
 assert.equal(centre.focusX,50);assert.equal(centre.focusY,50);
 assert.ok(left.focusX<at(90).focusX&&at(90).focusX<50);
 assert.ok(Math.abs(left.focusX+right.focusX-100)<1e-9);
 assert.ok(left.rimX<left.focusX&&right.rimX>right.focusX);
 assert.ok(Math.abs(Math.hypot(left.directionX,left.directionY,left.directionZ)-1)<1e-9);
 assert.ok(left.shine>centre.shine);
});

test('moon phase and cloud cover attenuate reflections without extra samples while inactive',async()=>{
 const html=await readFile(new URL('../adk-app.html',import.meta.url),'utf8');
 const code=html.slice(html.indexOf('  function drawCelestial() {'),html.indexOf('  const skyPalettes ='));
 const sample={date:new Date(0),sun:{altitude:-25,apparentAltitude:-25},moon:{apparentAltitude:40,illumination:1}};
 let now=1000,transmission=1,checks=0,enabled=true,light;
 const state={width:1200,height:800,celestialState:()=>sample,smoothMoonDaylight:()=>0,moonAppearance:{},performance:{now:()=>now},sunDiscCheckAt:0,sunVisibleArea:0,
  visibleDiscArea:()=>{checks++;return transmission;},clamp:(value,min,max)=>Math.max(min,Math.min(max,value)),skyAppearance:{},moonShadowColor:()=>'#172744',
  weatherVisualState:()=>({kind:'none'}),lastCelestialSignature:'0:0:0:0.000:night',lastSkyValue:'night',state:{lat:0,lon:0},
  window:{ADKAstronomy:{project:body=>({x:body===sample.moon?900:100,y:200})},ADKLiquidGlassCore:core,ADKLiquidGlass:{acceptsLight:()=>enabled,setLight:value=>light=value}}};
 vm.runInNewContext(code,state);
 state.drawCelestial();const full=light.strength;
 assert.equal(light.kind,'moon');assert.equal(light.x,900);
 sample.moon.illumination=.5;state.drawCelestial();assert.equal(checks,1);assert.equal(light.strength,full/2);
 now+=800;transmission=0;state.drawCelestial();assert.equal(light.kind,'ambient');assert.equal(light.strength,0);
 now+=800;enabled=false;state.drawCelestial();assert.equal(checks,2);
});

test('clock tint darkens only on pale bright surroundings and transitions continuously back to white',()=>{
 for(const rgb of [[139,191,226],[25,45,70],[158,174,185],[250,190,130]])assert.ok(core.clockTintMix(rgb)<.05);
 for(const rgb of [[230,234,237],[248,248,248],[218,226,230]])assert.ok(core.clockTintMix(rgb)>.95);
 let prior=-1;for(let v=170;v<=240;v++){const mix=core.clockTintMix([v,v,v]);assert.ok(mix>=prior&&mix<=1);if(prior>=0)assert.ok(mix-prior<.06);prior=mix;}
 for(const value of [null,[],[NaN,255,255]])assert.equal(core.clockTintMix(value),0);
});

test('glass preferences reject malformed persisted values, clamp percentages and preserve explicit off choices',()=>{
 for(const input of [null,undefined,{},[],{transparency:'70',distortion:NaN}]){const p=core.preferences(input);assert.equal(p.transparency,62);assert.equal(p.distortion,38);}
 const p=core.preferences({enabled:false,clock:false,transparency:150,distortion:-20});assert.equal(p.enabled,false);assert.equal(p.clock,false);assert.equal(p.transparency,100);assert.equal(p.distortion,0);
});

test('transparency is monotonic with an opaque endpoint and a readable minimum for information cards',()=>{
 for(const kind of ['clock','card','pill']){let previous=2;for(let value=0;value<=100;value++){const m=core.material({transparency:value},kind);assert.ok(m.cover<=previous);assert.ok(m.cover>=0&&m.cover<=1);previous=m.cover;}assert.equal(core.material({transparency:0},kind).cover,1);}
 assert.ok(core.material({transparency:100},'card').cover>=.18);assert.ok(core.material({transparency:100},'clock').cover>=.24);
});

test('distortion is bounded, independent of content tint and fully disabled by reduced effects',()=>{
 for(const kind of ['clock','card','pill']){let prior=-1;for(let value=0;value<=100;value++){const m=core.material({distortion:value},kind);assert.ok(m.scale>=prior&&m.scale<=26);prior=m.scale;}assert.equal(core.material({distortion:0},kind).scale,0);const reduced=core.material({distortion:100},kind,true);assert.equal(reduced.scale,0);assert.equal(reduced.blur,0);}
});

test('normal maps have a level crest, inward ray sampling and no full-viewport allocation',()=>{
 for(const [w,h,r]of [[400,60,30],[440,500,20],[44,44,22],[900,90,45],[4000,2000,20]]){
  const map=core.displacement(w,h,r);assert.ok(map.width<=192&&map.height<=192);assert.equal(map.data.length,map.width*map.height*4);
  const at=(x,y)=>Array.from(map.data.slice((y*map.width+x)*4,(y*map.width+x)*4+4));
  const y=Math.floor(map.height/2),x=Math.floor(map.width/2);assert.ok(Math.abs(at(x,y)[0]-128)<=3&&Math.abs(at(x,y)[1]-128)<=3);assert.equal(at(0,y)[0],128);assert.equal(at(map.width-1,y)[0],128);assert.ok(Array.from({length:x},(_,i)=>at(i,y)[0]).some(v=>v>128));
  for(let i=3;i<map.data.length;i+=4)assert.equal(map.data[i],255);
 }
});

test('the central notification reuses panel optics with stronger refraction without retuning equal-sized existing cards',async()=>{
 const runtime=await readFile(new URL('../adk-liquid-glass.js',import.meta.url),'utf8'),from=runtime.indexOf('    function surface('),to=runtime.indexOf('    function rainSurfaces(',from),filters=new Map(),geometry=new Map();
 const node=marker=>{const values=new Map();return {dataset:{},matches:selector=>selector.startsWith(':has(')?marker==='#service-status':selector.split(',').some(part=>part===marker),closest:()=>null,hasAttribute:()=>false,style:{getPropertyValue:key=>values.get(key)||'',setProperty:(key,value)=>values.set(key,value),removeProperty:key=>values.delete(key)}};};
 const card=node('#transit-info'),notice=node('#service-status');for(const n of [card,notice])geometry.set(n,{width:560,height:200});
 const material={scale:10,blur:1,cover:.1},context={core:{panelMaterial:()=>material,clearMaterial:()=>material,material:()=>material},prefs:{distortion:38},geometry,filters,surfaceEntries:new Map(),reduced:()=>false,svgBackdrops:true,normalImage:()=>({normal:'same-normal'}),makeFilter(key,w,h,image,scale){const entry={id:key,scale};filters.set(key,entry);return entry;},tuneFilter:(entry,scale)=>entry.scale=scale};
 vm.runInNewContext(runtime.slice(from,to),context);const used=new Set(),measurement={visible:true,width:560,height:200,radius:36};context.surface(card,used,measurement);context.surface(notice,used,measurement);context.surface(card,used,measurement);
 assert.equal(filters.size,2);assert.equal(context.surfaceEntries.get(card).entry.scale,10);assert.equal(context.surfaceEntries.get(notice).entry.scale,15);assert.match(context.surfaceEntries.get(notice).key,/^notice:/);assert.notEqual(card.style.getPropertyValue('--lg-optics'),notice.style.getPropertyValue('--lg-optics'));
});

test('the optics runtime introduces no polling loop, scene pixel readback, WebGL dependency or remote asset',async()=>{
 const runtime=await readFile(new URL('../adk-liquid-glass.js',import.meta.url),'utf8');
 assert.doesNotMatch(runtime,/setInterval\s*\(|setTimeout\s*\(|requestVideoFrameCallback|getContext\(['"]webgl|https?:\/\/(?!www\.w3\.org\/2000\/svg)/);
 assert.doesNotMatch(runtime,/cloudCanvas|grassCanvas|mountainCanvas|html2canvas|dom-to-image/);
 const css=await readFile(new URL('../adk-assets/liquid-glass.css',import.meta.url),'utf8');assert.doesNotMatch(css.split('/* The editor previews')[0],/@keyframes|animation\s*:/);assert.match(css,/body:not\(\.settings-open\)/);assert.match(css,/animation-play-state:paused!important/);assert.match(css,/data-liquid-preview-motion="true"/);
});


test('the sun-facing highlight rotates with the actual light position and dims with occlusion',()=>{
 const r={x:0,y:0,width:100,height:100},left=core.lightAt(r,{x:-50,y:50,strength:1}),right=core.lightAt(r,{x:150,y:50,strength:1}),top=core.lightAt(r,{x:50,y:-50,strength:1}),dim=core.lightAt(r,{x:50,y:-50,strength:.1});
 assert.ok(left.shadowX>0);assert.ok(right.shadowX<0);assert.ok(top.shadowY>0);assert.ok(Math.abs(left.angle-right.angle)===180);assert.equal(top.angle,180);assert.ok(top.glint>dim.glint);assert.ok(top.shine>dim.shine);
});

test('hidden ancestors suppress glass overlays, including an inactive clock screen',async()=>{
 const runtime=await readFile(new URL('../adk-liquid-glass.js',import.meta.url),'utf8');
 const source=runtime.slice(runtime.indexOf('    function visible(node){'),runtime.indexOf('    function surface('));
 const c={geometry:new WeakMap(),innerWidth:1440,innerHeight:900,getComputedStyle:e=>e.style};vm.createContext(c);vm.runInContext(source,c);
 const parent={style:{display:'flex',visibility:'visible',opacity:'0'},parentElement:null},node={hidden:false,offsetWidth:200,offsetHeight:80,parentElement:parent,style:{display:'block',visibility:'visible',opacity:'1'},getBoundingClientRect:()=>({left:20,right:220,top:20,bottom:100,width:200,height:80})};
 assert.equal(c.visible(node),false);parent.style.opacity='1';assert.equal(c.visible(node),true);assert.ok(c.geometry.has(node));node.checkVisibility=()=>false;assert.equal(c.visible(node),false);assert.equal(c.geometry.has(node),false);
});


test('light interpolation crosses angle wrap boundaries by the shortest path, including repeated revolutions',()=>{
 for(const previous of [-1800,-720,-1,0,359,721,1800])for(const next of [0,1,179,359]){const result=core.unwrapAngle(previous,next);assert.ok(Math.abs(result-previous)<=180);assert.ok(Math.abs((((result%360)+360)%360)-next)<1e-9);}
 assert.equal(core.unwrapAngle(359,1),361);assert.equal(core.unwrapAngle(1,359),-1);
});

test('glass clock glyphs remain unblurred and optical highlights use typed native transitions',async()=>{
 const runtime=await readFile(new URL('../adk-liquid-glass.js',import.meta.url),'utf8'),css=await readFile(new URL('../adk-assets/liquid-glass.css',import.meta.url),'utf8');
 const glyph=runtime.slice(runtime.indexOf('    function clock('),runtime.indexOf('    function syncControls('));assert.doesNotMatch(glyph,/entry\.layer\.style\.filter|ctx\.filter/);assert.match(glyph,/pixelRatio/);assert.match(css,/@property --lg-light-angle/);assert.match(css,/--lg-light-angle \.55s ease-out/);
 assert.doesNotMatch(runtime,/adk-lg-clock-(?:rim|outline)|strokeText\(/);assert.doesNotMatch(css,/\.adk-lg-clock-(?:rim|outline)\{/);
});


test('environmental tint follows sky brightness and weather while keeping foreground ink bright',()=>{
 const day=core.environment({sky:[120,185,231],brightness:1,weather:'none'}),night=core.environment({sky:[21,38,65],brightness:.4,weather:'none'}),rain=core.environment({sky:[145,169,184],brightness:.75,weather:'rain'}),snow=core.environment({sky:[168,203,227],brightness:.96,weather:'snow'});
 assert.notEqual(day.tint,night.tint);assert.notEqual(rain.tint,snow.tint);assert.notEqual(day.ink,night.ink);assert.ok(core.environment(null).tint);for(const v of [day,night,rain,snow])for(const channel of v.ink.match(/\d+/g).map(Number))assert.ok(channel>=232&&channel<=255);
});


test('the default QR caption migrates without changing image, frame options or custom captions',async()=>{
 const html=await readFile(new URL('../adk-app.html',import.meta.url),'utf8'),source=html.slice(html.indexOf("        const infoCardsStorageKey="),html.indexOf('        function contrastingInfoCardColor('));
 const old={id:'default-qr',image:'./adk-assets/info-qr.png',text:'더 많은 정보 보기',imageBorderWidth:7.5,imageBorderColor:'#ffffff',imageRadius:8,width:160};
 const value=JSON.stringify([old,{...old,id:'my-qr'}]),c={localStorage:{getItem:()=>value}};vm.createContext(c);vm.runInContext(source+';globalThis.testRead=readInfoCards;',c);const result=c.testRead();
 assert.equal(result[0].text,'반별 시간표 및 더 많은 정보');assert.equal(result[1].text,'더 많은 정보 보기');for(const key of ['image','imageBorderWidth','imageBorderColor','imageRadius','width'])assert.equal(result[0][key],old[key]);
});

test('blue sky reflects neutral disc light without introducing a separate orange colour cast',()=>{
 for(const sky of [[75,115,178],[145,189,235],[189,216,228]])for(const amount of [0,.2,.52,.78,1]){
  const colour=core.reflectionColor(sky,[255,255,255],amount);assert.ok(colour[2]>=colour[0]);assert.ok(colour[2]>=colour[1]);for(let i=0;i<3;i++)assert.ok(colour[i]>=sky[i]&&colour[i]<=255);
 }
 assert.deepEqual(Array.from(core.reflectionColor([100,150,200],[255,255,255],0)),[100,150,200]);assert.deepEqual(Array.from(core.reflectionColor([100,150,200],[255,255,255],1)),[255,255,255]);
});

test('warm reflected light appears when the rendered sky is warm and follows intermediate sky colours continuously',()=>{
 const cool=core.reflectionColor([100,170,225],[255,255,255],.7),warm=core.reflectionColor([240,155,120],[255,255,255],.7);assert.ok(cool[2]>cool[0]);assert.ok(warm[0]>warm[2]);
 const middle=core.reflectionColor([170,162.5,172.5],[255,255,255],.7);for(let i=0;i<3;i++)assert.ok(Math.abs(middle[i]-(cool[i]+warm[i])/2)<=1);
 assert.ok(core.reflectionColor(null,null,NaN).every(Number.isFinite));
});

test('the weather renderer sends glass the same visible-sky sample and disc colour used for drawing',async()=>{
 const html=await readFile(new URL('../adk-app.html',import.meta.url),'utf8'),code=html.slice(html.indexOf('  function drawCelestial() {'),html.indexOf('  const skyPalettes =',html.indexOf('  function drawCelestial() {')));
 const messages=[],painted=[],sample={date:new Date('2026-12-03T23:06:34Z'),sun:{altitude:7,apparentAltitude:7,hourAngle:18},moon:{apparentAltitude:-20,illumination:.9},hour:8.1};
 const ctx={clearRect(){},save(){},beginPath(){},rect(){},clip(){},arc(){},fill(){painted.push(this.fillStyle)},restore(){}};
 const c={width:1440,height:900,celestialState:()=>sample,smoothMoonDaylight:()=>1,performance:{now:()=>10000},sunDiscCheckAt:0,sunDiscCheckX:0,sunVisibleArea:1,visibleDiscArea:()=>1,clamp:(v,a,b)=>Math.max(a,Math.min(b,v)),skyAppearance:{current:Array(14).fill(1)},moonShadowColor:()=> '#91bdeb',weatherVisualState:()=>({kind:'none'}),lastCelestialSignature:'',lastSkyValue:'blue',state:{lat:35.8,lon:128.6},celestialCtx:ctx,scene:{style:{setProperty(){}}},window:{ADKAstronomy:{project:()=>({x:500,y:300})},ADKLiquidGlassCore:core,ADKLiquidGlass:{setLight:v=>messages.push(v)}}};
 vm.createContext(c);vm.runInContext(code,c);c.drawCelestial();assert.equal(painted[0],'rgba(255,255,255,.92)');const light=messages[0];assert.deepEqual(Array.from(light.skyColor),[145,189,235]);assert.deepEqual(Array.from(light.color),Array.from(core.reflectionColor([145,189,235],[255,255,255],.78)));assert.ok(light.color[2]>=light.color[0]);
});

test('glyph clipping reuses vector geometry across font and scale changes without adding a visible outline',async()=>{
 const runtime=await readFile(new URL('../adk-liquid-glass.js',import.meta.url),'utf8'),code=runtime.slice(runtime.indexOf('    function glyphClip('),runtime.indexOf('    function clock('));
 const node=tag=>({tag,attributes:{},style:{},children:[],append(...items){this.children.push(...items)}}),defs=node('defs'),entry={fill:node('div'),specular:node('div'),layer:node('div')};
 const c={sequence:0,defs,definitions(){},svgNode:(tag,values={})=>Object.assign(node(tag),{attributes:values}),attr:(n,key,value)=>{n.attributes[key]=String(value)}};vm.createContext(c);vm.runInContext(code,c);
 for(const [font,w,h,sx,sy]of [['Six Caps',230,256,1,1],['Bebas Neue',473,254,1.2,.9],['Pretendard',1700,650,.8,1.1]]){
  const style={fontFamily:font,fontSize:'190px',fontWeight:'400',fontStyle:'normal',letterSpacing:'-2px'};c.glyphClip(entry,'08:06:34',style,sx,sy,180,3);
  assert.equal(defs.children.length,1);assert.equal(entry.layer.children.length,0);assert.equal(entry.fill.style.clipPath,entry.specular.style.clipPath);
  const glyph=entry.clipGlyph;assert.equal(glyph.attributes['font-family'],font);assert.equal(glyph.textContent,'08:06:34');assert.ok(Number.isFinite(Number(glyph.attributes.x)));assert.ok(Number.isFinite(Number(glyph.attributes.y)));
 }
 assert.equal(entry.fill.style.maskImage,undefined);assert.equal(entry.specular.style.maskImage,undefined);
});
