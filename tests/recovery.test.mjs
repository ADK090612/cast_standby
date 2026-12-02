import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
const shell=await readFile(new URL('../adk-shell.js',import.meta.url),'utf8');
const recovery=await readFile(new URL('../adk-recovery.js',import.meta.url),'utf8');

function splashHarness(){
 const handlers=new Set(),timers=new Map();let now=0,next=0,boots=0,entries=0,stops=0;
 const c={startupTimer:null,startupKey:null,bootPhase:'',loading:{dataset:{}},reset:{},testExit:{},retry:{},recovery:null,URL,location:{href:'https://example.test/app/index.html'},performance:{now:()=>now},startupFullscreen:{start(){}},document:{addEventListener:(type,fn)=>handlers.add(fn),removeEventListener:(type,fn)=>handlers.delete(fn)},setTimeout(fn,ms){timers.set(++next,{fn,ms});return next;},clearTimeout:id=>timers.delete(id),stopApplication(){stops++;},boot(){boots++;},enterRecovery(){entries++;c.cancelSplash();}};
 vm.createContext(c);
 vm.runInContext(shell.slice(shell.indexOf('    function cancelSplash('),shell.indexOf('    function stopApplication('))+shell.slice(shell.indexOf('    function splash('),shell.indexOf('    async function recoveryFactory(')),c);
 return {c,timers,handlers,get boots(){return boots;},get entries(){return entries;},get stops(){return stops;},key({time=now,key='F8',trusted=true}={}){now=time;for(const fn of [...handlers])fn({key,isTrusted:trusted,preventDefault(){}});},finish(){for(const {fn,ms} of [...timers.values()]){assert.equal(ms,3000);fn();}}};
}
test('startup shows only the splash for 3 seconds before boot and releases its key listener',()=>{
 const h=splashHarness();h.c.splash();assert.equal(h.c.bootPhase,'splash');assert.equal(h.boots,0);assert.equal(h.stops,1);assert.equal(h.timers.size,1);h.key();assert.equal(h.entries,0);h.finish();assert.equal(h.boots,1);assert.equal(h.timers.size,0);assert.equal(h.handlers.size,0);h.key();assert.equal(h.entries,0);
});
test('F8 needs three trusted presses within a second and cancels normal startup',()=>{
 const h=splashHarness();h.c.splash();h.key({trusted:false});h.key({key:'F7'});h.key({time:0});h.key({time:1100});h.key({time:1300});assert.equal(h.entries,0);h.key({time:1500});assert.equal(h.entries,1);assert.equal(h.boots,0);assert.equal(h.timers.size,0);assert.equal(h.handlers.size,0);
});
test('restarting the splash does not accumulate timers or F8 handlers',()=>{
 const h=splashHarness();h.c.splash();h.c.splash();assert.equal(h.timers.size,1);assert.equal(h.handlers.size,1);h.c.cancelSplash();assert.equal(h.timers.size,0);assert.equal(h.handlers.size,0);
});

function storageHarness(){
 const base=new URL('https://example.test/app/'),prefix='adk-standby-offline-v2:/app/',statusURL=new URL('__adk_offline_status__',base).href;
 const stores=new Map(),preferences=new Map([['custom-setting','keep']]),events=[];
 const key=value=>value.href||String(value);
 const cache=name=>{if(!stores.has(name))stores.set(name,new Map());const values=stores.get(name);return {match:async url=>values.get(key(url))?.clone(),put:async(url,value)=>values.set(key(url),value),delete:async url=>values.delete(key(url))};};
 const nodes=new Map(),node=()=>({hidden:true,textContent:'',dataset:{},setAttribute(){},removeAttribute(){},addEventListener(){},removeEventListener(){},focus(){},replaceChildren(){},append(){}});
 const c={window:{},document:{getElementById(id){if(!nodes.has(id))nodes.set(id,node());return nodes.get(id);}},URL,Response,crypto:{randomUUID:()=> 'reset-token'},navigator:{locks:{async request(name,action){events.push(name);return action();}}},localStorage:{setItem:(key,value)=>preferences.set(key,value),getItem:key=>preferences.get(key),removeItem:key=>preferences.delete(key)},caches:{open:async name=>cache(name),keys:async()=>[...stores.keys()],match:async(url,{cacheName})=>stores.has(cacheName)?cache(cacheName).match(url):undefined,delete:async name=>stores.delete(name)}};
 c.window.caches=c.caches;vm.createContext(c);vm.runInContext(recovery,c);const manager=c.window.ADKRecoveryFactory({base,normal:async()=>{},redownload:async()=>{},reset:async()=>{}});
 const add=async(name,metadata)=>{const item=cache(name);if(metadata)await item.put(new URL('adk-assets/resource-list.js',base),new Response('window.ADKOfflineResources='+JSON.stringify(metadata)+';'));};
 const active=async name=>cache(prefix).put(statusURL,new Response(JSON.stringify({cacheName:name})));
 return {manager,stores,preferences,events,add,active,statusURL,prefix,cache};
}
test('package inventory is limited to this application and tolerates incomplete cache metadata',async()=>{
 const h=storageHarness();await h.add(h.prefix+':active',{appBuild:'build-1',appVersion:'2.9.1'});await h.active(h.prefix+':active');await h.add(h.prefix+':partial');await h.add('adk-standby-offline-v2:/other/:cache');await h.add(h.prefix+'foreign');
 const items=await h.manager.packages();assert.equal(items.length,2);assert.equal(items[0].label,'build-1');assert.equal(items[0].active,true);assert.equal(items[1].active,false);assert.equal(h.manager.snapshot().timers,0);
});
test('deleting an inactive package preserves the active pointer and deleting the active package invalidates it',async()=>{
 const h=storageHarness();await h.add(h.prefix+':active');await h.add(h.prefix+':old');await h.active(h.prefix+':active');await h.manager.deletePackage(h.prefix+':old');assert.ok(await h.cache(h.prefix).match(h.statusURL));assert.equal(h.preferences.get('dashboardOfflineCacheDeleted:/app/'),undefined);
 await h.manager.deletePackage(h.prefix+':active');assert.equal(await h.cache(h.prefix).match(h.statusURL),undefined);assert.equal(h.preferences.get('dashboardOfflineCacheDeleted:/app/'),'true');assert.equal(h.preferences.get('custom-setting'),'keep');assert.equal(h.preferences.get('dashboardOfflineReset:/app/'),'reset-token');assert.equal(h.events.length,2);
 for(const name of [h.prefix,'adk-standby-offline-v2:/other/:cache',h.prefix+'foreign'])await assert.rejects(h.manager.deletePackage(name),/경로/);
});
test('cache deletion preserves unrelated applications and user settings while clearing owned control and legacy caches',async()=>{
 const h=storageHarness(),names=[h.prefix,h.prefix+':active','adk-standby-offline-v1:/app/','adk-standby-offline-v1:/app/:old','adk-standby-offline-v1:/app/foreign','adk-standby-offline-v2:/other/:cache'];for(const name of names)await h.add(name);await h.manager.clearCaches();assert.deepEqual([...h.stores.keys()],names.slice(4));assert.equal(h.preferences.get('custom-setting'),'keep');assert.equal(h.preferences.get('dashboardOfflineCacheDeleted:/app/'),'true');assert.deepEqual(h.events,['adk-offline:/app/']);
});

function keyboardHarness(){
 const document={activeElement:null},page={hidden:true};let backs=0,clicks=0;
 const items=Array.from({length:4},(_,i)=>({disabled:false,closest:()=>null,focus(){document.activeElement=this;},click(){clicks++;},getBoundingClientRect:()=>({left:0,top:i*70,width:1000,height:50})}));
 const c={document,page,busy:false,root:{querySelectorAll:()=>items},home(){backs++;page.hidden=true;items[0].focus();}};vm.createContext(c);vm.runInContext(recovery.slice(recovery.indexOf('        function available('),recovery.indexOf('        function mount(')),c);
 return {c,document,page,items,get backs(){return backs;},get clicks(){return clicks;},key(key,extra={}){const e={key,prevented:false,preventDefault(){this.prevented=true;},...extra};c.keyed(e);return e;}};
}
test('arrow keys move focus spatially and never execute or navigate back',()=>{
 const h=keyboardHarness();h.items[0].focus();h.key('ArrowDown');assert.equal(h.document.activeElement,h.items[1]);h.key('ArrowUp');assert.equal(h.document.activeElement,h.items[0]);h.key('ArrowUp');assert.equal(h.document.activeElement,h.items[0]);
 h.page.hidden=false;h.key('ArrowRight');h.key('ArrowLeft');assert.equal(h.document.activeElement,h.items[0]);assert.equal(h.backs,0);assert.equal(h.clicks,0);assert.equal(h.key('Enter').prevented,true);assert.equal(h.clicks,1);
});
test('Backspace returns from a subpage and prevents browser history navigation at the recovery home',()=>{
 const h=keyboardHarness();h.page.hidden=false;assert.equal(h.key('Backspace').prevented,true);assert.equal(h.backs,1);assert.equal(h.page.hidden,true);assert.equal(h.document.activeElement,h.items[0]);assert.equal(h.key('Backspace').prevented,true);assert.equal(h.backs,1);assert.equal(h.key('Escape').prevented,false);
});
test('busy recovery tasks and modified or composing keys cannot move focus or run actions',()=>{
 const h=keyboardHarness();h.items[0].focus();h.c.busy=true;h.page.hidden=false;h.key('Backspace');h.key('ArrowDown');assert.equal(h.backs,0);assert.equal(h.document.activeElement,h.items[0]);h.c.busy=false;h.key('ArrowDown',{ctrlKey:true});h.key('ArrowDown',{isComposing:true});assert.equal(h.document.activeElement,h.items[0]);assert.equal(h.clicks,0);
});
