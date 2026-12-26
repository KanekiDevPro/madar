import {botEnglish} from './bot-i18n.js';
export function createTelegramAudit({ loadAudit, sendTelegramMessage, ACTION_NAMES, escapeHtml, formatDate }){
async function showAuditLog(chatId, userId, env) {
  const r=await loadAudit(userId,env);
  const arr=r.ok?r.audit:[];
  if (!Array.isArray(arr) || !arr.length) return sendTelegramMessage(chatId, (botEnglish(env)?"🧾 No operations recorded.":"🧾 هنوز عملیاتی ثبت نشده است."), env);
  let text = (botEnglish(env)?"🧾 <b>Recent activity</b>\n\n":"🧾 <b>آخرین عملیات‌ها</b>\n\n");
  for (const it of arr.slice(0, 20)) {
    const name = botEnglish(env) ? String(it.a || "?").replaceAll("_"," ") : ACTION_NAMES[it.a] || (it.a === 'create' ? '➕ ساخت' : it.a === 'rename' ? '✏️ تغییر نام' : String(it.a || '?'));
    text += `• <code>${escapeHtml(formatDate(it.t) || String(it.t))}</code>\n   ${escapeHtml(name)} — ${escapeHtml(String(it.p || '').toUpperCase())} — ID <code>${escapeHtml(String(it.id || '?'))}</code>${it.to ? ` → <code>${escapeHtml(String(it.to))}</code>` : ''}\n`;
  }
  await sendTelegramMessage(chatId, text, env, [[{ text: "🔙 منوی اصلی", callback_data: "main_menu" }]]);
}

return { showAuditLog };
}
