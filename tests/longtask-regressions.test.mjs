import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
const glass=await readFile(new URL('../adk-liquid-glass.js',import.meta.url),'utf8'),html=await readFile(new URL('../adk-app.html',import.meta.url),'utf8');
const section=(source,start,end)=>source.slice(source.indexOf(start),source.indexOf(end,source.indexOf(start)));

test('a full glass pass measures every surface and glyph before its first style write',()=>{
 const events=[],box={width:120,height:30,left:2,top:4},node=id=>({id,closest:()=>null,get offsetWidth(){events.push('read:'+id);return 120;},get offsetHeight(){events.push('read:'+id);return 30;}}),surface=node('card'),clock=node('time');
 const c={settingsScope:false,window:{},surfaces:new Set([surface]),clockSelector:'clock',geometry:new Map(),visible:n=>{events.push('read:'+n.id);return true;},getComputedStyle:n=>{events.push('read:'+n.id);return {fontSize:'20px',fontFamily:'sans-serif',fontWeight:'800',fontStyle:'normal',letterSpacing:'0px',opacity:'1',borderTopLeftRadius:'10px'};},document:{querySelectorAll:()=>[clock],createRange:()=>({selectNodeContents(){},getBoundingClientRect(){events.push('read:range');return box;}})},root:{dataset:new Proxy({},{set(o,k,v){events.push('write:'+k);o[k]=v;return true;}})},frame:null,needsRainPaint:true,passes:0,lastCost:0,performance:{now:()=>0},eligible:()=>true,reduced:()=>false,prefs:{enabled:true,clock:true},maskSupported:true,filters:new Map(),clocks:new Map(),surface(n,used,m){assert.equal(m.width,120);events.push('write:surface');},clock(n,used,m){assert.equal(m.textRect,box);events.push('write:clock');},rainSurfaces(){},applyLighting(){}};
 vm.createContext(c);vm.runInContext(section(glass,'    function measureContent(','    function surface(')+section(glass,'    function paint(){','    function requestFrame('),c);c.paint();
 const firstWrite=events.findIndex(e=>e.startsWith('write:'));assert.ok(firstWrite>0);assert.ok(events.slice(firstWrite).every(e=>!e.startsWith('read:')),'no layout reads after optical style writes');
});

test('content refresh retains existing resize subscriptions and observes only newly added nodes',()=>{
 const a={},b={closest:()=>null},d={},resizeNodes=new Set(),surfaces=new Set();let nodes=[a],observed=0,unobserved=0;
 const c={settingsScope:false,prefs:{enabled:true,clock:true},resizeNodes,surfaces,surfaceSelector:'surfaces',clockSelector:'clocks',resize:{observe(){observed++;},unobserve(){unobserved++;},disconnect(){throw Error('Repeated disconnect resets initial resize notifications');}},content:{disconnect(){},observe(){}},document:{querySelectorAll:selector=>selector==='surfaces'?nodes:[b],getElementById:()=>({})}};
 vm.createContext(c);vm.runInContext(section(glass,'    function observeContent(){','    function setRainDrops('),c);
 for(let i=0;i<100;i++)c.observeContent();assert.equal(observed,2);assert.equal(unobserved,0);nodes=[d];c.observeContent();assert.equal(observed,3);assert.equal(unobserved,1);assert.equal(resizeNodes.size,2);
});

test('unchanged info cards do not rewrite text, image or optical styles, but edits and placement remain live',()=>{
 let writes=0,events=0;const css=()=>new Proxy({setProperty(){writes++;}},{set(o,k,v){writes++;o[k]=v;return true;}}),image=new Proxy({getAttribute:()=> 'qr.png',style:css()},{set(o,k,v){writes++;o[k]=v;return true;}}),text=new Proxy({style:css()},{set(o,k,v){writes++;o[k]=v;return true;}}),node={style:css(),querySelector:s=>s==='img'?image:text,getBoundingClientRect:()=>({height:180}),classList:{toggle(){}}};
 const card={id:'qr',width:160,imageBorderWidth:6,imageBorderColor:'#fff',imageRadius:4,autoColor:false,background:'#123',radius:20,image:'qr.png',imageWidth:100,imageHeight:100,text:'caption',fontSize:12,color:'#fff',fontWeight:700,align:'center',position:{x:.5,y:.5}};
 const c={currentInfoCards:()=>[card],infoCardInsets:()=>({left:0,right:0,top:0,bottom:0}),infoCardNodes:new Map([['qr',node]]),infoCardPaints:new WeakMap(),infoCardLayer:{children:[node]},infoCardDraft:null,selectedInfoCardId:null,innerWidth:800,innerHeight:600,window:{dispatchEvent:()=>events++},Event:class{},document:{getElementById:()=>null}};
 vm.createContext(c);vm.runInContext(section(html,'        function renderInfoCards(){','        function paintClockEditorBox(){'),c);c.renderInfoCards();writes=events=0;for(let i=0;i<60;i++)c.renderInfoCards();assert.equal(writes,0);assert.equal(events,0);
 c.innerWidth=900;c.renderInfoCards();assert.equal(node.style.left,'370px');assert.equal(events,1);assert.equal(text.textContent,'caption');card.text='edited';c.renderInfoCards();assert.equal(text.textContent,'edited');assert.equal(events,2);
});

test('resize-triggered card layout is coalesced to one animation frame and pending work is cancelled on stop',()=>{
 const callbacks=[];let paints=0,refreshes=0;const c={window:{ADKRuntime:{stopped:false},addEventListener(type,handler){this.stop=handler;}},infoCardLayoutFrame:null,requestAnimationFrame:fn=>(callbacks.push(fn),callbacks.length),cancelAnimationFrame:()=>callbacks.length=0,clockEditor:{hidden:true},selectedInfoCardId:'qr',renderInfoCards:()=>paints++,refreshSelectedInfoCard:()=>refreshes++};
 vm.createContext(c);vm.runInContext(section(html,'        function queueInfoCardLayout(){',"        infoCardLayer.id="),c);
 for(let i=0;i<100;i++)c.queueInfoCardLayout();assert.equal(callbacks.length,1);callbacks.shift()();assert.equal(paints,1);c.clockEditor.hidden=false;c.queueInfoCardLayout();callbacks.shift()();assert.equal(refreshes,1);assert.equal(paints,1);c.queueInfoCardLayout();c.window.stop();assert.equal(callbacks.length,0);
});
