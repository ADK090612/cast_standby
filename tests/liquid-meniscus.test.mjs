import test from 'node:test';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import vm from 'node:vm';
const root=new URL('../',import.meta.url),source=await readFile(new URL('adk-liquid-glass-core.js',root),'utf8'),runtime=await readFile(new URL('adk-liquid-glass.js',root),'utf8'),window={};new Function('window',source)(window);const core=window.ADKLiquidGlassCore;
const part=(from,to)=>runtime.slice(runtime.indexOf(from),runtime.indexOf(to));

test('pinned liquid caps curve continuously from the contact line to a smooth central crest',()=>{
 for(const [width,height,radius] of [[320,64,32],[440,500,36],[560,220,36],[64,64,32]]){
  const p=core.capillaryProfile(width,height,radius),vertical=height<=width,n=vertical?p.height:p.width,other=Math.floor((vertical?p.width:p.height)/2),sample=t=>{const i=Math.floor((n-1)*t);return p.heights[vertical?i*p.width+other:other*p.width+i];};
  const values=[.04,.12,.22,.32,.42,.5].map(sample);for(let i=1;i<values.length;i++)assert.ok(values[i]>values[i-1],`${width}x${height} must have no flat interior plateau`);
  assert.ok(sample(.5)-sample(.46)<sample(.3)-sample(.26),'the slope eases toward the crest');assert.ok(sample(.04)<sample(.5)*.4);
  const index=Math.floor(n*.12),value=i=>p.heights[vertical?i*p.width+other:other*p.width+i];assert.equal(value(index),value(n-1-index));
  assert.ok(p.width<=192&&p.height<=192);assert.ok(p.heights.every(v=>Number.isFinite(v)&&v>=0&&v<=p.depth*1.00001));
 }
});

test('capillary refraction bends inner pixels and preserves exact bilateral symmetry without flat-clipped bands',()=>{
 const m=core.bezelDisplacement(440,500,36),x=Math.floor(m.width/2),at=(x,y,c)=>m.data[(y*m.width+x)*4+c];
 const values=[.12,.2,.3,.4].map(t=>at(x,Math.floor(m.height*t),1));assert.equal(new Set(values).size,4);assert.ok(values.every(v=>v>128&&v<240));
 for(let y=0;y<m.height;y++)for(let x=0;x<m.width;x++){assert.equal(at(x,y,0)+at(m.width-1-x,y,0),256);assert.equal(at(x,y,1)+at(x,m.height-1-y,1),256);}
});

test('popup optics remain eligible in settings for every theme while lifecycle and user switches still govern them',()=>{
 let settings=false;const c={started:true,stopped:false,prefs:{enabled:true},window:{ADKRuntime:{}},document:{hidden:false,body:{classList:{contains:()=>settings}}},root:{dataset:{theme:'weather'}}};vm.createContext(c);vm.runInContext(part('    function eligible(){','    const bind='),c);
 for(const theme of ['weather','dark','light']){c.root.dataset.theme=theme;settings=false;assert.equal(c.eligible(),theme==='weather');settings=true;assert.equal(c.eligible(),true);}
 c.document.hidden=true;assert.equal(c.eligible(),false);c.document.hidden=false;c.prefs.enabled=false;assert.equal(c.eligible(),false);c.prefs.enabled=true;c.window.ADKRuntime.staged=true;assert.equal(c.eligible(),false);
});

test('settings observes only its popup lens and detaches dashboard geometry and text observers',()=>{
 const old={},lens={},observed=[],unobserved=[];let disconnected=0;
 const c={settingsScope:true,surfaceSelector:'home-surfaces',clockSelector:'home-clocks',surfaces:new Set([old]),resizeNodes:new Set([old]),content:{disconnect(){disconnected++;},observe(){throw Error('Hidden dashboard text must stay unobserved');}},resize:{observe:n=>observed.push(n),unobserve:n=>unobserved.push(n)},document:{querySelectorAll(selector){assert.equal(selector,'#service-status');return [lens];}}};
 vm.createContext(c);vm.runInContext(part('    function observeContent(){','    function setRainDrops('),c);c.observeContent();assert.equal(disconnected,1);assert.deepEqual([...c.surfaces],[lens]);assert.deepEqual(observed,[lens]);assert.deepEqual(unobserved,[old]);
});

test('settings painting retains popup refraction while leaving clocks and rain optics suspended',()=>{
 const lens={},usedSurfaces=[],removed=[],c={settingsScope:true,frame:1,eligible:()=>true,needsRainPaint:true,passes:0,root:{dataset:{}},prefs:{clock:true},maskSupported:true,reduced:()=>false,performance:{now:()=>1},window:{},surfaces:new Set([lens]),clocks:new Map(),filters:new Map([['notice',{filter:{remove(){}}}],['home',{filter:{remove:()=>removed.push('home')}}]]),measureContent(nodes){assert.equal(nodes.length,0);return new Map([[lens,{visible:true}]]);},surface(node,used){usedSurfaces.push(node);used.add('notice');},rainSurfaces(){throw Error('No hidden rain optics');},clock(){throw Error('No hidden clock glyph generation');},applyLighting(){}};
 vm.createContext(c);vm.runInContext(part('    function paint(){','    function requestFrame('),c);c.paint();assert.deepEqual(usedSurfaces,[lens]);assert.deepEqual(removed,['home']);assert.equal(c.root.dataset.liquidClock,'false');assert.equal(c.filters.size,1);
});

test('the clipped popup itself owns RGB refraction and closed icons allocate no optical map',()=>{
 let expanded=false,builds=0;const values=new Map([['--lg-optics','stale-filter']]),node={dataset:{},matches:s=>s==='#service-status'||s.startsWith(':has(')&&expanded,closest:()=>null,hasAttribute:()=>false,style:{getPropertyValue:k=>values.get(k)||'',setProperty:(k,v)=>values.set(k,v),removeProperty:k=>values.delete(k)}};
 const material={scale:10,blur:.9,cover:.1},filters=new Map(),c={core:{panelMaterial:()=>material},prefs:{distortion:38},geometry:new Map([[node,{width:560,height:204}]]),filters,surfaceEntries:new Map(),reduced:()=>false,svgBackdrops:true,normalImage(){builds++;return {normal:'capillary-normal'};},makeFilter(key,w,h,image,scale,dispersion){assert.equal(dispersion,3);const entry={id:'popup-rgb',scale};filters.set(key,entry);return entry;}};
 vm.createContext(c);vm.runInContext(part('    function surface(','    function rainSurfaces('),c);const measurement={visible:true,width:560,height:204,radius:36};
 c.surface(node,new Set(),measurement);assert.equal(builds,0);assert.equal(values.has('--lg-optics'),false);
 expanded=true;c.surface(node,new Set(),measurement);assert.equal(builds,1);assert.match(values.get('--lg-optics'),/popup-rgb/);
 node.dataset.historyOpen='true';const used=new Set();c.surface(node,used,measurement);assert.equal(used.size,0);assert.equal(builds,1);assert.equal(values.has('--lg-optics'),false);
});
