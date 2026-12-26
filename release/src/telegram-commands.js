import {botEnglish} from './bot-i18n.js';
export async function routeBotCommand(text,userId,chatId,env,whOrigin,services){
  const {showBotHealth,showBotOperations,showBotReceipt,showBotSearch,configureQuietHours,
    botResourceProtection,showBotBackupReport,showBotCostReport,changeBotGrant,showOperatorRequests,
    botFavorite,sendTelegramMessage,escapeHtml,botPanelLink,refreshWarningsList,storeWarningsList,
    formatWarningsList,ackByIndex,toAsciiDigits,acknowledgementMessage,getProviders,acknowledgeOperation,
    setConnectPassword,configureShortcuts,showTrafficTrend}=services;
  // The panel login and operation-review commands do not depend on the active account.
  const a=text.trim().split(/\s+/),cmd=a.shift().split('@')[0];
  if(cmd==='/menu'){await configureShortcuts(chatId,a,env);return true;}
  if(cmd==='/trend'){await showTrafficTrend(userId,chatId,a,env);return true;}
  if(cmd==='/health'){await showBotHealth(userId,chatId,env,whOrigin);return true;}
  if(cmd==='/ops'){await showBotOperations(userId,chatId,env,whOrigin,a);return true;}
  if(cmd==='/receipt'){await showBotReceipt(userId,chatId,a[0],a[1],env,whOrigin);return true;}
  if(cmd==='/find'){await showBotSearch(userId,chatId,a.join(' '),env,whOrigin);return true;}
  if(cmd==='/quiet'){await configureQuietHours(userId,chatId,a,env);return true;}
  if(cmd==='/protect'){await botResourceProtection(userId,chatId,a,env);return true;}
  if(cmd==='/backup'){await showBotBackupReport(userId,chatId,a[0],env,whOrigin);return true;}
  if(cmd==='/cost'){await showBotCostReport(userId,chatId,a[0],env,whOrigin);return true;}
  if(cmd==='/grant'){await changeBotGrant(userId,chatId,a,env);return true;}
  if(cmd==='/requests'){await showOperatorRequests(userId,chatId,a,env);return true;}
  if(cmd==='/pin'||cmd==='/unpin'||cmd==='/favorites'){
    const action=cmd==='/pin'?'add':cmd==='/unpin'?'remove':'list';
    await botFavorite(userId,chatId,action,a[0],a[1],a.slice(2).join(' '),env,whOrigin);return true;
  }
  if(cmd==='/code'){await sendTelegramMessage(chatId,escapeHtml(botEnglish(env)?'Use /password instead. The single-use panel code expires in 5 minutes.':'این دستور حذف شده است. برای ورود به پنل دستور /password را بفرستید (رمز ۵ دقیقه‌ای، یک‌بارمصرف).'),env);return true;}
  if(cmd==='/warnings'){
    const link=botPanelLink('alerts',null,(botEnglish(env)?"Open alert center":'مرکز هشدارها در پنل'),env,whOrigin,'\n\n');
    const {items,unavailable}=await refreshWarningsList(userId,env);
    if(!(await storeWarningsList(userId,items,env))){await sendTelegramMessage(chatId,(botEnglish(env)?"⭕️ Alert list could not be saved.":'⭕️ فهرست هشدارها در حافظه ذخیره نشد.')+link,env);return true;}
    const coverage=unavailable.length?(botEnglish(env)?`⚠️ Alerts unavailable for ${unavailable.length} accounts. Partial list.\n\n`:`⚠️ دریافت هشدار از ${unavailable.length} دیتاسنتر ناموفق بود. فهرست کامل در دسترس نیست.\n\n`):'';
    const summary=items.length?coverage+formatWarningsList(items,botEnglish(env))
      :coverage.trim()||(botEnglish(env)?"✅ No unacknowledged alerts.":'✅ هیچ هشدار تأییدنشده‌ای ثبت نیست.');
    await sendTelegramMessage(chatId,summary+link,env);return true;
  }
  if(cmd==='/ack'){
    const en=botEnglish(env);
    const resultText=(r)=>r.ok?'✅ Review recorded. The unknown outcome lock was released.':({
      'not-in-list':'Number not found. Refresh the list with /warnings.',
      'provider-missing':'This account is no longer connected.',
      'reconciliation-required':'Verify the outcome with /receipt or the web panel before unlocking.',
      'control-unavailable':'Review unavailable. Try again when connected.',
      'identity-unavailable':'Account identity unavailable. Try again when connected.'
    })[r.reason]||'Operation ID mismatch. Refresh the list with /warnings.';
    // ‌/ack N: بستن با شمارهٔ فهرستِ آخرین /warnings؛ /ack providerId serverId operationId: حالت کامل.
    if(/^[\d\u06F0-\u06F9]+$/.test(a[0]||'')){
      const r=await ackByIndex(userId,toAsciiDigits(a[0]),env);
      await sendTelegramMessage(chatId,en?resultText(r):r.ok?`✅ هشدار #${escapeHtml(String(a[0]))} بررسی‌شده ثبت شد و قفل نتیجهٔ نامعلوم برداشته شد.`
        :r.reason==='not-in-list'?'این شماره در فهرست نیست؛ /warnings را بزن تا فهرست تازه شود.'
        :r.reason==='provider-missing'?'دیتاسنتر این هشدار دیگر ثبت نشده است (حذف شده).'
        :acknowledgementMessage(r.reason),env);return true;
    }
    const [pid,sid,operationId]=a;
    if(!pid||!sid||!operationId){await sendTelegramMessage(chatId,(botEnglish(env)?"Use /warnings to list alerts. Only after checking the provider console use /ack providerId serverId operationId.":'قالب: /warnings برای فهرست، یا /ack providerId serverId operationId — فقط پس از بررسی نتیجه در کنسول دیتاسنتر.'),env);return true;}
    const ps=await getProviders(userId,env),p=ps.find(p=>p.id===pid);
    if(!p){await sendTelegramMessage(chatId,en?'Account not found. Use /warnings.':'دیتاسنتر یافت نشد؛ از /warnings استفاده کن.',env);return true;}
    const r=await acknowledgeOperation(userId,p,sid,operationId,env);
    await sendTelegramMessage(chatId,en?resultText(r):r.ok?'✅ تأیید بررسی شما ثبت و قفل نتیجهٔ نامعلوم برداشته شد.':acknowledgementMessage(r.reason),env);return true;
  }
  if(!['/password','/ramz'].includes(cmd))return false;
  const send=t=>sendTelegramMessage(chatId,escapeHtml(String(t)),env);
  const custom=a.join(' ');
  if(custom){
    const removed=await services.deleteTelegramMessage(chatId,services.messageId,env);
    if(!removed)await send(botEnglish(env)?'Delete your message manually. Automatic removal was not confirmed.':'حذف خودکار تأیید نشد. لطفاً پیام حاوی رمز را خودتان پاک کنید.');
  }
  const hasStore=!!env.CONTROL_PLANE;
  if(!hasStore){await send((botEnglish(env)?"Secure login requires the CONTROL_PLANE Durable Object binding.":'برای ورود امن، بایندینگ CONTROL_PLANE از نوع Durable Object لازم است.'));return true;}
  // Optional user-chosen password: "/password MySecret1". Without an argument
  // a random 8-char password (no confusing I/L/O/0/1) is generated.
  let pwd='';
  if(custom){
    pwd=toAsciiDigits(custom.trim());
    if(pwd.length<6||pwd.length>64||/\s/.test(pwd)){await send((botEnglish(env)?"Choose 6–64 characters without spaces.":'رمز دلخواه باید ۶ تا ۶۴ نویسه و بدون فاصله باشد.'));return true;}
  }else{
    const CH='ABCDEFGHJKMNPQRSTUVWXYZ23456789',r=new Uint32Array(8);crypto.getRandomValues(r);
    pwd=[...r].map(x=>CH[x%CH.length]).join('');
  }
  const ok=await setConnectPassword(env,userId,pwd);
  // Worker identity stamp: the chat must be able to verify WHICH worker issued
  // this password (the webhook target). If it differs from the URL the panel
  // is opened at, that mismatch is the whole connection problem.
  const en=botEnglish(env);
  if(!ok){
    await send(en?'Could not generate a password. Try again shortly.':'ساخت رمز ناموفق بود. چند لحظه بعد دوباره تلاش کنید.');
    return true;
  }
  // Only newly generated codes need to appear in the reply.
  const where=whOrigin?`\n\n${en?'Open this panel address':'نشانی پنل'}: <code>${escapeHtml(whOrigin)}</code>`:'';
  const title=en?'Panel sign-in code':'رمز اتصال پنل';
  const hint=en?'Use once within 5 minutes. Choose the connection password option. Do not share this code.':
    'فقط یک‌بار تا 5 دقیقه معتبر است. گزینهٔ «رمز اتصال» را در پنل انتخاب کنید. این رمز را برای کسی نفرستید.';
  const confirmation=custom?(en?'Your chosen code is ready.':'رمز انتخابی آماده است.'):`${title}: <code>${escapeHtml(pwd)}</code>`;
  await sendTelegramMessage(chatId,`🔐 ${confirmation}\n\n⏳ ${hint}${where}`,env);
  return true;
}
