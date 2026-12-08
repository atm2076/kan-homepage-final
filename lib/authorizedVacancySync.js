// Only explicitly authorized HTTPS feeds configured on the server. No scraping of access controls.
// Feed: UTF-8 CSV with header row, or a JSON array of objects using mapped column names.
const LIMIT=2_000_000;
export function parseCsv(text) {
  const rows=[];let row=[],field='',quoted=false;
  const push=()=>{row.push(field);field='';};
  for(let i=0;i<text.length;i++){
    const c=text[i];
    if(c==='"'){
      if(quoted&&text[i+1]==='"'){field+='"';i++;}
      else if(quoted||!field)quoted=!quoted;
      else throw Error('CSV format');
    }else if(!quoted&&c===',')push();
    else if(!quoted&&(c==='\r'||c==='\n')){
      if(c==='\r'&&text[i+1]==='\n')i++;
      push();if(row.some(Boolean))rows.push(row);row=[];
    }else field+=c;
  }
  if(quoted)throw Error('CSV format');
  push();if(row.some(Boolean))rows.push(row);
  const headers=rows.shift()?.map(v=>v.replace(/^\uFEFF/u,'').trim())||[];
  if(!headers.length||new Set(headers).size!==headers.length||rows.some(r=>r.length!==headers.length))throw Error('CSV headers');
  return rows.map(r=>Object.fromEntries(headers.map((h,i)=>[h,r[i]])));
}
export function getSources(raw=process.env.KHAN_VACANCY_FEEDS){
  if(!raw)return [];
  const sources=JSON.parse(raw);
  if(!Array.isArray(sources)||sources.length>10)throw Error('Feed configuration');
  const ids=new Set();
  return sources.map(s=>{
    if(s.authorized!==true||!/^[-a-z0-9]{1,64}$/u.test(s.id)||ids.has(s.id)||typeof s.name!=='string'||!s.name.trim()||s.name.length>80||!['csv','json'].includes(s.format))throw Error('Feed configuration');
    const url=new URL(s.url);
    if(url.protocol!=='https:'||url.username||url.password||url.port||!url.hostname.includes('.')||/^(?:localhost|\d|\[)/u.test(url.hostname)||/\.(?:local|internal)$/u.test(url.hostname))throw Error('Feed URL');
    ids.add(s.id);return {...s,url:url.href};
  });
}
const clean=v=>String(v??'').trim();
const money=v=>{const s=clean(v).replace(/,/gu,'').replace(/만원$/u,'').trim();if(!s)return null;return /^\d+(?:\.\d+)?$/u.test(s)&&Number(s)<=100000000?Number(s):null;};
export function normalizeRows(input,source){
  if(!Array.isArray(input)||!input.length||input.length>20000)throw Error('Empty or oversized feed');
  const cols={address:'주소',unit:'호실',type:'타입',building:'원룸명',trade:'구분',deposit:'보증금',rent:'월세',fee:'관리비',...source.columns};
  const result=new Map();let invalid=0;
  for(const r of input){
    if(!r||typeof r!=='object'){invalid++;continue;}
    const address=clean(r[cols.address]),unit=clean(r[cols.unit]).replace(/호$/u,''),type=clean(r[cols.type]),building=clean(r[cols.building]),trade=clean(r[cols.trade]);
    const deposit=money(r[cols.deposit]),rent=money(r[cols.rent]),fee=money(r[cols.fee]);
    // Explicitly exclude contact numbers, access codes, options/free text and all unapproved columns.
    if(!address||address.length>200||!unit||unit.length>20||!type||type.length>30||deposit===null||(rent===null&&trade!=='전세')||!/^\d{1,5}$/u.test(unit)||!['원룸','미투','미니투룸','투룸','쓰리룸','주인세대','빌라','아파트','상가','사무실','창고','빌딩'].includes(type)){invalid++;continue;}
    const normalized=address.replace(/^(?:경상북도|경북)\s*/u,'').replace(/^구미시\s*/u,'').replace(/\s+/gu,' ').trim();
    const key=[normalized,unit,type==='미투'?'미니투룸':type,trade||'미확인'].join('|');
    const item={address,unit,type:type==='미투'?'미니투룸':type,building:building.slice(0,80),trade:trade.slice(0,15),deposit,rent,fee};
    if(result.has(key)&&JSON.stringify(result.get(key))!==JSON.stringify(item))throw Error('Conflicting duplicate');
    result.set(key,item);
  }
  if(!result.size||invalid>input.length*0.05)throw Error('Feed validation failed');
  return [...result.values()];
}
async function fetchRows(source){
  const res=await fetch(source.url,{redirect:'error',signal:AbortSignal.timeout(10000),headers:{Accept:source.format==='json'?'application/json':'text/csv'}});
  if(!res.ok)throw Error('Feed HTTP failure');
  if(!res.body)throw Error('Empty feed');
  const reader=res.body.getReader();const chunks=[];let n=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;n+=value.byteLength;if(n>LIMIT)throw Error('Feed too large');chunks.push(value);}}finally{await reader.cancel().catch(()=>{});}
  const text=Buffer.concat(chunks.map(v=>Buffer.from(v))).toString('utf8');
  if(/^\s*</u.test(text))throw Error('Expected CSV or JSON, received HTML');
  return normalizeRows(source.format==='json'?JSON.parse(text):parseCsv(text),source);
}
export async function syncVacancies(service,sources){
  const results=[];
  for(const source of sources){
    const started=new Date().toISOString();
    const {data:old,error:readError}=await service.from('khan_vacancy_snapshots').select('rows,last_attempt_at').eq('provider_id',source.id).maybeSingle();
    if(readError)throw Error('Snapshot storage unavailable');
    try{
      const rows=await fetchRows(source);
      if(old?.rows?.length&&rows.length<old.rows.length*0.85)throw Error('Count dropped over 15%; review needed');
      const payload={provider_id:source.id,provider_name:source.name,rows,last_attempt_at:started,last_success_at:new Date().toISOString(),last_error:null};
      let write=old?service.from('khan_vacancy_snapshots').update(payload).eq('provider_id',source.id).eq('last_attempt_at',old.last_attempt_at):service.from('khan_vacancy_snapshots').insert(payload);
      const {data,error}=await write.select('provider_id');
      if(error||!data?.length)throw Error('Concurrent update or storage error');
      results.push({id:source.id,name:source.name,ok:true,count:rows.length});
    }catch(e){
      const reason=['Count dropped over 15%; review needed','Feed validation failed','Conflicting duplicate'].includes(e.message)?e.message:'자료 연결 또는 형식 확인 필요';
      if(old){await service.from('khan_vacancy_snapshots').update({last_attempt_at:started,last_error:reason}).eq('provider_id',source.id).eq('last_attempt_at',old.last_attempt_at);}
      else{await service.from('khan_vacancy_snapshots').insert({provider_id:source.id,provider_name:source.name,last_attempt_at:started,last_error:reason});}
      results.push({id:source.id,name:source.name,ok:false,error:reason});
    }
  }
  return results;
}
