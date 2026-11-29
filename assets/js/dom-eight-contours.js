/* DOM eight-contour interpretation, experimental method 0.1. */
(function(){
  'use strict';
  const axes=[
    {names:['Физическое тело','Physical body','Cuerpo físico'],short:['Физическое','Physical','Físico'],weights:{interoception:.30,proprioception:.30,energy_regulation:.20,stability:.15,vital_engagement:.05}},
    {names:['Эмоциональное тело','Emotional body','Cuerpo emocional'],short:['Эмоциональное','Emotional','Emocional'],weights:{energy_regulation:.35,interoception:.25,awareness:.25,stability:.15}},
    {names:['Тело личности','Personal identity','Identidad personal'],short:['Личность','Identity','Identidad'],weights:{awareness:.30,adaptation_flexibility:.30,execution:.20,stability:.10,vital_engagement:.10}},
    {names:['Ментальное / информационное тело','Mental / informational body','Cuerpo mental / informativo'],short:['Мышление','Thinking','Pensamiento'],weights:{attention_control:.35,awareness:.25,adaptation_flexibility:.25,execution:.15}},
    {names:['Тело инструмента / транспорта','Tool / vehicle body','Cuerpo de herramientas / transporte'],short:['Инструмент','Tools','Herramientas'],weights:{proprioception:.35,space_awareness:.25,execution:.20,technoperception:.20}},
    {names:['Тело дома / пространства','Home / spatial body','Cuerpo del hogar / espacio'],short:['Дом','Home','Hogar'],weights:{space_awareness:.60,execution:.20,energy_regulation:.10,awareness:.10}},
    {names:['Тело семьи / сообщества / дела','Family / community / shared work','Familia / comunidad / proyecto'],short:['Сообщество','Community','Comunidad'],weights:{relational_awareness:.45,socioperception:.35,execution:.10,awareness:.10}},
    {names:['Техногенное тело','Technological body','Cuerpo tecnológico'],short:['Технологии','Technology','Tecnología'],weights:{technoperception:.60,attention_control:.20,adaptation_flexibility:.10,awareness:.10}}
  ];
  const version='0.1';
  const threshold=.75;
  function direct(entry){
    // Legacy numeric stats are initialized from a type template. Their source is unknown.
    const value=entry?.direct_score;
    return typeof value==='number'&&Number.isFinite(value)&&value>=0&&value<=100?value:null;
  }
  function calculate(stats={}){
    return axes.map(axis=>{
      let total=0,coverage=0;
      for(const [key,weight] of Object.entries(axis.weights)){
        const value=direct(stats?.[key]);
        if(value!==null){total+=value*weight;coverage+=weight;}
      }
      return {value:coverage+1e-10>=threshold?total/coverage:null,coverage:Math.min(1,coverage)};
    });
  }
  if(typeof module==='object'&&module.exports){module.exports={axes,version,threshold,calculate};return;}
  if(!document.body.classList.contains('dom-account-matrix'))return;
  const lang=()=>({ru:0,en:1,es:2})[document.documentElement.lang]??0;
  const t=(...values)=>values[lang()];
  const node=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
  const svgNode=(tag,attributes)=>{const n=document.createElementNS('http://www.w3.org/2000/svg',tag);for(const [key,value] of Object.entries(attributes))n.setAttribute(key,value);return n;};
  const host=node('section');host.id='dom-eight-contours';host.setAttribute('aria-labelledby','dom-contours-title');
  const path=document.getElementById('evo-path');if(!path)return;
  path.after(host);
  let userId=null,stats={},status='idle',generation=0;
  function point(index,value){
    const angle=index*Math.PI/4-Math.PI/2;
    return [250+Math.cos(angle)*value*1.4,240+Math.sin(angle)*value*1.4];
  }
  function render(){
    const heading=node('h2',t('8 контуров','8 contours','8 contornos'));heading.id='dom-contours-title';
    const intro=node('p',t('Как ваши способности проявляются в теле, отношениях и окружающем пространстве.','How your capacities relate to your body, relationships and surroundings.','Cómo se relacionan tus capacidades con el cuerpo, las relaciones y el entorno.'));
    const method=node('small',t('Экспериментальная модель · версия ','Experimental model · version ','Modelo experimental · versión ')+version);
    const data=calculate(stats);
    const content=node('div');content.className='dom-contours-content';
    const figure=node('figure'),chart=svgNode('svg',{viewBox:'0 0 500 480',role:'img','aria-labelledby':'dom-contours-chart-title'});
    const title=svgNode('title',{id:'dom-contours-chart-title'});
    title.textContent=t('Карта восьми контуров. Значения приведены в таблице.','Eight-contour map. Values are listed in the table.','Mapa de ocho contornos. Los valores están en la tabla.');
    chart.append(title);
    for(const value of [25,50,75,100]){
      chart.append(svgNode('polygon',{points:axes.map((_,i)=>point(i,value).join(',')).join(' '),class:'dom-contours-ring'}));
      const label=svgNode('text',{x:255,y:240-value*1.4-4,class:'dom-contours-scale'});label.textContent=value;chart.append(label);
    }
    axes.forEach((axis,index)=>{
      const end=point(index,100);
      chart.append(svgNode('line',{x1:250,y1:240,x2:end[0],y2:end[1],class:'dom-contours-axis'}));
      const position=point(index,137);
      const label=svgNode('text',{x:position[0],y:position[1]+5,'text-anchor':'middle',class:'dom-contours-label'});
      label.textContent=axis.short[lang()];chart.append(label);
    });
    if(data.every(d=>d.value!==null)){
      chart.append(svgNode('polygon',{points:data.map((d,i)=>point(i,d.value).join(',')).join(' '),class:'dom-contours-shape'}));
    }else{
      data.forEach((d,i)=>{
        const next=data[(i+1)%8];
        if(d.value===null||next.value===null)return;
        const a=point(i,d.value),b=point((i+1)%8,next.value);
        chart.append(svgNode('line',{x1:a[0],y1:a[1],x2:b[0],y2:b[1],class:'dom-contours-segment'}));
      });
    }
    data.forEach((d,i)=>{
      if(d.value===null)return;
      const pos=point(i,d.value);chart.append(svgNode('circle',{cx:pos[0],cy:pos[1],r:4,class:'dom-contours-dot'}));
    });
    figure.append(chart);
    const table=node('table'),caption=node('caption',t('Показатели контуров','Contour indicators','Indicadores de los contornos'));
    const head=node('thead'),headRow=node('tr');
    for(const text of [t('Контур','Contour','Contorno'),t('Индекс / 100','Index / 100','Índice / 100'),t('Покрытие','Coverage','Cobertura')]){
      const th=node('th',text);th.scope='col';headRow.append(th);
    }
    head.append(headRow);table.append(caption,head);
    const body=node('tbody');
    axes.forEach((axis,index)=>{
      const row=node('tr'),name=node('th');name.scope='row';
      const details=node('details'),summary=node('summary',axis.names[lang()]);
      const weights=node('ul');
      for(const [key,weight] of Object.entries(axis.weights)){
        const value=direct(stats?.[key]);
        const line=node('li',key.replaceAll('_',' ')+' · '+Math.round(weight*100)+'% · '+(value===null?'—':Math.round(value)+'/100'));
        weights.append(line);
      }
      const confidence=node('p',t('Уверенность определяется по исходным измерениям. Неизвестная уверенность остаётся неизвестной.','Confidence comes from source measurements. Unknown confidence remains unknown.','La confianza procede de las mediciones originales. La confianza desconocida sigue siendo desconocida.'));
      details.append(summary,weights,confidence);name.append(details);
      row.append(name,node('td',data[index].value===null?'—':String(Math.round(data[index].value))),node('td',Math.round(data[index].coverage*100)+'%'));body.append(row);
    });
    table.append(body);content.append(figure,table);
    const notice=node('p');notice.className='dom-contours-status';notice.setAttribute('role','status');
    if(status==='loading')notice.textContent=t('Загружаем измерения…','Loading measurements…','Cargando mediciones…');
    else if(status==='error')notice.textContent=t('Не удалось загрузить измерения.','Could not load measurements.','No se pudieron cargar las mediciones.');
    else if(data.every(d=>d.value===null))notice.textContent=t('Недостаточно данных. Для персональной фигуры нужны прямые измерения 13 показателей. Стартовые значения типа пока хранятся без происхождения, поэтому покрытие прямыми измерениями здесь — 0%.','Insufficient data. A personal shape requires direct measurements of the 13 indicators. Type-based starting values have no provenance, so coverage by direct measurements is currently 0%.','Datos insuficientes. La figura personal requiere mediciones directas de los 13 indicadores. Los valores iniciales del tipo no tienen procedencia, por lo que la cobertura de mediciones directas es del 0%.');
    const explanation=node('details'),summary=node('summary',t('Как читать карту','How to read the map','Cómo leer el mapa'));
    explanation.append(summary,node('p',t('Каждая ось — взвешенное среднее доступных прямых показателей. Индекс появляется при покрытии от 75%. Пропуски обозначены прочерком. Веса и порог предложены для экспериментальной версии.','Each axis is a weighted average of available direct indicators. An index appears at 75% coverage or more. Gaps use a dash. Weights and threshold are proposed for this experimental version.','Cada eje es la media ponderada de los indicadores directos disponibles. El índice aparece con una cobertura de al menos el 75%. Los datos ausentes se muestran con un guion. Los pesos y el umbral son propuestas experimentales.')),node('p',t('Контуры помогают исследовать опыт человека. Выводы требуют контекста и проверки измерений.','Contours help explore human experience. Interpretation requires context and verified measurements.','Los contornos ayudan a explorar la experiencia humana. La interpretación requiere contexto y mediciones verificadas.')));
    host.replaceChildren(heading,intro,method,notice,content,explanation);
    if(status==='error'){
      const retry=node('button',t('Повторить загрузку','Retry','Reintentar'));retry.type='button';retry.onclick=load;notice.append(' ',retry);
    }
  }
  async function load(){
    const id=window.currentUser?.id;if(!id)return;
    const ticket=++generation;userId=id;stats={};status='loading';render();
    try{
      const token=localStorage.getItem('na_token');
      const response=await fetch((window.AUTH_API||'https://neuroattention-api-production.up.railway.app')+'/api/stats/me',{headers:{Authorization:'Bearer '+token},cache:'no-store'});
      if(ticket!==generation||window.currentUser?.id!==id)return;
      if(response.status===404){status='ready';}
      else{
        if(!response.ok)throw Error();
        const data=await response.json();
        if(ticket!==generation||window.currentUser?.id!==id)return;
        stats=data.stats||{};status='ready';
      }
    }catch{
      if(ticket!==generation||window.currentUser?.id!==id)return;
      stats={};status='error';
    }
    render();
  }
  function sync(){
    const id=window.currentUser?.id;
    if(id!==userId){generation++;userId=id;stats={};status='idle';render();}
    const visible=id&&document.body.dataset.accountSection==='client'&&document.body.dataset.accountTab==='evolution'&&document.getElementById('evo-subtab-personal')?.classList.contains('active');
    host.hidden=!visible;
    if(visible&&status==='idle')load();
  }
  new MutationObserver(sync).observe(document.body,{attributes:true,attributeFilter:['data-account-tab','data-account-section']});
  new MutationObserver(sync).observe(document.getElementById('evo-subtab-personal'),{attributes:true,attributeFilter:['class']});
  document.addEventListener('dom-profile-actions-ready',()=>{if(userId===window.currentUser?.id)status='idle';sync();});
  document.addEventListener('langchange',()=>{render();sync();});
  render();sync();
})();
