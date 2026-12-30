
export function createTelegramDelivery({ TG_TIMEOUT_MS, remaining, cbByteLen, TG_CALLBACK_LIMIT, truncateToBytes, hasTime, TG_RESERVE_MS, delay, TG_EDIT_MIN_INTERVAL_MS }){
// ---------- Telegram helpers (message_id برمی‌گردانند تا پیام اضافی ساخته نشود) ----------
async function tgApi(env, method, payload) {
  try {
    const timeoutMs = Math.max(0, Math.min(TG_TIMEOUT_MS, remaining(env)));
    if (!(timeoutMs > 0)) return { ok: false, status: 0, text: 'deadline-exhausted' };
    const res = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, {
      redirect: 'manual', method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeoutMs)
    });
    const text = await res.text();
    let body;try{body=JSON.parse(text);}catch{body=null;}
    return { ok:res.ok && body?.ok===true, status:res.status, text, body };
  } catch (e) { return { ok: false, status: 0, text: e.message }; }
}
function recordTelegramDelivery(env, delivered) {
  if(env.__botDelivery && env.__botDelivery.state!=='failed'){
    env.__botDelivery.state=delivered?'delivered':'failed';
  }
}
// آخرین خط دفاعی ۶۴ بایتی: همه‌ی کیبوردها درست قبل از ارسال از این فیلتر رد می‌شوند.
// سازنده‌ها (wizCb) نباید هرگز overflow تولید کنند؛ اگر با این حال رخ داد، لاگ +
// کوتاه‌سازی (هندلرها fail-closed برمی‌گردانند) تا BUTTON_DATA_INVALID نگیریم.
function sanitizeKeyboard(inlineKeyboard) {
  if (!Array.isArray(inlineKeyboard)) return inlineKeyboard;
  return inlineKeyboard.map(row => Array.isArray(row) ? row.map(b => {
    if (b && typeof b.callback_data === 'string' && cbByteLen(b.callback_data) > TG_CALLBACK_LIMIT) {
      console.error('Telegram callback_data exceeded the byte limit');
      return { ...b, callback_data: truncateToBytes(b.callback_data, TG_CALLBACK_LIMIT) };
    }
    return b;
  }) : row);
}
async function sendTelegramMessage(chatId, text, env, inlineKeyboard = null) {
  const payload = { chat_id: chatId, text, disable_web_page_preview: true };
  if (inlineKeyboard) payload.reply_markup = { inline_keyboard: sanitizeKeyboard(inlineKeyboard) };
  let r = await tgApi(env, 'sendMessage', { ...payload, parse_mode: 'HTML' });
  if (!r.ok && (r.text || '').includes("can't parse entities")) r = await tgApi(env, 'sendMessage', payload);
  const messageId=r.body?.result?.message_id;
  recordTelegramDelivery(env,r.ok&&!!messageId);
  if(!r.ok||!messageId)throw new Error('Telegram delivery failed ('+String(r.status||'network')+')');
  return messageId;
}
function parseTgRetryAfter(text) {
  const t = String(text || '');
  let m = t.match(/"retry_after"\s*:\s*(\d+)/) || t.match(/retry_after["']?\s*[:=]\s*(\d+)/i) || t.match(/retry\s+after\s+(\d+)/i);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) && n >= 0 && n <= 300 ? n : null;
}
async function editTelegramMessage(chatId, messageId, text, env, inlineKeyboard = null, _retried429 = false) {
  if (!messageId) return sendTelegramMessage(chatId, text, env, inlineKeyboard);
  const payload = { chat_id: chatId, message_id: messageId, text, disable_web_page_preview: true };
  if (inlineKeyboard) payload.reply_markup = { inline_keyboard: sanitizeKeyboard(inlineKeyboard) };
  let r = await tgApi(env, 'editMessageText', { ...payload, parse_mode: 'HTML' });
  if (!r.ok && (r.text || '').includes("can't parse entities")) r = await tgApi(env, 'editMessageText', payload);
  if (!r.ok) {
    const errText = r.text || '';
    // 429 ضدفلود تلگرام: retry_after را رعایت کن و یک بار تلاش مجدد کن (در صورت داشتن بودجه)
    if (!_retried429 && (r.status === 429 || /too many requests|retry_after|429/i.test(errText))) {
      const waitS = parseTgRetryAfter(errText) ?? 2;
      const waitMs = waitS * 1000 + 300;
      console.error(`Telegram edit 429: retrying after ${waitS}s`);
      if (hasTime(env, waitMs + TG_RESERVE_MS)) {
        await delay(waitMs);
        return editTelegramMessage(chatId, messageId, text, env, inlineKeyboard, true);
      }
      // Deferred: the deadline left no budget for a retry. Return null (not
      // the message id) so no caller can mistake this for a successful edit.
      console.error('Telegram edit 429: retry deferred (deadline exhausted)');
      recordTelegramDelivery(env,false);
      return null;
    }
    if (errText.includes('message is not modified')) {
      recordTelegramDelivery(env,true);
      return messageId;
    }
    if (errText.includes('message to edit not found') || errText.includes("message can't be edited")) {
      return sendTelegramMessage(chatId, text, env, inlineKeyboard);
    }
    // Unknown outcome (Phase 3 §11): never report the stale messageId as a
    // successful edit. Callers must treat null as unknown, not success.
    console.error('Telegram edit error:', r.status);
    recordTelegramDelivery(env,false);
    return null;
  }
  recordTelegramDelivery(env,true);
  return messageId;
}
// ویرایش گلوگاهی برای پولرهای پس‌زمینه: حداقل فاصله بین دو edit روی یک پیام تا 429 نگیریم.
// مسیر تعاملی (کلیک کاربر) ذاتاً فاصله دارد و از همین تابع استفاده نمی‌کند تا تست‌ها/UX کند نشود.
const tgEditLastAt = new Map(); // `${chatId}:${messageId}` -> timestamp
function tgEditMinIntervalMs(env) {
  const o = env && Number(env.__tgEditMinIntervalMs);
  return Number.isFinite(o) && o >= 0 ? o : TG_EDIT_MIN_INTERVAL_MS;
}
async function throttledEditTelegramMessage(chatId, messageId, text, env, inlineKeyboard = null) {
  const key = `${chatId}:${messageId}`;
  if (tgEditLastAt.size > 500) tgEditLastAt.clear();
  const gap = tgEditMinIntervalMs(env);
  const last = tgEditLastAt.get(key) || 0;
  const wait = gap - (Date.now() - last);
  if (wait > 0 && hasTime(env, wait + TG_RESERVE_MS)) await delay(wait);
  tgEditLastAt.set(key, Date.now());
  return editTelegramMessage(chatId, messageId, text, env, inlineKeyboard);
}
async function deleteTelegramMessage(chatId, messageId, env) {
  if (!chatId || !messageId) return false;
  const r = await tgApi(env, 'deleteMessage', { chat_id: chatId, message_id: messageId });
  if (!r.ok) { console.error('Telegram delete error:', r.status); return false; }
  return true;
}
async function answerCallbackQuery(id, msg, alert, env) {
  if (!id) return;
  await tgApi(env, 'answerCallbackQuery', { callback_query_id: id, text: msg, show_alert: alert });
}

return { tgApi, sendTelegramMessage, editTelegramMessage, throttledEditTelegramMessage, answerCallbackQuery, deleteTelegramMessage, sanitizeKeyboard, parseTgRetryAfter, tgEditLastAt };
}
