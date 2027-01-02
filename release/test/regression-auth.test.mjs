// Bug-hunt campaign 2026-11 — Task 2 (auth domain).
// Positive regression pins for R01 (identity must never move mid-request).
// Architecture note: the API entry resolves the principal exactly once per
// request into a frozen context (env[API_PRINCIPAL]); later lookups never
// re-resolve. These pins lock that contract against reintroduction.
// Existing related coverage: 'revocation outage cannot authorize secondary
// session as primary static user' (legacy-kv.test.mjs), api-rate-limit.test.mjs
// (R06), browser 'R11 colon password rejected before dispatch' (R11).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker, { __testHooks as h } from '../src/worker.js';
import { environment, context, request, mockNetwork } from './helpers.mjs';

// Wraps the control-plane actor so denycheck calls follow a policy
// `allowFirst(n)` — the first n pass, later ones deny (mid-request revocation).
function revokeAfterEntry(e, allowFirst = 1, result = {ok:true, denied:true}) {
  const original = e.CONTROL_PLANE.get.bind(e.CONTROL_PLANE);
  const state = { checks: 0 };
  e.CONTROL_PLANE.get = id => {
    const actor = original(id);
    return { fetch: async (url, opts) => {
      const b = JSON.parse(opts.body);
      if (b.op === 'denycheck' && ++state.checks > allowFirst) return Response.json(result);
      return actor.fetch(url, opts);
    } };
  };
  return state;
}

test('R01 pin: revoked session fails closed and serves no admin data', async () => {
  const e = environment();
  await h.addAudit('123', e, { a: 'private-primary-marker' });
  await h.addAudit('456', e, { a: 'secondary-marker' });
  const s = await h.mintSession('456', e);
  const state = revokeAfterEntry(e, 0); // revoked before/at entry
  const r = await worker.fetch(request('/api/audit', null, s.token), e, context);
  const d = await r.json().catch(() => ({}));
  assert.equal(state.checks, 1, 'entry must consult revocation exactly once');
  assert.equal(r.status, 401, 'revoked session must fail closed');
  assert.ok(!d.audit || d.audit.length === 0, 'revoked session must see no audit rows');
});

test('R01 pin: two admin sessions are fully isolated in audit reads', async () => {
  const e = environment();
  await h.addAudit('123', e, { a: 'marker-admin-one' });
  await h.addAudit('456', e, { a: 'marker-admin-two' });
  const s1 = await h.mintSession('123', e);
  const s2 = await h.mintSession('456', e);
  mockNetwork(() => { throw new Error('network must stay unused'); });
  const d1 = await (await worker.fetch(request('/api/audit', null, s1.token), e, context)).json();
  const d2 = await (await worker.fetch(request('/api/audit', null, s2.token), e, context)).json();
  assert.ok(d1.audit.some(a => a.a === 'marker-admin-one'));
  assert.ok(!d1.audit.some(a => a.a === 'marker-admin-two'), 'admin one saw admin two audit');
  assert.ok(d2.audit.some(a => a.a === 'marker-admin-two'));
  assert.ok(!d2.audit.some(a => a.a === 'marker-admin-one'), 'admin two saw admin one audit');
});

test('R01 pin: mid-request revocation never moves identity to another admin', async () => {
  const e = environment();
  await h.addAudit('123', e, { a: 'private-primary-marker' });
  await h.addAudit('456', e, { a: 'secondary-marker' });
  const s = await h.mintSession('456', e);
  // Entry auth passes (call 1); any later re-check of the same session hits a
  // revoked (denied) state. The pinned principal must keep working as itself
  // or fail closed — never fall back to the primary admin.
  const state = revokeAfterEntry(e, 1);
  const r = await worker.fetch(request('/api/audit', null, s.token), e, context);
  const d = await r.json().catch(() => ({}));
  assert.ok(state.checks >= 1, 'fixture must exercise the revocation path');
  assert.ok([200, 401, 403].includes(r.status), 'unexpected status ' + r.status);
  assert.ok(!d.audit || !d.audit.some(a => a.a === 'private-primary-marker'),
    'identity moved mid-request: primary admin audit served on secondary session');
  if (r.status === 200) {
    assert.ok(d.audit.some(a => a.a === 'secondary-marker'), 'pinned principal must keep its own data');
  }
});

test('a partial or malformed revocation result cannot authorize a session', async () => {
  for (const denied of [undefined, null, 0, 'false']) {
    const e = environment();
    const session = await h.mintSession('456', e);
    revokeAfterEntry(e, 0, {ok:true, denied});
    const response = await worker.fetch(request('/api/auth', null, session.token), e, context);
    assert.equal(response.status, 401);
    assert.equal((await response.json()).authenticated, false);
  }
});

test('equal static credentials only grant viewer access, including whitespace around input', async () => {
  const e = environment();
  e.DASHBOARD_PASSWORD = e.DASHBOARD_READONLY_PASSWORD;
  const response = await worker.fetch(request('/api/auth', null, ' viewer '), e, context);
  assert.equal((await response.json()).role, 'viewer');
});

test('foreign-origin submissions are refused before business logic or provider calls', async () => {
  const e = environment();
  const response = await worker.fetch(request('/api/prefs/reset', {}, 'admin', {Origin:'https://other.invalid'}), e, context);
  assert.equal(response.status, 403);
  assert.equal((await response.json()).code, 'FOREIGN_ORIGIN');
});

test('admin session can encrypt legacy tokens without disclosure and stale revisions cannot overwrite',async()=>{
  const e=environment();
  const plain='offline-fixture-only-123';
  const key='providers_123';
  await e.KV.put(key,JSON.stringify([{id:'dc_demo',type:'do',name:'Demo',token:plain}]));
  const first=await h.mintSession('123',e);
  const second=await h.mintSession('123',e);
  const other=await h.mintSession('456',e);
  const read=token=>worker.fetch(request('/api/connections',null,token),e,context);
  const change=(body,token=first.token)=>worker.fetch(request('/api/connections/update',body,token),e,context);
  for(const auth of ['viewer','admin']){
    assert.equal((await read(auth)).status,403);
    assert.equal((await change({action:'encrypt'},auth)).status,403);
  }
  const list=await (await read(first.token)).json();
  assert.equal(list.legacy,1,JSON.stringify(list));
  assert.equal(list.sessions.length,2);
  assert.equal(list.sessions.filter(s=>s.current).length,1);
  assert.deepEqual((await (await read(other.token)).json()).accounts,[]);
  assert(!JSON.stringify(list).includes(plain));
  assert(!JSON.stringify(list).includes(first.token.split('.')[0].slice(5)));
  const body={action:'encrypt',revision:list.revision};
  const migrated=await change(body);
  assert.equal(migrated.status,200,await migrated.text());
  const stored=await e.KV.get(key);
  assert(!stored.includes(plain));
  assert.match(JSON.parse(stored)[0].token,/^enc:/);
  assert.equal((await h.getProviders('123',e))[0].token,plain);
  assert.equal((await change(body)).status,409);
  const next=await (await read(first.token)).json();
  assert.equal(next.legacy,0);
  assert.equal((await change({action:'others',revision:next.revision})).status,200);
  assert.equal((await read(second.token)).status,401);
  assert.equal((await read(other.token)).status,200);
  assert.equal((await change({action:'all',revision:next.revision})).status,200);
  assert.equal((await read(first.token)).status,401);
  assert.equal(await e.KV.get(key),stored);
});

test('new sign-in code supersedes the previous one for the same admin, clears the right budget and never logs raw IP',async()=>{
  const e=environment();
  const ip='2001:db8::123';
  const exchange=code=>worker.fetch(request('/api/bootstrap',{password:code},'',{'CF-Connecting-IP':ip}),e,context);
  const seed=(user,code)=>h.setConnectPassword(e,user,code);
  assert.ok(await seed('123','ABCD3322'));
  assert.ok(await seed('456','XYZA5522'));
  assert.ok(await seed('123','XYZD3444'));
  assert.equal((await exchange('ABCD3322')).status,401);
  assert.equal((await exchange('XYZA5522')).status,200);
  const results=await Promise.all([exchange('XYZD3444'),exchange('XYZD3444')]);
  assert.deepEqual(results.map(r=>r.status).sort(),[200,401]);
  assert.ok(![...e.KV.data.keys()].some(k=>k.includes(ip)||k==='lastex'));
});

test('two editors cannot overwrite a newer account list, including after a stale KV read',async()=>{
  const e=environment();
  const left=await h.getProviders('123',e), right=await h.getProviders('123',e);
  left.push({id:'dc_left',name:'a',type:'do',token:'fixture-one'});
  right.push({id:'dc_right',name:'b',type:'do',token:'fixture-two'});
  assert.ok(await h.saveProviders('123',left,e));
  assert.equal(await h.saveProviders('123',right,e),false);
  const key='providers_123';
  const stored=await e.KV.get(key);
  const get=e.KV.get.bind(e.KV);
  e.KV.get=async k=>k===key?null:get(k);
  const stale=await h.getProviders('123',e);
  stale.push(right[0]);
  assert.equal(await h.saveProviders('123',stale,e),false);
  assert.equal(await get(key),stored);
});

test('token setup verifies both identities and never returns credential material',async()=>{
  const e=environment();
  const session=await h.mintSession('123',e);
  const fetchList=()=>worker.fetch(request('/api/connections',null,session.token),e,context);
  const update=body=>worker.fetch(request('/api/connections/update',body,session.token),e,context);
  let identity='acct-one';
  const calls=mockNetwork((url,opts)=>{
    assert.equal(new URL(url).pathname,'/v2/account');
    const auth=new Headers(opts.headers).get('Authorization');
    return Response.json({account:{uuid:auth.endsWith('token-alpha')?'acct-one':identity}});
  });
  const fresh=await (await fetchList()).json();
  e.BOT_USERNAME='@fixture_bot';
  const created=await update({action:'add',type:'do',revision:fresh.revision,token:'fixture-token-alpha'});
  assert.equal(created.status,200);
  assert.deepEqual(await created.json(),{ok:true,bot:'fixture_bot'});
  const after=await (await fetchList()).json();
  assert.equal(after.accounts.length,1);
  assert(!JSON.stringify(after).includes('token-alpha'));
  const rotate={action:'rotate',type:'do',revision:after.revision,providerId:after.accounts[0].id,token:'fixture-token-beta'};
  identity='other-account';
  assert.equal((await update(rotate)).status,422);
  assert.equal((await h.getProviders('123',e))[0].token,'fixture-token-alpha');
  identity='acct-one';
  assert.equal((await update(rotate)).status,200);
  assert.equal((await h.getProviders('123',e))[0].token,'fixture-token-beta');
  assert.equal((await update(rotate)).status,409);
  assert.equal(calls.length,5);
});

test('a logged-out device disappears from the registry and older revisions cannot block a sign-out',async()=>{
  const e=environment();
  const first=await h.mintSession('123',e);
  const second=await h.mintSession('123',e);
  const call=(path,body,session)=>worker.fetch(request(path,body,session.token),e,context);
  const old=await (await call('/api/connections',null,first)).json();
  assert.equal(old.sessions.length,2);
  const result=await call('/api/revoke',{},second);
  assert.equal((await result.json()).revoked,true);
  assert.equal((await call('/api/auth',null,second)).status,401);
  const active=await (await call('/api/connections',null,first)).json();
  assert.equal(active.sessions.length,1);
  assert.equal(active.sessions[0].current,true);
  assert.equal((await call('/api/connections/update',{action:'all',revision:'f'.repeat(64)},first)).status,200);
  assert.equal((await call('/api/auth',null,first)).status,401);
});

test('panel read budget permits 180 requests per route and blocks the next one',async()=>{
  const e=environment();
  const {token}=await h.mintSession('123',e);
  mockNetwork(()=>{throw Error('no external request expected');});
  const read=path=>worker.fetch(request(path,null,token),e,context);
  for(let i=1;i<=180;i++)assert.equal((await read('/api/connections')).status,200,'read '+i);
  const limited=await read('/api/connections');
  assert.equal(limited.status,429);
  assert.ok(Number(limited.headers.get('retry-after'))>0);
  assert.equal((await read('/api/workspace')).status,200);
});
