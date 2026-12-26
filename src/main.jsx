import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { supabase, isSupabaseReady } from './supabaseClient';
import GumiVacancyImport from './GumiVacancyImport';
import AIConsultation, { AIConsultationCallout, ViewingRequestsAdmin, openAiConsultation } from './AIConsultation';
import './styles.css';
import { rentalTitlePriceConflict, propertyQualityWarnings } from './propertyQuality.js';
import { publicLegalDisclosures, recoverRentalFacts, normalizeRecordedDirection, normalizeRecordedArea, normalizeMaintenanceText, splitBuildingUse, formatBuildingUse, isMultiFamilyBuildingSale, isOwnerlessMultiFamilySale } from './publicLegalDisclosures.js';

// 직원 등록 화면은 변경 전 한 화면 간단등록 양식으로 고정합니다.
// 10단계 위저드는 기록으로 남겨두되 직원에게 표시하지 않습니다.
const STAFF_REGISTRATION_CLASSIC = true;
const STAFF_ACCESS_PAUSED_MESSAGE = '보안 강화를 위해 직원용 매물 등록과 수정이 잠시 중단되었습니다. 대표 관리자에게 문의해 주세요.';
const LISTING_UNAVAILABLE_MESSAGE = '현재 공개가 종료되었거나 확인 중인 매물입니다. 다른 매물을 확인해 주세요.';
const LISTING_LOAD_ERROR_MESSAGE = '매물 정보를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.';

const OFFICE = {
  name: '칸공인중개사사무소',
  address: '경상북도 구미시 인의동 991-4번지 4층',
  broker: '정점식',
  phone: '010-5323-3883',
  tel: '054-474-0367',
  regNo: '제47190-2023-00014',
  blog: 'https://blog.naver.com/atm750'
};

const defaultFilters = {
  trade: '전체',
  room: '전체',
  area: '전체',
  approval: '전체',
  floor: '전체',
  extra: '전체',
  maintenance: '전체',
  moveIn: '전체',
  parking: '전체',
  optionTags: [],
  depositMin: '',
  depositMax: '',
  rentMin: '',
  rentMax: '',
  saleMin: '',
  saleMax: ''
};

const DEAL_MODES = {
  RENT: 'rent',
  SALE: 'sale'
};

const CUSTOMER_PROPERTY_TYPES = ['전체', '원룸', '미니투룸', '투룸', '쓰리룸 이상', '아파트', '상가/사무실', '토지', '다가구매매', '원룸건물매매'];
const CUSTOMER_TRADE_TYPES = ['월세', '전세', '반전세', '매매', '단기'];
const CUSTOMER_POPULAR_KEYWORDS = [
  '구미원룸임대',
  '구미원룸',
  '구미원룸월세',
  '구미투룸',
  '인의동 원룸',
  '진평동 원룸',
  '옥계동 원룸',
  '구평동 미니투룸',
  '공단 근처 방',
  '관리비포함 원룸',
  '즉시입주 원룸',
  '구미다가구매매',
  '구미원룸건물매매'
];
const CUSTOMER_OPTION_FILTERS = ['풀옵션', '엘리베이터', '반려동물 가능', 'LH 가능', '중기청 가능'];

function getYear(value) {
  const match = String(value || '').match(/(19|20)\d{2}/);
  return match ? Number(match[0]) : null;
}

function matchApprovalYear(value, filter) {
  if (filter === '전체') return true;

  const year = getYear(value);
  if (!year) return true;

  const age = new Date().getFullYear() - year;

  if (filter === '5년 이내') return age <= 5;
  if (filter === '10년 이내') return age <= 10;
  if (filter === '15년 이내') return age <= 15;
  if (filter === '15년 이상') return age >= 15;

  return true;
}
// Owner-defined defaults for new room rentals; editable exceptions.
const ROOM_STANDARD_OPTIONS = ['에어컨','세탁기','냉장고','도어락','싱크대','가스레인지','인터넷','유선방송','TV','신발장','전자레인지'];
const ROOM_EXTRA_OPTIONS = ['침대','옷장','스타일러','건조기','책상','의자'];
const GUMI_STANDARD_LIFE = ['편의점 생활권','마트 생활권','식당 생활권','학교 생활권','병원 생활권','버스 교통 (노선 확인)','공단 출퇴근 (거리 확인)'];
function isStandardRoomRental(category,trade) {
  return /^(?:원룸|미니투룸|미투(?:·미니투룸)?|투룸|쓰리룸(?:\s*이상)?)(?:\s*(?:월세|전세|반전세|임대|단기임대|단기))?$/u.test(String(category||'').trim()) &&
    /^(?:월세|전세|반전세|임대|단기임대|단기)$/u.test(String(trade||'').trim());
}
function isGumiUrbanAddress(address) {
  return /(?:^|\s)구미시(?:\s|$)/u.test(String(address||'').trim()) && !/(?:읍|면|리)(?:\s|$)/u.test(String(address||'').trim());
}
function photoClaimUnavailable(property) {
  const notes=[property.title,property.description,property.summary,property.legal_notice,property.photo_captions,property.photo_memo].map(v=>typeof v==='string'?v:JSON.stringify(v||'')).join('\n');
  return getCleanPropertyPhotos(property).length===0 || /(?:예시|샘플|참고용|대표)\s*사진|사진\s*(?:은\s*)?(?:예시|샘플)|실사진\s*(?:없음|미확인)/u.test(notes);
}
function recoverRoomLayout(row, recovered, official) {
  const patch={};
  if(!isStandardRoomRental(row.category,row.trade_type)) return patch;
  const known=v=>String(v??'').trim() && !/^(?:확인\s*필요|미확인|미입력|[-–])$/u.test(String(v).trim());
  const type=String(row.category||'').trim();
  const roomDefault=/^(?:원룸|미니투룸|미투)/u.test(type)?1:/^투룸/u.test(type)?2:null;
  // Never infer three-or-more room counts, or overwrite a recorded layout.
  if(!known(row.room_bath)) {
    if(known(recovered.room_bath)) patch.room_bath=recovered.room_bath;
    else if(roomDefault!==null && !known(row.rooms) && !/(?:방|욕실|화장실)\s*\d+|복층/u.test([row.description,row.summary,row.legal_notice].filter(Boolean).join('\n'))) patch.room_bath='방 '+roomDefault+' / 욕실 1';
  }
  const current=String(row.floor_info||'').trim();
  if(!current.split('/').some(v=>/^(?:지하\s*)?\d+\s*층$|^(?:저층|중층|고층)$/u.test(v.trim()))) {
    const explicit=String(recovered.floor_info||'').split('/').map(v=>v.trim()).find(v=>/^(?:지하\s*)?\d+\s*층$/u.test(v));
    const legacy=String(row.floor||'').trim().match(/^(지하\s*)?([1-9]\d*)\s*층?$/u);
    const actualUnit=String(row.real_unit||row.unit_number||'').trim();
    const unit=actualUnit.match(/^([1-9])([0-9]{2})\s*호?$/u);
    const total=String(official?.total_floor_info||row.total_floor_info||'').match(/^(?:지상|총)?\s*(\d+)\s*층/u)?.[1] || String(row.floor_count||'').match(/^\s*(\d+)\s*$/u)?.[1] || current.match(/(?:총|지상)\s*(\d+)\s*층/u)?.[1];
    // Floor from unit numbering is accepted only when consistent with known building height.
    const guessed=unit && Number(unit[2])>0 && total && Number(unit[1])<=Number(total)?unit[1]+'층':'';
    const floor=explicit || (legacy?(legacy[1]||'')+legacy[2]+'층':'') || guessed;
    if(floor && !/^지하/u.test(floor) && total && Number(floor.replace(/\D/g,''))>Number(total)) return patch;
    if(floor) {
      const suffix=current.split('/').map(v=>v.trim()).filter(v=>/^(?:총|지상|지하)\s*\d+\s*층$/u.test(v));
      patch.floor_info=[floor,...suffix.filter(v=>v!==floor)].join(' / ');
    }
  }
  return patch;
}
function roomStandardPatch(row) {
  const patch={};
  if (!isStandardRoomRental(row.category,row.trade_type)) return patch;
  const opts=toTextList(row.convenience), life=toTextList(row.education), safety=toTextList(row.safety);
  const notes=[row.description,row.legal_notice,row.summary,row.options,row.staff_memo,row.private_memo].filter(Boolean).join('\n');
  const exception=/(?:옵션\s*(?:없음|미제공|제외|상이|별도|일부|선택)|(?:에어컨|세탁기|냉장고|도어락|전자키|싱크대|가스레인지|가스렌지|인터넷|유선방송|TV|신발장|전자레인지)[^\n,;]{0,12}(?:없음|없다|미제공|불가|별도|제외|미설치)|인덕션)/u.test(notes);
  if(!opts.length && !exception && !toTextList(row.options).length) patch.convenience=[...ROOM_STANDARD_OPTIONS];
  if(!life.length && isGumiUrbanAddress(row.address)) patch.education=[...GUMI_STANDARD_LIFE];
  if(safety.includes('실사진 확인 매물') && photoClaimUnavailable(row)) patch.safety=safety.filter(v=>v!=='실사진 확인 매물');
  return patch;
}
const emptyForm = {
  title: '',
  category: '원룸 월세',
  trade_type: '월세',
  address: '',
  latitude: null,
  longitude: null,
  geocode_status: '',
  geocoded_at: null,
badgesText: '',
  // 임대용
  deposit: '',
  rent: '',
  maintenance_fee: '',

  // 매매용 핵심 금액
  sale_price: '',          // 매매가격
  loan_amount: '',         // 융자금
  interest_rate: '',       // 금리
  total_deposit: '',       // 보증금 총액
  acquisition_price: '',   // 인수가격 / 실인수가
  total_monthly_rent: '',  // 총월세
  monthly_interest: '',    // 월 융자이자
  net_profit: '',          // 월 순수익
  annual_net_income: '',   // 연 순수익
  return_rate: '',         // 수익률

  // 매매용 건물 정보
  total_units: '',         // 총 세대수
  rented_units: '',        // 임대중 세대수
  vacant_units: '',        // 공실 수
  room_count: '',          // 원룸 수
  mini_two_count: '',      // 미니투룸 수
  two_room_count: '',      // 투룸 수
  owner_unit: '',          // 주인세대 여부

  // 공통 정보
  area: '',
  land_area: '',           // 대지면적
  building_area: '',       // 연면적
  building_name: '',       // 건물명
  floor_info: '',
  direction: '',
  parking: '',
  move_in: '',
  approval_date: '',
  main_use: '',
  room_bath: '방 1 / 욕실 1',
  structure: '',
  floor_count: '',
  basement_floor_count: '',
  total_floor_info: '',
  total_area: '',          // 건축면적
  elevator: '',            // 엘리베이터 여부
  remodeling: '',          // 리모델링 여부
  roof_waterproof: '',     // 옥상방수 여부
  building_condition: '',  // 건물 관리상태

  summary: '',
  description: '',
  maintenance_includes: '',
  location_description: '',
  recommended_for: '',
  photo_captions: '',
  legal_notice: '',
  investment_point: '',    // 투자 포인트
  risk_note: '',           // 참고/주의사항

  private_memo: '',
  real_unit: '',
  entrance_password: '',
  key_location: '',
  owner_name: '',
  owner_phone: '',
  client_info: '',
  request_method: '',
  staff_memo: '',
  ad_visibility: '공개',
  internal_tags: '',
  staff_name: '',
  staff_code: '',
  created_by: '',
  updated_by: '',
  updated_at: '',
  photosText: '',
  map_image: '',
  map_link: '',
  convenienceText: ROOM_STANDARD_OPTIONS.join('\n'),
  safetyText: '',
  educationText: '',
  is_featured: false,
  status: 'pending'
};

const STATUS_LABELS = {
  pending: '임시저장',
  published: '공개중',
  hold: '보류'
};

const OPTION_PRESETS = {
  convenienceText: ['에어컨', '세탁기', '냉장고', 'TV', '인덕션', '가스레인지', '전자레인지', '싱크대', '건조기', '스타일러', '침대', '옷장', '신발장', '책상', '의자', '인터넷', '유선방송', '도어락'],
  safetyText: ['실사진 확인 매물', '직접 확인 후 안내', '공동현관', 'CCTV', '도어락', '방범창', '화재감지기', '엘리베이터'],
  educationText: ['편의점 인근', '버스 이용 편리', '공단 출퇴근 동선', '마트 인근', '식당가 인근', '병원 인근', '학교 인근', '주차 편리', '조용한 주거지']
};

const QUICK_PROPERTY_TYPES = ['원룸', '미니투룸', '투룸', '쓰리룸 이상', '아파트', '상가/사무실', '토지', '다가구매매', '원룸건물매매'];
const QUICK_TRADE_TYPES = ['월세', '전세', '반전세', '매매'];
const MAINTENANCE_TYPES = ['관리비포함', '관리비별도', '관리비없음', '확인필요'];
const MAINTENANCE_ITEMS = ['인터넷', '유선방송', '공용전기', '수도요금', '공용청소비', '관리용역비', '승강기유지비', '주차비'];
const DIRECTION_OPTIONS = ['동향', '서향', '남향', '북향', '남동향', '남서향', '북동향', '북서향', '확인필요'];
const MOVE_IN_OPTIONS = ['즉시입주', '날짜협의', '공실 확인 필요', '현재 거주중', '날짜 직접입력'];
const PARKING_OPTIONS = ['주차가능', '주차불가', '세대당 1대 가능', '건물 앞 주차', '인근 주차 가능', '주차 확인 필요'];
const HEATING_OPTIONS = ['도시가스', '개별난방', '전기난방', '중앙난방', 'LPG', '확인필요'];
const ELEVATOR_OPTIONS = ['엘리베이터 있음', '엘리베이터 없음', '확인필요'];
const BADGE_OPTIONS = ['추천', '급매', '관리비포함', '즉시입주', '리모델링', '풀옵션', '소액투자', '수익형'];
const POST_STATUS_OPTIONS = [
  { label: '임시저장', value: 'pending' },
  { label: '공개중', value: 'published' },
  { label: '비공개', value: 'hold' },
  { label: '계약완료', value: 'hold' },
  { label: '보류', value: 'hold' },
  { label: '확인필요', value: 'pending' }
];

const PRIVATE_PROPERTY_KEYS = [
  'private_memo',
  'real_unit',
  'entrance_password',
  'key_location',
  'owner_name',
  'owner_phone',
  'client_info',
  'request_method',
  'staff_memo',
  'ad_visibility',
  'internal_tags',
  'staff_name',
  'staff_code',
  'created_by',
  'updated_by'
];

const PUBLIC_PROPERTY_COLUMNS = [
  'id',
  'listing_number',
  'listing_type',
  'availability_status',
  'review_state',
  'title',
  'category',
  'trade_type',
  'address',
  'badges',
  'deposit',
  'rent',
  'maintenance_fee',
  'sale_price',
  'loan_amount',
  'interest_rate',
  'total_deposit',
  'acquisition_price',
  'total_monthly_rent',
  'monthly_interest',
  'net_profit',
  'annual_net_income',
  'return_rate',
  'total_units',
  'rented_units',
  'vacant_units',
  'room_count',
  'mini_two_count',
  'two_room_count',
  'owner_unit',
  'area',
  'land_area',
  'building_area',
  'building_name',
  'floor_info',
  'direction',
  'parking',
  'move_in',
  'approval_date',
  'main_use',
  'floor_count',
  'basement_floor_count',
  'total_floor_info',
  'total_area',
  'room_bath',
  'structure',
  'elevator',
  'remodeling',
  'roof_waterproof',
  'building_condition',
  'summary',
  'description',
  'maintenance_includes',
  'location_description',
  'recommended_for',
  'photo_captions',
  'legal_notice',
  'investment_point',
  'risk_note',
  'photos',
  'map_image',
  'map_link',
  'convenience',
  'safety',
  'education',
 'is_featured',
  'status',
  'latitude',
 'longitude',
 'geocode_status',
  'geocoded_at',
  'updated_at',
  'created_at'
].join(',');
const ROOM_BATH_DEFAULTS = {
  원룸: '방 1 / 욕실 1',
  미니투룸: '방 1 / 욕실 1',
  투룸: '방 2 / 욕실 1',
  '쓰리룸 이상': '방 3 / 욕실 1',
  '상가/사무실': '방 0 / 욕실 1',
  아파트: '방 0 / 욕실 0',
  토지: '방 0 / 욕실 0'
};

const PHOTO_ENHANCE_LEVELS = [
  { value: 'none', label: '보정 없음', description: '원본 유지', filter: 'none' },
  { value: 'natural', label: '1단 자연보정', description: '실물에 가깝게', filter: 'brightness(1.04) contrast(1.04) saturate(1.03)' },
  { value: 'bright', label: '2단 밝은보정', description: '밝고 깔끔하게', filter: 'brightness(1.08) contrast(1.08) saturate(1.06)' },
  { value: 'strong', label: '3단 강한보정', description: '어두운 사진 보완', filter: 'brightness(1.14) contrast(1.12) saturate(1.08)' }
];

const sampleProperties = [
  {
    id: 'sample-1',
    title: '구미 인의동 원룸 월세｜200/30 관리비포함 리모델링 풀옵션',
    category: '원룸 월세',
    trade_type: '월세',
    address: '경상북도 구미시 인의동 일원',
    deposit: '200만원',
    rent: '30만원',
    maintenance_fee: '월세 포함',
    area: '약 30㎡',
    floor_info: '2층 / 총 4층',
    direction: '동향',
    parking: '건물 내 주차 가능',
    move_in: '즉시입주 협의',
    approval_date: '계약 전 확인',
    room_bath: '방1 / 욕실1',
    structure: '철근콘크리트구조',
    summary: '인동 생활권과 공단 출퇴근 동선을 함께 보기 좋은 관리비포함 원룸입니다.',
    description: '리모델링 컨디션, 풀옵션, 관리비포함 조건을 우선으로 보는 직장인·자취 수요자에게 추천드립니다.',
    photos: [
      'https://images.unsplash.com/photo-1522708323590-d24dbb6b0267?auto=format&fit=crop&w=1600&q=80',
      'https://images.unsplash.com/photo-1505693416388-ac5ce068fe85?auto=format&fit=crop&w=1600&q=80',
      'https://images.unsplash.com/photo-1556912173-3bb406ef7e77?auto=format&fit=crop&w=1600&q=80'
    ],
    map_image: '',
    map_link: 'https://map.naver.com',
    convenience: ['에어컨', '세탁기', '냉장고', 'TV', '신발장', '도어락', '인터넷'],
    safety: ['공동현관', '실사진 확인 매물', '직접 확인 후 안내'],
    education: ['인의동 생활권', '경운대 이동 가능', '직장인 자취 추천'],
    is_featured: true,
    status: 'published',
    created_at: new Date().toISOString()
  },
  {
    id: 'sample-2',
    title: '구미 진평동 미니투룸 월세｜500/45 관리비포함 강동병원 인근',
    category: '미니투룸 월세',
    trade_type: '월세',
    address: '경상북도 구미시 진평동 일원',
    deposit: '500만원',
    rent: '45만원',
    maintenance_fee: '월세 포함',
    area: '약 35㎡',
    floor_info: '3층 / 총 4층',
    direction: '남향',
    parking: '주차 가능',
    move_in: '협의 가능',
    approval_date: '계약 전 확인',
    room_bath: '방1.5 / 욕실1',
    structure: '철근콘크리트구조',
    summary: '강동병원 인근 생활권, 국가산단 출퇴근 동선이 좋은 미니투룸입니다.',
    description: '원룸보다 넓은 구조를 찾는 직장인, 1인 넓은 방 선호 고객에게 적합합니다.',
    photos: [
      'https://images.unsplash.com/photo-1560448204-e02f11c3d0e2?auto=format&fit=crop&w=1600&q=80',
      'https://images.unsplash.com/photo-1560185127-6ed189bf02f4?auto=format&fit=crop&w=1600&q=80'
    ],
    map_image: '',
    map_link: 'https://map.naver.com',
    convenience: ['에어컨', '세탁기', '냉장고', '싱크대'],
    safety: ['직접 확인 매물', '실사진 안내', '입주 전 상태 확인'],
    education: ['강동병원 인근', '진평동 먹자상권', '공단 출퇴근 편리'],
    is_featured: false,
    status: 'published',
    created_at: new Date(Date.now() - 1000000).toISOString()
  }
];

function linesToArray(value) {
  return String(value || '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

function getCleanPropertyPhotos(property = {}) {
  const candidates = [
    property.photos,
    property.photoUrls,
    property.photo_urls,
    property.clean_photos,
    property.photosText
  ];
  const seen = new Set();
  const photos = [];

  candidates.forEach((candidate) => {
    toTextList(candidate).forEach((value) => {
      const url = String(value || '').trim();
      if (!/^https?:\/\//i.test(url) || seen.has(url)) return;
      try {
        new URL(url);
      } catch {
        return;
      }
      seen.add(url);
      photos.push(url);
    });
  });

  return photos;
}

function getPublicPropertyNumber(property = {}) {
  const number = String(property.listing_number ?? '').trim();
  return /^[1-9]\d*$/.test(number) ? number : '';
}

function getShortPublicPropertyNumber(property = {}) {
  return getPublicPropertyNumber(property);
}

function getInitialPropertyRegistrant(property = {}) {
  return property.staff_name || property.created_by || '대표';
}

function normalizeDuplicateAddress(value) {
  return String(value || '').replace(/\([^)]*\)/g, '').replace(/경상북도/g, '경북').replace(/대한민국/g, '').replace(/[^\p{L}\p{N}-]/gu, '').replace(/^경북/, '').toLowerCase();
}

function normalizeDuplicateUnit(value, allowBare = false) {
  const raw = String(value ?? '').trim();
  if (!raw) return '';
  if (allowBare && /^\d+[A-Za-z]?$/u.test(raw)) return raw !== '0' ? raw.toUpperCase() : '';
  const matches = [...raw.matchAll(/(?:^|[\s/:：,(])(\d+[A-Za-z]?)\s*호(?=$|[\s/),])/gu)].map(m => m[1].toUpperCase());
  const internal = [...raw.matchAll(/(?:내부\s*호수|실제\s*호수|호수|호실)\s*[:：]\s*(\d+[A-Za-z]?)(?=$|[\s/),])/gu)].map(m => m[1].toUpperCase());
  const units = [...new Set([...matches,...internal].filter(v => v !== '0'))];
  return units.length === 1 ? units[0] : '';
}

function getPropertyDuplicateParts(property = {}) {
  // Only explicit unit fields may contain a bare number. A floor count is never a unit.
  const direct = [property.real_unit, property.unit].map(v => normalizeDuplicateUnit(v, true)).filter(Boolean);
  const explicit = [property.detail_address, property.floor_info, property.address].map(v => normalizeDuplicateUnit(v)).filter(Boolean);
  const units = [...new Set(direct.length ? direct : explicit)];
  return {
    address: normalizeDuplicateAddress(property.address),
    unit: units.length === 1 ? units[0] : '',
    category: String(property.category || '').replace(/\s+/g, '').toLowerCase(),
    tradeType: String(property.trade_type || '').replace(/\s+/g, '').toLowerCase()
  };
}

function getPublicFloorInfo(value) {
  return String(value || '')
    .replace(/\s*\/?\s*내부호수\s*:\s*\d+\s*호?/g, '')
    .trim();
}

function getPropertyDuplicateKey(property = {}) {
  const parts = getPropertyDuplicateParts(property);
  return `${parts.address}|${parts.unit}|${parts.category}|${parts.tradeType}`;
}

// Normalize recorded advertisement facts only; room-type suggestions are never public facts.
function recordedAdValue(value) {
  const text = String(value ?? '').trim();
  return /^(?:확인\s*필요|계약\s*전\s*확인|미확인|미입력|확인중|[-–])(?:\s*[/,].*)?$/u.test(text) ? '' : text;
}
function recordedAdArea(property = {}) {
  return normalizeRecordedArea(property);
}
function recordedAdDirection(property = {}) {
  return normalizeRecordedDirection(property);
}

function toPublicProperty(property = {}) {
  const recovered = recoverRentalFacts(property);
  const clean = { ...recovered, area: recordedAdArea(recovered) || recovered.area, direction: recordedAdDirection(recovered) || recovered.direction, maintenance_fee: normalizeMaintenanceText(recovered.maintenance_fee) };
  PRIVATE_PROPERTY_KEYS.forEach((key) => {
    delete clean[key];
  });
  return clean;
}

function normalizeArrayValue(value) {
  return toTextList(value);
}

function normalizePropertyRecord(property = {}) {
  return {
    ...property,
    photos: normalizeArrayValue(property.photos),
    badges: normalizeArrayValue(property.badges),
    convenience: normalizeArrayValue(property.convenience),
    safety: normalizeArrayValue(property.safety),
    education: normalizeArrayValue(property.education)
  };
}

function toPublicProperties(list = []) {
  return list.filter(item => !rentalTitlePriceConflict(item)).map((item) => toPublicProperty(normalizePropertyRecord(item)));
}

function findDuplicateProperty(target, list = [], ignoreId) {
  const targetParts = getPropertyDuplicateParts(target);
  if (!targetParts.address || !targetParts.unit || !targetParts.category || !targetParts.tradeType) return null;
  const targetKey = getPropertyDuplicateKey(target);
  return list.find(item => {
    if (ignoreId && String(item.id) === String(ignoreId)) return false;
    const parts = getPropertyDuplicateParts(item);
    return Boolean(parts.unit && parts.address && parts.category && parts.tradeType && getPropertyDuplicateKey(item) === targetKey);
  }) || null;
}

function groupConfirmedDuplicates(properties = []) {
  const grouped = new Map();
  for (const property of properties || []) {
    if (!property?.id) continue;
    const parts = getPropertyDuplicateParts(property);
    if (!parts.address || !parts.unit || !parts.category || !parts.tradeType) continue;
    const key = getPropertyDuplicateKey(property);
    if (!grouped.has(key)) grouped.set(key, []);
    const group = grouped.get(key);
    if (!group.some(item => String(item.id) === String(property.id))) group.push(property);
  }
  return [...grouped.values()].filter(group => group.length >= 2);
}

function dedupePublicProperties(list = []) {
  const seen = new Set();
  return list.filter((item) => {
    if ((item.status || 'published') !== 'published') return true;
    const parts = getPropertyDuplicateParts(item);
    if (!parts.unit) return true;
    const key = getPropertyDuplicateKey(item);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function arrayToLines(value) {
  return toTextList(value).join('\n');
}

function normalizeBulkKey(key) {
  return String(key || '')
    .replace(/[\s_\-\/·.()]/g, '')
    .toLowerCase();
}

function cleanBulkValue(value) {
  return String(value || '')
    .replace(/^[-•▶▷*]+\s*/g, '')
    .trim();
}

function parseBulkText(text) {
  const keyMap = {
    제목: 'title',
    매물명: 'title',
    물건명: 'title',
    카테고리: 'category',
    매물종류: 'category',
    거래형태: 'trade_type',
    거래유형: 'trade_type',
    주소: 'address',
    소재지: 'address',
    보증금: 'deposit',
    월세: 'rent',
    관리비: 'maintenance_fee',
    매매가: 'sale_price',
    매매가격: 'sale_price',
    매도가: 'sale_price',
    융자: 'loan_amount',
    융자금: 'loan_amount',
    대출: 'loan_amount',
    대출금: 'loan_amount',
    금리: 'interest_rate',
    보증금총액: 'total_deposit',
    보증금합계: 'total_deposit',
    총보증금: 'total_deposit',
    임대보증금: 'total_deposit',
    인수가: 'acquisition_price',
    인수금: 'acquisition_price',
    인수가격: 'acquisition_price',
    실인수가: 'acquisition_price',
    실투자금: 'acquisition_price',
    투자금: 'acquisition_price',
    총월세: 'total_monthly_rent',
    월수입: 'total_monthly_rent',
    월세수입: 'total_monthly_rent',
    월임대료: 'total_monthly_rent',
    월이자: 'monthly_interest',
    융자이자: 'monthly_interest',
    은행이자: 'monthly_interest',
    월순수익: 'net_profit',
    순수익: 'net_profit',
    월수익: 'net_profit',
    연순수익: 'annual_net_income',
    수익률: 'return_rate',
    총세대수: 'total_units',
    세대수: 'total_units',
    총가구수: 'total_units',
    임대중세대수: 'rented_units',
    임대중: 'rented_units',
    공실수: 'vacant_units',
    공실: 'vacant_units',
    원룸수: 'room_count',
    원룸: 'room_count',
    미니투룸수: 'mini_two_count',
    미투수: 'mini_two_count',
    투룸수: 'two_room_count',
    투룸: 'two_room_count',
    주인세대: 'owner_unit',
    면적: 'area',
    전용면적: 'area',
    대지면적: 'land_area',
    대지: 'land_area',
    연면적: 'building_area',
    건물면적: 'building_area',
    건축면적: 'total_area',
    건물명: 'building_name',
    건물명칭: 'building_name',
    주용도: 'main_use',
    총층수: 'total_floor_info',
    지상층수: 'floor_count',
    지하층수: 'basement_floor_count',
    층수: 'floor_info',
    총층: 'floor_info',
    방향: 'direction',
    방욕실: 'room_bath',
    방화장실: 'room_bath',
    세대현황: 'room_bath',
    구성: 'room_bath',
    주차: 'parking',
    주차대수: 'parking',
    입주: 'move_in',
    입주가능일: 'move_in',
    사용승인일: 'approval_date',
    준공일: 'approval_date',
    구조: 'structure',
    엘리베이터: 'elevator',
    승강기: 'elevator',
    리모델링: 'remodeling',
    옥상방수: 'roof_waterproof',
    건물관리상태: 'building_condition',
    짧은설명: 'summary',
    요약: 'summary',
    한줄설명: 'summary',
    한줄요약: 'summary',
    상세설명: 'description',
    설명: 'description',
    관리비포함항목: 'maintenance_includes',
    관리비항목: 'maintenance_includes',
    위치설명: 'location_description',
    위치생활권: 'location_description',
    대표입지: 'investment_point',
    대표입지키워드: 'investment_point',
    핵심입지: 'investment_point',
    추천대상: 'recommended_for',
    사진설명: 'photo_captions',
    중개대상물표시광고사항: 'legal_notice',
    표시광고사항: 'legal_notice',
    투자포인트: 'investment_point',
    참고주의사항: 'risk_note',
    주의사항: 'risk_note',
    참고사항: 'risk_note',
    비공개메모: 'private_memo',
    실제호수: 'real_unit',
    호수: 'real_unit',
    공동현관비밀번호: 'entrance_password',
    비밀번호: 'entrance_password',
    열쇠위치: 'key_location',
    집주인이름: 'owner_name',
    집주인: 'owner_name',
    집주인연락처: 'owner_phone',
    집주인전화번호: 'owner_phone',
    집주인전화: 'owner_phone',
    의뢰인정보: 'client_info',
    중개의뢰받은방법: 'request_method',
    의뢰방법: 'request_method',
    담당직원메모: 'staff_memo',
    광고노출여부: 'ad_visibility',
    내부관심태그: 'internal_tags',
    지도이미지url: 'map_image',
    지도이미지: 'map_image',
    지도링크: 'map_link',
    지도url: 'map_link',
    옵션편의: 'convenienceText',
    옵션: 'convenienceText',
    편의: 'convenienceText',
    안전시설: 'safetyText',
    생활권: 'educationText',
    주변시설: 'educationText'
  };

  const next = {};
  const lines = String(text || '').split(/\r?\n/);
  let currentLongField = '';

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    const match = line.match(/^([^:=：]{1,30})\s*[:=：]\s*(.*)$/);
    if (match) {
      const key = normalizeBulkKey(match[1]);
      const field = keyMap[key];
      const value = cleanBulkValue(match[2]);

      if (field) {
        if (['description', 'maintenance_includes', 'location_description', 'recommended_for', 'photo_captions', 'legal_notice', 'investment_point', 'risk_note', 'private_memo', 'client_info', 'staff_memo', 'internal_tags', 'convenienceText', 'safetyText', 'educationText'].includes(field)) {
          next[field] = next[field] ? `${next[field]}\n${value}` : value;
          currentLongField = field;
        } else {
          next[field] = value;
          currentLongField = '';
        }
      }
      continue;
    }

    if (currentLongField) {
      next[currentLongField] = next[currentLongField]
        ? `${next[currentLongField]}\n${cleanBulkValue(line)}`
        : cleanBulkValue(line);
    }
  }

  return next;
}

const ADMIN_BULK_FORM_FIELDS = new Set([
  'title',
  'deposit',
  'rent',
  'maintenance_fee',
  'summary',
  'area',
  'floor_info',
  'direction',
  'room_bath',
  'move_in',
  'investment_point',
  'description',
  'maintenance_includes',
  'location_description',
  'recommended_for',
  'legal_notice'
]);

function parseAdminBulkText(text) {
  const parsed = parseBulkText(text);
  const formPatch = Object.fromEntries(
    Object.entries(parsed).filter(([field]) => ADMIN_BULK_FORM_FIELDS.has(field))
  );
  const adminValues = {};
  const summaryValues = [];

  for (const rawLine of String(text || '').split(/\r?\n/)) {
    const match = rawLine.trim().match(/^([^:=：]{1,30})\s*[:=：]\s*(.*)$/);
    if (!match) continue;

    const key = normalizeBulkKey(match[1]);
    const value = cleanBulkValue(match[2]);

    if (['해당층수', '해당층'].includes(key)) formPatch.floor_info = value;
    if (['방개수', '방수', '방'].includes(key)) adminValues.roomCount = value.match(/\d+(?:\.\d+)?/)?.[0] || value;
    if (['욕실개수', '욕실수', '욕실', '화장실개수', '화장실수'].includes(key)) adminValues.bathCount = value.match(/\d+(?:\.\d+)?/)?.[0] || value;
    if (['방향기준', '방향기준점', '방기준'].includes(key)) adminValues.directionBasis = value;
    if (['짧은설명', '한줄설명', '한줄요약'].includes(key) && value) summaryValues.push(value);
  }

  if (adminValues.directionBasis && formPatch.direction) {
    const baseDirection = String(formPatch.direction)
      .replace(/\s*[(/]?\s*.*?기준\s*[)]?\s*$/u, '')
      .trim();

    formPatch.direction = `${baseDirection} (${adminValues.directionBasis})`;
  }

  if (summaryValues.length) formPatch.summary = [...new Set(summaryValues)].join('\n');

  return { formPatch, adminValues, summaryValueCount: summaryValues.length };
}

function propertyToForm(property) {
  return {
    ...emptyForm,
    ...property,
    photosText: arrayToLines(property.photos),
    convenienceText: arrayToLines(property.convenience),
    safetyText: arrayToLines(property.safety),
    educationText: arrayToLines(property.education),
    badgesText: arrayToLines(property.badges),
  };
}
function getBadgeClassName(badge) {
  const text = String(badge || '').trim();

  if (text.includes('급매') || text.includes('가격인하')) return 'badge-hot';
  if (text.includes('추천')) return 'badge-recommend';
  if (text.includes('수익형')) return 'badge-purple';
  if (text.includes('소액투자') || text.includes('투자금')) return 'badge-gold';
  if (text.includes('즉시입주')) return 'badge-green';
  if (text.includes('관리비')) return 'badge-teal';
  if (text.includes('상가')) return 'badge-gray';
  if (text.includes('리모델링')) return 'badge-orange';
  if (text.includes('신축')) return 'badge-sky';
  if (text.includes('반전세')) return 'badge-purple';
  if (text.includes('실사진') || text.includes('확인')) return 'badge-gray';

  return 'badge-default';
}
function getPropertyBadges(property) {
  const cleanedBadges = toTextList(property.badges)
    .map((badge) => String(badge).trim())
    .filter(Boolean);

  const baseBadges =
    cleanedBadges.length > 0
      ? cleanedBadges
      : property.is_featured
      ? ['추천']
      : [];

  return [...new Set(baseBadges)];
}
function BadgeList({ property }) {
  const badges = getPropertyBadges(property);
  if (!badges.length) return null;

  return (
    <div className="property-badge-row">
      {badges.map((badge) => (
        <span key={badge} className={`property-badge ${getBadgeClassName(badge)}`}>
          {badge}
        </span>
      ))}
    </div>
  );
}

function PhotoPreparingPlaceholder({ compact = false }) {
  return (
    <div className={`photo-preparing-placeholder ${compact ? 'compact' : ''}`} role="img" aria-label="사진 준비중">
      <span>KHAN</span>
      <strong>사진 준비중</strong>
      <small>확인 후 실사진을 등록합니다</small>
    </div>
  );
}

function hasPrivateAdminInfo(property = {}) {
  return [
    property.private_memo,
    property.real_unit,
    property.entrance_password,
    property.key_location,
    property.owner_name,
    property.owner_phone,
    property.client_info,
    property.request_method,
    property.staff_memo,
    property.internal_tags
  ].some((value) => String(value || '').trim());
}

function normalizeCoordinate(value) {
  const text = String(value ?? '').trim();
  if (!text) return null;
  const number = Number(text);
  return Number.isFinite(number) ? number : null;
}

function formToPayload(form) {
  return {
    title: form.title.trim(),
    category: form.category.trim(),
    trade_type: form.trade_type.trim(),
    address: form.address.trim(),
    latitude: normalizeCoordinate(form.latitude),
    longitude: normalizeCoordinate(form.longitude),
    geocode_status: (form.geocode_status || '').trim() || null,
    geocoded_at: form.geocoded_at || null,
badges: linesToArray(form.badgesText),
    deposit: (form.deposit || '').trim(),
    rent: (form.rent || '').trim(),
    maintenance_fee: (form.maintenance_fee || '').trim(),

    sale_price: (form.sale_price || '').trim(),
    loan_amount: (form.loan_amount || '').trim(),
    interest_rate: (form.interest_rate || '').trim(),
    total_deposit: (form.total_deposit || '').trim(),
    acquisition_price: (form.acquisition_price || '').trim(),
    total_monthly_rent: (form.total_monthly_rent || '').trim(),
    monthly_interest: (form.monthly_interest || '').trim(),
    net_profit: (form.net_profit || '').trim(),
    annual_net_income: (form.annual_net_income || '').trim(),
    return_rate: (form.return_rate || '').trim(),

    total_units: (form.total_units || '').trim(),
    rented_units: (form.rented_units || '').trim(),
    vacant_units: (form.vacant_units || '').trim(),
    room_count: (form.room_count || '').trim(),
    mini_two_count: (form.mini_two_count || '').trim(),
    two_room_count: (form.two_room_count || '').trim(),
    owner_unit: (form.owner_unit || '').trim(),

    area: (form.area || '').trim(),
    land_area: (form.land_area || '').trim(),
    building_area: (form.building_area || '').trim(),
    building_name: (form.building_name || '').trim(),
    floor_info: (form.floor_info || '').trim(),
    direction: (form.direction || '').trim(),
    parking: (form.parking || '').trim(),
    move_in: (form.move_in || '').trim(),
    approval_date: (form.approval_date || '').trim(),
    main_use: (form.main_use || '').trim(),
    floor_count: (form.floor_count || '').trim(),
    basement_floor_count: (form.basement_floor_count || '').trim(),
    total_floor_info: (form.total_floor_info || '').trim(),
    total_area: (form.total_area || '').trim(),
    room_bath: (form.room_bath || '').trim(),
    structure: (form.structure || '').trim(),
    elevator: (form.elevator || '').trim(),
    remodeling: (form.remodeling || '').trim(),
    roof_waterproof: (form.roof_waterproof || '').trim(),
    building_condition: (form.building_condition || '').trim(),

    summary: (form.summary || '').trim(),
    description: (form.description || '').trim(),
    maintenance_includes: (form.maintenance_includes || '').trim(),
    location_description: (form.location_description || '').trim(),
    recommended_for: (form.recommended_for || '').trim(),
    photo_captions: (form.photo_captions || '').trim(),
    legal_notice: (form.legal_notice || '').trim(),
    investment_point: (form.investment_point || '').trim(),
    risk_note: (form.risk_note || '').trim(),

    private_memo: (form.private_memo || '').trim(),
    real_unit: (form.real_unit || '').trim(),
    entrance_password: (form.entrance_password || '').trim(),
    key_location: (form.key_location || '').trim(),
    owner_name: (form.owner_name || '').trim(),
    owner_phone: (form.owner_phone || '').trim(),
    client_info: (form.client_info || '').trim(),
    request_method: (form.request_method || '').trim(),
    staff_memo: (form.staff_memo || '').trim(),
    ad_visibility: form.ad_visibility || '공개',
    internal_tags: (form.internal_tags || '').trim(),

    photos: linesToArray(form.photosText),
    map_image: (form.map_image || '').trim(),
    map_link: (form.map_link || '').trim(),
    convenience: linesToArray(form.convenienceText),
    safety: linesToArray(form.safetyText),
    education: linesToArray(form.educationText),
    is_featured: Boolean(form.is_featured),
    status: form.status || 'pending'
  };
}
function formatMoneyPair(property) {
  const deposit = property?.deposit || '-';
  const rent = property?.rent || '-';
  return `${deposit} / ${rent}`;
}

function buildInquiryMessage(property) {
  const title = property?.title || '매물';
  const price = formatMoneyPair(property);
  return `[칸공인중개사 문의] ${title}\n가격: ${price}\n위치: ${property?.address || ''}\n이 매물 상담 원합니다.`;
}

function shortAddress(address) {
  if (!address) return '위치 계약 전 확인';
  return address.replace('경상북도 ', '').replace('구미시 ', '구미 ');
}
function formatMoney(value) {
  return formatAmount(value);
}
function formatAmount(value) {
  if (!value) return '-';

  const raw = String(value).trim();

  if (raw.includes('억') || raw.includes('만원')) {
    return raw;
  }

  const cleaned = raw
    .replaceAll(',', '')
    .replaceAll('원', '')
    .replaceAll('약', '')
    .trim();

  const num = Number(cleaned);

  if (Number.isNaN(num)) return raw;

  if (num >= 10000) {
    const eok = Math.floor(num / 10000);
    const man = num % 10000;

    if (man === 0) return `${eok}억원`;
    return `${eok}억 ${man.toLocaleString()}만원`;
  }

  return `${num.toLocaleString()}만원`;
}

function normalizeManwon(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  if (raw.includes('만원') || raw.includes('억') || raw.includes('원')) return raw;
  return `${raw}만원`;
}

function getMaintenanceInfo(value) {
  const raw = normalizeMaintenanceText(value);
  if (!raw) return { display: '관리비 확인 필요', includedItems: [] };

  const itemMatch = raw.match(/포함 항목:\s*([^)]+)/);
  const includedItems = itemMatch
    ? itemMatch[1].split(',').map((item) => item.trim()).filter(Boolean)
    : [];
  const display = raw.replace(/\s*\(포함 항목:[^)]+\)/, '').replace(/^관리비\s*/u, '').trim();

  return { display: display || raw, includedItems };
}

function normalizeCustomerCategory(value = '') {
  return String(value).replace(/\s+/g, '').replace(/\u00B7/g, '').replace(/·/g, '').toLowerCase();
}

function matchCustomerCategory(property, selectedCategory) {
  if (!selectedCategory || selectedCategory === '전체') return true;
  const categoryText = normalizeCustomerCategory(`${property.category || ''} ${property.title || ''}`);
  const selected = normalizeCustomerCategory(selectedCategory);

  if (selected === '원룸') return categoryText.includes('원룸') && !categoryText.includes('건물');
  if (selected === '미니투룸') return categoryText.includes('미니투룸') || categoryText.includes('미투');
  if (selected === '투룸') return categoryText.includes('투룸') && !categoryText.includes('미니투룸');
  if (selected.includes('쓰리룸')) return categoryText.includes('쓰리룸') || categoryText.includes('3룸') || categoryText.includes('쓰리');
  if (selected.includes('상가')) return categoryText.includes('상가') || categoryText.includes('사무실');
  if (selected.includes('다가구')) return categoryText.includes('다가구');
  if (selected.includes('원룸건물')) return categoryText.includes('원룸건물') || categoryText.includes('원룸빌딩');

  return categoryText.includes(selected);
}

function parseManwon(value) {
  const text = String(value || '').replaceAll(',', '').trim();
  if (!text) return null;
  const eokMatch = text.match(/(\d+(?:\.\d+)?)\s*억/);
  const manMatch = text.match(/(\d+(?:\.\d+)?)\s*만/);
  if (eokMatch) {
    return Math.round(Number(eokMatch[1]) * 10000 + (manMatch ? Number(manMatch[1]) : 0));
  }
  const numberMatch = text.match(/\d+(?:\.\d+)?/);
  if (!numberMatch) return null;
  return Math.round(Number(numberMatch[0]));
}

function matchRange(value, min, max) {
  const amount = parseManwon(value);
  const minValue = parseManwon(min);
  const maxValue = parseManwon(max);
  if (amount === null) return !minValue && !maxValue;
  if (minValue !== null && amount < minValue) return false;
  if (maxValue !== null && amount > maxValue) return false;
  return true;
}

function parseAreaM2(value) {
  const match = String(value || '').replaceAll(',', '').match(/\d+(?:\.\d+)?/);
  return match ? Number(match[0]) : null;
}

function getPublicSearchText(item = {}) {
  return [
    item.title,
    item.address,
    item.summary,
    item.description,
    item.location_description,
    item.recommended_for,
    item.category,
    item.trade_type,
    item.deposit,
    item.rent,
    item.maintenance_fee,
    item.area,
    item.floor_info,
    item.direction,
    item.parking,
    item.move_in,
    item.approval_date,
    item.room_bath,
    item.structure,
    item.sale_price,
    item.total_monthly_rent,
    item.net_profit,
    item.return_rate,
    item.investment_point,
    item.risk_note,
    ...(item.convenience || []),
    ...(item.safety || []),
    ...(item.education || [])
  ].join(' ').toLowerCase();
}

function hasAnyText(text, words) {
  return words.some((word) => text.includes(word));
}

function getDealText(item = {}) {
  return getPublicSearchText(item).replace(/\s+/g, '');
}

function isSaleLikeProperty(item = {}) {
  const text = getDealText(item);
  const trade = String(item.trade_type || '').replace(/\s+/g, '');
  const hasSaleFields = Boolean(
    item.sale_price ||
    item.acquisition_price ||
    item.takeover_price ||
    item.takeover_amount ||
    item.investment_price ||
    item.investment_amount ||
    item.total_monthly_rent ||
    item.net_profit ||
    item.return_rate
  );

  return (
    trade.includes('매매') ||
    hasSaleFields ||
    hasAnyText(text, ['매매', '원룸건물매매', '다가구매매', '상가주택매매', '수익형', '인수금', '인수가', '실인수가', '월세수입', '월순수익', '수익률', '매매가'])
  );
}

function isRentLikeProperty(item = {}) {
  const text = getDealText(item);
  const trade = String(item.trade_type || '').replace(/\s+/g, '');
  const hasRentWords = trade.includes('월세') || trade.includes('전세') || trade.includes('임대') || hasAnyText(text, ['월세', '전세', '임대', '원룸', '미투', '미니투룸', '투룸']);
  return hasRentWords && !isSaleLikeProperty(item);
}

function matchesDealMode(item, dealMode) {
  if (dealMode === DEAL_MODES.SALE) return isSaleLikeProperty(item);
  return isRentLikeProperty(item);
}

function getPopularKeywordPreset(keyword) {
  const compact = String(keyword || '').replace(/\s+/g, '');

  if (compact.includes('원룸건물매매')) {
    return {
      dealMode: DEAL_MODES.SALE,
      category: '원룸건물매매',
      filters: { trade: '매매' },
      keyword: '원룸건물'
    };
  }

  if (compact.includes('다가구매매')) {
    return {
      dealMode: DEAL_MODES.SALE,
      category: '다가구매매',
      filters: { trade: '매매' },
      keyword: '다가구'
    };
  }

  if (compact.includes('미니투룸')) {
    return {
      dealMode: DEAL_MODES.RENT,
      category: '미니투룸',
      filters: { trade: '전체' },
      keyword
    };
  }

  if (compact.includes('원룸월세')) {
    return {
      dealMode: DEAL_MODES.RENT,
      category: '원룸',
      filters: { trade: '월세' },
      keyword: '구미 원룸'
    };
  }

  if (compact.includes('원룸임대') || compact.includes('구미원룸')) {
    return {
      dealMode: DEAL_MODES.RENT,
      category: '원룸',
      filters: { trade: '전체' },
      keyword: compact.includes('구미') ? '구미 원룸' : keyword
    };
  }

  if (compact.includes('투룸')) {
    return {
      dealMode: DEAL_MODES.RENT,
      category: '투룸',
      filters: { trade: '전체' },
      keyword
    };
  }

  if (compact.includes('원룸')) {
    return {
      dealMode: DEAL_MODES.RENT,
      category: '원룸',
      filters: { trade: '전체' },
      keyword
    };
  }

  return { keyword };
}

function getResultLabel(dealMode, keyword, category, count) {
  const compactKeyword = String(keyword || '').replace(/\s+/g, '');
  if (dealMode === DEAL_MODES.SALE) {
    const type = category && category !== '전체' ? category.replace('매매', '') : '투자';
    return `${type} 매매 ${count}개`;
  }
  const type = category && category !== '전체' ? category : '임대';
  if (compactKeyword.includes('구미') && type !== '임대') return `구미 ${type} 임대 ${count}개`;
  return `${type} 임대 ${count}개`;
}

function matchesCustomerFilters(item, keyword, category, filters, dealMode = DEAL_MODES.RENT) {
  const q = String(keyword || '').trim().toLowerCase();
  const text = getPublicSearchText(item);
  const compactText = text.replace(/\s+/g, '');
  const tradeValue = String(item.trade_type || '').trim();
  const optionTags = Array.isArray(filters.optionTags) ? filters.optionTags : [];

  const matchKeyword = !q || text.includes(q) || compactText.includes(q.replace(/\s+/g, ''));
  const matchCategory = matchCustomerCategory(item, category);
  const matchTrade =
    filters.trade === '전체' ||
    tradeValue === filters.trade ||
    (filters.trade === '단기' && tradeValue.includes('단기'));

  const matchMaintenance =
    filters.maintenance === '전체' ||
    (filters.maintenance === '관리비포함' && (String(item.maintenance_fee || '').includes('포함') || compactText.includes('관리비포함'))) ||
    (filters.maintenance === '관리비별도' && (String(item.maintenance_fee || '').includes('별도') || compactText.includes('관리비별도')));

  const matchMoveIn =
    filters.moveIn === '전체' ||
    (filters.moveIn === '즉시입주' && (String(item.move_in || '').includes('즉시') || compactText.includes('즉시입주'))) ||
    (filters.moveIn === '협의가능' && (String(item.move_in || '').includes('협의') || compactText.includes('협의가능')));

  const matchParking =
    filters.parking === '전체' ||
    (filters.parking === '가능' && compactText.includes('주차') && !compactText.includes('주차불가')) ||
    (filters.parking === '불가능' && compactText.includes('주차불가')) ||
    (filters.parking === '확인필요' && (compactText.includes('주차확인') || compactText.includes('확인필요')));

  const matchOptions = optionTags.every((option) => {
    const key = option.replace(/\s+/g, '');
    if (key === '풀옵션') return compactText.includes('풀옵션') || (item.convenience || []).length >= 5;
    if (key === '엘리베이터') return compactText.includes('엘리베이터') || compactText.includes('승강기');
    if (key === '반려동물가능') return compactText.includes('반려동물') || compactText.includes('애견') || compactText.includes('반려');
    if (key === 'LH가능') return compactText.includes('lh') || compactText.includes('lh가능');
    if (key === '중기청가능') return compactText.includes('중기청');
    return compactText.includes(key.toLowerCase());
  });

  const matchDeposit = matchRange(item.deposit, filters.depositMin, filters.depositMax);
  const matchRent = matchRange(item.rent, filters.rentMin, filters.rentMax);
  const matchSale = matchRange(item.sale_price || item.deposit, filters.saleMin, filters.saleMax);
  const matchApproval = matchApprovalYear(item.approval_date, filters.approval);
  const areaValue = parseAreaM2(item.area);
  const matchArea =
    filters.area === '전체' ||
    areaValue === null ||
    (filters.area === '20㎡ 이하' && areaValue <= 20) ||
    (filters.area === '20~40㎡' && areaValue >= 20 && areaValue <= 40) ||
    (filters.area === '40㎡ 이상' && areaValue >= 40);
  const floorText = String(item.floor_info || '').toLowerCase();
  const matchFloor =
    filters.floor === '전체' ||
    (filters.floor === '1층' && floorText.includes('1층')) ||
    (filters.floor === '2층이상' && /[2-9]층|[1-9][0-9]층/.test(floorText)) ||
    (filters.floor === '반지하' && text.includes('반지하')) ||
    (filters.floor === '옥탑' && text.includes('옥탑'));

  return matchesDealMode(item, dealMode) && matchKeyword && matchCategory && matchTrade && matchMaintenance && matchMoveIn && matchParking && matchOptions && matchDeposit && matchRent && matchSale && matchApproval && matchArea && matchFloor;
}

function formatMaintenanceFee(value) {
  const { display } = getMaintenanceInfo(value);
  if (!display) return '관리비 확인 필요';
  if (display.startsWith('관리비 ')) return normalizeMaintenanceText(display);
  if (display === '관리비 포함' || display === '관리비 없음' || display === '관리비 확인 필요') return display;
  if (display.includes('포함')) return '관리비 포함';
  if (display.includes('없음')) return '관리비 없음';
  if (display.includes('확인')) return '관리비 확인 필요';
  if (display.includes('별도')) return `관리비 ${display}`;
  return `관리비 ${formatMoney(display)}`;
}

function getSaleDisplay(property) {
  return {
    investment:
      property.acquisition_price ||
      property.takeover_price ||
      property.investment_price ||
      property.investment_amount ||
      property.real_investment ||
      property.actual_investment ||
      property.required_cash ||
      '',
    totalRent:
      property.total_monthly_rent ||
      property.rent ||
      '',
    salePrice:
      property.sale_price ||
      property.deposit ||
      '',
    netProfit:
      property.net_profit ||
      property.monthly_profit ||
      property.net_income ||
      ''
  };
}

function getSaleCardPrimaryPrice(property = {}) {
  const saleDisplay = getSaleDisplay(property);

  const investmentPrice =
    property.acquisition_price ||
    property.takeover_price ||
    property.investment_price ||
    property.investment_amount ||
    saleDisplay.investment;

  if (investmentPrice) {
    return {
      label: '\uC778\uC218\uAC00',
      value: investmentPrice,
      saleDisplay
    };
  }

  return {
    label: '\uB9E4\uB9E4\uAC00',
    value: saleDisplay.salePrice || property.sale_price || property.deposit || '',
    saleDisplay
  };
}
function App() {
  const getCustomerListingId = () => {
    const match = window.location.pathname.match(/^\/listing\/([^/]+)\/?$/);
    if (!match) return '';

    try {
      return decodeURIComponent(match[1]);
    } catch {
      return match[1];
    }
  };
  const queryMode = useMemo(() => {
    const params = new URLSearchParams(window.location.search);
    const adminParam = params.get('admin');
    const adminPaths = ['/admin', '/admin/login', '/dashboard'];
    const currentPath = window.location.pathname.replace(/\/+$/, '') || '/';
    const currentHash = window.location.hash.replace(/^#/, '').replace(/\/+$/, '');
    if (adminPaths.includes(currentPath)) return 'admin';
    if (currentHash.startsWith('/admin')) return 'admin';
if (currentHash.startsWith('/staff')) return 'staff';
    if (adminParam === 'staff') return 'staff';
    if (adminParam === 'owner') return 'admin';
    if (adminParam === '1') return 'admin';
    if (params.get('staff') === '1') return 'staff';
    return '';
  }, []);
  // 실제 데이터가 로드되기 전에는 가상 샘플 매물을 소비자에게 노출하지 않습니다.
  const [properties, setProperties] = useState([]);
  const [selected, setSelected] = useState(null);
  const [listingId, setListingId] = useState(getCustomerListingId);
  const [detailProperty, setDetailProperty] = useState(null);
  const [detailLoading, setDetailLoading] = useState(Boolean(getCustomerListingId()));
  const [detailError, setDetailError] = useState('');
  const [customerPage, setCustomerPage] = useState(1);
  const pendingScrollRef = useRef(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [keyword, setKeyword] = useState('');
  const [dealMode, setDealMode] = useState(DEAL_MODES.RENT);
  const [category, setCategory] = useState('전체');
  const [filters, setFilters] = useState(defaultFilters);
  const [filterSheetOpen, setFilterSheetOpen] = useState(false);
  const [adminOpen, setAdminOpen] = useState(Boolean(queryMode));
  const [portalMode, setPortalMode] = useState(queryMode);
  const [isAdmin, setIsAdmin] = useState(false);
  const canManageAll = portalMode === 'admin' && isAdmin;
  const isAdminRoute = portalMode === 'admin' || portalMode === 'staff';
  const isCustomerDetailRoute = Boolean(listingId) && !isAdminRoute;
  const activeCustomerDetailProperty = !isAdminRoute ? (detailProperty || selected) : null;
  const isCustomerDetailView = !isAdminRoute && Boolean(listingId || activeCustomerDetailProperty);

  useEffect(() => {
    const handlePopState = (event) => {
      const nextListingId = getCustomerListingId();
      setListingId(nextListingId);

      if (!nextListingId) {
        setSelected(null);
        setDetailProperty(null);
      }

      if (!nextListingId && event.state?.customerList) {
        const saved = event.state.customerList;
        const savedPage = Math.max(1, Number(saved.page) || 1);
        const savedScrollY = Number(saved.scrollY) || 0;
        setKeyword(saved.keyword || '');
        setDealMode(saved.dealMode || DEAL_MODES.RENT);
        setCategory(saved.category || '전체');
        setFilters(saved.filters || defaultFilters);
        pendingScrollRef.current = {
  scrollY: savedScrollY,
  page: savedPage,
  returnListingId: saved.returnListingId || '',
};
        requestAnimationFrame(() => {
          setCustomerPage(savedPage);
        });
      }
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  useEffect(() => {
    if (
      listingId ||
      pendingScrollRef.current === null ||
      loading ||
      customerPage !== pendingScrollRef.current.page
    ) return;

   const { scrollY, returnListingId } = pendingScrollRef.current;
pendingScrollRef.current = null;

requestAnimationFrame(() => {
  requestAnimationFrame(() => {
    const target = returnListingId
      ? document.querySelector(
          `[data-listing-id="${CSS.escape(String(returnListingId))}"]`
        )
      : null;

    if (target) {
      target.scrollIntoView({
        behavior: 'auto',
        block: 'center',
      });
    } else {
      window.scrollTo(0, scrollY);
    }
  });
});
  }, [listingId, loading, customerPage, keyword, dealMode, category, filters]);

  useLayoutEffect(() => {
    if (loading || isCustomerDetailRoute || isAdminRoute) return undefined;

    const mapSection = document.getElementById('map-view');
    const resultsPanel = document.querySelector('.customer-results-panel');
    if (!mapSection || !resultsPanel?.parentNode) return undefined;

    const originalParent = mapSection.parentNode;
    const originalNextSibling = mapSection.nextSibling;
    const mobileQuery = window.matchMedia('(max-width: 768px)');

    const updateMobileMapPosition = () => {
      if (mobileQuery.matches) {
        resultsPanel.parentNode.insertBefore(mapSection, resultsPanel);
      } else if (originalNextSibling?.parentNode === originalParent) {
        originalParent.insertBefore(mapSection, originalNextSibling);
      } else {
        originalParent.appendChild(mapSection);
      }
    };

    updateMobileMapPosition();
    mobileQuery.addEventListener('change', updateMobileMapPosition);

    return () => {
      mobileQuery.removeEventListener('change', updateMobileMapPosition);
      if (originalNextSibling?.parentNode === originalParent) {
        originalParent.insertBefore(mapSection, originalNextSibling);
      } else {
        originalParent.appendChild(mapSection);
      }
    };
  }, [loading, isCustomerDetailRoute, isAdminRoute]);

  async function loadProperties() {
    setError('');
    setLoading(true);

    if (!isSupabaseReady) {
      // 운영 화면의 샘플 매물은 실제 거래 가능 여부가 검증되지 않았습니다.
      const previewList = import.meta.env.DEV && canManageAll ? sampleProperties : [];
      setProperties(previewList);
      setSelected(null);
      setError('매물 정보를 연결할 수 없습니다. 잠시 후 다시 확인하거나 전화로 문의해 주세요.');
      setLoading(false);
      return;
    }

    const pageSize = 500;
    const allRows = [];
    let fetchError = null;
    for (let offset = 0; ; offset += pageSize) {
    let query = supabase
      .from('properties')
      .select(canManageAll ? '*' : PUBLIC_PROPERTY_COLUMNS)
      .order('is_featured', { ascending: false })
      .order('created_at', { ascending: false })
      .order('id', { ascending: true });

    if (!canManageAll) {
      query = query
        .eq('status', 'published')
        .eq('availability_status', 'active')
        .eq('review_state', 'approved')
        .eq('ad_visibility', '공개');
    }

    const { data: page, error: pageError } = await query.range(offset, offset + pageSize - 1);
    if (pageError) { fetchError = pageError; break; }
    allRows.push(...(page || []));
    if (!page || page.length < pageSize) break;
    }
    const data = allRows;

    if (fetchError) {
      console.error('공개 매물 조회 실패', fetchError);
      setError(canManageAll ? fetchError.message : '매물 정보를 일시적으로 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.');
      const previewList = import.meta.env.DEV && canManageAll ? sampleProperties : [];
      setProperties(previewList);
      setSelected(null);
    } else {
      // 공개 매물이 0건이면 실제로 0건 표시: 테스트용 매물로 대체하지 않습니다.
      const rawList = data || [];
      const list = canManageAll ? rawList : dedupePublicProperties(toPublicProperties(rawList));
      setProperties(list);
      setSelected((prev) => list.find((item) => item.id === prev?.id) || (canManageAll ? list[0] : null));
    }

    setLoading(false);
  }

  async function refreshAdminPublishedProperties() {
    if (!canManageAll || !isSupabaseReady) return [];

    const { data, error: fetchError } = await supabase
      .from('properties')
      .select(PUBLIC_PROPERTY_COLUMNS)
      .eq('status', 'published')
      .eq('availability_status', 'active')
      .eq('review_state', 'approved')
      .eq('ad_visibility', '공개')
      .order('is_featured', { ascending: false })
      .order('created_at', { ascending: false });

    if (fetchError) throw fetchError;

    const latestPublished = dedupePublicProperties(toPublicProperties(data || []));

    // Preserve raw admin data, including listings withheld by the advertising check.
    setProperties((current) => {
      const merged = new Map(current.map(item => [String(item.id), item]));
      for (const item of data || []) merged.set(String(item.id), { ...merged.get(String(item.id)), ...item });
      return [...merged.values()];
    });

    return latestPublished;
  }

  useEffect(() => {
    loadProperties();
  }, [canManageAll]);

  const categories = useMemo(() => {
    return CUSTOMER_PROPERTY_TYPES;
  }, []);

  const latestPublicProperties = useMemo(() => {
    return dedupePublicProperties(toPublicProperties(properties.filter(isPublicMapProperty)));
  }, [properties]);

   const filteredProperties = useMemo(() => {
    return latestPublicProperties.filter((item) => matchesCustomerFilters(item, keyword, category, filters, dealMode));
  }, [latestPublicProperties, keyword, category, filters, dealMode]);

  useEffect(() => {
    setSelected((prev) => {
      if (!filteredProperties.length) return null;
      return filteredProperties.find((item) => item.id === prev?.id) || (canManageAll ? filteredProperties[0] : null);
    });
  }, [filteredProperties, canManageAll]);

function selectProperty(property) {
  if (!property?.id) return;

    if (isAdminRoute) {
    window.open(
      `/listing/${encodeURIComponent(property.id)}`,
      '_blank',
      'noopener,noreferrer'
    );
    return;
  }

  const customerList = {
  scrollY: window.scrollY,
  page: customerPage,
  keyword,
  dealMode,
  category,
  filters,
  returnListingId: property.id,
};

  window.history.replaceState(
    { ...(window.history.state || {}), customerList },
    '',
    `${window.location.pathname}${window.location.search}${window.location.hash}`
  );
  setSelected(property);
setDetailProperty(property);

const nextPath = `/listing/${encodeURIComponent(property.id)}`;

sessionStorage.setItem(
  'kanCustomerListState',
  JSON.stringify(customerList)
);

window.history.pushState(
  { fromCustomerList: true },
  '',
  nextPath
);
setListingId(String(property.id));
}

  useEffect(() => {
    if (!isCustomerDetailRoute) {
      setDetailProperty(null);
      setDetailError('');
      setDetailLoading(false);
      return;
    }

    const cachedProperty = properties.find((item) => String(item.id) === String(listingId));
    if (cachedProperty) {
      setDetailProperty(cachedProperty);
      setDetailError('');
      setDetailLoading(false);
      return;
    }

    if (!isSupabaseReady) {
      setDetailProperty(null);
      setDetailError(LISTING_LOAD_ERROR_MESSAGE);
      setDetailLoading(false);
      return;
    }

    let cancelled = false;
    setDetailProperty(null);
    setDetailError('');
    setDetailLoading(true);

    async function loadDetailProperty() {
      try {
        const { data, error: fetchError } = await supabase
          .from('properties')
          .select(PUBLIC_PROPERTY_COLUMNS)
          .eq('id', listingId)
          .eq('status', 'published')
          .eq('availability_status', 'active')
          .eq('review_state', 'approved')
          .eq('ad_visibility', '공개')
          .maybeSingle();

        if (cancelled) return;
        if (fetchError) {
          setDetailError(LISTING_LOAD_ERROR_MESSAGE);
          setDetailProperty(null);
        } else if (!data || rentalTitlePriceConflict(data)) {
          setDetailError(LISTING_UNAVAILABLE_MESSAGE);
          setDetailProperty(null);
        } else {
          setDetailProperty(toPublicProperty(normalizePropertyRecord(data)));
        }
      } catch (fetchError) {
        if (!cancelled) {
          setDetailError(LISTING_LOAD_ERROR_MESSAGE);
          setDetailProperty(null);
        }
      } finally {
        if (!cancelled) {
          setDetailLoading(false);
        }
      }
    }

    loadDetailProperty();

    return () => {
      cancelled = true;
    };
  }, [isCustomerDetailRoute, listingId, properties]);

  useLayoutEffect(() => {
    if (!isCustomerDetailView) return;
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
  }, [isCustomerDetailView, listingId, activeCustomerDetailProperty?.id]);

  function returnToCustomerList() {
    if (window.history.state?.fromCustomerList) {
      window.history.back();
      return;
    }

    window.history.pushState({}, '', '/');
    setListingId('');
    setSelected(null);
    setDetailProperty(null);
    window.scrollTo(0, 0);
  }

 const isOwnerAdmin = portalMode === 'admin' && isAdmin;
const isManagementMode = isOwnerAdmin;

function handleQuickEditProperty(property) {
  setSelected(property);
  setAdminOpen(true);
  alert('관리자 화면에서 해당 매물의 수정 버튼을 눌러 이어서 수정하세요.');
}

async function handleQuickHoldProperty(property) {
  if (!isSupabaseReady) {
    alert('Supabase 연결 전에는 상태 변경이 되지 않습니다.');
    return;
  }

  const ok = window.confirm('이 매물을 보류 상태로 바꿀까요?');
  if (!ok) return;

  const { error } = await supabase
    .from('properties')
    .update({ status: 'hold' })
    .eq('id', property.id);

  if (error) {
    alert(`보류 처리 실패: ${error.message}`);
    return;
  }

  await loadProperties();
}

async function handleQuickDeleteProperty(property) {
  if (!isOwnerAdmin) {
    alert('삭제는 대표 관리자만 가능합니다.');
    return;
  }

  if (!isSupabaseReady) {
    alert('Supabase 연결 전에는 삭제가 되지 않습니다.');
    return;
  }

  const ok = window.confirm('이 매물을 삭제할까요? 삭제 후 복구가 어렵습니다.');
  if (!ok) return;

  const { error } = await supabase
    .from('properties')
    .delete()
    .eq('id', property.id);

  if (error) {
    alert(`삭제 실패: ${error.message}`);
    return;
  }

  await loadProperties();
}

  if (isCustomerDetailView) {
    const detailInquiryBody = activeCustomerDetailProperty
      ? encodeURIComponent(buildInquiryMessage(activeCustomerDetailProperty))
      : '';

    return (
      <div className="customer-detail-page">
        <main className="page-shell">
          <div className="mobile-detail-head">
            <button type="button" className="small-btn" onClick={returnToCustomerList}>
              ← 목록으로
            </button>
            <strong>매물 상세</strong>
            <span aria-hidden="true" />
          </div>
          {detailLoading && <div className="empty-box">매물을 불러오는 중입니다.</div>}
          {!detailLoading && detailError && (
            <div className={`notice ${detailError === LISTING_UNAVAILABLE_MESSAGE ? 'warning' : 'error'}`} role="status">
              <strong>{detailError === LISTING_UNAVAILABLE_MESSAGE ? '공개 매물 안내' : '매물 조회 안내'}</strong>
              <span>{detailError}</span>
              <button type="button" className="small-btn" onClick={returnToCustomerList}>다른 매물 보기</button><a className="small-btn" href={`tel:${OFFICE.phone}`}>전화로 다른 매물 문의</a>
            </div>
          )}
          {!detailLoading && activeCustomerDetailProperty && (
            <PropertyDetail
              property={activeCustomerDetailProperty}
              allProperties={properties}
              onSelect={selectProperty}
            />
          )}
          {!detailLoading && activeCustomerDetailProperty && (
            <div className="mobile-detail-request">
              <CustomRequestSection />
            </div>
          )}
          {!detailLoading && activeCustomerDetailProperty && (
            <div className="mobile-detail-contact-bar">
              <a href={`tel:${OFFICE.phone}`}>전화</a>
              <a href={`sms:${OFFICE.phone}?body=${detailInquiryBody}`}>문자</a>
            </div>
          )}
        </main>
        <Footer />
        <AIConsultation currentPropertyId={listingId || activeCustomerDetailProperty?.id || null} />
      </div>
    );
  }

  return (
 <div className={isAdminRoute ? (adminOpen ? 'admin-app-mode' : undefined) : 'customer-home-page'}>
    <Header
  portalMode={portalMode}
  isAdminRoute={isAdminRoute}
  onOpenAdmin={() => setAdminOpen(true)}
/>
     <Hero
       properties={filteredProperties}
  keyword={keyword}
  setKeyword={setKeyword}
  setDealMode={setDealMode}
  setCategory={setCategory}
  setFilters={setFilters}
       setSelected={setSelected}
/>
      <main className="page-shell">
        {!isSupabaseReady && <SetupNotice />}
        {error && <ErrorNotice message={error} />}
        <CategoryStrip categories={categories} category={category} setCategory={setCategory} />

        {loading ? (
          <div className="empty-box">매물을 불러오는 중입니다.</div>
        ) : (
          <>
            <CustomerListingSection
              properties={filteredProperties}
              selected={selected}
              currentPage={customerPage}
              setCurrentPage={setCustomerPage}
              dealMode={dealMode}
              setDealMode={setDealMode}
              category={category}
              setCategory={setCategory}
              keyword={keyword}
              setKeyword={setKeyword}
              filters={filters}
              setFilters={setFilters}
              filterSheetOpen={filterSheetOpen}
              setFilterSheetOpen={setFilterSheetOpen}
              onSelect={selectProperty}
                isManagementMode={isManagementMode}
  isOwnerAdmin={isOwnerAdmin}
  onEditProperty={handleQuickEditProperty}
  onHoldProperty={handleQuickHoldProperty}
  onDeleteProperty={handleQuickDeleteProperty}
            />
            {!isAdminRoute && (
            <CustomerMapView
              properties={filteredProperties}
              selected={selected}
              onSelect={selectProperty}
              keyword={keyword}
              setKeyword={setKeyword}
              dealMode={dealMode}
              setDealMode={setDealMode}
              category={category}
              setCategory={setCategory}
              filters={filters}
              setFilters={setFilters}
            />
            )}
          </>
      )}
        <CustomRequestSection />
        {!isAdminRoute && <AIConsultationCallout />}

    </main>
      <Footer />
      {!isAdminRoute && <><nav className="customer-mobile-contact" aria-label="매물 상담"><a href={`tel:${OFFICE.phone}`}>전화상담</a><a href={`sms:${OFFICE.phone}?body=${encodeURIComponent('안녕하세요. 칸 홈페이지에서 보고 문의드립니다. 희망 지역/매물 종류/보증금·월세/입주일: ')}`}>문자로 조건 보내기</a></nav><AIConsultation /></>}
      {adminOpen && (
        <AdminModal
          mode={portalMode}
          setMode={setPortalMode}
          isAdmin={isAdmin}
          setIsAdmin={setIsAdmin}
         onClose={() => setAdminOpen(false)}
          properties={properties}
          reload={loadProperties}
          refreshAdminPublishedProperties={refreshAdminPublishedProperties}
        />
      )}
    </div>
  );
}

function Header({ portalMode, isAdminRoute, onOpenAdmin }) {
  return (
   <header className="site-header">
  <div className="top-contact">
    <a className="top-phone" href={`tel:${OFFICE.phone}`}>
      ☎ {OFFICE.phone}
    </a>

    <a className="brand top-brand" href="#top" aria-label="칸공인중개사 홈">
      <div className="logo-mark">KHAN</div>
      <div className="brand-text-line">
        <strong>{OFFICE.name}</strong>
        <span>구미 원룸 · 투룸 · 다가구 · 수익형 부동산 전문</span>
      </div>
    </a>

    <nav className="top-nav">
      <a href="#properties">원룸/투룸</a>
      <a href="#property-detail">매물상세</a>
      <a href={OFFICE.blog} target="_blank" rel="noreferrer">블로그</a>
{isAdminRoute ? (
  <button type="button" onClick={onOpenAdmin}>
    {portalMode === 'staff' ? '직원 등록 열기' : '관리자 모드 열기'}
  </button>
) : (
  <a href="#request">매물의뢰</a>
)}
    </nav>
  </div>
</header>
  );
}


 function Hero({
  properties = [],
  keyword,
  setKeyword,
  setDealMode,
  setCategory,
  setFilters,
  setSelected,
}) {
  return (
    <section className="hero" id="top">
      <div className="hero-overlay" />

      <div className="hero-content">
       <p className="hero-badge">구미 원룸·미니투룸·투룸 월세 및 원룸건물·다가구 매매 상담</p>
<h1>구미 방 찾을 때,<br />칸에서 먼저 확인하세요</h1>
<p className="hero-lead">
  원룸·미니투룸·투룸 월세부터 다가구 매매·수익형 부동산까지 조건별로 빠르게 안내합니다.
</p>

        <div className="hero-search">
          <input
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder="인의동 원룸, 진평동 투룸, 옥계동 월세 검색"
          />
          <a href="#properties">매물검색</a>
        </div>

        <div className="hero-actions">
          <a className="primary-btn" href={`tel:${OFFICE.phone}`}>전화상담 {OFFICE.phone}</a>
          <a className="secondary-btn" href={`sms:${OFFICE.phone}?body=${encodeURIComponent('안녕하세요. 홈페이지 보고 문의드립니다. 희망 지역/매물 종류/보증금·월세/입주일: ')}`}>문자로 조건 보내기</a>
        </div>
      </div>

      <div className="hero-map-card map-dashboard-card">
        <div className="map-card-head">
          <div className="map-card-icon">⌖</div>
          <div>
            <strong>구미·칠곡 매물 지도</strong>
            <p>원하는 지역과 매물 유형을 빠르게 선택해보세요.</p>
          </div>
        </div>

        {/*<div className="map-control-row">
          <div className="map-search-box">
            <span>⌕</span>
            <input
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder="인의동 원룸, 진평동 투룸, 옥계동 월세 검색"
            />
          </div>
          <button type="button" onClick={() => setKeyword(keyword.trim())}>
            검색
          </button>
        </div>*/}

   <NaverMapBox
  properties={properties}
  setKeyword={setKeyword}
  setCategory={setCategory}
  setFilters={setFilters}
  setSelected={setSelected}
/>
        <a className="hero-map-page-link" href="#map-view">지도에서 가까운 방 찾기</a>
      </div>
    </section>
  );
}  
const NAVER_MAP_CLIENT_ID = 'lbmpj85ec5';

/*
const KAN_MAP_AREAS = [
  {
    label: '구미 전지역',
    count: '3,000+',
    keyword: '구미',
    lat: 36.1195,
    lng: 128.3446,
  },
  {
    label: '원룸·투룸',
    count: '2,400+',
    keyword: '원룸',
    lat: 36.1092,
    lng: 128.4196,
  },
  {
    label: '북삼',
    count: '300+',
    keyword: '북삼',
    lat: 36.0647,
    lng: 128.3478,
  },
  {
    label: '석적·중리',
    count: '260+',
    keyword: '석적',
    lat: 36.0757,
    lng: 128.4078,
  },
  {
    label: '수익형 부동산',
    count: '150+',
    keyword: '수익형',
    lat: 36.1217,
    lng: 128.3643,
  },
];
*/

function loadNaverMapScript() {
  return new Promise((resolve, reject) => {
    if (window.naver?.maps?.Service?.geocode) {
      resolve();
      return;
    }

    if (window.naver?.maps && !window.naver?.maps?.Service?.geocode) {
      reject(new Error('네이버 지도 Geocoder 모듈이 없습니다. 배포 후 Ctrl+F5로 새로고침해주세요.'));
      return;
    }

    const existingScript = document.getElementById('naver-map-script');
    if (existingScript) {
      existingScript.addEventListener('load', resolve);
      existingScript.addEventListener('error', reject);
      return;
    }

    const script = document.createElement('script');
    script.id = 'naver-map-script';
    script.src = `https://oapi.map.naver.com/openapi/v3/maps.js?ncpKeyId=${NAVER_MAP_CLIENT_ID}&submodules=geocoder`;
    script.async = true;
    script.onload = resolve;
    script.onerror = reject;
    document.head.appendChild(script);
  });
}

async function geocodeAddressToCoordinates(address) {
  const query = String(address || '').trim();
  if (!query) throw new Error('좌표를 변환할 주소가 없습니다.');

  await loadNaverMapScript();

  const naver = window.naver;
  const geocodeService = naver?.maps?.Service;
if (typeof geocodeService?.geocode !== 'function') {
    throw new Error('네이버 지도 좌표 변환 기능을 불러오지 못했습니다.');
  }

  return new Promise((resolve, reject) => {
    const timeoutId = window.setTimeout(() => {
      reject(new Error('주소 좌표 확인 시간이 초과되었습니다. 다시 시도해주세요.'));
    }, 10000);

    geocodeService.geocode({ query }, (status, response) => {
      window.clearTimeout(timeoutId);

      if (status !== naver.maps.Service.Status.OK) {
        reject(new Error('주소 좌표 변환에 실패했습니다.'));
        return;
      }

      const result = response?.v2?.addresses?.[0];
      const longitude = Number(result?.x);
      const latitude = Number(result?.y);

      if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
        reject(new Error('검색된 주소에서 유효한 위도·경도를 찾지 못했습니다.'));
        return;
      }

      resolve({
        latitude,
        longitude,
        geocode_status: 'success',
        geocoded_at: new Date().toISOString()
      });
    });
  });
}

function NaverMapBox({
  properties = [],
  setKeyword,
  setDealMode,
  setCategory,
  setFilters,
  setSelected,
}) {
  const mapElementRef = useRef(null);
  const mapRef = useRef(null);
  const markersRef = useRef([]);

  useEffect(() => {
    let isMounted = true;
    let zoomListener = null;

const clearMarkers = () => {
  const markers = Array.isArray(markersRef.current)
    ? markersRef.current
    : [];

  markers.forEach((marker) => {
    try {
      if (marker && typeof marker.setMap === 'function') {
        marker.setMap(null);
      }
    } catch (error) {
      console.warn('지도 마커 정리 오류 무시:', error);
    }
  });

  markersRef.current = [];
};
    const getZoomStage = (zoom) => {
      if (zoom >= 15) return 'property';
      if (zoom >= 12) return 'dong';
      return 'area';
    };

    const AREA_MARKERS = [
      { label: '구미권', count: '3,000+', keyword: '구미', lat: 36.1195, lng: 128.3446, zoom: 12 },
      { label: '인동·진평', count: '720+', keyword: '진평', lat: 36.1075, lng: 128.4245, zoom: 13 },
      { label: '옥계·산동', count: '480+', keyword: '옥계', lat: 36.1437, lng: 128.4205, zoom: 13 },
      { label: '북삼', count: '300+', keyword: '북삼', lat: 36.0647, lng: 128.3478, zoom: 13 },
      { label: '석적·중리', count: '260+', keyword: '석적', lat: 36.0757, lng: 128.4078, zoom: 13 },
      { label: '수익형', count: '150+', keyword: '수익형', lat: 36.1217, lng: 128.3643, zoom: 13 },
    ];

    const DONG_MARKERS = [
      { label: '인의동', count: '210', keyword: '인의동', lat: 36.1032, lng: 128.4282, zoom: 15 },
      { label: '진평동', count: '180', keyword: '진평동', lat: 36.1008, lng: 128.4218, zoom: 15 },
      { label: '구평동', count: '130', keyword: '구평동', lat: 36.0938, lng: 128.4318, zoom: 15 },
      { label: '옥계동', count: '220', keyword: '옥계동', lat: 36.1395, lng: 128.4208, zoom: 15 },
      { label: '공단권', count: '350', keyword: '공단', lat: 36.1168, lng: 128.3828, zoom: 15 },
      { label: '북삼읍', count: '300', keyword: '북삼', lat: 36.0647, lng: 128.3478, zoom: 15 },
      { label: '석적읍', count: '260', keyword: '석적', lat: 36.0757, lng: 128.4078, zoom: 15 },
    ];

    const PROPERTY_MARKERS = [
      { label: '진평동 원룸', count: '8', keyword: '진평동 원룸', lat: 36.1008, lng: 128.4218 },
      { label: '인의동 원룸', count: '6', keyword: '인의동 원룸', lat: 36.1032, lng: 128.4282 },
      { label: '구평동 투룸', count: '4', keyword: '구평동 투룸', lat: 36.0938, lng: 128.4318 },
      { label: '옥계동 원룸', count: '7', keyword: '옥계동 원룸', lat: 36.1395, lng: 128.4208 },
      { label: '북삼 투룸', count: '5', keyword: '북삼 투룸', lat: 36.0647, lng: 128.3478 },
      { label: '석적 원룸', count: '3', keyword: '석적 원룸', lat: 36.0757, lng: 128.4078 },
      { label: '다가구 매매', count: '2', keyword: '다가구매매', lat: 36.1217, lng: 128.3643 },
    ];

    const getMarkersByStage = (stage) => {
      if (stage === 'property') return PROPERTY_MARKERS;
      if (stage === 'dong') return DONG_MARKERS;
      return AREA_MARKERS;
    };
const getPropertyMarkersByStage = (list, stage) => {
  const gridSize = stage === 'dong' ? 0.008 : 0.03;
  const grouped = new Map();

  const activeProperties = (Array.isArray(list) ? list : []).filter(
    (property) => {
      const statusText = String(property.status || '');

      return !(
        property.is_active === false ||
        property.hidden === true ||
        /삭제|숨김|계약완료|거래완료/.test(statusText)
      );
    }
  );

  if (stage === 'area') {
    return [
      {
        lat: 36.1195,
        lng: 128.3906,
        count: activeProperties.length,
        keyword: '',
      },
    ];
  }

  activeProperties.forEach((property) => {

    const lat = Number(
      property.lat ??
      property.latitude ??
      property.map_lat ??
      property.y
    );

    const lng = Number(
      property.lng ??
      property.longitude ??
      property.map_lng ??
      property.x
    );

    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      lat < 30 ||
      lat > 40 ||
      lng < 120 ||
      lng > 135
    ) {
      return;
    }

    const gridLat = Math.round(lat / gridSize);
    const gridLng = Math.round(lng / gridSize);
    const key = `${gridLat}:${gridLng}`;

    const address = String(property.address || '');
    const dongName =
      address.match(/([가-힣0-9]+(?:동|읍|면|리))/)?.[1] ||
      '구미';

    if (!grouped.has(key)) {
      grouped.set(key, {
        latSum: 0,
        lngSum: 0,
        count: 0,
        keyword: dongName,
      });
    }

    const group = grouped.get(key);
    group.latSum += lat;
    group.lngSum += lng;
    group.count += 1;
  });

  return Array.from(grouped.values()).map((group) => ({
    lat: group.latSum / group.count,
    lng: group.lngSum / group.count,
    count: group.count,
    keyword: group.keyword,
  }));
};
    const renderMarkers = (map, naver) => {
      clearMarkers();

      const zoom = map.getZoom();
      const stage = getZoomStage(zoom);
     const markers = getPropertyMarkersByStage(properties, stage);

      markers.forEach((item) => {
        const marker = new naver.maps.Marker({
          position: new naver.maps.LatLng(item.lat, item.lng),
          map,
icon: {
  content: `
    <div class="naver-count-marker naver-cluster-marker ${stage}">
      <span>${item.count}</span>
    </div>
  `,
  size: new naver.maps.Size(92, 78),
  anchor: new naver.maps.Point(46, 39),
},
          
        });

        naver.maps.Event.addListener(marker, 'click', () => {
          const preset = getPopularKeywordPreset(item.keyword);
          setKeyword(preset.keyword ?? item.keyword);

if (typeof setCategory === 'function') {
  setCategory(preset.category || '전체');
}

if (typeof setDealMode === 'function' && preset.dealMode) {
  setDealMode(preset.dealMode);
}

if (typeof setFilters === 'function') {
  setFilters((prev) => ({
    ...prev,
    trade: preset.filters?.trade || '전체',
    room: '전체',
    approval: '전체',
    floor: '전체',
    extra: '전체',
  }));
}
if (typeof setSelected === 'function') {
  setSelected(null);
}
if (stage === 'area' || stage === 'dong') {
  map.panTo(new naver.maps.LatLng(item.lat, item.lng));
  map.setZoom(item.zoom || zoom + 2);
  return;
}

          const listSection =
            document.querySelector('.property-layout') ||
            document.querySelector('.property-list') ||
            document.querySelector('.listing-section');

          if (listSection) {
            listSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }
        });

        markersRef.current.push(marker);
      });
    };

    loadNaverMapScript()
      .then(() => {
        if (!isMounted || !mapElementRef.current || !window.naver?.maps) return;

        const naver = window.naver;

        const map = mapRef.current || new naver.maps.Map(mapElementRef.current, {
          center: new naver.maps.LatLng(36.1195, 128.3446),
          zoom: 11,
          minZoom: 9,
          maxZoom: 17,
          zoomControl: true,
          zoomControlOptions: {
            position: naver.maps.Position.TOP_RIGHT,
          },
        });

        mapRef.current = map;
        renderMarkers(map, naver);

        zoomListener = naver.maps.Event.addListener(map, 'zoom_changed', () => {
          renderMarkers(map, naver);
        });
      })
      .catch((error) => {
        console.error('네이버지도 로딩 오류:', error);
      });

    return () => {
      isMounted = false;
      if (zoomListener && window.naver?.maps) {
        window.naver.maps.Event.removeListener(zoomListener);
      }
      clearMarkers();
    };
  }, [properties, setKeyword]);

  return (
    <div className="naver-map-wrap">
      <div ref={mapElementRef} className="naver-real-map" />
      <p className="map-help-text">
        숫자 마커를 누르면 지역별 매물을 확인할 수 있습니다.
      </p>
    </div>
  );
}

const CUSTOMER_MAP_AREAS = [
  { key: '인의동', lat: 36.1032, lng: 128.4282, x: 64, y: 51 },
  { key: '진평동', lat: 36.1008, lng: 128.4218, x: 59, y: 54 },
  { key: '구평동', lat: 36.0938, lng: 128.4318, x: 68, y: 59 },
  { key: '옥계동', lat: 36.1395, lng: 128.4208, x: 58, y: 35 },
  { key: '공단', lat: 36.1168, lng: 128.3828, x: 43, y: 50 },
  { key: '북삼', lat: 36.0647, lng: 128.3478, x: 31, y: 72 },
  { key: '석적', lat: 36.0757, lng: 128.4078, x: 54, y: 70 },
  { key: '칠곡', lat: 36.0647, lng: 128.3478, x: 30, y: 76 },
  { key: '구미', lat: 36.1195, lng: 128.3446, x: 36, y: 45 }
];

function getPropertyMapPoint(property = {}, index = 0) {
  const latText = String(property.latitude ?? '').trim();
  const lngText = String(property.longitude ?? '').trim();

  const lat = Number(latText);
  const lng = Number(lngText);

  if (
    latText &&
    lngText &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat !== 0 &&
    lng !== 0
  ) {
    return {
      lat,
      lng,
      x: 50,
      y: 50
    };
  }
return null;
}

function getCustomerMarkerClass(property = {}) {
  const badges = getPropertyBadges(property).join(' ');
  const text = `${badges} ${property.category || ''} ${property.maintenance_fee || ''}`;
  if (text.includes('급매')) return 'hot';
  if (text.includes('수익형') || text.includes('건물') || text.includes('다가구')) return 'profit';
  if (text.includes('관리비')) return 'maintenance';
  if (property.is_featured || text.includes('추천')) return 'featured';
  return 'default';
}
function getMapMarkerLabel(property = {}) {
  if (property.category?.includes('매매') || property.trade_type === '매매') {
    const saleDisplay = getSaleDisplay(property);

    const acquisitionPrice =
      property.acquisition_price ||
      property.takeover_price ||
      property.investment_price ||
      property.investment_amount ||
      saleDisplay.investment;

    if (acquisitionPrice) {
      return `인수 ${formatAmount(acquisitionPrice)}`;
    }

    return formatAmount(property.sale_price || saleDisplay.salePrice || property.deposit);
  }

  return property.rent ? `월 ${formatAmount(property.rent)}` : '문의';
}

function escapeHtml(value) {
  return String(value || '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function isPublicMapProperty(property = {}) {
  const status = String(property.status || 'published').toLowerCase();
  const availability = String(property.availability_status || 'active').toLowerCase();
  const reviewState = String(property.review_state || 'approved').toLowerCase();
  const visibility = String(property.ad_visibility || '공개');
  const contractStatus = String(property.contract_status || property.deal_status || '');
  return (
    !rentalTitlePriceConflict(property) &&
    status === 'published' &&
    availability === 'active' &&
    reviewState === 'approved' &&
    !['비공개', '광고중지', '숨김'].includes(visibility) &&
    !/계약완료|삭제|숨김|비공개/u.test(contractStatus)
  );
}

function dedupeMapItems(items = []) {
  const seen = new Set();
  return items.filter((item) => {
    const id = String(item?.property?.id || '');
    if (!id || seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

function getMapCardThumbnail(property = {}) {
  const storedThumbnail = toTextList(property.thumbnail_urls || property.thumbnail_url)[0];
  if (storedThumbnail) return storedThumbnail;
  const source = getCleanPropertyPhotos(property)[0] || '';
  if (!source.includes('/storage/v1/object/public/')) return source;
  const thumbnailUrl = source.replace('/storage/v1/object/public/', '/storage/v1/render/image/public/');
  const separator = thumbnailUrl.includes('?') ? '&' : '?';
  return `${thumbnailUrl}${separator}width=360&height=260&resize=cover&quality=68`;
}

const MapPropertyCard = React.memo(function MapPropertyCard({
  property,
  active,
  registerCard,
  onOpen,
  onHighlight
}) {
  const fallbackCover = getCleanPropertyPhotos(property)[0] || '';
  const cover = getMapCardThumbnail(property) ||
    'https://images.unsplash.com/photo-1564013799919-ab600027ffc6?auto=format&fit=crop&w=400&q=65';
  const isSale = property.category?.includes('매매') || property.trade_type === '매매';
  const price = isSale
    ? `매매 ${formatAmount(property.sale_price || property.deposit)}`
    : `보증금 ${formatAmount(property.deposit)} / 월세 ${formatAmount(property.rent)}`;

  return (
    <button
      ref={(node) => registerCard(property.id, node)}
      type="button"
      className={`map-linked-card ${active ? 'is-active' : ''}`}
      onMouseEnter={() => onHighlight(property.id)}
      onFocus={() => onHighlight(property.id)}
      onClick={() => onOpen(property)}
    >
      <img
        src={cover}
        alt=""
        loading="lazy"
        decoding="async"
        width="132"
        height="116"
        data-fallback={fallbackCover}
        onError={(event) => {
          const fallback = event.currentTarget.dataset.fallback;
          if (fallback && event.currentTarget.src !== fallback) event.currentTarget.src = fallback;
        }}
      />
      <span className="map-linked-card-copy">
        <small>{shortAddress(property.address)}</small>
        <strong>{property.category || '매물'} · {property.trade_type || '거래형태 확인'}</strong>
        <b>{price}</b>
        <em>{property.area || '면적 확인'} · {getPublicFloorInfo(property.floor_info) || '층수 확인'}</em>
      </span>
    </button>
  );
});

const MapPropertyPanel = React.memo(function MapPropertyPanel({
  items,
  selectedId,
  collapsed,
  setCollapsed,
  sheetExpanded,
  setSheetExpanded,
  clusterMode,
  onOpen,
  onHighlight
}) {
  const cardRefs = useRef(new Map());
  const loadMoreRef = useRef(null);
  const touchStartY = useRef(0);
  const [visibleCount, setVisibleCount] = useState(20);
  const [isMobilePanel, setIsMobilePanel] = useState(() => window.matchMedia('(max-width: 768px)').matches);
  const renderCount = isMobilePanel && !sheetExpanded ? 0 : Math.min(visibleCount, items.length);
  const renderedItems = useMemo(() => items.slice(0, renderCount), [items, renderCount]);
  const registerCard = React.useCallback((propertyId, node) => {
    if (node) cardRefs.current.set(String(propertyId), node);
    else cardRefs.current.delete(String(propertyId));
  }, []);

  useEffect(() => {
    const query = window.matchMedia('(max-width: 768px)');
    const update = () => setIsMobilePanel(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);

  useEffect(() => {
    setVisibleCount(Math.min(20, Math.max(items.length, 1)));
  }, [items]);

  useEffect(() => {
    if (!selectedId) return;
    const selectedIndex = items.findIndex(({ property }) => String(property.id) === String(selectedId));
    if (selectedIndex >= visibleCount) {
      setVisibleCount(Math.min(items.length, selectedIndex + 1));
      return;
    }
    cardRefs.current.get(String(selectedId))?.scrollIntoView({
      behavior: 'smooth',
      block: 'nearest',
      inline: 'nearest'
    });
  }, [selectedId, items, visibleCount]);

  useEffect(() => {
    const target = loadMoreRef.current;
    if (!target || visibleCount >= items.length || (isMobilePanel && !sheetExpanded)) return undefined;
    const observer = new IntersectionObserver((entries) => {
      if (entries[0]?.isIntersecting) {
        setVisibleCount((count) => Math.min(items.length, count + 20));
      }
    }, { root: target.parentElement, rootMargin: '160px' });
    observer.observe(target);
    return () => observer.disconnect();
  }, [items.length, visibleCount, isMobilePanel, sheetExpanded]);

  return (
    <aside
      className={`map-property-panel map-linked-panel ${collapsed ? 'is-collapsed' : ''} ${sheetExpanded ? 'is-expanded' : ''}`}
      aria-label="현재 지도 영역 매물"
    >
      <button
        type="button"
        className="map-panel-mobile-handle"
        aria-label={sheetExpanded ? '지도 매물목록 최소화' : '지도 매물목록 펼치기'}
        onClick={() => setSheetExpanded((value) => !value)}
        onTouchStart={(event) => {
          touchStartY.current = event.touches[0]?.clientY || 0;
        }}
        onTouchEnd={(event) => {
          const endY = event.changedTouches[0]?.clientY || 0;
          const distance = touchStartY.current - endY;
          if (distance > 30) setSheetExpanded(true);
          if (distance < -30) setSheetExpanded(false);
        }}
      >
        <span />
      </button>
      <div className="map-linked-panel-head">
        <div>
          <strong>지도 영역 매물</strong>
          <span>{items.length}개</span>
        </div>
        <button
          type="button"
          className="map-panel-collapse"
          onClick={() => setCollapsed((value) => !value)}
          aria-label={collapsed ? '지도 매물패널 펼치기' : '지도 매물패널 접기'}
        >
          {collapsed ? '‹' : '›'}
        </button>
      </div>
      {!collapsed && (
        <div className={`map-linked-card-list ${clusterMode ? 'is-cluster' : ''}`}>
          {items.length ? (
            <>
              {renderedItems.map(({ property }) => (
              <MapPropertyCard
                key={property.id}
                property={property}
                active={String(selectedId || '') === String(property.id)}
                registerCard={registerCard}
                onHighlight={onHighlight}
                onOpen={onOpen}
              />
              ))}
              {renderCount < items.length && <span ref={loadMoreRef} className="map-linked-load-more" aria-hidden="true" />}
            </>
          ) : (
            <p className="map-linked-panel-empty">현재 지도 영역에 등록된 매물이 없습니다</p>
          )}
        </div>
      )}
    </aside>
  );
});

function CustomerMapView({ properties, selected, onSelect, keyword, setKeyword, dealMode, setDealMode, category, setCategory, filters, setFilters }) {
  const mapElementRef = useRef(null);
  const markersRef = useRef([]);
  const mapRef = useRef(null);
  const clusterSelectionRef = useRef([]);
  const clusterNavigationRef = useRef(false);
  const restoredMapStateRef = useRef(window.history.state?.customerMap || null);
  const [activeTab, setActiveTab] = useState('');
  const [selectedClusterItems, setSelectedClusterItems] = useState([]);
  const markerItems = useMemo(
  () =>
    properties
      .filter(isPublicMapProperty)
      .map((property, index) => {
        const point = getPropertyMapPoint(property, index);

        if (!point) return null;

        return {
          property,
          point,
          markerClass: getCustomerMarkerClass(property),
        };
      })
      .filter(Boolean),
  [properties]
);
  const [panelItems, setPanelItems] = useState(() => {
    const restoredIds = new Set((restoredMapStateRef.current?.panelIds || []).map(String));
    const restoredItems = markerItems.filter((item) => restoredIds.has(String(item.property.id)));
    return dedupeMapItems(restoredItems.length ? restoredItems : markerItems);
  });
  const [selectedMapPropertyId, setSelectedMapPropertyId] = useState(selected?.id || '');
  const [panelCollapsed, setPanelCollapsed] = useState(false);
  const [sheetExpanded, setSheetExpanded] = useState(false);

  useEffect(() => {
    setPanelItems((current) => {
      const currentIds = new Set(current.map((item) => String(item.property.id)));
      const nextItems = dedupeMapItems(markerItems);
      const hasSameItems = nextItems.length === current.length &&
        nextItems.every((item) => currentIds.has(String(item.property.id)));
      return hasSameItems ? current : nextItems;
    });
  }, [markerItems]);

  useEffect(() => {
    if (selected?.id) setSelectedMapPropertyId(selected.id);
  }, [selected?.id]);

  useEffect(() => {
    const activeId = String(selectedMapPropertyId || '');
    document.querySelectorAll('.customer-map-naver-marker[data-property-id]').forEach((element) => {
      element.classList.toggle('is-active', element.dataset.propertyId === activeId);
    });
  }, [selectedMapPropertyId]);
const groupMarkerItems = (items, zoom) => {
 if (zoom <= 13 && items.length > 0) {
  return [
    {
      type: 'cluster',
      lat:
        items.length > 0
          ? items.reduce((sum, item) => sum + item.point.lat, 0) /
            items.length
          : 36.1195,
      lng:
        items.length > 0
          ? items.reduce((sum, item) => sum + item.point.lng, 0) /
            items.length
          : 128.3906,
      items,
      displayCount: items.length,
    },
  ];
}

  if (zoom >= 20) {
    // Keep listings with exactly the same saved coordinates selectable together.
    const byPoint = new Map();
    items.forEach((item) => {
      const key = `${item.point.lat},${item.point.lng}`;
      if (!byPoint.has(key)) {
        byPoint.set(key, {
          lat: item.point.lat,
          lng: item.point.lng,
          items: [],
        });
      }
      byPoint.get(key).items.push(item);
    });
    return Array.from(byPoint.values(), (group) => ({
      ...group,
      type: group.items.length > 1 ? 'cluster' : 'property',
    }));
  }

  // Shrink geographic clustering at every customer-map zoom level.
  const gridSize = ({
    14: 0.003,
    15: 0.001,
    16: 0.0005,
    17: 0.0002,
    18: 0.0001,
    19: 0.00005,
  })[zoom] ?? 0.003;
const groups = [];
const buckets = new Map();

items.forEach((item) => {
  const latCell = Math.floor(item.point.lat / gridSize);
  const lngCell = Math.floor(item.point.lng / gridSize);

  let targetGroupIndex = -1;

  for (let latOffset = -1; latOffset <= 1; latOffset += 1) {
    for (let lngOffset = -1; lngOffset <= 1; lngOffset += 1) {
      const neighborKey =
        `${latCell + latOffset}-${lngCell + lngOffset}`;

      const candidateIndexes = buckets.get(neighborKey) || [];

      for (const groupIndex of candidateIndexes) {
        const candidateGroup = groups[groupIndex];

        const centerLat =
          candidateGroup.latSum / candidateGroup.items.length;

        const centerLng =
          candidateGroup.lngSum / candidateGroup.items.length;

        const isNearby =
          Math.abs(item.point.lat - centerLat) <= gridSize &&
          Math.abs(item.point.lng - centerLng) <= gridSize;

        if (isNearby) {
          targetGroupIndex = groupIndex;
          break;
        }
      }

      if (targetGroupIndex !== -1) break;
    }

    if (targetGroupIndex !== -1) break;
  }

  if (targetGroupIndex === -1) {
    targetGroupIndex = groups.length;

    groups.push({
      items: [],
      latSum: 0,
      lngSum: 0,
    });
  }

  const targetGroup = groups[targetGroupIndex];

  targetGroup.items.push(item);
  targetGroup.latSum += item.point.lat;
  targetGroup.lngSum += item.point.lng;

  const currentKey = `${latCell}-${lngCell}`;

  if (!buckets.has(currentKey)) {
    buckets.set(currentKey, []);
  }

  const bucketIndexes = buckets.get(currentKey);

  if (!bucketIndexes.includes(targetGroupIndex)) {
    bucketIndexes.push(targetGroupIndex);
  }
});

return groups.map((group) => ({
  type: group.items.length > 1 ? 'cluster' : 'property',
  lat: group.latSum / group.items.length,
  lng: group.lngSum / group.items.length,
  items: group.items,
}));
};
  useLayoutEffect(() => {
    let mounted = true;
    let resizeObserver = null;
let resizeFrame = null;
let zoomListener = null;
let idleListener = null;
let dragStartListener = null;
let idleDebounceTimer = null;
const resizeTimers = [];
let resizeCustomerMap = () => {};

const clearMarkers = () => {
  const markers = Array.isArray(markersRef.current)
    ? markersRef.current
    : [];

  markers.forEach((marker) => {
    try {
      if (!marker) return;

      const getMap = marker.getMap;
      const setMap = marker.setMap;

      if (
        typeof getMap === 'function' &&
        typeof setMap === 'function' &&
        getMap.call(marker)
      ) {
        setMap.call(marker, null);
      }
    } catch (error) {
      console.warn('지도 마커 정리 오류 무시:', error);
    }
  });

  markersRef.current = [];
};

    loadNaverMapScript()
      .then(() => {
        if (!mounted || !mapElementRef.current || !window.naver?.maps) return;
        const naver = window.naver;
        const restoredMapState = restoredMapStateRef.current;
        const map = mapRef.current || new naver.maps.Map(mapElementRef.current, {
          center: new naver.maps.LatLng(
            Number(restoredMapState?.lat) || 36.1195,
            Number(restoredMapState?.lng) || 128.3906
          ),
          zoom: Number(restoredMapState?.zoom) || 12,
          minZoom: 10,
          maxZoom: 20,
          zoomControl: true,
          zoomControlOptions: { position: naver.maps.Position.TOP_RIGHT }
        });

        mapRef.current = map;

        resizeCustomerMap = () => {
          if (!mapElementRef.current) return;

           const maps = window.naver?.maps;
  if (!map || !maps?.Size || !maps?.Event || !maps?.LatLng) return;
          const width = mapElementRef.current.clientWidth;
          const height = mapElementRef.current.clientHeight;

          if (width > 0 && height > 0) {
           map.setSize(new maps.Size(width, height));
maps.Event.trigger(map, 'resize');
          }
        };

        resizeFrame = requestAnimationFrame(resizeCustomerMap);
        [300, 900, 1500, 2500].forEach((delay) => {
          resizeTimers.push(setTimeout(resizeCustomerMap, delay));
        });

        if (window.ResizeObserver) {
          resizeObserver = new ResizeObserver(resizeCustomerMap);
          resizeObserver.observe(mapElementRef.current);
        }

        window.addEventListener('resize', resizeCustomerMap);

        const boundsCache = new Map();
        const serverBoundsCache = new Map();
        const getBoundsKey = (bounds) => {
          const southWest = bounds?.getSW?.();
          const northEast = bounds?.getNE?.();
          if (!southWest || !northEast) return '';
          return [
            southWest.lat().toFixed(4),
            southWest.lng().toFixed(4),
            northEast.lat().toFixed(4),
            northEast.lng().toFixed(4),
            map.getZoom()
          ].join(':');
        };
        const getItemsInsideMap = () => {
          const bounds = map.getBounds?.();
          if (!bounds?.hasLatLng) return dedupeMapItems(markerItems);
          const cacheKey = getBoundsKey(bounds);
          if (cacheKey && boundsCache.has(cacheKey)) return boundsCache.get(cacheKey);
          const visibleItems = dedupeMapItems(markerItems.filter((item) =>
            bounds.hasLatLng(new naver.maps.LatLng(item.point.lat, item.point.lng))
          ));
          if (cacheKey) boundsCache.set(cacheKey, visibleItems);
          return visibleItems;
        };

        const getSettledMapItems = async () => {
          const localItems = getItemsInsideMap();
          if (!isSupabaseReady || properties.length < 100) return localItems;
          const bounds = map.getBounds?.();
          const southWest = bounds?.getSW?.();
          const northEast = bounds?.getNE?.();
          const cacheKey = `server:${getBoundsKey(bounds)}`;
          if (!southWest || !northEast || !cacheKey) return localItems;
          if (serverBoundsCache.has(cacheKey)) return serverBoundsCache.get(cacheKey);

          const request = supabase
            .from('properties')
            .select(PUBLIC_PROPERTY_COLUMNS)
            .eq('status', 'published')
            .eq('availability_status', 'active')
            .eq('review_state', 'approved')
            .eq('ad_visibility', '공개')
            .gte('latitude', southWest.lat())
            .lte('latitude', northEast.lat())
            .gte('longitude', southWest.lng())
            .lte('longitude', northEast.lng())
            .then(({ data, error: boundsError }) => {
              if (boundsError || !data) return localItems;
              return dedupeMapItems(
                toPublicProperties(data)
                  .filter(isPublicMapProperty)
                  .filter((property) => matchesCustomerFilters(property, keyword, category, filters, dealMode))
                  .map((property, index) => {
                    const point = getPropertyMapPoint(property, index);
                    return point ? { property, point, markerClass: getCustomerMarkerClass(property) } : null;
                  })
                  .filter(Boolean)
              );
            });
          serverBoundsCache.set(cacheKey, request);
          const result = await request;
          serverBoundsCache.set(cacheKey, result);
          return result;
        };

        const persistMapState = (items) => {
          const center = map.getCenter?.();
          if (!center) return;
          window.history.replaceState(
            {
              ...(window.history.state || {}),
              customerMap: {
                lat: center.lat(),
                lng: center.lng(),
                zoom: map.getZoom(),
                panelIds: dedupeMapItems(items).map((item) => item.property.id)
              }
            },
            '',
            window.location.href
          );
        };

        const updateMarkerHighlights = (propertyId) => {
          const activeId = String(propertyId || '');
          document.querySelectorAll('.customer-map-naver-marker[data-property-id]').forEach((element) => {
            element.classList.toggle('is-active', element.dataset.propertyId === activeId);
          });
        };

        const renderCustomerMarkers = (visibleItems = getItemsInsideMap()) => {
  clearMarkers();

  const zoom = map.getZoom();
  const groupedItems = groupMarkerItems(visibleItems, zoom);

  groupedItems.forEach((group) => {
    const isCluster = group.type === 'cluster';
    const firstItem = group.items[0];
    if (!firstItem && group.type !== 'cluster') return;

    const marker = new naver.maps.Marker({
      position: new naver.maps.LatLng(group.lat, group.lng),
      map,
      icon: isCluster
        ? {
          content: `
  <div class="customer-map-cluster-marker">
    <span>${group.displayCount ?? group.items.length}</span>
  </div>
`,
            size: new naver.maps.Size(44, 44),
            anchor: new naver.maps.Point(22, 22),
          }
        : {
            content: `
              <div class="customer-map-naver-marker ${firstItem.markerClass} ${String(selectedMapPropertyId) === String(firstItem.property.id) ? 'is-active' : ''}" data-property-id="${escapeHtml(firstItem.property.id)}">
                <span>${escapeHtml(
                  getMapMarkerLabel(firstItem.property)
                )}</span>
              </div>
            `,
            size: new naver.maps.Size(86, 40),
            anchor: new naver.maps.Point(43, 20),
          },
    });

   if (isCluster) {
  naver.maps.Event.addListener(marker, 'click', () => {
    const clusterItems = dedupeMapItems(group.items);
    setPanelItems(clusterItems);
    setSelectedClusterItems(clusterItems);
    clusterSelectionRef.current = clusterItems;
    clusterNavigationRef.current = true;
    setSelectedMapPropertyId(clusterItems[0]?.property?.id || '');
    setPanelCollapsed(false);
    setSheetExpanded(true);
    map.setCenter(new naver.maps.LatLng(group.lat, group.lng));
    if (map.getZoom() < 20) {
      map.setZoom(Math.min(map.getZoom() + 2, 20));
    } else {
      clusterNavigationRef.current = false;
      persistMapState(clusterItems);
    }

    if (!firstItem) return;
  });
} else {
  naver.maps.Event.addListener(marker, 'click', () => {
    clusterSelectionRef.current = [];
    setSelectedClusterItems([]);
    setPanelItems(getItemsInsideMap());
    setSelectedMapPropertyId(firstItem.property.id);
    setPanelCollapsed(false);
    setSheetExpanded(false);
    updateMarkerHighlights(firstItem.property.id);
  });
}

    markersRef.current.push(marker);
  });
};

renderCustomerMarkers();
setPanelItems(getItemsInsideMap());

zoomListener = naver.maps.Event.addListener(
  map,
  'zoom_changed',
  () => {
    if (clusterNavigationRef.current) {
      clusterNavigationRef.current = false;
    } else {
      clusterSelectionRef.current = [];
      setSelectedClusterItems([]);
    }
  }
);
idleListener = naver.maps.Event.addListener(map, 'idle', () => {
  clearTimeout(idleDebounceTimer);
  idleDebounceTimer = setTimeout(async () => {
    if (!mounted) return;
    const visibleItems = await getSettledMapItems();
    if (clusterSelectionRef.current.length) {
      setPanelItems(clusterSelectionRef.current);
      persistMapState(clusterSelectionRef.current);
      renderCustomerMarkers(visibleItems);
      return;
    }
    setPanelItems(visibleItems);
    setSelectedClusterItems([]);
    persistMapState(visibleItems);
    renderCustomerMarkers(visibleItems);
  }, 400);
});
dragStartListener = naver.maps.Event.addListener(map, 'dragstart', () => {
  clearTimeout(idleDebounceTimer);
  clusterSelectionRef.current = [];
  setSelectedClusterItems([]);
});
        
      })
      .catch(() => {});

 return () => {
  mounted = false;
  if (zoomListener && window.naver?.maps) {
    window.naver.maps.Event.removeListener(zoomListener);
  }
  if (idleListener && window.naver?.maps) {
    window.naver.maps.Event.removeListener(idleListener);
  }
  if (dragStartListener && window.naver?.maps) {
    window.naver.maps.Event.removeListener(dragStartListener);
  }

  if (resizeFrame) cancelAnimationFrame(resizeFrame);
  clearTimeout(idleDebounceTimer);
  resizeTimers.forEach((timer) => clearTimeout(timer));
  if (resizeObserver) resizeObserver.disconnect();
  window.removeEventListener('resize', resizeCustomerMap);
  clearMarkers();
};
}, [markerItems]);
  const handlePanelHighlight = React.useCallback((propertyId) => {
    setSelectedMapPropertyId(propertyId || '');
  }, []);
  const handlePanelOpen = React.useCallback((property) => {
    setSelectedMapPropertyId(property.id);
    onSelect(property);
  }, [onSelect]);
  const applyMapFilter = (key, value) => {
    if (key === 'category') setCategory(value);
    else if (key === 'dealMode') setDealMode(value);
    else setFilters((prev) => ({ ...prev, [key]: value }));
    setActiveTab('');
  };

  return (
    <section className={`customer-map-view ${panelCollapsed ? 'map-panel-collapsed' : ''}`} id="map-view">
      <div className="customer-map-canvas">
        <div ref={mapElementRef} className="customer-real-map map-area" />
        <div className="customer-map-topbar mobile-map-filter-panel">
          {/*<div className="map-search-inline">
            <span>⌕</span>
            <input value={keyword} onChange={(e) => setKeyword(e.target.value)} placeholder="인의동 원룸, 진평동 투룸, 옥계동 월세 검색" />
          </div>*/}
          <MapFilterDropdown label="전체" onClick={() => { setDealMode(DEAL_MODES.RENT); setCategory('전체'); setFilters(defaultFilters); }} />
          <MapFilterDropdown label="임대" active={dealMode === DEAL_MODES.RENT} onClick={() => applyMapFilter('dealMode', DEAL_MODES.RENT)} />
          <MapFilterDropdown label="매매" active={dealMode === DEAL_MODES.SALE} onClick={() => applyMapFilter('dealMode', DEAL_MODES.SALE)} />
          <MapFilterDropdown label="매물 종류" active={activeTab === 'type'} onClick={() => setActiveTab(activeTab === 'type' ? '' : 'type')} />
          <MapFilterDropdown label="거래 유형/가격" active={activeTab === 'trade'} onClick={() => setActiveTab(activeTab === 'trade' ? '' : 'trade')} />
          <MapFilterDropdown label="평형" active={activeTab === 'area'} onClick={() => setActiveTab(activeTab === 'area' ? '' : 'area')} />
          <MapFilterDropdown label="층수" active={activeTab === 'floor'} onClick={() => setActiveTab(activeTab === 'floor' ? '' : 'floor')} />
          <MapFilterDropdown label="사용승인일" active={activeTab === 'approval'} onClick={() => setActiveTab(activeTab === 'approval' ? '' : 'approval')} />
          <MapFilterDropdown label="기타 조건" active={activeTab === 'extra'} onClick={() => setActiveTab(activeTab === 'extra' ? '' : 'extra')} />
        </div>

        {activeTab && (
          <div className="map-filter-popover">
            {activeTab === 'type' && CUSTOMER_PROPERTY_TYPES.filter((item) => item !== '전체').map((item) => (
              <button key={item} type="button" onClick={() => applyMapFilter('category', item)}>{item}</button>
            ))}
            {activeTab === 'trade' && CUSTOMER_TRADE_TYPES.map((item) => (
              <button key={item} type="button" onClick={() => applyMapFilter('trade', item)}>{item}</button>
            ))}
            {activeTab === 'area' && ['전체', '20㎡ 이하', '20~40㎡', '40㎡ 이상'].map((item) => (
              <button key={item} type="button" onClick={() => applyMapFilter('area', item)}>{item}</button>
            ))}
            {activeTab === 'floor' && ['전체', '1층', '2층이상', '반지하', '옥탑'].map((item) => (
              <button key={item} type="button" onClick={() => applyMapFilter('floor', item)}>{item}</button>
            ))}
            {activeTab === 'approval' && ['전체', '5년 이내', '10년 이내', '15년 이내', '15년 이상'].map((item) => (
              <button key={item} type="button" onClick={() => applyMapFilter('approval', item)}>{item}</button>
            ))}
            {activeTab === 'extra' && ['관리비포함', '즉시입주', '주차가능', '풀옵션', '엘리베이터', 'LH 가능', '중기청 가능'].map((item) => (
              <button
                key={item}
                type="button"
                onClick={() => {
                  if (item === '관리비포함') applyMapFilter('maintenance', '관리비포함');
                  else if (item === '즉시입주') applyMapFilter('moveIn', '즉시입주');
                  else if (item === '주차가능') applyMapFilter('parking', '가능');
                  else setFilters((prev) => ({ ...prev, optionTags: [...new Set([...(prev.optionTags || []), item])] }));
                  setActiveTab('');
                }}
              >
                {item}
              </button>
            ))}
          </div>
        )}

      </div>

      <MapPropertyPanel
        items={panelItems}
        selectedId={selectedMapPropertyId}
        collapsed={panelCollapsed}
        setCollapsed={setPanelCollapsed}
        sheetExpanded={sheetExpanded}
        setSheetExpanded={setSheetExpanded}
        clusterMode={selectedClusterItems.length > 0}
        onHighlight={handlePanelHighlight}
        onOpen={handlePanelOpen}
      />
    </section>
  );
}

function MapFilterDropdown({ label, active, onClick }) {
  return (
    <button type="button" className={`map-filter-button ${active ? 'active' : ''}`} onClick={onClick}>
      {label}
    </button>
  );
}

/*function MapPropertyPanel({ property }) {
  if (!property) {
    return <aside className="map-property-panel empty-box">지도에서 매물을 선택하세요.</aside>;
  }

  const photos = toTextList(property.photos);
  const cover = photos[0] || 'https://images.unsplash.com/photo-1564013799919-ab600027ffc6?auto=format&fit=crop&w=1000&q=80';
  const isSale = property.category?.includes('매매') || property.trade_type === '매매';
  const inquiryBody = encodeURIComponent(buildInquiryMessage(property));
  const photoCount = photos.length;

  const primarySalePrice = isSale ? getSaleCardPrimaryPrice(property) : null;

  return (
    <aside className="map-property-panel">
      <div className="map-panel-scroll">
        <div className="map-panel-photo">
          <img src={cover} alt={property.title || '매물 대표사진'} />
          <span>사진 {photoCount || 1}</span>
        </div>
        <div className="badge-line">
          <BadgeList property={property} />
          <span>{property.category || '매물'}</span>
          <span>{property.trade_type || '거래형태 확인'}</span>
        </div>
        <h2>{isSale ? `${primarySalePrice.label} ${formatAmount(primarySalePrice.value)}` : `보증금 ${formatAmount(property.deposit)} / 월세 ${formatAmount(property.rent)}`}</h2>
        <p className="map-panel-address">{shortAddress(property.address)}</p>
        <div className="map-panel-facts">
          <span>{formatMaintenanceFee(property.maintenance_fee)}</span>
          <span>전용 {property.area || '확인'}</span>
          <span>{property.room_bath || '방/욕실 확인'}</span>
          <span>{getPublicFloorInfo(property.floor_info) || '층수 확인'}</span>
          {property.category?.includes('상가') && <span>권리금 상담 확인</span>}
        </div>
        <p className="lead-text">{property.summary || '상담 시 조건을 빠르게 안내드립니다.'}</p>
        <TextLines value={property.description} fallback="사진과 조건을 확인하시고 전화 또는 문자로 문의주시면 현장 상황과 입주 가능 여부를 안내드립니다." />
        <div className="map-panel-meta">
          <span>등록일 {property.created_at ? new Date(property.created_at).toLocaleDateString('ko-KR') : '확인 중'}</span>
          <span>관심 {property.is_featured ? '추천 매물' : '상담 가능'}</span>
        </div>
      </div>
      <div className="map-panel-actions">
        <a href={`tel:${OFFICE.phone}`}>전화문의</a>
        <a href={`sms:${OFFICE.phone}?body=${inquiryBody}`}>문자문의</a>
      </div>
    </aside>
  );
}
*/
function CategoryStrip({ categories, category, setCategory }) {
  return (
    <section className="category-strip">
      {categories.map((name) => (
        <button key={name} className={category === name ? 'active' : ''} onClick={() => setCategory(name)}>
          {name}
        </button>
      ))}
    </section>
  );
}
function FilterBar({ filters, setFilters, onReset }) {
  const update = (key, value) => {
    setFilters((prev) => ({
      ...prev,
      [key]: value
    }));
  };

  return (
    <div className="filter-strip">
     <select value={filters.trade} onChange={(e) => update('trade', e.target.value)}>
  <option value="전체">거래형태</option>
  <option value="월세">월세</option>
  <option value="반전세">반전세</option>
  <option value="전세">전세</option>
  <option value="매매">매매</option>
       <option value="매매">매매</option>
</select>

      <select value={filters.room} onChange={(e) => update('room', e.target.value)}>
        <option value="전체">방크기</option>
        <option value="원룸">원룸</option>
        <option value="미니투룸">미니투룸</option>
        <option value="투룸">투룸</option>
        <option value="쓰리룸">쓰리룸</option>
      </select>

      <select value={filters.approval} onChange={(e) => update('approval', e.target.value)}>
        <option value="전체">사용승인일</option>
        <option value="5년 이내">5년 이내</option>
        <option value="10년 이내">10년 이내</option>
        <option value="15년 이내">15년 이내</option>
        <option value="15년 이상">15년 이상</option>
      </select>

      <select value={filters.floor} onChange={(e) => update('floor', e.target.value)}>
        <option value="전체">층수</option>
        <option value="1층">1층</option>
        <option value="2층이상">2층이상</option>
        <option value="반지하">반지하</option>
        <option value="옥탑">옥탑</option>
      </select>

     <select value={filters.extra} onChange={(e) => update('extra', e.target.value)}>
  <option value="전체">추가필터</option>
  <option value="관리비 포함">관리비 포함</option>
  <option value="즉시입주">즉시입주</option>
  <option value="리모델링">리모델링</option>
  <option value="풀옵션">풀옵션</option>
  <option value="주차 가능">주차 가능</option>
  <option value="엘리베이터">엘리베이터</option>
  <option value="복층">복층</option>
</select>

      <button type="button" onClick={onReset} className="reset-filter-btn">
        초기화
      </button>
    </div>
  );
}

function CustomerListingSection({
  properties,
  selected,
  currentPage,
  setCurrentPage,
  dealMode,
  setDealMode,
  category,
  setCategory,
  keyword,
  setKeyword,
  filters,
  setFilters,
  filterSheetOpen,
  setFilterSheetOpen,
  onSelect,
  isManagementMode = false,
  isOwnerAdmin = false,
  onEditProperty,
  onHoldProperty,
  onDeleteProperty
}) {
  const didMountPageResetRef = useRef(false);
  const hasActiveSearch =
    Boolean(String(keyword || '').trim()) ||
    category !== '전체' ||
    Object.values(filters || {}).some((value) => {
      if (Array.isArray(value)) return value.length > 0;
      if (typeof value === 'boolean') return value;
      return Boolean(value && value !== '전체');
    });

  const pageSize = hasActiveSearch ? 6 : 4;
  const totalPages = Math.max(1, Math.ceil(properties.length / pageSize));
  const safePage = Math.min(currentPage, totalPages);

  const visibleProperties = properties.slice(
    (safePage - 1) * pageSize,
    safePage * pageSize
  );

  useEffect(() => {
  if (!didMountPageResetRef.current) {
    didMountPageResetRef.current = true;
    return;
  }

  setCurrentPage(1);
}, [dealMode, keyword, category, filters]);

  const resetAll = () => {
    setDealMode(DEAL_MODES.RENT);
    setCategory('전체');
    setFilters(defaultFilters);
    setKeyword('');
  };

  const applyPopularKeyword = (nextKeyword) => {
    const preset = getPopularKeywordPreset(nextKeyword);
    if (preset.dealMode) setDealMode(preset.dealMode);
    if (preset.category) setCategory(preset.category);
    setFilters((prev) => ({ ...prev, ...defaultFilters, ...(preset.filters || {}) }));
    setKeyword(preset.keyword ?? nextKeyword);
    const target = document.getElementById('properties');
    if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const switchDealMode = (nextMode) => {
    setDealMode(nextMode);
    setCategory('전체');
    setFilters({ ...defaultFilters, trade: nextMode === DEAL_MODES.SALE ? '매매' : '전체' });
  };

  return (
    <section className="customer-market-section" id="properties">
      <div className="customer-market-head">
        <div>
          <p className="eyebrow">KhAN PROPERTY PLATFORM</p>
          <h2>구미·칠곡 원룸·투룸·다가구 매물</h2>
          <p className="muted">검색, 필터, 지도 보기까지 한 화면에서 빠르게 확인하세요.</p>
        </div>
        <a className="map-view-button" href="#map-view">지도에서 가까운 방 찾기</a>
      </div>

      <div className="customer-search-panel">
        <div className="deal-mode-toggle" aria-label="거래 목적 선택">
          <button type="button" className={dealMode === DEAL_MODES.RENT ? 'active' : ''} onClick={() => switchDealMode(DEAL_MODES.RENT)}>
            방 찾기 / 임대
          </button>
          <button type="button" className={dealMode === DEAL_MODES.SALE ? 'active' : ''} onClick={() => switchDealMode(DEAL_MODES.SALE)}>
            건물 매매 / 투자
          </button>
        </div>
        <div className="customer-search-box">
          <span>⌕</span>
          <input
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder="인의동 원룸, 진평동 투룸, 옥계동 월세 검색"
          />
          <button type="button" className="mobile-filter-open" onClick={() => setFilterSheetOpen(true)}>필터</button>
        </div>

      </div>

      <div className="customer-market-layout">
        <aside className="customer-filter-sidebar">
          <CustomerFilterControls
            category={category}
            setCategory={setCategory}
            filters={filters}
            setFilters={setFilters}
            onReset={resetAll}
          />
        </aside>

        <div className="customer-results-panel">
          <div className="customer-results-top">
            <strong>{getResultLabel(dealMode, keyword, category, properties.length)}</strong>
            <span>
  {properties.length}개 매물 · {safePage}/{totalPages}페이지
</span>
          </div>
          <div className="customer-property-grid">
           {visibleProperties.map((property, index) => (
             <PropertyListItem
  key={property.id}
  property={property}
               index={index}
  active={selected?.id === property.id}
onClick={() => onSelect(property)}
  isManagementMode={isManagementMode}
  isOwnerAdmin={isOwnerAdmin}
  onEdit={onEditProperty}
  onHold={onHoldProperty}
  onDelete={onDeleteProperty}
/>
            ))}
            {properties.length > pageSize && (
  <div className="customer-pagination">
    <button
      type="button"
      disabled={safePage <= 1}
      onClick={() =>
        setCurrentPage((page) => Math.max(1, page - 1))
      }
    >
      ← 이전
    </button>

    <strong>
      {safePage} / {totalPages}
    </strong>

    <button
      type="button"
      disabled={safePage >= totalPages}
      onClick={() =>
        setCurrentPage((page) =>
          Math.min(totalPages, page + 1)
        )
      }
    >
      다음 →
    </button>
  </div>
)}
            {!properties.length && (
              <div className="empty-box">
                {dealMode === DEAL_MODES.SALE
                  ? '조건에 맞는 매매 매물이 없습니다. 다른 지역이나 유형을 선택해보세요.'
                  : '조건에 맞는 임대 매물이 없습니다. 다른 지역이나 유형을 선택해보세요.'}
              </div>
            )}
          </div>
        </div>
      </div>

      {filterSheetOpen && (
        <div className="filter-sheet-backdrop" onClick={() => setFilterSheetOpen(false)}>
          <div className="filter-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="filter-sheet-head">
              <strong>상세 필터</strong>
              <button type="button" onClick={() => setFilterSheetOpen(false)}>닫기</button>
            </div>
            <CustomerFilterControls
              category={category}
              setCategory={setCategory}
              filters={filters}
              setFilters={setFilters}
              onReset={resetAll}
            />
          </div>
        </div>
      )}
    </section>
  );
}

function CustomerFilterControls({ category, setCategory, filters, setFilters, onReset, compact = false }) {
  const updateFilter = (key, value) => {
    setFilters((prev) => ({ ...prev, [key]: value }));
  };

  const toggleOption = (option) => {
    setFilters((prev) => {
      const current = Array.isArray(prev.optionTags) ? prev.optionTags : [];
      const next = current.includes(option)
        ? current.filter((item) => item !== option)
        : [...current, option];
      return { ...prev, optionTags: next };
    });
  };

  const optionTags = Array.isArray(filters.optionTags) ? filters.optionTags : [];

  return (
    <div className={`customer-filter-controls ${compact ? 'compact' : ''}`}>
      <FilterChipGroup label="매물 종류" value={category} options={CUSTOMER_PROPERTY_TYPES} onChange={setCategory} />
      <FilterChipGroup label="거래 형태" value={filters.trade} options={['전체', ...CUSTOMER_TRADE_TYPES]} onChange={(value) => updateFilter('trade', value)} />
      <FilterChipGroup label="관리비" value={filters.maintenance} options={['전체', '관리비포함', '관리비별도']} onChange={(value) => updateFilter('maintenance', value)} />
      <FilterChipGroup label="입주 가능일" value={filters.moveIn} options={['전체', '즉시입주', '협의가능']} onChange={(value) => updateFilter('moveIn', value)} />
      <FilterChipGroup label="주차" value={filters.parking} options={['전체', '가능', '불가능', '확인필요']} onChange={(value) => updateFilter('parking', value)} />

      <div className="customer-filter-block">
        <h3>옵션</h3>
        <div className="filter-chip-wrap">
          {CUSTOMER_OPTION_FILTERS.map((option) => (
            <button
              key={option}
              type="button"
              className={optionTags.includes(option) ? 'active' : ''}
              onClick={() => toggleOption(option)}
            >
              {option}
            </button>
          ))}
        </div>
      </div>

      <div className="customer-filter-block">
        <h3>가격 조건</h3>
        <PriceRange label="보증금" min={filters.depositMin} max={filters.depositMax} onMin={(value) => updateFilter('depositMin', value)} onMax={(value) => updateFilter('depositMax', value)} />
        <PriceRange label="월세" min={filters.rentMin} max={filters.rentMax} onMin={(value) => updateFilter('rentMin', value)} onMax={(value) => updateFilter('rentMax', value)} />
        <PriceRange label="매매가" min={filters.saleMin} max={filters.saleMax} onMin={(value) => updateFilter('saleMin', value)} onMax={(value) => updateFilter('saleMax', value)} />
      </div>

      <div className="customer-filter-actions">
        <button type="button" onClick={onReset}>필터 초기화</button>
      </div>
    </div>
  );
}

function FilterChipGroup({ label, value, options, onChange }) {
  return (
    <div className="customer-filter-block">
      <h3>{label}</h3>
      <div className="filter-chip-wrap">
        {options.map((option) => (
          <button key={option} type="button" className={value === option ? 'active' : ''} onClick={() => onChange(option)}>
            {option}
          </button>
        ))}
      </div>
    </div>
  );
}

function PriceRange({ label, min, max, onMin, onMax }) {
  return (
    <div className="price-range-row">
      <span>{label}</span>
      <input value={min || ''} onChange={(e) => onMin(e.target.value)} inputMode="numeric" placeholder="최소" />
      <input value={max || ''} onChange={(e) => onMax(e.target.value)} inputMode="numeric" placeholder="최대" />
    </div>
  );
}

function SetupNotice() {
  return (
    <div className="notice warning">
      <strong>Supabase 연결 전 미리보기 상태입니다.</strong>
      <span>Vercel 환경변수 VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY를 넣으면 실제 DB 매물로 전환됩니다.</span>
    </div>
  );
}

function ErrorNotice({ message }) {
  return (
    <div className="notice error">
      <strong>DB 연결 확인 필요</strong>
      <span>{message}</span>
    </div>
  );
}
function PropertyListItem({ property, index = 0, active, onClick, isManagementMode = false, isOwnerAdmin = false, onEdit, onHold, onDelete }) {
  const photos = getCleanPropertyPhotos(property);
  const isQuickWithoutPhoto = property.listing_type === 'quick' && photos.length === 0;
  const cover =
   photos.find(Boolean) ||
    'https://images.unsplash.com/photo-1564013799919-ab600027ffc6?auto=format&fit=crop&w=1200&q=80';

  const isSale =
    property.category?.includes('매매') ||
    property.trade_type === '매매';

  const formatMoney = (value) => {
    if (!value) return '-';

    const raw = String(value).trim();

    if (raw.includes('억')) {
      return raw;
    }

    const cleaned = raw
      .replaceAll(',', '')
      .replaceAll('만원', '')
      .replaceAll('원', '')
      .replaceAll('약', '')
      .trim();

    const num = Number(cleaned);

    if (Number.isNaN(num)) return raw;

    if (num >= 10000) {
      const eok = Math.floor(num / 10000);
      const man = num % 10000;

      if (man === 0) {
        return `${eok}억원`;
      }

      return `${eok}억 ${man.toLocaleString()}만원`;
    }

    return `${num.toLocaleString()}만원`;
  };

  const investment =
    property.investment_price ||
    property.investment_amount ||
    property.acquisition_price ||
    property.takeover_price ||
    property.takeover_amount ||
    property.real_investment ||
    property.actual_investment ||
    property.purchase_fund ||
    property.invest_price ||
    property.required_cash ||
    property.takeover_amount_text;

  const netIncome =
    property.monthly_net_income ||
    property.net_monthly_income ||
    property.net_profit ||
    property.monthly_profit ||
    property.net_income ||
    property.monthly_surplus ||
    property.net_monthly_profit;
  const inquiryBody = encodeURIComponent(buildInquiryMessage(property));
  const moveInText = String(property.move_in || '').includes('즉시') ? '즉시입주' : (property.move_in || '입주 협의');
  const maintenanceText = formatMaintenanceFee(property.maintenance_fee);
  const regionText = shortAddress(property.address);
  const primarySalePrice = isSale ? getSaleCardPrimaryPrice(property) : null;
const tradeText = String(property.trade_type || '거래형태 확인');
const categoryText = String(property.category || '매물');
const cleanCategoryText = categoryText.endsWith(tradeText)
  ? categoryText.slice(0, -tradeText.length).trim()
  : categoryText;
  return (
   <article
  className={`property-list-item customer-property-card ${active ? 'active' : ''}`}
  data-listing-id={property.id}
>
      <button type="button" className="property-card-main" onClick={onClick}>
        <div className="list-thumb">
         {isQuickWithoutPhoto ? <PhotoPreparingPlaceholder compact /> : <img
  src={cover}
  alt={property.title}
  loading={index < 6 ? 'eager' : 'lazy'}
  decoding="async"
/>}
          <BadgeList property={property} />
        </div>
   <div className="list-info mobile-card-text">
 <div className="customer-card-first-line">
  <p className="customer-card-region">{regionText}</p>

 <div className="customer-card-inline-badges">
    {getPublicPropertyNumber(property) && (
      <span>매물번호 {getPublicPropertyNumber(property)}</span>
    )}
    <span>{cleanCategoryText}</span>
    <span>{tradeText}</span>
  </div>
</div>
        {isSale ? (
          <div className="list-price">
            <b>
              {primarySalePrice.label} {formatMoney(primarySalePrice.value)}
            </b>

            {primarySalePrice.saleDisplay.totalRent && (
              <em>월세수입 {formatMoney(primarySalePrice.saleDisplay.totalRent)}</em>
            )}
            {primarySalePrice.saleDisplay.netProfit && (
              <em>월순수익 {formatMoney(primarySalePrice.saleDisplay.netProfit)}</em>
            )}
            {primarySalePrice.saleDisplay.salePrice && <em>매매가 {formatMoney(primarySalePrice.saleDisplay.salePrice)}</em>}
          </div>
        ) : (
          <div className="list-price rental-price-line">
  <b>
    보증금 {formatMoney(property.deposit)} / 월세 {formatMoney(property.rent)}
  </b>

  <span className="maintenance-inline">
    · {maintenanceText}
  </span>
</div>
        )}

          <p className="customer-card-summary">{property.summary || '조건 확인 후 빠르게 안내드립니다.'}</p>

          <div className="mini-facts mobile-card-extra-info">
            <span>{maintenanceText}</span>
            <span>{moveInText}</span>
        </div>
        </div>
      </button>
      <div className="property-card-actions">
  {isManagementMode ? (
    <>
      <button type="button" onClick={(e) => { e.stopPropagation(); onEdit?.(property); }}>
        수정
      </button>
      <button type="button" onClick={(e) => { e.stopPropagation(); onHold?.(property); }}>
        보류
      </button>
      {isOwnerAdmin && (
        <button type="button" onClick={(e) => { e.stopPropagation(); onDelete?.(property); }}>
          삭제
        </button>
      )}
    </>
  ) : (
<>
  <a href={`tel:${OFFICE.phone}`}>전화</a>
  <a href={`sms:${OFFICE.phone}?body=${inquiryBody}`}>문자</a>
</>
  )}
</div>
    </article>
  );
}

function PropertyDetail({ property: inputProperty, allProperties = [], onSelect }) {
  const [photoCaptionOpen, setPhotoCaptionOpen] = useState(false);
  const [activePhoto, setActivePhoto] = useState(0);
  const touchStartXRef = useRef(null);

  useEffect(() => {
    setActivePhoto(0);
  }, [inputProperty?.id]);

  if (!inputProperty) {
    return <section id="property-detail" className="detail-empty empty-box">매물을 선택하세요.</section>;
  }

  const photos = getCleanPropertyPhotos(inputProperty);
  const isQuickWithoutPhoto = inputProperty.listing_type === 'quick' && photos.length === 0;
  const convenience = toTextList(inputProperty.convenience);
  const safety = toTextList(inputProperty.safety);
  const education = toTextList(inputProperty.education);
  const badges = toTextList(inputProperty.badges);
  const safeProperty = { ...inputProperty, photos, convenience, safety, education, badges };
  const mainPhoto = photos[activePhoto] || 'https://images.unsplash.com/photo-1564013799919-ab600027ffc6?auto=format&fit=crop&w=1600&q=80';
  const showPreviousPhoto = () => {
    if (photos.length < 2) return;
    setActivePhoto((prev) => (prev - 1 + photos.length) % photos.length);
  };
  const showNextPhoto = () => {
    if (photos.length < 2) return;
    setActivePhoto((prev) => (prev + 1) % photos.length);
  };
  const handleGalleryTouchStart = (event) => {
    touchStartXRef.current = event.touches[0]?.clientX ?? null;
  };
  const handleGalleryTouchEnd = (event) => {
    const startX = touchStartXRef.current;
    const endX = event.changedTouches[0]?.clientX;
    touchStartXRef.current = null;
    if (startX === null || endX === undefined || Math.abs(startX - endX) < 40) return;
    if (startX > endX) showNextPhoto();
    else showPreviousPhoto();
  };
  const inquiryBody = encodeURIComponent(buildInquiryMessage(safeProperty));
  const related = allProperties.map(normalizePropertyRecord).filter((item) => item.id !== safeProperty.id).slice(0, 4);
  const hasMap = Boolean(safeProperty.map_image || safeProperty.map_link);
  const handleDetailTabClick = (event, targetId) => {
    if (window.innerWidth > 768) return;

    event.preventDefault();
    const target = document.getElementById(targetId);
    if (!target) return;
    if (target.tagName === 'DETAILS') target.open = true;
    target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
const property = safeProperty;
const legalDisclosure = publicLegalDisclosures(property);
const isSaleProperty = property.category?.includes('매매') || property.trade_type === '매매';
const primarySummaryPrice = isSaleProperty
  ? (() => {
      const saleCardPrice = getSaleCardPrimaryPrice(property);

      if (saleCardPrice.label !== '매매가') {
        return saleCardPrice;
      }

      const fallbackInvestment =
        property.investment ||
        property.purchase_fund ||
        property.invest_price ||
        property.takeover_amount_text;

      return fallbackInvestment
        ? {
            label: '투자금',
            value: fallbackInvestment,
            saleDisplay: saleCardPrice.saleDisplay
          }
        : saleCardPrice;
    })()
  : null;
const maintenanceInfo = getMaintenanceInfo(property.maintenance_fee);
const publicMaintenanceItems = linesToArray(property.maintenance_includes).length
  ? linesToArray(property.maintenance_includes)
  : maintenanceInfo.includedItems;
const locationLines = linesToArray(property.location_description).length
  ? linesToArray(property.location_description)
  : education;
const heatingText = convenience
  .map((item) => String(item || ''))
  .find((item) => item.startsWith('난방:'))
  ?.replace('난방:', '')
  .trim();
const saleHighlightRows = isSaleProperty
  ? [
      ['인수가', getSaleDisplay(property).investment || property.acquisition_price || property.takeover_price || property.takeover_amount_text],
      ['월세수입', getSaleDisplay(property).totalRent],
      ['월순수익', getSaleDisplay(property).netProfit],
      ['매매가', getSaleDisplay(property).salePrice],
    ].filter(([, value]) => value)
  : [];

const infoRows = isSaleProperty
  ? [
      ['소재지', property.address || '계약 전 확인'],
      ['거래유형', property.trade_type || '매매'],
      ['매물종류', property.main_use ? `${property.main_use} (${property.category || property.main_use})` : property.category || '계약 전 확인'],

      ['매매가', normalizeManwon(property.sale_price || property.deposit) || '계약 전 확인'],
      ['융자금', property.loan_amount || '계약 전 확인'],
      ['보증금 총액', property.total_deposit || '계약 전 확인'],
      ['실인수가', property.acquisition_price || '계약 전 확인'],
      ['총월세', property.total_monthly_rent || property.rent || '계약 전 확인'],
      ['월이자', property.monthly_interest || '계약 전 확인'],
      ['월순수익', property.net_profit || '계약 전 확인'],
      ['수익률', property.return_rate || '계약 전 확인'],

      ['면적', property.area || '계약 전 확인'],
      ['대지면적', property.land_area || '계약 전 확인'],
      ['연면적', property.building_area || '계약 전 확인'],
      ['총층', getPublicFloorInfo(property.floor_info) || '계약 전 확인'],
      ['방향', recordedAdDirection(property) || '계약 전 확인'],
      ['세대현황', property.room_bath || '계약 전 확인'],
      ['총 세대수', property.total_units || '계약 전 확인'],
      ['임대중 세대수', property.rented_units || '계약 전 확인'],
      ['공실 수', property.vacant_units || '계약 전 확인'],
      ['주차', property.parking || '계약 전 확인'],
      ...(recordedAdValue(heatingText) ? [['난방', heatingText]] : []),
      ...(recordedAdValue(property.elevator) ? [['엘리베이터', property.elevator]] : []),
      ['사용승인일', property.approval_date || '계약 전 확인'],
      ...(recordedAdValue(property.structure) ? [['구조', property.structure]] : []),
    ]
  : [
      ['소재지', property.address || '계약 전 확인'],
      ['거래유형', property.trade_type || '계약 전 확인'],
      ['매물종류', property.main_use ? `${property.main_use} (${property.category || property.main_use})` : property.category || '계약 전 확인'],
      ['보증금', recordedAdValue(property.deposit) ? normalizeManwon(property.deposit) : '계약 전 확인'],
      ...(property.trade_type === '전세' ? [] : [['월세', recordedAdValue(property.rent) ? normalizeManwon(property.rent) : '계약 전 확인']]),
      ['관리비', maintenanceInfo.display || '계약 전 확인'],
      ...(maintenanceInfo.includedItems.length ? [['관리비 포함 항목', maintenanceInfo.includedItems.join(', ')]] : []),
      ['전용면적', recordedAdArea(property) || '계약 전 확인'],
      ['층수', getPublicFloorInfo(property.floor_info) || '계약 전 확인'],
      ...(legalDisclosure.rows.filter(([label, value]) => label === '총층수' && value !== '확인 필요')),
      ['방/욕실', property.room_bath || '계약 전 확인'],
      ['방향', recordedAdDirection(property) || '계약 전 확인'],
      ['주차', property.parking || '계약 전 확인'],
      ...(recordedAdValue(heatingText) ? [['난방', heatingText]] : []),
      ...(recordedAdValue(property.elevator) ? [['엘리베이터', property.elevator]] : []),
      ['입주가능일', property.move_in || '계약 전 확인'],
      ['사용승인일', property.approval_date || '계약 전 확인'],
      ...(recordedAdValue(property.structure) ? [['구조', property.structure]] : []),
    ];
  return (
    <section id="property-detail" className="detail-platform">
      <nav className="detail-tabs">
        <a href="#detail-gallery" onClick={(event) => handleDetailTabClick(event, 'detail-gallery')}>사진</a>
        <a href="#detail-info" onClick={(event) => handleDetailTabClick(event, 'detail-info')}>매물 정보</a>
        <a href="#detail-desc" onClick={(event) => handleDetailTabClick(event, 'detail-desc')}>매물 설명</a>
        <a href="#detail-options" onClick={(event) => handleDetailTabClick(event, 'detail-options')}>옵션 정보</a>
        {hasMap && <a href="#detail-location" onClick={(event) => handleDetailTabClick(event, 'detail-location')}>위치</a>}
        <a href="#detail-related" onClick={(event) => handleDetailTabClick(event, 'detail-related')}>다른 매물</a>
      </nav>

      <div className="detail-body-layout">
        <article className="detail-main">
          <section id="detail-gallery" className="gallery-card">
            <div
              className="gallery-main"
              onTouchStart={handleGalleryTouchStart}
              onTouchEnd={handleGalleryTouchEnd}
            >
              {isQuickWithoutPhoto ? <PhotoPreparingPlaceholder /> : <img src={mainPhoto} alt={`${property.title} 대표사진`} />}
              <div className="gallery-photo-watermark">
                <span>매물번호 {getPublicPropertyNumber(property)} · {OFFICE.name}</span>
                <span>☎ {OFFICE.phone}</span>
              </div>
              {photos.length > 1 && <div className="photo-count">{activePhoto + 1} / {photos.length}</div>}
              {photos.length > 1 && (
                <>
                  <button type="button" className="gallery-arrow left" onClick={showPreviousPhoto}>‹</button>
                  <button type="button" className="gallery-arrow right" onClick={showNextPhoto}>›</button>
                </>
              )}
            </div>
            {photos.length > 1 && (
              <div className="thumb-row">
                {photos.map((src, index) => (
                  <button key={`${src}-${index}`} className={activePhoto === index ? 'active' : ''} onClick={() => setActivePhoto(index)}>
                    <img src={src} alt={`${property.title} 썸네일 ${index + 1}`} />
                  </button>
                ))}
              </div>
            )}
          </section>

          <section className="content-card public-summary-card">
            <p className="section-eyebrow">PRICE</p>
            <h2>{isSaleProperty ? `${primarySummaryPrice.label} ${formatAmount(primarySummaryPrice.value)}` : `보증금 ${formatAmount(property.deposit)} / 월세 ${formatAmount(property.rent)}`}</h2>
            {property.maintenance_fee && <p>{formatMaintenanceFee(property.maintenance_fee)}</p>}
            <p className="side-address">📍 {property.address || '위치 계약 전 확인'}</p>
            <p className="lead-text">{property.summary || '가격, 위치, 입주조건을 확인 후 안내드리는 매물입니다.'}</p>
            {saleHighlightRows.length > 0 && (
              <div className="sale-highlight-grid">
                {saleHighlightRows.map(([label, value]) => (
                  <div key={label} className="sale-highlight-card">
                    <span>{label}</span>
                    <strong>{formatAmount(value)}</strong>
                  </div>
                ))}
              </div>
            )}
          </section>

          <details id="detail-info" className="content-card mobile-info-accordion">
  <summary className="mobile-info-summary">
    <span>기본 조건표</span>
    <span className="mobile-info-badge">실사진 · 직접 확인 매물</span>
    <span className="mobile-info-arrow">⌄</span>
  </summary>

  <div className="mobile-info-content">
              {infoRows.map(([label, value]) => (
                <div key={label} className="info-row">
                  <span>{label}</span>
                  <strong>{value}</strong>
                </div>
              ))}
            </div>
</details>

 <details
  id="detail-desc"
  className="content-card mobile-section-accordion"
>
  <summary className="mobile-section-summary">
    <span>상세 설명</span>
    <span className="mobile-section-arrow">⌄</span>
  </summary>

  <div className="mobile-section-content">
            <p>{property.description || '사진과 조건을 확인하시고 전화 또는 문자로 문의주시면 현장 상황과 입주 가능 여부를 바로 안내드리겠습니다.'}</p>
            {property.recommended_for && (
              <div className="check-points">
                <strong>추천 대상</strong>
                <TextLines value={property.recommended_for} />
              </div>
            )}
            {(property.investment_point || property.risk_note) && (
              <div className="check-points">
                {property.investment_point && (
                  <>
                    <strong>투자 포인트</strong>
                    <p>{property.investment_point}</p>
                  </>
                )}
                {property.risk_note && (
                  <>
                    <strong>참고/주의사항</strong>
                    <p>{property.risk_note}</p>
                  </>
                )}
              </div>
            )}
            <div className="check-points">
              <strong>Check Point</strong>
              <ul>
                <li>실사진 기준으로 상태를 확인하고 안내드립니다.</li>
                <li>보증금, 월세, 관리비 조건은 계약 전 최종 확인합니다.</li>
                <li>출퇴근 동선과 생활권을 함께 비교해드립니다.</li>
              </ul>
            </div>
  </div>
</details>

          <details
  id="detail-options"
  className="content-card mobile-section-accordion"
>
  <summary className="mobile-section-summary">
    <span>옵션</span>
    <span className="mobile-section-arrow">⌄</span>
  </summary>

  <div className="mobile-section-content">
    <IconGrid
      items={property.convenience}
      fallback={['에어컨', '세탁기', '냉장고', '인터넷']}
    />
  </div>
</details>

         <details className="content-card mobile-section-accordion detail-maintenance-section">
  <summary className="mobile-section-summary">
    <span>관리비 포함 항목</span>
    <span className="mobile-section-arrow">⌄</span>
  </summary>

  <div className="mobile-section-content">
    <TagList items={publicMaintenanceItems} />
  </div>
</details>

  <details className="content-card mobile-section-accordion detail-life-section">
  <summary className="mobile-section-summary">
    <span>위치·생활권</span>
    <span className="mobile-section-arrow">⌄</span>
  </summary>

  <div className="mobile-section-content">
    <TextLines
      value={property.location_description}
      fallback="정확한 위치와 생활권은 상담 시 안내드립니다."
    />

    <div className="sub-grid-block">
      <div>
        <h3>안전시설</h3>
        <TagList items={property.safety} />
      </div>

      <div>
        <h3>생활권</h3>
        <TagList items={locationLines} />
      </div>
    </div>
  </div>
</details>
<section className="content-card photo-caption-section">
  <button
    type="button"
    className="photo-caption-toggle"
    onClick={() => setPhotoCaptionOpen((open) => !open)}
  >
    <span>사진별 설명</span>
    <span>{photoCaptionOpen ? '접기 ▲' : '펼치기 ▼'}</span>
  </button>

  {photoCaptionOpen && (
    <div className="photo-caption-content">
      <PhotoCaptionList
        photos={photos}
        captions={property.photo_captions}
      />

      {!linesToArray(property.photo_captions).length && (
        <p className="muted">
          사진별 설명은 상담 시 추가로 안내드립니다.
        </p>
      )}
    </div>
  )}
</section>
          {hasMap && (
            <section id="detail-location" className="content-card">
              <h2>위치 및 주변시설</h2>
              {property.map_image && <img className="map-image" src={property.map_image} alt="매물 위치 지도" />}
              {property.map_link && <a className="map-link" href={property.map_link} target="_blank" rel="noreferrer">지도 바로가기</a>}
</section>
)}

          <section className="content-card detail-contact-section">
            <h2>문의</h2>
            <div className="side-actions">
              <a className="primary-btn" href={`tel:${OFFICE.phone}`}>전화상담</a>
              <a className="secondary-btn" href={`sms:${OFFICE.phone}?body=${inquiryBody}`}>문자문의</a>
              <button className="secondary-btn" type="button" onClick={() => openAiConsultation(property.id)}>이 매물 AI에게 문의</button>
            </div>
          </section>
          
          <section id="detail-related" className="content-card">
           {/*} <section className="detail-map-section">
  <div className="detail-map-head">
    <div>
      <p className="section-eyebrow">LOCATION</p>
      <h2>매물 위치 안내</h2>
      <p>정확한 위치는 상담 시 안내드리며, 생활권과 주변 환경을 함께 확인하실 수 있습니다.</p>
    </div>

    <a
      className="map-link-button"
      href={`https://map.naver.com/p/search/${encodeURIComponent(property?.address || OFFICE.address)}`}
      target="_blank"
      rel="noreferrer"
    >
      네이버지도 열기
    </a>
  </div>

  <div className="map-preview-box real-map-box">
  <iframe
    title="매물 위치 지도"
    src={`https://maps.google.com/maps?q=${encodeURIComponent(property?.address || OFFICE.address)}&output=embed`}
    loading="lazy"
    referrerPolicy="no-referrer-when-downgrade"
  />
</div>
</section>
*/}
<details className="legal-box content-card mobile-legal-accordion" open>
  <summary className="mobile-legal-summary">
    <span>중개대상물 표시·광고 안내</span>
    <span className="mobile-legal-arrow">⌄</span>
  </summary>
  <div className="mobile-legal-content">
    {legalDisclosure.rows.map(([label, value]) => <p key={label}>{label}: {value}</p>)}
    {legalDisclosure.missing.length > 0 && <p role="status">미확인 표시사항: {legalDisclosure.missing.join(', ')}. 해당 정보는 확인이 필요합니다.</p>}
    {property.legal_notice && <TextLines value={property.legal_notice} />}
    <p>※ 세부 조건은 계약 전 현장 및 공부서류 확인 후 최종 안내드립니다.</p>
  </div>
</details>
            <h2>구미시의 다른 매물</h2>
            <div className="related-grid">
             {related.map((item) => {
  const relatedSale =
    item.category?.includes('매매') || item.trade_type === '매매';

  const saleDisplay = getSaleDisplay(item);

  const relatedPhoto =
    item.photos?.[0] ||
    'https://images.unsplash.com/photo-1564013799919-ab600027ffc6?auto=format&fit=crop&w=800&q=80';

  const maintenanceText = item.maintenance_fee ? formatMaintenanceFee(item.maintenance_fee) : '';

  return (
    <button
      key={item.id}
      className="related-card related-simple-card"
      onClick={() => onSelect(item)}
    >
      <img src={relatedPhoto} alt={item.title || '추천 매물'} />

      <div className="related-simple-info">
        <span className="related-simple-meta">
          {item.category || item.trade_type || '매물'} · {shortAddress(item.address)}
        </span>

        <strong className="related-simple-title">
          {item.title}
        </strong>

        {relatedSale ? (
          <em className="related-simple-price">
            투자금 {formatAmount(saleDisplay.investment)} · 월순수익 {formatAmount(saleDisplay.netProfit)}
          </em>
        ) : (
          <>
            <em className="related-simple-price">
              보증금 {formatAmount(item.deposit)} / 월세 {formatAmount(item.rent)}
            </em>
            {maintenanceText && (
              <span className="related-simple-maintenance">
                {maintenanceText}
              </span>
            )}
          </>
        )}
      </div>
    </button>
  );
})}
              {!related.length && <p className="muted">등록된 다른 매물이 없습니다.</p>}
            </div>
          </section>

 
        </article>

        {/*<aside className="sticky-contact-card">
          <img
  className="sticky-card-photo"
  src={
    photos[0] ||
    'https://images.unsplash.com/photo-1564013799919-ab600027ffc6?auto=format&fit=crop&w=900&q=80'
  }
  alt={property.title || '매물 대표사진'}
/>
          <div className="badge-line">
         <BadgeList property={property} />
            <span>{property.category}</span>
            <span>{property.trade_type}</span>
          </div>
          <h1>{property.title}</h1>
         <div className="big-price">
  {(property.category?.includes('매매') || property.trade_type === '매매') ? (
   <>
 <span>
  인수가 {formatAmount(
    property.acquisition_price ||
    property.takeover_price ||
    property.investment_price ||
    getSaleDisplay(property).investment
  )}
</span>
<strong>월세수입 {formatAmount(getSaleDisplay(property).totalRent)}</strong>
<em>월순수익 {formatAmount(getSaleDisplay(property).netProfit)}</em>
<em>매매가 {formatAmount(getSaleDisplay(property).salePrice)}</em>
</>
  ) : (
    <>
      <span>보증금 {property.deposit || '-'}</span>
      <strong>월세 {property.rent || '-'}</strong>
   {property.maintenance_fee && <em>{formatMaintenanceFee(property.maintenance_fee)}</em>}
    </>
  )}
</div>
          <p className="side-address">📍 {property.address || '위치 계약 전 확인'}</p>
          <div className="side-facts">
            <span>🏠 {property.category || '-'}</span>
            <span>📐 {property.area || '-'}</span>
            <span>🚪 {property.room_bath || '-'}</span>
            <span>🏢 {getPublicFloorInfo(property.floor_info) || '-'}</span>
          </div>
          <div className="side-actions">
            <a className="primary-btn" href={`tel:${OFFICE.phone}`}>전화상담</a>
            <a className="secondary-btn" href={`sms:${OFFICE.phone}?body=${inquiryBody}`}>문자문의</a>
          </div>
          <div className="office-mini-card">
            <div className="agent-avatar">KhAN</div>
            <div>
              <strong>{OFFICE.name}</strong>
              <p>대표 {OFFICE.broker}</p>
              <a href={`tel:${OFFICE.phone}`}>{OFFICE.phone}</a>
            </div>
          </div>
          <a className="blog-link" href={OFFICE.blog} target="_blank" rel="noreferrer">구미 원룸 월세 전체 안내 보기</a>
        </aside>*/}
      </div>
    </section>
  );
}

function IconGrid({ items = [], fallback = [] }) {
  const itemList = toTextList(items);
  const fallbackList = toTextList(fallback);
  const list = itemList.length ? itemList : fallbackList;
  return (
    <div className="option-grid">
      {list.map((item) => (
        <div key={item} className="option-item">
          <span>{optionIcon(item)}</span>
          <strong>{item}</strong>
        </div>
      ))}
    </div>
  );
}

function TagList({ items = [] }) {
  const itemList = toTextList(items);
  const list = itemList.length ? itemList : ['계약 전 확인 후 안내'];
  return (
    <div className="tag-list">
      {list.map((item) => <span key={item}>{item}</span>)}
    </div>
  );
}

function TextLines({ value, fallback = '' }) {
  const lines = linesToArray(value);
  if (!lines.length && !fallback) return null;
  const visibleLines = lines.length ? lines : [fallback];
  return (
    <div className="text-lines">
      {visibleLines.map((line, index) => <p key={`${line}-${index}`}>{line}</p>)}
    </div>
  );
}

function PhotoCaptionList({ photos = [], captions = '' }) {
  const photoList = toTextList(photos);
  const captionLines = linesToArray(captions);
  if (!captionLines.length) return null;
  return (
    <div className="photo-caption-list">
      {captionLines.map((caption, index) => (
        <div key={`${caption}-${index}`} className="photo-caption-item">
          <span>{photoList[index] ? `${index + 1}번 사진` : '사진 설명'}</span>
          <p>{caption}</p>
        </div>
      ))}
    </div>
  );
}

function optionIcon(label) {
  const text = String(label);
  if (text.includes('에어컨')) return '❄️';
  if (text.includes('세탁')) return '🧺';
  if (text.includes('냉장')) return '🧊';
  if (text.includes('TV') || text.includes('티비')) return '📺';
  if (text.includes('침대')) return '🛏️';
  if (text.includes('신발')) return '👟';
  if (text.includes('싱크') || text.includes('주방')) return '🍽️';
  if (text.includes('도어') || text.includes('현관')) return '🔐';
  if (text.includes('CCTV')) return '📹';
  if (text.includes('인터넷')) return '📶';
  if (text.includes('주차')) return '🅿️';
  return '✓';
}

function AddressLedgerSearchSection({
  title = '2. 주소검색',
  form,
  updateField,
  addressResults,
  setAddressResults,
  addressSearching,
  handleAddressSearch,
  selectedAddressItem,
  setSelectedAddressItem,
  selectedAddressLabel,
  buildingLedgerSearching,
  fetchBuildingLedger,
  ledgerPreviewItems,
  status,
  setStatus
}) {
  const visibleStatus = status && (status.includes('주소') || status.includes('건축물대장'));
  const isPositiveStatus = status?.includes('완료') || status?.includes('자동 입력') || status?.includes('선택했습니다');

  return (
    <section className="quick-field-section">
      <h4>{title}</h4>
      <div className="address-search-wrap">
        <div className="address-search-grid">
          <Field
            label="주소"
            value={form.address}
            onChange={(value) => {
              updateField('address', value);
              updateField('latitude', null);
              updateField('longitude', null);
              updateField('geocode_status', '');
              updateField('geocoded_at', null);
              setSelectedAddressItem(null);
              setAddressResults([]);
            }}
            placeholder="예: 구미시 진평동 1052-1"
          />
          <div className="address-button-row">
            <button type="button" className="address-search-button" onClick={handleAddressSearch} disabled={addressSearching}>
              {addressSearching ? '검색중...' : '주소검색'}
            </button>
          </div>
        </div>

        {addressResults.length > 0 && (
          <div className="address-result-list">
            {addressResults.map((item, index) => (
              <button
                key={`${item.bdMgtSn || item.roadAddr || item.jibunAddr}-${index}`}
                type="button"
                className="address-result-item"
                onClick={async () => {
                  const selectedAddress = item.roadAddr || item.jibunAddr || '';

                  updateField('address', selectedAddress);
                  updateField('latitude', null);
                  updateField('longitude', null);
                  updateField('geocode_status', 'pending');
                  updateField('geocoded_at', null);
                  setSelectedAddressItem(item);
                  setAddressResults([]);
                  setStatus('주소를 선택했습니다. 지도 좌표를 확인하고 있습니다...');

                  const updateAddressStatus = (message) => {
                    setStatus((current) => current.includes('건축물대장') ? current : message);
                  };

                  try {
                    const coordinates = await geocodeAddressToCoordinates(selectedAddress);
                    updateField('latitude', coordinates.latitude);
                    updateField('longitude', coordinates.longitude);
                    updateField('geocode_status', coordinates.geocode_status);
                    updateField('geocoded_at', coordinates.geocoded_at);
                    updateAddressStatus('주소와 지도 좌표를 저장할 준비가 완료됐습니다.');
                  } catch (coordinateError) {
                    updateField('latitude', null);
                    updateField('longitude', null);
                    updateField('geocode_status', 'failed');
                    updateField('geocoded_at', null);
                    updateAddressStatus(`주소는 선택됐지만 지도 좌표를 찾지 못했습니다: ${coordinateError?.message || '알 수 없는 오류'}`);
                  }
                }}
              >
                <strong>{item.roadAddr || '도로명주소 없음'}</strong>
                <span>{item.jibunAddr || '지번주소 없음'}</span>
                {item.zipNo && <em>{item.zipNo}</em>}
              </button>
            ))}
          </div>
        )}

        <div className={`selected-address-box ${selectedAddressItem ? 'ready' : ''}`}>
          <div>
            <span>{selectedAddressItem ? '선택한 주소' : '주소 검색 결과를 선택하면 건축물대장 조회가 가능합니다.'}</span>
            {selectedAddressItem && <strong>{selectedAddressLabel}</strong>}
          </div>
          <button type="button" className="address-search-button ledger-button" onClick={fetchBuildingLedger} disabled={buildingLedgerSearching || !selectedAddressItem}>
            {buildingLedgerSearching ? '대장조회중...' : '건축물대장 조회'}
          </button>
        </div>

        {visibleStatus && (
          <p className={`ledger-status-message ${isPositiveStatus ? 'ok' : 'warn'}`}>
            {status}
          </p>
        )}

        {selectedAddressItem && ledgerPreviewItems.length > 0 && (
          <div className="ledger-preview-grid" aria-label="건축물대장 자동 입력 항목">
            {ledgerPreviewItems.map(([label, value]) => (
              <div key={label}>
                <span>{label}</span>
                <strong>{value}</strong>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

// Internal-only manual completion markers, independent of publication status.
const LEGACY_ADVERTISING_DONE_TAG = '광고완료';
const ADVERTISING_CHANNELS = [
  { key: 'blog', label: '블로그', tag: '블로그완료' },
  { key: 'daangn', label: '당근', tag: '당근완료' },
  { key: 'instagram', label: '인스타', tag: '인스타완료' },
  { key: 'facebook', label: '페이스북', tag: '페이스북완료' }
];

function parseAdvertisingTags(tags) {
  return String(tags || '')
    .split(/[,，;\r\n]+/u)
    .map((tag) => tag.trim())
    .filter(Boolean);
}

function isAdvertisingChannelDone(property, channelTag) {
  return parseAdvertisingTags(property?.internal_tags).includes(channelTag);
}

function withAdvertisingChannelTag(tags, channelTag, completed) {
  const currentTags = parseAdvertisingTags(tags).filter((tag) => tag !== channelTag);
  if (completed) currentTags.push(channelTag);
  return currentTags.join(', ');
}

function AdminModal({ mode, setMode, isAdmin, setIsAdmin, onClose, properties, reload, refreshAdminPublishedProperties }) {
  const [password, setPassword] = useState('');
  const [ownerEmail, setOwnerEmail] = useState('');
  const [ownerLoginBusy, setOwnerLoginBusy] = useState(false);
  const [form, setForm] = useState(() => mode === 'staff'
    ? { ...emptyForm, convenienceText: ROOM_STANDARD_OPTIONS.join('\n'), safetyText: '', educationText: '' }
    : emptyForm);
  const [bulkText, setBulkText] = useState('');
  const [editingId, setEditingId] = useState(null);
  const directEditReturnRef = useRef(false);
  const [rentalRepairBusy, setRentalRepairBusy] = useState(false);
  const [rentalRepairReport, setRentalRepairReport] = useState(null);
  const rentalRepairStop = useRef(false);
  const [rentalRepairProgress, setRentalRepairProgress] = useState('');
  const [status, setStatus] = useState('');
  const [staffSavedItems, setStaffSavedItems] = useState([]);
  const [staffProperties, setStaffProperties] = useState([]);
  const [duplicateWarning, setDuplicateWarning] = useState(null);
  const [duplicateManagerOpen, setDuplicateManagerOpen] = useState(false);
  const [viewingRequestCount, setViewingRequestCount] = useState(0);
  const [adminView, setAdminView] = useState(() => {
    const hash = window.location.hash;
    if (hash.includes('/admin/lookup')) return 'lookup';
    if (hash.includes('/admin/manage')) return 'manage';
    if (hash.includes('/admin/review')) return 'review';
    if (hash.includes('/admin/duplicates')) return 'duplicates';
    if (hash.includes('/admin/gumi-import')) return 'gumi-import';
    if (hash.includes('/admin/viewings')) return 'viewings';
    if (hash.includes('/admin/ai')) return 'ai';
    if (hash.includes('/admin/staff')) return 'staff';
    return 'register';
  });
  const [adminDetailProperty, setAdminDetailProperty] = useState(null);
  const [adminDetailTab, setAdminDetailTab] = useState('public');
  const [photoEnhanceLevel, setPhotoEnhanceLevel] = useState('bright');
  const [photoEnhanceMode, setPhotoEnhanceMode] = useState('batch');
  const [photoEnhanceByUrl, setPhotoEnhanceByUrl] = useState({});
  const [photoSourceByUrl, setPhotoSourceByUrl] = useState({});
  const [entryMode, setEntryMode] = useState(mode === 'staff' ? 'simple' : 'detail');
  const [staffStep, setStaffStep] = useState(0);
    const [currentStaff, setCurrentStaff] = useState(null);
  const [staffView, setStaffView] = useState('register');
const [quickRoomType, setQuickRoomType] = useState('원룸');
  const [quickTradeType, setQuickTradeType] = useState('월세');
  const [maintenanceType, setMaintenanceType] = useState('관리비별도');
  const [maintenanceItemsText, setMaintenanceItemsText] = useState('');
  const [quickFloor, setQuickFloor] = useState('');
  const [quickTotalFloor, setQuickTotalFloor] = useState('');
  const [quickUnit, setQuickUnit] = useState('');
  const [quickShowUnit, setQuickShowUnit] = useState(false);
  const [quickRoomCount, setQuickRoomCount] = useState('1');
  const [quickBathCount, setQuickBathCount] = useState('1');
  const [directionChoice, setDirectionChoice] = useState('확인필요');
  const [moveInChoice, setMoveInChoice] = useState('즉시입주');
  const [moveInDate, setMoveInDate] = useState('');
  const [parkingChoice, setParkingChoice] = useState('주차 확인 필요');
  const [parkingTotal, setParkingTotal] = useState('');
  const [parkingPerUnit, setParkingPerUnit] = useState('');
  const [parkingMemo, setParkingMemo] = useState('');
  const [heatingChoice, setHeatingChoice] = useState('확인필요');
  const [elevatorChoice, setElevatorChoice] = useState('확인필요');
  const [postStatusLabel, setPostStatusLabel] = useState(POST_STATUS_OPTIONS[0].label);
  const [addressResults, setAddressResults] = useState([]);
const [addressSearching, setAddressSearching] = useState(false);
  const [selectedAddressItem, setSelectedAddressState] = useState(null);
  const selectedAddressRef = useRef(null);

  function setSelectedAddressItem(item) {
    selectedAddressRef.current = item;
    setSelectedAddressState(item);
  }
const [buildingLedgerSearching, setBuildingLedgerSearching] = useState(false);
  const [detailFieldsOpen, setDetailFieldsOpen] = useState(false);
  const [quickTitleKeyword, setQuickTitleKeyword] = useState('');
  const [publishTab, setPublishTab] = useState('');
  const [daangnPreparationResult, setDaangnPreparationResult] = useState(null);
  const latestFormRef = useRef(form);
  const [advertisingPropertyId, setAdvertisingPropertyId] = useState(null);
  const [advertisingSaveId, setAdvertisingSaveId] = useState(null);
  // AI 광고 자동작성 2단계 V5
  // AI 광고작성 자동이동 V6
  // AI 광고 문구 품질개선 V7
  // AI 광고 자동수정 V8
  // AI 광고 정밀수정 V9
  const [aiAdPropertyId, setAiAdPropertyId] = useState(null);
  const [aiAdChannel, setAiAdChannel] = useState('blog');
  const [aiAdCopyStatus, setAiAdCopyStatus] = useState('');
  const [blogPhotoProgress, setBlogPhotoProgress] = useState({
    propertyId: '',
    current: 0,
    total: 0
  });
  const [lookupNumber, setLookupNumber] = useState('');
  const [lookupResult, setLookupResult] = useState(null);
  const [lookupSearched, setLookupSearched] = useState(false);
  const [lookupSubmittedNumber, setLookupSubmittedNumber] = useState('');
  const [recentLookupNumbers, setRecentLookupNumbers] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('kanAdminRecentPropertyLookups') || '[]');
      return Array.isArray(saved) ? saved.map(String).slice(0, 5) : [];
    } catch {
      return [];
    }
  });
  const lookupInputRef = useRef(null);
  const isStaffMode = mode === 'staff';
  const isAdminMode = mode === 'admin';
  const canEditExisting = isAdminMode && isAdmin;
  const entryCategory = isStaffMode ? quickRoomType : (form.category || quickRoomType);
  const entryTrade = isStaffMode ? quickTradeType : (form.trade_type || quickTradeType);
  const standardRoomEntry = isStandardRoomRental(entryCategory, entryTrade);
  const standardLifeEntry = standardRoomEntry && isGumiUrbanAddress(form.address);
  const entryValues = resolveListingEntry(form, entryCategory, entryTrade);
  const entryDirectionChoice = String(entryValues.direction).match(/^(남동향|남서향|북동향|북서향|동향|서향|남향|북향)/u)?.[1] || '확인필요';
  const accessLabel = isStaffMode ? '직원용 관리자' : isAdminMode ? '대표 관리자' : '권한 선택';
  const photoUrls = linesToArray(form.photosText);
  const adminStaffMembers = Array.from(
    new Map(
      (properties || [])
        .filter((property) => property.staff_code || property.staff_name)
        .map((property) => [
          String(property.staff_code || property.staff_name),
          {
            code: property.staff_code || '-',
            name: property.staff_name || property.created_by || '이름 미등록',
          },
        ])
    ).values()
  );
const duplicatePropertyGroups = useMemo(() => groupConfirmedDuplicates(properties), [properties]);

// AI 관리센터 1단계 V3
const [auditFilter, setAuditFilter] = useState('all');
const [auditSearch, setAuditSearch] = useState('');
const [auditPage, setAuditPage] = useState(1);
const aiAuditRows = useMemo(() => (properties || []).map((property) => {
  const critical = [];
  const warning = [];
  const clean = (value) => String(value ?? '').trim();
  const isSale = property.trade_type === '매매' || clean(property.category).includes('매매');
  const photoCount = getCleanPropertyPhotos(property).length;
  const lat = Number(property.latitude);
  const lng = Number(property.longitude);
  const hasCoordinates = Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) > 0.0001 && Math.abs(lng) > 0.0001;

  if (!clean(property.title)) warning.push('제목');
  if (!clean(property.address)) critical.push('주소');
  if (isSale) {
    if (!clean(property.sale_price)) warning.push('매매가');
  } else {
    if (!clean(property.deposit)) warning.push('보증금');
    if (property.trade_type !== '전세' && !clean(property.rent)) warning.push('월세');
    if (!clean(property.maintenance_fee)) warning.push('관리비');
  }
  if (!hasCoordinates) warning.push('지도좌표');
  if (photoCount === 0) warning.push('사진');
  else if (photoCount < 3) warning.push('사진 3장 미만');
  if(toTextList(property.safety).includes('실사진 확인 매물') && photoClaimUnavailable(property)) warning.push('실사진 표시 확인');
  for (const field of publicLegalDisclosures(property).missing) {
    if (!critical.includes(field)) critical.push(field);
  }
  // The disclosure checker already determines which area, floor, direction and move-in fields apply.
  if (!clean(property.summary)) warning.push('한줄요약');
  for (const issue of propertyQualityWarnings(property)) {
    if (issue === '제목·거래가격 불일치') critical.push(issue);
    else warning.push(issue);
  }

  const score = Math.max(0, 100 - critical.length * 18 - warning.length * 5);
  const level = critical.length ? 'critical' : warning.length ? 'warning' : 'ok';
  return { property, critical, warning, score, level, photoCount };
}).sort((a, b) => {
  const rank = { critical: 0, warning: 1, ok: 2 };
  return (rank[a.level] - rank[b.level]) || (a.score - b.score);
}), [properties]);
const aiCriticalCount = aiAuditRows.filter((row) => row.level === 'critical').length;
const aiWarningCount = aiAuditRows.filter((row) => row.level === 'warning').length;
const aiOkCount = aiAuditRows.filter((row) => row.level === 'ok').length;
const filteredAuditRows = aiAuditRows.filter(row => {
  const q = auditSearch.trim().toLowerCase();
  if (q && ![getPublicPropertyNumber(row.property),row.property.title,row.property.address,row.property.real_unit].some(v=>String(v??'').toLowerCase().includes(q))) return false;
  if (auditFilter==='price') return rentalTitlePriceConflict(row.property);
  if (auditFilter==='suggested') return propertyQualityWarnings(row.property).some(v=>v.includes('기본값'));
  if (auditFilter==='legal') return publicLegalDisclosures(row.property).missing.length > 0;
  if (auditFilter==='critical') return row.level==='critical';
  return true;
});
const auditPageCount = Math.max(1,Math.ceil(filteredAuditRows.length/50));
const currentAuditPage = Math.min(auditPage,auditPageCount);
const aiPublishedCount = (properties || []).filter((property) => property.status === 'published').length;

const aiAdProperty = (properties || []).find((property) => String(property.id) === String(aiAdPropertyId)) || null;
const aiAdAudit = aiAdProperty ? aiAuditRows.find((row) => String(row.property.id) === String(aiAdProperty.id)) : null;
const aiAdBlogSource = useMemo(() => aiAdProperty ? buildNaverBlogAd(aiAdProperty) : null, [aiAdProperty]);
const aiAdDetailUrl = aiAdProperty ? `${window.location.origin}/listing/${encodeURIComponent(aiAdProperty.id)}` : '';
const aiAdIsSale = Boolean(aiAdProperty && (aiAdProperty.trade_type === '매매' || String(aiAdProperty.category || '').includes('매매')));
const aiAdText = (value) => String(value ?? '').trim();
const aiAdUnique = (values) => Array.from(new Set(values.map(aiAdText).filter(Boolean)));
const aiAdListText = (value) => {
  if (Array.isArray(value)) return aiAdUnique(value).join(', ');
  return aiAdText(value).split(/\n|,/u).map((item) => item.trim()).filter(Boolean).join(', ');
};
const aiAdFormatUnit = (value, unit) => {
  const text = aiAdText(value);
  if (!text) return '';
  if (text.includes(unit)) return text;
  return /^\d+(?:\.\d+)?$/u.test(text.replaceAll(',', '')) ? `${text}${unit}` : text;
};
function getAiAdRegionParts(addressValue) {
  const address = aiAdText(addressValue);
  const cityCountyMatches = address.match(/[가-힣]+(?:시|군|구)(?=\s|$)/gu) || [];
  const cityCountyRaw = cityCountyMatches.length ? cityCountyMatches[cityCountyMatches.length - 1] : '';
  const town = address.match(/([가-힣]+(?:읍|면))(?=\s|$)/u)?.[1] || '';
  const dongRi = address.match(/([가-힣]+(?:동|리))(?=\d|로|길|\s|$)/u)?.[1] || '';
  const cityCounty = cityCountyRaw.replace(/(?:시|군)$/u, '');
  return {
    cityCounty,
    cityCountyRaw,
    town,
    dongRi,
    display: [cityCounty, town, dongRi].filter(Boolean).join(' ')
  };
}
const aiAdRegion = aiAdProperty ? getAiAdRegionParts(aiAdProperty.address) : { cityCounty:'', cityCountyRaw:'', town:'', dongRi:'', display:'' };
function normalizeAiAdRegionText(value) {
  let text = aiAdText(value);
  if (!text) return '';
  const { town, dongRi } = aiAdRegion;
  if (town && dongRi && dongRi !== '중리' && dongRi.endsWith('중리')) {
    text = text.split(`${town} 중리`).join(`${town} ${dongRi}`);
  }
  return text;
}
function cleanAiAdDirection(value) {
  return aiAdText(value)
    .replace(/\(\s*,\s*주된\s*창\s*기준\s*\)/gu, '(주된 창 기준)')
    .replace(/\(\s*주된\s*창\s*기준\s*\)/gu, '(주된 창 기준)')
    .replace(/^(.+?)\s*,\s*주된\s*창\s*기준$/u, '$1(주된 창 기준)')
    .replace(/,\s*,/gu, ',')
    .trim();
}
function cleanAiAdText(value) {
  return normalizeAiAdRegionText(value)
    .replace(/\(\s*,\s*주된\s*창\s*기준\s*\)/gu, '(주된 창 기준)')
    .replace(/\(\s*주된\s*창\s*기준\s*\)/gu, '(주된 창 기준)')
    .replace(/^(.+?)\s*,\s*주된\s*창\s*기준$/u, '$1(주된 창 기준)')
    .replace(/\s+,/gu, ',')
    .trim();
}
const aiAdTradeType = aiAdProperty ? (aiAdText(aiAdProperty.trade_type) || (aiAdIsSale ? '매매' : '월세')) : '';
const aiAdCategory = aiAdProperty ? aiAdText(aiAdProperty.category) : '';
const aiAdUnitType = aiAdCategory
  ? aiAdCategory.replace(/\s*(?:월세|전세|반전세|단기|매매)\s*$/u, '').trim()
  : (aiAdIsSale ? '매매' : '매물');
const aiAdHeadlineType = aiAdUnique([aiAdUnitType, aiAdTradeType]).join(' ');
const aiAdPublicTitle = aiAdProperty
  ? cleanAiAdText(aiAdProperty.title || `${aiAdRegion.display} ${aiAdHeadlineType}` || '구미·칠곡 부동산 매물')
  : '';
const aiAdPrice = aiAdProperty
  ? (aiAdIsSale
      ? `매매가 ${formatAmount(aiAdProperty.sale_price)}`
      : `보증금 ${formatAmount(aiAdProperty.deposit)} / 월세 ${formatAmount(aiAdProperty.rent)}`)
  : '';
const aiAdMoveIn = aiAdProperty ? cleanAiAdText(aiAdProperty.move_in || aiAdProperty.move_in_date) : '';
const aiAdMaintenance = aiAdProperty ? cleanAiAdText(aiAdProperty.maintenance_fee) : '';
const aiAdMaintenanceDisplay = (() => {
  const text = aiAdMaintenance;
  if (!text) return '';
  if (/^월\s*/u.test(text) || /없음|포함|별도|실비|확인/u.test(text)) return text;
  return /(?:만원|원)$/u.test(text) ? `월 ${text}` : text;
})();
const aiAdMaintenanceIncludes = aiAdProperty ? aiAdListText(aiAdProperty.maintenance_includes) : '';
const aiAdDirection = aiAdProperty ? cleanAiAdDirection(normalizeRecordedDirection(recoverRentalFacts(aiAdProperty))) : '';
const aiAdSummary = aiAdProperty ? cleanAiAdText(aiAdProperty.summary).replace(/\s+/gu, ' ').trim() : '';
const aiAdSummarySearch = aiAdSummary.replace(/[\s·,()]/gu, '');
const aiAdDirectionCore = aiAdDirection.split(/[,(]/u)[0].trim();
const aiAdDirectionSearch = aiAdDirectionCore.replace(/\s+/gu, '');
const aiAdMoveInSearch = aiAdMoveIn.replace(/\s+/gu, '');
const aiAdFeatureLine = aiAdProperty ? aiAdUnique([
  aiAdSummary,
  aiAdDirection &&
    !aiAdDirection.includes('확인필요') &&
    aiAdDirectionSearch &&
    !aiAdSummarySearch.includes(aiAdDirectionSearch)
      ? aiAdDirection
      : '',
  aiAdMoveIn &&
    aiAdMoveInSearch &&
    !aiAdSummarySearch.includes(aiAdMoveInSearch)
      ? aiAdMoveIn
      : ''
]).join(' · ') : '';
const aiAdQuickHighlights = aiAdProperty ? aiAdUnique([
  aiAdDirection && !aiAdDirection.includes('확인필요') ? aiAdDirection : '',
  aiAdMoveIn
]).join(' · ') : '';
const aiAdLegalPropertyType = aiAdProperty
  ? cleanAiAdText(aiAdProperty.legal_property_type || aiAdProperty.main_use || aiAdProperty.category)
  : '';
const aiAdArea = aiAdProperty ? cleanAiAdText(normalizeRecordedArea(recoverRentalFacts(aiAdProperty)) || (aiAdIsSale ? aiAdBlogSource?.normalized.legal_area : '')) : '';
const aiAdFloorInfo = aiAdProperty ? cleanAiAdText(aiAdProperty.floor_info) : '';
const aiAdFloorMatch = aiAdFloorInfo.match(/([^/]+)\/([^/]+)/u);
const aiAdCurrentFloor = aiAdProperty ? aiAdFormatUnit(
  aiAdProperty.current_floor || aiAdProperty.floor || (aiAdFloorMatch ? aiAdFloorMatch[1].trim() : ''),
  '층'
) : '';
const aiAdTotalFloor = aiAdProperty ? aiAdFormatUnit(
  aiAdProperty.total_floors || aiAdProperty.total_floor || aiAdProperty.total_floor_info || (aiAdFloorMatch ? aiAdFloorMatch[2].trim() : ''),
  '층'
) : '';
const aiAdParkingTotal = aiAdProperty ? aiAdFormatUnit(
  aiAdProperty.parking_total || aiAdProperty.total_parking || aiAdProperty.parking,
  '대'
) : '';
const aiAdParkingTotalDisplay = aiAdParkingTotal.replace(/^총\s*/u, '').trim();
const aiAdApprovalDate = aiAdProperty ? cleanAiAdText(aiAdProperty.approval_date || aiAdProperty.use_approval_date) : '';
const aiAdRoomBath = aiAdProperty ? cleanAiAdText(aiAdProperty.room_bath) : '';
const aiAdRoomBathDisplay = (() => {
  const raw = aiAdRoomBath.replace(/\s*확인\s*후\s*입력\s*$/u, '').trim();
  if (!raw) return '';
  const match = raw.match(/(?:방\s*)?(\d+)\s*(?:개)?\s*\/\s*(?:욕실\s*)?(\d+)\s*(?:개)?/u);
  if (match) return `방 ${match[1]}개 / 욕실 ${match[2]}개`;
  return raw;
})();
const aiAdStructure = aiAdProperty ? cleanAiAdText(aiAdProperty.structure) : '';
const aiAdMainUse = aiAdProperty ? cleanAiAdText(aiAdProperty.main_use) : '';
const aiAdRegionBase = aiAdRegion.cityCounty || (aiAdText(aiAdProperty?.address).includes('칠곡') ? '칠곡' : '구미');
const aiAdTagType = aiAdUnitType && aiAdUnitType !== '매물' ? aiAdUnitType.replace(/[^0-9A-Za-z가-힣]/gu, '') : '부동산';
const aiAdTagTrade = aiAdTradeType ? aiAdTradeType.replace(/[^0-9A-Za-z가-힣]/gu, '') : '';
const aiAdHashtags = aiAdUnique([
  aiAdRegionBase ? `#${aiAdRegionBase}부동산` : '',
  aiAdRegion.town ? `#${aiAdRegion.town}부동산` : '',
  aiAdRegion.dongRi ? `#${aiAdRegion.dongRi}부동산` : '',
  aiAdRegionBase && aiAdTagType ? `#${aiAdRegionBase}${aiAdTagType}` : '',
  aiAdRegion.town && aiAdTagType ? `#${aiAdRegion.town}${aiAdTagType}` : '',
  aiAdRegion.dongRi && aiAdTagType ? `#${aiAdRegion.dongRi}${aiAdTagType}` : '',
  aiAdRegionBase && aiAdTagTrade ? `#${aiAdRegionBase}${aiAdTagTrade}` : '',
  aiAdRegion.town && aiAdTagTrade ? `#${aiAdRegion.town}${aiAdTagTrade}` : '',
  aiAdTagType && aiAdTagTrade ? `#${aiAdTagType}${aiAdTagTrade}` : '',
  '#칸공인중개사'
]).join(' ');

function polishAiBlogBody(body) {
  let normalized = cleanAiAdText(String(body || ''))
    .replace(/원룸[.\s]+미니투룸[.\s]+투룸/gu, '원룸·미니투룸·투룸')
    .replace(/상가[.\s]+다가구[.\s]+원룸건물/gu, '상가·다가구·원룸건물')
    .replace(/https:\/\/kan-homepage-final\.vercel\.app/giu, window.location.origin)
    .replace(/([^\n])\s*※\s*/gu, '$1\n※ ')
    .replace(/^[ \t]+※/gmu, '※');
  normalized = normalizeAiAdRegionText(normalized)
    .replace(/\(\s*,\s*주된\s*창\s*기준\s*\)/gu, '(주된 창 기준)');
  const lines = normalized.split('\n');
  const infoStart = lines.findIndex((line) => /기본정보|중개대상물 표시·광고/u.test(line));
  const introEnd = infoStart >= 0 ? infoStart : Math.min(lines.length, 24);
  let moveInSeen = false;
  const cleaned = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (index < introEnd) {
      const compact = line.replace(/\s+/gu, '');
      const targetMoveIn = (aiAdMoveIn || '즉시입주').replace(/\s+/gu, '');
      if (targetMoveIn && (compact === targetMoveIn || compact === `${targetMoveIn}가능`)) {
        if (moveInSeen) continue;
        moveInSeen = true;
      }
    }
    cleaned.push(line);
  }
  if (aiAdMaintenanceIncludes && !cleaned.some((line) => line.includes('관리비 포함항목'))) {
    const feeIndex = cleaned.findIndex((line) => /^관리비\s*:/u.test(line.trim()));
    if (feeIndex >= 0) cleaned.splice(feeIndex + 1, 0, `관리비 포함항목: ${aiAdMaintenanceIncludes}`);
  }
  return cleaned.join('\n').replace(/\n{3,}/gu, '\n\n').trim();
}

const aiAdLegalMissing = aiAdProperty ? [
  !aiAdLegalPropertyType && '중개대상물 종류',
  !aiAdTradeType && '거래형태',
  !aiAdText(aiAdProperty.address) && '소재지',
  !aiAdPrice && '거래가격',
  !aiAdIsSale && !aiAdMaintenanceDisplay && '관리비',
  !aiAdArea && '면적',
  !aiAdCurrentFloor && '해당 층',
  !aiAdTotalFloor && '총층수',
  !aiAdRoomBathDisplay && '방/욕실',
  !aiAdDirection && '방향',
  !aiAdMoveIn && '입주가능일',
  !aiAdParkingTotalDisplay && '총주차대수',
  !aiAdApprovalDate && '사용승인일'
].filter(Boolean) : [];
const aiAdLegalWarning = aiAdLegalMissing.length
  ? `⚠️ 게시 전 확인: ${aiAdLegalMissing.join(', ')}`
  : '✅ 표시·광고 필수정보 기본점검 통과';
const aiAdLegalLines = aiAdBlogSource ? [
  ...aiAdBlogSource.legalLines,
  `중개사무소: ${OFFICE.name}`,
  `대표공인중개사: ${OFFICE.broker}`,
  `등록번호: ${OFFICE.regNo}`,
  `중개사무소 소재지: ${OFFICE.address}`,
  `문의: ${OFFICE.phone} / ${OFFICE.tel}`
] : [];

const aiAdBlog = aiAdBlogSource ? {
  ...aiAdBlogSource,
  title: cleanAiAdText(aiAdBlogSource.title || '').replace(/\s+/gu, ' ').trim(),
  body: polishAiBlogBody(aiAdBlogSource.body),
  tags: cleanAiAdText(aiAdBlogSource.tags || aiAdHashtags)
} : null;

const aiAdInstagram = aiAdBlogSource ? buildLegalInstagramCaption(aiAdBlogSource, aiAdHashtags) : '';
const aiAdFacebook = aiAdBlogSource ? [aiAdBlogSource.title, aiAdBlogSource.body].join('\n\n') : '';

const aiAdHomepage = aiAdProperty ? [
  `아직 ${aiAdHeadlineType || '원하는 매물'} 매물을 찾고 계신가요?`,
  `${aiAdPrice}${aiAdQuickHighlights ? ` · ${aiAdQuickHighlights}` : ''}`,
  '사진·지도·상세조건을 지금 확인해보세요.',
  aiAdDetailUrl
].join('\n') : '';

const aiAdChannels = aiAdProperty ? {
  blog: {
    label: '네이버 블로그',
    guide: `SEO 장문 · 지역명/중복/문법 자동정리 · ${aiAdLegalWarning}`,
    text: aiAdBlog ? `${aiAdBlog.title}\n\n${aiAdBlog.body}\n\n${aiAdBlog.tags}` : ''
  },
  instagram: {
    label: '인스타그램',
    guide: `클릭유도 + 법정 표시정보 + 지역 해시태그 · ${aiAdLegalWarning}`,
    text: aiAdInstagram
  },
  facebook: {
    label: '페이스북',
    guide: `상담유도 + 법정 표시정보 · ${aiAdLegalWarning}`,
    text: aiAdFacebook
  },
  homepage: {
    label: '홈페이지 유입',
    guide: '짧은 CTA · 조사 오류 없는 문장',
    text: aiAdHomepage
  }
} : {};
const aiAdCurrent = aiAdChannels[aiAdChannel] || null;
async function copyAiAdText(text, label) {
  if (aiAdChannel !== 'homepage' && aiAdProperty) {
    if (!approveAdvertisementCopy(aiAdBlogSource, setAiAdCopyStatus)) return;
  }
  const copied = await copyAdvertisementText(text || '');
  setAiAdCopyStatus(copied ? `${label} 복사 완료` : `${label} 복사 실패`);
}


// Check the actual admin inputs, not inferred rental defaults or advertising copy.
const adminIsLand = /^(토지|임야)(?:\s|매매|$)/u.test(String(form.category || ''));
const adminWholeBuilding = /원룸건물|다가구\s*매매|건물\s*매매/u.test(String(form.category || ''));
const adminMultiFamilySale = isMultiFamilyBuildingSale(form);
const adminOwnerlessSale = isOwnerlessMultiFamilySale(form);
const adminDirection = String(form.direction || '').match(/^(남동향|남서향|북동향|북서향|동향|서향|남향|북향)(?:\s*[/()]?\s*(.*?기준)\s*\)?)?$/u);
const adminRooms = readAdminRoomCounts(form.room_bath);
const adminHousing = /주택|주거|오피스텔|기숙사|고시원/u.test(String(form.main_use || '')) || /원룸|미투|미니투룸|투룸|쓰리룸|아파트|빌라|다가구/u.test(String(form.category || ''));
const adminLegalMissing = isAdminMode && entryMode !== 'simple' ? [
  !recordedAdValue(form.main_use) && (adminIsLand ? '지목' : '건축물 용도'),
  !/\d/u.test(recordedAdValue(form.area)) && '면적',
  ...(!adminIsLand ? [
    !adminDirection && '방향',
    (!adminDirection?.[2] || !(adminOwnerlessSale ? /^(?:주출입구|주된 출입구|주 출입구)\s*기준$/u : adminHousing ? /^(?:주실|거실|안방|방|침실)(?:\s*창)?\s*기준$/u : /^(?:주출입구|주된 출입구|주 출입구)\s*기준$/u).test(adminDirection[2])) && '방향 기준',
    adminMultiFamilySale && !String(form.owner_unit || '').trim() && '주인세대 여부',
    adminHousing && !/^\d+$/u.test(adminRooms.rooms) && '방 수',
    !/^\d+$/u.test(adminRooms.baths) && (adminHousing ? '욕실 수' : '화장실 수'),
    !(/\d/u.test(String(form.total_floor_info || form.floor_count || '')) || /(?:총|지상)\s*\d+\s*층/u.test(String(form.floor_info || ''))) && '총층수',
    !adminWholeBuilding && !/^\d+\s*층|(?:^|\/\s*)\d+\s*층/u.test(String(form.floor_info || '')) && '해당 층 확인',
    !recordedAdValue(form.approval_date) && '사용승인일',
    !recordedAdValue(form.move_in) && '입주가능일',
    !/\d+\s*대/u.test(String(form.parking || '')) && '주차대수',
    adminHousing && !/\d|없음/u.test(String(form.maintenance_fee || '')) && '관리비 금액',
  ] : []),
].filter(Boolean) : [];
const quickMissingItems = [
  ...adminLegalMissing,
  !isStaffMode && !form.title && '제목',
  !form.address && '주소',
  (isAdminMode && entryMode !== 'simple' ? form.trade_type : quickTradeType) === '매매' ? (!form.sale_price && '매매가') : (!form.deposit && '보증금'),
  !['매매', '전세'].includes(isAdminMode && entryMode !== 'simple' ? form.trade_type : quickTradeType) && !form.rent && '월세',
  (!isAdminMode || entryMode === 'simple') && !(form.room_bath || ROOM_BATH_DEFAULTS[quickRoomType]) && '방/욕실',
  photoUrls.length === 0 && '사진',
  listingFloorConflict(isAdminMode && entryMode !== 'simple' ? form.floor_info : quickFloor ? `${quickFloor}층 / 총 ${quickTotalFloor || form.floor_count || ''}층` : form.floor_info, form.total_floor_info, form.floor_count),
  ...((!String(entryTrade).includes('매매') && /원룸|미니투룸|미투|투룸|쓰리룸|주택|아파트|빌라|오피스텔/u.test(entryCategory)) ? [!entryValues.area && '전용면적', !/^(남동향|남서향|북동향|북서향|동향|서향|남향|북향)/u.test(entryValues.direction) && '방향', (entryValues.proposedArea || entryValues.proposedDirection) && '면적·방향 기본값 실제 확인'] : []),
].filter(Boolean);

const quickReady = quickMissingItems.length === 0;
  const myStaffProperties = isStaffMode && currentStaff?.code
 ? staffProperties.filter((item) => String(item.staff_code || '') === String(currentStaff.code))
  : [];
const staffWizardSteps = [
  '주소검색',
  '호수선택',
  '매물종류 선택',
  '거래형태 선택',
  '가격 입력',
  '관리비 선택',
  '사진 등록',
  '입주일 선택',
  '주차 선택',
  '최종확인'
];

function goStaffStep(nextStep) {
  setStaffStep(Math.max(0, Math.min(staffWizardSteps.length - 1, nextStep)));
}

function formatLedgerDate(value) {
  const text = String(value || '').trim();
  const digits = text.replace(/\D/g, '');

  if (digits.length !== 8) return text;

  const year = digits.slice(0, 4);
  const month = Number(digits.slice(4, 6));
  const day = Number(digits.slice(6, 8));

  if (!month || !day) return text;

  return `${year}년 ${month}월 ${day}일`;
}

const selectedAddressLabel = selectedAddressItem ? (selectedAddressItem.roadAddr || selectedAddressItem.jibunAddr || form.address) : '';
const ledgerPreviewItems = [
  ['사용승인일', form.approval_date],
  ['주용도', form.main_use],
  ['구조', form.structure],
  ['총층수', form.total_floor_info || form.floor_info || (form.floor_count ? `지상 ${form.floor_count}층` : '')],
  ['주차대수', form.parking],
  ['건물명', form.building_name],
  ['전용면적', form.area],
  ['지상층수', form.floor_count ? `${form.floor_count}층` : ''],
  ['지하층수', form.basement_floor_count ? `${form.basement_floor_count}층` : ''],
  ['연면적', form.total_area],
  ['건축면적', form.building_area],
  ['대지면적', form.land_area]
].filter(([, value]) => String(value || '').trim());

  async function verifyOwnerSession(session) {
    if (!session?.access_token) return false;
    const response=await fetch('/api/gumi-vacancy-import',{
      method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+session.access_token},
      body:JSON.stringify({action:'check_admin_session'})
    });
    const result=await response.json();
    if(!response.ok || !result.authorized) throw new Error(result.error || '대표 관리자 권한을 확인하지 못했습니다.');
    return true;
  }

  useEffect(() => {
    if (!isAdminMode || !isSupabaseReady) return;
    let active=true;
    let generation=0;
    const validate=async session=>{
      const version=++generation;
      try {
        const verified=await verifyOwnerSession(session);
        if(active&&version===generation) {
          setIsAdmin(verified);
          if(verified) setOwnerEmail(session.user?.email||'');
        }
      } catch(error) {
        if(active&&version===generation) {setIsAdmin(false);setStatus(error.message);}
      }
    };
    setIsAdmin(false);
    supabase.auth.getSession().then(({data})=>{if(active) void validate(data?.session);});
    const {data:sub}=supabase.auth.onAuthStateChange((event,session)=>{
      if(event==='SIGNED_OUT'||!session) {generation++;if(active)setIsAdmin(false);return;}
      if(event==='SIGNED_IN'||event==='TOKEN_REFRESHED'||event==='USER_UPDATED') setTimeout(()=>{if(active)void validate(session);},0);
    });
    return ()=>{active=false;generation++;sub?.subscription?.unsubscribe();};
  },[isAdminMode,setIsAdmin]);

  async function ownerLogout() {
    setIsAdmin(false);
    setPassword('');
    if(isSupabaseReady) {
      const {error}=await supabase.auth.signOut({scope:'local'});
      if(error) setStatus('로그아웃 처리 확인 필요: '+error.message);
      else setStatus('로그아웃했습니다.');
    }
  }

  useEffect(() => {
    if (!isAdmin || !isAdminMode || adminView !== 'lookup') return;
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
    window.setTimeout(() => lookupInputRef.current?.focus(), 0);
  }, [isAdmin, isAdminMode, adminView]);

  useEffect(() => {
    if (!isAdmin || !isAdminMode) return;
    let cancelled = false;
    supabase.auth.getSession().then(async ({ data }) => {
      const token = data?.session?.access_token;
      if (!token) return;
      const response = await fetch('/api/ai-consultation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ action: 'admin_list_viewing_requests' })
      });
      if (!cancelled && response.ok) {
        const result = await response.json();
        setViewingRequestCount(result.newCount || 0);
      }
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [isAdmin, isAdminMode, adminView]);

  useEffect(() => {
    if (isStaffMode) {
      setEntryMode('simple');
    } else if (isAdminMode) {
      setEntryMode('detail');
    }
    if (!editingId) {
      setLatestForm((prev) => ({
        ...prev,
        category: isStaffMode ? quickRoomType : prev.category,
        trade_type: isStaffMode ? quickTradeType : prev.trade_type,
        room_bath: isStaffMode ? (prev.room_bath || ROOM_BATH_DEFAULTS[quickRoomType] || '') : prev.room_bath,
        status: 'published',
      }));
    }
  }, [editingId, isAdminMode, isStaffMode, quickRoomType, quickTradeType]);

  useEffect(() => {
    if (!isStaffMode || editingId) return;
    const defaults = ROOM_BATH_DEFAULTS[quickRoomType]?.match(/방\s*(\d+)\s*\/\s*욕실\s*(\d+)/);
    if (!defaults) return;
    setQuickRoomCount(defaults[1]);
    setQuickBathCount(defaults[2]);
    updateField('room_bath', `방 ${defaults[1]} / 욕실 ${defaults[2]}`);
  }, [quickRoomType, isStaffMode, editingId]);

async function chooseMode(nextMode) {
  if(nextMode==='staff' && isSupabaseReady) {const {error}=await supabase.auth.signOut({scope:'local'});if(error){setStatus('대표 세션 종료 실패. 다시 시도해주세요.');return;}}
  // Preserve explicit option selections when switching modes.
  setMode(nextMode);
  setIsAdmin(false);
  setPassword('');
  setStatus('');
  setStaffStep(0);
  setStaffView('register');

  const url = new URL(window.location.href);

  url.searchParams.delete('staff');
  url.searchParams.delete('admin');

  if (nextMode === 'staff') {
    url.searchParams.set('staff', '1');
    url.hash = '/staff/listings';
  } else {
    url.searchParams.set('admin', '1');
    url.hash = '/admin/listings';
  }

  window.history.replaceState(
    null,
    '',
    `${url.pathname}${url.search}${url.hash}`
  );
}
function selectAdminView(nextView) {
  const viewHashes = {
    lookup: '/admin/lookup',
    register: '/admin/listings',
    manage: '/admin/manage',
    review: '/admin/review',
    duplicates: '/admin/duplicates',
    'gumi-import': '/admin/gumi-import',
    viewings: '/admin/viewings',
    ai: '/admin/ai',
    staff: '/admin/staff',
  };

  if (nextView !== adminView) {
    setLookupNumber('');
    setLookupResult(null);
    setLookupSearched(false);
    setLookupSubmittedNumber('');
  }

  setMode('admin');
  setAdminView(nextView);
  setDuplicateManagerOpen(nextView === 'duplicates');

  const url = new URL(window.location.href);
  url.searchParams.delete('staff');
  url.searchParams.set('admin', '1');
  url.hash = viewHashes[nextView] || viewHashes.register;
  window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
}
function lookupPropertyByNumber(value) {
  setLookupResult(null);
  setLookupSearched(false);
  setLookupSubmittedNumber('');

  const normalizedNumber = String(value ?? '').trim();
  if (!normalizedNumber) {
    setLookupResult(null);
    setLookupSearched(false);
    lookupInputRef.current?.focus();
    return;
  }

  const matchedProperty = /^\d+$/.test(normalizedNumber)
    ? (properties || []).find(
        (property) => getPublicPropertyNumber(property) === String(Number(normalizedNumber))
      ) || null
    : null;

  setLookupResult(matchedProperty);
  setLookupSearched(true);
  setLookupSubmittedNumber(normalizedNumber);

  const nextRecentNumbers = [
    normalizedNumber,
    ...recentLookupNumbers.filter((number) => number !== normalizedNumber)
  ].slice(0, 5);

  setRecentLookupNumbers(nextRecentNumbers);
  localStorage.setItem(
    'kanAdminRecentPropertyLookups',
    JSON.stringify(nextRecentNumbers)
  );
}

function handlePropertyLookup(event) {
  event.preventDefault();
  setLookupResult(null);
  setLookupSearched(false);
  setLookupSubmittedNumber('');
  lookupPropertyByNumber(lookupNumber);
}
async function loadStaffProperties(staffCode) {
if (!isSupabaseReady || !staffCode) {
setStaffProperties([]);
return;
}

const { data, error } = await supabase
.from('properties')
.select('*')
.eq('staff_code', staffCode)
.order('created_at', { ascending: false });

if (error) {
setStaffProperties([]);
setStatus(`내 매물 불러오기 실패: ${error.message}`);
return;
}

setStaffProperties(data || []);
}
    async function login(e) {
    e.preventDefault();
    if(isAdminMode) {
      if(ownerLoginBusy) return;
      if(!isSupabaseReady) {setStatus('인증 서버에 연결할 수 없습니다.');return;}
      if(!ownerEmail.trim()||!password) {setStatus('대표 관리자 이메일과 비밀번호를 입력해주세요.');return;}
      setOwnerLoginBusy(true);
      setStatus('서버에서 대표 권한을 확인하고 있습니다.');
      try {
        const {data,error}=await supabase.auth.signInWithPassword({email:ownerEmail.trim(),password});
        if(error) throw new Error('대표 이메일 또는 비밀번호를 확인해주세요.');
        if(!await verifyOwnerSession(data.session)) throw new Error('대표 관리자 권한이 없습니다.');
        setCurrentStaff(null);
        setIsAdmin(true);
        setStatus('대표 관리자 통합 로그인이 완료됐습니다.');
      } catch(error) {
        setIsAdmin(false);
        await supabase.auth.signOut({scope:'local'});
        setStatus(error.message || '대표 로그인 실패');
      } finally {setPassword('');setOwnerLoginBusy(false);}
      return;
    }
    setIsAdmin(false);
    setCurrentStaff(null);
    setPassword('');
    setStatus(STAFF_ACCESS_PAUSED_MESSAGE);
  }

  function setLatestForm(updater) {
    const base = latestFormRef.current || form;
    let next = typeof updater === 'function' ? updater(base) : updater;
    if (!editingId && typeof updater === 'function') {
      const oldRoom=isStandardRoomRental(base.category,base.trade_type), newRoom=isStandardRoomRental(next.category,next.trade_type);
      if(base.category!==next.category || base.trade_type!==next.trade_type) {
        const oldType=String(base.category||'').trim(), newType=String(next.category||'').trim();
        const layout=type=>/^(?:원룸|미니투룸|미투)/u.test(type)?'방 1 / 욕실 1':/^투룸/u.test(type)?'방 2 / 욕실 1':'';
        const previous=layout(oldType), desired=newRoom?layout(newType):'';
        if(!next.room_bath || (oldRoom && next.room_bath===previous)) next={...next,room_bath:desired};
      }
      if(oldRoom!==newRoom) {
        const current=linesToArray(next.convenienceText);
        next={...next,convenienceText:(newRoom?[...new Set([...current,...ROOM_STANDARD_OPTIONS])]:current.filter(v=>!ROOM_STANDARD_OPTIONS.includes(v))).join('\n')};
      }
      const oldLife=oldRoom&&isGumiUrbanAddress(base.address), newLife=newRoom&&isGumiUrbanAddress(next.address);
      if(oldLife!==newLife) {
        const current=linesToArray(next.educationText);
        next={...next,educationText:(newLife?[...new Set([...current,...GUMI_STANDARD_LIFE])]:current.filter(v=>!GUMI_STANDARD_LIFE.includes(v))).join('\n')};
      }
    }
    if(linesToArray(next.safetyText).includes('실사진 확인 매물') && photoClaimUnavailable(next)) next={...next,safetyText:linesToArray(next.safetyText).filter(v=>v!=='실사진 확인 매물').join('\n')};
    latestFormRef.current = next;
    setForm(next);
  }

  function updateField(name, value) {
    setLatestForm((prev) => ({ ...prev, [name]: value }));
  }
  function confirmEntryFacts() {
    const source = latestFormRef.current || form;
    const current = resolveListingEntry(source, entryCategory, entryTrade);
    if (!current.area || !current.direction) {
      setStatus('실제 전용면적과 방향을 먼저 입력하세요.');
      return;
    }
    if (!window.confirm('실제 매물의 전용면적과 방향이 다음 값과 일치합니까?\n' + current.area + '\n' + current.direction + '\n일치하는 경우에만 확인하세요.')) return;
    setLatestForm(prev => ({...prev, area: current.area, direction: formatListingDirection(current.direction, entryCategory, source.main_use)}));
    setStatus('면적·방향 확인 완료. 매물 저장 버튼을 눌러 홈페이지에 반영하세요.');
  }
  async function repairRecordedRentalFacts(optionsOnly = false) {
    if (!canEditExisting || !isSupabaseReady || rentalRepairBusy) return;
    if (!window.confirm(optionsOnly ? '실사진 없는 매물의 실사진 확인 표시만 제거합니다. 실행하시겠습니까?' : '기존 기록과 공식 건축물대장으로 누락정보를 복구합니다. 추정값은 저장하지 않으며 기존 입력값·공개 상태는 유지합니다. 실행하시겠습니까?')) return;
    rentalRepairStop.current = false;
    setRentalRepairBusy(true);
    setRentalRepairReport(null);
    setRentalRepairProgress('전체 임대 매물 불러오는 중…');
    const rows = [], failures = [], unresolved = [];
    let repaired = 0, changedFields = 0, processed = 0, ledgerSuccess = 0;
    let rentals = [], groups = [], stopped = false, apiFailures = 0;
    const known = v => Boolean(recordedAdValue(v)) && !/^(?:미정|미제공)$/u.test(String(v).trim());
    const missing = v => !known(v);
    const normAddress = v => String(v ?? '').normalize('NFC').trim()
      .replace(/^(?:경상북도|경북)\s*/u, '')
      .replace(/\s*\([가-힣]+(?:동|리|가)\)\s*$/u, '')
      .replace(/번지\s*$/u, '').replace(/\s+/gu, '');
    const pause = ms => new Promise(resolve => setTimeout(resolve,ms));
    const officialFields = ['main_use','approval_date','total_floor_info','parking'];
    const isLandListing = row => /^(?:토지|임야|농지|전답|대지)(?:\s|매매|임대|$)/u.test(String(row.category||''));
    const getJson = async (url) => {
      const response = await fetch(url,{cache:'no-store',signal:AbortSignal.timeout(20000)});
      const data = await response.json();
      if (!response.ok || data.ok === false) {
        const error = new Error(data.message || data.error || 'HTTP '+response.status);
        error.httpStatus = response.status;
        throw error;
      }
      return data;
    };
    async function lookupBuilding(address) {
      const key = normAddress(address);
      if (!key || !/\d(?:-\d+)?$/u.test(key)) throw new Error('정확한 건물 주소 확인 필요');
      const data = await getJson('/api/search-address?keyword='+encodeURIComponent(address));
      const matches = (data.results || []).filter(item => [item.roadAddr,item.jibunAddr].some(v=>normAddress(v)===key));
      const idOf = item => [item.admCd,item.mtYn||'0',item.lnbrMnnm,item.lnbrSlno||'0'].join(':');
      if (!matches.length || new Set(matches.map(idOf)).size !== 1) throw new Error('공식 주소 일치 여부 확인 필요');
      const item = matches[0];
      if (!/^\d{10}$/u.test(String(item.admCd)) || !/^\d{1,4}$/u.test(String(item.lnbrMnnm)) || Number(item.lnbrMnnm)===0 || !/^\d{1,4}$/u.test(String(item.lnbrSlno||'0'))) throw new Error('법정동·지번 확인 필요');
      const params = new URLSearchParams({admCd:item.admCd,lnbrMnnm:item.lnbrMnnm,lnbrSlno:item.lnbrSlno||'0',mtYn:item.mtYn||'0'});
      const ledger = await getJson('/api/building-ledger?'+params.toString());
      const s = ledger.summary, req = ledger.request;
      if (!s || Number(ledger.totalCount)!==1 || !['00','0'].includes(String(ledger.resultCode))) throw new Error('표제부 단일 건물 확인 필요');
      if (!req || req.sigunguCd+req.bjdongCd!==String(item.admCd) || Number(req.bun)!==Number(item.lnbrMnnm) || Number(req.ji)!==Number(item.lnbrSlno||'0') || String(req.platGbCd)!==(String(item.mtYn)==='1'?'1':'0')) throw new Error('건축물대장 조회 지번 불일치');
      const officialAddresses = [item.roadAddr,item.jibunAddr].map(normAddress).filter(Boolean);
      if (![s.대지위치,s.도로명주소].map(normAddress).some(v=>v && officialAddresses.includes(v))) throw new Error('건축물대장 주소 불일치');
      const floor=String(s.지상층수??'').trim(), basement=String(s.지하층수??'').trim(), parking=String(s.주차대수??'').trim();
      const approval=String(s.사용승인일??'').trim();
      return {
        main_use:known(s.주용도)?formatBuildingUse(s.주용도):'',
        approval_date:/^\d{8}$/u.test(approval)?formatLedgerDate(approval):'',
        total_floor_info:/^[1-9]\d*$/u.test(floor)?'지상 '+floor+'층'+(/^[1-9]\d*$/u.test(basement)?' / 지하 '+basement+'층':''):'',
        parking:/^\d+$/u.test(parking)?'총 '+parking+'대':''
      };
    }
    function buildPatch(row, recovered, official) {
      const patch = {};
      // Do not invent option lists, room/bath counts or floor from a unit number.
      if (optionsOnly) {
        if (toTextList(row.safety).includes('실사진 확인 매물') && photoClaimUnavailable(row)) patch.safety = toTextList(row.safety).filter(v=>v!=='실사진 확인 매물');
        return patch;
      }
      const copyMissing = (field,value) => { if (missing(row[field]) && known(value)) patch[field]=value; };
      // Only the same listing's explicit records may supply unit-specific facts.
      const area=normalizeRecordedArea(recovered);
      if (missing(row.area) && area) patch.area=area;
      const dir=normalizeRecordedDirection(recovered);
      copyMissing('direction',dir);
      for (const field of ['maintenance_fee','maintenance_includes','main_use','approval_date','move_in','parking','room_bath','floor_info','total_floor_info']) copyMissing(field,recovered[field]);
      // Do not overwrite existing information or use whole-building area for a room.
      if(!isLandListing(row)) for (const field of officialFields) if (!known(patch[field])) copyMissing(field,official?.[field]);
      const existingFloor = String(row.floor_count||'').trim().match(/^(?:지상\s*)?(\d+)\s*층?$/u)?.[1] ||
        String(row.floor_info||'').match(/(?:총|지상)\s*(\d+)\s*층/u)?.[1];
      const newFloor = String(patch.total_floor_info||'').match(/^(?:총|지상)?\s*(\d+)\s*층/u)?.[1];
      if(existingFloor && newFloor && Number(existingFloor)!==Number(newFloor)) {
        delete patch.total_floor_info;
      }
      return patch;
    }
    const publishProgress = () => setRentalRepairProgress('처리 '+processed+'/'+rentals.length+'건 · 복구 '+repaired+'건 · 대장 조회 성공 '+ledgerSuccess+'개 주소 · 저장 실패 '+failures.length+'건');
    try {
      const pageSize=500;
      const columns='id,listing_number,title,category,trade_type,address,area,direction,main_use,approval_date,parking,room_bath,floor_info,total_floor_info,floor_count,move_in,maintenance_fee,maintenance_includes,legal_notice,description,summary,deposit,rent,sale_price,land_area,owner_unit,rooms,updated_at,convenience,education,safety,photos,photo_captions,photo_memo,options,staff_memo,private_memo,floor,real_unit,unit_number';
      for (let offset=0;;offset+=pageSize) {
        const {data,error}=await supabase.from('properties').select(columns).order('id',{ascending:true}).range(offset,offset+pageSize-1);
        if(error) throw error;
        rows.push(...(data||[]));
        if(!data||data.length<pageSize)break;
      }
      rentals=rows.filter(row=>/월세|전세|임대|단기|반전세/u.test(String(row.trade_type||row.category||''))&&!/매매/u.test(String(row.trade_type||'')) && (!optionsOnly||isStandardRoomRental(row.category,row.trade_type)));
      const byAddress=new Map();
      for(const row of rentals) {
        const key=normAddress(row.address)||'no-address:'+row.id;
        if(!byAddress.has(key))byAddress.set(key,[]);
        byAddress.get(key).push(row);
      }
      groups=[...byAddress.values()];
      let groupIndex=0;
      const worker=async()=>{
        while(!rentalRepairStop.current && groupIndex<groups.length) {
          const group=groups[groupIndex++];
          const recovered=group.map(recoverRentalFacts);
          const needsLedger=!optionsOnly && recovered.some(row=>officialFields.some(field=>missing(row[field])) && !isLandListing(row));
          let official=null, reason='';
          if(needsLedger) {
            if(apiFailures>=5) { reason='연속 API 장애: 재실행하여 건축물대장 조회 필요'; }
            else {
              try {
                official=await lookupBuilding(group[0].address);
                ledgerSuccess++; apiFailures=0;
              } catch(error) {
                reason=error?.message||'건축물대장 조회 실패';
                if(!error.httpStatus && /fetch|network|timeout|abort|JSON/i.test(reason) || [429,500,502,503,504].includes(error.httpStatus))apiFailures++;
              }
              await pause(200);
            }
          }
          for(let i=0;i<group.length;i++) {
            const row=group[i], patch=buildPatch(row,recovered[i],official);
            let actual=row;
            if(Object.keys(patch).length) {
              try {
                let q=supabase.from('properties').update(patch).eq('id',row.id);
                q=row.updated_at==null?q.is('updated_at',null):q.eq('updated_at',row.updated_at);
                const {data,error}=await q.select(columns);
                if(error || data?.length!==1 || !Object.keys(patch).every(key=>String(data[0][key]??'').trim()===String(patch[key]??'').trim())) throw new Error(error?.message||'저장 확인 실패 또는 동시 수정');
                actual=data[0]; repaired++; changedFields+=Object.keys(patch).length;
              } catch(error) { failures.push({number:row.listing_number||row.id,reason:error?.message||'저장 실패'}); }
            }
            const gaps=optionsOnly?[]:[...publicLegalDisclosures(actual).missing];
            if(optionsOnly && !toTextList(actual.convenience).length) gaps.push('옵션 예외 또는 실제 확인 필요');
            if(optionsOnly) for(const label of publicLegalDisclosures(actual).missing.filter(v=>['해당 층','방 수','욕실 수'].includes(v))) gaps.push(label);
            if(optionsOnly && toTextList(actual.safety).includes('실사진 확인 매물') && photoClaimUnavailable(actual)) gaps.push('실사진 표시 수정 필요');
            const existingFloor=String(actual.floor_count||'').trim().match(/^(?:지상\s*)?(\d+)\s*층?$/u)?.[1] ||
              String(actual.floor_info||'').match(/(?:총|지상)\s*(\d+)\s*층/u)?.[1] ||
              String(actual.total_floor_info||'').match(/^(?:총|지상)?\s*(\d+)\s*층/u)?.[1];
            const ledgerFloor=String(official?.total_floor_info||'').match(/^지상\s*(\d+)\s*층/u)?.[1];
            if(!isLandListing(row) && existingFloor && ledgerFloor && Number(existingFloor)!==Number(ledgerFloor)) gaps.push('기존 총층수와 건축물대장 불일치');
            if(gaps.length)unresolved.push({number:row.listing_number||row.id,address:row.address,missing:gaps,reason});
            processed++;
            if(processed%10===0)publishProgress();
          }
        }
      };
      await Promise.all([worker(),worker()]);
      stopped=processed<rentals.length;
      publishProgress();
      setRentalRepairReport({total:rentals.length,processed,repaired,changedFields,ledgerSuccess,unresolved,failures,stopped,apiFailures});
      await reload();
      setStatus((stopped?'일괄 복구 중단':'일괄 복구 완료')+': 처리 '+processed+'건, 복구 '+repaired+'건, 실제 확인 필요 '+unresolved.length+'건, 저장 실패 '+failures.length+'건.');
    } catch(error) {
      setRentalRepairReport({total:rentals.length||rows.length,processed,repaired,changedFields,ledgerSuccess,unresolved,failures:[...failures,{number:'전체 점검',reason:error?.message||'조회 실패'}],stopped:true,apiFailures});
      setStatus('일괄 점검 중단: '+(error?.message||'조회 실패'));
    } finally {setRentalRepairBusy(false);}
  }
  async function handleAddressSearch() {
    const keyword = form.address?.trim();

    if (!keyword || keyword.length < 2) {
      setStatus('주소를 2글자 이상 입력해주세요.');
      return;
    }

    try {
      setAddressSearching(true);
      setAddressResults([]);
      setSelectedAddressItem(null);

      const response = await fetch(`/api/search-address?keyword=${encodeURIComponent(keyword)}`);
      const data = await response.json();

      if (!response.ok) {
        setStatus(data.error || '주소 검색 중 오류가 발생했습니다.');
        return;
      }

      const results = data.results || [];
      setAddressResults(results);
      setStatus(results.length ? '주소 검색 결과를 선택해주세요.' : '검색된 주소가 없습니다. 동/번지를 다시 확인해주세요.');
    } catch (error) {
      setStatus('주소 검색 서버 연결 중 오류가 발생했습니다.');
    } finally {
      setAddressSearching(false);
    }
  }
  async function fetchBuildingLedger() {
    const targetAddressItem = selectedAddressRef.current;

    if (!targetAddressItem) {
      setStatus('먼저 주소검색 후 주소를 선택해주세요.');
      return;
    }

    const address = targetAddressItem.roadAddr || targetAddressItem.jibunAddr;
    const isCurrentAddress = () => selectedAddressRef.current === targetAddressItem && latestFormRef.current.address === address;
    const jibunText = String(targetAddressItem.jibunAddr || '').replace(/\s*\([^)]*\)\s*$/u, '').trim();
    const lotMatch = jibunText.match(/(?:^|\s)(산\s*)?(\d+)(?:\s*-\s*(\d+))?\s*$/u);
    const admCd = targetAddressItem.admCd;
    const lnbrMnnm = targetAddressItem.lnbrMnnm || lotMatch?.[2];
    const lnbrSlno = targetAddressItem.lnbrSlno || lotMatch?.[3] || '0';
    const mtYn = targetAddressItem.mtYn || (lotMatch?.[1] ? '1' : '0');

    if (!admCd || !lnbrMnnm) {
      setStatus('건축물대장 조회에 필요한 법정동/번지 정보가 부족합니다.');
      return;
    }

    try {
      setBuildingLedgerSearching(true);
      setStatus('건축물대장 조회 중입니다...');

      const query = new URLSearchParams({ admCd, lnbrMnnm, lnbrSlno, mtYn });
      const response = await fetch(`/api/building-ledger?${query.toString()}`);
      const data = await response.json();
      if (!isCurrentAddress()) return;

      if (!response.ok || !data.ok) {
        setStatus(data.message || '건축물대장 조회 중 오류가 발생했습니다.');
        return;
      }

      if (!data.summary) {
        setStatus('건축물대장 정보가 없습니다. 주소 또는 번지를 확인해주세요.');
        return;
      }

      const s = data.summary;
      const ledgerText = (...keys) => {
        const value = keys.map((key) => s?.[key]).find((item) => item !== undefined && item !== null && String(item).trim() !== '');
        return String(value || '').trim();
      };
      const withAreaUnit = (value) => {
        const text = String(value || '').trim();
        if (!text) return '';
        return /㎡|평|m2|m²/i.test(text) ? text : `${text}㎡`;
      };
      const approvalDate = formatLedgerDate(ledgerText('사용승인일', 'useAprDay', 'approval_date'));
      const mainUse = formatBuildingUse(ledgerText('주용도', 'mainPurpsCdNm', 'main_use'));
      const structure = ledgerText('구조', 'strctCdNm', 'structure');
      const groundFloors = ledgerText('지상층수', 'grndFlrCnt', 'floor_count');
      const basementFloors = ledgerText('지하층수', 'ugrndFlrCnt', 'basement_floor_count');
      const totalArea = withAreaUnit(ledgerText('연면적', 'totArea', 'total_area'));
      const buildingArea = withAreaUnit(ledgerText('건축면적', 'archArea', 'building_area'));
      const landArea = withAreaUnit(ledgerText('대지면적', 'platArea', 'land_area'));
      const exclusiveArea = withAreaUnit(ledgerText('전용면적', '전유부전용면적', '전유면적', 'exclusive_area'));
      const buildingName = ledgerText('건물명', '건물명칭', 'bldNm', 'building_name');
      const parkingSpaces = ledgerText('주차대수', 'parking');
      const quickTotalFloorValue = groundFloors.replace(/[^0-9.]/g, '') || groundFloors;
      const parkingValue = parkingSpaces.replace(/[^0-9.]/g, '') || parkingSpaces;
      const hasParkingCount = Boolean(parkingValue && parkingValue !== '0');
      const totalFloorInfo = [
        groundFloors ? `지상 ${groundFloors}층` : '',
        basementFloors && basementFloors !== '0' ? `지하 ${basementFloors}층` : ''
      ].filter(Boolean).join(' / ');
      const publicFloorInfo = [
        quickFloor ? `${quickFloor}층` : '',
        quickTotalFloorValue ? `총 ${quickTotalFloorValue}층` : '',
        basementFloors && basementFloors !== '0' ? `지하 ${basementFloors}층` : ''
      ].filter(Boolean).join(' / ');
      const parkingText = hasParkingCount ? `총 ${parkingValue}대` : '';

      if (quickTotalFloorValue) setQuickTotalFloor(quickTotalFloorValue);
      if (hasParkingCount) {
        setParkingTotal(parkingValue);
        setParkingChoice('주차가능');
      }

      setLatestForm((prev) => ({
        ...prev,
        approval_date: approvalDate || prev.approval_date,
        main_use: mainUse || prev.main_use,
        structure: structure || prev.structure,
        floor_count: groundFloors || prev.floor_count,
        basement_floor_count: basementFloors || prev.basement_floor_count,
        total_floor_info: totalFloorInfo || prev.total_floor_info,
        floor_info: publicFloorInfo || totalFloorInfo || prev.floor_info,
        total_area: totalArea || prev.total_area,
        building_area: buildingArea || prev.building_area,
        land_area: landArea || prev.land_area,
        parking: parkingText || prev.parking,
        building_name: buildingName || prev.building_name,
        area: exclusiveArea || prev.area
      }));

      setDetailFieldsOpen(true);
      const floorConflict = listingFloorConflict(publicFloorInfo, totalFloorInfo, groundFloors);
      setStatus(floorConflict ? `건축물대장 조회 완료. ${floorConflict}` : `건축물대장 정보가 자동 입력되었습니다. ${buildingName || mainUse || '상세정보'} 값을 확인해주세요.`);
    } catch (error) {
      if (isCurrentAddress()) {
        setStatus(`건축물대장 서버 연결 중 오류가 발생했습니다: ${error.message || '알 수 없는 오류'}`);
      }
    } finally {
      setBuildingLedgerSearching(false);
    }
  }
  function handleAdminBulkFill() {
    if (!isAdminMode) return;

    const { formPatch, adminValues, summaryValueCount } = parseAdminBulkText(bulkText);
    const parsedCount = Object.keys(formPatch).length + Object.keys(adminValues).length + Math.max(0, summaryValueCount - 1);

    if (!parsedCount) {
      setStatus('일괄입력 자료를 읽지 못했습니다. 예: 매매가: 91000 형식으로 넣어주세요.');
      return;
    }

    setLatestForm((prev) => {
      const roomCount = adminValues.roomCount || String(formPatch.room_bath || prev.room_bath || '').match(/방\s*(\d+(?:\.\d+)?)/)?.[1] || '';
      const bathCount = adminValues.bathCount || String(formPatch.room_bath || prev.room_bath || '').match(/욕실\s*(\d+(?:\.\d+)?)/)?.[1] || '';
      const roomBath = adminValues.roomCount || adminValues.bathCount
        ? `방 ${roomCount || 0} / 욕실 ${bathCount || 0}`
        : formPatch.room_bath;

      return {
        ...prev,
        ...formPatch,
        ...(roomBath ? { room_bath: roomBath } : {})
      };
    });

    if (formPatch.floor_info) {
      const floorMatch = String(formPatch.floor_info).match(/(?:해당\s*)?(\d+)\s*층?/);
      if (floorMatch?.[1]) setQuickFloor(floorMatch[1]);
    }
    if (formPatch.direction) {
      const directionOnly = String(formPatch.direction).match(
        /^(동향|서향|남향|북향|남동향|남서향|북동향|북서향)/u
      )?.[1] || formPatch.direction;

      setDirectionChoice(directionOnly);
    }
    if (adminValues.roomCount) setQuickRoomCount(adminValues.roomCount);
    if (adminValues.bathCount) setQuickBathCount(adminValues.bathCount);
    if (formPatch.move_in) {
      const hasDate = /\d{4}[-./년]\s*\d{1,2}/.test(formPatch.move_in);
      setMoveInChoice(hasDate ? '날짜 직접입력' : formPatch.move_in);
      setMoveInDate(hasDate ? formPatch.move_in : '');
    }
    if (formPatch.maintenance_includes) setMaintenanceItemsText(formPatch.maintenance_includes);

    setStatus(`대표 관리자 일괄입력 ${parsedCount}개 항목을 자동 채웠습니다. 사진 확인 후 저장을 누르세요.`);
  }
async function handleDaangnExcelDownload(selectedOverride = null) {
  const selectedProperty = selectedOverride?.id
    ? selectedOverride
    : adminDetailProperty || properties.find((item) => item.id === editingId);

  if (!selectedProperty?.id) {
    const message = '당근에 보낼 매물을 먼저 선택하세요.';
    setStatus(message);
    window.alert(message);
    return;
  }

  try {
    setDaangnPreparationResult({
      status: 'preparing',
      property: selectedProperty,
      title: selectedProperty.title || '선택 매물',
      message: '당근 실제 광고 작성 화면으로 매물자료를 전송하고 있습니다.'
    });
    setAdvertisingPropertyId(selectedProperty.id);
    setAdminDetailProperty(selectedProperty);
    setAdminDetailTab('ad');

    const result = await prepareDaangnPosting(selectedProperty, setStatus);
    const warnings = [
      !result.copied ? '클립보드 권한이 차단되어 문구를 자동 복사하지 못했습니다.' : '',
      !result.connectorConnected ? 'kan-ad-connector 확장프로그램을 찾지 못해 자동 사진 첨부를 시작하지 못했습니다.' : ''
    ].filter(Boolean);
    const message = warnings.length
      ? `당근 자동등록 준비 실패. ${warnings.join(' ')}`
      : `당근 자동등록을 시작했습니다. 원본 사진 URL ${result.photoCount}개와 제목·내용·링크를 전달했습니다.`;
    setDaangnPreparationResult({
      ...result,
      status: warnings.length ? 'warning' : 'complete',
      property: selectedProperty,
      message,
      warnings
    });
    setStatus(message);
  } catch (error) {
    console.error('당근 게시자료 준비 실패:', error);
    const reason = error?.message || '알 수 없는 오류';
    const message = `당근 게시자료 준비에 실패했습니다: ${reason}`;
    setDaangnPreparationResult({
      status: 'error',
      property: selectedProperty,
      title: selectedProperty.title || '선택 매물',
      message,
      error: reason
    });
    setStatus(message);
  }
}

async function retryDaangnCopy() {
  if (!daangnPreparationResult?.text) return;
  const copied = await copyAdvertisementText(daangnPreparationResult.text);
  setDaangnPreparationResult((current) => ({
    ...current,
    copied,
    copyRetryMessage: copied
      ? '당근 문구를 클립보드에 복사했습니다.'
      : '클립보드 권한이 차단되었습니다. 아래 미리보기에서 문구를 직접 복사하세요.'
  }));
}

function compactPublishText(value) {
  return String(value || '').replace(/\s+/g, ' ').trim();
}

function removeConsecutiveDuplicateWords(value) {
  const words = compactPublishText(value).split(' ').filter(Boolean);

  return words
    .filter((word, index) => index === 0 || word !== words[index - 1])
    .join(' ');
}

function cleanBlogBodyStart(value) {
  return String(value || '').replace(/^\s*니다[.．]?\s*/u, '').trimStart();
}

function getPublishDong(address) {
  const text = compactPublishText(address)
    .replace('경상북도', '')
    .replace('구미시', '')
    .trim();

  const match = text.match(/([가-힣0-9]+(?:동|읍|면|리))/);
  return match ? match[1] : '';
}

function getPublishPropertyType(data) {
  return compactPublishText(data.category || '');
}

function formatPublishMoney(value) {
  const text = compactPublishText(value);
  return text ? normalizeManwon(text) : '-';
}

function getPublishPriceText(data) {
  const tradeType = compactPublishText(data.trade_type || quickTradeType || '월세');

  if (tradeType.includes('매매')) {
    return `매매가 ${formatPublishMoney(data.sale_price || data.deposit)}`;
  }

  if (tradeType.includes('전세') && !tradeType.includes('반전세')) {
    return `전세금 ${formatPublishMoney(data.deposit)}`;
  }

  if (tradeType.includes('반전세')) {
    return `반전세 ${formatPublishMoney(data.deposit)} / 월세 ${formatPublishMoney(data.rent)}`;
  }

  return `보증금 ${formatPublishMoney(data.deposit)} / 월세 ${formatPublishMoney(data.rent)}`;
}

function makePublishTag(value) {
  return String(value || '')
    .replace(/[#\s]/g, '')
    .replace(/[^0-9A-Za-z가-힣_]/g, '');
}

function getPublishSnapshot() {
  const sourceForm = latestFormRef.current || form;
  const category = isStaffMode ? quickRoomType : (sourceForm.category || '');
  const tradeType = isStaffMode ? quickTradeType : (sourceForm.trade_type || '');

  const floorInfo = isStaffMode
    ? [
        quickShowUnit && quickUnit ? quickUnit : '',
        quickFloor ? `${quickFloor}층` : '',
        quickTotalFloor ? `총 ${quickTotalFloor}층` : ''
      ].filter(Boolean).join(' / ')
    : sourceForm.floor_info;

  const moveInText = isStaffMode
    ? (moveInChoice === '날짜 직접입력' ? (moveInDate || '날짜협의') : moveInChoice)
    : sourceForm.move_in;

  const parkingText = isStaffMode
    ? [
        parkingTotal ? `총 ${parkingTotal}대` : '',
        parkingPerUnit ? `세대당 ${parkingPerUnit}대` : '',
        parkingChoice,
        parkingMemo
      ].filter(Boolean).join(' / ')
    : sourceForm.parking;

  const entry = resolveListingEntry(sourceForm, category, tradeType);
  const directionText = entry.proposedDirection ? '' : formatListingDirection(entry.direction, category, sourceForm.main_use);

  const maintenanceText = isStaffMode
    ? (maintenanceType === "관리비없음" ? "관리비 없음" : maintenanceType === "확인필요" ? "관리비 확인 필요" : `관리비 ${normalizeManwon(sourceForm.maintenance_fee) || "확인 필요"} ${maintenanceType === "관리비포함" ? "포함" : "별도"}`)
    : sourceForm.maintenance_fee;

  return {
    ...sourceForm,
    category,
    trade_type: tradeType,
    floor_info: floorInfo || sourceForm.floor_info,
    move_in: moveInText || sourceForm.move_in,
    parking: parkingText || sourceForm.parking,
    area: entry.proposedArea ? '' : entry.area,
    direction: directionText,
    maintenance_fee: maintenanceText || sourceForm.maintenance_fee,
    maintenance_includes: isStaffMode ? (sourceForm.maintenance_includes || maintenanceItemsText) : sourceForm.maintenance_includes,
    room_bath: sourceForm.room_bath || ROOM_BATH_DEFAULTS[category] || '',
    photos: linesToArray(sourceForm.photosText)
  };
}

function buildPublishTags(data, extraTags = []) {
  const dong = getPublishDong(data.address);
  const propertyType = getPublishPropertyType(data);
  const tradeType = compactPublishText(data.trade_type || '월세');

  const seeds = [
    '구미원룸',
    tradeType.includes('월세') ? '구미원룸월세' : '',
    `구미${propertyType}`,
    dong ? `${dong}${propertyType}` : '',
    dong ? `구미${dong}${propertyType}` : '',
    `${propertyType}${tradeType}`,
    '구미부동산',
    '칸공인중개사',
    ...extraTags
  ];

  return [...new Set(seeds.map(makePublishTag).filter(Boolean))]
    .map((tag) => `#${tag}`)
    .join(' ');
}

function buildBlogPublishData() {
  const data = getPublishSnapshot();

  return buildNaverBlogAd({
    ...data,
    photos: Array.isArray(data.photos) ? data.photos : linesToArray(data.photosText),
    convenience: linesToArray(data.convenienceText),
    safety: linesToArray(data.safetyText),
    education: linesToArray(data.educationText),
    maintenance_includes: data.maintenance_includes
  });
}
function buildInstagramPublishData() {
  const data = getPublishSnapshot();
  const dong = getPublishDong(data.address);
  const locationTitle = dong ? `구미 ${dong}` : '구미';
  const propertyType = getPublishPropertyType(data);
  const tradeType = compactPublishText(data.trade_type || '월세');
  const priceText = getPublishPriceText(data);
  const photos = Array.isArray(data.photos) ? data.photos : linesToArray(data.photosText);

  const body = [
    `🔥 ${locationTitle} ${propertyType} ${tradeType}`,
    getPublicPropertyNumber(data) ? `매물번호 ${getPublicPropertyNumber(data)}` : '',
    priceText,
    `📍 위치: ${data.address || locationTitle}`,
    `📐 면적: ${data.area || '확인 필요'}`,
    `🏢 층수: ${data.floor_info || '확인 필요'}`,
    `🚗 주차: ${data.parking || '확인 필요'}`,
    `🗓 입주: ${data.move_in || '즉시입주 협의'}`,
    data.summary ? `✨ ${data.summary}` : '✨ 실사진 확인 매물, 빠른 안내 가능합니다.',
    `문의 ${OFFICE.phone}`
  ].filter(Boolean).join('\n');

  return {
    body: buildLegalInstagramCaption(buildBlogPublishData(), ''),
    tags: buildPublishTags(data, ['구미월세', '구미방구하기', '구미자취방']),
    photos: photos.join('\n')
  };
}

async function handleCopy(label, text) {
  const copyText = String(text ?? '').trim();

  if (!copyText) {
    const message = `${label} 내용이 없습니다.`;
    setStatus(message);
    window.alert(message);
    return;
  }

  let textarea = null;

  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(copyText);
    } else {
      textarea = document.createElement('textarea');
      textarea.value = copyText;
      textarea.setAttribute('readonly', '');
      textarea.style.position = 'fixed';
      textarea.style.left = '-9999px';
      textarea.style.opacity = '0';

      document.body.appendChild(textarea);
      textarea.focus();
      textarea.select();

      const copied = document.execCommand('copy');

      if (!copied) {
        throw new Error('복사 명령이 실행되지 않았습니다.');
      }
    }

    const message = `${label} 복사가 완료되었습니다.`;
    setStatus(message);
    window.alert(message);
  } catch (error) {
    console.error(`${label} 복사 실패`, error);

    const message =
      `${label} 복사에 실패했습니다. 내용을 직접 선택해서 복사해주세요.`;

    setStatus(message);
    window.alert(message);
  } finally {
    if (textarea?.parentNode) {
      textarea.parentNode.removeChild(textarea);
    }
  }
}

const blogPublishData = buildBlogPublishData();
const instagramPublishData = buildInstagramPublishData();
function handleBlogPublishCopy(label, text) {
  if (!approveAdvertisementCopy(blogPublishData, setStatus)) return;
  handleCopy(label, text);
}
function startEdit(property, returnToDetail = false) {
  if (!property?.id || (isAdminMode && !canEditExisting)) {
    setStatus('수정할 매물 또는 대표 관리자 권한을 확인해주세요.');
    return;
  }
  if (
    isStaffMode &&
    (
      !currentStaff?.code ||
      String(property.staff_code || '') !== String(currentStaff.code)
    )
  ) {
    setStatus('본인이 등록한 매물만 수정할 수 있습니다.');
    return;
  }

if (isAdminMode) {
  selectAdminView('register');
}

directEditReturnRef.current = canEditExisting && returnToDetail;
setEditingId(property.id);
setStaffView('register');
setStaffStep(0);
setEntryMode(isStaffMode ? 'simple' : 'detail');
  setDuplicateWarning(null);
    setAdminDetailProperty(property);
    setAdminDetailTab('public');
    setBulkText('');
    const editForm = propertyToForm(recoverRentalFacts(property));
    latestFormRef.current = editForm;
    setLatestForm(editForm);
    setQuickRoomType(property.category || '원룸');
    setQuickTradeType(property.trade_type || '월세');
    const maintenance = getMaintenanceInfo(property.maintenance_fee);
    if (maintenance.display.includes('포함')) setMaintenanceType('관리비포함');
    else if (maintenance.display.includes('없음')) setMaintenanceType('관리비없음');
    else if (maintenance.display.includes('확인')) setMaintenanceType('확인필요');
    else setMaintenanceType('관리비별도');
    setMaintenanceItemsText(maintenance.includedItems.join('\n'));
    const floorText = String(property.floor_info || '');
    setQuickShowUnit(/호/.test(floorText));
    setQuickUnit(
      property.real_unit ||
      floorText.match(/내부호수\s*:\s*(\d+\s*호?)/)?.[1]?.replace(/\s+/g, '') ||
      floorText.match(/(\d+\s*호)/)?.[1]?.replace(/\s+/g, '') ||
      ''
    );
    setQuickFloor(floorText.split('/').map(v=>v.trim()).find(v=>/^\d+\s*층$/u.test(v))?.match(/\d+/u)?.[0] || '');
    setQuickTotalFloor(String(property.floor_count || '').match(/^\d+$/u)?.[0] || String(property.total_floor_info || '').match(/(?:지상|총)\s*(\d+)\s*층/u)?.[1] || floorText.match(/(?:총|지상)\s*(\d+)\s*층/u)?.[1] || '');
    const existingCounts = readAdminRoomCounts(property.room_bath);
    setQuickRoomCount(existingCounts.rooms);
    setQuickBathCount(existingCounts.baths);
    const savedDirection = String(property.direction || '').match(
      /^(남동향|남서향|북동향|북서향|동향|서향|남향|북향)/u
    )?.[1] || '확인필요';
    setDirectionChoice(savedDirection);
    setMoveInChoice(property.move_in?.match(/\d{4}/) ? '날짜 직접입력' : (property.move_in || '공실 확인 필요'));
    setMoveInDate(property.move_in?.match(/\d{4}/) ? property.move_in : '');
    const oldParking = String(property.parking || '');
    setParkingTotal(oldParking.match(/(?:총\s*)?(\d+)\s*대/u)?.[1] || '');
    setParkingPerUnit(oldParking.match(/세대당\s*(\d+(?:\.\d+)?)\s*대/u)?.[1] || '');
    setParkingMemo('');
    setParkingChoice(PARKING_OPTIONS.find(v => oldParking.split('/').map(x => x.trim()).includes(v)) || '');
    setHeatingChoice(linesToArray(property.convenience).find((item) => item.startsWith('난방:'))?.replace('난방:', '').trim() || '확인필요');
    setElevatorChoice(property.elevator || '확인필요');
    setPostStatusLabel(property.status === 'published' ? '공개중' : property.status === 'hold' ? '비공개' : '임시저장');
    setAddressResults([]);
    setSelectedAddressItem(null);
    setDetailFieldsOpen(true);
    setStatus('선택한 매물을 수정 중입니다.');
    requestAnimationFrame(() => {
  requestAnimationFrame(() => {
    document.querySelector('.property-form')?.scrollIntoView({
      behavior: 'auto',
      block: 'start',
    });
  });
});
  }

  function resetForm() {
    directEditReturnRef.current = false;
    const nextForm = {
      ...emptyForm,
      status: 'published',
      ...(isStaffMode ? { convenienceText: ROOM_STANDARD_OPTIONS.join('\n'), safetyText: '', educationText: '' } : {})
    };
    setEditingId(null);
    latestFormRef.current = nextForm;
    setLatestForm(nextForm);
    setBulkText('');
    setPublishTab('');
    setQuickRoomType('원룸');
    setQuickTradeType('월세');
    setMaintenanceType('관리비별도');
    setMaintenanceItemsText('');
    setQuickFloor('');
    setQuickTotalFloor('');
    setQuickUnit('');
    setQuickShowUnit(false);
    setQuickRoomCount('1');
    setQuickBathCount('1');
    setDirectionChoice('확인필요');
    setMoveInChoice('즉시입주');
    setMoveInDate('');
    setParkingChoice('주차 확인 필요');
    setParkingTotal('');
    setParkingPerUnit('');
    setParkingMemo('');
    setHeatingChoice('확인필요');
    setElevatorChoice('확인필요');
    setPostStatusLabel(POST_STATUS_OPTIONS[0].label);
    setPhotoEnhanceByUrl({});
    setPhotoSourceByUrl({});
    setDuplicateWarning(null);
    setStaffStep(0);
    setAdminDetailProperty(null);
    setAdminDetailTab('public');
    setAddressResults([]);
    setSelectedAddressItem(null);
    setDetailFieldsOpen(false);
    setStatus('새 매물 등록 상태입니다.');
  }
  function cancelExistingEdit() {
    const returnProperty = canEditExisting && directEditReturnRef.current ? adminDetailProperty : null;
    resetForm();
    if (returnProperty?.id) {
      selectAdminView('manage');
      setAdminDetailProperty(returnProperty);
      setAdminDetailTab('public');
      setStatus('수정을 취소했습니다. 기존 매물은 변경되지 않았습니다.');
    }
  }
  function autoEditPhoto(file, { enhanceLevel = 'none' } = {}) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      const img = new Image();

      const resolveEnhanceLevel = (value) => {
        const level = String(value || 'none').toLowerCase();

        if (/strong|high|level3|stage3|3단|^3$/u.test(level)) {
          return 'strong';
        }

        if (/bright|medium|level2|stage2|2단|^2$/u.test(level)) {
          return 'bright';
        }

        if (/natural|low|level1|stage1|1단|^1$/u.test(level)) {
          return 'natural';
        }

        return 'none';
      };

      const levelKey = resolveEnhanceLevel(enhanceLevel);

      const enhanceConfigs = {
        none: {
          filter: 'none',
          gamma: 1,
          shadowLift: 0,
          exposure: 1,
          maxCorrection: 0,
        },
        natural: {
          filter: 'contrast(1.03) saturate(1.05)',
          gamma: 0.92,
          shadowLift: 0.04,
          exposure: 1.05,
          maxCorrection: 3,
        },
        bright: {
          filter: 'contrast(1.05) saturate(1.08)',
          gamma: 0.82,
          shadowLift: 0.09,
          exposure: 1.12,
          maxCorrection: 5,
        },
        strong: {
          filter: 'contrast(1.07) saturate(1.12)',
          gamma: 0.72,
          shadowLift: 0.15,
          exposure: 1.22,
          maxCorrection: 7,
        },
      };

      const config = enhanceConfigs[levelKey];

      const clamp = (value, min, max) =>
        Math.max(min, Math.min(max, value));

      /*
       * 문틀·창틀·천장선·바닥선의 방향을 분석해
       * 신뢰도가 높은 경우에만 사진 기울기를 교정합니다.
       */
      const detectStraightenAngle = (source, maxCorrection) => {
        if (!maxCorrection) return 0;

        try {
          const sourceWidth =
            source.naturalWidth || source.width;

          const sourceHeight =
            source.naturalHeight || source.height;

          if (!sourceWidth || !sourceHeight) return 0;

          const analysisMaxSide = 360;

          const analysisScale = Math.min(
            analysisMaxSide / sourceWidth,
            analysisMaxSide / sourceHeight,
            1
          );

          const analysisWidth = Math.max(
            80,
            Math.round(sourceWidth * analysisScale)
          );

          const analysisHeight = Math.max(
            80,
            Math.round(sourceHeight * analysisScale)
          );

          const analysisCanvas =
            document.createElement('canvas');

          analysisCanvas.width = analysisWidth;
          analysisCanvas.height = analysisHeight;

          const analysisContext =
            analysisCanvas.getContext('2d', {
              willReadFrequently: true,
            });

          if (!analysisContext) return 0;

          analysisContext.drawImage(
            source,
            0,
            0,
            analysisWidth,
            analysisHeight
          );

          const imageData = analysisContext.getImageData(
            0,
            0,
            analysisWidth,
            analysisHeight
          );

          const pixels = imageData.data;

          const gray = new Float32Array(
            analysisWidth * analysisHeight
          );

          for (
            let pixelIndex = 0, grayIndex = 0;
            pixelIndex < pixels.length;
            pixelIndex += 4, grayIndex += 1
          ) {
            gray[grayIndex] =
              pixels[pixelIndex] * 0.299 +
              pixels[pixelIndex + 1] * 0.587 +
              pixels[pixelIndex + 2] * 0.114;
          }

          const detectLimit = Math.min(
            10,
            maxCorrection + 3
          );

          const binSize = 0.25;

          const histogram = new Float64Array(
            Math.ceil((detectLimit * 2) / binSize) + 1
          );

          let totalWeight = 0;
          let edgeCount = 0;

          for (
            let y = 1;
            y < analysisHeight - 1;
            y += 1
          ) {
            for (
              let x = 1;
              x < analysisWidth - 1;
              x += 1
            ) {
              const topLeft =
                gray[(y - 1) * analysisWidth + x - 1];

              const top =
                gray[(y - 1) * analysisWidth + x];

              const topRight =
                gray[(y - 1) * analysisWidth + x + 1];

              const left =
                gray[y * analysisWidth + x - 1];

              const right =
                gray[y * analysisWidth + x + 1];

              const bottomLeft =
                gray[(y + 1) * analysisWidth + x - 1];

              const bottom =
                gray[(y + 1) * analysisWidth + x];

              const bottomRight =
                gray[(y + 1) * analysisWidth + x + 1];

              const gradientX =
                -topLeft -
                2 * left -
                bottomLeft +
                topRight +
                2 * right +
                bottomRight;

              const gradientY =
                -topLeft -
                2 * top -
                topRight +
                bottomLeft +
                2 * bottom +
                bottomRight;

              const magnitude = Math.hypot(
                gradientX,
                gradientY
              );

              if (magnitude < 90) continue;

              let lineAngle =
                (Math.atan2(gradientY, gradientX) *
                  180) /
                  Math.PI +
                90;

              while (lineAngle >= 90) {
                lineAngle -= 180;
              }

              while (lineAngle < -90) {
                lineAngle += 180;
              }

              let tilt = null;

              // 수평에 가까운 선
              if (Math.abs(lineAngle) <= 14) {
                tilt = lineAngle;
              }
              // 수직에 가까운 선
              else if (
                Math.abs(Math.abs(lineAngle) - 90) <= 14
              ) {
                tilt =
                  lineAngle < 0
                    ? lineAngle + 90
                    : lineAngle - 90;
              }

              if (
                tilt === null ||
                Math.abs(tilt) > detectLimit
              ) {
                continue;
              }

              const binIndex = Math.round(
                (tilt + detectLimit) / binSize
              );

              const weight = Math.min(magnitude, 900);

              histogram[binIndex] += weight;
              totalWeight += weight;
              edgeCount += 1;
            }
          }

          if (
            edgeCount < 100 ||
            totalWeight <= 0
          ) {
            return 0;
          }

          let peakIndex = 0;

          for (
            let index = 1;
            index < histogram.length;
            index += 1
          ) {
            if (
              histogram[index] >
              histogram[peakIndex]
            ) {
              peakIndex = index;
            }
          }

          const confidenceWindow =
            Math.max(2, Math.round(1 / binSize));

          let neighborhoodWeight = 0;

          for (
            let index = Math.max(
              0,
              peakIndex - confidenceWindow
            );
            index <=
            Math.min(
              histogram.length - 1,
              peakIndex + confidenceWindow
            );
            index += 1
          ) {
            neighborhoodWeight += histogram[index];
          }

          const confidence =
            neighborhoodWeight / totalWeight;

          /*
           * 직선 분석 신뢰도가 낮으면
           * 정상 사진을 잘못 돌리지 않습니다.
           */
          if (confidence < 0.12) {
            return 0;
          }

          let weightedAngle = 0;
          let weightedTotal = 0;

          for (
            let index = Math.max(
              0,
              peakIndex - confidenceWindow
            );
            index <=
            Math.min(
              histogram.length - 1,
              peakIndex + confidenceWindow
            );
            index += 1
          ) {
            const angle =
              index * binSize - detectLimit;

            weightedAngle +=
              angle * histogram[index];

            weightedTotal += histogram[index];
          }

          if (!weightedTotal) return 0;

          const detectedTilt =
            weightedAngle / weightedTotal;

          if (Math.abs(detectedTilt) < 0.35) {
            return 0;
          }

          return clamp(
            -detectedTilt,
            -maxCorrection,
            maxCorrection
          );
        } catch (error) {
          console.warn(
            '사진 수평 자동분석 생략:',
            error
          );

          return 0;
        }
      };

      const applyToneCorrection = (
        context,
        width,
        height,
        toneConfig
      ) => {
        if (levelKey === 'none') return;

        const imageData = context.getImageData(
          0,
          0,
          width,
          height
        );

        const pixels = imageData.data;

        for (
          let index = 0;
          index < pixels.length;
          index += 4
        ) {
          for (
            let channel = 0;
            channel < 3;
            channel += 1
          ) {
            let value =
              pixels[index + channel] / 255;

            /*
             * 감마 보정으로 중간 밝기를 올리고,
             * shadowLift로 어두운 부분을 더 밝게 합니다.
             */
            value = Math.pow(
              value,
              toneConfig.gamma
            );

            value +=
              toneConfig.shadowLift *
              Math.pow(1 - value, 2);

            /*
             * 하이라이트가 하얗게 날아가지 않도록
             * 1을 넘지 않는 방식으로 노출을 높입니다.
             */
            value =
              1 -
              Math.pow(
                Math.max(0, 1 - value),
                toneConfig.exposure
              );

            pixels[index + channel] = Math.round(
              clamp(value * 255, 0, 255)
            );
          }
        }

        context.putImageData(imageData, 0, 0);
      };

      reader.onload = (event) => {
        img.onload = () => {
          try {
            const maxWidth = 1600;
            const maxHeight = 1200;

            let width =
              img.naturalWidth || img.width;

            let height =
              img.naturalHeight || img.height;

            const ratio = Math.min(
              maxWidth / width,
              maxHeight / height,
              1
            );

            width = Math.round(width * ratio);
            height = Math.round(height * ratio);

            const canvas =
              document.createElement('canvas');

            const ctx = canvas.getContext('2d', {
              willReadFrequently: true,
            });

            if (!ctx) {
              reject(
                new Error(
                  '사진 보정 화면을 만들 수 없습니다.'
                )
              );
              return;
            }

            canvas.width = width;
            canvas.height = height;

            const correctionAngle =
              detectStraightenAngle(
                img,
                config.maxCorrection
              );

            const radians =
              (correctionAngle * Math.PI) / 180;

            const cosine = Math.abs(
              Math.cos(radians)
            );

            const sine = Math.abs(
              Math.sin(radians)
            );

            /*
             * 회전 후 모서리에 빈 공간이 생기지 않도록
             * 필요한 만큼 자동 확대하고 바깥 부분을 자릅니다.
             */
            const coverScale = correctionAngle
              ? Math.max(
                  (width * cosine +
                    height * sine) /
                    width,
                  (width * sine +
                    height * cosine) /
                    height
                )
              : 1;

            ctx.save();

            ctx.translate(
              width / 2,
              height / 2
            );

            ctx.rotate(radians);

            ctx.scale(
              coverScale,
              coverScale
            );

            ctx.filter = config.filter;

            ctx.drawImage(
              img,
              -width / 2,
              -height / 2,
              width,
              height
            );

            ctx.restore();
            ctx.filter = 'none';

            applyToneCorrection(
              ctx,
              width,
              height,
              config
            );

            canvas.toBlob(
              (blob) => {
                if (!blob) {
                  reject(
                    new Error(
                      '사진 자동편집에 실패했습니다.'
                    )
                  );
                  return;
                }

                const newName =
                  file.name.replace(
                    /\.[^/.]+$/u,
                    ''
                  ) + '.jpg';

                const editedFile = new File(
                  [blob],
                  newName,
                  {
                    type: 'image/jpeg',
                    lastModified: Date.now(),
                  }
                );

                resolve(editedFile);
              },
              'image/jpeg',
              0.9
            );
          } catch (error) {
            reject(error);
          }
        };

        img.onerror = () =>
          reject(
            new Error(
              '사진 파일을 불러오지 못했습니다.'
            )
          );

        img.src = event.target.result;
      };

      reader.onerror = () =>
        reject(
          new Error(
            '사진 파일 읽기에 실패했습니다.'
          )
        );

      reader.readAsDataURL(file);
    });
  }
  async function uploadPhotoFiles(fileList) {
   const originalFiles = Array.from(fileList || []).filter((file) => file.type.startsWith('image/'));
const files = await Promise.all(
  originalFiles.map((file) =>
    autoEditPhoto(file, {
      enhanceLevel: photoEnhanceLevel,
    })
  )
);

    if (!files.length) {
      setStatus('업로드할 사진 파일이 없습니다. JPG, PNG 같은 이미지 파일을 선택하세요.');
      return;
    }

    if (!isSupabaseReady) {
      setStatus('Supabase 연결 전에는 사진 업로드가 되지 않습니다.');
      return;
    }

    setStatus(`사진 ${files.length}장을 업로드 중입니다. 잠시 기다려주세요.`);

    const uploadedUrls = [];

    for (const [index, file] of files.entries()) {
      const rawExt = file.name.split('.').pop() || 'jpg';
      const ext = rawExt.toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg';
      const uniqueId =
        typeof crypto !== 'undefined' && crypto.randomUUID
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const filePath = `properties/${uniqueId}-${index}.${ext}`;

      const { error: uploadError } = await supabase.storage
        .from('property-images')
        .upload(filePath, file, {
          cacheControl: '3600',
          upsert: false,
          contentType: file.type || 'image/jpeg'
        });

      if (uploadError) {
        setStatus(`사진 업로드 실패: ${uploadError.message}`);
        return;
      }

      const { data } = supabase.storage.from('property-images').getPublicUrl(filePath);
      if (data?.publicUrl) uploadedUrls.push({ url: data.publicUrl, originalFile: originalFiles[index] });
    }

    setLatestForm((prev) => {
      const before = linesToArray(prev.photosText);
      return { ...prev, photosText: [...before, ...uploadedUrls.map((item) => item.url)].join('\n') };
    });
    setPhotoEnhanceByUrl((prev) => ({
      ...prev,
      ...Object.fromEntries(uploadedUrls.map((item) => [item.url, photoEnhanceLevel]))
    }));
    setPhotoSourceByUrl((prev) => ({
      ...prev,
      ...Object.fromEntries(uploadedUrls.map((item) => [item.url, item.originalFile]))
    }));

    setStatus(`사진 ${uploadedUrls.length}장 업로드 완료. 매물 등록/수정 저장을 눌러야 홈페이지에 최종 반영됩니다.`);
  }

  async function reprocessPhoto(src, nextLevel) {
    const originalFile = photoSourceByUrl[src];
    if (!originalFile) {
      setPhotoEnhanceByUrl((prev) => ({ ...prev, [src]: nextLevel }));
      setStatus('이 사진은 기존 URL 사진이라 새 보정값만 표시됩니다. 새로 업로드한 사진만 다시 보정할 수 있습니다.');
      return;
    }

    if (!isSupabaseReady) {
      setStatus('Supabase 연결 전에는 사진별 재보정 업로드가 되지 않습니다.');
      return;
    }

    setStatus('선택한 사진만 다시 보정 중입니다.');
    const editedFile = await autoEditPhoto(originalFile, {
      enhanceLevel: nextLevel,
    });
    const uniqueId =
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const filePath = `properties/${uniqueId}-reedit.jpg`;
    const { error: uploadError } = await supabase.storage
      .from('property-images')
      .upload(filePath, editedFile, {
        cacheControl: '3600',
        upsert: false,
        contentType: 'image/jpeg'
      });
    if (uploadError) {
      setStatus(`사진 재보정 실패: ${uploadError.message}`);
      return;
    }
    const { data } = supabase.storage.from('property-images').getPublicUrl(filePath);
    const nextUrl = data?.publicUrl;
    if (!nextUrl) {
      setStatus('사진 재보정 URL 생성에 실패했습니다.');
      return;
    }
    setLatestForm((prev) => ({
      ...prev,
      photosText: linesToArray(prev.photosText).map((url) => (url === src ? nextUrl : url)).join('\n')
    }));
    setPhotoSourceByUrl((prev) => {
      const next = { ...prev, [nextUrl]: originalFile };
      delete next[src];
      return next;
    });
    setPhotoEnhanceByUrl((prev) => {
      const next = { ...prev, [nextUrl]: nextLevel };
      delete next[src];
      return next;
    });
    setStatus('선택한 사진만 다시 보정했습니다.');
  }

  function removePhoto(index) {
    setLatestForm((prev) => {
      const next = linesToArray(prev.photosText);
      next.splice(index, 1);
      return { ...prev, photosText: next.join('\n') };
    });
  }

  function movePhoto(index, direction) {
    setLatestForm((prev) => {
      const next = linesToArray(prev.photosText);
      const target = index + direction;
      if (target < 0 || target >= next.length) return prev;
      [next[index], next[target]] = [next[target], next[index]];
      return { ...prev, photosText: next.join('\n') };
    });
  }
function reorderPhoto(fromIndex, toIndex) {
  if (fromIndex === toIndex) return;

  setLatestForm((prev) => {
    const next = linesToArray(prev.photosText);
    const [moved] = next.splice(fromIndex, 1);
    next.splice(toIndex, 0, moved);

    return { ...prev, photosText: next.join('\n') };
  });
}
async function deleteDuplicateProperty(property) {
  if (!property?.id) {
    window.alert('삭제할 매물 정보가 없습니다.');
    return;
  }
  const confirmed = window.confirm(
    `이 매물을 삭제하시겠습니까?\n\n` +
    `매물명: ${property.title || '제목 없음'}\n` +
    `주소: ${property.address || '-'}\n` +
    `호수: ${property.real_unit || property.floor_info || '-'}\n\n` +
    `삭제 후에는 되돌릴 수 없습니다.`
  );
  if (!confirmed) return;
  try {
    setStatus('중복 매물을 삭제하고 있습니다.');
    const { error } = await supabase
      .from('properties')
      .delete()
      .eq('id', property.id);

    if (error) throw error;
    try {
  const savedItems = JSON.parse(
    localStorage.getItem('kanDuplicateReviewItems') || '[]'
  );

  const nextItems = savedItems.filter(
    (item) => String(item?.id) !== String(property?.id)
  );

  localStorage.setItem(
    'kanDuplicateReviewItems',
    JSON.stringify(nextItems)
  );
} catch (storageError) {
  console.error('중복매물 기록 삭제 실패:', storageError);
}
    setStatus('중복 매물을 삭제했습니다.');
    if (typeof reload === 'function') {
      await reload();
    }
  } catch (error) {
    console.error('중복 매물 삭제 실패:', error);
    setStatus(`삭제하지 못했습니다: ${error?.message || '알 수 없는 오류'}`);
  }
}
  async function saveProperty(e, forceDuplicateSave = false) {
    e?.preventDefault?.();
    setStatus('저장 중입니다.');
    if (forceDuplicateSave) setDuplicateWarning(null);

    const sourceForm = latestFormRef.current || form;
    if (editingId && !canEditExisting && !(isStaffMode && isAdmin && currentStaff?.code && String(sourceForm.staff_code || '') === String(currentStaff.code))) {
      setStatus('이 매물을 수정할 권한이 없습니다.');
      return;
    }
    const maintenanceAmount = normalizeManwon(sourceForm.maintenance_fee);
    const maintenanceItems = linesToArray(maintenanceItemsText);
    const maintenanceItemSuffix = maintenanceItems.length ? ` (포함 항목: ${maintenanceItems.join(', ')})` : '';
    const maintenanceText =
      maintenanceType === '관리비포함'
        ? `관리비 ${maintenanceAmount ? `${maintenanceAmount} 포함` : '포함'}${maintenanceItemSuffix}`
        : maintenanceType === '관리비별도'
        ? (maintenanceAmount ? `관리비 ${maintenanceAmount} 별도${maintenanceItemSuffix}` : `관리비 확인 필요${maintenanceItemSuffix}`)
        : maintenanceType === '관리비없음'
        ? '관리비 없음'
        : '관리비 확인 필요';
    const floorInfo = [
      quickShowUnit && quickUnit ? quickUnit : '',
      quickFloor ? `${quickFloor}층` : '',
      quickTotalFloor ? `총 ${quickTotalFloor}층` : ''
    ].filter(Boolean).join(' / ');
    const storedFloorInfo = floorInfo;
    const roomBathText = quickRoomCount || quickBathCount ? `방 ${quickRoomCount || 0} / 욕실 ${quickBathCount || 0}` : '';
    const floorConflict = listingFloorConflict(isAdminMode && entryMode !== 'simple' ? sourceForm.floor_info : storedFloorInfo || sourceForm.floor_info, sourceForm.total_floor_info, sourceForm.floor_count);
    if (floorConflict) { setStatus(floorConflict); return; }
    const resolvedEntry = resolveListingEntry(sourceForm, isStaffMode ? quickRoomType : (sourceForm.category || quickRoomType), isStaffMode ? quickTradeType : sourceForm.trade_type);
    // A suggestion can be applied only through the explicit "실제와 일치 확인"
    // control. Saving other fields never fills unverified measurements.
    if (resolvedEntry.proposedArea) resolvedEntry.area = '';
    if (resolvedEntry.proposedDirection) resolvedEntry.direction = '';
    const directionText = formatListingDirection(resolvedEntry.direction, isStaffMode ? quickRoomType : (sourceForm.category || quickRoomType), sourceForm.main_use);
    const moveInText = moveInChoice === '날짜 직접입력' ? (moveInDate || '날짜협의') : moveInChoice;
    const parkingText = [
      parkingTotal ? `총 ${parkingTotal}대` : '',
      parkingPerUnit ? `세대당 ${parkingPerUnit}대` : '',
      parkingChoice,
      parkingMemo
    ].filter(Boolean).join(' / ');
    const staffStatusValue = isStaffMode ? 'pending' : (POST_STATUS_OPTIONS.find((item) => item.label === postStatusLabel)?.value || 'pending');
    const finalCategory = isStaffMode ? quickRoomType : (sourceForm.category || quickRoomType);
    const finalTradeType = isStaffMode ? quickTradeType : (sourceForm.trade_type || quickTradeType);
    const finalRoomBath = isStaffMode ? (quickRoomCount !== '' && quickBathCount !== '' ? writeAdminRoomCounts(sourceForm.room_bath, quickRoomCount, quickBathCount) : sourceForm.room_bath || '') : sourceForm.room_bath || '';
    const staffTitle = [
      quickTitleKeyword,
      finalCategory,
      finalTradeType,
      finalTradeType !== '매매' && form.deposit && form.rent ? `${form.deposit}/${form.rent}` : '',
      finalTradeType === '매매' && form.sale_price ? `매매 ${form.sale_price}` : '',
      maintenanceType === '관리비포함' ? '관리비포함' : '',
    ].filter(Boolean).join(' ');
    const saveForm = isStaffMode
      ? {
          ...sourceForm,
          title: form.title?.trim() || staffTitle || '직원 등록 매물',
          category: finalCategory,
          trade_type: finalTradeType,
          room_bath: finalRoomBath,
          maintenance_fee: maintenanceText,
          floor_info: storedFloorInfo || sourceForm.floor_info,
          floor_count: quickTotalFloor || sourceForm.floor_count,
          total_floor_info: quickTotalFloor && quickTotalFloor !== String(sourceForm.floor_count || '') ? `지상 ${quickTotalFloor}층${sourceForm.basement_floor_count && sourceForm.basement_floor_count !== '0' ? ' / 지하 ' + sourceForm.basement_floor_count + '층' : ''}` : sourceForm.total_floor_info,
          real_unit: quickUnit || form.real_unit,
          convenienceText: [...new Set([...linesToArray(form.convenienceText), ...maintenanceItems, heatingChoice !== '확인필요' ? `난방: ${heatingChoice}` : ''])].join('\n'),
          maintenance_includes: form.maintenance_includes || maintenanceItems.join('\n'),
          move_in: moveInText,
          area: resolvedEntry.area,
          direction: directionText,
          parking: parkingText || '주차 확인 필요',
          elevator: elevatorChoice,
          summary: form.summary || '',
          private_memo: form.private_memo,
          status: staffStatusValue,
        }
            : {
          ...sourceForm,
          area: resolvedEntry.area,
          direction: directionText,
          floor_info: entryMode === 'simple' ? (storedFloorInfo || sourceForm.floor_info) : sourceForm.floor_info
        };

    if (saveForm.status === 'published' && rentalTitlePriceConflict(saveForm)) {
      setStatus('제목과 보증금·월세가 일치하지 않습니다. 원본 확인 후 정확한 제목과 거래가격을 입력하거나 보류로 저장하세요.');
      return;
    }
    if (!saveForm.title.trim()) {
      setStatus('제목은 필수입니다.');
      return;
    }

    if (!isSupabaseReady) {
      setStatus('Supabase 환경변수 연결 전에는 실제 저장이 되지 않습니다.');
      return;
    }

    let formForSave = saveForm;
    const savedLatitude = normalizeCoordinate(saveForm.latitude);
    const savedLongitude = normalizeCoordinate(saveForm.longitude);

    if (saveForm.address?.trim() && (savedLatitude === null || savedLongitude === null)) {
      try {
        setStatus('저장 전 지도 좌표를 확인하고 있습니다...');
        const coordinates = await geocodeAddressToCoordinates(saveForm.address);
        formForSave = { ...saveForm, ...coordinates };
        setLatestForm((prev) => ({ ...prev, ...coordinates }));
      } catch (coordinateError) {
        setLatestForm((prev) => ({
          ...prev,
          latitude: null,
          longitude: null,
          geocode_status: 'failed',
          geocoded_at: null
        }));
        setStatus(`저장을 중단했습니다. 지도 좌표를 만들지 못했습니다: ${coordinateError?.message || '알 수 없는 오류'}`);
        return;
      }
    }

    const payload = {
  ...formToPayload(formForSave),
  status: isStaffMode ? staffStatusValue : (formForSave.status || 'published'),
  staff_name: isStaffMode ? (currentStaff?.name || formForSave.staff_name || '직원') : (formForSave.staff_name || ''),
staff_code: isStaffMode ? (currentStaff?.code || formForSave.staff_code || 'staff') : (formForSave.staff_code || ''),
created_by: editingId
  ? formForSave.created_by
  : (isStaffMode ? (currentStaff?.name || formForSave.staff_name || '직원') : '대표'),
updated_by: isStaffMode ? (currentStaff?.name || formForSave.staff_name || '직원') : '대표',
  updated_at: new Date().toISOString()
};

    const original = editingId ? (properties.find(item=>String(item.id)===String(editingId)) || (String(adminDetailProperty?.id)===String(editingId) ? adminDetailProperty : null)) : null;
    if (payload.status === 'published') {
      const blockers = [...publicLegalDisclosures(payload).missing];
      if (rentalTitlePriceConflict(payload)) blockers.unshift('제목·거래가격 불일치');
      if (blockers.length && (!original || original.status !== 'published')) {
        setStatus('공개 전에 확인할 항목: '+blockers.join(', ')+' — 실제 정보를 입력하거나 임시저장하세요.');
        return;
      }
    }
    const identityChanged = !original || getPropertyDuplicateKey(original) !== getPropertyDuplicateKey(payload);
    if (!forceDuplicateSave && (!editingId || identityChanged)) {
      const { data: duplicateSource, error: duplicateError } = await supabase
        .from('properties')
        .select(canEditExisting ? '*' : 'id,title,address,category,trade_type,floor_info,real_unit,status,listing_type,created_at')
        .order('created_at', { ascending: false });
      const duplicateList = duplicateError ? properties : (duplicateSource || []);
      const duplicate = findDuplicateProperty(payload, duplicateList, editingId);
      if (duplicate) {
        const targetParts = getPropertyDuplicateParts(payload);
        const duplicateParts = getPropertyDuplicateParts(duplicate);
        const hasUnit = Boolean(targetParts.unit && duplicateParts.unit);
        if (duplicate.listing_type === 'quick' && hasUnit) {
          if (!canEditExisting) {
            setDuplicateWarning({ duplicate, message: '같은 주소와 호실의 간편매물이 있습니다. 대표 관리자가 정식매물로 승격해야 합니다.', hasUnit });
            setStatus('간편매물 승격은 Supabase Auth 관리자만 처리할 수 있습니다.');
            return;
          }
          const { data: authData } = await supabase.auth.getSession();
          const accessToken = authData?.session?.access_token;
          if (!accessToken) {
            setDuplicateWarning({ duplicate, message: '기존 quick 매물을 발견했습니다. 대표 관리자 통합 로그인을 다시 한 후 저장하세요.', hasUnit });
            setStatus('인증되지 않은 상태에서는 quick 매물을 덮어쓰거나 새 중복 매물을 만들 수 없습니다.');
            return;
          }
          const approved = window.confirm(`기존 간편매물 ${duplicate.listing_number || duplicate.id}에 사진과 확인된 상세정보를 보충하시겠습니까?\n기존 URL과 매물번호는 유지되며, 충분한 정보가 갖춰지면 정식매물로 승격됩니다.`);
          if (!approved) {
            setStatus('정식매물 승격을 취소했습니다. 새 중복 매물은 생성하지 않았습니다.');
            return;
          }
          const response = await fetch('/api/gumi-vacancy-import', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
            body: JSON.stringify({ action: 'enrich_quick', propertyId: duplicate.id, property: payload })
          });
          const promotion = await response.json();
          if (!response.ok || promotion?.ok === false) {
            setStatus(`정식매물 승격 실패: ${promotion?.error || '서버 검증 실패'}`);
            return;
          }
          setStatus(promotion.property?.listing_type === 'normal'
            ? '기존 quick 매물에 정보를 보충하고 정식매물로 승격했습니다. URL과 매물번호를 유지했습니다.'
            : '기존 quick 매물에 확인된 사진·상세정보를 보충했습니다. URL과 매물번호를 유지했습니다.');
          resetForm();
          await reload();
          return;
        }
        if (isStaffMode && hasUnit) {
  const message =
    '이미 같은 주소와 같은 호수의 매물이 등록되어 있습니다.\n' +
    '대표 관리자가 중복매물 메뉴에서 확인할 수 있습니다.';

  try {
    const savedItems = JSON.parse(
      localStorage.getItem('kanDuplicateReviewItems') || '[]'
    );

    const nextItems = [
      duplicate,
      ...savedItems.filter(
        (item) => String(item?.id) !== String(duplicate?.id)
      ),
    ];

    localStorage.setItem(
      'kanDuplicateReviewItems',
      JSON.stringify(nextItems.slice(0, 100))
    );
  } catch (error) {
    console.error('중복매물 확인목록 저장 실패:', error);
  }

  setDuplicateWarning({
    duplicate,
    message,
    hasUnit,
  });

  setStatus(message);
  return;
}
        const message = hasUnit
          ? '동일 주소/동일 호수의 매물이 이미 있습니다.\n기존 매물을 수정하시겠습니까, 그래도 새로 등록하시겠습니까?'
          : '같은 주소의 매물이 이미 있습니다. 같은 매물인지 확인해주세요.';
        if (isAdminMode) {
          setDuplicateWarning({ duplicate, message, hasUnit });
          setStatus(message);
          return;
        }
        setStatus(message);
      }
    }
    
const request = editingId && canEditExisting
  ? supabase.from('properties').update(payload).eq('id', editingId)
  : editingId && isStaffMode && currentStaff?.code
    ? supabase
        .from('properties')
        .update(payload)
        .eq('id', editingId)
        .eq('staff_code', currentStaff.code)
    : supabase.from('properties').insert(payload);

   const { error } = await request;
    if (error) {
      setStatus(`저장 실패: ${error.message}`);
      return;
    }
    let verifiedEditRecord = null;
    if (editingId) {
      const fields = ['title','category','trade_type','address','area','direction','room_bath','parking','move_in','approval_date','main_use','floor_info','floor_count','total_floor_info','maintenance_fee','maintenance_includes','sale_price','deposit','rent','description','legal_notice','status','land_area','building_area','total_area'];
      const returnToDetail = canEditExisting && directEditReturnRef.current;
      let read = supabase.from('properties').select(returnToDetail ? '*' : ['id', ...fields].join(',')).eq('id', editingId);
      if (isStaffMode) read = read.eq('staff_code', currentStaff.code);
      const {data: saved, error: readError} = await read.maybeSingle();
      const mismatch = saved ? fields.filter(key => String(saved[key] ?? '').trim() !== String(payload[key] ?? '').trim()) : [];
      if (readError || !saved || mismatch.length) {
        setStatus('수정 저장을 확인하지 못했습니다. ' + (mismatch.length ? '불일치: ' + mismatch.join(', ') : '권한 또는 저장 상태를 확인하세요.'));
        return;
      }
      if (returnToDetail) verifiedEditRecord = saved;
    }

    if (isStaffMode) {
      setStaffSavedItems((prev) => [
        {
          title: saveForm.title,
          address: saveForm.address,
          status: 'pending',
          createdAt: new Date().toLocaleString('ko-KR')
        },
        ...prev
      ]);
    }
    const successMessage = isStaffMode ? (editingId ? '수정 저장 및 확인 완료. 대표 재검수 후 공개됩니다.' : '임시저장 완료되었습니다. 대표 검수 후 홈페이지에 노출됩니다.') : (editingId ? '수정 완료되었습니다.' : '등록 완료되었습니다.');
    resetForm();
    await reload();
    if (verifiedEditRecord) {
      selectAdminView('manage');
      setAdminDetailProperty(verifiedEditRecord);
      setAdminDetailTab('public');
      requestAnimationFrame(() => document.querySelector('.admin-property-tabs')?.scrollIntoView({ block: 'start' }));
    }
    setStatus(successMessage);

if (isStaffMode && currentStaff?.code) {
  await loadStaffProperties(currentStaff.code);
}
}
  async function changePropertyStatus(id, nextStatus) {
    if (!canEditExisting) {
      setStatus('대표 관리자만 공개상태를 변경할 수 있습니다.');
      return;
    }
    if (!isSupabaseReady) {
      setStatus('Supabase 연결 전에는 상태 변경이 되지 않습니다.');
      return;
    }
    if (nextStatus === 'published') {
      const {data: latest,error: readError} = await supabase.from('properties').select('*').eq('id',id).maybeSingle();
      if(readError || !latest) {setStatus('공개 전 매물 확인 실패');return;}
      const missing = [...publicLegalDisclosures(latest).missing];
      if(rentalTitlePriceConflict(latest)) missing.unshift('제목·거래가격 불일치');
      if(missing.length) {setStatus('공개 불가: '+missing.join(', ')+' — 매물 수정에서 확인하세요.');return;}
    }
    const { error } = await supabase.from('properties').update({ status: nextStatus }).eq('id', id);
    if (error) {
      setStatus(`상태 변경 실패: ${error.message}`);
      return;
    }
    setStatus(`${STATUS_LABELS[nextStatus]} 상태로 변경했습니다.`);
    if (isAdminMode && typeof refreshAdminPublishedProperties === 'function') {
      await refreshAdminPublishedProperties();
    } else {
      await reload();
    }
  }

  async function changeAdvertisingChannelDone(property, channel, completed) {
    if (!canEditExisting) {
      setStatus('대표 관리자만 광고 완료 상태를 변경할 수 있습니다.');
      return;
    }
    if (!isSupabaseReady) {
      setStatus('Supabase 연결 전에는 광고 완료 상태를 저장할 수 없습니다.');
      return;
    }
    if (!property?.id || advertisingSaveId || !ADVERTISING_CHANNELS.some((item) => item.tag === channel.tag)) return;

    setAdvertisingSaveId(property.id);
    try {
      // Read the latest tags so a separate manager edit is not overwritten by stale UI data.
      const { data: latest, error: readError } = await supabase
        .from('properties')
        .select('internal_tags')
        .eq('id', property.id)
        .single();
      if (readError) throw readError;
      const internal_tags = withAdvertisingChannelTag(latest?.internal_tags, channel.tag, completed);
      const { error } = await supabase
        .from('properties')
        .update({ internal_tags })
        .eq('id', property.id);
      if (error) throw error;
      setStatus(`${channel.label} 광고 ${completed ? '완료' : '완료 취소'}로 표시했습니다. 실제 게시 여부는 해당 채널에서 확인하세요.`);
      await reload();
    } catch (error) {
      console.error('채널별 광고 완료 상태 변경 실패:', error);
      setStatus(`${channel.label} 광고 완료 상태 저장 실패: ${error?.message || '알 수 없는 오류'}`);
    } finally {
      setAdvertisingSaveId(null);
    }
  }

  async function deleteProperty(id) {
    if (!canEditExisting) {
      setStatus('대표 관리자만 매물을 삭제할 수 있습니다.');
      return;
    }
    if (!isSupabaseReady) {
      setStatus('Supabase 연결 전에는 삭제가 되지 않습니다.');
      return;
    }
    const ok = window.confirm('이 매물을 삭제할까요?');
    if (!ok) return;
    const { error } = await supabase.from('properties').delete().eq('id', id);
    if (error) {
      setStatus(`삭제 실패: ${error.message}`);
      return;
    }
    setStatus('삭제 완료되었습니다.');
    await reload();
  }

  function getPropertyStoragePhotoUrls(property = {}) {
    return [
      property.photos,
      property.photoUrls,
      property.photo_urls,
      property.clean_photos,
      property.original_compressed_urls
    ].flatMap(toTextList).map((url) => String(url || '').trim()).filter(Boolean);
  }

  function getPropertyImageStoragePath(url) {
    try {
      const parsed = new URL(url);
      const markers = [
        '/storage/v1/object/public/property-images/',
        '/storage/v1/render/image/public/property-images/'
      ];
      const marker = markers.find((value) => parsed.pathname.includes(value));
      if (!marker) return '';
      return decodeURIComponent(parsed.pathname.split(marker)[1] || '').replace(/^\/+/, '');
    } catch {
      return '';
    }
  }

  async function deleteReviewProperty(property) {
    if (!canEditExisting || !isAdminMode || adminView !== 'review') {
      setStatus('대표 관리자만 검수대기 매물을 삭제할 수 있습니다.');
      return;
    }
    if (!isSupabaseReady) {
      setStatus('Supabase 연결 전에는 삭제가 되지 않습니다.');
      return;
    }

    const listingNumber = getPublicPropertyNumber(property) || '발급 대기';
    const confirmed = window.confirm(
      `매물번호 ${listingNumber}번을 삭제하시겠습니까?\n` +
      '삭제 후 복구할 수 없습니다.'
    );
    if (!confirmed) return;

    setStatus(`매물번호 ${listingNumber}번을 삭제하고 있습니다.`);
    const targetUrls = [...new Set(getPropertyStoragePhotoUrls(property))];
    let sharedUrls = new Set();
    let canCleanStorage = true;

    const { data: otherProperties, error: referenceError } = await supabase
      .from('properties')
      .select('*')
      .neq('id', property.id);

    if (referenceError) {
      canCleanStorage = false;
      console.warn('사진 공유 여부 확인 실패로 Storage 삭제를 건너뜁니다:', referenceError);
    } else {
      const referencedElsewhere = new Set(
        (otherProperties || []).flatMap(getPropertyStoragePhotoUrls)
      );
      sharedUrls = new Set(targetUrls.filter((url) => referencedElsewhere.has(url)));
    }

    const { error: deleteError } = await supabase
      .from('properties')
      .delete()
      .eq('id', property.id);

    if (deleteError) {
      setStatus(`삭제 실패: ${deleteError.message}`);
      return;
    }

    let storageWarning = '';
    if (canCleanStorage) {
      const storagePaths = [...new Set(
        targetUrls
          .filter((url) => !sharedUrls.has(url))
          .map(getPropertyImageStoragePath)
          .filter(Boolean)
      )];
      if (storagePaths.length) {
        const { error: storageError } = await supabase.storage
          .from('property-images')
          .remove(storagePaths);
        if (storageError) {
          storageWarning = ` 사진 파일 정리 실패: ${storageError.message}`;
        }
      }
    } else if (targetUrls.length) {
      storageWarning = ' 사진 공유 여부를 확인할 수 없어 DB만 삭제했습니다.';
    }

    setStatus(`매물번호 ${listingNumber}번을 삭제했습니다.${storageWarning}`);
    await reload();
  }

  return (
    <div className="modal-backdrop">
      <div className="admin-modal">
        <div className="modal-head">
          <div>
            <p className="eyebrow">ADMIN</p>
            <h2>매물 관리자</h2>
          </div>
          {isAdminMode && isAdmin && <button type="button" className="small-btn" onClick={ownerLogout}>대표 로그아웃</button>}
          <button className="icon-btn" onClick={onClose}>×</button>
        </div>
        {mode && (
          <div className="access-mode-badge">
            현재 접속: <strong>{accessLabel}</strong>
          </div>
        )}
{isAdminMode && (
<nav className="admin-menu-strip" aria-label="관리자 메뉴">
  <button
    type="button"
    className={isAdminMode && adminView === 'lookup' ? 'active' : ''}
    onClick={() => selectAdminView('lookup')}
  >
    매물 빠른조회
  </button>

  <button
    type="button"
    className={isAdminMode && adminView === 'register' ? 'active' : ''}
    onClick={() => selectAdminView('register')}
  >
    매물등록
  </button>

  <button
    type="button"
    className={isAdminMode && adminView === 'manage' ? 'active' : ''}
    onClick={() => selectAdminView('manage')}
  >
    매물관리
  </button>

  <button
    type="button"
    className={isAdminMode && adminView === 'review' ? 'active' : ''}
    onClick={() => selectAdminView('review')}
  >
    대표검수
  </button>
<button
  type="button"
  className={isAdminMode && adminView === 'duplicates' ? 'active' : ''}
  onClick={() => selectAdminView('duplicates')}
>
  중복매물
  {duplicatePropertyGroups.length > 0
    ? ` ${duplicatePropertyGroups.length}`
    : ''}
</button>
<button
  type="button"
  className={isAdminMode && adminView === 'gumi-import' ? 'active' : ''}
  onClick={() => selectAdminView('gumi-import')}
>
  구미공실 가져오기
</button>
<button
  type="button"
  className={isAdminMode && adminView === 'viewings' ? 'active' : ''}
  onClick={() => selectAdminView('viewings')}
>
  방보기 요청
  {viewingRequestCount > 0 ? ` ${viewingRequestCount}` : ''}
</button>
<button
  type="button"
  className={isAdminMode && adminView === 'ai' ? 'active' : ''}
  onClick={() => selectAdminView('ai')}
>
  🤖 AI 관리센터
</button>
<button
  type="button"
  className={isAdminMode && adminView === 'staff' ? 'active' : ''}
  onClick={() => selectAdminView('staff')}
>
  직원관리
</button>
</nav>
)}

        {!mode ? (
          <div className="mode-choice">
            <button type="button" onClick={() => chooseMode('staff')}>
              <strong>직원 간단등록</strong>
              <span>보안 강화 중으로 이용이 잠시 중단되었습니다.</span>
            </button>
            <button type="button" onClick={() => chooseMode('admin')}>
              <strong>대표 관리자</strong>
              <span>대표 이메일과 비밀번호 한 번으로 모든 대표 관리 기능을 사용합니다.</span>
            </button>
          </div>
        ) : isStaffMode ? (
          <div className="notice warning" role="status">
            <strong>직원용 매물 등록 일시 중단</strong>
            <span>{STAFF_ACCESS_PAUSED_MESSAGE}</span>
            <button type="button" className="small-btn" onClick={() => chooseMode('admin')}>대표 관리자 로그인</button>
          </div>
        ) : !isAdmin ? (
             <form className="login-box" onSubmit={login}>
            {!isStaffMode && <><label>대표 관리자 이메일</label><input type="email" autoComplete="username" value={ownerEmail} onChange={e=>setOwnerEmail(e.target.value)} placeholder="등록된 대표 관리자 이메일" required /></>}
            <label>{isStaffMode ? '직원용 비밀번호' : '대표 관리자 비밀번호'}</label>

            {isStaffMode && (
              <>
                <label>담당자 이름</label>
                <input
                  type="text"
                  value={form.staff_name}
                  onChange={(e) => updateField('staff_name', e.target.value)}
                  placeholder="예: 김실장"
                />

                <label>담당자 코드</label>
                <input
                  type="text"
                  value={form.staff_code}
                  onChange={(e) => updateField('staff_code', e.target.value)}
                  placeholder="예: 1001"
                />
              </>
            )}

            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="비밀번호 입력"
            />

            <button className="primary-btn" type="submit" disabled={ownerLoginBusy}>
              {isStaffMode ? '직원용 관리자 들어가기' : ownerLoginBusy ? '대표 권한 확인 중' : '대표 관리자 통합 로그인'}
            </button>

            <p className="status-text">
              {status || '접속 권한을 확인합니다. 관리자 비밀번호를 입력해주세요.'}
            </p>
          </form>
        ) : (
          <div className={`admin-grid simple-admin-grid admin-view-${isAdminMode ? adminView : 'staff-mode'}`}>
            {isAdminMode && adminView === 'gumi-import' ? (
              <GumiVacancyImport supabase={supabase} onReload={reload} />
            ) : isAdminMode && adminView === 'viewings' ? (
              <ViewingRequestsAdmin supabase={supabase} onCount={setViewingRequestCount} />
            ) : (
            <form className="property-form" onSubmit={saveProperty}>
              <div className="form-topline" style={{ flexWrap: 'wrap' }}>
                <div>
                  <h3>{editingId ? '매물 수정' : isStaffMode ? '직원 간단등록' : '간단 매물 등록'}</h3>
                  {editingId && canEditExisting && (
                    <p className="muted">매물번호 {getPublicPropertyNumber(adminDetailProperty || {}) || '-'} · {adminDetailProperty?.title || '선택한 매물'}</p>
                  )}
                </div>
                {editingId && canEditExisting ? (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                    <button type="submit" className="primary-btn">수정 저장</button>
                    <button type="button" className="small-btn" onClick={cancelExistingEdit}>수정 취소</button>
                  </div>
                ) : <button type="button" className="small-btn" onClick={resetForm}>새 등록</button>}
              </div>
              {editingId && canEditExisting && (
                <>
                  {propertyQualityWarnings(form).length > 0 && <div className="notice warning" role="status"><strong>매물정보 확인 필요</strong><span>{propertyQualityWarnings(form).join(' · ')}</span></div>}
                  {publicLegalDisclosures(form).missing.length > 0 && (
                    <div className="notice warning" role="status">
                      <strong>확인할 표시·광고 항목</strong>
                      <span>{publicLegalDisclosures(form).missing.join(', ')}</span>
                    </div>
                  )}
                  {status && <p className="status-text" role="status">{status}</p>}
                </>
              )}

              {isStaffMode && (
                <div className="notice warning compact-notice">
                  직원이 저장한 매물은 검수대기로 저장되며, 검토 완료 후 손님용 홈페이지와 지도에 노출됩니다.
                </div>
              )}
              {isStaffMode && (
                <div className="entry-mode-tabs">
                  <button
                    type="button"
                    className={staffView === 'register' ? 'active' : ''}
                    onClick={() => setStaffView('register')}
                  >
                    새 매물 등록
                  </button>
                  <button
                    type="button"
                    className={staffView === 'mine' ? 'active' : ''}
                    onClick={() => setStaffView('mine')}
                  >
                    내가 올린 매물
                  </button>
                </div>
              )}
              {isAdminMode && (
              <section className="admin-section-block priority-block">
                <h4>0. 매물자료 일괄입력</h4>
                <TextArea
                  label="자료를 통째로 붙여넣기"
                  value={bulkText}
                  onChange={setBulkText}
                  rows={8}
                  placeholder={`예:
매물명: 아르고
주소: 경상북도 구미시 인의동 990-9
매매가: 91000
융자금: 41000
보증금총액: 42200
인수가격: 7800
총월세: 498
월순수익: 327
수익률: 50.3`}
                />
                <button type="button" className="primary-btn" onClick={handleAdminBulkFill}>일괄입력 자동 채우기</button>
                <p className="muted">사진은 위/아래 사진등록에서 올리고, 매물자료는 이 칸에 통째로 붙여넣은 뒤 자동 채우기를 누르면 됩니다.</p>
              </section>
              )}
{false && isAdminMode && (
<div className="entry-mode-tabs">
  <button
    type="button"
    className={entryMode === 'simple' ? 'active' : ''}
    onClick={() => setEntryMode('simple')}
  >
    간단 매물 등록
  </button>

  <button
    type="button"
    className={entryMode === 'detail' ? 'active' : ''}
    onClick={() => setEntryMode('detail')}
  >
    상세 등록
  </button>
</div>
)}
               {isStaffMode && staffView === 'register' && !STAFF_REGISTRATION_CLASSIC && (
                  <section className="staff-step-register">
                  <div className="staff-step-head">
                    <div>
                      <span className="staff-step-count">{staffStep + 1}/10</span>
                      <h4>{staffWizardSteps[staffStep]}</h4>
                    </div>
                    <div className="staff-progress-track">
                      <span style={{ width: `${((staffStep + 1) / staffWizardSteps.length) * 100}%` }} />
                    </div>
                  </div>

                  <div className="staff-step-card">
                    {staffStep === 0 && (
                      <AddressLedgerSearchSection
                        title="주소검색"
                        form={form}
                        updateField={updateField}
                        addressResults={addressResults}
                        setAddressResults={setAddressResults}
                        addressSearching={addressSearching}
                        handleAddressSearch={handleAddressSearch}
                        selectedAddressItem={selectedAddressItem}
                        setSelectedAddressItem={setSelectedAddressItem}
                        selectedAddressLabel={selectedAddressLabel}
                        buildingLedgerSearching={buildingLedgerSearching}
                        fetchBuildingLedger={fetchBuildingLedger}
                        ledgerPreviewItems={ledgerPreviewItems}
                        status={status}
                        setStatus={setStatus}
                      />
                    )}

                    {staffStep === 1 && (
                      <section className="staff-question">
                        <h3>호수를 선택해주세요</h3>
                        <div className="two-cols">
                          <Field label="호수" value={quickUnit} onChange={setQuickUnit} placeholder="예: 303호" inputMode="numeric" />
                          <NumberField label="해당층" value={quickFloor} onChange={setQuickFloor} placeholder="예: 3" suffix="층" />
                        </div>
                        <label className="check-line quick-check-line">
                          <input type="checkbox" checked={quickShowUnit} onChange={(e) => setQuickShowUnit(e.target.checked)} />
                          호수 공개
                        </label>
                      </section>
                    )}

                    {staffStep === 2 && (
                      <section className="staff-question">
                        <h3>매물종류를 선택해주세요</h3>
                        <ButtonChoiceGroup
                          label="매물종류"
                          value={quickRoomType}
                          options={['원룸', '미니투룸', '투룸', '쓰리룸 이상', '상가/사무실', '아파트', '토지']}
                          onChange={(type) => {
                            setQuickRoomType(type);
                            updateField('category', type);
                            if (ROOM_BATH_DEFAULTS[type]) updateField('room_bath', ROOM_BATH_DEFAULTS[type]);
                            updateField('move_in', form.move_in || '즉시입주 협의');
                            // Keep the entered direction; defaults are derived from the current category.
                          }}
                        />
                        <div className="two-cols">
                          <Field label="면적(㎡)" value={form.area ?? ''} onChange={(v) => updateField('area', v)} placeholder={entryValues.proposedArea || '실제 면적'} />
                          <Field label="방향" value={form.direction ?? ''} onChange={(v) => updateField('direction', v)} placeholder="실제 방향 및 기준" />
                        </div>
                        {(entryValues.proposedArea || entryValues.proposedDirection) && <p className="muted">기본값입니다. 실제와 다르면 수정하세요. 저장 시 확인합니다.</p>}
                      </section>
                    )}

                    {staffStep === 3 && (
                      <section className="staff-question">
                        <h3>거래형태를 선택해주세요</h3>
                        <ButtonChoiceGroup
                          label="거래형태"
                          value={quickTradeType}
                          options={['월세', '반전세', '전세', '매매', '단기']}
                          onChange={(type) => {
                            setQuickTradeType(type);
                            updateField('trade_type', type);
                            if (type === '전세') updateField('rent', '0');
                          }}
                        />
                      </section>
                    )}

                    {staffStep === 4 && (
                      <section className="staff-question">
                        <h3>가격을 입력해주세요</h3>
                        {quickTradeType === '매매' ? (
                          <div className="two-cols">
                            <NumberField label="매매가" value={form.sale_price} onChange={(v) => updateField('sale_price', v)} placeholder="예: 91000" />
                            <NumberField label="보증금" value={form.deposit} onChange={(v) => updateField('deposit', v)} placeholder="예: 300" />
                          </div>
                        ) : (
                          <div className="two-cols">
                            <NumberField label="보증금" value={form.deposit} onChange={(v) => updateField('deposit', v)} placeholder="예: 300" />
                            <NumberField label="월세" value={form.rent} onChange={(v) => updateField('rent', v)} placeholder="예: 40" disabled={quickTradeType === '전세'} />
                          </div>
                        )}
                      </section>
                    )}

                    {staffStep === 5 && (
                      <section className="staff-question">
                        <h3>관리비를 선택해주세요</h3>
                        <ButtonChoiceGroup
                          label="관리비"
                          value={maintenanceType === '관리비포함' ? '포함' : '별도'}
                          options={['포함', '별도']}
                          onChange={(type) => setMaintenanceType(type === '포함' ? '관리비포함' : '관리비별도')}
                        />
                        {maintenanceType !== '관리비포함' && (
                          <NumberField label="관리비 금액" value={form.maintenance_fee} onChange={(v) => updateField('maintenance_fee', v)} placeholder="예: 5" />
                        )}
                      </section>
                    )}

                    {staffStep === 6 && (
                      <section className="staff-question">
                        <h3>사진을 등록해주세요</h3>
                        <PhotoUploader
                          photos={photoUrls}
                          onUpload={uploadPhotoFiles}
                          onRemove={removePhoto}
                          onMove={movePhoto}
                          onReorder={reorderPhoto}
                          showEnhanceControls={true}
                          enhanceMode={photoEnhanceMode}
                          onChangeEnhanceMode={setPhotoEnhanceMode}
                          enhanceLevel={photoEnhanceLevel}
                          photoEnhanceByUrl={photoEnhanceByUrl}
                          onChangePhotoEnhance={reprocessPhoto}
                          onChangeEnhanceLevel={setPhotoEnhanceLevel}
                        />
                      </section>
                    )}

                    {staffStep === 7 && (
                      <section className="staff-question">
                        <h3>입주일을 선택해주세요</h3>
                        <ButtonChoiceGroup
                          label="입주일"
                          value={moveInChoice === '날짜 직접입력' ? '날짜선택' : moveInChoice === '날짜협의' ? '협의가능' : moveInChoice}
                          options={['즉시입주', '협의가능', '날짜선택']}
                          onChange={(type) => {
                            if (type === '날짜선택') setMoveInChoice('날짜 직접입력');
                            else if (type === '협의가능') setMoveInChoice('날짜협의');
                            else setMoveInChoice('즉시입주');
                          }}
                        />
                        {moveInChoice === '날짜 직접입력' && (
                          <Field label="입주 가능 날짜" value={moveInDate} onChange={setMoveInDate} placeholder="예: 2026년 6월 20일" />
                        )}
                      </section>
                    )}

                    {staffStep === 8 && (
                      <section className="staff-question">
                        <h3>주차 가능 여부를 선택해주세요</h3>
                        <ButtonChoiceGroup
                          label="주차"
                          value={parkingChoice.includes('가능') && !parkingChoice.includes('불가') ? '가능' : parkingChoice.includes('불가') ? '불가능' : '확인필요'}
                          options={['가능', '불가능', '확인필요']}
                          onChange={(type) => setParkingChoice(type === '가능' ? '주차가능' : type === '불가능' ? '주차불가' : '주차 확인 필요')}
                        />
                      </section>
                    )}

                    {staffStep === 9 && (
                      <section className="staff-question">
                        <h3>최종확인 후 등록해주세요</h3>
                        <div className={quickReady ? 'quick-status ok' : 'quick-status warn'}>
                          {quickReady ? '기본 확인 완료: 대표 검수대기로 저장됩니다.' : `필수 확인 필요: ${quickMissingItems.join(', ')}`}
                        </div>
                        <div className="quick-check-grid">
                          <div><span>주소</span><strong>{form.address || '주소 미입력'}</strong></div>
                          <div><span>호수</span><strong>{[quickShowUnit && quickUnit ? quickUnit : '', quickFloor ? `${quickFloor}층` : ''].filter(Boolean).join(' / ') || '미입력'}</strong></div>
                          <div><span>매물/거래</span><strong>{quickRoomType} / {quickTradeType}</strong></div>
                          <div><span>가격</span><strong>{quickTradeType === '매매' ? `매매가 ${form.sale_price || '-'}만원` : `보증금 ${form.deposit || '-'} / 월세 ${form.rent || '-'}`}</strong></div>
                          <div><span>관리비</span><strong>{maintenanceType === '관리비포함' ? '포함' : `별도 ${form.maintenance_fee || '-'}만원`}</strong></div>
                          <div><span>사진</span><strong>{photoUrls.length}장</strong></div>
                          <div><span>입주일</span><strong>{moveInChoice === '날짜 직접입력' ? moveInDate || '날짜 미입력' : moveInChoice}</strong></div>
                          <div><span>주차</span><strong>{parkingChoice}</strong></div>
                          <div><span>사용승인일</span><strong>{form.approval_date || '-'}</strong></div>
                          <div><span>건축용도</span><strong>{form.main_use || '-'}</strong></div>
                          <div><span>총층수</span><strong>{form.floor_count || quickTotalFloor || '-'}</strong></div>
                          <div><span>건물명</span><strong>{form.building_name || '-'}</strong></div>
                        </div>
                      </section>
                    )}
                  </div>

                                   <div className="staff-step-actions">
                    <button
                      type="button"
                      className="secondary-btn"
                      onClick={() => goStaffStep(staffStep - 1)}
                      disabled={staffStep === 0}
                    >
                      이전
                    </button>

                    {staffStep < 9 ? (
                      <button
                        key="staff-next-button"
                        type="button"
                        className="primary-btn"
                        onClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          goStaffStep(staffStep + 1);
                        }}
                      >
                        다음
                      </button>
                    ) : (
                      <button
                        key="staff-submit-button"
                        className="primary-btn"
                        type="submit"
                        disabled={!quickReady}
                        aria-disabled={!quickReady}
                        title={
                          !quickReady
                            ? `필수 확인 필요: ${quickMissingItems.join(', ')}`
                            : '대표 검수대기로 등록'
                        }
                        onClick={(e) => {
                          e.stopPropagation();
                        }}
                      >
                        {quickReady ? '등록하기' : '필수값 입력 필요'}
                      </button>
                    )}
                  </div>
                </section>
              )}
              {isStaffMode && staffView === 'mine' && (
                <section className="admin-list staff-my-list">
                  <h3>내가 올린 매물</h3>

                  <p className="muted">
                    {currentStaff?.name || '직원'} · 담당자 코드 {currentStaff?.code || '-'}
                  </p>

                  {myStaffProperties.length ? (
                    myStaffProperties.map((property) => (
                      <div className="admin-list-item" key={property.id}>
                        <div className="admin-item-title">
                          <strong>{property.title || '제목 없는 매물'}</strong>

                 <em className={`status-chip status-${property.status || 'pending'}`}>
{STATUS_LABELS[property.status || 'pending'] || property.status} </em>

</div>

<span>
  매물번호 {getPublicPropertyNumber(property) || '발급 대기'} / 최초 등록자 {getInitialPropertyRegistrant(property)}
</span>
<span>
  {property.address || '주소 미입력'}
  {' · '}
  {(property.category?.includes('매매') || property.trade_type === '매매')
    ? `매매가 ${property.sale_price || '-'}`
    : `${property.deposit || '-'} / ${property.rent || '-'}`}
</span>
                        <div>
  <button
    type="button"
    className="small-btn"
    onClick={() => startEdit(property)}
  >
    수정
  </button>
</div>
                      </div>
                    ))
                  ) : (
                    <div className="empty-box">
                      이 담당자 코드로 등록된 매물이 아직 없습니다.
                    </div>
                  )}
                </section>
              )}

              {entryMode === 'simple' && (!isStaffMode || (STAFF_REGISTRATION_CLASSIC && staffView === 'register')) && (
  <section className="admin-section-block priority-block">
    <h4>{isAdminMode ? '간단 매물 등록' : '직원 간단 등록'}</h4>
    <p className="muted">
      {isAdminMode
        ? '사진, 주소검색, 기본 조건을 빠르게 입력하고 필요하면 상세 등록에서 전체 항목을 보완합니다.'
        : '현장에서 사진을 먼저 올리고, 버튼 선택과 숫자 입력만으로 빠르게 검수대기 매물을 저장합니다.'}
    </p>

    <section className="quick-field-section">
      <h4>1. 사진 등록</h4>
      <PhotoUploader
        photos={photoUrls}
        onUpload={uploadPhotoFiles}
        onRemove={removePhoto}
        onMove={movePhoto}
        onReorder={reorderPhoto}
        enhanceMode={photoEnhanceMode}
        onChangeEnhanceMode={setPhotoEnhanceMode}
        enhanceLevel={photoEnhanceLevel}
        photoEnhanceByUrl={photoEnhanceByUrl}
        onChangePhotoEnhance={reprocessPhoto}
        onChangeEnhanceLevel={setPhotoEnhanceLevel}
      />
    </section>

    <AddressLedgerSearchSection
      title="2. 주소검색"
      form={form}
      updateField={updateField}
      addressResults={addressResults}
      setAddressResults={setAddressResults}
      addressSearching={addressSearching}
      handleAddressSearch={handleAddressSearch}
      selectedAddressItem={selectedAddressItem}
      setSelectedAddressItem={setSelectedAddressItem}
      selectedAddressLabel={selectedAddressLabel}
      buildingLedgerSearching={buildingLedgerSearching}
      fetchBuildingLedger={fetchBuildingLedger}
      ledgerPreviewItems={ledgerPreviewItems}
      status={status}
      setStatus={setStatus}
    />

    <ButtonChoiceGroup
      label="3. 매물종류"
      value={quickRoomType}
      options={QUICK_PROPERTY_TYPES}
      onChange={(type) => {
        setQuickRoomType(type);
        updateField('category', type);
        if (ROOM_BATH_DEFAULTS[type]) updateField('room_bath', ROOM_BATH_DEFAULTS[type]);
        updateField('move_in', form.move_in || '즉시입주 협의');
        // Keep the entered direction; defaults are derived from the current category.
      }}
    />

    <ButtonChoiceGroup
      label="4. 거래형태"
      value={quickTradeType}
      options={QUICK_TRADE_TYPES}
      onChange={(type) => {
        setQuickTradeType(type);
        updateField('trade_type', type);
      }}
    />
    <section className="quick-field-section">
      <h4>5. 가격 입력</h4>
      {quickTradeType === '매매' ? (
        <>
          <div className="three-cols">
            <NumberField label="매매가" value={form.sale_price} onChange={(v) => updateField('sale_price', v)} placeholder="예: 91000" />
            <NumberField label="융자금" value={form.loan_amount} onChange={(v) => updateField('loan_amount', v)} placeholder="예: 41000" />
            <NumberField label="총보증금" value={form.total_deposit} onChange={(v) => updateField('total_deposit', v)} placeholder="예: 42200" />
          </div>
          <div className="three-cols">
            <NumberField label="월세수입" value={form.total_monthly_rent} onChange={(v) => updateField('total_monthly_rent', v)} placeholder="예: 498" />
            <NumberField label="월순수입" value={form.net_profit} onChange={(v) => updateField('net_profit', v)} placeholder="예: 327" />
            <NumberField label="인수금/실투자금" value={form.acquisition_price} onChange={(v) => updateField('acquisition_price', v)} placeholder="예: 7800" />
          </div>
        </>
      ) : (
        <div className="three-cols">
          <NumberField label="보증금" value={form.deposit} onChange={(v) => updateField('deposit', v)} placeholder="예: 300" />
          <NumberField label="월세" value={form.rent} onChange={(v) => updateField('rent', v)} placeholder="예: 40" />
          <NumberField
            label="관리비 금액"
            value={form.maintenance_fee}
            onChange={(v) => updateField('maintenance_fee', v)}
            placeholder="예: 5"
            disabled={maintenanceType === '관리비없음' || maintenanceType === '확인필요'}
          />
        </div>
      )}
    </section>

    <ButtonChoiceGroup
      label="6. 관리비 구분"
      value={maintenanceType}
      options={MAINTENANCE_TYPES}
      onChange={setMaintenanceType}
    />

    <SelectableOptionGroup
      label="관리비 포함 항목"
      value={maintenanceItemsText}
      options={MAINTENANCE_ITEMS}
      onChange={setMaintenanceItemsText}
      placeholder="예: 정화조비, 건물청소비"
    />

    {(isAdminMode || isStaffMode) && <div className="two-cols"><Field label="전용면적(㎡, 실제 확인값)" value={form.area ?? ''} onChange={(v) => updateField("area", v)} placeholder={entryValues.proposedArea || "실제 면적"} /><BuildingUseFields value={form.main_use} onChange={(v) => updateField("main_use", v)} isLand={/^(토지|임야|농지|전답|대지)(?:\s|매매|임대|$)/u.test(entryCategory)} /></div>}
    <Field label="관리비 세부내역 (확인 후 입력)" value={form.maintenance_includes || ""} onChange={(v) => updateField("maintenance_includes", v)} placeholder="임대인 세부내역 미제공 또는 항목별 실제 금액" />
    {isStaffMode && <div className="two-cols">
      <Field label="제목" value={form.title} onChange={(v) => updateField('title', v)} placeholder="매물 제목" />
      <Field label="사용승인일" value={form.approval_date} onChange={(v) => updateField('approval_date', v)} placeholder="예: 2015년 4월 1일" />
      <Field label="방향 (실제 방향 및 기준)" value={form.direction ?? ''} onChange={(v) => updateField('direction', v)} placeholder="예: 남동향 / 거실 기준" />
      <Field label="건물명" value={form.building_name} onChange={(v) => updateField('building_name', v)} />
    </div>}
    <section className="quick-field-section">
      <h4>7. 층 / 호수</h4>
      <div className="three-cols">
        <NumberField label="해당층" value={quickFloor} onChange={setQuickFloor} placeholder="예: 3" suffix="층" />
        <NumberField label="총층" value={quickTotalFloor} onChange={setQuickTotalFloor} placeholder="예: 4" suffix="층" />
        <Field label="호수" value={quickUnit} onChange={setQuickUnit} placeholder="예: 303호" inputMode="numeric" />
      </div>
      <label className="check-line quick-check-line">
        <input type="checkbox" checked={quickShowUnit} onChange={(e) => setQuickShowUnit(e.target.checked)} />
        호수 공개
      </label>
    </section>

    {(isAdminMode || isStaffMode) && (
    <section className="quick-field-section">
      <h4>8. 방 / 욕실</h4>
      <div className="two-cols">
        <NumberField label="방 수" value={quickRoomCount} onChange={setQuickRoomCount} placeholder="예: 1" suffix="개" />
        <NumberField label="욕실 수" value={quickBathCount} onChange={setQuickBathCount} placeholder="예: 1" suffix="개" />
      </div>
    </section>
    )}

    {(isAdminMode || isStaffMode) && (
    <ButtonChoiceGroup
      label="11. 방향"
      value={entryDirectionChoice}
      options={DIRECTION_OPTIONS}
      onChange={(v) => { setDirectionChoice(v); updateField('direction', formatListingDirection(v, entryCategory, form.main_use)); }}
    />
    )}
    {(isAdminMode || isStaffMode) && (
    <p className="muted quick-helper-text">방향 기준: {listingDirectionBasis(entryCategory, form.main_use)}{(entryValues.proposedArea || entryValues.proposedDirection) && ' · 기본값은 실제와 일치할 때만 저장'}</p>
    )}

    <ButtonChoiceGroup
      label="12. 입주가능일"
      value={moveInChoice}
      options={MOVE_IN_OPTIONS}
      onChange={setMoveInChoice}
    />
    {moveInChoice === '날짜 직접입력' && (
      <section className="quick-field-section">
        <Field label="입주 가능 날짜" value={moveInDate} onChange={setMoveInDate} placeholder="예: 2026년 6월 20일 이후" />
      </section>
    )}

    <ButtonChoiceGroup
      label="13. 주차"
      value={parkingChoice}
      options={PARKING_OPTIONS}
      onChange={setParkingChoice}
    />
    <section className="quick-field-section">
      <div className="three-cols">
        <NumberField label="총 주차대수" value={parkingTotal} onChange={setParkingTotal} placeholder="예: 8" suffix="대" />
        <NumberField label="세대당 주차대수" value={parkingPerUnit} onChange={setParkingPerUnit} placeholder="예: 1" suffix="대" />
        <Field label="주차 메모" value={parkingMemo} onChange={setParkingMemo} placeholder="예: 건물 앞 주차 가능" />
      </div>
    </section>

    {isAdminMode && (
    <ButtonChoiceGroup
      label="14. 난방"
      value={heatingChoice}
      options={HEATING_OPTIONS}
      onChange={setHeatingChoice}
    />
    )}

    {isAdminMode && (
    <ButtonChoiceGroup
      label="엘리베이터"
      value={elevatorChoice}
      options={ELEVATOR_OPTIONS}
      onChange={setElevatorChoice}
    />
    )}

    {isStaffMode && (
      <section className="quick-field-section">
        <h4>매물 상세설명</h4>
        <p className="muted">고객에게 공개할 매물의 구조, 옵션, 장점, 입주 조건을 입력하세요. 대표 검수 후 공개됩니다. 비밀번호나 집주인 연락처 등 비공개 정보는 입력하지 마세요.</p>
        <TextArea
          label="매물 상세설명 (고객 공개용)"
          value={form.description}
          onChange={(value) => updateField('description', value)}
          rows={6}
          placeholder="예: 구미 진평동에 위치한 채광 좋은 투룸입니다. 에어컨과 세탁기가 있으며 즉시입주 가능합니다."
        />
      </section>
    )}

    <section className="quick-field-section">
      <h4>{isStaffMode ? '비공개 메모' : '제목 키워드와 메모'}</h4>
      {isAdminMode && (
      <div className="quick-title-keyword-row">
        <p className="quick-label">제목 키워드 삽입</p>
        {['리모델링', '단기임대', '저렴한', '넓은', '즉시입주', '풀옵션'].map((keyword) => (
          <button key={keyword} type="button" className={quickTitleKeyword === keyword ? 'active' : ''} onClick={() => setQuickTitleKeyword(keyword)}>
            {keyword}
          </button>
        ))}
        <button type="button" className={quickTitleKeyword === '' ? 'active' : ''} onClick={() => setQuickTitleKeyword('')}>
          선택안함
        </button>
      </div>
      )}
      <TextArea
        label={isStaffMode ? '비공개 메모' : '한줄 요약'}
        value={isStaffMode ? form.private_memo : form.summary}
        onChange={(v) => updateField(isStaffMode ? 'private_memo' : 'summary', v)}
        rows={3}
        placeholder={isStaffMode ? '예: 집주인 통화 필요, 현관 비번 확인 전, 사진 추가 필요' : '예: 리모델링, 즉시입주, 주차가능, 공단 출퇴근 편리'}
      />
    </section>

    {(isAdminMode || isStaffMode) && (
    <SelectableOptionGroup
      label="옵션/편의"
      value={form.convenienceText}
      options={OPTION_PRESETS.convenienceText}
      standardOptions={standardRoomEntry ? ROOM_STANDARD_OPTIONS : []}
      extraOptions={standardRoomEntry ? ROOM_EXTRA_OPTIONS : null}
      onChange={(v) => updateField('convenienceText', v)}
      placeholder="예: 건조기, 공기청정기"
    />
    )}

    {(isAdminMode || isStaffMode) && (
    <SelectableOptionGroup
      label="안전시설"
      value={form.safetyText}
      options={OPTION_PRESETS.safetyText.filter(v=>v!=='실사진 확인 매물'||!photoClaimUnavailable(form))}
      onChange={(v) => updateField('safetyText', v)}
      placeholder="예: 보안등, 관리실"
    />
    )}

    {(isAdminMode || isStaffMode) && (
    <SelectableOptionGroup
      label="생활권"
      value={form.educationText}
      options={OPTION_PRESETS.educationText}
      standardOptions={standardLifeEntry ? GUMI_STANDARD_LIFE : []}
      onChange={(v) => updateField('educationText', v)}
      placeholder="예: 역세권, 산책로 인근"
    />
    )}

    {isAdminMode && (
    <SelectableOptionGroup
      label="19. 매물 배지"
      value={form.badgesText}
      options={BADGE_OPTIONS}
      onChange={(v) => updateField('badgesText', v)}
      placeholder="예: 반전세가능"
    />
    )}

    <ButtonChoiceGroup
      label="게시상태"
      value={postStatusLabel}
      options={isStaffMode ? [POST_STATUS_OPTIONS[0].label] : POST_STATUS_OPTIONS.map((item) => item.label)}
      onChange={(nextStatus) => {
        if (isStaffMode) {
          setPostStatusLabel(POST_STATUS_OPTIONS[0].label);
          return;
        }
        setPostStatusLabel(nextStatus);
        updateField('status', POST_STATUS_OPTIONS.find(item=>item.label===nextStatus)?.value || 'pending');
      }}
    />

  </section>
)}
              {entryMode === 'detail' && isAdminMode && (
              <section className="admin-section-block priority-block">
                <h4>1. 기본정보</h4>
                <Field label="제목" value={form.title} onChange={(v) => updateField('title', v)} placeholder="예: 진평초등 앞 리모델링 원룸임대" />
                <div className="two-cols">
                
                <SelectField label="매물종류" value={form.category} onChange={(v) => updateField('category', v)} options={[...new Set([form.category, '원룸', '원룸 월세', '미니투룸', '미니투룸 월세', '투룸', '투룸 월세', '쓰리룸 이상', '상가·사무실', '아파트', '다가구매매', '다가구 매매', '원룸건물매매'].filter(Boolean))]} />
<SelectField label="거래형태" value={form.trade_type} onChange={(v) => updateField('trade_type', v)} options={['월세', '반전세', '전세', '매매', '단기임대']} />
                </div>
                <AddressLedgerSearchSection
                  title="주소검색"
                  form={form}
                  updateField={updateField}
                  addressResults={addressResults}
                  setAddressResults={setAddressResults}
                  addressSearching={addressSearching}
                  handleAddressSearch={handleAddressSearch}
                  selectedAddressItem={selectedAddressItem}
                  setSelectedAddressItem={setSelectedAddressItem}
                  selectedAddressLabel={selectedAddressLabel}
                  buildingLedgerSearching={buildingLedgerSearching}
                  fetchBuildingLedger={fetchBuildingLedger}
                  ledgerPreviewItems={ledgerPreviewItems}
                  status={status}
                  setStatus={setStatus}
                />
               {(form.category?.includes('매매') || form.trade_type === '매매') ? (
  <div className="admin-sale-box">
    <h4>매매 수익 정보</h4>

    <div className="three-cols">
      <Field label="매매가격" value={form.sale_price || ''} onChange={(v) => updateField('sale_price', v)} placeholder="91000만원" />
      <Field label="융자금" value={form.loan_amount || ''} onChange={(v) => updateField('loan_amount', v)} placeholder="41000만원" />
      <Field label="금리" value={form.interest_rate || ''} onChange={(v) => updateField('interest_rate', v)} placeholder="5%" />
    </div>

    <div className="three-cols">
      <Field label="보증금 총액" value={form.total_deposit || ''} onChange={(v) => updateField('total_deposit', v)} placeholder="42200만원" />
      <Field label="인수가격" value={form.acquisition_price || ''} onChange={(v) => updateField('acquisition_price', v)} placeholder="7800만원" />
      <Field label="총월세" value={form.total_monthly_rent || ''} onChange={(v) => updateField('total_monthly_rent', v)} placeholder="498만원" />
    </div>

    <div className="three-cols">
      <Field label="융자이자" value={form.monthly_interest || ''} onChange={(v) => updateField('monthly_interest', v)} placeholder="171만원" />
      <Field label="월 순수익" value={form.net_profit || ''} onChange={(v) => updateField('net_profit', v)} placeholder="327만원" />
      <Field label="수익률" value={form.return_rate || ''} onChange={(v) => updateField('return_rate', v)} placeholder="50.3%" />
    </div>
  </div>
) : (
  <div className="three-cols">
    <Field label="보증금" value={form.deposit} onChange={(v) => updateField('deposit', v)} placeholder="300만원" />
    <Field label="월세" value={form.rent} onChange={(v) => updateField('rent', v)} placeholder="35만원" />
    <Field label="관리비" value={form.maintenance_fee} onChange={(v) => updateField('maintenance_fee', v)} placeholder="관리비포함" />
  </div>
)}
                <TextArea label="짧은 설명" value={form.summary} onChange={(v) => updateField('summary', v)} rows={3} placeholder="위치, 장점, 입주조건을 짧게 입력" />
              </section>
)}
              {isAdminMode && (
              <section className="admin-section-block">
                <h4>2. 사진등록</h4>
              <PhotoUploader
  photos={photoUrls}
  onUpload={uploadPhotoFiles}
  onRemove={removePhoto}
  onMove={movePhoto}
  onReorder={reorderPhoto}
  enhanceMode={photoEnhanceMode}
  onChangeEnhanceMode={setPhotoEnhanceMode}
  enhanceLevel={photoEnhanceLevel}
  photoEnhanceByUrl={photoEnhanceByUrl}
  onChangePhotoEnhance={reprocessPhoto}
  onChangeEnhanceLevel={setPhotoEnhanceLevel}
/>
                <details className="manual-url-box">
                  <summary>사진 주소 직접 확인/수정</summary>
                  <TextArea label="업로드된 사진 URL — 한 줄에 1개씩" value={form.photosText} onChange={(v) => updateField('photosText', v)} rows={4} />
                </details>
              </section>
              )}

              {isAdminMode && (
              <details className="admin-details" open={detailFieldsOpen || Boolean(editingId)} onToggle={(event) => setDetailFieldsOpen(event.currentTarget.open)}>
                <summary>3. 상세정보 더 입력하기</summary>
                 {(entryValues.proposedArea || entryValues.proposedDirection) && <p className="muted">자동 제안값은 아직 저장된 정보가 아닙니다. 실제 매물과 일치하는지 확인한 후 <button type="button" className="small-btn" onClick={confirmEntryFacts}>실제와 일치 확인</button> 또는 직접 수정하고 저장하세요.</p>}
                <div className="two-cols">
                  <Field label="면적(㎡)" value={form.area ?? ''} onChange={(v) => updateField('area', v)} placeholder={entryValues.proposedArea || '실제 면적'} />
                  <Field
                    label="총층수"
                    value={form.total_floor_info || form.floor_info}
                    onChange={(v) => setLatestForm((prev) => ({ ...prev, total_floor_info: v }))}
                    placeholder="지상 4층 / 지하 1층"
                  />
                </div>
                {adminMultiFamilySale && <div className="two-cols">
                  <SelectField label="주인세대 여부" value={adminOwnerlessSale ? '없음' : form.owner_unit || '선택'} options={[...new Set(['선택','있음','없음',form.owner_unit].filter(Boolean))]} onChange={(v) => {
                    const next = v === '선택' ? '' : v;
                    setLatestForm(prev => ({...prev,owner_unit:next,direction:next==='없음' || isOwnerlessMultiFamilySale(prev) ? '' : prev.direction}));
                  }} />
                  {adminOwnerlessSale && <p className="muted">주인세대 없음 · 실제 건물 주출입구 방향을 선택하세요.</p>}
                </div>}
                <div className="three-cols">
                  <Field label="방향 (실제 방향과 기준)" value={form.direction ?? ''} onChange={(v) => { updateField('direction', v); setDirectionChoice(String(v).match(/^(남동향|남서향|북동향|북서향|동향|서향|남향|북향)/u)?.[1] || '확인필요'); }} placeholder="예: 남동향 / 거실 기준" />
                  <SelectField label="실제 방향 선택" value={adminDirection?.[1] || '선택'} options={['선택', ...DIRECTION_OPTIONS.filter(v => v !== '확인필요')]} onChange={(v) => { if (v !== '선택') updateField('direction', [v, adminOwnerlessSale ? '주출입구 기준' : adminDirection?.[2]].filter(Boolean).join(' / ')); }} />
                  <SelectField label="방향 기준 선택" value={adminDirection?.[2] || '선택'} options={[...new Set(['선택', adminOwnerlessSale ? undefined : adminDirection?.[2], ...(adminOwnerlessSale ? ['주출입구 기준'] : adminHousing ? ['거실 기준','안방 기준','방 기준','주실 기준'] : ['주된 출입구 기준'])].filter(Boolean))]} onChange={(v) => { if (v !== '선택' && adminDirection) updateField('direction', adminDirection[1] + ' / ' + v); }} />
                  <Field label="방/욕실·세대 구성 (기존 내용)" value={form.room_bath} onChange={(v) => updateField('room_bath', v)} placeholder="방 1 / 욕실 1" />
                  <Field label="총 방 수 (개)" inputMode="numeric" value={adminRooms.rooms} onChange={(v) => { if (/^\d*$/u.test(v)) updateField('room_bath', writeAdminRoomCounts(form.room_bath, v, adminRooms.baths)); }} />
                  <Field label={adminHousing ? "총 욕실 수 (개)" : "총 화장실 수 (개)"} inputMode="numeric" value={adminRooms.baths} onChange={(v) => { if (/^\d*$/u.test(v)) updateField('room_bath', writeAdminRoomCounts(form.room_bath, adminRooms.rooms, v)); }} />
                  <Field label="총 주차대수" value={form.parking} onChange={(v) => updateField('parking', v)} placeholder="총 8대 (없으면 0대)" />
                  <Field label="해당 층 / 호 (전체 건물은 총층수)" value={form.floor_info} onChange={(v) => updateField('floor_info', v)} placeholder="예: 2층 / 총 4층" />
                </div>
                <div className="two-cols">
                  <Field label="건물명" value={form.building_name || ''} onChange={(v) => updateField('building_name', v)} placeholder="예: 칸빌" />
                  <Field label="입주" value={form.move_in} onChange={(v) => updateField('move_in', v)} placeholder="즉시" />
                </div>
                <div className="three-cols">
                  <Field label="사용승인일" value={form.approval_date} onChange={(v) => updateField('approval_date', v)} placeholder="2007년 10월 25일" />
                  <Field label="구조" value={form.structure} onChange={(v) => updateField('structure', v)} placeholder="철근콘크리트구조" />
                  <BuildingUseFields value={form.main_use} onChange={(v) => updateField('main_use', v)} isLand={adminIsLand} />
                </div>
                <div className="two-cols">
                  <Field label="지상층수" value={form.floor_count} onChange={(v) => updateField('floor_count', v)} placeholder="4" />
                  <Field label="지하층수" value={form.basement_floor_count} onChange={(v) => updateField('basement_floor_count', v)} placeholder="0" />
                </div>

{(form.category?.includes('매매') || form.trade_type === '매매') && (
  <div className="admin-sale-box">
    <h4>매매 건물 정보</h4>
    <div className="three-cols">
      <Field label="총 세대수" value={form.total_units || ''} onChange={(v) => updateField('total_units', v)} placeholder="19세대" />
      <Field label="임대중 세대수" value={form.rented_units || ''} onChange={(v) => updateField('rented_units', v)} placeholder="18세대" />
      <Field label="공실 수" value={form.vacant_units || ''} onChange={(v) => updateField('vacant_units', v)} placeholder="1세대" />
    </div>

    <div className="three-cols">
      <Field label="대지면적" value={form.land_area || ''} onChange={(v) => updateField('land_area', v)} placeholder="281㎡" />
      <Field label="연면적" value={form.building_area || ''} onChange={(v) => updateField('building_area', v)} placeholder="450㎡" />
      <Field label="건축면적" value={form.total_area || ''} onChange={(v) => updateField('total_area', v)} placeholder="180㎡" />
      <Field label="엘리베이터" value={form.elevator || ''} onChange={(v) => updateField('elevator', v)} placeholder="없음" />
    </div>

    <div className="three-cols">
      <Field label="리모델링" value={form.remodeling || ''} onChange={(v) => updateField('remodeling', v)} placeholder="전체 리모델링" />
      <Field label="옥상방수" value={form.roof_waterproof || ''} onChange={(v) => updateField('roof_waterproof', v)} placeholder="완료" />
      <Field label="건물관리상태" value={form.building_condition || ''} onChange={(v) => updateField('building_condition', v)} placeholder="양호" />
    </div>
<TextArea
  label="투자 포인트"
  value={form.investment_point || ''}
  onChange={(v) => updateField('investment_point', v)}
  rows={3}
  placeholder="임대수요, 위치, 수익성, 리모델링 상태 등"
/>

<TextArea
  label="참고/주의사항"
  value={form.risk_note || ''}
  onChange={(v) => updateField('risk_note', v)}
  rows={3}
  placeholder="융자, 공실, 수리 필요사항 등"
/>
</div>
)}

{!(form.category?.includes('매매') || form.trade_type === '매매') && (
  <Field
    label="대표 입지 키워드"
    value={form.investment_point || ''}
    onChange={(v) => updateField('investment_point', v)}
    placeholder="예: 통근버스 노선·도서관 인근"
  />
)}

<TextArea
  label="상세설명"
  value={form.description}
  onChange={(v) => updateField('description', v)}
  rows={4}
/>
                    <div className="two-cols">
                  <Field label="지도 이미지 URL" value={form.map_image} onChange={(v) => updateField('map_image', v)} />
                  <Field label="지도 링크" value={form.map_link} onChange={(v) => updateField('map_link', v)} />
                </div>
                <SelectableOptionGroup
                  label="옵션/편의"
                  value={form.convenienceText}
                  options={OPTION_PRESETS.convenienceText}
      standardOptions={standardRoomEntry ? ROOM_STANDARD_OPTIONS : []}
      extraOptions={standardRoomEntry ? ROOM_EXTRA_OPTIONS : null}
                  onChange={(v) => updateField('convenienceText', v)}
                  placeholder="예: 건조기, 공기청정기"
                />
                <SelectableOptionGroup
                  label="안전시설"
                  value={form.safetyText}
                  options={OPTION_PRESETS.safetyText.filter(v=>v!=='실사진 확인 매물'||!photoClaimUnavailable(form))}
                  onChange={(v) => updateField('safetyText', v)}
                  placeholder="예: 보안등, 관리실"
                />
                <SelectableOptionGroup
                  label="생활권"
                  value={form.educationText}
                  options={OPTION_PRESETS.educationText}
      standardOptions={standardLifeEntry ? GUMI_STANDARD_LIFE : []}
                  onChange={(v) => updateField('educationText', v)}
                  placeholder="예: 역세권, 산책로 인근"
                />
              </details>
              )}
{isAdminMode && (
  <section className="admin-section-block public-private-fields">
    <h4>4. 공개용 정보</h4>
    <TextArea label="한줄 요약" value={form.summary} onChange={(v) => updateField('summary', v)} rows={2} placeholder="손님 상세 화면 상단에 보일 짧은 요약" />
    <TextArea label="상세 설명" value={form.description} onChange={(v) => updateField('description', v)} rows={4} placeholder="구조, 상태, 장점, 입주 조건 등 공개 가능한 설명" />
    {(form.category?.includes('매매') || form.trade_type === '매매') && <Field label="월 관리비 (실제 금액 / 없음)" value={form.maintenance_fee} onChange={(v) => updateField('maintenance_fee', v)} placeholder="예: 월 10만원 / 관리비 없음" />}
    <TextArea label="관리비 포함 항목 및 비목별 금액" value={form.maintenance_includes} onChange={(v) => updateField('maintenance_includes', v)} rows={3} placeholder="예: 공용전기 2만원&#10;수도 2만원&#10;인터넷 1만원&#10;세부금액 미제공 시 그 사유 기록" />
    <SelectableOptionGroup
      label="옵션"
      value={form.convenienceText}
      options={OPTION_PRESETS.convenienceText}
      standardOptions={standardRoomEntry ? ROOM_STANDARD_OPTIONS : []}
      extraOptions={standardRoomEntry ? ROOM_EXTRA_OPTIONS : null}
      onChange={(v) => updateField('convenienceText', v)}
      placeholder="예: 건조기, 공기청정기"
    />
    <TextArea label="위치 설명" value={form.location_description} onChange={(v) => updateField('location_description', v)} rows={3} placeholder="공단 출퇴근, 버스, 편의점, 생활권 등" />
    <TextArea label="추천 대상" value={form.recommended_for} onChange={(v) => updateField('recommended_for', v)} rows={3} placeholder="직장인 1인 거주, 넓은 투룸 선호 고객 등" />
    <TextArea label="사진 설명" value={form.photo_captions} onChange={(v) => updateField('photo_captions', v)} rows={4} placeholder="한 줄에 사진 1장 설명&#10;예: 거실 전경&#10;예: 주방과 옵션 상태" />
    {!adminIsLand && <div className="two-cols">
      {['위반건축물','미등기건물'].map(flag => <SelectField key={flag} label={flag + ' 여부 (공부 확인)'} value={readAdminLegalFlag(form.legal_notice, flag)} options={['미확인','해당','미해당']} onChange={(v) => updateField('legal_notice', writeAdminLegalFlag(form.legal_notice, flag, v))} />)}
    </div>}
    <TextArea label="중개대상물 표시·광고 사항" value={form.legal_notice} onChange={(v) => updateField('legal_notice', v)} rows={4} placeholder="추가로 고지할 표시·광고 사항" />
  </section>
)}
{isAdminMode && (
  <section className="admin-section-block private-admin-fields">
    <h4>5. 비공개 관리자용 정보</h4>
    <TextArea label="비공개 메모" value={form.private_memo} onChange={(v) => updateField('private_memo', v)} rows={4} placeholder="손님용 화면에는 절대 표시되지 않습니다." />
    <div className="three-cols">
      <Field label="실제 호수" value={form.real_unit} onChange={(v) => updateField('real_unit', v)} placeholder="예: 303호" />
      <Field label="공동현관 비밀번호" value={form.entrance_password} onChange={(v) => updateField('entrance_password', v)} placeholder="예: 1234*" />
      <Field label="열쇠 위치" value={form.key_location} onChange={(v) => updateField('key_location', v)} placeholder="예: 우편함, 사무실 보관" />
    </div>
    <div className="three-cols">
      <Field label="집주인 이름" value={form.owner_name} onChange={(v) => updateField('owner_name', v)} placeholder="예: 홍길동" />
      <Field label="집주인 연락처" value={form.owner_phone} onChange={(v) => updateField('owner_phone', v)} placeholder="예: 010-0000-0000" />
      <Field label="중개의뢰 받은 방법" value={form.request_method} onChange={(v) => updateField('request_method', v)} placeholder="예: 전화, 방문, 블로그" />
    </div>
    <TextArea label="의뢰인 정보" value={form.client_info} onChange={(v) => updateField('client_info', v)} rows={3} />
    <TextArea label="담당 직원 메모" value={form.staff_memo} onChange={(v) => updateField('staff_memo', v)} rows={3} />
    <div className="two-cols">
      <SelectField label="광고 노출 여부" value={form.ad_visibility} onChange={(v) => updateField('ad_visibility', v)} options={['공개', '비공개', '검수대기', '광고중지']} />
      <Field label="내부 관심 태그" value={form.internal_tags} onChange={(v) => updateField('internal_tags', v)} placeholder="예: 급확인, 집주인직접, 재방문필요" />
    </div>
  </section>
)}
              {isAdminMode && (
              <section className="admin-section-block quick-check-box">
  <h4>입력자료 한눈에 확인</h4>
  <p className="muted">
    저장하기 전에 제목, 가격, 주소, 면적, 방향, 방/욕실, 사진 수를 한 번에 확인하세요.
  </p>
<div className={quickReady ? 'quick-status ok' : 'quick-status warn'}>
  {quickReady
    ? '기본 확인 완료: 저장 전 상세 내용만 한 번 더 확인하세요.'
    : `필수 확인 필요: ${quickMissingItems.join(', ')}`}
</div>
  <div className="quick-check-grid">
    <div>
      <span>제목</span>
      <strong>{form.title || '제목 미입력'}</strong>
    </div>

    <div>
      <span>매물종류</span>
      <strong>{isStaffMode ? quickRoomType : (form.category || '미입력')}</strong>
    </div>

    <div>
      <span>거래형태</span>
      <strong>{isStaffMode ? quickTradeType : (form.trade_type || '미입력')}</strong>
    </div>

    <div>
      <span>주소</span>
      <strong>{form.address || '주소 미입력'}</strong>
    </div>

    <div>
      <span>층/호</span>
      <strong>{isStaffMode ? [quickShowUnit && quickUnit ? quickUnit : '', quickFloor ? `${quickFloor}층` : '', quickTotalFloor ? `총 ${quickTotalFloor}층` : ''].filter(Boolean).join(' / ') || '미입력' : (form.floor_info || '미입력')}</strong>
    </div>

    <div>
      <span>보증금 / 월세</span>
      <strong>{form.deposit || '-'} / {form.rent || '-'}</strong>
    </div>

    <div>
      <span>관리비</span>
      <strong>{isStaffMode ? maintenanceType : (form.maintenance_fee || '미입력')}</strong>
    </div>

    <div>
      <span>방/욕실</span>
      <strong>{form.room_bath || '미입력'}</strong>
    </div>

    <div>
      <span>입주가능일</span>
      <strong>{form.move_in || '미입력'}</strong>
    </div>

    <div>
      <span>{adminIsLand ? '토지면적' : adminWholeBuilding ? '건물 면적' : '전용면적'}</span>
      <strong>{entryValues.area || '미입력'}{entryValues.proposedArea ? ' (실제 확인 필요)' : ''}</strong>
    </div>
    <div>
      <span>방향</span>
      <strong>{entryValues.direction ? formatListingDirection(entryValues.direction, entryCategory, form.main_use) : `미입력 / ${adminOwnerlessSale ? '주출입구 기준' : listingDirectionBasis(entryCategory, form.main_use)}`}{adminOwnerlessSale ? ' · 주인세대 없음' : ''}{entryValues.proposedDirection ? ' (실제 확인 필요)' : ''}</strong>
    </div>

    <div>
      <span>주차</span>
      <strong>{form.parking || '확인 필요'}</strong>
    </div>
    {(entryValues.proposedArea || entryValues.proposedDirection) && <div><span>면적·방향 기본값 확인</span><button type="button" className="small-btn" onClick={confirmEntryFacts}>실제와 일치 확인</button></div>}

 <div>
  <span>사진</span>
  <strong>{photoUrls.length}장</strong>
</div>
</div>

<div style={{ marginTop: '14px' }}>
  <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end', flexWrap: 'wrap' }}>
    <button
      type="button"
      onClick={handleDaangnExcelDownload}
      style={{ backgroundColor: '#FF7E36', color: 'white', padding: '8px 14px', borderRadius: '4px', border: 'none', cursor: 'pointer', fontWeight: 'bold' }}
    >
      당근에 바로 등록하기
    </button>

    <button
      type="button"
      onClick={() => setPublishTab(publishTab === 'blog' ? '' : 'blog')}
      style={{ backgroundColor: '#173f73', color: 'white', padding: '8px 14px', borderRadius: '4px', border: 'none', cursor: 'pointer', fontWeight: 'bold' }}
    >
      블로그
    </button>

    <button
      type="button"
      onClick={() => setPublishTab(publishTab === 'instagram' ? '' : 'instagram')}
      style={{ backgroundColor: '#222', color: 'white', padding: '8px 14px', borderRadius: '4px', border: 'none', cursor: 'pointer', fontWeight: 'bold' }}
    >
      인스타
    </button>

    <button
      type="button"
      onClick={() => setPublishTab(publishTab === 'all' ? '' : 'all')}
      style={{ backgroundColor: '#0f766e', color: 'white', padding: '8px 14px', borderRadius: '4px', border: 'none', cursor: 'pointer', fontWeight: 'bold' }}
    >
      전체
    </button>
  </div>

  {publishTab && (
    <div style={{ marginTop: '14px', padding: '14px', border: '1px solid #d8dee9', borderRadius: '10px', backgroundColor: '#f8fafc' }}>
      {publishTab === 'all' && (
        <div style={{ marginBottom: '14px', textAlign: 'right' }}>
          <button
            type="button"
            onClick={handleDaangnExcelDownload}
            style={{ backgroundColor: '#FF7E36', color: 'white', padding: '8px 14px', borderRadius: '4px', border: 'none', cursor: 'pointer', fontWeight: 'bold' }}
          >
            당근에 바로 등록하기
          </button>
        </div>
      )}

      {(publishTab === 'blog' || publishTab === 'all') && (
        <section style={{ marginBottom: '16px' }}>
          <h4>블로그 발행자료</h4>

          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '8px' }}>
            <button type="button" onClick={() => handleBlogPublishCopy('블로그 제목', blogPublishData.title)}>제목 복사</button>
            <button type="button" onClick={() => handleBlogPublishCopy('블로그 본문', blogPublishData.body)}>본문 복사</button>
            <button type="button" onClick={() => handleBlogPublishCopy('블로그 태그', blogPublishData.tags)}>태그 복사</button>
          </div>

          <label style={{ display: 'block', fontWeight: 'bold', marginTop: '8px' }}>제목</label>
          <textarea readOnly value={blogPublishData.title} rows={2} style={{ width: '100%', padding: '8px' }} />

          <label style={{ display: 'block', fontWeight: 'bold', marginTop: '8px' }}>본문</label>
          <textarea readOnly value={blogPublishData.body} rows={12} style={{ width: '100%', padding: '8px' }} />

          <label style={{ display: 'block', fontWeight: 'bold', marginTop: '8px' }}>태그</label>
          <textarea readOnly value={blogPublishData.tags} rows={3} style={{ width: '100%', padding: '8px' }} />
          {blogPublishData.warnings?.length > 0 && (
            <p className="status-text">블로그 검증 경고: {blogPublishData.warnings.join(' / ')}</p>
          )}
        </section>
      )}

      {(publishTab === 'instagram' || publishTab === 'all') && (
        <section>
          <h4>인스타 발행자료</h4>

          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '8px' }}>
            <button type="button" onClick={() => handleBlogPublishCopy('인스타 문구', instagramPublishData.body)}>문구 복사</button>
            <button type="button" onClick={() => handleCopy('인스타 태그', instagramPublishData.tags)}>태그 복사</button>
            <button type="button" onClick={() => handleCopy('사진 URL', instagramPublishData.photos)}>사진 URL 복사</button>
          </div>

          <label style={{ display: 'block', fontWeight: 'bold', marginTop: '8px' }}>문구</label>
          <textarea readOnly value={instagramPublishData.body} rows={8} style={{ width: '100%', padding: '8px' }} />

          <label style={{ display: 'block', fontWeight: 'bold', marginTop: '8px' }}>태그</label>
          <textarea readOnly value={instagramPublishData.tags} rows={3} style={{ width: '100%', padding: '8px' }} />

          <label style={{ display: 'block', fontWeight: 'bold', marginTop: '8px' }}>사진 URL</label>
          <textarea readOnly value={instagramPublishData.photos} rows={5} style={{ width: '100%', padding: '8px' }} />
        </section>
      )}
    </div>
  )}
</div>

</section>
              )}
{isAdminMode && (
<div className="featured-badge-line">
  <label className="check-line">
    <input
      type="checkbox"
      checked={form.is_featured}
      onChange={(e) => updateField('is_featured', e.target.checked)}
    />
    추천 매물로 표시
  </label>

  <label className="badge-select-inline">
    <span>대표 배지</span>
    <select
      value={(form.badgesText || '').split('\n').map((v) => v.trim()).filter(Boolean)[0] || ''}
      onChange={(e) => {
        const selected = e.target.value;
        const lines = (form.badgesText || '').split('\n').map((v) => v.trim()).filter(Boolean);
        const rest = lines.slice(1).filter((v) => v !== selected);
        updateField('badgesText', selected ? [selected, ...rest].join('\n') : rest.join('\n'));
      }}
    >
      <option value="">선택안함</option>
      <option value="추천">추천</option>
      <option value="급매">급매</option>
      <option value="수익형">수익형</option>
      <option value="소액투자">소액투자</option>
      <option value="즉시입주">즉시입주</option>
      <option value="관리비포함">관리비포함</option>
      <option value="상가">상가</option>
      <option value="신축급">신축급</option>
      <option value="리모델링">리모델링</option>
    </select>
  </label>
</div>
)}
             
              {isAdminMode && (
              <label className="form-field full">
  <span>매물 뱃지</span>
  <textarea
    value={form.badgesText || ''}
    onChange={(e) => updateField('badgesText', e.target.value)}
    placeholder={`한 줄에 하나씩 입력
추천
급매
관리비포함
즉시입주
반전세가능
수익형`}
    rows={5}
  />
</label>
              )}
              {isAdminMode && (
                <label className="field">
                  <span>게시 상태</span>
                  <select value={form.status || 'pending'} onChange={(e) => updateField('status', e.target.value)}>
                    {POST_STATUS_OPTIONS.map((item) => (
                      <option key={`${item.label}-${item.value}`} value={item.value}>{item.label}</option>
                    ))}
                  </select>
                </label>
              )}
              {false && isStaffMode && (
                <section className="admin-section-block quick-check-box staff-review-box">
                  <h4>입력자료 한눈에 확인</h4>
                  <p className="muted">저장하기 전에 현장 입력값과 누락된 항목을 마지막으로 확인하세요.</p>
                  <div className={quickReady ? 'quick-status ok' : 'quick-status warn'}>
                    {quickReady ? '기본 확인 완료: 대표 검수대기로 저장됩니다.' : `필수 확인 필요: ${quickMissingItems.join(', ')}`}
                  </div>
                  <div className="quick-check-grid">
                    <div><span>사진</span><strong>{photoUrls.length}장</strong></div>
                    <div><span>주소</span><strong>{form.address || '주소 미입력'}</strong></div>
                    <div><span>매물/거래</span><strong>{quickRoomType} / {quickTradeType}</strong></div>
                    <div><span>가격</span><strong>{quickTradeType === '매매' ? `매매가 ${form.sale_price || '-'}만원` : `보증금 ${form.deposit || '-'} / 월세 ${form.rent || '-'}`}</strong></div>
                    <div><span>관리비</span><strong>{maintenanceType}{form.maintenance_fee && maintenanceType !== '관리비없음' && maintenanceType !== '확인필요' ? ` ${form.maintenance_fee}만원` : ''}</strong></div>
                    <div><span>관리비 항목</span><strong>{linesToArray(maintenanceItemsText).join(', ') || '선택 없음'}</strong></div>
                    <div><span>층/호수</span><strong>{[quickShowUnit && quickUnit ? quickUnit : '', quickFloor ? `${quickFloor}층` : '', quickTotalFloor ? `총 ${quickTotalFloor}층` : ''].filter(Boolean).join(' / ') || '미입력'}</strong></div>
                    <div><span>방/욕실</span><strong>방 {quickRoomCount || 0} / 욕실 {quickBathCount || 0}</strong></div>
                    <div><span>방향/입주</span><strong>{entryDirectionChoice} / {moveInChoice === '날짜 직접입력' ? (moveInDate || '날짜 미입력') : moveInChoice}</strong></div>
                    <div><span>주차</span><strong>{[parkingChoice, parkingTotal ? `총 ${parkingTotal}대` : '', parkingPerUnit ? `세대당 ${parkingPerUnit}대` : ''].filter(Boolean).join(' / ')}</strong></div>
                    <div><span>난방/엘리베이터</span><strong>{heatingChoice} / {elevatorChoice}</strong></div>
                    <div><span>게시상태</span><strong>{postStatusLabel}로 저장</strong></div>
                  </div>
                </section>
              )}
              {isAdminMode && duplicateWarning && (
                <section className="admin-section-block duplicate-warning-box">
                  <h4>중복 매물 확인</h4>
                  <p>{duplicateWarning.message}</p>
                  <div className="duplicate-warning-actions">
                    <button
                      type="button"
                      className="small-btn"
                      onClick={() => {
                        startEdit(duplicateWarning.duplicate);
                        setDuplicateWarning(null);
                      }}
                    >
                      기존 매물 보기
                    </button>
                    <button type="button" className="primary-btn" onClick={() => saveProperty(null, true)}>
                      새로 등록 계속
                    </button>
                    <button type="button" className="small-btn" onClick={() => setDuplicateWarning(null)}>
                      취소
                    </button>
                  </div>
                </section>
              )}
              {(!isStaffMode || (STAFF_REGISTRATION_CLASSIC && staffView === 'register')) && (
  <div className="submit-action-row">
    <button className="primary-btn submit-btn" type="submit" disabled={isStaffMode && !quickReady} title={isStaffMode && !quickReady ? `필수 확인 필요: ${quickMissingItems.join(', ')}` : undefined}>
      {editingId ? '수정 저장' : isStaffMode ? '대표 검수대기로 등록' : '매물 등록하기'}
    </button>

    {editingId && canEditExisting && (
      <button
        type="button"
        className="small-btn"
        onClick={() => deleteProperty(editingId)}
        style={{
          color: '#ffffff',
          background: '#b71c1c',
          borderColor: '#b71c1c',
        }}
      >
        삭제
      </button>
    )}
  </div>
)}
              <p className="status-text">{status}</p>
            </form>
            )}

            {canEditExisting && adminView === 'lookup' && (
              <section className="admin-property-lookup" aria-labelledby="property-lookup-title">
                <h1 id="property-lookup-title">매물번호 빠른조회</h1>

                <form className="admin-property-lookup-form" onSubmit={handlePropertyLookup}>
                  <input
                    ref={lookupInputRef}
                    type="text"
                    inputMode="numeric"
                    enterKeyHint="search"
                    autoComplete="off"
                    value={lookupNumber}
                    onChange={(event) => {
                      setLookupNumber(event.target.value);
                      setLookupResult(null);
                      setLookupSearched(false);
                      setLookupSubmittedNumber('');
                    }}
                    placeholder="매물번호 입력"
                    aria-label="매물번호"
                  />
                  <button type="submit">조회</button>
                </form>

                {recentLookupNumbers.length > 0 && (
                  <div className="admin-property-lookup-recent">
                    <strong>최근 조회</strong>
                    <div>
                      {recentLookupNumbers.map((number) => (
                        <button
                          key={number}
                          type="button"
                          onClick={() => {
                            setLookupResult(null);
                            setLookupSearched(false);
                            setLookupSubmittedNumber('');
                            setLookupNumber(number);
                            lookupPropertyByNumber(number);
                          }}
                        >
                          {number}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {lookupSearched &&
                  lookupSubmittedNumber === lookupNumber.trim() &&
                  !lookupResult && (
                  <p className="admin-property-lookup-empty">
                    해당 매물번호를 찾을 수 없습니다.
                  </p>
                )}

                {lookupResult && lookupSubmittedNumber === lookupNumber.trim() && (
                  <div className="admin-property-lookup-result">
                    <dl>
                      <div><dt>매물번호</dt><dd>{getPublicPropertyNumber(lookupResult)}</dd></div>
                      <div><dt>최초 등록자</dt><dd>{getInitialPropertyRegistrant(lookupResult)}</dd></div>
                      <div><dt>등록자 식별정보</dt><dd>{lookupResult.staff_code || lookupResult.created_by || lookupResult.updated_by || '대표 관리자'}</dd></div>
                      <div>
                        <dt>등록일</dt>
                        <dd>
                          {lookupResult.created_at && !Number.isNaN(new Date(lookupResult.created_at).getTime())
                            ? new Date(lookupResult.created_at).toLocaleDateString('ko-KR')
                            : '확인 필요'}
                        </dd>
                      </div>
                      <div><dt>소재지</dt><dd>{lookupResult.address || '확인 필요'}</dd></div>
                      <div><dt>매물 종류</dt><dd>{lookupResult.category || '확인 필요'}</dd></div>
                      <div>
                        <dt>거래·가격</dt>
                        <dd>
                          {lookupResult.trade_type === '매매' || lookupResult.category?.includes('매매')
                            ? `${lookupResult.trade_type || '매매'} · ${formatAmount(lookupResult.sale_price)}`
                            : `${lookupResult.trade_type || '임대'} · 보증금 ${formatAmount(lookupResult.deposit)} / 월세 ${formatAmount(lookupResult.rent)}`}
                        </dd>
                      </div>
                      <div><dt>게시 상태</dt><dd>{STATUS_LABELS[lookupResult.status || 'pending'] || lookupResult.status || '확인 필요'}</dd></div>
                      <div>
                        <dt>대표검수</dt>
                        <dd>
                          {lookupResult.status === 'published'
                            ? '검수완료'
                            : lookupResult.status === 'hold'
                              ? '보류'
                              : '검수대기'}
                        </dd>
                      </div>
                    </dl>
                    <button type="button" className="admin-property-lookup-detail" onClick={() => startEdit(lookupResult, true)}>
                      매물 수정
                    </button>
                    <button
                      type="button"
                      className="admin-property-lookup-detail"
                      onClick={() => {
                        setAdminDetailProperty(lookupResult);
                        setAdminDetailTab('public');
                        setLookupNumber('');
                        setLookupResult(null);
                        setLookupSearched(false);
                        setLookupSubmittedNumber('');
                        selectAdminView('manage');
                      }}
                    >
                      매물 상세보기
                    </button>
                  </div>
                )}

                <p className="admin-property-lookup-install">
                  자주 사용하면 브라우저 메뉴에서 ‘홈 화면에 추가’를 선택하세요.
                </p>
              </section>
            )}

            
            {isAdminMode && adminView === 'ai' && (
              <section className="admin-list ai-admin-center-v3">
                <div className="ai-v3-head">
                  <div>
                    <span className="ai-v3-kicker">KHAN AI CONTROL</span>
                    <h3>🤖 AI 관리센터</h3>
                    <p className="muted">등록된 매물을 자동 점검해 수정이 필요한 순서대로 보여줍니다.</p>
                  </div>
                  <button type="button" className="small-btn" onClick={() => reload()}>새로고침</button>
                </div>

                <div className="ai-v3-summary">
                  <div><span>전체 매물</span><strong>{aiAuditRows.length}</strong></div>
                  <div className="danger"><span>🔴 법정 표시사항 점검 필요</span><strong>{aiCriticalCount}</strong></div>
                  <div className="warning"><span>🟡 일반 품질 확인</span><strong>{aiWarningCount}</strong></div>
                  <div className="success"><span>🟢 정상</span><strong>{aiOkCount}</strong></div>
                  <div><span>공개중</span><strong>{aiPublishedCount}</strong></div>
                </div>

                <div className="ai-v3-list-head">
                  <div>
                    <h4>AI 매물 자동점검</h4>
                    <p className="muted">법정 표시사항 누락과 일반 품질(사진·지도·요약)을 구분하여 점검합니다.</p>
                    <button type="button" className="primary-btn" disabled={rentalRepairBusy} onClick={()=>repairRecordedRentalFacts(false)}>{rentalRepairBusy ? '전체 임대 매물 복구 중' : '전체 임대 매물 일괄 복구 (건축물대장 포함)'}</button>
                    <button type="button" className="small-btn" disabled={rentalRepairBusy} onClick={()=>repairRecordedRentalFacts(true)}>실사진 확인 표시 오류 정리</button>
                    <p className="muted">옵션·방/욕실·해당 층은 추정하여 저장하지 않습니다. 기존 기록이나 확인된 자료만 사용합니다.</p>
                    <p className="muted">공식 건축물대장으로 주용도·사용승인일·총층수·주차대수를 보완하고, 호실별 정보는 동일 매물의 기존 기록에서만 복구합니다. 기존 값과 공개 상태는 유지합니다. 관리비·입주일·호실 전용면적·방향은 공적 대장에 없으므로 기존 확인 자료에서만 복구합니다.</p>
                    {rentalRepairBusy && <><p role="status">{rentalRepairProgress}</p><button type="button" className="small-btn" onClick={()=>{rentalRepairStop.current=true;setRentalRepairProgress('현재 주소 처리 후 중단합니다…');}}>중단</button></>}
                    {rentalRepairReport && <div><strong>전체 {rentalRepairReport.total}건 / 처리 {rentalRepairReport.processed}건 / 대장 조회 성공 {rentalRepairReport.ledgerSuccess}개 주소 / 복구 {rentalRepairReport.repaired}건 ({rentalRepairReport.changedFields}항목) / 실제 확인 필요 {rentalRepairReport.unresolved.length}건 / 저장 실패 {rentalRepairReport.failures.length}건</strong>{rentalRepairReport.stopped && <p>일부 매물 미처리: 버튼을 다시 실행하면 누락 항목부터 재점검합니다.</p>}{rentalRepairReport.apiFailures>=5 && <p>건축물대장 연속 조회 실패: 기존 기록 복구만 계속했습니다. API 정상화 후 재실행하세요.</p>}{rentalRepairReport.unresolved.length>0 && <details><summary>실제 확인 필요 매물 전체 보기</summary>{rentalRepairReport.unresolved.map(row=><p key={row.number}>#{row.number} {row.address} — {row.missing.join(', ')}{row.reason ? ' ('+row.reason+')' : ''}</p>)}</details>}{rentalRepairReport.failures.length>0 && <details open><summary>저장 실패 내역</summary>{rentalRepairReport.failures.map((row,i)=><p key={i}>#{row.number} {row.reason}</p>)}</details>}</div>}
                  </div>
                </div>

                <div className="ai-v3-list-head" style={{display:'flex',flexWrap:'wrap',gap:8,alignItems:'center'}}>
                  <label>점검 유형 <select value={auditFilter} onChange={e=>{setAuditFilter(e.target.value);setAuditPage(1);}}>
                  <option value="all">전체 점검</option><option value="price">가격 불일치</option><option value="legal">표시·광고 누락</option><option value="suggested">면적·방향 기본값 확인</option><option value="critical">중요 오류 전체</option>
                  </select></label>
                  <label>매물 찾기 <input value={auditSearch} onChange={e=>{setAuditSearch(e.target.value);setAuditPage(1);}} placeholder="매물번호·주소·호실" /></label>
                  <strong>{filteredAuditRows.length}건</strong>
                </div>
                <div className="ai-v3-list">
                  {filteredAuditRows.length ? filteredAuditRows.slice((currentAuditPage-1)*50,currentAuditPage*50).map(({ property, critical, warning, score, level, photoCount }) => (
                    <article className={`ai-v3-row ${level}`} key={`ai-v3-${property.id}`}>
                      <div className="ai-v3-score"><strong>{score}</strong><span>점</span></div>
                      <div className="ai-v3-main">
                        <div className="ai-v3-title">
                          <strong>#{getPublicPropertyNumber(property) || '-'} {property.title || '제목 없는 매물'}</strong>
                          <em>{level === 'critical' ? '법정 표시사항 점검' : level === 'warning' ? '일반 품질 확인' : '정상'}</em>
                        </div>
                        <p>{property.address || '주소 미입력'} · 사진 {photoCount}장</p>
                        <div className="ai-v3-chips">
                          {critical.map((item, index) => <span className="critical" key={`c-${property.id}-${index}`}>{item}</span>)}
                          {warning.map((item, index) => <span className="warning" key={`w-${property.id}-${index}`}>{item}</span>)}
                          {!critical.length && !warning.length && <span className="ok">점검 통과</span>}
                        </div>
                      </div>
                      <div className="ai-v5-actions">
                        <button
                          type="button"
                          className={`small-btn ai-v5-ad-btn ${String(aiAdPropertyId) === String(property.id) ? 'active' : ''}`}
                          onClick={() => {
                            setAiAdPropertyId(property.id);
                            setAiAdChannel('blog');
                            setAiAdCopyStatus('');
                            window.setTimeout(() => {
                              document.getElementById('ai-v5-ad-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                            }, 100);
                          }}
                        >
                          {String(aiAdPropertyId) === String(property.id) ? '광고작성 열림' : '광고작성'}
                        </button>
                        <button type="button" className="small-btn" onClick={() => startEdit(property, true)}>수정</button>
                      </div>
                    </article>
                  )) : <div className="empty-box">점검할 매물이 없습니다.</div>}
                </div>

                <div className="gumi-import-actions">
                  <button type="button" disabled={currentAuditPage===1} onClick={()=>setAuditPage(currentAuditPage-1)}>이전</button>
                  <span>{currentAuditPage} / {auditPageCount}</span>
                  <button type="button" disabled={currentAuditPage===auditPageCount} onClick={()=>setAuditPage(currentAuditPage+1)}>다음</button>
                </div>
                {aiAdProperty && (
                  <section id="ai-v5-ad-panel" className="ai-v5-ad-panel">
                    <div className="ai-v5-ad-head">
                      <div>
                        <span className="ai-v3-kicker">AI AD WRITER</span>
                        <span className="ai-v7-quality">광고 정밀수정 V9</span>
                        <h4>광고 자동작성 · #{getPublicPropertyNumber(aiAdProperty) || '-'} {aiAdProperty.title || '제목 없는 매물'}</h4>
                      </div>
                      <button type="button" className="small-btn" onClick={() => setAiAdPropertyId(null)}>닫기</button>
                    </div>

                    {(aiAdAudit?.critical?.length > 0 || aiAdAudit?.warning?.length > 0 || aiAdBlog?.warnings?.length > 0) && (
                      <div className="ai-v5-warning">
                        <strong>게시 전 확인</strong>
                        <span>{[...(aiAdAudit?.critical || []), ...(aiAdAudit?.warning || []), ...(aiAdBlog?.missingFields || [])].filter((v, i, a) => a.indexOf(v) === i).join(' · ') || '표시광고 정보를 확인하세요.'}</span>
                      </div>
                    )}

                    <div className="ai-v5-tabs">
                      {Object.entries(aiAdChannels).map(([key, item]) => (
                        <button type="button" key={key} className={aiAdChannel === key ? 'active' : ''} onClick={() => { setAiAdChannel(key); setAiAdCopyStatus(''); }}>{item.label}</button>
                      ))}
                    </div>

                    {aiAdCurrent && (
                      <>
                        <div className="ai-v7-meta">
                          <span>{aiAdCurrent.guide}</span>
                          <strong>{aiAdCurrent.text.length.toLocaleString()}자</strong>
                        </div>
                        <textarea className="ai-v5-textarea" readOnly value={aiAdCurrent.text} />
                        <div className="ai-v5-copy-row">
                          <button type="button" className="primary-btn" disabled={Boolean(aiAdAudit?.critical?.length)} onClick={() => copyAiAdText(aiAdCurrent.text, aiAdCurrent.label)}>전체 복사</button>
                          <a className="small-btn ai-v5-preview-link" href={aiAdDetailUrl} target="_blank" rel="noreferrer">매물 페이지 보기</a>
                          {aiAdCopyStatus && <strong>{aiAdCopyStatus}</strong>}
                        </div>
                      </>
                    )}
                  </section>
                )}

                <div className="ai-v3-next">
                  <strong>다음 단계</strong>
                  <span>이 화면 배포가 확인되면 광고 자동작성 · 고객문의 · 일일리포트를 순서대로 연결합니다.</span>
                </div>
              </section>
            )}

{isAdminMode && adminView === 'staff' && (
              <section className="admin-list admin-staff-manager">
                <h3>직원관리</h3>
                <p className="muted">직원이 등록한 매물의 담당자 정보를 확인합니다.</p>
                {adminStaffMembers.length ? (
                  adminStaffMembers.map((member) => (
                    <div className="admin-list-item" key={`${member.code}-${member.name}`}>
                      <div className="admin-item-title">
                        <strong>{member.name}</strong>
                      </div>
                      <span>직원 코드: {member.code}</span>
                    </div>
                  ))
                ) : (
                  <div className="empty-box">등록된 직원 정보가 없습니다.</div>
                )}
              </section>
            )}

            {false && isStaffMode && (
              <div className="admin-list staff-draft-list">
                <h3>임시저장된 내가 등록한 매물 목록</h3>
                {staffSavedItems.length ? (
                  staffSavedItems.map((item, index) => (
                    <div className="admin-list-item" key={`${item.createdAt}-${index}`}>
                      <div className="admin-item-title">
                        <strong>{item.title}</strong>
                        <em className="status-chip status-pending">임시저장</em>
                      </div>
                      <span>{item.address || '주소 미입력'} · {item.createdAt}</span>
                    </div>
                  ))
                ) : (
                  <div className="empty-box">이번 접속에서 임시저장한 매물이 아직 없습니다.</div>
                )}
              </div>
            )}

            {canEditExisting && (adminView === 'manage' || adminView === 'review' || adminView === 'duplicates') && (

  <div className="admin-list">
    <h3>{adminView === 'review' ? '대표검수' : '매물관리'}</h3>
    <p className="muted">
      {adminView === 'review'
        ? '직원이 임시저장한 검수대기 매물을 확인하고 공개 또는 보류 처리하세요.'
        : '사진을 보고 매물을 확인한 뒤 수정 또는 광고올리기를 누르세요.'}
    </p>
    {daangnPreparationResult && (
      <section
        aria-live="polite"
        style={{
          margin: '14px 0',
          padding: '16px',
          border: `2px solid ${daangnPreparationResult.status === 'error' ? '#dc2626' : '#ff7e36'}`,
          borderRadius: '14px',
          background: daangnPreparationResult.status === 'error' ? '#fff1f2' : '#fff8f2'
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', alignItems: 'start' }}>
          <div>
            <strong style={{ display: 'block', fontSize: '18px' }}>
              {daangnPreparationResult.status === 'preparing'
                ? '당근 게시자료 준비 중'
                : daangnPreparationResult.status === 'error'
                  ? '당근 게시자료 준비 실패'
                  : '당근 게시자료 준비 완료'}
            </strong>
            <span style={{ display: 'block', marginTop: '4px', color: '#475569' }}>
              매물번호 {getPublicPropertyNumber(daangnPreparationResult.property)} · {daangnPreparationResult.title}
            </span>
          </div>
          <button type="button" onClick={() => setDaangnPreparationResult(null)}>닫기</button>
        </div>

        <p style={{ margin: '12px 0 8px' }}>{daangnPreparationResult.message}</p>

        {daangnPreparationResult.status !== 'preparing' && daangnPreparationResult.text && (
          <>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '8px', marginBottom: '10px' }}>
              <div><strong>문구 복사</strong><br />{daangnPreparationResult.copied ? '완료' : '권한 차단 또는 실패'}</div>
              <div><strong>원본 사진 URL 전달</strong><br />{daangnPreparationResult.photoCount || 0}장</div>
              <div><strong>파일 저장</strong><br />사용 안 함</div>
              <div><strong>확장프로그램</strong><br />{daangnPreparationResult.connectorConnected ? '연결됨 · 자동첨부 실행 중' : '미설치·미연결'}</div>
            </div>
            <label style={{ display: 'block', fontWeight: 700, marginBottom: '6px' }} htmlFor="daangn-copy-preview">
              복사된 문구 미리보기
            </label>
            <textarea
              id="daangn-copy-preview"
              readOnly
              value={daangnPreparationResult.text}
              rows={9}
              style={{ width: '100%', resize: 'vertical' }}
            />
            <div style={{ marginTop: '8px', overflowWrap: 'anywhere' }}>
              <strong>매물 링크:</strong>{' '}
              <a href={daangnPreparationResult.detailUrl} target="_blank" rel="noreferrer">
                {daangnPreparationResult.detailUrl}
              </a>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginTop: '12px' }}>
              <button type="button" onClick={retryDaangnCopy}>문구 다시 복사</button>
              <button
                type="button"
                onClick={() => {
                  const opened = window.open(daangnPreparationResult.detailUrl, '_blank', 'noopener,noreferrer');
                  if (!opened) setDaangnPreparationResult((current) => ({ ...current, linkOpenMessage: '팝업이 차단되었습니다. 위 매물 링크를 직접 누르세요.' }));
                }}
              >
                매물 상세 열기
              </button>
              <a
                className="primary-btn"
                href="https://ads-lite.business.daangn.com/advertisements/home-feed/business-profile-create/?businessProfileId=2203025"
                target="_blank"
                rel="noreferrer"
              >
                당근 광고 작성 화면 열기
              </a>
            </div>
            {[daangnPreparationResult.copyRetryMessage, daangnPreparationResult.linkOpenMessage]
              .filter(Boolean)
              .map((message, index) => <p key={`${message}-${index}`} style={{ margin: '8px 0 0', color: '#b45309' }}>{message}</p>)}
          </>
        )}
      </section>
    )}
    {status && adminDetailProperty && <p className="status-text" role="status">{status}</p>}
    <AdminPropertyTabs
      property={adminDetailProperty}
      activeTab={adminDetailTab}
      setActiveTab={setAdminDetailTab}
      onEdit={canEditExisting ? (property) => startEdit(property, true) : undefined}
    />

{(adminView === 'review'
  ? properties.filter((property) => (property.status || 'pending') === 'pending')
  : properties
).map((property) => {
  const isSale =
    property.category?.includes('매매') ||
    property.trade_type === '매매';

  const representativePhoto =
    toTextList(property.photos).length
      ? toTextList(property.photos)[0]
      : '';

  const isAdvertisingOpen = advertisingPropertyId === property.id;
  const completedAdvertisingChannels = ADVERTISING_CHANNELS.filter((channel) =>
    isAdvertisingChannelDone(property, channel.tag)
  );
  const hasLegacyAdvertisingDone = parseAdvertisingTags(property.internal_tags)
    .includes(LEGACY_ADVERTISING_DONE_TAG);
  const cleanPhotoCount = getCleanPropertyPhotos(property).length;
  const isBlogPhotoSaving =
    String(blogPhotoProgress.propertyId) === String(property.id);

  const statusText =
    STATUS_LABELS[property.status || 'pending'] ||
    property.status ||
    '임시저장';

    // KHAN_INSTAGRAM_SEO_AUTO_V1
    const cleanInstagramText = (value) =>
      String(value ?? '')
        .replace(/\r?\n+/gu, ' ')
        .replace(/\s+/gu, ' ')
        .trim();

    const instagramAddress =
      cleanInstagramText(property.address) || '구미시';

    const instagramCategorySource = [
      property.legal_property_type,
      property.category,
      property.title
    ]
      .map(cleanInstagramText)
      .filter(Boolean)
      .join(' ');

    const instagramPropertyTypeRules = [
      ['원룸건물', '원룸건물'],
      ['미니투룸', '미니투룸'],
      ['다가구주택', '다가구'],
      ['다가구', '다가구'],
      ['쓰리룸', '쓰리룸'],
      ['투룸', '투룸'],
      ['원룸', '원룸'],
      ['오피스텔', '오피스텔'],
      ['아파트', '아파트'],
      ['상가', '상가'],
      ['사무실', '사무실'],
      ['토지', '토지']
    ];

    const instagramPropertyType =
      instagramPropertyTypeRules.find(([keyword]) =>
        instagramCategorySource.includes(keyword)
      )?.[1] ||
      cleanInstagramText(property.category) ||
      '부동산';

    const instagramTradeType =
      cleanInstagramText(property.trade_type) ||
      (isSale ? '매매' : '월세');

    const instagramAdminArea =
      instagramAddress.match(/([가-힣]+(?:시|군))(?=\s|$)/u)?.[1] || '';

    const instagramTown =
      instagramAddress.match(/([가-힣0-9]+(?:읍|면))(?=\s|$)/u)?.[1] || '';

    const instagramNeighborhood =
      instagramAddress.match(
        /([가-힣0-9]+(?:동|리))(?=\s|\d|길|로|$)/u
      )?.[1] || '';

    const instagramLocalArea = [
      instagramTown,
      instagramNeighborhood
    ]
      .filter(Boolean)
      .join(' ');

    const instagramSeoArea =
      instagramLocalArea ||
      instagramAdminArea ||
      instagramAddress;

    const instagramSearchKeyword = [
      instagramAdminArea,
      instagramTown,
      instagramNeighborhood,
      instagramPropertyType,
      instagramTradeType
    ]
      .filter(Boolean)
      .filter((value, index, list) => list.indexOf(value) === index)
      .join(' ');

    const instagramPriceText = isSale
      ? `💰 매매가 ${formatAmount(property.sale_price)} / 인수가 ${formatAmount(
          property.acquisition_price
        )}`
      : `💰 보증금 ${formatAmount(property.deposit)} / 월세 ${formatAmount(
          property.rent
        )}`;

    const instagramLegalPrice = isSale
      ? `매매가 ${formatAmount(property.sale_price)}`
      : `보증금 ${formatAmount(property.deposit)} / 월세 ${formatAmount(
          property.rent
        )}`;

    const instagramTitlePrice = isSale
      ? property.sale_price
        ? `매매가 ${formatAmount(property.sale_price)}`
        : ''
      : [formatAmount(property.deposit), formatAmount(property.rent)]
          .filter(Boolean)
          .join('/');

    const instagramFeatureSource = [
      property.summary,
      property.description,
      property.detailed_description,
      property.location_description,
      property.remodeling,
      ...(Array.isArray(property.badges) ? property.badges : [])
    ]
      .map(cleanInstagramText)
      .filter(Boolean)
      .join(' ');

    const instagramFeatures = [
      /리모델링/u.test(instagramFeatureSource) ? '리모델링' : '',
      /풀옵션/u.test(instagramFeatureSource) ? '풀옵션' : '',
      /즉시\s*입주/u.test(instagramFeatureSource) ? '즉시입주' : '',
      /엘리베이터|승강기/u.test(instagramFeatureSource)
        ? '엘리베이터'
        : '',
      /산단|산업단지/u.test(instagramFeatureSource)
        ? '산업단지 인근'
        : ''
    ]
      .filter(Boolean)
      .slice(0, 3);

    const instagramSeoTitle = [
      instagramSearchKeyword ||
        cleanInstagramText(property.title) ||
        '구미 부동산 매물',
      instagramTitlePrice,
      instagramFeatures.slice(0, 2).join('·')
    ]
      .filter(Boolean)
      .join('｜');

    const instagramIntro =
      `${instagramSeoArea}에서 ${instagramPropertyType} ` +
      `${instagramTradeType} 매물을 찾는 분께 추천드립니다.` +
      (instagramFeatures.length
        ? ` ${instagramFeatures.join('·')} 조건을 확인해 보세요.`
        : '');

    const instagramSummary =
      cleanInstagramText(property.summary || property.description);

    const makeInstagramTag = (value) =>
      cleanInstagramText(value)
        .replace(/^#+/u, '')
        .replace(/\s+/gu, '')
        .replace(/[^0-9A-Za-z가-힣_]/gu, '');

    const instagramTagCandidates = [
      instagramNeighborhood &&
        `${instagramNeighborhood}${instagramPropertyType}`,
      instagramNeighborhood &&
        `${instagramNeighborhood}${instagramTradeType}`,
      instagramTown && `${instagramTown}${instagramPropertyType}`,
      instagramTown && `${instagramTown}${instagramTradeType}`,
      instagramAdminArea &&
        `${instagramAdminArea}${instagramPropertyType}`,
      instagramAdminArea &&
        `${instagramAdminArea}${instagramTradeType}`,
      instagramAdminArea && `${instagramAdminArea}부동산`,
      isSale && instagramPropertyType === '원룸건물'
        ? `${instagramAdminArea || '구미'}원룸건물매매`
        : '',
      isSale && /다가구|원룸건물/u.test(instagramPropertyType)
        ? `${instagramAdminArea || '구미'}수익형부동산`
        : '',
      '칸공인중개사'
    ];

    const instagramTags = [
      ...new Set(
        instagramTagCandidates
          .map(makeInstagramTag)
          .filter(Boolean)
      )
    ]
      .filter((tag) => tag.length <= 20)
      .slice(0, 10)
      .map((tag) => `#${tag}`)
      .join(' ');

    const instagramDirectionBasis = cleanInstagramText(
      property.direction_basis ||
        property.direction_base ||
        property.direction_standard
    );

    const instagramDirection = [
      cleanInstagramText(property.direction),
      isOwnerlessMultiFamilySale(property) ? '주인세대 없음' : '',
      instagramDirectionBasis
        ? `(${instagramDirectionBasis})`
        : ''
    ]
      .filter(Boolean)
      .join(' ');

    const instagramMaintenanceIncludes = cleanInstagramText(
      Array.isArray(property.maintenance_includes)
        ? property.maintenance_includes.join(', ')
        : property.maintenance_includes ||
            property.management_includes
    );

    const instagramText = [
      `🏠 ${instagramSeoTitle}`,
      instagramIntro,
      instagramPriceText,
      instagramSummary &&
      !instagramIntro.includes(instagramSummary)
        ? instagramSummary
        : '',
      `🔢 매물번호 ${getPublicPropertyNumber(property)}`,
      `📍 ${instagramAddress}`,
      '',
      '【중개대상물 표시·광고 사항】',
      `중개대상물 종류: ${
        property.legal_property_type ||
        property.category ||
        '확인 필요'
      }`,
      `거래형태: ${instagramTradeType}`,
      `소재지: ${instagramAddress || '확인 필요'}`,
      `거래가격: ${instagramLegalPrice}`,
      !isSale
        ? `관리비: ${property.maintenance_fee || '확인 필요'}`
        : '',
      !isSale && instagramMaintenanceIncludes
        ? `관리비 포함 항목: ${instagramMaintenanceIncludes}`
        : '',
      `면적: ${
        property.exclusive_area ||
        property.area ||
        '확인 필요'
      }`,
      `해당 층: ${
        property.floor_info ||
        property.current_floor ||
        property.floor ||
        '확인 필요'
      }`,
      `총층수: ${
        property.total_floors ||
        property.total_floor ||
        property.total_floor_info ||
        '확인 필요'
      }`,
      `방/욕실: ${
        property.room_bath ||
        (
          property.rooms ||
          property.room_count ||
          property.bathrooms ||
          property.bathroom_count
            ? `${property.rooms || property.room_count || '-'} / ${
                property.bathrooms ||
                property.bathroom_count ||
                '-'
              }`
            : '확인 필요'
        )
      }`,
      `방향: ${instagramDirection || '확인 필요'}`,
      !isSale
        ? `입주가능일: ${
            property.move_in_date ||
            property.move_in ||
            '확인 필요'
          }`
        : '',
      `총주차대수: ${
        property.parking_total ||
        property.total_parking ||
        property.parking ||
        '확인 필요'
      }`,
      `사용승인일: ${
        property.approval_date ||
        property.use_approval_date ||
        '확인 필요'
      }`,
      `주용도: ${
        property.main_use ||
        property.legal_main_use ||
        '확인 필요'
      }`,
      `건물구조: ${
        property.building_structure ||
        property.structure ||
        '확인 필요'
      }`,
      '',
      `상호명: ${OFFICE.name}`,
      `소재지: ${OFFICE.address}`,
      `대표공인중개사: ${OFFICE.broker}`,
      `등록번호: ${OFFICE.regNo}`,
      `연락처: ${OFFICE.phone} / ${OFFICE.tel}`,
      '',
      '🌐 더 많은 구미·칠곡 임대·매매 매물은 칸공인중개사 홈페이지에서 확인하세요.',
      '홈페이지: https://www.khanhouse.co.kr',
      isSale
        ? '구미 원룸건물·다가구 매물: https://www.khanhouse.co.kr/gumi-rental-building-sale'
        : '구미원룸·투룸 월세 매물: https://www.khanhouse.co.kr/gumi-one-room',
      '',
      '📱 플레이스토어에서 ‘칸공인중개사’를 검색하세요.',
      '',
      instagramTags
    ]
      .filter(Boolean)
      .join('\n');

const facebookAd = buildNaverBlogAd(property);
const facebookText = [facebookAd.title, facebookAd.body].filter(Boolean).join('\n\n');

  return (
    <div className="admin-list-item" key={property.id}>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: '96px 1fr',
          gap: '12px',
          alignItems: 'start'
        }}
      >
        <div>
          {representativePhoto ? (
            <img
              src={representativePhoto}
              alt="대표사진"
              style={{
                width: '96px',
                height: '82px',
                objectFit: 'cover',
                borderRadius: '10px',
                border: '1px solid #e5e7eb'
              }}
            />
          ) : (
            <div
              style={{
                width: '96px',
                height: '82px',
                borderRadius: '10px',
                border: '1px solid #e5e7eb',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: '12px',
                color: '#64748b',
                background: '#f8fafc'
              }}
            >
              사진 없음
            </div>
          )}
        </div>

        <div>
          <div className="admin-item-title">
            <strong>{property.title || '제목 미입력 매물'}</strong>
            <em className={`status-chip status-${property.status || 'pending'}`}>
              {statusText}
            </em>
            {completedAdvertisingChannels.length > 0 && (
              <span
                className="status-chip"
                style={{ background: '#e0f2fe', color: '#075985', border: '1px solid #7dd3fc' }}
              >
                광고 {completedAdvertisingChannels.length}/4 완료
              </span>
            )}
            {hasLegacyAdvertisingDone && completedAdvertisingChannels.length === 0 && (
              <span className="status-chip" title="이전 통합 완료 표시로, 채널별 완료 여부는 확인되지 않았습니다.">
                이전 광고완료(채널 미확인)
              </span>
            )}
          </div>

          <p className="muted" style={{ margin: '4px 0 8px' }}>
            매물번호 {getPublicPropertyNumber(property) || '발급 대기'} / 최초 등록자 {getInitialPropertyRegistrant(property)}
            <br />
            {property.address || '주소 미입력'}
          </p>

          <span>
            {isSale
              ? `매매가 ${formatAmount(property.sale_price)} / 인수가 ${formatAmount(property.acquisition_price)} / 월세수입 ${formatAmount(property.total_monthly_rent)} / 월순수익 ${formatAmount(property.net_profit)}`
              : `보증금 ${formatAmount(property.deposit)} / 월세 ${formatAmount(property.rent)} / 관리비 ${property.maintenance_fee || '확인 필요'}`}
          </span>

          <div className="admin-review-card-actions">
            <button type="button" onClick={() => startEdit(property)}>
              수정
            </button>

            <button
              type="button"
              onClick={() =>
                setAdvertisingPropertyId(isAdvertisingOpen ? null : property.id)
              }
            >
              광고올리기
            </button>

            {adminView === 'review' && (
              <button
                type="button"
                className="primary-btn"
                onClick={() => changePropertyStatus(property.id, 'published')}
              >
                공개(게시)
              </button>
            )}

            <button
              type="button"
              onClick={() => changePropertyStatus(property.id, 'hold')}
            >
              보류
            </button>

            {isAdminMode && adminView === 'review' && (
              <button
                type="button"
                className="admin-review-delete-btn"
                onClick={() => deleteReviewProperty(property)}
              >
                삭제
              </button>
            )}
          </div>

          {isAdvertisingOpen && (
            <div
              style={{
                marginTop: '10px',
                padding: '10px',
                border: '1px solid #e5e7eb',
                borderRadius: '10px',
                background: '#f8fafc',
                display: 'flex',
                gap: '8px',
                flexWrap: 'wrap'
              }}
            >
              <button
                type="button"
                onClick={async () => {
                  try {
                    setAdvertisingPropertyId(property?.id || '');
                    const blogAd = buildNaverBlogAd(property);
                    if (!approveAdvertisementCopy(blogAd, setStatus)) return;
                    let popupWarning = '';
                    try {
                      window.open(
                        'https://blog.naver.com/GoBlogWrite.naver',
                        '_blank',
                        'noopener,noreferrer'
                      );
                    } catch {
                      popupWarning = '네이버 블로그 창을 열지 못했습니다. 팝업 허용 여부를 확인해 주세요.';
                    }
                    const copied = await copyNaverBlogAd(blogAd);
                    const message = copied
                      ? (copied === 'html'
                        ? '사진을 본문에 분산한 글이 복사되었습니다. 네이버에 붙여넣은 뒤 사진 표시를 확인해 주세요. 편집기가 사진을 제외하면 각 사진 위치에 직접 업로드해 주세요.'
                        : '텍스트가 복사되었습니다. 네이버에 붙여넣고 표시된 사진 위치에 사진을 업로드해 주세요.')
                      : '네이버 블로그 문구를 복사하지 못했습니다. 다시 시도해 주세요.';
                    const statusMessage = [message, popupWarning].filter(Boolean).join(' ');
                    setStatus(statusMessage);
                    window.alert(statusMessage);
                  } catch (error) {
                    console.error('네이버 블로그 문구 생성 오류:', error);
                    const errorMessage =
                      '네이버 블로그 문구 생성 중 오류가 발생했습니다. 매물 정보를 확인한 뒤 다시 시도해 주세요.';
                    setStatus(errorMessage);
                    window.alert(errorMessage);
                  }
                }}
              >
                네이버 블로그 내용
              </button>

              <button
                type="button"
                disabled={!cleanPhotoCount || isBlogPhotoSaving}
                onClick={async () => {
                  setBlogPhotoProgress({
                    propertyId: property.id,
                    current: 0,
                    total: cleanPhotoCount
                  });
                  try {
                    await saveBlogPropertyPhotos(
                      property,
                      setStatus,
                      ({ current, total }) => setBlogPhotoProgress({
                        propertyId: property.id,
                        current,
                        total
                      })
                    );
                  } finally {
                    setBlogPhotoProgress({
                      propertyId: '',
                      current: 0,
                      total: 0
                    });
                  }
                }}
              >
                {!cleanPhotoCount
                  ? '등록 사진 없음'
                  : isBlogPhotoSaving
                    ? `사진 준비 중 ${blogPhotoProgress.current}/${blogPhotoProgress.total}`
                    : `블로그 사진 가져가기 ${cleanPhotoCount}장`}
              </button>

              <button
                type="button"
                onClick={() => handleDaangnExcelDownload(property)}
              >
                당근에 바로 등록하기
              </button>

              <SocialPhotoShareButtons
                property={property}
                instagramText={buildLegalInstagramCaption(facebookAd, instagramTags)}
                facebookText={facebookText}
                setStatus={setStatus}
              />
              {isAdminMode && (
                <div
                  style={{
                    flexBasis: '100%',
                    display: 'flex',
                    flexWrap: 'wrap',
                    gap: '8px',
                    paddingTop: '8px',
                    borderTop: '1px solid #cbd5e1'
                  }}
                >
                  {ADVERTISING_CHANNELS.map((channel) => {
                    const completed = isAdvertisingChannelDone(property, channel.tag);
                    return (
                      <button
                        key={channel.key}
                        type="button"
                        disabled={Boolean(advertisingSaveId)}
                        aria-pressed={completed}
                        onClick={() => changeAdvertisingChannelDone(property, channel, !completed)}
                        style={{
                          background: completed ? '#e0f2fe' : '#155e75',
                          color: completed ? '#075985' : '#ffffff',
                          border: '1px solid #155e75',
                          fontWeight: 700
                        }}
                      >
                        {advertisingSaveId === property.id
                          ? '저장 중...'
                          : completed ? `${channel.label} 완료 취소` : `${channel.label} 완료`}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
})}
        {isAdminMode && duplicateManagerOpen && (
          <div
            style={{
              position: 'fixed',
              inset: 0,
              zIndex: 10000,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '20px',
              background: 'rgba(0, 0, 0, 0.5)',
            }}
            onClick={() => setDuplicateManagerOpen(false)}
          >
            <div
              style={{
                width: 'min(1100px, 96vw)',
                maxHeight: '90vh',
                overflowY: 'auto',
                padding: '24px',
                borderRadius: '22px',
                background: '#ffffff',
              }}
              onClick={(event) => event.stopPropagation()}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '16px',
                  marginBottom: '20px',
                }}
              >
                <div>
                  <h2 style={{ margin: 0 }}>중복매물 관리</h2>
                  <p style={{ margin: '6px 0 0' }}>
                    같은 주소와 같은 호수로 등록된 매물입니다.
                  </p>
                </div>

                <button
                  type="button"
                  className="small-btn"
                  onClick={() => setDuplicateManagerOpen(false)}
                >
                  닫기
                </button>
              </div>

              {duplicatePropertyGroups.length === 0 ? (
                <div
                  style={{
                    padding: '50px 20px',
                    textAlign: 'center',
                    border: '1px solid #dddddd',
                    borderRadius: '16px',
                  }}
                >
                  현재 중복매물이 없습니다.
                </div>
              ) : (
                <div style={{ display: 'grid', gap: '20px' }}>
                  {duplicatePropertyGroups.map((group, groupIndex) => {
                    const firstProperty = group[0];
                    const duplicateParts =
                      getPropertyDuplicateParts(firstProperty);

                    return (
                      <section
                        key={
                          group.map((item) => item.id).join('-') ||
                          `duplicate-${groupIndex}`
                        }
                        style={{
                          padding: '18px',
                          border: '2px solid #efcaca',
                          borderRadius: '18px',
                          background: '#fffafa',
                        }}
                      >
                        <div
                          style={{
                            marginBottom: '14px',
                            fontWeight: 800,
                          }}
                        >
                          <div style={{ color: '#c62828' }}>
                            중복 {group.length}건
                          </div>

                          <div>
                            {firstProperty?.address || '-'}
                          </div>

                          <div>
                            호수: {duplicateParts?.unit || '-'} · {firstProperty?.category || '-'} / {firstProperty?.trade_type || '-'}
                          </div>
                        </div>

                        <div style={{ display: 'grid', gap: '12px' }}>
                          {group.map((property) => {
                            const photoUrl =
                              toTextList(property.photos)[0] ||
                              toTextList(property.photosText)[0] ||
                              '';

                            return (
                              <div
                                key={property.id}
                                style={{
                                  display: 'grid',
                                  gridTemplateColumns:
                                    '110px minmax(0, 1fr) auto',
                                  alignItems: 'center',
                                  gap: '14px',
                                  padding: '14px',
                                  border: '1px solid #dddddd',
                                  borderRadius: '14px',
                                  background: '#ffffff',
                                }}
                              >
                                <div
                                  style={{
                                    width: '110px',
                                    height: '85px',
                                    overflow: 'hidden',
                                    borderRadius: '10px',
                                    background: '#eeeeee',
                                  }}
                                >
                                  {photoUrl ? (
                                    <img
                                      src={photoUrl}
                                      alt={property.title || '매물 사진'}
                                      style={{
                                        width: '100%',
                                        height: '100%',
                                        objectFit: 'cover',
                                      }}
                                    />
                                  ) : (
                                    <div
                                      style={{
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        width: '100%',
                                        height: '100%',
                                      }}
                                    >
                                      사진 없음
                                    </div>
                                  )}
                                </div>

                                <div>
                                  <strong>
                                    {property.title || '제목 없는 매물'}
                                  </strong>

                                  <div style={{ marginTop: '5px' }}>
                                    {property.address || '-'}
                                  </div>

                                  <div>
                                    호수:{' '}
                                    {property.real_unit ||
                                      property.floor_info ||
                                      '-'}
                                  </div>

                                  <div>
                                    등록자:{' '}
                                    {property.staff_name ||
                                      property.created_by ||
                                      '대표 관리자'}
                                  </div>

                                  <div>
                                    상태:{' '}
                                    {STATUS_LABELS[
                                      property.status || 'pending'
                                    ] ||
                                      property.status ||
                                      '-'}
                                  </div>
                                </div>

                                <div
                                  style={{
                                    display: 'flex',
                                    gap: '8px',
                                  }}
                                >
                                  <button
                                    type="button"
                                    className="small-btn"
                                    onClick={() => {
                                      startEdit(property);
                                      setDuplicateManagerOpen(false);
                                    }}
                                  >
                                    수정
                                  </button>

                                  <button
                                    type="button"
                                    className="small-btn"
                                    onClick={() =>
                                      deleteDuplicateProperty(property)
                                    }
                                    style={{
                                      color: '#ffffff',
                                      background: '#b71c1c',
                                      borderColor: '#b71c1c',
                                    }}
                                  >
                                    삭제
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </section>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}
  </div>
)}
          </div>
        )}
      </div>
    </div>
  );
}
function toTextList(value) {
  if (Array.isArray(value)) return value.filter(Boolean);

  return String(value || '')
    .split(/\n|,/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function getDaangnPrice(property) {
  const isSale =
    property.category?.includes('매매') ||
    property.trade_type === '매매';

  if (isSale) {
    return property.sale_price ? `매매 ${formatAmount(property.sale_price)}` : '매매 가격협의';
  }

  if (property.trade_type === '전세') {
    return property.deposit ? `전세 ${formatAmount(property.deposit)}` : '전세 가격협의';
  }

  return `보증금 ${formatAmount(property.deposit)} / 월세 ${formatAmount(property.rent)}`;
}

function buildDaangnAd(property) {
  const propertyType = [
    property.category,
    property.trade_type
  ].filter(Boolean).join(' ');

  const price = getDaangnPrice(property);

  const options = toTextList(property.convenience)
    .slice(0, 12)
    .join(', ');

  const titleBase =
    property.title ||
    `${property.address || '구미'} ${propertyType}`;

  const title = `${titleBase}｜${price}`.slice(0, 60);

  const body = [
    `🏠 ${propertyType || '구미 부동산 매물'}`,
    `📍 ${property.address || '구미시'}`,
    `💰 ${price}`,
    `관리비: ${property.maintenance_fee || '확인 필요'}`,
    '',
    property.summary || '',
    '',
    `구조: ${property.room_bath || property.structure || '확인 필요'}`,
    `면적: ${property.area || '확인 필요'}`,
    `층수: ${property.floor_info || property.total_floor_info || '확인 필요'}`,
    `방향: ${property.direction || '확인 필요'}`,
    `입주가능일: ${property.move_in || '협의 가능'}`,
    `주차: ${property.parking || '확인 필요'}`,
    options ? `옵션: ${options}` : '',
    property.location_description
      ? `생활권: ${property.location_description}`
      : '',
    '',
    '✅ 실사진 직접 확인 매물',
    '✅ 허위매물 없이 확인 후 안내드립니다.',
    '',
    `문의: ${OFFICE.phone}`,
    '',
      '【중개대상물 표시·광고 사항】',
      `중개대상물 종류: ${property.legal_property_type || property.category || '확인 필요'}`,
      `거래형태: ${property.trade_type || '확인 필요'}`,
      `소재지: ${property.address || '확인 필요'}`,
      `거래가격: ${price || '확인 필요'}`,
      `관리비: ${property.maintenance_fee || '확인 필요'}`,
      `면적: ${property.exclusive_area || property.area || '확인 필요'}`,
      `해당 층: ${property.floor || property.floor_info || '확인 필요'}`,
      `총층수: ${property.total_floors || property.total_floor_info || '확인 필요'}`,
      `방/욕실: ${
        property.room_bath ||
        (property.rooms || property.bathrooms
          ? `${property.rooms || '-'} / ${property.bathrooms || '-'}`
          : '확인 필요')
      }`,
      `방향: ${property.direction || '확인 필요'}`,
      `입주가능일: ${property.move_in_date || property.move_in || '확인 필요'}`,
      `총주차대수: ${property.parking_total || property.parking || '확인 필요'}`,
      `사용승인일: ${property.approval_date || '확인 필요'}`,
      '',
      `상호명: ${OFFICE.name}`,
      `소재지: ${OFFICE.address}`,
      `대표공인중개사: ${OFFICE.broker}`,
      `등록번호: ${OFFICE.regNo}`,
      `연락처: ${OFFICE.phone} / ${OFFICE.tel}`,
  ]
    .filter((line) => line !== '')
    .join('\n');

  return { title, body };
}

function getPublicAdvertisingProperty(property) {
  const {
    private_memo,
    real_unit,
    entrance_password,
    key_location,
    owner_name,
    owner_phone,
    client_info,
    request_method,
    staff_memo,
    internal_tags,
    ...publicProperty
  } = property || {};

  return publicProperty;
}

function requestDaangnConnector(job, timeout = 4000) {
  return new Promise((resolve) => {
    const requestId = `kan-daangn-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    let timer;

    const finish = (connected) => {
      window.removeEventListener('message', handleMessage);
      window.clearTimeout(timer);
      resolve(connected);
    };

    const handleMessage = (event) => {
      if (event.source !== window || event.origin !== window.location.origin) return;
      if (event.data?.type !== 'KAN_DAANGN_CONNECTOR_ACK') return;
      if (event.data?.requestId !== requestId) return;
      finish(Boolean(event.data.ok));
    };

    window.addEventListener('message', handleMessage);
    timer = window.setTimeout(() => finish(false), timeout);
    window.postMessage(
      {
        type: 'KAN_DAANGN_PREPARE',
        requestId,
        payload: job
      },
      window.location.origin
    );
  });
}

async function prepareDaangnPosting(property, setStatus) {
  if (!property?.id) throw new Error('선택된 매물 정보가 없습니다.');

  const daangnCreateUrl = 'https://ads-lite.business.daangn.com/advertisements/home-feed/business-profile-create/?businessProfileId=2203025';
  const reservedDaangnTab = window.open(daangnCreateUrl, '_blank');
  const publicProperty = getPublicAdvertisingProperty(property);
  const detailUrl = `${window.location.origin}/listing/${encodeURIComponent(property.id)}`;
  const daangnAd = buildDaangnAd({ ...publicProperty, homepage_url: detailUrl });
  const text = `${daangnAd.title}\n\n${daangnAd.body}\n\n홈페이지 매물 상세보기: ${detailUrl}`;
  const photoUrls = getCleanPropertyPhotos(publicProperty);
  const connectorProperty = {
    ...publicProperty,
    homepage_url: detailUrl,
    daangn_title: daangnAd.title,
    daangn_body: daangnAd.body,
    photos: photoUrls
  };
  const job = {
    property: connectorProperty,
    channels: ['daangn'],
    createdAt: new Date().toISOString(),
    source: 'admin-daangn-button'
  };

  window.localStorage.setItem('kanAdConnectorProperty', JSON.stringify(connectorProperty));
  window.localStorage.setItem('kanAdConnectorJob', JSON.stringify(job));
  setStatus(`당근 자동등록을 시작합니다. 원본 사진 URL ${photoUrls.length}개를 확장프로그램에 전달 중입니다.`);

  const [copied, connectorConnected] = await Promise.all([
    copyAdvertisementText(text),
    requestDaangnConnector(job)
  ]);

  if (connectorConnected) {
    if (reservedDaangnTab && !reservedDaangnTab.closed) reservedDaangnTab.close();
  } else if (!reservedDaangnTab) {
    window.open(daangnCreateUrl, '_blank', 'noopener,noreferrer');
  }

  return {
    title: daangnAd.title,
    text,
    copied,
    photoCount: photoUrls.length,
    detailUrl,
    connectorConnected,
    popupOpened: Boolean(reservedDaangnTab)
  };
}

function buildDaangnRegistrationHelper(property) {
  const allText = [
    property.category,
    property.trade_type,
    property.summary,
    property.description,
    property.structure,
    property.elevator,
    property.parking,
    ...toTextList(property.convenience),
    ...toTextList(property.safety)
  ]
    .filter(Boolean)
    .join(' ');

  const normalizeMoney = (value) => {
    const text = String(value || '').trim();

    if (!text) return '확인 필요';

    return /^\d+(\.\d+)?$/.test(text)
      ? `${text}만원`
      : text;
  };

  const roomBathText = String(
    property.room_bath || ''
  );

  const roomMatch = roomBathText.match(/방\s*(\d+)/);
  const bathMatch = roomBathText.match(/욕실\s*(\d+)/);

  const rooms = roomMatch
    ? `${roomMatch[1]}개`
    : '확인 필요';

  const baths = bathMatch
    ? `${bathMatch[1]}개`
    : '확인 필요';

  const maintenanceItems = toTextList(
    property.maintenance_includes
  );

  const options = toTextList(
    property.convenience
  );

  const hasOption = (keyword) =>
    options.some((item) =>
      String(item).includes(keyword)
    ) || allText.includes(keyword);

  const maintenanceFee = normalizeMoney(
    property.maintenance_fee
  );

  const tradeType =
    property.trade_type || '확인 필요';

  const category =
    property.category || '확인 필요';

  const isSale =
    String(category).includes('매매') ||
    tradeType === '매매';

  const priceItems = isSale
    ? [
        ['거래유형', '매매'],
        [
          '매매가격',
          normalizeMoney(property.sale_price)
        ]
      ]
    : [
        ['거래유형', tradeType],
        [
          '보증금',
          normalizeMoney(property.deposit)
        ],
        [
          '월세',
          tradeType === '전세'
            ? '해당 없음'
            : normalizeMoney(property.rent)
        ]
      ];

  const maintenanceStatus = (keyword) => {
    const matched = maintenanceItems.some(
      (item) => String(item).includes(keyword)
    );

    return matched
      ? '관리비 포함'
      : '사용량만큼 또는 확인 필요';
  };

  const sections = [
    {
      title: '1. 기본정보',
      items: [
        ['주소', property.address || '확인 필요'],
        ['매물 종류', category],
        [
          '건축물 용도',
          property.main_use || '확인 필요'
        ],
        [
          '전용면적',
          property.area || '확인 필요'
        ],
        ['공급면적', '확인 필요']
      ]
    },
    {
      title: '2. 가격',
      items: priceItems
    },
    {
      title: '3. 매물정보',
      items: [
        [
          '사용승인일',
          property.approval_date || '확인 필요'
        ],
        ['방 수', rooms],
        ['욕실 수', baths],
        [
          '총층',
          property.floor_count ||
          property.total_floor_info ||
          '확인 필요'
        ],
        [
          '해당층',
          property.floor_info || '확인 필요'
        ],
        [
          '방향',
          property.direction || '확인 필요'
        ],
        ['대출 가능 여부', '확인 필요'],
        [
          '반려동물',
          allText.includes('반려동물 가능')
            ? '가능'
            : '확인 필요'
        ]
      ]
    },
    {
      title: '4. 시설정보',
      items: [
        [
          '복층',
          allText.includes('복층')
            ? '해당'
            : '해당 없음 또는 확인 필요'
        ],
        [
          '옥탑',
          allText.includes('옥탑')
            ? '해당'
            : '해당 없음 또는 확인 필요'
        ],
        [
          '엘리베이터',
          hasOption('엘리베이터') ||
          String(property.elevator || '').includes('있음')
            ? '있음'
            : '없음 또는 확인 필요'
        ],
        [
          '세탁기',
          hasOption('세탁기') ? '있음' : '확인 필요'
        ],
        [
          '냉장고',
          hasOption('냉장고') ? '있음' : '확인 필요'
        ],
        [
          '에어컨',
          hasOption('에어컨') ? '있음' : '확인 필요'
        ],
        [
          '전자레인지',
          hasOption('전자레인지')
            ? '있음'
            : '확인 필요'
        ],
        [
          '가스레인지',
          hasOption('가스레인지')
            ? '있음'
            : '확인 필요'
        ],
        [
          '인덕션',
          hasOption('인덕션') ? '있음' : '확인 필요'
        ],
        [
          '침대',
          hasOption('침대') ? '있음' : '확인 필요'
        ]
      ]
    },
    {
      title: '5. 관리비',
      items: [
        ['공용 관리비', maintenanceFee],
        [
          '관리비 포함 항목',
          maintenanceItems.length
            ? maintenanceItems.join(', ')
            : '확인 필요'
        ],
        ['전기료', maintenanceStatus('전기')],
        ['수도료', maintenanceStatus('수도')],
        ['가스비', maintenanceStatus('가스')],
        ['난방비', maintenanceStatus('난방')],
        ['인터넷비', maintenanceStatus('인터넷')],
        ['TV·유선방송', maintenanceStatus('유선')]
      ]
    },
    {
      title: '6. 상세정보',
      items: [
        [
          '입주가능일',
          property.move_in || '협의 가능'
        ],
        [
          '위치 한줄평',
          property.location_description ||
          '확인 필요'
        ],
        [
          '상세 설명',
          property.description ||
          property.summary ||
          '확인 필요'
        ],
        [
          '주차',
          property.parking || '확인 필요'
        ]
      ]
    },
    {
      title: '7. 사진',
      items: [
        [
          '등록된 사진',
          toTextList(property.photos).length
            ? `${toTextList(property.photos).length}장`
            : '확인 필요'
        ],
        ['평면도', '등록 여부 확인 필요']
      ]
    }
  ];

  const copyText = sections
    .map((section) => {
      const lines = section.items.map(
        ([label, value]) =>
          `${label}: ${value}`
      );

      return [
        `[${section.title}]`,
        ...lines
      ].join('\n');
    })
    .join('\n\n');

  return {
    sections,
    copyText
  };
}
function cleanBlogBodyStart(text) {
  return String(text || '').trimStart();
}

function buildNaverBlogAdLegacy(property) {
  const clean = (value) => String(value || '').trim();
  const compact = (value) => clean(value).replace(/\s+/g, ' ');
  const toList = (value) => toTextList(value).map(clean).filter(Boolean);

  const photoSource = toTextList(property.photos).length ? property.photos : property.photoUrls;
  const photos = toList(photoSource);

  const salePrice = property.salePrice || property.sale_price;
  const takeoverPrice =
    property.takeoverPrice ||
    property.acquisition_price ||
    property.takeover_price;
  const monthlyRent =
    property.monthlyRent ||
    property.total_monthly_rent ||
    property.monthly_rent;
  const netIncome = property.netIncome || property.net_profit || property.net_income;

  const options = [
    ...toList(property.convenience),
    ...toList(property.safety),
    ...toList(property.education)
  ];

  const maintenanceItems = toList(property.maintenance_includes);

  const category = clean(property.category) || '부동산 매물';
  const tradeType = clean(property.trade_type) || '거래형태 확인';
  const address = clean(property.address) || '구미시 일원';
  const isSale =
    category.includes('매매') ||
    tradeType === '매매';

  const getDong = (value) => {
    const text = clean(value)
      .replace('경상북도', '')
      .replace('경북', '')
      .replace('구미시', '')
      .trim();

    const match = text.match(/([가-힣0-9]+(?:동|읍|면|리))/);
    return match ? match[1] : '';
  };

  const dong = getDong(address);
  const locationTitle = dong ? `구미 ${dong}` : '구미';

  const moneyText = (value) => {
    const text = clean(value);
    if (!text) return '';
    if (text.includes('억') || text.includes('만') || text.includes('원')) return text;
    if (/^\d+(\.\d+)?$/.test(text.replaceAll(',', ''))) return `${Number(text.replaceAll(',', '')).toLocaleString()}만원`;
    return text;
  };

  const priceText = isSale
    ? [
        salePrice ? `매매가 ${moneyText(salePrice)}` : '',
        takeoverPrice ? `인수금 ${moneyText(takeoverPrice)}` : '',
        monthlyRent ? `월세수입 ${moneyText(monthlyRent)}` : '',
        netIncome ? `월순수익 ${moneyText(netIncome)}` : ''
      ].filter(Boolean).join(' / ') || '가격 상담 시 확인'
    : [
        property.deposit ? `보증금 ${moneyText(property.deposit)}` : '',
        property.rent ? `월세 ${moneyText(property.rent)}` : '',
        property.maintenance_fee ? `관리비 ${clean(property.maintenance_fee)}` : ''
      ].filter(Boolean).join(' / ') || '가격 상담 시 확인';

  const titleBenefit = [
    clean(property.maintenance_fee).includes('포함') ? '관리비포함' : '',
    clean(property.move_in).includes('즉시') ? '즉시입주' : '',
    clean(property.parking).includes('가능') ? '주차가능' : '',
    clean(property.remodeling) ? '리모델링' : ''
  ].filter(Boolean)[0] || '';

  const generatedTitle = [
    clean(property.title) || `${locationTitle} ${category} ${tradeType}`,
    address,
    isSale && salePrice ? `매매가 ${moneyText(salePrice)}` : '',
    isSale && takeoverPrice ? `인수금 ${moneyText(takeoverPrice)}` : '',
    isSale && monthlyRent ? `월세수입 ${moneyText(monthlyRent)}` : '',
    isSale && netIncome ? `월순수익 ${moneyText(netIncome)}` : '',
    !isSale ? [moneyText(property.deposit), moneyText(property.rent)].filter(Boolean).join('/') : '',
    titleBenefit
  ].filter(Boolean).join(' ');

  const title = compact(generatedTitle);

  const addInfo = (label, value) => {
    const text = clean(value);
    return `- ${label}: ${text || '계약 전 확인'}`;
  };

  const photoGuide = photos.length
    ? photos.map((url, index) => {
        const guide =
          index === 0 ? '대표사진 또는 외관 사진' :
          index === 1 ? '방 내부 전체 모습' :
          index === 2 ? '주방 또는 옵션 사진' :
          index === 3 ? '욕실 또는 세탁공간' :
          index === 4 ? '현관/수납/주차 등 추가 사진' :
          '추가 상세 사진';

        return `사진 ${index + 1}. ${guide}\n${url}`;
      }).join('\n\n')
    : '사진은 상담 시 확인 가능합니다.';

  const recommendText = clean(property.recommended_for) ||
    (isSale
      ? '구미 수익형 부동산, 다가구주택, 원룸건물 투자를 검토하시는 분께 추천드립니다.'
      : `${locationTitle}에서 월세 조건, 생활권, 출퇴근 동선을 함께 보고 싶은 분께 추천드립니다.`);

  const optionText = options.length
    ? options.join(', ')
    : '옵션 및 내부 상태는 현장 확인 후 안내드립니다.';

  const maintenanceText = maintenanceItems.length
    ? maintenanceItems.join(', ')
    : clean(property.maintenance_fee) || '계약 전 확인';

  const body = cleanBlogBodyStart([
    title,
    '',
    `안녕하세요. 구미 원룸·투룸·상가·다가구 매매를 안내하는 칸공인중개사입니다.`,
    `오늘 소개드릴 매물은 ${locationTitle}에 위치한 ${category} ${tradeType} 매물입니다.`,
    `${locationTitle} ${category}를 찾고 계신 분들이 가격, 위치, 구조, 관리비 조건을 한 번에 비교해 보실 수 있도록 핵심 내용을 정리해 드립니다.`,
    '',
    '[매물 핵심 요약]',
    addInfo('소재지', address),
    addInfo('매물종류', category),
    addInfo('거래형태', tradeType),
    addInfo('가격조건', priceText),
    addInfo('관리비', property.maintenance_fee),
    addInfo('면적', property.area),
    addInfo('층수', property.total_floor_info || property.floor_info),
    addInfo('방/욕실', property.room_bath),
    addInfo('방향', property.direction),
    addInfo('주차', property.parking),
    addInfo('입주가능일', property.move_in),
    addInfo('사용승인일', property.approval_date),
    '',
    '[위치와 생활권]',
    clean(property.location_description) ||
      `${locationTitle} 생활권에 있는 매물입니다. 주변 편의시설, 출퇴근 동선, 대중교통 이용 여부는 상담 시 매물 위치 기준으로 자세히 안내드리겠습니다.`,
    property.education?.length ? property.education.join(', ') : '',
    '',
    '[구조와 내부 상태]',
    clean(property.summary) || `${category} 구조의 매물로, 실제 조건은 현장 확인 후 안내드립니다.`,
    clean(property.description) || '사진과 현장 상태를 기준으로 내부 구조, 옵션, 채광, 소음 여부 등을 확인해 드리겠습니다.',
    property.room_bath ? `방/욕실 구성은 ${property.room_bath}입니다.` : '',
    property.area ? `면적은 ${property.area} 기준으로 안내드립니다.` : '',
    property.floor_info ? `층수 정보는 ${property.floor_info}입니다.` : '',
    '',
    '[옵션 및 관리비]',
    `옵션: ${optionText}`,
    `관리비 포함 항목: ${maintenanceText}`,
    clean(property.elevator) ? `엘리베이터: ${property.elevator}` : '',
    clean(property.structure) ? `건물 구조: ${property.structure}` : '',
    '',
    '[주차·입주·방향]',
    `주차: ${clean(property.parking) || '계약 전 확인'}`,
    `입주가능일: ${clean(property.move_in) || '계약 전 확인'}`,
    `방향: ${clean(property.direction) || '계약 전 확인'}`,
    '',
    '[이런 분께 추천드립니다]',
    recommendText,
    '',
    isSale ? '[투자 검토 포인트]' : '[임대 검토 포인트]',
    isSale
      ? [
          property.investment_point ? clean(property.investment_point) : '월세수입, 인수가, 융자 조건, 공실 여부를 함께 검토해 볼 수 있는 매물입니다.',
          property.risk_note ? `참고사항: ${clean(property.risk_note)}` : ''
        ].filter(Boolean).join('\n')
      : '보증금, 월세, 관리비, 입주일, 옵션 상태를 함께 비교하시면 실제 월 지출을 판단하기 좋습니다.',
    '',
    '[사진 안내]',
    photoGuide,
    '',
    '[문의 안내]',
    '매물은 현장 상황에 따라 계약 진행 여부나 조건이 달라질 수 있습니다.',
    '방문 전 전화 또는 문자로 매물 가능 여부를 확인해 주시면 빠르게 안내드리겠습니다.',
    '',
    `칸공인중개사사무소`,
    `대표공인중개사: ${OFFICE.broker}`,
    `문의: ${OFFICE.phone} / ${OFFICE.tel}`,
    `주소: ${OFFICE.address}`,
    `등록번호: ${OFFICE.regNo}`,
    '',
    '[중개대상물 표시·광고 사항]',
    addInfo('중개대상물 종류', category),
    addInfo('거래형태', tradeType),
    addInfo('소재지', address),
    addInfo('거래가격', priceText),
    addInfo('관리비', property.maintenance_fee),
    addInfo('면적', property.area),
    addInfo('층수', property.total_floor_info || property.floor_info),
    addInfo('방/욕실', property.room_bath),
    addInfo('방향', property.direction),
    addInfo('입주가능일', property.move_in),
    addInfo('주차', property.parking),
    addInfo('사용승인일', property.approval_date),
    clean(property.legal_notice),
    '',
    '※ 위 내용은 등록된 매물 정보를 기준으로 작성되었으며, 세부 조건은 계약 전 현장 및 공부서류 확인 후 최종 안내드립니다.'
  ].filter((line) => line !== '').join('\n'));

  const makeTag = (value) => String(value || '')
    .replace(/[#\s]/g, '')
    .replace(/[^0-9A-Za-z가-힣_]/g, '');

  const tagSeeds = [
    '구미부동산',
    '칸공인중개사',
    dong ? `구미${dong}` : '',
    dong && category ? `${dong}${category}` : '',
    category.includes('원룸') ? '구미원룸' : '',
    category.includes('투룸') ? '구미투룸' : '',
    category.includes('상가') ? '구미상가임대' : '',
    isSale ? '구미다가구매매' : '',
    isSale ? '구미수익형부동산' : '',
    tradeType.includes('월세') ? '구미월세' : '',
    `${makeTag(category)}${makeTag(tradeType)}`
  ];

  const tags = [...new Set(tagSeeds.map(makeTag).filter(Boolean))]
    .map((tag) => `#${tag}`)
    .join(' ');

  return {
    title,
    body,
    tags
  };
}

function normalizeBlogText(value) {
  return String(value ?? '')
    .replace(/빔프로잭트|빔프로젝트/gu, '빔프로젝터')
    .replace(/가스렌지/gu, '가스레인지')
    .replace(/천장형실링펜/gu, '천장형 실링팬')
    .replace(/해당층/gu, '해당 층')
    .replace(/수도용금|수고요금/gu, '수도요금')
    .replace(/남향ㅂ/gu, '남향')
    .replace(/국가\s*3\s*산업단지/gu, '국가3산단')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

const BLOG_DIRECTIONS = new Set(['동향', '서향', '남향', '북향', '남동향', '남서향', '북동향', '북서향']);

function normalizeBlogMoney(value) {
  const text = normalizeBlogText(value);
  if (!text) return '';
  if (/억|만원|원/u.test(text)) return text.replace(/만\s*원/gu, '만원');
  const number = Number(text.replaceAll(',', ''));
  if (!Number.isFinite(number)) return text;
  if (number >= 10000) {
    const eok = Math.floor(number / 10000);
    const man = number % 10000;
    return man ? `${eok}억 ${man.toLocaleString()}만원` : `${eok}억원`;
  }
  return `${number.toLocaleString()}만원`;
}

function normalizeBlogArea(value) {
  const text = normalizeBlogText(value);
  if (!text) return '';
  if (/㎡|평/u.test(text)) return text.startsWith('약 ') ? text : `약 ${text}`;
  return /^\d+(?:\.\d+)?$/u.test(text.replaceAll(',', '')) ? `약 ${text}㎡` : text;
}

function normalizeBlogDate(value) {
  const text = normalizeBlogText(value);
  if (!text) return '';
  const match = text.match(/^(\d{4})[-./년]\s*(\d{1,2})[-./월]\s*(\d{1,2})/u);
  return match ? `${Number(match[1])}년 ${Number(match[2])}월 ${Number(match[3])}일` : text;
}

function parseBlogRegion(address) {
  const text = normalizeBlogText(address);
  const cityCounty = text.match(/([가-힣]+(?:시|군|구))/u)?.[1] || '';
  const town = text.match(/([가-힣0-9]+(?:읍|면))/u)?.[1] || '';
  const neighborhoods = [...text.matchAll(/([가-힣0-9]+(?:동|리))/gu)].map((match) => match[1]);
  const neighborhood = neighborhoods.at(-1) || '';
  const shortAdmin = cityCounty.replace(/[시군구]$/u, '');
  return {
    city_county: cityCounty,
    town,
    neighborhood,
    short_admin: shortAdmin,
    display: [shortAdmin, town, neighborhood].filter(Boolean).join(' ') || text,
    formal: [cityCounty, town, neighborhood].filter(Boolean).join(' ') || text
  };
}

function normalizeBlogList(...sources) {
  const result = [];
  const seen = new Set();
  const append = (source) => {
    if (source == null || source === '') return;
    if (Array.isArray(source)) {
      source.forEach(append);
      return;
    }
    if (typeof source === 'object') {
      const preferredValue = [
        source.url, source.src, source.value, source.label,
        source.name, source.caption, source.description, source.text
      ].find((value) => value != null && value !== '');
      if (preferredValue != null) append(preferredValue);
      return;
    }
    String(source)
      .split(/[\n,]+/u)
      .map(normalizeBlogText)
      .filter(Boolean)
      .forEach((item) => {
        const key = item.replace(/\s+/gu, ' ');
        if (seen.has(key)) return;
        seen.add(key);
        result.push(item);
      });
  };
  sources.forEach(append);
  return result;
}

function normalizePhotoCaption(value) {
  return normalizeBlogText(value)
    .replace(/^\s*(?:사진\s*)?\d+\s*(?:번\s*사진)?\s*[.)\-–—:]?\s*/u, '')
    .trim();
}

function normalizeBlogProperty(property = {}) {
  property = property && typeof property === 'object' ? property : {};
  const clean = normalizeBlogText;
  const category = clean(property.category) || '부동산 매물';
  const tradeType = clean(property.trade_type || property.tradeType) || '거래형태 확인';
  const isSale = tradeType === '매매' || category.includes('매매');
  const propertyType = clean(
    category.replace(/월세|전세|반전세|단기임대|매매/gu, '').replace(/\s+/gu, ' ')
  ) || (isSale ? '건물' : '매물');
  const address = clean(property.address);
  const region = parseBlogRegion(address);
  const dong = region.neighborhood || region.town;

  const floorSource = clean(property.floor_info || property.floorInfo);
  const floorParts = floorSource.split('/').map(clean).filter(Boolean);
  const narrative = [property.description, property.legal_notice].map(clean).join(' ');
  const buildingFloorMatch = narrative.match(/(\d+)\s*층[^\d\n]{0,16}(\d+)\s*층/u);
  let floor = clean(
    property.current_floor || property.currentFloor ||
    floorParts.find((part) => !/(총|지상|지하)/u.test(part)) ||
    narrative.match(/해당\s*층\s*:?\s*(\d+\s*층)/u)?.[1] ||
    (buildingFloorMatch?.[2] ? `${buildingFloorMatch[2]}층` : '')
  );
  if (/^\d+$/u.test(floor)) floor = `${floor}층`;
  let totalFloors = clean(
    property.total_floor_info || property.totalFloors ||
    floorParts.find((part) => /(총|지상)/u.test(part)) ||
    (floorParts.length > 1 ? floorParts[1] : '') || property.floor_count ||
    (buildingFloorMatch?.[1] ? `${buildingFloorMatch[1]}층` : '')
  );
  if (/^\d+$/u.test(totalFloors)) totalFloors = `${totalFloors}층`;
  totalFloors = totalFloors.replace(/^지상\s*/u, '');

  const roomBath = clean(property.room_bath || property.roomBath);
  const roomBathNumbers = roomBath.match(/(?:방\s*)?(\d+(?:\.\d+)?)\s*(?:개)?\s*[\/.]\s*(?:욕실\s*)?(\d+(?:\.\d+)?)/u) ||
    roomBath.match(/방\s*(\d+(?:\.\d+)?).*욕실\s*(\d+(?:\.\d+)?)/u);
  const rooms = clean(property.rooms ?? property.room) || (roomBathNumbers?.[1] || '');
  const bathrooms = clean(property.bathrooms ?? property.bathroom ?? property.toilets ?? property.toilet_count) || (roomBathNumbers?.[2] || roomBath.match(/(?:욕실|화장실)\s*:?\s*(\d+)\s*개?/u)?.[1] || '');
  const legalUse = formatBuildingUse(clean(property.main_use));
  const housing = !(/근린생활시설|판매시설|공장|창고시설|업무시설|상가|사무소|숙박시설/u.test(legalUse) && !/오피스텔|주택|기숙사|고시원/u.test(legalUse));
  const isJeonse = tradeType === '전세';
  const areaSource = clean(property.area || property.exclusive_area || (isSale ? property.building_area || property.total_area : ''));
  const sqm = areaSource.match(/(\d[\d,]*(?:\.\d+)?)\s*(?:㎡|m²|m2|제곱미터)/iu);
  const legalArea = sqm ? (areaSource.startsWith('약') ? '약 ' : '') + sqm[1] + '㎡'
    : /^\d[\d,]*(?:\.\d+)?$/u.test(areaSource) ? areaSource + '㎡' : '';
  const flags = ['위반건축물','미등기건물'].filter(flag => String(property.legal_notice || '').split(/[\n,]/u).some(v => [flag, flag+': 해당',flag+': 있음',flag+': 예'].includes(v.trim())));


  const directionSource = clean(property.direction);
  const directionMatch = directionSource.match(/^(동향|서향|남향|북향|남동향|남서향|북동향|북서향)(?:\s*[(/]?\s*(.*?기준)\s*[)]?)?$/u);
  const directionCandidate = clean(directionMatch?.[1]);
  const direction = BLOG_DIRECTIONS.has(directionCandidate) ? directionCandidate : '';
  const directionBasis = clean(property.direction_basis || property.direction_base || property.direction_standard || directionMatch?.[2]).replace(/^[\s,/(]+|[\s)]+$/gu, '');

  const parkingSource = clean(property.parking);
  const parkingMatch = parkingSource.match(/(?:^|\/\s*)총\s*(\d+)\s*대/u) || parkingSource.match(/^(\d+)\s*대?$/u);
  const maintenanceFeeSource = clean(property.maintenance_fee || property.maintenanceFee);
  let maintenanceFee = clean(
    maintenanceFeeSource
      .replace(/^관리비\s*/u, '')
      .replace(/\s*(?:별도|포함)(?:\s*\(.*)?$/u, '')
  ) || maintenanceFeeSource;
  if (/^\d+(?:\.\d+)?$/u.test(maintenanceFee.replaceAll(',', ''))) {
    maintenanceFee = `월 ${Number(maintenanceFee.replaceAll(',', '')).toLocaleString()}만원`;
  } else if (maintenanceFee && !/포함|없음|월/u.test(maintenanceFee)) {
    maintenanceFee = `월 ${maintenanceFee}`;
  }
  const maintenanceFromFee = maintenanceFeeSource.match(/포함\s*항목\s*:\s*([^)]*)/u)?.[1] || '';

  const photoSource = normalizeBlogList(property.photos, property.photoUrls);
  const captionSource = property.photo_captions || property.photoCaptions || [];
  const photoCaptions = (Array.isArray(captionSource)
    ? captionSource
    : String(captionSource).split(/\r?\n/u))
    .map((caption) => normalizePhotoCaption(normalizeBlogText(
      caption && typeof caption === 'object'
        ? caption.caption || caption.description || caption.text || caption.label || ''
        : caption
    )));
  const options = normalizeBlogList(property.convenience, property.options)
    .filter((item) => !/(인근|생활권|출퇴근|통근|버스|편의점|마트|병원|학교|산업단지)/u.test(item));

  return {
    raw: property,
    is_sale: isSale,
    listing_number: /^[1-9]\d*$/.test(String(property.listing_number ?? '').trim())
      ? String(property.listing_number).trim()
      : '',
    title: String(property.title || '').trim(),
    address,
    region,
    dong,
    property_type: propertyType,
    legal_property_type: [...new Set([legalUse,...flags].filter(Boolean))].join(' / '),
    housing, is_jeonse: isJeonse, legal_area: legalArea,
    floor_required: !(legalUse === '단독주택' && /^(단독주택|주택)$/u.test(propertyType)),
    trade_type: tradeType,
    deposit: normalizeBlogMoney(property.deposit),
    monthly_rent: isJeonse ? '' : normalizeBlogMoney(property.rent ?? property.monthly_rent),
    sale_price: normalizeBlogMoney(property.sale_price || property.salePrice || (isSale ? property.deposit : '')),
    maintenance_fee: maintenanceFee,
    maintenance_includes: normalizeBlogList(property.maintenance_includes, maintenanceFromFee),
    exclusive_area: normalizeBlogArea(
      property.area || property.exclusive_area || (isSale ? property.building_area || property.total_area : '')
    ),
    floor,
    total_floors: totalFloors,
    rooms,
    bathrooms,
    room_bath: housing ? (rooms && bathrooms ? `방 ${rooms}개/욕실 ${bathrooms}개` : '') : (bathrooms ? `${rooms ? `방 ${rooms}개/` : ''}화장실 ${bathrooms}개` : ''),
    direction,
    direction_basis: directionBasis,
    parking_total: parkingMatch?.[1] ? `${Number(parkingMatch[1]).toLocaleString()}대` : '',
    parking_display: parkingMatch?.[1] ? `총 ${Number(parkingMatch[1]).toLocaleString()}대` : (parkingSource.match(/세대\s*(?:당|별)\s*(\d+(?:\.\d+)?)\s*대/u)?.[0] || ''),
    move_in_date: clean(property.move_in || property.move_in_date),
    approval_date: normalizeBlogDate(property.approval_date),
    main_use: clean(property.main_use),
    building_structure: clean(property.structure || property.building_structure),
    short_description: clean(property.summary || property.short_description),
    detailed_description: clean(property.description || property.detailed_description),
    location_description: normalizeBlogList(property.location_description).join(' '),
    representative_location: normalizeBlogList(
      property.representative_location,
      property.location_keyword,
      property.location_description,
      !isSale ? property.investment_point : ''
    )[0] || '',
    recommended_for: normalizeBlogList(property.recommended_for).join(', '),
    remodeling: clean(property.remodeling),
    options,
    photos: photoSource,
    photo_captions: photoCaptions,
    legal_notice: clean(property.legal_notice),
    total_units: clean(property.total_units),
    elevator: clean(property.elevator),
    takeover_price: clean(property.acquisition_price || property.takeover_price || property.takeoverPrice),
    total_monthly_rent: clean(property.total_monthly_rent || property.monthlyRent),
    net_income: clean(property.net_profit || property.netIncome),
    investment_point: clean(property.investment_point),
    building_condition: clean(property.building_condition)
  };
}

// Registration suggestions, not verified property facts. Apply only after the registrant confirms.
function listingEntryDefaults(data, category, tradeType) {
  const type = String(category || data.category || '').trim().replace(/\s+(?:월세|전세|반전세|임대|단기임대|단기)$/u, '');
  const use = String(data.main_use || '').trim();
  if (String(tradeType || data.trade_type || '').includes('매매') ||
      (use && !/단독주택|다가구주택|다중주택/u.test(use))) return {area:'',direction:''};
  const area = ({'원룸':'약 30㎡','미니투룸':'약 40㎡','미투':'약 40㎡','투룸':'약 50㎡'})[type] || '';
  return {area, direction: area ? '남향 / 방 기준' : ''};
}
function resolveListingEntry(data, category, tradeType) {
  const defaults = listingEntryDefaults(data, category, tradeType);
  const recovered = recoverRentalFacts({...data, category: category || data.category, trade_type: tradeType || data.trade_type});
  const area = normalizeRecordedArea(recovered) || (String(tradeType || data.trade_type || '').includes('매매') ? String(data.area ?? '').trim() : '');
  const direction = normalizeRecordedDirection(recovered);
  const proposedArea = !area ? defaults.area : '';
  const proposedDirection = !direction ? defaults.direction : '';
  return {area: area || proposedArea, direction: direction || proposedDirection, proposedArea, proposedDirection};
}
function listingFloorConflict(floorInfo, totalInfo, groundCount) {
  const current = String(floorInfo ?? '').split('/').map(v=>v.trim()).find(v=>/^\d+\s*층$/u.test(v));
  const fromTotal = String(totalInfo ?? '').match(/(?:^|\s)(?:지상\s*|총\s*)?(\d+)\s*층/u)?.[1];
  const fromFloor = String(floorInfo ?? '').match(/(?:총|지상)\s*(\d+)\s*층/u)?.[1];
  const total = Number(String(groundCount ?? '').match(/^\s*(\d+)\s*$/u)?.[1] || fromTotal || fromFloor);
  const actual = Number(current?.match(/\d+/u)?.[0]);
  return Number.isFinite(actual) && Number.isFinite(total) && total > 0 && actual > total ? '해당 '+actual+'층이 건축물 총 '+total+'층을 초과합니다. 실제 층을 확인하세요.' : '';
}
function readAdminRoomCounts(value) {
  const text = String(value || '');
  const pair = text.match(/방\s*(\d*)\s*(?:개)?\s*\/?\s*(?:욕실|화장실)\s*(\d*)/u) || text.match(/^\s*(\d+)\s*\/\s*(\d+)\s*$/u);
  return {rooms: pair?.[1] || '', baths: pair?.[2] || ''};
}
function writeAdminRoomCounts(value, rooms, baths) {
  const old = String(value || '');
  const note = old.replace(/^\s*(?:방\s*\d*\s*(?:개)?\s*\/?\s*(?:욕실|화장실)\s*\d*\s*(?:개)?|\d+\s*\/\s*\d+)(?:\s*;\s*)?/u, '').trim();
  return ('방 ' + rooms + ' / 욕실 ' + baths + (note ? '; ' + note : '')).trim();
}
function readAdminLegalFlag(value, flag) {
  const lines = String(value || '').split(/\r?\n/u).map(v => v.trim());
  if (lines.some(v => [flag, flag + ': 해당', flag + ': 있음', flag + ': 예'].includes(v))) return '해당';
  if (lines.includes(flag + ': 미해당')) return '미해당';
  return '미확인';
}
function writeAdminLegalFlag(value, flag, status) {
  const lines = String(value || '').split(/\r?\n/u).filter(v => ![flag, flag + ': 해당', flag + ': 있음', flag + ': 예', flag + ': 미해당'].includes(v.trim()));
  if (status !== '미확인') lines.push(flag + ': ' + status);
  return lines.filter(v => v.trim()).join('\n');
}
function listingDirectionBasis(category, mainUse = '') {
  const type = String(category || "");
  if (/공동주택|다세대주택|연립주택|아파트/u.test(String(mainUse))) return "거실 기준";
  if (/^(원룸|미니투룸|미투|투룸)(?:\s+(?:월세|전세|반전세|임대|단기임대|단기))?$/u.test(type)) return "방 기준";
  return /투룸|쓰리룸|주택|아파트|빌라|오피스텔|다가구|다세대|연립|원룸건물/u.test(type) ? "주실 기준" : "주출입구 기준";
}
function formatListingDirection(value, category, mainUse = '') {
  const raw = String(value ?? '').trim();
  const match = raw.match(/^(남동향|남서향|북동향|북서향|동향|서향|남향|북향)(?:\s*[/()]?\s*(.*?기준)\s*\)?)?$/u);
  if (!match) return raw;
  const existing = match[2]?.replace(/^[\s,/(]+|[\s)]+$/gu, '');
  const basis = listingDirectionBasis(category, mainUse);
  return match[1] + ' / ' + (existing || basis);
}
function listingMoney(value) {
  const t = String(value ?? "").trim();
  return /^\d[\d,]*(?:\.\d+)?$/u.test(t) ? `${t}만원` : t || "확인 필요";
}
function parseBlogMaintenanceAmountManwon(value) {
  const text = normalizeBlogText(value).replaceAll(',', '');
  if (!text) return 0;

  const manwonMatch = text.match(/(\d+(?:\.\d+)?)\s*만\s*원/u);
  if (manwonMatch) return Number(manwonMatch[1]);

  const wonMatch = text.match(/(\d+(?:\.\d+)?)\s*원/u);
  if (wonMatch) return Number(wonMatch[1]) / 10000;

  const number = Number(text.replace(/[^\d.]/gu, ''));
  return Number.isFinite(number) ? number : 0;
}

function formatBlogMaintenanceAmount(manwon) {
  if (!Number.isFinite(manwon) || manwon <= 0) return '';
  if (Number.isInteger(manwon)) return `${manwon}만원`;
  return `${Math.round(manwon * 10000).toLocaleString()}원`;
}

function getBlogMaintenanceBreakdown(normalized) {
  const total = parseBlogMaintenanceAmountManwon(normalized.maintenance_fee);
  const items = normalized.maintenance_includes.map(normalizeBlogText).filter(Boolean);
  if (!total || !items.length) return [];
  const breakdown = items.map((item) => {
    const amountMatch = item.match(/(\d+(?:\.\d+)?)\s*(?:만원|만\s*원|원)/u);
    if (!amountMatch) return null;
    const amountManwon = parseBlogMaintenanceAmountManwon(amountMatch[0]);
    const label = item.replace(amountMatch[0], '')
      .replace(/^[\s:·,\-–—()]+|[\s:·,\-–—()]+$/gu, '').trim();
    return label && amountManwon > 0 ? { label, amountManwon } : null;
  });
  const undisclosed = items.some((item) => item === '임대인 세부내역 미제공');
  if (!undisclosed && breakdown.some((item) => !item)) return [];
  const known = breakdown.filter(Boolean);
  const sum = known.reduce((amount, item) => amount + item.amountManwon, 0);
  return (undisclosed ? sum <= total + 0.0001 : Math.abs(sum - total) < 0.0001) ? known : [];
}

function blogDirectionBasisValid(data) {
  return (isOwnerlessMultiFamilySale(data.raw || {}) ? /^(?:주출입구|주된 출입구|주 출입구)\s*기준$/u : data.housing ? /^(?:주실|거실|안방|방|침실)(?:\s*창)?(?:\s*\([^)]*\))?\s*기준$/u : /^(?:주출입구|주된 출입구|주 출입구)\s*기준$/u).test(data.direction_basis);
}
function validateNaverBlogAd({ body, normalized }) {
  const warnings = [];
  const floorConflict = listingFloorConflict(normalized.floor, normalized.total_floors, normalized.raw?.floor_count);
  if (floorConflict) warnings.push(floorConflict);
  const sectionTitles = [...body.matchAll(/^([^\n]+)$/gmu)]
    .map((match) => match[1])
    .filter((line) => /^(?:🏠|📍|🛋️|💳|📷|🙋|📋|📈|🏢|💹)/u.test(line));

  const duplicateSections = sectionTitles.filter(
    (title, index) => sectionTitles.indexOf(title) !== index
  );

  if (duplicateSections.length) {
    warnings.push(
      `중복 섹션: ${[...new Set(duplicateSections)].join(', ')}`
    );
  }

  if ((body.match(/📋 중개대상물 표시·광고 사항/gu) || []).length !== 1) {
    warnings.push('표시·광고 사항 섹션은 한 번만 있어야 합니다.');
  }

  if (
    normalized.maintenance_includes.length !==
    new Set(normalized.maintenance_includes).size
  ) {
    warnings.push('관리비 포함 항목에 중복이 있습니다.');
  }

  const expectedFloor = normalizeBlogText(normalized.floor).replace(/\s+/gu, '');
  const floorValues = [
    ...body.matchAll(
      /(?:해당\s*층|해당층)(?:\/총층수)?\s*:\s*([^\n/]+)/gu
    ),
    ...body.matchAll(
      /((?:지하\s*)?\d+(?:\.\d+)?\s*층)(?=\s*에\s*(?:위치|있는))/gu
    )
  ]
    .map((match) => normalizeBlogText(match[1]).replace(/\s+/gu, ''))
    .filter(Boolean);

  const conflictingFloors = floorValues.filter(
    (value) => expectedFloor && value !== expectedFloor
  );

  if (conflictingFloors.length) {
    warnings.push(
      `층수 충돌: 등록값 ${normalized.floor}, 본문 ${[
        ...new Set(conflictingFloors)
      ].join(', ')}`
    );
  }

  const photoNumbers = [...body.matchAll(/📷\s*(\d+)번\s*사진/gu)]
    .map((match) => match[1]);

  if (photoNumbers.length !== new Set(photoNumbers).size) {
    warnings.push('사진 번호가 중복됐습니다.');
  }

  const requiredValues = [
    ['중개대상물 종류', normalized.legal_property_type],
    [
      '거래가격',
      normalized.is_sale
        ? normalized.sale_price
        : normalized.deposit && (normalized.is_jeonse || normalized.monthly_rent)
    ],
    ['거래형태', /^(매매|전세|월세|반전세|단기임대)$/u.test(normalized.trade_type) ? normalized.trade_type : ''],
    ['소재지', normalized.address],
    ['면적', normalized.legal_area],
    ...(normalized.floor_required ? [['해당 층', normalized.floor]] : []),
    ['총층수', normalized.total_floors],
    ...(normalized.housing ? [['방 수', /^\d+$/u.test(normalized.rooms) ? normalized.rooms : '']] : []),
    [normalized.housing ? '욕실 수' : '화장실 수', /^\d+$/u.test(normalized.bathrooms) ? normalized.bathrooms : ''],
    ['주차대수', normalized.parking_display],
    ['방향', normalized.direction],
    ['방향 기준', blogDirectionBasisValid(normalized) ? normalized.direction_basis : ''],
    ['사용승인일', normalized.approval_date],
    ['입주가능일', normalized.move_in_date],
    ...(normalized.housing ? [['관리비', /\d|없음/u.test(normalized.maintenance_fee) ? normalized.maintenance_fee : '']] : [])
  ];

  const missingFields = requiredValues
    .filter(([, value]) => !value || /확인\s*필요|미확인|확인중|^[-–]$/u.test(String(value)))
    .map(([label]) => label);

  if (missingFields.length) {
    warnings.push(`게시 전 확인 필요: ${missingFields.join(', ')}`);
  }

  const maintenanceAmount = parseBlogMaintenanceAmountManwon(
    normalized.maintenance_fee
  );
  const maintenanceBreakdown = getBlogMaintenanceBreakdown(normalized);

  if (
    normalized.housing &&
    !/변동|실비|평균/u.test(normalized.maintenance_fee) &&
    maintenanceAmount >= 10 &&
    maintenanceBreakdown.length === 0 &&
    (!normalized.maintenance_includes.some((item) => normalizeBlogText(item) === '임대인 세부내역 미제공') ||
      normalized.maintenance_includes.reduce((sum, item) => {
        const match = normalizeBlogText(item).match(/(\d+(?:\.\d+)?)\s*(?:만원|만\s*원|원)/u);
        return sum + (match ? parseBlogMaintenanceAmountManwon(match[0]) : 0);
      }, 0) > maintenanceAmount + 0.0001)
  ) {
    warnings.push(
      '관리비가 월 10만원 이상이면 항목별 금액과 합계 확인이 필요합니다.'
    );
  }

  if (/월세을|전세을|반전세을|매매을/u.test(body)) {
    warnings.push('조사 오류가 발견됐습니다.');
  }

  if (/kan-homepage-final\.vercel\.app/u.test(body)) {
    warnings.push('이전 홈페이지 주소가 남아 있습니다.');
  }

  return warnings;
}

function buildNaverBlogAd(property) {
  const source = recoverRentalFacts(property && typeof property === 'object' ? property : {});
  const defaults = listingEntryDefaults(source, source.category, source.trade_type || source.tradeType);
  const present = value => {
    const t = normalizeBlogText(value);
    return t && !/^(?:확인\s*필요|계약\s*전\s*확인|미확인|미입력|확인중|[-–])(?:\s*[/,].*)?$/u.test(t) ? t : '';
  };
  // Use stored facts first. Missing room-rental fields receive draft suggestions only.
  const recordedArea = normalizeRecordedArea(source);
  const recordedDirection = normalizeRecordedDirection(source);
  const proposedArea = !recordedArea ? defaults.area : '';
  const proposedDirection = !recordedDirection ? defaults.direction : '';
  const draft = {
    ...source,
    ...(recordedArea ? {area: recordedArea} : {}),
    ...(recordedDirection && !source.direction_basis && !source.direction_base && !source.direction_standard ? {direction: formatListingDirection(recordedDirection, source.category, source.main_use)} : {})
  };
  const data = normalizeBlogProperty(draft);
  const moneyText = (value) => {
    const text = normalizeBlogText(value);
    if (!text) return '';
    if (/억|만|원/u.test(text)) return text;
    const num = Number(text.replaceAll(',', ''));
    if (!Number.isFinite(num)) return text;
    if (num >= 10000) {
      const eok = Math.floor(num / 10000);
      const man = num % 10000;
      return man ? `${eok}억 ${man.toLocaleString()}만원` : `${eok}억원`;
    }
    return `${num.toLocaleString()}만원`;
  };
  const titleMoney = (value) => moneyText(value).replace(/만원$/u, '');
  const locationTitle = data.region.display || '구미';
  const mainKeyword = `${locationTitle} ${data.property_type} ${data.trade_type}`;
  const priceText = data.is_sale
    ? (data.sale_price ? `매매가 ${moneyText(data.sale_price)}` : '')
    : [
        data.deposit ? `보증금 ${moneyText(data.deposit)}` : '',
        data.monthly_rent ? `월세 ${moneyText(data.monthly_rent)}` : ''
      ].filter(Boolean).join(' / ');
  const featureCorpus = normalizeBlogList(
    data.short_description,
    data.detailed_description,
    data.location_description,
    data.recommended_for,
    data.raw.badges,
    data.remodeling
  ).join(' ');
  const validOptions = data.options.filter((option) =>
    !/(?:확인\s*필요|미확인|확인중)/u.test(option)
  );
  const featureWords = [
    /리모델링/u.test(featureCorpus) ? '리모델링' : '',
    /풀옵션/u.test(featureCorpus) ? '풀옵션' : '',
    validOptions.includes('건조기') ? '건조기 옵션' : '',
    validOptions.includes('침대') ? '침대 옵션' : '',
    /(?:거실.?침실\s*분리|분리형)/u.test(featureCorpus) ? '분리형' : '',
    data.move_in_date && /즉시/u.test(data.move_in_date) ? '즉시입주' : ''
  ].filter(Boolean).slice(0, 2);
  const rentalPrice = [titleMoney(data.deposit), titleMoney(data.monthly_rent)]
    .filter(Boolean).join('/');
  const maintenanceTitle = !data.is_sale && data.maintenance_fee
    && /\d/u.test(data.maintenance_fee)
    ? `관리비 ${data.maintenance_fee.replace(/^월\s*/u, '')}`
    : '';
  const automaticTitle = data.is_sale
    ? [
        `${locationTitle} ${data.property_type} 매매`,
        data.sale_price ? `매매가 ${moneyText(data.sale_price)}` : '',
        data.net_income ? `월순수익 ${moneyText(data.net_income)}` : '',
        ...featureWords
      ].filter(Boolean).join('｜')
    : [
        mainKeyword,
        [rentalPrice, maintenanceTitle, ...featureWords].filter(Boolean).join(' · ')
      ].filter(Boolean).join('｜');
  const title = automaticTitle.replace(/\s+/gu, ' ').trim().slice(0, 85);
  const infoLine = (label, value) => value && !/확인\s*필요|미확인|확인중|미입력|계약\s*전\s*확인|확인\s*후\s*기재/u.test(String(value)) ? `• ${label}: ${value}` : '';
  const legalLine = (label, value) => value && !/확인\s*필요|미확인|확인중|미입력|계약\s*전\s*확인|확인\s*후\s*기재/u.test(String(value)) ? `- ${label}: ${value}` : '';
  const section = (heading, lines) => [
    heading, '', ...lines.filter(Boolean)
  ];
  const directionText = [data.direction, data.direction_basis ? `(${data.direction_basis}${isOwnerlessMultiFamilySale(data.raw || {}) ? ' · 주인세대 없음' : ''})` : ''].join('');
  const legalRequired = (label, value) => legalLine(label, value);
  const floorText = [data.floor, data.total_floors].filter(Boolean).join(' / ');
  const basicInfo = [
    infoLine('매물번호', data.listing_number),
    infoLine('소재지', data.address),
    infoLine('종류/거래', [data.property_type, data.trade_type].filter(Boolean).join(' / ')),
    infoLine('거래가격', priceText),
    !data.is_sale ? infoLine('관리비', data.maintenance_fee) : '',
    infoLine(data.is_sale ? '연면적' : '면적', data.exclusive_area),
    infoLine('층수', floorText),
    infoLine('방/욕실', data.room_bath),
    infoLine('방향', directionText),
    infoLine('총주차대수', data.parking_total),
    !data.is_sale ? infoLine('입주가능일', data.move_in_date) : '',
    infoLine('사용승인일', data.approval_date)
  ];
  const rentAmount = parseBlogMaintenanceAmountManwon(data.monthly_rent);
  const feeAmount = parseBlogMaintenanceAmountManwon(data.maintenance_fee);
  const monthlyTotal = !data.is_sale
    && /^\d/u.test(data.monthly_rent)
    && /\d/u.test(data.maintenance_fee)
    && Number.isFinite(rentAmount) && Number.isFinite(feeAmount)
    ? `월세와 관리비를 합하면 월 ${formatBlogMaintenanceAmount(rentAmount + feeAmount)}이며, 별도 공과금은 제외됩니다.`
    : '';
  const introduction = data.is_sale
    ? [
        `${mainKeyword}를 찾는 분께 안내드리는 등록 매물입니다.`,
        [priceText,
          data.exclusive_area ? `면적 ${data.exclusive_area}` : '',
          data.net_income ? `월순수익 ${moneyText(data.net_income)}` : ''
        ].filter(Boolean).join(' / '),
        data.short_description
      ]
    : [
        `${mainKeyword}를 찾고 계신다면 이번 매물의 조건을 확인해 보세요.`,
        [priceText, data.maintenance_fee ? `관리비 ${data.maintenance_fee}` : '', data.move_in_date]
          .filter(Boolean).join(' / '),
        monthlyTotal,
        data.short_description,
        validOptions.length ? `갖춰진 옵션은 ${validOptions.join(', ')}입니다.` : ''
      ];
  const detailedDescription = data.floor
    ? data.detailed_description.replace(
        /(?:지하\s*)?\d+(?:\.\d+)?\s*층(?=\s*에\s*(?:위치|있는))/gu,
        data.floor
      )
    : data.detailed_description;
  const structureLines = [
    detailedDescription,
    data.remodeling ? `리모델링: ${data.remodeling}` : '',
    validOptions.length ? `제공 옵션: ${validOptions.join(', ')}` : '',
    data.building_structure ? `건물구조: ${data.building_structure}` : '',
    data.elevator && !/확인\s*필요/u.test(data.elevator) ? `엘리베이터: ${data.elevator}` : ''
  ];
  const maintenanceBreakdown = getBlogMaintenanceBreakdown(data);
  const maintenanceBreakdownText = [
    ...maintenanceBreakdown.map((item) => `${item.label} 월 ${formatBlogMaintenanceAmount(item.amountManwon)}`),
    data.maintenance_includes.some((item) => normalizeBlogText(item) === '임대인 세부내역 미제공') ? '임대인 세부내역 미제공' : ''
  ].filter(Boolean).join(', ');
  const conditionLines = data.is_sale
    ? [
        data.sale_price ? `매매가: ${moneyText(data.sale_price)}` : '',
        data.takeover_price ? `인수금: ${moneyText(data.takeover_price)}` : '',
        data.total_monthly_rent ? `월세수입: ${moneyText(data.total_monthly_rent)}` : '',
        data.net_income ? `월순수익: ${moneyText(data.net_income)}` : '',
        data.investment_point
      ]
    : [
        data.maintenance_fee ? `관리비: ${data.maintenance_fee}` : '',
        data.maintenance_includes.length ? `포함 항목: ${data.maintenance_includes.join(', ')}` : '',
        data.parking_total ? `주차: 총 ${data.parking_total}` : '',
        data.move_in_date ? `입주가능일: ${data.move_in_date}` : ''
      ];
  const count = data.photos.length;
  const photoLine = (index) =>
    `📷 ${index + 1}번 사진${data.photo_captions[index] ? ` — ${data.photo_captions[index]}` : ''}`;
  const photos = [0, 1, 2, 3].map((group) => {
    const remaining = Math.max(0, count - 1);
    const start = 1 + Math.floor(group * remaining / 4);
    const end = 1 + Math.floor((group + 1) * remaining / 4);
    return Array.from({ length: end - start }, (_, i) => photoLine(start + i));
  });
  const picturePart = (heading, lines) => lines.length
    ? [...section(heading, lines), ''] : [];
  const recommendation = data.is_sale
    ? data.investment_point
    : data.recommended_for ||
      `${locationTitle}에서 ${data.property_type} 월세를 찾으며 ${validOptions.includes('침대') ? '침대 등 기본 옵션과 ' : ''}보증금·월 관리비·입주일을 함께 비교하는 분께 안내드립니다.`;
  const legalNoticeExtra = data.legal_notice
    .split(/\n|(?<=[.!?])\s+/u)
    .map(normalizeBlogText)
    .filter(Boolean)
    .filter((line) => !/^\[?중개대상물\s*표시[·\s-]*광고\s*사항\]?$/u.test(line))
    .filter((line) =>
      !/(?:중개대상물 종류|거래형태|소재지|거래가격|가격|관리비(?:\s*포함\s*항목|\s*세부내역)?|면적|전용면적|해당\s*층|총층수|방\/욕실|총주차대수|주차|방향|입주가능일|사용승인일|주용도|건물구조)\s*:/u.test(line)
    ).filter(line => !/확인\s*필요|미확인|확인\s*후\s*기재|게시 전 실제 정보 입력 필요/u.test(line)).join(' ');
  const legalLines = [
    legalRequired('중개대상물 종류', data.legal_property_type),
    legalRequired('거래형태', /^(매매|전세|월세|반전세|단기임대)$/u.test(data.trade_type) ? data.trade_type : ''),
    legalRequired('소재지', data.address),
    legalRequired('거래가격', priceText),
    data.housing ? legalRequired('관리비', /\d|없음/u.test(data.maintenance_fee) ? data.maintenance_fee : '') : legalLine('관리비', data.maintenance_fee),
    legalLine('관리비 포함 항목', data.maintenance_includes.filter(item => item !== '임대인 세부내역 미제공').join(', ')),
    legalLine('관리비 세부내역', maintenanceBreakdownText),
    legalRequired(data.is_sale ? '면적' : '전용면적', data.legal_area),
    data.floor_required ? legalRequired('해당 층', data.floor) : legalLine('해당 층', data.floor),
    legalRequired('총층수', data.total_floors),
    data.housing ? legalRequired('방 수', /^\d+$/u.test(data.rooms) ? data.rooms + '개' : '') : legalLine('방 수', /^\d+$/u.test(data.rooms) ? data.rooms + '개' : ''),
    legalRequired(data.housing ? '욕실 수' : '화장실 수', /^\d+$/u.test(data.bathrooms) ? data.bathrooms + '개' : ''),
    legalRequired('주차대수', data.parking_display),
    legalRequired('방향', data.direction && blogDirectionBasisValid(data) ? directionText : ''),
    legalRequired('입주가능일', data.move_in_date),
    legalRequired('사용승인일', data.approval_date),
    legalLine('주용도', data.main_use),
    legalLine('건물구조', data.building_structure)
  ];
  const bodyLines = [
    ...introduction.filter(Boolean), '',
    ...picturePart('📷 대표사진', count ? [photoLine(0)] : []),
    ...section(`🏠 ${locationTitle} ${data.property_type} 핵심조건`, basicInfo), '',
    ...picturePart('📷 현장사진 ①', photos[0]),
    ...section('🛋️ 실제 구조와 옵션', structureLines), '',
    ...picturePart('📷 현장사진 ②', photos[1]),
    ...section('📍 위치와 생활권', [data.address, data.location_description]), '',
    ...picturePart('📷 현장사진 ③', photos[2]),
    ...section(data.is_sale ? '💹 매매·수익 조건' : '💳 관리비·주차·입주 조건', conditionLines), '',
    ...section(data.is_sale ? '📈 투자 검토' : '🙋 이런 조건을 찾는 분께', [recommendation]), '',
    ...picturePart('📷 현장사진 ④', photos[3]),
    ...section('🌐 매물 사진과 상세정보 확인', [
      data.listing_number ? `매물번호 ${data.listing_number}` : '',
      '칸공인중개사 홈페이지에서 가격과 사진을 함께 확인할 수 있습니다.',
      '홈페이지: https://www.khanhouse.co.kr',
      data.is_sale
        ? '구미 원룸건물·다가구 매물 비교: https://www.khanhouse.co.kr/gumi-rental-building-sale'
        : data.property_type.includes('미니투룸') && data.address.includes('진평동')
          ? '진평동 미니투룸 공개 매물: https://www.khanhouse.co.kr/jinpyeong-mini-two-room'
          : data.property_type.includes('투룸')
            ? '구미 투룸 공개 매물: https://www.khanhouse.co.kr/gumi-two-room'
            : '구미원룸 월세 공개 매물: https://www.khanhouse.co.kr/gumi-one-room',
      !data.is_sale ? '관련글: 구미 원룸 월세 전체 안내 https://blog.naver.com/atm750/224293919179' : ''
    ]), '',
    ...section('📞 매물 문의', [
      '방문 전 매물 가능 여부를 확인해 주세요.',
      `문의: ${OFFICE.phone} / ${OFFICE.tel}`,
      `칸공인중개사사무소 · 대표공인중개사 ${OFFICE.broker}`,
      `주소: ${OFFICE.address}`,
      `등록번호: ${OFFICE.regNo}`
    ]), '',
    ...section('📋 중개대상물 표시·광고 사항', [
      ...legalLines, legalNoticeExtra,
      '※ 세부 조건은 계약 전 현장 및 공부서류 확인 후 최종 안내드립니다.'
    ])
  ];
  const body = cleanBlogBodyStart(bodyLines.filter(line => !/^(?:[-•]\s*)?(?:관리비|포함 항목|관리비 포함 항목|관리비 세부내역|주차|입주가능일|사용승인일|면적|전용면적|방향|층수|해당 층|총층수|방\/욕실|주용도|건물구조)\s*:\s*.*(?:확인\s*필요|미확인|확인중|미입력|계약\s*전\s*확인|확인\s*후\s*기재)/u.test(line)).join('\n'));
  const makeTag = (value) => String(value || '').replace(/[#\s]/gu, '')
    .replace(/[^0-9A-Za-z가-힣_]/gu, '');
  const admin = data.region.short_admin;
  const town = data.region.town;
  const neighborhood = data.region.neighborhood;
  const place = town || neighborhood;
  const tags = [...new Set([
    admin && `${admin}부동산`,
    neighborhood && `${neighborhood}부동산`,
    admin && `${admin}${data.property_type}`,
    neighborhood && `${neighborhood}${data.property_type}`,
    admin && `${admin}${data.trade_type}`,
    place && `${place}${data.trade_type}`,
    `${data.property_type}${data.trade_type}`,
    ...featureWords.map((feature) => `${feature}${data.property_type}`),
    '칸공인중개사'
  ].map(makeTag).filter(Boolean))]
    .filter((tag) => tag.length <= 20)
    .slice(0, 12)
    .map((tag) => `#${tag}`).join(' ');
  const warnings = validateNaverBlogAd({ body, normalized: data });
  if (rentalTitlePriceConflict(source)) warnings.push('제목·거래가격 불일치: 원본 확인 후 수정하세요.');
  const proposed = [proposedArea && '면적 ' + proposedArea, proposedDirection && '방향 남향(방 기준)'].filter(Boolean);
  if (proposed.length) warnings.push('기본값 실제 매물 확인 필요: ' + proposed.join(', '));
  const missingFields = warnings
    .filter((warning) => warning.startsWith('게시 전 확인 필요:'))
    .flatMap((warning) => warning.replace('게시 전 확인 필요:', '')
      .split(',').map((item) => item.trim()).filter(Boolean));
  return { title, body, tags, warnings, missingFields, legalLines: legalLines.filter(Boolean), photoCount: count, normalized: data };
}

function buildLegalInstagramCaption(ad, tags) {
  const legal = ['📋 중개대상물 표시·광고 사항', ...ad.legalLines,
    '중개사무소: ' + (OFFICE.name || '칸공인중개사사무소'),
    '대표공인중개사: ' + OFFICE.broker, '등록번호: ' + OFFICE.regNo,
    '사무소 소재지: ' + OFFICE.address, '연락처: ' + OFFICE.phone + ' / ' + OFFICE.tel,
    '홈페이지: https://www.khanhouse.co.kr'].join('\n');
  const body = ad.body.split('📋 중개대상물 표시·광고 사항')[0].split('\n').filter(line => !/^📷/u.test(line)).join('\n');
  const mandatory = [ad.title, legal].filter(Boolean).join('\n\n');
  const full = [mandatory, body, tags].filter(Boolean).join('\n\n');
  return full.length <= 2100 ? full : [mandatory, tags].filter(Boolean).join('\n\n').length <= 2100 ? [mandatory, tags].filter(Boolean).join('\n\n') : mandatory;
}
// Keep validation messages in the administration UI, not advertisement copy.
function approveAdvertisementCopy(ad, report = () => {}) {
  const proposals = ad.warnings.filter(w => w.startsWith('기본값 실제 매물 확인 필요:'));
  const blockers = ad.warnings.filter(w => !w.startsWith('기본값 실제 매물 확인 필요:'));
  if (blockers.length) {
    const message = '광고 작성 중단: ' + blockers.join(' / ') + '\n매물 정보를 보완한 후 다시 작성하세요.';
    report(message);
    window.alert(message);
    return false;
  }
  if (proposals.length && !window.confirm(proposals.join(' / ') + '\n실제 정보와 일치합니까? 일치하는 경우에만 확인을 누르세요.')) return false;
  return true;
}
function renderNaverBlogHtml(blogAd) {
  const escape = (value) => String(value || '').replace(/[&<>"']/gu, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[character]);
  const lines = [blogAd.title, '', ...blogAd.body.split('\n'), '', blogAd.tags];
  return lines.map((line, index) => {
    const photo = line.match(/^📷 (\d+)번 사진/u);
    if (photo) {
      const photoIndex = Number(photo[1]) - 1;
      const url = blogAd.normalized.photos[photoIndex];
      const caption = blogAd.normalized.photo_captions[photoIndex] || '';
      if (/^https?:\/\//iu.test(url || '')) {
        return `<p style="text-align:center"><img src="${escape(url)}" alt="${escape(caption)}" style="max-width:100%;height:auto" /></p>${caption ? `<p>${escape(caption)}</p>` : ''}`;
      }
    }
    if (!line) return '<p><br></p>';
    if (index === 0) return `<h1>${escape(line)}</h1>`;
    return `<p>${escape(line)}</p>`;
  }).join('');
}

async function copyNaverBlogAd(blogAd) {
  const text = `${blogAd.title}\n\n${blogAd.body}\n\n${blogAd.tags}`;
  if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
    try {
      await navigator.clipboard.write([new ClipboardItem({
        'text/plain': new Blob([text], { type: 'text/plain' }),
        'text/html': new Blob([renderNaverBlogHtml(blogAd)], { type: 'text/html' })
      })]);
      return 'html';
    } catch {
      // Browsers that reject HTML clipboard writes retain plain-text copying.
    }
  }
  return await copyAdvertisementText(text) ? 'text' : '';
}

async function copyAdvertisementText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();

    const copied = document.execCommand('copy');
    document.body.removeChild(textarea);
    return copied;
  }
}

const MAX_SOCIAL_SHARE_PHOTOS = 20;

function getShareImageExtension(mimeType, url = '') {
  const normalizedType = String(mimeType || '').toLowerCase();
  if (normalizedType.includes('png')) return 'png';
  if (normalizedType.includes('webp')) return 'webp';
  if (normalizedType.includes('gif')) return 'gif';
  if (normalizedType.includes('heic')) return 'heic';

  const urlExtension = String(url).match(/\.(jpe?g|png|webp|gif|heic)(?:[?#]|$)/i)?.[1];
  if (urlExtension) return urlExtension.toLowerCase().replace('jpeg', 'jpg');

  return 'jpg';
}

function getShareFileBaseName(property = {}) {
  const raw = String(property.title || property.address || '칸공인중개사-매물사진')
    .replace(/[^0-9A-Za-z가-힣_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);

  return raw || '칸공인중개사-매물사진';
}

async function photoUrlToShareFile(url, index, property) {
  const response = await fetch(url, {
    mode: 'cors',
    credentials: 'omit',
    cache: 'no-store'
  });

  if (!response.ok) {
    throw new Error(`사진 불러오기 실패 (${response.status})`);
  }

  const blob = await response.blob();
  const imageType = blob.type || 'image/jpeg';

  if (!imageType.startsWith('image/')) {
    throw new Error('공유할 수 있는 이미지 파일이 아닙니다.');
  }

  const extension = getShareImageExtension(imageType, url);
  const fileName = `${getShareFileBaseName(property)}-${String(index + 1).padStart(2, '0')}.${extension}`;

  return new File([blob], fileName, {
    type: imageType,
    lastModified: Date.now()
  });
}

function canSharePhotoFiles(files) {
  if (!files.length || typeof navigator.share !== 'function') return false;
  if (typeof navigator.canShare !== 'function') return true;

  try {
    return navigator.canShare({ files });
  } catch {
    return false;
  }
}

function downloadShareFile(file) {
  const objectUrl = URL.createObjectURL(file);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = file.name;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
}

function downloadShareFiles(files) {
  files.forEach((file, index) => {
    window.setTimeout(() => downloadShareFile(file), index * 220);
  });
}

const BLOG_PHOTO_DIRECTORY_DB = 'kan-admin-blog-photo-directory';
const BLOG_PHOTO_DIRECTORY_STORE = 'handles';
const BLOG_PHOTO_DIRECTORY_KEY = 'blog-photos';

function openBlogPhotoDirectoryDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(BLOG_PHOTO_DIRECTORY_DB, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(BLOG_PHOTO_DIRECTORY_STORE)) {
        request.result.createObjectStore(BLOG_PHOTO_DIRECTORY_STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function getStoredBlogPhotoDirectory() {
  const db = await openBlogPhotoDirectoryDb();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction(BLOG_PHOTO_DIRECTORY_STORE, 'readonly');
      const request = transaction.objectStore(BLOG_PHOTO_DIRECTORY_STORE).get(BLOG_PHOTO_DIRECTORY_KEY);
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

async function storeBlogPhotoDirectory(handle) {
  const db = await openBlogPhotoDirectoryDb();
  try {
    await new Promise((resolve, reject) => {
      const transaction = db.transaction(BLOG_PHOTO_DIRECTORY_STORE, 'readwrite');
      transaction.objectStore(BLOG_PHOTO_DIRECTORY_STORE).put(handle, BLOG_PHOTO_DIRECTORY_KEY);
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error);
    });
  } finally {
    db.close();
  }
}

async function getBlogPhotoDirectory() {
  let directoryHandle = null;

  try {
    directoryHandle = await getStoredBlogPhotoDirectory();
  } catch (error) {
    console.warn('블로그 사진 저장 폴더 불러오기 실패:', error);
  }

  if (directoryHandle) {
    const permission = await directoryHandle.queryPermission({ mode: 'readwrite' });
    if (
      permission === 'granted' ||
      (permission === 'prompt' &&
        await directoryHandle.requestPermission({ mode: 'readwrite' }) === 'granted')
    ) {
      return directoryHandle;
    }
  }

  window.alert('최초 한 번 사용할 ‘블로그사진’ 저장 폴더를 선택해 주세요.');
  directoryHandle = await window.showDirectoryPicker({
    id: 'kan-blog-photos',
    mode: 'readwrite',
    startIn: 'pictures'
  });
  await storeBlogPhotoDirectory(directoryHandle);
  return directoryHandle;
}

function sanitizeBlogPhotoName(value, fallback) {
  const safeName = String(value || '')
    .trim()
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, '_')
    .replace(/\s+/g, '_')
    .replace(/[. ]+$/g, '')
    .slice(0, 80);
  return safeName || fallback;
}

function getBlogPhotoNames(property = {}) {
  const listingNumber = sanitizeBlogPhotoName(
    getPublicPropertyNumber(property).replace(/^K/i, ''),
    '매물'
  );
  const dongName =
    String(property.address || '').match(/([0-9A-Za-z가-힣]+(?:동|읍|면))/u)?.[1] ||
    '지역미상';
  const propertyType = sanitizeBlogPhotoName(
    property.category || property.trade_type,
    '매물'
  );

  return {
    listingBase: `K${listingNumber}`,
    folderName: sanitizeBlogPhotoName(
      `K${listingNumber}_${dongName}_${propertyType}`,
      `K${listingNumber}_블로그사진`
    )
  };
}

async function blogPhotoUrlToJpegBlob(url) {
  const response = await fetch(url, {
    mode: 'cors',
    credentials: 'omit',
    cache: 'no-store'
  });

  if (!response.ok) {
    throw new Error(`사진 불러오기 실패 (${response.status})`);
  }

  const sourceBlob = await response.blob();
  if (!sourceBlob.type.startsWith('image/')) {
    throw new Error('이미지 파일이 아닙니다.');
  }

  let imageSource;
  let sourceUrl = '';

  if (typeof createImageBitmap === 'function') {
    imageSource = await createImageBitmap(sourceBlob);
  } else {
    sourceUrl = URL.createObjectURL(sourceBlob);
    imageSource = await loadShareImage(sourceUrl);
  }

  try {
    const canvas = document.createElement('canvas');
    canvas.width = imageSource.width || imageSource.naturalWidth;
    canvas.height = imageSource.height || imageSource.naturalHeight;
    const context = canvas.getContext('2d');
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(imageSource, 0, 0);
    const watermarkY = canvas.height - Math.max(24, Math.round(canvas.height * 0.035));
    context.fillStyle = '#ffffff';
    context.font = `800 ${Math.max(20, Math.round(canvas.width * 0.025))}px "Noto Sans KR", "Malgun Gothic", sans-serif`;
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.lineWidth = Math.max(2, Math.round(canvas.width * 0.003));
    context.strokeStyle = 'rgba(0, 0, 0, 0.9)';
    context.strokeText(
      `${OFFICE.name} ☎ ${OFFICE.phone}`,
      canvas.width / 2,
      watermarkY,
      canvas.width - 40
    );
    context.fillText(
      `${OFFICE.name} ☎ ${OFFICE.phone}`,
      canvas.width / 2,
      watermarkY,
      canvas.width - 40
    );

    const jpegBlob = await new Promise((resolve, reject) => {
      canvas.toBlob(
        (blob) => blob ? resolve(blob) : reject(new Error('JPG 변환 실패')),
        'image/jpeg',
        0.94
      );
    });

    return jpegBlob;
  } finally {
    imageSource.close?.();
    if (sourceUrl) URL.revokeObjectURL(sourceUrl);
  }
}

let zipCrcTable = null;

function getZipCrcTable() {
  if (zipCrcTable) return zipCrcTable;
  zipCrcTable = Array.from({ length: 256 }, (_, index) => {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value = (value & 1) ? (0xedb88320 ^ (value >>> 1)) : (value >>> 1);
    }
    return value >>> 0;
  });
  return zipCrcTable;
}

function getZipCrc32(bytes) {
  const table = getZipCrcTable();
  let crc = 0xffffffff;
  bytes.forEach((byte) => {
    crc = table[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  });
  return (crc ^ 0xffffffff) >>> 0;
}

function getZipDateTime(date = new Date()) {
  const year = Math.max(1980, date.getFullYear());
  return {
    date: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
    time: (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2)
  };
}

function buildStoredZip(entries) {
  const encoder = new TextEncoder();
  const localParts = [];
  const centralParts = [];
  let localOffset = 0;
  const { date, time } = getZipDateTime();

  entries.forEach(({ name, bytes }) => {
    const nameBytes = encoder.encode(name);
    const crc = getZipCrc32(bytes);
    const localHeader = new Uint8Array(30 + nameBytes.length);
    const localView = new DataView(localHeader.buffer);
    localView.setUint32(0, 0x04034b50, true);
    localView.setUint16(4, 20, true);
    localView.setUint16(6, 0x0800, true);
    localView.setUint16(8, 0, true);
    localView.setUint16(10, time, true);
    localView.setUint16(12, date, true);
    localView.setUint32(14, crc, true);
    localView.setUint32(18, bytes.length, true);
    localView.setUint32(22, bytes.length, true);
    localView.setUint16(26, nameBytes.length, true);
    localHeader.set(nameBytes, 30);
    localParts.push(localHeader, bytes);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const centralView = new DataView(centralHeader.buffer);
    centralView.setUint32(0, 0x02014b50, true);
    centralView.setUint16(4, 20, true);
    centralView.setUint16(6, 20, true);
    centralView.setUint16(8, 0x0800, true);
    centralView.setUint16(10, 0, true);
    centralView.setUint16(12, time, true);
    centralView.setUint16(14, date, true);
    centralView.setUint32(16, crc, true);
    centralView.setUint32(20, bytes.length, true);
    centralView.setUint32(24, bytes.length, true);
    centralView.setUint16(28, nameBytes.length, true);
    centralView.setUint32(42, localOffset, true);
    centralHeader.set(nameBytes, 46);
    centralParts.push(centralHeader);
    localOffset += localHeader.length + bytes.length;
  });

  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  const endRecord = new Uint8Array(22);
  const endView = new DataView(endRecord.buffer);
  endView.setUint32(0, 0x06054b50, true);
  endView.setUint16(8, entries.length, true);
  endView.setUint16(10, entries.length, true);
  endView.setUint32(12, centralSize, true);
  endView.setUint32(16, localOffset, true);

  return new Blob([...localParts, ...centralParts, endRecord], {
    type: 'application/zip'
  });
}

async function saveBlogPropertyPhotos(property, setStatus, onProgress = () => {}) {
  const photoUrls = getCleanPropertyPhotos(property);
  if (!photoUrls.length) {
    const message = '저장할 매물 사진이 없습니다.';
    setStatus(message);
    window.alert(message);
    return;
  }

  const { listingBase, folderName } = getBlogPhotoNames(property);
  const supportsFileSystemAccess =
    typeof window.showDirectoryPicker === 'function' &&
    typeof window.FileSystemDirectoryHandle !== 'undefined';
  let savedCount = 0;
  let failedCount = 0;
  const failedNumbers = [];
  onProgress({ current: 0, total: photoUrls.length });

  try {
    if (supportsFileSystemAccess) {
      const rootDirectory = await getBlogPhotoDirectory();
      const propertyDirectory = await rootDirectory.getDirectoryHandle(folderName, {
        create: true
      });

      for (let index = 0; index < photoUrls.length; index += 1) {
        try {
          const jpegBlob = await blogPhotoUrlToJpegBlob(photoUrls[index]);
          const fileName = `${listingBase}_${String(index + 1).padStart(2, '0')}.jpg`;
          const fileHandle = await propertyDirectory.getFileHandle(fileName, {
            create: true
          });
          const writable = await fileHandle.createWritable();
          await writable.write(jpegBlob);
          await writable.close();
          savedCount += 1;
        } catch (error) {
          failedCount += 1;
          failedNumbers.push(index + 1);
          console.warn(`블로그 사진 ${index + 1} 저장 실패:`, error);
        } finally {
          onProgress({ current: index + 1, total: photoUrls.length });
        }
      }
    } else {
      const zipEntries = [];

      for (let index = 0; index < photoUrls.length; index += 1) {
        try {
          const jpegBlob = await blogPhotoUrlToJpegBlob(photoUrls[index]);
          const fileName = `${listingBase}_${String(index + 1).padStart(2, '0')}.jpg`;
          zipEntries.push({
            name: `${folderName}/${fileName}`,
            bytes: new Uint8Array(await jpegBlob.arrayBuffer())
          });
          savedCount += 1;
        } catch (error) {
          failedCount += 1;
          failedNumbers.push(index + 1);
          console.warn(`블로그 ZIP 사진 ${index + 1} 변환 실패:`, error);
        } finally {
          onProgress({ current: index + 1, total: photoUrls.length });
        }
      }

      if (zipEntries.length) {
        const zipBlob = buildStoredZip(zipEntries);
        const zipUrl = URL.createObjectURL(zipBlob);
        const anchor = document.createElement('a');
        anchor.href = zipUrl;
        anchor.download = `${folderName}.zip`;
        anchor.style.display = 'none';
        document.body.appendChild(anchor);
        anchor.click();
        document.body.removeChild(anchor);
        window.setTimeout(() => URL.revokeObjectURL(zipUrl), 1500);
      }
    }
  } catch (error) {
    if (error?.name === 'AbortError') {
      const message = '블로그 사진 저장 폴더 선택을 취소했습니다.';
      setStatus(message);
      return;
    }
    console.error('블로그 사진 전체 저장 실패:', error);
    const message = `블로그 사진 저장을 시작하지 못했습니다: ${error?.message || '알 수 없는 오류'}`;
    setStatus(message);
    window.alert(message);
    return;
  }

  const message = failedCount
    ? `블로그 사진 ${savedCount}장 저장 완료 (실패: ${failedNumbers.join(', ')}번)`
    : `블로그 사진 ${savedCount}장 저장 완료`;
  setStatus(message);
  window.alert(message);
}

function safeShareText(value, fallback = '확인 필요') {
  const text = String(value ?? '').trim();
  return text || fallback;
}

function loadShareImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

function canvasToJpegFile(canvas, fileName) {
  return new Promise((resolve) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          resolve(null);
          return;
        }
        resolve(
          new File([blob], fileName, {
            type: 'image/jpeg',
            lastModified: Date.now(),
          })
        );
      },
      'image/jpeg',
      0.92
    );
  });
}

function drawRoundedRect(ctx, x, y, width, height, radius, fillStyle) {
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + width, y, x + width, y + height, radius);
  ctx.arcTo(x + width, y + height, x, y + height, radius);
  ctx.arcTo(x, y + height, x, y, radius);
  ctx.arcTo(x, y, x + width, y, radius);
  ctx.closePath();
  ctx.fillStyle = fillStyle;
  ctx.fill();
  ctx.restore();
}

function drawCoverImage(ctx, img, x, y, width, height) {
  const imgRatio = img.width / img.height;
  const boxRatio = width / height;

  let sx = 0;
  let sy = 0;
  let sw = img.width;
  let sh = img.height;

  if (imgRatio > boxRatio) {
    sw = img.height * boxRatio;
    sx = (img.width - sw) / 2;
  } else {
    sh = img.width / boxRatio;
    sy = (img.height - sh) / 2;
  }

  ctx.drawImage(img, sx, sy, sw, sh, x, y, width, height);
}

function drawShareText(ctx, text, x, y, options = {}) {
  const {
    font = 'bold 48px sans-serif',
    color = '#ffffff',
    align = 'left',
    baseline = 'top',
    strokeColor = 'rgba(0,0,0,0.55)',
    strokeWidth = 8,
    maxWidth,
    lineHeight = 56,
  } = options;

  ctx.save();
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = baseline;

  const words = String(text ?? '').split(' ');
  const lines = [];
  let current = '';

  words.forEach((word) => {
    const next = current ? `${current} ${word}` : word;
    if (maxWidth && ctx.measureText(next).width > maxWidth && current) {
      lines.push(current);
      current = word;
    } else {
      current = next;
    }
  });

  if (current) lines.push(current);

  lines.forEach((line, index) => {
    const yy = y + index * lineHeight;
    if (strokeWidth > 0) {
      ctx.lineWidth = strokeWidth;
      ctx.strokeStyle = strokeColor;
      ctx.strokeText(line, x, yy);
    }
    ctx.fillText(line, x, yy);
  });

  ctx.restore();
  return lines.length;
}

function getShareAreaText(property) {
  return (
    property.exclusive_area ||
    property.area ||
    property.supply_area ||
    '면적 확인 필요'
  );
}

function getShareFloorText(property) {
  return (
    property.floor_info ||
    property.current_floor ||
    property.floor ||
    '층 확인 필요'
  );
}

function getShareTotalFloorText(property) {
  return (
    property.total_floors ||
    property.total_floor ||
    property.total_floor_info ||
    '총층수 확인 필요'
  );
}

function getShareParkingText(property) {
  return (
    property.parking_total ||
    property.total_parking ||
    property.parking ||
    '주차 확인 필요'
  );
}

function getRentalSharePrice(property) {
  return `보증금 ${formatAmount(property.deposit)} / 월세 ${formatAmount(property.rent)}`;
}

function getSaleSharePrice(property) {
  return `매매가 ${formatAmount(property.sale_price)} / 인수가 ${formatAmount(property.acquisition_price)}`;
}

async function buildRentalShareFiles(property, photoUrls) {
  const selectedUrls = photoUrls.slice(0, 8);
  if (!selectedUrls.length) return [];

  const pageContents = [
    {
      title: safeShareText(
        property.title ||
          `${safeShareText(property.address, '구미')} 임대매물`
      ),
      lines: [
        getRentalSharePrice(property),
        `${getShareAreaText(property)} · ${getShareFloorText(property)}`,
        `${safeShareText(property.direction, '방향 확인 필요')} · ${getShareParkingText(property)}`,
      ],
    },
  {
  title: '기본 정보',
  lines: [
    `소재지: ${safeShareText(property.address, '구미시')}`,
    `매물종류: ${safeShareText(property.category, '임대매물')}`,
    `거래조건: ${getRentalSharePrice(property)}`,
    `관리비: ${formatAmount(property.maintenance_fee)}`,
  ],
},
    {
      title: '면적 · 층수',
      lines: [
        `면적: ${getShareAreaText(property)}`,
        `층수: ${getShareFloorText(property)}`,
        `방향: ${safeShareText(property.direction, '확인 필요')}`,
        `방/욕실: ${safeShareText(property.room_bath || property.structure, '확인 필요')}`,
      ],
    },
    {
      title: '입주 · 주차',
      lines: [
        `입주가능일: ${safeShareText(
          property.move_in_date || property.move_in,
          '확인 필요'
        )}`,
        `주차: ${getShareParkingText(property)}`,
        `엘리베이터: ${safeShareText(property.elevator, '확인 필요')}`,
        `사용승인일: ${safeShareText(
          property.approval_date || property.use_approval_date,
          '확인 필요'
        )}`,
      ],
    },
    {
      title: '구조 · 옵션',
      lines: [
        `구조: ${safeShareText(
          property.structure || property.room_bath,
          '확인 필요'
        )}`,
        `옵션: ${safeShareText(
          property.options || property.option_text,
          '상세내용 확인'
        )}`,
        safeShareText(
          property.description,
          '깨끗하게 관리된 임대매물입니다.'
        ),
      ],
    },
    {
      title: '위치 · 생활권',
      lines: [
        safeShareText(
          property.location_description,
          '주변 생활권과 교통환경을 확인해 보세요.'
        ),
        safeShareText(
          property.summary,
          '현장 방문 시 자세히 안내합니다.'
        ),
      ],
    },
    {
      title: '추천 포인트',
      lines: [
        safeShareText(
          property.recommendation ||
            property.investment_point ||
            property.summary,
          '실거주에 적합한 임대매물입니다.'
        ),
        `거래조건: ${getRentalSharePrice(property)}`,
      ],
    },
    {
      title: '문의 · 현장안내',
      lines: [
        getRentalSharePrice(property),
        safeShareText(
          property.summary || property.description,
          '세부사항은 상담으로 안내합니다.'
        ),
        `문의전화: ${OFFICE.phone}`,
      ],
    },
  ];
const pageStyles = [
  {
    headerColor: 'rgba(20,64,104,0.94)',
    panelColor: 'rgba(255,255,255,0.92)',
    textColor: '#17243a',
    accentColor: 'rgba(255,230,70,0.95)',
  },
  {
    headerColor: 'rgba(139,30,45,0.94)',
    panelColor: 'rgba(255,250,245,0.93)',
    textColor: '#42151d',
    accentColor: 'rgba(255,205,70,0.96)',
  },
  {
    headerColor: 'rgba(18,102,76,0.94)',
    panelColor: 'rgba(244,255,250,0.93)',
    textColor: '#123d32',
    accentColor: 'rgba(130,235,184,0.96)',
  },
  {
    headerColor: 'rgba(56,45,110,0.94)',
    panelColor: 'rgba(248,246,255,0.93)',
    textColor: '#29214f',
    accentColor: 'rgba(190,166,255,0.96)',
  },
  {
    headerColor: 'rgba(157,78,12,0.94)',
    panelColor: 'rgba(255,250,238,0.93)',
    textColor: '#542d0c',
    accentColor: 'rgba(255,194,75,0.96)',
  },
  {
    headerColor: 'rgba(23,85,126,0.94)',
    panelColor: 'rgba(241,250,255,0.93)',
    textColor: '#15364d',
    accentColor: 'rgba(85,200,255,0.96)',
  },
  {
    headerColor: 'rgba(61,61,61,0.94)',
    panelColor: 'rgba(250,250,250,0.93)',
    textColor: '#202020',
    accentColor: 'rgba(255,213,59,0.96)',
  },
  {
    headerColor: 'rgba(112,25,74,0.94)',
    panelColor: 'rgba(255,246,252,0.94)',
    textColor: '#45102e',
    accentColor: 'rgba(255,158,210,0.96)',
  },
];
  const files = [];

  for (let index = 0; index < selectedUrls.length; index += 1) {
  try {
      const img = await loadShareImage(selectedUrls[index]);

      const canvas = document.createElement('canvas');
      canvas.width = 1080;
      canvas.height = 1350;

      const ctx = canvas.getContext('2d');
      if (!ctx) continue;

      drawCoverImage(ctx, img, 0, 0, canvas.width, canvas.height);

/*
if (index === 0) {
  ctx.fillStyle = 'rgba(0,0,0,0.12)';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
}
*/
      const content =
        pageContents[index] ||
        pageContents[pageContents.length - 1];
const style = pageStyles[index] || pageStyles[pageStyles.length - 1];
     /*if (index === 0) {
  drawRoundedRect(
    ctx,
    28,
    28,
    1024,
    170,
    26,
    style.headerColor
  );
}
*/
if (index === 0) {
  drawShareText(ctx, `${index + 1}`, 58, 52, {
    font: 'bold 38px sans-serif',
    color: '#ffffff',
    strokeWidth: 0,
  });
}
drawShareText(ctx, content.title, 540, index === 0 ? 48 : 42, {
  font: '900 50px "Noto Sans KR", "Malgun Gothic", sans-serif',
  color: '#ffffff',
  align: 'center',
  maxWidth: 940,
  lineHeight: 56,
  strokeColor: 'rgba(0,0,0,0.98)',
  strokeWidth: 7,
});

  
if (index === 0) {
  drawShareText(ctx, getRentalSharePrice(property), 540, 267, {
    font: '900 44px "Noto Sans KR", "Malgun Gothic", sans-serif',
    color: '#ffd600',
    align: 'center',
    maxWidth: 880,
    lineHeight: 50,
    strokeColor: 'rgba(0,0,0,0.98)',
    strokeWidth: 6,
  });
}

      const panelY = index === 0 ? 840 : 810;

/*
drawRoundedRect(
  ctx,
  42,
  panelY,
  996,
  390,
  28,
  style.panelColor
);
*/

      content.lines
        .filter(Boolean)
        .slice(0, 5)
        .forEach((line, lineIndex) => {
          drawShareText(
            ctx,
            `✓ ${safeShareText(line)}`,
  index === 0 ? 82 : 540,
index === 0
  ? panelY + 45 + lineIndex * 68
  : panelY - 140 + lineIndex * 68,
            {
  font: 'bold 31px sans-serif',
  color: '#ffffff',
 maxWidth: index === 0 ? 900 : 960,
align: index === 0 ? 'left' : 'center',
lineHeight: index === 0 ? 38 : 48,
  strokeColor: 'rgba(0,0,0,0.95)',
  strokeWidth: 7,
}
          );
        });

/*
if (index === 0) {
  drawRoundedRect(
    ctx,
    28,
    28,
    1024,
    180,
    26,
    style.headerColor
  );
}
*/

      if (index === 0 || index === selectedUrls.length - 1) {
        drawShareText(
          ctx,
          '더 많은 구미 매물은 홈페이지·앱에서 확인',
          540,
          1142,
          {
            font: '900 29px "Noto Sans KR", "Malgun Gothic", sans-serif',
            color: '#ffffff',
            align: 'center',
            maxWidth: 960,
            lineHeight: 38,
            strokeColor: 'rgba(0,0,0,0.95)',
            strokeWidth: 7,
          }
        );

        drawShareText(
          ctx,
          '홈페이지: www.khanhouse.co.kr',
          540,
          1188,
          {
            font: '900 28px "Noto Sans KR", "Malgun Gothic", sans-serif',
            color: '#ffd600',
            align: 'center',
            maxWidth: 960,
            lineHeight: 38,
            strokeColor: 'rgba(0,0,0,0.95)',
            strokeWidth: 7,
          }
        );

        drawShareText(
          ctx,
          '플레이스토어에서 ‘칸공인중개사’를 검색하세요',
          540,
          1234,
          {
            font: '900 28px "Noto Sans KR", "Malgun Gothic", sans-serif',
            color: '#ffffff',
            align: 'center',
            maxWidth: 960,
            lineHeight: 38,
            strokeColor: 'rgba(0,0,0,0.95)',
            strokeWidth: 7,
          }
        );
      }

      drawShareText(
        ctx,
        `${OFFICE.name}  ☎ ${OFFICE.phone}`,
        540,
        1292,
        {
          font: 'bold 28px sans-serif',
          color: '#ffffff',
          align: 'center',
          maxWidth: 960,
          lineHeight: 40,
          strokeColor: 'rgba(0,0,0,0.95)',
          strokeWidth: 7,
        }
      );

      const file = await canvasToJpegFile(
        canvas,
        `rental-share-${property.id || Date.now()}-${index + 1}.jpg`
      );

      if (file) files.push(file);
    } catch (error) {
      console.warn(`임대 광고사진 ${index + 1} 생성 실패:`, error);
    }
  }

  return files;
}
async function buildSaleShareFiles(property, photoUrls) {
  const selectedUrls = photoUrls.slice(0, 8);
  if (!selectedUrls.length) return [];

  const unitComposition = [
    property.room_count ? `원룸 ${property.room_count}` : '',
    property.mini_two_count ? `미니투룸 ${property.mini_two_count}` : '',
    property.two_room_count ? `투룸 ${property.two_room_count}` : '',
    property.owner_unit ? `주인세대 ${property.owner_unit}` : '',
  ]
    .filter(Boolean)
    .join(' · ');

  const pageContents = [
    {
      title: safeShareText(
        property.title ||
          `${safeShareText(property.address, '구미')} 수익형 매매`
      ),
      lines: [
        `매매가: ${formatAmount(property.sale_price)}`,
        `인수가: ${formatAmount(property.acquisition_price)}`,
        safeShareText(
          property.investment_point || property.summary,
          '수익형 부동산 투자 매물'
        ),
      ],
    },
    {
      title: '건물 기본정보',
      lines: [
        `소재지: ${safeShareText(property.address, '구미시')}`,
        `매물종류: ${safeShareText(property.category, '수익형 매매')}`,
        `대지면적: ${safeShareText(
          property.land_area || property.land_area_pyeong,
          '확인 필요'
        )}`,
        `연면적: ${safeShareText(
          property.total_area || property.building_area,
          '확인 필요'
        )}`,
        `사용승인일: ${safeShareText(
          property.approval_date || property.use_approval_date,
          '확인 필요'
        )}`,
      ],
    },
    {
      title: '층수 · 건물구성',
      lines: [
        `총층수: ${getShareTotalFloorText(property)}`,
        `총세대수: ${safeShareText(
          property.total_units ||
            property.household_count ||
            property.unit_count,
          '확인 필요'
        )}`,
        `세대구성: ${safeShareText(
          unitComposition,
          property.room_bath || property.structure || '확인 필요'
        )}`,
        `주용도: ${safeShareText(property.main_use, '확인 필요')}`,
      ],
    },
    {
      title: '임대 현황',
      lines: [
        `임대중: ${safeShareText(property.rented_units, '확인 필요')}`,
        `공실: ${safeShareText(property.vacant_units, '확인 필요')}`,
        `총보증금: ${formatAmount(property.total_deposit)}`,
        `총월세: ${formatAmount(property.total_monthly_rent)}`,
      ],
    },
    {
      title: '수익 정보',
      lines: [
        `월순수익: ${formatAmount(
          property.net_profit ||
            property.net_monthly_income ||
            property.monthly_profit
        )}`,
        `연순수익: ${formatAmount(property.annual_net_income)}`,
        `수익률: ${safeShareText(
          property.return_rate || property.yield_rate,
          '확인 필요'
        )}`,
        `월이자: ${formatAmount(
          property.monthly_interest || property.loan_interest
        )}`,
      ],
    },
    {
      title: '주차 · 관리상태',
      lines: [
        `주차: ${getShareParkingText(property)}`,
        `엘리베이터: ${safeShareText(property.elevator, '확인 필요')}`,
        `리모델링: ${safeShareText(property.remodeling, '확인 필요')}`,
        `건물상태: ${safeShareText(
          property.building_condition,
          '확인 필요'
        )}`,
      ],
    },
    {
      title: '투자 포인트',
      lines: [
        safeShareText(
          property.investment_point,
          '투자 포인트 상담 가능'
        ),
        safeShareText(
          property.location_description,
          '입지 및 임대수요 상담 가능'
        ),
        safeShareText(
          property.risk_note,
          '세부사항은 현장 확인 후 안내'
        ),
      ],
    },
    {
      title: '문의 · 현장안내',
      lines: [
        `매매가 ${formatAmount(property.sale_price)}`,
        `인수가 ${formatAmount(property.acquisition_price)}`,
        safeShareText(
          property.summary || property.description,
          '세부 수익자료는 상담으로 안내합니다.'
        ),
        `문의전화 ${OFFICE.phone}`,
      ],
    },
  ];

  const files = [];

  for (let index = 0; index < selectedUrls.length; index += 1) {
    try {
      const img = await loadShareImage(selectedUrls[index]);

      const canvas = document.createElement('canvas');
      canvas.width = 1080;
      canvas.height = 1350;

      const ctx = canvas.getContext('2d');
      if (!ctx) continue;

      drawCoverImage(ctx, img, 0, 0, canvas.width, canvas.height);

      ctx.fillStyle = 'rgba(0,0,0,0.14)';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      const content =
        pageContents[index] ||
        pageContents[pageContents.length - 1];
const style = pageStyles[index] || pageStyles[pageStyles.length - 1];
      /*drawRoundedRect(
        ctx,
        28,
        28,
        1024,
        180,
        26,
        style.headerColor
      );
*/
      drawShareText(ctx, `${index + 1}`, 58, 54, {
        font: 'bold 40px sans-serif',
        color: '#ffffff',
        strokeWidth: 0,
      });

      drawShareText(ctx, content.title, 130, 50, {
        font: index === 0
          ? 'bold 48px sans-serif'
          : 'bold 52px sans-serif',
        color: '#ffffff',
        maxWidth: 860,
        lineHeight: 56,
        strokeWidth: 0,
      });

      if (index === 0) {
        drawRoundedRect(
          ctx,
          60,
          230,
          960,
          150,
          22,
          style.accentColor
        );

      drawShareText(
  ctx,
  `매매가 ${formatAmount(property.sale_price)}`,
  540,
  250,
  {
    font: '900 45px "Noto Sans KR", "Malgun Gothic", sans-serif',
    color: '#ffd600',
    align: 'center',
    maxWidth: 880,
    lineHeight: 50,
    strokeColor: 'rgba(0,0,0,0.98)',
    strokeWidth: 6,
  }
);
      }
      const panelY = index === 0 ? 820 : 790;

     /*
drawRoundedRect(
  ctx,
  42,
  panelY,
  996,
  400,
  28,
  style.panelColor
);
*/

      content.lines
        .filter(Boolean)
        .slice(0, 5)
        .forEach((line, lineIndex) => {
          drawShareText(
            ctx,
            `✓ ${safeShareText(line)}`,
            640,
            panelY - 140 + lineIndex * 66,
            {
  font: 'bold 31px sans-serif',
  color: '#ffffff',
  maxWidth: 900,
  lineHeight: 38,
  strokeColor: 'rgba(0,0,0,0.95)',
  align: 'center',
  strokeWidth: 7,
}
          );
        });
/*
      drawRoundedRect(
        ctx,
        28,
        1230,
        1024,
        94,
        22,
        style.headerColor
      );
*/
      if (index === 0 || index === selectedUrls.length - 1) {
        drawShareText(
          ctx,
          '더 많은 구미 매물은 홈페이지·앱에서 확인',
          540,
          1142,
          {
            font: '900 29px "Noto Sans KR", "Malgun Gothic", sans-serif',
            color: '#ffffff',
            align: 'center',
            maxWidth: 960,
            lineHeight: 38,
            strokeColor: 'rgba(0,0,0,0.95)',
            strokeWidth: 7,
          }
        );

        drawShareText(
          ctx,
          '홈페이지: www.khanhouse.co.kr',
          540,
          1188,
          {
            font: '900 28px "Noto Sans KR", "Malgun Gothic", sans-serif',
            color: '#ffd600',
            align: 'center',
            maxWidth: 960,
            lineHeight: 38,
            strokeColor: 'rgba(0,0,0,0.95)',
            strokeWidth: 7,
          }
        );

        drawShareText(
          ctx,
          '플레이스토어에서 ‘칸공인중개사’를 검색하세요',
          540,
          1234,
          {
            font: '900 28px "Noto Sans KR", "Malgun Gothic", sans-serif',
            color: '#ffffff',
            align: 'center',
            maxWidth: 960,
            lineHeight: 38,
            strokeColor: 'rgba(0,0,0,0.95)',
            strokeWidth: 7,
          }
        );
      }

      drawShareText(
        ctx,
        `${OFFICE.name}  ☎ ${OFFICE.phone}`,
        540,
        1292,
        {
          font: 'bold 28px sans-serif',
          color: '#ffffff',
          align: 'center',
          maxWidth: 960,
          lineHeight: 40,
          strokeColor: 'rgba(0,0,0,0.95)',
          strokeWidth: 7,
        }
      );

      const file = await canvasToJpegFile(
        canvas,
        `sale-share-${property.id || Date.now()}-${index + 1}.jpg`
      );

      if (file) files.push(file);
    } catch (error) {
      console.warn(`매매 광고사진 ${index + 1} 생성 실패:`, error);
    }
  }

  return files;
}

async function loadCleanPhotoForCanvas(url) {
  const response = await fetch(url, { mode: 'cors', credentials: 'omit', cache: 'no-store' });
  if (!response.ok) throw new Error(`사진 불러오기 실패 (${response.status})`);
  const blob = await response.blob();
  if (!blob.type.startsWith('image/')) throw new Error('이미지 파일이 아닙니다.');
  const objectUrl = URL.createObjectURL(blob);
  try {
    return { image: await loadShareImage(objectUrl), revoke: () => URL.revokeObjectURL(objectUrl) };
  } catch (error) {
    URL.revokeObjectURL(objectUrl);
    throw error;
  }
}

function compactChannelValue(value) {
  const text = String(value ?? '').trim();
  return !text || /^(undefined|null|nan)$/i.test(text) ? '' : text;
}

function getChannelInfo(property = {}) {
  const area = compactChannelValue(property.area || property.exclusive_area);
  const floor = compactChannelValue(property.total_floor || property.total_floors || getPublicFloorInfo(property.floor_info));
  const parking = compactChannelValue(property.parking_total || property.total_parking || property.parking);
  return {
    price: [
      property.deposit ? `보증금 ${formatAmount(property.deposit)}` : '',
      property.rent ? `월세 ${formatAmount(property.rent)}` : ''
    ].filter(Boolean).join(' / '),
    areaFloor: [
      area ? `약 ${area.replace(/\s*㎡$/, '')}㎡` : '',
      floor ? `총 ${floor}` : ''
    ].filter(Boolean).join(' · '),
    directionParking: [
      compactChannelValue(property.direction),
      parking && !/^0(?:대)?$/.test(parking) ? `총 ${parking.replace(/총\s*/g, '')}` : ''
    ].filter(Boolean).join(' · '),
    options: toTextList(property.convenience || property.options).filter(Boolean).slice(0, 4)
  };
}

function drawChannelLine(ctx, text, x, y, options = {}) {
  if (!text) return;
  drawShareText(ctx, text, x, y, {
    font: options.font || '700 30px "Noto Sans KR", "Malgun Gothic", sans-serif',
    color: options.color || '#ffffff',
    align: options.align || 'left',
    maxWidth: options.maxWidth || 940,
    lineHeight: options.lineHeight || 42,
    strokeColor: options.strokeColor || 'rgba(0, 0, 0, 0.92)',
    strokeWidth: options.strokeWidth ?? 4
  });
}

async function buildInstagramShareFiles(property, photoUrls) {
  const selectedUrls = photoUrls.slice(0, 8);
  const files = [];
  const listingNumber = getPublicPropertyNumber(property);
  const info = getChannelInfo(property);
  const pageTitles = ['', '기본 정보', '입주 · 주차', '면적 · 층수', '구조 · 옵션', '위치 · 생활권', '추천 포인트', '문의 · 현장안내'];
  const pageLines = [
    [],
    [property.category, property.trade_type, property.room_bath],
    [property.move_in, property.parking, property.elevator],
    [property.area, getPublicFloorInfo(property.floor_info), property.direction],
    [property.structure, ...info.options],
    [property.address, property.location_description],
    [property.investment_point || property.recommended_for || property.summary],
    ['현장 확인 및 방문은 사전 문의해 주세요.', `${OFFICE.name} ${OFFICE.phone}`]
  ];

  for (let index = 0; index < selectedUrls.length; index += 1) {
    let loaded;
    try {
      loaded = await loadCleanPhotoForCanvas(selectedUrls[index]);
      const canvas = document.createElement('canvas');
      canvas.width = 1080;
      canvas.height = 1350;
      const ctx = canvas.getContext('2d');
      drawCoverImage(ctx, loaded.image, 0, 0, 1080, 1350);

      if (index === 0) {
        [info.price, info.areaFloor, info.directionParking].filter(Boolean).slice(0, 3).forEach((line, lineIndex) => {
          drawChannelLine(ctx, `✓ ${line}`, 70, 935 + lineIndex * 48, { font: '800 31px sans-serif' });
        });
        drawChannelLine(ctx, '더 많은 구미 매물은 홈페이지·앱에서 확인', 70, 1090, { font: '700 25px sans-serif' });
        drawChannelLine(ctx, '홈페이지: www.khanhouse.co.kr', 70, 1128, { font: '700 25px sans-serif' });
        drawChannelLine(ctx, "플레이스토어에서 '칸공인중개사' 검색하세요", 70, 1166, { font: '700 25px sans-serif' });
      } else {
        drawChannelLine(ctx, pageTitles[index], 70, 960, { font: '900 34px sans-serif', color: '#ffd54f' });
        pageLines[index].flatMap((value) => toTextList(value)).map(compactChannelValue).filter(Boolean).slice(0, 4).forEach((line, lineIndex) => {
          drawChannelLine(ctx, `• ${line}`, 70, 1015 + lineIndex * 45, { font: '700 27px sans-serif' });
        });
      }

      if (selectedUrls.length > 1) {
        if (index > 0) drawChannelLine(ctx, '‹', 34, 610, { font: '900 72px sans-serif', strokeColor: 'rgba(0,0,0,.8)', strokeWidth: 5 });
        if (index < selectedUrls.length - 1) drawChannelLine(ctx, '›', 1046, 610, { font: '900 72px sans-serif', align: 'right', strokeColor: 'rgba(0,0,0,.8)', strokeWidth: 5 });
      }
      drawChannelLine(ctx, `${OFFICE.name} ☎ ${OFFICE.phone}`, 540, 1304, { font: '800 27px sans-serif', align: 'center' });
      const file = await canvasToJpegFile(canvas, `K${listingNumber}_INSTAGRAM_${String(index + 1).padStart(2, '0')}.jpg`);
      if (file) files.push(file);
      canvas.width = 1;
      canvas.height = 1;
    } catch (error) {
      console.warn(`인스타 사진 ${index + 1} 생성 실패:`, error);
    } finally {
      loaded?.revoke();
    }
  }
  return files;
}

async function buildFacebookShareFiles(property, photoUrls) {
  const selectedUrls = photoUrls.slice(0, 8);
  const files = [];
  const listingNumber = getShortPublicPropertyNumber(property);
  const fileNumber = getPublicPropertyNumber(property);
  for (let index = 0; index < selectedUrls.length; index += 1) {
    let loaded;
    try {
      loaded = await loadCleanPhotoForCanvas(selectedUrls[index]);
      const canvas = document.createElement('canvas');
      canvas.width = loaded.image.naturalWidth || loaded.image.width;
      canvas.height = loaded.image.naturalHeight || loaded.image.height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(loaded.image, 0, 0, canvas.width, canvas.height);
      const fontSize = Math.max(20, Math.round(canvas.width * 0.025));
      const watermark = [
        listingNumber ? `매물번호 ${listingNumber}` : '',
        OFFICE.name,
        `☎ ${OFFICE.phone}`
      ].filter(Boolean).join(' · ');
      ctx.font = `800 ${fontSize}px "Noto Sans KR", "Malgun Gothic", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.lineWidth = Math.max(2, Math.round(fontSize * 0.14));
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.92)';
      ctx.fillStyle = '#ffffff';
      const watermarkY = canvas.height - Math.max(16, Math.round(canvas.height * 0.025));
      ctx.strokeText(watermark, canvas.width / 2, watermarkY, canvas.width - 32);
      ctx.fillText(watermark, canvas.width / 2, watermarkY, canvas.width - 32);
      const file = await canvasToJpegFile(canvas, `K${fileNumber}_FACEBOOK_${String(index + 1).padStart(2, '0')}.jpg`);
      if (file) files.push(file);
      canvas.width = 1;
      canvas.height = 1;
    } catch (error) {
      console.warn(`페이스북 사진 ${index + 1} 생성 실패:`, error);
    } finally {
      loaded?.revoke();
    }
  }
  return files;
}

async function buildSocialShareFiles(property, photoUrls, channel = 'instagram') {
  return channel === 'facebook'
    ? buildFacebookShareFiles(property, photoUrls)
    : buildInstagramShareFiles(property, photoUrls);
}
function SocialPhotoShareButtons({ property, instagramText, facebookText, setStatus }) {
  const photoUrls = useMemo(
    () => getCleanPropertyPhotos(property).slice(0, MAX_SOCIAL_SHARE_PHOTOS),
    [property]
  );
  const [photoState, setPhotoState] = useState({
    loading: photoUrls.length > 0,
    files: [],
    failedCount: 0
  });

  useEffect(() => {
    let active = true;

    if (!photoUrls.length) {
      setPhotoState({ loading: false, files: [], failedCount: 0 });
      return () => {
        active = false;
      };
    }

    setPhotoState({ loading: true, files: [], failedCount: 0 });

    Promise.allSettled(
      photoUrls.map((url, index) => photoUrlToShareFile(url, index, property))
    ).then((results) => {
      if (!active) return;

      const files = results
        .filter((result) => result.status === 'fulfilled')
        .map((result) => result.value);

      setPhotoState({
        loading: false,
        files,
        failedCount: results.length - files.length
      });
    });

    return () => {
      active = false;
    };
  }, [property?.id, photoUrls]);

 function copyAdvertisementTextSync(text) {
  const copyText = String(text ?? '').trim();

  if (!copyText) return false;

  const textarea = document.createElement('textarea');

  try {
    textarea.value = copyText;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.left = '-9999px';
    textarea.style.top = '0';
    textarea.style.opacity = '0';

    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, textarea.value.length);

    return document.execCommand('copy');
  } catch (error) {
    console.error('공유 문구 복사 실패:', error);
    return false;
  } finally {
    if (textarea.parentNode) {
      textarea.parentNode.removeChild(textarea);
    }
  }
}
async function handleShare(text, platformName) {
  if (!approveAdvertisementCopy(buildNaverBlogAd(property), setStatus)) return;
  if (!canSharePhotoFiles(photoState.files)) {
    window.open('https://www.instagram.com/', '_blank');
  }

  let files = [];

  try {
    files = await buildSocialShareFiles(property, photoUrls, 'instagram');
  } catch (error) {
    console.warn('공유용 광고사진 생성 실패, 원본 사진으로 진행합니다.', error);
  }

  // 휴대폰이나 공유 기능을 지원하는 기기
if (canSharePhotoFiles(files)) {
    try {
      setStatus(
        `${platformName} 공유창을 여는 중입니다. 공유할 앱을 선택해 주세요.`
      );

await navigator.share({ files });

      const failedMessage = photoState.failedCount
        ? ` 불러오지 못한 사진 ${photoState.failedCount}장은 제외되었습니다.`
        : '';

      const message =
        `${platformName}용 사진 ${files.length}장을 공유했습니다.` +
        `${failedMessage}`;

      setStatus(message);
      window.alert(message);
      return;
    } catch (error) {
      if (error?.name === 'AbortError') {
        const message = '공유가 취소되었습니다.';
        setStatus(message);
        window.alert(message);
        return;
      }

      console.warn(
        `${platformName} 사진 공유 실패, 다운로드 방식으로 전환:`,
        error
      );
    }
  }

  // 컴퓨터 또는 직접 공유가 지원되지 않는 브라우저
  let copied = copyAdvertisementTextSync(text);

  if (!copied) {
    copied = await copyAdvertisementText(text);
  }

  if (files.length) {
    downloadShareFiles(files);

    const failedMessage = photoState.failedCount
      ? ` 불러오지 못한 사진 ${photoState.failedCount}장은 제외되었습니다.`
      : '';

    const copyMessage = copied
      ? '문구도 복사했습니다. 인스타그램 설명란에서 Ctrl + V를 누르세요.'
      : '문구 복사는 실패했습니다. 문구를 직접 복사해 주세요.';

    const message =
      `사진 ${files.length}장 다운로드를 시작했습니다. ` +
      `${copyMessage}${failedMessage}`;

    setStatus(message);
    window.alert(message);
    return;
  }

  if (!photoUrls.length) {
    const message = copied
      ? `등록된 사진이 없어 ${platformName} 문구만 복사했습니다.`
      : `등록된 사진이 없고 ${platformName} 문구도 복사하지 못했습니다.`;

    setStatus(message);
    window.alert(message);
    return;
  }

  const message = copied
    ? `사진을 불러오지 못해 ${platformName} 문구만 복사했습니다.`
    : `사진과 ${platformName} 문구를 모두 준비하지 못했습니다. 다시 시도해 주세요.`;

  setStatus(message);
  window.alert(message);
}
async function handleFacebookShare() {
  if (!approveAdvertisementCopy(buildNaverBlogAd(property), setStatus)) return;
  // 사용자 클릭 직후 문구 복사를 가장 먼저 실행
  let copied = copyAdvertisementTextSync(facebookText);

  const clipboardPromise = copied
    ? Promise.resolve(true)
    : copyAdvertisementText(facebookText)
        .then(() => true)
        .catch((error) => {
          console.warn('페이스북 문구 복사 실패:', error);
          return false;
        });

  // 팝업 차단 방지를 위해 클릭 직후 창 생성
  const facebookTab = window.open('', '_blank');

  let files = [];

  try {
    files = await buildSocialShareFiles(
      property,
      photoUrls,
      'facebook'
    );
  } catch (error) {
    console.warn(
      '페이스북용 광고사진 생성 실패, 원본 사진으로 진행합니다.',
      error
    );
  }

  files = files.slice(0, 8);

  if (files.length) {
    downloadShareFiles(files);
  }

  if (!copied) {
    copied = await clipboardPromise;
  }

  if (facebookTab) {
    facebookTab.location.href = 'https://www.facebook.com/';
  }

  const photoMessage = files.length
    ? `페이스북용 사진 ${files.length}장 다운로드를 시작했습니다.`
    : '다운로드할 페이스북용 사진이 없습니다.';

  const copyMessage = copied
    ? '전체 문구를 복사했습니다. 페이스북 글쓰기에서 Ctrl + V를 눌러 붙여넣으세요.'
    : '문구 복사에 실패했습니다. 문구를 직접 복사해 주세요.';

  const tabMessage = facebookTab
    ? '페이스북 홈페이지를 열었습니다.'
    : '팝업이 차단되어 페이스북 홈페이지를 열지 못했습니다.';

  const failedMessage = photoState.failedCount
    ? ` 불러오지 못한 사진 ${photoState.failedCount}장은 제외되었습니다.`
    : '';

  const message =
    `${photoMessage} ${copyMessage} ${tabMessage}${failedMessage}`;

  setStatus(message);
  window.alert(message);
}
  const preparingLabel = photoState.loading ? '사진 준비 중…' : '';

  return (
    <>
    <button
  type="button"
  disabled={photoState.loading}
  onClick={() => handleShare(instagramText, '인스타그램')}
>
  {preparingLabel || '인스타 사진·문구'}
</button>

<button
  type="button"
  onClick={() => {
    if (!approveAdvertisementCopy(buildNaverBlogAd(property), setStatus)) return;
    const copied = copyAdvertisementTextSync(instagramText);

    const message = copied
      ? '인스타 내용이 복사되었습니다. 인스타그램 설명란에서 Ctrl + V를 누르세요.'
      : '인스타 내용 복사에 실패했습니다.';

    setStatus(message);
    window.alert(message);
  }}
>
  인스타 내용
</button>
      <button
        type="button"
        disabled={photoState.loading}
        onClick={handleFacebookShare}
      >
        {preparingLabel || '페이스북 사진·문구'}
      </button>
    </>
  );
}
function AdminPropertyTabs({ property, activeTab, setActiveTab, onEdit }) {
  const [daangnOpen, setDaangnOpen] = useState(false);
  const [daangnHelperOpen, setDaangnHelperOpen] = useState(false);
const [blogOpen, setBlogOpen] = useState(false);

const [copyStatus, setCopyStatus] = useState('');
  const [helperCopyStatus, setHelperCopyStatus] = useState('');
const [blogCopyStatus, setBlogCopyStatus] = useState('');
useEffect(() => {
if (!property || activeTab !== 'ad') return;

const {
private_memo,
real_unit,
entrance_password,
key_location,
owner_name,
owner_phone,
client_info,
request_method,
staff_memo,
internal_tags,
...advertisingProperty
} = property;

window.localStorage.setItem(
'kanAdConnectorProperty',
JSON.stringify(advertisingProperty)
);
}, [property, activeTab]);

  if (!property) {
    return <div className="admin-property-tabs empty-box">관리할 매물을 선택하면 공개정보와 비공개정보를 탭으로 확인할 수 있습니다.</div>;
  }

  const legalDisclosure = publicLegalDisclosures(property);
  const tabs = [
    { key: 'public', label: '공개정보' },
    { key: 'memo', label: '비공개 메모' },
    { key: 'client', label: '의뢰인 정보' },
    { key: 'ad', label: '광고관리' }
  ];

  return (
    <section className="admin-property-tabs">
      <div className="admin-property-tabs-head">
        <div>
          <p className="eyebrow">ADMIN DETAIL</p>
          <h3>{property.title || '선택한 매물'}</h3>
          <p className="muted">매물번호 {getPublicPropertyNumber(property) || '발급 대기'}</p>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
          {hasPrivateAdminInfo(property) && <span className="memo-dot">메모 있음</span>}
          {typeof onEdit === 'function' && (
            <button type="button" className="primary-btn" onClick={() => onEdit(property)}>매물 수정</button>
          )}
        </div>
      </div>
      <div className="admin-detail-tab-buttons">
        {tabs.map((tab) => (
          <button key={tab.key} type="button" className={activeTab === tab.key ? 'active' : ''} onClick={() => setActiveTab(tab.key)}>
            {tab.label}
          </button>
        ))}
      </div>

      {activeTab === 'public' && (
        <div className="admin-detail-panel">
          {propertyQualityWarnings(property).length>0 && <div className="notice warning" role="status"><strong>실제 정보 확인 필요</strong><span>{propertyQualityWarnings(property).join(' · ')}</span>{rentalTitlePriceConflict(property)&&<p>가격이 일치할 때까지 고객 검색·상세 화면에서 제외됩니다.</p>}</div>}
          <InfoLine label="가격" value={(property.category?.includes('매매') || property.trade_type === '매매') ? `매매가 ${property.sale_price || '-'}` : `보증금 ${property.deposit || '-'} / 월세 ${property.rent || '-'}`} />
          <InfoLine label="위치" value={property.address} />
          <InfoLine label="한줄 요약" value={property.summary} />
          <InfoLine label="상세 설명" value={property.description} multiline />
          <InfoLine label="관리비 포함 항목" value={property.maintenance_includes || getMaintenanceInfo(property.maintenance_fee).includedItems.join(', ')} />
          <InfoLine label="옵션" value={toTextList(property.convenience).join(', ')} />
          <InfoLine label="위치 설명" value={property.location_description} multiline />
          <InfoLine label="추천 대상" value={property.recommended_for} multiline />
          <InfoLine label="사진 설명" value={property.photo_captions} multiline />
          <div className="admin-section-block">
            <h4>중개대상물 표시·광고 정보</h4>
            {legalDisclosure.missing.length > 0 && (
              <div className="notice warning" role="status">
                <strong>미확인 표시사항</strong>
                <span>{legalDisclosure.missing.join(', ')}</span>
              </div>
            )}
            {legalDisclosure.rows.map(([label, value]) => (
              <InfoLine key={label} label={label} value={value} />
            ))}
            <InfoLine label="추가 표시·광고 고지" value={property.legal_notice} multiline />
          </div>
        </div>
      )}

      {activeTab === 'memo' && (
        <div className="admin-detail-panel private-panel">
          <InfoLine label="비공개 메모" value={property.private_memo} multiline />
          <InfoLine label="실제 호수" value={property.real_unit} />
          <InfoLine label="공동현관 비밀번호" value={property.entrance_password} />
          <InfoLine label="열쇠 위치" value={property.key_location} />
          <InfoLine label="담당 직원 메모" value={property.staff_memo} multiline />
          <InfoLine label="내부 관심 태그" value={property.internal_tags} />
        </div>
      )}

      {activeTab === 'client' && (
        <div className="admin-detail-panel private-panel">
          <InfoLine label="집주인 이름" value={property.owner_name} />
          <InfoLine label="집주인 연락처" value={property.owner_phone} />
          <InfoLine label="의뢰인 정보" value={property.client_info} multiline />
          <InfoLine label="중개의뢰 받은 방법" value={property.request_method} />
        </div>
      )}

      {activeTab === 'ad' && (
  <div className="admin-detail-panel">
    <InfoLine
      label="게시 상태"
      value={STATUS_LABELS[property.status || 'pending'] || property.status}
    />
    <InfoLine
      label="광고 노출 여부"
      value={property.ad_visibility || '공개'}
    />
    <InfoLine
      label="추천 매물"
      value={property.is_featured ? '추천 표시' : '일반 매물'}
    />
    <InfoLine
      label="배지"
      value={toTextList(property.badges).join(', ')}
    />

    <button
      type="button"
      className="primary-btn"
      style={{ marginTop: '16px' }}
      onClick={() => {
        setDaangnOpen((prev) => !prev);
        setCopyStatus('');
      }}
    >
      {daangnOpen ? '당근 광고 닫기' : '당근용 광고 만들기'}
    </button>

    {daangnOpen && (() => {
      const daangnAd = buildDaangnAd(property);

      return (
        <div
          style={{
            marginTop: '16px',
            padding: '16px',
            border: '1px solid #ead5b8',
            borderRadius: '16px',
            background: '#fffaf3'
          }}
        >
          <strong>당근 광고 제목</strong>

          <textarea
            readOnly
            value={daangnAd.title}
            rows={2}
            style={{
              width: '100%',
              boxSizing: 'border-box',
              marginTop: '8px',
              padding: '12px',
              borderRadius: '10px'
            }}
          />

          <button
            type="button"
            className="small-btn"
            onClick={async () => {
              const copied = await copyAdvertisementText(daangnAd.title);
              setCopyStatus(copied ? '제목 복사 완료' : '복사 실패');
            }}
          >
            제목 복사
          </button>

          <strong style={{ display: 'block', marginTop: '18px' }}>
            당근 광고 본문
          </strong>

          <textarea
            readOnly
            value={daangnAd.body}
            rows={22}
            style={{
              width: '100%',
              boxSizing: 'border-box',
              marginTop: '8px',
              padding: '12px',
              borderRadius: '10px',
              lineHeight: '1.6'
            }}
          />

          <div
            style={{
              display: 'flex',
              gap: '8px',
              flexWrap: 'wrap',
              marginTop: '10px'
            }}
          >
            <button
              type="button"
              className="small-btn"
              onClick={async () => {
                const copied = await copyAdvertisementText(daangnAd.body);
                setCopyStatus(copied ? '본문 복사 완료' : '복사 실패');
              }}
            >
              본문 복사
            </button>

            <button
              type="button"
              className="primary-btn"
              onClick={async () => {
                const copied = await copyAdvertisementText(
                  `${daangnAd.title}\n\n${daangnAd.body}`
                );
                setCopyStatus(
                  copied ? '제목과 본문 전체 복사 완료' : '복사 실패'
                );
              }}
            >
              전체 복사
            </button>
          </div>

          {copyStatus && (
            <p className="status-text">{copyStatus}</p>
          )}
        </div>
      );
    })()}
    <div
  style={{
    marginTop: '20px',
    paddingTop: '20px',
    borderTop: '1px solid #e5e7eb'
  }}
>
  <button
    type="button"
    className="primary-btn"
    onClick={() => {
      setDaangnHelperOpen((prev) => !prev);
      setHelperCopyStatus('');
    }}
  >
    {daangnHelperOpen
      ? '당근 등록 도우미 닫기'
      : '당근 등록 도우미'}
  </button>

  {daangnHelperOpen && (() => {
    const helper =
      buildDaangnRegistrationHelper(property);

    return (
      <div
        style={{
          marginTop: '16px',
          padding: '16px',
          border: '1px solid #f1c89a',
          borderRadius: '16px',
          background: '#fff9f2'
        }}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '10px',
            flexWrap: 'wrap'
          }}
        >
          <strong>당근 매물등록 입력값</strong>

          <button
            type="button"
            className="primary-btn"
            onClick={async () => {
              const copied =
                await copyAdvertisementText(
                  helper.copyText
                );

              setHelperCopyStatus(
                copied
                  ? '당근 등록내용 전체 복사 완료'
                  : '복사 실패'
              );
            }}
          >
            전체 복사
          </button>
        </div>

        {helper.sections.map((section) => (
          <div
            key={section.title}
            style={{
              marginTop: '16px',
              padding: '14px',
              border: '1px solid #eadfd2',
              borderRadius: '12px',
              background: '#ffffff'
            }}
          >
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: '8px',
                marginBottom: '8px'
              }}
            >
              <strong>{section.title}</strong>

              <button
                type="button"
                className="small-btn"
                onClick={async () => {
                  const sectionText = [
                    `[${section.title}]`,
                    ...section.items.map(
                      ([label, value]) =>
                        `${label}: ${value}`
                    )
                  ].join('\n');

                  const copied =
                    await copyAdvertisementText(
                      sectionText
                    );

                  setHelperCopyStatus(
                    copied
                      ? `${section.title} 복사 완료`
                      : '복사 실패'
                  );
                }}
              >
                단계 복사
              </button>
            </div>

            {section.items.map(
              ([label, value]) => (
                <div
                  key={`${section.title}-${label}`}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: '10px',
                    padding: '9px 0',
                    borderTop: '1px solid #f0f0f0'
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <strong
                      style={{
                        display: 'block',
                        fontSize: '13px'
                      }}
                    >
                      {label}
                    </strong>

                    <span
                      style={{
                        display: 'block',
                        marginTop: '3px',
                        fontSize: '14px',
                        wordBreak: 'break-word'
                      }}
                    >
                      {String(value || '확인 필요')}
                    </span>
                  </div>

                  <button
                    type="button"
                    className="small-btn"
                    onClick={async () => {
                      const copied =
                        await copyAdvertisementText(
                          String(value || '확인 필요')
                        );

                      setHelperCopyStatus(
                        copied
                          ? `${label} 복사 완료`
                          : '복사 실패'
                      );
                    }}
                  >
                    복사
                  </button>
                </div>
              )
            )}
          </div>
        ))}

        {helperCopyStatus && (
          <p className="status-text">
            {helperCopyStatus}
          </p>
        )}
      </div>
    );
  })()}
</div>
        <div
      style={{
        marginTop: '20px',
        paddingTop: '20px',
        borderTop: '1px solid #e5e7eb'
      }}
    >
      <button
        type="button"
        className="primary-btn"
        onClick={() => {
          setBlogOpen((prev) => !prev);
          setBlogCopyStatus('');
        }}
      >
        {blogOpen
          ? '네이버 블로그 광고 닫기'
          : '네이버 블로그용 만들기'}
      </button>

      {blogOpen && (() => {
        const blogAd = buildNaverBlogAd(property);
        const copyBlogPart = async (text, successMessage) => {
          if (!approveAdvertisementCopy(blogAd, setBlogCopyStatus)) return;
          const copied = await copyAdvertisementText(text);
          setBlogCopyStatus(copied ? successMessage : '복사 실패');
        };

        return (
          <div
            style={{
              marginTop: '16px',
              padding: '16px',
              border: '1px solid #b9dfc5',
              borderRadius: '16px',
              background: '#f5fff8'
            }}
          >
            <strong>네이버 블로그 제목</strong>
            {blogAd.warnings.length > 0 && (
              <p className="status-text">블로그 검증 경고: {blogAd.warnings.join(' / ')}</p>
            )}

            <textarea
              readOnly
              value={blogAd.title}
              rows={2}
              style={{
                width: '100%',
                boxSizing: 'border-box',
                marginTop: '8px',
                padding: '12px',
                borderRadius: '10px'
              }}
            />

            <button
              type="button"
              className="small-btn"
              onClick={async () => {
                await copyBlogPart(blogAd.title, '블로그 제목 복사 완료');
              }}
            >
              제목 복사
            </button>

            <strong
              style={{
                display: 'block',
                marginTop: '18px'
              }}
            >
              네이버 블로그 본문
            </strong>

            <textarea
              readOnly
              value={blogAd.body}
              rows={30}
              style={{
                width: '100%',
                boxSizing: 'border-box',
                marginTop: '8px',
                padding: '12px',
                borderRadius: '10px',
                lineHeight: '1.6'
              }}
            />

            <button
              type="button"
              className="small-btn"
              onClick={async () => {
                await copyBlogPart(blogAd.body, '블로그 본문 복사 완료');
              }}
            >
              본문 복사
            </button>

            <strong
              style={{
                display: 'block',
                marginTop: '18px'
              }}
            >
              네이버 블로그 태그
            </strong>

            <textarea
              readOnly
              value={blogAd.tags}
              rows={4}
              style={{
                width: '100%',
                boxSizing: 'border-box',
                marginTop: '8px',
                padding: '12px',
                borderRadius: '10px'
              }}
            />

            <div
              style={{
                display: 'flex',
                gap: '8px',
                flexWrap: 'wrap',
                marginTop: '10px'
              }}
            >
              <button
                type="button"
                className="small-btn"
                onClick={async () => {
                  await copyBlogPart(blogAd.tags, '블로그 태그 복사 완료');
                }}
              >
                태그 복사
              </button>

              <button
                type="button"
                className="primary-btn"
                onClick={async () => {
                  await copyBlogPart(
                    `${blogAd.title}\n\n${blogAd.body}\n\n${blogAd.tags}`,
                    '블로그 전체 원고 복사 완료'
                  );
                }}
              >
                전체 복사
              </button>

              <button
                type="button"
                className="small-btn"
                onClick={() => {
                  window.open(
                    'https://blog.naver.com/atm750',
                    '_blank',
                    'noopener,noreferrer'
                  );
                }}
              >
                네이버 블로그 열기
              </button>
            </div>

            {blogCopyStatus && (
              <p className="status-text">
                {blogCopyStatus}
              </p>
            )}
          </div>
        );
      })()}
    </div>
  </div>
)}
    </section>
  );
}

function InfoLine({ label, value, multiline = false }) {
  const text = String(value || '').trim();
  return (
    <div className={`admin-info-line ${multiline ? 'multiline' : ''}`}>
      <span>{label}</span>
      <strong>{text || '미입력'}</strong>
    </div>
  );
}

function PhotoUploader({
  photos,
  onUpload,
  onRemove,
  onMove,
  onReorder,
  showEnhanceControls = true,
  enhanceMode = 'batch',
  onChangeEnhanceMode = () => {},
  enhanceLevel = 'bright',
  photoEnhanceByUrl = {},
  onChangePhotoEnhance = () => {},
  onChangeEnhanceLevel = () => {},
}) {
  const [dragging, setDragging] = useState(false);
const [dragIndex, setDragIndex] = useState(null);
  function handleDrop(e) {
    e.preventDefault();
    setDragging(false);
    onUpload(e.dataTransfer.files);
  }

  return (
    <section className="photo-uploader field">
      {showEnhanceControls && (
      <div className="photo-enhance-panel">
        <div className="option-group-head">
          <strong>사진 보정 방식</strong>
        </div>
        <div className="photo-enhance-buttons photo-mode-buttons">
          <button
            type="button"
            className={enhanceMode === 'batch' ? 'selected' : ''}
            onClick={() => onChangeEnhanceMode('batch')}
          >
            전체 일괄보정
          </button>
          <button
            type="button"
            className={enhanceMode === 'individual' ? 'selected' : ''}
            onClick={() => onChangeEnhanceMode('individual')}
          >
            사진별 개별보정
          </button>
        </div>
        <div className="option-group-head">
          <strong>사진 보정 강도</strong>
        </div>
        <div className="photo-enhance-buttons">
          {PHOTO_ENHANCE_LEVELS.map((level) => (
            <button
              key={level.value}
              type="button"
              className={enhanceLevel === level.value ? 'selected' : ''}
              onClick={() => onChangeEnhanceLevel(level.value)}
            >
              {level.label}
            </button>
          ))}
        </div>
        <div className="photo-enhance-help">
          {PHOTO_ENHANCE_LEVELS.map((level) => (
            <span key={level.value}>
              <strong>{level.label.replace('보정 없음', '보정 없음').replace('1단 자연보정', '1단').replace('2단 밝은보정', '2단').replace('3단 강한보정', '3단')}:</strong> {level.description}
            </span>
          ))}
        </div>
      </div>
      )}
      <div
        className={`upload-dropzone ${dragging ? 'dragging' : ''}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
      >
        <strong>사진을 여기에 드래그하거나 아래 버튼으로 선택하세요.</strong>
        <p className="muted">여러 장을 한 번에 올릴 수 있습니다. 첫 번째 사진이 대표사진입니다.</p>
        <p className="muted">저장 사진은 워터마크 없이 깨끗한 공통 원본으로 보관됩니다.</p>
        <input type="file" accept="image/*" multiple onChange={(e) => { onUpload(e.target.files); e.target.value = ''; }} />
      </div>

      {photos.length > 0 && (
        <div className="upload-preview-grid">
          {photos.map((src, index) => (
<div
  key={`${src}-${index}`}
  className="upload-preview-item"
  draggable={true}
  onDragStart={(e) => {
    setDragIndex(index);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', String(index));
  }}
  onDragOver={(e) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
  }}
  onDrop={(e) => {
    e.preventDefault();

    const fromText = e.dataTransfer.getData('text/plain');
    const fromIndex = dragIndex !== null ? dragIndex : Number(fromText);

    if (Number.isNaN(fromIndex)) return;
    if (fromIndex === index) return;

    onReorder(fromIndex, index);
    setDragIndex(null);
  }}
  onDragEnd={() => setDragIndex(null)}
>
             <img src={src} alt={`업로드 사진 ${index + 1}`} draggable={false} />
             <small>{index === 0 ? '대표사진' : `${index + 1}번 사진`}</small>
              {enhanceMode === 'individual' && (
                <div className="photo-item-enhance">
                  {PHOTO_ENHANCE_LEVELS.map((level) => (
                    <button
                      key={level.value}
                      type="button"
                      className={(photoEnhanceByUrl[src] || enhanceLevel) === level.value ? 'selected' : ''}
                      onClick={() => onChangePhotoEnhance(src, level.value)}
                    >
                      {level.value === 'none' ? '보정 없음' : level.label.replace(' 자연보정', '').replace(' 밝은보정', '').replace(' 강한보정', '')}
                    </button>
                  ))}
                </div>
              )}
              <div>
                <button type="button" onClick={() => onMove(index, -1)} disabled={index === 0}>앞</button>
                <button type="button" onClick={() => onMove(index, 1)} disabled={index === photos.length - 1}>뒤</button>
                <button type="button" onClick={() => onRemove(index)}>삭제</button>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function ButtonChoiceGroup({ label, value, options, onChange }) {
  return (
    <section className="quick-choice-group">
      <div className="option-group-head">
        <strong>{label}</strong>
      </div>
      <div className="option-button-grid">
        {options.map((option) => (
          <button
            key={option}
            type="button"
            className={value === option ? 'selected' : ''}
            onClick={() => onChange(option)}
          >
            {option}
          </button>
        ))}
      </div>
    </section>
  );
}

function NumberField({ label, value, onChange, placeholder = '', suffix = '만원', disabled = false }) {
  return (
    <label className={`field quick-number-field ${disabled ? 'disabled' : ''}`}>
      <span>{label}</span>
      <input
        inputMode="numeric"
        pattern="[0-9]*"
        disabled={disabled}
        value={value || ''}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value.replace(/[^\d]/g, ''))}
      />
      {value && !disabled && <em>{value}{suffix}</em>}
    </label>
  );
}

function Field({ label, value, onChange, placeholder = '', inputMode }) {
  return (
    <label className="field">
      <span>{label}</span>
      <input inputMode={inputMode} value={value || ''} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

function BuildingUseFields({value, onChange, isLand = false}) {
  if (isLand) return <Field label="토지대장상 지목" value={value} onChange={onChange} placeholder="예: 대, 전, 답, 임야" />;
  const {main, detail} = splitBuildingUse(value);
  const options = main === '단독주택' ? ['단독주택','다중주택','다가구주택','공관'] :
    main === '공동주택' ? ['아파트','연립주택','다세대주택','기숙사'] :
    main === '업무시설' ? ['오피스텔'] : [];
  return <>
    <Field label="건축물대장상 주용도" value={main} onChange={(v) => onChange(v === main ? value : v)} placeholder="예: 단독주택, 공동주택, 업무시설" />
    {options.length > 0 && <SelectField label="건축물대장상 세부 용도" value={detail || '선택 안 함 (미확인)'} options={[...new Set(['선택 안 함 (미확인)', ...options, detail].filter(Boolean))]} onChange={v => onChange(v === '선택 안 함 (미확인)' ? main : main + '(' + v + ')')} />}
    {options.length > 0 && <p className="muted">건축물대장에서 확인된 세부 용도만 선택하세요. 광고 표시: {formatBuildingUse(value) || '미입력'}</p>}
  </>;
}
function SelectField({ label, value, onChange, options = [] }) {
  return (
    <label className="field">
      <span>{label}</span>
      <select value={value || ''} onChange={(e) => onChange(e.target.value)}>
        {options.map((option) => <option key={option} value={option}>{option}</option>)}
      </select>
    </label>
  );
}

function TextArea({ label, value, onChange, rows = 3, placeholder = '' }) {
  return (
    <label className="field">
      <span>{label}</span>
      <textarea rows={rows} value={value || ''} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

function SelectableOptionGroup({ label, value, options, onChange, placeholder = '직접 추가 입력', standardOptions = [], extraOptions = null }) {
  const [customValue, setCustomValue] = useState('');
  const selected = linesToArray(value);

  function setSelected(next) {
    onChange([...new Set(next.map((item) => String(item).trim()).filter(Boolean))].join('\n'));
  }

  function toggleOption(option) {
    if (selected.includes(option)) {
      setSelected(selected.filter((item) => item !== option));
    } else {
      setSelected([...selected.filter(v=> !(option==='가스레인지' && v==='인덕션') && !(option==='인덕션' && /가스레인지|가스렌지/.test(v))), option]);
    }
  }

  function addCustomOption() {
    const item = customValue.trim();
    if (!item) return;
    setSelected([...selected, item]);
    setCustomValue('');
  }

  return (
    <section className="selectable-option-group">
      <div className="option-group-head">
        <strong>{label}</strong>
        <span>{selected.length}개 선택</span>
      </div>
      <div className="option-button-grid">
        {standardOptions.length>0 && <div style={{gridColumn:'1/-1'}}><strong>기본 항목</strong> <span>신규 등록 자동 선택 · 예외만 변경</span></div>}
        {standardOptions.map(option=><button key={'base-'+option} type="button" className={selected.includes(option)?'selected':''} aria-pressed={selected.includes(option)} onClick={()=>toggleOption(option)}>{selected.includes(option)?'✓ ':''}{option}</button>)}
        {extraOptions && <button type="button" className={selected.includes('인덕션')?'selected':''} onClick={()=>toggleOption('인덕션')}>인덕션 (가스레인지 대체)</button>}
        {standardOptions.length>0 && <div style={{gridColumn:'1/-1'}}><strong>직접 선택할 추가 항목</strong></div>}
        {(extraOptions||options.filter(v=>!standardOptions.includes(v))).map((option) => (
          <button
            key={option}
            type="button"
            className={selected.includes(option) ? 'selected' : ''}
            aria-pressed={selected.includes(option)}
            onClick={() => toggleOption(option)}
          >
            {selected.includes(option) ? '✓ ' : ''}{option}
          </button>
        ))}
      </div>
      <div className="option-custom-row">
        <input
          value={customValue}
          onChange={(e) => setCustomValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              addCustomOption();
            }
          }}
          placeholder={placeholder}
        />
        <button type="button" onClick={addCustomOption}>추가</button>
      </div>
      {selected.length > 0 && (
        <div className="selected-option-list">
          {selected.map((item) => (
            <button key={item} type="button" onClick={() => toggleOption(item)}>
              {item} ×
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

function FloatingButtons() {
  return (
    <div className="floating-buttons consumer-only">
      <a href={`tel:${OFFICE.phone}`}>전화</a>
      <a href={`sms:${OFFICE.phone}`}>문자</a>
    </div>
  );
}

function CustomRequestSection() {
  const buyMessage = encodeURIComponent('안녕하세요. 홈페이지 보고 문의드립니다. 물건 구해주세요. 희망지역/금액/종류: ');
  const sellMessage = encodeURIComponent('안녕하세요. 홈페이지 보고 문의드립니다. 매물 팔아주세요. 매물주소/희망가격: ');

  return (
    <details
  className="custom-request-section mobile-section-accordion"
  id="custom-request"
>
  <summary className="mobile-section-summary">
    <span>매물 요청·매도 상담</span>
    <span className="mobile-section-arrow">⌄</span>
  </summary>

  <div className="mobile-section-content custom-request-content">
      <div className="custom-request-head">
        <p className="section-eyebrow">REQUEST</p>
        <h2>원하는 매물을 못 찾으셨나요?</h2>
        <p>찾는 방이나 수익형 매물이 있으면 조건을 남겨주세요. 맞는 매물을 확인해 연락드리겠습니다.</p>
      </div>
      <div className="custom-request-grid">
        <article className="custom-request-card">
          <h3>물건 구해주세요</h3>
          <p>원룸·투룸·다가구·수익형 매물 조건을 알려주세요.</p>
          <a className="custom-request-button" href={`sms:${OFFICE.phone}?body=${buyMessage}`}>조건 보내기</a>
        </article>
        <article className="custom-request-card">
          <h3>매물 팔아주세요</h3>
          <p>원룸건물·다가구·상가주택 매도 상담을 도와드립니다.</p>
          <a className="custom-request-button" href={`sms:${OFFICE.phone}?body=${sellMessage}`}>매도 상담하기</a>
        </article>
      </div>
      </div>
</details>
  );
}

function Footer() {
  return (
    <footer id="request" className="site-footer">
      <div>
        <h2>매물 접수와 상담 문의</h2>
        <p>원룸·투룸 임대, 다가구·원룸건물 매매, 수익형 부동산 투자 상담을 도와드립니다.</p>
        <nav aria-label="구미 지역 부동산 매물 안내" style={{display:'flex',flexWrap:'wrap',gap:'10px 16px',marginTop:16}}>
          <a href="/gumi-one-room">구미원룸 월세</a>
          <a href="/jinpyeong-mini-two-room">진평동 미니투룸</a>
          <a href="/gumi-two-room">구미 투룸 월세</a>
          <a href="/gumi-rental-building-sale">구미 원룸건물·다가구 매매</a>
          <a href="/inui-one-room">인의동 원룸</a>
          <a href="/jinpyeong-one-room">진평동 원룸</a>
          <a href="/gupyeong-one-room">구평동 원룸</a>
          <a href="/okgye-one-room">옥계동 원룸</a>
          <a href="/sandong-one-room">산동 원룸</a>
          <a href="/okgye-mini-two-room">옥계 미니투룸</a>
          <a href="/imsu-two-room">임수동 투룸</a>
          <a href="/sandong-two-room">산동 투룸</a>
          <a href="https://blog.naver.com/atm750" target="_blank" rel="noopener noreferrer">칸공인중개사 네이버 블로그</a>
        </nav>
      </div>
      <div className="footer-info">
        <p>{OFFICE.name}</p>
        <p>{OFFICE.address}</p>
        <p>대표공인중개사 {OFFICE.broker} · 등록번호 {OFFICE.regNo}</p>
        <p>{OFFICE.phone} / {OFFICE.tel}</p>
      </div>
    </footer>
  );
}

createRoot(document.getElementById('root')).render(<App />);

