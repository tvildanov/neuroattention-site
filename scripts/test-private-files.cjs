'use strict';
const assert=require('node:assert/strict'),crypto=require('node:crypto'),{Readable}=require('node:stream');
const {PGlite}=require('@electric-sql/pglite'),express=require('../api/node_modules/express');
(async()=>{
 const db=new PGlite(),store=new Map();let failPut=false,failDelete=false,server;
 const owner=crypto.randomUUID(),other=crypto.randomUUID();
 const sql=async(parts,...values)=>(await db.query(parts.reduce((s,p,i)=>s+(i?'$'+i:'')+p,''),values)).rows;
 try{
  await db.exec('CREATE TABLE users(id UUID PRIMARY KEY,deleted_at TIMESTAMPTZ); CREATE TABLE chat_room_members(room_id INTEGER,user_id UUID);');
  await db.query('INSERT INTO users(id) VALUES($1),($2)',[owner,other]);
  const app=express(),files=require('../api/services/private-files').install(app,{sql,
   requireAuth:(req,res,next)=>{const id=req.headers.authorization?.slice(7);if(![owner,other].includes(id))return res.sendStatus(401);req.user={id};next();},
   bucket:()=>'fixture-private',
   put:async(key,buffer)=>{if(failPut)throw Error('fixture storage failure');store.set(key,buffer);},
   remove:async(key,bucket)=>{assert.equal(bucket,'fixture-private');if(failDelete)throw Error('fixture delete failure');store.delete(key);},
   get:async(key,range,bucket)=>{assert.equal(bucket,'fixture-private');const b=store.get(key);assert.ok(b);if(range){const [,start,end]=range.match(/^bytes=(\d+)-(\d+)$/);return {Body:Readable.from([b.subarray(+start,+end+1)]),ContentLength:+end-+start+1,ContentRange:'bytes '+start+'-'+end+'/'+b.length}}return {Body:Readable.from([b]),ContentLength:b.length};}
  });
  await files.ensureSchema();server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const base='http://127.0.0.1:'+server.address().port;
  const call=(url,id,headers={})=>fetch(base+url,{headers:{...(id?{Authorization:'Bearer '+id}:{}),...headers}});
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jf1sAAAAASUVORK5CYII=','base64');
  const own=await files.save({owner,kind:'monad-chat',context:crypto.randomUUID(),name:'synthetic.png',mime:'image/png',buffer:png});
  assert.equal((await call(own.url)).status,401);assert.equal((await call(own.url,other)).status,404);
  const ok=await call(own.url,owner);assert.equal(ok.status,200);assert.deepEqual(Buffer.from(await ok.arrayBuffer()),png);assert.match(ok.headers.get('content-disposition'),/^attachment/);assert.match(ok.headers.get('cache-control'),/no-store/);
  const partial=await call(own.url,owner,{Range:'bytes=2-5'});assert.equal(partial.status,206);assert.deepEqual(Buffer.from(await partial.arrayBuffer()),png.subarray(2,6));
  await db.query('INSERT INTO chat_room_members VALUES(501,$1),(501,$2)',[owner,other]);
  const room=await files.save({owner,kind:'room',context:501,name:'synthetic.webm',mime:'video/webm',buffer:Buffer.from([26,69,223,163,0,0,0,0])});assert.equal((await call(room.url,other)).status,200);
  await db.query('DELETE FROM chat_room_members WHERE user_id=$1',[other]);assert.equal((await call(room.url,other)).status,404);
  failPut=true;await assert.rejects(files.save({owner,kind:'monad-chat',context:'fixture',name:'failure.png',mime:'image/png',buffer:png}));
  assert.equal((await db.query("SELECT count(*)::int AS n FROM dom_private_files WHERE state='failed'")).rows[0].n,1);failPut=false;
  await assert.rejects(files.save({owner,kind:'monad-chat',context:'fixture',name:'active.svg',mime:'image/svg+xml',buffer:Buffer.from('<svg/>')}));
  const sharp=require('../api/node_modules/sharp');
  const validPng=await sharp({create:{width:2,height:2,channels:3,background:'#448866'}}).png().toBuffer();
  for(const format of ['gif','webp']){
   const buffer=await sharp(validPng)[format]().toBuffer();
   const asset=await files.save({owner,kind:'monad-chat',context:'formats',name:'fixture.'+format,mime:'image/'+format,buffer});
   assert.equal((await call(asset.url,owner)).status,200);
  }
  for(const [ext,mime,body] of [['md','text/markdown','# Private fixture'],['csv','text/csv','name,value\nfixture,1'],['json','application/json','{"fixture":true}']]){
   const asset=await files.save({owner,kind:'monad-chat',context:'formats',name:'fixture.'+ext,mime,buffer:Buffer.from(body)});
   const response=await call(asset.url,owner);assert.equal(response.status,200);assert.match(response.headers.get('content-type'),/^text\/plain/);assert.equal(await response.text(),body);
  }
  await assert.rejects(files.save({owner,kind:'monad-chat',context:'formats',name:'active.html',mime:'text/plain',buffer:Buffer.from('<script>fixture</script>')}));
  await assert.rejects(files.save({owner,kind:'monad-chat',context:'formats',name:'invalid.json',mime:'application/json',buffer:Buffer.from('{broken')}),/Invalid JSON file/);
  const long=await files.save({owner,kind:'monad-chat',context:'formats',name:'long-name-'.repeat(30)+'.png',mime:'image/png',buffer:validPng});
  assert.ok(long.filename.endsWith('.png'));assert.ok(long.filename.length<160);
  const independent=await files.save({owner:other,kind:'monad-chat',context:'other',name:'independent.png',mime:'image/png',buffer:png});
  failDelete=true;await assert.rejects(files.eraseForOwner(owner));assert.equal((await call(own.url,owner)).status,404);
  assert.ok((await db.query('SELECT object_key FROM dom_private_files WHERE owner_id=$1',[owner])).rows.length);
  failDelete=false;await files.eraseForOwner(owner);assert.equal((await db.query('SELECT id FROM dom_private_files WHERE owner_id=$1',[owner])).rows.length,0);assert.equal((await call(independent.url,other)).status,200);
  console.log('PRIVATE_FILES_PASS actual HTTP/SQL registry, owner/member/former-member, ranges, failed upload and deletion retry; synthetic object adapter only');
 }finally{if(server)await new Promise(r=>server.close(r));await db.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
