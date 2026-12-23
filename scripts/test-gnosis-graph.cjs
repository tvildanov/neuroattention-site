const {test}=require('node:test');const assert=require('node:assert/strict');
const {graphModel,graphPositions,marker}=require('../assets/js/gnosis-library.js');
const docs=[{id:'kv_a',title:'DOM',path:'docs/monada-core/vault/50_projects/dom/PROJECT.md',type:'project_note',links:['kv_b','kv_b','kv_missing','kv_a']},{id:'kv_b',title:'Education',path:'docs/monada-core/vault/50_projects/dom/academy.md',type:'project_note',links:['kv_a','kv_c']},{id:'kv_c',title:'Practice',path:'docs/monada-core/vault/20_methods/p.md',type:'method',links:[]},{id:'kv_d',title:'Idea',path:'docs/monada-core/vault/10_world/d.md',type:'note',links:[]}];
test('only real released directed edges, no duplicates or self-link',()=>{const g=graphModel(docs);assert.equal(g.edges.length,3);assert.equal(g.neighbors.get('kv_a').size,1);assert.equal(g.neighbors.get('kv_b').size,2);assert.equal(g.neighbors.get('kv_d').size,0);assert.equal(g.byId.has('kv_missing'),false);});
test('local graph includes selected node and incoming + outgoing neighbors',()=>{const g=graphModel(docs,{focus:'kv_a',local:true});assert.deepEqual(g.docs.map(x=>x.id),['kv_a','kv_b']);assert.equal(g.edges.length,2);});
test('type, path and search filters intersect and do not synthesize links',()=>{const g=graphModel(docs,{type:'method',shelf:'20_methods',query:'practice'});assert.deepEqual(g.docs.map(x=>x.id),['kv_c']);assert.equal(g.edges.length,0);assert.equal(g.allEdges.length,3);assert.equal(graphModel(docs,{query:'missing'}).docs.length,0);});
test('layout deterministic, finite and distinct for sample',()=>{const a=graphPositions(docs),b=graphPositions(docs);assert.deepEqual([...a],[...b]);assert.equal(a.size,docs.length);for(const p of a.values())assert.ok(p.every(Number.isFinite));assert.equal(new Set([...a.values()].map(x=>x.join(','))).size,docs.length);});
test('geometry is type, not importance',()=>{assert.equal(marker(docs[0]),'system');assert.equal(marker(docs[2]),'method');assert.equal(marker(docs[3]),'idea');assert.equal(marker({type:'term'}),'concept');assert.equal(marker({type:'source'}),'source');});
const {parseViews,validateView}=require('../assets/js/gnosis-library.js');
const cell={label:'Знание',description:'Описание',target:'kv_a'};
test('strict embedded visualization parser with safe fallback and text preservation',()=>{
 const v={schema:1,type:'radial',title:'DOM',items:Array.from({length:6},()=>({...cell}))};
 const parts=parseViews('Intro\n```gnosis-view\n'+JSON.stringify(v)+'\n```\nAfter');assert.equal(parts.length,3);assert.equal(parts[1].view.items.length,6);assert.equal(parts[2].text,'After');
 for(const a of [{...v,script:'alert(1)'},{...v,items:[{...cell,target:'javascript:alert(1)'}]},{...v,items:[{...cell,html:'<script>'}]},{...v,type:'iframe'},{...v,items:[]}])assert.equal(validateView(JSON.stringify(a)),null);
 assert.equal(parseViews('```gnosis-view\nnot json\n```\n')[0].view,null);
});
test('matrix requires all 49 unique coordinates, targets are stable IDs',()=>{
 const items=Array.from({length:49},(_,i)=>({...cell,row:Math.floor(i/7)+1,col:i%7+1}));const m={schema:1,type:'matrix',title:'MONAD',items};
 assert.equal(validateView(JSON.stringify(m)).items.length,49);items[48]={...items[0]};assert.equal(validateView(JSON.stringify(m)),null);
});
