(() => {
    'use strict';
    const base=new URL('./',location.href),prefix='adk-standby-offline-v2:'+base.pathname,statusURL=new URL('__adk_offline_status__',base).href;
    const loading=document.getElementById('adk-shell-loading'),title=document.getElementById('boot-title'),detail=document.getElementById('boot-detail'),fill=document.getElementById('boot-fill'),retry=document.getElementById('boot-retry'),reset=document.getElementById('boot-force-reset'),testExit=document.getElementById('boot-test-exit');
    const requests=new Set();let controller=null,current=null,inspectedRelease=null,preparedCandidate=null,installedCheck=null,booting=false,disposed=false,bootPhase='checking',lastPercent=-1,testRecovery=null,kernelGeneration=0;
    const startupFullscreen=createStartupFullscreen();
    let recovery=null,startupTimer=null,startupKey=null,recoveryTimer=null;
    function cancelSplash(){if(startupTimer!==null)clearTimeout(startupTimer);startupTimer=null;if(startupKey)document.removeEventListener('keydown',startupKey,true);startupKey=null;}
    function stopApplication(){
        controller?.destroy();controller=null;preparedCandidate=null;testRecovery=null;
        for(const abort of requests)abort.abort();requests.clear();startupFullscreen.complete();
        window.ADKRuntime=Object.freeze({stopped:true,get activity(){return {timers:Number(startupTimer!==null)+Number(recoveryTimer!==null),frames:0,idle:0,listeners:4+startupFullscreen.listeners+Number(Boolean(startupKey))+(recovery?.snapshot().listeners||0),workers:0,observers:0,requests:requests.size};}});
        window.ADKFullscreenHost=Object.freeze({abcShell:true,contains:()=>false,snapshot:()=>({phase:bootPhase,busy:bootPhase!=='recovery',frames:{A:false,B:false,C:false},parentActivity:window.ADKRuntime.activity})});
    }
    function splash(){
        cancelSplash();stopApplication();recovery?.close();bootPhase='splash';loading.hidden=false;loading.dataset.state='splash';reset.hidden=true;testExit.hidden=true;retry.hidden=true;
        let presses=[];startupKey=event=>{if(event.key!=='F8'||!event.isTrusted)return;event.preventDefault();const now=performance.now();presses=presses.filter(time=>now-time<=1000);presses.push(now);if(presses.length>=3)enterRecovery();};
        document.addEventListener('keydown',startupKey,true);
        startupFullscreen.start();
        startupTimer=setTimeout(()=>{cancelSplash();const params=new URL(location.href).searchParams;if(params.get('adk_recovery')==='1')enterRecovery(params.get('adk_recovery_action')==='redownload'?'redownload':'menu');else boot();},3000);
    }
    async function recoveryFactory(candidate){
        const bytes=candidate?.bytes.get('adk-recovery.js');
        if(!bytes)return localScript('adk-recovery.js','ADKRecoveryFactory');
        const url=URL.createObjectURL(new Blob([bytes],{type:'text/javascript'}));
        try{await new Promise((resolve,reject)=>{const script=document.createElement('script');script.src=url;script.onload=()=>{script.remove();resolve();};script.onerror=()=>{script.remove();reject(Error('복구 기능을 읽지 못했습니다. 새로고침해 주세요.'));};document.head.append(script);});return window.ADKRecoveryFactory;}finally{URL.revokeObjectURL(url);}
    }
    async function enterRecovery(action='menu'){
        if(disposed||booting||controller?.snapshot().busy||!['splash','complete','error'].includes(bootPhase))return;
        const candidate=current;renderFailureInformation(candidate?.resources||inspectedRelease);cancelSplash();stopApplication();recovery?.close();current=null;bootPhase='recovery-entering';loading.hidden=false;loading.dataset.state='recovery-entering';detail.textContent='복구 모드 진입중...';reset.hidden=true;testExit.hidden=true;retry.hidden=true;
        const url=new URL(location.href);url.searchParams.delete('adk_recovery');url.searchParams.delete('adk_recovery_action');url.searchParams.delete('adk_cache_pending');history.replaceState(history.state,'',url.href);
        const ready=new Promise(resolve=>{recoveryTimer=setTimeout(()=>{recoveryTimer=null;resolve();},3000);});
        try{
            // Catch the load failure immediately while keeping the entry screen visible for 3 seconds.
            const loaded=await Promise.allSettled([recoveryFactory(candidate),ready]);if(disposed)return;
            if(loaded[0].status==='rejected')throw loaded[0].reason;
            if(typeof loaded[0].value!=='function')throw Error('복구 기능이 올바르지 않습니다. 새로고침해 주세요.');
            recovery=loaded[0].value({base,normal:()=>boot(false,true),redownload:()=>boot(true,true),reset:forceReset});
            bootPhase='recovery';loading.hidden=true;recovery.mount();
            if(action==='redownload')await recovery.run('redownload');
        }catch(error){fail(error,candidate?.resources);}
    }
    function createStartupFullscreen(){
        let started=false,pending=false,manualExit=false,hadFullscreen=false,unloading=false;
        const stateListeners=[],restoreListeners=[];
        const active=()=>Boolean(document.fullscreenElement||document.webkitFullscreenElement);
        const remember=value=>{try{if(sessionStorage.getItem('dashboardFullscreenWasActive')!==String(value))sessionStorage.setItem('dashboardFullscreenWasActive',String(value));}catch{}};
        const enabled=()=>{try{return localStorage.getItem('dashboardFullscreenOnStart')!=='false'||sessionStorage.getItem('dashboardFullscreenWasActive')==='true';}catch{return true;}};
        const nativeDisplay=()=>window.matchMedia?.('(display-mode: fullscreen)')?.matches===true;
        const listen=(list,target,type,handler)=>{target.addEventListener(type,handler);list.push({target,type,handler});};
        const clear=list=>{for(const item of list)item.target.removeEventListener(item.type,item.handler);list.length=0;};
        const changed=()=>{if(active()){hadFullscreen=true;manualExit=false;remember(true);}else if(hadFullscreen&&!unloading){manualExit=true;remember(false);}};
        async function request(event){
            if(!restoreListeners.length||manualExit||pending||document.hidden||active()||nativeDisplay()||!enabled())return;
            if(event&&(!event.isTrusted||event.target?.closest?.('button,input,select,textarea,a,[contenteditable]')||['Escape','F11'].includes(event.key)))return;
            if(navigator.userActivation&&!navigator.userActivation.isActive)return;
            const root=document.documentElement,enter=root.requestFullscreen||root.webkitRequestFullscreen;if(!enter)return;
            pending=true;try{await enter.call(root);hadFullscreen=true;changed();}catch{/* Retry only on the next trusted input. */}finally{pending=false;}
        }
        const complete=()=>clear(restoreListeners);
        const start=()=>{
            if(restoreListeners.length)return;
            if(!started){started=true;hadFullscreen=active();
            listen(stateListeners,document,'fullscreenchange',changed);listen(stateListeners,document,'webkitfullscreenchange',changed);
            listen(stateListeners,window,'beforeunload',()=>{unloading=true;if(active())remember(true);});}
            if(!enabled()||nativeDisplay())return;
            listen(restoreListeners,document,'click',request);listen(restoreListeners,document,'keydown',request);
            listen(restoreListeners,window,'pageshow',()=>request());listen(restoreListeners,document,'visibilitychange',()=>{if(!document.hidden)request();});
            request();
        };
        return Object.freeze({start,complete,stop(){complete();clear(stateListeners);},get listeners(){return stateListeners.length+restoreListeners.length;},snapshot:()=>({manualExit,pending,restoring:restoreListeners.length>0})});
    }
    const progress=(done,total,message)=>{const percent=Math.round(done/Math.max(1,total)*100);if(percent===lastPercent)return;lastPercent=percent;if(fill)fill.style.width=percent+'%';if(detail)detail.textContent=message||'무결성 검사 중 ('+done+'/'+total+')';};
    const sha=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),n=>n.toString(16).padStart(2,'0')).join('');
    function manifest(text){
        const data=JSON.parse(String(text).replace(/^\s*window\.ADKOfflineResources\s*=\s*/,'').replace(/;\s*$/,'')),names=new Set();
        if(!/^[a-f0-9]{64}$/.test(data.revision)||!Array.isArray(data.files)||!data.files.length||data.files.length>3000)throw Error('패키지 목록이 올바르지 않습니다.');
        for(const file of data.files){
            if(!file||typeof file.name!=='string'||names.has(file.name)||file.name.includes('..')||/[\\?#]/.test(file.name)||file.name.startsWith('/')||new URL(file.name,base).origin!==base.origin)throw Error('패키지 경로가 올바르지 않습니다.');
            if(!['adk-assets/resource-list.js','adk-package-data.js'].includes(file.name)&&!/^[a-f0-9]{64}$/.test(file.sha256))throw Error('검증 정보가 없습니다: '+file.name);
            names.add(file.name);
        }
        if(!data.kernel){const error=Error('커널을 처음 설치하려면 인터넷 연결이 필요합니다.');error.code='KERNEL_MIGRATION';throw error;}
        if(data.kernel.protocol!==1||!/^\d+(\.\d+)*$/.test(data.kernel.version)||!data.kernel.build||!/^[a-f0-9]{64}$/.test(data.kernel.revision)||!names.has('adk-kernel.js'))throw Error('호환되는 커널 정보가 없습니다. 최신 패키지로 다시 실행해 주세요.');
        return data;
    }
    function sameRelease(a,b){return a.appVersion===b.appVersion&&a.appBuild===b.appBuild&&a.kernel?.version===b.kernel?.version&&a.kernel?.build===b.kernel?.build;}
    async function request(name){
        const abort=new AbortController();requests.add(abort);
        try{const url=new URL(name,base);url.searchParams.set('adk_check',Date.now());const response=await fetch(url,{cache:'no-store',signal:AbortSignal.any([abort.signal,AbortSignal.timeout(60000)])});if(!response.ok)throw Error('파일을 가져오지 못했습니다: '+name+' (HTTP '+response.status+')');return new Uint8Array(await response.arrayBuffer());}finally{requests.delete(abort);}
    }
    async function saved(){try{return await(await caches.match(statusURL,{cacheName:prefix})).json();}catch{return null;}}
    async function verify(resources,read,onProgress=progress){
        const files=resources.files.filter(file=>file.sha256),bytes=new Map();let cursor=0,done=0,failed=false;
        const results=await Promise.allSettled(Array.from({length:4},async()=>{while(!failed&&cursor<files.length){const file=files[cursor++];try{const value=await read(file.name);if(!value||await sha(value)!==file.sha256)throw Error('저장된 파일이 같은 버전의 패키지와 다릅니다: '+file.name);bytes.set(file.name,value);onProgress(++done,files.length);}catch(error){failed=true;throw error;}}}));
        const failure=results.find(result=>result.status==='rejected');if(failure)throw failure.reason;
        return {bytes,integrity:{verified:true,checked:files.length,total:files.length,source:location.protocol==='file:'?'embedded-package':'cache',completedAt:new Date().toISOString()}};
    }
    async function readCache(info,onProgress,compareDeployment=false){
        const cache=await caches.open(info.cacheName),list=await cache.match(new URL('adk-assets/resource-list.js',base));if(!list)throw Error('저장된 패키지 목록이 없습니다.');
        const resources=manifest(await list.text());inspectedRelease=resources;if(resources.revision!==info.revision)throw Error('저장된 패키지 버전이 일치하지 않습니다.');
        let reference=resources,comparison='stored-package';
        if(compareDeployment&&navigator.onLine!==false){
            let remote;try{remote=manifest(new TextDecoder().decode(await request('adk-assets/resource-list.js')));}catch{}
            if(remote){if(sameRelease(resources,remote)){reference=remote;comparison='same-release-deployment';}else comparison='different-release-skipped';}
        }
        const result=await verify(reference,async name=>{const response=await cache.match(new URL(name,base));return response?new Uint8Array(await response.arrayBuffer()):null;},onProgress);result.integrity.comparison=comparison;
        return {...result,resources,cacheName:info.cacheName,info};
    }
    async function localScript(name,global){
        if(window[global])return window[global];
        await new Promise((resolve,reject)=>{const script=document.createElement('script');script.src=new URL(name,base).href;script.onload=()=>{script.remove();resolve();};script.onerror=()=>{script.remove();reject(Error('패키지 파일을 읽지 못했습니다: '+name));};document.head.append(script);});
        return window[global];
    }
    async function fresh(onProgress=progress,attempt=0){
        const local=location.protocol==='file:';
        const resources=local?manifest('window.ADKOfflineResources='+JSON.stringify(await localScript('adk-assets/resource-list.js','ADKOfflineResources'))+';'):manifest(new TextDecoder().decode(await request('adk-assets/resource-list.js')));
        inspectedRelease=resources;
        if(title)title.textContent='프로그램을 준비하는 중';detail.textContent=local?'내장 패키지 읽는 중':'패키지 다운로드 중';
        const encoded=local?await localScript('adk-package-data.js','ADKOfflinePackageData'):JSON.parse(new TextDecoder().decode(await request('adk-package-data.js')).replace(/^\s*window\.ADKOfflinePackageData\s*=\s*/,'').replace(/;\s*$/,''));
        if(local){delete window.ADKOfflinePackageData;delete window.ADKOfflineResources;}
        if(typeof encoded!=='string'||encoded.length>100000000)throw Error('패키지 데이터가 올바르지 않습니다.');
        const compressed=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0)),archive=JSON.parse(await new Response(new Blob([compressed]).stream().pipeThrough(new DecompressionStream('gzip'))).text());
        const entries=new Map();for(const file of archive.files||[]){if(entries.has(file.name))throw Error('중복된 패키지 파일이 있습니다.');entries.set(file.name,Uint8Array.from(atob(file.base64),c=>c.charCodeAt(0)));}
        const list=entries.get('adk-assets/resource-list.js');if(!list)throw Error('내장 패키지 목록이 없습니다.');
        const embedded=manifest(new TextDecoder().decode(list));
        if(embedded.revision!==resources.revision){if(!sameRelease(embedded,resources)&&attempt<2)return fresh(onProgress,attempt+1);throw Error('같은 버전의 배포 파일이 일치하지 않습니다.');}
        const result=await verify(resources,name=>entries.get(name),onProgress);
        result.integrity.source=local?'embedded-package':'download';result.integrity.comparison=local?'embedded-package':'same-release-deployment';
        const candidate={...result,resources,cacheName:null,info:null};
        if(local)return candidate;
        const name=prefix+':boot:'+resources.revision+':'+crypto.randomUUID(),cache=await caches.open(name);candidate.created=true;candidate.cacheName=name;
        const url=new URL(location.href);url.searchParams.set('adk_cache_pending',name);history.replaceState(history.state,'',url.href);
        try{
            for(const file of resources.files){const bytes=file.name==='adk-package-data.js'?new TextEncoder().encode('window.ADKOfflinePackageData='+JSON.stringify(encoded)+';\n'):entries.get(file.name);if(!bytes)throw Error('패키지 파일이 없습니다: '+file.name);await cache.put(new URL(file.name,base),new Response(bytes,{headers:{'Content-Type':file.type||(/\.html$/.test(file.name)?'text/html;charset=utf-8':/\.js$/.test(file.name)?'text/javascript;charset=utf-8':/\.woff2$/.test(file.name)?'font/woff2':'application/octet-stream')}}));}
            const pageURL=new URL('index.html',base).href;await cache.put(base.href,(await cache.match(pageURL)).clone());
            candidate.info={pageURL,pageURLs:[pageURL,base.href],cacheName:name,revision:resources.revision,appVersion:resources.appVersion,kernel:resources.kernel,savedAt:new Date().toISOString(),fonts:resources.fontCount};
            return candidate;
        }catch(error){await caches.delete(name);throw error;}
    }
    async function worker(){
        if(location.protocol==='file:')return;
        const registration=await navigator.serviceWorker.register(new URL('sw.js',base).href,{scope:base.href,updateViaCache:'none'}),item=registration.installing||registration.waiting||registration.active;
        if(!item)throw Error('오프라인 실행 기능을 시작하지 못했습니다.');
        if(item.state!=='activated')await new Promise((resolve,reject)=>{const finish=error=>{clearTimeout(timer);item.removeEventListener('statechange',changed);error?reject(error):resolve();},changed=()=>{if(item.state==='activated')finish();else if(item.state==='redundant')finish(Error('오프라인 실행 기능을 시작하지 못했습니다.'));},timer=setTimeout(()=>finish(Error('오프라인 실행 준비 시간이 초과되었습니다.')),20000);item.addEventListener('statechange',changed);changed();});
        if(!navigator.serviceWorker.controller)await new Promise((resolve,reject)=>{const changed=()=>{clearTimeout(timer);navigator.serviceWorker.removeEventListener('controllerchange',changed);resolve();},timer=setTimeout(()=>{navigator.serviceWorker.removeEventListener('controllerchange',changed);reject(Error('오프라인 실행 연결에 실패했습니다.'));},10000);navigator.serviceWorker.addEventListener('controllerchange',changed);if(navigator.serviceWorker.controller)changed();});
    }
    async function factory(candidate){
        const prior=window.ADKKernelFactory,url=URL.createObjectURL(new Blob([candidate.bytes.get('adk-kernel.js')],{type:'text/javascript'}));
        try{await new Promise((resolve,reject)=>{const script=document.createElement('script');script.src=url;script.onload=()=>{script.remove();resolve();};script.onerror=()=>{script.remove();reject(Error('검증된 커널을 시작하지 못했습니다.'));};document.head.append(script);});const value=window.ADKKernelFactory;if(typeof value!=='function')throw Error('커널 실행 형식이 올바르지 않습니다.');return value;}finally{window.ADKKernelFactory=prior;URL.revokeObjectURL(url);}
    }
    function facade(candidate){return Object.freeze({get info(){return candidate.resources.kernel;},get integrity(){return current?.integrity||candidate.integrity;},get cacheName(){return candidate.cacheName;},get generation(){return kernelGeneration;},get listenerCount(){return 4+startupFullscreen.listeners;},prepareCandidate,activateCandidate,enterRecovery,bootError:error=>fail(Error(error)),test});}
    async function prepareCandidate(info,simulation,onProgress){
        preparedCandidate=null;
        if(simulation){preparedCandidate=current;return current;}
        const candidate=info?await readCache(info,onProgress):await fresh(onProgress);
        candidate.factory=current&&current.resources.kernel.revision===candidate.resources.kernel.revision?current.factory:await factory(candidate);
        const probe=candidate.factory(facade(candidate),{token:'probe',slots:{A:null,B:null,C:null},generation:0,activeCache:candidate.cacheName});
        if(!probe?.mount||!probe.release||!probe.snapshot)throw Error('새 커널의 제어 기능을 준비하지 못했습니다.');
        if(candidate.created)await commitCandidate(candidate);
        compact(candidate);
        preparedCandidate=candidate;return candidate;
    }
    async function verifyInstalledCandidate(candidate){
        if(!candidate)throw Error('적용한 패키지의 검증 정보가 없습니다.');
        bootPhase='checking-update';lastPercent=-1;loading.hidden=false;loading.dataset.state='running';retry.hidden=true;reset.hidden=true;testExit.hidden=true;title.textContent='프로그램을 준비하는 중';
        const report=(done,total)=>progress(done,total,'업데이트한 패키지 무결성 검사 중 ('+done+'/'+total+')');report(0,candidate.resources.files.filter(file=>file.sha256).length);
        const verified=candidate.info?await readCache(candidate.info,report,true):await fresh(report);
        compact(verified);candidate.bytes=verified.bytes;candidate.integrity=verified.integrity;
        detail.textContent='무결성 검사 완료 · 새 화면 준비 중';bootPhase='complete';
    }
    async function gateInstalledVerification(event){
        if(event.data?.type==='abc-app-ready'){
            const app=document.getElementById('adk-slot-a');
            if(app&&event.source===app.contentWindow&&event.origin===(base.protocol==='file:'?'null':base.origin)&&event.data.token===new URL(app.src).searchParams.get('adk_shell_token'))startupFullscreen.complete();
            return;
        }
        if(event.data?.type!=='abc-package-committed'||!preparedCandidate)return;
        const frame=document.getElementById('adk-slot-c');
        if(!frame||event.source!==frame.contentWindow||event.origin!==(base.protocol==='file:'?'null':base.origin))return;
        const parameters=new URL(frame.src).searchParams;
        if(event.data.token!==parameters.get('abc_token')||event.data.operation!==parameters.get('abc_operation'))return;
        event.stopImmediatePropagation();if(installedCheck)return;
        const candidate=preparedCandidate;installedCheck=verifyInstalledCandidate(candidate);
        try{
            await installedCheck;
            if(disposed||preparedCandidate!==candidate||document.getElementById('adk-slot-c')!==frame)return;
            preparedCandidate=null;
            window.dispatchEvent(new MessageEvent('message',{data:event.data,source:event.source,origin:event.origin}));
        }catch(error){fail(error,candidate.resources);}finally{installedCheck=null;}
    }
    function compact(candidate){for(const name of candidate.bytes.keys())if(!['adk-kernel.js','adk-recovery.js'].includes(name))candidate.bytes.delete(name);}
    async function commitCandidate(candidate){
        if(!candidate.created)return;
        if(localStorage.getItem('dashboardOfflineCacheDeleted:'+base.pathname)!=='true'){
            const control=await caches.open(prefix);await control.put(statusURL,new Response(JSON.stringify(candidate.info),{headers:{'Content-Type':'application/json'}}));
            sessionStorage.setItem('dashboardOfflineBootCacheNotice:'+base.pathname,'1');
        }
    }
    async function activateCandidate(candidate){
        if(!candidate)return;
        if(controller&&current&&candidate.resources.kernel.revision===current.resources.kernel.revision){current=candidate;return;}
        const nextFactory=candidate.factory||await factory(candidate),previous=controller,previousGeneration=kernelGeneration;let next;
        try{const state=previous?.release();next=nextFactory(facade(candidate),state||null);if(previous)kernelGeneration++;next.mount();controller=next;current=candidate;bootPhase='complete';}
        catch(error){try{next?.release();}catch{}kernelGeneration=previousGeneration;previous?.mount();controller=previous;throw error;}
        const url=new URL(location.href);url.searchParams.delete('adk_cache_pending');history.replaceState(history.state,'',url.href);
    }
    function renderFailureInformation(release){
        const read=(id,attribute)=>document.getElementById(id)?.getAttribute('data-'+attribute)||'확인 불가';
        const values={'boot-app-version':'ADK Dash '+(release?.appVersion||read('app-version-text','version')),'boot-app-build':'빌드 '+(release?.appBuild||read('app-build-number','build')),'boot-kernel-version':'커널 '+(release?.kernel?.version||read('kernel-version-text','version')),'boot-kernel-build':'커널 빌드 '+(release?.kernel?.build||read('kernel-build-number','build'))};
        for(const [id,value] of Object.entries(values))for(const target of [id,id.replace('boot-','recovery-')]){const element=document.getElementById(target);if(element)element.textContent=value;}
    }
    function fail(error,release){
        if(disposed)return;startupFullscreen.complete();renderFailureInformation(release||(controller?current?.resources:inspectedRelease||current?.resources));bootPhase='error';controller?.destroy();controller=null;for(const abort of requests)abort.abort();requests.clear();
        current=null;preparedCandidate=null;const activity=Object.freeze({timers:0,frames:0,idle:0,listeners:4+startupFullscreen.listeners,workers:0,observers:0,requests:0});window.ADKRuntime=Object.freeze({stopped:true,activity});window.ADKFullscreenHost=Object.freeze({abcShell:true,contains:()=>false,snapshot:()=>({phase:'integrity-error',busy:true,frames:{A:false,B:false,C:false},parentActivity:activity})});
        loading.hidden=false;loading.dataset.state='error';loading.dataset.reason=error.message;title.textContent='무결성검사를 통과 하지 못 함.';detail.textContent='소프트웨어에 손상이 발견 되었습니다. F5키나 브라우저 새로고침 버튼을 눌러주십시오. 이 현상이 반복될 경우 아래 버튼을 눌러 강제초기화를 진행하십시오.';retry.hidden=true;reset.hidden=false;reset.disabled=false;testExit.hidden=!testRecovery;
    }
    async function forceReset(){
        const fromRecovery=bootPhase==='recovery';recovery?.close();stopApplication();loading.hidden=false;loading.dataset.state='running';reset.hidden=true;testExit.hidden=true;
        reset.disabled=true;title.textContent='전체 초기화 중';detail.textContent='앱 데이터와 오프라인 저장소를 지우고 있습니다.';
        try{
            controller?.destroy();for(const abort of requests)abort.abort();requests.clear();
            if(/^https?:$/.test(location.protocol)&&navigator.serviceWorker)for(const registration of await navigator.serviceWorker.getRegistrations())if(registration.scope===base.href)await registration.unregister();
            if(/^https?:$/.test(location.protocol)&&'caches' in window)for(const name of await caches.keys()){const legacy='adk-standby-offline-v1:'+base.pathname;if(name===prefix||name.startsWith(prefix+':')||name===legacy||name.startsWith(legacy+':'))await caches.delete(name);}
            if(window.indexedDB?.databases)for(const database of await indexedDB.databases())if(database.name&&/^(adk|dashboard|daeryun|standby)/i.test(database.name))await new Promise((resolve,reject)=>{const request=indexedDB.deleteDatabase(database.name);request.onsuccess=resolve;request.onerror=()=>reject(request.error);request.onblocked=()=>reject(Error('열린 앱 저장소를 닫은 후 다시 초기화해 주세요.'));});
            localStorage.clear();sessionStorage.clear();const url=new URL('index.html',base);url.searchParams.set('adk_reset',Date.now());location.replace(url.href);
        }catch(error){if(fromRecovery){bootPhase='recovery';loading.hidden=true;throw error;}detail.textContent=error.message;reset.hidden=false;reset.disabled=false;}
    }
    async function test(kind){
        if(booting||bootPhase==='recovery-entering'||controller?.snapshot().busy)return;
        if(kind==='startup'){splash();return;}
        if(kind==='recovery'){await enterRecovery();return;}
        if(kind==='failure'){testRecovery=current;fail(Error('개발자 시험으로 파일 불일치가 감지되었습니다. 실행 중인 파티션을 종료했습니다.'));return;}
        if(kind==='different-release'){const local=current.resources,remote={...local,appBuild:local.appBuild+'-next'};if(sameRelease(local,remote))throw Error('버전 구분 시험 실패');return {skipped:true};}
        if(kind==='kernel'){const state=controller.release(),next=current.factory(facade(current),state);try{kernelGeneration++;next.mount();controller=next;}catch(error){fail(error);}return {swapped:true,kernel:current?.resources.kernel,generation:kernelGeneration};}
        if(kind==='kernel-failure'){const bytes=current.bytes.get('adk-kernel.js').slice();bytes[0]^=1;try{await verify({...current.resources,files:current.resources.files.filter(file=>file.name==='adk-kernel.js')},()=>bytes,()=>{});}catch{return {blocked:true,kernel:current.resources.kernel};}throw Error('손상된 커널 차단 시험 실패');}
        if(kind==='success'){controller?.destroy();controller=null;await boot();}
    }
    async function boot(download=false,recover=false){
        cancelSplash();
        if(booting||disposed||controller?.snapshot().busy)return;booting=true;bootPhase='checking';lastPercent=-1;loading.hidden=false;loading.dataset.state='running';retry.hidden=true;retry.disabled=true;reset.hidden=true;testExit.hidden=true;title.textContent='프로그램을 준비하는 중';progress(0,1,'저장된 패키지 확인 중');
        startupFullscreen.start();
        let candidate;
        try{
            const info=download?null:await saved();
            if(info)try{candidate=await readCache(info,progress,true);}catch(error){if(error.code!=='KERNEL_MIGRATION'||info.kernel||navigator.onLine===false)throw error;}
            if(!candidate)candidate=await fresh();
            if(disposed)throw Error('실행이 종료되었습니다.');
            detail.textContent='커널 준비 중';candidate.factory=await factory(candidate);compact(candidate);detail.textContent='오프라인 실행 준비 중';await worker();await commitCandidate(candidate);await activateCandidate(candidate);
        }catch(error){if(candidate?.created)await caches.delete(candidate.cacheName);if(recover){stopApplication();bootPhase='recovery';loading.hidden=true;throw error;}fail(error);}finally{booting=false;}
    }
    window.ADKBoot=Object.freeze({get phase(){return bootPhase;},get kernel(){return current?.resources.kernel||null;},get integrity(){return current?.integrity||null;},get kernelGeneration(){return kernelGeneration;},get fullscreen(){return startupFullscreen.snapshot();},get recovery(){return recovery?.snapshot()||null;},retry:()=>boot(),test,enterRecovery});
    reset.addEventListener('click',forceReset);
    testExit.addEventListener('click',async()=>{if(!testRecovery)return;const previous=testRecovery;testRecovery=null;testExit.hidden=true;reset.hidden=true;title.textContent='프로그램을 준비하는 중';loading.dataset.state='running';lastPercent=-1;try{const candidate=previous.info?await readCache(previous.info,progress,true):await fresh();candidate.factory=previous.factory;compact(candidate);await activateCandidate(candidate);}catch(error){fail(error);}});
    window.addEventListener('pagehide',()=>{disposed=true;cancelSplash();if(recoveryTimer!==null)clearTimeout(recoveryTimer);recoveryTimer=null;recovery?.close();startupFullscreen.stop();for(const abort of requests)abort.abort();requests.clear();},{once:true});
    // Gate activation in the stable host, including kernels already saved by older releases.
    window.addEventListener('message',gateInstalledVerification,true);
    startupFullscreen.start();
    splash();
})();
