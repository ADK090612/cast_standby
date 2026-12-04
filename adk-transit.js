(() => {
    'use strict';
    const core=window.ADKTransitCore,element=document.getElementById('transit-info');if(!core||!element)return;
    const STOPS=[{id:'7061022800',name:'대륜중고등학교앞'},{id:'7061022900',name:'대륜중고등학교건너'}];
    const SERVICE_KEY='f707e9d6ab107de2acc312c986b3daa20011bf3a816590245d0442643df0260a';
    const CACHE_KEY='dashboardTransitBusV1',BUDGET_KEY='dashboardTransitBusBudgetV1',DISPLAY_KEY='dashboardTransitDisplayV1',INTERVAL=180000,ROTATION=10000,DAILY_LIMIT=980,MIN_REQUEST_GAP=15000;
    let options=core.displayOptions(readJSON(DISPLAY_KEY));
    let saved={},states={},attempts={},pages={},nextAt={},failures={},errors={},pending=null,controller=null,pollTimer=null,pollDue=0,layoutFrame=null,resizeObserver=null,themeObserver=null,lockMode='untried';
    let stopped=false,started=false,running=false,lastRotation=0,lastSecond=-1,reconnect=false,resumePending=false,resumeForce=false;
    const text=(id,value)=>{const node=document.getElementById(id);if(node&&node.textContent!==value)node.textContent=value;};
    function readJSON(key){try{return JSON.parse(localStorage.getItem(key));}catch{return null;}}
    function persist(key,value){try{localStorage.setItem(key,JSON.stringify(value));}catch{/* Display works when browser storage is unavailable. */}}
    function readSaved(){
        const value=readJSON(CACHE_KEY),now=Date.now();
        for(const stop of STOPS)if(core.validSaved(value?.[stop.id],now)&&(!saved[stop.id]||value[stop.id].fetchedAt>saved[stop.id].fetchedAt)){
            saved[stop.id]=value[stop.id];states[stop.id]='ready';failures[stop.id]=0;errors[stop.id]='';nextAt[stop.id]=value[stop.id].fetchedAt>now?now:value[stop.id].fetchedAt+INTERVAL;
        }
    }
    const retryDelay=id=>Math.min(INTERVAL,30000*2**Math.min(3,Math.max(0,(failures[id]||1)-1)));
    const errorLabel=code=>code==='response'?'버스 API 응답 오류':code==='http-401'||code==='http-403'?'버스 API 인증 오류':code==='http-429'?'버스 API 요청 제한':code==='timeout'?'버스 API 응답 지연':'버스 API 연결 실패';
    function display(){const context=window.ADKTransitContext?.()||{};return core.displayState(options,Number.isFinite(context.now)?context.now:Date.now(),context.lunchEnd);}
    function presentation(){const state=display(),layout=state.replaceMeal?'replace':state.mode==='both'?'both':'meal',root=document.documentElement,changed=root.dataset.transitLayout!==layout;if(changed)root.dataset.transitLayout=layout;return changed;}
    function eligible(){return started&&!stopped&&!window.ADKRuntime?.stopped&&!window.ADKRuntime?.staged&&!document.hidden&&document.documentElement.dataset.theme==='weather'&&!document.body.classList.contains('settings-open')&&display().showTransit;}
    function renderSettings(){
        const mode=document.getElementById('transit-display-mode'),clock=document.getElementById('transit-switch-clock'),time=document.getElementById('transit-switch-time');
        if(mode)mode.value=options.mode;if(clock)clock.value=options.clock;if(time)time.value=options.time;
        const timing=document.getElementById('transit-switch-options'),custom=document.getElementById('transit-custom-time');
        if(timing)timing.hidden=options.mode!=='switch';if(custom)custom.hidden=options.mode!=='switch'||options.clock!=='custom';
        const hints={both:'급식과 대중교통 정보를 함께 표시합니다.',meal:'시간에 관계없이 급식 정보만 표시합니다.',transit:'시간에 관계없이 대중교통 정보만 표시합니다.'};
        text('transit-display-hint',hints[options.mode]||display().time+' 전에는 급식, 이후에는 대중교통 정보를 표시합니다.');
    }
    function changeOptions(){
        const mode=document.getElementById('transit-display-mode')?.value,clock=document.getElementById('transit-switch-clock')?.value,time=document.getElementById('transit-switch-time')?.value;
        if(mode==='switch'&&clock==='custom'&&!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)){renderSettings();return;}
        options=core.displayOptions({mode,clock,time});persist(DISPLAY_KEY,options);renderSettings();sync();
    }
    function renderBus(now){
        for(const stop of STOPS){
            const data=saved[stop.id],view=core.busPage(data,now,pages[stop.id]||0,navigator.onLine!==false);pages[stop.id]=view.page;
            const prefix='transit-bus-'+stop.id;
            for(let index=0;index<2;index++){
                const node=document.getElementById(prefix+'-'+index),row=view.rows[index];
                if(node){node.hidden=!row;if(row){
                    text(prefix+'-'+index+'-route',row.route);text(prefix+'-'+index+'-time',row.time);
                    if(node.dataset.routeKind!==row.kind)node.dataset.routeKind=row.kind;
                    if(node.dataset.arrivalStatus!==row.arrivalStatus)node.dataset.arrivalStatus=row.arrivalStatus;
                    const label=document.getElementById(prefix+'-'+index+'-route');if(label&&label.title!==row.label)label.title=row.label;
                }}
            }
            const status=navigator.onLine===false?'오프라인 · 저장된 노선':states[stop.id]==='quota'?'오늘 조회 한도에 도달함':states[stop.id]==='error'?errorLabel(errors[stop.id])+' · 재시도 중':view.stale&&data?pending?'새 도착 정보 조회 중':'도착 정보 갱신 지연':!data?'불러오는 중':!view.rows.length?'도착 예정 버스 없음':'';
            text(prefix+'-status',status);text(prefix+'-page',view.pages>1?(view.page+1)+' / '+view.pages:'');
            document.getElementById(prefix+'-status')?.toggleAttribute('hidden',!status);
            document.getElementById(prefix+'-page')?.toggleAttribute('hidden',view.pages<=1);
        }
    }
    function renderSubway(now){
        for(const [direction,terminal] of [['UP','문양'],['DOWN','영남대']]){
            const result=core.nextTrains(window.ADKTransitData,now,direction);
            for(let index=0;index<2;index++){
                const id='transit-subway-'+direction+'-'+index,node=document.getElementById(id),train=result.trains[index];
                if(node){node.hidden=!train;if(train){text(id+'-at',core.time(train.seconds));text(id+'-left',core.countdown(train.remaining));text(id+'-destination',train.destination===terminal?'':' · '+train.destination+'행');}}
            }
            const message=result.state==='calendar-missing'?'공휴일 자료 갱신 필요':result.state==='unavailable'?'시간표를 불러오지 못함':result.state==='ended'?'운행 종료':'';
            text('transit-subway-'+direction+'-status',message);document.getElementById('transit-subway-'+direction+'-status')?.toggleAttribute('hidden',!message);
        }
    }
    function tick(){
        if(!started||stopped||window.ADKRuntime?.staged||window.ADKRuntime?.stopped)return;
        const changed=presentation();if(changed||eligible()!==running)sync();
        if(!eligible())return;const now=Date.now(),second=Math.floor(now/1000);if(second===lastSecond)return;lastSecond=second;
        if(!lastRotation)lastRotation=now;
        if(now-lastRotation>=ROTATION){const advance=Math.floor((now-lastRotation)/ROTATION);for(const stop of STOPS)pages[stop.id]=(pages[stop.id]||0)+advance;lastRotation+=advance*ROTATION;}
        renderBus(now);renderSubway(now);
        // Reuse the home clock as a watchdog if a backgrounded tab loses its scheduled callback.
        if(!pending&&pollDue&&(now>=pollDue+1000||pollDue>now+INTERVAL+1000))refresh();
    }
    function layout(){
        layoutFrame=null;if(!eligible())return;
        const air=document.getElementById('air-quality')?.getBoundingClientRect(),meal=document.getElementById('simple-meal'),bounds=meal?.getBoundingClientRect();
        const rootStyle=getComputedStyle(document.documentElement),safe=name=>parseFloat(rootStyle.getPropertyValue('--safe-'+name))||0;
        const safeTop=safe('top'),safeLeft=safe('left'),safeRight=safe('right'),edge=innerWidth<=640?12:24;
        let top=Math.max(safeTop+112,(air?.bottom||safeTop+88)+16);
        if(innerWidth<=480){
            const design=document.documentElement.dataset.weatherDesign,clock=document.getElementById(design==='simple'?'simple-weather-clock':design==='modern'?'weather-modern-clock':'default-clock-widget'),rect=clock?.getBoundingClientRect();
            if(rect?.height&&rect.bottom<innerHeight*.5)top=Math.max(top,rect.bottom+14);
        }
        const withMeal=bounds&&bounds.width>0&&bounds.height>0&&getComputedStyle(meal).display!=='none';
        const replacement=display().replaceMeal;
        const bottom=withMeal?replacement?innerHeight-bounds.bottom:innerHeight-bounds.top+14:replacement?safe('bottom')+(innerWidth<=640?160:32):Math.max(24,innerHeight*.53);
        for(const [property,value] of [['--transit-bottom',bottom+'px'],['--transit-max-height',Math.max(60,innerHeight-bottom-top)+'px']])if(element.style.getPropertyValue(property)!==value)element.style.setProperty(property,value);
        // A meal-card resize transition may temporarily be wider than a narrow viewport.
        if(withMeal){const right=Math.max(safeRight+edge,innerWidth-bounds.right),limit=innerWidth<=480&&!replacement?innerWidth/2-16:innerWidth-safeLeft-right-edge;element.style.width=Math.max(0,Math.min(bounds.width,limit))+'px';element.style.right=right+'px';}else{element.style.removeProperty('width');element.style.removeProperty('right');}
    }
    function requestLayout(){if(!eligible()||layoutFrame!==null)return;layoutFrame=requestAnimationFrame(layout);}
    function cancelPoll(){if(pollTimer!==null)clearTimeout(pollTimer);pollTimer=null;pollDue=0;}
    function schedule(){
        cancelPoll();if(!eligible()||navigator.onLine===false)return;
        const now=Date.now(),due=Math.min(...STOPS.map(stop=>nextAt[stop.id]||now));
        const delay=Math.max(1000,Math.min(INTERVAL,due-now));pollDue=now+delay;
        pollTimer=setTimeout(()=>{pollTimer=null;pollDue=0;refresh();},delay);
    }
    function reserve(stop,now,force){
        const day=core.koreanDate(now).dateKey,stored=readJSON(BUDGET_KEY);
        const budget=stored?.day===day&&Number.isInteger(stored.count)&&stored.count>=0?stored:{day,count:0,attempts:{}};
        const valid=value=>Number.isFinite(value)&&value>0&&value<=now+1000?value:0;
        const previous=Math.max(valid(attempts[stop.id]),valid(Number(budget.attempts?.[stop.id])));
        const wait=force||states[stop.id]==='paused'||!saved[stop.id]?MIN_REQUEST_GAP:states[stop.id]==='error'?retryDelay(stop.id):INTERVAL;
        if(now-previous<wait){nextAt[stop.id]=previous+wait;return false;}
        if(budget.count>=DAILY_LIMIT){states[stop.id]='quota';nextAt[stop.id]=now+(86400-core.koreanDate(now).seconds)*1000;return false;}
        budget.count++;budget.attempts={...budget.attempts,[stop.id]:now};attempts[stop.id]=now;nextAt[stop.id]=now+MIN_REQUEST_GAP;persist(BUDGET_KEY,budget);return true;
    }
    async function refresh({force=false}={}){
        if(!eligible())return;
        if(pending){if(controller?.signal.aborted){resumePending=true;resumeForce=resumeForce||force;}return pending;}
        readSaved();if(navigator.onLine===false){tick();return;}
        const taskController=new AbortController(),signal=taskController.signal;controller=taskController;
        const action=async()=>{
            signal.throwIfAborted();readSaved();const now=Date.now();
            await Promise.all(STOPS.map(async stop=>{
                const current=saved[stop.id];
                if(nextAt[stop.id]>now+INTERVAL+1000)nextAt[stop.id]=now;
                if(force&&current&&now-current.fetchedAt>=0&&now-current.fetchedAt<MIN_REQUEST_GAP)return;
                if(!force&&now<(nextAt[stop.id]||0))return;
                if(!reserve(stop,now,force))return;
                const url=new URL('https://apis.data.go.kr/6270000/dbmsapi02/getRealtime02');url.search=new URLSearchParams({serviceKey:SERVICE_KEY,bsId:stop.id});
                let reason='network';
                try{
                    const response=await fetch(url,{cache:'no-store',signal:AbortSignal.any([signal,AbortSignal.timeout(15000)])});if(!response.ok){reason='http-'+response.status;throw Error('버스 조회 실패');}
                    reason='response';
                    const rows=core.normalizeBus(await response.json());signal.throwIfAborted();if(!eligible())return;
                    const fetchedAt=Date.now();saved[stop.id]={version:1,fetchedAt,rows};states[stop.id]='ready';failures[stop.id]=0;errors[stop.id]='';nextAt[stop.id]=fetchedAt+INTERVAL;persist(CACHE_KEY,saved);
                }catch(error){
                    if(signal.aborted){states[stop.id]='paused';nextAt[stop.id]=attempts[stop.id]+MIN_REQUEST_GAP;}
                    else if(eligible()){states[stop.id]='error';failures[stop.id]=(failures[stop.id]||0)+1;errors[stop.id]=error?.name==='TimeoutError'?'timeout':reason;nextAt[stop.id]=attempts[stop.id]+retryDelay(stop.id);}
                }
            }));
        };
        // Defer execution until pending is assigned, including synchronous lock-access errors.
        pending=Promise.resolve().then(async()=>{
            let entered=false;
            try{
                if(window.location?.protocol==='file:'){lockMode='file-direct';entered=true;await action();}
                else{
                    let manager,request;
                    try{manager=navigator.locks;request=manager?.request;}
                    catch{lockMode='fallback';entered=true;await action();return;}
                    if(typeof request==='function'){
                        lockMode='waiting';
                        try{await request.call(manager,'adk-daegu-bus',{signal:AbortSignal.any([signal,AbortSignal.timeout(10000)])},async()=>{entered=true;lockMode='shared';await action();});}
                        catch(error){if(entered||signal.aborted)throw error;lockMode='fallback';entered=true;await action();}
                    }else{lockMode='unavailable';entered=true;await action();}
                }
            }catch{
                if(!signal.aborted&&eligible())for(const stop of STOPS){states[stop.id]='error';errors[stop.id]='scheduler';failures[stop.id]=(failures[stop.id]||0)+1;nextAt[stop.id]=Date.now()+retryDelay(stop.id);}
            }
        }).finally(()=>{
            pending=null;controller=null;lastSecond=-1;
            if(eligible()){
                // Arm recovery before rendering so a display error cannot silently stop polling.
                schedule();tick();
                if(resumePending){const force=resumeForce;resumePending=false;resumeForce=false;refresh({force});}
            }
        });
        return pending;
    }
    function sync(){
        if(!started||stopped)return;presentation();renderSettings();
        const active=eligible();element.hidden=!active;
        if(active===running){if(active)requestLayout();return;}
        running=active;lastSecond=-1;lastRotation=Date.now();
        if(active){readSaved();tick();requestLayout();const force=reconnect;reconnect=false;refresh({force});}
        else{cancelPoll();controller?.abort();if(layoutFrame!==null)cancelAnimationFrame(layoutFrame);layoutFrame=null;}
    }
    function restored(){reconnect=true;if(eligible()){reconnect=false;refresh({force:true});}}
    function offline(){controller?.abort();cancelPoll();lastSecond=-1;tick();}
    function storage(event){
        if(event.key===DISPLAY_KEY||event.key===null){options=core.displayOptions(readJSON(DISPLAY_KEY));renderSettings();sync();}
        if(['dashboardBellSchedule','dashboardActiveBellSchedule','dashboardBellSchedules'].includes(event.key)){renderSettings();sync();return;}
        if(event.key!==CACHE_KEY&&event.key!==null)return;if(event.key===null){saved={};nextAt={};controller?.abort();}else readSaved();lastSecond=-1;tick();
    }
    function bellChanged(){renderSettings();sync();}
    function start(){
        if(started||stopped||window.ADKRuntime?.staged)return;started=true;
        themeObserver=new MutationObserver(sync);themeObserver.observe(document.documentElement,{attributes:true,attributeFilter:['data-theme','data-weather-design']});
        if(window.ResizeObserver){resizeObserver=new ResizeObserver(requestLayout);for(const id of ['air-quality','simple-meal','transit-info']){const target=document.getElementById(id);if(target)resizeObserver.observe(target);}}
        renderSettings();sync();
    }
    function stop(){
        if(stopped)return;stopped=true;running=false;element.hidden=true;cancelPoll();controller?.abort();
        if(layoutFrame!==null)cancelAnimationFrame(layoutFrame);layoutFrame=null;resizeObserver?.disconnect();themeObserver?.disconnect();
        for(const [target,type,handler] of listeners)target.removeEventListener(type,handler);
    }
    const listeners=[[window,'load',start],[window,'standby-stage-activated',start],[window,'standby-settings-visibility-change',sync],[window,'standby-bell-schedule-change',bellChanged],[document,'visibilitychange',sync],[window,'standby-network-restored',restored],[window,'offline',offline],[window,'storage',storage],[window,'resize',requestLayout],[window,'standby-runtime-stop',stop],[window,'pagehide',stop]];
    for(const id of ['transit-display-mode','transit-switch-clock','transit-switch-time']){const control=document.getElementById(id);if(control)listeners.push([control,'change',changeOptions]);}
    for(const [target,type,handler] of listeners)target.addEventListener(type,handler);
    window.ADKTransit=Object.freeze({tick,refresh,settingsChanged:bellChanged,snapshot:()=>({running,stopped,busy:Boolean(pending),polling:pollTimer!==null,nextPollAt:pollDue||null,lockMode,display:{...display(),clock:options.clock},rotationMs:ROTATION,refreshMs:INTERVAL,stops:STOPS.map(stop=>({...stop,state:states[stop.id]||'empty',fetchedAt:saved[stop.id]?.fetchedAt||null,lastAttempt:attempts[stop.id]||null,nextRefreshAt:nextAt[stop.id]||null,error:errors[stop.id]||null,failures:failures[stop.id]||0,page:pages[stop.id]||0,routeCount:saved[stop.id]?.rows.length||0}))})});
    if(document.readyState==='complete')start();
})();
