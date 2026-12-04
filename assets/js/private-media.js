(function(){
 'use strict';
 var urls=new Set();
 function cleanup(){urls.forEach(function(url){URL.revokeObjectURL(url);});urls.clear();}
 window.addEventListener('pagehide',cleanup);
 window.addEventListener('dom-session-cleared',cleanup);
 window.addEventListener('storage',function(e){if(e.key==='na_token')cleanup();});
 document.addEventListener('click',async function(event){
  var link=event.target.closest('[data-private-file]');if(!link)return;
  event.preventDefault();
  var path=link.getAttribute('data-private-file');
  if(!/^\/api\/private-files\/[a-f0-9-]{36}$/.test(path))return;
  var token=localStorage.getItem('na_token');if(!token)return;
  var tab=window.open('about:blank','_blank');if(tab)tab.opener=null;
  try {
   var response=await fetch((window.AUTH_API||'https://neuroattention-api-production.up.railway.app')+path,{headers:{Authorization:'Bearer '+token},cache:'no-store'});
   if(!response.ok)throw Error('Access denied or file unavailable');
   var blob=await response.blob();
   if(token!==localStorage.getItem('na_token'))throw Error('Session changed');
   var url=URL.createObjectURL(blob);urls.add(url);
   if(tab)tab.location.href=url;else {var a=document.createElement('a');a.href=url;a.download=link.textContent||'file';a.click();}
  }catch(e){if(tab)tab.close();link.textContent='File unavailable / Файл недоступен / Archivo no disponible';}
 });
})();
