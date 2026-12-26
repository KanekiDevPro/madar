import { MADAR_VERSION } from './version.js';
import { botCommands, botDiagnostics, botEnglish, botLanguageKey } from './bot-i18n.js';

const shortcuts={
  health:['سلامت حساب‌ها','Account health'],favorites:['علاقه‌مندی‌ها','Favorites'],requests:['درخواست‌ها','Requests'],
  warnings:['هشدارها','Warnings'],ops:['رسیدها','Receipts'],backup:['پشتیبان‌گیری','Backups'],cost:['هزینه‌ها','Costs']
};
const validKeys=keys=>Array.isArray(keys)&&keys.length<=4&&keys.every(key=>Object.hasOwn(shortcuts,key));
export const quickCommand=key=>Object.hasOwn(shortcuts,key)?'/'+key:null;
const button=(text,callback_data)=>({text,callback_data});
const home=env=>button(botEnglish(env)?'Main menu':'منوی اصلی','main_menu');
const guide=env=>button(botEnglish(env)?'Help':'راهنما','help:index');
const language=()=>button('فارسی · English','language');

const topics={
  setup:{
    title:['اولین حساب','First account'],page:'overview',link:['نمای کلی حساب‌ها','Account overview'],
    intro:['از منوی اصلی «افزودن حساب» را بزنید. سرویس ابری خود را انتخاب کنید. فقط پس از درخواست ربات، توکن یا کلید را در همین گفت‌وگوی خصوصی وارد کنید. اگر پیام حذف نشد، خودتان آن را پاک کنید.\nدر لینود و دیجیتال‌اوشن دسترسی خواندن توکن و در AWS منطقه و مجوزهای IAM را بررسی کنید. اگر پاسخ دیر شد، پیش از تکرار عملیات نتیجه را بررسی کنید.',
      'Choose Add account from the main menu, then select your cloud provider. Enter credentials only when prompted in this private chat. Delete the message yourself if it remains visible.\nLinode or DigitalOcean · check token read access. AWS · check the region and IAM permissions. A timeout does not confirm failure.'],
    examples:[
      ['/start','مشاهده یا انتخاب حساب فعال','View or select the active account'],
      ['/health','بررسی اتصال پس از افزودن حساب','Check the connection after setup'],
      ['/cancel','لغو ورود اطلاعات','Cancel credential entry']
    ]
  },
  servers:{
    title:['سرورها','Servers'],page:'servers',link:['فهرست سرورها در پنل','Open server list'],
    examples:[
      ['/find 192.0.2.42','جست‌وجو بر اساس IP، نام یا منطقه','Search by IP, name or region'],
      ['/favorites','نمایش سرورهای نشان‌شده','Show pinned servers'],
      ['/pin dc_audit 42 web','نشانه‌گذاری با شناسه‌های نتیجهٔ جست‌وجو','Pin using IDs from search results'],
      ['/unpin dc_audit 42','برداشتن نشان','Remove a favorite'],
      ['/menu health favorites requests','تنظیم میان‌برهای منوی اصلی','Set main menu shortcuts'],
      ['/trend dc_audit 42','نمونه‌های مصرف سرور','View server traffic samples'],
      ['/status','خلاصهٔ وضعیت همهٔ حساب‌ها','Summarize all accounts']
    ]
  },
  operations:{
    title:['عملیات و هشدارها','Operations and alerts'],page:'alerts',link:['مرکز هشدارها در پنل','Open alerts'],
    examples:[
      ['/ops','نمایش رسیدهای اخیر','Recent receipts'],
      ['/ops 2026-12-01 reboot server=42','فیلتر تاریخ UTC، نوع عملیات و شناسهٔ سرور','Filter by UTC date, action and server ID'],
      ['/requests','بررسی درخواست‌ها بدون اجرای عملیات','Review pending requests'],
      ['/receipt accountId receiptId','بررسی وضعیت یک رسید مشخص','Check a receipt'],
      ['/warnings','هشدارهای نیازمند بررسی','Warnings to review'],
      ['/quiet 23:00 07:00','تعیین ساعت سکوت اعلان‌ها به وقت تهران','Set quiet hours in Tehran time']
    ]
  },
  reports:{
    title:['هزینه و پشتیبان‌گیری','Costs and backups'],page:'backups',link:['پشتیبان‌گیری در پنل','Open backups'],
    examples:[
      ['/backup','سلامت بکاپ داخلی مدار','Check Madar backups'],
      ['/cost do','گزارش هزینه و ترافیک DigitalOcean','DigitalOcean costs and traffic'],
      ['/health','سلامت ربات و دسترسی به حساب‌ها','Check bot and account connectivity'],
      ['/diagnostics','بررسی سرویس‌ها بدون نمایش شناسه‌ها','Check services without exposing identifiers']
    ]
  },
  login:{
    title:['ورود به پنل','Panel access'],page:'settings',link:['تنظیمات در پنل','Open settings'],
    examples:[
      ['/password','رمز یک‌بارمصرف پنج‌دقیقه‌ای در همین چت خصوصی','Get a single-use password valid for five minutes'],
      ['/language en','انتخاب زبان انگلیسی برای ربات','Use English in the bot'],
      ['/language fa','انتخاب زبان فارسی برای ربات','Use Persian in the bot'],
      ['/cancel','لغو جریان جاری ربات','Cancel the current task']
    ]
  }
};

export function telegramMenus({tgApi,safeKvGet,safeKvPut,sendTelegramMessage,editTelegramMessage,
  chunk2,escapeHtml,lastErrorNote,botPanelLink,requiredKvGet,controlCall}){
async function loadShortcuts(chatId,env){
  try{
    const saved=JSON.parse(await safeKvGet('bot-menu:'+chatId,env));
    return validKeys(saved)?saved:[];
  }catch{return [];}
}
async function configureShortcuts(chatId,args,env){
  const en=botEnglish(env);
  const keys=args.join(' ')==='reset'?[]:[...new Set(args)];
  if(!args.length||!validKeys(keys)){
    const available=Object.entries(shortcuts).map(([key,label])=>'<code>'+key+'</code> · '+label[en?1:0]);
    return sendTelegramMessage(chatId,(en?'Choose up to four shortcuts.':'حداکثر چهار میان‌بر انتخاب کنید.')+'\n'+available.join('\n')+
      '\n\n'+(en?'Example':'نمونه')+' · <code>/menu health favorites</code>\n'+(en?'Clear':'پاک کردن')+' · <code>/menu reset</code>',env);
  }
  const saved=await safeKvPut('bot-menu:'+chatId,JSON.stringify(keys),env);
  return sendTelegramMessage(chatId,saved?(en?'Shortcuts saved. Use /start to see them.':'میان‌برها ذخیره شدند. برای مشاهده /start را بزنید.'):(en?'Could not save shortcuts.':'ذخیرهٔ تنظیمات ممکن نشد.'),env);
}

async function configureBotMenu(chatId, env) {
  try {
    const r = await tgApi(env, 'setMyCommands', { scope: { type: 'chat', chat_id: chatId }, commands:botCommands(env) });
    const m = await tgApi(env, 'setChatMenuButton', { chat_id: chatId, menu_button: { type: 'commands' } });
    if (!r.ok || !m.ok) console.error('Telegram command menu setup failed');
    return !!(r.ok && m.ok);
  } catch { console.error('Telegram command menu setup failed'); return false; }
}

async function showLanguage(chatId,messageId,choice,env){
  let text=botEnglish(env)?'Choose your bot language.':'زبان ربات را انتخاب کنید.';
  if(choice==='fa'||choice==='en'){
    if(await safeKvPut(botLanguageKey(chatId),choice,env)){
      env.__botLanguage=choice;
      text=choice==='en'?'English selected. Use /start for the main menu. Some advanced workflows are in Persian.':'زبان ربات فارسی شد. برای منوی اصلی /start را بزنید.';
      const setup=configureBotMenu(chatId,env);
      if(env.__execCtx)env.__execCtx.waitUntil(setup);
      else await setup;
    }else text=botEnglish(env)?'Could not save your language. Try again.':'زبان ذخیره نشد. دوباره تلاش کنید.';
  }
  return editTelegramMessage(chatId,messageId,text,env,[
    [button('فارسی','language:fa'),button('English','language:en')],[guide(env),home(env)]
  ]);
}

async function showDiagnostics(userId,chatId,messageId,env){
  const [readable,pulse]=await Promise.all([
    requiredKvGet(botLanguageKey(chatId),env).then(()=>true,()=>false),
    controlCall(env,userId,'auth',{op:'cronstatus'}).catch(()=>null)
  ]);
  return editTelegramMessage(chatId,messageId,botDiagnostics(env,readable,pulse),env,[[guide(env),home(env)]]);
}

function showBotHelp(chatId,messageId,topic,env,whOrigin) {
  const en=botEnglish(env), i=en?1:0;
  const about=button(en?'About Madar':'دربارهٔ مدار','help:about');
  const diagnostics=button(en?'Diagnostics':'عیب‌یابی','diagnostics');
  if(topic==='about'){
    const text=en?'<b>About Madar</b>\nManage DigitalOcean, Linode and AWS accounts from Telegram and the web panel. Check servers, usage and operation receipts. Keep access keys and sign-in links private.'
      :'<b>دربارهٔ مدار</b>\nحساب‌های DigitalOcean، Linode و AWS را از تلگرام و پنل وب مدیریت کنید. وضعیت سرورها، مصرف و رسید عملیات را ببینید. کلیدهای دسترسی و لینک ورود را برای دیگران نفرستید.';
    return editTelegramMessage(chatId,messageId,text+`\n\n<code>v${MADAR_VERSION}</code>`+botPanelLink('overview',null,en?'Open panel':'نمای کلی پنل',env,whOrigin,'\n\n'),env,[[guide(env),diagnostics],[language(),home(env)]]);
  }
  const help=Object.hasOwn(topics,topic)?topics[topic]:null;
  if(!help){
    const buttons=Object.entries(topics).map(([key,section])=>button(section.title[i],'help:'+key));
    const text=en?'<b>Command guide</b>\nChoose a topic for examples and panel links. Use /cancel to stop a task.':'<b>راهنمای فرمان‌ها</b>\nبرای دیدن نمونه‌ها و پیوند پنل، یک بخش را انتخاب کنید. برای لغو کار جاری /cancel را بزنید.';
    return editTelegramMessage(chatId,messageId,text,env,[...chunk2([...buttons,diagnostics]),[about,language()],[home(env)]]);
  }
  const examples=help.examples.map(row=>'<code>'+escapeHtml(row[0])+'</code> · '+escapeHtml(row[i+1]));
  const link=botPanelLink(help.page,null,help.link[i],env,whOrigin,'\n\n');
  const lines=['<b>'+help.title[i]+'</b>',help.intro?.[i],examples.join('\n')].filter(Boolean);
  return editTelegramMessage(chatId,messageId,lines.join('\n\n')+link,env,
    [[button(en?'Back to help':'بازگشت به راهنما','help:index'),home(env)]]);
}

async function showMainMenu(chatId,messageId,provider,env,accountState='inactive') {
  const en=botEnglish(env);
  let text=en?'<b>Madar · Cloud management</b>\n\n':'<b>مدار · مدیریت حساب‌های ابری</b>\n\n';
  const manage=button(en?'🌐 Manage accounts':'🌐 مدیریت دیتاسنترها','manage_dcs');
  const kb=chunk2((await loadShortcuts(chatId,env)).map(key=>button(shortcuts[key][en?1:0],'quick:'+key)));
  if(provider){
    const region=provider.type==='aws'&&provider.region?' · '+escapeHtml(provider.region):'';
    text+=(en?'Active account':'حساب فعال')+' · <b>'+escapeHtml(provider.name)+'</b> ('+escapeHtml(provider.type.toUpperCase())+region+')';
    if(provider.tokenError||provider.awsInvalid||provider.awsCredError)text+=en?'\n⚠️ Check account credentials and settings.':'\n⚠️ اعتبار و تنظیمات حساب را بررسی کنید.';
    kb.push(
      [button(en?'📋 Servers':'📋 لیست سرورها','list_droplets'),button(en?'➕ Create server':'➕ ایجاد سرور','create_start')],
      [button(en?'📊 Dashboard':'📊 داشبورد','all_status'),button(en?'💰 Costs':'💰 مانیتورینگ هزینه‌ها','billing_menu')],
      [manage,button(en?'⚙️ Settings':'⚙️ تنظیمات ربات','settings')]
    );
  }else if(accountState==='empty'){
    text+=en?'Connect your first cloud account. Choose a provider and wait for the private credential prompt. Then use /health to check access.':'اولین حساب ابری را اضافه کنید. سرویس را انتخاب کنید و صبر کنید تا ربات اطلاعات دسترسی را بخواهد. سپس با /health اتصال را بررسی کنید.';
    kb.push([button(en?'➕ Add account':'➕ افزودن حساب','add_dc_menu')],[button(en?'Setup guide':'راهنمای اتصال','help:setup')]);
  }else if(accountState==='unavailable'){
    text+=en?'Account list unavailable. Check /diagnostics and retry /start.':'فهرست حساب‌ها در دسترس نیست. /diagnostics را بررسی کنید و دوباره /start را بزنید.';
    kb.push([button(en?'Diagnostics':'عیب‌یابی','diagnostics')]);
  }else{
    text+=en?'Select an active account to see its servers.':'برای دیدن سرورها، یکی از حساب‌های موجود را فعال کنید.';
    kb.push([manage],[button(en?'📊 Dashboard':'📊 داشبورد','all_status')]);
  }
  text+=await lastErrorNote(chatId,env);
  if(accountState!=='unavailable')kb.push([button(en?'🔗 Connect panel':'🔗 اتصال داشبورد','live_connect')]);
  kb.push([guide(env),language()]);
  await editTelegramMessage(chatId,messageId,text,env,kb);
}

return {configureBotMenu,showBotHelp,showMainMenu,configureShortcuts,showLanguage,showDiagnostics};
}
