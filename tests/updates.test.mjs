import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';

const html=await readFile(new URL('../adk-app.html',import.meta.url),'utf8');
function source(name){
  const start=html.indexOf('        function '+name+'('),next=html.slice(start+10).search(/\n        (?:async )?function /),end=start+10+next;
  assert.ok(start>=0&&end>start,name);return html.slice(start,end);
}
const helperSource=['isHostedUpdateBlocked','stopHostedAutoUpdate','readReleaseHighlights','renderUpdateAction','readReleaseMetadata','releaseUpdateAvailable','releaseLabel','runningKernelMetadata','kernelUpdateAvailable'].map(source).join('\n');
const helpers={};vm.createContext(helpers);vm.runInContext(helperSource,helpers);
const local={version:'2.8.0',build:'Ko-Kr-Daeryun-hs-v.2.8.0-4'};
function remoteMarkup(version='2.8.0',build='Ko-Kr-Daeryun-hs-v.2.8.0-5'){
  return `<p data-version='${version}' class='version' id='app-version-text'>${version}</p><p data-build='${build}' id='app-build-number'>${build}</p>`;
}

test('release metadata supports either attribute order and quote style',()=>{
  const result=helpers.readReleaseMetadata(remoteMarkup());assert.equal(result.version,'2.8.0');assert.equal(result.build,'Ko-Kr-Daeryun-hs-v.2.8.0-5');
  const current=helpers.readReleaseMetadata(html);assert.equal(current.version,html.match(/id="app-version-text"[^>]*data-version="([^"]+)"/)[1]);
  assert.equal(current.build,html.match(/id="app-build-number"[^>]*data-build="([^"]+)"/)[1]);
});

for(const [name,remote,expected] of [
  ['same version, newer build',{version:'2.8.0',build:'Ko-Kr-Daeryun-hs-v.2.8.0-5'},true],
  ['same release',local,false],
  ['same version, older build',{version:'2.8.0',build:'Ko-Kr-Daeryun-hs-v.2.8.0-3'},false],
  ['numeric build suffix 10 after 4',{version:'2.8.0',build:'Ko-Kr-Daeryun-hs-v.2.8.0-10'},true],
  ['newer app version without build',{version:'2.9.0',build:''},true],
  ['older app version despite larger build',{version:'2.7.9',build:'Ko-Kr-Daeryun-hs-v.2.7.9-999'},false],
  ['legacy same version without build',{version:'2.8.0',build:''},false],
  ['missing release metadata',{version:'',build:''},false],
  ['invalid version metadata',{version:'latest',build:'next'},false],
  ['a changed nonnumeric build identifier',{version:'2.8.0',build:'release-b'},true],
])test(name,()=>assert.equal(helpers.releaseUpdateAvailable(local,remote),expected));

function checkController({remote=remoteMarkup(),auto=true,snooze='0',offline=false}={}){
  const nodes=new Map(),alerts=[],scheduled=[],notifications=[];let requests=0,cancelled=0;
  function node(){const classes=new Set(['hidden']);return {textContent:'',dataset:{updateAction:'check'},children:[],replaceChildren(){this.children=[];},append(item){this.children.push(item);},classList:{add:(...names)=>names.forEach(n=>classes.add(n)),remove:(...names)=>names.forEach(n=>classes.delete(n)),contains:name=>classes.has(name)},getAttribute(){},querySelector:()=>node()};}
  for(const id of ['app-version-text','app-build-number','update-status-text','manual-check-update-btn','update-release-summary','update-release-highlights','update-release-summary-empty'])nodes.set(id,node());
  nodes.get('app-version-text').getAttribute=()=>local.version;nodes.get('app-build-number').getAttribute=()=>local.build;
  const context={AbortController,AbortSignal,updateCheckRequest:null,developerUpdateSimulationActive:false,detectedUpdateRelease:null,updateCheckGeneration:0,document:{getElementById:id=>nodes.get(id),createElement:()=>node()},localStorage:{getItem:()=>snooze},UPDATE_URL:'https://example.test/',REPO_URL:'https://example.test/repo',updateNotification:node(),updateNotificationHeader:node(),
    fetch:async()=>{requests++;if(offline)throw Error('offline');return {ok:true,text:async()=>remote};},console:{error(){}},ADKDialog:{notify:message=>alerts.push(message)},isAutoUpdateEnabled:()=>auto,scheduleAutoUpdate:(...args)=>scheduled.push(args),cancelScheduledAutoUpdate:()=>cancelled++,
    addCustomNotification(type,title,message,url,settingsView,options){const notification={type,title,message,url,settingsView,...options};notifications.push(notification);return notification;},refreshUpdateNotificationActions(){}};
  const start=html.indexOf('        async function checkForUpdates('),end=html.indexOf('\n        updateNotificationHeader.addEventListener',start);
  vm.createContext(context);vm.runInContext(helperSource+html.slice(start,end),context);
  return {context,nodes,alerts,scheduled,notifications,get requests(){return requests;},get cancelled(){return cancelled;}};
}

test('a newer build takes the existing manual install and auto-update route',async()=>{
  const c=checkController();await c.context.checkForUpdates(true);
  assert.equal(c.nodes.get('manual-check-update-btn').dataset.updateAction,'install');assert.equal(c.scheduled.length,1);assert.deepEqual(c.scheduled[0],['2.8.0','Ko-Kr-Daeryun-hs-v.2.8.0-5']);
  assert.ok(c.notifications[0].message.includes('2.8.0-5'));assert.ok(c.notifications[0].message.includes('10분'));assert.ok(c.nodes.get('update-status-text').textContent.includes('빌드'));
  assert.equal(c.notifications[0].settingsView,'update');assert.deepEqual(JSON.parse(JSON.stringify(c.notifications[0].updateRelease)),{version:'2.8.0',build:'Ko-Kr-Daeryun-hs-v.2.8.0-5',simulation:false});
});
test('the purple status light follows validated update detection and clears when that release is current',async()=>{
  const c=checkController(),states=[];c.context.window={ADKServiceStatus:{setUpdateAvailable:value=>states.push(value)}};await c.context.checkForUpdates();assert.equal(states.at(-1),true);c.context.fetch=async()=>({ok:true,text:async()=>remoteMarkup(local.version,local.build)});await c.context.checkForUpdates();assert.equal(states.at(-1),false);assert.equal(c.context.detectedUpdateRelease,null);
});

function withHighlights(markup,release,highlights){return markup+`<script type="application/json" id="adk-release-summary">${JSON.stringify({...release,highlights}).replace(/</g,'\\u003c')}</script>`;}
test('release highlights are taken from the matching remote version and build in the existing response',async()=>{
  const release={version:'2.8.0',build:'Ko-Kr-Daeryun-hs-v.2.8.0-5'},highlights=['첫 번째 변경점','두 번째 변경점'];
  const c=checkController({remote:withHighlights(remoteMarkup(),release,highlights)});await c.context.checkForUpdates();
  assert.equal(c.requests,1);assert.deepEqual(c.nodes.get('update-release-highlights').children.map(item=>item.textContent),highlights);assert.equal(c.nodes.get('update-release-summary').hidden,false);assert.equal(c.nodes.get('manual-check-update-btn').textContent,'업데이트');
});
test('a missing, malformed or mismatched summary cannot show notes for a different release',()=>{
  const release={version:'2.8.0',build:'build-5',kernel:{version:'1.1.0',build:'kernel-1'}};
  for(const summary of [{...release,version:'2.7.0'},{...release,build:'build-4'},{...release,kernel:{version:'1.1.0',build:'kernel-2'}}])assert.deepEqual(Array.from(helpers.readReleaseHighlights(withHighlights('',summary,['wrong']),release)),[]);
  for(const markup of ['', '<script id="adk-release-summary">bad JSON</script>'])assert.deepEqual(Array.from(helpers.readReleaseHighlights(markup,release)),[]);
});
test('summary text is bounded, never inserted as HTML, and disappears when no update remains',async()=>{
  const release={version:'2.8.0',build:'Ko-Kr-Daeryun-hs-v.2.8.0-5'},markup=withHighlights(remoteMarkup(),release,['<img src=x onerror="bad()">','x'.repeat(500),'third','fourth','fifth']);
  const c=checkController({remote:markup});await c.context.checkForUpdates();const items=c.nodes.get('update-release-highlights').children;assert.equal(items.length,4);assert.equal(items[0].textContent,'<img src=x onerror="bad()">');assert.equal(items[1].textContent.length,220);
  c.context.fetch=async()=>({ok:true,text:async()=>remoteMarkup(local.version,local.build)});await c.context.checkForUpdates();assert.equal(c.nodes.get('manual-check-update-btn').textContent,'업데이트 확인하기');assert.equal(c.nodes.get('update-release-summary').hidden,true);assert.equal(c.nodes.get('update-release-highlights').children.length,0);
});
test('the generated entry carries the current release notes without an additional API request',async()=>{
  const entry=await readFile(new URL('../index.html',import.meta.url),'utf8'),release=helpers.readReleaseMetadata(entry),highlights=Array.from(helpers.readReleaseHighlights(entry,release));
  const version=release.version.replace(/\./g,'\\.'),block=html.match(new RegExp('<!-- release-v'+version+'-start -->([\\s\\S]*?)<!-- release-v'+version+'-end -->'))?.[1];
  assert.ok(block,'Current release notes exist');
  const expected=Array.from(block.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/g),match=>match[1].replace(/<[^>]*>/g,'').trim()).slice(0,4);
  assert.deepEqual(highlights,expected);assert.equal(highlights.length,4);assert.ok(highlights.every(text=>text.length<=220));assert.doesNotMatch(html,/<button[^>]+id="install-update-btn"/);assert.match(html,/id="manual-check-update-btn"[^>]*data-update-action="check"/);
});

function unifiedButtonController(options){
  const c=checkController(options),button=c.nodes.get('manual-check-update-btn');let clicked,installs=0,refreshes=0;
  Object.assign(button,{addEventListener(_type,handler){clicked=handler;},setAttribute(){},removeAttribute(){}});
  Object.assign(c.context,{manualCheckUpdateBtn:button,performance:{now:()=>1000},setTimeout:handler=>handler(),updateIllustration:null,updateIllustrationMarkup:'',startUpdateInstallation(){installs++;},refreshUpdateNotificationActions(){refreshes++;}});
  const start=html.indexOf("        manualCheckUpdateBtn.addEventListener('click', async () => {"),end=html.indexOf('        autoUpdateToggle.checked',start);
  vm.runInContext(source('currentUpdateRelease')+html.slice(start,end),c.context);
  return {c,button,click:()=>clicked(),get installs(){return installs;},get refreshes(){return refreshes;}};
}
test('the same button changes from checking to installation and refreshes notification actions after loading ends',async()=>{
  const h=unifiedButtonController();await h.click();assert.equal(h.button.textContent,'업데이트');assert.equal(h.button.disabled,false);assert.equal(h.button.dataset.checking,undefined);assert.ok(h.refreshes>=2);const requests=h.c.requests;await h.click();assert.equal(h.installs,1);assert.equal(h.c.requests,requests);
});
test('a failed manual check restores an enabled check button without leaving a loading label',async()=>{
  const h=unifiedButtonController({offline:true});await h.click();assert.equal(h.button.textContent,'업데이트 확인하기');assert.equal(h.button.disabled,false);assert.equal(h.button.dataset.updateAction,'check');assert.equal(h.button.dataset.checking,undefined);assert.equal(h.installs,0);
});

test('a kernel-only release uses the existing installer and automatic update route',async()=>{
  const current={version:'1.0.0',build:'ADK-Kernel-v.1.0.0-1'},next={version:'1.0.1',build:'ADK-Kernel-v.1.0.1-1'};
  const c=checkController({remote:remoteMarkup(local.version,local.build)+`<p id="kernel-version-text" data-version="${next.version}"></p><p id="kernel-build-number" data-build="${next.build}"></p>`});
  c.context.window={parent:{ADKFullscreenHost:{snapshot:()=>({kernel:current})}}};await c.context.checkForUpdates();
  assert.equal(c.scheduled.length,1);assert.equal(c.nodes.get('manual-check-update-btn').dataset.updateAction,'install');assert.ok(c.nodes.get('update-status-text').textContent.includes('커널'));assert.equal(c.notifications[0].updateRelease.kernel.version,next.version);
});

test('notification actions exclude stale kernel releases even when application metadata matches',()=>{
  const c=checkController(),kernel={version:'1.0.1',build:'kernel-2'};c.nodes.get('manual-check-update-btn').dataset.updateAction='install';c.context.detectedUpdateRelease={...local,kernel};vm.runInContext(source('updateNotificationReleaseAvailable'),c.context);
  assert.equal(c.context.updateNotificationReleaseAvailable({...local,kernel,simulation:false}),true);
  assert.equal(c.context.updateNotificationReleaseAvailable({...local,kernel:{...kernel,build:'kernel-1'},simulation:false}),false);
});

test('automatic detection displays the existing banner and honors disabled automatic installation',async()=>{
  const c=checkController({auto:false});await c.context.checkForUpdates();assert.equal(c.context.updateNotification.classList.contains('hidden'),false);assert.equal(c.scheduled.length,0);assert.equal(c.alerts.length,0);
});

test('snoozing still suppresses automatic checks while manual checks bypass it',async()=>{
  const c=checkController({snooze:'-1'});await c.context.checkForUpdates();assert.equal(c.requests,0);await c.context.checkForUpdates(true);assert.equal(c.requests,1);
});

test('matching and older releases clear stale installation and countdown state',async()=>{
  for(const build of [local.build,'Ko-Kr-Daeryun-hs-v.2.8.0-3']){
    const c=checkController({remote:remoteMarkup(local.version,build)});c.nodes.get('manual-check-update-btn').dataset.updateAction='install';await c.context.checkForUpdates(true);
    assert.equal(c.nodes.get('manual-check-update-btn').dataset.updateAction,'check');assert.equal(c.cancelled,1);assert.ok(c.alerts[0].includes('최신 버전'));assert.ok(c.alerts[0].includes(local.build));
  }
});

test('network failure reports a five-second notice without offering a fabricated build',async()=>{
  const c=checkController({offline:true});await c.context.checkForUpdates(true);assert.equal(c.scheduled.length,0);assert.equal(c.alerts.length,0);assert.equal(c.notifications[0].message,'서버에 연결할 수 없습니다.');assert.equal(c.notifications[0].previewDurationMs,5000);
});

test('auto-update identity includes the build and coalesces repeated checks',()=>{
  let nextId=0;const timers=new Map();
  const context={scheduledUpdateVersion:'',autoUpdateDueAt:0,autoUpdateCountdownId:null,autoUpdateReloadId:null,autoUpdateGeneration:0,autoUpdateSimulation:false,autoUpdateDuration:autoUpdateDelay,document:{getElementById:()=>null},AUTO_UPDATE_DELAY:autoUpdateDelay,isAutoUpdateEnabled:()=>true,
    cancelScheduledAutoUpdate(){timers.clear();},updateAutoUpdateCountdown(){},setInterval(fn,delay){const id=++nextId;timers.set(id,{fn,delay});return id;},setTimeout(fn,delay){const id=++nextId;timers.set(id,{fn,delay});return id;}};
  vm.createContext(context);vm.runInContext(source('isHostedUpdateBlocked')+source('stopHostedAutoUpdate')+source('releaseLabel')+source('scheduleAutoUpdate'),context);
  context.scheduleAutoUpdate('2.8.0','build-5');const first=nextId;context.scheduleAutoUpdate('2.8.0','build-5');assert.equal(nextId,first);assert.equal(timers.size,2);
  context.scheduleAutoUpdate('2.8.0','build-6');assert.equal(timers.size,2);assert.equal(context.scheduledUpdateVersion,'2.8.0|build-6');assert.ok(nextId>first);
});

test('virtual build comparison uses the actual detection flow without a network request',async()=>{
  const c=checkController({auto:false,snooze:'-1'});c.context.developerUpdateSimulationActive=true;
  await c.context.checkForUpdates(false,{remote:{version:local.version,build:'Ko-Kr-Daeryun-hs-v.2.8.0-5'},force:true,delayMs:10000});
  assert.equal(c.requests,0);assert.equal(c.scheduled.length,1);assert.equal(c.scheduled[0][2].simulation,true);assert.equal(c.scheduled[0][2].delayMs,10000);
  assert.equal(c.nodes.get('manual-check-update-btn').dataset.updateAction,'install');
  assert.ok(c.notifications[0].message.includes('10초'));assert.equal(c.notifications[0].updateRelease.simulation,true);
  await c.context.checkForUpdates();assert.equal(c.requests,0,'Live polls stay idle during a simulation');
});
test('matching and older virtual releases do not schedule forced installation',async()=>{
  for(const build of [local.build,'Ko-Kr-Daeryun-hs-v.2.8.0-3']){
    const c=checkController();c.context.developerUpdateSimulationActive=true;
    await c.context.checkForUpdates(false,{remote:{version:local.version,build},force:true,delayMs:10000});assert.equal(c.scheduled.length,0);assert.equal(c.requests,0);
  }
});
test('a live response started before simulation cannot overwrite the simulated release',async()=>{
  const c=checkController();let resolve;c.context.fetch=()=>new Promise(r=>{resolve=r;});const request=c.context.checkForUpdates();
  c.context.updateCheckGeneration++;c.context.developerUpdateSimulationActive=true;resolve({ok:true,text:async()=>remoteMarkup()});await request;
  assert.equal(c.scheduled.length,0);assert.equal(c.nodes.get('manual-check-update-btn').dataset.updateAction,'check');
});
test('update notification controls match the detected release and simulation state',()=>{
  const c=checkController(),button=c.nodes.get('manual-check-update-btn');button.dataset.updateAction='install';
  Object.assign(c.context,{detectedUpdateRelease:{version:'2.8.1',build:'build-3'},developerUpdateTarget:{version:'99.0.0',build:'test'},developerUpdatePhase:'countdown'});
  vm.runInContext(source('updateNotificationReleaseAvailable'),c.context);
  const current={version:'2.8.1',build:'build-3',simulation:false},simulated={version:'99.0.0',build:'test',simulation:true};
  assert.equal(c.context.updateNotificationReleaseAvailable(current),true);
  assert.equal(c.context.updateNotificationReleaseAvailable({...current,build:'build-2'}),false);
  assert.equal(c.context.updateNotificationReleaseAvailable(null),false);
  button.disabled=true;assert.equal(c.context.updateNotificationReleaseAvailable(current),false);button.disabled=false;
  c.context.developerUpdateSimulationActive=true;
  assert.equal(c.context.updateNotificationReleaseAvailable(current),false);assert.equal(c.context.updateNotificationReleaseAvailable(simulated),true);
  c.context.developerUpdatePhase='preparing';assert.equal(c.context.updateNotificationReleaseAvailable(simulated),false);
});

const autoUpdateDelay=vm.runInNewContext(html.match(/const AUTO_UPDATE_DELAY = ([^;]+);/)[1]);

function scheduler({auto=false}={}){
  let now=1000,next=0,reloads=0;const timers=new Map(),nodes=new Map(),installations=[];
  function node(){const classes=new Set();return {textContent:'',disabled:false,style:{},classList:{add:(...x)=>x.forEach(y=>classes.add(y)),remove:(...x)=>x.forEach(y=>classes.delete(y)),contains:x=>classes.has(x)},querySelector(){return node();}};}
  const c={scheduledUpdateVersion:'',autoUpdateDueAt:0,autoUpdateCountdownId:null,autoUpdateReloadId:null,autoUpdateFinalizeId:null,autoUpdateDuration:autoUpdateDelay,autoUpdateSimulation:false,autoUpdateGeneration:0,AUTO_UPDATE_DELAY:autoUpdateDelay,
    developerUpdateSimulationActive:true,developerOptionsEnabled:true,developerUpdatePhase:'',startUpdateInstallation(options={}){installations.push(options);},isAutoUpdateEnabled:()=>auto,Date:class extends Date{static now(){return now;}},document:{getElementById(id){if(!nodes.has(id))nodes.set(id,node());return nodes.get(id);}},updateNotification:node(),updateNotificationHeader:node(),window:{location:{reload(){reloads++;}}},
    setTimeout(fn,ms){const id=++next;timers.set(id,{fn,at:now+ms});return id;},clearTimeout:id=>timers.delete(id),setInterval(fn,ms){const id=++next;timers.set(id,{fn,at:now+ms,interval:ms});return id;},clearInterval:id=>timers.delete(id)};
  vm.createContext(c);vm.runInContext(['isHostedUpdateBlocked','stopHostedAutoUpdate','releaseLabel','updateAutoUpdateCountdown','clearAutoUpdateCountdown','cancelScheduledAutoUpdate','scheduleAutoUpdate','beginScheduledUpdate'].map(source).join('\n'),c);
  function tick(ms){const end=now+ms;while(true){const next=[...timers].filter(([,v])=>v.at<=end).sort((a,b)=>a[1].at-b[1].at)[0];if(!next)break;const [id,t]=next;now=t.at;if(t.interval)timers.set(id,{...t,at:now+t.interval});else timers.delete(id);t.fn();}now=end;}
  return {c,nodes,timers,tick,installations,get reloads(){return reloads;}};
}
test('forced simulation enters the isolated cached installer after its countdown',()=>{
  const s=scheduler();s.c.scheduleAutoUpdate('99.0.0','test',{simulation:true,delayMs:10000});assert.equal(s.nodes.get('update-notification-remaining').textContent,'00:10');
  s.tick(5000);assert.equal(s.nodes.get('update-notification-fill').style.width,'50%');s.tick(5000);assert.equal(s.c.developerUpdatePhase,'preparing');
  assert.equal(s.installations.length,1);assert.equal(s.installations[0].simulation,'cache');assert.equal(s.reloads,0);assert.equal(s.timers.size,0);
});
test('skipping a simulated countdown enters the selected empty-cache flow only once',()=>{
  const s=scheduler();s.nodes.set('dev-update-cache-state',{value:'empty'});s.c.scheduleAutoUpdate('99.0.0','test',{simulation:true,delayMs:10000});s.tick(2000);s.c.beginScheduledUpdate('99.0.0','test',s.c.autoUpdateGeneration);
  assert.equal(s.installations[0].simulation,'empty');assert.equal(s.timers.size,0);s.tick(20000);assert.equal(s.installations.length,1);assert.equal(s.reloads,0);
});
test('cancelling a countdown never starts the installer',()=>{
  const s=scheduler();s.c.scheduleAutoUpdate('99.0.0','test',{simulation:true,delayMs:1000});s.tick(500);s.c.cancelScheduledAutoUpdate();
  s.tick(5000);assert.equal(s.timers.size,0);assert.equal(s.installations.length,0);assert.equal(s.reloads,0);assert.equal(s.c.autoUpdateDueAt,0);
});
test('normal automatic update waits exactly ten minutes, shows matching progress and uses the unified installer',()=>{
  const s=scheduler({auto:true});assert.equal(autoUpdateDelay,600000);s.c.scheduleAutoUpdate('99.0.0','real');assert.equal(s.nodes.get('update-notification-remaining').textContent,'10:00');s.tick(300000);assert.equal(s.nodes.get('update-notification-remaining').textContent,'05:00');assert.equal(s.nodes.get('update-notification-fill').style.width,'50%');s.tick(299999);assert.equal(s.installations.length,0);s.tick(1);assert.equal(s.timers.size,0);assert.equal(s.installations.length,1);assert.equal(s.installations[0].simulation,undefined);
});
test('a restored real deadline retains its remaining duration',()=>{
  const s=scheduler({auto:true});s.c.scheduleAutoUpdate('99.0.0','real',{dueAt:6000});s.tick(4999);assert.equal(s.installations.length,0);s.tick(1);assert.equal(s.installations.length,1);
});

test('overlapping automatic checks coalesce and a manual check replaces an older response',async()=>{
  const h=checkController(),signals=[],pending=[];h.context.fetch=(_url,options)=>{signals.push(options.signal);assert.equal(options.cache,'no-store');return new Promise(resolve=>pending.push(resolve));};
  const older=h.context.checkForUpdates();await h.context.checkForUpdates();assert.equal(signals.length,1);
  const fresh=h.context.checkForUpdates(true);assert.equal(signals.length,2);assert.equal(signals[0].aborted,true);
  pending[1]({ok:true,text:async()=>remoteMarkup('2.8.0','Ko-Kr-Daeryun-hs-v.2.8.0-6')});await fresh;
  pending[0]({ok:true,text:async()=>remoteMarkup('2.8.0','Ko-Kr-Daeryun-hs-v.2.8.0-5')});await older;
  assert.equal(h.scheduled.length,1);assert.equal(h.scheduled[0][1],'Ko-Kr-Daeryun-hs-v.2.8.0-6');assert.equal(h.context.updateCheckRequest,null);
});

test('automatic checks use a fifteen-second timeout and a failed poll keeps an existing reservation',async()=>{
  const h=checkController(),timeouts=[];
  h.context.AbortSignal={any:signals=>AbortSignal.any(signals),timeout:ms=>{timeouts.push(ms);return new AbortController().signal;}};
  await h.context.checkForUpdates();h.context.fetch=async()=>{throw Error('offline');};await h.context.checkForUpdates();
  assert.deepEqual(timeouts,[15000,15000]);assert.equal(h.scheduled.length,1);assert.equal(h.cancelled,0);assert.equal(h.context.updateCheckRequest,null);
});

test('enabling automatic updates keeps one five-minute poll and disabling cancels timers and pending automatic checks',()=>{
  const h=scheduler({auto:true}),preferences=new Map();let polls=0;
  Object.assign(h.c,{localStorage:{getItem:key=>preferences.get(key),setItem:(key,value)=>preferences.set(key,value)},autoUpdateIntervalId:null,updateCheckRequest:null,updateCheckGeneration:0,AUTO_UPDATE_INTERVAL:300000,checkForUpdates:()=>polls++});
  h.c.isAutoUpdateEnabled=()=>preferences.get('dashboardAutoUpdateEnabled')!=='false';vm.runInContext(source('configureAutoUpdate'),h.c);
  h.c.configureAutoUpdate(true);h.c.configureAutoUpdate(true);assert.equal(h.timers.size,1);h.tick(299999);assert.equal(polls,0);h.tick(1);assert.equal(polls,1);
  h.c.scheduleAutoUpdate('99.0.0','real');const stale=h.c.autoUpdateGeneration,controller=new AbortController();h.c.updateCheckRequest={controller,manual:false};h.c.configureAutoUpdate(false);
  assert.equal(controller.signal.aborted,true);assert.equal(h.timers.size,0);assert.equal(h.c.autoUpdateIntervalId,null);h.c.beginScheduledUpdate('99.0.0','real',stale);assert.equal(h.installations.length,0);
});

test('every manual current-version result requests a fresh update preview, automatic checks stay silent',async()=>{
  const c=checkController({remote:remoteMarkup(local.version,local.build)}),results=[];
  c.context.ADKDialog.notify=(message,options)=>results.push({message,...options});
  await c.context.checkForUpdates(true);
  await c.context.checkForUpdates();
  await c.context.checkForUpdates(true);
  assert.equal(results.length,2);
  for(const result of results){
    assert.match(result.message,/현재 최신 버전/);
    assert.equal(result.source,'update');
    assert.equal(result.repeatPreview,true);
  }
});
