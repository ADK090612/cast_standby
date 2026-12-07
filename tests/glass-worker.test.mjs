import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
const runtime=await readFile(new URL('../adk-liquid-glass.js',import.meta.url),'utf8'),coreContext={window:{}};
vm.runInNewContext(await readFile(new URL('../adk-liquid-glass-core.js',import.meta.url),'utf8'),coreContext);
const core=coreContext.window.ADKLiquidGlassCore;
const part=(from,to)=>runtime.slice(runtime.indexOf(from),runtime.indexOf(to));

test('the worker returns the unchanged rounded glyph normal and height bytes at the same resolution',async()=>{
 const width=12,height=10,pixels=new Uint8ClampedArray(width*height*4);for(let y=2;y<8;y++)for(let x=3;x<9;x++)pixels[(y*width+x)*4+3]=255;
 class Canvas{constructor(w,h){this.width=w;this.height=h;this.data=new Uint8ClampedArray(w*h*4);}getContext(){return {drawImage:image=>this.data.set(image.data),getImageData:()=>({data:this.data}),putImageData:image=>this.data.set(image.data)};}async convertToBlob(){return {data:[...this.data]};}}
 let closed=0;const c={OffscreenCanvas:Canvas,ImageData:class{constructor(data){this.data=data;}},glyphVolume:core.glyphVolume};vm.createContext(c);vm.runInContext(part('    async function clockWorkerRender(', '    function stopClockWorker('),c);
 const result=await c.clockWorkerRender({id:7,w:width,h:height,bitmap:{width,height,data:pixels,close(){closed++;}}}),expected=core.glyphVolume(pixels,width,height);
 assert.equal(result.id,7);assert.equal(closed,1);assert.deepEqual(result.blobs[0].data,[...pixels]);assert.deepEqual(result.blobs[1].data,[...expected.normal]);assert.deepEqual(result.blobs[2].data,[...expected.volume]);
});

function harness(){
 const workers=[],revoked=[],made=[],posted=[],clocks=new Map(),clockJobs=new Map();let next=0,paints=0,closed=0,enabled=true;
 class Worker{constructor(){workers.push(this);}postMessage(job){posted.push(job);}terminate(){this.terminated=true;}}
 const c={clocks,clockJobs,clockWorker:null,clockWorkerURL:'',clockWorkerBusy:null,clockWorkerFailed:false,clockJobSequence:0,clockWorkerJobs:0,svgBackdrops:true,prefs:{distortion:38},Worker,OffscreenCanvas:class{},Blob,URL:{createObjectURL:()=>{const url='blob:'+ ++next;made.push(url);return url;},revokeObjectURL:url=>revoked.push(url)},core,clockWorkerRender(){},eligible:()=>enabled,queue:()=>paints++,document:{createElement:()=>({width:0,height:0,getContext:()=>({scale(){},measureText:()=>({width:100,fontBoundingBoxAscent:18,fontBoundingBoxDescent:4}),fillText(){}})})},createImageBitmap:async()=>({close(){closed++;}})};
 vm.createContext(c);vm.runInContext(part('    function releaseGlyphURLs(', '    function glyphNormals(')+part('    function stopClockWorker(', '    function clock(node,'),c);
 const node={isConnected:true,removeAttribute(){}},entry={layer:{},signature:'old'};clocks.set(node,entry);c.geometry=new WeakMap();
 const request=signature=>c.requestClockGlyph(node,entry,signature,signature,{fontStyle:'normal',fontWeight:'800',fontSize:'20px',fontFamily:'Pretendard',letterSpacing:'0px'},{width:100,height:22},3,106,28,2);
 const flush=async()=>{await Promise.resolve();await Promise.resolve();};
 const reply=(worker,job)=>worker.onmessage({data:{id:job.id,blobs:[{}, {}, {}]}});
 return {c,node,entry,workers,revoked,made,posted,request,flush,reply,get paints(){return paints;},get closed(){return closed;},disable(){enabled=false;}};
}

test('one shared worker coalesces newer requests and never installs a stale result',async()=>{
 const h=harness();h.request('first');await h.flush();const first=h.posted[0];h.request('second');h.request('latest');assert.equal(h.workers.length,1);assert.equal(h.c.clockJobs.size,1);
 h.reply(h.workers[0],first);await h.flush();assert.equal(h.entry.readyGlyph,null);assert.equal(h.posted.length,2);assert.equal(h.c.clockWorkerBusy.signature,'latest');
 h.reply(h.workers[0],h.posted[1]);assert.equal(h.entry.readyGlyph.signature,'latest');assert.equal(h.entry.readyGlyph.urls.length,3);assert.equal(h.paints,1);assert.equal(h.c.clockJobs.size,0);assert.equal(h.c.clockWorkerJobs,1);
});

test('pausing terminates pending work, discards late replies and releases uninstalled URLs',async()=>{
 const h=harness();h.request('first');await h.flush();const worker=h.workers[0],first=h.posted[0];h.reply(worker,first);const urls=[...h.entry.readyGlyph.urls];h.request('next');await h.flush();const next=h.posted[1];h.c.stopClockWorker();
 assert.equal(worker.terminated,true);assert.equal(h.c.clockWorkerBusy,null);assert.equal(h.c.clockJobs.size,0);assert.equal(h.entry.requestSignature,'');assert.ok(urls.every(url=>h.revoked.includes(url)));assert.equal(h.entry.readyGlyph,null);h.reply(worker,next);assert.equal(h.entry.readyGlyph,null);
});

test('worker errors fall back once without retry loops, and removed clocks release both image generations',async()=>{
 const h=harness();h.request('first');await h.flush();h.workers[0].onerror();assert.equal(h.c.clockWorkerFailed,true);assert.equal(h.c.workerClocks(),false);assert.equal(h.workers[0].terminated,true);assert.equal(h.paints,1);
 h.entry.urls=['current'];h.entry.retiredURLs=['retired'];h.entry.readyGlyph={urls:['ready']};h.c.clearClock(h.node,h.entry);assert.ok(['current','retired','ready'].every(url=>h.revoked.includes(url)));assert.equal(h.entry.layer.hidden,true);assert.equal(h.entry.urls,null);
});

test('a cancelled bitmap snapshot is closed before it can be transferred to a stopped worker',async()=>{
 const h=harness();h.request('first');h.c.stopClockWorker();await h.flush();assert.equal(h.posted.length,0);assert.equal(h.closed,1);
});
