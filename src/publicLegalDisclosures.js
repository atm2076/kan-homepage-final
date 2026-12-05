// Public disclosures: only recorded facts, never registration suggestions.
const clean = value => String(value ?? '').trim();
const known = value => {
  const t = clean(value);
  return t && !/확인\s*필요|계약\s*전\s*확인|미확인|미입력|확인중|미정|^[-–]$/u.test(t) ? t : '';
};
const first = (...values) => values.map(known).find(Boolean) || '';
const useParents = {'다가구주택':'단독주택','다중주택':'단독주택','공관':'단독주택','아파트':'공동주택','연립주택':'공동주택','다세대주택':'공동주택','기숙사':'공동주택','오피스텔':'업무시설'};
export function splitBuildingUse(value) {
  const raw = clean(value);
  const match = raw.match(/^(단독주택|공동주택|업무시설)\s*\(([^()]+)\)$/u);
  if (match) return {main:match[1],detail:match[2].trim()};
  if (Object.prototype.hasOwnProperty.call(useParents,raw)) return {main:useParents[raw],detail:raw};
  return {main:raw,detail:''};
}
export function formatBuildingUse(value) {
  const {main,detail} = splitBuildingUse(value);
  return detail ? main+'('+detail+')' : main;
}
const area = value => {
  const t = known(value);
  const match = t.match(/^(약\s*)?(\d[\d,]*(?:\.\d+)?)\s*(?:㎡|m²|m2|제곱미터)?$/iu);
  return match && Number(match[2].replaceAll(',','')) > 0 ? (match[1] ? '약 ' : '') + match[2] + '㎡' : '';
};
const money = value => {
  const t = known(value);
  if (/^\d[\d,]*(?:\.\d+)?$/u.test(t)) return t + '만원';
  return /\d/u.test(t) && /억|만\s*원|원/u.test(t) ? t : '';
};
const list = (...values) => [...new Set(values.flatMap(v => Array.isArray(v) ? v : clean(v).split(/[\n,]+/u)).map(clean).filter(Boolean))];
// Normalize only existing facts. Never invent a missing area or compass direction.
// Recover facts from explicit labels in the same property's saved text.
function recordedLabel(p, labels) {
  const values = [];
  for (const source of [p.legal_notice,p.description,p.summary]) {
    for (const line of clean(source).split(/\r?\n/u)) {
      const match = line.replace(/^\s*(?:[-•●▪*]\s*)?/u, '').replace(/\*\*/gu, '').match(/^\s*([^:：]+)\s*[:：]\s*(.+?)\s*$/u);
      if (match && labels.includes(match[1].trim()) && known(match[2])) values.push(known(match[2]));
    }
  }
  const unique = [...new Set(values)];
  return unique.length === 1 ? unique[0] : '';
}
export function recoverRentalFacts(p = {}) {
  const result = {...p};
  if (!/월세|전세|임대|단기|반전세/u.test(clean(p.trade_type) || clean(p.category))) return result;
  const fill = (key, labels, validate = v=>v) => {
    if (known(result[key])) return;
    const value = recordedLabel(p,labels);
    if (value && validate(value)) result[key]=value;
  };
  // Prefer valid stored measurements, then explicit exclusive-area labels from this listing.
  const savedArea = area(result.exclusive_area) || area(result.area);
  const recoveredArea = area(recordedLabel(p,['전용면적','전유면적','전용면적(㎡)','전용면적 (㎡)']));
  if (savedArea || recoveredArea) result.area = savedArea || recoveredArea;
  const directionPattern = /^(?:남동향|남서향|북동향|북서향|동향|서향|남향|북향)(?:\s*[/,(]?\s*(?:방|거실|안방|침실|주실|주출입구|주된 출입구)\s*기준\s*\)?)?$/u;
  const savedDirection = known(result.direction);
  const recoveredDirection = recordedLabel(p,['방향','주실 방향','주실방향']);
  if (!directionPattern.test(savedDirection) && directionPattern.test(recoveredDirection)) result.direction = recoveredDirection;
  if (!first(result.direction_basis,result.direction_base,result.direction_standard)) {
    const recordedBasis = recordedLabel(p,['방향 기준','방향기준','방향 기준점']);
    if (/^(?:방|거실|안방|침실|주실|주출입구|주된 출입구)\s*기준$/u.test(recordedBasis)) result.direction_basis = recordedBasis;
  }
  fill('main_use',['주용도','건축물 용도','중개대상물 종류'],v=>/^(?:단독주택|다가구주택|다중주택|공동주택|다세대주택|연립주택|아파트|오피스텔|업무시설|제[12]종 근린생활시설|근린생활시설|공장|창고시설|판매시설)(?:\s*\([^)]+\))?$/u.test(v));
  fill('approval_date',['사용승인일'],v=>/^\d{4}[-./년]\s*\d{1,2}[-./월]\s*\d{1,2}/u.test(v));
  fill('move_in',['입주가능일','입주 가능일']);
  fill('parking',['총주차대수','총 주차대수'],v=>/^(?:총\s*)?\d+\s*대$/u.test(v));
  if (known(result.parking) && /^\d+\s*대$/u.test(result.parking) && !known(p.parking)) result.parking='총 '+result.parking;
  fill('room_bath',['방/욕실','방 / 욕실','방/화장실'],v=>/\d+.*\/.*\d+/u.test(v));
  fill('maintenance_fee',['관리비'],v=>/^\s*(?:월\s*)?\d[\d,]*(?:\.\d+)?\s*(?:만원|원)(?:\s*(?:별도|포함))?$/u.test(v)||/^(?:없음|미부과)$/u.test(v));
  if (!known(result.maintenance_includes)) {
    const includes=recordedLabel(p,['관리비 포함 항목','관리비 세부내역','관리비 세부 내역']);
    if (includes) result.maintenance_includes=includes;
  }
  if (!known(result.floor_info)) {
    const current=recordedLabel(p,['해당 층','해당층','층수']);
    if (/^(?:지하\s*)?\d+\s*층$/u.test(current)) result.floor_info=current;
  }
  if (!known(result.total_floor_info)) {
    const total=recordedLabel(p,['총층수','총 층수']);
    if (/^(?:총\s*|지상\s*)?\d+\s*층$/u.test(total)) result.total_floor_info=total;
  }
  return result;
}
export function normalizeRecordedDirection(p = {}) {
  const raw = known(p.direction);
  if (!/^(?:남동향|남서향|북동향|북서향|동향|서향|남향|북향)$/u.test(raw)) return /^(?:남동향|남서향|북동향|북서향|동향|서향|남향|북향)\s*[/,(]?\s*.*?기준\s*\)?$/u.test(raw) ? raw : '';
  const basis = first(p.direction_basis,p.direction_base,p.direction_standard);
  if (basis) return raw+' / '+basis;
  const roomRental = /^(원룸|미니투룸|미투|투룸)(?:\s+(?:월세|전세|반전세|임대|단기임대|단기))?$/u.test(clean(p.category))
    && !clean(p.trade_type).includes('매매')
    && (!known(p.main_use) || /단독주택|다가구주택|다중주택/u.test(clean(p.main_use)));
  return roomRental ? raw+' / 방 기준' : raw;
}
export function normalizeRecordedArea(p = {}) {
  return area(p.exclusive_area)||area(p.area);
}
export function normalizeMaintenanceText(value) {
  return clean(value).replace(/^(?:관리비\s*)+/u,'관리비 ').replace(/(?:별도\s*){2,}/gu,'별도 ').trim();
}
export function canDisplayPublicAd(p = {}) {
  return publicLegalDisclosures(p).missing.length === 0;
}
// Existing columns shared by public homepage and SEO routes.
export const PUBLIC_AD_FACT_COLUMNS = 'category,trade_type,owner_unit,address,deposit,rent,sale_price,area,land_area,main_use,floor_info,total_floor_info,floor_count,room_bath,parking,direction,move_in,approval_date,maintenance_fee,maintenance_includes,legal_notice,description,summary';
const landKinds = /^(전|답|과수원|목장용지|임야|광천지|염전|대|대지|공장용지|학교용지|주차장|주유소용지|창고용지|도로|철도용지|제방|하천|구거|유지|양어장|수도용지|공원|체육용지|유원지|종교용지|사적지|묘지|잡종지)$/u;
const office = [
  ['중개사무소 명칭','칸공인중개사사무소'],
  ['중개사무소 소재지','경상북도 구미시 인의동 991-4번지 4층'],
  ['개업공인중개사 성명','정점식'],
  ['등록번호','제47190-2023-00014'],
  ['연락처','010-5323-3883 / 054-474-0367']
];
// Special display convention requested by the owner following local official guidance.
export function isMultiFamilyBuildingSale(p = {}) {
  const category=clean(p.category).replace(/\s+/gu,'');
  const use=clean(p.main_use);
  const sale=clean(p.trade_type)==='매매'||category.includes('매매');
  return sale && /다가구|원룸건물|건물매매/u.test(category) &&
    (/다가구주택/u.test(use)||(!use||use==='단독주택')&&/다가구|원룸건물/u.test(category));
}
export function isOwnerlessMultiFamilySale(p = {}) {
  return isMultiFamilyBuildingSale(p) && /^(?:주인세대\s*)?(?:없음|없다|무|0)$/u.test(clean(p.owner_unit));
}
export function publicLegalDisclosures(p = {}) {
  p = recoverRentalFacts(p);
  const rows = [], missing = [];
  const add = (label,value,required=true) => {
    const t = known(value);
    if (!t && required) missing.push(label);
    if (t || required) rows.push([label,t || '확인 필요']);
  };
  const category = clean(p.category);
  const use = first(p.main_use);
  const trade = known(p.trade_type);
  const isSale = trade === '매매' || category.includes('매매');
  const isLand = /^(?:토지|임야|농지|전답|대지)(?:\s|매매|임대|$)/u.test(category) || landKinds.test(use);
  const nonHousing = /근린생활시설|판매시설|공장|창고시설|업무시설|상가|사무소|숙박시설/u.test(use) && !/오피스텔|주택|기숙사|고시원/u.test(use);
  const note = clean(p.legal_notice);
  const landKind = first(p.land_category,p.land_type,p.jimok,landKinds.test(use) ? use : '',note.match(/(?:^|\n)\s*지목\s*[:：]\s*([^\n,]+)/u)?.[1]);
  let kind = isLand ? (landKinds.test(landKind) ? landKind : '') : formatBuildingUse(use);
  if (!isLand && kind) for (const flag of ['위반건축물','미등기건물']) {
    if (note.split(/[\n,]/u).some(v => [flag,flag+': 해당',flag+': 있음',flag+': 예'].includes(v.trim())) && !kind.includes(flag)) kind += ' / ' + flag;
  }
  add('중개대상물 종류',kind);
  add('거래형태',trade);
  add('소재지',p.address);
  const sale = money(first(p.sale_price,p.deposit));
  const deposit = money(p.deposit), rent = money(p.rent);
  const price = isSale ? (sale ? '매매가 '+sale : '') : trade === '전세' ? (deposit ? '보증금 '+deposit : '') : (deposit && rent ? '보증금 '+deposit+' / 월세 '+rent : '');
  add('거래가격',price);
  if (isLand) {
    add('면적',area(p.land_area)||area(p.area));
  } else {
    add('전용면적',area(p.exclusive_area)||area(p.area));
    const floorText = clean(p.floor_info);
    const floorParts = floorText.split('/').map(clean);
    const floor = first(p.current_floor,p.currentFloor,floorParts.find(v=>/^(?:지하\s*)?\d+\s*층$/u.test(v)),floorParts.find(v=>/^(저층|중층|고층)$/u.test(v)));
    const total = first(p.total_floor_info,p.total_floors,p.floor_count,floorParts.find(v=>/^(?:총|지상)\s*\d+\s*층/u.test(v)),floorParts.filter(v=>/^\d+\s*층$/u.test(v))[1]);
    const fmtFloor = v => /^\d+$/u.test(v) ? v+'층' : v;
    add('해당 층',fmtFloor(floor),!(use==='단독주택'&&/^(단독주택|주택)(?:\s|매매|$)/u.test(category)));
    add('총층수',fmtFloor(total).replace(/^총\s*/u,''));
    const rb = clean(p.room_bath);
    const pair = rb.match(/^(?:방\s*)?(\d+)\s*(?:개)?\s*\/\s*(?:욕실|화장실)?\s*(\d+)/u);
    const rooms = first(p.rooms,p.room,rb.match(/방\s*(\d+)/u)?.[1],pair?.[1]);
    const baths = first(p.bathrooms,p.bathroom,p.toilets,p.toilet_count,rb.match(/(?:욕실|화장실)\s*(\d+)/u)?.[1],pair?.[2]);
    add('방 수',/^\d+$/u.test(rooms)?rooms+'개':'',!nonHousing);
    add(nonHousing?'화장실 수':'욕실 수',/^\d+$/u.test(baths)?baths+'개':'');
    const pk = clean(p.parking);
    const all = pk.match(/(?:^|\/\s*)총\s*(\d+)\s*대/u)?.[1];
    const per = pk.match(/(?:세대|호실)\s*당\s*(\d+(?:\.\d+)?)\s*대/u)?.[1];
    add('주차대수',[all !== undefined ? '총 '+all+'대':'',per !== undefined ? '세대당 '+per+'대':''].filter(Boolean).join(' / '));
    const dir = normalizeRecordedDirection(p).match(/^(동향|서향|남향|북향|남동향|남서향|북동향|북서향)(?:\s*[/,(]?\s*(.*?기준)\s*\)?)?$/u);
    const basis = first(p.direction_basis,p.direction_base,p.direction_standard,dir?.[2]);
    const validBasis = nonHousing ? /^(주출입구|주된 출입구|주 출입구)\s*기준$/u : /^(방|주실|거실|안방|침실)\s*기준$/u;
    const ownerless=isOwnerlessMultiFamilySale(p);
    const basisValid=ownerless ? /^(주출입구|주된 출입구|주 출입구)\s*기준$/u.test(basis) : validBasis.test(basis);
    add('방향',dir&&basisValid?dir[1]+'('+basis+(ownerless?' · 주인세대 없음':'')+')':'');
    add('입주가능일',p.move_in||p.move_in_date);
    const date = known(p.approval_date);
    const dm = date.match(/^(\d{4})[-./년]\s*(\d{1,2})[-./월]\s*(\d{1,2})/u);
    add('사용승인일',dm ? dm[1]+'년 '+Number(dm[2])+'월 '+Number(dm[3])+'일':date);
    const rawFee = known(normalizeMaintenanceText(p.maintenance_fee));
    const fee = /^(\d+(?:\.\d+)?)$/u.test(rawFee) ? '월 '+rawFee+'만원' : rawFee.replace(/^관리비\s*/u,'').replace(/\s*\(포함\s*항목\s*:[\s\S]*$/u,'').trim();
    const feeValid = /없음|미부과/u.test(fee) || /\d/u.test(fee) && /만원|원/u.test(fee);
    add('관리비',feeValid ? (/없음|미부과|월/u.test(fee)?fee:'월 '+fee):'',!nonHousing);
    const includes = list(p.maintenance_includes,rawFee.match(/포함\s*항목\s*:\s*([^)]*)/u)?.[1]);
    const undisclosed = includes.filter(v=>/임대인\s*세부내역\s*미제공/u.test(v));
    const knownItems = includes.filter(v=>!undisclosed.includes(v));
    add('관리비 포함 항목',knownItems.join(', '),false);
    const amountMatch = fee.replaceAll(',','').match(/(\d+(?:\.\d+)?)\s*(만원|원)/u);
    const amount = amountMatch?Number(amountMatch[1])/(amountMatch[2]==='원'?10000:1):0;
    const amounts = knownItems.map(v=>{const m=v.replaceAll(',','').match(/(\d+(?:\.\d+)?)\s*(만원|원)/u);return m?Number(m[1])/(m[2]==='원'?10000:1):null;});
    const sum = amounts.reduce((s,v)=>s+(v??0),0);
    if (amount>=10 && !/변동|실비|평균/u.test(fee)) {
      const complete=knownItems.length>0 && amounts.every(v=>v!==null) && Math.abs(sum-amount)<0.001;
      const exception=undisclosed.length>0 && sum<=amount+0.001;
      const detail=[...knownItems.filter((v,i)=>amounts[i]!==null),...undisclosed].join(', ');
      if (complete||exception) add('관리비 세부내역',detail);
      else {rows.push(['관리비 세부내역',detail?detail+' / 나머지 확인 필요':'확인 필요']);missing.push('관리비 세부내역');}
    }
  }
  rows.push(...office);
  return {rows,missing};
}
