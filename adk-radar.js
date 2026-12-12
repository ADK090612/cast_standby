/* Radar precipitation is an independent, optional observation layer.
 * It never writes Open-Meteo state, weather settings, temperature, cloud, wind or astronomy.
 */
(() => {
    'use strict';
    const core=window.ADKRadarCore;if(!core)return;
    const SERVICE_KEY='f707e9d6ab107de2acc312c986b3daa20011bf3a816590245d0442643df0260a';
    const CACHE_KEY='dashboardKmaRadarV1',INTERVAL=10*60000,RETRY=3*60000;
    let config={...core.DEFAULT_LOCATION,enabled:false,supported:true},current=null,pending=null,timer=null;
    let started=false,stopped=false,settingsOpen=false,generation=0,nextAt=0,status='idle',lastError='',merged=null;
    const eligible=()=>started&&!stopped&&!window.ADKRuntime?.staged&&!window.ADKRuntime?.stopped&&config.enabled&&config.supported&&
        document.documentElement.dataset.theme==='weather'&&!document.hidden&&!settingsOpen&&!window.__dashboardDeveloperSceneOverride?.active;
    function readSaved() {
        try{const value=JSON.parse(localStorage.getItem(CACHE_KEY)||'null');return core.validObservation(value,config.lat,config.lon)?value:null;}catch{return null;}
    }
    function emit() { merged=null;window.dispatchEvent(new Event('standby-radar-precipitation')); }
    function cancel() {
        if(timer!==null)clearTimeout(timer);timer=null;
        const job=pending;pending=null;job?.controller.abort();
    }
    function schedule() {
        if(timer!==null)clearTimeout(timer);timer=null;
        if(!eligible()||navigator.onLine===false)return;
        timer=setTimeout(()=>{timer=null;refresh();},Math.max(1000,nextAt-Date.now()));
    }
    function decode(item,job) {
        if(typeof Worker!=='function'||typeof URL.createObjectURL!=='function')return core.decode(item,job.lat,job.lon);
        return new Promise((resolve,reject)=>{
            const url=URL.createObjectURL(new Blob([core.workerSource],{type:'text/javascript'}));
            let worker,timeout;
            const done=(error,value)=>{clearTimeout(timeout);job.controller.signal.removeEventListener('abort',abort);if(worker){worker.onmessage=null;worker.onerror=null;worker.terminate();}URL.revokeObjectURL(url);error?reject(error):resolve(value);};
            const abort=()=>done(new DOMException('Aborted','AbortError'));
            try {
                worker=new Worker(url);job.controller.signal.throwIfAborted();
                worker.onmessage=event=>event.data.error?done(Error(event.data.error)):done(null,event.data.observation);
                worker.onerror=()=>done(Error('DECODE'));
                job.controller.signal.addEventListener('abort',abort,{once:true});
                timeout=setTimeout(()=>done(Error('DECODE_TIMEOUT')),15000);
                worker.postMessage({item,lat:job.lat,lon:job.lon,now:Date.now()});
            } catch(error){done(error);}
        });
    }
    async function refresh() {
        if(!eligible())return;
        if(pending)return pending.promise;
        if(navigator.onLine===false){status='offline';emit();return;}
        if(Date.now()<nextAt){schedule();return;}
        const job={controller:new AbortController(),generation,lat:config.lat,lon:config.lon,promise:null};
        pending=job;nextAt=Date.now()+RETRY;status='loading';emit();
        const active=()=>pending===job&&generation===job.generation&&!job.controller.signal.aborted&&eligible();
        const action=async()=>{
            if(!active())return;
            const saved=readSaved();
            if(saved&&saved.observedAt>(current?.observedAt||0)){current=saved;status='ready';nextAt=Date.now()+INTERVAL;emit();return;}
            let failure;
            for(const dateTime of core.queryTimes()) {
                if(!active())return;
                const url=new URL('https://apis.data.go.kr/1360000/RadarObsInfoService/getNationalRadarRn');
                url.search=new URLSearchParams({serviceKey:window.ADKApiKeys?.get('radar',SERVICE_KEY)??SERVICE_KEY,dataType:'JSON',pageNo:'1',numOfRows:'1',dateTime,qcType:'NQC',compType:'W'});
                const response=await fetch(url,{cache:'no-store',signal:AbortSignal.any([job.controller.signal,AbortSignal.timeout(15000)])});
                if(!response.ok){const error=Error('HTTP');error.code=String(response.status);throw error;}
                // Prevent an unexpected response from allocating an unbounded JSON/grid buffer.
                if(Number(response.headers?.get('content-length'))>5*1024*1024)throw Error('SIZE');
                const text=await response.text();if(text.length>5*1024*1024)throw Error('SIZE');
                if(!active())return;
                let item;
                try{item=core.responseItem(JSON.parse(text),dateTime);}catch(error){if(error.message==='NO_DATA'){failure=error;continue;}throw error;}
                const observation=await decode(item,job);
                if(!active())return;
                if(!core.validObservation(observation,job.lat,job.lon))throw Error('OBSERVATION');
                window.ADKServiceStatus?.report('radar',true);
                current=observation;status='ready';lastError='';nextAt=Date.now()+INTERVAL;
                try{localStorage.setItem(CACHE_KEY,JSON.stringify(current));}catch{}
                emit();return;
            }
            throw failure||Error('NO_DATA');
        };
        job.promise=(async()=>{
            try {
                // Other app tabs may reuse a newer small observation instead of downloading the grid twice.
                if(navigator.locks?.request)await navigator.locks.request('adk-kma-radar',{signal:AbortSignal.any([job.controller.signal,AbortSignal.timeout(10000)])},action);
                else await action();
            } catch(error) {
                if(!active())return;
                window.ADKServiceStatus?.report('radar',false);
                lastError=['NO_DATA','NO_COVERAGE','OUTSIDE','GRID','METADATA','ENCODING','STALE','DIMENSIONS','SIZE','DECODE','DECODE_TIMEOUT','OBSERVATION','API','HTTP'].includes(error.message)?error.message+(error.code?':'+error.code:''):error.name||'Error';
                status=navigator.onLine===false?'offline':error.message==='NO_COVERAGE'?'no-coverage':error.message==='OUTSIDE'?'outside':'error';
                nextAt=Date.now()+(['20','21','22','30','31','32','401','403','429'].includes(error.code)?30*60000:['NO_COVERAGE','OUTSIDE','GRID'].includes(error.message)?INTERVAL:RETRY);
                emit();
            } finally {if(pending===job){pending=null;schedule();}}
        })();
        return job.promise;
    }
    function reconcile() {
        if(!eligible()){cancel();return;}
        if(navigator.onLine===false){cancel();status='offline';emit();return;}
        if(!pending)refresh();
    }
    function configure(options) {
        const lat=Number(options.lat),lon=Number(options.lon),enabled=options.enabled===true&&Number.isFinite(lat)&&Number.isFinite(lon);
        if(lat===config.lat&&lon===config.lon&&enabled===config.enabled)return;
        const moved=lat!==config.lat||lon!==config.lon;
        generation++;cancel();config={lat,lon,enabled,supported:core.supportsLocation(lat,lon)};merged=null;
        if(moved){current=readSaved();nextAt=current?Math.max(Date.now(),current.observedAt+30*60000):0;status=current?'ready':'idle';}
        if(!config.supported)status='outside';
        // Defer the notification until the app has finished synchronizing controls.
        queueMicrotask(reconcile);
    }
    function selection(kind,amount,data) {
        if(!config.enabled||stopped||window.ADKRuntime?.staged||window.ADKRuntime?.stopped||window.__dashboardDeveloperSceneOverride?.active||!core.fresh(current))return null;
        if(merged?.observation===current&&merged.data===data&&merged.kind===kind&&merged.amount===amount)return merged.value;
        const value=core.combine(current,kind,amount,data);merged={observation:current,data,kind,amount,value};return value;
    }
    function statusText() {
        if(window.__dashboardDeveloperSceneOverride?.active)return '강수: 개발자 시뮬레이션 사용';
        if(!config.enabled)return '기상청 레이더: 실시간 모드·실제 날씨 반영에서 사용';
        if(core.fresh(current)) {
            const time=current.observedTime,clock=time.slice(8,10)+':'+time.slice(10,12);
            return '기상청 레이더 추정 강수 강도 '+current.rate.toFixed(2)+' mm/h · '+clock+' KST 관측 · '+(current.distanceKm<.75?'해당 위치 격자':current.distanceKm.toFixed(1)+'km 이내 인근 격자')+(status==='offline'?' · 오프라인 저장 자료':status==='error'?' · 갱신 재시도 중':'');
        }
        const reason=status==='loading'?'조회 중':status==='outside'?'지원 영역 밖':status==='no-coverage'?'주변 격자 결측':status==='offline'?'오프라인':current?'이전 자료 만료':status==='error'?'조회 실패':'자료 대기';
        return '강수: 기존 Open-Meteo 자료 사용 · 기상청 레이더 '+reason;
    }
    const start=()=>{if(started||stopped||window.ADKRuntime?.staged)return;started=true;current=readSaved();if(current){nextAt=current.observedAt+30*60000;status='ready';}reconcile();};
    const wake=()=>{if(!eligible()){cancel();emit();return;}if(navigator.onLine!==false&&status==='offline')nextAt=0;reconcile();emit();};
    const offline=()=>{cancel();status='offline';emit();};
    const settings=event=>{settingsOpen=event.detail?.open===true;wake();};
    const stop=()=>{stopped=true;generation++;cancel();merged=null;};
    window.ADKRadar=Object.freeze({configure,selection,statusText,refresh,snapshot:()=>({status,lastError,observation:current,enabled:config.enabled,busy:!!pending,scheduled:timer!==null,stopped})});
    window.addEventListener('load',start,{once:true});window.addEventListener('standby-stage-activated',start);
    window.addEventListener('standby-theme-change',wake);window.addEventListener('standby-weather-scene-change',wake);
    window.addEventListener('standby-settings-visibility-change',settings);
    window.addEventListener('adk-api-keys-changed',event=>{
        if(!stopped&&event.detail.includes('radar')){generation++;cancel();nextAt=0;wake();}
    });
    window.addEventListener('standby-network-restored',wake);window.addEventListener('online',wake);window.addEventListener('offline',offline);
    window.addEventListener('standby-runtime-stop',stop);window.addEventListener('pagehide',()=>{generation++;cancel();});window.addEventListener('pageshow',wake);
    document.addEventListener('visibilitychange',wake);
    window.addEventListener('storage',event=>{if(event.key!==CACHE_KEY&&event.key!==null)return;const saved=readSaved();if(saved&&saved.observedAt>=(current?.observedAt||0)){current=saved;merged=null;emit();}else if(event.key===null){current=null;nextAt=0;wake();}});
    if(document.readyState==='complete')start();
})();
