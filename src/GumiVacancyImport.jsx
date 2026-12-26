import React, { useEffect, useMemo, useState } from 'react';
import { parseGumiVacancyMarkdown } from './gumiVacancyParser';

const CONFIRMATION_TEXT = '전체 가져오기 완료';

function Stat({ label, value }) {
  return <div className="gumi-import-stat"><span>{label}</span><strong>{value ?? 0}</strong></div>;
}

export default function GumiVacancyImport({ supabase, onReload }) {
  const [session, setSession] = useState(null);
  const [text, setText] = useState('');
  const [analysis, setAnalysis] = useState(null);
  const [batch, setBatch] = useState(null);
  const [preview, setPreview] = useState(null);
  const [confirmation, setConfirmation] = useState('');
  const [confirmedTotal, setConfirmedTotal] = useState('');
  const [openBatches, setOpenBatches] = useState([]);
  const [batchReview, setBatchReview] = useState([]);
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
    if(result.overflowCount) {setMessage(`원본 ${result.inputCount}건: 1,000건씩 나눠 붙여넣으세요. 저장은 차단됩니다.`);return;}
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
      setBatchReview([]);
      setPreview(null);
      setMessage(`Batch ${result.batch.id}가 생성됐습니다. 1,000건씩 계속 추가할 수 있습니다.`);
    });
  }

  function resumeBatch() {
    return run('열린 전체 갱신 작업을 확인하고 있습니다.', async () => {
      const result = await callApi({ action: 'list_open_batches' });
      setOpenBatches(result.batches||[]);
      setBatch(null);
      setPreview(null);
      setMessage(result.batches?.length ? '이어갈 작업을 아래에서 선택하세요.' : '재개할 열린 작업이 없습니다.');
    });
  }

  function importChunk() {
    if (!batch?.id || !analysis?.records?.length || analysis.overflowCount || !analysis.readyCount) return;
    return run('현재 chunk를 저장하고 있습니다.', async () => {
      const result = await callApi({ action: 'import_chunk', batchId: batch.id, records: analysis.records });
      setBatch(result.batch);
      setText('');
      setAnalysis(null);
      setPreview(null);
      setMessage('확인된 매물을 저장하고 불확실한 자료는 검수 대상으로 보관했습니다. 기존 매물을 missing 처리하지 않습니다.');
    });
  }

  function loadFinalizePreview() {
    if (!batch?.id) return;
    return run('완료 전 건수 차이를 확인하고 있습니다.', async () => {
      const result = await callApi({ action: 'finalize_preview', batchId: batch.id });
      setPreview(result.preview);
      setConfirmation('');setConfirmedTotal('');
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
    if (preview.unresolvedCount || confirmation !== CONFIRMATION_TEXT || Number(confirmedTotal)!==Number(preview.currentTotal)) return;
    const force = true;
    return run('전체 batch를 완료하고 있습니다.', async () => {
      const result = await callApi({
        action: 'finalize',
        batchId: batch.id,
        force,
        confirmation, confirmedTotal: Number(confirmedTotal)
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

  function loadBatchReview() {
    if(!batch?.id)return;
    return run('보관된 검수 자료를 불러옵니다.',async()=>{
      const result=await callApi({action:'list_batch_review',batchId:batch.id});
      setBatchReview(result.rows||[]);
      setMessage('검수 자료 '+(result.rows||[]).length+'건을 확인했습니다. 실제 정보를 확인하여 올바른 자료로 다시 입력하세요.');
    });
  }
  function closeKeepingExisting() {
    if(!batch?.id||!window.confirm('현재 저장된 매물은 유지됩니다. 이번 작업은 전체 갱신 비교 없이 종료하고 기존 매물은 누락 처리하지 않습니다. 계속하시겠습니까?')) return;
    return run('기존 매물을 유지하고 작업을 종료합니다.',async()=>{
      const result=await callApi({action:'close_keep_existing',batchId:batch.id,confirmation:'기존 매물 유지'});
      setBatch(result.batch);setPreview(null);setOpenBatches([]);await onReload?.();
      setMessage('작업을 종료했습니다. 저장된 매물은 유지되며 기존 매물을 누락 처리하지 않았습니다.');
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
        <div><p className="section-eyebrow">GUMI VACANCY</p><h2>구미공실 가져오기</h2></div>
        <span className={`gumi-auth-chip ${session ? 'ok' : 'warn'}`}>{session ? '대표 관리자 통합 인증' : '쓰기 잠김'}</span>
      </div>

      {!session && <p className="gumi-auth-form">대표 관리자 인증 세션을 확인하고 있습니다. 세션이 만료된 경우 대표 관리자에서 다시 로그인해주세요.</p>}

      <div className="gumi-batch-toolbar">
        <button type="button" onClick={startBatch} disabled={!session || busy || batch?.status === 'open'}>전체 갱신 작업 시작</button>
        <button type="button" onClick={resumeBatch} disabled={!session || busy}>열린 작업 재개</button>
        <span>현재 batch: {batch?.id || '없음'}</span>
        <span>상태: {batch?.status || '-'}</span>
      </div>

      {openBatches.length>0 && <div className="gumi-finalize-panel"><h3>열린 작업 선택</h3>{openBatches.map(b=><div key={b.id}><button type="button" disabled={busy} onClick={()=>{setBatch(b);setOpenBatches([]);setPreview(null);setBatchReview([]);setMessage('선택한 작업을 재개했습니다.');}}>{new Date(b.started_at).toLocaleString('ko-KR')} · 누적 {b.total_count}건 · 검수 {b.duplicate_count}건</button></div>)}</div>}
      <p>1. 전체 갱신 작업 시작 또는 재개 → 2. 붙여넣기 → 3. 분석하기 → 4. 저장 가능 건수 확인 후 추가 → 5. 전체 자료 검증 후 종료</p>
      <textarea
        className="gumi-import-textarea"
        value={text}
        onChange={(event) => {setText(event.target.value);setAnalysis(null);setPreview(null);}}
        rows={18}
        placeholder="구미공실 자료를 한 번에 최대 1,000건 붙여넣으세요. 원본은 저장하거나 서버로 보내지 않습니다."
      />
      <div className="gumi-import-actions">
        <button type="button" onClick={analyze} disabled={!text.trim() || busy}>분석하기</button>
        <button type="button" onClick={importChunk} disabled={!session || !batch?.id || batch.status !== 'open' || !analysis?.readyCount || analysis.overflowCount || busy}>확인된 매물 추가</button>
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
          {[...analysis.records].sort((a,b)=>Number(a.disposition==='ready')-Number(b.disposition==='ready')).slice(0, 150).map((item) => <tr key={`${item.rowNumber}-${item.sourceIntSeq || item.canonicalIdentity}`}><td>{item.rowNumber}</td><td>{item.address || '-'}</td><td>{item.unit || '불확실'}</td><td>{item.sourcePropertyType || '-'}</td><td>{item.depositAmount ?? '-'} / {item.rentAmount ?? '-'}</td><td>{item.disposition==='ready'?'저장 가능':item.errors.map(e=>({address_missing:'주소 확인',unit_uncertain:'호실 확인',property_type_missing:'매물 종류 확인',date_invalid:'날짜 확인',date_missing:'날짜 없음',price_missing:'가격 확인',trade_review:'거래형태 확인',conflicting_duplicate:'동일 호실 가격 충돌',duplicate_in_paste:'중복 자료',row_incomplete:'잘린 데이터'}[e]||e)).join(' · ')||'검수 필요'}</td></tr>)}
        </tbody></table>{analysis.records.length > 150 && <p>검수 필요 자료를 우선 표시합니다 (최대 150건).</p>}</div>
      )}

      {batch?.id && <div className="gumi-finalize-panel">
        <button type="button" disabled={busy} onClick={loadBatchReview}>보관된 검수 자료 보기 ({batch.duplicate_count||0}건)</button>
        {batchReview.length>0&&<div className="gumi-preview-table-wrap"><table className="gumi-preview-table"><thead><tr><th>주소</th><th>호실</th><th>종류</th><th>보증금 / 월세</th><th>검수</th></tr></thead><tbody>{batchReview.map(row=><tr key={row.id}><td>{row.address||'확인 필요'}</td><td>{row.unit||'-'}</td><td>{row.sourcePropertyType||'-'}</td><td>{row.depositAmount??'-'} / {row.rentAmount??'-'}</td><td>원본 확인 필요</td></tr>)}</tbody></table></div>}
      </div>}
      {batch?.status === 'open' && (
        <section className="gumi-finalize-panel">
          <h3>전체 가져오기 완료</h3>
          <p>이 버튼을 누르기 전에는 기존 quick 매물을 missing 처리하지 않습니다.</p>
          <button type="button" onClick={loadFinalizePreview} disabled={busy||Boolean(text.trim())}>이전 batch와 건수 비교</button>
          <button type="button" onClick={closeKeepingExisting} disabled={busy}>기존 매물 유지하고 작업 종료</button>
          {preview && <div className={preview.requiresStrongConfirmation ? 'gumi-drop-warning' : 'gumi-count-preview'}>
            <p>이번 batch: <strong>{preview.currentTotal}</strong></p><p>이전 completed batch: <strong>{preview.previousTotal}</strong></p><p>차이: <strong>{preview.difference}</strong></p><p>감소율: <strong>{Math.max(0, Number(preview.dropRatio || 0) * 100).toFixed(1)}%</strong></p>
            {preview.requiresStrongConfirmation && <strong>15% 이상 급감했습니다. 자료 누락 여부를 다시 확인하세요.</strong>}
            {preview.unresolvedCount>0 ? <p>검수 미완료 {preview.unresolvedCount}건: 기존 매물 누락 처리는 차단되었습니다. 기존 매물 유지 종료를 이용하세요.</p> : <>
              <p>전체 자료가 맞는지 확인 후 건수와 확인 문구를 입력하세요. 이번 작업에 없는 기존 구미공실 매물은 누락 처리됩니다.</p>
              <input type="number" min="1" value={confirmedTotal} onChange={e=>setConfirmedTotal(e.target.value)} placeholder="확인된 전체 건수" />
              <input value={confirmation} onChange={e=>setConfirmation(e.target.value)} placeholder={CONFIRMATION_TEXT} />
              <button type="button" onClick={finalizeBatch} disabled={busy || confirmation!==CONFIRMATION_TEXT || Number(confirmedTotal)!==Number(preview.currentTotal)}>전체 가져오기 완료 확정</button>
            </>}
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
    </section>
  );
}
