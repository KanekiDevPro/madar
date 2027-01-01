import test from 'node:test';
import assert from 'node:assert/strict';
import worker, {__testHooks as h} from '../src/worker.js';
import {environment,context,request,mockCreateNetwork, mockNetwork,provider} from './helpers.mjs';
import {validMutationResponse} from '../src/provider-contract.js';
import {createHash} from 'node:crypto';
import {isValidProvisionPassword} from '../src/password-policy.js';
const body={providerId:provider.id,providerType:'linode',name:'review',region:'us-east',size:'basic',image:'ubuntu',password:'FixtureReview123',count:1};
const seed=async(e,p=provider)=>{await e.KV.put('providers_123',JSON.stringify([p]));await e.KV.put('catalog5_'+p.type+'_'+p.id,JSON.stringify({regions:[{s:'us-east'}],sizes:[{s:'basic',p:5}],images:[{s:'ubuntu'}]}));};

test('R04 undocumented nonempty success is unknown, queryable and cannot be replayed',async()=>{
 const e=environment();await seed(e);const calls=mockNetwork((url,o)=>o.method==='GET'?Response.json({id:42,label:'review',status:'running'}):Response.json({unexpected:'not-success'}));
 const r=await worker.fetch(request('/api/action',{providerId:provider.id,serverId:'42',action:'reboot'},'admin',{'Idempotency-Key':'shape-negative-123'}),e,context),data=await r.json();
 assert.equal(data.operationState,'unknown');assert.notEqual(data.ok,true);
 const receipt=await (await worker.fetch(request('/api/operation?providerId='+provider.id+'&id='+data.operationId),e,context)).json();assert.equal(receipt.operation.state,'unknown');
 assert.equal((await worker.fetch(request('/api/action',{providerId:provider.id,serverId:'42',action:'reboot'}),e,context)).status,409);
 assert.equal(calls.filter(c=>c.method==='POST').length,1);
});
test('provider response contracts reject missing IDs, error envelopes and invalid shapes',()=>{
 for(const data of [{unexpected:true},{errors:[]},null,[],{action:{status:'in-progress'}},{action:{id:0,status:'completed'}},{action:{id:12,status:'errored'}},{action:{id:12,status:'in-progress'},errors:[{reason:'denied'}]}])assert.equal(validMutationResponse('do','/droplets/42/actions','POST',data,200),false);
 assert.equal(validMutationResponse('do','/droplets/42/actions','POST',{action:{id:12,status:'in-progress'}},201),true);
 assert.equal(validMutationResponse('do','/droplets','POST',{droplet:{id:42}},202),true);
 assert.equal(validMutationResponse('do','/droplets','POST',{},202),false);
 assert.equal(validMutationResponse('do','/droplets','POST',{droplet:{id:42},errors:[]},202),false);
 assert.equal(validMutationResponse('linode','/linode/instances','POST',{id:42,errors:[]},200),false);
 assert.equal(validMutationResponse('linode','/linode/instances/42/boot','POST',{},500),false);
 assert.equal(validMutationResponse('do','/droplets/42','DELETE',null,204,true),true);
 assert.equal(validMutationResponse('linode','/linode/instances/42/boot','POST',{},200),true);
 assert.equal(validMutationResponse('linode','/linode/instances/42/boot','POST',{ok:true},200),false);
});
test('R05 DO create timeout retains durable unknown and blocks replay with a new key',async()=>{
 const e=environment(),p={...provider,type:'do'};await seed(e,p);const calls=mockCreateNetwork(()=>{throw Error('fixture timeout after acceptance');});
 const r=await worker.fetch(request('/api/create-server',{...body,providerType:'do',password:undefined},'admin',{'Idempotency-Key':'create-timeout-123'}),e,context),data=await r.json();
 assert.equal(data.operationState,'unknown');assert.equal(data.operationId,'create-timeout-123');assert.equal(data.unknown,true);assert.notEqual(data.safeToRetry,true);
 const receipt=await (await worker.fetch(request('/api/operation?providerId='+p.id+'&id='+data.operationId),e,context)).json();assert.equal(receipt.operation.state,'unknown');
 assert.equal((await worker.fetch(request('/api/create-server',{...body,providerType:'do',password:undefined}),e,context)).status,409);assert.deepEqual(calls.map(call=>call.method),['GET','POST']);
});
test('R08 successful create returns accepted receipt; pre-dispatch failure alone is safe to retry',async()=>{
 for(const invalid of [false,true]){const e=environment();await seed(e);const calls=mockCreateNetwork((url,o)=>url.includes('telegram')?Response.json({ok:true,result:{message_id:1}}):o.method==='POST'?Response.json({id:99,label:'review'}):Response.json({id:99,label:'review',status:'running'}));
 const key='create-'+(invalid?'invalid':'accepted')+'-123';const r=await worker.fetch(request('/api/create-server',{...body,...(invalid?{password:'Fixture:Password123'}:{})},'admin',{'Idempotency-Key':key}),e,context),data=await r.json();
 assert.equal(r.status,invalid?400:202);assert.equal(data.operationId,key);assert.equal(data.operationState,invalid?'failed':'accepted');assert.equal(data.safeToRetry,invalid);
 if(invalid)assert.equal(calls.length,0);else assert.equal((await (await worker.fetch(request('/api/operation?providerId='+provider.id+'&id='+key),e,context)).json()).operation.state,'accepted');}
});
test('R09 sequential creates on one provider are not wedged by the previous accepted receipt',async()=>{
  const e=environment();await seed(e);
  const calls=mockCreateNetwork((url,o)=>url.includes('telegram')?Response.json({ok:true,result:{message_id:1}}):o.method==='POST'?Response.json({id:99,label:'review'}):Response.json({id:99,label:'review',status:'running'}));
  const r1=await worker.fetch(request('/api/create-server',{...body},'admin',{'Idempotency-Key':'create-seq-1'}),e,context),d1=await r1.json();
  assert.equal(r1.status,202);assert.equal(d1.operationState,'accepted');
  const r2=await worker.fetch(request('/api/create-server',{...body,name:'review2'},'admin',{'Idempotency-Key':'create-seq-2'}),e,context),d2=await r2.json();
  assert.equal(r2.status,202);assert.equal(d2.operationState,'accepted');
  // Alarm recover must not degrade provider-accepted create receipts into unknown/effect.
  const actor=[...e.CONTROL_PLANE.actors.values()].find(a=>[...a.data.keys()].some(k=>k.startsWith('operation:')));
  await actor.fetch('https://control/',{method:'POST',body:JSON.stringify({op:'recover'})}).then(r=>r.json());
  assert.ok(![...actor.data.keys()].some(k=>k.startsWith('effect:create')));
  const r3=await worker.fetch(request('/api/create-server',{...body,name:'review3'},'admin',{'Idempotency-Key':'create-seq-3'}),e,context);
  assert.equal(r3.status,202);assert.equal(calls.filter(c=>c.method==='POST'&&!c.url.includes('telegram')).length,3);
});
test('R06 parallel wrong static credentials exhaust atomic budget without locking valid users',async()=>{
 const e=environment();const statuses=await Promise.all(Array.from({length:40},(_,i)=>worker.fetch(request('/api/auth',null,'wrong-'+i,{'CF-Connecting-IP':'192.0.2.1'}),e,context)));
 assert.equal(statuses.filter(r=>r.status===401).length,15);assert.equal(statuses.filter(r=>r.status===429).length,25);assert.ok(Number(statuses.find(r=>r.status===429).headers.get('Retry-After'))>0);
 assert.equal((await worker.fetch(request('/api/auth',null,'admin',{'CF-Connecting-IP':'192.0.2.1'}),e,context)).status,200);
 const rows=JSON.stringify([...e.CONTROL_PLANE.actors.values()].map(a=>[...a.data]));assert.ok(!rows.includes('wrong-'));assert.ok(!rows.includes('192.0.2.1'));
});
test('R10 inventory dedupes account aliases but preserves equal IDs across different accounts',async()=>{
 for(const distinct of [false,true]){const e=environment(),p={...provider,type:'do'},alias={...p,id:'dc_alias',token:'alias-token'};await e.KV.put('providers_123',JSON.stringify([p,alias]));await e.KV.put('account_scope_'+(await import('node:crypto')).createHash('sha256').update(alias.token).digest('hex'),distinct?'other-account':'fixture-account');
 for(const pp of [p,alias])await e.KV.put('catalog5_do_'+pp.id,JSON.stringify({regions:[],sizes:[],images:[]}));mockNetwork(url=>url.includes('/droplets')?Response.json({droplets:[{id:42,name:'fixture',status:'active',region:{slug:'us-east'},size:{price_monthly:6,price_hourly:.01}}]}):Response.json({data:{result:[]}}));
 const data=await (await worker.fetch(request('/api/servers'),e,context)).json();assert.equal(data.servers.length,distinct?2:1);assert.equal(data.accountAliases.length,distinct?0:1);}
});
test('R12 residual AWS nextToken means incomplete inventory at page cap',async()=>{
 const e=environment(),p={...provider,type:'aws',region:'us-east-1'};Object.assign(e,{AWS_ACCESS_KEY_ID:'fixture',AWS_SECRET_ACCESS_KEY:'fixture'});await seed(e,p);await e.KV.put('catalog5_aws_'+p.id+'_us-east-1',JSON.stringify({regions:[],sizes:[],images:[]}));let page=0;
 const calls=mockNetwork((url,o)=>{if(url.includes('pricing.'))return Response.json({PriceList:[]});const action=new URLSearchParams(o.body).get('Action');if(action==='DescribeImages')return new Response('<DescribeImagesResponse><imagesSet/></DescribeImagesResponse>');page++;return new Response(`<DescribeInstancesResponse><reservationSet><item><instancesSet><item><instanceId>i-${String(page).padStart(8,'0')}</instanceId><instanceState><name>running</name></instanceState></item></instancesSet></item></reservationSet><nextToken>next-${page}</nextToken></DescribeInstancesResponse>`);});
 const data=await (await worker.fetch(request('/api/servers'),e,context)).json();assert.equal(page,10);assert.equal(data.servers.length,10);assert.equal(data.truncated,true);assert.equal(data.partialProviders[0].reason,'truncated');assert.ok(calls.every(c=>c.url.includes('pricing.')||['DescribeInstances','DescribeImages'].includes(new URLSearchParams(c.body).get('Action'))));
});
test('R12 duplicate-name scan with remaining token cannot authorize creation',async()=>{
 const e=environment(),p={...provider,type:'aws',region:'us-east-1'};Object.assign(e,{AWS_ACCESS_KEY_ID:'fixture',AWS_SECRET_ACCESS_KEY:'fixture'});let pages=0;
 mockNetwork(()=>{pages++;return new Response('<DescribeInstancesResponse><reservationSet/><nextToken>more</nextToken></DescribeInstancesResponse>');});
 const data=await h.awsDescribeByName(p,e,'new-server');assert.equal(pages,5);assert.equal(data.error,true);assert.equal(data.truncated,true);
});
test('R12 actual AWS provisioning stops before every non-read call on incomplete name scan',async()=>{
 const e=environment(),p={...provider,type:'aws',region:'us-east-1'};Object.assign(e,{AWS_ACCESS_KEY_ID:'fixture',AWS_SECRET_ACCESS_KEY:'fixture'});const actions=[];
 mockNetwork((url,o)=>{if(url.includes('telegram'))return Response.json({ok:true,result:{message_id:1}});const action=new URLSearchParams(o.body).get('Action');actions.push(action);return new Response('<DescribeInstancesResponse><reservationSet/><nextToken>more</nextToken></DescribeInstancesResponse>');});
 const cat={regions:[{s:'us-east-1'}],sizes:[{s:'t3.micro'}],images:[{s:'ami-12345678'}]};await h.executeAwsCreate('123',123,1,p,{name:'fixture',r:'0',s:'0',i:'0',v:'0',c:'1'},{cat},e,context);assert.deepEqual(actions,Array(5).fill('DescribeInstances'));
});
test('Linode restore contract permits documented empty success but never automatically boots',async()=>{
 const e=environment();await seed(e);const calls=mockNetwork((url,o)=>{
 if(url.includes('telegram'))return Response.json({ok:true,result:{message_id:1}});
 if(o.method==='POST')return Response.json({});
 if(url.endsWith('/backups'))return Response.json({automatic:[{id:91,status:'successful'}],snapshot:{}});
 return Response.json({id:42,status:'offline'});
 });
 await h.runWithLock('123',provider.id+':42',e,async()=>h.executeRestore('123',123,1,provider,'42',{id:91,name:'fixture-backup'},e));
 assert.deepEqual(calls.filter(c=>c.method==='POST'&&!c.url.includes('telegram')).map(c=>c.url),['https://api.linode.com/v4/linode/instances/42/backups/91/restore']);const actor=[...e.CONTROL_PLANE.actors.values()].find(a=>[...a.data.keys()].some(k=>k.startsWith('operation:')));assert.equal([...actor.data].find(([k])=>k.startsWith('operation:'))[1].state,'accepted');
});
test('R13 disabled/expired credits excluded; undocumented status, expiry or currency stay unknown',async()=>{
 const e=environment();Object.assign(e,{AWS_ACCOUNT_ID:'123456789012',AWS_ACCESS_KEY_ID:'fixture',AWS_SECRET_ACCESS_KEY:'fixture'});const now=Math.floor(Date.now()/1000),credit=(status,amount,end=now+86400,currency='USD')=>({creditStatus:status,endDate:end,remainingAmount:{currencyAmount:String(amount),currencyCode:currency}});
 mockNetwork(()=>Response.json({credits:[credit('ENABLED',10),credit('DISABLED',90),credit('ENABLED',80,now-1)]}));let result=await h.awsCreditBalance(e);assert.equal(result.remaining,10);assert.equal(result.totalReported,180);assert.equal(result.conditional,true);
 for(const c of [credit('ACTIVE',30),credit('ENABLED',30,undefined),credit('ENABLED',30,now+86400,'EUR')]){if(c.creditStatus==='ENABLED'&&c.remainingAmount.currencyCode==='USD')delete c.endDate;mockNetwork(()=>Response.json({credits:[c]}));result=await h.awsCreditBalance(e);assert.equal(result.remaining,null);}
});
test('R11 shared provisioning policy rejects colon, space, control and weak passwords',()=>{
 for(const password of ['Fixture:Password123','Fixture Password123','FixturePassword','123456789012','Fixture\nPass123'])assert.equal(isValidProvisionPassword(password),false);
 assert.equal(isValidProvisionPassword('Fixture_Pass123!'),true);
});
test('read-only operation reconciliation resolves DO action, Linode state, destroy 404, AWS snapshots and create readiness without replay',async()=>{
 const e=environment(),doProvider={...provider,id:'dc_do',type:'do',token:'do-fixture-token'},awsProvider={...provider,id:'dc_aws',type:'aws',region:'us-east-1',accountId:'123456789012'};
 Object.assign(e,{AWS_ACCOUNT_ID:'123456789012',AWS_ACCESS_KEY_ID:'fixture',AWS_SECRET_ACCESS_KEY:'fixture'});
 await seed(e,provider);await seed(e,doProvider);
 await e.KV.put('providers_123',JSON.stringify([provider,doProvider,awsProvider]));
 await e.KV.put('account_scope_'+(await import('node:crypto')).createHash('sha256').update(doProvider.token).digest('hex'),'fixture-do-account');
 let doActionStatus='in-progress',lnShut=false,lnDeleted=false,createdStatus='provisioning';
 const calls=mockCreateNetwork((url,o)=>{
  if(url.includes('/droplets/42/actions/501'))return Response.json({action:{id:501,status:doActionStatus,type:'reboot',completed_at:'2026-10-16T00:00:00Z'}});
  if(url.includes('/droplets/42/actions')&&o.method==='POST')return Response.json({action:{id:501,status:'in-progress'}},{status:201});
  if(url.includes('/droplets/42'))return Response.json({droplet:{id:42,name:'do-srv',status:'active'}});
  if(url.includes('/linode/instances/77')&&o.method==='DELETE'){lnDeleted=true;return Response.json({});}
  if(url.includes('/linode/instances/77'))return lnDeleted?Response.json({errors:[{reason:'Not found'}]},{status:404}):Response.json({id:77,label:'ln-del',status:'running'});
  if(url.includes('/linode/instances/42/shutdown')){lnShut=true;return Response.json({});}
  if(url.includes('/linode/instances/42'))return Response.json({id:42,label:'review',status:lnShut?'offline':'running'});
  if(url.includes('/linode/instances/901'))return Response.json({id:901,label:'review',status:createdStatus,ipv4:['203.0.113.99']});
  if(url.includes('/linode/instances')&&o.method==='POST')return Response.json({id:901,label:'review',status:'provisioning',ipv4:['203.0.113.99']});
  if(url.includes('amazonaws.com')){
   const act=new URLSearchParams(o.body).get('Action');
   if(act==='DescribeInstances')return new Response('<DescribeInstancesResponse><reservationSet><item><instancesSet><item><instanceId>i-12345678</instanceId><instanceState><name>running</name></instanceState></item></instancesSet></item></reservationSet></DescribeInstancesResponse>');
   if(act==='DescribeVolumes')return new Response('<DescribeVolumesResponse><volumeSet><item><volumeId>vol-111</volumeId><attachmentSet><item><instanceId>i-12345678</instanceId><device>/dev/sda1</device></item></attachmentSet></item></volumeSet></DescribeVolumesResponse>');
   if(act==='CreateSnapshots')return new Response('<CreateSnapshotsResponse><snapshotSet><item><snapshotId>snap-0123456789abcdef0</snapshotId><state>pending</state></item></snapshotSet></CreateSnapshotsResponse>');
   if(act==='DescribeSnapshots')return new Response('<DescribeSnapshotsResponse><snapshotSet><item><snapshotId>snap-0123456789abcdef0</snapshotId><volumeId>vol-111</volumeId><state>completed</state><volumeSize>20</volumeSize></item></snapshotSet></DescribeSnapshotsResponse>');
  }
  return Response.json({});
 });
 // 1. DO action: accepted -> pending (in-progress) -> succeeded outcome (completed)
 const r1=await (await worker.fetch(request('/api/action',{providerId:doProvider.id,serverId:'42',action:'reboot'},'admin',{'Idempotency-Key':'rec-do-501'}),e,context)).json();
 assert.equal(r1.operationState,'accepted');
 const op1Pending=await (await worker.fetch(request('/api/operation?providerId='+doProvider.id+'&id=rec-do-501'),e,context)).json();
 assert.equal(op1Pending.operation.state,'accepted');assert.equal(op1Pending.operation.reconciliation.outcome,'pending');
 doActionStatus='completed';
 const op1Done=await (await worker.fetch(request('/api/operation?providerId='+doProvider.id+'&id=rec-do-501'),e,context)).json();
 assert.equal(op1Done.operation.state,'accepted');assert.equal(op1Done.operation.reconciliation.outcome,'succeeded');assert.equal(op1Done.operation.warning,null);assert.equal(op1Done.operation.reconciliation.evidence.actionId,501);
 // 2. Linode shutdown: accepted -> succeeded outcome via GET instance status=offline
 await worker.fetch(request('/api/action',{providerId:provider.id,serverId:'42',action:'shutdown'},'admin',{'Idempotency-Key':'rec-ln-shut'}),e,context);
 const op2Done=await (await worker.fetch(request('/api/operation?providerId='+provider.id+'&id=rec-ln-shut'),e,context)).json();
 assert.equal(op2Done.operation.state,'accepted');assert.equal(op2Done.operation.reconciliation.outcome,'succeeded');assert.equal(op2Done.operation.reconciliation.evidence.status,'offline');
 // 3. Linode destroy: accepted -> succeeded outcome via GET 404
 const delRes=await (await worker.fetch(request('/api/action',{providerId:provider.id,serverId:'77',action:'destroy',confirmName:'ln-del'},'admin',{'Idempotency-Key':'rec-ln-del'}),e,context)).json();
 assert.equal(delRes.operationState,'accepted');
 const op3Done=await (await worker.fetch(request('/api/operation?providerId='+provider.id+'&id=rec-ln-del'),e,context)).json();
 assert.equal(op3Done.operation.state,'accepted');assert.equal(op3Done.operation.reconciliation.outcome,'succeeded');assert.equal(op3Done.operation.reconciliation.evidence.status,404);
 // 4. AWS snapshot: accepted -> succeeded outcome via DescribeSnapshots state=completed
 const snapRes=await (await worker.fetch(request('/api/action',{providerId:awsProvider.id,serverId:'i-12345678',action:'snapshot',param:'rec-snap'},'admin',{'Idempotency-Key':'rec-aws-snap'}),e,context)).json();
 assert.equal(snapRes.operationState,'accepted');
 const op4Done=await (await worker.fetch(request('/api/operation?providerId='+awsProvider.id+'&id=rec-aws-snap'),e,context)).json();
 assert.equal(op4Done.operation.state,'accepted');assert.equal(op4Done.operation.reconciliation.outcome,'succeeded');assert.equal(op4Done.operation.reconciliation.evidence.snapshots[0].state,'completed');
 // 5. Create readiness: accepted -> pending (provisioning) -> succeeded outcome (running)
 const cRes=await (await worker.fetch(request('/api/create-server',body,'admin',{'Idempotency-Key':'rec-ln-create'}),e,context)).json();
 assert.equal(cRes.operationState,'accepted');
 const op5Pending=await (await worker.fetch(request('/api/operation?providerId='+provider.id+'&id=rec-ln-create'),e,context)).json();
 assert.equal(op5Pending.operation.reconciliation.outcome,'pending');
 createdStatus='running';
 const op5Done=await (await worker.fetch(request('/api/operation?providerId='+provider.id+'&id=rec-ln-create'),e,context)).json();
 assert.equal(op5Done.operation.reconciliation.outcome,'succeeded');
 // Verify no duplicate mutation calls occurred during any GET /api/operation reconciliation
 assert.equal(calls.filter(c=>c.method==='POST'&&c.url.includes('/droplets/42/actions')).length,1);
 assert.equal(calls.filter(c=>c.method==='DELETE').length,1);
 assert.equal(calls.filter(c=>c.method==='POST'&&c.url.includes('/linode/instances')&&!c.url.includes('/shutdown')).length,1);
});
test('read-only reconciliation records provider evidence on unknown operations without auto-clearing unknown state or unlocking resource',async()=>{
 const e=environment(),doProvider={...provider,id:'dc_do',type:'do'};
 await e.KV.put('providers_123',JSON.stringify([doProvider]));
 await e.KV.put('account_scope_'+(await import('node:crypto')).createHash('sha256').update(doProvider.token).digest('hex'),'fixture-do-account');
 let step=0;
 const calls=mockNetwork((url,o)=>{
  if(o.method==='POST')throw Error('network lost after dispatch');
  if(url.includes('/droplets/42'))return Response.json({droplet:{id:42,name:'do-srv',status:++step>1?'off':'active'}});
  return Response.json({});
 });
 const r=await (await worker.fetch(request('/api/action',{providerId:doProvider.id,serverId:'42',action:'shutdown'},'admin',{'Idempotency-Key':'rec-unknown-lock'}),e,context)).json();
 assert.equal(r.operationState,'unknown');
 const op=await (await worker.fetch(request('/api/operation?providerId='+doProvider.id+'&id=rec-unknown-lock'),e,context)).json();
 // Must remain unknown and locked even after reconciliation probe!
 assert.equal(op.operation.state,'unknown');
 assert.ok(op.operation.reconciliation);
 assert.equal((await worker.fetch(request('/api/action',{providerId:doProvider.id,serverId:'42',action:'poweron'},'admin',{'Idempotency-Key':'rec-retry-blocked'}),e,context)).status,409);
 assert.equal(calls.filter(c=>c.method==='POST').length,1);
});
test('persistent operation history, safe web /api/operation/ack after reconciliation, and SSH-key-first provisioning',async()=>{
 const e=environment(),doProvider={...provider,id:'dc_do',type:'do',token:'do-fixture-token'};
 await seed(e,provider);await seed(e,doProvider);
 await e.KV.put('providers_123',JSON.stringify([provider,doProvider]));
 await e.KV.put('account_scope_'+(await import('node:crypto')).createHash('sha256').update(doProvider.token).digest('hex'),'fixture-do-account');
 let doPostBodies=[],lnPostBodies=[],failNextPost=true;
 mockCreateNetwork((url,o)=>{
  if(url.includes('/droplets')&&o.method==='POST'){if(failNextPost){failNextPost=false;throw Error('mid-flight disconnect');}doPostBodies.push(JSON.parse(o.body));return Response.json({droplet:{id:888,name:'do-ssh',status:'new'}},{status:202});}
  if(url.includes('/droplets/42'))return Response.json({droplet:{id:42,name:'do-srv',status:'off'}});
  if(url.includes('/droplets/888'))return Response.json({droplet:{id:888,name:'do-ssh',status:'active'}});
  if(url.includes('/linode/instances')&&o.method==='POST'){lnPostBodies.push(JSON.parse(o.body));return Response.json({id:999,label:'ln-ssh',status:'running'});}
  if(url.includes('/linode/instances/999'))return Response.json({id:999,label:'ln-ssh',status:'running'});
  return Response.json({});
 });
 // 1. Trigger unknown operation on server 42
 const rUnknown=await (await worker.fetch(request('/api/action',{providerId:doProvider.id,serverId:'42',action:'shutdown'},'admin',{'Idempotency-Key':'op-unknown-ack-1'}),e,context)).json();
 assert.equal(rUnknown.operationState,'unknown');
 // 2. Verify GET /api/operation (without id) returns persistent server-side operation history
 const histRes=await (await worker.fetch(request('/api/operation'),e,context)).json();
 assert.equal(histRes.ok,true);
 assert.ok(Array.isArray(histRes.operations));
 assert.ok(histRes.operations.some(op=>op.id==='op-unknown-ack-1'&&op.state==='unknown'));
 // 3. Attempt web ack BEFORE reconciliation -> rejected with 409 reconciliation-required
 const ackEarly=await worker.fetch(request('/api/operation/ack',{providerId:doProvider.id,serverId:'42',operationId:'op-unknown-ack-1'},'admin'),e,context);
 assert.equal(ackEarly.status,409);
 assert.equal((await ackEarly.json()).reason,'reconciliation-required');
 // Viewer cannot ack
 assert.equal((await worker.fetch(request('/api/operation/ack',{providerId:doProvider.id,serverId:'42',operationId:'op-unknown-ack-1'},'viewer'),e,context)).status,403);
 // 4. Run read-only reconciliation first, then ack with exact operationId -> unlocks resource
 await worker.fetch(request('/api/operation?providerId='+doProvider.id+'&id=op-unknown-ack-1'),e,context);
 const ackWrong=await worker.fetch(request('/api/operation/ack',{providerId:doProvider.id,serverId:'42',operationId:'wrong-id'},'admin'),e,context);
 assert.equal(ackWrong.status,409);
 const ackOk=await worker.fetch(request('/api/operation/ack',{providerId:doProvider.id,serverId:'42',operationId:'op-unknown-ack-1'},'admin'),e,context);
 assert.equal(ackOk.status,200);
 const ackData=await ackOk.json();
 assert.equal(ackData.acknowledged,true);
 assert.equal(ackData.operation.reviewed,true);
 // 5. SSH-key-first provisioning: invalid key rejected before network; valid OpenSSH key injected in DO cloud-init and Linode authorized_keys
 const validSsh='ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl ops@madar';
 const badSshRes=await worker.fetch(request('/api/create-server',{...body,sshPublicKey:'not-an-ssh-key'},'admin',{'Idempotency-Key':'ssh-bad-1'}),e,context);
 assert.equal(badSshRes.status,400);
 const spoof=await worker.fetch(request('/api/create-server',{...body,sshPublicKey:validSsh.replace('ssh-ed25519','ssh-rsa')},'admin',{'Idempotency-Key':'ssh-bad-2'}),e,context);
 assert.equal(spoof.status,400);
 assert.equal(lnPostBodies.length,0);
 const missing=await worker.fetch(request('/api/create-server',{...body,password:undefined}),e,context);
 assert.equal(missing.status,400);
 assert.equal(lnPostBodies.length,0);
 const lnSshRes=await worker.fetch(request('/api/create-server',{...body,password:undefined,sshPublicKey:validSsh},'admin',{'Idempotency-Key':'ssh-ln-1'}),e,context);
 assert.equal(lnSshRes.status,202);
 assert.deepEqual(lnPostBodies[0].authorized_keys,[validSsh]);
 assert.equal('root_pass' in lnPostBodies[0],false);
 const doSshRes=await worker.fetch(request('/api/create-server',{...body,providerId:doProvider.id,providerType:'do',password:undefined,sshPublicKey:validSsh},'admin',{'Idempotency-Key':'ssh-do-1'}),e,context);
 assert.equal(doSshRes.status,202);
 assert.match(doPostBodies[0].user_data,/ssh_authorized_keys:/);
 assert.ok(doPostBodies[0].user_data.includes(validSsh));
});

test('action rejection proves the matching failed receipt was settled and its lease released',async()=>{
 const e=environment();await seed(e);
 const calls=mockNetwork((url,o)=>o.method==='GET'?Response.json({id:42,label:'review',status:'running'}):Response.json({errors:[{reason:'operation rejected'}]},{status:400}));
 const key='action-definite-123';
 const resp=await worker.fetch(request('/api/action',{providerId:provider.id,serverId:'42',action:'reboot'},'admin',{'Idempotency-Key':key}),e,context);
 const data=await resp.json();
 assert.equal(resp.status,400);
 assert.equal(data.operationId,key);
 assert.equal(data.operationState,'failed');
 assert.equal(data.safeToRetry,true);
 assert.equal(calls.filter(c=>c.method==='POST').length,1);
 const actor=e.CONTROL_PLANE.actors.get('v2:linode:'+createHash('sha256').update('fixture-account').digest('hex'));
 assert.equal(actor.data.has('lease:42'),false);
 assert.equal(actor.data.has('effect:42'),false);
 assert.equal(actor.data.get('operation:'+key).warning,null);
});

test('an action rejection with unverified lease release provides no retry proof',async()=>{
 const e=environment();await seed(e);
 const actor=e.CONTROL_PLANE.get('v2:linode:'+createHash('sha256').update('fixture-account').digest('hex')), actorFetch=actor.fetch;
 actor.fetch=(url,opts)=>JSON.parse(opts.body).op==='release'?Promise.resolve(new Response(null,{status:503})):actorFetch(url,opts);
 mockNetwork((url,o)=>o.method==='GET'?Response.json({id:42,label:'review',status:'running'}):Response.json({errors:[{reason:'operation rejected'}]},{status:400}));
 const key='action-lease-123';
 const resp=await worker.fetch(request('/api/action',{providerId:provider.id,serverId:'42',action:'reboot'},'admin',{'Idempotency-Key':key}),e,context);
 const data=await resp.json();
 assert.equal(resp.status,400);
 assert.equal(data.operationState,'failed');
 assert.notEqual(data.safeToRetry,true);
 assert.equal(actor.data.get('lease:42').operationId,key);
});

test('a failed action preflight identifies the untouched submission',async()=>{
 const e=environment();await seed(e);
 const calls=mockNetwork(()=>Response.json({errors:[{reason:'not found'}]},{status:404}));
 const key='action-preflight-123';
 const resp=await worker.fetch(request('/api/action',{providerId:provider.id,serverId:'42',action:'reboot'},'admin',{'Idempotency-Key':key}),e,context);
 const data=await resp.json();
 assert.equal(resp.status,400);
 assert.equal(data.operationId,key);
 assert.equal(data.operationState,'not-started');
 assert.equal(data.safeToRetry,true);
 assert.ok(calls.every(c=>c.method==='GET'));
});

test('action preflight cannot certify a new submission when the same key was already claimed',async()=>{
 const e=environment();await seed(e);
 const actor=e.CONTROL_PLANE.get('v2:linode:'+createHash('sha256').update('fixture-account').digest('hex'));
 const key='action-already-claimed-123';
 await actor.fetch('https://control/',{method:'POST',body:JSON.stringify({op:'claim',key:'action:'+key})});
 mockNetwork(()=>Response.json({errors:[{reason:'not found'}]},{status:404}));
 const resp=await worker.fetch(request('/api/action',{providerId:provider.id,serverId:'42',action:'reboot'},'admin',{'Idempotency-Key':key}),e,context);
 const data=await resp.json();
 assert.equal(resp.status,400);
 assert.notEqual(data.safeToRetry,true);
});

test('create lock rejection is safe only if the idempotency claim was actually released',async()=>{
  for(const failRelease of [false,true]){
    const e=environment();await seed(e);
    const original=e.CONTROL_PLANE.get.bind(e.CONTROL_PLANE);
    const seen=[];
    e.CONTROL_PLANE.get=id=>{
      const actor=original(id);
      return {fetch:async(url,opts)=>{
        const b=JSON.parse(opts.body);
        seen.push(b.op);
        if(b.op==='acquire')return Response.json({ok:false,reason:'busy'});
        if(b.op==='unclaim'&&failRelease)return Response.json({ok:false});
        return actor.fetch(url,opts);
      }};
    };
    const key='create-lock-fixture';
    const result=await worker.fetch(request('/api/create-server',body,'admin',{'Idempotency-Key':key}),e,context);
    const data=await result.json();
    assert.equal(result.status,503);
    assert.equal(data.operationId,key);
    assert.equal(data.operationState,'not-started');
    assert.equal(data.safeToRetry,!failRelease);
    assert.ok(seen.includes('unclaim'));
    assert.ok(!seen.includes('dispatch'));
  }
});

test('a busy action can only be retried after both claim release and independent receipt checks',async()=>{
  for(const fault of ['none','unclaim','action-rejection','uncertainty','active-lock']){
    const e=environment();
    await seed(e);
    const original=e.CONTROL_PLANE.get.bind(e.CONTROL_PLANE);
    e.CONTROL_PLANE.get=id=>{
      const actor=original(id);
      return {fetch:async(url,opts)=>{
        const body=JSON.parse(opts.body);
        if(body.op==='acquire'){
          if(fault==='active-lock')await actor.fetch(url,opts);
          return Response.json({ok:false,reason:'busy'});
        }
        if(body.op===fault)return Response.json({ok:false});
        return actor.fetch(url,opts);
      }};
    };
    const calls=mockNetwork(()=>Response.json({id:42,label:'review',status:'running'}));
    const key='busy-action-'+fault;
    const response=await worker.fetch(request('/api/action',{providerId:provider.id,serverId:'42',action:'reboot'},'admin',{'Idempotency-Key':key}),e,context);
    const data=await response.json();
    assert.equal(response.status,409);
    assert.equal(data.operationId,key);
    assert.equal(data.safeToRetry,fault==='none',fault);
    assert.equal(calls.filter(c=>c.method!=='GET').length,0);
  }
});
