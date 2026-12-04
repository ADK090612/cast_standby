window.ADKKernelFactory = (host, transfer) => {
    'use strict';
    const base=new URL('./',location.href),urlOrigin=base.origin,origin=base.protocol==='file:'?'null':urlOrigin,targetOrigin=origin==='null'?'*':origin;
    const token=transfer?.token||crypto.randomUUID(),cachePrefix='adk-standby-offline-v2:'+base.pathname;
    const statusURL=new URL('__adk_offline_status__',base).href,slots=transfer?.slots||{A:null,B:null,C:null};
    const timers=new Set(),requests=new Set(),loading=document.getElementById('adk-shell-loading');
    let generation=transfer?.generation||0,phase=transfer?'active':'booting',operation=null,activeCache=transfer?.activeCache||host.cacheName||null,previousRemoved=transfer?.previousRemoved||false,lastRollback=transfer?.lastRollback||false,duplicateRequested=false;
    const listeners=[];let mounted=false;
    const listen=(target,type,handler,options)=>{listeners.push({target,type,handler,options});if(mounted)target.addEventListener(type,handler,options);};
    const fullscreen=()=>Boolean(document.fullscreenElement||document.webkitFullscreenElement);
    const validOrigin=event=>event.origin===origin;
    const post=(frame,data)=>{try{frame?.contentWindow.postMessage({...data,token},targetOrigin);}catch{}};
    const later=(callback,delay)=>{const id=setTimeout(()=>{timers.delete(id);callback();},delay);timers.add(id);return id;};
    const cancel=id=>{if(id){clearTimeout(id);timers.delete(id);}};
    const appURL=(value=location.href,cache=null,stage=false)=>{
        const url=new URL('adk-app.html',base),source=new URL(value,base);
        for(const [key,value] of source.searchParams)if(!key.startsWith('adk_slot_')&&!['adk_frame','adk_stage','adk_cache','adk_cache_pending','adk_updater_cache','adk_shell_token','adk_fullscreen'].includes(key))url.searchParams.set(key,value);
        url.hash=source.hash;url.searchParams.set('adk_frame','app');url.searchParams.set('adk_shell_token',token);url.searchParams.set('adk_fullscreen',fullscreen()?'1':'0');
        if(cache)url.searchParams.set('adk_cache',cache);
        if(stage)url.searchParams.set('adk_stage','1');
        if(operation?.everFullscreen&&!fullscreen())url.searchParams.set('adk_windowed_handoff','1');
        return url;
    };
    function remove(slot){
        const frame=slots[slot];if(!frame)return;
        post(frame,{type:'abc-stop'});
        try{frame.contentWindow.ADKRuntime?.shutdown();frame.contentWindow.stop();}catch{}
        frame.remove();slots[slot]=null;
    }
    function frame(slot,url){
        remove(slot);const element=document.createElement('iframe');
        element.id='adk-slot-'+slot.toLowerCase();element.title=slot==='C'?'ADK 업데이트':'ADK Dash';
        element.className='adk-slot';element.setAttribute('allow','fullscreen; autoplay');element.setAttribute('allowfullscreen','');
        element.hidden=slot==='B';slots[slot]=element;document.body.append(element);element.src=url.href;
        return element;
    }
    function show(slot){
        for(const [name,element] of Object.entries(slots))if(element)element.hidden=name!==slot;
        if(loading)loading.hidden=true;
    }
    async function savedInfo(){
        try{return await(await caches.match(statusURL,{cacheName:cachePrefix})).json();}catch{return null;}
    }
    function snapshot(){
        return {kernel:host.info,kernelGeneration:host.generation,integrity:host.integrity,phase,generation,busy:Boolean(operation),activeSlot:slots.A?'A':null,frames:Object.fromEntries(Object.entries(slots).map(([name,value])=>[name,Boolean(value)])),parentActivity:{timers:timers.size,frames:0,idle:0,listeners:(mounted?listeners.length:0)+host.listenerCount,workers:0,observers:0,requests:requests.size},previousRemoved,lastRollback,activeCache};
    }
    async function request(url){
        const controller=new AbortController();requests.add(controller);
        try{const response=await fetch(url,{cache:'no-store',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(20000)])});if(!response.ok)throw new Error('업데이터 파일을 가져오지 못했습니다: HTTP '+response.status);return await response.arrayBuffer();}
        finally{requests.delete(controller);}
    }
    async function prepareUpdater(target,prior){
        if(!/^https?:$/.test(location.protocol)||!('caches' in window)||!navigator.serviceWorker)return target;
        const manifestURL=new URL('adk-assets/resource-list.js',base);manifestURL.searchParams.set('check',Date.now());
        let resources;
        try{
            const text=new TextDecoder().decode(await request(manifestURL));
            resources=JSON.parse(text.replace(/^\s*window\.ADKOfflineResources\s*=\s*/,'').replace(/;\s*$/,''));
        }catch(error){
            if(prior?.cacheName){
                const html=await caches.match(new URL('adk-update.html',base).href,{cacheName:prior.cacheName});
                if(html&&(await html.text()).includes('name="adk-abc-protocol" content="1"')){target.searchParams.set('adk_cache',prior.cacheName);return target;}
            }
            throw error;
        }
        if(resources.abcProtocol!==1)throw new Error('업데이터 형식이 변경되었습니다. 페이지를 새로고침한 후 다시 시도해 주세요.');
        const names=['adk-update.html','adk-update.js','adk-assets/adk-logo.svg','icon-192.png','adk-assets/fonts/9599f12fd42fc0bce1cd50b47a0c022e108d7aa64dd0d1bb0ed44f3282d900b4.woff2'];
        const files=await Promise.all(names.map(async name=>{
            const file=resources.files.find(item=>item.name===name);
            if(!/^[a-f0-9]{64}$/.test(file?.sha256))throw new Error('업데이터 검증 정보가 없습니다: '+name);
            if(prior?.cacheName){
                const cached=await caches.match(new URL(name,base).href,{cacheName:prior.cacheName});
                if(cached){const bytes=await cached.arrayBuffer(),digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),n=>n.toString(16).padStart(2,'0')).join('');if(digest===file.sha256)return {name,bytes};}
            }
            const url=new URL(name,base);url.searchParams.set('adk_revision',file.sha256);
            const bytes=await request(url),digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),n=>n.toString(16).padStart(2,'0')).join('');
            if(digest!==file.sha256)throw new Error('업데이터 파일이 변경되었습니다. 다시 시도해 주세요: '+name);
            return {name,bytes};
        }));
        const registration=await navigator.serviceWorker.register(new URL('sw.js',base).href,{scope:base.href,updateViaCache:'none'});
        const worker=registration.installing||registration.waiting||registration.active;
        if(!worker)throw new Error('업데이트 관리 기능을 시작하지 못했습니다.');
        if(worker?.state!=='activated')await new Promise((resolve,reject)=>{
            const cleanup=()=>{cancel(timeout);worker.removeEventListener('statechange',changed);};
            const timeout=later(()=>{cleanup();reject(new Error('업데이트 관리 기능을 시작하지 못했습니다.'));},15000);
            const changed=()=>{if(worker.state==='activated'){cleanup();resolve();}else if(worker.state==='redundant'){cleanup();reject(new Error('업데이트 관리 기능을 시작하지 못했습니다.'));}};
            worker.addEventListener('statechange',changed);changed();
        });
        if(!navigator.serviceWorker.controller)await new Promise((resolve,reject)=>{
            const cleanup=()=>{cancel(timeout);navigator.serviceWorker.removeEventListener('controllerchange',changed);};
            const changed=()=>{cleanup();resolve();},timeout=later(()=>{cleanup();reject(new Error('업데이트 관리 연결에 실패했습니다.'));},15000);
            navigator.serviceWorker.addEventListener('controllerchange',changed,{once:true});
        });
        const name=cachePrefix+':updater:'+resources.revision+':'+crypto.randomUUID();operation.updaterCache=name;
        const rootURL=new URL(location.href);rootURL.searchParams.set('adk_updater_cache',name);history.replaceState(history.state,'',rootURL.href);
        const cache=await caches.open(name);
        for(const file of files)await cache.put(new URL(file.name,base),new Response(file.bytes,{headers:{'Content-Type':file.name.endsWith('.html')?'text/html;charset=utf-8':file.name.endsWith('.js')?'text/javascript;charset=utf-8':file.name.endsWith('.svg')?'image/svg+xml':file.name.endsWith('.woff2')?'font/woff2':'image/png'}}));
        target.searchParams.set('adk_cache',name);return target;
    }
    async function cleanUpdater(){
        const name=operation?.updaterCache;if(name)await caches.delete(name);
        const url=new URL(location.href);url.searchParams.delete('adk_updater_cache');history.replaceState(history.state,'',url.href);
    }
    function noteDuplicateUpdate(){
        if(phase==='active'&&!operation)return;
        duplicateRequested=true;
        if(operation)post(slots.C,{type:'abc-duplicate-update',operation:operation.id});
    }
    async function startUpdate(url){
        if(phase!=='active'||operation){noteDuplicateUpdate();return false;}
        const target=new URL(url,base);
        if(target.origin!==urlOrigin||target.pathname!==new URL('adk-update.html',base).pathname)return false;
        phase='updating';previousRemoved=false;lastRollback=false;duplicateRequested=false;
        const prior=await savedInfo()||(activeCache?{cacheName:activeCache}:null);activeCache=prior?.cacheName||activeCache;
        operation={id:crypto.randomUUID(),prior,returnURL:target.searchParams.get('return')||location.href,prepared:null,timeout:null,everFullscreen:fullscreen()};
        try{slots.A.contentWindow.ADKRuntime?.shutdown();slots.A.contentWindow.stop();}catch{}
        // Free the old application's entire document and realm while preserving its logical slot.
        slots.A.hidden=true;slots.A.src='about:blank';
        target.searchParams.set('abc_shell','1');target.searchParams.set('abc_token',token);target.searchParams.set('abc_operation',operation.id);
        try{const prepared=await prepareUpdater(target,prior);if(duplicateRequested)prepared.searchParams.set('duplicate','1');const updater=frame('C',prepared);updater.addEventListener('load',()=>{if(duplicateRequested&&operation)post(updater,{type:'abc-duplicate-update',operation:operation.id});},{once:true});show('C');}
        catch(error){const url=new URL(operation.returnURL,base);url.searchParams.set('adk_update_error',error.message);operation.returnURL=url.href;for(const request of requests)request.abort();await rollback();}
        return true;
    }
    async function prepare(data){
        if(!operation||!['updating','error'].includes(phase))return;
        remove('B');cancel(operation.timeout);
        const info=data.info;
        if(info&&(!info.cacheName?.startsWith(cachePrefix+':')||!/^[a-f0-9]{64}$/.test(info.revision)))return fail('새 패키지 정보가 올바르지 않습니다.');
        phase='verifying';
        try{const candidate=await host.prepareCandidate(info,new URL(slots.C.src).searchParams.has('simulate'),(value,total)=>post(slots.C,{type:'abc-verify-progress',operation:operation.id,value,total}));operation.candidate=candidate;}catch(error){return fail(error.message);}
        operation.prepared=info||null;phase='preparing';
        const url=appURL(data.returnURL||operation.returnURL,operation.candidate?.cacheName||info?.cacheName||activeCache,true),test=new URL(slots.C.src).searchParams;
        if(test.has('simulate')&&test.get('host_test')==='failure')url.searchParams.set('adk_fail_stage','1');
        frame('B',url);
        operation.timeout=later(()=>fail('새 화면이 준비되지 않았습니다. 다시 시도해 주세요.'),20000);
    }
    function fail(message){
        if(!operation)return;cancel(operation.timeout);operation.timeout=null;remove('B');phase='error';
        post(slots.C,{type:'abc-stage-failed',operation:operation.id,message});show('C');
    }
    function activate(){
        if(!operation||phase!=='committing'||!slots.B)return;
        cancel(operation.timeout);operation.timeout=null;
        remove('A');slots.A=slots.B;slots.B=null;slots.A.id='adk-slot-a';generation++;previousRemoved=true;
        activeCache=operation.candidate?.cacheName||operation.prepared?.cacheName||null;phase='activating';
        try{
            const url=new URL(operation.returnURL,base);
            if(url.origin===urlOrigin&&[base.pathname,new URL('index.html',base).pathname].includes(url.pathname)){
                for(const key of ['adk_frame','adk_stage','adk_cache','adk_shell_token','adk_fullscreen','adk_host_result','adk_host_token','adk_host_close_test','adk_host_close_cache'])url.searchParams.delete(key);
                history.replaceState(history.state,'',url.href);
            }
        }catch{}
        post(slots.A,{type:'abc-activate',fullscreen:fullscreen(),manager:snapshot()});
    }
    async function rollback(){
        if(!operation)return;
        phase='rolling-back';await cleanUpdater().catch(()=>{});
        cancel(operation.timeout);remove('B');remove('C');remove('A');
        const prior=operation.prior,returnTarget=operation.returnURL;activeCache=prior?.cacheName||null;operation=null;phase='booting';lastRollback=true;
        frame('A',appURL(returnTarget,activeCache,false));show('A');
    }
    function fullscreenState(event){
        const active=fullscreen();if(operation&&active)operation.everFullscreen=true;
        // A boot-time state broadcast must not erase the saved restore intent before the first gesture.
        if(active||['fullscreenchange','webkitfullscreenchange'].includes(event?.type))try{sessionStorage.setItem('dashboardFullscreenWasActive',String(active));}catch{}
        for(const item of Object.values(slots))post(item,{type:'abc-fullscreen-state',fullscreen:active,manager:snapshot()});
    }
    function fullscreenRequest(event){
        const data=event.data;
        if(event.source!==slots.A?.contentWindow&&event.source!==slots.C?.contentWindow)return;
        const reply=error=>{try{event.source.postMessage({type:'adk-fullscreen-exit-result',requestId:data.requestId,ok:!error,message:error?.message||''},targetOrigin);}catch{}};
        try{
            let result;
            if(data.type==='abc-fullscreen-enter'){
                const root=document.documentElement,request=root.requestFullscreen||root.webkitRequestFullscreen;
                if(!request)throw new Error('전체화면 전환을 지원하지 않습니다.');
                result=request.call(root);
            }else if(fullscreen()){
                const exit=document.exitFullscreen||document.webkitExitFullscreen;result=exit.call(document);
            }
            Promise.resolve(result).then(()=>{fullscreenState();reply();},reply);
        }catch(error){reply(error);}
    }
    const publish=()=>{window.ADKFullscreenHost=Object.freeze({abcShell:true,fullscreenExitBridge:true,contains:child=>Object.values(slots).some(item=>item?.contentWindow===child),snapshot});
    window.ADKRuntime=Object.freeze({stopped:true,get activity(){return snapshot().parentActivity;}});};
    listen(document,'fullscreenchange',fullscreenState);listen(document,'webkitfullscreenchange',fullscreenState);
    listen(window,'message',event=>{
        if(!validOrigin(event))return;
        const data=event.data;if(!data||typeof data!=='object')return;
        if(['adk-fullscreen-exit-request','abc-fullscreen-enter'].includes(data.type)){
            if(typeof data.requestId==='string'&&data.requestId.length<=96)fullscreenRequest(event);return;
        }
        if(data.token!==token)return;
        if(event.source===slots.A?.contentWindow){
            if(data.type==='abc-app-ready'&&phase==='booting'){phase='active';show('A');fullscreenState();navigator.serviceWorker?.controller?.postMessage({type:'adk-prune-caches'});}
            else if(data.type==='abc-app-ready'&&phase==='activating'){phase='finishing';show('A');post(slots.C,{type:'abc-cleanup',operation:operation.id});}
            else if(data.type==='abc-app-error'&&operation){remove('A');phase='error';show('C');post(slots.C,{type:'abc-revert',operation:operation.id,message:data.message});}
            else if(data.type==='abc-app-error'&&phase==='booting'){remove('A');host.bootError(data.message);}
            else if(data.type==='abc-update')startUpdate(data.url).catch(error=>fail(error.message));
            else if(data.type==='abc-update-duplicate')noteDuplicateUpdate();
            else if(data.type==='abc-recovery'&&phase==='active'&&!operation){
                const action=data.action==='redownload'?'redownload':'menu';
                if(host.enterRecovery)host.enterRecovery(action);
                else {const url=new URL('index.html',base);url.searchParams.set('adk_recovery','1');url.searchParams.set('adk_recovery_action',action);location.replace(url.href);}
            }
            else if(data.type==='abc-integrity-test'&&phase==='active'&&!operation)host.test(data.kind).then(result=>post(slots.A,{type:'abc-test-result',result})).catch(error=>post(slots.A,{type:'abc-test-result',result:{error:error.message}}));
            else if(data.type==='adk-close-test-result'&&window.opener){window.opener.postMessage(data,targetOrigin);window.close();}
            return;
        }
        if(event.source===slots.B?.contentWindow){
            if(data.type==='abc-stage-ready'&&phase==='preparing'){
                cancel(operation.timeout);operation.timeout=null;
                const test=new URL(slots.C.src).searchParams;
                if(test.has('simulate')&&test.get('host_test')==='inspect'){
                    phase='staged';let activity=null;try{activity=slots.B.contentWindow.ADKRuntime.activity;}catch{}
                    post(slots.C,{type:'abc-inspection-ready',operation:operation.id,snapshot:snapshot(),activity});
                }else{phase='committing';post(slots.C,{type:'abc-commit',operation:operation.id});}
            }
            else if(data.type==='abc-stage-error')fail(data.message||'새 화면을 준비하지 못했습니다.');
            return;
        }
        if(event.source!==slots.C?.contentWindow||!operation||data.operation!==operation.id)return;
        if(data.type==='abc-package-prepared')prepare(data).catch(error=>fail(error.message));
        else if(data.type==='abc-apply-stage'&&phase==='staged'){phase='committing';post(slots.C,{type:'abc-commit',operation:operation.id});}
        else if(data.type==='abc-package-committed')activate();
        else if(data.type==='abc-update-error'){cancel(operation.timeout);operation.timeout=null;remove('B');phase='error';show('C');}
        else if(data.type==='abc-cleanup-complete'){
            remove('C');const candidate=operation.candidate;cleanUpdater().catch(()=>{}).finally(async()=>{operation=null;phase='active';fullscreenState();try{await host.activateCandidate(candidate);}catch(error){post(slots.A,{type:'abc-kernel-error',message:error.message});}navigator.serviceWorker?.controller?.postMessage({type:'adk-prune-caches'});});
        }
        else if(data.type==='abc-cancel')rollback();
    });
    listen(window,'pagehide',()=>{for(const item of Object.values(slots))post(item,{type:'abc-stop'});for(const controller of requests)controller.abort();requests.clear();for(const id of timers)clearTimeout(id);timers.clear();},{once:true});
    const mount=()=>{
        if(mounted)return;mounted=true;
        for(const item of listeners)item.target.addEventListener(item.type,item.handler,item.options);
        publish();
        if(!slots.A){frame('A',appURL(location.href,activeCache));}else fullscreenState();
    };
    const release=()=>{
        if(operation||phase!=='active')throw new Error('현재 파티션 전환이 끝난 후 커널을 교체할 수 있습니다.');
        for(const item of listeners)item.target.removeEventListener(item.type,item.handler,item.options);mounted=false;
        for(const controller of requests)controller.abort();requests.clear();for(const id of timers)clearTimeout(id);timers.clear();
        return {token,slots,generation,activeCache,previousRemoved,lastRollback};
    };
    const destroy=()=>{for(const item of listeners)item.target.removeEventListener(item.type,item.handler,item.options);mounted=false;for(const controller of requests)controller.abort();requests.clear();for(const id of timers)clearTimeout(id);timers.clear();for(const slot of ['A','B','C'])remove(slot);phase='integrity-error';operation=null;};
    return Object.freeze({mount,release,destroy,snapshot});
};
