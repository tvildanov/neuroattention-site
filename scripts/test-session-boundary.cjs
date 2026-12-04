'use strict';
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const source=fs.readFileSync(require('node:path').join(__dirname,'../assets/js/session-boundary.js'),'utf8');
function setup(fetch){let current='owner-u';const window={fetch,addEventListener(){},location:{href:'https://fixture.invalid/account.html',origin:'https://fixture.invalid',reload(){}}};vm.runInNewContext(source,{window,localStorage:{getItem:()=>current},Headers,Request,URL,DOMException,document:{documentElement:{style:{}}}});return {window,set:value=>current=value};}
(async()=>{
 const html=fs.readFileSync(require('node:path').join(__dirname,'../account.html'),'utf8');
 const setter=html.slice(html.indexOf('function naSetAuth('),html.indexOf('function naClearAuth('));
 const cache=new Map([['na_token','owner-u'],['na_diary_data','synthetic-u']]);let reloads=0;
 const context={localStorage:{getItem:k=>cache.get(k)||null,setItem:(k,v)=>cache.set(k,v)},naGetToken:()=>cache.get('na_token'),naClearAuth:()=>{cache.clear();},document:{documentElement:{style:{}}},window:{location:{reload(){reloads++;}}}};
 vm.runInNewContext(setter,context);
 assert.equal(context.naSetAuth('owner-v',{id:'v'}),false);assert.equal(reloads,1);assert.equal(cache.get('na_diary_data'),undefined);assert.equal(cache.get('na_token'),'owner-v');
 assert.equal(context.naSetAuth('owner-v',{id:'v'}),true);assert.equal(reloads,1);
 let deliver;const delayed=setup(()=>new Promise(r=>deliver=r));const request=delayed.window.fetch('https://fixture.invalid/api/diary',{headers:{Authorization:'Bearer owner-u'}});delayed.set('owner-v');deliver(Response.json({private:'synthetic-u'}));await assert.rejects(request,e=>e.name==='AbortError');
 let push;const stream=new ReadableStream({start(controller){push=controller;}}),slowBody=setup(async()=>new Response(stream,{headers:{'Content-Type':'application/json'}}));const response=await slowBody.window.fetch('https://fixture.invalid/api/diary',{headers:{Authorization:'Bearer owner-u'}});const body=response.json();slowBody.set(null);push.enqueue(new TextEncoder().encode('{"private":"synthetic-u"}'));push.close();await assert.rejects(body,e=>e.name==='AbortError');
 const valid=setup(async()=>Response.json({ok:true}));assert.equal((await (await valid.window.fetch('https://fixture.invalid/api/diary',{headers:{Authorization:'Bearer owner-u'}})).json()).ok,true);
 const publicData=await valid.window.fetch('https://fixture.invalid/public');valid.set('owner-v');assert.equal((await publicData.json()).ok,true);
 console.log('SESSION_BOUNDARY_PASS delayed response/body rejected after account switch/logout; current-session and public requests retained');
})().catch(e=>{console.error(e);process.exitCode=1});
