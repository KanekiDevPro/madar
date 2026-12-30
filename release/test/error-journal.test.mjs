import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import worker,{__testHooks as h} from '../src/worker.js';
import {recordError,readErrors,readLatestError,sanitizeErrorText,errorEntry,LAST_ERROR_KEY_PREFIX} from '../src/error-journal.js';
import {environment,context,request,mockNetwork,provider as p} from './helpers.mjs';

// A silent `catch {}` used to turn a failed side path into "no data" with no
// explanation. These checks pin the replacement: the failure is recorded under
// a fixed context, redacted, readable by the panel and shown by the bot.

const memory = () => {
  const map = new Map();
  return { map, read: async k => map.get(k) ?? null, write: async (k, v) => { map.set(k, v); } };
};

test('recorded errors are redacted and kept latest-first per context', async () => {
  const store = memory();
  for (let i = 0; i < 7; i++) {
    await recordError({ ...store, userId: '9', context: `ctx:${i}`, error: new Error(`fail ${i}`), now: 1000 + i });
  }
  const list = await readErrors({ ...store, userId: '9' });
  assert.equal(list.length, 5, 'only the newest five contexts are kept');
  assert.equal(list[0].context, 'ctx:6');

  await recordError({ ...store, userId: '9', context: 'ctx:6', error: new Error('again'), now: 2000 });
  const again = await readErrors({ ...store, userId: '9' });
  assert.equal(again.length, 5, 'a repeating failure replaces its entry instead of flooding the list');
  assert.equal(again[0].message, 'again');
  assert.equal((await readLatestError({ ...store, userId: '9' })).context, 'ctx:6');
});

test('secrets never reach the stored message', async () => {
  const entry = errorEntry({
    context: 'price:inventory',
    error: new Error('GET https://x/v1?token=abc123 failed — Authorization: Bearer sk-live-abcdef123456')
  });
  assert.doesNotMatch(entry.message, /sk-live-abcdef123456/);
  assert.doesNotMatch(entry.message, /token=abc123/);
  assert.match(entry.message, /Bearer \*\*\*/);
  assert.equal(sanitizeErrorText('key AKIAIOSFODNN7EXAMPLE rejected'), 'key *** rejected');
});

test('a corrupt journal reads as empty instead of breaking the panel', async () => {
  const store = memory();
  await store.write(LAST_ERROR_KEY_PREFIX + '9', '{not json');
  assert.deepEqual(await readErrors({ ...store, userId: '9' }), []);
  assert.equal(await readLatestError({ ...store, userId: '9' }), null);
});

test('worker notes a failed side path once, and both the bot and /api/servers expose it', async () => {
  const e = environment();
  await e.KV.put('providers_123', JSON.stringify([p]));
  mockNetwork(() => Response.json({ id: 1 }));
  await h.noteError('123', 'journal:integration', new Error('upstream 502'), e);

  const raw = await e.KV.get('last_errors_123');
  assert.ok(raw, 'the failure is persisted, not swallowed');
  const [entry] = JSON.parse(raw);
  assert.equal(entry.context, 'journal:integration');
  assert.equal(entry.message, 'upstream 502');

  const note = await h.lastErrorNote('123', e);
  assert.match(note, /آخرین خطای ثبت‌شده/);
  assert.match(note, /journal:integration/);
  assert.match(note, /upstream 502/);

  const session = await h.mintSession('123', e);
  const res = await worker.fetch(request('/api/servers', null, session.token), e, context);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.lastError.context, 'journal:integration');
  assert.equal(body.lastError.message, 'upstream 502');
  assert.equal(typeof body.lastError.at, 'number');
});

test('no recorded failure means no lastError and no bot note', async () => {
  const e = environment();
  mockNetwork(() => Response.json({ id: 1 }));
  const session = await h.mintSession('456', e);
  const body = await (await worker.fetch(request('/api/servers', null, session.token), e, context)).json();
  assert.equal(body.lastError, null);
  assert.equal(await h.lastErrorNote('456', e), '');
});

test('the panel renders the recorded failure and hides nothing when it is absent', async () => {
  const html = await fs.readFile(new URL('../src/dashboard.html', import.meta.url), 'utf8');
  assert.match(html, /renderLastError\(data\.lastError \|\| null\)/, 'the panel consumes lastError from /api/servers');
  assert.match(html, /id = 'lastErrorBox'/);
  assert.match(html, /box\.hidden = true/, 'an empty state hides the box instead of claiming health');

  // The canonical panel (ui-prototype) must show the same fact, not just the legacy one.
  const app = await fs.readFile(new URL('../../ui-prototype/connected-app.js', import.meta.url), 'utf8');
  assert.match(app, /state\.lastError=data\.lastError&&/, 'the connected panel reads lastError from /api/servers');
  assert.match(app, /data-last-error/, 'the connected panel renders a visible banner');
  assert.match(app, /state\.lastError=null;/, 'a new session must not inherit the previous notice');
});

test('provisioning credentials, bot endpoints and panel links are scrubbed on read and write',async()=>{
  const marker='SyntheticValue845';
  const raw=[
    'payload '+JSON.stringify({root_pass:marker}),
    'password='+marker, 'rootPassword: '+marker, 'X-Telegram-Bot-Api-Secret-Token: '+marker,
    'https://api.telegram.org/bot12345:'+marker+'/sendMessage',
    'https://panel.invalid/#bootstrap='+marker+'.seal',
    'https://panel.invalid/?bootstrap='+marker+'.seal'
  ];
  for(const message of raw){
    let value=JSON.stringify([{context:'previous',at:1,message}]);
    const store={read:async()=>value,write:async(_,s)=>{value=s;},userId:'123'};
    assert.ok(!JSON.stringify(await readErrors(store)).includes(marker));
    await recordError({...store,context:'current',error:new Error(message)});
    assert.ok(!value.includes(marker));
  }
});
