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
  const element=()=>({hidden:true,style:{setProperty(){},getPropertyValue:()=>'',removeProperty(){}},classList:{add(){},remove(){},toggle(){},contains:()=>false},addEventListener(){},getBoundingClientRect:()=>({width:300})});
  const fixed=new Date(2026,10,30,hour,minute);
  const c={Date:class extends Date{static now(){return fixed.getTime()+elapsed;}constructor(...args){super(...(args.length?args:[fixed.getTime()+elapsed]));}},
    window:{setTimeout,clearTimeout,innerWidth:1440},clearTimeout,requestAnimationFrame:fn=>fn(),
    queueMicrotask,document:{documentElement:{dataset:{}},getElementById(id){if(!elements.has(id))elements.set(id,element());return elements.get(id);},body:element()},
    localStorage:{getItem:key=>storage.get(key)||null,setItem:(key,value)=>storage.set(key,value)},
    broadcastActiveMessage:null,broadcastTimer:0,broadcastSpeechTimer:0,broadcastQueue:[],broadcastMessages:[],
    broadcastMarqueeAnimation:null,broadcastEntryAnimation:null,developerBroadcastPreviewActive:false,
    stopBroadcastSpeech(){},stopBroadcastSound(){},setBroadcastFont(){},updateBroadcastMarquee(){},refreshLowPerformancePillContrast(){},
    playBroadcastCue:()=>0,speakBroadcastText(){},updateMusicBarVisibility(){},saveBroadcastMessages(){},renderBroadcastMessages(){},timelineRank:()=>0};
  vm.createContext(c);vm.runInContext(scheduleSource+source('        const DISASTER_API_KEY=', '        function broadcastSoundOptions(')+source('        function broadcastColor(', '        function broadcastEscape(')+source('        function bellTimeValue(', '        function bellEventEditor(')+source('        function showBroadcastMessage(', '        function renderBroadcastMessages('),c);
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

test('재난 문자는 교시와 급식 알림에 순서를 내주고 수신 시각 기준 한 시간까지만 무음으로 복귀한다',()=>{
  const {c,tick,timers}=controller(12,19),sounds=[],speech=[];
  c.playBroadcastCue=(_,type)=>{sounds.push(type);return 0;};
  c.speakBroadcastText=text=>speech.push(text);
  c.showDisasterMessage({text:'훈련'},true);
  tick(60000);assert.equal(timers.size,1);
  c.scanBroadcastSchedules();
  assert.equal(c.broadcastActiveMessage.title,'4교시 종료');assert.equal(c.broadcastQueue.length,1);
  tick(20000);assert.equal(c.broadcastActiveMessage.title,'3학년 급식 이동');
  tick(60000);assert.equal(c.broadcastActiveMessage.text,'훈련');
  tick(10*60000-80000);c.scanBroadcastSchedules();
  assert.equal(c.broadcastActiveMessage.title,'2학년 급식 이동');
  tick(60000);assert.equal(c.broadcastActiveMessage.text,'훈련');
  tick(48*60000-1);assert.equal(c.broadcastActiveMessage.text,'훈련');
  assert.equal(sounds.filter(type=>type==='bell').length,1);
  assert.equal(speech.filter(text=>text==='훈련').length,1);
  tick(1);assert.equal(c.broadcastActiveMessage,null);tick(700);assert.equal(timers.size,0);
});

test('재난 문자 도착이 진행 중인 교시와 대기 중인 급식 안내를 지우지 않는다',()=>{
  const {c,tick,timers}=controller(12,20);
  c.scanBroadcastSchedules();tick(5000);c.showDisasterMessage({text:'첫 문자'});
  assert.equal(c.broadcastActiveMessage.title,'4교시 종료');assert.equal(c.broadcastQueue.length,1);
  tick(15000);assert.equal(c.broadcastActiveMessage.title,'3학년 급식 이동');
  tick(60000);assert.equal(c.broadcastActiveMessage.text,'첫 문자');
  tick(3600000-75000);assert.equal(c.broadcastActiveMessage,null);
  tick(700);assert.equal(timers.size,0);
});

test('한 시간이 지나도 진행 중인 예약 방송은 끝까지 유지하고 만료된 문자는 복원하지 않는다',()=>{
  const {c,tick,timers}=controller(10,0);
  c.showDisasterMessage({text:'훈련'});tick(3590000);
  c.broadcastMessages=[{id:'test',mode:'scheduled',scheduledAt:c.Date.now(),text:'예약',displayMode:'minutes',displayMinutes:1}];
  c.scanBroadcastSchedules();assert.equal(c.broadcastActiveMessage.text,'예약');
  tick(59999);assert.equal(c.broadcastActiveMessage.text,'예약');
  tick(1);assert.equal(c.broadcastActiveMessage,null);tick(700);assert.equal(timers.size,0);
});

test('한 번에 받은 재난 문자는 모두 표시하고 새 수신·직접 방송·수동 종료 뒤에도 타이머가 쌓이지 않는다',async()=>{
  const {c,tick,timers}=controller(8,0);
  let deliver;c.window.ADKAlerts={rowId:r=>r.SN,start(_,callback){deliver=callback;}};
  c.initDisasterAlerts();
  deliver({SN:1,MSG_CN:'첫째'});deliver({SN:2,MSG_CN:'둘째',EMRG_STEP_NM:'긴급재난'});
  await Promise.resolve();
  assert.match(c.broadcastActiveMessage.text,/첫째.*둘째/);assert.equal(c.broadcastActiveMessage.pillColor,'#b91c1c');
  tick(900000);deliver({SN:3,MSG_CN:'최신'});await Promise.resolve();tick(700);
  assert.doesNotMatch(c.broadcastActiveMessage.text,/첫째|둘째/);assert.equal(timers.size,1);
  tick(2700000);assert.match(c.broadcastActiveMessage.text,/최신/);
  for(let i=0;i<100;i++){
    c.queueBroadcastMessage({text:'일반',displayMode:'seconds',displaySeconds:2},true);
    assert.equal(c.broadcastActiveMessage.text,'일반');
    tick(3000);assert.match(c.broadcastActiveMessage.text,/최신/);assert.equal(timers.size,1);
  }
  c.finishBroadcast(true);tick(700);assert.equal(c.broadcastActiveMessage,null);assert.equal(timers.size,0);
});

test('재난 문자는 길이에 관계없이 오른쪽에서 진입하고 1.5초 멈춘 뒤 같은 애니메이션으로 반복한다',()=>{
  const {c,tick,timers}=controller(9,0),track=c.document.getElementById('broadcast-marquee-track'),viewport=c.document.getElementById('broadcast-text-viewport');
  const copy={scrollWidth:840},running=new Set();
  viewport.clientWidth=420;track.children=[copy,{}];
  track.animate=(frames,timing)=>{
    const animation={frames,timing,playState:'running',cancel(){running.delete(this);},pause(){this.playState='paused';},play(){this.playState='running';}};
    running.add(animation);return animation;
  };
  vm.runInContext(source('        function refreshDisasterPillWidth(', '        function setBroadcastFont('),c);
  c.showDisasterMessage({text:'스크롤'});tick(1000);
  const {timing,frames}=c.broadcastMarqueeAnimation;
  assert.equal(running.size,1);assert.equal(timers.size,1);assert.equal(timing.iterations,Infinity);
  assert.equal(timing.duration,21500);assert.equal(frames[0].transform,'translateX(420px)');
  assert.equal(frames[1].transform,'translateX(-420px)');assert.equal(frames[1].transform,frames[2].transform);
  assert.ok(Math.abs((1-frames[1].offset)*timing.duration-1500)<0.001);
  c.document.hidden=true;c.syncDisasterPillMotion();assert.equal(c.broadcastMarqueeAnimation.playState,'paused');
  c.document.hidden=false;c.syncDisasterPillMotion();assert.equal(c.broadcastMarqueeAnimation.playState,'running');
  viewport.clientWidth=600;copy.scrollWidth=240;c.refreshDisasterPillWidth();
  assert.equal(running.size,1);assert.equal(c.broadcastMarqueeAnimation.frames[1].transform,'translateX(180px)');
  c.queueBroadcastMessage({text:'일반',displayMode:'seconds',displaySeconds:20},false);
  assert.equal(running.size,0);tick(21000);assert.equal(running.size,1);
  c.finishBroadcast(true);tick(700);assert.equal(running.size,0);assert.equal(timers.size,0);
});

test('같은 탭 새로고침은 실제 문자만 조용히 복원하고 원래 만료 시각을 지킨다',()=>{
  const data=new Map(),sessionStorage={getItem:key=>data.get(key)||null,setItem:(key,value)=>data.set(key,value),removeItem:key=>data.delete(key)};
  const original=controller(9,0);
  original.c.sessionStorage=sessionStorage;
  original.c.showDisasterMessage({id:'disaster:123',text:'실제 수신 경로 시험'});
  assert.equal(data.size,1);
  const {c,tick,timers}=controller(9,45);
  c.window.ADKAlerts={start(){}};c.sessionStorage=sessionStorage;
  c.playBroadcastCue=()=>assert.fail('새로고침으로 효과음 재생');
  c.speakBroadcastText=()=>assert.fail('새로고침으로 음성 안내 재생');
  c.initDisasterAlerts();tick(15*60000-1);assert.equal(c.broadcastActiveMessage.id,'disaster:123');
  tick(1);assert.equal(c.broadcastActiveMessage,null);assert.equal(data.size,0);
  tick(700);assert.equal(timers.size,0);
  original.c.showDisasterMessage({text:'훈련'},true);assert.equal(data.size,0);
});
