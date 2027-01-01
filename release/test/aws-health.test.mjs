import test from 'node:test';
import assert from 'node:assert/strict';
import {__testHooks as h} from '../src/worker.js';
import {environment,mockNetwork} from './helpers.mjs';
const keyId='AKIAIOSFODNN7EXAMPLE';
const keyId2='AKIAIOSFODNN7EXAMPL2';
const secret='wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY';
const awsProvider=extra=>({id:'dc_aws1',type:'aws',name:'AWS 1',region:'eu-central-1',regions:['eu-central-1'],...extra});
const describeXml='<DescribeInstancesResponse><reservationSet/></DescribeInstancesResponse>';
const xml=(text,status=200)=>new Response(text,{status,headers:{'Content-Type':'text/xml'}});
const seed=async extra=>{const e=environment();await h.saveProviders('123',[awsProvider(extra)],e);const [p]=await h.getProviders('123',e);return {e,p};};

test('healthy key is probed once and reported as current',async()=>{
 const {e,p}=await seed({awsKeyId:keyId,awsSecretPlain:secret});
 const calls=mockNetwork(()=>xml(describeXml));
 const probe=await h.probeAwsKeyHealth(p,e);
 assert.equal(probe.s,'ok');assert.equal(probe.k,keyId);assert.equal(calls.length,1);
 const body=new URLSearchParams(calls[0].body);
 assert.equal(body.get('Action'),'DescribeInstances');
 assert.ok(Number(body.get('MaxResults'))>=5,'DescribeInstances rejects MaxResults below 5 with InvalidParameterValue');
 const hs=h.awsHealthOf(p,probe,e);
 assert.equal(hs.s,'ok');assert.equal(hs.icon,'✅');assert.match(hs.text,/سالم/);
});

// Integration guard for the wire contract EC2 validates BEFORE IAM: the probe
// once sent MaxResults=1 and a healthy key was reported as
// "بررسی نشد (InvalidParameterValue)". Assert the real outgoing request, not an
// internal helper, so any future change to the probe is checked here.
test('health probe request satisfies the EC2 DescribeInstances contract',async()=>{
 for (const region of ['eu-central-1','us-east-1']) {
  const {e,p}=await seed({awsKeyId:keyId,awsSecretPlain:secret,region,regions:[region]});
  const calls=mockNetwork(()=>xml(describeXml));
  const probe=await h.probeAwsKeyHealth(p,e);
  assert.equal(probe.s,'ok');
  assert.equal(calls.length,1,'one read-only probe, no retry on success');
  const call=calls[0];
  assert.equal(call.method,'POST');
  assert.equal(call.url,`https://ec2.${region}.amazonaws.com/`);
  const body=new URLSearchParams(call.body);
  assert.equal(body.get('Action'),'DescribeInstances');
  assert.equal(body.get('Version'),'2016-11-15');
  const max=Number(body.get('MaxResults'));
  assert.ok(Number.isInteger(max)&&max>=5&&max<=1000,`MaxResults ${max} is outside the AWS 5..1000 range`);
  assert.equal(body.has('DryRun'),false,'a health check must not preflight or mutate');
  assert.deepEqual([...body.keys()].sort(),['Action','MaxResults','Version'],'a bare probe sends no filters, IDs or NextToken');
  // SigV4 scope must follow the datacenter's own region and the ec2 service.
  assert.match(String(call.headers.Authorization),new RegExp(`^AWS4-HMAC-SHA256 Credential=${keyId}/\\d{8}/${region}/ec2/aws4_request, SignedHeaders=host;x-amz-date, Signature=[0-9a-f]{64}$`));
  assert.match(String(call.headers['X-Amz-Date']),/^\d{8}T\d{6}Z$/);
  assert.equal(call.headers['Content-Type'],'application/x-www-form-urlencoded; charset=utf-8');
 }
});

test('auth failures and missing permissions are separated',async()=>{
 for (const [code,status,want,icon] of [['AuthFailure',403,'auth','⛔'],['InvalidClientTokenId',403,'auth','⛔'],['SignatureDoesNotMatch',403,'auth','⛔'],['AccessDenied',403,'perm','⚠️'],['UnauthorizedOperation',403,'perm','⚠️']]) {
  const {e,p}=await seed({awsKeyId:keyId,awsSecretPlain:secret});
  mockNetwork(()=>xml(`<Response><Errors><Error><Code>${code}</Code><Message>denied</Message></Error></Errors></Response>`,status));
  const probe=await h.probeAwsKeyHealth(p,e);
  assert.equal(probe.s,want,code);
  const hs=h.awsHealthOf(p,probe,e);
  assert.equal(hs.icon,icon,code);
  if (want==='auth') assert.match(hs.text,/احراز هویت ناموفق/);
  else assert.match(hs.text,/مجوز EC2/);
 }
});

test('network failure never becomes a key verdict',async()=>{
 const {e,p}=await seed({awsKeyId:keyId,awsSecretPlain:secret});
 mockNetwork(()=>{throw Error('boom')});
 const probe=await h.probeAwsKeyHealth(p,e);
 assert.equal(probe.s,'error');
 assert.equal(h.awsHealthOf(p,probe,e).s,'error');
});

test('a verdict from the previous key is not shown after rotation',async()=>{
 const {e,p}=await seed({awsKeyId:keyId,awsSecretPlain:secret});
 const stale={s:'auth',at:new Date().toISOString(),k:keyId};
 assert.equal(h.awsHealthOf(p,stale,e).s,'auth');
 const rotated={...p,awsKeyId:keyId2};
 assert.equal(h.awsHealthOf(rotated,stale,e).s,'unchecked');
 assert.match(h.awsHealthOf(rotated,stale,e).text,/بررسی نشده/);
});

test('undecryptable and absent credentials are reported without network calls',async()=>{
 const e=environment();
 await e.KV.put('providers_123',JSON.stringify([{id:'dc_aws1',type:'aws',name:'AWS 1',region:'eu-central-1',regions:['eu-central-1'],awsKeyId:keyId,awsSecret:'enc:broken-ciphertext'}]));
 const [broken]=await h.getProviders('123',e);
 assert.equal(broken.awsCredError,true);
 const calls=mockNetwork(()=>{throw Error('must not call AWS');});
 const probeBroken=await h.probeAwsKeyHealth(broken,e);
 assert.equal(probeBroken.s,'broken');assert.equal(calls.length,0);
 assert.equal(h.awsHealthOf(broken,null,e).icon,'⛔');
 const noKeys={...awsProvider(),awsKeyId:null,awsSecretPlain:null};
 assert.equal(h.awsHealthOf(noKeys,null,e).s,'missing');
 assert.equal(h.awsHealthOf(noKeys,null,e).icon,'❌');
 assert.equal((await h.probeAwsKeyHealth(noKeys,e)).s,'missing');
 assert.equal(calls.length,0);
});

test('Worker-secret keys are labelled and can be checked',async()=>{
 const {e,p}=await seed({});
 e.AWS_ACCESS_KEY_ID=keyId;e.AWS_SECRET_ACCESS_KEY=secret;
 const unchecked=h.awsHealthOf(p,null,e);
 assert.equal(unchecked.s,'unchecked');assert.match(unchecked.text,/کلید ورکر/);
 mockNetwork(()=>xml(describeXml));
 const probe=await h.probeAwsKeyHealth(p,e);
 assert.equal(probe.k,keyId);
 const hs=h.awsHealthOf(p,probe,e);
 assert.equal(hs.s,'ok');assert.match(hs.text,/کلید ورکر سالم/);
});

test('a real auth failure refreshes the verdict once per distinct failure',async()=>{
 const {e,p}=await seed({awsKeyId:keyId,awsSecretPlain:secret});
 mockNetwork(()=>xml('<Response><Errors><Error><Code>AuthFailure</Code><Message>bad</Message></Error></Errors></Response>',403));
 await h.ec2Query(p,e,'DescribeInstances',{'MaxResults':'1'});
 const first=await h.loadAwsHealth(p.id,e);
 assert.equal(first.s,'auth');assert.equal(first.k,keyId);assert.equal(first.code,'AuthFailure');
 await new Promise(r=>setTimeout(r,5));
 let puts=0;const orig=e.KV.put.bind(e.KV);e.KV.put=async(k,v,o)=>{if(String(k).startsWith('awshealth_'))puts++;return orig(k,v,o)};
 await h.ec2Query(p,e,'DescribeInstances',{'MaxResults':'1'});
 assert.equal(puts,0,'an identical repeated failure must not rewrite KV');
 assert.equal((await h.loadAwsHealth(p.id,e)).at,first.at);
 mockNetwork(()=>xml('<Response><Errors><Error><Code>SignatureDoesNotMatch</Code><Message>bad</Message></Error></Errors></Response>',403));
 await h.ec2Query(p,e,'DescribeInstances',{'MaxResults':'1'});
 assert.equal((await h.loadAwsHealth(p.id,e)).code,'SignatureDoesNotMatch','a different failure replaces the verdict');
});

test('permission failures are recorded as a separate state',async()=>{
 const {e,p}=await seed({awsKeyId:keyId,awsSecretPlain:secret});
 mockNetwork(()=>xml('<Response><Errors><Error><Code>AccessDenied</Code><Message>denied</Message></Error></Errors></Response>',403));
 await h.ec2Query(p,e,'DescribeInstances',{'MaxResults':'1'});
 const rec=await h.loadAwsHealth(p.id,e);
 assert.equal(rec.s,'perm');
 assert.equal(h.awsHealthOf(p,rec,e).icon,'⚠️');
});

test('non-credential errors and synthetic providers write no verdict',async()=>{
 const {e,p}=await seed({awsKeyId:keyId,awsSecretPlain:secret});
 mockNetwork(()=>xml('<Response><Errors><Error><Code>InvalidInstanceID.NotFound</Code><Message>gone</Message></Error></Errors></Response>',400));
 await h.ec2Query(p,e,'DescribeInstances',{'MaxResults':'1'});
 assert.equal(await h.loadAwsHealth(p.id,e),null);
 mockNetwork(()=>xml('<Response><Errors><Error><Code>AuthFailure</Code><Message>bad</Message></Error></Errors></Response>',403));
 await h.ec2Query({type:'aws',region:'eu-central-1',awsKeyId:keyId,awsSecretPlain:secret},e,'DescribeInstances',{'MaxResults':'1'});
 assert.equal(await h.loadAwsHealth(p.id,e),null,'new-datacenter probes are not a verdict for an existing datacenter');
});

test('a health probe writes its verdict once, without transport double-write',async()=>{
 const {e,p}=await seed({awsKeyId:keyId,awsSecretPlain:secret});
 mockNetwork(()=>xml('<Response><Errors><Error><Code>AuthFailure</Code><Message>bad</Message></Error></Errors></Response>',403));
 let puts=0;const orig=e.KV.put.bind(e.KV);e.KV.put=async(k,v,o)=>{if(String(k).startsWith('awshealth_'))puts++;return orig(k,v,o)};
 const probe=await h.probeAwsKeyHealth(p,e);
 await h.saveAwsHealth(p.id,probe,e);
 assert.equal(puts,1);
 assert.equal((await h.loadAwsHealth(p.id,e)).s,'auth');
});

test('a successful call clears a recorded failure for the same key',async()=>{
 const {e,p}=await seed({awsKeyId:keyId,awsSecretPlain:secret});
 h.resetAwsHealthSuccessCache();
 mockNetwork(()=>xml('<Response><Errors><Error><Code>AuthFailure</Code><Message>bad</Message></Error></Errors></Response>',403));
 await h.ec2Query(p,e,'DescribeInstances',{'MaxResults':'1'});
 assert.equal((await h.loadAwsHealth(p.id,e)).s,'auth');
 mockNetwork(()=>xml(describeXml));
 await h.ec2Query(p,e,'DescribeInstances',{'MaxResults':'1'});
 const rec=await h.loadAwsHealth(p.id,e);
 assert.equal(rec.s,'ok','success clears the failure verdict');
 assert.equal(rec.k,keyId);
 assert.equal(h.awsHealthOf(p,rec,e).s,'ok');
 assert.match(h.awsHealthOf(p,rec,e).text,/سالم/);
});

test('success never clears a verdict that belongs to a previous key',async()=>{
 const {e,p}=await seed({awsKeyId:keyId,awsSecretPlain:secret});
 h.resetAwsHealthSuccessCache();
 const stored={s:'auth',code:'AuthFailure',at:new Date().toISOString(),k:keyId2};
 await h.saveAwsHealth(p.id,stored,e);
 mockNetwork(()=>xml(describeXml));
 await h.ec2Query(p,e,'DescribeInstances',{'MaxResults':'1'});
 assert.deepEqual(await h.loadAwsHealth(p.id,e),stored,'a rotated key leaves the old verdict untouched until it is re-checked');
 assert.equal(h.awsHealthOf(p,await h.loadAwsHealth(p.id,e),e).s,'unchecked');
});

test('successful calls write nothing without a failure and are read-throttled',async()=>{
 const {e,p}=await seed({awsKeyId:keyId,awsSecretPlain:secret});
 h.resetAwsHealthSuccessCache();
 mockNetwork(()=>xml(describeXml));
 let gets=0,puts=0;
 const g=e.KV.get.bind(e.KV),u=e.KV.put.bind(e.KV);
 e.KV.get=async k=>{if(String(k).startsWith('awshealth_'))gets++;return g(k)};
 e.KV.put=async(k,v,o)=>{if(String(k).startsWith('awshealth_'))puts++;return u(k,v,o)};
 await h.ec2Query(p,e,'DescribeInstances',{'MaxResults':'1'});
 assert.equal(gets,1,'one cheap health read on the first success');
 assert.equal(puts,0,'no verdict to clear → no write');
 await h.ec2Query(p,e,'DescribeInstances',{'MaxResults':'1'});
 assert.equal(gets,1,'repeated successes in the window do not read again');
 h.resetAwsHealthSuccessCache();
 await h.ec2Query(p,e,'DescribeInstances',{'MaxResults':'1'});
 assert.equal(gets,2,'after the throttle window health is checked again');
 assert.equal(puts,0);
});

test('a failure re-arms the success check so the next success clears immediately',async()=>{
 const {e,p}=await seed({awsKeyId:keyId,awsSecretPlain:secret});
 h.resetAwsHealthSuccessCache();
 mockNetwork(()=>xml(describeXml));
 await h.ec2Query(p,e,'DescribeInstances',{'MaxResults':'1'}); // throttles success-side health reads
 mockNetwork(()=>xml('<Response><Errors><Error><Code>AuthFailure</Code><Message>bad</Message></Error></Errors></Response>',403));
 await h.ec2Query(p,e,'DescribeInstances',{'MaxResults':'1'});
 assert.equal((await h.loadAwsHealth(p.id,e)).s,'auth');
 mockNetwork(()=>xml(describeXml));
 await h.ec2Query(p,e,'DescribeInstances',{'MaxResults':'1'});
 assert.equal((await h.loadAwsHealth(p.id,e)).s,'ok','the first success after a failure is not throttled away');
});

test('check records are stored per datacenter and rotation refreshes them',async()=>{
 const {e,p}=await seed({awsKeyId:keyId,awsSecretPlain:secret});
 mockNetwork(()=>xml(`<Response><Errors><Error><Code>AuthFailure</Code><Message>bad</Message></Error></Errors></Response>`,403));
 const failed=await h.probeAwsKeyHealth(p,e);
 assert.equal(await h.saveAwsHealth(p.id,failed,e),true);
 const loaded=await h.loadAwsHealth(p.id,e);
 assert.equal(loaded.s,'auth');assert.equal(loaded.k,keyId);
 assert.equal(await h.loadAwsHealth('dc_other',e),null);
 assert.equal(await e.KV.get(h.awsHealthKey(p.id)),JSON.stringify(failed));
  mockNetwork(url=>xml(url.includes('://sts.')?'<GetCallerIdentityResponse xmlns="https://sts.amazonaws.com/doc/2011-06-15/"><GetCallerIdentityResult><Arn>arn:aws:iam::123456789012:user/fixture</Arn><UserId>fixture</UserId><Account>123456789012</Account></GetCallerIdentityResult></GetCallerIdentityResponse>':describeXml));
 const rot=await h.rotateAwsProviderKeys('123',p.id,keyId2,'bPxRfiCYNEWSECRET/K7MDENG+EXAMPLEKEYSECOND','eu-central-1',e);
 assert.equal(rot.ok,true);
 const fresh=await h.loadAwsHealth(p.id,e);
 assert.equal(fresh.s,'ok');assert.equal(fresh.k,keyId2);
 const [after]=await h.getProviders('123',e);
 assert.equal(h.awsHealthOf(after,fresh,e).s,'ok');
 assert.equal(await h.saveAwsHealth('bad id',{s:'ok'},e),false);
 assert.equal(await h.loadAwsHealth('bad id',e),null);
});

// The IAM/auth sentence is a glossary, not a result. Under an all-healthy report
// it read as a failure (users saw ✅ and assumed the key was still broken), so it
// must stay hidden until some datacenter actually needs attention.
test('the IAM legend appears only when a datacenter needs attention',async()=>{
 const ok={name:'AWS 1',s:'ok',icon:'✅',text:'کلید دیتاسنتر سالم — لحظاتی پیش'};
 const healthy=h.formatAwsHealthReport([ok]);
 assert.match(healthy,/🩺 <b>سلامت کلید AWS<\/b>/);
 assert.match(healthy,/✅ <b>AWS 1<\/b> — کلید دیتاسنتر سالم/);
 assert.doesNotMatch(healthy,/راهنما/,'an all-healthy report must not carry the error glossary');
 assert.doesNotMatch(healthy,/⚠️/,'healthy report must not show a warning sign');
 const healthySkipped=h.formatAwsHealthReport([ok],2);
 assert.match(healthySkipped,/ℹ️ 2 دیتاسنتر دیگر در این نوبت بررسی نشد/);
 assert.doesNotMatch(healthySkipped,/راهنما/,'the skip note is not a reason to show the legend');
 for (const bad of [{s:'perm',icon:'⚠️',text:'کلید معتبر ولی مجوز EC2 کافی نیست'},{s:'auth',icon:'⛔',text:'احراز هویت ناموفق'},{s:'unchecked',icon:'🩺',text:'کلید دیتاسنتر — بررسی نشده'}]) {
  const out=h.formatAwsHealthReport([ok,{name:'AWS 2',...bad}]);
  assert.match(out,/ℹ️ راهنما: «مجوز کافی نیست»/,`${bad.s} must explain the verdict`);
  assert.doesNotMatch(out,/⚠️ «مجوز کافی نیست»/,'the legend is a hint, not a warning');
 }
});
