(() => {
    'use strict';
    const clamp=(value,min,max)=>Math.max(min,Math.min(max,value));
    const defaults={transparency:62,distortion:38,dispersion:50};
    const percent=(v,fallback)=>typeof v==='number'&&Number.isFinite(v)?Math.round(clamp(v,0,100)):fallback;
    function levels(value,fallback=defaults){
        return {transparency:percent(value?.transparency,fallback.transparency),distortion:percent(value?.distortion,fallback.distortion),dispersion:percent(value?.dispersion,fallback.dispersion)};
    }
    function preferences(value={}) {
        const enabled=value?.enabled!==false,general=levels(value);
        const separate=value?.clockGlass&&typeof value.clockGlass==='object'&&!Array.isArray(value.clockGlass);
        const clock=value?.clock!==false&&(enabled||!!separate);
        return {enabled,...general,clock,clockGlass:levels(separate?value.clockGlass:null,general)};
    }
    function material(p,kind='pill',reduced=false) {
        p=levels(p);const card=kind==='card',clock=kind==='clock';
        return {blur:reduced?0:clock?.65:card?3.6:1.6,scale:reduced?0:p.distortion*(clock?.19:card?.26:.18),
            cover:(clock?.24:card?.18:.08)+(clock?.76:card?.82:.92)*Math.pow(1-p.transparency/100,clock?.8:1.5)};
    }
    // A pinned liquid footprint: bounded linearized Young-Laplace pressure,
    // followed by a finite-contact-angle cap. The surface curves throughout;
    // its normals, refracted rays and reflection mask share this one height field.
    // UI-scale approximation, not a gravity/temperature fluid simulation.
    // https://pmc.ncbi.nlm.nih.gov/articles/PMC6930299/
    // https://iapws.org/technical-guidance/release/Surf-H2O
    function capillaryProfile(width,height,radius,maxSide=192){
        width=clamp(Number(width)||1,1,4096);height=clamp(Number(height)||1,1,4096);radius=clamp(Number(radius)||0,0,Math.min(width,height)/2);maxSide=clamp(Math.round(Number(maxSide)||192),8,192);
        const ratio=Math.min(1,maxSide/Math.max(width,height)),w=Math.max(2,Math.round(width*ratio)),h=Math.max(2,Math.round(height*ratio));
        const a=width/2,b=height/2,R=Math.min(a,b),extent=Math.max(width,height),gx=Math.max(7,Math.round(width/extent*20)*2+1),gy=Math.max(7,Math.round(height/extent*20)*2+1),dx=width/(gx-1),dy=height/(gy-1),count=gx*gy;
        const pressure=new Float32Array(count),weights=new Float32Array(count*5),inside=[[],[]],field=new Float32Array(w*h),edgeFade=new Float32Array(w*h);
        const distance=(x,y)=>{const qx=Math.abs(x)-(a-radius),qy=Math.abs(y)-(b-radius);return radius-Math.hypot(Math.max(qx,0),Math.max(qy,0))-Math.min(Math.max(qx,qy),0);};
        for(let y=1;y<gy-1;y++)for(let x=1;x<gx-1;x++){
            const px=x*dx-a,py=y*dy-b,d=distance(px,py);if(d<=0)continue;
            const i=y*gx+x,k=i*5,wx=radius?a-radius+Math.sqrt(Math.max(0,radius*radius-Math.max(0,Math.abs(py)-b+radius)**2)):a,hy=radius?b-radius+Math.sqrt(Math.max(0,radius*radius-Math.max(0,Math.abs(px)-a+radius)**2)):b;
            const l=Math.max(.0001,Math.min(dx,wx+px)),r=Math.max(.0001,Math.min(dx,wx-px)),t=Math.max(.0001,Math.min(dy,hy+py)),u=Math.max(.0001,Math.min(dy,hy-py));
            weights[k]=2/(l*(l+r));weights[k+1]=2/(r*(l+r));weights[k+2]=2/(t*(t+u));weights[k+3]=2/(u*(t+u));weights[k+4]=weights[k]+weights[k+1]+weights[k+2]+weights[k+3];
            pressure[i]=Math.min((a*a-px*px)*(b*b-py*py)/(a*a+b*b),d*R);inside[(x+y)&1].push(i);
        }
        for(let step=0;step<36;step++){
            let change=0,peak=1;
            for(const group of inside)for(const i of group){const k=i*5,next=(weights[k]*pressure[i-1]+weights[k+1]*pressure[i+1]+weights[k+2]*pressure[i-gx]+weights[k+3]*pressure[i+gx]+2)/weights[k+4],value=Math.max(0,pressure[i]+1.5*(next-pressure[i]));change=Math.max(change,Math.abs(value-pressure[i]));peak=Math.max(peak,value);pressure[i]=value;}
            if(change/peak<.00015)break;
        }
        const balanced=new Float32Array(count);
        for(const group of inside)for(const index of group){
            const offset=index*5;
            const horizontal=weights[offset]*pressure[index-1]+weights[offset+1]*pressure[index+1];
            const vertical=weights[offset+2]*pressure[index-gx]+weights[offset+3]*pressure[index+gx];
            balanced[index]=.5*(pressure[index]+(horizontal+vertical+2)/weights[offset+4]);
        }
        const cubic=(a,b,c,d,t)=>b+.5*t*(c-a+t*(2*a-5*b+4*c-d+t*(3*(b-c)+d-a)));
        // Expand the small equilibrium grid separably, then mirror its quarter.
        // Bicubic height sampling avoids visible cell boundaries in the normals.
        const halfW=Math.ceil(w/2),halfH=Math.ceil(h/2),rows=new Float32Array(gy*halfW);
        for(let x=0;x<halfW;x++){
            const sx=(x+.5)/w*(gx-1),ix=Math.floor(sx),t=sx-ix,a=Math.max(0,ix-1),b=ix,c=Math.min(gx-1,ix+1),d=Math.min(gx-1,ix+2);
            for(let y=0;y<gy;y++){const k=y*gx;rows[y*halfW+x]=cubic(balanced[k+a],balanced[k+b],balanced[k+c],balanced[k+d],t);}
        }
        let peak=0;
        for(let y=0;y<halfH;y++){
            const sy=(y+.5)/h*(gy-1),iy=Math.floor(sy),t=sy-iy,r0=Math.max(0,iy-1)*halfW,r1=iy*halfW,r2=Math.min(gy-1,iy+1)*halfW,r3=Math.min(gy-1,iy+2)*halfW,py=(y+.5)/h*height-b;
            for(let x=0;x<halfW;x++){
                const px=(x+.5)/w*width-a,d=distance(px,py);if(d<=0)continue;
                // Limit only the contact collar. A nearest-edge limiter throughout
                // the interior creates diagonal creases at the distance-field medial axes.
                const p=Math.max(0,cubic(rows[r0+x],rows[r1+x],rows[r2+x],rows[r3+x],t)),contactT=clamp(d/Math.max(1.5,width/w,height/h),0,1),boundary=contactT*contactT*contactT*(contactT*(contactT*6-15)+10),value=p*boundary,otherX=w-1-x,otherY=h-1-y;
                field[y*w+x]=field[y*w+otherX]=field[otherY*w+x]=field[otherY*w+otherX]=value;peak=Math.max(peak,value);
                const edgeT=clamp(d/Math.max(4,Math.min(26,R*.32)),0,1),fade=edgeT*edgeT*edgeT*(edgeT*(edgeT*6-15)+10);edgeFade[y*w+x]=edgeFade[y*w+otherX]=edgeFade[otherY*w+x]=edgeFade[otherY*w+otherX]=fade;
            }
        }
        const sine=Math.sin(66*Math.PI/180),cosine=Math.cos(66*Math.PI/180);
        if(peak>0)for(let i=0;i<field.length;i++)field[i]=R*(Math.sqrt(cosine*cosine+sine*sine*field[i]/peak)-cosine)/sine;
        return {width:w,height:h,heights:field,edgeFade,pitchX:width/w,pitchY:height/h,depth:R*(1-cosine)/sine,radius:R};
    }
    function fresnelReflectance(cosine,index=1.333){
        const incident=clamp(cosine,0,1);
        if(index===1)return 0;
        const transmitted=Math.sqrt(Math.max(0,1-(1-incident*incident)/(index*index)));
        const perpendicular=(incident-index*transmitted)/(incident+index*transmitted);
        const parallel=(index*incident-transmitted)/(index*incident+transmitted);
        return (perpendicular*perpendicular+parallel*parallel)*.5;
    }
    function displacement(width,height,radius,maxSide=192,bezel=false){
        const profile=capillaryProfile(width,height,radius,maxSide),w=profile.width,h=profile.height,z=profile.heights,data=new Uint8ClampedArray(w*h*4),caustic=bezel?new Uint8ClampedArray(w*h*4):null;
        const eta=1/1.333,backdropDepth=profile.radius*.45,gain=1.4/Math.max(1,profile.radius);
        const at=(x,y)=>z[Math.max(0,Math.min(h-1,y))*w+Math.max(0,Math.min(w-1,x))];
        for(let y=0;y<Math.ceil(h/2);y++)for(let x=0;x<Math.ceil(w/2);x++){
            const i=y*w+x,height=z[i];let rx=0,ry=0,alpha=0;
            if(height>0){
                const slopeX=(at(x-1,y)-at(x+1,y))/(2*profile.pitchX),slopeY=(at(x,y-1)-at(x,y+1))/(2*profile.pitchY),length=Math.sqrt(slopeX*slopeX+slopeY*slopeY+1),nx=slopeX/length,ny=slopeY/length,nz=1/length;
                const bend=eta*nz-Math.sqrt(1-eta*eta*(1-nz*nz)),tx=bend*nx,ty=bend*ny,tz=-eta+bend*nz,ex=1.333*tx,ey=1.333*ty,ez=Math.sqrt(Math.max(.01,1-ex*ex-ey*ey));
                rx=.44*Math.tanh((tx/-tz*height+ex/ez*backdropDepth)*gain/.44);ry=.44*Math.tanh((ty/-tz*height+ey/ez*backdropDepth)*gain/.44);
                if(caustic){
                    const curvatureX=(2*height-at(x-1,y)-at(x+1,y))/(profile.pitchX**2);
                    const curvatureY=(2*height-at(x,y-1)-at(x,y+1))/(profile.pitchY**2);
                    const cross=(at(x+1,y+1)-at(x-1,y+1)-at(x+1,y-1)+at(x-1,y-1))/(4*profile.pitchX*profile.pitchY);
                    const convergence=((1+slopeY*slopeY)*curvatureX+(1+slopeX*slopeX)*curvatureY+2*slopeX*slopeY*cross)*nz**3*profile.radius;
                    const reflection=fresnelReflectance(nz),focus=.34*Math.tanh(Math.max(0,convergence)*.54);
                    alpha=Math.round(255*Math.min(.55,reflection+(1-reflection)*(.025+focus)));
                }
            }
            // Join the unbent backdrop with zero slope at the contact line.
            // Neutral border texels keep the join exact even at large SVG scales.
            const fade=x===0||y===0?0:profile.edgeFade[i];rx*=fade;ry*=fade;alpha=Math.round(alpha*fade);
            const red=Math.round(clamp(128+rx*255,16,240)),green=Math.round(clamp(128+ry*255,16,240));
            const write=(x,y,r,g)=>{const k=(y*w+x)*4;data[k]=r;data[k+1]=g;data[k+2]=128;data[k+3]=255;if(caustic){caustic[k]=caustic[k+1]=caustic[k+2]=255;caustic[k+3]=alpha;}};
            write(x,y,red,green);write(w-1-x,y,256-red,green);write(x,h-1-y,red,256-green);write(w-1-x,h-1-y,256-red,256-green);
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
    // The continuously curved cap bends the backdrop while foreground text stays crisp.
    function clearMaterial(value,kind='pill',reduced=false){
        const p=levels(value),card=kind==='card';if(reduced)return material(p,kind,true);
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
    function glassIndex(wavelengthNm){
        const wavelength=clamp(Number(wavelengthNm)||550,380,780)/1000,l2=wavelength*wavelength;
        return Math.sqrt(1+1.03961212*l2/(l2-.00600069867)+.231792344*l2/(l2-.0200179144)+1.01046945*l2/(l2-103.560653));
    }
    function waterIndex(wavelengthNm,temperatureK=293.15,densityKgM3=998.2){
        const wavelength2=(clamp(wavelengthNm,380,780)/589)**2,temperature=temperatureK/273.15,density=densityKgM3/1000;
        const factor=density*(.244257733+.00974634476*density-.00373234996*temperature
            +.000268678472*wavelength2*temperature+.00158920570/wavelength2
            +.00245934259/(wavelength2-.2292020**2)+.900704920/(wavelength2-5.4329374**2)
            -.0166626219*density*density);
        return Math.sqrt((1+2*factor)/(1-factor));
    }
    const wavelengths=[650,550,450],spectralGlass=wavelengths.map(glassIndex),spectralWater=wavelengths.map(nm=>waterIndex(nm));
    function spectralRefraction(scale,index=1.4,water=false){
        scale=Number.isFinite(scale)?clamp(scale,0,128):0;index=Number.isFinite(index)?clamp(index,1,2):1.4;
        if(index===1||scale===0)return {index,indices:[index,index,index],scales:[0,0,0]};
        const spectrum=water?spectralWater:spectralGlass;
        const density=(index-1)/(spectrum[1]-1),indices=spectrum.map(value=>1+(value-1)*density),reference=1-1/1.333;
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
        // p is proportional to r*r - x*x; the finite-angle cap gives a level crest.
        // The same field stays smooth through changing widths and junctions.
        const pressure=new Float32Array(count),inside=[[],[]];
        for(let y=1;y<height-1;y++)for(let x=1;x<width-1;x++){const i=y*width+x;if(rgba[i*4+3]>127)inside[(x+y)&1].push(i);}
        const iterations=Math.min(72,Math.max(12,Math.ceil(radius*radius*1.5)));
        for(let step=0;step<iterations;step++){
            let change=0;
            for(const group of inside)for(const i of group){const next=(pressure[i-1]+pressure[i+1]+pressure[i-width]+pressure[i+width]+2)/4;change=Math.max(change,Math.abs(next-pressure[i]));pressure[i]=next;}
            if(change<.01)break;
        }
        let peak=1;for(const group of inside)for(const i of group)peak=Math.max(peak,pressure[i]);
        const cosine=Math.cos(66*Math.PI/180),sine2=1-cosine*cosine;
        for(let i=0;i<count;i++){const coverage=rgba[i*4+3]/255;shape[i]=(Math.sqrt(cosine*cosine+sine2*pressure[i]/peak)-cosine)/(1-cosine)*coverage;volume[i*4]=volume[i*4+1]=volume[i*4+2]=255;volume[i*4+3]=Math.round(shape[i]*255);}
        const at=(x,y)=>shape[Math.max(0,Math.min(height-1,y))*width+Math.max(0,Math.min(width-1,x))];
        for(let y=0;y<height;y++)for(let x=0;x<width;x++){
            const i=(y*width+x)*4,gx=(at(x+1,y)-at(x-1,y))*radius*.8,gy=(at(x,y+1)-at(x,y-1))*radius*.8,length=Math.sqrt(1+gx*gx+gy*gy),coverage=rgba[i+3]/255;
            normal[i]=Math.round(128+112*gx/length*coverage);normal[i+1]=Math.round(128+112*gy/length*coverage);normal[i+2]=128;normal[i+3]=255;
        }
        return {width,height,normal,volume};
    }
    function reflectedRim(width,height,radius,cols,rows){
        const band=Math.min(16,Math.min(width,height)*.14,radius*.86);
        if(!(band>=3)||band<Math.max(width/cols,height/rows)*2)return null;
        const data=new Uint8ClampedArray(cols*rows*4);
        const smooth=t=>{t=clamp(t,0,1);return t*t*(3-2*t);};
        for(let y=0;y<Math.ceil(rows/2);y++)for(let x=0;x<Math.ceil(cols/2);x++){
            const dx=radius-(x+.5)*width/cols,dy=radius-(y+.5)*height/rows;
            const ax=Math.max(0,dx),ay=Math.max(0,dy),length=Math.hypot(ax,ay);
            const t=(radius-length)/band;
            const weight=smooth(t/.2)*(1-smooth((t-.54)/.46));
            const offset=length>0?clamp(1.9-2.76*t,-1.9,1.9)*255/(4*length):0;
            const u=Math.round(ax*offset),v=Math.round(ay*offset),alpha=Math.round(weight*255);
            const put=(x,y,u,v)=>{
                const i=(y*cols+x)*4;
                data[i]=128+u;data[i+1]=128+v;data[i+2]=alpha;data[i+3]=255;
            };
            put(x,y,u,v);put(cols-1-x,y,-u,v);put(x,rows-1-y,u,-v);put(cols-1-x,rows-1-y,-u,-v);
        }
        return {band,data};
    }
    function bezelDisplacement(width,height,radius){
        const map=displacement(width,height,radius,192,true);
        map.rim=reflectedRim(width,height,radius,map.width,map.height);
        return map;
    }
    function lightAt(rect,light) {
        const dx=light.x-(rect.x+rect.width/2),dy=light.y-(rect.y+rect.height/2);
        const depth=Math.max(1,light.depth||Math.max(rect.width,rect.height)*.5),distance=Math.hypot(dx,dy,depth);
        const halfLength=Math.sqrt(2*distance*(distance+depth)),halfX=dx/halfLength,halfY=dy/halfLength;
        const incident=Math.sqrt((1+depth/distance)*.5),power=clamp(Number(light.strength)||0,0,1);
        const specular=power*Math.sqrt(fresnelReflectance(incident)/fresnelReflectance(1));
        const projection=Math.max(Math.abs(dx)/Math.max(1,rect.width),Math.abs(dy)/Math.max(1,rect.height));
        const rimScale=48/Math.max(1,projection);
        return {
            angle:(Math.atan2(dy,dx)*180/Math.PI+630)%360,
            focusX:50+halfX*54,focusY:50+halfY*54,
            rimX:50+dx*rimScale/Math.max(1,rect.width),rimY:50+dy*rimScale/Math.max(1,rect.height),
            directionX:dx/distance,directionY:dy/distance,directionZ:depth/distance,
            shadowX:-dx/distance*1.4,shadowY:-dy/distance*1.4,
            shine:Math.min(.94,.14+.70*specular),glint:Math.min(.24,.016+.17*specular)
        };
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
    window.ADKLiquidGlassCore=Object.freeze({preferences,material,clearMaterial,panelMaterial,glyphMaterial,glyphVolume,glassIndex,waterIndex,fresnelReflectance,spectralRefraction,capillaryProfile,displacement,dropletDisplacement,bezelDisplacement,lightAt,unwrapAngle,environment,reflectionColor,clockTintMix});
})();
