import test from 'node:test';
import assert from 'node:assert/strict';
import worker, {__testHooks as h} from '../src/worker.js';
import {environment, context, request, mockNetwork, provider} from './helpers.mjs';

test('request principal is checked once and never falls back after revocation race', async () => {
  const e = environment();
  await h.addAudit('123', e, {a:'primary-private'}); await h.addAudit('456', e, {a:'secondary-private'});
  const session = await h.mintSession('456', e);
  const get = e.CONTROL_PLANE.get.bind(e.CONTROL_PLANE); let checks = 0;
  e.CONTROL_PLANE.get = id => ({fetch: async (url, opts) => {
    const body = JSON.parse(opts.body);
    if (body.op === 'denycheck' && ++checks > 1) return Response.json({ok:true, denied:true});
    return get(id).fetch(url, opts);
  }});
  const response = await worker.fetch(request('/api/audit', null, session.token), e, context);
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).audit.map(a=>a.a), ['secondary-private']);
  assert.equal(checks, 1);
  assert.equal((await worker.fetch(request('/api/audit', null, session.token), e, context)).status, 401);
});
test('revocation outage cannot authorize secondary session as primary static user', async () => {
  const e = environment(), session = await h.mintSession('456', e);
  e.CONTROL_PLANE.get = () => {throw Error('outage');};
  e.__trustPrincipal = '123';
  const response = await worker.fetch(request('/api/audit', null, session.token), e, context);
  assert.equal(response.status, 503);
  const data = await response.json();
  assert.equal(data.code, 'AUTH_UNAVAILABLE');
  assert.equal(data.audit, undefined);
});
test('new sessions use 128-bit MAC; tampering rejected and legacy-width signed tokens remain valid', async()=>{
 const e=environment(),session=await h.mintSession('456',e);const [head,payload,mac]=session.token.split('.');assert.equal(mac.length,32);
 assert.equal((await h.openSession(session.token,e)).userId,'456');assert.equal(await h.openSession(head+'.'+payload+'.'+mac.slice(0,-1)+(mac.endsWith('0')?'1':'0'),e),null);
 assert.equal((await h.openSession(head+'.'+payload+'.'+mac.slice(0,16),e)).userId,'456');
});
test('missing, empty, corrupt and unavailable provider storage remain distinct', async () => {
  for (const mode of ['missing','empty','corrupt','wrong-shape','bad-record','outage','unbound']) {
    const e = environment();
    if (mode === 'empty') await e.KV.put('providers_123','[]');
    if (mode === 'corrupt') await e.KV.put('providers_123','{');
    if (mode === 'wrong-shape') await e.KV.put('providers_123','null');
    if (mode === 'bad-record') await e.KV.put('providers_123','[{}]');
    if (mode === 'outage') e.KV.get = async()=>{throw Error('private-storage-message');};
    if (mode === 'unbound') delete e.KV;
    for (const path of ['/api/servers','/api/billing','/api/catalog']) {
      const r = await worker.fetch(request(path), e, context), d = await r.json();
      assert.equal(r.status, ['missing','empty'].includes(mode)?200:503, mode+path);
      if (r.status===503) {assert.equal(d.ok,false);assert.match(d.code,/^STORAGE_/);assert.ok(d.requestId);assert.ok(!JSON.stringify(d).includes('private-storage-message'));}
    }
  }
});
test('invalid bodies across all POST APIs return bounded typed errors without upstream I/O', async () => {
  const calls = mockNetwork(()=>{throw Error('unexpected external request');});
  const paths = ['/api/action','/api/create-server','/api/bootstrap','/api/revoke','/api/alert','/api/bot-message'];
  for (const path of paths) for (const body of ['null','[]','"text"','{','{"message":{}}','{"unexpected":true}']) {
    const r = await worker.fetch(new Request('https://audit.invalid'+path,{method:'POST',headers:{'X-Auth-Key':'admin',Origin:'https://audit.invalid'},body}),environment(),context);
    assert.equal(r.status,400,path+body); const d=await r.json(); assert.equal(d.ok,false); assert.ok(d.code&&d.requestId);
  }
  assert.equal(calls.length,0);
});
test('oversize streaming body, invalid types and missing fields rejected before provider lookup', async () => {
  const e=environment(); const calls=mockNetwork(()=>{throw Error('must not call');});
  for (const [body,status] of [[JSON.stringify({message:'x'.repeat(70000)}),413],[JSON.stringify({providerId:provider.id,serverId:42,action:'reboot'}),400],['{}',400]]) {
    const r=await worker.fetch(new Request('https://audit.invalid/api/action',{method:'POST',headers:{'X-Auth-Key':'admin',Origin:'https://audit.invalid'},body}),e,context);
    assert.equal(r.status,status);
  }
  assert.equal(calls.length,0);
});
test('route method matrix, unknown API and duplicate query reject without mutation', async () => {
  const e=environment(), calls=mockNetwork(()=>{throw Error('must not call');});
  for (const [path,method,expected] of [['/api/action','PUT',405],['/api/servers','POST',405],['/api/auth','HEAD',405],['/api/unknown','GET',404],['/api/catalog?providerId=a&providerId=b','GET',400],['/api/billing?provider=unknown','GET',400]]) {
    const r=await worker.fetch(new Request('https://audit.invalid'+path,{method,headers:{'X-Auth-Key':'admin',Origin:'https://audit.invalid'}}),e,context);
    assert.equal(r.status,expected); assert.match(r.headers.get('Content-Type'),/json/); if(expected===405)assert.ok(r.headers.get('Allow'));
  }
  assert.equal(calls.length,0);
});
