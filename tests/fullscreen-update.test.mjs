import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
const html=await readFile(new URL('../adk-app.html',import.meta.url),'utf8');
function source(name){const pattern=new RegExp('^        (?:async )?function '+name+'\\(','m'),start=html.search(pattern);assert.ok(start>=0,name);const tail=html.slice(start+10),next=tail.search(/^        (?:async )?function /m);assert.ok(next>=0,name);return html.slice(start,start+10+next);}
for(const hosted of [true,false])test((hosted?'fullscreen':'regular')+' installation selects the correct browsing context',()=>{
  const routed=[],navigated=[],location=new URL('https://example.test/app/index.html');location.replace=url=>navigated.push(url);
  const c={URL,REPO_URL:'https://example.test/app',window:{location,ADKRuntime:{hostUpdate:url=>{routed.push(url);return hosted;}}},document:{documentElement:{dataset:{}}},addCustomNotification(){},alert(){throw Error('Unexpected alert');}};
  vm.createContext(c);vm.runInContext(['isHostedUpdateBlocked','stopHostedAutoUpdate','startUpdateInstallation'].map(source).join('\n'),c);assert.equal(c.startUpdateInstallation(),true);
  assert.equal(routed.length,1);assert.equal(navigated.length,hosted?0:1);assert.equal(new URL(routed[0]).pathname,'/app/adk-update.html');
  assert.equal(c.startUpdateInstallation(),false);assert.equal(routed.length,1);
});
test('fullscreen controls in the reloaded application target the retained owner',async()=>{
  let exits=0,entries=0;const root={requestFullscreen:async()=>entries++},owner={documentElement:root,fullscreenElement:root,exitFullscreen:async()=>{exits++;owner.fullscreenElement=null;}};
  const c={window:{ADKRuntime:{fullscreenDocument:()=>owner}},document:{fullscreenElement:null},console:{warn(){}}};
  vm.createContext(c);vm.runInContext(['fullscreenOwnerDocument','isDocumentFullscreen','toggleFullscreen'].map(source).join('\n'),c);
  assert.equal(c.isDocumentFullscreen(),true);await c.toggleFullscreen();assert.equal(exits,1);assert.equal(c.isDocumentFullscreen(),false);await c.toggleFullscreen();assert.equal(entries,1);
});
test('the iframe fullscreen button delegates exit to its runtime bridge instead of calling the parent API',async()=>{
  let exits=0;const owner={documentElement:{},fullscreenElement:{},exitFullscreen(){throw Error('Cross-frame API call must not occur');}};
  const c={window:{ADKRuntime:{fullscreenDocument:()=>owner,exitFullscreen:async()=>{exits++;}}},document:{fullscreenElement:null},console:{warn(error){throw error;}}};
  vm.createContext(c);vm.runInContext(['fullscreenOwnerDocument','isDocumentFullscreen','toggleFullscreen'].map(source).join('\n'),c);
  await c.toggleFullscreen();assert.equal(exits,1);
});

function automatic({enabled=true,restored=false,activation=true,pwa=false}={}){
  const entries=[],handlers=new Map(),preferences=new Map([['dashboardFullscreenOnStart',String(enabled)]]),session=new Map([['dashboardFullscreenWasActive',String(restored)]]);
  let active=false,blocked=false;
  const on=(type,listener)=>{if(!handlers.has(type))handlers.set(type,[]);handlers.get(type).push(listener);};
  const c={userManuallyExitedFullscreen:false,fullscreenWatchdogId:null,fullscreenRequestPending:false,fullscreenRestoreListenersInstalled:false,
    navigator:{userActivation:{isActive:activation}},localStorage:{getItem:key=>preferences.get(key)},sessionStorage:{getItem:key=>session.get(key),setItem:(key,value)=>session.set(key,value)},
    document:{hidden:false,addEventListener:on},window:{addEventListener:on,matchMedia:()=>({matches:pwa,addEventListener(){}}),ADKRuntime:{requestFullscreen:async()=>{entries.push('root');if(blocked)throw Error('Denied');active=true;}}},
    fullscreenOwnerDocument:()=>({documentElement:{}}),isDocumentFullscreen:()=>active,updateFullscreenButton(){},clearInterval(){throw Error('No steady fullscreen polling should be scheduled');}};
  vm.createContext(c);vm.runInContext(['isPwaDisplayFullscreen','shouldRestoreFullscreen','requestAutomaticFullscreen','startFullscreenWatchdog'].map(source).join('\n'),c);
  const fire=async(type,event={})=>{for(const listener of handlers.get(type)||[])listener({type,...event});await new Promise(resolve=>setImmediate(resolve));};
  return {c,entries,session,fire,setActive:value=>{active=value;},setBlocked:value=>{blocked=value;}};
}

test('automatic fullscreen honors preferences, saved restore intent, activation and PWA display mode',async()=>{
  for(const [options,expected] of [[{enabled:false},0],[{enabled:false,restored:true},1],[{activation:false},0],[{pwa:true},0],[{},1]]){
    const h=automatic(options);await h.c.requestAutomaticFullscreen();assert.equal(h.entries.length,expected,JSON.stringify(options));
  }
});

test('automatic fullscreen retries on a trusted gesture after denial and excludes the manual button',async()=>{
  const h=automatic({activation:false});h.c.startFullscreenWatchdog();h.c.startFullscreenWatchdog();assert.equal(h.entries.length,0);
  h.c.navigator.userActivation.isActive=true;h.setBlocked(true);await h.fire('click',{isTrusted:true});assert.equal(h.entries.length,1);assert.equal(h.c.fullscreenRequestPending,false);
  await h.fire('click',{isTrusted:false});assert.equal(h.entries.length,1);
  await h.fire('click',{isTrusted:true,target:{closest:()=>({})}});assert.equal(h.entries.length,1);
  h.setBlocked(false);await h.fire('keydown',{isTrusted:true});assert.equal(h.entries.length,2);
});

test('manual or Escape exit suppresses automatic re-entry on later input and visibility events',async()=>{
  const h=automatic({activation:false});h.c.startFullscreenWatchdog();h.c.navigator.userActivation.isActive=true;
  await h.fire('click',{isTrusted:true});await h.fire('fullscreenchange');h.setActive(false);await h.fire('fullscreenchange');
  assert.equal(h.c.userManuallyExitedFullscreen,true);assert.equal(h.session.get('dashboardFullscreenWasActive'),'false');
  for(const type of ['click','keydown','pageshow','visibilitychange'])await h.fire(type,{isTrusted:true});
  assert.equal(h.entries.length,1);assert.equal(h.c.fullscreenWatchdogId,null);
});

test('a manual exit on the kernel loading screen carries into the application automatic fullscreen logic',async()=>{
  const h=automatic({activation:true});h.c.window.parent={ADKBoot:{fullscreen:{manualExit:true}}};h.c.window.ADKRuntime.abcMode=true;
  h.c.startFullscreenWatchdog();await h.c.requestAutomaticFullscreen();assert.equal(h.entries.length,0);assert.equal(h.c.userManuallyExitedFullscreen,true);
});
