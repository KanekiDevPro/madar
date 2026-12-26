import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/worker.js';
import {binding,environment,mockNetwork} from './helpers.mjs';
import {classifyDeliveryFailure,deliveryDelayMs,parseRetryAfterSeconds} from '../src/control-plane.js';

const rpc = (cp,b) => cp.get(cp.idFromName('fixture')).fetch('https://control/',{method:'POST',body:JSON.stringify(b)}).then(r=>r.json());
const actor = cp => { cp.get(cp.idFromName('fixture')); return cp.actors.get(cp.idFromName('fixture')); };
const delivery = cp => cp.actors.get(cp.idFromName('fixture')).data.get('operation:op-1')?.notification || {};
const seedWarning = async (cp, extra = {}) => {
  const a = actor(cp);
  a.data.set('operation:op-1', {id:'op-1', serverId:'42', userId:'123', providerId:'dc_1', state:'unknown', warning:'Operation interrupted or completion unverified', reviewed:false, ts:new Date().toISOString(), steps:[], ...extra});
  return a;
};
const tgOk = '{"ok":true,"result":{"message_id":777}}';

test('delivery failure classification separates permanent rejections from transient outages',()=>{
  assert.equal(classifyDeliveryFailure(403,'{"ok":false,"description":"Forbidden: bot was blocked by the user"}'),'permanent');
  assert.equal(classifyDeliveryFailure(400,'{"ok":false,"description":"Bad Request: chat not found"}'),'permanent');
  assert.equal(classifyDeliveryFailure(429,'{"ok":false,"error_code":429,"parameters":{"retry_after":17}}'),'transient');
  assert.equal(classifyDeliveryFailure(500,'{"ok":false,"description":"Internal Server Error"}'),'transient');
  assert.equal(classifyDeliveryFailure(0,'network'),'transient');
  assert.equal(parseRetryAfterSeconds('{"parameters":{"retry_after":17}}'),17);
  assert.equal(parseRetryAfterSeconds('no hint here'),null);
  const first = deliveryDelayMs(1,null), second = deliveryDelayMs(2,null), capped = deliveryDelayMs(9,null);
  assert.ok(first >= 60000 && first < 75000, 'first retry waits about a minute');
  assert.ok(second > first, 'backoff grows with attempts');
  assert.equal(capped,600000,'backoff is capped');
  assert.equal(deliveryDelayMs(1,17),17000,'a provider retry_after wins over backoff');
});

test('a delivered warning is recorded and never sent twice',async()=>{
  const cp = binding({BOT_TOKEN:'fixture'});
  await seedWarning(cp);
  const calls = mockNetwork(()=>new Response(tgOk,{status:200}));
  await actor(cp).actor.alarm();
  assert.equal(calls.filter(c=>c.url.includes('sendMessage')).length,1,'one delivery attempt');
  assert.equal(delivery(cp).delivered,true);
  assert.equal(delivery(cp).messageId,777);
  assert.equal(delivery(cp).attempts,1);
  await actor(cp).actor.alarm();
  assert.equal(calls.filter(c=>c.url.includes('sendMessage')).length,1,'a delivered warning is not resent');
});

test('a full Telegram acknowledgment with a long echoed message closes the warning once',async()=>{
  const cp = binding({BOT_TOKEN:'fixture'});
  const a = await seedWarning(cp);
  const calls = mockNetwork((url, options) => Response.json({
    ok:true, result:{message_id:888, chat:{id:123}, text:JSON.parse(options.body).text.repeat(10)}
  }));
  await a.actor.alarm();
  assert.equal(delivery(cp).delivered,true);
  assert.equal(delivery(cp).messageId,888);
  assert.equal(delivery(cp).lastError,null);
  assert.equal(delivery(cp).nextAttemptAt,null);
  await a.actor.alarm();
  assert.equal(calls.length,1);
  assert.match(JSON.parse(calls[0].body).text,/تأیید نشده/);
});

test('malformed acknowledgments still retry and a legacy create warning is localized without rewriting evidence',async()=>{
  const cp = binding({BOT_TOKEN:'fixture'});
  const a = await seedWarning(cp,{warning:'Operation interrupted', serverId:'create'});
  const calls = mockNetwork(()=>new Response('{"ok":true,"result":{"message_id":888,'));
  await a.actor.alarm();
  assert.ok(delivery(cp).nextAttemptAt > Date.now());
  const text = JSON.parse(calls[0].body).text;
  assert.match(text,/ساخت سرور/);
  assert.doesNotMatch(text,/Operation interrupted|create|خاموش/);
  const {warnings} = await rpc(cp,{op:'warnings',userId:'123'});
  assert.match(warnings[0].warning,/ساخت سرور/);
  assert.equal(a.data.get('operation:op-1').warning,'Operation interrupted');
});

test('another alarm during a live operation does not send a premature warning',async()=>{
  const cp = binding({BOT_TOKEN:'fixture'});
  const {token} = await rpc(cp,{op:'acquire',resource:'42',operationId:'op-1'});
  await rpc(cp,{op:'dispatch',resource:'42',token,userId:'123'});
  const calls = mockNetwork(()=>new Response(tgOk));
  await actor(cp).actor.alarm();
  assert.equal(calls.length,0);
  assert.equal(delivery(cp).attempts,undefined);
  assert.match(actor(cp).data.get('operation:op-1').warning,/تأیید نشده/);
  await rpc(cp,{op:'pending',resource:'42',token});
  await rpc(cp,{op:'settle',resource:'42',token});
  await rpc(cp,{op:'release',resource:'42',token});
  await actor(cp).actor.alarm();
  assert.equal(calls.length,0);
});

test('a permanent rejection is dead-lettered instead of retried forever',async()=>{
  const cp = binding({BOT_TOKEN:'fixture'});
  await seedWarning(cp);
  const calls = mockNetwork(()=>new Response('{"ok":false,"description":"Forbidden: bot was blocked by the user"}',{status:403}));
  await actor(cp).actor.alarm();
  assert.equal(delivery(cp).deadLettered,true);
  assert.equal(delivery(cp).reason,'permanent');
  assert.ok(!cp.actors.get('fixture').alarmAt(),'a dead-lettered warning schedules no further alarm');
  await actor(cp).actor.alarm();
  assert.equal(calls.filter(c=>c.url.includes('sendMessage')).length,1,'no retry after a permanent rejection');
});

test('a transient failure retries with backoff and only when it is due',async()=>{
  const cp = binding({BOT_TOKEN:'fixture'});
  await seedWarning(cp);
  const calls = mockNetwork(()=>new Response('{"ok":false,"description":"Internal Server Error"}',{status:500}));
  await actor(cp).actor.alarm();
  const first = delivery(cp);
  assert.equal(first.delivered,undefined);
  assert.equal(first.attempts,1);
  assert.ok(first.nextAttemptAt > Date.now(),'a transient failure is rescheduled in the future');
  assert.ok(calls.filter(c=>c.url.includes('sendMessage')).length === 1);
  await actor(cp).actor.alarm();
  assert.equal(delivery(cp).attempts,1,'a pass before nextAttemptAt does not attempt again');
  // Make the retry due, then succeed.
  const a = actor(cp);
  a.data.set('operation:op-1',{...a.data.get('operation:op-1'),notification:{...delivery(cp),nextAttemptAt:Date.now()-1}});
  mockNetwork(()=>new Response(tgOk,{status:200}));
  await a.actor.alarm();
  assert.equal(delivery(cp).attempts,2);
  assert.equal(delivery(cp).delivered,true);
  assert.equal(delivery(cp).nextAttemptAt,null);
});

test('exhausted attempts are dead-lettered rather than retried forever',async()=>{
  const cp = binding({BOT_TOKEN:'fixture'});
  await seedWarning(cp,{notification:{attempts:5,nextAttemptAt:Date.now()-1}});
  const calls = mockNetwork(()=>new Response('{"ok":false,"description":"Internal Server Error"}',{status:500}));
  await actor(cp).actor.alarm();
  assert.equal(delivery(cp).attempts,6);
  assert.equal(delivery(cp).deadLettered,true);
  assert.equal(delivery(cp).reason,'attempts-exhausted');
  await actor(cp).actor.alarm();
  assert.equal(calls.filter(c=>c.url.includes('sendMessage')).length,1);
});

test('a reviewed warning is never delivered',async()=>{
  const cp = binding({BOT_TOKEN:'fixture'});
  await seedWarning(cp,{reviewed:true});
  const calls = mockNetwork(()=>new Response(tgOk,{status:200}));
  await actor(cp).actor.alarm();
  assert.equal(calls.filter(c=>c.url.includes('sendMessage')).length,0);
  assert.equal(delivery(cp).delivered,undefined);
});

test('warnings expose delivery state so an operator can see a dead letter',async()=>{
  const cp = binding({BOT_TOKEN:'fixture'});
  await seedWarning(cp,{notification:{attempts:2,deadLettered:true,reason:'permanent',lastError:'bot was blocked'}});
  const r = await rpc(cp,{op:'warnings',userId:'123'});
  assert.equal(r.warnings.length,1);
  assert.equal(r.warnings[0].notification.delivered,false);
  assert.equal(r.warnings[0].notification.deadLettered,true);
  assert.equal(r.warnings[0].notification.reason,'permanent');
  assert.equal(r.warnings[0].notification.attempts,2);
});

test('the intake ledger dedupes redeliveries and keeps an interrupted run visible',async()=>{
  const cp = binding();
  assert.equal((await rpc(cp,{op:'intake',id:'9001',kind:'message',userId:'123'})).ok,true);
  assert.equal((await rpc(cp,{op:'intake',id:'9001',kind:'message',userId:'123'})).reason,'processing','an in-flight intake is not reprocessed');
  assert.equal((await rpc(cp,{op:'intakedone',id:'9001'})).ok,true);
  assert.equal((await rpc(cp,{op:'intake',id:'9001',kind:'message',userId:'123'})).reason,'duplicate','a completed intake is not reprocessed');
  assert.equal((await rpc(cp,{op:'intake',id:'9002',kind:'callback',userId:'123'})).ok,true);
  assert.equal((await rpc(cp,{op:'intakestale',afterMs:60000})).total,0,'a just-claimed intake is not reported as stale');
  // Backdate the unfinished row: it becomes visible for review.
  const a = actor(cp);
  a.data.set('intake:9002',{...a.data.get('intake:9002'),receivedAt:Date.now()-600000});
  assert.deepEqual((await rpc(cp,{op:'intakestale',afterMs:60000})).stale.map(s=>s.id),['9002']);
  assert.equal((await rpc(cp,{op:'intakedone',id:'9002'})).ok,true);
  assert.equal((await rpc(cp,{op:'intakestale',afterMs:60000})).total,0,'a completed intake is never stale');
  assert.equal((await rpc(cp,{op:'intakedone',id:'9999'})).ok,false);
});

test('retention prunes only completed intakes and never an interrupted one',async()=>{
  const cp = binding();
  const a = actor(cp);
  const now = Date.now();
  a.data.set('intake:done-old',{id:'done-old',status:'done',receivedAt:now-8*86400000});
  a.data.set('intake:done-new',{id:'done-new',status:'done',receivedAt:now-1000});
  a.data.set('intake:processing-old',{id:'processing-old',status:'processing',receivedAt:now-8*86400000});
  for (let i=0;i<21;i++) await rpc(cp,{op:'retention'});
  assert.equal(a.data.has('intake:done-old'),false,'a completed intake past the window ages out');
  assert.equal(a.data.has('intake:done-new'),true,'a recent intake is kept for dedupe');
  assert.equal(a.data.has('intake:processing-old'),true,'an interrupted intake is evidence and is never pruned');
});

// --- worker level: the webhook entry itself ------------------------------------

function webhookEnv(){ return {...environment(), CONTROL_PLANE:binding({BOT_TOKEN:'fixture'})}; }
async function deliverUpdate(env, update){
  const waited = [];
  const response = await worker.fetch(new Request('https://audit.invalid/', {method:'POST', headers:{'Content-Type':'application/json','X-Telegram-Bot-Api-Secret-Token':'fixture-secret'}, body:JSON.stringify(update)}), env, {waitUntil:p=>waited.push(p)});
  await Promise.all(waited);
  return response;
}
const updateOf = id => ({update_id:id, message:{message_id:id, from:{id:123}, chat:{id:123,type:'private'}, text:'/cancel'}});

test('a redelivered webhook update is processed once and recorded as done',async()=>{
  const env = webhookEnv();
  const shared = () => { env.CONTROL_PLANE.get(env.CONTROL_PLANE.idFromName('v2:auth-v2')); return env.CONTROL_PLANE.actors.get('v2:auth-v2').data; };
  const calls = mockNetwork(()=>new Response(tgOk,{status:200}));
  assert.equal((await deliverUpdate(env, updateOf(4242))).status,200);
  const sent = calls.filter(c=>c.url.includes('sendMessage')).length;
  assert.equal(sent,1,'the command runs once');
  assert.equal(shared().get('intake:4242').status,'done','the intake is durably marked done');
  await deliverUpdate(env, updateOf(4242));
  assert.equal(calls.filter(c=>c.url.includes('sendMessage')).length,1,'a Telegram redelivery is not executed twice');
});

test('an interrupted intake is never replayed by a later webhook delivery',async()=>{
  const env = webhookEnv();
  // Simulate a handler that died mid-flight: the row stayed in `processing`.
  const rpcShared = b => env.CONTROL_PLANE.get(env.CONTROL_PLANE.idFromName('v2:auth-v2')).fetch('https://control/',{method:'POST',body:JSON.stringify(b)}).then(r=>r.json());
  await rpcShared({op:'intake',id:'7777',kind:'message',userId:'123'});
  const calls = mockNetwork(()=>new Response(tgOk,{status:200}));
  assert.equal((await deliverUpdate(env, updateOf(7777))).status,200);
  assert.equal(calls.filter(c=>c.url.includes('sendMessage')).length,0,'the command must not run again without operator review');
  const sharedData = () => { env.CONTROL_PLANE.get(env.CONTROL_PLANE.idFromName('v2:auth-v2')); return env.CONTROL_PLANE.actors.get('v2:auth-v2').data; };
  sharedData().set('intake:7777',{...sharedData().get('intake:7777'),receivedAt:Date.now()-600000});
  const stale = await rpcShared({op:'intakestale',afterMs:60000});
  assert.equal(stale.total,1,'the interrupted intake stays visible for review');
  assert.equal(sharedData().get('intake:7777').status,'processing','the interrupted intake is never marked done by a redelivery');
});
