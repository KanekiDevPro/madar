import {createProviderWorkflow} from './provider-workflow.js';
import {createTelegramAwsActions} from './telegram-aws-actions.js';
import {createProviderPolling} from './provider-polling.js';
import {handleNavigation} from './telegram-navigation.js';
import {botEnglish,botLanguageKey} from './bot-i18n.js';
import { createProviderCatalogs } from './provider-catalogs.js';
import { createProviderDetails } from './provider-details.js';
import { createProviderInventory } from './provider-inventory.js';
import { createProviderSnapshots } from './provider-snapshots.js';
import { createLinodeRestore } from './linode-restore.js';
import { createAwsProvisioning } from './aws-provisioning.js';
import { createAwsImageDiscovery } from './aws-image-discovery.js';
import { createTelegramAudit } from './telegram-audit.js';
import { createTelegramAwsList } from './telegram-aws-list.js';
import { createTimedActions } from './timed-actions.js';
import { resolveProviderLocation, imageEmoji, withCatalogLocation } from './provider-locations.js';
import { createProviderPlans } from './provider-plans.js';
import { createLinodeAvailability } from './linode-availability.js';
import { createAwsCosts } from './aws-costs.js';
import { createAwsInstances } from './aws-instances.js';
import { createAwsTransport } from './aws-transport.js';
import { createAwsOndemand } from './aws-ondemand.js';
import { createLinodeTransfer } from './linode-transfer.js';
import { createTelegramCreateMenu, creationPrice } from './telegram-create-menu.js';
import { createTelegramSettingsMenu } from './telegram-settings-menu.js';
import { createTelegramActionMenu } from './telegram-action-menu.js';
import { createTelegramDashboard } from './telegram-dashboard.js';
import { createTelegramInventory } from './telegram-inventory.js';
import { createTelegramAwsMenu } from './telegram-aws-menu.js';
import { createTelegramSnapshotMenu, resolveSnapshotRef } from './telegram-snapshot-menu.js';
import {capabilities,supportsAction} from './provider-capabilities.js';
import {sshFingerprint} from './ssh-public.js';
import { createAwsCatalog } from './aws-catalog.js';
import { createTelegramDelivery } from './telegram-delivery.js';
import { createPanelBootstrap } from './panel-bootstrap.js';
import { createPanelExchange } from './panel-exchange.js';
import { createCronTasks } from './cron-tasks.js';
import { createOperatorRequests } from './operator-requests.js';
import { createTelegramSearch } from './telegram-search.js';
import { createAwsPricing } from './aws-pricing.js';
import {installAsset} from './install-assets.js';
import {recentTimestamps,listBackupKeys,backupInventory} from './backup-inventory.js';
import {tagVal, parseVolumeId, parseSnapshotsXml, parseVolumesXml, parseSnapshotIds, parseReturnOk} from './aws-responses.js';
import {knownEnglishMessage,uncertainMessage,warningText} from './operation-messages.js';
import {cronHealthLabel} from './scheduled-jobs.js';
import { routeBotCommand } from './telegram-commands.js';
import { telegramMenus,quickCommand } from './telegram-menus.js';
import { reportChunks,receiptFilters,trafficTrend } from './telegram-reports.js';
import { planImageCompatible, imageSelectionError } from './catalog-images.js';
import DASHBOARD_HTML, { SCRIPT_HASH } from "./dashboard.generated.js";
import { doTrafficMeta } from './digitalocean-traffic.js';
import { ControlPlane, hasReceiptReviewEvidence, verifyBackupEntries } from './control-plane.js';
import { AWS_SCOPE_REGISTRY, awsScopeName, migrateAwsScope, parseAwsScopePlan } from './aws-scope-migration.js';
import { openTrafficTicket, trafficBatchLimit, trafficTicket, trafficTicketKey } from './inventory-traffic.js';
import { providerRetryAt } from './provider-cooldown.js';
import { createMonitoring } from './monitoring.js';
import { API_BODY, API_PRINCIPAL, credential, sameOrigin, verifyPanelPrincipal, panelSessions } from './panel-auth.js';
import { comparableBillingPeriods } from './billing-period.js';
import { savedFleetFilters, validPeriodLimit } from './panel-view.js';
import { ApiFault, API_METHODS, readApiBody, validateApiQuery } from './api-contract.js';
import { validMutationResponse } from './provider-contract.js';
import { createAdapterFor } from './provider-create.js';
import { actionAdapterFor } from './provider-actions.js';
import { planResizeWorkflow, mapReceiptStep, evidenceSatisfied, resumeDecision } from './workflow.js';
import { inventoryReadReason, readAdapterFor } from './provider-read.js';
import { safeEqual, safeEqualStr, sha256Hex, hmacHex, getEncryptionKey, getHmacKey, encryptToken, decryptToken, isValidPassword, generateSecurePassword } from './security.js';
import { createErrorThrottle, recordError, readLatestError, LAST_ERROR_TTL } from './error-journal.js';
const {mintSession,openSession}=panelSessions(getAdminIds,controlCall);
const authenticatePrincipal=(request,env)=>verifyPanelPrincipal(request,env,openSession,getAdminIds);
async function apiBody(request, env) { return env[API_BODY] || readApiBody(request, new URL(request.url).pathname); }
async function requiredKvGet(key, env) {
  const kv = getKv(env);
  if (!kv) throw new ApiFault('STORAGE_UNAVAILABLE', 503, 'فضای ذخیره‌سازی در دسترس نیست.');
  try { return await kv.get(key); } catch { throw new ApiFault('STORAGE_UNAVAILABLE', 503, 'فضای ذخیره‌سازی در دسترس نیست.'); }
}
// ---------- دفتر خطاهای بی‌صدا ----------
// Silent best-effort failures are recorded here instead of disappearing: the
// panel reads `lastError` and the bot appends one short line. The write itself
// must never break the main path, so every helper swallows its own failure.
const silentErrorThrottle = createErrorThrottle();
function journalUserId(userId, env) {
  return String(userId || getAdminIds(env)[0] || 'system');
}
async function noteError(userId, context, err, env) {
  try {
    const kv = getKv(env);
    if (!kv) return null;
    const target = journalUserId(userId, env);
    if (!silentErrorThrottle.shouldRecord(target + '|' + context, Date.now())) return null;
    return await recordError({
      read: key => kv.get(key),
      write: (key, value) => kv.put(key, value, { expirationTtl: LAST_ERROR_TTL }),
      userId: target,
      context,
      error: err
    });
  } catch { return null; }
}
async function lastErrorNote(userId, env) {
  try {
    const kv = getKv(env);
    if (!kv) return '';
    const entry = await readLatestError({ read: key => kv.get(key), userId: journalUserId(userId, env) });
    if (!entry || !entry.message) return '';
    const when = formatDate(new Date(entry.at).toISOString());
    return `\n\n⚠️ <b>آخرین خطای ثبت‌شده</b>${when ? ` (${escapeHtml(when)})` : ''}: <code>${escapeHtml(entry.context)}</code> — ${escapeHtml(entry.message)}`;
  } catch { return ''; }
}
// ‌دستور /warnings: فهرست هشدارهای تأییدنشده بین همه‌ی دیتاسنترها + بستن با شماره.
// فهرست بشیمش موقت در KV (TTL) نگهداری می‌شود تا /ack 1 با شناسه‌های بلند بی‌نیاز شود.
const WARNLIST_TTL = 900;
const warnListKey = (userId) => 'warnlist_' + String(userId);
async function refreshWarningsList(userId, env) {
  const providers = await getProviders(userId, env);
  const items = [];
  const unavailable = [];
  for (const p of providers) {
    const scope = await providerScope(p, env);
    const r = scope ? await controlCall({ ...env, __accountScope: scope }, userId, p.id, { op: 'warnings' }) : null;
    if (!r?.ok || !Array.isArray(r.warnings)) {
      unavailable.push(p.name || p.id);
      continue;
    }
    for (const w of r.warnings) {
      const owner=providers.find(provider=>provider.id===w.providerId)||p;
      items.push({ providerId:owner.id, providerName:owner.name||owner.type, serverId:w.serverId, operationId:w.id,
        state:w.state, warning:warningText(w.warning,w.serverId), delivered:w.notification?.delivered===true, deadLettered:w.notification?.deadLettered===true });
    }
  }
  return {items:[...new Map(items.map(w=>[JSON.stringify([w.providerId,w.serverId,w.operationId]),w])).values()],unavailable};
}
function formatWarningsList(items,en=false) {
  let text = en?`🧭 <b>Alerts awaiting review: ${items.length}</b>\n\n`:`🧭 <b>هشدارهای در انتظار بررسی: ${items.length}</b>\n\n`;
  items.forEach((w, i) => {
    text += `${i + 1}) <b>${escapeHtml(w.providerName)}</b> — ${escapeHtml(String(w.serverId))} · ${escapeHtml(String(w.state))}\n`;
    text += `   <code>op: ${escapeHtml(String(w.operationId))}</code>${w.deadLettered ? ' ⏸' : w.delivered ? '' : ' ⌛️'}\n`;
  });
  text += en?'\nCheck the provider console before using <code>/ack 1</code>. An alert signals an unverified outcome, not necessarily downtime.':'\nبستن بعد از بررسی کنسول: <code>/ack 1</code>\n⚠️ هر هشدار یعنی نتیجهٔ یک عملیات تأییدنشده است، نه لزوماً خرابی.';
  return text;
}
async function storeWarningsList(userId, items, env) { return safeKvPut(warnListKey(userId), JSON.stringify(items), env, WARNLIST_TTL); }
async function loadWarningsList(userId, env) {
  try { const raw = await getKv(env)?.get(warnListKey(userId)); const arr = raw ? JSON.parse(raw) : null; return Array.isArray(arr) ? arr.filter(x => x && x.providerId && x.operationId != null) : null; } catch { return null; }
}
async function ackByIndex(userId, index, env) {
  const items = await loadWarningsList(userId, env);
  const it = Array.isArray(items) ? items[Number(index) - 1] : null;
  if (!it || !Number.isInteger(Number(index)) || Number(index) < 1) return { ok: false, reason: 'not-in-list' };
  const ps = await getProviders(userId, env);
  const p = ps.find(x => x.id === it.providerId);
  if (!p) return { ok: false, reason: 'provider-missing' };
  const r = await acknowledgeOperation(userId,p,String(it.serverId),String(it.operationId),env);
  return r.ok ? {ok:true,item:it} : {ok:false,reason:r.reason};
}

async function acknowledgeOperation(userId,provider,serverId,operationId,env) {
  const scope=await providerScope(provider,env);
  if(!scope)return {ok:false,reason:'identity-unavailable'};
  const result=await controlCall({...env,__accountScope:scope},userId,provider.id,{
    op:'ack',resource:serverId,operationId,requireReconciled:true
  });
  if(result.ok)await addAudit(userId,env,{a:'acknowledge',id:serverId,p:provider.type,to:operationId});
  return result;
}

function acknowledgementMessage(reason) {
  if(reason==='reconciliation-required')return 'بازکردن قفل نیاز به استعلام موفق و شواهد کافی دارد. ابتدا رسید را با /receipt یا در پنل وب استعلام کنید.';
  if(['control-unavailable','identity-unavailable'].includes(reason))return 'ثبت تأیید در دسترس نیست. پس از برقراری اتصال دوباره تلاش کنید.';
  return 'شناسهٔ نتیجهٔ نامعلوم تطبیق نداشت. /warnings را دوباره بزنید.';
}

function operationStatusLabel(state,env=undefined) {
  if(botEnglish(env))return ({accepted:'Accepted',succeeded:'Completion verified',unknown:'Unknown',failed:'Failed',pending:'Pending',dispatching:'Sending'})[state]||'Status unavailable';
  return ({accepted:'پذیرفته‌شده',succeeded:'تکمیل تأییدشد',unknown:'نامعلوم',failed:'ناموفق',
    pending:'در جریان',dispatching:'در حال ارسال'})[state]||'وضعیت نامشخص';
}

function operationPanelLink(providerId,id,env,whOrigin) {
  if(!isValidCbProviderId(providerId)||!/^[A-Za-z0-9_-]{1,64}$/.test(String(id)))return '';
  return botPanelLink('operations',[providerId,id],botEnglish(env)?'View receipt':'رسید در پنل',env,whOrigin);
}

function botPanelLink(page,key,label,env,whOrigin,prefix=' · ') {
  try {
    const url=new URL(env.PANEL_URL||env.DASHBOARD_URL||whOrigin);
    if(url.protocol!=='https:'||url.username||url.password)return '';
    url.search='';
    url.hash=key==null?page:page+'/'+encodeURIComponent(JSON.stringify(key));
    return `${prefix}<a href="${escapeHtml(url.toString())}">${escapeHtml(label)}</a>`;
  } catch { return ''; }
}

async function showBotHealth(userId,chatId,env,whOrigin) {
  const en=botEnglish(env);
  const [webhook,intake]=await Promise.all([
    tgApi(env,'getWebhookInfo',{}),
    controlCall(env,userId,'updates',{op:'intakelist',ownOnly:true}),
  ]);
  const info=webhook.ok?webhook.body?.result:null;
  const records=intake.ok&&Array.isArray(intake.intakes)?intake.intakes.filter(row=>row.id!==String(env.__botUpdateId)):null;
  let providers;
  try { providers=await getProviders(userId,env); }
  catch { providers=null; }
  const pulse=await controlCall(env,userId,'auth',{op:'cronstatus'});
  const monitorSuccess=(await loadMonState(userId,env)).accountSeen;
  const results=await mapLimit(providers||[],3,async p=>{
    const unavailable={line:'• '+escapeHtml(String(p.name||p.id).slice(0,100))+(en?' · connection unverified':' · تأیید اتصال ممکن نشد'),aws:p.type==='aws',awsAccount:null,legacyScope:null,label:''};
    if(!hasTime(env,3000))return {...unavailable,line:unavailable.line+(en?' (timed out)':' (پایان مهلت)')};
    try {
    const [result, awsAccount] = p.type === 'aws'
      ? await Promise.all([awsDescribeAllInstances(p, env, 5), awsCallerFingerprint(p, env)])
      : [await readAdapterFor(p.type).listAll({
        request:path=>apiRequest(p,path,'GET',null,env,null,{retry:false}),
        hasTime:ms=>hasTime(env,ms),maxPages:1,pageSize:p.type==='do'?1:25
      }), null];
    const verified=!result.error&&!result.budget&&(p.type==='aws'?Array.isArray(result.instances):Array.isArray(p.type==='do'?result.droplets:result.data));
    const state=verified?(en?'available':'در دسترس'):result.status===401?(en?'credentials rejected':'اعتبار رد شد'):result.status===403?(en?'insufficient permissions':'مجوز کافی نیست'):(en?'connection unverified':'تأیید اتصال ممکن نشد');
    const seen=verified?Date.now():monitorSuccess[p.id];
    const lastSeen=Number.isFinite(seen)?' · '+(verified?(en?'current read: ':'دریافت فعلی: '):(en?'last recorded read: ':'آخرین دریافت ثبت‌شده: '))+escapeHtml(formatDate(seen)):'';
    const label = escapeHtml(String(p.name || p.id).slice(0, 100));
    const legacyScope = awsAccount ? await providerScope(p, env, { offline: true }) : null;
    return { label, line: `• ${label} · ${state}${lastSeen}`, awsAccount, legacyScope, aws: p.type === 'aws' };
    }catch{return unavailable;}
  });
  const attempted=results.length;
  const accountGroups = new Map();
  for (const result of results) {
    if (!result.awsAccount) continue;
    const group = accountGroups.get(result.awsAccount) || [];
    group.push(result);
    accountGroups.set(result.awsAccount, group);
  }
  const aliases = [...accountGroups.values()]
    .filter(group => group.length > 1)
    .map(group => {
      const split = new Set(group.map(result => result.legacyScope)).size > 1;
      const status = split ? (en?'Shared AWS account with separate operation scopes':'حساب AWS مشترک با دامنه‌های عملیاتی جدا') : (en?'Shared AWS account':'حساب AWS مشترک');
      return `${status}: ${group.map(result => result.label).join('، ')}`;
    });
  const uncertainAws = results.filter(result => result.aws && !result.awsAccount).length;
  const lines=[
    (en?'🩺 <b>Madar health</b>':'🩺 <b>سلامت ربات مدار</b>'),
    cronHealthLabel(pulse,Date.now(),en),
    en?(info?`Webhook: ${info.url?'active':'not configured'}\nTelegram queue: ${Number.isInteger(info.pending_update_count)?info.pending_update_count:'unknown'}`:'Webhook status unavailable.'):(info?`وب‌هوک: ${info.url?'فعال':'تنظیم‌نشده'}\nدر صف تلگرام: ${Number.isInteger(info.pending_update_count)?info.pending_update_count:'نامعلوم'}`:'وضعیت وب‌هوک در دسترس نیست.'),
    ...(Number.isFinite(info?.last_error_date)?[ `${en?"Latest Telegram error":"آخرین خطای تلگرام"}: ${escapeHtml(formatDate(info.last_error_date*1000))}` ]:[]),
    en?(records?`Processing: ${records.filter(row=>row.status==='processing').length}\nProcessing failed: ${records.filter(row=>row.status==='failed').length}\nDelivery failed: ${records.filter(row=>row.delivery==='failed').length}`:'Update log unavailable.'):(records?`ورودی در حال پردازش: ${records.filter(row=>row.status==='processing').length}\nپردازش ناموفق: ${records.filter(row=>row.status==='failed').length}\nارسال ناموفق: ${records.filter(row=>row.delivery==='failed').length}`:'دفتر ورودی‌ها در دسترس نیست.'),
    providers?(attempted?results.map(result => result.line).join('\n'):(en?'No cloud accounts configured.':'حساب ابری ثبت نشده است.')):(en?'Cloud account list unavailable.':'فهرست حساب‌های ابری در دسترس نیست.'),
    ...aliases.flatMap(line=>line.length<=3400?[line]:reportChunks(line.split("، "),3400)),
    ...(uncertainAws ? [en?`AWS identity unverified for ${uncertainAws} connections.`:`هویت حساب AWS برای ${uncertainAws} اتصال تأیید نشد.`] : []),
    ...(providers?.length>attempted?[ en?`This check covered ${attempted} accounts.`:`بررسی این درخواست محدود به ${attempted} حساب بود.` ]:[]),
  ];
  const link=botPanelLink('overview',null,(en?'Account overview':'نمای کلی حساب‌ها در پنل'),env,whOrigin,'\n\n');
  for(const chunk of reportChunks([...lines.join('\n\n').split('\n'),link])){
    await sendTelegramMessage(chatId,chunk,env);
  }
}

async function showTrafficTrend(userId,chatId,args,env){
  const [account,id]=args,serverId=toAsciiDigits(id||'');
  if(args.length!==2||!isValidCbProviderId(account)||!isValidServerId(serverId))
    return sendTelegramMessage(chatId,(botEnglish(env)?"Usage: <code>/trend accountId serverId</code>":'قالب: <code>/trend شناسه‌حساب شناسه‌سرور</code>'),env);
  const provider=(await getProviders(userId,env)).find(row=>row.id===account);
  if(!provider)return sendTelegramMessage(chatId,(botEnglish(env)?"Account not found.":'حساب یافت نشد.'),env);
  const records=await getServerMetadata(userId,env);
  const row=records?.find(entry=>entry.account===account&&String(entry.serverId)===serverId);
  const imported=provider.type==='aws'&&row?.networkHistory?.length;
  const hint=imported?(botEnglish(env)?"\nManual CloudWatch NetworkOut · dates mark UTC day end.":'\nگزارش دستی CloudWatch NetworkOut · تاریخ هر ردیف پایان روز UTC است.'):
    provider.type==='do'?(botEnglish(env)?"\nSampled outbound traffic only.":'\nفقط ترافیک خروجیِ نمونه‌برداری‌شده.'):'';
  return sendTelegramMessage(chatId,trafficTrend(imported?row.networkHistory:row?.history,botEnglish(env))+hint,env);
}

async function showBotOperations(userId,chatId,env,whOrigin,args=[]) {
  const filters=receiptFilters(args.map(toAsciiDigits));
  if(!filters)return sendTelegramMessage(chatId,(botEnglish(env)?'Example: <code>/ops 2026-12-01 reboot server=42</code> · UTC date':'نمونه: <code>/ops 2026-12-01 reboot server=42</code> · تاریخ میلادی UTC'),env);
  const providers=await getProviders(userId,env);
  const {operations,unavailable}=await collectOperationReceipts(userId,providers,env,'admin',10,filters);
  const rows=operations.map(row=>`• <code>${escapeHtml(row.id)}</code> · ${escapeHtml(row['action']||'—')} · ${escapeHtml(formatDate(row.dispatchedAt||row.ts)||'—')} · ${operationStatusLabel(row.state,env)} · <code>${escapeHtml(row.providerId)}</code>${operationPanelLink(row.providerId,row.id,env,whOrigin)}`);
  const messages=[(botEnglish(env)?'<b>Recent Madar receipts</b>':'<b>رسیدهای اخیر مدار</b>')];
  if(unavailable)messages.push((botEnglish(env)?'⚠️ Some account histories are unavailable.':'⚠️ تاریخچهٔ بعضی حساب‌ها در دسترس نیست.'));
  if(rows.length)messages.push(rows.join('\n'),(botEnglish(env)?'Check: <code>/receipt accountId receiptId</code>':'برای استعلام: <code>/receipt شناسه‌حساب شناسه‌رسید</code>'));
  else if(!unavailable)messages.push((botEnglish(env)?'No receipts recorded.':'رسیدی ثبت نشده است.'));
  await sendTelegramMessage(chatId,messages.join('\n\n'),env);
}

async function showBotReceipt(userId,chatId,providerId,id,env,whOrigin) {
  if(!isValidCbProviderId(providerId)||!/^[A-Za-z0-9_-]{1,64}$/.test(id||'')){
    return sendTelegramMessage(chatId,(botEnglish(env)?'Usage: <code>/receipt accountId receiptId</code>':'قالب: <code>/receipt شناسه‌حساب شناسه‌رسید</code>'),env);
  }
  const provider=(await getProviders(userId,env)).find(account=>account.id===providerId);
  if(!provider)return sendTelegramMessage(chatId,(botEnglish(env)?'Receipt account not found.':'حساب این رسید یافت نشد.'),env);
  const result=await inspectOperationReceipt(userId,provider,id,env);
  const operation=result.operation;
  if(!result.ok||!operation)return sendTelegramMessage(chatId,result.message||(botEnglish(env)?'Receipt unavailable.':'این رسید در دسترس نیست.'),env);
  const review=operation.reconciliation?.checkedAt
    ? (botEnglish(env)?'Last check: ':'آخرین استعلام: ')+formatDate(operation.reconciliation.checkedAt)+' · '+operationStatusLabel(operation.reconciliation.outcome,env)
    : (botEnglish(env)?'No check recorded.':'استعلام ثبت نشده است.');
  return sendTelegramMessage(chatId,`<b>${botEnglish(env)?'Operation receipt':'رسید عملیات'}</b> · <code>${escapeHtml(id)}</code>\n${operationStatusLabel(operation.state,env)}\n${escapeHtml(review)}${operationPanelLink(providerId,id,env,whOrigin)}`,env);
}

async function serverTimeline(userId,provider,serverId,env,cursor=undefined) {
  const scope=await providerScope(provider,env);
  if(!scope)return {ok:false};
  return controlCall({...env,__accountScope:scope},userId,provider.id,{op:'operations',serverId:String(serverId),limit:10,cursor});
}

async function showBotTimeline(chatId,messageId,userId,provider,serverId,env,whOrigin) {
  const back=[[{text:'بازگشت به جزئیات سرور',callback_data:await cbInfo(userId,provider.id,serverId,env)}]];
  await editTelegramMessage(chatId,messageId,'در حال دریافت تاریخچهٔ عملیات…',env,back);
  const result=await serverTimeline(userId,provider,serverId,env);
  const lines=['<b>تاریخچهٔ عملیات سرور</b>',`<code>${escapeHtml(provider.id)} / ${escapeHtml(serverId)}</code>`];
  if(!result.ok||!Array.isArray(result.operations))lines.push('تاریخچهٔ عملیات در دسترس نیست.');
  else if(!result.operations.length&&result.complete!==false)lines.push('برای این سرور رسیدی ثبت نشده است.');
  else {
    lines.push(result.complete===false?'بخشی از رسیدها بررسی شد. ترتیب کل تاریخچه تأیید نشده است.':'۱۰ رسید اخیر');
    for(const row of result.operations) {
      const source=({panel:'پنل',telegram:'تلگرام'})[row.source];
      const details=[operationStatusLabel(row.state),row.at&&formatDate(row.at),source].filter(Boolean);
      lines.push(`${escapeHtml(ACTION_NAMES[row.action]||row.action)} · ${escapeHtml(details.join(' · '))}\n<code>${escapeHtml(row.id)}</code>${operationPanelLink(provider.id,row.id,env,whOrigin)}`);
    }
  }
  await editTelegramMessage(chatId,messageId,lines.join('\n\n'),env,back);
}




const quietHoursKey=userId=>'bot-quiet-hours:'+userId;

async function handleApiFavorites(env) {
  const principal = env[API_PRINCIPAL];
  if (principal?.role !== 'admin' || principal.kind !== 'session') {
    return jsonResponse({ok:false,error:true,message:'با نشست ربات تلگرام وارد شوید.'}, 403);
  }
  const result = await controlCall(env, principal.userId, 'auth', {op:'botfavorites',action:'list'});
  if (!result.ok || !Array.isArray(result.items)) {
    return jsonResponse({ok:false,error:true,message:'خواندن علاقه‌مندی‌های ربات ممکن نشد.'}, 503);
  }
  const items = result.items.slice(0, 30)
    .filter(item => isValidCbProviderId(item?.providerId) && typeof item.serverId === 'string' &&
      item.serverId.length <= 64 && isValidServerId(item.serverId))
    .map(({providerId, serverId, alias}) => ({
      providerId,
      serverId,
      alias: typeof alias === 'string' ? alias.trim().slice(0, 50) || null : null
    }));
  return jsonResponse({ok:true,items});
}
function quietMinutes(value){
  const match=/^([01][0-9]|2[0-3]):([0-5][0-9])$/.exec(toAsciiDigits(value||''));
  return match?Number(match[1])*60+Number(match[2]):null;
}
async function readQuietHours(userId,env){
  try {
    const hours=JSON.parse(await safeKvGet(quietHoursKey(userId),env)||'null');
    return hours&&[hours.start,hours.end].every(value=>Number.isInteger(value)&&value>=0&&value<1440)&&hours.start!==hours.end?hours:null;
  } catch { return null; }
}
function duringQuietHours(hours,now=new Date()){
  if(!hours)return false;
  const parts=new Intl.DateTimeFormat('en',{timeZone:'Asia/Tehran',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(now);
  const current=Number(parts.find(part=>part.type==='hour')?.value)*60+Number(parts.find(part=>part.type==='minute')?.value);
  return hours.start<hours.end?current>=hours.start&&current<hours.end:current>=hours.start||current<hours.end;
}
async function configureQuietHours(userId,chatId,args,env){
  const caption=(botEnglish(env)?"Quiet hours (Tehran)":'ساعات سکوت (تهران)');
  if(!args.length){
    const hours=await readQuietHours(userId,env);
    const clock=value=>String(Math.floor(value/60)).padStart(2,'0')+':'+String(value%60).padStart(2,'0');
    const status=hours?clock(hours.start)+(botEnglish(env)?" to ":' تا ')+clock(hours.end):(botEnglish(env)?"Off":'غیرفعال');
    return sendTelegramMessage(chatId,(botEnglish(env)?`${caption}: ${status}\nSet: <code>/quiet 23:00 07:00</code>\nDisable: <code>/quiet off</code>`:`${caption}: ${status}\nتنظیم: <code>/quiet 23:00 07:00</code>\nغیرفعال‌سازی: <code>/quiet off</code>`),env);
  }
  if(args.length===1&&args[0]==='off'){
    const saved=await safeKvPut(quietHoursKey(userId),'null',env);
    return sendTelegramMessage(chatId,saved?(botEnglish(env)?"Quiet hours disabled. Deferred notifications will be summarized at the next check.":'ساعات سکوت غیرفعال شد. اعلان‌های معوق در نوبت بعدی پایش جمع‌بندی می‌شوند.'):(botEnglish(env)?"Could not save notification settings.":'ذخیرهٔ تنظیم اعلان ممکن نشد.'),env);
  }
  const start=quietMinutes(args[0]),end=quietMinutes(args[1]);
  if(args.length!==2||start==null||end==null||start===end){
    return sendTelegramMessage(chatId,(botEnglish(env)?"Usage: <code>/quiet 23:00 07:00</code>. Start and end must differ.":'قالب: <code>/quiet 23:00 07:00</code>. ساعت شروع و پایان باید متفاوت باشند.'),env);
  }
  const saved=await safeKvPut(quietHoursKey(userId),JSON.stringify({start,end}),env);
  return sendTelegramMessage(chatId,saved?(botEnglish(env)?`${caption} saved. Routine changes will be grouped. Connection errors, deletions and critical alerts remain immediate.`:`${caption} ثبت شد. تغییرات عادی وضعیت در یک خلاصه می‌آیند. خطای اتصال، حذف و هشدارهای حساس در همان زمان ارسال می‌شوند.`):(botEnglish(env)?"Could not save notification settings.":'ذخیرهٔ تنظیم اعلان ممکن نشد.'),env);
}

const protectedServerMessage='سرور محافظت شده است. تنظیم محافظت را با /protect در ربات بررسی کنید.';
async function botResourceProtection(userId,chatId,args,env){
  const [providerId,rawId,mode]=args,serverId=toAsciiDigits(rawId||'');
  if(args.length>3||!isValidCbProviderId(providerId)||!isValidServerId(serverId)||(mode&&!['on','off'].includes(mode))){
    return sendTelegramMessage(chatId,(botEnglish(env)?"Usage: <code>/protect accountId serverId [on|off]</code>":'قالب: <code>/protect شناسه‌حساب شناسه‌سرور [on|off]</code>'),env);
  }
  const provider=(await getProviders(userId,env)).find(account=>account.id===providerId);
  if(!provider)return sendTelegramMessage(chatId,(botEnglish(env)?"Server account not found.":'حساب سرور یافت نشد.'),env);
  const scope=await providerScope(provider,env);
  if(provider.type==='aws'&&!await migratedAwsIdentity(provider,scope,env))return sendTelegramMessage(chatId,(botEnglish(env)?"AWS account identity or lock migration unconfirmed. Protection was not saved.":'هویت مشترک حساب یا انتقال قفل‌های AWS تأیید نشد. محافظت برای این حساب ثبت نشده است.'),env);
  if(!scope)return sendTelegramMessage(chatId,(botEnglish(env)?"Could not verify account identity.":'هویت حساب قابل‌تأیید نیست.'),env);
  if(mode==='on'&&(await getBasicDetails(provider,serverId,env)).error){
    return sendTelegramMessage(chatId,(botEnglish(env)?"Could not verify server. Protection was not saved.":'سرور تأیید نشد. ثبت محافظت ممکن نیست.'),env);
  }
  const result=await controlCall({...env,__accountScope:scope},userId,providerId,{
    op:'resourceprotection',resource:serverId,...(mode?{enabled:mode==='on'}:{})
  });
  if(!result.ok)return sendTelegramMessage(chatId,result.reason==='busy'?(botEnglish(env)?"Wait for the current operation before changing protection.":'عملیات سرور در جریان است. پس از پایان آن محافظت را تغییر دهید.'):(botEnglish(env)?"Could not read or save protection.":'دریافت یا ذخیرهٔ محافظت ممکن نشد.'),env);
  if(result.changed)await addAudit(userId,env,{a:result.enabled?'protect_server':'unprotect_server',p:provider.type,id:serverId});
  await sendTelegramMessage(chatId,(botEnglish(env)?`Protection for <code>${escapeHtml(serverId)}</code> is ${result.enabled?'on':'off'}.`:`محافظت سرور <code>${escapeHtml(serverId)}</code> ${result.enabled?'فعال':'غیرفعال'} است.`),env);
}

async function showBotBackupReport(userId,chatId,providerId,env,whOrigin) {
  if(providerId&&!isValidCbProviderId(providerId)){
    return sendTelegramMessage(chatId,(botEnglish(env)?"Usage: <code>/backup [accountId]</code>":'قالب: <code>/backup</code> یا <code>/backup شناسه‌حساب</code>'),env);
  }
  const url=new URL('https://bot.internal/api/backup/status');
  const link=botPanelLink('backups',null,(botEnglish(env)?"Open backups":'پشتیبان‌گیری در پنل'),env,whOrigin,'\n\n');
  if(providerId){url.searchParams.set('scope','account');url.searchParams.set('providerId',providerId);}
  const response=await handleApiBackupStatus(new Request(url),{...env,[API_PRINCIPAL]:{userId,role:'admin'}});
  const data=await response.json();
  if(!response.ok||!Array.isArray(data.scopes))return sendTelegramMessage(chatId,(botEnglish(env)?"Backup report unavailable or account missing.":'گزارش بکاپ در دسترس نیست یا حساب یافت نشد.')+link,env);
  const state={current:(botEnglish(env)?"Within target":'در بازهٔ هدف'),overdue:(botEnglish(env)?"Overdue":'دیرکرده'),missing:(botEnglish(env)?"No verified backup":'نسخهٔ تأییدشده پیدا نشد'),unavailable:(botEnglish(env)?"Unavailable":'در دسترس نیست')};
  const rows=data.scopes.slice(0,12).map(scope=>{
    const name=escapeHtml(String(botEnglish(env)&&scope.scopeName==='حوزهٔ مشترک'?'Shared scope':scope.scopeName||(botEnglish(env)?"Account":'حساب')).slice(0,100));
    const time=scope.lastBackupAt?' · '+escapeHtml(formatDate(scope.lastBackupAt)):'';
    const restore=scope.lastRestore?(botEnglish(env)?" · Restore recorded":' · ثبت بازیابی موجود است'):scope.restoreStatus==='unavailable'?(botEnglish(env)?" · Restore unknown":' · بازیابی نامعلوم'):'';
    return `• ${name} · ${state[scope.status]||(botEnglish(env)?"Unknown status":'وضعیت نامعلوم')}${time}${restore}`;
  });
  const warning=/partial|unavailable/.test(data.coverage)||data.scopes.length>rows.length?(botEnglish(env)?"\n⚠️ Partial report.":'\n⚠️ پوشش گزارش کامل نیست.'):'';
  await sendTelegramMessage(chatId,(botEnglish(env)?"<b>Madar control plane backups</b>\nInternal backup status\n\n":'<b>بکاپ کنترل‌پلن مدار</b>\nوضعیت نسخه‌های داخلی مدار\n\n')+(rows.join('\n')||(botEnglish(env)?"No data received.":'داده‌ای دریافت نشد.'))+warning+link,env);
}

async function showBotCostReport(userId,chatId,type,env,whOrigin){
  if(type&&!['do','linode','aws'].includes(type))return sendTelegramMessage(chatId,(botEnglish(env)?"Usage: <code>/cost [do|linode|aws]</code>":'قالب: <code>/cost</code> یا <code>/cost do</code>، <code>/cost linode</code>، <code>/cost aws</code>'),env);
  const url=new URL('https://bot.internal/api/billing');
  const link=botPanelLink('billing',null,(botEnglish(env)?"Open billing":'هزینه و اعتبار در پنل'),env,whOrigin,'\n\n');
  if(type)url.searchParams.set('provider',type);
  const response=await handleApiBilling(new Request(url),{...env,[API_PRINCIPAL]:{userId,role:'admin'}});
  const data=await response.json(),billing=data.billing;
  if(!response.ok||!Array.isArray(billing?.accounts))return sendTelegramMessage(chatId,(botEnglish(env)?"Billing unavailable.":'گزارش مالی در دسترس نیست.')+link,env);
  const rows=billing.accounts.slice(0,10).map(account=>{
    const name=escapeHtml(String(account.providerName||account.providerId).slice(0,100));
    const currency=/^[A-Z]{3}$/.test(account.currency||'')?account.currency:null;
    const usage=Number.isFinite(account.mtdUsage)&&currency?account.mtdUsage.toFixed(2)+' '+currency:(botEnglish(env)?"Unknown":'نامعلوم');
    const period=[account.periodStart,account.periodEnd].filter(Boolean).map(value=>escapeHtml(String(value).slice(0,30))).join((botEnglish(env)?" to ":' تا '))||(botEnglish(env)?"Unknown":'نامعلوم');
    const updatedAt=account.dataQuality?.providerUpdatedAt||account.freshness?.fetchedAt;
    const freshness=updatedAt?escapeHtml(formatDate(updatedAt)):(botEnglish(env)?"Unknown":'نامعلوم');
    const source=escapeHtml(account.dataQuality?.source||(botEnglish(env)?"Unknown":'نامعلوم'));
    const traffic=Number.isFinite(account.transferUsedGb)&&Number.isFinite(account.transferQuotaGb)
      ? (botEnglish(env)?` · Transfer: ${account.transferUsedGb} of ${account.transferQuotaGb} GB`:` · ترافیک حساب: ${account.transferUsedGb} از ${account.transferQuotaGb} GB`):'';
    return (botEnglish(env)?`• <b>${name}</b> · <code>${usage}</code>${traffic}\n  Period: ${period} · Updated: ${freshness}\n  Source: <code>${source}</code>`:`• <b>${name}</b> · <code>${usage}</code>${traffic}\n  دوره: ${period} · زمان داده: ${freshness}\n  منبع: <code>${source}</code>`);
  });
  const note=billing.totalMtdPartial||billing.accounts.length>rows.length?(botEnglish(env)?"\n⚠️ Some account data is missing from this report.":'\n⚠️ بخشی از دادهٔ حساب‌ها در دسترس یا در این گزارش نیست.'):'';
  await sendTelegramMessage(chatId,(botEnglish(env)?"<b>Account costs and traffic</b>\n\n":'<b>گزارش مالی و ترافیک حساب</b>\n\n')+(rows.join('\n')||(botEnglish(env)?"No valid data received.":'دادهٔ معتبر دریافت نشد.'))+note+link,env);
}




export { ControlPlane };



function trustBotCommand(text,userId,chatId,env,whOrigin,messageId=null){
  return routeBotCommand(text,userId,chatId,env,whOrigin,{
    showBotHealth,showBotOperations,showBotReceipt,showBotSearch,configureQuietHours,
    botResourceProtection,showBotBackupReport,showBotCostReport,changeBotGrant,showOperatorRequests,
    botFavorite,sendTelegramMessage,escapeHtml,botPanelLink,refreshWarningsList,storeWarningsList,
    formatWarningsList,ackByIndex,toAsciiDigits,acknowledgementMessage,getProviders,acknowledgeOperation,
    setConnectPassword,configureShortcuts,showTrafficTrend,deleteTelegramMessage,messageId
  });
}

// Shared pure finance contract, embedded unchanged in Worker and dashboard.
function computeBillable(s) {
  if (!s) return null;
  if (s.provider === 'do' || s.provider === 'linode') return !['deleted','terminated'].includes(s.rawState);
  if (s.provider === 'aws') {
    const st=s.rawState || s.status;
    if (['running','active'].includes(st)) return true;
    if (['stopped','off','terminated','shutting-down','pending'].includes(st)) return false;
    return null; // stopping may be hibernation; do not guess
  }
  return null;
}
// Trust control plane. No external network or secrets stored in this actor.
async function controlCall(env, userId, providerId, body) {
  const authOps = new Set(['pwdput','pwdverify','pwdpeek','pwddel','lbput','lbget','lbdel','lbconsume','lbsweep','deny','denycheck','throttle','attempt','health']);
  const scope = authOps.has(body.op) || ['auth','sessions','updates','audit'].includes(providerId) ? 'auth-v2' : String(env.__accountScope || userId + ':' + providerId);
  const b = { ...body, providerId, resource: body.resource || env.__controlResource || 'account', token: body.token || env.__controlToken, operationId: body.operationId || env.__operationId, userId: String(userId) };
  if(body.op==='dispatch'&&env.__botUpdateId!=null)b.source='telegram';
  if (scope === 'aws-unverified') return {ok:false,reason:'aws-migration-unverified'};
  const result = await controlActor(env,scope,b);
  if (result.reason==='aws-scope-moved'&&awsScopeName(scope)&&awsScopeName(result.target)&&scope!==result.target) {
    const target = await controlActor(env,result.target,{op:'aws-scope-locate'});
    return target.ok && target.phase==='ready' ? controlActor(env,result.target,b) : {ok:false,reason:'aws-migration-pending'};
  }
  return result;
}
async function controlActor(env, scope, b) {
  if (!env.CONTROL_PLANE || typeof env.CONTROL_PLANE.idFromName !== 'function') return { ok:false, reason:'CONTROL_PLANE binding required' };
  try {
    const id = env.CONTROL_PLANE.idFromName('v2:' + scope);
    const response = await env.CONTROL_PLANE.get(id).fetch('https://control.internal/', { method:'POST', body:JSON.stringify(b) });
    if (!response.ok) return { ok:false, reason:'control-unavailable' };
    return await response.json();
  } catch { return { ok:false, reason:'control-unavailable' }; }
}

async function providerCooldown(env,scope,until=undefined) {
  const result=await controlActor(env,'provider-transport:'+scope,{op:'provider-rate',until});
  return result.ok ? result.retryAfterSeconds || 0 : 0;
}
function providerThrottled(retryAfterSeconds,notSent=false) {
  return {error:true,rateLimit:true,status:429,retryAfterSeconds,notSent,
    message:'محدودیت درخواست دیتاسنتر فعال است. کمی بعد دوباره تلاش کنید.'};
}

async function matchesGrantScope(current, granted, env) {
  if (!current || current==='aws-unverified') return false;
  if (current===granted) return true;
  if (!awsScopeName(current)||!awsScopeName(granted)) return false;
  const link=await controlActor(env,granted,{op:'aws-scope-locate'});
  return link.ok&&link.target===current;
}
function resourceProvider(name){return String(name).split(':')[0];}
async function mutationGuard(userId,provider,serverId,env){
  if(!env.__controlToken || env.__controlProvider!==provider.id)return false;
  if(serverId&&String(serverId)!==String(env.__controlResource))return false;
  const r=await controlCall(env,userId,provider.id,{op:'guard',token:env.__controlToken,serverId:String(serverId||'')});
  return r.ok===true;
}
async function dashboardRole(request,env){
  const principal = Object.hasOwn(env, API_PRINCIPAL) ? env[API_PRINCIPAL] : await authenticatePrincipal(request, env);
  return principal?.role || null;
}

const { isValidAwsRegion, isValidSgId, AWS_DEFAULT_REGION, isValidAwsInstanceId, awsTypeInfo, awsArchOfType, isValidSubnetId, isValidKeyName, AWS_FAMILIES, awsFamilyFromType, awsFallbackCatalog, isValidInstanceType, awsArchLabel, AWS_REGIONS, awsRegionName, AWS_INSTANCE_TYPES, AWS_AMIS, isValidAmiId } = createAwsCatalog({ resolveProviderLocation });

const { awsCallerFingerprint, ec2Query, awsAutoOpenSgEnabled, awsEnsureOpenAllSg, awsKeys, awsSignService, isValidAwsAccessKeyId, isValidAwsSecretAccessKey, awsEnvReady, awsDefaultRegion, awsSignEc2, awsCreds } = createAwsTransport({ isValidAwsRegion, fetchTimeoutMs, isValidSgId, AWS_DEFAULT_REGION, providerCooldown, recordAwsHealthFromFailure, clearAwsHealthOnSuccess, mutationGuard, controlCall });


const { awsDescribeAllInstances, awsNormalize, awsDescribeInstance, awsResolveNetwork, awsDiscoverAmis, awsDescribeInstances, awsDescribeByName, awsPollState } = createAwsInstances({ ec2Query, isValidAwsInstanceId, awsTypeInfo, resolveProviderLocation, awsArchOfType, isValidSubnetId, isValidSgId, isValidKeyName, awsAutoOpenSgEnabled, noteError, awsEnsureOpenAllSg });


const { awsJson, isValidDateISO, daysUntil, monthStartISO, awsCreditBalance, refreshAwsBilling, fetchMonthSpend, fetchCreditUsed } = createAwsCosts({ fetchTimeoutMs, awsKeys, awsSignService, asBillNum, round2 });

// ===== worker.js =====
// =====================================================================================
// پنل مدیریت چند دیتاسنتر (Multi-Cloud Manager) - نسخه V4.3
// تغییرات V5.0 نسبت به V4.3:
// - پرووایدر سوم: AWS EC2 (type 'aws') با احراز هویت SigV4 (بدون Bearer)
// - اعتبار AWS هر دیتاسنتر رمزنگاری‌شده در KV؛ Secrets ورکر فقط fallback قدیمی است
// - شناسه‌های i-xxx پذیرفته شدند؛ DO/Linode بدون هیچ تغییری کار می‌کنند
// =====================================================================================




const TEMP_TTL = 600;             // استیت‌های موقت (ویزارد/حذف/تغییر نام/افزودن DC)
const TOTAL_BUDGET_MS = 26000;    // بودجه سراسری هر آپدیت (سقف waitUntil حدود ۳۰ ثانیه است)
const MON_BUDGET_MS = 9 * 60000;  // بودجه هر اجرای cron
const TG_RESERVE_MS = 3000;       // زمان رزرو برای آخرین پیام تلگرام
const POLL_INTERVAL_MS = 3000;
const CATALOG_TTL = 3600;
const LINODE_AVAIL_TTL = 6 * 3600; // کش پاسخ /regions/availability بعد از یک ساخت ردشده
const QUIET_NORMAL_TTL = 1800;
const QUIET_LONG_TTL = 5400;
const LIST_PAGE_SIZE = 50;
const API_TIMEOUT_MS = 12000;
const TG_TIMEOUT_MS = 8000;
const BUDGET_OPTS = [0, 25, 50, 100, 250]; // بودجه ماهانه مصرف (۰ = خاموش)
const PASS_MIN = 12, PASS_MAX = 64;
const SIZES_PER_FAMILY = 100;      // سقف عملی برای هر خانواده (عملاً همه‌ی پلن‌های API؛ چیزی حذف نمی‌شود)
const MAX_SIZE_PRICE = 100000;    // سقف قیمت برداشته شد (همه‌ی پلن‌ها، حتی گران‌قیمت، نمایش داده می‌شوند)
const SIZE_PAGE_SIZE = 15;        // صفحه‌بندی لیست سایزها (سقف ۱۰۰ دکمه تلگرام + خوانایی)
const MAX_SERVERS_SCAN = 100;     // سقف بررسی سرورها در هر دیتاسنتر برای خلاصه/مانیتورینگ
const MAX_CREATE_COUNT = 5;       // سقف تعداد ساخت batch (جلوگیری از abuse/rate-limit)
const DEFAULT_CREATE_COUNT = 1;
const COUNT_OPTIONS = [1, 2, 3, 5]; // گزینه‌های سریع تعداد (بقیه با تایپ عدد)
const IP_POLL_MAX_MS = 90000;     // سقف polling پس‌زمینه IP (۹۰ ثانیه per spec)
const IP_POLL_BASE_MS = 3000;     // شروع backoff
const IP_POLL_MAX_INTERVAL_MS = 5000; // سقف فاصله poll (۳ تا ۵ ثانیه per spec)
const TG_CALLBACK_LIMIT = 64;     // سقف سخت‌گیرانه تلگرام برای callback_data (بایت UTF-8)
const TG_EDIT_MIN_INTERVAL_MS = 1800; // حداقل فاصله بین دو editMessageText روی یک پیام (ضد 429)
const INTERNAL_ERROR_TEXT = '🛑 <b>خطای داخلی رخ داد.</b>\nلطفاً دوباره تلاش کنید. اگر تکرار شد از /start شروع کنید.';

// ---------- نگهبان ۶۴ بایتی callback_data ----------
// همه‌ی callbackهای ویزارد نام کاربر (تا ۳۲ کاراکتر) + ایندکس‌ها را در خود دارند؛
// بدون نگهبان، ترکیب نام بلند + ایندکس‌های چندرقمی از سقف ۶۴ بایت تلگرام رد می‌شود (BUTTON_DATA_INVALID).
function cbByteLen(s) {
  try { return new TextEncoder().encode(String(s ?? '')).length; }
  catch { return String(s ?? '').length; }
}
// برش امن بر اساس بایت (نه کاراکتر) تا رشته‌های چندبایتی نصف نشوند
function truncateToBytes(s, maxBytes) {
  const str = String(s ?? '');
  if (cbByteLen(str) <= maxBytes) return str;
  const enc = new TextEncoder();
  const bytes = enc.encode(str);
  let lo = 0, hi = str.length;
  const dec = new TextDecoder();
  while (lo < hi) {
    const mid = Math.floor((lo + hi + 1) / 2);
    if (cbByteLen(str.slice(0, mid)) <= maxBytes) lo = mid;
    else hi = mid - 1;
  }
  void bytes;
  void dec;
  return str.slice(0, lo);
}
// سازنده‌ی callback ویزارد: `tag|name|f1|f2...` با کوتاه‌سازی خودکار سگمنت نام.
// ایندکس‌ها دست‌نخورده می‌مانند تا parse از کار نیفتد؛ نام کوتاه‌شده در ادامه
// توسط stOk/مقایسه با wiz.st اعتبارسنجی می‌شود (fail-closed به‌جای BUTTON_DATA_INVALID).
function wizCb(tag, name, ...fields) {
  const t = String(tag ?? '');
  const tail = fields.map(f => String(f ?? '')).join('|');
  const headLen = cbByteLen(t) + 1; // tag + '|'
  const tailLen = tail ? cbByteLen(tail) + 1 : 0; // '|' + tail
  const budget = TG_CALLBACK_LIMIT - headLen - tailLen;
  let nm = String(name ?? '');
  if (cbByteLen(nm) > Math.max(0, budget)) {
    console.error(`callback_data overflow: tag=${t} nameLen=${cbByteLen(nm)} budget=${budget}; truncating name segment`);
    nm = truncateToBytes(nm, Math.max(0, budget)).replace(/[-._]+$/, '');
  }
  return tail ? `${t}|${nm}|${tail}` : `${t}|${nm}`;
}
// نگهبان callbackهای ثابت/شناسه‌محور (idها طول ثابت دارند؛ overflow عملاً ناممکن است).
// اگر با این حال رد شد، به‌جای ارسال دکمه‌ی خراب، لاگ + کوتاه‌سازی تهاجمی (fail-closed در هندلر).
function safeCallbackData(s) {
  const str = String(s ?? '');
  if (cbByteLen(str) <= TG_CALLBACK_LIMIT) return str;
  console.error(`callback_data overflow (${cbByteLen(str)}B): ${str.slice(0, 40)}…; truncating`);
  return truncateToBytes(str, TG_CALLBACK_LIMIT);
}

// ---------- خانواده‌های سخت‌افزار ----------
// کلید تک‌حرفی داخل callback_data می‌رود؛ نام/توضیح برای دکمه و متن پیام است
// پوشش کامل همه‌ی پلن‌های هر دو API — هیچ کلاسی حذف نمی‌شود
const SIZE_FAMILIES = {
  do: {
    r: { icon: '💎', n: 'Basic — Regular', d: 'CPU اشتراکی + دیسک SSD معمولی؛ ارزان‌ترین گزینه' },
    i: { icon: '🔷', n: 'Basic — Premium Intel', d: 'CPU اشتراکی Intel Xeon نسل ۲/۳ + دیسک NVMe؛ سریع‌تر از Regular' },
    a: { icon: '🔶', n: 'Basic — Premium AMD', d: 'CPU اشتراکی AMD EPYC نسل ۲/۳ + دیسک NVMe؛ بهترین نسبت قیمت به کارایی' },
    d: { icon: '🚀', n: 'Dedicated CPU', d: 'CPU اختصاصی (General Purpose / CPU-Optimized / Memory-Optimized)' },
    o: { icon: '🗄️', n: 'Storage-Optimized', d: 'دیسک NVMe خیلی بزرگ نسبت به CPU/RAM؛ مناسب دیتابیس‌های دیسک‌محور و انبار داده' },
    u: { icon: '🎮', n: 'GPU Droplets', d: 'کارت گرافیک NVIDIA (H100/H200/RTX/L40S/MI300X)؛ مناسب AI/ML و رندر' }
  },
  linode: {
    s: { icon: '💎', n: 'Shared CPU', d: 'Nanode و Standard؛ CPU اشتراکی، ارزان و مناسب کارهای عمومی' },
    d: { icon: '🚀', n: 'Dedicated CPU', d: 'هسته‌های اختصاصی، بدون همسایه‌ی پرسروصدا؛ مناسب بار پردازشی پایدار' },
    h: { icon: '🧠', n: 'High Memory', d: 'رم زیاد نسبت به CPU؛ مناسب دیتابیس و کش درون‌حافظه‌ای' },
    p: { icon: '⚡', n: 'Premium CPU', d: 'نسل جدید AMD EPYC با فرکانس بالاتر + NVMe سریع‌تر؛ مناسب بار حساس به تاخیر' },
    u: { icon: '🎮', n: 'GPU', d: 'کارت گرافیک NVIDIA (RTX6000/A100/V100 و ...)؛ مناسب AI/ML و پردازش موازی' },
    b: { icon: '🖥️', n: 'Bare Metal', d: 'سرور فیزیکی اختصاصی کامل (بدون مجازی‌سازی)؛ حداکثر کارایی و ایزولاسیون' }
  },
  aws: AWS_FAMILIES
};
function familyFromSlug(type, slug) {
  const s = String(slug || '').toLowerCase();
  if (type === 'aws') return awsFamilyFromType(slug);
  if (type === 'do') {
    // GPU اول (gpu-h100x1-80gb و مشابه) تا با dedicated اشتباه نشود
    if (/gpu/i.test(s)) return 'u';
    if (/^so/.test(s)) return 'o'; // Storage-Optimized: so- / so1_5-
    if (s.endsWith('-intel')) return 'i';
    if (s.endsWith('-amd')) return 'a';
    if (/^(c|c2|g|gd|g5|m|m3|m6)-/.test(s)) return 'd';
    if (/^s\d*-/.test(s)) return 'r'; // Basic نسل‌های s-… / s5-… / نسل‌های آینده‌ی s-
    return 'd'; // پیشوند ناشناخته‌ی آینده: در Dedicated نمایش داده می‌شود تا گم نشود
  }
  // Linode: تشخیص از روی id (شامل g6- / g7- / g8- و ...)
  if (/-metal-/.test(s)) return 'b';
  if (/-gpu-/.test(s) || /-accelerated-/.test(s)) return 'u';
  if (/-premium-/.test(s)) return 'p';
  if (/-(nanode|standard)-/.test(s)) return 's';
  if (/-highmem-/.test(s)) return 'h';
  return 'd'; // dedicated
}
// خانواده‌ی یک سایز؛ اگر کاتالوگ قدیمی فیلد f نداشت از slug حدس می‌زند
function sizeFamily(type, size) {
  const fams = SIZE_FAMILIES[type] || {};
  if (size && size.f && fams[size.f]) return size.f;
  return familyFromSlug(type, size && size.s);
}
function familyInfo(type, f) { return (SIZE_FAMILIES[type] || {})[f] || { icon: '💾', n: f || '—', d: '' }; }
function familyLabel(type, f) { const i = familyInfo(type, f); return `${i.icon} ${i.n}`; }
function isFamilyKey(type, f) { return !!(SIZE_FAMILIES[type] && SIZE_FAMILIES[type][f]); }
// خانواده‌هایی که حداقل یک سایز سازگار با ریجن دارند (به ترتیب تعریف)
function availableFamilies(cat, type, regionSlug) {
  const out = [];
  for (const f of Object.keys(SIZE_FAMILIES[type] || {})) {
    const matches = cat.sizes.filter(s => sizeFamily(type, s) === f && (!regionSlug || sizeFitsRegion(s, regionSlug)));
    if (matches.length) {
      const prices = matches.map(s => s.p).filter(p => typeof p === 'number');
      out.push({ f, count: matches.length, minPrice: prices.length ? Math.min(...prices) : null });
    }
  }
  return out;
}

// نگاشت پیشوند سایزهای Dedicated در DigitalOcean به برچسب نمایشی؛
// پیشوند ناشناخته‌ی آینده با حروف بزرگ خودش نمایش داده می‌شود تا چیزی جا نماند
const DEDICATED_SUB = { c: 'CPU-Opt ', c2: 'CPU-Opt ', g: 'GP ', gd: 'GP ', g5: 'GP ', m: 'Mem-Opt ', m3: 'Mem-Opt ', m6: 'Mem-Opt ' };
// نگاشت کلاس پلن Linode به خانواده؛ کلاس ناشناخته‌ی آینده از روی slug حدس زده می‌شود تا هیچ پلنی حذف نشود
const LINODE_CLASS_FAMILY = { nanode: 's', standard: 's', dedicated: 'd', highmem: 'h', premium: 'p', gpu: 'u', accelerated: 'u', metal: 'b' };
// ---------- کاتالوگ‌های fallback (فقط وقتی API جواب ندهد) ----------
const DO_REGIONS = [
  { s: 'fra1', n: '🇩🇪 فرانکفورت' }, { s: 'ams3', n: '🇳🇱 آمستردام' }, { s: 'lon1', n: '🇬🇧 لندن' },
  { s: 'nyc1', n: '🇺🇸 نیویورک 1' }, { s: 'nyc3', n: '🇺🇸 نیویورک 3' }, { s: 'sfo3', n: '🇺🇸 سان‌فرانسیسکو' },
  { s: 'sgp1', n: '🇸🇬 سنگاپور' }, { s: 'blr1', n: '🇮🇳 بنگالور' }
];
const DO_SIZES = [
  { s: 's-1vcpu-1gb', n: '💎 1 vCPU | 1GB | 25GB SSD', f: 'r', d: 25 }, { s: 's-1vcpu-2gb', n: '💎 1 vCPU | 2GB | 50GB SSD', f: 'r', d: 50 },
  { s: 's-2vcpu-4gb', n: '💎 2 vCPU | 4GB | 80GB SSD', f: 'r', d: 80 }, { s: 's-4vcpu-8gb', n: '💎 4 vCPU | 8GB | 160GB SSD', f: 'r', d: 160 },
  { s: 's-1vcpu-1gb-intel', n: '🔷 1 vCPU | 1GB | 25GB NVMe', f: 'i', d: 25 }, { s: 's-1vcpu-2gb-intel', n: '🔷 1 vCPU | 2GB | 50GB NVMe', f: 'i', d: 50 },
  { s: 's-2vcpu-4gb-intel', n: '🔷 2 vCPU | 4GB | 80GB NVMe', f: 'i', d: 80 }, { s: 's-4vcpu-8gb-intel', n: '🔷 4 vCPU | 8GB | 160GB NVMe', f: 'i', d: 160 },
  { s: 's-1vcpu-1gb-amd', n: '🔶 1 vCPU | 1GB | 25GB NVMe', f: 'a', d: 25 }, { s: 's-1vcpu-2gb-amd', n: '🔶 1 vCPU | 2GB | 50GB NVMe', f: 'a', d: 50 },
  { s: 's-2vcpu-4gb-amd', n: '🔶 2 vCPU | 4GB | 80GB NVMe', f: 'a', d: 80 }, { s: 's-4vcpu-8gb-amd', n: '🔶 4 vCPU | 8GB | 160GB NVMe', f: 'a', d: 160 },
  { s: 'c-2', n: '🚀 CPU-Opt 2 vCPU | 4GB | 25GB', f: 'd', d: 25 }, { s: 'g-2vcpu-8gb', n: '🚀 GP 2 vCPU | 8GB | 25GB', f: 'd', d: 25 },
  { s: 'c-4', n: '🚀 CPU-Opt 4 vCPU | 8GB | 50GB', f: 'd', d: 50 }, { s: 'm-2vcpu-16gb', n: '🚀 Mem-Opt 2 vCPU | 16GB | 50GB', f: 'd', d: 50 },
  { s: 'so-2vcpu-16gb', n: '🗄️ Storage-Opt 2 vCPU | 16GB | 500GB NVMe', f: 'o', d: 500 },
  { s: 'so-4vcpu-32gb', n: '🗄️ Storage-Opt 4 vCPU | 32GB | 1TB NVMe', f: 'o', d: 1000 },
  { s: 'gpu-h100x1-80gb', n: '🎮 GPU H100x1 | 20 vCPU | 240GB | 720GB', f: 'u', d: 720 }
];
const DO_IMAGES = [
  { s: 'ubuntu-24-04-x64', n: '🟢 Ubuntu 24.04 LTS' }, { s: 'ubuntu-22-04-x64', n: '🟢 Ubuntu 22.04 LTS' },
  { s: 'debian-12-x64', n: '🔴 Debian 12' }
];
const LINODE_REGIONS = [
  // آمریکای شمالی (۱۰)
  { s: 'us-east', n: '🇺🇸 نیوآرک' }, { s: 'us-iad', n: '🇺🇸 واشنگتن' }, { s: 'us-iad-2', n: '🇺🇸 واشنگتن ۲' },
  { s: 'us-mia', n: '🇺🇸 میامی' }, { s: 'us-ord', n: '🇺🇸 شیکاگو' }, { s: 'us-central', n: '🇺🇸 دالاس' },
  { s: 'us-west', n: '🇺🇸 فریمونت' }, { s: 'us-lax', n: '🇺🇸 لس‌آنجلس' }, { s: 'us-sea', n: '🇺🇸 سیاتل' },
  { s: 'us-southeast', n: '🇺🇸 آتلانتا' },
  { s: 'ca-central', n: '🇨🇦 تورنتو' },
  // آمریکای جنوبی (۱)
  { s: 'br-gru', n: '🇧🇷 سائوپائولو' },
  // اروپا (۹)
  { s: 'eu-west', n: '🇬🇧 لندن' }, { s: 'gb-lon', n: '🇬🇧 لندن ۲' }, { s: 'eu-central', n: '🇩🇪 فرانکفورت' },
  { s: 'de-fra-2', n: '🇩🇪 فرانکفورت ۲' }, { s: 'se-sto', n: '🇸🇪 استکهلم' }, { s: 'es-mad', n: '🇪🇸 مادرید' },
  { s: 'fr-par', n: '🇫🇷 پاریس' }, { s: 'fr-par-2', n: '🇫🇷 پاریس ۲' }, { s: 'it-mil', n: '🇮🇹 میلان' },
  { s: 'nl-ams', n: '🇳🇱 آمستردام' }, { s: 'no-osl-1', n: '🇳🇴 اسلو' },
  // آسیا (۱۱)
  { s: 'ap-west', n: '🇮🇳 بمبئی' }, { s: 'in-bom-2', n: '🇮🇳 بمبئی ۲' }, { s: 'in-maa', n: '🇮🇳 چنای' },
  { s: 'ap-south', n: '🇸🇬 سنگاپور' }, { s: 'sg-sin-2', n: '🇸🇬 سنگاپور ۲' }, { s: 'ap-southeast', n: '🇦🇺 سیدنی' },
  { s: 'ap-northeast', n: '🇯🇵 توکیو ۲' }, { s: 'jp-tyo-3', n: '🇯🇵 توکیو ۳' }, { s: 'jp-osa', n: '🇯🇵 اوزاکا' },
  { s: 'id-cgk', n: '🇮🇩 جاکارتا' },
  // اقیانوسیه (۱)
  { s: 'au-mel', n: '🇦🇺 ملبورن' }
];
const LINODE_SIZES = [
  { s: 'g6-nanode-1', n: '💎 Nanode 1 vCPU | 1GB | 25GB', f: 's', d: 25 }, { s: 'g6-standard-1', n: '💎 2GB | 1 vCPU | 50GB', f: 's', d: 50 },
  { s: 'g6-standard-2', n: '💎 2 vCPU | 4GB | 80GB', f: 's', d: 80 }, { s: 'g6-standard-4', n: '💎 4 vCPU | 8GB | 160GB', f: 's', d: 160 },
  { s: 'g6-dedicated-2', n: '🚀 2 vCPU | 4GB | 80GB', f: 'd', d: 80 }, { s: 'g6-dedicated-4', n: '🚀 4 vCPU | 8GB | 160GB', f: 'd', d: 160 },
  { s: 'g7-highmem-1', n: '🧠 1 vCPU | 4GB | 20GB', f: 'h', d: 20 }, { s: 'g7-highmem-2', n: '🧠 2 vCPU | 8GB | 40GB', f: 'h', d: 40 },
  { s: 'g7-premium-1', n: '⚡ Premium 2 vCPU | 4GB | 80GB', f: 'p', d: 80 }, { s: 'g7-premium-2', n: '⚡ Premium 4 vCPU | 8GB | 160GB', f: 'p', d: 160 },
  { s: 'g6-gpu-1', n: '🎮 GPU 1xRTX6000 | 8 vCPU | 32GB | 640GB', f: 'u', d: 640 },
  { s: 'g6-metal-1', n: '🖥️ Metal 2xE5-2697 | 36c/72t | 256GB | 1.5TB', f: 'b', d: 1500 }
];
const LINODE_IMAGES = [
  { s: 'linode/ubuntu24.04', n: '🟢 Ubuntu 24.04 LTS' }, { s: 'linode/ubuntu22.04', n: '🟢 Ubuntu 22.04 LTS' },
  { s: 'linode/debian12', n: '🔴 Debian 12' }, { s: 'linode/almalinux9', n: '🟠 AlmaLinux 9' }
];
const FALLBACK_CATALOGS = {
  do: { regions: DO_REGIONS, sizes: DO_SIZES, images: DO_IMAGES, fallback: true },
  linode: { regions: LINODE_REGIONS, sizes: LINODE_SIZES, images: LINODE_IMAGES, fallback: true }
};

const ACTION_NAMES = {
  reboot: "🔄 ری‌استارت", shutdown: "⛔️ خاموش کردن", poweron: "⚡️ روشن کردن",
  destroy: "🗑 حذف دائمی", rebuild: "🛠 نصب مجدد", resize: "📏 تغییر سایز",
  snapshot: "📸 گرفتن اسنپ‌شات", password_reset: "🔑 ریست رمز Root",
  rename: "✏️ تغییر نام", snaps: "🗂 لیست اسنپ‌شات‌ها",
  enable_backups: "🟢 روشن کردن بکاپ", disable_backups: "🔴 خاموش کردن بکاپ"
};
const ALLOWED_ACTIONS = Object.keys(ACTION_NAMES);

// ---------- بودجه زمانی سراسری ----------
// env هر درخواست با یک deadline کپی می‌شود؛ همه‌ی fetch/poll/delay ها از آن تبعیت می‌کنند
function withDeadline(env, ms) { return { ...env, __deadline: Date.now() + ms }; }
function remaining(env) { return env && env.__deadline ? env.__deadline - Date.now() : 1e9; }
function hasTime(env, ms = 2000) { return remaining(env) > ms; }
// بیشترین زمانی که یک زیرعملیات مجاز است مصرف کند (با رزرو برای پیام نهایی تلگرام)
function budget(env, want) { return Math.max(0, Math.min(want, remaining(env) - TG_RESERVE_MS)); }
// Centralized fetch timeout: clamped to the remaining budget with NO minimum
// floor. When the deadline is exhausted the result is 0 and callers must fail
// fast instead of burning a forced 1s+ timeout past their budget.
function fetchTimeoutMs(env, def) {
  return Math.max(0, Math.min(def, remaining(env) - 1500));
}

// ---------- ادمین‌ها و امنیت وب‌هوک ----------
function toAsciiDigits(str) {
  return String(str || '')
    .trim()
    .replace(/["']/g, '')
    .replace(/[۰-۹]/g, d => '0123456789'['۰۱۲۳۴۵۶۷۸۹'.indexOf(d)])
    .replace(/[٠-٩]/g, d => '0123456789'['٠١٢٣٤٥٦٧٨٩'.indexOf(d)]);
}

function getAdminIds(env) {
  // Single source of truth: ADMIN_ID (comma-separated) or ADMINS. No other
  // env alias (CHAT_ID/USER_ID/...) may grant admin access.
  const raw = env.ADMIN_ID || env.ADMINS || '';
  return String(raw).split(',').map(s => toAsciiDigits(s)).filter(Boolean);
}
// ---------- ابزار KV ----------
function getKv(env) {
  if (!env) return null;
  if (env.KV && typeof env.KV.get === 'function') return env.KV;
  for (const k of Object.keys(env)) {
    if (env[k] && typeof env[k].get === 'function' && typeof env[k].put === 'function') {
      return env[k];
    }
  }
  return null;
}

async function safeKvGet(key, env) {
  const kv = getKv(env);
  if (!kv) return null;
  try { return await kv.get(key); } catch (e) { console.error('KV get error'); return null; }
}

async function safeKvPut(key, value, env, ttl = 0) {
  const kv = getKv(env);
  if (!kv) return false;
  try {
    const options = {};
    if (ttl > 0) options.expirationTtl = Math.max(60, ttl);
    await kv.put(key, value, options);
    return true;
  } catch (e) { console.error('KV put error'); return false; }
}
async function safeKvDelete(key, env) {
  const kv = getKv(env);
  if (!kv) return false;
  try { await kv.delete(key); return true; } catch (e) { console.error('KV delete error'); return false; }
}
async function safeKvListKeys(prefix, env) {
  // Bounded prefix listing for janitor passes (cleanup only, never auth).
  try {
    const kv = getKv(env);
    if (!kv || typeof kv.list !== 'function') return null;
    const res = await kv.list({ prefix, limit: 200 });
    const keys = (res && res.keys) || [];
    return keys.map(k => k && k.name).filter(Boolean);
  } catch (e) { console.error('KV list error:', e.message); return null; }
}

// ---------- استیت یکپارچه کاربر (فقط یک جریان در هر لحظه) ----------
// { k: 'wiz', pv, cat, stage: 'name'|'pick'|'pwd'|'confirm', st?, pwd? } | { k:'add_dc', type } | { k:'destroy', id, name, pv } | { k:'rename', id, pv }
async function getState(userId, env) {
  const raw = await safeKvGet(`st_${userId}`, env);
  if (!raw) return null;
  try { const s = JSON.parse(raw); return (s && typeof s === 'object' && s.k) ? s : null; } catch { return null; }
}
async function setState(userId, state, env) {
  return safeKvPut(`st_${userId}`, JSON.stringify(state), env, TEMP_TTL);
}
async function clearState(userId, env) { await safeKvDelete(`st_${userId}`, env); await clearWizCat(userId, env); await clearWizNet(userId, env); }
// کاتالوگ ویزارد جدا از استیت نگه داشته می‌شود تا هر کلیک کیلوبایت‌ها دیتا بازنویسی نکند
async function saveWizCat(userId, cat, env) {
  return safeKvPut(`wizcat_${userId}`, JSON.stringify(cat), env, TEMP_TTL);
}
async function loadWizCat(userId, env) {
  const raw = await safeKvGet(`wizcat_${userId}`, env);
  if (!raw) return null;
  try { const c = JSON.parse(raw); return catOk(c) ? c : null; } catch { return null; }
}
async function clearWizCat(userId, env) { await safeKvDelete(`wizcat_${userId}`, env); }
// شبکه‌ی resolveشده‌ی ویزارد AWS (ساب‌نت/SG/Key) تا ساخت قطعی و قابل‌پیش‌بینی باشد
async function saveWizNet(userId, net, env) {
  return safeKvPut(`wiznet_${userId}`, JSON.stringify(net), env, TEMP_TTL);
}
async function loadWizNet(userId, env) {
  const raw = await safeKvGet(`wiznet_${userId}`, env);
  if (!raw) return null;
  try { const n = JSON.parse(raw); return (n && typeof n === 'object' && n.subnetId) ? n : null; } catch { return null; }
}
async function clearWizNet(userId, env) { await safeKvDelete(`wiznet_${userId}`, env); }
// ذخیره‌ی ویزارد بدون کاتالوگ (کاتالوگ در wizcat می‌ماند)
async function saveWiz(userId, wiz, env) {
  const slim = { ...wiz };
  delete slim.cat;
  return setState(userId, slim, env);
}
// حذف فقط اگر چیزی هست (خواندن ارزان‌تر از نوشتن است)
async function clearStateIfAny(userId, env) {
  const s = await getState(userId, env);
  if (s) await clearState(userId, env);
  else { await clearWizCat(userId, env); await clearWizNet(userId, env); }
}

// ---------- ابزار عمومی ----------
function chunk2(flatButtons) {
  const rows = [];
  for (let i = 0; i < flatButtons.length; i += 2) rows.push(flatButtons.slice(i, i + 2));
  return rows;
}
// یک دکمه در هر ردیف (برای متن‌های طولانی مثل سایزها)
function rows1(flatButtons) { return flatButtons.map(b => [b]); }
const delay = ms => new Promise(res => setTimeout(res, ms));
function escapeHtml(text) {
  if (text == null) return "";
  return String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
const SSH_PUBKEY_RE = /^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp(256|384|521)|sk-ssh-ed25519@openssh\.com|sk-ecdsa-sha2-nistp256@openssh\.com)\s+[A-Za-z0-9+/=]{20,800}(\s+[A-Za-z0-9._@-]{1,128})?$/;
function isValidSshPublicKey(k) {
  const s = String(k == null ? '' : k).trim();
  return s.length <= 1024 && !/[\r\n\x00-\x1f]/.test(s) && SSH_PUBKEY_RE.test(s);
}
function spoiler(secret) { return `<tg-spoiler><code>${escapeHtml(secret)}</code></tg-spoiler>`; }
function isValidServerId(id) { return /^[0-9]+$/.test(String(id)) || isValidAwsInstanceId(id); }
function isValidProviderId(id) { return /^dc_[A-Za-z0-9-]+$/.test(String(id)); }
// DO: هاست‌نیم ۳ تا ۲۰ کاراکتر (حروف کوچک/عدد/خط‌تیره، نه در ابتدا/انتها)
// Linode: لیبل ۳ تا ۳۲ کاراکتر (حروف کوچک/بزرگ/عدد/._-)
function isValidServerNameFor(type, name) {
  const s = String(name == null ? '' : name);
  if (type === 'linode' || type === 'aws') return s.length >= 3 && s.length <= 32 && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(s);
  return /^[a-z0-9]([a-z0-9-]{1,18}[a-z0-9])$/.test(s);
}
function nameHint(type,en=false) {
  if(en)return type==='linode'||type==='aws'?'Use 3–32 English letters, digits, periods, underscores or hyphens':'Use 3–20 lowercase English letters, digits or internal hyphens';
  return (type === 'linode' || type === 'aws')
    ? '۳ تا ۳۲ کاراکتر: حروف انگلیسی (کوچک/بزرگ)، عدد و . _ -'
    : '۳ تا ۲۰ کاراکتر: حروف انگلیسی کوچک، عدد و خط تیره (نه در ابتدا/انتها)';
}
// ورودی نام: در DO حروف بزرگ به کوچک تبدیل می‌شود؛ در Linode حروف بزرگ حفظ می‌شود
function normalizeServerName(type, raw) {
  const s = String(raw == null ? '' : raw).trim();
  return type === 'do' ? s.toLowerCase() : s;
}
function pvKey(p) { return p ? `${p.type}|${p.id}` : ''; }
// Provider-bound server callbacks: buttons carry a short opaque token, never a
// full provider id (`info|Ab3K9x`, `ask|Ab3K9x`, ...). The token resolves from KV
// to the exact {user, provider, server, action, param} it was minted for; the
// active DC is only a display default, never the authority for a direct callback.
function isValidCbProviderId(id) { return /^dc_[A-Za-z0-9-]{1,40}$/.test(String(id || '')); }
function isValidCbToken(t) { return /^[A-Za-z0-9_-]{8,16}$/.test(String(t || '')); }
function cbTokenKey(userId, token) { return `cbtok_${userId}_${token}`; }
const CBTOKEN_TTL = 86400;          // server-action tokens live 24h in KV
const CBTOKEN_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
function newCbToken() {
  // crypto-random 96-bit token, URL-safe, unpredictable (never sequential).
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  let out = '';
  for (const b of bytes) out += CBTOKEN_ALPHABET[b % 64];
  return out;
}
// Mint a token with a blind KV write (put-if-absent): the full context
// {user, provider, server, action, param, expiry} is stored under ONE token
// key, so concurrent sends never race on a shared index — each mint touches
// only its own key. The wire carries token + a short HMAC tag so a forged
// token cannot resolve without the registry entry.
async function mintCbToken(userId, payload, env) {
  // payload: {providerId, serverId, action, param?}
  try {
    if (!env || !getKv(env)) return null;
    const key = await getEncryptionKey(env);
    if (!key) { console.error('mintCbToken refused: no ENCRYPTION_KEY'); return null; }
    const token = newCbToken();
    const now = Date.now();
    const rec = {
      u: String(userId),
      p: String(payload.providerId || ''),
      s: String(payload.serverId || ''),
      a: String(payload.action || ''),
      q: payload.param == null ? null : String(payload.param),
      exp: now + CBTOKEN_TTL * 1000,
    };
    // Blind put-if-absent: token is crypto-random (96-bit), so a collision
    // means a replay of our own mint — regenerate instead of overwriting.
    if (await safeKvGet(cbTokenKey(userId, token), env)) return mintCbToken(userId, payload, env);
    const hkey = await getHmacKey(env);
    if (!hkey) { console.error('mintCbToken refused: no HMAC key'); return null; }
    const mac = await hmacHex(hkey, `${token}|${rec.u}|${rec.p}|${rec.s}|${rec.a}|${rec.q}|${rec.exp}`);
    rec.mac = mac.slice(0, 32); // 128-bit tag is plenty for a callback token
    rec.seal = rec.mac.slice(0, 12); // wire tag: first 12 hex chars of the MAC
    if (!(await safeKvPut(cbTokenKey(userId, token), JSON.stringify(rec), env, CBTOKEN_TTL))) return null;
    return { token, seal: rec.seal };
  } catch (e) { console.error('mintCbToken failed:', e.message); return null; }
}
function splitCbSeal(data) {
  // Wire format token.seal where seal is the 12-char HMAC prefix (48-bit
  // anti-forgery tag; the registry record is authoritative, NOT the seal).
  const s = String(data || '');
  const dot = s.indexOf('.');
  if (dot <= 0) return null;
  const token = s.slice(0, dot), seal = s.slice(dot + 1);
  if (!isValidCbToken(token) || !/^[A-Za-z0-9_-]{1,16}$/.test(seal)) return null;
  return { token, seal };
}
async function openCbToken(userId, token, seal, env) {
  // Resolve a token to its registry record {providerId, serverId, action, param}.
  // Validates: token exists, belongs to this user (key namespacing), not
  // expired (KV TTL + exp field), seal matches the registry MAC (forgery
  // rejected), action present. Never falls back to the active provider.
  try {
    if (!isValidCbToken(token) || !seal) return null;
    const raw = await safeKvGet(cbTokenKey(userId, token), env);
    if (!raw) return null; // unknown, expired, or another user's token
    let o;
    try { o = JSON.parse(raw); } catch { return null; }
    if (!o || typeof o !== 'object') return null;
    if (String(o.u) !== String(userId)) return null;
    if (!o.p || !o.s || !o.a) return null;
    if (Number(o.exp) < Date.now()) return null;
    const hkey = await getHmacKey(env);
    if (!hkey) return null;
    const mac = await hmacHex(hkey, `${token}|${o.u}|${o.p}|${o.s}|${o.a}|${o.q}|${o.exp}`);
    // Wire seal must equal BOTH the recomputed MAC prefix and the stored seal
    // (constant-time compare; a registry-tampering attacker fails the first).
    if (!safeEqualStr(mac.slice(0, 12), String(seal))) return null;
    if (!safeEqualStr(String(o.seal || o.mac || '').slice(0, 12), String(seal))) return null;
    return { providerId: String(o.p), serverId: String(o.s), action: String(o.a), param: o.q == null ? null : String(o.q) };
  } catch { return null; }
}



async function runControlRetention(env) {
  // Scheduler-gate retention: bounded ControlPlane passes over records that
  // carry their own expiry. Unknown/unreviewed receipts, leases, effects and
  // audit entries are never pruned by this pass (see control-plane.js).
  try {
    // Shared auth namespace: idempotency keys, deny list, one-time passwords,
    // bootstrap links, auth throttles and billing-attempt markers.
    await controlCall(env, 'system', 'audit', {op:'retention'});
    await controlCall(env, 'system', 'audit', {op:'lbsweep'});
  } catch { console.error('Retention pass error (shared scope)'); }
  let admins = [];
  try { admins = getAdminIds(env); } catch { return; }
  for (const userId of admins) {
    if (!hasTime(env, 5000)) break;
    let providers = [];
    try { providers = await getProviders(userId, env); } catch { continue; }
    for (const p of providers) {
      if (!hasTime(env, 4000)) break;
      if (!p || p.tokenError || p.awsInvalid) continue;
      // Offline: never spend a cron subrequest rediscovering account identity.
      // An identity that is not cached yet is retried on a later tick.
      const scope = await providerScope(p, env, {offline:true});
      if (!scope) continue;
      try { await controlCall({...env, __accountScope:scope}, userId, p.id, {op:'retention'}); }
      catch { console.error('Retention pass error (account scope)'); }
    }
  }
}


// Resolve a sealed token callback: openCbToken authenticates {user, provider,
// server, action, param}; the provider record is then loaded live and the
// resolved action is checked against the handler's expectation.
async function resolveCbToken(userId, tag, data, expectedAction, env) {
  try {
    const sealed = splitCbSeal(data);
    if (!sealed) return null;
    const opened = await openCbToken(userId, sealed.token, sealed.seal, env);
    if (!opened) return null;
    if (expectedAction && opened.action !== expectedAction) return null;
    const provider = await resolveCbProvider(userId, opened.providerId, env);
    if (!provider) return null;
    return { provider, serverId: opened.serverId, param: opened.param, action: opened.action };
  } catch { return null; }
}
async function resolveCbProvider(userId, pid, env) {
  if (!isValidCbProviderId(pid)) return null;
  const providers = await getProviders(userId, env);
  const p = providers.find(x => x && x.id === pid);
  if (!p || (p.type !== 'do' && p.type !== 'linode' && p.type !== 'aws')) return null;
  if (p.tokenError || p.awsInvalid) return null;
  if ((p.type === 'do' || p.type === 'linode') && !p.token) return null;
  return p;
}
async function cbInfo(userId, pid, sid, env) { return cbRef(userId, 'inf', pid, sid, null, env); }
async function cbAsk(userId, pid, action, sid, env) { return cbRef(userId, 'ask', pid, sid, action, env); }
async function cbExec(userId, pid, action, sid, param, env) { return cbRef(userId, 'exe', pid, sid, action + (param == null ? '' : '|' + param), env); }
async function cbCheckIp(userId, pid, sid, env) { return cbRef(userId, 'cip', pid, sid, null, env); }
// Canonical wire tags: 3 letters + '|' + token(12) + '.' + seal(12) = 29 bytes,
// always far under the 64-byte Telegram limit regardless of provider/server id.
const CBTAG = { inf: 'inf', cip: 'cip', ask: 'ask', exe: 'exe', exec: 'exe' };
async function cbRef(userId, action, pid, sid, param, env) {
  try {
    const m = await mintCbToken(userId, { providerId: pid, serverId: sid, action, param }, env);
    if (!m) return 'list_droplets';
    return `${CBTAG[action] || 'cb'}|${m.token}.${m.seal}`;
  } catch { return 'list_droplets'; }
}
// Snap/resize/rebuild/menu callbacks share the same sealed mechanism with
// distinct tags; the resolver maps every tag back to its canonical action.
async function cbTag(userId, tag, pid, sid, param, env) {
  try {
    const m = await mintCbToken(userId, { providerId: pid, serverId: sid, action: tag, param }, env);
    if (!m) return 'list_droplets';
    const data = `${tag}|${m.token}.${m.seal}`;
    if (cbByteLen(data) > TG_CALLBACK_LIMIT) {
      console.error(`callback token overflow (${cbByteLen(data)}B) for action=${tag}; falling back to list`);
      return 'list_droplets';
    }
    return data;
  } catch { return 'list_droplets'; }
}
function statusEmoji(status) {
  if (status === 'active') return '🟢';
  if (status === 'off') return '🔴';
  return '🟡';
}
function truncate(s, n) { s = String(s || ''); return s.length > n ? s.substring(0, n) + '…' : s; }
// بایت شبکه با مبنای دهدهی SI نمایش داده می‌شود؛ حافظه/دیسک با gbLabel باینری (GiB) — هر دو عمدی و جدا هستند
function formatBytes(bytes) {
  if (bytes == null || isNaN(bytes)) return null;
  const b = Number(bytes);
  if (b === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let idx = Math.floor(Math.log(b) / Math.log(1000));
  if (idx < 0) idx = 0;
  if (idx >= units.length) idx = units.length - 1;
  const val = b / Math.pow(1000, idx);
  return `${val.toFixed(val >= 100 ? 1 : 2)} ${units[idx]}`;
}
function formatDate(iso) {
  if (!iso) return null;
  const d = new Date(iso);
  if (isNaN(d.getTime())) return String(iso);
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Tehran', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false
    }).format(d) + ' (Tehran)';
  } catch { return d.toISOString().replace('T', ' ').substring(0, 19) + ' UTC'; }
}
// در DO و Linode: عدد مثبت = بدهی/پرداخت‌نشده، منفی = اعتبار
function balanceLine(bal,en=false) {
  if(en){
    if(!Number.isFinite(bal))return '💳 Balance: —';
    if(bal>0.005)return `🔴 Outstanding balance: <b>$${bal.toFixed(2)}</b>`;
    if(bal< -0.005)return `💳 Credit: <b>$${Math.abs(bal).toFixed(2)}</b>`;
    return '💳 Balance: <b>$0.00</b> (settled)';
  }
  if (!Number.isFinite(bal)) return '💳 موجودی: —';
  if (bal > 0.005) return `🔴 بدهی پرداخت‌نشده: <b>$${bal.toFixed(2)}</b>`;
  if (bal < -0.005) return `💳 اعتبار حساب: <b>$${Math.abs(bal).toFixed(2)}</b>`;
  return '💳 بدهی: <b>$0.00</b> (تسویه)';
}
function gbLabel(mb) { return `${Math.max(1, Math.round(mb / 1024))}GB`; }

// ---------- مدیریت دیتاسنترها ----------
async function getProviders(userId, env) {
  const raw = await requiredKvGet(`providers_${userId}`, env);
  if (raw == null) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) throw new Error('Invalid provider list');
    const out = [];
    for (const p of parsed) {
      if (!p || typeof p.id !== 'string' || !isValidCbProviderId(p.id) || !['do','linode','aws'].includes(p.type) || (p.type !== 'aws' && typeof p.token !== 'string')) throw new Error('Invalid provider record');
      if (p.type === 'aws') {
        if (!isValidAwsRegion(p.region)) {
          out.push({ ...p, token: null, awsInvalid: true });
          continue;
        }
        const regs = Array.isArray(p.regions) ? p.regions.filter(r => isValidAwsRegion(r)) : [];
        if (!regs.includes(p.region)) regs.unshift(p.region);
        // Per-datacenter AWS credentials are optional: records created before
        // this feature keep using the Worker secrets. A record that DOES carry
        // stored credentials never silently falls back to the env pair, because
        // that could act on a different AWS account.
        const configured = !!(p.awsKeyId || p.awsSecret);
        const awsKeyId = typeof p.awsKeyId === 'string' ? p.awsKeyId.trim() : '';
        let awsSecretPlain = null, awsSessionPlain = null, awsCredError = false;
        if (typeof p.awsSecret === 'string' && p.awsSecret) {
          awsSecretPlain = await decryptToken(p.awsSecret, env);
          if (!awsSecretPlain) awsCredError = true;
        }
        if (typeof p.awsSession === 'string' && p.awsSession) {
          awsSessionPlain = await decryptToken(p.awsSession, env);
          if (!awsSessionPlain) awsCredError = true;
        }
        if (configured && (!isValidAwsAccessKeyId(awsKeyId) || !awsSecretPlain || !isValidAwsSecretAccessKey(awsSecretPlain))) awsCredError = true;
        out.push({ ...p, regions: regs.slice(0, 25), token: null, awsKeyId: awsKeyId || null, awsSecretPlain, awsSessionPlain, awsCredError });
        continue;
      }
      const dec = await decryptToken(p.token, env);
      // Fail closed: an 'enc:' blob that no longer decrypts (key rotated/lost)
      // keeps its stored form flagged — never silently treated as valid.
      // NOTE: a bare non-'enc:' token is a legacy plaintext record; it still
      // authenticates at the provider API (unchanged pre-encryption compat).
      if (p.token && p.token.startsWith('enc:') && !dec) {
        out.push({ ...p, _storedToken: p.token, token: null, tokenError: true });
        continue;
      }
      out.push({ ...p, token: dec });
    }
    return out;
  } catch { throw new ApiFault('STORAGE_CORRUPT', 503, 'اطلاعات ذخیره‌شدهٔ دیتاسنتر قابل خواندن نیست.'); }
}
// دیگر بی‌صدا به DC دیگر fallback نمی‌کند؛ DC خراب با پیام روشن خطا می‌دهد و کاربر خودش سوییچ می‌کند
async function botAccountSelection(userId, env) {
  const [providers, activeId] = await Promise.all([
    getProviders(userId, env),
    safeKvGet(`active_provider_${userId}`, env)
  ]);
  // No silent cross-datacenter fallback: a dangling active id is an explicit
  // error for the caller, never another provider.
  const provider=providers.find(p => p.id === activeId) || null;
  return {provider,accountState:provider?'active':providers.length?'inactive':'empty'};
}
async function getActiveProvider(userId, env) {
  return (await botAccountSelection(userId,env)).provider;
}
async function saveProviders(userId, providers, env) {
  const toStore = [];
  for (const p of providers) {
    if (p.tokenError && p._storedToken) {
      toStore.push({ id: p.id, type: p.type, name: p.name, token: p._storedToken });
      continue;
    }
    if (p.type === 'aws') {
      // Non-sensitive AWS settings. Credentials, when present, are encrypted
      // here and never written to KV in plaintext (fail closed on any AES error).
      const rec = { id: p.id, type: p.type, name: p.name, region: p.region };
      if (Array.isArray(p.regions) && p.regions.length) rec.regions = p.regions.filter(r => isValidAwsRegion(r)).slice(0, 25);
      if (p.keyName) rec.keyName = p.keyName;
      if (Array.isArray(p.sgIds) && p.sgIds.length) rec.sgIds = p.sgIds.slice(0, 5);
      if (p.subnetId) rec.subnetId = p.subnetId;
      let secretEnc = null, sessionEnc = null, keyId = '';
      if (typeof p.awsSecretPlain === 'string' && p.awsSecretPlain) {
        keyId = String(p.awsKeyId || '').trim();
        if (!isValidAwsAccessKeyId(keyId) || !isValidAwsSecretAccessKey(p.awsSecretPlain)) return false;
        secretEnc = await encryptToken(p.awsSecretPlain, env);
        if (typeof secretEnc !== 'string' || !secretEnc.startsWith('enc:')) return false;
        if (typeof p.awsSessionPlain === 'string' && p.awsSessionPlain) {
          sessionEnc = await encryptToken(p.awsSessionPlain, env);
          if (typeof sessionEnc !== 'string' || !sessionEnc.startsWith('enc:')) return false;
        }
      } else if (typeof p.awsSecret === 'string' && p.awsSecret.startsWith('enc:')) {
        // Preserve the already-encrypted pair on unrelated updates (region,
        // key name, security groups). Never accept plaintext passthrough.
        keyId = String(p.awsKeyId || '').trim();
        secretEnc = p.awsSecret;
        if (typeof p.awsSession === 'string' && p.awsSession.startsWith('enc:')) sessionEnc = p.awsSession;
      }
      if (secretEnc) {
        rec.awsKeyId = keyId;
        rec.awsSecret = secretEnc;
        if (sessionEnc) rec.awsSession = sessionEnc;
      }
      toStore.push(rec);
      continue;
    }
    if (p.type === 'do' || p.type === 'linode') {
      // Fail closed: without ENCRYPTION_KEY (or on AES failure) the token must
      // not be persisted in plaintext — saveProviders returns false and the
      // caller shows an error instead of claiming success.
      const encTok = await encryptToken(p.token, env);
      if (typeof encTok !== 'string' || !encTok.startsWith('enc:')) return false;
      toStore.push({ id: p.id, type: p.type, name: p.name, token: encTok });
      continue;
    }
    // No default fallthrough: unknown provider types are dropped, never persisted.
    continue;
  }
  return safeKvPut(`providers_${userId}`, JSON.stringify(toStore), env);
}
// End-of-life purge for a deleted datacenter connection. Once the provider
// record is gone its lease lifecycle can never complete, so without this the
// removed token's control-plane namespace would keep its safety markers and
// pending Telegram warnings indefinitely — alarms kept delivering the
// "Operation interrupted" warning for a datacenter the bot no longer knows.
// Best-effort and non-blocking: the connection itself is already deleted.
//   * scope: cache-first, then a single online identity check; an unresolvable
//     identity is skipped and recorded, never guessed into a wrong namespace;
//   * aliases: if any other remaining provider resolves to the same account
//     scope, the state belongs to that live connection too and is NOT purged;
//   * failure is written to the audit trail instead of surfacing as an error,
//     because it must never make an already-successful deletion look failed.
async function purgeDatacenterControlPlane(userId, provider, remaining, env) {
  if (!provider || !isValidProviderId(provider.id)) return null;
  let purged = null;
  try {
    const scope = await providerScope(provider, env, { offline: true }) || await providerScope(provider, env);
    if (!scope) await addAudit(userId, env, { a: 'purge-control-plane', id: provider.id, p: provider.type, to: 'scope-unavailable' });
    else {
      let shared = false;
      for (const p of remaining || []) {
        if (!p || p.id === provider.id) continue;
        // Cache first, then one online identity check; a remaining provider
        // whose identity still cannot be resolved may own this namespace, so
        // it counts as shared and its locks are never wiped.
        const other = await providerScope(p, env, { offline: true }) || await providerScope(p, env);
        if (!other || other === scope) { shared = true; break; }
      }
      if (shared) {
        // Locks stay with the live owner; only the deleted connection's own
        // pending warnings are closed so its alarms stop.
        const r = await controlCall({ ...env, __accountScope: scope }, userId, provider.id, { op: 'purge', confirm: true, warningsOnly: true });
        if (r.ok) purged = r.purged || null;
        await addAudit(userId, env, { a: 'purge-control-plane', id: provider.id, p: provider.type, to: 'scope-shared' });
      }
      else {
        const r = await controlCall({ ...env, __accountScope: scope }, userId, provider.id, { op: 'purge', confirm: true });
        if (r.ok) purged = r.purged || { leases: null, effects: null, warningsClosed: null };
        await addAudit(userId, env, { a: 'purge-control-plane', id: provider.id, p: provider.type, to: r.ok ? 'purged' : 'control-unavailable' });
      }
    }
  } catch {
    try { await addAudit(userId, env, { a: 'purge-control-plane', id: provider.id, p: provider.type, to: 'purge-error' }); } catch {}
  }
  return purged;
}
// ---------- پایش تحویل هشدارها (cron watchdog) ----------
// دفاع دوم در برابر تکرارهای بلندمدت مثل هشدار ae46ffae: در هر گذر کرون از هر
// دیتاسنتر می‌پرسد آیا هشداری بدون ack بیش از N بار (env.DELIVERY_MAX_SENDS،
// پیش‌فرض ۵) واقعاً به تلگرام ارسال شده است. خودِ ControlPlane تصمیم را می‌گیرد
// و اثر را با دلیل dead-letter ثبت می‌کند؛ اینجا فقط فراخوانی بوردر و ثبت
// ردپای است، هرگز مسیر اصلی کرون را خراب نمی‌کند و بدون ack باقی‌ماندهٔ زیر
// سقف را دست نمی‌زند.
async function runDeliveryWatchdog(env) {
  const e = withDeadline(env, MON_BUDGET_MS);
  for (const userId of getAdminIds(env)) {
    let providers = [];
    try { providers = await getProviders(userId, e) || []; } catch {}
    for (const p of providers) {
      try {
        const scope = await providerScope(p, e, { offline: true });
        if (!scope) continue;
        const r = await controlCall({ ...e, __accountScope: scope }, userId, p.id, { op: 'watchdog', maxSends: e.DELIVERY_MAX_SENDS });
        const closed = (r && r.ok && r.watchdog && r.watchdog.closed) || [];
        for (const w of closed.slice(0, 5)) await addAudit(userId, e, { a: 'watchdog-limit', id: String(w.id), p: p.type, to: String(w.reason) });
      } catch (err) { await noteError(userId, 'delivery-watchdog', err, env); }
    }
  }
}
// Access key IDs are identifiers, not secrets; masking still keeps a full key
// out of chat history while letting the user tell two keys apart.
function maskAwsKeyId(value) {
  const v = String(value || '').trim();
  if (!v) return 'بدون کلید ذخیره‌شده';
  return v.length <= 8 ? '••••' : `${v.slice(0, 4)}…${v.slice(-4)}`;
}
// Replace the stored key pair of an EXISTING AWS datacenter without recreating
// it. The new pair must answer a real EC2 call first; on any failure the old
// keys stay in place and nothing is written. A long-term key pair carries no
// session token, so any previously stored token is dropped.
// Returns {ok,name} | {notFound} | {error,message,saveFailed?}.
async function rotateAwsProviderKeys(userId, providerId, keyId, secret, region, env) {
  if (!isValidProviderId(providerId) || !isValidAwsAccessKeyId(keyId) || !isValidAwsSecretAccessKey(secret) || !isValidAwsRegion(region)) {
    return { error: true, message: '❌ ورودی کلیدهای AWS نامعتبر است.' };
  }
  const known = await getProviders(userId, env);
  const previous = known.find(p => p.id === providerId && p.type === 'aws');
  if (!previous) return { notFound: true };
  const previousKeys = awsKeys(env, previous);
  const oldScope = await awsLegacyScope(previous,env);
  const link = await controlActor(env,oldScope,{op:'aws-scope-locate'});
  const plan = await parseAwsScopePlan(env.AWS_SCOPE_MIGRATION_PLAN);
  if (!link.ok || (!link.target && plan?.sources.includes(oldScope))) {
    return {error:true,message:'پیش از چرخش کلید، انتقال قفل‌ها و رسیدهای AWS باید تأیید شود.'};
  }
  const candidate = { type: 'aws', region, awsKeyId: keyId, awsSecretPlain: secret };
  const probe = await ec2Query(candidate, env, 'DescribeInstances', { 'MaxResults': '5' });
  if (probe.error) return { error: true, message: probe.message };
  let accountVerified = (previous.awsKeyId || previousKeys.id) === keyId;
  if (link.target) {
    const [nextAccount,state] = await Promise.all([
      awsCallerFingerprint(candidate,env), controlActor(env,link.target,{op:'aws-scope-locate'})
    ]);
    if (!nextAccount || 'aws:'+nextAccount!==link.target || !state.ok || state.phase!=='ready') {
      return {error:true,accountMismatch:!!nextAccount&&'aws:'+nextAccount!==link.target,
        message:'هویت کلید جدید با حساب منتقل‌شدهٔ AWS تأیید نشد. کلید قبلی باقی ماند.'};
    }
    const nextScope = await awsLegacyScope(candidate,env);
    const attached = await controlActor(env,nextScope,{op:'aws-scope-source',action:'adopt',target:link.target,plan:state.plan});
    if (!attached.ok) return {error:true,message:'دامنهٔ کلید جدید سابقهٔ مستقل دارد یا قابل بررسی نیست. کلید قبلی باقی ماند.'};
    accountVerified=true;
  } else if (!accountVerified) {
    const [beforeAccount, nextAccount] = await Promise.all([
      awsCallerFingerprint(previous, env), awsCallerFingerprint(candidate, env)
    ]);
    if (beforeAccount && !nextAccount) {
      return { error: true, accountUnconfirmed: true, message: 'هویت حساب AWS کلید جدید قابل‌تأیید نبود. دوباره تلاش کنید.' };
    }
    if (beforeAccount && nextAccount && beforeAccount !== nextAccount) {
      return { error: true, accountMismatch: true, message: 'کلید جدید متعلق به حساب AWS دیگری است. اتصال جداگانه ثبت کنید.' };
    }
    accountVerified = !!(beforeAccount && nextAccount);
  }
  // Re-read after the network round-trip so unrelated edits made meanwhile
  // (region switch, new datacenter) are not overwritten by a stale snapshot.
  const providers = await getProviders(userId, env);
  const target = providers.find(p => p.id === providerId && p.type === 'aws');
  if (!target) return { notFound: true };
  const currentKeys = awsKeys(env, target);
  if (target.awsKeyId !== previous.awsKeyId || target.awsSecret !== previous.awsSecret ||
      target.awsSession !== previous.awsSession || currentKeys.id !== previousKeys.id ||
      currentKeys.secret !== previousKeys.secret || currentKeys.session !== previousKeys.session) {
    return { error: true, message: 'کلید اتصال هنگام بررسی تغییر کرد. چرخش کلید را دوباره شروع کنید.' };
  }
  target.awsKeyId = keyId;
  target.awsSecretPlain = secret;
  delete target.awsSessionPlain;
  target.awsCredError = false;
  if (!(await saveProviders(userId, providers, env))) {
    return { error: true, saveFailed: true, message: '❌ ذخیره‌سازی امن کلیدها ناموفق بود (ENCRYPTION_KEY؟). کلید قبلی تغییر نکرد.' };
  }
  // The catalog cache describes whatever account the previous key saw; drop it
  // so the next fetch re-discovers plans/images for the rotating account.
  const regions = [...new Set([...(target.regions || []), target.region].filter(r => isValidAwsRegion(r)))];
  for (const r of regions) await safeKvDelete(`catalog5_aws_${target.id}_${r}`, env);
  await saveAwsHealth(target.id, { s: 'ok', at: new Date().toISOString(), k: keyId }, env);
  return { ok: true, name: target.name, accountVerified };
}
// ---------- AWS key health (per datacenter, last explicit probe) ----------
// A record only describes the key it was produced with: after a rotation the
// stored fingerprint no longer matches, so a stale verdict is never shown as
// current. Records are written by an explicit health check, by a successful
// rotation, by a real classified auth/permission failure (change-only, so a
// repeatedly failing key does not write on every attempt), and cleared by the
// next successful EC2 call (read-throttled, write only when a failure exists).
const AWS_HEALTH_CODES = {
  auth: ['AuthFailure', 'InvalidClientTokenId', 'SignatureDoesNotMatch', 'UnrecognizedClientException', 'ExpiredToken', 'RequestExpired', 'TokenRefreshRequired', 'ExpiredTokenException'],
  perm: ['AccessDenied', 'AccessDeniedException', 'UnauthorizedOperation', 'UnauthorizedException', 'AccessDeniedFault']
};
function awsHealthKey(providerId) { return `awshealth_${providerId}`; }
async function loadAwsHealth(providerId, env) {
  if (!isValidProviderId(providerId)) return null;
  const raw = await safeKvGet(awsHealthKey(providerId), env);
  if (!raw) return null;
  try {
    const r = JSON.parse(raw);
    if (!r || typeof r !== 'object' || typeof r.s !== 'string') return null;
    return r;
  } catch { return null; }
}
async function saveAwsHealth(providerId, rec, env) {
  if (!isValidProviderId(providerId) || !rec) return false;
  return safeKvPut(awsHealthKey(providerId), JSON.stringify(rec), env);
}
// Static verdict from local state plus the last probe that belongs to the
// CURRENT key. `s` values: ok | auth | perm | error | unchecked | broken | missing.
function awsHealthOf(provider, rec, env) {
  if (!provider || provider.type !== 'aws') return { s: 'unchecked', icon: '🩺', text: 'بررسی نشده' };
  if (provider.awsCredError) return { s: 'broken', icon: '⛔', text: 'کلید ذخیره‌شده قابل رمزگشایی نیست — چرخش کلید لازم است' };
  const keys = awsKeys(env, provider);
  if (!keys.id || !keys.secret) return { s: 'missing', icon: '❌', text: 'بدون کلید (نه کلید دیتاسنتر، نه Secrets ورکر)' };
  const fromWorker = !provider.awsKeyId;
  const fresh = rec && rec.k && rec.k === keys.id ? rec : null;
  if (!fresh) return { s: 'unchecked', icon: '🩺', text: `${fromWorker ? 'کلید ورکر' : 'کلید دیتاسنتر'} — بررسی نشده` };
  const age = fresh.at ? ` — ${awsAgeText(fresh.at)}` : '';
  const base = fromWorker ? 'کلید ورکر' : 'کلید دیتاسنتر';
  if (fresh.s === 'ok') return { s: 'ok', icon: '✅', text: `${base} سالم${age}` };
  if (fresh.s === 'auth') return { s: 'auth', icon: '⛔', text: `احراز هویت ناموفق${age}` };
  if (fresh.s === 'perm') return { s: 'perm', icon: '⚠️', text: `کلید معتبر ولی مجوز EC2 کافی نیست${age}` };
  if (fresh.s === 'error') return { s: 'error', icon: '❔', text: `بررسی نشد (${fresh.code || 'خطای شبکه'})${age}` };
  return { s: 'unchecked', icon: '🩺', text: `${base} — بررسی نشده` };
}
// Real operations are health evidence too: a classified auth/permission
// failure refreshes the verdict for that datacenter, but only when the stored
// verdict actually changes — a persistently broken key seen by every
// monitoring tick never rewrites KV on each attempt. Synthetic providers
// (new-datacenter/rotation probes) and the health probe itself are ignored so
// only real, user-visible failures count once.
async function recordAwsHealthFromFailure(provider, code, env) {
  try {
    if (!provider || provider.type !== 'aws' || !isValidProviderId(provider.id) || provider.__healthProbe) return false;
    const c = String(code || '');
    const state = AWS_HEALTH_CODES.auth.includes(c) ? 'auth' : (AWS_HEALTH_CODES.perm.includes(c) ? 'perm' : null);
    if (!state) return false;
    // A fresh failure invalidates the success-side throttle so the very next
    // successful call is allowed to clear the verdict immediately.
    awsHealthSuccessCheckedAt.delete(provider.id);
    const k = String(provider.awsKeyId || awsKeys(env, provider).id || '');
    const prev = await loadAwsHealth(provider.id, env);
    if (prev && prev.s === state && prev.k === k && prev.code === c) return false;
    return await saveAwsHealth(provider.id, { s: state, code: c, at: new Date().toISOString(), k }, env);
  } catch { return false; }
}
// A successful EC2 call proves the credential pair works again. Clearing a
// recorded auth/permission verdict is throttled per datacenter and per isolate
// (default 5 minutes) so a burst of successful calls costs at most one KV read
// and a write only when a failure verdict actually exists.
const AWS_HEALTH_SUCCESS_INTERVAL_MS = 5 * 60 * 1000;
const awsHealthSuccessCheckedAt = new Map();
function resetAwsHealthSuccessCache() { awsHealthSuccessCheckedAt.clear(); }
async function clearAwsHealthOnSuccess(provider, env) {
  try {
    if (!provider || provider.type !== 'aws' || !isValidProviderId(provider.id) || provider.__healthProbe) return false;
    const now = Date.now();
    if (now - (awsHealthSuccessCheckedAt.get(provider.id) || 0) < AWS_HEALTH_SUCCESS_INTERVAL_MS) return false;
    awsHealthSuccessCheckedAt.set(provider.id, now);
    const prev = await loadAwsHealth(provider.id, env);
    if (!prev || (prev.s !== 'auth' && prev.s !== 'perm')) return false;
    const k = String(provider.awsKeyId || awsKeys(env, provider).id || '');
    if (prev.k !== k) return false; // verdict belongs to a key that is no longer in use
    return await saveAwsHealth(provider.id, { s: 'ok', at: new Date().toISOString(), k }, env);
  } catch { return false; }
}
// One read-only DescribeInstances with the datacenter's own credentials.
async function probeAwsKeyHealth(provider, env) {
  if (provider.awsCredError) return { s: 'broken', at: new Date().toISOString(), k: '' };
  const keys = awsKeys(env, provider);
  if (!keys.id || !keys.secret) return { s: 'missing', k: '' };
  // DescribeInstances accepts MaxResults only in 5..1000; a lower value is
  // rejected with InvalidParameterValue before any IAM check runs, which would
  // report a perfectly valid key as "not checked".
  const res = await ec2Query({ ...provider, __healthProbe: true }, env, 'DescribeInstances', { 'MaxResults': '5' });
  let s = 'ok', code = null;
  if (res.error) {
    code = String(res.code || '');
    if (res.credError || AWS_HEALTH_CODES.auth.includes(code)) s = 'auth';
    else if (AWS_HEALTH_CODES.perm.includes(code)) s = 'perm';
    else s = 'error';
  }
  return { s, code, at: new Date().toISOString(), k: keys.id };
}
// Any user-facing AWS credential failure (auth code messages carry 🔑, the
// undecryptable-key error names the datacenter keys) gets a one-tap path into
// the rotation flow for that same datacenter.
function withAwsRotateKb(text, keyboard, provider) {
  if (!provider || provider.type !== 'aws' || !isValidProviderId(provider.id)) return keyboard;
  const t = String(text || '');
  if (!t.includes('🔑') && !t.includes('کلیدهای AWS این دیتاسنتر')) return keyboard;
  return [[{ text: "🔑 چرخش کلید این دیتاسنتر", callback_data: `aws_rot|${provider.id}` }]].concat(Array.isArray(keyboard) ? keyboard : []);
}
// Health report text. The IAM/auth legend is a glossary, not a verdict: showing
// it under an all-healthy report made a working key look broken, so it appears
// only when at least one datacenter needs attention.
function formatAwsHealthReport(results, skipped = 0, en = false) {
  if (en) {
    const labels = { ok:'Key valid', auth:'Authentication failed', perm:'EC2 permission denied', missing:'Missing credentials', broken:'Stored credentials unreadable. Rotate the key.' };
    const lines = results.map(r => `${r.icon} <b>${escapeHtml(r.name)}</b> — ${labels[r.s] || 'Check failed'}`);
    if (skipped > 0) lines.push(`ℹ️ Skipped ${skipped} accounts (time or account limit).`);
    if (results.some(r => r.s === 'perm')) lines.push('Check IAM access to <code>ec2:DescribeInstances</code>.');
    return '🩺 <b>AWS key health</b>\n\n' + lines.join('\n');
  }
  const lines = results.map(r => `${r.icon} <b>${escapeHtml(r.name)}</b> — ${r.text}`);
  let out = `🩺 <b>سلامت کلید AWS</b>\n\n${lines.join('\n')}`;
  if (skipped > 0) out += `\n\nℹ️ ${skipped} دیتاسنتر دیگر در این نوبت بررسی نشد (سقف ۱۰ تا یا اتمام زمان).`;
  if (results.some(r => r.s !== 'ok')) out += '\n\nℹ️ راهنما: «مجوز کافی نیست» یعنی کلید معتبر است ولی IAM اجازهٔ <code>ec2:DescribeInstances</code> را نداده؛ «احراز هویت ناموفق» یعنی خود کلید/امضا مشکل دارد.';
  return out;
}
// نام یکتا: بیشینه شماره‌ی موجود + ۱ (حذف و افزودن مجدد دیگر نام تکراری نمی‌سازد)
function nextProviderName(providers, type) {
  const prefix = type.toUpperCase();
  let max = 0;
  for (const p of providers) {
    const m = String(p.name || '').match(new RegExp(`^${prefix} (\\d+)$`));
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `${prefix} ${max + 1}`;
}
// NOTE: the former test-only provider seeder was removed from the
// production artifact (see Phase 2). Harness fixtures seed KV directly.

// ---------- قفل عملیات ----------
// get → put → verify. مقدار = token:staleAt تا اگر release شکست بخورد (مثلاً محدودیت ۱ نوشتن/ثانیه/کلید)
// قفل حداکثر LOCK_STALE_MS بماند نه ۶۰ ثانیه TTL. (اتمیک کامل فقط با Durable Object ممکن است)
// Idempotency ledger for destructive web actions. Operation keys are unique
// per caller request (Idempotency-Key header); registration is a blind
// put-if-absent write of a fresh random value followed by ownership compare.
// A replayed key is rejected with 409 and performs no side effect. Residual
// risk (concurrent first-time claims under KV staleness) is documented: the
// ledger narrows the race window but KV cannot close it entirely.
// Actions whose whole workflow is one provider request on every provider.
// Once the provider accepted it nothing is left that could leave the server
// half-done, so the receipt warning is settled instead of becoming a lock and
// an "Operation interrupted" alert after recover. Multi-step workflows
// (resize, rebuild, restore, password_reset on Linode) keep the warning until
// reconciled or acknowledged.
const SETTLE_ON_ACCEPT = new Set(['reboot', 'shutdown', 'poweron', 'destroy', 'rename', 'enable_backups', 'disable_backups']);
// Must run inside runWithLock, after the workflow returned: the lease token
// it needs only exists while the lock is held.
async function settleAccepted(userId, providerId, action, env) {
  if (!SETTLE_ON_ACCEPT.has(action)) return null;
  return controlCall(env, userId, providerId, { op: 'settle' });
}
async function runWithLock(userId, name, baseEnv, fn, release = true) {
  baseEnv.__lockFailure=null;
  const providerId=resourceProvider(name), resource=String(name).split(':').slice(1).join(':') || 'account';
  const providers=await getProviders(userId,baseEnv);
  const provider=providers.find(p=>p.id===providerId);
  const accountScope=provider?await providerScope(provider,baseEnv):null;
  if(!accountScope)return false;
  const prior={token:baseEnv.__controlToken,provider:baseEnv.__controlProvider,user:baseEnv.__controlUser,resource:baseEnv.__controlResource,scope:baseEnv.__accountScope,operation:baseEnv.__operationId};
  baseEnv.__accountScope=accountScope;
  const got=await controlCall(baseEnv,userId,providerId,{op:'acquire',resource});
  if(!got.ok){
    baseEnv.__accountScope=prior.scope;
    baseEnv.__lockFailure=got.reason;
    return false;
  }
  baseEnv.__controlToken=got.token;baseEnv.__controlProvider=providerId;baseEnv.__controlUser=String(userId);baseEnv.__controlResource=resource;
  baseEnv.__operationId=baseEnv.__operationId||got.token;
  try { await fn(); }
  catch(error){
    const rec=await controlCall(baseEnv,userId,providerId,{op:'operation',id:baseEnv.__operationId});
    if(rec.operation?.steps?.length)await controlCall(baseEnv,userId,providerId,{op:'uncertain'});
    throw error;
  }
  finally {
    await controlCall(baseEnv,userId,providerId,{op:'release',token:got.token,resource});
    const warnings=await controlCall(baseEnv,userId,providerId,{op:'warnings'});
    if(warnings.ok&&warnings.warnings.length&&baseEnv.BOT_TOKEN) {
      // Persisted warning is authoritative; alarm retries notification after isolate loss.
      console.warn('Operation completion unverified; inspect operation receipt before retry.');
    }
    baseEnv.__controlToken=prior.token;baseEnv.__controlProvider=prior.provider;baseEnv.__controlUser=prior.user;baseEnv.__controlResource=prior.resource;baseEnv.__accountScope=prior.scope;baseEnv.__operationId=prior.operation;
  }
  return true;
}
// نکته رژیم KV: حذف release فقط برای کرون امن است (کلید حداکثر ۶۰ ثانیه می‌ماند و
// کرون بعدی ۱۰ دقیقه بعد است)؛ مسیر تعاملی release می‌کند تا قفل کاذب نماند.
// dedupe کال‌بک‌های مخرب (تلگرام ممکن است همان آپدیت را دوباره بفرستد)
async function claimIntake(update, env) {
  // Telegram redeliveries are deduped by update_id. A row left in `processing`
  // also blocks a blind replay after an interrupted handler.
  if (update.update_id == null) return {ok:true};
  const from = update.message?.from?.id ?? update.callback_query?.from?.id ?? '';
  return controlCall(env, String(from), 'updates', {op:'intake', id:String(update.update_id), kind:update.callback_query?'callback':'message'});
}
async function markIntakeDone(update, env, outcome, delivery) {
  if (update.update_id == null) return;
  const from = update.message?.from?.id ?? update.callback_query?.from?.id ?? '';
  const result = await controlCall(env, String(from), 'updates', {op:'intakedone', id:String(update.update_id), outcome, delivery});
  if (!result.ok) console.error('Intake completion could not be recorded');
}
async function runIntakeAudit(env) {
  // Surfaces an update whose handler died between claim and completion. This
  // only reports; nothing is replayed, because the command may be destructive.
  try {
    const r = await controlCall(env, 'system', 'updates', {op:'intakestale', afterMs:300000, limit:20});
    if (r.ok && r.total) console.warn('Interrupted Telegram intake requires review:', {total:r.total, ids:(r.stale||[]).map(s=>s.id).slice(0,5)});
  } catch { console.error('Intake audit error'); }
}
async function isDuplicateCallback(cbId, env) {
  if(!cbId)return false;
  const r=await controlCall(env,'telegram','updates',{op:'claim',key:'callback:'+cbId});
  if(r.ok)return false;
  if(r.reason==='duplicate')return true;
  throw new Error('Callback admission unavailable');
}

// ---------- پنجره سکوت مانیتورینگ ----------
async function markQuiet(userId, provider, serverId, env, ttl = QUIET_NORMAL_TTL) {
  await safeKvPut(`mon_quiet_${userId}_${provider.id}_${serverId}`, '1', env, ttl);
}

// ---------- API ----------
async function apiRequest(provider, endpoint, method = 'GET', body = null, env, extraHeaders = null, opts = null) {
  if (!provider) return { error: true, message: "❌ دیتاسنتری فعال نیست." };
  if (provider.type === 'aws') return { error: true, message: "❌ مسیر API نامعتبر برای " };
  if (provider.tokenError) return { error: true, status: 0, message: "❌ توکن این دیتاسنتر قابل رمزگشایی نیست (ENCRYPTION_KEY تغییر کرده؟). آن را حذف و دوباره اضافه کنید یا کلید قبلی را برگردانید." };
  if (!provider.token) return { error: true, status: 0, message: "❌ توکن این دیتاسنتر نامعتبر است." };
  if (remaining(env) < 800) return { error: true, timeout: true, message: "⏳ زمان عملیات تمام شد. لطفاً دوباره تلاش کنید." };
  const rateScope=provider.type+':'+await sha256Hex(provider.token);
  const cooldown=await providerCooldown(env,rateScope);
  if(cooldown)return providerThrottled(cooldown,true);
  if(method!=='GET' && !await mutationGuard(env.__controlUser,provider,(endpoint.match(/\/(?:droplets|instances)\/([0-9]+)/)||[])[1]||env.__controlResource||'',env))return {error:true,message:'قفل ایمنی/مجوز تغییر منابع معتبر نیست یا سرور محافظت شده است.'};
  const isDO = provider.type === 'do';
  const baseUrl = isDO ? 'https://api.digitalocean.com/v2' : 'https://api.linode.com/v4';
  const headers = { 'Authorization': `Bearer ${provider.token}`, 'Content-Type': 'application/json', ...(extraHeaders || {}) };

  const attempt = async () => {
    const options = { method, headers };
    if (body) options.body = JSON.stringify(body);
    // تایم‌اوت از زمان باقی‌مانده‌ی درخواست تبعیت می‌کند (بدون کف اجباری)
    const timeoutMs = fetchTimeoutMs(env, API_TIMEOUT_MS);
    if (!(timeoutMs > 0)) return { error: true, timeout: true, notSent: true, message: "⏳ زمان عملیات تمام شد. لطفاً دوباره تلاش کنید." };
    const res = await fetch(`${baseUrl}${endpoint}`, { ...options, signal: AbortSignal.timeout(timeoutMs) });
    const resText = await res.text();
    if (res.status === 429) {
      const wait=await providerCooldown(env,rateScope,providerRetryAt(res.headers));
      return providerThrottled(wait);
    }
    if (!res.ok) {
      // Raw provider text is server-side diagnostics only; callers receive a
      // stable status code with no provider internals (no XML, no traces).
      console.error(`API error: type=${provider.type} endpoint=${endpoint} status=${res.status}`);
      return { error: true, status: res.status, message: `❌ خطا (${res.status}). لطفاً دوباره تلاش کنید.` };
    }
    if (!resText.trim()) {
      if (method !== 'GET' && !validMutationResponse(provider.type,endpoint,method,null,res.status,true)) {
        await controlCall(env,env.__controlUser,provider.id,{op:'uncertain'});
        return {error:true,unknown:true,message:uncertainMessage};
      }
      return { success: true };
    }
    if(method!=='GET' && /^\s*[^\[{]/.test(resText)){await controlCall(env,env.__controlUser,provider.id,{op:'uncertain'});return {error:true,unknown:true,message:'پاسخ عملیات نامعتبر؛ نتیجه را در دیتاسنتر بررسی کنید.'};}
    try {
      const data = JSON.parse(resText);
      if (method !== 'GET' && !validMutationResponse(provider.type,endpoint,method,data,res.status)) {
        await controlCall(env,env.__controlUser,provider.id,{op:'uncertain'});
        return {error:true,unknown:true,message:uncertainMessage};
      }
      if (Array.isArray(data) && method === 'GET' && provider.type === 'linode' && /^\/regions\/[a-z0-9-]+\/availability$/.test(endpoint))
        return { data };
      if (!data || typeof data !== 'object' || Array.isArray(data)) return {error:true,message:'ساختار پاسخ دیتاسنتر معتبر نیست.'};
      return data;
    }
    catch (e) {
      console.error(`API invalid JSON: type=${provider.type} endpoint=${endpoint} status=${res.status}`);
      if(method!=='GET')await controlCall(env,env.__controlUser,provider.id,{op:'uncertain'});
      return { error: true, unknown:method!=='GET', message: '❌ پاسخ نامعتبر از API دریافت شد.' };
    }
  };

  try {
    if(method!=='GET' && !(await controlCall(env,env.__controlUser,provider.id,{op:'dispatch',step:{action:body?.type||endpoint,target:body?.label||env.__controlResource}})).ok)return {error:true,message:'ثبت قصد عملیات ناموفق بود.'};
    let res = await attempt();
    if(method!=='GET'&&!res.error){
      env.__providerAction=res.action?.id?{kind:'do-action',id:res.action.id}: {kind:'provider-response',ids:(res.droplets||[res.droplet||res]).filter(r=>r?.id!=null).map(r=>r.id)};
      if(!(await controlCall(env,env.__controlUser,provider.id,{op:'pending',receipt:env.__providerAction})).ok)return {error:true,unknown:true,message:uncertainMessage};
    }
    // Nothing reached the provider: record the step as failed (safe to retry)
    // instead of an uncertain effect that locks the server until /ack.
    if(method!=='GET'&&res.error&&res.notSent){await controlCall(env,env.__controlUser,provider.id,{op:'pending',rejected:true});return res;}
    if(method!=='GET'&&res.error&&(res.status>=500||res.timeout)){res.unknown=true;res.message=uncertainMessage;await controlCall(env,env.__controlUser,provider.id,{op:'uncertain'});}
    // Phase 8.9: auxiliary probes (e.g. DO prepayment) pass { retry: false }
    // so a failing side endpoint never adds retry latency to billing.
    const noRetry = !!(opts && opts.retry === false);
    if (!noRetry && method === 'GET' && res?.error && res.status >= 500 && hasTime(env, 5000)) {
      await delay(1200);
      res = await attempt();
    }
    if(method!=='GET'&&res.error&&res.status&&res.status<500)await controlCall(env,env.__controlUser,provider.id,{op:'pending',rejected:true});
    if(method!=='GET' && res.action?.id)env.__providerAction={kind:'do-action',id:res.action.id,serverId:(endpoint.match(/droplets\/([0-9]+)/)||[])[1]};
    return res;
  } catch (e) {
    if(method!=='GET')await controlCall(env,env.__controlUser,provider.id,{op:'uncertain'});
    console.error(`API network error: type=${provider.type} endpoint=${endpoint} err=${e.name}`);
    const isTimeout = /timeout|abort/i.test(e.name + ' ' + e.message);
    return { error: true, unknown:method!=='GET', timeout: isTimeout, message: '❌ خطای ارتباط با دیتاسنتر؛ نتیجهٔ عملیات را پیش از تکرار بررسی کنید.' };
  }
}

const { tgApi, sendTelegramMessage, editTelegramMessage, throttledEditTelegramMessage, answerCallbackQuery, deleteTelegramMessage, sanitizeKeyboard, parseTgRetryAfter, tgEditLastAt } = createTelegramDelivery({ TG_TIMEOUT_MS, remaining, cbByteLen, TG_CALLBACK_LIMIT, truncateToBytes, hasTime, TG_RESERVE_MS, delay, TG_EDIT_MIN_INTERVAL_MS });


// ---------- Poll helpers (بودجه‌دار؛ از زمان باقی‌مانده‌ی درخواست بیشتر صبر نمی‌کنند) ----------
const {pollDoAction,pollLinodeStatus,waitForLinodeOffline,waitForLinodeRunning} =
  createProviderPolling({apiRequest,budget,delay,POLL_INTERVAL_MS});

// ---------- IP Polling ----------
const IPV4_RE = /^(\d{1,3}\.){3}\d{1,3}$/;

const { curateDoRegions, curateDoSizes, curateDoImages, curateLinodeRegions, curateLinodeTypes, curateLinodeImages, linodeTypePrice, linodeRegionPrices } = createProviderPlans({ resolveProviderLocation, DEDICATED_SUB, MAX_SIZE_PRICE, SIZE_FAMILIES, familyFromSlug, SIZES_PER_FAMILY, familyInfo, gbLabel, imageEmoji, LINODE_CLASS_FAMILY });

const { checkAccountNames, listServersForStatus, INV_PAGES_MAX, INV_PAGE_SIZE } = createProviderInventory({ apiRequest, hasTime, awsDescribeAllInstances, MAX_SERVERS_SCAN });
const { getCatalog } = createProviderCatalogs({ fetchAwsCatalog:(...args)=>fetchAwsCatalog(...args), apiRequest, hasTime, curateDoRegions, curateDoSizes, curateDoImages, curateLinodeRegions, curateLinodeTypes, curateLinodeImages, safeKvGet, noteError, safeKvPut, CATALOG_TTL, awsFallbackCatalog, FALLBACK_CATALOGS });

function catOk(c) { return !!(c && Array.isArray(c.regions) && Array.isArray(c.sizes) && Array.isArray(c.images)); }
function sizeFitsRegion(size, regionSlug) {
  return !Array.isArray(size.rg) || !size.rg.length || size.rg.includes(regionSlug);
}

const { linodeRegionalPlans, linodeRegionConflict, linodeConflictShortText, linodeConflictBotText, linodeAvailKey, linodePlanAvailability } = createLinodeAvailability({ safeKvGet, noteError, apiRequest, safeKvPut, LINODE_AVAIL_TTL, resolveProviderLocation, escapeHtml });

const { getBasicDetails, getDigitalOceanTraffic, skippedDoTraffic, normalizeServer, integrateBandwidth } = createProviderDetails({ awsNormalize, isValidServerId, awsDescribeInstance, apiRequest });


const { getLinodeTraffic, getLinodeAccountTransfer } = createLinodeTransfer({ apiRequest, asBillNum });


const { resolveAwsPrice, awsPriceCaption, awsPriceText, awsPriceCacheKey } = createAwsOndemand({ awsTypeInfo, isValidAwsRegion, awsEnvReady, safeKvGet, noteError, awsJson, safeKvPut });


// ---------- Shared price resolver (Phase 8.1) ----------
// ONE authoritative path for plan pricing, consumed by Bot details/confirm
// and Dashboard /api/servers + /api/catalog. Resolution order: AWS exact
// Price List price (ahead of any catalog hit) → curated catalog price →
// provider live plan lookup (Linode, already supported) → explicitly-
// approximate AWS table → null. NEVER 0 / $5 / $6 for unknown.
async function priceForPlan(provider, planId, env, cat) {
  try {
    const pid = String(planId || '').trim();
    if (!provider || !pid || pid === 'N/A') return { price: null, approx: false };
    // Phase 8.6: AWS resolves exact-first (Price List, cached 24h) ahead of
    // any catalog hit, so a stale cached catalog can never shadow an
    // authoritative price. DO/Linode order is unchanged.
    if (provider.type === 'aws') {
      try {
        const exact = await resolveAwsPrice(pid, provider.region, env, provider);
        if (exact && exact.price != null) return { price: exact.price, approx: exact.approx, hourly: exact.hourly != null ? Number(exact.hourly) : null };
      } catch (e) { await noteError(null, 'price:aws', e, env); }
    }
    const c = cat || await getCatalog(provider, env);
    const sz = c && Array.isArray(c.sizes) ? c.sizes.find(x => x && x.s === pid) : null;
    // FIX(billing): the hourly rate rides along with the monthly price so the
    // panel can render the per-hour burn without re-deriving from catalogs.
    const szHourly = (sz && sz.ph != null) ? Number(sz.ph) : ((sz && sz.priceHourly != null) ? Number(sz.priceHourly) : null);
    const rp=provider.region&&sz?.regionPrices?.[provider.region];
    if(rp?.monthly!=null)return {price:Number(rp.monthly),hourly:rp.hourly!=null?Number(rp.hourly):null,approx:false};
    if (sz && sz.p != null) return { price: Number(sz.p), approx: provider.type === 'aws' || !!c.fallback, hourly: Number.isFinite(szHourly) ? szHourly : null };
    if (provider.type === 'linode' && hasTime(env, 5000)) {
      const t = await apiRequest(provider, `/linode/types/${encodeURIComponent(pid)}`, 'GET', null, env);
      if (!t.error && typeof t.pricing?.monthly === 'number') return { price: t.pricing.monthly, approx: false, hourly: typeof t.pricing?.hourly === 'number' ? t.pricing.hourly : null };
    }
      if (provider.type === 'aws') {
        // Phase 8.6 backstop: resolver above already fell back to the table;
        const info = awsTypeInfo(pid);
        if (info && info.p != null) return { price: info.p, approx: true };
      }
    return { price: null, approx: false };
  } catch (e) { return { price: null, approx: false }; }
}
/** @returns {Promise<{error?:boolean,message?:string,id?:string|number,name?:string,status?:string,rawState?:string,ip?:string,ipv6?:string,privateIp?:string,publicDns?:string,az?:string,keyName?:string,cpu?:number,ram?:string,disk?:number,plan?:string,os?:string,region?:string,location?:{flag?:string,regionName?:string},backups?:boolean,priceMonthly?:number,priceApprox?:boolean,trafficState?:string,trafficDisplay?:string,trafficMeta?:ReturnType<typeof doTrafficMeta>,createdAt?:string,lastChecked?:string}>} */
async function getServerDetails(provider, serverId, env) {
  const details = await getBasicDetails(provider, serverId, env);
  if (details.error) return details;
  const isDO = provider.type === 'do';
  const isAwsDet = provider.type === 'aws';
  // AWS: ترافیک لحظه‌ای بدون CloudWatch در دسترس نیست؛ صادقانه Unavailable
  const traffic = isAwsDet ? { usedBytes: null, quotaBytes: null, error: false, unavailable: true } : hasTime(env, 6000)
    ? (isDO ? await getDigitalOceanTraffic(provider, serverId, env, details.createdAt) : await getLinodeTraffic(provider, serverId, env))
    : (isDO ? skippedDoTraffic('budget-exhausted', details.createdAt) : { usedBytes: null, quotaBytes: null, error: false, unavailable: true });

  let trafficDisplay = null, trafficState = 'unavailable';
  if (!traffic.error && !traffic.unavailable && traffic.usedBytes != null) {
    // FIX: Linode traffic is displayed on the provider's OWN base-2 GB scale
    // (matching the cards and the pool card). The old formatBytes() mixed a
    // base-1000 label over a base-2 number, so detail view and grid disagreed.
    if ('coverage' in traffic) {
      trafficDisplay = `${(traffic.usedBytes / 1073741824).toFixed(2)} GiB (تخمین بازهٔ مشاهده‌شده؛ پوشش ${traffic.coverage.percent}٪)`;
      trafficState = traffic.status;
    } else {
      trafficDisplay = `${'usedGb' in traffic && traffic.usedGb != null ? traffic.usedGb.toFixed(2) : formatBytes(traffic.usedBytes)} GB${'quotaGb' in traffic && traffic.quotaGb != null ? ` / ${traffic.quotaGb} GB (سهم این‌لاین از استخر)` : ''}`;
      trafficState = 'ok';
    }
  } else if (traffic.error) trafficState = 'error';

  // Phase 8.1: single shared price path (catalog → live lookup → AWS table).
  let priceMonthly = details.priceMonthly;
  let priceApprox = null; // Phase 8.6.1: set for AWS only; DO/Linode rendering unchanged.
  if ((priceMonthly == null || isAwsDet) && hasTime(env, 5000)) {
    try {
      const resolved = await priceForPlan({...provider,region:details.region||provider.region}, details.plan, env);
      if (resolved.price != null) {
        priceMonthly = resolved.price;
        if (isAwsDet) priceApprox = resolved.approx;
      }
    } catch (e) { await noteError(null, 'price:details', e, env); }
  }

  return { ...details, priceMonthly, priceApprox, trafficDisplay, trafficState, ...(isDO ? {trafficMeta:doTrafficMeta(traffic)} : {}), lastChecked: new Date().toISOString() };
}

// ---------- اعتبارسنجی جریان ساخت ----------
function idxOk(list, idx) {
  const n = Number(idx);
  return !!(list && Number.isInteger(n) && n >= 0 && n < list.length && String(idx) === String(n));
}
function stOk(cat, st, type = 'do') {
  if (!catOk(cat) || !st) return false;
  if (!(isValidServerNameFor(type, st.name) && idxOk(cat.regions, st.r) && idxOk(cat.sizes, st.s) && idxOk(cat.images, st.i) && (st.v === '0' || st.v === '1'))) return false;
  if (st.c != null && !isValidCount(st.c)) return false;
  return sizeFitsRegion(cat.sizes[Number(st.s)], cat.regions[Number(st.r)].s);
}
// ---------- Phase 8.2: shared provider-authoritative Web validation ----------
// Same compatibility semantics as the Bot wizard (stOk/sizeFitsRegion), keyed by
// live catalog slugs for the Web Panel. Reuses the Phase 8.1 catalog path
// (getCatalog — live curated, static emergency fallback). Never a second
// catalog, never invented data: unknown arch/capability fails OPEN (allowed),
// unknown region/plan/image fails CLOSED (rejected).
function validateCatalogSelection(cat, sel) {
  if (!catOk(cat)) return { ok: false, message: 'کاتالوگ دیتاسنتر در دسترس نیست. چند لحظه بعد دوباره تلاش کنید.' };
  const region = String(sel.region || '').trim();
  const size = String(sel.size || '').trim();
  const image = String(sel.image || '').trim();
  if (!cat.regions.some(r => r && r.s === region)) return { ok: false, message: 'ریجن نامعتبر است.' };
  const sizeRec = cat.sizes.find(s => s && s.s === size) || cat.hourlySizes?.find(s => s.s === size);
  if (!sizeRec) return { ok: false, message: 'سایز نامعتبر است.' };
  if (!sizeFitsRegion(sizeRec, region)) return { ok: false, message: 'پلن انتخاب‌شده در این ریجن موجود نیست.' };
  const imgRec = (cat.createImages || cat.images).find(i => i && i.s === image);
  if (!imgRec) return { ok: false, message: 'سیستم‌عامل نامعتبر است.' };
  const message = imageSelectionError(imgRec, region, sizeRec);
  if (message) return { ok: false, message };
  return { ok: true, region, size, image, sizeRec, imgRec };
}
// ---------- Batch creation (Feature 1): count validation + name expansion ----------
function parseCount(raw) {
  const n = Number(String(raw == null ? '' : raw).trim());
  return Number.isInteger(n) ? n : NaN;
}
function isValidCount(raw) {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 && n <= MAX_CREATE_COUNT && String(Number(raw)) === String(Math.trunc(Number(raw)));
}
function normalizeCount(raw) {
  const n = parseCount(raw);
  if (!Number.isInteger(n) || n < 1 || n > MAX_CREATE_COUNT) return null;
  return n;
}
function stCount(st) {
  if (!st || st.c == null) return DEFAULT_CREATE_COUNT;
  const n = Number(st.c);
  return isValidCount(n) ? n : DEFAULT_CREATE_COUNT;
}
// نام‌های batch: base-01, base-02, ... با truncate برای سقف طول هر پرووایدر
function maxNameLenFor(type) {
  return type === 'do' ? 20 : 32;
}
function expandBatchNames(type, base, count) {
  const n = normalizeCount(count) || DEFAULT_CREATE_COUNT;
  if (n <= 1) return [String(base)];
  const maxLen = maxNameLenFor(type);
  const out = [];
  for (let i = 0; i < n; i++) {
    const suffix = `-${String(i + 1).padStart(2, '0')}`;
    const allowBase = Math.max(1, maxLen - suffix.length);
    let b = String(base);
    if (type === 'do') b = b.toLowerCase();
    if (b.length > allowBase) b = b.slice(0, allowBase).replace(/[-._]+$/, '') || b.slice(0, allowBase);
    let cand = `${b}${suffix}`;
    // تضمین اعتبار نهایی؛ اگر truncate باعث نامعتبر شد، fallback به base کوتاه‌شده + ایندکس ساده
    if (!isValidServerNameFor(type, cand)) {
      cand = `${b.slice(0, Math.max(1, maxLen - 2))}-${i + 1}`.slice(0, maxLen);
    }
    out.push(cand);
  }
  // یکتایی درون batch (اگر truncate باعث تکرار شد، پسوند یکتا اضافه کن)
  const seen = new Set();
  return out.map((nm, i) => {
    let c = nm;
    let k = 1;
    while (seen.has(c.toLowerCase())) { c = `${nm.slice(0, maxLen - 2)}~${k}`.slice(0, maxLen); k++; }
    seen.add(c.toLowerCase());
    return c;
  });
}
function buildCountText(type, cat, baseSt, hasPassword, en=false) {
  const size = cat.sizes[Number(baseSt.s)];
  const img = cat.images[Number(baseSt.i)];
  const region = cat.regions[Number(baseSt.r)];
  if(en)return `🔢 <b>Instance count</b>\n\nBase name: <code>${escapeHtml(baseSt.name)}</code>\nRegion: ${escapeHtml(region?.n||'')}\nPlan: ${escapeHtml(size?.n||'')}\nImage: ${escapeHtml(img?.n||'')}${hasPassword?'\nPassword set':''}\n\nChoose a number from 1 to ${MAX_CREATE_COUNT}. Multiple instances use numbered names such as <code>${escapeHtml(baseSt.name)}-01</code>.`;
  return `🔢 <b>تعداد نمونه‌ها</b>\n\n📝 نام پایه: <code>${escapeHtml(baseSt.name)}</code>\n📍 ${escapeHtml(region ? region.n : '')}\n💾 ${escapeHtml(size ? size.n : '')}\n💿 ${escapeHtml(img ? img.n : '')}${hasPassword ? '\n🔑 رمز: دارد' : ''}\n\nچند نمونه‌ی یکسان بسازم؟ (حداکثر ${MAX_CREATE_COUNT})\nنام‌ها خودکار شماره‌گذاری می‌شوند: <code>${escapeHtml(baseSt.name)}-01</code>، <code>${escapeHtml(baseSt.name)}-02</code>، ...\n\nیا عدد ۱ تا ${MAX_CREATE_COUNT} را ارسال کنید:`;
}
function countButtons(baseSt, hasPassword, en=false) {
  const h = hasPassword ? '1' : '0';
  const rows = [];
  const btns = COUNT_OPTIONS.filter(n => n >= 1 && n <= MAX_CREATE_COUNT).map(n => ({ text: n === 1 ? '1️⃣ 1' : n === 2 ? '2️⃣ 2' : n === 3 ? '3️⃣ 3' : n === 5 ? '5️⃣ 5' : `🔢 ${n}`, callback_data: wizCb('wcpick', baseSt.name, baseSt.r, baseSt.s, baseSt.i, baseSt.v, h, n) }));
  // دو دکمه در هر ردیف برای فشردگی
  for (let i = 0; i < btns.length; i += 2) rows.push(btns.slice(i, i + 2));
  rows.push([{ text: en?'❌ Cancel':'❌ لغو', callback_data: 'wx' }]);
  return rows;
}
// مسیر مشترک count -> confirm (برای دکمه wcpick و ورودی دستی). useEdit=true برای callback، false برای پیام متنی.
async function routeCountToConfirm(userId, chatId, messageId, provider, wiz, baseSt, count, hasPassword, env, useEdit) {
  const st = { ...baseSt, c: String(count) };
  if (!stOk(wiz.cat, st, provider.type)) {
    await clearState(userId, env);
    const m = '❌ داده‌های ساخت نامعتبر است.';
    if (useEdit) await editTelegramMessage(chatId, messageId, m, env, [[{ text: '🔙 منوی اصلی', callback_data: 'main_menu' }]]);
    else await sendTelegramMessage(chatId, m, env, [[{ text: '🔙 منوی اصلی', callback_data: 'main_menu' }]]);
    return;
  }
  if (provider.type === 'aws') {
    if (useEdit) await editTelegramMessage(chatId, messageId, '⏳ بررسی شبکه و Key Pair...', env, []);
    else await sendTelegramMessage(chatId, '⏳ بررسی شبکه و Key Pair...', env, []);
    const netPre = await awsResolveNetwork(provider, env, { provision: false });
    const keyNames = (!netPre.error && Array.isArray(netPre.keys) ? netPre.keys : []).filter(k => isValidKeyName(k)).slice(0, 20);
    try { wiz.cat.keys = keyNames; await saveWizCat(userId, wiz.cat, env); } catch (e) { await noteError(userId, 'wizard:keys', e, env); }
    let wizNet = null, netErr = null;
    if (!netPre.error && netPre.subnetId && (netPre.sgIds.length || netPre.sgPlanned)) {
      wizNet = { region: provider.region || null, subnetId: netPre.subnetId, subnets: netPre.subnets || [], sgIds: netPre.sgIds.slice(0, 5), keyName: netPre.keyName || null, notes: netPre.notes || [], keyCount: keyNames.length };
      await saveWizNet(userId, wizNet, env);
    } else {
      await clearWizNet(userId, env);
      netErr = netPre.error ? netPre.message : null;
    }
    // Catalog-drift binding (Phase 4 §2): positional indices can silently
    // change meaning if the catalog shifts between selection and confirmation.
    // The resolved slugs are pinned at confirm time and re-verified at `we`.
    const pin = { stS: wiz.cat.sizes[Number(st.s)] ? wiz.cat.sizes[Number(st.s)].s : null, stI: wiz.cat.images[Number(st.i)] ? wiz.cat.images[Number(st.i)].s : null };
    if (!(await saveWiz(userId, { ...wiz, stage: 'confirm', st, pwd: undefined, ...pin }, env))) {
      await clearState(userId, env);
      const m = '❌ ذخیره‌سازی KV ناموفق بود؛ تایید ثبت نشد. از اول شروع کنید.';
      if (useEdit) await editTelegramMessage(chatId, messageId, m, env, [[{ text: "🔙 منوی اصلی", callback_data: "main_menu" }]]);
      else await sendTelegramMessage(chatId, m, env, [[{ text: "🔙 منوی اصلی", callback_data: "main_menu" }]]);
      return;
    }
    const kbConfirm = confirmButtons(st, false, botEnglish(env));
    if (keyNames.length > 1) kbConfirm.unshift([{ text: `🔑 Key: ${wizNet && wizNet.keyName ? wizNet.keyName : keyNames[0]} (${botEnglish(env)?'Change':'تغییر'})`, callback_data: wizCb('wkc', st.name, st.r, st.s, st.i, st.c) }]);
    const txt = buildAwsConfirmText(wiz.cat, st, wizNet, netErr, botEnglish(env));
    if (useEdit) await editTelegramMessage(chatId, messageId, txt, env, kbConfirm);
    else await sendTelegramMessage(chatId, txt, env, kbConfirm);
    return;
  }
  // do / linode: رمز (اگر بود) حفظ می‌شود
  const keepPwd = wiz.pwd && hasPassword ? wiz.pwd : (hasPassword ? wiz.pwd : undefined);
  if (!(await saveWiz(userId, { ...wiz, stage: 'confirm', st, pwd: keepPwd }, env))) {
    await clearState(userId, env);
    const m = '❌ ذخیره‌سازی KV ناموفق بود؛ تایید ثبت نشد. از اول شروع کنید.';
    if (useEdit) await editTelegramMessage(chatId, messageId, m, env, [[{ text: "🔙 منوی اصلی", callback_data: "main_menu" }]]);
    else await sendTelegramMessage(chatId, m, env, [[{ text: "🔙 منوی اصلی", callback_data: "main_menu" }]]);
    return;
  }
  const txt = buildConfirmText(provider.type, wiz.cat, st, !!hasPassword, botEnglish(env));
  const kb = confirmButtons(st, !!hasPassword, botEnglish(env));
  if (useEdit) await editTelegramMessage(chatId, messageId, txt, env, kb);
  else await sendTelegramMessage(chatId, txt, env, kb);
}
// ---------- Async IP polling (Feature 2): single-call ip+status + backoff updater ----------
// یک API call برای هر دو (IP + status) تا rate-limit نصف شود
async function fetchServerIpStatus(provider, serverId, env) {
  try {
    if (provider.type === 'do') {
      const res = await apiRequest(provider, `/droplets/${serverId}`, 'GET', null, env);
      if (res.error) return { error: true, message: res.message, status: res.status };
      const d = res.droplet;
      if (!d) return { error: true, message: 'سرور پیدا نشد.' };
      const ip = d.networks?.v4?.find(n => n.type === 'public')?.ip_address || null;
      return { ip: ip && IPV4_RE.test(ip) ? ip : null, status: d.status || null };
    }
    if (provider.type === 'linode') {
      const res = await apiRequest(provider, `/linode/instances/${serverId}`, 'GET', null, env);
      if (res.error) return { error: true, message: res.message, status: res.status };
      const ip = res.ipv4?.[0] || null;
      return { ip: ip && IPV4_RE.test(ip) ? ip : null, status: res.status || null };
    }
    if (provider.type === 'aws') {
      const r = await awsDescribeInstance(provider, env, serverId);
      if (r.error) return { error: true, message: r.message, status: r.status };
      const ip = r.instance.publicIp || null;
      return { ip: ip && IPV4_RE.test(ip) ? ip : null, status: r.instance.state || null };
    }
    return { error: true, message: 'نوع دیتاسنتر مشخص نیست.' };
  } catch (e) {
    return { error: true, message: String(e?.message || e).slice(0, 120) };
  }
}
function ipPollDelayMs(attempt) {
  // exponential backoff ملایم: 3s -> ~5s سقف (spec: هر ۳ تا ۵ ثانیه)
  const d = IP_POLL_BASE_MS * Math.pow(1.25, Math.max(0, attempt));
  return Math.min(IP_POLL_MAX_INTERVAL_MS, Math.round(d));
}
// NOTE (#7): IP availability (not power state) is the resolution criterion —
// pollers resolve on first valid public IPv4. A prior isServerActive() helper was
// removed as dead code to avoid implying an active/running gate that isn't enforced.
// متن نهایی تک‌سرور برای updater (همان قالب executeCreate تا parse-error ندهد)
function renderSingleIpText(o) {
  // o: {baseName, serverId, ip, hwLine, passPart, priceLine, timedOut}
  if(o.en){
    const ip=o.ip ? escapeHtml(o.ip) : 'Pending';
    const tail=o.ip ? '' : o.timedOut ? '\n\n⚠️ IP wait timed out. Check again below.' : '\n\n⏳ Waiting for an IP address. Check again shortly.';
    return `🎉 <b>Server created</b>\n📝 Name · <code>${escapeHtml(o.baseName)}</code>\n🆔 ID: <code>${escapeHtml(o.serverId ?? '—')}</code>\n🌐 IP: <code>${ip}</code>${o.hwLine||''}\n${o.passPart||''}${o.priceLine||''}${tail}`;
  }
  const ipPart = o.ip ? `<code>${escapeHtml(o.ip)}</code>` : '<code>در حال تخصیص</code>';
  const tail = o.ip ? '' : (o.timedOut ? '\n\n⚠️ زمان انتظار برای تخصیص IP تمام شد. با دکمهٔ زیر دوباره بررسی کنید.' : '\n\n⏳ IP هنوز تخصیص نیافته؛ در حال پیگیری خودکار... چند لحظه بعد «بررسی مجدد» را بزنید.');
  return `🎉 <b>سرور ایجاد شد!</b>\n📝 نام: <code>${escapeHtml(o.baseName)}</code>\n🆔 ID: <code>${escapeHtml(o.serverId ?? '—')}</code>\n🌐 IP: ${ipPart}${o.hwLine || ''}\n${o.passPart || ''}${o.priceLine || ''}${tail}`;
}
async function singleIpKeyboard(userId, serverId, ipResolved, providerId, env) {
  if (!serverId) return [[{ text: botEnglish(env)?'📋 Servers':'📋 لیست سرورها', callback_data: 'list_droplets' }]];
  // Fail closed: without a bound provider id there is no safe server target —
  // list-only keyboard instead of an unbound info button (would hit #3 again).
  if (!isValidCbProviderId(providerId)) return [[{ text: botEnglish(env)?'📋 Servers':'📋 لیست سرورها', callback_data: 'list_droplets' }]];
  const infoCb = await cbInfo(userId, providerId, serverId, env);
  if (ipResolved) return [[{ text: botEnglish(env)?'🔍 Server details':'🔍 جزئیات سرور', callback_data: infoCb }, { text: botEnglish(env)?'📋 Servers':'📋 لیست سرورها', callback_data: 'list_droplets' }]];
  return [[{ text: botEnglish(env)?'🔄 Check IP again':'🔄 بررسی مجدد IP', callback_data: await cbCheckIp(userId, providerId, serverId, env) }, { text: botEnglish(env)?'📋 Servers':'📋 لیست سرورها', callback_data: 'list_droplets' }]];
}
const batchIpLine = (it, i, en) => `${i + 1}. <code>${escapeHtml(it.name)}</code> — ID <code>${escapeHtml(it.id)}</code> — 🌐 IP: ${it.ip ? `<code>${escapeHtml(it.ip)}</code>` : en ? '<code>Pending</code>' : '<code>در حال تخصیص</code>'}`;
function renderBatchIpText(o) {
  // o: {baseName, count, items:[{id,name,ip}], hwLine, passPart, priceLine, timedOut, allResolved}
  const lines = o.items.map((it,i)=>batchIpLine(it,i,o.en));
  if(o.en){
    const tail=o.allResolved ? '' : o.timedOut ? '\n\n⚠️ IP wait timed out. Refresh to check again.' : '\n\n⏳ Waiting for IP addresses. Refresh shortly.';
    return `🎉 <b>Servers created · ${o.items.length}</b>\n📝 Base name · <code>${escapeHtml(o.baseName)}</code>${o.hwLine||''}${o.priceLine||''}\n${o.passPart||''}\n\n${lines.join('\n')}${tail}`;
  }
  const tail = o.allResolved ? '' : (o.timedOut ? '\n\n⚠️ زمان انتظار برای تخصیص IP تمام شد. با دکمهٔ زیر دوباره بررسی کنید.' : '\n\n⏳ IPهای باقی‌مانده در حال پیگیری خودکار... چند لحظه بعد «🔄 بروزرسانی» را بزنید.');
  return `🎉 <b>${o.items.length} سرور ایجاد شد!</b>\n📝 نام پایه: <code>${escapeHtml(o.baseName)}</code>${o.hwLine || ''}${o.priceLine || ''}\n${o.passPart || ''}\n\n${lines.join('\n')}${tail}`;
}
async function batchIpKeyboard(userId, items, providerId, env) {
  const flat = [];
  for (const x of (items || []).filter(x => x && x.id)) {
    flat.push({ text: `${x.ip ? '🟢' : '🟡'} ${truncate(x.name || String(x.id), 22)}`, callback_data: await cbInfo(userId, providerId, x.id, env) });
  }
  const kb = chunk2(flat);
  kb.push([{ text: botEnglish(env)?'🔄 Refresh':'🔄 بروزرسانی', callback_data: 'list_droplets' }, { text: botEnglish(env)?'🔙 Menu':'🔙 منو', callback_data: 'main_menu' }]);
  return kb;
}
// worker پس‌زمینه: best-effort first pass در waitUntil (صفر بلاک در مسیر وب‌هوک) +
// تسویه‌ی بادوام در تیک cron (runIpWatches) تا سقف IP_POLL_MAX_MS — چون waitUntil
// بعد از پاسخ (~۳۰ ثانیه) تضمینی نیست، watch در KV ثبت می‌شود و cron ادامه می‌دهد.
// اولین poll فوری است (بدون sleep اولیه) تا در تست‌ها و عمل سریع حل شود؛
// ادامه با backoff ۳ تا ۵ ثانیه. هر چرخه حداکثر یک edit تجمیعی (coalesced)
// با گلوگاه حداقل فاصله می‌زند تا 429 تلگرام نگیریم.
async function backgroundIpPollSingle(env, provider, chatId, messageId, baseCtx, userId) {
  const cbUser = userId != null ? userId : baseCtx.userId;
  // baseCtx: {baseName, serverId, hwLine, passPart, priceLine, providerId?}
  const maxMs = ipPollMaxMs(env);
  const start = Date.now();
  let attempt = 0;
  let lastIp = baseCtx.initialIp || null;
  // اگر از اول IP داشتیم، کاری نیست
  if (lastIp) return;
  for (;;) {
    const elapsed = Date.now() - start;
    if (elapsed >= maxMs) break;
    if (env && env.__deadline && Date.now() > env.__deadline - TG_RESERVE_MS - 1500) break;
    if (attempt > 0) {
      const wait = ipPollDelayMs(attempt);
      await delay(Math.min(wait, Math.max(0, maxMs - elapsed)));
      if (env && env.__deadline && Date.now() > env.__deadline - TG_RESERVE_MS - 1000) break;
    }
    const cur = await fetchServerIpStatus(provider, baseCtx.serverId, env);
    attempt++;
    if (!cur.error && cur.ip) {
      lastIp = cur.ip;
      const text = renderSingleIpText({ en:botEnglish(env), ...baseCtx, ip: lastIp, timedOut: false });
      await throttledEditTelegramMessage(chatId, messageId, text, env, await singleIpKeyboard(cbUser, baseCtx.serverId, true, baseCtx.providerId || (provider && provider.id), env));
      return;
    }
    // خطای 404/قطعی: ادامه بی‌فایده نیست (ممکن است eventually consistent باشد) — فقط خطای احراز هویت را متوقف کن
    if (cur.error && (cur.status === 401 || cur.status === 403)) break;
    if (Date.now() - start >= maxMs) break;
  }
  // timeout fallback (فقط اگر هنوز IP نیامده)
  if (!lastIp) {
    const text = renderSingleIpText({ en:botEnglish(env), ...baseCtx, ip: null, timedOut: true });
    await throttledEditTelegramMessage(chatId, messageId, text, env, await singleIpKeyboard(cbUser, baseCtx.serverId, false, baseCtx.providerId || (provider && provider.id), env));
  }
}
async function backgroundIpPollBatch(env, provider, chatId, messageId, batchCtx, userId) {
  const cbUser = userId != null ? userId : batchCtx.userId;
  // batchCtx: {baseName, items:[{id,name,ip}], hwLine, passPart, priceLine, providerId?}
  const maxMs = ipPollMaxMs(env);
  const start = Date.now();
  let attempt = 0;
  const state = new Map(batchCtx.items.map(it => [String(it.id), it.ip || null]));
  const allDone = () => [...state.values()].every(Boolean);
  if (allDone()) return;
  let lastRendered = JSON.stringify([...state.entries()]);
  for (;;) {
    const elapsed = Date.now() - start;
    if (elapsed >= maxMs) break;
    if (env && env.__deadline && Date.now() > env.__deadline - TG_RESERVE_MS - 1500) break;
    if (attempt > 0) {
      const wait = ipPollDelayMs(attempt);
      await delay(Math.min(wait, Math.max(0, maxMs - elapsed)));
      if (env && env.__deadline && Date.now() > env.__deadline - TG_RESERVE_MS - 1000) break;
    }
    // sequential برای احترام به rate-limit (۵k/hr) — نه موازی تهاجمی؛
    // همه‌ی آیتم‌های باقی‌مانده در یک چرخه خوانده و با یک edit تجمیعی به‌روز می‌شوند.
    for (const it of batchCtx.items) {
      if (state.get(String(it.id))) continue;
      const cur = await fetchServerIpStatus(provider, it.id, env);
      if (!cur.error && cur.ip) state.set(String(it.id), cur.ip);
      if (env && env.__deadline && Date.now() > env.__deadline - TG_RESERVE_MS - 1000) break;
    }
    attempt++;
    const sig = JSON.stringify([...state.entries()]);
    if (sig !== lastRendered) {
      lastRendered = sig;
      const items = batchCtx.items.map(it => ({ ...it, ip: state.get(String(it.id)) || null }));
      const done = items.every(x => x.ip);
      const text = renderBatchIpText({ en:botEnglish(env), baseName: batchCtx.baseName, items, hwLine: batchCtx.hwLine, passPart: batchCtx.passPart, priceLine: batchCtx.priceLine, timedOut: false, allResolved: done });
      await throttledEditTelegramMessage(chatId, messageId, text, env, await batchIpKeyboard(cbUser, items, batchCtx.providerId || (provider && provider.id), env));
      if (done) return;
    }
    if (allDone()) return;
    if (Date.now() - start >= maxMs) break;
  }
  if (!allDone()) {
    const items = batchCtx.items.map(it => ({ ...it, ip: state.get(String(it.id)) || null }));
    const text = renderBatchIpText({ en:botEnglish(env), baseName: batchCtx.baseName, items, hwLine: batchCtx.hwLine, passPart: batchCtx.passPart, priceLine: batchCtx.priceLine, timedOut: true, allResolved: false });
    await throttledEditTelegramMessage(chatId, messageId, text, env, await batchIpKeyboard(cbUser, items, batchCtx.providerId || (provider && provider.id), env));
  }
}
const IPWATCH_TTL = 3600;           // watch records live at most 1h in KV
const IPWATCH_MAX_PER_TICK = 10;    // cron budget: at most N watches settled per tick
const IPWATCH_POLL_GAP_MS = 20000;  // cron cadence guard between two checks of one watch
const IPWATCH_MAX_KEYS = 50;        // upper bound on per-user watches (matches index cap)
function ipWatchKey(userId, serverId) { return `ipwatch_${userId}_${String(serverId)}`; }
function ipWatchIdxKey(userId) { return `ipwatchidx_${userId}`; }
// Shard count for the per-user watch index. 8 shards spread concurrent
// registrations across distinct KV keys (birthday math: 5 concurrent ids land
// pairwise-distinct ~73% of the time; residue merges + cron heals the rest).
const IPWATCH_SHARDS = 8;
function ipWatchShardKey(userId, serverId) {
  const s = String(serverId);
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return `ipwatchs_${userId}_${h % IPWATCH_SHARDS}`;
}
// Union the legacy combined index with every shard key. Shards are derived
// deterministically (modulo IPWATCH_SHARDS), so enumeration is a fixed set of
// GETs — no KV list() needed, no writes, safe under concurrency.
async function listIpWatchIds(userId, env) {
  const found = [];
  const seen = new Set();
  const push = (v) => {
    const k = String(v);
    if (!seen.has(k)) { seen.add(k); found.push(k); }
  };
  try {
    const raw = await safeKvGet(ipWatchIdxKey(userId), env);
    const idx = raw ? JSON.parse(raw) : [];
    if (Array.isArray(idx)) for (const s of idx) if (s != null) push(s);
  } catch (e) { await noteError(userId, 'ipwatch:load', e, env); }
  for (let i = 0; i < IPWATCH_SHARDS; i++) {
    try {
      const raw = await safeKvGet(`ipwatchs_${userId}_${i}`, env);
      const arr = raw ? JSON.parse(raw) : [];
      if (Array.isArray(arr)) for (const s of arr) if (s != null) push(s);
    } catch (e) { await noteError(userId, 'ipwatch:shard', e, env); }
  }
  return found.slice(0, IPWATCH_MAX_KEYS);
}
async function loadIpWatch(userId, serverId, env) {
  try {
    const raw = await safeKvGet(ipWatchKey(userId, serverId), env);
    if (!raw) return null;
    const o = JSON.parse(raw);
    if (!safeWatchRecord(o)) { await safeKvDelete(ipWatchKey(userId, serverId), env); return null; }
    return o;
  } catch { return null; }
}
function safeWatchRecord(o) {
  const sensitive = value => value && typeof value === 'object' && Object.entries(value).some(([k,v]) => (/^(passPart|root_pass|rootPassword|password|pwd)$/i.test(k) && !!v) || sensitive(v));
  return !!o && o.v === 2 && !!o.serverId && !sensitive(o);
}
// One bounded page per cron; repeat full scans to tolerate KV eventual consistency.
// Delete unsafe watches rather than carrying a historical root password forward.
async function migrateLegacyKv(env) {
  const kv = getKv(env);
  if (!kv || typeof kv.list !== 'function') return {ok:false};
  try {
    const cursor = await kv.get('migration:watch-v2:cursor') || undefined;
    const page = await kv.list({prefix:'ipwatch_',limit:50,cursor});
    for (const key of page.keys) {
      const raw = await kv.get(key.name);
      if (raw === null) continue;
      let value; try { value = JSON.parse(raw); } catch { value = null; }
      if (!safeWatchRecord(value)) await kv.delete(key.name);
    }
    if (page.list_complete) await kv.delete('migration:watch-v2:cursor');
    else {
      if (!page.cursor || page.cursor === cursor) return {ok:false};
      await kv.put('migration:watch-v2:cursor',page.cursor);
    }
    return {ok:true,complete:!!page.list_complete};
  } catch { return {ok:false}; }
}
async function saveIpWatch(userId, watch, env) {
  return safeKvPut(ipWatchKey(userId, watch.watchId||watch.providerId+':'+watch.serverId), JSON.stringify(watch), env, IPWATCH_TTL);
}
async function clearIpWatch(userId, serverId, env) {
  await safeKvDelete(ipWatchKey(userId, serverId), env);
}
// Durable registration (#4): the cron tick (every 3 min per wrangler.toml) settles
// watches that outlive waitUntil. Registration is idempotent per server.
async function registerIpWatch(userId, provider, chatId, messageId, entry, env) {
  // entry: {serverId, name, kind:'single'|'batch', base|batch ctx fields, providerId}
  // Race-safe by construction (no shared read-modify-write on the hot path):
  // the per-watch key `ipwatch_<user>_<server>` is authoritative and written
  // blindly — two concurrent registrations for DIFFERENT servers touch disjoint
  // keys and can never lose each other. The per-user index is a best-effort
  // hint for cron enumeration, maintained with add-only-then-prune semantics:
  // registration only ever ADDS its own id (never rewrites a freshly-read
  // array over a concurrent addition), and removal happens only in the cron
  // settler which reconciles index-against-keys before pruning.
  try {
    if (!env || !getKv(env)) return false;
    if (!provider || !entry || !entry.serverId) return false;
    const sid = provider.id+':'+String(entry.serverId);
    const prev = await loadIpWatch(userId, sid, env);
    const now = Date.now();
    const watch = {
      v: 2, userId, watchId:sid,serverId:String(entry.serverId), name: entry.name || String(entry.serverId),
      kind: entry.kind || 'single', en: botEnglish(env),
      providerId: provider.id, providerType: provider.type,
      chatId, messageId,
      baseName: entry.baseName || entry.name || sid,
      items: Array.isArray(entry.items) ? entry.items.map(x => ({ id: String(x.id), name: String(x.name || x.id), ip: x.ip || null })) : null,
      hwLine: entry.hwLine || '', passPart: '', priceLine: entry.priceLine || '',
      createdAt: (prev && prev.createdAt) || now, updatedAt: now, lastCheckAt: (prev && prev.lastCheckAt) || 0,
      deadlineAt: (prev && prev.deadlineAt) || (now + ipPollMaxMs(env)),
      done: false
    };
    // Never clobber a finished watch with a fresh duplicate registration, and
    // never reset the deadline of an in-flight watch (duplicate webhook
    // delivery must not extend the 90s budget).
    if (prev && prev.done) return true;
    if(!await saveIpWatch(userId,watch,env)){
      await noteError(userId,'ipwatch:register',new Error('ثبت پیگیری IP ممکن نشد.'),env);
      return false;
    }
    // Sharded index maintenance (no read-modify-write on a shared key): each
    // watch id hashes to one of IPWATCH_SHARDS shard keys, so N concurrent
    // registrations for different servers land on (usually) different keys and
    // cannot clobber each other. Same-shard collisions still merge-additively
    // with a bounded verify-and-retry. The cron settler unions all shards and
    // reconciles against the authoritative per-watch keys, so any residue from
    // a same-shard race heals on the next tick. No KV locking anywhere.
    try {
      const shard = ipWatchShardKey(userId, sid);
      for (let attempt = 0; attempt < 4; attempt++) {
        let shardIdx = [];
        try { shardIdx = JSON.parse((await safeKvGet(shard, env)) || '[]'); } catch { shardIdx = []; }
        if (!Array.isArray(shardIdx)) shardIdx = [];
        if (shardIdx.map(String).includes(sid)) break;
        const merged = [];
        for (const s of [...shardIdx.map(String), sid]) {
          if (!merged.includes(s)) merged.push(s);
        }
        await safeKvPut(shard, JSON.stringify(merged.slice(0, IPWATCH_MAX_KEYS)), env);
        let check = [];
        try { check = JSON.parse((await safeKvGet(shard, env)) || '[]'); } catch { check = []; }
        if (Array.isArray(check) && check.map(String).includes(sid)) break;
      }
      // Best-effort legacy combined index (cron fast path reads shards first;
      // this key keeps older readers working). Failure here is harmless.
      try {
        let index = [];
        try { index = JSON.parse((await safeKvGet(ipWatchIdxKey(userId), env)) || '[]'); } catch { index = []; }
        if (!Array.isArray(index)) index = [];
        if (!index.map(String).includes(sid)) {
          index.push(sid);
          await safeKvPut(ipWatchIdxKey(userId), JSON.stringify(index.slice(0, IPWATCH_MAX_KEYS)), env);
        }
      } catch (e) { await noteError(userId, 'ipwatch:index', e, env); }
    } catch (e) { await noteError(userId, 'ipwatch:register', e, env); }
    return true;
  } catch (e) { console.error('registerIpWatch error:', String(e?.message || e).slice(0, 120)); return false; }
}
function ipPollMaxMs(env) {
  const o = env && Number(env.__ipPollMaxMs);
  return Number.isFinite(o) && o > 0 ? o : IP_POLL_MAX_MS;
}
async function registerCreationWatches(userId,provider,chatId,messageId,items,details,env) {
  let failures=0;
  for(const item of items){
    if(item.ip||!item.id)continue;
    const saved=await registerIpWatch(userId,provider,chatId,messageId,{
      ...details,serverId:item.id,name:item.name
    },env);
    if(!saved)failures++;
  }
  if(failures){
    const notice=botEnglish(env)?'⚠️ Could not save some IP checks. Check again manually if an address is missing.':'⚠️ پیگیری پایدار IP برای بعضی سرورها ثبت نشد. اگر IP نمایش داده نشد، از «بررسی مجدد» استفاده کنید.';
    await sendTelegramMessage(chatId,notice,env).catch(error=>noteError(userId,'ipwatch:notice',error,env));
  }
}
// polling در waitUntil (best-effort) + تسویه‌ی cron ادامه می‌یابد تا وب‌هوک هرگز بلاک نشود.
// factory (تابع) بپذیر تا اجرا دقیقاً داخل waitUntil شروع شود، نه در مسیر درخواست.
function scheduleBackgroundPoll(execCtx, task) {
  try {
    const run = () => {
      const p = typeof task === 'function' ? task() : task;
      return Promise.resolve(p).catch(e => console.error('bg IP poll error:', String(e?.message || e).slice(0, 150)));
    };
    if (execCtx && typeof execCtx.waitUntil === 'function') execCtx.waitUntil(run());
    else run();
  } catch (e) { console.error('scheduleBackgroundPoll error:', String(e?.message || e).slice(0, 120)); }
}
// استیت ویزارد معتبر برای همین پرووایدر
async function getWiz(userId, provider, env) {
  const s = await getState(userId, env);
  if (!s || s.k !== 'wiz' || !provider || s.pv !== pvKey(provider)) return null;
  const cat = await loadWizCat(userId, env);
  if (cat) return { ...s, cat };
  if (catOk(s.cat)) return s; // سازگاری با ویزاردهای در حال اجرای قبل از V4.2 (کاتالوگ داخل استیت)
  return null;
}

const {configureBotMenu,showBotHelp,showMainMenu,configureShortcuts,showLanguage,showDiagnostics}=telegramMenus({
  tgApi,safeKvGet,safeKvPut,sendTelegramMessage,editTelegramMessage,chunk2,escapeHtml,lastErrorNote,botPanelLink,requiredKvGet,controlCall
});
const { showBotSearch, botFavorite } = createTelegramSearch({ toAsciiDigits, sendTelegramMessage, getProviders, controlCall, mapLimit, hasTime, listServersForStatus, awsNormalize, normalizeServer, isValidServerId, escapeHtml, botPanelLink, safeKvPut, isValidCbProviderId, getBasicDetails });
const { changeBotGrant, showOperatorRequests, reviewOperatorRequests, validBotGrant, setBotGrant, decideOperatorRequest, handleDelegatedBotCommand } = createOperatorRequests({ safeKvGet, safeKvPut, sendTelegramMessage, escapeHtml, isValidCbProviderId, getAdminIds, getProviders, providerScope, controlCall, addAudit, matchesGrantScope, showBotSearch, toAsciiDigits, isValidServerId, getBasicDetails, noteError, formatDate, mapLimit });
const { BOOTFAIL_MAX, bootThrottleReset, openLiveBootstrap, livebootKey, attemptBootDelete, writeLiveBootCleanMarker, runLiveBootCleanup, mintLiveBootstrap } = createPanelBootstrap({ getKv, newCbToken, safeKvGet, safeKvPut, controlCall, isValidCbToken, getAdminIds, tgApi, safeKvDelete, safeKvListKeys });
const { awsAgeText, loadAwsBillCfg, saveAwsBill, handleAwsBillCfgText, runAwsBillRefresh, showAwsBilling, loadAwsBill } = createAwsPricing({ awsKeys, safeKvGet, safeKvPut, isValidDateISO, escapeHtml, editTelegramMessage, showBilling:(...args)=>showBilling(...args), refreshAwsAccount, sendTelegramMessage, setState, clearState, daysUntil });
// --- main ---

// =====================================================================================
// REST API & Direct Management Engine for Web NOC Panel (V5.1)
// Synchronizes Live Cloud Data & Dispatches Actions Directly
// =====================================================================================

function authAttemptResponse(attempt) {
  const limited = attempt.reason === 'rate-limit';
  const response = jsonResponse({ok:false,error:true,code:limited?'RATE_LIMITED':'AUTH_UNAVAILABLE',message:limited?'Too many attempts':'Authentication unavailable',retryAfterSeconds:attempt.retryAfterSeconds || null},limited?429:503);
  if (limited) response.headers.set('Retry-After',String(attempt.retryAfterSeconds));
  return response;
}
// --- Public + authenticated API rate limiting (bounded, hashed identities) ---
const DIAG_LIMIT = 30;           // /api/diag per IP per 5-minute window
const API_READ_LIMIT = 180;      // expensive GETs per principal per window
const API_MUTATION_LIMIT = 30;   // POST mutations per principal per window
async function clientIp(request) {
  const direct = request.headers.get('CF-Connecting-IP') || '';
  if (direct) return String(direct).trim().slice(0, 128);
  const fwd = request.headers.get('X-Forwarded-For') || '';
  if (fwd) return String(fwd).split(',')[0].trim().slice(0, 128);
  return 'unknown';
}
// Diag stays genuinely read-only: no CONTROL_PLANE actor and no KV touch.
// A per-isolate in-memory bucket bounds floods without breaking that
// invariant; it intentionally does not survive isolate restarts.
const diagBuckets = new Map();
async function checkDiagRateLimit(request) {
  const ip = await clientIp(request);
  const key = await sha256Hex('diag:' + ip);
  const now = Date.now();
  if (diagBuckets.size > 1000) {
    for (const [k, v] of diagBuckets) if (now - v.start > 300000) diagBuckets.delete(k);
  }
  const bucket = diagBuckets.get(key);
  if (!bucket || now - bucket.start > 300000) {
    diagBuckets.set(key, { n: 1, start: now });
    return null;
  }
  bucket.n++;
  if (bucket.n > DIAG_LIMIT) {
    const retryAfterSeconds = Math.max(1, Math.ceil((bucket.start + 300000 - now) / 1000));
    return authAttemptResponse({ reason: 'rate-limit', retryAfterSeconds });
  }
  return null;
}
async function checkApiRateLimit(request, env, principal) {
  const path = new URL(request.url).pathname;
  const reads = new Set(['/api/servers', '/api/billing', '/api/catalog', '/api/operation', '/api/audit', '/api/backup', '/api/backup/status', '/api/backup/retention/preview', '/api/prefs', '/api/favorites']);
  const mutations = new Set(['/api/action', '/api/create-server', '/api/alert', '/api/bot-message', '/api/backup/restore', '/api/backup/legalhold', '/api/aws/scope-migration', '/api/operation/ack', '/api/revoke', '/api/prefs/save', '/api/prefs/reset']);
  let bucket = null, limit = 0;
  if ((request.method === 'GET' && (reads.has(path)||['/api/workspace','/api/operator-access','/api/account-reports'].includes(path))) || path==='/api/server-traffic') { bucket = 'api-read'; limit = API_READ_LIMIT; }
  else if (request.method === 'POST' && (mutations.has(path)||['/api/workspace/save','/api/operator-access/update','/api/account-reports/settings'].includes(path))) { bucket = 'api-write'; limit = API_MUTATION_LIMIT; }
  else return null;
  const key = await sha256Hex(bucket + ':' + String(principal.userId) + ':' + path);
  const attempt = await controlCall(env, 'connect', 'auth', { op: 'attempt', key, limit });
  if (!attempt || attempt.ok !== true) {
    if (attempt && attempt.reason === 'rate-limit') return authAttemptResponse(attempt);
    return authAttemptResponse({ reason: 'control-unavailable', retryAfterSeconds: 5 });
  }
  return null;
}
function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-cache, no-store, must-revalidate',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Auth-Key',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS'
    }
  });
}

async function isAuthorized(request, env) {
  if (Object.hasOwn(env, API_PRINCIPAL)) return !!env[API_PRINCIPAL];
  return !!await authenticatePrincipal(request, env);
}

async function resolveAdminId(request, env) {
  // Identity is derived server-side from the authenticated principal, never
  // from client-supplied keys. isAuthorized must have passed before the
  // result is trusted. A valid session binds its own admin (per-principal
  // isolation); static credentials keep the legacy primary-admin behavior.
  const principal = Object.hasOwn(env, API_PRINCIPAL) ? env[API_PRINCIPAL] : await authenticatePrincipal(request, env);
  if (!principal) throw new ApiFault('UNAUTHORIZED', 401, 'ابتدا وارد حساب شوید.');
  return principal.userId;
}

async function resolveEffectiveProviders(adminId, env) {
  if (adminId) {
    const providers = await getProviders(adminId, env);
    if (providers && providers.length > 0) return { adminId, providers };
  }

  // Strictly per-principal: never serve another admin's providers and never
  // enumerate the KV namespace to discover foreign principals.
  const allAdminIds = getAdminIds(env);
  return { adminId: adminId || allAdminIds[0] || 'default', providers: [] };
}

const { setConnectPassword, handleConnectDiag, handleApiBootstrap, handleApiRevoke, verifyConnectPassword } = createPanelExchange({ toAsciiDigits, controlCall, jsonResponse, getKv, getAdminIds, safeKvGet, safeKvPut, BOOTFAIL_MAX, authAttemptResponse, apiBody, mintSession, bootThrottleReset, addAudit, splitCbSeal, openLiveBootstrap, safeKvDelete, livebootKey, attemptBootDelete, writeLiveBootCleanMarker, isAuthorized });


function formatServerForWeb(norm, p) {
  // Phase 8.3: flag/name derive from the single normalized location object.
  const loc = norm.location && norm.location.providerRegionId ? norm.location : resolveProviderLocation(p.type, norm.region);
  const flag = loc.flag || '🌐';
  const regName = loc.regionName || norm.region || '—';

  // Honesty: unknown telemetry is null, never a plausible-looking default.
  const vcpu = Number(norm.cpu) || null;
  const ramNum = norm.ram ? parseFloat(norm.ram) : null;
  const diskNum = norm.disk ? parseInt(norm.disk, 10) : null;
  // Phase 8.1: unknown price stays null (never 0). norm.priceMonthly is
  // enriched upstream via priceForPlan (catalog → live lookup → AWS table).
  const price = norm.priceMonthly != null ? Number(norm.priceMonthly) : null;
  // FIX(billing): authoritative hourly rate when the provider/catalog gives
  // one; otherwise derived monthly/730 (the same honest approximation the
  // itemized billing tables already show) so the panel can render the
  // per-hour burn. Never a fabricated 0.
  const priceHourly = (norm.priceHourly != null) ? Number(norm.priceHourly) : null;
  // FIX(web): the drawer rendered its own raw statuses; expose the same
  // honest nulls for fields it reads so it never invents "Ubuntu"/"x86_64".
  const createdAt = norm.createdAt || null;

  return {
    id: String(norm.id),
    name: norm.name || String(norm.id),
    provider: p.type,
    providerId: p.id,
    providerName: p.name || p.type.toUpperCase(),
    region: norm.region || '—',
    flag: flag,
    regionName: regName,
    location: loc,
    plan: norm.plan || '—',
    arch: norm.arch || (p.type === 'aws' ? awsArchOfType(norm.plan) : null),
    vcpu: vcpu,
    ram: ramNum != null ? ramNum.toFixed(1) : null,
    disk: diskNum != null ? `${diskNum} GB` : null,
    price: price,
    priceHourly: Number.isFinite(priceHourly) && priceHourly > 0 ? priceHourly : null,
    // FIX(web): exact-vs-approximate provenance so the UI never stamps an
    // authoritative Price List figure with "~" (nor an estimate without it).
    priceApprox: norm.priceApprox === true,
    ip: norm.ip || null,
    ipv6: norm.ipv6 || '—',
    privateIp: norm.privateIp || '—',
    status: norm.status === 'active' ? 'active' : (norm.status === 'off' ? 'off' : 'pending'),
    // FIX(web): the raw provider state (e.g. 'booting', 'rebuilding') lets the
    // panel label transitional servers honestly instead of "pending".
    rawState: norm.rawState || norm.status || null,
    keyName: norm.keyName || '—',
    subnet: norm.subnetId || '—',
    vpcId: norm.vpcId || '—',
    securityGroup: norm.sgId || '—',
    volumeId: norm.volumeId || '—',
    // FIX(web): backups was silently dropped, so the drawer always rendered
    // "غیرفعال ❌" even when backups were ON at the provider.
    backups: norm.backups === true,
    // FIX(web): fake "uptime" string removed; real launch/creation timestamp
    // exposed instead (panel renders honest uptime from it when present).
    createdAt: createdAt,
    lastChecked: new Date().toISOString(),
    distro: norm.os || null,
    trafficUsedGB: null,
    trafficQuotaGB: null
  };
}

async function handleApiServers(request, env) {
  const startedAt = Date.now();
  const targetId = await resolveAdminId(request, env);
  const { adminId, providers: registered } = await resolveEffectiveProviders(targetId, env);
  const providerId = new URL(request.url).searchParams.get('providerId');
  const providers = providerId ? registered.filter(p => p.id === providerId) : registered;
  if (providerId && !providers.length) return jsonResponse({error:true, message:'حساب یافت نشد.'}, 404);
  const accountReads = [];
  const allServers = [];
  const connectedProviders = [];
  // FIX(web): honest completeness reporting. Previously DO/Linode fetched a
  // single `per_page=50` page (everything past server #50 silently vanished
  // from the panel) and AWS capped at 50 with no signal. Now the same bounded
  // multi-page inventory scan the monitor path uses, with partial/truncated
  // surfaced in the response so the panel can say "این لیست کامل نیست".
  const partialProviders = [];
  // Traffic probes are the expensive part (1 monitoring call per droplet);
  // enrich only the first N servers, the rest stay honest nulls.
  const trafficKey=request.headers.get('X-Madar-Inventory')==='summary' ? await trafficTicketKey(env) : null;

  const accountAliases = [];
  const accountScopes = new Map();
  const identities = await mapLimit(providers,3,async p=>{
    if(p.tokenError||p.awsInvalid||p.awsCredError||(p.type!=='aws'&&!p.token))return null;
    const scope=await providerScope(p,env);
    accountScopes.set(p,scope);
    const alias=scope||(p.token?p.type+':credential:'+await sha256Hex(p.token):null);
    return {scope,identityKey:alias && alias+(p.type==='aws'?':'+p.region:'')};
  });
  // Preserve provider order and retry an alias if its first connection fails.
  const groups=new Map();
  providers.forEach((p,i)=>{
    const key=identities[i]?.identityKey||Symbol();
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key).push(i);
  });
  const rows=new Array(providers.length);
  await mapLimit([...groups.values()],3,async indices=>{
    let canonical=null;
    for(const i of indices){
      const p=providers[i];
      if(canonical){
        rows[i]={aliasOf:canonical.id,read:{...canonical,id:p.id,name:p.name,aliasOf:canonical.id}};
        continue;
      }
      const result=await loadAccount(p,identities[i]);
      rows[i]=result;
      if(result.connected)canonical=result.read;
    }
  });
  for(const row of rows){
    accountReads.push(row.read);
    if(row.aliasOf)accountAliases.push({providerId:row.read.id,canonicalProviderId:row.aliasOf});
    else{
      partialProviders.push(...row.partial);
      if(row.connected)connectedProviders.push(row.connected);
      allServers.push(...row.servers);
    }
  }

  async function loadAccount(p,identity){
    const started=Date.now();
    const allServers=[],connectedProviders=[],partialProviders=[];
    const identityKey=identity?.identityKey;
    const done=async(status,reason)=>({
      read:{id:p.id,name:p.name,type:p.type,region:p.region,group:identityKey?await sha256Hex(identityKey):null,
        status,reason,attemptedAt:new Date().toISOString(),elapsedMs:Math.max(0,Date.now()-started)},
      connected:connectedProviders[0],servers:allServers,partial:partialProviders
    });
    if(!identity){
      partialProviders.push({providerId:p.id,type:p.type,reason:'invalid-credentials'});
      return done('unavailable','invalid-credentials');
    }
    if(!identity.scope)partialProviders.push({providerId:p.id,type:p.type,reason:'identity-unavailable'});
    let catalogPromise;
    const catalog = () => catalogPromise ||= getCatalog(p, env);
    const priceMemo = new Map();
    // FIX(web): region-aware list price — the catalog carries per-region
    // overrides (Linode region_prices; DO region-scoped sizes); the base p is
    // only the fallback when the server's region has no override entry.
    const webListPrice = async (pp, plan, e2, cat, memo, region) => {
      try {
        const key = `${pp.type}|${plan}|${region || ''}`;
        if (!memo.has(key)) memo.set(key, (async () => {
          const r = await priceForPlan(pp, plan, e2, cat);
          const sz = cat && Array.isArray(cat.sizes) ? cat.sizes.find(x => x && x.s === plan) : null;
          const rp = region && sz && sz.regionPrices ? sz.regionPrices[region] : null;
          if (rp && rp.monthly != null) return { price: Number(rp.monthly), approx: false, hourly: rp.hourly != null ? Number(rp.hourly) : null };
          return (r && r.price != null) ? { price: r.price, approx: r.approx === true, hourly: r.hourly != null ? r.hourly : ((sz && sz.ph != null) ? Number(sz.ph) : null) } : { price: null, approx: false, hourly: null };
        })());
        return await memo.get(key);
      } catch { return { price: null, approx: false, hourly: null }; }
    };
    try {
      if (p.type === 'aws') {
        const r = await awsDescribeAllInstances(p, env, 100);
        if (r.truncated || r.error) {
          const reason = r.error && AWS_HEALTH_CODES.perm.includes(r.code) ? 'permission-denied'
            : r.error && AWS_HEALTH_CODES.auth.includes(r.code) ? 'unauthorized' : inventoryReadReason(r);
          partialProviders.push({providerId:p.id, type:'aws', reason});
        }
        if (!r.error && Array.isArray(r.instances)) {
          connectedProviders.push(p);
          for (const inst of r.instances) {
            if (inst.state === 'terminated') continue;
            const norm = awsNormalize(inst, p.region);
            // Phase 8.6: upgrade the sync static placeholder with the
            // authoritative price (exact-first, static fallback, null-safe).
            try {
              const pr = await priceForPlan(p, norm.plan, env, await catalog());
              if (pr && pr.price != null) { norm.priceMonthly = pr.price; norm.priceApprox = pr.approx === true; if (pr.hourly != null) norm.priceHourly = pr.hourly; }
            } catch (e) { await noteError(adminId, 'price:inventory', e, env); }
            allServers.push(formatServerForWeb(norm, p));
          }
        }
      } else {
        const adapter = readAdapterFor(p.type);
        if (!adapter) throw Error('Unsupported provider type: ' + p.type);
        const out = await adapter.loadServers({
          provider: p,
          env,
          request: path => apiRequest(p, path, 'GET', null, env),
          // No plan identifier means there is nothing to look up. Avoid
          // downloading regions, sizes and images for an unpriced row.
          price: async (plan, region) => !plan || plan === 'N/A'
            ? {price:null,hourly:null,approx:false}
            : webListPrice(p, plan, env, await catalog(), priceMemo, region),
          format: formatServerForWeb,
          normalize: normalizeServer,
          mapLimit,
          hasTime,
          traffic: { do: (id, createdAt) => getDigitalOceanTraffic(p, id, env, createdAt), linode: id => getLinodeTraffic(p, id, env) },
          doTrafficMeta,
          skippedDoTraffic,
          max: trafficKey ? 0 : trafficBatchLimit,
          maxPages: INV_PAGES_MAX,
          pageSize: INV_PAGE_SIZE
        });
        if (out.partial) partialProviders.push({ providerId: p.id, type: p.type, reason: out.partial });
        if (out.connected) {
          connectedProviders.push(p);
          allServers.push(...out.servers);
        }
      }
    } catch (e) {
      console.error(`Error querying provider ${p.id}:`, e.message);
      partialProviders.push({ providerId: p.id, type: p.type, reason: 'exception' });
    }
    const reason = (partialProviders.at(-1)?.providerId === p.id ? partialProviders.at(-1).reason : null) || null;
    const connected = connectedProviders.at(-1) === p;
    return done(connected ? (reason ? 'partial' : 'complete') : 'unavailable',reason);
  }

  if (accountReads.length) {
    const reads = accountReads.map(row => ({
      id:row.id, scope:row.type === 'aws' ? 'aws:' + row.region : row.type,
      group:row.group, completeAt:row.status === 'complete' ? Date.parse(row.attemptedAt) : null
    }));
    const history = await controlCall(env, adminId, 'inventory', {
      op:'inventory-freshness', registered:registered.map(p=>p.id), startedAt, reads
    });
    for (const row of accountReads) {
      const at = history.lastComplete?.[row.id];
      row.lastCompleteAt = Number.isSafeInteger(at) ? new Date(at).toISOString()
        : row.status === 'complete' ? row.attemptedAt : null;
    }
  }
  for(const srv of allServers) {
    srv.billableCompute=computeBillable(srv);
    if (!srv.trafficMeta) srv.trafficMeta={source:srv.provider==='do'?'DO monitoring (integrated outbound)':srv.provider==='linode'?'Linode instance transfer':'unavailable',period:srv.provider==='do'?'calendar-month':'calendar-month',unit:'GiB (2^30 bytes)',confidence:srv.trafficUsedGB==null?'unknown':srv.provider==='do'?'estimate':'provider-reported',retrievedAt:new Date().toISOString(),quotaMeaning:'contribution-to-pool; not dedicated server limit'};
  }
  const role = await dashboardRole(request, env);
  const [warningData,protection]=await Promise.all([collectInventoryWarnings(providers, accountScopes, adminId, role, env),
    inventoryProtection(connectedProviders,accountScopes,adminId,env)]);
  const {operationWarnings,warningErrors}=warningData;
  for(const server of allServers){
    const ids=protection.get(server.providerId);
    server.protection=ids?(ids.has(server.id)?'on':'off'):'unknown';
  }
  if(role==='admin'&&allServers.length)await observeMetadata(adminId,env,allServers);
  const trafficTickets=[];
  if(trafficKey)for(const p of connectedProviders){
    if(p.type==='aws')continue;
    const servers=allServers.filter(s=>s.providerId===p.id);
    const run=crypto.randomUUID().replaceAll('-',''),runAt=Date.now();
    for(let offset=0;offset<servers.length;offset+=trafficBatchLimit){
      const batch=await trafficTicket(trafficKey,adminId,p,servers.slice(offset,offset+trafficBatchLimit),offset,servers.length,run,runAt);
      if(batch)trafficTickets.push(batch);
    }
  }
  return jsonResponse({
    ok: true,
    ...(trafficKey ? {trafficTickets} : {}),
    operationWarnings: [...new Map(operationWarnings.map(w=>[JSON.stringify([w.providerId,w.serverId,w.id]),w])).values()],
    operationWarningsStatus: warningErrors.length ? 'unavailable' : 'available', warningErrors, accountAliases, accountReads,
    // A background failure must not stay invisible: the panel shows the last
    // one until the user resets it. null when nothing has failed.
    lastError: await readLatestError({ read: key => safeKvGet(key, env), userId: String(adminId) }),
    retrievedAt: new Date().toISOString(),
    count: allServers.length,
    truncated: partialProviders.length > 0,
    partialProviders,
    providers: connectedProviders.map(p => ({ id: p.id, name: p.name, type: p.type, region: p.region })),
    servers: allServers
  });
}

async function inventoryProtection(providers,scopes,owner,env){
  const distinct=new Map();
  for(const provider of providers){
    const scope=scopes.get(provider);
    if(scope&&scope!=='aws-unverified'&&!distinct.has(scope))distinct.set(scope,provider.id);
  }
  const results=new Map(await mapLimit([...distinct],3,async ([scope,id])=>{
    const result=await controlCall({...env,__accountScope:scope},owner,id,{op:'resource-protection-list'});
    return [scope,result.ok&&Array.isArray(result.ids)?new Set(result.ids):null];
  }));
  return new Map(providers.map(p=>[p.id,results.get(scopes.get(p))]));
}

async function getServerMetadata(userId,env){
  const result=await controlCall(env,userId,'auth',{op:'server-meta',action:'list'});
  return result.ok?result.items:[];
}

async function observeMetadata(userId,env,servers){
  const index=new Set((await getServerMetadata(userId,env)).map(item=>item.account+':'+item.serverId));
  const rows=servers.filter(s=>index.has(s.providerId+':'+s.id)).map(s=>({
    account:s.providerId,serverId:s.id,ip:s.ip,region:s.region,plan:s.plan,vcpu:s.vcpu,
    ram:s.ram,disk:s.disk,trafficGiB:s.trafficUsedGB
  }));
  if(rows.length)await controlCall(env,userId,'auth',{op:'server-meta',action:'observe',rows});
}

async function handleWorkspace(request,env) {
  const userId=await resolveAdminId(request,env);
  const admin=(await dashboardRole(request,env))==='admin';
  const write=request.method==='POST';
  if(write&&!admin)return jsonResponse({ok:false,message:'دسترسی فقط برای مدیر.'},403);
  const body=write?await apiBody(request,env):{action:'read'};
  let provider;
  if(write&&!['save-key','delete-key','delete-template'].includes(body.action)){
    provider=(await getProviders(userId,env)).find(item=>item.id===body.providerId);
    if(!provider)return jsonResponse({ok:false,message:'حساب یافت نشد.'},404);
    if(['metadata','label'].includes(body.action)&&!isValidServerId(body.serverId) ||
      body.action==='save-template'&&!['do','linode'].includes(provider.type))return jsonResponse({ok:false},400);
  }
  if(body.action==='metadata'){
    let plan;
    try{plan=JSON.parse(body.metadata)?.plan;}catch{return jsonResponse({ok:false},400);}
    let approvalScope=null;
    if(plan?.execute===true){
      if(env.TIMED_POWER_ACTIONS!=='1'||!getAdminIds(env).includes(String(userId))||
        !['do','linode'].includes(provider.type)||!actionTargetAllowed(provider.type,plan.verb,body.serverId)||
        !['reboot','shutdown','poweron'].includes(plan.verb)||provider.tokenError)return jsonResponse({ok:false},400);
      approvalScope=await providerScope(provider,env);
    }
    const updated=await controlCall(env,userId,'auth',{...body,account:body.providerId,op:'server-meta',providerType:provider.type,providerRegion:provider.region,approvalScope});
    if(!updated.ok){
      const stale=updated.reason==='stale';
      return jsonResponse({ok:false,message:stale?'تنظیمات تغییر کرده است. صفحه را تازه کنید.':updated.reason==='capacity'?'ظرفیت ۲۰۰ سرور تکمیل شده است.':'تنظیمات سرور معتبر نیست.'},stale?409:400);
    }
  }
  const change=body.action==='metadata'?{action:'read'}:body;
  const result=await controlCall(env,userId,'auth',{...change,account:body.providerId,op:'workspace-profile'});
  if(!result.ok)return jsonResponse({ok:false,message:'دریافت یا ذخیرهٔ فضای کار ممکن نشد.'},write?400:503);
  return jsonResponse({ok:true,labels:result.labels,linodeRestore:admin&&env.PANEL_LINODE_RESTORE==='1',timedPower:admin&&env.TIMED_POWER_ACTIONS==='1'&&getAdminIds(env).includes(String(userId)),keys:admin?result.keys:[],templates:admin?result.templates:[],metadata:admin?await getServerMetadata(userId,env):[]});
}

async function handleOperatorAccess(request,env){
  const userId=await resolveAdminId(request,env);
  if((await dashboardRole(request,env))!=='admin')return jsonResponse({ok:false,message:'دسترسی فقط برای مدیر.'},403);
  if(request.method==='GET'){
    const [grants,requests,history]=await Promise.all([
      controlCall(env,userId,'auth',{op:'botaccess',action:'by-owner'}),reviewOperatorRequests(userId,env),
      controlCall(env,userId,'auth',{op:'botrequests',action:'history'})
    ]);
    if(!grants.ok||!requests)return jsonResponse({ok:false,message:'دریافت دسترسی‌ها ممکن نشد.'},503);
    return jsonResponse({ok:true,grants:grants.grants,requests,history:history?.items||[]});
  }
  const {action,providerId,target,role,id,reason}=await apiBody(request,env);
  if(action==='grant'&&validBotGrant(providerId,target,role,env)){
    const result=await setBotGrant(userId,providerId,target,role,env);
    return jsonResponse({ok:result.ok,message:result.message},result.status);
  }
  if(['approve','reject','refer','close'].includes(action)){
    const result=await decideOperatorRequest(userId,id,action,reason,env,'panel',action==='refer'?target:'');
    return jsonResponse(result,result.status);
  }
  return jsonResponse({ok:false,message:'اطلاعات درخواست معتبر نیست.'},400);
}

async function readAccountReports(userId,providers,env){
  const result=await controlCall(env,userId,'auth',{op:'account-report',action:'read',accounts:providers.map(p=>p.id)});
  if(!result.ok||!Array.isArray(result.accounts))return null;
  const names=new Map(providers.map(p=>[p.id,p.name||p.type]));
  return result.accounts.map(row=>({...row,name:names.get(row.id)}));
}
async function recordAccountObservation(userId,account,row,env){
  if(!Number.isFinite(row.mtdUsage)&&!Number.isFinite(row.transferUsedGb))return;
  await controlCall(env,userId,'auth',{op:'account-report',action:'observe',account,row});
}
async function handleAccountReports(request,env){
  const userId=await resolveAdminId(request,env);
  if(request.method==='POST'&&(await dashboardRole(request,env))!=='admin')return jsonResponse({ok:false,message:'دسترسی فقط برای مدیر.'},403);
  const providers=await getProviders(userId,env);
  if(request.method==='GET'){
    const accounts=await readAccountReports(userId,providers,env);
    return accounts?jsonResponse({ok:true,accounts}):jsonResponse({ok:false,message:'گزارش حساب‌ها در دسترس نیست.'},503);
  }
  const {providerId,frequency,routine}=await apiBody(request,env);
  if(!providers.some(p=>p.id===providerId))return jsonResponse({ok:false,message:'حساب یافت نشد.'},404);
  const result=await controlCall(env,userId,'auth',{op:'account-report',action:'settings',account:providerId,frequency,routine});
  return jsonResponse({ok:result.ok},result.ok?200:400);
}


async function handleServerTraffic(request,env) {
  const owner=await resolveAdminId(request,env);
  const {ticket}=await apiBody(request,env);
  const batch=await openTrafficTicket(await trafficTicketKey(env),owner,ticket);
  if (!batch) return jsonResponse({ok:false,message:'نشانی دریافت ترافیک نامعتبر یا منقضی است.'},400);
  const {providers}=await resolveEffectiveProviders(owner,env);
  const provider=providers.find(p=>p.id===batch.providerId&&['do','linode'].includes(p.type)&&p.token&&!p.tokenError);
  if (!provider || await sha256Hex(provider.token)!==batch.fingerprint) {
    return jsonResponse({ok:false,message:'اتصال حساب تغییر کرده است. فهرست را دوباره دریافت کنید.'},409);
  }
  const items=await mapLimit(batch.resources,4,async ([id,createdAt])=>{
    const row={id:String(id),providerId:provider.id,trafficUsedGB:null,trafficQuotaGB:null,trafficMeta:null};
    if (provider.type==='do') {
      const data=hasTime(env,2500) ? await getDigitalOceanTraffic(provider,id,env,createdAt) : skippedDoTraffic('budget-exhausted',createdAt);
      return {...row,trafficUsedGB:!data.error&&!data.unavailable&&data.usedBytes!=null?Number((data.usedBytes/1073741824).toFixed(2)):null,
        trafficMeta:doTrafficMeta(data)};
    }
    const data=hasTime(env,2500) ? await getLinodeTraffic(provider,id,env) : null;
    return {...row,trafficUsedGB:data?.usedGb ?? null,trafficQuotaGB:data?.quotaGb ?? null,
      trafficMeta:{source:'Linode instance transfer',period:'calendar-month',unit:'GiB (2^30 bytes)',
        confidence:data?.usedGb==null?'unknown':'provider-reported',retrievedAt:new Date().toISOString(),
        quotaMeaning:'contribution-to-pool; not dedicated server limit'}};
  });
  if(env[API_PRINCIPAL]?.role==='admin')await observeMetadata(owner,env,items.filter(row=>Number.isFinite(row.trafficUsedGB)));
  if(provider.type==='do' && env[API_PRINCIPAL]?.role==='admin'){
    const observed=items.filter(item=>Number.isFinite(item.trafficUsedGB));
    const row={
      transferUsedGb:round2(observed.reduce((sum,item)=>sum+item.trafficUsedGB,0)),
      transferSource:'sampled-egress',sampled:observed.length,available:batch.total||items.length,
      sampleSet:await sha256Hex(observed.map(item=>item.id).sort().join(','))
    };
    // Old signed tickets can still render their page, but cannot join a new reading.
    if(batch.total>trafficBatchLimit&&batch.run){
      const {run,runAt,offset,total}=batch;
      await controlCall(env,owner,'auth',{op:'account-report',action:'transfer-page',account:provider.id,
        row:{...row,run,runAt,offset,total}});
    }else if(observed.length&&!(batch.total>trafficBatchLimit)){
      await recordAccountObservation(owner,provider.id,row,env);
    }
  }
  return jsonResponse({ok:true,items});
}

async function collectInventoryWarnings(providers, accountScopes, adminId, role, env) {
  const scopeByProvider = new Map();
  const warningGroups = new Map();
  for (const provider of providers) {
    // A previously known scope still carries warnings when inventory is
    // unavailable. After a failed identity read, consult only the local
    // cache in case another alias resolved it during this refresh.
    const scope = accountScopes.get(provider) || await providerScope(provider, env, {offline:true});
    if (!scope) continue;
    scopeByProvider.set(provider, scope);
    if (!warningGroups.has(scope)) warningGroups.set(scope, provider.id);
  }
  // The Durable Object filters warnings by owner and role across the
  // whole scope. Other aliases of that account need the same result.
  const results = new Map(await mapLimit([...warningGroups], 3, async ([scope, providerId]) => {
    const result = await controlCall({...env,__accountScope:scope}, adminId, providerId, {op:'warnings',role});
    return [scope, result.ok && Array.isArray(result.warnings) ? result.warnings : null];
  }));
  const operationWarnings = [];
  const warningErrors = [];
  for (const warnings of results.values()) {
    if (warnings) operationWarnings.push(...warnings.map(w=>({...w,warning:warningText(w.warning,w.serverId)})));
  }
  for (const provider of providers) {
    const scope = scopeByProvider.get(provider);
    if (!scope) warningErrors.push({providerId:provider.id, reason:'identity-unavailable'});
    else if (!results.get(scope)) warningErrors.push({providerId:provider.id, reason:'control-unavailable'});
  }
  return {operationWarnings, warningErrors};
}


// ---------- Billing normalization (Phase 8.4) ----------
// One shared contract: provider loaders -> normalizeBillingSnapshot() ->
// shared BillingSnapshot -> Bot + Dashboard. Semantics:
// null = unknown/unavailable (never 0); 0 = authoritative zero.
// Currency is explicit; all three provider APIs bill in USD but no response
// carries a currency field, so the source is marked assumed, never authoritative.
const BILLING_CURRENCY = 'USD';
const BILLING_CURRENCY_SOURCE = 'assumed-usd';
const AWSBILL_STALE_S = 7200; // 20h cache horizon, matches AWSBILL_TTL
function asBillNum(v) { if (v == null || (typeof v === 'string' && !v.trim()) || !['string', 'number'].includes(typeof v)) return null; const n = Number(v); return Number.isFinite(n) ? n : null; }
function round2(n) { return Math.round(n * 100) / 100; }
// End-of-month projection from an MTD actual. Returns null when there is no
// basis (unknown input, unparseable date, or day-zero). Always estimated.
function projectEom(mtdUsage, nowISO) {
  if (mtdUsage == null || mtdUsage === '') return null;
  const mtd = Number(mtdUsage);
  if (!Number.isFinite(mtd)) return null;
  const now = nowISO ? new Date(nowISO) : new Date();
  if (isNaN(now.getTime())) return null;
  const y = now.getUTCFullYear(), mo = now.getUTCMonth();
  const dim = new Date(Date.UTC(y, mo + 1, 0)).getUTCDate();
  const elapsed = Math.ceil((now.getTime() - Date.UTC(y, mo, 1)) / 86400000);
  if (elapsed < 1) return null;
  return {
    value: round2((mtd / elapsed) * dim),
    confidence: 'estimated',
    basis: 'estimate: MTD actual / ' + elapsed + ' elapsed day(s) x ' + dim + '-day month (usage only, credits excluded)',
    elapsedDays: elapsed,
    daysInMonth: dim
  };
}
// Original grant is not a standard numeric field in Linode Promotion.
// Only infer from an explicit credit amount in provider-supplied text;
// never use monthly cap, current remainder, or a guessed campaign tier.
function linodePromoOriginal(p) {
  if (!p) return null;
  const text = [p.summary, p.description].filter(x => typeof x === 'string').join(' ');
  if (/per\s+month|monthly|\/\s*mo(?:nth)?\b|up\s+to/i.test(text)) return null;
  const amounts = [];
  const patterns = [
    /(?:\$|USD\s*)(\d[\d,]*(?:\.\d{1,2})?)\s+(?:(?:free|promotional|promo|trial|in|of)\s+){0,3}credits?\b/gi,
    /\bcredits?\s+(?:of\s+)?(?:\$|USD\s*)(\d[\d,]*(?:\.\d{1,2})?)/gi
  ];
  for (const re of patterns) for (const m of text.matchAll(re)) amounts.push(Number(m[1].replace(/,/g, '')));
  const unique = [...new Set(amounts)].filter(n => Number.isFinite(n) && n > 0);
  const remaining = asBillNum(p.credit_remaining);
  return unique.length === 1 && (remaining == null || unique[0] >= remaining) ? unique[0] : null;
}
function normalizeBillingSnapshot(providerType, raw, opts) {
  const o = opts || {};
  const nowISO = o.nowISO || new Date().toISOString();
  const err = o.error || (raw && raw.error) || null;
  const fresh = { fetchedAt: nowISO, ageSeconds: 0, stale: false };
  const noAge = { fetchedAt: null, ageSeconds: null, stale: false };
  if (providerType === 'do') {
    const mtd = raw ? asBillNum(raw.month_to_date_usage) : null;
    const bal = raw ? asBillNum(raw.account_balance) : null;
    // Phase 8.9: map the official balance fields by their actual semantics.
    // month_to_date_balance is the ledger balance as of generated_at (NOT the
    // same concept as account_balance); generated_at is the provider's own
    // timestamp. Prepayment credit comes ONLY from the prepayment endpoints
    // (status.balance), never inferred from account_balance here.
    const mtdBal = raw ? asBillNum(raw.month_to_date_balance) : null;
    const genAt = raw ? (raw.generated_at || null) : null;
    const pp = (raw && raw.prepay) || {};
    const pstat = (pp && pp.status && typeof pp.status === 'object') ? pp.status : {};
    // FIX(billing): /customers/my/prepayment_config returns {config, status}
    // with the wallet under status.balance; some payloads (and the legacy
    // /prepayment_status endpoint) expose it under other names. Accept the
    // known spellings so an "Add funds" top-up is never silently lost.
    const prepayRaw = (pstat.balance != null ? pstat.balance
      : (pstat.prepaid_balance != null ? pstat.prepaid_balance
      : (pstat.credit_balance != null ? pstat.credit_balance
      : (pp.balance != null ? pp.balance : pp.prepaid_balance))));
    const prepayBal = asBillNum(prepayRaw);
    // FIX(billing): account credit alone hid top-ups: DO applies prepayments
    // to the ledger only when the invoice settles, so mid-month
    // account_balance stays 0 while "Add funds" money sits in the prepayment
    // wallet. Usable credit = account credit + prepayment; each source stays
    // separately visible for the breakdown rows.
    const doUsable = null; // Ledger credit and wallet are separately reported; overlap is not inferred.
    return {
      provider: 'do', currency: BILLING_CURRENCY, currencySource: BILLING_CURRENCY_SOURCE,
      periodKind: 'calendar-mtd', periodStart: monthStartISO(), periodEnd: null,
      mtdUsage: mtd, mtdConfidence: mtd == null ? 'unknown' : 'provider-reported',
      projectedEom: projectEom(mtd, nowISO),
      balance: bal, availableCredit: doUsable,
      mtdBalance: mtdBal, generatedAt: genAt, prepayBalance: prepayBal,
      creditRemaining: null, creditTotal: null, creditExpiry: null,
      mtdAmortized: null, transferUsedGb: null, transferQuotaGb: null,
      freeTierCount: null, freeTierTop: null,
      freshness: raw ? fresh : noAge, partial: false, error: err
    };
  }
  if (providerType === 'linode') {
    const mtd = raw ? asBillNum(raw.balance_uninvoiced) : null;
    const bal = raw ? asBillNum(raw.balance) : null;
    const tr = (raw && raw.transfer) || {};
    // Phase 8.9: official Linode semantics. balance_uninvoiced is the current
    // ESTIMATED INVOICE (surfaced as invoiceEstimate) — it is a billing-period
    // actual, never calendar MTD and never a projection basis, so
    // projectedEom is unconditionally null here. Promotional credit comes
    // ONLY from active_promotions[] (first active entry; money arrives as
    // strings); absent promotions mean null, never $0. region_transfers
    // (GB) are preserved per region for selected-region traffic.
    const promos = raw && Array.isArray(raw.active_promotions) ? raw.active_promotions.filter(p => p && typeof p === 'object') : [];
    const p0 = promos.length ? promos[0] : null;
    const promotions = promos.map(p => ({summary: String(p.summary||p.description||'').slice(0,500),remaining:asBillNum(p.credit_remaining),original:linodePromoOriginal(p),monthlyCap:asBillNum(p.credit_monthly_cap),thisMonthRemaining:asBillNum(p.this_month_credit_remaining),expiry:p.expire_dt||null,service:p.service_type||null}));
    const promoSum = k => !promotions.length ? null : promotions.every(p=>p[k]!=null) ? round2(promotions.reduce((n,p)=>n+p[k],0)) : null;
    const tRegs = (tr && tr.regionTransfers && typeof tr.regionTransfers === 'object') ? tr.regionTransfers : null;
    // FIX(billing): "usable credit" = general account credit (negative
    // balance) + remaining promotional credit. Previously only the account
    // side counted, so a granted promo ($100) showed nowhere in the credit
    // rollups even though the raw API returned it.
    const lnAcctCredit = (bal == null) ? null : (bal < 0 ? round2(-bal) : 0);
    const lnUsable = lnAcctCredit; // Promotional credit has eligibility, cap and expiry; not general spendable cash.
    return {
      provider: 'linode', currency: BILLING_CURRENCY, currencySource: BILLING_CURRENCY_SOURCE,
      periodKind: 'billing-uninvoiced', periodStart: null, periodEnd: null,
      mtdUsage: mtd, mtdConfidence: mtd == null ? 'unknown' : 'provider-reported',
      invoiceEstimate: mtd, invoiceConfidence: mtd == null ? 'unknown' : 'provider-estimated',
      projectedEom: null,
      balance: bal, availableCredit: lnUsable,
      promotions,
      promoOriginalCredit: promoSum('original'),
      promoOriginalSource: promoSum('original') != null ? 'promotion-text' : null,
      promoCreditRemaining: promoSum('remaining'),
      promoThisMonthRemaining: promoSum('thisMonthRemaining'),
      promoMonthlyCap: p0 ? asBillNum(p0.credit_monthly_cap) : null,
      promoExpiry: p0 ? (p0.expire_dt || null) : null,
      promoSummary: p0 ? (p0.summary || p0.description || null) : null,
      promoCount: promos.length,
      creditEligibility: 'conditional; promotion service, expiry and monthly cap apply',
      creditRemaining: null, creditTotal: null, creditExpiry: null,
      mtdAmortized: null,
      transferUsedGb: asBillNum(tr.usedGb), transferQuotaGb: asBillNum(tr.quotaGb),
      transferBillableGb: asBillNum(tr.billableGb), transferRegions: tRegs,
      freeTierCount: null, freeTierTop: null,
      freshness: raw ? fresh : noAge, partial: false, error: err
    };
  }
  if (providerType === 'aws') {
    const cache = (raw && raw.cache) || null;
    if (!cache) {
      return {
        provider: 'aws', currency: BILLING_CURRENCY, currencySource: BILLING_CURRENCY_SOURCE,
        periodKind: 'ce-month-window', periodStart: null, periodEnd: null,
        mtdUsage: null, mtdConfidence: 'unknown', projectedEom: null,
        balance: null, availableCredit: null,
        creditRemaining: null, creditTotal: null, creditExpiry: null,
        mtdAmortized: null, transferUsedGb: null, transferQuotaGb: null,
        freeTierCount: null, freeTierTop: null,
        freshness: { fetchedAt: null, ageSeconds: null, stale: false },
        partial: false, error: err || 'unavailable'
      };
    }
    const mtd = cache.unit==='USD'?asBillNum(cache.mtdUnblended):null;
    const fetchedAt = cache.updatedAt || null;
    const ageS = fetchedAt ? Math.max(0, Math.round((new Date(nowISO).getTime() - new Date(fetchedAt).getTime()) / 1000)) : null;
    const cRem = asBillNum(cache.creditRemaining);
    // FIX(billing): when the Billing API credit balance was fetched live, it
    // is authoritative (promos + refunds + top-ups) and replaces the
    // admin-config estimate for the credit rows.
    const liveCb = asBillNum(cache.creditBalance);
    const effCred = liveCb != null ? liveCb : cRem;
    return {
      provider: 'aws', currency:cache.unit||null, currencySource:'provider-reported',
      providerEstimated:cache.providerEstimated===true,services:cache.services||[],credits:cache.credits||[],creditError:cache.creditError||null,
      periodKind: 'ce-month-window', periodStart: cache.periodStart || null, periodEnd: cache.periodEnd||null,
      mtdUsage: mtd, mtdConfidence: mtd == null ? 'unknown' : 'provider-reported',
      projectedEom: projectEom(mtd, nowISO),
      balance: null, availableCredit: null, // Grants have conditional applicability, not cash.
      creditRemaining: effCred, creditBalanceLive: liveCb != null, creditEligibility:'conditional provider grants; check services, sharing and expiry',
      creditTotal:null,
      creditExpiry:null,
      mtdAmortized: asBillNum(cache.mtdAmortized),
      transferUsedGb: null, transferQuotaGb: null,
      freeTierCount: Number.isFinite(Number(cache.freeCount)) ? Number(cache.freeCount) : null,
      freeTierTop: Array.isArray(cache.freeTop) ? cache.freeTop : null,
      freshness: { fetchedAt, ageSeconds: ageS, stale: ageS == null ? false : ageS > AWSBILL_STALE_S },
      partial: !!cache.partial, error: err || cache.error || null
    };
  }
  return null;
}
// --- Scheduled backups + RPO (bounded, KV-backed) --------------------------
// RPO: تعریف ۲۴ ساعته — اگر بکاپ زمان‌بندی‌شده‌ای از یک scope قدیمی‌تر از این
// فاصله باشد یا digest عوض شده باشد، cron یک snapshot جدید می‌سازد.
// نگهداری: فقط KEEP نسخهٔ متاخرتر هر scope در KV می‌ماند (بقیه prune می‌شوند).
const SCHEDULED_BACKUP_RPO_MS = 24 * 3600000;
const SCHEDULED_BACKUP_KEEP = 14;
// حداقل فاصله بین snapshotها. digest کنترل‌پلن با هر نبض مانیتورینگ
// (رسیدها) می‌چرخد؛ اگر هر تغییر digest یعنی snapshot جدید، هر ۳ دقیقه
// ۶ نوشتن KV انجام می‌شود (≈ ۲٬۸۸۰/روز) که سقف رایگان KV (۱٬۰۰۰
// نوشتن/روز) را می‌سوزاند و همهٔ نوشتن‌های حساب می‌میرند. RPO همچنان
// ۲۴ ساعت است؛ این فقط نرخ نوشتن را مهار می‌کند (قابل تنظیم با
// SCHEDULED_BACKUP_MIN_INTERVAL_MS).
const SCHEDULED_BACKUP_MIN_INTERVAL_MS = 3600000;
const BACKUP_ARCHIVE_RETRY_MS = 3600000;
const scheduledBackupPrefix = scope => 'scheduled-backup:' + scope + ':';
const scheduledBackupLastKey = scope => 'scheduled-backup-last:' + scope;

async function readScheduledBackupMarker(scope, env, read = safeKvGet) {
  const raw = await read(scheduledBackupLastKey(scope), env);
  try {
    const marker = raw ? JSON.parse(raw) : null;
    return typeof marker?.takenAt === 'number' && Number.isFinite(new Date(marker.takenAt).getTime()) ? marker : null;
  } catch { return null; }
}

async function readHealthyScheduledSnapshot(scope, key, env, read = safeKvGet) {
  const body = await read(key, env);
  try {
    const snapshot = body ? JSON.parse(body) : null;
    if (snapshot?.scope !== scope || snapshot.truncated !== false || (snapshot.version!==undefined && snapshot.version!==2)) return null;
    const timestamp = Date.parse(snapshot.takenAt);
    if (!Number.isFinite(timestamp) || timestamp>Date.now() || key !== scheduledBackupPrefix(scope) + new Date(timestamp).toISOString()) return null;
    const legacy = snapshot.version === undefined;
    if (await verifyBackupEntries(snapshot.entries, snapshot.count, snapshot.restorable, snapshot.digest, legacy, snapshot.auditOnly)) {
      return {body, snapshot};
    }
  } catch {}
  return null;
}

async function readLatestHealthyBackup(scope, names, env, read = safeKvGet) {
  for (const key of [...new Set(names)].sort().reverse()) {
    const healthy = await readHealthyScheduledSnapshot(scope, key, env, read);
    if (healthy) {
      const {takenAt,digest,count} = healthy.snapshot;
      return {key,takenAt,digest,count};
    }
  }
  return null;
}

async function copyScheduledBackupToArchive(env, scope, takenAt, body) {
  const archive = env.BACKUP_ARCHIVE;
  if (!archive || typeof archive.put !== 'function') return null;
  const attemptedAt = Date.now();
  const path = 'madar/control-plane/' + encodeURIComponent(scope) + '/' + takenAt + '.json';
  try {
    const sha256=await sha256Hex(body);
    const uploaded = await archive.put(path, body, {sha256,httpMetadata:{contentType:'application/json'}});
    if (uploaded) {
      if (typeof archive.get==='function') {
        const stored=await archive.get(path);
        if (!stored || await stored.text()!==body) return {status:'failed',attemptedAt};
        return {status:'copied',attemptedAt,readBack:true};
      }
      return {status:'copied',attemptedAt};
    }
  } catch {}
  return {status:'failed',attemptedAt};
}

async function retryScheduledBackupArchive(env, scope, marker, now) {
  if (!marker || !env.BACKUP_ARCHIVE || marker.archive?.status === 'copied' || !hasTime(env, 5000)) return;
  if (now - (marker.archive?.attemptedAt ?? 0) < BACKUP_ARCHIVE_RETRY_MS) return;
  const takenAt = new Date(marker.takenAt).toISOString();
  const current = await readHealthyScheduledSnapshot(scope, scheduledBackupPrefix(scope) + takenAt, env);
  if (!current || current.snapshot.digest !== marker.digest || current.snapshot.auditOnly?.digest !== marker.auditOnly?.digest) return;
  const archive = await copyScheduledBackupToArchive(env, scope, takenAt, current.body);
  if (archive) await safeKvPut(scheduledBackupLastKey(scope), JSON.stringify({...marker,archive}), env);
}

async function scheduledBackupScopes(env, admins = getAdminIds(env), onUnavailable = () => {}) {
  const scopes = [];
  const seen = new Set();
  const push = t => { if (t && !seen.has(t.label)) { seen.add(t.label); scopes.push(t); } };
  push({label:'auth-v2', scopeName:'حوزهٔ مشترک', call:body=>controlCall(env,'system','audit',body)});
  for (const userId of admins) {
    let providers = [];
    try { providers = await getProviders(userId, env); } catch { onUnavailable(); continue; }
    for (const p of providers) {
      if (!p || p.tokenError || p.awsInvalid || p.awsCredError) { onUnavailable(); continue; }
      const scope = await providerScope(p, env, { offline: true });
      if (!scope) { onUnavailable(); continue; }
      push({label:scope, scopeName:p.name || p.id, call:body=>controlCall({...env,__accountScope:scope},userId,p.id,body)});
    }
  }
  return scopes;
}

async function requestedBackupScopes(request, env, userId) {
  const url = new URL(request.url);
  const scopeParam = url.searchParams.get('scope') || '';
  const providerId = url.searchParams.get('providerId') || '';
  if (scopeParam || providerId) {
    const target = await backupTarget(userId, env, scopeParam || 'shared', providerId);
    return target ? {scopes:[target],coverage:'complete'} : null;
  }
  let coverage = 'complete';
  const scopes = await scheduledBackupScopes(env, [userId], ()=>{coverage='partial';});
  return {scopes,coverage};
}
async function runScheduledBackup(env) {
  const scopes = await scheduledBackupScopes(env);
  for (const scope of scopes) {
    if (!hasTime(env, 5000)) break;
    const digest = await scope.call({op:'backupdigest'});
    if (!digest?.ok || digest.truncated) continue;
    const now = Date.now();
    const marker = await readScheduledBackupMarker(scope.label, env);
    let last = marker?.verified === true ? marker : null;
    if (last && now - last.takenAt < SCHEDULED_BACKUP_RPO_MS) {
      const key = scheduledBackupPrefix(scope.label) + new Date(last.takenAt).toISOString();
      // A known key needs one GET, never a prefix scan per scope and tick.
      try {
        if (!await readHealthyScheduledSnapshot(scope.label,key,env,k=>getKv(env).get(k))) last=null;
      } catch { continue; }
    }
    const dueByTime = !last || now - last.takenAt >= SCHEDULED_BACKUP_RPO_MS;
    const changed = !last || last.digest !== digest.digest || last.auditOnly?.digest !== digest.auditOnly?.digest;
    const intervalOverride = Number(env.SCHEDULED_BACKUP_MIN_INTERVAL_MS);
    const minIntervalMs = Number.isFinite(intervalOverride) && intervalOverride >= 0 ? intervalOverride : SCHEDULED_BACKUP_MIN_INTERVAL_MS;
    if (!dueByTime && (!changed || now - last.takenAt < minIntervalMs)) {
      await retryScheduledBackupArchive(env, scope.label, last, now);
      continue;
    }
    if (!hasTime(env, 8000)) break;
    // Entries and digest come from the same transaction, including when
    // receipts change between the initial scheduling check and capture.
    const capture = await scope.call({op:'scheduledbackup'});
    if (!capture?.ok || capture.truncated !== false) continue;
    const {entries, count, restorable, excluded, digest:capturedDigest, auditOnly} = capture;
    if (!await verifyBackupEntries(entries, count, restorable, capturedDigest, false, auditOnly)) continue;
    const takenAt = new Date(now).toISOString();
    const snapshot = {version:2, takenAt, scope:scope.label, digest:capturedDigest, count, restorable, excluded, truncated:false, entries,
      ...(auditOnly ? {auditOnly} : {})};
    const key = scheduledBackupPrefix(scope.label) + takenAt;
    const body = JSON.stringify(snapshot);
    if (!await safeKvPut(key, body, env)) continue;
    const archive = await copyScheduledBackupToArchive(env, scope.label, takenAt, body);
    const latest = {takenAt:now, recent:recentTimestamps(marker,now), digest:capturedDigest, count, restorable, verified:true,
      ...(auditOnly ? {auditOnly} : {}), ...(archive ? {archive} : {})};
    if (!await safeKvPut(scheduledBackupLastKey(scope.label), JSON.stringify(latest), env)) continue;
    if (entries.some(([name]) => name === 'legalhold')) continue;
    const names = await listBackupKeys(getKv(env),scheduledBackupPrefix(scope.label)) || [];
    if (names.length <= SCHEDULED_BACKUP_KEEP) continue;
    const healthy = await readLatestHealthyBackup(scope.label, names, env);
    if (!healthy) continue;
    for (const old of names.slice(0, names.length - SCHEDULED_BACKUP_KEEP)) {
      if (old === healthy.key || old === key) continue;
      await safeKvDelete(old, env);
    }
  }
}
async function handleApiRetentionPreview(request, env) {
  const userId = await resolveAdminId(request, env);
  const selected = await requestedBackupScopes(request, env, userId);
  if (!selected) return jsonResponse({error:true,message:'حوزه یا شناسهٔ دیتاسنتر معتبر نیست.'},400);
  let {scopes,coverage} = selected;
  const out = [];
  for (const scope of scopes) {
    let preview;
    try { preview = await scope.call({ op: 'retentionpreview' }); } catch { coverage='partial'; continue; }
    if (!preview || preview.ok !== true) { coverage='partial'; continue; }
    const prefix=scheduledBackupPrefix(scope.label);
    const names=await listBackupKeys(getKv(env),prefix);
    const marker=await readScheduledBackupMarker(scope.label,env);
    const {last:lastHealthy,snapshotsKept,verifiedMinimum}=await backupInventory(names,marker,prefix,
      key=>readLatestHealthyBackup(scope.label,[key],env));
    if (snapshotsKept==null) coverage='partial';
    out.push({scope:scope.label, legalHold:preview.legalHold === true, preview:preview.preview || null,
      lastHealthyBackup:lastHealthy && {key:lastHealthy.key, takenAt:lastHealthy.takenAt, digest:lastHealthy.digest}, snapshotsKept,verifiedMinimum});
  }
  return jsonResponse({ok:true, coverage, scopes:out});
}
async function handleApiLegalHold(request, env) {
  const userId = await resolveAdminId(request, env);
  const b = await apiBody(request, env);
  const target = await backupTarget(userId, env, b.scope || 'shared', b.providerId || '');
  if (!target) return jsonResponse({ error: true, message: 'حوزه یا شناسهٔ دیتاسنتر معتبر نیست.' }, 400);
  const r = await target.call({ op: 'legalhold', enabled: b.enabled === true, reason: String(b.reason || '') });
  if (!r.ok) return jsonResponse({ error: true, message: 'تغییر legal hold ناموفق بود.' }, 503);
  await addAudit(userId, env, { a: r.legalHold ? 'legal_hold_on' : 'legal_hold_off', id: target.label, p: 'control', to: String(b.reason || '') });
  return jsonResponse({ ...r, scope: target.label });
}
async function handleApiBackupStatus(request, env) {
  const userId = await resolveAdminId(request, env);
  const selected = await requestedBackupScopes(request, env, userId);
  if (!selected) return jsonResponse({error:true,message:'حوزه یا شناسهٔ دیتاسنتر معتبر نیست.'},400);
  const {scopes,coverage} = selected;
  const out = [];
  for (const scope of scopes) {
    const restore = await scope.call({op:'lastbackuprestore'});
    const lastRestore = restore.ok ? restore.restore ?? null : null;
    const prefix=scheduledBackupPrefix(scope.label);
    const names=await listBackupKeys(getKv(env),prefix);
    try {
      const kv = getKv(env);
      if (!kv) throw new Error('Backup storage unavailable');
      const read = key => kv.get(key);
      const marker = await readScheduledBackupMarker(scope.label, env, read);
      const {last,snapshotsKept,verifiedMinimum}=await backupInventory(names,marker,prefix,
        key=>readLatestHealthyBackup(scope.label,[key],env,read));
      if (snapshotsKept==null && !last) throw new Error('Backup listing unavailable and snapshot unverified');
      const due = !last || Date.now() - Date.parse(last.takenAt) >= SCHEDULED_BACKUP_RPO_MS;
      const archiveStatus = !env.BACKUP_ARCHIVE ? 'disabled'
        : last && Date.parse(last.takenAt) === marker?.takenAt ? marker.archive?.status ?? 'unconfirmed' : 'unconfirmed';
      out.push({
        scope:scope.label, scopeName:scope.scopeName, lastBackupAt:last?.takenAt ?? null, digest:last?.digest ?? null, count:last?.count ?? null,
        scheduled:!!last, due, snapshotsKept,verifiedMinimum,archiveReadBack:archiveStatus==='copied'&&marker?.archive?.readBack===true, status:last ? (due ? 'overdue' : 'current') : 'missing', archiveStatus,
        lastRestore, restoreStatus:restore.ok?'available':'unavailable',
      });
    } catch {
      out.push({scope:scope.label, scopeName:scope.scopeName, lastBackupAt:null, digest:null, count:null, scheduled:null, due:null,
        snapshotsKept:null, verifiedMinimum:null, status:'unavailable', archiveStatus:env.BACKUP_ARCHIVE?'unconfirmed':'disabled',
        lastRestore, restoreStatus:restore.ok?'available':'unavailable'});
    }
  }
  return jsonResponse({ok:true, rpoMs:SCHEDULED_BACKUP_RPO_MS, keep:SCHEDULED_BACKUP_KEEP, coverage, scopes:out});
}
// --- ControlPlane backup / restore (disaster recovery) -----------------------
// The state that matters is split across the shared auth namespace and each
// account scope, so a backup is always taken for exactly one scope.
async function backupTarget(userId, env, scope, providerId) {
  if (!scope || scope === 'shared') return {call:body=>controlCall(env,userId,'audit',body),label:'auth-v2',scopeName:'حوزهٔ مشترک'};
  if (scope !== 'account' || !providerId) return null;
  const p = (await getProviders(userId, env)).find(x => x && x.id === providerId);
  if (!p) return null;
  const accountScope = await providerScope(p, env);
  if (!accountScope) return null;
  return {call:body=>controlCall({...env,__accountScope:accountScope},userId,p.id,body),label:accountScope,scopeName:p.name || p.id};
}

async function handleApiBackup(request, env) {
  const userId = await resolveAdminId(request, env);
  const url = new URL(request.url);
  const page = url.searchParams.get('page') || '0';
  if (!/^\d{1,4}$/.test(page)) throw new ApiFault('INVALID_QUERY', 400, 'شمارهٔ صفحه معتبر نیست.');
  const target = await backupTarget(userId, env, url.searchParams.get('scope') || 'shared', url.searchParams.get('providerId') || '');
  if (!target) return jsonResponse({error:true,message:'حوزه یا شناسهٔ دیتاسنتر معتبر نیست.'},400);
  const r = await target.call({op:'backup', page:Number(page), prefix:url.searchParams.get('prefix') || '', pageSize:200});
  if (!r.ok) return jsonResponse({error:true,code:'BACKUP_UNAVAILABLE',message:'نسخه‌برداری ناموفق بود.',reason:r.reason||'control-unavailable'},503);
  return jsonResponse({...r, scope:target.label});
}

async function handleApiBackupRestore(request, env) {
  const userId = await resolveAdminId(request, env);
  const b = await apiBody(request, env);
  const target = await backupTarget(userId, env, b.scope || 'shared', b.providerId || '');
  if (!target) return jsonResponse({error:true,message:'حوزه یا شناسهٔ دیتاسنتر معتبر نیست.'},400);
  // A restore is never a blind replay of live safety state: the ControlPlane
  // refuses lease/effect writes and credential material, and `apply` is an
  // explicit opt-in so the default request only previews the outcome.
  const r = await target.call({op:'restore', entries:b.entries, mode:b.mode, apply:b.apply === true, source:String(userId)});
  if (!r.ok) return jsonResponse({error:true,code:'RESTORE_REJECTED',message:'بازگردانی ناموفق بود.',reason:r.reason||'invalid'},400);
  if (r.applied && r.created) await addAudit(userId, env, {a:'restore_backup', id:target.label, p:'control', to:String(r.created)});
  return jsonResponse({...r, scope:target.label});
}

async function handleAwsScopeMigration(request, env) {
  const principal = env[API_PRINCIPAL];
  if (principal?.kind!=='session' || principal.role!=='admin') {
    return jsonResponse({ok:false,reason:'session-required'},403);
  }
  const plan = await parseAwsScopePlan(env.AWS_SCOPE_MIGRATION_PLAN);
  if (!plan) return jsonResponse({ok:false,reason:'migration-not-configured'},404);
  const {providerId,action='preview',previewDigest} = await apiBody(request,env);
  if (!isValidCbProviderId(providerId)||!['preview','apply','abort'].includes(action)) {
    return jsonResponse({ok:false,reason:'invalid-migration-request'},400);
  }
  const selected = (await getProviders(principal.userId,env)).find(p=>p.type==='aws'&&p.id===providerId);
  if (!selected) return jsonResponse({ok:false,reason:'account-not-found'},404);
  const legacy = await awsLegacyScope(selected,env);
  const rpc = (scope, body) => controlActor(env,scope,body);
  const link = await rpc(legacy,{op:'aws-scope-locate'});
  if (!link.ok || (!plan.sources.includes(legacy)&&link.target!==plan.target)) {
    return jsonResponse({ok:false,reason:'account-not-in-plan'},409);
  }
  // Abort only unfreezes the verified plan's unchanged sources. It remains
  // available if a provider's credentials are lost during preparation.
  if (action!=='abort') {
    const all = [];
    for (const userId of getAdminIds(env)) all.push(...(await getProviders(userId,env)).filter(p=>p.type==='aws'));
    if (all.length>24) return jsonResponse({ok:false,reason:'too-many-accounts-to-verify'},409);
    const checks = await mapLimit(all,3,async provider=>{
      const [scope,fingerprint] = await Promise.all([awsLegacyScope(provider,env),awsCallerFingerprint(provider,env)]);
      if (!fingerprint) return 'account-unverified';
      if (plan.sources.includes(scope)) return fingerprint===plan.fingerprint ? null : 'source-account-mismatch';
      if (fingerprint!==plan.fingerprint) return null;
      const other = await rpc(scope,{op:'aws-scope-locate'});
      return other.ok&&other.target===plan.target ? null : 'missing-current-key';
    });
    const reason = checks.find(Boolean);
    if (reason) return jsonResponse({ok:false,reason},409);
  }
  const result = await migrateAwsScope(plan,action,rpc,previewDigest);
  return jsonResponse(result,result.ok ? 200 : result.reason==='control-unavailable' ? 503 : 409);
}

async function handleApiBilling(request, env) {
  const targetId = await resolveAdminId(request, env);
  const { adminId, providers } = await resolveEffectiveProviders(targetId, env);
  // Phase 8.8: provider-scoped billing fetch. ?provider=do|linode|aws limits
  // provider I/O to that type (the dashboard passes the active provider so a
  // switch neither pays for nor mixes in other providers' data). Absent or
  // invalid values keep the legacy unscoped behavior.
  let scopedTo = null;
  try { scopedTo = new URL(request.url).searchParams.get('provider'); } catch {}
  if (scopedTo != null) scopedTo = String(scopedTo);
  if (!['do', 'linode', 'aws'].includes(scopedTo)) scopedTo = null;
  const scopedProviders = scopedTo ? providers.filter(p => p.type === scopedTo) : providers;
  const nowISO = new Date().toISOString();
  const billingData = {
    scopedTo,
    providers: [],
    aws: null,
    do: null,
    linode: null,
    totalMtd: null,
    totalMtdPartial: false,
    totalMtdMissing: [],
    snapshots: { aws: null, do: null, linode: null },
    aggregate: null
  };
  // FIX(web): multi-datacenter aggregation. Previously every provider of the
  // same type overwrote billingData.aws/do/linode and snapshots[type], so a
  // user with two datacenters of one provider saw ONLY THE LAST ONE in the
  // per-provider cards while the grand total summed everything — the cards
  // contradicted the total. Snapshots are now collected per provider and
  // merged (known values summed; null only when all are unknown), with the
  // untouched per-provider breakdown preserved in `byProvider`.
  const snapAcc = { aws: [], do: [], linode: [] };
  const knownMtd = [];
  const missing = [];
  const seenTypes = [];

  const seenAccounts=new Set();
  let awsAccountSeen=false;
  billingData.accountAliases=[];
  for (const p of scopedProviders) {
    if(p.type!=='aws'&&!p.tokenError){const id=await billingAccountIdentity(p,env);if(!id){missing.push(p.type);continue;}if(seenAccounts.has(id)){billingData.accountAliases.push({providerId:p.id,reason:'same provider account counted once'});continue;}seenAccounts.add(id);}
    if(p.type==='aws'&&!p.awsInvalid){ if(awsAccountSeen){billingData.accountAliases.push({providerId:p.id,reason:'shared AWS environment credentials; account billing counted once'});continue;}awsAccountSeen=true;}
    if (p.tokenError || p.awsInvalid) { const snap=normalizeBillingSnapshot(p.type,null,{nowISO,error:'invalid-credentials'}); if(snap){snap.providerId=p.id;snap.providerName=p.name;snapAcc[p.type].push(snap);} if(!missing.includes(p.type))missing.push(p.type); continue; }
    if (!seenTypes.includes(p.type)) seenTypes.push(p.type);
    try {
      if (p.type === 'aws') {
        const b = await refreshAwsAccount(adminId,p,env);
        const cfg = await loadAwsBillCfg(adminId, env);
        if (b && b.ok !== false && !b.error) {
          const snap = normalizeBillingSnapshot('aws', { cache: b, cfg }, { nowISO });
          snap.providerId = p.id; snap.providerName = p.name || 'AWS';
          snap.creditDaysRemaining = b.daysRemaining != null ? b.daysRemaining : null;
          snapAcc.aws.push(snap);
          if (snap.mtdUsage != null) { knownMtd.push(snap.mtdUsage); }
          else if (!missing.includes('aws')) missing.push('aws');
        } else {
          const snap = b
            ? normalizeBillingSnapshot('aws', { cache: b, cfg }, { nowISO, error: b.error || 'unavailable' })
            : normalizeBillingSnapshot('aws', null, {nowISO,error:'unavailable'});
          if (snap) { snap.providerId = p.id; snap.providerName = p.name || 'AWS'; snapAcc.aws.push(snap); }
          if (!missing.includes('aws')) missing.push('aws');
        }
      } else {
        const adapter = readAdapterFor(p.type);
        if (!adapter) throw Error('Unsupported provider type: ' + p.type);
        const out = await adapter.billing({
          provider: p,
          nowISO,
          normalize: normalizeBillingSnapshot,
          request: (path, method = 'GET', body = null, extra = null, opts = null) => apiRequest(p, path, method, body, env, extra, opts),
          transfer: () => getLinodeAccountTransfer(p, env)
        });
        snapAcc[p.type].push(out.snapshot);
        if (out.snapshot.mtdUsage != null) knownMtd.push(out.snapshot.mtdUsage);
        else if (!missing.includes(p.type)) missing.push(p.type);
      }
    } catch (e) {
      console.error(`Billing error for ${p.id}:`, e.message);
      if (p && p.type && !missing.includes(p.type)) missing.push(p.type);
    }
  }
  // FIX(web): a datacenter skipped here (revoked token / invalid AWS config)
  // means its spend is NOT in these totals — mark that type partial instead
  // of reporting the reduced total as if it were complete.
  for (const p of scopedProviders) {
    if ((p.tokenError || p.awsInvalid) && p.type && !missing.includes(p.type)) missing.push(p.type);
  }

  // Merge per-type snapshots. Single provider: identity (same contract as
  // before the fix). Multiple providers of a type: numeric fields summed
  // across KNOWN values (null only when every provider is unknown), oldest
  // freshness, any-partial propagated, and a `byProvider` breakdown added.
  const BILL_SUM_KEYS = ['mtdUsage', 'balance', 'availableCredit', 'mtdBalance', 'prepayBalance', 'creditRemaining', 'creditTotal', 'mtdAmortized', 'promoCreditRemaining', 'promoThisMonthRemaining', 'promoMonthlyCap', 'transferUsedGb', 'transferQuotaGb', 'transferBillableGb', 'promoCount', 'freeTierCount', 'invoiceEstimate'];
  const windowedAmounts = new Set(['mtdUsage','mtdBalance','mtdAmortized','invoiceEstimate']);
  const mergeTypeSnaps = (list) => {
    if (!list.length) return null;
    if (list.length === 1) return list[0];
    const healthy = list.filter(s => s && !s.error);
    // Preserve every account, including failed ones; never hide incompleteness.
    const merged = Object.assign({}, list[0], { byProvider: list, promotions:list.flatMap(s=>s.promotions||[]), coverage:{received:healthy.length,expected:list.length} });
    const comparable = comparableBillingPeriods(list.filter(s => asBillNum(s.mtdUsage) != null));
    for (const k of BILL_SUM_KEYS) {
      const known = list.filter(s => asBillNum(s[k]) != null);
      merged[k] = known.length && (!windowedAmounts.has(k) || comparableBillingPeriods(known))
        ? round2(known.reduce((sum,s)=>sum + asBillNum(s[k]),0)) : null;
    }
    if (list[0].provider === 'linode') {
      merged.transferRegions={};for(const snap of list)for(const [rid,tr] of Object.entries(snap.transferRegions||{})){const old=merged.transferRegions[rid];merged.transferRegions[rid]=old?{usedGb:old.usedGb!=null&&tr.usedGb!=null?old.usedGb+tr.usedGb:null,quotaGb:old.quotaGb!=null&&tr.quotaGb!=null?old.quotaGb+tr.quotaGb:null,billableGb:old.billableGb!=null&&tr.billableGb!=null?old.billableGb+tr.billableGb:null}:tr;}
      // Do not present a partial original grant as the total across accounts.
      merged.promoOriginalCredit = list.every(s => s.promoOriginalCredit != null)
        ? round2(list.reduce((n, s) => n + s.promoOriginalCredit, 0)) : null;
      merged.promoOriginalSource = merged.promoOriginalCredit != null ? 'promotion-text' : null;
    }
    const starts = list.map(s => s.periodStart).filter(Boolean).sort();
    merged.periodStart = comparable ? starts[0] || null : null;
    if (!comparable) merged.periodEnd = null;
    // End-of-month projection is recomputed once from the MERGED actual —
    // never the sum of independently projected per-provider estimates.
    merged.projectedEom = list[0].provider === 'linode' ? null : projectEom(merged.mtdUsage, nowISO);
    merged.mtdConfidence = merged.mtdUsage == null ? 'unknown' : (list.some(s => s.mtdUsage == null) ? 'partial' : 'provider-reported');
    const errs = list.filter(s => s.error);
    merged.error = errs.length === list.length ? (errs[0].error || 'unavailable') : null;
    merged.partial = list.some(s => s.partial) || errs.length > 0;
    const times = list.map(s => s.freshness && s.freshness.fetchedAt).filter(Boolean).sort();
    if (times.length) {
      const oldest = times[0];
      const ageS = Math.max(0, Math.round((new Date(nowISO).getTime() - new Date(oldest).getTime()) / 1000));
      merged.freshness = { fetchedAt: oldest, ageSeconds: ageS, stale: list.some(s => s.freshness && s.freshness.stale) };
    } else {
      merged.freshness = { fetchedAt: null, ageSeconds: null, stale: false };
    }
    return merged;
  };

  for (const t of ['aws', 'do', 'linode']) {
    if (!snapAcc[t].length) continue;
    const merged = mergeTypeSnaps(snapAcc[t]);
    billingData.snapshots[t] = merged;
    if (!merged) continue;
    // Legacy per-type summary block kept in sync with the merged snapshot.
    if (t === 'aws') {
      const oks = snapAcc.aws.filter(s => s && !s.error);
      const ups = oks.map(s => s.freshness && s.freshness.fetchedAt).filter(Boolean).sort();
      billingData.aws = {
        mtd: merged.mtdUsage, amortized: merged.mtdAmortized,
        creditRemaining: merged.creditRemaining, creditTotal: merged.creditTotal,
        daysRemaining: null,
        updatedAt: ups[0] || null
      };
    } else if (t === 'do') {
      const gens = snapAcc.do.map(s => s.generatedAt).filter(Boolean).sort();
      billingData.do = {
        mtd: merged.mtdUsage, balance: merged.balance, mtdBalance: merged.mtdBalance,
        generatedAt: gens[0] || null, prepayBalance: merged.prepayBalance,
        updatedAt: gens[0] || null
      };
    } else {
      billingData.linode = {
        mtd: merged.mtdUsage, balance: merged.balance, invoiceEstimate: merged.invoiceEstimate,
        promoCreditRemaining: merged.promoCreditRemaining, promoThisMonthRemaining: merged.promoThisMonthRemaining,
        transferUsedGb: merged.transferUsedGb, transferQuotaGb: merged.transferQuotaGb,
        transferBillableGb: merged.transferBillableGb, transferRegions: merged.transferRegions
      };
    }
  }


  // Phase 8.7: no known actuals -> null, never a $0 total.
  const rows=Object.values(snapAcc).flat();
  const comparable=comparableBillingPeriods(rows.filter(s=>s.mtdUsage!=null));
  billingData.totalMtd = comparable&&knownMtd.length ? round2(knownMtd.reduce((a, v) => a + v, 0)) : null;
  billingData.totalMtdPartial = missing.length > 0;
  billingData.totalMtdMissing = missing;
  billingData.aggregate = {
    value:comparable&&knownMtd.length?round2(knownMtd.reduce((a,v)=>a+v,0)):null, comparablePeriods:comparable,
    basis: 'sum of per-provider MTD usage actuals (assumed USD; Linode uninvoiced follows its billing period, AWS Cost Explorer lags ~1 day)',
    currency: BILLING_CURRENCY,
    currencySource: BILLING_CURRENCY_SOURCE,
    included: seenTypes.filter(t => !missing.includes(t)),
    missing,
    partial: missing.length > 0
  };

  for (const snap of Object.values(billingData.snapshots).filter(Boolean)) {
    snap.dataQuality={source:snap.provider==='aws'?'AWS Cost Explorer/Billing':snap.provider==='do'?'DO balance/prepayment':'Linode account',retrievedAt:nowISO,providerUpdatedAt:snap.generatedAt||null,period:snap.periodKind,unit:snap.currency||null,status:snap.error?'error':snap.partial?'partial':'provider-reported'};
  }
  billingData.accounts=rows;
  await mapLimit(rows.filter(row=>!row.error),3,row=>recordAccountObservation(adminId,row.providerId,{
    ...row,at:Date.parse(row.freshness?.fetchedAt||nowISO)
  },env));
  return jsonResponse({ ok: true, billing: billingData });
}

// Bounded read-only waits between workflow steps (FINDINGS row 36). First
// observation wins; polling only happens while the provider is still in a
// transition, and every extra read respects the request time budget.
const {runWorkflowStep,observeResource}=createProviderWorkflow({POLL_INTERVAL_MS, actionAdapterFor, apiRequest, awsDescribeInstance, ec2Query, getBasicDetails, hasTime, parseReturnOk});
// Evidence-gated continuation of an interrupted resize workflow (FINDINGS
// rows 02/36). Only steps whose outcome the provider itself confirms through
// direct read-only reads count as verified; anything ambiguous keeps its
// warning and holds. A stopped-before workflow plans no start step at all.
async function resumeOneWorkflow(userId, provider, rec, env) {
  const observed = await observeResource(provider, rec.serverId, env);
  if (!observed) return;
  const stepStates = rec.plannedSteps.map(s => {
    const entries = (rec.steps || []).filter(r => mapReceiptStep(r.action) === s);
    return entries.length ? entries.at(-1).state : null;
  });
  const evidence = rec.plannedSteps.map((s, i) => {
    const st = stepStates[i];
    if (!st) return null;
    // Power state only reflects the LAST executed step (later steps change
    // it). An accepted step with later steps after it was already verified
    // live during execution and is trusted by its receipt. The resize outcome
    // is sticky (the instance type stays), so it is always observable.
    const laterExecuted = stepStates.slice(i + 1).some(x => x != null);
    if (s !== 'resize' && st === 'accepted' && laterExecuted) return 'verified';
    return evidenceSatisfied(s, { provider: provider.type, observed, targetPlan: rec.plan });
  });
  const decision = resumeDecision({ plan: { steps: rec.plannedSteps, restorePower: rec.restorePower }, stepStates, evidence });
  if (decision.action === 'hold') return;
  const corrected = (rec.steps || []).map(r => {
    const idx = rec.plannedSteps.indexOf(mapReceiptStep(r.action));
    return idx >= 0 && evidence[idx] === 'verified' && r.state !== 'accepted' ? { ...r, state: 'accepted', verifiedBy: 'read-only-evidence' } : r;
  });
  const outcome = decision.action === 'complete' ? 'succeeded' : 'verified-partial';
  const done = await controlCall(env, userId, provider.id, { op: 'reconcile', resource: String(rec.serverId), id: rec.id, outcome, evidence: { kind: 'read-only-observation', observed }, steps: corrected, resume: true });
  if (!done.ok || decision.action === 'complete') return;
  const e2 = { ...env };
  e2.__accountScope = await providerScope(provider, env);
  e2.__controlResource = String(rec.serverId);
  e2.__operationId = rec.id;
  await runWithLock(userId, provider.id + ':' + rec.serverId, e2, async () => {
    const r = await runWorkflowStep(decision.nextStep, provider, String(rec.serverId), String(rec.plan), e2);
    if (!r.ok) await controlCall(e2, userId, provider.id, { op: 'uncertain' });
  });
}
async function resumeWorkflows(env) {
  for (const userId of getAdminIds(env)) {
    const providers = await getProviders(userId, env);
    for (const p of providers) {
      const eP = { ...env, __accountScope: await providerScope(p, env) };
      // Window = the operations listing cap (newest first). The real bound on
      // work per tick is the cron time budget: far-tail receipts are reached
      // by later ticks only if the budget runs out mid-window.
      const list = await controlCall(eP, userId, p.id, { op: 'operations', limit: 200 });
      if (!list.ok || !Array.isArray(list.operations)) continue;
      for (const rec of list.operations) {
        if (!hasTime(env, 2000)) return;
        if (rec.workflow !== 'resize' || !Array.isArray(rec.plannedSteps) || rec.reviewed || rec.restoredWorkflow) continue;
        if (['succeeded', 'failed'].includes(rec.state)) continue;
        try { await resumeOneWorkflow(userId, p, rec, eP); } catch (e) { console.error('workflow resume error:', String((e && e.message) || e).slice(0, 120)); }
      }
    }
  }
}
function actionTargetAllowed(type,action,id) {
  if(!supportsAction(type,action))return false;
  if(type==='aws')return typeof id==='string'&&isValidAwsInstanceId(id);
  return (typeof id==='string'||Number.isSafeInteger(id))&&/^[0-9]+$/.test(String(id));
}
async function executeDirectAction(userId, provider, action, serverId, param, env) {
  if (!provider) return { error: true, message: 'دیتاسنتر یافت نشد.' };
  if (!ALLOWED_ACTIONS.includes(action)) return { error: true, message: 'اکشن نامعتبر است.' };
  // Defense in depth: no provider I/O for malformed resource ids (the web
  // route validates too, but this function must be safe on its own).
  if (!actionTargetAllowed(provider.type,action,serverId)) return { error: true, message: 'شناسه یا اقدام برای این دیتاسنتر معتبر نیست.' };

  const isAws = provider.type === 'aws';
  const isDO = provider.type === 'do';
  const actionAdapter = actionAdapterFor(provider.type);

  try {
    if (action === 'destroy') {
      if (isAws) {
        const res = await ec2Query(provider, env, 'TerminateInstances', { 'InstanceId.1': serverId });
        if (res.error) return { error: true, message: res.message };
      } else {
        const res = await apiRequest(provider, isDO ? `/droplets/${serverId}` : `/linode/instances/${serverId}`, 'DELETE', null, env);
        if (res.error) return { error: true, message: res.message };
      }
      await addAudit(userId, env, { a: 'destroy', id: serverId, p: provider.type });
      return { ok: true, message: 'سرور با موفقیت حذف شد.' };
    }

    if (action === 'reboot' || action === 'shutdown' || action === 'poweron') {
      if (isAws) {
        const ops = { reboot: 'RebootInstances', shutdown: 'StopInstances', poweron: 'StartInstances' };
        const res = await ec2Query(provider, env, ops[action], { 'InstanceId.1': serverId });
        if (res.error) return { error: true, message: res.message };
      } else if (actionAdapter) {
        const req = actionAdapter.power(serverId, action);
        if (!req) return { error: true, message: 'عملیات ناشناخته.' };
        const res = await apiRequest(provider, req.path, req.method, req.body, env);
        if (res.error) return { error: true, message: res.message };
      } else {
        return { error: true, message: 'عملیات ناشناخته.' };
      }
      await addAudit(userId, env, { a: action, id: serverId, p: provider.type });
      return { ok: true, message: `فرمان ${ACTION_NAMES[action] || action} با موفقیت ارسال شد.` };
    }

    if (action === 'resize') {
      // Phase 8.2: DO/Linode target plans are allowlisted against the SAME
      // authoritative catalog the Bot uses. Unknown plans stop BEFORE any
      // provider mutation I/O. AWS keeps its existing arch/state contract.
      if (!isAws) {
        const rCat = await getCatalog(provider, env);
        const planId = String(param || '').trim();
        const known = rCat && Array.isArray(rCat.sizes) && rCat.sizes.some(s => s && s.s === planId);
        if (!known) return { error: true, message: 'پلن نامعتبر است.' };
      }
      if (isAws) {
        // Same safety contract as the Telegram path: resolve first, validate
        // architecture/state/target, stop + verify before Modify. Never blind.
        if (!param || !isValidInstanceType(String(param))) return { error: true, message: 'نوع نمونه نامعتبر است.' };
        const det = await awsDescribeInstance(provider, env, serverId);
        if (det.error) return { error: true, message: det.message };
        const curType = det.instance.instanceType;
        if (curType === param) return { error: true, message: 'نمونه همین حالا هم همین نوع است.' };
        if (awsArchOfType(curType) !== awsArchOfType(param)) {
          return { error: true, message: `تغییر معماری CPU ممکن نیست (${awsArchLabel(awsArchOfType(curType))} → ${awsArchLabel(awsArchOfType(param))}).` };
        }
        const st0 = String(det.instance.state || '').toLowerCase();
        if (st0 !== 'running' && st0 !== 'stopped') return { error: true, message: `نمونه در وضعیت انتقالی (${st0}) است. بعد از تثبیت دوباره تلاش کنید.` };
        // Workflow (FINDINGS row 36): a running instance becomes
        // stop -> verify -> resize -> start under one receipt; a stopped one is
        // never auto-started. A budget timeout returns a resumable receipt.
        const plan = planResizeWorkflow({ type: 'aws', initialState: st0 === 'running' ? 'running' : 'stopped' });
        env.__workflowPlan = { workflow: 'resize', plan: String(param), initialState: st0, plannedSteps: plan.steps, restorePower: plan.restorePower };
        if (env.__operationId) await controlCall(env, userId, provider.id, { op: 'operation', id: env.__operationId, value: { ...env.__workflowPlan, state: 'dispatching' } });
        for (const step of plan.steps) {
          const rStep = await runWorkflowStep(step, provider, serverId, String(param), env);
          if (!rStep.ok) return { error: true, unknown: !!rStep.unknown, message: rStep.message };
          if (rStep.continuation) return { ok: true, continuation: true, message: 'توقف ارسال شد اما تأیید نهایی نشد؛ ادامهٔ workflow به‌صورت خودکار با شواهد provider انجام می‌شود.' };
        }
      } else if (actionAdapter) {
        // Workflow (FINDINGS row 36): providers that require a stopped
        // instance get stop -> verify -> resize -> (start only if it was
        // running before the workflow).
        let initialState = 'running';
        if (actionAdapter.requiresStoppedResize) {
          const d = await getBasicDetails(provider, serverId, env);
          if (d.error) return { error: true, message: d.message };
          if (d.status !== 'off' && d.status !== 'active') return { error: true, message: 'منبع در وضعیت انتقالی است؛ پس از تثبیت دوباره تلاش کنید.' };
          initialState = d.status === 'off' ? 'stopped' : 'running';
        }
        const plan = planResizeWorkflow({ type: provider.type, initialState: /** @type {'running'|'stopped'} */ (initialState), onlineResize: provider.type === 'linode' });
        env.__workflowPlan = { workflow: 'resize', plan: String(param), initialState, plannedSteps: plan.steps, restorePower: plan.restorePower };
        if (env.__operationId) await controlCall(env, userId, provider.id, { op: 'operation', id: env.__operationId, value: { ...env.__workflowPlan, state: 'dispatching' } });
        for (const step of plan.steps) {
          const rStep = await runWorkflowStep(step, provider, serverId, String(param), env);
          if (!rStep.ok) return { error: true, unknown: !!rStep.unknown, message: rStep.message };
          if (rStep.continuation) return { ok: true, continuation: true, message: 'توقف ارسال شد اما تأیید نهایی نشد؛ ادامهٔ workflow به‌صورت خودکار با شواهد provider انجام می‌شود.' };
        }
      } else {
        return { error: true, message: 'عملیات ناشناخته.' };
      }
      await addAudit(userId, env, { a: 'resize', id: serverId, p: provider.type, to: param });
      return { ok: true, message: `درخواست تغییر سایز به ${param} با موفقیت ثبت شد.` };
    }

    if (action === 'rebuild') {
      // Phase 8.2: DO/Linode images are allowlisted against the authoritative
      // catalog BEFORE provider I/O; arch compatibility is enforced when the
      // catalog determines both sides (read-only detail fetch, fail-open).
      if (!isAws) {
        const bCat = await getCatalog(provider, env);
        const imgId = String(param || '').trim();
        const imgRec = bCat && Array.isArray(bCat.images) ? bCat.images.find(i => i && i.s === imgId) : null;
        if (!imgRec) return { error: true, message: 'سیستم‌عامل نامعتبر است.' };
        try {
          const det = await getBasicDetails(provider, serverId, env);
          if(det.error||!det.plan)return {error:true,message:'جزئیات فعلی برای بررسی سازگاری دریافت نشد.'};
          if (det.plan && Array.isArray(bCat.sizes)) {
            const cur = bCat.sizes.find(s => s && s.s === String(det.plan));
            if (cur && !planImageCompatible(cur, imgRec)) {
              return { error: true, message: 'ناسازگاری معماری CPU بین پلن فعلی و سیستم‌عامل درخواستی.' };
            }
          }
        } catch {return {error:true,message:'بررسی سازگاری ناموفق بود.'};}
      }
      if (isAws) {
        return { error: true, message: 'نصب مجدد درجا در AWS پشتیبانی نمی‌شود.' };
      } else if (!actionAdapter) {
        return { error: true, message: 'عملیات ناشناخته.' };
      } else {
        const rootPass = actionAdapter.acceptsRootPassword ? env.__provisionPassword : null;
        if (actionAdapter.acceptsRootPassword && !isValidPassword(rootPass)) return {error:true,message:'رمز جدید انتخابی برای نصب مجدد لازم است.'};
        const req = actionAdapter.rebuild(serverId, param, rootPass);
        const res = await apiRequest(provider, req.path, req.method, req.body, env);
        if (res.error) return { error: true, message: res.message };
        await addAudit(userId, env, { a: 'rebuild', id: serverId, p: provider.type, to: param });
        // The generated secret is provisioned at the provider only; it is
        // never returned through the Web API (see item 5).
        return { ok: true, message: actionAdapter.acceptsRootPassword ? `نصب مجدد با سیستم‌عامل ${param} آغاز شد. رمز روت انتخابی شما تنظیم شد.` : `نصب مجدد با سیستم‌عامل ${param} آغاز شد.` };
      }
    }

    if (action === 'snapshot') {
      const snapName = param || `snap-${Date.now()}`;
      if (isAws) {
        const vols = await ec2Query(provider, env, 'DescribeVolumes', { 'Filter.1.Name': 'attachment.instance-id', 'Filter.1.Value.1': serverId });
        if (vols.error) return { error: true, message: vols.message };
        const mine = parseVolumesXml(vols.xml).filter(v => (v.attachments || []).some(a => a.instanceId === serverId));
        if(!mine.length)return {error:true,message:'والیوم متصل یافت نشد.'};
        const snap=await ec2Query(provider,env,'CreateSnapshots',{'InstanceSpecification.InstanceId':serverId,'InstanceSpecification.ExcludeBootVolume':'false',Description:snapName,'TagSpecification.1.ResourceType':'snapshot','TagSpecification.1.Tag.1.Key':'Name','TagSpecification.1.Tag.1.Value':snapName});
        if(snap.error)return {error:true,message:snap.message};
        const ids=parseSnapshotIds(snap.xml);
        if(!ids.length){
          await controlCall(env,userId,provider.id,{op:'uncertain'});
          return {error:true,unknown:true,message:'شناسهٔ snapshot دریافت نشد؛ نتیجه را در AWS بررسی کنید.'};
        }
        env.__providerAction={kind:'aws-snapshots',ids};
      } else if (!actionAdapter) {
        return { error: true, message: 'عملیات ناشناخته.' };
      } else {
        if (actionAdapter.requiresStoppedSnapshot) {
          const d=await getBasicDetails(provider,serverId,env);if(d.error||d.status!=='off')return {error:true,message:'برای snapshot در DO ابتدا وضعیت off را تأیید کنید.'};
        }
        // A Linode snapshot is a slot of the Backups service, and the instance's
        // documented `backups.enabled` state decides whether the call can work.
        // The scheduled path already skips on this; the manual path used to
        // surface it as a bare "خطا (400)".
        if (provider.type === 'linode') {
          const d = await getBasicDetails(provider, serverId, env);
          if (!d.error && d.backups === false) return { error: true, message: 'سرویس Backups این سرور خاموش است؛ ابتدا «بکاپ خودکار» را روشن کنید، سپس اسنپ‌شات بگیرید.' };
        }
        const req = actionAdapter.snapshot(serverId, snapName);
        const res = await apiRequest(provider, req.path, req.method, req.body, env);
        if (res.error) return { error: true, message: res.message };
      }
      await addAudit(userId, env, { a: 'snapshot', id: serverId, p: provider.type, to: snapName });
      return { ok: true, message: `درخواست اسنپ‌شات با نام ${snapName} ثبت شد.` };
    }

    // FIX(web): the panel's rename button posted a real action that the web
    // executor never implemented, so it always answered "عملیات ناشناخته".
    if (action === 'rename') {
      const newName = String(param || '').trim();
      let settled = null;
      if (!isValidServerNameFor(provider.type, provider.type === 'do' ? newName.toLowerCase() : newName)) {
        return { error: true, message: 'نام جدید نامعتبر است.' };
      }
      if (isAws) {
        const cur = await awsDescribeInstance(provider, env, serverId);
        if (cur.error) return { error: true, message: cur.message };
        const res = await ec2Query(provider, env, 'CreateTags', { 'ResourceId.1': serverId, 'Tag.1.Key': 'Name', 'Tag.1.Value': newName });
        if (res.error || !parseReturnOk(res.xml || '')) return { error: true, message: res.error ? res.message : '❌ ثبت تگ Name ناموفق بود.' };
      } else if (!actionAdapter) {
        return { error: true, message: 'عملیات ناشناخته.' };
      } else {
        const req = actionAdapter.rename(serverId, newName);
        const res = await apiRequest(provider, req.path, req.method, req.body, env);
        if (res.error) return { error: true, message: res.message };
        // DO rename is an asynchronous Droplet action, so wait briefly before
        // claiming the new name is in place (same bounded poll as the bot).
        if (isDO && res.action?.id) settled = await pollDoAction(provider, serverId, res.action.id, env, 8000);
      }
      await addAudit(userId, env, { a: 'rename', id: serverId, p: provider.type, to: newName });
      return { ok: true, message: settled && !settled.success ? 'درخواست تغییر نام ثبت شد؛ ممکن است چند لحظه طول بکشد.' : `نام سرور به ${newName} تغییر کرد.` };
    }

    // FIX(web): backup toggles are DO/Linode account-level features the panel
    // exposed but the web executor did not implement.
    if (action === 'enable_backups' || action === 'disable_backups') {
      if (isAws) return { error: true, message: 'در AWS بکاپ مدیریتی وجود ندارد؛ از اسنپ‌شات EBS استفاده کنید.' };
      const want = action === 'enable_backups';
      if (isDO) {
        const res = await apiRequest(provider, `/droplets/${serverId}/actions`, 'POST', { type: action }, env);
        if (res.error) return { error: true, message: res.message };
      } else {
        const res = await apiRequest(provider, `/linode/instances/${serverId}/backups/${want?'enable':'cancel'}`, 'POST', {}, env);
        if (res.error) return { error: true, message: res.message };
      }
      await addAudit(userId, env, { a: action, id: serverId, p: provider.type });
      return { ok: true, message: want ? 'بکاپ خودکار روشن شد.' : 'بکاپ خودکار خاموش شد.' };
    }

    if (action === 'snaps') return panelSnapshots(provider,serverId,env);


    if (action === 'password_reset') {
      if (isAws) {
        return { error: true, message: 'در AWS ورود با Key Pair انجام می‌شود.' };
      } else if (!actionAdapter) {
        return { error: true, message: 'عملیات ناشناخته.' };
      } else {
        const rootPass = actionAdapter.acceptsRootPassword ? env.__provisionPassword : null;
        if (actionAdapter.acceptsRootPassword && !isValidPassword(rootPass)) return {error:true,message:'رمز جدید انتخابی لازم است.'};
        if (actionAdapter.requiresStoppedPasswordReset) {
          const detail=await getBasicDetails(provider,serverId,env);
          if(detail.error||detail.status!=='off')return {error:true,message:'برای تغییر رمز Linode باید خاموش باشد.'};
        }
        const req = actionAdapter.passwordReset(serverId, rootPass);
        const res = await apiRequest(provider, req.path, req.method, req.body, env);
        if (res.error) return { error: true, message: res.message };
        if (!actionAdapter.acceptsRootPassword) return { ok: true, message: 'رمز جدید به ایمیل اکانت DigitalOcean ارسال می‌شود.' };
        await addAudit(userId, env, { a: 'password_reset', id: serverId, p: provider.type });
        // Never echo the new secret through the Web API (see item 5).
        return { ok: true, message: 'رمز روت در Linode بازنشانی شد. رمز انتخابی شما اعمال شد.' };
      }
    }

    return { error: true, message: 'عملیات ناشناخته.' };
  } catch (err) {
    return { error: true, message: uncertainMessage };
  }
}

async function handleApiCatalog(request, env) {
  // Phase 8.1: serve the SAME live curated catalog the Bot wizard uses.
  // Static tables are emergency fallback only (flagged via source).
  const targetId = await resolveAdminId(request, env);
  const { providers } = await resolveEffectiveProviders(targetId, env);
  const catalogs = {};
  const query = new URL(request.url).searchParams;
  const selected = query.get('providerId'), region = query.get('region');
  if (region) {
    const provider = providers.find(p=>p.id===selected && p.type==='linode' && !p.tokenError);
    if (!provider) return jsonResponse({error:true,message:'حساب Linode پیدا نشد.'},400);
    const catalog = await getCatalog(provider, env);
    if (!catalog?.regions.some(r=>r.s===region)) return jsonResponse({error:true,message:'منطقهٔ نامعتبر.'},400);
    return jsonResponse({ok:true,availability:await linodeRegionalPlans(provider,region,env)});
  }
  for (const p of providers) {
    if(selected&&p.id!==selected)continue;
    if (p.tokenError || p.awsInvalid) continue;
    if (p.type !== 'do' && p.type !== 'linode' && p.type !== 'aws') continue;
    try {
      const cat = await getCatalog(p, env);
      if (!cat || !Array.isArray(cat.sizes) || (!cat.sizes.length && !cat.hourlySizes?.length)) continue;
      const dflt = p.type === 'do' ? 'DigitalOcean' : p.type === 'linode' ? 'Linode / Akamai' : 'AWS EC2';
      // AWS catalog originates from the static table (source stays 'static-table');
      // Phase 8.6 resolves exact Price List prices per size (approx:false) with the
      // static approx entry as fallback. DO/Linode are live-curated with static fallback.
      // Never invent data here.
      const source = p.type === 'aws' ? 'static-table' : (cat.fallback ? 'fallback' : 'live');
      catalogs[p.type] = {
        name: p.name || dflt,
        regions: Array.isArray(cat.regions) ? cat.regions.map(r => withCatalogLocation(p.type, r)) : [],
        sizes: cat.sizes,
        ...(cat.hourlySizes?.length ? { hourlySizes: cat.hourlySizes } : {}),
        images: Array.isArray(cat.images) ? cat.images : [],
        ...(cat.createImages ? { createImages: cat.createImages } : {}),
        ...(cat.imagesPartial ? { imagesPartial: true } : {}),
        source,
        ...(cat.fallback ? { fallback: true } : {}),
      };
    } catch (e) { console.error(`Catalog error for ${p.id}:`, e.message); }
  }
  return jsonResponse({ ok: true, catalogs });
}

async function handleApiCreateServer(request, baseEnv) {
  const env={...baseEnv};
  const body = await apiBody(request, env);
  const userId=await resolveAdminId(request,env), ps=await getProviders(userId,env);
  const p=body.providerId?ps.find(p=>p.id===body.providerId):ps.find(p=>p.type===body.providerType);
  if(!p)return jsonResponse({error:true,message:'دیتاسنتر یافت نشد.'},404);
  const key=request.headers.get('Idempotency-Key');
  if(!key||! /^[A-Za-z0-9_-]{8,64}$/.test(key))return jsonResponse({error:true,message:'شناسهٔ یکتای عملیات لازم است.'},400);
  env.__accountScope=await providerScope(p,env);env.__controlResource='create';env.__operationId=key;
  if (body.retryOf) {
    // FINDINGS row 37: member-level retry of a previous batch. Only members
    // whose failure was definitive (or never dispatched) are re-attempted; a
    // single unknown member refuses the whole retry until reviewed.
    const orig = await controlCall(env, userId, p.id, { op: 'operation', id: String(body.retryOf) });
    const members = orig.ok && orig.operation && Array.isArray(orig.operation.members) ? orig.operation.members : null;
    if (!members || !members.length) return jsonResponse({ error: true, message: 'عملیات اصلی یافت نشد.' }, 404);
    if (members.some(m => m && m.state === 'unknown')) return jsonResponse({ error: true, message: 'نتیجهٔ یکی از اعضا نامعلوم است؛ ابتدا در دیتاسنتر بررسی و سپس تلاش کنید.' }, 409);
    const retryNames = members.filter(m => m && (m.state === 'failed' || m.state === 'notDispatched')).map(m => String(m.name));
    if (!retryNames.length) return jsonResponse({ error: true, message: 'عضوی برای تلاش مجدد باقی نمانده است.' }, 400);
    env.__retryNames = retryNames;
  }
  const prior=await controlCall(env,userId,p.id,{op:'uncertainty',resource:'create'});
  if(prior.ok&&prior.uncertain)return jsonResponse({error:true,message:'نتیجهٔ ساخت قبلی نامعلوم است؛ در دیتاسنتر بررسی کنید.',effect:prior.uncertain},409);
  const claimed=await controlCall(env,userId,p.id,{op:'claim',key:'create:'+key});
  if(!claimed.ok)return jsonResponse({error:true,message:'درخواست تکراری یا قفل ایمنی در دسترس نیست.',duplicate:claimed.reason==='duplicate',previous:claimed.result||null},409);
  let out = jsonResponse({error:true,unknown:true,message:uncertainMessage},503);
  const ran=await runWithLock(userId,p.id+':create',env,async()=>{out=await handleApiCreateServerCore(request,env);});
  // Lock not acquired: nothing was sent, so the key is released and the
  // client may retry the same request safely.
  if (!ran) { await controlCall(env,userId,p.id,{op:'unclaim',key:'create:'+key}); return jsonResponse({error:true,message:'سرویس ثبت عملیات در دسترس نیست یا مشغول است.',operationId:key,operationState:'not-started',safeToRetry:true},503); }
  const data = await out.json();
  const stored = await controlCall(env,userId,p.id,{op:'operation',id:key});
  const safety = await controlCall(env,userId,p.id,{op:'uncertainty',resource:'create'});
  const dispatched = !!stored.operation?.steps?.length;
  const unknown = !stored.ok || !safety.ok || !!safety.uncertain || data.unknown || data.failed?.some(f=>f.unknown);
  const state = unknown ? 'unknown' : data.ok ? 'accepted' : 'failed';
  const checkpoint = await controlCall(env,userId,p.id,{op:'operation',id:key,value:{providerId:p.id,serverId:'create',action:'create',requested:Number(body.count)||1,state,members:env.__memberOutcomes||[]}});
  if (!checkpoint.ok) return jsonResponse({...data,ok:false,error:true,unknown:true,operationId:key,operationState:'unknown'},503);
  await controlCall(env,userId,p.id,{op:'claimdone',key:'create:'+key,result:{operationId:key,operationState:state,status:unknown?409:data.ok?202:400}});
  return jsonResponse({...data,operationId:key,operationState:state,unknown:!!unknown,safeToRetry:!unknown&&!dispatched,...(unknown?{ok:false,error:true}:{}),...(data.ok&&!unknown?{message:'ساخت پذیرفته شد؛ آماده‌بودن سرورها هنوز تأیید نشده است.'}:{})},unknown?409:data.ok?202:out.status);
}
async function handleApiCreateServerCore(request, env) {
  const targetId = await resolveAdminId(request, env);
  const { adminId, providers } = await resolveEffectiveProviders(targetId, env);

  const body = await apiBody(request, env);

  const { providerType, providerId, name, region, size, image, password, sshPublicKey, ipv6, monitoring, backups, count } = body;
  if (!providerType || !name || !region || !size || !image) {
    return jsonResponse({ error: true, message: 'تمام فیلدهای الزامی (دیتاسنتر، نام، ریجن، سایز، سیستم‌عامل) را پر کنید.' }, 400);
  }
  let validSshKey = null;
  if (sshPublicKey != null && String(sshPublicKey).trim() !== '') {
    validSshKey = String(sshPublicKey).trim();
    if (!isValidSshPublicKey(validSshKey) || !await sshFingerprint(validSshKey)) {
      return jsonResponse({ error: true, message: 'کلید عمومی SSH نامعتبر است (قالب استاندارد OpenSSH مانند ssh-ed25519 یا ssh-rsa لازم است).' }, 400);
    }
  }

  // Provider selection is deterministic: an explicit providerId must match
  // exactly (and agree with providerType); otherwise the first healthy
  // provider of the requested type is used. Never an arbitrary fallback.
  let p = null;
  if (providerId != null && String(providerId) !== '') {
    if (!isValidCbProviderId(providerId)) {
      return jsonResponse({ error: true, message: 'دیتاسنتر مربوطه یافت نشد.' }, 404);
    }
    p = providers.find(x => x.id === providerId && !x.tokenError && !x.awsInvalid);
    if (!p) {
      return jsonResponse({ error: true, message: 'دیتاسنتر مربوطه یافت نشد.' }, 404);
    }
    if (p.type !== providerType) {
      return jsonResponse({ error: true, message: 'نوع دیتاسنتر با شناسه‌ی درخواستی هم‌خوان نیست.' }, 400);
    }
  } else {
    p = providers.find(x => x.type === providerType && !x.tokenError && !x.awsInvalid);
    if (!p) {
      return jsonResponse({ error: true, message: `دیتاسنتر معتبر برای نوع ${providerType} یافت نشد.` }, 400);
    }
  }

  // Fail closed for providers without a create adapter (e.g. AWS, whose
  // provisioning path is the bot wizard + executeAwsCreate).
  const adapter = createAdapterFor(p.type);
  if (!adapter || !capabilities(p.type)?.webCreate) {
    return jsonResponse({ error: true, message: `ایجاد سرور برای دیتاسنتر ${p.type} از وب‌پنل پشتیبانی نمی‌شود.` }, 400);
  }
  // Phase 8.2: authoritative validation against the SAME live curated catalog
  // the Bot wizard uses (provider → region → plan → image → arch). Rejected
  // BEFORE any provider mutation I/O; stale hardcoded locations can never
  // provision. Static tables survive only inside getCatalog's fallback path.
  const vName = String(name).trim();
  const vRegion = String(region).trim();
  const vSize = String(size).trim();
  const vImage = String(image).trim();
  if (!isValidServerNameFor(p.type, p.type === 'do' ? vName.toLowerCase() : vName)) {
    return jsonResponse({ error: true, message: 'نام سرور نامعتبر است.' }, 400);
  }
  // Local-only checks first (zero I/O): password policy needs no catalog data.
  let provisionSecret = null;
  if (password != null && String(password).trim() !== '') {
    provisionSecret = String(password).trim();
    if (!isValidPassword(provisionSecret)) {
      return jsonResponse({ error: true, message: 'رمز نامعتبر است (۱۲ تا ۶۴ کاراکتر، حداقل یک حرف و یک عدد).' }, 400);
    }
  } else {
    return jsonResponse({error:true,message:'رمز امن را در پنل تولید و ذخیره کنید؛ برای ساخت وب رمز انتخابی لازم است.'},400);
  }
  if([vRegion,vSize,vImage].some(v=>!v || v.length>128 || /[\s\x00-\x1f]/.test(v)))return jsonResponse({error:true,message:'قالب انتخاب نامعتبر است.'},400);
  const webCat = await getCatalog(p, env);
  const chk = validateCatalogSelection(webCat, { region: vRegion, size: vSize, image: vImage });
  if (!chk.ok) return jsonResponse({ error: true, message: chk.message }, 400);
  if (p.type === 'linode') {
    const availability = await linodeRegionalPlans(p, vRegion, env);
    if (availability?.unavailable.includes(vSize)) return jsonResponse({error:true,message:'این پلن در منطقهٔ انتخابی Linode موجود نیست.'},400);
  }
  if(count!=null&&!isValidCount(count))return jsonResponse({error:true,message:'تعداد نامعتبر است.'},400);
  const numCount = normalizeCount(count) || 1;
  // FINDINGS row 37: a retry request provisions exactly the members the
  // original operation could not finish (validated upstream from its receipt).
  const names = env.__retryNames || expandBatchNames(p.type, vName, numCount);

  // Create serialization (Phase 4 §4): concurrent same-provider creates
  // serialize so duplicate-name checks cannot both pass at once. Fail closed
  // when the lock is held (KV staleness bounds the wait via LOCK_STALE_MS).
  if(!await mutationGuard(adminId,p,'create',env))return jsonResponse({error:true,message:'اجارهٔ اتمیک ساخت معتبر نیست.'},409);
  try {
    const guard=await checkAccountNames(p,names,env);
    if(!guard.ok)return jsonResponse({error:true,message:guard.message},guard.unavailable?503:409);
    let createdList = [];
    const failedList=[];
    let notification={delivered:false};

    // The provider adapter owns the request shape, batch semantics, reconcile
    // and error wording; this function keeps orchestration (validation, lock,
    // notification, response contract) so behavior is unchanged.
    const result = await adapter.provision({
      provider: p,
      names,
      region: vRegion,
      size: vSize,
      image: vImage,
      record: { region, size },
      secret: provisionSecret,
      sshKey: validSshKey,
      ipv6,
      monitoring,
      backups,
      request: (path, method, body) => apiRequest(p, path, method, body, env),
      describe: id => getBasicDetails(p, String(id), env),
      audit: entry => addAudit(adminId, env, entry),
      regionConflict: () => linodeRegionConflict(p, vSize, vRegion, webCat, env),
      conflictShortText: linodeConflictShortText
    });
    if (result.abort) return jsonResponse({ error: true, unknown: !!result.abort.unknown, message: result.abort.message }, 400);
    createdList = result.created;
    failedList.push(...result.failed);
    // Per-member outcomes ride on the operation receipt so a later retry can
    // prove which members are safe to re-attempt (never an unknown one).
    env.__memberOutcomes = [
      ...createdList.map(c => ({ name: String(c.name), state: 'created' })),
      ...failedList.map(f => ({ name: String(f.name), state: f.unknown ? 'unknown' : f.notDispatched ? 'notDispatched' : 'failed' })),
    ];

    if (createdList.length > 0) {
      const tgLines = [
        `🚀 <b>${createdList.length > 1 ? `${createdList.length} سرور جدید` : 'سرور جدید'} از طریق پنل وب ایجاد شد!</b>`,
        `━━━━━━━━━━━━━━━`,
        `🌐 <b>دیتاسنتر:</b> ${p.type.toUpperCase()} (${escapeHtml(p.name)})`,
        `📍 <b>ریجن:</b> <code>${escapeHtml(region)}</code>`,
        `🧩 <b>پلن/سایز:</b> <code>${escapeHtml(size)}</code>`,
        `🌐 <b>شبکه IPv6:</b> ${ipv6 !== false ? '✅ فعال' : '❌ غیرفعال'}`,
        `💾 <b>پشتیبان‌گیری:</b> ${backups === true ? '✅ فعال' : '❌ غیرفعال'}`,
        '🔑 <b>رمز root:</b> همان رمز انتخابی شما در پنل تنظیم شد.',
        `━━━━━━━━━━━━━━━`,
        `📋 <b>سرورهای راه‌اندازی‌شده:</b>`
      ];
      for (const s of createdList) {
        tgLines.push(`• <b>${escapeHtml(s.name)}</b> (ID: <code>${s.id}</code>) — IP: <code>${s.ip || 'در حال آماده‌سازی'}</code>`);
      }
      try {
        await sendTelegramMessage(adminId, tgLines.join('\n'), env);
        notification={delivered:true};
      } catch (e) {
        notification={delivered:false,message:'سرور ایجاد شد ولی تحویل اعلان تأیید نشد.'};
        console.warn('Telegram notify error:', e.message);
      }

      // The provisioned secret is never serialized into API responses.
      // Phase 8.2: the selected datacenter is disclosed, never silent.
      return jsonResponse({
        ok: true,
        message: `${createdList.length} سرور با موفقیت ایجاد شد!`,
        count: createdList.length, requested:numCount, partial:createdList.length!==numCount, failed:failedList, notification,
        retryable: failedList.filter(f => !f.unknown).map(f => String(f.name)),
        providerId: p.id,
        providerName: p.name || p.type.toUpperCase(),
        servers: createdList,
        server: createdList[0]
      }, 200);
    }

    return jsonResponse({error:true,message:'هیچ سروری ایجاد نشد.',requested:numCount,count:0,partial:true,failed:failedList,notification},500);
  } catch (err) {
    return jsonResponse({ error: true, message: uncertainMessage }, 500);
  }
}

async function handleApiBotMessage(request, env) {
  const targetId = await resolveAdminId(request, env);
  const adminId = targetId || getAdminIds(env)[0];
  if (!adminId) return jsonResponse({ error: true, message: 'شناسه ادمین در ورکر یافت نشد.' }, 400);

  const body = await apiBody(request, env);

  const msg = (body.message || '').trim();
  if (!msg) return jsonResponse({ error: true, message: 'پیام یا دستور نمی‌تواند خالی باشد.' }, 400);

  const text = `📬 <b>پیام مدیریت از پنل تحت وب (Web NOC)</b>\n━━━━━━━━━━━━━━━\n` +
    `👤 <b>فرستنده:</b> <code>${adminId}</code>\n` +
    `💬 <b>محتوا:</b>\n${escapeHtml(msg)}\n\n` +
    `⏰ <code>${new Date().toLocaleTimeString('fa-IR')} (${new Date().toISOString()})</code>`;

  try {
    await sendTelegramMessage(adminId, text, env);
    await addAudit(adminId, env, { a: 'bot_message', id: 'NOC-WEB', p: 'telegram', msg: msg });
    return jsonResponse({ ok: true, message: 'پیام به مدیر تلگرام تحویل شد؛ فرمان ربات اجرا نشده است.' }, 200);
  } catch (e) {
    return jsonResponse({ error: true, message: 'خطا در ارسال به تلگرام: ' + e.message }, 500);
  }
}


async function handleApiAlert(request, env) {
  const targetId = await resolveAdminId(request, env);
  const adminId = targetId || getAdminIds(env)[0];
  if (!adminId) return jsonResponse({ error: true, message: 'ADMIN_ID روی ورکر تنظیم نشده است.' }, 400);

  const body = await apiBody(request, env);
  const customMsg = body.message || 'هشدار تستی از پنل وب مدیریت سرورها';

  const text = `🔔 <b>هشدار تستی پنل وب مدیریت دیتاسنتر</b>\n━━━━━━━━━━━━━━━\n` +
    `👤 <b>مدیر سیستم:</b> <code>${adminId}</code>\n` +
    `💬 <b>پیام:</b> ${escapeHtml(customMsg)}\n` +
    `⏰ <b>زمان ارسال:</b> <code>${new Date().toISOString()}</code>\n` +
    `🌐 ارتباط ورکر کلادفلر و وب‌پنل با ربات تلگرام <b>۱۰۰٪ فعال و متصل</b> است. ✅`;

  try {
    await sendTelegramMessage(adminId, text, env);
    await addAudit(adminId, env, { a: 'test_alert', id: 'NOC-WEB', p: 'all', msg: customMsg });
    return jsonResponse({ ok: true, message: 'پیام هشدار تستی به تلگرام شما ارسال شد.' }, 200);
  } catch (err) {
    return jsonResponse({ error: true, message: 'ارسال پیام تلگرام تأیید نشد.' }, 500);
  }
}

async function handleApiAudit(request, env) {
  const userId=await resolveAdminId(request,env);
  const r=await loadAudit(userId,env);
  return jsonResponse(r.ok?{ok:true,audit:r.audit}:{error:true,message:'تاریخچه در دسترس نیست.'},r.ok?200:503);
}

// ---------- ترجیحات ظاهری پنل ----------
// نمایش فشرده/عادی و نماهای ذخیره‌شدهٔ فیلتر. هیچ اثری روی دیتاسنتر ندارند،
// پس viewer هم اجازهٔ ذخیره دارد؛ کلید به نقش و شناسهٔ اصلی نشست محدود است تا
// نماهای viewer روی نماهای مدیر نیفتد و نشست‌های جدا پشت یکدیگر را نبینند.
const PANEL_PREFS_VERSION = 1;
const PANEL_PREFS_MAX_VIEWS = 8;
const PANEL_PREFS_FILTERS = ['all', 'do', 'aws', 'linode'];
function panelPrefsKey(principal) {
  return `panel_prefs_v${PANEL_PREFS_VERSION}:${principal.role}:${principal.userId}`;
}
function normalizePanelPrefs(input) {
  const density = input?.density === 'compact' ? 'compact' : 'comfortable';
  const views = [];
  for (const view of Array.isArray(input?.views) ? input.views : []) {
    if (views.length >= PANEL_PREFS_MAX_VIEWS) break;
    if (!view || typeof view !== 'object') continue;
    const id = typeof view.id === 'string' ? view.id : '';
    const name = typeof view.name === 'string' ? view.name.trim() : '';
    if (!/^[A-Za-z0-9_-]{6,40}$/.test(id) || !name || name.length > 32 || /[\x00-\x1f]/.test(name)) continue;
    if (views.some(v => v.id === id || v.name === name)) continue;
    views.push({
      id,
      name,
      filter: PANEL_PREFS_FILTERS.includes(view.filter) ? view.filter : 'all',
      query: typeof view.query === 'string' && view.query.length <= 64 ? view.query : '',
      view: view.view === 'cards' ? 'cards' : 'table',
      ...savedFleetFilters(view)
    });
  }
  return { density, views };
}
async function loadLegacyPanelPrefs(principal, env) {
  const kv = getKv(env);
  if (!kv) return null;
  let raw;
  try { raw = await kv.get(panelPrefsKey(principal)); } catch { return null; }
  if (!raw) return { prefs: normalizePanelPrefs(null), updatedAt: null };
  try {
    const stored = JSON.parse(raw);
    return { prefs: normalizePanelPrefs(stored), updatedAt: typeof stored?.updatedAt === 'string' ? stored.updatedAt : null };
  } catch {
    // A corrupt record must degrade to defaults, never to a 500 or a guess.
    return { prefs: normalizePanelPrefs(null), updatedAt: null };
  }
}
async function handleApiPrefs(request, env, reset = false) {
  const principal = env[API_PRINCIPAL];
  if (!principal) return jsonResponse({ error: true, message: 'ابتدا وارد حساب شوید.' }, 401);
  const body = env[API_BODY] || {};
  if (body.revision !== undefined && !/^(?:0|[a-f0-9-]{36})$/.test(body.revision)) {
    return jsonResponse({ error:true, message:'نسخهٔ ترجیحات نامعتبر است.' }, 400);
  }
  let views;
  if (body.views !== undefined) {
    try { views = JSON.parse(body.views); } catch { return jsonResponse({ error: true, message: 'ساختار نماها JSON معتبر نیست.' }, 400); }
    if (!Array.isArray(views)) return jsonResponse({ error: true, message: 'نماها باید آرایه باشند.' }, 400);
  }
  const transact = payload => controlCall(env, principal.userId, 'preferences:'+principal.role, { op:'panel-prefs', ...payload });
  const unavailable = () => jsonResponse({ error:true, message:'دسترسی به ترجیحات در حافظهٔ Worker ممکن نشد.' }, 503);
  const current = await transact({ action:'read' });
  if (!current.ok) return unavailable();
  // The legacy KV value is kept intact for rollback. An explicit reset in the
  // Durable Object is itself a record, so it cannot resurrect old KV views.
  const legacy = current.record ? null : await loadLegacyPanelPrefs(principal, env);
  if (!current.record && !legacy) return unavailable();
  const record = current.record ?? { ...legacy, revision:'0' };
  if (request.method === 'GET') return jsonResponse({ ok:true, ...record }, 200);
  const canonical = normalizePanelPrefs({ density:body.density, views });
  const patch = {};
  if (body.periodLimit !== undefined) {
    if (!validPeriodLimit(body.periodLimit)) return jsonResponse({error:true,code:'INVALID_LIMIT',message:'سقف مقایسه نامعتبر است.'},400);
    patch.periodLimit = body.periodLimit;
  }
  if (body.density !== undefined) patch.density = canonical.density;
  if (views !== undefined) patch.views = canonical.views;
  const result = await transact({ action:reset ? 'reset' : 'save', revision:body.revision, patch, legacy:legacy?.prefs });
  if (result.reason === 'revision-conflict') {
    return jsonResponse({error:true,code:'PREFERENCES_CONFLICT',message:'ترجیحات در نشست دیگری تغییر کرده‌اند. دوباره آن‌ها را بخوانید.'},409);
  }
  if (!result.ok || !result.record) return unavailable();
  return jsonResponse({ ok:true, ...result.record }, 200);
}

/** @param {{id?: string,state?: string,panelRead?: Record<string,boolean>,reconciliation?: any,restoredWorkflow?: {pending:boolean},dispatchedAt?: string,ts?: string,[key:string]: unknown}} operation @param {string} role */
function webOperationReceipt(operation,role) {
  const {panelRead,reconciliation,restoredWorkflow,...receipt}=operation;
  return {...receipt,read:panelRead?.[role]===true,reconciliation:reconciliation?{
    ...reconciliation,reviewReady:!restoredWorkflow?.pending && hasReceiptReviewEvidence(reconciliation)
  }:reconciliation};
}

async function collectOperationReceipts(userId,providers,env,role,limit,filters={}) {
  const operations=[];
  const seenScopes=new Set();
  let unavailable=0, failed=0;
  for(const provider of providers){
    const scope=await providerScope(provider,env);
    if(!scope){unavailable++;continue;}
    if(seenScopes.has(scope))continue;
    seenScopes.add(scope);
    const result=await controlCall({...env,__accountScope:scope},userId,provider.id,{op:'operations',limit,...filters});
    if(!result.ok||!Array.isArray(result.operations)){unavailable++;failed++;continue;}
    for(const operation of result.operations){
      operations.push({...webOperationReceipt(operation,role),providerId:operation.providerId||provider.id});
    }
  }
  operations.sort((left,right)=>String(right.dispatchedAt||right.ts||'').localeCompare(String(left.dispatchedAt||left.ts||'')));
  return {operations:operations.slice(0,limit),unavailable,failed};
}

async function inspectOperationReceipt(userId,provider,id,env) {
  const scope=await providerScope(provider,env);
  if(!scope)return {ok:false,reason:'identity-unavailable'};
  const scoped={...env,__accountScope:scope};
  const result=await controlCall(scoped,userId,provider.id,{op:'operation',id});
  const operation=result.operation;
  if(!result.ok||!operation)return result;
  if(operation.providerId&&operation.providerId!==provider.id)return {ok:true,operation:null};
  if(!['accepted','unknown'].includes(operation.state))return result;
  const evidence=await reconcileOperationReceipt(provider,operation,scoped);
  if(!evidence)return result;
  const updated=await controlCall(scoped,userId,provider.id,{
    op:'reconcile',id,outcome:evidence.outcome,evidence:evidence.evidence,steps:evidence.steps
  });
  if(!updated.ok)return {...updated,message:'ثبت نتیجهٔ استعلام ممکن نشد.'};
  return updated;
}

async function reconcileOperationReceipt(provider, rec, env) {
  if (!provider || !rec || typeof rec !== 'object') return null;
  const steps = Array.isArray(rec.steps) ? rec.steps.map(s => ({ ...s })) : [];
  const step = steps.at(-1);
  const receipt = rec.receipt || step?.receipt || null;
  const action = rec.action || step?.action || '';
  const serverId = String(rec.serverId || step?.target || '');
  const applyStep = state => steps.length ? steps.map((s, i) => i === steps.length - 1 ? { ...s, state } : s) : steps;
  try {
    if (receipt?.kind === 'do-action' && receipt.id && provider.type === 'do') {
      const endpoint = serverId && serverId !== 'account' && serverId !== 'create' && /^[0-9]+$/.test(serverId)
        ? `/droplets/${serverId}/actions/${receipt.id}`
        : `/actions/${receipt.id}`;
      const res = await apiRequest(provider, endpoint, 'GET', null, env, null, { retry: false });
      const act = res?.action;
      if (!res?.error && act && String(act.id) === String(receipt.id)) {
        if (act.status === 'completed') return { outcome: 'succeeded', steps: applyStep('succeeded'), evidence: { kind: 'do-action', actionId: act.id, status: act.status, type: act.type || null, completedAt: act.completed_at || null } };
        if (act.status === 'errored') return { outcome: 'failed', steps: applyStep('failed'), evidence: { kind: 'do-action', actionId: act.id, status: act.status, type: act.type || null } };
        if (act.status === 'in-progress') return { outcome: 'pending', steps, evidence: { kind: 'do-action', actionId: act.id, status: act.status, type: act.type || null } };
      }
      return { outcome: 'unknown', steps, evidence: { kind: 'do-action', actionId: receipt.id, reason: res?.error ? 'probe-error' : 'unrecognized-status' } };
    }
    if ((action === 'create' || serverId === 'create') && (provider.type === 'do' || provider.type === 'linode')) {
      const ids = [];
      for (const s of steps) for (const id of s.receipt?.ids || []) if (id != null && !ids.includes(String(id))) ids.push(String(id));
      for (const id of receipt?.ids || []) if (id != null && !ids.includes(String(id))) ids.push(String(id));
      const requested = Number(rec.requested) || Math.max(1, steps.length, ids.length);
      if (!ids.length || ids.length < requested || steps.some(s => s.state === 'failed' || s.state === 'unknown')) {
        return { outcome: 'unknown', steps, evidence: { kind: 'create-resources', provider: provider.type, requested, verifiedIds: ids, reason: !ids.length ? 'no-resource-ids' : 'incomplete-batch' } };
      }
      const states = [];
      for (const id of ids) {
        const endpoint = provider.type === 'do' ? `/droplets/${id}` : `/linode/instances/${id}`;
        const res = await apiRequest(provider, endpoint, 'GET', null, env, null, { retry: false });
        const raw = provider.type === 'do' ? res?.droplet : res;
        if (res?.error || !raw || String(raw.id) !== id) return { outcome: 'unknown', steps, evidence: { kind: 'create-resources', provider: provider.type, id, reason: res?.status === 404 ? 'not-found' : 'probe-error' } };
        states.push({ id, status: String(raw.status || '') });
      }
      const ready = states.every(x => provider.type === 'do' ? x.status === 'active' : x.status === 'running');
      const failed = states.some(x => ['errored', 'failed', 'archive'].includes(x.status));
      const nextSteps = steps.map(s => {
        const sids = (s.receipt?.ids || []).map(String);
        if (!sids.length) return s;
        const allReady = sids.every(id => states.find(x => x.id === id && (provider.type === 'do' ? x.status === 'active' : x.status === 'running')));
        return allReady && s.state === 'accepted' ? { ...s, state: 'succeeded' } : s;
      });
      return { outcome: ready ? 'succeeded' : failed ? 'failed' : 'pending', steps: nextSteps, evidence: { kind: 'create-resources', provider: provider.type, resources: states } };
    }
    if (action === 'destroy' && serverId && serverId !== 'create') {
      if (provider.type === 'aws') {
        const r = await awsDescribeInstance(provider, env, serverId);
        if (r.status === 404 || (!r.error && r.instance?.state === 'terminated')) return { outcome: 'succeeded', steps: applyStep('succeeded'), evidence: { kind: 'aws-instance', instanceId: serverId, state: r.status === 404 ? 'not-found' : r.instance.state } };
        if (!r.error && r.instance) return { outcome: r.instance.state === 'shutting-down' ? 'pending' : 'unknown', steps, evidence: { kind: 'aws-instance', instanceId: serverId, state: r.instance.state } };
        return { outcome: 'unknown', steps, evidence: { kind: 'aws-instance', instanceId: serverId, reason: 'probe-error' } };
      }
      const endpoint = provider.type === 'do' ? `/droplets/${serverId}` : `/linode/instances/${serverId}`;
      const res = await apiRequest(provider, endpoint, 'GET', null, env, null, { retry: false });
      if (res?.error && res.status === 404) return { outcome: 'succeeded', steps: applyStep('succeeded'), evidence: { kind: 'resource-absent', provider: provider.type, serverId, status: 404 } };
      const raw = provider.type === 'do' ? res?.droplet : res;
      if (!res?.error && raw?.id) return { outcome: ['deleting', 'shutting_down', 'archive'].includes(String(raw.status)) ? 'pending' : 'unknown', steps, evidence: { kind: 'resource-state', provider: provider.type, serverId, status: raw.status } };
      return { outcome: 'unknown', steps, evidence: { kind: 'resource-state', provider: provider.type, serverId, reason: 'probe-error' } };
    }
    if ((receipt?.kind === 'aws-snapshots' || (receipt?.kind === 'aws-query' && (receipt.action === 'CreateSnapshots' || receipt.action === 'CreateSnapshot')) || (action === 'snapshot' && provider.type === 'aws')) && Array.isArray(receipt?.ids) && receipt.ids.length) {
      const params = { 'OwnerIds.1': 'self' };
      receipt.ids.slice(0, 20).forEach((id, i) => { params[`SnapshotId.${i + 1}`] = id; });
      const sn = await ec2Query(provider, env, 'DescribeSnapshots', params, false);
      if (sn.error) return { outcome: 'unknown', steps, evidence: { kind: 'aws-snapshots', ids: receipt.ids, reason: 'probe-error' } };
      const list = parseSnapshotsXml(sn.xml);
      if (list.length < receipt.ids.length) return { outcome: 'unknown', steps, evidence: { kind: 'aws-snapshots', ids: receipt.ids, found: list.length, reason: 'missing-snapshot' } };
      const states = list.map(s => ({ id: s.id, state: s.state }));
      if (states.every(s => s.state === 'completed')) return { outcome: 'succeeded', steps: applyStep('succeeded'), evidence: { kind: 'aws-snapshots', snapshots: states } };
      if (states.some(s => s.state === 'error')) return { outcome: 'failed', steps: applyStep('failed'), evidence: { kind: 'aws-snapshots', snapshots: states } };
      return { outcome: 'pending', steps, evidence: { kind: 'aws-snapshots', snapshots: states } };
    }
    if (provider.type === 'aws' && serverId && serverId !== 'create') {
      const r = await awsDescribeInstance(provider, env, serverId);
      if (r.error || !r.instance) return { outcome: 'unknown', steps, evidence: { kind: 'aws-instance', instanceId: serverId, reason: 'probe-error' } };
      const inst = r.instance, st = String(inst.state || '').toLowerCase();
      if (action === 'shutdown' || receipt?.action === 'StopInstances') {
        if (st === 'stopped') return { outcome: 'succeeded', steps: applyStep('succeeded'), evidence: { kind: 'aws-instance', instanceId: serverId, state: st } };
        if (st === 'stopping') return { outcome: 'pending', steps, evidence: { kind: 'aws-instance', instanceId: serverId, state: st } };
      } else if (action === 'poweron' || receipt?.action === 'StartInstances') {
        if (st === 'running') return { outcome: 'succeeded', steps: applyStep('succeeded'), evidence: { kind: 'aws-instance', instanceId: serverId, state: st } };
        if (st === 'pending') return { outcome: 'pending', steps, evidence: { kind: 'aws-instance', instanceId: serverId, state: st } };
      } else if ((action === 'resize' || receipt?.action === 'ModifyInstanceAttribute') && rec.param) {
        if (inst.instanceType === rec.param) return { outcome: 'succeeded', steps: applyStep('succeeded'), evidence: { kind: 'aws-instance', instanceId: serverId, instanceType: inst.instanceType, state: st } };
      } else if ((action === 'rename' || receipt?.action === 'CreateTags') && rec.param) {
        if (inst.name === rec.param) return { outcome: 'succeeded', steps: applyStep('succeeded'), evidence: { kind: 'aws-instance', instanceId: serverId, name: inst.name } };
      }
      return { outcome: 'unknown', steps, evidence: { kind: 'aws-instance', instanceId: serverId, state: st, reason: 'no-definitive-completion-proof' } };
    }
    if (provider.type === 'linode' && serverId && serverId !== 'create') {
      if (action === 'snapshot' || /\/backups$/.test(String(step?.action || ''))) {
        const res = await apiRequest(provider, `/linode/instances/${serverId}/backups`, 'GET', null, env, null, { retry: false });
        if (res?.error) return { outcome: 'unknown', steps, evidence: { kind: 'linode-backups', serverId, reason: 'probe-error' } };
        const items = [...(Array.isArray(res.automatic) ? res.automatic : []), res.snapshot?.current, res.snapshot?.in_progress].filter(Boolean);
        const snapId = receipt?.ids?.[0];
        const match = snapId != null ? items.find(b => String(b.id) === String(snapId)) : items.find(b => rec.param && b.label === rec.param);
        if (match) {
          if (['successful', 'completed'].includes(match.status)) return { outcome: 'succeeded', steps: applyStep('succeeded'), evidence: { kind: 'linode-backup', serverId, backupId: match.id, status: match.status } };
          if (['failed', 'errored'].includes(match.status)) return { outcome: 'failed', steps: applyStep('failed'), evidence: { kind: 'linode-backup', serverId, backupId: match.id, status: match.status } };
          return { outcome: 'pending', steps, evidence: { kind: 'linode-backup', serverId, backupId: match.id, status: match.status } };
        }
        return { outcome: 'unknown', steps, evidence: { kind: 'linode-backup', serverId, reason: 'backup-not-found' } };
      }
      const res = await apiRequest(provider, `/linode/instances/${serverId}`, 'GET', null, env, null, { retry: false });
      if (res?.error || String(res?.id) !== serverId) return { outcome: 'unknown', steps, evidence: { kind: 'linode-instance', serverId, reason: 'probe-error' } };
      const st = String(res.status || '').toLowerCase();
      if (action === 'shutdown' || /\/shutdown$/.test(String(step?.action || ''))) {
        if (st === 'offline') return { outcome: 'succeeded', steps: applyStep('succeeded'), evidence: { kind: 'linode-instance', serverId, status: st } };
        if (st === 'shutting_down') return { outcome: 'pending', steps, evidence: { kind: 'linode-instance', serverId, status: st } };
      } else if (action === 'poweron' || /\/boot$/.test(String(step?.action || ''))) {
        if (st === 'running') return { outcome: 'succeeded', steps: applyStep('succeeded'), evidence: { kind: 'linode-instance', serverId, status: st } };
        if (st === 'booting') return { outcome: 'pending', steps, evidence: { kind: 'linode-instance', serverId, status: st } };
      } else if (action === 'reboot' || /\/reboot$/.test(String(step?.action || ''))) {
        if (st === 'rebooting') return { outcome: 'pending', steps, evidence: { kind: 'linode-instance', serverId, status: st } };
        if (st === 'running') return { outcome: 'succeeded', steps: applyStep('succeeded'), evidence: { kind: 'linode-instance', serverId, status: st } };
      } else if ((action === 'resize' || /\/resize$/.test(String(step?.action || ''))) && rec.param) {
        if (st === 'resizing') return { outcome: 'pending', steps, evidence: { kind: 'linode-instance', serverId, status: st, type: res.type } };
        if (res.type === rec.param && ['running', 'offline'].includes(st)) return { outcome: 'succeeded', steps: applyStep('succeeded'), evidence: { kind: 'linode-instance', serverId, status: st, type: res.type } };
      } else if ((action === 'rebuild' || /\/rebuild$/.test(String(step?.action || ''))) && rec.param) {
        if (st === 'rebuilding') return { outcome: 'pending', steps, evidence: { kind: 'linode-instance', serverId, status: st, image: res.image } };
        if (res.image === rec.param && ['running', 'offline'].includes(st)) return { outcome: 'succeeded', steps: applyStep('succeeded'), evidence: { kind: 'linode-instance', serverId, status: st, image: res.image } };
      } else if ((action === 'rename') && rec.param) {
        if (res.label === rec.param) return { outcome: 'succeeded', steps: applyStep('succeeded'), evidence: { kind: 'linode-instance', serverId, label: res.label } };
      } else if (action === 'enable_backups' || action === 'disable_backups' || /\/backups\/(enable|cancel)$/.test(String(step?.action || ''))) {
        const want = action === 'enable_backups' || String(step?.action || '').endsWith('/enable');
        if (Boolean(res.backups?.enabled) === want) return { outcome: 'succeeded', steps: applyStep('succeeded'), evidence: { kind: 'linode-instance', serverId, backupsEnabled: !!res.backups?.enabled } };
      }
      return { outcome: 'unknown', steps, evidence: { kind: 'linode-instance', serverId, status: st, reason: 'no-definitive-completion-proof' } };
    }
    if (provider.type === 'do' && /^[0-9]+$/.test(serverId)) {
      const res = await apiRequest(provider, `/droplets/${serverId}`, 'GET', null, env, null, { retry: false });
      const droplet=res?.droplet;
      if(res?.error||String(droplet?.id)!==serverId)return {outcome:'unknown',steps,evidence:{kind:'do-droplet',serverId,reason:'probe-error'}};
      if(action==='rename'&&rec.param&&droplet.name===rec.param){
        return {outcome:'succeeded',steps:applyStep('succeeded'),evidence:{kind:'do-droplet',serverId,name:droplet.name}};
      }
      return {outcome:'unknown',steps,evidence:{kind:'do-droplet',serverId,status:droplet.status,reason:'no-definitive-completion-proof'}};
    }
    return { outcome: 'unknown', steps, evidence: { reason: 'unreconcilable-action' } };
  } catch {
    return { outcome: 'unknown', steps, evidence: { reason: 'reconcile-exception' } };
  }
}
// Destructive web verbs: idempotency-key eligible AND resource-locked.
// Read-only verbs never appear here; anything unlisted is rejected downstream.
const DESTRUCTIVE_WEB_ACTIONS = new Set(['restore','destroy', 'resize', 'rebuild', 'snapshot', 'password_reset', 'reboot', 'shutdown', 'poweron', 'enable_backups', 'disable_backups', 'rename']);
async function handleApiAction(request, baseEnv) {
  const env={...baseEnv}, userId=await resolveAdminId(request,env);
  const b = await apiBody(request, env);
  return dispatchPanelAction(userId,b,request.headers.get('Idempotency-Key'),env);
}

async function dispatchPanelAction(userId,b,key,env,timedScope=null){
  const {providerId,serverId,action,param}=b;
  env.__provisionPassword=b.password;
  const ps=await getProviders(userId,env),p=ps.find(x=>x.id===providerId);
  if(!p)return jsonResponse({error:true,message:'دیتاسنتر یافت نشد.'},404);
  if(action==='restore'&&(env.PANEL_LINODE_RESTORE!=='1'||p.type!=='linode'||!b.confirmName||!/^([1-9]\d*)$/.test(param)))return jsonResponse({error:true},400);
  if(!actionTargetAllowed(p.type,action,serverId))return jsonResponse({error:true,message:'شناسه یا اقدام برای این دیتاسنتر معتبر نیست.'},400);
  if(!DESTRUCTIVE_WEB_ACTIONS.has(action))return jsonResponse(await executeDirectAction(userId,p,action,serverId,param,env));
  if(!key || !/^[A-Za-z0-9_-]{8,64}$/.test(key))return jsonResponse({error:true,message:'شناسهٔ یکتای عملیات لازم است.'},400);
  if(['destroy','rebuild','restore'].includes(action)){
    const d=await getBasicDetails(p,serverId,env);
    if(d.error || !d.name || b.confirmName!==d.name)return jsonResponse({error:true,message:'نام دقیق فعلی سرور را وارد کنید.'},400);
  }
  env.__accountScope=await providerScope(p,env);env.__controlResource=String(serverId);env.__operationId=key;
  if(timedScope&&timedScope!==env.__accountScope)return jsonResponse({ok:false},409);
  async function actionRetryProof(operationState) {
    if (!env.__accountScope) return false;
    const proof = await controlCall(env, userId, p.id, {op:'action-rejection', operationState});
    return proof.ok === true && proof.safeToRetry === true;
  }
  const preflight=await getBasicDetails(p,serverId,env);
  if(preflight.error || !['active','off'].includes(preflight.status)){
    const operationState='not-started';
    const message=preflight.error?preflight.message:'منبع در وضعیت انتقالی است؛ پس از تثبیت دوباره تلاش کنید.';
    return jsonResponse({error:true,message,operationId:key,operationState,safeToRetry:await actionRetryProof(operationState)},preflight.error?400:409);
  }
  if(action==='restore'&&(String(preflight.id)!==serverId||preflight.status!=='off'||preflight.name!==b.confirmName))return jsonResponse({error:true},409);
  if(timedScope&&(String(preflight.id)!==String(serverId)||preflight.status!==(action==='poweron'?'off':'active')))return jsonResponse({ok:false},409);
  const st=await controlCall(env,userId,p.id,{op:'uncertainty'});
  if(st.ok&&st.uncertain)return jsonResponse({error:true,message:'نتیجهٔ قبلی نامعلوم است؛ ابتدا در دیتاسنتر بررسی و با /ack تأیید کنید.',effect:st.uncertain},409);
  const claimed=await controlCall(env,userId,p.id,{op:'claim',key:'action:'+key});
  if(!claimed.ok)return jsonResponse({error:true,message:'درخواست تکراری یا Control Plane در دسترس نیست؛ وضعیت را بررسی کنید.',duplicate:claimed.reason==='duplicate',previous:claimed.result||null},409);
  /** @type {{ok?:boolean,error?:boolean,unknown?:boolean,timeout?:boolean,message?:string,operationId?:string,operationState?:string,safeToRetry?:boolean}} */
  let result={error:true,message:'نتیجهٔ عملیات دریافت نشد.'};
  const ran=await runWithLock(userId,p.id+':'+serverId,env,async()=>{
    if(!await mutationGuard(userId,p,serverId,env)){result={error:true,message:'سرور محافظت شده یا قفل ایمنی نامعتبر است.'};return;}
    if(timedScope&&timedScope!==env.__accountScope){result={error:true,message:'حساب تغییر کرده است.'};return;}
    const rec={providerId:p.id,serverId,action,param:param||null,dispatchedAt:new Date().toISOString(),state:'dispatching',source:timedScope?'schedule':'panel'};
    const recorded=await controlCall(env,userId,p.id,{op:'operation',id:key,value:rec});
    if(!recorded.ok){result={error:true,message:'ذخیرهٔ رسید ممکن نشد.'};return;}
    result=action==='restore'?await restoreLinodeBackup(userId,p,serverId,param,env,b.confirmName):
      await executeDirectAction(userId,p,action,serverId,param,env);
    if (env.__workflowPlan) Object.assign(rec, { workflow: env.__workflowPlan.workflow, plan: env.__workflowPlan.plan, restorePower: env.__workflowPlan.restorePower, plannedSteps: env.__workflowPlan.plannedSteps, initialState: env.__workflowPlan.initialState });
    const safety=await controlCall(env,userId,p.id,{op:'uncertainty'});
    const uncertain=!!safety.uncertain||!safety.ok;
    rec.state=uncertain?'unknown':result.ok?'accepted':result.unknown||result.timeout?'unknown':'failed';
    if(uncertain)result={...result,ok:false,error:true,unknown:true,message:'نتیجهٔ عملیات نامعلوم است؛ قبل از تکرار در دیتاسنتر بررسی کنید.'};
    rec.receipt=env.__providerAction||null;
    await controlCall(env,userId,p.id,{op:'operation',id:key,value:rec});
    if(rec.state==='accepted')await settleAccepted(userId,p.id,action,env);
    result={...result,operationId:key,operationState:rec.state};
    if(result.ok) result.message='درخواست پذیرفته شد؛ تکمیل با تازه‌سازی و بررسی دیتاسنتر تأیید می‌شود.';
  });
  if(!ran){
    await controlCall(env,userId,p.id,{op:'unclaim',key:'action:'+key});
    if(env.__lockFailure==='protected')return jsonResponse({error:true,code:'RESOURCE_PROTECTED',message:protectedServerMessage,operationId:key,operationState:'not-started',safeToRetry:false},409);
    const q=await controlCall(env,userId,p.id,{op:'uncertainty'});
    return jsonResponse({error:true,message:'قفل درگیر یا نتیجهٔ قبلی نامعلوم است.',effect:q.uncertain,safeToRetry:!q.uncertain},409);
  }
  const completed=await controlCall(env,userId,p.id,{op:'claimdone',key:'action:'+key,result:{operationId:result.operationId,operationState:result.operationState,status:result.ok?202:400}});
  if(completed.ok && result.operationState==='failed' && !result.unknown && !result.timeout){
    result={...result,safeToRetry:await actionRetryProof('failed')};
  }
  return jsonResponse(result,result.ok?202:400);
}

// --- main ---
const { loadMonState, runMonitoring, runMonitoringForUser, runAccountReports } = createMonitoring({
  getAdminIds, getProviders, hasTime, getKv, safeKvGet, safeKvPut, noteError,
  readQuietHours, duringQuietHours, sendTelegramMessage, escapeHtml,
  readAccountReports, recordAccountObservation, controlCall, mapLimit,
  listServersForStatus, awsNormalize, normalizeServer, getLinodeAccountTransfer,
  getDigitalOceanTraffic, getLinodeTraffic, formatServerForWeb, linodeTypePrice, linodeRegionPrices,
  awsKeys, refreshAwsAccount, saveAwsBill, normalizeBillingSnapshot, apiRequest, BILLING_CURRENCY
});

export default {
  async fetch(request, env, ctx) {
    env={...env};
    const url = new URL(request.url);
    const requestId = crypto.randomUUID();
    try {
    if (url.pathname==='/healthz') {
      if (env.PUBLIC_CRON_HEALTH!=='1') return jsonResponse({ok:false},404);
      if (request.method!=='GET') return jsonResponse({ok:false},405);
      const pulse=await controlCall(env,'health','auth',{op:'cronstatus'});
      const last=pulse?.latest, now=Date.now();
      const ok=pulse?.ok===true && Number.isSafeInteger(last?.started) && Number.isSafeInteger(last?.finished)
        && last.started>=0 && last.started<=last.finished && last.finished<=now && now-last.finished<=12*60000
        && Array.isArray(last.failed) && last.failed.length===0;
      return jsonResponse({ok},ok?200:503);
    }
    if (url.pathname.startsWith('/api/')) {
      const method = API_METHODS[url.pathname];
      if (!method) return jsonResponse({ok:false,error:true,code:'NOT_FOUND',message:'مسیر درخواست پیدا نشد.',requestId},404);
      if (request.method !== method && request.method !== 'OPTIONS') {
        const response = jsonResponse({ok:false,error:true,code:'METHOD_NOT_ALLOWED',message:'روش درخواست مجاز نیست.',requestId},405);
        response.headers.set('Allow', method + ', OPTIONS'); return response;
      }
      validateApiQuery(url);
      if (request.method === 'POST' && !sameOrigin(request, env)) return jsonResponse({error:true,code:'FOREIGN_ORIGIN',message:'مبدأ درخواست مجاز نیست.',requestId},403);
      if (request.method === 'POST') env[API_BODY] = await readApiBody(request, url.pathname);
      if (!['/api/diag','/api/trust/diag','/api/bootstrap'].includes(url.pathname) && request.method !== 'OPTIONS') {
        env[API_PRINCIPAL] = await authenticatePrincipal(request, env);
        if (!env[API_PRINCIPAL]) {
          if (credential(request)) {
            const attempt = await controlCall(env,'connect','auth',{op:'attempt',key:await sha256Hex('static:'+ (request.headers.get('CF-Connecting-IP') || 'unknown')),limit:BOOTFAIL_MAX});
            if (!attempt.ok) return authAttemptResponse(attempt);
          }
          return jsonResponse({ok:false,authenticated:false,error:true,code:'UNAUTHORIZED',message:'ابتدا وارد حساب شوید.',requestId},401);
        }
        const limited = await checkApiRateLimit(request, env, env[API_PRINCIPAL]);
        if (limited) return limited;
      }
    }
    // Deadline propagation (Phase 4 §6): every /api/* handler runs under the
    // same central budget as the Telegram path, so provider-operation retries
    // share one budget and expire together. An explicitly-budgeted env keeps
    // its own deadline (tests/special callers); mutation retry stays
    // conservative (EC2_SAFE_RETRY_ACTIONS only).
    if (url.pathname.startsWith('/api/') && env && !env.__deadline) env = withDeadline(env, TOTAL_BUDGET_MS);

    // OPTIONS preflight for CORS (same-origin admin API: only this worker's
    // own origin is ever returned — never '*' and never a client Origin).
    if (request.method === 'OPTIONS') {
      const ownOrigin = new URL(request.url).origin;
      return new Response(null, {
        headers: {
          'Access-Control-Allow-Origin': ownOrigin,
          'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Auth-Key, Idempotency-Key',
          'Access-Control-Allow-Methods': 'GET, POST, OPTIONS'
        }
      });
    }

    if(url.pathname.startsWith('/api/') && !['GET','HEAD','OPTIONS'].includes(request.method) && !sameOrigin(request,env)) return jsonResponse({error:true,message:'مبدأ درخواست مجاز نیست.'},403);
    if (url.pathname.startsWith('/api/') && !['/api/auth','/api/bootstrap','/api/revoke','/api/prefs/save','/api/prefs/reset','/api/operation/read'].includes(url.pathname) && await isAuthorized(request,env) && await dashboardRole(request,env)==='viewer') {
      const readPost = request.method==='POST' && (url.pathname==='/api/server-traffic' ||
        (url.pathname==='/api/action' && env[API_BODY]?.action==='snaps'));
      if(request.method!=='GET'&&!readPost) return jsonResponse({error:true,message:'دسترسی فقط‌خواندنی است.'},403);
    }
    // /api/diag is intentionally UNauthenticated: booleans, labels and error
    // categories only (never secrets) so a locked-out admin can still see WHY
    // the panel cannot connect. /api/trust/diag stays as a legacy alias.
    if(url.pathname==='/api/diag'||url.pathname==='/api/trust/diag'){
      const limited = await checkDiagRateLimit(request);
      if (limited) return limited;
      return handleConnectDiag(request, env);
    }
    if(request.method==='GET'){
      const asset=installAsset(url.pathname);
      if(asset)return asset;
    }
    // 1. Live Sync REST API Routes for Web NOC
    if (url.pathname === '/api/auth') {
      const ok = await isAuthorized(request, env);
      return jsonResponse({ ok, authenticated: ok, role:ok?await dashboardRole(request,env):null }, ok ? 200 : 401);
    }

    if (url.pathname === '/api/bootstrap' && request.method === 'POST') {
      return await handleApiBootstrap(request, env, ctx);
    }

    if (url.pathname === '/api/revoke' && request.method === 'POST') {
      return await handleApiRevoke(request, env);
    }

    // Bot intake review (FINDINGS row 02): the durable intake ledger becomes
    // visible in the panel instead of only a console warning. Admin-only.
    if (url.pathname === '/api/intake') {
      if (await dashboardRole(request, env) !== 'admin') return jsonResponse({ error: true, message: 'فقط مدیر.' }, 403);
      const rows = await controlCall(env, 'system', 'updates', { op: 'intakelist' });
      if (!rows.ok || !Array.isArray(rows.intakes)) {
        return jsonResponse({error:true, code:'INTAKE_UNAVAILABLE', message:'دفتر ورودی‌های ربات در دسترس نیست.'}, 503);
      }
      return jsonResponse({ok:true, intakes:rows.intakes, staleAfterMs:300000});
    }
    if (url.pathname === '/api/intake/close' && request.method === 'POST') {
      if (await dashboardRole(request, env) !== 'admin') return jsonResponse({ error: true, message: 'فقط مدیر.' }, 403);
      const intakeUserId = await resolveAdminId(request, env);
      const ib = await apiBody(request, env);
      const done = await controlCall(env, intakeUserId, 'updates', {op:'intakeclose', id:String(ib.id)});
      if (!done.ok && done.reason !== 'unknown-intake') {
        return jsonResponse({error:true, code:'INTAKE_UNAVAILABLE', message:'ثبت بررسی ورودی ربات ممکن نشد.'}, 503);
      }
      if (!done.ok) return jsonResponse({ error: true, message: 'ورودی یافت نشد.' }, 404);
      return jsonResponse({ ok: true });
    }

    if (url.pathname === '/api/servers') {
      if (!await isAuthorized(request, env)) return jsonResponse({ error: true, message: 'ابتدا وارد حساب شوید.' }, 401);
      return await handleApiServers(request, env);
    }
    if (url.pathname === '/api/server-traffic') return await handleServerTraffic(request,env);
    if (url.pathname === '/api/workspace'||url.pathname === '/api/workspace/save') return await handleWorkspace(request,env);
    if (url.pathname === '/api/operator-access'||url.pathname === '/api/operator-access/update') return await handleOperatorAccess(request,env);
    if (url.pathname === '/api/account-reports'||url.pathname === '/api/account-reports/settings') return await handleAccountReports(request,env);

    if (url.pathname === '/api/favorites') return handleApiFavorites(env);

    if (url.pathname === '/api/billing') {
      if (!await isAuthorized(request, env)) return jsonResponse({ error: true, message: 'ابتدا وارد حساب شوید.' }, 401);
      return await handleApiBilling(request, env);
    }

    if (url.pathname === '/api/action') {
      if (!await isAuthorized(request, env)) return jsonResponse({ error: true, message: 'ابتدا وارد حساب شوید.' }, 401);
      return await handleApiAction(request, env);
    }

    if (url.pathname === '/api/alert' && request.method === 'POST') {
      if (!await isAuthorized(request, env)) return jsonResponse({ error: true, message: 'ابتدا وارد حساب شوید.' }, 401);
      return await handleApiAlert(request, env);
    }

    if (url.pathname === '/api/backup' && request.method === 'GET') {
      if (!await isAuthorized(request, env)) return jsonResponse({ error: true, message: 'ابتدا وارد حساب شوید.' }, 401);
      if (await dashboardRole(request, env) !== 'admin') return jsonResponse({ error: true, message: 'دسترسی فقط برای مدیر.' }, 403);
      return await handleApiBackup(request, env);
    }

    if (url.pathname === '/api/backup/restore' && request.method === 'POST') {
      if (!await isAuthorized(request, env)) return jsonResponse({ error: true, message: 'ابتدا وارد حساب شوید.' }, 401);
      if (await dashboardRole(request, env) !== 'admin') return jsonResponse({ error: true, message: 'دسترسی فقط برای مدیر.' }, 403);
      return await handleApiBackupRestore(request, env);
    }

    if (url.pathname === '/api/backup/retention/preview' && request.method === 'GET') {
      if (!await isAuthorized(request, env)) return jsonResponse({ error: true, message: 'ابتدا وارد حساب شوید.' }, 401);
      if (await dashboardRole(request, env) !== 'admin') return jsonResponse({ error: true, message: 'دسترسی فقط برای مدیر.' }, 403);
      return await handleApiRetentionPreview(request, env);
    }

    if (url.pathname === '/api/backup/legalhold' && request.method === 'POST') {
      if (!await isAuthorized(request, env)) return jsonResponse({ error: true, message: 'ابتدا وارد حساب شوید.' }, 401);
      if (await dashboardRole(request, env) !== 'admin') return jsonResponse({ error: true, message: 'دسترسی فقط برای مدیر.' }, 403);
      return await handleApiLegalHold(request, env);
    }

    if (url.pathname === '/api/backup/status' && request.method === 'GET') {
      if (!await isAuthorized(request, env)) return jsonResponse({ error: true, message: 'ابتدا وارد حساب شوید.' }, 401);
      if (await dashboardRole(request, env) !== 'admin') return jsonResponse({ error: true, message: 'دسترسی فقط برای مدیر.' }, 403);
      return await handleApiBackupStatus(request, env);
    }
    if (url.pathname === '/api/aws/scope-migration') return await handleAwsScopeMigration(request,env);

    if (url.pathname === '/api/audit' && request.method === 'GET') {
      if (!await isAuthorized(request, env)) return jsonResponse({ error: true, message: 'ابتدا وارد حساب شوید.' }, 401);
      return await handleApiAudit(request, env);
    }

    if (url.pathname === '/api/prefs' && request.method === 'GET') {
      if (!await isAuthorized(request, env)) return jsonResponse({ error: true, message: 'ابتدا وارد حساب شوید.' }, 401);
      return await handleApiPrefs(request, env);
    }

    if (url.pathname === '/api/prefs/save' && request.method === 'POST') {
      if (!await isAuthorized(request, env)) return jsonResponse({ error: true, message: 'ابتدا وارد حساب شوید.' }, 401);
      return await handleApiPrefs(request, env);
    }

    if (url.pathname === '/api/prefs/reset' && request.method === 'POST') {
      if (!await isAuthorized(request, env)) return jsonResponse({ error: true, message: 'ابتدا وارد حساب شوید.' }, 401);
      return await handleApiPrefs(request, env, true);
    }

    if (url.pathname === '/api/catalog' && request.method === 'GET') {
      if (!await isAuthorized(request, env)) return jsonResponse({ error: true, message: 'ابتدا وارد حساب شوید.' }, 401);
      return await handleApiCatalog(request, env);
    }

    if (url.pathname === '/api/create-server' && request.method === 'POST') {
      if (!await isAuthorized(request, env)) return jsonResponse({ error: true, message: 'ابتدا وارد حساب شوید.' }, 401);
      return await handleApiCreateServer(request, env);
    }

    if (url.pathname === '/api/bot-message' && request.method === 'POST') {
      if (!await isAuthorized(request, env)) return jsonResponse({ error: true, message: 'ابتدا وارد حساب شوید.' }, 401);
      return await handleApiBotMessage(request, env);
    }

    if(url.pathname==='/api/operation'&&request.method==='GET'){
      if(!await isAuthorized(request,env))return jsonResponse({error:true,message:'ابتدا وارد حساب شوید.'},401);
      const userId=await resolveAdminId(request,env),providers=await getProviders(userId,env);
      const role=await dashboardRole(request,env);
      const pid=url.searchParams.get('providerId'),id=url.searchParams.get('id');
      const serverId=url.searchParams.get('serverId');
      if(serverId!==null){
        const provider=providers.find(p=>p.id===pid);
        if(!provider||id||!isValidServerId(serverId))return jsonResponse({error:true,message:'شناسهٔ تاریخچهٔ سرور معتبر نیست.'},400);
        const result=await serverTimeline(userId,provider,serverId,env,url.searchParams.get('cursor')??undefined);
        if(result.reason==='invalid-cursor')return jsonResponse({error:true,message:'نشانی ادامهٔ تاریخچه معتبر نیست.'},400);
        if(!result.ok||!Array.isArray(result.operations))return jsonResponse({error:true,message:'تاریخچهٔ عملیات در دسترس نیست.'},503);
        return jsonResponse({ok:true,operations:result.operations,nextCursor:result.nextCursor??null,complete:result.complete!==false},200);
      }
      if(!id){
        const targetProviders=pid?providers.filter(x=>x.id===pid):providers;
        if(pid&&!targetProviders.length)return jsonResponse({error:true,message:'دیتاسنتر معتبر نیست.'},400);
        const {operations,unavailable,failed}=await collectOperationReceipts(userId,targetProviders,env,role,100);
        if(failed&&!operations.length)return jsonResponse({error:true,message:'تاریخچهٔ عملیات در دسترس نیست.'},503);
        return jsonResponse({ok:true,operations,unavailable},200);
      }
      const p=providers.find(p=>p.id===pid);
      if(!p||!id)return jsonResponse({error:true,message:'عملیات معتبر نیست.'},400);
      const out=await inspectOperationReceipt(userId,p,id,env);
      return jsonResponse(out.operation?{...out,operation:webOperationReceipt(out.operation,role)}:out,out.ok?200:503);
    }

    if(url.pathname==='/api/operation/read'&&request.method==='POST'){
      const userId=await resolveAdminId(request,env);
      const role=await dashboardRole(request,env);
      const {providerId,serverId,operationId}=await apiBody(request,env);
      if(!isValidCbProviderId(providerId)||(!isValidServerId(serverId)&&serverId!=='create')||!/^[A-Za-z0-9_-]{4,64}$/.test(operationId)){
        return jsonResponse({error:true,message:'مشخصات رسید نامعتبر است.'},400);
      }
      const provider=(await getProviders(userId,env)).find(p=>p.id===providerId);
      if(!provider)return jsonResponse({error:true,message:'رسید پیدا نشد.'},404);
      const scope=await providerScope(provider,env);
      if(!scope)return jsonResponse({error:true,message:'هویت حساب قابل تأیید نیست.'},503);
      const result=await controlCall({...env,__accountScope:scope},userId,provider.id,{
        op:'panelread',resource:serverId,operationId,role
      });
      if(result.ok)return jsonResponse({ok:true,read:true});
      if(result.reason==='receipt-not-found')return jsonResponse({error:true,message:'رسید پیدا نشد.'},404);
      return jsonResponse({error:true,message:'ثبت خوانده‌شدن ممکن نشد.'},503);
    }

    if(url.pathname==='/api/operation/ack'&&request.method==='POST'){
      if(!await isAuthorized(request,env))return jsonResponse({error:true,message:'ابتدا وارد حساب شوید.'},401);
      const b=await apiBody(request,env);
      const {providerId,serverId,operationId}=b;
      const userId=await resolveAdminId(request,env),providers=await getProviders(userId,env);
      const p=providers.find(x=>x.id===providerId);
      if(!p||(!isValidServerId(serverId)&&serverId!=='create')||!/^[A-Za-z0-9_-]{4,64}$/.test(String(operationId||'')))return jsonResponse({error:true,message:'مشخصات عملیات یا منبع نامعتبر است.'},400);
      const r=await acknowledgeOperation(userId,p,String(serverId),String(operationId),env);
      if(!r.ok){
        const status=['control-unavailable','identity-unavailable'].includes(r.reason)?503:409;
        return jsonResponse({ok:false,error:true,reason:r.reason||'ack-failed',message:acknowledgementMessage(r.reason)},status);
      }
      return jsonResponse({ok:true,acknowledged:true,operationId:String(operationId),operation:r.operation?webOperationReceipt(r.operation,'admin'):null,message:'تأیید بررسی ثبت و قفل نتیجهٔ نامعلوم برداشته شد.'},200);
    }
    // 2. Web NOC Dashboard HTML for browser GET requests
    if (request.method === 'GET') {
      return new Response(getDashboardHtml(), {
        status: 200,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-cache, no-store, must-revalidate',
          'X-Frame-Options': 'DENY',
          'X-Content-Type-Options': 'nosniff',
          'Referrer-Policy':'no-referrer',
          'Content-Security-Policy':"default-src 'self'; script-src 'sha256-"+SCRIPT_HASH+"'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'; manifest-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"
        }
      });
    }

    // 3. Telegram Bot Webhook (POST requests)
    if (request.method !== 'POST') return new Response('Method Not Allowed', { status: 405 });

    const incomingSecret = request.headers.get('X-Telegram-Bot-Api-Secret-Token');
    if (!env.WEBHOOK_SECRET || !incomingSecret || !(await safeEqual(incomingSecret, env.WEBHOOK_SECRET))) {
      return new Response('Unauthorized', { status: 401 });
    }

    const update=await request.json().catch(()=>null);
    if(!update||typeof update!=='object')return new Response('OK');
    const admission=await claimIntake(update,env);
    if(!admission.ok){
      if(['duplicate','processing'].includes(admission.reason))return new Response('OK');
      return new Response('Intake unavailable',{status:503});
    }

    const whOrigin=url.origin;
    if(getKv(env) && !env.PANEL_URL && !env.DASHBOARD_URL) ctx.waitUntil(safeKvPut('worker_public_url',whOrigin,env));
    ctx.waitUntil(processUpdate(update, env, ctx, whOrigin).catch(e => {
      console.error('Fatal Worker Error:', (e?.message || '').substring(0, 200));
    }));
    return new Response('OK', { status: 200 });
    } catch (error) {
      if (!url.pathname.startsWith('/api/')) throw error;
      const fault = error instanceof ApiFault;
      console.error('API request failed', {requestId, code:fault?error.code:'INTERNAL_ERROR'});
      return jsonResponse({ok:false,error:true,code:fault?error.code:'INTERNAL_ERROR',message:fault?error.message:'درخواست ناموفق بود.',requestId},fault?error.status:500);
    }
  },

  // نیاز به cron در wrangler دارد: "triggers": { "crons": ["*/10 * * * *"] }
  async scheduled(event, env, ctx) {
    ctx.waitUntil(runCronTick(env));
  }
};

const { runTimedActions } = createTimedActions({ getAdminIds, getServerMetadata, getProviders, hasTime, actionTargetAllowed, providerScope, controlCall, dispatchPanelAction, noteError });

const { runCronTick } = createCronTasks({ runTimedActions,runAccountReports, runMonitoring, runSchedSnapshots, safeKvGet, migrateLegacyKv, safeKvPut, runIpWatches, runIntakeAudit, resumeWorkflows, runControlRetention, runScheduledBackup, runDeliveryWatchdog, runLiveBootCleanup, controlCall, withDeadline, MON_BUDGET_MS });


async function processUpdate(update, baseEnv, execCtx, whOrigin) {
  // Admission has already been persisted. Record processing and reply delivery
  // separately without storing the message or its contents.
  const delivery={state:'not-attempted'};
  try {
    await processUpdateInner(update,{...baseEnv,__botDelivery:delivery,__botUpdateId:update.update_id},execCtx,whOrigin);
    await markIntakeDone(update,baseEnv,'done',delivery.state);
  } catch(error) {
    await markIntakeDone(update,baseEnv,'failed',delivery.state);
    throw error;
  }
}
async function processUpdateInner(update, baseEnv, execCtx, whOrigin) {
  const env = withDeadline(baseEnv, TOTAL_BUDGET_MS);
  // execCtx برای ctx.waitUntil پس‌زمینه IP polling (اگر نبود، fire-and-forget)
  if (execCtx && typeof execCtx.waitUntil === 'function') env.__execCtx = execCtx;
  let chatId = null;
  try {
    const isCallback = !!update.callback_query;
    let messageId, userId, text, callbackQueryId, chatType;

    if (isCallback) {
      const cb = update.callback_query;
      if (!cb.message) return;
      chatId = cb.message.chat.id; messageId = cb.message.message_id; chatType = cb.message.chat.type;
      userId = cb.from.id; text = cb.data || ""; callbackQueryId = cb.id;
    } else if (update.message && update.message.from) {
      const msg = update.message;
      chatId = msg.chat.id; messageId = msg.message_id; chatType = msg.chat.type;
      userId = msg.from.id; text = msg.text || "";
    } else { return; }

    if (!getAdminIds(env).includes(userId.toString())) {
      if (isCallback) await answerCallbackQuery(callbackQueryId, "⛔️ دسترسی غیرمجاز!", true, env);
      else if(chatType==='private')await handleDelegatedBotCommand(String(userId),chatId,text,env,whOrigin);
      return;
    }
    // فقط چت خصوصی: IP و رمزها نباید در گروه چاپ شوند
    if (chatType && chatType !== 'private') {
      if (isCallback) await answerCallbackQuery(callbackQueryId, "⛔️ فقط در چت خصوصی.", true, env);
      return;
    }
    // Global callback dedupe (Phase 3 §12): Telegram may redeliver the same
    // callback_query id. Claim before ANY side effect (including the answer
    // RPC) so a redelivery performs zero provider/Telegram I/O. Destructive
    // branches below keep no separate claim — this is the single claim point.
    if (isCallback && await isDuplicateCallback(callbackQueryId, env)) return;
    if (isCallback) await answerCallbackQuery(callbackQueryId, "", false, env);

    const en=await safeKvGet(botLanguageKey(chatId),env)==='en'; env.__botLanguage=en?'en':'fa';
    if(isCallback && (text==='language'||text.startsWith('language:'))){
      return showLanguage(chatId,messageId,text.slice(9),env);
    }
    if(isCallback && text==='diagnostics')return showDiagnostics(userId,chatId,messageId,env);
    if(isCallback && text==='main_menu'){
      await clearStateIfAny(userId,env);
      const selection=await botAccountSelection(userId,env).catch(()=>({provider:null,accountState:'unavailable'}));
      return showMainMenu(chatId,messageId,selection.provider,env,selection.accountState);
    }

    if(isCallback && text.startsWith('decision:')){
      const match=/^decision:(approve|reject):([0-9a-f-]{36})$/.exec(text);
      if(!match)return;
      const result=await decideOperatorRequest(userId,match[2],match[1],match[1]==='reject'?'رد به تصمیم مدیر':'',env);
      return sendTelegramMessage(chatId,`<code>${match[2]}</code>\n${result.message}`,env);
    }
    if(isCallback && text.startsWith('find:')){
      const match=/^find:([0-9a-f-]{36}):([1-9]\d{0,5})$/.exec(text);
      let saved;
      try{if(match)saved=JSON.parse(await safeKvGet('bot-find:'+userId+':'+match[1],env));}catch{}
      if(!saved?.rawTerm||!(saved.expires>Date.now()))return sendTelegramMessage(chatId,(en?'Search expired. Run /find again.':'جست‌وجو منقضی شده است. /find را دوباره بفرستید.'),env);
      return showBotSearch(userId,chatId,saved.rawTerm+' --page='+match[2],env,whOrigin);
    }
    if(isCallback && text.startsWith('quick:')){
      const command=quickCommand(text.slice(6));
      if(command)return trustBotCommand(command,userId,chatId,env,whOrigin);
      return;
    }
    if (isCallback && text.startsWith('help:')) {
      return showBotHelp(chatId,messageId,text.slice(5),env,whOrigin);
    }
    if(!isCallback&&await handleNavigation({text,userId,chatId,messageId,env,whOrigin,execCtx},{
      showBotHelp,configureBotMenu,clearStateIfAny,getKv,sendTelegramMessage,botAccountSelection,showMainMenu,trustBotCommand,showDashboard,showAuditLog,showLanguage,showDiagnostics
    }))return;

    // Account lookup is only needed for a provider-bound action or wizard.
    const provider=await getActiveProvider(userId,env);
    const pv=pvKey(provider);

    // ===================== پیام متنی =====================
    if (!isCallback) {
      const state = await getState(userId, env);
      if (!state) return;

      // --- رمز ویزارد ---
      if (state.k === 'wiz' && state.stage === 'pwd') {
        // هر پیامی در این مرحله احتمالاً رمز است؛ قبل از هر قضاوتی حذف می‌شود
        const deleted = await deleteTelegramMessage(chatId, messageId, env);
        const warnDel = deleted ? '' : en?'\n\n⚠️ Please delete your password message. Automatic deletion failed.':'\n\n⚠️ پیام رمز حذف خودکار نشد؛ لطفاً خودتان آن را از چت پاک کنید.';
        if (!provider || state.pv !== pv) { await clearState(userId, env); return sendTelegramMessage(chatId, (en?`❌ Account changed or session expired. Use /start.`:"❌ دیتاسنتر فعال تغییر کرده یا جریان منقضی شده. از /start شروع کنید.") + warnDel, env); }
        const trimmed = text.trim();
        if (!isValidPassword(trimmed)) {
          await sendTelegramMessage(chatId, (en?`❌ Use ${PASS_MIN}–${PASS_MAX} characters with at least one letter and one digit. Use English letters, digits and <code>!@#$%^&amp;*._-</code> only. Try again.`:`❌ رمز نامعتبر! ${PASS_MIN} تا ${PASS_MAX} کاراکتر، حداقل یک حرف و یک عدد؛ فقط حروف انگلیسی، اعداد و نمادهای <code>!@#$%^&*._-</code>\n\nدوباره ارسال کنید:`) + warnDel, env, [[{ text: en?"❌ Cancel":"❌ لغو", callback_data: "wx" }]]);
          return;
        }
        const wiz0 = await getWiz(userId, provider, env);
        if (!wiz0) return sendTelegramMessage(chatId, (en?`❌ Creation session expired. Use /start.`:"❌ جریان ساخت منقضی شده. از /start شروع کنید.") + warnDel, env);
        if (!stOk(wiz0.cat, state.st, provider.type)) { await clearState(userId, env); return sendTelegramMessage(chatId, (en?`❌ Invalid creation options. Start again.`:"❌ داده‌های ساخت نامعتبر است.") + warnDel, env); }
        const encPwd = await encryptToken(trimmed, env);
        if (typeof encPwd !== 'string' || !encPwd.startsWith('enc:')) {
          return sendTelegramMessage(chatId, (en?`❌ Encryption failed. Password not saved. Check ENCRYPTION_KEY.`:"❌ رمزنگاری رمز ناموفق بود (ENCRYPTION_KEY؟). رمز ذخیره نشد؛ دوباره تلاش کنید.") + warnDel, env);
        }
        const baseSt = { ...state.st };
        // Fresh selection has no batch count yet.
        const ok = await saveWiz(userId, { ...state, stage: 'count', st: baseSt, pwd: encPwd }, env);
        if (!ok) return sendTelegramMessage(chatId, (en?`⚠️ KV write failed. Password not saved. Try again.`:"⚠️ ذخیره‌سازی KV ناموفق بود؛ رمز ذخیره نشد. لطفاً دوباره تلاش کنید.") + warnDel, env);

        await sendTelegramMessage(chatId, buildCountText(provider.type, wiz0.cat, baseSt, true,en) + warnDel, env, countButtons(baseSt, true,en));
        return;
      }

      // --- تعداد batch (Feature 1): ورودی عددی دستی ۱ تا MAX_CREATE_COUNT ---
      if (state.k === 'wiz' && state.stage === 'count') {
        if (!provider || state.pv !== pv) { await clearState(userId, env); return sendTelegramMessage(chatId, (en?`❌ Account changed or session expired. Use /start.`:"❌ دیتاسنتر فعال تغییر کرده یا جریان منقضی شده. از /start شروع کنید."), env); }
        const wizC = await getWiz(userId, provider, env);
        if (!wizC || !wizC.st) return sendTelegramMessage(chatId, (en?`❌ Creation session expired. Use /start.`:"❌ جریان ساخت منقضی شده. از /start شروع کنید."), env);
        const baseSt = { ...wizC.st };
        // Fresh selection has no batch count yet.
        if (!stOk(wizC.cat, baseSt, provider.type)) { await clearState(userId, env); return sendTelegramMessage(chatId, (en?`❌ Invalid creation options. Start again.`:"❌ داده‌های ساخت نامعتبر است."), env); }
        const n = normalizeCount(text);
        if (n == null) {
          await sendTelegramMessage(chatId, (en?`❌ Send a whole number from 1 to ${MAX_CREATE_COUNT}.`:`❌ عدد نامعتبر است. عدد صحیح ۱ تا ${MAX_CREATE_COUNT} ارسال کنید:`), env, countButtons(baseSt, !!wizC.pwd,en));
          return;
        }
        // مسیریابی به تایید نهایی (با resolve شبکه برای AWS) — پیام جدید (useEdit=false)
        const hasPwd = !!(wizC.pwd && provider.type !== 'aws');
        await routeCountToConfirm(userId, chatId, messageId, provider, wizC, baseSt, n, hasPwd, env, false);
        return;
      }

      // --- کلیدهای AWS دیتاسنتر جدید: Access Key ID و سپس Secret ---
      if (state.k === 'aws_keys') {
        const del = await deleteTelegramMessage(chatId, messageId, env);
        const warn = del ? '' : en?'\n\n⚠️ Please delete your key message. Automatic deletion failed.':'\n\n⚠️ پیام کلید حذف خودکار نشد؛ لطفاً خودتان آن را از چت پاک کنید.';
        if (state.stage === 'id') {
          const keyId = text.trim();
          if (!isValidAwsAccessKeyId(keyId)) {
            return sendTelegramMessage(chatId, (en?`❌ Invalid Access Key ID. Check the ID and try again.${warn}`:`❌ Access Key ID معتبر نیست (نمونه: <code>AKIA…</code>). دوباره ارسال کنید:${warn}`), env, [[{ text: en?"❌ Cancel":"❌ انصراف", callback_data: "aws_cancel" }]]);
          }
          const rotateCarry = state.mode === 'rotate' && isValidProviderId(state.providerId) ? { mode: 'rotate', providerId: state.providerId } : {};
          if (!(await setState(userId, { k: 'aws_keys', stage: 'secret', region: state.region, awsKeyId: keyId, ...rotateCarry }, env))) {
            await clearState(userId, env);
            return sendTelegramMessage(chatId, (en?`⚠️ Temporary storage failed. Start again in Accounts.`:"⚠️ ذخیره‌سازی موقت ناموفق بود؛ از «🌐 مدیریت دیتاسنترها» دوباره شروع کنید.") + warn, env, [[{ text: en?"🔙 Back":"🔙 بازگشت", callback_data: "manage_dcs" }]]);
          }
          return sendTelegramMessage(chatId, (en?`🔑 Send your <b>Secret Access Key</b> in this private chat. Delete your message if still visible. Saved keys are encrypted in KV.${rotateCarry.mode ? '\nThe existing key stays in place until verification.' : ''}${warn}`:`🔑 <b>Secret Access Key</b> را ارسال کنید.\n\n🔒 ربات برای حذف پیام تلاش می‌کند. اگر پیام ماند، خودتان آن را پاک کنید. کلید فقط به‌صورت رمزنگاری‌شده (AES-GCM) در KV ذخیره می‌گردد.${rotateCarry.mode ? '\n\n♻️ کلید قبلی فقط پس از تأیید کلید جدید جایگزین می‌شود.' : ''}${warn}`), env, [[{ text: en?"❌ Cancel":"❌ انصراف", callback_data: "aws_cancel" }]]);
        }
        const secret = text.trim();
        const keyId = String(state.awsKeyId || '');
        const region = state.region;
        if (!isValidAwsAccessKeyId(keyId) || !isValidAwsSecretAccessKey(secret) || !isValidAwsRegion(region)) {
          await clearState(userId, env);
          return sendTelegramMessage(chatId, (en?`❌ Invalid Secret Access Key or expired session. Nothing saved. Start again in Accounts.`:"❌ Secret Access Key نامعتبر است یا جریان منقضی شده؛ از «🌐 مدیریت دیتاسنترها» دوباره شروع کنید. کلیدی ذخیره نشد.") + warn, env, [[{ text: en?"🔙 Back":"🔙 بازگشت", callback_data: "manage_dcs" }]]);
        }
        await clearState(userId, env);
        if (state.mode === 'rotate') {
          const rotateId = String(state.providerId || '');
          const midRot = await sendTelegramMessage(chatId, (en?`⏳ Verifying replacement AWS credentials…`:"⏳ در حال بررسی کلیدهای جدید AWS..."), env);
          const rot = await rotateAwsProviderKeys(userId, rotateId, keyId, secret, region, env);
          if (rot.notFound) return editTelegramMessage(chatId, midRot, (en?`❌ AWS account not found. Nothing saved.`:"❌ دیتاسنتر موردنظر یافت نشد؛ هیچ کلیدی ذخیره نشد.") + warn, env, [[{ text: en?"🔙 Back":"🔙 بازگشت", callback_data: "manage_dcs" }]]);
          if (rot.error) return editTelegramMessage(chatId, midRot, (en?`❌ Could not verify the replacement credentials. Check your account, region and permissions. Existing credentials were kept.`:`❌ کلیدهای جدید تأیید نشدند:\n${rot.message}\n\n🔒 کلید قبلی این دیتاسنتر دست‌نخورده ماند.`) + warn, env, [[{ text: en?"🔁 Retry":"🔁 تلاش دوباره", callback_data: isValidProviderId(rotateId) ? `aws_rot|${rotateId}` : 'aws_rotate_pick' }], [{ text: en?"🔙 Back":"🔙 بازگشت", callback_data: "manage_dcs" }]]);
          const identityNote = rot.accountVerified ? '' : en?'\n⚠️ Account identity could not be matched. Check the account ID in AWS.':'\n⚠️ یکسان بودن حساب AWS قدیم و جدید قابل‌تأیید نبود. شناسهٔ حساب را در کنسول AWS بررسی کنید.';
          return editTelegramMessage(chatId, midRot, (en?`✅ Updated AWS credentials for ${escapeHtml(rot.name)}.\nAccess Key ID: <code>${escapeHtml(maskAwsKeyId(keyId))}</code>${identityNote}\nVerify access before retiring the old key in IAM.`:`✅ کلید AWS دیتاسنتر «${escapeHtml(rot.name)}» به‌روزرسانی شد.\n\n🔑 Access Key ID: <code>${escapeHtml(maskAwsKeyId(keyId))}</code>\n🔒 کلید جدید فقط رمزنگاری‌شده در KV ذخیره شد و جایگزین کلید قبلی گردید.${identityNote}\n\n⚠️ پس از اطمینان، کلید قدیمی را در کنسول IAM غیرفعال یا حذف کنید.`) + warn, env, [[{ text: en?"🌐 Accounts":"🌐 مدیریت دیتاسنترها", callback_data: "manage_dcs" }], [{ text: en?"🏠 Main menu":"🏠 منوی اصلی", callback_data: "main_menu" }]]);
        }
        const mid = await sendTelegramMessage(chatId, (en?`⏳ Checking AWS access…`:"⏳ در حال بررسی دسترسی AWS..."), env);
        const probe = await ec2Query({ type: 'aws', region, awsKeyId: keyId, awsSecretPlain: secret }, env, 'DescribeInstances', { 'MaxResults': '5' });
        if (probe.error) {
          return editTelegramMessage(chatId, mid, (en?`❌ AWS access could not be verified. Check credentials, region and IAM permissions. Nothing saved.`:`❌ اتصال AWS برقرار نشد:\n${probe.message}\n\nکلید ذخیره نشد.`) + warn, env, [[{ text: en?"🔁 Retry":"🔁 تلاش دوباره", callback_data: `aws_newdc|${region}` }], [{ text: en?"🔙 Back":"🔙 بازگشت", callback_data: "manage_dcs" }]]);
        }
        const providers = await getProviders(userId, env);
        const newId = `dc_${crypto.randomUUID()}`;
        providers.push({ id: newId, type: 'aws', name: nextProviderName(providers, 'aws'), region, regions: AWS_REGIONS.map(r => r.s), awsKeyId: keyId, awsSecretPlain: secret });
        if (!(await saveProviders(userId, providers, env))) return editTelegramMessage(chatId, mid, (en?`❌ Secure storage failed. Check ENCRYPTION_KEY. Nothing saved.`:"❌ ذخیره‌سازی امن کلیدها ناموفق بود (ENCRYPTION_KEY؟). هیچ کلیدی ذخیره نشد.") + warn, env, [[{ text: en?"🔙 Back":"🔙 بازگشت", callback_data: "manage_dcs" }]]);
        if (!(await safeKvPut(`active_provider_${userId}`, newId, env))) return editTelegramMessage(chatId, mid, (en?`❌ Account saved but inactive. Select it in Accounts.`:"❌ دیتاسنتر ذخیره شد ولی فعال‌سازی ناموفق بود؛ از «🌐 مدیریت دیتاسنترها» آن را فعال کنید.") + warn, env, [[{ text: en?"🔙 Back":"🔙 بازگشت", callback_data: "manage_dcs" }]]);
        return editTelegramMessage(chatId, mid, (en?`✅ AWS account active (${awsRegionName(region)}). Stored keys are encrypted in KV and hidden from the panel and API.`:`✅ دیتاسنتر AWS با کلیدهای اختصاصی ساخته و فعال شد (${awsRegionName(region)}).\n\n🔒 کلیدها فقط رمزنگاری‌شده در KV ذخیره می‌شوند و در پنل/API نمایش داده نمی‌شوند.`) + warn, env, [[{ text: en?"🔙 Main menu":"🔙 منوی اصلی", callback_data: "main_menu" }]]);
      }

      // --- توکن DC جدید ---
      if (state.k === 'add_dc') {
        const tokDeleted = await deleteTelegramMessage(chatId, messageId, env);
        await clearState(userId, env);
        const tokenWarning = (tokDeleted ? '' : (en?'\n\n⚠️ Please delete your token message. Automatic deletion failed.':'\n\n⚠️ پیام توکن حذف خودکار نشد؛ لطفاً خودتان آن را از چت پاک کنید.'));
        const token = text.trim();
        const mid = await sendTelegramMessage(chatId, (en?"⏳ Checking token…":"⏳ در حال تایید توکن...") + tokenWarning, env);
        if (!token || token.length < 10 || /\s/.test(token)) {
          return editTelegramMessage(chatId, mid, (en?"❌ Invalid token.":"❌ توکن نامعتبر است.") + tokenWarning, env, [[{ text: (en?"🔙 Back":"🔙 بازگشت"), callback_data: "manage_dcs" }]]);
        }
        const verifyRes = await apiRequest({ type: state.type, token }, '/account', 'GET', null, env);
        if (verifyRes.error) {
          return editTelegramMessage(chatId, mid, (en?"❌ Could not verify the token. Check access and retry.":"❌ تأیید توکن ممکن نشد. اتصال و دسترسی خواندن حساب را بررسی کنید.") + tokenWarning, env, [[{ text: (en?"🔙 Back":"🔙 بازگشت"), callback_data: "manage_dcs" }]]);
        }
        const providers = await getProviders(userId, env);
        const newId = `dc_${crypto.randomUUID()}`;
        providers.push({ id: newId, type: state.type, name: nextProviderName(providers, state.type), token });
        const saved = await saveProviders(userId, providers, env);
        if (!saved) return editTelegramMessage(chatId, mid, (en?"❌ Token was not saved. Check ENCRYPTION_KEY and storage.":"❌ ذخیره‌ی امن توکن ناموفق بود (ENCRYPTION_KEY؟). توکن ثبت نشد و چیزی به‌صورت plaintext ذخیره نشده است.") + tokenWarning, env, [[{ text: (en?"🔙 Back":"🔙 بازگشت"), callback_data: "manage_dcs" }]]);
        if (!(await safeKvPut(`active_provider_${userId}`, newId, env))) return editTelegramMessage(chatId, mid, (en?"❌ Account saved. Open Manage accounts to activate it.":"❌ دیتاسنتر ذخیره شد ولی فعال‌سازی ناموفق بود؛ از «🌐 مدیریت دیتاسنترها» آن را فعال کنید.") + tokenWarning, env, [[{ text: (en?"🔙 Back":"🔙 بازگشت"), callback_data: "manage_dcs" }]]);
        return editTelegramMessage(chatId, mid, (en?"✅ Token verified. Account active. Check connectivity with /health.":"✅ توکن تایید و دیتاسنتر فعال شد!") + tokenWarning, env, [[{ text: (en?"🔙 Main menu":"🔙 منوی اصلی"), callback_data: "main_menu" }]]);
      }

      // --- تایید حذف با تایپ نام ---
      // --- تایید ریستور با تایپ نام (داده‌های فعلی بازنویسی می‌شوند) ---
      if (state.k === 'restore') {
        if (!isValidServerId(state.id)) { await clearState(userId, env); return sendTelegramMessage(chatId, (en?`❌ Invalid restore request. Use /start.`:"❌ داده ریستور نامعتبر است. از /start شروع کنید."), env); }
        if (!provider || state.pv !== pv) { await clearState(userId, env); return sendTelegramMessage(chatId, (en?`❌ Account changed. Restart the restore flow.`:"❌ دیتاسنتر فعال تغییر کرده است. ریستور را از اول شروع کنید."), env); }
        if (provider.type !== 'linode') { await clearState(userId, env); return sendTelegramMessage(chatId, (en?`❌ This provider does not support this restore flow.`:"❌ ریستور برای این پرووایدر پشتیبانی نمی‌شود."), env); }
        if (text.trim().toLowerCase() !== String(state.name).toLowerCase()) {
          await sendTelegramMessage(chatId, (en?`❌ Name mismatch. Enter the exact server name or cancel.`:"❌ نام وارد شده مطابقت ندارد. نام سرور را دقیقاً ارسال کنید یا انصراف بزنید."), env, [[{ text: en?"❌ Cancel":"❌ انصراف", callback_data: await cbTag(userId, 'snaps', provider.id, state.id, null, env) }]]);
          return;
        }
        const snapR = { id: state.snapId, name: state.snapName };
        await clearState(userId, env);
        const mid = await sendTelegramMessage(chatId, (en?`⏳ Restoring…`:"⏳ در حال ریستور..."), env);
        const ok = await runWithLock(userId, `${provider.id}:${state.id}`, env, () => executeRestore(userId, chatId, mid, provider, state.id, snapR, env));
        if (!ok) await editTelegramMessage(chatId, mid, (en?`⏳ Another operation is running. Please wait.`:"⏳ یک عملیات دیگر برای این سرور در حال اجراست. لطفاً صبر کنید."), env, [[{ text: en?"🔙 Back":"🔙 بازگشت", callback_data: await cbTag(userId, 'snaps', provider.id, state.id, null, env) }]]);
        return;
      }

      if (state.k === 'destroy') {
        if (!actionTargetAllowed(provider?.type,'destroy',state.id)) { await clearState(userId, env); return sendTelegramMessage(chatId, (en?`❌ Invalid deletion request. Use /start.`:"❌ داده حذف نامعتبر است. از /start شروع کنید."), env); }
        if (!provider || state.pv !== pv) { await clearState(userId, env); return sendTelegramMessage(chatId, (en?`❌ Account changed. Restart the deletion flow.`:"❌ دیتاسنتر فعال تغییر کرده است. حذف را از اول شروع کنید."), env); }
        if (text.trim().toLowerCase() !== String(state.name).toLowerCase()) {
          await sendTelegramMessage(chatId, (en?`❌ Name mismatch. Enter the exact server name or cancel.`:"❌ نام وارد شده مطابقت ندارد. نام سرور را دقیقاً ارسال کنید یا انصراف بزنید."), env, [[{ text: en?"❌ Cancel":"❌ انصراف", callback_data: await cbInfo(userId, provider.id, state.id, env) }]]);
          return;
        }
        await clearState(userId, env);
        const mid = await sendTelegramMessage(chatId, (en?`⏳ Deleting…`:"⏳ در حال حذف..."), env);
        const ok = await runWithLock(userId, `${provider.id}:${state.id}`, env, async () => { await executeAction(userId, chatId, mid, provider, 'destroy', state.id, null, env); await settleAccepted(userId, provider.id, 'destroy', env); });
        if (!ok) await editTelegramMessage(chatId, mid, (en?`⏳ Another operation is running. Please wait.`:"⏳ یک عملیات دیگر برای این سرور در حال اجراست. لطفاً صبر کنید."), env, [[{ text: en?"🔙 Back":"🔙 بازگشت", callback_data: await cbInfo(userId, provider.id, state.id, env) }]]);
        return;
      }

      // --- نام سرور جدید (ویزارد) ---
      if (state.k === 'wiz' && state.stage === 'name') {
        if (!provider || state.pv !== pv) { await clearState(userId, env); return sendTelegramMessage(chatId, (en?`❌ Account changed or session expired. Use /start.`:"❌ دیتاسنتر فعال تغییر کرده یا جریان منقضی شده. از /start شروع کنید."), env); }
        const wizN = await getWiz(userId, provider, env);
        if (!wizN) return sendTelegramMessage(chatId, (en?`❌ Creation session expired. Use /start.`:"❌ جریان ساخت منقضی شده. از /start شروع کنید."), env);
        const name = normalizeServerName(provider.type, text);
        if (!isValidServerNameFor(provider.type, name)) {
          // استیت می‌ماند تا کاربر دوباره تلاش کند
          await sendTelegramMessage(chatId, (en?`❌ Invalid name. ${nameHint(provider.type,true)}. Try again.`:`❌ نام نامعتبر است. ${nameHint(provider.type, en)}.\n\nدوباره ارسال کنید:`), env, [[{ text: en?"❌ Cancel":"❌ لغو", callback_data: "wx" }]]);
          return;
        }
        if(state.selection){
          const st={...state.selection,name,v:'1'};
          if(!stOk(wizN.cat,st,provider.type)||!await saveWiz(userId,{...state,stage:'pick'},env))
            return creationInvalid(chatId,null,userId,env);
          const isDO=provider.type==='do';
          const keyboard=isDO?ipv6Buttons(name,st.r,st.s,st.i,en):passwordChoiceButtons(name,st.r,st.s,st.i,'1',en);
          return sendTelegramMessage(chatId,en?(isDO?'Enable IPv6?':'Root password?'):isDO?'🌐 IPv6 فعال شود؟':'🔑 رمز عبور Root؟',env,keyboard);
        }
        if (provider.type === 'do' && state.snap) {
          const rr = wizN.cat.regions.findIndex(r => String(r.s) === String(state.snap.region));
          if (rr < 0 || String(rr) !== String(state.snap.ridx)) { await clearState(userId, env); return sendTelegramMessage(chatId, (en?`❌ Snapshot region is missing from the catalog. Start again.`:"❌ ریجن اسنپ‌شات در کاتالوگ نیست. از اول شروع کنید."), env); }
          await saveWiz(userId, { ...state, stage: 'pick' }, env);
          return sendSnapRegionPrompt(chatId, null, wizN.cat, name, String(rr), env);
        }
        await saveWiz(userId, { ...state, stage: 'pick' }, env);
        await sendTelegramMessage(chatId, (en?`🏗 Name: <code>${escapeHtml(name)}</code>\nChoose the region.`:`🏗 نام: <code>${escapeHtml(name)}</code>\nمنطقه را انتخاب کنید:`), env, regionButtons(wizN.cat, name, en));
        return;
      }

      if (state.k === 'bill_cfg') {
        return handleAwsBillCfgText(userId, chatId, messageId, text, state, env);
      }

      // --- تغییر نام ---
      if (state.k === 'rename') {
        await clearState(userId, env);
        if (!isValidServerId(state.id)) return sendTelegramMessage(chatId, (en?`❌ Invalid server ID.`:"❌ شناسه سرور نامعتبر است."), env);
        if (!provider || state.pv !== pv) return sendTelegramMessage(chatId, (en?`❌ Account changed. Restart the rename flow.`:"❌ دیتاسنتر فعال تغییر کرده است. تغییر نام را از اول شروع کنید."), env);
        const name = normalizeServerName(provider.type, text);
        if (!isValidServerNameFor(provider.type, name)) {
          return sendTelegramMessage(chatId, (en?`❌ Invalid name. ${nameHint(provider.type,true)}.`:`❌ نام نامعتبر است. ${nameHint(provider.type, en)}.`), env, [[{ text: en?"✏️ Retry":"✏️ تلاش مجدد", callback_data: await cbAsk(userId, provider.id, 'rename', state.id, env) }, { text: en?"🔙 Back":"🔙 بازگشت", callback_data: await cbInfo(userId, provider.id, state.id, env) }]]);
        }
        const mid = await sendTelegramMessage(chatId, (en?`⏳ Renaming…`:"⏳ تغییر نام..."), env);
        // Resource lock (Phase 5 §2): the text-message rename path performs a
        // provider mutation and must serialize like every other mutation.
        const ran = await runWithLock(userId, `${provider.id}:${state.id}`, env, async () => {
          let res;
          if (provider.type === 'do') {
            const rq = actionAdapterFor('do').rename(state.id, name);
            res = await apiRequest(provider, rq.path, rq.method, rq.body, env);
            if (!res.error && res.action?.id) await pollDoAction(provider, state.id, res.action.id, env, 8000);
          } else if (provider.type === 'aws') {
            // EC2: نام = تگ Name؛ شناسه‌ی نمونه هرگز تغییر نمی‌کند
            res = await ec2Query(provider, env, 'CreateTags', { 'ResourceId.1': state.id, 'Tag.1.Key': 'Name', 'Tag.1.Value': name });
          } else {
            const rq = actionAdapterFor('linode').rename(state.id, name);
            res = await apiRequest(provider, rq.path, rq.method, rq.body, env);
          }
          if (res.error) return editTelegramMessage(chatId, mid, (en?`❌ Rename could not be confirmed. Review the server and operation receipt before retrying.`:`❌ خطا:\n${res.message}`), env, [[{ text: en?"🔙 Back":"🔙 بازگشت", callback_data: await cbInfo(userId, provider.id, state.id, env) }]]);
          await addAudit(userId, env, { a: 'rename', id: state.id, p: provider.type, to: name });
          await showDropletInfo(chatId, mid, provider, state.id, env, userId);
        });
        if (!ran) await editTelegramMessage(chatId, mid, (en?`⏳ Another operation is running. The name was not changed.`:"⏳ یک عملیات دیگر برای این سرور در حال اجراست. تغییر نام انجام نشد؛ دوباره تلاش کنید."), env, [[{ text: en?"🔙 Back":"🔙 بازگشت", callback_data: await cbInfo(userId, provider.id, state.id, env) }]]);
        return;
      }
      return;
    }

    // ===================== Callback =====================
    // NOTE: the sealed-token pre-dispatch below may rewrite `text`; parts/tag
    // are (re)computed after it so token callbacks route correctly.
    let parts = text.split('|');
    let tag = parts[0];
    let cbProvider = null; // resolved bound provider for this callback (never the silent active default)
    const needProvider = async (boundPid) => {
      if (isValidCbProviderId(boundPid)) {
        const rp = await resolveCbProvider(userId, boundPid, env);
        if (!rp) {
          await editTelegramMessage(chatId, messageId, (en?`❌ This button expired or belongs to another account. Reopen the server list for that account.`:"❌ این دکمه متعلق به دیتاسنتر دیگری است یا منقضی شده. از لیست همان دیتاسنتر ادامه دهید."), env, [[{ text: en?"📋 Servers":"📋 لیست سرورها", callback_data: "list_droplets" }]]);
          return false;
        }
        cbProvider = rp;
        return true;
      }
      if (provider) return true;
      await editTelegramMessage(chatId, messageId, (botEnglish(env)?"❌ Connect a cloud account first.":"❌ اول یک دیتاسنتر اضافه کنید."), env, [[{ text: (botEnglish(env)?"🌐 Manage accounts":"🌐 مدیریت دیتاسنترها"), callback_data: "manage_dcs" }]]);
      return false;
    };
    const cbP = () => cbProvider || provider;

    if (text === "live_connect") {
      // One-time dashboard bootstrap for the Telegram-authenticated admin.
      // No provider mutation: only mints a short-lived, single-purpose token
      // delivered through this already-trusted private chat.
      // Order is send → mint → edit: the Telegram message_id is known BEFORE
      // the token exists, so metadata is MAC-bound at mint time and no blind
      // patch can ever resurrect a consumed token.
      const panelUrl = env.PANEL_URL || env.DASHBOARD_URL || (await safeKvGet('worker_public_url', env));
      if (!panelUrl || !panelUrl.startsWith('http')) return editTelegramMessage(chatId, messageId, (en?"❌ Open the dashboard in your browser to register its address, then retry.":"❌ آدرس داشبورد مشخص نیست. ابتدا آدرس داشبورد همین ورکر را در مرورگر باز کنید تا آدرس ذخیره شود، بعد دوباره تلاش کنید."), env, [[{ text: (en?"🔙 Main menu":"🔙 منوی اصلی"), callback_data: "main_menu" }]]);
      let aud = '';
      try { aud = new URL(panelUrl).origin; } catch { aud = ''; }
      if (!aud) return editTelegramMessage(chatId, messageId, (en?"❌ Invalid panel address.":"❌ آدرس داشبورد نامعتبر است."), env, [[{ text: (en?"🔙 Main menu":"🔙 منوی اصلی"), callback_data: "main_menu" }]]);
      const mid = await sendTelegramMessage(chatId, (en?"🔗 <b>Secure panel access</b>\n\nCreating a single-use link…" :`🔗 <b>اتصال امن داشبورد</b>\n\nدر حال صدور لینک یک‌بارمصرف…`), env, []);
      if (typeof mid !== 'number') return editTelegramMessage(chatId, messageId, (en?"❌ Could not send the message. Try again.":"❌ ارسال پیام تلگرام ناموفق بود. دوباره تلاش کنید."), env, [[{ text: (en?"🔙 Main menu":"🔙 منوی اصلی"), callback_data: "main_menu" }]]);
      const boot = await mintLiveBootstrap(userId, aud, env, { chat: Number(chatId), msg: mid });
      if (!boot) return editTelegramMessage(chatId, mid, (en?"❌ Unable to create a link. Check ENCRYPTION_KEY.":"❌ صدور لینک اتصال ممکن نشد (ENCRYPTION_KEY روی ورکر تنظیم نشده است؟)."), env, [[{ text: (en?"🔙 Main menu":"🔙 منوی اصلی"), callback_data: "main_menu" }]]);
      const link = `${panelUrl.replace(/\/+$/, '')}/?bootstrap=${boot.token}.${boot.seal}`;
      await addAudit(userId, env, { a: 'live_bootstrap_mint', id: 'NOC-WEB', p: 'webauth' });
      return editTelegramMessage(chatId, mid, (en?"🔗 <b>Secure panel access</b>\n\nUse the button once within 30 minutes to sign in. If the link fails, send /password for a five-minute password.\n⚠️ Never forward this message. Delete it after signing in.":`🔗 <b>اتصال امن داشبورد</b>\n\nروی دکمه زیر بزنید تا بدون وارد کردن رمز وارد پنل شوید:\n\n⏳ این لینک <b>۳۰ دقیقه</b> اعتبار دارد و <b>یک‌بار مصرف</b> است (دکمه را دوبار نزنید).\n\n💡 اگر لینک کار نکرد، دستور <code>/password</code> را بفرستید و رمز ۵ دقیقه‌ای را در پنل وارد کنید.\n⚠️ آن را برای کسی فوروارد نکنید و بعد از اتصال، پیام را پاک کنید.`), env, [[{ text: (en?"🚀 Open panel":"🚀 اتصال به داشبورد"), url: link }]]);
    }
    else if (text === "settings") await showSettings(chatId, messageId, userId, env);
    else if (text === "mon_toggle") {
      const cur = await safeKvGet(`mon_enabled_${userId}`, env);
      await safeKvPut(`mon_enabled_${userId}`, cur === '0' ? '1' : '0', env);
      await showSettings(chatId, messageId, userId, env);
    }
    else if (text === "budget_cycle") {
      const cur = Number(await safeKvGet(`budget_${userId}`, env)) || 0;
      const i = BUDGET_OPTS.indexOf(cur);
      await safeKvPut(`budget_${userId}`, String(BUDGET_OPTS[(i + 1) % BUDGET_OPTS.length]), env);
      await showSettings(chatId, messageId, userId, env);
    }
    else if (text === "manage_dcs") await showDatacentersMenu(chatId, messageId, userId, env, whOrigin);
    else if (text === "add_dc_menu") await showAddDcMenu(chatId, messageId, userId, env);
    else if (text === "aws_tools") await showAwsToolsMenu(chatId, messageId, userId, env);
    else if (text === "aws_add_all") {
      const regionAll = awsDefaultRegion(env);
      if (!awsEnvReady(env)) {
        if (!(await setState(userId, { k: 'aws_keys', stage: 'id', region: regionAll }, env))) return editTelegramMessage(chatId, messageId, "⚠️ ذخیره‌سازی موقت ناموفق بود؛ دوباره تلاش کنید.", env, [[{ text: (en ? "🔙 Back" : "🔙 بازگشت"), callback_data: "manage_dcs" }]]);
        return editTelegramMessage(chatId, messageId, `${en ? "☁️ <b>Add AWS (all regions)</b>\n\nNo Worker credentials configured. Enter keys for this account. Default region · " : "☁️ <b>افزودن AWS (همه ریجن‌ها)</b>\n\nاعتبار AWS روی ورکر تنظیم نشده؛ کلیدهای همین دیتاسنتر را وارد کنید. ریجن فعال پیش‌فرض: "}${awsRegionName(regionAll)}${en ? " (You can change this later.)\n\nSend the <b>Access Key ID</b>. Delete it yourself if still visible." : " (بعداً از «تعویض ریجن AWS» قابل تغییر است).\n\n<b>Access Key ID</b> را ارسال کنید. اگر پیام ماند، خودتان آن را پاک کنید."}`, env, [[{ text: (en ? "❌ Cancel" : "❌ انصراف"), callback_data: "aws_cancel" }]]);
      }
      await editTelegramMessage(chatId, messageId, (en ? "⏳ Checking access…" : "⏳ در حال بررسی دسترسی .."), env, []);
      const probeAll = await ec2Query({ region: regionAll }, env, 'DescribeInstances', { 'MaxResults': '5' });
      if (probeAll.error) return editTelegramMessage(chatId, messageId, `${en ? "❌ AWS connection failed.\n" : "❌ اتصال AWS ناموفق بود:\n"}${probeAll.message}`, env, [[{ text: (en ? "🔑 Register account keys" : "🔑 ثبت کلیدهای این دیتاسنتر"), callback_data: `aws_newdc|${regionAll}` }], [{ text: (en ? "🔙 Back" : "🔙 بازگشت"), callback_data: "manage_dcs" }]]);
      const providersAll = await getProviders(userId, env);
      const newIdAll = `dc_${crypto.randomUUID()}`;
      providersAll.push({ id: newIdAll, type: 'aws', name: nextProviderName(providersAll, 'aws'), region: regionAll, regions: AWS_REGIONS.map(r => r.s) });
      const savedAll = await saveProviders(userId, providersAll, env);
      if (!savedAll) return editTelegramMessage(chatId, messageId, (en ? "❌ Could not save to KV." : "❌ ذخیره در KV ناموفق بود."), env, [[{ text: (en ? "🔙 Back" : "🔙 بازگشت"), callback_data: "manage_dcs" }]]);
      if (!(await safeKvPut(`active_provider_${userId}`, newIdAll, env))) return editTelegramMessage(chatId, messageId, (en ? "❌ Account saved but activation failed. Activate it in Accounts." : "❌ دیتاسنتر ذخیره شد ولی فعال‌سازی ناموفق بود؛ از «🌐 مدیریت دیتاسنترها» آن را فعال کنید."), env, [[{ text: (en ? "🔙 Back" : "🔙 بازگشت"), callback_data: "manage_dcs" }]]);
      return editTelegramMessage(chatId, messageId, `${en ? "✅ Added all AWS regions.\n\n🌍 Active region · " : "✅ دیتاسنتر AWS با همه‌ی ریجن‌ها اضافه شد!\n\n🌍 ریجن فعال: "}${awsRegionName(regionAll)}${en ? "\nChange the region in Accounts." : "\nتعویض ریجن از «🌐 مدیریت دیتاسنترها» ممکن است."}`, env, [[{ text: (en ? "🔙 Main menu" : "🔙 منوی اصلی"), callback_data: "main_menu" }]]);
    }
    else if (text === "aws_health") {
      const listH = (await getProviders(userId, env)).filter(p => p.type === 'aws');
      if (!listH.length) return editTelegramMessage(chatId, messageId, (en ? "ℹ️ No AWS accounts connected." : "ℹ️ هیچ دیتاسنتر AWS متصل نیست."), env, [[{ text: (en ? "🔙 Back" : "🔙 بازگشت"), callback_data: "manage_dcs" }]]);
      await editTelegramMessage(chatId, messageId, (en ? "⏳ Checking AWS credentials with one read per account…" : "⏳ در حال بررسی کلیدهای AWS (یک درخواست خواندنی به هر دیتاسنتر)..."), env, []);
      const checked = listH.slice(0, 10);
      const results = [];
      for (const ap of checked) {
        if (!hasTime(env, 6000)) break;
        const probe = await probeAwsKeyHealth(ap, env);
        if (probe.s === 'ok' || probe.s === 'auth' || probe.s === 'perm' || probe.s === 'error') await saveAwsHealth(ap.id, probe, env);
        const hs = awsHealthOf(ap, probe, env);
        results.push({ id: ap.id, name: ap.name, ...hs });
      }
      if (!results.length) return editTelegramMessage(chatId, messageId, (en ? "⏳ Not enough time to finish. Try again later." : "⏳ زمان کافی برای بررسی نمانده بود؛ کمی بعد دوباره تلاش کنید."), env, [[{ text: (en ? "🔄 Check again" : "🔄 بررسی دوباره"), callback_data: "aws_health" }], [{ text: (en ? "🔙 Back" : "🔙 بازگشت"), callback_data: "manage_dcs" }]]);
      const skipped = listH.length - results.length;
      const out = formatAwsHealthReport(results, skipped, en);
      const kbH = results.filter(r => r.s === 'auth' || r.s === 'broken' || r.s === 'missing').map(r => ([{ text: `${en ? "🔑 Rotate key " : "🔑 چرخش کلید "}${truncate(r.name, 18)}`, callback_data: `aws_rot|${r.id}` }]));
      kbH.push([{ text: (en ? "🔄 Check again" : "🔄 بررسی دوباره"), callback_data: "aws_health" }], [{ text: (en ? "🔙 Accounts" : "🔙 مدیریت دیتاسنترها"), callback_data: "manage_dcs" }]);
      return editTelegramMessage(chatId, messageId, out, env, kbH);
    }
    else if (text === "aws_rotate_pick") {
      const providersRot = (await getProviders(userId, env)).filter(p => p.type === 'aws');
      if (!providersRot.length) return editTelegramMessage(chatId, messageId, (en ? "ℹ️ No AWS accounts connected." : "ℹ️ هیچ دیتاسنتر AWS متصل نیست."), env, [[{ text: (en ? "🔙 Back" : "🔙 بازگشت"), callback_data: "manage_dcs" }]]);
      const kbRot = providersRot.map(p => ([{ text: `${p.name} — ${p.awsKeyId ? maskAwsKeyId(p.awsKeyId) : (en ? "Worker key" : 'کلید ورکر')}`, callback_data: `aws_rot|${p.id}` }]));
      kbRot.push([{ text: (en ? "🔙 Back" : "🔙 بازگشت"), callback_data: "manage_dcs" }]);
      const warnRot = providersRot.some(p => p.awsCredError) ? (en ? "\n\n⚠️ Some account keys could not be decrypted. Verify the encryption key before rotating credentials." : "\n\n⚠️ بعضی دیتاسنترها کلید قابل رمزگشایی ندارند؛ با چرخش کلید دوباره سالم می‌شوند.") : '';
      return editTelegramMessage(chatId, messageId, `${en ? "🔑 <b>Rotate AWS keys</b>\n\nSelect an account. Only its credentials will change. Servers, name and settings stay the same." : "🔑 <b>چرخش کلید AWS</b>\n\nدیتاسنتری را انتخاب کنید که کلیدهای جدید برایش ثبت شود.\nسرورها، نام و تنظیمات دیتاسنتر حفظ می‌شوند؛ فقط جفت کلید عوض می‌شود."}${warnRot}`, env, kbRot);
    }
    else if (text === "aws_regions") {
      if (!(await needProvider())) return;
      if (provider.type !== 'aws') return editTelegramMessage(chatId, messageId, (en ? "ℹ️ Only AWS accounts support switching regions." : "ℹ️ تعویض ریجن فقط برای دیتاسنتر AWS است."), env, [[{ text: (en ? "🔙 Back" : "🔙 بازگشت"), callback_data: "manage_dcs" }]]);
      const regs = (provider.regions && provider.regions.length ? provider.regions : [provider.region]).filter(r => isValidAwsRegion(r));
      const flatRg = regs.map(r => ({ text: `${r === provider.region ? '✅ ' : ''}${awsRegionName(r)} (${r})`, callback_data: `aws_sw|${r}` }));
      const kbRg = chunk2(flatRg);
      if (regs.length < AWS_REGIONS.length) kbRg.push([{ text: (en ? "➕ Add remaining regions" : "➕ افزودن بقیه ریجن‌ها"), callback_data: "aws_add_missing" }]);
      kbRg.push([{ text: (en ? "🔙 Back" : "🔙 بازگشت"), callback_data: "manage_dcs" }]);
      return editTelegramMessage(chatId, messageId, `${en ? "🌍 <b>Active AWS region</b> " : "🌍 <b>ریجن فعال AWS:</b> "}${awsRegionName(provider.region)}${en ? "\n\nChoose a region. Your unfinished flow will be cancelled." : "\n\nبرای جابه‌جایی انتخاب کنید (جریان نیمه‌کاره لغو می‌شود):"}`, env, kbRg);
    }
    else if (tag === "aws_sw") {
      if (!(await needProvider())) return;
      const regionSw = parts[1];
      const regsSw = (provider.type === 'aws' && provider.regions && provider.regions.length ? provider.regions : []).filter(r => isValidAwsRegion(r));
      if (provider.type !== 'aws' || !isValidAwsRegion(regionSw) || !regsSw.includes(regionSw)) {
        return editTelegramMessage(chatId, messageId, (en ? "❌ Invalid region." : "❌ ریجن نامعتبر است."), env, [[{ text: (en ? "🔙 Back" : "🔙 بازگشت"), callback_data: "manage_dcs" }]]);
      }
      if (regionSw === provider.region) return editTelegramMessage(chatId, messageId, `${en ? "🌍 Active region · " : "🌍 ریجن فعال همین حالا "}${awsRegionName(regionSw)} است.`, env, [[{ text: (en ? "🔙 Back" : "🔙 بازگشت"), callback_data: "manage_dcs" }]]);
      const providersSw = await getProviders(userId, env);
      const targetSw = providersSw.find(p => p.id === provider.id);
      if (!targetSw) return editTelegramMessage(chatId, messageId, (en ? "❌ Account not found." : "❌ دیتاسنتر یافت نشد."), env, [[{ text: (en ? "🔙 Back" : "🔙 بازگشت"), callback_data: "manage_dcs" }]]);
      targetSw.region = regionSw;
      if (!(await saveProviders(userId, providersSw, env))) return editTelegramMessage(chatId, messageId, (en ? "❌ Could not save to KV. Region unchanged." : "❌ ذخیره‌سازی KV ناموفق بود؛ تعویض ریجن انجام نشد."), env, [[{ text: (en ? "🔙 Back" : "🔙 بازگشت"), callback_data: "manage_dcs" }]]);
      await clearStateIfAny(userId, env);
      const fresh = await getActiveProvider(userId, env);
      return showMainMenu(chatId, messageId, fresh, env);
    }
    else if (text === "aws_add_missing") {
      if (!(await needProvider())) return;
      if (provider.type !== 'aws') return;
      const providersMiss = await getProviders(userId, env);
      const targetMiss = providersMiss.find(p => p.id === provider.id);
      if (!targetMiss) return;
      const have = new Set([...(targetMiss.regions || []), targetMiss.region].filter(r => isValidAwsRegion(r)));
      for (const r of AWS_REGIONS) have.add(r.s);
      targetMiss.regions = [...have];
      if (!(await saveProviders(userId, providersMiss, env))) return editTelegramMessage(chatId, messageId, (en ? "❌ Could not save to KV. Regions unchanged." : "❌ ذخیره‌سازی KV ناموفق بود؛ ریجن‌ها اضافه نشد."), env, [[{ text: (en ? "🔙 Back" : "🔙 بازگشت"), callback_data: "manage_dcs" }]]);
      return editTelegramMessage(chatId, messageId, `${en ? "✅ Added all regions (" : "✅ همه‌ی ریجن‌ها ("}${targetMiss.regions.length}${en ? ") to this account." : ") به این دیتاسنتر اضافه شد."}`, env, [[{ text: (en ? "🌍 Choose region" : "🌍 انتخاب ریجن"), callback_data: "aws_regions" }], [{ text: (en ? "🔙 Back" : "🔙 بازگشت"), callback_data: "manage_dcs" }]]);
    }
    else if (text.startsWith("add_dc_")) {
      const type = text.substring(7);
      if (type !== 'do' && type !== 'linode' && type !== 'aws') return;
      if (type === 'aws') {
        // AWS credentials are entered for THIS datacenter and stored encrypted;
        // the legacy Worker secrets remain a fallback for older records.
        return editTelegramMessage(chatId, messageId, en?"☁️ <b>Add AWS account</b>\n\nChoose a region. Enter the access key ID and secret in separate messages when prompted. Keys are encrypted for storage. Delete any credential message that remains visible.":`☁️ <b>افزودن دیتاسنتر AWS</b>

🔐 کلیدهای دسترسی همین دیتاسنتر را در دو مرحله می‌فرستید؛ پیام‌ها حذف و کلیدها فقط رمزنگاری‌شده در KV ذخیره می‌شوند.
(نصب‌های قدیمی بدون کلید، از Secrets ورکر استفاده می‌کنند.)

ریجن را انتخاب کنید:`, env, awsRegionButtons(en));
      }
      if (!(await setState(userId, { k: 'add_dc', type }, env))) {
        return editTelegramMessage(chatId,messageId,en?'⚠️ Could not start setup. Do not send a token. Try again from Accounts.':'⚠️ راه‌اندازی شروع نشد. توکن نفرستید. از مدیریت حساب‌ها دوباره تلاش کنید.',env,
          [[{text:en?'🔙 Accounts':'🔙 حساب‌ها',callback_data:'manage_dcs'}]]);
      }
      await editTelegramMessage(chatId, messageId, (en?`🔧 Send your ${type==="do"?"DigitalOcean":"Linode"} API token now.\n\n🔒 The bot will attempt to delete the token message. Delete it yourself if it remains visible. Use /cancel to stop.`:`${en ? "🔧 Send your " : "🔧 لطفاً توکن API "}${type.toUpperCase()}${en ? " API token.\n\n🔒 The bot will try to delete your token message after reading it." : " خود را ارسال کنید:\n\n🔒 ربات برای حذف پیام تلاش می‌کند. اگر پیام ماند، خودتان آن را پاک کنید."}`), env, [[{ text: (en?"❌ Cancel":"❌ انصراف"), callback_data: "manage_dcs" }]]);
    }
    else if (tag === "aws_newdc") {
      const region = parts[1];
      if (!isValidAwsRegion(region)) return editTelegramMessage(chatId, messageId, (en ? "❌ Invalid region." : "❌ ریجن نامعتبر است."), env, [[{ text: (en ? "🔙 Back" : "🔙 بازگشت"), callback_data: "manage_dcs" }]]);
      if (!(await setState(userId, { k: 'aws_keys', stage: 'id', region }, env))) return editTelegramMessage(chatId, messageId, (en?`⚠️ Temporary storage failed. Try again.`:"⚠️ ذخیره‌سازی موقت ناموفق بود؛ دوباره تلاش کنید."), env, [[{ text: en?"🔙 Back":"🔙 بازگشت", callback_data: "manage_dcs" }]]);
      return editTelegramMessage(chatId, messageId, en?`🔑 <b>AWS · ${awsRegionName(region)}</b>\n\nSend your <b>Access Key ID</b> (e.g. <code>AKIA…</code>). Delete the message if it remains visible.`:`${en ? "🔑 <b>AWS credentials — " : "🔑 <b>کلیدهای AWS — "}${awsRegionName(region)}${en ? "</b>\n\nSend your <b>Access Key ID</b> (e.g. <code>AKIA…</code>).\n\n🔒 The bot will try to delete your next message." : "</b>\n\n<b>Access Key ID</b> را ارسال کنید (نمونه: <code>AKIA…</code>).\n\n🔒 ربات برای حذف پیام تلاش می‌کند. اگر پیام ماند، خودتان آن را پاک کنید."}`, env, [[{ text: (en?"❌ Cancel":"❌ انصراف"), callback_data: "aws_cancel" }]]);
    }
    else if (tag === "aws_rot") {
      const rotTargetId = parts[1] || '';
      if (!isValidProviderId(rotTargetId)) return editTelegramMessage(chatId, messageId, (en?`❌ Invalid account ID.`:"❌ شناسه دیتاسنتر نامعتبر است."), env, [[{ text: en?"🔙 Back":"🔙 بازگشت", callback_data: "manage_dcs" }]]);
      const rotTarget = (await getProviders(userId, env)).find(p => p.id === rotTargetId && p.type === 'aws');
      if (!rotTarget) return editTelegramMessage(chatId, messageId, (en?`❌ AWS account not found.`:"❌ دیتاسنتر AWS یافت نشد."), env, [[{ text: en?"🔙 Back":"🔙 بازگشت", callback_data: "manage_dcs" }]]);
      if (!(await setState(userId, { k: 'aws_keys', stage: 'id', mode: 'rotate', providerId: rotTarget.id, region: rotTarget.region }, env))) {
        return editTelegramMessage(chatId, messageId, (en?`⚠️ Temporary storage failed. Try again.`:"⚠️ ذخیره‌سازی موقت ناموفق بود؛ دوباره تلاش کنید."), env, [[{ text: en?"🔙 Back":"🔙 بازگشت", callback_data: "manage_dcs" }]]);
      }
      return editTelegramMessage(chatId, messageId, (en?`🔑 <b>Rotate AWS credentials · ${escapeHtml(rotTarget.name)}</b>\nCurrent ID: <code>${escapeHtml(maskAwsKeyId(rotTarget.awsKeyId))}</code>\nRegion: ${awsRegionName(rotTarget.region)}\nSend the new Access Key ID. Existing credentials stay in place until verification. Delete your message if still visible.`:`${en ? "🔑 <b>Rotate AWS keys — " : "🔑 <b>چرخش کلید AWS — "}${escapeHtml(rotTarget.name)}${en ? "</b>\n\n🔑 Current key · <code>" : "</b>\n\n🔑 کلید فعلی: <code>"}${escapeHtml(maskAwsKeyId(rotTarget.awsKeyId))}${en ? "</code>\n🌍 Region · " : "</code>\n🌍 ریجن: "}${awsRegionName(rotTarget.region)}${en ? "\n\nSend the new <b>Access Key ID</b> (e.g. <code>AKIA…</code>).\n\n🔒 The current key stays active until verification. The bot will try to delete your message." : "\n\n<b>Access Key ID جدید</b> را ارسال کنید (نمونه: <code>AKIA…</code>).\n\n🔒 کلید قبلی تا تأیید کلید جدید سر جایش می‌ماند؛ ربات برای حذف پیام تلاش می‌کند. اگر پیام ماند، خودتان آن را پاک کنید."}`), env, [[{ text: en?"❌ Cancel":"❌ انصراف", callback_data: "aws_cancel" }]]);
    }
    else if (tag === "aws_cancel") {
      await clearState(userId, env);
      await showDatacentersMenu(chatId, messageId, userId, env, whOrigin);
      return;
    }
    else if (tag === "aws_region") {
      const region = parts[1];
      if (!isValidAwsRegion(region)) return editTelegramMessage(chatId, messageId, (en ? "❌ Invalid region." : "❌ ریجن نامعتبر است."), env, [[{ text: (en ? "🔙 Back" : "🔙 بازگشت"), callback_data: "manage_dcs" }]]);
      if (!awsEnvReady(env)) return editTelegramMessage(chatId, messageId, (en ? "❌ Configure AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY in Worker Secrets." : "❌ اعتبار AWS روی ورکر تنظیم نشده است.\n\nدر Secrets ورکر <code>AWS_ACCESS_KEY_ID</code> و <code>AWS_SECRET_ACCESS_KEY</code> را بگذارید و دوباره تلاش کنید."), env, [[{ text: (en ? "🔙 Back" : "🔙 بازگشت"), callback_data: "manage_dcs" }]]);
      await editTelegramMessage(chatId, messageId, (en ? "⏳ Checking access…" : "⏳ در حال بررسی دسترسی .."), env, []);
      const probe = await ec2Query({ region }, env, 'DescribeInstances', { 'MaxResults': '5' });
      if (probe.error) return editTelegramMessage(chatId, messageId, `${en ? "❌ AWS connection failed.\n" : "❌ اتصال AWS ناموفق بود:\n"}${probe.message}`, env, [[{ text: (en ? "🔙 Back" : "🔙 بازگشت"), callback_data: "manage_dcs" }]]);
      const providers = await getProviders(userId, env);
      const newId = `dc_${crypto.randomUUID()}`;
      providers.push({ id: newId, type: 'aws', name: nextProviderName(providers, 'aws'), region });
      const saved = await saveProviders(userId, providers, env);
      if (!saved) return editTelegramMessage(chatId, messageId, (en ? "❌ Could not save to KV." : "❌ ذخیره در KV ناموفق بود."), env, [[{ text: (en ? "🔙 Back" : "🔙 بازگشت"), callback_data: "manage_dcs" }]]);
      if (!(await safeKvPut(`active_provider_${userId}`, newId, env))) return editTelegramMessage(chatId, messageId, (en ? "❌ Account saved but activation failed. Activate it in Accounts." : "❌ دیتاسنتر ذخیره شد ولی فعال‌سازی ناموفق بود؛ از «🌐 مدیریت دیتاسنترها» آن را فعال کنید."), env, [[{ text: (en ? "🔙 Back" : "🔙 بازگشت"), callback_data: "manage_dcs" }]]);
      return editTelegramMessage(chatId, messageId, `${en ? "✅ AWS account active (" : "✅ دیتاسنتر AWS فعال شد! ("}${awsRegionName(region)}${en ? ")\n\nℹ️ Network and key pair settings come from Secrets or the default VPC. No new security group will be created." : ")\n\nℹ️ شبکه و Key Pair هنگام ساخت سرور از Secrets (اختیاری) یا VPC پیش‌فرض کشف می‌شوند؛ هیچ Security Group جدیدی ساخته نمی‌شود."}`, env, [[{ text: (en ? "🔙 Main menu" : "🔙 منوی اصلی"), callback_data: "main_menu" }]]);
    }
    else if (text.startsWith("switch_dc_")) {
      const id = text.substring(10);
      if (!isValidProviderId(id)) return editTelegramMessage(chatId, messageId, (en ? "❌ Invalid account ID." : "❌ شناسه دیتاسنتر نامعتبر است."), env, [[{ text: (en ? "🔙 Back" : "🔙 بازگشت"), callback_data: "manage_dcs" }]]);
      const providers = await getProviders(userId, env);
      const target = providers.find(p => p.id === id);
      if (!target) return editTelegramMessage(chatId, messageId, (en ? "❌ Account not found." : "❌ دیتاسنتر یافت نشد."), env, [[{ text: (en ? "🔙 Back" : "🔙 بازگشت"), callback_data: "manage_dcs" }]]);
      if (!(await safeKvPut(`active_provider_${userId}`, id, env))) return editTelegramMessage(chatId, messageId, (en ? "❌ Could not save the new account selection." : "❌ ذخیره‌سازی KV ناموفق بود؛ جابه‌جایی انجام نشد."), env, [[{ text: (en ? "🔙 Back" : "🔙 بازگشت"), callback_data: "manage_dcs" }]]);
      await clearStateIfAny(userId, env); // ایندکس‌های کاتالوگ بین پرووایدرها فرق دارد
      await showMainMenu(chatId, messageId, target, env);
    }
    else if (text.startsWith("dashsw_")) {
      const id = text.substring(7);
      if (!isValidProviderId(id)) return editTelegramMessage(chatId, messageId, (en ? "❌ Invalid account ID." : "❌ شناسه دیتاسنتر نامعتبر است."), env, [[{ text: (en ? "📊 Dashboard" : "📊 داشبورد"), callback_data: "all_status" }]]);
      const providers = await getProviders(userId, env);
      const target = providers.find(q => q.id === id);
      if (!target) return editTelegramMessage(chatId, messageId, (en ? "❌ Account not found." : "❌ دیتاسنتر یافت نشد."), env, [[{ text: (en ? "📊 Dashboard" : "📊 داشبورد"), callback_data: "all_status" }]]);
      if (!(await safeKvPut(`active_provider_${userId}`, id, env))) return editTelegramMessage(chatId, messageId, (en ? "❌ Could not save the new account selection." : "❌ ذخیره‌سازی KV ناموفق بود؛ جابه‌جایی انجام نشد."), env, [[{ text: (en ? "📊 Dashboard" : "📊 داشبورد"), callback_data: "all_status" }]]);
      await clearStateIfAny(userId, env);
      await showDropletList(chatId, messageId, target, env, 1, userId);
    }
    else if (text.startsWith("del_dc_ask_")) {
      const id = text.substring(11);
      if (!isValidProviderId(id)) return;
      const providers = await getProviders(userId, env);
      const t = providers.find(p => p.id === id);
      if (!t) return editTelegramMessage(chatId, messageId, (en ? "❌ Account not found." : "❌ دیتاسنتر یافت نشد."), env, [[{ text: (en ? "🔙 Back" : "🔙 بازگشت"), callback_data: "manage_dcs" }]]);
      await editTelegramMessage(chatId, messageId,
        `${en ? "🗑 Disconnect <b>" : "🗑 حذف دیتاسنتر <b>"}${escapeHtml(t.name)}${en ? "</b>?\n\nThis only removes the bot connection. Your servers and provider account remain unchanged.\n\nContinue?" : "</b>؟\n\nفقط اتصال ربات حذف می‌شود؛ سرورها و حساب شما دست‌نخورده می‌مانند.\n\nمطمئنید؟"}`,
        env, [[{ text: (en ? "🗑 Yes, disconnect" : "🗑 بله، حذف کن"), callback_data: `del_dc_${id}` }], [{ text: (en ? "❌ Cancel" : "❌ انصراف"), callback_data: "manage_dcs" }]]);
    }
    else if (text.startsWith("del_dc_")) {
      const id = text.substring(7);
      if (!isValidProviderId(id)) return;
      let providers = await getProviders(userId, env);
      const target = providers.find(p => p.id === id);
      if (!target) return editTelegramMessage(chatId, messageId, (en ? "❌ Account not found." : "❌ دیتاسنتر یافت نشد."), env, [[{ text: (en ? "🔙 Back" : "🔙 بازگشت"), callback_data: "manage_dcs" }]]);
      providers = providers.filter(p => p.id !== id);
      if (!(await saveProviders(userId, providers, env))) return editTelegramMessage(chatId, messageId, (en ? "❌ Could not save to KV. Removal failed." : "❌ ذخیره‌سازی KV ناموفق بود؛ حذف انجام نشد."), env, [[{ text: (en ? "🔙 Back" : "🔙 بازگشت"), callback_data: "manage_dcs" }]]);
      await purgeDatacenterControlPlane(userId, target, providers, env);
      const active = await safeKvGet(`active_provider_${userId}`, env);
      if (active === id) {
        const okActive = providers.length ? await safeKvPut(`active_provider_${userId}`, providers[0].id, env) : await safeKvDelete(`active_provider_${userId}`, env);
        if (!okActive) return editTelegramMessage(chatId, messageId, (en ? "❌ Could not save to KV. The account list was not updated." : "❌ ذخیره‌سازی KV ناموفق بود؛ دیتاسنتر حذف شد ولی دیتاسنتر فعال به‌روز نشد. از «🌐 مدیریت دیتاسنترها» بررسی کنید."), env, [[{ text: (en ? "🔙 Back" : "🔙 بازگشت"), callback_data: "manage_dcs" }]]);
      }
      await safeKvDelete(awsHealthKey(id), env);
      await safeKvDelete('account_scope_' + await sha256Hex(String(target.token || target.id)), env);
      await clearStateIfAny(userId, env);
      await showDatacentersMenu(chatId, messageId, userId, env, whOrigin);
    }
    else if (text === "list_droplets") { if (await needProvider()) await showDropletList(chatId, messageId, provider, env, 1, userId); }
    else if (text === "all_status") await showDashboard(chatId, messageId, userId, env);
    else if (text.startsWith("list_page_")) {
      const n = Number(text.substring(10));
      if (!Number.isInteger(n) || n < 1 || n > 50) return;
      if (await needProvider()) await showDropletList(chatId, messageId, provider, env, n, userId);
    }
    else if (text === "billing_menu") { if (await needProvider()) await showBilling(chatId, messageId, userId, provider, env); }
    else if (text === "aws_bill_refresh") { if (await needProvider()) await runAwsBillRefresh(chatId, messageId, userId, provider, env); }
    else if (text === "aws_bill_cfg") {
      if (!(await needProvider())) return;
      await setState(userId, { k: 'bill_cfg', step: 'total' }, env);
      await editTelegramMessage(chatId, messageId, (en ? "💳 Send the credit limit in USD (e.g. 119.72)." : `💳 سقف کردیت دلاری را ارسال کنید (مثلاً 119.72):`), env, [[{ text: (en ? "❌ Cancel" : "❌ انصراف"), callback_data: "billing_menu" }]]);
    }
    else if (text === "noop") { /* دکمه اطلاعاتی */ }
    else if (/^(inf|timeline|cip|ask|exe|exec|menu_resize|menu_rebuild|pick_resize|pick_rebuild|snaps|snappg|snapdel|snapdo|snapuse|snapvol|snapvolgo|snapcfg|snapcfgT|snapcfgI|snapcfgK|snaprst|rszf|rszpg)\|[A-Za-z0-9_-]{12}\.[A-Za-z0-9_-]{12}$/.test(text)) {
      // Sealed token callback (`<tag>|<token>.<seal>`): resolve the registry
      // record, verify the wire tag matches the sealed action, then redispatch
      // into the legacy provider-bound path. Any failure rejects safely —
      // never the active provider, never a guess.
      const wtag = text.slice(0, text.indexOf('|'));
      const resolved = await resolveCbToken(userId, wtag, text.slice(wtag.length + 1), null, env);
      const TAG2ACTION = { inf: 'inf', timeline:'timeline', cip: 'cip', ask: 'ask', exe: 'exe', exec: 'exe', menu_resize: 'menu_resize', menu_rebuild: 'menu_rebuild', pick_resize: 'pick_resize', pick_rebuild: 'pick_rebuild', snaps: 'snaps', snappg: 'snappg', snapdel: 'snapdel', snapdo: 'snapdo', snapuse: 'snapuse', snapvol: 'snapvol', snapvolgo: 'snapvolgo', snapcfg: 'snapcfg', snapcfgT: 'snapcfgT', snapcfgI: 'snapcfgI', snapcfgK: 'snapcfgK', snaprst: 'snaprst', rszf: 'rszf', rszpg: 'rszpg' };
      const want = TAG2ACTION[wtag];
      if (!resolved || !want || resolved.action !== want) {
        await editTelegramMessage(chatId, messageId, (en ? "❌ Button expired or belongs to a different account." : "❌ این دکمه منقضی شده یا متعلق به دیتاسنتر دیگری است."), env, [[{ text: (en ? "📋 Servers" : "📋 لیست سرورها"), callback_data: "list_droplets" }]]);
        return;
      }
      if(['exe','exec','pick_resize','pick_rebuild','snapdo','snapuse','snapvolgo','snaprst'].includes(wtag)){const claim=await controlCall(env,userId,resolved.provider.id,{op:'claim',key:'bot-intent:'+text});if(!claim.ok)return editTelegramMessage(chatId,messageId,(en ? "❌ Request already submitted or safety lock unavailable. Check the receipt before retrying." : '❌ این درخواست قبلاً ارسال شده یا قفل ایمنی در دسترس نیست.'),env);}
      // Redispatch with the AUTHENTICATED context (never user-supplied ids).
      const rp = resolved.provider, rs = resolved.serverId, rq = resolved.param;
      if (wtag === 'inf') { await showDropletInfo(chatId, messageId, rp, rs, env, userId); return; }
      if (wtag === 'timeline') { await showBotTimeline(chatId,messageId,userId,rp,rs,env,whOrigin); return; }
      if (wtag === 'cip') {
        const cur = await fetchServerIpStatus(rp, rs, env);
        if (cur.error && cur.status !== 404) {
          await editTelegramMessage(chatId, messageId, `${en ? "❌ Could not check the IP.\n" : "❌ خطا در بررسی IP:\n"}${cur.message}`, env, [[{ text: (en ? "🔄 Retry" : "🔄 تلاش مجدد"), callback_data: await cbCheckIp(userId, rp.id, rs, env) }], [{ text: "🔍 جزئیات سرور", callback_data: await cbInfo(userId, rp.id, rs, env) }]]);
          return;
        }
        const det = await getBasicDetails(rp, rs, env);
        if (det.error) return editTelegramMessage(chatId, messageId, `${en ? "❌ Error\n" : "❌ خطا:\n"}${det.message}`, env, [[{ text: (en ? "🔙 List" : "🔙 لیست"), callback_data: "list_droplets" }]]);
        const txt = renderSingleIpText({ en:botEnglish(env), baseName: det.name || rs, serverId: rs, ip: cur.ip || null, hwLine: "", passPart: "", priceLine: "", timedOut: false });
        await editTelegramMessage(chatId, messageId, txt, env, await singleIpKeyboard(userId, rs, !!cur.ip, rp.id, env));
        return;
      }
      // Action-bearing tokens rewrite into the legacy pipe form for the
      // existing provider-validated consumers below.
      if (wtag === 'ask') text = `ask|${rp.id}|${rq}|${rs}`;
      else if (wtag === 'exe' || wtag === 'exec') {
        // exe param shape is `action[|index]` (cbExec) — split, never swap.
        const exeAct = String(rq == null ? '' : rq).split('|')[0];
        const exeParam = String(rq == null ? '' : rq).split('|').slice(1).join('|') || null;
        text = `exec|${rp.id}|${exeAct}|${rs}${exeParam == null ? '' : '|' + exeParam}`;
      }
      else text = `${want}|${rp.id}|${rs}${rq == null ? '' : '|' + rq}`;
    }
    else if (/^(snapdel|snapdo|snapuse|snapvol|snapvolgo|snaprst)[|_]/.test(text)) {
      return editTelegramMessage(chatId,messageId,(en ? "This button is outdated. Open the snapshot list again." : 'این دکمه قدیمی است. فهرست اسنپ‌شات‌ها را دوباره باز کنید.'),env,[[{text:(en ? "Servers" : 'لیست سرورها'),callback_data:'list_droplets'}]]);
    }
    parts = text.split('|');
    tag = parts[0];
    if (text.startsWith("info|") || text.startsWith("info_")) {
      // Legacy fallback (pre-token buttons still in chats): provider-validated.
      let id, boundPid = null;
      if (text.startsWith("info|")) {
        const segs = text.split("|");
        boundPid = segs[1] || null; id = segs[2] || "";
      } else {
        id = text.substring(5);
      }
      if (!isValidServerId(id)) return editTelegramMessage(chatId, messageId, "❌ شناسه سرور نامعتبر است.", env, [[{ text: (en ? "🔙 List" : "🔙 لیست"), callback_data: "list_droplets" }]]);
      if (boundPid && !isValidCbProviderId(boundPid)) return editTelegramMessage(chatId, messageId, (en ? "❌ Invalid request." : "❌ درخواست نامعتبر است."), env, [[{ text: (en ? "🔙 Back" : "🔙 بازگشت"), callback_data: "main_menu" }]]);
      if (await needProvider(boundPid)) await showDropletInfo(chatId, messageId, cbP(), id, env, userId);
    }
    else if (text.startsWith("checkip|")) {
      // Legacy fallback (pre-token buttons): provider-validated.
      let bp, id;
      {
        const segs = text.split("|");
        const boundPid = segs[1] || null; id = segs[2] || "";
        if (!isValidCbProviderId(boundPid) || !isValidServerId(id)) return editTelegramMessage(chatId, messageId, (en ? "❌ Invalid request." : "❌ درخواست نامعتبر است."), env, [[{ text: (en ? "🔙 Back" : "🔙 بازگشت"), callback_data: "main_menu" }]]);
        if (!(await needProvider(boundPid))) return;
        bp = cbP();
      }
      const cur = await fetchServerIpStatus(bp, id, env);
      if (cur.error && cur.status !== 404) {
        await editTelegramMessage(chatId, messageId, `${en ? "❌ Could not check the IP.\n" : "❌ خطا در بررسی IP:\n"}${cur.message}`, env, [[{ text: (en ? "🔄 Retry" : "🔄 تلاش مجدد"), callback_data: await cbCheckIp(userId, bp.id, id, env) }], [{ text: "🔍 جزئیات سرور", callback_data: await cbInfo(userId, bp.id, id, env) }]]);
        return;
      }
      // Reuse the creation template for a consistent pending/resolved view.
      const det = await getBasicDetails(bp, id, env);
      if (det.error) return editTelegramMessage(chatId, messageId, `${en ? "❌ Error\n" : "❌ خطا:\n"}${det.message}`, env, [[{ text: (en ? "🔙 List" : "🔙 لیست"), callback_data: "list_droplets" }]]);
      const nm = det.name || id;
      const txt = renderSingleIpText({ en:botEnglish(env), baseName: nm, serverId: id, ip: cur.ip || null, hwLine: "", passPart: "", priceLine: "", timedOut: false });
      await editTelegramMessage(chatId, messageId, txt, env, await singleIpKeyboard(userId, id, !!cur.ip, bp.id, env));
    }
    else if (tag === "ask") {
      let action, id, boundPid = null;
      if (parts.length >= 4 && isValidCbProviderId(parts[1])) { boundPid = parts[1]; action = parts[2]; id = parts[3]; }
      else { action = parts[1]; id = parts[2]; }
      if (!(await needProvider(boundPid))) return;
      if (!isValidServerId(id)) return editTelegramMessage(chatId, messageId, (en ? "❌ Invalid request." : "❌ درخواست نامعتبر است."), env, [[{ text: (en ? "🔙 Back" : "🔙 بازگشت"), callback_data: "main_menu" }]]);
      if (boundPid) {
        // Operate on the validated callback provider, with matching pv binding.
        const bp2 = cbP();
        if (action === 'rename') {
          await setState(userId, { k: 'rename', id, pv: pvKey(bp2) }, env);
          return editTelegramMessage(chatId, messageId, `${en ? "✏️ Send the new server name (" : "✏️ نام جدید سرور را ارسال کنید ("}${nameHint(bp2.type, en)}):`, env, [[{ text: (en ? "❌ Cancel" : "❌ انصراف"), callback_data: await cbInfo(userId, bp2.id, id, env) }]]);
        }
        if (!ALLOWED_ACTIONS.includes(action)) return editTelegramMessage(chatId, messageId, (en ? "❌ Invalid request." : "❌ درخواست نامعتبر است."), env, [[{ text: (en ? "🔙 Back" : "🔙 بازگشت"), callback_data: "main_menu" }]]);
        if (action === 'destroy') return startDestroyConfirm(chatId, messageId, userId, bp2, id, env);
        let extra2 = "";
        if (action === 'password_reset' && bp2.type === 'aws') {
          return editTelegramMessage(chatId, messageId, (en ? "ℹ️ AWS uses the key pair selected at launch. A root password reset is unavailable." : "ℹ️ در AWS ورود با Key Pair انجام می‌شود و «ریست رمز Root» وجود ندارد.\n\nبرای دسترسی، از همان کلیدی که هنگام ساخت انتخاب شد استفاده کنید."), env, [[{ text: (en ? "🔙 Back" : "🔙 بازگشت"), callback_data: await cbInfo(userId, bp2.id, id, env) }]]);
        }
        if (action === 'password_reset') {
          extra2 = bp2.type === 'do'
            ? (en ? "ℹ️ DigitalOcean will power-cycle the server and email the new password to the account owner." : "ℹ️ رمز جدید به ایمیل حساب DigitalOcean ارسال می‌شود و سرور یک بار power-cycle می‌شود.")
            : (en ? "ℹ️ The Linode must be off. The new password will be shown here." : "ℹ️ در Linode سرور باید خاموش باشد؛ رمز جدید همین‌جا نمایش داده می‌شود.");
        } else if (action === 'snapshot' && bp2.type === 'do') extra2 = en ? "ℹ️ DigitalOcean snapshot storage costs extra. This can take several minutes." : "ℹ️ اسنپ‌شات DO هزینه‌ی ذخیره‌سازی دارد و ممکن است چند دقیقه طول بکشد.";
        else if (action === 'snapshot' && bp2.type === 'aws') extra2 = en ? "ℹ️ All attached EBS volumes will be snapshotted. Storage charges apply." : "ℹ️ از همه‌ی والیوم‌های EBS متصل به نمونه اسنپ‌شات گرفته می‌شود (هزینه‌ی ذخیره‌سازی دارد).";
        await showConfirmAction(chatId, messageId, action, id, extra2, null, env, bp2.id, userId);
        return;
      }
      if (action === 'rename') {
        await setState(userId, { k: 'rename', id, pv }, env);
        return editTelegramMessage(chatId, messageId, `${en ? "✏️ Send the new server name (" : "✏️ نام جدید سرور را ارسال کنید ("}${nameHint(provider.type, en)}):`, env, [[{ text: (en ? "❌ Cancel" : "❌ انصراف"), callback_data: await cbInfo(userId, provider.id, id, env) }]]);
      }
      if (!ALLOWED_ACTIONS.includes(action)) return editTelegramMessage(chatId, messageId, (en ? "❌ Invalid request." : "❌ درخواست نامعتبر است."), env, [[{ text: (en ? "🔙 Back" : "🔙 بازگشت"), callback_data: "main_menu" }]]);
      if (action === 'destroy') return startDestroyConfirm(chatId, messageId, userId, provider, id, env);
      let extra = "";
      if (action === 'password_reset' && provider.type === 'aws') {
        return editTelegramMessage(chatId, messageId, (en ? "ℹ️ AWS uses the key pair selected at launch. A root password reset is unavailable." : "ℹ️ در AWS ورود با Key Pair انجام می‌شود و «ریست رمز Root» وجود ندارد.\n\nبرای دسترسی، از همان کلیدی که هنگام ساخت انتخاب شد استفاده کنید."), env, [[{ text: (en ? "🔙 Back" : "🔙 بازگشت"), callback_data: await cbInfo(userId, provider.id, id, env) }]]);
      }
      if (action === 'password_reset') {
        extra = provider.type === 'do'
          ? (en ? "ℹ️ DigitalOcean will power-cycle the server and email the new password to the account owner." : "ℹ️ رمز جدید به ایمیل حساب DigitalOcean ارسال می‌شود و سرور یک بار power-cycle می‌شود.")
          : (en ? "ℹ️ The Linode must be off. The new password will be shown here." : "ℹ️ در Linode سرور باید خاموش باشد؛ رمز جدید همین‌جا نمایش داده می‌شود.");
      } else if (action === 'snapshot' && provider.type === 'do') extra = en ? "ℹ️ DigitalOcean snapshot storage costs extra. This can take several minutes." : "ℹ️ اسنپ‌شات DO هزینه‌ی ذخیره‌سازی دارد و ممکن است چند دقیقه طول بکشد.";
      else if (action === 'snapshot' && provider.type === 'aws') extra = en ? "ℹ️ All attached EBS volumes will be snapshotted. Storage charges apply." : "ℹ️ از همه‌ی والیوم‌های EBS متصل به نمونه اسنپ‌شات گرفته می‌شود (هزینه‌ی ذخیره‌سازی دارد).";
      await showConfirmAction(chatId, messageId, action, id, extra, null, env, provider.id, userId);
    }
    else if (tag === "exec") {
      let action, id, param, boundPid = null;
      if (parts.length >= 5 && isValidCbProviderId(parts[1])) { boundPid = parts[1]; action = parts[2]; id = parts[3]; param = parts.slice(4).join("|") || null; }
      else if (parts.length >= 4 && isValidCbProviderId(parts[1]) && ALLOWED_ACTIONS.includes(parts[2])) { boundPid = parts[1]; action = parts[2]; id = parts[3]; param = null; }
      else { action = parts[1]; id = parts[2]; param = parts.slice(3).join("|") || null; }
      if (!(await needProvider(boundPid))) return;
      const execProvider = cbP();
      if (!ALLOWED_ACTIONS.includes(action)||!actionTargetAllowed(execProvider?.type,action,id)) {
        return editTelegramMessage(chatId, messageId, (en ? "❌ Invalid request." : "❌ درخواست نامعتبر است."), env, [[{ text: (en ? "🔙 Back" : "🔙 بازگشت"), callback_data: "main_menu" }]]);
      }
      if (action === 'destroy') {
        // حذف فقط با تایید تایپی نام (جریان ask) — اجرای مستقیم همیشه رد می‌شود
        return editTelegramMessage(chatId, messageId, (en ? "❌ Direct deletion is blocked. Confirm with the exact server name." : "❌ حذف مستقیم مجاز نیست. برای حذف، دکمه «🗑 حذف» و تایید نام را استفاده کنید."), env, [[{ text: (en ? "🔙 Back" : "🔙 بازگشت"), callback_data: await cbInfo(userId, provider.id, id, env) }]]);
      }
      // (dedupe claimed globally at callback entry; Phase 3 §12)
      if (action === 'resize' || action === 'rebuild') {
        // Legacy numeric catalog indexes carry no binding: fail closed.
        if (/^[0-9]+$/.test(String(param))) {
          return editTelegramMessage(chatId, messageId, (en ? "⚠️ This request expired. Reopen the server and check its state." : "⚠️ این درخواست منقضی شده است (شناسه‌ی موقت کاتالوگ). لطفاً دوباره انتخاب کنید."), env, [[{ text: (en ? "🔙 Back" : "🔙 بازگشت"), callback_data: await cbInfo(userId, execProvider.id, id, env) }]]);
        }
        const cat = await getCatalog(execProvider, env);
        const rec = action === 'resize' ? resolveSize(cat, param) : resolveImage(cat, param);
        if (!rec) {
          return editTelegramMessage(chatId, messageId, action === 'resize' ? (en ? "❌ Invalid size." : "❌ سایز نامعتبر است.") : (en ? "❌ Invalid operating system." : "❌ سیستم‌عامل نامعتبر است."), env, [[{ text: (en ? "🔙 Back" : "🔙 بازگشت"), callback_data: await cbInfo(userId, execProvider.id, id, env) }]]);
        }
      }
      const ok = await runWithLock(userId, execProvider.id + ':' + id, env, async () => { await executeAction(userId, chatId, messageId, execProvider, action, id, param, env); await settleAccepted(userId, execProvider.id, action, env); });
      if (!ok) await editTelegramMessage(chatId, messageId, (en ? "⏳ Another operation is in progress. Check its receipt before retrying." : "⏳ یک عملیات دیگر برای این سرور در حال اجراست. لطفاً صبر کنید."), env, [[{ text: (en ? "🔙 Back" : "🔙 بازگشت"), callback_data: await cbInfo(userId, execProvider.id, id, env) }]]);
    }
    else if (text.startsWith("menu_resize|") || text.startsWith("menu_resize_")) {
      let id, boundPid = null;
      if (text.startsWith("menu_resize|")) {
        const segs = text.split("|");
        boundPid = segs[1] || null; id = segs[2] || "";
      } else {
        id = text.substring(12);
      }
      if (!isValidServerId(id)) return;
      if (boundPid && !isValidCbProviderId(boundPid)) return;
      if (await needProvider(boundPid)) await showResizeFamilyMenu(chatId, messageId, cbP(), id, env, userId);
    }
    else if (text.startsWith("rszf|") || text.startsWith("rszf_")) {
      let id, fam, boundPid = null;
      if (text.startsWith("rszf|")) {
        const segs = text.split("|");
        boundPid = segs[1] || null; id = segs[2] || ""; fam = segs[3] || "";
        if (!isValidCbProviderId(boundPid)) return editTelegramMessage(chatId, messageId, (en ? "❌ Invalid request." : "❌ درخواست نامعتبر است."), env, [[{ text: (en ? "🔙 Menu" : "🔙 منو"), callback_data: "main_menu" }]]);
        if (!(await needProvider(boundPid))) return;
        const rzP = cbP();
        if (!isValidServerId(id) || !isFamilyKey(rzP.type, fam)) return editTelegramMessage(chatId, messageId, (en ? "❌ Invalid request." : "❌ درخواست نامعتبر است."), env, [[{ text: (en ? "🔙 Menu" : "🔙 منو"), callback_data: "main_menu" }]]);
        await showResizeSizes(chatId, messageId, rzP, id, fam, env, 0, userId);
        return;
      }
      // rszf_<id>_<family>: سایزهای یک خانواده برای تغییر سایز
      if (!(await needProvider())) return;
      const rem = text.substring(5); const idx = rem.lastIndexOf('_');
      if (idx === -1) return;
      id = rem.substring(0, idx); fam = rem.substring(idx + 1);
      if (!isValidServerId(id) || !isFamilyKey(provider.type, fam)) return editTelegramMessage(chatId, messageId, (en ? "❌ Invalid request." : "❌ درخواست نامعتبر است."), env, [[{ text: (en ? "🔙 Menu" : "🔙 منو"), callback_data: "main_menu" }]]);
      await showResizeSizes(chatId, messageId, provider, id, fam, env, 0, userId);
    }
    else if (text.startsWith("rszpg|") || text.startsWith("rszpg_")) {
      let id, fam, page, boundPid = null;
      if (text.startsWith("rszpg|")) {
        const segs = text.split("|");
        boundPid = segs[1] || null; id = segs[2] || ""; fam = segs[3] || ""; page = Number(segs[4]);
        if (!isValidCbProviderId(boundPid)) return editTelegramMessage(chatId, messageId, (en ? "❌ Invalid request." : "❌ درخواست نامعتبر است."), env, [[{ text: (en ? "🔙 Menu" : "🔙 منو"), callback_data: "main_menu" }]]);
        if (!(await needProvider(boundPid))) return;
        const rpP = cbP();
        if (!isValidServerId(id) || !isFamilyKey(rpP.type, fam) || !Number.isInteger(page) || page < 0 || page > 50) return editTelegramMessage(chatId, messageId, (en ? "❌ Invalid request." : "❌ درخواست نامعتبر است."), env, [[{ text: (en ? "🔙 Menu" : "🔙 منو"), callback_data: "main_menu" }]]);
        await showResizeSizes(chatId, messageId, rpP, id, fam, env, page, userId);
        return;
      }
      // ورق‌زدن سایزهای ریسایز
      if (!(await needProvider())) return;
      const rem = text.substring(6); const a = rem.indexOf('_'); const b = rem.lastIndexOf('_');
      if (a === -1 || b === -1 || a === b) return;
      id = rem.substring(0, a); fam = rem.substring(a + 1, b); page = Number(rem.substring(b + 1));
      if (!isValidServerId(id) || !isFamilyKey(provider.type, fam) || !Number.isInteger(page) || page < 0 || page > 50) return editTelegramMessage(chatId, messageId, (en ? "❌ Invalid request." : "❌ درخواست نامعتبر است."), env, [[{ text: (en ? "🔙 Menu" : "🔙 منو"), callback_data: "main_menu" }]]);
      await showResizeSizes(chatId, messageId, provider, id, fam, env, page, userId);
    }
    else if (text.startsWith("menu_rebuild|") || text.startsWith("menu_rebuild_")) {
      let id, boundPid = null;
      if (text.startsWith("menu_rebuild|")) {
        const segs = text.split("|");
        boundPid = segs[1] || null; id = segs[2] || "";
      } else {
        id = text.substring(13);
      }
      if (!isValidServerId(id)) return;
      if (boundPid && !isValidCbProviderId(boundPid)) return;
      if (!(await needProvider(boundPid))) return;
      const rbP = cbP();
      if (rbP.type === 'aws') return editTelegramMessage(chatId, messageId, (en ? "ℹ️ In-place reinstall is unavailable on EC2." : "ℹ️ «نصب مجدد» درجا در EC2 وجود ندارد.\n\nراه امن: از نمونه AMI بگیرید و نمونه‌ی جدید بسازید. حذف نمونه‌ی فعلی فقط با تایید نام انجام می‌شود و جایگزینی نمی‌سازد."), env, [[{ text: (en ? "🔙 Back" : "🔙 بازگشت"), callback_data: await cbInfo(userId, rbP.id, id, env) }]]);
      await showRebuildMenu(chatId, messageId, rbP, id, env, userId);
    }
    else if (text.startsWith("pick_resize|") || text.startsWith("pick_resize_")) {
      let id, sizeParam, boundPid = null;
      if (text.startsWith("pick_resize|")) {
        const segs = text.split("|");
        boundPid = segs[1] || null; id = segs[2] || ""; sizeParam = segs.slice(3).join("|");
      } else {
        if (!(await needProvider())) return;
        const rem = text.substring(12); const idx = rem.indexOf('_');
        if (idx === -1) return;
        id = rem.substring(0, idx); sizeParam = rem.substring(idx + 1);
        if (/^[0-9]+$/.test(String(sizeParam))) {
          return editTelegramMessage(chatId, messageId, (en ? "⚠️ This catalog changed. Reopen the resize menu." : "⚠️ این منو منقضی شده است (کاتالوگ به‌روز شد). لطفاً اندازه را دوباره انتخاب کنید."), env, [[{ text: (en ? "🔙 Back" : "🔙 بازگشت"), callback_data: await cbInfo(userId, provider.id, id, env) }]]);
        }
        const cat = await getCatalog(provider, env);
        const sz = resolveSize(cat, sizeParam);
        if (!isValidServerId(id) || !sz) return editTelegramMessage(chatId, messageId, (en ? "❌ Invalid request." : "❌ درخواست نامعتبر است."), env, [[{ text: (en ? "🔙 Menu" : "🔙 منو"), callback_data: "main_menu" }]]);
        const sizeIdx = sz.s; // stable slug (was: mutable catalog index)
        const extra = `${en ? "Size · <b>" : "سایز: <b>"}${escapeHtml(sz.s)}${en ? "</b>\n🧩 Family · " : "</b>\n🧩 نوع: "}${escapeHtml(familyLabel(provider.type, sizeFamily(provider.type, sz)))}${en ? "\n💾 Resources · " : "\n💾 مشخصات: "}${escapeHtml(sz.n)}${sz.p != null && !sz.n.includes('/mo') ? `
💰 ${en ? "Monthly cost" : "هزینه ماهانه"}: ~$${sz.p}` : ''}` +
          (provider.type === 'do' ? (en ? "\n\nℹ️ Expect downtime. The server will stop, resize and start again." : "\n\nℹ️ سرور خاموش می‌شود، تغییر سایز می‌کند و دوباره روشن می‌شود.") : provider.type === 'aws' ? (en ? "\n\nℹ️ The instance will stop to change type. Verify the original power state is restored." : "\n\nℹ️ نمونه متوقف، نوع آن تغییر و دوباره روشن می‌شود؛ وضعیت پاور قبلی حفظ می‌شود.") : (en ? "\n\nℹ️ Linode will stop, migrate and restart the server. Allow several minutes." : "\n\nℹ️ Linode خودش سرور را خاموش، مهاجرت و دوباره روشن می‌کند (چند دقیقه)."));
        await showConfirmAction(chatId, messageId, 'resize', id, extra, sizeIdx, env, provider.id, userId);
        return;
      }
      if (!isValidCbProviderId(boundPid)) return editTelegramMessage(chatId, messageId, (en ? "❌ Invalid request." : "❌ درخواست نامعتبر است."), env, [[{ text: (en ? "🔙 Menu" : "🔙 منو"), callback_data: "main_menu" }]]);
      if (!(await needProvider(boundPid))) return;
      const pkP = cbP();
      if (/^[0-9]+$/.test(String(sizeParam))) {
        return editTelegramMessage(chatId, messageId, (en ? "⚠️ This catalog changed. Reopen the resize menu." : "⚠️ این منو منقضی شده است (کاتالوگ به‌روز شد). لطفاً اندازه را دوباره انتخاب کنید."), env, [[{ text: (en ? "🔙 Back" : "🔙 بازگشت"), callback_data: await cbInfo(userId, pkP.id, id, env) }]]);
      }
      const cat = await getCatalog(pkP, env);
      const sz = resolveSize(cat, sizeParam);
      if (!isValidServerId(id) || !sz) return editTelegramMessage(chatId, messageId, (en ? "❌ Invalid request." : "❌ درخواست نامعتبر است."), env, [[{ text: (en ? "🔙 Menu" : "🔙 منو"), callback_data: "main_menu" }]]);
      const sizeIdx = sz.s; // stable slug (was: mutable catalog index)
      const extra = `${en ? "Size · <b>" : "سایز: <b>"}${escapeHtml(sz.s)}${en ? "</b>\n🧩 Family · " : "</b>\n🧩 نوع: "}${escapeHtml(familyLabel(pkP.type, sizeFamily(pkP.type, sz)))}${en ? "\n💾 Resources · " : "\n💾 مشخصات: "}${escapeHtml(sz.n)}${sz.p != null && !sz.n.includes('/mo') ? `\n💰 ${en ? "Monthly cost" : "هزینه ماهانه"}: ~$${sz.p}` : ''}` +
        (pkP.type === 'do' ? (en ? "\n\nℹ️ Expect downtime. The server will stop, resize and start again." : "\n\nℹ️ سرور خاموش می‌شود، تغییر سایز می‌کند و دوباره روشن می‌شود.") : pkP.type === 'aws' ? (en ? "\n\nℹ️ The instance will stop to change type. Verify the original power state is restored." : "\n\nℹ️ نمونه متوقف، نوع آن تغییر و دوباره روشن می‌شود؛ وضعیت پاور قبلی حفظ می‌شود.") : (en ? "\n\nℹ️ Linode will stop, migrate and restart the server. Allow several minutes." : "\n\nℹ️ Linode خودش سرور را خاموش، مهاجرت و دوباره روشن می‌کند (چند دقیقه)."));
      await showConfirmAction(chatId, messageId, 'resize', id, extra, sizeIdx, env, pkP.id, userId);
    }
    else if (text.startsWith("pick_rebuild|") || text.startsWith("pick_rebuild_")) {
      let id, imgParam, boundPid = null;
      if (text.startsWith("pick_rebuild|")) {
        const segs = text.split("|");
        boundPid = segs[1] || null; id = segs[2] || ""; imgParam = segs.slice(3).join("|");
      } else {
        if (!(await needProvider())) return;
        const rem = text.substring(13); const idx = rem.indexOf('_');
        if (idx === -1) return;
        id = rem.substring(0, idx); imgParam = rem.substring(idx + 1);
        if (/^[0-9]+$/.test(String(imgParam))) {
          return editTelegramMessage(chatId, messageId, (en ? "⚠️ The image catalog changed. Select the operating system again." : "⚠️ این منو منقضی شده است (کاتالوگ به‌روز شد). لطفاً سیستم‌عامل را دوباره انتخاب کنید."), env, [[{ text: (en ? "🔙 Back" : "🔙 بازگشت"), callback_data: await cbInfo(userId, provider.id, id, env) }]]);
        }
        const cat = await getCatalog(provider, env);
        const img = resolveImage(cat, imgParam);
        if (!isValidServerId(id) || !img) return editTelegramMessage(chatId, messageId, (en ? "❌ Invalid request." : "❌ درخواست نامعتبر است."), env, [[{ text: (en ? "🔙 Menu" : "🔙 منو"), callback_data: "main_menu" }]]);
        const imgIdx = img.s; // stable slug (was: mutable catalog index)
        await showConfirmAction(chatId, messageId, 'rebuild', id, `OS: <b>${escapeHtml(img.s)}${en ? "</b>\n\n⚠️ Reinstalling will erase all server data." : "</b>\n\n⚠️ همه‌ی داده‌های سرور پاک می‌شود."}`, imgIdx, env, provider.id, userId);
        return;
      }
      if (!isValidCbProviderId(boundPid)) return editTelegramMessage(chatId, messageId, (en ? "❌ Invalid request." : "❌ درخواست نامعتبر است."), env, [[{ text: (en ? "🔙 Menu" : "🔙 منو"), callback_data: "main_menu" }]]);
      if (!(await needProvider(boundPid))) return;
      const prP = cbP();
      if (/^[0-9]+$/.test(String(imgParam))) {
        return editTelegramMessage(chatId, messageId, (en ? "⚠️ The image catalog changed. Select the operating system again." : "⚠️ این منو منقضی شده است (کاتالوگ به‌روز شد). لطفاً سیستم‌عامل را دوباره انتخاب کنید."), env, [[{ text: (en ? "🔙 Back" : "🔙 بازگشت"), callback_data: await cbInfo(userId, prP.id, id, env) }]]);
      }
      const cat = await getCatalog(prP, env);
      const img = resolveImage(cat, imgParam);
      if (!isValidServerId(id) || !img) return editTelegramMessage(chatId, messageId, (en ? "❌ Invalid request." : "❌ درخواست نامعتبر است."), env, [[{ text: (en ? "🔙 Menu" : "🔙 منو"), callback_data: "main_menu" }]]);
      const imgIdx = img.s; // stable slug (was: mutable catalog index)
      await showConfirmAction(chatId, messageId, 'rebuild', id, `OS: <b>${escapeHtml(img.s)}${en ? "</b>\n\n⚠️ Reinstalling will erase all server data." : "</b>\n\n⚠️ همه‌ی داده‌های سرور پاک می‌شود."}`, imgIdx, env, prP.id, userId);
    }
    else if (text.startsWith("snaps|") || text.startsWith("snaps_")) {
      let id, boundPid = null;
      if (text.startsWith("snaps|")) {
        const segs = text.split("|");
        boundPid = segs[1] || null; id = segs[2] || "";
      } else {
        id = text.substring(6);
      }
      if (!isValidServerId(id)) return editTelegramMessage(chatId, messageId, "❌ شناسه سرور نامعتبر است.", env, [[{ text: (en ? "🔙 List" : "🔙 لیست"), callback_data: "list_droplets" }]]);
      if (boundPid && !isValidCbProviderId(boundPid)) return editTelegramMessage(chatId, messageId, (en ? "❌ Invalid request." : "❌ درخواست نامعتبر است."), env, [[{ text: (en ? "🔙 Menu" : "🔙 منو"), callback_data: "main_menu" }]]);
      if (await needProvider(boundPid)) await showSnapshots(chatId, messageId, userId, cbP(), id, env, 0);
    }
    else if (text.startsWith("snappg|") || text.startsWith("snappg_")) {
      let id, page, boundPid = null;
      if (text.startsWith("snappg|")) {
        const segs = text.split("|");
        boundPid = segs[1] || null; id = segs[2] || ""; page = Number(segs[3]);
      } else {
        if (!(await needProvider())) return;
        const rem = text.substring(7); const idx = rem.lastIndexOf('_');
        if (idx === -1) return;
        id = rem.substring(0, idx); page = Number(rem.substring(idx + 1));
        if (!isValidServerId(id) || !Number.isInteger(page) || page < 0 || page > 50) {
          return editTelegramMessage(chatId, messageId, (en ? "❌ Invalid request." : "❌ درخواست نامعتبر است."), env, [[{ text: (en ? "🔙 Menu" : "🔙 منو"), callback_data: "main_menu" }]]);
        }
        const stored = await loadSnapList(userId, id, provider, env);
        if (!stored) {
          if (await needProvider()) await showSnapshots(chatId, messageId, userId, provider, id, env, 0);
          return;
        }
        await renderSnapListPage(chatId, messageId, provider, id, stored, page, env, null, userId);
        return;
      }
      if (!isValidCbProviderId(boundPid)) return editTelegramMessage(chatId, messageId, (en ? "❌ Invalid request." : "❌ درخواست نامعتبر است."), env, [[{ text: (en ? "🔙 Menu" : "🔙 منو"), callback_data: "main_menu" }]]);
      if (!(await needProvider(boundPid))) return;
      const pgP = cbP();
      if (!isValidServerId(id) || !Number.isInteger(page) || page < 0 || page > 50) {
        return editTelegramMessage(chatId, messageId, (en ? "❌ Invalid request." : "❌ درخواست نامعتبر است."), env, [[{ text: (en ? "🔙 Menu" : "🔙 منو"), callback_data: "main_menu" }]]);
      }
      const stored = await loadSnapList(userId, id, pgP, env);
      if (!stored || stored.pv !== pvKey(pgP)) {
        if (await needProvider(boundPid)) await showSnapshots(chatId, messageId, userId, cbP(), id, env, 0);
        return;
      }
      await renderSnapListPage(chatId, messageId, pgP, id, stored, page, env, null, userId);
    }
    else if (tag === 'snapdel') {
      const [,boundPid,id,ref] = parts;
      if (!isValidCbProviderId(boundPid) || !(await needProvider(boundPid))) return;
      const delP = cbP();
      const stored = !isValidServerId(id) ? null : await loadSnapList(userId, id, delP, env);
      const snap = stored && resolveSnapshotRef(stored,ref);
      if (!snap || (stored.pv && stored.pv !== pvKey(delP))) {
        if (await needProvider(delP.id)) await showSnapshots(chatId, messageId, userId, cbP(), id, env, 0);
        return;
      }
      const txt = `${en ? "⚠️ <b>Delete snapshot</b>\n\n🗂 <b>" : "⚠️ <b>حذف اسنپ‌شات</b>\n\n🗂 <b>"}${escapeHtml(snap.name)}</b>
<code>${escapeHtml(snap.sub || '')}${en ? "</code>\n\nThis is irreversible. Continue?" : "</code>\n\nاین عمل قابل بازگشت نیست. مطمئنید؟"}`;
      await editTelegramMessage(chatId, messageId, txt, env, [
        [{ text: (en ? "✅ Yes, delete" : "✅ بله، حذف کن"), callback_data: await cbTag(userId, 'snapdo', delP.id, id, ref, env) }],
        [{ text: (en ? "❌ Cancel" : "❌ انصراف"), callback_data: await cbTag(userId, 'snaps', delP.id, id, null, env) }]
      ]);
    }
    else if (tag === 'snapdo') {
      const [,boundPid,id,ref] = parts;
      if (!isValidCbProviderId(boundPid) || !(await needProvider(boundPid))) return;
      const sdoP = cbP();
      const stored = !isValidServerId(id) ? null : await loadSnapList(userId, id, sdoP, env);
      const snap = stored && resolveSnapshotRef(stored,ref);
      if (!snap || (stored.pv && stored.pv !== pvKey(sdoP))) {
        if (await needProvider(sdoP.id)) await showSnapshots(chatId, messageId, userId, cbP(), id, env, 0);
        return;
      }
      // (dedupe claimed globally at callback entry; Phase 3 §12)
      const okRun = await runWithLock(userId, sdoP.id + ':' + id, env, async () => {
        await editTelegramMessage(chatId, messageId, (en ? "⏳ Deleting snapshot…" : "⏳ در حال حذف اسنپ‌شات..."), env, []);
        const del = await deleteSnapshotForServer(sdoP, snap, env);
        if (del.error && del.gone) {
          await showSnapshots(chatId, messageId, userId, sdoP, id, env, 0, (en ? "ℹ️ Snapshot already deleted." : `ℹ️ این اسنپ‌شات قبلاً حذف شده بود. لیست به‌روز شد.`));
          return;
        }
        if (del.error) {
          await editTelegramMessage(chatId, messageId, `${en ? "❌ Error\n" : "❌ خطا:\n"}${del.message}`, env, [[{ text: (en ? "🔙 Back" : "🔙 بازگشت"), callback_data: await cbTag(userId, 'snaps', sdoP.id, id, null, env) }]]);
          return;
        }
        await addAudit(userId, env, { a: 'snapshot', id, p: sdoP.type, to: `del ${snap.id}` });
        await showSnapshots(chatId, messageId, userId, sdoP, id, env, 0, `${en ? "✅ Snapshot <b>" : "✅ اسنپ‌شات <b>"}${escapeHtml(snap.name)}${en ? "</b> deleted." : "</b> حذف شد."}`);
      });
      if (!okRun) await editTelegramMessage(chatId, messageId, (en ? "⏳ Another operation is in progress. Check its receipt before retrying." : "⏳ یک عملیات دیگر برای این سرور در حال اجراست. لطفاً صبر کنید."), env, [[{ text: (en ? "🔙 Back" : "🔙 بازگشت"), callback_data: await cbTag(userId, 'snaps', sdoP.id, id, null, env) }]]);
    }
    else if (tag === 'snapuse') {
      const [,boundPid,id,ref] = parts;
      if (!isValidCbProviderId(boundPid) || !(await needProvider(boundPid))) return;
      const suP = cbP();
      if (suP.type !== 'do') return editTelegramMessage(chatId, messageId, (en ? "❌ Creating from a snapshot is currently available only on DigitalOcean." : "❌ ساخت از اسنپ‌شات فعلاً فقط برای DigitalOcean است."), env, [[{ text: (en ? "🔙 Main menu" : "🔙 منوی اصلی"), callback_data: "main_menu" }]]);
      const stored = !isValidServerId(id) ? null : await loadSnapList(userId, id, suP, env);
      const snap = stored && resolveSnapshotRef(stored,ref);
      if (!snap || !snap.region || (stored.pv && stored.pv !== pvKey(suP))) {
        if (await needProvider(suP.id)) await showSnapshots(chatId, messageId, userId, cbP(), id, env, 0);
        return;
      }
      const baseCat = await loadWizCat(userId, env);
      const base = catOk(baseCat) ? baseCat : await getCatalog(suP, env);
      const rr = base.regions.findIndex(r => String(r.s) === String(snap.region));
      if (rr < 0) {
        return editTelegramMessage(chatId, messageId, `${en ? "❌ Snapshot region (<code>" : "❌ ریجن اسنپ‌شات (<code>"}${escapeHtml(snap.region)}${en ? "</code>) is missing from this catalog." : "</code>) در کاتالوگ فعلی نیست."}`, env, [[{ text: (en ? "🔙 Back" : "🔙 بازگشت"), callback_data: await cbTag(userId, 'snaps', suP.id, id, null, env) }]]);
      }
      const images = [...(base.images || [])];
      if (!images.some(x => x.s === String(snap.id))) images.push({ s: String(snap.id), n: `📸 ${snap.name}`, snap: true });
      const ok = await setState(userId, { k: 'wiz', pv: pvKey(suP), stage: 'name', snap: { image: String(snap.id), region: String(snap.region), ridx: String(rr) } }, env);
      if (!ok) return editTelegramMessage(chatId, messageId, (en ? "❌ Could not save to KV." : "❌ ذخیره‌سازی KV ناموفق بود."), env, [[{ text: (en ? "🔙 Back" : "🔙 بازگشت"), callback_data: await cbTag(userId, 'snaps', suP.id, id, null, env) }]]);
      const catSaved = await saveWizCat(userId, { regions: base.regions, sizes: base.sizes, images }, env);
      if (!catSaved) { await clearState(userId, env); return editTelegramMessage(chatId, messageId, (en ? "❌ Could not save to KV." : "❌ ذخیره‌سازی KV ناموفق بود."), env, [[{ text: (en ? "🔙 Back" : "🔙 بازگشت"), callback_data: await cbTag(userId, 'snaps', suP.id, id, null, env) }]]); }
      const lockedRegion = base.regions[rr];
      await editTelegramMessage(chatId, messageId, `${en ? "🆕 <b>Create from snapshot</b>\n\n📸 <b>" : "🆕 <b>ساخت سرور از اسنپ‌شات</b>\n\n📸 <b>"}${escapeHtml(snap.name)}${en ? "</b>\n📍 Locked region · " : "</b>\n📍 ریجن قفل شده: "}${escapeHtml(lockedRegion.n)}${en ? " — This snapshot only works here.\n\n🏗 Send a new server name (" : " — اسنپ‌شات فقط همین‌جا کار می‌کند.\n\n🏗 نام سرور جدید را ارسال کنید ("}${nameHint(suP.type, en)}):`, env, [[{ text: (en ? "❌ Cancel" : "❌ لغو"), callback_data: "wx" }]]);
    }
    else if (tag === 'snapvol') {
      const [,boundPid,id,ref] = parts;
      if (!isValidCbProviderId(boundPid) || !(await needProvider(boundPid))) return;
      const svP = cbP();
      if (svP.type !== 'aws') return editTelegramMessage(chatId, messageId, (en ? "❌ Recovery volumes are only available on AWS." : "❌ ساخت والیوم فعلاً فقط برای AWS است."), env, [[{ text: (en ? "🔙 Main menu" : "🔙 منوی اصلی"), callback_data: "main_menu" }]]);
      const stored = !isValidServerId(id) ? null : await loadSnapList(userId, id, svP, env);
      const snap = stored && resolveSnapshotRef(stored,ref);
      if (!snap || (stored.pv && stored.pv !== pvKey(svP))) {
        if (await needProvider(svP.id)) await showSnapshots(chatId, messageId, userId, cbP(), id, env, 0);
        return;
      }
      const det = await awsDescribeInstance(svP, env, id);
      if (det.error || !det.instance) return editTelegramMessage(chatId, messageId, `${en ? "❌ Could not read server details.\n" : "❌ خطا در دریافت اطلاعات سرور:\n"}${det.message || (en ? "Server not found." : 'سرور یافت نشد.')}`, env, [[{ text: (en ? "🔙 Back" : "🔙 بازگشت"), callback_data: await cbTag(userId, 'snaps', svP.id, id, null, env) }]]);
      const az = det.instance.az || null;
      if (!az) return editTelegramMessage(chatId, messageId, (en ? "ℹ️ The instance availability zone is unknown. A compatible volume cannot be created." : "ℹ️ AZ سرور مشخص نیست؛ بدون AZ نمی‌شود والیوم قابل attach ساخت."), env, [[{ text: (en ? "🔙 Back" : "🔙 بازگشت"), callback_data: await cbTag(userId, 'snaps', svP.id, id, null, env) }]]);
      const sizeLine = snap.sizeGb != null ? `${snap.sizeGb}${en ? "GB (snapshot size)" : "GB (همان اندازه اسنپ‌شات)"}` : (en ? "Same size as the snapshot" : 'همان اندازه اسنپ‌شات');
      await editTelegramMessage(chatId, messageId, `${en ? "💽 <b>Create a recovery volume</b>\n\n📸 Snapshot · <b>" : "💽 <b>ساخت والیوم ریکاوری</b>\n\n📸 اسنپ‌شات: <b>"}${escapeHtml(snap.name)}</b>
📍 AZ: <code>${escapeHtml(az)}${en ? "</code> (same zone as instance)\n💾 Size · " : "</code> (همان AZ سرور — شرط attach بعدی)\n💾 اندازه: "}${escapeHtml(sizeLine)}${en ? " · gp3\n\nℹ️ Storage charges apply. Attach the volume manually in the AWS console." : " · نوع gp3\n\nℹ️ والیوم ساخته می‌شود ولی خودکار attach نمی‌شود؛ اتصال را از کنسول AWS انجام دهید."}`, env, [[{ text: (en ? "✅ Create" : "✅ بساز"), callback_data: await cbTag(userId, 'snapvolgo', svP.id, id, ref, env) }, { text: (en ? "❌ Cancel" : "❌ انصراف"), callback_data: await cbTag(userId, 'snaps', svP.id, id, null, env) }]]);
    }
    else if (tag === 'snapvolgo') {
      const [,boundPid,id,ref] = parts;
      if (!isValidCbProviderId(boundPid) || !(await needProvider(boundPid))) return;
      const sgP = cbP();
      if (sgP.type !== 'aws') return editTelegramMessage(chatId, messageId, (en ? "❌ Recovery volumes are only available on AWS." : "❌ ساخت والیوم فعلاً فقط برای AWS است."), env, [[{ text: (en ? "🔙 Main menu" : "🔙 منوی اصلی"), callback_data: "main_menu" }]]);
      const stored = !isValidServerId(id) ? null : await loadSnapList(userId, id, sgP, env);
      const snap = stored && resolveSnapshotRef(stored,ref);
      if (!snap || (stored.pv && stored.pv !== pvKey(sgP))) {
        if (await needProvider(sgP.id)) await showSnapshots(chatId, messageId, userId, cbP(), id, env, 0);
        return;
      }
      // (dedupe claimed globally at callback entry; Phase 3 §12)
      const ok = await runWithLock(userId, sgP.id + ':' + id, env, () => executeAwsVolumeFromSnap(userId, chatId, messageId, sgP, id, snap, env));
      if (!ok) await editTelegramMessage(chatId, messageId, (en ? "⏳ Another operation is in progress. Check its receipt before retrying." : "⏳ یک عملیات دیگر برای این سرور در حال اجراست. لطفاً صبر کنید."), env, [[{ text: (en ? "🔙 Back" : "🔙 بازگشت"), callback_data: await cbTag(userId, 'snaps', sgP.id, id, null, env) }]]);
    }
    else if (text.startsWith("snapcfgT|") || text.startsWith("snapcfgT_")) {
      let id, boundPid = null;
      if (text.startsWith("snapcfgT|")) {
        const segs = text.split("|");
        boundPid = segs[1] || null; id = segs[2] || "";
        if (!isValidCbProviderId(boundPid) || !isValidServerId(id)) return editTelegramMessage(chatId, messageId, (en ? "❌ Invalid request." : "❌ درخواست نامعتبر است."), env, [[{ text: (en ? "🔙 Menu" : "🔙 منو"), callback_data: "main_menu" }]]);
        if (!(await needProvider(boundPid))) return;
      } else {
        if (!(await needProvider())) return;
        id = text.substring(9);
        if (!isValidServerId(id)) return editTelegramMessage(chatId, messageId, (en ? "❌ Invalid request." : "❌ درخواست نامعتبر است."), env, [[{ text: (en ? "🔙 Menu" : "🔙 منو"), callback_data: "main_menu" }]]);
      }
      const sctP = cbP();
      const all = await loadSchedSnap(userId, env);
      const cur = (all[scheduleKey(sctP.id,id)] && all[scheduleKey(sctP.id,id)].pid === sctP.id && all[scheduleKey(sctP.id,id)].type === sctP.type) ? all[scheduleKey(sctP.id,id)] : null;
      if (cur && cur.enabled) {
        cur.enabled = false;
      } else {
        all[scheduleKey(sctP.id,id)] = { pid: sctP.id, type: sctP.type, interval: (cur && cur.interval) || 'weekly', keep: (cur && cur.keep) || 4, enabled: true, lastRun: (cur && cur.lastRun) || null, retryAt: null, lastStatus: (cur && cur.lastStatus) || null };
      }
      if (!(await saveSchedSnap(userId, all, env))) return editTelegramMessage(chatId, messageId, (en ? "❌ Could not save the setting." : "❌ ذخیره‌سازی KV ناموفق بود؛ تنظیم ثبت نشد."), env, [[{ text: (en ? "🔙 Menu" : "🔙 منو"), callback_data: "main_menu" }]]);
      await showSnapCfg(chatId, messageId, userId, sctP, id, env);
    }
    else if (text.startsWith("snapcfgI|") || text.startsWith("snapcfgI_")) {
      let id, boundPid = null;
      if (text.startsWith("snapcfgI|")) {
        const segs = text.split("|");
        boundPid = segs[1] || null; id = segs[2] || "";
        if (!isValidCbProviderId(boundPid) || !isValidServerId(id)) return editTelegramMessage(chatId, messageId, (en ? "❌ Invalid request." : "❌ درخواست نامعتبر است."), env, [[{ text: (en ? "🔙 Menu" : "🔙 منو"), callback_data: "main_menu" }]]);
        if (!(await needProvider(boundPid))) return;
      } else {
        if (!(await needProvider())) return;
        id = text.substring(9);
        if (!isValidServerId(id)) return editTelegramMessage(chatId, messageId, (en ? "❌ Invalid request." : "❌ درخواست نامعتبر است."), env, [[{ text: (en ? "🔙 Menu" : "🔙 منو"), callback_data: "main_menu" }]]);
      }
      const sciP = cbP();
      const all = await loadSchedSnap(userId, env);
      const cur = (all[scheduleKey(sciP.id,id)] && all[scheduleKey(sciP.id,id)].pid === sciP.id && all[scheduleKey(sciP.id,id)].type === sciP.type) ? all[scheduleKey(sciP.id,id)] : null;
      const nx = (cur && cur.interval === 'daily') ? 'weekly' : 'daily';
      all[scheduleKey(sciP.id,id)] = { pid: sciP.id, type: sciP.type, interval: nx, keep: (cur && cur.keep) || 4, enabled: cur ? !!cur.enabled : false, lastRun: (cur && cur.lastRun) || null, retryAt: null, lastStatus: (cur && cur.lastStatus) || null };
      if (!(await saveSchedSnap(userId, all, env))) return editTelegramMessage(chatId, messageId, (en ? "❌ Could not save the setting." : "❌ ذخیره‌سازی KV ناموفق بود؛ تنظیم ثبت نشد."), env, [[{ text: (en ? "🔙 Menu" : "🔙 منو"), callback_data: "main_menu" }]]);
      await showSnapCfg(chatId, messageId, userId, sciP, id, env);
    }
    else if (text.startsWith("snapcfgK|") || text.startsWith("snapcfgK_")) {
      let id, boundPid = null;
      if (text.startsWith("snapcfgK|")) {
        const segs = text.split("|");
        boundPid = segs[1] || null; id = segs[2] || "";
        if (!isValidCbProviderId(boundPid) || !isValidServerId(id)) return editTelegramMessage(chatId, messageId, (en ? "❌ Invalid request." : "❌ درخواست نامعتبر است."), env, [[{ text: (en ? "🔙 Menu" : "🔙 منو"), callback_data: "main_menu" }]]);
        if (!(await needProvider(boundPid))) return;
      } else {
        if (!(await needProvider())) return;
        id = text.substring(9);
        if (!isValidServerId(id)) return editTelegramMessage(chatId, messageId, (en ? "❌ Invalid request." : "❌ درخواست نامعتبر است."), env, [[{ text: (en ? "🔙 Menu" : "🔙 منو"), callback_data: "main_menu" }]]);
      }
      const sckP = cbP();
      const all = await loadSchedSnap(userId, env);
      const cur = (all[scheduleKey(sckP.id,id)] && all[scheduleKey(sckP.id,id)].pid === sckP.id && all[scheduleKey(sckP.id,id)].type === sckP.type) ? all[scheduleKey(sckP.id,id)] : null;
      const order = [2, 4, 8];
      const nx = order[(order.indexOf(cur && cur.keep) + 1) % order.length] || 4;
      all[scheduleKey(sckP.id,id)] = { pid: sckP.id, type: sckP.type, interval: (cur && cur.interval) || 'weekly', keep: nx, enabled: cur ? !!cur.enabled : false, lastRun: (cur && cur.lastRun) || null, retryAt: null, lastStatus: (cur && cur.lastStatus) || null };
      if (!(await saveSchedSnap(userId, all, env))) return editTelegramMessage(chatId, messageId, (en ? "❌ Could not save the setting." : "❌ ذخیره‌سازی KV ناموفق بود؛ تنظیم ثبت نشد."), env, [[{ text: (en ? "🔙 Menu" : "🔙 منو"), callback_data: "main_menu" }]]);
      await showSnapCfg(chatId, messageId, userId, sckP, id, env);
    }
    else if (text.startsWith("snapcfg|") || text.startsWith("snapcfg_")) {
      let id, boundPid = null;
      if (text.startsWith("snapcfg|")) {
        const segs = text.split("|");
        boundPid = segs[1] || null; id = segs[2] || "";
      } else {
        id = text.substring(8);
      }
      if (!isValidServerId(id)) return editTelegramMessage(chatId, messageId, (en ? "❌ Invalid request." : "❌ درخواست نامعتبر است."), env, [[{ text: (en ? "🔙 Menu" : "🔙 منو"), callback_data: "main_menu" }]]);
      if (boundPid && !isValidCbProviderId(boundPid)) return editTelegramMessage(chatId, messageId, (en ? "❌ Invalid request." : "❌ درخواست نامعتبر است."), env, [[{ text: (en ? "🔙 Menu" : "🔙 منو"), callback_data: "main_menu" }]]);
      if (!(await needProvider(boundPid))) return;
      await showSnapCfg(chatId, messageId, userId, cbP(), id, env);
    }
    else if (tag === 'snaprst') {
      const [,boundPid,id,ref] = parts;
      if (!isValidCbProviderId(boundPid) || !(await needProvider(boundPid))) return;
      const srP = cbP();
      const stored = !isValidServerId(id) ? null : await loadSnapList(userId, id, srP, env);
      const snap = stored && stored.restorable && resolveSnapshotRef(stored,ref);
      if (!snap || srP.type !== 'linode' || (stored.pv && stored.pv !== pvKey(srP))) {
        if (await needProvider(srP.id)) await showSnapshots(chatId, messageId, userId, cbP(), id, env, 0);
        return;
      }
      return startRestoreConfirm(chatId, messageId, userId, srP, id, snap, env);
    }
    else if (text === "create_start" || text.startsWith('template:')) {
      if (!(await needProvider())) return;
      if (provider.tokenError || provider.awsInvalid) return editTelegramMessage(chatId, messageId, provider.type === 'aws' ? (en ? "❌ Invalid AWS account settings. Check the region and credentials." : "❌ تنظیمات این دیتاسنتر AWS نامعتبر است (ریجن؟). آن را حذف و دوباره اضافه کنید.") : (en ? "❌ Cannot use this account token." : "❌ توکن این دیتاسنتر قابل استفاده نیست."), env, [[{ text: (en ? "🌐 Accounts" : "🌐 مدیریت دیتاسنترها"), callback_data: "manage_dcs" }]]);
      const catalog = await getCatalog(provider, env);
      const profile=provider.type==='aws'?null:await controlCall(env,userId,'auth',{op:'workspace-profile',action:'read'});
      const templates=(profile?.templates||[]).filter(row=>row.providerId===provider.id);
      const template=templates.find(row=>'template:'+row.id===text);
      let cat=catalog,selection;
      if(text.startsWith('template:')){
        const valid=template&&!catalog?.fallback&&validateCatalogSelection(catalog,template);
        if(!valid?.ok)return editTelegramMessage(chatId,messageId,(en ? "Template incompatible with the current account or catalog." : 'قالب با حساب یا کاتالوگ فعلی سازگار نیست.'),env,[[{text:(en ? "Start over" : 'شروع دوباره'),callback_data:'create_start'}]]);
        // Narrow the wizard to the validated catalog subset. No pinning of credentials or names.
        cat={...catalog,regions:catalog.regions.filter(row=>row.s===valid.region),sizes:[valid.sizeRec],images:[valid.imgRec]};
        selection={r:'0',s:'0',i:'0'};
      }
      const ok = await setState(userId, { k: 'wiz', pv, stage: 'name', selection }, env);
      if (!ok) return editTelegramMessage(chatId, messageId, (en ? "❌ Creation requires KV. Could not save the current step." : "❌ ذخیره‌سازی KV ناموفق بود. جریان ساخت بدون KV ممکن نیست."), env, [[{ text: (en ? "🔙 Menu" : "🔙 منو"), callback_data: "main_menu" }]]);
      const catSaved = await saveWizCat(userId, cat, env);
      if (!catSaved) { await clearState(userId, env); return editTelegramMessage(chatId, messageId, (en ? "❌ Creation requires KV. Could not save the current step." : "❌ ذخیره‌سازی KV ناموفق بود. جریان ساخت بدون KV ممکن نیست."), env, [[{ text: (en ? "🔙 Menu" : "🔙 منو"), callback_data: "main_menu" }]]); }
      const warn = cat.fallback ? (botEnglish(env)?"\n\n⚠️ Live catalog unavailable. Default options without prices are shown.":"\n\n⚠️ کاتالوگ زنده در دسترس نبود؛ لیست پیش‌فرض (بدون قیمت) استفاده می‌شود.") : "";
      const keyboard=template?[]:templates.map(row=>[{text:(botEnglish(env)?"Template · ":'قالب · ')+row.name,callback_data:'template:'+row.id}]);
      keyboard.push([{text:(botEnglish(env)?"❌ Cancel":'❌ لغو'),callback_data:'wx'}]);
      const title=template?`${en ? "Template " : "قالب "}${escapeHtml(template.name)} · ${escapeHtml(template.region)} · ${escapeHtml(template.size)} · ${escapeHtml(template.image)}\n`:'';
      await editTelegramMessage(chatId, messageId, title+(botEnglish(env)?`🏗 Send a server name (${provider.type==='do'?'3–20 lowercase letters, digits or internal hyphens':'3–32 English letters, digits, periods, underscores or hyphens'}).`:`${en ? "🏗 Send the server name (" : "🏗 نام سرور را ارسال کنید ("}${nameHint(provider.type, en)}):`) + warn, env, keyboard);
    }
    else if (tag === "wr") {
      // انتخاب ریجن → انتخاب خانواده‌ی سخت‌افزار (اگر بیش از یک خانواده در این ریجن موجود باشد)
      if (!(await needProvider())) return;
      const wiz = await getWiz(userId, provider, env);
      if (!wiz) return creationExpired(chatId, messageId, userId, env);
      const name = parts[1], ridx = parts[2];
      if (!idxOk(wiz.cat.regions, ridx) || !isValidServerNameFor(provider.type, name)) return creationInvalid(chatId, messageId, userId, env);
      if (provider.type === 'aws' && !wiz.cat.images.length) {
        // بدون لیست ایمیج زنده، ساخت ممکن نیست (UUID/AMI حدس نمی‌زنیم)
        return editTelegramMessage(chatId, messageId, (en ? "❌ Could not load OS images. Check connectivity and permissions, then restart creation." : "❌ لیست قالب‌های OS از API خوانده نشد.\n\nاتصال/اعتبار را بررسی و از «➕ ایجاد سرور» دوباره شروع کنید."), env, [[{ text: (en ? "🔙 Main menu" : "🔙 منوی اصلی"), callback_data: "main_menu" }]]);
      }
      const region = wiz.cat.regions[ridx];
      const fams = availableFamilies(wiz.cat, provider.type, region.s);
      if (fams.length > 1) {
        await editTelegramMessage(chatId, messageId, buildFamilyText(provider.type, name, region, fams, en), env, familyButtons(provider.type, name, ridx, fams, en));
      } else {
        const fam = fams.length ? fams[0].f : null;
        const kb = sizeButtons(wiz.cat, provider.type, name, ridx, fam, 0, en);
        if (!kb) return editTelegramMessage(chatId, messageId, `${en ? "🏗 Name · <code>" : "🏗 نام: <code>"}${escapeHtml(name)}</code> | 📍 ${escapeHtml(region.n)}${en ? "\n\n❌ No compatible plan. Choose another region." : "\n\n❌ سایز سازگار با این ریجن در کاتالوگ پیدا نشد. ریجن دیگری انتخاب کنید."}`, env, sizeEmptyKb(name, ridx, en));
        await editTelegramMessage(chatId, messageId, buildSizeText(provider.type, name, region, fam, en), env, kb);
      }
    }
    else if (tag === "wx_region") {
      // بازگشت به انتخاب منطقه (بدون از دست رفتن نام)
      // (جریان اسنپ‌شات: ریجن قفل می‌ماند — در ادامه همین هندلر)
      if (!(await needProvider())) return;
      const wiz = await getWiz(userId, provider, env);
      if (!wiz) return creationExpired(chatId, messageId, userId, env);
      const name = parts[1];
      if (!isValidServerNameFor(provider.type, name)) return creationInvalid(chatId, messageId, userId, env);
      if (provider.type === 'do' && wiz.snap) {
        return sendSnapRegionPrompt(chatId, messageId, wiz.cat, name, wiz.snap.ridx, env);
      }
      await editTelegramMessage(chatId, messageId, `${en ? "🏗 Name · <code>" : "🏗 نام: <code>"}${escapeHtml(name)}</code>\n${en ? "Choose the region." : "منطقه را انتخاب کنید:"}`, env, regionButtons(wiz.cat, name, en));
    }
    else if (tag === "wt") {
      // انتخاب خانواده → لیست سایزهای همان خانواده
      if (!(await needProvider())) return;
      const wiz = await getWiz(userId, provider, env);
      if (!wiz) return creationExpired(chatId, messageId, userId, env);
      const name = parts[1], ridx = parts[2], fam = parts[3];
      if (!idxOk(wiz.cat.regions, ridx) || !isValidServerNameFor(provider.type, name) || !isFamilyKey(provider.type, fam)) return creationInvalid(chatId, messageId, userId, env);
      const region = wiz.cat.regions[ridx];
      const kb = sizeButtons(wiz.cat, provider.type, name, ridx, fam, 0, en);
      if (!kb) return editTelegramMessage(chatId, messageId, `${en ? "🏗 Name · <code>" : "🏗 نام: <code>"}${escapeHtml(name)}</code> | 📍 ${escapeHtml(region.n)}${en ? "\n\n❌ No compatible plan for this family and region." : "\n\n❌ سایز سازگار با این ریجن در این خانواده پیدا نشد."}`, env, sizeEmptyKb(name, ridx, en));
      await editTelegramMessage(chatId, messageId, buildSizeText(provider.type, name, region, fam, en), env, kb);
    }
    else if (tag === "wspg") {
      // ورق‌زدن لیست سایزهای ویزارد (callback کوتاه، بدون slug)
      if (!(await needProvider())) return;
      const wiz = await getWiz(userId, provider, env);
      if (!wiz) return creationExpired(chatId, messageId, userId, env);
      const name = parts[1], ridx = parts[2];
      const famRaw = parts[3]; const fam = famRaw === '-' ? null : famRaw;
      const page = Number(parts[4]);
      if (!idxOk(wiz.cat.regions, ridx) || !isValidServerNameFor(provider.type, name) || !Number.isInteger(page) || page < 0 || page > 50 || (fam && !isFamilyKey(provider.type, fam))) return creationInvalid(chatId, messageId, userId, env);
      const region = wiz.cat.regions[ridx];
      const kb = sizeButtons(wiz.cat, provider.type, name, ridx, fam, page, en);
      if (!kb) return editTelegramMessage(chatId, messageId, `${en ? "🏗 Name · <code>" : "🏗 نام: <code>"}${escapeHtml(name)}</code> | 📍 ${escapeHtml(region.n)}${en ? "\n\n❌ No compatible plan for this region." : "\n\n❌ سایز سازگار با این ریجن پیدا نشد."}`, env, sizeEmptyKb(name, ridx, en));
      await editTelegramMessage(chatId, messageId, buildSizeText(provider.type, name, region, fam, en), env, kb);
    }
    else if (tag === "ws") {
      if (!(await needProvider())) return;
      const wiz = await getWiz(userId, provider, env);
      if (!wiz) return creationExpired(chatId, messageId, userId, env);
      const name = parts[1], ridx = parts[2], sidx = parts[3];
      if (!idxOk(wiz.cat.regions, ridx) || !idxOk(wiz.cat.sizes, sidx) || !isValidServerNameFor(provider.type, name)) return creationInvalid(chatId, messageId, userId, env);
      if (!sizeFitsRegion(wiz.cat.sizes[sidx], wiz.cat.regions[ridx].s)) return creationInvalid(chatId, messageId, userId, env);
      const sz = wiz.cat.sizes[sidx];
      if (provider.type === 'do' && wiz.snap) {
        if (String(ridx) !== String(wiz.snap.ridx)) return creationInvalid(chatId, messageId, userId, env);
        const snapImgIdx = wiz.cat.images.findIndex(x => x.s === String(wiz.snap.image));
        if (snapImgIdx < 0) return creationInvalid(chatId, messageId, userId, env);
        await editTelegramMessage(chatId, messageId, en?"Enable IPv6?":"🌐 IPv6 فعال شود؟", env, ipv6Buttons(name, ridx, sidx, String(snapImgIdx),en));
        return;
      }
      await editTelegramMessage(chatId, messageId, `🏗 <code>${escapeHtml(name)}</code> | 📍 ${escapeHtml(wiz.cat.regions[ridx].n)}\n🧩 ${escapeHtml(familyLabel(provider.type, sizeFamily(provider.type, sz)))}\n💾 ${escapeHtml(sz.n)}${en ? "\n\nChoose the operating system." : "\n\nسیستم‌عامل را انتخاب کنید:"}`, env, imageButtons(wiz.cat, name, ridx, sidx, en));
    }
    else if (tag === "wi") {
      if (!(await needProvider())) return;
      const wiz = await getWiz(userId, provider, env);
      if (!wiz) return creationExpired(chatId, messageId, userId, env);
      const st = { name: parts[1], r: parts[2], s: parts[3], i: parts[4], v: '1' };
      if (!stOk(wiz.cat, st, provider.type)) return creationInvalid(chatId, messageId, userId, env);
      if (provider.type === 'do' && wiz.snap && String(wiz.snap.ridx) !== String(st.r)) return creationInvalid(chatId, messageId, userId, env);
      if (provider.type === 'aws') {
        // AWS: بدون IPv6/رمز — ابتدا تعداد، سپس resolve شبکه در تایید
        const baseAws = { ...st, v: '0' };
        // Fresh selection has no batch count yet.
        if (!(await saveWiz(userId, { ...wiz, stage: 'count', st: baseAws, pwd: undefined }, env))) return editTelegramMessage(chatId, messageId, (en ? "❌ Could not save. Return to the OS selection." : "❌ ذخیره‌سازی KV ناموفق بود؛ از مرحله‌ی سیستم‌عامل دوباره شروع کنید."), env, [[{ text: (en ? "🔙 Main menu" : "🔙 منوی اصلی"), callback_data: "main_menu" }]]);
        return editTelegramMessage(chatId, messageId, buildCountText('aws', wiz.cat, baseAws, false,en), env, countButtons(baseAws, false,en));
      }
      if (provider.type === 'do') await editTelegramMessage(chatId, messageId, en?"Enable IPv6?":"🌐 IPv6 فعال شود؟", env, ipv6Buttons(st.name, st.r, st.s, st.i,en));
      else await editTelegramMessage(chatId, messageId, en?"Set a root password?":"🔑 رمز عبور Root؟", env, passwordChoiceButtons(st.name, st.r, st.s, st.i, '1',en));
    }
    else if (tag === "wcpick") {
      // انتخاب تعداد (Feature 1) -> تایید نهایی (با resolve شبکه برای AWS)
      if (!(await needProvider())) return;
      const wiz = await getWiz(userId, provider, env);
      if (!wiz) return creationExpired(chatId, messageId, userId, env);
      const baseSt = { name: parts[1], r: parts[2], s: parts[3], i: parts[4], v: parts[5] };
      const hRaw = parts[6];
      const nRaw = parts[7];
      if ((hRaw !== '0' && hRaw !== '1') || !stOk(wiz.cat, baseSt, provider.type)) return creationInvalid(chatId, messageId, userId, env);
      const n = normalizeCount(nRaw);
      if (n == null) {
        // تعداد نامعتبر: state پاک نمی‌شود تا کاربر دوباره تلاش کند
        return editTelegramMessage(chatId, messageId, (en?'❌ Invalid count.\n\n':`${en ? "❌ Invalid count. Choose 1 to " : "❌ تعداد نامعتبر است. عدد ۱ تا "}${MAX_CREATE_COUNT}${en ? " .\n\n" : " انتخاب کنید:\n\n"}`) + buildCountText(provider.type, wiz.cat, baseSt, hRaw === '1',en), env, countButtons(baseSt, hRaw === '1',en));
      }
      if (provider.type === 'do' && wiz.snap && String(wiz.snap.ridx) !== String(baseSt.r)) return creationInvalid(chatId, messageId, userId, env);
      // هاردنینگ: hasPassword ادعاشده با state تطبیق داده می‌شود (جعل callback برای دیدن رمز دیگران بی‌اثر است)
      const hasPwdClaimed = hRaw === '1';
      if (hasPwdClaimed && !wiz.pwd && provider.type !== 'aws') {
        // رمز ادعا شده ولی در KV نیست (منقضی/جعلی) — به مرحله رمز برگردان
        return creationInvalid(chatId, messageId, userId, env);
      }
      await routeCountToConfirm(userId, chatId, messageId, provider, wiz, baseSt, n, hasPwdClaimed, env, true);
    }
    else if (tag === "wkc") {
      // لیست Key Pair های همین ریجن (از کاتالوگ موقت ویزارد؛ ایندکسی و امن)
      if (!(await needProvider())) return;
      const wiz = await getWiz(userId, provider, env);
      if (!wiz || provider.type !== 'aws') return creationExpired(chatId, messageId, userId, env);
      // سازگار با callback قدیمی (بدون count، ۵ بخش) و جدید (با count در انتها، ۶ بخش)
      let st, cntRaw = null;
      if (parts.length >= 6) { st = { name: parts[1], r: parts[2], s: parts[3], i: parts[4], v: '0', c: parts[5] }; cntRaw = parts[5]; }
      else { st = { name: parts[1], r: parts[2], s: parts[3], i: parts[4], v: '0' }; }
      if (cntRaw != null && !isValidCount(cntRaw)) return creationInvalid(chatId, messageId, userId, env);
      if (!stOk(wiz.cat, st, 'aws')) return creationInvalid(chatId, messageId, userId, env);
      const cnt = cntRaw != null ? String(cntRaw) : '1';
      const keys = Array.isArray(wiz.cat.keys) ? wiz.cat.keys.filter(k => isValidKeyName(k)) : [];
      if (!keys.length) return editTelegramMessage(chatId, messageId, (en ? "❌ No key pair found in this region." : "❌ هیچ Key Pair در این ریجن پیدا نشد."), env, [[{ text: (en ? "🔙 Back to confirmation" : "🔙 بازگشت به تایید"), callback_data: wizCb('wi', st.name, st.r, st.s, st.i) }]]);
      const flatKeys = keys.map((k, idx) => ({ text: `${k}`, callback_data: wizCb('wks', st.name, st.r, st.s, st.i, idx, cnt) }));
      const kbKeys = rows1(flatKeys);
      kbKeys.push([{ text: (en ? "🔙 Back to confirmation" : "🔙 بازگشت به تایید"), callback_data: wizCb('wi', st.name, st.r, st.s, st.i) }]);
      return editTelegramMessage(chatId, messageId, `${en ? "🔑 <b>Choose a key pair</b> (region " : "🔑 <b>انتخاب Key Pair</b> (ریجن "}${escapeHtml(provider.region || '')}${en ? ")\n\nNever send a private key (.pem). Only the key name goes to AWS." : ")\n\nکلید خصوصی (.pem) هرگز به ربات داده نمی‌شود؛ فقط نام کلید به AWS فرستاده می‌شود:"}`, env, kbKeys);
    }
    else if (tag === "wks") {
      // ثبت انتخاب Key و بازگشت به تایید نهایی
      if (!(await needProvider())) return;
      const wiz = await getWiz(userId, provider, env);
      if (!wiz || provider.type !== 'aws') return creationExpired(chatId, messageId, userId, env);
      // قدیمی: wks|name|r|s|i|kidx (۶ بخش) — جدید: wks|name|r|s|i|kidx|c (۷ بخش)
      let st, kidx, cntRaw = '1';
      if (parts.length >= 7) { st = { name: parts[1], r: parts[2], s: parts[3], i: parts[4], v: '0', c: parts[6] }; kidx = Number(parts[5]); cntRaw = parts[6]; }
      else { st = { name: parts[1], r: parts[2], s: parts[3], i: parts[4], v: '0' }; kidx = Number(parts[5]); }
      const keys = Array.isArray(wiz.cat.keys) ? wiz.cat.keys.filter(k => isValidKeyName(k)) : [];
      if (cntRaw != null && !isValidCount(cntRaw)) return creationInvalid(chatId, messageId, userId, env);
      // st برای اعتبارسنجی باید c داشته باشد اگر جدید است
      const stForCheck = parts.length >= 7 ? st : st;
      if (!stOk(wiz.cat, stForCheck, 'aws') || !Number.isInteger(kidx) || kidx < 0 || kidx >= keys.length) return creationInvalid(chatId, messageId, userId, env);
      const cur = await loadWizNet(userId, env);
      if (!cur || cur.region !== provider.region || !cur.subnetId) {
        return editTelegramMessage(chatId, messageId, (en ? "❌ Network details expired. Select the OS again." : "❌ اطلاعات شبکه منقضی شده؛ از مرحله سیستم‌عامل دوباره انتخاب کنید."), env, imageButtons(wiz.cat, st.name, st.r, st.s, en));
      }
      cur.keyName = keys[kidx];
      await saveWizNet(userId, cur, env);
      const stFull = { ...stForCheck, c: String(normalizeCount(cntRaw) || 1) };
      if (!(await saveWiz(userId, { ...wiz, stage: 'confirm', st: stFull, pwd: undefined }, env))) return editTelegramMessage(chatId, messageId, (en ? "❌ Selection could not be saved." : "❌ ذخیره‌سازی KV ناموفق بود؛ انتخاب ثبت نشد."), env, [[{ text: (en ? "🔙 Main menu" : "🔙 منوی اصلی"), callback_data: "main_menu" }]]);
      const kbConfirm2 = confirmButtons(stFull, false, botEnglish(env));
      if (keys.length > 1) kbConfirm2.unshift([{ text: `🔑 Key: ${cur.keyName} (${botEnglish(env)?'Change':'تغییر'})`, callback_data: wizCb('wkc', stFull.name, stFull.r, stFull.s, stFull.i, stFull.c) }]);
      return editTelegramMessage(chatId, messageId, buildAwsConfirmText(wiz.cat, stFull, cur, null, botEnglish(env)), env, kbConfirm2);
    }
    else if (tag === "wv") {
      if (!(await needProvider())) return;
      const wiz = await getWiz(userId, provider, env);
      if (!wiz) return creationExpired(chatId, messageId, userId, env);
      const st = { name: parts[1], r: parts[2], s: parts[3], i: parts[4], v: parts[5] };
      if (!stOk(wiz.cat, st, provider.type)) return creationInvalid(chatId, messageId, userId, env);
      await editTelegramMessage(chatId, messageId, en?"Set a root password?":"🔑 رمز عبور Root؟", env, passwordChoiceButtons(st.name, st.r, st.s, st.i, st.v,en));
    }
    else if (tag === "wp") {
      if (!(await needProvider())) return;
      const wiz = await getWiz(userId, provider, env);
      if (!wiz) return creationExpired(chatId, messageId, userId, env);
      const st = { name: parts[2], r: parts[3], s: parts[4], i: parts[5], v: parts[6] };
      if (!stOk(wiz.cat, st, provider.type)) return creationInvalid(chatId, messageId, userId, env);
      if (parts[1] === 'ask') {
        const ok = await saveWiz(userId, { ...wiz, stage: 'pwd', st, pwd: undefined }, env);
        if (!ok) return editTelegramMessage(chatId, messageId, (en ? "❌ Could not save the prompt. Do not send a password. Try again later." : "❌ ذخیره‌سازی KV ناموفق بود؛ برای امنیت، رمز دریافت نمی‌شود. دوباره تلاش کنید."), env, [[{ text: (en ? "🔙 Menu" : "🔙 منو"), callback_data: "main_menu" }]]);
        await editTelegramMessage(chatId, messageId, `${en ? "🔒 Send a password (" : "🔒 رمز عبور را ارسال کنید ("}${PASS_MIN}${en ? " to " : " تا "}${PASS_MAX}${en ? " characters, at least one letter and one digit).\n\n🔒 The bot will try to delete the message after reading it. Delete it yourself if still visible." : " کاراکتر، حداقل یک حرف و یک عدد):\n\n🔒 ربات برای حذف پیام تلاش می‌کند. اگر پیام ماند، خودتان آن را پاک کنید."}`, env, [[{ text: (en ? "❌ Cancel" : "❌ لغو"), callback_data: "wx" }]]);
      } else if (parts[1] === 'skip') {
        const baseSt = { ...st };
        // Fresh selection has no batch count yet.
        if (!(await saveWiz(userId, { ...wiz, stage: 'count', st: baseSt, pwd: undefined }, env))) return editTelegramMessage(chatId, messageId, (en ? "❌ Could not save. Try again later." : "❌ ذخیره‌سازی KV ناموفق بود؛ دوباره تلاش کنید."), env, [[{ text: (en ? "🔙 Main menu" : "🔙 منوی اصلی"), callback_data: "main_menu" }]]);
        await editTelegramMessage(chatId, messageId, buildCountText(provider.type, wiz.cat, baseSt, false,en), env, countButtons(baseSt, false,en));
      }
    }
    else if (tag === "we") {
      if (!(await needProvider())) return;
      const wiz = await getWiz(userId, provider, env);
      if (!wiz) return creationExpired(chatId, messageId, userId, env);
      if(wiz.selection && (wiz.stage!=='confirm'||!wiz.st))return creationInvalid(chatId,messageId,userId,env);
      const stBase = { name: parts[1], r: parts[2], s: parts[3], i: parts[4], v: parts[5] };
      const hasPasswordRaw = parts[6];
      // سازگار با پیام‌های قدیمی (بدون count) و جدید (با count در انتها)
      const cntRaw = parts.length >= 8 ? parts[7] : '1';
      const cnt = normalizeCount(cntRaw);
      if (cnt == null) return creationInvalid(chatId, messageId, userId, env);
      const st = { ...stBase, c: String(cnt) };
      if (provider.type === 'do' && wiz.snap && String(wiz.snap.ridx) !== String(st.r)) return creationInvalid(chatId, messageId, userId, env);
      if ((hasPasswordRaw !== '0' && hasPasswordRaw !== '1') || !stOk(wiz.cat, st, provider.type)) return creationInvalid(chatId, messageId, userId, env);
      // هاردنینگ: اگر رمز ادعا شده ولی در KV نیست، جعلی/منقضی است
      if (hasPasswordRaw === '1' && !wiz.pwd && provider.type !== 'aws') return creationInvalid(chatId, messageId, userId, env);
      // هاردنینگ: st ذخیره‌شده در KV باید با callback بخواند (جلوگیری از جعل تعداد/پلن)
      if (wiz.st && (String(wiz.st.name) !== String(st.name) || String(wiz.st.r) !== String(st.r) || String(wiz.st.s) !== String(st.s) || String(wiz.st.i) !== String(st.i) || String(wiz.st.v) !== String(st.v))) {
        return creationInvalid(chatId, messageId, userId, env);
      }
      // هاردنینگ: count داخل callback به st ذخیره‌شده bind است — جعل ۱→۵
      // (یا هر تغییر دیگری) بدون داشتن همان st در KV رد می‌شود.
      if (wiz.st && wiz.st.c != null && String(wiz.st.c) !== String(st.c)) {
        return creationInvalid(chatId, messageId, userId, env);
      }
      // Catalog-drift binding (Phase 4 §2, AWS): the size/image slugs pinned
      // at confirm time must still resolve to the same slugs. A catalog shift
      // (reorder/AMI refresh) between selection and confirmation fails closed
      // instead of silently building a different machine. States saved before
      // pinning carry no slugs and keep the legacy index behavior.
      if (provider.type === 'aws' && (wiz.stS != null || wiz.stI != null)) {
        const nowS = wiz.cat.sizes[Number(st.s)] ? wiz.cat.sizes[Number(st.s)].s : null;
        const nowI = wiz.cat.images[Number(st.i)] ? wiz.cat.images[Number(st.i)].s : null;
        if ((wiz.stS != null && nowS !== wiz.stS) || (wiz.stI != null && nowI !== wiz.stI)) {
          return creationInvalid(chatId, messageId, userId, env);
        }
      }
      // (dedupe claimed globally at callback entry; Phase 3 §12)
      const execCtx = env.__execCtx || null;
      const ok = await runWithLock(userId, `${provider.id}:create`, env, () => executeCreate(userId, chatId, messageId, provider, st, hasPasswordRaw === '1', wiz, env, execCtx));
      if (!ok) {
        // Busy and uncertain need different answers: only 'busy' means another
        // creation is live; 'uncertain' means a previous result needs review.
        env.__accountScope = await providerScope(provider, env);
        const unc = await controlCall(env, userId, provider.id, { op: 'uncertainty', resource: 'create' });
        if (unc?.ok && unc.uncertain) {
          const opId = escapeHtml(String(unc.uncertain.operationId || ''));
          await editTelegramMessage(chatId, messageId, `${en ? "⚠️ Previous creation outcome unknown (operation <code>" : "⚠️ نتیجهٔ ساخت قبلی نامعلوم است (عملیات: <code>"}${opId}${en ? "</code>).\nCheck the provider console for duplicates before trying again. Review this operation in the panel or send <code>/ack " : "</code>).\nدر کنسول دیتاسنتر بررسی کنید سروری ساخته نشده باشد، سپس در پنل وب عملیات را تأیید کنید یا دستور <code>/ack "}${escapeHtml(provider.id)} create ${opId}${en ? "</code>." : "</code> را بفرستید."}`, env, [[{ text: (en ? "🔙 Main menu" : "🔙 منوی اصلی"), callback_data: "main_menu" }]]);
        } else {
          await editTelegramMessage(chatId, messageId, (en ? "⏳ Another creation is in progress." : "⏳ یک ساخت سرور دیگر در جریان است. لطفاً چند لحظه صبر کنید."), env, [[{ text: (en ? "🔙 Main menu" : "🔙 منوی اصلی"), callback_data: "main_menu" }]]);
        }
      }
    }
    else if (text === "wx") {
      await clearStateIfAny(userId, env);
      await editTelegramMessage(chatId, messageId, (en ? "❌ Cancelled." : "❌ لغو شد."), env, [[{ text: (en ? "🔙 Main menu" : "🔙 منوی اصلی"), callback_data: "main_menu" }]]);
    }
  } catch (error) {
    if (chatId) {
      await sendTelegramMessage(chatId, INTERNAL_ERROR_TEXT, env).catch(() => {});
    }
    throw error;
  } finally {
    if(chatId&&env.__lockFailure==='protected')await sendTelegramMessage(chatId,protectedServerMessage,env).catch(()=>{});
  }
}

const { buildAwsConfirmText, awsRegionButtons } = createTelegramAwsMenu({ AWS_REGIONS, chunk2, awsFamilyFromType, AWS_FAMILIES, escapeHtml, stCount, awsPriceCaption, awsPriceText, expandBatchNames });
const { confirmButtons, buildConfirmText, creationInvalid, ipv6Buttons, passwordChoiceButtons, regionButtons, resolveSize, resolveImage, creationExpired, buildFamilyText, familyButtons, sizeButtons, sizeEmptyKb, buildSizeText, imageButtons } = createTelegramCreateMenu({ clearStateIfAny, editTelegramMessage, wizCb, chunk2, familyInfo, rows1, escapeHtml, familyLabel, sizeFitsRegion, sizeFamily, SIZE_PAGE_SIZE, stCount, stOk, buildAwsConfirmText, expandBatchNames });


const { showSettings, showDatacentersMenu, showAddDcMenu, showAwsToolsMenu, formatDatacentersMenuText, formatSettingsText } = createTelegramSettingsMenu({ safeKvGet, editTelegramMessage, escapeHtml, getProviders, awsHealthOf, loadAwsHealth, botPanelLink, truncate });


const { startDestroyConfirm, showConfirmAction, showResizeFamilyMenu, showResizeSizes, showRebuildMenu } = createTelegramActionMenu({ isValidCbProviderId, editTelegramMessage, cbExec, ACTION_NAMES, escapeHtml, cbInfo, getBasicDetails, setState, pvKey, getCatalog, availableFamilies, familyFromSlug, familyInfo, cbTag, rows1, familyLabel, awsArchOfType, sizeFamily, sizeFitsRegion, SIZE_PAGE_SIZE, awsArchLabel, chunk2 });


// ---------- اجرای اکشن‌ها ----------
async function executeAction(userId, chatId, messageId, provider, action, id, param, env) {
  const en = botEnglish(env);
  if (!provider) return editTelegramMessage(chatId, messageId, (en ? "❌ No active account." : "❌ دیتاسنتری فعال نیست."), env, [[{ text: (en ? "🔙 Menu" : "🔙 منو"), callback_data: "main_menu" }]]);
  if (!ALLOWED_ACTIONS.includes(action)||!actionTargetAllowed(provider.type,action,id)) return editTelegramMessage(chatId, messageId, (en ? "❌ Invalid request." : "❌ درخواست نامعتبر است."), env, [[{ text: (en ? "🔙 Back" : "🔙 بازگشت"), callback_data: "main_menu" }]]);
  if (provider.type === 'aws') return executeAwsAction(userId, chatId, messageId, provider, action, id, param, env);
  const isDO = provider.type === 'do';
  const actionAdapter = actionAdapterFor(provider.type);
  if (!actionAdapter) return editTelegramMessage(chatId, messageId, (en ? "❌ Unknown operation." : "❌ عملیات نامشخص."), env, [[{ text: (en ? "🔙 Back" : "🔙 بازگشت"), callback_data: "main_menu" }]]);
  const noteBg = (en ? "\n\nℹ️ Refresh in a moment to check the latest state." : "\n\nℹ️ چند لحظه بعد «🔄 به‌روزرسانی» بزنید تا وضعیت جدید را ببینید.");
  const refreshKb = [[{ text: (en ? "🔄 Refresh" : "🔄 به‌روزرسانی"), callback_data: await cbInfo(userId, provider.id, id, env) }], [{ text: (en ? "📋 List" : "📋 لیست"), callback_data: "list_droplets" }]];
  const backKb = [[{ text: (en ? "🔙 Back" : "🔙 بازگشت"), callback_data: await cbInfo(userId, provider.id, id, env) }]];
  const markQ = (ttl) => markQuiet(userId, provider, id, env, ttl);
  const edit = (t, kb) => editTelegramMessage(chatId, messageId, t, env, kb);

  if(['resize','snapshot','enable_backups','disable_backups'].includes(action)){
    if(action==='resize'&&/^\d+$/.test(String(param))){const cat=await getCatalog(provider,env);const size=resolveSize(cat,param);if(!size)return edit((en ? "Invalid plan." : 'پلن نامعتبر است.'),backKb);param=size.s;}
    const result=await executeDirectAction(userId,provider,action,id,param,env);
    return edit(result.ok?(en ? "Request accepted. Refresh to verify completion." : 'درخواست پذیرفته شد؛ برای بررسی نتیجه، وضعیت را به‌روز کنید.'):escapeHtml(result.message||(en ? "Operation failed." : 'عملیات ناموفق بود.')),refreshKb);
  }
  // ----- destroy -----
  if (action === 'destroy') {
    await markQ();
    await edit((en ? "⏳ Deleting…" : "⏳ در حال حذف..."), []);
    const res = await apiRequest(provider, isDO ? `/droplets/${id}` : `/linode/instances/${id}`, 'DELETE', null, env);
    if (res.error) return edit(`${en ? "❌ Error\n" : "❌ خطا:\n"}${res.message}`, backKb);
    await addAudit(userId, env, { a: 'destroy', id, p: provider.type });
    await edit((en ? "✅ Deletion accepted. Checking the list…" : "✅ درخواست حذف پذیرفته شد؛ در حال بررسی لیست..."), []);
    if (hasTime(env, 6000)) await delay(1500);
    return showDropletList(chatId, messageId, provider, env, 1, userId);
  }

  // ----- rebuild -----
  if (action === 'rebuild') {
    if (/^[0-9]+$/.test(String(param))) return edit((en ? "⚠️ Request expired. Review the server again." : "⚠️ این درخواست منقضی شده است (شناسه‌ی موقت کاتالوگ). لطفاً سیستم‌عامل را دوباره انتخاب کنید."), backKb);
    const cat = await getCatalog(provider, env);
    const imgRec = resolveImage(cat, param);
    if (!imgRec) return edit((en ? "❌ Invalid operating system." : "❌ سیستم‌عامل نامعتبر است."), backKb);
    param = imgRec.s;
    await markQ(QUIET_LONG_TTL);
    if (isDO) {
      await edit((en ? "⏳ Requesting reinstall…" : "⏳ در حال ارسال دستور نصب مجدد..."), []);
      const rb = actionAdapter.rebuild(id, param, null);
      const res = await apiRequest(provider, rb.path, rb.method, rb.body, env);
      if (res.error) return edit(`${en ? "❌ Error " : "❌ خطا: "}${res.message}`, backKb);
      await addAudit(userId, env, { a: 'rebuild', id, p: provider.type, to: param });
      const poll = res.action?.id ? await pollDoAction(provider, id, res.action.id, env, 18000) : { timeout: true };
      if (poll.error && !poll.timeout) return edit(`${en ? "❌ Reinstall failed.\n" : "❌ نصب مجدد با خطا مواجه شد:\n"}${poll.message}`, refreshKb);
      return edit(`${poll.timeout ? (en ? "⏳ Reinstall in progress." : '⏳ نصب مجدد در حال انجام است.') : (en ? "✅ Reinstall complete." : '✅ نصب مجدد انجام شد.')}${en ? "\n📧 The new root password will be emailed to the account owner." : "\n📧 رمز root جدید به ایمیل حساب DigitalOcean ارسال می‌شود (مگر SSH key داشته باشید)."}${noteBg}`, refreshKb);
    }
    const root_pass = generateSecurePassword(16);
    await edit((en ? "⏳ Reinstalling. This may take a few minutes…" : "⏳ در حال نصب مجدد (ممکن است چند دقیقه طول بکشد)..."), []);
    const rbLinode = actionAdapter.rebuild(id, param, root_pass);
    const res = await apiRequest(provider, rbLinode.path, rbLinode.method, rbLinode.body, env);
    if (res.error) return edit(`${en ? "❌ Error " : "❌ خطا: "}${res.message}`, backKb);
    await addAudit(userId, env, { a: 'rebuild', id, p: provider.type, to: param });
    const poll = await pollLinodeStatus(provider, id, env, d => d.status === 'running', 18000);
    return edit(`${poll.success ? (en ? "✅ Reinstall complete." : '✅ نصب مجدد انجام شد.') : (en ? "⏳ Reinstall in progress." : '⏳ نصب مجدد در حال انجام است.')}${en ? "\n🔑 New root password · " : "\n🔑 رمز root جدید: "}${spoiler(root_pass)}${en ? "\n⚠️ Save it now. It will not be displayed again." : "\n⚠️ رمز را ذخیره کنید؛ دوباره نمایش داده نمی‌شود."}${noteBg}`, refreshKb);
  }

  // ----- password reset -----
  if (action === 'password_reset') {
    if (isDO) {
      // در DO لازم نیست سرور خاموش باشد؛ DO آن را power-cycle می‌کند و رمز را ایمیل می‌زند
      await markQ();
      await edit((en ? "⏳ Requesting password reset…" : "⏳ در حال ارسال درخواست ریست رمز..."), []);
      const prq = actionAdapter.passwordReset(id, null);
      const res = await apiRequest(provider, prq.path, prq.method, prq.body, env);
      if (res.error) return edit(`${en ? "❌ Error " : "❌ خطا: "}${res.message}`, backKb);
      await addAudit(userId, env, { a: 'password_reset', id, p: provider.type });
      if (res.action?.id) await pollDoAction(provider, id, res.action.id, env, 15000);
      return edit(`${en ? "✅ Reset requested. Check the provider account email." : "✅ درخواست ریست رمز ثبت شد.\n📧 رمز جدید به ایمیل حساب DigitalOcean ارسال می‌شود و باید در اولین ورود عوض شود."}${noteBg}`, refreshKb);
    }
    // Linode: فقط روی سرور خاموش
    const det = await getBasicDetails(provider, id, env);
    if (det.error) return edit(`${en ? "❌ Error\n" : "❌ خطا:\n"}${det.message}`, backKb);
    if (det.status !== 'off') {
      return edit((en ? "ℹ️ Power off the Linode before resetting its password." : "ℹ️ ریست رمز در Linode فقط برای سرور <b>خاموش</b> ممکن است. اول سرور را خاموش کنید و بعد دوباره تلاش کنید."), [[{ text: "⛔️ خاموش کردن", callback_data: await cbAsk(userId, provider.id, 'shutdown', id, env) }], backKb[0]]);
    }
    const root_pass = generateSecurePassword(16);
    const prqLinode = actionAdapter.passwordReset(id, root_pass);
    const res2 = await apiRequest(provider, prqLinode.path, prqLinode.method, prqLinode.body, env);
    if (res2.error) return edit(`${en ? "❌ Error " : "❌ خطا: "}${res2.message}`, backKb);
    await addAudit(userId, env, { a: 'password_reset', id, p: provider.type });
    return edit(`${en ? "✅ Root password changed.\n🔑 New password · " : "✅ رمز Root تغییر کرد.\n🔑 رمز جدید: "}${spoiler(root_pass)}${en ? "\n⚠️ Save it now. It will not be displayed again." : "\n⚠️ رمز را ذخیره کنید؛ دوباره نمایش داده نمی‌شود."}`, [[{ text: "⚡️ روشن کردن", callback_data: await cbAsk(userId, provider.id, 'poweron', id, env) }], refreshKb[0]]);
  }

  // ----- power actions -----
  const POWER = {
    reboot: { msg: (en ? "Restart" : "ری‌استارت") },
    shutdown: { msg: (en ? "Stop" : "خاموش کردن") },
    poweron: { msg: (en ? "Start" : "روشن کردن") }
  };
  const pw = POWER[action];
  if (!pw) return edit((en ? "❌ Unknown operation." : "❌ عملیات نامشخص."), backKb);
  const pr = actionAdapter.power(id, action);
  if (!pr) return edit((en ? "❌ Unknown operation." : "❌ عملیات نامشخص."), backKb);
  await markQ();
  await edit(`${en ? "⏳ Running <b>" : "⏳ در حال اجرای <b>"}${escapeHtml(pw.msg)}</b>...`, []);
  const res = await apiRequest(provider, pr.path, pr.method, pr.body, env);
  if (res.error) return edit(`${en ? "❌ Error " : "❌ خطا: "}${res.message}`, backKb);
  await addAudit(userId, env, { a: action, id, p: provider.type });

  if (isDO) {
    if (!res.action?.id) return edit(`${en ? "✅ <b>" : "✅ دستور <b>"}${escapeHtml(pw.msg)}${en ? "</b> submitted." : "</b> ارسال شد."}${noteBg}`, refreshKb);
    const poll = await pollDoAction(provider, id, res.action.id, env, 18000);
    if (poll.error && !poll.timeout) return edit(`${en ? "❌ Operation failed.\n" : "❌ عملیات با خطا مواجه شد:\n"}${poll.message}`, refreshKb);
    return edit(poll.timeout ? `${en ? "⏳ <b>" : "⏳ دستور <b>"}${escapeHtml(pw.msg)}${en ? "</b> in progress." : "</b> در حال انجام است."}${noteBg}` : `${en ? "✅ <b>" : "✅ دستور <b>"}${escapeHtml(pw.msg)}${en ? "</b> completed." : "</b> با موفقیت تکمیل شد."}`, refreshKb);
  }
  // Linode
  let done = false;
  if (action === 'shutdown') done = !!(await waitForLinodeOffline(provider, id, env, 18000)).success;
  else if (action === 'poweron') done = !!(await waitForLinodeRunning(provider, id, env, 18000)).success;
  else {
    // ریبوت: اول باید از running خارج شود وگرنه poll بلافاصله «موفق» می‌شد
    const left = await pollLinodeStatus(provider, id, env, d => d.status !== 'running', 6000);
    if (left.success) done = !!(await waitForLinodeRunning(provider, id, env, 14000)).success;
  }
  if(en)return edit(done ? `✅ <b>${escapeHtml(pw.msg)}</b> completed.` : `⏳ <b>${escapeHtml(pw.msg)}</b> in progress.${noteBg}`,refreshKb);
  return edit(done ? `✅ دستور <b>${escapeHtml(pw.msg)}</b> با موفقیت تکمیل شد.` : `⏳ دستور <b>${escapeHtml(pw.msg)}</b> ارسال شد و در حال انجام است.${noteBg}`, refreshKb);
}

// ---------- ساخت سرور ----------
async function executeCreate(userId, chatId, messageId, provider, st, hasPassword, wiz, env, execCtx) {
  const en = botEnglish(env);
  const cat = wiz.cat;
  const fail = async (m, kb = [[{ text: (en ? "🔙 Main menu" : "🔙 منوی اصلی"), callback_data: "main_menu" }]]) => {
    await clearStateIfAny(userId, env);
    return editTelegramMessage(chatId, messageId, m, env, kb);
  };
  // در خطای نام تکراری، استیت نگه داشته می‌شود تا کاربر از اول شروع نکند
  const failKeep = async (m, kb) => editTelegramMessage(chatId, messageId, m, env, kb);
  if (!stOk(cat, st, provider.type)) return fail((en ? "❌ Invalid creation details. Start again." : "❌ داده‌های ساخت نامعتبر است. لطفاً دوباره تلاش کنید."));
  const isDO = provider.type === 'do';
  const count = stCount(st);

  let password = null, usedAutoPass = false;
  if (hasPassword) {
    if (wiz.stage !== 'confirm' || !wiz.pwd) return fail((en ? "❌ The saved password expired. Start again." : "❌ رمز ذخیره‌شده پیدا نشد (جریان منقضی شده). دوباره شروع کنید."));
    try { password = await decryptToken(wiz.pwd, env); } catch (e) { await noteError(userId, 'wizard:password', e, env); }
    if (!isValidPassword(password)) return fail((en ? "❌ The saved password is invalid. Start again." : "❌ رمز ذخیره‌شده نامعتبر است. دوباره شروع کنید."));
  }

  await editTelegramMessage(chatId, messageId, en ? `⏳ Creating servers · ${count}` : count > 1 ? `⏳ در حال ساخت ${count} سرور...` : "⏳ در حال ساخت سرور...", env, []);

  if (provider.type === 'aws') return executeAwsCreate(userId, chatId, messageId, provider, st, wiz, env, execCtx);

  const names = expandBatchNames(provider.type, st.name, count);
  const guard=await checkAccountNames(provider,names,env);
  if(!guard.ok){
    if(guard.unavailable)return fail(en ? "❌ Could not verify names. No creation request was sent." : `❌ ${guard.message}`);
    return failKeep(en ? "❌ A server with this name already exists. No creation request was sent." : `❌ ${escapeHtml(guard.message)}`,[
      [{text:(en ? "🔍 Existing server details" : '🔍 جزئیات سرور موجود'),callback_data:await cbInfo(userId,provider.id,guard.id,env)}],
      [{text:(en ? "➕ Start again" : '➕ شروع دوباره'),callback_data:'create_start'}],
      [{text:(en ? "🔙 Main menu" : '🔙 منوی اصلی'),callback_data:'main_menu'}]
    ]);
  }

  if (!isDO && !password) { password = generateSecurePassword(16); usedAutoPass = true; }

  const size = cat.sizes[st.s];
  const price = creationPrice(size,cat.regions[st.r]?.s);
  const hwLine = `\n🧩 ${en?"Hardware":"سخت‌افزار"}: ${escapeHtml(familyLabel(provider.type, sizeFamily(provider.type, size)))} — ${escapeHtml(size.n)}`;
  let passPart;
  if (!isDO && usedAutoPass) passPart = en ? `🔑 Root password · ${spoiler(password)}\n⚠️ Save it now. It will not be shown again.` : `🔑 رمز root: ${spoiler(password)}\n⚠️ رمز خودکار را ذخیره کنید؛ دوباره نمایش داده نمی‌شود.`;
  else if (password && isDO) passPart = (en ? "🔑 Root password · the one you provided" : '🔑 رمز root: ✅ همان رمزی که فرستادید');
  else if (password && !isDO) passPart = en ? `🔑 Root password · ${spoiler(password)}\n⚠️ Save it now. It will not be shown again.` : `🔑 رمز root: ${spoiler(password)}\n⚠️ رمز را ذخیره کنید؛ دوباره نمایش داده نمی‌شود.`;
  else if (isDO) passPart = (en ? "📧 DigitalOcean will email the root password." : '📧 رمز root از طریق ایمیل DigitalOcean ارسال می‌شود.');
  else passPart = (en ? "🔑 No password" : '🔑 رمز: ندارد');

  const adapter = createAdapterFor(provider.type);
  if (!adapter) return fail((en ? "❌ This provider does not support creation." : '❌ ساخت برای این دیتاسنتر پشتیبانی نمی‌شود.'));
  const region = cat.regions[st.r].s;
  const result = await adapter.provision({
    provider, names, region, size:size.s, image:cat.images[st.i].s, record:{region,size:size.s},
    secret:password, sshKey:null, ipv6:st.v==='1', monitoring:true, backups:false, deferredIp:true,
    request:(path,method,body)=>apiRequest(provider,path,method,body,env),
    audit:entry=>addAudit(userId,env,entry),
    regionConflict:()=>linodeRegionConflict(provider,size.s,region,cat,env),
    conflictShortText:linodeConflictBotText
  });
  const failedList = result.failed || [];
  if (failedList.some(item=>item.unknown)) {
    await controlCall(env,userId,provider.id,{op:'uncertain'});
  }
  if (!result.created?.length) {
    const message = result.abort?.message || failedList.map(item=>`${escapeHtml(item.name)} — ${item.message}`).join('\n');
    const buttons = [[{text:(en ? "🔙 Main menu" : '🔙 منوی اصلی'),callback_data:'main_menu'}]];
    if (!result.abort?.unknown && !failedList.some(item=>item.unknown)) {
      buttons.unshift([{text:(en ? "➕ Try again" : '➕ تلاش مجدد'),callback_data:'create_start'}]);
    }
    if(en){
      const unknown=result.abort?.unknown || failedList.some(item=>item.unknown);
      const reason=unknown ? 'Outcome unknown. Check the receipt and account before retrying.' :
        knownEnglishMessage(message) || 'Review the provider response and receipt before retrying.';
      return fail('❌ Creation unconfirmed.\n'+reason,buttons);
    }
    return fail(`❌ ساخت سرور تأیید نشد.\n${message || 'پاسخ دیتاسنتر کامل نیست.'}`,buttons);
  }
  await clearState(userId,env);
  const createdList = result.created.map(item=>({
    id:item.id,name:item.name,ip:item.ip && IPV4_RE.test(item.ip) ? item.ip : null
  }));
  if (count <= 1) {
    const {id:serverId,ip} = createdList[0];
    const priceLine = price != null ? `\n💰 ${en?"Monthly cost":"هزینه ماهانه"}: ~$${price}` : '';
    const text = renderSingleIpText({ en:botEnglish(env), baseName: names[0], serverId, ip, hwLine, passPart, priceLine, timedOut: false });
    const kb = await singleIpKeyboard(userId, serverId, !!ip, provider.id, env);
    await editTelegramMessage(chatId, messageId, text, env, kb);
    if (!ip && serverId) {
      const bgEnv = withDeadline(env, Math.min(MON_BUDGET_MS, ipPollMaxMs(env) + 15000));
      // توکن/اعتبار از provider کپی می‌شود تا در پس‌زمینه معتبر بماند
      const bgProvider = { ...provider };
      const ctx = { baseName: names[0], serverId, hwLine, passPart, priceLine, initialIp: ip, providerId: provider.id, userId };
      await registerCreationWatches(userId,provider,chatId,messageId,[{id:serverId,name:names[0],ip}],{
        kind:'single',baseName:names[0],hwLine,passPart,priceLine
      },env);
      scheduleBackgroundPoll(execCtx || env.__execCtx, () => backgroundIpPollSingle(bgEnv, bgProvider, chatId, messageId, ctx, userId));
    }
    return;
  }

  // بدون هیچ poll همگام: پیام allocating فوری، ادامه در waitUntil + تسویه‌ی cron.
  const totalPrice = price != null ? price * createdList.length : null;
  const priceLine = totalPrice != null ? `\n💰 ${en?"Estimated total":"هزینه تقریبی مجموع"}: ~$${totalPrice.toFixed(2)}/mo (${createdList.length} ${en?"servers":"عدد"})` : '';
  const batchItems = createdList.map(c => ({ id: c.id, name: c.name, ip: c.ip || null }));
  const allResolved = batchItems.every(x => x.ip);
  let text = renderBatchIpText({ en:botEnglish(env), baseName: st.name, items: batchItems, hwLine, passPart, priceLine, timedOut: false, allResolved });
  if (failedList.length) text += `\n\n⚠️ ${en?"Incomplete items":"موارد تکمیل‌نشده"} (${failedList.length}):\n${failedList.map(f => `• <code>${escapeHtml(f.name)}</code> — ${f.unknown?(en ? "Outcome unknown. Check the account before retrying." : 'نتیجه نامعلوم است. پیش از تکرار حساب را بررسی کنید.'):f.notDispatched?(en ? "Not submitted" : 'ارسال نشد'):(en ? "Failed" : 'ناموفق')}`).join('\n')}`;
  await editTelegramMessage(chatId, messageId, text, env, await batchIpKeyboard(userId, batchItems, provider.id, env));
  if (!allResolved) {
    const bgEnv = withDeadline(env, Math.min(MON_BUDGET_MS, ipPollMaxMs(env) + 15000));
    const bgProvider = { ...provider };
    const ctx = { baseName: st.name, items: batchItems, hwLine, passPart, priceLine, providerId: provider.id };
    await registerCreationWatches(userId,provider,chatId,messageId,batchItems,{...ctx,kind:'batch'},env);
    scheduleBackgroundPoll(execCtx || env.__execCtx, () => backgroundIpPollBatch(bgEnv, bgProvider, chatId, messageId, ctx, userId));
  }
}

const { showAwsList } = createTelegramAwsList({ awsDescribeInstances, LIST_PAGE_SIZE, editTelegramMessage, withAwsRotateKb, awsNormalize, statusEmoji, truncate, cbInfo, chunk2, escapeHtml, formatDate });
const { showBilling, showDropletInfo, showDropletList } = createTelegramInventory({ editTelegramMessage, showAwsBilling, apiRequest, getLinodeAccountTransfer, hasTime, normalizeBillingSnapshot, escapeHtml, balanceLine, formatDate, showAwsList, LIST_PAGE_SIZE, normalizeServer, statusEmoji, truncate, cbInfo, chunk2, isValidServerId, getServerDetails, withAwsRotateKb, familyLabel, familyFromSlug, cbAsk, cbTag, lastErrorNote });


// ---------- لاگ عملیات (audit) ----------
async function loadAudit(userId, env) {
  const raw = await requiredKvGet(`audit_${userId}`, env);
  if (raw) {
    let entries; try { entries = JSON.parse(raw); } catch { return {ok:false}; }
    if (!Array.isArray(entries)) return {ok:false};
    const imported = await controlCall(env,userId,'audit',{op:'auditimport',entries});
    if (!imported.ok) return imported;
  }
  return controlCall(env,userId,'audit',{op:'auditlist'});
}
async function addAudit(userId, env, entry) {
  const safe={...entry,t:new Date().toISOString()};
  const r=await controlCall(env,userId,'audit',{op:'auditappend',entry:safe});
  if(!r.ok) console.error('Audit append unavailable');
  return r.ok;
}

const { showAuditLog } = createTelegramAudit({ loadAudit, sendTelegramMessage, ACTION_NAMES, escapeHtml, formatDate });


const { showDashboard } = createTelegramDashboard({ escapeHtml, awsHealthOf, loadAwsHealth, hasTime, listServersForStatus, awsNormalize, normalizeServer, loadAwsBill, awsAgeText, apiRequest, noteError, getLinodeAccountTransfer, getProviders, editTelegramMessage, loadSchedSnap, safeKvGet, formatDate, awsRegionName, truncate, lastErrorNote });




// Durable IP-watch settler (#4): runs on the 3-min cron tick. waitUntil() after the
// webhook response is capped (~30s), so watches registered at creation time are
// settled here until IP_POLL_MAX_MS. Single-flight per server via KV key.
async function runIpWatches(env) {
  if (!env || !getKv(env)) return;
  for (const userId of getAdminIds(env)) {
    if (!hasTime(env, 8000)) break;
    try { await runIpWatchesForUser(userId, env); }
    catch (e) { console.error(`IpWatch error for ${userId}:`, (e?.message || '').substring(0, 200)); }
  }
}
async function runIpWatchesForUser(userId, env) {
  // Enumerate this user's watches from the index (fast path). The index is a
  // best-effort hint: the per-watch keys are authoritative, so the settler
  // reconciles — a watch key that exists but is missing from the index is
  // re-added (self-healing after a lost index write), and an index entry with
  // no watch key is pruned (stale pointer). No locking: reconciliation is
  // idempotent and converges on the next tick.
  let index = [];
  try { index = await listIpWatchIds(userId, env); } catch { index = []; }
  if (!Array.isArray(index)) index = [];
  const providers = await getProviders(userId, env);
  const byId = new Map(providers.map(p => [p.id, p]));
  let settled = 0;
  const kept = [];
  const seen = new Set();
  for (const serverId of index.slice(0, IPWATCH_MAX_KEYS)) {
    const sid = String(serverId);
    if (seen.has(sid)) continue;
    seen.add(sid);
    if (settled >= IPWATCH_MAX_PER_TICK || !hasTime(env, 8000)) { kept.push(sid); continue; }
    const watch = await loadIpWatch(userId, sid, env);
    if (!watch || watch.done) { if (watch && watch.done) await clearIpWatch(userId, sid, env); continue; }
    const prov = byId.get(watch.providerId);
    if (!prov) { await clearIpWatch(userId, sid, env); continue; } // stale DC deleted
    if (Date.now() - (watch.lastCheckAt || 0) < IPWATCH_POLL_GAP_MS && (watch.lastCheckAt || 0) > 0) { kept.push(sid); continue; }
    watch.lastCheckAt = Date.now();
    const done = await settleIpWatch(userId, prov, watch, env);
    settled++;
    if (!done) {
      if (Date.now() >= watch.deadlineAt) {
        await settleIpWatchTimeout(userId, prov, watch, env);
      } else {
        watch.updatedAt = Date.now();
        await saveIpWatch(userId, watch, env);
        kept.push(sid);
      }
    }
  }
  // Reconcile-then-prune: re-read all index keys (a concurrent registration
  // may have landed while we settled) and merge with our kept set, so the
  // prune write never drops a freshly-registered watch (the lost-update
  // mirror of the registration race). Index entries whose watch key is gone
  // are dropped. Skipped entirely when there is nothing to reconcile, so a
  // steady-state cron with no watches stays write-free (KV diet).
  if (!kept.length && (!Array.isArray(index) || !index.length)) return;
  try {
    let fresh = [];
    try { fresh = await listIpWatchIds(userId, env); } catch { fresh = []; }
    if (!Array.isArray(fresh)) fresh = [];
    const merged = [];
    for (const s of [...kept, ...fresh]) {
      const k = String(s);
      if (!merged.includes(k)) merged.push(k);
    }
    const pruned = [];
    for (const sid of merged.slice(0, IPWATCH_MAX_KEYS)) {
      const w = await loadIpWatch(userId, sid, env);
      if (w && !w.done) pruned.push(sid);
      else if (w && w.done) await clearIpWatch(userId, sid, env);
    }
    // Rewrite the legacy combined key plus every shard that still holds live
    // ids, so all enumeration paths converge on the pruned set.
    await safeKvPut(ipWatchIdxKey(userId), JSON.stringify(pruned), env);
    const byShard = new Map();
    for (const sid of pruned) {
      const sk = ipWatchShardKey(userId, sid);
      if (!byShard.has(sk)) byShard.set(sk, []);
      byShard.get(sk).push(sid);
    }
    for (let i = 0; i < IPWATCH_SHARDS; i++) {
      const sk = `ipwatchs_${userId}_${i}`;
      if (byShard.has(sk)) await safeKvPut(sk, JSON.stringify(byShard.get(sk)), env);
      else await safeKvDelete(sk, env);
    }
  } catch (e) { await noteError(userId, 'ipwatch:prune', e, env); }
}
async function settleIpWatch(userId, provider, watch, env) {
  if(watch.en)env={...env,__botLanguage:'en'};
  // Returns true when the watch is finished (resolved or terminally failed).
  try {
    if (watch.kind === 'batch' && Array.isArray(watch.items) && watch.items.length) {
      let changed = false;
      for (const it of watch.items) {
        if (it.ip) continue;
        const cur = await fetchServerIpStatus(provider, it.id, env);
        if (cur.error && (cur.status === 401 || cur.status === 403)) return true; // terminal: creds dead
        if (!cur.error && cur.ip) { it.ip = cur.ip; changed = true; }
        if (!hasTime(env, 3000)) break;
      }
      const done = watch.items.every(x => x.ip);
      if (changed || done) {
        const text = renderBatchIpText({ en:botEnglish(env), baseName: watch.baseName, items: watch.items, hwLine: watch.hwLine, passPart: watch.passPart, priceLine: watch.priceLine, timedOut: false, allResolved: done });
        await throttledEditTelegramMessage(watch.chatId, watch.messageId, text, env, await batchIpKeyboard(userId, watch.items, provider.id, env));
      }
      if (done) { watch.done = true; await saveIpWatch(userId, watch, env); await clearIpWatch(userId, watch.watchId||watch.serverId, env); }
      return done;
    }
    const cur = await fetchServerIpStatus(provider, watch.serverId, env);
    if (cur.error && (cur.status === 401 || cur.status === 403)) return true; // terminal
    if (!cur.error && cur.ip) {
      const text = renderSingleIpText({ en:botEnglish(env), baseName: watch.baseName, serverId: watch.serverId, ip: cur.ip, hwLine: watch.hwLine, passPart: watch.passPart, priceLine: watch.priceLine, timedOut: false });
      await throttledEditTelegramMessage(watch.chatId, watch.messageId, text, env, await singleIpKeyboard(userId, watch.serverId, true, provider.id, env));
      watch.done = true; await saveIpWatch(userId, watch, env); await clearIpWatch(userId, watch.watchId||watch.serverId, env);
      return true;
    }
    return false;
  } catch (e) { console.error('settleIpWatch error:', String(e?.message || e).slice(0, 120)); return false; }
}
async function settleIpWatchTimeout(userId, provider, watch, env) {
  if(watch.en)env={...env,__botLanguage:'en'};
  try {
    if (watch.kind === 'batch' && Array.isArray(watch.items)) {
      const text = renderBatchIpText({ en:botEnglish(env), baseName: watch.baseName, items: watch.items, hwLine: watch.hwLine, passPart: watch.passPart, priceLine: watch.priceLine, timedOut: true, allResolved: false });
      await throttledEditTelegramMessage(watch.chatId, watch.messageId, text, env, await batchIpKeyboard(userId, watch.items, provider.id, env));
    } else {
      const text = renderSingleIpText({ en:botEnglish(env), baseName: watch.baseName, serverId: watch.serverId, ip: null, hwLine: watch.hwLine, passPart: watch.passPart, priceLine: watch.priceLine, timedOut: true });
      await throttledEditTelegramMessage(watch.chatId, watch.messageId, text, env, await singleIpKeyboard(userId, watch.serverId, false, provider.id, env));
    }
  } finally {
    watch.done = true;
    await clearIpWatch(userId, watch.watchId||watch.serverId, env);
  }
}

const { fetchAwsCatalog } = createAwsImageDiscovery({ awsDefaultRegion, isValidAwsRegion, AWS_INSTANCE_TYPES, awsEnvReady, hasTime, resolveAwsPrice, noteError, awsDiscoverAmis, AWS_AMIS, awsRegionName });






const { executeAwsCreate } = createAwsProvisioning({ batchIpLine, clearStateIfAny, editTelegramMessage, withAwsRotateKb, stOk, stCount, expandBatchNames, isValidInstanceType, isValidAmiId, awsArchOfType, awsDescribeByName, escapeHtml, cbInfo, ec2Query, noteError, awsArchLabel, loadWizNet, isValidSubnetId, isValidSgId, isValidKeyName, awsResolveNetwork, wizCb, awsDryRun, awsPriceCaption, awsPriceText, clearState, addAudit, IPV4_RE, singleIpKeyboard, withDeadline, MON_BUDGET_MS, ipPollMaxMs, registerCreationWatches, scheduleBackgroundPoll, TG_RESERVE_MS, ipPollDelayMs, delay, fetchServerIpStatus, throttledEditTelegramMessage, batchIpKeyboard, backgroundIpPollBatch });


// ---------- اکشن‌های EC2 ----------
const {executeAwsAction,executeAwsVolumeFromSnap}=createTelegramAwsActions({controlCall, panelSnapshots:(p,id,env)=>panelSnapshots(p,id,env), IPV4_RE, addAudit, awsDescribeInstance, awsPollState, cbInfo, cbTag, delay, ec2Query, editTelegramMessage, escapeHtml, executeDirectAction, getCatalog, hasTime, isValidAwsInstanceId, markQuiet, parseVolumeId, resolveSize, showAwsList, withAwsRotateKb});




// =====================================================================================
// بخش مدیریت اسنپ‌شات (V7.7) — لیست + ساخت + حذف برای هر ۳ پرووایدر.
// DO مستقیم؛ Linode تحت سرویس Backups (حذف تکی در API نیست)؛ AWS روی EBS
// (همیشه با OwnerIds=self تا اسنپ‌شات پابلیک دیگران نیاید).
// حذف: تایید ۲ مرحله‌ای inline (بدون تایپ نام)؛ لیست صفحه‌بندی؛ حذفِ دوباره امن است.
// =====================================================================================
const SNAP_PAGE_SIZE = 10;
async function saveSnapList(userId, serverId, pv, data, env) {
  return safeKvPut(`snaplist_${userId}_${serverId}`, JSON.stringify({ pv, ...data, savedAt: Date.now() }), env, TEMP_TTL);
}
async function loadSnapList(userId, serverId, provider, env) {
  const raw = await safeKvGet(`snaplist_${userId}_${serverId}`, env);
  if (!raw) return null;
  try {
    const o = JSON.parse(raw);
    if (!o || !Array.isArray(o.items) || o.pv !== pvKey(provider)) return null;
    return o;
  } catch { return null; }
}

const { deleteSnapshotForServer, listSnapshotsForServer, panelSnapshots } = createProviderSnapshots({ apiRequest, formatDate, ec2Query, hasTime });


const { showSnapshots, renderSnapListPage } = createTelegramSnapshotMenu({ SNAP_PAGE_SIZE, escapeHtml, loadSchedSnap, scheduleKey, noteError, cbTag, truncate, cbAsk, cbInfo, editTelegramMessage, isValidServerId, listSnapshotsForServer, loadSnapList, saveSnapList, pvKey });


// ---------- ریستور از اسنپ‌شات (فاز ۱: Linode) ----------
async function startRestoreConfirm(chatId, messageId, userId, provider, serverId, snap, env) {
  const en = botEnglish(env);
  const det = await getBasicDetails(provider, serverId, env);
  if (det.error || !det.name) return editTelegramMessage(chatId, messageId, `${en ? "❌ Could not read server details.\n" : "❌ خطا در دریافت اطلاعات سرور:\n"}${det.message || (en ? "Server not found." : 'سرور یافت نشد.')}`, env, [[{ text: (en ? "🔙 List" : "🔙 لیست"), callback_data: "list_droplets" }]]);
  const ok = await setState(userId, { k: 'restore', id: serverId, snapId: snap.id, snapName: snap.name, name: det.name, pv: pvKey(provider) }, env);
  if (!ok) return editTelegramMessage(chatId, messageId, (en ? "❌ Could not save the confirmation. Restore is blocked." : "❌ ذخیره‌سازی KV ناموفق بود؛ ریستور بدون تایید امن ممکن نیست."), env, [[{ text: (en ? "🔙 Back" : "🔙 بازگشت"), callback_data: await cbTag(userId, 'snaps', provider.id, serverId, null, env) }]]);
  const running = det.status === 'active';
  const text = `${en ? "⚠️ <b>Irreversible restore</b>\n\n🖥 Server · <b>" : "⚠️ <b>ریستور سرور (غیرقابل بازگشت)</b>\n\n🖥 سرور: <b>"}${escapeHtml(det.name)}</b>
🆔 ID: <code>${escapeHtml(serverId)}${en ? "</code>\n💾 Backup · <b>" : "</code>\n💾 بکاپ: <b>"}${escapeHtml(snap.name)}${en ? "</b>\n\n☠️ The backup will <b>overwrite all current server data</b>. This cannot be undone." : "</b>\n\n☠️ همه‌ی داده‌های فعلی سرور با محتوای بکاپ <b>بازنویسی</b> می‌شود و راه برگشتی نیست."}`;
  const text2 = running ? (en ? "\n\nℹ️ The server will first be stopped. Verify the restore and final power state." : `

ℹ️ سرور فعلاً روشن است؛ اول متوقف می‌شود و در پایان دوباره روشن می‌شود.`) : (en ? "\n\nℹ️ The server stays off. Verify completion before starting it." : `

ℹ️ سرور خاموش می‌ماند؛ بعد از ریستور خودتان روشنش کنید.`);
  await editTelegramMessage(chatId, messageId, text + text2 + (en ? "\n\nSend the exact server name to confirm." : `

برای تایید، نام سرور را دقیقاً ارسال کنید:`), env, [[{ text: (en ? "❌ Cancel" : "❌ انصراف"), callback_data: await cbTag(userId, 'snaps', provider.id, serverId, null, env) }]]);
}
async function executeRestore(userId,chatId,messageId,provider,serverId,snap,env){
  const back=[[{text:'🔄 به‌روزرسانی',callback_data:await cbInfo(userId,provider.id,serverId,env)}]];
  const result=await restoreLinodeBackup(userId,provider,serverId,snap.id,env);
  return editTelegramMessage(chatId,messageId,escapeHtml(result.message),env,back);
}

const { restoreLinodeBackup } = createLinodeRestore({ apiRequest, markQuiet, QUIET_LONG_TTL, addAudit });

async function sendSnapRegionPrompt(chatId, messageId, cat, name, rr, env) {
  const lockedRegion = cat.regions[rr];
  await editTelegramMessage(chatId, messageId, `🏗 نام: <code>${escapeHtml(name)}</code>
📍 ریجن قفل شده: ${escapeHtml(lockedRegion.n)} — اسنپ‌شات فقط همین‌جا کار می‌کند.`, env, [[{ text: `${lockedRegion.n} 🔒`, callback_data: `wr|${name}|${rr}` }], [{ text: "❌ لغو", callback_data: "wx" }]]);
}
// ---------- اسنپ‌شات خودکار زمان‌بندی‌شده (V7.9) ----------
const SNAP_SCHED_MAXVOLS = 4;
async function loadSchedSnap(userId, env) {
  const raw = await safeKvGet(`snapsched_${userId}`, env);
  if (!raw) return {};
  try {
    const o = JSON.parse(raw);
    if (!o || typeof o !== 'object' || Array.isArray(o)) return {};
    const out = {};
    for (const [k, v] of Object.entries(o)) {
      if (!v || typeof v !== 'object') continue;
      if (v.type !== 'do' && v.type !== 'linode' && v.type !== 'aws') continue;
      if (typeof v.pid !== 'string' || !v.pid) continue;
      out[scheduleKey(v.pid,v.serverId||k.split(':').at(-1))] = {
        serverId:v.serverId||k.split(':').at(-1),
        pid: v.pid, type: v.type,
        interval: v.interval === 'daily' ? 'daily' : 'weekly',
        keep: Number.isInteger(v.keep) ? Math.min(8, Math.max(1, v.keep)) : 4,
        enabled: v.enabled !== false,
        lastRun: typeof v.lastRun === 'string' ? v.lastRun : null,
        retryAt: typeof v.retryAt === 'string' ? v.retryAt : null,
        lastStatus: typeof v.lastStatus === 'string' ? v.lastStatus.slice(0, 60) : null
      };
    }
    return out;
  } catch { return {}; }
}
async function saveSchedSnap(userId, all, env) {
  return safeKvPut(`snapsched_${userId}`, JSON.stringify(all || {}), env);
}
function schedStatusFa(s, en = false) {
  if (en && s) {
    if (s==='ok'||s.startsWith('ok:')) return '✅ Success';
    return ({ 'skip:do-needs-off':'Server must be off', 'skip:linode-needs-backups':'Backups disabled',
      'skip:aws-no-volumes':'No attached volumes', 'err:provider':'Credential error', err:'API error' })[s] || 'Unknown';
  }
  if (!s) return '—';
  if (s === 'ok' || s.startsWith('ok:')) return '✅ موفق';
  if (s === 'skip:do-needs-off') return '⏸ سرور روشن است (DO فقط از خاموش بکاپ می‌گیرد)';
  if (s === 'skip:linode-needs-backups') return '⏸ سرویس Backups خاموش است';
  if (s === 'skip:aws-no-volumes') return '⏸ والیومی متصل نیست';
  if (s === 'err:provider') return '❌ مشکل اعتبار دیتاسنتر';
  if (s === 'err') return '❌ خطای API (تلاش مجدد خودکار)';
  return s;
}
async function runSchedSnapshots(env) {
  for (const userId of getAdminIds(env)) {
    if (!hasTime(env, 20000)) break;
    try { await runSchedForUser(userId, env); }
    catch (e) { console.error(`SchedSnap error for ${userId}:`, (e?.message || '').substring(0, 200)); }
  }
}
async function runSchedForUser(userId, env) {
  // Manual backups remain available. Do not create paid backups on a schedule
  // until provider restore drills and safe retention/reconciliation are implemented.
  return {supported:false,reason:'restore-and-retention-not-verified'};
}

function schedNextFa(cfg, nowMs) {return 'متوقف؛ restore drill و retention تأیید نشده‌اند';}

async function showSnapCfg(chatId, messageId, userId, provider, serverId, env) {
  const en = botEnglish(env);
  const all = await loadSchedSnap(userId, env);
  const cfg = (all[scheduleKey(provider.id,serverId)] && all[scheduleKey(provider.id,serverId)].pid === provider.id && all[scheduleKey(provider.id,serverId)].type === provider.type) ? all[scheduleKey(provider.id,serverId)] : null;
  const on = !!(cfg && cfg.enabled);
  const interval = (cfg && cfg.interval) || 'weekly';
  const keep = (cfg && cfg.keep) || 4;
  const caveat = provider.type === 'do' ? (en ? "ℹ️ DigitalOcean snapshots require a powered-off server." : 'ℹ️ در DO فقط وقتی سرور خاموش است بکاپ گرفته می‌شود.')
    : provider.type === 'linode' ? (en ? "ℹ️ Linode Backups must be enabled. Linode manages retention." : 'ℹ️ نیازمند Backups روشن؛ نگهداری قدیمی‌ها با خود Linode است (حذف تکی در API نیست).')
    : provider.type === 'aws' ? `${en ? "ℹ️ Snapshots cover all attached volumes (up to " : "ℹ️ از همه والیوم‌های متصل (حداکثر "}${SNAP_SCHED_MAXVOLS}${en ? ")." : ") اسنپ‌شات گرفته می‌شود."}`
    : (en ? "ℹ️ A snapshot of the boot disk is taken." : 'ℹ️ از دیسک بوت بکاپ گرفته می‌شود.');
  const text = `${en ? "⏰ <b>Scheduled snapshots</b> — <code>" : "⏰ <b>اسنپ‌شات خودکار</b> — <code>"}${escapeHtml(serverId)}${en ? "</code>\n\nStatus · <b>" : "</code>\n\nوضعیت: <b>"}${on ? (en ? "On" : 'روشن') : (en ? "Off" : 'خاموش')}${en ? "</b>\nInterval · <b>" : "</b>\nبازه: <b>"}${interval === 'daily' ? (en ? "Daily" : 'روزانه') : (en ? "Weekly" : 'هفتگی')}${en ? "</b>\nRequested retention · <b>" : "</b>\nنگه‌داری درخواست‌شده: <b>"}${keep}${en ? " copies</b>. Automatic deletion and scheduling remain disabled pending verified recovery. Manual backups are available.\nLast run · <code>" : " نسخه</b> — حذف خودکار و اجرای زمان‌بندی پیش‌فرض متوقف‌اند تا restore drill تأیید شود؛ این نسخه گزینهٔ فعال‌سازی اجرای خودکار ندارد؛ بکاپ دستی باقی است.\nآخرین اجرا: <code>"}${escapeHtml((cfg && cfg.lastRun && formatDate(cfg.lastRun)) || (en ? "Never" : 'هرگز'))}${en ? "</code>\nResult · " : "</code>\nنتیجه: "}${schedStatusFa(cfg && cfg.lastStatus, en)}${en ? "\nNext · " : "\nبعدی: "}${en ? "Paused pending retention and restore verification." : escapeHtml(schedNextFa(cfg || { enabled: false }))}

${caveat}${en ? "\nℹ️ Each snapshot incurs storage charges." : "\nℹ️ هر اسنپ‌شات هزینه ذخیره‌سازی خودش را دارد."}`;
  // Scheduled snapshots stay disabled until restore drills are verified (row
  // 48 policy): the menu is read-only while automation cannot run.
  const schedEnabled = (await runSchedForUser(userId, env)).supported === true;
  const kb = (schedEnabled ? [
    [{ text: on ? (en ? "⏰ Disable" : "⏰ خاموش کردن") : (en ? "⏰ Enable" : "⏰ روشن کردن"), callback_data: await cbTag(userId, 'snapcfgT', provider.id, serverId, null, env) }],
    [{ text: `${en ? "🔁 Interval · " : "🔁 بازه: "}${interval === 'daily' ? (en ? "Daily" : 'روزانه') : (en ? "Weekly" : 'هفتگی')}`, callback_data: await cbTag(userId, 'snapcfgI', provider.id, serverId, null, env) },
     { text: `${en ? "🔁 Retain · " : "🔁 نگه‌داری: "}${keep}${en ? " copies" : " نسخه"}`, callback_data: await cbTag(userId, 'snapcfgK', provider.id, serverId, null, env) }],
  ] : [[{ text: (en ? "🔙 Back" : "🔙 بازگشت"), callback_data: await cbTag(userId, 'snaps', provider.id, serverId, null, env) }]]);
  await editTelegramMessage(chatId, messageId, text, env, kb);
}
// DryRun: بررسی دسترسی IAM بدون هزینه/اثر، قبل از Create/Resize.
// DryRunOperation یعنی مجاز؛ هر خطای دیگر (دسترسی یا پارامتری) fail-fast
// است و تماس واقعی هرگز با پارامتر نامعتبر انجام نمی‌شود.
async function awsDryRun(provider, env, action, params) {
  const r = await ec2Query(provider, env, action, { ...params, DryRun: 'true' });
  if (!r.error) return { ok: true };
  if (r.code === 'DryRunOperation') return { ok: true }; // the only success signal
  if (r.code === 'UnauthorizedOperation' || r.code === 'AccessDenied') {
    return { denied: true, message: `⛔️ دسترسی IAM کافی نیست (DryRun ناموفق).

اکشن لازم: <code>${escapeHtml(action)}</code>
${r.message ? escapeHtml(r.message) : ''}
مجوز را در IAM بررسی کنید (iam-least-privilege.json).` };
  }
  // Fail fast: any other DryRun outcome (invalid AMI/subnet/SG/parameters,
  // malformed requests, unknown errors) is a preflight failure, never success.
  return { denied: true, message: `❌ پیش‌پرواز AWS ناموفق بود (${escapeHtml(r.code || 'نامشخص')}).\n\n${r.message ? escapeHtml(r.message) : ''}` };
}

// ---------- هوک‌های تست (بدون اثر روی ران‌تایم ورکر) ----------
// برای پوشش نگهبان ۶۴ بایتی و گلوگاه edit در worker.test.mjs
export const __testHooks = {
  renderSingleIpText,renderBatchIpText,
  recordAccountObservation,
  runAccountReports,
  purgeDatacenterControlPlane,
  executeAwsCreate,executeRestore,reconcileOperationReceipt,isValidSshPublicKey,awsDescribeByName,migrateLegacyKv,addAudit,loadAudit,runSchedForUser,formatServerForWeb,loadSchedSnap,saveSchedSnap,scheduleKey,getBasicDetails,awsSignService,awsSignEc2,awsCreditBalance,refreshAwsBilling,refreshAwsAccount,mapLimit,getDigitalOceanTraffic,billingAccountIdentity,credential,sameOrigin,providerScope,controlCall,runWithLock,apiRequest,ec2Query,mintSession,openSession,setConnectPassword,verifyConnectPassword,mintLiveBootstrap,openLiveBootstrap,handleApiCreateServerCore,executeDirectAction,fetchMonthSpend,fetchCreditUsed,priceForPlan,integrateBandwidth,handleApiBilling,handleApiAction,
  refreshWarningsList,formatWarningsList,storeWarningsList,loadWarningsList,ackByIndex,
  runDeliveryWatchdog,settleAccepted,runTimedActions,runCronTick,runMonitoringForUser,loadMonState,loadAwsBill,resumeWorkflows,runWorkflowStep,observeResource,executeAction,runScheduledBackup,tagVal,awsResolveNetwork,showSnapCfg,
  resolveProviderLocation,
  normalizeBillingSnapshot,
  projectEom,
  resolveAwsPrice,
  awsPriceCacheKey,
  TG_CALLBACK_LIMIT,
  TG_EDIT_MIN_INTERVAL_MS,
  IP_POLL_MAX_MS,
  encryptToken,
  decryptToken,
  getProviders,
  getCatalog,
  saveProviders,
  awsKeys,
  awsCallerFingerprint,
  awsCreds,
  awsEnvReady,
  maskAwsKeyId,
  rotateAwsProviderKeys,
  withAwsRotateKb,
  formatAwsHealthReport,
  formatDatacentersMenuText,
  formatSettingsText,
  showSettings,
  showDatacentersMenu,
  showDashboard,
  showAddDcMenu,
  showAwsToolsMenu,
  curateLinodeTypes,
  sizeFitsRegion,
  linodeAvailKey,
  linodePlanAvailability,
  linodeRegionConflict,
  linodeConflictBotText,
  linodeConflictShortText,
  awsHealthOf,
  probeAwsKeyHealth,
  loadAwsHealth,
  saveAwsHealth,
  awsHealthKey,
  recordAwsHealthFromFailure,
  clearAwsHealthOnSuccess,
  resetAwsHealthSuccessCache,
  isValidAwsAccessKeyId,
  isValidAwsSecretAccessKey,
  isValidCbProviderId,
  resolveCbProvider,
  resolveCbToken,
  openCbToken,
  registerIpWatch,
  loadIpWatch,
  runIpWatchesForUser,
  cbByteLen,
  truncateToBytes,
  wizCb,
  safeCallbackData,
  sanitizeKeyboard,
  parseTgRetryAfter,
  noteError,
  readLatestError,
  lastErrorNote,
  throttledEditTelegramMessage,
  __resetTgEditThrottle: () => tgEditLastAt.clear(),
};


function getDashboardHtml() { return DASHBOARD_HTML; }

async function awsLegacyScope(provider,env) {
  return 'aws:'+await sha256Hex(awsKeys(env,provider).id||provider.id);
}

async function migratedAwsIdentity(provider,scope,env) {
  if (!awsScopeName(scope)) return false;
  const state = await controlActor(env,scope,{op:'aws-scope-locate'});
  return state.ok && state.phase==='ready' && 'aws:'+await awsCallerFingerprint(provider,env)===scope;
}

async function providerScope(provider,env,{offline=false}={}) {
  if(provider.type==='aws') {
    const legacy = await awsLegacyScope(provider,env);
    const linked = await controlActor(env,legacy,{op:'aws-scope-locate'});
    if (linked.ok&&awsScopeName(linked.target)) return linked.target;
    // Offline maintenance addresses the original actor. Its own routing
    // guard still prevents writes into any frozen source.
    if (offline) return legacy;
    const registry = await controlActor(env,AWS_SCOPE_REGISTRY,{op:'aws-scope-registry'});
    if (registry.ok&&!registry.enabled) return legacy;
    // Unknown keys cannot create a fresh operational scope for an account
    // whose safety state is migrating or active. Only verified rotation
    // can attach a new, unused key to that account.
    const identity = registry.ok ? await awsCallerFingerprint(provider,env) : null;
    if (!identity) return 'aws-unverified';
    const target = await controlActor(env,'aws:'+identity,{op:'aws-scope-locate'});
    return target.ok && (!target.phase || target.phase==='aborted') ? legacy : 'aws-unverified';
  }
  const known=provider.accountId||await safeKvGet('account_scope_'+await sha256Hex(String(provider.token||provider.id)),env);
  if(known)return provider.type+':'+await sha256Hex(String(known));
  if(offline)return null;
  const identity=await billingAccountIdentity(provider,env);
  // Fail closed for mutation scopes if the provider's account identity cannot be verified.
  if(!identity)return null;
  return provider.type+':'+await sha256Hex(identity.slice(identity.indexOf(':')+1));
}

async function mapLimit(items,limit,fn) {
  const out=new Array(items.length);let cursor=0;
  await Promise.all(Array.from({length:Math.min(limit,items.length)},async()=>{while(cursor<items.length){const i=cursor++;out[i]=await fn(items[i],i);}}));return out;
}
async function billingAccountIdentity(p,env) {
  const endpoint=p.type==='do'?'/account':'/account';
  const r=await apiRequest(p,endpoint,'GET',null,env);
  const id=p.type==='do'?r.account?.uuid:r.euuid;
  // Token fingerprint dedupes exact aliases only. A missing account ID is not treated as a new known account.
  if(id)await safeKvPut('account_scope_'+await sha256Hex(String(p.token||p.id)),String(id),env,86400);
  return id?p.type+':'+String(id):null;
}
async function refreshAwsAccount(userId,p,env) {
  const e={...env,__accountScope:await providerScope(p,env),__controlResource:'billing'};
  const authoritative=await controlCall(e,userId,p.id,{op:'billingcache'});
  const cached=authoritative.cache||await loadAwsBill(userId,p,env);
  if(cached?.updatedAt && Date.now()-Date.parse(cached.updatedAt)<3600000)return cached;
  const got=await controlCall(e,userId,p.id,{op:'acquire',resource:'billing'});
  if(!got.ok)return cached||{ok:false,error:'به‌روزرسانی صورتحساب فعلاً در دسترس نیست یا در حال انجام است.'};
  try {
    const current=await controlCall(e,userId,p.id,{op:'billingcache'});
    const latest=current.cache;
    if(latest?.updatedAt&&Date.now()-Date.parse(latest.updatedAt)<3600000)return latest;
    const budget=await controlCall(e,userId,p.id,{op:'billingattempt'});
    if(!budget.ok)return latest||cached||{ok:false,error:'بودجهٔ استعلام ساعتی مصرف شده؛ بعداً دوباره تلاش کنید.'};
    const result=await refreshAwsBilling(e,null,undefined,p);
    if(result.ok){await controlCall(e,userId,p.id,{op:'billingcache',value:result});await saveAwsBill(userId,p,result,e);}
    return result.ok?result:cached?{...cached,refreshError:result.error}:result;
  }finally{await controlCall(e,userId,p.id,{op:'release',resource:'billing',token:got.token});}
}

function scheduleKey(providerId,serverId){return String(providerId)+":"+String(serverId);}
