/* Event-driven dashboard status. No extra requests, fetch interception or frame loop. */
(() => {
    'use strict';
    const TTL={neis:26*3600000,weather:2*3600000,radar:35*60000,bus:3*60000};
    const LABEL={neis:'나이스',weather:'날씨',radar:'기상청',bus:'버스'};
    const channels=new Map(),controller=new AbortController();
    let node=null,timer=null,stopped=false,simulation=null,lastKey='',unread=0,updateAvailable=false,historyOpen=false;
    let mediaProgressFill=null;
    const mediaWaves=[];
    let progressObserver=null;const progressWaves=[],progressMotion=window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const cacheLabels={preparing:'캐시 준비 중',running:'캐시 다운로드 중',paused:'캐시 일시 정지',checking:'캐시 확인 중',committing:'캐시 저장 중',cancelling:'캐시 취소 중',complete:'캐시 저장 완료'};
    let cacheBanner=null,cacheCloseTimer=null;
    const allowed=()=>!stopped&&!window.ADKRuntime?.staged&&!window.ADKRuntime?.stopped;
    function snapshot(now=Date.now()){
        const online=simulation?.online??navigator.onLine!==false;
        const connection=navigator.connection||navigator.mozConnection||navigator.webkitConnection;
        const type=simulation?.type??connection?.type;
        const wifi=!online||['none','ethernet','cellular','bluetooth','wimax'].includes(type)?'absent':type==='wifi'?'connected':'unknown';
        const services=Object.keys(TTL).map((id,index)=>{
            const entries=Array.from(channels.values()).filter(value=>value.service===id);
            const healthy=online&&(simulation?index<simulation.services:entries.some(value=>value.ok&&value.until>now));
            const ready=simulation?index<simulation.services:entries.some(value=>value.readyUntil>now);
            return {id,label:LABEL[id],healthy,ready};
        });
        return {online,wifi,services,count:services.filter(value=>value.healthy).length,readiness:services.filter(value=>value.ready).length*25,simulated:!!simulation,unread,updateAvailable,historyOpen};
    }
    function schedule(){
        if(timer!==null)clearTimeout(timer);timer=null;
        if(!allowed()||document.hidden||simulation)return;
        const now=Date.now(),next=Math.min(...Array.from(channels.values()).flatMap(value=>[value.until,value.readyUntil]).filter(value=>value>now));
        if(Number.isFinite(next))timer=setTimeout(()=>{timer=null;render();},Math.min(2147483647,Math.max(1,next-now+1)));
    }
    function render(){
        if(!allowed())return;
        const state=snapshot(),key=JSON.stringify(state);
        if(node&&lastKey!==key){
            lastKey=key;node.dataset.online=String(state.online);node.dataset.wifi=state.wifi;node.dataset.persistent=String(state.wifi==='absent');node.dataset.unread=String(unread>0);node.dataset.updateAvailable=String(updateAvailable);node.dataset.historyOpen=String(historyOpen);
            const names=state.services.filter(value=>value.healthy).map(value=>value.label).join('·')||'없음';
            const wifi=state.wifi==='connected'?'Wi-Fi 연결됨':state.wifi==='absent'?'Wi-Fi 연결 없음':'인터넷 연결됨 · Wi-Fi 종류 확인 불가';
            const label=wifi+' · 정상 수신 '+state.count+'/4 ('+names+') · 유효 데이터 '+state.readiness+'%'+(updateAvailable?' · 업데이트 있음':'')+(unread?' · 새 알림 '+unread+'개':'')+(state.simulated?' · 시험 중':'');
            const button=node.querySelector('button');button.title=label;button.setAttribute('aria-label',label);
            node.querySelectorAll('[data-service-dot]').forEach((dot,index)=>dot.setAttribute('opacity',index<state.count?'1':'.22'));
            node.querySelector('[data-service-ring]').setAttribute('stroke-dasharray',(state.readiness*1.58).toFixed(2)+' 158');
            node.querySelector('[data-wifi-slash]').setAttribute('opacity',state.wifi==='absent'?'1':'0');
        }
        schedule();syncProgressWaves();
    }
    function clearCacheBanner(){
        if(cacheCloseTimer!==null)clearTimeout(cacheCloseTimer);
        cacheCloseTimer=null;
        if(cacheBanner)cacheBanner.hidden=true;
    }
    function setCacheProgress(phase,percent){
        if(!cacheBanner||!allowed())return false;
        if(!Object.hasOwn(cacheLabels,phase)){clearCacheBanner();return false;}
        if(cacheCloseTimer!==null)clearCacheBanner();
        if(cacheBanner.dataset.phase!==phase){
            cacheBanner.dataset.phase=phase;
            cacheBanner.querySelector('.font-semibold').textContent=cacheLabels[phase];
        }
        const value=cacheBanner.querySelector('.service-operation-value');
        const amount=phase==='complete'?100:Math.min(99,Math.max(0,percent??0));
        if(value.textContent!==amount+'%'){
            value.textContent=amount+'%';
            cacheBanner.querySelector('.service-operation-fill').style.width=amount+'%';
            value.setAttribute('aria-valuenow',String(amount));
        }
        if(cacheBanner.hidden)cacheBanner.hidden=false;
        if(phase==='complete')cacheCloseTimer=setTimeout(clearCacheBanner,1600);
        return true;
    }
    function stopProgressWaves(){clearWaves(progressWaves);}
    function clearWaves(group){
        for(const wave of group){wave.animation.onfinish=null;wave.animation.cancel();wave.element.remove();}
        group.length=0;
    }
    function animateProgressWave(group,wave,previous){
        const sample=()=>({x:-42+Math.random()*174,y:.42+Math.random()*.72,opacity:.3+Math.random()*.55}),first=previous||sample(),last=sample();
        const frames=[first,sample(),last].map(value=>({transform:'translateX('+value.x+'%) scaleY('+value.y+')',opacity:value.opacity}));
        const animation=wave.element.animate(frames,{duration:5200+Math.random()*3600,easing:'ease-in-out',fill:'both'});
        wave.animation=animation;
        animation.onfinish=()=>{if(!group.includes(wave))return;animation.onfinish=null;animateProgressWave(group,wave,last);animation.cancel();};
    }
    function syncWaveGroup(group,fill){
        const visible=allowed()&&!document.hidden&&!progressMotion?.matches&&!document.body?.classList.contains('low-performance-mode')&&fill?.animate;
        if(visible&&group.length&&group[0].fill===fill)return;
        clearWaves(group);
        if(!visible)return;
        for(let index=0;index<3;index++){
            const element=document.createElement('span');element.className='service-progress-wave';element.setAttribute('aria-hidden','true');fill.appendChild(element);
            const wave={element,fill,animation:null};group.push(wave);animateProgressWave(group,wave);
        }
    }
    function setMediaProgress(fill){
        mediaProgressFill=fill;
        syncWaveGroup(mediaWaves,fill);
    }
    function refreshWaves(){
        syncProgressWaves();
        if(mediaProgressFill)syncWaveGroup(mediaWaves,mediaProgressFill);
    }
    function syncProgressWaves(){
        const banner=node?.querySelector('#update-notification'),progress=node?.querySelector('#update-notification-progress');
        const updating=banner&&!banner.classList.contains('hidden');
        const cache=node?.querySelector('#cache-notification');
        const downloading=cache&&!cache.hidden&&['preparing','running','checking','committing'].includes(cache.dataset?.phase);
        const fill=updating ? progress&&!progress.classList.contains('hidden')&&progress.querySelector('#update-notification-fill')
                            : downloading&&cache.querySelector('.service-operation-fill');
        syncWaveGroup(progressWaves,historyOpen?null:fill);
    }
    function report(service,ok,{channel=service,at=Date.now(),cached=false}={}){
        if(!allowed()||!Object.hasOwn(TTL,service)||typeof channel!=='string'||channel.length>80)return;
        const now=Date.now();if(!Number.isFinite(at)||at>now+1000||at<0)return;
        const key=service+':'+channel,prior=channels.get(key),until=at+TTL[service];
        channels.set(key,{service,ok:cached?prior?.ok===true:ok===true,until:cached?prior?.until||0:ok===true?until:0,readyUntil:ok===true?Math.max(prior?.readyUntil||0,until):prior?.readyUntil||0});
        render();
    }
    function setUnread(value){if(!allowed()||!Number.isInteger(value)||value<0)return;unread=value;render();}
    function setUpdateAvailable(value){if(!allowed()||typeof value!=='boolean')return;updateAvailable=value;render();}
    function setHistoryOpen(value){if(!allowed()||typeof value!=='boolean')return;historyOpen=value;render();}
    function presentNotification(pill,type,source=type){
        if(!allowed()||!node||!pill)return;
        pill.classList.add('service-surface','service-notification-preview');
        pill.classList.toggle('service-update-preview',type==='update');
        node.dataset.previewType=type==='update'?'update':'notification';
        node.dataset.previewSource=source;
        if(pill.parentElement!==node)node.appendChild(pill);
        const banner=document.getElementById('update-notification');
        return !(type==='update'&&banner?.parentElement===node&&!banner.classList.contains('hidden'));
    }
    function simulate(value){
        if(!window.__dashboardDeveloperOptionsEnabled?.())return false;
        if(value&&(!Number.isInteger(value.services)||value.services<0||value.services>4||!['wifi','none','unknown','ethernet'].includes(value.type)||typeof value.online!=='boolean'))return false;
        simulation=value?{...value}:null;render();return true;
    }
    function mount(){
        if(!allowed()||node||!document.body)return;
        node=document.createElement('div');node.id='service-status';node.className='service-status-zone';
        node.innerHTML='<button type="button" class="service-status-icon" aria-label="연결 상태"><svg viewBox="0 0 80 88" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path class="service-ring-track" d="M11 62a32 32 0 1 1 58 0" stroke-width="5" pathLength="158"/><path data-service-ring d="M11 62a32 32 0 1 1 58 0" stroke-width="5" pathLength="158" stroke-dasharray="0 158"/><g class="service-wifi" stroke-width="4.5"><path d="M22 42a27 27 0 0 1 36 0M28 49a18 18 0 0 1 24 0M34 56a9 9 0 0 1 12 0"/><circle cx="40" cy="62" r="2.925" fill="currentColor" stroke="none"/></g><path data-wifi-slash d="m24 34 31 31" stroke-width="4.5" opacity="0"/><g fill="currentColor" stroke="none"><circle data-service-dot cx="22" cy="73" r="3.1"/><circle data-service-dot cx="34" cy="77" r="3.1"/><circle data-service-dot cx="46" cy="77" r="3.1"/><circle data-service-dot cx="58" cy="73" r="3.1"/></g></svg></button>';
        document.body.appendChild(node);
        const lens=document.createElement('div');lens.className='service-liquid-lens';lens.setAttribute('aria-hidden','true');
        lens.innerHTML='<div class="notification-wave">'+ '<span></span>'.repeat(6)+'</div>';
        node.prepend(lens);
        const button=node.querySelector('button');
        button.setAttribute('aria-controls','custom-notification-pill custom-notification-container quick-settings-panel');
        const updateDot=document.createElement('span');updateDot.className='service-update-dot';updateDot.setAttribute('aria-hidden','true');button.prepend(updateDot);
        const dot=document.createElement('span');dot.className='service-alert-dot';dot.setAttribute('aria-hidden','true');button.appendChild(dot);
        const banner=document.getElementById('update-notification');
        if(banner){banner.classList.add('service-surface','service-update-banner');node.appendChild(banner);}
        const header=document.getElementById('update-notification-header');
        if(header){header.classList.add('service-update-status');node.appendChild(header);}
        const progress=document.getElementById('update-notification-progress'),remaining=document.getElementById('update-notification-remaining');
        if(progress){progress.setAttribute('aria-hidden','true');progress.setAttribute('aria-live','off');node.appendChild(progress);}
        if(remaining){remaining.setAttribute('role','timer');remaining.setAttribute('aria-live','off');remaining.setAttribute('aria-label','강제 업데이트까지 남은 시간');node.appendChild(remaining);button.setAttribute('aria-describedby',remaining.id);}
        cacheBanner=document.getElementById('cache-notification');
        if(cacheBanner){
            const loader=header?.querySelector('.service-loader-slot');
            if(loader)cacheBanner.querySelector('.service-update-status').appendChild(loader.cloneNode(true));
            node.appendChild(cacheBanner);
        }
        if(typeof MutationObserver!=='undefined'){progressObserver=new MutationObserver(refreshWaves);for(const target of [banner,progress,cacheBanner,document.body])if(target)progressObserver.observe(target,{attributes:true,attributeFilter:['class','hidden','data-phase']});}
        progressMotion?.addEventListener?.('change',refreshWaves,{signal:controller.signal});
        button.addEventListener('click',()=>{if(typeof window.activateServiceStatus==='function')window.activateServiceStatus();else document.getElementById('notification-toggle')?.click();},{signal:controller.signal});
        render();
    }
    function stop(){clearCacheBanner();cacheBanner=null;stopProgressWaves();setMediaProgress(null);progressObserver?.disconnect();progressObserver=null;const banner=node?.querySelector('#update-notification'),progress=node?.querySelector('#update-notification-progress'),remaining=node?.querySelector('#update-notification-remaining');const header=node?.querySelector('#update-notification-header');if(header&&banner?.firstElementChild)banner.firstElementChild.prepend(header);if(remaining)progress?.querySelector('#update-notification-time')?.appendChild(remaining);if(progress&&banner?.firstElementChild)banner.firstElementChild.insertBefore(progress,banner.firstElementChild.lastElementChild);stopped=true;if(timer!==null)clearTimeout(timer);timer=null;controller.abort();for(const id of ['custom-notification-pill','update-notification','cache-notification']){const surface=node?.querySelector('#'+id);if(surface)document.body.appendChild(surface);}node?.remove();node=null;channels.clear();}
    const listen=(type,fn)=>window.addEventListener(type,fn,{signal:controller.signal});
    for(const type of ['online','offline'])listen(type,()=>{simulation=null;if(type==='offline')for(const value of channels.values()){value.ok=false;value.until=0;}render();});
    const connection=navigator.connection||navigator.mozConnection||navigator.webkitConnection;
    connection?.addEventListener('change',()=>{simulation=null;render();},{signal:controller.signal});
    document.addEventListener('visibilitychange',render,{signal:controller.signal});
    listen('standby-developer-options-change',event=>{if(!event.detail?.enabled){simulation=null;render();}});
    listen('standby-runtime-stop',stop);listen('standby-stage-activated',mount);
    document.addEventListener('DOMContentLoaded',mount,{once:true,signal:controller.signal});
    window.ADKServiceStatus=Object.freeze({report,snapshot,simulate,setMediaProgress,setUnread,setUpdateAvailable,setHistoryOpen,setCacheProgress,presentNotification,clearSimulation:()=>{simulation=null;render();}});
    if(document.readyState!=='loading')mount();
})();
