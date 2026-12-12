import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
const source=await readFile(new URL('../adk-weather-atmosphere.js',import.meta.url),'utf8');
const html=await readFile(new URL('../adk-app.html',import.meta.url),'utf8');
function harness(){
 const canvases=[],calls={images:0,clears:0,pixels:0,gradients:[]};
 const document={createElement(){const canvas={width:0,height:0};const ctx={globalAlpha:1,clearRect(){calls.clears++;},drawImage(){calls.images++;},createImageData(w,h){calls.pixels++;return {data:new Uint8ClampedArray(w*h*4)};},putImageData(value){canvas.pixels=value.data;},fillRect(){},createLinearGradient(){const gradient={stops:[],addColorStop(y,color){this.stops.push({y,color});}};calls.gradients.push(gradient);return gradient;}};canvas.getContext=()=>ctx;canvases.push(canvas);return canvas;}};
 const window={};vm.runInNewContext(source,{window,document});return {api:window.ADKWeatherAtmosphere,canvases,calls,canvas:()=>document.createElement('canvas')};
}
test('ten cloud genera and congestus are reachable, deterministic, and driven by the correct levels and weather',()=>{
 const {api}=harness(),types=new Set();
 for(const input of [{cloud:20},{cloud:95},{cloud:95,kind:'rain',amount:60,data:{code:63}},{cloud:95,kind:'rain',amount:90,data:{code:95}},{cloud:80,kind:'rain',amount:50,data:{code:81}}]){
  const profile=api.profile(input);for(const level of ['high','mid','low'])for(let seed=0;seed<100;seed++){const type=api.cloudType(profile,level,seed);types.add(type);assert.equal(api.cloudType(profile,level,seed),type);}
 }
 for(const name of ['cirrus','cirrocumulus','cirrostratus','altocumulus','altostratus','nimbostratus','stratocumulus','stratus','cumulus','cumulonimbus','congestus'])assert.ok(types.has(name),name);
 assert.equal(api.cloudType(api.profile({cloud:90,data:{code:45}}),'low',4),'stratus');
 assert.ok(api.profile({kind:'rain',amount:20,data:{code:61}}).low.includes('nimbostratus'));
 assert.ok(api.profile({kind:'rain',amount:20,data:{code:95}}).low.includes('cumulonimbus'));
});
test('overcast alone does not imply fog while saturation, low visibility and explicit fog codes grow denser',()=>{
 const {api}=harness(),dry=api.profile({cloud:100,data:{humidity:40,visibility:30000}}),wet=api.profile({cloud:100,data:{humidity:99,temperature:8,dewPoint:7.8,visibility:800}}),fog=api.profile({cloud:100,data:{humidity:100,code:45,visibility:200}});
 assert.equal(dry.fog,0);assert.ok(wet.fog>.5);assert.ok(fog.fog>wet.fog);assert.ok(fog.fog<=.92);
 assert.equal(api.profile({cloud:0,data:{humidity:40,visibility:30000}}).fog,0);
 for(const kind of ['rain','snow']){const p=api.profile({kind,amount:70,cloud:80});assert.ok(p.extinction>0);assert.ok(p.visibilityMeters<30000);}
});
test('profiles reuse stable input and invalidate showers, direction, humidity and visibility independently',()=>{
 const {api}=harness(),input={kind:'rain',amount:50,cloud:80,windSpeed:8,windDir:90,data:{code:61,humidity:88,totalRate:3}};
 const first=api.profile(input);assert.equal(api.profile(input),first);
 const shower=api.profile({...input,data:{...input.data,showersRate:1}});assert.notEqual(shower,first);assert.ok(shower.low.includes('congestus'));
 assert.notEqual(api.profile({...input,windDir:270}).flow,first.flow);
 assert.notEqual(api.profile({...input,data:{...input.data,visibility:100}}).fog,first.fog);
});
test('malformed or missing weather fields remain finite and never imply measured fog',()=>{
 const {api}=harness();for(const input of [{},{cloud:Infinity,amount:NaN,windSpeed:-5,data:{humidity:null,visibility:'100',temperature:NaN}},{cloud:100,kind:'unknown',data:{visibility:-9999,humidity:200}}]){
  const value=api.profile(input);assert.ok(Number.isFinite(value.fog));assert.ok(value.fog>=0&&value.fog<=.92);assert.ok(Number.isFinite(value.flow));
 }
});

test('API visibility takes priority without double counting precipitation, with safe missing/zero handling',()=>{
 const {api}=harness(),input={kind:'rain',amount:60,data:{visibility:2500,humidity:95,temperature:8,dewPoint:7,rainRate:1,totalRate:1}};
 const a=api.profile(input),b=api.profile({...input,amount:90,data:{...input.data,rainRate:40,totalRate:40}});
 assert.equal(a.visibilitySource,'api');assert.equal(a.visibilityMeters,2500);assert.equal(a.extinction,b.extinction);assert.equal(a.fog,b.fog);
 assert.equal(api.profile({data:{visibility:0}}).visibilityMeters,25);
 for(const visibility of [null,-9999,Infinity,'500',100001])assert.equal(api.profile({data:{visibility}}).visibilitySource,'estimated');
});

test('missing-visibility fallback responds to liquid-equivalent rates and snow/wind while cold dry air stays clear',()=>{
 const {api}=harness(),base={cloud:100,amount:70,data:{humidity:65,temperature:5,dewPoint:-2}};
 const scene=(kind,rate,windSpeed=8)=>api.profile({...base,kind,windSpeed,data:{...base.data,totalRate:rate,[kind==='rain'?'rainRate':'snowRate']:rate}});
 const drizzle=scene('rain',.2),rain=scene('rain',12),snow=scene('snow',1),windSnow=scene('snow',1,60);
 assert.ok(rain.visibilityMeters<drizzle.visibilityMeters);assert.ok(snow.visibilityMeters<scene('rain',1).visibilityMeters);assert.ok(windSnow.visibilityMeters<snow.visibilityMeters);
 const cold=api.profile({cloud:100,night:true,data:{temperature:-15,dewPoint:-25,humidity:35}}),warm=api.profile({cloud:100,night:true,data:{temperature:20,dewPoint:10,humidity:35}});
 assert.equal(cold.extinction,0);assert.equal(warm.extinction,0);assert.equal(cold.fog,0);
 const saturated=api.profile({cloud:0,night:true,windSpeed:2,data:{temperature:4,dewPoint:4,humidity:100}});
 assert.ok(saturated.visibilityMeters<1000);assert.ok(saturated.fog>.65,'radiation fog can form under a clear sky');
});

test('optical attenuation preserves near detail and lowers distant contrast continuously',()=>{
 const {api}=harness(),beta=-Math.log(.05)/1000;
 assert.ok(Math.abs(api.obscuration(beta,1000)-.95)<1e-12);
 assert.ok(api.obscuration(beta,8)<.025);assert.ok(api.obscuration(beta,2000)>.99);
 assert.equal(api.obscuration(0,5000),0);assert.ok(api.obscuration(beta/2,1000)<api.obscuration(beta,1000));
 const h=harness(),engine=h.api.createFogRenderer(h.canvas());engine.resize(1280,720);
 for(let i=0;i<600;i++)engine.draw({fog:0,extinction:.003,visibilityMeters:1000,visibilitySource:'api'},[140,170,190],100,100+i*100);
 const gradient=h.calls.gradients.at(-1),alpha=stop=>Number(stop.color.match(/\/ ([\d.]+)\)/)[1]),horizon=gradient.stops.find(s=>s.y===.42);
 assert.ok(alpha(horizon)>.98);assert.ok(alpha(gradient.stops.at(-1))<.03);assert.ok(alpha(gradient.stops[0])<alpha(horizon));
 const clears=h.calls.clears,gradients=h.calls.gradients.length;for(let i=0;i<20;i++)engine.draw({fog:0,extinction:.003},[140,170,190],100,61000+i*100);
 assert.equal(h.calls.clears,clears,'static haze retains its canvas rather than clearing without repaint');assert.equal(h.calls.gradients.length,gradients);assert.equal(engine.snapshot().tiles,0);
 engine.release();assert.equal(engine.snapshot().canvasPixels,0);
});

test('clock background sampling follows the painted fog without reading pixels or building new textures',()=>{
 const h=harness(),engine=h.api.createFogRenderer(h.canvas()),base=[150,190,220];engine.resize(1280,720);
 assert.equal(engine.sampleBackground(base,.27),base);const before=engine.backdropRevision();
 for(let i=0;i<100;i++)engine.draw({fog:.9,extinction:.01},[210,220,230],100,100+i*100);
 const rev=engine.backdropRevision(),far=engine.sampleBackground(base,.27),near=engine.sampleBackground(base,1),pixelCalls=h.calls.pixels;
 assert.ok(rev>before);assert.ok(far[0]>near[0]+45);assert.ok(Math.max(...far)-Math.min(...far)<30);
 for(let i=0;i<100;i++)engine.sampleBackground(base,.27);assert.equal(h.calls.pixels,pixelCalls);assert.equal(engine.backdropRevision(),rev);
 engine.release();assert.equal(engine.sampleBackground(base,.27),base);assert.ok(engine.backdropRevision()>rev);
});

test('fog ignores subpixel colour fluctuations and follows gradual light changes without four-level jumps',()=>{
 const h=harness(),engine=h.api.createFogRenderer(h.canvas());engine.resize(1280,720);
 let now=0;
 const draw=b=>{
  engine.draw({fog:.7,transitionMs:1000},[b,b,b],100,now+=100);
  return engine.sampleBackground([0,0,0],.42)[0]/.985;
 };
 for(let i=0;i<150;i++)draw(150);
 const steady=draw(150),builds=engine.snapshot().gradientBuilds;
 for(let i=0;i<270;i++)assert.equal(draw(150+Math.sin(i*.12)*.45),steady);
 assert.equal(engine.snapshot().gradientBuilds,builds);
 let previous=steady;
 for(let i=1;i<=200;i++){
  const next=draw(150-i*.1);
  assert.ok(next<=previous&&previous-next<=1.001);previous=next;
 }
 assert.ok(steady-previous>15);
 for(let i=0;i<1000;i++)engine.draw({fog:0},null,100,now+=100);
 assert.equal(engine.snapshot().active,false);
 draw(20);
 assert.ok(engine.sampleBackground([0,0,0],.42)[0]<60);
});

test('developer cloud and fog overrides are bounded, cache-aware, and restore automatic classification',()=>{
 const {api}=harness(),input={cloud:100,data:{code:45,humidity:100,visibility:200}},automatic=api.profile(input);
 const manual=api.profile({...input,cloudTypes:{high:'cirrostratus',mid:'altostratus',low:'cumulonimbus'},fogMode:'manual',fogDensity:.31,transitionMs:2500});
 assert.equal(manual.fog,.31);assert.equal(manual.transitionMs,2500);assert.equal(api.cloudType(manual,'low',5),'cumulonimbus');
 assert.equal(api.cloudType(manual,'low',5,true),'stratus','automatic birth type survives developer selection');
 assert.equal(api.profile({...input,fogMode:'off'}).fog,0);assert.equal(api.profile(input).fog,automatic.fog);assert.equal(api.cloudType(api.profile(input),'low',5),'stratus');
 const invalid=api.profile({...input,cloudTypes:{low:'cirrus'},fogMode:'manual',fogDensity:4,transitionMs:2});
 assert.equal(invalid.forced.low,null);assert.equal(invalid.fog,.92);assert.equal(invalid.transitionMs,1000);assert.ok(Object.isFrozen(manual.forced));
});

test('developer fog transition time changes response without resetting density or rebuilding textures',()=>{
 const h=harness(),slow=h.api.createFogRenderer(h.canvas()),fast=h.api.createFogRenderer(h.canvas());slow.resize(1280,720);fast.resize(1280,720);
 for(let i=0;i<30;i++){slow.draw({fog:.7,transitionMs:10000},null,100,100+i*100);fast.draw({fog:.7,transitionMs:1000},null,100,100+i*100);}
 assert.ok(fast.snapshot().density>slow.snapshot().density*3);const previous=fast.snapshot().density;
 fast.draw({fog:0,transitionMs:5000},null,100,3200);assert.ok(fast.snapshot().density<previous&&fast.snapshot().density>previous*.97);
 assert.equal(fast.snapshot().tileBuilds,2);assert.equal(slow.snapshot().tileBuilds,2);
});

test('developer form applies cloud/fog controls independently of API particle mode and restores the real scene',()=>{
 const controls=new Map();for(const tag of html.matchAll(/<(?:input|select|button|p)\b[^>]*id="(dev-scene-[^"]+|dev-apply-scene|dev-clear-scene)"[^>]*>/g)){
  controls.set(tag[1],{value:tag[0].match(/\bvalue="([^"]*)"/)?.[1]??'',checked:/\schecked(?:\s|>)/.test(tag[0]),disabled:false,listeners:{},addEventListener(type,fn){this.listeners[type]=fn;}});
 }
 const values={kind:'none',time:'night','cloud-high-type':'cirrocumulus','cloud-mid-type':'altostratus','cloud-low-type':'stratus','fog-mode':'manual','fog-density':'61','fog-transition':'4',visibility:'500','dew-point':'4',temperature:'4',humidity:'100',code:'45'};
 for(const [key,value] of Object.entries(values))controls.get('dev-scene-'+key).value=value;
 const window={events:[],dispatchEvent(event){this.events.push(event.type);}},document={getElementById:id=>{assert.ok(controls.has(id),id);return controls.get(id);}};
 const start=html.indexOf("            document.getElementById('dev-scene-fog-mode')?.addEventListener"),end=html.indexOf("            document.getElementById('dev-clear-all')",start);
 vm.runInNewContext(html.slice(start,end),{window,document,Event:class{constructor(type){this.type=type;}}});
 controls.get('dev-apply-scene').listeners.click();const override=window.__dashboardDeveloperSceneOverride;
 assert.equal(override.precipitationData,null);assert.equal(override.atmosphereData.visibility,500);assert.equal(override.atmosphereData.dewPoint,4);
 assert.equal(override.cloudTypes.high,'cirrocumulus');assert.equal(override.fogDensity,.61);assert.equal(override.transitionMs,4000);assert.equal(override.fogMode,'manual');
 const {api}=harness(),profile=api.profile({...override,data:override.atmosphereData});assert.equal(profile.fog,.61);assert.equal(api.cloudType(profile,'high',2),'cirrocumulus');
 controls.get('dev-scene-use-visibility').checked=false;controls.get('dev-apply-scene').listeners.click();assert.equal(window.__dashboardDeveloperSceneOverride.atmosphereData.visibility,null);
 controls.get('dev-clear-scene').listeners.click();assert.equal(window.__dashboardDeveloperSceneOverride,null);assert.equal(window.events.length,3);
});
test('fog textures are generated once, capped at 4K, reused across colours and inactive without a new loop',()=>{
 const h=harness(),canvas=h.canvas();h.api.render(canvas,h.api.profile({cloud:0,data:{humidity:40}}),[140,190,230],33,100,3840,2160);assert.equal(h.canvases.length,1);assert.equal(canvas.width,0);
 const engine=h.api.createFogRenderer(canvas);engine.resize(3840,2160);assert.ok(canvas.width*canvas.height<=768*320);
 const wet=h.api.profile({kind:'rain',amount:80,cloud:100,data:{humidity:98}});
 for(let i=0;i<400;i++)engine.draw(wet,[140,180,210],33,100+i*33);
 const first=engine.snapshot(),pixelCalls=h.calls.pixels,canvasCount=h.canvases.length;
 assert.equal(first.tiles,2);assert.equal(first.tileBuilds,2);assert.equal(first.textureBytes,393216);assert.ok(first.frames<210);assert.ok(first.density>wet.fog*.8);
 for(let i=0;i<100;i++)engine.draw(wet,[10,20,40],33,14000+i*33);
 assert.equal(h.calls.pixels,pixelCalls);assert.equal(h.canvases.length,canvasCount);assert.equal(engine.snapshot().tileBuilds,2);
 assert.doesNotMatch(source,/requestAnimationFrame|setInterval|setTimeout|\.filter\s*=|getImageData|https?:\/\/(?!cloudatlas|www\.noaa|weather\.metoffice|www\.weather\.gov)/);
 engine.release();assert.equal(canvas.width*canvas.height,0);assert.equal(engine.snapshot().textureBytes,0);assert.ok(h.canvases.every(c=>c.width*c.height===0));
});
test('fog fades smoothly through weather changes, clears once when dry, and does not jump after a hidden interval',()=>{
 const h=harness(),engine=h.api.createFogRenderer(h.canvas());engine.resize(1440,900);const wet={fog:.8,wind:10,flow:1};
 engine.draw(wet,[150,180,205],33,100);const a=engine.snapshot().density;assert.ok(a>0&&a<.01);
 engine.draw(wet,[150,180,205],60000,1000);assert.ok(engine.snapshot().density<.02);
 for(let i=0;i<1000;i++)engine.draw(wet,[150,180,205],100,2000+i*100);
 const full=engine.snapshot().density;engine.draw({fog:0},[150,180,205],33,103000);assert.ok(engine.snapshot().density<full&&engine.snapshot().density>full*.99);
 for(let i=0;i<1000;i++)engine.draw({fog:0},[150,180,205],100,104000+i*100);
 assert.equal(engine.snapshot().density,0);assert.equal(engine.snapshot().active,false);const clears=h.calls.clears;
 for(let i=0;i<100;i++)engine.draw({fog:0},null,100,210000+i*100);assert.equal(h.calls.clears,clears);
});
test('fog masks have transparent top and foreground edges with nonuniform interior wisps',()=>{
 const h=harness(),engine=h.api.createFogRenderer(h.canvas());engine.resize(1440,900);engine.draw({fog:.8,wind:10},[150,180,205],100,100);
 const mask=h.canvases.find(canvas=>canvas.pixels),values=mask.pixels;
 for(let x=0;x<256;x++){assert.equal(values[x*4+3],0);assert.equal(values[((95*256)+x)*4+3],0);}
 const centre=Array.from({length:256},(_,x)=>values[(15*256+x)*4+3]);assert.ok(new Set(centre).size>8);assert.ok(Math.abs(centre[0]-centre[255])<10);
 assert.ok(values[(15*256+100)*4+3]>values[(55*256+100)*4+3]*4,'moisture gathers near the horizon instead of forming bright patches across the foreground');
});
test('broken cloud banks taper outward and avoid horizontal rows at both quality levels',()=>{
 const a=html.indexOf('  function cloudGeometry('),b=html.indexOf('  function buildClouds(',a),c={cloudReliefAmount:.5};
 vm.createContext(c);vm.runInContext(html.slice(a,b),c);
 for(const lowPower of [false,true])for(const type of ['cirrocumulus','altocumulus','stratocumulus']){
  const stride=type==='cirrocumulus'?1:type==='stratocumulus'?3:lowPower?4:7;
  const edge=[],core=[];
  for(let n=0;n<32;n++){
   const cloud={sx:120,sy:35,seed:9284+319117*n};
   c.cloudGeometry(cloud,lowPower,type);
   const main=cloud.rows[0].filter((_,i)=>i%stride===0);
   assert.ok(main.length<=44);
   for(const p of main){
    const x=Math.abs(p.x)/cloud.sx;
    assert.ok(x<1.4&&Math.abs(p.y)<1.4*cloud.sy);
    if(x>.8)edge.push(p);
    if(x<.4)core.push(p);
   }
  }
  const mean=(list,k)=>list.reduce((v,p)=>v+p[k],0)/list.length;
  assert.ok(edge.length>10&&core.length>40);
  assert.ok(mean(edge,'rx')<.88*mean(core,'rx'));
  assert.ok(mean(edge,'depth')<mean(core,'depth'));
  assert.ok(new Set(core.map(p=>Math.round(p.y/2))).size>14);
 }
});

test('new cloud shapes use bounded deterministic geometry and keep flat layers distinct from thunderstorm anvils',()=>{
 const a=html.indexOf('  function cloudGeometry('),b=html.indexOf('  function buildClouds(',a),c={cloudReliefAmount:.5};vm.createContext(c);vm.runInContext(html.slice(a,b),c);
 const shape=type=>{const cloud={sx:120,sy:35,seed:9284};c.cloudGeometry(cloud,false,type);return cloud;};
 for(const type of ['cirrus','cirrocumulus','cirrostratus','altocumulus','altostratus','stratus','nimbostratus','stratocumulus','cumulus','congestus','cumulonimbus']){
  const first=shape(type),again=shape(type);assert.ok(first.rows[0].length>0&&first.rows[0].length<=220);assert.equal(JSON.stringify(first.rows),JSON.stringify(again.rows));
  assert.ok(first.rows[0].every(p=>Object.values(p).every(Number.isFinite)));
 }
 const extent=type=>{const rows=shape(type).rows[0];return Math.max(...rows.map(p=>p.y+p.ry))-Math.min(...rows.map(p=>p.y-p.ry));};
 assert.ok(extent('cumulonimbus')>extent('cumulus')*1.6);assert.ok(extent('stratus')<extent('cumulus'));assert.ok(extent('cirrostratus')<extent('altostratus'));
});
test('atmosphere stays inside the scenery, releases with the weather runtime and uses the existing API request',()=>{
 assert.match(html,/<canvas id="weather-fog" width="0" height="0"><\/canvas>/);assert.match(html,/#weather-scene #weather-fog\{[^}]*z-index:10/);
 assert.match(html,/current=temperature_2m,relative_humidity_2m,dew_point_2m,visibility,wind_gusts_10m/);
 assert.match(html,/window\.ADKWeatherAtmosphere\?\.release\(\)/);assert.match(html,/cloudFront\.output\.precipitationData=requested\.precipitationData/);
});
