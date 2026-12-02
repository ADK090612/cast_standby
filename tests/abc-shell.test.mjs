import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {webcrypto} from 'node:crypto';
const code=await readFile(new URL('../adk-kernel.js',import.meta.url),'utf8');
async function shell(){
  class Target extends EventTarget{
    registered=new Map();
    addEventListener(type,fn,options){super.addEventListener(type,fn,options);if(!this.registered.has(type))this.registered.set(type,new Set());this.registered.get(type).add(fn);}
    removeEventListener(type,fn,options){super.removeEventListener(type,fn,options);this.registered.get(type)?.delete(fn);}
    get listenerCount(){return [...this.registered.values()].reduce((sum,set)=>sum+set.size,0);}
  }
  const children=[],jobs=new Map(),loading={hidden:false};let next=0,shutdowns=0;
  const document=new Target();document.documentElement={requestFullscreen:async()=>{document.fullscreenElement=document.documentElement;document.dispatchEvent(new Event('fullscreenchange'));}};
  document.exitFullscreen=async()=>{document.fullscreenElement=null;document.dispatchEvent(new Event('fullscreenchange'));};
  document.getElementById=id=>id==='adk-shell-loading'?loading:children.find(item=>item.id===id&&!item.removed);
  document.body={append:element=>children.push(element)};
  document.createElement=()=>{const frame={hidden:false,setAttribute(){},addEventListener(){},posted:[],remove(){this.removed=true;},contentWindow:{ADKRuntime:{shutdown(){shutdowns++;}},stop(){},postMessage(data){frame.posted.push(data);}}};let src='';
    Object.defineProperty(frame,'src',{get:()=>src,set:value=>{src=value;frame.contentWindow.location=new URL(value);if(value==='about:blank')delete frame.contentWindow.ADKRuntime;}});return frame;};
  const location=new URL('file:///app/index.html'),window=new Target(),deleted=[];
  Object.assign(window,{window,document,location,URL,Event,crypto:webcrypto,navigator:{},caches:{match:async()=>null,delete:async name=>deleted.push(name)},
    history:{state:null,replaceState:(_state,_title,url)=>{location.href=url;}},sessionStorage:{setItem(){}},setTimeout:(fn)=>{const id=++next;jobs.set(id,fn);return id;},clearTimeout:id=>jobs.delete(id)});
  vm.createContext(window);vm.runInContext(code,window);
  const host={info:{version:'1.0.0',build:'ADK-Kernel-v.1.0.0-1'},integrity:{verified:true},cacheName:null,listenerCount:3,generation:0,prepareCandidate:async info=>({cacheName:info?.cacheName||null}),activateCandidate:async()=>{},bootError(){},test:async()=>({})};
  let kernel=window.ADKKernelFactory(host,null);kernel.mount();
  await new Promise(resolve=>setImmediate(resolve));
  const slot=name=>document.getElementById('adk-slot-'+name.toLowerCase());
  const token=new URL(slot('A').src).searchParams.get('adk_shell_token');
  const send=(which,data,options={})=>{const source=options.source||slot(which)?.contentWindow,event=new Event('message');Object.assign(event,{source,origin:options.origin||'null',data:{...data,token:options.token||token}});window.dispatchEvent(event);};
  const tick=()=>new Promise(resolve=>setImmediate(resolve));
  const start=async(testCase='inspect')=>{send('A',{type:'abc-update',url:'file:///app/adk-update.html?simulate=cache&host_test='+testCase+'&return=file%3A%2F%2F%2Fapp%2Findex.html'});await tick();};
  const csend=data=>send('C',{...data,operation:new URL(slot('C').src).searchParams.get('abc_operation')});
  send('A',{type:'abc-app-ready'});
  return {window,document,slot,send,csend,start,tick,jobs,deleted,swap(){const state=kernel.release();kernel=window.ADKKernelFactory(host,state);kernel.mount();},destroy:()=>kernel.destroy(),get shutdowns(){return shutdowns;},state:()=>window.ADKFullscreenHost.snapshot()};
}
test('ABC is idle with one app and stages B without prematurely committing',async()=>{
  const h=await shell();assert.deepEqual(JSON.parse(JSON.stringify(h.state().frames)),{A:true,B:false,C:false});await h.start();
  assert.equal(h.slot('A').src,'about:blank');assert.equal(h.shutdowns,1);assert.equal(h.state().phase,'updating');
  h.csend({type:'abc-package-prepared',info:null,returnURL:'file:///app/index.html'});await h.tick();assert.equal(h.state().phase,'preparing');assert.equal(h.slot('B').hidden,true);
  h.send('B',{type:'abc-stage-ready'});assert.equal(h.state().phase,'staged');assert.equal(h.jobs.size,0);
  assert.ok(!h.slot('C').posted.some(item=>item.type==='abc-commit'));
  h.csend({type:'abc-apply-stage'});assert.equal(h.state().phase,'committing');
  h.csend({type:'abc-package-committed'});assert.equal(h.state().phase,'activating');assert.equal(h.slot('B'),undefined);
  h.send('A',{type:'abc-app-ready'});assert.equal(h.state().phase,'finishing');h.csend({type:'abc-cleanup-complete'});await h.tick();
  assert.equal(h.state().phase,'active');assert.equal(h.state().busy,false);assert.equal(h.state().generation,1);assert.equal(h.state().previousRemoved,true);
  assert.equal(h.slot('C'),undefined);assert.equal(h.jobs.size,0);
  await h.start('keep');assert.equal(h.state().phase,'updating','The next update uses the same root manager');
});
test('invalid senders and duplicate requests cannot create extra update contexts',async()=>{
  const h=await shell();h.send('A',{type:'abc-update',url:'file:///app/adk-update.html'},{origin:'https://foreign.test'});assert.equal(h.state().phase,'active');
  h.send('A',{type:'abc-update',url:'file:///app/adk-update.html'},{token:'wrong'});assert.equal(h.state().phase,'active');
  await h.start();const c=h.slot('C');h.send('A',{type:'abc-update',url:'file:///app/adk-update.html'});await h.tick();assert.equal(h.slot('C'),c);
});
test('a failed B is removed and cancellation restores one A with no pending manager timers',async()=>{
  const h=await shell();await h.start();h.csend({type:'abc-package-prepared',info:null});await h.tick();h.send('B',{type:'abc-stage-error',message:'broken'});
  assert.equal(h.state().phase,'error');assert.equal(h.slot('B'),undefined);assert.equal(h.jobs.size,0);
  h.csend({type:'abc-cancel'});await h.tick();assert.equal(h.state().phase,'booting');h.send('A',{type:'abc-app-ready'});
  assert.equal(h.state().phase,'active');assert.equal(h.state().lastRollback,true);assert.equal(h.slot('C'),undefined);assert.equal(h.jobs.size,0);
});
test('fullscreen requests are received and executed by the root document',async()=>{
  const h=await shell();h.send('A',{type:'abc-fullscreen-enter',requestId:'enter'});await h.tick();assert.equal(h.document.fullscreenElement,h.document.documentElement);
  h.send('A',{type:'adk-fullscreen-exit-request',requestId:'exit'});await h.tick();assert.equal(h.document.fullscreenElement,null);assert.equal(h.state().phase,'active');
});

test('a duplicate before the updater loads is carried to it and never creates a second operation',async()=>{
  const h=await shell();h.send('A',{type:'abc-update',url:'file:///app/adk-update.html?simulate=cache'});h.send('A',{type:'abc-update-duplicate'});await h.tick();
  const updater=h.slot('C');assert.equal(new URL(updater.src).searchParams.get('duplicate'),'1');h.send('A',{type:'abc-update-duplicate'});await h.tick();assert.equal(h.slot('C'),updater);assert.equal(updater.posted.at(-1).type,'abc-duplicate-update');assert.equal(h.state().phase,'updating');
});

test('kernel replacement adopts the same app and fullscreen state without accumulating old listeners',async()=>{
  const h=await shell(),app=h.slot('A');h.send('A',{type:'abc-fullscreen-enter',requestId:'enter'});await h.tick();
  for(let i=0;i<4;i++){h.swap();assert.equal(h.slot('A'),app);assert.equal(h.window.listenerCount+h.document.listenerCount,4);assert.equal(h.shutdowns,0);assert.equal(h.jobs.size,0);}
  assert.equal(h.document.fullscreenElement,h.document.documentElement);await h.start();assert.equal(h.state().phase,'updating');assert.equal(h.shutdowns,1);
});

test('integrity shutdown removes all partitions and releases the manager listeners and timers',async()=>{
  const h=await shell();await h.start();h.csend({type:'abc-package-prepared',info:null});await h.tick();assert.ok(h.slot('B'));
  h.destroy();assert.equal(h.window.listenerCount+h.document.listenerCount,0);assert.equal(h.jobs.size,0);assert.deepEqual(JSON.parse(JSON.stringify(h.state().frames)),{A:false,B:false,C:false});
});
