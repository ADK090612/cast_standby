import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';

const html=await readFile(new URL('../adk-app.html',import.meta.url),'utf8');
function section(from,to){
    const start=html.indexOf(from),end=html.indexOf(to,start);
    assert.ok(start>=0&&end>start,from);
    return html.slice(start,end);
}
const code=section('        let ytMusicPlaylist=', '        async function fetchYoutubeInfoAndAdd(')+
    section('        function activePipScreens()', '        function loadPipSettings()')+
    section('        function applyPipAspectRatio()', '        // PiP 설정창 내 상호작용');

function dashboard(){
    const elements=new Map(),session=new Map(),players=[],scripts=[];
    function node(){
        const classes=new Set();
        return {style:{},classList:{add:name=>classes.add(name),remove:name=>classes.delete(name),
            contains:name=>classes.has(name),toggle(name,on){if(on)classes.add(name);else classes.delete(name);}},
            append(child){this.child=child;},replaceChildren(child){this.child=child;},setAttribute(){},removeAttribute(){}};
    }
    const document={hidden:false,body:node(),createElement:node,head:{append:script=>scripts.push(script)},
        documentElement:{dataset:{theme:'weather'}},
        getElementById(id){if(!elements.has(id))elements.set(id,node());return elements.get(id);}};
    const pipScreenCbs=['all','0','1','2','3'].map(value=>{
        const label={lastElementChild:{}};
        return {value,label,closest:()=>label};
    });
    const c={document,pipScreenCbs,pipShowAllCb:pipScreenCbs[0],screenDurations:[8000,8000,6000,0],isSchedulePillsEnabled:()=>false,
        developerOptionsEnabled:false,settingsModal:node(),currentSettingsView:'main-menu',currentScreenIndex:0,
        broadcastActiveMessage:null,broadcastMenuOpen:false,innerWidth:1280,innerHeight:720,URL,
        pipContainer:node(),pipImgDisplay:node(),pipImgPreview:node(),pipImgUpload:node(),pipYtDisplay:node(),playlistContainer:node(),
        sessionStorage:{setItem:(key,value)=>session.set(key,value),removeItem:key=>session.delete(key)},
        localStorage:{getItem:()=>JSON.stringify([{id:'01234567890'},{id:'ABCDEFGHIJK'}])},
        location:{protocol:'https:',origin:'https://example.test'},loadPipSettings(){},updateMusicBarUI(){},updateMusicBarVisibility(){},isSimpleDesignMode:()=>true};
    c.window=c;c.settingsModal.classList.add('hidden');c.pipContainer.classList.add('hidden');
    vm.createContext(c);vm.runInContext(code,c);
    function ready(){
        c.YT={PlayerState:{PLAYING:1,PAUSED:2,BUFFERING:3,ENDED:0},Player:class{
            constructor(mount,options){players.push(this);this.events=options.events;this.id=options.videoId;this.state=-1;this.plays=0;}
            emit(data){this.state=data;this.events.onStateChange({target:this,data});}
            playVideo(){this.plays++;this.emit(1);}
            pauseVideo(){this.emit(2);}
            getPlayerState(){return this.state;}
            loadVideoById(id){this.id=id;this.playVideo();}
            destroy(){this.destroyed=true;}
        }};
        c.onYouTubeIframeAPIReady();
    }
    return {c,ready,session,players,scripts};
}

test('개발자 옵션과 재생 스위치를 모두 켜고 재생을 요청해야 외부 플레이어를 불러온다',()=>{
    const {c,session,scripts,players,ready}=dashboard();
    c.setMediaEnabled(true);c.loadAndPlayCurrentMusic();
    assert.equal(session.size,0);assert.equal(scripts.length,0);
    c.developerOptionsEnabled=true;c.setMediaEnabled(true);
    assert.equal(session.size,1);assert.equal(scripts.length,0);
    c.loadAndPlayCurrentMusic();c.loadAndPlayCurrentMusic();assert.equal(scripts.length,1);
    c.setMediaEnabled(false);ready();assert.equal(players.length,0);assert.equal(session.size,0);
});

test('하단 방송과 설정 화면이 미디어를 가릴 때 재생을 멈추고 사용자가 멈춘 곡은 재개하지 않는다',()=>{
    const {c,players,ready}=dashboard();
    c.developerOptionsEnabled=true;c.setMediaEnabled(true);c.loadAndPlayCurrentMusic();ready();
    const player=players[0];player.events.onReady({target:player});
    assert.equal(player.state,1);assert.ok(!c.pipContainer.classList.contains('hidden'));
    c.broadcastActiveMessage={text:'재난 문자'};c.updatePipVisibility(0);
    assert.equal(player.state,2);assert.ok(c.pipContainer.classList.contains('hidden'));
    c.broadcastActiveMessage={text:'교시'};c.updatePipVisibility(0);
    c.broadcastActiveMessage=null;c.updatePipVisibility(0);assert.equal(player.state,1);assert.equal(player.plays,2);
    player.emit(0);assert.equal(player.id,'ABCDEFGHIJK');assert.equal(players.length,1);
    player.pauseVideo();c.settingsModal.classList.remove('hidden');c.updatePipVisibility(0);
    c.settingsModal.classList.add('hidden');c.updatePipVisibility(0);assert.equal(player.state,2);
    c.setMediaEnabled(false);assert.equal(player.destroyed,true);
    player.events.onReady({target:player});assert.equal(player.state,2);
});

test('목록과 PiP는 허용된 YouTube 주소에서만 올바른 영상 ID를 읽는다',()=>{
    const {c}=dashboard();
    for(const url of ['youtu.be/01234567890?t=2','https://www.youtube.com/watch?list=a&v=01234567890',
        'https://music.youtube.com/watch?v=01234567890','https://youtube.com/shorts/01234567890',
        'https://youtube.com/live/01234567890'])assert.equal(c.youtubeVideoId(url),'01234567890');
    for(const url of ['https://example.test/youtu.be/01234567890','https://youtu.be/too-short','https://youtube.com/watch?v=0123456789%22'])assert.equal(c.youtubeVideoId(url),'');
});

test('심플에서는 한 화면에 표시하고 기본·모던에서는 사용 중인 화면과 기존 선택을 복원한다',()=>{
    const {c}=dashboard();
    vm.runInContext("pipState.screens=['1'];pipState.enabled=true;pipState.src='data:image/png;base64,AAA';mediaEnabled=true",c);
    const labels=()=>c.pipScreenCbs.filter(cb=>!cb.label.hidden).map(cb=>cb.label.lastElementChild.textContent);
    c.syncPipScreens();
    assert.deepEqual(labels(),['심플 대기 화면 (항상 표시)']);
    assert.equal(c.pipShowAllCb.disabled,true);
    assert.deepEqual([...c.readPipScreens()],['1']);
    c.updatePipVisibility(0);assert.equal(c.pipContainer.classList.contains('hidden'),false);
    c.isSimpleDesignMode=()=>false;
    c.syncPipScreens();
    assert.deepEqual(labels(),['모든 활성 화면','날씨 및 시계','오늘의 급식','학사 일정']);
    assert.deepEqual([...c.readPipScreens()],['1']);
    c.updatePipVisibility(0);assert.ok(c.pipContainer.classList.contains('hidden'));
    c.updatePipVisibility(1);assert.ok(!c.pipContainer.classList.contains('hidden'));
    c.document.documentElement.dataset.transitLayout='replace';c.isSchedulePillsEnabled=()=>true;
    c.syncPipScreens();assert.deepEqual(labels(),['모든 활성 화면','날씨 및 시계','대중교통']);
    c.document.documentElement.dataset.theme='dark';c.screenDurations=[8000,0,0,3000];
    c.syncPipScreens();assert.deepEqual(labels(),['모든 활성 화면','날씨 및 시계','커스텀 메시지']);
    assert.deepEqual([...c.readPipScreens()],['all']);
    c.screenDurations=[0,0,0,0];c.syncPipScreens();assert.deepEqual(labels(),['날씨 및 시계 (항상 표시)']);
});

test('재생 정책으로 자동 재생이 차단되면 영상에서 직접 재생하도록 안내한다',()=>{
    const {c,ready,players}=dashboard();
    c.developerOptionsEnabled=true;c.setMediaEnabled(true);c.loadAndPlayCurrentMusic();ready();
    const target=players[0],hint=c.document.getElementById('pip-play-hint');
    target.events.onAutoplayBlocked({target});assert.equal(hint.hidden,false);
    target.emit(1);assert.equal(hint.hidden,true);
    c.setMediaEnabled(false);target.events.onAutoplayBlocked({target});assert.equal(hint.hidden,true);
});

test('오프라인 서비스 워커는 YouTube 로더와 플레이어 스크립트를 브라우저에 맡긴다',async()=>{
    const scope='https://example.test/standby/',listeners={};
    const self={registration:{scope},location:new URL(scope),addEventListener(name,fn){listeners[name]=fn;}};
    const result={ok:true};
    vm.runInNewContext(await readFile(new URL('../sw.js',import.meta.url),'utf8'),{self,URL,caches:{keys:async()=>[]},fetch:async()=>result});
    function request(url){
        let response;
        listeners.fetch({request:{destination:'script',mode:'no-cors',method:'GET',url},respondWith(p){response=p;}});
        return response;
    }
    assert.equal(request('https://www.youtube.com/iframe_api'),undefined);
    assert.equal(request('https://www.youtube.com/s/player/id/www-widgetapi.vflset/www-widgetapi.js'),undefined);
    assert.equal(await request(scope+'adk-shell.js'),result);
});

test('외부 재생 제한은 현재 곡의 원본 링크를 안내하고 화면 전환으로 다시 요청하지 않는다',()=>{
    for(const data of [101,150]){
        const {c,ready,players}=dashboard();
        c.developerOptionsEnabled=true;c.setMediaEnabled(true);c.loadAndPlayCurrentMusic();ready();
        const target=players[0];target.events.onReady({target});c.playNextMusic();
        target.events.onError({target,data});
        assert.ok(target.destroyed);
        const message=c.pipYtDisplay.child;
        assert.match(message.textContent,/외부 재생/);
        assert.equal(message.child.href,'https://www.youtube.com/watch?v=ABCDEFGHIJK');
        c.updatePipVisibility(1);c.updatePipVisibility(0);assert.equal(players.length,1);
        c.playPrevMusic();assert.equal(players[1].id,'01234567890');
    }
});

test('로컬 파일의 HTTPS 플레이어는 부모가 연 전용 채널에서만 재생 명령을 받는다',async()=>{
    const page=await readFile(new URL('../adk-media.html',import.meta.url),'utf8');
    const calls=[],sent=[],parent={},port={postMessage:data=>sent.push(data.type)};
    const win={addEventListener:(type,fn)=>win[type]=fn,removeEventListener(){}};
    const document={createElement:()=>({}),head:{append:s=>calls.push(s.src)}};
    const YT={Player:class{
        constructor(_,options){calls.push(options.videoId);options.events.onReady();}
        playVideo(){calls.push('play');}
        loadVideoById(id){calls.push(id);}
    }};
    vm.runInNewContext(page.match(/<script>([\s\S]*?)<\/script>/)[1],{window:win,parent,document,YT,location:{origin:'https://example.test'}});
    const start={source:parent,origin:'null',ports:[port],data:{type:'adk-media',id:'01234567890'}};
    win.message({...start,origin:'https://other.test'});win.message({...start,source:{}});win.message({...start,ports:[]});
    win.message({...start,data:{type:'adk-media',id:'invalid'}});assert.deepEqual(calls,[]);
    win.message(start);win.onYouTubeIframeAPIReady();assert.deepEqual(sent,['ready']);
    port.onmessage({data:{command:'play'}});port.onmessage({data:{command:'load',id:'invalid'}});
    port.onmessage({data:{command:'load',id:'abcdefghijk'}});
    assert.deepEqual(calls,['https://www.youtube.com/iframe_api','01234567890','play','abcdefghijk']);
});
