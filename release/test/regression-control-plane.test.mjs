// Bug-hunt campaign 2026-11 — Task 8 (wave ب) — B02.
// Every `operation:` scan in control-plane.js used an unpaginated tx.list,
// which the Durable Object storage caps at 1000 keys by default. Beyond that
// cap: /warnings silently hides older warnings and the delivery alarm never
// attempts them (permanent alert starvation). These tests reproduce both.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { binding } from './helpers.mjs';

const N = 1200;

function seedWarnings(cp, n) {
  const actor = cp.get('campaign-b02');
  for (let i = 0; i < n; i++) {
    const id = 'op-' + String(i).padStart(6, '0');
    actor.data.set('operation:' + id, {
      id, userId: '123', providerId: 'dc_one', serverId: 'srv-' + i,
      state: 'unknown', warning: 'fixture warning ' + i, reviewed: false,
      steps: [], dispatchedAt: new Date(Date.now() - 3600000).toISOString(),
      notification: { nextAttemptAt: Date.now() - 60000, attempts: 0, sends: 0 },
    });
  }
  return actor;
}

test('B02 pin: /warnings sees every unreviewed warning, not just the first 1000 keys', async () => {
  const cp = binding({ BOT_TOKEN: 'fixture' });
  const actor = seedWarnings(cp, N);
  const r = await (await actor.fetch('https://control/', { method: 'POST', body: JSON.stringify({ op: 'warnings', userId: '123' }) })).json();
  assert.equal(r.warnings.length, N, 'warnings beyond the storage list cap were silently hidden');
});

test('B02 pin: the delivery alarm attempts every due warning, not just the first 1000 keys', async () => {
  const cp = binding({ BOT_TOKEN: 'fixture' });
  const actor = seedWarnings(cp, 1050);
  const sends = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    if (String(url).includes('api.telegram.org')) {
      sends.push(String(url));
      return Response.json({ ok: true, result: { message_id: sends.length } });
    }
    return realFetch ? realFetch(url, opts) : Response.json({ ok: true });
  };
  try {
    await actor.actor.alarm();
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.equal(sends.length, 1050, 'warnings beyond the storage list cap never reached Telegram');
});

// ---------------------------------------------------------------------------
// Audit round 2026-11-10 — the same 1000-key cap, five remaining single-shot
// scans: the retention guard over leases, recover's expired-lease sweep, the
// purge op, and the audit history trims (import + append).
// ---------------------------------------------------------------------------

function seedLeases(actor, n, extra = {}) {
  for (let i = 0; i < n; i++) {
    actor.data.set('lease:old-' + String(i).padStart(6, '0'), { operationId: 'old-' + i, until: Date.now() + 3600000, dispatched: true, ...extra });
  }
}

test('audit pin: retention never deletes an operation whose lease is beyond the first storage page', async () => {
  const cp = binding({ BOT_TOKEN: 'fixture' });
  const actor = cp.get('audit-retention');
  const now = Date.now();
  seedLeases(actor, 1100);
  actor.data.set('lease:target-srv', { operationId: 'live-op', until: now + 3600000, dispatched: true });
  actor.data.set('operation:live-op', {
    id: 'live-op', userId: '123', providerId: 'dc_one', serverId: 'target-srv',
    state: 'succeeded', reviewed: true, warning: null,
    dispatchedAt: new Date(now - 40 * 86400000).toISOString(),
    ts: new Date(now - 40 * 86400000).toISOString(),
  });
  for (let i = 0; i < 12; i++) await (await actor.fetch('https://control/', { method: 'POST', body: JSON.stringify({ op: 'retention', userId: '123' }) })).json();
  assert.ok(actor.data.has('operation:live-op'), 'retention deleted a receipt whose live lease sat beyond the first 1000 lease keys');
});

test('audit pin: recover marks every expired lease in one pass, not just the first storage page', async () => {
  const cp = binding({ BOT_TOKEN: 'fixture' });
  const actor = cp.get('audit-recover');
  const now = Date.now();
  for (let i = 0; i < 1200; i++) {
    actor.data.set('lease:srv' + i, { operationId: 'op' + i, until: now - 60000, dispatched: true });
    actor.data.set('operation:op' + i, { id: 'op' + i, userId: '123', serverId: 'srv' + i, state: 'accepted', steps: [{ action: 'resize', state: 'accepted' }], reviewed: false, warning: null, dispatchedAt: new Date(now - 3600000).toISOString() });
  }
  await (await actor.fetch('https://control/', { method: 'POST', body: JSON.stringify({ op: 'recover', userId: '123' }) })).json();
  const leases = [...actor.data.keys()].filter(k => k.startsWith('lease:'));
  const wedges = [...actor.data.keys()].filter(k => k.startsWith('effect:'));
  assert.equal(leases.length, 0, 'expired leases beyond the first storage page survived one recover pass');
  assert.equal(wedges.length, 1200, 'uncertain effect wedges were not written for every expired lease');
});

test('audit pin: purge removes every lease and effect marker across storage pages', async () => {
  const cp = binding({ BOT_TOKEN: 'fixture' });
  const actor = cp.get('audit-purge');
  const now = Date.now();
  for (let i = 0; i < 1200; i++) {
    actor.data.set('lease:x' + String(i).padStart(6, '0'), { operationId: 'op' + i, until: now + 3600000 });
    actor.data.set('effect:x' + String(i).padStart(6, '0'), { kind: 'uncertain', at: now, operationId: 'op' + i });
  }
  const r = await (await actor.fetch('https://control/', { method: 'POST', body: JSON.stringify({ op: 'purge', userId: '123', confirm: true }) })).json();
  assert.equal(r.purged.leases, 1200, 'purge stopped at the first storage page for leases');
  assert.equal(r.purged.effects, 1200, 'purge stopped at the first storage page for effects');
});

test('audit pin: auditimport keeps only the newest 200 rows even for large imports', async () => {
  const cp = binding({ BOT_TOKEN: 'fixture' });
  const actor = cp.get('audit-import');
  const now = Date.now();
  const entries = [];
  for (let i = 0; i < 1200; i++) entries.push({ t: new Date(now - i * 1000).toISOString(), a: 'legacy-' + i });
  const r = await (await actor.fetch('https://control/', { method: 'POST', body: JSON.stringify({ op: 'auditimport', userId: '123', entries }) })).json();
  assert.equal(r.ok, true);
  const rows = [...actor.data.keys()].filter(k => k.startsWith('audit:123:'));
  assert.ok(rows.length <= 200, 'audit import left ' + rows.length + ' rows; history is capped at 200 per user');
});

test('audit pin: auditappend holds the 200-row cap even past 1000 stored rows', async () => {
  const cp = binding({ BOT_TOKEN: 'fixture' });
  const actor = cp.get('audit-append');
  for (let i = 0; i < 1100; i++) {
    actor.data.set('audit:123:' + String(i).padStart(16, '0') + ':seed', { a: 'seed-' + i });
  }
  await (await actor.fetch('https://control/', { method: 'POST', body: JSON.stringify({ op: 'auditappend', userId: '123', entry: { a: 'new' } }) })).json();
  const rows = [...actor.data.keys()].filter(k => k.startsWith('audit:123:'));
  assert.ok(rows.length <= 200, 'audit trim kept ' + rows.length + ' rows once the store crossed 1000 keys');
});
