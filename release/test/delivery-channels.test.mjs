// Plan Task 7 — multi-channel warning delivery (FINDINGS row 02). The primary
// Telegram chat, optional extra chats (DELIVERY_CHAT_IDS) and an optional
// webhook (DELIVERY_WEBHOOK_URL, optional HMAC via DELIVERY_WEBHOOK_SECRET)
// fan out per warning round. All channels share ONE backoff and ONE sends
// counter so the watchdog cap spans every channel.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { binding } from './helpers.mjs';

function seedWarning(actor, id, { sends = 0, userId = '123' } = {}) {
  actor.data.set('operation:' + id, {
    id, userId, providerId: 'dc_one', serverId: 'srv-1',
    state: 'unknown', warning: 'fixture warning', reviewed: false, steps: [],
    notification: { nextAttemptAt: Date.now() - 60000, attempts: 0, sends },
  });
}

function captureNetwork({ telegram, webhook }) {
  const tg = [], hooks = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (u.includes('api.telegram.org')) {
      const body = JSON.parse(opts.body);
      tg.push(String(body.chat_id));
      return telegram(body.chat_id, opts);
    }
    if (u.startsWith('https://hook.test')) {
      hooks.push({ url: u, headers: opts.headers, body: opts.body });
      return webhook(opts);
    }
    return realFetch ? realFetch(url, opts) : Response.json({ ok: true });
  };
  return { tg, hooks, restore: () => { globalThis.fetch = realFetch; } };
}

test('a warning fans out to every configured chat and the webhook', async () => {
  const cp = binding({ BOT_TOKEN: 'fixture', DELIVERY_CHAT_IDS: '111,222', DELIVERY_WEBHOOK_URL: 'https://hook.test/x' });
  const actor = cp.get('campaign-delivery');
  seedWarning(actor, 'd-1');
  const net = captureNetwork({
    telegram: () => Response.json({ ok: true, result: { message_id: 7 } }),
    webhook: () => new Response('', { status: 200 }),
  });
  try { await actor.actor.alarm(); } finally { net.restore(); }
  assert.deepEqual(net.tg, ['123', '111', '222'], 'primary chat first, then every extra chat');
  assert.equal(net.hooks.length, 1, 'the webhook receives the warning');
  assert.match(String(net.hooks[0].body), /fixture warning/);
  const rec = actor.data.get('operation:d-1');
  assert.equal(rec.notification.delivered, true);
  assert.equal(rec.notification.sends, 4, 'every real send across all four channel targets counts toward the shared cap');
});

test('sends cap counts across channels, not per channel', async () => {
  const cp = binding({ BOT_TOKEN: 'fixture', DELIVERY_CHAT_IDS: '111,222', DELIVERY_WEBHOOK_URL: 'https://hook.test/x' });
  const actor = cp.get('campaign-delivery');
  seedWarning(actor, 'd-2', { sends: 4 });
  const net = captureNetwork({
    telegram: () => Response.json({ ok: true, result: { message_id: 8 } }),
    webhook: () => new Response('', { status: 200 }),
  });
  try { await actor.actor.alarm(); } finally { net.restore(); }
  const rec = actor.data.get('operation:d-2');
  assert.equal(rec.notification.sends, 8, 'one round of four channel targets adds four sends');
  const wd = await actor.fetch('https://control/', { method: 'POST', body: JSON.stringify({ op: 'watchdog', maxSends: 5 }) }).then(r => r.json());
  assert.equal(wd.watchdog.closedCount, 1, 'the cap fires on the cross-channel total');
  assert.equal(wd.watchdog.closed[0].reason, 'sends-unacked-limit');
});

test('settled channels are never re-sent while a transient channel retries', async () => {
  const cp = binding({ BOT_TOKEN: 'fixture', DELIVERY_WEBHOOK_URL: 'https://hook.test/x' });
  const actor = cp.get('campaign-delivery');
  seedWarning(actor, 'd-4');
  let webhookCalls = 0, checkpoint;
  const net = captureNetwork({
    telegram: () => Response.json({ ok: true, result: { message_id: 9 } }),
    webhook: () => {
      if (++webhookCalls === 1) {
        checkpoint = actor.data.get('operation:d-4').notification;
        return Response.json({}, {status:503});
      }
      return new Response('', {status:200});
    },
  });
  try {
    await actor.actor.alarm();
    let rec = actor.data.get('operation:d-4');
    assert.notEqual(rec.notification.delivered, true, 'an unsettled channel keeps the record pending');
    rec.notification.nextAttemptAt = Date.now() - 1000; // time passes
    actor.data.set('operation:d-4', rec);
    await actor.actor.alarm();
  } finally { net.restore(); }
  assert.equal(checkpoint.channels.telegram[0].messageId, 9, 'persist Telegram success before waiting on the webhook');
  assert.equal(net.tg.length, 1, 'the delivered chat is not re-sent');
  assert.equal(webhookCalls, 2, 'only the transient webhook retries');
  const rec = actor.data.get('operation:d-4');
  assert.equal(rec.notification.delivered, true);
  assert.equal(rec.notification.messageId, 9);
  assert.equal(rec.notification.sends, 3);
});

test('webhook permanent rejection dead-letters without touching telegram sends', async () => {
  const cp = binding({ BOT_TOKEN: 'fixture', DELIVERY_WEBHOOK_URL: 'https://hook.test/x' });
  const actor = cp.get('campaign-delivery');
  seedWarning(actor, 'd-3');
  const net = captureNetwork({
    telegram: () => Response.json({ ok: false, description: 'bot was blocked' }, { status: 403 }),
    webhook: () => new Response('gone', { status: 403 }),
  });
  try { await actor.actor.alarm(); } finally { net.restore(); }
  assert.equal(net.tg.length, 1, 'telegram is attempted exactly once — the webhook rejection adds no extra sends');
  const rec = actor.data.get('operation:d-3');
  assert.equal(rec.notification.deadLettered, true);
  assert.equal(rec.notification.reason, 'permanent');
  assert.equal(rec.notification.sends, 2, 'both channel sends are counted once, then it stops');
});
