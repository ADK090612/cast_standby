import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {webcrypto} from 'node:crypto';
const code=await readFile(new URL('../adk-shell.js',import.meta.url),'utf8');
async function shell(){
  class Target extends EventTarget{}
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
  await new Promise(resolve=>setImmediate(resolve));
  const slot=name=>document.getElementById('adk-slot-'+name.toLowerCase());
  const token=new URL(slot('A').src).searchParams.get('adk_shell_token');
  const send=(which,data,options={})=>{const source=options.source||slot(which)?.contentWindow,event=new Event('message');Object.assign(event,{source,origin:options.origin||'null',data:{...data,token:options.token||token}});window.dispatchEvent(event);};
  const tick=()=>new Promise(resolve=>setImmediate(resolve));
  const start=async(testCase='inspect')=>{send('A',{type:'abc-update',url:'file:///app/adk-update.html?simulate=cache&host_test='+testCase+'&return=file%3A%2F%2F%2Fapp%2Findex.html'});await tick();};
  const csend=data=>send('C',{...data,operation:new URL(slot('C').src).searchParams.get('abc_operation')});
  send('A',{type:'abc-app-ready'});
  return {window,document,slot,send,csend,start,tick,jobs,deleted,get shutdowns(){return shutdowns;},state:()=>window.ADKFullscreenHost.snapshot()};
}
test('ABC is idle with one app and stages B without prematurely committing',async()=>{
  const h=await shell();assert.deepEqual(JSON.parse(JSON.stringify(h.state().frames)),{A:true,B:false,C:false});await h.start();
  assert.equal(h.slot('A').src,'about:blank');assert.equal(h.shutdowns,1);assert.equal(h.state().phase,'updating');
  h.csend({type:'abc-package-prepared',info:null,returnURL:'file:///app/index.html'});assert.equal(h.state().phase,'preparing');assert.equal(h.slot('B').hidden,true);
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
  const h=await shell();await h.start();h.csend({type:'abc-package-prepared',info:null});h.send('B',{type:'abc-stage-error',message:'broken'});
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
