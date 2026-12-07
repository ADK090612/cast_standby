import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';

const html=await readFile(new URL('../adk-app.html',import.meta.url),'utf8');
const clamp=(n,a,b)=>Math.max(a,Math.min(b,n));
function source(start,end){const a=html.indexOf(start),b=html.indexOf(end,a+start.length);assert.ok(a>=0&&b>a);return html.slice(a,b);}
function snowContext(){
 let seed=37,clears=0,allocations=0;
 const drawing=new Proxy({globalAlpha:1,createLinearGradient:()=>({addColorStop(){}})}, {get:(value,key)=>key in value?value[key]:()=>{}});
 const context={clamp,rand:(a,b)=>{seed=(seed*1664525+1013904223)>>>0;return a+(b-a)*seed/4294967296;},
  snowPatches:[],snowClumps:[],snowBeds:new Map(),rain:[],flakes:[],beads:[],splashes:[],rainStreakGroups:[[],[]],rainImpactBatches:new Map(),
  width:1440,height:900,weatherLimits:{clumps:36},surfaceKey:s=>s.id,surfaceEffectContext:()=>drawing,
  surfaceTopAt:s=>s.y,surfaceRadius:()=>0,applyAirDrag(){},landSurface:()=>null,solarPhase:()=> 'night',
  removeWaterLens(){},document:{querySelectorAll:()=>[]},effectCtx:{clearRect(){clears++;}},pillCtx:{clearRect(){clears++;}},
  Float32Array:class extends Float32Array{constructor(...args){super(...args);allocations++;}}
 };
 vm.createContext(context);vm.runInContext(source('  function hasSnowDeposits(', '  function addBead(')+source('  function drawAccumulatedSnow(', '  function fadeWeatherFrame('),context);
 return {context,clears:()=>clears,allocations:()=>allocations};
}

test('snow particles melt monotonically at independent times without skipping on resume',()=>{
 const {context:c}=snowContext(),a={},b={};assert.equal(c.snowMeltOpacity(a,16,false),1);assert.equal(a.melt,undefined);
 c.snowMeltOpacity(a,0,true);c.snowMeltOpacity(b,0,true);assert.notEqual(a.melt.duration,b.melt.duration);
 assert.equal(c.snowMeltOpacity(a,60000,true),1,'A long hidden interval advances at most 100 ms');
 let oldA=1,oldB=1,different=false,partial=false;
 for(let i=0;i<150;i++){
  const nextA=c.snowMeltOpacity(a,100,true),nextB=c.snowMeltOpacity(b,100,true);
  assert.ok(nextA<=oldA&&nextB<=oldB);different||=Math.abs(nextA-nextB)>.05;partial||=nextA>0&&nextA<1;oldA=nextA;oldB=nextB;
 }
 assert.ok(different&&partial);assert.equal(oldA,0);assert.equal(oldB,0);
 assert.equal(c.snowMeltOpacity(a,16,false),0,'New snowfall must not resurrect a vanished particle');
});

test('snow beds melt per segment with one bounded buffer and keep their reduced depth on resnow',()=>{
 const {context:c,allocations}=snowContext(),bed={depth:new Float32Array([4,4,4,4,4,4])};
 c.updateSnowBedMelt(bed,0,true);const buffer=bed.melt.values,count=allocations();
 for(let i=0;i<65;i++)c.updateSnowBedMelt(bed,100,true);
 assert.equal(allocations(),count);assert.equal(bed.melt.values,buffer);
 assert.ok(new Set(bed.depth.map(n=>Math.round(n*100))).size>1);
 assert.ok([...bed.depth].every(n=>n>=0&&n<=4));
 const reduced=Array.from(bed.depth);c.updateSnowBedMelt(bed,100,false);assert.equal(bed.melt,null);assert.deepEqual(Array.from(bed.depth),reduced);
 for(let i=0;i<160;i++)c.updateSnowBedMelt(bed,100,true);
 assert.ok([...bed.depth].every(n=>n===0));
});

test('late falling snow rebases only its landing segment during melting',()=>{
 const {context:c}=snowContext(),surface={id:'card',x:0,y:100,w:32};
 const bed=c.addSnowDepth(surface,4,4);bed.depth.fill(4);
 for(let i=0;i<70;i++)c.updateSnowBedMelt(bed,100,true);
 const other=bed.depth[1],old=bed.depth[0];c.addSnowDepth(surface,4,.5);
 assert.ok(bed.depth[0]>old);assert.equal(bed.depth[1],other);
 c.updateSnowBedMelt(bed,100,true);assert.ok(bed.depth[0]>old);assert.ok(bed.depth[1]<=other);
 for(let i=0;i<180;i++)c.updateSnowBedMelt(bed,100,true);
 assert.ok([...bed.depth].every(n=>n===0));
});

test('precipitation cleanup preserves deposits until all sections fade then hard reset frees everything',()=>{
 const {context:c,clears}=snowContext(),surface={id:'card',x:50,y:100,w:320};
 const bed=c.addSnowDepth(surface,60,4);bed.depth.fill(4);
 for(let i=0;i<180;i++)c.snowPatches.push({x:60+i,y:99,r:2,edge:surface,age:0,surfaceKey:'card',vx:0,vy:0});
 for(let i=0;i<36;i++)c.snowClumps.push({x:60+i,y:100,r:2,age:0,source:'card',mass:2,vx:0,vy:0,rotation:0,spin:0});
 c.rain.push({});c.flakes.push({});c.clearAccumulatedWeather(true);
 assert.equal(clears(),0);assert.ok(c.hasSnowDeposits());assert.equal(c.rain.length+c.flakes.length,0);
 const counts=[];for(let i=0;i<1000;i++){c.drawAccumulatedSnow({x:0},0,1);if(i%100===0)counts.push(c.snowPatches.length+c.snowClumps.length);}
 assert.ok(counts.some(n=>n>0&&n<216),'Objects should disappear in batches rather than all together');
 assert.equal(c.hasSnowDeposits(),false);assert.equal(c.snowBeds.size,0);
 c.clearAccumulatedWeather();assert.equal(clears(),2);
 c.addSnowDepth(surface,60,1);c.clearAccumulatedWeather();assert.equal(c.snowBeds.size,0);
});

test('star visibility follows twilight continuously and fades gradually across interrupted transitions',()=>{
 let altitude=-4;const c={clamp,visualHour:()=>20,solarAltitude:()=>altitude};vm.createContext(c);
 vm.runInContext(source('  function starVisibilityTarget(', '  function drawNight('),c);
 const samples=[];for(altitude=-4;altitude>=-14;altitude-=.1)samples.push(c.starVisibilityTarget());
 for(let i=1;i<samples.length;i++)assert.ok(samples[i]>=samples[i-1]&&samples[i]-samples[i-1]<.016);
 let value=0;for(let i=0;i<40;i++)value=c.smoothStarVisibility(value,1,100);
 assert.ok(value>.63&&value<.64);const visible=value;
 assert.equal(c.smoothStarVisibility(value,0,0),visible);
 assert.ok(c.smoothStarVisibility(value,0,60000)>.6,'Hidden time must not skip the fade');
 for(let i=0;i<400;i++)value=c.smoothStarVisibility(value,0,100);assert.equal(value,0);
});

test('night moon has a sky-colored shade and a rotated bright limb with a projected elliptical terminator',()=>{
 const paths=[],rotations=[],ctx={globalAlpha:1,save(){},restore(){},translate(){},rotate(angle){rotations.push(angle);},beginPath(){},arc(...args){paths.push(['arc',...args]);},ellipse(...args){paths.push(['ellipse',...args]);},lineTo(){},closePath(){},fill(){paths.push(['fill',this.fillStyle]);}};
 const c={clamp,celestialCtx:ctx,moonShadowColor:()=> '#152641'};vm.createContext(c);vm.runInContext(source('  function drawMoonDisc(', '  function drawCelestial('),c);
 c.drawMoonDisc(10,20,8,.25,Math.PI/3);
 assert.deepEqual(rotations,[Math.PI/3]);assert.deepEqual(paths.filter(p=>p[0]==='fill').map(p=>p[1]),['#152641','#f5f6f8']);
 assert.equal(paths.find(p=>p[0]==='ellipse')[3],4);
 paths.length=0;c.drawMoonDisc(10,20,8,.75,0,true);assert.ok(!paths.some(p=>p[0]==='fill'&&p[1]==='#152641'));
 assert.equal(ctx.globalAlpha,.48);
});

test('the shaded Moon samples the visible sky gradients and brightness without pixel readbacks',()=>{
 const c={clamp,width:1440,height:900,skyAppearance:{current:[10,20,30,30,40,50,50,60,70,100,150,200,.2,.8]}};vm.createContext(c);
 vm.runInContext(source('  function moonShadowColor(', '  function drawMoonDisc('),c);
 assert.equal(c.moonShadowColor(0,0),'#081018');
 assert.equal(c.moonShadowColor(720,378),'#283645');
 assert.equal(c.moonShadowColor(0,900),'#283038');
 const before=c.moonShadowColor(720,378);c.skyAppearance.current[13]=.4;
 assert.notEqual(c.moonShadowColor(720,378),before);
 c.skyAppearance.current[0]=200;assert.notEqual(c.moonShadowColor(0,0),'#081018');
});

test('Moon daylight appearance eases through sunrise, retargets from the visible tone and pauses safely',()=>{
 const c={clamp};vm.createContext(c);vm.runInContext(source('  const moonAppearance=', '  function drawMoonDisc(')+';globalThis.appearance=moonAppearance;',c);
 assert.equal(c.smoothMoonDaylight(-18,1000),0);
 const first=c.smoothMoonDaylight(30,1100);assert.ok(first>0&&first<.06);
 const retarget=c.smoothMoonDaylight(-18,1200);assert.ok(retarget>0&&retarget<first);
 c.appearance.lastAt=0;assert.equal(c.smoothMoonDaylight(30,60000),retarget);
 for(let now=60100;now<80100;now+=100)c.smoothMoonDaylight(30,now);assert.equal(c.appearance.daylight,1);
 const before=c.smoothMoonDaylight(-.00001,80100),after=c.smoothMoonDaylight(.00001,80200);assert.ok(Math.abs(after-before)<.03);
});

test('clock formatters are reused within a fixed bound and retain locale, zone and date rollover',()=>{
 let created=0;
 const c={Map,Intl:{DateTimeFormat:class extends Intl.DateTimeFormat{constructor(...args){super(...args);created++;}}},readClockPreferences:()=>({dateFormat:'ko'})};vm.createContext(c);
 vm.runInContext(source('        const clockDateFormatters=', '        clockFontSelect?.addEventListener(')+';globalThis.cache=clockDateFormatters;',c);
 const date=new Date('2026-11-29T16:01:02Z');
 for(let i=0;i<120;i++)assert.equal(c.formatClockDate(date,'ko','Asia/Seoul'),'2026년 11월 30일');
 assert.equal(created,1);assert.equal(c.formatClockDate(date,'ko','UTC'),'2026년 11월 29일');
 assert.equal(c.formatClockDate(date,'us','America/New_York'),new Intl.DateTimeFormat('en-US',{month:'2-digit',day:'2-digit',year:'numeric',timeZone:'America/New_York'}).format(date));
 for(let i=0;i<40;i++)c.clockDateFormatter('en-GB',{year:'numeric',timeZone:'UTC',minimumIntegerDigits:i});
 assert.ok(c.cache.size<=16);
});

test('leaving weather releases star/snow backing stores and cloud fallback working memory',()=>{
 const star={width:480,height:48},snow={width:480,height:320};
 const c={cachedStarAtlas:{canvas:star},snowAtlas:snow,snowAtlasKey:'night',createCloudSprite:Object.assign(()=>{},{scratch:{field:new Float32Array(1000)}}),cloudBillowStamp:Object.assign(()=>{},{cache:new Map([['color',new Uint8Array(4096)]])}),createCloudOcclusionMask:()=>{}};
 vm.createContext(c);vm.runInContext(source('  function releaseWeatherAtlases(', '  function starVisibilityTarget('),c);
 c.releaseWeatherAtlases();assert.equal(star.width+star.height+snow.width+snow.height,0);
 assert.equal(c.cachedStarAtlas,null);assert.equal(c.snowAtlas,null);assert.equal(c.snowAtlasKey,'');
 assert.equal(c.createCloudSprite.scratch,null);assert.equal(c.cloudBillowStamp.cache.size,0);
 c.releaseWeatherAtlases();
});

test('clock ticks skip identical DOM writes while seconds, date and preference changes remain visible',()=>{
 let now=new Date('2026-11-29T23:59:58+09:00'),format='hms',writes=0,visibilityWrites=0,styleWrites=0,transitTicks=0;
 const element=()=>{let text='',hidden=false;const values=new Map(),priorities=new Map();return {get hidden(){return hidden;},set hidden(v){hidden=v;visibilityWrites++;},style:{getPropertyValue:k=>values.get(k)||'',getPropertyPriority:k=>priorities.get(k)||'',setProperty(k,v,p=''){values.set(k,v);priorities.set(k,p);styleWrites++;},removeProperty(k){values.delete(k);priorities.delete(k);styleWrites++;}},get textContent(){return text;},set textContent(value){text=value;writes++;}};};
 const elements=Object.fromEntries(['simple-weather-clock','simple-weather-time','simple-weather-date','weather-modern-time','weather-modern-seconds','weather-modern-date'].map(id=>[id,element()]));
 const times=[element(),element()],dates=[element(),element()];
 const c={Map,Intl,window:{ADKTransit:{tick(){transitTicks++;}}},prunePastSchedules(){},getDeveloperNow:()=>now,developerTimeZone:'Asia/Seoul',getComputedStyle:()=>({display:'none'}),
  readClockPreferences:()=>({timeFormat:format,dateFormat:'ko'}),timeElement:element(),dateElement:element(),auxTimeElems:()=>times,auxDateElems:()=>dates,updateSimpleSchedulePills(){},document:{documentElement:{dataset:{weatherDesign:'default'}},getElementById:id=>elements[id]}};
 vm.createContext(c);vm.runInContext(source('        const clockDateFormatters=', '        clockFontSelect?.addEventListener(')+source('        function updateTime() {','        function toggleCardBlur('),c);
 c.updateTime();const original=c.dateElement.textContent;writes=0;c.updateTime();assert.equal(writes,0);
 now=new Date(now.getTime()+1000);c.updateTime();assert.ok(writes>0);assert.equal(c.dateElement.textContent,original);
 now=new Date(now.getTime()+1000);c.updateTime();assert.equal(c.dateElement.textContent,'2026년 11월 30일');
 format='hm';c.updateTime();assert.equal(c.timeElement.textContent,now.toLocaleTimeString('ko-KR',{hour:'2-digit',minute:'2-digit',hour12:false,timeZone:'Asia/Seoul'}));
 c.document.documentElement.dataset.weatherDesign='simple';c.updateTime();assert.equal(elements['simple-weather-time'].textContent,now.toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit',hour12:false,timeZone:'Asia/Seoul'}));
 visibilityWrites=styleWrites=transitTicks=0;for(let i=0;i<60;i++)c.updateTime();assert.equal(visibilityWrites,0,'unchanged hidden attributes must not trigger glass observers every second');assert.equal(styleWrites,0);assert.equal(transitTicks,60,'transit countdown must keep ticking when clock DOM writes are skipped');
 c.window.__dashboardWeatherDisplayDate=()=>new Date('2026-12-07T00:00+09:00');c.updateTime();assert.equal(elements['simple-weather-date'].textContent,'2026년 12월 07일');
 c.window.__dashboardWeatherDisplayDate=()=>null;c.updateTime();assert.equal(elements['simple-weather-date'].textContent,'2026년 11월 30일');
});

test('broadcast polling avoids unchanged storage writes while a due event is saved and queued once',()=>{
 const fixed=new Date(2026,10,30,10,0,30),date=[fixed.getFullYear(),String(fixed.getMonth()+1).padStart(2,'0'),String(fixed.getDate()).padStart(2,'0')].join('-');
 let stored=JSON.stringify({date,events:['past-event']}),writes=0,queued=0;
 const c={Date:class extends Date{constructor(...args){super(...(args.length?args:[fixed.getTime()]));}},localStorage:{getItem:()=>stored,setItem(key,value){stored=value;writes++;}},bellTimeValue:v=>/^\d\d:\d\d$/.test(v),bellSchedule:{days:[],periods:[],grades:[],lunch:{}},broadcastMessages:[],saveBroadcastMessages(){},renderBroadcastMessages(){},timelineRank:()=>0,queueBroadcastMessage(){queued++;}};
 vm.createContext(c);vm.runInContext(source('        function eventForTime(', '        function renderBroadcastMessages('),c);
 for(let i=0;i<60;i++)c.scanBroadcastSchedules();assert.equal(writes,0);
 c.bellSchedule.days=[fixed.getDay()];c.bellSchedule.periods=[{number:1,start:'10:00',end:'10:50',startEvent:{enabled:true}}];
 c.scanBroadcastSchedules();assert.equal(writes,1);assert.equal(queued,1);
 for(let i=0;i<60;i++)c.scanBroadcastSchedules();assert.equal(writes,1);assert.equal(queued,1);
});
