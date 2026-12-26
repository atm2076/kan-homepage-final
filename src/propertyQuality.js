import { publicLegalDisclosures } from './publicLegalDisclosures.js';
// Property price comparison uses only an explicit price pair in a rental
// title and separately recorded monetary fields. Combined rent + management
// titles are legitimate when the documented separate fee exactly matches.
function amount(value) {
  const s=String(value??'').trim().replaceAll(',','').replace(/\s*만원$/u,'');
  return /^\d+(?:\.\d+)?$/u.test(s) ? Number(s) : null;
}
export function rentalTitlePriceConflict(p={}) {
  if (/매매/u.test(String(p.trade_type||p.category||''))) return false;
  const title=String(p.title||'');
  const pair=title.match(/(?:월세|전세|반전세|단기)\s*([\d,]+(?:\.\d+)?)\s*\/\s*([\d,]+(?:\.\d+)?)/u);
  if (!pair) return false;
  const d=amount(p.deposit), r=amount(p.rent);
  if (d===null || r===null) return false;
  if (amount(pair[1])!==d) return true;
  const shownRent=amount(pair[2]);
  if (shownRent===r) return false;
  const fee=String(p.maintenance_fee??'').match(/(?:관리비\s*)?(\d+(?:\.\d+)?)\s*만원/u);
  return !(/관리비\s*포함/u.test(title) && fee && /별도/u.test(String(p.maintenance_fee)) && Math.abs(shownRent-r-Number(fee[1]))<0.0001);
}
export function approximateAreaReview(p={}) {
  return /^약\s*(30|40|50)\s*㎡$/u.test(String(p.area||'').trim());
}
export function suggestedDirectionReview(p={}) {
  return approximateAreaReview(p) && /^남향\s*(?:[/(/]\s*)?방\s*기준\)?$/u.test(String(p.direction||'').trim());
}
export function propertyQualityWarnings(p={}) {
  return [
    ...(rentalTitlePriceConflict(p)?['제목·거래가격 불일치']:[]),
    ...(approximateAreaReview(p)?['전용면적 기본값 여부 실제 확인']:[]),
    ...(suggestedDirectionReview(p)?['방향 기본값 여부 실제 확인']:[])
  ];
}

// Existing public records may be incomplete. Never ask crawlers to index them.
export function canIndexListing(p={}) {
  return p.status==='published' && p.availability_status==='active' &&
    p.review_state==='approved' && p.ad_visibility==='공개' &&
    !rentalTitlePriceConflict(p) && publicLegalDisclosures(p).missing.length===0;
}
