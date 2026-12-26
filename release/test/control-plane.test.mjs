import test from 'node:test';
import assert from 'node:assert/strict';
import {binding} from './helpers.mjs';
const rpc = (cp,b) => cp.get(cp.idFromName('fixture')).fetch('https://control/',{method:'POST',body:JSON.stringify(b)}).then(r=>r.json());
test('timeline pages a large account by date and receipt key without changing the ledger',async()=>{
 const cp=binding(), actor=cp.get('fixture');
 const scope={op:'operations',userId:'123',providerId:'dc_large',serverId:'42',limit:10};
 const seed=(key,extra={})=>actor.data.set('operation:'+key,{id:key,userId:scope.userId,providerId:scope.providerId,serverId:scope.serverId,state:'accepted',...extra});
 for(let i=0;i<3000;i++)seed(`other-${String(i).padStart(4,'0')}`,{serverId:'43',ts:'2026-12-10T00:00:00Z'});
 seed('0000-tie',{ts:'2026-12-09T00:00:00Z'});
 for(let i=0;i<11;i++)seed(`zzzz-tie-${String(i).padStart(2,'0')}`,{ts:'2026-12-09T00:00:00Z'});
 seed('zzzz-old',{steps:[{at:Date.parse('2026-12-08T00:00:00Z'),action:'reboot'}],source:'telegram'});
 seed('zzzz-legacy');
 seed('zzzz-unbound',{providerId:undefined});
 seed('zzzz-wrong-user',{userId:'456'});
 seed('zzzz-wrong-alias',{providerId:'dc_alias'});
 const countReceipts=()=>[...actor.data.keys()].filter(key=>key.startsWith('operation:')).length;
 const size=countReceipts();
 const first=await rpc(cp,scope);
 assert.equal(first.ok,true);
 assert.equal(first.complete,true);
 assert.deepEqual(first.operations.map(row=>row.id),['0000-tie',...Array.from({length:9},(_,i)=>`zzzz-tie-0${i}`)]);
 assert.ok(first.nextCursor);
 // A newer receipt arriving between pages must not push the boundary forward.
 seed('0000-new',{ts:'2026-12-10T00:00:00Z'});
 const rest=await rpc(cp,{...scope,cursor:first.nextCursor});
 assert.deepEqual(rest.operations.map(row=>row.id),['zzzz-tie-09','zzzz-tie-10','zzzz-old','zzzz-legacy']);
 assert.equal(rest.nextCursor,null);
 assert.equal(rest.complete,true);
 for(const other of [{providerId:'dc_alias'},{userId:'456'},{serverId:'43'},{cursor:'broken'}]){
  const result=await rpc(cp,{...scope,cursor:first.nextCursor,...other});
  assert.deepEqual(result,{ok:false,reason:'invalid-cursor'});
 }
 assert.equal(countReceipts(),size+1);
});

test('timeline marks the result incomplete when more receipts exist beyond its scan ceiling',async()=>{
 let reads=0;
 const pages=Array.from({length:50},(_,page)=>new Map(Array.from({length:1000},(_,i)=>[`operation:${String(page*1000+i).padStart(6,'0')}`,null])));
 const tail=new Map([['operation:050000',null]]);
 const cp=binding(), actor=cp.get('fixture');
 actor.actor.state.storage.transaction=fn=>fn({get:async key=>actor.data.get(key),list:async options=>{
  reads++;
  assert.ok(options.limit<=1000);
  assert.equal(options.prefix,'operation:');
  return pages.shift()??tail;
 }});
 const actual=await rpc(cp,{op:'operations',userId:'123',providerId:'dc_large',serverId:'42',limit:10});
 assert.deepEqual(actual,{ok:true,operations:[],nextCursor:null,complete:false});
 assert.equal(reads,51);
});
test('server timeline indexes a complete history and keeps it current without rescanning shared receipts',async()=>{
 const cp=binding(), actor=cp.get('fixture');
 const tx=actor.actor.state.storage.transaction;
 let scans=0;
 actor.actor.state.storage.transaction=fn=>tx(storage=>fn({...storage,list:options=>{
  if (options.prefix==='operation:') scans++;
  return storage.list(options);
 }}));
 const query={op:'operations',userId:'123',providerId:'dc_a',serverId:'42',limit:1};
 for (const [id,day] of [['newer',10],['older',9]]) {
  await rpc(cp,{op:'operation',id,userId:'123',value:{providerId:'dc_a',serverId:'42',state:'succeeded',dispatchedAt:'2026-12-'+String(day).padStart(2,'0')+'T00:00:00Z'}});
 }
 const first=await rpc(cp,query);
 assert.equal(first.operations[0].id,'newer');
 assert.equal(scans,1);
 const second=await rpc(cp,{...query,cursor:first.nextCursor});
 assert.equal(second.operations[0].id,'older');
 assert.equal(scans,1);
 await rpc(cp,{op:'operation',id:'most-recent',userId:'123',value:{providerId:'dc_a',serverId:'42',state:'succeeded',dispatchedAt:'2026-12-11T00:00:00Z'}});
 assert.equal((await rpc(cp,query)).operations[0].id,'most-recent');
 assert.equal(scans,1);
 const backup=await rpc(cp,{op:'scheduledbackup'});
 assert.equal(backup.count,3);
 assert.equal(backup.excluded,0);
});
test('account inventory keeps only complete observations and ignores older concurrent replies',async()=>{
 const cp=binding(), base={op:'inventory-freshness',registered:['dc_a','dc_b'],startedAt:100};
 const read=(id,at,scope='do')=>({id,scope,completeAt:at});
 const a=await rpc(cp,{...base,reads:[read('dc_a',200),read('dc_b',null)]});
 assert.deepEqual(a.lastComplete,{dc_a:200,dc_b:null});
 const b=await rpc(cp,{...base,reads:[read('dc_a',150)]});
 assert.equal(b.lastComplete.dc_a,200);
 const failed=await rpc(cp,{...base,reads:[read('dc_a',null),read('dc_b',170)]});
 assert.deepEqual(failed.lastComplete,{dc_a:200,dc_b:170});
 const otherRegion=await rpc(cp,{...base,reads:[read('dc_a',null,'aws:eu-west-1')]});
 assert.equal(otherRegion.lastComplete.dc_a,null);
 const otherAdmin=await cp.get(cp.idFromName('other')).fetch('https://control/',{method:'POST',body:JSON.stringify({...base,reads:[read('dc_a',null)]})});
 assert.equal((await otherAdmin.json()).lastComplete.dc_a,null);
});
test('one-time password: 30 concurrent consumers, exactly one winner',async()=>{
 const cp=binding();await rpc(cp,{op:'pwdput',h:'hash',u:'123',exp:Date.now()+60000});
 const r=await Promise.all(Array.from({length:30},()=>rpc(cp,{op:'pwdverify',h:'hash'})));
 assert.equal(r.filter(x=>x.ok).length,1);
});
test('passwords for different admins never overwrite',async()=>{
 const cp=binding();for(const [h,u] of [['one','123'],['two','456']])assert.equal((await rpc(cp,{op:'pwdput',h,u,exp:Date.now()+60000})).ok,true);
 assert.equal((await rpc(cp,{op:'pwdverify',h:'one'})).u,'123');assert.equal((await rpc(cp,{op:'pwdverify',h:'two'})).u,'456');
});
test('leases exclude same resource, permit different resources and multiple own steps',async()=>{
 const cp=binding();const lease=await rpc(cp,{op:'acquire',resource:'42'});
 assert.equal((await rpc(cp,{op:'acquire',resource:'42'})).ok,false);
 assert.equal((await rpc(cp,{op:'acquire',resource:'43'})).ok,true);
 for(let i=0;i<3;i++){assert.equal((await rpc(cp,{op:'guard',resource:'42',token:lease.token})).ok,true);await rpc(cp,{op:'pending',resource:'42',token:lease.token});}
 await rpc(cp,{op:'release',resource:'42',token:lease.token});assert.equal((await rpc(cp,{op:'acquire',resource:'42'})).ok,true);
});
test('uncertainty never self-expires and requires exact reviewed operation',async()=>{
 const cp=binding();await rpc(cp,{op:'uncertain',resource:'42',operationId:'one'});
 assert.equal((await rpc(cp,{op:'acquire',resource:'42'})).reason,'uncertain');
 assert.equal((await rpc(cp,{op:'ack',resource:'42',operationId:'wrong'})).ok,false);
 assert.equal((await rpc(cp,{op:'ack',resource:'42',operationId:'one'})).ok,true);
});
test('concurrent dedupe and append-only per-admin audit',async()=>{
 const cp=binding();const r=await Promise.all(Array.from({length:20},()=>rpc(cp,{op:'claim',key:'same'})));assert.equal(r.filter(x=>x.ok).length,1);
 await Promise.all(Array.from({length:50},(_,i)=>rpc(cp,{op:'auditappend',userId:'123',entry:{a:'reboot',id:i}})));
 assert.equal((await rpc(cp,{op:'auditlist',userId:'123'})).audit.length,50);assert.deepEqual((await rpc(cp,{op:'auditlist',userId:'456'})).audit,[]);
});
test('dispatched lease release preserves uncertainty after an interrupted handler',async()=>{
 const cp=binding();const got=await rpc(cp,{op:'acquire',resource:'42',operationId:'interrupted'});await rpc(cp,{op:'dispatch',resource:'42',token:got.token});await rpc(cp,{op:'release',resource:'42',token:got.token});assert.equal((await rpc(cp,{op:'acquire',resource:'42'})).reason,'uncertain');assert.equal((await rpc(cp,{op:'uncertainty',resource:'42'})).uncertain.operationId,'interrupted');
});
test('bootstrap consumption atomic and session deny list durable',async()=>{
 const cp=binding();await rpc(cp,{op:'lbput',key:'link',value:{u:'123'},exp:Date.now()+60000});
 const r=await Promise.all(Array.from({length:20},()=>rpc(cp,{op:'lbconsume',key:'link'})));assert.equal(r.filter(x=>x.ok).length,1);
 await rpc(cp,{op:'deny',id:'session',until:Date.now()+60000});assert.equal((await rpc(cp,{op:'denycheck',id:'session'})).denied,true);
});
