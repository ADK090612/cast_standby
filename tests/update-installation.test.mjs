import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash,webcrypto} from 'node:crypto';
import vm from 'node:vm';
const source=await readFile(new URL('../adk-update.js',import.meta.url),'utf8');
const hash=value=>createHash('sha256').update(value).digest('hex');
const root='https://example.test/app/',control='adk-standby-offline-v2:/app/',old=control+':old',status=root+'__adk_offline_status__';
function storage(){const values=new Map();return {values,getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,String(value)),removeItem:key=>values.delete(key),clear:()=>values.clear()};}
function cacheStorage(){
  const stores=new Map(),key=value=>typeof value==='string'?value:value.url||value.href;
  return {stores,keys:async()=>[...stores.keys()],delete:async name=>stores.delete(name),
    async open(name){if(!stores.has(name))stores.set(name,new Map());const data=stores.get(name);return {put:async(url,response)=>data.set(key(url),response.clone()),match:async url=>data.get(key(url))?.clone(),keys:async()=>[...data.keys()].map(url=>({url}))};},
    async match(url,{cacheName}={}){return stores.get(cacheName)?.get(key(url))?.clone();}};
}
function harness({query='',badFile=false,changed=false}={}){
  const nodes=new Map(),caches=cacheStorage(),navigations=[],delays=[],requests=[],handlers=new Map();let manifests=0,unregistered=0;
  const files=new Map([['index.html','<html>new</html>'],['sw.js','self.ready=true;'],['app.js','window.version=2;']]);
  const info={pageName:'index.html',revision:'b'.repeat(64),appVersion:'2.8.5',fontCount:0,files:[...files].map(([name,bytes])=>({name,sha256:hash(bytes)}))};
  const location=new URL(root+'adk-update.html'+query);if(location.searchParams.has('reset'))location.searchParams.set('intent','fixture-intent');location.replace=url=>navigations.push(url);
  const node=()=>({style:{},hidden:false,textContent:'',attributes:{},setAttribute(name,value){this.attributes[name]=value;},addEventListener(){}});
  const registration={scope:root,active:{state:'activated',scriptURL:root+'sw.js'},unregister:async()=>{unregistered++;return true;}};
  const c={URL,Response,Uint8Array,AbortController,AbortSignal,crypto:webcrypto,location,caches,localStorage:storage(),sessionStorage:storage(),
    document:{body:{dataset:{}},getElementById(id){if(!nodes.has(id))nodes.set(id,node());return nodes.get(id);}},
    window:{isSecureContext:true,caches,addEventListener(type,listener){if(!handlers.has(type))handlers.set(type,[]);handlers.get(type).push(listener);}},navigator:{onLine:true,serviceWorker:{register:async()=>registration,getRegistrations:async()=>[registration]},locks:{request:async(_name,options,action)=>(typeof options==='function'?options:action)()}},
    fetch:async url=>{url=new URL(url);requests.push(url);if(url.pathname.endsWith('resource-list.js')){manifests++;return new Response('window.ADKOfflineResources='+JSON.stringify({...info,revision:changed&&manifests>1?'c'.repeat(64):info.revision})+';');}const name=url.pathname.split('/').at(-1);return new Response(badFile&&name==='app.js'?'corrupted':files.get(name));},
    setTimeout(fn,ms){delays.push(ms);queueMicrotask(fn);return delays.length;},clearTimeout(){}};
  const expose='window.testUpdater={run,readSaved,parseManifest,returnURL,commitStaged,cleanupStaged,discardStaged,revertStaged};';
  if(location.searchParams.has('reset'))c.sessionStorage.setItem('dashboardResetIntent',JSON.stringify({token:'fixture-intent',kind:location.searchParams.get('reset'),at:Date.now()}));
  vm.createContext(c);vm.runInContext(source.replace(/    run\(\);\s*\}\)\(\);\s*$/,expose+'})();'),c);
  async function seed(){const data=await caches.open(old);await data.put(root+'index.html',new Response('old'));const meta=await caches.open(control);await meta.put(status,new Response(JSON.stringify({pageURL:root+'index.html',cacheName:old,revision:'a'.repeat(64)})));}
  const message=data=>{for(const listener of handlers.get('message')||[])listener({source:c.window.parent,origin:new URL(root).origin,data:{token:'test',operation:'op',...data}});};
  return {c,api:c.window.testUpdater,nodes,caches,navigations,delays,requests,seed,message,tick:()=>new Promise(resolve=>setImmediate(resolve)),get unregistered(){return unregistered;}};
}

test('without saved cache the installer waits three seconds and reloads without creating a cache',async()=>{
  const h=harness();await h.api.run();assert.equal(h.delays.reduce((a,b)=>a+b,0),3000);assert.equal(h.requests.length,0);
  assert.deepEqual(await h.caches.keys(),[]);assert.equal(h.navigations.length,1);assert.ok(new URL(h.navigations[0]).searchParams.has('adk_updated'));
});
test('cached installation verifies, commits, removes the old package and reloads',async()=>{
  const h=harness();await h.seed();await h.api.run();
  const metadata=await(await h.caches.match(status,{cacheName:control})).json();assert.equal(metadata.revision,'b'.repeat(64));assert.notEqual(metadata.cacheName,old);
  assert.equal(await h.caches.match(root+'index.html',{cacheName:metadata.cacheName}).then(r=>r.text()),'<html>new</html>');
  assert.ok(!(await h.caches.keys()).includes(old));assert.equal(h.navigations.length,1);assert.equal(h.nodes.get('update-fill').style.width,'100%');
  assert.ok(h.requests.filter(url=>!url.pathname.endsWith('resource-list.js')).every(url=>url.searchParams.has('adk_revision')));
});
for(const options of [{badFile:true},{changed:true}])test('failed installation keeps the old cache and cleans staging: '+JSON.stringify(options),async()=>{
  const h=harness(options);await h.seed();await h.api.run();
  assert.equal(h.c.document.body.dataset.state,'error');assert.equal(h.navigations.length,1);assert.deepEqual((await h.caches.keys()).sort(),[old,control].sort());
  assert.equal((await(await h.caches.match(status,{cacheName:control})).json()).cacheName,old);assert.equal(h.nodes.get('update-retry').hidden,true);assert.equal(h.delays.at(-1),5000);
});
for(const type of ['cache','empty'])test(type+' simulation returns automatically while leaving cache and settings unchanged',async()=>{
  const h=harness({query:'?simulate='+type});await h.seed();h.c.localStorage.setItem('preference','kept');const names=await h.caches.keys();
  await h.api.run();assert.deepEqual(await h.caches.keys(),names);assert.equal(h.c.localStorage.getItem('preference'),'kept');assert.equal(h.requests.length,0);assert.equal(h.navigations.length,1);
  assert.equal(h.c.document.body.dataset.state,'complete');assert.equal(h.nodes.get('update-return').hidden,true);if(type==='empty')assert.equal(h.delays.reduce((a,b)=>a+b,0),3000);
});
for(const scenario of ['keep','exit-during','block','close'])test('fullscreen developer simulation returns to the app without changing cached files: '+scenario,async()=>{
  const h=harness({query:'?simulate=cache&host_test='+scenario+'&return='+encodeURIComponent(root+'index.html?adk_host_result='+scenario)});
  let exits=0;const owner={fullscreenElement:{},exitFullscreen:async()=>{exits++;owner.fullscreenElement=null;}};
  h.c.window.parent={document:owner,ADKFullscreenHost:{contains:()=>true}};
  await h.seed();const names=await h.caches.keys();await h.api.run();
  assert.deepEqual(await h.caches.keys(),names);assert.equal(h.requests.length,0);assert.equal(h.navigations.length,1);
  assert.equal(new URL(h.navigations[0]).searchParams.get('adk_host_result'),scenario);
  assert.equal(exits,scenario==='exit-during'?1:0);
});
test('the mid-update developer simulation can request exit without iframe fullscreen permission',async()=>{
  const h=harness({query:'?simulate=empty&host_test=exit-during'}),sent=[];
  h.c.window.parent={ADKFullscreenHost:{contains:()=>true,fullscreenExitBridge:true},postMessage:(data,origin)=>sent.push({data,origin}),get document(){throw Error('No iframe access to fullscreen APIs');}};
  await h.api.run();assert.equal(sent.length,1);assert.equal(sent[0].data.type,'adk-fullscreen-exit-request');assert.equal(sent[0].origin,'https://example.test');assert.equal(h.navigations.length,1);assert.equal(h.requests.length,0);
});
for(const type of ['cache','all'])test(type+' reset removes only app caches and leaves manual redownload available',async()=>{
  const h=harness({query:'?reset='+type});await h.seed();await h.caches.open('other-app');h.c.localStorage.setItem('preference','kept');await h.api.run();
  assert.deepEqual(await h.caches.keys(),['other-app']);assert.equal(h.unregistered,1);assert.equal(h.requests.length,0);assert.equal(h.navigations.length,1);
  assert.equal(h.c.localStorage.getItem('dashboardOfflineCacheDeleted:/app/'),'true');assert.equal(h.c.localStorage.getItem('preference'),type==='all'?null:'kept');assert.equal(h.nodes.get('update-title').textContent,'초기화중');
});
test('offline reset completes without navigating into an unavailable application',async()=>{
  const h=harness({query:'?reset=cache'});await h.seed();h.c.navigator.onLine=false;await h.api.run();assert.equal(h.navigations.length,0);assert.equal(h.c.document.body.dataset.state,'complete');assert.equal(h.nodes.get('update-return').hidden,false);
});
test('a direct reset URL without a button intent cannot clear data',async()=>{
  const h=harness({query:'?reset=all'});await h.seed();h.c.sessionStorage.removeItem('dashboardResetIntent');h.c.localStorage.setItem('preference','kept');await h.api.run();
  assert.equal(h.c.document.body.dataset.state,'error');assert.equal(h.c.localStorage.getItem('preference'),'kept');assert.equal((await h.caches.keys()).length,2);assert.equal(h.unregistered,0);
});
test('ABC packages keep the old cache active until B is ready and commit and clean only on command',async()=>{
  const h=harness({query:'?abc_shell=1&abc_token=test&abc_operation=op'}),sent=[];
  h.c.window.parent={postMessage:data=>sent.push(data)};await h.seed();await h.api.run();
  assert.equal(sent.at(-1).type,'abc-package-prepared');const info=sent.at(-1).info;
  assert.equal((await(await h.caches.match(status,{cacheName:control})).json()).cacheName,old);
  assert.ok((await h.caches.keys()).includes(info.cacheName));
  await h.api.commitStaged();assert.equal(sent.at(-1).type,'abc-package-committed');
  assert.equal((await(await h.caches.match(status,{cacheName:control})).json()).cacheName,info.cacheName);assert.ok((await h.caches.keys()).includes(old));
  await h.api.cleanupStaged();assert.equal(sent.at(-1).type,'abc-cleanup-complete');assert.ok(!(await h.caches.keys()).includes(old));
});
test('discarding a prepared ABC package leaves the previous cache untouched',async()=>{
  const h=harness({query:'?abc_shell=1&abc_token=test&abc_operation=op'}),sent=[];
  h.c.window.parent={postMessage:data=>sent.push(data)};await h.seed();await h.api.run();await h.api.discardStaged();
  assert.deepEqual((await h.caches.keys()).sort(),[old,control].sort());assert.equal((await(await h.caches.match(status,{cacheName:control})).json()).cacheName,old);
});
for(const concurrent of [false,true])test('ABC activation failure restores only its own cache pointer: concurrent='+concurrent,async()=>{
  const h=harness({query:'?abc_shell=1&abc_token=test&abc_operation=op'}),sent=[];
  h.c.window.parent={postMessage:data=>sent.push(data)};await h.seed();await h.api.run();const candidate=sent.at(-1).info.cacheName;await h.api.commitStaged();
  const later=control+':later';
  if(concurrent){const data=await h.caches.open(later);await data.put(root+'index.html',new Response('later'));const meta=await h.caches.open(control);await meta.put(status,new Response(JSON.stringify({cacheName:later,pageURL:root+'index.html',revision:'c'.repeat(64)})));}
  await h.api.revertStaged('failed init');const current=await(await h.caches.match(status,{cacheName:control})).json();
  assert.equal(current.cacheName,concurrent?later:old);assert.equal((await h.caches.keys()).includes(candidate),false);assert.equal(h.c.document.body.dataset.state,'error');
});

test('ABC inspection applies automatically after two seconds without a completion button',async()=>{
  const h=harness({query:'?simulate=cache&host_test=inspect&abc_shell=1&abc_token=test&abc_operation=op'}),sent=[];
  h.c.window.parent={postMessage:data=>sent.push(data)};await h.api.run();h.message({type:'abc-inspection-ready',activity:{timers:0,frames:0,requests:0,workers:0}});await h.tick();
  assert.equal(h.nodes.get('update-return').hidden,true);assert.equal(sent.at(-1).type,'abc-apply-stage');assert.equal(h.delays.at(-1),2000);
});

test('the deliberate partition B failure returns automatically after a five-second error display',async()=>{
  const h=harness({query:'?simulate=cache&host_test=failure&abc_shell=1&abc_token=test&abc_operation=op'}),sent=[];
  h.c.window.parent={postMessage:data=>sent.push(data)};await h.api.run();h.message({type:'abc-stage-failed',message:'fixture failure'});await h.tick();
  assert.equal(h.nodes.get('update-return').hidden,true);assert.equal(h.nodes.get('update-retry').hidden,true);assert.equal(sent.at(-1).type,'abc-cancel');assert.equal(h.delays.at(-1),5000);
});

test('return targets cannot leave the application and malformed package paths are rejected',()=>{
  const h=harness({query:'?return='+encodeURIComponent('https://other.test/index.html')});assert.equal(h.api.returnURL().href,root+'index.html');
  assert.throws(()=>h.api.parseManifest('window.ADKOfflineResources='+JSON.stringify({revision:'a'.repeat(64),files:[{name:'../bad.js'}]})),/経路|경로/);
});
