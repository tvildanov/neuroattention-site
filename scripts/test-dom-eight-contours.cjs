'use strict';
const assert=require('node:assert/strict');
const {axes,calculate}=require('../assets/js/dom-eight-contours');
const keys=[...new Set(axes.flatMap(axis=>Object.keys(axis.weights)))];
const scores=value=>Object.fromEntries(keys.map(key=>[key,{direct_score:value}]));
assert.equal(keys.length,13);
assert.equal(axes.length,8);
for(const axis of axes)assert.ok(Math.abs(Object.values(axis.weights).reduce((a,b)=>a+b,0)-1)<1e-9);
for(const value of [0,100])for(const result of calculate(scores(value))){
  assert.ok(Math.abs(result.value-value)<1e-9);assert.equal(Math.round(result.coverage*100),100);
}
assert.ok(calculate(Object.fromEntries(keys.map(k=>[k,70]))).every(d=>d.value===null));
const physical={interoception:{direct_score:50},proprioception:{direct_score:70},stability:{direct_score:80}};
assert.equal(Math.round(calculate(physical)[0].coverage*100),75);
assert.equal(calculate(physical)[0].value,64);
delete physical.stability;
assert.equal(calculate(physical)[0].value,null);
for(const value of [null,undefined,NaN,Infinity,-1,101,'50']){
  assert.ok(calculate(scores(value)).every(d=>d.value===null));
}
assert.ok(calculate({attention_control:{adjusted_score:90}}).every(d=>d.value===null));
assert.ok(calculate(null).every(d=>d.value===null));
console.log('EIGHT_CONTOURS_PASS weights, bounds, coverage, missing data and template isolation');
