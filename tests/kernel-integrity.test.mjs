import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {webcrypto,createHash} from 'node:crypto';
import vm from 'node:vm';

const code=await readFile(new URL('../adk-shell.js',import.meta.url),'utf8');
function between(start,end){return code.slice(code.indexOf(start),code.indexOf(end));}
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
