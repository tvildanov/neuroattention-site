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
  if(buffer.length>(kind==='room'?500:12)*1024*1024)throw Error('Private file too large');
  mime=String(mime||'').split(';')[0].trim().toLowerCase();
  if(mime==='image/jpg')mime='image/jpeg';
  const extension=String(name).toLowerCase().split('.').pop();
  if(['txt','md','csv','json'].includes(extension)){
    if(kind==='room')throw Error('Recording content type required');
    const text=new TextDecoder('utf-8',{fatal:true}).decode(buffer);
    if(extension==='json'){try{JSON.parse(text);}catch{throw Error('Invalid JSON file');}}
    mime='text/plain'; // Never render uploaded markup or structured text as active HTML.
  }
  const formats={'video/webm':['webm'],'audio/webm':['webm'],'audio/ogg':['ogg'],'audio/mpeg':['mp3'],
    'video/mp4':['mp4'],'audio/mp4':['mp4','m4a'],'audio/wav':['wav'],'application/pdf':['pdf'],
    'image/png':['png'],'image/jpeg':['jpg','jpeg'],'image/gif':['gif'],'image/webp':['webp'],
    'text/plain':['txt','md','csv','json']};
  if(!formats[mime]?.includes(extension))throw Error('Unsupported private file type');
  if(kind==='room'&&!/^(audio|video)\//.test(mime))throw Error('Recording content type required');
  const prefix=buffer.subarray(0,12);
  if((mime==='application/pdf'&&!prefix.toString().startsWith('%PDF-'))||
     (mime==='image/png'&&!prefix.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))||
     (mime==='image/jpeg'&&!(prefix[0]===255&&prefix[1]===216))||
     (mime==='image/gif'&&!/^GIF8[79]a/.test(prefix.toString('ascii')))||
     (mime==='image/webp'&&!(prefix.subarray(0,4).toString()==='RIFF'&&prefix.subarray(8,12).toString()==='WEBP'))||
     ((mime==='video/mp4'||mime==='audio/mp4')&&prefix.subarray(4,8).toString()!=='ftyp')||
     (mime==='audio/wav'&&!(prefix.subarray(0,4).toString()==='RIFF'&&prefix.subarray(8,12).toString()==='WAVE'))||
     (mime.endsWith('/webm')&&!prefix.subarray(0,4).equals(Buffer.from([26,69,223,163]))))throw Error('File content does not match type');
  const stem=String(name).slice(0,String(name).lastIndexOf('.')).replace(/[\\/\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g,'_').slice(0,130)||'file';
  const filename=stem+'.'+extension;
  const id=crypto.randomUUID(),key='private/'+owner+'/'+id;
  await sql`INSERT INTO dom_private_files(id,owner_id,context_kind,context_id,object_key,bucket,filename,mime_type,size_bytes,sha256)
   VALUES(${id},${owner},${kind},${String(context)},${key},${bucket()},${filename},${mime},${buffer.length},${crypto.createHash('sha256').update(buffer).digest('hex')})`;
  try {
   await put(key,buffer,mime);
   await sql`UPDATE dom_private_files SET state='ready' WHERE id=${id}`;
   return {url:'/api/private-files/'+id,id,filename};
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
   res.set({'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Content-Type':file.mime_type==='text/plain'?'text/plain; charset=utf-8':file.mime_type,'Content-Disposition':"attachment; filename*=UTF-8''"+encodeURIComponent(file.filename),'Accept-Ranges':'bytes'});
   if(result.ContentRange)res.status(206).set('Content-Range',result.ContentRange);
   if(result.ContentLength!==undefined)res.set('Content-Length',String(result.ContentLength));
   const stream=result.Body;
   if(stream?.pipe)stream.on('error',()=>res.destroy()).pipe(res);else res.send(Buffer.from(await stream.transformToByteArray()));
  }catch(e){res.status(e.name==='InvalidRange'?416:503).end();}
 });
 return {save,ensureSchema,eraseForOwner};
}
module.exports={install};
