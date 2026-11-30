import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,writeFile,rm} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import vm from 'node:vm';

test('Git preserves packaged bytes with autocrlf enabled, including newly added assets',async()=>{
  const directory=await mkdtemp(path.join(tmpdir(),'adk-offline-git-'));
  const git=(args,input)=>execFileSync('git',args,{cwd:directory,input,encoding:'utf8',windowsHide:true}).trim();
  try{
    git(['init','--quiet']);git(['config','core.autocrlf','true']);
    const bytes=Buffer.from('first line\r\nsecond line\r\n');
    // Confirm this Git environment would normalize CRLF without the repository rule.
    const raw=git(['hash-object','--stdin','--no-filters'],bytes);
    assert.notEqual(git(['hash-object','--stdin','--path','new-source.js'],bytes),raw);
    await writeFile(path.join(directory,'.gitattributes'),await readFile(new URL('../.gitattributes',import.meta.url)));
    await mkdir(path.join(directory,'adk-assets'),{recursive:true});
    for(const name of ['index.html','adk-offline.js','adk-astronomy.js','manifest.json','사용 안내.txt','adk-assets/resource-list.js','adk-assets/new-engine.min.js','adk-assets/new-engine-LICENSE.txt','adk-assets/fonts.css']){
      assert.equal(git(['hash-object','--stdin','--path',name],bytes),raw,`Git changed packaged bytes: ${name}`);
    }
  }finally{await rm(directory,{recursive:true,force:true});}
});

test('every packaged file keeps its bytes through the actual repository Git filters',async()=>{
  const root=fileURLToPath(new URL('../',import.meta.url)),context={window:{}};
  vm.runInNewContext(await readFile(new URL('../adk-assets/resource-list.js',import.meta.url),'utf8'),context);
  const files=context.window.ADKOfflineResources.files;
  const format=execFileSync('git',['rev-parse','--show-object-format'],{cwd:root,encoding:'utf8',windowsHide:true}).trim();
  const ids=execFileSync('git',['hash-object','--stdin-paths'],{cwd:root,input:files.map(f=>f.name).join('\n')+'\n',encoding:'utf8',windowsHide:true}).trim().split(/\r?\n/);
  assert.equal(ids.length,files.length);
  for(let index=0;index<files.length;index++){
    const file=files[index],bytes=await readFile(path.join(root,file.name));
    const raw=createHash(format).update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
    assert.equal(ids[index],raw,`Git changes bytes after package generation: ${file.name}`);
  }
});
