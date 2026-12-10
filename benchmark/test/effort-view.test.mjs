import test from 'node:test';
import assert from 'node:assert/strict';
import {effortFamilies,effortDeltas,distinctModelCount} from '../../web/lib/effort-view.mjs';

const model=(id,o={})=>({id,engine:'E',effort:'high',baseModel:null,score:300,maxScore:376,main:null,period4:null,period4Pending:false,wallSeconds:100,outputTokens:1000,...o});
const combined=(id,main,p4,o={})=>model(id,{score:main+p4,maxScore:1276,main:{score:main,max:376},period4:{score:p4,max:900},...o});

test('a variant is compared with its base model in every scope both runs finished',()=>{
 const models=[combined('a',350,700),combined('a-max',356,760,{effort:'max',baseModel:'a',wallSeconds:300,outputTokens:4000}),model('b')];
 const [family]=effortFamilies(models);
 assert.equal(effortFamilies(models).length,1);
 assert.equal(family.base,'a');assert.equal(family.baseEffort,'high');
 assert.deepEqual(family.variants[0].delta,{main:6,period4:60,total:66});
 assert.equal(family.variants[0].wallRatio,3);assert.equal(family.variants[0].outputRatio,4);
 assert.deepEqual(effortDeltas(models),{'a-max':{base:'a',baseEffort:'high',scope:'total',delta:66}});
});

test('a variant that has only finished periods 1-3 is compared on that scope alone',()=>{
 const models=[combined('a',350,700),model('a-max',{effort:'max',baseModel:'a',score:360,period4Pending:true})];
 const v=effortFamilies(models)[0].variants[0];
 assert.deepEqual(v.delta,{main:10,period4:null,total:null});
 assert.equal(v.wallRatio,null); // base time covers periods 1-4, the variant only 1-3
 assert.equal(v.period4Pending,true);
 assert.equal(effortDeltas(models)['a-max'].scope,'main');
});

test('variants without a listed base or without any score are left out, and routes are flagged',()=>{
 const models=[model('a'),model('x-max',{baseModel:'missing'}),model('a-max',{baseModel:'a',score:null,maxScore:null}),model('a-xhigh',{baseModel:'a',effort:'xhigh',engine:'Other',score:310})];
 const families=effortFamilies(models);
 assert.deepEqual(families.map(f=>f.variants.map(v=>v.id)),[['a-xhigh']]);
 assert.equal(families[0].variants[0].routeDiffers,true);
 assert.equal(families[0].variants[0].delta.main,10);
});

test('variants are ordered by effort and counted once with their base model',()=>{
 const models=[model('a'),model('a-max',{baseModel:'a',effort:'max'}),model('a-xhigh',{baseModel:'a',effort:'xhigh'}),model('b')];
 assert.deepEqual(effortFamilies(models)[0].variants.map(v=>v.effort),['xhigh','max']);
 assert.equal(distinctModelCount(models),2);
});

test('an unfinished run of periods 1-3 is not compared',()=>{
 const models=[model('a'),model('a-max',{baseModel:'a',effort:'max',score:120,incomplete:true})];
 assert.deepEqual(effortFamilies(models),[]);
 assert.deepEqual(effortDeltas(models),{});
});

test('time and token ratios need both runs finished over the same scope',()=>{
 const base=model('a',{wallSeconds:100,outputTokens:1000});
 const done=effortFamilies([base,model('a-max',{baseModel:'a',effort:'max',wallSeconds:300,outputTokens:2000})])[0].variants[0];
 assert.equal(done.wallRatio,3);assert.equal(done.outputRatio,2);
 const waiting=effortFamilies([base,model('a-max',{baseModel:'a',effort:'max',wallSeconds:300,outputTokens:2000,period4Pending:true})])[0].variants[0];
 assert.equal(waiting.wallRatio,null);assert.equal(waiting.outputRatio,null);
});
