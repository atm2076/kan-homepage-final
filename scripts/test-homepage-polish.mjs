import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { formatListingMaintenance, buildListingSeoTitle, injectSnapshot } from '../api/listing-seo.js';

assert.equal(formatListingMaintenance('관리비 10만원 별도'), '관리비 10만원 별도');
assert.equal(formatListingMaintenance('10만원 별도'), '관리비 10만원 별도');
assert.equal(formatListingMaintenance('10'), '관리비 월 10만원');
assert.equal(formatListingMaintenance('관리비 포함'), '관리비 포함');
assert.equal(formatListingMaintenance('관리비 없음'), '관리비 없음');
assert.equal(formatListingMaintenance(''), '');
assert.equal(
  buildListingSeoTitle({ title: '투룸 월세 2000/43', category: '투룸', address: '경상북도 구미시 수출대로33길 28 (인의동)', trade_type: '월세' }),
  '구미 인의동 투룸 월세 2000/43'
);
assert.equal(
  buildListingSeoTitle({ title: '구미 진평동 원룸 월세', address: '구미시 진평동 101' }),
  '구미 진평동 원룸 월세'
);
assert.equal(
  buildListingSeoTitle({ title: '원룸 월세', address: '경상북도 칠곡군 석적읍 중리 100' }),
  '칠곡 석적읍 원룸 월세'
);


const main = readFileSync(new URL('../src/main.jsx', import.meta.url), 'utf8');
assert(!main.includes('useState(sampleProperties)'));
// Removed listings and genuine fetch errors must be distinguished for customers.
assert(main.includes('setDetailError(LISTING_UNAVAILABLE_MESSAGE)'));
assert(main.includes('setDetailError(LISTING_LOAD_ERROR_MESSAGE)'));
assert(main.includes('다른 매물 보기'));
assert(!main.includes('<ErrorNotice message={detailError} />'));
// Keep owner authentication intact; never re-enable browser-only staff passwords.
assert(main.includes('직원용 매물 등록 일시 중단'));
assert(!main.includes('VITE_STAFF_PASSWORD'));
assert(main.includes('supabase.auth.signInWithPassword'));
assert(main.includes('verifyOwnerSession(data.session)'));
assert(main.includes('const rawList = data || [];'));
assert(main.includes('import.meta.env.DEV && canManageAll ? sampleProperties : []'));
assert(main.includes("blog: 'https://blog.naver.com/atm750'"));
// Owner's existing-listing workflow must be reachable from both read-only views.
assert(main.includes('onClick={() => startEdit(lookupResult, true)}'));
assert(main.includes('onEdit={canEditExisting ? (property) => startEdit(property, true) : undefined}'));
assert(main.includes("typeof onEdit === 'function'"));
assert(main.includes('onClick={() => onEdit(property)}>매물 수정'));
assert(main.includes('if (!property?.id || (isAdminMode && !canEditExisting))'));
assert(main.includes('directEditReturnRef.current = canEditExisting && returnToDetail;'));
assert(main.includes("supabase.from('properties').update(payload).eq('id', editingId)"));
assert(main.includes("if (returnToDetail) verifiedEditRecord = saved;"));
assert(main.includes('setAdminDetailProperty(verifiedEditRecord);'));
assert(main.includes('legalDisclosure.missing.join'));
assert(main.includes('publicLegalDisclosures(form).missing.join'));


// 직원 등록 화면은 기존 한 화면 간단등록으로 유지합니다.
assert(main.includes('const STAFF_REGISTRATION_CLASSIC = true;'));
assert(main.includes("useState(mode === 'staff' ? 'simple' : 'detail')"));
assert(main.includes("staffView === 'register' && !STAFF_REGISTRATION_CLASSIC"));
assert(main.includes("entryMode === 'simple' && (!isStaffMode || (STAFF_REGISTRATION_CLASSIC && staffView === 'register'))"));
assert(main.includes("isStaffMode ? '대표 검수대기로 등록'"));

// 직원 클래식 등록 화면에 옵션 선택이 보이고, 실제 매물 데이터로 저장되어야 합니다.
assert(main.includes("label=\"옵션/편의\""));
assert(main.includes("label=\"안전시설\""));
assert(main.includes("label=\"생활권\""));
assert(main.includes("{(isAdminMode || isStaffMode) && (\n    <SelectableOptionGroup\n      label=\"옵션/편의\""));
assert(main.includes("{(isAdminMode || isStaffMode) && (\n    <SelectableOptionGroup\n      label=\"안전시설\""));
assert(main.includes("{(isAdminMode || isStaffMode) && (\n    <SelectableOptionGroup\n      label=\"생활권\""));
assert(main.includes("mode === 'staff'\n    ? { ...emptyForm, convenienceText: ROOM_STANDARD_OPTIONS.join('\\n'), safetyText: '', educationText: '' }"));
assert(main.includes("...(isStaffMode ? { convenienceText: ROOM_STANDARD_OPTIONS.join('\\n'), safetyText: '', educationText: '' } : {})"));
assert(main.includes("aria-pressed={selected.includes(option)}"));
assert(main.includes("...linesToArray(form.convenienceText)"));

// 직원 한 화면 등록의 매물 상세설명은 기존 description 필드와 동일하게 저장됩니다.
assert(main.includes('<h4>매물 상세설명</h4>'));
assert(main.includes('label="매물 상세설명 (고객 공개용)"'));
assert(main.includes("onChange={(value) => updateField('description', value)}"));
assert(main.includes("const saveForm = isStaffMode\n      ? {\n          ...sourceForm,"));
assert(main.includes("<TextLines value={property.description}"));




const workerCode = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
const events = {};
const store = new Map();
const saved = [];
const cache = {
  addAll: async () => {},
  put: async (key, response) => {
    saved.push(typeof key === 'string' ? key : key.url);
    store.set(typeof key === 'string' ? key : key.url, response);
  }
};
const caches = {
  open: async () => cache,
  match: async (key) => store.get(typeof key === 'string' ? key : key.url),
  keys: async () => ['khan-homepage-pwa-v3'],
  delete: async () => true
};
let failNetwork = false;
const fetch = async (request) => {
  if (failNetwork) throw new Error('offline');
  return new Response('<html>response:'+request.url+'</html>', {
    status: 200,
    headers: { 'Content-Type': 'text/html; charset=utf-8' }
  });
};
const self = {
  location: { origin: 'https://www.khanhouse.co.kr' },
  addEventListener: (name, fn) => { events[name] = fn; },
  skipWaiting: () => {},
  clients: { claim: () => {} }
};
vm.runInNewContext(workerCode, { self, caches, fetch, URL, Response, Set }, { filename: 'sw.js' });
assert.equal(typeof events.fetch, 'function');

async function visit(path, mode = 'navigate') {
  let promise;
  events.fetch({
    request: {
      method: 'GET',
      mode,
      url: 'https://www.khanhouse.co.kr' + path
    },
    respondWith: (value) => { promise = value; }
  });
  if (!promise) return null;
  const response = await promise;
  await new Promise((resolve) => setImmediate(resolve));
  return response;
}

// 검색 전용 페이지를 먼저 방문해도 홈페이지 '/' 캐시는 덮어쓰면 안 됩니다.
const landing = await visit('/gumi-one-room');
assert.equal(landing.status, 200);
assert.equal(saved.length, 0);
const home = await visit('/');
assert.equal(home.status, 200);
assert.deepEqual(saved, ['/']);
await visit('/listing/123');
assert.deepEqual(saved, ['/']);
await visit('/property-photo.jpg', 'cors');
assert.deepEqual(saved, ['/']);

// 오프라인 상세페이지에 홈페이지를 대신 표시하면 안 됩니다.
failNetwork = true;
const offlineListing = await visit('/listing/123');
assert.equal(offlineListing.status, 503);
const offlineHome = await visit('/');
assert.equal(offlineHome.status, 200);
console.log('Homepage final polish: SW cache, truthful listings, fees and blog link OK');

const homeHtml=readFileSync(new URL('../index.html',import.meta.url),'utf8');
assert(homeHtml.includes('home-static-fallback'));
assert(homeHtml.includes('<h1>구미 원룸·투룸'));
assert(homeHtml.includes('href="/gumi-one-room"'));
const detailHtml=injectSnapshot(homeHtml,'<main id="seo-listing-snapshot"><h1>매물</h1></main>');
assert(!detailHtml.includes('home-static-fallback'));
assert(detailHtml.includes('<div id="root"><main id="seo-listing-snapshot">'));
assert(main.includes('customer-mobile-contact'));
const { makeSummary } = await import('../api/building-ledger.js');
assert.equal(makeSummary({indrMechUtcnt:0,oudrMechUtcnt:0,indrAutoUtcnt:0,oudrAutoUtcnt:0}).주차대수,'0');
assert.equal(makeSummary({indrMechUtcnt:0}).주차대수,'');
