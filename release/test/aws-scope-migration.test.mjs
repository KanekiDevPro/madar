import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import worker, { __testHooks as hooks } from '../src/worker.js';
import { environment, context, request, mockNetwork } from './helpers.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');
const firstKey = 'AKIAIOSFODNN7EXAMPLE';
const secondKey = 'AKIAIOSFODNN7EXAMPL2';
const nextKey = 'AKIAIOSFODNN7EXAMPL3';
const secret = 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY';
const firstHash = hash(firstKey);
const secondHash = hash(secondKey);
const fingerprint = hash('aws-account:123456789012');
const firstScope = 'aws:' + firstHash;
const secondScope = 'aws:' + secondHash;
const targetScope = 'aws:' + fingerprint;
const instance = 'i-0123456789abcdef0';
const otherInstance = 'i-0123456789abcdef1';
const migrationPath = '/api/aws/scope-migration';
const awsProvider = (id, key) => ({
  id, type:'aws', name:id, region:'eu-central-1', regions:['eu-central-1'],
  awsKeyId:key, awsSecretPlain:secret
});
const data = (env, scope) => env.CONTROL_PLANE.get('v2:' + scope).data;
const call = async (env, scope, op) => (await env.CONTROL_PLANE.get('v2:' + scope).fetch('https://control.internal/', {
  method:'POST', body:JSON.stringify(op)
})).json();
const sts = (account = '123456789012') => '<GetCallerIdentityResponse><GetCallerIdentityResult><Account>' +
  account + '</Account><Arn>arn:aws:iam::' + account + ':user/fixture</Arn></GetCallerIdentityResult></GetCallerIdentityResponse>';
const describe = '<DescribeInstancesResponse><reservationSet><item><instancesSet><item>' +
  '<instanceId>' + instance + '</instanceId><instanceState><name>running</name></instanceState>' +
  '<instanceType>t3.micro</instanceType><placement><availabilityZone>eu-central-1a</availabilityZone></placement>' +
  '</item></instancesSet></item></reservationSet></DescribeInstancesResponse>';

async function fixture() {
  const env = environment();
  env.AWS_SCOPE_MIGRATION_PLAN = JSON.stringify({accountFingerprint:fingerprint, legacyKeyHashes:[firstHash,secondHash]});
  await hooks.saveProviders('123',[awsProvider('dc_aws-one',firstKey),awsProvider('dc_aws-two',secondKey)],env);
  const session = (await hooks.mintSession('123',env)).token;
  const calls = mockNetwork((url, options) => {
    if (url.includes('://sts.')) return new Response(sts());
    if (url.includes('://ec2.')) {
      assert.equal(new URLSearchParams(options.body).get('Action'),'DescribeInstances');
      return new Response(describe);
    }
    assert.match(url,/api\.telegram\.org\//);
    return Response.json({ok:true,result:{message_id:1}});
  });
  return {env, session, calls};
}

async function migrate(env, session, action = 'preview', previewDigest) {
  if (action==='apply' && previewDigest===undefined) {
    const preview=await migrate(env,session);
    if (preview.status!==200) return preview;
    previewDigest=preview.previewDigest;
  }
  const response = await worker.fetch(request(migrationPath,{providerId:'dc_aws-one', action,
    ...(previewDigest ? {previewDigest} : {})},session),env,context);
  return {status:response.status, ...(await response.json())};
}

async function send(env, calls, text, updateId) {
  const pending = [];
  const firstCall = calls.length;
  const result = await worker.fetch(new Request('https://audit.invalid/',{
    method:'POST', headers:{'content-type':'application/json','X-Telegram-Bot-Api-Secret-Token':env.WEBHOOK_SECRET},
    body:JSON.stringify({update_id:updateId,message:{message_id:updateId,from:{id:123},chat:{id:123,type:'private'},text}})
  }),env,{waitUntil:promise=>pending.push(promise)});
  assert.equal(result.status,200);
  for (let i=0;i<pending.length;i++) await pending[i];
  const reply = calls.slice(firstCall).find(call => call.url.endsWith('/sendMessage'));
  assert.ok(reply);
  return JSON.parse(reply.body).text;
}

test('AWS apply requires a fresh, exact preview and includes a retired key without calling it',async()=>{
  const {env,session,calls} = await fixture();
  const retired='aws:'+hash('retired-access-key-id');
  env.AWS_SCOPE_MIGRATION_PLAN=JSON.stringify({accountFingerprint:fingerprint,legacyKeyHashes:[firstHash,secondHash,retired.slice(4)]});
  data(env,retired).set('operation:retired-receipt',{id:'retired-receipt',userId:'123',providerId:'dc_aws-one',serverId:instance,state:'failed'});
  const preview=await migrate(env,session);
  assert.equal(preview.sources,3);
  assert.match(preview.previewDigest,/^[a-f0-9]{64}$/);
  assert.equal((await migrate(env,session,'apply',null)).reason,'preview-required');
  data(env,retired).set('protected:'+instance,{enabledAt:Date.now(),userId:'123'});
  assert.equal((await migrate(env,session,'apply',preview.previewDigest)).reason,'preview-changed');
  assert.equal(data(env,targetScope).size,0);
  assert.equal((await migrate(env,session,'apply')).phase,'ready');
  assert.equal(data(env,targetScope).get('operation:retired-receipt').id,'retired-receipt');
  assert.equal((await call(env,targetScope,{op:'acquire',resource:instance})).reason,'protected');
  assert.ok(calls.filter(call=>call.url.includes('://sts.')).every(call=>[firstKey,secondKey].some(key=>call.headers.Authorization.includes(key))));
});

test('AWS preview is read-only and apply preserves receipts, uncertainty and duplicate protection',async()=>{
  const {env,session} = await fixture();
  const receipt = {id:'original-receipt',userId:'123',providerId:'dc_aws-one',serverId:instance,state:'unknown',warning:'Needs verification'};
  const effect = {kind:'uncertain',operationId:receipt.id,at:Date.now()};
  data(env,firstScope).set('operation:' + receipt.id,receipt);
  data(env,firstScope).set('effect:' + instance,effect);
  await call(env,secondScope,{op:'claim',key:'action:original'});
  const preview = await migrate(env,session);
  assert.equal(preview.status,200);
  assert.equal(preview.phase,'preview');
  assert.equal(preview.counts.receipts,1);
  assert.equal(preview.counts.uncertainties,1);
  assert.equal(data(env,targetScope).size,0);
  assert.deepEqual([...data(env,firstScope).keys()],['operation:' + receipt.id,'effect:' + instance]);
  const applied = await migrate(env,session,'apply');
  assert.equal(applied.status,200);
  assert.equal(applied.phase,'ready');
  assert.deepEqual(data(env,targetScope).get('operation:' + receipt.id),receipt);
  assert.deepEqual(data(env,targetScope).get('effect:' + instance),effect);
  assert.equal((await call(env,targetScope,{op:'acquire',resource:instance})).reason,'uncertain');
  assert.equal((await call(env,targetScope,{op:'claim',key:'action:original'})).reason,'duplicate');
  assert.deepEqual(data(env,firstScope).get('operation:' + receipt.id),receipt);
  assert.equal((await call(env,firstScope,{op:'acquire',resource:instance})).reason,'aws-scope-moved');
  assert.equal((await migrate(env,session,'apply')).phase,'ready');
  const list = await worker.fetch(request('/api/operation', null, session),env,context);
  assert.equal(list.status,200);
  assert.equal((await list.json()).operations.filter(row=>row.id===receipt.id).length,1);
});

test('AWS migration rejects active leases and conflicting operation IDs without moving either source',async()=>{
  const {env,session} = await fixture();
  const lease = await call(env,firstScope,{op:'acquire',resource:instance,operationId:'lease-only'});
  const blocked = await migrate(env,session,'apply');
  assert.equal(blocked.status,409);
  assert.equal(blocked.reason,'active-lease');
  assert.equal((await call(env,firstScope,{op:'guard',resource:instance,token:lease.token})).ok,true);
  await call(env,firstScope,{op:'release',resource:instance,token:lease.token});
  data(env,firstScope).set('operation:matching-id',{id:'matching-id',state:'failed'});
  data(env,secondScope).set('operation:matching-id',{id:'matching-id',state:'accepted'});
  const conflict = await migrate(env,session,'apply');
  assert.equal(conflict.status,409);
  assert.equal(conflict.reason,'record-conflict');
  assert.equal(data(env,targetScope).has('operation:matching-id'),false);
  assert.equal((await call(env,secondScope,{op:'acquire',resource:otherInstance})).ok,true);
});

test('AWS migration verifies permissions, the STS account and the list of current aliases',async()=>{
  const {env,session} = await fixture();
  assert.equal((await migrate(env,'viewer')).status,403);
  assert.equal((await migrate(env,'admin')).status,403);
  env.AWS_SCOPE_MIGRATION_PLAN = JSON.stringify({accountFingerprint:fingerprint,legacyKeyHashes:[firstHash]});
  const incomplete = await migrate(env,session,'apply');
  assert.equal(incomplete.status,409);
  assert.equal(incomplete.reason,'missing-current-key');
  env.AWS_SCOPE_MIGRATION_PLAN = JSON.stringify({accountFingerprint:fingerprint,legacyKeyHashes:[firstHash,secondHash]});
  mockNetwork((url,options)=>new Response(sts(options.headers.Authorization.includes(secondKey)?'987654321098':undefined)));
  assert.equal((await migrate(env,session,'apply')).reason,'source-account-mismatch');
  assert.equal(data(env,targetScope).size,0);
});

test('a commit response lost after storage is safe to retry and leaves the old scope fenced',async()=>{
  const {env,session} = await fixture();
  data(env,firstScope).set('effect:' + instance,{kind:'uncertain',operationId:'pending-before-migration'});
  const target = env.CONTROL_PLANE.get('v2:' + targetScope);
  const fetch = target.fetch;
  let dropped = false;
  target.fetch = async (url,opts) => {
    const response = await fetch(url,opts);
    if (!dropped && JSON.parse(opts.body).op==='aws-scope-commit') {
      dropped = true;
      throw Error('fixture lost the committed response');
    }
    return response;
  };
  assert.equal((await migrate(env,session,'apply')).status,503);
  assert.equal((await call(env,firstScope,{op:'acquire',resource:instance})).reason,'aws-scope-moved');
  assert.equal((await call(env,targetScope,{op:'acquire',resource:instance})).reason,'uncertain');
  assert.equal((await migrate(env,session,'apply')).phase,'ready');
  assert.equal((await migrate(env,session,'abort')).reason,'target-already-active');
});

test('a conflict after preview thaws both sources and keeps a fence on the unused target',async()=>{
  const {env,session} = await fixture();
  data(env,firstScope).set('operation:shared-id',{id:'shared-id',state:'failed'});
  const actor = env.CONTROL_PLANE.get('v2:' + targetScope);
  const fetch = actor.fetch;
  actor.fetch = async (url,opts) => {
    const response = await fetch(url,opts);
    if (JSON.parse(opts.body).op==='aws-scope-begin') {
      data(env,secondScope).set('operation:shared-id',{id:'shared-id',state:'accepted'});
    }
    return response;
  };
  assert.equal((await migrate(env,session,'apply')).reason,'record-conflict');
  assert.equal((await call(env,firstScope,{op:'acquire',resource:instance})).ok,true);
  assert.equal((await call(env,secondScope,{op:'acquire',resource:otherInstance})).ok,true);
  assert.equal((await call(env,targetScope,{op:'acquire',resource:instance})).reason,'aws-migration-pending');
  assert.equal(data(env,targetScope).has('operation:shared-id'),false);
});

test('an unlinked key from a migrated AWS account cannot bypass the shared scope after plan removal',async()=>{
  const {env,session,calls} = await fixture();
  assert.equal((await migrate(env,session,'apply')).phase,'ready');
  delete env.AWS_SCOPE_MIGRATION_PLAN;
  await hooks.saveProviders('456',[awsProvider('dc_unlinked',nextKey)],env);
  const secondSession = (await hooks.mintSession('456',env)).token;
  const response = await worker.fetch(request('/api/action',{providerId:'dc_unlinked',serverId:instance,action:'reboot'},secondSession),env,context);
  assert.equal(response.status,409);
  assert.equal(data(env,'aws:'+hash(nextKey)).size,0);
  assert.ok(calls.some(call=>call.url.includes('://sts.')&&call.headers.Authorization.includes(nextKey)));
  assert.ok(calls.filter(call=>call.url.includes('://ec2.')).every(call=>new URLSearchParams(call.body).get('Action')==='DescribeInstances'));
});

test('AWS protection is shared across aliases and retained after same-account key rotation',async()=>{
  const {env,session,calls} = await fixture();
  assert.match(await send(env,calls,'/protect dc_aws-one ' + instance + ' on',9710),/محافظت.*ثبت نشده/);
  assert.equal((await migrate(env,session,'apply')).phase,'ready');
  assert.match(await send(env,calls,'/protect dc_aws-one ' + instance + ' on',9711),/فعال/);
  assert.match(await send(env,calls,'/protect dc_aws-two ' + instance,9712),/فعال/);
  const rotated = await hooks.rotateAwsProviderKeys('123','dc_aws-one',nextKey,secret,'eu-central-1',env);
  assert.equal(rotated.ok,true);
  assert.equal(rotated.accountVerified,true);
  assert.equal((await hooks.getProviders('123',env))[0].awsKeyId,nextKey);
  assert.match(await send(env,calls,'/protect dc_aws-one ' + instance,9713),/فعال/);
  const action = await worker.fetch(request('/api/action',{providerId:'dc_aws-one',serverId:instance,action:'reboot'},session),env,context);
  assert.equal(action.status,409);
  assert.match(await action.text(),/محافظت/);
  assert.match(await send(env,calls,'/protect dc_aws-two ' + instance + ' off',9714),/غیرفعال/);
  assert.match(await send(env,calls,'/protect dc_aws-one ' + instance,9715),/غیرفعال/);
  assert.deepEqual(calls.filter(call=>call.url.includes('://ec2.')).map(call=>new URLSearchParams(call.body).get('Action')),
    Array(calls.filter(call=>call.url.includes('://ec2.')).length).fill('DescribeInstances'));
});
