(function(){
 'use strict';
 function tr(ru,en,es){var l=localStorage.getItem('na_lang')||'ru';return l==='es'?es:l==='en'?en:ru;}
 async function api(path,method,body){var token=localStorage.getItem('na_token');var r=await fetch((window.AUTH_API||'https://neuroattention-api-production.up.railway.app')+path,{method:method||'GET',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined,cache:'no-store'});if(token!==localStorage.getItem('na_token'))throw Error('Session changed');if(!r.ok)throw Error(tr('Операция недоступна. Проверьте срок и повторите.','Operation unavailable. Check expiry and retry.','Operación no disponible. Revise el plazo e inténtelo de nuevo.'));return r.json();}
 function el(tag,text,parent){var n=document.createElement(tag);if(text)n.textContent=text;if(parent)parent.appendChild(n);return n;}
 async function manage(parent,status){
  var section=el('details','',parent);el('summary',tr('Управление назначениями','Manage assignments','Gestionar asignaciones'),section);
  var list=await api('/api/privacy/assignments');
  list.assignments.forEach(function(a){var row=el('p',a.owner_name+' → '+a.specialist_name+' · '+a.context+' ',section);var cancel=el('button',tr('Завершить назначение','End assignment','Finalizar asignación'),row);cancel.type='button';cancel.onclick=async function(){try{await api('/api/privacy/assignments/'+a.id,'DELETE');row.remove();}catch(e){status.textContent=e.message;}};});
  var form=el('form','',section);
  function picker(label,kind){
   var wrap=el('div','',form);el('label',label,wrap);var search=el('input','',wrap);search.type='search';search.placeholder=tr('Имя или ник','Name or handle','Nombre o alias');var select=el('select','',wrap);select.required=true;
   search.oninput=async function(){var q=search.value;if(q.length<2){select.textContent='';return;}try{var data=await api('/api/privacy/assignment-candidates?q='+encodeURIComponent(q)+'&kind='+kind);if(search.value!==q)return;select.textContent='';el('option',tr('Выберите участника','Choose a member','Elija un miembro'),select).value='';data.users.forEach(function(u){el('option',(u.display_name||'')+(u.handle?' @'+u.handle:''),select).value=u.id;});}catch(e){status.textContent=e.message;}};
   return select;
  }
  var owner=picker(tr('Участник','Member','Miembro'),'owners'),specialist=picker(tr('Специалист','Specialist','Especialista'),'specialists');
  function field(label,type){var l=el('label',label+' ',form);l.style.display='block';var i=el('input','',l);i.type=type;i.required=true;return i;}
  var context=field(tr('Программа или контекст','Program or context','Programa o contexto'),'text'),purpose=field(tr('Цель сопровождения','Support purpose','Finalidad del acompañamiento'),'text'),until=field(tr('Назначение до','Assignment until','Asignación hasta'),'datetime-local');
  el('p',tr('Назначение само по себе не открывает данные. Участник отдельно выдаёт разрешение.','An assignment alone does not open data. The member grants permission separately.','Una asignación por sí sola no da acceso a datos. El miembro concede el permiso por separado.'),form);
  var submit=el('button',tr('Назначить','Assign','Asignar'),form);submit.type='submit';submit.className='btn btn-solid';
  form.onsubmit=async function(e){e.preventDefault();submit.disabled=true;try{await api('/api/privacy/assignments','POST',{owner_id:owner.value,specialist_id:specialist.value,context:context.value,purpose:purpose.value,valid_until:new Date(until.value).toISOString()});status.textContent=tr('Назначение создано. Требуется разрешение участника.','Assignment created. Member permission is required.','Asignación creada. Se requiere el permiso del miembro.');form.reset();}catch(e){status.textContent=e.message;}submit.disabled=false;};
 }
 async function clientViews(parent,status){
  var data=await api('/api/privacy/clients');
  if(!data.clients.length){el('p',tr('Нет действующих разрешений от участников.','No current member permissions.','No hay permisos vigentes de miembros.'),parent);return;}
  data.clients.forEach(function(client){
   var section=el('details','',parent);el('summary',client.display_name+' · '+client.context,section);var view=el('div','',section);
   client.scopes.forEach(function(scope){var button=el('button',({progress:tr('Прогресс','Progress','Progreso'),diary:tr('Дневник','Diary','Diario'),neuromap:'NeuroMap',audio:tr('Аудио','Audio','Audio'),medical:tr('Документы и диагнозы','Documents and diagnoses','Documentos y diagnósticos')})[scope]||scope,section);button.type='button';button.className='btn btn-ghost';button.onclick=async function(){
    try{
     var endpoint=scope==='audio'?'/api/privacy/clients/'+client.owner_id+'/audio':'/api/admin/users/'+client.owner_id+'/'+(scope==='medical'?'diagnoses':scope);
     var result=await api(endpoint);view.textContent='';var records=result.entries||result.progress||result.nodes||result.diagnoses||result.audio||[];
     records.forEach(function(record){var row=el('p','',view);row.textContent=record.text||record.label||record.diagnosis_slug||((record.status||'')+' '+(record.created_at?new Date(record.created_at).toLocaleString():''));
      if(scope==='audio'){var play=el('button',tr('Открыть аудио','Open audio','Abrir audio'),row);play.type='button';play.onclick=async function(){var token=localStorage.getItem('na_token');try{var response=await fetch((window.AUTH_API||'https://neuroattention-api-production.up.railway.app')+'/api/pointab/audio/'+record.entry_id,{headers:{Authorization:'Bearer '+token},cache:'no-store'});if(!response.ok)throw Error('Access denied');var blob=await response.blob();if(token!==localStorage.getItem('na_token'))return;var url=URL.createObjectURL(blob);var audio=el('audio','',row);audio.src=url;audio.controls=true;var dialog=parent.closest('dialog');if(dialog)dialog.addEventListener('close',function(){URL.revokeObjectURL(url);},{once:true});window.addEventListener('pagehide',function(){URL.revokeObjectURL(url);},{once:true});}catch(e){status.textContent=e.message;}};}
     });
     if(!records.length)el('p',tr('Нет записей в разрешённом периоде.','No records in the permitted dates.','No hay registros en las fechas permitidas.'),view);
    }catch(e){status.textContent=e.message;view.textContent='';}
   };});
  });
 }
 async function open(){
  var old=document.getElementById('dom-privacy-access');if(old){old.close();old.remove();}
  var dialog=el('dialog');dialog.id='dom-privacy-access';dialog.style.cssText='max-width:640px;width:90%;max-height:85vh;overflow:auto;box-sizing:border-box;background:var(--bg-base,#030a07);color:var(--text-primary,#eee);border:1px solid var(--border-color,#888);border-radius:16px;padding:24px';document.body.appendChild(dialog);
  var close=el('button','✕',dialog);close.setAttribute('aria-label',tr('Закрыть','Close','Cerrar'));close.type='button';close.className='btn btn-ghost';close.onclick=function(){dialog.close();dialog.remove();};
  el('h2',tr('Кто видит мои данные','Who can access my data','Quién puede acceder a mis datos'),dialog);
  el('p',tr('Покупка программы не выдаёт разрешение на личные данные. Выберите назначенного специалиста, категории, период и срок. Это разрешение не включает AI, исследование или маркетинг.','A program purchase does not authorize personal data access. Choose an assigned specialist, categories, dates and expiry. This permission does not include AI, research or marketing.','Comprar un programa no autoriza el acceso a datos personales. Elija un especialista asignado, categorías, fechas y vencimiento. Este permiso no incluye IA, investigación ni marketing.'),dialog);
  var content=el('div','',dialog),status=el('p','',dialog);var style=el('style','',dialog);style.textContent='#dom-privacy-access :is(input,select){box-sizing:border-box;max-width:100%}';dialog.showModal();
  try{
   var data=await api('/api/privacy/access');if(!dialog.isConnected)return;
   if(data.can_manage)await manage(content,status);
   if(data.is_specialist)await clientViews(content,status);
   data.grants.forEach(function(g){var row=el('div','',content);row.style.cssText='padding:12px 0;border-bottom:1px solid #888';el('p',g.recipient_name+' · '+g.context+' · '+g.scopes.join(', '),row);el('p',g.purpose+' · '+new Date(g.expires_at).toLocaleString(),row);
    if(!g.assignment_active||g.revoked_at||new Date(g.expires_at)<=new Date()){el('span',tr('Не действует','Inactive','Inactivo'),row);return;}
    var revoke=el('button',tr('Отозвать','Revoke','Revocar'),row);revoke.dataset.grantRevoke=g.id;revoke.type='button';revoke.className='btn btn-ghost';revoke.onclick=async function(){try{await api('/api/privacy/grants/'+g.id,'DELETE');dialog.close();dialog.remove();open();}catch(e){status.textContent=e.message;}};
   });
   if(!data.assignments.length){el('p',tr('Активных назначений нет. Новое назначение не получит доступ без вашего разрешения.','No active assignments. A new assignment will not gain access without your permission.','No hay asignaciones activas. Una nueva asignación no dará acceso sin su permiso.'),content);return;}
   var form=el('form','',content),select=el('select','',form);el('option',tr('Выберите специалиста','Choose a specialist','Elija un especialista'),select).value='';select.required=true;
   data.assignments.forEach(function(a){el('option',a.recipient_name+' · '+a.context,select).value=a.id;});
   var purpose=el('p','',form);select.onchange=function(){var a=data.assignments.find(function(a){return a.id===select.value;});purpose.textContent=a?a.purpose:'';};
   var labels=[['progress',tr('Прогресс программы','Program progress','Progreso del programa')],['diary',tr('Дневник','Diary','Diario')],['neuromap','NeuroMap'],['audio',tr('Личное аудио','Private audio','Audio privado')],['medical',tr('Диагнозы и медицинские документы','Diagnoses and medical documents','Diagnósticos y documentos médicos')]];
   labels.forEach(function(item){var label=el('label','',form);label.style.display='block';var box=el('input','',label);box.type='checkbox';box.name='scope';box.value=item[0];label.appendChild(document.createTextNode(' '+item[1]));});
   function input(label,type,value){var l=el('label',label+' ',form);l.style.display='block';var i=el('input','',l);i.type=type;i.value=value||'';return i;}
   var from=input(tr('История с','History from','Historial desde'),'date',new Date(Date.now()-30*86400000).toISOString().slice(0,10));
   var to=input(tr('История по (необязательно)','History through (optional)','Historial hasta (opcional)'),'date');
   var expires=input(tr('Срок разрешения','Permission expiry','Vencimiento del permiso'),'datetime-local',new Date(Date.now()+7*86400000).toISOString().slice(0,16));expires.required=true;
   var future=input(tr('Включить будущие записи','Include future records','Incluir registros futuros'),'checkbox');
   var agree=input(tr('Разрешаю указанному специалисту доступ к выбранным категориям в указанном периоде для описанной цели','I authorize this specialist to access the selected categories and dates for the stated purpose','Autorizo a este especialista a acceder a las categorías y fechas seleccionadas para la finalidad indicada'),'checkbox');agree.required=true;
   var submit=el('button',tr('Разрешить доступ','Allow access','Permitir acceso'),form);submit.type='submit';submit.className='btn btn-solid';
   form.onsubmit=async function(e){e.preventDefault();submit.disabled=true;try{
    var scopes=Array.from(form.querySelectorAll('input[name=scope]:checked')).map(function(x){return x.value;});
    if(!scopes.length)throw Error(tr('Выберите категории','Choose categories','Elija categorías'));
    await api('/api/privacy/grants','POST',{assignment_id:select.value,scopes:scopes,data_from:from.value?from.value+'T00:00:00.000Z':null,data_until:to.value?to.value+'T23:59:59.999Z':null,future_data:future.checked,expires_at:new Date(expires.value).toISOString(),notice_version:data.notice_version});dialog.close();dialog.remove();open();
   }catch(e){status.textContent=e.message;submit.disabled=false;}};
  }catch(e){status.textContent=e.message;}
 }
 window.addEventListener('dom-session-cleared',function(){var dialog=document.getElementById('dom-privacy-access');if(dialog){dialog.close();dialog.remove();}});
 document.addEventListener('DOMContentLoaded',function(){var nav=document.querySelector('.dash-nav-primary');if(!nav)return;var button=el('button',tr('Кто видит мои данные','Who can access my data','Quién puede acceder a mis datos'),nav);button.id='dom-privacy-open';button.type='button';button.className='btn btn-ghost';button.style.cssText='white-space:normal;max-width:100%;text-align:left';button.onclick=open;});
})();
