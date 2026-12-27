// Plan Task 4 — evidence-gated auto-resume of interrupted resize workflows
// (FINDINGS rows 02/36). Safety contract under test: continuation happens only
// over step outcomes the provider itself confirms via read-only reads;
// anything ambiguous holds with its warning; a stopped-before workflow never
// gets a start step; the cron pass is bounded.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import worker, { __testHooks as h } from '../src/worker.js';
import { environment, context, mockNetwork, provider, request } from './helpers.mjs';

const SID = 'i-0123456789abcdef0';
// Mirrors providerScope for an AWS provider whose keys come from env: the
// control-plane actor is named 'v2:aws:<sha256(AWS_ACCESS_KEY_ID)>'.
const ACTOR = 'v2:aws:' + createHash('sha256').update('fixture-aws').digest('hex');
const okXml = () => new Response('<return>true</return>', { headers: { 'Content-Type': 'text/xml' } });
const describeXml = (power, instanceType) => new Response(
  `<DescribeInstancesResponse><reservationSet><item><instancesSet><item>` +
  `<instanceId>${SID}</instanceId><instanceType>${instanceType}</instanceType>` +
  `<instanceState><name>${power}</name></instanceState>` +
  `</item></instancesSet></item></reservationSet></DescribeInstancesResponse>`,
  { headers: { 'Content-Type': 'text/xml' } });

async function setup({ power, instanceType, receiptSteps, plannedSteps, state, restorePower = true, effect = true, id = 'wf-resume-1' }) {
  const e = environment();
  const p = { ...provider, type: 'aws', region: 'us-east-1' };
  e.AWS_ACCESS_KEY_ID = 'fixture-aws';
  e.AWS_SECRET_ACCESS_KEY = 'fixture-only';
  await e.KV.put('providers_123', JSON.stringify([p]));
  await e.KV.put('catalog5_aws_' + p.id + '_us-east-1', JSON.stringify({ regions: [{ s: 'us-east-1' }], sizes: [], images: [] }));
  const actor = e.CONTROL_PLANE.get(ACTOR);
  actor.data.set('operation:' + id, {
    id, userId: '123', providerId: p.id, serverId: SID,
    action: 'resize', param: 't3.large', workflow: 'resize', plan: 't3.large',
    restorePower, plannedSteps, state, warning: 'Operation interrupted or completion unverified', reviewed: false,
    steps: receiptSteps, dispatchedAt: new Date().toISOString(),
  });
  if (effect) actor.data.set('effect:' + SID, { kind: 'uncertain', at: Date.now(), operationId: id });
  const actions = [];
  let live = power;
  mockNetwork((url, o) => {
    if (String(url).includes('telegram')) return Response.json({ ok: true, result: { message_id: 1 } });
    const act = o.body ? new URLSearchParams(o.body).get('Action') : null;
    actions.push(act);
    if (act === 'DescribeInstances') return describeXml(live, instanceType);
    if (act === 'StartInstances') { live = 'running'; return okXml(); }
    if (act === 'StopInstances') { live = 'stopped'; return okXml(); }
    if (act === 'ModifyInstanceAttribute') return okXml();
    throw new Error('unexpected fixture path: ' + act);
  });
  return { e, p, actions, actor };
}

const doneRec = (actor, id = 'wf-resume-1') => structuredClone(actor.data.get('operation:' + id));

for (const mode of ['create', 'replace']) test('restore in ' + mode + ' mode never schedules a resize', async () => {
  const { e, actions, actor } = await setup({
    power: 'stopped', instanceType: 't3.large', state: 'unknown', effect: false,
    receiptSteps: [{ action: 'StopInstances', state: 'accepted' }, { action: 'ModifyInstanceAttribute', state: 'unknown' }],
    plannedSteps: ['stop', 'resize', 'start'],
  });
  const post = async body => (await actor.fetch('https://control/', {
    method: 'POST', body: JSON.stringify({ userId: '123', resource: SID, ...body }),
  })).json();
  const saved = doneRec(actor), key = 'operation:' + saved.id;
  saved.reconciliation = { checkedAt: '2020-01-01T00:00:00Z', outcome: 'succeeded', evidence: { kind: 'aws-instance' } };
  const previous = mode === 'create' ? undefined : { ...saved, state: 'failed', reviewed: true };
  if (previous) actor.data.set(key, previous);
  else actor.data.delete(key);
  const restore = { op: 'restore', entries: [[key, saved]], mode };
  assert.equal((await post(restore)).created, 1);
  assert.deepEqual(doneRec(actor), previous);
  assert.equal((await post({ ...restore, apply: true })).created, 1);
  await h.resumeWorkflows(e);
  assert.deepEqual(actions, [], 'an imported receipt must not initiate any provider call');
  assert.equal(doneRec(actor).reviewed, false);
  assert.equal((await post({ op: 'acquire' })).reason, 'uncertain');
  const stale = await post({ op: 'reconcile', id: saved.id, resume: true, outcome: 'succeeded' });
  assert.equal(stale.ok, false, 'a resume begun before restore cannot release the hold');
  assert.equal((await post({ op: 'acquire' })).reason, 'uncertain');
  const exported = await post({ op: 'backup', prefix: 'operation:' });
  assert.deepEqual(exported.entries, [[key, saved]], 'the local hold does not change the portable receipt');
  const overwrite = await post({ op: 'restore', entries: [[key, { ...saved, reviewed: true }]], mode: 'replace', apply: true });
  assert.deepEqual(overwrite.conflicts, [key], 'another restore cannot clear a pending warning');
  const ack = { op: 'ack', operationId: saved.id, providerId: saved.providerId, requireReconciled: true };
  assert.equal((await post(ack)).reason, 'reconciliation-required', 'imported evidence cannot authorize acknowledgement');
  assert.equal((await post({ op: 'reconcile', id: saved.id, outcome: 'succeeded', evidence: { kind: 'aws-instance' } })).ok, true);
  assert.equal((await post(ack)).ok, true);
  await h.resumeWorkflows(e);
  assert.deepEqual(actions, [], 'acknowledging does not dispatch a command');
});

for (const state of ['dispatching', 'accepted', 'unknown']) test('panel can inspect and acknowledge restored ' + state + ' resize without attempting a mutation', async () => {
  const { e, p, actions, actor } = await setup({
    power: 'stopped', instanceType: 't3.large', state, effect: false,
    receiptSteps: [{ action: 'StopInstances', state: 'accepted' }, { action: 'ModifyInstanceAttribute', state }],
    plannedSteps: ['stop', 'resize', 'start'],
  });
  const receipt = doneRec(actor), key = 'operation:' + receipt.id;
  receipt.reconciliation = { outcome: 'succeeded', checkedAt: '2020-01-01T00:00:00Z', evidence: { kind: 'aws-instance' } };
  actor.data.delete(key);
  const restored = await actor.fetch('https://control/', {
    method: 'POST', body: JSON.stringify({ op: 'restore', entries: [[key, receipt]], apply: true }),
  });
  assert.equal((await restored.json()).created, 1);
  const exported = await actor.fetch('https://control/', {
    method: 'POST', body: JSON.stringify({ op: 'backup', prefix: 'operation:' }),
  });
  assert.deepEqual((await exported.json()).entries, [[key, receipt]]);
  const api = (path, data = null) => worker.fetch(request(path, data, 'admin'), e, context);
  const ack = () => api('/api/operation/ack', { providerId: p.id, operationId: receipt.id, serverId: SID });
  const list = await (await api('/api/operation')).json();
  const row = list.operations.find(r => r.id === receipt.id);
  assert.equal(row.state, 'unknown');
  assert.equal(row.reconciliation.reviewReady, false);
  assert.equal((await (await ack()).json()).reason, 'reconciliation-required');
  const inspect = await api('/api/operation?providerId=' + p.id + '&id=' + receipt.id);
  assert.equal((await inspect.json()).operation.reconciliation.reviewReady, true);
  await h.resumeWorkflows(e);
  actor.data.set('lease:' + SID, { operationId: 'active', until: Date.now() + 60000 });
  assert.equal((await ack()).status, 409);
  actor.data.delete('lease:' + SID);
  actor.data.set('effect:' + SID, { kind: 'uncertain', operationId: 'other' });
  assert.equal((await ack()).status, 409);
  assert.equal(actor.data.get('effect:' + SID).operationId, 'other');
  actor.data.delete('effect:' + SID);
  assert.equal((await ack()).status, 200);
  assert.equal((await ack()).status, 409);
  assert.equal(doneRec(actor).reviewed, true);
  assert.equal(actor.data.has('effect:' + SID), false);
  await h.resumeWorkflows(e);
  assert.deepEqual(actions, ['DescribeInstances']);
});

test('resume continues a verified interrupted workflow to completion', async () => {
  // Interrupted mid-resize: the provider has the new type (the mutation did
  // land) but the reply was lost — a classic unknown with direct evidence.
  const { e, actions, actor } = await setup({
    power: 'stopped', instanceType: 't3.large',
    receiptSteps: [{ action: 'StopInstances', state: 'accepted' }, { action: 'ModifyInstanceAttribute', state: 'unknown' }],
    plannedSteps: ['stop', 'resize', 'start'], state: 'unknown',
  });
  await h.resumeWorkflows(e);
  assert.ok(actions.includes('StartInstances'), 'the verified workflow must continue to its final step');
  let rec = doneRec(actor);
  assert.equal(rec.steps.length, 3, 'the start step completed the receipt');
  assert.equal(rec.steps[1].verifiedBy, 'read-only-evidence', 'the unknown step is resolved by direct evidence');
  // Second pass: every step is now accepted and observable — the workflow
  // closes out (warning cleared, reviewed with evidence).
  await h.resumeWorkflows(e);
  rec = doneRec(actor);
  assert.equal(rec.reviewed, true);
  assert.equal(rec.reviewedBy, 'evidence-resume');
  assert.equal(rec.warning, null, 'verified completion closes the warning');
  assert.equal(rec.reconciliation.outcome, 'succeeded');
});

test('resume holds and warns on contradictory evidence', async () => {
  // The stop step claims accepted but the instance runs: never force onward.
  const { e, actions, actor } = await setup({
    power: 'running', instanceType: 't3.medium',
    receiptSteps: [{ action: 'StopInstances', state: 'accepted' }],
    plannedSteps: ['stop', 'resize', 'start'], state: 'unknown',
  });
  await h.resumeWorkflows(e);
  assert.ok(!actions.some(a => a !== 'DescribeInstances'), 'contradictory evidence must hold the workflow');
  const rec = doneRec(actor);
  assert.ok(!rec.reviewed, 'a held workflow stays unreviewed');
  assert.ok(rec.warning, 'the warning stays for the operator');
});

test('resume never touches unknown steps', async () => {
  const { e, actions, actor } = await setup({
    power: 'running', instanceType: 't3.medium',
    receiptSteps: [{ action: 'StopInstances', state: 'unknown' }],
    plannedSteps: ['stop', 'resize', 'start'], state: 'unknown',
  });
  await h.resumeWorkflows(e);
  assert.ok(!actions.some(a => a !== 'DescribeInstances'), 'an unknown step blocks every later mutation');
  const rec = doneRec(actor);
  assert.ok(!rec.reviewed);
});

test('resume skips resources whose original state was stopped', async () => {
  // A stopped-before workflow plans no start: even fully verified it must
  // only close out — the server stays off.
  const { e, actions, actor } = await setup({
    power: 'stopped', instanceType: 't3.large', restorePower: false,
    receiptSteps: [{ action: 'ModifyInstanceAttribute', state: 'unknown' }],
    plannedSteps: ['resize'], state: 'unknown',
  });
  await h.resumeWorkflows(e);
  assert.ok(!actions.includes('StartInstances'), 'a never-started server must not be auto-started');
  const rec = doneRec(actor);
  assert.equal(rec.reviewed, true);
  assert.equal(rec.warning, null, 'fully verified completion closes the warning');
  assert.equal(rec.reconciliation.outcome, 'succeeded');
});

test('cron resume pass is bounded and single-flight', async () => {
  const { e, actor, p } = await setup({
    power: 'stopped', instanceType: 't3.large', restorePower: false,
    receiptSteps: [{ action: 'ModifyInstanceAttribute', state: 'unknown' }],
    plannedSteps: ['resize'], state: 'unknown',
  });
  for (let i = 1; i < 205; i++) {
    const rec = doneRec(actor);
    rec.id = 'wf-b-' + String(i).padStart(4, '0');
    rec.steps = [{ action: 'ModifyInstanceAttribute', state: 'unknown' }];
    actor.data.set('operation:' + rec.id, rec);
  }
  await h.resumeWorkflows(e);
  let reviewed = 0;
  for (const [k, v] of actor.data) if (k.startsWith('operation:') && v.reviewed) reviewed++;
  assert.equal(reviewed, 200, 'the pass reaches the whole listing window (200 newest), bounded only by that window and the time budget');
  // Single-flight: a cron tick while the lock is held skips instead of racing.
  // (cronlock lives in the auth-scope actor, exactly like the real controlCall.)
  const authActor = e.CONTROL_PLANE.get('v2:auth-v2');
  const lock = await authActor.fetch('https://control/', { method: 'POST', body: JSON.stringify({ op: 'cronlock', ttlMs: 60000 }) }).then(r => r.json());
  assert.equal(lock.ok, true);
  const tick = await h.runCronTick(e);
  assert.equal(tick.skipped, true, 'the cron tick must skip while a run holds the lock');
});
