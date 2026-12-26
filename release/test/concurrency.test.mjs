// Bug-hunt campaign 2026-11 — Task 9 — concurrency and race pins.
// Named per the campaign plan. Two plan scenarios are pinned elsewhere and
// are referenced here rather than duplicated:
//   test_revoke_mid_request_no_identity_switch → test/regression-auth.test.mjs
//   test_monitoring_double_absence_single_alert → test/reliability.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/worker.js';
import { environment, context, request, mockNetwork, provider, binding } from './helpers.mjs';

test('test_kv_outage_mid_read_typed_failure: a storage failure mid-inventory is explicit partial, never clean complete', async () => {
  const e = environment();
  await e.KV.put('providers_123', JSON.stringify([{ ...provider, type: 'do' }]));
  await e.KV.put('catalog5_do_' + provider.id, JSON.stringify({ regions: [{ s: 'fra1' }], sizes: [{ s: 'basic', p: 6, ph: .01 }], images: [] }));
  const orig = e.KV.get.bind(e.KV);
  let reads = 0;
  e.KV.get = async k => { if (++reads > 1) throw new Error('mid-read outage'); return orig(k); };
  mockNetwork(() => Response.json({ droplets: [{ id: 42, name: 'srv', status: 'active', region: { slug: 'fra1' }, size: { price_monthly: 6, price_hourly: .01 } }], meta: { total: 1 } }));
  const r = await worker.fetch(request('/api/servers'), e, context);
  const d = await r.json();
  assert.ok(reads > 1, 'fixture must fail mid-read');
  // The read that could not finish must be visible: never a clean complete list.
  assert.equal(d.truncated, true, 'an incomplete inventory must report truncated');
  assert.ok(Array.isArray(d.partialProviders) && d.partialProviders.length > 0,
    'the failing provider must be named in partialProviders');
  assert.notEqual(d.operationWarningsStatus, 'ok', 'unreadable warnings must not be reported as ok');
});

test('test_cron_double_trigger_single_effect: two concurrent cron triggers produce exactly one run', async () => {
  const cp = binding();
  const actor = cp.get('campaign-race');
  const post = op => actor.fetch('https://control/', { method: 'POST', body: JSON.stringify(op) }).then(r => r.json());
  const [a, b] = await Promise.all([
    post({ op: 'cronlock', ttlMs: 60000 }),
    post({ op: 'cronlock', ttlMs: 60000 }),
  ]);
  const winners = [a, b].filter(r => r.ok === true);
  assert.equal(winners.length, 1, 'exactly one concurrent cron trigger may win the lock');
  const loser = [a, b].find(r => r.ok !== true);
  assert.equal(loser.reason, 'busy');
});

test('test_lease_contention_single_winner: two concurrent mutations on one resource leave exactly one lease', async () => {
  const cp = binding();
  const actor = cp.get('campaign-race');
  const post = op => actor.fetch('https://control/', { method: 'POST', body: JSON.stringify(op) }).then(r => r.json());
  const [a, b] = await Promise.all([
    post({ op: 'acquire', resource: 'srv-42', operationId: 'race-a' }),
    post({ op: 'acquire', resource: 'srv-42', operationId: 'race-b' }),
  ]);
  const winners = [a, b].filter(r => r.ok === true);
  assert.equal(winners.length, 1, 'exactly one concurrent acquire may win the resource');
  const loser = [a, b].find(r => r.ok !== true);
  assert.ok(['busy', 'uncertain'].includes(loser.reason), 'the loser must be refused, not queued silently');
});
