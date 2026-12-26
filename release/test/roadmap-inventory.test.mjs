import test from 'node:test';
import assert from 'node:assert/strict';
import worker,{__testHooks as h} from '../src/worker.js';
import {environment,context,request,mockNetwork,provider} from './helpers.mjs';
test('direct verified backup works when list quota is exhausted and never trusts a marker alone',async()=>{
 const e=environment();
 await h.runScheduledBackup(e);
 const key=(await e.KV.list({prefix:'scheduled-backup:auth-v2:'})).keys[0].name;
 let lists=0;e.KV.list=async()=>{lists++;throw Error('429')};
 const state=async()=> (await (await worker.fetch(request('/api/backup/status?scope=shared'),e,context)).json()).scopes[0];
 await h.runScheduledBackup(e);
 assert.equal(lists,0);
 const good=await state();assert.equal(good.status,'current');assert.equal(good.snapshotsKept,null);
 await e.KV.put(key,'{}');
 assert.equal((await state()).status,'unavailable');
});
test('summary issues every traffic batch and independently reads accounts, in stable order',async()=>{
 const e=environment();
 const accounts=[provider,{...provider,id:'dc_other',accountId:'other',token:'other'}];
 await e.KV.put('providers_123',JSON.stringify(accounts));
 let concurrent=0,peak=0;
 mockNetwork(async url=>{
   if(!url.includes('/linode/instances?'))return Response.json({error:true},{status:404});
   peak=Math.max(++concurrent,peak); await new Promise(done=>setTimeout(done,30)); concurrent--;
   return Response.json({data:Array.from({length:81},(_,i)=>({id:i+10,label:'fixture',status:'running',region:'us-east',type:'g6-nanode-1',ipv4:['192.0.2.42'],specs:{vcpus:1,memory:1024,disk:25600}})),pages:1});
 });
 const data=await (await worker.fetch(request('/api/servers',null,'admin',{'X-Madar-Inventory':'summary'}),e,context)).json();
 assert.equal(peak,2);assert.deepEqual(data.trafficTickets.map(b=>b.serverIds.length),[40,40,1,40,40,1]);
 assert.deepEqual(data.accountReads.map(r=>r.id),accounts.map(a=>a.id));
 assert.ok(data.accountReads.every(r=>r.elapsedMs>=0));
});

test('capability definitions match adapter power constraints and unknown providers are unsupported',async()=>{
 const {capabilities}=await import('../src/provider-capabilities.js');
 const {actionAdapterFor}=await import('../src/provider-actions.js');
 for(const provider of ['do','linode']){
   const rules=capabilities(provider),adapter=actionAdapterFor(provider);
   for(const field of ['requiresStoppedResize','requiresStoppedSnapshot','requiresStoppedPasswordReset','acceptsRootPassword'])
     assert.equal(rules[field],adapter[field]);
 }
 assert.equal(capabilities('aws').requiresStoppedResize,true);
 assert.equal(capabilities('unknown'),null);
});

test('legacy operation warnings are localized on read without misleading create guidance',async()=>{
 const {warningText}=await import('../src/operation-messages.js');
 const legacy='Operation interrupted or completion unverified; server may remain offline. Inspect provider before boot or retry.';
 assert.match(warningText(legacy,'create'),/ساخت/);
 assert.doesNotMatch(warningText(legacy,'create'),/خاموش/);
 assert.match(warningText(legacy,'42'),/خاموش/);
 assert.equal(warningText('custom','42'),'custom');
});

test('wrong provider, unsupported verb and mismatched server ID stop before dispatch',async()=>{
 let calls=0;
 mockNetwork(()=>{calls++;throw Error('unexpected dispatch')});
 for(const [type,id,action] of [['unknown','10','destroy'],['do','i-12345678','destroy'],['aws','10','shutdown'],['aws','i-12345678','rebuild'],['linode',['10'],'destroy']]){
   const result=await h.executeDirectAction('123',{...provider,type},action,id,null,environment());
   assert.equal(result.error,true);
   assert.match(result.message,/برای این دیتاسنتر معتبر نیست/);
   assert.equal(calls,0);
 }
});

test('a provider failure after a mutation never suggests blindly repeating the action',async()=>{
 const e=environment();
 await e.KV.put('providers_123',JSON.stringify([provider]));
 mockNetwork(()=>Response.json({message:'fixture-sensitive'},{status:503}));
 let out;
 await h.runWithLock('123',provider.id+':42',e,async()=>{
   out=await h.apiRequest(provider,'/linode/instances/42/reboot','POST',{},e);
 });
 assert.equal(out.unknown,true);
 assert.match(out.message,/نامعلوم/);
 assert.doesNotMatch(out.message,/دوباره تلاش کنید|fixture-sensitive/);
});

test('the capability contract matches web provisioning, sampling, restore and action adapters',async()=>{
 const {capabilities,supportsAction}=await import('../src/provider-capabilities.js');
 const {createAdapterFor}=await import('../src/provider-create.js');
 for(const [type,traffic,restore] of [['do','egress-estimate','image'],['linode','transfer','backup'],['aws',null,'volume']]){
   const cap=capabilities(type);
   assert.equal(cap.webCreate,!!createAdapterFor(type));
   assert.equal(cap.traffic,traffic);
   assert.equal(cap.restore,restore);
   assert.ok(Object.isFrozen(cap.actions));
   assert.ok(supportsAction(type,'snaps'));
   assert.equal(supportsAction(type,'password_reset'),type!=='aws');
   assert.equal(supportsAction(type,'unsupported'),false);
 }
 for(const type of [null,'unknown','__proto__','constructor',['do']])assert.equal(supportsAction(type,'destroy'),false);
});
