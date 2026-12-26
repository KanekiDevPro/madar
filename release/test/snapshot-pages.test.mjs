import test from 'node:test';
import assert from 'node:assert/strict';
import {createProviderSnapshots} from '../src/provider-snapshots.js';
const formatDate=()=>'-';
test('DO web and bot use the same bounded pages, reject off-server items and ignore foreign next URLs',async()=>{
 const hit=[];
 const apiRequest=async(p,path,method)=>{
  assert.equal(method,'GET');assert.ok(path.startsWith('/snapshots?'));hit.push(path);
  const row={resource_type:'droplet',id:9,resource_id:42,regions:['fra1'],status:'available'};
  if(path.includes('page=2'))return {snapshots:[row,{...row,id:10}]};
  return {snapshots:[{...row,id:6,resource_id:12},row],links:{pages:{next:'https://invalid.example'}}};
 };
 const x=createProviderSnapshots({apiRequest,formatDate,ec2Query:null});
 const web=await x.panelSnapshots({type:'do'},'42',{});
 const bot=await x.listSnapshotsForServer({type:'do'},'42',{});
 assert.deepEqual(web.snapshots.map(s=>s.id),[9,10]);assert.equal(web.partial,false);
 assert.deepEqual(bot.items.map(s=>s.id),['9','10']);assert.equal(hit.length,4);
});
test('a broken next page never makes a complete snapshot list',async()=>{
 const x=createProviderSnapshots({apiRequest:async(_,path)=>path.includes('&page=2')?{error:true}:{snapshots:[{id:12,resource_id:1,resource_type:'droplet'}],links:{pages:{next:'more'}}},formatDate,ec2Query:null});
 const r=await x.panelSnapshots({type:'do'},'1',{});
 assert.equal(r.partial,true);assert.equal(r.snapshots.length,1);
});
test('AWS reads own snapshots across continuation tokens and only those attached to requested instance',async()=>{
 const ec2Query=async(p,e,action,params)=>{
  if(action==='DescribeVolumes')return {xml:'<volumeSet><item><volumeId>vol-1</volumeId><attachmentSet><item><instanceId>i-1</instanceId><device>x</device></item></attachmentSet></item></volumeSet>'};
  assert.equal(params['OwnerIds.1'],'self');assert.equal(params['Filter.1.Value.1'],'vol-1');
  if(!params.NextToken)return {xml:'<snapshotSet><item><snapshotId>snap-2</snapshotId><volumeId>vol-2</volumeId></item></snapshotSet><nextToken>more</nextToken>'};
  assert.equal(params.NextToken,'more');
  return {xml:'<snapshotSet><item><snapshotId>snap-1</snapshotId><volumeId>vol-1</volumeId><state>completed</state></item></snapshotSet>'};
 };
 const x=createProviderSnapshots({apiRequest:null,formatDate,ec2Query});
 const r=await x.panelSnapshots({type:'aws'},'i-1',{});
 assert.deepEqual(r.snapshots.map(s=>s.id),['snap-1']);assert.equal(r.partial,false);
});

import {snapshotRef,resolveSnapshotRef} from '../src/telegram-snapshot-menu.js';
import {createTelegramAwsActions} from '../src/telegram-aws-actions.js';
import {parseVolumeId} from '../src/aws-responses.js';
test('signed menu references follow the selected snapshot across reordering and reject stale indices',()=>{
 const first={id:'42'},second={id:'snap-12345678'};
 const ref=snapshotRef(first);
 assert.equal(resolveSnapshotRef({items:[second,first]},ref),first);
 assert.equal(resolveSnapshotRef({items:[first,second]},snapshotRef(second)),second);
 for(const bad of [0,'0','42',null,'ref:','ref:undefined'])assert.equal(resolveSnapshotRef({items:[first]},bad),null);
 assert.equal(resolveSnapshotRef({items:[second]},ref),null);
 assert.equal(resolveSnapshotRef({items:[first,{id:42}]},ref),null);
});
test('AWS recovery validates current membership and never confirms a missing volume ID',async()=>{
 const calls=[],audit=[],control=[],messages=[];
 const snap={id:'snap-12345678',name:'demo',status:'available'};
 let current={ok:true,snapshots:[snap],partial:true},xml='';
 const action=createTelegramAwsActions({
  cbTag:async()=>'back',editTelegramMessage:async(_chat,_id,text)=>messages.push(text),
  awsDescribeInstance:async()=>({instance:{az:'fixture'}}),panelSnapshots:async()=>current,
  ec2Query:async(_p,_env,verb)=>{calls.push(verb);return {xml};},
  controlCall:async(_e,_u,_p,data)=>control.push(data.op),
  addAudit:async(_u,_e,record)=>audit.push(record),parseVolumeId,escapeHtml:String
 });
 const run=()=>action.executeAwsVolumeFromSnap('user','chat',1,{type:'aws',id:'test'},'i-12345678',snap,{});
 await run();
 current={ok:true,snapshots:[],partial:false};await run();
 current.snapshots=[{...snap,status:'pending'}];await run();
 assert.deepEqual(calls,[]);
 current.snapshots=[snap];await run();
 assert.deepEqual(control,['uncertain']);assert.equal(audit.length,0);assert.doesNotMatch(messages.at(-1),/✅/);
 xml='<volumeId>vol-12345678</volumeId>';await run();
 assert.deepEqual(calls,['CreateVolume','CreateVolume']);assert.equal(audit.length,1);assert.match(messages.at(-1),/vol-12345678/);
});
