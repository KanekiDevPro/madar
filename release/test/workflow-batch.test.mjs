// Plan Task 5 — member-level batch retry (FINDINGS row 37). The create
// response marks which members are safe to re-attempt (definitive failures and
// never-dispatched members only); `retryOf` re-provisions exactly those with a
// fresh idempotency key, and a single unknown member refuses the whole retry.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/worker.js';
import { environment, context, request, mockCreateNetwork, provider } from './helpers.mjs';

const body = { providerType: 'linode', name: 'mem', region: 'us-east', size: 'g6-nanode-1', image: 'linode/ubuntu24.04', password: 'FixturePass1234', count: 3 };

function fixture(e) {
  const p = { ...provider, type: 'linode', name: 'Lin' };
  let n = 0;
  const posts = [];
  mockCreateNetwork((url, o) => {
    if (String(url).includes('telegram')) return Response.json({ ok: true, result: { message_id: 1 } });
    if (o.method === 'POST' && String(url).includes('/linode/instances')) {
      n++;
      const label = JSON.parse(o.body).label;
      posts.push(label);
      if (n === 1) return Response.json({ id: 11, label, ipv4: ['192.0.2.11'] });
      if (n === 2) return Response.json({ errors: [{ reason: 'label unavailable' }] }, { status: 400 });
      return Response.json({ error: 'fixture upstream 503' }, { status: 503 }); // unknown
    }
    return Response.json({}); // catalog/region probes stay inert
  });
  return { p, posts };
}

async function seed(e, p) {
  await e.KV.put('providers_123', JSON.stringify([p]));
  await e.KV.put('catalog5_linode_' + p.id, JSON.stringify({ regions: [{ s: 'us-east' }], sizes: [{ s: 'g6-nanode-1', p: 5 }], images: [{ s: 'linode/ubuntu24.04' }] }));
}

async function origReceipt(e, id) {
  const actor = [...e.CONTROL_PLANE.actors.values()].find(a => a.data.has('operation:' + id));
  return actor ? actor.data.get('operation:' + id) : null;
}

test('definitively failed member is retryable and unknown member is not', async () => {
  const e = environment();
  const { p, posts } = fixture(e);
  await seed(e, p);
  const r = await worker.fetch(request('/api/create-server', body, 'admin', { 'Idempotency-Key': 'batch-orig-0001' }), e, context);
  const d = await r.json();
  assert.equal(d.count, 1, 'the first member provisions');
  assert.equal(d.retryable.length, 1, 'exactly the definitive failure is retryable');
  assert.equal(d.retryable[0], posts[1], 'the retryable name is the failed member\'s name');
  const unknownMember = d.failed.find(f => f.unknown === true);
  assert.ok(unknownMember, 'the 5xx member is unknown');
  assert.ok(!d.retryable.includes(unknownMember.name), 'an unknown member is never retryable');
  const rec = await origReceipt(e, 'batch-orig-0001');
  assert.deepEqual(rec.members.map(m => m.state), ['created', 'failed', 'unknown']);
});

test('retry reuses create path with a fresh idempotency key and one effect per member', async () => {
  const e = environment();
  // A batch with only definitive outcomes: member 2 fails with a 400 and is
  // therefore safe to re-attempt.
  const p = { ...provider, type: 'linode', name: 'Lin' };
  let calls = 0;
  const posts = [];
  mockCreateNetwork((url, o) => {
    if (String(url).includes('telegram')) return Response.json({ ok: true, result: { message_id: 1 } });
    if (o.method === 'POST' && String(url).includes('/linode/instances')) {
      calls++;
      const label = JSON.parse(o.body).label;
      posts.push(label);
      if (calls === 2) return Response.json({ errors: [{ reason: 'label unavailable' }] }, { status: 400 });
      return Response.json({ id: 11, label, ipv4: ['192.0.2.11'] });
    }
    return Response.json({});
  });
  await seed(e, p);
  const first = await (await worker.fetch(request('/api/create-server', { ...body, count: 2 }, 'admin', { 'Idempotency-Key': 'batch-orig-0002' }), e, context)).json();
  assert.equal(first.retryable.length, 1);
  const retryName = first.retryable[0];
  const postsBefore = posts.length;
  const r = await worker.fetch(request('/api/create-server', { ...body, count: 2, retryOf: 'batch-orig-0002' }, 'admin', { 'Idempotency-Key': 'batch-retry-0002' }), e, context);
  const d = await r.json();
  assert.equal(r.status, 202, JSON.stringify(d));
  assert.equal(d.count, 1);
  const retryPosts = posts.slice(postsBefore);
  assert.deepEqual(retryPosts, [retryName], 'exactly one provider call per retryable member');
  assert.equal(d.operationId, 'batch-retry-0002', 'the retry runs under its own fresh idempotency key');
});

test('retry refuses when any member is unknown', async () => {
  const e = environment();
  const { p, posts } = fixture(e);
  await seed(e, p);
  await worker.fetch(request('/api/create-server', body, 'admin', { 'Idempotency-Key': 'batch-orig-0003' }), e, context);
  const postsBefore = posts.length;
  const r = await worker.fetch(request('/api/create-server', { ...body, retryOf: 'batch-orig-0003' }, 'admin', { 'Idempotency-Key': 'batch-retry-0003' }), e, context);
  assert.equal(r.status, 409, 'an unknown member refuses the retry');
  assert.equal(posts.length, postsBefore, 'nothing is provisioned on refusal');
});
