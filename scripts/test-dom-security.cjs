'use strict';
// Real HTTP handlers + PostgreSQL-compatible isolated fixture. No production requests.
const {spawn}=require('node:child_process');
const path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..'),base='http://127.0.0.1:4318';
const server=spawn(process.execPath,[path.join(__dirname,'fixtures/dom-account-server.cjs')],{env:{...process.env,DOM_ACCOUNT_TEST_INBOX:process.env.DOM_ACCOUNT_TEST_INBOX||'/tmp/dom-security-test-mail.json'},stdio:['ignore','pipe','pipe']});
let ready=false,logs='';
const timer=setTimeout(()=>{console.error(logs.slice(-5000));server.kill();process.exit(1)},90000);
server.stdout.on('data',async chunk=>{
 logs+=chunk;
 if(ready||!logs.includes('ACCOUNT_FIXTURE_READY'))return;
 ready=true;
 try {
  const call=async(method,url,token,body,extra={})=>fetch(base+url,{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),'Content-Type':'application/json',...extra},body:body===undefined?undefined:JSON.stringify(body)});
  const login=async email=>{const r=await call('POST','/api/auth/login',null,{email,password:'local-scenario-password'});assert.equal(r.status,200);return r.json()};
  const owner=await login('qa-owner-a@example.invalid'),other=await login('qa-user@example.invalid');
  const jwt=require('../api/node_modules/jsonwebtoken');
  for(const token of [jwt.sign({sub:owner.user.id},'fixture-only'),jwt.sign({sub:owner.user.id,purpose:'wear_oauth_state'},'fixture-only'),jwt.sign({sub:owner.user.id,purpose:'access'},'fixture-only',{algorithm:'HS384',issuer:'dom-api',audience:'dom-account',jwtid:crypto.randomUUID()})]){
   assert.equal((await call('GET','/api/auth/me',token)).status,401);
  }
  assert.equal((await call('GET','/api/pointab/audio/'+crypto.randomUUID())).status,401);
  for(const route of ['diary','neuromap','progress','diagnoses'])assert.equal((await call('GET','/api/admin/users/'+other.user.id+'/'+route,owner.token)).status,403);
  const saved=await call('POST','/api/pointab/save',owner.token,{point_a:{},point_b:{}});
  // Save contract returns entry id; use latest so this check stays independent of response layout.
  assert.ok(saved.ok,await saved.text());
  const latest=await call('GET','/api/pointab/latest',owner.token).then(r=>r.json());
  const entry=latest.entry.id,bytes=Buffer.from('synthetic-audio');
  assert.equal((await call('POST','/api/pointab/audio',owner.token,{entry_id:entry,audio_base64:bytes.toString('base64'),mime_type:'audio/webm'})).status,200);
  assert.equal((await call('GET','/api/pointab/audio/'+entry,other.token)).status,404);
  const audio=await call('GET','/api/pointab/audio/'+entry,owner.token,undefined,{Range:'bytes=2-5'});
  assert.equal(audio.status,206);assert.equal(await audio.text(),'nthe');
  assert.match(audio.headers.get('cache-control'),/no-store/);
  const {session}=await call('POST','/api/joint-practice',owner.token,{invitee_ids:[other.user.id]}).then(r=>r.json());
  const at='/api/joint-practice/'+session.id;
  assert.equal((await call('GET',at+'/messages',other.token)).status,403);
  assert.equal((await call('POST',at+'/join',other.token,{})).status,200);
  assert.equal((await call('GET',at+'/messages',other.token)).status,200);
  const stranger=await login('qa-admin@example.invalid');
  assert.equal((await call('POST',at+'/join',stranger.token,{})).status,403);
  assert.equal((await call('POST',at+'/messages',stranger.token,{body:'denied'})).status,403);
  assert.equal((await call('POST',at+'/leave',other.token,{})).status,200);
  assert.equal((await call('GET',at+'/messages',other.token)).status,403);
  const specialist=await login('qa-specialist@example.invalid');
  const assignmentResponse=await call('POST','/api/privacy/assignments',owner.token,{owner_id:other.user.id,specialist_id:specialist.user.id,context:'synthetic-program',purpose:'Synthetic progress review',valid_until:new Date(Date.now()+86400000).toISOString()});
  assert.equal(assignmentResponse.status,201);const assignment=await assignmentResponse.json();
  const diaryPath='/api/admin/users/'+other.user.id+'/diary';
  assert.equal((await call('GET',diaryPath,specialist.token)).status,403);
  const grantBody={assignment_id:assignment.id,scopes:['progress'],data_from:null,data_until:null,future_data:false,expires_at:new Date(Date.now()+3600000).toISOString(),notice_version:'dom-personal-access-v1'};
  assert.equal((await call('POST','/api/privacy/grants',owner.token,grantBody)).status,403);
  assert.equal((await call('POST','/api/privacy/grants',other.token,grantBody)).status,201);
  assert.equal((await call('GET',diaryPath,specialist.token)).status,403);
  assert.equal((await call('POST','/api/diary/save',other.token,{date_key:'2026-12-04',text:'Synthetic private diary'})).status,200);
  const diaryGrant=await call('POST','/api/privacy/grants',other.token,{...grantBody,scopes:['diary'],future_data:true});
  assert.equal(diaryGrant.status,201);const permission=await diaryGrant.json();
  const shared=await call('GET',diaryPath,specialist.token);assert.equal(shared.status,200);assert.equal((await shared.json()).entries[0].text,'Synthetic private diary');
  assert.equal((await call('GET',diaryPath,stranger.token)).status,403);
  assert.equal((await call('DELETE','/api/privacy/grants/'+permission.id,owner.token)).status,404);
  assert.equal((await call('DELETE','/api/privacy/grants/'+permission.id,other.token)).status,200);
  assert.equal((await call('GET',diaryPath,specialist.token)).status,403);
  assert.equal((await call('POST','/api/privacy/grants',other.token,{...grantBody,scopes:['diary'],data_until:'2020-01-01T00:00:00.000Z',future_data:false})).status,201);
  const historical=await call('GET',diaryPath,specialist.token).then(r=>r.json());assert.equal(historical.entries.length,0);
  assert.equal((await call('DELETE','/api/privacy/assignments/'+assignment.id,owner.token)).status,200);
  assert.equal((await call('GET',diaryPath,specialist.token)).status,403);
  const old=owner.token;
  assert.equal((await call('POST','/api/auth/logout',old,{})).status,200);
  assert.equal((await call('GET','/api/auth/me',old)).status,401);
  assert.equal((await call('GET','/api/pointab/audio/'+entry,old)).status,401);
  const fresh=await login('qa-owner-a@example.invalid');
  assert.equal((await call('GET','/api/auth/me',fresh.token)).status,200);
  // Exercise reset through SMTP fixture, including concurrent single-use consumption.
  await call('POST','/api/auth/forgot',null,{email:'qa-owner-a@example.invalid'});
  const mail=JSON.parse(require('fs').readFileSync(process.env.DOM_ACCOUNT_TEST_INBOX||'/tmp/dom-security-test-mail.json'));
  const code=mail.html.match(/\?reset=([a-f0-9]+)/)[1];
  const resets=await Promise.all([1,2].map(()=>call('POST','/api/auth/reset',null,{token:code,password:'replacement-fixture-password'})));
  assert.deepEqual(resets.map(r=>r.status).sort(),[200,400]);
  assert.equal((await call('GET','/api/auth/me',fresh.token)).status,401);
  console.log('PASS: real HTTP session, purpose, owner audio/range, staff denial, invitation/join/leave, scoped assignment/grant/time-range/revocation, logout and concurrent reset checks');
  clearTimeout(timer);server.kill();
 }catch(e){console.error(e);console.error(logs.slice(-3000));process.exitCode=1;clearTimeout(timer);server.kill();}
});
server.stderr.on('data',c=>{logs+=c});
server.on('exit',code=>{if(!ready){console.error(logs.slice(-5000));process.exitCode=1;}clearTimeout(timer)});
