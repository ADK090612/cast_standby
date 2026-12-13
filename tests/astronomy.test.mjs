import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),scene=require('../adk-astronomy.js'),A=require('../adk-assets/astronomy-engine-2.1.19.min.js');
const fixtures=JSON.parse(await readFile(new URL('./fixtures/jpl-sun-moon.json',import.meta.url),'utf8'));
const RAD=Math.PI/180;
const distance=(a,b)=>{const x=a.altitude*RAD,y=b.altitude*RAD,d=(a.azimuth-b.azimuth)*RAD;return Math.acos(Math.max(-1,Math.min(1,Math.sin(x)*Math.sin(y)+Math.cos(x)*Math.cos(y)*Math.cos(d))))/RAD;};
for(const sample of fixtures.samples)test(`JPL ${sample.site} ${sample.body} ${sample.date}`,()=>{
 const actual=scene.create().positions(new Date(sample.date),sample.lat,sample.lon)[sample.body.toLowerCase()];
 assert.ok(distance(actual,sample)<.02,`Angular error ${distance(actual,sample)} degrees`);
 if(sample.body==='Moon')assert.ok(Math.abs(sample.illumination-actual.illumination)<.0002);
});

test('five-minute ephemeris interpolation remains accurate between samples and across RA wrap',()=>{
 const model=scene.create(),observer=new A.Observer(35.8714,128.6014,0),start=Date.parse('2026-12-20T00:00Z');
 for(let minute=0;minute<2880;minute+=17){
  const date=new Date(start+minute*60000+17321),actual=model.positions(date,observer.latitude,observer.longitude);
  for(const body of ['Sun','Moon']){
   const eq=A.Equator(body,date,observer,true,true),h=A.Horizon(date,observer,eq.ra,eq.dec);
   assert.ok(distance(actual[body.toLowerCase()],h)<.0003);
  }
 }
});

test('cached ephemerides preserve smooth motion without expensive per-frame body calculations',()=>{
 const model=scene.create(),start=Date.parse('2026-11-30T03:01Z');let previous;
 for(let ms=0;ms<10000;ms+=16){
  const result=model.positions(new Date(start+ms),35.8714,128.6014),point=scene.project(result.moon,1440,900);
  if(previous)assert.ok(Math.hypot(point.x-previous.x,point.y-previous.y)<.01);previous=point;
 }
 assert.equal(model.stats().ephemerides,2);assert.ok(model.stats().ephemerisEntries<=6);
 for(let i=0;i<50;i++)model.positions(new Date(start+i*3600000),35.8714,128.6014);
 assert.ok(model.stats().ephemerisEntries<=6);model.clear();assert.equal(model.stats().ephemerisEntries,0);
});

test('solar rise/set and noon are date/location specific and support polar day/night',()=>{
 const model=scene.create();
 const summer=model.solarDay(new Date('2026-06-21T03:00Z'),35.8714,128.6014,'Asia/Seoul'),winter=model.solarDay(new Date('2026-12-21T03:00Z'),35.8714,128.6014,'Asia/Seoul');
 assert.ok(summer.set-summer.rise>winter.set-winter.rise+4*3600000);
 const sun=model.positions(summer.transit,35.8714,128.6014).sun;assert.ok(sun.altitude>75&&sun.altitude<80);
 const polarSummer=model.solarDay(new Date('2026-06-21T12:00Z'),69.6492,18.9553,'Europe/Oslo');
 const polarWinter=model.solarDay(new Date('2026-12-21T12:00Z'),69.6492,18.9553,'Europe/Oslo');
 assert.equal(polarSummer.rise,null);assert.equal(polarSummer.set,null);assert.equal(polarWinter.rise,null);assert.equal(polarWinter.set,null);
});

test('timeline starts at the current civil date and advances one virtual date per complete cycle',()=>{
 const model=scene.create(),startedAt=Date.parse('2026-11-30T11:00Z'),options={lat:35.8714,lon:128.6014,timeZone:'Asia/Seoul',time:'timeline',duration:120,startedAt,now:startedAt};
 const midnight=model.localDate(2026,11,30,0,'Asia/Seoul');
 assert.equal(model.sceneDate(options).getTime(),midnight.getTime());
 const next=model.sceneDate({...options,now:startedAt+120*60000});assert.equal(next.getTime()-midnight.getTime(),86400000);
 assert.equal(model.parts(next,'Asia/Seoul').day,1);assert.equal(model.parts(next,'Asia/Seoul').month,12);
 const actual=model.sceneDate({...options,time:'auto',mode:'manual',reflectTime:true});assert.equal(actual.getTime(),startedAt);
 const moonToday=model.positions(midnight,options.lat,options.lon).moon,moonTomorrow=model.positions(next,options.lat,options.lon).moon;
 assert.ok(Math.abs(moonToday.phase-moonTomorrow.phase)>10);
});

test('provider time offset and elapsed time are independent of the browser timezone',()=>{
 const model=scene.create(),now=Date.parse('2026-11-30T03:05Z'),options={lat:35.8714,lon:128.6014,timeZone:'Asia/Seoul',time:'auto',mode:'live',reflectTime:true,weatherTime:'2026-11-30T12:00',weatherFetchedAt:now-300000,utcOffsetSeconds:32400,now};
 assert.equal(model.sceneDate(options).toISOString(),'2026-11-30T03:05:00.000Z');
 assert.equal(model.sceneDate({...options,weatherTime:'2026-11-30T03:00:00Z'}).toISOString(),'2026-11-30T03:05:00.000Z');
 assert.equal(model.sceneDate({...options,utcOffsetSeconds:null}).toISOString(),'2026-11-30T03:05:00.000Z');
 assert.equal(model.sceneDate({...options,developerDate:new Date('2027-01-01T00:00Z')}).toISOString(),'2027-01-01T00:00:00.000Z');
});

test('civil date conversion respects UTC day boundaries and daylight saving transitions',()=>{
 const model=scene.create();
 assert.equal(model.localDate(2026,11,30,0,'Asia/Seoul').toISOString(),'2026-11-29T15:00:00.000Z');
 const day=model.solarDay(new Date('2026-03-08T12:00Z'),40.7128,-74.006,'America/New_York');assert.equal(day.end-day.start,23*3600000);
 assert.equal(model.hour(new Date('2026-11-30T15:30Z'),'Asia/Seoul'),.5);
 const startedAt=Date.parse('2026-03-08T10:00Z'),options={lat:40.7128,lon:-74.006,timeZone:'America/New_York',time:'timeline',duration:1,startedAt,now:startedAt+60000};
 const next=model.sceneDate(options);assert.equal(next.toISOString(),'2026-03-09T04:00:00.000Z');assert.equal(model.hour(next,options.timeZone),0);
 const yearEnd=Date.parse('2026-12-31T03:00Z'),newYear=model.sceneDate({...options,timeZone:'Asia/Seoul',startedAt:yearEnd,now:yearEnd+120000});
 assert.equal(newYear.toISOString(),'2027-01-01T15:00:00.000Z');
});

test('new/full phases follow the Sun-Moon geometry and daytime Moon is allowed',()=>{
 const model=scene.create(),full=model.positions(new Date('2026-11-24T15:00Z'),35.8714,128.6014),fresh=model.positions(new Date('2026-11-09T07:00Z'),35.8714,128.6014);
 assert.ok(full.moon.illumination>.995);assert.ok(fresh.moon.illumination<.005);
 const daytime=model.positions(new Date('2026-11-30T00:00Z'),35.8714,128.6014);assert.ok(daytime.sun.altitude>0&&daytime.moon.altitude>0);
});

test('the star plate keeps a fixed pole and follows sidereal date with one shared rotation',()=>{
 const model=scene.create(),lat=35.8714,lon=128.6014,date=new Date('2026-11-30T15:00Z');
 const frame=model.starDiscFrame(date,lat,lon,0,1440,900),later=model.starDiscFrame(new Date(date.getTime()+86400000),lat,lon,0,1440,900);
 assert.ok(Math.abs(((later.siderealHours-frame.siderealHours+24)%24)-.06571)<.0001);
 assert.notEqual(frame.angle,later.angle);assert.equal(frame.pole.apparentAltitude,lat);
 assert.equal(frame.centerX,later.centerX);assert.equal(frame.centerY,later.centerY);
 assert.equal(model.starDiscFrame(date,-33.8,151.2,0,1440,900).pole.azimuth,180);
 const extra=model.starDiscFrame(date,lat,lon,.5,1440,900);
 assert.ok(Math.abs(Math.cos(extra.angle-frame.angle)-Math.cos(.5))<1e-12);
 assert.ok(Math.abs(frame.cos*frame.cos+frame.sin*frame.sin-1)<1e-12);
});

test('the circular plate covers every viewport corner with room for star halos',()=>{
 for(const [width,height] of [[1440,900],[3840,2160],[390,844],[1920,480]])for(const lat of [-90,-35,0,35,90]){
  const disc=scene.starDiscGeometry(width,height,lat);
  for(const x of [0,width])for(const y of [0,height])assert.ok(Math.hypot(x-disc.centerX,y-disc.centerY)<=disc.radius-7.999999);
 }
});

test('panorama uses physical azimuth/altitude with a common horizon and a periodic seam',()=>{
 const model=scene.create();
 for(const azimuth of [0,90,180,270,360])assert.equal(scene.project({azimuth,apparentAltitude:0},1440,900).y,378);
 const east=scene.project({azimuth:90,apparentAltitude:10},1440,900),west=scene.project({azimuth:270,apparentAltitude:10},1440,900);assert.ok(east.x<720&&west.x>720);
 const a=scene.project({azimuth:359.999,apparentAltitude:10},1440,900),b=scene.project({azimuth:.001,apparentAltitude:10},1440,900);assert.ok(1440-Math.abs(a.x-b.x)<.03);
 for(const date of ['2026-11-30T00:00Z','2026-11-30T15:00Z']){
  const {sun,moon}=model.positions(new Date(date),35.8714,128.6014),dot=sun.east*moon.east+sun.north*moon.north+sun.up*moon.up;
  const angle=scene.lightDirection(moon,1440,900);assert.ok(Number.isFinite(angle));assert.ok(Math.abs(moon.lightEast-(sun.east-dot*moon.east))<1e-12);
 }
});

test('manual phase previews select the same physical daily events without overriding developer time',()=>{
 const model=scene.create(),options={lat:35.8714,lon:128.6014,timeZone:'Asia/Seoul',time:'sunset',mode:'manual',reflectTime:true,now:Date.parse('2026-11-30T03:00Z')};
 const daily=model.solarDay(new Date(options.now),options.lat,options.lon,options.timeZone);
 assert.equal(model.sceneDate(options).getTime(),daily.set.getTime()-.12*3600000);
 const developerDate=new Date('2026-06-21T03:00Z');assert.equal(model.sceneDate({...options,developerDate}).getTime(),developerDate.getTime());
 assert.equal(model.sceneDate({...options,time:'timeline',overridePhase:'sunset'}).getTime(),daily.set.getTime()-.12*3600000);
});

test('weather time reuse keeps milliseconds and invalidates by second, zone, offset and reading',t=>{
 const model=scene.create(),format=t.mock.method(Intl.DateTimeFormat.prototype,'formatToParts');
 const date=new Date('2026-12-13T14:59:59.000Z'),zone='Asia/Seoul';
 for(let ms=0;ms<1000;ms+=10){
  date.setUTCMilliseconds(ms);
  assert.equal(model.hour(date,zone),23+59/60+59/3600+ms/3600000);
 }
 assert.equal(format.mock.callCount(),1);
 model.parts(date,zone).hour=0;
 assert.equal(model.parts(date,zone).hour,23);
 assert.equal(model.parts(date,'UTC').hour,14);
 date.setUTCMilliseconds(1000);
 assert.equal(model.parts(date,zone).hour,0);
 assert.equal(model.parts(date,zone).day,14);
 const options={mode:'live',time:'auto',reflectTime:true,timeZone:zone,weatherTime:'2026-12-13T23:00',utcOffsetSeconds:32400,weatherFetchedAt:1000,now:1234};
 const parse=t.mock.method(Date,'parse');
 const stamp=model.sceneDate(options).getTime();
 assert.equal(model.sceneDate({...options,now:1999}).getTime(),stamp+765);
 assert.equal(parse.mock.callCount(),1);
 assert.equal(model.sceneDate({...options,utcOffsetSeconds:28800}).getTime(),stamp+3600000);
 assert.equal(model.sceneDate({...options,weatherTime:'2026-12-13T22:00'}).getTime(),stamp-3600000);
 model.clear();model.sceneDate(options);
 assert.equal(parse.mock.callCount(),4);
});
