import React, { useEffect, useRef, useState } from 'react';

const STORAGE_KEY = 'kanAiConsultation';

async function post(payload, token) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 18000);
  try {
  const response = await fetch('/api/ai-consultation', {
    method: 'POST',
    signal: controller.signal,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(payload)
  });
  const responseText = await response.text();
  let result = null;
  try { result = responseText ? JSON.parse(responseText) : null; } catch { result = null; }
  if (!response.ok || result?.ok === false) throw new Error(result?.error || '상담 요청에 실패했습니다.');
  if (!result || result.ok !== true) throw new Error('AI 상담 서버의 응답 형식을 확인할 수 없습니다.');
  return result;
  } catch (error) {
    if (error?.name === 'AbortError') throw new Error('서버 응답이 지연되고 있습니다. 잠시 후 다시 시도해 주세요.');
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

export function openAiConsultation(propertyId = null, mode = null) {
  window.dispatchEvent(new CustomEvent('kan:ai-open', { detail: { propertyId, mode } }));
}

export default function AIConsultation() {
  const [open, setOpen] = useState(false);
  const [conversation, setConversation] = useState(() => {
    try { return JSON.parse(sessionStorage.getItem(STORAGE_KEY) || 'null'); } catch { return null; }
  });
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const endRef = useRef(null);
  const startingRef = useRef(false);

  useEffect(() => {
    const listener = (event) => {
      setOpen(true);
      if (event.detail?.mode === 'status') {
        if (conversation && conversation.propertyId === event.detail.propertyId) checkViewingStatus();
        else setMessages([{role:'assistant',content:'이 기기의 해당 매물 상담 기록이 없습니다. 기존 상담 또는 담당자에게 확인해 주세요.'}]);
      }
      else if (event.detail?.propertyId) {
        if (conversation?.propertyId === event.detail.propertyId) {
          if (event.detail.mode === 'self_requested') submit(null, '혼자 방보기 예약');
          else if (!messages.length) restore();
        } else start(event.detail.propertyId, true, event.detail.mode);
      }
      else if (!conversation && !startingRef.current) start();
      else if (conversation && !messages.length) restore();
    };
    window.addEventListener('kan:ai-open', listener);
    return () => window.removeEventListener('kan:ai-open', listener);
  }, [conversation, messages.length]);

  useEffect(() => {
    if (open) {
      const container = endRef.current?.parentElement;
      if (container) container.scrollTop = container.scrollHeight;
    }
  }, [messages, open]);

  async function start(propertyId = null, force = false, mode = null) {
    if (conversation && !force) return conversation;
    if (startingRef.current) return null;
    startingRef.current = true;
    setBusy(true);
    try {
      const result = await post({ action: 'start', propertyId, mode });
      const next = { conversationId: result.conversationId, accessToken: result.accessToken, propertyId };
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      setConversation(next);
      setMessages([{ role: 'assistant', content: result.reply }]);
      return next;
    } catch (error) {
      setMessages([{ role: 'assistant', content: error.message }]);
      return null;
    } finally { startingRef.current = false; setBusy(false); }
  }

  async function restore() {
    if (!conversation || startingRef.current) return;
    setBusy(true);
    try {
      const result = await post({ action: 'history', ...conversation });
      setMessages(result.messages?.length ? result.messages : [{ role: 'assistant', content: '원하는 지역과 방 종류를 자유롭게 말씀해주세요.' }]);
    } catch (error) {
      if (/유효하지 않은 상담/u.test(error.message)) {
        sessionStorage.removeItem(STORAGE_KEY);
        setConversation(null);
        setMessages([{ role: 'assistant', content: '이전 상담이 만료되었습니다. 새 상담을 시작해 주세요.' }]);
      } else setMessages([{ role: 'assistant', content: error.message }]);
    } finally { setBusy(false); }
  }

  async function toggle() {
    const nextOpen = !open;
    setOpen(nextOpen);
    if (!nextOpen) return;
    if (!conversation && !startingRef.current) await start();
    else if (conversation && !messages.length) await restore();
  }

  async function submit(event, explicitMessage = null) {
    event?.preventDefault();
    const message = (explicitMessage ?? input).trim();
    if (!message || busy) return;
    let active = conversation;
    if (!active) active = await start();
    if (!active) return;
    setInput('');
    setMessages((items) => [...items, { role: 'customer', content: message }]);
    setBusy(true);
    try {
      const result = await post({ action: 'message', ...active, message });
      setMessages((items) => [...items, { role: 'assistant', content: result.reply, recommendations: result.recommendations || [] }]);
    } catch (error) {
      setMessages((items) => [...items, { role: 'assistant', content: error.message }]);
    } finally { setBusy(false); }
  }

  async function checkViewingStatus() {
    if (!conversation || busy) return;
    setBusy(true);
    try {
      const result = await post({action:'viewing_status', ...conversation});
      setMessages(items => [...items, {role:'assistant',content:result.reply}]);
    } catch (error) { setMessages(items => [...items,{role:'assistant',content:error.message}]); }
    finally { setBusy(false); }
  }

  async function sendViewingOutcome(outcome) {
    if (!conversation || busy) return;
    setBusy(true);
    try {
      const result = await post({action:'viewing_outcome', ...conversation, outcome});
      setMessages(items => [...items,{role:'assistant',content:result.reply}]);
    } catch (error) { setMessages(items => [...items,{role:'assistant',content:error.message}]); }
    finally { setBusy(false); }
  }

  function reset() {
    sessionStorage.removeItem(STORAGE_KEY);
    setConversation(null);
    setMessages([]);
    if (!startingRef.current) start(null, true);
  }

  return <>
    <button type="button" className="ai-consultation-fab" onClick={toggle}>AI 매물상담</button>
    {open && <aside className="ai-consultation-panel" aria-label="AI 매물상담">
      <header><div><strong>칸 AI 매물상담</strong><small>현재 공개 공실만 검색합니다</small></div><button type="button" onClick={() => setOpen(false)}>×</button></header>
      <div className="ai-consultation-messages">
        {!messages.length && <p className="ai-message assistant">상담을 시작하고 있습니다.</p>}
        {messages.map((message, index) => message.recommendations?.length
          ? <div key={`${message.role}-${index}`} className={`ai-message ${message.role}`}>
            <p>{message.content.split('\n').filter((line) => !line.trim().startsWith('/#/listing/')).join('\n')}</p>
            <div style={{ display: 'grid', gap: 10, marginTop: 10 }}>
              {message.recommendations.map((recommendation) => <div key={recommendation.propertyId}><a href={recommendation.detailUrl} style={{ display: 'grid', gridTemplateColumns: '88px 1fr', gap: 10, padding: 10, border: '1px solid #ddd', borderRadius: 10, color: 'inherit', textDecoration: 'none' }}>
                {recommendation.photoUrls?.[0]
                  ? <img src={recommendation.photoUrls[0]} alt={recommendation.title || `매물번호 ${recommendation.listingNumber}`} style={{ width: 88, height: 88, objectFit: 'cover', borderRadius: 8 }} />
                  : <span style={{ width: 88, height: 88, display: 'grid', placeItems: 'center', borderRadius: 8, background: '#f1f1f1' }}>사진 준비중</span>}
                <span>
                  <strong>매물번호 {recommendation.listingNumber}</strong><br />
                  {recommendation.title || '-'}<br />
                  {recommendation.address || '-'}<br />
                  보증금 {recommendation.deposit || '-'} / 월세 {recommendation.rent || '-'}<br />
                  관리비 {recommendation.maintenanceFee || '-'}
                </span>
              </a><div style={{display:'flex',gap:8,flexWrap:'wrap',marginTop:6}}>
                <button type="button" disabled={busy} onClick={() => submit(null, `매물번호 ${recommendation.listingNumber} 방보기 예약`)}>직원 안내 요청</button>
                <button type="button" disabled={busy} onClick={() => submit(null, `매물번호 ${recommendation.listingNumber} 혼자 방보기 예약`)}>혼자 방보기 요청</button>
              </div></div>)}
            </div>
          </div>
          : <p key={`${message.role}-${index}`} className={`ai-message ${message.role}`}>{message.content}</p>)}
        {busy && <p className="ai-message assistant">확인 중입니다…</p>}
        <div ref={endRef} />
      </div>
      <form onSubmit={submit}><input value={input} onChange={(event) => setInput(event.target.value)} maxLength={1000} placeholder="예: 진평동 미니투룸 추천해 줘" aria-label="AI에게 자유롭게 질문하기" /><button disabled={busy}>전송</button></form>
      <div style={{display:'flex',gap:6,flexWrap:'wrap',padding:8}}>
        <button type="button" disabled={!conversation || busy} onClick={checkViewingStatus}>방보기 신청 상태 확인</button>
        <button type="button" disabled={!conversation || busy} onClick={() => sendViewingOutcome('viewed')}>방보기 완료</button>
        <button type="button" disabled={!conversation || busy} onClick={() => sendViewingOutcome('contract_interest')}>이 방 계약 상담 신청</button>
      </div>
      <button type="button" className="ai-new-chat" onClick={reset}>새 상담 시작</button>
    </aside>}
  </>;
}

export function AIConsultationCallout() {
  return <section className="ai-consultation-callout"><div><strong>원하는 매물을 못 찾으셨나요?</strong><p>AI가 현재 등록된 공실에서 조건에 맞는 방을 찾아드립니다.</p></div><button type="button" onClick={() => openAiConsultation()}>AI에게 찾아달라고 하기</button></section>;
}

export function ViewingRequestsAdmin({ supabase, onCount }) {
  const [items, setItems] = useState([]);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  async function call(payload) {
    const { data } = await supabase.auth.getSession();
    const token = data?.session?.access_token;
    if (!token) throw new Error('대표 관리자 통합 로그인 세션이 만료되었습니다. 다시 로그인해주세요.');
    return post(payload, token);
  }

  async function load() {
    setBusy(true);
    try {
      const result = await call({ action: 'admin_list_viewing_requests' });
      setItems(result.requests || []);
      onCount?.(result.newCount || 0);
      setMessage(`신규 ${result.newCount || 0}건 / 전체 ${result.requests?.length || 0}건`);
    } catch (error) { setMessage(error.message); } finally { setBusy(false); }
  }

  async function update(id, staffStatus) {
    const item = items.find(row => row.id === id);
    const selfViewingConfirmed = staffStatus === 'confirmed' && item?.customer_conditions?.viewingMode === 'self_requested';
    if (selfViewingConfirmed && !window.confirm('임대인 동의, 실제 공실 여부, 고객 본인 확인, 방문 시간 및 출입 방법을 모두 확인했습니까?')) return;
    setBusy(true);
    try {
      await call({ action: 'admin_update_viewing_request', requestId: id, staffStatus, selfViewingConfirmed });
      await load();
    } catch (error) { setMessage(error.message); setBusy(false); }
  }

  useEffect(() => { load(); }, []);

  return <section className="viewing-admin"><div className="viewing-admin-head"><h3>방보기 요청</h3><button type="button" onClick={load} disabled={busy}>새로고침</button></div><p>{message}</p>
    {items.map((item) => <article key={item.id}><div><strong>{item.customer_name} · {item.customer_phone}</strong><p>{item.desired_date} {String(item.desired_time).slice(0, 5)} · 매물번호 {item.properties?.listing_number || '-'}</p><p>{item.properties?.address || ''}</p>{item.customer_conditions?.viewingMode === 'self_requested' && <p><strong>셀프 방보기 희망 · 임대인 동의와 공실 확인 후 연락</strong></p>}{item.customer_conditions?.viewingOutcome === 'contract_interest' && <p><strong>계약 상담 희망 · 중개사 권리관계·계약조건 확인 및 설명 필요</strong></p>}{item.customer_conditions?.viewingOutcome === 'viewed' && <p>고객이 방보기 완료를 알렸습니다.</p>}<small>{item.consultation_summary}</small></div><select value={item.staff_status} onChange={(event) => update(item.id, event.target.value)} disabled={busy}><option value="new">신규</option><option value="contacted">연락함</option><option value="confirmed">일정확정</option><option value="completed">완료</option><option value="cancelled">취소</option></select></article>)}
  </section>;
}
