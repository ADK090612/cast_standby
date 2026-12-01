import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
const html=await readFile(new URL('../adk-app.html',import.meta.url),'utf8');
function source(name){
  const pattern=new RegExp('^        (?:async )?function '+name+'\\(','m'),start=html.search(pattern);
  assert.ok(start>=0,name);const rest=html.slice(start+10),next=rest.search(/^        (?:async )?function /m);
  return html.slice(start,start+10+next);
}
function harness(){
  let hosted=true,cancelled=0,requests=0;const notices=[],preferences=new Map([['dashboardAutoUpdateEnabled','true']]),jobs=new Set([1,2,3]);
  const window={location:new URL('https://example.test/app/index.html')};window.parent={ADKFullscreenHost:{contains:child=>hosted&&child===window}};
  const c={URL,window,document:{documentElement:{dataset:{}},getElementById:()=>({textContent:''})},REPO_URL:'https://example.test/repo',localStorage:{getItem:key=>preferences.get(key),setItem:(key,value)=>preferences.set(key,value)},
    autoUpdateIntervalId:1,autoUpdateReloadId:2,autoUpdateCountdownId:3,updateCheckGeneration:0,AUTO_UPDATE_INTERVAL:300000,
    clearInterval:id=>jobs.delete(id),clearTimeout:id=>jobs.delete(id),setInterval(){throw Error('A hosted page must not schedule update checks');},
    cancelScheduledAutoUpdate(){cancelled++;jobs.delete(c.autoUpdateReloadId);jobs.delete(c.autoUpdateCountdownId);c.autoUpdateReloadId=null;c.autoUpdateCountdownId=null;},
    addCustomNotification(...args){notices.push(args);},fetch(){requests++;throw Error('A hosted page must not query updates');}};
  const checkStart=html.indexOf('        async function checkForUpdates('),checkEnd=html.indexOf('\n        updateNotificationHeader.addEventListener',checkStart);
  vm.createContext(c);vm.runInContext(['isHostedUpdateBlocked','stopHostedAutoUpdate','startUpdateInstallation','configureAutoUpdate','scheduleAutoUpdate','beginScheduledUpdate'].map(source).join('\n')+html.slice(checkStart,checkEnd),c);
  return {c,jobs,notices,preferences,setHosted:value=>{hosted=value;},get cancelled(){return cancelled;},get requests(){return requests;}};
}
test('manual hosted installation explains fullscreen exit and cancels update timers without changing the preference',()=>{
  const h=harness();assert.equal(h.c.startUpdateInstallation(),false);
  assert.equal(h.jobs.size,0);assert.equal(h.c.document.documentElement.dataset.updateLeaving,undefined);
  assert.equal(h.notices.length,1);assert.match(h.notices[0][2],/전체화면을 한 번 해제/);assert.equal(h.preferences.get('dashboardAutoUpdateEnabled'),'true');
});
test('hosted update checks, real and simulated countdowns stay stopped until the new top-level page',async()=>{
  const h=harness();await h.c.checkForUpdates();h.c.configureAutoUpdate(true);
  h.c.scheduleAutoUpdate('99.0.0','test',{simulation:true});h.c.beginScheduledUpdate('99.0.0','test',0);
  assert.equal(h.requests,0);assert.equal(h.jobs.size,0);assert.equal(h.notices.length,0);assert.equal(h.preferences.get('dashboardAutoUpdateEnabled'),'true');
  await h.c.checkForUpdates(true);assert.equal(h.notices.length,1);
  h.setHosted(false);assert.equal(h.c.stopHostedAutoUpdate(),false);
});
for(const outcome of ['load','error'])test('late developer diagnostics '+outcome+' cannot restart a stopped host or touch removed UI',async()=>{
  let script,activated=0;
  const c={developerOptionsEnabled:true,developerRuntimePromise:null,window:{ADKRuntime:{stopped:false},ADKDiagnostics:{activate(){activated++;}}},
    document:{createElement(){script={remove(){}};return script;},head:{append(){}},getElementById(){throw Error('Stopped UI must not be touched');}}};
  vm.createContext(c);vm.runInContext(source('enableDeveloperRuntime'),c);c.enableDeveloperRuntime();c.window.ADKRuntime.stopped=true;
  script[outcome==='load'?'onload':'onerror']();await new Promise(resolve=>setImmediate(resolve));assert.equal(activated,0);
});
