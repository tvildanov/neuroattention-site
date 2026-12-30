/* Existing cabinet entry: no identity or access changes. */
(function(){'use strict';
 const entry=document.createElement('div');entry.className='dp-account-entry';entry.hidden=true;
 for(const [label,url] of [['DOM Platform','platform.html'],['+','platform.html#capture']]){
  const a=document.createElement('a');a.textContent=label;a.href=url;if(label==='+')a.setAttribute('aria-label','Быстрый захват CHORA');entry.append(a);
 }
 document.body.append(entry);
 function refresh(){entry.hidden=!(window.naGetToken?.()&&document.body.dataset.accountSection==='client'&&!window.viewAsUser);}
 const observer=new MutationObserver(refresh);observer.observe(document.body,{attributes:true,attributeFilter:['data-account-section','data-account-tab']});
 addEventListener('storage',refresh);setInterval(refresh,1000);refresh();
})();
