(() => {
    'use strict';
    const runtimeURL=new URL(location.href);
    const abcMode=window.parent!==window&&runtimeURL.searchParams.get('adk_frame')==='app'&&Boolean(runtimeURL.searchParams.get('adk_shell_token'));
    const messageOrigin=runtimeURL.protocol==='file:'?'null':runtimeURL.origin;
    const abcToken=runtimeURL.searchParams.get('adk_shell_token'),abcOrigin=messageOrigin==='null'?'*':messageOrigin;
    let holding=abcMode&&runtimeURL.searchParams.get('adk_stage')==='1',abcFullscreen=runtimeURL.searchParams.get('adk_fullscreen')==='1';
    let managerState={phase:holding?'preparing':'booting',busy:true};
    let stageError='',stageStyle=null;
    if(holding){
        document.documentElement.classList.add('adk-stage-held');stageStyle=document.createElement('style');
        stageStyle.textContent='html.adk-stage-held *,html.adk-stage-held *::before,html.adk-stage-held *::after{animation-play-state:paused!important;transition:none!important}';
        document.head.append(stageStyle);
    }
    const parked=new Map(),aliases=new Map();let parkedId=0;
    // Loaded before application scripts so a fullscreen owner can become an idle host.
    const windowedParameter='adk_windowed_handoff';
    let windowedHandoff=abcMode&&runtimeURL.searchParams.get('adk_windowed_handoff')==='1';
    try{
        const url=new URL(location.href);
        if(window.parent===window&&url.searchParams.get(windowedParameter)==='1'){
            windowedHandoff=true;url.searchParams.delete(windowedParameter);
            try{window.history.replaceState(window.history.state,'',url.href);}catch{}
            try{sessionStorage.setItem('dashboardFullscreenWasActive','false');}catch{}
        }else if(!abcMode&&window.parent!==window&&window.parent.ADKFullscreenHost?.contains(window)){
            const owner=window.parent.document;
            windowedHandoff=!owner.fullscreenElement&&!owner.webkitFullscreenElement;
        }
    }catch{}
    const native={
        timeout:window.setTimeout.bind(window),clearTimeout:window.clearTimeout.bind(window),
        interval:window.setInterval.bind(window),clearInterval:window.clearInterval.bind(window),
        raf:window.requestAnimationFrame?.bind(window),cancelRaf:window.cancelAnimationFrame?.bind(window),
        idle:window.requestIdleCallback?.bind(window),cancelIdle:window.cancelIdleCallback?.bind(window),
        microtask:window.queueMicrotask?.bind(window),fetch:window.fetch?.bind(window),
        add:EventTarget.prototype.addEventListener,remove:EventTarget.prototype.removeEventListener
    };
    const timers=new Map(),frames=new Set(),idleJobs=new Set(),listeners=new Set(),listenerIndex=new WeakMap();
    const workers=new Set(),observers=new Set(),requests=new Set(),audioContexts=new Set(),objectURLs=new Set();
    const lifetime=new AbortController();
    const retiredListeners=typeof WeakRef==='function'&&typeof FinalizationRegistry==='function'?new FinalizationRegistry(ref=>listeners.delete(ref)):null;
    let stopped=false,hostFrame=null,fullscreenExitRequest=null,fullscreenExitSequence=0;
    const park=(kind,args)=>{const id=--parkedId;parked.set(id,{kind,args});return id;};
    const unpark=id=>{if(parked.delete(id))return null;const actual=aliases.get(id)||id;aliases.delete(id);return actual;};
    const abcPost=data=>window.parent.postMessage({...data,token:abcToken},abcOrigin);
    function activateStage(){
        if(!holding||stopped)return;holding=false;
        document.documentElement.classList.remove('adk-stage-held');stageStyle?.remove();stageStyle=null;
        const pending=[...parked];parked.clear();
        for(const [id,job] of pending){
            if(job.kind==='fetch'){window.fetch(...job.args.values).then(job.args.resolve,job.args.reject);continue;}
            if(job.kind==='microtask'){window.queueMicrotask(job.args[0]);continue;}
            const args=[...job.args];
            if(job.kind!=='interval'&&typeof args[0]==='function'){const handler=args[0];args[0]=function(...values){aliases.delete(id);return handler.apply(this,values);};}
            const handle=job.kind==='timeout'?window.setTimeout(...args):job.kind==='interval'?window.setInterval(...args):job.kind==='frame'?window.requestAnimationFrame(args[0]):window.requestIdleCallback(...args);
            aliases.set(id,handle);
        }
        try{const url=new URL(location.href);url.searchParams.delete('adk_stage');history.replaceState(history.state,'',url.href);}catch{}
        window.dispatchEvent(new Event('standby-stage-activated'));
    }
    if(abcMode){
        native.add.call(window,'error',event=>{
            if(!holding)return;
            const target=event.target,core=target?.tagName==='SCRIPT'||target?.tagName==='LINK'&&target.rel==='stylesheet';
            if(event.error||core)stageError=event.message||'새 화면 실행 파일을 불러오지 못했습니다: '+(target.src||target.href||'');
        },true);
        native.add.call(window,'message',event=>{
            if(event.source!==window.parent||event.origin!==messageOrigin||event.data?.token!==abcToken)return;
            if(event.data.manager)managerState=event.data.manager;
            if(event.data.type==='abc-test-result')window.dispatchEvent(new CustomEvent('standby-kernel-test-result',{detail:event.data.result}));
            if(event.data.type==='abc-kernel-error')window.dispatchEvent(new CustomEvent('standby-kernel-test-result',{detail:{error:event.data.message}}));
            if(event.data.type==='abc-stop'){shutdown();return;}
            if(['abc-fullscreen-state','abc-activate'].includes(event.data.type)){
                abcFullscreen=Boolean(event.data.fullscreen);
                if(event.data.type==='abc-activate')activateStage();
                try{document.dispatchEvent(new Event('fullscreenchange'));}catch{}
                try{window.dispatchEvent(new Event('standby-shell-state'));}catch{}
            }
        });
    }
    function schedule(handler,delay,args,interval){
        if(stopped)return 0;let id;
        if(holding)return park(interval?'interval':'timeout',[handler,delay,...args]);
        const callback=typeof handler==='function'?function(...values){if(!interval)timers.delete(id);if(!stopped)return handler.apply(this,values);}:handler;
        id=(interval?native.interval:native.timeout)(callback,delay,...args);timers.set(id,interval);return id;
    }
    window.setTimeout=(handler,delay,...args)=>schedule(handler,delay,args,false);
    window.setInterval=(handler,delay,...args)=>schedule(handler,delay,args,true);
    window.clearTimeout=window.clearInterval=id=>{id=unpark(id);if(id===null)return;timers.delete(id);native.clearTimeout(id);};
    if(native.raf){
        window.requestAnimationFrame=handler=>{if(stopped)return 0;if(holding)return park('frame',[handler]);const id=native.raf(time=>{frames.delete(id);if(!stopped)handler(time);});frames.add(id);return id;};
        window.cancelAnimationFrame=id=>{id=unpark(id);if(id===null)return;frames.delete(id);native.cancelRaf(id);};
    }
    if(native.idle){
        window.requestIdleCallback=(handler,options)=>{if(stopped)return 0;if(holding)return park('idle',[handler,options]);const id=native.idle(deadline=>{idleJobs.delete(id);if(!stopped)handler(deadline);},options);idleJobs.add(id);return id;};
        window.cancelIdleCallback=id=>{id=unpark(id);if(id===null)return;idleJobs.delete(id);native.cancelIdle(id);};
    }
    if(native.microtask)window.queueMicrotask=handler=>{if(stopped)return;if(holding){park('microtask',[handler]);return;}native.microtask(()=>{if(!stopped)handler();});};
    function forget(entry){
        listeners.delete(entry.ref);entry.entries.delete(entry.listener);
        retiredListeners?.unregister(entry.ref);
        if(entry.signal&&entry.abort)native.remove.call(entry.signal,'abort',entry.abort);
    }
    EventTarget.prototype.addEventListener=function(type,listener,options){
        if(stopped||!listener)return;
        const capture=typeof options==='boolean'?options:Boolean(options?.capture),key=String(type)+'|'+capture;
        if(options?.signal?.aborted)return;
        let target=listenerIndex.get(this);if(!target){target=new Map();listenerIndex.set(this,target);}
        let entries=target.get(key);if(!entries){entries=new Map();target.set(key,entries);}
        if(entries.has(listener))return;
        const entry={target:this,type,listener,capture,entries,signal:options?.signal,wrapped:null,abort:null};
        entry.wrapped=function(event){
            if(options?.once)forget(entry);
            if(stopped)return;
            if(typeof listener==='function')return listener.call(this,event);
            return listener.handleEvent(event);
        };
        native.add.call(this,type,entry.wrapped,options);entries.set(listener,entry);
        entry.ref=retiredListeners?new WeakRef(entry):entry;
        listeners.add(entry.ref);
        retiredListeners?.register(entry,entry.ref,entry.ref);
        if(entry.signal){entry.abort=()=>forget(entry);native.add.call(entry.signal,'abort',entry.abort,{once:true});}
    };
    EventTarget.prototype.removeEventListener=function(type,listener,options){
        const capture=typeof options==='boolean'?options:Boolean(options?.capture);
        const entry=listenerIndex.get(this)?.get(String(type)+'|'+capture)?.get(listener);
        if(entry){forget(entry);return native.remove.call(this,type,entry.wrapped,options);}
        return native.remove.call(this,type,listener,options);
    };
    for(const name of ['Worker','SharedWorker'])if(typeof window[name]==='function'){
        window[name]=new Proxy(window[name],{construct(target,args,newTarget){
            if(stopped)throw new DOMException('Application runtime stopped','AbortError');
            const worker=Reflect.construct(target,args,newTarget);workers.add(worker);
            if(typeof worker.terminate==='function'){
                const terminate=worker.terminate.bind(worker);
                worker.terminate=(...values)=>{workers.delete(worker);return terminate(...values);};
            }
            return worker;
        }});
    }
    for(const name of ['MutationObserver','ResizeObserver','IntersectionObserver','PerformanceObserver'])if(typeof window[name]==='function'){
        window[name]=new Proxy(window[name],{construct(target,args,newTarget){
            const callback=args[0],observer=Reflect.construct(target,[function(...values){if(!stopped)return callback.apply(this,values);},...args.slice(1)],newTarget);
            const observe=observer.observe?.bind(observer),disconnect=observer.disconnect.bind(observer);
            if(observe)observer.observe=(...values)=>{
                if(stopped)return;
                const result=observe(...values);
                observers.add(observer);
                return result;
            };
            observer.disconnect=()=>{observers.delete(observer);return disconnect();};
            observers.add(observer);return observer;
        }});
    }
    for(const name of ['AudioContext','webkitAudioContext'])if(typeof window[name]==='function'){
        window[name]=new Proxy(window[name],{construct(target,args,newTarget){
            if(stopped)throw new DOMException('Application runtime stopped','AbortError');
            const context=Reflect.construct(target,args,newTarget);audioContexts.add(context);return context;
        }});
    }
    if(native.fetch)window.fetch=(input,options={})=>{
        if(stopped)return Promise.reject(new DOMException('Application runtime stopped','AbortError'));
        if(holding)return new Promise((resolve,reject)=>park('fetch',{values:[input,options],resolve,reject}));
        const request={},signal=options?.signal||input?.signal;
        const combined=signal?AbortSignal.any([signal,lifetime.signal]):lifetime.signal;
        const fetching=native.fetch(input,{...options,signal:combined});
        requests.add(request);
        return fetching.then(
            response=>{
                requests.delete(request);
                for(const name of ['arrayBuffer','blob','bytes','formData','json','text'])if(typeof response[name]==='function'){
                    const read=response[name].bind(response);
                    response[name]=async(...args)=>{
                        if(stopped)throw new DOMException('Application runtime stopped','AbortError');
                        const reading={};requests.add(reading);
                        try{return await read(...args);}finally{requests.delete(reading);}
                    };
                }
                return response;
            },error=>{requests.delete(request);throw error;}
        );
    };
    if(URL.createObjectURL){
        const create=URL.createObjectURL.bind(URL),revoke=URL.revokeObjectURL.bind(URL);
        URL.createObjectURL=value=>{const url=create(value);objectURLs.add(url);return url;};
        URL.revokeObjectURL=url=>{objectURLs.delete(url);revoke(url);};
    }
    function shutdown(){
        if(stopped)return;
        // Release pending cache locks before disabling listeners and retry timers.
        try{window.ADKOfflineCache?.stop()?.catch(()=>{});}catch{}
        try{window.dispatchEvent(new Event('standby-runtime-stop'));}catch{}
        try{window.ADKDiagnostics?.deactivate();}catch{}
        stopped=true;
        parked.clear();aliases.clear();
        lifetime.abort();requests.clear();
        for(const id of timers.keys())native.clearTimeout(id);timers.clear();
        for(const id of frames)native.cancelRaf(id);frames.clear();
        for(const id of idleJobs)native.cancelIdle(id);idleJobs.clear();
        for(const observer of observers)observer.disconnect();observers.clear();
        for(const worker of workers){worker.onmessage=null;worker.onerror=null;worker.terminate?.();worker.port?.close();}workers.clear();
        for(const ref of listeners){
            const entry=retiredListeners?ref.deref():ref;
            if(entry){native.remove.call(entry.target,entry.type,entry.wrapped,entry.capture);forget(entry);}
        }
        listeners.clear();
        for(const context of audioContexts)try{context.close().catch(()=>{});}catch{}audioContexts.clear();
        for(const media of document.querySelectorAll('audio,video'))try{media.pause();media.removeAttribute('src');media.load();}catch{}
        try{window.speechSynthesis?.cancel();}catch{}
        for(const animation of document.getAnimations?.()||[])animation.cancel();
        for(const url of [...objectURLs])URL.revokeObjectURL(url);
    }
    function fullscreenDocument(){
        try{if(window.parent!==window&&window.parent.ADKFullscreenHost?.contains(window))return window.parent.document;}catch{}
        return document;
    }
    async function exitFullscreen(){
        let host=null;
        if(abcMode)host=window.parent;
        try{if(window.parent!==window&&window.parent.ADKFullscreenHost?.contains(window)&&window.parent.ADKFullscreenHost.fullscreenExitBridge)host=window.parent;}catch{}
        if(host){
            if(fullscreenExitRequest)return fullscreenExitRequest;
            const requestId='exit-'+Date.now()+'-'+(++fullscreenExitSequence);
            const request=new Promise((resolve,reject)=>{
                let timeout;
                const cleanup=()=>{window.removeEventListener('message',receive);window.clearTimeout(timeout);};
                const receive=event=>{
                    if(event.source!==host||event.origin!==messageOrigin||event.data?.type!=='adk-fullscreen-exit-result'||event.data.requestId!==requestId)return;
                    cleanup();
                    if(event.data.ok)resolve(true);else reject(new Error(event.data.message||'전체화면을 종료하지 못했습니다.'));
                };
                window.addEventListener('message',receive);
                timeout=window.setTimeout(()=>{cleanup();reject(new DOMException('전체화면 종료 요청에 응답이 없습니다.','TimeoutError'));},3000);
                try{host.postMessage({type:'adk-fullscreen-exit-request',requestId,token:abcToken},abcMode?abcOrigin:location.origin);}catch(error){cleanup();reject(error);}
            });
            fullscreenExitRequest=request;
            try{return await request;}finally{if(fullscreenExitRequest===request)fullscreenExitRequest=null;}
        }
        const owner=fullscreenDocument();
        if(!owner.fullscreenElement&&!owner.webkitFullscreenElement)return true;
        const exit=owner.exitFullscreen||owner.webkitExitFullscreen;if(!exit)return false;
        await exit.call(owner);return true;
    }
    function notifyUpdateBlocked(){
        if(!abcMode)return false;
        abcPost({type:'abc-update-duplicate'});return true;
    }
    function hostUpdate(url){
        if(abcMode){
            const target=new URL(url,location.href);
            if(target.origin!==runtimeURL.origin||target.pathname!==new URL('./adk-update.html',location.href).pathname)return false;
            shutdown();abcPost({type:'abc-update',url:target.href});return true;
        }
        const owner=fullscreenDocument(),element=owner.fullscreenElement||owner.webkitFullscreenElement;
        if(owner!==document||!element||![document.documentElement,document.body].includes(element))return false;
        const target=new URL(url,location.href);
        if(target.origin!==location.origin||target.pathname!==new URL('./adk-update.html',location.href).pathname)return false;
        shutdown();window.stop();
        hostFrame=document.createElement('iframe');hostFrame.id='adk-fullscreen-content';hostFrame.title='ADK Dash';
        hostFrame.setAttribute('allow','fullscreen; autoplay');hostFrame.setAttribute('allowfullscreen','');
        hostFrame.style.cssText='position:fixed;inset:0;width:100%;height:100%;border:0;display:block;background:#000;color-scheme:dark';
        window.ADKFullscreenHost=Object.freeze({contains:child=>hostFrame.contentWindow===child,fullscreenExitBridge:true});
        let leaving=false,releasing=false;
        const appPaths=new Set([new URL('./',location.href).pathname,new URL('./index.html',location.href).pathname]);
        const releaseWhenWindowed=()=>{
            if(leaving||releasing||document.fullscreenElement||document.webkitFullscreenElement)return;
            try{
                // An installer, failed download or in-flight navigation must finish first.
                if(hostFrame.contentDocument?.readyState!=='complete')return;
                const appURL=new URL(hostFrame.contentWindow.location.href);
                if(appURL.origin!==location.origin||!appPaths.has(appURL.pathname))return;
                appURL.searchParams.set(windowedParameter,'1');
                releasing=true;
                try{location.replace(appURL.href);}catch{releasing=false;}
            }catch{}
        };
        const forward=()=>{
            try{sessionStorage.setItem('dashboardFullscreenWasActive',String(Boolean(document.fullscreenElement||document.webkitFullscreenElement)));}catch{}
            try{hostFrame.contentDocument?.dispatchEvent(new hostFrame.contentWindow.Event('fullscreenchange'));}catch{}
            releaseWhenWindowed();
        };
        // Only lifecycle events remain in the host; no timers, polling or application work.
        native.add.call(document,'fullscreenchange',forward);native.add.call(document,'webkitfullscreenchange',forward);
        native.add.call(hostFrame,'load',releaseWhenWindowed);
        native.add.call(window,'pagehide',()=>{leaving=true;},{once:true});
        native.add.call(window,'message',event=>{
            const request=event.data;
            if(leaving||releasing||event.origin!==location.origin||event.source!==hostFrame.contentWindow||request?.type!=='adk-fullscreen-exit-request'||typeof request.requestId!=='string'||request.requestId.length>96)return;
            const reply=error=>{try{event.source.postMessage({type:'adk-fullscreen-exit-result',requestId:request.requestId,ok:!error,message:error?.message||''},event.origin);}catch{}};
            try{
                if(!document.fullscreenElement&&!document.webkitFullscreenElement){reply();releaseWhenWindowed();return;}
                const exit=document.exitFullscreen||document.webkitExitFullscreen;
                if(!exit)throw new Error('전체화면 종료를 지원하지 않는 브라우저입니다.');
                Promise.resolve(exit.call(document)).then(()=>reply(),reply);
            }catch(error){reply(error);}
        });
        if(window.opener&&target.searchParams.get('host_test')==='close'&&['cache','empty'].includes(target.searchParams.get('simulate'))){
            const token=new URL(target.searchParams.get('return'),location.href).searchParams.get('adk_host_token');
            native.add.call(window,'message',event=>{
                if(event.origin!==location.origin||event.source!==hostFrame.contentWindow||event.data?.type!=='adk-close-test-result'||!token||event.data.result?.token!==token)return;
                window.opener.postMessage(event.data,location.origin);window.close();
            });
        }
        document.head.querySelectorAll('style,script,link[rel="stylesheet"]').forEach(node=>node.remove());
        document.documentElement.style.cssText='margin:0;width:100%;height:100%;background:#000;overflow:hidden';
        document.body.style.cssText='margin:0;width:100%;height:100%;background:#000;overflow:hidden';
        document.body.replaceChildren(hostFrame);hostFrame.src=target.href;
        return true;
    }
    async function requestFullscreen(){
        if(!abcMode){const root=fullscreenDocument().documentElement,request=root.requestFullscreen||root.webkitRequestFullscreen;if(request)await request.call(root);return;}
        const requestId='enter-'+Date.now()+'-'+(++fullscreenExitSequence);
        await new Promise((resolve,reject)=>{
            let timeout;const cleanup=()=>{window.removeEventListener('message',receive);window.clearTimeout(timeout);};
            const receive=event=>{if(event.source!==window.parent||event.origin!==messageOrigin||event.data?.type!=='adk-fullscreen-exit-result'||event.data.requestId!==requestId)return;cleanup();event.data.ok?resolve():reject(new Error(event.data.message));};
            window.addEventListener('message',receive);timeout=window.setTimeout(()=>{cleanup();reject(new Error('전체화면 전환 요청에 응답이 없습니다.'));},3000);
            abcPost({type:'abc-fullscreen-enter',requestId});
        });
    }
    const stageReady=error=>{
        if(!abcMode||stopped)return;
        if(error){abcPost({type:'abc-app-error',message:error.message||String(error)});return;}
        if(holding&&(stageError||runtimeURL.searchParams.get('adk_fail_stage')==='1')){abcPost({type:'abc-stage-error',message:stageError||'개발자 시험: 새 파티션 B의 준비 실패'});return;}
        abcPost({type:holding?'abc-stage-ready':'abc-app-ready'});
    };
    const canStartUpdate=()=>{if(!abcMode)return true;try{const state=window.parent.ADKFullscreenHost.snapshot();return state.phase==='active'&&!state.busy;}catch{return managerState.phase==='active'&&!managerState.busy;}};
    window.ADKRuntime=Object.freeze({shutdown,hostUpdate,notifyUpdateBlocked,fullscreenDocument,exitFullscreen,requestFullscreen,stageReady,canStartUpdate,abcMode,windowedHandoff,isFullscreen:()=>abcMode?abcFullscreen:Boolean(fullscreenDocument().fullscreenElement||fullscreenDocument().webkitFullscreenElement),get managerState(){return managerState;},get staged(){return holding;},get stopped(){return stopped;},get parked(){return parked.size;},get activity(){return {timers:timers.size,frames:frames.size,idle:idleJobs.size,listeners:listeners.size,workers:workers.size,observers:observers.size,requests:requests.size};}});
})();
