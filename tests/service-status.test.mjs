import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
const source=await readFile(new URL('../adk-service-status.js',import.meta.url),'utf8');
function harness({type='wifi',online=true,staged=false}={}){
    let now=100000,developer=false,id=0;const jobs=new Map();
    const window=Object.assign(new EventTarget(),{ADKRuntime:{staged},__dashboardDeveloperOptionsEnabled:()=>developer});
    const document=Object.assign(new EventTarget(),{hidden:false,readyState:'loading'});
    const connection=Object.assign(new EventTarget(),{type});
    const navigator={onLine:online,connection};
    vm.runInNewContext(source,{window,document,navigator,AbortController,Date:{now:()=>now},setTimeout(fn,ms){jobs.set(++id,{fn,ms});return id;},clearTimeout(id){jobs.delete(id);}});
    return {api:window.ADKServiceStatus,window,document,navigator,jobs,advance(ms){now+=ms;},unlock(){developer=true;}};
}
test('four API families count once, regardless of NEIS, weather or bus subrequests',()=>{
    const {api}=harness();api.report('neis',true,{channel:'meal'});api.report('neis',true,{channel:'schedule'});api.report('weather',true,{channel:'card'});api.report('weather',true,{channel:'scene'});api.report('radar',true);api.report('bus',true,{channel:'a'});api.report('bus',true,{channel:'b'});
    assert.equal(api.snapshot().count,4);assert.equal(api.snapshot().readiness,100);api.report('neis',false,{channel:'meal'});assert.equal(api.snapshot().count,4);api.report('neis',false,{channel:'schedule'});assert.equal(api.snapshot().count,3);assert.equal(api.snapshot().readiness,100);
});
test('cached and failed responses never masquerade as a fresh connection; stored data expire independently',()=>{
    const h=harness();h.api.report('bus',true,{cached:true});assert.equal(h.api.snapshot().count,0);assert.equal(h.api.snapshot().readiness,25);
    h.api.report('bus',true);h.api.report('bus',false);assert.equal(h.api.snapshot().count,0);assert.equal(h.api.snapshot().readiness,25);h.advance(180001);assert.equal(h.api.snapshot().readiness,0);
});
test('Wi-Fi, wired, offline, and unavailable connection type remain distinct',()=>{
    for(const [type,online,wifi] of [['wifi',true,'connected'],['ethernet',true,'absent'],['cellular',true,'absent'],['wifi',false,'absent'],[undefined,true,'unknown']]){
        const h=harness({type,online});if(type===undefined)delete h.navigator.connection.type;assert.equal(h.api.snapshot().wifi,wifi);h.api.report('weather',true);assert.equal(h.api.snapshot().count,online?1:0);
    }
});
test('expiry uses one deadline timer, hidden pages stop it, and shutdown cannot restart jobs',()=>{
    const h=harness();h.api.report('neis',true);h.api.report('weather',true);h.api.report('bus',true);assert.equal(h.jobs.size,1);assert.equal([...h.jobs.values()][0].ms,180001);
    h.document.hidden=true;h.document.dispatchEvent(new Event('visibilitychange'));assert.equal(h.jobs.size,0);h.document.hidden=false;h.document.dispatchEvent(new Event('visibilitychange'));assert.equal(h.jobs.size,1);
    h.window.dispatchEvent(new Event('standby-runtime-stop'));assert.equal(h.jobs.size,0);h.api.report('weather',true);assert.equal(h.jobs.size,0);assert.equal(h.api.snapshot().count,0);
});
test('developer previews are gated, do not replace actual service data, and clear when options lock',()=>{
    const h=harness();h.api.report('neis',true);assert.equal(h.api.simulate({online:false,type:'none',services:0}),false);h.unlock();assert.equal(h.api.simulate({online:true,type:'wifi',services:2}),true);assert.equal(h.api.snapshot().count,2);assert.equal(h.api.snapshot().readiness,50);h.api.clearSimulation();assert.equal(h.api.snapshot().count,1);
    h.api.simulate({online:false,type:'none',services:0});const event=new Event('standby-developer-options-change');event.detail={enabled:false};h.window.dispatchEvent(event);assert.equal(h.api.snapshot().count,1);assert.equal(h.api.snapshot().simulated,false);
});
test('staged partitions create no status work and malformed reports do not count',()=>{
    const h=harness({staged:true});h.api.report('bus',true);assert.equal(h.jobs.size,0);assert.equal(h.api.snapshot().count,0);
    const x=harness();for(const [service,options] of [['unknown',{}],['weather',{at:Infinity}],['bus',{at:-1}],['radar',{at:100000000}]])x.api.report(service,true,options);assert.equal(x.api.snapshot().count,0);assert.equal(x.jobs.size,0);
});
test('unread notifications are independent of API signals and clear only on an explicit read update',()=>{
    const h=harness();h.api.report('weather',true);h.api.setUnread(2);assert.equal(h.api.snapshot().unread,2);assert.equal(h.api.snapshot().count,1);h.api.report('bus',false);assert.equal(h.api.snapshot().unread,2);h.api.setUnread(-1);h.api.setUnread(NaN);assert.equal(h.api.snapshot().unread,2);h.api.setUnread(0);assert.equal(h.api.snapshot().unread,0);assert.equal(h.api.snapshot().count,1);
});
test('reconnection waits for real API success while retaining the valid data ring',()=>{
    const h=harness();h.api.report('weather',true);h.navigator.onLine=false;h.window.dispatchEvent(new Event('offline'));assert.equal(h.api.snapshot().count,0);assert.equal(h.api.snapshot().readiness,25);h.navigator.onLine=true;h.window.dispatchEvent(new Event('online'));assert.equal(h.api.snapshot().count,0);h.api.report('weather',true);assert.equal(h.api.snapshot().count,1);
});
test('update availability and notification history mirror their controllers without sharing the unread state',()=>{
    const h=harness();h.api.setUpdateAvailable(true);h.api.setUnread(2);h.api.setHistoryOpen(true);h.api.setUnread(0);assert.equal(h.api.snapshot().updateAvailable,true);assert.equal(h.api.snapshot().unread,0);assert.equal(h.api.snapshot().historyOpen,true);assert.equal(h.jobs.size,0);h.api.setHistoryOpen(false);h.api.setUpdateAvailable(false);assert.equal(h.api.snapshot().updateAvailable,false);assert.equal(h.api.snapshot().historyOpen,false);h.api.setUpdateAvailable('true');h.api.setHistoryOpen(1);assert.equal(h.api.snapshot().updateAvailable,false);assert.equal(h.api.snapshot().historyOpen,false);
});
