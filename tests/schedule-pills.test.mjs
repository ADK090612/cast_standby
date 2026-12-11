import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
const html=await readFile(new URL('../adk-app.html',import.meta.url),'utf8');
const start=html.indexOf('        function stopSimpleSchedulePillEmphasis('),end=html.indexOf('        function updateSimpleSchedulePills(',start);
const constants=html.match(/^        const SCHEDULE_PILL_PEAK=.*$/m)[0]+'\n'+html.match(/^        const schedulePillMotion=.*$/m)[0];
function motion(count=3,viewport=1000){
  const animations=[];let eligible=true;
  function element(){const classes=new Set();return {style:{},classList:{add:name=>classes.add(name),remove:name=>classes.delete(name),contains:name=>classes.has(name)},animate(frames,options){
    const animation={frames,options,startTime:0,playState:'running',onfinish:null,cancel(){this.playState='idle';},pause(){this.playState='paused';},play(){this.playState='running';}};animations.push(animation);return animation;
  }};}
  const c={document:{hidden:false,timeline:{currentTime:1000},getElementById:()=>({clientWidth:viewport})},homeRuntimePaused:false,isSchedulePillsEnabled:()=>eligible};
  vm.createContext(c);vm.runInContext(constants+'\n'+html.slice(start,end),c);const state=vm.runInContext('schedulePillMotion',c);
  state.track=element();state.query={matches:false};state.viewport=viewport;state.total=count*206+6;
  state.entries=Array.from({length:count},(_,index)=>({element:element(),scale:1-index*.12,width:200,left:6+index*206}));
  const finish=()=>{const animation=state.driver,callback=animation.onfinish;animation.playState='finished';callback();};
  return {c,state,animations,finish,element,setEligible:value=>{eligible=value;}};
}
test('schedule emphasis visits every pill from left to right and wraps with one active pill',()=>{
  const h=motion();h.c.syncSimpleSchedulePillMotion();
  for(const index of [0,1,2,0]){
    assert.equal(h.state.index,index);assert.equal(h.state.entries.filter(e=>e.element.classList.contains('is-emphasized')).length,1);
    assert.equal(h.state.entries[index].element.classList.contains('is-emphasized'),true);h.finish();
  }
});
test('movement uses only transforms and opacity while followers move by the same amount',()=>{
  const h=motion();h.c.syncSimpleSchedulePillMotion();assert.equal(h.state.animations.length,3);
  for(const animation of h.state.animations)for(const frame of animation.frames){assert.ok(Object.keys(frame).every(key=>['offset','easing','transform','opacity'].includes(key)));}
  assert.deepEqual(h.state.animations[1].frames.map(frame=>frame.transform.split(' scale(')[0]),h.state.animations[2].frames.map(frame=>frame.transform.split(' scale(')[0]));
  for(let index=1;index<3;index++)assert.ok(h.state.animations[index].frames.every(frame=>frame.transform.endsWith('scale('+h.state.entries[index].scale+')')),'Following pills retain their own base scale while moving');
  assert.equal(h.state.entries[1].left-h.state.entries[0].left-h.state.entries[0].width,6,'Baseline spacing has no reserved expansion room');
});
test('settings and hidden tabs pause without advancing and resume the same animations',()=>{
  const h=motion();h.c.syncSimpleSchedulePillMotion();const driver=h.state.driver;
  h.c.homeRuntimePaused=true;h.c.syncSimpleSchedulePillMotion();assert.ok(h.state.animations.every(a=>a.playState==='paused'));assert.equal(h.state.index,0);
  h.c.homeRuntimePaused=false;h.c.syncSimpleSchedulePillMotion();assert.equal(h.state.driver,driver);assert.ok(h.state.animations.every(a=>a.playState==='running'));
  h.c.document.hidden=true;h.c.syncSimpleSchedulePillMotion();assert.ok(h.state.animations.every(a=>a.playState==='paused'));
});
test('reduced motion, disabled pills and shutdown cancel the sequence and ignore stale completions',()=>{
  const h=motion();h.c.syncSimpleSchedulePillMotion();const stale=h.state.driver.onfinish;
  h.state.query.matches=true;h.c.syncSimpleSchedulePillMotion();assert.equal(h.state.driver,null);assert.equal(h.state.animations.length,0);stale();assert.equal(h.state.index,0);
  h.state.query.matches=false;h.c.syncSimpleSchedulePillMotion();assert.ok(h.state.driver);h.setEligible(false);h.c.syncSimpleSchedulePillMotion();assert.equal(h.state.driver,null);
  h.setEligible(true);h.state.stopped=true;h.c.syncSimpleSchedulePillMotion();assert.equal(h.state.driver,null);
});
test('narrow screens reveal the next schedule before its pulse and retain the sequence',()=>{
  const h=motion(3,260);h.c.syncSimpleSchedulePillMotion();h.finish();assert.equal(h.state.index,1);
  assert.equal(h.state.animations.length,1);assert.equal(h.state.driver.options.duration,560);h.finish();
  assert.equal(h.state.index,1);assert.equal(h.state.entries[1].element.classList.contains('is-emphasized'),true);assert.ok(h.state.offset>0);
});

test('schedule rebuilding keeps date labels, D-day priority, decreasing scales and removal behavior',()=>{
  function node(){const classes=new Set();return {children:[],style:{setProperty(name,value){this[name]=value;}},classList:{add:name=>classes.add(name),remove:name=>classes.delete(name),contains:name=>classes.has(name),toggle(name,value){value?classes.add(name):classes.delete(name);}},append(...children){this.children.push(...children);},appendChild(child){this.children.push(child);},replaceChildren(){this.children=[];},get childElementCount(){return this.children.length;},setAttribute(){}};}
  const container=node(),state={entries:[],track:null,index:0,offset:0};let enabled=true,stops=0,layouts=0;
  const schedules=[{date:'2026.12.20',event:'점 형식 날짜',diff:19},{date:'2026-12-21',event:'ISO 날짜',diff:20},{date:'2026.12.03',event:'가까운 일정',diff:2},{date:'2026.11.30',event:'선택한 일정',diff:-1,dday:true}];
  const c={document:{getElementById:()=>container,createElement:node},schedulePillMotion:state,simpleSchedulePillsDay:'',isSchedulePillsEnabled:()=>enabled,clockDateFormatter:()=>({format:()=>'2026-12-01'}),getCombinedSchedules:()=>schedules,calcDdayDiffDays:date=>schedules.find(item=>item.date===date).diff,stopSimpleSchedulePillEmphasis:()=>{stops++;},layoutSimpleSchedulePills:()=>{layouts++;}};
  const renderEnd=html.indexOf('        function updateDdayBanner()',end);vm.createContext(c);vm.runInContext(html.slice(end,renderEnd),c);
  c.updateSimpleSchedulePills(true);
  const pills=Array.from(state.entries,entry=>entry.element);
  assert.deepEqual(pills.map(pill=>pill.children[0].children[0]?.textContent||pill.children[0].textContent),['D+1','D-2','12/20','12/21']);
  assert.equal(state.entries[2].calendarText.textContent,'12/20');assert.equal(state.entries[2].countdownText.textContent,'D-19');assert.ok(pills[2].title.includes('D-19'));
  assert.equal(state.entries[3].countdownText.textContent,'D-20');assert.equal(state.entries[1].countdownText,null);
  assert.equal(pills[0].title,'선택한 일정 (D+1)');assert.equal(layouts,1);
  assert.deepEqual(Array.from(state.entries,entry=>Number(entry.scale.toFixed(6))),[1,.76,.5776,.438976]);
  c.updateSimpleSchedulePills();assert.equal(layouts,1,'Unchanged days do not rebuild or remeasure');
  enabled=false;c.updateSimpleSchedulePills();assert.equal(container.childElementCount,0);assert.equal(state.entries.length,0);
  const stopped=stops;c.updateSimpleSchedulePills();assert.equal(stops,stopped,'Disabled empty pills do no repeat cleanup');
  enabled=true;for(let index=0;index<12;index++)schedules.push({date:'2027.01.'+String(index+1).padStart(2,'0'),event:'추가 일정 '+index,diff:30+index});
  c.updateSimpleSchedulePills(true);assert.equal(state.entries.length,5);assert.equal(state.allItems.length,16);assert.equal(state.entries[0].scale,1);assert.ok(Math.abs(state.entries.at(-1).scale-Math.pow(.76,4))<1e-10);
  assert.ok(state.entries.every((entry,index)=>entry.element.style['--pill-scale']===String(entry.scale)&&(!index||entry.scale<state.entries[index-1].scale)));
  const visited=[];for(let first=0;first<state.allItems.length;){state.windowStart=first;c.renderSimpleSchedulePillWindow();visited.push(...Array.from(state.entries,entry=>entry.element.children[1].textContent));first+=state.entries.length;}
  assert.deepEqual(visited,Array.from(state.allItems,item=>item.schedule.event),'Every loaded schedule remains in the paged rotation');
  state.query={matches:true};state.windowStart=0;c.renderSimpleSchedulePillWindow();assert.equal(state.entries.length,16,'Reduced-motion users can scroll the entire list without automatic motion');
});

test('fitting keeps every current pill and its maximum emphasis inside the available width',()=>{
  const from=html.indexOf('        function layoutSimpleSchedulePills()'),to=html.indexOf('        function setupSchedulePillMotion()',from);
  for(const viewport of [320,600,1400]){
    const state={entries:Array.from({length:5},(_,index)=>({scale:Math.pow(.76,index),element:{style:{},getBoundingClientRect:()=>({width:Math.min(170,viewport*.6)*Math.pow(.76,index)}),remove(){this.removed=true;}}})),track:{style:{}},query:{matches:false},index:0,offset:0};
    const c={schedulePillMotion:state,SCHEDULE_PILL_GAP:6,SCHEDULE_PILL_SPACE:6,SCHEDULE_PILL_PEAK:1.08,document:{getElementById:()=>({clientWidth:viewport,style:{setProperty(){}}})},stopSimpleSchedulePillEmphasis(){},syncSimpleSchedulePillMotion(){}};
    vm.runInNewContext(html.slice(from,to),c);c.layoutSimpleSchedulePills();assert.ok(state.entries.length>=1&&state.entries.length<=5);
    const growth=Math.max(...state.entries.map(e=>e.width/e.scale*1.08-e.width+12));assert.ok(state.total+growth<=viewport+.001);assert.equal(state.offset,0);
  }
});

test('the last displayed item advances the logical window instead of losing all later schedules',()=>{
  const h=motion(3,1000);h.state.allItems=Array.from({length:20},()=>({}));const windows=[];h.c.renderSimpleSchedulePillWindow=()=>windows.push(h.state.windowStart);h.c.syncSimpleSchedulePillMotion();h.finish();h.finish();h.finish();assert.deepEqual(windows,[]);assert.equal(h.state.driver.options.duration,200);h.finish();assert.deepEqual(windows,[3]);
  const tail=motion(1,1000);tail.state.allItems=Array.from({length:20},()=>({}));tail.state.windowStart=19;tail.c.renderSimpleSchedulePillWindow=()=>windows.push(tail.state.windowStart);tail.c.syncSimpleSchedulePillMotion();tail.finish();tail.finish();assert.deepEqual(windows,[3,0]);
});

test('each pill grows at half speed, holds the same peak for five seconds and shrinks at half speed',()=>{
  const h=motion();h.c.syncSimpleSchedulePillMotion();const peaks=[];
  for(let index=0;index<3;index++){
    const {frames,options}=h.state.driver;
    assert.equal(options.easing,'linear','Overall easing must preserve the five-second hold');
    assert.equal(options.duration,9320);
    const times=frames.map(frame=>frame.offset*options.duration);
    assert.ok(Math.abs(times[1]-2160)<1e-6);
    assert.ok(Math.abs(times[2]-times[1]-5000)<1e-6);
    assert.ok(Math.abs(times[3]-times[2]-2160)<1e-6);
    assert.equal(frames[1].transform,frames[2].transform);
    const scale=Number(frames[1].transform.match(/scale\(([^)]+)\)/)[1]);
    assert.ok(Math.abs(scale-1.08)<1e-10);peaks.push(scale);h.finish();
  }
  assert.ok(peaks.every(peak=>Math.abs(peak-peaks[0])<1e-10));
});

test('a smaller pill creates enough space on both sides to grow to the common peak',()=>{
  const h=motion();h.state.index=1;h.c.syncSimpleSchedulePillMotion();
  const item=h.state.entries[1],growth=item.width/item.scale*1.08-item.width;
  const active=h.state.driver.frames[1].transform,follower=h.state.animations[1].frames[1].transform;
  const translation=transform=>Number(transform.match(/^translate\(([^p]+)px/)[1]);
  assert.equal(translation(active),6);
  assert.ok(Math.abs(translation(follower)-growth-12)<1e-10);
  assert.equal(h.state.entries[1].left-h.state.entries[0].left-h.state.entries[0].width,6,'Baseline spacing stays compact');
});

test('calendar and remaining days crossfade on the same timeline as growth, hold and shrink',()=>{
  const h=motion(),item=h.state.entries[0];item.calendarText=h.element();item.countdownText=h.element();
  h.c.syncSimpleSchedulePillMotion();const [pulse,calendar,countdown]=h.state.animations;
  assert.deepEqual(Array.from(calendar.frames,frame=>frame.opacity),[1,0,0,1]);
  assert.deepEqual(Array.from(countdown.frames,frame=>frame.opacity),[0,1,1,0]);
  assert.deepEqual(calendar.frames.map(frame=>frame.offset),pulse.frames.map(frame=>frame.offset));assert.equal(countdown.options.duration,pulse.options.duration);
  assert.equal(calendar.startTime,pulse.startTime);assert.equal(countdown.startTime,pulse.startTime);
  h.c.homeRuntimePaused=true;h.c.syncSimpleSchedulePillMotion();assert.equal(calendar.playState,'paused');assert.equal(countdown.playState,'paused');
  h.c.homeRuntimePaused=false;h.c.syncSimpleSchedulePillMotion();assert.equal(calendar.playState,'running');
  h.c.stopSimpleSchedulePillEmphasis();assert.equal(calendar.playState,'idle');assert.equal(countdown.playState,'idle');
});

test('window exit fades individual lenses in order and waits before replacing any schedule',()=>{
 const h=motion(5,2000);h.state.allItems=Array.from({length:17},()=>({}));let rendered=0,enter=false;h.c.renderSimpleSchedulePillWindow=value=>{rendered++;enter=value;};h.c.fadeSimpleSchedulePillWindow(false);
 assert.equal(rendered,0);assert.equal(h.state.animations.length,5);assert.deepEqual(Array.from(h.state.animations,a=>a.options.delay),[0,24,48,72,96]);assert.ok(h.state.animations.every(a=>a.frames[0].opacity===.88&&a.frames[1].opacity===0));
 h.c.homeRuntimePaused=true;h.c.syncSimpleSchedulePillMotion();assert.ok(h.state.animations.every(a=>a.playState==='paused'));h.c.homeRuntimePaused=false;h.c.syncSimpleSchedulePillMotion();h.finish();assert.equal(rendered,1);assert.equal(enter,true);assert.equal(h.state.windowStart,5);
});

test('window entrance completes before emphasis and cancelled fades cannot advance the next window',()=>{
 const h=motion(5,2000);h.state.allItems=Array.from({length:17},()=>({}));h.state.fadingIn=true;for(const e of h.state.entries)e.element.classList.add('is-entering');h.c.startSimpleSchedulePillEmphasis();assert.equal(h.state.driver.options.duration,280);assert.ok(h.state.animations.every(a=>a.frames[0].opacity===0&&a.frames[1].opacity===.88));h.finish();assert.equal(h.state.driver.options.duration,9320);assert.ok(h.state.entries.every(e=>!e.element.classList.contains('is-entering')));
 h.c.stopSimpleSchedulePillEmphasis();h.c.fadeSimpleSchedulePillWindow(false);const stale=h.state.driver.onfinish;h.state.query.matches=true;h.c.syncSimpleSchedulePillMotion();stale();assert.equal(h.state.windowStart,0);assert.equal(h.state.driver,null);
});
