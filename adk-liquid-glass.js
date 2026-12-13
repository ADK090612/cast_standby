(() => {
    'use strict';
    const core=window.ADKLiquidGlassCore;if(!core)return;
    const KEY='dashboardLiquidGlassV1',root=document.documentElement,NS='http://www.w3.org/2000/svg';
    const surfaceSelector='#simple-schedule-pills .simple-schedule-pill,#dynamic-bottom-bar,#simple-meal,#transit-info,#meal-screen .glass-card,#clock-quick-edit-btn,#fullscreen-btn,#info-card-layer .info-card,#service-status';
    const clockSelector='#current-time,#current-date,#simple-weather-time,#simple-weather-date,#weather-modern-time,#weather-modern-seconds,#weather-modern-date,.aux-time,.aux-date';
    const motion=matchMedia('(prefers-reduced-motion: reduce)'),transparency=matchMedia('(prefers-reduced-transparency: reduce)'),contrast=matchMedia('(forced-colors: active)'),moreContrast=matchMedia('(prefers-contrast: more)');
    const svgBackdrops=/Chrome\//.test(navigator.userAgent)&&CSS.supports('backdrop-filter','url("#adk-lg-probe")');
    const maskSupported=CSS.supports('mask-image','linear-gradient(black,black)')||CSS.supports('-webkit-mask-image','linear-gradient(black,black)');
    let prefs=read(),stopped=false,started=false,frame=null,active=false,settingsScope=false,sequence=0,svg=null,defs=null,resize=null,content=null,watcher=null;
    let mapsBuilt=0,masksBuilt=0,passes=0,lastCost=0,needsPaint=false,needsRainPaint=false,lightUpdates=0,lastLightAt=0,light=null,rainPasses=0,rainCostMs=0,rainMaxCostMs=0;
    const geometry=new WeakMap(),surfaceEntries=new WeakMap();
    let clockWorker=null,clockWorkerURL='',clockWorkerBusy=null,clockWorkerFailed=false,clockJobSequence=0,clockWorkerJobs=0;
    const clockJobs=new Map();
    const surfaces=new Set(),rainDrops=new Set(),clocks=new Map(),filters=new Map(),listeners=[],pillMotion=new Map(),opticalImages=new Map(),resizeNodes=new Set();
    const geometryTransitions=new Set(['width','height','min-width','max-width','max-height','padding-left','padding-right','padding-top','padding-bottom','margin-left','margin-right','gap','column-gap','row-gap','flex-basis']);
    function read(){try{return core.preferences(JSON.parse(localStorage.getItem(KEY)||'{}'));}catch{return core.preferences();}}
    function reduced(){return document.body.classList.contains('low-performance-mode')||motion.matches||transparency.matches||contrast.matches||moreContrast.matches;}
    function eligible(){return started&&!stopped&&!window.ADKRuntime?.stopped&&!window.ADKRuntime?.staged&&!document.hidden&&(prefs.enabled||prefs.clock===true)&&(root.dataset.theme==='weather'||document.body.classList.contains('settings-open'));}
    const bind=(target,event,handler)=>{if(target){target.addEventListener(event,handler);listeners.push([target,event,handler]);}};
    const attr=(node,name,value)=>{if(node.getAttribute(name)!==String(value))node.setAttribute(name,String(value));};
    function svgNode(tag,values={}){const node=document.createElementNS(NS,tag);for(const [key,value]of Object.entries(values))node.setAttribute(key,value);return node;}
    function definitions(){if(defs)return;svg=svgNode('svg',{'aria-hidden':'true',focusable:'false',class:'adk-lg-definitions'});defs=svgNode('defs');svg.append(defs);document.body.append(svg);}
    function tuneFilter(entry,scale,dispersion=entry.dispersion||1){
        const glass=entry.glyph&&prefs.clockGlass||prefs;
        const index=entry.water?core.waterIndex(550):1.333+.187*glass.distortion/100,level=Number.isFinite(glass.dispersion)?glass.dispersion:50;
        const reflect=!!scale&&!!entry.rim&&!(entry.adaptive&&limitReflections);
        if(entry.scale===scale&&entry.index===index&&entry.dispersion===dispersion&&entry.dispersionLevel===level&&entry.reflect===reflect)return;
        const spectrum=core.spectralRefraction(scale,index,entry.water),centre=spectrum.scales[1],scales=spectrum.scales.map(value=>centre+(value-centre)*dispersion*level/50);
        // Clock and notification lenses keep wavelength samples at small sizes.
        // Other surfaces coalesce subpixel dispersion to reduce work.
        const chromatic=entry.glyph||dispersion>1?scales[2]>scales[0]:(entry.water||entry.area>4096)&&(scales[2]-scales[0])*.44>=(entry.water?1.5:.25);
        if(chromatic&&!entry.channels){
            const red=svgNode('feDisplacementMap',{in:'SourceGraphic',in2:'normal',xChannelSelector:'R',yChannelSelector:'G',result:'red'}),blue=svgNode('feDisplacementMap',{in:'SourceGraphic',in2:'normal',xChannelSelector:'R',yChannelSelector:'G',result:'blue'});
            const matrices=['1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0','0 0 0 0 0 0 1 0 0 0 0 0 0 0 0 0 0 0 1 0','0 0 0 0 0 0 0 0 0 0 0 0 1 0 0 0 0 0 1 0'];
            entry.red=red;entry.blue=blue;entry.channels=[red,blue,...['red','green','blue'].map((channel,i)=>svgNode('feColorMatrix',{in:channel,type:'matrix',values:matrices[i],result:'channel-'+i})),svgNode('feComposite',{in:'channel-0',in2:'channel-1',operator:'arithmetic',k2:1,k3:1,result:'red-green'}),svgNode('feComposite',{in:'red-green',in2:'channel-2',operator:'arithmetic',k2:1,k3:1})];
        }
        const channelsChanged=chromatic!==entry.chromatic;
        if(channelsChanged){if(chromatic)entry.filter.append(...entry.channels);else entry.channels?.forEach(node=>node.remove());entry.chromatic=chromatic;entry.bends=chromatic?[entry.red,entry.bend,entry.blue]:[entry.bend];}
        if(entry.rim){
            const {nodes,mask,over,band}=entry.rim;
            if(!reflect){if(entry.reflect)nodes.forEach(node=>node.remove());}
            else{
                if(chromatic)attr(entry.channels.at(-1),'result','transmitted');
                attr(over,'in2',chromatic?'transmitted':'green');
                const opacity=(.68*Math.min(1,scale/(band*1.25))).toFixed(3);
                attr(mask,'values','0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 '+opacity+' 0 0');
                if(channelsChanged||!entry.reflect)entry.filter.append(...nodes);
            }
        }
        entry.reflect=reflect;
        const values=chromatic?scales:[scales[1]];
        entry.bends.forEach((bend,i)=>attr(bend,'scale',values[i].toFixed(4)));entry.scale=scale;entry.index=index;entry.dispersion=dispersion;entry.dispersionLevel=level;
    }
    let limitReflections=false;
    function setWeatherLoad(limited){
        if(limitReflections===limited)return;
        limitReflections=limited;
        for(const entry of filters.values())if(entry.rim&&entry.adaptive)tuneFilter(entry,entry.scale);
    }
    function rimFilter(w,h,{image,band}){
        const mask=svgNode('feColorMatrix',{in:'rim-map',type:'matrix',result:'rim-mask'});
        const over=svgNode('feComposite',{in:'rim-light',operator:'over'});
        const nodes=[
            svgNode('feImage',{x:0,y:0,width:w,height:h,preserveAspectRatio:'none',href:image,result:'rim-map'}),
            mask,
            svgNode('feDisplacementMap',{in:'SourceGraphic',in2:'rim-map',scale:4*band,xChannelSelector:'R',yChannelSelector:'G',result:'reflected'}),
            svgNode('feGaussianBlur',{in:'SourceGraphic',stdDeviation:Math.min(7,band*.46),edgeMode:'duplicate',result:'nearby'}),
            svgNode('feColorMatrix',{in:'nearby',type:'saturate',values:2.1,result:'spill'}),
            svgNode('feComposite',{in:'reflected',in2:'spill',operator:'arithmetic',k2:.7,k3:.3,result:'rim-color'}),
            svgNode('feComposite',{in:'rim-color',in2:'rim-mask',operator:'in',result:'rim-light'}),
            over
        ];
        return {nodes,mask,over,band};
    }
    function makeFilter(key,w,h,image,scale,dispersion=key.startsWith('clock-')?12:1,rim=null){
        definitions();let entry=filters.get(key);
        if(!entry){
            const id='adk-lg-'+(++sequence),filter=svgNode('filter',{id,x:'0%',y:'0%',width:'100%',height:'100%','color-interpolation-filters':'sRGB',filterUnits:'objectBoundingBox',primitiveUnits:'userSpaceOnUse'});
            const smooth=!key.startsWith('clock-')&&!key.startsWith('window-drop:');
            const source=svgNode('feImage',{x:0,y:0,width:w,height:h,preserveAspectRatio:'none',href:image,result:smooth?'normal-source':'normal'}),bend=svgNode('feDisplacementMap',{in:'SourceGraphic',in2:'normal',scale,xChannelSelector:'R',yChannelSelector:'G',result:'green'});
            // Reconstruct the small geometry texture before RGB ray sampling;
            // this smooths amplified texel steps without blurring the scene.
            if(smooth)filter.append(source,svgNode('feGaussianBlur',{in:'normal-source',stdDeviation:Math.max(.6,Math.min(3,Math.max(w,h)/192*.65)),edgeMode:'duplicate',result:'normal'}),bend);else filter.append(source,bend);
            defs.append(filter);entry={id,filter,source,bend,bends:[bend],area:w*h,glyph:key.startsWith('clock-'),water:key.startsWith('window-drop:'),chromatic:false,width:w,height:h,image,adaptive:key.startsWith('bezel:'),rim:rim?rimFilter(w,h,rim):null};filters.set(key,entry);
        }else{
            if(entry.width!==w){attr(entry.source,'width',w);entry.width=w;}
            if(entry.height!==h){attr(entry.source,'height',h);entry.height=h;}
            if(entry.image!==image){attr(entry.source,'href',image);entry.image=image;}
        }
        tuneFilter(entry,scale,dispersion);
        return entry;
    }
    function specularFilter(entry,w,h){
        const key='gloss-'+(entry.opticalKey||entry.key);definitions();let filter=filters.get(key);
        if(!filter){
            const id='adk-lg-'+(++sequence),node=svgNode('filter',{id,x:0,y:0,width:'100%',height:'100%','color-interpolation-filters':'sRGB',filterUnits:'objectBoundingBox',primitiveUnits:'userSpaceOnUse'});
            const source=svgNode('feImage',{x:0,y:0,width:w,height:h,preserveAspectRatio:'none',href:entry.mask,result:'glyph'}),heightSource=svgNode('feImage',{x:0,y:0,width:w,height:h,preserveAspectRatio:'none',href:entry.heightMask||entry.mask,result:'volume'}),bevel=svgNode('feGaussianBlur',{in:'volume',stdDeviation:.35,result:'bevel'});
            const shine=svgNode('feSpecularLighting',{in:'bevel',surfaceScale:entry.volumeDepth,specularConstant:.5,specularExponent:32,result:'shine'}),point=svgNode('fePointLight',{x:0,y:-100,z:300});shine.style.lightingColor='var(--lg-light-color,#fff)';shine.append(point);
            node.append(source,heightSource,bevel,shine,svgNode('feComposite',{in:'shine',in2:'glyph',operator:'in'}));defs.append(node);filter={key,id,filter:node,source,heightSource,bevel,shine,point,animations:new Map(),width:w,height:h,mask:entry.mask,heightMask:entry.heightMask||entry.mask,depth:entry.volumeDepth};filters.set(key,filter);
        }else{
            if(filter.width!==w){attr(filter.source,'width',w);attr(filter.heightSource,'width',w);filter.width=w;}
            if(filter.height!==h){attr(filter.source,'height',h);attr(filter.heightSource,'height',h);filter.height=h;}
            if(filter.mask!==entry.mask){attr(filter.source,'href',entry.mask);filter.mask=entry.mask;}
            const heightMask=entry.heightMask||entry.mask;if(filter.heightMask!==heightMask){attr(filter.heightSource,'href',heightMask);filter.heightMask=heightMask;}
            if(filter.depth!==entry.volumeDepth){attr(filter.shine,'surfaceScale',entry.volumeDepth);filter.depth=entry.volumeDepth;}
        }
        return filter;
    }
    function animateNumber(entry,node,name,target){
        const key=name+':'+node.tagName,value=Number(target.toFixed(2));let animation=entry.animations.get(key);
        if(animation?.getAttribute('to')===String(value))return;
        if(!animation){attr(node,name,value);animation=svgNode('animate',{attributeName:name,dur:'.55s',fill:'freeze',calcMode:'spline',keyTimes:'0;1',keySplines:'0 0 .2 1'});node.append(animation);entry.animations.set(key,animation);attr(animation,'to',value);return;}
        const current=node[name]?.animVal??Number(node.getAttribute(name));attr(animation,'from',Number.isFinite(current)?current:value);attr(animation,'to',value);
        if(animation.beginElement)animation.beginElement();else attr(node,name,value);
    }
    function normalImage(w,h,radius,bezel=false){
        const key=[w,h,radius,bezel].join(':');if(opticalImages.has(key)){const cached=opticalImages.get(key);opticalImages.delete(key);opticalImages.set(key,cached);return cached;}
        const data=bezel==='water'?core.dropletDisplacement(w,h):bezel?core.bezelDisplacement(w,h,radius):core.displacement(w,h,radius),canvas=document.createElement('canvas');canvas.width=data.width;canvas.height=data.height;
        const ctx=canvas.getContext('2d');ctx.putImageData(new ImageData(data.data,data.width,data.height),0,0);const normal=canvas.toDataURL();let caustic=null;
        if(data.caustic){ctx.putImageData(new ImageData(data.caustic,data.width,data.height),0,0);caustic=canvas.toDataURL();}
        let rim=null;
        if(data.rim){ctx.putImageData(new ImageData(data.rim.data,data.width,data.height),0,0);rim={band:data.rim.band,image:canvas.toDataURL()};}
        canvas.width=canvas.height=0;mapsBuilt++;const result={normal,caustic,rim};opticalImages.set(key,result);if(opticalImages.size>16)opticalImages.delete(opticalImages.keys().next().value);return result;
    }
    function visible(node){
        geometry.delete(node);if(!node||node.hidden||!node.offsetWidth||!node.offsetHeight)return false;
        const entering=node.matches?.('.simple-schedule-pill.is-entering')===true;
        if(node.checkVisibility){if(!node.checkVisibility({checkOpacity:!entering,checkVisibilityCSS:true}))return false;}
        else for(let parent=node;parent;parent=parent.parentElement){const s=getComputedStyle(parent);if(s.display==='none'||s.visibility==='hidden'||Number(s.opacity)<=.03&&(!entering||parent!==node))return false;}
        const style=getComputedStyle(node),r=node.getBoundingClientRect(),preview=node.id==='liquid-glass-clock-preview'||node.id==='liquid-glass-preview';
        const shown=style.display!=='none'&&style.visibility!=='hidden'&&(entering||Number(style.opacity)>.03)&&(preview||r.bottom>0&&r.top<innerHeight&&r.right>0&&r.left<innerWidth);
        if(shown)geometry.set(node,r);return shown;
    }
    function pillTransition(event){
        const pill=document.getElementById('dynamic-bottom-bar');
        if(!pill?.contains(event.target)||!geometryTransitions.has(event.propertyName))return;
        let properties=pillMotion.get(event.target);
        if(event.type==='transitionrun'){if(!properties){properties=new Set();pillMotion.set(event.target,properties);}properties.add(event.propertyName);}
        else if(properties){properties.delete(event.propertyName);if(!properties.size)pillMotion.delete(event.target);}
        const moving=pillMotion.size>0;if(moving===pill.hasAttribute('data-lg-resizing'))return;
        pill.toggleAttribute('data-lg-resizing',moving);
        if(!moving){queue();window.dispatchEvent(new Event('standby-pill-resize-settled'));}
    }
    function resized(entries){
        // The normal map describes geometry, never a captured backdrop. Stretch
        // its viewport during motion while SourceGraphic keeps sampling live pixels.
        let full=false;
        for(const {target,borderBoxSize}of entries){
            if(target.id!=='dynamic-bottom-bar'||!target.hasAttribute('data-lg-resizing')){full=true;continue;}
            const ref=surfaceEntries.get(target);if(!ref)continue;
            const box=borderBoxSize?.[0];attr(ref.entry.source,'width',Math.round(box?.inlineSize||target.offsetWidth));attr(ref.entry.source,'height',Math.round(box?.blockSize||target.offsetHeight));
            geometry.set(target,target.getBoundingClientRect());
        }
        if(full)queue();
    }
    function measureContent(clockNodes){
        const measured=new Map(),clockSet=new Set(clockNodes);
        // Read the whole layout before changing optical styles. Reading the next
        // surface after writing the previous one repeatedly flushed live backdrops.
        for(const node of new Set([...surfaces,...clockNodes])){
            const shown=visible(node),m={visible:shown};measured.set(node,m);if(!shown)continue;
            const style=getComputedStyle(node);m.width=node.offsetWidth;m.height=node.offsetHeight;m.radius=parseFloat(style.borderTopLeftRadius)||20;
            if(clockSet.has(node)){
                m.style={fontFamily:style.fontFamily,fontSize:style.fontSize,fontWeight:style.fontWeight,fontStyle:style.fontStyle,letterSpacing:style.letterSpacing};
                const range=document.createRange();range.selectNodeContents(node);m.textRect=range.getBoundingClientRect();const owner=node.closest('#simple-weather-clock,#weather-modern-clock,#default-clock-widget,.aux-clock');m.opacity=Number(getComputedStyle(owner||node).opacity);
                if(node.id==='liquid-glass-clock-preview'){
                    const stage=node.parentElement,bounds=stage.getBoundingClientRect();
                    m.left=m.textRect.left-bounds.left-stage.clientLeft;m.top=m.textRect.top-bounds.top-stage.clientTop;
                }
            }
        }
        return measured;
    }
    function surface(node,used,measurement){
        const notice=node.matches('#service-status'),preview=node.matches('#liquid-glass-preview');
        // A clipped ancestor is a backdrop root. Refract on the clipped popup
        // itself, so SourceGraphic includes the settings/dashboard behind it.
        if(!(measurement?measurement.visible:visible(node))||node.closest('#settings-modal')&&!preview||notice&&(node.dataset.historyOpen==='true'||!node.matches(':has(>.service-surface:not([hidden]):not(.hidden))'))){node.style.removeProperty('--lg-optics');return;}
        const box=notice||preview||node.matches('#simple-meal,#transit-info,#meal-screen .glass-card'),kind=notice||preview||node.matches('#simple-meal,#transit-info,#meal-screen .glass-card,.info-card')?'card':'pill',main=box||!node.closest('#meal-screen'),rect=geometry.get(node);
        const m=main?(box?core.panelMaterial(prefs,rect.width,rect.height,reduced()):core.clearMaterial(prefs,kind,reduced())):core.material(prefs,kind,reduced());
        if(node.style.getPropertyValue('--lg-cover')!==String(m.cover))node.style.setProperty('--lg-cover',String(m.cover));
        let optics='blur('+m.blur+'px) saturate('+(main?'1.18':'1.14')+')';
        const moving=node.hasAttribute('data-lg-resizing')&&surfaceEntries.get(node);
        if(moving){used.add(moving.key);optics='url("#'+moving.entry.id+'") '+optics;if(node.style.getPropertyValue('--lg-optics')!==optics)node.style.setProperty('--lg-optics',optics);return;}
        if(svgBackdrops&&!reduced()&&prefs.distortion>0&&used.size<12&&!node.hasAttribute('data-lg-resizing')){
            const signal=node.matches('#simple-schedule-pills .simple-schedule-pill,#dynamic-bottom-bar'),dispersion=signal||notice?3:1;
            const w=Math.round(measurement?measurement.width:node.offsetWidth),h=Math.round(measurement?measurement.height:node.offsetHeight),r=Math.min(measurement?measurement.radius:parseFloat(getComputedStyle(node).borderTopLeftRadius)||20,w/2,h/2),key=(notice?'notice:':preview?'preview:':'')+(main?'bezel:':'')+(signal?'signal:':'')+w+':'+h+':'+r,scale=Math.min(m.scale*(notice?1.5:1),Math.min(w,h)*.7);
            let entry=filters.get(key);if(!entry){const maps=normalImage(w,h,r,main);entry=makeFilter(key,w,h,maps.normal,scale,dispersion,maps.rim);entry.caustic=maps.caustic;}else tuneFilter(entry,scale,dispersion);
            surfaceEntries.set(node,{key,entry});
            if(entry.caustic){const mask='url("'+entry.caustic+'")';if(node.style.getPropertyValue('--lg-caustic-mask')!==mask)node.style.setProperty('--lg-caustic-mask',mask);}
            used.add(key);optics='url("#'+entry.id+'") '+optics;
        }
        if(node.style.getPropertyValue('--lg-optics')!==optics)node.style.setProperty('--lg-optics',optics);
    }
    function rainSurfaces(used){
        // Every pooled drop has the same unscaled 64px dome. Reuse its material
        // without measuring transformed nodes between style writes: that would
        // synchronously lay out the live weather scene for each reassignment.
        const low=reduced(),key='window-drop:64:64:32';let optics='blur(.2px) saturate(1.06)',entry=null;
        for(const node of rainDrops){
            if(node.hidden){node.style.removeProperty('--lg-optics');continue;}
            if(svgBackdrops&&!low&&prefs.distortion>0&&used.size<12){
                if(!entry){const scale=Math.min(core.clearMaterial(prefs,'pill',false).scale,44.8)*1.55;entry=filters.get(key);if(!entry)entry=makeFilter(key,64,64,normalImage(64,64,32,'water').normal,scale,1);else tuneFilter(entry,scale,1);optics='url("#'+entry.id+'") '+optics;}
                used.add(key);
            }
            if(node.style.getPropertyValue('--lg-optics')!==optics)node.style.setProperty('--lg-optics',optics);
        }
    }
    function releaseGlyphURLs(glyph){if(!glyph)return;glyph.cancelled=true;glyph.images=null;for(const key of [glyph.filterKey,glyph.filterKey&&'gloss-'+glyph.filterKey])if(key){filters.get(key)?.filter.remove();filters.delete(key);}for(const url of glyph.urls||[])URL.revokeObjectURL(url);}
    function clearClock(node,entry){node.removeAttribute('data-lg-clock-source');clockJobs.delete(node);if(entry){entry.layer.hidden=true;geometry.delete(entry.layer);entry.signature='';entry.requestSignature='';releaseGlyphURLs(entry.readyGlyph);releaseGlyphURLs(entry.loadingGlyph);entry.readyGlyph=entry.loadingGlyph=null;releaseGlyphURLs(entry.currentGlyph||{urls:entry.urls});releaseGlyphURLs(entry.retiredGlyph||{urls:entry.retiredURLs});entry.currentGlyph=entry.retiredGlyph=null;entry.urls=entry.retiredURLs=null;entry.opticalKey=null;}}
    function glyphNormals(mask,w,h){
        const canvas=document.createElement('canvas'),ratio=Math.min(1,384/Math.max(w,h));canvas.width=Math.max(2,Math.round(w*ratio));canvas.height=Math.max(2,Math.round(h*ratio));
        const ctx=canvas.getContext('2d',{willReadFrequently:true});ctx.drawImage(mask,0,0,canvas.width,canvas.height);
        const glyph=ctx.getImageData(0,0,canvas.width,canvas.height),volume=core.glyphVolume(glyph.data,canvas.width,canvas.height);
        ctx.putImageData(new ImageData(volume.normal,canvas.width,canvas.height),0,0);const normal=canvas.toDataURL();
        ctx.putImageData(new ImageData(volume.volume,canvas.width,canvas.height),0,0);const height=canvas.toDataURL();canvas.width=canvas.height=0;return {normal,height};
    }
    function glyphClip(entry,text,style,sx,sy,ascent,pad){
        if(!entry.clip){
            definitions();const id='adk-lg-glyph-'+(++sequence);entry.clip=svgNode('clipPath',{id,clipPathUnits:'userSpaceOnUse'});entry.clipGlyph=svgNode('text',{fill:'#fff'});entry.clip.append(entry.clipGlyph);defs.append(entry.clip);
            for(const element of [entry.fill,entry.specular])element.style.clipPath='url("#'+id+'")';
        }
        for(const node of [entry.clipGlyph]){
            for(const [name,value]of Object.entries({x:pad/sx,y:pad/sy+ascent,transform:'scale('+sx+' '+sy+')','font-family':style.fontFamily,'font-size':style.fontSize,'font-weight':style.fontWeight,'font-style':style.fontStyle,'letter-spacing':style.letterSpacing==='normal'?'0px':style.letterSpacing}))attr(node,name,value);
            if(node.textContent!==text)node.textContent=text;
        }
    }
    async function clockWorkerRender(job){
        // Rasterised with the document's actual loaded font; the worker needs no
        // duplicate font downloads and uses exactly the existing membrane solver.
        const bitmap=job.bitmap,mask=new OffscreenCanvas(bitmap.width,bitmap.height),maskCtx=mask.getContext('2d');
        maskCtx.drawImage(bitmap,0,0);bitmap.close();
        const ratio=Math.min(1,384/Math.max(job.w,job.h)),w=Math.max(2,Math.round(job.w*ratio)),h=Math.max(2,Math.round(job.h*ratio));
        const normal=new OffscreenCanvas(w,h),ctx=normal.getContext('2d',{willReadFrequently:true});ctx.drawImage(mask,0,0,w,h);
        const volume=glyphVolume(ctx.getImageData(0,0,w,h).data,w,h),height=new OffscreenCanvas(w,h);
        ctx.putImageData(new ImageData(volume.normal,w,h),0,0);height.getContext('2d').putImageData(new ImageData(volume.volume,w,h),0,0);
        const blobs=await Promise.all([mask.convertToBlob(),normal.convertToBlob(),height.convertToBlob()]);
        mask.width=mask.height=normal.width=normal.height=height.width=height.height=0;
        return {id:job.id,blobs};
    }
    function stageClockGlyph(glyph){
        const {node,entry,signature}=glyph;
        releaseGlyphURLs(entry.loadingGlyph);releaseGlyphURLs(entry.readyGlyph);entry.readyGlyph=null;entry.loadingGlyph=glyph;
        const current=()=>!glyph.cancelled&&eligible()&&node.isConnected&&clocks.get(node)===entry&&entry.requestSignature===signature;
        // A Blob URL is not a decoded image. Keep the displayed generation intact
        // until all three PNGs and a separate SVG filter generation are prepared.
        glyph.images=[glyph.mask,glyph.normal,glyph.height].map(url=>{const image=new Image();image.src=url;return image;});
        Promise.all(glyph.images.map(image=>image.decode())).then(()=>{
            if(!current()){releaseGlyphURLs(glyph);return;}
            glyph.filterKey=entry.key+'-glyph-'+glyph.id;
            const size=parseFloat(glyph.style.fontSize),isDate=node.id.includes('date')||node.classList?.contains('aux-date')===true;
            makeFilter(glyph.filterKey,glyph.w,glyph.h,glyph.normal,core.glyphMaterial(prefs.clockGlass||prefs,size,isDate).scale);
            if(glyph.w*glyph.h<=360000){
                const gloss=specularFilter({key:glyph.filterKey,mask:glyph.mask,heightMask:glyph.height,volumeDepth:Math.max(1.2,Math.min(12,size*.095))},glyph.w,glyph.h),previous=filters.get('gloss-'+(entry.opticalKey||entry.key));
                if(previous){for(const axis of ['x','y','z'])attr(gloss.point,axis,previous.point.getAttribute(axis));attr(gloss.shine,'specularConstant',previous.shine.getAttribute('specularConstant'));}
            }
            // The normal paint queue binds this complete generation together with
            // its glyph clip. Active feImage hrefs are never changed by a tick.
            entry.loadingGlyph=null;entry.readyGlyph=glyph;queue();
        }).catch(()=>{if(!current()){releaseGlyphURLs(glyph);return;}if(clockWorkerFailed)clearClock(node,entry);else failClockWorker();});
    }
    function stopClockWorker(){
        clockWorker?.terminate();clockWorker=null;clockWorkerBusy=null;clockJobs.clear();
        if(clockWorkerURL){URL.revokeObjectURL(clockWorkerURL);clockWorkerURL='';}
        for(const entry of clocks.values()){entry.requestSignature='';releaseGlyphURLs(entry.readyGlyph);releaseGlyphURLs(entry.loadingGlyph);entry.readyGlyph=entry.loadingGlyph=null;}
    }
    function failClockWorker(){clockWorkerFailed=true;stopClockWorker();if(eligible())queue();}
    function workerClocks(){return !clockWorkerFailed&&svgBackdrops&&prefs.clockGlass.distortion>0&&typeof Worker==='function'&&typeof OffscreenCanvas==='function'&&typeof createImageBitmap==='function';}
    function dispatchClockJob(){
        if(clockWorkerBusy||!clockJobs.size||!eligible())return;
        if(!clockWorker){
            const source="'use strict';const glyphVolume="+core.glyphVolume.toString()+";const render="+clockWorkerRender.toString()+";onmessage=async event=>{try{postMessage(await render(event.data));}catch(error){event.data.bitmap?.close();postMessage({id:event.data.id,error:String(error)});}};";
            try{
                clockWorkerURL=URL.createObjectURL(new Blob([source],{type:'text/javascript'}));const worker=clockWorker=new Worker(clockWorkerURL);
                worker.onmessage=event=>{
                    if(clockWorker!==worker)return;const job=clockWorkerBusy;clockWorkerBusy=null;
                    if(clockWorkerURL){URL.revokeObjectURL(clockWorkerURL);clockWorkerURL='';}
                    if(event.data.error){failClockWorker();return;}
                    if(job&&job.id===event.data.id&&eligible()&&job.node.isConnected&&clocks.get(job.node)===job.entry&&job.entry.requestSignature===job.signature){
                        const urls=event.data.blobs.map(blob=>URL.createObjectURL(blob));releaseGlyphURLs(job.entry.readyGlyph);
                        stageClockGlyph({...job,mask:urls[0],normal:urls[1],height:urls[2],urls});clockWorkerJobs++;
                    }
                    dispatchClockJob();
                };
                worker.onerror=()=>{if(clockWorker===worker)failClockWorker();};
            }catch{failClockWorker();return;}
        }
        const [node,job]=clockJobs.entries().next().value;clockJobs.delete(node);
        if(!node.isConnected||clocks.get(node)!==job.entry||job.entry.requestSignature!==job.signature){dispatchClockJob();return;}
        clockWorkerBusy=job;const worker=clockWorker,canvas=document.createElement('canvas');canvas.width=Math.ceil(job.w*job.pixelRatio);canvas.height=Math.ceil(job.h*job.pixelRatio);
        const ctx=canvas.getContext('2d');ctx.scale(job.pixelRatio,job.pixelRatio);ctx.font=job.style.fontStyle+' '+job.style.fontWeight+' '+job.style.fontSize+' '+job.style.fontFamily;if('letterSpacing' in ctx)ctx.letterSpacing=/^-?[\d.]+px$/.test(job.style.letterSpacing)?job.style.letterSpacing:'0px';
        const metrics=ctx.measureText(job.text),ascent=metrics.fontBoundingBoxAscent||parseFloat(job.style.fontSize)*.9,descent=metrics.fontBoundingBoxDescent||parseFloat(job.style.fontSize)*.25;
        job.sx=job.rect.width/Math.max(1,metrics.width);job.sy=job.rect.height/(ascent+descent);job.ascent=ascent;ctx.scale(job.sx,job.sy);ctx.fillStyle='#fff';ctx.fillText(job.text,job.pad/job.sx,job.pad/job.sy+ascent);
        createImageBitmap(canvas).then(bitmap=>{
            canvas.width=canvas.height=0;
            if(clockWorker!==worker||clockWorkerBusy!==job){bitmap.close();return;}
            if(!eligible()||job.entry.requestSignature!==job.signature){bitmap.close();clockWorkerBusy=null;dispatchClockJob();return;}
            worker.postMessage({id:job.id,w:job.w,h:job.h,bitmap},[bitmap]);
        }).catch(()=>{canvas.width=canvas.height=0;if(clockWorker===worker)failClockWorker();});
    }
    function requestClockGlyph(node,entry,signature,text,style,rect,pad,w,h,pixelRatio){
        if(entry.requestSignature===signature)return;
        entry.requestSignature=signature;releaseGlyphURLs(entry.readyGlyph);releaseGlyphURLs(entry.loadingGlyph);entry.readyGlyph=entry.loadingGlyph=null;
        clockJobs.set(node,{id:++clockJobSequence,node,entry,signature,text,style,rect,pad,w,h,pixelRatio});dispatchClockJob();
    }
    function clock(node,used,measurement){
        let entry=clocks.get(node);
        const glass=prefs.clockGlass||prefs,preview=node.id==='liquid-glass-clock-preview';
        if(!prefs.clock||reduced()||!maskSupported||!(measurement?measurement.visible:visible(node))){clearClock(node,entry);return;}
        const text=node.textContent.trim(),isDate=node.id.includes('date')||node.classList?.contains('aux-date')===true;if(!text||text.length>80){clearClock(node,entry);return;}
        const style=measurement?measurement.style:getComputedStyle(node);let rect;if(measurement)rect=measurement.textRect;else{const range=document.createRange();range.selectNodeContents(node);rect=range.getBoundingClientRect();}
        if(!rect.width||!rect.height||rect.width>2000||rect.height>700){clearClock(node,entry);return;}
        if(!entry){
            const layer=document.createElement('div'),fill=document.createElement('div'),specular=document.createElement('div');
            layer.className=preview?'adk-lg-clock adk-lg-clock-preview':'adk-lg-clock';layer.setAttribute('aria-hidden','true');
            fill.className='adk-lg-clock-fill';specular.className='adk-lg-clock-specular';layer.append(fill,specular);
            (preview?node.parentElement:document.body).append(layer);
            entry={layer,fill,specular,signature:'',key:'clock-'+(node.id||(node.closest('.aux-clock')?.id||'aux')+'-'+(isDate?'date':'time'))};clocks.set(node,entry);
        }
        const pad=3,w=Math.ceil(rect.width)+pad*2,h=Math.ceil(rect.height)+pad*2,pixelRatio=Math.min(2,devicePixelRatio||1,Math.sqrt(524288/(w*h)));
        const signature=[text,w,h,style.fontFamily,style.fontSize,style.fontWeight,style.fontStyle,style.letterSpacing,pixelRatio,svgBackdrops&&glass.distortion>0].join('|');
        const fontSize=parseFloat(style.fontSize);
        if(entry.materialPrefs!==glass||entry.materialSize!==fontSize||entry.materialDate!==isDate){entry.material=core.glyphMaterial(glass,fontSize,isDate);entry.materialPrefs=glass;entry.materialSize=fontSize;entry.materialDate=isDate;}
        const m=entry.material;entry.volumeDepth=Math.max(1.2,Math.min(12,fontSize*.095));
        if(signature!==entry.signature){
            if(workerClocks()||entry.readyGlyph?.signature===signature||entry.loadingGlyph?.signature===signature){
                const ready=entry.readyGlyph;
                if(!ready||ready.signature!==signature){
                    // Keep the previous complete lens until the new field is ready;
                    // never combine a new glyph clip with an old optical normal.
                    const key=entry.opticalKey||entry.key;for(const value of [key,'gloss-'+key])if(filters.has(value))used.add(value);
                    if(workerClocks())requestClockGlyph(node,entry,signature,text,style,rect,pad,w,h,pixelRatio);return;
                }
                releaseGlyphURLs(entry.retiredGlyph||{urls:entry.retiredURLs});entry.retiredGlyph=entry.currentGlyph;entry.retiredURLs=entry.urls;entry.currentGlyph=ready;entry.urls=ready.urls;entry.opticalKey=ready.filterKey;
                entry.mask=ready.mask;entry.normal=ready.normal;entry.heightMask=ready.height;glyphClip(entry,text,style,ready.sx,ready.sy,ready.ascent,pad);entry.signature=signature;entry.readyGlyph=null;masksBuilt++;mapsBuilt++;
            }else{
            const canvas=document.createElement('canvas');canvas.width=Math.ceil(w*pixelRatio);canvas.height=Math.ceil(h*pixelRatio);const ctx=canvas.getContext('2d');ctx.scale(pixelRatio,pixelRatio);
            ctx.font=style.fontStyle+' '+style.fontWeight+' '+style.fontSize+' '+style.fontFamily;if('letterSpacing' in ctx)ctx.letterSpacing=/^-?[\d.]+px$/.test(style.letterSpacing)?style.letterSpacing:'0px';
            const metrics=ctx.measureText(text),ascent=metrics.fontBoundingBoxAscent||parseFloat(style.fontSize)*.9,descent=metrics.fontBoundingBoxDescent||parseFloat(style.fontSize)*.25;
            ctx.scale(rect.width/Math.max(1,metrics.width),rect.height/(ascent+descent));const sx=rect.width/Math.max(1,metrics.width),sy=rect.height/(ascent+descent),x=pad/sx,y=pad/sy+ascent;
            // Keep the visible boundary vector-based at every size/font/DPR. The
            // bounded bitmap is only the cached optical normal/height field.
            ctx.fillStyle='#fff';ctx.fillText(text,x,y);entry.mask=canvas.toDataURL();
            if(svgBackdrops&&glass.distortion>0){const volume=glyphNormals(canvas,w,h);entry.requestSignature=signature;stageClockGlyph({id:++clockJobSequence,node,entry,signature,text,style,rect,pad,w,h,pixelRatio,sx,sy,ascent,mask:entry.mask,normal:volume.normal,height:volume.height,urls:[]});canvas.width=canvas.height=0;const key=entry.opticalKey||entry.key;for(const value of [key,'gloss-'+key])if(filters.has(value))used.add(value);return;}
            glyphClip(entry,text,style,sx,sy,ascent,pad);
            canvas.width=canvas.height=0;entry.signature=signature;masksBuilt++;
            }
        }
        if(preview&&entry.previewMask!==entry.mask){
            entry.fill.style.maskImage='url("'+entry.mask+'")';entry.previewMask=entry.mask;
        }
        let optics='blur(.45px) saturate(1.12)';if(svgBackdrops&&glass.distortion>0){if(!entry.normal){entry.signature='';queue();return;}const key=entry.opticalKey||entry.key,filter=makeFilter(key,w,h,entry.normal,m.scale);used.add(key);optics='url("#'+filter.id+'") '+optics;}
        if(entry.optics!==optics){entry.fill.style.setProperty('--lg-clock-optics',optics);entry.optics=optics;}
        const owner=node.closest('#simple-weather-clock,#weather-modern-clock,#default-clock-widget,.aux-clock'),tint=preview?'var(--settings-text,#fff)':owner?.dataset.lgColorMode==='auto'?'var(--lg-ink,#fff)':node.style.getPropertyValue('color')||'#ffffff';
        // Clock opacity affects only the coloured/frosted face. Applying opacity
        // to the lens host would also fade the live refraction and dispersion.
        const opacity=measurement?measurement.opacity:Number(getComputedStyle(owner||node).opacity),cover=m.cover*(Number.isFinite(opacity)?Math.max(0,Math.min(1,opacity)):1);
        if(entry.tint!==tint){entry.fill.style.setProperty('--lg-clock-tint',tint);entry.tint=tint;}
        if(entry.cover!==cover){entry.fill.style.setProperty('--lg-clock-cover',String(cover));entry.cover=cover;}
        const left=measurement?.left??rect.left,top=measurement?.top??rect.top;
        if(entry.left!==left||entry.top!==top||entry.width!==w||entry.height!==h){
            Object.assign(entry.layer.style,{left:left-pad+'px',top:top-pad+'px',width:w+'px',height:h+'px',opacity:'1'});
            entry.left=left;entry.top=top;entry.width=w;entry.height=h;
        }
        if(svgBackdrops&&w*h<=360000){const gloss=specularFilter(entry,w,h);used.add(gloss.key);if(entry.glossId!==gloss.id){entry.specular.style.filter='url("#'+gloss.id+'")';entry.glossId=gloss.id;}if(entry.specular.hidden)entry.specular.hidden=false;}else if(!entry.specular.hidden)entry.specular.hidden=true;
        geometry.set(entry.layer,rect);if(entry.layer.hidden)entry.layer.hidden=false;if(!node.hasAttribute('data-lg-clock-source'))node.setAttribute('data-lg-clock-source','');
    }
    const controls=['transparency','distortion','dispersion'];
    let clockTab=false,editorControls=null,editStart=null;
    function syncGroup(prefix,isClock){
        const enabled=document.getElementById(prefix+'enabled'),values=isClock?prefs.clockGlass:prefs;
        if(!enabled)return;
        enabled.checked=isClock?prefs.clock:prefs.enabled;
        enabled.setAttribute('aria-label',isClock?'시계 및 날짜 리퀴드 글래스 사용':'일반 리퀴드 글래스 사용');
        for(const key of controls){
            const input=document.getElementById(prefix+key),output=document.getElementById(prefix+key+'-value');
            input.value=values[key];input.style.setProperty('--range-fill',values[key]+'%');
            output.textContent=values[key]+'%';
        }
    }
    function syncControls(){
        syncGroup('liquid-glass-',clockTab);
        if(editorControls)syncGroup('clock-glass-',true);
    }
    function persist(){try{localStorage.setItem(KEY,JSON.stringify(prefs));}catch{}}
    function changeGroup(isClock,key,value,draft){
        const reset=key==='reset',defaults=reset?core.preferences():null;
        if(isClock){
            const clock=reset?true:key==='enabled'?value:prefs.clock;
            const clockGlass=reset?defaults.clockGlass:key==='enabled'?prefs.clockGlass:{...prefs.clockGlass,[key]:value};
            prefs=core.preferences({...prefs,clock,clockGlass});
        }else{
            const general=reset?defaults:{...prefs,[key]:value};
            prefs=core.preferences({...general,clock:prefs.clock,clockGlass:prefs.clockGlass});
        }
        if(!draft)persist();
        syncControls();sync();
    }
    function bindGroup(prefix,editor=false){
        for(const key of ['enabled',...controls]){
            const input=document.getElementById(prefix+key);
            bind(input,'input',()=>changeGroup(editor||clockTab,key,key==='enabled'?input.checked:Number(input.value),editor));
        }
        bind(document.getElementById(prefix+'reset'),'click',()=>changeGroup(editor||clockTab,'reset',null,editor));
    }
    function beginClockEdit(panel,position){
        if(!panel||stopped)return;
        if(!editorControls){
            const sections=document.createElement('div');
            sections.className='liquid-glass-tabs';sections.setAttribute('role','group');sections.setAttribute('aria-label','시계 편집 항목');
            sections.innerHTML='<button type="button" aria-pressed="true">시계 스타일</button><button type="button" aria-pressed="false">리퀴드 글래스</button>';
            panel.prepend(sections);
            const header=document.querySelector('.liquid-glass-setting-header').cloneNode(true);
            const ranges=document.querySelector('#liquid-glass-panel .liquid-glass-controls').cloneNode(true);
            editorControls=document.createElement('section');editorControls.className='clock-glass-settings';
            header.querySelector('h5').textContent='시계 및 날짜';
            header.querySelector('[data-glass-use]').textContent='사용';
            editorControls.append(header,ranges);
            for(const element of editorControls.querySelectorAll('[id],[for]')){
                for(const attr of ['id','for'])if(element.hasAttribute(attr))element.setAttribute(attr,element.getAttribute(attr).replace('liquid-glass-','clock-glass-'));
            }
            editorControls.setAttribute('aria-labelledby','clock-glass-settings-title');
            panel.append(editorControls);bindGroup('clock-glass-',true);
            const buttons=[...sections.children];
            buttons.forEach((button,i)=>bind(button,'click',()=>{
                buttons.forEach((item,index)=>item.setAttribute('aria-pressed',String(index===i)));
                panel.classList.toggle('editing-clock-glass',i===1);
                panel.scrollTop=0;position();
            }));
        }
        editStart=prefs;syncControls();
    }
    function finishClockEdit(save){
        if(!editStart)return;
        if(save){if(editStart!==prefs)persist();}
        else{prefs=editStart;syncControls();sync();}
        editStart=null;
    }
    function setupTabs(){
        const tabs=['general','clock'].map(key=>document.getElementById('liquid-glass-tab-'+key));
        if(!tabs.every(Boolean))return;
        const panel=document.getElementById('liquid-glass-panel');
        function select(index){
            clockTab=index===1;
            tabs.forEach((tab,i)=>{tab.tabIndex=i===index?0:-1;tab.setAttribute('aria-selected',String(i===index));});
            panel.setAttribute('aria-labelledby',tabs[index].id);
            document.querySelector('#liquid-glass-settings [data-glass-use]').textContent=clockTab?'시계 사용':'일반 사용';
            panel.querySelector('.liquid-glass-preview-stage').setAttribute('aria-label',clockTab?'시계 리퀴드 글래스 미리보기 10:08':'일반 리퀴드 글래스 미리보기');
            document.getElementById('liquid-glass-preview').hidden=clockTab;
            document.getElementById('liquid-glass-clock-preview').hidden=!clockTab;
            syncControls();sync();
        }
        tabs.forEach((tab,i)=>{
            bind(tab,'click',()=>select(i));
            bind(tab,'keydown',event=>{
                if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
                event.preventDefault();
                const index=event.key==='Home'?0:event.key==='End'?1:1-i;
                tabs[index].focus();select(index);
            });
        });
    }
    function paint(){
        frame=null;if(!eligible())return;needsRainPaint=false;const startedAt=performance.now();passes++;
        const clockNodes=settingsScope
            ?(root.dataset.liquidPreviewClock==='true'?[document.getElementById('liquid-glass-clock-preview')]:[])
            :(prefs.clock?[...document.querySelectorAll(clockSelector)]:[]);
        const measured=measureContent(clockNodes),used=new Set();
        root.dataset.liquidGlass=String(prefs.enabled);root.dataset.liquidReduced=String(reduced());root.dataset.liquidClock=String(!settingsScope&&prefs.clock&&!reduced()&&maskSupported);
        if(prefs.enabled){
            for(const node of surfaces)surface(node,used,measured.get(node));
            if(!settingsScope)rainSurfaces(used);
        }
        for(const node of clockNodes)clock(node,used,measured.get(node));
        for(const entry of clocks.values())for(const glyph of [entry.loadingGlyph,entry.readyGlyph])if(glyph?.filterKey){used.add(glyph.filterKey);used.add('gloss-'+glyph.filterKey);}
        for(const [key,entry]of filters)if(!used.has(key)){entry.filter.remove();filters.delete(key);}
        for(const [node,entry]of clocks)if(!node.isConnected){clearClock(node,entry);entry.layer.remove();entry.clip?.remove();clocks.delete(node);}
        applyLighting();lastCost=performance.now()-startedAt;window.ADKDiagnostics?.workSample?.('liquid-glass.paint',startedAt,lastCost);
    }
    let needsLighting=false;
    function requestFrame(full,lighting=true){
        if(!eligible())return;
        needsPaint=needsPaint||full;
        needsLighting=needsLighting||lighting;
        if(frame!==null)return;
        frame=requestAnimationFrame(()=>{
            frame=null;
            if(!eligible())return;
            const relight=needsLighting;
            needsLighting=false;
            if(needsPaint){needsPaint=false;paint();return;}
            if(needsRainPaint){needsRainPaint=false;paintRainDrops();}
            if(relight)applyLighting();
        });
    }
    function queue(){requestFrame(true);}
    function syncPreviewMotion(){
        const running=started&&!stopped&&!window.ADKRuntime?.staged&&!window.ADKRuntime?.stopped&&!document.hidden&&!reduced()&&document.body.classList.contains('settings-open')&&document.getElementById('display-view')?.classList.contains('hidden')===false;
        const value=String(running);if(root.dataset.liquidPreviewMotion!==value)root.dataset.liquidPreviewMotion=value;
    }
    function refresh(){if(stopped)return;sync();}

    function paintRainDrops(){
        const before=performance.now();
        const used=new Set();rainSurfaces(used);
        for(const [key,entry]of filters)if(key.startsWith('window-drop:')&&!used.has(key)){entry.filter.remove();filters.delete(key);}
        const cost=performance.now()-before;rainPasses++;rainCostMs+=cost;rainMaxCostMs=Math.max(rainMaxCostMs,cost);
    }
    function refreshRainDrops(replaced=false){if(settingsScope||!prefs.enabled)return;needsRainPaint=true;requestFrame(false,replaced);}
    let paneLight=null,lastSampleAt=-Infinity;
    function acceptsLight(){
        if(!eligible()||settingsScope||reduced())return false;
        const now=performance.now();
        if(light&&now-lastSampleAt<250)return false;
        lastSampleAt=now;
        return true;
    }
    function applyLighting(){
        if(!eligible()||reduced())return;const source=(settingsScope?null:light)||{kind:'ambient',x:innerWidth*.25,y:innerHeight*.06,strength:.12,color:'rgb(235 244 255)',environment:core.environment()};
        if(!settingsScope&&rainDrops.size&&prefs.enabled){
            // Distant incident light is shared across the pane. No per-drop
            // geometry reads or extra light-update loop are needed.
            const pane=rainDrops.values().next().value?.parentElement;
            const reflection=core.lightAt({x:0,y:0,width:innerWidth,height:innerHeight},source);
            const offsetX=reflection.focusX-50,offsetY=reflection.focusY-50;
            if(paneLight?.offsetX!==offsetX||paneLight.offsetY!==offsetY||paneLight.shine!==reflection.shine||paneLight.color!==source.color){
                paneLight={offsetX,offsetY,shine:reflection.shine,color:source.color||'rgb(235 244 255)'};
            }
            if(pane)for(const [key,value]of Object.entries({
                '--lg-rain-shine-x':(50+offsetX).toFixed(1)+'%','--lg-rain-shine-y':(50+offsetY).toFixed(1)+'%',
                '--lg-rain-rim-x':(50-offsetX*.55).toFixed(1)+'%','--lg-rain-rim-y':(50-offsetY*.55).toFixed(1)+'%',
                '--lg-rain-light':paneLight.color,'--lg-rain-shine':reflection.shine.toFixed(2)
            }))if(pane.style.getPropertyValue(key)!==value)pane.style.setProperty(key,value);
        }
        for(const node of [...surfaces,...[...clocks.values()].filter(e=>!e.layer.hidden).map(e=>e.layer)]){
            const rect=geometry.get(node);if(!rect)continue;const values=core.lightAt(rect,source),previous=Number.parseFloat(node.style.getPropertyValue('--lg-light-angle'));if(Number.isFinite(previous))values.angle=core.unwrapAngle(previous,values.angle);
            for(const [key,value]of Object.entries({'--lg-tint':node.matches('.info-card')&&node.style.backgroundColor?'color-mix(in srgb,'+(source.environment?.tint||core.environment().tint)+' 80%,'+node.style.backgroundColor+' 20%)':source.environment?.tint||core.environment().tint,'--lg-ink':source.environment?.ink||'#fff','--lg-light-color':source.color||'#fff','--lg-light-angle':values.angle.toFixed(1)+'deg','--lg-light-x':values.focusX.toFixed(1)+'%','--lg-light-y':values.focusY.toFixed(1)+'%','--lg-rim-x':values.rimX.toFixed(1)+'%','--lg-rim-y':values.rimY.toFixed(1)+'%','--lg-shine':values.shine.toFixed(2),'--lg-glint':values.glint.toFixed(3)}))if(node.style.getPropertyValue(key)!==value)node.style.setProperty(key,value);
        }
        if(svg&&svg.style.getPropertyValue('--lg-light-color')!==source.color)svg.style.setProperty('--lg-light-color',source.color||'#fff');
        const clockTints=new Map();
        for(const [node,entry]of clocks){
            const rect=geometry.get(entry.layer);if(!rect||entry.layer.hidden)continue;
            const group=node.closest?.('#simple-weather-clock,#weather-modern-clock,#default-clock-widget,.aux-clock')||node;
            const base=source.backgroundSky||source.skyColor,background=settingsScope?null:window.ADKWeatherAtmosphere?.sampleBackground(base,(rect.y+rect.height/2)/innerHeight)??base;
            entry.tintGroup=group;clockTints.set(group,Math.max(clockTints.get(group)||0,core.clockTintMix(background)));
        }
        for(const entry of clocks.values()){
            const rect=geometry.get(entry.layer),filter=filters.get('gloss-'+(entry.opticalKey||entry.key));if(!rect||entry.layer.hidden)continue;
            const darken=(Math.round((clockTints.get(entry.tintGroup)||0)*100)/100).toFixed(2);
            if(entry.darken!==darken){entry.layer.style.setProperty('--lg-clock-darken',darken);entry.darken=darken;}
            if(!filter)continue;
            // The sun is a distant light: keep its direction, not its arbitrary
            // screen distance, so small glyphs catch the same reflection as large ones.
            const reflection=core.lightAt(rect,source),reach=Math.max(180,Math.hypot(rect.width,rect.height)*1.6);
            animateNumber(filter,filter.point,'x',rect.width/2+reflection.directionX*reach);
            animateNumber(filter,filter.point,'y',rect.height/2+reflection.directionY*reach);
            animateNumber(filter,filter.point,'z',Math.max(reach*.32,reflection.directionZ*reach));
            animateNumber(filter,filter.shine,'specularConstant',.08+.72*reflection.shine);
        }
        lightUpdates++;
    }
    function setLight(value){
        if(!eligible()||settingsScope||reduced()||!value||!Number.isFinite(value.x)||!Number.isFinite(value.y)||!Number.isFinite(value.strength))return;
        // Discard throttled samples before allocating colours or normalizing
        // the environment; the existing update cadence and light are unchanged.
        const now=performance.now();if(light&&now-lastLightAt<250)return;
        const backgroundSky=Array.isArray(value.environment?.sky)&&value.environment.sky.length===3&&value.environment.sky.every(Number.isFinite)?value.environment.sky.map(v=>Math.round(v)):null,backdropRevision=typeof window!=='undefined'?window.ADKWeatherAtmosphere?.backdropRevision()??0:0;
        const next={kind:value.kind,depth:Math.round(value.depth||0),x:Math.round(value.x/6)*6,y:Math.round(value.y/6)*6,strength:Math.round(value.strength*20)/20,color:'rgb('+(Array.isArray(value.color)&&value.color.length===3&&value.color.every(Number.isFinite)?value.color:[235,244,255]).map(v=>Math.max(0,Math.min(255,Math.round(v/4)*4))).join(' ')+')',environment:core.environment(value.environment),backgroundSky,backdropRevision,skyColor:Array.isArray(value.skyColor)&&value.skyColor.length===3&&value.skyColor.every(Number.isFinite)?value.skyColor.map(v=>Math.round(v)):null};
        if(light&&next.kind===light.kind&&next.depth===light.depth&&next.x===light.x&&next.y===light.y&&next.strength===light.strength&&next.color===light.color&&next.environment.tint===light.environment.tint&&next.environment.ink===light.environment.ink&&
            next.backdropRevision===light.backdropRevision&&(next.backgroundSky?.join(',')===light.backgroundSky?.join(','))&&
            (next.skyColor===light.skyColor||next.skyColor&&light.skyColor&&next.skyColor[0]===light.skyColor[0]&&next.skyColor[1]===light.skyColor[1]&&next.skyColor[2]===light.skyColor[2]))return;
        light=next;lastLightAt=now;requestFrame(false);
    }
    function observeContent(){
        content?.disconnect();surfaces.clear();const nextResizeNodes=new Set();
        if(prefs.enabled)for(const node of document.querySelectorAll(settingsScope?'#service-status,#liquid-glass-preview':surfaceSelector)){surfaces.add(node);nextResizeNodes.add(node);}
        if(settingsScope&&prefs.clock){
            const preview=document.getElementById('liquid-glass-clock-preview');
            if(preview)nextResizeNodes.add(preview);
        }
        for(const node of settingsScope||!prefs.clock?[]:document.querySelectorAll(clockSelector)){nextResizeNodes.add(node);content?.observe(node,{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:['style','class','hidden']});const owner=node.closest('#simple-weather-clock,#weather-modern-clock,#default-clock-widget,.aux-clock');if(owner)content?.observe(owner,{attributes:true,attributeFilter:['style','class']});const screen=node.closest('.screen');if(screen)content?.observe(screen,{attributes:true,attributeFilter:['style','class']});}
        for(const node of resizeNodes)if(!nextResizeNodes.has(node)){resize?.unobserve(node);resizeNodes.delete(node);}
        for(const node of nextResizeNodes)if(!resizeNodes.has(node)){resize?.observe(node);resizeNodes.add(node);}
        if(settingsScope||!prefs.enabled)return;
        const pills=document.getElementById('simple-schedule-pills');if(pills)content?.observe(pills,{childList:true,subtree:true});
        const bottom=document.getElementById('dynamic-bottom-bar');if(bottom)content?.observe(bottom,{attributes:true,attributeFilter:['class'],childList:true});
        content?.observe(document.getElementById('transit-info'),{attributes:true,attributeFilter:['hidden']});
    }
    function setRainDrops(nodes){
        const next=Array.isArray(nodes)?nodes.slice(0,18):[];
        if(next.length===rainDrops.size&&next.every(node=>rainDrops.has(node)))return;
        for(const node of rainDrops)if(!next.includes(node)){node.style.removeProperty('--lg-optics');geometry.delete(node);}
        rainDrops.clear();for(const node of next)rainDrops.add(node);
        if(!rainDrops.size)for(const [key,entry]of filters)if(key.startsWith('window-drop:')){entry.filter.remove();filters.delete(key);}
        refreshRainDrops(true);
    }
    let observedGroups='';
    function sync(){
        if(stopped||!started)return;syncPreviewMotion();
        const enabled=eligible(),nextScope=document.body.classList.contains('settings-open');
        const preview=enabled&&nextScope&&clockTab&&prefs.clock&&root.dataset.liquidPreviewMotion==='true'&&maskSupported;
        root.dataset.liquidPreviewClock=String(preview);
        root.dataset.liquidGlass=String(enabled&&prefs.enabled);root.dataset.liquidReduced=String(reduced());
        if(enabled){
            const showClock=prefs.clock&&!reduced()&&maskSupported&&(!nextScope||preview);
            if(!showClock||settingsScope!==nextScope||!workerClocks())stopClockWorker();
            if(nextScope||!showClock)root.dataset.liquidClock='false';
            for(const [node,entry]of clocks){
                if(!showClock||preview!==(node.id==='liquid-glass-clock-preview'))clearClock(node,entry);
            }
            const groups=String(prefs.enabled)+':'+prefs.clock;
            if(!active||settingsScope!==nextScope||groups!==observedGroups){
                for(const node of [...surfaces,...rainDrops])node.style.removeProperty('--lg-optics');
                settingsScope=nextScope;observedGroups=groups;observeContent();
            }
            active=true;queue();
        }
        else{active=false;stopClockWorker();resize?.disconnect();resizeNodes.clear();content?.disconnect();if(frame!==null)cancelAnimationFrame(frame);frame=null;root.dataset.liquidClock='false';for(const [node,entry]of clocks)clearClock(node,entry);for(const node of [...surfaces,...rainDrops])node.style.removeProperty('--lg-optics');}
    }
    function start(){
        if(started||stopped||window.ADKRuntime?.staged)return;started=true;syncControls();
        resize=window.ResizeObserver?new ResizeObserver(resized):null;
        const pill=document.getElementById('dynamic-bottom-bar');for(const event of ['transitionrun','transitionend','transitioncancel'])bind(pill,event,pillTransition);
        content=new MutationObserver(records=>{if(records.some(r=>r.type==='childList'&&r.target.closest?.('#simple-schedule-pills')&&[...r.addedNodes].some(n=>n.nodeType===1)))observeContent();queue();});
        watcher=new MutationObserver(sync);watcher.observe(root,{attributes:true,attributeFilter:['data-theme','data-weather-design','data-transit-layout']});watcher.observe(document.body,{attributes:true,attributeFilter:['class']});
        setupTabs();bindGroup('liquid-glass-');
        bind(document.fonts,'loadingdone',queue);document.fonts?.ready.then(()=>{if(!stopped)queue();});sync();
    }
    function stop(){if(stopped)return;stopped=true;stopClockWorker();resizeNodes.clear();active=false;if(frame!==null)cancelAnimationFrame(frame);frame=null;resize?.disconnect();content?.disconnect();watcher?.disconnect();for(const [target,type,handler]of listeners)target.removeEventListener(type,handler);for(const [node,entry]of clocks){clearClock(node,entry);entry.layer.remove();}for(const node of surfaces){node.style.removeProperty('--lg-optics');node.style.removeProperty('--lg-cover');node.style.removeProperty('--lg-caustic-mask');}rainDrops.clear();pillMotion.clear();document.getElementById('dynamic-bottom-bar')?.removeAttribute('data-lg-resizing');clocks.clear();surfaces.clear();filters.clear();opticalImages.clear();svg?.remove();defs=svg=null;root.dataset.liquidGlass='false';root.dataset.liquidClock='false';root.dataset.liquidPreviewMotion='false';}
    bind(window,'load',start);bind(window,'standby-stage-activated',start);bind(window,'standby-runtime-stop',stop);bind(window,'pagehide',stop);bind(window,'resize',queue);bind(window,'info-cards-updated',()=>{if(eligible()){observeContent();queue();}});bind(window,'fullscreenchange',queue);bind(document,'visibilitychange',sync);bind(window,'standby-settings-visibility-change',sync);
    bind(window,'storage',event=>{if(event.key===KEY||event.key===null){prefs=read();if(editStart)editStart=prefs;syncControls();sync();}});
    for(const media of [motion,transparency,contrast,moreContrast])bind(media,'change',sync);
    window.ADKLiquidGlass=Object.freeze({refresh,beginClockEdit,finishClockEdit,setWeatherLoad,acceptsLight,setLight,paneLight:()=>active&&prefs.enabled&&!settingsScope?paneLight:null,setRainDrops,refreshRainDrops,snapshot:()=>({active,stopped,scope:settingsScope?'settings-popup':'dashboard',reduced:reduced(),backend:svgBackdrops?'svg-backdrop':'css-backdrop',preferences:{...prefs,clockGlass:{...prefs.clockGlass}},surfaces:surfaces.size,rainDrops:rainDrops.size,limitReflections,rainPasses,rainMeanCostMs:rainPasses?rainCostMs/rainPasses:0,rainMaxCostMs,cachedMaps:opticalImages.size,filters:filters.size,refractionFilters:[...filters.values()].filter(e=>e.bend).length,chromaticFilters:[...filters.values()].filter(e=>e.bends?.length===3).length,specularFilters:[...filters.values()].filter(e=>e.point).length,clocks:[...clocks.values()].filter(e=>!e.layer.hidden).length,pendingFrame:frame!==null,light:light?{...light}:null,lightUpdates,clockWorker:!!clockWorker,clockWorkerBusy:!!clockWorkerBusy,clockJobs:clockJobs.size,clockWorkerJobs,clockWorkerFailed,mapsBuilt,masksBuilt,passes,lastCostMs:lastCost})});
    if(document.readyState==='complete')start();
})();
