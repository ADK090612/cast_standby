(() => {
    'use strict';
    const core=window.ADKLiquidGlassCore;if(!core)return;
    const KEY='dashboardLiquidGlassV1',root=document.documentElement,NS='http://www.w3.org/2000/svg';
    const surfaceSelector='#simple-schedule-pills .simple-schedule-pill,#dynamic-bottom-bar,#simple-meal,#transit-info,#meal-screen .glass-card,#clock-quick-edit-btn,#fullscreen-btn,#info-card-layer .info-card';
    const clockSelector='#current-time,#current-date,#simple-weather-time,#simple-weather-date,#weather-modern-time,#weather-modern-seconds,#weather-modern-date,.aux-time,.aux-date';
    const motion=matchMedia('(prefers-reduced-motion: reduce)'),transparency=matchMedia('(prefers-reduced-transparency: reduce)'),contrast=matchMedia('(forced-colors: active)'),moreContrast=matchMedia('(prefers-contrast: more)');
    const svgBackdrops=/Chrome\//.test(navigator.userAgent)&&CSS.supports('backdrop-filter','url("#adk-lg-probe")');
    const maskSupported=CSS.supports('mask-image','linear-gradient(black,black)')||CSS.supports('-webkit-mask-image','linear-gradient(black,black)');
    let prefs=read(),stopped=false,started=false,frame=null,active=false,sequence=0,svg=null,defs=null,resize=null,content=null,watcher=null;
    let mapsBuilt=0,masksBuilt=0,passes=0,lastCost=0,needsPaint=false,needsRainPaint=false,lightUpdates=0,lastLightAt=0,light=null,rainPasses=0,rainCostMs=0,rainMaxCostMs=0;
    const geometry=new WeakMap(),surfaceEntries=new WeakMap();
    const surfaces=new Set(),rainDrops=new Set(),clocks=new Map(),filters=new Map(),listeners=[],pillMotion=new Map(),opticalImages=new Map();
    const geometryTransitions=new Set(['width','height','min-width','max-width','max-height','padding-left','padding-right','padding-top','padding-bottom','margin-left','margin-right','gap','column-gap','row-gap','flex-basis']);
    function read(){try{return core.preferences(JSON.parse(localStorage.getItem(KEY)||'{}'));}catch{return core.preferences();}}
    function reduced(){return document.body.classList.contains('low-performance-mode')||motion.matches||transparency.matches||contrast.matches||moreContrast.matches;}
    function eligible(){return started&&!stopped&&!window.ADKRuntime?.stopped&&!window.ADKRuntime?.staged&&!document.hidden&&prefs.enabled&&root.dataset.theme==='weather'&&!document.body.classList.contains('settings-open');}
    const bind=(target,event,handler)=>{if(target){target.addEventListener(event,handler);listeners.push([target,event,handler]);}};
    const attr=(node,name,value)=>{if(node.getAttribute(name)!==String(value))node.setAttribute(name,String(value));};
    function svgNode(tag,values={}){const node=document.createElementNS(NS,tag);for(const [key,value]of Object.entries(values))node.setAttribute(key,value);return node;}
    function definitions(){if(defs)return;svg=svgNode('svg',{'aria-hidden':'true',focusable:'false',class:'adk-lg-definitions'});defs=svgNode('defs');svg.append(defs);document.body.append(svg);}
    function tuneFilter(entry,scale,dispersion=entry.dispersion||1){
        const index=entry.water?1.333:1.333+.187*prefs.distortion/100;if(entry.scale===scale&&entry.index===index&&entry.dispersion===dispersion)return;
        const spectrum=core.spectralRefraction(scale,index),centre=spectrum.scales[1],scales=spectrum.scales.map(value=>centre+(value-centre)*dispersion);
        // Clock and notification lenses keep wavelength samples at small sizes.
        // Other surfaces coalesce subpixel dispersion to reduce work.
        const chromatic=entry.glyph||dispersion>1?scales[2]>scales[0]:entry.area>4096&&(scales[2]-scales[0])*.44>=.25;
        if(chromatic&&!entry.channels){
            const red=svgNode('feDisplacementMap',{in:'SourceGraphic',in2:'normal',xChannelSelector:'R',yChannelSelector:'G',result:'red'}),blue=svgNode('feDisplacementMap',{in:'SourceGraphic',in2:'normal',xChannelSelector:'R',yChannelSelector:'G',result:'blue'});
            const matrices=['1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0','0 0 0 0 0 0 1 0 0 0 0 0 0 0 0 0 0 0 1 0','0 0 0 0 0 0 0 0 0 0 0 0 1 0 0 0 0 0 1 0'];
            entry.red=red;entry.blue=blue;entry.channels=[red,blue,...['red','green','blue'].map((channel,i)=>svgNode('feColorMatrix',{in:channel,type:'matrix',values:matrices[i],result:'channel-'+i})),svgNode('feComposite',{in:'channel-0',in2:'channel-1',operator:'arithmetic',k2:1,k3:1,result:'red-green'}),svgNode('feComposite',{in:'red-green',in2:'channel-2',operator:'arithmetic',k2:1,k3:1})];
        }
        if(chromatic!==entry.chromatic){if(chromatic)entry.filter.append(...entry.channels);else entry.channels?.forEach(node=>node.remove());entry.chromatic=chromatic;entry.bends=chromatic?[entry.red,entry.bend,entry.blue]:[entry.bend];}
        const values=chromatic?scales:[scales[1]];
        entry.bends.forEach((bend,i)=>attr(bend,'scale',values[i].toFixed(4)));entry.scale=scale;entry.index=index;entry.dispersion=dispersion;
    }
    function makeFilter(key,w,h,image,scale,dispersion=key.startsWith('clock-')?12:1){
        definitions();let entry=filters.get(key);
        if(!entry){
            const id='adk-lg-'+(++sequence),filter=svgNode('filter',{id,x:'0%',y:'0%',width:'100%',height:'100%','color-interpolation-filters':'sRGB',filterUnits:'objectBoundingBox',primitiveUnits:'userSpaceOnUse'});
            const source=svgNode('feImage',{x:0,y:0,width:w,height:h,preserveAspectRatio:'none',href:image,result:'normal'}),bend=svgNode('feDisplacementMap',{in:'SourceGraphic',in2:'normal',scale,xChannelSelector:'R',yChannelSelector:'G',result:'green'});
            filter.append(source,bend);
            defs.append(filter);entry={id,filter,source,bend,bends:[bend],area:w*h,glyph:key.startsWith('clock-'),water:key.startsWith('window-drop:'),chromatic:false,width:w,height:h,image};filters.set(key,entry);
        }else{
            if(entry.width!==w){attr(entry.source,'width',w);entry.width=w;}
            if(entry.height!==h){attr(entry.source,'height',h);entry.height=h;}
            if(entry.image!==image){attr(entry.source,'href',image);entry.image=image;}
        }
        tuneFilter(entry,scale,dispersion);
        return entry;
    }
    function specularFilter(entry,w,h){
        const key='gloss-'+entry.key;definitions();let filter=filters.get(key);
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
        canvas.width=canvas.height=0;mapsBuilt++;const result={normal,caustic};opticalImages.set(key,result);if(opticalImages.size>16)opticalImages.delete(opticalImages.keys().next().value);return result;
    }
    function visible(node){
        geometry.delete(node);if(!node||node.hidden||!node.offsetWidth||!node.offsetHeight)return false;
        if(node.checkVisibility){if(!node.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}))return false;}
        else for(let parent=node;parent;parent=parent.parentElement){const s=getComputedStyle(parent);if(s.display==='none'||s.visibility==='hidden'||Number(s.opacity)<=.03)return false;}
        const style=getComputedStyle(node),r=node.getBoundingClientRect(),shown=style.display!=='none'&&style.visibility!=='hidden'&&Number(style.opacity)>.03&&r.bottom>0&&r.top<innerHeight&&r.right>0&&r.left<innerWidth;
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
    function surface(node,used){
        if(!visible(node)||node.closest('#settings-modal')){node.style.removeProperty('--lg-optics');return;}
        const box=node.matches('#simple-meal,#transit-info,#meal-screen .glass-card'),kind=node.matches('#simple-meal,#transit-info,#meal-screen .glass-card,.info-card')?'card':'pill',main=box||!node.closest('#meal-screen'),rect=geometry.get(node);
        const m=main?(box?core.panelMaterial(prefs,rect.width,rect.height,reduced()):core.clearMaterial(prefs,kind,reduced())):core.material(prefs,kind,reduced());
        node.style.setProperty('--lg-cover',String(m.cover));
        let optics='blur('+m.blur+'px) saturate('+(main?'1.18':'1.14')+')';
        const moving=node.hasAttribute('data-lg-resizing')&&surfaceEntries.get(node);
        if(moving){used.add(moving.key);node.style.setProperty('--lg-optics','url("#'+moving.entry.id+'") '+optics);return;}
        if(svgBackdrops&&!reduced()&&prefs.distortion>0&&used.size<12&&!node.hasAttribute('data-lg-resizing')){
            const signal=node.matches('#simple-schedule-pills .simple-schedule-pill,#dynamic-bottom-bar'),dispersion=signal?3:1;
            const w=Math.round(node.offsetWidth),h=Math.round(node.offsetHeight),r=Math.min(parseFloat(getComputedStyle(node).borderTopLeftRadius)||20,w/2,h/2),key=(main?'bezel:':'')+(signal?'signal:':'')+w+':'+h+':'+r,scale=Math.min(m.scale,Math.min(w,h)*.7);
            let entry=filters.get(key);if(!entry){const maps=normalImage(w,h,r,main);entry=makeFilter(key,w,h,maps.normal,scale,dispersion);entry.caustic=maps.caustic;}else tuneFilter(entry,scale,dispersion);
            surfaceEntries.set(node,{key,entry});
            if(entry.caustic){const mask='url("'+entry.caustic+'")';if(node.style.getPropertyValue('--lg-caustic-mask')!==mask)node.style.setProperty('--lg-caustic-mask',mask);}
            used.add(key);optics='url("#'+entry.id+'") '+optics;
        }
        node.style.setProperty('--lg-optics',optics);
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
    function clearClock(node,entry){node.removeAttribute('data-lg-clock-source');if(entry){entry.layer.hidden=true;geometry.delete(entry.layer);entry.signature='';}}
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
    function clock(node,used){
        let entry=clocks.get(node);
        if(!prefs.clock||reduced()||!maskSupported||!visible(node)){clearClock(node,entry);return;}
        const text=node.textContent.trim(),isDate=node.id.includes('date')||node.classList?.contains('aux-date')===true;if(!text||text.length>80){clearClock(node,entry);return;}
        const style=getComputedStyle(node),range=document.createRange();range.selectNodeContents(node);const rect=range.getBoundingClientRect();
        if(!rect.width||!rect.height||rect.width>2000||rect.height>700){clearClock(node,entry);return;}
        if(!entry){const layer=document.createElement('div'),fill=document.createElement('div'),specular=document.createElement('div');layer.className='adk-lg-clock';layer.setAttribute('aria-hidden','true');fill.className='adk-lg-clock-fill';specular.className='adk-lg-clock-specular';layer.append(fill,specular);document.body.append(layer);entry={layer,fill,specular,signature:'',key:'clock-'+(node.id||(node.closest('.aux-clock')?.id||'aux')+'-'+(isDate?'date':'time'))};clocks.set(node,entry);}
        const pad=3,w=Math.ceil(rect.width)+pad*2,h=Math.ceil(rect.height)+pad*2,pixelRatio=Math.min(2,devicePixelRatio||1,Math.sqrt(524288/(w*h)));
        const signature=[text,w,h,style.fontFamily,style.fontSize,style.fontWeight,style.fontStyle,style.letterSpacing,pixelRatio,svgBackdrops&&prefs.distortion>0].join('|');
        const fontSize=parseFloat(style.fontSize);
        if(entry.materialPrefs!==prefs||entry.materialSize!==fontSize||entry.materialDate!==isDate){entry.material=core.glyphMaterial(prefs,fontSize,isDate);entry.materialPrefs=prefs;entry.materialSize=fontSize;entry.materialDate=isDate;}
        const m=entry.material;entry.volumeDepth=Math.max(1.2,Math.min(12,fontSize*.095));
        if(signature!==entry.signature){
            const canvas=document.createElement('canvas');canvas.width=Math.ceil(w*pixelRatio);canvas.height=Math.ceil(h*pixelRatio);const ctx=canvas.getContext('2d');ctx.scale(pixelRatio,pixelRatio);
            ctx.font=style.fontStyle+' '+style.fontWeight+' '+style.fontSize+' '+style.fontFamily;if('letterSpacing' in ctx)ctx.letterSpacing=/^-?[\d.]+px$/.test(style.letterSpacing)?style.letterSpacing:'0px';
            const metrics=ctx.measureText(text),ascent=metrics.fontBoundingBoxAscent||parseFloat(style.fontSize)*.9,descent=metrics.fontBoundingBoxDescent||parseFloat(style.fontSize)*.25;
            ctx.scale(rect.width/Math.max(1,metrics.width),rect.height/(ascent+descent));const sx=rect.width/Math.max(1,metrics.width),sy=rect.height/(ascent+descent),x=pad/sx,y=pad/sy+ascent;
            // Keep the visible boundary vector-based at every size/font/DPR. The
            // bounded bitmap is only the cached optical normal/height field.
            glyphClip(entry,text,style,sx,sy,ascent,pad);
            ctx.fillStyle='#fff';ctx.fillText(text,x,y);entry.mask=canvas.toDataURL();
            if(svgBackdrops&&prefs.distortion>0){const volume=glyphNormals(canvas,w,h);entry.normal=volume.normal;entry.heightMask=volume.height;mapsBuilt++;}
            canvas.width=canvas.height=0;entry.signature=signature;masksBuilt++;
        }
        let optics='blur(.45px) saturate(1.12)';if(svgBackdrops&&prefs.distortion>0){if(!entry.normal){entry.signature='';queue();return;}const filter=makeFilter(entry.key,w,h,entry.normal,m.scale);used.add(entry.key);optics='url("#'+filter.id+'") '+optics;}
        if(entry.optics!==optics){entry.fill.style.setProperty('--lg-clock-optics',optics);entry.optics=optics;}
        const owner=node.closest('#simple-weather-clock,#weather-modern-clock,#default-clock-widget,.aux-clock'),tint=owner?.dataset.lgColorMode==='auto'?'var(--lg-ink,#fff)':node.style.getPropertyValue('color')||'#ffffff';
        // Clock opacity affects only the coloured/frosted face. Applying opacity
        // to the lens host would also fade the live refraction and dispersion.
        const opacity=Number(getComputedStyle(owner||node).opacity),cover=m.cover*(Number.isFinite(opacity)?Math.max(0,Math.min(1,opacity)):1);
        if(entry.tint!==tint){entry.fill.style.setProperty('--lg-clock-tint',tint);entry.tint=tint;}
        if(entry.cover!==cover){entry.fill.style.setProperty('--lg-clock-cover',String(cover));entry.cover=cover;}
        if(entry.left!==rect.left||entry.top!==rect.top||entry.width!==w||entry.height!==h){
            Object.assign(entry.layer.style,{left:rect.left-pad+'px',top:rect.top-pad+'px',width:w+'px',height:h+'px',opacity:'1'});
            entry.left=rect.left;entry.top=rect.top;entry.width=w;entry.height=h;
        }
        if(svgBackdrops&&w*h<=360000){const gloss=specularFilter(entry,w,h);used.add(gloss.key);if(entry.glossId!==gloss.id){entry.specular.style.filter='url("#'+gloss.id+'")';entry.glossId=gloss.id;}if(entry.specular.hidden)entry.specular.hidden=false;}else if(!entry.specular.hidden)entry.specular.hidden=true;
        geometry.set(entry.layer,rect);if(entry.layer.hidden)entry.layer.hidden=false;if(!node.hasAttribute('data-lg-clock-source'))node.setAttribute('data-lg-clock-source','');
    }
    function syncControls(){for(const [id,key]of [['liquid-glass-enabled','enabled'],['liquid-glass-clock','clock']]){const node=document.getElementById(id);if(node)node.checked=prefs[key];}for(const key of ['transparency','distortion']){const input=document.getElementById('liquid-glass-'+key),out=document.getElementById('liquid-glass-'+key+'-value');if(input)input.value=prefs[key];if(out)out.textContent=prefs[key]+'%';}}
    function paint(){
        frame=null;if(!eligible())return;needsRainPaint=false;const startedAt=performance.now();passes++;
        const used=new Set();root.dataset.liquidGlass='true';root.dataset.liquidReduced=String(reduced());root.dataset.liquidClock=String(prefs.clock&&!reduced()&&maskSupported);
        for(const node of surfaces)surface(node,used);
        rainSurfaces(used);
        for(const node of document.querySelectorAll(clockSelector))clock(node,used);
        for(const [key,entry]of filters)if(!used.has(key)){entry.filter.remove();filters.delete(key);}
        for(const [node,entry]of clocks)if(!node.isConnected){entry.layer.remove();entry.clip?.remove();clocks.delete(node);}
        applyLighting();lastCost=performance.now()-startedAt;
    }
    function requestFrame(full){
        if(!eligible())return;needsPaint=needsPaint||full;
        if(frame===null)frame=requestAnimationFrame(()=>{frame=null;if(!eligible())return;if(needsPaint){needsPaint=false;paint();}else{if(needsRainPaint){needsRainPaint=false;paintRainDrops();}applyLighting();}});
    }
    function queue(){requestFrame(true);}
    function paintRainDrops(){
        const before=performance.now();
        const used=new Set();rainSurfaces(used);
        for(const [key,entry]of filters)if(key.startsWith('window-drop:')&&!used.has(key)){entry.filter.remove();filters.delete(key);}
        const cost=performance.now()-before;rainPasses++;rainCostMs+=cost;rainMaxCostMs=Math.max(rainMaxCostMs,cost);
    }
    function refreshRainDrops(){needsRainPaint=true;requestFrame(false);}
    function applyLighting(){
        if(!eligible()||reduced())return;const source=light||{kind:'ambient',x:innerWidth*.25,y:innerHeight*.06,strength:.12,color:'rgb(235 244 255)',environment:core.environment()};
        if(rainDrops.size){
            // Distant incident light is shared across the pane. No per-drop
            // geometry reads or extra light-update loop are needed.
            const pane=rainDrops.values().next().value?.parentElement,dx=source.x-innerWidth*.5,dy=source.y-innerHeight*.5,length=Math.hypot(dx,dy)||1,nx=dx/length,ny=dy/length;
            if(pane)for(const [key,value]of Object.entries({'--lg-rain-shine-x':(50+nx*22).toFixed(1)+'%','--lg-rain-shine-y':(50+ny*22).toFixed(1)+'%','--lg-rain-rim-x':(50-nx*14).toFixed(1)+'%','--lg-rain-rim-y':(50-ny*14).toFixed(1)+'%','--lg-rain-light':source.color||'#fff'}))if(pane.style.getPropertyValue(key)!==value)pane.style.setProperty(key,value);
        }
        for(const node of [...surfaces,...rainDrops,...[...clocks.values()].filter(e=>!e.layer.hidden).map(e=>e.layer)]){
            const rect=geometry.get(node);if(!rect)continue;const values=core.lightAt(rect,source),previous=Number.parseFloat(node.style.getPropertyValue('--lg-light-angle'));if(Number.isFinite(previous))values.angle=core.unwrapAngle(previous,values.angle);
            for(const [key,value]of Object.entries({'--lg-tint':node.matches('.info-card')&&node.style.backgroundColor?'color-mix(in srgb,'+(source.environment?.tint||core.environment().tint)+' 80%,'+node.style.backgroundColor+' 20%)':source.environment?.tint||core.environment().tint,'--lg-ink':source.environment?.ink||'#fff','--lg-light-color':source.color||'#fff','--lg-light-angle':values.angle.toFixed(1)+'deg','--lg-light-x':values.focusX.toFixed(1)+'%','--lg-light-y':values.focusY.toFixed(1)+'%','--lg-shine-x':values.shadowX.toFixed(2)+'px','--lg-shine-y':values.shadowY.toFixed(2)+'px','--lg-shine':values.shine.toFixed(2),'--lg-glint':values.glint.toFixed(3)}))if(node.style.getPropertyValue(key)!==value)node.style.setProperty(key,value);
        }
        if(svg&&svg.style.getPropertyValue('--lg-light-color')!==source.color)svg.style.setProperty('--lg-light-color',source.color||'#fff');
        const clockTints=new Map();
        for(const [node,entry]of clocks){
            const rect=geometry.get(entry.layer);if(!rect||entry.layer.hidden)continue;
            const group=node.closest?.('#simple-weather-clock,#weather-modern-clock,#default-clock-widget,.aux-clock')||node;
            const base=source.backgroundSky||source.skyColor,background=window.ADKWeatherAtmosphere?.sampleBackground(base,(rect.y+rect.height/2)/innerHeight)??base;
            entry.tintGroup=group;clockTints.set(group,Math.max(clockTints.get(group)||0,core.clockTintMix(background)));
        }
        for(const entry of clocks.values()){
            const rect=geometry.get(entry.layer),filter=filters.get('gloss-'+entry.key);if(!rect||entry.layer.hidden)continue;
            const darken=(Math.round((clockTints.get(entry.tintGroup)||0)*100)/100).toFixed(2);
            if(entry.darken!==darken){entry.layer.style.setProperty('--lg-clock-darken',darken);entry.darken=darken;}
            if(!filter)continue;
            // The sun is a distant light: keep its direction, not its arbitrary
            // screen distance, so small glyphs catch the same reflection as large ones.
            const dx=source.x-(rect.x+rect.width/2),dy=source.y-(rect.y+rect.height/2),distance=Math.hypot(dx,dy)||1,reach=Math.max(64,Math.hypot(rect.width,rect.height)*.65);
            animateNumber(filter,filter.point,'x',rect.width/2+dx/distance*reach);animateNumber(filter,filter.point,'y',rect.height/2+dy/distance*reach);animateNumber(filter,filter.point,'z',Math.max(180,Math.hypot(rect.width,rect.height)*1.3));animateNumber(filter,filter.shine,'specularConstant',.24+.42*Math.max(0,Math.min(1,source.strength)));
        }
        lightUpdates++;
    }
    function setLight(value){
        if(!eligible()||reduced()||!value||!Number.isFinite(value.x)||!Number.isFinite(value.y)||!Number.isFinite(value.strength))return;
        // Discard throttled samples before allocating colours or normalizing
        // the environment; the existing update cadence and light are unchanged.
        const now=performance.now();if(light&&now-lastLightAt<250)return;
        const backgroundSky=Array.isArray(value.environment?.sky)&&value.environment.sky.length===3&&value.environment.sky.every(Number.isFinite)?value.environment.sky.map(v=>Math.round(v)):null,backdropRevision=typeof window!=='undefined'?window.ADKWeatherAtmosphere?.backdropRevision()??0:0;
        const next={kind:value.kind,x:Math.round(value.x/6)*6,y:Math.round(value.y/6)*6,strength:Math.round(value.strength*20)/20,color:'rgb('+(Array.isArray(value.color)&&value.color.length===3&&value.color.every(Number.isFinite)?value.color:[235,244,255]).map(v=>Math.max(0,Math.min(255,Math.round(v/4)*4))).join(' ')+')',environment:core.environment(value.environment),backgroundSky,backdropRevision,skyColor:Array.isArray(value.skyColor)&&value.skyColor.length===3&&value.skyColor.every(Number.isFinite)?value.skyColor.map(v=>Math.round(v)):null};
        if(light&&next.kind===light.kind&&next.x===light.x&&next.y===light.y&&next.strength===light.strength&&next.color===light.color&&next.environment.tint===light.environment.tint&&next.environment.ink===light.environment.ink&&
            next.backdropRevision===light.backdropRevision&&(next.backgroundSky?.join(',')===light.backgroundSky?.join(','))&&
            (next.skyColor===light.skyColor||next.skyColor&&light.skyColor&&next.skyColor[0]===light.skyColor[0]&&next.skyColor[1]===light.skyColor[1]&&next.skyColor[2]===light.skyColor[2]))return;
        light=next;lastLightAt=now;requestFrame(false);
    }
    function observeContent(){
        resize?.disconnect();content?.disconnect();surfaces.clear();
        for(const node of document.querySelectorAll(surfaceSelector)){surfaces.add(node);resize?.observe(node);}
        for(const node of document.querySelectorAll(clockSelector)){resize?.observe(node);content?.observe(node,{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:['style','class','hidden']});const owner=node.closest('#simple-weather-clock,#weather-modern-clock,#default-clock-widget,.aux-clock');if(owner)content?.observe(owner,{attributes:true,attributeFilter:['style','class']});const screen=node.closest('.screen');if(screen)content?.observe(screen,{attributes:true,attributeFilter:['style','class']});}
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
        refreshRainDrops();
    }
    function sync(){
        if(stopped||!started)return;const enabled=eligible();root.dataset.liquidGlass=String(enabled);root.dataset.liquidReduced=String(reduced());
        if(enabled){if(!active)observeContent();active=true;queue();}
        else{active=false;resize?.disconnect();content?.disconnect();if(frame!==null)cancelAnimationFrame(frame);frame=null;root.dataset.liquidClock='false';for(const [node,entry]of clocks)clearClock(node,entry);for(const node of [...surfaces,...rainDrops])node.style.removeProperty('--lg-optics');}
    }
    function changed(event){if(stopped)return;const node=event.target,key=node.id.replace('liquid-glass-','');prefs=core.preferences({...prefs,[key]:node.type==='checkbox'?node.checked:Number(node.value)});try{localStorage.setItem(KEY,JSON.stringify(prefs));}catch{}syncControls();sync();}
    function start(){
        if(started||stopped||window.ADKRuntime?.staged)return;started=true;syncControls();
        resize=window.ResizeObserver?new ResizeObserver(resized):null;
        const pill=document.getElementById('dynamic-bottom-bar');for(const event of ['transitionrun','transitionend','transitioncancel'])bind(pill,event,pillTransition);
        content=new MutationObserver(records=>{if(records.some(r=>r.type==='childList'&&r.target.closest?.('#simple-schedule-pills')&&[...r.addedNodes].some(n=>n.nodeType===1)))observeContent();queue();});
        watcher=new MutationObserver(sync);watcher.observe(root,{attributes:true,attributeFilter:['data-theme','data-weather-design','data-transit-layout']});watcher.observe(document.body,{attributes:true,attributeFilter:['class']});
        for(const id of ['liquid-glass-enabled','liquid-glass-clock','liquid-glass-transparency','liquid-glass-distortion'])bind(document.getElementById(id),'input',changed);
        bind(document.getElementById('liquid-glass-reset'),'click',()=>{prefs=core.preferences();try{localStorage.setItem(KEY,JSON.stringify(prefs));}catch{}syncControls();sync();});
        bind(document.fonts,'loadingdone',queue);document.fonts?.ready.then(()=>{if(!stopped)queue();});sync();
    }
    function stop(){if(stopped)return;stopped=true;active=false;if(frame!==null)cancelAnimationFrame(frame);frame=null;resize?.disconnect();content?.disconnect();watcher?.disconnect();for(const [target,type,handler]of listeners)target.removeEventListener(type,handler);for(const [node,entry]of clocks){clearClock(node,entry);entry.layer.remove();}for(const node of surfaces){node.style.removeProperty('--lg-optics');node.style.removeProperty('--lg-cover');node.style.removeProperty('--lg-caustic-mask');}rainDrops.clear();pillMotion.clear();document.getElementById('dynamic-bottom-bar')?.removeAttribute('data-lg-resizing');clocks.clear();surfaces.clear();filters.clear();opticalImages.clear();svg?.remove();defs=svg=null;root.dataset.liquidGlass='false';root.dataset.liquidClock='false';}
    bind(window,'load',start);bind(window,'standby-stage-activated',start);bind(window,'standby-runtime-stop',stop);bind(window,'pagehide',stop);bind(window,'resize',queue);bind(window,'info-cards-updated',()=>{if(eligible()){observeContent();queue();}});bind(window,'fullscreenchange',queue);bind(document,'visibilitychange',sync);bind(window,'standby-settings-visibility-change',sync);
    bind(window,'storage',event=>{if(event.key===KEY||event.key===null){prefs=read();syncControls();sync();}});
    for(const media of [motion,transparency,contrast,moreContrast])bind(media,'change',sync);
    window.ADKLiquidGlass=Object.freeze({refresh:queue,setLight,setRainDrops,refreshRainDrops,snapshot:()=>({active,stopped,reduced:reduced(),backend:svgBackdrops?'svg-backdrop':'css-backdrop',preferences:{...prefs},surfaces:surfaces.size,rainDrops:rainDrops.size,rainPasses,rainMeanCostMs:rainPasses?rainCostMs/rainPasses:0,rainMaxCostMs,cachedMaps:opticalImages.size,filters:filters.size,refractionFilters:[...filters.values()].filter(e=>e.bend).length,chromaticFilters:[...filters.values()].filter(e=>e.bends?.length===3).length,specularFilters:[...filters.values()].filter(e=>e.point).length,clocks:[...clocks.values()].filter(e=>!e.layer.hidden).length,pendingFrame:frame!==null,light:light?{...light}:null,lightUpdates,mapsBuilt,masksBuilt,passes,lastCostMs:lastCost})});
    if(document.readyState==='complete')start();
})();
