import {botEnglish} from './bot-i18n.js';

export function createTelegramSettingsMenu({ safeKvGet, editTelegramMessage, escapeHtml, getProviders, awsHealthOf, loadAwsHealth, botPanelLink, truncate, awsEnvReady }){
// ---------- منوها ----------
// Settings text. What the bot does is state, not a fixed brochure: with
// monitoring ❌ the old paragraph still said it checks every 3 minutes and
// alerts, and a $0 budget still described a monthly overspend warning. Both
// sentences now follow the value shown on the same button.
function formatSettingsText(monOn, budgetVal, en=false) {
  if(en){
    const monitoring=monOn?'✅ On · The scheduler checks power changes, deletions, traffic, debt, budget and access problems.':'❌ Off · Automatic monitoring alerts are disabled.';
    const budget=budgetVal>0?'$'+budgetVal+' · One alert per account each month if spending exceeds this limit.':'Off · No overspending alerts.';
    return '⚙️ <b>Bot settings</b>\n\n⏰ Monitoring · '+monitoring+'\n\n💵 Monthly budget per account · '+budget;
  }
  const mon = monOn
    ? `⏰ ${en?'Monitoring':'مانیتورینگ'}: <b>✅ روشن</b> — هر ۳ دقیقه (cron ورکر)\nهشدارها: خاموش/روشن شدن سرور، حذف سرور، ترافیک نزدیک سقف (Linode)، بدهی پرداخت‌نشده، عبور مصرف ماه از بودجه، توکن باطل‌شده، خطای مکرر API و ناپایداری سرور.`
    : `⏰ ${en?'Monitoring':'مانیتورینگ'}: <b>❌ خاموش</b> — هیچ هشدار خودکاری ارسال نمی‌شود.`;
  const budget = budgetVal > 0
    ? `💵 بودجه ماهانه هر DC: <b>$${budgetVal}</b> — اگر هزینهٔ ماه جاری یک دیتاسنتر از این عدد بگذرد، یک بار در ماه هشدار می‌گیری.`
    : `💵 بودجه ماهانه هر DC: <b>خاموش</b> — هشدار عبور از بودجه ارسال نمی‌شود.`;
  return `⚙️ <b>تنظیمات ربات</b>\n\n${mon}\n\n${budget}`;
}

async function showSettings(chatId, messageId, userId, env) {
  const monOn = (await safeKvGet(`mon_enabled_${userId}`, env)) !== '0';
  const budgetVal = Number(await safeKvGet(`budget_${userId}`, env)) || 0;
  const en=botEnglish(env);
  const text = formatSettingsText(monOn, budgetVal,en);
  // Two state toggles share one row: their labels are shortened to the value
  // only, because Telegram wraps a long label across two lines and the pair
  // then stops reading as a pair. The full sentences live in the message text.
  const kb = [
    [{ text: en?"🌐 Accounts":"🌐 حساب‌ها", callback_data: "manage_dcs" }],
    [{text:en?'Language':'زبان',callback_data:'language'},{text:en?'Help':'راهنما',callback_data:'help:index'}],
    [
      { text: `⏰ ${en?'Monitoring':'مانیتورینگ'}: ${monOn ? '✅' : '❌'}`, callback_data: "mon_toggle" },
      { text: `💵 ${en?'Budget':'بودجه'}: ${budgetVal === 0 ? (en?'Off':'خاموش') : '$' + budgetVal}`, callback_data: "budget_cycle" }
    ],
    [{ text: en?"🔙 Main menu":"🔙 منوی اصلی", callback_data: "main_menu" }]
  ];
  await editTelegramMessage(chatId, messageId, text, env, kb);
}

// Datacenter list text. The old fixed legend "(⚠️ = توکن قابل رمزگشایی نیست)"
// sat under the heading even when every credential was healthy, so a normal
// screen looked like a warning. Notes about icons now appear only for the state
// they describe, and the AWS section is labelled as the last recorded verdict.
// Each datacenter also gets a line here: the buttons alone showed only a name
// with a flag, so scanning what is connected (and which key needs attention)
// meant opening menus one by one.
function formatDatacentersMenuText(providers, healthLines = [], opts = {}) {
  const en=opts.en;
  if (!providers.length) return en?"🌐 <b>Manage accounts</b>\n\nNo cloud accounts yet.":"🌐 <b>مدیریت دیتاسنترها</b>\n\nهنوز دیتاسنتری اضافه نکرده‌اید.";
  const activeId = opts.activeId || null;
  const healthIcon = opts.healthIcon || {};
  const faDigits = n => String(n).replace(/\d/g, d => '۰۱۲۳۴۵۶۷۸۹'[d]);
  const broken = providers.filter(p => p.tokenError || p.awsCredError).length;
  const lines = providers.map(p => {
    const tags = [];
    if (p.id === activeId) tags.push(en?'🎯 Active':'🎯 فعال');
    if (p.tokenError || p.awsCredError) tags.push(en?'⚠️ Credentials':'⚠️ اعتبار');
    else if (p.type === 'aws' && healthIcon[p.id]) tags.push(`${healthIcon[p.id]} ${en?'Key':'کلید'}`);
    return `• <b>${escapeHtml(p.name)}</b> · ${escapeHtml(String(p.type).toUpperCase())}${tags.length ? ` — ${tags.join(' · ')}` : ''}`;
  });
  if(en)return '🌐 <b>Manage accounts</b>\n\nConnected accounts · '+providers.length+'\n'+lines.join('\n')+
    (broken?'\n\n⚠️ Unable to decrypt credentials for '+broken+' account(s).':'')+
    (healthLines.length?'\n\n🔑 <b>AWS keys · last check</b>\n'+healthLines.join('\n'):'');
  const credNote = broken
    ? `\n\n⚠️ اعتبار ذخیره‌شدهٔ ${broken === 1 ? 'یک دیتاسنتر' : `${broken} دیتاسنتر`} قابل رمزگشایی نیست (ردیف‌های با ⚠️).`
    : '';
  const healthBlock = healthLines.length ? `\n\n🔑 <b>سلامت کلید AWS</b> (آخرین بررسی)\n${healthLines.join('\n')}` : '';
  return `🌐 <b>مدیریت دیتاسنترها</b>\n\n📦 <b>${faDigits(providers.length)} دیتاسنتر ثبت‌شده</b>\n${lines.join('\n')}${credNote}${healthBlock}`;
}

async function showDatacentersMenu(chatId, messageId, userId, env, whOrigin) {
  const en=botEnglish(env);
  const providers = await getProviders(userId, env);
  const activeId = await safeKvGet(`active_provider_${userId}`, env);
  const awsDcs = providers.filter(p => p.type === 'aws');
  const healthLines = [];
  const healthIcon = {};
  for (const ap of awsDcs) {
    const hs = awsHealthOf(ap, await loadAwsHealth(ap.id, env), env);
    healthIcon[ap.id] = hs.icon;
    healthLines.push(`${hs.icon} ${escapeHtml(ap.name)} — ${hs.text}`);
  }
  // Active datacenter first: it is the one every other menu acts on, so it must
  // never be buried under a long list. Everything else keeps its added order.
  const ordered = providers.map((p, i) => ({ p, i })).sort((a, b) => (a.p.id === activeId ? 0 : 1) - (b.p.id === activeId ? 0 : 1) || a.i - b.i).map(x => x.p);
  const inventoryLink = ordered.length ? botPanelLink('overview', null, en?'Open account overview':'وضعیت موجودی حساب‌ها در پنل', env, whOrigin) : '';
  const text = formatDatacentersMenuText(ordered, healthLines, { activeId, healthIcon, en }) + inventoryLink;
  const kb = [];
  // Provider rows: name-only buttons (the type is in the text) so the switch and
  // delete pair stays on one compact line.
  ordered.forEach(p => {
    const bad = !!(p.tokenError || p.awsCredError);
    const flag = bad ? "⚠️ " : (p.id === activeId ? "✅ " : "");
    kb.push([{ text: `${flag}${truncate(p.name, 26)}`, callback_data: `switch_dc_${p.id}` }, { text: "🗑", callback_data: `del_dc_ask_${p.id}` }]);
  });
  // هر صفحه فقط یک کار: لیست دیتاسنترها صفحهٔ اصلی است؛ افزودن و ابزار AWS زیرمنوهای خودشان را دارند.
  kb.push([{ text: en?"➕ Add account":"➕ افزودن حساب", callback_data: "add_dc_menu" }]);
  if (awsDcs.length) kb.push([{ text: en?"🔧 AWS tools":"🔧 ابزار AWS", callback_data: "aws_tools" }]);
  kb.push([{ text: en?"🔙 Back":"🔙 بازگشت", callback_data: "settings" }]);
  await editTelegramMessage(chatId, messageId, text, env, kb);
}

// زیرمنوهای مدیریت دیتاسنترها (طرح دو سطحی): هر صفحه فقط یک کار — لیست دیتاسنترها صفحهٔ اصلی، افزودن و ابزار AWS هرکدام زیرمنوی خودشان.
async function showAddDcMenu(chatId, messageId, userId, env) {
  const en=botEnglish(env);
  const kb = [
    [{text:en?'Open accounts in panel':'ورود به حساب‌ها در پنل',callback_data:'connect_accounts'}],
    ...(awsEnvReady(env)?[[{text:en?'Use Worker AWS keys (all regions)':'همهٔ مناطق AWS با کلید ورکر',callback_data:'aws_add_all'}]]:[]),
    [{text:en?'Back':'بازگشت',callback_data:'manage_dcs'}]
  ];
  await editTelegramMessage(chatId,messageId,en?
    '➕ <b>Add account</b>\n\nEnter credentials only in the web panel under Settings → Accounts and sessions. Never send keys or tokens in chat.':
    '➕ <b>افزودن حساب</b>\n\nکلید را فقط در پنل وب، در تنظیمات ← حساب‌ها و نشست‌ها وارد کنید. کلید یا توکن را در چت نفرستید.',env,kb);
}

async function showAwsToolsMenu(chatId, messageId, userId, env) {
  const en=botEnglish(env);
  const providers = await getProviders(userId, env);
  if (!providers.some(p => p.type === 'aws')) return editTelegramMessage(chatId, messageId, en?"ℹ️ No AWS accounts connected.":"ℹ️ هیچ دیتاسنتر AWS متصل نیست.", env, [[{ text: en?"➕ Add account":"➕ افزودن حساب", callback_data: "add_dc_menu" }], [{ text: en?"🔙 Back":"🔙 بازگشت", callback_data: "manage_dcs" }]]);
  const kb = [
    [{ text: en?"🩺 Check keys":"🩺 بررسی سلامت کلیدها", callback_data: "aws_health" }],
    [{ text: en?"🔑 Rotate key":"🔑 چرخش کلید", callback_data: "aws_rotate_pick" }],
    [{ text: en?"🌍 Change region":"🌍 تعویض ریجن", callback_data: "aws_regions" }],
    [{ text: en?"🔙 Back":"🔙 بازگشت", callback_data: "manage_dcs" }],
  ];
  await editTelegramMessage(chatId, messageId, en?"🔧 <b>AWS tools</b>\n\nCheck AWS access, rotate an account key or change regions.":"🔧 <b>ابزار AWS</b>\n\n🩺 کلیدهای همه دیتاسنترهای AWS یک‌جا سنجیده می‌شود · 🔑 جفت کلید جدید برای یک دیتاسنتر ثبت می‌شود · 🌍 تعویض ریجن یا افزودن همه ریجن‌ها.", env, kb);
}

return { showSettings, showDatacentersMenu, showAddDcMenu, showAwsToolsMenu, formatDatacentersMenuText, formatSettingsText };
}
