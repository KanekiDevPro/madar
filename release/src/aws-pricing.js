import { sha256Hex } from './security.js';
export function createAwsPricing({ awsKeys, safeKvGet, safeKvPut, isValidDateISO, escapeHtml, editTelegramMessage, showBilling, refreshAwsAccount, sendTelegramMessage, setState, clearState, daysUntil }){
// =====================================================================================
// بخش صورت‌حساب AWS (V7.4) — Cost Explorer + Free Tier، کش روزانه، بدون secret در KV.
// هر فراخوانی GetCostAndUsage حدود ۰.۰۱$ هزینه دارد → رفرش خودکار روزی یک بار + دستی.
// =====================================================================================
const AWSBILL_TTL = 72000;        // کش ۲۰ ساعته
const AWSBILL_MIN_INTERVAL = 300; // حداقل فاصله رفرش دستی (۵ دقیقه)

// Phase 8.8: AWS billing cache is scoped per provider/account context so one
// AWS context can never reuse another's Cost Explorer snapshot. Writes go to
// the scoped key; reads fall back to the pre-8.8 legacy key for compatibility.
async function awsbillCacheKey(provider, env) {
  const id = provider && provider.id ? String(provider.id) : 'default';
  return 'awsbill_v2_'+id+'_'+await sha256Hex(awsKeys(env,provider).id||id);
}
async function loadAwsBill(userId, provider, env) {
  const raw=await safeKvGet(await awsbillCacheKey(provider,env),env);
  if(!raw)return null;try{return JSON.parse(raw);}catch{return null;}
}
async function saveAwsBill(userId, provider, cache, env) {
  return safeKvPut(await awsbillCacheKey(provider,env),JSON.stringify(cache),env,AWSBILL_TTL);
}
async function loadAwsBillCfg(userId, env) {
  const raw = await safeKvGet(`awsbillcfg_${userId}`, env);
  if (!raw) return null;
  try {
    const c = JSON.parse(raw);
    if (!c || !(Number(c.total) > 0) || !isValidDateISO(c.expiry)) return null;
    return { total: Number(c.total), expiry: c.expiry };
  } catch { return null; }
}
async function saveAwsBillCfg(userId, cfg, env) {
  return safeKvPut(`awsbillcfg_${userId}`, JSON.stringify(cfg), env);
}
function awsAgeText(updatedAt) {
  if (!updatedAt) return 'هرگز';
  const ms = Date.now() - new Date(updatedAt).getTime();
  if (!Number.isFinite(ms) || ms < 0) return 'نامشخص';
  const m = Math.floor(ms / 60000);
  if (m < 1) return 'لحظاتی پیش';
  if (m < 60) return `${m} دقیقه پیش`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} ساعت پیش`;
  return `${Math.floor(h / 24)} روز پیش`;
}
const NL10 = String.fromCharCode(10);
function renderAwsBilling(provider, cache, cfg) {
  const L = [];
  L.push(`💰 <b>وضعیت مالی ${escapeHtml(provider.name)} (AWS)</b>`);
  L.push('');
  if (cache && cache.ok && !cache.error) {
    if(cache.creditRemaining!=null){
      L.push(`💳 ماندهٔ grantهای گزارش‌شده: <b>$${Number(cache.creditRemaining).toFixed(2)}</b> — مشروط به سرویس، اشتراک و انقضا؛ وجه نقد نیست.`);
      for(const c of cache.credits||[])L.push(`• ${escapeHtml(c.id)}: ${c.remaining==null?'—':escapeHtml(c.remaining)} ${escapeHtml(c.currency||'')} | ${escapeHtml(c.status||'')} | انقضا ${escapeHtml(c.expiry||'—')}`);
    }else L.push('💳 ماندهٔ credit دریافت نشد؛ AWS_ACCOUNT_ID و billing:GetCredits را بررسی کنید. سقف دستی برای محاسبهٔ مانده استفاده نمی‌شود.');
    if (cache.mtdUnblended != null) {
      L.push(`📊 هزینه ماه جاری: <b>$${cache.mtdUnblended.toFixed(2)}</b>${cache.mtdAmortized != null ? ` (استهلاکی $${cache.mtdAmortized.toFixed(2)})` : ''}`);
    }
    if (cache.freeTop && cache.freeTop.length) {
      L.push(`🎁 Free Tier (${cache.freeCount} مورد):`);
      for (const f of cache.freeTop.slice(0, 5)) {
        const pct = Math.round(f.pctForecast * 100);
        L.push(`• ${escapeHtml(f.service)} — ${pct}% پیش‌بینی (${f.forecast}/${f.limit} ${escapeHtml(f.unit)})${pct >= 90 ? ' ⚠️' : ''}`);
      }
    } else if (cache.freeCount === 0) {
      L.push(`🎁 Free Tier: مورد فعالی نیست.`);
    }
    if (cache.partial) L.push(`ℹ️ بخشی از داده‌ها ناقص است؛ رفرش بعدی کامل می‌شود.`);
    L.push(`🕒 بروزرسانی: ${awsAgeText(cache.updatedAt)}`);
  } else if (cache && cache.error) {
    L.push(`⚠️ آخرین خوانش ناموفق بود:`);
    L.push(cache.error);
    L.push(`با «🔄 بروزرسانی هزینه» دوباره تلاش کنید.`);
  } else {
    L.push(`هنوز خوانده نشده است.`);
    L.push(`با «🔄 بروزرسانی هزینه» مصرف ماه، کردیت مصرف‌شده و وضعیت Free Tier را بخوانید.`);
    L.push(`(داده‌های Cost Explorer حدود یک روز تاخیر دارند.)`);
  }
  return L.join(NL10);
}
async function showAwsBilling(chatId, messageId, userId, provider, env) {
  await editTelegramMessage(chatId, messageId, "⏳ محاسبه...", env, []);
  const [cache, cfg] = await Promise.all([loadAwsBill(userId, provider, env), loadAwsBillCfg(userId, env)]);
  const kb = [
    [{ text: "🔄 بروزرسانی هزینه", callback_data: "aws_bill_refresh" }, { text: "⚙️ تنظیم کردیت", callback_data: "aws_bill_cfg" }],
    [{ text: "🔙 منو", callback_data: "main_menu" }]
  ];
  await editTelegramMessage(chatId, messageId, renderAwsBilling(provider, cache, cfg), env, kb);
}
async function runAwsBillRefresh(chatId, messageId, userId, provider, env) {
  if (provider.type !== 'aws') return showBilling(chatId, messageId, userId, provider, env);
  const cur = await loadAwsBill(userId, provider, env);
  if (cur && cur.updatedAt) {
    const ageSec = (Date.now() - new Date(cur.updatedAt).getTime()) / 1000;
    if (Number.isFinite(ageSec) && ageSec < AWSBILL_MIN_INTERVAL) {
      const cfg0 = await loadAwsBillCfg(userId, env);
      return editTelegramMessage(chatId, messageId, renderAwsBilling(provider, cur, cfg0) + `${NL10}ℹ️ برای صرفه‌جویی، cache و بودجهٔ استعلام برای همهٔ aliasها و مدیران ساعتی است.`, env, [[{ text: "🔙 منو", callback_data: "main_menu" }]]);
    }
  }
  await editTelegramMessage(chatId, messageId, "⏳ خواندن صورت‌حساب AWS (چند ثانیه طول می‌کشد)...", env, []);
  const cache = await refreshAwsAccount(userId,provider,env);
  if (cache.ok || cache.mtdUnblended != null || (cache.freeTop && cache.freeTop.length)) {
    await saveAwsBill(userId, provider, cache, env);
    return showAwsBilling(chatId, messageId, userId, provider, env);
  }
  return editTelegramMessage(chatId, messageId, `❌ خواندن صورت‌حساب ناموفق بود:
${cache.error || 'خطای نامشخص'}`, env, [[{ text: "🔄 تلاش مجدد", callback_data: "aws_bill_refresh" }], [{ text: "🔙 منو", callback_data: "main_menu" }]]);
}
async function handleAwsBillCfgText(userId, chatId, messageId, text, state, env) {
  const backKb = [[{ text: "❌ انصراف", callback_data: "billing_menu" }]];
  const t = text.trim();
  if (state.step === 'total') {
    const v = Number(t.replace(',', '.'));
    if (!Number.isFinite(v) || v <= 0 || v > 1000000) {
      return sendTelegramMessage(chatId, "❌ عدد معتبر نیست. سقف کردیت دلاری را ارسال کنید (مثلاً 119.72):", env, backKb);
    }
    const total = Math.round(v * 100) / 100;
    await setState(userId, { k: 'bill_cfg', step: 'expiry', total }, env);
    return sendTelegramMessage(chatId, `💳 سقف: <b>$${total}</b>

📅 حالا تاریخ پایان کردیت را به شکل YYYY-MM-DD ارسال کنید (مثلاً 2027-03-11):`, env, backKb);
  }
  await clearState(userId, env);
  if (!isValidDateISO(t)) {
    return sendTelegramMessage(chatId, "❌ تاریخ نامعتبر است. از «⚙️ تنظیم کردیت» دوباره شروع کنید (YYYY-MM-DD):", env, backKb);
  }
  if (daysUntil(t) < 0) {
    return sendTelegramMessage(chatId, "❌ این تاریخ گذشته است. تاریخ پایان معتبر بدهید:", env, backKb);
  }
  await saveAwsBillCfg(userId, { total: state.total, expiry: t }, env);
  return sendTelegramMessage(chatId, `✅ ذخیره شد: سقف <b>$${state.total}</b> تا <b>${t}</b>

از «🔄 بروزرسانی هزینه» باقی‌مانده را بخوانید.`, env, [[{ text: "🔄 بروزرسانی هزینه", callback_data: "aws_bill_refresh" }], [{ text: "🔙 منو", callback_data: "main_menu" }]]);
}

return { awsAgeText, loadAwsBillCfg, saveAwsBill, handleAwsBillCfgText, runAwsBillRefresh, showAwsBilling, loadAwsBill };
}
