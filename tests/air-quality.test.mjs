import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
const source=await readFile(new URL('../adk-air-quality.js',import.meta.url),'utf8');
const payload=(pm10='52',pm25='36',extra={})=>({response:{header:{resultCode:'00'},body:{items:[{dataTime:'2026-12-03 08:00',pm10Value:pm10,pm25Value:pm25,pm10Grade1h:'2',pm25Grade1h:'3',...extra}]}}});
function harness({online=true,cache=new Map(),response=payload(),delayed=false,staged=false,clock={now:Date.parse('2026-12-03T08:20:00+09:00')},locks=null}={}){
 const events=new Map(),intervals=new Map(),requests=[],waiting=[];let next=0,fail=false;
 class Element{constructor(){this.dataset={};this.children=[];this._text='';}set textContent(value){this._text=String(value);this.children=[];}get textContent(){return this._text+this.children.map(c=>c.textContent).join('');}append(...nodes){this.children.push(...nodes);}replaceChildren(...nodes){this._text='';this.children=nodes;}setAttribute(){}}
 const display=new Element(),window={ADKRuntime:{staged,stopped:false},addEventListener(type,fn){if(!events.has(type))events.set(type,new Set());events.get(type).add(fn);},removeEventListener(type,fn){events.get(type)?.delete(fn);}};
 const c={window,document:{readyState:'complete',getElementById:()=>display,createElement:()=>new Element()},URL,URLSearchParams,AbortController,AbortSignal,Date:class extends Date{static now(){return clock.now;}},navigator:{onLine:online,locks},localStorage:{getItem:key=>cache.get(key)||null,setItem:(key,value)=>cache.set(key,value)},setInterval(fn,ms){intervals.set(++next,{fn,ms});return next;},clearInterval:id=>intervals.delete(id),fetch:async(url,options)=>{requests.push({url:new URL(url),options});if(delayed)await new Promise((resolve,reject)=>{waiting.push(resolve);options.signal.addEventListener('abort',()=>reject(options.signal.reason),{once:true});});if(fail)throw Error('Network failure');return {ok:true,json:async()=>response};}};
 vm.createContext(c);vm.runInContext(source,c);
 const flush=()=>new Promise(resolve=>setImmediate(resolve));
 return {c,window,display,events,intervals,requests,waiting,cache,clock,flush,fire:async type=>{for(const fn of [...(events.get(type)||[])])fn({key:'dashboardAirQualityV1:만촌동'});await flush();},failure:()=>{fail=true;},respond:value=>{response=value;},snapshot:()=>window.ADKAirQuality.snapshot()};
}
test('AirKorea request uses the measurement endpoint, station and JSON without double encoding its key',async()=>{
 const h=harness();await h.flush();assert.equal(h.requests.length,1);const {url,options}=h.requests[0];assert.equal(url.origin,'https://apis.data.go.kr');assert.ok(url.pathname.endsWith('/getMsrstnAcctoRltmMesureDnsty'));assert.equal(url.searchParams.get('stationName'),'만촌동');assert.equal(url.searchParams.get('returnType'),'json');assert.equal(url.searchParams.get('ver'),'1.5');assert.equal(options.cache,'no-store');assert.equal(h.snapshot().state,'ready');assert.match(h.display.textContent,/52 ㎍\/㎥.*보통/);assert.match(h.display.textContent,/36 ㎍\/㎥.*나쁨/);
});
test('15-minute refresh has one timer, reuses fresh data, and cancels the timer on runtime shutdown',async()=>{
 const h=harness();await h.flush();assert.equal(h.intervals.size,1);const timer=[...h.intervals.values()][0];assert.equal(timer.ms,900000);await h.window.ADKAirQuality.refresh();assert.equal(h.requests.length,1);h.clock.now+=900000;timer.fn();await h.flush();assert.equal(h.requests.length,2);await h.fire('standby-runtime-stop');assert.equal(h.intervals.size,0);assert.equal(h.snapshot().stopped,true);await h.window.ADKAirQuality.refresh({force:true});assert.equal(h.requests.length,2);
});
test('PM10 and PM2.5 colors use their own concentration ranges including every threshold',async()=>{
 for(const [type,values] of [['pm10',[[0,1],[30,1],[31,2],[80,2],[81,3],[150,3],[151,4]]],['pm25',[[0,1],[15,1],[16,2],[35,2],[36,3],[75,3],[76,4]]]])for(const [value,grade] of values){const h=harness({response:payload(type==='pm10'?String(value):'52',type==='pm25'?String(value):'36')});await h.flush();assert.equal(h.display.children[type==='pm10'?0:1].dataset.grade,String(grade));}
 const different=harness({response:payload('20','90')});await different.flush();assert.equal(different.display.children[0].dataset.grade,'1');assert.equal(different.display.children[1].dataset.grade,'4');
});
test('missing, negative and flagged readings remain missing instead of becoming zero or a good grade',async()=>{
 for(const value of ['-',null,'','-1','점검']){const h=harness({response:payload(value,'20')});await h.flush();assert.equal(h.snapshot().measurement.pm10.value,null);assert.equal(h.display.children[0].dataset.grade,'0');assert.match(h.display.children[0].textContent,/--/);}
 const flagged=harness({response:payload('30','20',{pm10Flag:'점검및교정',pm25Grade1h:null})});await flagged.flush();assert.equal(flagged.snapshot().measurement.pm10.value,null);assert.equal(flagged.snapshot().measurement.pm25.grade,0);assert.match(flagged.display.children[1].textContent,/20 ㎍\/㎥$/);
});
test('offline startup restores saved values without a request and reconnect forces a fresh lookup',async()=>{
 const first=harness();await first.flush();const h=harness({online:false,cache:first.cache});await h.flush();assert.equal(h.requests.length,0);assert.equal(h.snapshot().state,'offline');assert.doesNotMatch(h.display.textContent,/오프라인|저장된|이전 자료/);assert.match(h.display.textContent,/52 ㎍\/㎥/);h.c.navigator.onLine=true;await h.fire('standby-network-restored');assert.equal(h.requests.length,1);assert.equal(h.snapshot().state,'ready');
});
test('failed API responses preserve the last successful reading and never overwrite its saved bytes',async()=>{
 const h=harness();await h.flush();const previous=[...h.cache.values()][0];h.respond({response:{header:{resultCode:'30'}}});await h.window.ADKAirQuality.refresh({force:true});assert.equal(h.snapshot().state,'error');assert.equal([...h.cache.values()][0],previous);assert.doesNotMatch(h.display.textContent,/오프라인|저장된|이전 자료/);assert.match(h.display.textContent,/52 ㎍\/㎥/);
 const empty=harness({response:{response:{header:{resultCode:'00'},body:{items:[]}}}});await empty.flush();assert.equal(empty.snapshot().state,'error');assert.equal(empty.snapshot().measurement,null);
});
test('overlapping refreshes coalesce and stopping aborts an in-flight lookup without writing its response',async()=>{
 const h=harness({delayed:true});await h.flush();h.window.ADKAirQuality.refresh({force:true});h.window.ADKAirQuality.refresh();assert.equal(h.requests.length,1);await h.fire('standby-runtime-stop');h.waiting[0]();await h.flush();assert.equal(h.cache.size,0);assert.equal(h.snapshot().busy,false);assert.equal(h.requests[0].options.signal.aborted,true);
});
test('a rapid offline-online transition replaces the aborted lookup instead of losing the refresh',async()=>{
 const h=harness({delayed:true});await h.flush();h.c.navigator.onLine=false;for(const fn of h.events.get('offline'))fn({});h.c.navigator.onLine=true;for(const fn of h.events.get('standby-network-restored'))fn({});await h.flush();assert.equal(h.requests.length,2);h.waiting[1]();await h.flush();assert.equal(h.snapshot().state,'ready');
});
test('a second tab reuses a response obtained while it waits for the shared lock',async()=>{
 const cache=new Map();let queue=Promise.resolve();const locks={request(_name,_options,action){const result=queue.then(action);queue=result.catch(()=>{});return result;}};const first=harness({cache,locks}),second=harness({cache,locks});await first.flush();await second.flush();assert.equal(first.requests.length+second.requests.length,1);assert.equal(first.snapshot().state,'ready');assert.equal(second.snapshot().state,'ready');
});
test('a staged partition starts no request or timer and activation starts exactly one refresh schedule',async()=>{
 const h=harness({staged:true});await h.flush();assert.equal(h.requests.length,0);assert.equal(h.intervals.size,0);h.window.ADKRuntime.staged=false;await h.fire('standby-stage-activated');assert.equal(h.requests.length,1);assert.equal(h.intervals.size,1);await h.fire('standby-stage-activated');assert.equal(h.requests.length,1);assert.equal(h.intervals.size,1);
});
