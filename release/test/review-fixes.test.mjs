import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import worker, {__testHooks as h} from '../src/worker.js';
import {binding, environment, context, request, mockNetwork, provider as p} from './helpers.mjs';
import {currentSourceSha256, predeployGate} from '../scripts/deploy.mjs';
import {projectRoot, sourcePaths} from '../scripts/release-manifest.mjs';

const rpc = (actor, b) => actor.fetch('https://control/', {method: 'POST', body: JSON.stringify(b)}).then(r => r.json());
const scopeActor = (e, account = 'fixture-account') => e.CONTROL_PLANE.get('v2:linode:' + createHash('sha256').update(account).digest('hex'));
const linodeOk = () => mockNetwork((url, o) => {
  if (url.includes('telegram')) return Response.json({ok: true, result: {message_id: 1}});
  if (o.method === 'GET') return Response.json({id: 42, label: 'Audit', status: 'running', type: 'g6-nanode-1', region: 'us-east'});
  return Response.json({});
});
const auditRows = async e => (await rpc(e.CONTROL_PLANE.get('v2:auth-v2'), {op: 'auditlist', userId: '123'})).audit || [];

// ---------- false lock after a successful single-request action ----------

test('a successful single-request web action never becomes a lock or an alert after recover', async () => {
  for (const action of ['reboot', 'shutdown', 'poweron']) {
    const e = environment(); await e.KV.put('providers_123', JSON.stringify([p])); linodeOk();
    const key = 'settle-' + action + '-1';
    const res = await worker.fetch(request('/api/action', {providerId: p.id, serverId: '42', action}, 'admin', {'Idempotency-Key': key}), e, context);
    assert.equal(res.status, 202, action);
    const a = scopeActor(e);
    await rpc(a, {op: 'recover'});
    const op = (await rpc(a, {op: 'operation', id: key, userId: '123'})).operation;
    assert.equal(op.state, 'accepted', action);
    assert.equal(op.warning, null, action + ': warning settled');
    assert.equal((await rpc(a, {op: 'uncertainty', resource: '42'})).uncertain, null, action + ': no effect marker');
    assert.equal((await rpc(a, {op: 'acquire', resource: '42'})).ok, true, action + ': server stays unlocked');
    assert.equal((await rpc(a, {op: 'warnings', userId: '123'})).warnings.length, 0, action + ': nothing left for the alarm to send');
  }
});

test('bot path: settle clears a single-request action but a multi-step workflow still locks after recover', async () => {
  const e = environment(); await e.KV.put('providers_123', JSON.stringify([p])); linodeOk();
  const a = scopeActor(e);
  const run = (resource, action) => h.runWithLock('123', p.id + ':' + resource, e, async () => {
    await h.apiRequest(p, `/linode/instances/${resource}/reboot`, 'POST', {}, e);
    await h.settleAccepted('123', p.id, action, e);
  });
  assert.equal(await run('42', 'reboot'), true);
  assert.equal(await run('43', 'resize'), true);
  await rpc(a, {op: 'recover'});
  assert.equal((await rpc(a, {op: 'acquire', resource: '42'})).ok, true, 'reboot leaves no lock');
  assert.equal((await rpc(a, {op: 'acquire', resource: '43'})).reason, 'uncertain', 'resize keeps its verify-then-ack protection');
});

test('settle refuses anything that is not a fully accepted receipt held under the live lease', async () => {
  const a = binding().get('multi');
  const l = await rpc(a, {op: 'acquire', resource: '42', operationId: 'resize-1'});
  await rpc(a, {op: 'dispatch', resource: '42', token: l.token, step: {action: 'shutdown'}});
  await rpc(a, {op: 'pending', resource: '42', token: l.token, receipt: {kind: 'do-action', id: 1}});
  await rpc(a, {op: 'dispatch', resource: '42', token: l.token, step: {action: 'resize'}});
  assert.equal((await rpc(a, {op: 'settle', resource: '42', token: l.token})).ok, false, 'a step in flight cannot be settled');
  await rpc(a, {op: 'pending', resource: '42', token: l.token, rejected: true});
  assert.equal((await rpc(a, {op: 'settle', resource: '42', token: l.token})).settled, false, 'a failed step keeps the warning');
  assert.equal((await rpc(a, {op: 'settle', resource: '42', token: 'forged'})).ok, false, 'a foreign token cannot settle');
  await rpc(a, {op: 'release', resource: '42', token: l.token});
  assert.match((await rpc(a, {op: 'operation', id: 'resize-1'})).operation.warning, /تأیید نشده.*خاموش/);
});

// ---------- purge alias check ----------

test('purge counts an unresolvable remaining identity as shared: locks stay, only the deleted provider warnings close', async () => {
  const e = environment();
  const alias = {...p, id: 'dc_alias', token: 'alias-token'}; // no cached scope and the identity probe fails
  mockNetwork(() => Response.json({errors: [{reason: 'Invalid Token'}]}, {status: 401}));
  const a = scopeActor(e);
  await rpc(a, {op: 'acquire', resource: '42', operationId: 'live-op'});
  await rpc(a, {op: 'uncertain', resource: '42', operationId: 'live-op'});
  await rpc(a, {op: 'operation', id: 'live-op', userId: '123', value: {providerId: 'dc_alias', serverId: '42', state: 'unknown', warning: 'Operation interrupted', steps: []}});
  await rpc(a, {op: 'operation', id: 'dead-op', userId: '123', value: {providerId: p.id, serverId: '7', state: 'unknown', warning: 'Operation interrupted', steps: []}});
  const out = await h.purgeDatacenterControlPlane('123', p, [alias], e);
  assert.deepEqual(out, {leases: 0, effects: 0, warningsClosed: 1});
  assert.equal((await rpc(a, {op: 'acquire', resource: '42'})).reason, 'uncertain', 'the live connection keeps its lock');
  const w = Object.fromEntries((await rpc(a, {op: 'warnings', userId: '123'})).warnings.map(x => [x.id, x.notification.deadLettered]));
  assert.deepEqual(w, {'live-op': false, 'dead-op': true});
  assert.ok((await auditRows(e)).some(x => x.a === 'purge-control-plane' && x.to === 'scope-shared'));
});

test('a remaining AWS datacenter no longer blocks purging a deleted Linode namespace', async () => {
  const e = environment();
  const aws = {id: 'dc_aws1', type: 'aws', name: 'AWS', region: 'us-east-1', awsKeyId: 'AKIAFIXTURE0000000000', awsSecretPlain: 'fixture-secret'};
  const a = scopeActor(e);
  await rpc(a, {op: 'acquire', resource: '42', operationId: 'op-1'});
  await rpc(a, {op: 'uncertain', resource: '42', operationId: 'op-1'});
  const out = await h.purgeDatacenterControlPlane('123', p, [aws], e);
  assert.deepEqual(out, {leases: 1, effects: 1, warningsClosed: 0});
});

test('purge warningsOnly requires the provider it closes warnings for', async () => {
  const a = binding().get('wo');
  assert.equal((await rpc(a, {op: 'purge', confirm: true, warningsOnly: true, userId: '123'})).reason, 'provider-required');
});

// ---------- /ack audit ----------

test('a numbered /ack that does not match is never written to the audit trail', async () => {
  const e = environment(); await e.KV.put('providers_123', JSON.stringify([p])); linodeOk();
  await h.storeWarningsList('123', [{providerId: p.id, providerName: 'Audit', serverId: '42', operationId: 'no-such-op'}], e);
  const r = await h.ackByIndex('123', '1', e);
  assert.equal(r.ok, false);
  assert.ok(!(await auditRows(e)).some(x => x.a === 'acknowledge'), 'failed ack leaves no acknowledge row');
});

// ---------- dashboard escaping and truncation ----------

const dashboardPayload = async (e, servers) => {
  const calls = mockNetwork(url => {
    if (url.includes('telegram')) return Response.json({ok: true, result: {message_id: 7}});
    if (url.includes('linode/instances')) return Response.json({data: servers, pages: 1});
    if (url.includes('/account')) return Response.json({balance: '0', balance_uninvoiced: '1.00'});
    return Response.json({ok: false}, {status: 403});
  });
  await h.showDashboard('999', 7, '123', e);
  return JSON.parse(calls.filter(c => String(c.url).includes('editMessageText')).at(-1).body);
};

test('offline server names with HTML characters are escaped in the attention list too', async () => {
  const e = environment(); await e.KV.put('providers_123', JSON.stringify([p]));
  const payload = await dashboardPayload(e, [{id: 2, label: 'db<&>1', status: 'offline'}]);
  assert.equal(payload.parse_mode, 'HTML');
  assert.ok(!payload.text.includes('db<&>1'), 'raw name never reaches Telegram HTML');
  assert.equal(payload.text.split('db&lt;&amp;&gt;1').length - 1, 2, 'card and attention list both show the escaped name');
});

test('a long dashboard is cut at a line break, so every tag stays closed', async () => {
  const many = Array.from({length: 40}, (_, i) => ({...p, id: 'dc_l' + i, name: 'Linode-datacenter-number-' + i}));
  const e = environment(); await e.KV.put('providers_123', JSON.stringify(many));
  const payload = await dashboardPayload(e, [{id: 1, label: 'web-1', status: 'running'}, {id: 2, label: 'db-1', status: 'offline'}]);
  assert.match(payload.text, /\n…/, 'the text was truncated');
  for (const tag of ['b', 'i', 'code']) assert.equal(payload.text.split('<' + tag + '>').length, payload.text.split('</' + tag + '>').length, tag + ' tags balanced');
});

// ---------- deploy source-drift ----------

test('deploy gate hashes the tree itself, so an edit after the build is caught', async () => {
  const root = await fs.mkdtemp(path.join(tmpdir(), 'madar-drift-'));
  try {
    for (const rel of await sourcePaths()) {
      await fs.mkdir(path.dirname(path.join(root, rel)), {recursive: true});
      await fs.copyFile(path.join(projectRoot, rel), path.join(root, rel));
    }
    const built = await currentSourceSha256(root);
    await fs.appendFile(path.join(root, 'release/src/worker.js'), '\n// drift after build\n');
    const now = await currentSourceSha256(root);
    assert.notEqual(now, built);
    const gate = predeployGate({statusLines: [], checkExit: 0, buildInfo: {schemaVersion: 2, sourceSha256: built, workerSha256: 'w'}, sourceSha256: now, workerSha256: 'w', commit: 'abc'});
    assert.ok(gate.reasons.some(r => r.startsWith('source-drift')), 'drift is reported');
  } finally { await fs.rm(root, {recursive: true, force: true}); }
});
