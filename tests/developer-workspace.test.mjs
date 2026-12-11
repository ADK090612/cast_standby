import test from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';import {readFile} from 'node:fs/promises';
const html=await readFile(new URL('../adk-app.html',import.meta.url),'utf8');
const source=html.slice(html.indexOf('        function renderDeveloperWorkspaceStatus()'),html.indexOf('        function setupDeveloperOptions()'));
function harness(){
    const nodes=new Map(),tabs=['diagnostics','weather','content','updates'].map(name=>({dataset:{devTab:name},attrs:{},listeners:{},setAttribute(k,v){this.attrs[k]=v;},addEventListener(k,v){this.listeners[k]=v;},focus(){this.focused=true;}})),panels=tabs.map(tab=>({id:'dev-panel-'+tab.dataset.devTab,hidden:false}));
    const root={dataset:{devActive:'diagnostics'},querySelector:s=>tabs.find(tab=>s.includes('"'+tab.dataset.devTab+'"')),querySelectorAll:s=>s==='[data-dev-tab]'?tabs:panels,addEventListener(){}};
    nodes.set('developer-options-view',root);nodes.set('dev-session-status',{});nodes.set('dev-connection-status',{});
    const context={document:{getElementById:id=>nodes.get(id)},window:{},Date,developerNotificationIds:new Set(),developerNotificationTimer:null,developerOptionsEnabled:true,developerClockOverride:null,developerTimeZone:'Asia/Seoul',developerWeatherOverride:null,developerMealOverride:null,developerScheduleOverride:null,developerUpdateSimulationActive:false,developerBroadcastPreviewActive:false};
    vm.runInNewContext(source,context);context.setupDeveloperWorkspace();return {context,nodes,tabs,panels,root};
}
test('developer tabs retain controls, show one panel, and support roving keyboard focus',()=>{
    const h=harness();h.panels[1].unsaved='kept';let prevented=false;h.tabs[0].listeners.keydown({key:'ArrowRight',preventDefault(){prevented=true;}});assert.equal(prevented,true);assert.equal(h.root.dataset.devActive,'weather');assert.equal(h.tabs[1].attrs['aria-selected'],'true');assert.equal(h.tabs[1].focused,true);assert.deepEqual(h.panels.map(panel=>panel.hidden),[true,false,true,true]);h.tabs[1].listeners.keydown({key:'End',preventDefault(){}});assert.equal(h.root.dataset.devActive,'updates');h.context.selectDeveloperPanel('weather');assert.equal(h.panels[1].unsaved,'kept');
});
test('clock presets include seconds and use rounded hour/day/year boundaries without applying overrides',()=>{
    const {context}=harness();const now=new Date(2026,11,10,10,20,30);assert.match(context.developerClockPreset('seconds',now),/T12:34:57$/);assert.match(context.developerClockPreset('minutes',now),/T12:34:59$/);assert.match(context.developerClockPreset('hours',now),/T12:59:59$/);assert.match(context.developerClockPreset('day',now),/^2026-12-10T23:59:59$/);assert.equal(context.developerClockPreset('year',now),'2026-12-31T23:59:59');assert.equal(context.developerClockOverride,null);
});
test('session status accurately lists independent overrides and hides them after restoration',()=>{
    const h=harness();h.context.developerMealOverride={mode:'empty'};h.context.window.__dashboardDeveloperSceneOverride={active:true};h.context.renderDeveloperWorkspaceStatus();assert.equal(h.nodes.get('dev-session-status').textContent,'시험 중 · 급식 · 날씨 배경');h.context.developerMealOverride=null;h.context.window.__dashboardDeveloperSceneOverride=null;h.context.renderDeveloperWorkspaceStatus();assert.equal(h.nodes.get('dev-session-status').textContent,'적용 중인 시뮬레이션 없음');
});
test('restoring all simulations preserves captured diagnostic records',()=>{
    const start=html.indexOf('        function resetDeveloperSimulations()'),end=html.indexOf('        function populateDeveloperBroadcastPreviews',start),nodes=new Map();
    const records=['captured log'];let cleared=0,clockRefresh=0,sceneEvents=0;
    const context={window:{location:{href:'https://example.test/adk-app.html'},ADKDiagnostics:{reset(){records.length=0;}},ADKServiceStatus:{clearSimulation(){cleared++;}},dispatchEvent(){sceneEvents++;}},URL,Event,sessionStorage:{removeItem(){}},document:{getElementById(id){if(!nodes.has(id))nodes.set(id,{});return nodes.get(id);}},developerFullscreenTestWindow:null,developerClockOverride:{at:1},developerTimeZone:'UTC',developerWeatherOverride:null,developerMealOverride:null,developerScheduleOverride:null,developerBroadcastPreviewActive:false,clearDeveloperUpdateSimulation(){},updateTime(){clockRefresh++;},fetchManchon3DongWeather(){},fetchTodayMeal(){},fetchApiSchedules(){}};
    vm.runInNewContext(html.slice(start,end),context);context.resetDeveloperSimulations();assert.deepEqual(records,['captured log']);assert.equal(context.developerClockOverride,null);assert.equal(context.developerTimeZone,'Asia/Seoul');assert.equal(cleared,1);assert.equal(clockRefresh,1);assert.equal(sceneEvents,1);
});
