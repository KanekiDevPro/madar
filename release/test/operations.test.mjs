import test from 'node:test';
import assert from 'node:assert/strict';
import worker,{__testHooks as h} from '../src/worker.js';
import {environment,context,request,mockCreateNetwork, mockNetwork,provider as p} from './helpers.mjs';
const seed=async e=>e.KV.put('providers_123',JSON.stringify([p]));
const catalog=async e=>e.KV.put('catalog5_linode_'+p.id,JSON.stringify({regions:[{s:'us-east'}],sizes:[{s:'g6-nanode-1',p:5}],images:[{s:'linode/ubuntu24.04'}]}));
test('server timeline API serves continued pages without widening the requested server',async()=>{
 const e=environment();
 await seed(e);
 const scope=await h.providerScope(p,e);
 const ledger=e.CONTROL_PLANE.get('v2:'+scope).data;
 for(let i=0;i<11;i++){
  const id='paged-'+String(i).padStart(2,'0');
  ledger.set('operation:'+id,{id,userId:'123',providerId:p.id,serverId:'42',state:'succeeded'});
 }
 const timeline='/api/operation?providerId='+p.id+'&serverId=42';
 const get=path=>worker.fetch(request(path),e,context);
 const first=await get(timeline);
 assert.equal(first.status,200);
 const page=await first.json();
 assert.equal(page.operations.length,10);
 assert.equal(page.complete,true);
 assert.match(page.nextCursor,/^[A-Za-z0-9_-]+$/);
 const param='&cursor='+encodeURIComponent(page.nextCursor);
 const next=await get(timeline+param);
 assert.equal(next.status,200);
 const last=await next.json();
 assert.deepEqual(last.operations.map(r=>r.id),['paged-10']);
 assert.equal(last.nextCursor,null);
 assert.equal((await get(timeline.replace('42','43')+param)).status,400);
 assert.equal((await get('/api/operation?providerId='+p.id+param)).status,400);
 assert.equal((await get(timeline+'&cursor=malformed')).status,400);
});
test('mutation API returns accepted receipt, repeated key has exactly one effect',async()=>{
 const e=environment();await seed(e);let effects=0;mockNetwork((url,o)=>o.method==='GET'?Response.json({id:42,label:'Audit',status:'running',type:'g6-nanode-1'}):(effects++,Response.json({})));
 const body={providerId:p.id,serverId:'42',action:'reboot'},key='repeat-key-123';
 const one=await worker.fetch(request('/api/action',body,'admin',{'Idempotency-Key':key}),e,context);assert.equal(one.status,202);const d=await one.json();assert.equal(d.operationState,'accepted');
 const two=await worker.fetch(request('/api/action',body,'admin',{'Idempotency-Key':key}),e,context);assert.equal(two.status,409);assert.equal(effects,1);
 const receipt=await (await worker.fetch(request('/api/operation?providerId='+p.id+'&id='+key),e,context)).json();assert.equal(receipt.operation.state,'accepted');
});
test('transport outage blocks the exact resource indefinitely and reports unknown',async()=>{
 const e=environment();await seed(e);mockNetwork((url,o)=>{if(o.method==='GET')return Response.json({id:42,label:'Audit',status:'running'});throw Error('injected connection loss')});
 const body={providerId:p.id,serverId:'42',action:'reboot'};const r=await (await worker.fetch(request('/api/action',body),e,context)).json();assert.equal(r.operationState,'unknown');
 const again=await worker.fetch(request('/api/action',body),e,context);assert.equal(again.status,409);assert.equal((await again.json()).effect.operationId,r.operationId);
});
test('malformed JSON accepted mutation never silently unlocks',async()=>{
 const e=environment();await seed(e);mockNetwork(()=>new Response('{broken',{status:200}));let out;await h.runWithLock('123',p.id+':42',e,async()=>out=await h.apiRequest(p,'/linode/instances/42/reboot','POST',{},e));assert.equal(out.unknown,true);assert.equal(await h.runWithLock('123',p.id+':42',e,async()=>{}),false);
});
test('cross-resource mutation is rejected before network',async()=>{
 const e=environment();await seed(e);const calls=mockNetwork(()=>Response.json({}));let out;await h.runWithLock('123',p.id+':42',e,async()=>out=await h.apiRequest(p,'/linode/instances/43/reboot','POST',{},e));assert.equal(out.error,true);assert.equal(calls.length,0);
});
test('Linode backup enable/cancel use documented POST endpoints',async()=>{
 const e=environment();await seed(e);const calls=mockNetwork(()=>Response.json({}));await h.runWithLock('123',p.id+':42',e,async()=>{assert.equal((await h.executeDirectAction('123',p,'enable_backups','42',null,e)).ok,true);assert.equal((await h.executeDirectAction('123',p,'disable_backups','42',null,e)).ok,true)});assert.deepEqual(calls.map(x=>[x.method,x.url.split('/42/')[1]]),[['POST','backups/enable'],['POST','backups/cancel']]);
});
test('chosen root password only transmitted to provider; reset requires offline',async()=>{
 const e=environment();await seed(e);const password='AuditPassword234';let off=false;const calls=mockNetwork((url,o)=>o.method==='GET'?Response.json({id:42,label:'Audit',status:off?'offline':'running'}):Response.json({}));let out;
 await h.runWithLock('123',p.id+':42',e,async()=>out=await h.executeDirectAction('123',p,'password_reset','42',null,e,password));assert.equal(out.error,true);assert.equal(calls.filter(c=>c.method==='POST').length,0);
 off=true;await h.runWithLock('123',p.id+':42',e,async()=>out=await h.executeDirectAction('123',p,'password_reset','42',null,e,password));assert.equal(out.ok,true);assert.equal(JSON.parse(calls.at(-1).body).root_pass,'AuditPassword234');assert.ok(!JSON.stringify(out).includes('AuditPassword234'));
});
test('web batch preserves failed member details and notification status',async()=>{
 const e=environment();await seed(e);await catalog(e);let n=0;mockCreateNetwork((url,o)=>{if(url.includes('telegram'))return Response.json({ok:false},{status:403});if(o.method==='POST'){n++;return n===2?Response.json({error:'denied'},{status:400}):Response.json({id:n,label:'audit-'+n})}return Response.json({id:n,label:'audit-'+n,status:'running'})});let res;
 await h.runWithLock('123',p.id+':create',e,async()=>res=await h.handleApiCreateServerCore(request('/api/create-server',{providerId:p.id,providerType:'linode',name:'audit',region:'us-east',size:'g6-nanode-1',image:'linode/ubuntu24.04',password:'AuditPassword234',count:3}),e));const d=await res.json();assert.equal(d.count,2);assert.equal(d.requested,3);assert.equal(d.partial,true);assert.equal(d.failed.length,1);assert.equal(d.notification.delivered,false);
});
test('schedule migration preserves same server ID on two providers',async()=>{
 const e=environment();await e.KV.put('snapsched_123',JSON.stringify({'42':{pid:p.id,type:'linode',interval:'daily'},'dc_second:42':{pid:'dc_second',type:'do',interval:'weekly'}}));const out=await h.loadSchedSnap('123',e);assert.equal(Object.keys(out).length,2);assert.equal(out[p.id+':42'].serverId,'42');assert.equal(out['dc_second:42'].serverId,'42');await h.saveSchedSnap('123',out,e);assert.deepEqual(await h.loadSchedSnap('123',e),out);
});
test('IP watches with colliding IDs never overwrite across providers',async()=>{
 const e=environment();await h.registerIpWatch('123',p,123,1,{serverId:'42',name:'one'},e);await h.registerIpWatch('123',{...p,id:'dc_second',type:'do'},123,2,{serverId:'42',name:'two'},e);assert.equal((await h.loadIpWatch('123',p.id+':42',e)).name,'one');assert.equal((await h.loadIpWatch('123','dc_second:42',e)).name,'two');
});
test('two tokens of one verified account share a resource lease',async()=>{
 const e=environment();const other={...p,id:'dc_alias',token:'second-token'};await e.KV.put('providers_123',JSON.stringify([p,other]));mockNetwork(()=>Response.json({euuid:'fixture-account'}));let blocked;
 await h.runWithLock('123',p.id+':42',e,async()=>{blocked=await h.runWithLock('123',other.id+':42',e,async()=>{})});assert.equal(blocked,false);
});
test('unverifiable account identity fails closed before mutation',async()=>{
 const e=environment();e.KV.data.delete([...e.KV.data.keys()].find(k=>k.startsWith('account_scope_')));await seed(e);const calls=mockNetwork(()=>Response.json({},{status:403}));assert.equal(await h.runWithLock('123',p.id+':42',e,async()=>{throw Error('must not execute')}),false);assert.ok(calls.every(c=>c.method==='GET'));
});
test('bootstrap returns the verified session while Telegram cleanup is pending, and records retries',async()=>{
 const e=environment(), pending=[];
 const link=await h.mintLiveBootstrap('123','https://audit.invalid',e,{chat:123,msg:45});
 const telegram=Promise.withResolvers(), started=Promise.withResolvers();
 mockNetwork(async url=>{assert.ok(url.includes('/deleteMessage'));started.resolve();await telegram.promise;return Response.json({ok:false},{status:503});});
 const exchange=worker.fetch(request('/api/bootstrap',{bootstrap:link.token+'.'+link.seal},''),e,{waitUntil:task=>pending.push(task)});
 let timeout;
 try{
  const deadline=new Promise((_,reject)=>{timeout=setTimeout(()=>reject(Error('bootstrap waited for Telegram cleanup')),4000);});
  await Promise.race([started.promise,deadline]);
  const response=await Promise.race([exchange,deadline]);
  assert.equal(response.status,200);
  const {session}=await response.json();
  assert.equal((await worker.fetch(request('/api/auth',null,session),e,context)).status,200);
 }finally{clearTimeout(timeout);telegram.resolve();await Promise.all(pending);}
 assert.ok(await e.KV.get('liveboot_clean_'+link.token));
});
test('magic link full bootstrap concurrent replay one winner and audience-bound',async()=>{
 const e=environment();const b=await h.mintLiveBootstrap('123','https://audit.invalid',e,{});const body={bootstrap:b.token+'.'+b.seal};
 const r=await Promise.all(Array.from({length:12},()=>worker.fetch(request('/api/bootstrap',body,''),e,context)));assert.equal(r.filter(r=>r.status===200).length,1);
 const winner=await r.find(r=>r.status===200).json();assert.equal((await worker.fetch(request('/api/auth',null,winner.session),e,context)).status,200);
 const bad=await h.mintLiveBootstrap('123','https://foreign.invalid',e,{});assert.equal((await worker.fetch(request('/api/bootstrap',{bootstrap:bad.token+'.'+bad.seal},''),e,context)).status,401);
});

test('panel secrets are confined to the intended Linode POST, including on provider errors',async()=>{
 for(const action of ['password_reset','rebuild','create','rejected']){
  const env=environment();
  await seed(env);
  await catalog(env);
  const secret='Fixture9'+crypto.randomUUID().replaceAll('-','');
  const vm={id:42,type:'g6-nanode-1',label:'audit',status:'offline',ipv4:['192.0.2.42']};
  const calls=mockCreateNetwork((url,o)=>{
   if(url.includes('telegram'))return Response.json({ok:true,result:{message_id:1}});
   if(o.method==='POST'&&action==='rejected')return Response.json({error:secret},{status:400});
   if(o.method==='POST'&&url.endsWith('/password'))return Response.json({});
   return Response.json(vm);
  });
  const fields=action==='create'?{providerId:p.id,providerType:p.type,name:'audit',region:'us-east',size:vm.type,image:'linode/ubuntu24.04'}:
   {providerId:p.id,serverId:'42',action:action==='rejected'?'password_reset':action,...(action==='rebuild'?{param:'linode/ubuntu24.04',confirmName:'audit'}:{})};
  if(action==='password_reset'){
   const malformed=await worker.fetch(request('/api/action',{...fields,param:secret,password:secret}),env,context);
   assert.equal(malformed.status,400);
   assert.equal(calls.length,0);
  }
  const logs=[];
  const original=console.error;
  let response;
  try{
   console.error=(...args)=>logs.push(args);
   response=await worker.fetch(request(action==='create'?'/api/create-server':'/api/action',{...fields,password:secret}),env,context);
  }finally{console.error=original;}
  const text=await response.text();
  assert.equal(response.ok,action!=='rejected',action);
  const posts=calls.filter(c=>c.method==='POST'&&new URL(c.url).hostname==='api.linode.com');
  assert.equal(posts.length,1,action);
  assert.equal(posts[0].redirect,'manual');
  assert.ok(JSON.parse(posts[0].body).root_pass===secret);
  const scope=await h.providerScope(p,env);
  const persisted=[...env.CONTROL_PLANE.get('v2:'+scope).data,...env.KV.data];
  assert.ok(!JSON.stringify([persisted,text,logs,calls.filter(c=>c!==posts[0])]).includes(secret),action);
  assert.ok(!Object.hasOwn(env,'__provisionPassword'));
 }
});
