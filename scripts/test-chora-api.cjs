'use strict';
// Run against scripts/fixtures/dom-account-server.cjs with DOM_CHORA_ENABLED=1.
// All records and accounts are synthetic; never execute against production.
const assert=require('node:assert/strict'),crypto=require('node:crypto'),base='http://127.0.0.1:4318';
const call=async(method,url,token,body)=>{const r=await fetch(base+url,{method,headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:body?JSON.stringify(body):undefined});return {status:r.status,body:await r.json(),cache:r.headers.get('cache-control')}};
(async()=>{
 const login=async role=>(await call('POST','/api/auth/login',null,{email:'qa-'+role+'@example.invalid',password:'local-scenario-password'})).body.token;
 const a=await login('user'),b=await login('owner-b');assert.ok(a&&b);
 assert.equal((await call('GET','/api/chora/captures',null)).status,401);
 assert.match((await call('GET','/api/chora/captures',null)).cache,/no-store/);
 assert.equal((await call('GET','/api/chora/access',a)).status,200);
 const p={operation_id:crypto.randomUUID(),text:'Хочу изучить нейротехнологии\nЗадача: проверить конспект\nПочему это важно?',occurred_at:'2026-12-30T12:00:00Z'};
 const results=await Promise.all(Array.from({length:10},()=>call('POST','/api/chora/captures',a,p)));
 for(const x of results){assert.equal(x.status,200,JSON.stringify(x.body));assert.match(x.cache,/no-store/);assert.equal(x.body.receipt.stage,'S0')}
 const id=results[0].body.record.id;assert.equal(new Set(results.map(x=>x.body.record.id)).size,1);
 const route='/api/chora/captures/'+id;
 assert.equal((await call('POST','/api/chora/captures',a,{...p,text:'changed'})).status,409);
 assert.equal((await call('GET',route,b)).status,404);
 assert.equal((await call('GET','/api/observations/'+id,a)).status,404);
 const {record}= (await call('GET',route,a)).body;assert.equal(record.source.text,p.text);assert.equal(record.suggestions.length,3);assert.equal(record.reviewed,false);
 const items=record.suggestions.map((i,j)=>({...i,due:j===1?'2026-12-31':null,topic:'Demo'}));
 assert.equal((await call('PATCH',route+'/review',b,{version:0,items})).status,404);
 const r=await call('PATCH',route+'/review',a,{version:0,items});assert.equal(r.status,200,JSON.stringify(r.body));assert.equal(r.body.record.version,1);
 assert.equal(r.body.record.items.filter(x=>x.due!==null).length,1);
 assert.equal((await call('PATCH',route+'/review',a,{version:0,items})).status,409);
 const r2=await call('PATCH',route+'/review',a,{version:1,items:items.map((i,j)=>({...i,status:j===0?'working':i.status}))});assert.equal(r2.status,200);assert.equal(r2.body.record.version,2);assert.equal(r2.body.record.source.text,p.text);
 assert.equal((await call('DELETE',route,b)).status,404);
 assert.equal((await call('GET','/api/chora/captures',a)).body.records.filter(x=>x.id===id).length,1);
 assert.equal((await call('GET','/api/chora/captures',b)).body.records.some(x=>x.id===id),false);
 assert.equal((await call('DELETE',route,a)).status,200);assert.equal((await call('GET',route,a)).status,404);
 assert.equal((await call('POST','/api/chora/captures',a,p)).status,410);
 console.log('CHORA_API_PASS real fixture DB, x10 idempotent receipt, version conflicts, due optional, cross-account isolation, erasure, no-store');
})().catch(e=>{console.error(e);process.exitCode=1});
