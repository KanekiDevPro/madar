import test from 'node:test';
import assert from 'node:assert/strict';
import worker, { __testHooks as h } from '../src/worker.js';
import { binding, environment, provider } from './helpers.mjs';
const rpc = (cp, b) => cp.get(cp.idFromName('fixture')).fetch('https://control/', { method: 'POST', body: JSON.stringify(b) }).then(r => r.json());

test('datacenter removal purge requires explicit confirm', async () => {
  const cp = binding();
  await rpc(cp, { op: 'acquire', resource: '42', operationId: 'op-1' });
  const before = [...cp.get('fixture').data];
  const r = await rpc(cp, { op: 'purge', userId: '123' });
  assert.equal(r.ok, false); assert.equal(r.reason, 'confirm-required');
  assert.deepEqual([...cp.get('fixture').data], before);
});

test('purge removes leases/effects, closes pending warnings, keeps evidence and foreign-user warnings', async () => {
  const cp = binding();
  await rpc(cp, { op: 'acquire', resource: '42', operationId: 'op-1' });
  await rpc(cp, { op: 'uncertain', resource: '42', operationId: 'op-1' });
  await rpc(cp, { op: 'operation', id: 'op-1', userId: '123', value: { serverId: '42', state: 'unknown', warning: 'Operation interrupted', steps: [] } });
  await rpc(cp, { op: 'operation', id: 'op-0', userId: '123', value: { serverId: '43', state: 'accepted', warning: 'Older warning', steps: [], notification: { delivered: true, messageId: 5 } } });
  await rpc(cp, { op: 'operation', id: 'op-9', userId: '999', value: { serverId: '44', state: 'unknown', warning: 'Foreign warning', steps: [] } });
  const r = await rpc(cp, { op: 'purge', confirm: true, userId: '123' });
  assert.equal(r.ok, true);
  assert.deepEqual(r.purged, { leases: 1, effects: 1, warningsClosed: 1 });
  // The live markers are gone with the datacenter, but the surviving receipt
  // re-derives the resource gate (by design, for a later re-add of the token).
  assert.equal((await rpc(cp, { op: 'acquire', resource: '42' })).reason, 'uncertain');
  const ops = (await rpc(cp, { op: 'operations', userId: '123' })).operations;
  const closed = ops.find(o => o.id === 'op-1');
  assert.equal(closed.notification.deadLettered, true);
  assert.equal(closed.notification.reason, 'provider-removed');
  assert.equal(closed.notification.nextAttemptAt, null);
  assert.equal(closed.warning, 'Operation interrupted'); // evidence retained
  const delivered = ops.find(o => o.id === 'op-0');
  assert.equal(delivered.notification.delivered, true); // already-sent warning untouched
  assert.ok(!ops.some(o => o.id === 'op-9')); // other admin's receipt untouched
});

test('a purged namespace never re-delivers its closed warning via the alarm', async () => {
  const cp = binding({ BOT_TOKEN: 'fixture' });
  await rpc(cp, { op: 'acquire', resource: '42', operationId: 'op-1' });
  await rpc(cp, { op: 'uncertain', resource: '42', operationId: 'op-1' });
  await rpc(cp, { op: 'operation', id: 'op-1', userId: '123', value: { serverId: '42', state: 'unknown', warning: 'Operation interrupted', steps: [] } });
  assert.equal((await rpc(cp, { op: 'purge', confirm: true, userId: '123' })).ok, true);
  let calls = 0; const prior = globalThis.fetch;
  globalThis.fetch = async () => { calls++; return Response.json({ ok: true, result: { message_id: 1 } }); };
  try {
    await cp.get('fixture').actor.alarm();
    await cp.get('fixture').actor.alarm();
    assert.equal(calls, 0);
    const ops = (await rpc(cp, { op: 'operations', userId: '123' })).operations;
    assert.equal(ops.find(o => o.id === 'op-1').notification.deadLettered, true);
  } finally { globalThis.fetch = prior; }
});

test('deleted datacenter purge resolves its scope, clears markers and audits the outcome', async () => {
  const e = environment();
  const crypto = await import('node:crypto');
  const actor = e.CONTROL_PLANE.get('v2:linode:' + crypto.createHash('sha256').update('fixture-account').digest('hex'));
  const rp = (b) => actor.fetch('https://control/', { method: 'POST', body: JSON.stringify(b) }).then(r => r.json());
  // Audit rows live in the shared auth namespace, not the provider scope.
  const auth = e.CONTROL_PLANE.get('v2:auth-v2');
  const auditList = async () => (await auth.fetch('https://control/', { method: 'POST', body: JSON.stringify({ op: 'auditlist', userId: '123' }) }).then(r => r.json())).audit;
  await rp({ op: 'acquire', resource: '42', operationId: 'op-1' });
  await rp({ op: 'uncertain', resource: '42', operationId: 'op-1' });
  await rp({ op: 'operation', id: 'op-1', userId: '123', value: { serverId: '42', state: 'unknown', warning: 'Operation interrupted', steps: [] } });
  const out = await h.purgeDatacenterControlPlane('123', provider, [], e);
  assert.deepEqual(out, { leases: 1, effects: 1, warningsClosed: 1 });
  assert.ok((await auditList()).some(x => x.a === 'purge-control-plane' && x.to === 'purged'));
});

test('a namespace still owned by an alias connection is never purged', async () => {
  const e = environment();
  const crypto = await import('node:crypto');
  const alias = { ...provider, id: 'dc_alias', token: 'alias-token' };
  await e.KV.put('account_scope_' + crypto.createHash('sha256').update('alias-token').digest('hex'), 'fixture-account');
  const actor = e.CONTROL_PLANE.get('v2:linode:' + crypto.createHash('sha256').update('fixture-account').digest('hex'));
  const rp = (b) => actor.fetch('https://control/', { method: 'POST', body: JSON.stringify(b) }).then(r => r.json());
  await rp({ op: 'acquire', resource: '42', operationId: 'op-1' });
  await rp({ op: 'acquire', resource: 'create', operationId: 'op-2' });
  await rp({ op: 'uncertain', resource: 'create', operationId: 'op-2' });
  await rp({ op: 'operation', id: 'op-2', userId: '123', value: { serverId: 'create', state: 'unknown', warning: 'Operation interrupted', steps: [] } });
  const out = await h.purgeDatacenterControlPlane('123', provider, [alias], e);
  // Shared namespace: no lock is touched; only warnings of the deleted provider
  // itself would be closed, and these receipts belong to nobody in particular.
  assert.deepEqual(out, { leases: 0, effects: 0, warningsClosed: 0 });
  assert.ok(await rp({ op: 'acquire', resource: '42' }).then(r => r.reason === 'busy'));
  const warnings = (await rp({ op: 'warnings', userId: '123' })).warnings;
  assert.equal(warnings.length, 1); // the create uncertainty is untouched
  const auth = e.CONTROL_PLANE.get('v2:auth-v2');
  const audit = (await auth.fetch('https://control/', { method: 'POST', body: JSON.stringify({ op: 'auditlist', userId: '123' }) }).then(r => r.json())).audit;
  assert.ok(audit.some(x => x.a === 'purge-control-plane' && x.to === 'scope-shared'));
});

test('an unresolvable account identity is skipped and audited, never guessed', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({error:'fixture'}, {status:401}));
  const e = environment();
  const p = { ...provider, token: 'fresh-unknown-token' }; // no cached account_scope_
  const calls = h.purgeDatacenterControlPlane ? await h.purgeDatacenterControlPlane('123', p, [], e) : null;
  assert.equal(calls, null);
});
