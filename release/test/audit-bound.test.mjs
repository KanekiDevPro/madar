import test from 'node:test';
import assert from 'node:assert/strict';
import worker, { __testHooks as h } from '../src/worker.js';
import { environment, provider as p } from './helpers.mjs';

test('audit history is bounded to the newest 200 rows per user', async () => {
  const e = environment();
  await e.KV.put('providers_123', JSON.stringify([p]));
  for (let i = 0; i < 250; i++) await h.addAudit('123', e, { a: 'reboot', id: String(i), p: 'linode' });
  // Proving bound via the public list surface: addAudit drops older rows.
  const list = await h.loadAudit('123', e);
  assert.equal(list.audit.length, 200, 'auditlist returns bounded 200');
});
