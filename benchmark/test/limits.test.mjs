import test from 'node:test';
import assert from 'node:assert/strict';
import {sameExceptLimits} from '../limits.mjs';
const p={model:'a',effort:'max',group_timeout_seconds:600,concurrency:2,cost_limit_usd:25};
test('a limit change may alter only the time limit and the cost cap',()=>{
 assert.equal(sameExceptLimits(p,{...p,group_timeout_seconds:1800,cost_limit_usd:60}),true);
 assert.equal(sameExceptLimits(p,{...p,group_timeout_seconds:1800,effort:'high'}),false);
 assert.equal(sameExceptLimits(p,{...p,sdk_version:'x'}),false);
 assert.equal(sameExceptLimits(undefined,p),false);
});
