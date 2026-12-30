/* GNOSIS owner-only library view. Data is kept in memory only while open. */
(function(){'use strict';
let hook,root,button,ctl,seq=0,index=null,selected=null,mode='files',query='',authToken=null,demoReader=null,filterType='',filterShelf='';
const freshGraph=()=>({focus:null,query:'',type:'',shelf:'',local:false,labels:true,box:[0,0,1200,900]});let graphState=freshGraph();
const $=(tag,cls,txt)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(txt!=null)n.textContent=txt;return n;};
const t=()=>demoReader?'synthetic-demo':typeof window.naGetToken==='function'?window.naGetToken():localStorage.getItem('na_token');
async function request(path,signal){if(demoReader)return demoReader(path);const tok=t();if(!tok)throw Error('Войдите в аккаунт');const r=await fetch((window.AUTH_API||window.API_BASE||'https://neuroattention-api-production.up.railway.app')+'/api/monad/gnosis/'+path,{headers:{Authorization:'Bearer '+tok,Accept:'application/json'},cache:'no-store',signal});if(!r.ok)throw Error(r.status===409?'Версия обновилась. Нажмите «Обновить».':r.status===403?'Доступ не разрешён.':'Библиотека пока недоступна.');return r.json();}
function erase(){seq++;ctl?.abort();ctl=null;index=null;selected=null;authToken=null;graphState=freshGraph();query='';filterType='';filterShelf='';if(root)root.replaceChildren();}
function close(){erase();}
function btn(label,fn,cls='gn-btn'){const b=$('button',cls,label);b.type='button';b.addEventListener('click',fn);return b;}
function marker(d){return ['method'].includes(d.type)?'method':['project_note','index','agent_card','canon_note'].includes(d.type)?'system':d.type==='term'?'concept':['source','transcript','stream'].includes(d.type)?'source':'idea';}
function setup(){if(document.getElementById('gnosis-ui-css'))return;const s=$('style');s.id='gnosis-ui-css';s.textContent=`#monad-panel-gnosis{min-width:0}.gn-shell{border:1px solid var(--border,#334155);border-radius:12px;overflow:hidden;background:var(--bg-card,#101722);color:var(--text-primary,#e6edf7);font-size:14px}.gn-toolbar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:12px;border-bottom:1px solid var(--border,#334155)}.gn-toolbar strong{margin-right:auto}.gn-small{color:var(--text-muted,#94a3b8);font-size:12px;overflow-wrap:anywhere}.gn-btn{border:1px solid var(--border,#415269);background:transparent;color:inherit;padding:7px 10px;border-radius:6px;cursor:pointer;font:inherit}.gn-btn:hover,.gn-btn.active{background:#306b8f;color:white}.gn-layout{display:grid;grid-template-columns:minmax(200px,28%) minmax(0,1fr);min-height:560px}.gn-tree{padding:10px;border-right:1px solid var(--border,#334155);max-height:70vh;overflow:auto}.gn-tree input{width:100%;box-sizing:border-box;padding:9px;border-radius:7px;background:transparent;color:inherit;border:1px solid var(--border,#415269);margin-bottom:10px}.gn-folder{font-size:11px;text-transform:uppercase;letter-spacing:.06em;margin:12px 0 5px;color:var(--text-muted,#94a3b8)}.gn-file{display:block;width:100%;text-align:left;border:0;background:transparent;color:inherit;padding:8px;border-radius:5px;cursor:pointer;overflow-wrap:anywhere}.gn-file:hover,.gn-file.active{background:#306b8f;color:white}.gn-main{padding:18px;min-width:0;max-height:70vh;overflow:auto}.gn-note{white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.75;font-family:inherit;font-size:14px}.gn-note h2,.gn-note h3{margin:18px 0 8px;line-height:1.3}.gn-link{display:inline;padding:0 2px;background:none;border:0;color:#55a9dc;text-decoration:underline;cursor:pointer;font:inherit;white-space:normal}.gn-graph{display:block;width:100%;min-height:320px;max-height:65vh;touch-action:pan-y}.gn-legend{display:flex;gap:12px;flex-wrap:wrap;font-size:12px;color:var(--text-muted,#94a3b8)}.gn-graph-tools{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:12px}.gn-filter{min-width:0;max-width:100%;padding:7px 8px;border:1px solid var(--border,#415269);background:var(--bg-card,#101722);color:inherit;border-radius:6px;font:inherit;font-size:12px}.gn-graph.gn-interactive{min-height:350px;touch-action:none;cursor:grab;background:radial-gradient(circle at center,rgba(96,133,181,.09),transparent 75%);border:1px solid var(--border,#334155);border-radius:9px;margin-top:8px}.gn-interactive:active{cursor:grabbing}.gn-inspector{border-top:1px solid var(--border,#334155);padding-top:12px}.gn-inspector-head{display:flex;align-items:center;flex-wrap:wrap;gap:8px}.gn-inspector-head strong{margin-right:auto}.gn-inspector-links{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px}.gn-view{border:1px solid var(--border,#334155);border-radius:10px;margin:20px 0;padding:14px;white-space:normal}.gn-view h3{margin:0 0 12px}.gn-view-radial{display:grid;grid-template:repeat(3,minmax(50px,auto))/repeat(3,minmax(0,1fr));align-items:stretch;gap:6px}.gn-view-center{grid-area:2/2;display:grid;place-items:center;border:1px solid #6684a4;border-radius:50%;font-weight:700}.gn-view-matrix{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));grid-template-rows:repeat(7,minmax(34px,auto));gap:4px}.gn-view-list{display:grid;grid-template-columns:repeat(auto-fit,minmax(125px,1fr));gap:6px}.gn-view-cell{font-size:12px;overflow-wrap:anywhere;white-space:normal;min-width:0;padding:6px 3px}.gn-view-cell[aria-pressed=true]{background:#306b8f;color:white;border-color:#81b9de}.gn-view-detail{padding-top:12px;margin-top:12px;border-top:1px solid var(--border,#334155)}.gn-view-detail p{margin:7px 0;line-height:1.6}.gn-note code{white-space:pre-wrap}.gn-stat-cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(105px,1fr));gap:8px;margin:16px 0}.gn-stat{border:1px solid var(--border,#334155);padding:14px;display:grid;gap:5px;border-radius:8px}.gn-stat strong{font-size:28px}.gn-stat-row{display:grid;grid-template-columns:minmax(80px,1fr) 1fr 35px;align-items:center;gap:8px;margin:10px 0}.gn-stat-row progress{width:100%;accent-color:#66bdab}.gn-folder-tree{padding-left:8px;margin:7px 0}.gn-folder-tree summary{cursor:pointer;font-size:12px;color:var(--text-muted,#94a3b8);padding:5px}.gn-tree-filters{display:flex;flex-wrap:wrap;gap:5px;margin-bottom:10px}.gn-meta{padding:8px 0;border-bottom:1px solid var(--border,#334155)}@media(max-width:700px){.gn-layout{grid-template-columns:1fr}.gn-tree{max-height:26vh;border-right:0;border-bottom:1px solid var(--border,#334155)}.gn-main{max-height:none;min-height:280px;padding:12px}.gn-graph{min-height:280px}}`;document.head.appendChild(s);}
function shell(){root.replaceChildren();const frame=$('div','gn-shell');const header=$('div','gn-toolbar');header.append($('strong',null,'GNOSIS · Библиотека'),$('span','gn-small',index?`${index.documents.length} документов · ${index.revision.slice(0,8)}`:'Чтение защищённого источника'),btn('Файлы',()=>{mode='files';draw();},'gn-btn'+(mode==='files'?' active':'')),btn('Граф 2D',()=>{mode='graph';draw();},'gn-btn'+(mode==='graph'?' active':'')),btn('Сводка',()=>{mode='stats';draw();},'gn-btn'+(mode==='stats'?' active':'')),btn('Обновить',open));frame.append(header);const layout=$('div','gn-layout'),tree=$('aside','gn-tree'),main=$('section','gn-main');layout.dataset.mode=mode;layout.append(tree,main);frame.append(layout);root.append(frame);return {tree,main};}
function libraryStats(docs){const byType={},byMaturity={};for(const d of docs){const type=marker(d);byType[type]=(byType[type]||0)+1;byMaturity[d.maturity]=(byMaturity[d.maturity]||0)+1;}return {documents:docs.length,links:graphModel(docs).allEdges.length,folders:new Set(docs.map(d=>d.path.split('/').slice(3,-1).join('/'))).size,byType,byMaturity};}
const kindNames={source:'Источники',concept:'Понятия',method:'Методы',system:'Системы',idea:'Идеи / вопросы'};
function renderStats(main){const st=libraryStats(index.documents),cards=$('div','gn-stat-cards');for(const [label,val] of [['Документы',st.documents],['Направленные связи',st.links],['Папки',st.folders]]){const c=$('div','gn-stat');c.append($('strong',null,String(val)),$('span','gn-small',label));cards.append(c);}main.append($('h2',null,'Обзор библиотеки'),cards);for(const [title,values,names] of [['Тип знания',st.byType,kindNames],['Зрелость документа',st.byMaturity,{}]]){main.append($('h3',null,title));for(const [k,v] of Object.entries(values)){const row=$('div','gn-stat-row'),bar=$('progress');bar.max=Math.max(1,st.documents);bar.value=v;bar.setAttribute('aria-label',names[k]||k);row.append($('span',null,names[k]||k),bar,$('strong',null,String(v)));main.append(row);}}if(index.withheldCount)main.append($('p','gn-small','Скрыто до повторного разрешения версии: '+index.withheldCount));main.append($('p','gn-small','Ревизия: '+index.revision+' · '+(demoReader?'синтетические данные':'разрешённый индекс')+' · '+new Date(index.loadedAt).toLocaleString()));}
function draw(){if(!index||t()!==authToken){close();return;}const {tree,main}=shell(),input=$('input');input.type='search';input.placeholder='Название, путь или ID';input.value=query;input.setAttribute('aria-label','Поиск файлов');tree.append(input);
 const filters=$('div','gn-tree-filters');function select(label,values,value,change){const s=$('select','gn-filter');s.setAttribute('aria-label',label);for(const [v,n] of values){const o=$('option',null,n);o.value=v;s.append(o);}s.value=value;s.onchange=()=>{change(s.value);filter();};return s;}
 filters.append(select('Тип карточки',[['','Все типы'],...Object.entries(kindNames)],filterType,v=>filterType=v),select('Раздел карточки',[['','Все разделы'],...[...new Set(index.documents.map(d=>d.path.split('/')[3]))].sort().map(k=>[k,k])],filterShelf,v=>filterShelf=v));tree.append(filters);const list=$('div');tree.append(list);
 function filter(){list.replaceChildren();const docs=graphModel(index.documents,{query,type:filterType,shelf:filterShelf}).docs.sort((a,b)=>a.path.localeCompare(b.path));if(!docs.length){list.append($('p','gn-small','Ничего не найдено'));return;}const dirs=new Map();for(const d of docs){const parts=d.path.split('/').slice(3,-1);let parent=list,full='';for(const part of parts){full+='/'+part;if(!dirs.has(full)){const detail=$('details','gn-folder-tree');detail.open=!!query||parts.length<=2||d.id===selected?.document.id;detail.append($('summary',null,part.replace(/^\d+_/,'').replaceAll('_',' ')));parent.append(detail);dirs.set(full,detail);}parent=dirs.get(full);}parent.append(btn(d.title,()=>{mode='files';loadNote(d.id);},'gn-file'+(selected?.document.id===d.id?' active':'')));}}
 input.addEventListener('input',()=>{query=input.value;filter();});filter();if(mode==='graph')renderGraph(main);else if(mode==='stats')renderStats(main);else if(selected)renderNote(main);else renderStats(main);}
// Markdown visualization extension: declarative data only, never HTML/JS, URLs or network actions.
function parseViews(md){
  const chunks=[];const re=/^```gnosis-view[ \t]*\r?\n([\s\S]*?)^```[ \t]*(?:\r?\n|$)/gm;let pos=0;
  for(const m of md.matchAll(re)){if(m.index>pos)chunks.push({text:md.slice(pos,m.index)});chunks.push({view:validateView(m[1])});pos=m.index+m[0].length;}
  if(pos<md.length)chunks.push({text:md.slice(pos)});return chunks;
}
function validateView(raw){
  try{
    if(typeof raw!=='string'||raw.length>50000)return null;
    const v=JSON.parse(raw),allowed=new Set(['schema','type','title','items']);
    const str=(x,n)=>typeof x==='string'&&x.trim().length>0&&x.length<=n;
    if(!v||Object.keys(v).some(k=>!allowed.has(k))||v.schema!==1||!['radial','matrix','list'].includes(v.type)||!str(v.title,160)||!Array.isArray(v.items)||v.items.length<1||v.items.length>49)return null;
    if(v.type==='radial'&&v.items.length!==6||v.type==='matrix'&&v.items.length!==49)return null;
    const used=new Set(),items=[];
    for(const a of v.items){
      if(!a||Object.keys(a).some(k=>!['label','description','target','row','col'].includes(k))||!str(a.label,100)||!str(a.description,1200)||a.target!==undefined&&(typeof a.target!=='string'||!/^kv_[a-z0-9_]{1,120}$/.test(a.target)))return null;
      if(v.type==='matrix'){if(!Number.isInteger(a.row)||!Number.isInteger(a.col)||a.row<1||a.row>7||a.col<1||a.col>7||used.has(a.row+':'+a.col))return null;used.add(a.row+':'+a.col);}
      else if(a.row!==undefined||a.col!==undefined)return null;
      items.push({label:a.label,description:a.description,target:a.target,row:a.row,col:a.col});
    }
    return {type:v.type,title:v.title,items};
  }catch{return null;}
}
function renderView(view,ids){
  const wrapper=$('section','gn-view'),title=$('h3',null,view?.title||'Интерактивная схема'),detail=$('div','gn-view-detail');
  wrapper.append(title);
  if(!view){wrapper.append($('p','gn-small','Схема не прошла проверку. Текст карточки доступен.'));return wrapper;}
  const grid=$('div','gn-view-'+view.type),controls=[];
  if(view.type==='radial')grid.append($('div','gn-view-center',view.title.split(' · ')[0]));
  function pick(a,b){for(const c of controls)c.setAttribute('aria-pressed',String(c===b));detail.replaceChildren($('strong',null,a.label),$('p',null,a.description));if(a.target&&ids.has(a.target))detail.append(btn('Открыть карточку',()=>loadNote(a.target))); }
  view.items.forEach((a,i)=>{
    const b=btn(a.label,()=>pick(a,b),'gn-btn gn-view-cell');b.setAttribute('aria-pressed','false');
    if(view.type==='matrix'){b.style.gridRow=String(a.row);b.style.gridColumn=String(a.col);b.setAttribute('aria-label',a.label+' '+a.description);}
    if(view.type==='radial'){const loc=[[1,2],[1,3],[2,3],[3,2],[3,1],[2,1]][i];b.style.gridRow=String(loc[0]);b.style.gridColumn=String(loc[1]);}
    controls.push(b);grid.append(b);
  });
  wrapper.append(grid,detail);pick(view.items[0],controls[0]);return wrapper;
}
function renderNote(main){
  const n=selected,d=n.document;main.append($('div','gn-small',d.path.split('/').slice(3,-1).join(' / ')),$('h2',null,d.title),$('div','gn-meta gn-small',d.type+' · '+d.maturity));
  const body=$('div','gn-note'),md=n.markdown.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/,''),ids=new Map(index.documents.map(d=>[d.id,d]));
  for(const chunk of parseViews(md)){
    if('view' in chunk){body.append(renderView(chunk.view,ids));continue;}
    for(const line of chunk.text.split('\n')){
      const h=/^(#{1,6})\s+(.*)$/.exec(line),row=$(h?(h[1].length===1?'h2':'h3'):'div'),txt=h?h[2]:line;let pos=0;
      for(const m of txt.matchAll(/\[\[(kv_[a-z0-9_]+)(?:\|([^\]]+))?\]\]/g)){row.append(document.createTextNode(txt.slice(pos,m.index)));if(ids.has(m[1]))row.append(btn(m[2]||ids.get(m[1]).title,()=>loadNote(m[1]),'gn-link'));else row.append(document.createTextNode(m[2]||'Связанная карточка (вне доступного набора)'));pos=m.index+m[0].length;}
      row.append(document.createTextNode(txt.slice(pos)||(!txt?'\u00a0':'')));body.append(row);
    }
  }
  main.append(body);const links=index.documents.filter(x=>x.links.includes(d.id));main.append($('h3',null,'Обратные ссылки'));if(!links.length)main.append($('p','gn-small','Нет в доступном наборе.'));for(const x of links)main.append(btn(x.title,()=>loadNote(x.id),'gn-file'));
  const details=$('details','gn-small');details.append($('summary',null,'Сведения об источнике'),$('p',null,d.id+' · '+d.path+' · revision '+n.revision+' · blob '+d.sha));main.append(details);
}
function graphModel(docs,opts={}){
  const byId=new Map(docs.map(d=>[d.id,d]));
  const unique=new Set(),edges=[];
  for(const d of docs)for(const to of d.links||[]){const k=d.id+'>'+to;if(d.id===to||!byId.has(to)||unique.has(k))continue;unique.add(k);edges.push({from:d.id,to});}
  const neighbors=new Map(docs.map(d=>[d.id,new Set()]));
  for(const e of edges){neighbors.get(e.from).add(e.to);neighbors.get(e.to).add(e.from);}
  const q=(opts.query||'').trim().toLowerCase(),focus=byId.get(opts.focus);
  const shown=docs.filter(d=>(!opts.type||marker(d)===opts.type)&&(!opts.shelf||d.path.split('/')[3]===opts.shelf)&&(!q||(d.title+' '+d.path+' '+d.id).toLowerCase().includes(q))&&(!opts.local||!focus||d.id===focus.id||neighbors.get(focus.id).has(d.id)));
  const ids=new Set(shown.map(d=>d.id));
  return {docs:shown,edges:edges.filter(e=>ids.has(e.from)&&ids.has(e.to)),neighbors,byId,allEdges:edges};
}
function graphPositions(docs){
  const groups=new Map();
  for(const d of docs){const k=d.path.split('/').slice(3,-1).slice(0,2).join('/');if(!groups.has(k))groups.set(k,[]);groups.get(k).push(d);}
  const entries=[...groups].sort((a,b)=>a[0].localeCompare(b[0])),coords=new Map();
  const W=1200,H=900,outer=Math.max(140,Math.min(330,entries.length*75));
  entries.forEach(([g,ds],i)=>{
    ds.sort((a,b)=>a.title.localeCompare(b.title));const a=2*Math.PI*i/entries.length-Math.PI/2;
    const cx=W/2+(entries.length>1?outer*Math.cos(a):0),cy=H/2+(entries.length>1?outer*.86*Math.sin(a):0);
    const range=Math.max(55,ds.length*18);
    ds.forEach((d,j)=>{const k=2*Math.PI*j/ds.length-Math.PI/2;coords.set(d.id,[cx+(ds.length>1?range*Math.cos(k):0),cy+(ds.length>1?range*Math.sin(k):0)]);});
  });
  return coords;
}
function renderGraph(main){
  const all=index.documents,positions=graphPositions(all),ns='http://www.w3.org/2000/svg';
  const state=graphState,toolbar=$('div','gn-graph-tools'),legend=$('div','gn-legend','□ Источник · ⬡ Понятие · 8 углов Метод · 12 углов Система · ○ Гипотеза/идея');
  const search=$('input','gn-filter');search.type='search';search.placeholder='Найти узел';search.value=state.query;search.setAttribute('aria-label','Поиск узлов');
  const select=(label,options,value,change)=>{const s=$('select','gn-filter');s.setAttribute('aria-label',label);for(const [v,n] of options){const o=$('option',null,n);o.value=v;s.append(o);}s.value=value;s.addEventListener('change',()=>change(s.value));return s;};
  const type=select('Тип знания',[['','Все типы'],['source','Источники'],['concept','Понятия'],['method','Методы'],['system','Системы'],['idea','Идеи']],state.type,v=>{state.type=v;refresh();});
  const shelves=[...new Set(all.map(d=>d.path.split('/')[3]))].sort();
  const titles={'00_meta':'Мета','10_world':'Мир','20_methods':'Методы','50_projects':'Проекты','60_system':'MONAD'};
  const shelf=select('Раздел', [['','Все разделы'],...shelves.map(k=>[k,titles[k]||k])],state.shelf,v=>{state.shelf=v;refresh();});
  const local=btn(state.local?'Соседи: вкл.':'Соседи: выкл.',()=>{state.local=!state.local;local.textContent=state.local?'Соседи: вкл.':'Соседи: выкл.';refresh();});
  const labels=btn(state.labels?'Подписи: вкл.':'Подписи: выкл.',()=>{state.labels=!state.labels;labels.textContent=state.labels?'Подписи: вкл.':'Подписи: выкл.';refresh();});
  toolbar.append(search,type,shelf,local,labels,btn('−',()=>zoom(1.25)),btn('+',()=>zoom(.8)),btn('Сброс вида',reset));
  main.append(toolbar,legend);
  const svg=document.createElementNS(ns,'svg');svg.setAttribute('class','gn-graph gn-interactive');svg.setAttribute('role','group');svg.setAttribute('aria-label','Граф ссылок');svg.setAttribute('tabindex','0');main.append(svg);
  const stats=$('p','gn-small'),inspector=$('div','gn-inspector');main.append(stats,inspector);
  const box=state.box;if(window.innerWidth<700&&box[2]===1200){box.splice(0,4,130,80,940,705);}function view(){svg.setAttribute('viewBox',box.join(' '));}function reset(){box.splice(0,4,0,0,1200,900);view();}function zoom(f){const w=Math.max(180,Math.min(2400,box[2]*f)),h=w*.75;box[0]+=(box[2]-w)/2;box[1]+=(box[3]-h)/2;box[2]=w;box[3]=h;view();}
  function el(k,a){const e=document.createElementNS(ns,k);for(const [p,v] of Object.entries(a))e.setAttribute(p,v);return e;}
  function pick(id){state.focus=id;refresh();}function showNote(id){mode='files';loadNote(id);}
  function refresh(){
    if(t()!==authToken){close();return;}
    const model=graphModel(all,state),focused=model.byId.get(state.focus),neigh=model.neighbors.get(state.focus)||new Set();
    svg.replaceChildren();const defs=el('defs',{}),arrow=el('marker',{id:'gn-arrow',markerWidth:7,markerHeight:7,refX:6,refY:3.5,orient:'auto'});arrow.append(el('path',{d:'M0 0 L7 3.5 L0 7z',fill:'#7ba6c3'}));defs.append(arrow);svg.append(defs);
    for(const edge of model.edges){const a=positions.get(edge.from),b=positions.get(edge.to);if(!a||!b)continue;const f=state.focus&&(edge.from===state.focus||edge.to===state.focus);const dx=b[0]-a[0],dy=b[1]-a[1],dist=Math.hypot(dx,dy)||1;const end=Math.min(24,dist*.25);svg.append(el('line',{x1:a[0]+dx/dist*end,y1:a[1]+dy/dist*end,x2:b[0]-dx/dist*end,y2:b[1]-dy/dist*end,stroke:f?'#87c8ed':'#6684a4','stroke-opacity':state.focus?(f?.95:.14):.55,'stroke-width':f?2.4:1.1,'marker-end':'url(#gn-arrow)'}));}
    for(const d of model.docs){
      const [x,y]=positions.get(d.id),degree=model.neighbors.get(d.id).size,r=Math.min(35,15+3.4*Math.sqrt(degree)),kind=marker(d),sides={source:4,concept:6,method:8,system:12}[kind],fill={source:'#a2aebb',concept:'#38bdf8',method:'#45bd9d',system:'#a78bfa',idea:'#fbbf24'}[kind],active=d.id===state.focus;
      const g=el('g',{tabindex:0,role:'button','aria-label':d.title,'aria-pressed':active?'true':'false','data-gn-node':d.id,style:'cursor:pointer',opacity:state.focus&&!active&&!neigh.has(d.id)?.28:1});
      if(active)g.append(el('circle',{cx:x,cy:y,r:r+8,fill:'none',stroke:'#8ed1f5','stroke-width':2,'stroke-dasharray':'3 4'}));
      const shape=sides?el('polygon',{points:Array.from({length:sides},(_,i)=>[x+r*Math.cos(i*2*Math.PI/sides-Math.PI/2+(sides===4?Math.PI/4:0)),y+r*Math.sin(i*2*Math.PI/sides-Math.PI/2+(sides===4?Math.PI/4:0))].join(',')).join(' '),fill,stroke:active?'#dbeafe':'#8298af','stroke-width':active?2:1}):el('circle',{cx:x,cy:y,r,fill,stroke:'#8298af'});
      const title=el('title',{});title.textContent=d.title+' · '+degree+' связей · '+d.maturity;
      g.append(shape,title);
      if(state.labels||active){const label=el('text',{x,y:y+r+14,'text-anchor':'middle','font-size':active?20:16,fill:'currentColor','pointer-events':'none','font-weight':active?600:400});label.textContent=d.title.length>33?d.title.slice(0,31)+'…':d.title;g.append(label);}
      g.addEventListener('click',()=>pick(d.id));g.addEventListener('dblclick',()=>showNote(d.id));g.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();pick(d.id);}});
      svg.append(g);
    }
    stats.textContent=model.docs.length+' из '+all.length+' узлов · '+model.edges.length+' из '+model.allEdges.length+' направленных ссылок · размер = число разных связей в разрешённом наборе.';
    inspector.replaceChildren();
    if(!focused){inspector.append($('p','gn-small','Выберите узел. Откроются входящие и исходящие связи; двойной щелчок открывает карточку.'));return;}
    const header=$('div','gn-inspector-head');header.append($('strong',null,focused.title),btn('Открыть файл',()=>showNote(focused.id)),btn('Снять выбор',()=>{state.focus=null;refresh();}));inspector.append(header,$('p','gn-small',focused.type+' · '+focused.maturity+' · '+focused.path));
    const links=$('div','gn-inspector-links');for(const [title,edges,getId] of [['Исходящие',model.allEdges.filter(e=>e.from===focused.id),e=>e.to],['Входящие',model.allEdges.filter(e=>e.to===focused.id),e=>e.from]]){const col=$('section');col.append($('strong',null,title+' ('+edges.length+')'));for(const e of edges){const d=model.byId.get(getId(e));col.append(btn(d.title,()=>pick(d.id),'gn-file'));}if(!edges.length)col.append($('p','gn-small','Нет связей в разрешённой выборке'));links.append(col);}inspector.append(links);
  }
  search.addEventListener('input',()=>{state.query=search.value;refresh();});
  svg.addEventListener('keydown',e=>{if(e.key==='+'||e.key==='='){e.preventDefault();zoom(.8);}else if(e.key==='-'){e.preventDefault();zoom(1.25);}else if(e.key==='Escape'){state.focus=null;refresh();}});
  svg.addEventListener('wheel',e=>{if(!e.ctrlKey&&!e.metaKey)return;e.preventDefault();zoom(e.deltaY>0?1.13:.885);},{passive:false});
  let pan=null;svg.addEventListener('pointerdown',e=>{if(e.target.closest('[data-gn-node]')||e.button!==0)return;pan={x:e.clientX,y:e.clientY,b:[...box]};svg.setPointerCapture(e.pointerId);});
  svg.addEventListener('pointermove',e=>{if(!pan)return;const rect=svg.getBoundingClientRect(),scale=Math.max(box[2]/rect.width,box[3]/rect.height);box[0]=pan.b[0]-(e.clientX-pan.x)*scale;box[1]=pan.b[1]-(e.clientY-pan.y)*scale;view();});
  const stop=()=>{pan=null;};svg.addEventListener('pointerup',stop);svg.addEventListener('pointercancel',stop);svg.addEventListener('lostpointercapture',stop);
  view();refresh();
}
async function open(){erase();authToken=t();const stamp=seq;ctl=new AbortController();root.append($('p',null,'Открываю GNOSIS…'));try{const data=await request('index',ctl.signal);if(seq!==stamp||t()!==authToken)return;index={...data,loadedAt:Date.now()};draw();}catch(e){if(seq===stamp){root.replaceChildren($('p',null,e.message),btn('Повторить',open));}}}
async function loadNote(id){const stamp=++seq;ctl?.abort();ctl=new AbortController();const revision=index.revision;try{const n=await request('note/'+encodeURIComponent(id)+'?revision='+encodeURIComponent(revision),ctl.signal);if(seq!==stamp||t()!==authToken)return;selected=n;mode='files';draw();}catch(e){if(seq===stamp){const main=root.querySelector('.gn-main');if(main)main.replaceChildren($('p',null,e.message),btn('Обновить',open));}}}
function mount(host,reader=null){close();demoReader=reader;root=host;root.classList.add('active');setup();mode='stats';return open();}
async function attach(setSub){hook=setSub;const tabs=document.querySelector('.monad-subtabs'),parent=document.getElementById('monad-panel-chat')?.parentElement;if(!tabs||!parent)return;try{await request('access');}catch{if(button)button.remove();if(root){close();root.remove();}button=root=null;return;}if(button)return;setup();button=btn('GNOSIS',()=>hook('gnosis'),'dash-tab monad-subtab');button.dataset.monadSub='gnosis';tabs.append(button);root=$('div','monad-panel');root.id='monad-panel-gnosis';parent.append(root);}
if(typeof window==='undefined'&&typeof module!=='undefined'){module.exports={graphModel,graphPositions,marker,parseViews,validateView,libraryStats};return;}
window.DOMGnosis={attach,open,close,mount};window.addEventListener('pagehide',close);document.addEventListener('visibilitychange',()=>{if(document.hidden)close();else if(root?.classList.contains('active')&&root.getClientRects().length&&t())open();});setInterval(()=>{if(authToken&&(t()!==authToken||!root?.classList.contains('active')||!root.getClientRects().length))close();},1000);setInterval(async()=>{if(!authToken||demoReader||!index)return;const stamp=seq;try{await request('access');}catch{if(stamp===seq){close();root?.append($('p',null,'Доступ отозван или источник недоступен.'));}}},15000);
})();
