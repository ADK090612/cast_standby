import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';

const html=await readFile(new URL('../adk-app.html',import.meta.url),'utf8');
function section(start,end){
 const from=html.indexOf(start),to=html.indexOf(end,from);
 assert.ok(from>=0&&to>from);
 return html.slice(from,to);
}
const jobsSource=section('        function maintainDashboardData()', '        function showInitialLoading()');
function dashboard(){
 const timers=new Map(),window=new EventTarget(),document=new EventTarget(),navigator={onLine:true},calls=[];
 let now=Date.parse('2026-12-12T23:57:00+09:00'),next=0;
 const context={window,document,navigator,Date:{now:()=>now},
   setTimeout(callback,delay){timers.set(++next,{callback,delay});return next;},clearTimeout(id){timers.delete(id);},
   fetchApiSchedules:options=>calls.push(['schedule',options.force]),fetchTodayMeal:options=>calls.push(['meal',options.force]),fetchManchon3DongWeather:options=>calls.push(['weather',options.force])};
 vm.runInNewContext(jobsSource,context);
 context.maintainDashboardData();
 return {timers,calls,window,document,navigator,advance(ms){now+=ms;},tick(){
    assert.equal(timers.size,1);
    const [id,{callback,delay}]=timers.entries().next().value;timers.delete(id);now+=delay;callback();return delay;
 }};
}
test('7일간 한국 자정에 급식과 일정을 전환하고 항상 한 개의 예약만 유지한다',()=>{
 const app=dashboard();
 assert.equal(app.tick(),180000);
 for(let hour=1;hour<168;hour++)assert.equal(app.tick(),3600000);
 assert.equal(app.calls.length,168*3);
 assert.equal(app.calls.filter(([name,force])=>name==='meal'&&force).length,7);
 assert.equal(app.calls.filter(([name,force])=>name==='schedule'&&force).length,7);
 assert.equal(app.timers.size,1);
});
test('절전과 복귀를 반복해도 지난 회차를 몰아서 조회하지 않으며 종료 시 예약을 해제한다',()=>{
 const app=dashboard();
 for(let count=0;count<100;count++){
   app.document.hidden=true;app.document.dispatchEvent(new Event('visibilitychange'));assert.equal(app.timers.size,0);
   app.advance(4*3600000);
   app.document.hidden=false;app.document.dispatchEvent(new Event('visibilitychange'));
   app.window.dispatchEvent(new Event('pageshow'));assert.equal(app.timers.size,1);
 }
 assert.equal(app.calls.length,300);
 app.navigator.onLine=false;app.window.dispatchEvent(new Event('offline'));assert.equal(app.timers.size,0);
 app.navigator.onLine=true;app.window.dispatchEvent(new Event('standby-network-restored'));
 assert.deepEqual(app.calls.at(-1),['schedule',true]);assert.equal(app.timers.size,1);
 app.window.dispatchEvent(new Event('standby-runtime-stop'));app.window.dispatchEvent(new Event('pageshow'));
 assert.equal(app.timers.size,0);
});
test('지속적으로 느린 빗방울 장면은 부하를 낮추고 일시 정지 구간을 제외한 안정 상태에서 복원한다',()=>{
 const context={};
 vm.runInNewContext(section('  const rainBudget=',"  let lastCelestialSignature=")+'\nthis.budget=rainBudget;',context);
 const run=(frames,ms)=>{for(let frame=0;frame<frames;frame++)context.trackRainLoad(ms,true);};
 run(80,25);assert.equal(context.budget.scale,1);
 run(160,25);assert.equal(context.budget.scale,.55);
 run(20,3000);assert.equal(context.budget.scale,.55);
 run(600,1000/60);assert.equal(context.budget.scale,.55);
 run(1300,1000/60);assert.equal(context.budget.scale,1);
 run(300,30);context.trackRainLoad(16,false);assert.equal(context.budget.scale,1);
});
test('누적 알림은 읽은 항목부터 정리하고 최신 100건과 현재 미리보기를 유지한다',()=>{
 const context={appNotifications:[],notificationListIsOpen:()=>false,notificationPillId:null,updateNotificationUI(){},showNotificationPill(){}};
 vm.runInNewContext(section('    function addCustomNotification(', '    function removeDeveloper'),context);
 for(let index=0;index<100;index++)context.addCustomNotification('general','알림',String(index));
 context.appNotifications[1].read=context.appNotifications[2].read=true;
 context.notificationPillId=context.appNotifications[1].id;
 context.addCustomNotification('general','알림','100');
 assert.deepEqual(context.appNotifications.slice(0,3).map(item=>item.message),['0','1','3']);
 for(let index=101;index<1000;index++)context.addCustomNotification('general','알림',String(index));
 assert.equal(context.appNotifications.length,100);assert.equal(context.appNotifications.at(-1).message,'999');
});
