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
