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

function harness({autoDecode=true}={}){
 const workers=[],revoked=[],made=[],posted=[],images=[],clocks=new Map(),clockJobs=new Map(),filters=new Map();let next=0,paints=0,closed=0,enabled=true;
 class Worker{constructor(){workers.push(this);}postMessage(job){posted.push(job);}terminate(){this.terminated=true;}}
 const c={clocks,clockJobs,filters,clockWorker:null,clockWorkerURL:'',clockWorkerBusy:null,clockWorkerFailed:false,clockJobSequence:0,clockWorkerJobs:0,svgBackdrops:true,prefs:{distortion:38},Worker,OffscreenCanvas:class{},Image:class{constructor(){images.push(this);}decode(){return autoDecode?Promise.resolve():new Promise((resolve,reject)=>{this.resolve=resolve;this.reject=reject;});}},Blob,URL:{createObjectURL:()=>{const url='blob:'+ ++next;made.push(url);return url;},revokeObjectURL:url=>revoked.push(url)},core,clockWorkerRender(){},eligible:()=>enabled,queue:()=>paints++,document:{createElement:()=>({width:0,height:0,getContext:()=>({scale(){},measureText:()=>({width:100,fontBoundingBoxAscent:18,fontBoundingBoxDescent:4}),fillText(){}})})},createImageBitmap:async()=>({close(){closed++;}})};
 const filter=key=>{const f={key,id:key,filter:{remove(){}},point:{getAttribute:()=>0},shine:{getAttribute:()=>.4}};filters.set(key,f);return f;};c.makeFilter=filter;c.specularFilter=e=>filter('gloss-'+e.key);c.attr=()=>{};
 vm.createContext(c);vm.runInContext(part('    function releaseGlyphURLs(', '    function glyphNormals(')+part('    function stageClockGlyph(', '    function clock(node,'),c);
 const node={id:'simple-weather-time',isConnected:true,removeAttribute(){}},entry={key:'clock-time',layer:{},signature:'old'};clocks.set(node,entry);c.geometry=new WeakMap();
 const request=signature=>c.requestClockGlyph(node,entry,signature,signature,{fontStyle:'normal',fontWeight:'800',fontSize:'20px',fontFamily:'Pretendard',letterSpacing:'0px'},{width:100,height:22},3,106,28,2);
 const flush=async()=>{for(let i=0;i<8;i++)await Promise.resolve();};
 const reply=(worker,job)=>worker.onmessage({data:{id:job.id,blobs:[{}, {}, {}]}});
 return {c,node,entry,workers,revoked,made,posted,images,request,flush,reply,get paints(){return paints;},get closed(){return closed;},disable(){enabled=false;}};
}

test('one shared worker coalesces newer requests and never installs a stale result',async()=>{
 const h=harness();h.request('first');await h.flush();const first=h.posted[0];h.request('second');h.request('latest');assert.equal(h.workers.length,1);assert.equal(h.c.clockJobs.size,1);
 h.reply(h.workers[0],first);await h.flush();assert.equal(h.entry.readyGlyph,null);assert.equal(h.posted.length,2);assert.equal(h.c.clockWorkerBusy.signature,'latest');
 h.reply(h.workers[0],h.posted[1]);await h.flush();assert.equal(h.entry.readyGlyph.signature,'latest');assert.equal(h.entry.readyGlyph.urls.length,3);assert.equal(h.paints,1);assert.equal(h.c.clockJobs.size,0);assert.equal(h.c.clockWorkerJobs,1);
});

test('pausing terminates pending work, discards late replies and releases uninstalled URLs',async()=>{
 const h=harness();h.request('first');await h.flush();const worker=h.workers[0],first=h.posted[0];h.reply(worker,first);await h.flush();const urls=[...h.entry.readyGlyph.urls];h.request('next');await h.flush();const next=h.posted[1];h.c.stopClockWorker();
 assert.equal(worker.terminated,true);assert.equal(h.c.clockWorkerBusy,null);assert.equal(h.c.clockJobs.size,0);assert.equal(h.entry.requestSignature,'');assert.ok(urls.every(url=>h.revoked.includes(url)));assert.equal(h.entry.readyGlyph,null);h.reply(worker,next);assert.equal(h.entry.readyGlyph,null);
});

test('worker errors fall back once without retry loops, and removed clocks release both image generations',async()=>{
 const h=harness();h.request('first');await h.flush();h.workers[0].onerror();assert.equal(h.c.clockWorkerFailed,true);assert.equal(h.c.workerClocks(),false);assert.equal(h.workers[0].terminated,true);assert.equal(h.paints,1);
 h.entry.urls=['current'];h.entry.retiredURLs=['retired'];h.entry.readyGlyph={urls:['ready']};h.c.clearClock(h.node,h.entry);assert.ok(['current','retired','ready'].every(url=>h.revoked.includes(url)));assert.equal(h.entry.layer.hidden,true);assert.equal(h.entry.urls,null);
});

test('a cancelled bitmap snapshot is closed before it can be transferred to a stopped worker',async()=>{
 const h=harness();h.request('first');h.c.stopClockWorker();await h.flush();assert.equal(h.posted.length,0);assert.equal(h.closed,1);
});

test('a new glyph waits for every PNG decode and prepares separate filters without altering the displayed generation',async()=>{
 const h=harness({autoDecode:false}),old={filter:{remove(){throw Error('Displayed filter removed before replacement');}}};h.c.filters.set('clock-time-active',old);h.entry.opticalKey='clock-time-active';
 h.request('next');await h.flush();h.reply(h.workers[0],h.posted[0]);assert.equal(h.entry.readyGlyph,null);assert.equal(h.entry.signature,'old');assert.equal(h.images.length,3);
 h.images[0].resolve();h.images[1].resolve();await h.flush();assert.equal(h.entry.readyGlyph,null);assert.equal(h.c.filters.size,1);
 h.images[2].resolve();await h.flush();assert.equal(h.entry.readyGlyph.signature,'next');assert.equal(h.entry.opticalKey,'clock-time-active');assert.equal(h.c.filters.get('clock-time-active'),old);assert.notEqual(h.entry.readyGlyph.filterKey,h.entry.opticalKey);assert.equal(h.c.filters.size,3);assert.equal(h.paints,1);
});

test('superseded or stopped decodes release URLs and cannot install a late clock generation',async()=>{
 for(const cancel of ['supersede','stop']){const h=harness({autoDecode:false});h.request('first');await h.flush();h.reply(h.workers[0],h.posted[0]);const urls=[...h.entry.loadingGlyph.urls],images=[...h.images];
 if(cancel==='supersede')h.request('newer');else h.c.stopClockWorker();for(const image of images)image.resolve();await h.flush();assert.equal(h.entry.readyGlyph,null);assert.equal(h.c.filters.size,0);assert.equal(h.paints,0);assert.ok(urls.every(url=>h.revoked.includes(url)));}
});

test('clock rollover preserves its displayed lens during decoding and commits matching clip, normal and gloss together',()=>{
 for(const [id,text]of [['simple-weather-time','00:00:00'],['simple-weather-date','2027년 01월 01일'],['weather-modern-seconds',':00']]){
  let writes=0,clips=0;const css=()=>({setProperty(){writes++;}}),owner={dataset:{}},node={id,textContent:text,closest:()=>owner,hasAttribute:()=>true,style:{getPropertyValue:()=>''}},style={fontFamily:'Pretendard',fontSize:'80px',fontWeight:'800',fontStyle:'normal',letterSpacing:'0px'},rect={left:20,top:30,width:200,height:100};
  const signature=[text,206,106,style.fontFamily,style.fontSize,style.fontWeight,style.fontStyle,style.letterSpacing,1,true].join('|'),oldGlyph={urls:['old']},entry={key:'clock-'+id,opticalKey:'old-key',signature:'old',normal:'old-normal',mask:'old-mask',heightMask:'old-height',currentGlyph:oldGlyph,loadingGlyph:{signature},fill:{style:css()},specular:{style:{},hidden:false},layer:{style:{},hidden:false}};
  const used=new Set(),c={core,prefs:core.preferences(),clocks:new Map([[node,entry]]),filters:new Map([['old-key',{}],['gloss-old-key',{}]]),geometry:new WeakMap(),reduced:()=>false,maskSupported:true,svgBackdrops:true,devicePixelRatio:1,workerClocks:()=>true,requestClockGlyph(){},releaseGlyphURLs(){},glyphClip(e,t){assert.equal(t,text);clips++;},makeFilter(key,w,h,normal){assert.equal(key,'new-key');assert.equal(normal,'new-normal');return {id:'new-lens'};},specularFilter(e){assert.equal(e.opticalKey,'new-key');assert.equal(e.heightMask,'new-height');return {id:'new-gloss',key:'gloss-new-key'};},masksBuilt:0,mapsBuilt:0};
  vm.createContext(c);vm.runInContext(part('    function clock(node,','    function syncControls('),c);c.clock(node,used,{visible:true,style,textRect:rect,opacity:1});assert.equal(writes,0);assert.equal(clips,0);assert.equal(entry.signature,'old');assert.ok(used.has('old-key'));assert.ok(used.has('gloss-old-key'));assert.equal(entry.layer.hidden,false);
  entry.readyGlyph={signature,filterKey:'new-key',urls:['new'],mask:'new-mask',normal:'new-normal',height:'new-height',sx:1,sy:1,ascent:70};c.clock(node,new Set(),{visible:true,style,textRect:rect,opacity:1});assert.equal(clips,1);assert.equal(entry.signature,signature);assert.equal(entry.layer.hidden,false);assert.equal(entry.retiredGlyph,oldGlyph);assert.equal(entry.specular.style.filter,'url("#new-gloss")');assert.equal(c.masksBuilt,1);assert.equal(c.mapsBuilt,1);
 }
});

test('a decode failure after worker fallback exposes the original clock without an endless retry queue',async()=>{
 const h=harness({autoDecode:false});h.request('first');await h.flush();h.reply(h.workers[0],h.posted[0]);h.c.clockWorkerFailed=true;h.images[0].reject(Error('decode failed'));await h.flush();assert.equal(h.paints,0);assert.equal(h.entry.layer.hidden,true);assert.equal(h.entry.loadingGlyph,null);assert.equal(h.c.filters.size,0);
});
