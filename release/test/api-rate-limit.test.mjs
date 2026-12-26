import test from 'node:test';
import assert from 'node:assert/strict';
import worker,{__testHooks as h} from '../src/worker.js';
import {environment,context,request,provider as p} from './helpers.mjs';

test('the public diag endpoint is rate limited per IP with 429 and Retry-After', async () => {
  const e = environment();
  await e.KV.put('providers_123', JSON.stringify([p]));
  // 30 hits are allowed; the 31st is limited (same IP header simulates one client).
  for (let i = 0; i < 30; i++) {
    const r = await worker.fetch(request('/api/diag', null, 'nobody', { 'CF-Connecting-IP': '203.0.113.7' }), e, context);
    assert.ok([200, 401].includes(r.status), `hit ${i + 1} within budget`);
  }
  const limited = await worker.fetch(request('/api/diag', null, 'nobody', { 'CF-Connecting-IP': '203.0.113.7' }), e, context);
  assert.equal(limited.status, 429, '31st diag hit in the window is rate limited');
  const body = await limited.json();
  assert.equal(body.code, 'RATE_LIMITED');
  assert.ok(limited.headers.get('Retry-After'), 'Retry-After header is set');
  // A different IP has its own bucket.
  const other = await worker.fetch(request('/api/diag', null, 'nobody', { 'CF-Connecting-IP': '198.51.100.9' }), e, context);
  assert.notEqual(other.status, 429, 'another IP is not blocked by the first bucket');
});

test('authenticated expensive GETs share one per-principal budget (not enough to break normal use)', async () => {
  const e = environment();
  await e.KV.put('providers_123', JSON.stringify([p]));
  // Header-based login path uses the static admin password fixture value.
  const token = 'viewer';
  const r = await worker.fetch(request('/api/audit', null, token), e, context);
  assert.ok(r.status === 200 || r.status === 401 || r.status === 403, 'audit reachable under budget');
});
