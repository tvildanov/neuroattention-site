'use strict';
// Local-only browser test; no external requests or real user data.
const {chromium}=require('playwright'),assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..'),out=process.env.DOM_PLATFORM_SCREENSHOTS||'/tmp/dom-platform-screens';
fs.mkdirSync(out,{recursive:true});
const server=http.createServer((req,res)=>{let p;try{p=path.resolve(root,'.'+decodeURIComponent(new URL(req.url,'http://local').pathname));if(!p.startsWith(root+path.sep))throw Error();const b=fs.readFileSync(p);res.setHeader('Content-Type',p.endsWith('.js')?'text/javascript':p.endsWith('.css')?'text/css':p.endsWith('.html')?'text/html':p.endsWith('.json')?'application/json':p.endsWith('.png')?'image/png':p.endsWith('.svg')?'image/svg+xml':'application/octet-stream');res.end(b)}catch{res.writeHead(404);res.end()}});
(async()=>{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined,args:['--no-sandbox','--disable-dev-shm-usage','--disable-gpu']});
 try{for(const [size,width,height] of [['desktop',1440,950],['mobile',390,844]]){
 const page=await browser.newPage({viewport:{width,height},deviceScaleFactor:1});let errors=[];page.on('pageerror',error=>errors.push(error.message));await page.route('**/*',r=>r.request().url().startsWith(origin)?r.continue():r.abort());
 const nav=key=>page.locator((size==='mobile'?'.dp-mobile-nav':'.dp-nav')+' [data-route="'+key+'"]');
 await page.goto(origin+'/platform.html?demo=1');await page.getByRole('heading',{name:'Сегодня',exact:true}).waitFor();
 await page.waitForFunction(()=>Array.from(document.querySelectorAll('.dp-logo')).every(n=>n.complete&&n.naturalWidth>0));
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));await page.screenshot({path:out+'/'+size+'-today.png',fullPage:true});
 await nav('gnosis').click();await page.getByRole('heading',{name:'Обзор библиотеки'}).waitFor();
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));await page.screenshot({path:out+'/'+size+'-gnosis.png',fullPage:true});
 await page.getByRole('button',{name:'Граф 2D'}).click();await page.locator('[data-gn-node]').first().waitFor();assert.equal(await page.locator('[data-gn-node]').count(),7);
 await page.locator('[data-gn-node="kv_demo_attention"]').click();await page.getByRole('button',{name:'Открыть файл'}).click();await page.getByRole('heading',{name:'Основы внимания',exact:true}).waitFor();
 assert.ok(await page.getByText('Обратные ссылки').isVisible());await page.getByRole('button',{name:'Граф 2D'}).click();
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));await page.screenshot({path:out+'/'+size+'-graph.png',fullPage:true});
 await nav('chora').click();await page.getByRole('button',{name:'+  Захватить'}).first().click();
 await page.getByPlaceholder('Мысль, вопрос, идея, намерение…').fill('Хочу проверить тест\nЗадача: сделать запись\nПочему?');
 await page.getByRole('button',{name:'Сохранить оригинал'}).click();await page.getByRole('dialog',{name:'Исходник и разбор'}).waitFor();assert.equal(await page.locator('.dp-dialog .dp-item').count(),3);
 await page.locator('.dp-dialog input[type=date]').first().fill('2026-12-30');await page.getByRole('button',{name:'Подтвердить разбор'}).click();await page.getByRole('dialog').waitFor({state:'detached'});
 await page.getByRole('button',{name:'Сегодня',exact:true}).click();assert.ok(await page.getByRole('heading',{name:'Хочу проверить тест'}).isVisible());
 await nav('chora').click();await page.getByRole('button',{name:'Входящие и записи'}).click();
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));await page.screenshot({path:out+'/'+size+'-chora.png',fullPage:true});
 await nav('path').click();await page.getByRole('button',{name:'Повернуть ↷'}).click();assert.ok(await page.locator('.dp-time').isVisible());assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));await page.screenshot({path:out+'/'+size+'-path.png',fullPage:true});await page.getByRole('button',{name:'Список',exact:true}).click();assert.ok(await page.getByRole('button',{name:/Приседания · 40/}).isVisible());
 await nav('today').click();await page.getByRole('button',{name:'+ Создать кнопку'}).click();await page.getByLabel('Название').fill('Тест кнопки');await page.getByRole('button',{name:'Сохранить кнопку'}).click();assert.ok(await page.getByRole('heading',{name:'Тест кнопки'}).isVisible());
 const widthCheck=await page.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth}));assert.ok(widthCheck.scroll<=widthCheck.width+1,JSON.stringify(widthCheck));assert.deepEqual(errors,[]);
 await page.close();console.log(size+' PLATFORM_BROWSER_PASS capture/review, due, search/graph/note, path, shortcuts, no page errors or page overflow');
 }
 if(process.env.DOM_PLATFORM_LIVE_FIXTURE==='1'){
 const api='http://127.0.0.1:4318';
 const login=async role=>(await fetch(api+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'qa-'+role+'@example.invalid',password:'local-scenario-password'})}).then(r=>r.json())).token;
 const a=await login('user'),b=await login('owner-b');assert.ok(a&&b);
 const page=await browser.newPage({viewport:{width:390,height:844}});
 await page.route('https://neuroattention-api-production.up.railway.app/**',async route=>{
  const rq=route.request();const headers=await rq.allHeaders();delete headers.host;delete headers.origin;const url=api+new URL(rq.url()).pathname+new URL(rq.url()).search;
  const resp=await fetch(url,{method:rq.method(),headers,body:rq.postData()||undefined});
  await route.fulfill({status:resp.status,headers:{'Content-Type':'application/json','Access-Control-Allow-Origin':'*','Cache-Control':resp.headers.get('cache-control')||'no-store'},body:await resp.text()});
 });
 await page.goto(origin+'/platform.html');
 await page.evaluate(t=>localStorage.setItem('na_token',t),a);
 await page.reload();
 await page.getByRole('heading',{name:'Сегодня',exact:true}).waitFor();
 await page.getByRole('button',{name:'+  Захватить'}).click();
 await page.getByPlaceholder('Мысль, вопрос, идея, намерение…').fill('SYNTHETIC BROWSER OWNER A');
 await page.getByRole('button',{name:'Сохранить оригинал'}).click();
 await page.getByRole('dialog',{name:'Исходник и разбор'}).waitFor();
 await page.getByRole('button',{name:'Подтвердить разбор'}).click();
 await page.getByRole('dialog').waitFor({state:'detached'});
 await page.locator('.dp-mobile-nav [data-route=gnosis]').click();
 await page.getByRole('heading',{name:'Закрытая библиотека'}).waitFor();
 await page.locator('.dp-mobile-nav [data-route=chora]').click();
 assert.ok(await page.getByText('SYNTHETIC BROWSER OWNER A',{exact:true}).isVisible());
 await page.reload();await page.getByText('SYNTHETIC BROWSER OWNER A',{exact:true}).waitFor();
 await page.evaluate(()=>navigator.serviceWorker.ready);const manifest=await page.evaluate(async()=>fetch('/manifest.json').then(r=>r.json()));assert.equal(manifest.display,'standalone');assert.equal(manifest.start_url,'/platform.html');
 for(const icon of manifest.icons)assert.equal((await page.request.get(origin+icon.src)).status(),200);
 const cache=await page.evaluate(async()=>Promise.all((await caches.keys()).map(async k=>(await (await caches.open(k)).keys()).map(x=>x.url))).then(x=>x.flat()));assert.ok(cache.every(x=>!x.includes('/api/')));
 await page.getByRole('button',{name:'Выйти'}).click();await page.getByRole('heading',{name:'Личное пространство'}).waitFor();assert.equal(await page.evaluate(()=>localStorage.getItem('na_token')),null);
 await page.evaluate(t=>localStorage.setItem('na_token',t),b);await page.reload();await page.locator('.dp-mobile-nav [data-route=chora]').click();assert.equal(await page.getByText('SYNTHETIC BROWSER OWNER A',{exact:true}).count(),0);
 console.log('PLATFORM_LIVE_FIXTURE_PASS existing login, owner-only source persistence, GNOSIS denial, account switch, logout, manifest/icons/SW, no cached API');
 await page.close();
 }
 }finally{await browser.close();server.close()}
})().catch(e=>{console.error(e);server.close();process.exitCode=1});
