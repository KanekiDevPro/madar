import {botEnglish} from './bot-i18n.js';
// Confirmation and receipt must quote the same regional override, including zero.
export function creationPrice(size,region){
  const monthly=size?.regionPrices?.[region]?.monthly;
  return monthly==null ? size?.p : Number(monthly);
}

export function createTelegramCreateMenu({ clearStateIfAny, editTelegramMessage, wizCb, chunk2, familyInfo, rows1, escapeHtml, familyLabel, sizeFitsRegion, sizeFamily, SIZE_PAGE_SIZE, stCount, stOk, buildAwsConfirmText, expandBatchNames }){
async function creationExpired(chatId, messageId, userId, env) {
  const en=botEnglish(env);
  await clearStateIfAny(userId, env);
  await editTelegramMessage(chatId, messageId, en?"❌ Creation session expired or account changed. Start again.":"❌ جریان ساخت منقضی شده یا دیتاسنتر تغییر کرده. لطفاً از اول شروع کنید.", env, [[{ text: en?"➕ Create server":"➕ ایجاد سرور", callback_data: "create_start" }], [{ text: en?"🔙 Main menu":"🔙 منوی اصلی", callback_data: "main_menu" }]]);
}
async function creationInvalid(chatId, messageId, userId, env) {
  const en=botEnglish(env);
  await clearStateIfAny(userId, env);
  await editTelegramMessage(chatId, messageId, en?"❌ Invalid creation options. Start again.":"❌ داده‌های ساخت نامعتبر است.", env, [[{ text: en?"🔙 Main menu":"🔙 منوی اصلی", callback_data: "main_menu" }]]);
}

// ---------- دکمه‌های ویزارد ساخت (متن دکمه‌ها HTML نیست؛ escape نمی‌شود) ----------
function regionButtons(cat, name, en=false) {
  const flat = cat.regions.map((r, idx) => ({ text: en && /[\u0600-\u06ff]/.test(r.n) ? r.s : r.n, callback_data: wizCb('wr', name, idx) }));
  const kb = chunk2(flat); kb.push([{ text: (en ? "❌ Cancel" : "❌ لغو"), callback_data: "wx" }]); return kb;
}
// دکمه‌های شیشه‌ای خانواده‌ی سخت‌افزار (یکی در هر ردیف، با «از $X/mo»)
function familyButtons(type, name, ridx, fams, en=false) {
  const flat = fams.map(x => {
    const info = familyInfo(type, x.f);
    const price = x.minPrice != null ? `${en ? " — from $" : " — از $"}${x.minPrice}/mo` : '';
    return { text: `${info.icon} ${info.n}${price}`, callback_data: wizCb('wt', name, ridx, x.f) };
  });
  const kb = rows1(flat);
  kb.push([{ text: (en ? "🔙 Change region" : "🔙 تغییر منطقه"), callback_data: wizCb('wx_region', name) }, { text: (en ? "❌ Cancel" : "❌ لغو"), callback_data: "wx" }]);
  return kb;
}
function buildFamilyText(type, name, region, fams, en=false) {
  let t = `${en ? "🏗 Name · <code>" : "🏗 نام: <code>"}${escapeHtml(name)}</code> | 📍 ${escapeHtml(en && /[\u0600-\u06ff]/.test(region.n) ? region.s : region.n)}${en ? "\n\n<b>🧩 Choose a hardware family (CPU)</b>\n" : "\n\n<b>🧩 نوع سخت‌افزار (CPU) را انتخاب کنید:</b>\n"}`;
  for (const x of fams) {
    const info = familyInfo(type, x.f);
    t += `\n${info.icon} <b>${escapeHtml(info.n)}</b>${en ? "" : "\n   " + escapeHtml(info.d)}\n`;
  }
  if (type === 'do') t += `\nℹ️ Premium ها دیسک NVMe و CPU نسل جدیدتر دارند و معمولاً ۱ تا ۲ دلار گران‌ترند.`;
  return t;
}
function buildSizeText(type, name, region, fam, en=false) {
  const famLine = fam ? `${en ? "\n🧩 Family · <b>" : "\n🧩 نوع: <b>"}${escapeHtml(familyLabel(type, fam))}</b>` : '';
  return `${en ? "🏗 Name · <code>" : "🏗 نام: <code>"}${escapeHtml(name)}</code> | 📍 ${escapeHtml(en && /[\u0600-\u06ff]/.test(region.n) ? region.s : region.n)}${famLine}${en ? "\n\nChoose a plan (vCPU | RAM | disk | monthly price)." : "\n\nسایز را انتخاب کنید (vCPU | RAM | Disk | قیمت ماهانه):"}`;
}
// فقط سایزهای سازگار با ریجن و (در صورت وجود) خانواده‌ی انتخاب‌شده — ایندکس‌ها به لیست کامل اشاره می‌کنند.
// اگر چیزی سازگار نیست، لیست ناسازگار نمایش داده نمی‌شود (قبلاً باگ بود). صفحه‌بندی برای سقف دکمه تلگرام.
function sizeButtons(cat, type, name, ridx, fam, page = 0, en=false) {
  const regionSlug = cat.regions[ridx]?.s;
  const entries = cat.sizes.map((s, idx) => ({ s, idx })).filter(e => sizeFitsRegion(e.s, regionSlug) && (!fam || sizeFamily(type, e.s) === fam));
  if (!entries.length) return null;
  const totalPages = Math.max(1, Math.ceil(entries.length / SIZE_PAGE_SIZE));
  const p = Math.min(Math.max(0, page), totalPages - 1);
  const slice = entries.slice(p * SIZE_PAGE_SIZE, p * SIZE_PAGE_SIZE + SIZE_PAGE_SIZE);
  const flat = slice.map(e => ({ text: e.s.n, callback_data: wizCb('ws', name, ridx, e.idx) }));
  const kb = rows1(flat);
  if (totalPages > 1) {
    const nav = [];
    if (p > 0) nav.push({ text: (en ? "◀️ Previous" : "◀️ قبلی"), callback_data: wizCb('wspg', name, ridx, fam || '-', p - 1) });
    nav.push({ text: `📄 ${p + 1}/${totalPages}`, callback_data: "noop" });
    if (p < totalPages - 1) nav.push({ text: (en ? "Next ▶️" : "بعدی ▶️"), callback_data: wizCb('wspg', name, ridx, fam || '-', p + 1) });
    kb.push(nav);
  }
  kb.push([{ text: (en ? "🔙 Hardware family" : "🔙 نوع سخت‌افزار"), callback_data: wizCb('wr', name, ridx) }, { text: (en ? "❌ Cancel" : "❌ لغو"), callback_data: "wx" }]);
  return kb;
}
function sizeEmptyKb(name, ridx, en=false) {
  return [[{ text: (en ? "🔙 Hardware family" : "🔙 نوع سخت‌افزار"), callback_data: wizCb('wr', name, ridx) }, { text: (en ? "❌ Cancel" : "❌ لغو"), callback_data: "wx" }]];
}
// ایندکس یا slug سایز را به رکورد کاتالوگ تبدیل می‌کند (سازگار با پیام‌های قدیمی در پرواز)
function resolveSize(cat, param) {
  if (param == null) return null;
  if (/^[0-9]+$/.test(String(param))) {
    const i = Number(param);
    return cat.sizes[i] || null;
  }
  return cat.sizes.find(x => x.s === param) || null;
}
function resolveImage(cat, param) {
  if (param == null) return null;
  if (/^[0-9]+$/.test(String(param))) {
    const i = Number(param);
    return cat.images[i] || null;
  }
  return cat.images.find(x => x.s === param) || null;
}
function imageButtons(cat, name, ridx, sidx, en=false) {
  const flat = cat.images.map((i, idx) => ({ text: i.n, callback_data: wizCb('wi', name, ridx, sidx, idx) }));
  const kb = chunk2(flat);
  kb.push([{ text: (en ? "🔙 Hardware" : "🔙 سخت‌افزار"), callback_data: wizCb('wr', name, ridx) }, { text: (en ? "❌ Cancel" : "❌ لغو"), callback_data: "wx" }]);
  return kb;
}
function ipv6Buttons(name, ridx, sidx, iidx,en=false) {
  return [
    [{ text: en?"✅ Yes":"✅ بله", callback_data: wizCb('wv', name, ridx, sidx, iidx, 1) }, { text: en?"❌ No":"❌ خیر", callback_data: wizCb('wv', name, ridx, sidx, iidx, 0) }],
    [{ text: en?"❌ Cancel":"❌ لغو", callback_data: "wx" }]
  ];
}
function passwordChoiceButtons(name, ridx, sidx, iidx, v,en=false) {
  return [
    [{ text: en?"🔑 Set password":"🔑 تنظیم رمز", callback_data: wizCb('wp|ask', name, ridx, sidx, iidx, v) }, { text: en?"⏭ Skip password":"⏭ بدون رمز", callback_data: wizCb('wp|skip', name, ridx, sidx, iidx, v) }],
    [{ text: en?"❌ Cancel":"❌ لغو", callback_data: "wx" }]
  ];
}
function confirmButtons(st, hasPassword, en=false) {
  const c = stCount(st);
  return [[{ text: en?"✅ Create":"✅ ایجاد کن", callback_data: wizCb('we', st.name, st.r, st.s, st.i, st.v, hasPassword ? 1 : 0, c) }, { text: en?"❌ Cancel":"❌ انصراف", callback_data: "wx" }]];
}
function buildConfirmText(type, cat, st, hasPassword, en=false) {
  if (!stOk(cat, st, type)) return en?"❌ Invalid confirmation details.":"❌ داده‌های تایید نامعتبر است.";
  if (type === 'aws') return buildAwsConfirmText(cat, st, null, null, en);
  const size = cat.sizes[st.s];
  const fam = sizeFamily(type, size);
  const cnt = stCount(st);
  // FIX(web-parity): quote the SELECTED region's price when the catalog has a
  // per-region override (DO: canonical US list price is not valid for FRA/
  // BLR/...; Linode: region_prices always). Unknown region price keeps base p.
  const selRegion = cat.regions[st.r] && cat.regions[st.r].s;
  const effP = creationPrice(size,selRegion);
  if(en){
    const lines=['✅ <b>Confirm creation</b>','Name: <code>'+escapeHtml(st.name)+'</code>'];
    if(cnt>1)lines.push('Count: '+cnt+' · '+expandBatchNames(type,st.name,cnt).map(escapeHtml).join(', '));
    lines.push('Region: '+escapeHtml(cat.regions[st.r].n),'CPU family: '+escapeHtml(fam),
      'Plan: '+escapeHtml(size.n)+' · <code>'+escapeHtml(size.s)+'</code>');
    if(size.d!=null)lines.push('Disk: '+size.d+' GB'+(type==='do'&&['i','a','o','u'].includes(fam)?' NVMe':''));
    if(size.tr!=null)lines.push('Monthly traffic: '+size.tr+' TB');
    lines.push('OS: '+escapeHtml(cat.images[st.i].n),'IPv6: '+(st.v==='1'?'enabled':'disabled'),
      'Password: '+(hasPassword?'provided':'none'));
    if(effP!=null)lines.push('Estimated monthly cost: ~$'+effP+(cnt>1?' × '+cnt+' = ~$'+(effP*cnt).toFixed(2):''));
    return lines.join('\n');
  }
  const priceLine = (effP != null && !size.n.includes('/mo')) ? `\n💰 هزینه ماهانه: ~$${effP}${cnt > 1 ? ` × ${cnt} = ~$${(effP * cnt).toFixed(2)}` : ''}` : (effP != null && size.n.includes('/mo') ? (cnt > 1 ? `\n💰 هزینه تقریبی مجموع: ~$${(effP * cnt).toFixed(2)}/mo (${cnt} عدد)` : `\n💰 هزینه ماهانه: ~$${effP}/mo`) : '');
  const diskLine = size.d != null ? `\n💽 دیسک: ${size.d} GB${(type === 'do' && (fam === 'i' || fam === 'a' || fam === 'o' || fam === 'u')) ? ' NVMe' : ''}` : '';
  const trLine = size.tr != null ? `\n📶 ترافیک ماهانه: ${size.tr} TB` : '';
  const countLine = cnt > 1 ? `\n🔢 تعداد: <b>${cnt}</b> (نام‌ها: ${expandBatchNames(type, st.name, cnt).map(n => `<code>${escapeHtml(n)}</code>`).join('، ')})` : '';
  return `✅ <b>تایید نهایی</b>\n\n📝 نام: <code>${escapeHtml(st.name)}</code>${countLine}\n📍 منطقه: ${escapeHtml(cat.regions[st.r].n)}\n🧩 نوع CPU: ${escapeHtml(familyLabel(type, fam))}\n💾 پلن: ${escapeHtml(size.n)}\n🔖 Slug: <code>${escapeHtml(size.s)}</code>${diskLine}${trLine}\n💿 OS: ${escapeHtml(cat.images[st.i].n)}\n🌐 IPv6: ${st.v === '1' ? 'فعال' : 'غیرفعال'}\n🔑 رمز: ${hasPassword ? 'دارد' : 'ندارد'}${priceLine}`;
}

return { confirmButtons, buildConfirmText, creationInvalid, ipv6Buttons, passwordChoiceButtons, regionButtons, resolveSize, resolveImage, creationExpired, buildFamilyText, familyButtons, sizeButtons, sizeEmptyKb, buildSizeText, imageButtons };
}
