import test from 'node:test';
import assert from 'node:assert/strict';
import worker,{__testHooks as h} from '../src/worker.js';
import {environment,context,request,mockNetwork} from './helpers.mjs';
const keyId='AKIAIOSFODNN7EXAMPLE';
const keyId2='AKIAIOSFODNN7EXAMPL2';
const secret='wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY';
const awsProvider=extra=>({id:'dc_aws1',type:'aws',name:'AWS 1',region:'eu-central-1',...extra});
const describeXml='<DescribeInstancesResponse><reservationSet></reservationSet></DescribeInstancesResponse>';
test('AWS datacenter keys are encrypted at rest and only decrypted in memory',async()=>{
 const e=environment();
 assert.equal(await h.saveProviders('123',[awsProvider({awsKeyId:keyId,awsSecretPlain:secret})],e),true);
 const raw=await e.KV.get('providers_123');
 assert.ok(!raw.includes(secret),'plaintext secret must never reach KV');
 const stored=JSON.parse(raw)[0];
 assert.equal(stored.awsKeyId,keyId);
 assert.match(stored.awsSecret,/^enc:/);
 const [p]=await h.getProviders('123',e);
 assert.equal(p.awsSecretPlain,secret);
 assert.equal(p.awsCredError,false);
 assert.deepEqual(h.awsKeys(e,p),{id:keyId,secret,session:''});
});
test('stored AWS keys take precedence over Worker secrets and sign with their own key id',async()=>{
 const e=environment();
 e.AWS_ACCESS_KEY_ID='AKIAENVIRONMENTKEY1';e.AWS_SECRET_ACCESS_KEY='env-secret-value-not-used-anywhere';
 await h.saveProviders('123',[awsProvider({awsKeyId:keyId,awsSecretPlain:secret})],e);
 const [p]=await h.getProviders('123',e);
 const calls=mockNetwork(()=>new Response(describeXml,{status:200}));
 const out=await h.ec2Query(p,e,'DescribeInstances',{'MaxResults':'5'});
 assert.ok(!out.error);
 assert.equal(calls.length,1);
 assert.match(calls[0].headers.Authorization,new RegExp(`Credential=${keyId}/`));
 assert.ok(!JSON.stringify(calls[0].headers).includes(secret));
});
test('undecryptable stored keys fail closed instead of silently using the Worker pair',async()=>{
 const e=environment();
 e.AWS_ACCESS_KEY_ID='AKIAENVIRONMENTKEY1';e.AWS_SECRET_ACCESS_KEY='env-secret-value-not-used-anywhere';
 await e.KV.put('providers_123',JSON.stringify([awsProvider({awsKeyId:keyId,awsSecret:'enc:broken-ciphertext'})]));
 const [p]=await h.getProviders('123',e);
 assert.equal(p.awsCredError,true);
 const calls=mockNetwork(()=>{throw Error('must not reach AWS');});
 const out=await h.ec2Query(p,e,'DescribeInstances',{'MaxResults':'5'});
 assert.equal(out.error,true);
 assert.equal(calls.length,0);
 assert.match(out.message,/قابل رمزگشایی نیست/);
});
test('saving AWS keys fails closed without ENCRYPTION_KEY and never writes plaintext',async()=>{
 const e=environment();delete e.ENCRYPTION_KEY;
 const before=await e.KV.get('providers_123');
 assert.equal(await h.saveProviders('123',[awsProvider({awsKeyId:keyId,awsSecretPlain:secret})],e),false);
 assert.equal(await e.KV.get('providers_123'),before);
 assert.equal(await h.saveProviders('123',[awsProvider({awsKeyId:'not-a-key',awsSecretPlain:secret})],e),false);
});
test('AWS scope follows the datacenter credential pair, not the datacenter id',async()=>{
 const e=environment();
 const a=awsProvider({awsKeyId:keyId,awsSecretPlain:secret});
 const b={...a,id:'dc_aws2',awsKeyId:keyId2};
 assert.notEqual(await h.providerScope(a,e),await h.providerScope(b,e));
 assert.equal(await h.providerScope(a,e),await h.providerScope({...a,id:'dc_awsclone'},e));
});
test('web API never serializes AWS access key id or secret',async()=>{
 const e=environment();
 await h.saveProviders('123',[awsProvider({awsKeyId:keyId,awsSecretPlain:secret,regions:['eu-central-1']})],e);
 mockNetwork((url,opts={})=>{
  const action=new URLSearchParams(opts.body||'').get('Action');
  if(action==='DescribeInstances')return new Response(describeXml,{status:200});
  return Response.json({});
 });
 const res=await worker.fetch(request('/api/servers',null,'admin'),e,context);
 assert.equal(res.status,200);
 const body=await res.text();
 assert.ok(!body.includes(secret),'secret must not be serialized');
 assert.ok(!body.includes(keyId),'access key id must not be serialized');
 assert.match(body,/eu-central-1/);
});

test('regional AMI discovery signs with the selected AWS account',async()=>{
 const env=environment();
 env.__deadline=Date.now()+12500;
 const p=awsProvider({awsKeyId:keyId2,awsSecretPlain:secret});
 const imageId='ami-0123456789abcdef0';
 const calls=mockNetwork(()=>new Response('<DescribeImagesResponse><imagesSet><item><imageId>'+imageId+'</imageId><name>ubuntu-noble-24.04-amd64-server-20261201</name><imageState>available</imageState><architecture>x86_64</architecture></item></imagesSet></DescribeImagesResponse>'));
 const cat=await h.getCatalog(p,env);
 assert.equal(calls.length,1);
 assert.equal(new URL(calls[0].url).hostname,'ec2.eu-central-1.amazonaws.com');
 assert.ok(new Headers(calls[0].headers).get('authorization').includes('Credential='+keyId2+'/'));
 assert.equal(cat.images[0].s,imageId);
});

