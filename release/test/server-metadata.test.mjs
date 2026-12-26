import test from 'node:test';
import assert from 'node:assert/strict';
import worker,{__testHooks as h} from '../src/worker.js';
import {environment,context,request,provider} from './helpers.mjs';
test('private metadata is scoped, revisioned, validated and sampled only for subscribed resources',async()=>{
 const e=environment();
 await e.KV.put('providers_123',JSON.stringify([provider]));
 const owner=(await h.mintSession('123',e)).token;
 const other=(await h.mintSession('456',e)).token;
 const body={action:'metadata',providerId:provider.id,serverId:'42',metadata:JSON.stringify({note:'سلام',trafficGiB:42,budgetUsd:15,expiresOn:'2027-03-12'})};
 const save=(b,key=owner)=>worker.fetch(request('/api/workspace/save',b,key),e,context);
 const load=async key=>(await (await worker.fetch(request('/api/workspace',null,key),e,context)).json()).metadata;
 assert.equal((await save(body,'viewer')).status,403);
 assert.equal((await save(body,other)).status,404);
 assert.equal((await save({...body,metadata:'{"expiresOn":"2027-02-30"}'})).status,400);
 assert.equal((await save({...body,metadata:'{"budgetUsd":-1}'})).status,400);
 assert.equal((await save(body)).status,200);
 assert.equal((await save(body)).status,409);
 assert.deepEqual(await load('viewer'),[]);
 assert.deepEqual(await load(other),[]);
 const sample=rows=>h.controlCall(e,'123','auth',{op:'server-meta',action:'observe',rows});
 await sample([{account:provider.id,serverId:'42',ip:'192.0.2.1'},{account:provider.id,serverId:'11',ip:'192.0.2.2'}]);
 await sample([{account:provider.id,serverId:'42',trafficGiB:0}]);
 await sample([{account:provider.id,serverId:'42',ip:'192.0.2.3'}]);
 const items=await load(owner);assert.equal(items.length,1);assert.equal(items[0].note,'سلام');
 assert.equal(items[0].history.length,2);assert.equal(items[0].history[0].trafficGiB,0);
 assert.equal(items[0].history[1].ip,'192.0.2.3');
 assert.equal((await save({...body,revision:items[0].revision})).status,200);
});

test('scheduled action requires explicit confirmation, can be cancelled and never invokes a provider',async()=>{
 const e=environment();
 await e.KV.put('providers_123',JSON.stringify([provider]));
 const owner=(await h.mintSession('123',e)).token;
 const api=metadata=>worker.fetch(request('/api/workspace/save',{action:'metadata',providerId:provider.id,serverId:'42',metadata:JSON.stringify(metadata)},owner),e,context);
 const at=Date.now()+3600000;
 assert.equal((await api({plan:{at,verb:'shutdown'}})).status,400);
 assert.equal((await api({plan:{at,verb:'destroy',approved:true}})).status,400);
 const saved=await (await api({plan:{at,verb:'reboot',approved:true}})).json();
 assert.equal(saved.metadata[0].plan.at,at);
 const cancel=await worker.fetch(request('/api/workspace/save',{action:'metadata',providerId:provider.id,serverId:'42',metadata:'{}',revision:saved.metadata[0].revision},owner),e,context);
 assert.equal((await cancel.json()).metadata[0].plan,null);
});
test('cron health only records completion from the current lock holder',async()=>{
 const e=environment();
 const rpc=b=>h.controlCall(e,'cron','auth',b);
 const lock=await rpc({op:'cronlock'});
 await rpc({op:'cronunlock',token:'stale',failed:[]});
 assert.equal((await rpc({op:'cronstatus'})).latest,null);
 await rpc({op:'cronunlock',token:lock.token,failed:['Monitoring']});
 const result=await rpc({op:'cronstatus'});
 assert.deepEqual(result.latest.failed,['Monitoring']);
 assert.ok(result.latest.finished>=result.latest.started);
});

test('only owner can store and remove public keys, rejects malformed material',async()=>{
 const e=environment();
 const key='ssh-ed25519 '+Buffer.concat([Buffer.from('0000000b','hex'),Buffer.from('ssh-ed25519'),Buffer.from('00000020','hex'),Buffer.alloc(32,42)]).toString('base64');
 const owner=(await h.mintSession('123',e)).token;
 const post=(body,who=owner)=>worker.fetch(request('/api/workspace/save',body,who),e,context);
 const save={action:'save-key',name:'fixture',publicKey:key};
 assert.equal((await post(save,'viewer')).status,403);
 assert.equal((await post({...save,publicKey:'not a key'})).status,400);
 const r=await post(save);assert.equal(r.status,200);
 const data=await r.json();assert.match(data.keys[0].fingerprint,/^SHA256:/);
 assert.equal((await (await post(save)).json()).keys.length,1);
 const read=await worker.fetch(request('/api/workspace',null,'viewer'),e,context);
 assert.deepEqual((await read.json()).keys,[]);
 assert.equal((await (await post({action:'delete-key',id:data.keys[0].id})).json()).keys.length,0);
});

test('public key library rejects malformed RSA parameters and bogus curve points',async()=>{
 const {sshFingerprint}=await import('../src/ssh-public.js');
 const wire=fields=>fields[0]+' '+Buffer.concat(fields.map(x=>{
   const b=Buffer.from(x),n=Buffer.alloc(4);n.writeUInt32BE(b.length);return Buffer.concat([n,b]);
 })).toString('base64');
 assert.equal(await sshFingerprint(wire(['ssh-rsa',[1],[1]])),null);
 assert.equal(await sshFingerprint(wire(['ecdsa-sha2-nistp256','nistp256',[4,...Array(64).fill(0)]])),null);
});
