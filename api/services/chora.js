'use strict';
// CHORA is an owner-only projection of the existing observations store.
// S0 original never changes. S1/S2 review is versioned; no PRAXIS/Todoist write.
const crypto=require('node:crypto');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const kinds=['note','idea','question','research','intention','task','project','event','observation'];
const states=['open','working','done','deferred'];
function suggestions(text){
 const out=[];let offset=0;
 for(const line of text.split(/\n/)){
  const clean=line.trim().replace(/^[-•*]\s+/,'');
  if(clean&&out.length<32){
   const q=clean.toLowerCase(),kind=/\?$/.test(q)?'question':/^(идея|idea)[:\s]/.test(q)?'idea':/^(исслед|изуч|разобрат|research|learn)/.test(q)?'research':/^(хочу|планирую|намерен|want|plan)/.test(q)?'intention':/^(задача|task|сделать|проверить|позвонить)[:\s]/.test(q)?'task':'note';
   const start=offset+line.indexOf(clean);
   out.push({id:'i'+(out.length+1),text:clean.slice(0,1200),kind,status:'open',due:null,topic:'',project:'',priority:'normal',anchor:[start,start+clean.length]});
  }offset+=line.length+1;
 }
 return out;
}
function captureInput(b){
 if(!b||!UUID.test(b.operation_id||'')||typeof b.text!=='string'||!b.text.trim()||b.text.length>12000||!['text','dictation'].includes(b.channel||'text'))throw Error('invalid_capture');
 const when=new Date(b.occurred_at);
 if(!Number.isFinite(+when))throw Error('invalid_capture');
 const source={kind:'chora_capture',text:b.text,channel:b.channel||'text'};
 return {source,when:when.toISOString(),operation:b.operation_id,hash:crypto.createHash('sha256').update(JSON.stringify([source,when.toISOString()])).digest('hex')};
}
function validateItems(items,original,previous=[]){
 if(!Array.isArray(items)||items.length>32)throw Error('invalid_review');
 const ids=new Set(),allowed=new Map([...suggestions(original),...previous].map(x=>[x.id,x]));
 return items.map(i=>{
  if(!i||!allowed.has(i.id)||ids.has(i.id)||!kinds.includes(i.kind)||!states.includes(i.status)||typeof i.text!=='string'||!i.text.trim()||i.text.length>1200||!['low','normal','high'].includes(i.priority))throw Error('invalid_review');
  for(const k of ['topic','project'])if(typeof i[k]!=='string'||i[k].length>100)throw Error('invalid_review');
  if(i.due!==null&&(typeof i.due!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(i.due)||!Number.isFinite(+new Date(i.due+'T00:00:00Z'))||new Date(i.due+'T00:00:00Z').toISOString().slice(0,10)!==i.due))throw Error('invalid_review');
  if(!['intention','task','project'].includes(i.kind)&&(i.due!==null||i.status!=='open'))throw Error('invalid_review');
  ids.add(i.id);return {id:i.id,text:i.text.trim(),kind:i.kind,status:i.status,due:i.due,topic:i.topic.trim(),project:i.project.trim(),priority:i.priority,anchor:allowed.get(i.id).anchor};
 });
}
function publicRecord(r){return {id:r.id,source:r.source,created_at:r.created_at,occurred_at:r.occurred_at,version:r.chora_review?.version||0,items:r.chora_review?.items||[],suggestions:suggestions(r.source.text),reviewed:!!r.chora_review};}
function install(app,{sql,requireAuth,env=process.env}){
 let ready;const schema=()=>ready||(ready=(async()=>{
  // Reuse the existing source store, not a new database or task manager.
  await require('./dom-observations').ensureSchema(sql);
  await sql`ALTER TABLE dom_observations ADD COLUMN IF NOT EXISTS chora_review jsonb`;
 })().catch(e=>{ready=null;throw e;}));
 const noStore=(req,res,next)=>{res.set('Cache-Control','private, no-store, max-age=0');res.set('Pragma','no-cache');res.set('Vary','Authorization');next();};
 const gate=fn=>async(req,res)=>{
  try{
   if(!req.user?.id||req.monadReadonly)return res.status(403).json({error:'forbidden'});
   const [u]=await sql`SELECT id FROM users WHERE id=${req.user.id} AND deleted_at IS NULL LIMIT 1`;
   if(!u)return res.status(403).json({error:'forbidden'});
   if(env.DOM_CHORA_ENABLED!=='1')return res.status(503).json({error:'chora_not_enabled'});
   return await fn(req,res,u.id);
  }catch(e){return res.status(503).json({error:'chora_unavailable'});}
 };
 const get=(p,f)=>app.get('/api/chora'+p,noStore,requireAuth,gate(f));
 const post=(p,f)=>app.post('/api/chora'+p,noStore,requireAuth,gate(f));
 const patch=(p,f)=>app.patch('/api/chora'+p,noStore,requireAuth,gate(f));
 get('/access',async(req,res)=>res.json({ok:true}));
 get('/captures',async(req,res,user)=>{
  await schema();
  const rows=await sql`SELECT id,source,occurred_at,created_at,chora_review FROM dom_observations WHERE user_id=${user} AND source->>'kind'='chora_capture' AND deleted_at IS NULL ORDER BY created_at DESC,id DESC LIMIT 101`;
  res.json({ok:true,records:rows.slice(0,100).map(publicRecord),truncated:rows.length>100});
 });
 get('/captures/:id',async(req,res,user)=>{
  if(!UUID.test(req.params.id))return res.status(404).json({error:'not_found'});
  await schema();const [r]=await sql`SELECT id,source,occurred_at,created_at,chora_review FROM dom_observations WHERE user_id=${user} AND id=${req.params.id} AND source->>'kind'='chora_capture' AND deleted_at IS NULL`;
  if(!r)return res.status(404).json({error:'not_found'});
  res.json({ok:true,record:publicRecord(r)});
 });
 post('/captures',async(req,res,user)=>{
  let b;try{b=captureInput(req.body);}catch{return res.status(400).json({error:'invalid_capture'});}
  await schema();
  await sql`INSERT INTO dom_observations(user_id,operation_id,request_hash,session_id,source,chain,occurred_at) VALUES(${user},${b.operation},${b.hash},${'chora:'+user+':'+b.operation},${JSON.stringify(b.source)}::jsonb,'[]'::jsonb,${b.when}::timestamptz) ON CONFLICT(user_id,operation_id) DO NOTHING`;
  const [r]=await sql`SELECT id,source,occurred_at,created_at,request_hash,deleted_at,chora_review FROM dom_observations WHERE user_id=${user} AND operation_id=${b.operation}`;
  if(!r||r.request_hash!==b.hash||r.source.kind!=='chora_capture')return res.status(409).json({error:'operation_conflict'});
  if(r.deleted_at)return res.status(410).json({error:'deleted'});
  res.json({ok:true,record:publicRecord(r),receipt:{source_id:r.id,operation_id:b.operation,stage:'S0'}});
 });
 patch('/captures/:id/review',async(req,res,user)=>{
  if(!UUID.test(req.params.id))return res.status(404).json({error:'not_found'});
  const version=req.body?.version;
  if(!Number.isInteger(version)||version<0)return res.status(400).json({error:'invalid_version'});
  await schema();
  const [r]=await sql`SELECT id,source,occurred_at,created_at,chora_review FROM dom_observations WHERE user_id=${user} AND id=${req.params.id} AND source->>'kind'='chora_capture' AND deleted_at IS NULL`;
  if(!r)return res.status(404).json({error:'not_found'});
  const old=r.chora_review||{version:0,items:[],history:[]};
  if(old.version!==version)return res.status(409).json({error:'revision_changed'});
  let items;try{items=validateItems(req.body.items,r.source.text,old.items);}catch{return res.status(400).json({error:'invalid_review'});}
  if(JSON.stringify(items)===JSON.stringify(old.items)&&old.version>0)return res.json({ok:true,record:publicRecord(r),receipt:{source_id:r.id,version:old.version,stage:'S2'}});
  if(old.version>=50)return res.status(409).json({error:'review_history_limit'});
  const next={version:version+1,items,reviewed_at:new Date().toISOString(),history:[...old.history,...(old.version?[{version:old.version,items:old.items,reviewed_at:old.reviewed_at}]:[])]};
  const [updated]=await sql`UPDATE dom_observations SET chora_review=${JSON.stringify(next)}::jsonb WHERE user_id=${user} AND id=${r.id} AND deleted_at IS NULL AND source->>'kind'='chora_capture' AND COALESCE((chora_review->>'version')::int,0)=${version} RETURNING id,source,occurred_at,created_at,chora_review`;
  if(!updated)return res.status(409).json({error:'revision_changed'});
  res.json({ok:true,record:publicRecord(updated),receipt:{source_id:r.id,version:next.version,stage:'S2'}});
 });
 // Erasure retains the operation tombstone, as existing observations do.
 app.delete('/api/chora/captures/:id',noStore,requireAuth,gate(async(req,res,user)=>{
  if(!UUID.test(req.params.id))return res.status(404).json({error:'not_found'});
  await schema();const [r]=await sql`UPDATE dom_observations SET deleted_at=now(),source='{"kind":"chora_capture"}',chora_review=NULL WHERE user_id=${user} AND id=${req.params.id} AND source->>'kind'='chora_capture' AND deleted_at IS NULL RETURNING id`;
  if(!r)return res.status(404).json({error:'not_found'});
  res.json({ok:true,receipt:{source_id:r.id,deleted:true}});
 }));
}
module.exports={install,suggestions,captureInput,validateItems,kinds,states};
