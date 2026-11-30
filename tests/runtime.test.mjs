import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
const source=await readFile(new URL('../adk-runtime.js',import.meta.url),'utf8');
function runtime({fetch}={}){
  class Target extends EventTarget{}
  const jobs=new Map(),frames=new Map(),idle=new Map(),microtasks=[],workers=[],observers=[],contexts=[];let next=0;
  class Worker extends Target{constructor(){super();this.terminated=false;workers.push(this);}terminate(){this.terminated=true;}}
  class Observer{constructor(callback){this.callback=callback;this.disconnected=false;observers.push(this);}disconnect(){this.disconnected=true;}}
  class AudioContext{constructor(){this.closed=false;contexts.push(this);}async close(){this.closed=true;}}
  class LocalURL extends URL{static createObjectURL(){return 'blob:fixture-'+(++next);}static revokeObjectURL(){}}
  const doc=new Target();doc.documentElement={style:{}};doc.body={style:{}};doc.querySelectorAll=()=>[];doc.getAnimations=()=>[];
  const window=new Target();Object.assign(window,{window,parent:window,document:doc,location:new URL('https://example.test/app/index.html'),EventTarget:Target,Event,URL:LocalURL,DOMException,AbortController,AbortSignal,Promise,
    Worker,MutationObserver:Observer,AudioContext,stop(){},
    setTimeout(callback,delay,...args){const id=++next;jobs.set(id,()=>callback(...args));return id;},clearTimeout:id=>jobs.delete(id),
    setInterval(callback,delay,...args){const id=++next;jobs.set(id,()=>callback(...args));return id;},clearInterval:id=>jobs.delete(id),
    requestAnimationFrame(callback){const id=++next;frames.set(id,callback);return id;},cancelAnimationFrame:id=>frames.delete(id),
    requestIdleCallback(callback){const id=++next;idle.set(id,callback);return id;},cancelIdleCallback:id=>idle.delete(id),queueMicrotask:callback=>microtasks.push(callback),
    fetch:fetch||((_url,{signal})=>new Promise((_resolve,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true})))});
  vm.createContext(window);vm.runInContext(source,window);return {window,api:window.ADKRuntime,jobs,frames,idle,microtasks,workers,observers,contexts};
}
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
test('a cancelled ZIP cannot create or click a download after runtime shutdown',async()=>{
  const code=await readFile(new URL('../adk-download.js',import.meta.url),'utf8');let touched=false;
  const c={window:{},URL,TextEncoder,document:{currentScript:{src:'https://example.test/app/adk-download.js'},createElement(){touched=true;throw Error('Must not create a download');}}};
  vm.createContext(c);vm.runInContext(code,c);const controller=new AbortController();controller.abort();
  await assert.rejects(c.window.ADKOfflineDownload(()=>{},()=>{},controller.signal),{name:'AbortError'});assert.equal(touched,false);
});
