(() => {
    'use strict';
    const endpoint='https://adk-dash-safety.giftedwolf16.chatgpt.site/alerts';
    const storageKey='dashboardSeenDisasterMessageIds',interval=300000;
    const rowId=row=>String(row.SN||`${row.CRT_DT}|${row.RCPTN_RGN_NM}|${row.MSG_CN}`);
    function timestamp(value){
        const parts=String(value).match(/^(\d{4})[./-](\d\d)[./-](\d\d)[ T](\d\d):(\d\d):(\d\d)$/);
        return parts?Date.parse(`${parts[1]}-${parts[2]}-${parts[3]}T${parts[4]}:${parts[5]}:${parts[6]}+09:00`):NaN;
    }
    function select(payload,now,previous){
        if(!Number.isFinite(payload?.checkedAt)||Math.abs(now-payload.checkedAt)>interval||!Array.isArray(payload.rows))throw Error('stale');
        const seen=new Set(previous),fresh=[];
        for(const row of payload.rows){
            const created=timestamp(row?.CRT_DT);
            if(!Number.isFinite(created)||!row.RCPTN_RGN_NM||typeof row.MSG_CN!=='string'||!row.MSG_CN.trim())throw Error('invalid');
            const id=rowId(row);
            if(seen.has(id)||created>payload.checkedAt+60000)continue;
            seen.add(id);
            if(payload.checkedAt-created<21600000)fresh.push({row,created});
        }
        fresh.sort((first,second)=>first.created-second.created);
        return {seen:[...seen].slice(-500),deliver:(previous===null?fresh.slice(-1):fresh).map(item=>item.row)};
    }
    let started=false;
    function start(defaultKey,deliver){
        if(started)return;
        started=true;
        const buttons=['dev-fetch-disaster','safety-alert-refresh'].map(id=>document.getElementById(id)).filter(Boolean);
        const statuses=['dev-disaster-status','safety-alert-status'].map(id=>document.getElementById(id)).filter(Boolean);
        const status=text=>{for(const node of statuses)node.textContent=text;};
        let timer=null,pending=null,seen=null,stopped=false,lastCheck='',nextAt=0,retried=false;
        try{
            const stored=JSON.parse(localStorage.getItem(storageKey));
            if(Array.isArray(stored))seen=stored.slice(-500).map(String);
        }catch{}
        function pause(){
            clearTimeout(timer);timer=null;
            pending?.abort();pending=null;
            for(const button of buttons)button.disabled=false;
        }
        async function refresh(){
            if(stopped||pending||document.hidden||window.ADKRuntime?.staged)return;
            clearTimeout(timer);timer=null;
            if(navigator.onLine===false){status('오프라인 · 연결되면 다시 조회합니다.'+lastCheck);return;}
            const controller=new AbortController();pending=controller;
            let delay=interval;
            const timeout=setTimeout(()=>controller.abort(),15000);
            for(const button of buttons)button.disabled=true;
            status('수성구 재난 문자 조회 중…');
            try{
                const response=await fetch(endpoint,{method:'POST',body:window.ADKApiKeys.get('disaster',defaultKey),credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',cache:'no-store',signal:controller.signal});
                const payload=await response.json();
                if(pending!==controller||controller.signal.aborted)return;
                if(!response.ok)throw Error(payload?.error==='provider'?'provider':'upstream');
                const result=select(payload,Date.now(),seen);
                retried=false;
                result.deliver.forEach((row,index)=>deliver(row,index===0));
                seen=result.seen;
                try{localStorage.setItem(storageKey,JSON.stringify(seen));}catch{}
                lastCheck=' · 마지막 확인 '+new Date(payload.checkedAt).toLocaleString('ko-KR',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',timeZone:'Asia/Seoul'})+' (한국 시간)';
                status((result.deliver.length?`수성구 새 재난 문자 ${result.deliver.length}건 표시`:'수성구 새 재난 문자 없음')+lastCheck);
            }catch(error){
                if(pending!==controller)return;
                const reason=error.name==='AbortError'?'응답 시간 초과':error.message==='provider'?'행정안전부 인증키·활용 승인 확인':error.message==='stale'?'조회 시각과 기기 시간 확인':'연결 또는 응답 오류';
                const transient=error.name==='AbortError'||error.name==='TypeError'||error.message==='upstream';
                if(transient&&!retried){delay=30000;retried=true;}
                status('재난 문자 조회 실패 · '+reason+(delay<interval?' · 30초 후 다시 조회합니다.':'')+lastCheck);
            }finally{
                clearTimeout(timeout);
                if(pending===controller){
                    pending=null;
                    for(const button of buttons)button.disabled=false;
                    nextAt=Date.now()+delay;
                    if(!stopped&&!document.hidden&&navigator.onLine!==false)timer=setTimeout(refresh,delay);
                }
            }
        }
        for(const button of buttons)button.addEventListener('click',refresh);
        document.addEventListener('visibilitychange',()=>{
            if(document.hidden){pause();return;}
            if(stopped||pending||navigator.onLine===false)return;
            clearTimeout(timer);
            const delay=nextAt-Date.now();
            if(delay>0&&delay<=interval)timer=setTimeout(refresh,delay);
            else refresh();
        });
        window.addEventListener('offline',()=>{pause();status('오프라인 · 연결되면 다시 조회합니다.'+lastCheck);});
        window.addEventListener('online',refresh);
        window.addEventListener('adk-api-keys-changed',event=>{if(event.detail.includes('disaster')){pause();refresh();}});
        window.addEventListener('standby-runtime-stop',()=>{stopped=true;pause();},{once:true});
        refresh();
    }
    window.ADKAlerts=Object.freeze({start,rowId,select});
})();
