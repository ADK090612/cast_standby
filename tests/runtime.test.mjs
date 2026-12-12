import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
const source=await readFile(new URL('../adk-runtime.js',import.meta.url),'utf8');
function runtime({fetch,href='https://example.test/app/index.html',parentIsTop=true}={}){
  class Target extends EventTarget{}
  const jobs=new Map(),frames=new Map(),idle=new Map(),microtasks=[],workers=[],observers=[],contexts=[];let next=0;
  class Worker extends Target{constructor(){super();this.terminated=false;workers.push(this);}terminate(){this.terminated=true;}}
  class Observer{constructor(callback){this.callback=callback;this.disconnected=false;observers.push(this);}observe(){this.disconnected=false;}disconnect(){this.disconnected=true;}}
  class AudioContext{constructor(){this.closed=false;contexts.push(this);}async close(){this.closed=true;}}
  class LocalURL extends URL{static createObjectURL(){return 'blob:fixture-'+(++next);}static revokeObjectURL(){}}
  const doc=new Target();doc.documentElement={style:{},classList:{add(){},remove(){}}};doc.body={style:{}};doc.querySelectorAll=()=>[];doc.getAnimations=()=>[];
  const navigation=[],history=[],storage=new Map(),children=[];
  doc.head={querySelectorAll:()=>[],append(){}};doc.body.replaceChildren=(...items)=>{children.splice(0,children.length,...items);};
  doc.createElement=()=>{
    const frame=new Target(),contentDocument=new Target();
    contentDocument.readyState='complete';
    Object.assign(frame,{style:{},remove(){},setAttribute(){},contentDocument,contentWindow:{Event,location:new URL('https://example.test/app/adk-update.html')}});
    return frame;
  };
  const location=new URL(href);location.replace=url=>navigation.push(url);
  const window=new Target();Object.assign(window,{window,parent:parentIsTop?window:{},document:doc,location,history:{state:null,replaceState:(_state,_title,url)=>history.push(url)},sessionStorage:{setItem:(key,value)=>storage.set(key,value)},EventTarget:Target,Event,URL:LocalURL,DOMException,AbortController,AbortSignal,Promise,
    Worker,MutationObserver:Observer,AudioContext,stop(){},
    setTimeout(callback,delay,...args){const id=++next;jobs.set(id,()=>callback(...args));return id;},clearTimeout:id=>jobs.delete(id),
    setInterval(callback,delay,...args){const id=++next;jobs.set(id,()=>callback(...args));return id;},clearInterval:id=>jobs.delete(id),
    requestAnimationFrame(callback){const id=++next;frames.set(id,callback);return id;},cancelAnimationFrame:id=>frames.delete(id),
    requestIdleCallback(callback){const id=++next;idle.set(id,callback);return id;},cancelIdleCallback:id=>idle.delete(id),queueMicrotask:callback=>microtasks.push(callback),
    fetch:fetch||((_url,{signal})=>new Promise((_resolve,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true})))});
  vm.createContext(window);vm.runInContext(source,window);return {window,api:window.ADKRuntime,jobs,frames,idle,microtasks,workers,observers,contexts,navigation,history,storage,children};
}
test('detached observers and unread error responses leave the active counts',async()=>{
 const {window,api}=runtime({fetch:async()=>new Response('unavailable',{status:503})});
 const observer=new window.MutationObserver(()=>{});
 observer.observe(window.document);observer.disconnect();assert.equal(api.activity.observers,0);
 observer.observe(window.document);assert.equal(api.activity.observers,1);
 for(let attempt=0;attempt<10;attempt++)assert.equal((await window.fetch('/fixture')).status,503);
 assert.equal(api.activity.requests,0);
 api.shutdown();assert.ok(observer.disconnected);assert.equal(api.activity.observers,0);
});
test('completed short-lived workers are released from runtime tracking',()=>{
 const h=runtime();
 for(let i=0;i<144;i++){const worker=new h.window.Worker();assert.equal(h.api.activity.workers,1);worker.terminate();assert.equal(worker.terminated,true);assert.equal(h.api.activity.workers,0);}
 h.api.shutdown();assert.equal(h.api.activity.workers,0);
});
test('shutdown cancels timers, frames, idle callbacks, workers, observers and requests',async()=>{
  const h=runtime();let callbacks=0,cacheStopped=false,weatherStopped=false;
  h.window.ADKOfflineCache={stop(){cacheStopped=true;}};h.window.addEventListener('standby-runtime-stop',()=>{weatherStopped=true;});
  h.window.setTimeout(()=>callbacks++,100);h.window.setInterval(()=>callbacks++,100);h.window.requestAnimationFrame(()=>callbacks++);h.window.requestIdleCallback(()=>callbacks++);h.window.queueMicrotask(()=>callbacks++);
  const worker=new h.window.Worker(),observer=new h.window.MutationObserver(()=>callbacks++),audio=new h.window.AudioContext();
  const request=h.window.fetch('/api'),rejected=assert.rejects(request,{name:'AbortError'});h.api.shutdown();await rejected;
  assert.equal(cacheStopped,true);assert.equal(weatherStopped,true);assert.equal(worker.terminated,true);assert.equal(observer.disconnected,true);assert.equal(audio.closed,true);
  assert.equal(h.jobs.size+h.frames.size+h.idle.size,0);h.microtasks.forEach(callback=>callback());observer.callback([]);assert.equal(callbacks,0);
  assert.ok(Object.values(h.api.activity).every(value=>value===0));assert.equal(h.window.setTimeout(()=>callbacks++,1),0);h.api.shutdown();
});
test('listener identity, once and explicit removal keep their original behavior',()=>{
  const h=runtime();let calls=0;const listener=()=>calls++;
  h.window.addEventListener('example',listener);h.window.addEventListener('example',listener);h.window.dispatchEvent(new Event('example'));assert.equal(calls,1);
  h.window.removeEventListener('example',listener);h.window.dispatchEvent(new Event('example'));assert.equal(calls,1);
  h.window.addEventListener('once',listener,{once:true});h.window.dispatchEvent(new Event('once'));h.window.dispatchEvent(new Event('once'));assert.equal(calls,2);assert.equal(h.api.activity.listeners,0);
  h.window.addEventListener('later',listener);h.api.shutdown();h.window.dispatchEvent(new Event('later'));assert.equal(calls,2);
});
test('shutdown aborts a response body even after its headers arrived',async()=>{
  let bodyController;
  const h=runtime({fetch:async(_url,{signal})=>{
    const body=new ReadableStream({start(controller){bodyController=controller;}});
    signal.addEventListener('abort',()=>bodyController.error(signal.reason),{once:true});return new Response(body);
  }});
  const response=await h.window.fetch('/api'),reading=response.text(),rejected=assert.rejects(reading,{name:'AbortError'});
  assert.equal(h.api.activity.requests,1);h.api.shutdown();await rejected;assert.equal(h.api.activity.requests,0);
});
test('a child uses only the validated fullscreen host as its owner',()=>{
  const h=runtime(),owner={documentElement:{},fullscreenElement:{}};h.window.parent={document:owner,ADKFullscreenHost:{contains:child=>child.document===h.window.document}};
  assert.equal(h.api.fullscreenDocument(),owner);h.window.parent.ADKFullscreenHost.contains=()=>false;assert.equal(h.api.fullscreenDocument(),h.window.document);
});

function hosted(){
  const h=runtime(),doc=h.window.document;doc.fullscreenElement=doc.documentElement;
  h.window.setInterval(()=>{throw Error('Old application must remain stopped');},1);
  assert.equal(h.api.hostUpdate('https://example.test/app/adk-update.html'),true);
  const frame=h.children[0];
  const load=(url,state='complete')=>{frame.contentWindow.location=new URL(url,'https://example.test/app/');frame.contentDocument.readyState=state;frame.dispatchEvent(new Event('load'));};
  const exit=()=>{doc.fullscreenElement=null;doc.dispatchEvent(new Event('fullscreenchange'));};
  return {...h,doc,frame,load,exit};
}

test('the fullscreen host stays idle and releases the latest app after fullscreen exits',()=>{
  const h=hosted();h.load('index.html?adk_updated=42#display');assert.equal(h.navigation.length,0);
  assert.ok(Object.values(h.api.activity).every(value=>value===0));assert.equal(h.jobs.size+h.frames.size+h.idle.size,0);
  h.exit();assert.equal(h.navigation.length,1);
  const url=new URL(h.navigation[0]);assert.equal(url.pathname,'/app/index.html');assert.equal(url.searchParams.get('adk_updated'),'42');assert.equal(url.searchParams.get('adk_windowed_handoff'),'1');assert.equal(url.hash,'#display');
  h.doc.dispatchEvent(new Event('webkitfullscreenchange'));h.frame.dispatchEvent(new Event('load'));assert.equal(h.navigation.length,1,'Release runs once');
});

test('leaving fullscreen during installation waits until the application finishes loading',()=>{
  const h=hosted();h.exit();h.load('adk-update.html?simulate=cache');assert.equal(h.navigation.length,0);
  h.load('index.html','loading');assert.equal(h.navigation.length,0);
  h.load('index.html?adk_updated=99');assert.equal(h.navigation.length,1);assert.ok(Object.values(h.api.activity).every(value=>value===0));
});

test('reentering fullscreen before the installer finishes keeps the idle host',()=>{
  const h=hosted();h.exit();h.doc.fullscreenElement=h.doc.documentElement;h.doc.dispatchEvent(new Event('fullscreenchange'));
  h.load('index.html');assert.equal(h.navigation.length,0);h.exit();assert.equal(h.navigation.length,1);
});

test('closing the page, foreign frames and non-application pages cannot trigger a handoff',()=>{
  const h=hosted();h.exit();h.load('https://foreign.test/app/index.html');h.load('other.html');assert.equal(h.navigation.length,0);
  h.window.dispatchEvent(new Event('pagehide'));h.load('index.html');assert.equal(h.navigation.length,0);
});

test('a windowed handoff is consumed only at the top level and preserves other URL state',()=>{
  const h=runtime({href:'https://example.test/app/index.html?adk_windowed_handoff=1&adk_updated=42#display'});
  assert.equal(h.api.windowedHandoff,true);assert.deepEqual(h.history,['https://example.test/app/index.html?adk_updated=42#display']);assert.equal(h.storage.get('dashboardFullscreenWasActive'),'false');
  const child=runtime({href:'https://example.test/app/index.html?adk_windowed_handoff=1',parentIsTop:false});
  assert.equal(child.api.windowedHandoff,false);assert.equal(child.history.length,0);assert.equal(runtime().api.windowedHandoff,false);
});
function message(target,source,data,origin='https://example.test'){
  const event=new Event('message');Object.assign(event,{source,data,origin});target.dispatchEvent(event);
}
test('only the hosted iframe can ask the idle parent to exit fullscreen in its own document',async()=>{
  const h=hosted(),replies=[];let exits=0,boundDocument;
  h.doc.exitFullscreen=async function(){exits++;boundDocument=this;};
  h.frame.contentWindow.postMessage=(data,origin)=>replies.push({data,origin});
  const data={type:'adk-fullscreen-exit-request',requestId:'exit-test'};
  message(h.window,{},data);message(h.window,h.frame.contentWindow,data,'https://foreign.test');
  message(h.window,h.frame.contentWindow,{...data,requestId:null});assert.equal(exits,0);
  message(h.window,h.frame.contentWindow,data);await Promise.resolve();
  assert.equal(exits,1);assert.equal(boundDocument,h.doc);assert.equal(replies[0].data.ok,true);assert.equal(replies[0].origin,'https://example.test');
  assert.ok(Object.values(h.api.activity).every(value=>value===0));assert.equal(h.jobs.size+h.frames.size+h.idle.size,0);
  h.doc.exitFullscreen=async()=>{throw Error('Exit rejected');};message(h.window,h.frame.contentWindow,{...data,requestId:'exit-error'});await Promise.resolve();
  assert.equal(replies[1].data.ok,false);assert.equal(replies[1].data.message,'Exit rejected');
});
test('iframe exit requests use the parent message bridge and clean their one-shot listener and timer',async()=>{
  const h=runtime(),sent=[],parent={ADKFullscreenHost:{contains:child=>child.document===h.window.document,fullscreenExitBridge:true},postMessage:(data,origin)=>sent.push({data,origin})};
  Object.defineProperty(parent,'document',{get(){throw Error('The child must not call parent document APIs');}});h.window.parent=parent;
  const first=h.api.exitFullscreen(),second=h.api.exitFullscreen();assert.equal(sent.length,1);assert.equal(h.jobs.size,1);
  const response={type:'adk-fullscreen-exit-result',requestId:sent[0].data.requestId,ok:true};
  message(h.window,{},response);message(h.window,parent,response,'https://foreign.test');assert.equal(h.jobs.size,1);
  message(h.window,parent,response);assert.deepEqual(await Promise.all([first,second]),[true,true]);assert.equal(h.jobs.size,0);assert.equal(h.api.activity.listeners,0);
});
test('a refused or unanswered fullscreen exit request fails without leaving child timers or listeners',async()=>{
  const h=runtime(),sent=[],parent={ADKFullscreenHost:{contains:()=>true,fullscreenExitBridge:true},postMessage:data=>sent.push(data)};h.window.parent=parent;
  const failed=h.api.exitFullscreen(),rejected=assert.rejects(failed,/Not allowed/);
  message(h.window,parent,{type:'adk-fullscreen-exit-result',requestId:sent[0].requestId,ok:false,message:'Not allowed'});await rejected;assert.equal(h.jobs.size,0);
  const timed=h.api.exitFullscreen(),timeout=assert.rejects(timed,{name:'TimeoutError'});[...h.jobs.values()][0]();await timeout;
  assert.equal(h.jobs.size,0);assert.equal(h.api.activity.listeners,0);
});
test('ABC staging parks timers, frames, idle callbacks and fetches until activation',async()=>{
  const h=runtime({parentIsTop:false,href:'https://example.test/app/adk-app.html?adk_frame=app&adk_stage=1&adk_shell_token=stage',fetch:async()=>new Response('ready')});
  let calls=0;const cancelled=h.window.setInterval(()=>calls++,10);h.window.clearInterval(cancelled);
  const timeout=h.window.setTimeout(()=>calls++,10);h.window.requestAnimationFrame(()=>calls++);h.window.requestIdleCallback(()=>calls++);h.window.queueMicrotask(()=>calls++);
  const request=h.window.fetch('/api');assert.equal(h.jobs.size+h.frames.size+h.idle.size,0);assert.equal(h.api.activity.requests,0);assert.equal(h.api.staged,true);
  message(h.window,h.window.parent,{type:'abc-activate',token:'stage',fullscreen:true});
  assert.equal(h.api.staged,false);assert.equal(h.api.parked,0);assert.equal(h.api.isFullscreen(),true);
  h.window.clearTimeout(timeout);assert.equal(h.jobs.size,0);assert.equal(await(await request).text(),'ready');
  h.api.shutdown();assert.ok(Object.values(h.api.activity).every(value=>value===0));
});
test('a cancelled ZIP cannot create or click a download after runtime shutdown',async()=>{
  const code=await readFile(new URL('../adk-download.js',import.meta.url),'utf8');let touched=false;
  const c={window:{},URL,TextEncoder,document:{currentScript:{src:'https://example.test/app/adk-download.js'},createElement(){touched=true;throw Error('Must not create a download');}}};
  vm.createContext(c);vm.runInContext(code,c);const controller=new AbortController();controller.abort();
  await assert.rejects(c.window.ADKOfflineDownload(()=>{},()=>{},controller.signal),{name:'AbortError'});assert.equal(touched,false);
});

test('a retired app can report a blocked duplicate without restarting its runtime',()=>{
  const h=runtime({parentIsTop:false,href:'https://example.test/app/adk-app.html?adk_frame=app&adk_shell_token=test'}),sent=[];
  h.window.parent.postMessage=(data,origin)=>sent.push({data,origin});h.api.shutdown();assert.equal(h.api.notifyUpdateBlocked(),true);assert.equal(sent[0].data.type,'abc-update-duplicate');assert.equal(sent[0].data.token,'test');assert.equal(sent[0].origin,'https://example.test');assert.ok(Object.values(h.api.activity).every(value=>value===0));
});
