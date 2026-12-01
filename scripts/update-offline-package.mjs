// Run after changing a packaged file: node scripts/update-offline-package.mjs
import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {fileURLToPath} from 'node:url';
import path from 'node:path';

const root=fileURLToPath(new URL('../',import.meta.url));
// The application is the source of truth for the lightweight entry's release metadata.
const app=await readFile(path.join(root,'adk-app.html'),'utf8'),entry=await readFile(path.join(root,'index.html'),'utf8');
let synced=entry;
for(const [id,attribute] of [['app-version-text','version'],['app-build-number','build']]){
  const value=app.match(new RegExp('id="'+id+'"[^>]*data-'+attribute+'="([^"]+)"'))?.[1];
  if(!value)throw Error('Application release metadata missing: '+id);
  synced=synced.replace(new RegExp('(<p id="'+id+'" data-'+attribute+'=")[^"]+(">)[^<]*(</p>)'),(_all,start,middle,end)=>start+value+middle+value+end);
}
if(synced!==entry)await writeFile(path.join(root,'index.html'),synced);
const listName='adk-assets/resource-list.js',packageName='adk-package-data.js';
const source=await readFile(path.join(root,listName),'utf8');
const resources=JSON.parse(source.replace(/^\s*window\.ADKOfflineResources\s*=\s*/,'').replace(/;\s*$/,''));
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
resources.revision=hash(JSON.stringify(resources.files.filter(file=>file.sha256).map(({name,sha256})=>({name,sha256}))));
const list=Buffer.from('window.ADKOfflineResources='+JSON.stringify(resources)+';\n');
contents.set(listName,list);
const archive={files:resources.files.filter(file=>file.name!==packageName).map(file=>({name:file.name,base64:contents.get(file.name).toString('base64')}))};
const encoded=gzipSync(Buffer.from(JSON.stringify(archive)),{level:9}).toString('base64');
// Prepare both artifacts before writing so read/compression failures leave the previous package intact.
await writeFile(path.join(root,listName),list);
await writeFile(path.join(root,packageName),'window.ADKOfflinePackageData='+JSON.stringify(encoded)+';\n');
console.log(`Updated ${archive.files.length} packaged files; revision ${resources.revision}`);
