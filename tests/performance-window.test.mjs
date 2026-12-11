import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
const source=await readFile(new URL('../adk-diagnostics.js',import.meta.url),'utf8');
function harness(){
 let now=1000,next=0,reads=0;
 const jobs=new Map(),nodes=new Map(),observers=[];
 const node=id=>{if(!nodes.has(id))nodes.set(id,{dataset:{},checked:false,textContent:'',classList:{contains:()=>false}});return nodes.get(id);};
 const context={window:{__dashboardDeveloperOptionsEnabled:()=>true,dispatchEvent(){},PerformanceObserver:true,ADKLiquidGlass:{snapshot(){reads++;return {lastCostMs:0,filters:1};}}},document:{hidden:false,getElementById:node,querySelectorAll:()=>[],body:{classList:{contains:()=>false}},documentElement:{dataset:{theme:'weather'}}},performance:{now:()=>now},innerWidth:1440,innerHeight:900,devicePixelRatio:2,URL,Date,Float64Array,Float32Array,CustomEvent:class{},requestAnimationFrame(fn){jobs.set(++next,fn);return next;},cancelAnimationFrame:id=>jobs.delete(id),setInterval(fn){jobs.set(++next,fn);return next;},clearInterval:id=>jobs.delete(id),PerformanceObserver:class{static supportedEntryTypes=['longtask','long-animation-frame'];constructor(fn){this.fn=fn;observers.push(this);}observe(){this.connected=true;}disconnect(){this.connected=false;}}};
 vm.runInNewContext(source.replace('    window.ADKDiagnostics=',`    render=()=>{};syncOverlayPosition=()=>{};window.test={createFrameWindow,addFrame,frameStatistics,measureFrame,tick,syncSampling,resetPerformance,startBenchmark,stopBenchmark,record,get logs(){return logs},enable(){active=true;performanceEnabled=true},configure({performance=performanceEnabled,overlay=overlayEnabled}={}){performanceEnabled=performance;overlayEnabled=overlay},get samples(){return samples}};window.ADKDiagnostics=`),context);
 return {context,api:context.window.test,diagnostics:context.window.ADKDiagnostics,jobs,nodes,observers,frame(at){const [id,fn]=[...jobs].find(([,fn])=>fn.name==='measureFrame');jobs.delete(id);fn(at);},set now(n){now=n},get reads(){return reads}};
}
test('frame percentiles use the bounded rolling window and exclude expired samples',()=>{
 const h=harness(),a=h.api,w=a.createFrameWindow();a.addFrame(w,1,999);[10,20,30,40,50,60,70,80,90,100].forEach((ms,i)=>a.addFrame(w,10000+i,ms));a.addFrame(w,10010,NaN);
 const s=a.frameStatistics(w,16000);assert.equal(s.count,10);assert.equal(s.median,50);assert.equal(s.p95,100);assert.equal(s.mean,55);assert.equal(s.max,100);assert.equal(s.over50,5);assert.equal(s.low1FPS,10);
 for(let i=0;i<10000;i++)a.addFrame(w,20000+i,16);assert.equal(w.size,4096);assert.equal(a.frameStatistics(w,30000).count,4096);
 assert.equal(a.frameStatistics(w,100000).median,null);
});
test('disabled or hidden diagnostics do not sample frames or read renderers; closing the panel pauses unless home display is enabled',()=>{
 const h=harness();h.api.enable();h.nodes.set('settings-modal',{classList:{contains:()=>true}});h.api.syncSampling();h.api.tick();assert.equal(h.jobs.size,0);assert.equal(h.reads,0);
 h.api.configure({overlay:true});h.api.syncSampling();assert.equal(h.jobs.size,2);assert.equal(h.diagnostics.state.sampling,true);assert.equal(h.observers.filter(o=>o.connected).length,2);
 h.context.document.hidden=true;h.api.syncSampling();h.api.tick();assert.equal(h.jobs.size,0);assert.equal(h.reads,0);assert.ok(h.observers.every(o=>!o.connected));
 h.context.document.hidden=false;h.api.configure({performance:false,overlay:false});h.api.syncSampling();assert.equal(h.jobs.size,0);
});
test('pausing and resuming never records background time as a long frame',()=>{
 const h=harness();h.api.enable();h.api.configure({overlay:true});h.api.syncSampling();h.api.measureFrame(1000);h.api.measureFrame(1017);h.context.document.hidden=true;h.api.syncSampling();h.now=40000;h.context.document.hidden=false;h.api.syncSampling();h.api.measureFrame(40000);h.api.measureFrame(40017);h.now=41000;h.api.tick();const s=h.diagnostics.snapshot();assert.equal(s.latest.frames.max,17);assert.equal(s.latest.frames.count,1);
});
test('15 second measurement completes on the existing tick, exports the same snapshot, and reset preserves logs',()=>{
 const h=harness();h.api.enable();h.api.startBenchmark();assert.equal(h.diagnostics.state.benchmarking,true);assert.equal(h.jobs.size,2);
 for(let i=0;i<=900;i++)h.frame(1000+i*1000/60);h.now=16001;h.api.tick();const snapshot=h.diagnostics.snapshot();assert.equal(snapshot.benchmark.status,'완료');assert.ok(snapshot.benchmark.frames.count>=899);assert.ok(snapshot.benchmark.frames.median>16.6&&snapshot.benchmark.frames.median<16.8);assert.equal(h.jobs.size,2,'no benchmark-only timer or RAF');assert.equal(h.api.samples.length,1);assert.equal(h.api.samples[0].frames.median,snapshot.latest.frames.median);snapshot.latest.frames.median=999;assert.notEqual(h.diagnostics.snapshot().latest.frames.median,999);
 h.api.logs.push({data:'keep'});h.api.resetPerformance();assert.equal(h.api.logs.length,1);assert.equal(h.diagnostics.state.frameSamples,0);assert.equal(h.diagnostics.snapshot().benchmark,null);
});
test('hiding a running measurement cancels it explicitly instead of claiming a complete result',()=>{
 const h=harness();h.api.enable();h.api.startBenchmark();h.now=2000;h.context.document.hidden=true;h.api.syncSampling();assert.equal(h.diagnostics.snapshot().benchmark.status,'화면 숨김으로 중단');assert.equal(h.diagnostics.state.benchmarking,false);assert.equal(h.jobs.size,0);
});
