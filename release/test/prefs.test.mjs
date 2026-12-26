import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/worker.js';
import {environment, context, request, mockNetwork} from './helpers.mjs';

const get = (env, key = 'admin') => worker.fetch(request('/api/prefs', null, key), env, context);
const prefWrite = async (path, env, body, key, extra) => {
  const {revision} = await (await get(env,key)).json();
  return worker.fetch(request(path,{...body,revision},key,extra),env,context);
};
const save = (env, body, key = 'admin') => prefWrite('/api/prefs/save',env,body,key);
const reset = (env, key = 'admin', extra = {}) => prefWrite('/api/prefs/reset',env,{},key,extra);
const view = (id, name, extra = {}) => ({ id, name, filter: 'do', query: 'api', view: 'cards', ...extra });
const storedKeys = env => [...env.CONTROL_PLANE.actors].filter(([,actor])=>actor.data.has('panel-preferences')).map(([id])=>id);
function disconnectPreferences(env) {
  const getActor=env.CONTROL_PLANE.get.bind(env.CONTROL_PLANE);
  env.CONTROL_PLANE.get=id=>String(id).includes(':preferences:')
    ? {fetch:async()=>{throw Error('down');}}
    : getActor(id);
}

test('panel preferences require a verified principal and never touch providers', async () => {
  const e = environment(), realFetch = globalThis.fetch, calls = mockNetwork(() => { throw Error('must not call'); });
  try {
    assert.equal((await get(e, '')).status, 401);
    assert.equal((await save(e, { density: 'compact' }, '')).status, 401);
    assert.equal((await save(e, { density: 'compact' }, 'wrong-password')).status, 401);
    assert.deepEqual(storedKeys(e), []);
    assert.equal(calls.length, 0);
  } finally {
    globalThis.fetch = realFetch;
  }
});
test('preferences round-trip canonical data and reject structurally invalid views', async () => {
  const e = environment();
  const initial = await (await get(e)).json();
  assert.equal(initial.ok, true);
  assert.deepEqual(initial.prefs, { density: 'comfortable', views: [] });
  assert.equal(initial.updatedAt, null);
  assert.equal((await save(e, { views: 'not-json' })).status, 400);
  assert.equal((await save(e, { views: '{"id":"x"}' })).status, 400);
  const saved = await (await save(e, {
    density: 'compact',
    views: JSON.stringify([
      view('view_alpha', 'DO فعال'),
      view('view_beta', 'همه', { filter: 'nope', view: 'weird', query: 'x'.repeat(200) }),
      view('bad id', 'نامعتبر'),
      view('view_short', '   '),
      { ...view('view_alpha', 'تکراری') },
      { id: 'view_gamma', name: '<b>بدون</b>', filter: 'linode', query: '', view: 'table' }
    ])
  })).json();
  assert.equal(saved.ok, true);
  assert.equal(saved.prefs.density, 'compact');
  assert.deepEqual(saved.prefs.views.map(v => [v.id, v.name, v.filter, v.view, v.query]), [
    ['view_alpha', 'DO فعال', 'do', 'cards', 'api'],
    // Unknown filter/view fall back explicitly and an over-long query is dropped, not truncated silently.
    ['view_beta', 'همه', 'all', 'table', ''],
    ['view_gamma', '<b>بدون</b>', 'linode', 'table', '']
  ]);
  assert.ok(saved.updatedAt);
  const again = await (await get(e)).json();
  assert.deepEqual(again.prefs, saved.prefs);
  assert.equal(again.updatedAt, saved.updatedAt);
});
test('partial saves keep the untouched half and stored views are capped', async () => {
  const e = environment();
  await save(e, { views: JSON.stringify(Array.from({ length: 12 }, (_, i) => view('view_' + i, 'نما ' + i))) });
  let data = await (await get(e)).json();
  assert.equal(data.prefs.views.length, 8);
  assert.equal(data.prefs.density, 'comfortable');
  await save(e, { density: 'compact' });
  data = await (await get(e)).json();
  assert.equal(data.prefs.views.length, 8);
  assert.equal(data.prefs.density, 'compact');
  await save(e, { views: '[]' });
  data = await (await get(e)).json();
  assert.equal(data.prefs.views.length, 0);
  assert.equal(data.prefs.density, 'compact');
});
test('a saved fleet view round-trips the exact account, region, status and sort', async () => {
  const e = environment();
  const advanced = view('view_prod', 'حساب تولید', {
    account: 'dc_prod', region: 'eu-central-1', status: 'off', sort: 'region'
  });
  const saved = await save(e, { views: JSON.stringify([advanced]) });
  assert.equal(saved.status, 200);
  assert.deepEqual((await (await get(e)).json()).prefs.views, [advanced]);
});
test('only one of two writes with the same preference revision can commit', async () => {
  const e = environment();
  const key = 'panel_prefs_v1:admin:123';
  e.KV.data.set(key, JSON.stringify({density:'compact',views:[view('view_alpha','قدیمی')]}));
  const first = await (await get(e)).json();
  assert.equal(first.revision,'0');
  const send = (path, body) => worker.fetch(request(path,body),e,context);
  const responses = await Promise.all([
    send('/api/prefs/save',{revision:first.revision,density:'comfortable'}),
    send('/api/prefs/save',{revision:first.revision,views:JSON.stringify([view('view_beta','جدید')])})
  ]);
  assert.deepEqual(responses.map(r=>r.status).sort(),[200,409]);
  const conflict = await responses.find(r=>r.status===409).json();
  assert.equal(conflict.code,'PREFERENCES_CONFLICT');
  const now = await (await get(e)).json();
  assert.notEqual(now.revision,first.revision);
  const next = await send('/api/prefs/save',{revision:now.revision,views:JSON.stringify([view('view_final','نهایی')])});
  assert.equal(next.status,200);
  const updated = await next.json();
  assert.equal(updated.prefs.density,now.prefs.density);
  assert.equal((await send('/api/prefs/reset',{revision:now.revision})).status,409);
  assert.equal((await send('/api/prefs/save',{views:'[]'})).status,409);
  const cleared = await send('/api/prefs/reset',{revision:updated.revision});
  assert.equal(cleared.status,200);
  assert.deepEqual((await (await get(e)).json()).prefs,{density:'comfortable',views:[]});
  assert.equal(JSON.parse(e.KV.data.get(key)).views[0].id,'view_alpha','reset does not fall back to the old KV state');
});
test('viewer preferences are isolated from the operator and unknown fields are rejected', async () => {
  const e = environment();
  assert.equal((await save(e, { density: 'compact' }, 'admin')).status, 200);
  assert.equal((await save(e, { density: 'comfortable' }, 'viewer')).status, 200);
  assert.equal((await (await get(e, 'viewer')).json()).prefs.density, 'comfortable');
  assert.equal((await (await get(e, 'admin')).json()).prefs.density, 'compact');
  assert.deepEqual(storedKeys(e).sort(), ['v2:123:preferences:admin', 'v2:123:preferences:viewer']);
  assert.equal((await save(e, { theme: 'dark' })).status, 400);
  assert.equal((await save(e, { density: 42 })).status, 400);
  for (const [path, method] of [['/api/prefs', 'PUT'], ['/api/prefs/save', 'GET'], ['/api/prefs/save', 'DELETE']]) {
    const response = await worker.fetch(new Request('https://audit.invalid' + path, { method, headers: { 'X-Auth-Key': 'admin', Origin: 'https://audit.invalid' } }), e, context);
    assert.equal(response.status, 405);
    assert.ok(response.headers.get('Allow'));
  }
  const foreign = await worker.fetch(request('/api/prefs/save', { density: 'compact' }, 'admin', { Origin: 'https://foreign.invalid' }), e, context);
  assert.equal(foreign.status, 403);
});
test('reset is explicit, idempotent, role-scoped and honest about storage failures', async () => {
  const e = environment();
  assert.equal((await reset(e, '')).status, 401);
  assert.equal((await reset(e)).status, 200); // nothing stored yet: still a no-op success
  await save(e, { density: 'compact', views: JSON.stringify([view('view_alpha', 'DO فعال')]) }, 'admin');
  await save(e, { density: 'compact', views: JSON.stringify([view('view_beta', 'نما')]) }, 'viewer');
  const cleared = await (await reset(e)).json();
  assert.equal(cleared.ok, true);
  assert.deepEqual(cleared.prefs, { density: 'comfortable', views: [] });
  assert.equal(cleared.updatedAt, null);
  const admin = await (await get(e)).json();
  assert.deepEqual(admin.prefs, { density: 'comfortable', views: [] });
  assert.equal(admin.updatedAt, null);
  // The viewer's own record is untouched by the operator's reset.
  assert.equal((await (await get(e, 'viewer')).json()).prefs.views[0].name, 'نما');
  assert.equal((await reset(e, 'viewer')).status, 200);
  assert.deepEqual((await (await get(e, 'viewer')).json()).prefs.views, []);
  assert.equal((await save(e, { theme: 'dark' })).status, 400);
  assert.equal((await reset(e, 'admin', { Origin: 'https://foreign.invalid' })).status, 403);
  const wrongMethod = await worker.fetch(new Request('https://audit.invalid/api/prefs/reset', { method: 'GET', headers: { 'X-Auth-Key': 'admin', Origin: 'https://audit.invalid' } }), e, context);
  assert.equal(wrongMethod.status, 405);
  const outage = environment();
  disconnectPreferences(outage);
  const failed = await reset(outage);
  assert.equal(failed.status, 503);
  assert.match((await failed.json()).message, /حافظهٔ Worker/);
});
test('a corrupt legacy record degrades to defaults and unavailable durable storage fails explicitly', async () => {
  const e = environment();
  e.KV.data.set('panel_prefs_v1:admin:123', '{oops');
  const read = await (await get(e)).json();
  assert.deepEqual(read.prefs, { density: 'comfortable', views: [] });
  assert.equal(read.updatedAt, null);
  const outage = environment();
  disconnectPreferences(outage);
  const failed = await save(outage, { density: 'compact' });
  assert.equal(failed.status, 503);
  assert.match((await failed.json()).message, /حافظه/);
});

test('a failed preference read returns 503 and partial saves preserve the stored record until recovery', async () => {
  const e = environment(), key = 'panel_prefs_v1:admin:123';
  const stored = JSON.stringify({ density: 'compact', views: [view('view_older', 'قبلی')] });
  e.KV.data.set(key, stored);
  const read = e.KV.get.bind(e.KV);
  e.KV.get = async k => { if (k === key) throw Error('unavailable'); return read(k); };
  const failedRead = await get(e);
  assert.equal(failedRead.status, 503);
  assert.equal((await failedRead.json()).prefs, undefined);
  for (const body of [{ density: 'comfortable' }, { views: '[]' }]) {
    assert.equal((await save(e, body)).status, 503);
    assert.equal(e.KV.data.get(key), stored);
  }
  e.KV.get = read;
  assert.deepEqual((await (await get(e)).json()).prefs, JSON.parse(stored));
  const recovered = await (await save(e, { density: 'comfortable' })).json();
  assert.deepEqual(recovered.prefs.views, [view('view_older', 'قبلی')]);
});

test('comparison limits are opt-in, survive partial changes and remain role and revision scoped',async()=>{
  const e=environment();
  const periodLimit='USD:20.00';
  const {revision}=await (await get(e)).json();
  assert.equal((await save(e,{periodLimit})).status,200);
  const stale=await worker.fetch(request('/api/prefs/save',{revision,periodLimit:'USD:1.00'}),e,context);
  assert.equal(stale.status,409);
  assert.equal((await (await save(e,{density:'compact'})).json()).prefs.periodLimit,periodLimit);
  assert.equal((await (await get(e,'viewer')).json()).prefs.periodLimit,undefined);
  assert.equal((await save(e,{periodLimit:'EUR:2.00'},'viewer')).status,200);
  assert.equal((await (await get(e)).json()).prefs.periodLimit,periodLimit);
  assert.equal((await (await save(e,{periodLimit:''})).json()).prefs.periodLimit,'');
  assert.equal((await (await reset(e,'viewer')).json()).prefs.periodLimit,undefined);
});
test('invalid amounts and arbitrary preference strings are never stored as comparison limits',async()=>{
 const e=environment();
 for(const periodLimit of ['USD:0.00','USD:-1.00','USD:Infinity','USD:2.013','USD:1e3','USD:012.34','usd:1.00','USD:500000000000.00',123]){
   assert.equal((await save(e,{periodLimit})).status,400);
 }
 assert.equal((await (await get(e)).json()).prefs.periodLimit,undefined);
});
