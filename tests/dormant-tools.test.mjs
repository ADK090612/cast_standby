import test from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';import {readFile} from 'node:fs/promises';
const html=await readFile(new URL('../adk-app.html',import.meta.url),'utf8');
function source(a,b){return html.slice(html.indexOf(a),html.indexOf(b,html.indexOf(a)));}
function broadcasts(){
 const jobs=new Map();let id=0,now=new Date(2026,11,11,17,0,0).getTime(),scans=0;
 const c={Date:class extends Date{constructor(...args){super(...(args.length?args:[now]));}},window:{setTimeout(fn,delay){jobs.set(++id,{fn,delay});return id;},clearTimeout:id=>jobs.delete(id)},broadcastScheduleTimer:null,broadcastScheduleReady:true,broadcastMessages:[],bellSchedule:{days:[],periods:[],grades:[],lunch:{}},bellTimeValue:t=>/^\d\d:\d\d$/.test(t),scanBroadcastSchedules(){scans++;for(const m of c.broadcastMessages)if(m.scheduledAt<=now)m.sent=true;}};
 vm.runInNewContext(source('        function scheduleNextBroadcastScan()', '        function scanBroadcastSchedules()'),c);return {c,jobs,get scans(){return scans},get now(){return now},set now(n){now=n},fire(){const [id,job]=jobs.entries().next().value;jobs.delete(id);now+=job.delay;job.fn();}};
}
test('unconfigured broadcasts have no timer; adding, moving and deleting a reservation maintains exactly one due-time job',()=>{
 const h=broadcasts();h.c.scheduleNextBroadcastScan();assert.equal(h.jobs.size,0);
 h.c.broadcastMessages=[{mode:'scheduled',scheduledAt:h.now+600000,sent:false}];h.c.scheduleNextBroadcastScan();assert.equal([...h.jobs.values()][0].delay,600000);h.c.broadcastMessages[0].scheduledAt=h.now+300000;h.c.scheduleNextBroadcastScan();assert.equal(h.jobs.size,1);assert.equal([...h.jobs.values()][0].delay,300000);h.fire();assert.equal(h.scans,1);assert.equal(h.jobs.size,0);
 h.c.broadcastMessages=[];h.c.scheduleNextBroadcastScan();assert.equal(h.jobs.size,0);
});
test('bell scheduling skips inactive weekends and wakes for the next enabled school event',()=>{
 const h=broadcasts();h.c.bellSchedule={days:[1,2,3,4,5],periods:[{start:'08:30',end:'09:20',startEvent:{enabled:true},endEvent:{enabled:false}}],grades:[],lunch:{}};h.c.scheduleNextBroadcastScan();assert.equal([...h.jobs.values()][0].delay,new Date(2026,11,14,8,30).getTime()-h.now);h.c.bellSchedule.periods[0].startEvent.enabled=false;h.c.scheduleNextBroadcastScan();assert.equal(h.jobs.size,0);
});
test('staged initialization and stopped runtimes never schedule dormant broadcasting',()=>{
 const h=broadcasts();h.c.broadcastMessages=[{mode:'scheduled',scheduledAt:h.now+10000}];h.c.broadcastScheduleReady=false;h.c.scheduleNextBroadcastScan();assert.equal(h.jobs.size,0);h.c.broadcastScheduleReady=true;h.c.scheduleNextBroadcastScan();assert.equal(h.jobs.size,1);h.c.window.ADKRuntime={stopped:true};h.c.scheduleNextBroadcastScan();assert.equal(h.jobs.size,0);
});
test('saving an already due reservation wakes immediately and retires it without an idle polling loop',()=>{
 const h=broadcasts();h.c.broadcastMessages=[{mode:'scheduled',scheduledAt:h.now-5000,sent:false}];h.c.scheduleNextBroadcastScan();assert.equal([...h.jobs.values()][0].delay,1);h.fire();assert.equal(h.scans,1);assert.equal(h.c.broadcastMessages[0].sent,true);assert.equal(h.jobs.size,0);
});
test('weather recovery watchdog is absent while settings, hidden tabs or other themes stop the frame loop',()=>{
 const jobs=new Map();let id=0,settings=false,pillStops=0;const c={stopPillSurfaceObserver(){pillStops++;},window:{setInterval(fn){jobs.set(++id,fn);return id;},clearInterval:id=>jobs.delete(id),requestAnimationFrame:()=>1,cancelAnimationFrame(){},clearTimeout(){}},document:{hidden:false,body:{classList:{contains:()=>settings}},documentElement:{dataset:{theme:'weather'}}},weatherFrameWatchdogId:0,weatherFrameRunning:false,weatherFrameRequestId:null,weatherFrameTimerId:0,weatherFrameGeneration:0,lastFrame:0,weatherFrameStartedAt:0,nextFrameAt:0,performance:{now:()=>1000},grassTransition:{},skyAppearance:{},cloudCoverageAppearance:{},cloudFront:{},moonAppearance:{},resetLightning(){},scheduleWeatherFrame(){}};
 vm.runInNewContext(source('  function startWeatherFrameLoop()', '  function startWeatherDataRefresh()'),c);c.startWeatherFrameWatchdog();assert.equal(jobs.size,0);c.startWeatherFrameLoop();assert.equal(jobs.size,1);c.startWeatherFrameLoop();assert.equal(jobs.size,1);c.stopWeatherFrameLoop();assert.equal(jobs.size,0);assert.equal(pillStops,1);settings=true;c.startWeatherFrameLoop();c.startWeatherFrameWatchdog();assert.equal(jobs.size,0);settings=false;c.document.hidden=true;c.startWeatherFrameLoop();assert.equal(jobs.size,0);c.document.hidden=false;c.document.documentElement.dataset.theme='light';c.startWeatherFrameLoop();assert.equal(jobs.size,0);
});
test('home clock and screen timers pause on hidden pages and settings, then restart once when both are visible',()=>{
 let open=false,ticks=0,slides=0,id=0;const jobs=new Set(),classes=new Set(),events=[];
 const c={settingsModal:{classList:{contains:()=>!open}},document:{hidden:false,body:{classList:{toggle(name,on){on?classes.add(name):classes.delete(name);}}},addEventListener(){}},window:{dispatchEvent:e=>events.push(e.detail),addEventListener(){}},CustomEvent:class{constructor(type,options){this.detail=options.detail;}},MutationObserver:class{observe(){}},setInterval(){jobs.add(++id);return id;},clearInterval:id=>jobs.delete(id),clearTimeout:id=>jobs.delete(id),slideTimeout:null,updateTime(){ticks++;},startScreenLoop(){slides++;}};
 vm.runInNewContext(source('        let homeRuntimePaused=false,homeClockInterval=null,homeSettingsOpen=false;', '        const settingsTitle ='),c);
 open=true;c.syncHomeRuntimeVisibility();assert.equal(jobs.size,0);assert.ok(classes.has('home-motion-paused'));assert.equal(events[0].open,true);
 c.document.hidden=true;open=false;c.syncHomeRuntimeVisibility();assert.equal(jobs.size,0);assert.equal(ticks,0);assert.equal(events.at(-1).open,false);
 c.document.hidden=false;c.syncHomeRuntimeVisibility();assert.equal(jobs.size,1);assert.equal(ticks,1);assert.equal(slides,1);c.syncHomeRuntimeVisibility();assert.equal(jobs.size,1);assert.equal(ticks,1);assert.ok(!classes.has('home-motion-paused'));
 c.document.hidden=true;c.syncHomeRuntimeVisibility();assert.equal(jobs.size,0);c.window.ADKRuntime={stopped:true};c.document.hidden=false;c.syncHomeRuntimeVisibility();assert.equal(jobs.size,0);
});
