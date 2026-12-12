(() => {
    'use strict';
    const STATION='만촌동',SERVICE_KEY='f707e9d6ab107de2acc312c986b3daa20011bf3a816590245d0442643df0260a';
    const CACHE_KEY='dashboardAirQualityV1:'+STATION,INTERVAL=15*60*1000,RETRY_DELAY=5*60*1000;
    const labels=['측정자료 없음','좋음','보통','나쁨','매우 나쁨'];
    let current=null,pending=null,controller=null,stopped=false,lastAttempt=0,state='loading',interval=null;
    function concentration(value){const text=String(value??'').trim();if(!/^\d+(?:\.\d+)?$/.test(text))return null;const number=Number(text);return Number.isFinite(number)&&number<=100000?number:null;}
    function colorGrade(value,type){if(value===null||value===undefined)return 0;const ranges=type==='pm10'?[30,80,150]:[15,35,75];return value<=ranges[0]?1:value<=ranges[1]?2:value<=ranges[2]?3:4;}
    function pollutant(value,grade,flag,type){
        const amount=flag&&String(flag).trim()?null:concentration(value);
        const supplied=/^[1-4]$/.test(String(grade))?Number(grade):0;
        return {value:amount,grade:amount===null?0:supplied};
    }
    function normalize(payload){
        if(String(payload?.response?.header?.resultCode)!=='00')throw Error('대기질 API가 정상 응답하지 않았습니다.');
        const items=payload.response.body?.items;
        if(!Array.isArray(items)||!items.length)throw Error('측정소의 대기질 자료가 없습니다.');
        const item=items.slice().sort((a,b)=>String(b.dataTime).localeCompare(String(a.dataTime)))[0];
        if(!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(String(item.dataTime)))throw Error('측정 시각을 확인할 수 없습니다.');
        return {time:item.dataTime,pm10:pollutant(item.pm10Value,item.pm10Grade1h,item.pm10Flag,'pm10'),pm25:pollutant(item.pm25Value,item.pm25Grade1h,item.pm25Flag,'pm25')};
    }
    function readSaved(){
        try{
            const saved=JSON.parse(localStorage.getItem(CACHE_KEY));
            if(saved?.station!==STATION||saved.version!==1||!Number.isFinite(saved.fetchedAt)||saved.fetchedAt<=0||saved.fetchedAt>Date.now()+60000)return null;
            const data=saved.data;if(!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(data?.time))return null;
            for(const type of ['pm10','pm25']){const p=data[type];if(!p||!Number.isInteger(p.grade)||p.grade<0||p.grade>4||p.value!==null&&(typeof p.value!=='number'||concentration(p.value)===null)||p.value===null&&p.grade!==0)return null;}
            return saved;
        }catch{return null;}
    }
    function render(){
        if(stopped||window.ADKRuntime?.staged)return;const element=document.getElementById('air-quality');if(!element)return;
        const nodes=[];
        for(const [type,name] of [['pm10','미세먼지'],['pm25','초미세먼지']]){
            const item=document.createElement('span');item.className='air-pollutant';
            const caption=document.createElement('span');caption.textContent=name+' ';
            const value=document.createElement('span');value.className='air-value';const p=current?.data[type];item.dataset.grade=String(colorGrade(p?.value,type));
            value.textContent=p?.value!==null&&p?.value!==undefined?p.value+' ㎍/㎥'+(p.grade?' · '+labels[p.grade]:''):state==='loading'&&!current?'불러오는 중':'--';
            item.append(caption,value);nodes.push(item);
        }
        element.replaceChildren(...nodes);element.dataset.state=state;
        element.title='한국환경공단 에어코리아 · '+STATION+' 측정소'+(current?' · '+current.data.time+' 측정':'')+' · 실시간 측정자료(확정 전)';
        element.setAttribute('aria-label',element.textContent+' · '+element.title);
    }
    async function refresh({force=false}={}){
        if(stopped||window.ADKRuntime?.stopped||window.ADKRuntime?.staged||document.hidden)return;
        if(pending)return force&&controller?.signal.aborted?pending.then(()=>refresh({force:true})):pending;
        const now=Date.now(),saved=readSaved();if(saved&&(!current||saved.fetchedAt>current.fetchedAt))current=saved;
        if(navigator.onLine===false){state='offline';render();return;}
        if(!force&&(current&&now-current.fetchedAt<INTERVAL||now-lastAttempt<RETRY_DELAY)){state=current?'ready':state;render();return;}
        controller=new AbortController();const signal=controller.signal;
        const action=async()=>{
            signal.throwIfAborted();const shared=readSaved();
            // A second tab can reuse the response obtained while it waited for the lock.
            if(shared&&(!force&&Date.now()-shared.fetchedAt<INTERVAL||shared.fetchedAt>(saved?.fetchedAt||0))){current=shared;state='ready';render();return;}
            lastAttempt=Date.now();state='loading';render();
            const url=new URL('https://apis.data.go.kr/B552584/ArpltnInforInqireSvc/getMsrstnAcctoRltmMesureDnsty');
            url.search=new URLSearchParams({serviceKey:window.ADKApiKeys?.get('air',SERVICE_KEY)??SERVICE_KEY,returnType:'json',numOfRows:'1',pageNo:'1',stationName:STATION,dataTerm:'DAILY',ver:'1.5'});
            const response=await fetch(url,{cache:'no-store',signal:AbortSignal.any([signal,AbortSignal.timeout(15000)])});
            if(!response.ok)throw Error('대기질 정보를 가져오지 못했습니다.');
            const data=normalize(await response.json());signal.throwIfAborted();if(stopped)return;
            current={version:1,station:STATION,fetchedAt:Date.now(),data};state='ready';
            try{localStorage.setItem(CACHE_KEY,JSON.stringify(current));}catch{/* A full store must not hide a successful measurement. */}
            render();
        };
        pending=(async()=>{try{if(navigator.locks?.request)await navigator.locks.request('adk-air-quality:'+STATION,{signal:AbortSignal.any([signal,AbortSignal.timeout(10000)])},action);else await action();}catch{if(!stopped){state=navigator.onLine===false?'offline':'error';render();}}finally{pending=null;controller=null;}})();
        return pending;
    }
    const restored=()=>refresh({force:true}),offline=()=>{controller?.abort();state='offline';render();};
    const storage=event=>{if(event.key!==CACHE_KEY&&event.key!==null)return;if(event.key===null)controller?.abort();current=readSaved();state=navigator.onLine===false?'offline':current?'ready':'empty';render();};
    const start=()=>{if(stopped||window.ADKRuntime?.staged||interval!==null)return;refresh();interval=setInterval(()=>refresh(),INTERVAL);};
    const stop=()=>{stopped=true;document.removeEventListener?.('visibilitychange',visibility);controller?.abort();if(interval!==null)clearInterval(interval);interval=null;window.removeEventListener('load',start);window.removeEventListener('standby-stage-activated',start);window.removeEventListener('standby-network-restored',restored);window.removeEventListener('offline',offline);window.removeEventListener('storage',storage);window.removeEventListener('standby-runtime-stop',stop);window.removeEventListener('pagehide',stop);};
    const visibility=()=>{if(!document.hidden&&interval!==null)refresh();};
    document.addEventListener?.('visibilitychange',visibility);
    current=readSaved();state=navigator.onLine===false?'offline':current?'ready':'loading';render();
    window.addEventListener('standby-stage-activated',start);window.addEventListener('standby-network-restored',restored);window.addEventListener('offline',offline);window.addEventListener('storage',storage);window.addEventListener('standby-runtime-stop',stop);window.addEventListener('pagehide',stop,{once:true});
    window.ADKAirQuality=Object.freeze({refresh,snapshot:()=>({station:STATION,state,measurement:current?.data||null,fetchedAt:current?.fetchedAt||null,busy:Boolean(pending),stopped})});
    if(document.readyState==='complete')start();else window.addEventListener('load',start,{once:true});
})();
