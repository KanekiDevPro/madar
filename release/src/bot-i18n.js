// The update owns its env copy. Never cache language across users or workers.
export const botLanguageKey = chatId => 'bot-language:' + chatId;
export const botEnglish = env => env?.__botLanguage === 'en';

const commands = [
  ['start','منوی اصلی','Main menu'],
  ['help','راهنمای فرمان‌ها','Command guide'],
  ['language','تغییر زبان ربات','Choose bot language'],
  ['status','داشبورد','Dashboard'],
  ['log','آخرین عملیات‌ها','Recent activity'],
  ['password','رمز ورود به پنل','One-time panel password'],
  ['warnings','هشدارهای عملیات','Operation warnings'],
  ['ops','رسیدهای اخیر','Recent receipts'],
  ['health','سلامت ربات و اتصال‌ها','Check bot and cloud connections'],
  ['find','جست‌وجوی سرور','Find a server'],
  ['favorites','سرورهای علاقه‌مندی','Favorite servers'],
  ['quiet','تنظیم ساعات سکوت اعلان','Notification quiet hours'],
  ['protect','محافظت از سرور','Server protection'],
  ['backup','وضعیت بکاپ مدار','Madar backup status'],
  ['cost','گزارش هزینه و ترافیک','Costs and traffic'],
  ['requests','درخواست‌های اپراتورها','Operator requests'],
  ['menu','میان‌برهای شخصی','Customize shortcuts'],
  ['trend','روند ترافیک سرور','Server traffic trend'],
  ['diagnostics','خلاصهٔ عیب‌یابی بدون شناسه','Redacted diagnostics'],
  ['about','دربارهٔ مدار','About Madar'],
  ['cancel','لغو جریان جاری','Cancel current task']
];

export function botCommands(env) {
  return commands.map(([command,fa,en])=>({command,description:botEnglish(env)?en:fa}));
}

// Render a closed set of states. No account data, IDs, endpoint URLs, errors
// or actual binding values are allowed in this shareable message.
export function botDiagnostics(env, storageReadable, pulse) {
  const en=botEnglish(env);
  const flag=present=>present?(en?'configured':'تنظیم شده'):(en?'missing':'تنظیم نشده');
  const unknown=en?'unavailable':'در دسترس نیست';
  const last=pulse?.ok?pulse.latest:null;
  const cron=!Number.isFinite(last?.finished)||!Array.isArray(last?.failed)?unknown:
    Date.now()-last.finished>12*60000?(en?'over 12 minutes ago':'بیش از ۱۲ دقیقه پیش'):
    last.failed.length?(en?'recent run had errors':'آخرین اجرا با خطا همراه بود'):(en?'recent run completed':'اجرای اخیر کامل شد');
  return [
    en?'<b>Madar · Diagnostics</b>':'<b>مدار · عیب‌یابی</b>',
    'KV · '+(storageReadable?(en?'readable':'قابل خواندن'):unknown),
    (en?'Control plane':'سرویس کنترل')+' · '+(pulse?.ok?(en?'reachable':'در دسترس'):unknown),
    (en?'Scheduler':'زمان‌بندی')+' · '+cron,
    (en?'Encryption key':'کلید رمزنگاری')+' · '+flag(env.ENCRYPTION_KEY),
    (en?'Webhook secret':'رمز وب‌هوک')+' · '+flag(env.WEBHOOK_SECRET),
    '',
    en?'For private account checks, use /health. Keep that report private.':'برای بررسی اتصال حساب‌ها /health را بفرستید. گزارش آن را خصوصی نگه دارید.'
  ].join('\n');
}
