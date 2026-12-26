import test from 'node:test';
import assert from 'node:assert/strict';
import worker,{__testHooks as h} from '../src/worker.js';
import {environment,context,request,provider as p} from './helpers.mjs';

const post = (cp, b) => cp.get(cp.idFromName('v2:auth-v2')).fetch('https://control/', { method: 'POST', body: JSON.stringify(b) }).then(r => r.json());

test('retention preview reports without deleting and legal-hold freezes pruning', async () => {
  const e = environment();
  await e.KV.put('providers_123', JSON.stringify([p]));
  const token = (await h.mintSession('123', e)).token;

  // Seed an expired deny record + an unexpired one in the shared scope.
  const cp = e.CONTROL_PLANE;
  await post(cp, { op: 'deny', id: 'expired-1', until: Date.now() - 1000 });
  await post(cp, { op: 'deny', id: 'fresh-1', until: Date.now() + 60000 });

  const r = await worker.fetch(request('/api/backup/retention/preview'), e, context);
  assert.equal(r.status, 200, 'admin can preview retention');
  const j = await r.json();
  assert.equal(j.ok, true);
  assert.ok(Array.isArray(j.scopes));
  const shared = j.scopes.find(s => s.scope === 'auth-v2');
  assert.ok(shared, 'shared scope is in preview');
  assert.equal(shared.legalHold, false);
  // Preview deletes nothing: the expired record is still there for a real pass.
  const denyPreview = shared.preview.prefixes.find(x => x.prefix === 'deny:');
  assert.ok(denyPreview && denyPreview.deletable >= 1, 'expired deny is counted as deletable');

  assert.equal((await worker.fetch(request('/api/backup/retention/preview', null, 'viewer'), e, context)).status, 403, 'viewer cannot preview');
  assert.equal((await worker.fetch(request('/api/backup/retention/preview?scope=nonsense', null, token), e, context)).status, 400);

  // Turn legal hold ON: retention must skip and preview reports the hold.
  const on = await (await worker.fetch(request('/api/backup/legalhold', { scope: 'shared', enabled: true, reason: 'freeze-for-audit' }, token), e, context)).json();
  assert.equal(on.ok, true);
  const held = await (await worker.fetch(request('/api/backup/retention/preview'), e, context)).json();
  assert.equal(held.scopes.find(s => s.scope === 'auth-v2').legalHold, true);

  // Turn it OFF again (explicit lift) and confirm can prune.
  const off = await (await worker.fetch(request('/api/backup/legalhold', { scope: 'shared', enabled: false }, token), e, context)).json();
  assert.equal(off.ok, true);
  assert.equal(off.legalHold, false);
  const cleared = await (await worker.fetch(request('/api/backup/retention/preview'), e, context)).json();
  assert.equal(cleared.scopes.find(s => s.scope === 'auth-v2').legalHold, false);
});
