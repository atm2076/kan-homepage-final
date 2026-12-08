import { inflateRawSync } from 'node:zlib';

// Narrow XLSX reader for the provider's tabular export. No formula execution, external links,
// macros, contacts, keys or free-form notes are returned. Limits apply before decompression.
const MAX_FILE=1_500_000,MAX_XML=5_000_000,MAX_TOTAL=20_000_000;
function unzip(buffer){
  if(!Buffer.isBuffer(buffer)||buffer.length>MAX_FILE||buffer.length<22)throw Error('엑셀 파일 크기 확인');
  let end=-1;
  for(let p=buffer.length-22;p>=Math.max(0,buffer.length-65557);p--)if(buffer.readUInt32LE(p)===0x06054b50&&p+22+buffer.readUInt16LE(p+20)===buffer.length){end=p;break;}
  if(end<0||buffer.readUInt16LE(end+4)||buffer.readUInt16LE(end+6))throw Error('지원하지 않는 XLSX 파일');
  const count=buffer.readUInt16LE(end+10),entries=new Map();
  let p=buffer.readUInt32LE(end+16),total=0;
  if(count>300)throw Error('엑셀 항목 수 초과');
  for(let i=0;i<count;i++){
    if(p+46>buffer.length||buffer.readUInt32LE(p)!==0x02014b50)throw Error('엑셀 ZIP 구조 오류');
    const flags=buffer.readUInt16LE(p+8),method=buffer.readUInt16LE(p+10),size=buffer.readUInt32LE(p+20),raw=buffer.readUInt32LE(p+24),n=buffer.readUInt16LE(p+28),extra=buffer.readUInt16LE(p+30),comment=buffer.readUInt16LE(p+32),offset=buffer.readUInt32LE(p+42);
    const name=buffer.toString('utf8',p+46,p+46+n);
    p+=46+n+extra+comment;
    if(!/^xl\/(?:workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/sheet\d+\.xml)$/u.test(name))continue;
    if(entries.has(name)||flags&1||raw>MAX_XML||(total+=raw)>MAX_TOTAL||offset+30>buffer.length||buffer.readUInt32LE(offset)!==0x04034b50||![0,8].includes(method))throw Error('지원하지 않는 엑셀 압축');
    const at=offset+30+buffer.readUInt16LE(offset+26)+buffer.readUInt16LE(offset+28);
    if(at+size>buffer.length)throw Error('엑셀 ZIP 범위 오류');
    const data=method===0?buffer.subarray(at,at+size):inflateRawSync(buffer.subarray(at,at+size),{maxOutputLength:MAX_XML});
    if(data.length!==raw)throw Error('엑셀 ZIP 길이 오류');
    const xml=data.toString('utf8');
    if(/<!DOCTYPE|<!ENTITY/iu.test(xml))throw Error('지원하지 않는 XML');
    entries.set(name,xml);
  }
  return entries;
}
function decode(value=''){
  return value.replace(/&(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);/giu,entity=>{
    const n=entity.slice(1,-1);
    if(n[0]==='#'){const cp=n[1].toLowerCase()==='x'?parseInt(n.slice(2),16):Number(n.slice(1));return cp>=0&&cp<=0x10ffff?String.fromCodePoint(cp):'';}
    return ({amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"})[n]??'';
  });
}
function attr(s,key){return decode(s.match(new RegExp('(?:^|\\s)'+key+'="([^"]*)"','u'))?.[1]||'');}
const texts=xml=>[...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/gu)].map(m=>decode(m[1])).join('');
const trim=v=>String(v??'').trim();
const safe=(v,n)=>trim(v).slice(0,n);
function worksheet(xml,shared){
  const rows=[];
  for(const row of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/gu)){
    const cells={};
    for(const cell of row[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/gu)){
      const ref=attr(cell[1],'r'),col=ref.match(/^[A-Z]+/u)?.[0],type=attr(cell[1],'t'),body=cell[2]||'';
      if(!col||!['A','B','C','D','E','F','G','H','I','J','K'].includes(col)||/<f(?:\s|>)/u.test(body))continue;
      const raw=decode(body.match(/<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/u)?.[1]||'');
      cells[col]=type==='s'?(shared[Number(raw)]??''):type==='inlineStr'?texts(body):raw;
    }
    rows.push(cells);
    if(rows.length>20000)throw Error('엑셀 행 수 초과');
  }
  return rows;
}
export function parseGemiWorkbook(buffer){
  const entries=unzip(buffer),workbook=entries.get('xl/workbook.xml')||'',rels=entries.get('xl/_rels/workbook.xml.rels')||'';
  const relation=new Map([...rels.matchAll(/<Relationship\b([^>]*?)\/?>/gu)].map(m=>[attr(m[1],'Id'),attr(m[1],'Target')]));
  const shared=[...(entries.get('xl/sharedStrings.xml')||'').matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/gu)].map(m=>texts(m[1]));
  const unique=new Map(),sheetCounts={};
  let rawCount=0,duplicates=0,unrecognized=0;
  for(const s of workbook.matchAll(/<sheet\b([^>]*?)\/?>/gu)){
    const name=attr(s[1],'name'),target=relation.get(attr(s[1],'r:id'))||'';
    const path=target.startsWith('/')?target.slice(1):'xl/'+target;
    const xml=entries.get(path);
    if(!xml||!name)throw Error('시트 연결 확인 필요');
    const rows=worksheet(xml,shared);
    const header=rows.findIndex(r=>trim(r.A)==='건물명'&&trim(r.B)==='호실'&&trim(r.C)==='구분'&&trim(r.D)==='전세'&&trim(r.E)==='월세'&&trim(r.F)==='도로명주소'&&trim(r.G)==='번지주소');
    if(header<0){unrecognized++;continue;}
    const residential=trim(rows[header].H)==='풀옵션'&&trim(rows[header].K)==='인터넷';
    let count=0;
    for(const r of rows.slice(header+1)){
      if(!trim(r.A))continue;
      if(!trim(r.B)||(!trim(r.F)&&!trim(r.G)))throw Error('건물·호실·주소 누락: 원본 검토 필요');
      const item={building:safe(r.A,100),unit:safe(r.B,80),type:safe(r.C,50),jeonse:safe(r.D,80),monthly:safe(r.E,80),roadAddress:safe(r.F,200),address:safe(r.G,200),sheets:[name],options:residential?['H','I','J','K'].map((c,i)=>({name:['풀옵션','에어컨','붙박이장','인터넷'][i],value:/^[OoXx○×0]$/u.test(trim(r[c]))?trim(r[c]):''})):[]};
      // Compare original seven business columns. Preserve grouped units and ambiguous price strings.
      const key=JSON.stringify([item.building,item.unit,item.type,item.jeonse,item.monthly,item.roadAddress,item.address]);
      rawCount++;count++;
      if(unique.has(key)){
        const old=unique.get(key);
        if(!old.sheets.includes(name))old.sheets.push(name);
        duplicates++;
      }else unique.set(key,item);
    }
    sheetCounts[name]=count;
  }
  if(unrecognized||!rawCount)throw Error('공실 엑셀 시트 형식 확인 필요');
  return {rows:[...unique.values()],rawCount,duplicates,sheetCounts};
}
