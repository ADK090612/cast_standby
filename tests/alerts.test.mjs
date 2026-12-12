import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import relay,{collect,inRegion} from '../services/disaster.mjs';

const browser={window:{}};
vm.runInNewContext(await readFile(new URL('../adk-alerts.js',import.meta.url),'utf8'),browser);
const {select}=browser.window.ADKAlerts;

test('일주일간 재난 문자 자동 조회와 화면 복귀를 반복해도 다음 예약 하나만 남긴다',async()=>{
 const window=new EventTarget(),document=new EventTarget(),timers=new Map(),navigator={onLine:true};
 let time=Date.parse('2026-12-12T00:00:00+09:00'),sequence=0,calls=0,received=0;
 document.getElementById=()=>null;window.ADKApiKeys={get:()=> 'fixture'};
 class Clock extends Date{static now(){return time;}}
 const context={window,document,navigator,Date:Clock,AbortController,localStorage:{getItem(){return null;},setItem(){}},
  setTimeout(callback,delay){timers.set(++sequence,{callback,delay});return sequence;},clearTimeout:id=>timers.delete(id),
  fetch:async()=>{calls++;return {ok:true,json:async()=>({checkedAt:time,rows:[]})};}};
 vm.runInNewContext(await readFile(new URL('../adk-alerts.js',import.meta.url),'utf8'),context);
 window.ADKAlerts.start('fixture',()=>{received++;});
 await new Promise(resolve=>setImmediate(resolve));
 for(let cycle=0;cycle<7*24*12;cycle++){
    assert.equal(timers.size,1);
    const [id,job]=timers.entries().next().value;timers.delete(id);
    assert.equal(job.delay,300000);time+=job.delay;
    await job.callback();
    document.hidden=true;document.dispatchEvent(new Event('visibilitychange'));assert.equal(timers.size,0);
    document.hidden=false;document.dispatchEvent(new Event('visibilitychange'));
 }
 assert.equal(calls,2017);assert.equal(received,0);assert.equal(timers.size,1);
 window.dispatchEvent(new Event('standby-runtime-stop'));assert.equal(timers.size,0);
});
test('일시적인 통신 오류에는 한 번만 빠르게 재시도하고 인증 오류는 정규 주기를 지킨다',async()=>{
 const window=new EventTarget(),document=new EventTarget(),timers=new Map();
 document.getElementById=()=>null;window.ADKApiKeys={get:()=> 'fixture'};
 const states=['network','network','ok','provider','network'];
 const context={window,document,navigator:{onLine:true},AbortController,
  setTimeout(callback,delay){timers.set(callback,delay);return callback;},clearTimeout:callback=>timers.delete(callback),
  fetch:async()=>{
   const value=states.shift();
   if(value==='network')throw new TypeError('offline');
   return {ok:value==='ok',json:async()=>({checkedAt:Date.now(),rows:[],error:value})};
  }};
 vm.runInNewContext(await readFile(new URL('../adk-alerts.js',import.meta.url),'utf8'),context);
 window.ADKAlerts.start('fixture',()=>{});
 await new Promise(resolve=>setImmediate(resolve));
 for(const expected of [30000,300000,300000,300000,30000]){
  assert.equal(timers.size,1);
  const [callback,delay]=timers.entries().next().value;
  assert.equal(delay,expected);
  if(states.length){timers.delete(callback);await callback();}
 }
 window.dispatchEvent(new Event('standby-runtime-stop'));assert.equal(timers.size,0);
});

const now=Date.parse('2026-12-12T00:05:00+09:00');
const row=(SN,CRT_DT='2026-12-11 23:55:00')=>({SN,CRT_DT,RCPTN_RGN_NM:'대구광역시 수성구',MSG_CN:'테스트'});

test('지역별 재난 문자는 수성구와 대구 및 전국 전체 발송만 허용한다',()=>{
    for(const region of ['전국','대구광역시 전체','대구 수성구','대구광역시 달서구, 대구광역시 수성구 범어동'])assert.ok(inRegion(region));
    for(const region of ['','대구광역시 중구','경상북도 경산시','대구광역시 동구, 부산광역시 전체'])assert.equal(inRegion(region),false);
});
test('자정 직후에도 한국 시각 전날부터 마지막 페이지까지 조회한다',async()=>{
    const requests=[];
    const payload=await collect('sample-key',now,async url=>{
        const params=new URL(url).searchParams;
        assert.equal(params.get('crtDt'),'20261211');
        const pageNo=Number(params.get('pageNo'));requests.push(pageNo);
        const body=pageNo===1?[{...row(1),RCPTN_RGN_NM:'서울특별시 전체'}]:[row(2)];
        return Response.json({header:{resultCode:'00'},body,totalCount:2,pageNo});
    });
    assert.deepEqual(requests,[1,2]);
    assert.deepEqual(payload.rows,[row(2)]);
    assert.equal(payload.checkedAt,now);
});
test('실제 빈 응답과 인증 오류 및 불완전한 응답을 구분한다',async()=>{
    const query=async changes=>collect('sample-key',now,async()=>Response.json({header:{resultCode:'00'},body:null,totalCount:0,pageNo:1,...changes}));
    assert.deepEqual((await query({})).rows,[]);
    await assert.rejects(query({header:{resultCode:'99'}}),/provider/);
    await assert.rejects(query({totalCount:2,body:[]}),/incomplete/);
    await assert.rejects(query({pageNo:2}),/invalid/);
    const response=await relay.fetch(new Request('https://example.org/alerts',{method:'POST',body:'invalid key'}));
    assert.equal(response.status,400);
    assert.equal(response.headers.get('Access-Control-Allow-Origin'),'*');
    assert.deepEqual(await response.json(),{error:'key'});
});
test('첫 조회는 최신 한 건을, 다음 조회는 새 문자만 시간순으로 전달한다',()=>{
    const first={checkedAt:now,rows:[row(2,'2026-12-12 00:02:00'),row(1),row(1),row(3,'2026-12-11 10:00:00')]};
    const initial=select(first,now,null);
    assert.equal(initial.deliver.length,1);assert.equal(initial.deliver[0].SN,2);
    assert.equal(select(first,now,initial.seen).deliver.length,0);
    const later=select({...first,rows:[row(5,'2026-12-12 00:04:00'),row(4),...first.rows]},now,initial.seen);
    assert.deepEqual(Array.from(later.deliver,item=>item.SN),[4,5]);
    assert.throws(()=>select(first,now+301000,[]),/stale/);
    assert.throws(()=>select({...first,rows:[row(1,'bad timestamp')]},now,[]),/invalid/);
});
test('개인 키는 필요한 서비스에만 적용하고 진단 내역에서는 인코딩된 값까지 숨긴다',async()=>{
    const app={window:{},document:{addEventListener(){}},localStorage:{getItem:()=>JSON.stringify({bus:'test%2Bfixture%3D',neis:'invalid url'})}};
    vm.runInNewContext(await readFile(new URL('../adk-api.js',import.meta.url),'utf8'),app);
    const keys=app.window.ADKApiKeys;
    assert.equal(keys.get('bus','default'),'test+fixture=');
    assert.equal(keys.get('neis','default'),'default');
    assert.equal(keys.get('weather','default'),'default');
    assert.doesNotMatch(keys.redact('test+fixture= test%2Bfixture%3D ?serviceKey=default&appid=other'),/fixture|default|other/);
});
