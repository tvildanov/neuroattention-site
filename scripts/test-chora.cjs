'use strict';
const assert=require('node:assert/strict'),{test}=require('node:test'),crypto=require('node:crypto');
const {suggestions,captureInput,validateItems}=require('../api/services/chora');
test('suggestions preserve source anchors and never set a deadline',()=>{
 const text='  Идея: учебный проект\n- Хочу изучить метод\nЧто измерять?\nЗадача: сделать конспект';
 const a=suggestions(text);assert.deepEqual(a.map(x=>x.kind),['idea','intention','question','task']);
 for(const i of a){assert.equal(i.due,null);assert.equal(i.status,'open');assert.equal(text.slice(...i.anchor),i.text)}
});
test('capture preserves original bytes, retry hashes identical and new source conflicts',()=>{
 const data={operation_id:crypto.randomUUID(),text:'  Оригинал\n',occurred_at:'2026-12-30T12:00:00Z'};
 const a=captureInput(data);assert.equal(a.source.text,data.text);assert.equal(a.hash,captureInput(data).hash);assert.notEqual(a.hash,captureInput({...data,text:'changed'}).hash);
 assert.throws(()=>captureInput({...data,text:' '}));assert.throws(()=>captureInput({...data,operation_id:'nope'}));
});
test('review anchors controlled by server, dates optional and no task fields on notes',()=>{
 const original='Хочу проверить\nВопрос?',a=suggestions(original);a[0].due='2026-12-31';a[0].anchor=[999,999];
 assert.deepEqual(validateItems(a,original)[0].anchor,[0,14]);assert.equal(validateItems(a,original)[1].due,null);
 assert.throws(()=>validateItems([{...a[0],due:'2026-02-30'}],original));assert.throws(()=>validateItems([{...a[1],due:'2026-12-31'}],original));
 assert.throws(()=>validateItems([a[0],a[0]],original));assert.throws(()=>validateItems([{...a[0],id:'forged'}],original));
});
