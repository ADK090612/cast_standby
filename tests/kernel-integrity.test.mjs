import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {webcrypto,createHash} from 'node:crypto';
import vm from 'node:vm';

const code=await readFile(new URL('../adk-shell.js',import.meta.url),'utf8');
function between(start,end){const from=code.indexOf(start);return code.slice(from,code.indexOf(end,from+start.length));}
function harness(){
 const scope={URL,Uint8Array,crypto:webcrypto,base:new URL('https://example.test/app/'),location:{protocol:'https:'},progress(){}};
 vm.createContext(scope);
 vm.runInContext(between('    const sha=','    function manifest(')+between('    function manifest(','    async function request(')+between('    async function verify(','    async function readCache('),scope);
 return scope;
}
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const kernel={version:'1.0.0',build:'ADK-Kernel-v.1.0.0-1',revision:'b'.repeat(64),protocol:1};
const resources={revision:'a'.repeat(64),appVersion:'2.9.0',appBuild:'Ko-Kr-Daeryun-hs-v.2.9.0-1',kernel,files:[{name:'adk-kernel.js',sha256:'c'.repeat(64)}]};

test('deployment comparison requires matching application and independent kernel versions and builds',()=>{
 const h=harness();assert.equal(h.sameRelease(resources,structuredClone(resources)),true);
 for(const key of ['appVersion','appBuild'])assert.equal(h.sameRelease(resources,{...resources,[key]:'different'}),false);
 for(const key of ['version','build'])assert.equal(h.sameRelease(resources,{...resources,kernel:{...kernel,[key]:'different'}}),false);
});

test('kernel manifest rejects unsupported protocols, missing checksums and duplicate or external paths',()=>{
 const h=harness(),parse=value=>h.manifest('window.ADKOfflineResources='+JSON.stringify(value)+';');assert.equal(parse(resources).kernel.version,'1.0.0');
 assert.throws(()=>parse({...resources,kernel:{...kernel,protocol:2}}),/커널/);
 assert.throws(()=>parse({...resources,kernel:null}),error=>error.code==='KERNEL_MIGRATION');
 assert.throws(()=>parse({...resources,files:[{name:'adk-kernel.js'}]}),/검증/);
 for(const name of ['../adk-kernel.js','/adk-kernel.js','https://elsewhere.test/adk-kernel.js','adk-kernel.js?x=1'])assert.throws(()=>parse({...resources,files:[{name,sha256:'c'.repeat(64)}]}));
 assert.throws(()=>parse({...resources,files:[...resources.files,...resources.files]}),/경로/);
});

test('integrity workers verify actual bytes and report only successfully checked files',async()=>{
 const h=harness(),files=Array.from({length:9},(_,i)=>({name:'f'+i+'.js',bytes:new TextEncoder().encode('verified '+i)})),progress=[];
 const result=await h.verify({files:files.map(f=>({name:f.name,sha256:digest(f.bytes)}))},async name=>files.find(f=>f.name===name).bytes,(done,total)=>progress.push({done,total}));
 assert.equal(result.integrity.verified,true);assert.equal(result.integrity.checked,9);assert.equal(result.bytes.size,9);assert.deepEqual(progress.map(p=>p.done),[1,2,3,4,5,6,7,8,9]);
});

test('integrity failure rejects missing or corrupt files and does not start the rest of the package',async()=>{
 const h=harness(),bytes=new TextEncoder().encode('valid'),files=Array.from({length:20},(_,i)=>({name:'f'+i+'.js',sha256:digest(bytes)}));
 for(const damaged of [null,new TextEncoder().encode('damaged')]){
  let reads=0;await assert.rejects(h.verify({files},async name=>{reads++;return name==='f0.js'?damaged:bytes;},()=>{}),/f0.js/);assert.ok(reads<files.length);
 }
});

function installedGate(){
 let accept,reject,checks=0;const messages=[],failures=[],frame={src:'https://example.test/app/adk-update.html?abc_token=token&abc_operation=operation',contentWindow:{}},candidate={resources:{appVersion:'2.9.0',kernel:{version:'1.0.0'}}};
 const pending=new Promise((resolve,fail)=>{accept=resolve;reject=fail;});
 const c={URL,base:new URL('https://example.test/app/'),preparedCandidate:candidate,installedCheck:null,disposed:false,document:{getElementById:()=>frame},window:{dispatchEvent:event=>messages.push(event)},MessageEvent:class {constructor(type,options){Object.assign(this,{type},options);}},verifyInstalledCandidate(){checks++;return pending;},fail:(error,release)=>failures.push({error,release})};
 vm.createContext(c);vm.runInContext(between('    async function gateInstalledVerification(','    function compact('),c);
 const event=(overrides={})=>({data:{type:'abc-package-committed',token:'token',operation:'operation'},origin:'https://example.test',source:frame.contentWindow,stopped:false,stopImmediatePropagation(){this.stopped=true;},...overrides});
 return {c,event,accept,reject,messages,failures,candidate,frame,get checks(){return checks;}};
}

test('committed packages remain held until post-update integrity passes and duplicate completions coalesce',async()=>{
 const h=installedGate(),event=h.event(),first=h.c.gateInstalledVerification(event);assert.equal(event.stopped,true);assert.equal(h.messages.length,0);
 const duplicate=h.event();await h.c.gateInstalledVerification(duplicate);assert.equal(duplicate.stopped,true);assert.equal(h.checks,1);
 h.accept();await first;assert.equal(h.messages.length,1);assert.equal(h.messages[0].source,h.frame.contentWindow);assert.equal(h.c.preparedCandidate,null);assert.equal(h.c.installedCheck,null);
});

test('post-update integrity rejects untrusted origins, sources and stale operations without activation',async()=>{
 const h=installedGate();for(const overrides of [{origin:'https://elsewhere.test'},{source:{}},{data:{type:'abc-package-committed',token:'wrong',operation:'operation'}},{data:{type:'abc-package-committed',token:'token',operation:'stale'}}]){
  const event=h.event(overrides);await h.c.gateInstalledVerification(event);assert.equal(event.stopped,false);
 }
 assert.equal(h.checks,0);assert.equal(h.messages.length,0);
});

test('post-update corruption goes to the failure screen with the installed release and never activates the app',async()=>{
 const h=installedGate(),first=h.c.gateInstalledVerification(h.event());h.reject(Error('corrupt cache'));await first;
 assert.equal(h.messages.length,0);assert.equal(h.failures.length,1);assert.equal(h.failures[0].error.message,'corrupt cache');assert.equal(h.failures[0].release,h.candidate.resources);assert.equal(h.c.installedCheck,null);
});
