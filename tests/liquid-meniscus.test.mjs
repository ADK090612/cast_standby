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

test('기존 공통 설정은 처음에만 시계와 공유하고 전체를 껐던 상태도 유지한다',()=>{
 const previous={enabled:true,clock:true,transparency:28,distortion:72,dispersion:0};
 const migrated=core.preferences(previous);
 assert.deepEqual(migrated.clockGlass,{transparency:28,distortion:72,dispersion:0});
 assert.equal(core.preferences({...previous,enabled:false}).clock,false);
 assert.equal(core.preferences({...previous,clock:false}).clock,false);
 const clockOnly=core.preferences({...migrated,enabled:false,distortion:10});
 assert.equal(clockOnly.clock,true);
 assert.equal(clockOnly.clockGlass.distortion,72);
 assert.equal(clockOnly.distortion,10);
 assert.deepEqual(core.preferences(JSON.parse(JSON.stringify(clockOnly))),clockOnly);
 assert.deepEqual(core.preferences({...previous,clockGlass:{distortion:-10,dispersion:150}}).clockGlass,{transparency:28,distortion:0,dispersion:100});
});

test('일반과 시계의 사용 여부, 슬라이더, 기본값 복원과 시계 편집 취소를 분리한다',()=>{
 const saves=[],c={KEY:'test',core,prefs:core.preferences(),document:{getElementById(){return null;}},sync(){},localStorage:{setItem(k,v){saves.push(JSON.parse(v));}}};
 vm.createContext(c);
 vm.runInContext(part('    const controls=','    function setupTabs()')+'\nfunction edit(){editStart=prefs;}',c);
 c.changeGroup(false,'transparency',81);
 c.changeGroup(false,'enabled',false);
 c.changeGroup(true,'distortion',90);
 c.changeGroup(true,'dispersion',0);
 assert.equal(c.prefs.enabled,false);
 assert.equal(c.prefs.clock,true);
 assert.equal(c.prefs.transparency,81);
 assert.deepEqual(c.prefs.clockGlass,{transparency:62,distortion:90,dispersion:0});
 c.edit();c.changeGroup(true,'enabled',false,true);c.changeGroup(true,'reset',null,true);
 assert.deepEqual(c.prefs.clockGlass,core.preferences().clockGlass);
 assert.equal(saves.length,4);
 c.finishClockEdit(false);
 assert.equal(c.prefs.clockGlass.distortion,90);assert.equal(saves.length,4);
 c.edit();c.changeGroup(true,'transparency',33,true);c.finishClockEdit(true);
 assert.equal(saves.length,5);assert.equal(saves.at(-1).clockGlass.transparency,33);
 c.changeGroup(false,'reset');
 assert.equal(c.prefs.enabled,true);assert.equal(c.prefs.transparency,62);
 assert.equal(c.prefs.clockGlass.transparency,33);
 c.changeGroup(true,'enabled',false);
 assert.equal(c.prefs.clock,false);assert.equal(c.prefs.enabled,true);
});

test('popup optics remain eligible in settings for every theme while lifecycle and user switches still govern them',()=>{
 let settings=false;const c={started:true,stopped:false,prefs:{enabled:true},window:{ADKRuntime:{}},document:{hidden:false,body:{classList:{contains:()=>settings}}},root:{dataset:{theme:'weather'}}};vm.createContext(c);vm.runInContext(part('    function eligible(){','    const bind='),c);
 for(const theme of ['weather','dark','light']){c.root.dataset.theme=theme;settings=false;assert.equal(c.eligible(),theme==='weather');settings=true;assert.equal(c.eligible(),true);}
 c.document.hidden=true;assert.equal(c.eligible(),false);c.document.hidden=false;c.prefs.enabled=false;assert.equal(c.eligible(),false);c.prefs.enabled=true;c.window.ADKRuntime.staged=true;assert.equal(c.eligible(),false);
});

test('settings observes its popup and editor preview while detaching dashboard geometry and text observers',()=>{
 const old={},lens={},preview={},sample={},observed=[],unobserved=[];let disconnected=0;
 const c={prefs:{enabled:true,clock:true},settingsScope:true,surfaceSelector:'home-surfaces',clockSelector:'home-clocks',surfaces:new Set([old]),resizeNodes:new Set([old]),content:{disconnect(){disconnected++;},observe(){throw Error('Hidden dashboard text must stay unobserved');}},resize:{observe:n=>observed.push(n),unobserve:n=>unobserved.push(n)},document:{getElementById(id){assert.equal(id,'liquid-glass-clock-preview');return sample;},querySelectorAll(selector){assert.equal(selector,'#service-status,#liquid-glass-preview');return [lens,preview];}}};
 vm.createContext(c);vm.runInContext(part('    function observeContent(){','    function setRainDrops('),c);c.observeContent();assert.equal(disconnected,1);assert.deepEqual([...c.surfaces],[lens,preview]);assert.deepEqual(observed,[lens,preview,sample]);assert.deepEqual(unobserved,[old]);
});

test('settings painting retains popup refraction while leaving clocks and rain optics suspended',()=>{
 const lens={},usedSurfaces=[],removed=[],c={settingsScope:true,frame:1,eligible:()=>true,needsRainPaint:true,passes:0,root:{dataset:{}},prefs:{clock:true,enabled:true},maskSupported:true,reduced:()=>false,performance:{now:()=>1},window:{},surfaces:new Set([lens]),clocks:new Map(),filters:new Map([['notice',{filter:{remove(){}}}],['home',{filter:{remove:()=>removed.push('home')}}]]),measureContent(nodes){assert.equal(nodes.length,0);return new Map([[lens,{visible:true}]]);},surface(node,used){usedSurfaces.push(node);used.add('notice');},rainSurfaces(){throw Error('No hidden rain optics');},clock(){throw Error('No hidden clock glyph generation');},applyLighting(){}};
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

test('only the settings preview reuses live panel optics inside the settings modal',()=>{
 const values=new Map(),node={dataset:{},matches:s=>s==='#liquid-glass-preview',closest:()=>({}),hasAttribute:()=>false,style:{getPropertyValue:k=>values.get(k)||'',setProperty:(k,v)=>values.set(k,v),removeProperty:k=>values.delete(k)}};
 let maps=0;const filters=new Map(),c={core,prefs:core.preferences(),geometry:new Map([[node,{width:176,height:176}]]),filters,surfaceEntries:new Map(),reduced:()=>false,svgBackdrops:true,normalImage(){maps++;return {normal:'shared-panel-map'};},makeFilter(key,w,h,image,scale){const entry={id:'preview',scale};filters.set(key,entry);return entry;},tuneFilter(entry,scale){entry.scale=scale;}};
 vm.runInNewContext(part('    function surface(','    function rainSurfaces('),c);const measurement={visible:true,width:176,height:176,radius:38};c.surface(node,new Set(),measurement);assert.equal(maps,1);assert.match(values.get('--lg-optics'),/preview/);const first=[...filters.values()][0].scale;
 c.prefs=core.preferences({distortion:100,transparency:100});c.surface(node,new Set(),measurement);assert.equal(maps,1);assert.ok([...filters.values()][0].scale>first);assert.ok(Number(values.get('--lg-cover'))<.113);
 c.prefs=core.preferences({distortion:0});const used=new Set();c.surface(node,used,measurement);assert.equal(used.size,0);assert.doesNotMatch(values.get('--lg-optics'),/url/);
 node.matches=()=>false;c.surface(node,new Set(),measurement);assert.equal(values.has('--lg-optics'),false,'ordinary settings cards remain outside the optics renderer');
});

test('preview motion pauses outside its editor, hidden tabs, reduced effects and shutdown',()=>{
 let settings=true,shown=true,low=false;const c={started:true,stopped:false,window:{ADKRuntime:{}},root:{dataset:{}},document:{hidden:false,body:{classList:{contains:()=>settings}},getElementById:()=>({classList:{contains:()=>!shown}})},reduced:()=>low};
 vm.runInNewContext(part('    function syncPreviewMotion(){','    function refresh(){'),c);const check=value=>{c.syncPreviewMotion();assert.equal(c.root.dataset.liquidPreviewMotion,String(value));};check(true);settings=false;check(false);settings=true;shown=false;check(false);shown=true;low=true;check(false);low=false;c.document.hidden=true;check(false);c.document.hidden=false;c.stopped=true;check(false);
});

test('entering schedule lenses can prewarm at zero opacity without bypassing hidden ancestors',()=>{
 const parent={style:{display:'block',visibility:'visible',opacity:'1'},parentElement:null},node={hidden:false,offsetWidth:100,offsetHeight:40,parentElement:parent,matches:()=>true,style:{display:'block',visibility:'visible',opacity:'0'},getBoundingClientRect:()=>({left:20,right:120,top:20,bottom:60})};
 const c={geometry:new WeakMap(),innerWidth:1000,innerHeight:800,getComputedStyle:n=>n.style};vm.runInNewContext(part('    function visible(node){','    function pillTransition('),c);assert.equal(c.visible(node),true);parent.style.opacity='0';assert.equal(c.visible(node),false);parent.style.opacity='1';parent.style.display='none';assert.equal(c.visible(node),false);parent.style.display='block';node.matches=()=>false;assert.equal(c.visible(node),false);
});

test('capillary height has a smooth crest across diagonal nearest-edge switches',()=>{
 const p=core.capillaryProfile(176,176,38);
 for(const centre of [38,48,58,68]){
  const height=offset=>p.heights[(centre-offset)*p.width+centre+offset],inner=Math.abs(height(0)-height(1)),outer=Math.abs(height(1)-height(2));
  assert.ok(inner<outer*.5,'a smooth diagonal cross-section eases to zero slope instead of forming a crease');
  assert.ok(Math.abs(height(1)-height(-1))<.0001);assert.ok(Math.abs(height(2)-height(-2))<.0001);
 }
});
