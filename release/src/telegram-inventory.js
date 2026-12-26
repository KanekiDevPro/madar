import {botEnglish} from './bot-i18n.js';
import { readAdapterFor } from './provider-read.js';

export function createTelegramInventory({ editTelegramMessage, showAwsBilling, apiRequest, getLinodeAccountTransfer, hasTime, normalizeBillingSnapshot, escapeHtml, balanceLine, formatDate, showAwsList, LIST_PAGE_SIZE, normalizeServer, statusEmoji, truncate, cbInfo, chunk2, isValidServerId, getServerDetails, withAwsRotateKb, familyLabel, familyFromSlug, cbAsk, cbTag, lastErrorNote }){
// ---------- مالی ----------
async function showBilling(chatId, messageId, userId, provider, env) {
  await editTelegramMessage(chatId, messageId, (botEnglish(env)?"⏳ Calculating…":"⏳ محاسبه..."), env, []);
  if (provider.type === 'aws') return showAwsBilling(chatId, messageId, userId, provider, env);
  const isDO = provider.type === 'do';
  const adapter = readAdapterFor(provider.type);
  if (!adapter) return editTelegramMessage(chatId, messageId, "❌ دیتاسنتر پشتیبانی نمی‌شود.", env, [[{ text: (botEnglish(env)?"🔙 Menu":"🔙 منو"), callback_data: "main_menu" }]]);
  // The adapter owns the balance/prepayment endpoints; the prepayment probe
  // keeps its existing time budget here so a slow account read never waits on
  // a wallet read.
  const bal = await adapter.balance({
    request: (path, method = 'GET', body = null, extra = null, opts = null) => apiRequest(provider, path, method, body, env, extra, opts),
    transfer: () => getLinodeAccountTransfer(provider, env),
    probePrepay: hasTime(env, 6000)
  });
  if (bal.error) return editTelegramMessage(chatId, messageId, bal.message, env, [[{ text: (botEnglish(env)?"🔙 Menu":"🔙 منو"), callback_data: "main_menu" }]]);
  const res = bal.input;
  let text;
  if (isDO) {
    // account_balance: مثبت = بدهی، منفی = اعتبار | month_to_date_usage: مصرف ماه جاری
    // FIX(billing): show the prepayment wallet explicitly — an «Add funds»
    // top-up does NOT appear in account_balance until the invoice settles.
    const doSnap = normalizeBillingSnapshot('do', res, {});
    const doMtdTxt = doSnap.mtdUsage == null ? '—' : `$${doSnap.mtdUsage.toFixed(2)}`;
    const doProjTxt = doSnap.projectedEom ? (botEnglish(env)?`\n🔮 Month end forecast: <b>~$${doSnap.projectedEom.value.toFixed(2)}</b> (estimated)`:`\n🔮 برآورد پایان ماه: <b>~$${doSnap.projectedEom.value.toFixed(2)}</b> (تخمین)`) : '';
    const doPrepayTxt = doSnap.prepayBalance != null ? (botEnglish(env)?`\n💳 Prepayment credit: <b>$${doSnap.prepayBalance.toFixed(2)}</b>`:`\n💳 اعتبار پیش‌پرداخت (شارژ): <b>$${doSnap.prepayBalance.toFixed(2)}</b>`) : '';
    text = (botEnglish(env)?`💰 <b>Billing · ${escapeHtml(provider.name)} (DO)</b>\n\n${balanceLine(doSnap.balance,true)}${doPrepayTxt}\n📊 Month to date: <b>${doMtdTxt}</b>${doProjTxt}\n📅 Updated: <code>${escapeHtml(formatDate(res.generated_at) || '—')}</code>`:`💰 <b>وضعیت مالی ${escapeHtml(provider.name)} (DO)</b>\n\n${balanceLine(doSnap.balance)}${doPrepayTxt}\n📊 مصرف ماه جاری: <b>${doMtdTxt}</b>${doProjTxt}\n📅 به‌روزرسانی: <code>${escapeHtml(formatDate(res.generated_at) || '—')}</code>`);
  } else {
    // balance: مثبت = بدهی، منفی = اعتبار | balance_uninvoiced: مصرف ماه جاری (هنوز فاکتور نشده)
    const lnSnap = normalizeBillingSnapshot('linode', res, {});
    const lnMtdTxt = lnSnap.mtdUsage == null ? '—' : `$${lnSnap.mtdUsage.toFixed(2)}`;
    // FIX(billing): Linode's balance_uninvoiced IS the current-month invoice
    // estimate; label it as such and surface promotional credit too.
    const lnInvTxt = lnSnap.invoiceEstimate != null ? (botEnglish(env)?`\n🧾 Estimated invoice: <b>$${lnSnap.invoiceEstimate.toFixed(2)}</b>`:`\n🧾 برآورد فاکتور جاری: <b>$${lnSnap.invoiceEstimate.toFixed(2)}</b>`) : '';
    const lnPromoTxt = lnSnap.promoCreditRemaining != null ? (botEnglish(env)?`\n🎁 Promotional credit: <b>$${lnSnap.promoCreditRemaining.toFixed(2)}</b>${lnSnap.promoOriginalCredit != null ? ` remaining from <b>$${lnSnap.promoOriginalCredit.toFixed(2)}</b> (from promotion details)` : ' (original amount unknown)'}`:`\n🎁 کردیت پروموشن: <b>$${lnSnap.promoCreditRemaining.toFixed(2)}</b>${lnSnap.promoOriginalCredit != null ? ` باقی‌مانده از اعتبار اولیهٔ <b>$${lnSnap.promoOriginalCredit.toFixed(2)}</b> (تشخیص از توضیحات پروموشن)` : ' (مبلغ اولیه نامشخص)'}`) : '';
    text = (botEnglish(env)?`💰 <b>Billing · ${escapeHtml(provider.name)} (Linode)</b>\n\n${balanceLine(lnSnap.balance,true)}${lnPromoTxt}\n📊 Unbilled usage: <b>${lnMtdTxt}</b>${lnInvTxt}`:`💰 <b>وضعیت مالی ${escapeHtml(provider.name)} (Linode)</b>\n\n${balanceLine(lnSnap.balance)}${lnPromoTxt}\n📊 مصرف دوره جاری (فاکتورنشده): <b>${lnMtdTxt}</b>${lnInvTxt}`);
    if (hasTime(env, 5000)) {
      const tr = await getLinodeAccountTransfer(provider, env);
      if (tr) {
        const pct = tr.quotaGb > 0 ? ((tr.usedGb / tr.quotaGb) * 100).toFixed(1) : '—';
        text += (botEnglish(env)?`\n\n📶 <b>Monthly transfer pool</b>\nUsed: <b>${tr.usedGb} GB</b> of <b>${tr.quotaGb} GB</b> (${pct}%)${tr.billableGb > 0 ? `\n⚠️ Billable overage: ${tr.billableGb} GB` : ''}`:`\n\n📶 <b>استخر ترافیک ماه</b>\nمصرف: <b>${tr.usedGb} GB</b> از <b>${tr.quotaGb} GB</b> (${pct}%)${tr.billableGb > 0 ? `\n⚠️ ترافیک مازاد قابل‌فاکتور: ${tr.billableGb} GB` : ''}`);
      } else {
        // Silence read as «مصرف صفر». Say the number is unknown instead.
        text += (botEnglish(env)?`\n\n📶 <b>Monthly transfer pool</b>\nℹ️ Unavailable due to invalid API response. This does not mean zero usage.`:`\n\n📶 <b>استخر ترافیک ماه</b>\nℹ️ خوانده نشد — این عدد صفر نیست؛ پاسخ API معتبر نبود.`);
      }
    }
  }
  await editTelegramMessage(chatId, messageId, text, env, [[{ text: (botEnglish(env)?"🔄 Refresh":"🔄 بروزرسانی"), callback_data: "billing_menu" }], [{ text: (botEnglish(env)?"🔙 Menu":"🔙 منو"), callback_data: "main_menu" }]]);
}

// ---------- لیست سرورها ----------
async function showDropletList(chatId, messageId, provider, env, page = 1, userId) {
  await editTelegramMessage(chatId, messageId, (botEnglish(env)?"⏳ Loading servers…":"⏳ دریافت لیست سرورها..."), env, []);
  if (provider.type === 'aws') return showAwsList(chatId, messageId, provider, env, userId);
  const isDO = provider.type === 'do';
  const res = await apiRequest(provider,
    isDO ? `/droplets?per_page=${LIST_PAGE_SIZE}&page=${page}` : `/linode/instances?page_size=${LIST_PAGE_SIZE}&page=${page}`,
    'GET', null, env);
  if (res.error) return editTelegramMessage(chatId, messageId, res.message, env, [[{ text: (botEnglish(env)?"🔙 Menu":"🔙 منو"), callback_data: "main_menu" }]]);
  const serversData = isDO ? res.droplets : res.data;
  if (!serversData || serversData.length === 0) {
    return editTelegramMessage(chatId, messageId, page > 1 ? (botEnglish(env)?"📭 No servers on this page.":"📭 سروری در این صفحه نیست.") : (botEnglish(env)?"📭 No servers found.":"📭 سروری یافت نشد."), env, [[{ text: (botEnglish(env)?"➕ Create server":"➕ ایجاد سرور"), callback_data: "create_start" }], [{ text: (botEnglish(env)?"🔙 Menu":"🔙 منو"), callback_data: "main_menu" }]]);
  }
  let totalPages = isDO ? (Number(res.meta?.total || 0) > 0 ? Math.ceil(Number(res.meta.total) / LIST_PAGE_SIZE) : page) : (Number(res.pages) || page);
  totalPages = Math.max(1, Math.min(totalPages, 50));
  const cur = Math.min(Math.max(1, page), totalPages);

  const flat = [];
  for (const s of serversData) {
    const norm = normalizeServer(s, provider.type);
    let label = `${statusEmoji(norm.status)} ${truncate(norm.name, 24)}`;
    if (norm.ip && (label + ` | ${norm.ip}`).length <= 60) label += ` | ${norm.ip}`;
    flat.push({ text: label, callback_data: await cbInfo(userId, provider.id, norm.id, env) });
  }
  const kb = chunk2(flat);
  const nav = [];
  if (cur > 1) nav.push({ text: (botEnglish(env)?"◀️ Previous":"◀️ قبلی"), callback_data: `list_page_${cur - 1}` });
  if (totalPages > 1) nav.push({ text: `📄 ${cur}/${totalPages}`, callback_data: "noop" });
  if (cur < totalPages) nav.push({ text: (botEnglish(env)?"Next ▶️":"بعدی ▶️"), callback_data: `list_page_${cur + 1}` });
  if (nav.length) kb.push(nav);
  kb.push([{ text: (botEnglish(env)?"🔄 Refresh":"🔄 بروزرسانی"), callback_data: `list_page_${cur}` }, { text: (botEnglish(env)?"🔙 Menu":"🔙 منو"), callback_data: "main_menu" }]);
  await editTelegramMessage(chatId, messageId, (botEnglish(env)?`<b>🖥 Servers</b>\n🌐 Active account: ${escapeHtml(provider.name)} (${provider.type.toUpperCase()})\n🕒 ${escapeHtml(formatDate(new Date().toISOString()))}\n\nSelect a server to manage it.`:`<b>🖥 لیست سرورها</b>\n🌐 دیتاسنتر فعال: ${escapeHtml(provider.name)} (${provider.type.toUpperCase()})\n🕒 ${escapeHtml(formatDate(new Date().toISOString()))}\n\nبرای مدیریت، سرور را انتخاب کنید:`), env, kb);
}

// ---------- جزئیات سرور ----------
async function showDropletInfo(chatId, messageId, provider, id, env, userId) {
  if (!isValidServerId(id)) return editTelegramMessage(chatId, messageId, "❌ شناسه سرور نامعتبر است.", env, [[{ text: (botEnglish(env)?"🔙 List":"🔙 لیست"), callback_data: "list_droplets" }]]);
  await editTelegramMessage(chatId, messageId, (botEnglish(env)?"⏳ Loading server details…":"⏳ دریافت جزئیات سرور..."), env, []);
  const d = await getServerDetails(provider, id, env);
  if (d.error) return editTelegramMessage(chatId, messageId, `❌ خطا:\n${d.message}`, env, withAwsRotateKb(d.message, [[{ text: (botEnglish(env)?"🔙 List":"🔙 لیست"), callback_data: "list_droplets" }]], provider));

  const statusLine = d.status === 'active' ? (botEnglish(env)?"🟢 Running":'🟢 روشن (Running)') : d.status === 'off' ? (botEnglish(env)?"🔴 Off":'🔴 خاموش (Off)') : `🟡 در حال تغییر (${escapeHtml(String(d.status))})`;
  const trafficLabel = provider.type === 'do' ? '📶 Traffic (observed-period estimate; not billing)' : provider.type === 'aws' ? '📶 Traffic (CloudWatch)' : (botEnglish(env)?"📊 Transfer (this month)":'📊 Transfer (ماه جاری)');
  const trafficLine = `${trafficLabel}: <code>${['ok','partial'].includes(d.trafficState) ? escapeHtml(d.trafficDisplay) : escapeHtml(d.trafficMeta?.reasonMessage || 'Unavailable')}</code>`;
  const famLabel = (d.plan && d.plan !== 'N/A') ? familyLabel(provider.type, familyFromSlug(provider.type, d.plan)) : null;

  let text = `<b>📊 ${escapeHtml(d.name)}</b>\n`;
  text += `🌐 <b>DC:</b> ${escapeHtml(provider.name || '—')} (${provider.type.toUpperCase()})\n`;
  text += `━━━━━━━━━━━━━━━\n`;
  text += `🆔 <b>ID:</b> <code>${escapeHtml(d.id)}</code>\n`;
  text += `📡 <b>Status:</b> ${statusLine}\n`;
  text += `\n<b>🌐 Network</b>\n━━━━━━━━━━━━━━━\n`;
  text += `🌐 <b>IPv4:</b> <code>${escapeHtml(d.ip || (botEnglish(env)?"None":'ندارد'))}</code>\n`;
  text += `🌐 <b>IPv6:</b> <code>${escapeHtml(d.ipv6 || (botEnglish(env)?"None":'ندارد'))}</code>\n`;
  if (provider.type === 'aws') {
    if (d.privateIp) text += `🔒 <b>Private IP:</b> <code>${escapeHtml(d.privateIp)}</code>\n`;
    if (d.publicDns) text += `🌍 <b>Public DNS:</b> <code>${escapeHtml(d.publicDns)}</code>\n`;
    if (d.az) text += `📌 <b>AZ:</b> <code>${escapeHtml(d.az)}</code>\n`;
    if (d.keyName) text += `🔑 <b>Key Pair:</b> <code>${escapeHtml(d.keyName)}</code>\n`;
  }
  text += `${trafficLine}\n`;
  text += `\n<b>⚙️ Resources</b>\n━━━━━━━━━━━━━━━\n`;
  if (famLabel) text += `🧩 <b>CPU Type:</b> ${escapeHtml(famLabel)}\n`;
  text += `🧮 <b>CPU:</b> <code>${d.cpu != null ? escapeHtml(d.cpu) + ' vCPU' : '—'}</code>\n`;
  text += `🧠 <b>RAM:</b> <code>${d.ram != null ? escapeHtml(d.ram) + ' GB' : '—'}</code>\n`;
  text += `💾 <b>Disk:</b> <code>${d.disk != null ? escapeHtml(d.disk) + ' GB' : '—'}</code>\n`;
  text += `\n<b>💿 System</b>\n━━━━━━━━━━━━━━━\n`;
  text += `📍 <b>Region:</b> ${escapeHtml((d.location && d.location.flag) || '🌐')} <code>${escapeHtml((d.location && d.location.regionName) || d.region || 'N/A')}</code> (<code>${escapeHtml(d.region || 'N/A')}</code>)\n`;
  text += `💿 <b>OS:</b> <code>${escapeHtml(d.os || 'N/A')}</code>\n`;
  text += `⚙️ <b>Plan:</b> <code>${escapeHtml(d.plan || 'N/A')}</code>\n`;
  if (d.priceMonthly != null) text += `💰 <b>هزینه:</b> <code>${d.priceApprox === false ? `$${d.priceMonthly}` : `~$${d.priceMonthly}`}/ماه</code>\n`;
  text += `\n<b>🛡️ Backup</b>\n━━━━━━━━━━━━━━━\n`;
  text += `💽 <b>Backups:</b> ${d.backups ? '✅ Enabled' : '❌ Disabled'}\n`;
  text += `\n<b>📅 Information</b>\n━━━━━━━━━━━━━━━\n`;
  text += `📅 <b>Created:</b> <code>${escapeHtml(formatDate(d.createdAt) || '—')}</code>\n`;
  text += `🔄 <b>Last Checked:</b> <code>${escapeHtml(formatDate(d.lastChecked))}</code>\n`;

  const kb = [];
  const isAwsInfo = provider.type === 'aws';
  const pid = provider.id;
  if (d.status === 'active') {
    kb.push([{ text: (botEnglish(env)?"🔄 Restart":"🔄 ری‌استارت"), callback_data: await cbAsk(userId, pid, 'reboot', id, env) }, { text: (botEnglish(env)?"⛔️ Power off":"⛔️ خاموش"), callback_data: await cbAsk(userId, pid, 'shutdown', id, env) }]);
    kb.push(isAwsInfo ? [{ text: (botEnglish(env)?"📏 Resize":"📏 تغییر سایز"), callback_data: await cbTag(userId, 'menu_resize', pid, id, null, env) }] : [{ text: (botEnglish(env)?"📏 Resize":"📏 تغییر سایز"), callback_data: await cbTag(userId, 'menu_resize', pid, id, null, env) }, { text: (botEnglish(env)?"🛠 Rebuild":"🛠 نصب مجدد"), callback_data: await cbTag(userId, 'menu_rebuild', pid, id, null, env) }]);
  } else if (d.status === 'off') {
    kb.push([{ text: (botEnglish(env)?"⚡️ Power on":"⚡️ روشن"), callback_data: await cbAsk(userId, pid, 'poweron', id, env) }]);
    kb.push(isAwsInfo ? [{ text: (botEnglish(env)?"📏 Resize":"📏 تغییر سایز"), callback_data: await cbTag(userId, 'menu_resize', pid, id, null, env) }] : [{ text: (botEnglish(env)?"📏 Resize":"📏 تغییر سایز"), callback_data: await cbTag(userId, 'menu_resize', pid, id, null, env) }, { text: (botEnglish(env)?"🛠 Rebuild":"🛠 نصب مجدد"), callback_data: await cbTag(userId, 'menu_rebuild', pid, id, null, env) }]);
  } // وضعیت انتقالی: بدون دکمه‌های پاور
  kb.push(isAwsInfo ? [{ text: (botEnglish(env)?"✏️ Rename":"✏️ تغییر نام"), callback_data: await cbAsk(userId, pid, 'rename', id, env) }, { text: (botEnglish(env)?"📸 Snapshot":"📸 اسنپ‌شات"), callback_data: await cbAsk(userId, pid, 'snapshot', id, env) }] : [{ text: (botEnglish(env)?"✏️ Rename":"✏️ تغییر نام"), callback_data: await cbAsk(userId, pid, 'rename', id, env) }, { text: (botEnglish(env)?"📸 Snapshot":"📸 اسنپ‌شات"), callback_data: await cbAsk(userId, pid, 'snapshot', id, env) }, { text: (botEnglish(env)?"🔑 Reset password":"🔑 ریست رمز"), callback_data: await cbAsk(userId, pid, 'password_reset', id, env) }]);
  if (!isAwsInfo) kb.push([{ text: d.backups ? (botEnglish(env)?"🔴 Disable backups":"🔴 خاموش کردن بکاپ") : (botEnglish(env)?"🟢 Enable backups":"🟢 روشن کردن بکاپ"), callback_data: await cbAsk(userId, pid, d.backups ? 'disable_backups' : 'enable_backups', id, env) }]);
  kb.push([{ text: (botEnglish(env)?"🗂 Snapshots":"🗂 لیست اسنپ‌شات‌ها"), callback_data: await cbTag(userId, 'snaps', pid, id, null, env) }]);
  kb.push([{ text: (botEnglish(env)?"Operation history":"تاریخچهٔ عملیات"), callback_data: await cbTag(userId, 'timeline', pid, id, null, env) }]);
  kb.push([{ text: (botEnglish(env)?"🗑 Delete":"🗑 حذف"), callback_data: await cbAsk(userId, pid, 'destroy', id, env) }, { text: (botEnglish(env)?"🔄 Refresh":"🔄 به‌روزرسانی"), callback_data: await cbInfo(userId, pid, id, env) }]);
  kb.push([{ text: (botEnglish(env)?"🔙 List":"🔙 لیست"), callback_data: "list_droplets" }]);
  text += await lastErrorNote(userId, env);
  await editTelegramMessage(chatId, messageId, text, env, kb);
}

return { showBilling, showDropletInfo, showDropletList };
}
