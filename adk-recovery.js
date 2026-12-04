(() => {
    'use strict';
    // Loaded only after the application has stopped. No background timers or polling.
    window.ADKRecoveryFactory = host => {
        const root=document.getElementById('adk-recovery'),menu=document.getElementById('recovery-menu'),page=document.getElementById('recovery-page'),status=document.getElementById('recovery-status');
        const base=host.base,prefix='adk-standby-offline-v2:'+base.pathname,legacy='adk-standby-offline-v1:'+base.pathname,statusURL=new URL('__adk_offline_status__',base).href,canCache=/^https?:$/.test(base.protocol)&&'caches' in window;
        let busy=false,mounted=false;
        const owned=name=>name===prefix||name.startsWith(prefix+':')||name===legacy||name.startsWith(legacy+':');
        const note=text=>{status.textContent=text;};
        const control=async()=>{try{return await(await caches.match(statusURL,{cacheName:prefix})).json();}catch{return null;}};
        async function mutate(action){
            localStorage.setItem('dashboardOfflineReset:'+base.pathname,crypto.randomUUID());
            return navigator.locks?.request?navigator.locks.request('adk-offline:'+base.pathname,action):action();
        }
        async function packages(){
            if(!canCache)return [];
            const active=await control(),result=[];
            for(const name of await caches.keys()){
                if(!owned(name)||name===prefix||name===legacy)continue;
                const cache=await caches.open(name);let metadata;
                try{const response=await cache.match(new URL('adk-assets/resource-list.js',base));metadata=JSON.parse((await response.text()).replace(/^\s*window\.ADKOfflineResources\s*=\s*/,'').replace(/;\s*$/,''));}catch{}
                result.push({name,label:metadata?.appBuild||('ADK 오프라인 패키지 · '+name.slice(name.lastIndexOf(':')+1)),version:metadata?.appVersion||'',active:active?.cacheName===name});
            }
            return result;
        }
        async function deletePackage(name){
            if(!owned(name)||name===prefix||name===legacy)throw Error('앱 패키지 경로가 올바르지 않습니다.');
            await mutate(async()=>{
                const active=await control();
                if(active?.cacheName===name){localStorage.setItem('dashboardOfflineCacheDeleted:'+base.pathname,'true');const cache=await caches.open(prefix);await cache.delete(statusURL);}
                await caches.delete(name);
            });
        }
        async function clearCaches(){
            await mutate(async()=>{
                localStorage.setItem('dashboardOfflineCacheDeleted:'+base.pathname,'true');
                if(canCache)for(const name of await caches.keys())if(owned(name))await caches.delete(name);
            });
        }
        function focusFirst(){available()[0]?.focus();}
        function home(){page.replaceChildren();page.hidden=true;menu.hidden=false;note('');focusFirst();}
        function button(text,action){const element=document.createElement('button');element.type='button';element.className='recovery-text';element.textContent=text;element.dataset.action=action;return element;}
        async function showPackages(){
            menu.hidden=true;page.hidden=false;page.replaceChildren();
            const heading=document.createElement('h2');heading.textContent='오프라인 패키지 목록';page.append(heading);
            const caption=document.createElement('p');caption.textContent='브라우저에 저장된 패키지';page.append(caption);
            const items=await packages();
            if(!items.length){const empty=document.createElement('p');empty.textContent='저장된 패키지가 없습니다.';page.append(empty);}
            for(const item of items){
                const row=document.createElement('div');row.className='recovery-package';
                const name=document.createElement('span');name.textContent=item.label+(item.active?' · 현재 사용 중':'');
                const remove=button('삭제','delete-package');remove.dataset.cache=item.name;remove.setAttribute('aria-label',item.label+' 삭제');row.append(name,remove);page.append(row);
            }
            page.append(button('뒤로','back'));
            focusFirst();
        }
        function report(){
            menu.hidden=true;page.hidden=false;page.replaceChildren();
            const heading=document.createElement('h2');heading.textContent='문제 보고하기';
            const help=document.createElement('p');help.textContent='이메일 주소를 누르면 클립보드에 복사됩니다.';
            page.append(heading,help,button('andogyeong090612@gmail.com','copy-email'),button('뒤로','back'));
            focusFirst();
        }
        async function copyEmail(){
            const text='andogyeong090612@gmail.com';
            try{await navigator.clipboard.writeText(text);}catch{
                const field=document.createElement('textarea');field.value=text;field.style.cssText='position:fixed;opacity:0';root.append(field);field.select();const copied=document.execCommand('copy');field.remove();if(!copied)throw Error('클립보드에 접근할 수 없습니다. 표시된 이메일 주소를 복사해 주세요.');
            }
            note('이메일 주소를 복사했습니다.');
        }
        async function run(action,name){
            if(busy)return;busy=true;root.setAttribute('aria-busy','true');
            try{
                if(action==='back')home();
                else if(action==='packages')await showPackages();
                else if(action==='delete-package'){await deletePackage(name);await showPackages();note('패키지를 삭제했습니다.');}
                else if(action==='cache'){note('캐시 삭제 중...');await clearCaches();note('캐시를 삭제했습니다. 설정은 보존되었습니다.');}
                else if(action==='report')report();
                else if(action==='copy-email')await copyEmail();
                else if(action==='continue'){close();await host.normal();}
                else if(action==='redownload'){
                    note('기존 패키지 삭제 중...');await clearCaches();localStorage.removeItem('dashboardOfflineCacheDeleted:'+base.pathname);
                    close();await host.redownload();
                }
                else if(action==='reset'){close();await host.reset();}
            }catch(error){mount();note(error.message||'복구 작업을 완료하지 못했습니다. 다시 시도해 주세요.');}
            finally{busy=false;root.removeAttribute('aria-busy');}
        }
        function clicked(event){const target=event.target.closest('button[data-action]');if(target&&root.contains(target))run(target.dataset.action,target.dataset.cache);}
        function available(){return [...root.querySelectorAll('button[data-action]')].filter(item=>!item.disabled&&!item.closest('[hidden]'));}
        function keyed(event){
            if(event.isComposing||event.altKey||event.ctrlKey||event.metaKey)return;
            if(event.key==='Enter'){const item=document.activeElement;if(available().includes(item)){event.preventDefault();if(!busy)item.click();}return;}
            if(event.key==='Backspace'){event.preventDefault();if(!busy&&!page.hidden)home();return;}
            if(!['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
            event.preventDefault();if(busy)return;
            const items=available();if(!items.length)return;const index=items.indexOf(document.activeElement);
            if(index<0||event.key==='Home'){items[0].focus();return;}
            if(event.key==='End'){items.at(-1).focus();return;}
            const center=item=>{const rect=item.getBoundingClientRect();return {x:rect.left+rect.width/2,y:rect.top+rect.height/2};},origin=center(items[index]),horizontal=['ArrowLeft','ArrowRight'].includes(event.key),sign=['ArrowUp','ArrowLeft'].includes(event.key)?-1:1;
            const candidates=items.filter(item=>item!==items[index]).map(item=>{const point=center(item),primary=(horizontal?point.x-origin.x:point.y-origin.y)*sign,cross=Math.abs(horizontal?point.y-origin.y:point.x-origin.x);return {item,primary,cross};}).filter(item=>item.primary>1).sort((a,b)=>(a.primary+a.cross*3)-(b.primary+b.cross*3));
            candidates[0]?.item.focus();
        }
        function mount(){if(!mounted){root.addEventListener('click',clicked);root.addEventListener('keydown',keyed);mounted=true;}root.hidden=false;home();}
        function close(){root.hidden=true;if(mounted){root.removeEventListener('click',clicked);root.removeEventListener('keydown',keyed);}mounted=false;}
        return Object.freeze({mount,close,run,packages,deletePackage,clearCaches,snapshot:()=>({mounted,busy,timers:0,listeners:mounted?2:0})});
    };
})();
