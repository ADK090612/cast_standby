(() => {
    'use strict';
    const MAX_AGE=6*60*1000;
    const routeNames={'4080003002':'수성3','4080003102':'수성3-1'};
    const routeLabels={trunk:'대구 간선버스',feeder:'대구 지선버스',circular:'대구 순환버스',express:'대구 급행버스',direct:'대구 직행버스',regional:'경산 시내버스',unknown:'버스'};
    const routeTypes={1:'express',2:'circular',3:'trunk',4:'feeder',7:'direct'};
    let catalog=null,routeById=new Map(),routeByName=new Map();
    const kindFromMetadata=(type,area)=>area==='GS'&&type==='G'?'regional':Object.hasOwn(routeTypes,type)?routeTypes[type]:'unknown';
    function routeInfo(id,name,area=''){
        const source=window.ADKTransitData?.busRoutes;
        if(source!==catalog){
            catalog=source;routeById=new Map();routeByName=new Map();
            for(const row of Array.isArray(source)?source:[]){
                const [routeId,route,type,region]=row,kind=kindFromMetadata(type,region);routeById.set(routeId,{route,kind});
                if(!routeByName.has(route))routeByName.set(route,new Set());routeByName.get(route).add(kind);
            }
        }
        const known=routeById.get(String(id||''));if(known)return {...known,label:routeLabels[known.kind]};
        const route=String(routeNames[id]||name||'').trim(),matches=routeByName.get(route);
        const kind=area==='GS'?'regional':matches?.size===1?[...matches][0]:'unknown';
        return {route,kind,label:routeLabels[kind]};
    }
    function normalizeBus(payload){
        if(payload?.header?.success!==true||String(payload.header.resultCode)!=='0000')throw Error('버스 API 응답 오류');
        const items=payload.body?.items;
        if(items===null&&payload.body.totalCount===0)return [];
        if(!Array.isArray(items)||items.length>300)throw Error('버스 도착 자료 형식 오류');
        const routes=new Map();
        for(const item of items){
            if(!Array.isArray(item.arrList))continue;
            for(const arrival of item.arrList){
                const {route,kind}=routeInfo(arrival.routeId,arrival.routeNo||item.routeNo,arrival.busAreaCd);
                const raw=String(arrival.arrTime??'');
                if(!route||route.length>40||!/^\d+$/.test(raw))continue;
                const seconds=Number(raw);if(seconds>43200)continue;
                const key=route+'|'+kind;
                if(!routes.has(key))routes.set(key,{route,kind,values:new Set()});
                routes.get(key).values.add(seconds);
            }
        }
        return [...routes.values()].map(({route,kind,values})=>({route,kind,arrivals:[...values].sort((a,b)=>a-b)})).sort((a,b)=>a.arrivals[0]-b.arrivals[0]||a.route.localeCompare(b.route,'ko',{numeric:true}));
    }
    function validSaved(value,now){
        if(value?.version!==1||!Number.isFinite(value.fetchedAt)||value.fetchedAt<=0||value.fetchedAt>now+60000||!Array.isArray(value.rows)||value.rows.length>300)return false;
        return value.rows.every(row=>typeof row.route==='string'&&row.route.length>0&&row.route.length<=40&&(row.kind===undefined||Object.hasOwn(routeLabels,row.kind))&&Array.isArray(row.arrivals)&&row.arrivals.length>0&&row.arrivals.length<=100&&row.arrivals.every(n=>Number.isInteger(n)&&n>=0&&n<=43200));
    }
    function busPage(saved,now,page=0,online=true){
        if(!saved)return {rows:[],page:0,pages:1,stale:true};
        const age=now-saved.fetchedAt,stale=!online||age<0||age>MAX_AGE;
        // Pagination needs the active routes, but only the two visible rows need formatting.
        const elapsed=Math.floor(Math.max(0,age)/1000),pending=arrival=>arrival>=elapsed;
        const active=stale?saved.rows:saved.rows.filter(row=>row.arrivals.some(pending));
        const pages=Math.max(1,Math.ceil(active.length/2)),selected=((page%pages)+pages)%pages;
        const rows=active.slice(selected*2,selected*2+2).map(row=>{
            const seconds=stale?0:row.arrivals.find(pending)-elapsed;
            const kind=row.kind||routeInfo('',row.route).kind;
            return {route:row.route,kind,label:routeLabels[kind],time:stale?'정보 없음':seconds<=30?'곧 도착':Math.ceil(seconds/60)+'분',arrivalStatus:stale?'unknown':seconds<=30?'soon':seconds<=300?'within-five':'later'};
        });
        return {rows,page:selected,pages,stale};
    }
    function koreanDate(now){
        const date=new Date(now+9*3600000),year=date.getUTCFullYear(),seconds=date.getUTCHours()*3600+date.getUTCMinutes()*60+date.getUTCSeconds();
        return {date,dateKey:date.toISOString().slice(0,10),year,seconds,day:date.getUTCDay()};
    }
    function displayOptions(value){
        return {mode:['switch','both','meal','transit'].includes(value?.mode)?value.mode:'switch',clock:value?.clock==='custom'?'custom':'lunchEnd',time:/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value?.time)?value.time:'13:15'};
    }
    function displayState(options,now,lunchEnd='13:15'){
        const prefs=displayOptions(options),time=prefs.clock==='custom'?prefs.time:/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(lunchEnd)?lunchEnd:'13:15';
        const [hour,minute]=time.split(':').map(Number),after=koreanDate(now).seconds>=hour*3600+minute*60;
        return {mode:prefs.mode,time,showTransit:prefs.mode==='transit'||prefs.mode==='both'||prefs.mode==='switch'&&after,replaceMeal:prefs.mode==='transit'||prefs.mode==='switch'&&after};
    }
    function serviceDate(now){
        const current=koreanDate(now);
        if(current.seconds>=10800)return current;
        const previous=koreanDate(now-86400000);return {...previous,seconds:current.seconds+86400};
    }
    function nextTrains(data,now,direction){
        const service=serviceDate(now),calendar=data?.holidays?.[service.year];
        if(!Array.isArray(calendar))return {state:'calendar-missing',trains:[]};
        const dayType=service.day===0||calendar.includes(service.dateKey)?'HOLIDAY':service.day===6?'SAT':'WEEKDAY';
        const timetable=data?.directions?.[direction]?.[dayType];
        if(!Array.isArray(timetable)||!timetable.length)return {state:'unavailable',trains:[],dayType};
        let low=0,high=timetable.length;
        while(low<high){const middle=(low+high)>>>1;if(timetable[middle].seconds<service.seconds)low=middle+1;else high=middle;}
        const trains=timetable.slice(low,low+2).map(train=>({seconds:train.seconds,destination:train.destination,remaining:train.seconds-service.seconds}));
        return {state:trains.length?'ready':'ended',trains,dayType};
    }
    const pad=value=>String(value).padStart(2,'0');
    const countdown=seconds=>pad(Math.floor(Math.max(0,seconds)/60))+':'+pad(Math.max(0,seconds)%60);
    const time=seconds=>pad(Math.floor(seconds/3600)%24)+':'+pad(Math.floor(seconds/60)%60)+':'+pad(seconds%60);
    window.ADKTransitCore=Object.freeze({routeInfo,normalizeBus,validSaved,busPage,koreanDate,displayOptions,displayState,nextTrains,countdown,time});
})();
