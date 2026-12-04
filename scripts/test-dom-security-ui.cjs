'use strict';
const fs=require('node:fs'),assert=require('node:assert/strict'),{chromium}=require('playwright');
(async()=>{
 const html=fs.readFileSync(require('node:path').join(__dirname,'../account.html'),'utf8');
 // Execute the actual rendering blocks in Chromium with synthetic strings.
 const calendar=html.slice(html.indexOf('  dayEvents.forEach(function(ev){',html.indexOf('function renderDayEvents()')),html.indexOf('\n}\nfunction toggleCalEvent',html.indexOf('function renderDayEvents()')));
 const signups=html.slice(html.indexOf('      signups.forEach(function(u){'),html.indexOf('\n      // Sales by program',html.indexOf('      signups.forEach(function(u){')));
 const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||'/usr/bin/google-chrome',headless:true,args:['--no-sandbox']});
 try{
  const page=await browser.newPage();
  const bootstrap=html.match(/<script data-dom-auth-bootstrap>([\s\S]*?)<\/script>/)[1];
  await page.route('https://fixture.invalid/**',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><html><head><script>'+bootstrap+'</script></head><body></body></html>'}));
  await page.addInitScript(()=>{localStorage.setItem('na_diary_data','synthetic-old-account');localStorage.setItem('dom_theme','light');});
  await page.goto('https://fixture.invalid/account.html?magic=fixture-magic&reset=fixture-reset&keep=1');
  const codes=await page.evaluate(()=>({href:location.href,codes:window.__domAuthCodes,legacy:localStorage.getItem('na_diary_data'),theme:localStorage.getItem('dom_theme')}));
  assert.equal(codes.href,'https://fixture.invalid/account.html?keep=1');assert.equal(codes.codes.magic,'fixture-magic');assert.equal(codes.codes.reset,'fixture-reset');assert.equal(codes.legacy,null);assert.equal(codes.theme,'light');
  await page.setContent('<div id="events"></div><table><tbody id="signups"></tbody></table>');
  const result=await page.evaluate(({calendar,signups})=>{
   window.marker=0;
   const evil='<img src=x onerror="window.marker++">';
   const evts=document.getElementById('events'),dayEvents=[{id:"x');window.marker++;//",title:evil,time:evil,event_type:evil,duration:evil}];
   let selected;const toggleCalEvent=id=>selected=id,deleteCalEvent=id=>selected=id;
   eval(calendar);
   const tbody=document.getElementById('signups'),user={role:'superadmin'},ROLE_LABELS={},signupsData=[{id:"x');window.marker++;//",name:evil,email:evil,role:evil}];
   const t=(key,fallback)=>fallback,openUserDetail=id=>selected=id;
   eval(signups.replace('signups.forEach','signupsData.forEach'));
   tbody.querySelector('button').click();
   return {marker:window.marker,images:document.querySelectorAll('img').length,text:document.body.textContent,selected};
  },{calendar,signups});
  assert.equal(result.marker,0);assert.equal(result.images,0);assert.match(result.text,/<img src=x/);assert.match(result.selected,/window.marker/);
  console.log('PASS Chromium: calendar and admin table render stored markup as text; callbacks preserve IDs without inline JavaScript');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
