(() => {
    'use strict';
    // Loaded before application scripts so a fullscreen owner can become an idle host.
    const windowedParameter='adk_windowed_handoff';
    let windowedHandoff=false;
    try{
        const url=new URL(location.href);
        if(window.parent===window&&url.searchParams.get(windowedParameter)==='1'){
            windowedHandoff=true;url.searchParams.delete(windowedParameter);
            try{window.history.replaceState(window.history.state,'',url.href);}catch{}
            try{sessionStorage.setItem('dashboardFullscreenWasActive','false');}catch{}
        }else if(window.parent!==window&&window.parent.ADKFullscreenHost?.contains(window)){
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
    let stopped=false,hostFrame=null,fullscreenExitRequest=null,fullscreenExitSequence=0;
    function schedule(handler,delay,args,interval){
        if(stopped)return 0;let id;
        const callback=typeof handler==='function'?function(...values){if(!interval)timers.delete(id);if(!stopped)return handler.apply(this,values);}:handler;
        id=(interval?native.interval:native.timeout)(callback,delay,...args);timers.set(id,interval);return id;
    }
    window.setTimeout=(handler,delay,...args)=>schedule(handler,delay,args,false);
    window.setInterval=(handler,delay,...args)=>schedule(handler,delay,args,true);
    window.clearTimeout=window.clearInterval=id=>{timers.delete(id);native.clearTimeout(id);};
    if(native.raf){
        window.requestAnimationFrame=handler=>{if(stopped)return 0;const id=native.raf(time=>{frames.delete(id);if(!stopped)handler(time);});frames.add(id);return id;};
        window.cancelAnimationFrame=id=>{frames.delete(id);native.cancelRaf(id);};
    }
    if(native.idle){
        window.requestIdleCallback=(handler,options)=>{if(stopped)return 0;const id=native.idle(deadline=>{idleJobs.delete(id);if(!stopped)handler(deadline);},options);idleJobs.add(id);return id;};
        window.cancelIdleCallback=id=>{idleJobs.delete(id);native.cancelIdle(id);};
    }
    if(native.microtask)window.queueMicrotask=handler=>{if(!stopped)native.microtask(()=>{if(!stopped)handler();});};
    function forget(entry){
        listeners.delete(entry);entry.entries.delete(entry.listener);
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
        native.add.call(this,type,entry.wrapped,options);entries.set(listener,entry);listeners.add(entry);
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
            const worker=Reflect.construct(target,args,newTarget);workers.add(worker);return worker;
        }});
    }
    for(const name of ['MutationObserver','ResizeObserver','IntersectionObserver','PerformanceObserver'])if(typeof window[name]==='function'){
        window[name]=new Proxy(window[name],{construct(target,args,newTarget){
            const callback=args[0],observer=Reflect.construct(target,[function(...values){if(!stopped)return callback.apply(this,values);},...args.slice(1)],newTarget);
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
        const controller=new AbortController(),signal=options?.signal||input?.signal;
        requests.add(controller);
        return native.fetch(input,{...options,signal:signal?AbortSignal.any([signal,controller.signal]):controller.signal}).then(
            response=>{
                if(!response.body)requests.delete(controller);
                for(const name of ['arrayBuffer','blob','bytes','formData','json','text'])if(typeof response[name]==='function'){
                    const read=response[name].bind(response);
                    response[name]=(...args)=>read(...args).finally(()=>requests.delete(controller));
                }
                return response;
            },error=>{requests.delete(controller);throw error;}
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
        for(const controller of requests)controller.abort();requests.clear();
        for(const id of timers.keys())native.clearTimeout(id);timers.clear();
        for(const id of frames)native.cancelRaf(id);frames.clear();
        for(const id of idleJobs)native.cancelIdle(id);idleJobs.clear();
        for(const observer of observers)observer.disconnect();observers.clear();
        for(const worker of workers){worker.onmessage=null;worker.onerror=null;worker.terminate?.();worker.port?.close();}workers.clear();
        for(const entry of [...listeners]){native.remove.call(entry.target,entry.type,entry.wrapped,entry.capture);forget(entry);}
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
        try{if(window.parent!==window&&window.parent.ADKFullscreenHost?.contains(window)&&window.parent.ADKFullscreenHost.fullscreenExitBridge)host=window.parent;}catch{}
        if(host){
            if(fullscreenExitRequest)return fullscreenExitRequest;
            const requestId='exit-'+Date.now()+'-'+(++fullscreenExitSequence);
            const request=new Promise((resolve,reject)=>{
                let timeout;
                const cleanup=()=>{window.removeEventListener('message',receive);window.clearTimeout(timeout);};
                const receive=event=>{
                    if(event.source!==host||event.origin!==location.origin||event.data?.type!=='adk-fullscreen-exit-result'||event.data.requestId!==requestId)return;
                    cleanup();
                    if(event.data.ok)resolve(true);else reject(new Error(event.data.message||'전체화면을 종료하지 못했습니다.'));
                };
                window.addEventListener('message',receive);
                timeout=window.setTimeout(()=>{cleanup();reject(new DOMException('전체화면 종료 요청에 응답이 없습니다.','TimeoutError'));},3000);
                try{host.postMessage({type:'adk-fullscreen-exit-request',requestId},location.origin);}catch(error){cleanup();reject(error);}
            });
            fullscreenExitRequest=request;
            try{return await request;}finally{if(fullscreenExitRequest===request)fullscreenExitRequest=null;}
        }
        const owner=fullscreenDocument();
        if(!owner.fullscreenElement&&!owner.webkitFullscreenElement)return true;
        const exit=owner.exitFullscreen||owner.webkitExitFullscreen;if(!exit)return false;
        await exit.call(owner);return true;
    }
    function hostUpdate(url){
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
    window.ADKRuntime=Object.freeze({shutdown,hostUpdate,fullscreenDocument,exitFullscreen,windowedHandoff,get stopped(){return stopped;},get activity(){return {timers:timers.size,frames:frames.size,idle:idleJobs.size,listeners:listeners.size,workers:workers.size,observers:observers.size,requests:requests.size};}});
})();
