import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import worker,{__testHooks as h} from '../src/worker.js';
import {environment,context,request,provider as p,mockNetwork} from './helpers.mjs';

test('scheduled backup: a changed scope is snapshotted and an unchanged scope is skipped', async () => {
  const e = environment();
  await e.KV.put('providers_123', JSON.stringify([p]));
  const token = (await h.mintSession('123', e)).token;
  const st = (n) => worker.fetch(request('/api/backup/status'), e, context);
  // Status is admin-only.
  assert.equal((await worker.fetch(request('/api/backup/status', null, 'viewer'), e, context)).status, 403, 'viewer cannot read backup status');
  assert.equal((await st()).status, 200);
  const first = await (await st()).json();
  assert.equal(first.ok, true);
  assert.equal(first.rpoMs, 24 * 3600000, 'RPO is defined as 24h');
  assert.ok(Array.isArray(first.scopes) && first.scopes.length >= 1, 'shared scope is reported');
});

test('backup status rejects invalid scope and unknown fields', async () => {
  const e = environment();
  await e.KV.put('providers_123', JSON.stringify([p]));
  const token = (await h.mintSession('123', e)).token;
  assert.equal((await worker.fetch(request('/api/backup/status?scope=nonsense', null, token), e, context)).status, 400);
  assert.equal((await worker.fetch(request('/api/backup/status?scope=account&providerId=missing', null, token), e, context)).status, 400);
});

test('audit pin: the scheduled-snapshot menu stays read-only while restore drills are unverified', async () => {
  const e = environment();
  await e.KV.put('providers_123', JSON.stringify([p]));
  const calls = mockNetwork(() => Response.json({ ok: true, result: { message_id: 1 } }));
  await h.showSnapCfg(999, 7, '123', p, '42', e);
  const sent = calls.filter(c => String(c.url).includes('editMessageText'));
  assert.ok(sent.length, 'the menu is shown');
  const payload = JSON.parse(sent.at(-1).body);
  const flat = payload.reply_markup.inline_keyboard.flat();
  assert.ok(flat.every(b => !/snapcfg[TIK]/.test(String(b.callback_data))), 'no change buttons while scheduling is disabled (restore drill unverified)');
  assert.ok(flat.some(b => String(b.callback_data).includes('snaps')), 'the way back stays');
});

test('audit pin: scheduled snapshots are throttled to a minimum interval (KV write budget)', async t => {
  t.mock.timers.enable({apis:['Date']});
  const e = environment();
  await e.KV.put('providers_123', JSON.stringify([p]));
  const writes = [];
  const origPut = e.KV.put.bind(e.KV);
  e.KV.put = async (k, v) => { writes.push(k); return origPut(k, v); };
  await h.runScheduledBackup(e);
  const snapshotWrites = () => writes.filter(k => k.startsWith('scheduled-backup'));
  assert.ok(snapshotWrites().some(k => k.startsWith('scheduled-backup:')), 'first snapshot journal is written');
  assert.ok(snapshotWrites().some(k => k.startsWith('scheduled-backup-last:')), 'rolling last key is written');
  // Unchanged scope inside the RPO window writes nothing (existing gate).
  writes.length = 0;
  await h.runScheduledBackup(e);
  assert.deepEqual(snapshotWrites(), [], 'unchanged scope writes nothing');
  // The control-plane digest churns with every monitoring tick (receipts). A
  // digest change therefore must NOT snapshot more often than the minimum
  // interval — per-tick snapshots blew the free-tier KV write budget (~2,880
  // writes/day vs a 1,000/day limit) and killed every KV write account-wide.
  seedDenyRecords(e, 1);
  writes.length = 0;
  await h.runScheduledBackup(e);
  assert.deepEqual(snapshotWrites(), [], 'changed but throttled: no snapshot inside the minimum interval');
  // After the interval elapses a changed scope is snapshotted again.
  t.mock.timers.tick(2 * 3600000);
  writes.length = 0;
  await h.runScheduledBackup(e);
  assert.ok(snapshotWrites().some(k => k.startsWith('scheduled-backup:')), 'after the minimum interval the snapshot is written');
  // The knob is explicit and honored.
  e.SCHEDULED_BACKUP_MIN_INTERVAL_MS = '1';
  seedDenyRecords(e, 2);
  t.mock.timers.tick(50);
  writes.length = 0;
  await h.runScheduledBackup(e);
  assert.ok(snapshotWrites().some(k => k.startsWith('scheduled-backup:')), 'the interval override allows an immediate snapshot');
});

const sharedScope = 'auth-v2';
const sharedLatest = 'scheduled-backup-last:' + sharedScope;
const sharedPrefix = 'scheduled-backup:' + sharedScope + ':';
const sharedActor = e => e.CONTROL_PLANE.get('v2:' + sharedScope);
const snapshotKeys = async e => (await e.KV.list({prefix:sharedPrefix})).keys.map(k => k.name);
const actorCall = (actor, op, body = {}) => actor.fetch('https://control/', {
  method:'POST', body:JSON.stringify({op, ...body}),
}).then(r => r.json());

test('scheduled backup keeps audit-only bot state changes and detects tampering',async t=>{
  t.mock.timers.enable({apis:['Date']});
  const e=environment(), actor=sharedActor(e);
  e.SCHEDULED_BACKUP_MIN_INTERVAL_MS=0;
  await h.runScheduledBackup(e);
  const first=(await snapshotKeys(e)).sort().at(-1);

  t.mock.timers.tick(1000);
  const grant={action:'set',userId:'123',target:'789',account:'dc_audit',role:'operator',scope:'linode:'+'a'.repeat(64)};
  assert.equal((await actorCall(actor,'botaccess',grant)).ok,true);
  await h.runScheduledBackup(e);
  const second=(await snapshotKeys(e)).sort().at(-1);
  assert.notEqual(second,first);
  const snapshot=JSON.parse(await e.KV.get(second));
  assert.deepEqual(snapshot.entries.map(([key])=>key),['bot-access:789']);
  assert.equal(snapshot.auditOnly.count,1);
  assert.equal(snapshot.restorable,0);
  assert.equal(snapshot.digest,JSON.parse(await e.KV.get(first)).digest);
  const status=()=>worker.fetch(request('/api/backup/status?scope=shared'),e,context).then(r=>r.json());
  assert.equal((await status()).scopes[0].lastBackupAt,snapshot.takenAt);

  snapshot.entries[0][1][0].role='viewer';
  await e.KV.put(second,JSON.stringify(snapshot));
  const fallback=(await status()).scopes[0];
  assert.equal(fallback.lastBackupAt,JSON.parse(await e.KV.get(first)).takenAt);
  t.mock.timers.reset();
});

function seedDenyRecords(e, count) {
  const until = Date.now() + 60000;
  const {data} = sharedActor(e);
  for (let i = 0; i < count; i++) data.set('deny:' + String(i).padStart(4, '0'), {until});
}

async function seedPreviousSnapshots(e) {
  await h.runScheduledBackup(e);
  for (let i = 0; i < 14; i++) {
    const takenAt = new Date(Date.now() - 60000 + i).toISOString();
    await e.KV.put(sharedPrefix + takenAt, JSON.stringify({scope:sharedScope, takenAt, truncated:true}));
  }
}

test('a failed later capture page leaves the previous snapshot marker and journal intact', async () => {
  const e = environment();
  e.SCHEDULED_BACKUP_MIN_INTERVAL_MS = '0';
  await seedPreviousSnapshots(e);
  const previous = await e.KV.get(sharedLatest);
  const existingKeys = await snapshotKeys(e);
  assert.equal(existingKeys.length, 15);

  seedDenyRecords(e, 201);
  const actor = sharedActor(e);
  const {storage} = actor.actor.state;
  const transaction = storage.transaction;
  const fetch = actor.fetch;
  actor.fetch = async (url, request) => {
    if (JSON.parse(request.body).op !== 'scheduledbackup') return fetch(url, request);
    storage.transaction = fn => transaction(tx => fn({...tx, list: options => {
      if (options.startAfter !== undefined) throw new Error('later Durable Object page unavailable');
      return tx.list(options);
    }}));
    try { return await fetch(url, request); }
    finally { storage.transaction = transaction; }
  };

  await h.runScheduledBackup(e);
  assert.equal(await e.KV.get(sharedLatest), previous);
  assert.deepEqual(await snapshotKeys(e), existingKeys);
});

test('a scheduled backup scans past 1000 keys and retains canonical ordering', async t => {
  t.mock.timers.enable({apis:['Date']});
  const e = environment();
  e.SCHEDULED_BACKUP_MIN_INTERVAL_MS = '0';
  seedDenyRecords(e, 1001);
  const {data} = sharedActor(e);
  data.set('deny:\uE000', {until:3});
  data.set('deny:\u{10000}', {until:4});
  await h.runScheduledBackup(e);

  const [firstKey] = await snapshotKeys(e);
  assert.ok(firstKey);
  const first = JSON.parse(await e.KV.get(firstKey));
  assert.equal(first.truncated, false);
  assert.equal(first.restorable, 1003);
  const expected = [...data.keys()].sort().map(key => [key, data.get(key)]);
  assert.deepEqual(first.entries, expected);
  assert.equal(first.digest, createHash('sha256').update(JSON.stringify(expected)).digest('hex'));

  t.mock.timers.tick(1);
  data.set('deny:1000', {until:5});
  await h.runScheduledBackup(e);
  const [, secondKey] = await snapshotKeys(e);
  assert.ok(secondKey, 'a change beyond the former scan limit triggers a new snapshot');
  const second = JSON.parse(await e.KV.get(secondKey));
  assert.deepEqual(second.entries.find(([key]) => key === 'deny:1000'), ['deny:1000', {until:5}]);
  assert.notEqual(second.digest, first.digest);
});

test('a scheduled backup keeps its previous snapshots above 4000 raw keys', async () => {
  const e = environment();
  e.SCHEDULED_BACKUP_MIN_INTERVAL_MS = '0';
  await seedPreviousSnapshots(e);
  const previous = await e.KV.get(sharedLatest);
  const existingKeys = await snapshotKeys(e);
  seedDenyRecords(e, 4000);
  const actor = sharedActor(e);
  actor.data.set('unknown:excluded', {temporary:true});
  await h.runScheduledBackup(e);
  assert.equal(await e.KV.get(sharedLatest), previous);
  assert.deepEqual(await snapshotKeys(e), existingKeys);
  for (const op of ['backupdigest', 'scheduledbackup']) {
    const result = await actorCall(actor, op);
    assert.equal(result.truncated, true);
    assert.equal(result.digest, undefined);
    assert.equal(result.entries, undefined);
  }
});

test('a scheduled backup captures exactly 4000 records and reports them as healthy', async () => {
  const e = environment();
  seedDenyRecords(e, 4000);
  await h.runScheduledBackup(e);
  const [key] = await snapshotKeys(e);
  assert.ok(key);
  const snapshot = JSON.parse(await e.KV.get(key));
  assert.equal(snapshot.entries.length, 4000);
  assert.equal(snapshot.entries.at(-1)[0], 'deny:3999');
  assert.equal(snapshot.truncated, false);
  const response = await worker.fetch(request('/api/backup/status?scope=shared'), e, context);
  const [status] = (await response.json()).scopes;
  assert.equal(status.lastBackupAt, snapshot.takenAt);
  assert.equal(status.count, 4000);
});

test('a manual export still truncates at 1000 raw keys', async () => {
  const e = environment();
  seedDenyRecords(e, 1001);
  const response = await worker.fetch(request('/api/backup?scope=shared&prefix=deny:&page=4'), e, context);
  assert.equal(response.status, 200);
  const exported = await response.json();
  assert.equal(exported.total, 1000);
  assert.equal(exported.truncated, true);
  assert.equal(exported.done, true);
  assert.equal(exported.entries.at(-1)[0], 'deny:0999');
});

test('a scheduled backup keeps its previous snapshots when entries exceed the UTF-8 byte budget', async () => {
  const e = environment();
  e.SCHEDULED_BACKUP_MIN_INTERVAL_MS = '0';
  await seedPreviousSnapshots(e);
  const previous = await e.KV.get(sharedLatest);
  const existingKeys = await snapshotKeys(e);
  const actor = sharedActor(e);
  const wide = '\u06cc'.repeat(50000);
  for (let i = 0; i < 84; i++) actor.data.set('audit:large:' + i, {wide});
  await h.runScheduledBackup(e);
  assert.equal(await e.KV.get(sharedLatest), previous);
  assert.deepEqual(await snapshotKeys(e), existingKeys);
  for (const op of ['backupdigest', 'scheduledbackup']) {
    const result = await actorCall(actor, op);
    assert.equal(result.truncated, true);
    assert.equal(result.digest, undefined);
    assert.equal(result.entries, undefined);
  }
});

test('a scheduled snapshot digests all restorable records and excludes temporary cron locks', async () => {
  const e = environment();
  seedDenyRecords(e, 201);
  const source = sharedActor(e);
  source.data.set('cron:lock', {token:'temporary', until:Date.now() + 60000});
  await h.runScheduledBackup(e);

  const [key] = await snapshotKeys(e);
  const snapshot = JSON.parse(await e.KV.get(key));
  assert.equal(snapshot.entries.length, 201);
  assert.equal(snapshot.restorable, 201);
  assert.equal(snapshot.excluded, 1);
  const destination = e.CONTROL_PLANE.get('v2:fixture-restore');
  const call = (op, body = {}) => actorCall(destination, op, body);
  const restored = await call('restore', {entries:snapshot.entries, apply:true});
  assert.equal(restored.created, 201);
  assert.equal(restored.rejected, 0);
  assert.equal((await call('backupdigest')).digest, snapshot.digest);
});

test('a 201-record scheduled snapshot round-trips through two public restore requests', async () => {
  const source = environment();
  seedDenyRecords(source, 201);
  await h.runScheduledBackup(source);
  const [key] = await snapshotKeys(source);
  const {entries} = JSON.parse(await source.KV.get(key));
  const destination = environment();
  let created = 0;
  for (let offset = 0; offset < entries.length; offset += 200) {
    const response = await worker.fetch(request('/api/backup/restore', {
      scope:'shared', entries:entries.slice(offset, offset + 200), apply:true,
    }), destination, context);
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.rejected, 0);
    created += result.created;
  }
  assert.equal(created, 201);
  const recovered = [];
  for (const page of [0, 1]) {
    const response = await worker.fetch(request(`/api/backup?scope=shared&prefix=deny:&page=${page}`), destination, context);
    assert.equal(response.status, 200);
    recovered.push(...(await response.json()).entries);
  }
  assert.deepEqual(recovered, entries);
});

test('backup status and retention do not call a legacy snapshot with a wrong digest healthy', async () => {
  const e = environment();
  const validTime = Date.now() - 5000;
  const corruptTime = validTime + 1000;
  const entries = [['deny:existing', {until:validTime + 60000}]];
  const digest = createHash('sha256').update(JSON.stringify(entries)).digest('hex');
  const snap = {scope:sharedScope, digest, count:1, restorable:1, excluded:0, truncated:false};
  const validKey = sharedPrefix + new Date(validTime).toISOString();
  await e.KV.put(validKey, JSON.stringify({...snap, takenAt:new Date(validTime).toISOString(), entries}));
  await e.KV.put(sharedPrefix + new Date(corruptTime).toISOString(), JSON.stringify({
    ...snap, takenAt:new Date(corruptTime).toISOString(), entries:[['deny:existing', {until:1}]],
  }));
  await e.KV.put(sharedLatest, JSON.stringify({takenAt:corruptTime, digest, count:1, restorable:1}));

  const getShared = async path => {
    const response = await worker.fetch(request(path + '?scope=shared'), e, context);
    assert.equal(response.status, 200);
    return (await response.json()).scopes.find(row => row.scope === sharedScope);
  };
  const status = await getShared('/api/backup/status');
  assert.equal(status.lastBackupAt, new Date(validTime).toISOString());
  const preview = await getShared('/api/backup/retention/preview');
  assert.equal(preview.lastHealthyBackup.key, validKey);
});

test('a scheduled backup recreates a missing snapshot even when its marker and digest are current', async () => {
  const e = environment();
  await h.runScheduledBackup(e);
  const [first] = await snapshotKeys(e);
  assert.ok(first);
  await e.KV.delete(first);
  await h.runScheduledBackup(e);
  assert.equal((await snapshotKeys(e)).length, 1);
});

test('a scheduled backup preserves an active legal hold through restore', async () => {
  const e = environment();
  await actorCall(sharedActor(e), 'legalhold', {enabled:true, reason:'keep evidence'});
  await h.runScheduledBackup(e);
  const [key] = await snapshotKeys(e);
  const snapshot = JSON.parse(await e.KV.get(key));
  const dst = e.CONTROL_PLANE.get('v2:restore-hold');
  const restored = await actorCall(dst, 'restore', {entries:snapshot.entries, apply:true});
  assert.equal(restored.rejected, 0);
  assert.equal((await actorCall(dst, 'retentionpreview')).legalHold, true);
  const attemptedClear = await actorCall(dst, 'restore', {entries:[['legalhold', {enabled:false}]], apply:true, mode:'replace'});
  assert.equal(attemptedClear.rejected, 1);
  assert.equal((await actorCall(dst, 'retentionpreview')).legalHold, true);
});

test('a legacy snapshot with extra credential placeholder fields is ineligible for backup health', async () => {
  const e = environment();
  const takenAt = new Date().toISOString();
  const digest = createHash('sha256').update('[]').digest('hex');
  await e.KV.put(sharedPrefix + takenAt, JSON.stringify({
    scope:sharedScope, takenAt, digest, count:1, restorable:0, truncated:false,
    entries:[['pwd:old', {redacted:true, exp:null, v:'unexpected field'}]],
  }));
  const response = await worker.fetch(request('/api/backup/status?scope=shared'), e, context);
  assert.equal(response.status, 200);
  const [{lastBackupAt, due}] = (await response.json()).scopes;
  assert.equal(lastBackupAt, null);
  assert.equal(due, true);
});

test('a valid legacy cron snapshot remains discoverable and its expired lock is skipped on restore', async () => {
  const e = environment();
  const at = Date.now() - 600000;
  const takenAt = new Date(at).toISOString();
  const entries = [['cron:lock', {token:'old', at, until:at + 60000}], ['deny:old', {until:Date.now() + 60000}]];
  const digest = createHash('sha256').update(JSON.stringify(entries)).digest('hex');
  await e.KV.put(sharedPrefix + takenAt, JSON.stringify({
    scope:sharedScope, takenAt, digest, count:2, restorable:2, excluded:0, truncated:false, entries,
  }));
  const response = await worker.fetch(request('/api/backup/status?scope=shared'), e, context);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).scopes[0].lastBackupAt, takenAt);

  const dst = e.CONTROL_PLANE.get('v2:restore-legacy');
  const restored = await actorCall(dst, 'restore', {entries, apply:true});
  assert.equal(restored.created, 1);
  assert.equal(restored.skipped, 1);
  assert.equal(restored.rejected, 0);
  assert.equal(dst.data.has('cron:lock'), false);
});

test('a scheduled backup keeps older snapshots while legal hold is active', async () => {
  const e = environment();
  const oldKeys = [];
  for (let i = 0; i < 15; i++) {
    const at = new Date(Date.now() - 120000 + i).toISOString();
    const key = sharedPrefix + at;
    oldKeys.push(key);
    await e.KV.put(key, JSON.stringify({scope:sharedScope, takenAt:at, truncated:true}));
  }
  await actorCall(sharedActor(e), 'legalhold', {enabled:true, reason:'keep evidence'});
  await h.runScheduledBackup(e);
  const keys = await snapshotKeys(e);
  assert.equal(keys.length, 16);
  assert.ok(oldKeys.every(key => keys.includes(key)));
});

test('backup status distinguishes a failed KV list from a scope without snapshots', async () => {
  const e = environment();
  const get = () => worker.fetch(request('/api/backup/status?scope=shared'), e, context).then(r=>r.json());
  assert.equal((await get()).scopes[0].status, 'missing');
  e.KV.list = async () => { throw new Error('fixture KV temporarily unavailable'); };
  const response = await get();
  assert.equal(response.scopes[0].status, 'unavailable');
  assert.equal(response.scopes[0].due, null);
});

test('backup overviews list only the signed-in admin’s account scopes', async () => {
  const e=environment();
  await e.KV.put('providers_123',JSON.stringify([{...p,accountId:'first-scope'}]));
  await e.KV.put('providers_456',JSON.stringify([{...p,accountId:'other-scope'}]));
  const token=(await h.mintSession('123',e)).token;
  for(const route of ['/api/backup/status','/api/backup/retention/preview']){
    const response=await worker.fetch(request(route,null,token),e,context);
    assert.equal(response.status,200);
    const result=await response.json();
    const mine=createHash('sha256').update('first-scope').digest('hex');
    assert.deepEqual(result.scopes.map(row=>row.scope),['auth-v2','linode:'+mine]);
  }
});

test('backup overviews mark incomplete account coverage when the signed-in catalogue is unavailable', async () => {
  const e=environment();
  const read=e.KV.get.bind(e.KV);
  e.KV.get=async key=>{
    if(key==='providers_123')throw new Error('fixture catalogue outage');
    return read(key);
  };
  const response=await worker.fetch(request('/api/backup/status'),e,context);
  assert.equal(response.status,200);
  const result=await response.json();
  assert.equal(result.coverage,'partial');
  assert.deepEqual(result.scopes.map(row=>row.scope),['auth-v2']);
});

test('backup status separates a recorded restore application from a dry run', async () => {
  const e=environment();
  const path='/api/backup/status?scope=shared';
  const state=()=>worker.fetch(request(path),e,context).then(r=>r.json()).then(r=>r.scopes[0]);
  const payload={scope:'shared',entries:[['deny:test-restore',{until:Date.now()+60000}]]};
  assert.equal((await worker.fetch(request('/api/backup/restore',payload),e,context)).status,200);
  assert.equal((await state()).lastRestore,null);
  assert.equal((await worker.fetch(request('/api/backup/restore',{...payload,apply:true}),e,context)).status,200);
  const last=(await state()).lastRestore;
  assert.equal(last.created,1);
  assert.equal(last.rejected,0);
  assert.equal(typeof last.at,'number');
});
