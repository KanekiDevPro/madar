import test from 'node:test';
import assert from 'node:assert/strict';
import {__testHooks as h} from '../src/worker.js';
import {environment,mockNetwork,provider} from './helpers.mjs';
test('failed AWS billing query consumes durable hourly budget shared across admins and aliases',async()=>{
 const e=environment();Object.assign(e,{AWS_ACCESS_KEY_ID:'fixture',AWS_SECRET_ACCESS_KEY:'fixture'});const p={...provider,type:'aws',region:'us-east-1'};
 const calls=mockNetwork(()=>Response.json({__type:'AccessDeniedException'},{status:400}));
 const first=await h.refreshAwsAccount('123',p,e);assert.equal(first.ok,false);
 await h.refreshAwsAccount('456',{...p,id:'dc_alias',region:'eu-west-1'},e);assert.equal(calls.length,1);
});
test('successful AWS billing uses DO cache when KV copy is missing',async()=>{
 const e=environment();Object.assign(e,{AWS_ACCESS_KEY_ID:'fixture',AWS_SECRET_ACCESS_KEY:'fixture'});const p={...provider,type:'aws',region:'us-east-1'};
 const calls=mockNetwork((u,o)=>{const target=o.headers['X-Amz-Target'];if(target.includes('FreeTier'))return Response.json({freeTierUsages:[]});return Response.json({ResultsByTime:[{Estimated:true,Total:{UnblendedCost:{Amount:'5',Unit:'USD'},AmortizedCost:{Amount:'4',Unit:'USD'}},Groups:[]}]})});
 const first=await h.refreshAwsAccount('123',p,e);assert.equal(first.ok,true);const n=calls.length;e.KV.data.clear();
 const second=await h.refreshAwsAccount('456',{...p,id:'dc_alias'},e);assert.equal(second.mtdUnblended,5);assert.equal(second.providerEstimated,true);assert.equal(calls.length,n);
});
