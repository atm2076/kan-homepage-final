const SENSITIVE_LINE = /(전화|연락처|휴대폰|핸드폰|비밀번호|비번|패스워드|중개업소|부동산|담당자|소장|대표자|owner[_\s-]?phone|entrance[_\s-]?password)/iu;
const PHONE_PATTERN = /(?:\+?82[-\s]?)?0(?:10|11|16|17|18|19|2|[3-6][1-5])[-.\s]?\d{3,4}[-.\s]?\d{4}/gu;

const FIELD_ALIASES = {
  address: ['주소', '소재지', '위치'],
  unit: ['호실', '호수', '방호수', 'room'],
  propertyType: ['매물종류', '방종류', '구조', '타입'],
  deposit: ['보증금'],
  rent: ['월세'],
  managementFee: ['관리비'],
  registeredAt: ['등록일', '원본등록일', '작성일'],
  sourceIntSeq: ['intseq', '게시번호', '매물번호', '원본번호']
};

function normalizeWhitespace(value) {
  return String(value ?? '').replace(/\s+/gu, ' ').trim();
}

export function sanitizeGumiVacancyText(value) {
  return String(value ?? '')
    .split(/\r?\n/u)
    .filter((line) => !SENSITIVE_LINE.test(line))
    .map((line) => line.replace(PHONE_PATTERN, '').trimEnd())
    .join('\n');
}

export function normalizeGumiAddress(value) {
  return normalizeWhitespace(value)
    .replace(/^(대한민국\s*)?(경상북도|경북)\s*/u, '')
    .replace(/^구미시\s*/u, '')
    .replace(/[()\[\],]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .toLowerCase();
}

export function normalizeGumiUnit(value) {
  const raw = normalizeWhitespace(value).replace(/[()\[\]]/gu, '');
  if (!raw || /미상|없음|확인|문의|불명|미정/iu.test(raw)) return null;
  const match = raw.match(/(?:^|\s|층)(\d{1,5})\s*호?(?:\s|$)/u) || raw.match(/^(\d{1,5})\s*호?$/u);
  return match ? String(Number(match[1])) : null;
}

export function normalizeGumiPropertyType(value) {
  const text = normalizeWhitespace(value).replace(/\s+/gu, '');
  if (/쓰리룸|스리룸|삼룸|3룸|포룸|4룸/u.test(text)) return '쓰리룸 이상';
  if (/주인세대/u.test(text)) return '주인세대';
  if (/미니?투룸|미투/u.test(text)) return '미니투룸';
  if (/투룸/u.test(text)) return '투룸';
  if (/원룸/u.test(text)) return '원룸';
  return null;
}

export function parseGumiMoney(value) {
  const text = normalizeWhitespace(value).replace(/,/gu, '');
  if (/없음|무료/iu.test(text)) return 0;
  if (!text || /문의|협의|미정/iu.test(text)) return null;
  const match = text.match(/-?\d+(?:\.\d+)?/u);
  return match ? Number(match[0]) : null;
}

function normalizeDate(value) {
  const text = normalizeWhitespace(value);
  const match = text.match(/\b(\d{2}|20\d{2})[.\-/년\s]+(\d{1,2})[.\-/월\s]+(\d{1,2})\b/u);
  if (!match) return null;
  const rawYear = Number(match[1]);
  const year = match[1].length === 2 ? 2000 + rawYear : rawYear;
  const month = String(Number(match[2])).padStart(2, "0");
  const day = String(Number(match[3])).padStart(2, "0");
  const date = `${year}-${month}-${day}`;
  const parsed = new Date(date + 'T00:00:00Z');
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0,10) === date ? date : null;
}

function readLabel(block, aliases) {
  for (const alias of aliases) {
    const escaped = alias.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
    const match = block.match(new RegExp(`(?:^|\\n)\\s*(?:[-*#>]\\s*)?${escaped}\\s*[:：=|-]\\s*([^\\n]+)`, 'iu'));
    if (match) return normalizeWhitespace(match[1]);
  }
  return '';
}

function splitRecords(sanitized) {
  const lines = sanitized.split(/\r?\n/u);
  const blocks = [];
  let current = [];

  const startsStructuredRecord = (line) =>
    /^\s*(?:#{1,6}\s+|[-=]{3,}\s*$)/u.test(line);

  const startsRawRecord = (line) =>
    /^\s*(?:월세|전세|매매)\s+(?:(?:경상북도|경북)\s+)?(?:구미시|칠곡군)\s+/u.test(line);

  const hasIdentityMarker = (items) =>
    /(?:intseq|게시번호|매물번호|원본번호)\s*[:：=|-]/iu.test(items.join('\n'));

  for (const line of lines) {
    if (
      startsRawRecord(line) &&
      current.some((item) => item.trim())
    ) {
      blocks.push(current.join('\n'));
      current = [];
    } else if (
      startsStructuredRecord(line) &&
      current.some((item) => item.trim()) &&
      hasIdentityMarker(current)
    ) {
      blocks.push(current.join('\n'));
      current = [];
    }

    current.push(line);

    if (
      !line.trim() &&
      hasIdentityMarker(current) &&
      current.filter((item) => item.trim()).length >= 4
    ) {
      blocks.push(current.join('\n'));
      current = [];
    }
  }

  if (current.some((item) => item.trim())) {
    blocks.push(current.join('\n'));
  }

  return blocks.filter((block) => block.trim());
}

// The copied vacancy table has a fixed set of tab-separated columns and a
// terminal registration date. Parse each row independently; never scan notes,
// contact numbers, door codes or a neighboring row for monetary fields.
const TABLE_DATE = /(?:^|\t)[ \t]*(\d{2}-\d{2}-\d{2}|20\d{2}-\d{2}-\d{2})[ \t]*(?=\r?$)/gmu;
const TRADE_CELL = /^(?:(?:월세|전세|반전세|매매)(?:[ /,]+(?:월세|전세|반전세|매매))*)$/u;
const ADDRESS_CELL = /^(?:(?:경상북도|경북)\s+)?(?:구미시|칠곡군)\s+[가-힣0-9·.\s()-]+?\s+\d+(?:-\d+)?(?:\s*\([가-힣]+\))?$/u;
const TABLE_TYPE = /^(?:원룸|미투|미니투룸|투룸|주인세대|쓰리룸|스리룸|삼룸|3룸|포룸|4룸|쓰리룸 이상)$/u;
const PRICE_PAIR = /^([\d,]+(?:\.\d+)?)\s*\/\s*([\d,]+(?:\.\d+)?)$/u;

function parseTable(input) {
  const raw = String(input ?? '');
  if (!raw.includes('\t')) return null;
  const dates = Array.from(raw.matchAll(TABLE_DATE));
  if (!dates.length) return null;
  let offset = 0;
  let tableRows = 0;
  const records = dates.map((date, index) => {
    const chunk = raw.slice(offset, date.index);
    offset = date.index + date[0].length;
    const candidates = chunk.split(/\r?\n/u).map(line => line.split('\t').map(v => v.trim())).filter(cells => cells.length >= 5);
    const row = candidates.find(cells => cells.some((v, i) => TRADE_CELL.test(v) && cells.length >= i + 6))
      || candidates.find(cells => cells.some((v,i) => ADDRESS_CELL.test(v) && cells.length >= i + 5));
    if (row) tableRows++;
    const t = row?.findIndex(v => TRADE_CELL.test(v)) ?? -1;
    const a = t >= 0 ? t + 1 : row?.findIndex(v => ADDRESS_CELL.test(v)) ?? -1;
    const tx = t >= 0 ? row[t].split(/[ /,]+/u) : [];
    const rawAddress = a >= 0 ? row[a] : '';
    const address = ADDRESS_CELL.test(rawAddress) && !SENSITIVE_LINE.test(rawAddress) ? rawAddress : '';
    const unitCell = a >= 0 ? row[a+2] : '';
    const unit = /^\d{1,5}\s*호?$/u.test(unitCell || '') ? normalizeGumiUnit(unitCell) : null;
    const typeCell = a >= 0 ? row[a+3] : '';
    const sourcePropertyType = TABLE_TYPE.test(typeCell || '') ? normalizeGumiPropertyType(typeCell) : null;
    const pair = (a >= 0 ? row[a+4] : '')?.match(PRICE_PAIR);
    const depositAmount = pair ? parseGumiMoney(pair[1]) : null;
    const rentAmount = pair ? parseGumiMoney(pair[2]) : null;
    const sourceRegisteredAt = normalizeDate(date[1]);
    const errors = [];
    if (!address) errors.push('address_missing');
    if (!unit) errors.push('unit_uncertain');
    if (!sourcePropertyType) errors.push('property_type_missing');
    if (!sourceRegisteredAt) errors.push('date_invalid');
    if (depositAmount === null || rentAmount === null) errors.push('price_missing');
    // The current DB import supports only monthly rent. A zero rent, a
    // different transaction, or an absent trade cell must be reviewed.
    if (tx[0] !== '월세' || !(rentAmount > 0)) errors.push('trade_review');
    const normalizedAddress = normalizeGumiAddress(address);
    const canonicalIdentity = errors.length ? null : createCanonicalIdentity({normalizedAddress, normalizedUnit:unit, sourcePropertyType});
    return {rowNumber:index+1,address,normalizedAddress,unit,sourcePropertyType,depositAmount,rentAmount,
      managementFeeAmount:null,sourceRegisteredAt,sourceIntSeq:null,canonicalIdentity,
      disposition:canonicalIdentity?'ready':'duplicate_review',errors};
  });
  // A date on its own is not evidence of a vacancy table.
  if (!tableRows) return null;
  // Do not silently ignore a final pasted row with no date.
  const trailing = raw.slice(offset);
  const incomplete = trailing.split(/\r?\n/u).filter(line => line.split('\t').some(v=>TRADE_CELL.test(v.trim())) && line.split('\t').length >= 6).length;
  for (let i=0;i<incomplete;i++) records.push({rowNumber:records.length+1,address:'',normalizedAddress:'',unit:null,sourcePropertyType:null,depositAmount:null,rentAmount:null,managementFeeAmount:null,sourceRegisteredAt:null,sourceIntSeq:null,canonicalIdentity:null,disposition:'duplicate_review',errors:['date_missing','row_incomplete']});
  // Multiple entries for the same address/unit/type with different prices
  // must never overwrite each other depending on paste/order.
  const groups = new Map();
  for (const r of records) if (r.canonicalIdentity) {
    const group = groups.get(r.canonicalIdentity) || [];
    group.push(r); groups.set(r.canonicalIdentity, group);
  }
  for (const group of groups.values()) if (group.length > 1) {
    const distinct = new Set(group.map(r=>`${r.depositAmount}/${r.rentAmount}`)).size;
    for (const r of distinct > 1 ? group : group.slice(1)) {
      r.errors.push(distinct>1?'conflicting_duplicate':'duplicate_in_paste');
      r.canonicalIdentity=null; r.disposition='duplicate_review';
    }
  }
  return records;
}

function fallbackAddress(block) {
  const match = block.match(/((?:경상북도|경북)?\s*(?:구미시|칠곡군)\s+[^\n,|]+?(?:로|길|동|읍|면)\s*\d+(?:-\d+)?)/u)
    || block.match(/([가-힣]+(?:동|읍|면)\s+\d+(?:-\d+)?)/u);
  return match ? normalizeWhitespace(match[1]) : '';
}

function fallbackUnit(block) {
  const match =
    block.match(/(?:호실|호수|방)\s*[:：=|-]?\s*(\d{1,5})\s*호?/u) ||
    block.match(/(?:^|\s)(\d{3,5})\s*호(?:\s|$)/u) ||
    block.match(/(?:^|\s)(\d{3,5})\s+(?=(?:원룸|미투|미니투룸|투룸|주인세대)(?:\s|$))/um);

  return match ? match[1] : '';
}

function fallbackPrice(block) {
  const match = block.match(
    /(?:보증금\s*)?(\d[\d,]*)\s*\/\s*(\d[\d,]*)/u
  );
  return match ? { deposit: match[1], rent: match[2] } : {};
}

export function createCanonicalIdentity({ normalizedAddress, normalizedUnit, sourcePropertyType }) {
  if (!normalizedAddress || !normalizedUnit || !sourcePropertyType) return null;
  return `${normalizedAddress}|${normalizedUnit}|${sourcePropertyType}`;
}

export function parseGumiVacancyMarkdown(input, { maxRecords = 1000, now = new Date() } = {}) {
  const table = parseTable(input);
  const sanitized = sanitizeGumiVacancyText(input);
  const blocks = table ? [] : splitRecords(sanitized);
  const allRecords = table || blocks.map((block, index) => {
    const priceFallback = fallbackPrice(block);
    const address = readLabel(block, FIELD_ALIASES.address) || fallbackAddress(block);
    const unit = readLabel(block, FIELD_ALIASES.unit) || fallbackUnit(block);
    const propertyTypeRaw = readLabel(block, FIELD_ALIASES.propertyType) || block;
    const normalizedAddress = normalizeGumiAddress(address);
    const normalizedUnit = normalizeGumiUnit(unit);
    const sourcePropertyType = normalizeGumiPropertyType(propertyTypeRaw);
    const sourceIntSeqText = readLabel(block, FIELD_ALIASES.sourceIntSeq);
    const sourceIntSeqMatch = sourceIntSeqText.match(/\d+/u);
    const sourceIntSeq = sourceIntSeqMatch ? Number(sourceIntSeqMatch[0]) : null;
    const registeredAt = normalizeDate(readLabel(block, FIELD_ALIASES.registeredAt) || block);
    const depositAmount = parseGumiMoney(readLabel(block, FIELD_ALIASES.deposit) || priceFallback.deposit);
    const rentAmount = parseGumiMoney(readLabel(block, FIELD_ALIASES.rent) || priceFallback.rent);
    const managementFeeAmount = parseGumiMoney(readLabel(block, FIELD_ALIASES.managementFee));
    const errors = [];
    if (!normalizedAddress) errors.push('address_missing');
    if (!sourcePropertyType) errors.push('property_type_missing');
    if (!normalizedUnit) errors.push('unit_uncertain');
    if (depositAmount == null || depositAmount < 0 || rentAmount == null || rentAmount < 0) errors.push('price_missing');
    const canonicalIdentity = errors.length ? null : createCanonicalIdentity({ normalizedAddress, normalizedUnit, sourcePropertyType });

    return {
      rowNumber: index + 1,
      address,
      normalizedAddress,
      unit: normalizedUnit,
      sourcePropertyType,
      depositAmount,
      rentAmount,
      managementFeeAmount,
      sourceRegisteredAt: registeredAt,
      sourceIntSeq,
      canonicalIdentity,
      disposition: canonicalIdentity ? 'ready' : 'duplicate_review',
      errors
    };
  });

  const records = allRecords.slice(0, maxRecords);
  return {
    inputCount: allRecords.length,
    overflowCount: Math.max(0, allRecords.length-maxRecords),
    totalCount: records.length,
    recent90Count: records.filter((item) => {
      if (!item.sourceRegisteredAt) return false;
      const cutoff = new Date(now);
      cutoff.setHours(0, 0, 0, 0);
      cutoff.setMonth(cutoff.getMonth() - 3);
      const date = new Date(`${item.sourceRegisteredAt}T00:00:00`);
      return date >= cutoff && date <= new Date(now);
    }).length,
    readyCount: records.filter((item) => item.disposition === 'ready').length,
    duplicateReviewCount: records.filter((item) => item.disposition === 'duplicate_review').length,
    errorCount: records.filter((item) => item.errors.length > 0).length,
    records
  };
}

