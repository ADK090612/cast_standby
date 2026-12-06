(() => {
    'use strict';
    const clamp=(value,min,max)=>Math.max(min,Math.min(max,value));
    function preferences(value={}) {
        const percent=(v,fallback)=>typeof v==='number'&&Number.isFinite(v)?Math.round(clamp(v,0,100)):fallback;
        return {enabled:value?.enabled!==false,transparency:percent(value?.transparency,62),distortion:percent(value?.distortion,38),clock:value?.clock!==false};
    }
    function material(p,kind='pill',reduced=false) {
        p=preferences(p);const card=kind==='card',clock=kind==='clock';
        return {blur:reduced?0:clock?.65:card?3.6:1.6,scale:reduced?0:p.distortion*(clock?.19:card?.26:.18),
            cover:(clock?.24:card?.18:.08)+(clock?.76:card?.82:.92)*Math.pow(1-p.transparency/100,clock?.8:1.5)};
    }
    // Rounded-rectangle normal field. Only a narrow optical rim bends the backdrop;
    // the centre stays neutral so labels do not compete with a distorted background.
    function displacement(width,height,radius,maxSide=192,bezel=false) {
        width=clamp(Number(width)||1,1,4096);height=clamp(Number(height)||1,1,4096);radius=clamp(Number(radius)||0,0,Math.min(width,height)/2);
        const ratio=Math.min(1,maxSide/Math.max(width,height)),w=Math.max(2,Math.round(width*ratio)),h=Math.max(2,Math.round(height*ratio));
        const data=new Uint8ClampedArray(w*h*4),caustic=bezel?new Uint8ClampedArray(w*h*4):null,band=bezel?Math.max(4,Math.min(30,Math.min(width,height)*.2)):Math.max(3,Math.min(24,Math.min(width,height)*.22));
        for(let y=0;y<h;y++)for(let x=0;x<w;x++) {
            const px=(x+.5)/w*width-width/2,py=(y+.5)/h*height-height/2;
            const qx=Math.abs(px)-(width/2-radius),qy=Math.abs(py)-(height/2-radius),ox=Math.max(qx,0),oy=Math.max(qy,0),length=ox||oy?Math.hypot(ox,oy):0;
            const distance=length+Math.min(Math.max(qx,qy),0)-radius;
            let nx=0,ny=0;if(length){nx=ox/length*Math.sign(px);ny=oy/length*Math.sign(py);}else if(qx>qy)nx=Math.sign(px);else ny=Math.sign(py);
            const depth=clamp(-distance/band,0,1),rim=distance<=0?(bezel?(1-depth)*(1-depth)*(1+2*depth):Math.pow(1-depth,2)):0,i=(y*w+x)*4,sign=bezel?-1:1;
            const lensX=bezel?-px/(width/2)*30*(1-rim):0,lensY=bezel?-py/(height/2)*30*(1-rim):0;
            data[i]=Math.round(clamp(128+sign*nx*112*rim+lensX,16,240));data[i+1]=Math.round(clamp(128+sign*ny*112*rim+lensY,16,240));data[i+2]=128;data[i+3]=255;
            if(caustic){caustic[i]=caustic[i+1]=caustic[i+2]=255;const focus=clamp(depth*1.65,0,1);if(distance<=0&&focus<1){const shoulder=1-focus,d3=focus*focus*focus,s3=shoulder*shoulder*shoulder;caustic[i+3]=Math.round(255*(28.8*d3*s3+.05*s3*shoulder*shoulder));}}
        }
        return {width:w,height:h,data,...(caustic?{caustic}:{})};
    }
    function dropletDisplacement(width=64,height=64,index=1.333){
        width=clamp(Number(width)||64,1,4096);height=clamp(Number(height)||64,1,4096);
        const ratio=Math.min(1,64/Math.max(width,height)),w=Math.max(2,Math.round(width*ratio)),h=Math.max(2,Math.round(height*ratio)),data=new Uint8ClampedArray(w*h*4);
        const n=clamp(Number(index)||1.333,1,1.6),eta=1/n,sine=Math.sin(72*Math.PI/180),cosine=Math.cos(72*Math.PI/180);
        // Reverse Snell ray through a spherical water cap and its planar base.
        // A short normalized backdrop distance is a display depth, not a measured
        // window/world distance. Both curved interior and shoulder bend inward.
        for(let y=0;y<h;y++)for(let x=0;x<w;x++){
            const u=(x+.5)/w*2-1,v=(y+.5)/h*2-1,r2=u*u+v*v,i=(y*w+x)*4;let dx=0,dy=0;
            if(r2<1){const nx=u*sine,ny=v*sine,nz=Math.sqrt(1-r2*sine*sine),k=eta*nz-Math.sqrt(1-eta*eta*(1-nz*nz)),tx=k*nx,ty=k*ny,tz=-eta+k*nz,height=(nz-cosine)/sine,ex=n*tx,ey=n*ty,ez=Math.sqrt(Math.max(.01,1-ex*ex-ey*ey));dx=(tx/-tz*height+ex/ez*.25)*1.8;dy=(ty/-tz*height+ey/ez*.25)*1.8;}
            data[i]=Math.round(clamp(128+dx*255,16,240));data[i+1]=Math.round(clamp(128+dy*255,16,240));data[i+2]=128;data[i+3]=255;
        }return {width:w,height:h,data};
    }
    // A separate clear material keeps the existing clock and other screens intact.
    // A wide, rounded shoulder samples inward; the middle stays optically neutral.
    function clearMaterial(value,kind='pill',reduced=false){
        const p=preferences(value),card=kind==='card';if(reduced)return material(p,kind,true);
        const floor=card?.09:.035;
        return {blur:card?2.8:1.5,scale:p.distortion*(card?.8:.62),cover:floor+(1-floor)*Math.pow(1-p.transparency/100,2.6)};
    }
    function panelMaterial(value,width,height,reduced=false){
        const result=clearMaterial(value,'pill',reduced);if(reduced)return result;
        // The same pixel displacement is barely perceptible across a large panel.
        // Scale its optical depth with size while retaining the clear pill tint.
        const shorter=Math.max(1,Math.min(Number(width)||1,Number(height)||1));
        result.scale=Math.min(96,result.scale*clamp(shorter/110,1,3));result.blur=.9;
        return result;
    }
    // SCHOTT N-BK7 Sellmeier coefficients; wavelengths are micrometres.
    // Rendering uses this measured dispersion curve normalized to an effective
    // index. It is a thin-lens approximation, not a full water/temperature model.
    function glassIndex(wavelengthNm){
        const wavelength=clamp(Number(wavelengthNm)||550,380,780)/1000,l2=wavelength*wavelength;
        return Math.sqrt(1+1.03961212*l2/(l2-.00600069867)+.231792344*l2/(l2-.0200179144)+1.01046945*l2/(l2-103.560653));
    }
    const spectralGlass=[650,550,450].map(glassIndex);
    function spectralRefraction(scale,index=1.4){
        scale=Number.isFinite(scale)?clamp(scale,0,128):0;index=Number.isFinite(index)?clamp(index,1,2):1.4;
        if(index===1||scale===0)return {index,indices:[index,index,index],scales:[0,0,0]};
        const density=(index-1)/(spectralGlass[1]-1),indices=spectralGlass.map(n=>1+(n-1)*density),reference=1-1/1.333;
        const physical=indices.map(n=>scale*(1-1/n)/reference),centre=physical[1];
        // Emphasize dispersion around the unchanged green ray. The material's
        // wavelength ordering and central refraction stay intact while colour
        // separation is four times wider than the measured-curve approximation.
        return {index,indices,scales:physical.map(value=>centre+(value-centre)*4)};
    }
    function glyphMaterial(value,fontSize,isDate=false){
        const result=material(value,'clock'),size=Math.max(1,Number(fontSize)||16);
        // Give the existing round glyph volume more optical depth. Keep small
        // strokes bounded by their font size and leave the frosted face intact.
        result.scale=Math.min(result.scale*(isDate?1.25:3.6),size*.46);result.cover=isDate||size<28?Math.max(.68,result.cover):result.cover;
        return result;
    }
    function glyphVolume(rgba,width,height){
        if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||width>384||height>384||rgba?.length!==width*height*4)throw new RangeError('Invalid glyph volume dimensions');
        const count=width*height,distance=new Float32Array(count),shape=new Float32Array(count),normal=new Uint8ClampedArray(count*4),volume=new Uint8ClampedArray(count*4),far=width+height,diagonal=Math.SQRT2;
        for(let i=0;i<count;i++)distance[i]=rgba[i*4+3]>127?far:0;
        for(let y=0;y<height;y++)for(let x=0;x<width;x++){
            const i=y*width+x;if(!distance[i])continue;
            let d=distance[i];if(x)d=Math.min(d,distance[i-1]+1);if(y){d=Math.min(d,distance[i-width]+1);if(x)d=Math.min(d,distance[i-width-1]+diagonal);if(x+1<width)d=Math.min(d,distance[i-width+1]+diagonal);}distance[i]=d;
        }
        let radius=1;
        for(let y=height-1;y>=0;y--)for(let x=width-1;x>=0;x--){
            const i=y*width+x;if(!distance[i])continue;
            let d=distance[i];if(x+1<width)d=Math.min(d,distance[i+1]+1);if(y+1<height){d=Math.min(d,distance[i+width]+1);if(x)d=Math.min(d,distance[i+width-1]+diagonal);if(x+1<width)d=Math.min(d,distance[i+width+1]+diagonal);}distance[i]=d;radius=Math.max(radius,d);
        }
        // A global distance bevel makes thinner strokes meet in a pointed ridge.
        // Solve a bounded membrane inside the glyph instead: in a straight stroke
        // p = r*r - x*x, so sqrt(p) is a circular arc with a smooth, level crest.
        // The same field stays smooth through changing widths and junctions.
        const pressure=new Float32Array(count),inside=[[],[]];
        for(let y=1;y<height-1;y++)for(let x=1;x<width-1;x++){const i=y*width+x;if(rgba[i*4+3]>127)inside[(x+y)&1].push(i);}
        const iterations=Math.min(72,Math.max(12,Math.ceil(radius*radius*1.5)));
        for(let step=0;step<iterations;step++){
            let change=0;
            for(const group of inside)for(const i of group){const next=(pressure[i-1]+pressure[i+1]+pressure[i-width]+pressure[i+width]+2)/4;change=Math.max(change,Math.abs(next-pressure[i]));pressure[i]=next;}
            if(change<.01)break;
        }
        let peak=1;for(const group of inside)for(const i of group)peak=Math.max(peak,Math.sqrt(pressure[i]));
        for(let i=0;i<count;i++){const coverage=rgba[i*4+3]/255;shape[i]=Math.sqrt(pressure[i])/peak*coverage;volume[i*4]=volume[i*4+1]=volume[i*4+2]=255;volume[i*4+3]=Math.round(shape[i]*255);}
        const at=(x,y)=>shape[Math.max(0,Math.min(height-1,y))*width+Math.max(0,Math.min(width-1,x))];
        for(let y=0;y<height;y++)for(let x=0;x<width;x++){
            const i=(y*width+x)*4,gx=(at(x+1,y)-at(x-1,y))*radius*.8,gy=(at(x,y+1)-at(x,y-1))*radius*.8,length=Math.sqrt(1+gx*gx+gy*gy),coverage=rgba[i+3]/255;
            normal[i]=Math.round(128+112*gx/length*coverage);normal[i+1]=Math.round(128+112*gy/length*coverage);normal[i+2]=128;normal[i+3]=255;
        }
        return {width,height,normal,volume};
    }
    const bezelDisplacement=(width,height,radius)=>displacement(width,height,radius,192,true);
    function lightAt(rect,light) {
        const dx=light.x-(rect.x+rect.width/2),dy=light.y-(rect.y+rect.height/2),distance=Math.hypot(dx,dy)||1,power=clamp(Number(light.strength)||0,0,1);
        const projection=Math.max(Math.abs(dx)/Math.max(1,rect.width),Math.abs(dy)/Math.max(1,rect.height))||1;
        return {angle:(Math.atan2(dy,dx)*180/Math.PI+630)%360,focusX:50+dx/Math.max(1,rect.width)/projection*48,focusY:50+dy/Math.max(1,rect.height)/projection*48,shadowX:-dx/distance*1.4,shadowY:-dy/distance*1.4,shine:.28+.62*power,glint:.045+.19*power};
    }
    function environment(value={}) {
        value=value&&typeof value==='object'?value:{};
        const sky=Array.isArray(value.sky)&&value.sky.length===3&&value.sky.every(Number.isFinite)?value.sky:[90,145,190],brightness=clamp(Number.isFinite(value.brightness)?value.brightness:.85,0,1.5),weather=value.weather;
        const mean=sky.reduce((a,b)=>a+b,0)/3,mix=weather==='rain'?.58:weather==='snow'?.36:0;
        const channels=sky.map(c=>clamp(c+(mean-c)*mix,0,255)),gain=.4+.08*Math.min(1,brightness),lift=weather==='snow'?14:weather==='rain'?5:0;
        const tint=channels.map((c,i)=>Math.round(clamp(c*gain+[6,12,20][i]+lift,8,170)));
        const ink=channels.map((c,i)=>Math.round(clamp([247,250,253][i]+(c-mean)*.04,232,255)));
        return {tint:'rgb('+tint.join(' ')+')',ink:'rgb('+ink.join(' ')+')'};
    }
    function reflectionColor(sky,disc=[255,255,255],direct=.6) {
        const valid=value=>Array.isArray(value)&&value.length===3&&value.every(Number.isFinite);
        const background=valid(sky)?sky:[90,145,190],source=valid(disc)?disc:[255,255,255],mix=Number.isFinite(direct)?clamp(direct,0,1):.6;
        // Reflect the colours that are actually painted, rather than inventing a
        // separate colour temperature from the Sun's altitude.
        return background.map((value,index)=>Math.round(clamp(value+(source[index]-value)*mix,0,255)));
    }
    function clockTintMix(background){
        if(!Array.isArray(background)||background.length!==3||!background.every(Number.isFinite))return 0;
        const rgb=background.map(v=>clamp(v,0,255)/255),luminance=rgb[0]*.2126+rgb[1]*.7152+rgb[2]*.0722,chroma=Math.max(...rgb)-Math.min(...rgb);
        const smooth=(a,b,v)=>{const t=clamp((v-a)/(b-a),0,1);return t*t*(3-2*t);};
        // Pale neutral backgrounds need a charcoal face; ordinary blue skies and
        // night colours retain the selected white/frosted appearance.
        return smooth(.72,.86,luminance)*(1-smooth(.11,.28,chroma));
    }
    function unwrapAngle(previous,next){return previous+(((next-previous)%360+540)%360-180);}
    window.ADKLiquidGlassCore=Object.freeze({preferences,material,clearMaterial,panelMaterial,glyphMaterial,glyphVolume,glassIndex,spectralRefraction,displacement,dropletDisplacement,bezelDisplacement,lightAt,unwrapAngle,environment,reflectionColor,clockTintMix});
})();
