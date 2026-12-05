import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import {deflateSync} from 'node:zlib';
const coreSource=await readFile(new URL('../adk-radar-core.js',import.meta.url),'utf8');
const runtimeSource=await readFile(new URL('../adk-radar.js',import.meta.url),'utf8');
const html=await readFile(new URL('../adk-app.html',import.meta.url),'utf8');
const NOW=Date.parse('2026-12-05T14:00:00+09:00'),LOCATION={lat:35.8555,lon:128.6506};
function loadCore(clock={now:NOW}) {
 const window={},c={window,Blob,DecompressionStream,TextDecoder,Uint8Array,atob,Date:class extends Date{static now(){return clock.now;}}};
 vm.runInNewContext(coreSource,c);return window.ADKRadarCore;
}
const core=loadCore();
const observation=(extra={})=>({version:1,rate:5.62,observedAt:NOW-20*60000,observedTime:'202612051340',targetLat:LOCATION.lat,targetLon:LOCATION.lon,gridKm:1,gridX:634,gridY:571,distanceKm:.111,compType:'W',qcType:'NQC',...extra});
function fixture(cells=[[634,571,4.25]],changes={}) {
 const empty=Array(960).fill('-127').join(','),rows=Array(1200).fill(empty),changed=new Map();
 for(const [x,y,value] of cells){if(!changed.has(y))changed.set(y,empty.split(','));changed.get(y)[x]=String(value);}
 for(const [y,row] of changed)rows[y]=row.join(',');
 return {dateTime:'202612051340',xdim:960,ydim:1200,gridKm:1,lat:30.596533,lon:121.808304,compType:'W',qcType:'NQC',cappiCompressData:deflateSync(rows.join('\r\n')+'\r\n').toString('base64'),...changes};
}
test('KST timestamps, delivery delay and freshness are independent of the browser timezone',()=>{
 assert.equal(core.timestamp('202612051340'),NOW-20*60000);
 assert.equal(core.timestamp('202602300000'),NaN);assert.equal(core.timestamp('202613010000'),NaN);
 assert.deepEqual(Array.from(core.queryTimes(NOW)),['202612051340','202612051330']);
 assert.equal(core.fresh(observation(),NOW+25*60000),true);assert.equal(core.fresh(observation(),NOW+25*60000+1),false);
 assert.equal(core.fresh(observation({observedAt:NOW+3*60000}),NOW),false);
});
test('Lambert grid origin and Manchon target are correct, with unsupported grids rejected',()=>{
 const origin=core.project(30.596533,121.808304);assert.ok(Math.abs(origin.x+400)<.001);assert.ok(Math.abs(origin.y+800)<.001);
 const point=core.gridPoint(fixture(),LOCATION.lat,LOCATION.lon);assert.equal(point.nearestX,634);assert.equal(point.nearestY,571);
 assert.throws(()=>core.gridPoint(fixture([],{gridKm:.5}),LOCATION.lat,LOCATION.lon),/GRID/);
 assert.throws(()=>core.gridPoint(fixture([],{lat:undefined}),LOCATION.lat,LOCATION.lon),/GRID/);
 assert.throws(()=>core.gridPoint(fixture(),0,0),/OUTSIDE/);
 assert.equal(core.supportsLocation(0,0),false);assert.equal(core.supportsLocation(LOCATION.lat,LOCATION.lon),true);
});
test('compressed grid extracts the nearest valid location, including a legitimate dry zero',async()=>{
 const value=await core.decode(fixture([[634,571,0],[635,571,50]]),LOCATION.lat,LOCATION.lon,NOW);
 assert.equal(value.rate,0);assert.equal(value.gridX,634);assert.equal(value.gridY,571);
 assert.ok(value.distanceKm<.2);assert.equal(core.validObservation(value,LOCATION.lat,LOCATION.lon,NOW),true);
});
test('missing coverage never becomes zero and nearby fallback chooses distance rather than the highest rainfall',async()=>{
 const value=await core.decode(fixture([[634,571,-128],[635,571,1.25],[636,571,80]]),LOCATION.lat,LOCATION.lon,NOW);
 assert.equal(value.rate,1.25);assert.equal(value.gridX,635);assert.ok(value.distanceKm>1&&value.distanceKm<1.2);
 await assert.rejects(core.decode(fixture([[638,571,9]]),LOCATION.lat,LOCATION.lon,NOW),/NO_COVERAGE/);
 await assert.rejects(core.decode(fixture([[634,571,-9999]]),LOCATION.lat,LOCATION.lon,NOW),/NO_COVERAGE/);
});
test('stale, corrupt and truncated compressed responses are rejected',async()=>{
 await assert.rejects(core.decode(fixture(),LOCATION.lat,LOCATION.lon,NOW+26*60000),/STALE/);
 await assert.rejects(core.decode(fixture([],{cappiCompressData:'not-base64!'}),LOCATION.lat,LOCATION.lon,NOW),/ENCODING/);
 await assert.rejects(core.decode(fixture([],{cappiCompressData:deflateSync('1,2\r\n').toString('base64')}),LOCATION.lat,LOCATION.lon,NOW),/DIMENSIONS/);
});
test('API metadata must match the requested time, QC and weighted composite',()=>{
 const payload=item=>({response:{header:{resultCode:'00'},body:{items:{item}}}}),item=fixture();
 assert.equal(core.responseItem(payload(item),item.dateTime),item);
 assert.throws(()=>core.responseItem(payload({...item,compType:'M'}),item.dateTime),/METADATA/);
 assert.throws(()=>core.responseItem(payload(item),'202612051330'),/METADATA/);
 assert.throws(()=>core.responseItem({response:{header:{resultCode:'03'}}},item.dateTime),/NO_DATA/);
});
test('saved observations reject invalid types, other locations, future dates and bad values',()=>{
 for(const change of [{rate:'5.62'},{rate:-127},{distanceKm:'0.1'},{distanceKm:3.1},{observedTime:'202612051330'},{targetLat:35.9},{observedAt:NOW+180000}])
  assert.equal(core.validObservation(observation(change),LOCATION.lat,LOCATION.lon,NOW),false);
});
test('radar merge preserves model phase and meteorology without mutating the original object',()=>{
 const data=Object.freeze({temperature:-3,humidity:86,gust:32,code:73,totalRate:.1,rainRate:0,snowRate:.1,showersRate:0});
 const wet=core.combine(observation(), 'snow',10,data);assert.equal(wet.kind,'snow');assert.equal(wet.precipitationData.snowRate,5.62);
 for(const key of ['temperature','humidity','gust','code'])assert.equal(wet.precipitationData[key],data[key]);
 assert.equal(data.totalRate,.1);assert.equal(core.combine(observation({rate:0}),'rain',90,data).kind,'none');
 assert.equal(core.combine(observation(),'none',0,data).kind,'rain');
});
function harness({enabled=true,staged=false,hidden=false,theme='weather',cache=new Map(),delayed=false,locks=null}={}) {
 const clock={now:NOW},actual=loadCore(clock),requests=[],waiting=[],timers=new Map();let timerId=0,decodeCount=0,responseCode='00',modelRate=5.62;
 const window=new EventTarget();window.ADKRuntime={staged,stopped:false};
 window.ADKRadarCore={...actual,decode:async(item,lat,lon)=>{decodeCount++;return observation({rate:modelRate,observedAt:actual.timestamp(item.dateTime),observedTime:String(item.dateTime),targetLat:lat,targetLon:lon});}};
 const document=new EventTarget();Object.assign(document,{hidden,readyState:'complete',documentElement:{dataset:{theme}}});
 const c={window,document,navigator:{onLine:true,locks},localStorage:{getItem:key=>cache.get(key)||null,setItem:(key,value)=>cache.set(key,value)},
  URL,URLSearchParams,AbortController,AbortSignal,DOMException,Event,Blob,queueMicrotask,Date:class extends Date{static now(){return clock.now;}},
  setTimeout:(fn,delay)=>{timers.set(++timerId,{fn,delay});return timerId;},clearTimeout:id=>timers.delete(id),
  fetch:async(url,options)=>{const request={url:new URL(url),options};requests.push(request);
   if(delayed)await new Promise((resolve,reject)=>{waiting.push(resolve);options.signal.addEventListener('abort',()=>reject(new DOMException('Aborted','AbortError')),{once:true});});
   const payload={response:{header:{resultCode:responseCode},body:{items:{item:{dateTime:request.url.searchParams.get('dateTime'),compType:'W',qcType:'NQC'}}}}};
   return {ok:true,headers:new Headers(),text:async()=>JSON.stringify(payload)};}};
 vm.runInNewContext(runtimeSource,c);
 window.ADKRadar.configure({...LOCATION,enabled});
 const fire=async(type,detail)=>{const event=new Event(type);if(detail)event.detail=detail;window.dispatchEvent(event);await flush();};
 const flush=async()=>{for(let i=0;i<8;i++)await new Promise(resolve=>setImmediate(resolve));};
 return {window,c,document,requests,waiting,timers,cache,clock,fire,flush,snapshot:window.ADKRadar.snapshot,decodeCount:()=>decodeCount,
  respond:code=>{responseCode=code;},rate:rate=>{modelRate=rate;},tick:async(ms=600000)=>{clock.now+=ms;const tasks=[...timers.values()];timers.clear();for(const task of tasks)task.fn();await flush();}};
}
test('radar schedules one ten-minute lookup, coalesces refreshes and saves only a small observation',async()=>{
 const h=harness({delayed:true});await h.flush();assert.equal(h.requests.length,1);
 h.window.ADKRadar.refresh();h.window.ADKRadar.refresh();assert.equal(h.requests.length,1);
 h.waiting[0]();await h.flush();assert.equal(h.snapshot().status,'ready');assert.equal(h.decodeCount(),1);
 assert.equal(h.timers.size,1);assert.equal([...h.timers.values()][0].delay,600000);
 assert.ok([...h.cache.values()][0].length<500);assert.equal(h.requests[0].url.searchParams.get('compType'),'W');
 const data={totalRate:1,temperature:8,code:63},a=h.window.ADKRadar.selection('rain',40,data);
 assert.equal(h.window.ADKRadar.selection('rain',40,data),a,'No per-frame merged-object allocation');
 assert.equal(a.precipitationData.totalRate,5.62);assert.equal(data.totalRate,1);
});
function workerHarness(delayed=false) {
 const h=harness(),workers=[],urls=new Set(),replies=[];
 h.c.URL=class extends URL{static createObjectURL(){const url='blob:radar-'+workers.length;urls.add(url);return url;}static revokeObjectURL(url){urls.delete(url);}};
 h.c.Worker=class{constructor(){this.terminated=false;workers.push(this);}terminate(){this.terminated=true;}postMessage(data){
  const reply=()=>this.onmessage?.({data:{observation:observation({observedTime:data.item.dateTime,observedAt:core.timestamp(data.item.dateTime),targetLat:data.lat,targetLon:data.lon})}});
  if(delayed)replies.push(reply);else queueMicrotask(reply);
 }};
 return {...h,workers,urls,replies};
}
test('successful worker decoding releases the worker, message handlers, timeout and object URL',async()=>{
 const h=workerHarness();await h.flush();assert.equal(h.snapshot().status,'ready');assert.equal(h.decodeCount(),0);
 assert.equal(h.workers.length,1);assert.equal(h.workers[0].terminated,true);assert.equal(h.workers[0].onmessage,null);assert.equal(h.workers[0].onerror,null);
 assert.equal(h.urls.size,0);assert.equal(h.timers.size,1);assert.equal([...h.timers.values()][0].delay,600000);
});
test('cancelling a decoding worker releases resources and a late worker reply cannot publish data',async()=>{
 const h=workerHarness(true);await h.flush();assert.equal(h.workers.length,1);assert.equal(h.urls.size,1);
 h.window.ADKRadar.configure({...LOCATION,enabled:false});await h.flush();h.replies[0]();await h.flush();
 assert.equal(h.workers[0].terminated,true);assert.equal(h.urls.size,0);assert.equal(h.timers.size,0);assert.equal(h.cache.size,0);
});
test('manual, staged, hidden, other themes and developer simulations never start a radar request',async()=>{
 for(const options of [{enabled:false},{staged:true},{hidden:true},{theme:'dark'}]){const h=harness(options);await h.flush();assert.equal(h.requests.length,0);assert.equal(h.timers.size,0);}
 const h=harness({staged:true});h.window.__dashboardDeveloperSceneOverride={active:true};h.window.ADKRuntime.staged=false;
 await h.fire('standby-stage-activated');assert.equal(h.requests.length,0);assert.equal(h.window.ADKRadar.selection('rain',50,{}),null);
 h.window.__dashboardDeveloperSceneOverride=null;await h.fire('standby-weather-scene-change');assert.equal(h.requests.length,1);
});
test('a configured location outside the supported radar grid makes no download and keeps the model fallback',async()=>{
 const h=harness({enabled:false});h.window.ADKRadar.configure({lat:0,lon:0,enabled:true});await h.flush();
 assert.equal(h.requests.length,0);assert.equal(h.snapshot().status,'outside');assert.match(h.window.ADKRadar.statusText(),/기존 Open-Meteo/);
});
test('disabling radar or changing coordinates aborts old requests and prevents stale state from winning',async()=>{
 const h=harness({delayed:true});await h.flush();const previous=h.requests[0];
 h.window.ADKRadar.configure({...LOCATION,enabled:false});await h.flush();assert.equal(previous.options.signal.aborted,true);
 h.waiting[0]();await h.flush();assert.equal(h.cache.size,0);assert.equal(h.window.ADKRadar.selection('rain',90,{}),null);
 h.window.ADKRadar.configure({lat:35.86,lon:128.66,enabled:true});await h.flush();assert.equal(h.requests.length,2);
 h.waiting[1]();await h.flush();assert.equal(h.snapshot().observation.targetLat,35.86);
});
test('fresh cached radar survives an outage, then expires into the unchanged model fallback',async()=>{
 const first=harness();await first.flush();const h=harness({cache:first.cache});await h.flush();assert.equal(h.requests.length,0);
 h.c.navigator.onLine=false;await h.fire('offline');assert.equal(h.window.ADKRadar.selection('rain',50,{}).source,'kma-radar');
 h.clock.now+=26*60000;assert.equal(h.window.ADKRadar.selection('rain',50,{}),null);assert.match(h.window.ADKRadar.statusText(),/기존 Open-Meteo/);
 h.c.navigator.onLine=true;await h.fire('online');assert.equal(h.requests.length,1);assert.equal(h.snapshot().status,'ready');
});
test('no-data retries are bounded, failures never fabricate dry zero or overwrite the previous observation',async()=>{
 const h=harness({enabled:false});h.respond('03');h.window.ADKRadar.configure({...LOCATION,enabled:true});await h.flush();
 assert.equal(h.requests.length,2);assert.equal(h.cache.size,0);assert.equal(h.window.ADKRadar.selection('rain',80,{}),null);
 assert.equal([...h.timers.values()][0].delay,180000);h.respond('30');await h.tick(180000);assert.equal(h.requests.length,3);
 assert.equal([...h.timers.values()][0].delay,1800000);
});
test('hidden, settings, simulation, theme and runtime transitions release pending requests and timers',async()=>{
 const h=harness();await h.flush();h.document.hidden=true;h.document.dispatchEvent(new Event('visibilitychange'));assert.equal(h.timers.size,0);
 h.document.hidden=false;h.document.dispatchEvent(new Event('visibilitychange'));await h.flush();assert.equal(h.timers.size,1);
 await h.fire('standby-settings-visibility-change',{open:true});assert.equal(h.timers.size,0);
 await h.fire('standby-settings-visibility-change',{open:false});assert.equal(h.timers.size,1);
 h.window.__dashboardDeveloperSceneOverride={active:true};await h.fire('standby-weather-scene-change');assert.equal(h.timers.size,0);
 h.window.__dashboardDeveloperSceneOverride=null;await h.fire('standby-weather-scene-change');assert.equal(h.timers.size,1);
 h.document.documentElement.dataset.theme='dark';await h.fire('standby-theme-change');assert.equal(h.timers.size,0);
 await h.fire('standby-runtime-stop');assert.equal(h.snapshot().stopped,true);assert.equal(h.window.ADKRadar.selection('rain',90,{}),null);
});
test('two tabs serialize grid downloads and share the small observation',async()=>{
 const cache=new Map();let queue=Promise.resolve();const locks={request(_key,_options,action){const task=queue.then(action);queue=task.catch(()=>{});return task;}};
 const first=harness({cache,locks}),second=harness({cache,locks});await first.flush();await second.flush();
 assert.equal(first.requests.length+second.requests.length,1);assert.equal(second.snapshot().status,'ready');
});
test('app selection keeps manual and timeline states, simulation priority and the original model object',()=>{
 const start=html.indexOf('  function computeWeatherVisualState('),end=html.indexOf('  function weatherVisualState(',start);
 const model={totalRate:.2},state={mode:'live',reflectWeather:true,time:'auto',kind:'snow',amount:12,precipitationData:model,timelinePrecipitation:'none'};
 const c={state,window:{ADKRadar:{selection:()=>({kind:'snow',amount:60,precipitationData:{totalRate:6},source:'kma-radar'})}}};vm.createContext(c);vm.runInContext(html.slice(start,end),c);
 assert.equal(c.computeWeatherVisualState().source,'kma-radar');assert.equal(state.precipitationData,model);assert.equal(state.amount,12);
 state.mode='manual';assert.equal(c.computeWeatherVisualState().amount,12);state.mode='live';state.reflectWeather=false;assert.equal(c.computeWeatherVisualState().amount,12);
 state.reflectWeather=true;state.time='timeline';assert.equal(c.computeWeatherVisualState().kind,'none');
 c.window.__dashboardDeveloperSceneOverride={active:true,kind:'rain',amount:88};assert.equal(c.computeWeatherVisualState().amount,88);
});
