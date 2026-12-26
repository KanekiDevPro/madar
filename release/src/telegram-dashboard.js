import {botEnglish} from './bot-i18n.js';
import { readAdapterFor } from './provider-read.js';

export function createTelegramDashboard({ escapeHtml, awsHealthOf, loadAwsHealth, hasTime, listServersForStatus, awsNormalize, normalizeServer, loadAwsBill, awsAgeText, apiRequest, noteError, getLinodeAccountTransfer, getProviders, editTelegramMessage, loadSchedSnap, safeKvGet, formatDate, awsRegionName, truncate, lastErrorNote }){
// ---------- وضعیت همه سرورها ----------
// ---------- داشبورد: کارتِ هر دیتاسنتر ----------
// فقط خواندن (KV/API بدون هیچ نوشتن). دادهٔ ساختاریافته جدا از متن ساخته می‌شود
// تا سطر جمعِ بالا و دکمه‌های پایین از همان داده ترکیب شوند.
async function dashProviderRow(userId, p, mon, schedN, env) {
  const card = {
    name: p.name,
    type: p.type.toUpperCase(),
    region: p.type === 'aws' ? p.region : null,
    up: 0, down: 0, trans: 0,
    listed: false, apiError: false, invalid: !!(p.tokenError || p.awsInvalid),
    moneyUsd: null, moneyNote: '', debt: false,
    trafficPct: null, sched: schedN || 0, offNames: [], health: null,
  };
  const offenders = [];
  if (card.invalid) {
    offenders.push((botEnglish(env)?`🔴 Invalid credentials for ${escapeHtml(p.name)}`:`🔴 اعتبار نامعتبر در ${escapeHtml(p.name)}`));
    return { card, offenders };
  }
  if (p.type === 'aws') card.health = awsHealthOf(p, await loadAwsHealth(p.id, env), env);
  if (hasTime(env, 12000)) {
    try {
      const res = await listServersForStatus(p, env);
      if (res.error) card.apiError = true;
      else {
        card.listed = true;
        const list = p.type === 'do' ? (res.droplets || []) : p.type === 'aws' ? (res.list || []) : (res.data || []);
        for (const raw of list) {
          const norm = p.type === 'aws' ? awsNormalize(raw, p.region) : normalizeServer(raw, p.type);
          if (norm.status === 'active') card.up++;
          else if (norm.status === 'off') { card.down++; if (card.offNames.length < 3) card.offNames.push(norm.name || String(norm.id || '?')); }
          else card.trans++;
        }
      }
    } catch { card.apiError = true; }
  }
  if (card.apiError) offenders.push((botEnglish(env)?`⚠️ Status unavailable for ${escapeHtml(p.name)}`:`⚠️ خطا در دریافت وضعیت ${escapeHtml(p.name)}`));
  if (card.offNames.length) offenders.push((botEnglish(env)?`🔴 off: ${card.offNames.map(x => escapeHtml(x)).join(', ')} (${escapeHtml(p.name)})`:`🔴 خاموش: ${card.offNames.map(x => escapeHtml(x)).join(', ')} (${escapeHtml(p.name)})`));
  try {
    if (p.type === 'aws') {
      const b = await loadAwsBill(userId, p, env);
      if (b && Number.isFinite(b.mtdUnblended)) { card.moneyUsd = b.mtdUnblended; card.moneyNote = b.updatedAt ? ` (${awsAgeText(b.updatedAt)})` : ''; }
    } else if (hasTime(env, 6000)) {
      const bres = await readAdapterFor(p.type).balance({ request: path => apiRequest(p, path, 'GET', null, env) });
      if (!bres.error && Number.isFinite(bres.mtd)) card.moneyUsd = bres.mtd;
    }
  } catch (e) { await noteError(userId, 'status:billing', e, env); }
  try {
    if (mon && mon.debt && mon.debt[p.id]) { card.debt = true; offenders.push((botEnglish(env)?`🔴 Unpaid balance for ${escapeHtml(p.name)}`:`🔴 بدهی پرداخت‌نشده در ${escapeHtml(p.name)}`)); }
  } catch (e) { await noteError(userId, 'status:debt', e, env); }
  if (p.type === 'linode' && hasTime(env, 6000)) {
    try {
      const tr = await getLinodeAccountTransfer(p, env);
      if (tr && tr.quotaGb > 0) {
        card.trafficPct = Math.round(tr.usedGb / tr.quotaGb * 100);
        if (card.trafficPct >= 80) offenders.push((botEnglish(env)?`📶 Traffic ${escapeHtml(p.name)}: ${card.trafficPct}% of quota`:`📶 ترافیک ${escapeHtml(p.name)}: ${card.trafficPct}% از سقف`));
      }
    } catch (e) { await noteError(userId, 'status:transfer', e, env); }
  }
  if (card.health && (card.health.s === 'auth' || card.health.s === 'broken' || card.health.s === 'missing' || card.health.s === 'perm')) {
    offenders.push(`${card.health.icon} ${card.health.text} (${escapeHtml(p.name)})`);
  }
  return { card, offenders };
}

function dashCardEmoji(card) {
  if (card.invalid || card.debt) return '🔴';
  if (card.health && (card.health.s === 'auth' || card.health.s === 'broken' || card.health.s === 'missing')) return '🔴';
  if (card.apiError || card.offNames.length || (card.trafficPct != null && card.trafficPct >= 80)) return '🟡';
  if (card.health && card.health.s === 'perm') return '🟡';
  return '🟢';
}

async function showDashboard(chatId, messageId, userId, env) {
  const providers = await getProviders(userId, env);
  if (!providers.length) return editTelegramMessage(chatId, messageId, (botEnglish(env)?"📊 No connected cloud accounts yet.":"📊 هنوز دیتاسنتری متصل نیست."), env, [[{ text: (botEnglish(env)?"🌐 Manage accounts":"🌐 مدیریت دیتاسنترها"), callback_data: "manage_dcs" }], [{ text: (botEnglish(env)?"🔙 Main menu":"🔙 منوی اصلی"), callback_data: "main_menu" }]]);
  await editTelegramMessage(chatId, messageId, (botEnglish(env)?"⏳ Loading status…":"⏳ جمع‌آوری وضعیت..."), env, []);
  const [schedAll, monRaw, activeId] = await Promise.all([loadSchedSnap(userId, env), safeKvGet(`mon_state_${userId}`, env), safeKvGet(`active_provider_${userId}`, env)]);
  let mon = null;
  try { mon = monRaw ? JSON.parse(monRaw) : null; } catch (e) { await noteError(userId, 'monitor:state-read', e, env); }
  const schedCount = {};
  for (const c of Object.values(schedAll || {})) {
    if (c && c.enabled && c.pid) schedCount[c.pid] = (schedCount[c.pid] || 0) + 1;
  }
  const rows = await Promise.all(providers.map(p => dashProviderRow(userId, p, mon, schedCount[p.id] || 0, env)));
  // سطر جمعِ بالا: کل زیرساخت در یک نگاه؛ دادهٔ نرسیده هرگز به‌عنوان صفر شبیه‌سازی نمی‌شود.
  let totUp = 0, totDown = 0, totTrans = 0, moneySum = 0, moneyKnown = 0, unlisted = false;
  for (const r of rows) {
    const c = r.card;
    totUp += c.up; totDown += c.down; totTrans += c.trans;
    if (Number.isFinite(c.moneyUsd)) { moneySum += c.moneyUsd; moneyKnown++; }
    if (!c.listed && !c.invalid) unlisted = true;
  }
  const warnTotal = rows.reduce((n, r) => n + r.offenders.length, 0);
  let text = (botEnglish(env)?`📊 <b>Dashboard</b> — 🕒 ${escapeHtml(formatDate(new Date().toISOString()))}`:`📊 <b>داشبورد</b> — 🕒 ${escapeHtml(formatDate(new Date().toISOString()))}`);
  text += (botEnglish(env)?`\n🧮 <b>Totals:</b> ${totUp + totDown + totTrans} servers · 🟢 ${totUp} active · 🔴 ${totDown} off${totTrans ? ` · 🟡 ${totTrans} transitioning` : ''}${moneyKnown ? ` · 💰 $${moneySum.toFixed(2)} this month` : ''}${warnTotal ? ` · ⚠️ ${warnTotal} alerts` : ''}`:`\n🧮 <b>جمع:</b> ${totUp + totDown + totTrans} سرور · 🟢 ${totUp} فعال · 🔴 ${totDown} خاموش${totTrans ? ` · 🟡 ${totTrans} در حال تغییر` : ''}${moneyKnown ? ` · 💰 $${moneySum.toFixed(2)} ماه جاری` : ''}${warnTotal ? ` · ⚠️ ${warnTotal} هشدار` : ''}`);
  if (unlisted) text += (botEnglish(env)?"\n🕒 Some providers were skipped this cycle. Refresh to check again.":'\n🕒 (بخشی از دیتاسنترها در این چرخه به‌روزرسانی نشد — «به‌روزرسانی» را تکرار کنید)');
  const offenders = [];
  for (let i = 0; i < rows.length; i++) {
    const c = rows[i].card, o = rows[i].offenders, active = providers[i].id === activeId;
    text += `\n\n${dashCardEmoji(c)} <b>${escapeHtml(c.name)}</b>${active ? ' 🎯' : ''} <i>(${escapeHtml(c.type)}${c.region ? ` · ${escapeHtml(awsRegionName(c.region))}` : ''})</i>`;
    if (c.invalid) text += (botEnglish(env)?"\n   ⚠️ Cannot decrypt credentials. Reconnect or rotate the key.":'\n   ⚠️ اعتبار ذخیره‌شده قابل رمزگشایی نیست — ثبت/چرخش کلید لازم است.');
    else if (c.apiError) text += (botEnglish(env)?"\n   ⚠️ Could not retrieve server status.":'\n   ⚠️ خطا در دریافت وضعیت سرورها.');
    else if (c.listed) {
      const parts = (botEnglish(env)?[`🖥 ${c.up + c.down + c.trans} servers`, `${c.up} on`]:[`🖥 ${c.up + c.down + c.trans} سرور`, `${c.up} روشن`]);
      if (c.down) parts.push((botEnglish(env)?`${c.down} off`:`${c.down} خاموش`));
      if (c.trans) parts.push((botEnglish(env)?`${c.trans} transitioning`:`${c.trans} در حال تغییر`));
      text += `\n   ${parts.join(' · ')}`;
    } else if (unlisted) text += (botEnglish(env)?"\n   🕒 No status update this cycle.":'\n   🕒 وضعیت سرورها در این چرخه جدید نشد.');
    const moneyParts = [Number.isFinite(c.moneyUsd) ? `💰 $${c.moneyUsd.toFixed(2)}${c.moneyNote}` : '💰 —'];
    if (c.trafficPct != null) moneyParts.push((botEnglish(env)?`📶 ${c.trafficPct}% of transfer limit${c.trafficPct >= 80 ? ' ⚠️' : ''}`:`📶 ${c.trafficPct}% از سقف ترافیک${c.trafficPct >= 80 ? ' ⚠️' : ''}`));
    if (c.sched) moneyParts.push((botEnglish(env)?`⏰ ${c.sched} schedules`:`⏰ ${c.sched} زمان‌بندی`));
    text += `\n   ${moneyParts.join(' · ')}`;
    if (c.debt) text += (botEnglish(env)?"\n   💳 Unpaid balance!":'\n   💳 بدهی پرداخت‌نشده!');
    if (c.offNames.length) text += (botEnglish(env)?`\n   🔴 off: ${c.offNames.map(x => escapeHtml(x)).join(', ')}`:`\n   🔴 خاموش: ${c.offNames.map(x => escapeHtml(x)).join(', ')}`);
    if (c.health) text += `\n   🔑 ${escapeHtml(c.health.text)}`;
    for (const w of o.slice(0, 3)) offenders.push(w);
  }
  if (offenders.length) {
    text += (botEnglish(env)?"\n\n⚠️ <b>Needs attention</b>":'\n\n⚠️ <b>نیاز توجه:</b>');
    for (const o of offenders.slice(0, 5)) text += '\n• ' + o;
  }
  const kb = [];
  kb.push([{ text: (botEnglish(env)?"🔄 Refresh":"🔄 به‌روزرسانی"), callback_data: "all_status" }]);
  for (let i = 0; i < providers.length; i += 2) kb.push(providers.slice(i, i + 2).map(p => ({ text: `🖥 ${truncate(p.name, 18)}`, callback_data: `dashsw_${p.id}` })));
  if (providers.some(p => p.type === 'aws')) kb.push([{ text: (botEnglish(env)?"💰 Billing":"💰 هزینه‌ها"), callback_data: "billing_menu" }, { text: (botEnglish(env)?"🩺 AWS health":"🩺 سلامت AWS"), callback_data: "aws_health" }]);
  else kb.push([{ text: (botEnglish(env)?"💰 Billing":"💰 هزینه‌ها"), callback_data: "billing_menu" }]);
  kb.push([{ text: (botEnglish(env)?"🔙 Main menu":"🔙 منوی اصلی"), callback_data: "main_menu" }]);
  // Every dashboard line closes its own tags, so cutting at a line break keeps
  // the HTML valid; a mid-tag cut would make Telegram drop all formatting.
  if (text.length > 3800) { const cut = text.lastIndexOf('\n', 3800); text = text.slice(0, cut > 0 ? cut : 3800) + "\n…"; }
  text += await lastErrorNote(userId, env);
  await editTelegramMessage(chatId, messageId, text, env, kb);
}

return { showDashboard };
}
