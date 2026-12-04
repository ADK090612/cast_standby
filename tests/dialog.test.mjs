import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
const source=await readFile(new URL('../adk-dialog.js',import.meta.url),'utf8');
function harness(){
 const document={activeElement:null};
 class Element{
  constructor(tag){this.tagName=tag;this.children=[];this.events=new Map();this.dataset={};this.isConnected=true;}
  setAttribute(){} append(...items){for(const item of items){item.parent=this;this.children.push(item);}}focus(){document.activeElement=this;}select(){}showModal(){this.open=true;}close(){this.open=false;}remove(){this.isConnected=false;if(this.parent)this.parent.children=this.parent.children.filter(item=>item!==this);}
  addEventListener(type,fn){this.events.set(type,fn);}removeEventListener(type){this.events.delete(type);}closest(){return this.tagName==='button'?this:null;}
  fire(type,event={}){const e={target:this,prevented:false,preventDefault(){this.prevented=true;},...event};this.events.get(type)?.(e);return e;}
 }
 document.body=new Element('body');document.createElement=tag=>new Element(tag);const previous=new Element('button');previous.focus();const c={document,window:{}};vm.createContext(c);vm.runInContext(source,c);
 const dialog=()=>document.body.children.find(item=>item.tagName==='dialog'),find=(tag)=>dialog().children.flatMap(item=>[item,...item.children]).find(item=>item.tagName===tag);
 return {document,c,previous,dialog,find,flush:()=>new Promise(resolve=>setImmediate(resolve)),button:result=>find('div').children.find(item=>item.dataset.result===result)};
}
test('custom confirmation cancels with Backspace, restores focus and removes its listeners',async()=>{
 const h=harness(),pending=h.c.window.ADKDialog.confirm('확인 내용',{title:'복구 모드 진입',acceptLabel:'진입'});await h.flush();const modal=h.dialog();assert.equal(modal.open,true);assert.equal(h.find('h2').textContent,'복구 모드 진입');assert.equal(h.button('accept').textContent,'진입');assert.equal(h.document.activeElement,h.button('cancel'));assert.equal(modal.fire('keydown',{key:'Backspace'}).prevented,true);assert.equal(await pending,false);assert.equal(h.dialog(),undefined);assert.equal(modal.events.size,0);assert.equal(h.document.activeElement,h.previous);
});
test('custom input returns entered text with Enter and null when cancelled',async()=>{
 const h=harness(),pending=h.c.window.ADKDialog.prompt('이름','기본값');await h.flush();const input=h.find('input');assert.equal(input.value,'기본값');input.value='새 이름';h.dialog().fire('keydown',{key:'Enter',target:input});assert.equal(await pending,'새 이름');const cancelled=h.c.window.ADKDialog.prompt('이름');await h.flush();h.dialog().fire('cancel');assert.equal(await cancelled,null);
});
test('queued dialogs never overlap and confirmation completes only after an explicit response',async()=>{
 const h=harness();let finished=false;const first=h.c.window.ADKDialog.alert('첫 번째').then(value=>{finished=true;return value;}),second=h.c.window.ADKDialog.confirm('두 번째');await h.flush();assert.equal(h.document.body.children.length,1);assert.equal(h.find('p').textContent,'첫 번째');assert.equal(finished,false);h.dialog().fire('click',{target:h.button('accept')});assert.equal(await first,true);await h.flush();assert.equal(h.document.body.children.length,1);assert.equal(h.find('p').textContent,'두 번째');h.dialog().fire('click',{target:h.button('cancel')});assert.equal(await second,false);assert.equal(h.document.body.children.length,0);
});
test('informational notices use the existing application notification system without opening a dialog',()=>{
 const h=harness(),messages=[];h.c.window.addCustomNotification=(...args)=>messages.push(args);h.c.window.ADKDialog.notify('저장 완료');assert.deepEqual(messages[0],['general','알림','저장 완료']);assert.equal(h.dialog(),undefined);
});
test('application sources have no browser alert, confirm or prompt calls',async()=>{
 for(const file of ['adk-app.html','adk-shell.js','adk-kernel.js','adk-recovery.js','adk-update.js','adk-offline.js']){const code=await readFile(new URL('../'+file,import.meta.url),'utf8');assert.doesNotMatch(code,/(?<![\w.])(?:window\.)?(?:alert|confirm|prompt)\s*\(/,file);}
});
