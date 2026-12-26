import test from 'node:test';
import assert from 'node:assert/strict';
import {auditResources,resourcePanel} from './resource-review.js';

const observedAt='2026-10-01T12:00:00Z',deletedAt='2026-09-30T12:00:00Z';
const now=Date.parse(observedAt)+1000;
const scan=input=>auditResources(input,now);
test('collector formats preserve UTC time, volume snapshot UUIDs and Linode snapshot ownership',()=>{
  const uuid='12345678-abcd-1234-abcd-123456789012';
  const report=scan({...droplet,snapshots:[{id:uuid,resource_type:'volume',resource_id:uuid}]});
  assert.equal(report.observedAt,observedAt);
  assert.equal(report.complete,true);
  assert.equal(report.findings.find(item=>item.kind==='snapshot').deletedServerId,null);
  const input={provider:'linode',complete:true,observedAt,instances:[{id:42}],ips:[],volumes:[],
    snapshots:[{id:3,linode_id:42}],deletions:[{serverId:41,deletedAt,resources:[{kind:'snapshot',id:3}]}]};
  assert.equal(scan(input).findings[0].deletedServerId,null);
});
const deletion={serverId:41,deletedAt,resources:[{kind:'ip',id:'192.0.2.2'}]};
const droplet={
  provider:'do',complete:true,observedAt,droplets:[{id:42}],
  reserved_ips:[{ip:'192.0.2.2',droplet:null},{ip:'192.0.2.3',droplet:{id:42}}],
  volumes:[{id:'12345678-abcd-1234-abcd-123456789012',droplet_ids:[]}],
  snapshots:[{id:8,resource_type:'droplet',resource_id:41},{id:9,resource_type:'volume',resource_id:41}],
  deletions:[deletion],charges:[{kind:'ip',id:'192.0.2.2',monthlyUsd:1.25}]
};

test('DO typed sources never match volume and droplet IDs by accident',()=>{
  const {findings,complete}=scan(droplet);
  assert.equal(complete,true);
  assert.equal(findings.length,4);
  assert.deepEqual(findings.map(row=>row.deletedServerId),['41','41',null,null]);
  assert.deepEqual(findings.map(row=>row.monthlyUsd),[1.25,null,null,null]);
  assert.equal(findings.filter(row=>row.state==='free').length,2);
});
test('Missing IDs, uncertain dates, pagination and currently present servers suppress the historical link',()=>{
  for(const patch of [{complete:false},{droplets:undefined},{observedAt:null},{observedAt:'2030-10-01T12:00:00Z'},
    {deletions:[]},{deletions:[{...deletion,deletedAt:observedAt}]},{droplets:[{id:41}]},
    {links:{pages:{next:'more'}}},{droplets:[{}]},{volumes:{data:[],pages:2}},{NextToken:'next'}]){
    const report=scan({...droplet,...patch});
    assert(report.findings.every(row=>!row.deletedServerId&&row.monthlyUsd===null));
  }
});
test('AWS interface allocations and busy volumes are not detached, missing attachments stay unknown',()=>{
  const input={provider:'aws',complete:true,observedAt,Reservations:[{Instances:[{InstanceId:'i-abc'}]}],
    Addresses:[{AllocationId:'eipalloc-123',Domain:'vpc',PublicIp:'192.0.2.8',NetworkInterfaceId:'eni-a'}],
    Volumes:[{VolumeId:'vol-a',State:'available',Attachments:[]},{VolumeId:'vol-b',State:'available'},
      {VolumeId:'vol-c',State:'in-use',Attachments:[{InstanceId:'i-abc'}]}],
    Snapshots:[{SnapshotId:'snap-a',VolumeId:'vol-a'}],
    deletions:[{serverId:'i-def',deletedAt,resources:[{kind:'volume',id:'vol-a'}]}]};
  const {findings}=scan(input);
  assert.deepEqual(findings.map(row=>[row.id,row.state,row.deletedServerId]),
    [['vol-a','free','i-def'],['vol-b','unknown',null],['snap-a','snapshot',null]]);
});
test('Linode scoped pages require a reliable null assignment and a complete server page',()=>{
  const input={provider:'linode',complete:true,observedAt,instances:{data:[{id:42}],results:1},
    ips:{data:[{address:'192.0.2.2',public:true,linode_id:null}]},volumes:{data:[
      {id:33,status:'active',linode_id:null},{id:34,status:'active'},{id:35,status:'active',linode_id:42}]},
    snapshots:[],deletions:[deletion]};
  const report=scan(input);
  assert.deepEqual(report.findings.map(row=>row.state),['free','free','unknown']);
  assert.equal(report.findings[0].deletedServerId,'41');
  assert.equal(scan({...input,instances:{data:[],results:1}}).complete,false);
});
test('Duplicate evidence, missing prices and conflicting historical links are never summed',()=>{
  const doubled=scan({...droplet,charges:[...droplet.charges,...droplet.charges]});
  assert.equal(doubled.findings[0].monthlyUsd,null);
  const reversed=scan({...droplet,deletions:[deletion,{...deletion,serverId:999}]});
  assert.equal(reversed.findings.find(row=>row.kind==='ip').deletedServerId,null);
  const duplicate=scan({...droplet,reserved_ips:[...droplet.reserved_ips,...droplet.reserved_ips]});
  assert.equal(duplicate.complete,false);
  assert.equal(duplicate.findings.some(row=>row.kind==='ip'),false);
});
test('Only allowlisted output survives, embedded example round trips and there is no destructive action',()=>{
  const result=scan({...droplet,other:'forbidden',snapshots:[{id:99,name:'forbidden'},{id:'<forbidden>'}]});
  assert(!JSON.stringify(result).includes('forbidden'));
  const html=resourcePanel(String);
  assert.doesNotMatch(html,/data-action=|onclick=|<form/);
  const sample=JSON.parse(html.match(/<pre[^>]*>([\s\S]+?)<\/pre>/)[1]);
  assert.equal(auditResources(sample,Date.UTC(2026,11)).findings.filter(row=>row.deletedServerId).length,2);
  for(const input of [{},null,{provider:'__proto__'},{provider:'do'}])assert.throws(()=>scan(input));
});

test('nested native DO and AWS export envelopes keep pagination and ambiguous attachments out of totals',()=>{
  const nested={...droplet,droplets:{droplets:droplet.droplets,meta:{total:1}},
    snapshots:{snapshots:droplet.snapshots,meta:{total:2}},
    charges:[...droplet.charges,{kind:'snapshot',id:8,monthlyUsd:0.1}]};
  const report=scan(nested);
  assert.equal(report.complete,true);
  assert.deepEqual(report.retained,{knownMonthlyUsd:1.35,priced:2,unpriced:0});
  for(const patch of [{meta:{total:3}},{links:{pages:{next:'private'}}},{error:'private'}]){
    const result=scan({...nested,snapshots:{...nested.snapshots,...patch}});
    assert.equal(result.complete,false);
    assert.equal(result.retained.knownMonthlyUsd,null);
  }
  const aws={provider:'aws',complete:true,observedAt,Reservations:{Reservations:[]},
    Addresses:{Addresses:[]},Volumes:{Volumes:[{VolumeId:'vol-a',State:'available',Attachments:[]}]},
    Snapshots:{Snapshots:[]},deletions:[{serverId:'i-aa',deletedAt,resources:[{kind:'volume',id:'vol-a'}]}]};
  assert.deepEqual(scan(aws).retained,{knownMonthlyUsd:null,priced:0,unpriced:1});
  assert.equal(scan({...aws,Volumes:{...aws.Volumes,NextToken:'private'}}).complete,false);
});
test('native Linode paged exports require an ordered contiguous series with consistent totals and unique server IDs',()=>{
  const pages=[1,2].map(page=>({page,pages:2,results:2,data:[{id:page}]}));
  const input={provider:'linode',complete:true,observedAt,instances:{responses:pages},
    ips:{data:[{address:'192.0.2.2',public:true,linode_id:null}]},volumes:[],snapshots:[],deletions:[deletion]};
  assert.equal(scan(input).findings[0].deletedServerId,'41');
  for(const responses of [[pages[0]],pages.slice().reverse(),[pages[0],{...pages[1],data:[{id:1}]}],
      [pages[0],{...pages[1],results:3}],[pages[0],{...pages[1],error:'private'}]]){
    const result=scan({...input,instances:{responses}});
    assert.equal(result.complete,false);
    assert.equal(result.findings[0].deletedServerId,null);
  }
});
test('retained known subtotal distinguishes zero from unknown and discards impossible or duplicate rates',()=>{
  const charges=[{...droplet.charges[0],monthlyUsd:0}];
  assert.deepEqual(scan({...droplet,charges}).retained,{knownMonthlyUsd:0,priced:1,unpriced:1});
  for(const bad of [[...charges,...charges],[{...charges[0],monthlyUsd:1e308}]]){
    assert.deepEqual(scan({...droplet,charges:bad}).retained,{knownMonthlyUsd:null,priced:0,unpriced:2});
  }
});
test('only offers with matched capacities and billing basis across locations are compared',async()=>{
  const {compareOffers}=await import('./resource-review.js');
  assert.equal(typeof compareOffers,'function');
  const base={provider:'do',region:'nyc3',plan:'small',cpu:1,ramMiB:1024,diskGB:25,transferGB:1000,arch:'x86_64',monthlyUsd:5};
  const other={...base,provider:'linode',region:'us-east',monthlyUsd:4};
  const report=(offers,patch={})=>compareOffers({format:'madar-offers-v1',observedAt,currency:'USD',offers,...patch},now);
  const result=report([base,other]);
  assert.deepEqual(result.groups[0].map(row=>row.monthlyUsd),[4,5]);
  for(const patch of [{transferGB:999},{diskGB:21},{arch:'arm64'},{ramMiB:2048},{cpu:2}]){
    assert.equal(report([base,{...other,...patch}]).groups.length,0);
  }
  for(const patch of [{region:'<private>'},{monthlyUsd:0},{provider:'other'},{ramMiB:'1024'},{account:'private'}]){
    assert.throws(()=>report([base,{...other,...patch}]));
  }
  assert.throws(()=>report([base,other],{currency:'EUR'}));
  assert.throws(()=>report([base,other],{observedAt:'2027-01-01T00:00:00Z'}));
  assert.throws(()=>report([base,other,other]));
  const html=resourcePanel(String);
  const sample=JSON.parse(html.match(/<pre data-offer-example[^>]*>([\s\S]+?)<\/pre>/)[1]);
  assert.equal(compareOffers(sample,Date.UTC(2026,11)).groups.length,1);
});
