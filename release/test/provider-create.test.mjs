import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createAdapterFor, CREATE_ADAPTER_TYPES, yamlSingleQuoted} from '../src/provider-create.js';
import worker from '../src/worker.js';
import {environment, context, request, mockNetwork} from './helpers.mjs';

const src = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');
const provider = {id:'dc_fixture', type:'do', name:'Fixture', token:'fixture-token'};

function ctx(overrides = {}) {
  const calls = {request: [], audit: [], describe: [], conflict: 0};
  const state = {
    calls,
    request: async (p, method, body) => { calls.request.push({path:p, method, body}); return state.responses.request.shift(); },
    describe: async id => { calls.describe.push(id); return state.responses.describe.shift(); },
    audit: async entry => { calls.audit.push(entry); },
    regionConflict: async () => { calls.conflict++; return {plan:'g6-standard-1', region:'eu-central'}; },
    conflictShortText: () => 'پلن در این ریجن موجود نیست',
    responses: {request: [], describe: []},
    ...overrides,
  };
  const base = {
    provider, names:['fixture-01'], region:'fra1', size:'s-1vcpu-1gb', image:'ubuntu-24-04',
    record:{region:'fra1', size:'s-1vcpu-1gb'}, secret:'FixturePass123', sshKey:null,
    ipv6:undefined, monitoring:undefined, backups:undefined,
    request: async (p, method, body) => state.request(p, method, body),
    describe: async id => state.describe(id),
    audit: async entry => state.audit(entry),
    regionConflict: async () => state.regionConflict(),
    conflictShortText: state.conflictShortText,
  };
  return {ctx:base, state};
}

test('adapter registry covers exactly the providers that support web create', async () => {
  assert.deepEqual([...CREATE_ADAPTER_TYPES], ['do', 'linode']);
  assert.equal(createAdapterFor('do').type, 'do');
  assert.equal(createAdapterFor('linode').type, 'linode');
  // AWS provisioning stays on the bot wizard + executeAwsCreate path.
  assert.equal(createAdapterFor('aws'), null);
  assert.equal(createAdapterFor('__proto__'), null);
  assert.equal(createAdapterFor('toString'), null);
});

test('worker delegates the create path to the adapter and keeps a single request shape', async () => {
  const worker = await fs.readFile(path.join(src, 'worker.js'), 'utf8');
  const start = worker.indexOf('async function handleApiCreateServerCore');
  const end = worker.indexOf('async function handleApiBotMessage', start);
  const core = worker.slice(start, end);
  assert.ok(core.includes('adapter.provision('));
  assert.ok(!core.includes('doBody'));
  assert.ok(!core.includes('lnBody'));
  assert.ok(!core.includes("'/droplets'"));
  assert.ok(!core.includes("'/linode/instances'"));
});

test('DO single create sends the documented body and prefers reconciled data', async () => {
  const {ctx: c, state} = ctx();
  c.secret=null;
  state.responses.request.push({droplet:{id:7, name:'fixture-01', networks:{v4:[{type:'public', ip_address:'203.0.113.5'}]}}});
  state.responses.describe.push({id:7, name:'fixture-01', ip:'203.0.113.9'});
  const out = await createAdapterFor('do').provision(c);
  assert.equal(state.calls.request.length, 1);
  const sent = state.calls.request[0];
  assert.equal(sent.path, '/droplets');
  assert.equal(sent.method, 'POST');
  assert.deepEqual(Object.keys(sent.body).sort(), ['backups', 'image', 'ipv6', 'monitoring', 'name', 'region', 'size']);
  assert.equal(sent.body.name, 'fixture-01');
  assert.equal(sent.body.monitoring, true, 'monitoring defaults on');
  assert.equal(sent.body.ipv6, true, 'ipv6 defaults on');
  assert.equal(sent.body.backups, false, 'backups default off');
  assert.ok(!Object.hasOwn(sent.body,'user_data'));
  assert.deepEqual(out.created, [{id:7, name:'fixture-01', ip:'203.0.113.9', provider:'do', providerId:'dc_fixture', region:'fra1', size:'s-1vcpu-1gb'}]);
  assert.deepEqual(out.failed, []);
  assert.deepEqual(state.calls.audit, [{a:'create', id:'7', p:'do', to:'s-1vcpu-1gb'}]);
  assert.ok(!JSON.stringify(out).includes('FixturePass123'), 'provisioning secret never leaves the request');
});

test('DO batch sends names, keeps the public IPv4 fallback and honours flags', async () => {
  const {ctx: c, state} = ctx();
  c.secret=null;
  c.names = ['fixture-01', 'fixture-02'];
  c.sshKey = 'ssh-ed25519 AAAAFixtureKeyMaterial0123456789 fixture';
  c.backups = true;
  c.monitoring = false;
  state.responses.request.push({droplets:[
    {id:11, name:'fixture-01', networks:{v4:[{type:'public', ip_address:'198.51.100.1'}]}},
    {id:12, name:'fixture-02', networks:{v4:[{type:'private', ip_address:'10.0.0.2'}]}}
  ]});
  state.responses.describe.push({error:true}, {id:12, name:'fixture-02', ip:'198.51.100.2'});
  const out = await createAdapterFor('do').provision(c);
  const sent = state.calls.request[0].body;
  assert.deepEqual(sent.names, ['fixture-01', 'fixture-02']);
  assert.equal(sent.name, undefined, 'batch uses names only');
  assert.equal(sent.backups, true);
  assert.equal(sent.monitoring, false);
  assert.doesNotMatch(sent.user_data,/chpasswd|password|root_pass/);
  assert.ok(sent.user_data.includes('ssh_authorized_keys:\n  - ') && sent.user_data.includes('ssh-ed25519 AAAAFixtureKeyMaterial0123456789 fixture'));
  assert.equal(out.created.length, 2);
  assert.equal(out.created[0].ip, '198.51.100.1', 'create response is the fallback when reconcile fails');
  assert.equal(out.created[1].ip, '198.51.100.2', 'reconciled data wins when available');
  assert.equal(state.calls.audit.length, 2);
});

test('DO create error aborts with the provider message and unknown flags', async () => {
  const {ctx: c, state} = ctx();
  c.secret=null;
  state.responses.request.push({error:true, timeout:true, unknown:true});
  const out = await createAdapterFor('do').provision(c);
  assert.deepEqual(out.abort, {message:'خطا در ایجاد دراپلت DigitalOcean', unknown:true});
  assert.equal(out.created, undefined);
  assert.equal(state.calls.audit.length, 0);
  state.responses.request.push({error:true, status:422, message:'region is not available'});
  const denied = await createAdapterFor('do').provision(c);
  assert.deepEqual(denied.abort, {message:'region is not available', unknown:false});
});

test('Linode create posts one instance per name with the documented body', async () => {
  const {ctx: c, state} = ctx();
  c.names = ['fixture-01', 'fixture-02'];
  c.sshKey = 'ssh-ed25519 AAAAFixtureKeyMaterial0123456789 fixture';
  c.backups = true;
  state.responses.request.push({id:21, label:'fixture-01', ipv4:['192.0.2.10']}, {id:22, label:'fixture-02'});
  state.responses.describe.push({error:true}, {id:22, name:'fixture-02', ip:'192.0.2.22'});
  const out = await createAdapterFor('linode').provision(c);
  assert.equal(state.calls.request.length, 2);
  const first = state.calls.request[0];
  assert.equal(first.path, '/linode/instances');
  assert.equal(first.body.label, 'fixture-01');
  assert.equal(first.body.region, 'fra1');
  assert.equal(first.body.type, 's-1vcpu-1gb');
  assert.equal(first.body.image, 'ubuntu-24-04');
  assert.equal(first.body.root_pass, 'FixturePass123');
  assert.equal(first.body.booted, true);
  assert.equal(first.body.backups_enabled, true);
  assert.deepEqual(first.body.authorized_keys, ['ssh-ed25519 AAAAFixtureKeyMaterial0123456789 fixture']);
  assert.equal(out.created[0].ip, '192.0.2.10', 'response ipv4 is the fallback');
  assert.equal(out.created[1].ip, '192.0.2.22');
  assert.deepEqual(state.calls.audit.map(a => a.id), ['21', '22']);
  assert.ok(!JSON.stringify(out).includes('FixturePass123'));
});

test('Linode batch resolves the region/plan conflict at most once and reuses it', async () => {
  const {ctx: c, state} = ctx();
  c.names = ['fixture-01', 'fixture-02', 'fixture-03'];
  state.responses.request.push(
    {error:true, status:400, message:'Invalid Type'},
    {error:true, status:400, message:'Invalid Type'},
    {id:33, label:'fixture-03'}
  );
  state.responses.describe.push(null);
  const out = await createAdapterFor('linode').provision(c);
  assert.equal(state.calls.conflict, 1, 'a deterministic conflict is not looked up per member');
  assert.deepEqual(out.failed, [
    {name:'fixture-01', message:'پلن در این ریجن موجود نیست', unknown:false},
    {name:'fixture-02', message:'پلن در این ریجن موجود نیست', unknown:false}
  ]);
  assert.equal(out.created.length, 1);
  assert.equal(out.created[0].ip, null, 'missing ipv4 and reconcile yields null, never undefined');
});

test('Linode 5xx keeps the provider message and skips the conflict lookup', async () => {
  const {ctx: c, state} = ctx();
  state.responses.request.push({error:true, status:502, message:'gateway timeout upstream'});
  const out = await createAdapterFor('linode').provision(c);
  assert.equal(state.calls.conflict, 0);
  assert.deepEqual(out.failed, [{name:'fixture-01', message:'gateway timeout upstream', unknown:false}]);
});

test('uncertain Linode member stops the batch and marks the rest not dispatched', async () => {
  const {ctx: c, state} = ctx();
  c.names = ['fixture-01', 'fixture-02', 'fixture-03'];
  state.responses.request.push({id:41, label:'fixture-01'}, {error:true, timeout:true, unknown:true});
  state.responses.describe.push(null);
  const out = await createAdapterFor('linode').provision(c);
  assert.equal(state.calls.request.length, 2, 'no dispatch after an uncertain member');
  assert.equal(out.created.length, 1);
  assert.deepEqual(out.failed, [
    {name:'fixture-02', message:'ساخت ناموفق', unknown:true},
    {name:'fixture-03', message:'با توجه به نامعلوم بودن نتیجهٔ مورد قبلی، درخواست ارسال نشد.', unknown:false, notDispatched:true}
  ]);
  assert.equal(state.calls.conflict, 0, 'timeouts are never classified as plan conflicts');
});

test('web create rejects legacy DO passwords before dispatch and uses no secret in metadata', async () => {
  const env = environment();
  const p = {id:'dc_web', type:'do', name:'Web', token:'fixture'};
  await env.KV.put('providers_123', JSON.stringify([p]));
  await env.KV.put('catalog5_do_' + p.id, JSON.stringify({regions:[{s:'fra1'}], sizes:[{s:'s-1vcpu-1gb', p:5}], images:[{s:'ubuntu-24-04'}]}));
  const calls = mockNetwork((url, o) => {
    if (url.includes('telegram')) return Response.json({ok:true, result:{message_id:1}});
    if(url.includes('/droplets?'))return Response.json({droplets:[]});
    if (o.method === 'POST') return Response.json({droplet:{id:55, name:'web-01', networks:{v4:[{type:'public', ip_address:'203.0.113.55'}]}}});
    return Response.json({id:55, name:'web-01', status:'active', ip:'203.0.113.55'});
  });
  const options={providerId:p.id, providerType:'do', name:'web-01', region:'fra1', size:'s-1vcpu-1gb', image:'ubuntu-24-04'};
  const refused=await worker.fetch(request('/api/create-server',{...options,password:'FixtureWeb12345'},'admin',{'Idempotency-Key':'adapter-web-old-123'}),env,context);
  assert.equal(refused.status,400);
  assert.ok(!(await refused.text()).includes('FixtureWeb12345'));
  assert.equal(calls.filter(c=>c.method==='POST').length,0);
  const res = await worker.fetch(request('/api/create-server', options, 'admin', {'Idempotency-Key':'adapter-web-create-123'}), env, context);
  const data = await res.json();
  assert.equal(res.status, 202);
  const post = calls.find(c => c.method === 'POST' && String(c.url).includes('/droplets'));
  assert.ok(post, 'the DO create request was dispatched');
  const body = JSON.parse(post.body);
  assert.deepEqual(Object.keys(body).sort(), ['backups', 'image', 'ipv6', 'monitoring', 'name', 'region', 'size']);
  assert.equal(body.region, 'fra1');
  assert.equal(body.size, 's-1vcpu-1gb');
  assert.equal(body.image, 'ubuntu-24-04');
  assert.equal(body.backups, false);
  assert.ok(!Object.hasOwn(body,'user_data'));
  assert.equal(data.count, 1);
  assert.equal(data.servers[0].id, 55);
  assert.equal(data.servers[0].ip, '203.0.113.55');
  assert.equal(data.providerId, p.id);
  assert.ok(!JSON.stringify(data).includes('FixtureWeb12345'));
});

test('yamlSingleQuoted escapes single quotes for cloud-init', () => {
  assert.equal(yamlSingleQuoted("a'b"), "'a''b'");
  assert.equal(yamlSingleQuoted(null), "''");
});

test('creation guard sees a case-insensitive collision on page two and rejects partial inventory',async()=>{
  const {checkCreateNames}=await import('../src/provider-create.js');
  const {readAdapterFor}=await import('../src/provider-read.js');
  const read=last=>readAdapterFor('linode').listAll({
    request:async path=>path.endsWith('page=1')?{pages:2,data:Array.from({length:100},(_,id)=>({id:id+1,label:'old-'+id}))}:last,
    maxPages:6,pageSize:100,hasTime:()=>true
  });
  const check=last=>checkCreateNames('linode',['web-01','web-02'],()=>read(last));
  assert.equal((await check({pages:2,data:[{id:101,label:'WEB-02'}]})).id,101);
  assert.equal((await check({pages:2,data:[]})).ok,true);
  for(const last of [{error:true,status:429},{pages:2,data:[{}]},{}])assert.equal((await check(last)).unavailable,true);
});

test('web creation never posts after a name conflict or inconclusive read',async()=>{
  for (const [idx,inventory] of [{droplets:[{id:99,name:'WEB-01'}]}, {}, {droplets:[],links:{pages:{next:'more'}}}].entries()){
    const env=environment();
    const p={id:'dc_web',type:'do',name:'Web',token:'fixture'};
    await env.KV.put('providers_123',JSON.stringify([p]));
    await env.KV.put('catalog5_do_'+p.id,JSON.stringify({regions:[{s:'fra1'}],sizes:[{s:'s-1vcpu-1gb',p:5}],images:[{s:'ubuntu-24-04'}]}));
    const calls=mockNetwork(()=>Response.json(inventory));
    const result=await worker.fetch(request('/api/create-server',{
      providerId:p.id,providerType:'do',name:'web-01',region:'fra1',size:'s-1vcpu-1gb',image:'ubuntu-24-04'
    },'admin',{'Idempotency-Key':'create-name-check-'+idx}),env,context);
    assert.equal(result.status,idx===0?409:503);
    assert.ok(calls.some(c=>c.method==='GET'&&c.url.includes('/droplets')));
    assert.ok(!calls.some(c=>c.method==='POST'&&c.url.includes('/droplets')));
  }
});

test('bot uses the same providers without synchronous IP lookups or backup overrides',async()=>{
  for(const type of ['do','linode']){
    const {ctx:c,state}=ctx();
    if(type==='do')c.secret=null;
    c.provider={...provider,type};
    c.deferredIp=true;
    c.ipv6=false;
    state.responses.request.push(type==='do'?{droplet:{id:7,name:'fixture-01'}}:{id:7,label:'fixture-01'});
    const result=await createAdapterFor(type).provision(c);
    assert.equal(result.created[0].id,7);
    assert.deepEqual(state.calls.describe,[]);
    assert.equal(state.calls.audit.length,1);
    assert.equal(state.calls.request[0].body[type==='do'?'backups':'backups_enabled'],undefined);
  }
});

test('missing DO batch members are uncertain and never classified as confirmed failures',async()=>{
  const {ctx:c,state}=ctx();
  c.secret=null;
  c.names=['fixture-01','fixture-02'];
  state.responses.request.push({droplets:[{id:1,name:'fixture-01'}]});
  const out=await createAdapterFor('do').provision(c);
  assert.equal(out.created.length,1);
  assert.equal(out.failed[0].name,'fixture-02');
  assert.equal(out.failed[0].unknown,true);
});

test('creation reads past 600 without changing dashboard bounds and refuses gaps or drift',async()=>{
  const {createProviderInventory}=await import('../src/provider-inventory.js');
  for(const type of ['do','linode']){
    const p={type};
    const run=async(mode,names=['web-final'])=>{
      let requests=0;
      const {checkAccountNames}=createProviderInventory({
        hasTime:()=>mode!=='timeout'||requests<6,
        MAX_SERVERS_SCAN:600,awsDescribeAllInstances:null,
        apiRequest:async(provider,path,method)=>{
          assert.equal(method,'GET');
          const page=++requests;
          assert.equal(Number(new URL(path,'https://fixture.invalid').searchParams.get('page')),page);
          if(mode==='unavailable'&&page===7)return {error:true,status:429};
          const rows=Array.from({length:page===7?1:100},(_,i)=>{
            const id=100*(page-1)+i+1;
            return {id,[type==='do'?'name':'label']:id===601?'WEB-Final':'fixture-'+id};
          });
          const total=page===7&&mode==='drift'?602:601;
          return type==='do'?{droplets:rows,meta:{total},links:{pages:page<7?{next:'next'}:{}}}
            :{data:rows,page,pages:7,results:total};
        }
      });
      return checkAccountNames(p,names,{});
    };
    assert.equal((await run('ok')).id,601);
    assert.equal((await run('ok',['newname'])).ok,true);
    for(const mode of ['timeout','unavailable','drift'])assert.equal((await run(mode,['newname'])).unavailable,true);
  }
});

test('DO rejects custom passwords before dispatch and never embeds them in user data',async()=>{
  const {ctx:c,state}=ctx();
  c.secret='Synthetic'+crypto.randomUUID();
  const result=await createAdapterFor('do').provision(c);
  assert.ok(result.abort);
  assert.equal(state.calls.request.length,0);
  assert.ok(!JSON.stringify(result).includes(c.secret));
});
