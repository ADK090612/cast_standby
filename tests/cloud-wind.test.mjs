import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';

const html=await readFile(new URL('../adk-app.html',import.meta.url),'utf8');
function source(start,end){const a=html.indexOf(start),b=html.indexOf(end,a+start.length);assert.ok(a>=0&&b>a);return html.slice(a,b);}
function scene(direction=270,speed=16){
  let now=1000;
  const c={width:1440,height:900,state:{windDir:direction,windSpeed:speed,skyBrightness:.7},window:{},
    clamp:(v,a,b)=>Math.max(a,Math.min(b,v)),boundedNumber:(v,f,a,b)=>Number.isFinite(Number(v))?Math.max(a,Math.min(b,Number(v))):f,rand:(a,b)=>(a+b)/2,
    cloudLayerProfiles:{low:{altitude:1.5,span:1.05,thickness:.22,drift:1}},clouds:[],cloudLayers:{high:[],mid:[],low:[]},cloudLevelOrder:['high','mid','low'],
    cloudCoverageSignature:'',nextCloudTextureAt:0,performance:{now:()=>now},cloudCtx:{globalAlpha:1},
    solarPhase:()=> 'day',weatherVisualState:()=>({kind:'rain',amount:80}),cloudVisualState:()=>({cloud:80,cloudHigh:80,cloudMid:80,cloudLow:80}),
    cloudLighting:()=>.3,releaseCloudTexture(){},drawCloudSprite(cloud){cloud.sprite={};}};
  vm.createContext(c);vm.runInContext(source('  function cloudProjection(', '  function cloudMorphology(')+source('  function windVector(', '  function isForegroundSurface(')+source('  const cloudFront=', '  function drawCloudSprite(')+source('  function drawClouds(', '  let weatherDiagnosticsEnabled=')+';globalThis.front=cloudFront;globalThis.storms=stormClouds;',c);
  c.advanceCloudWeather({kind:'rain',amount:80},1,now);
  return {c,step(ms=1000/30){now+=ms;c.advanceCloudWeather({kind:'rain',amount:80},ms/16.67,now);c.drawClouds(c.windVector(),.8,ms/16.67);}};
}

test('rain clouds enter from the upwind horizontal edge and always start inside the sky band',()=>{
  for(const direction of [0,45,90,135,180,225,270,315,359]){
    const {c}=scene(direction),wind=c.windVector();c.spawnStormCloud(wind);
    const cloud=c.storms[0];assert.ok(cloud.baseY>=900*.09&&cloud.baseY<900*.27);
    if(Math.abs(wind.x)>.001)assert.equal(cloud.x<0,wind.x>0,`Wind from ${direction}`);
    assert.ok(cloud.x<0||cloud.x>1440,'Cloud must enter from a side, not appear in the middle');
  }
});

test('cloud height stays fixed throughout rain at 30 and 60 FPS for every wind direction',()=>{
  for(const fps of [30,60])for(const direction of [0,45,90,135,180,225,270,315]){
    const {c,step}=scene(direction),heights=new Map();
    for(let frame=0;frame<fps*20;frame++){
      step(1000/fps);assert.ok(c.storms.length<=8);
      for(const cloud of c.storms){if(!heights.has(cloud))heights.set(cloud,cloud.baseY);assert.equal(cloud.baseY,heights.get(cloud));assert.ok(cloud.baseY<900*.42);}
    }
    assert.ok(heights.size>=6);
  }
});

test('north/south or calm winds retain the last lateral direction and a wind reversal moves existing clouds without jumping',()=>{
  const {c,step}=scene(270);step();const cloud=c.storms[0],height=cloud.baseY,x=cloud.x;
  step();assert.ok(cloud.x>x);c.state.windDir=0;const north=cloud.x;step();assert.ok(cloud.x>north);
  c.state.windSpeed=0;const calm=cloud.x;step();assert.ok(cloud.x>calm);
  c.state.windDir=90;c.state.windSpeed=16;const before=cloud.x;step();assert.ok(cloud.x<before);assert.ok(Math.abs(cloud.x-before)<5);assert.equal(cloud.baseY,height);
  assert.equal(c.front.flowX,-1);c.spawnStormCloud(c.windVector());assert.ok(c.storms.at(-1).x>1440);
});
