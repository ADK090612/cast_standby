'use strict';
const directory = new URL('./', self.registration.scope).pathname;
const CACHE_NAME = 'adk-standby-offline-v2:' + directory;
const OLD_CACHE = 'adk-standby-offline-v1:' + directory;
const STATUS_URL = new URL('./__adk_offline_status__', self.registration.scope).href;
const pinnedClients=new Map();
async function pinnedCache(event){
    let url=new URL(event.request.url);
    if(event.request.mode!=='navigate'&&event.clientId){
        if(pinnedClients.has(event.clientId))return pinnedClients.get(event.clientId);
        const client=await self.clients.get(event.clientId);if(client)url=new URL(client.url);
    }
    const name=url.searchParams.get('adk_cache');
    if(!name||!name.startsWith(CACHE_NAME+':'))return null;
    if(event.resultingClientId)pinnedClients.set(event.resultingClientId,name);
    return name;
}
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', event => {
    const request=event.request,url=new URL(request.url);
    if(request.method!=='GET'||!/^https?:$/.test(url.protocol))return;
    if(request.mode!=='navigate'&&!['style','script','font','image','manifest'].includes(request.destination))return;
    // Cross-origin YouTube API scripts have opaque responses. They are not part of the offline package.
    if(request.destination==='script'&&url.origin==='https://www.youtube.com')return;
    event.respondWith((async()=>{
        // Explicit refreshes from the cache manager must reach the server.
        if(request.cache==='reload'||request.cache==='no-store')return fetch(request);
        const pinned=await pinnedCache(event);
        if(pinned){
            const exists=(await caches.keys()).includes(pinned);
            if(exists){
                const clean=new URL(request.url);clean.search='';clean.hash='';
                const response=await caches.match(clean.href,{cacheName:pinned});
                if(response)return response;
                if(url.origin===self.location.origin)throw new Error('Prepared package resource missing: '+clean.pathname);
            }
        }
        // Reading an uninstalled package must not recreate caches after a reset.
        const names=await caches.keys();
        if(!names.includes(CACHE_NAME)&&!names.includes(OLD_CACHE))return fetch(request);
        const controlName=names.includes(CACHE_NAME)?CACHE_NAME:OLD_CACHE;
        const current=await caches.match(STATUS_URL,{cacheName:controlName});
        const active=current?await current.json():null;
        const activeName=active?.cacheName&&names.includes(active.cacheName)?active.cacheName:controlName;
        if(request.mode==='navigate'){
            const installer=new URL('adk-update.html',self.registration.scope);
            if(url.origin===installer.origin&&url.pathname===installer.pathname)return networkOrCache(request,()=>caches.match(installer.href,{cacheName:activeName}));
            let sourceName=activeName,saved=active;
            if(!saved&&names.includes(OLD_CACHE)){sourceName=OLD_CACHE;const metadata=await caches.match(STATUS_URL,{cacheName:sourceName});saved=metadata?await metadata.json():null}
            if(!saved||!(saved.pageURLs||[saved.pageURL]).includes(url.origin+url.pathname))return fetch(request);
            return networkOrCache(request,()=>caches.match(saved.pageURL,{cacheName:sourceName}));
        }
        if(['script','style','manifest'].includes(request.destination))return networkOrCache(request,()=>caches.match(request,{cacheName:activeName}));
        return(await caches.match(request,{cacheName:activeName}))||fetch(request);
    })());
});
self.addEventListener('message',event=>{
    if(event.data?.type!=='adk-prune-caches'||!event.source)return;
    event.waitUntil((async()=>{
        const current=await caches.match(STATUS_URL,{cacheName:CACHE_NAME}),active=current?await current.json():null;
        const keep=new Set(active?.cacheName?[active.cacheName]:[]);
        const clients=await self.clients.matchAll({type:'window',includeUncontrolled:true}),live=new Set(clients.map(client=>client.id));
        for(const id of pinnedClients.keys())if(!live.has(id))pinnedClients.delete(id);
        for(const client of clients){
            const url=new URL(client.url);
            for(const key of ['adk_cache','adk_cache_pending','adk_updater_cache']){const pinned=url.searchParams.get(key);if(pinned)keep.add(pinned);}
        }
        for(const name of await caches.keys())if((name.startsWith(CACHE_NAME+':')&&!keep.has(name))||name===OLD_CACHE)await caches.delete(name);
        event.ports[0]?.postMessage({ok:true});
    })());
});
async function networkOrCache(request,cached){
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),3500);
    try{const response=await fetch(request,{signal:controller.signal});if(!response.ok)throw new Error('HTTP '+response.status);return response}
    catch(error){const response=await cached();if(response)return response;throw error}
    finally{clearTimeout(timer)}
}
