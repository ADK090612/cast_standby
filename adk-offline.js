(() => {
    'use strict';
    const cacheName = 'adk-standby-offline-v2:' + new URL('./', location.href).pathname;
    const deletedKey='dashboardOfflineCacheDeleted:'+new URL('./',location.href).pathname;
    const status = document.getElementById('offline-cache-status');
    const cacheButton = document.getElementById('offline-cache-btn');
    const zipButton = document.getElementById('offline-download-btn');
    const clearButton = document.getElementById('offline-cache-clear-btn');
    const progressPanels=[...document.querySelectorAll('[data-offline-progress]')];
    const progressBindings=progressPanels.map(panel=>({panel,value:panel.querySelector('[data-offline-progress-value]'),track:panel.querySelector('[data-offline-progress-track]'),fill:panel.querySelector('[data-offline-progress-fill]')}));
    const canCache = /^https?:$/.test(location.protocol) && window.isSecureContext && 'caches' in window && 'serviceWorker' in navigator;
    let lastProgressAt=0,lastProgressLabel='',lastStatusProgress=null,lastStatusMessage='';
    let operationNotifications=false,operationSettingsView='offline',operationKind='other',operationPaused=false,operationCommitting=false,pausePromise=null,resolvePause=null;
    const cacheActionButtons=[...document.querySelectorAll('[data-offline-cache-action]')];
    function progressPercent(progress){return progress?.total>0?Math.min(progress.done<progress.total?99:100,Math.max(0,Math.round(progress.done/progress.total*100))):null;}
    function setStatus(message,progress=null) {
        if(shuttingDown)return;
        lastStatusMessage=message;lastStatusProgress=progress;
        const displayed=operationPaused?'캐싱이 일시 정지되었습니다.':message;
        if(status.textContent!==displayed)status.textContent=displayed;
        const percent=progressPercent(progress);
        for(const {panel,value,track,fill} of progressBindings) {
            panel.hidden=!message;
            const label=percent===null?'':percent+'%';if(value.textContent!==label)value.textContent=label;
            track.hidden=percent===null;
            if(percent!==null){if(track.getAttribute('aria-valuenow')!==String(percent))track.setAttribute('aria-valuenow',String(percent));if(fill.style.width!==label)fill.style.width=label;}
            else track.removeAttribute('aria-valuenow');
        }
        if(operationNotifications)notifyOffline(displayed,{progress,quiet:true,state:operationPaused?'paused':'running'});
    }
    function setProgress(done,total,label) {
        const now=performance.now();
        if(done<total&&label===lastProgressLabel&&now-lastProgressAt<150)return;
        lastProgressAt=now;lastProgressLabel=label;setStatus(label,{done,total});
    }
    let busy=false,operationController=null,operationPromise=null,shuttingDown=false,cacheChecking=false;
    const resetKey='dashboardOfflineReset:'+new URL('./',location.href).pathname;
    function requestSignal(milliseconds){return operationController?AbortSignal.any([operationController.signal,AbortSignal.timeout(milliseconds)]):AbortSignal.timeout(milliseconds);}
    window.addEventListener('storage',event=>{
        if(event.key===resetKey||event.key===null)operationController?.abort();
        if(event.key===deletedKey||event.key===null)refreshCacheControls().catch(error=>console.error('ADK cache controls:',error));
    });
    function syncOperationControls(){
        const blocked=busy;
        zipButton.disabled=blocked;cacheButton.disabled=blocked||!canCache;clearButton.disabled=blocked||!canCache;
        const state=cacheControlState();
        for(const button of cacheActionButtons){
            button.parentElement.hidden=!state;
            button.disabled=!state||state.cancelling||state.committing;
            if(button.dataset.offlineCacheAction==='pause')button.textContent=state?.paused?'재개':'일시 정지';
        }
    }
    function cacheControlState(){return busy&&operationKind==='cache'?{paused:operationPaused,cancelling:!!operationController?.signal.aborted,committing:operationCommitting}:null;}
    function releaseCachePause(){operationPaused=false;resolvePause?.();resolvePause=null;pausePromise=null;}
    async function cacheCheckpoint(){
        operationController?.signal.throwIfAborted();
        while(operationPaused){await pausePromise;operationController?.signal.throwIfAborted();}
    }
    function pauseCache(){
        const state=cacheControlState();if(!state||state.paused||state.cancelling||state.committing)return false;
        operationPaused=true;pausePromise=new Promise(resolve=>{resolvePause=resolve;});
        syncOperationControls();setStatus(lastStatusMessage,lastStatusProgress);return true;
    }
    function resumeCache(){
        const state=cacheControlState();if(!state||!state.paused||state.cancelling)return false;
        releaseCachePause();syncOperationControls();setStatus(lastStatusMessage,lastStatusProgress);return true;
    }
    function cancelCache(){
        const state=cacheControlState();if(!state||state.cancelling||state.committing)return false;
        operationController.abort();syncOperationControls();setStatus('캐싱을 취소하고 있습니다…',lastStatusProgress);return true;
    }
    function cachePhase(state,progress){
        if(state==='complete')return 'complete';
        if(state!=='running'&&state!=='paused')return null;
        if(operationController?.signal.aborted)return 'cancelling';
        if(operationPaused)return 'paused';
        if(operationCommitting)return 'committing';
        if(!progress)return 'preparing';
        return cacheChecking?'checking':'running';
    }
    function notifyOffline(message,{progress=null,quiet=false,state='status'}={}){
        if(!message||typeof addCustomNotification!=='function')return;
        let item=appNotifications.find(item=>item.offlineCache===true);
        const existing=!!item;
        // A dismissed progress alert stays dismissed until the operation finishes.
        if(quiet&&!item)return;
        const percent=progressPercent(progress);
        const cachePreview=operationKind==='cache'&&!!window.ADKServiceStatus?.setCacheProgress;
        const text=percent===null?message:message+' · '+percent+'% ('+progress.done+'/'+progress.total+')';
        const settingsView='offline';
        if(item){
            item.message=text;item.settingsView=settingsView;
        }else{
            item=addCustomNotification('general','오프라인',text,undefined,settingsView,{source:'offline',suppressPreview:cachePreview});
            if(item)item.offlineCache=true;
        }
        if(!item)return;
        item.offlineProgress=percent===null?null:{done:progress.done,total:progress.total,percent};item.offlineState=state;
        item.offlineOperation=state==='running'||state==='paused'?cacheControlState():null;
        const banner=cachePreview&&window.ADKServiceStatus.setCacheProgress(cachePhase(state,progress),percent);
        item.offlineBanner=banner&&!!item.offlineOperation;
        if(quiet){updateNotificationContent(item);return;}
        item.read=notificationListIsOpen();updateNotificationUI();
        // Fall back to the normal preview for errors, cancellation or a missing status host.
        if((existing||cachePreview)&&!banner&&!notificationListIsOpen())showNotificationPill(item);
        else updateNotificationContent(item);
    }

    function retryDelay(response,attempt){
        const header=response?.headers.get('Retry-After');
        if(header){
            const seconds=Number(header),delay=Number.isFinite(seconds)?seconds*1000:Date.parse(header)-Date.now();
            if(Number.isFinite(delay))return Math.max(0,delay);
        }
        return 750*2**attempt+Math.random()*250;
    }
    function waitForRetry(milliseconds,signal){
        signal?.throwIfAborted();
        return new Promise((resolve,reject)=>{
            const cleanup=()=>signal?.removeEventListener('abort',abort);
            const timer=setTimeout(()=>{cleanup();resolve();},milliseconds);
            const abort=()=>{clearTimeout(timer);cleanup();reject(signal.reason);};
            signal?.addEventListener('abort',abort,{once:true});
        });
    }
    async function fetchWithRetry(url,options={},milliseconds=30000,read=response=>response){
        for(let attempt=0;attempt<3;attempt++){
            await cacheCheckpoint();
            let response,delay;
            try{
                response=await fetch(url,{...options,signal:requestSignal(milliseconds)});
                if(![408,429,500,502,503,504].includes(response.status)||attempt===2)return await read(response);
                delay=retryDelay(response,attempt);
                // Long server cooldowns fail visibly rather than leaving a download waiting indefinitely.
                if(delay>30000)return await read(response);
                await response.body?.cancel();
            }catch(error){
                operationController?.signal.throwIfAborted();
                if(attempt===2||!['TypeError','TimeoutError'].includes(error.name))throw error;
                delay=retryDelay(null,attempt);
            }
            if(operationNotifications)setStatus('일시적 연결 오류 · 다시 시도 중 ('+(attempt+1)+'/2)',lastStatusProgress);
            await waitForRetry(delay,operationController?.signal);
        }
    }

    let downloadModule;
    async function downloadPackage() {
        if (!window.ADKOfflineDownload) {
            if (!downloadModule) downloadModule=new Promise((resolve,reject)=>{
                const script=document.createElement('script'); script.src=new URL('./adk-download.js',location.href).href;
                script.onload=()=>window.ADKOfflineDownload?resolve():reject(new Error('다운로드 모듈이 올바르지 않습니다.'));
                script.onerror=()=>reject(new Error('adk-download.js 파일을 읽지 못했습니다. HTML과 함께 보관하세요.'));
                document.head.append(script);
            }).catch(error=>{downloadModule=null;throw error});
            await downloadModule;
        }
        await window.ADKOfflineDownload(setStatus,(done,total)=>setProgress(done,total,'ZIP 생성 중'),operationController?.signal);
    }

    function registerWorker() {
        if (!canCache) return Promise.reject(new Error('브라우저 캐싱은 HTTPS 또는 localhost에서 사용할 수 있습니다. 파일 직접 실행 시 ZIP 패키지를 이용하세요.'));
        return navigator.serviceWorker.register('./sw.js', {scope:'./', updateViaCache:'none'});
    }
    async function activeWorker(registration) {
        const signal=operationController?.signal;signal?.throwIfAborted();
        const worker = registration.installing || registration.waiting || registration.active;
        if (!worker) throw new Error('서비스 워커를 활성화하지 못했습니다.');
        if (worker.state === 'activated') return;
        await new Promise((resolve, reject) => {
            const timer = setTimeout(() => { cleanup(); reject(new Error('서비스 워커 활성화 시간이 초과되었습니다.')); }, 20000);
            const check = () => {
                if (worker.state === 'activated') { cleanup(); resolve(); }
                else if (worker.state === 'redundant') { cleanup(); reject(new Error('서비스 워커를 활성화하지 못했습니다.')); }
            };
            const abort=()=>{cleanup();reject(signal.reason);};
            function cleanup() { clearTimeout(timer); worker.removeEventListener('statechange', check);signal?.removeEventListener('abort',abort); }
            signal?.addEventListener('abort',abort,{once:true});
            worker.addEventListener('statechange', check);
            check();
        });
    }
    async function readCacheInfo(){
        if(!canCache)return null;
        const keys=await caches.keys();
        for(const key of [cacheName,'adk-standby-offline-v1:'+new URL('./',location.href).pathname]){
            if(!keys.includes(key))continue;
            const response=await caches.match(new URL('./__adk_offline_status__',location.href),{cacheName:key});
            if(response){const info=await response.json();return {...info,cacheName:info.cacheName||key};}
        }
        return null;
    }
    async function refreshCacheControls(){
        const info=await readCacheInfo();
        const saved=info&&await caches.match(info.pageURL,{cacheName:info.cacheName});
        cacheButton.hidden=!canCache||!!saved;clearButton.hidden=!canCache||!saved;
        return saved?info:null;
    }
    async function initializeCache(){
        if(window.ADKRuntime?.staged){window.addEventListener('standby-stage-activated',initializeCache,{once:true});return;}
        const bootNotice='dashboardOfflineBootCacheNotice:'+new URL('./',location.href).pathname;
        try{if(sessionStorage.getItem(bootNotice)==='1'){sessionStorage.removeItem(bootNotice);notifyOffline('브라우저 캐싱 완료',{state:'complete'});}}catch{}
        try{
            if(!canCache){await refreshCacheControls();return;}
            const saved=await refreshCacheControls();
            const shipped=window.ADKOfflineResources;
            // Older releases only reloaded the page when installing an update.
            // Finish that upgrade here if the newly loaded app still has an old cache.
            if(saved&&shipped?.revision&&saved.revision!==shipped.revision){
                if(window.ADKUpdate?.isBlocked?.())return;
                try{
                    const key='dashboardCacheUpgrade:'+new URL('./',location.href).pathname;
                    if(sessionStorage.getItem(key)!==shipped.revision){sessionStorage.setItem(key,shipped.revision);window.ADKUpdate.install();return;}
                }catch{}
            }
            try{if(sessionStorage.getItem('dashboardOfflineResetNotice')){sessionStorage.removeItem('dashboardOfflineResetNotice');notifyOffline('오프라인 데이터 초기화 완료');}}catch{}
            let deleted=false;try{deleted=localStorage.getItem(deletedKey)==='true';}catch{}
            if(saved||deleted)return;
            cacheButton.hidden=true;
            await perform(cacheInBrowser,'오프라인 캐시를 자동으로 다운로드하고 있습니다…',true,'cache');
        }catch(error){cacheButton.hidden=!canCache;clearButton.hidden=true;setStatus('저장된 파일을 확인하지 못했습니다. 다시 시도해 주세요.');console.error('ADK cache controls:',error);notifyOffline(status.textContent);}
    }
    function parseResourceList(text){
        const match=text.match(/^\s*window\.ADKOfflineResources\s*=\s*([\s\S]+?)\s*;?\s*$/);
        if(!match)throw new Error('서버의 리소스 버전 정보를 읽지 못했습니다.');
        const info=JSON.parse(match[1].replace(/;\s*$/,''));
        if(!/^[a-f0-9]{64}$/.test(info.revision)||!Array.isArray(info.files)||!info.files.length||info.files.length>3000)throw new Error('리소스 버전 정보가 올바르지 않습니다.');
        const base=new URL('./',location.href);
        for(const file of info.files){
            if(!file||typeof file.name!=='string'||file.name.includes('\\')||file.name.includes('..')||/[?#]/.test(file.name)||file.name.startsWith('/')||!/[.](html|js|css|woff2|png|svg|json|txt)$/.test(file.name))throw new Error('리소스 파일 목록이 올바르지 않습니다.');
            const url=new URL(file.name,base);
            if(url.origin!==base.origin||!url.pathname.startsWith(base.pathname))throw new Error('리소스 경로가 올바르지 않습니다.');
        }
        return info;
    }
    async function fetchLatestResources(){
        const url=new URL('./adk-assets/resource-list.js',location.href);url.searchParams.set('check',Date.now());
        return fetchWithRetry(url,{cache:'no-store'},15000,async response=>{
            if(!response.ok)throw new Error('최신 캐시 버전을 확인하지 못했습니다. (HTTP '+response.status+')');
            return parseResourceList(await response.text());
        });
    }
    async function verifiedResponse(response,file){
        if(!response.ok)throw new Error('리소스를 저장하지 못했습니다: '+file.name+' (HTTP '+response.status+')');
        if(file.sha256){
            const bytes=await response.arrayBuffer();
            const hash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(n=>n.toString(16).padStart(2,'0')).join('');
            if(hash!==file.sha256)throw new Error('저장 중 서버의 파일이 변경되었습니다. 다시 확인해 주세요: '+file.name);
            return new Response(bytes,{headers:response.headers,status:response.status});
        }
        return response;
    }
    async function cacheInBrowser(resourceSet){
        if(!canCache)throw new Error('브라우저 캐싱은 HTTPS 또는 localhost에서 사용할 수 있습니다.');
        // An open tab can still hold a manifest from before the latest deployment.
        await withOfflineCacheLock(async()=>writeBrowserCache(resourceSet||await fetchLatestResources()),operationController?.signal);
        try{localStorage.removeItem(deletedKey);}catch{}
    }
    async function writeBrowserCache(resourceSet){
        await cacheCheckpoint();
        const signal=operationController?.signal;signal?.throwIfAborted();
        const saved=await readCacheInfo(),names=await caches.keys();
        const source=saved&&names.includes(saved.cacheName)?await caches.open(saved.cacheName):null;
        if(source&&saved.revision===resourceSet.revision){
            const urls=new Set((await source.keys()).map(request=>request.url));
            if(resourceSet.files.every(file=>urls.has(new URL(file.name,location.href).href))&&urls.has(saved.pageURL)){
                const scope=new URL('./',location.href).href,script=new URL('./sw.js',location.href).href;
                if(!(await navigator.serviceWorker.getRegistrations()).some(registration=>registration.scope===scope&&registration.active?.scriptURL===script))await activeWorker(await registerWorker());
                await cacheCheckpoint();operationCommitting=true;syncOperationControls();setStatus('이미 캐싱되어 있습니다.',{done:1,total:1});return;
            }
        }
        await cacheCheckpoint();const registration=await registerWorker();await activeWorker(registration);await cacheCheckpoint();
        const dataName=cacheName+':'+resourceSet.revision+':'+Date.now();
        const cache=await caches.open(dataName);
        const pageURL=new URL(resourceSet.pageName||'index.html',location.href);pageURL.hash='';pageURL.search='';
        let committed=false;
        try{
            const resources=resourceSet.files.filter(file=>file.name!==resourceSet.pageName);
            let cursor=0,done=0,downloadFailed=false;
            setProgress(0,resources.length+2,'캐시 다운로드 중');
            const results=await Promise.allSettled(Array.from({length:4},async()=>{
                while(!downloadFailed&&cursor<resources.length){
                    try{
                        await cacheCheckpoint();if(downloadFailed||cursor>=resources.length)break;
                        const file=resources[cursor++],url=new URL(file.name,location.href);
                        let response=null;
                        if(source&&(file.sha256||saved.revision===resourceSet.revision)){
                            const previous=await source.match(url);
                            if(previous)try{response=await verifiedResponse(previous,file);}catch{}
                        }
                        if(!response){const downloadURL=new URL(url);downloadURL.searchParams.set('adk_revision',file.sha256||resourceSet.revision);response=await fetchWithRetry(downloadURL,{cache:'reload'},60000,response=>verifiedResponse(response,file));}
                        signal?.throwIfAborted();await cache.put(url,response);
                        setProgress(++done,resources.length+2,'캐시 다운로드 중');
                    }catch(error){downloadFailed=true;releaseCachePause();throw error;}
                }
            }));
            const failed=results.find(result=>result.status==='rejected');if(failed)throw failed.reason;
            await cacheCheckpoint();
            const additional=new Set();
            for(const image of document.images)if(/^https?:/.test(image.src)&&new URL(image.src).origin!==location.origin)additional.add(image.src);
            for(const node of [document.body,...document.querySelectorAll('[style*="url("]')])for(const match of getComputedStyle(node).backgroundImage.matchAll(/url\(["']?(https?:[^"')]+)["']?\)/g))if(new URL(match[1]).origin!==location.origin)additional.add(match[1]);
            for(const url of additional){await cacheCheckpoint();const response=(source&&await source.match(url))||await fetchWithRetry(url,{mode:'no-cors',cache:'reload'});if(!response.ok&&response.type!=='opaque')throw new Error('이미지 저장 실패: '+url);signal?.throwIfAborted();await cache.put(url,response)}
            cacheChecking=true;setStatus('캐시 확인 중',{done:resources.length,total:resources.length+2});
            const pageFile=resourceSet.files.find(file=>file.name===resourceSet.pageName);
            let htmlResponse=null;
            if(source){const previous=await source.match(pageURL);if(previous)try{htmlResponse=await verifiedResponse(previous,pageFile);}catch{}}
            if(!htmlResponse){const downloadURL=new URL(pageURL);downloadURL.searchParams.set('adk_revision',pageFile.sha256||resourceSet.revision);htmlResponse=await fetchWithRetry(downloadURL,{cache:'reload'},30000,response=>verifiedResponse(response,pageFile));}
            const pageURLs=[...new Set([pageURL.href,new URL('./index.html',pageURL).href,new URL('./',pageURL).href])];
            for(const url of pageURLs){await cacheCheckpoint();await cache.put(url,htmlResponse.clone());}
            const current=await fetchLatestResources();
            if(current.revision!==resourceSet.revision)throw new Error('저장 중 리소스 버전이 변경되었습니다. 최신 버전을 다시 확인해 주세요.');
            const info={pageURL:pageURL.href,pageURLs,cacheName:dataName,savedAt:new Date().toISOString(),fonts:resourceSet.fontCount,revision:resourceSet.revision,appVersion:resourceSet.appVersion};
            const control=await caches.open(cacheName);
            await cacheCheckpoint();operationCommitting=true;syncOperationControls();setStatus('캐시 저장을 마무리하고 있습니다…',lastStatusProgress);
            await control.put(new URL('./__adk_offline_status__',location.href),new Response(JSON.stringify(info),{headers:{'Content-Type':'application/json'}}));
            committed=true;
            for(const key of await caches.keys())if(key.startsWith(cacheName+':')&&key!==dataName)await caches.delete(key);
            await caches.delete('adk-standby-offline-v1:'+new URL('./',location.href).pathname);
            setStatus('캐시 저장 완료',{done:1,total:1});
        }finally{if(!committed)await caches.delete(dataName);}
    }
    function perform(action,message,notify=true,kind='other') {
        if(busy||shuttingDown)return Promise.resolve();
        operationSettingsView='offline';
        operationKind=kind;operationCommitting=false;cacheChecking=false;releaseCachePause();
        busy=true;operationController=new AbortController();const controller=operationController;
        controller.signal.addEventListener('abort',releaseCachePause,{once:true});syncOperationControls();setStatus(message);
        if(notify)notifyOffline(message,{state:'running'});
        operationNotifications=notify;lastProgressAt=0;lastProgressLabel='';
        operationPromise=(async()=>{
            try{await action();if(notify&&!shuttingDown&&!controller.signal.aborted)notifyOffline(status.textContent,{progress:lastStatusProgress,state:'complete'});}
            catch(error){releaseCachePause();if(shuttingDown)return;if(!controller.signal.aborted){setStatus('작업을 완료하지 못했습니다. 다시 시도해 주세요.');if(notify)notifyOffline(status.textContent,{state:'error'});console.error('ADK offline:',error);}else{setStatus('캐싱이 취소되었습니다.');if(notify)notifyOffline(status.textContent,{state:'cancelled'});}}
            finally{controller.signal.removeEventListener('abort',releaseCachePause);releaseCachePause();operationNotifications=false;busy=false;operationKind='other';operationCommitting=false;operationController=null;if(!shuttingDown){syncOperationControls();if(kind==='cache')await refreshCacheControls().catch(error=>console.error('ADK cache controls:',error));}}
        })();
        return operationPromise;
    }
    window.ADKOfflineCache={pause:pauseCache,resume:resumeCache,cancel:cancelCache,stop(){shuttingDown=true;operationNotifications=false;window.ADKServiceStatus?.setCacheProgress?.(null);operationController?.abort();return operationPromise||Promise.resolve();},get state(){return cacheControlState();},clear(){
        operationController?.abort();
        window.ADKUpdate.install({reset:'cache'});return Promise.resolve();
    }};
    syncOperationControls();
    clearButton.addEventListener('click',()=>window.ADKOfflineCache.clear());
    if(document.readyState==='complete')initializeCache();else window.addEventListener('load',initializeCache,{once:true});
    cacheButton.addEventListener('click', () => perform(cacheInBrowser,'브라우저 캐싱을 준비하고 있습니다…',true,'cache'));
    for(const button of cacheActionButtons)button.addEventListener('click',()=>{
        if(button.dataset.offlineCacheAction==='cancel')cancelCache();else if(operationPaused)resumeCache();else pauseCache();
    });
    zipButton.addEventListener('click', () => perform(downloadPackage,'오프라인 ZIP 패키지를 만들고 있습니다…'));
    if(!canCache)setStatus('브라우저 캐싱 지원 안 됨');

    const offlineMessage = '오프라인 구동 중입니다. 외부 정보를 가져오지 못 할 수 있습니다.';
    let wasOffline = false;
    function updateNetworkNotification() {
        if (!navigator.onLine) {
            if (!wasOffline) {
                addCustomNotification('network','시스템',offlineMessage,undefined,'offline');
            }
            wasOffline=true;
        } else {
            wasOffline=false;
            if (appNotifications.some(item=>item.message===offlineMessage)) {
                appNotifications=appNotifications.filter(item=>item.message!==offlineMessage); updateNotificationUI();
                if (document.getElementById('custom-notification-container').classList.contains('open')) showAllNotifications();
            }
        }
    }
    window.addEventListener('offline',updateNetworkNotification);
    window.addEventListener('online',updateNetworkNotification);
    if(document.readyState==='loading') document.addEventListener('DOMContentLoaded',updateNetworkNotification,{once:true});
    else updateNetworkNotification();
})();
