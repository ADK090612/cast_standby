// Run after changing a packaged file: node scripts/update-offline-package.mjs
import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {buildStyles} from './build-styles.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
await buildStyles();
// The application is the source of truth for the lightweight entry's release metadata.
const kernel=JSON.parse(await readFile(path.join(root,'adk-kernel-version.json'),'utf8'));
if(!/^\d+(\.\d+)*$/.test(kernel.version)||!kernel.build||kernel.protocol!==1)throw Error('Invalid kernel version metadata');
let app=await readFile(path.join(root,'adk-app.html'),'utf8');
const entry=await readFile(path.join(root,'index.html'),'utf8');
for(const [id,attribute,value] of [['kernel-version-text','version',kernel.version],['kernel-build-number','build',kernel.build]])app=app.replace(new RegExp('(<p id="'+id+'" data-'+attribute+'=")[^"]+(">)[^<]*(</p>)'),(_all,start,middle,end)=>start+value+middle+value+end);
await writeFile(path.join(root,'adk-app.html'),app);
let synced=entry;
for(const [id,attribute] of [['app-version-text','version'],['app-build-number','build'],['kernel-version-text','version'],['kernel-build-number','build']]){
  const value=app.match(new RegExp('id="'+id+'"[^>]*data-'+attribute+'="([^"]+)"'))?.[1];
  if(!value)throw Error('Application release metadata missing: '+id);
  synced=synced.replace(new RegExp('(<p id="'+id+'" data-'+attribute+'=")[^"]+(">)[^<]*(</p>)'),(_all,start,middle,end)=>start+value+middle+value+end);
}
if(synced!==entry)await writeFile(path.join(root,'index.html'),synced);
const listName='adk-assets/resource-list.js',packageName='adk-package-data.js';
const source=await readFile(path.join(root,listName),'utf8');
const resources=JSON.parse(source.replace(/^\s*window\.ADKOfflineResources\s*=\s*/,'').replace(/;\s*$/,''));
for(const file of resources.files)if(file.name==='adk-assets/tailwind.js'){file.name='adk-assets/tailwind.css';file.type='text/css;charset=utf-8';}
if(!resources.files.some(file=>file.name==='adk-assets/tailwind.css'))resources.files.push({name:'adk-assets/tailwind.css',type:'text/css;charset=utf-8'});
for(const name of ['adk-kernel.js','adk-recovery.js','adk-dialog.js','adk-air-quality.js','adk-kernel-version.json','adk-assets/licenses/Pretendard-OFL.txt','adk-assets/licenses/Tailwind-MIT.txt'])if(!resources.files.some(file=>file.name===name))resources.files.push({name,type:name.endsWith('.json')?'application/json':name.endsWith('.txt')?'text/plain;charset=utf-8':'text/javascript;charset=utf-8'});
if(resources.files.some(file=>file.name==='adk-shell.js'))resources.abcProtocol=1;
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const contents=new Map();
for(const file of resources.files) {
  const relative=path.relative(root,path.resolve(root,file.name));
  if(relative.startsWith('..')||path.isAbsolute(relative))throw Error(`Invalid resource path: ${file.name}`);
  if(file.name===listName||file.name===packageName){delete file.sha256;continue;}
  const bytes=await readFile(path.join(root,file.name));
  contents.set(file.name,bytes);
  file.sha256=hash(bytes);
}
const version=contents.get('index.html')?.toString('utf8').match(/id="app-version-text"[^>]*data-version="([^"]+)"/)?.[1];
if(!version)throw Error('Current app version was not found');
resources.appVersion=version;
resources.appBuild=app.match(/id="app-build-number"[^>]*data-build="([^"]+)"/)?.[1];
const kernelNames=['adk-kernel.js','adk-recovery.js','adk-kernel-version.json','adk-update.html','adk-update.js','adk-assets/adk-logo.svg','icon-192.png','adk-assets/fonts/9599f12fd42fc0bce1cd50b47a0c022e108d7aa64dd0d1bb0ed44f3282d900b4.woff2'];
resources.kernel={...kernel,revision:hash(JSON.stringify(resources.files.filter(file=>kernelNames.includes(file.name)).map(({name,sha256})=>({name,sha256})))),files:kernelNames};
resources.revision=hash(JSON.stringify(resources.files.filter(file=>file.sha256).map(({name,sha256})=>({name,sha256}))));
const list=Buffer.from('window.ADKOfflineResources='+JSON.stringify(resources)+';\n');
contents.set(listName,list);
const archive={files:resources.files.filter(file=>file.name!==packageName).map(file=>({name:file.name,base64:contents.get(file.name).toString('base64')}))};
const encoded=gzipSync(Buffer.from(JSON.stringify(archive)),{level:9}).toString('base64');
// Prepare both artifacts before writing so read/compression failures leave the previous package intact.
await writeFile(path.join(root,listName),list);
await writeFile(path.join(root,packageName),'window.ADKOfflinePackageData='+JSON.stringify(encoded)+';\n');
console.log(`Updated ${archive.files.length} packaged files; revision ${resources.revision}`);
