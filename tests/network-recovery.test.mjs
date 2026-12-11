import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';

const html=await readFile(new URL('../adk-app.html',import.meta.url),'utf8');
function source(start,end){const from=html.indexOf(start),to=html.indexOf(end,from+start.length);assert.ok(from>=0&&to>from,start);return html.slice(from,to);}
const recoverySource=source('        const regionDataRequests =','        function showInitialLoading(');
function eventWindow(){
  const handlers=new Map(),events=[];
  return {events,addEventListener(type,listener){if(!handlers.has(type))handlers.set(type,[]);handlers.get(type).push(listener);},
    dispatchEvent(event){events.push(event.type);for(const listener of handlers.get(event.type)||[])listener(event);return true;},
    fire(type){return Promise.all((handlers.get(type)||[]).map(listener=>listener({type})));}};
}
function recoveryContext({online=false,meal=async()=>{},weather=async()=>{}}={}){
  const window=eventWindow(),context={window,navigator:{onLine:online},Event,AbortController,fetchTodayMeal:meal,fetchManchon3DongWeather:weather};
  vm.createContext(context);vm.runInContext(recoverySource,context);context.setupOnlineDataRefresh();return context;
}

test('offline startup and subsequent reconnects refresh meal and weather once per transition',async()=>{
  const calls=[];const c=recoveryContext({meal:async options=>{calls.push(['meal',options.force]);throw Error('meal unavailable');},weather:async options=>calls.push(['weather',options.force])});
  c.navigator.onLine=true;await c.window.fire('online');
  assert.deepEqual(calls,[['meal',true],['weather',true]]);assert.deepEqual(c.window.events,['standby-network-restored']);
  await c.window.fire('online');assert.equal(calls.length,2);
  c.navigator.onLine=false;await c.window.fire('offline');await c.window.fire('online');assert.equal(calls.length,2);
  c.navigator.onLine=true;await c.window.fire('online');assert.equal(calls.length,4);
});

test('online startup does not add a refresh until an actual offline-to-online transition',async()=>{
  let count=0;const c=recoveryContext({online:true,meal:async()=>count++,weather:async()=>count++});
  await c.window.fire('online');assert.equal(count,0);
  c.navigator.onLine=false;await c.window.fire('offline');c.navigator.onLine=true;await c.window.fire('online');assert.equal(count,2);
});

test('repeated online events do not duplicate a recovery that is still running',async()=>{
  let resolve,count=0;const pending=new Promise(done=>{resolve=done;});
  const c=recoveryContext({meal:()=>{count++;return pending;},weather:()=>{count++;return pending;}});
  c.navigator.onLine=true;const recovery=c.window.fire('online');await c.window.fire('online');assert.equal(count,2);
  resolve();await recovery;
});

test('recovery replaces an old request while periodic calls share the replacement',async()=>{
  const c={AbortController,withRegionLoading:async(_id,_message,request)=>request()};vm.createContext(c);vm.runInContext(recoverySource,c);
  const signals=[],complete=[];
  const request=signal=>new Promise((resolve,reject)=>{signals.push(signal);complete.push(resolve);signal.addEventListener('abort',()=>reject(signal.reason),{once:true});});
  const old=c.fetchRegionData('meal','loading',request);
  assert.equal(c.fetchRegionData('meal','loading',request),old);assert.equal(signals.length,1);
  const aborted=assert.rejects(old,{name:'AbortError'}),fresh=c.fetchRegionData('meal','loading',request,true);
  await aborted;assert.equal(signals[0].aborted,true);assert.equal(signals.length,2);
  assert.equal(c.fetchRegionData('meal','loading',request),fresh,'Old cleanup must not remove the replacement');
  complete[1]();await fresh;
  const next=c.fetchRegionData('meal','loading',request);assert.equal(signals.length,3);complete[2]();await next;
});

test('an obsolete meal response cannot replace the meal fetched after reconnecting',async()=>{
  const rendered=[],errors=[],requests=[];let finishOld;
  const oldResponse=new Promise(resolve=>{finishOld=resolve;});
  const meal=label=>({mealServiceDietInfo:[{}, {row:[{MMEAL_SC_CODE:'2',DDISH_NM:label,CAL_INFO:'700 kcal'}]}]});
  const c={window:{},document:{getElementById:()=>({})},developerMealOverride:null,localStorage:{getItem:()=>null},getDeveloperNow:()=>new Date('2026-11-30T12:00:00+09:00'),NEIS_API_KEY:'',
    fetch:async(url,options)=>{requests.push({url,options});return requests.length===1?oldResponse:new Response(JSON.stringify(meal('새 메뉴')));},
    renderMealData:value=>rendered.push(value),renderMealMessage:value=>errors.push(value),console:{error:()=>errors.push('log')}};
  vm.createContext(c);vm.runInContext(source('        async function fetchTodayMealRequest(','        function fetchTodayMeal('),c);
  const controller=new AbortController(),old=c.fetchTodayMealRequest(controller.signal);controller.abort();
  await c.fetchTodayMealRequest(new AbortController().signal);finishOld(new Response(JSON.stringify(meal('이전 메뉴'))));await old;
  assert.equal(rendered.length,1);assert.deepEqual(Array.from(rendered[0].items),['새 메뉴']);assert.equal(errors.length,0);
  assert.ok(requests.every(request=>request.options.cache==='no-store'));assert.ok(requests[1].url.includes('MLSV_YMD=20261130'));
});

test('school or manual refresh replaces pending data while scheduled refreshes reuse it',async()=>{
  const requests=[],complete=[],request=signal=>new Promise((resolve,reject)=>{requests.push(signal);complete.push(resolve);signal.addEventListener('abort',()=>reject(signal.reason),{once:true});});
  const c={AbortController,withRegionLoading:async(_id,_message,action)=>action(),fetchTodayMealRequest:request,fetchManchon3DongWeatherRequest:request};
  vm.createContext(c);vm.runInContext(recoverySource+source('        function fetchTodayMeal(','        async function fetchApiSchedulesRequest(')+source('        function fetchManchon3DongWeather(','        const temperatureColorStops'),c);
  for(const name of ['fetchTodayMeal','fetchManchon3DongWeather']){
    const old=c[name](),aborted=assert.rejects(old,{name:'AbortError'}),current=c[name]();
    await aborted;assert.equal(c[name]({force:false}),current);assert.equal(requests.at(-2).aborted,true);
    complete.at(-1)();await current;
  }
  assert.equal(requests.length,4);
});

test('an obsolete card weather lookup stops before requesting or rendering old weather',async()=>{
  let finishOld;const oldResponse=new Promise(resolve=>{finishOld=resolve;}),requests=[],rendered=[];
  const geo=[{lat:35.8,lon:128.6,name:'Daegu'}],c={window:{},weatherCard:{innerHTML:'initial'},developerWeatherOverride:null,OPENWEATHER_API_KEY:'fixture',
    fetch:async(url,options)=>{requests.push({url,options});if(requests.length===1)return oldResponse;return new Response(JSON.stringify(url.includes('/geo/')?geo:{cod:200,main:{temp:18}}));},renderWeather:value=>rendered.push(value)};
  vm.createContext(c);vm.runInContext(source('        async function fetchManchon3DongWeatherRequest(','        function fetchManchon3DongWeather('),c);
  const controller=new AbortController(),old=c.fetchManchon3DongWeatherRequest(controller.signal);controller.abort();
  await c.fetchManchon3DongWeatherRequest(new AbortController().signal);finishOld(new Response(JSON.stringify(geo)));await old;
  assert.equal(requests.length,3);assert.equal(rendered.length,1);assert.equal(c.weatherCard.innerHTML,'initial');
  assert.ok(requests.every(request=>request.options.cache==='no-store'));
});

test('live weather recovers its API and timer without changing manual weather or inactive themes',()=>{
  let fetches=0,intervals=0;
  const c={state:{mode:'live'},document:{documentElement:{dataset:{theme:'weather'}}},weatherFetchIntervalId:0,
    fetchWeather:()=>fetches++,window:{setInterval:()=>{intervals++;return intervals;},clearInterval(){}}};
  vm.createContext(c);vm.runInContext(source('  function startWeatherDataRefresh(','  function releaseWeatherResources('),c);
  c.refreshWeatherAfterReconnect();c.refreshWeatherAfterReconnect();assert.equal(fetches,2);assert.equal(intervals,1);
  c.state.mode='manual';c.refreshWeatherAfterReconnect();assert.equal(fetches,2);
  c.state.mode='live';c.document.documentElement.dataset.theme='dark';c.refreshWeatherAfterReconnect();assert.equal(fetches,2);
});
