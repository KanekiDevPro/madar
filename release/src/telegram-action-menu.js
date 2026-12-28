import {knownEnglishMessage} from './operation-messages.js';
import {botEnglish} from './bot-i18n.js';
const actionLabels = {
  reboot:'Restart', shutdown:'Shut down', poweron:'Power on', destroy:'Permanently delete', rebuild:'Rebuild',
  resize:'Resize', snapshot:'Take a snapshot', password_reset:'Reset root password', rename:'Rename',
  snaps:'Snapshots', enable_backups:'Enable backups', disable_backups:'Disable backups'
};
const actionRisks = {
  snapshot:['نگهداری اسنپ‌شات ممکن است هزینه داشته باشد.', 'Your provider may charge for snapshot storage.'],
  resize:['قیمت پلن تغییر می‌کند و ممکن است سرویس موقتاً قطع شود.', 'Check the new price. Resizing may interrupt your services.'],
  password_reset:['رمز فعلی root دیگر کار نخواهد کرد.', 'The current root password will stop working.'],
  rebuild:['نصب مجدد داده‌های دیسک سیستم‌عامل را پاک می‌کند. ابتدا بکاپ را بررسی کنید.', 'Rebuilding erases the system disk. Verify your backup first.'],
  shutdown:['سرویس‌های روی سرور قطع می‌شوند. ممکن است هزینهٔ منابع همچنان محاسبه شود.', 'Services will stop. Resource charges may continue.'],
  reboot:['سرویس‌ها تا پایان راه‌اندازی دوباره در دسترس نخواهند بود.', 'Services will be unavailable during the restart.'],
  enable_backups:['فعال کردن بکاپ ممکن است هزینهٔ جداگانه داشته باشد.', 'Enabling backups may incur additional charges.'],
  disable_backups:['ممکن است نسخه‌های موجود برای همیشه حذف شوند. پیش از ادامه، یک نسخهٔ مستقل را بررسی کنید.', 'Existing backups may be permanently deleted. Verify an independent copy before continuing.']
};
export function createTelegramActionMenu({ isValidCbProviderId, editTelegramMessage, cbExec, ACTION_NAMES, escapeHtml, cbInfo, getBasicDetails, setState, pvKey, getCatalog, availableFamilies, familyFromSlug, familyInfo, cbTag, rows1, familyLabel, awsArchOfType, sizeFamily, sizeFitsRegion, SIZE_PAGE_SIZE, awsArchLabel, chunk2 }){
async function showConfirmAction(chatId, messageId, action, id, extraInfo, param, env, providerId, userId) {
  const en = botEnglish(env);
  // Fail closed: unbound confirm dialogs cannot safely execute — fall back to
  // the server list instead of emitting an unbound exec/info button.
  if (!isValidCbProviderId(providerId)) {
    await editTelegramMessage(chatId, messageId, (en ? "❌ Choose an account and reopen the server list." : "❌ درخواست نامعتبر است (provider مشخص نیست)."), env, [[{ text: (en ? "📋 Servers" : "📋 لیست سرورها"), callback_data: "list_droplets" }]]);
    return;
  }
  const risk = actionRisks[action]?.[en ? 1 : 0];
  const cb = await cbExec(userId, providerId, action, id, param, env);
  const label = (en ? actionLabels : ACTION_NAMES)[action] || action;
  const lines = [
    '<b>' + escapeHtml(label) + '</b>',
    (en ? 'Server ID · ' : 'شناسهٔ سرور · ') + '<code>' + escapeHtml(id) + '</code>',
    extraInfo,
    risk && '\n⚠️ ' + risk,
    en ? '\nContinue?' : '\nادامه می‌دهید؟',
  ];
  await editTelegramMessage(chatId, messageId, lines.filter(Boolean).join('\n'), env, [[
    { text: label, callback_data: cb },
    { text: en ? 'Cancel' : 'انصراف', callback_data: await cbInfo(userId, providerId, id, env) }
  ]]);
}

async function startDestroyConfirm(chatId, messageId, userId, provider, id, env) {
  const en = botEnglish(env);
  const det = await getBasicDetails(provider, id, env);
  if (det.error || !det.name) return editTelegramMessage(chatId, messageId, `${en ? "❌ Could not read server details.\n" : "❌ خطا در دریافت اطلاعات سرور:\n"}${(en && knownEnglishMessage(det.message)) || det.message || (en ? "Server not found." : 'سرور یافت نشد.')}`, env, [[{ text: (en ? "🔙 List" : "🔙 لیست"), callback_data: "list_droplets" }]]);
  const ok = await setState(userId, { k: 'destroy', id, name: det.name, pv: pvKey(provider) }, env);
  if (!ok) return editTelegramMessage(chatId, messageId, (en ? "❌ Could not save the confirmation. Deletion is blocked." : "❌ ذخیره‌سازی KV ناموفق بود؛ حذف بدون تایید امن ممکن نیست."), env, [[{ text: (en ? "🔙 Back" : "🔙 بازگشت"), callback_data: await cbInfo(userId, provider.id, id, env) }]]);
  const text = `${en ? "⚠️ <b>Permanently delete server</b>\n\n🖥 Server · <b>" : "⚠️ <b>حذف دائمی سرور</b>\n\n🖥 سرور: <b>"}${escapeHtml(det.name)}</b>\n🆔 ID: <code>${escapeHtml(id)}${en ? "</code>\n\n🗑 All data will be permanently lost. This cannot be undone.\n\nSend the exact server name to confirm. Use /cancel to stop." : "</code>\n\nداده‌های این سرور حذف می‌شوند. این کار قابل بازگشت نیست.\n\nبرای حذف، نام سرور را دقیقاً همان‌طور که بالا نوشته شده بفرستید. برای لغو /cancel را بزنید."}`;
  await editTelegramMessage(chatId, messageId, text, env, [[{ text: (en ? "❌ Cancel" : "❌ انصراف"), callback_data: await cbInfo(userId, provider.id, id, env) }]]);
}

// ---------- تغییر سایز: مرحله ۱ (خانواده) ----------
async function showResizeFamilyMenu(chatId, messageId, provider, id, env, userId) {
  const en = botEnglish(env);
  const [cat, det] = await Promise.all([getCatalog(provider, env), getBasicDetails(provider, id, env)]);
  const region = det.error ? null : det.region;
  const fams = availableFamilies(cat, provider.type, region);
  if (!fams.length) return editTelegramMessage(chatId, messageId, (en ? "❌ No compatible plan found in this region." : "❌ سایزی برای این ریجن در کاتالوگ پیدا نشد."), env, [[{ text: (en ? "🔙 Back" : "🔙 بازگشت"), callback_data: await cbInfo(userId, provider.id, id, env) }]]);
  if (fams.length === 1) return showResizeSizes(chatId, messageId, provider, id, fams[0].f, env, 0, userId);
  const curFam = det.error ? null : familyFromSlug(provider.type, det.plan);
  const flat = [];
  for (const x of fams) {
    const info = familyInfo(provider.type, x.f);
    const price = x.minPrice != null ? `${en ? " — from $" : " — از $"}${x.minPrice}/mo` : '';
    flat.push({ text: `${info.icon} ${info.n}${price}${x.f === curFam ? (en ? " (current)" : ' (فعلی)') : ''}`, callback_data: await cbTag(userId, 'rszf', provider.id, id, x.f, env) });
  }
  const kb = rows1(flat); kb.push([{ text: (en ? "🔙 Back" : "🔙 بازگشت"), callback_data: await cbInfo(userId, provider.id, id, env) }]);
  let text = `${en ? "📏 <b>Resize</b>" : "📏 <b>تغییر سایز</b>"}${det.error ? '' : `${en ? "\nCurrent plan · <code>" : "\nپلن فعلی: <code>"}${escapeHtml(det.plan)}</code> (${escapeHtml(familyLabel(provider.type, curFam))})`}${en ? "\n\n<b>🧩 Select the target hardware family</b>\n" : "\n\n<b>🧩 نوع سخت‌افزار مقصد را انتخاب کنید:</b>\n"}`;
  for (const x of fams) { const info = familyInfo(provider.type, x.f); text += `\n${info.icon} <b>${escapeHtml(info.n)}</b>${en ? "" : " — " + escapeHtml(info.d)}`; }
  if (provider.type === 'do') text += `\n\nℹ️ در DO می‌توان بین Regular / Premium Intel / Premium AMD جابه‌جا شد (در همان ریجن).`;
  await editTelegramMessage(chatId, messageId, text, env, kb);
}
// ---------- تغییر سایز: مرحله ۲ (سایز داخل خانواده) ----------
async function showResizeSizes(chatId, messageId, provider, id, fam, env, page = 0, userId) {
  const en = botEnglish(env);
  const [cat, det] = await Promise.all([getCatalog(provider, env), getBasicDetails(provider, id, env)]);
  const region = det.error ? null : det.region;
  const curPlan = det.error ? null : det.plan;
  // AWS: فقط تایپ‌های هم‌معماری با نمونه‌ی فعلی (کراس x86_64/ARM بوت نمی‌شود)
  const archFilter = (provider.type === 'aws' && !det.error) ? (det.arch || awsArchOfType(det.plan)) : null;
  const sizes = cat.sizes.map((s, idx) => ({ s, idx })).filter(e => e.s.s !== curPlan && sizeFamily(provider.type, e.s) === fam && (!region || sizeFitsRegion(e.s, region)) && (!archFilter || awsArchOfType(e.s.s) === archFilter));
  if (!sizes.length) return editTelegramMessage(chatId, messageId, `${en ? "📏 <b>Choose a new size</b>\n🧩 Family · " : "📏 <b>انتخاب سایز جدید</b>\n🧩 نوع: "}${escapeHtml(familyLabel(provider.type, fam))}${en ? "\n\n❌ No other compatible size for this server in this region." : "\n\n❌ سایز سازگار دیگری برای این سرور/ریجن پیدا نشد."}`, env, [[{ text: (en ? "🔙 Hardware family" : "🔙 نوع سخت‌افزار"), callback_data: await cbTag(userId, 'menu_resize', provider.id, id, null, env) }, { text: (en ? "❌ Cancel" : "❌ انصراف"), callback_data: await cbInfo(userId, provider.id, id, env) }]]);
  const totalPages = Math.max(1, Math.ceil(sizes.length / SIZE_PAGE_SIZE));
  const p = Math.min(Math.max(0, page), totalPages - 1);
  const slice = sizes.slice(p * SIZE_PAGE_SIZE, p * SIZE_PAGE_SIZE + SIZE_PAGE_SIZE);
  const flat = [];
  for (const e of slice) {
    flat.push({ text: e.s.n, callback_data: await cbTag(userId, 'pick_resize', provider.id, id, e.s.s, env) }); // stable slug, never an index
  }
  const kb = rows1(flat);
  if (totalPages > 1) {
    const nav = [];
    if (p > 0) nav.push({ text: (en ? "◀️ Previous" : "◀️ قبلی"), callback_data: await cbTag(userId, 'rszpg', provider.id, id, `${fam}|${p - 1}`, env) });
    nav.push({ text: `📄 ${p + 1}/${totalPages}`, callback_data: "noop" });
    if (p < totalPages - 1) nav.push({ text: (en ? "Next ▶️" : "بعدی ▶️"), callback_data: await cbTag(userId, 'rszpg', provider.id, id, `${fam}|${p + 1}`, env) });
    kb.push(nav);
  }
  kb.push([{ text: (en ? "🔙 Hardware family" : "🔙 نوع سخت‌افزار"), callback_data: await cbTag(userId, 'menu_resize', provider.id, id, null, env) }, { text: (en ? "❌ Cancel" : "❌ انصراف"), callback_data: await cbInfo(userId, provider.id, id, env) }]);
  const cur = det.error ? '' : `${en ? "\nCurrent plan · <code>" : "\nپلن فعلی: <code>"}${escapeHtml(det.plan)}</code>${det.disk != null ? `${en ? " (disk " : " (دیسک "}${det.disk} GB)` : ''}`;
  const archNote = archFilter ? `${en ? "\n🔧 Only " : "\n🔧 فقط تایپ‌های "}${awsArchLabel(archFilter)}${en ? " instance types are shown." : " نمایش داده می‌شود."}` : '';
  const note = provider.type === 'do' ? (en ? "\n\nℹ️ DigitalOcean keeps the disk size. The new plan must support at least the current disk size." : "\n\nℹ️ DO: کوچک‌کردن فقط وقتی ممکن است که دیسک پلن جدید کمتر از دیسک فعلی نباشد (دیسک تغییر نمی‌کند).") : provider.type === 'aws' ? (en ? "\n\nℹ️ Changing the EC2 instance type requires a stop. Verify the final power state after resizing." : "\n\nℹ️ AWS: نمونه برای تغییر نوع باید متوقف شود؛ ربات خودش متوقف/روشن می‌کند.") : (en ? "\n\nℹ️ Linode requires the current disk to fit the smaller plan." : "\n\nℹ️ Linode: برای کوچک‌کردن، دیسک باید در پلن جدید جا شود.");
  await editTelegramMessage(chatId, messageId, `${en ? "📏 <b>Choose a new size</b>\n🧩 Family · " : "📏 <b>انتخاب سایز جدید</b>\n🧩 نوع: "}${escapeHtml(familyLabel(provider.type, fam))}${cur}${archNote}${note}`, env, kb);
}

async function showRebuildMenu(chatId, messageId, provider, id, env, userId) {
  const en = botEnglish(env);
  const cat = await getCatalog(provider, env);
  const flat = [];
  for (let idx = 0; idx < cat.images.length; idx++) {
    flat.push({ text: cat.images[idx].n, callback_data: await cbTag(userId, 'pick_rebuild', provider.id, id, cat.images[idx].s, env) }); // stable slug
  }
  const kb = chunk2(flat); kb.push([{ text: (en ? "🔙 Back" : "🔙 بازگشت"), callback_data: await cbInfo(userId, provider.id, id, env) }]);
  await editTelegramMessage(chatId, messageId, (en ? "🛠 Choose an operating system. Reinstalling erases all server data." : "🛠 انتخاب سیستم‌عامل (همه داده‌ها پاک می‌شود):"), env, kb);
}

return { startDestroyConfirm, showConfirmAction, showResizeFamilyMenu, showResizeSizes, showRebuildMenu };
}
