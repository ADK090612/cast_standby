/* Illustrative cloud families and ground-level atmospheric moisture.
 * References (shape/formation, not an observed cloud-genus classifier):
 * https://cloudatlas.wmo.int/en/cloud-classification-summary.html
 * https://www.noaa.gov/jetstream/clouds/ten-basic-clouds
 * https://weather.metoffice.gov.uk/learn-about/weather/types-of-weather/fog
 * https://www.weather.gov/lmk/fog_tutorial
 * https://weather.metoffice.gov.uk/guides/observations/how-we-measure-visibility
 * Rain/snow fallback coefficients below are bounded display heuristics, not a
 * local visibility forecast. A supplied API visibility already includes extinction.
 */
(() => {
    'use strict';
    const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
    const number=(v,fallback)=>typeof v==='number'&&Number.isFinite(v)?v:fallback;
    const opticalRangeConstant=-Math.log(.05),clearVisibility=30000;
    function obscuration(extinction,distance){return -Math.expm1(-Math.max(0,extinction)*Math.max(0,distance));}
    function sceneDistance(y){y=clamp(number(y,.27),0,1);return y<.42?140+4860*Math.exp(-(.42-y)/.075):8+4992*Math.exp(-(y-.42)/.065);}
    // Approximate scene distances, in metres. Sky paths shorten above a shallow
    // surface layer; ground paths converge on the horizon and shorten nearby.
    const depthStops=Object.freeze([...Array.from({length:33},(_,i)=>i/32),.42].sort((a,b)=>a-b).map(y=>{
        const distance=sceneDistance(y);
        return Object.freeze({y,distance});
    }));
    const groups={
        fairHigh:['cirrus','cirrus','cirrocumulus'],veilHigh:['cirrostratus','cirrus','cirrocumulus'],
        fairMid:['altocumulus'],layerMid:['altostratus','altocumulus','altostratus'],wetMid:['nimbostratus','altostratus'],
        fairLow:['cumulus','cumulus','stratocumulus'],brokenLow:['stratocumulus','stratocumulus','cumulus'],
        overcastLow:['stratus','stratus','stratocumulus'],fogLow:['stratus'],wetLow:['nimbostratus','nimbostratus','stratus'],
        showerLow:['congestus','congestus','cumulus'],stormLow:['cumulonimbus','cumulonimbus','congestus']
    };
    for(const values of Object.values(groups))Object.freeze(values);
    const cloudOptions={high:['cirrus','cirrocumulus','cirrostratus'],mid:['altocumulus','altostratus','nimbostratus'],low:['cumulus','congestus','stratocumulus','stratus','nimbostratus','cumulonimbus']};
    let previousKey='',previousProfile=null,renderer=null;
    function profile(input={}) {
        const data=input.data||{},kind=['rain','snow'].includes(input.kind)?input.kind:'none';
        const amount=clamp(number(input.amount,0),0,100),cloud=clamp(number(input.cloud,0),0,100),low=clamp(number(input.cloudLow,cloud),0,100),mid=clamp(number(input.cloudMid,cloud),0,100),high=clamp(number(input.cloudHigh,cloud),0,100);
        const humidity=clamp(number(data.humidity,kind!=='none'?88:70),0,100),wind=clamp(number(input.windSpeed,8),0,400),code=number(data.code,-1);
        const temperature=number(data.temperature,null),dewPoint=number(data.dewPoint,null),rawVisibility=number(data.visibility,null),visibility=rawVisibility!==null&&rawVisibility>=0&&rawVisibility<=100000?Math.max(25,rawVisibility):null;
        const rate=Math.max(0,number(data.totalRate,0)),rainRate=number(data.rainRate,null),snowRate=number(data.snowRate,null);
        const hour=number(input.timelineHour,null),windDir=number(input.windDir,240),nightTimeline=hour!==null&&(hour<9||hour>=21),night=input.night===true||nightTimeline;
        const forced={};for(const level of ['high','mid','low'])forced[level]=cloudOptions[level].includes(input.cloudTypes?.[level])?input.cloudTypes[level]:null;
        const fogMode=['off','manual'].includes(input.fogMode)?input.fogMode:'auto',fogDensity=clamp(number(input.fogDensity,.5),0,.92);
        const duration=number(input.transitionMs,0),transitionMs=duration>0?clamp(duration,1000,30000):0;
        const key=[kind,Math.round(amount),Math.round(cloud),Math.round(low),Math.round(mid),Math.round(high),humidity,wind,windDir,code,temperature,dewPoint,visibility,rate,rainRate,snowRate,night,nightTimeline,data.showersRate>0,forced.high,forced.mid,forced.low,fogMode,fogDensity,transitionMs].join(':');
        if(key===previousKey&&previousProfile)return previousProfile;
        const wet=kind!=='none'&&amount>0,fogCode=code===45||code===48,thunder=[95,96,99].includes(code),shower=[80,81,82,85,86].includes(code)||data.showersRate>0,drizzle=[51,53,55,56,57].includes(code);
        const saturation=clamp((humidity-88)/12,0,1),calm=1-clamp(wind/32,0,1);
        const dewSpread=temperature!==null&&dewPoint!==null?Math.max(0,temperature-dewPoint):null;
        const dewNear=dewSpread!==null?clamp(1-dewSpread/2.5,0,1):saturation;
        // Absolute temperature is not a fog switch. Cooling toward the dew point,
        // saturation and mixing matter; clear calm nights can also form fog.
        const overcast=clamp((Math.max(cloud,low)-68)/32,0,1);
        const moisture=Math.pow(saturation,1.4)*dewNear,fogPotential=fogCode?1:clamp(moisture*(.45+.55*calm),0,1);
        const inferredRate=Math.pow(-2.8*Math.log(1-Math.min(99,amount)/100),2);
        const rainMm=wet&&kind==='rain'?Math.max(0,rainRate??(rate||inferredRate)):0,snowMm=wet&&kind==='snow'?Math.max(0,snowRate??(rate||inferredRate)):0;
        // Only used if API visibility is missing. Snow scatters strongly per unit
        // liquid-equivalent rate; wind modulates falling/blowing snow modestly.
        const rainExtinction=.00014*Math.pow(rainMm,.7),snowExtinction=.0022*Math.pow(snowMm,.75)*(1+.6*clamp((wind-25)/45,0,1));
        const condensationExtinction=Math.pow(moisture,3)*(.004+.009*calm)*(night?1-.45*overcast:.65)+(wet&&kind==='rain'?.003*moisture*clamp(rainMm/8,0,1):0);
        const fallbackVisibility=clamp(opticalRangeConstant/(opticalRangeConstant/clearVisibility+rainExtinction+snowExtinction+condensationExtinction),50,clearVisibility);
        const visibilityMeters=visibility??Math.min(fallbackVisibility,fogCode?450:clearVisibility);
        const automaticExtinction=Math.max(0,opticalRangeConstant/visibilityMeters-opticalRangeConstant/clearVisibility);
        const automaticFog=clamp(obscuration(automaticExtinction,300)*(.2+.8*fogPotential),0,.92);
        const fog=fogMode==='off'?0:fogMode==='manual'?fogDensity:automaticFog;
        const extinction=fogMode==='off'?0:fogMode==='manual'?-Math.log(1-fogDensity)/300:automaticExtinction;
        let lowTypes=low>=82?groups.overcastLow:low>=48?groups.brokenLow:groups.fairLow;
        if(nightTimeline)lowTypes=groups.fogLow;
        if(fogCode)lowTypes=groups.fogLow;
        if(wet)lowTypes=thunder?groups.stormLow:shower?groups.showerLow:drizzle?groups.fogLow:groups.wetLow;
        previousKey=key;previousProfile=Object.freeze({fog,automaticFog,extinction,visibilityMeters,visibilitySource:visibility!==null?'api':'estimated',dewSpread,fogPotential,fogMode,transitionMs,forced:Object.freeze(forced),wet,kind,wind,flow:Math.sin((windDir+180)*Math.PI/180),humidity,code,
            high:high>=62||wet?groups.veilHigh:groups.fairHigh,
            mid:wet&&!shower?groups.wetMid:mid>=66?groups.layerMid:groups.fairMid,low:lowTypes});
        return previousProfile;
    }
    function cloudType(value,level,seed=0,ignoreOverride=false) {
        if(!ignoreOverride&&value?.forced?.[level])return value.forced[level];
        const choices=value?.[level]||groups.fairLow;
        let hash=(Number(seed)>>>0)^0x9e3779b9;hash=Math.imul(hash^(hash>>>16),0x7feb352d);hash^=hash>>>15;
        return choices[(hash>>>0)%choices.length];
    }
    function createFogRenderer(canvas) {
        const ctx=canvas.getContext('2d'),tiles=[];let density=0,extinction=0,targetExtinction=0,phase=0,drift=0,target=0,tint=null,painted=false,frames=0,builds=0,lastColor='',lastDrawAt=0,gradient=null,gradientKey='',gradientBuilds=0;
        let visibilityMeters=null,visibilitySource='estimated',dewSpread=null,fogPotential=0,paintedTint=null,paintedExtinction=0,backdropRevision=0;
        function buildTiles() {
            if(tiles.length)return;
            lastColor='';
            for(let layer=0;layer<2;layer++) {
                const mask=document.createElement('canvas'),tinted=document.createElement('canvas');mask.width=tinted.width=256;mask.height=tinted.height=96;
                const context=mask.getContext('2d'),image=context.createImageData(256,96),pixels=image.data;
                // Periodic, low-frequency noise gives long irregular wisps without
                // repeated ellipse outlines, blur filters or per-frame pixel work.
                for(let y=0;y<96;y++)for(let x=0;x<256;x++) {
                    const nx=x/256*Math.PI*2,ny=y/95;
                    const wave=.5+.18*Math.sin(nx*2+layer*2.1+ny*4)+.12*Math.sin(nx*5-layer+ny*9)+.07*Math.cos(nx*9+ny*3);
                    const edge=clamp(ny/.1,0,1),top=edge*edge*(3-2*edge),base=Math.exp(-Math.pow((ny-(layer?.21:.14))/.22,2));
                    const fade=clamp((ny-.38)/.42,0,1),near=1-fade*fade*(3-2*fade);
                    const alpha=clamp(((layer?.32:.52)+wave*.12)*base*top*near,0,1),offset=(y*256+x)*4;
                    pixels[offset]=pixels[offset+1]=pixels[offset+2]=255;pixels[offset+3]=Math.round(alpha*255);
                }
                context.putImageData(image,0,0);tiles.push({mask,tinted,ctx:tinted.getContext('2d')});builds++;
            }
        }
        function resize(width,height) {
            const w=Math.max(1,Math.min(768,Math.ceil(width*.6))),h=Math.max(1,Math.min(320,Math.ceil(height*.7*.6)));
            if(canvas.width===w&&canvas.height===h)return;
            canvas.width=w;canvas.height=h;painted=false;paintedTint=null;lastColor='';lastDrawAt=0;gradient=null;gradientKey='';backdropRevision++;
        }
        function draw(value,sky,deltaMs,now=0) {
            const dt=clamp(number(deltaMs,0),0,100);target=clamp(number(value?.fog,0),0,.92);
            targetExtinction=clamp(number(value?.extinction,-Math.log(1-target)/300),0,.12);
            const duration=number(value?.transitionMs,0),fadeMs=duration>0?clamp(duration,1000,30000):(target>density||targetExtinction>extinction)?6500:10000;
            const response=1-Math.exp(-dt/fadeMs);density+=(target-density)*response;extinction+=(targetExtinction-extinction)*response;
            visibilityMeters=value?.visibilityMeters??null;visibilitySource=value?.visibilitySource??'estimated';dewSpread=value?.dewSpread??null;fogPotential=value?.fogPotential??0;
            if(target===0&&targetExtinction===0&&density<.002&&extinction<.0000004){density=extinction=0;tint=null;if(painted){ctx.clearRect(0,0,canvas.width,canvas.height);painted=false;paintedTint=null;backdropRevision++;}return;}
            if(density<.002&&extinction<.0000004)return;
            const targetDrift=(.004+Math.min(40,number(value?.wind,8))*.0007)*number(value?.flow,1);
            drift+=(targetDrift-drift)*(1-Math.exp(-dt/1600));phase+=dt*.001*drift;
            // Fog is slow scenery. Share the weather loop and skip intervening draws.
            if(lastDrawAt&&now-lastDrawAt<100)return;const elapsed=lastDrawAt?clamp(now-lastDrawAt,0,250):dt;lastDrawAt=now;
            if(density>=.002)buildTiles();
            const source=Array.isArray(sky)&&sky.length===3&&sky.every(Number.isFinite)?sky:[145,170,192];
            const mean=(source[0]+source[1]+source[2])/3,lift=35+46*clamp((mean-35)/115,0,1);
            const targetTint=source.map(v=>clamp(v*.45+mean*.25+lift,0,252));
            const tintBlend=1-Math.exp(-elapsed/2400);
            if(!tint)tint=targetTint;else for(let i=0;i<3;i++)tint[i]+=(targetTint[i]-tint[i])*tintBlend;
            const channels=tint.map((v,i)=>paintedTint&&Math.abs(v-paintedTint[i])<.8?paintedTint[i]:Math.round(v));
            const color=channels.join(' ');
            if(color!==lastColor){for(const tile of tiles){tile.ctx.globalCompositeOperation='source-over';tile.ctx.clearRect(0,0,256,96);tile.ctx.drawImage(tile.mask,0,0);tile.ctx.globalCompositeOperation='source-in';tile.ctx.fillStyle='rgb('+color+')';tile.ctx.fillRect(0,0,256,96);tile.ctx.globalCompositeOperation='source-over';}lastColor=color;}
            // One cached vertical optical-depth gradient replaces screen-wide blur
            // or pixel passes. Quantize by relative optical depth, not fixed alpha.
            const opticalStep=Math.round(Math.log1p(extinction*5000)*180)/180,drawExtinction=Math.expm1(opticalStep)/5000,key=color+':'+opticalStep;
            if(gradient&&key===gradientKey&&painted&&density<.002)return;
            ctx.clearRect(0,0,canvas.width,canvas.height);
            if(!gradient||key!==gradientKey){
                gradient=ctx.createLinearGradient(0,0,0,canvas.height);
                for(const stop of depthStops)gradient.addColorStop(stop.y,'rgb('+color+' / '+Math.min(.985,obscuration(drawExtinction,stop.distance)).toFixed(4)+')');
                gradientKey=key;gradientBuilds++;
                paintedTint=channels;paintedExtinction=drawExtinction;backdropRevision++;
            }
            ctx.fillStyle=gradient;ctx.fillRect(0,0,canvas.width,canvas.height);
            for(let i=0;i<tiles.length;i++) {
                const width=canvas.width*(i?1.22:1.65),offset=((phase*(i?-.7:1))%1+1)%1*width;
                ctx.globalAlpha=density*(i?.08:.13);
                for(let x=-width+offset;x<canvas.width;x+=width)ctx.drawImage(tiles[i].tinted,x,canvas.height*(i?.328:.3),width,canvas.height*.7);
            }
            ctx.globalAlpha=1;painted=true;frames++;
        }
        function sampleBackground(base,y){
            if(!painted||!paintedTint||!Array.isArray(base)||base.length!==3||!base.every(Number.isFinite))return base;
            const alpha=Math.min(.985,obscuration(paintedExtinction,sceneDistance(y)));
            return base.map((v,i)=>v+(paintedTint[i]-v)*alpha);
        }
        function release(){canvas.width=canvas.height=0;for(const tile of tiles){tile.mask.width=tile.mask.height=tile.tinted.width=tile.tinted.height=0;}tiles.length=0;density=extinction=targetExtinction=phase=drift=target=0;tint=gradient=paintedTint=null;painted=false;lastColor=gradientKey='';lastDrawAt=0;backdropRevision++;}
        return {resize,draw,release,sampleBackground,backdropRevision:()=>backdropRevision,snapshot:()=>({density,target,extinction,targetExtinction,visibilityMeters,visibilitySource,dewSpread,fogPotential,frames,tiles:tiles.length,tileBuilds:builds,gradientBuilds,canvasPixels:canvas.width*canvas.height,textureBytes:tiles.length*256*96*4*2,active:painted})};
    }
    function render(canvas,value,sky,deltaMs,now,width,height) {
        if(!canvas)return;
        if(!renderer&&number(value?.fog,0)<.002&&number(value?.extinction,0)<.0000004)return;
        if(!renderer||renderer.canvas!==canvas){renderer?.engine.release();renderer={canvas,engine:createFogRenderer(canvas)};}
        renderer.engine.resize(width,height);renderer.engine.draw(value,sky,deltaMs,now);
    }
    function release(){renderer?.engine.release();renderer=null;previousKey='';previousProfile=null;}
    window.ADKWeatherAtmosphere=Object.freeze({profile,cloudType,obscuration,createFogRenderer,render,release,sampleBackground:(base,y)=>renderer?.engine.sampleBackground(base,y)??base,backdropRevision:()=>renderer?.engine.backdropRevision()??0,snapshot:()=>renderer?.engine.snapshot()||{active:false,density:0,extinction:0,canvasPixels:0,textureBytes:0,tiles:0}});
})();
