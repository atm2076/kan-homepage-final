// AI 상담은 공개 매물에 등록된 사실만 고객에게 설명합니다.
export function extractListingNumbers(message) {
  const matches = [...String(message || '').matchAll(/(?:매물\s*번호\s*[:：]?\s*(\d{3,7})|(\d{3,7})\s*번)/gu)];
  return [...new Set(matches.map((match) => Number(match[1] || match[2])).filter(Number.isFinite))].slice(0, 2);
}

function shown(value) {
  const text = String(value ?? '').trim();
  return text || '확인 필요';
}

function amount(value) {
  const text = String(value ?? '').replaceAll(',', '').trim();
  if (!text || /미정|협의|확인|문의|없음/u.test(text)) return null;
  const match = text.match(/\d+(?:\.\d+)?/u);
  if (!match) return null;
  const number = Number(match[0]);
  return /원/u.test(text) && !/만원|만\s*원/u.test(text) ? number / 10000 : number;
}

export function monthlyTotal(property) {
  if (['매매', '전세'].includes(property?.tradeType)) return null;
  const rent = amount(property?.rent);
  const management = amount(property?.maintenanceFee);
  return rent == null || management == null ? null : rent + management;
}

function priceSummary(property) {
  if (property.tradeType === '매매') return `매매가 ${shown(property.salePrice)}`;
  if (property.tradeType === '전세') return `전세보증금 ${shown(property.deposit)} / 관리비 ${shown(property.maintenanceFee)}`;
  return `보증금 ${shown(property.deposit)} / 월세 ${shown(property.rent)} / 관리비 ${shown(property.maintenanceFee)}`;
}

function known(value) {
  return Boolean(String(value ?? '').trim()) && !/^(?:확인\s*필요|미정|미등록|문의|정보\s*없음|-)$/u.test(String(value).trim());
}

function registeredItems(value) {
  const items = Array.isArray(value) ? value : String(value || '').split(/[,\n]+/u);
  return [...new Set(items.filter((item) => typeof item === 'string').map((item) => item.trim()).filter((item) => known(item) && !/확인\s*필요|미등록/u.test(item)))];
}

function priceDiscrepancy(property) {
  const title = String(property.title || '').match(/(\d[\d,]*)\s*\/\s*(\d[\d,]*)/u);
  if (!title || ['매매', '전세'].includes(property.tradeType)) return '';
  const deposit = amount(property.deposit);
  const rent = amount(property.rent);
  if (deposit == null || rent == null) return '';
  return Number(title[1].replaceAll(',', '')) !== deposit || Number(title[2].replaceAll(',', '')) !== rent
    ? '매물 제목과 등록 금액이 서로 달라 보증금·월세는 담당자에게 재확인해 주세요.'
    : '';
}

function basics(property) {
  return [
    `매물번호 ${shown(property.listingNumber)} · ${shown(property.title)}`,
    `소재지: ${shown(property.address)}`,
    priceSummary(property),
    `면적: ${shown(property.area)} · 층수: ${shown(property.floorInfo)}`,
    `입주: ${shown(property.moveIn)} · 주차: ${shown(property.parking)}`
  ];
}

export function describeProperty(property, question = '') {
  if (!property) return '먼저 상담할 매물을 선택하거나 매물번호를 알려주세요.';
  const text = String(question || '');
  const name = `매물번호 ${shown(property.listingNumber)}`;
  const total = monthlyTotal(property);
  const feature = [property.summary, property.description].map((x) => String(x || '').trim()).filter(Boolean);
  const registered = feature.length ? feature.join(' / ').slice(0, 420) : '등록된 상세 설명이 없습니다.';
  const link = property.detailUrl ? `\n매물 상세보기: ${property.detailUrl}` : '';
  const options = registeredItems(property.convenience);
  const included = registeredItems(property.maintenanceIncludes);
  const priceWarning = priceDiscrepancy(property);
  const assessment = /장점|좋은\s*점|좋은|좋아|좋나|좋을|어때|어떻|괜찮|특징|추천|어떤.*방|평가|소개|설명/u.test(text);
  if (/사진/u.test(text)) {
    const count = Array.isArray(property.photoUrls) ? property.photoUrls.length : 0;
    return `${name}: 등록된 사진 ${count}장입니다. ${count ? '사진은 매물 상세페이지에서 확인하실 수 있습니다.' : '현재 사진 준비 중입니다.'}${link}`;
  }
  if (/계약|유리|비용|관리비|월세|보증금|절약|가격|매매가|전세금/u.test(text) && !assessment && !/단점|주의|불리|문제|위험/u.test(text)) {
    return [
      `${name}의 계약 전 확인사항을 공개 정보 기준으로 안내드립니다.`,
      priceSummary(property),
      ['매매', '전세'].includes(property.tradeType) ? '' : total == null ? '월 고정비 합계는 금액을 확인한 후 계산할 수 있습니다.' : `월세와 관리비 합계: 월 ${total.toLocaleString('ko-KR')}만원 (별도 공과금 제외)`,
      included.length ? `등록된 관리비 포함 항목: ${included.join(', ')}` : '',
      priceWarning,
      `입주 가능 시점: ${shown(property.moveIn)}`,
      '실제 계약 전 관리비 포함 항목, 공과금, 보증금 반환 조건, 등기사항과 계약 내용을 확인해야 합니다.',
      '계약상 유리한 조건이 있는지는 다른 후보와 비교한 후 판단할 수 있습니다.'
    ].filter(Boolean).join('\n') + link;
  }
  if (/단점|주의|불리|문제|위험/u.test(text)) {
    return [
      `${name}의 주의사항입니다. 확인되지 않은 단점은 추측하지 않겠습니다.`,
      `공개 정보: ${priceSummary(property)}`,
      priceWarning,
      `주차: ${shown(property.parking)} · 입주: ${shown(property.moveIn)}`,
      '현장 채광·소음·실제 주차 가능 여부, 관리비 포함 항목, 등기사항은 별도 확인이 필요합니다.'
    ].filter(Boolean).join('\n') + link;
  }
  if (assessment) {
    const facts = [];
    if (known(property.moveIn)) facts.push(`입주: ${property.moveIn}으로 등록되어 있습니다.`);
    if (options.length) facts.push(`생활 옵션: ${options.slice(0, 10).join(', ')} 등이 등록되어 있어 준비할 물품을 비교하기 좋습니다.`);
    if (included.length) facts.push(`관리비 포함 항목: ${included.join(', ')}.`);
    if (known(property.direction)) facts.push(`방향: ${property.direction}으로 등록되어 있습니다. 실제 채광은 방문 시 확인해 보세요.`);
    if (known(property.area)) facts.push(`면적: ${property.area}${known(property.roomBath) ? ` · ${property.roomBath}` : ''}.`);
    if (known(property.parking)) facts.push(`주차: ${property.parking}.`);
    if (known(property.floorInfo)) facts.push(`층수: ${property.floorInfo}.`);
    if (total != null) facts.push(`월세와 관리비 합계는 월 ${total.toLocaleString('ko-KR')}만원입니다(별도 공과금 제외).`);
    if (feature.length) facts.push(`등록된 특징: ${registered}`);
    return [
      `${name}의 등록 정보를 기준으로 살펴보면 다음과 같습니다.`,
      ...facts.map((fact, i) => `${i + 1}. ${fact}`),
      !facts.length ? '구체적인 장점은 등록 정보가 부족해 현장 확인이 필요합니다.' : '',
      priceWarning,
      '실제 방 상태와 공실 여부는 방문 전에 확인해 주세요.'
    ].filter(Boolean).join('\n') + link;
  }
  if (/옵션|가전|냉장고|세탁기|에어컨|가스레인지|인터넷|유선방송|침대|옷장|엘리베이터/u.test(text)) {
    return [
      `${name}의 등록 옵션입니다.`,
      options.length ? options.join(', ') : '등록된 옵션 정보가 없어 확인이 필요합니다.',
      known(property.elevator) ? `엘리베이터: ${property.elevator}` : '',
      '등록되지 않은 옵션의 제공 여부는 담당자에게 확인해 주세요.'
    ].filter(Boolean).join('\n') + link;
  }
  return [...basics(property), `등록된 특징: ${registered}`, priceWarning, '등록 정보는 변경될 수 있으므로 방문 및 계약 전에 재확인이 필요합니다.'].filter(Boolean).join('\n') + link;
}

export function compareProperties(first, second) {
  if (!first || !second) return '비교할 공개 매물 두 개를 확인하지 못했습니다. 예: 3897번과 3891번을 비교해 줘.';
  const firstTotal = monthlyTotal(first);
  const secondTotal = monthlyTotal(second);
  return [
    `매물번호 ${shown(first.listingNumber)}번과 ${shown(second.listingNumber)}번 비교 (등록 정보 기준)`,
    `① ${basics(first).join(' | ')}`,
    `② ${basics(second).join(' | ')}`,
    firstTotal == null || secondTotal == null
      ? '월세·관리비 총액은 등록 금액 확인 후 비교할 수 있습니다.'
      : `월세+관리비: ${shown(first.listingNumber)}번 ${firstTotal.toLocaleString('ko-KR')}만원 / ${shown(second.listingNumber)}번 ${secondTotal.toLocaleString('ko-KR')}만원 (공과금 별도)`,
    '옵션·채광·소음·관리비 포함 항목 등 확인되지 않은 조건은 현장에서 비교해야 합니다.',
    first.detailUrl ? `${shown(first.listingNumber)}번 상세: ${first.detailUrl}` : '',
    second.detailUrl ? `${shown(second.listingNumber)}번 상세: ${second.detailUrl}` : ''
  ].filter(Boolean).join('\n');
}

export function isPropertyQuestion(message) {
  return /장점|단점|특징|비교|차이|좋은\s*점|좋아|좋나|좋을|어때|어떻|괜찮|평가|왜\s*좋|어떤\s*방|계약.*유리|유리.*계약|계약하면|주의|옵션|가전|냉장고|세탁기|에어컨|가스레인지|인터넷|침대|옷장|엘리베이터|사진|면적|층수|방향|채광|관리비|월세|보증금|매매가|가격|입주.*가능|주차|소개|설명/u.test(String(message || ''));
}

// 명시적인 검색 요청과 현재 매물 질문을 구분합니다. 띄어쓰기 없는 한국어도 처리합니다.
export function shouldDescribeProperty(message, { hasSelectedProperty = false, mentionsSearchTarget = false, hasListingNumbers = false } = {}) {
  const text = String(message || '').trim();
  const referencesCurrent = /(?:이|지금|현재|해당|보고\s*있는|선택한)\s*(?:매물|방|집|원룸|미니투룸|투룸|물건)/u.test(text);
  if (hasListingNumbers) return true;
  if (/다른\s*(?:방|집|매물)|(?:말고|보다).*?(?:방|집|매물|싼|저렴|추천|찾아)|더\s*(?:싼|저렴|넓은|좋은)|조건.*(?:매물|방).*찾아/u.test(text)) return false;
  // 방문 신청 등은 기존 방보기 절차에서 처리합니다.
  if (/방\s*보기|보러\s*가|예약|방문\s*(?:신청|예약|하고\s*싶)/u.test(text)) return false;
  if (/보고\s*싶/u.test(text) && !/사진/u.test(text)) return false;
  if (!referencesCurrent && /추천|찾아|보여\s*줘|있어\s*요|있나/u.test(text) && !/사진/u.test(text)) return false;
  if (!referencesCurrent && /(?:월세|보증금|관리비)\s*(?:는|은|이|가)?\s*(?:최대|약)?\s*\d/u.test(text) && !/어때|어떻|괜찮|좋은|장점|왜/u.test(text)) return false;
  if (mentionsSearchTarget && !referencesCurrent) return false;
  if (referencesCurrent && hasSelectedProperty && /추천|어때|어떻|괜찮|좋|설명|소개|\?$/u.test(text)) return true;
  return isPropertyQuestion(text) && (hasSelectedProperty || !mentionsSearchTarget);
}
