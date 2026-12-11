import test from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';import {readFile} from 'node:fs/promises';
const html=await readFile(new URL('../adk-app.html',import.meta.url),'utf8'),start=html.indexOf('        async function fetchApiSchedulesRequest('),source=html.slice(start,html.indexOf('        function getCombinedSchedules()',start));
const row=(date,event)=>({AA_YMD:date,EVENT_NM:event});
const page=(rows,total)=>({SchoolSchedule:[{head:[...(total===undefined?[]:[{list_total_count:total}]),{RESULT:{CODE:'INFO-000'}}]},{row:rows}]});
function harness(responses){
 const requests=[],reports=[],old=[{date:'2026.12.20',event:'보존 일정'}];let renders=0;
 const c={URLSearchParams,Date,developerScheduleOverride:null,apiSchedules:old,NEIS_API_KEY:'fixture',getDeveloperNow:()=>new Date(2026,11,11),localStorage:{getItem:key=>key==='apiDdays'?'["2026.12.31-연말 행사"]':null},calcDdayDiffDays:date=>Math.floor((Date.UTC(...date.split('.').map((n,i)=>Number(n)-(i===1?1:0)))-Date.UTC(2026,11,11))/86400000),window:{ADKServiceStatus:{report:(...args)=>reports.push(args)}},renderDisplaySchedules:()=>renders++,renderModalSchedules:()=>renders++,console:{error(){}},fetch:async(url,options)=>{requests.push({url:new URL(url),options});const value=responses[requests.length-1];if(value instanceof Error)throw value;return {ok:true,json:async()=>value};}};
 vm.runInNewContext(source,c);return {c,requests,reports,old,get renders(){return renders;}};
}
test('schedule loading requests through next December and consumes every NEIS page before committing',async()=>{
 const h=harness([page(Array.from({length:1000},(_,i)=>row('20261212','행사 '+i)),1003),page([row('20270101','내년 시작'),row('20271231','내년 마지막'),row('20280101','범위 밖')],1003)]);
 await h.c.fetchApiSchedulesRequest(new AbortController().signal);assert.equal(h.requests.length,2);
 for(const [i,r] of h.requests.entries()){assert.equal(r.url.searchParams.get('AA_FROM_YMD'),'20261201');assert.equal(r.url.searchParams.get('AA_TO_YMD'),'20271231');assert.equal(r.url.searchParams.get('pIndex'),String(i+1));assert.equal(r.url.searchParams.get('pSize'),'1000');assert.equal(r.options.cache,'no-store');}
 assert.equal(h.c.apiSchedules.length,1002);assert.equal(h.c.apiSchedules.at(-1).date,'2027.12.31');assert.equal(h.reports.at(-1)[1],true);assert.equal(h.renders,2);
});
test('duplicate grade rows and interleaved events merge into independent spans across New Year',async()=>{
 const h=harness([page([row('20261231','연말 행사'),row('20261231','다른 행사'),row('20261231','연말 행사'),row('20270101','다른 행사'),row('20270101','연말 행사'),row('20270103','연말 행사'),row('20270104','토요휴업일')],7)]);
 await h.c.fetchApiSchedulesRequest();assert.equal(h.c.apiSchedules.length,3);const merged=h.c.apiSchedules.find(item=>item.event==='연말 행사'&&item.date==='2026.12.31');assert.equal(merged.endDate,'2027.01.01');assert.equal(merged.dday,true);assert.equal(h.c.apiSchedules.find(item=>item.event==='다른 행사').endDate,'2027.01.01');
});
test('failure on a later page preserves the last complete schedule and reports the failure',async()=>{
 const h=harness([page(Array.from({length:1000},(_,i)=>row('20261212','행사 '+i)),1001),new Error('offline')]);await h.c.fetchApiSchedulesRequest();assert.equal(h.c.apiSchedules,h.old);assert.equal(h.reports.at(-1)[1],false);
});
test('cancellation discards an obsolete response without rendering or changing connection status',async()=>{
 const h=harness([]),controller=new AbortController();h.c.fetch=async()=>{controller.abort();return {ok:true,json:async()=>page([row('20270101','오래된 조회')],1)};};await h.c.fetchApiSchedulesRequest(controller.signal);assert.equal(h.c.apiSchedules,h.old);assert.equal(h.reports.length,0);assert.equal(h.renders,0);
});
test('INFO-200 clears a valid empty schedule, while malformed or repeated pages retain the previous data',async()=>{
 const empty=harness([{RESULT:{CODE:'INFO-200'}}]);await empty.c.fetchApiSchedulesRequest();assert.equal(empty.c.apiSchedules.length,0);assert.equal(empty.reports[0][1],true);
 const rows=Array.from({length:1000},(_,i)=>row('20261212','행사 '+i));const repeat=harness([page(rows,2000),page(rows,2000)]);await repeat.c.fetchApiSchedulesRequest();assert.equal(repeat.requests.length,2);assert.equal(repeat.c.apiSchedules,repeat.old);assert.equal(repeat.reports.at(-1)[1],false);
 const invalid=harness([{RESULT:{CODE:'ERROR-300'}}]);await invalid.c.fetchApiSchedulesRequest();assert.equal(invalid.c.apiSchedules,invalid.old);
});
test('missing total count continues full pages until the valid end-of-data response',async()=>{
 const h=harness([page(Array.from({length:1000},(_,i)=>row('20261212','행사 '+i))),{RESULT:{CODE:'INFO-200'}}]);await h.c.fetchApiSchedulesRequest();assert.equal(h.requests.length,2);assert.equal(h.c.apiSchedules.length,1000);
});
