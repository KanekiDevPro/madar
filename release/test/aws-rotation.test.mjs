import test from 'node:test';
import assert from 'node:assert/strict';
import worker,{__testHooks as h} from '../src/worker.js';
import {environment,context,request,mockNetwork} from './helpers.mjs';
const keyId='AKIAIOSFODNN7EXAMPLE';
const keyId2='AKIAIOSFODNN7EXAMPL2';
const secret='wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY';
const secret2='bPxRfiCYNEWSECRET/K7MDENG+EXAMPLEKEYSECOND';
const awsProvider=extra=>({id:'dc_aws1',type:'aws',name:'AWS 1',region:'eu-central-1',regions:['eu-central-1','us-east-1'],...extra});
const linode={id:'dc_ln1',type:'linode',name:'LN 1',token:'fixture-linode-token'};
const describeXml='<DescribeInstancesResponse><reservationSet></reservationSet></DescribeInstancesResponse>';
const seed=async extra=>{const e=environment();await h.saveProviders('123',[awsProvider(extra),linode],e);return e;};
const stsXml=(account='123456789012')=>`<GetCallerIdentityResponse xmlns="https://sts.amazonaws.com/doc/2011-06-15/">
 <GetCallerIdentityResult><Arn>arn:aws:iam::${account}:user/fixture</Arn><Account>${account}</Account><UserId>fixture</UserId></GetCallerIdentityResult>
</GetCallerIdentityResponse>`;
const okNetwork=()=>mockNetwork(url=>new Response(url.includes('://sts.') ? stsXml() : describeXml));

test('AWS account verification uses signed regional STS and identifies aliases without exposing the account number',async()=>{
 const e=environment();
 const calls=mockNetwork(()=>new Response(stsXml()));
 const a=await h.awsCallerFingerprint(awsProvider({awsKeyId:keyId,awsSecretPlain:secret,awsSessionPlain:'only-fixture-session'}),e);
 const b=await h.awsCallerFingerprint(awsProvider({awsKeyId:keyId2,awsSecretPlain:secret2}),e);
 assert.match(a,/^[a-f0-9]{64}$/);
 assert.equal(a,b);
 assert.equal(calls[0].url,'https://sts.eu-central-1.amazonaws.com/');
 assert.match(calls[0].headers.Authorization,/eu-central-1\/sts\/aws4_request/);
 assert.equal(calls[0].headers['X-Amz-Security-Token'],'only-fixture-session');
 assert.equal(new URLSearchParams(calls[0].body).get('Action'),'GetCallerIdentity');
 assert.equal(calls[0].redirect,'manual');
});

test('AWS account verification refuses a malformed or unavailable STS result',async()=>{
 const e=environment(),p=awsProvider({awsKeyId:keyId,awsSecretPlain:secret});
 mockNetwork(()=>new Response(stsXml().replace('::123456789012:', '::987654321098:')));
 assert.equal(await h.awsCallerFingerprint(p,e),null);
 mockNetwork(()=>new Response('temporary outage',{status:503}));
 assert.equal(await h.awsCallerFingerprint(p,e),null);
 const redirect=mockNetwork(()=>new Response(null,{status:302,headers:{Location:'https://redirect.invalid/'}}));
 assert.equal(await h.awsCallerFingerprint(p,e),null);
 assert.equal(redirect.length,1);
 const calls=mockNetwork(()=>{throw Error('Unexpected external call');});
 assert.equal(await h.awsCallerFingerprint({...p,awsCredError:true},e),null);
 assert.equal(await h.awsCallerFingerprint({...p,region:'invalid.example'},e),null);
 assert.equal(calls.length,0);
});

test('the bot reports AWS aliases with split operational scopes without exposing credentials or account IDs',async()=>{
 const e=environment(),pending=[];
 await h.saveProviders('123',[
  awsProvider({name:'اصلی',awsKeyId:keyId,awsSecretPlain:secret}),
  awsProvider({id:'dc_aws2',name:'منطقهٔ دوم',region:'us-east-1',awsKeyId:keyId2,awsSecretPlain:secret2}),
  awsProvider({id:'dc_aws3',name:'نامشخص',region:'eu-west-1',awsKeyId:keyId,awsSecretPlain:secret})
 ],e);
 const calls=mockNetwork((url,opts)=>{
  if(url.includes('://sts.'))return url.includes('eu-west-1')?new Response('',{status:503}):new Response(stsXml());
  if(url.includes('://ec2.'))return new Response(describeXml);
  return Response.json({ok:true,result:url.endsWith('/getWebhookInfo')?{url:'https://audit.invalid/'}:{message_id:123}});
 });
 const response=await worker.fetch(new Request('https://audit.invalid/',{
  method:'POST',
  headers:{'content-type':'application/json','X-Telegram-Bot-Api-Secret-Token':'fixture-secret'},
  body:JSON.stringify({update_id:8850,message:{message_id:8850,from:{id:123},chat:{id:123,type:'private'},text:'/health'}})
 }),e,{waitUntil:p=>pending.push(p)});
 assert.equal(response.status,200);
 for(let i=0;i<pending.length;i++)await pending[i];
 const message=calls.find(call=>call.url.endsWith('/sendMessage'));
 assert.ok(message,'the health command replied');
 const body=JSON.parse(message.body).text;
 assert.match(body,/حساب AWS مشترک با دامنه‌های عملیاتی جدا: اصلی، منطقهٔ دوم/);
 assert.match(body,/هویت حساب AWS برای 1 اتصال تأیید نشد/);
 for(const sensitive of ['123456789012',keyId,keyId2,secret,secret2])assert.equal(body.includes(sensitive),false);
});

test('rotation refuses to replace a known account with credentials from a different account',async()=>{
 const e=await seed({awsKeyId:keyId,awsSecretPlain:secret});
 const before=await e.KV.get('providers_123');
 mockNetwork((url,opts)=>url.includes('://sts.')
   ? new Response(stsXml(opts.headers.Authorization.includes(keyId2)?'987654321098':'123456789012'))
   : new Response(describeXml));
 const out=await h.rotateAwsProviderKeys('123','dc_aws1',keyId2,secret2,'eu-central-1',e);
 assert.equal(out.error,true);
 assert.equal(out.accountMismatch,true);
 assert.equal(await e.KV.get('providers_123'),before);
});

test('rotation keeps the old pair when the new account cannot be verified and the old account is known',async()=>{
 const e=await seed({awsKeyId:keyId,awsSecretPlain:secret});
 const before=await e.KV.get('providers_123');
 mockNetwork((url,opts)=>url.includes('://sts.')
   ? opts.headers.Authorization.includes(keyId2)?new Response('',{status:503}):new Response(stsXml())
   : new Response(describeXml));
 const out=await h.rotateAwsProviderKeys('123','dc_aws1',keyId2,secret2,'eu-central-1',e);
 assert.equal(out.error,true);
 assert.equal(out.accountUnconfirmed,true);
 assert.equal(await e.KV.get('providers_123'),before);
});

test('rotation preserves a credential change discovered after the account probes',async()=>{
 const e=await seed({awsKeyId:keyId,awsSecretPlain:secret});
 const keyId3='AKIAIOSFODNN7EXAMPL3';
 mockNetwork(async url=>{
  if(url.includes('://ec2.')){
   await h.saveProviders('123',[awsProvider({awsKeyId:keyId3,awsSecretPlain:secret}),linode],e);
   return new Response(describeXml);
  }
  return new Response(stsXml());
 });
 const out=await h.rotateAwsProviderKeys('123','dc_aws1',keyId2,secret2,'eu-central-1',e);
 assert.equal(out.error,true);
 assert.equal((await h.getProviders('123',e))[0].awsKeyId,keyId3);
});

test('rotation replaces only the key pair of the chosen datacenter',async()=>{
 const e=await seed({awsKeyId:keyId,awsSecretPlain:secret,awsSessionPlain:'session-token-old',keyName:'kp-1',sgIds:['sg-1'],subnetId:'subnet-1'});
 await e.KV.put('catalog5_aws_dc_aws1_eu-central-1',JSON.stringify({regions:[{s:'eu-central-1'}],sizes:[],images:[]}));
 const calls=okNetwork();
 const out=await h.rotateAwsProviderKeys('123','dc_aws1',keyId2,secret2,'eu-central-1',e);
 assert.equal(out.ok,true);assert.equal(out.name,'AWS 1');
 assert.equal(out.accountVerified,true);
 assert.equal(calls.length,3);
 assert.match(calls[0].headers.Authorization,new RegExp(`Credential=${keyId2}/`));
 const raw=await e.KV.get('providers_123');
 assert.ok(!raw.includes(secret2),'new secret must never reach KV as plaintext');
 assert.ok(!raw.includes(secret),'old secret must be gone');
 const stored=JSON.parse(raw);
 const aws=stored.find(p=>p.id==='dc_aws1');
 assert.equal(aws.awsKeyId,keyId2.toString());
 assert.match(aws.awsSecret,/^enc:/);
 assert.equal(aws.awsSession,undefined,'a long-term key pair carries no session token');
 assert.deepEqual(aws.regions,['eu-central-1','us-east-1']);
 assert.equal(aws.keyName,'kp-1');assert.equal(aws.subnetId,'subnet-1');assert.deepEqual(aws.sgIds,['sg-1']);
 const [p,ln]=await h.getProviders('123',e);
 assert.equal(p.awsSecretPlain,secret2);assert.equal(p.awsCredError,false);
 assert.deepEqual(h.awsKeys(e,p),{id:keyId2,secret:secret2,session:''});
 assert.equal(ln.token,'fixture-linode-token','other datacenters keep their credentials');
 assert.equal(await e.KV.get('catalog5_aws_dc_aws1_eu-central-1'),null,'stale catalog for the old account is dropped');
});

test('rejected new keys leave the previous pair and stored record untouched',async()=>{
 const e=await seed({awsKeyId:keyId,awsSecretPlain:secret});
 const before=await e.KV.get('providers_123');
 const calls=mockNetwork(()=>new Response('<Response><Errors><Error><Code>AuthFailure</Code><Message>denied</Message></Error></Errors></Response>',{status:403}));
 const out=await h.rotateAwsProviderKeys('123','dc_aws1',keyId2,secret2,'eu-central-1',e);
 assert.equal(out.error,true);
 assert.equal(calls.length,1);
 assert.equal(await e.KV.get('providers_123'),before,'failed verification must not rewrite the record');
 const [p]=await h.getProviders('123',e);
 assert.equal(h.awsKeys(e,p).id,keyId);
});

test('rotation refuses unknown datacenters without calling AWS',async()=>{
 const e=await seed({awsKeyId:keyId,awsSecretPlain:secret});
 const calls=okNetwork();
 const out=await h.rotateAwsProviderKeys('123','dc_missing',keyId2,secret2,'eu-central-1',e);
 assert.equal(out.notFound,true);
 assert.equal(calls.length,0);
 assert.equal((await h.rotateAwsProviderKeys('123','dc_ln1',keyId2,secret2,'eu-central-1',e)).notFound,true,'non-AWS datacenters cannot be rotated');
});

test('rotation works for a datacenter that never stored its own keys',async()=>{
 const e=await seed({});
 e.AWS_ACCESS_KEY_ID=keyId;e.AWS_SECRET_ACCESS_KEY=secret;
 const [before]=await h.getProviders('123',e);
 assert.deepEqual(h.awsKeys(e,before),{id:keyId,secret,session:''});
 okNetwork();
 assert.equal((await h.rotateAwsProviderKeys('123','dc_aws1',keyId2,secret2,'eu-central-1',e)).ok,true);
 const [after]=await h.getProviders('123',e);
 assert.deepEqual(h.awsKeys(e,after),{id:keyId2,secret:secret2,session:''},'per-datacenter keys outrank the Worker pair after rotation');
});

test('rotation validates the key shapes before any network call',async()=>{
 const e=await seed({awsKeyId:keyId,awsSecretPlain:secret});
 const calls=okNetwork();
 const invalid=[[keyId2,'short','eu-central-1'],[keyId2,secret2,'not-a-region'],['not-a-key',secret2,'eu-central-1']];
 for (const args of invalid) {
  const out=await h.rotateAwsProviderKeys('123','dc_aws1',args[0],args[1],args[2],e);
  assert.equal(out.error,true);
 }
 assert.equal(calls.length,0);
});

test('rotation repairs a datacenter whose stored keys no longer decrypt',async()=>{
 const e=environment();
 await e.KV.put('providers_123',JSON.stringify([{id:'dc_aws1',type:'aws',name:'AWS 1',region:'eu-central-1',regions:['eu-central-1'],awsKeyId:keyId,awsSecret:'enc:broken-ciphertext'}]));
 const [broken]=await h.getProviders('123',e);
 assert.equal(broken.awsCredError,true);
 okNetwork();
 const out=await h.rotateAwsProviderKeys('123','dc_aws1',keyId2,secret2,'eu-central-1',e);
 assert.equal(out.ok,true);
 assert.equal(out.accountVerified,false,'repair does not claim proof of continuity');
 const [fixed]=await h.getProviders('123',e);
 assert.equal(fixed.awsCredError,false);
 assert.deepEqual(h.awsKeys(e,fixed),{id:keyId2,secret:secret2,session:''});
});
test('rotation fails closed when encryption is unavailable',async()=>{
 const e=await seed({awsKeyId:keyId,awsSecretPlain:secret});
 const before=await e.KV.get('providers_123');
 delete e.ENCRYPTION_KEY;
 okNetwork();
 const out=await h.rotateAwsProviderKeys('123','dc_aws1',keyId2,secret2,'eu-central-1',e);
 assert.equal(out.error,true);assert.equal(out.saveFailed,true);
 assert.equal(await e.KV.get('providers_123'),before);
});

test('access key ids are masked in text and never fully echoed',()=>{
 const masked=h.maskAwsKeyId(keyId);
 assert.equal(masked,'AKIA…MPLE');
 assert.ok(!masked.includes(keyId));
 assert.equal(h.maskAwsKeyId(''),'بدون کلید ذخیره‌شده');
 assert.equal(h.maskAwsKeyId(null),'بدون کلید ذخیره‌شده');
});

test('credential failures expose a one-tap rotation button for that datacenter',()=>{
 const backKb=[[{text:'back',callback_data:'main_menu'}]];
 const p={id:'dc_aws1',type:'aws'};
 const auth=h.withAwsRotateKb('❌ خطا:\n🔑 احراز هویت AWS ناموفق شد.',backKb,p);
 assert.deepEqual(auth[0][0],{text:'🔑 چرخش کلید این دیتاسنتر',callback_data:'aws_rot|dc_aws1'});
 assert.deepEqual(auth[1],backKb[0]);
 assert.equal(h.withAwsRotateKb('❌ کلیدهای AWS این دیتاسنتر قابل رمزگشایی نیستند',backKb,p)[0][0].callback_data,'aws_rot|dc_aws1');
 assert.equal(h.withAwsRotateKb('📭 نمونه‌ای یافت نشد.',backKb,p),backKb);
 assert.equal(h.withAwsRotateKb('🔑 ...',backKb,{id:'dc_ln1',type:'linode'}),backKb);
 assert.equal(h.withAwsRotateKb('🔑 ...',backKb,{id:'not valid',type:'aws'}),backKb);
 assert.equal(h.withAwsRotateKb('🔑 ...',backKb,null),backKb);
 assert.deepEqual(h.withAwsRotateKb('🔑 ...',undefined,p),[[{text:'🔑 چرخش کلید این دیتاسنتر',callback_data:'aws_rot|dc_aws1'}]]);
});
test('web API still hides keys after rotation',async()=>{
 const e=await seed({awsKeyId:keyId,awsSecretPlain:secret,regions:['eu-central-1']});
 mockNetwork((url,opts={})=>new URLSearchParams(opts.body||'').get('Action')==='DescribeInstances'?new Response(describeXml,{status:200}):Response.json({}));
 assert.equal((await h.rotateAwsProviderKeys('123','dc_aws1',keyId2,secret2,'eu-central-1',e)).ok,true);
 const body=await (await worker.fetch(request('/api/servers',null,'admin'),e,context)).text();
 assert.ok(!body.includes(secret2)&&!body.includes(keyId2)&&!body.includes('session-token-old'));
});
