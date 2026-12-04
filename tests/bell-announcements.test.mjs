import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';

const html=await readFile(new URL('../adk-app.html',import.meta.url),'utf8');
function source(start,end){const a=html.indexOf(start),b=html.indexOf(end,a+start.length);assert.ok(a>=0&&b>a);return html.slice(a,b);}
const scheduleSource=source('        function makeBellEvent(', '        function loadBroadcastMessages(');

test('new and saved period alerts use 20 seconds while every lunch duration is preserved',()=>{
  const c={};vm.createContext(c);vm.runInContext(scheduleSource,c);
  const defaults=c.defaultBellSchedule();
  for(const p of defaults.periods)for(const event of [p.startEvent,p.endEvent]){assert.equal(event.displayMode,'seconds');assert.equal(event.displaySeconds,20);}
  for(const g of defaults.grades){assert.equal(g.event.displayMode,'minutes');assert.equal(g.event.displayMinutes,1);assert.equal(g.event.displaySeconds,undefined);}
  const saved=JSON.parse(JSON.stringify(defaults));
  saved.periods.forEach(p=>{for(const event of [p.startEvent,p.endEvent]){delete event.displaySeconds;event.displayMode='next';event.text='사용자 안내';event.pillColor='#123456';}});
  saved.grades[0].event.displayMinutes=7;saved.grades[1].event.displayMode='next';saved.grades[2].event.displayMinutes=3;
  const normalized=c.normalizeBellSchedule(saved);
  for(const p of normalized.periods)for(const event of [p.startEvent,p.endEvent]){assert.equal(event.displayMode,'seconds');assert.equal(event.displaySeconds,20);assert.equal(event.text,'사용자 안내');assert.equal(event.pillColor,'#123456');}
  assert.equal(JSON.stringify(normalized.grades),JSON.stringify(saved.grades));
  normalized.periods[0].startEvent.displayMode='minutes';normalized.periods[0].startEvent.displayMinutes=2;
  const reloaded=c.normalizeBellSchedule(JSON.parse(JSON.stringify(normalized)));
  assert.equal(reloaded.periods[0].startEvent.displayMode,'minutes');assert.equal(reloaded.periods[0].startEvent.displayMinutes,2);
});

function controller(hour,minute){
  let elapsed=0,nextId=0;const timers=new Map(),storage=new Map(),elements=new Map();
  const setTimeout=(fn,ms)=>{const id=++nextId;timers.set(id,{fn,at:elapsed+ms});return id;},clearTimeout=id=>timers.delete(id);
  const element=()=>({hidden:true,style:{setProperty(){},getPropertyValue:()=>'',removeProperty(){}},classList:{add(){},remove(){},contains:()=>false},getBoundingClientRect:()=>({width:300})});
  const fixed=new Date(2026,10,30,hour,minute);
  const c={Date:class extends Date{constructor(...args){super(...(args.length?args:[fixed.getTime()+elapsed]));}},
    window:{setTimeout,clearTimeout,innerWidth:1440},clearTimeout,requestAnimationFrame:fn=>fn(),
    document:{getElementById(id){if(!elements.has(id))elements.set(id,element());return elements.get(id);},body:element()},
    localStorage:{getItem:key=>storage.get(key)||null,setItem:(key,value)=>storage.set(key,value)},
    broadcastActiveMessage:null,broadcastTimer:0,broadcastSpeechTimer:0,broadcastQueue:[],broadcastMessages:[],
    broadcastMarqueeAnimation:null,broadcastEntryAnimation:null,developerBroadcastPreviewActive:false,
    stopBroadcastSpeech(){},stopBroadcastSound(){},setBroadcastFont(){},updateBroadcastMarquee(){},refreshLowPerformancePillContrast(){},
    playBroadcastCue:()=>0,speakBroadcastText(){},updateMusicBarVisibility(){},saveBroadcastMessages(){},renderBroadcastMessages(){},timelineRank:()=>0};
  vm.createContext(c);vm.runInContext(scheduleSource+source('        function broadcastColor(', '        function broadcastEscape(')+source('        function bellTimeValue(', '        function bellEventEditor(')+source('        function showBroadcastMessage(', '        function renderBroadcastMessages('),c);
  c.bellSchedule=c.defaultBellSchedule();
  const tick=ms=>{const target=elapsed+ms;while(true){const due=[...timers].filter(([,t])=>t.at<=target).sort((a,b)=>a[1].at-b[1].at)[0];if(!due)break;timers.delete(due[0]);elapsed=due[1].at;due[1].fn();}elapsed=target;};
  return {c,tick,timers};
}

test('grade lunch alerts fire at 12:30 for grade two and 12:40 for grade one',()=>{
  for(const [hour,minute,grade] of [[12,30,2],[12,40,1]]){
    const {c}=controller(hour,minute);c.scanBroadcastSchedules();assert.equal(c.broadcastActiveMessage.title,grade+'학년 급식 이동');
  }
  for(const [hour,minute] of [[12,50],[13,0]]){const {c}=controller(hour,minute);c.scanBroadcastSchedules();assert.equal(c.broadcastActiveMessage,null);}
});

test('previous saved lunch defaults migrate without changing other grade or event settings',()=>{
  const c={};vm.createContext(c);vm.runInContext(scheduleSource,c);const saved=JSON.parse(JSON.stringify(c.defaultBellSchedule()));delete saved.lunchTimesVersion;
  saved.grades[0].time='13:00';saved.grades[1].time='12:50';saved.grades[0].event.displayMinutes=7;saved.grades[1].event.text='저장한 안내';
  const normalized=c.normalizeBellSchedule(saved);assert.equal(normalized.grades[0].time,'12:40');assert.equal(normalized.grades[1].time,'12:30');assert.equal(normalized.grades[2].time,'12:20');assert.equal(normalized.lunchTimesVersion,1);
  for(let i=0;i<3;i++)assert.equal(JSON.stringify(normalized.grades[i].event),JSON.stringify(saved.grades[i].event));
  assert.equal(JSON.stringify(normalized.periods),JSON.stringify(saved.periods));assert.equal(JSON.stringify(normalized.lunch),JSON.stringify(saved.lunch));
});

test('custom saved lunch times and subsequent edits survive repeated normalization',()=>{
  const c={};vm.createContext(c);vm.runInContext(scheduleSource,c);const saved=JSON.parse(JSON.stringify(c.defaultBellSchedule()));delete saved.lunchTimesVersion;
  saved.grades[0].time='12:45';saved.grades[1].time='12:35';let normalized=c.normalizeBellSchedule(saved);
  assert.equal(normalized.grades[0].time,'12:45');assert.equal(normalized.grades[1].time,'12:35');
  normalized.grades[0].time='13:00';normalized.grades[1].time='12:50';normalized=c.normalizeBellSchedule(JSON.parse(JSON.stringify(normalized)));
  assert.equal(normalized.grades[0].time,'13:00');assert.equal(normalized.grades[1].time,'12:50');
});

test('a scheduled period start remains visible for exactly 20 seconds and then restores the pill',()=>{
  const {c,tick,timers}=controller(10,30);c.scanBroadcastSchedules();
  assert.equal(c.broadcastActiveMessage.title,'3교시 시작');assert.equal(c.broadcastActiveMessage.displaySeconds,20);
  tick(19999);assert.equal(c.broadcastActiveMessage.title,'3교시 시작');
  tick(1);assert.equal(c.broadcastActiveMessage,null);
  tick(700);assert.equal(timers.size,0);
});

test('a period end hands off after 20 seconds to a simultaneous lunch alert with its original full duration',()=>{
  for(const minutes of [1,3,7]){
    const {c,tick,timers}=controller(12,20);c.bellSchedule.grades[2].event.displayMinutes=minutes;c.scanBroadcastSchedules();
    assert.equal(c.broadcastActiveMessage.title,'4교시 종료');assert.equal(c.broadcastQueue.length,1);
    tick(19999);assert.equal(c.broadcastActiveMessage.title,'4교시 종료');
    tick(1);assert.equal(c.broadcastActiveMessage.title,'3학년 급식 이동');
    tick(minutes*60000-1);assert.equal(c.broadcastActiveMessage.title,'3학년 급식 이동');
    tick(1);assert.equal(c.broadcastActiveMessage,null);
    tick(700);assert.equal(timers.size,0);
  }
});

test('lunch alerts configured to last until the next message still have no expiry timer',()=>{
  const {c,tick,timers}=controller(12,20);c.bellSchedule.grades[2].event.displayMode='next';c.scanBroadcastSchedules();
  tick(20000);assert.equal(c.broadcastActiveMessage.title,'3학년 급식 이동');
  tick(3600000);assert.equal(c.broadcastActiveMessage.title,'3학년 급식 이동');assert.equal(timers.size,0);
});
