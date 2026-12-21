import assert from 'node:assert/strict';
import { extractListingNumbers, monthlyTotal, describeProperty, compareProperties, isPropertyQuestion, shouldDescribeProperty } from '../src/consultationAnswers.js';

const a = { listingNumber: 3897, title: '진평동 미니투룸', address: '구미시 진평동',
  deposit: '200', rent: '20', maintenanceFee: '10', area: '40㎡',
  floorInfo: '2층 / 4층', moveIn: '즉시입주', parking: '확인 필요',
  summary: '에어컨과 세탁기', photoUrls: ['a.jpg'], detailUrl: '/#/listing/abc' };
const b = { ...a, listingNumber: 3891, rent: '30', maintenanceFee: '7', area: '50㎡', detailUrl: '/#/listing/def' };
assert.deepEqual(extractListingNumbers('3897번 방의 장점과 3891번 비교해 줘'), [3897, 3891]);
assert.deepEqual(extractListingNumbers('매물번호 3897이 어때?'), [3897]);
assert.deepEqual(extractListingNumbers('진평동 미니투룸 추천해 줘'), []);
assert.equal(monthlyTotal(a), 30);
assert.equal(monthlyTotal({ ...a, rent: '200,000원' }), 30);
assert(describeProperty(a, '이 방 장점이 뭐야?').includes('에어컨과 세탁기'));
assert(describeProperty(a, '이 방 계약하면 유리한 점?').includes('월 30만원'));
assert(describeProperty(a, '사진 몇 장?').includes('1장'));
assert(compareProperties(a, b).includes('3891'));
assert(compareProperties(a, b).includes('37만원'));
assert(isPropertyQuestion('이 방 장점은?'));
const selected = { hasSelectedProperty: true };
for (const question of ['이방은 어때', '이방 어떤점이좋아?', '지금 방 좋은점', '이방은 어떤 점이 좋아?', '괜찮은 방이야?', '이 방 추천해?', '장점', '이 방 옵션은?', '사진 보여줘', '이 방 주차돼?']) {
  assert(shouldDescribeProperty(question, selected), question);
  const reply = describeProperty(a, question);
  assert(reply.includes('3897'), question);
  assert(!reply.includes('지역이나 방 종류'), question);
}
assert(shouldDescribeProperty('이 미니투룸 어때', { ...selected, mentionsSearchTarget: true }));
for (const question of ['진평동 미니투룸 추천해 줘', '이 방보다 더 싼 방 추천', '다른 방 찾아줘', '주차되는 방 추천', '월세 30만원', '이 방 보러 가고 싶어', '이 방 방보기 예약']) {
  assert.equal(shouldDescribeProperty(question, selected), false, question);
}
assert.equal(shouldDescribeProperty('진평동 원룸 월세', { ...selected, mentionsSearchTarget: true }), false);
// 장점이 없는 문구 대신 해당 매물의 실제 공개 등록값을 사용합니다.
const room = { ...a, listingNumber: 3908, title: '원룸 월세 2000/20', tradeType: '월세',
  deposit: '200', maintenanceFee: '관리비 5만원 별도', direction: '남향 (방 기준)',
  convenience: ['에어컨', '세탁기', '냉장고', '확인 필요'],
  maintenanceIncludes: '인터넷\n수도요금', parking: '총 2대 / 주차가능',
  summary: '', description: '' };
for (const question of ['이방은 어때', '지금 방 좋은점']) {
  const reply = describeProperty(room, question);
  for (const fact of ['3908', '남향', '에어컨', '세탁기', '인터넷', '즉시입주', '월 25만원', '제목과 등록 금액이 서로 달라']) assert(reply.includes(fact), fact);
  assert(!reply.includes('등록된 상세 설명이 없습니다.'));
  assert(!reply.includes('확인 필요'));
}
const sale = { ...room, tradeType: '매매', salePrice: '35000', title: '다가구 매매', deposit: '', rent: '' };
assert(describeProperty(sale, '매매가 얼마예요?').includes('매매가 35000'));
assert(!describeProperty(sale, '이 방 좋은점').includes('월세와 관리비 합계'));
assert.equal(monthlyTotal(sale), null);
console.log('AI listing explanation and comparison tests: ok');

// Exercise the actual API with isolated in-memory responses, including two distinct
// listing sessions. No production conversations, DB writes, or LLM calls are used.
const originalFetch = globalThis.fetch;
const savedEnv = { SUPABASE_URL: process.env.SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY, OPENAI_API_KEY: process.env.OPENAI_API_KEY };
const fakeRows = [
  { id: '11111111-1111-4111-8111-111111111111', listing_number: 3908, title: '원룸 월세 200/20', trade_type: '월세', category: '원룸', deposit: '200', rent: '20', maintenance_fee: '5', direction: '남향', move_in: '즉시입주', convenience: ['냉장고'], maintenance_includes: '수도요금', status: 'published', availability_status: 'active', review_state: 'approved', ad_visibility: '공개' },
  { id: '22222222-2222-4222-8222-222222222222', listing_number: 3867, title: '미니투룸 월세 200/21', trade_type: '월세', category: '미니투룸', deposit: '200', rent: '21', maintenance_fee: '9', direction: '동향', convenience: ['세탁기'], status: 'published', availability_status: 'active', review_state: 'approved', ad_visibility: '공개' }
];
const conversations = new Map();
const unexpectedRequests = [];
process.env.SUPABASE_URL = 'https://example.invalid';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-only-key';
process.env.OPENAI_API_KEY = 'test-only-key';

function jsonResponse(data, status = 200) {
  return new Response(data === null ? null : JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
}
globalThis.fetch = async (url, options = {}) => {
  const parsed = new URL(url);
  const route = parsed.pathname.split('/').at(-1);
  const method = options.method || 'GET';
  const body = options.body ? JSON.parse(options.body) : {};
  const equal = (key) => parsed.searchParams.get(key)?.replace(/^eq\./u, '');
  if (route === 'ai_conversations') {
    if (method === 'POST') {
      const id = 'conversation-' + (conversations.size + 1);
      const record = { id, status: 'active', ...body };
      conversations.set(id, record);
      return jsonResponse({ id, status: record.status }, 201);
    }
    const record = conversations.get(equal('id'));
    if (method === 'PATCH') {
      Object.assign(record, body);
      return jsonResponse(null, 204);
    }
    return jsonResponse(record && equal('access_token_hash') === record.access_token_hash ? [record] : []);
  }
  if (route === 'properties' && method === 'GET') {
    const row = fakeRows.find((item) => item.id === equal('id'));
    return jsonResponse(row && ['status', 'availability_status', 'review_state', 'ad_visibility'].every((k) => equal(k) === row[k]) ? [row] : []);
  }
  if (route === 'ai_conversation_messages' && method === 'POST') return jsonResponse(null, 201);
  unexpectedRequests.push(parsed.pathname);
  return jsonResponse({ error: 'unexpected mocked request' }, 500);
};

try {
  const { default: handler } = await import('../api/ai-consultation.js');
  async function call(body) {
    let status;
    let result;
    await handler({ method: 'POST', body, headers: {} }, {
      setHeader() {},
      status(value) { status = value; return this; },
      json(value) { result = value; return value; }
    });
    assert.equal(status, 200, JSON.stringify(result));
    return result;
  }
  for (const row of fakeRows) {
    const started = await call({ action: 'start', propertyId: row.id });
    assert(started.reply.includes(String(row.listing_number)));
    for (const message of ['이방은 어때', '지금 방 좋은점']) {
      const answer = await call({ action: 'message', conversationId: started.conversationId, accessToken: started.accessToken, message });
      assert(answer.reply.includes(String(row.listing_number)));
      assert(answer.reply.includes(row.direction));
      assert(answer.reply.includes(row.convenience[0]));
      assert(!answer.reply.includes('지역이나 방 종류'));
    }
  }
  assert.deepEqual(unexpectedRequests, []);
  console.log('Current-listing API context and colloquial questions: ok');
} finally {
  globalThis.fetch = originalFetch;
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
}
