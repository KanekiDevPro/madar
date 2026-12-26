import test from 'node:test';
import assert from 'node:assert/strict';
import {ControlPlane} from '../src/control-plane.js';
import {binding,environment,mockNetwork,provider,request,context} from './helpers.mjs';
import worker,{__testHooks as h} from '../src/worker.js';
const rpc=(actor,b)=>actor.fetch('https://control/',{method:'POST',body:JSON.stringify(b)}).then(r=>r.json());
for(const action of ['resize','restore','snapshot','batch-create'])test(`${action}: restart mid-step remains unknown with durable warning and no replay`,async()=>{
 const cp=binding(),actor=cp.get('restart');const lease=await rpc(actor,{op:'acquire',resource:'42',operationId:'cut-'+action});
 await rpc(actor,{op:'dispatch',resource:'42',token:lease.token,operationId:'cut-'+action,step:{action,warning:'Server may remain offline; inspect before boot or retry.'}});
 // Simulate abrupt isolate loss: reconstruct the actor against exactly the same durable data.
 const stored=actor.data;stored.get('lease:42').until=Date.now()-1;
 const tx={get:async k=>structuredClone(stored.get(k)),put:async(k,v)=>stored.set(k,structuredClone(v)),delete:async k=>stored.delete(k),list:async({prefix='' }={})=>new Map([...stored].filter(([k])=>k.startsWith(prefix)))};
 const restarted=new ControlPlane({storage:{transaction:fn=>fn(tx),setAlarm:async()=>{}}});
 const recovered=await restarted.fetch(new Request('https://control/',{method:'POST',body:JSON.stringify({op:'recover'})})).then(r=>r.json());assert.equal(recovered.ok,true);
 const rec=await restarted.fetch(new Request('https://control/',{method:'POST',body:JSON.stringify({op:'operation',id:'cut-'+action})})).then(r=>r.json());
 assert.equal(rec.operation.state,'unknown');assert.match(rec.operation.warning,/offline/);assert.equal(rec.operation.steps[0].state,'unknown');
 assert.equal((await restarted.fetch(new Request('https://control/',{method:'POST',body:JSON.stringify({op:'acquire',resource:'42'})})).then(r=>r.json())).reason,'uncertain');
});
test('recovery alarm never interrupts a live lease between accepted steps',async()=>{
 const a=binding().get('live');const l=await rpc(a,{op:'acquire',resource:'42',operationId:'live-flow'});await rpc(a,{op:'dispatch',resource:'42',token:l.token});await rpc(a,{op:'pending',resource:'42',token:l.token});await rpc(a,{op:'recover'});assert.equal((await rpc(a,{op:'guard',resource:'42',token:l.token})).ok,true);
});
test('a second simultaneous dispatch cannot overwrite the first step checkpoint',async()=>{
 const a=binding().get('serial');const l=await rpc(a,{op:'acquire',resource:'create'});await rpc(a,{op:'dispatch',resource:'create',token:l.token});assert.equal((await rpc(a,{op:'dispatch',resource:'create',token:l.token})).ok,false);
});
test('accepted step checkpoint survives restart, recovery never invents completion',async()=>{
 const a=binding().get('accepted');const lease=await rpc(a,{op:'acquire',resource:'42',operationId:'accepted-cut'});
 await rpc(a,{op:'dispatch',resource:'42',token:lease.token,operationId:'accepted-cut',step:{action:'resize',warning:'Server may remain offline'}});
 await rpc(a,{op:'pending',resource:'42',token:lease.token,receipt:{kind:'do-action',id:91}});
 a.data.get('lease:42').until=Date.now()-1;
 await rpc(a,{op:'recover'});const r=await rpc(a,{op:'operation',id:'accepted-cut'});
 assert.equal(r.operation.state,'unknown');assert.equal(r.operation.steps[0].receipt.id,91);assert.equal(r.operation.steps[0].state,'accepted');
});
test('interrupted Linode batch stores each accepted member before next request, never stores root password',async()=>{
 const e=environment();await e.KV.put('providers_123',JSON.stringify([provider]));let n=0;
 mockNetwork((u,o)=>{if(o.method==='POST'){if(++n===2)throw Error('timeout after acceptance');return Response.json({id:41,label:'batch-1'})}return Response.json({id:41,label:'batch-1',status:'running'})});
 await h.runWithLock('123',provider.id+':create',e,async()=>{await h.apiRequest(provider,'/linode/instances','POST',{label:'batch-1',root_pass:'NeverPersistSecret234'},e);await h.apiRequest(provider,'/linode/instances','POST',{label:'batch-2',root_pass:'NeverPersistSecret234'},e)});
 const actor=[...e.CONTROL_PLANE.actors.values()].find(a=>[...a.data.keys()].some(k=>k.startsWith('operation:')));assert.ok(actor);
 const rec=[...actor.data].find(([k])=>k.startsWith('operation:'))[1];assert.equal(rec.state,'unknown');assert.equal(rec.steps[0].receipt.ids[0],41);assert.equal(rec.steps[1].state,'unknown');assert.ok(!JSON.stringify([...actor.data]).includes('NeverPersistSecret234'));
});
test('accepted create receipt never blocks the next create, even after alarm recovery',async()=>{
  const a=binding().get('create-flow');const l=await rpc(a,{op:'acquire',resource:'create',operationId:'create-1'});
  await rpc(a,{op:'dispatch',resource:'create',token:l.token,operationId:'create-1',step:{action:'create',target:'create'}});
  await rpc(a,{op:'pending',resource:'create',token:l.token,receipt:{kind:'provider-response',ids:[41]}});
  await rpc(a,{op:'release',resource:'create',token:l.token});
  await rpc(a,{op:'recover'});
  assert.equal((await rpc(a,{op:'acquire',resource:'create',operationId:'create-2'})).ok,true);
});
test('interrupted create without a provider response still blocks until review',async()=>{
  const a=binding().get('create-unknown');const l=await rpc(a,{op:'acquire',resource:'create',operationId:'create-unknown-1'});
  await rpc(a,{op:'dispatch',resource:'create',token:l.token,operationId:'create-unknown-1',step:{action:'create',target:'create'}});
  a.data.get('lease:create').until=Date.now()-1;
  await rpc(a,{op:'recover'});
  assert.equal((await rpc(a,{op:'acquire',resource:'create'})).ok,false);
});
test('inventory exposes durable warnings after an interrupted workflow',async()=>{
 const e=environment();await e.KV.put('providers_123',JSON.stringify([provider]));
 mockNetwork((u,o)=>u.includes('/linode/types')?Response.json({data:[]}):u.includes('/images')?Response.json({data:[]}):u.includes('/regions')?Response.json({data:[]}):Response.json({data:[]}));
 await h.runWithLock('123',provider.id+':42',e,async()=>{await h.apiRequest(provider,'/linode/instances/42/shutdown','POST',{},e);throw Error('cut after shutdown')}).catch(()=>{});
 const result=await worker.fetch(request('/api/servers'),e,context).then(r=>r.json());assert.ok(result.operationWarnings?.some(w=>w.serverId==='42'&&w.state==='unknown'));
});
