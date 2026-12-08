import { createClient } from '@supabase/supabase-js';
import { parseGemiWorkbook } from '../lib/gemiWorkbook.js';
import { parseDongjinWorkbook } from '../lib/dongjinWorkbook.js';

const MAX_CHUNK_RECORDS = 1000;
const MAX_REQUEST_BYTES = 2_500_000;
const QUICK_PUBLIC_REQUIRED_FIELDS = ['address', 'real_unit', 'category', 'deposit', 'rent', 'maintenance_fee', 'area', 'floor_info', 'direction', 'parking', 'move_in', 'approval_date', 'legal_notice'];

function missingQuickPublicFields(property = {}) {
  return QUICK_PUBLIC_REQUIRED_FIELDS.filter((field) => !String(property[field] ?? '').trim());
}

function send(res, status, payload) {
  res.setHeader('Cache-Control', 'no-store');
  return res.status(status).json(payload);
}

function createServiceClient() {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || 'https://ipjppmhyxfrbocfquwos.supabase.co';
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceRoleKey) return null;
  return createClient(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
  });
}

async function requireImportAdmin(req, service) {
  const authorization = String(req.headers.authorization || '');
  const token = authorization.startsWith('Bearer ') ? authorization.slice(7).trim() : '';
  if (!token) return { error: 'Supabase Auth 로그인이 필요합니다.', status: 401 };

  const { data, error } = await service.auth.getUser(token);
  if (error || !data?.user) return { error: '관리자 세션을 확인할 수 없습니다.', status: 401 };

  const user = data.user;
  const role = String(user.app_metadata?.role || '').toLowerCase();
  const allowlist = String(process.env.GUMI_IMPORT_ADMIN_EMAILS || '')
    .split(',')
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean);
  const allowed = ['admin', 'owner'].includes(role) || allowlist.includes(String(user.email || '').toLowerCase());
  const action = String(req.body?.action || '');
  const staffRead = role === 'staff' && ['check_vacancy_session','search_vacancies','gemi_xlsx_list'].includes(action);
  if (!allowed && !staffRead) return { error: '공실조회 또는 대표 관리자 권한이 없습니다.', status: 403 };
  return { user, access: allowed ? 'owner' : 'staff' };
}


const LEDGER_COLUMNS = 'id,address,approval_date,main_use,structure,floor_count,basement_floor_count,total_floor_info,parking,building_name,land_area,updated_at';
const LEDGER_REQUIRED = ['approval_date','main_use','structure','floor_count','total_floor_info','parking'];
const blank = value => value == null || String(value).trim() === '';
const cleanAddress = value => String(value || '').replace(/\([^)]*\)/gu,'').trim().replace(/^(?:경상북도|경북)\s*/u,'').replace(/^구미시\s*/u,'').replace(/\s+/gu,'').replace(/－/gu,'-');
const inGumi = value => /(?:^|\s)구미시(?:\s|$)/u.test(String(value || ''));
const textValue = value => value == null ? '' : String(value).trim();
const numberText = value => !blank(value) && Number.isFinite(Number(value)) && Number(value)>=0 ? String(Number(value)) : '';
async function readJson(url) {
  const response = await fetch(url, {signal: AbortSignal.timeout(8000)});
  if (!response.ok) throw new Error('공공데이터 HTTP '+response.status);
  return response.json();
}
function ledgerValues(item) {
  const result = {};
  const set = (key,value) => { if (!blank(value)) result[key]=String(value); };
  const approval = textValue(item.useAprDay);
  if (/^\d{8}$/u.test(approval)) set('approval_date',approval.slice(0,4)+'-'+approval.slice(4,6)+'-'+approval.slice(6,8));
  const use = textValue(item.mainPurpsCdNm), detail = textValue(item.etcPurps).replace(/\s+/gu,'');
  const housing = {'단독주택':['다가구주택','다중주택','공관'],'공동주택':['아파트','연립주택','다세대주택','기숙사'],'업무시설':['오피스텔']};
  const subtype = housing[use]?.find(v=>v===detail);
  set('main_use',subtype ? use+'('+subtype+')' : use);
  set('structure',textValue(item.strctCdNm));
  set('building_name',textValue(item.bldNm));
  const ground=numberText(item.grndFlrCnt), below=numberText(item.ugrndFlrCnt);
  if (Number(ground)>0) {
    set('floor_count',ground);
    set('total_floor_info','지상 '+ground+'층'+(Number(below)>0?' / 지하 '+below+'층':''));
  }
  set('basement_floor_count',below);
  const parking=[item.indrMechUtcnt,item.oudrMechUtcnt,item.indrAutoUtcnt,item.oudrAutoUtcnt].map(numberText);
  if (parking.every(v=>v!=='')) set('parking','총 '+parking.reduce((a,v)=>a+Number(v),0)+'대');
  const land=numberText(item.platArea);
  if (Number(land)>0) set('land_area',land+'㎡');
  return result;
}
async function lookupLedger(address) {
  if (!process.env.JUSO_API_KEY || !process.env.BUILDING_HUB_API_KEY) throw new Error('공공데이터 API 설정 없음');
  const key=cleanAddress(address);
  if (!key || !/\d/u.test(key)) throw new Error('번지 주소 확인 필요');
  const juso=new URL('https://business.juso.go.kr/addrlink/addrLinkApi.do');
  Object.entries({confmKey:process.env.JUSO_API_KEY,currentPage:'1',countPerPage:'100',keyword:'구미시 '+String(address).replace(/^(?:경상북도|경북)\s*/u,'').replace(/^구미시\s*/u,''),resultType:'json'}).forEach(([k,v])=>juso.searchParams.set(k,v));
  const jd=await readJson(juso);
  if (jd.results?.common?.errorCode!=='0') throw new Error('주소 API 조회 실패');
  const matches=(jd.results?.juso || []).filter(a=>[a.roadAddr,a.jibunAddr].some(v=>inGumi(v)&&cleanAddress(v)===key));
  const unique=new Map(matches.map(a=>[[a.admCd,a.lnbrMnnm,a.lnbrSlno,a.mtYn].join('|'),a]));
  if(unique.size!==1) throw new Error('주소 일치 결과 없음 또는 여러 필지');
  const a=[...unique.values()][0];
  if (!/^47190\d{5}$/u.test(String(a.admCd)) || !/^\d+$/u.test(String(a.lnbrMnnm))) throw new Error('법정동 코드 확인 필요');
  const url=new URL('https://apis.data.go.kr/1613000/BldRgstHubService/getBrTitleInfo');
  Object.entries({serviceKey:process.env.BUILDING_HUB_API_KEY,sigunguCd:a.admCd.slice(0,5),bjdongCd:a.admCd.slice(5,10),platGbCd:String(a.mtYn)==='1'?'1':'0',bun:String(a.lnbrMnnm).padStart(4,'0'),ji:String(a.lnbrSlno||'0').padStart(4,'0'),pageNo:'1',numOfRows:'100',_type:'json'}).forEach(([k,v])=>url.searchParams.set(k,v));
  const data=await readJson(url), body=data.response?.body;
  const raw=body?.items?.item, items=Array.isArray(raw)?raw:raw?[raw]:[];
  if (!['00','0'].includes(String(data.response?.header?.resultCode)) || Number(body?.totalCount)!==1 || items.length!==1) throw new Error('건축물대장 없음 또는 여러 동: 수동 확인');
  const item=items[0];
  if (! [item.platPlc,item.newPlatPlc].some(v=>inGumi(v)&&[key,cleanAddress(a.roadAddr),cleanAddress(a.jibunAddr)].includes(cleanAddress(v)))) throw new Error('건축물대장 주소 불일치');
  return ledgerValues(item);
}
async function onlyGumiSources(service,rows) {
  if(!rows.length) return [];
  const {data,error}=await service.from('property_sources').select('property_id').eq('source_type','gumi_vacancy').in('property_id',rows.map(p=>p.id));
  if(error) throw error;
  const ids=new Set((data||[]).map(v=>String(v.property_id)));
  return rows.filter(p=>ids.has(String(p.id)));
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'POST만 허용됩니다.' });
  const contentLength = Number(req.headers['content-length'] || 0);
  if (contentLength > MAX_REQUEST_BYTES) return send(res, 413, { ok: false, error: '요청 크기가 너무 큽니다.' });

  const service = createServiceClient();
  if (!service) {
    return send(res, 503, {
      ok: false,
      error: '서버 전용 Supabase 인증이 구성되지 않아 write API가 비활성화되어 있습니다.'
    });
  }

  // Password-only login for a single explicitly configured owner account.
  // Supabase Auth enforces its normal password and rate-limit policy.
  if (req.body?.action === 'owner_password_login') {
    const allowed = [...new Set(String(process.env.GUMI_IMPORT_ADMIN_EMAILS || '').split(',').map(v=>v.trim().toLowerCase()).filter(Boolean))];
    const email = String(process.env.OWNER_LOGIN_EMAIL || (allowed.length === 1 ? allowed[0] : '')).trim().toLowerCase();
    const password = req.body.password;
    const key = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;
    const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || 'https://ipjppmhyxfrbocfquwos.supabase.co';
    if (!email || !key) return send(res,503,{ok:false,code:'owner_login_not_configured',error:'대표 계정 설정이 필요합니다.'});
    if (typeof password !== 'string' || !password || password.length > 256) return send(res,400,{ok:false,error:'비밀번호를 입력해주세요.'});
    try {
      const client = createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
      const {data,error} = await client.auth.signInWithPassword({email,password});
      if (error || !data?.session || !data?.user) return send(res,error?.status===429?429:401,{ok:false,error:'비밀번호를 확인해주세요. 반복 실패 시 잠시 후 다시 시도하세요.'});
      const user=data.user;
      const role=String(user.app_metadata?.role||'').toLowerCase();
      if (!['admin','owner'].includes(role) && !allowed.includes(String(user.email||'').toLowerCase())) {
        await client.auth.signOut({scope:'local'});
        return send(res,403,{ok:false,error:'대표 관리자 권한이 없습니다.'});
      }
      return send(res,200,{ok:true,access_token:data.session.access_token,refresh_token:data.session.refresh_token});
    } catch {
      return send(res,503,{ok:false,error:'인증 서버 연결에 실패했습니다. 다시 시도해주세요.'});
    }
  }

  const auth = await requireImportAdmin(req, service);
  if (auth.error) return send(res, auth.status, { ok: false, error: auth.error });

  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const action = String(body.action || '');

  try {
    if (action === 'check_vacancy_session') {
      return send(res,200,{ok:true,authorized:true,access:auth.access});
    }
    if (action === 'check_admin_session') {
      return send(res, 200, {ok:true, authorized:true});
    }
    if (action === 'gemi_xlsx_preview' || action === 'gemi_xlsx_save') {
      const provider=body.provider||'gemi';
      if(!['gemi','dongjin'].includes(provider))return send(res,400,{ok:false,error:'업체 확인 필요'});
      const input=body.base64;
      const documentDate=String(body.documentDate||'');
      if(body.authorized!==true||typeof input!=='string'||input.length>2_000_000||!/^[A-Za-z0-9+/]+={0,2}$/u.test(input)||!/^20\d{2}-\d{2}-\d{2}$/u.test(documentDate))
        return send(res,400,{ok:false,error:'자료 사용 권한, 파일 및 날짜를 확인해주세요.'});
      let parsed;
      try{parsed=(provider==='dongjin'?parseDongjinWorkbook:parseGemiWorkbook)(Buffer.from(input,'base64'));}catch{return send(res,422,{ok:false,error:'공실표 형식 또는 파일 오류. 기존 자료는 유지됩니다.'});}
      const summary={rawCount:parsed.rawCount,duplicates:parsed.duplicates,count:parsed.rows.length,sheetCounts:parsed.sheetCounts};
      if(action==='gemi_xlsx_preview')return send(res,200,{ok:true,...summary});
      const id=provider==='dongjin'?'dongjin-xls':'gemi-xlsx';
      const {data:old,error:readError}=await service.from('khan_vacancy_snapshots').select('rows,last_attempt_at,source_document_date').eq('provider_id',id).maybeSingle();
      if(readError)throw readError;
      if(old?.source_document_date&&documentDate<old.source_document_date)return send(res,409,{ok:false,error:'기존 자료보다 오래된 파일입니다.'});
      if(old?.rows?.length&&parsed.rows.length<old.rows.length*0.85)return send(res,409,{ok:false,error:'자료 건수가 15% 이상 감소했습니다. 기존 자료를 유지합니다.'});
      const now=new Date().toISOString();
      const data={provider_id:id,provider_name:provider==='dongjin'?'동진주택관리':'개미주택관리',rows:parsed.rows,source_document_date:documentDate,last_success_at:now,last_attempt_at:now,last_error:null};
      const write=old?service.from('khan_vacancy_snapshots').update(data).eq('provider_id',id).eq('last_attempt_at',old.last_attempt_at):service.from('khan_vacancy_snapshots').insert(data);
      const saved=await write.select('provider_id');
      if(saved.error||!saved.data?.length)return send(res,409,{ok:false,error:'저장 실패 또는 다른 갱신 작업 진행 중. 기존 자료를 확인해주세요.'});
      return send(res,200,{ok:true,...summary});
    }
    if (action === 'gemi_xlsx_list') {
      const provider=body.provider||'gemi';
      if(!['gemi','dongjin'].includes(provider))return send(res,400,{ok:false,error:'업체 확인 필요'});
      const {data,error}=await service.from('khan_vacancy_snapshots').select('rows,last_success_at,source_document_date').eq('provider_id',provider==='dongjin'?'dongjin-xls':'gemi-xlsx').maybeSingle();
      if(error)throw error;
      const text=String(body.keyword||'').trim().slice(0,100);
      const region=String(body.region||'').trim().slice(0,50);
      const type=String(body.type||'').trim().slice(0,30);
      const page=Number(body.page||0),size=50;
      if(!Number.isInteger(page)||page<0||page>1000)return send(res,400,{ok:false,error:'페이지 오류'});
      const all=data?.rows||[];
      const rows=all.filter(r=>(!region||r.sheets.includes(region)||r.address.includes(region))&&(!type||r.type.includes(type))&&(!text||[r.building,r.address,r.roadAddress,r.unit].some(v=>v.includes(text))));
      return send(res,200,{ok:true,total:all.length,count:rows.length,rows:rows.slice(page*size,(page+1)*size),regions:[...new Set(all.flatMap(r=>r.sheets))],page,pageSize:size,date:data?.source_document_date||null,lastSuccess:data?.last_success_at||null});
    }

    if (action === 'search_vacancies') {
      // This is a read-only authenticated staff or owner operation. Source availability is not a physical vacancy confirmation.
      const address = String(body.address ?? '').trim().replace(/^(?:경상북도|경북)\s*/u, '').replace(/^구미시\s*/u, '').trim();
      const building = String(body.building ?? '').trim();
      const type = String(body.type ?? '');
      const condition = String(body.condition ?? '');
      const state = String(body.state ?? 'active');
      const sorts = { recent: ['last_seen_at', false], rent: ['rent_amount', true], deposit: ['deposit_amount', true] };
      const sort = String(body.sort ?? 'recent');
      const page = Number(body.page ?? 0);
      const maxRent = body.maxRent === '' || body.maxRent == null ? null : Number(body.maxRent);
      const maxDeposit = body.maxDeposit === '' || body.maxDeposit == null ? null : Number(body.maxDeposit);
      const allowedMoney = value => value === null || (Number.isFinite(value) && value >= 0 && value <= 100000000);
      if (address.length > 100 || !/^[\p{L}\p{N}\s-]*$/u.test(address)
        || building.length > 100 || !/^[\p{L}\p{N}\s()-]*$/u.test(building)
        || !['', '원룸', '미니투룸', '투룸', '쓰리룸', '주인세대', '상가', '아파트'].includes(type)
        || !['','신축'].includes(condition)
        || !['active','missing','unavailable','expired','all'].includes(state)
        || !Object.hasOwn(sorts, sort) || !Number.isInteger(page) || page < 0 || page > 1000
        || !allowedMoney(maxRent) || !allowedMoney(maxDeposit)) {
        return send(res, 400, {ok:false,error:'검색 조건을 확인해주세요.'});
      }
      const pageSize = 40;
      let query = service.from('property_sources')
        .select('id,property_id,source_type,normalized_address,normalized_unit,source_property_type,deposit_amount,rent_amount,management_fee_amount,source_status,source_registered_at,last_seen_at,properties!inner(id,listing_number,address,building_name,building_condition,real_unit,availability_status,status,review_state)', {count:'exact'})
        .eq('source_type','gumi_vacancy');
      if (state !== 'all') query = query.eq('source_status', state);
      if (address) query = query.ilike('normalized_address', '%' + address + '%');
      if (building) query = query.ilike('properties.building_name','%' + building + '%');
      if (type) query = query.eq('source_property_type',type);
      if (condition === '신축') query = query.eq('properties.building_condition','신축');
      if (maxRent !== null) query = query.lte('rent_amount',maxRent);
      if (maxDeposit !== null) query = query.lte('deposit_amount',maxDeposit);
      const [field, ascending] = sorts[sort];
      const {data,error,count} = await query.order(field,{ascending,nullsFirst:false})
        .order('id',{ascending:true}).range(page*pageSize,(page+1)*pageSize-1);
      if (error) throw error;
      return send(res,200,{ok:true,rows:data||[],count:count??0,page,pageSize});
    }

    if (action === 'create_batch') {
      const { data, error } = await service.rpc('gumi_create_import_batch', { p_user_id: auth.user.id });
      if (error) throw error;
      return send(res, 200, { ok: true, batch: data });
    }

    if (action === 'get_batch') {
      const { data, error } = await service
        .from('gumi_import_batches')
        .select('id,status,chunk_count,total_count,new_count,updated_count,unchanged_count,duplicate_count,error_count,missing_count,started_at,completed_at')
        .eq('id', body.batchId)
        .maybeSingle();
      if (error) throw error;
      return send(res, 200, { ok: true, batch: data });
    }

    if (action === 'get_open_batch') {
      const { data, error } = await service
        .from('gumi_import_batches')
        .select('id,status,chunk_count,total_count,new_count,updated_count,unchanged_count,duplicate_count,error_count,missing_count,started_at,completed_at')
        .eq('status', 'open')
        .eq('created_by', auth.user.id)
        .order('started_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      return send(res, 200, { ok: true, batch: data });
    }

    if (action === 'import_chunk') {
      const records = Array.isArray(body.records) ? body.records : [];
      if (!records.length || records.length > MAX_CHUNK_RECORDS) {
        return send(res, 400, { ok: false, error: 'chunk는 1~1,000건이어야 합니다.' });
      }
      const safeRecords = records.map((record) => ({
        rowNumber: record.rowNumber,
        address: record.address,
        normalizedAddress: record.normalizedAddress,
        unit: record.unit,
        sourcePropertyType: record.sourcePropertyType,
        depositAmount: record.depositAmount,
        rentAmount: record.rentAmount,
        managementFeeAmount: record.managementFeeAmount,
        sourceRegisteredAt: record.sourceRegisteredAt,
        sourceIntSeq: record.sourceIntSeq,
        canonicalIdentity: record.canonicalIdentity,
        disposition: record.disposition,
        errors: Array.isArray(record.errors) ? record.errors.slice(0, 10) : []
      }));
      const { data, error } = await service.rpc('gumi_import_chunk', {
        p_batch_id: body.batchId,
        p_items: safeRecords
      });
      if (error) throw error;
      return send(res, 200, { ok: true, batch: data });
    }

    if (action === 'finalize_preview') {
      const { data, error } = await service.rpc('gumi_batch_finalize_preview', { p_batch_id: body.batchId });
      if (error) throw error;
      return send(res, 200, { ok: true, preview: data });
    }

    if (action === 'finalize') {
      const force = Boolean(body.force);
      const confirmation = String(body.confirmation || '');
      if (force && confirmation !== '전체 가져오기 완료') {
        return send(res, 400, { ok: false, error: '강한 확인 문구가 일치하지 않습니다.' });
      }
      const { data, error } = await service.rpc('gumi_finalize_import_batch', {
        p_batch_id: body.batchId,
        p_user_id: auth.user.id,
        p_force: force,
        p_confirmation: confirmation
      });
      if (error) throw error;
      return send(res, 200, { ok: true, result: data });
    }


    if (action === 'ledger_candidates') {
      let query=service.from('properties').select(LEDGER_COLUMNS).eq('listing_type','quick').eq('availability_status','active').order('id',{ascending:true}).limit(200);
      if(body.cursor) query=query.gt('id',String(body.cursor));
      const {data,error}=await query;
      if(error) throw error;
      const rows=data||[], sourceRows=await onlyGumiSources(service,rows);
      return send(res,200,{ok:true,addresses:[...new Set(sourceRows.filter(p=>LEDGER_REQUIRED.some(k=>blank(p[k]))).map(p=>p.address).filter(Boolean))],nextCursor:rows.length===200?rows[199].id:null});
    }

    if (action === 'ledger_fill_address') {
      const address=String(body.address||'').trim();
      if(!address || address.length>200) return send(res,400,{ok:false,error:'주소 확인 필요'});
      const {data,error}=await service.from('properties').select(LEDGER_COLUMNS).eq('address',address).eq('listing_type','quick').eq('availability_status','active').limit(200);
      if(error) throw error;
      const rows=await onlyGumiSources(service,data||[]);
      if(!rows.length) return send(res,200,{ok:true,updated:0,skipped:0});
      let facts;
      try {facts=await lookupLedger(address);} catch(error) {return send(res,200,{ok:true,updated:0,skipped:rows.length,reason:error.name==='TimeoutError'?'공공데이터 응답 시간 초과':String(error.message).startsWith('공공데이터')||/주소|대장|법정동|설정/.test(error.message)?error.message:'공공데이터 조회 실패'});}
      let updated=0,skipped=0,errors=0;
      for(const p of rows) {
        const patch=Object.fromEntries(Object.entries(facts).filter(([k,v])=>blank(p[k])&&!blank(v)));
        if(!Object.keys(patch).length){skipped++;continue;}
        let update=service.from('properties').update({...patch,updated_at:new Date().toISOString()}).eq('id',p.id).eq('address',address).eq('listing_type','quick').eq('availability_status','active');
        // Compare the original value of every field being filled to avoid overwriting a simultaneous manual edit.
        for(const k of Object.keys(patch)) update=p[k]==null?update.is(k,null):update.eq(k,p[k]);
        const {data:saved,error:saveError}=await update.select('id');
        if(saveError){errors++;continue;}
        if(saved?.length) updated++; else skipped++;
      }
      return send(res,200,{ok:true,updated,skipped,errors,fields:Object.keys(facts)});
    }

    if (action === 'list_quick_review') {
      const { data, error } = await service
        .from('properties')
        .select('id,listing_number,title,address,real_unit,category,deposit,rent,maintenance_fee,area,floor_info,direction,parking,move_in,approval_date,legal_notice,status,ad_visibility,review_state,availability_status')
        .eq('listing_type', 'quick')
        .eq('review_state', 'pending_review')
        .order('created_at', { ascending: false })
        .limit(200);
      if (error) throw error;
      return send(res, 200, { ok: true, properties: (data || []).map((property) => ({ ...property, missing_fields: missingQuickPublicFields(property) })) });
    }

    if (action === 'approve_quick') {
      const { data, error } = await service.rpc('gumi_approve_quick_property', { p_property_id: body.propertyId });
      if (error) throw error;
      return send(res, data?.ok ? 200 : 409, data);
    }

    if (action === 'enrich_quick' || action === 'promote_quick') {
      const propertyId = String(body.propertyId || '');
      const input = body.property && typeof body.property === 'object' ? body.property : {};
      const allowedFields = [
        'title', 'category', 'property_type', 'trade_type', 'address', 'badges', 'deposit', 'rent',
        'maintenance_fee', 'sale_price', 'loan_amount', 'interest_rate', 'total_deposit',
        'acquisition_price', 'total_monthly_rent', 'monthly_interest', 'net_profit', 'annual_net_income',
        'return_rate', 'total_units', 'rented_units', 'vacant_units', 'room_count', 'mini_two_count',
        'two_room_count', 'owner_unit', 'area', 'land_area', 'building_area', 'building_name',
        'floor_info', 'direction', 'parking', 'move_in', 'approval_date', 'main_use', 'floor_count',
        'basement_floor_count', 'total_floor_info', 'total_area', 'room_bath', 'structure', 'elevator',
        'remodeling', 'roof_waterproof', 'building_condition', 'summary', 'description',
        'maintenance_includes', 'location_description', 'recommended_for', 'photo_captions',
        'legal_notice', 'investment_point', 'risk_note', 'photos', 'map_image', 'map_link',
        'convenience', 'safety', 'education', 'is_featured', 'latitude', 'longitude', 'geocode_status',
        'geocoded_at', 'private_memo', 'real_unit', 'entrance_password', 'key_location', 'owner_name',
        'owner_phone', 'client_info', 'request_method', 'staff_memo', 'internal_tags', 'staff_name',
        'staff_code', 'created_by', 'updated_by'
      ];
      const hasUsefulValue = (value) => {
        if (Array.isArray(value)) return value.length > 0;
        if (typeof value === 'string') return value.trim().length > 0;
        return value !== null && value !== undefined;
      };
      const update = Object.fromEntries(allowedFields
        .filter((field) => field !== 'photos' && Object.hasOwn(input, field) && hasUsefulValue(input[field]))
        .map((field) => [field, input[field]]));

      const { data: existing, error: existingError } = await service
        .from('properties')
        .select('id,listing_type,photos,address,real_unit,category,deposit,rent,area,floor_info,direction,parking,move_in,availability_status')
        .eq('id', propertyId)
        .maybeSingle();
      if (existingError) throw existingError;
      if (!existing || existing.listing_type !== 'quick') {
        return send(res, 409, { ok: false, error: '승격 가능한 quick 매물이 아닙니다.' });
      }

      const mergedPhotos = [...new Set([
        ...(Array.isArray(existing.photos) ? existing.photos : []),
        ...(Array.isArray(input.photos) ? input.photos : [])
      ].filter((value) => typeof value === 'string' && value.trim()))];
      if (mergedPhotos.length) update.photos = mergedPhotos;

      const merged = { ...existing, ...update, photos: mergedPhotos };
      const minimumPublicReady = missingQuickPublicFields(merged).length === 0;
      const normalReady = mergedPhotos.length > 0 && ['area', 'floor_info', 'direction', 'parking', 'move_in']
        .every((field) => String(merged[field] ?? '').trim());
      update.listing_type = normalReady ? 'normal' : 'quick';
      update.availability_status = existing.availability_status === 'missing' ? 'missing' : 'active';
      update.status = minimumPublicReady && update.availability_status === 'active' ? 'published' : 'pending';
      update.ad_visibility = minimumPublicReady && update.availability_status === 'active' ? '공개' : '비공개';
      update.review_state = minimumPublicReady ? 'approved' : 'pending_review';
      update.updated_at = new Date().toISOString();

      const { data: promoted, error: promoteError } = await service
        .from('properties')
        .update(update)
        .eq('id', propertyId)
        .eq('listing_type', 'quick')
        .select('id,listing_number,listing_type,status,review_state')
        .single();
      if (promoteError) throw promoteError;
      if (normalReady) {
        const { error: sourceError } = await service
          .from('property_sources')
          .update({ promoted_at: new Date().toISOString(), updated_at: new Date().toISOString() })
          .eq('property_id', propertyId)
          .eq('source_type', 'gumi_vacancy');
        if (sourceError) throw sourceError;
      }
      return send(res, 200, { ok: true, property: promoted });
    }

    return send(res, 400, { ok: false, error: '지원하지 않는 action입니다.' });
  } catch (error) {
    // Do not log request bodies or imported source text.
    console.error('gumi import operation failed', { action, code: error?.code || null });
    return send(res, 500, { ok: false, error: error?.message || '가져오기 작업에 실패했습니다.' });
  }
}
