import test from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';import {readFile} from 'node:fs/promises';
const html=await readFile(new URL('../adk-app.html',import.meta.url),'utf8'),start=html.indexOf('        function clearDeveloperNotificationTest()'),end=html.indexOf('        function setupDeveloperWorkspace()',start),helperStart=html.indexOf('    function removeDeveloperTestNotifications('),helper=html.slice(helperStart,html.indexOf('    function updateNotificationUI()',helperStart));
function harness(mode='single'){
 const nodes=new Map([['dev-notification-scenario',{value:mode}],['dev-notification-duration',{value:'3'}],['dev-notification-status',{}]]),jobs=new Map();let id=0,hidden=0,ui=0;
 const real={id:'real',title:'실제 알림'},c={developerOptionsEnabled:true,developerNotificationSequence:0,developerNotificationIds:new Set(),developerNotificationTimer:null,appNotifications:[real],notificationPillId:null,document:{getElementById:id=>nodes.get(id)},window:{setTimeout(fn,ms){jobs.set(++id,{fn,ms});return id;},clearTimeout:id=>jobs.delete(id)},renderDeveloperWorkspaceStatus(){},updateNotificationUI(){ui++;},hideNotificationPill(){hidden++;},addCustomNotification(type,title,message,url,target,options){const item={id:'test-'+(c.appNotifications.length+id),type,title,message,options};c.appNotifications.push(item);c.notificationPillId=item.id;return item;}};
 vm.runInNewContext(html.slice(start,end)+helper,c);return {c,nodes,jobs,real,get hidden(){return hidden;},get ui(){return ui;},next(){const [id,job]=jobs.entries().next().value;jobs.delete(id);job.fn();return job.ms;}};
}
test('notification tests are developer gated and use the existing notification controller',()=>{
 const h=harness();h.c.developerOptionsEnabled=false;h.c.runDeveloperNotificationTest();assert.equal(h.c.appNotifications.length,1);h.c.developerOptionsEnabled=true;h.c.runDeveloperNotificationTest();assert.equal(h.c.appNotifications.length,2);assert.equal(h.c.appNotifications[1].developerTest,true);assert.equal(h.c.appNotifications[1].options.previewDurationMs,3000);assert.equal(h.jobs.size,0);
});
test('burst and interrupted-close tests use at most one pending developer timeout',()=>{
 const burst=harness('burst');burst.c.runDeveloperNotificationTest();assert.equal(burst.jobs.size,1);assert.equal(burst.next(),650);assert.equal(burst.jobs.size,1);assert.equal(burst.next(),650);assert.equal(burst.jobs.size,0);assert.equal(burst.c.developerNotificationIds.size,3);
 const close=harness('interrupt');close.c.runDeveloperNotificationTest();assert.equal(close.next(),3150);assert.equal(close.c.appNotifications.length,3);assert.equal(close.jobs.size,0);
});
test('unread mode dismisses only its preview, and cleanup removes only owned test alerts',()=>{
 const h=harness('unread');h.c.runDeveloperNotificationTest();assert.equal(h.hidden,1);h.c.appNotifications.push({id:'other-test',developerTest:true});h.c.clearDeveloperNotificationTest();assert.deepEqual(Array.from(h.c.appNotifications,item=>item.id),['real','other-test']);assert.equal(h.c.developerNotificationIds.size,0);assert.equal(h.jobs.size,0);assert.equal(h.c.appNotifications[0],h.real);
});
test('restarting or clearing a test cancels delivery of queued alerts',()=>{
 const h=harness('burst');h.c.runDeveloperNotificationTest();h.c.clearDeveloperNotificationTest();assert.equal(h.jobs.size,0);assert.equal(h.c.appNotifications.length,1);h.c.runDeveloperNotificationTest();h.c.runDeveloperNotificationTest();assert.equal(h.jobs.size,1);assert.equal(h.c.appNotifications.length,2);
});
