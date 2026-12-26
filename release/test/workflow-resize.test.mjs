// Plan Task 3 — multi-step resize workflow on the web action path (FINDINGS
// row 36). Each provider call already records a receipt step via the shared
// dispatch/pending machinery; these tests pin the workflow shape:
//   running  → stop → resize → start   (restorePower true)
//   stopped  → resize only             (never auto-started)
//   interrupted → the in-flight step becomes unknown, nothing after it runs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker, { __testHooks as h } from '../src/worker.js';
import { environment, context, request, mockNetwork, provider } from './helpers.mjs';

function awsFixture(e, { initialPower = 'running', failModify = false, target = 't3.large' } = {}) {
  const p = { ...provider, type: 'aws', region: 'us-east-1' };
  e.AWS_ACCESS_KEY_ID = 'fixture-aws';
  e.AWS_SECRET_ACCESS_KEY = 'fixture-only';
  let power = initialPower;
  const actions = [];
  const calls = mockNetwork((url, o) => {
    if (String(url).includes('telegram')) return Response.json({ ok: true, result: { message_id: 1 } });
    const act = o.body ? new URLSearchParams(o.body).get('Action') : null;
    actions.push(act);
    if (act === 'DescribeInstances') {
      return new Response(
        `<DescribeInstancesResponse><reservationSet><item><instancesSet><item>` +
        `<instanceId>i-0123456789abcdef0</instanceId><instanceType>${power === 'pending' ? 't3.medium' : (actions.includes('ModifyInstanceAttribute') ? target : 't3.medium')}</instanceType>` +
        `<instanceState><name>${power === 'stopped' ? 'stopped' : 'running'}</name></instanceState>` +
        `</item></instancesSet></item></reservationSet></DescribeInstancesResponse>`,
        { headers: { 'Content-Type': 'text/xml' } });
    }
    if (act === 'StopInstances') { power = 'stopped'; return new Response('<return>true</return>', { headers: { 'Content-Type': 'text/xml' } }); }
    if (act === 'ModifyInstanceAttribute') {
      if (failModify) throw new Error('fixture transport drop mid-workflow');
      return new Response('<return>true</return>', { headers: { 'Content-Type': 'text/xml' } });
    }
    if (act === 'StartInstances') { power = 'running'; return new Response('<return>true</return>', { headers: { 'Content-Type': 'text/xml' } }); }
    throw new Error('unexpected fixture path: ' + act);
  });
  return { p, actions, calls, body: { providerId: p.id, serverId: 'i-0123456789abcdef0', action: 'resize', param: target } };
}

async function seedAws(e, p) {
  await e.KV.put('providers_123', JSON.stringify([p]));
  await e.KV.put('catalog5_aws_' + p.id + '_us-east-1', JSON.stringify({ regions: [{ s: 'us-east-1' }], sizes: [], images: [] }));
}

async function receiptFor(e, id) {
  const actor = [...e.CONTROL_PLANE.actors.values()].find(a => a.data.has('operation:' + id));
  return actor ? actor.data.get('operation:' + id) : null;
}

test('running aws resize becomes stop-resize-start with per-step receipts', async () => {
  const e = environment();
  const { p, actions, body } = awsFixture(e, { initialPower: 'running' });
  await seedAws(e, p);
  const r = await worker.fetch(request('/api/action', body, 'admin', { 'Idempotency-Key': 'wf-resize-run1' }), e, context);
  const d = await r.json();
  assert.equal(r.status, 202, JSON.stringify(d));
  const mutating = actions.filter(a => a !== 'DescribeInstances');
  assert.deepEqual(mutating, ['StopInstances', 'ModifyInstanceAttribute', 'StartInstances']);
  const rec = await receiptFor(e, 'wf-resize-run1');
  assert.equal(rec.workflow, 'resize');
  assert.equal(rec.plan, 't3.large');
  assert.equal(rec.restorePower, true);
  assert.deepEqual(rec.plannedSteps, ['stop', 'resize', 'start']);
  assert.equal(rec.steps.length, 3, 'one receipt step per provider mutation');
});

test('already-stopped server resizes without ever starting', async () => {
  const e = environment();
  const { p, actions, body } = awsFixture(e, { initialPower: 'stopped' });
  await seedAws(e, p);
  const r = await worker.fetch(request('/api/action', body, 'admin', { 'Idempotency-Key': 'wf-resize-off1' }), e, context);
  const d = await r.json();
  assert.equal(r.status, 202, JSON.stringify(d));
  const mutating = actions.filter(a => a !== 'DescribeInstances');
  assert.deepEqual(mutating, ['ModifyInstanceAttribute'], 'a stopped server must never be auto-started');
  const rec = await receiptFor(e, 'wf-resize-off1');
  assert.equal(rec.restorePower, false);
  assert.deepEqual(rec.plannedSteps, ['resize']);
});

test('bot resize records workflow metadata for the resume pass', async () => {
  const e = environment();
  const p = { ...provider, type: 'do', name: 'Do' };
  await e.KV.put('providers_123', JSON.stringify([p]));
  await e.KV.put('catalog5_do_' + p.id, JSON.stringify({ regions: [{ s: 'fra1' }], sizes: [{ s: 's-1vcpu-1gb', p: 5 }], images: [{ s: 'ubuntu-24-04' }] }));
  mockNetwork((url, o) => {
    if (String(url).includes('telegram')) return Response.json({ ok: true, result: { message_id: 1 } });
    if (o.method === 'GET') return Response.json({ droplet: { id: 7, name: 'web-01', status: 'off', size_slug: 's-1vcpu-1gb', region: { slug: 'fra1' } } });
    return Response.json({ action: { id: 100, status: 'completed' } });
  });
  let ran = false;
  await h.runWithLock('123', p.id + ':7', e, async () => { ran = true; await h.executeAction('123', 0, 0, p, 'resize', '7', 's-1vcpu-1gb', e); });
  assert.equal(ran, true);
  const rec = [...e.CONTROL_PLANE.actors.values()].flatMap(a => [...a.data.values()]).find(r => r && r.workflow === 'resize');
  assert.ok(rec, 'the bot receipt carries workflow metadata for the resume pass');
  assert.equal(rec.plan, 's-1vcpu-1gb');
  assert.deepEqual(rec.plannedSteps, ['resize']);
  assert.equal(rec.restorePower, false);
});

test('interrupted workflow marks the in-flight step unknown', async () => {
  const e = environment();
  const { p, actions, body } = awsFixture(e, { initialPower: 'running', failModify: true });
  await seedAws(e, p);
  const r = await worker.fetch(request('/api/action', body, 'admin', { 'Idempotency-Key': 'wf-resize-int1' }), e, context);
  const mutating = actions.filter(a => a !== 'DescribeInstances');
  assert.ok(!mutating.includes('StartInstances'), 'nothing may run after the interrupted step');
  const rec = await receiptFor(e, 'wf-resize-int1');
  assert.equal(rec.state, 'unknown', 'an interrupted in-flight step is unknown, never success');
  assert.equal(rec.steps[1].state, 'unknown', 'the resize step itself is the unknown one');
  assert.equal(rec.steps[0].state, 'accepted', 'the completed stop keeps its accepted receipt');
});
