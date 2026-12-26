import test from 'node:test';
import assert from 'node:assert/strict';
import {accountReportStorage} from '../src/account-reports.js';
import {trafficTicket,openTrafficTicket} from '../src/inventory-traffic.js';

const now=Date.UTC(2026,11,13,13);
const setup=()=>{
 const mem=new Map(),db={get:key=>structuredClone(mem.get(key)),put:(key,val)=>mem.set(key,structuredClone(val))};
 const run=(body,at=now)=>accountReportStorage(db,{userId:'123',account:'dc_a',...body},at);
 const send=(offset,value,runAt=now,seq='a',at=now)=>run({action:'transfer-page',row:{
  runAt,offset,total:81,run:seq.repeat(32),sampled:offset===80?1:40,
  transferUsedGb:value,sampleSet:String(offset/40).repeat(64)}},at);
 const read=async()=> (await run({action:'read',accounts:['dc_a']})).accounts[0];
 return {send,run,read};
};
test('signed pages carry the same inventory identity and timestamp',async()=>{
 const key=await crypto.subtle.generateKey({name:'HMAC',hash:'SHA-256'},false,['sign']),p={id:'dc_a',token:'abc'},run='c'.repeat(32),runAt=Date.now();
 const t=await trafficTicket(key,'123',p,[{id:43}],80,81,run,runAt);
 const b=await openTrafficTicket(key,'123',t.ticket);
 assert.equal(b.run,run);assert.equal(b.runAt,runAt);
 assert.equal(await openTrafficTicket(key,'456',t.ticket),null);
});
test('out of order and repeated pages publish a single complete sample, preserving simultaneous billing',async()=>{
 const {send,read,run}=setup();
 await send(80,0);await send(40,2);await send(40,300);
 assert.deepEqual((await read()).points,[]);
 await run({action:'observe',row:{mtdUsage:9,currency:'USD'}});
 await send(0,1);await send(0,500);
 const [p]=(await read()).points;
 assert.equal(p.cost.value,9);assert.equal(p.transfer.used,3);assert.equal(p.transfer.sampled,81);
 assert.match(p.transfer.sampleSet,/^[0-9a-f]{64}$/);
 assert.equal(p.transfer.source,'sampled-egress');
});
test('overlapping reads, different owners and month rollover cannot mix batches',async()=>{
 const {send,read,run}=setup();
 await send(0,3,now-2);await send(40,4,now-1,'b');await send(80,6,now-2);
 await send(0,5,now-1,'b');assert.deepEqual((await read()).points,[]);
 await send(80,6,now-1,'b');
 assert.equal((await read()).points[0].transfer.used,15);
 assert.equal((await run({action:'read',accounts:['dc_a'],userId:'456'})).accounts[0].points.length,0);
 const bad=setup();const midnight=Date.UTC(2027,0,1);
 for(const n of [0,40,80])await bad.send(n,1,midnight-1000,'f',midnight+1000);
 assert.deepEqual((await bad.read()).points,[]);
});
