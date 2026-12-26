import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/worker.js';
import {binding,environment,mockNetwork} from './helpers.mjs';
const rpc = (cp,b) => cp.get(cp.idFromName('fixture')).fetch('https://control/',{method:'POST',body:JSON.stringify(b)}).then(r=>r.json());
const data = cp => { cp.get(cp.idFromName('fixture')); return cp.actors.get('fixture').data; };
// One retention call prunes a single prefix; the round-robin covers all of them
// after a few passes. These tests therefore drive several passes explicitly.
async function drain(cp,passes=14){let last;for(let i=0;i<passes;i++)last=await rpc(cp,{op:'retention'});return last;}
const days = n => n*86400000;

// A CONTROL_PLANE binding that records which operations the worker actually
// dispatched, while delegating to the same in-memory ControlPlane.
function spiedBinding() {
  const inner = binding(), ops = [];
  return {ops, actors: inner.actors, idFromName: inner.idFromName, get(id) {
    const stub = inner.get(id);
    return {fetch:(url,opts)=>{ try { ops.push(JSON.parse(opts.body).op); } catch { /* non-JSON body */ } return stub.fetch(url,opts); }};
  }};
}

async function runScheduled(env) {
  const waited = [];
  await worker.scheduled({scheduledTime:Date.now(), cron:'*/10 * * * *'}, env, {waitUntil:p=>waited.push(p)});
  await Promise.all(waited);
}

test('the cron handler runs a bounded retention pass for the shared and account scopes',async()=>{
  const cp = spiedBinding();
  const e = {...environment(), CONTROL_PLANE:cp};
  await e.KV.put('providers_123', JSON.stringify([
    {id:'dc_known', type:'linode', name:'known', token:'fixture', accountId:'acct-1'},
    {id:'dc_unknown', type:'linode', name:'unknown', token:'fixture-2'},
  ]));
  mockNetwork(()=>Response.json({errors:[{reason:'fixture denies all'}]},{status:403}));
  await runScheduled(e);
  assert.ok(cp.ops.includes('retention'),'the scheduled handler must dispatch retention to the control plane');
  const passes = cp.ops.filter(op=>op==='retention').length;
  assert.equal(passes,2,'one pass for the shared auth scope plus one for the cached account scope; an uncached identity is skipped, never rediscovered during cron');
});

test('a scheduled retention pass removes expired shared records and keeps live ones',async()=>{
  const cp = spiedBinding();
  const e = {...environment(), CONTROL_PLANE:cp};
  const now = Date.now();
  cp.get('v2:auth-v2');   // the fake binding creates an actor on first get()
  const shared = cp.actors.get('v2:auth-v2').data;
  shared.set('deny:stale', {until: now-1000});
  shared.set('deny:live', {until: now+600000});
  shared.set('pwd:stale', {h:'stale', u:'123', exp: now-1000, at: now-60000});
  mockNetwork(()=>Response.json({},{status:403}));
  await runScheduled(e);
  await runScheduled(e);   // the round-robin reaches the deny prefix on the second pass
  assert.equal(shared.has('deny:stale'), false, 'an expired deny record is pruned by a scheduled pass');
  assert.equal(shared.has('deny:live'), true, 'an unexpired deny record survives a scheduled pass');
});

test('retention prunes records past their own expiry and keeps live ones',async()=>{
  const cp=binding(),now=Date.now(),d=data(cp);
  d.set('idem:old',{state:'claimed',at:now-days(9),until:now-days(1)});
  d.set('idem:live',{state:'claimed',at:now,until:now+days(7)});
  d.set('deny:expired',{until:now-1000});
  d.set('deny:live',{until:now+600000});
  d.set('pwd:expired',{h:'a',u:'123',exp:now-1000,at:now-60000});
  d.set('pwd:live',{h:'b',u:'123',exp:now+60000,at:now});
  d.set('lb:expired',{v:{u:'123'},exp:now-1000});
  d.set('lb:live',{v:{u:'123'},exp:now+60000});
  d.set('throttle:expired',{n:5,until:now-1000});
  d.set('throttle:live',{n:1,until:now+60000});
  d.set('billing-attempt',now-days(9));
  await drain(cp);
  for(const k of ['idem:old','deny:expired','pwd:expired','lb:expired','throttle:expired','billing-attempt'])
    assert.equal(d.has(k),false,`${k} should have been pruned`);
  for(const k of ['idem:live','deny:live','pwd:live','lb:live','throttle:live'])
    assert.equal(d.has(k),true,`${k} is unexpired and must survive`);
  assert.equal(d.has('janitor:retention'),true,'the janitor cursor state must not be pruned');
});

test('retention never deletes leases, effects, live-linked or unreviewed receipts or audit',async()=>{
  const cp=binding(),now=Date.now(),d=data(cp);
  d.set('lease:42',{token:'t',until:now-1000,dispatched:true,operationId:'op-unknown',needsReview:true});
  d.set('effect:42',{kind:'uncertain',at:now-days(90),operationId:'op-unknown'});
  d.set('operation:op-unknown',{id:'op-unknown',serverId:'42',state:'unknown',warning:'inspect provider',reviewed:false,ts:new Date(now-days(90)).toISOString(),steps:[]});
  d.set('operation:op-accepted',{id:'op-accepted',serverId:'43',state:'accepted',reviewed:false,ts:new Date(now-days(90)).toISOString()});
  d.set('operation:op-dispatching',{id:'op-dispatching',serverId:'44',state:'dispatching',reviewed:false,ts:new Date(now-days(90)).toISOString()});
  d.set('operation:op-unreviewed',{id:'op-unreviewed',serverId:'45',state:'succeeded',reviewed:false,ts:new Date(now-days(90)).toISOString()});
  d.set('operation:op-warned',{id:'op-warned',serverId:'46',state:'failed',reviewed:true,warning:'may be offline',ts:new Date(now-days(90)).toISOString()});
  d.set('operation:op-leased',{id:'op-leased',serverId:'47',state:'succeeded',reviewed:true,warning:null,ts:new Date(now-days(90)).toISOString()});
  d.set('lease:47',{token:'t',until:now+60000,operationId:'op-leased'});
  await rpc(cp,{op:'auditappend',userId:'123',entry:{a:'reboot'}});
  await drain(cp,21);
  for(const k of ['lease:42','effect:42','operation:op-unknown','operation:op-accepted','operation:op-dispatching','operation:op-unreviewed','operation:op-warned','operation:op-leased','lease:47'])
    assert.equal(d.has(k),true,`${k} is safety evidence and must survive`);
  assert.equal((await rpc(cp,{op:'auditlist',userId:'123'})).audit.length,1,'audit stays append-only');
});

test('retention prunes only terminal, reviewed, warning-free receipts older than the window',async()=>{
  const cp=binding(),now=Date.now(),d=data(cp);
  d.set('operation:old-done',{id:'old-done',serverId:'1',state:'succeeded',reviewed:true,warning:null,ts:new Date(now-days(40)).toISOString()});
  d.set('operation:old-failed',{id:'old-failed',serverId:'2',state:'failed',reviewed:true,warning:null,ts:new Date(now-days(40)).toISOString()});
  d.set('operation:young-done',{id:'young-done',serverId:'3',state:'succeeded',reviewed:true,warning:null,ts:new Date(now-days(1)).toISOString()});
  d.set('operation:old-warned',{id:'old-warned',serverId:'4',state:'failed',reviewed:true,warning:'check provider',ts:new Date(now-days(40)).toISOString()});
  await drain(cp,21);
  assert.equal(d.has('operation:old-done'),false,'old reviewed completion is prunable');
  assert.equal(d.has('operation:old-failed'),false,'old reviewed failure is prunable');
  assert.equal(d.has('operation:young-done'),true,'receipts inside the window are kept');
  assert.equal(d.has('operation:old-warned'),true,'a warning keeps the receipt as evidence');
});

test('retention is bounded per pass, resumes from its cursor and reports progress',async()=>{
  const cp=binding(),now=Date.now(),d=data(cp);
  const total=520;
  for(let i=0;i<total;i++)d.set('idem:'+String(i).padStart(6,'0'),{state:'claimed',at:now-days(8),until:now-days(1)});
  const first=await rpc(cp,{op:'retention'});
  assert.equal(first.ok,true);
  assert.equal(first.retention.prefix,'idem:','the round-robin starts at the idempotency prefix');
  assert.equal(first.retention.scanned,200,'one pass is bounded to the key budget');
  assert.equal(first.retention.deleted,200);
  assert.equal(first.retention.finished,false,'a full page leaves the pass unfinished');
  const second=await rpc(cp,{op:'retention'});
  assert.equal(second.retention.scanned,200);
  assert.equal(second.retention.deleted,200);
  const third=await rpc(cp,{op:'retention'});
  assert.equal(third.retention.deleted,120,'the remainder is drained before advancing');
  assert.equal(third.retention.finished,true);
  assert.equal([...d.keys()].filter(k=>k.startsWith('idem:')).length,0);
  const fourth=await rpc(cp,{op:'retention'});
  assert.equal(fourth.retention.prefix,'deny:','an exhausted prefix advances to the next one');
});

test('a pruned idempotency key is reclaimable exactly as before',async()=>{
  const cp=binding(),now=Date.now(),d=data(cp);
  d.set('idem:update-7',{state:'claimed',at:now-1000,until:now-1000});
  await drain(cp,7);
  assert.equal(d.has('idem:update-7'),false,'the stale claim record is removed');
  assert.equal((await rpc(cp,{op:'claim',key:'update-7'})).ok,true,'claiming still works after retention');
  assert.equal((await rpc(cp,{op:'claim',key:'update-7'})).ok,false,'a fresh claim still dedupes');
});
