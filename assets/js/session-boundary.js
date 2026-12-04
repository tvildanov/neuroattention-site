(function(){
 'use strict';
 var original=window.fetch.bind(window);
 function token(){try{return localStorage.getItem('na_token');}catch(e){return null;}}
 window.fetch=async function(input,options){
  options=options||{};
  var headers=new Headers(input instanceof Request?input.headers:undefined);
  if(options.headers)new Headers(options.headers).forEach(function(value,key){headers.set(key,value);});
  var authorization=headers.get('Authorization')||'';
  var url=new URL(input instanceof Request?input.url:String(input),window.location.href);
  var api=new URL(window.AUTH_API||'https://neuroattention-api-production.up.railway.app',window.location.href);
  var accountRequest=url.origin===api.origin||(url.origin===window.location.origin&&url.pathname.indexOf('/api/')===0);
  var captured=accountRequest&&authorization.indexOf('Bearer ')===0?authorization.slice(7):null;
  function check(){if(captured&&captured!==token())throw new DOMException('Session changed','AbortError');}
  check();
  var response=await original(input,options);check();
  function protect(result){
   ['json','text','blob','arrayBuffer','formData'].forEach(function(name){
    if(typeof result[name]!=='function')return;
    var read=result[name].bind(result);
    result[name]=async function(){check();var body=await read();check();return body;};
   });
   var clone=result.clone.bind(result);result.clone=function(){check();return protect(clone());};
   return result;
  }
  return protect(response);
 };
 // A restored account page validates the current session before showing cached DOM.
 window.addEventListener('pagehide',function(){document.documentElement.style.visibility='hidden';});
 window.addEventListener('pageshow',function(event){if(event.persisted)window.location.reload();});
})();
