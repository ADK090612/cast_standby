// Refresh the bundled, official Damti timetable before packaging a release.
// Usage: node scripts/update-transit-data.mjs [--source-dir <downloaded-source-directory>]
import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import path from 'node:path';

const clean=value=>value.replace(/<[^>]*>/g,' ').replace(/&nbsp;/g,' ').replace(/\s+/g,' ').trim();
export function csvRows(text){
  const rows=[];let row=[],cell='',quoted=false;
  for(let i=0;i<text.length;i++){
    const c=text[i];
    if(c==='"'){if(quoted&&text[i+1]==='"'){cell+='"';i++;}else quoted=!quoted;}
    else if(!quoted&&(c===','||c==='\n')){row.push(cell.trim());cell='';if(c==='\n'){rows.push(row);row=[];}}
    else if(c!=='\r')cell+=c;
  }
  if(quoted)throw Error('Unclosed CSV field');
  if(cell||row.length){row.push(cell.trim());rows.push(row);}
  return rows;
}
export function parseTimetableCsv(text,direction){
  const rows=csvRows(text.replace(/^\uFEFF/,''));
  if(rows[0]?.slice(0,3).join(',')!=='요일별,역명,구분')throw Error('Unexpected DTRO CSV columns');
  const days={};
  for(const [prefix,day] of [['평일','WEEKDAY'],['토요일','SAT'],['휴일','HOLIDAY']]){
    const matches=rows.filter(row=>row[0].startsWith(prefix)&&row[1]==='담티'&&row[2]==='도착');
    if(matches.length!==1)throw Error('Missing or duplicate Damti arrival row: '+day);
    const row=matches[0],trains=[];
    for(let column=3;column<row.length;column++){
      const time=row[column];if(!time||time==='-')continue;
      const match=time.match(/^(\d{1,2}):([0-5]\d):([0-5]\d)$/);
      if(!match||Number(match[1])>25)throw Error('Invalid DTRO arrival time');
      let seconds=Number(match[1])*3600+Number(match[2])*60+Number(match[3]);
      if(seconds<3*3600)seconds+=86400;
      const stops=rows.filter(r=>r[0].startsWith(prefix)&&r[2]==='도착'&&/^\d{1,2}:\d{2}:\d{2}$/.test(r[column]||''));
      const destination=(direction==='UP'?stops[0]:stops.at(-1))?.[1];
      if(!destination)throw Error('Missing train destination');
      trains.push({seconds,destination});
    }
    trains.sort((a,b)=>a.seconds-b.seconds);
    if(trains.length<50||trains.length>300||new Set(trains.map(t=>t.seconds)).size!==trains.length)throw Error('Unexpected train count');
    days[day]=trains;
  }
  return days;
}
export function parseHolidays(html,year){
  if(!html.includes(year+'년 달력자료'))throw Error('Holiday year does not match');
  const section=html.split(/<h2[^>]*>국경일과 공휴일<\/h2>/)[1]?.split('</table>')[0];
  if(!section)throw Error('Holiday table missing');
  const dates=new Set();
  for(const match of section.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g)){
    const cells=[...match[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/g)].map(m=>clean(m[1]));
    for(let i=0;i+1<cells.length;i+=2){
      if(!cells[i]||cells[i].includes('**'))continue;
      const values=[...cells[i+1].matchAll(/(\d{1,2})월\s*(\d{1,2})일/g)];
      if(!values.length)continue;
      const first=values[0],last=values.at(-1),start=Date.UTC(year,Number(first[1])-1,Number(first[2])),end=Date.UTC(year,Number(last[1])-1,Number(last[2]));
      if(end<start||end-start>7*86400000)throw Error('Unexpected holiday range');
      for(let day=start;day<=end;day+=86400000)dates.add(new Date(day).toISOString().slice(0,10));
    }
  }
  if(dates.size<15||dates.size>35)throw Error('Unexpected holiday count');
  return [...dates].sort();
}
export function parseBusRoutes(payload){
  const routes=payload?.body?.items?.route;
  if(payload?.header?.success!==true||String(payload.header.resultCode)!=='0000'||!Array.isArray(routes)||routes.length<100)throw Error('Official bus route metadata unavailable');
  const ids=new Set();
  return routes.map(route=>{
    const values=[route.routeId,route.routeNo,route.routeTCd,route.dataconnareacd].map(value=>String(value??'').trim());
    if(!/^\d{8,12}$/.test(values[0])||ids.has(values[0])||!values[1]||values[1].length>40||!/^\w{1,8}$/.test(values[2])||!/^\w{1,8}$/.test(values[3]))throw Error('Unexpected bus route metadata');
    ids.add(values[0]);return values;
  }).sort((a,b)=>a[0].localeCompare(b[0]));
}
const get=async url=>{const response=await fetch(url,{signal:AbortSignal.timeout(20000)});if(!response.ok)throw Error('Official source unavailable: '+new URL(url).hostname);return response;};
async function downloadCsv(id){
  const page=await(await get('https://www.data.go.kr/data/'+id+'/fileData.do')).text();
  const detail=page.match(new RegExp("fn_fileDataDown\\('"+id+"', '([^']+)'"))?.[1];
  if(!detail)throw Error('Official download metadata missing');
  const infoURL=new URL('https://www.data.go.kr/tcs/dss/selectFileDataDownload.do');
  infoURL.search=new URLSearchParams({publicDataPk:String(id),publicDataDetailPk:detail,atchFileId:'',fileDetailSn:'1',publicDataTyCode:'PR0051'});
  const info=await(await get(infoURL)).json();if(info.status!==true||!/^FILE_\d+$/.test(info.atchFileId))throw Error('Official file download unavailable');
  const url=new URL('https://www.data.go.kr/cmm/cmm/fileDownload.do');url.search=new URLSearchParams({atchFileId:info.atchFileId,fileDetailSn:String(info.fileDetailSn)});
  return Buffer.from(await(await get(url)).arrayBuffer());
}
async function main(){
  const root=fileURLToPath(new URL('../',import.meta.url)),sourceArg=process.argv.indexOf('--source-dir'),sourceDir=sourceArg<0?null:process.argv[sourceArg+1];
  const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Seoul'}).format(new Date()),year=Number(today.slice(0,4)),years=[year,year+1],directions={},sources=[],holidays={};
  for(const [direction,id,name] of [['UP',3033376,'dtro-line2-up.csv'],['DOWN',15138732,'dtro-line2-down.csv']]){
    const bytes=sourceDir?await readFile(path.join(sourceDir,name)):await downloadCsv(id);
    directions[direction]=parseTimetableCsv(new TextDecoder('euc-kr').decode(bytes),direction);
    sources.push({type:'timetable',direction,url:'https://www.data.go.kr/data/'+id+'/fileData.do',sha256:createHash('sha256').update(bytes).digest('hex')});
  }
  for(const y of years){
    const url='https://astro.kasi.re.kr/kor/life/post/calendarData?search_year='+y;
    const html=sourceDir?await readFile(path.join(sourceDir,'kasi-calendar-'+y+'.html'),'utf8'):await(await get(url)).text();
    holidays[y]=parseHolidays(html,y);sources.push({type:'calendar',year:y,url,sha256:createHash('sha256').update(html).digest('hex')});
  }
  let busRoutes,busSource;
  // The basic endpoint is large and refreshed daily. Releases on the same KST day reuse its snapshot.
  if(!sourceDir)try{
    const previous=JSON.parse((await readFile(path.join(root,'adk-transit-data.js'),'utf8')).match(/window\.ADKTransitData=([\s\S]*);\s*$/)[1]);
    if(previous.busCheckedAt===today&&Array.isArray(previous.busRoutes)&&previous.busRoutes.length>=100){busRoutes=previous.busRoutes;busSource=previous.sources.find(source=>source.type==='bus-routes');}
  }catch{}
  if(!busRoutes||!busSource){
    let bytes;
    if(sourceDir)bytes=await readFile(path.join(sourceDir,'daegu-bus-basic.json'));
    else{
      const source=await readFile(path.join(root,'adk-transit.js'),'utf8'),key=source.match(/SERVICE_KEY='([^']+)'/)?.[1];if(!key)throw Error('Configured bus service key missing');
      const url=new URL('https://apis.data.go.kr/6270000/dbmsapi02/getBasic02');url.search=new URLSearchParams({serviceKey:key});
      bytes=Buffer.from(await(await get(url)).arrayBuffer());
    }
    busRoutes=parseBusRoutes(JSON.parse(bytes));busSource={type:'bus-routes',url:'https://www.data.go.kr/data/15139134/openapi.do',sha256:createHash('sha256').update(bytes).digest('hex')};
  }
  sources.push(busSource);
  const data={schema:1,station:'담티',line:2,checkedAt:today,busCheckedAt:today,sources,holidays,directions,busRoutes};
  await writeFile(path.join(root,'adk-transit-data.js'),'// Official DTRO timetable and Daegu bus routes; regenerate with scripts/update-transit-data.mjs.\nwindow.ADKTransitData='+JSON.stringify(data)+';\n');
  console.log('Updated Damti timetable, '+busRoutes.length+' official bus routes and holiday calendars: '+years.join(', '));
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))await main();
