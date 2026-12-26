import test from 'node:test';
import assert from 'node:assert/strict';
import {__testHooks as hooks} from '../src/worker.js';
import {environment,mockNetwork,provider} from './helpers.mjs';

test('a provider Retry-After is shared by aliases and does not delay or retry unrelated accounts',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.now()});
  const env=environment();
  const calls=mockNetwork((url,options)=>options.headers.Authorization==='Bearer fixture'
    ? new Response('',{status:429,headers:{'Retry-After':'20'}}) : Response.json({ok:true}));
  const first=await hooks.apiRequest(provider,'/account','GET',null,env);
  assert.equal(first.retryAfterSeconds,20);
  const alias=await hooks.apiRequest({...provider,id:'dc_alias'},'/account/transfer','GET',null,env);
  assert.equal(alias.notSent,true);
  assert.equal(alias.retryAfterSeconds,20);
  assert.equal((await hooks.apiRequest({...provider,token:'fixture-other'},'/account','GET',null,env)).ok,true);
  assert.equal(calls.length,2);
  t.mock.timers.tick(20000);
  await hooks.apiRequest(provider,'/account','GET',null,env);
  assert.equal(calls.length,3);
});
