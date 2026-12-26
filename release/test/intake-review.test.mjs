// Plan Task 6 — panel review for interrupted bot intake (FINDINGS row 02).
// The intake ledger already records interrupted Telegram updates; these tests
// pin the review surface: an admin-only list that shows stale `processing`
// rows, and a close action that finishes a row with an audit entry. A viewer
// can do neither.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/worker.js';
import { environment, context, request } from './helpers.mjs';

function seedIntake(e, { id = '9001', status = 'processing', receivedAt = Date.now() - 600000 } = {}) {
  const actor = e.CONTROL_PLANE.get('v2:auth-v2');
  actor.data.set('intake:' + id, { id, kind: 'message', userId: '123', receivedAt, status });
  return actor;
}

test('intake list is admin-only and shows stale processing rows', async () => {
  const e = environment();
  const actor = seedIntake(e, { id: '9001', status: 'processing', receivedAt: Date.now() - 600000 });
  seedIntake(e, { id: '9002', status: 'done' });
  const r = await worker.fetch(request('/api/intake', null, 'admin'), e, context);
  assert.equal(r.status, 200);
  const d = await r.json();
  assert.ok(Array.isArray(d.intakes) && d.intakes.length === 2, 'both rows are listed');
  const stale = d.intakes.find(i => i.id === '9001');
  assert.equal(stale.status, 'processing');
  assert.ok(stale.receivedAt <= Date.now() - 300000, 'the row is visibly stale');
  assert.ok(actor.data.has('intake:9002'));
});

test('close marks a stale intake done with audit', async () => {
  const e = environment();
  seedIntake(e, { id: '9003', status: 'processing' });
  const r = await worker.fetch(request('/api/intake/close', { id: '9003' }, 'admin'), e, context);
  assert.equal(r.status, 200);
  const actor = e.CONTROL_PLANE.get('v2:auth-v2');
  assert.equal(actor.data.get('intake:9003').status, 'done', 'the row is finished');
  const audit = await (await worker.fetch(request('/api/audit', null, 'admin'), e, context)).json();
  assert.ok(audit.audit.some(a => a.a === 'intake-close' && a.id === '9003'), 'the close is audited');
});

test('viewer cannot list or close', async () => {
  const e = environment();
  seedIntake(e, { id: '9004', status: 'processing' });
  const list = await worker.fetch(request('/api/intake', null, 'viewer'), e, context);
  assert.equal(list.status, 403);
  const close = await worker.fetch(request('/api/intake/close', { id: '9004' }, 'viewer'), e, context);
  assert.equal(close.status, 403);
  const actor = e.CONTROL_PLANE.get('v2:auth-v2');
  assert.equal(actor.data.get('intake:9004').status, 'processing', 'a viewer changes nothing');
});

test('an unavailable intake ledger returns 503 for both reading and closing', async () => {
  const e = environment();
  const actor = seedIntake(e);
  const fetch = actor.fetch;
  actor.fetch = (url, options) => {
    const {op} = JSON.parse(options.body);
    return ['intakelist', 'intakeclose'].includes(op)
      ? Promise.resolve(Response.json({ok:false}, {status:503}))
      : fetch(url, options);
  };
  const list = await worker.fetch(request('/api/intake'), e, context);
  assert.equal(list.status, 503);
  assert.equal((await list.json()).code, 'INTAKE_UNAVAILABLE');
  const close = await worker.fetch(request('/api/intake/close', {id:'9001'}), e, context);
  assert.equal(close.status, 503);
  assert.equal(actor.data.get('intake:9001').status, 'processing');
});

test('retrying a close after success leaves exactly one audit entry', async () => {
  const e = environment();
  seedIntake(e, {id:'9005'});
  for (let n=0;n<2;n++) {
    const response=await worker.fetch(request('/api/intake/close',{id:'9005'}),e,context);
    assert.equal(response.status,200);
  }
  const {audit}=await worker.fetch(request('/api/audit'),e,context).then(r=>r.json());
  assert.equal(audit.filter(row=>row.a==='intake-close'&&row.id==='9005').length,1);
});
