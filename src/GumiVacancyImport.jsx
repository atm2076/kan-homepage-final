import React, { useEffect, useMemo, useRef, useState } from 'react';
import { parseGumiVacancyMarkdown } from './gumiVacancyParser';

const CONFIRMATION_TEXT = '전체 가져오기 완료';

function Stat({ label, value }) {
  return <div className="gumi-import-stat"><span>{label}</span><strong>{value ?? 0}</strong></div>;
}

const quickNeighborhoods = ['인의동','진평동','구평동','황상동','임수동','시미동','옥계동','구포동','산동읍','양포동','사곡동','상모동','임은동','광평동','송정동','형곡동','원평동','봉곡동','도량동','선기동','지산동','비산동','공단동','신평동','오태동','고아읍','선산읍','해평면'];
const vacancyDefaults = {address:'',building:'',type:'',condition:'',maxDeposit:'',maxRent:'',state:'active',sort:'recent'};
const sourceLabels = {active:'자료에 있음 · 공실 재확인',missing:'원본에서 누락',unavailable:'이용 불가',expired:'자료 만료'};
const dateLabel = value => value ? new Date(value).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'}) : '미확인';
const moneyLabel = value => value == null || value === '' ? '미확인' : Number(value).toLocaleString('ko-KR')+'만';

function VacancySearch({ callApi, enabled }) {
  const [filters,setFilters]=useState(vacancyDefaults);
  const [submitted,setSubmitted]=useState(null);
  const [result,setResult]=useState(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const requestId=useRef(0);
  const apiRef=useRef(callApi);
  apiRef.current=callApi;
  async function search(next,page=0) {
    const id=++requestId.current;
    setBusy(true);setError('');setResult(null);
    try {
      const data=await apiRef.current({action:'search_vacancies',...next,page});
      if(id!==requestId.current)return;
      setResult(data);setSubmitted({...next});
    } catch(e) {if(id===requestId.current)setError(e?.message||'공실 조회에 실패했습니다.');}
    finally {if(id===requestId.current)setBusy(false);}
  }
  useEffect(()=>{
    if(enabled)search(vacancyDefaults);
    else {setResult(null);setSubmitted(null);setBusy(false);setError('');}
    return ()=>{requestId.current++;};
  },[enabled]);
  function quickSelect(key,value){
    const next={...filters,[key]:value};
    setFilters(next);search(next);
  }
  const neighborhoods=[...new Set([...quickNeighborhoods,...(result?.rows||[]).map(r=>String(r.normalized_address||'').match(/^([가-힣]+(?:동|읍|면))(?=\s|$)/u)?.[1]).filter(Boolean)])];
  const quickStyle=selected=>({padding:'9px 12px',minHeight:40,border:'1px solid #cbd5e1',borderRadius:8,background:selected?'#173b66':'#fff',color:selected?'#fff':'#173b66',fontWeight:selected?700:500,cursor:'pointer'});
  const field=(key,value)=>setFilters(prev=>({...prev,[key]:value}));
  const fieldStyle={display:'grid',gap:4,minWidth:0};
  const inputStyle={width:'100%',boxSizing:'border-box',minHeight:42,padding:8,border:'1px solid #b9c2cd',borderRadius:8,background:'white',color:'#17233a'};
  return <section className="gumi-finalize-panel" aria-label="칸 공실 검색">
    <h3>칸 공실 조회</h3>
    <p style={{margin:"6px 0"}}>원본 공실자료 · 실제 입주 가능 여부는 담당자 확인 필요</p>
    <div style={{margin:'12px 0'}}>
      <strong>동네 선택</strong>
      <div style={{display:'flex',flexWrap:'wrap',gap:6}}>{['',...neighborhoods].map(v=><button type="button" key={v} disabled={!enabled} aria-pressed={filters.address===v} style={quickStyle(filters.address===v)} onClick={()=>quickSelect('address',v)}>{v||'구미 전체'}</button>)}</div>
    </div>
    <div style={{margin:'12px 0'}}><strong>방 종류 선택</strong><div style={{display:'flex',flexWrap:'wrap',gap:6,marginTop:6}}>{['','원룸','미니투룸','투룸','쓰리룸','주인세대','상가','아파트'].map(v=><button type="button" key={v} disabled={!enabled} aria-pressed={filters.type===v} style={quickStyle(filters.type===v)} onClick={()=>quickSelect('type',v)}>{v||'전체 종류'}</button>)}</div></div>
    <div style={{display:'flex',flexWrap:'wrap',gap:6}}><button type="button" disabled={!enabled} aria-pressed={filters.condition==='신축'} style={quickStyle(filters.condition==='신축')} onClick={()=>quickSelect('condition',filters.condition==='신축'?'':'신축')}>신축만 보기</button><span style={{alignSelf:'center',fontSize:12,color:'#64748b'}}>신축·상가·아파트는 원본 분류가 등록된 경우만 조회됩니다.</span></div>
    <form onSubmit={e=>{e.preventDefault();search(filters);}}>
      <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,145px),1fr))',gap:10}}>
        <label style={fieldStyle}>주소 / 동<input style={inputStyle} value={filters.address} onChange={e=>field('address',e.target.value)} maxLength={100} placeholder="인의동, 진평동 등"/></label>
        <label style={fieldStyle}>건물명<input style={inputStyle} value={filters.building} onChange={e=>field("building",e.target.value)} maxLength={100} placeholder="건물명 검색"/></label>
        <label style={fieldStyle}>보증금 이하 (만원)<input style={inputStyle} type="number" min="0" step="any" inputMode="decimal" value={filters.maxDeposit} onChange={e=>field('maxDeposit',e.target.value)} placeholder="예: 500"/></label>
        <label style={fieldStyle}>월세 이하 (만원)<input style={inputStyle} type="number" min="0" step="any" inputMode="decimal" value={filters.maxRent} onChange={e=>field('maxRent',e.target.value)} placeholder="예: 35"/></label>
        <label style={fieldStyle}>자료 상태<select style={inputStyle} value={filters.state} onChange={e=>field('state',e.target.value)}>{[['active','원본에 있음'],['all','전체'],['missing','원본 누락'],['unavailable','이용 불가'],['expired','만료']].map(([v,t])=><option key={v} value={v}>{t}</option>)}</select></label>
        <label style={fieldStyle}>정렬<select style={inputStyle} value={filters.sort} onChange={e=>field('sort',e.target.value)}><option value="recent">최근 확인자료</option><option value="rent">월세 낮은 순</option><option value="deposit">보증금 낮은 순</option></select></label>
      </div>
      <div className="gumi-import-actions" style={{marginTop:12}}>
        <button type="submit" disabled={!enabled||busy}>{busy?'조회 중…':'공실 검색'}</button>
        <button type="button" disabled={!enabled||busy} onClick={()=>{setFilters({...vacancyDefaults});search(vacancyDefaults);}}>전체 조회 / 초기화</button>
      </div>
    </form>
    {error&&<p role="alert">{error}</p>}
    {busy&&<p role="status">공실자료를 확인 중입니다.</p>}
    {result&&<>
      <p role="status" style={{fontWeight:700,fontSize:18}}>{submitted?.address||'구미 전체'} · {submitted?.type||'전체 종류'}{submitted?.condition?' · '+submitted.condition:''} · {result.count.toLocaleString('ko-KR')}건 · {result.page+1}페이지</p>
      {!result.rows.length&&<p>조건에 맞는 자료가 없습니다.</p>}
      <div style={{overflowX:'auto',maxWidth:'100%',border:'1px solid #d1d5db'}}>
        <table className="gumi-preview-table" style={{width:'100%',minWidth:950,borderCollapse:'collapse',fontSize:13}}>
          <thead><tr style={{background:'#dcebcf'}}>{['건물명','주소','호실','구분','보증금 (만)','월세 (만)','관리비 (만)','매물번호','자료 상태','마지막 수집','지도'].map(v=><th key={v} scope="col" style={{padding:'9px 6px',whiteSpace:'nowrap',border:'1px solid #cbd5c0',color:'#24351a'}}>{v}</th>)}</tr></thead>
          <tbody>{result.rows.map((row,i)=>{
            const p=row.properties||{};
            const address=p.address||row.normalized_address||'';
            const stale=!row.last_seen_at||Date.now()-new Date(row.last_seen_at).getTime()>86400000;
            const values=[p.building_name||'미등록',address||'미확인',String(p.real_unit||row.normalized_unit||'').replace(/호$/u,'')||'미확인',row.source_property_type,moneyLabel(row.deposit_amount),moneyLabel(row.rent_amount),(row.management_fee_amount == null || row.management_fee_amount === '' || Number(row.management_fee_amount) === 0 ? '포함' : moneyLabel(row.management_fee_amount)),p.listing_number??'미부여',(sourceLabels[row.source_status]||'상태 미확인')+(stale?' · 재확인 필요':''),dateLabel(row.last_seen_at)];
            return <tr key={row.id} style={{background:i%2?'#f8faf7':'#fff'}}>
              {values.map((v,j)=><td key={j} style={{padding:'7px 6px',border:'1px solid #d5ddd0',whiteSpace:j===0||j===1||j===8?'normal':'nowrap',textAlign:[0,1,8].includes(j)?'left':'center'}}>{v}</td>)}
              <td style={{padding:6,border:'1px solid #d5ddd0',whiteSpace:'nowrap'}}>{address&&<a href={'https://map.naver.com/p/search/'+encodeURIComponent(/구미시/u.test(address)?address:'구미시 '+address)} target="_blank" rel="noopener noreferrer">지도</a>}</td>
            </tr>;
          })}</tbody>
        </table>
      </div>
      <p style={{fontSize:12,margin:'6px 0'}}>휴대폰에서는 표를 좌우로 이동해 나머지 정보를 확인할 수 있습니다. 관리비가 비어 있거나 0원이면 업무 기준에 따라 포함으로 표시합니다. 원본 계약조건은 확인이 필요합니다.</p>
      <div className="gumi-import-actions" style={{marginTop:12}}>
        <button type="button" disabled={busy||result.page===0} onClick={()=>search(submitted,result.page-1)}>이전</button>
        <button type="button" disabled={busy||(result.page+1)*result.pageSize>=result.count||result.page>=1000} onClick={()=>search(submitted,result.page+1)}>다음</button>
      </div>
    </>}
  </section>;
}

function GemiWorkbookPanel({callApi,enabled,provider='gemi'}){
  const dongjin=provider==='dongjin';
  const providerName=dongjin?'동진주택관리':'개미주택관리';
  const [file,setFile]=useState(null),[date,setDate]=useState(''),[authorized,setAuthorized]=useState(false),[preview,setPreview]=useState(null),[result,setResult]=useState(null),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
  const [region,setRegion]=useState(''),[keyword,setKeyword]=useState(''),[type,setType]=useState('');
  const api=useRef(callApi);api.current=callApi;
  const seq=useRef(0);
  async function list(r=region,k=keyword,t=type,p=0){
    const id=++seq.current;
    try{const next=await api.current({action:'gemi_xlsx_list',provider,region:r,keyword:k,type:t,page:p});if(id===seq.current)setResult(next);}
    catch(e){if(id===seq.current)setMessage(e.message);}
  }
  useEffect(()=>{if(enabled)list('','','');return()=>{seq.current++;};},[enabled]);
  function choose(f){
    setFile(f||null);setPreview(null);setMessage('');
    const m=f?.name.match(/(20\d{2})[.\-]?(\d{2})[.\-]?(\d{2})/u);
    setDate(m?m.slice(1).join('-'):'');
  }
  async function importFile(save){
    if(!file||file.size>1500000||!date||!authorized)return;
    setBusy(true);setMessage('');
    try{
      const base64=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.onerror=reject;reader.readAsDataURL(file);});
      const next=await api.current({action:save?'gemi_xlsx_save':'gemi_xlsx_preview',provider,base64,documentDate:date,authorized});
      setPreview(next);
      setMessage(save?providerName+' 공실자료를 저장했습니다.':'검수 완료. 건수 확인 후 저장하세요.');
      if(save)await list('','','');
      if(save){setRegion('');setKeyword('');setType('');}
    }catch(e){setMessage(e.message||'엑셀 처리 실패');}
    finally{setBusy(false);}
  }
  const regions=result?.regions||[];
  return <section className="gumi-finalize-panel">
    <h3>{providerName} 공실표</h3>
    <p>자료 날짜: {result?.date||'미등록'} · 전체 {result?.total??0}건 · 자동 수집 주소는 연결 전입니다.</p>
    <div className="gumi-import-actions" style={{flexWrap:'wrap'}}>
      {['',...regions].map(v=><button type="button" key={v} aria-pressed={region===v} onClick={()=>{setRegion(v);list(v,keyword,type);}} style={{background:region===v?'#173b66':'white',color:region===v?'white':'#173b66',border:'1px solid #ccc',padding:8}}>{v||'전체'}</button>)}
    </div>
    <form onSubmit={e=>{e.preventDefault();list();}} style={{display:'flex',gap:8,flexWrap:'wrap',margin:'12px 0'}}>
      <input value={keyword} onChange={e=>setKeyword(e.target.value)} placeholder="건물명 / 주소 / 호실" maxLength={100}/>
      <select value={type} onChange={e=>setType(e.target.value)}><option value="">전체 종류</option>{['원룸','미투','투룸','쓰리룸','주인세대','상가','아파트'].map(v=><option key={v}>{v}</option>)}</select>
      <button type="submit">검색</button>
    </form>
    <p>검색 결과 {result?.count??0}건</p>
    <div style={{overflowX:'auto'}}><table className="gumi-preview-table" style={{minWidth:800,width:'100%',borderCollapse:'collapse'}}><thead><tr style={{background:'#dcebcf'}}>{(dongjin?['건물명','호실(원본)','구분','거래형태','보증금','월세','도로명주소','번지주소','관리업체','건물상태']:['건물명','호실(원본)','구분','전세','월세','도로명주소','번지주소','분류']).map(v=><th key={v}>{v}</th>)}</tr></thead><tbody>
      {(result?.rows||[]).map((r,i)=><tr key={i}>{(dongjin?[r.building,r.unit,r.type,r.trade,r.deposit,r.rent,r.roadAddress,r.address,r.manager,r.buildingAge]:[r.building,r.unit,r.type,r.jeonse,r.monthly,r.roadAddress,r.address,r.sheets.join(', ')]).map((v,j)=><td key={j} style={{border:'1px solid #d1d5db',padding:6}}>{v||'-'}</td>)}</tr>)}
    </tbody></table></div>
    {result&&<div className="gumi-import-actions"><button type="button" disabled={!result.page} onClick={()=>list(region,keyword,type,result.page-1)}>이전</button><button type="button" disabled={(result.page+1)*result.pageSize>=result.count} onClick={()=>list(region,keyword,type,result.page+1)}>다음</button></div>}
    <details style={{marginTop:16}}><summary>{providerName} 공실 엑셀 등록 / 검수</summary>
      <p>원본을 등록하면 연락처·출입정보·비고를 제외한 업무용 자료만 별도로 저장합니다. 기존 홈페이지 광고는 변경하지 않습니다.</p>
      <input type="file" accept={dongjin?".xls":".xlsx"} disabled={busy} onChange={e=>choose(e.target.files?.[0])}/>
      <label>자료 날짜 <input type="date" value={date} disabled={busy} onChange={e=>{setDate(e.target.value);setPreview(null);}}/></label>
      <label><input type="checkbox" checked={authorized} disabled={busy} onChange={e=>{setAuthorized(e.target.checked);setPreview(null);}}/> 업체 자료의 내부 이용 권한 확인</label>
      <div className="gumi-import-actions"><button type="button" disabled={!enabled||!file||file.size>1500000||!date||!authorized||busy} onClick={()=>importFile(false)}>엑셀 분석</button><button type="button" disabled={!enabled||!preview||!authorized||busy} onClick={()=>importFile(true)}>공실자료 저장</button></div>
      {preview&&<p>원본 {preview.rawCount}행 · 중복 {preview.duplicates}행 · 저장 대상 {preview.count}행</p>}
    </details>
    <p role="status">{message}</p>
  </section>;
}

export function StaffVacancySearch({supabase}) {
  const [email,setEmail]=useState('');
  const [password,setPassword]=useState('');
  const [verified,setVerified]=useState(false);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  const [sessionId,setSessionId]=useState('');
  async function request(payload, suppliedToken) {
    const token=suppliedToken || (await supabase.auth.getSession()).data?.session?.access_token;
    if(!token) throw new Error('직원 공실조회 계정으로 로그인해주세요.');
    const response=await fetch('/api/gumi-vacancy-import',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify(payload)});
    const result=await response.json();
    if(!response.ok || !result.ok) throw new Error(result.error||'공실조회 실패');
    return result;
  }
  useEffect(()=>{
    let live=true, revision=0;
    async function validate(session){
      const current=++revision;
      if(!session?.access_token){if(live)setVerified(false);return;}
      try{
        const result=await request({action:'check_vacancy_session'},session.access_token);
        if(live&&current===revision){setVerified(result.access==='staff');setSessionId(session.user?.id||'');}
      }catch{if(live&&current===revision)setVerified(false);}
    }
    supabase.auth.getSession().then(({data})=>{if(live)void validate(data?.session);});
    const {data:sub}=supabase.auth.onAuthStateChange((event,session)=>{
      if(event==='SIGNED_OUT'){revision++;if(live)setVerified(false);return;}
      setTimeout(()=>{if(live)void validate(session);},0);
    });
    return()=>{live=false;revision++;sub?.subscription?.unsubscribe();};
  },[supabase]);
  async function login(e){
    e.preventDefault();if(busy)return;setBusy(true);setMessage('');
    try{
      const {data,error}=await supabase.auth.signInWithPassword({email:email.trim(),password});
      if(error||!data?.session)throw new Error('등록된 직원 이메일과 비밀번호를 확인해주세요.');
      const result=await request({action:'check_vacancy_session'},data.session.access_token);
      if(result.access!=='staff')throw new Error('직원 공실조회 권한이 없습니다. 대표 관리자 계정은 대표 메뉴를 사용해주세요.');
      setSessionId(data.user.id);setVerified(true);
    }catch(e){setVerified(false);await supabase.auth.signOut({scope:'local'});setMessage(e.message);}
    finally{setBusy(false);setPassword('');}
  }
  async function logout(){
    const {error}=await supabase.auth.signOut({scope:'local'});
    setVerified(false);setSessionId('');setMessage(error?'로그아웃 상태를 확인해주세요.':'로그아웃했습니다.');
  }
  return <div className="gumi-import-page">
    {verified?<><div className="gumi-import-actions"><strong>직원 공실조회 · 읽기 전용</strong><button type="button" onClick={logout}>공실조회 로그아웃</button></div><VacancySearch callApi={request} enabled={verified} key={sessionId}/></>:<form className="gumi-auth-form" onSubmit={login}>
      <h3>직원 공실조회 로그인</h3><p>대표가 승인한 직원 계정만 내부 공실자료를 열람할 수 있습니다. 기존 간단등록 비밀번호로는 내부 자료가 열리지 않습니다.</p>
      <label>직원 이메일<input type="email" autoComplete="username" required value={email} onChange={e=>setEmail(e.target.value)}/></label>
      <label>비밀번호<input type="password" autoComplete="current-password" required value={password} onChange={e=>setPassword(e.target.value)}/></label>
      <button type="submit" className="primary-btn" disabled={busy}>{busy?'권한 확인 중':'직원 공실조회 로그인'}</button>
    </form>}
    {message&&<p role="status">{message}</p>}
  </div>;
}

export default function GumiVacancyImport({ supabase, onReload }) {
  const [session, setSession] = useState(null);
  const [text, setText] = useState('');
  const [analysis, setAnalysis] = useState(null);
  const [batch, setBatch] = useState(null);
  const [preview, setPreview] = useState(null);
  const [confirmation, setConfirmation] = useState('');
  const [quickReview, setQuickReview] = useState([]);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [autoLedger, setAutoLedger] = useState(true);
  const [ledgerReport, setLedgerReport] = useState(null);

  useEffect(() => {
    let mounted = true;
    supabase?.auth.getSession().then(({ data }) => {
      if (mounted) setSession(data?.session || null);
    });
    const { data: subscription } = supabase?.auth.onAuthStateChange((_event, nextSession) => setSession(nextSession)) || {};
    return () => {
      mounted = false;
      subscription?.subscription?.unsubscribe?.();
    };
  }, [supabase]);

  const stats = useMemo(() => ({
    total: analysis?.totalCount || 0,
    recent90: analysis?.recent90Count || 0,
    ready: analysis?.readyCount || 0,
    duplicate: analysis?.duplicateReviewCount || 0,
    errors: analysis?.errorCount || 0
  }), [analysis]);

  async function callApi(payload) {
    const {data,error:sessionError}=await supabase.auth.getSession();
    const token = data?.session?.access_token;
    if (sessionError || !token) throw new Error('대표 관리자 세션이 만료되었습니다. 대표 관리자에서 다시 로그인해주세요.');
    const response = await fetch('/api/gumi-vacancy-import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(payload)
    });
    const result = await response.json();
    if (!response.ok || result?.ok === false) {
      const error = new Error(result?.error || '요청에 실패했습니다.');
      error.payload = result;
      throw error;
    }
    return result;
  }

  function analyze() {
    const result = parseGumiVacancyMarkdown(text, { maxRecords: 1000 });
    setAnalysis(result);
    setPreview(null);
    setMessage(`${result.totalCount}건을 분석했습니다. 원본 텍스트는 브라우저 메모리에만 있으며 서버로 전송되지 않습니다.`);
  }

  async function run(label, operation) {
    setBusy(true);
    setMessage(label);
    try {
      await operation();
    } catch (error) {
      setMessage(error?.message || '작업에 실패했습니다.');
    } finally {
      setBusy(false);
    }
  }

  function startBatch() {
    return run('전체 갱신 batch를 생성하고 있습니다.', async () => {
      const result = await callApi({ action: 'create_batch' });
      setBatch(result.batch);
      setPreview(null);
      setMessage(`Batch ${result.batch.id}가 생성됐습니다. 1,000건씩 계속 추가할 수 있습니다.`);
    });
  }

  function resumeBatch() {
    return run('열린 전체 갱신 작업을 확인하고 있습니다.', async () => {
      const result = await callApi({ action: 'get_open_batch' });
      setBatch(result.batch || null);
      setPreview(null);
      setMessage(result.batch ? `열린 Batch ${result.batch.id}를 재개했습니다.` : '재개할 열린 batch가 없습니다.');
    });
  }

  function importChunk() {
    if (!batch?.id || !analysis?.records?.length) return;
    return run('현재 chunk를 저장하고 있습니다.', async () => {
      const result = await callApi({ action: 'import_chunk', batchId: batch.id, records: analysis.records });
      setBatch(result.batch);
      setText('');
      setAnalysis(null);
      setPreview(null);
      setMessage('현재 chunk를 저장했습니다. 이 단계에서는 기존 매물을 missing 처리하지 않습니다.');
    });
  }

  function loadFinalizePreview() {
    if (!batch?.id) return;
    return run('완료 전 건수 차이를 확인하고 있습니다.', async () => {
      const result = await callApi({ action: 'finalize_preview', batchId: batch.id });
      setPreview(result.preview);
      setMessage(result.preview.requiresStrongConfirmation
        ? '이전 batch 대비 15% 이상 감소했습니다. missing 처리 전 강한 재확인이 필요합니다.'
        : '건수 검토가 완료됐습니다.');
    });
  }

  async function fillLedgers() {
    const addresses=new Set();
    let cursor=null;
    do {
      const page=await callApi({action:'ledger_candidates',cursor});
      for(const address of page.addresses||[]) addresses.add(address);
      if(page.nextCursor && page.nextCursor===cursor) throw new Error('목록 페이지 이동 오류');
      cursor=page.nextCursor;
      setMessage('건축물대장 보완 대상 주소 '+addresses.size+'개 확인 중');
    } while(cursor);
    const list=[...addresses];
    let updated=0,skipped=0,errors=0,done=0;
    const failures=[];
    setLedgerReport({total:list.length,done,updated,skipped,errors,failures:[]});
    for(const address of list) {
      setMessage('건축물대장 조회 '+(done+1)+' / '+list.length+' : '+address);
      try {
        const result=await callApi({action:'ledger_fill_address',address});
        updated+=Number(result.updated||0);
        skipped+=Number(result.skipped||0);
        errors+=Number(result.errors||0);
        if(result.reason || result.errors) failures.push({address,reason:result.reason||'일부 매물 저장 실패'});
        if(result.reason==='공공데이터 API 설정 없음') {done++;break;}
      } catch(error) {
        errors++;
        failures.push({address,reason:error.message||'조회 실패'});
      }
      done++;
      setLedgerReport({total:list.length,done,updated,skipped,errors,failures:[...failures]});
    }
    setLedgerReport({total:list.length,done,updated,skipped,errors,failures:[...failures]});
    await onReload?.();
    setMessage('건축물대장 보완: '+done+'/'+list.length+'개 주소 처리, '+updated+'개 매물 저장. 실패 주소 '+failures.length+'개. 면적·방향 등 호실별 정보는 별도 검수.');
  }

  function runLedgerBackfill() {
    return run('건축물대장 자동 보완을 시작합니다.',fillLedgers);
  }

  function finalizeBatch() {
    if (!batch?.id || !preview) return;
    const force = Boolean(preview.requiresStrongConfirmation);
    return run('전체 batch를 완료하고 있습니다.', async () => {
      const result = await callApi({
        action: 'finalize',
        batchId: batch.id,
        force,
        confirmation: force ? confirmation : ''
      });
      setBatch((current) => ({ ...current, ...result.result, status: 'completed' }));
      setMessage(`전체 가져오기가 완료됐습니다. missing ${result.result.missingCount || 0}건.`);
      setConfirmation('');
      await onReload?.();
      if(autoLedger) {
        try {await fillLedgers();}
        catch(error) {setMessage('전체 가져오기는 완료됐지만 건축물대장 보완은 중단됐습니다: '+(error.message||'오류')+'. 아래 버튼으로 다시 실행하세요.');}
      }
    });
  }

  function loadQuickReview() {
    return run('검수대기 간편매물을 불러오고 있습니다.', async () => {
      const result = await callApi({ action: 'list_quick_review' });
      setQuickReview(result.properties || []);
      setMessage(`검수대기 간편매물 ${result.properties?.length || 0}건을 불러왔습니다.`);
    });
  }

  function approveQuick(propertyId) {
    return run('필수 공개정보를 확인하고 있습니다.', async () => {
      try {
        await callApi({ action: 'approve_quick', propertyId });
        setQuickReview((items) => items.filter((item) => item.id !== propertyId));
        setMessage('간편매물을 최소정보 기준으로 공개했습니다. 사진은 없어도 사진 준비중으로 노출됩니다.');
        await onReload?.();
      } catch (error) {
        const fields = error?.payload?.missingFields;
        throw new Error(Array.isArray(fields)
          ? `공개 필수정보가 부족합니다: ${fields.join(', ')}`
          : error.message);
      }
    });
  }

  return (
    <section className="gumi-import-page">
      <div className="gumi-import-header">
        <div><p className="section-eyebrow">GUMI VACANCY</p><h2>칸 공실 조회 · 자료 가져오기</h2></div>
        <span className={`gumi-auth-chip ${session ? 'ok' : 'warn'}`}>{session ? '대표 관리자 통합 인증' : '쓰기 잠김'}</span>
      </div>

      {!session && <p className="gumi-auth-form">대표 관리자 인증 세션을 확인하고 있습니다. 세션이 만료된 경우 대표 관리자에서 다시 로그인해주세요.</p>}

      <VacancySearch callApi={callApi} enabled={Boolean(session)} key={session?.user?.id || "signed-out"} />
      <GemiWorkbookPanel callApi={callApi} enabled={Boolean(session)} key={"gemi-"+(session?.user?.id||"signed-out")} />
      <GemiWorkbookPanel provider="dongjin" callApi={callApi} enabled={Boolean(session)} key={"dongjin-"+(session?.user?.id||"signed-out")} />
      <details open={busy||batch?.status==='open'||undefined}>
      <summary style={{cursor:'pointer',fontWeight:700,padding:'14px 0'}}>구미공실 자료 가져오기 및 관리 (펼치기)</summary>
      <div className="gumi-batch-toolbar">
        <button type="button" onClick={startBatch} disabled={!session || busy || batch?.status === 'open'}>전체 갱신 작업 시작</button>
        <button type="button" onClick={resumeBatch} disabled={!session || busy}>열린 작업 재개</button>
        <span>현재 batch: {batch?.id || '없음'}</span>
        <span>상태: {batch?.status || '-'}</span>
      </div>

      <textarea
        className="gumi-import-textarea"
        value={text}
        onChange={(event) => setText(event.target.value)}
        rows={18}
        placeholder="구미공실 자료를 한 번에 최대 1,000건 붙여넣으세요. 원본은 저장하거나 서버로 보내지 않습니다."
      />
      <div className="gumi-import-actions">
        <button type="button" onClick={analyze} disabled={!text.trim() || busy}>분석하기</button>
        <button type="button" onClick={importChunk} disabled={!session || !batch?.id || batch.status !== 'open' || !analysis?.records?.length || busy}>현재 1,000건 추가</button>
      </div>

      <div className="gumi-import-stats">
        <Stat label="분석 전체" value={stats.total} />
        <Stat label="최근 3개월" value={stats.recent90} />
        <Stat label="저장 가능" value={stats.ready} />
        <Stat label="중복확인 필요" value={stats.duplicate} />
        <Stat label="오류" value={stats.errors} />
        <Stat label="Batch 누적" value={batch?.total_count} />
        <Stat label="신규" value={batch?.new_count} />
        <Stat label="갱신" value={batch?.updated_count} />
      </div>

      {analysis?.records?.length > 0 && (
        <div className="gumi-preview-table-wrap"><table className="gumi-preview-table"><thead><tr><th>#</th><th>주소</th><th>호실</th><th>종류</th><th>보증금/월세</th><th>판정</th></tr></thead><tbody>
          {analysis.records.slice(0, 100).map((item) => <tr key={`${item.rowNumber}-${item.sourceIntSeq || item.canonicalIdentity}`}><td>{item.rowNumber}</td><td>{item.address || '-'}</td><td>{item.unit || '불확실'}</td><td>{item.sourcePropertyType || '-'}</td><td>{item.depositAmount ?? '-'} / {item.rentAmount ?? '-'}</td><td>{item.disposition}</td></tr>)}
        </tbody></table>{analysis.records.length > 100 && <p>미리보기는 앞 100건만 표시합니다.</p>}</div>
      )}

      {batch?.status === 'open' && (
        <section className="gumi-finalize-panel">
          <h3>전체 가져오기 완료</h3>
          <p>이 버튼을 누르기 전에는 기존 quick 매물을 missing 처리하지 않습니다.</p>
          <button type="button" onClick={loadFinalizePreview} disabled={busy}>이전 batch와 건수 비교</button>
          {preview && <div className={preview.requiresStrongConfirmation ? 'gumi-drop-warning' : 'gumi-count-preview'}>
            <p>이번 batch: <strong>{preview.currentTotal}</strong></p><p>이전 completed batch: <strong>{preview.previousTotal}</strong></p><p>차이: <strong>{preview.difference}</strong></p><p>감소율: <strong>{Math.max(0, Number(preview.dropRatio || 0) * 100).toFixed(1)}%</strong></p>
            {preview.requiresStrongConfirmation && <><strong>15% 이상 급감했습니다. 자료 누락 여부를 다시 확인하세요.</strong><input value={confirmation} onChange={(event) => setConfirmation(event.target.value)} placeholder={CONFIRMATION_TEXT} /></>}
            <button type="button" onClick={finalizeBatch} disabled={busy || (preview.requiresStrongConfirmation && confirmation !== CONFIRMATION_TEXT)}>전체 가져오기 완료 확정</button>
          </div>}
        </section>
      )}

      <section className="gumi-finalize-panel">
        <h3>건축물대장 자동 보완</h3>
        <label><input type="checkbox" checked={autoLedger} disabled={busy} onChange={e=>setAutoLedger(e.target.checked)} /> 전체 가져오기 완료 후 자동 보완</label>
        <p>구미공실 출처가 확인된 활성 간편매물만 대상으로, 주소가 일치하는 단일 건물의 공적 자료를 빈 항목에만 채웁니다. 여러 동 또는 주소 불일치는 수동 확인 대상입니다. 매물의 공개·승인 상태는 변경하지 않습니다.</p>
        <button type="button" onClick={runLedgerBackfill} disabled={!session||busy||batch?.status==='open'}>기존 구미공실 매물 건축물대장 일괄 보완</button>
        {ledgerReport&&<div>
          <p>주소 처리 {ledgerReport.done}/{ledgerReport.total} · 매물 보완 {ledgerReport.updated}건 · 건너뜀 {ledgerReport.skipped}건 · 오류 {ledgerReport.errors}건</p>
          {ledgerReport.failures.length>0&&<details><summary>조회·저장 실패 주소 {ledgerReport.failures.length}개</summary><ul>{ledgerReport.failures.map((v,i)=><li key={i}>{v.address} — {v.reason}</li>)}</ul></details>}
        </div>}
      </section>

      <section className="gumi-quick-review"><div><h3>최소정보 미충족 간편매물 검수</h3><button type="button" onClick={loadQuickReview} disabled={!session || busy}>검수대기 불러오기</button></div>
        {quickReview.map((property) => <article key={property.id}><div><strong>매물번호 {property.listing_number} · {property.title}</strong><p>{property.address} / {property.real_unit || '호실 미확인'} · {property.deposit}/{property.rent}</p>{property.missing_fields?.length > 0 && <p className="gumi-missing-fields">공개 필수정보 부족: {property.missing_fields.join(', ')}</p>}</div><button type="button" onClick={() => approveQuick(property.id)} disabled={busy || property.missing_fields?.length > 0}>필수정보 확인 후 공개</button></article>)}
      </section>
      <p className="status-text" role="status">{message}</p>
      </details>
    </section>
  );
}
