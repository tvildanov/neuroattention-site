'use strict';
const crypto=require('node:crypto');
// Registry + authenticated proxy. All new private objects use the private bucket.
function install(app,{sql,requireAuth,put,get,remove,bucket}) {
 async function ensureSchema(){
  await sql`CREATE TABLE IF NOT EXISTS dom_private_files (
   id UUID PRIMARY KEY,owner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
   context_kind TEXT NOT NULL,context_id TEXT NOT NULL,object_key TEXT NOT NULL UNIQUE,
   bucket TEXT,filename TEXT NOT NULL,mime_type TEXT NOT NULL,size_bytes BIGINT NOT NULL,sha256 TEXT NOT NULL,
   state TEXT NOT NULL DEFAULT 'pending',created_at TIMESTAMPTZ NOT NULL DEFAULT now(),deleted_at TIMESTAMPTZ)`;
  await sql`ALTER TABLE dom_private_files ADD COLUMN IF NOT EXISTS bucket TEXT`;
 }
 async function save({owner,kind,context,name,mime,buffer}){
  if(!bucket())throw Error('Private storage unavailable');
  const allowed=['video/webm','audio/webm','audio/ogg','audio/mpeg','application/pdf','image/png','image/jpeg','text/plain'];
  if(!allowed.includes(mime))throw Error('Unsupported private file type');
  const prefix=buffer.subarray(0,12);
  if((mime==='application/pdf'&&!prefix.toString().startsWith('%PDF-'))||
     (mime==='image/png'&&!prefix.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))||
     (mime==='image/jpeg'&&!(prefix[0]===255&&prefix[1]===216))||
     (mime.endsWith('/webm')&&!prefix.subarray(0,4).equals(Buffer.from([26,69,223,163]))))throw Error('File content does not match type');
  const id=crypto.randomUUID(),key='private/'+owner+'/'+id;
  await sql`INSERT INTO dom_private_files(id,owner_id,context_kind,context_id,object_key,bucket,filename,mime_type,size_bytes,sha256)
   VALUES(${id},${owner},${kind},${String(context)},${key},${bucket()},${String(name).slice(0,160)},${mime},${buffer.length},${crypto.createHash('sha256').update(buffer).digest('hex')})`;
  try {
   await put(key,buffer,mime);
   await sql`UPDATE dom_private_files SET state='ready' WHERE id=${id}`;
   return {url:'/api/private-files/'+id,id};
  }catch(e){await sql`UPDATE dom_private_files SET state='failed' WHERE id=${id}`;throw Error('Private upload failed; retry required');}
 }
 async function eraseForOwner(owner){
  const files=await sql`UPDATE dom_private_files SET state='deleting' WHERE owner_id=${owner} RETURNING id,object_key,bucket`;
  for(const file of files){
   if(!bucket()||!file.bucket)throw Error('Private deletion awaiting storage metadata');
   await remove(file.object_key,file.bucket); // failure preserves registry and retries on next deletion attempt
   await sql`DELETE FROM dom_private_files WHERE id=${file.id} AND owner_id=${owner}`;
  }
 }
 app.get('/api/private-files/:id',requireAuth,async(req,res)=>{
  try {
   const [file]=await sql`SELECT f.* FROM dom_private_files f JOIN users u ON u.id=f.owner_id WHERE f.id=${req.params.id} AND u.deleted_at IS NULL AND f.state='ready' AND f.deleted_at IS NULL`;
   if(!file)return res.sendStatus(404);
   // Room attachments follow current room membership, including the original recorder.
   if(file.context_kind==='room'){
    const member=await sql`SELECT 1 FROM chat_room_members WHERE room_id=${Number(file.context_id)} AND user_id=${req.user.id}`;
    if(!member.length)return res.sendStatus(404);
   }else if(file.owner_id!==req.user.id)return res.sendStatus(404);
   if(!file.bucket)return res.sendStatus(503);
   const result=await get(file.object_key,req.headers.range,file.bucket);
   res.set({'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Content-Type':file.mime_type,'Content-Disposition':"attachment; filename*=UTF-8''"+encodeURIComponent(file.filename),'Accept-Ranges':'bytes'});
   if(result.ContentRange)res.status(206).set('Content-Range',result.ContentRange);
   if(result.ContentLength!==undefined)res.set('Content-Length',String(result.ContentLength));
   const stream=result.Body;
   if(stream?.pipe)stream.on('error',()=>res.destroy()).pipe(res);else res.send(Buffer.from(await stream.transformToByteArray()));
  }catch(e){res.status(e.name==='InvalidRange'?416:503).end();}
 });
 return {save,ensureSchema,eraseForOwner};
}
module.exports={install};
