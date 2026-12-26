import {botEnglish,botLanguageKey} from './bot-i18n.js';
import { operatorReviewRows } from './operator-review.js';
export function createOperatorRequests({ safeKvGet, safeKvPut, sendTelegramMessage, escapeHtml, isValidCbProviderId, getAdminIds, getProviders, providerScope, controlCall, addAudit, matchesGrantScope, showBotSearch, toAsciiDigits, isValidServerId, getBasicDetails, noteError, formatDate, mapLimit }){
async function changeBotGrant(userId,chatId,args,env){
  const [providerId,target,role]=args;
  if(args.length!==3||!validBotGrant(providerId,target,role,env)){
    return sendTelegramMessage(chatId,(botEnglish(env)?"Usage: <code>/grant accountId telegramId viewer|operator|off</code>":'قالب: <code>/grant شناسه‌حساب شناسه‌تلگرام viewer|operator|off</code>'),env);
  }
  const result=await setBotGrant(userId,providerId,target,role,env);
  if(!result.ok){
    const error={404:'Account not found.',409:'Account identity could not be verified.'};
    return sendTelegramMessage(chatId,botEnglish(env)?error[result.status]||'Could not save access.':result.message,env);
  }
  if(botEnglish(env))return sendTelegramMessage(chatId,`Access for account <code>${escapeHtml(providerId)}</code> updated to ${role}.`,env);
  const label={viewer:'مشاهده‌گر',operator:'اپراتور',off:'لغو دسترسی'}[role];
  await sendTelegramMessage(chatId,`دسترسی ${label} برای حساب <code>${escapeHtml(providerId)}</code> ثبت شد.`,env);
}

function validBotGrant(providerId,target,role,env){
  return isValidCbProviderId(providerId)&&/^[1-9][0-9]{0,15}$/.test(target||'')&&
    !getAdminIds(env).includes(target)&&['viewer','operator','off'].includes(role);
}

async function setBotGrant(userId,providerId,target,role,env){
  let scope=null;
  if(role!=='off'){
    const provider=(await getProviders(userId,env)).find(account=>account.id===providerId);
    if(!provider)return {ok:false,status:404,message:'حساب تحت مدیریت شما پیدا نشد.'};
    scope=await providerScope(provider,env);
    if(!scope||scope==='aws-unverified')return {ok:false,status:409,message:'هویت حساب قابل‌تأیید نیست.'};
  }
  const result=await controlCall(env,userId,'auth',{op:'botaccess',action:'set',target,account:providerId,scope,role});
  if(!result.ok)return {ok:false,status:503,message:'ذخیرهٔ دسترسی ممکن نشد.'};
  await addAudit(userId,env,{a:'bot_account_grant',id:providerId,p:'telegram',to:target+' '+role});
  return {ok:true,status:200};
}

async function handleDelegatedBotCommand(userId,chatId,text,env,whOrigin){
  const [command,...args]=text.trim().split(/\s+/);
  const cmd=command.split('@')[0];
  if(!['/accounts','/find','/request','/language'].includes(cmd))return;
  const result=await controlCall(env,userId,'auth',{op:'botaccess',action:'list'});
  if(!result.ok||!Array.isArray(result.grants)||!result.grants.length)return;
  const adminIds=new Set(getAdminIds(env));
  const groups=new Map();
  for(const grant of result.grants){
    if(!adminIds.has(grant.owner)||!grant.scope)continue;
    if(!groups.has(grant.owner))groups.set(grant.owner,[]);
    groups.get(grant.owner).push(grant);
  }
  const available=[];
  for(const [owner,grants] of groups){
    const providers=await getProviders(owner,env).catch(()=>[]);
    for(const grant of grants){
      const provider=providers.find(account=>account.id===grant.providerId);
      if(provider&&!provider.awsInvalid&&!provider.awsCredError&&await matchesGrantScope(await providerScope(provider,env),grant.scope,env))available.push({grant,provider});
    }
  }
  if(!available.length)return;
  const en=await safeKvGet(botLanguageKey(chatId),env)==='en';
  if(cmd==='/language'){
    // Delegates only set their own preference. Never install the administrator menu here.
    const [language]=args;
    if(args.length!==1||!['fa','en'].includes(language)){
      return sendTelegramMessage(chatId,'English: <code>/language en</code>\nفارسی: <code>/language fa</code>',env);
    }
    if(!await safeKvPut(botLanguageKey(chatId),language,env)){
      return sendTelegramMessage(chatId,en?'Could not save your language. Try again.':'زبان ذخیره نشد. دوباره تلاش کنید.',env);
    }
    return sendTelegramMessage(chatId,language==='en'?'English selected. Use /accounts to see your accounts.':'زبان ربات فارسی شد. حساب‌ها را با /accounts ببینید.',env);
  }
  if(cmd==='/accounts'){
    const roles=en?{operator:'Operator',viewer:'Viewer'}:{operator:'اپراتور',viewer:'مشاهده‌گر'};
    const rows=available.map(({grant,provider})=>`• <code>${escapeHtml(provider.id)}</code> · ${escapeHtml(provider.name||provider.type)} · ${roles[grant.role]}`);
    const heading=en?'Available accounts':'حساب‌های در دسترس';
    const hint=en?'Search: <code>/find accountId name or IP</code>':'جست‌وجو: <code>/find شناسه‌حساب نام یا IP</code>';
    return sendTelegramMessage(chatId,`<b>${heading}</b>\n\n${rows.join('\n')}\n\n${hint}\n/language`,env);
  }
  const [account,rawId,verb]=args;
  const matches=available.filter(entry=>entry.provider.id===account);
  if(matches.length!==1)return sendTelegramMessage(chatId,en?'No unique account found. Check /accounts.':'حساب یکتا پیدا نشد. /accounts را بررسی کنید.',env);
  const {grant,provider}=matches[0];
  if(cmd==='/find')return showBotSearch(userId,chatId,args.slice(1).join(' '),{...env,__botLanguage:en?'en':'fa'},whOrigin,[provider]);
  const serverId=toAsciiDigits(rawId||'');
  if(grant.role!=='operator')return sendTelegramMessage(chatId,en?'An operator role is required to submit a request.':'ثبت درخواست به سطح اپراتور نیاز دارد.',env);
  if(args.length!==3||!isValidServerId(serverId)||!['reboot','shutdown','poweron'].includes(verb)){
    return sendTelegramMessage(chatId,en?'Usage: <code>/request accountId serverId reboot|shutdown|poweron</code>':'قالب: <code>/request شناسه‌حساب شناسه‌سرور reboot|shutdown|poweron</code>',env);
  }
  if((await getBasicDetails(provider,serverId,env)).error)return sendTelegramMessage(chatId,en?'Could not verify this server. The request was not saved.':'سرور تأیید نشد. درخواست ذخیره نشد.',env);
  const submitted=await controlCall(env,userId,'auth',{op:'botrequests',action:'add',owner:grant.owner,account,scope:grant.scope,grantId:grant.id,serverId,verb});
  if(!submitted.ok)return sendTelegramMessage(chatId,en?'Could not submit the request.':'ثبت درخواست ممکن نشد.',env);
  const ref=`<code>${escapeHtml(submitted.id)}</code>`;
  return sendTelegramMessage(chatId,en?`Request ${ref} submitted for administrator review.`:`درخواست ${ref} برای بررسی مدیر ثبت شد.`,env);
}

async function decideOperatorRequest(userId,id,action,reason,env,source='telegram',assignedTo=''){
  const en=source==='telegram'&&botEnglish(env);
  const labels={approve:'تأیید شد',reject:'رد شد',close:'از صف بررسی برداشته شد',refer:'ارجاع شد'};
  const note=typeof reason==='string'?reason.trim():'';
  if(!Object.hasOwn(labels,action)||!/^[0-9a-f-]{36}$/.test(id||'')||note.length>200||
      (['reject','refer'].includes(action)&&!note)){
    return {ok:false,status:400,message:en?'Invalid request ID, decision or reason.':'شناسه، تصمیم یا دلیل معتبر نیست.'};
  }
  if(['approve','refer'].includes(action)){
    const items=await reviewOperatorRequests(userId,env);
    if(!items?.some(item=>item.id===id&&item.status==='pending'))
      return {ok:false,status:409,message:en?'The request or current access cannot be verified.':'درخواست یا مجوز فعلی قابل تأیید نیست.'};
  }
  const result=await controlCall(env,userId,'auth',{op:'botrequests',action,id,reason:note,assignedTo});
  if(!result.ok){
    if(result.reason==='invalid-recipient')return {ok:false,status:409,message:en?'Choose another operator with active access to this account.':'گیرنده باید اپراتور دیگری با دسترسی فعال به همین حساب باشد.'};
    const status=result.reason==='request-not-found'?404:result.reason==='access-changed'?409:503;
    return {ok:false,status,message:en?'Request missing or unavailable.':'درخواست پیدا نشد یا در دسترس نیست.'};
  }
  const outcome={approve:'approved',reject:'rejected',close:'removed from the review queue',refer:'referred'};
  const englishMessage=`Request ${outcome[action]}. No operation was run.`;
  const message='درخواست '+labels[action]+'. هیچ عملیاتی اجرا نشد.';
  let notified=false;
  const target=String(result.entry?.requestedBy||'');
  if(/^[0-9]{1,16}$/.test(target)&&env.BOT_TOKEN){
    try{
      const english=await safeKvGet(botLanguageKey(target),env)==='en';
      // A Telegram reject button supplies a fixed reason. Panel notes are user text.
      const reason=english&&source==='telegram'&&action==='reject'?'Rejected by the administrator.':note;
      const text=`<code>${escapeHtml(id)}</code>\n${english?englishMessage:message}`+(reason?'\n'+escapeHtml(reason):'');
      await sendTelegramMessage(target,text,{...env,__botDelivery:undefined});
      notified=true;
    }catch{await noteError(userId,'operator:notify',new Error('Telegram delivery failed'),env);}
  }
  let assignedNotified=false;
  const recipient=result.entry?.assignedTo;
  if(recipient&&env.BOT_TOKEN){
    try{
      const english=await safeKvGet(botLanguageKey(recipient),env)==='en';
      const text=(english?'A request was assigned to you for follow-up. No operation was run.\n':'درخواست برای پیگیری به شما ارجاع شد. هیچ عملیاتی اجرا نشد.\n')+
        [id,result.entry.providerId,result.entry.serverId,result.entry.verb,note].map(x=>escapeHtml(String(x))).join(' · ');
      await sendTelegramMessage(recipient,text,{...env,__botDelivery:undefined});
      assignedNotified=true;
    }catch{await noteError(userId,'operator:referral',new Error('Telegram delivery failed'),env);}
  }
  await addAudit(userId,env,{a:'bot_request_'+action,id,p:source,to:notified?'notified':'delivery-unconfirmed'});
  if(en){
    return {ok:true,status:200,notified,assignedNotified,message:englishMessage+
      (notified?'':' Delivery to the requester is unconfirmed.')+
      (recipient&&!assignedNotified?' Delivery to the other operator is unconfirmed.':'')};
  }
  return {ok:true,status:200,message:message+(notified?'':' تحویل نتیجه به درخواست‌کننده تأیید نشد.')+
    (recipient&&!assignedNotified?' تحویل ارجاع به اپراتور دوم تأیید نشد.':''),notified,assignedNotified};
}

async function showOperatorRequests(userId,chatId,args,env){
  const en=botEnglish(env);
  if(args.length){
    if(args.length!==1||!/^[0-9a-f-]{36}$/.test(args[0]))return sendTelegramMessage(chatId,en?'To close a request use <code>/requests requestId</code>.':'برای بستن از <code>/requests شناسه‌درخواست</code> استفاده کنید.',env);
    const closed=await decideOperatorRequest(userId,args[0],'close','',env);
    return sendTelegramMessage(chatId,closed.message,env);
  }
  const items=await reviewOperatorRequests(userId,env);
  if(!items)return sendTelegramMessage(chatId,en?'Could not load requests.':'دریافت درخواست‌ها ممکن نشد.',env);
  if(!items.length)return sendTelegramMessage(chatId,(botEnglish(env)?"No requests awaiting review.":'درخواستی در صف بررسی نیست.'),env);
  const statuses={
    pending:'Pending review',unknown:'Access could not be verified',
    legacy:'Legacy request, please submit again','account-removed':'Account removed',
    'account-changed':'Account identity changed','access-changed':'Operator access changed or revoked'
  };
  const rows=items.map((item,index)=>`${index+1}) <code>${escapeHtml(item.id)}</code> · <code>${escapeHtml(item.providerId)} / ${escapeHtml(item.serverId)}</code> · ${escapeHtml(item.verb)}\n  ${en?(statuses[item.status]||statuses.unknown):item.statusLabel} · ${en?'Requester':'درخواست‌کننده'}: <code>${escapeHtml(item.requestedBy)}</code> · ${escapeHtml(formatDate(item.createdAt))}`);
  const heading = en?'Operator requests for review\n\n':'درخواست‌های اپراتور برای بررسی مدیر\n\n';
  const footer = en?'\n\nTo close a request use <code>/requests requestId</code>.':'\n\nبرای بستن: <code>/requests شناسه‌درخواست</code>';
  for (let i=0;i<rows.length;i+=10) {
    const keyboard=items.slice(i,i+10).map((item,j)=>[
      ...(item.status==='pending'?[{text:`${en?'Approve':'تأیید'} ${i+j+1}`,callback_data:'decision:approve:'+item.id}]:[]),
      {text:`${en?'Reject':'رد'} ${i+j+1}`,callback_data:'decision:reject:'+item.id}
    ]);
    await sendTelegramMessage(chatId,heading+(en?'Reviewing a request does not run an operation.\n':'تصمیم مدیر باعث اجرای عملیات نمی‌شود.\n')+rows.slice(i,i+10).join('\n')+footer,env,keyboard);
  }
}

async function reviewOperatorRequests(userId,env){
  const result=await controlCall(env,userId,'auth',{op:'botrequests',action:'list'});
  if(!result.ok||!Array.isArray(result.items))return null;
  const providers = result.items.some(item=>item.reviewState==='pending')
    ? await getProviders(userId,env).catch(()=>null) : [];
  return operatorReviewRows(result.items,providers,mapLimit,p=>providerScope(p,env),(current,previous)=>matchesGrantScope(current,previous,env));
}

return { changeBotGrant, showOperatorRequests, reviewOperatorRequests, validBotGrant, setBotGrant, decideOperatorRequest, handleDelegatedBotCommand };
}
