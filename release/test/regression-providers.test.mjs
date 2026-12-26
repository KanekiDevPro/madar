// Bug-hunt campaign 2026-11 — Task 4 (provider domain).
// Positive regression pin for R12 (AWS pagination cap must never report a
// partial list as complete). DO variant is covered in provider-read.test.mjs
// ('DO inventory follows next links, collapses duplicates and reports
// completeness'); this pins the AWS DescribeInstances full-scan variant.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker, { __testHooks as h } from '../src/worker.js';
import { environment, context, request, mockNetwork, provider } from './helpers.mjs';

test('a viewer can read one registered account without probing another account or principal', async () => {
  const env = environment();
  await env.KV.put('providers_123', JSON.stringify([
    {...provider, id:'dc_ln', accountId:'fixture-ln'},
    {...provider, type:'do', id:'dc_do', accountId:'fixture-do'}
  ]));
  await env.KV.put('providers_456', JSON.stringify([{...provider, id:'dc_foreign'}]));
  const calls = mockNetwork(url => url.includes('linode.com')
    ? Response.json({data:[], pages:1}) : Response.json({droplets:[]}));
  const read = id => worker.fetch(request('/api/servers?providerId='+id, null, 'viewer'), env, context);
  const response = await read('dc_ln');
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.deepEqual(result.providers.map(row=>row.id), ['dc_ln']);
  assert.deepEqual(result.accountReads.map(row=>[row.id,row.status]), [['dc_ln','complete']]);
  assert.ok(Number.isFinite(Date.parse(result.accountReads[0].attemptedAt)));
  assert.deepEqual(result.servers, []);
  assert.equal(calls.length, 1);
  assert.equal((await read('dc_foreign')).status, 404);
  assert.equal((await read('')).status, 400);
  assert.equal(calls.length, 1);
});

test('a failed account read returns its last complete inventory time across separate API requests',async()=>{
  const env=environment();
  await env.KV.put('providers_123',JSON.stringify([{...provider,accountId:'fixture-ln'}]));
  let offline=false;
  mockNetwork(()=>offline?Response.json({errors:[]},{status:403}):Response.json({data:[],pages:1}));
  const load=async()=> (await (await worker.fetch(request('/api/servers?providerId='+provider.id),env,context)).json()).accountReads[0];
  const initial=await load();
  assert.equal(initial.status,'complete');
  assert.equal(initial.lastCompleteAt,initial.attemptedAt);
  offline=true;
  const later=await load();
  assert.equal(later.status,'unavailable');
  assert.equal(later.lastCompleteAt,initial.attemptedAt);
});

test('an account alias is shown with the source of its read and never counted as a separate scan', async () => {
  const env=environment();
  const common={...provider,accountId:'shared-fixture'};
  await env.KV.put('providers_123',JSON.stringify([common,{...common,id:'dc_other'}]));
  const calls=mockNetwork(()=>Response.json({data:[],pages:1}));
  const result=await (await worker.fetch(request('/api/servers'),env,context)).json();
  const alias=result.accountReads.find(r=>r.id==='dc_other');
  assert.equal(alias?.aliasOf,common.id);
  assert.equal(alias.status,'complete');
  assert.equal(alias.attemptedAt,result.accountReads[0].attemptedAt);
  assert.equal(calls.length,1);
});

test('one inventory response does not retry an unavailable identity for its warning section', async () => {
  const env = environment();
  await env.KV.put('providers_123', JSON.stringify([{...provider, token:'unresolved-identity'}]));
  const calls = mockNetwork(url => url.endsWith('/account')
    ? Response.json({errors:[]},{status:403})
    : Response.json({data:[],pages:1}));
  const response = await worker.fetch(request('/api/servers?providerId='+provider.id),env,context);
  assert.equal(response.status,200);
  const result = await response.json();
  assert.deepEqual(result.warningErrors,[{providerId:provider.id,reason:'identity-unavailable'}]);
  assert.equal(result.operationWarningsStatus,'unavailable');
  assert.equal(result.accountReads[0].status,'partial');
  assert.equal(result.accountReads[0].reason,'identity-unavailable');
  assert.equal(result.accountReads[0].lastCompleteAt,null);
  assert.equal(calls.filter(call=>call.url.endsWith('/account')).length,1);
  assert.equal(calls.filter(call=>call.url.includes('/linode/instances?')).length,1);
});

test('inventory reads warnings once per account with bounded overlap and per-alias failures', async () => {
  const env=environment();
  const row=(suffix,accountId,token='fixture')=>({...provider,id:'dc_'+suffix,accountId,token});
  await env.KV.put('providers_123',JSON.stringify([
    row('a','first'),row('alias-a','first'),
    row('b','blocked'),row('alias-b','blocked'),
    row('c','third'),row('d','fourth'),row('disconnected','fifth','')
  ]));
  mockNetwork(()=>Response.json({data:[],pages:1}));
  const control=env.CONTROL_PLANE;
  const get=control.get.bind(control);
  const fifth=await h.providerScope(row('disconnected','fifth',''),env);
  get('v2:'+fifth).data.set('operation:known-warning',{
    id:'known-warning',userId:'123',providerId:'dc_disconnected',serverId:'42',state:'unknown',warning:'fixture'
  });
  get('v2:'+fifth).data.set('operation:foreign-warning',{
    id:'foreign-warning',userId:'456',providerId:'dc_disconnected',serverId:'42',state:'unknown',warning:'fixture'
  });
  let peak=0, inFlight=0;
  const started=[];
  control.get=id=>{
    const actor=get(id);
    return {async fetch(url, options) {
      const body=JSON.parse(options.body);
      if(body.op!=='warnings')return actor.fetch(url,options);
      started.push(id);
      peak=Math.max(peak,++inFlight);
      try {
        await new Promise(resolve=>setImmediate(resolve));
        if(body.providerId==='dc_b'||body.providerId==='dc_alias-b')return Response.json({ok:false},{status:503});
        return await actor.fetch(url,options);
      } finally { inFlight--; }
    }};
  };
  const resp=await worker.fetch(request('/api/servers',null,'viewer'),env,context);
  assert.equal(resp.status,200);
  const result=await resp.json();
  assert.equal(started.length,5);
  assert.equal(new Set(started).size,5);
  assert.equal(peak,3);
  assert.deepEqual(result.warningErrors,[
    {providerId:'dc_b',reason:'control-unavailable'},
    {providerId:'dc_alias-b',reason:'control-unavailable'}
  ]);
  assert.deepEqual(result.operationWarnings.map(w=>w.id),['known-warning']);
  assert.equal(result.accountReads.find(r=>r.id==='dc_disconnected').status,'unavailable');
});

test('account inventory distinguishes a denied page, interrupted pagination and confirmed empty', async () => {
  const env = environment();
  await env.KV.put('providers_123', JSON.stringify([{...provider, accountId:'fixture-ln'}]));
  for (const [secondStatus, expected, reason] of [[403,'unavailable','permission-denied'], [404,'partial','partial-pages'], [200,'complete',null]]) {
    mockNetwork(url => {
      if (!url.includes('/linode/instances?')) return Response.json({});
      const page = new URL(url).searchParams.get('page');
      if (secondStatus === 200) return Response.json({data:[], pages:1});
      if (page === '1') return Response.json({data:[{id:32,label:'current-page',region:'us-east',type:'p',status:'running'}],pages:2});
      if (page === '2') return Response.json({errors:[]}, {status:secondStatus});
      return Response.json({});
    });
    const result = await (await worker.fetch(request('/api/servers'),env,context)).json();
    assert.equal(result.accountReads?.[0]?.status, expected);
    assert.equal(result.accountReads[0].reason, reason);
    assert.equal(result.servers.length, expected === 'partial' ? 1 : 0);
    assert.equal(result.providers.length, expected === 'unavailable' ? 0 : 1);
  }
});

test('R12 pin: AWS pagination cap with remaining nextToken reports truncated, never complete', async () => {
  const e = environment();
  const p = { ...provider, type: 'aws', region: 'us-east-1' };
  e.AWS_ACCESS_KEY_ID = 'fixture-aws';
  e.AWS_SECRET_ACCESS_KEY = 'fixture-only';
  await e.KV.put('providers_123', JSON.stringify([p]));
  await e.KV.put('catalog5_aws_' + p.id + '_us-east-1', JSON.stringify({ regions: [{ s: 'us-east-1' }], sizes: [], images: [] }));
  let page = 0;
  mockNetwork((url, o) => {
    assert.equal(new URLSearchParams(o.body).get('Action'), 'DescribeInstances');
    page++;
    return new Response(
      `<DescribeInstancesResponse><reservationSet><item><instancesSet><item>` +
      `<instanceId>i-${String(page).padStart(8, '0')}</instanceId>` +
      `<instanceState><name>running</name></instanceState>` +
      `</item></instancesSet></item></reservationSet>` +
      `<nextToken>fixture-next-${page}</nextToken></DescribeInstancesResponse>`,
      { headers: { 'Content-Type': 'text/xml' } });
  });
  const r = await worker.fetch(request('/api/servers'), e, context);
  const d = await r.json();
  assert.equal(r.status, 200);
  assert.equal(page, 10, 'full scan must stop at the documented page cap');
  assert.equal(d.servers.length, 10);
  // The list is provably incomplete (a nextToken remained at the cap):
  assert.equal(d.truncated, true, 'partial AWS list must be reported as truncated');
  assert.ok(d.partialProviders && d.partialProviders.length > 0,
    'partial providers must be named so the UI can say the list is incomplete');
});

// --- Audit round 2026-11-11 (owner review) ---
test('audit pin: tagVal decodes XML entities in AWS responses', () => {
  assert.equal(h.tagVal('<item><v>a&amp;b &lt;x&gt; &quot;q&quot; &apos;s</v></item>', 'v'), 'a&b <x> "q" \'s');
});

test('audit pin: the AWS network pre-check never provisions a security group', async () => {
  const e = environment();
  e.AWS_ACCESS_KEY_ID = 'AKIAtest';
  e.AWS_SECRET_ACCESS_KEY = 'secret';
  e.AWS_AUTO_OPEN_SG = 'true';
  const p2 = { id: 'dc_aws', type: 'aws', name: 'Aws', token: 'fixture', region: 'eu-central-1' };
  const bodies = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts = {}) => {
    const body = String(opts.body || '');
    bodies.push(body);
    if (body.includes('DescribeSubnets')) return new Response('<DescribeSubnetsResponse><item><subnetId>subnet-123</subnetId><vpcId>vpc-123</vpcId><availabilityZone>eu-central-1a</availabilityZone><defaultForAz>true</defaultForAz><mapPublicIpOnLaunch>true</mapPublicIpOnLaunch></item></DescribeSubnetsResponse>');
    if (body.includes('DescribeKeyPairs')) return new Response('<DescribeKeyPairsResponse><item><keyName>kp-1</keyName></item></DescribeKeyPairsResponse>');
    return new Response('<Response><Errors><Error><Code>AuthError</Code><Message>denied</Message></Error></Errors></Response>');
  };
  try {
    const r = await h.awsResolveNetwork(p2, e, { provision: false });
    assert.ok(!bodies.some(b => b.includes('CreateSecurityGroup')), 'pre-check must stay read-only even with AWS_AUTO_OPEN_SG=true (the safety lock has no token outside runWithLock)');
    assert.equal(r.error, undefined, JSON.stringify(r));
    assert.equal(r.sgPlanned, true);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('simultaneous summary reads keep overlapping server IDs separate and bound per-request fanout', async()=>{
  const env=environment();
  const accounts=Array.from({length:24},(_,i)=>({...provider,type:'do',id:'dc_demo'+i,
    name:'Demo '+i,token:'demo-'+i,accountId:'account-'+i}));
  await env.KV.put('providers_123',JSON.stringify(accounts));
  await env.KV.put('providers_456',JSON.stringify([{...provider,id:'dc_foreign'}]));
  let inflight=0,peak=0;
  const calls=mockNetwork(async(url,opts)=>{
    peak=Math.max(peak,++inflight);
    await new Promise(resolve=>setTimeout(resolve,4));
    inflight--;
    const token=new Headers(opts.headers).get('Authorization');
    const index=accounts.findIndex(p=>token==='Bearer '+p.token);
    if(index<0||opts.method!=='GET'||new URL(url).pathname!=='/v2/droplets')throw Error('Unexpected request');
    if(index===4)return Response.json({message:'simulated denial'},{status:403});
    return Response.json({droplets:[{id:42,name:'server-'+index,status:'active',region:{slug:'fra1'},
      size:{price_monthly:6},networks:{v4:[]},vcpus:1,memory:1024,disk:25}],meta:{total:1}});
  });
  const read=async()=> (await worker.fetch(request('/api/servers',null,'viewer',{'X-Madar-Inventory':'summary'}),env,context)).json();
  const rows=await Promise.all([read(),read(),read()]);
  for(const row of rows){
    assert.equal(row.accountReads.length,24);
    assert.equal(row.accountReads.filter(a=>a.status==='complete').length,23);
    assert.equal(row.servers.length,23);
    assert.ok(row.servers.every(s=>s.price===6 && s.priceHourly===null));
    assert.deepEqual(row.servers.map(s=>[s.providerId,s.name]),accounts.flatMap((p,i)=>i===4?[]:[[p.id,'server-'+i]]));
    assert.ok(!JSON.stringify(row).includes('dc_foreign'));
  }
  assert.equal(calls.length,72);
  assert.ok(peak>1 && peak<=9);
});
