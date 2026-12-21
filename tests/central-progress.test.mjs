import test from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';import {readFile} from 'node:fs/promises';
const source=await readFile(new URL('../adk-service-status.js',import.meta.url),'utf8');
const waveSource=source.slice(source.indexOf('    function stopProgressWaves()'),source.indexOf('    function report('));
function harness(){
 const animations=[],children=[],classes=new Set(),fill={style:{width:'37%'},querySelector(){},animate(){},appendChild(n){children.push(n);}};
 const surface={classList:{contains:name=>classes.has(name)},querySelector:()=>fill};let sample=0;
 const c={Math:Object.assign(Object.create(Math),{random:()=>((++sample*37)%100)/100}),allowed:()=>true,historyOpen:false,progressMotion:{matches:false},progressWaves:[],node:{querySelector:()=>surface},document:{hidden:false,body:{classList:{contains:name=>classes.has(name)}},createElement(){return {className:'',setAttribute(){},remove(){this.removed=true;},animate(frames,options){const a={frames,options,onfinish:null,cancel(){this.cancelled=true;}};animations.push(a);return a;}};}}};
 vm.runInNewContext(waveSource,c);return {c,animations,classes,children,fill};
}
test('three native waves vary randomly without changing the authoritative progress width or adding timers',()=>{
 const h=harness();h.c.syncProgressWaves();h.c.syncProgressWaves();assert.equal(h.children.length,3);assert.equal(h.c.progressWaves.length,3);assert.equal(h.fill.style.width,'37%');
 assert.notDeepEqual(h.animations[0].frames,h.animations[1].frames);for(const a of h.animations){assert.ok(a.options.duration>=5200&&a.options.duration<=8800);assert.ok(a.frames.every(f=>Object.keys(f).every(k=>['transform','opacity'].includes(k))));}assert.doesNotMatch(waveSource,/set(?:Timeout|Interval)|requestAnimationFrame|getBoundingClientRect/);
});
test('wave renewal starts from its previous endpoint and stale completions cannot restart hidden work',()=>{
 const h=harness();h.c.syncProgressWaves();const old=h.animations[0],last=old.frames.at(-1);old.onfinish();assert.deepEqual(h.animations.at(-1).frames[0],last);assert.equal(old.cancelled,true);assert.equal(h.c.progressWaves.length,3);
 const stale=h.animations.at(-1).onfinish;h.c.document.hidden=true;h.c.syncProgressWaves();assert.equal(h.c.progressWaves.length,0);assert.ok(h.children.every(n=>n.removed));const count=h.animations.length;stale();assert.equal(h.animations.length,count);
});
test('hidden progress, history mode, reduced motion and low performance create no wave animations',()=>{
 for(const disable of [h=>h.classes.add('hidden'),h=>h.c.historyOpen=true,h=>h.c.progressMotion.matches=true,h=>h.classes.add('low-performance-mode')]){const h=harness();disable(h);h.c.syncProgressWaves();assert.equal(h.animations.length,0);}
});
test('cache uses the same three waves, yielding to the update and stopping while paused or hidden',()=>{
 const h=harness(),update=h.c.node.querySelector(),cacheFill={...h.fill,style:{width:'43%'}};
 const cache={hidden:false,dataset:{phase:'running'},querySelector:()=>cacheFill};
 h.c.node.querySelector=selector=>selector==='#cache-notification'?cache:update;
 const active=()=>{h.c.syncProgressWaves();return h.c.progressWaves.length;};
 h.classes.add('hidden');
 assert.equal(active(),3);assert.equal(h.c.progressWaves[0].fill,cacheFill);
 h.classes.clear();
 assert.equal(active(),3);assert.equal(h.c.progressWaves[0].fill,h.fill);
 assert.ok(h.animations.slice(0,3).every(a=>a.cancelled));
 h.classes.add('hidden');
 assert.equal(active(),3);assert.equal(h.c.progressWaves[0].fill,cacheFill);
 for(const phase of ['paused','cancelling','complete']){
  cache.dataset.phase=phase;assert.equal(active(),0);
  cache.dataset.phase='running';assert.equal(active(),3);
 }
 cache.hidden=true;assert.equal(active(),0);assert.equal(cacheFill.style.width,'43%');
 assert.ok(h.children.every(child=>child.removed));
});

test('simultaneous media and update waves have independent progress and lifetimes',()=>{
 const h=harness(),media={...h.fill,style:{width:'68%'}};
 h.c.mediaWaves=[];h.c.mediaProgressFill=null;
 h.c.syncProgressWaves();h.c.setMediaProgress(media);h.c.setMediaProgress(media);
 assert.equal(h.animations.length,6);assert.equal(h.c.mediaWaves.length,3);
 h.c.historyOpen=true;h.c.refreshWaves();
 assert.equal(h.c.progressWaves.length,0);assert.equal(h.c.mediaWaves.length,3);
 h.c.historyOpen=false;h.c.refreshWaves();h.c.setMediaProgress(null);
 assert.equal(h.c.progressWaves.length,3);assert.equal(h.c.mediaWaves.length,0);
 h.c.setMediaProgress(media);h.classes.add('low-performance-mode');h.c.refreshWaves();
 assert.equal(h.c.progressWaves.length+h.c.mediaWaves.length,0);
 h.classes.clear();h.c.refreshWaves();assert.equal(h.c.mediaWaves.length,3);
 h.c.progressMotion.matches=true;h.c.refreshWaves();assert.equal(h.c.mediaWaves.length,0);
 assert.equal(media.style.width,'68%');assert.equal(h.fill.style.width,'37%');
});
