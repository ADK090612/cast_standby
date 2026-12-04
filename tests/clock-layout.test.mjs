import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
const html=await readFile(new URL('../adk-app.html',import.meta.url),'utf8');
function source(name){
  const start=html.indexOf('        function '+name+'('),tail=html.slice(start+10),next=tail.search(/^        (?:function |const infoCardsStorageKey)/m);
  assert.ok(start>=0&&next>0,name);return html.slice(start,start+10+next);
}
function harness(){
  const frames=new Map(),values=new Map(),targets=new Map();let next=0,writes=0,painted=0;
  function style(){const values=new Map();return {setProperty:(key,value)=>values.set(key,value),removeProperty:key=>values.delete(key),getPropertyValue:key=>values.get(key)||''};}
  function node(id){const classes=new Set(),child={style:style()};return {id,style:style(),classList:{add:name=>classes.add(name),remove:name=>classes.delete(name),contains:name=>classes.has(name)},matches:selector=>selector==='#'+id,querySelector:()=>child,querySelectorAll:()=>[child]};}
  for(const id of ['simple-weather-clock','weather-modern-clock','default-clock-widget'])targets.set(id,node(id));
  const layouts={simple:{x:.32,y:.08,w:.36,h:.24},modern:{x:.1,y:.2,w:.5,h:.25}};values.set('clock-layouts',JSON.stringify(layouts));
  const c={window:{innerWidth:1280,innerHeight:800,ADKRuntime:{staged:false,stopped:false},requestAnimationFrame:callback=>{const id=++next;frames.set(id,callback);return id;}},document:{documentElement:{clientWidth:1280,clientHeight:800,dataset:{weatherDesign:'simple'}},getElementById:id=>targets.get(id),querySelectorAll:()=>[]},
    clockLayoutStorageKey:'clock-layouts',lastAppliedClockDesign:'',clockLayoutFrame:0,clockEditor:null,clockEditorRect:null,clockEditorViewport:null,clockEditorClockRect:null,clockEditorMode:null,clockEditorStart:null,selectedInfoCardId:null,
    readClockPreferences:()=>({layout:'date-top'}),localStorage:{getItem:key=>values.get(key),setItem:(key,value)=>{writes++;values.set(key,value);}},
    paintClockEditorBox:()=>painted++,positionClockEditorControls(){},applyInfoCardRect(){},getComputedStyle:()=>({display:'flex',visibility:'visible'})};
  vm.createContext(c);vm.runInContext(['currentClockDesign','clockTargets','readClockLayouts','clearClockLayoutStyle','applyClockRect','applySavedClockLayout','clockLayoutViewport','scaleClockEditorRect','refreshClockLayout','scheduleClockLayout'].map(source).join('\n'),c);
  const resize=(width,height)=>{c.window.innerWidth=width;c.window.innerHeight=height;c.document.documentElement.clientWidth=width;c.document.documentElement.clientHeight=height;};
  const flush=()=>{const jobs=[...frames.values()];frames.clear();jobs.forEach(callback=>callback());};
  const rect=(id='simple-weather-clock')=>Object.fromEntries(['left','top','width','height'].map(key=>[key,parseFloat(targets.get(id).style.getPropertyValue(key))]));
  return {c,targets,values,frames,layouts,resize,flush,rect,get writes(){return writes;},get painted(){return painted;}};
}

test('saved clock geometry follows viewport changes without creating an editor or writing preferences',()=>{
  const h=harness();h.c.applySavedClockLayout();const saved=h.values.get('clock-layouts');
  for(const [width,height] of [[1920,1080],[900,1440],[2880,1800],[1280,800]]){
    h.resize(width,height);h.c.scheduleClockLayout();h.flush();assert.deepEqual(h.rect(),{left:.32*width,top:.08*height,width:.36*width,height:.24*height});
  }
  assert.equal(h.c.clockEditor,null);assert.equal(h.writes,0);assert.equal(h.values.get('clock-layouts'),saved);
});

test('a hidden or staged B cannot replace clock geometry with zero-viewport fallback values',()=>{
  const h=harness();h.c.applySavedClockLayout();const previous=h.rect();h.resize(0,0);
  h.c.applySavedClockLayout();h.c.applyClockRect(h.targets.get('simple-weather-clock'),{left:0,top:0,width:0,height:0});h.c.scheduleClockLayout();
  assert.deepEqual(h.rect(),previous);assert.equal(h.frames.size,0);
  h.resize(300,150);h.c.window.ADKRuntime.staged=true;h.c.applySavedClockLayout();h.c.scheduleClockLayout();assert.deepEqual(h.rect(),previous);assert.equal(h.frames.size,0);
  h.resize(1920,1080);h.c.window.ADKRuntime.staged=false;h.c.scheduleClockLayout();h.flush();assert.equal(h.rect().left,.32*1920);assert.equal(h.writes,0);
});

test('resize, fullscreen and activation bursts share one frame and schedule no steady work',()=>{
  const h=harness();for(let n=0;n<20;n++)h.c.scheduleClockLayout();assert.equal(h.frames.size,1);h.flush();assert.equal(h.frames.size,0);assert.equal(h.c.clockLayoutFrame,0);
  h.c.window.ADKRuntime.stopped=true;h.c.scheduleClockLayout();assert.equal(h.frames.size,0);
});

test('the clock editor rescales its draft and live clock together without saving the draft',()=>{
  const h=harness();h.c.clockEditor={hidden:false};h.c.clockEditorTarget=h.targets.get('simple-weather-clock');h.c.clockEditorRect={left:320,top:80,width:480,height:200};h.c.clockEditorClockRect={...h.c.clockEditorRect};h.c.clockEditorViewport={width:1280,height:800};h.c.clockEditorMode='move';h.c.clockEditorStart={};
  h.resize(1920,1080);h.c.scheduleClockLayout();h.flush();assert.deepEqual(h.rect(),{left:480,top:108,width:720,height:270});assert.equal(h.painted,1);assert.equal(h.writes,0);assert.equal(h.c.clockEditorMode,null);assert.equal(h.c.clockEditorStart,null);
});

test('switching clock design clears the previous custom geometry and restores the other design',()=>{
  const h=harness();h.c.applySavedClockLayout();h.c.document.documentElement.dataset.weatherDesign='modern';h.c.refreshClockLayout();
  assert.equal(h.targets.get('simple-weather-clock').style.getPropertyValue('left'),'');assert.deepEqual(h.rect('weather-modern-clock'),{left:128,top:160,width:640,height:200});
  h.c.document.documentElement.dataset.weatherDesign='default';h.c.refreshClockLayout();assert.equal(h.targets.get('default-clock-widget').classList.contains('clock-layout-applied'),false);assert.equal(h.writes,0);
});

test('clock bounds fit small viewports and invalid rectangles cannot corrupt a valid position',()=>{
  const h=harness(),target=h.targets.get('simple-weather-clock');h.resize(80,30);h.c.applyClockRect(target,{left:999,top:999,width:300,height:200});assert.deepEqual(h.rect(),{left:0,top:0,width:80,height:30});
  h.c.applyClockRect(target,{left:NaN,top:1,width:20,height:20});assert.deepEqual(h.rect(),{left:0,top:0,width:80,height:30});
});
