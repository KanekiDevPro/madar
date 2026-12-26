import {knownEnglishMessage} from './operation-messages.js';
import {botEnglish} from './bot-i18n.js';
export function createTelegramAwsList({ awsDescribeInstances, LIST_PAGE_SIZE, editTelegramMessage, withAwsRotateKb, awsNormalize, statusEmoji, truncate, cbInfo, chunk2, escapeHtml, formatDate }){
// ---------- لیست نمونه‌های AWS ----------
async function showAwsList(chatId, messageId, provider, env, userId) {
  const en = botEnglish(env);
  const r = await awsDescribeInstances(provider, env, null, { limit: LIST_PAGE_SIZE });
  if (r.error) return editTelegramMessage(chatId, messageId, (en && knownEnglishMessage(r.message)) || r.message, env, withAwsRotateKb(r.message, [[{ text: (en ? "🔙 Menu" : "🔙 منو"), callback_data: "main_menu" }]], provider));
  const instances = (r.instances || []).filter(x => x.state !== 'terminated').slice(0, LIST_PAGE_SIZE);
  if (!instances.length) {
    return editTelegramMessage(chatId, messageId, (en ? "📭 No instances found." : "📭 نمونه‌ای یافت نشد."), env, [[{ text: (en ? "➕ Create server" : "➕ ایجاد سرور"), callback_data: "create_start" }], [{ text: (en ? "🔙 Menu" : "🔙 منو"), callback_data: "main_menu" }]]);
  }
  const flat = [];
  for (const inst of instances) {
    const norm = awsNormalize(inst, provider.region);
    let label = `${statusEmoji(norm.status)} ${truncate(norm.name, 24)}`;
    if (norm.ip && (label + ` | ${norm.ip}`).length <= 60) label += ` | ${norm.ip}`;
    flat.push({ text: label, callback_data: await cbInfo(userId, provider.id, norm.id, env) });
  }
  const kb = chunk2(flat);
  kb.push([{ text: (en ? "🔄 Refresh" : "🔄 بروزرسانی"), callback_data: "list_droplets" }, { text: (en ? "🔙 Menu" : "🔙 منو"), callback_data: "main_menu" }]);
  await editTelegramMessage(chatId, messageId, `${en ? "<b>🖥 Servers</b>\n🌐 Active account · " : "<b>🖥 لیست سرورها</b>\n🌐 دیتاسنتر فعال: "}${escapeHtml(provider.name)} (AWS — ${escapeHtml(provider.region || '')})\n🕒 ${escapeHtml(formatDate(new Date().toISOString()))}${en ? "\n\nSelect a server to manage it." : "\n\nبرای مدیریت، سرور را انتخاب کنید:"}`, env, kb);
}

return { showAwsList };
}
