import test from 'node:test';
import assert from 'node:assert/strict';
import worker, { __testHooks as h } from '../src/worker.js';
import { environment, context, request, mockNetwork, provider as p } from './helpers.mjs';

const seed = async (e, list = [p, { ...p, id: 'dc_two', name: 'Audit-2' }]) => e.KV.put('providers_123', JSON.stringify(list));

test('dashboard leads with totals, then a readable card per datacenter', async () => {
  const e = environment(); await seed(e);
  const calls = mockNetwork(url => {
    if (url.includes('linode/instances')) return Response.json({ data: [{ id: 1, label: 'up-1', status: 'running' }, { id: 2, label: 'down-1', status: 'offline' }, { id: 3, label: 'trans-1', status: 'provisioning' }], pages: 1 });
    if (url.includes('/account')) return Response.json({ balance: '4.20', balance_uninvoiced: '12.40', updated: '2026-10-28T19:00:00Z' });
    return Response.json({ ok: false }, { status: 403 });
  });
  await h.showDashboard('999', 7, '123', e);
  const payload = JSON.parse(calls.filter(c => String(c.url).includes('editMessageText')).at(-1).body);
  const rows = payload.reply_markup.inline_keyboard;
  assert.match(payload.text, /🧮 <b>جمع:<\/b> 6 سرور · 🟢 2 فعال · 🔴 2 خاموش · 🟡 2 در حال تغییر · 💰 \$24\.80 ماه جاری · ⚠️ 2 هشدار/,'aggregate line sums across datacenters');
  assert.match(payload.text, /🟡 <b>Audit<\/b>/,'a datacenter with offline servers rides yellow, not panic-red');
  assert.match(payload.text, /🔴 خاموش: down-1/,'offline server names stay visible');
  assert.match(payload.text, /💰 \$12\.40/, 'per-datacenter month-to-date cost stays visible');
  assert.equal(rows[0][0].callback_data, 'all_status', 'refresh first');
  assert.deepEqual(rows[1].map(b => b.callback_data), ['dashsw_dc_audit', 'dashsw_dc_two'], 'provider buttons ride two per row');
  assert.equal(rows.at(-1)[0].callback_data, 'main_menu');
  assert.ok(rows.flat().every(b => !b.text.includes('در حال تغییر')), 'buttons stay short; details live in the text');
});

test('dashboard never shows zero for data it did not fetch', async () => {
  const e = environment(); await seed(e, [p]);
  const calls = mockNetwork(() => new Response('{broken', { status: 200 }));
  await h.showDashboard('999', 7, '123', e);
  const payload = JSON.parse(calls.filter(c => String(c.url).includes('editMessageText')).at(-1).body);
  assert.match(payload.text, /⚠️ خطا در دریافت وضعیت Audit/,'transport failure is visible, never a green row');
  assert.match(payload.text, /💰 —/, 'missing money shows as unknown, not $0');
  assert.doesNotMatch(payload.text, /\$0\.00/, 'no fake zero money');
  const rows = payload.reply_markup.inline_keyboard;
  assert.equal(rows.at(-2)[0].text, '💰 هزینه‌ها', 'no AWS section without AWS datacenters');
});

test('manage menu keeps one job per screen; add and AWS tools move to submenus', async () => {
  const e = environment(); await seed(e, [p]);
  const calls = mockNetwork(() => Response.json({ ok: true }));
  await h.showDatacentersMenu('999', 7, '123', e);
  const payload = JSON.parse(calls.filter(c => String(c.url).includes('editMessageText')).at(-1).body);
  const rows = payload.reply_markup.inline_keyboard;
  assert.equal(rows.at(-1)[0].callback_data, 'settings');
  assert.ok(rows.at(-2).length === 1 && rows.at(-2)[0].callback_data === 'add_dc_menu', 'add is one full-width button');
  assert.doesNotMatch(payload.text, /DigitalOcean/, 'provider add chips live in the submenu now');
  const calls2 = mockNetwork(() => Response.json({ ok: true }));
  await h.showAddDcMenu('999', 7, '123', e);
  const payload2 = JSON.parse(calls2.filter(c => String(c.url).includes('editMessageText')).at(-1).body);
  const rows2 = payload2.reply_markup.inline_keyboard;
  assert.match(payload2.text, /➕ <b>افزودن دیتاسنتر<\/b>/);
  assert.deepEqual(rows2.map(r => r.map(b => b.callback_data)), [['add_dc_do', 'add_dc_linode'], ['add_dc_aws', 'aws_add_all'], ['manage_dcs']], 'add submenu keeps provider chips together with a way back');
});

test('AWS tools submenu lists all three tools full-width and round-trips back', async () => {
  const aws = { id: 'dc_awsb', type: 'aws', name: 'AWS-1', region: 'us-east-1', token: 'fixture' };
  const e = environment(); await seed(e, [p, aws]);
  e.KV.data.set('active_provider_123', 'dc_audit');
  const calls = mockNetwork(() => Response.json({ ok: true }));
  await h.showDatacentersMenu('999', 7, '123', e);
  let payload = JSON.parse(calls.filter(c => String(c.url).includes('editMessageText')).at(-1).body);
  let rows = payload.reply_markup.inline_keyboard;
  assert.ok(rows.some(r => r.length === 1 && r[0].callback_data === 'aws_tools'), 'tools are one full-width button');
  const calls2 = mockNetwork(() => Response.json({ ok: true }));
  await h.showAwsToolsMenu('999', 7, '123', e);
  payload = JSON.parse(calls2.filter(c => String(c.url).includes('editMessageText')).at(-1).body);
  rows = payload.reply_markup.inline_keyboard;
  assert.match(payload.text, /🔧 <b>ابزار AWS<\/b>/);
  assert.deepEqual(rows.map(r => r.map(b => b.callback_data)), [['aws_health'], ['aws_rotate_pick'], ['aws_regions'], ['manage_dcs']], 'three tools, each on its own row');
});

test('aws_tools with no aws datacenter points at the add submenu, not dead ends', async () => {
  const e = environment(); await seed(e, [p]);
  const calls = mockNetwork(() => Response.json({ ok: true }));
  await h.showAwsToolsMenu('999', 7, '123', e);
  const payload = JSON.parse(calls.filter(c => String(c.url).includes('editMessageText')).at(-1).body);
  const rows = payload.reply_markup.inline_keyboard;
  assert.match(payload.text, /هیچ دیتاسنتر AWS متصل نیست/);
  assert.deepEqual(rows.map(r => r.map(b => b.callback_data)), [['add_dc_menu'], ['manage_dcs']]);
});
