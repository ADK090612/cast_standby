/*
 * Weather-scene astronomy, using the locally bundled Astronomy Engine 2.1.19 (MIT).
 * Reference coordinates: https://aa.usno.navy.mil/faq/alt_az
 * Validation ephemerides: https://ssd.jpl.nasa.gov/horizons/manual.html
 * Moon illumination: https://science.nasa.gov/moon/moon-phases/
 * Apparent altitude includes standard atmospheric refraction; terrain is decorative.
 */
(function(root,factory){
    if(typeof module==='object'&&module.exports)module.exports=factory(require('./adk-assets/astronomy-engine-2.1.19.min.js'));
    else root.ADKAstronomy=factory(root.Astronomy);
})(typeof globalThis==='object'?globalThis:this,function(A){
    'use strict';
    const RAD=Math.PI/180,DAY=86400000,STEP=300000;
    const clamp=(v,a,b)=>Math.max(a,Math.min(b,v)),mod=(v,n)=>(v%n+n)%n;
    const lerp=(a,b,t)=>a+(b-a)*t;
    function boundedSet(map,key,value,limit){if(map.size>=limit)map.delete(map.keys().next().value);map.set(key,value);return value;}
    function create(){
        const formatters=new Map(),days=new Map(),ephemerides=new Map(),timelineDays=new Map();
        // Manual scenes alternate between wall time and a fixed sunrise, sunset or transit.
        let recentParts=null,otherParts=null,weatherStamp=null;
        let timelineBaseKey='',timelineBaseParts=null;
        let observer=null,observerKey='',lastTimestamp=NaN,lastSample=null;
        let discGeometryKey='',discGeometry=null;
        const counters={ephemerides:0,solarDays:0};
        function getObserver(lat,lon){
            const key=lat+':'+lon;
            if(key!==observerKey){observer=new A.Observer(lat,lon,0);observerKey=key;ephemerides.clear();lastSample=null;}
            return observer;
        }
        function parts(date,timeZone){
            // The formatter reports whole seconds. hour() still adds the original milliseconds.
            const second=Math.floor(Number(date)/1000);
            if(recentParts?.second===second&&recentParts.zone===timeZone)return recentParts.values;
            if(otherParts?.second===second&&otherParts.zone===timeZone)return otherParts.values;
            let formatter=formatters.get(timeZone);
            if(!formatter){formatter=new Intl.DateTimeFormat('en-GB',{timeZone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});boundedSet(formatters,timeZone,formatter,8);}
            const values={};for(const part of formatter.formatToParts(date))if(part.type!=='literal')values[part.type]=Number(part.value);
            values.hour=mod(values.hour,24);
            otherParts=recentParts;recentParts={second,zone:timeZone,values};
            return values;
        }
        function localDate(year,month,day,hour,timeZone){
            const target=Date.UTC(year,month-1,day)+hour*3600000;
            let stamp=target;
            for(let i=0;i<5;i++){
                const p=parts(new Date(stamp),timeZone),shown=Date.UTC(p.year,p.month-1,p.day,p.hour,p.minute,p.second);
                const delta=target-shown;if(Math.abs(delta)<1)break;stamp+=delta;
            }
            return new Date(stamp);
        }
        function hour(date,timeZone){const p=parts(date,timeZone);return p.hour+p.minute/60+p.second/3600+date.getUTCMilliseconds()/3600000;}
        function solarDay(date,lat,lon,timeZone){
            const p=parts(date,timeZone),key=[p.year,p.month,p.day,lat,lon,timeZone].join(':');
            if(days.has(key))return days.get(key);
            const obs=getObserver(lat,lon),start=localDate(p.year,p.month,p.day,0,timeZone),end=localDate(p.year,p.month,p.day+1,0,timeZone),span=(end-start)/DAY;
            const event=direction=>{const found=A.SearchRiseSet('Sun',obs,direction,start,span);return found&&found.date<end?found.date:null;};
            const transit=A.SearchHourAngle('Sun',obs,0,start).time.date;
            counters.solarDays++;
            return boundedSet(days,key,{key,start,end,rise:event(+1),set:event(-1),transit},8);
        }
        function weatherTimestamp(value,timeZone,offset){
            if(weatherStamp?.value===value&&weatherStamp.timeZone===timeZone&&weatherStamp.offset===offset)return weatherStamp.stamp;
            let stamp;
            if(/(?:Z|[+-]\d\d:\d\d)$/i.test(value))stamp=Date.parse(value);
            else if(Number.isFinite(offset))stamp=Date.parse(value+'Z')-offset*1000;
            else {const m=value.match(/^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)(?::(\d\d))?/);if(m)stamp=localDate(+m[1],+m[2],+m[3],+m[4]+m[5]/60+(+m[6]||0)/3600,timeZone).getTime();}
            weatherStamp={value,timeZone,offset,stamp};
            return stamp;
        }
        function sceneDate(options){
            const {lat,lon,timeZone}=options,now=Number(options.now)||Date.now();
            if(options.developerDate&&!options.overridePhase)return new Date(options.developerDate);
            let date=new Date(options.developerDate||now);
            if(!options.developerDate&&!options.overridePhase&&options.time==='timeline'){
                const startedAt=Number(options.startedAt)||now,duration=clamp(Number(options.duration)||120,1,1440);
                const baseKey=startedAt+':'+timeZone;
                if(baseKey!==timelineBaseKey){timelineBaseParts=parts(new Date(startedAt),timeZone);timelineBaseKey=baseKey;}
                const p=timelineBaseParts,cycles=Math.max(0,now-startedAt)/(duration*60000),day=Math.floor(cycles),key=baseKey+':'+day;
                let span=timelineDays.get(key);
                if(!span){span={start:localDate(p.year,p.month,p.day+day,0,timeZone).getTime(),end:localDate(p.year,p.month,p.day+day+1,0,timeZone).getTime()};boundedSet(timelineDays,key,span,4);}
                return new Date(lerp(span.start,span.end,cycles-day));
            }
            if(!options.developerDate&&options.mode==='live'&&options.weatherTime){
                const stamp=weatherTimestamp(options.weatherTime,timeZone,options.utcOffsetSeconds);
                if(Number.isFinite(stamp))date=new Date(stamp+Math.max(0,now-(Number(options.weatherFetchedAt)||now)));
            }
            const automatic=options.developerDate||(options.time==='auto'&&options.reflectTime);
            if(!options.overridePhase&&automatic)return date;
            const phase=options.overridePhase||options.time,daily=solarDay(date,lat,lon,timeZone),p=parts(date,timeZone);
            const rise=daily.rise||localDate(p.year,p.month,p.day,6,timeZone),set=daily.set||localDate(p.year,p.month,p.day,18,timeZone);
            if(phase==='dawn')return new Date(rise.getTime()-.38*3600000);
            if(phase==='sunrise')return new Date(rise.getTime()+.12*3600000);
            if(phase==='sunset')return new Date(set.getTime()-.12*3600000);
            if(phase==='night')return new Date(set.getTime()+2*3600000);
            return daily.transit;
        }
        function ephemeris(stamp,obs){
            let value=ephemerides.get(stamp);if(value)return value;
            const time=A.MakeTime(new Date(stamp));
            value={sun:A.Equator('Sun',time,obs,true,true),moon:A.Equator('Moon',time,obs,true,true),phase:A.MoonPhase(time)};
            counters.ephemerides++;
            return boundedSet(ephemerides,stamp,value,6);
        }
        function positions(date,lat,lon){
            const stamp=date.getTime(),obs=getObserver(lat,lon);
            if(stamp===lastTimestamp&&lastSample)return lastSample;
            const start=Math.floor(stamp/STEP)*STEP,a=ephemeris(start,obs),b=ephemeris(start+STEP,obs),t=(stamp-start)/STEP,time=A.MakeTime(date);
            function body(name){
                const first=a[name],second=b[name],ra=mod(first.ra+((second.ra-first.ra+36)%24-12)*t,24),dec=lerp(first.dec,second.dec,t),distance=lerp(first.dist,second.dist,t);
                const h=A.Horizon(time,obs,ra,dec),az=h.azimuth*RAD,alt=h.altitude*RAD,cos=Math.cos(alt);
                return {ra,dec,distance,azimuth:h.azimuth,altitude:h.altitude,apparentAltitude:h.altitude+A.Refraction('normal',h.altitude),east:cos*Math.sin(az),north:cos*Math.cos(az),up:Math.sin(alt),hourAngle:mod(A.SiderealTime(time)+lon/15-ra,24)};
            }
            const sun=body('sun'),moon=body('moon'),dot=clamp(sun.east*moon.east+sun.north*moon.north+sun.up*moon.up,-1,1);
            const distance=Math.sqrt(sun.distance**2+moon.distance**2-2*sun.distance*moon.distance*dot);
            moon.illumination=clamp((1+(moon.distance-sun.distance*dot)/distance)/2,0,1);
            moon.phase=mod(a.phase+(mod(b.phase-a.phase+180,360)-180)*t,360);
            // Tangent to the Moon's disk pointing at the Sun, in the observer's local sky.
            moon.lightEast=sun.east-dot*moon.east;moon.lightNorth=sun.north-dot*moon.north;moon.lightUp=sun.up-dot*moon.up;
            lastTimestamp=stamp;lastSample={date,sun,moon};return lastSample;
        }
        function starDiscFrame(date,lat,lon,extraRotation,width,height){
            const key=width+':'+height+':'+lat;
            if(key!==discGeometryKey){discGeometry=starDiscGeometry(width,height,lat);discGeometryKey=key;}
            const siderealHours=mod(A.SiderealTime(date)+lon/15,24),direction=lat<0?1:-1;
            const angle=mod(direction*(siderealHours*Math.PI/12+extraRotation),Math.PI*2);
            // One rigid rotation for the entire star plate; never remap individual stars to a panorama.
            return {...discGeometry,angle,cos:Math.cos(angle),sin:Math.sin(angle),siderealHours,pole:{azimuth:lat>=0?0:180,apparentAltitude:Math.abs(lat)}};
        }
        function clear(){recentParts=otherParts=weatherStamp=null;days.clear();ephemerides.clear();formatters.clear();timelineDays.clear();timelineBaseKey='';timelineBaseParts=null;lastSample=null;lastTimestamp=NaN;observer=null;observerKey='';discGeometry=null;discGeometryKey='';}
        return {parts:(date,timeZone)=>({...parts(date,timeZone)}),hour,localDate,solarDay,sceneDate,positions,starDiscFrame,clear,stats:()=>({...counters,ephemerisEntries:ephemerides.size,dayEntries:days.size,formatterEntries:formatters.size,timelineEntries:timelineDays.size})};
    }
    function starDiscGeometry(width,height,lat){
        const centerX=width*.5,centerY=height*(.42-.34*Math.sin(Math.abs(lat)*RAD));
        // The complete plate extends beyond every viewport corner at every rotation angle.
        const radius=Math.hypot(Math.max(centerX,width-centerX),Math.max(centerY,height-centerY))+8;
        return {centerX,centerY,radius};
    }
    function createStarMotion(){
        let previous=null;
        function advance({now,date,siderealHours,longitude,timeline,speed}){
            const stamp=date.getTime(),factor=clamp(speed,0,2);
            let offset=0;
            if(previous){
                // Keep the existing real-time baseline: new 100% equals the former 10% speed.
                offset=Math.max(0,now-previous.now)/900000*Math.PI*2*factor;
                if(timeline&&previous.timeline&&longitude===previous.longitude){
                    const wrapped=mod(siderealHours-previous.siderealHours+12,24)-12;
                    const expected=(stamp-previous.stamp)/3600000*1.00273790935;
                    const elapsedHours=wrapped+24*Math.round((expected-wrapped)/24);
                    // The sidereal angle is already included in starDiscFrame. Correct its advance,
                    // rather than multiplying its absolute phase and making slider changes jump.
                    offset+=elapsedHours*Math.PI/12*(factor-1);
                }
            }
            previous={now,stamp,siderealHours,longitude,timeline};
            return offset;
        }
        return {advance,reset(){previous=null;}};
    }
    function project(body,width,height){
        // A 360-degree horizon panorama, north at the seam, east left, south in the middle.
        // Mapping azimuth/altitude directly avoids folding two sky directions onto one point.
        return {x:width*mod(body.azimuth,360)/360,y:height*.42*(1-body.apparentAltitude/90)};
    }
    function lightDirection(moon,width,height){
        const cos=Math.max(.000001,Math.cos(moon.altitude*RAD));
        const dx=width/(2*Math.PI)*(moon.north*moon.lightEast-moon.east*moon.lightNorth)/(cos*cos);
        const dy=-height*.84/Math.PI*moon.lightUp/cos;
        return Math.atan2(dy,dx);
    }
    return {create,project,lightDirection,starDiscGeometry,createStarMotion};
});
