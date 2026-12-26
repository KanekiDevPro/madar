import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {collect,captureFile,run} from '../scripts/resource-inventory.mjs';

const now=Date.UTC(2026,10,2),deletedAt='2026-11-01T00:00:00Z';
const ip='192.0.2.5',link={kind:'ip',id:ip};
const config={provider:'do',accountId:'a'.repeat(40),
  deletions:[{serverId:51,deletedAt,resources:[link]}],charges:[{...link,monthlyUsd:2}]};
const fixture={
  '/account':{account:{uuid:'private',email:'private',team:{uuid:config.accountId}}},
  '/droplets?per_page=200&page=1':{meta:{total:2},droplets:[{id:1,name:'private'}],
    links:{pages:{next:'https://private.invalid/'}}},
  '/droplets?per_page=200&page=2':{meta:{total:2},droplets:[{id:2}]},
  '/reserved_ips?per_page=200&page=1':{meta:{total:1},reserved_ips:[{ip,droplet:null}]},
  '/volumes?per_page=200&page=1':{meta:{total:0},volumes:[]},
  '/snapshots?per_page=200&page=1':{meta:{total:1},snapshots:[{id:7,resource_type:'droplet',resource_id:'51'}]}
};
const mock=(patch={})=>({now,get:path=>({...fixture,...patch})[path]});
test('DO checks team and follows local page numbers only, matching confirmed residuals and discarding metadata',async()=>{
  const output=await collect(config,mock());
  assert.deepEqual(output.report.retained,{priced:1,unpriced:1,knownMonthlyUsd:2});
  assert.doesNotMatch(JSON.stringify(output),/private|aaaaaaaaaaaa/);
  assert.equal((await collect({...config,deletions:[]},mock())).report.retained.priced,0);
  for(const patch of [{accountId:'b'.repeat(40)},{token:'invalid'},{provider:'other'},
    {charges:[{...link,monthlyUsd:1,name:'private'}]}]){
    await assert.rejects(collect({...config,...patch},mock()));
  }
  for(const second of [{error:true},{meta:{total:3},droplets:[{id:2}]},
    {meta:{total:2},droplets:[{id:1}]},{meta:{total:2},droplets:[]}]){
    await assert.rejects(collect(config,mock({'/droplets?per_page=200&page=2':second})));
  }
});

test('Linode checks account, per-instance snapshot source and ordered totals',async()=>{
  const accountId='12345678-abcd-1234-abcd-123456789012';
  const data={
    '/account':{euuid:accountId},
    '/linode/instances?page_size=100&page=1':{page:1,pages:1,results:1,data:[{id:29,backups:{enabled:true}}]},
    '/linode/instances/29/backups':{snapshot:{current:{id:123,label:'private'},in_progress:null}},
    '/networking/ips?page_size=100&page=1':{page:1,pages:1,results:3,data:[
      {type:'ipv4',public:true,address:ip,linode_id:null},
      {type:'ipv4',public:true,address:'192.0.2.12',linode_id:0},
      {type:'ipv6',public:true,address:'2001:db8::1',linode_id:29}]},
    '/volumes?page_size=100&page=1':{page:1,pages:1,results:0,data:[]}
  };
  const read=()=>collect({...config,provider:'linode',accountId},mock(data));
  const output=await read();
  assert.equal(output.report.retained.priced,1);
  assert.equal(output.ips.length,2);
  assert.equal(output.report.findings.find(row=>row.id==='192.0.2.12').state,'unknown');
  assert.deepEqual(output.snapshots,[{id:'123',linode_id:'29'}]);
  data['/volumes?page_size=100&page=1'].pages=2;
  await assert.rejects(read());
  data['/volumes?page_size=100&page=1'].pages=1;
  data['/account'].euuid='wrong';
  await assert.rejects(read());
});

test('AWS only reads own regional resources and rejects partial pagination or changed identity',async()=>{
  const accountId='123456789012',region='us-east-1';
  const replies=[{Account:accountId},{Reservations:[]},{Addresses:[]},
    {Volumes:[{VolumeId:'vol-abc',State:'available',Attachments:[],Tags:['private']}]},
    {Snapshots:[{SnapshotId:'snap-abc',OwnerId:accountId}]},{Account:accountId}];
  const read=()=>{
    let pos=0;
    return collect({provider:'aws',accountId,region},{now,aws:args=>{
      assert.equal(args[1],['get-caller-identity','describe-instances','describe-addresses',
        'describe-volumes','describe-snapshots','get-caller-identity'][pos]);
      assert.ok(args.includes(region)&&!args.includes('--no-paginate'));
      if(pos===4)assert.deepEqual(args.slice(2,4),['--owner-ids','self']);
      return replies[pos++];
    }});
  };
  const result=await read();
  assert.equal(result.report.findings.length,2);
  assert.doesNotMatch(JSON.stringify(result),/private|123456789012/);
  replies[5]={Account:'000000000000'};
  await assert.rejects(read());
  replies[5]=replies[0];
  replies[3].NextToken='private';
  await assert.rejects(read());
});

test('atomic inventory keeps prior success across failures and rejects scope changes',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'resource-test-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const path=join(dir,'sample.json'),target=join(dir,'sample.inventory.json');
  await writeFile(path,JSON.stringify(config));
  await captureFile(path,mock());
  const original=await readFile(target,'utf8');
  await assert.rejects(captureFile(path,mock({'/account':null})));
  await writeFile(path,JSON.stringify({...config,accountId:'b'.repeat(40)}));
  await assert.rejects(captureFile(path,mock({'/account':{account:{uuid:'b'.repeat(40)}}})));
  assert.equal(await readFile(target,'utf8'),original);
});

test('explicit opt-in and bounded interval with no overlapping scans',async()=>{
  const args=['--capture','--config','fixture.json','--interval-minutes','30'];
  const calls=[];
  const clients={capture:async()=>{
    calls.push('scan');
    if(calls.length===3)throw Error('stop');
    return (await collect(config,mock())).report;
  },wait:async ms=>calls.push(ms)};
  await assert.rejects(run(args.slice(1),clients));
  await assert.rejects(run([...args.slice(0,-1),'1'],clients));
  await assert.rejects(run(args,clients),/stop/);
  assert.deepEqual(calls,['scan',1800000,'scan']);
});
