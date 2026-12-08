// Dongjin's .xls is a legacy Korean HTML export, not a BIFF workbook.
// Parse text only. Never render or execute provider HTML.
const tidy=v=>String(v??'').replace(/\s+/gu,' ').trim();
function text(s){
  return tidy(s.replace(/<br\s*\/?>/giu,' ').replace(/<[^>]*>/gu,'').replace(/&(?:nbsp|amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);/giu,v=>{
    const n=v.slice(1,-1).toLowerCase();
    if(n[0]==='#'){const cp=n[1]==='x'?parseInt(n.slice(2),16):Number(n.slice(1));return cp>=0&&cp<=0x10ffff?String.fromCodePoint(cp):'';}
    return ({nbsp:' ',amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"})[n]||'';
  }));
}
export function parseDongjinWorkbook(buffer){
  if(!Buffer.isBuffer(buffer)||!buffer.length||buffer.length>1500000)throw Error('파일 크기 확인');
  let html;
  try{html=new TextDecoder('utf-8',{fatal:true}).decode(buffer);}
  catch{html=new TextDecoder('euc-kr',{fatal:true}).decode(buffer);}
  html=html.replace(/<!--[\s\S]*?-->/gu,'').replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/giu,'');
  const expected=['원룸명','도로명','지번','구분','호실','전세월세','보증금','월세','연락처','비고','주택관리','신축건물'];
  const unique=new Map(),sheetCounts={};
  let found=false,rawCount=0,duplicates=0;
  // Legacy export nests decorative tables before the real header. Match rows across the document.
  {
    const rows=[...html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr\s*>/giu)].map(r=>[...r[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]\s*>/giu)].map(c=>text(c[1])));
    const headers=rows.map((r,i)=>r.length===12&&r.every((v,j)=>v.replace(/\s/gu,'')===expected[j])?i:-1).filter(i=>i>=0);
    if(headers.length!==1)throw Error('공실표 헤더 확인 필요');
    const header=headers[0];found=true;
    for(const r of rows.slice(header+1)){
      if(!r.some(Boolean))continue;
      if(r.length!==12||!r[0]||!r[2]||!r[4]||r.slice(0,8).some(v=>v.length>200)||r[10].length>80)throw Error('공실 행 형식 확인');
      const region=r[2].match(/^[가-힣]+/u)?.[0]||'기타';
      const item={building:r[0],roadAddress:r[1],address:r[2],type:r[3],unit:r[4],trade:r[5],deposit:r[6],rent:r[7],jeonse:'',monthly:'',manager:r[10],buildingAge:r[11],sheets:[region],options:[]};
      const key=JSON.stringify([r[0],r[1],r[2],r[3],r[4],r[5],r[6],r[7],r[10],r[11]]);
      rawCount++;sheetCounts[region]=(sheetCounts[region]||0)+1;
      if(unique.has(key))duplicates++;else unique.set(key,item);
      if(rawCount>20000)throw Error('행 수 초과');
    }
  }
  if(!found||!rawCount)throw Error('동진 공실표를 찾지 못했습니다.');
  return {rows:[...unique.values()],rawCount,duplicates,sheetCounts};
}
