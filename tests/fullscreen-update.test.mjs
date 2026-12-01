import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
const html=await readFile(new URL('../index.html',import.meta.url),'utf8');
function source(name){const pattern=new RegExp('^        (?:async )?function '+name+'\\(','m'),start=html.search(pattern);assert.ok(start>=0,name);const tail=html.slice(start+10),next=tail.search(/^        (?:async )?function /m);assert.ok(next>=0,name);return html.slice(start,start+10+next);}
for(const hosted of [true,false])test((hosted?'fullscreen':'regular')+' installation selects the correct browsing context',()=>{
  const routed=[],navigated=[],location=new URL('https://example.test/app/index.html');location.replace=url=>navigated.push(url);
  const c={URL,window:{location,ADKRuntime:{hostUpdate:url=>{routed.push(url);return hosted;}}},document:{documentElement:{dataset:{}}},alert(){throw Error('Unexpected alert');}};
  vm.createContext(c);vm.runInContext(['isHostedUpdateBlocked','stopHostedAutoUpdate','startUpdateInstallation'].map(source).join('\n'),c);assert.equal(c.startUpdateInstallation(),true);
  assert.equal(routed.length,1);assert.equal(navigated.length,hosted?0:1);assert.equal(new URL(routed[0]).pathname,'/app/adk-update.html');
  assert.equal(c.startUpdateInstallation(),false);assert.equal(routed.length,1);
});
test('fullscreen controls in the reloaded application target the retained owner',async()=>{
  let exits=0,entries=0;const root={requestFullscreen:async()=>entries++},owner={documentElement:root,fullscreenElement:root,exitFullscreen:async()=>{exits++;owner.fullscreenElement=null;}};
  const c={window:{ADKRuntime:{fullscreenDocument:()=>owner}},document:{fullscreenElement:null},console:{warn(){}}};
  vm.createContext(c);vm.runInContext(['fullscreenOwnerDocument','isDocumentFullscreen','toggleFullscreen'].map(source).join('\n'),c);
  assert.equal(c.isDocumentFullscreen(),true);await c.toggleFullscreen();assert.equal(exits,1);assert.equal(c.isDocumentFullscreen(),false);await c.toggleFullscreen();assert.equal(entries,1);
});
test('the iframe fullscreen button delegates exit to its runtime bridge instead of calling the parent API',async()=>{
  let exits=0;const owner={documentElement:{},fullscreenElement:{},exitFullscreen(){throw Error('Cross-frame API call must not occur');}};
  const c={window:{ADKRuntime:{fullscreenDocument:()=>owner,exitFullscreen:async()=>{exits++;}}},document:{fullscreenElement:null},console:{warn(error){throw error;}}};
  vm.createContext(c);vm.runInContext(['fullscreenOwnerDocument','isDocumentFullscreen','toggleFullscreen'].map(source).join('\n'),c);
  await c.toggleFullscreen();assert.equal(exits,1);
});
