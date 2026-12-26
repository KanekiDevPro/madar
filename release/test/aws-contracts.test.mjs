import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,createHmac} from 'node:crypto';
import {__testHooks as h} from '../src/worker.js';
import {environment,mockNetwork,provider} from './helpers.mjs';
const p={...provider,type:'aws',region:'us-east-1'};
const seed=async()=>{const e=environment();e.AWS_ACCESS_KEY_ID='fixture';e.AWS_SECRET_ACCESS_KEY='fixture';await e.KV.put('providers_123',JSON.stringify([p]));return e};
const xml=text=>new Response(text,{headers:{'Content-Type':'text/xml'}});
const instance=state=>`<DescribeInstancesResponse><reservationSet><item><instancesSet><item><instanceId>i-12345678</instanceId><instanceType>t3.micro</instanceType><instanceState><name>${state}</name></instanceState></item></instancesSet></item></reservationSet></DescribeInstancesResponse>`;
test('Telegram reports an accepted EC2 reboot without treating running as proof of completion',async()=>{
 const e=await seed(),messages=[],actions=[];
 mockNetwork((url,opts)=>{
  if(url.includes('api.telegram.org')){
   messages.push(JSON.parse(opts.body).text);
   return Response.json({ok:true,result:{message_id:12}});
  }
  const action=new URLSearchParams(opts.body).get('Action');
  actions.push(action);
  return xml(action==='DescribeInstances'?instance('running'):'<RebootInstancesResponse><return>true</return></RebootInstancesResponse>');
 });
 const ran=await h.runWithLock('123',p.id+':i-12345678',e,()=>h.executeAction('123',123,12,p,'reboot','i-12345678',null,e));
 assert.equal(ran,true);
 assert.equal(actions.filter(a=>a==='RebootInstances').length,1);
 assert.match(messages.at(-1),/پذیرفته شد/);
 assert.doesNotMatch(messages.at(-1),/با موفقیت تکمیل شد/);
 assert.equal(actions.slice(actions.indexOf('RebootInstances')+1).includes('DescribeInstances'),false);
});
test('SigV4 matches independent Node crypto canonical request',async()=>{
 const now=new Date('2026-10-09T12:00:00Z'),payload='Action=DescribeInstances&Version=2016-11-15';
 const out=await h.awsSignService({service:'ec2',region:'us-east-1',method:'POST',payload,accessKeyId:'AKIDEXAMPLE',secretAccessKey:'test-secret',sessionToken:'session',now});
 const sha=s=>createHash('sha256').update(s).digest('hex');const date='20261009',stamp=date+'T120000Z',scope=date+'/us-east-1/ec2/aws4_request';
 const canonical=['POST','/','',`host:ec2.us-east-1.amazonaws.com\nx-amz-date:${stamp}\nx-amz-security-token:session\n`,'host;x-amz-date;x-amz-security-token',sha(payload)].join('\n');
 let key=Buffer.from('AWS4test-secret');for(const v of [date,'us-east-1','ec2','aws4_request'])key=createHmac('sha256',key).update(v).digest();
 const sig=createHmac('sha256',key).update(['AWS4-HMAC-SHA256',stamp,scope,sha(canonical)].join('\n')).digest('hex');
 assert.equal(out.headers.Authorization,`AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/${scope}, SignedHeaders=host;x-amz-date;x-amz-security-token, Signature=${sig}`);assert.equal(out.headers['X-Amz-Security-Token'],'session');
});
test('AWS running resize stops and verifies before Modify rather than racing state',async()=>{
 const e=await seed();let power='running';
 const calls=mockNetwork((url,o)=>{const a=new URLSearchParams(o.body||'').get('Action');if(a==='StopInstances'){power='stopped';return new Response('<return>true</return>',{headers:{'Content-Type':'text/xml'}});}if(a==='StartInstances'){power='running';return new Response('<return>true</return>',{headers:{'Content-Type':'text/xml'}});}if(a==='ModifyInstanceAttribute')return new Response('<return>true</return>',{headers:{'Content-Type':'text/xml'}});return xml(instance(power));});let out;
 await h.runWithLock('123',p.id+':i-12345678',e,async()=>out=await h.executeDirectAction('123',p,'resize','i-12345678','t3.small',e));assert.equal(out.ok,true);
 assert.deepEqual(calls.map(c=>new URLSearchParams(c.body).get('Action')),['DescribeInstances','StopInstances','DescribeInstances','ModifyInstanceAttribute','StartInstances']);
});
test('AWS stopped resize changes type once with no unsafe auto restart',async()=>{
 const e=await seed(),calls=mockNetwork((u,o)=>new URLSearchParams(o.body).get('Action')==='DescribeInstances'?xml(instance('stopped')):xml('<ModifyInstanceAttributeResponse><return>true</return></ModifyInstanceAttributeResponse>'));let out;
 await h.runWithLock('123',p.id+':i-12345678',e,async()=>out=await h.executeDirectAction('123',p,'resize','i-12345678','t3.small',e));assert.equal(out.ok,true);assert.deepEqual(calls.map(c=>new URLSearchParams(c.body).get('Action')),['DescribeInstances','ModifyInstanceAttribute']);
});
const volumes='<DescribeVolumesResponse><volumeSet><item><volumeId>vol-12345678</volumeId><attachmentSet><item><instanceId>i-12345678</instanceId><device>/dev/sda1</device></item></attachmentSet></item><item><volumeId>vol-abcdefgh</volumeId><attachmentSet><item><instanceId>i-12345678</instanceId><device>/dev/sda1</device></item></attachmentSet></item></volumeSet></DescribeVolumesResponse>';
test('AWS snapshot all volumes in one CreateSnapshots request with actual IDs and Name',async()=>{
 const e=await seed(),calls=mockNetwork((u,o)=>new URLSearchParams(o.body).get('Action')==='DescribeVolumes'?xml(volumes):xml('<CreateSnapshotsResponse><snapshotSet><item><snapshotId>snap-12345678</snapshotId></item><item><snapshotId>snap-abcdefgh</snapshotId></item></snapshotSet></CreateSnapshotsResponse>'));let out;
 await h.runWithLock('123',p.id+':i-12345678',e,async()=>{out=await h.executeDirectAction('123',p,'snapshot','i-12345678','audit-backup',e);assert.deepEqual(e.__providerAction.ids,['snap-12345678','snap-abcdefgh'])});assert.equal(out.ok,true);assert.equal(calls.length,2);assert.equal(new URLSearchParams(calls[1].body).get('Action'),'CreateSnapshots');assert.equal(new URLSearchParams(calls[1].body).get('TagSpecification.1.Tag.1.Value'),'audit-backup');
});
test('AWS snapshot missing volumes or provider denial cannot become success',async()=>{
 for(const hasVolumes of [false,true]){const e=await seed();mockNetwork((u,o)=>{if(new URLSearchParams(o.body).get('Action')==='DescribeVolumes')return xml(hasVolumes?volumes:'<DescribeVolumesResponse><volumeSet/></DescribeVolumesResponse>');return new Response('<Response><Errors><Error><Code>AccessDenied</Code><Message>denied</Message></Error></Errors></Response>',{status:403})});let out;await h.runWithLock('123',p.id+':i-12345678',e,async()=>out=await h.executeDirectAction('123',p,'snapshot','i-12345678','audit',e));assert.equal(out.error,true);assert.notEqual(out.ok,true)}
});
test('AWS accepted snapshot without IDs retains uncertainty and blocks unsafe retry',async()=>{
 const e=await seed();const calls=mockNetwork((u,o)=>new URLSearchParams(o.body).get('Action')==='DescribeVolumes'?xml(volumes):xml('<CreateSnapshotsResponse><snapshotSet/></CreateSnapshotsResponse>'));let out;
 await h.runWithLock('123',p.id+':i-12345678',e,async()=>out=await h.executeDirectAction('123',p,'snapshot','i-12345678','audit',e));assert.equal(out.unknown,true);
 const n=calls.length;assert.equal(await h.runWithLock('123',p.id+':i-12345678',e,async()=>{throw Error('unsafe retry')}),false);assert.equal(calls.length,n);
});
test('invalid IP is null in API and unverified scheduled backups never call providers',async()=>{
 const e=environment(),calls=mockNetwork(()=>{throw Error('unexpected network')});const web=h.formatServerForWeb({id:'42',status:'active'},provider);assert.equal(web.ip,null);assert.equal((await h.runSchedForUser('123',e)).supported,false);assert.equal(calls.length,0);
});
