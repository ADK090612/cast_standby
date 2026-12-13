import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {parseHolidays,parseTimetableCsv,parseBusRoutes} from '../scripts/update-transit-data.mjs';
const root=new URL('../',import.meta.url),sources=await Promise.all(['adk-transit-core.js','adk-transit-data.js','adk-transit.js'].map(name=>readFile(new URL(name,root),'utf8')));
const plain=value=>JSON.parse(JSON.stringify(value));
const coreContext={window:{}};vm.runInNewContext(sources[0],coreContext);vm.runInNewContext(sources[1],coreContext);
const core=coreContext.window.ADKTransitCore,data=coreContext.window.ADKTransitData;
const now=Date.parse('2026-12-03T12:00:00+09:00');
const payload=(count=5)=>({header:{success:true,resultCode:'0000'},body:{items:Array.from({length:count},(_,i)=>({routeNo:String(300+i),arrList:[{routeNo:String(300+i),arrTime:600+i*60},{routeNo:String(300+i),arrTime:1200+i*60}]})),totalCount:count}});
test('real bus response seconds become sorted Korean route groups, preserving following buses',()=>{
 const p=payload(2);p.body.items[0].arrList[0]={routeId:'4080003002',routeNo:'Suseong 3',arrTime:120};
 p.body.items.push({routeNo:'수성3',arrList:[{routeNo:'수성3',arrTime:180}]});
 const rows=core.normalizeBus(p);assert.equal(rows[0].route,'수성3');assert.deepEqual(plain(rows[0].arrivals),[120,180]);assert.equal(rows.find(r=>r.route==='300').arrivals[0],1200);
});
test('bus API errors and malformed times cannot turn into zero-minute arrivals',()=>{
 assert.throws(()=>core.normalizeBus({header:{success:false,resultCode:'30'}}));assert.throws(()=>core.normalizeBus({header:{success:true,resultCode:'0000'},body:{}}));
 const p=payload(1);p.body.items[0].arrList=['',null,'-1','NaN','1.2',999999].map(arrTime=>({routeNo:'309',arrTime}));assert.deepEqual(plain(core.normalizeBus(p)),[]);
 assert.deepEqual(plain(core.normalizeBus({header:{success:true,resultCode:'0000'},body:{items:null,totalCount:0}})),[]);
});
test('official IDs distinguish Daegu trunk/feeder and Gyeongsan routes instead of guessing from the number or terminus',()=>{
 for(const [id,route,kind] of [['3000309002','309','trunk'],['3000349000','349','trunk'],['3000509002','509','trunk'],['3000609007','609','trunk'],['3000649000','649','trunk'],['3000724000','724','trunk'],['3000848000','848','trunk'],['3000937000','937','trunk'],['4080003002','수성3','feeder'],['4080003102','수성3-1','feeder'],['9360084292','100','regional'],['9360084084','100-1','regional'],['9360104000','399','regional'],['9360084296','949','regional'],['9360101001','990','regional']]){const info=core.routeInfo(id,'untranslated API name');assert.equal(info.route,route);assert.equal(info.kind,kind);}
 assert.equal(core.routeInfo('','949').kind,'regional');assert.equal(core.routeInfo('','999-new','GS').kind,'regional');assert.equal(core.routeInfo('','999-new','DG').kind,'unknown');assert.equal(core.routeInfo('','급행999-new').kind,'unknown');
 const p=payload(0);p.body.items=[{routeNo:'609',arrList:[{routeId:'3000609007',arrTime:200}]},{routeNo:'949',arrList:[{routeId:'9360084296',arrTime:300}]}];assert.deepEqual(plain(core.normalizeBus(p).map(r=>r.kind)),['trunk','regional']);
 assert.ok(data.busRoutes.length>=300);assert.ok(data.sources.some(s=>s.type==='bus-routes'));
});
test('arrival colors follow exact seconds at 30 and 300, advance locally, and reset to unknown offline/stale',()=>{
 for(const [seconds,status,time] of [[0,'soon','곧 도착'],[30,'soon','곧 도착'],[31,'within-five','1분'],[299,'within-five','5분'],[300,'within-five','5분'],[301,'later','6분']]){
  const saved={version:1,fetchedAt:now,rows:[{route:'309',kind:'trunk',arrivals:[seconds]}]},row=core.busPage(saved,now).rows[0];assert.equal(row.arrivalStatus,status);assert.equal(row.time,time);assert.equal(row.kind,'trunk');
 }
 const saved={version:1,fetchedAt:now,rows:[{route:'949',arrivals:[600]}]};assert.equal(core.busPage(saved,now).rows[0].arrivalStatus,'later');assert.equal(core.busPage(saved,now+300000).rows[0].arrivalStatus,'within-five');assert.equal(core.busPage(saved,now+361000).rows[0].arrivalStatus,'unknown');assert.equal(core.busPage(saved,now,0,false).rows[0].arrivalStatus,'unknown');assert.equal(core.busPage(saved,now,0,false).rows[0].kind,'regional');
 assert.equal(core.validSaved({...saved,rows:[{route:'949',kind:'invented',arrivals:[600]}]},now),false);
});
test('route import accepts only valid official route records and rejects failed basic responses',()=>{
 const p={header:{success:true,resultCode:'0000'},body:{items:{route:Array.from({length:100},(_,i)=>({routeId:String(3000000000+i),routeNo:String(300+i),routeTCd:'3',dataconnareacd:'DG'}))}}};
 const records=parseBusRoutes(p);assert.equal(records.length,100);assert.deepEqual(records[0],['3000000000','300','3','DG']);p.body.items.route[1].routeId=p.body.items.route[0].routeId;assert.throws(()=>parseBusRoutes(p));assert.throws(()=>parseBusRoutes({header:{success:false,resultCode:'30'}}));
});
test('pagination shows at most two routes, handles an odd final page and wraps without duplicates',()=>{
 const saved={fetchedAt:now,rows:core.normalizeBus(payload())};
 assert.deepEqual(plain(core.busPage(saved,now,0).rows.map(r=>r.route)),['300','301']);assert.deepEqual(plain(core.busPage(saved,now,1).rows.map(r=>r.route)),['302','303']);assert.deepEqual(plain(core.busPage(saved,now,2).rows.map(r=>r.route)),['304']);assert.deepEqual(plain(core.busPage(saved,now,3).rows.map(r=>r.route)),['300','301']);
 assert.equal(core.busPage({...saved,rows:saved.rows.slice(0,2)},now,99).pages,1);
});
test('passed buses advance to the next arrival; offline and old data never count down as live data',()=>{
 const saved={fetchedAt:now,rows:[{route:'309',arrivals:[20,300]}]};
 assert.equal(core.busPage(saved,now).rows[0].time,'곧 도착');assert.equal(core.busPage(saved,now+21000).rows[0].time,'5분');assert.equal(core.busPage(saved,now+301000).rows.length,0);
 assert.equal(core.busPage(saved,now+361000).rows[0].time,'정보 없음');assert.equal(core.busPage(saved,now,0,false).rows[0].time,'정보 없음');
 assert.equal(core.validSaved({version:1,...saved},now),true);assert.equal(core.validSaved({version:1,...saved,fetchedAt:now+120000},now),false);
});
test('official bundled timetables include both directions, all three day types, arrival seconds and short turns',()=>{
 assert.equal(data.station,'담티');assert.equal(data.line,2);
 assert.equal(data.directions.UP.WEEKDAY[0].seconds,5*3600+45*60+45);assert.equal(data.directions.DOWN.WEEKDAY[0].seconds,5*3600+55*60+10);
 for(const direction of ['UP','DOWN'])for(const day of ['WEEKDAY','SAT','HOLIDAY']){const rows=data.directions[direction][day];assert.ok(rows.length>100);assert.ok(rows.every((r,i)=>i===0||r.seconds>rows[i-1].seconds));}
 assert.ok(data.directions.UP.WEEKDAY.some(r=>r.destination==='이곡'));assert.ok(data.directions.DOWN.WEEKDAY.every(r=>r.destination==='영남대'));
 assert.equal(data.sources.filter(s=>s.type==='timetable').length,2);assert.ok(data.sources.every(s=>/^[a-f0-9]{64}$/.test(s.sha256)));
});
test('subway returns the next two arrivals with exact seconds, advances at arrival and ends after the last train',()=>{
 const start=Date.parse('2026-12-03T05:45:00+09:00'),result=core.nextTrains(data,start,'UP');assert.equal(result.trains.length,2);assert.equal(result.trains[0].remaining,45);assert.equal(core.countdown(result.trains[0].remaining),'00:45');assert.equal(core.time(result.trains[0].seconds),'05:45:45');
 assert.equal(core.nextTrains(data,start+45000,'UP').trains[0].remaining,0);assert.equal(core.nextTrains(data,start+46000,'UP').trains[0].seconds,result.trains[1].seconds);
 assert.equal(core.nextTrains(data,Date.parse('2026-12-03T23:59:00+09:00'),'UP').state,'ended');
 assert.equal(core.nextTrains(data,Date.parse('2026-12-04T00:30:00+09:00'),'UP').state,'ended');
});
test('KST weekday, Saturday, Sunday and substitute holidays select their own schedules, unknown years fail visibly',()=>{
 for(const [date,day] of [['2026-12-03','WEEKDAY'],['2026-12-05','SAT'],['2026-12-06','HOLIDAY'],['2026-12-25','HOLIDAY'],['2026-03-02','HOLIDAY'],['2027-02-09','HOLIDAY']])assert.equal(core.nextTrains(data,Date.parse(date+'T10:00:00+09:00'),'UP').dayType,day,date);
 assert.equal(core.koreanDate(Date.parse('2026-12-02T23:00:00Z')).dateKey,'2026-12-03');assert.equal(core.nextTrains(data,Date.parse('2030-01-02T10:00:00+09:00'),'UP').state,'calendar-missing');
});
test('source import rejects incorrect station/CSV schema and expands holiday ranges without treating commemorations as holidays',()=>{
 assert.throws(()=>parseTimetableCsv('요일별,역명,구분,2002\n평일(상),만촌,도착,05:00:00','UP'));
 assert.throws(()=>parseTimetableCsv('요일,역,시각\na,b,c','UP'));assert.throws(()=>parseHolidays('<h2>2025년 달력자료</h2>',2026));
 const pairs=Array.from({length:15},(_,i)=>'<tr><td>공휴일</td><td>1월 '+(i+1)+'일</td></tr>').join('');
 const result=parseHolidays('2026년 달력자료<h2>국경일과 공휴일</h2><table>'+pairs+'<tr><td>설날</td><td>2월 16일~2월 18일</td><td>기념일**</td><td>7월 17일</td></tr></table>',2026);
 assert.ok(result.includes('2026-02-17'));assert.ok(!result.includes('2026-07-17'));
});
test('display defaults follow lunch end, custom times override it, both mode stays visible, and midnight restores meals',()=>{
 const at=time=>Date.parse('2026-12-03T'+time+'+09:00');
 assert.equal(core.displayState(null,at('13:14:59')).showTransit,false);assert.equal(core.displayState(null,at('13:15:00')).replaceMeal,true);
 assert.equal(core.displayState(null,at('13:30:00'),'14:00').showTransit,false);
 assert.equal(core.displayState({clock:'custom',time:'12:30'},at('12:30:00'),'14:00').replaceMeal,true);
 assert.equal(core.displayState({mode:'both'},at('09:00:00')).showTransit,true);assert.equal(core.displayState({mode:'both'},at('18:00:00')).replaceMeal,false);
 assert.equal(core.displayState(null,Date.parse('2026-12-04T00:00:00+09:00')).showTransit,false);
 assert.equal(core.displayState({clock:'custom',time:'99:99'},at('13:00:00')).time,'13:15');
});
function harness({theme='weather',online=true,staged=false,cache=new Map(),delayed=false,locks=null,response=payload(),displayMode='both',lunchEnd='13:15',protocol='https:'}={}){
 if(!cache.has('dashboardTransitDisplayV1'))cache.set('dashboardTransitDisplayV1',JSON.stringify({mode:displayMode,clock:'lunchEnd',time:'13:15'}));
 const clock={now},timers=new Map(),frames=new Map(),requests=[],waiting=[],nodes=new Map();let next=0,fetchError=null;
 const makeTarget=()=>{const events=new Map();return {events,addEventListener(type,fn){if(!events.has(type))events.set(type,new Set());events.get(type).add(fn);},removeEventListener(type,fn){events.get(type)?.delete(fn);},fire(type,event={}){for(const fn of [...(events.get(type)||[])])fn(event);}};};
 const document=makeTarget(),window=makeTarget(),classes=new Set();
 class Element{constructor(){Object.assign(this,makeTarget());this.dataset={};this.hidden=false;this.value='';this.textContent='';this.style={values:{},getPropertyValue(name){return this.values[name]||'';},setProperty(name,value){this.values[name]=value;},removeProperty(name){delete this.values[name];}};}getBoundingClientRect(){return {width:440,height:200,top:650,bottom:850,right:1416};}toggleAttribute(name,enabled){if(name==='hidden')this.hidden=enabled;}}
 Object.assign(document,{readyState:'complete',hidden:false,documentElement:{dataset:{theme}},body:{classList:{contains:name=>classes.has(name)}},getElementById(id){if(!nodes.has(id))nodes.set(id,new Element());return nodes.get(id);}});
 const observers=[];class Observer{constructor(fn){this.fn=fn;this.disconnected=false;observers.push(this);}observe(){}disconnect(){this.disconnected=true;}}
 Object.assign(window,{location:{protocol},ADKRuntime:{staged,stopped:false},ResizeObserver:Observer,ADKTransitContext:()=>({now:clock.now,lunchEnd})});
 const context={window,document,Date:class extends Date{static now(){return clock.now;}},URL,URLSearchParams,AbortController,AbortSignal,navigator:{onLine:online,locks},innerHeight:900,innerWidth:1440,MutationObserver:Observer,ResizeObserver:Observer,getComputedStyle:()=>({display:'block',getPropertyValue:()=> '0px'}),localStorage:{getItem:key=>cache.get(key)||null,setItem:(key,value)=>cache.set(key,value)},setTimeout(fn,ms){const id=++next;timers.set(id,{fn,ms});return id;},clearTimeout:id=>timers.delete(id),requestAnimationFrame(fn){const id=++next;frames.set(id,fn);return id;},cancelAnimationFrame:id=>frames.delete(id),fetch:async(url,options)=>{requests.push({url:new URL(url),options});if(fetchError)throw fetchError;if(delayed)await new Promise((resolve,reject)=>{waiting.push(resolve);options.signal.addEventListener('abort',()=>reject(options.signal.reason),{once:true});});return {ok:true,json:async()=>typeof response==='function'?response(new URL(url)):response};}};
 vm.createContext(context);for(const source of sources)vm.runInContext(source,context);
 const flush=()=>new Promise(resolve=>setImmediate(resolve)),tick=seconds=>{clock.now+=seconds*1000;window.ADKTransit.tick();};
 return {context,window,document,nodes,classes,clock,timers,frames,requests,waiting,cache,observers,flush,tick,snapshot:()=>window.ADKTransit.snapshot(),fire:async(type,event)=>{window.fire(type,event);await flush();},runPoll:async()=>{const [id,timer]=[...timers][0];timers.delete(id);timer.fn();await flush();},respond:value=>response=value,rejectWith:value=>fetchError=value};
}
test('fixed meal and transit modes ignore the cutoff across morning, afternoon and midnight',()=>{
 for(const mode of ['meal','transit'])for(const time of ['00:00:00','09:00:00','13:15:00','23:59:59']){
  const state=core.displayState({mode,clock:'custom',time:'10:00'},Date.parse('2026-12-03T'+time+'+09:00'),'14:00');
  assert.equal(state.mode,mode);assert.equal(state.showTransit,mode==='transit');assert.equal(state.replaceMeal,mode==='transit');
 }
 assert.equal(core.displayOptions({mode:'invalid'}).mode,'switch');
});

test('fixed choices persist, hide cutoff controls and do not poll in meal-only mode',async()=>{
 const meal=harness({displayMode:'meal'});await meal.flush();assert.equal(meal.requests.length,0);assert.equal(meal.timers.size,0);assert.equal(meal.nodes.get('transit-info').hidden,true);assert.equal(meal.document.documentElement.dataset.transitLayout,'meal');
 meal.tick(86400);await meal.flush();assert.equal(meal.requests.length,0);
 meal.classes.add('settings-open');await meal.fire('standby-settings-visibility-change');
 const mode=meal.nodes.get('transit-display-mode');mode.value='transit';mode.fire('change');await meal.flush();
 assert.equal(JSON.parse(meal.cache.get('dashboardTransitDisplayV1')).mode,'transit');assert.equal(meal.nodes.get('transit-switch-options').hidden,true);assert.equal(meal.nodes.get('transit-custom-time').hidden,true);assert.match(meal.nodes.get('transit-display-hint').textContent,/시간에 관계없이 대중교통/);assert.equal(meal.requests.length,0);
 meal.classes.delete('settings-open');await meal.fire('standby-settings-visibility-change');assert.equal(meal.nodes.get('transit-info').hidden,false);assert.equal(meal.document.documentElement.dataset.transitLayout,'replace');assert.equal(meal.requests.length,2);await meal.fire('standby-runtime-stop');
 const reload=harness({cache:meal.cache});await reload.flush();assert.equal(reload.snapshot().display.mode,'transit');assert.equal(reload.snapshot().running,true);assert.equal(reload.document.documentElement.dataset.transitLayout,'replace');await reload.fire('standby-runtime-stop');
});

test('meal-only aborts in-flight transit queries and fixed modes accept hidden invalid cutoff inputs',async()=>{
 const h=harness({displayMode:'transit',delayed:true});await h.flush();assert.equal(h.requests.length,2);
 const mode=h.nodes.get('transit-display-mode');h.nodes.get('transit-switch-clock').value='custom';h.nodes.get('transit-switch-time').value='';mode.value='meal';mode.fire('change');await h.flush();
 assert.equal(h.snapshot().display.mode,'meal');assert.equal(h.snapshot().running,false);assert.equal(h.nodes.get('transit-info').hidden,true);assert.equal(h.timers.size,0);assert.ok(h.requests.every(request=>request.options.signal.aborted));
 assert.equal(JSON.parse(h.cache.get('dashboardTransitDisplayV1')).mode,'meal');await h.fire('standby-runtime-stop');
});

test('file startup queries directly even when Web Locks access would be denied',async()=>{
 let lockCalls=0;const h=harness({protocol:'file:',locks:{request(){lockCalls++;throw Error('Denied');}}});await h.flush();assert.equal(lockCalls,0);assert.equal(h.requests.length,2);assert.equal(h.snapshot().lockMode,'file-direct');assert.equal(h.snapshot().busy,false);assert.equal(h.snapshot().polling,true);await h.fire('standby-runtime-stop');
});
test('synchronous, asynchronous and accessor lock failures fall back and do not leave a resolved pending task stuck forever',async()=>{
 for(const locks of [{request(){throw new DOMException('Denied','SecurityError');}},{async request(){throw new DOMException('Denied','SecurityError');}},{get request(){throw new DOMException('Denied','SecurityError');}},{async request(){throw new DOMException('Wait expired','TimeoutError');}}]){
  const h=harness({locks});await h.flush();assert.equal(h.requests.length,2);assert.equal(h.snapshot().busy,false);assert.equal(h.snapshot().lockMode,'fallback');h.tick(180);await h.runPoll();assert.equal(h.requests.length,4);assert.equal(h.snapshot().stops[0].state,'ready');await h.fire('standby-runtime-stop');
 }
});
test('failed lookups retry after 30, 60, 120 and at most 180 seconds, then restore the normal three-minute cadence',async()=>{
 const h=harness({response:{header:{success:false,resultCode:'99'}}});await h.flush();
 for(const delay of [30000,60000,120000,180000]){assert.equal([...h.timers.values()][0].ms,delay);h.clock.now+=delay;await h.runPoll();}
 assert.equal(h.requests.length,10);assert.equal(h.snapshot().stops[0].error,'response');assert.equal(h.snapshot().stops[0].failures,5);
 h.respond(payload());h.clock.now+=180000;await h.runPoll();assert.equal(h.snapshot().stops[0].state,'ready');assert.equal(h.snapshot().stops[0].error,null);assert.equal(h.snapshot().stops[0].failures,0);assert.equal([...h.timers.values()][0].ms,180000);await h.fire('standby-runtime-stop');
});
test('a failing stop retries independently without requerying a fresh successful stop',async()=>{
 const h=harness();await h.flush();h.respond(url=>url.searchParams.get('bsId')==='7061022800'?{header:{success:false,resultCode:'99'}}:payload());h.clock.now+=180000;await h.runPoll();assert.equal(h.requests.length,4);assert.equal([...h.timers.values()][0].ms,30000);h.clock.now+=30000;await h.runPoll();assert.equal(h.requests.length,5);assert.equal(h.requests.at(-1).url.searchParams.get('bsId'),'7061022800');await h.fire('standby-runtime-stop');
});
test('opening settings does not reset a previously due update to another full three minutes',async()=>{
 const h=harness();await h.flush();h.tick(120);h.classes.add('settings-open');await h.fire('standby-settings-visibility-change');h.tick(30);h.classes.delete('settings-open');await h.fire('standby-settings-visibility-change');assert.equal(h.requests.length,2);assert.equal([...h.timers.values()][0].ms,30000);h.clock.now+=30000;await h.runPoll();assert.equal(h.requests.length,4);await h.fire('standby-runtime-stop');
});
test('aborted requests resume after the short request gap rather than waiting three more minutes',async()=>{
 const h=harness({delayed:true});await h.flush();h.tick(5);h.classes.add('settings-open');await h.fire('standby-settings-visibility-change');h.tick(5);h.classes.delete('settings-open');await h.fire('standby-settings-visibility-change');assert.equal(h.requests.length,2);assert.equal([...h.timers.values()][0].ms,5000);h.clock.now+=5000;await h.runPoll();assert.equal(h.requests.length,4);h.waiting.slice(2).forEach(resolve=>resolve());await h.flush();assert.equal(h.snapshot().stops[0].state,'ready');await h.fire('standby-runtime-stop');
});
test('the existing clock recovers a lost polling callback without an extra timer or duplicate request',async()=>{
 const h=harness();await h.flush();h.timers.clear();h.tick(181);h.window.ADKTransit.tick();await h.flush();assert.equal(h.requests.length,4);assert.equal(h.timers.size,1);assert.equal(h.snapshot().busy,false);await h.fire('standby-runtime-stop');
});
test('future request timestamps from a corrected system clock cannot indefinitely block stale data refresh',async()=>{
 const cache=new Map([['dashboardTransitBusBudgetV1',JSON.stringify({day:'2026-12-03',count:5,attempts:{'7061022800':now+3600000,'7061022900':now+3600000}})],['dashboardTransitBusV1',JSON.stringify(Object.fromEntries(['7061022800','7061022900'].map(id=>[id,{version:1,fetchedAt:now-420000,rows:[{route:'309',arrivals:[600]}]}])))]]);
 const h=harness({cache});await h.flush();assert.equal(h.requests.length,2);assert.equal(h.snapshot().stops[0].state,'ready');assert.equal(JSON.parse(cache.get('dashboardTransitBusBudgetV1')).count,7);await h.fire('standby-runtime-stop');
});
test('eight hours of normal polling stay fresh, keep one timer and stay within the daily budget',async()=>{
 const h=harness();await h.flush();for(let i=0;i<160;i++){h.clock.now+=180000;await h.runPoll();assert.equal(h.timers.size,1);assert.equal(h.snapshot().stops[0].fetchedAt,h.clock.now);assert.equal(h.snapshot().stops[0].state,'ready');}assert.equal(h.requests.length,322);assert.equal(JSON.parse(h.cache.get('dashboardTransitBusBudgetV1')).count,322);await h.fire('standby-runtime-stop');
});
test('switch mode starts no requests before lunch end, activates at the boundary, and stops after a new day',async()=>{
 const h=harness({displayMode:'switch'});await h.flush();assert.equal(h.requests.length,0);assert.equal(h.timers.size,0);assert.equal(h.nodes.get('transit-info').hidden,true);assert.equal(h.document.documentElement.dataset.transitLayout,'meal');
 h.clock.now=Date.parse('2026-12-03T13:15:00+09:00');h.window.ADKTransit.tick();await h.flush();assert.equal(h.requests.length,2);assert.equal(h.document.documentElement.dataset.transitLayout,'replace');assert.equal(h.snapshot().running,true);
 h.clock.now=Date.parse('2026-12-04T00:00:00+09:00');h.window.ADKTransit.tick();await h.flush();assert.equal(h.timers.size,0);assert.equal(h.nodes.get('transit-info').hidden,true);assert.equal(h.document.documentElement.dataset.transitLayout,'meal');await h.fire('standby-runtime-stop');
});
test('settings persist both/custom choices and cutoff changes cannot launch requests behind settings',async()=>{
 const h=harness({displayMode:'switch'});await h.flush();h.classes.add('settings-open');await h.fire('standby-settings-visibility-change');
 const mode=h.nodes.get('transit-display-mode'),clock=h.nodes.get('transit-switch-clock'),time=h.nodes.get('transit-switch-time');mode.value='both';mode.fire('change');await h.flush();assert.equal(h.requests.length,0);assert.equal(h.snapshot().display.mode,'both');assert.equal(h.nodes.get('transit-switch-options').hidden,true);assert.equal(JSON.parse(h.cache.get('dashboardTransitDisplayV1')).mode,'both');
 mode.value='switch';mode.fire('change');clock.value='custom';time.value='11:00';clock.fire('change');await h.flush();assert.equal(h.snapshot().display.time,'11:00');assert.equal(h.snapshot().display.replaceMeal,true);assert.equal(h.nodes.get('transit-custom-time').hidden,false);assert.equal(h.requests.length,0);
 h.classes.delete('settings-open');await h.fire('standby-settings-visibility-change');assert.equal(h.requests.length,2);await h.fire('standby-runtime-stop');
 const reload=harness({cache:h.cache});await reload.flush();assert.equal(reload.snapshot().display.time,'11:00');assert.equal(reload.snapshot().display.mode,'switch');await reload.fire('standby-runtime-stop');
});
test('actual request uses exact two stop IDs and refreshes on a three-minute timer, not during 10-second rotation',async()=>{
 const h=harness();await h.flush();assert.equal(h.requests.length,2);assert.deepEqual(h.requests.map(r=>r.url.searchParams.get('bsId')),['7061022800','7061022900']);assert.ok(h.requests.every(r=>r.url.pathname==='/6270000/dbmsapi02/getRealtime02'&&r.options.cache==='no-store'));
 assert.equal(h.timers.size,1);assert.equal([...h.timers.values()][0].ms,180000);
 const route=h.nodes.get('transit-bus-7061022800-0-route');assert.equal(route.textContent,'300');h.tick(9);assert.equal(route.textContent,'300');h.tick(1);assert.equal(route.textContent,'302');h.tick(10);assert.equal(route.textContent,'304');h.tick(10);assert.equal(route.textContent,'300');assert.equal(h.requests.length,2);
 h.tick(150);await h.runPoll();assert.equal(h.requests.length,4);await h.fire('standby-runtime-stop');
});
test('one or two routes never rotate to an empty page',async()=>{
 for(const count of [1,2]){const h=harness({response:payload(count)});await h.flush();h.tick(10);h.tick(10);assert.equal(h.nodes.get('transit-bus-7061022800-0-route').textContent,'300');assert.equal(h.nodes.get('transit-bus-7061022800-page').hidden,true);assert.equal(h.nodes.get('transit-bus-7061022800-1').hidden,count===1);await h.fire('standby-runtime-stop');}
});
test('rendering assigns route and arrival colors separately, including updates without a new API lookup',async()=>{
 const p=payload(0);p.body.items=[{routeNo:'309',arrList:[{routeId:'3000309002',arrTime:301}]},{routeNo:'949',arrList:[{routeId:'9360084296',arrTime:30}]}];const h=harness({response:p});await h.flush();
 const first=h.nodes.get('transit-bus-7061022800-0'),second=h.nodes.get('transit-bus-7061022800-1');assert.equal(first.dataset.routeKind,'regional');assert.equal(first.dataset.arrivalStatus,'soon');assert.equal(second.dataset.routeKind,'trunk');assert.equal(second.dataset.arrivalStatus,'later');assert.equal(h.nodes.get('transit-bus-7061022800-0-route').title,'경산 시내버스');
 h.tick(1);assert.equal(second.dataset.arrivalStatus,'within-five');assert.equal(h.requests.length,2);h.context.navigator.onLine=false;await h.fire('offline');assert.equal(first.dataset.arrivalStatus,'unknown');assert.equal(first.dataset.routeKind,'regional');await h.fire('standby-runtime-stop');
});
test('other themes and staged partitions issue no request or timer; activation starts once',async()=>{
 const other=harness({theme:'dark'});await other.flush();assert.equal(other.requests.length,0);assert.equal(other.timers.size,0);assert.equal(other.snapshot().running,false);await other.fire('standby-runtime-stop');
 const staged=harness({staged:true});await staged.flush();assert.equal(staged.requests.length,0);assert.equal(staged.timers.size,0);assert.equal(staged.observers.length,0);staged.window.ADKRuntime.staged=false;await staged.fire('standby-stage-activated');assert.equal(staged.requests.length,2);await staged.fire('standby-stage-activated');assert.equal(staged.requests.length,2);await staged.fire('standby-runtime-stop');
});
test('settings and hidden pages stop polling and rotation; returning reuses fresh results',async()=>{
 const h=harness();await h.flush();h.classes.add('settings-open');await h.fire('standby-settings-visibility-change');assert.equal(h.timers.size,0);h.tick(30);assert.equal(h.nodes.get('transit-bus-7061022800-0-route').textContent,'300');
 h.classes.delete('settings-open');await h.fire('standby-settings-visibility-change');assert.equal(h.requests.length,2);assert.equal(h.timers.size,1);h.document.hidden=true;h.document.fire('visibilitychange');assert.equal(h.timers.size,0);h.document.hidden=false;h.document.fire('visibilitychange');await h.flush();assert.equal(h.requests.length,2);await h.fire('standby-runtime-stop');
});
test('shutdown aborts requests, clears observers and work; paused response cannot overwrite saved data',async()=>{
 const h=harness({delayed:true});await h.flush();assert.equal(h.requests.length,2);await h.fire('standby-runtime-stop');assert.ok(h.requests.every(r=>r.options.signal.aborted));assert.equal(h.timers.size,0);assert.equal(h.frames.size,0);assert.ok(h.observers.every(o=>o.disconnected));assert.equal(h.cache.has('dashboardTransitBusV1'),false);assert.equal(h.snapshot().stopped,true);h.tick(100);assert.equal(h.requests.length,2);
});
test('offline keeps route names without false estimates; reconnect gets fresh arrivals and rapid reconnect survives abort',async()=>{
 const first=harness();await first.flush();const h=harness({online:false,cache:first.cache});await h.flush();assert.equal(h.requests.length,0);assert.equal(h.nodes.get('transit-bus-7061022800-0-time').textContent,'정보 없음');h.tick(16);h.context.navigator.onLine=true;await h.fire('standby-network-restored');assert.equal(h.requests.length,2);assert.equal(h.nodes.get('transit-bus-7061022800-0-time').textContent,'12분');
 await first.fire('standby-runtime-stop');await h.fire('standby-runtime-stop');
 const rapid=harness({delayed:true});await rapid.flush();rapid.context.navigator.onLine=false;rapid.window.fire('offline');rapid.tick(16);rapid.context.navigator.onLine=true;rapid.window.fire('standby-network-restored');await rapid.flush();assert.equal(rapid.requests.length,4);rapid.waiting.slice(2).forEach(fn=>fn());await rapid.flush();assert.equal(rapid.snapshot().stops[0].state,'ready');await rapid.fire('standby-runtime-stop');
});
test('API failures preserve the saved data; shared locks coalesce tabs and daily quota bounds reconnect calls',async()=>{
 const h=harness();await h.flush();const previous=h.cache.get('dashboardTransitBusV1');h.respond({header:{success:false,resultCode:'99'}});h.tick(180);await h.runPoll();assert.equal(h.cache.get('dashboardTransitBusV1'),previous);assert.equal(h.snapshot().stops[0].state,'error');await h.fire('standby-runtime-stop');
 const cache=new Map();let queue=Promise.resolve();const locks={request(name,opts,fn){assert.equal(name,'adk-daegu-bus');const result=queue.then(fn);queue=result.catch(()=>{});return result;}};
 const a=harness({cache,locks}),b=harness({cache,locks});await a.flush();await b.flush();assert.equal(a.requests.length+b.requests.length,2);await a.fire('standby-runtime-stop');await b.fire('standby-runtime-stop');
 const quotaCache=new Map([['dashboardTransitBusBudgetV1',JSON.stringify({day:'2026-12-03',count:980,attempts:{}})]]),quota=harness({cache:quotaCache});await quota.flush();assert.equal(quota.requests.length,0);assert.equal(quota.snapshot().stops[0].state,'quota');quota.clock.now+=86400000;await quota.runPoll();assert.equal(quota.requests.length,2);await quota.fire('standby-runtime-stop');
});
test('UI scripts, official data and styles are packaged, and countdown uses the existing clock',async()=>{
 const app=await readFile(new URL('adk-app.html',root),'utf8'),clock=app.slice(app.indexOf('function updateTime()'),app.indexOf('function toggleCardBlur('));assert.match(clock,/window\.ADKTransit\?\.tick\(\)/);assert.doesNotMatch(sources[2],/setInterval\s*\(/);assert.doesNotMatch(sources[2],/stationTime\.php|\.dtro\.or\.kr/);
 const context={window:{}};vm.runInNewContext(await readFile(new URL('adk-assets/resource-list.js',root),'utf8'),context);for(const name of ['adk-transit.js','adk-transit-core.js','adk-transit-data.js','adk-assets/transit.css'])assert.ok(context.window.ADKOfflineResources.files.find(f=>f.name===name)?.sha256,name);
 assert.match(app,/문양 방면/);assert.match(app,/영남대 방면/);assert.match(app,/대륜중고등학교앞/);assert.match(app,/대륜중고등학교건너/);
});

test('pagination skips expired routes before formatting and touches only visible route labels',()=>{
 let labels=0;
 const rows=Array.from({length:12},(_,i)=>({get route(){labels++;return String(i);},kind:'trunk',arrivals:i%3?[5,90+i]:[1,2]}));
 const saved={fetchedAt:now,rows};
 const page=core.busPage(saved,now+10000,2);
 assert.equal(page.pages,4);
 assert.deepEqual(plain(page.rows.map(row=>row.route)),['7','8']);
 assert.equal(labels,2);
 const offline=core.busPage(saved,now+10000,2,false);
 assert.equal(offline.pages,6);
 assert.deepEqual(plain(offline.rows.map(row=>row.route)),['4','5']);
 assert.equal(labels,4);
});
