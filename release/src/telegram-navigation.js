import {botEnglish} from './bot-i18n.js';

// Resolve navigation before loading the active account or consuming wizard state.
export async function handleNavigation({text,userId,chatId,messageId,env,whOrigin,execCtx},{
  showBotHelp,configureBotMenu,clearStateIfAny,getKv,sendTelegramMessage,botAccountSelection,
  showMainMenu,showDatacentersMenu,trustBotCommand,showDashboard,showAuditLog,showLanguage,showDiagnostics
}){
  const [head,...args]=text.trim().split(/\s+/);
  const cmd=head.split('@')[0], en=botEnglish(env);
  if (cmd === '/help'||cmd === '/about') {
    await showBotHelp(chatId,null,cmd==='/about'?'about':args[0]||'',env,whOrigin);
    return true;
  }
  if (cmd === '/language'||cmd === '/lang') {
    await showLanguage(chatId,null,args.length===1?args[0]:'',env);
    return true;
  }
  if (cmd === '/diagnostics') { await showDiagnostics(userId,chatId,null,env); return true; }
  if (cmd === '/accounts' || (cmd==='/start' && args.length===1 && args[0]==='accounts')) {
    await clearStateIfAny(userId,env);
    await showDatacentersMenu(chatId,null,userId,env,whOrigin);
    return true;
  }
  if (cmd === '/start') {
    const menuSetup = configureBotMenu(chatId, env);
    if (execCtx && typeof execCtx.waitUntil === 'function') execCtx.waitUntil(menuSetup);
    else await menuSetup;
    await clearStateIfAny(userId, env);
    if (!getKv(env)) {
      await sendTelegramMessage(chatId, en?'⚠️ Bind a KV namespace to <code>KV</code> before using setup or settings.':"⚠️ <b>KV namespace متصل نیست!</b>\nدر wrangler متغیر <code>KV</code> را به یک namespace متصل کنید؛ تا آن موقع جریان ساخت/تنظیمات کار نخواهد کرد.", env);
    }
    if (!env.ENCRYPTION_KEY) {
      await sendTelegramMessage(chatId, en?'⚠️ Set <code>ENCRYPTION_KEY</code> on the Worker before adding credentials. Plaintext storage is disabled.':"⚠️ <b>ENCRYPTION_KEY تنظیم نشده!</b>\nتا وقتی تنظیم نشود، افزودن دیتاسنتر و ذخیره‌ی رمز ممکن نیست (نوشتن plaintext غیرفعال است). یک رشته‌ی تصادفی طولانی در wrangler به‌عنوان <code>ENCRYPTION_KEY</code> بگذارید.", env);
    }
    const selection=await botAccountSelection(userId,env).catch(()=>({provider:null,accountState:'unavailable'}));
    await showMainMenu(chatId,null,selection.provider,env,selection.accountState);
    return true;
  }
  if (await trustBotCommand(text,userId,chatId,env,whOrigin,messageId)) return true;
  if (cmd === '/status') {
    const mid = await sendTelegramMessage(chatId, en?'⏳ Checking all servers…':"⏳ در حال دریافت وضعیت همه سرورها...", env);
    await showDashboard(chatId, mid, userId, env);
    return true;
  }
  if (cmd === '/log') { await showAuditLog(chatId, userId, env); return true; }
  if (cmd === '/cancel') {
    await clearStateIfAny(userId, env);
    await sendTelegramMessage(chatId, en?'Cancelled.':"❌ لغو شد.", env, [[{ text: en?'🔙 Main menu':"🔙 منوی اصلی", callback_data: "main_menu" }]]);
    return true;
  }
  return false;
}
