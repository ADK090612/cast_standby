import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
const html=await readFile(new URL('../adk-app.html',import.meta.url),'utf8');
function source(a,b){const from=html.indexOf(a),to=html.indexOf(b,from+a.length);assert.ok(from>=0&&to>from);return html.slice(from,to);}
const clamp=(n,a,b)=>Math.max(a,Math.min(b,n)),bounds={left:0,top:0,width:100,height:100};
const mask=alpha=>({width:2,height:2,alpha:new Uint8Array(4).fill(alpha)});
function context(extra={}){
 const c={clamp,...extra};vm.createContext(c);
 vm.runInContext(source('  function sampleCloudOcclusion(', '  function flattenCloudBlend('),c);return c;
}

test('cloud opacity sampling is bilinear, transparent outside the image and stable at its edges',()=>{
 const c=context(),image={width:2,height:2,alpha:new Uint8Array([0,255,0,255])};
 assert.equal(c.sampleCloudOcclusion(image,bounds,50,50),.5);
 assert.equal(c.sampleCloudOcclusion(image,bounds,0,50),0);assert.equal(c.sampleCloudOcclusion(image,bounds,100,50),1);
 assert.equal(c.sampleCloudOcclusion(image,bounds,101,50),0);assert.equal(c.sampleCloudOcclusion(null,bounds,50,50),0);
});

test('interrupted opacity blends use the same premultiplied-alpha compensation as the displayed image',()=>{
 const c=context(),cloud={previousMask:mask(102),spriteMask:mask(179),previousBounds:bounds,spriteBounds:bounds},t=.37,opacity=.62;
 const result=c.flattenCloudOcclusion(cloud,bounds,t,opacity);
 const expected=(102/255)*(1-t)/(1-opacity*t)*(1-(179/255)*opacity*t)+(179/255)*t;
 assert.equal(result.alpha.byteLength,2048);for(const value of result.alpha)assert.ok(Math.abs(value/255-expected)<=1/255);
});

test('sun visibility composes cloud layers without reading either full-screen canvas',()=>{
 const cloud={sprite:{},spriteMask:mask(255),spriteBounds:bounds,x:0,baseY:0,sx:1,sy:1,lastOpacity:1};
 const c=context({width:100,height:100,mountainCanvas:{width:0},clouds:[cloud],stormClouds:[],cloudCtx:{getImageData(){throw Error('GPU readback');}}});
 vm.runInContext(source('  function visibleDiscArea(', '  const moonAppearance='),c);
 assert.ok(Math.abs(c.visibleDiscArea(50,50,10)-.28)<1e-12);
 cloud.spriteMask=mask(0);assert.equal(c.visibleDiscArea(50,50,10),1);assert.equal(c.visibleDiscArea(0,50,10),1);
 cloud.spriteMask=mask(128);const once=c.visibleDiscArea(50,50,10);c.stormClouds.push({...cloud});
 assert.ok(c.visibleDiscArea(50,50,10)<once);
 cloud.previousSprite={};cloud.previousMask=mask(255);cloud.previousBounds=bounds;cloud.colorBlend=.5;
 assert.ok(c.visibleDiscArea(50,50,10)>0&&c.visibleDiscArea(50,50,10)<1);
});

test('terrain occlusion uses existing vector paths with balanced canvas transforms',()=>{
 let saved=0,restored=0,identity=0;
 const c=context({width:100,height:100,mountainCanvas:{width:100},mountainGeometryCache:{paths:[{}]},clouds:[],stormClouds:[],
  mountainCtx:{save(){saved++;},restore(){restored++;},setTransform(...v){assert.deepEqual(v,[1,0,0,1,0,0]);identity++;},isPointInPath:()=>true,getImageData(){throw Error('GPU readback');}}});
 vm.runInContext(source('  function visibleDiscArea(', '  const moonAppearance='),c);assert.equal(c.visibleDiscArea(50,50,10),0);
 assert.equal(saved,1);assert.equal(restored,1);assert.equal(identity,1);
});

test('opacity masks reuse one tiny scratch canvas and keep only a single alpha byte per sample',()=>{
 let canvases=0,draws=0;
 const c={document:{createElement(){canvases++;return {width:0,height:0,getContext:()=>({clearRect(){},drawImage(){draws++;},getImageData(x,y,w,h){assert.equal(w*h,2048);const data=new Uint8ClampedArray(w*h*4);for(let i=3;i<data.length;i+=4)data[i]=137;return {data};}})};}}};
 vm.createContext(c);vm.runInContext(source('  function createCloudOcclusionMask(', '  let cloudTextureWorker='),c);
 const a=c.createCloudOcclusionMask({}),b=c.createCloudOcclusionMask({});assert.equal(canvases,1);assert.equal(draws,2);
 assert.equal(a.alpha.byteLength,2048);assert.notEqual(a.alpha,b.alpha);assert.ok([...a.alpha].every(v=>v===137));
});
