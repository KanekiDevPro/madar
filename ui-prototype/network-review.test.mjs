import {test} from 'node:test';
import assert from 'node:assert/strict';
import {reviewRules} from './network-review.js';
test('rule diff normalizes duplicates, checks ports, reports open access and cannot apply changes',()=>{
 const result=reviewRules('tcp 443 192.0.2.0/24','tcp 443 0.0.0.0/0\ntcp 443 0.0.0.0/0');
 assert.equal(result.removed.length,1);
 assert.equal(result.added.length,1);
 assert.equal(result.publicRules.length,1);
 assert.throws(()=>reviewRules('','tcp 70000 0.0.0.0/0'));
 assert.throws(()=>reviewRules('','udp 53 192.0.2.1/24'));
 assert.throws(()=>reviewRules('','tcp 1 0.0.500.0/0'));
});

test('canonical IPv6 network ranges support reversible, safe local proposals',()=>{
 const v6='udp 3000-3010 2001:db8::/32';
 const delta=reviewRules(v6,'tcp 1-65535 ::/0');
 assert.deepEqual(delta.removed,[v6]);
 assert.deepEqual(delta.publicRules,['tcp 1-65535 ::/0']);
 assert.equal(reviewRules(v6,v6.replace('db8','0DB8')).added.length,0);
 for(const invalid of ['tcp 33-22 ::/0','tcp 443 ::1/0','tcp 80 2001:db8:1::/32','tcp 80 ::/129','tcp 80 010.0.0.0/8','tcp 80 1::2::/128']){
  assert.throws(()=>reviewRules('',invalid));
 }
});

test('provider-specific reviewed inbound changes are reversible, refuse stale and publicly exposed drafts',async()=>{
 const {networkProposal}=await import('./network-review.js');
 const next='tcp 443 192.0.2.0/24\nudp 5000-5002 2001:db8::/64';
 const aws=networkProposal('aws','',next);
 assert.equal(aws.proposed[1].CidrIpv6,'2001:db8::/64');
 assert.equal(aws.proposed[1].ToPort,5002);
 assert.deepEqual(aws.previous,[]);
 assert.equal(networkProposal('linode',next,'').previous[1].protocol,'UDP');
 assert.equal(networkProposal('do','',next).proposed[1].port_range,'5000-5002');
 assert.throws(()=>networkProposal('unknown','',next));
 assert.throws(()=>networkProposal('aws','','tcp 22 ::/0'));
 assert.throws(()=>networkProposal('aws',next,next));
});

test('offline policy replay catches losing a required service including IPv6 and port ranges',async()=>{
  const {reviewReachability}=await import('./network-review.js');
  const prev='tcp 22 192.0.2.0/24\nudp 50-90 2001:db8::/32';
  const next='tcp 22 192.0.2.0/25\nudp 80 2001:db8:1::/48';
  assert.deepEqual(reviewReachability(prev,next,'tcp 22 192.0.2.200'),{before:true,after:false});
  assert.deepEqual(reviewReachability(prev,next,'udp 80 2001:db8:1::7'),{before:true,after:true});
  assert.deepEqual(reviewReachability(prev,next,'udp 80 2001:db8:2::1'),{before:true,after:false});
  assert.deepEqual(reviewReachability('',next,'tcp 22 192.0.2.5'),{before:false,after:true});
  for(const x of ['udp 0 0.0.0.1','tcp 22 example.org','tcp 80 192.168.255.256','tcp 22 192.0.2.1/32','udp 80 2001:::1'])assert.throws(()=>reviewReachability(prev,next,x));
});
