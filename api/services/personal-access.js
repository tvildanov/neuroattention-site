'use strict';
const crypto=require('node:crypto');
const SCOPES=['progress','diary','neuromap','audio','medical'];
function install(app,{sql,requireAuth}){
 async function ensureSchema(){
  await sql`CREATE TABLE IF NOT EXISTS dom_specialist_assignments (
   id UUID PRIMARY KEY,owner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
   specialist_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,context TEXT NOT NULL,purpose TEXT NOT NULL,
   valid_from TIMESTAMPTZ NOT NULL DEFAULT now(),valid_until TIMESTAMPTZ NOT NULL,
   revoked_at TIMESTAMPTZ,created_by UUID REFERENCES users(id) ON DELETE SET NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT now())`;
  await sql`CREATE TABLE IF NOT EXISTS dom_personal_grants (
   id UUID PRIMARY KEY,assignment_id UUID NOT NULL REFERENCES dom_specialist_assignments(id) ON DELETE CASCADE,
   owner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,recipient_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
   scopes TEXT[] NOT NULL,data_from TIMESTAMPTZ,data_until TIMESTAMPTZ,future_data BOOLEAN NOT NULL DEFAULT false,
   issued_at TIMESTAMPTZ NOT NULL DEFAULT now(),expires_at TIMESTAMPTZ NOT NULL,revoked_at TIMESTAMPTZ,
   notice_version TEXT NOT NULL,purpose TEXT NOT NULL)`;
  await sql`CREATE INDEX IF NOT EXISTS dom_grants_recipient ON dom_personal_grants(owner_id,recipient_id)`;
  await sql`CREATE TABLE IF NOT EXISTS dom_privacy_events (
   id BIGSERIAL PRIMARY KEY,actor_id UUID,subject_id UUID,action TEXT NOT NULL,reference_id UUID,
   created_at TIMESTAMPTZ NOT NULL DEFAULT now())`;
 }
 async function event(actor,subject,action,ref){await sql`INSERT INTO dom_privacy_events(actor_id,subject_id,action,reference_id) VALUES(${actor},${subject},${action},${ref})`;}
 const route=(method,path,fn)=>app[method](path,requireAuth,async(req,res)=>{
  try{await fn(req,res)}catch(e){res.status(503).json({error:'Privacy operation unavailable'});}
 });
 async function grants(owner,recipient,scope){
  return sql`SELECT g.* FROM dom_personal_grants g JOIN dom_specialist_assignments a ON a.id=g.assignment_id
   JOIN users u ON u.id=g.owner_id JOIN users r ON r.id=g.recipient_id
   WHERE g.owner_id=${owner} AND g.recipient_id=${recipient} AND ${scope}=ANY(g.scopes)
   AND a.owner_id=g.owner_id AND a.specialist_id=g.recipient_id
   AND a.revoked_at IS NULL AND a.valid_from<=now() AND a.valid_until>now()
   AND g.revoked_at IS NULL AND g.expires_at>now() AND u.deleted_at IS NULL AND r.deleted_at IS NULL AND r.role='specialist'`;
 }
 function covers(g,date){
  const d=new Date(date).getTime();if(!Number.isFinite(d))return false;
  return (!g.data_from||d>=new Date(g.data_from).getTime())&&(!g.data_until||d<=new Date(g.data_until).getTime())&&(g.future_data||d<=new Date(g.issued_at).getTime());
 }
 async function rows(owner,recipient,scope,data,dateKey){
  if(owner===recipient)return data;
  const active=await grants(owner,recipient,scope);
  return data.filter(row=>active.some(g=>covers(g,row[dateKey])));
 }
 route('post','/api/privacy/assignments',async(req,res)=>{
  if(!['superadmin','founder'].includes(req.user.role))return res.sendStatus(403);
  const {owner_id,specialist_id,context,purpose,valid_until}=req.body||{};
  const until=new Date(valid_until),now=Date.now();
  if(!context||!purpose||String(context).length>160||String(purpose).length>500||!Number.isFinite(+until)||+until<=now||+until>now+366*86400000)return res.sendStatus(400);
  const peers=await sql`SELECT id,role FROM users WHERE id IN (${owner_id},${specialist_id}) AND deleted_at IS NULL`;
  if(!peers.some(p=>p.id===owner_id)||!peers.some(p=>p.id===specialist_id&&p.role==='specialist')||owner_id===specialist_id)return res.sendStatus(400);
  const id=crypto.randomUUID();
  await sql`INSERT INTO dom_specialist_assignments(id,owner_id,specialist_id,context,purpose,valid_until,created_by)
   VALUES(${id},${owner_id},${specialist_id},${String(context)},${String(purpose)},${until.toISOString()},${req.user.id})`;
  await event(req.user.id,owner_id,'assignment_created',id);res.status(201).json({id});
 });
 route('delete','/api/privacy/assignments/:id',async(req,res)=>{
  if(!['superadmin','founder'].includes(req.user.role))return res.sendStatus(403);
  const a=await sql`UPDATE dom_specialist_assignments SET revoked_at=now() WHERE id=${req.params.id} RETURNING owner_id`;
  if(!a.length)return res.sendStatus(404);await event(req.user.id,a[0].owner_id,'assignment_revoked',req.params.id);res.json({ok:true});
 });
 route('get','/api/privacy/assignment-candidates',async(req,res)=>{
  if(!['superadmin','founder'].includes(req.user.role))return res.sendStatus(403);
  const q=String(req.query.q||'').trim();if(q.length<2)return res.json({users:[]});
  const users=await sql`SELECT u.id,u.display_name,u.role,p.handle FROM users u
   LEFT JOIN dom_profile_settings p ON p.user_id=u.id WHERE u.deleted_at IS NULL
    AND (u.display_name ILIKE ${'%'+q+'%'} OR p.handle ILIKE ${'%'+q+'%'})
    AND (${req.query.kind!=='specialists'} OR u.role='specialist') LIMIT 20`;
  res.json({users});
 });
 route('get','/api/privacy/assignments',async(req,res)=>{
  if(!['superadmin','founder'].includes(req.user.role))return res.sendStatus(403);
  const assignments=await sql`SELECT a.id,a.context,a.purpose,a.valid_until,u.display_name AS owner_name,s.display_name AS specialist_name
   FROM dom_specialist_assignments a JOIN users u ON u.id=a.owner_id JOIN users s ON s.id=a.specialist_id
   WHERE a.revoked_at IS NULL AND a.valid_until>now() AND u.deleted_at IS NULL AND s.deleted_at IS NULL
   ORDER BY a.created_at DESC LIMIT 100`;
  res.json({assignments});
 });
 route('get','/api/privacy/access',async(req,res)=>{
  const assignments=await sql`SELECT a.*,u.display_name AS recipient_name FROM dom_specialist_assignments a JOIN users u ON u.id=a.specialist_id
   WHERE a.owner_id=${req.user.id} AND a.revoked_at IS NULL AND a.valid_until>now() AND u.deleted_at IS NULL ORDER BY a.created_at DESC`;
  const permissions=await sql`SELECT g.*,u.display_name AS recipient_name,a.context,(a.revoked_at IS NULL AND a.valid_from<=now() AND a.valid_until>now() AND u.deleted_at IS NULL AND u.role='specialist') AS assignment_active FROM dom_personal_grants g
   JOIN users u ON u.id=g.recipient_id JOIN dom_specialist_assignments a ON a.id=g.assignment_id
   WHERE g.owner_id=${req.user.id} ORDER BY g.issued_at DESC`;
  res.json({notice_version:'dom-personal-access-v1',assignments,grants:permissions,can_manage:['superadmin','founder'].includes(req.user.role),is_specialist:req.user.role==='specialist'});
 });
 route('get','/api/privacy/clients',async(req,res)=>{
  if(req.user.role!=='specialist')return res.sendStatus(403);
  const clients=await sql`SELECT DISTINCT a.owner_id,u.display_name,a.context,g.scopes FROM dom_specialist_assignments a
   JOIN users u ON u.id=a.owner_id JOIN dom_personal_grants g ON g.assignment_id=a.id
   WHERE a.specialist_id=${req.user.id} AND g.recipient_id=${req.user.id} AND g.owner_id=a.owner_id
    AND a.revoked_at IS NULL AND a.valid_from<=now() AND a.valid_until>now() AND u.deleted_at IS NULL
    AND g.revoked_at IS NULL AND g.expires_at>now()`;
  res.json({clients});
 });
 route('get','/api/privacy/clients/:id/audio',async(req,res)=>{
  if(!(await grants(req.params.id,req.user.id,'audio')).length)return res.sendStatus(403);
  const audio=await sql`SELECT a.entry_id,a.duration_sec,a.created_at FROM point_ab_audio a
   JOIN point_ab_entries e ON e.id=a.entry_id WHERE e.user_id=${req.params.id} ORDER BY a.created_at DESC LIMIT 100`;
  res.json({audio:await rows(req.params.id,req.user.id,'audio',audio,'created_at')});
 });
 route('post','/api/privacy/grants',async(req,res)=>{
  const b=req.body||{},scopes=Array.isArray(b.scopes)?[...new Set(b.scopes)]:[];
  const until=new Date(b.expires_at),from=b.data_from?new Date(b.data_from):null,to=b.data_until?new Date(b.data_until):null;
  if(b.notice_version!=='dom-personal-access-v1'||!scopes.length||scopes.some(s=>!SCOPES.includes(s))||!Number.isFinite(+until)||+until<=Date.now()||(from&&!Number.isFinite(+from))||(to&&!Number.isFinite(+to))||(from&&to&&+from>+to)||typeof b.future_data!=='boolean')return res.sendStatus(400);
  const id=crypto.randomUUID();
  const inserted=await sql`WITH issued AS (INSERT INTO dom_personal_grants(id,assignment_id,owner_id,recipient_id,scopes,data_from,data_until,future_data,expires_at,notice_version,purpose)
   SELECT ${id},a.id,a.owner_id,a.specialist_id,${scopes}::text[],${from?.toISOString()||null},${to?.toISOString()||null},${b.future_data},${until.toISOString()},'dom-personal-access-v1',a.purpose
   FROM dom_specialist_assignments a JOIN users u ON u.id=a.specialist_id WHERE a.id=${b.assignment_id} AND a.owner_id=${req.user.id}
    AND a.revoked_at IS NULL AND a.valid_from<=now() AND a.valid_until>=${until.toISOString()} AND u.deleted_at IS NULL AND u.role='specialist' RETURNING id),
   logged AS (INSERT INTO dom_privacy_events(actor_id,subject_id,action,reference_id)
    SELECT ${req.user.id},${req.user.id},'grant_issued',id FROM issued) SELECT id FROM issued`;
  if(!inserted.length)return res.sendStatus(403);
  res.status(201).json({id});
 });
 route('delete','/api/privacy/grants/:id',async(req,res)=>{
  const changed=await sql`WITH revoked AS (UPDATE dom_personal_grants SET revoked_at=COALESCE(revoked_at,now()) WHERE id=${req.params.id} AND owner_id=${req.user.id} RETURNING id),
   logged AS (INSERT INTO dom_privacy_events(actor_id,subject_id,action,reference_id) SELECT ${req.user.id},${req.user.id},'grant_revoked',id FROM revoked) SELECT id FROM revoked`;
  if(!changed.length)return res.sendStatus(404);res.json({ok:true});
 });
 return {ensureSchema,grants,rows,covers};
}
module.exports={install};
