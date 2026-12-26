import {botEnglish} from './bot-i18n.js';
import { searchPage } from './telegram-reports.js';
import { reportChunks } from './telegram-reports.js';
export function createTelegramSearch({ toAsciiDigits, sendTelegramMessage, getProviders, controlCall, mapLimit, hasTime, listServersForStatus, awsNormalize, normalizeServer, isValidServerId, escapeHtml, botPanelLink, safeKvPut, isValidCbProviderId, getBasicDetails }){
async function showBotSearch(userId,chatId,query,env,whOrigin,allowedProviders=null) {
  const {term:rawTerm,page}=searchPage(toAsciiDigits(query));
  const term=rawTerm.toLowerCase();
  if(!page||!term||term.length>64)return sendTelegramMessage(chatId,(botEnglish(env)?"Usage: <code>/find name, IP, account or region</code>":'قالب: <code>/find نام، IP، حساب یا منطقه</code>'),env);
  const providers=allowedProviders??await getProviders(userId,env);
  const favorites=allowedProviders?null:await controlCall(env,userId,'auth',{op:'botfavorites',action:'list'});
  const aliases=new Map((favorites?.items||[]).filter(item=>item.alias).map(item=>[item.providerId+' '+item.serverId,item.alias]));
  const results=await mapLimit(providers,3,async provider=>{
    if(!hasTime(env,3000))return {partial:true,matches:[]};
    let data;
    try{data=await listServersForStatus(provider,env);}catch{return {partial:true,matches:[]};}
    if(data.error)return {partial:true,matches:[]};
    const raw=provider.type==='aws'?data.list:provider.type==='do'?data.droplets:data.data;
    if(!Array.isArray(raw))return {partial:true,matches:[]};
    const matches=raw.flatMap(item=>{
      if(!item||typeof item!=='object')return [];
      const server=provider.type==='aws'?awsNormalize(item,provider.region):normalizeServer(item,provider.type);
      if(!server.id||!isValidServerId(server.id))return [];
      const alias=aliases.get(provider.id+' '+server.id);
      const fields=[server.name,server.id,server.ip,server.ipv6,server.region,provider.name,provider.id,alias];
      return fields.some(field=>toAsciiDigits(String(field||'')).toLowerCase().includes(term))?[{provider,server,alias}]:[];
    });
    return {partial:!!(data.incomplete||data.truncated),matches};
  });
  const matches=results.flatMap(result=>result.matches);
  const partial=providers.length>results.length||results.some(result=>result.partial);
  const pages=Math.max(1,Math.ceil(matches.length/10));
  if(page>pages)return sendTelegramMessage(chatId,(botEnglish(env)?"Page unavailable. Search again.":'این صفحه موجود نیست. جست‌وجو را دوباره انجام دهید.'),env);
  const rows=matches.slice((page-1)*10,page*10).map(({provider,server,alias})=>{
    const name=escapeHtml(String(server.name||server.id).slice(0,90));
    const location=escapeHtml(String(server.region||'—').slice(0,40));
    const key=[provider.id,String(server.id)];
    return `• <b>${name}</b>${alias?' · '+escapeHtml(alias):''} · <code>${escapeHtml(server.ip||'—')}</code> · ${location}\n   <code>${escapeHtml(key.join(' '))}</code>${allowedProviders?'':botPanelLink('servers',key,(botEnglish(env)?"View details":'جزئیات در پنل'),env,whOrigin)}`;
  });
  const summary=rows.length?rows.join('\n'):(partial?(botEnglish(env)?"No matches in available data.":'در دادهٔ دریافت‌شده نتیجه‌ای نیست.'):(botEnglish(env)?"No matching servers.":'سروری با این جست‌وجو پیدا نشد.'));
  const note=partial?(botEnglish(env)?"\n\n⚠️ Some accounts or pages were unavailable.":'\n\n⚠️ بخشی از حساب‌ها یا صفحه‌های فهرست در دسترس نبود.'):'';
  const nav=[],buttons=[];
  if(pages>1){
    const token=crypto.randomUUID();
    const saved=!allowedProviders&&await safeKvPut('bot-find:'+userId+':'+token,JSON.stringify({rawTerm,expires:Date.now()+900000}),env,900);
    const prefix=allowedProviders?allowedProviders[0].id+' ':'';
    for(const target of [page-1,page+1]){
      const label=target<page?(botEnglish(env)?"Previous":'قبلی'):(botEnglish(env)?"Next":'بعدی');
      if(target<1||target>pages)continue;
      if(saved)buttons.push({text:label,callback_data:`find:${token}:${target}`});
      else nav.push(`${label}: <code>/find ${escapeHtml(prefix+rawTerm)} --page=${target}</code>`);
    }
  }
  const header=(botEnglish(env)?"<b>Server search</b>":'<b>جست‌وجوی سرور</b>')+(pages>1?(botEnglish(env)?` · Page ${page} of ${pages}`:` · صفحهٔ ${page} از ${pages}`):'');
  const chunks=reportChunks([header,...summary.split('\n'),note,...nav]);
  for(const [i,chunk] of chunks.entries()){
    await sendTelegramMessage(chatId,chunk,env,buttons.length&&i===chunks.length-1?[buttons]:null);
  }
}

async function botFavorite(userId,chatId,action,providerId,rawId,alias,env,whOrigin) {
  if(action==='list'){
    const result=await controlCall(env,userId,'auth',{op:'botfavorites',action});
    if(!result.ok)return sendTelegramMessage(chatId,(botEnglish(env)?"Could not load favorites.":'خواندن علاقه‌مندی‌ها ممکن نشد.'),env);
    const items=result.items||[];
    if(!items.length)return sendTelegramMessage(chatId,(botEnglish(env)?"No favorites yet. Search with /find and save with /pin.":'علاقه‌مندی‌ای ثبت نشده است. با /find سرور را پیدا کنید و از /pin استفاده کنید.'),env);
    const rows=items.slice(0,15).map(item=>{
      const key=[item.providerId,item.serverId];
      return `• <b>${escapeHtml(item.alias||item.name)}</b> · <code>${escapeHtml(key.join(' '))}</code>${botPanelLink('servers',key,(botEnglish(env)?"Details":'جزئیات'),env,whOrigin)}`;
    });
    const remaining=items.length>rows.length?(botEnglish(env)?`\n\nShowing ${rows.length} of ${items.length} recent items.`:`\n\nنمایش ${rows.length} مورد از ${items.length} مورد اخیر.`):'';
    return sendTelegramMessage(chatId,(botEnglish(env)?"<b>Favorite servers</b>\n\n":'<b>سرورهای علاقه‌مندی</b>\n\n')+rows.join('\n')+remaining,env);
  }
  const serverId=toAsciiDigits(rawId||'');
  if(!isValidCbProviderId(providerId)||!isValidServerId(serverId)){
    return sendTelegramMessage(chatId,(botEnglish(env)?"Usage: <code>/pin accountId serverId [alias]</code> or <code>/unpin accountId serverId</code>":'قالب: <code>/pin شناسه‌حساب شناسه‌سرور [نام کوتاه]</code> یا <code>/unpin شناسه‌حساب شناسه‌سرور</code>'),env);
  }
  if(action==='add'&&alias.length>50)return sendTelegramMessage(chatId,(botEnglish(env)?"Aliases can contain up to 50 characters.":'نام کوتاه حداکثر ۵۰ نویسه است.'),env);
  const favorite={providerId,serverId,name:serverId,alias};
  if(action==='add'){
    const provider=(await getProviders(userId,env)).find(account=>account.id===providerId);
    if(!provider)return sendTelegramMessage(chatId,(botEnglish(env)?"Account not registered.":'حساب این سرور ثبت نشده است.'),env);
    const server=await getBasicDetails(provider,serverId,env);
    if(server.error)return sendTelegramMessage(chatId,(botEnglish(env)?"Server unverified. Favorite not saved.":'تأیید سرور ممکن نشد. علاقه‌مندی ذخیره نشد.'),env);
    favorite.name=server.name||serverId;
  }
  const result=await controlCall(env,userId,'auth',{op:'botfavorites',action,favorite});
  const message=result.ok
    ? action==='add'?(botEnglish(env)?"✅ Favorite saved.":'✅ سرور در علاقه‌مندی‌ها ذخیره شد.'):result.changed?(botEnglish(env)?"Favorite removed.":'سرور از علاقه‌مندی‌ها برداشته شد.'):(botEnglish(env)?"Server was not a favorite.":'این سرور در علاقه‌مندی‌ها نبود.')
    : result.reason==='favorite-limit'?(botEnglish(env)?"Favorites full. Remove one first.":'ظرفیت علاقه‌مندی‌ها پر است. ابتدا یک مورد را بردارید.'):(botEnglish(env)?"Could not save favorite.":'ذخیرهٔ علاقه‌مندی ممکن نشد.');
  await sendTelegramMessage(chatId,message,env);
}

return { showBotSearch, botFavorite };
}
