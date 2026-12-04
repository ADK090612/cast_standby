(() => {
    'use strict';
    // This document runs only the installer. Leaving index.html terminates its runtime.
    const base=new URL('./',location.href),parameters=new URL(location.href).searchParams;
    const cacheName='adk-standby-offline-v2:'+base.pathname,oldCache='adk-standby-offline-v1:'+base.pathname;
    const statusURL=new URL('__adk_offline_status__',base).href;
    const title=document.getElementById('update-title'),detail=document.getElementById('update-detail');
    const track=document.getElementById('update-progress'),fill=document.getElementById('update-fill');
    const retryButton=document.getElementById('update-retry'),returnButton=document.getElementById('update-return');
    const notice=document.getElementById('update-notice');
    const simulation=['cache','empty'].includes(parameters.get('simulate'))?parameters.get('simulate'):null;
    const hostTest=simulation&&['keep','exit-during','block','close','inspect','failure'].includes(parameters.get('host_test'))?parameters.get('host_test'):null;
    const reset=['cache','all'].includes(parameters.get('reset'))?parameters.get('reset'):null;
    const abc=parameters.get('abc_shell')==='1',abcToken=parameters.get('abc_token'),abcOperation=parameters.get('abc_operation');
    const messageOrigin=base.protocol==='file:'?'null':base.origin,abcOrigin=messageOrigin==='null'?'*':messageOrigin;
    let stagedPackage=null,inspectionReady=false,duplicateNotice=null,errorReturnTimer=null;
    const abcPost=data=>window.parent.postMessage({...data,token:abcToken,operation:abcOperation},abcOrigin);
    let controller=null,running=false,committed=false,resetAuthorized=false;
    function returnURL(fresh=false){
        const fallback=new URL('index.html',base);let url;
        try{url=new URL(parameters.get('return')||fallback.href);}catch{url=fallback;}
        if(url.origin!==base.origin||![base.pathname,fallback.pathname].includes(url.pathname))url=fallback;
        if(fresh)url.searchParams.set('adk_updated',String(Date.now()));
        return url;
    }
    function progress(value,message){
        const percent=Math.min(100,Math.max(0,Math.round(value)));
        fill.style.width=percent+'%';track.setAttribute('aria-valuenow',String(percent));
        if(message)detail.textContent=message;
    }
    function wait(milliseconds,signal=controller?.signal){
        signal?.throwIfAborted();
        return new Promise((resolve,reject)=>{
            const finish=()=>{signal?.removeEventListener('abort',abort);resolve();};
            const timer=setTimeout(finish,milliseconds);
            const abort=()=>{clearTimeout(timer);signal?.removeEventListener('abort',abort);reject(signal.reason);};
            signal?.addEventListener('abort',abort,{once:true});
        });
    }
    async function request(url,read,timeout=60000){
        for(let attempt=0;attempt<3;attempt++){
            controller.signal.throwIfAborted();let response;
            try{
                response=await fetch(url,{cache:'no-store',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(timeout)])});
                if(!response.ok){const error=new Error('파일을 가져오지 못했습니다. (HTTP '+response.status+')');error.retryable=[408,429,500,502,503,504].includes(response.status);throw error;}
                return await read(response);
            }catch(error){
                controller.signal.throwIfAborted();
                if(attempt===2||!(error.retryable||['TypeError','TimeoutError'].includes(error.name)))throw error;
                const header=response?.headers.get('Retry-After'),seconds=header===null||header===undefined?NaN:Number(header);
                const delay=header?(Number.isFinite(seconds)?seconds*1000:Date.parse(header)-Date.now()):750*2**attempt;
                if(!Number.isFinite(delay)||delay>30000)throw error;
                await response?.body?.cancel();detail.textContent='연결 재시도 중 ('+(attempt+1)+'/2)';await wait(Math.max(0,delay));
            }
        }
    }
    function parseManifest(text){
        const match=text.match(/^\s*window\.ADKOfflineResources\s*=\s*([\s\S]+?)\s*;?\s*$/);
        if(!match)throw new Error('최신 패키지 목록을 읽지 못했습니다.');
        const info=JSON.parse(match[1].replace(/;\s*$/,'')),names=new Set();
        if(!/^[a-f0-9]{64}$/.test(info.revision)||!Array.isArray(info.files)||!info.files.length||info.files.length>3000)throw new Error('패키지 버전 정보가 올바르지 않습니다.');
        for(const file of info.files){
            if(!file||typeof file.name!=='string'||names.has(file.name)||file.name.includes('\\')||file.name.includes('..')||/[?#]/.test(file.name)||file.name.startsWith('/')||!/[.](html|js|css|woff2|png|svg|json|txt)$/.test(file.name))throw new Error('패키지 경로가 올바르지 않습니다.');
            const url=new URL(file.name,base);
            if(url.origin!==base.origin||!url.pathname.startsWith(base.pathname))throw new Error('패키지 경로가 올바르지 않습니다.');
            if(!['adk-assets/resource-list.js','adk-package-data.js'].includes(file.name)&&!/^[a-f0-9]{64}$/.test(file.sha256))throw new Error('파일 검증 정보가 없습니다: '+file.name);
            names.add(file.name);
        }
        if(!names.has(info.pageName)||!names.has('sw.js'))throw new Error('시작 파일 또는 서비스 워커가 없습니다.');
        return info;
    }
    async function manifest(){const url=new URL('adk-assets/resource-list.js',base);url.searchParams.set('check',Date.now());return request(url,async response=>parseManifest(await response.text()),15000);}
    async function verify(response,file){
        if(!response.ok)throw new Error('파일을 저장하지 못했습니다: '+file.name);
        if(!file.sha256)return response;
        const bytes=await response.arrayBuffer(),hash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(value=>value.toString(16).padStart(2,'0')).join('');
        if(hash!==file.sha256)throw new Error('서버의 파일과 패키지 목록이 다릅니다: '+file.name);
        return new Response(bytes,{status:response.status,headers:response.headers});
    }
    async function readSaved(){
        if(!/^https?:$/.test(base.protocol)||!window.isSecureContext||!('caches' in window))return null;
        const names=await caches.keys();
        for(const controlName of [cacheName,oldCache]){
            if(!names.includes(controlName))continue;
            const response=await caches.match(statusURL,{cacheName:controlName});if(!response)continue;
            const info=await response.json(),name=info.cacheName||controlName;
            if(names.includes(name)&&info.pageURL&&await caches.match(info.pageURL,{cacheName:name}))return {...info,cacheName:name};
        }
        return null;
    }
    async function activateWorker(){
        const registration=await navigator.serviceWorker.register(new URL('sw.js',base).href,{scope:base.href,updateViaCache:'none'});
        const worker=registration.installing||registration.waiting||registration.active;
        if(!worker)throw new Error('서비스 워커를 활성화하지 못했습니다.');
        if(worker.state==='activated')return;
        await new Promise((resolve,reject)=>{
            const signal=controller.signal;
            const cleanup=()=>{clearTimeout(timer);worker.removeEventListener('statechange',check);signal.removeEventListener('abort',abort);};
            const check=()=>{if(worker.state==='activated'){cleanup();resolve();}else if(worker.state==='redundant'){cleanup();reject(new Error('서비스 워커를 활성화하지 못했습니다.'));}};
            const abort=()=>{cleanup();reject(signal.reason);},timer=setTimeout(()=>{cleanup();reject(new Error('서비스 워커 활성화 시간이 초과되었습니다.'));},20000);
            signal.addEventListener('abort',abort,{once:true});worker.addEventListener('statechange',check);check();
        });
    }
    async function savePackage(){
        const resources=await manifest(),saved=await readSaved(),source=saved?await caches.open(saved.cacheName):null;
        await activateWorker();controller.signal.throwIfAborted();
        const dataName=cacheName+':'+resources.revision+':'+Date.now(),destination=await caches.open(dataName);
        if(abc){const url=new URL(location.href);url.searchParams.set('adk_cache_pending',dataName);try{history.replaceState(history.state,'',url.href);}catch{}}
        let complete=false;
        try{
            const files=resources.files.filter(file=>file.name!==resources.pageName);let cursor=0,done=0,failed=false;
            progress(2,'새 패키지 다운로드 중');
            const results=await Promise.allSettled(Array.from({length:4},async()=>{
                while(!failed&&cursor<files.length){
                    const file=files[cursor++],url=new URL(file.name,base);
                    try{
                        controller.signal.throwIfAborted();let response=null;
                        if(source&&file.sha256){const previous=await source.match(url);if(previous)try{response=await verify(previous,file);}catch{}}
                        if(!response){const downloadURL=new URL(url);downloadURL.searchParams.set('adk_revision',file.sha256||resources.revision);response=await request(downloadURL,response=>verify(response,file));}
                        controller.signal.throwIfAborted();await destination.put(url,response);progress(2+88*(++done/files.length),'새 패키지 다운로드 중');
                    }catch(error){failed=true;throw error;}
                }
            }));
            const error=results.find(result=>result.status==='rejected');if(error)throw error.reason;
            // Keep user image snapshots saved by the normal offline manager.
            if(source)for(const key of await source.keys())if(new URL(key.url).origin!==base.origin){controller.signal.throwIfAborted();const image=await source.match(key);if(image)await destination.put(key,image);}
            progress(92,'패키지 파일 확인 중');
            const pageFile=resources.files.find(file=>file.name===resources.pageName),pageURL=new URL(resources.pageName,base),downloadURL=new URL(pageURL);
            downloadURL.searchParams.set('adk_revision',pageFile.sha256);
            const page=await request(downloadURL,response=>verify(response,pageFile)),original=returnURL();original.search='';original.hash='';
            const pageURLs=[...new Set([original.href,pageURL.href,base.href])];
            for(const url of pageURLs)await destination.put(url,page.clone());
            const current=await manifest();if(current.revision!==resources.revision)throw new Error('저장 중 새 버전이 배포되었습니다. 다시 시도해 주세요.');
            controller.signal.throwIfAborted();progress(98,'새 패키지 적용 중');
            const info={pageURL:pageURL.href,pageURLs,cacheName:dataName,savedAt:new Date().toISOString(),fonts:resources.fontCount,revision:resources.revision,appVersion:resources.appVersion,kernel:resources.kernel};
            if(abc){
                stagedPackage={info,previous:saved};complete=true;return info;
            }
            const control=await caches.open(cacheName);await control.put(statusURL,new Response(JSON.stringify(info),{headers:{'Content-Type':'application/json'}}));
            complete=true;committed=true;
            for(const name of await caches.keys())if((name.startsWith(cacheName+':')&&name!==dataName)||name===oldCache)try{await caches.delete(name);}catch{}
            progress(100,'업데이트 완료 · 새로고침 중');
        }finally{if(!complete)await caches.delete(dataName);}
    }
    async function finishToApp(fresh=true){
        if(duplicateNotice)await duplicateNotice;
        if(!committed)controller?.signal.throwIfAborted();
        const url=returnURL(fresh);
        if(abc){abcPost({type:'abc-package-prepared',info:stagedPackage?.info||null,returnURL:url.href});return;}
        location.replace(url.href);
    }
    function showDuplicateNotice(){
        if(duplicateNotice)return duplicateNotice;
        const signal=controller?.signal;if(!signal||signal.aborted||document.body.dataset.state==='error')return Promise.resolve();
        notice.hidden=false;document.body.dataset.notice='duplicate';
        duplicateNotice=wait(5000,signal).finally(()=>{notice.hidden=true;delete document.body.dataset.notice;duplicateNotice=null;});
        return duplicateNotice;
    }
    async function commitStaged(){
        if(stagedPackage){
            const action=async()=>{
                const saved=await readSaved();
                if(saved?.cacheName!==stagedPackage.previous?.cacheName||saved?.revision!==stagedPackage.previous?.revision)throw new Error('다른 창에서 캐시가 변경되었습니다. 다시 확인해 주세요.');
                const latest=await manifest();if(latest.revision!==stagedPackage.info.revision)throw new Error('새 버전이 배포되었습니다. 다시 시도해 주세요.');
                const control=await caches.open(cacheName);await control.put(statusURL,new Response(JSON.stringify(stagedPackage.info),{headers:{'Content-Type':'application/json'}}));committed=true;
            };
            if(navigator.locks?.request)await navigator.locks.request('adk-offline:'+base.pathname,action);else await action();
        }
        abcPost({type:'abc-package-committed'});
    }
    async function cleanupStaged(){
        if(stagedPackage&&committed){
            if(navigator.serviceWorker?.controller&&typeof MessageChannel==='function'){
                await new Promise(resolve=>{
                    const channel=new MessageChannel(),timer=setTimeout(()=>{channel.port1.close();resolve();},2000);
                    channel.port1.onmessage=()=>{clearTimeout(timer);channel.port1.close();resolve();};
                    navigator.serviceWorker.controller.postMessage({type:'adk-prune-caches'},[channel.port2]);
                });
            }else for(const name of await caches.keys())if((name.startsWith(cacheName+':')&&name!==stagedPackage.info.cacheName)||name===oldCache)await caches.delete(name);
        }
        abcPost({type:'abc-cleanup-complete'});
    }
    async function discardStaged(){
        if(stagedPackage&&!committed)await caches.delete(stagedPackage.info.cacheName);stagedPackage=null;
        if(abc){const url=new URL(location.href);url.searchParams.delete('adk_cache_pending');try{history.replaceState(history.state,'',url.href);}catch{}}
    }
    async function revertStaged(message){
        if(stagedPackage&&committed){
            const action=async()=>{
                const current=await readSaved();
                // Do not overwrite a newer successful update committed by another window.
                if(current?.cacheName===stagedPackage.info.cacheName){
                    const control=await caches.open(cacheName);await control.put(statusURL,new Response(JSON.stringify(stagedPackage.previous),{headers:{'Content-Type':'application/json'}}));
                }
                committed=false;
            };
            if(navigator.locks?.request)await navigator.locks.request('adk-offline:'+base.pathname,action);else await action();
        }
        await discardStaged();showError(new Error(message||'새 화면을 시작하지 못했습니다.'));
    }
    if(abc)window.addEventListener('message',event=>{
        if(event.source!==window.parent||event.origin!==messageOrigin||event.data?.token!==abcToken||event.data.operation!==abcOperation)return;
        if(event.data.type==='abc-verify-progress'){progress(event.data.value/event.data.total*100,event.data.message||'새 패키지 무결성 확인 중');}
        else if(event.data.type==='abc-duplicate-update')showDuplicateNotice().catch(()=>{});
        else if(event.data.type==='abc-commit')commitStaged().catch(async error=>{await discardStaged();showError(error);});
        else if(event.data.type==='abc-cleanup')cleanupStaged().catch(()=>abcPost({type:'abc-cleanup-complete'}));
        else if(event.data.type==='abc-stage-failed')discardStaged().then(()=>showError(new Error(event.data.message)));
        else if(event.data.type==='abc-revert')revertStaged(event.data.message).catch(showError);
        else if(event.data.type==='abc-inspection-ready'){
            inspectionReady=true;document.body.dataset.state='complete';title.textContent='새 파티션 B 준비 완료';
            detail.textContent='파티션 B 실행 중: 타이머 '+(event.data.activity?.timers??'?')+' · 프레임 '+(event.data.activity?.frames??'?')+' · 요청 '+(event.data.activity?.requests??'?')+' · 작업자 '+(event.data.activity?.workers??'?');
            const signal=controller.signal;
            wait(2000,signal).then(()=>{if(!inspectionReady||controller?.signal!==signal)return;inspectionReady=false;abcPost({type:'abc-apply-stage'});}).catch(()=>{});
        }
    });
    async function exitSimulationFullscreen(){
        if(hostTest!=='exit-during')return;
        try{
            if(abc){abcPost({type:'adk-fullscreen-exit-request',requestId:'simulation-'+Date.now()});return;}
            if(window.parent.ADKFullscreenHost?.contains(window)&&window.parent.ADKFullscreenHost.fullscreenExitBridge){
                window.parent.postMessage({type:'adk-fullscreen-exit-request',requestId:'simulation-'+Date.now()},location.origin);return;
            }
            const owner=window.parent.ADKFullscreenHost?.contains(window)?window.parent.document:document;
            if(owner.fullscreenElement)await owner.exitFullscreen();else if(owner.webkitFullscreenElement)await owner.webkitExitFullscreen();
        }catch{}
    }
    async function prepare(){title.textContent='업데이트 준비중';for(let step=0;step<30;step++){progress(step/30*100,'업데이트 준비 중');if(step===7)await exitSimulationFullscreen();await wait(100);}progress(100,'업데이트 준비 완료');}
    async function resetStorage(){
        if(!resetAuthorized){
            let intent;try{intent=JSON.parse(sessionStorage.getItem('dashboardResetIntent')||'null');}catch{}
            if(!intent||intent.token!==parameters.get('intent')||intent.kind!==reset||Math.abs(Date.now()-intent.at)>60000)throw new Error('초기화 버튼에서 다시 시작해 주세요.');
            sessionStorage.removeItem('dashboardResetIntent');resetAuthorized=true;
        }
        title.textContent='초기화중';progress(5,'기존 작업 정리 중');
        try{localStorage.setItem('dashboardOfflineReset:'+base.pathname,crypto.randomUUID());}catch{}
        await wait(500);
        const action=async()=>{
            progress(25,'브라우저 캐시 삭제 중');
            if(/^https?:$/.test(base.protocol)&&window.isSecureContext){
                if('serviceWorker' in navigator)for(const registration of await navigator.serviceWorker.getRegistrations()){
                    const worker=registration.active||registration.waiting||registration.installing;
                    if(registration.scope===base.href&&worker?.scriptURL===new URL('sw.js',base).href)await registration.unregister();
                }
                if('caches' in window)for(const name of await caches.keys())if(name===cacheName||name.startsWith(cacheName+':')||name===oldCache||name.startsWith(oldCache+':'))await caches.delete(name);
            }
            if(reset==='all'){progress(75,'설정 초기화 중');localStorage.clear();}
            localStorage.setItem('dashboardOfflineCacheDeleted:'+base.pathname,'true');
            try{sessionStorage.setItem('dashboardOfflineResetNotice',reset);}catch{}
        };
        if(navigator.locks?.request)await navigator.locks.request('adk-offline:'+base.pathname,action);else await action();
        progress(100,'초기화 완료 · 새로고침 중');await wait(300);
    }
    async function simulate(){
        if(simulation==='empty')await prepare();
        else{
            title.textContent='캐시 업데이트 진행중';
            for(let step=0;step<30;step++){progress(step/30*90,'새 패키지 다운로드 중');if(step===7)await exitSimulationFullscreen();await wait(100);}
            progress(95,'패키지 파일 확인 중');await wait(400);progress(100,'새 패키지 적용 중');await wait(400);
        }
        document.body.dataset.state='complete';title.textContent='시뮬레이션 완료';detail.textContent='원래 화면으로 돌아가는 중';
        await finishToApp();
    }
    function showError(error){
        inspectionReady=false;
        clearTimeout(errorReturnTimer);notice.hidden=true;delete document.body.dataset.notice;
        document.body.dataset.state='error';title.textContent='업데이트를 완료하지 못했습니다';detail.textContent=error.message;
        if(abc)abcPost({type:'abc-update-error',message:error.message});
        retryButton.hidden=true;returnButton.hidden=true;
        errorReturnTimer=setTimeout(()=>{errorReturnTimer=null;if(abc)abcPost({type:'abc-cancel'});else location.replace(returnURL().href);},5000);
    }
    async function run(){
        if(running)return;clearTimeout(errorReturnTimer);errorReturnTimer=null;running=true;committed=false;controller=new AbortController();
        await discardStaged();inspectionReady=false;
        document.body.dataset.state='running';retryButton.hidden=true;returnButton.hidden=true;progress(0,'저장된 패키지 확인 중');
        if(parameters.get('duplicate')==='1'||hostTest==='block')showDuplicateNotice().catch(()=>{});
        try{
            if(reset){
                await resetStorage();
                if(navigator.onLine===false){document.body.dataset.state='complete';title.textContent='초기화 완료';detail.textContent='인터넷 연결 후 돌아가기를 눌러 주세요.';returnButton.hidden=false;return;}
                await finishToApp();return;
            }
            if(simulation){await simulate();return;}
            const saved=await readSaved();
            if(saved){
                title.textContent='캐시 업데이트 진행중';
                const action=()=>savePackage();
                if(navigator.locks?.request)await navigator.locks.request('adk-offline:'+base.pathname,{signal:controller.signal},action);else await action();
            }else await prepare();
            await finishToApp();
        }catch(error){if(committed)await finishToApp();else showError(error);}
        finally{running=false;}
    }
    window.addEventListener('storage',event=>{if(event.key===null||event.key==='dashboardOfflineReset:'+base.pathname)controller?.abort(new Error('오프라인 데이터가 초기화되어 업데이트를 중지했습니다.'));});
    retryButton.addEventListener('click',run);returnButton.addEventListener('click',()=>{if(abc){if(inspectionReady){inspectionReady=false;returnButton.hidden=true;abcPost({type:'abc-apply-stage'});}else if(simulation&&document.body.dataset.state==='complete')finishToApp();else discardStaged().then(()=>abcPost({type:'abc-cancel'}));}else location.replace(returnURL().href);});
    run();
})();
