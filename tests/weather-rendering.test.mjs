// No dependencies: node --test tests/weather-rendering.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
import vm from 'node:vm';
import {createRequire} from 'node:module';

const astronomy=createRequire(import.meta.url)('../adk-astronomy.js');

const root=new URL('../',import.meta.url);
const html=await readFile(new URL('adk-app.html',root),'utf8');
function sourceBetween(start,end) {
  const from=html.indexOf(start),to=html.indexOf(end,from+start.length);
  assert.ok(from>=0&&to>from,`Missing source boundary: ${start}`);
  return html.slice(from,to);
}
test('heavy rain stays fine at every depth and the highlight follows the wind along the streak',()=>{
  const strokes=[],rain=[.2,.4,.6,.95].map((depth,i)=>({depth,x:50+i*30,y:100,vx:3,vy:14,terminal:1,len:9}));
  const c={rain,weatherWorkScale:1,width:1280,height:720,weatherLimits:{},beads:[],splashes:[],
    updateWeatherLimits(){},precipitationProfile:()=>({rainSpeed:14,rainWidth:1.7,windGain:1}),spawnRain(){},
    clamp:(v,a,b)=>Math.max(a,Math.min(b,v)),applyAirDrag(){},landSurface:()=>null,
    effectCtx:{beginPath(){},moveTo(x,y){this.start=[x,y];},lineTo(x,y){this.end=[x,y];},
      stroke(){strokes.push({width:this.lineWidth,dx:this.start[0]-this.end[0],dy:this.start[1]-this.end[1]});}}};
  vm.createContext(c);vm.runInContext(sourceBetween('  const rainStreakGroups=', '  function getSnowAtlas('),c);
  c.drawRain({x:1},1,1);assert.equal(strokes.length,6);
  for(const [i,line] of strokes.entries()){
    assert.ok(line.width>0&&line.width<=1.1&&line.dy>0&&line.dy<18);
    assert.ok(Math.abs(line.dx/line.dy-3/14)<1e-6);
    if(i>0&&i<4)assert.ok(line.width>strokes[i-1].width);
    if(i>=4)assert.ok(line.dy<strokes[i-2].dy);
  }
});

function nightScene(phase='night',amount=50,visibility=1) {
  const paints=[];
  const starCtx={globalAlpha:1,createRadialGradient:()=>({stops:[],addColorStop(offset,color){this.stops.push({offset,color});}}),fillRect(...rect){paints.push({rect,gradient:this.fillStyle});}};
  // A night pass must never touch the independent, sometimes idle cloud canvas.
  const cloudCtx=new Proxy({},{get(){throw Error('Night pass wrote into the cloud layer');}});
  const context={starCtx,cloudCtx,width:1440,height:900,solarPhase:()=>phase,weatherVisualState:()=>({kind:amount>0?'snow':'none',amount}),clamp:(v,a,b)=>Math.max(a,Math.min(b,v)),
    lastStarRotationAt:0,starRotation:0,state:{rotationSpeed:0},document:{body:{classList:{contains:()=>false}}},stars:[],previousFrameCost:0,getStarAtlas:()=>({}),starSkyFrame:()=>({rot:[[1,0,0],[0,1,0],[0,0,1]]}),drawShootingStars:()=>{}};
  vm.createContext(context);
  vm.runInContext(sourceBetween('  function drawNight(', '  function cloudBillowStamp('),context);
  context.drawNight(1000,0,visibility);
  return paints;
}
test('all inline JavaScript parses',()=>{
  let count=0;
  for(const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if(/\bsrc\s*=|type\s*=\s*["'](?:application\/ld\+json|application\/json)/i.test(match[1]))continue;
    new vm.Script(match[2],{filename:`inline-script-${++count}.js`});
  }
  assert.ok(count>0);
});

test('visible stars rotate as one rigid plate without changing distances or circular radii',()=>{
  const points=[],disc={centerX:700,centerY:200,radius:600,cos:1,sin:0};
  const star=(x,y)=>({x,y,r:.5,base:.8,atlasColumn:0,flicker:.5,from:.5,target:.5,transitionStart:0,transitionDuration:600,nextChange:Infinity});
  const c={width:1440,height:900,starRotation:0,lastStarRotationAt:0,state:{rotationSpeed:0},stars:[star(.05,.05),star(.15,-.05),star(.6,.6)],
    starCtx:{globalAlpha:1,drawImage(...args){points.push({x:args[5]+args[7]/2,y:args[6]+args[8]/2});}},
    starSkyFrame:()=>disc,weatherVisualState:()=>({kind:'none',amount:0}),document:{body:{classList:{contains:()=>false}}},previousFrameCost:0,getStarAtlas:()=>({canvas:{}}),drawShootingStars(){},clamp:(v,a,b)=>Math.max(a,Math.min(b,v))};
  vm.createContext(c);vm.runInContext(sourceBetween('  function drawNight(', '  function cloudBillowStamp('),c);
  const samples=[];
  for(const angle of [0,Math.PI/2,Math.PI]){disc.cos=Math.cos(angle);disc.sin=Math.sin(angle);points.length=0;c.drawNight(1000,0,1);assert.equal(points.length,2);samples.push(points.map(p=>({...p})));}
  for(const sample of samples){
    assert.ok(Math.abs(Math.hypot(sample[0].x-disc.centerX,sample[0].y-disc.centerY)-600*Math.hypot(.05,.05))<1e-9);
    assert.ok(Math.abs(Math.hypot(sample[1].x-sample[0].x,sample[1].y-sample[0].y)-600*Math.hypot(.1,-.1))<1e-9);
  }
  assert.ok(Math.abs(samples[1][0].x-670)<1e-9);assert.ok(Math.abs(samples[1][0].y-230)<1e-9);
});

test('low-performance mode keeps the same complete visible star field as normal mode',()=>{
  for(const lowPower of [false,true]){
    let paints=0;
    const c={width:1440,height:900,stars:Array.from({length:6500},()=>({x:0,y:0,r:.5,base:.8,atlasColumn:0,flicker:.5,from:.5,target:.5,transitionStart:0,transitionDuration:600,nextChange:Infinity})),
      starCtx:{globalAlpha:1,drawImage(){paints++;}},starSkyFrame:()=>({centerX:700,centerY:200,radius:600,cos:1,sin:0}),
      weatherVisualState:()=>({kind:'none',amount:0}),document:{body:{classList:{contains:()=>lowPower}}},previousFrameCost:0,
      getStarAtlas:()=>({canvas:{}}),drawShootingStars(){},clamp:(v,a,b)=>Math.max(a,Math.min(b,v))};
    vm.createContext(c);vm.runInContext(sourceBetween('  function drawNight(', '  function cloudBillowStamp('),c);c.drawNight(1000,0,1);
    assert.equal(paints,6500);
  }
});

function starMotionScene(factor=1,lat=35.8714) {
  let date;
  const c={width:1440,height:900,starRotation:0,starMotion:null,state:{lat,lon:128.6014,time:'timeline',rotationSpeed:factor*10},
    window:{ADKAstronomy:astronomy},astronomyEngine:astronomy.create(),celestialState:()=>({date})};
  vm.createContext(c);vm.runInContext(sourceBetween('  function starSkyFrame(', '  function drawNight('),c);
  return {c,at(now,stamp){date=new Date(stamp);return c.starSkyFrame(now);}};
}
const angleDelta=(a,b)=>Math.atan2(Math.sin(a-b),Math.cos(a-b));

test('timeline slider scales the complete rendered star rotation at 0, 50, 100 and 200 percent in both hemispheres',()=>{
  const start=Date.parse('2026-11-30T15:00Z'),tau=Math.PI*2;
  for(const lat of [35.8714,-33.8688])for(const factor of [0,.5,1,2]){
    const motion=starMotionScene(factor,lat),first=motion.at(0,start);let previous=first.angle,total=0,last;
    // An entire virtual day, including the invisible daytime and sidereal phase wrap.
    for(let i=1;i<=600;i++){last=motion.at(i*100,start+i*144000);total+=angleDelta(last.angle,previous);previous=last.angle;}
    const siderealDay=(last.siderealHours-first.siderealHours+24)*Math.PI/12;
    const expected=(lat<0?1:-1)*factor*(siderealDay+60000/900000*tau);
    assert.ok(Math.abs(total-expected)<1e-10,`${lat}, ${factor}: ${total} != ${expected}`);
  }
});

test('timeline rotation unwraps whole virtual days after pauses and backward date changes',()=>{
  const start=Date.parse('2026-11-30T15:00Z'),day=86400000;
  for(const factor of [0,.5,1,2]){
    const motion=starMotionScene(factor),first=motion.at(0,start);
    for(const [now,days] of [[1000,3],[2000,25],[3000,-7]]){
      const frame=motion.at(now,start+days*day),physical=(frame.siderealHours-first.siderealHours+days*24)*Math.PI/12;
      assert.ok(Math.abs(angleDelta(frame.angle,first.angle-factor*(physical+now/900000*Math.PI*2)))<1e-10);
    }
  }
});

test('changing timeline speed keeps the current pose and only changes subsequent movement',()=>{
  const start=Date.parse('2026-11-30T15:00Z'),motion=starMotionScene(),first=motion.at(0,start);
  const before=motion.at(1000,start+1440000);
  motion.c.state.rotationSpeed=0;
  const stopped=motion.at(1000,start+1440000),later=motion.at(9000,start+12960000);
  assert.ok(Math.abs(angleDelta(before.angle,stopped.angle))<1e-12);
  assert.ok(Math.abs(angleDelta(stopped.angle,later.angle))<1e-12);
  motion.c.state.rotationSpeed=20;
  const resumed=motion.at(9000,start+12960000),after=motion.at(10000,start+14400000);
  assert.ok(Math.abs(angleDelta(later.angle,resumed.angle))<1e-12);
  assert.ok(Math.abs(angleDelta(after.angle,resumed.angle)-2*angleDelta(before.angle,first.angle))<1e-7);
  assert.notEqual(after.angle,first.angle);
});

test('live star motion retains its sidereal baseline and released history does not replay',()=>{
  const start=Date.parse('2026-11-30T15:00Z'),motion=starMotionScene(0);motion.c.state.time='auto';
  const first=motion.at(0,start),second=motion.at(1000,start+1000);
  assert.ok(Math.abs(angleDelta(second.angle,first.angle)+(second.siderealHours-first.siderealHours)*Math.PI/12)<1e-12);
  motion.c.starMotion.reset();motion.c.state.time='timeline';
  const after=motion.at(20000,start+86400000),raw=motion.c.astronomyEngine.starDiscFrame(new Date(start+86400000),motion.c.state.lat,motion.c.state.lon,motion.c.starRotation,1440,900);
  assert.ok(Math.abs(angleDelta(after.angle,raw.angle))<1e-12);
});
for(const phase of ['night','bluehour'])for(const amount of [0,.01,25,50]) {
  test(`${phase}, snow ${amount}: lighting stays in the cleared star layer`,()=>{
    const paints=nightScene(phase,amount);
    assert.equal(paints.length,amount>0?2:0);
    for(const paint of paints)assert.deepEqual(paint.rect,[0,0,1440,900],'Glow must fade naturally without a cropped sky rectangle');
  });
}
test('snow glow fades with precipitation and star visibility',()=>{
  const alpha=paints=>Number(paints[0].gradient.stops[0].color.match(/,([^,]+)\)$/)[1]);
  assert.ok(Math.abs(alpha(nightScene('night',25))-alpha(nightScene('night',50))*.5)<1e-9);
  assert.ok(Math.abs(alpha(nightScene('night',50,.25))-alpha(nightScene('night',50))*.25)<1e-9);
});
test('ground palette converges after a day-to-night transition',()=>{
  let now=0;
  const context={groundCurrentColors:[[200,200,200],[180,180,180],[160,160,160]],lastGroundPalettePaint:0,groundPaletteSignature:'',performance:{now:()=>now+=100},ground:{style:{}},groundPaletteFor:()=>[[15,29,44],[8,19,33],[3,9,18]],clamp:(v,a,b)=>Math.max(a,Math.min(b,v))};
  vm.createContext(context);
  vm.runInContext(sourceBetween('  function blendSceneryColors(', '  function mountainPaletteFor(')+sourceBetween('  function updateGroundPalette(', '  function paintGrassTexture('),context);
  for(let i=0;i<300;i++)context.updateGroundPalette('night',{kind:'none',amount:0},100);
  assert.equal(context.ground.style.background,'linear-gradient(180deg,rgb(15 29 44) 0%,rgb(8 19 33) 22%,rgb(3 9 18) 100%)');
});
test('resuming after a long pause preserves the visible terrain color transition',()=>{
  const context={clamp:(v,a,b)=>Math.max(a,Math.min(b,v))};vm.createContext(context);
  vm.runInContext(sourceBetween('  function blendSceneryColors(', '  function mountainPaletteFor('),context);
  const current=[[100,100,100]],target=[[0,0,0]];
  const resumed=context.blendSceneryColors(current,target,60000);
  assert.ok(resumed[0][0]>90&&resumed[0][0]<100,'Hidden time must not jump directly to the target');
  for(let i=0;i<200;i++)context.blendSceneryColors(current,target,100);
  assert.equal(current[0][0],0);
});

test('terrain palettes respond continuously to the start and end of precipitation',()=>{
  const context={state:{skyBrightness:.8},clamp:(v,a,b)=>Math.max(a,Math.min(b,v))};vm.createContext(context);
  vm.runInContext(sourceBetween('  function groundPaletteFor(', '  function updateGroundPalette(')
    +sourceBetween('  function mountainPaletteFor(', '  function updateMountainPalette('),context);
  for(const phase of ['day','night','dawn','sunset'])for(const kind of ['rain','snow'])for(const name of ['groundPaletteFor','mountainPaletteFor']) {
    const dry=context[name](phase,{kind:'none',amount:0}),starting=context[name](phase,{kind,amount:.0001}),wet=context[name](phase,{kind,amount:80});
    for(let i=0;i<dry.length;i++)for(let j=0;j<dry[i].length;j++)assert.ok(Math.abs(starting[i][j]-dry[i][j])<.001);
    assert.notDeepEqual(dry,wet);
  }
});

test('static mountain geometry is reused and identical colors cause no extra drawing or pixel readback',()=>{
  for(const lowPower of [false,true]){
  let paths=0,fills=0;
  const context={width:1440,height:900,dpr:1,mountainGeometryCache:null,mountainCurrentColors:null,mountainPaintKey:'',
    solarPhase:()=> 'day',weatherVisualState:()=>({kind:'none',amount:0}),clamp:(v,a,b)=>Math.max(a,Math.min(b,v)),document:{body:{classList:{contains:()=>lowPower}}},
    Path2D:class{constructor(){paths++;}moveTo(){}lineTo(){}closePath(){}rect(){}},
    mountainCtx:{reset(){},setTransform(){},save(){},restore(){},fill(){fills++;},getImageData(){throw Error('Unexpected synchronous terrain readback');}}};
  vm.createContext(context);vm.runInContext(sourceBetween('  function mountainCurvature(', '  let groundCurrentColors='),context);
  context.drawMountains();assert.equal(paths,4);assert.equal(fills,4);
  context.drawMountains();assert.equal(paths,4);assert.equal(fills,4);
  context.mountainCurrentColors[0][0]+=20;context.drawMountains();assert.equal(paths,4);assert.equal(fills,8);
  context.width=1280;context.drawMountains();assert.equal(paths,8);assert.equal(fills,12);
  }
});

test('mountain repaints replace every old pixel at the current scale after context loss and long pauses',()=>{
  for(const nativeReset of [true,false]) {
    const pixels=[],stack=[],mountainCanvas={width:1253,height:643};
    let scale=1,lost=false,fail=false;
    const mountainCtx={
      isContextLost:()=>lost,
      setTransform(...matrix){scale=matrix[0];assert.deepEqual(matrix,[scale,0,0,scale,0,0]);},
      clearRect(...rect){assert.equal(scale,1);assert.deepEqual(rect,[0,0,1253,643]);pixels.length=0;},
      save(){stack.push(scale);},restore(){scale=stack.pop();},
      fill(path){assert.equal(scale,1.25);pixels.push(path);if(fail)throw Error('Interrupted paint');}
    };
    if(nativeReset)mountainCtx.reset=()=>{scale=1;pixels.length=0;};
    const c={width:1002,height:514,dpr:1.25,mountainCanvas,mountainCtx,document:{hidden:false},
      mountainCurrentColors:null,mountainPaintKey:'',mountainGeometryCache:null,clamp:(n,a,b)=>Math.max(a,Math.min(b,n)),
      solarPhase:()=>'day',weatherVisualState:()=>({kind:'none',amount:0}),
      Path2D:class{moveTo(){}lineTo(){}closePath(){}rect(){}}};
    vm.createContext(c);vm.runInContext(sourceBetween('  function mountainCurvature(', '  let groundCurrentColors='),c);
    c.drawMountains();
    const ridges=pixels.slice();assert.equal(ridges.length,4);
    // A reset clears the pixels and device transform without a viewport or palette change.
    pixels.length=0;scale=1;lost=true;c.restoreMountainLayer();assert.equal(pixels.length,0);
    lost=false;c.restoreMountainLayer();assert.deepEqual(pixels,ridges);
    c.document.hidden=true;pixels.length=0;c.restoreMountainLayer();assert.equal(pixels.length,0);
    c.document.hidden=false;c.drawMountains();assert.deepEqual(pixels,ridges);
    scale=.8;fail=true;
    assert.throws(()=>c.updateMountainPalette('night',{kind:'rain',amount:70},3600000),/Interrupted paint/);
    assert.equal(stack.length,0);fail=false;c.drawMountains();assert.deepEqual(pixels,ridges);
    for(let i=0;i<200;i++){
      c.updateMountainPalette(i%2?'day':'night',{kind:i%3?'snow':'rain',amount:80},100);
      assert.deepEqual(pixels,ridges);
    }
  }
});

test('grass crossfades preserve the current picture when interrupted and release temporary textures',()=>{
  let now=1000;
  function canvas(){
    const value={width:100,height:100,pixel:[0,0,0,0]},stack=[];
    const ctx={globalAlpha:1,globalCompositeOperation:'source-over',setTransform(){},clearRect(){value.pixel=[0,0,0,0];},
      save(){stack.push([this.globalAlpha,this.globalCompositeOperation]);},restore(){[this.globalAlpha,this.globalCompositeOperation]=stack.pop();},
      drawImage(source){const pixel=source.pixel.map(v=>v*this.globalAlpha);value.pixel=pixel.map((v,i)=>v+value.pixel[i]*(this.globalCompositeOperation==='lighter'?1:1-pixel[3]));}};
    value.getContext=()=>ctx;return value;
  }
  const display=canvas(),context={grassCanvas:display,grassCtx:display.getContext('2d'),document:{createElement:canvas},performance:{now:()=>now},sceneryTransitionDuration:2600,clamp:(v,a,b)=>Math.max(a,Math.min(b,v))};
  vm.createContext(context);vm.runInContext(sourceBetween('  const grassTransition=', '  function paintGrassFallback(')+';globalThis.transition=grassTransition;',context);
  const texture=pixel=>({pixel,closed:false,close(){assert.equal(this.closed,false,'Texture closed twice');this.closed=true;}});
  const advance=ms=>{for(let elapsed=0;elapsed<ms;elapsed+=50){now+=50;context.paintGrassTransition(now);}};
  const first=texture([0,0,0,.5]);context.presentGrassTexture(first);assert.ok(first.closed);
  const snow=texture([.5,.5,.5,.5]);context.presentGrassTexture(snow);advance(1300);
  for(let i=0;i<3;i++)assert.ok(Math.abs(display.pixel[i]-.25)<1e-9);assert.equal(display.pixel[3],.5);
  const middle=display.pixel.slice(),rain=texture([.1,.2,.1,.5]);context.presentGrassTexture(rain);
  assert.deepEqual(display.pixel,middle,'An interrupted transition must start from the visible picture');assert.ok(snow.closed);
  context.transition.lastAt=0;now+=60000;context.paintGrassTransition(now,true);assert.deepEqual(display.pixel,middle);
  advance(2600);assert.deepEqual(display.pixel,rain.pixel);assert.ok(rain.closed);
  assert.equal(context.transition.from,null);assert.equal(context.transition.target,null);
});

test('sun visibility uses cached opacity without GPU readbacks, including low-power mode',()=>{
  const context={width:100,height:100,dpr:1,cloudCanvas:{width:100,height:100},mountainCanvas:{width:0,height:0},clouds:[],stormClouds:[],
    mountainCtx:{getImageData(){throw Error('Hidden terrain must not be read');}},
    cloudCtx:{getImageData(){throw Error('The cloud canvas must not be read back');}},
    clamp:(v,a,b)=>Math.max(a,Math.min(b,v))};
  vm.createContext(context);vm.runInContext(sourceBetween('  function visibleDiscArea(', '  function drawCelestial('),context);
  assert.equal(context.visibleDiscArea(50,40,10),1);
});

test('sky interpolation keeps the current colors on retarget and ignores long hidden intervals',()=>{
  const context={skyAppearance:{current:null},clamp:(v,a,b)=>Math.max(a,Math.min(b,v))};vm.createContext(context);
  vm.runInContext(sourceBetween('  function smoothSkyAppearance(', '  function smoothCloudCoverage('),context);
  const day=[40,120,190,90,160,210,200,230,245,255,240,220,.12,.9],night=[7,19,41,21,38,65,38,51,74,94,145,224,.055,.45];
  context.smoothSkyAppearance(day,0);
  const initial=context.skyAppearance.current.slice();context.smoothSkyAppearance(night,0);
  assert.deepEqual(context.skyAppearance.current,initial,'Changing the target must not replace the visible sky');
  context.smoothSkyAppearance(night,60000);
  for(let i=0;i<day.length;i++)assert.ok(Math.abs(context.skyAppearance.current[i]-day[i])<=Math.abs(night[i]-day[i])*.11);
  const visible=context.skyAppearance.current.slice();context.smoothSkyAppearance(day,0);assert.deepEqual(context.skyAppearance.current,visible);
  for(let i=0;i<300;i++)context.smoothSkyAppearance(day,50);
  assert.deepEqual(Array.from(context.skyAppearance.current),day);
});

test('weak precipitation uses the same continuous solar palette on both sides of a phase boundary',()=>{
  let phase='dawn',hour=6.25;
  const context={window:{},state:{time:'timeline',reflectTime:true,sunrise:'06:00',sunset:'18:00'},solarPhase:()=>phase,currentHour:()=>hour,
    weatherVisualState:()=>({kind:'rain',amount:.5}),timeNumber:value=>{const [h,m]=value.split(':').map(Number);return h+m/60;},clamp:(v,a,b)=>Math.max(a,Math.min(b,v))};
  vm.createContext(context);vm.runInContext(sourceBetween('  const skyPalettes =', '  function smoothSkyAppearance('),context);
  const before=context.continuousSkyPalette();phase='sunrise';assert.deepEqual(context.continuousSkyPalette(),before);
  context.state.time='auto';assert.deepEqual(context.continuousSkyPalette(),before);
  hour=23.99999;const midnight=context.continuousSkyPalette();hour=.00001;
  assert.deepEqual(context.continuousSkyPalette(),midnight);
});

test('cloud coverage changes gradually without mutating API or manual settings and pauses cleanly',()=>{
  const context={cloudCoverageAppearance:{current:null,lastAt:0},clamp:(v,a,b)=>Math.max(a,Math.min(b,v))};vm.createContext(context);
  vm.runInContext(sourceBetween('  function smoothCloudCoverage(', '  function setSky('),context);
  const dry={cloud:10,cloudHigh:5,cloudMid:10,cloudLow:15},cloudy={cloud:95,cloudHigh:60,cloudMid:80,cloudLow:95},saved=JSON.stringify(cloudy);
  context.smoothCloudCoverage(dry,1000);context.smoothCloudCoverage(cloudy,1100);
  assert.ok(context.cloudCoverageAppearance.current.cloud>10&&context.cloudCoverageAppearance.current.cloud<18);
  const visible={...context.cloudCoverageAppearance.current};context.cloudCoverageAppearance.lastAt=0;
  context.smoothCloudCoverage(cloudy,60000);assert.deepEqual(JSON.parse(JSON.stringify(context.cloudCoverageAppearance.current)),visible);
  for(let now=60100;now<80100;now+=100)context.smoothCloudCoverage(cloudy,now);
  assert.deepEqual(JSON.parse(JSON.stringify(context.cloudCoverageAppearance.current)),cloudy);
  assert.equal(JSON.stringify(cloudy),saved);
});

test('obsolete cloud worker results are discarded and interrupted color blends retain only bounded images',()=>{
  let canvases=0;
  const texture=(pixel=[.1,.2,.3,.5])=>({pixel,closed:0,close(){this.closed++;assert.equal(this.closed,1);}});
  const old=texture([.4,.2,.1,.6]),current=texture([.1,.2,.5,.7]),cloud={sx:100,sy:50,sprite:current,previousSprite:old,colorBlend:.4,lastOpacity:.7,
    spriteBounds:{left:-1,top:-1,width:2,height:2},previousBounds:{left:-2,top:-1,width:3,height:2},requestedTextureKey:'latest',spriteBuilding:true};
  const context={clouds:[cloud],stormClouds:[],clamp:(v,a,b)=>Math.max(a,Math.min(b,v)),document:{createElement(){
    canvases++;const canvas={width:0,height:0,pixel:[0,0,0,0]};
    const ctx={globalAlpha:1,globalCompositeOperation:'source-over',drawImage(source){
      const pixel=source.pixel.map(value=>value*this.globalAlpha);
      canvas.pixel=canvas.pixel.map((value,i)=>this.globalCompositeOperation==='destination-out'?value*(1-pixel[3])
        :this.globalCompositeOperation==='lighter'?value+pixel[i]:pixel[i]+value*(1-pixel[3]));
    }};
    canvas.getContext=()=>ctx;return canvas;
  }}};
  vm.createContext(context);vm.runInContext(sourceBetween('  function releaseCloudTexture(', '  function fallbackCloudTexture('),context);
  const stale=texture();context.commitCloudTexture({cloud,sx:100,sy:50,key:'obsolete'},stale,{});
  assert.equal(stale.closed,1);assert.equal(cloud.sprite,current);assert.equal(canvases,0);assert.equal(current.closed,0);
  const next=texture();context.commitCloudTexture({cloud,sx:100,sy:50,key:'latest',phase:'night',kind:'none',lightX:.25},next,cloud.spriteBounds);
  assert.equal(cloud.sprite,next);assert.equal(cloud.colorBlend,0);assert.equal(canvases,1);
  assert.equal(old.closed,1);assert.equal(current.closed,1);assert.equal(next.closed,0);
  assert.ok(cloud.previousSprite.width<=640&&cloud.previousSprite.height<=224);
  const t=context.cloudBlendProgress(.4),opacity=.7;
  const expected=current.pixel.map((value,i)=>value*opacity*t+old.pixel[i]*opacity*(1-t)/(1-opacity*t)*(1-current.pixel[3]*opacity*t));
  for(let i=0;i<4;i++)assert.ok(Math.abs(cloud.previousSprite.pixel[i]*opacity-expected[i])<1e-9,'Retargeting must preserve the visible premultiplied color and alpha');
  context.releaseCloudTexture(cloud.previousSprite);context.releaseCloudTexture(cloud.sprite);
  assert.equal(next.closed,1);assert.equal(cloud.previousSprite.width,0);
});

test('cloud color transitions ease in and out and never skip a second after resuming',()=>{
  const previous={closed:0,close(){this.closed++;}},cloud={sx:100,sy:50,x:0,baseY:0,coverage:.5,opacity:1,colorBlend:0,
    previousSprite:previous,previousBounds:{left:0,top:0,width:1,height:1},sprite:{},spriteBounds:{left:0,top:0,width:1,height:1},
    morphology:'cumulus',geometryLowPower:false,geometryCoverage:.5,geometrySx:100,geometrySy:50,spritePhase:'day',spriteWeatherKind:'none',spriteLightX:.25,level:'low'};
  const context={cloudColorTransitionDuration:3200,cloudTexturePending:null,cloudSpriteBuildBudget:0,cloudLayerProfiles:{low:{alpha:.9}},
    cloudCtx:{drawImage(){}},clamp:(v,a,b)=>Math.max(a,Math.min(b,v))};
  vm.createContext(context);vm.runInContext(sourceBetween('  function releaseCloudTexture(', '  function fallbackCloudTexture(')
    +sourceBetween('  function drawCloudSprite(', '  function drawClouds('),context);
  assert.equal(context.cloudBlendProgress(0),0);assert.equal(context.cloudBlendProgress(1),1);
  assert.ok(context.cloudBlendProgress(.1)<.1&&context.cloudBlendProgress(.9)>.9);
  context.drawCloudSprite(cloud,'cumulus','day',{kind:'none'},.25,false,1,1,1000/16.67);
  assert.ok(cloud.colorBlend<.04);
  for(let i=0;i<33;i++)context.drawCloudSprite(cloud,'cumulus','day',{kind:'none'},.25,false,1,1,100/16.67);
  assert.equal(previous.closed,1);assert.equal(cloud.previousSprite,null);
});

test('automatic API refresh stops after switching to manual mode',()=>{
  let callback,fetches=0,cleared=false;
  const context={state:{mode:'live'},document:{documentElement:{dataset:{theme:'weather'}}},weatherFetchIntervalId:0,fetchWeather:()=>fetches++,window:{setInterval:fn=>{callback=fn;return 1;},clearInterval:()=>{cleared=true;}}};
  vm.createContext(context);
  vm.runInContext(sourceBetween('  function startWeatherDataRefresh(', '  function persist('),context);
  context.startWeatherDataRefresh();callback();assert.equal(fetches,1);
  context.state.mode='manual';callback();assert.equal(fetches,1);assert.ok(cleared);assert.equal(context.weatherFetchIntervalId,0);
});
test('weather request status has a visible destination',()=>{
  assert.match(html,/<p\b[^>]*id="weather-detail"[^>]*role="status"/);
});

test('old excessive rotation speeds clamp to the new 200 percent limit instead of resetting to normal',()=>{
  const c={clamp:(v,a,b)=>Math.max(a,Math.min(b,v))};vm.createContext(c);
  vm.runInContext(sourceBetween('  function parseBoundedNumber(', '  function clockFromApi(')+sourceBetween('  function normalizeRotationSpeed(', '  function persist('),c);
  assert.equal(c.normalizeRotationSpeed(300),20);assert.equal(c.rotationSpeedPercent(300),200);
  assert.equal(c.rotationSpeedFromPercent(3000),20);assert.equal(c.rotationSpeedFromPercent(150),15);
  assert.equal(c.rotationSpeedPercent(10),100);assert.equal(c.rotationSpeedFromPercent(100),10);
  assert.equal(c.rotationSpeedPercent(-10),0);assert.equal(c.rotationSpeedFromPercent(-100),0);
  for(const invalid of [null,'',NaN,Infinity])assert.equal(c.rotationSpeedPercent(invalid),100);
});
function timelineCloudScene({duration=1,precipitation='none',seed=1700000000000}={}) {
  let now=seed;
  const state={mode:'manual',time:'timeline',kind:'none',amount:0,sunrise:'06:00',sunset:'18:00',
    timelineDuration:duration,timelineStartedAt:seed,timelinePrecipitation:precipitation,cloud:20,cloudHigh:10,cloudMid:20,cloudLow:30};
  const context={state,window:{},frameVisualContext:null,Date:{now:()=>now},clamp:(v,a,b)=>Math.max(a,Math.min(b,v)),currentHour:()=>((Number(state.sunrise.slice(0,2))+Number(state.sunrise.slice(3))/60)+(now-seed)/(duration*60000)*24)%24};
  vm.createContext(context);
  vm.runInContext(sourceBetween('  function parseBoundedNumber(', '  function clockFromApi(')
    +sourceBetween('  function timeNumber(', '  let astronomyEngine=')
    +sourceBetween('  function computeWeatherVisualState(', '  function mountainCurvature(')
    +sourceBetween('  function cloudMorphology(', '  function cloudGeometry('),context);
  return {context,state,at(ms){now=seed+ms;return context.cloudVisualState();},atHour(hour,cycle=0){return this.at(((hour-context.timeNumber(state.sunrise)+24)%24)/24*duration*60000+cycle*duration*60000);}};
}

test('dry timeline clouds vary independently by layer without changing saved weather',()=>{
  const scene=timelineCloudScene(),saved=JSON.stringify(scene.state),samples=[];
  for(let ms=0;ms<=120000;ms+=500) {
    const coverage=scene.at(ms);samples.push(coverage);
    for(const value of Object.values(coverage))assert.ok(Number.isFinite(value)&&value>=0&&value<=100);
    assert.equal(scene.context.computeWeatherVisualState().amount,0);
  }
  for(const key of ['cloudHigh','cloudMid','cloudLow'])assert.ok(new Set(samples.map(value=>value[key])).size>10,`${key} stayed fixed`);
  assert.ok(samples.some(value=>value.cloudHigh!==value.cloudMid&&value.cloudMid!==value.cloudLow));
  assert.equal(JSON.stringify(scene.state),saved);
  assert.deepEqual(scene.at(45000),scene.at(45000),'Repainting the same instant must not rerandomize clouds');
  const other=timelineCloudScene({seed:1700000012345});
  assert.notDeepEqual(scene.at(45000),other.at(45000),'Separate timeline runs should have different weather variation');
});

test('cloud coverage stays continuous through random knots, precipitation changes and day wrap',()=>{
  for(const precipitation of ['auto','none']) {
    const scene=timelineCloudScene({precipitation});let previous=scene.at(0);
    for(let ms=10;ms<=120000;ms+=10) {
      const next=scene.at(ms);
      for(const key of Object.keys(next))assert.ok(Math.abs(next[key]-previous[key])<=2,`${precipitation}: ${key} jumped at ${ms}ms`);
      previous=next;
    }
  }
});

test('continental daily tendencies survive random variation and solar times follow sunrise and sunset',()=>{
  const sums={dawn:0,afternoon:0,evening:0,highNoon:0,highNight:0};
  for(let seed=1;seed<=64;seed++) {
    const scene=timelineCloudScene({seed:1700000000000+seed*7919});
    sums.dawn+=scene.atHour(6).cloudLow;sums.afternoon+=scene.atHour(14).cloudLow;sums.evening+=scene.atHour(21).cloudLow;
    sums.highNoon+=scene.atHour(12).cloudHigh;sums.highNight+=scene.atHour(22).cloudHigh;
  }
  assert.ok(sums.afternoon>sums.dawn&&sums.dawn>sums.evening);
  assert.ok(sums.highNight>sums.highNoon);
  const scene=timelineCloudScene();scene.state.sunrise='08:00';scene.state.sunset='16:00';
  scene.atHour(8);assert.equal(scene.context.timelineSolarHour(),6);
  scene.atHour(12);assert.equal(scene.context.timelineSolarHour(),12);
  scene.atHour(16);assert.equal(scene.context.timelineSolarHour(),18);
});

test('timeline cloud model preserves manual, live and developer coverage and precipitation strength',()=>{
  const scene=timelineCloudScene({precipitation:'auto'}),{context,state}=scene;
  for(const [hour,kind] of [[10,'rain'],[14,'snow']]) {
    const wet=scene.atHour(hour);assert.equal(context.computeWeatherVisualState().kind,kind);assert.equal(context.computeWeatherVisualState().amount,80);
    state.timelinePrecipitation='none';assert.ok(scene.atHour(hour).cloudLow<wet.cloudLow);state.timelinePrecipitation='auto';
  }
  for(const mode of ['manual','live']) {
    state.mode=mode;state.time='auto';
    assert.deepEqual(JSON.parse(JSON.stringify(scene.at(45000))),{cloud:20,cloudHigh:10,cloudMid:20,cloudLow:30});
  }
  state.time='timeline';context.window.__dashboardDeveloperSceneOverride={active:true,cloud:80,cloudHigh:90,cloudMid:70,cloudLow:60};
  assert.deepEqual(JSON.parse(JSON.stringify(scene.at(45000))),{cloud:80,cloudHigh:90,cloudMid:70,cloudLow:60});
  delete context.window.__dashboardDeveloperSceneOverride;
  scene.atHour(6);assert.equal(context.cloudMorphology('low',{kind:'none',amount:0}),'stratus');
  scene.atHour(14);assert.equal(context.cloudMorphology('low',{kind:'none',amount:0}),'cumulus');
});

test('offline resource hashes and downloadable package match current files',async()=>{
  const context={window:{}};
  vm.runInNewContext(await readFile(new URL('adk-assets/resource-list.js',root),'utf8'),context);
  vm.runInNewContext(await readFile(new URL('adk-package-data.js',root),'utf8'),context);
  const resources=context.window.ADKOfflineResources;
  const archive=JSON.parse(gunzipSync(Buffer.from(context.window.ADKOfflinePackageData,'base64')));
  const archived=new Map(archive.files.map(file=>[file.name,Buffer.from(file.base64,'base64')]));
  for(const file of resources.files) {
    if(file.name==='adk-package-data.js')continue;
    const bytes=await readFile(new URL(file.name,root));
    if(file.sha256)assert.equal(createHash('sha256').update(bytes).digest('hex'),file.sha256,`Stale resource hash: ${file.name}`);
    assert.ok(archived.get(file.name)?.equals(bytes),`Stale downloadable resource: ${file.name}`);
  }
  assert.equal(archive.files.length,resources.files.length-1);
});

function precipitationSurfaces(design='simple') {
  let reads=0;const removed=[];
  const card=(id,x,y,w,h)=>({id,hidden:false,offsetWidth:w,offsetHeight:h,style:{display:'block',visibility:'visible',opacity:'1',borderTopLeftRadius:'20px'},rect:{left:x,right:x+w,top:y,bottom:y+h,width:w,height:h},getBoundingClientRect(){reads++;return this.rect;}});
  const meal=card('simple-meal',700,550,400,300),transit=card('transit-info',700,350,400,500),central=card('meal-card',400,400,400,300);
  transit.hidden=true;const root={dataset:{theme:'weather',weatherDesign:design,transitLayout:'meal'}},screen={style:{display:'block',visibility:'visible',opacity:'1'},querySelectorAll:()=>[central]};central.closest=()=>null;
  const c={document:{documentElement:root,getElementById:id=>id==='simple-meal'?meal:id==='transit-info'?transit:null,querySelectorAll:()=>[screen]},getComputedStyle:el=>el.style,width:1200,height:900,
    lastShelfScan:0,lastSurfaceLayout:'',surfaceIndexDirty:true,surfaceBucketWidth:128,surfacesByKey:new Map(),surfaceBuckets:new Map(),shelves:[],beads:[],snowBeds:new Map(),snowPatches:[],snowClumps:[],splashes:[],
    scanBottomPill(){},scanInfoCardSurfaces(){},isForegroundSurface:key=>key==='qr',removeWaterLens:bead=>removed.push(bead.surfaceKey),surfaceTopAt:surface=>surface.y};
  vm.createContext(c);vm.runInContext(sourceBetween('  function indexSurfaces(', '  function drawShootingStars(')+sourceBetween('  function landSurface(', '  function hasSnowDeposits('),c);
  const ids=()=>Array.from(c.shelves,s=>s.id).sort();
  return {c,meal,transit,central,root,ids,removed,get reads(){return reads}};
}

test('hidden meal cards never catch rain or snow, and replacement transit catches at its actual top',()=>{
  const h=precipitationSurfaces(),{c,meal,transit,root}=h;c.scanSurfaces(1000);assert.deepEqual(h.ids(),['simple-meal']);
  const mealKey=c.surfaceKey(c.shelves[0]);
  c.shelves.push({id:'qr',x:20,y:700,w:80,h:100});
  for(const key of [mealKey,'qr']){c.snowBeds.set(key,{});c.snowPatches.push({surfaceKey:key});c.snowClumps.push({source:key});c.beads.push({surfaceKey:key});c.splashes.push({surfaceKey:key});}
  meal.style.visibility='hidden';transit.hidden=false;root.dataset.transitLayout='replace';
  c.scanSurfaces(1016);assert.deepEqual(h.ids(),['qr','transit-info']);assert.equal(c.landSurface(800,351,349)?.id,'transit-info');assert.equal(c.landSurface(800,551,549),undefined);
  assert.deepEqual(Array.from(c.snowBeds.keys()),['qr']);assert.deepEqual(Array.from(c.snowPatches,p=>p.surfaceKey),['qr']);assert.deepEqual(Array.from(c.snowClumps,p=>p.source),['qr']);assert.deepEqual(Array.from(c.beads,p=>p.surfaceKey),['qr']);assert.deepEqual(Array.from(c.splashes,p=>p.surfaceKey),['qr']);assert.deepEqual(h.removed,[mealKey]);
  meal.style.visibility='visible';transit.rect.top=200;transit.rect.bottom=700;root.dataset.transitLayout='both';c.scanSurfaces(1032);assert.deepEqual(h.ids(),['qr','simple-meal','transit-info']);assert.equal(c.landSurface(800,201,199)?.id,'transit-info');assert.equal(c.landSurface(800,551,549)?.id,'simple-meal');
  transit.hidden=true;root.dataset.transitLayout='meal';c.scanSurfaces(1048);assert.deepEqual(h.ids(),['qr','simple-meal']);assert.equal(c.landSurface(800,201,199),undefined);
});

test('transit joins normal and modern weather cards, with hidden central meals excluded',()=>{
  for(const design of ['default','modern']){const h=precipitationSurfaces(design);h.transit.hidden=false;h.root.dataset.transitLayout='both';h.c.scanSurfaces(1000);assert.deepEqual(h.ids(),['meal-card','transit-info']);
    h.central.style.visibility='hidden';h.root.dataset.transitLayout='replace';h.c.scanSurfaces(1016);assert.deepEqual(h.ids(),['transit-info']);}
});

test('weather collision eligibility checks visibility and geometry, and stable scans retain the existing 600ms limit',()=>{
  const h=precipitationSurfaces(),{c,meal}=h;
  for(const [field,value] of [['display','none'],['visibility','hidden'],['visibility','collapse'],['opacity','0']]){const before=meal.style[field];meal.style[field]=value;assert.equal(c.weatherCardSurface(meal),null);meal.style[field]=before;}
  meal.hidden=true;assert.equal(c.weatherCardSurface(meal),null);meal.hidden=false;meal.offsetWidth=0;assert.equal(c.weatherCardSurface(meal),null);meal.offsetWidth=400;
  meal.rect.top=901;assert.equal(c.weatherCardSurface(meal),null);meal.rect.top=550;
  c.scanSurfaces(1000);const reads=h.reads;for(let t=1016;t<1600;t+=16)c.scanSurfaces(t);assert.equal(h.reads,reads);c.scanSurfaces(1600);assert.ok(h.reads>reads);
});

test('precipitation reuses a stable pill and follows motion, resize, safe margins and shutdown',()=>{
 let reads=0,disconnected=0,resize,moving=false;
 const rect={left:100,top:800,bottom:850,width:500,height:50};
 const pill={className:'glass-card',hasAttribute:name=>name==='data-lg-resizing'&&moving,getBoundingClientRect(){reads++;return rect;}};
 class ResizeObserver{constructor(fn){resize=fn;}observe(target,opts){assert.equal(target,pill);assert.equal(opts.box,'border-box');}disconnect(){disconnected++;}}
 const window=new EventTarget();window.ResizeObserver=ResizeObserver;
 const c={window,ResizeObserver,$:()=>pill,bottomPillId:'dynamic-bottom-bar',getComputedStyle:()=>({opacity:1,borderTopLeftRadius:'999px'}),
  height:900,shelves:[],snowBeds:new Map(),beads:[],splashes:[],snowPatches:[],snowClumps:[],surfaceIndexDirty:false,surfaceKey:s=>s.id,nextSafeInsetsRefresh:5};
 vm.createContext(c);vm.runInContext(sourceBetween('  let pillResizeObserver=', '  function scanInfoCardSurfaces('),c);
 c.scanBottomPill(true);for(let i=0;i<35;i++)c.scanBottomPill(false);
 assert.equal(reads,1);
 pill.className+=' broadcast-active';rect.width=600;c.scanBottomPill(false);assert.equal(c.shelves[0].w,600);
 moving=true;rect.width=700;c.scanBottomPill(false);rect.width=800;c.scanBottomPill(false);assert.equal(c.shelves[0].w,800);
 moving=false;rect.width=900;resize();c.scanBottomPill(false);assert.equal(c.shelves[0].w,900);
 rect.left=80;window.dispatchEvent(new Event('standby-safe-margins-change'));c.scanBottomPill(false);assert.equal(c.shelves[0].x,80);
 rect.top=790;c.scanBottomPill(true);assert.equal(c.shelves[0].y,790);
 rect.width=0;resize();c.scanBottomPill(false);assert.equal(c.shelves.length,0);
 c.stopPillSurfaceObserver();assert.equal(disconnected,1);
 rect.width=300;c.scanBottomPill(false);assert.equal(c.shelves[0].w,300);
});
