const source='https://www.safetydata.go.kr/V2/api/DSSP-IF-00247';
const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'Content-Type','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
const reply=(data,status=200)=>Response.json(data,{status,headers});
const cache=new Map();

export function inRegion(region){
    return String(region||'').split(/[,;|·\n]/).some(part=>/^(?:전국(?:\s*(?:전역|전체|일원))?|(?:대구광역시|대구)(?:\s*(?:전역|전체|일원))?|(?:대구광역시\s*|대구\s*)?수성구(?:\s.*)?)$/.test(part.trim()));
}

export async function collect(key,now,request=fetch){
    const yesterday=new Date(now+9*3600000-86400000).toISOString().slice(0,10).replaceAll('-','');
    const rows=[],signal=AbortSignal.timeout?.(12000);
    let received=0;
    for(let page=1;page<=10;page++){
        const query=new URLSearchParams({serviceKey:key,returnType:'json',pageNo:String(page),numOfRows:'1000',crtDt:yesterday});
        const response=await request(source+'?'+query,{signal,redirect:'manual',headers:{Accept:'application/json'}});
        if(!response.ok)throw Error('http-'+response.status);
        const {header,body,totalCount,pageNo}=await response.json().catch(()=>{throw Error('format');});
        if(String(header?.resultCode)!=='00')throw Error('provider');
        const total=Number(totalCount);
        if(totalCount==null||!Number.isSafeInteger(total)||total<0||Number(pageNo)!==page||(!Array.isArray(body)&&!(total===0&&body==null)))throw Error('invalid');
        for(const row of body||[]){
            if(!row?.CRT_DT||!row.RCPTN_RGN_NM||!row.MSG_CN)throw Error('invalid');
            if(inRegion(row.RCPTN_RGN_NM))rows.push(row);
        }
        received+=body?.length||0;
        if(received>=total)return {source:'행정안전부 긴급재난문자',checkedAt:now,rows};
        if(!body?.length)break;
    }
    throw Error('incomplete');
}

export default {
    async fetch(request,env){
        const path=new URL(request.url).pathname;
        if(path==='/'&&request.method==='GET')return reply({service:'ADK Dash · 대구광역시 수성구 재난 문자',source:'https://www.safetydata.go.kr/disaster-data/view?dataSn=228'});
        if(path!=='/alerts')return reply({error:'not-found'},404);
        if(request.method==='OPTIONS')return new Response(null,{status:204,headers});
        if(request.method!=='POST')return reply({error:'method'},405);
        if(!/^text\/plain(?:;|$)/i.test(request.headers.get('Content-Type')||'')||Number(request.headers.get('Content-Length'))>256)return reply({error:'input'},400);
        try{
            const reader=request.body?.getReader();let key='';
            while(reader){
                const {value,done}=await reader.read();if(done)break;
                if(key.length+value.length>256){await reader.cancel();return reply({error:'input'},400);}
                key+=new TextDecoder().decode(value);
            }
            key=key||env?.DISASTER_API_KEY||'';
            if(!/^[A-Za-z0-9+/_=.-]{6,256}$/.test(key))return reply({error:'key'},400);
            const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(key)))).join('.');
            const now=Date.now(),previous=cache.get(hash);
            if(previous&&now-previous.at<60000)return reply(await previous.result);
            if(cache.size>=32)cache.delete(cache.keys().next().value);
            const result=collect(key,now);
            cache.set(hash,{at:now,result});
            try{return reply(await result);}catch(error){cache.delete(hash);throw error;}
        }catch(error){return reply({error:/^(provider|invalid|incomplete|format|http-\d+)$/.test(error.message)?error.message:'upstream-'+error.name},502);}
    }
};
