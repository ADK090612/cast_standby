(() => {
    'use strict';
    const storageName='adkLocalServiceKeysV1';
    const publicGuide='공공데이터포털에서 활용신청 후 마이페이지의 일반 인증키를 붙여 넣으세요.';
    const providers=[
        ['neis','나이스','학교 검색 · 급식 · 학사 일정','https://open.neis.go.kr/portal/guide/actKeyPage.do','로그인 후 활용가이드에서 인증키를 신청하고 마이페이지에서 복사하세요.'],
        ['weather','OpenWeather','현재 기온 · 날씨 카드','https://home.openweathermap.org/api_keys','가입 후 이메일을 인증하고 API keys에서 키를 복사하세요. 활성화까지 시간이 걸릴 수 있습니다.'],
        ['radar','기상청','레이더 강수량','https://www.data.go.kr/data/15057166/openapi.do',publicGuide],
        ['bus','대구광역시','버스 도착 정보','https://www.data.go.kr/data/15139134/openapi.do',publicGuide],
        ['air','에어코리아','미세먼지 · 초미세먼지','https://www.data.go.kr/data/15073861/openapi.do',publicGuide],
        ['disaster','행정안전부','긴급 재난 문자','https://www.safetydata.go.kr/disaster-data/view?dataSn=228','로그인 후 긴급재난문자 이용을 신청하세요. 이 키는 조회 시 ADK 중계 서버(adk-dash-safety.giftedwolf16.chatgpt.site)를 통해 행정안전부로 전송됩니다.']
    ];
    function normalize(value){
        if(typeof value!=='string')return '';
        try{
            const raw=decodeURIComponent(value.trim());
            return /^[A-Za-z0-9+/_=.-]{6,256}$/.test(raw)?raw:'';
        }catch{return '';}
    }
    function read(){
        const result={};
        try{
            const saved=JSON.parse(localStorage.getItem(storageName)||'{}');
            for(const [id] of providers){const value=normalize(saved?.[id]);if(value)result[id]=value;}
        }catch{}
        return result;
    }
    let overrides=read();
    function redact(value){
        let text=String(value);
        for(const secret of Object.values(overrides))for(const token of [secret,encodeURIComponent(secret)])text=text.replaceAll(token,'[숨김]');
        return text.replace(/([?&](?:key|appid|serviceKey|authKey)=)[^&\s"']+/gi,'$1[숨김]');
    }
    window.ADKApiKeys=Object.freeze({get:(id,fallback)=>overrides[id]||fallback,redact});
    function init(){
        const panel=document.getElementById('api-key-settings');
        if(!panel)return;
        const list=document.getElementById('api-key-list'),status=document.getElementById('api-save-status');
        function sync(clearDrafts=true){
            for(const [id] of providers){
                const field=document.getElementById('api-key-'+id);
                if(!field)continue;
                if(clearDrafts)field.value='';
                field.placeholder=overrides[id]?'개인 키 사용 중':'기본 키 사용 중';
                document.getElementById('api-default-'+id).disabled=!overrides[id];
            }
        }
        function commit(changes){
            const saved=read(),changed=[];
            for(const [id,value] of changes){
                if((saved[id]||'')===value)continue;
                if(value)saved[id]=value;else delete saved[id];
                changed.push(id);
            }
            if(!changed.length){sync();status.textContent='변경된 키가 없습니다.';return;}
            try{
                if(Object.keys(saved).length)localStorage.setItem(storageName,JSON.stringify(saved));
                else localStorage.removeItem(storageName);
            }catch{status.textContent='저장하지 못했습니다. 브라우저의 저장 공간과 권한을 확인하세요.';return;}
            overrides=saved;sync();
            status.textContent='저장했습니다. 각 서비스의 다음 조회부터 적용됩니다.';
            window.dispatchEvent(new CustomEvent('adk-api-keys-changed',{detail:changed}));
        }
        panel.addEventListener('toggle',()=>{
            if(!panel.open){sync();return;}
            if(!list.childElementCount){
                for(const [id,name,usage,url,guide] of providers){
                    const row=document.createElement('div');row.className='api-key-row';
                    row.innerHTML='<div class="api-key-title"><label for="api-key-'+id+'">'+name+' <small>'+usage+'</small></label><a target="_blank" rel="noopener noreferrer" href="'+url+'">키 발급 ↗</a></div>'+
                        '<div class="api-key-field"><input id="api-key-'+id+'" type="password" autocomplete="new-password" spellcheck="false" autocapitalize="off" class="glass-input" maxlength="768">'+
                        '<button type="button" id="api-default-'+id+'" class="glass-button">기본값 복원</button></div><p>'+guide+'</p>';
                    list.append(row);
                }
                sync();
            }
        });
        function save(){
            const pending=[];
            for(const [id,name] of providers){
                const field=document.getElementById('api-key-'+id);
                if(!field?.value.trim())continue;
                const value=normalize(field.value);
                if(!value){status.textContent=name+' 인증키만 입력하세요. 주소와 공백은 제외하세요.';field.focus();return;}
                pending.push([id,value]);
            }
            commit(pending);
        }
        list.addEventListener('click',event=>{
            const id=event.target.id?.replace(/^api-default-/,'');
            if(!providers.some(([key])=>id===key))return;
            const drafts=[...list.querySelectorAll('input')].filter(input=>input.id!=='api-key-'+id).map(input=>[input,input.value]);
            commit([[id,'']]);for(const [input,value]of drafts)input.value=value;
        });
        document.getElementById('api-keys-save').addEventListener('click',()=>save());
        window.addEventListener('standby-settings-visibility-change',e=>{if(!e.detail?.open){panel.open=false;sync();}});
        window.addEventListener('storage',event=>{
            if(event.key!==storageName&&event.key!==null)return;
            const previous=overrides;overrides=read();
            const changed=providers.map(([id])=>id).filter(id=>previous[id]!==overrides[id]);
            if(changed.length){sync(false);window.dispatchEvent(new CustomEvent('adk-api-keys-changed',{detail:changed}));}
        });
    }
    document.addEventListener('DOMContentLoaded',init,{once:true});
})();
