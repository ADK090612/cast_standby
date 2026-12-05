/* KMA RadarObsInfoService: zlib CSV, south-west origin, mm/h.
 * https://www.data.go.kr/data/15057166/openapi.do
 * This adapter deliberately supports only the documented legacy 1 km CAPPI grid.
 * Newer HSR grids must not be interpreted with this grid's projection/origin.
 */
(() => {
    'use strict';
    function createRadarCore() {
        const MAX_AGE=45*60000, FUTURE_TOLERANCE=2*60000;
        const DEFAULT_LOCATION=Object.freeze({lat:35.8555,lon:128.6506});
        const finite=value=>value!==null&&value!==undefined&&String(value).trim()!==''&&Number.isFinite(Number(value));
        function timestamp(value) {
            const text=String(value);
            if(!/^\d{12}$/.test(text))return NaN;
            const iso=text.slice(0,4)+'-'+text.slice(4,6)+'-'+text.slice(6,8)+'T'+text.slice(8,10)+':'+text.slice(10,12)+':00+09:00';
            const ms=Date.parse(iso);
            return Number.isFinite(ms)&&formatTime(ms)===text?ms:NaN;
        }
        function formatTime(ms) { return new Date(ms+9*3600000).toISOString().slice(0,16).replace(/[-T:]/g,''); }
        function queryTimes(now=Date.now()) {
            // The service guide specifies observations up to 20 minutes before now, at 10-minute intervals.
            const latest=Math.floor((now-20*60000)/600000)*600000;
            return [latest,latest-600000].filter(time=>now-time<=MAX_AGE).map(formatTime);
        }
        function fresh(observation,now=Date.now()) {
            return !!observation&&Number.isFinite(observation.observedAt)&&now-observation.observedAt<=MAX_AGE&&observation.observedAt-now<=FUTURE_TOLERANCE;
        }
        // KMA Lambert conformal conic: 30/60 N standard parallels, 38 N / 126 E reference.
        // The documented SW coordinate projects to (-400,-800) km (within 0.2 m).
        function project(lat,lon) {
            const rad=Math.PI/180,radius=6371.00877;
            const n=Math.log(Math.cos(30*rad)/Math.cos(60*rad))/Math.log(Math.tan(Math.PI/4+60*rad/2)/Math.tan(Math.PI/4+30*rad/2));
            const f=Math.cos(30*rad)*Math.pow(Math.tan(Math.PI/4+30*rad/2),n)/n;
            const rho0=radius*f/Math.pow(Math.tan(Math.PI/4+38*rad/2),n);
            const rho=radius*f/Math.pow(Math.tan(Math.PI/4+lat*rad/2),n),theta=n*(lon-126)*rad;
            return {x:rho*Math.sin(theta),y:rho0-rho*Math.cos(theta)};
        }
        function gridPoint(item,lat,lon) {
            if(!finite(lat)||!finite(lon)||Math.abs(Number(lat))>=89||Math.abs(Number(lon))>180)throw Error('LOCATION');
            // Fail closed if the upstream product changes; latitude/longitude increments are not uniform.
            if(Number(item.xdim)!==960||Number(item.ydim)!==1200||Number(item.gridKm)!==1||!finite(item.lat)||!finite(item.lon)||Math.abs(Number(item.lat)-30.596533)>.00001||Math.abs(Number(item.lon)-121.808304)>.00001)throw Error('GRID');
            const origin=project(Number(item.lat),Number(item.lon)),target=project(Number(lat),Number(lon));
            const x=(target.x-origin.x)/Number(item.gridKm),y=(target.y-origin.y)/Number(item.gridKm);
            if(x<0||y<0||x>959||y>1199)throw Error('OUTSIDE');
            return {x,y,nearestX:Math.round(x),nearestY:Math.round(y)};
        }
        function responseItem(payload,requestedTime) {
            const response=payload?.response,code=String(response?.header?.resultCode??'');
            if(code!=='00'){const error=Error(code==='03'?'NO_DATA':'API');error.code=code;throw error;}
            const entries=response?.body?.items?.item??response?.body?.items;
            const items=Array.isArray(entries)?entries:entries&&typeof entries==='object'?[entries]:[];
            const item=items.find(value=>String(value.dateTime)===String(requestedTime)&&value.compType==='W'&&value.qcType==='NQC');
            if(!item)throw Error('METADATA');
            return item;
        }
        function supportsLocation(lat,lon) {
            try{gridPoint({xdim:960,ydim:1200,gridKm:1,lat:30.596533,lon:121.808304},lat,lon);return true;}catch{return false;}
        }
        async function decode(item,lat,lon,now=Date.now()) {
            const observedAt=timestamp(item.dateTime),point=gridPoint(item,lat,lon);
            if(!fresh({observedAt},now))throw Error('STALE');
            const encoded=item.cappiCompressData;
            if(typeof encoded!=='string'||encoded.length<8||encoded.length>4*1024*1024||!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded))throw Error('ENCODING');
            const bytes=Uint8Array.from(atob(encoded),char=>char.charCodeAt(0));
            const reader=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
            const decoder=new TextDecoder('utf-8',{fatal:true});
            let pending='',row=0,total=0,best=null;
            function line(text) {
                if(text.endsWith('\r'))text=text.slice(0,-1);
                if(row>=1200||text.length>960*20)throw Error('DIMENSIONS');
                let columns=1;for(let i=0;i<text.length;i++)if(text.charCodeAt(i)===44)columns++;
                if(columns!==960)throw Error('DIMENSIONS');
                // Only seven candidate rows are tokenized; the 1.15 million-cell grid is never retained.
                if(Math.abs(row-point.nearestY)<=3) {
                    const cells=text.split(',');
                    for(let x=Math.max(0,point.nearestX-3);x<=Math.min(959,point.nearestX+3);x++) {
                        const distanceKm=Math.hypot(x-point.x,row-point.y),raw=cells[x].trim();
                        const rate=raw!==''?Number(raw):NaN;
                        // -128 (out of coverage), -127 (bad value), and other negative/missing values are not dry weather.
                        if(distanceKm>3||!Number.isFinite(rate)||rate<0||rate>4000)continue;
                        if(!best||distanceKm<best.distanceKm)best={rate,distanceKm,gridX:x,gridY:row};
                    }
                }
                row++;
            }
            try {
                for(;;) {
                    const {value,done}=await reader.read();
                    if(done)break;
                    total+=value.byteLength;if(total>32*1024*1024)throw Error('SIZE');
                    pending+=decoder.decode(value,{stream:true});
                    let end;while((end=pending.indexOf('\n'))!==-1){line(pending.slice(0,end));pending=pending.slice(end+1);}
                    if(pending.length>960*20)throw Error('DIMENSIONS');
                }
                pending+=decoder.decode();if(pending)line(pending);
                if(row!==1200)throw Error('DIMENSIONS');
                if(!best)throw Error('NO_COVERAGE');
                return {version:1,...best,observedAt,observedTime:String(item.dateTime),targetLat:Number(lat),targetLon:Number(lon),gridKm:1,compType:'W',qcType:'NQC'};
            } finally { await reader.cancel().catch(()=>{});reader.releaseLock(); }
        }
        function validObservation(value,lat,lon,now=Date.now()) {
            return value?.version===1&&fresh(value,now)&&Number.isFinite(value.rate)&&value.rate>=0&&value.rate<=4000&&
                Number.isInteger(value.gridX)&&value.gridX>=0&&value.gridX<960&&Number.isInteger(value.gridY)&&value.gridY>=0&&value.gridY<1200&&
                Number.isFinite(value.distanceKm)&&value.distanceKm>=0&&value.distanceKm<=3&&value.gridKm===1&&value.compType==='W'&&value.qcType==='NQC'&&
                value.targetLat===Number(lat)&&value.targetLon===Number(lon)&&timestamp(value.observedTime)===value.observedAt;
        }
        function combine(observation,kind,amount,data) {
            const rate=observation.rate,phase=rate>0?(kind==='snow'?'snow':'rain'):'none';
            const strength=rate>0?Math.max(1,Math.min(100,100*(1-Math.exp(-Math.sqrt(rate)/2.8)))):0;
            return {kind:phase,amount:strength,source:'kma-radar',precipitationData:{...data,totalRate:rate,
                rainRate:phase==='rain'?rate:0,snowRate:phase==='snow'?rate:0,showersRate:phase==='rain'&&data?.showersRate>0?rate:0}};
        }
        return {MAX_AGE,DEFAULT_LOCATION,timestamp,formatTime,queryTimes,fresh,project,gridPoint,supportsLocation,responseItem,decode,validObservation,combine};
    }
    const core=createRadarCore();
    const workerSource='const core=('+createRadarCore.toString()+')();self.onmessage=async event=>{try{const {item,lat,lon,now}=event.data;self.postMessage({observation:await core.decode(item,lat,lon,now)});}catch(error){self.postMessage({error:error.message});}};';
    window.ADKRadarCore=Object.freeze({...core,workerSource});
})();
