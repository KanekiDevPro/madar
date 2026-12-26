import test from 'node:test';
import assert from 'node:assert/strict';
import {binding, environment, provider, mockNetwork} from './helpers.mjs';
import {__testHooks as h} from '../src/worker.js';

const actor = cp => cp.get(cp.idFromName('fixture'));
const rpc = (cp, b) => actor(cp).fetch('https://control/', {method:'POST', body:JSON.stringify(b)}).then(r => r.json());
const seed = (cp, id, extra = {}) => { actor(cp).data.set('operation:' + id, {id, serverId:'42', userId:'123', providerId:'dc_1', state:'unknown', warning:'Operation interrupted or completion unverified', reviewed:false, steps:[], ...extra}); };
const delivery = (cp, id = 'op-1') => actor(cp).data.get('operation:' + id)?.notification || {};

test('هر ارسالِ واقعیِ یک هشدار شمرده می‌شود تا پایش بتواند سقف بگذارد', async () => {
  const cp = binding({BOT_TOKEN:'fixture'});
  seed(cp, 'op-1');
  mockNetwork(() => new Response('{"ok":true,"result":{"message_id":777}}', {status:200}));
  await actor(cp).actor.alarm();
  assert.equal(delivery(cp).delivered, true);
  assert.equal(delivery(cp).sends, 1);
});

test('پایش کرون هشداری که بیش از N بار بدون ack ارسال شده را dead-letter می‌کند', async () => {
  const cp = binding({BOT_TOKEN:'fixture'});
  seed(cp, 'op-1', {notification:{delivered:true, messageId:1, sends:9, attempts:1}});
  seed(cp, 'op-2', {id:'op-2', notification:{delivered:false, sends:0, attempts:3, nextAttemptAt:Date.now() + 1}});
  seed(cp, 'op-3', {id:'op-3', notification:{delivered:true, messageId:2, sends:9, attempts:1}, reviewed:true});
  const r = await rpc(cp, {op:'watchdog', maxSends:5});
  assert.equal(r.ok, true);
  assert.deepEqual(r.watchdog.closed, [{id:'op-1', reason:'sends-unacked-limit'}]);
  const dead = delivery(cp, 'op-1');
  assert.equal(dead.deadLettered, true);
  assert.equal(dead.reason, 'sends-unacked-limit');
  assert.equal(dead.nextAttemptAt, null);
  assert.ok(delivery(cp, 'op-2').deadLettered !== true, 'هشدار تازهٔ زیر سقف دست‌نخورده می‌ماند');
  assert.ok(delivery(cp, 'op-3').deadLettered !== true, 'هشدار ack شده دست‌نخورده می‌ماند');
  const w = await rpc(cp, {op:'warnings', userId:'123'});
  assert.equal(w.warnings.find(x => x.id === 'op-1').notification.deadLettered, true);
});

test('سقف N از env.DELIVERY_MAX_SENDS می‌آید، پیش‌فرض ۵ است و مقادیر بی‌معنی گیره می‌شوند', async () => {
  const envCp = binding({BOT_TOKEN:'fixture', DELIVERY_MAX_SENDS:'2'});
  seed(envCp, 'op-env', {id:'op-env', notification:{delivered:true, messageId:3, sends:3, attempts:1}});
  const envRun = await rpc(envCp, {op:'watchdog'});
  assert.equal(envRun.watchdog.maxSends, 2);
  assert.equal(delivery(envCp, 'op-env').deadLettered, true);
  seed(envCp, 'op-2', {id:'op-2', notification:{delivered:true, messageId:4, sends:1, attempts:1}});
  assert.ok(delivery(envCp, 'op-2').deadLettered !== true, 'زیر سقف دست‌نخورده می‌ماند');

  const defCp = binding({BOT_TOKEN:'fixture'});
  seed(defCp, 'op-5', {id:'op-5', notification:{delivered:true, messageId:5, sends:5, attempts:1}});
  seed(defCp, 'op-6', {id:'op-6', notification:{delivered:true, messageId:6, sends:6, attempts:1}});
  const defRun = await rpc(defCp, {op:'watchdog'});
  assert.equal(defRun.watchdog.maxSends, 5);
  assert.ok(delivery(defCp, 'op-5').deadLettered !== true, 'دقیقاً ۵ هنوز باز می‌ماند');
  assert.equal(delivery(defCp, 'op-6').reason, 'sends-unacked-limit');

  const junkCp = binding({BOT_TOKEN:'fixture'});
  seed(junkCp, 'op-j', {id:'op-j', notification:{delivered:true, messageId:7, sends:9, attempts:1}});
  const junkRun = await rpc(junkCp, {op:'watchdog', maxSends:'9999'});
  assert.equal(junkRun.watchdog.maxSends, 100, 'مقادیر بی‌معنی روی ۱۰۰ گیره می‌شوند');
  assert.ok(delivery(junkCp, 'op-j').deadLettered !== true, 'با سقف گیره‌شدهٔ ۱۰، ارسال ۹ همچنان باز می‌ماند');
  const stray = await rpc(junkCp, {op:'watchdog', maxSends:'nonsense'});
  assert.equal(stray.watchdog.maxSends, 5, 'مقدار بی‌معنی بی‌خطا به پیش‌فرض ۵ برمی‌گردد');
});

test('هشداری با تلاش‌های خطای بیش از سقف ۶ مقدماتی هم توسط پایش بسته می‌شود (دفاع دوم)', async () => {
  const cp = binding({BOT_TOKEN:'fixture'});
  seed(cp, 'op-stuck', {id:'op-stuck', notification:{delivered:false, sends:0, attempts:7, nextAttemptAt:Date.now() + 1}});
  const r = await rpc(cp, {op:'watchdog', maxSends:5});
  assert.deepEqual(r.watchdog.closed, [{id:'op-stuck', reason:'attempts-exhausted'}]);
});

test('پایشِ سطح worker روی دیتاسنترهای واقعی اجرا می‌شود، اثر می‌گذارد و ردپا می‌گذارد', async () => {
  const e = environment();
  await e.KV.put('providers_123', JSON.stringify([provider]));
  const scope = await h.providerScope(provider, e);
  const eCtl = {...e, __accountScope: scope};
  const l = await h.controlCall(eCtl, '123', provider.id, {op:'acquire', resource:'42', operationId:'op-wdw-1'});
  assert.ok(l.ok);
  await h.controlCall(eCtl, '123', provider.id, {op:'dispatch', token:l.token, resource:'42', userId:'123', step:{action:'reboot', target:'42'}});
  await h.controlCall(eCtl, '123', provider.id, {op:'recover'});
  // تحویل را به‌صورت «بیش از سقفِ بدون ack» ثبت می‌کنیم (سناریوی تکرار ae46ffae).
  const stub = e.CONTROL_PLANE.get('v2:' + scope);
  const key = 'operation:op-wdw-1';
  const rec = stub.data.get(key);
  stub.data.set(key, {...rec, notification: {delivered:true, messageId:44, sends:9, attempts:2}});
  const calls = mockNetwork(() => new Response('{"ok":true,"result":{"message_id":1}}', {status:200}));
  await h.runDeliveryWatchdog(e);
  assert.equal(calls.length, 0, 'پایش خودش شبکه را صدا نمی‌زند');
  const after = stub.data.get(key);
  assert.equal(after.notification.deadLettered, true);
  assert.equal(after.notification.reason, 'sends-unacked-limit');
  const audit = await h.loadAudit('123', e);
  assert.ok(audit.ok && audit.audit.some(x => x.a === 'watchdog-limit' && x.to === 'sends-unacked-limit'), 'بسته‌شدن در دفتر ممیزی ثبت شود');
});
