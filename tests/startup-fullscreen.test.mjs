import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
const code=await readFile(new URL('../adk-shell.js',import.meta.url),'utf8');
const source=code.slice(code.indexOf('    function createStartupFullscreen('),code.indexOf('    const progress='));
function startup({enabled=true,restored=false,activation=false,pwa=false,deny=false}={}){
 const registry=new Map(),preferences=new Map([['dashboardFullscreenOnStart',String(enabled)]]),session=new Map([['dashboardFullscreenWasActive',String(restored)]]);let calls=0;
 const target=()=>({addEventListener(type,handler){if(!registry.has(this))registry.set(this,new Map());const events=registry.get(this);if(!events.has(type))events.set(type,new Set());events.get(type).add(handler);},removeEventListener(type,handler){registry.get(this)?.get(type)?.delete(handler);}});
 const document=Object.assign(target(),{hidden:false,fullscreenElement:null}),window=Object.assign(target(),{matchMedia:()=>({matches:pwa})});
 const c={document,window,navigator:{userActivation:{isActive:activation}},localStorage:{getItem:key=>preferences.get(key)},sessionStorage:{getItem:key=>session.get(key),setItem:(key,value)=>session.set(key,value)}};
 const fire=(owner,type,event={})=>{for(const handler of [...(registry.get(owner)?.get(type)||[])])handler({type,...event});};
 let enter=async()=>{if(deny)throw Error('Denied');document.fullscreenElement=document.documentElement;fire(document,'fullscreenchange');};
 document.documentElement={requestFullscreen(){calls++;return enter();}};vm.createContext(c);vm.runInContext(source,c);const controller=c.createStartupFullscreen();
 const tick=()=>new Promise(resolve=>setImmediate(resolve));
 return {controller,c,document,window,session,preferences,fire,tick,get calls(){return calls;},setEnter:handler=>{enter=handler;},allow:()=>{deny=false;},activate:()=>{c.navigator.userActivation.isActive=true;},exit(){document.fullscreenElement=null;fire(document,'fullscreenchange');}};
}

test('startup fullscreen requests the root before an app exists when user activation is already available',async()=>{
 const h=startup({activation:true});h.controller.start();await h.tick();assert.equal(h.calls,1);assert.equal(h.document.fullscreenElement,h.document.documentElement);assert.equal(h.session.get('dashboardFullscreenWasActive'),'true');
});

test('startup fullscreen waits for trusted input, honors disabled settings and restores saved intent',async()=>{
 const h=startup();h.controller.start();assert.equal(h.calls,0);h.activate();h.fire(h.document,'click',{isTrusted:false});assert.equal(h.calls,0);h.fire(h.document,'click',{isTrusted:true});await h.tick();assert.equal(h.calls,1);
 for(const options of [{enabled:false},{pwa:true}]){const s=startup({...options,activation:true});s.controller.start();await s.tick();assert.equal(s.calls,0);assert.equal(s.controller.snapshot().restoring,false);}
 const saved=startup({enabled:false,restored:true,activation:true});saved.controller.start();await saved.tick();assert.equal(saved.calls,1);
});

test('startup fullscreen coalesces pending requests and retries a denial only on later trusted input',async()=>{
 const h=startup({activation:true,deny:true});h.controller.start();await h.tick();assert.equal(h.calls,1);assert.equal(h.controller.snapshot().pending,false);
 let resolve;h.allow();h.setEnter(()=>new Promise(done=>{resolve=done;}));h.fire(h.document,'keydown',{isTrusted:true,key:'Enter'});h.fire(h.document,'click',{isTrusted:true});assert.equal(h.calls,2);assert.equal(h.controller.snapshot().pending,true);resolve();await h.tick();assert.equal(h.controller.snapshot().pending,false);
});

test('manual exit during preparation suppresses reentry and remains available to the application handoff',async()=>{
 const h=startup({activation:true});h.controller.start();await h.tick();h.exit();h.fire(h.document,'click',{isTrusted:true});h.fire(h.window,'pageshow');await h.tick();assert.equal(h.calls,1);assert.equal(h.controller.snapshot().manualExit,true);assert.equal(h.session.get('dashboardFullscreenWasActive'),'false');
 h.controller.complete();assert.equal(h.controller.snapshot().restoring,false);assert.equal(h.controller.listeners,3);await h.document.documentElement.requestFullscreen();assert.equal(h.controller.snapshot().manualExit,false);
});

test('manual controls, Escape and F11 do not trigger startup requests and cleanup leaves no listeners',async()=>{
 const h=startup();h.controller.start();h.controller.start();assert.equal(h.controller.listeners,7);h.activate();
 for(const event of [{type:'click',target:{closest:()=>({})}},{type:'keydown',key:'Escape'},{type:'keydown',key:'F11'}])h.fire(h.document,event.type,{...event,isTrusted:true});
 assert.equal(h.calls,0);h.controller.complete();assert.equal(h.controller.listeners,3);h.fire(h.document,'click',{isTrusted:true});assert.equal(h.calls,0);h.controller.stop();assert.equal(h.controller.listeners,0);
});

test('unloading in fullscreen preserves restore intent rather than marking a manual exit',async()=>{
 const h=startup({activation:true});h.controller.start();await h.tick();h.fire(h.window,'beforeunload');h.exit();assert.equal(h.controller.snapshot().manualExit,false);assert.equal(h.session.get('dashboardFullscreenWasActive'),'true');
});

test('a quick exit is recognized even when the browser delays the fullscreen entry event',async()=>{
 const h=startup({activation:true});h.setEnter(async()=>{h.document.fullscreenElement=h.document.documentElement;});h.controller.start();await h.tick();h.exit();assert.equal(h.controller.snapshot().manualExit,true);
});
