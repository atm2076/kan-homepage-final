import { timingSafeEqual } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { getSources, syncVacancies } from '../lib/authorizedVacancySync.js';

export default async function handler(req,res){
  res.setHeader('Cache-Control','no-store');
  if(req.method!=='GET')return res.status(405).json({ok:false});
  const secret=process.env.CRON_SECRET||'';
  const supplied=String(req.headers.authorization||'');
  const expected='Bearer '+secret;
  if(!secret||Buffer.byteLength(supplied)!==Buffer.byteLength(expected)||!timingSafeEqual(Buffer.from(supplied),Buffer.from(expected)))return res.status(401).json({ok:false});
  const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit',weekday:'short'}).formatToParts(new Date());
  const date=Object.fromEntries(parts.map(p=>[p.type,p.value]));
  const day=date.year+'-'+date.month+'-'+date.day;
  const holidays=String(process.env.KHAN_VACANCY_HOLIDAYS||'').split(',').map(v=>v.trim());
  if(['Sat','Sun'].includes(date.weekday)||holidays.includes(day))return res.status(200).json({ok:true,skipped:'non-working day'});
  try{
    const feeds=getSources();
    if(!feeds.length)return res.status(200).json({ok:true,skipped:'No authorized feeds configured'});
    const url=process.env.SUPABASE_URL||process.env.VITE_SUPABASE_URL;
    const key=process.env.SUPABASE_SERVICE_ROLE_KEY;
    if(!url||!key)return res.status(503).json({ok:false,error:'Database configuration required'});
    const service=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
    const results=await syncVacancies(service,feeds);
    const ok=results.every(r=>r.ok);
    return res.status(ok?200:502).json({ok,results});
  }catch{return res.status(503).json({ok:false,error:'Feed configuration or snapshot storage unavailable'});}
}
