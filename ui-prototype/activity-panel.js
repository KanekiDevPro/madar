import { persianDateLocale } from './panel-format.js';
import { ApiError } from './api-client.js';
import { knownNumber } from './api-client.js';
import { plannedReviews } from './server-insights.js';
import { reminderPanel } from './server-insights.js';
export function createActivityPanel({ readReceipts, esc, pendingReads, state, client, render, toast, normalizeOperationReceipt, text, reviews, auditNames, statusBadge, reconciliationSummary, canMutate, icon, navigate, fa, timestamp, workspace, money, coveragePanel }){
function receiptIdentity(receipt) {
  return JSON.stringify([receipt.providerId,String(receipt.serverId),receipt.id]);
}

function isOperationRead(row) {
  return row.read===true||row.reviewed===true||readReceipts.has(receiptIdentity(row));
}

function matchesReadFilter(row,filter) {
  return filter==='all'||isOperationRead(row)===(filter==='read');
}

function markReadButton(row) {
  if(isOperationRead(row))return '';
  const key=receiptIdentity(row);
  return `<button class="btn small" data-action="mark-read" data-receipt-key="${esc(key)}"${pendingReads.has(key)?' disabled':''}>خوانده شد</button>`;
}

async function markOperationRead(key) {
  const row=state.receipts.find(row=>receiptIdentity(row)===key)||state.warnings.find(row=>receiptIdentity(row)===key);
  if(!row||!client.authenticated||isOperationRead(row)||pendingReads.has(key))return;
  const stamp=state.session;
  pendingReads.add(key);
  render();
  try {
    const data=await client.request('/api/operation/read',{method:'POST',body:{
      providerId:row.providerId,serverId:String(row.serverId),operationId:row.id
    }});
    if(stamp!==state.session)return;
    if(data.read!==true)throw new ApiError('ثبت وضعیت خوانده‌شدن تأیید نشد.');
    readReceipts.add(key);
    toast('به‌عنوان خوانده‌شده ثبت شد.');
  }catch(error){
    if(stamp===state.session)toast(error instanceof ApiError?error.data?.message||error.message:'ثبت خوانده‌شدن ممکن نشد.');
  }finally{
    if(stamp===state.session){
      pendingReads.delete(key);
      render();
    }
  }
}

function matchesActionConfirmation(data, id) {
  return data.ok===true && data.operationId===id && ['accepted','succeeded'].includes(data.operationState) &&
    !data.unknown && !data.timeout && !data.effect;
}

function mergeServerOperations(ops){if(!Array.isArray(ops))return;for(const raw of ops){if(!raw||!raw.id)continue;const norm=normalizeOperationReceipt(raw),idx=state.receipts.findIndex(r=>receiptIdentity(r)===receiptIdentity(norm));if(idx>=0)state.receipts[idx]={...state.receipts[idx],...norm,read:state.receipts[idx].read||norm.read,reconciliation:norm.reconciliation||state.receipts[idx].reconciliation||null};else state.receipts.push(norm);}state.receipts.sort((a,c)=>String(c.dispatchedAt||'').localeCompare(String(a.dispatchedAt||'')));}
function intakePanel() {
  if (client.role !== 'admin') return '';
  const error = state.errors.intake;
  const rows = state.intakes;
  const pending = state.operationsBusy && !state.loaded.has('intake');
  const fallback = error ? '' : pending || !state.loaded.has('intake')
    ? '<p class="empty" role="status">در حال خواندن ورودی‌های ربات…</p>'
    : '<p class="empty">ورودی نیمه‌کاره‌ای نیست.</p>';
  return `<section class="panel" data-intake-panel>
    <div class="panel-heading"><div><h2>ورودی‌های تلگرام</h2><p>پیام‌هایی که ربات هنوز پردازش نکرده یا پردازششان متوقف شده است.</p></div></div>
    ${error ? `<div class="section-feedback"><p role="alert">خواندن ورودی‌های تلگرام ممکن نشد.${rows.length ? ' آخرین دادهٔ دریافت‌شده نمایش داده می‌شود.' : ''}</p><button class="btn small" data-action="operations-retry"${state.operationsBusy ? ' disabled' : ''}>تلاش دوباره</button></div>` : ''}
    ${rows.length ? `<div class="table-wrap"><table><thead><tr><th>شناسه</th><th>نوع</th><th>وضعیت</th><th>زمان دریافت</th><th>اقدام</th></tr></thead>
    <tbody>${rows.map(i=>`<tr data-intake-status="${esc(i.status)}"><td><bdi>${text(String(i.id))}</bdi></td><td>${text(i.kind)}</td><td>${i.status==='done'?'<span class="badge">انجام‌شده</span>':i.status==='failed'?'<span class="badge danger">پردازش ناموفق</span>':'<span class="badge warn">نیمه‌کاره</span>'}${i.delivery==='failed'?' <span class="badge warn">ارسال پاسخ ناموفق</span>':''}</td>
    <td>${i.receivedAt?text(new Date(Number(i.receivedAt)).toLocaleString(persianDateLocale)):'—'}</td><td>${i.status!=='done'?`<button class="link-btn" data-action="intake-close" data-id="${esc(i.id)}"${error || state.operationsBusy ? ' disabled' : ''}>بستن</button>`:''}</td></tr>`).join('')}</tbody></table></div>` : fallback}
  </section>`;
}
const receiptFilters={all:'همهٔ رسیدها',unknown:'نامعلوم',pending:'در جریان',failed:'ناموفق',succeeded:'تکمیل‌شده'};
const deliveryFilters={all:'همهٔ وضعیت‌های تحویل',retrying:'در انتظار ارسال مجدد',stopped:'ارسال متوقف',delivered:'تحویل تأییدشده',unconfirmed:'تأییدنشده'};
const readFilters={unread:'خوانده‌نشده',read:'خوانده‌شده',all:'همه'};
function reviewFilter(key,options) {
  const label={receipt:'وضعیت رسید',delivery:'وضعیت تحویل',receiptRead:'وضعیت خواندن رسید',warningRead:'وضعیت خواندن هشدار'}[key];
  return `<label class="review-filter">${label}<span class="create-select-wrap"><select class="field" name="${key}-status" data-review-filter="${key}">
    ${Object.entries(options).map(([value,label])=>`<option value="${value}"${reviews[key]===value?' selected':''}>${label}</option>`).join('')}</select></span></label>`;
}

function operationsPage(){return `<div class="page-stack"><section class="panel" data-operations-panel><div class="panel-heading"><div><h2>رسیدهای عملیات</h2><p>اول وضعیت رسید را بررسی کنید. اگر نتیجه هنوز نامعلوم است، برای باز کردن قفل شناسهٔ همان عملیات را وارد کنید.</p></div><div class="review-filters">${reviewFilter('receipt',receiptFilters)}${reviewFilter('receiptRead',readFilters)}</div></div>
  ${state.errors.operations ? `<div class="section-feedback"><p role="alert">${esc(state.errors.operations)}</p><button class="btn small" data-action="operations-retry"${state.operationsBusy?' disabled':''}>تلاش دوباره</button></div>` : ''}
  <div class="table-wrap"><table><thead><tr><th>عملیات</th><th>حساب / منبع</th><th>نتیجه</th><th>شواهد ارائه‌دهنده</th><th>شناسه</th><th>بررسی / تأیید</th></tr></thead><tbody>${state.receipts.filter(r=>matchesReadFilter(r,reviews.receiptRead)&&(reviews.receipt==='all'||
  (reviews.receipt==='pending'?['dispatching','accepted','pending'].includes(r.status):reviews.receipt===r.status))).map(r=>`<tr data-receipt-id="${esc(r.id)}" data-receipt-provider="${esc(r.providerId)}"><td>${text(auditNames[r.action]||r.action)}${r.param?' (<bdi>'+esc(r.param)+'</bdi>)':''}</td><td><bdi>${text(r.providerId)} / ${text(r.serverId)}</bdi></td><td>${statusBadge(r.status)}${r.reviewed?' <span class="badge neutral">تأییدشده</span>':''}</td><td>${reconciliationSummary(r.reconciliation)}</td><td><bdi>${esc(r.id)}</bdi></td><td><div class="row" style="gap:6px"><button class="btn small" data-action="receipt" data-receipt-key="${esc(receiptIdentity(r))}">استعلام رسید</button>${markReadButton(r)}${r.status==='unknown'&&!r.reviewed&&canMutate()?`<button class="btn small" data-action="prepare-ack" data-receipt-key="${esc(receiptIdentity(r))}" ${r.reconciliation?.reviewReady?'':'disabled'} title="پس از استعلام موفق و بررسی شواهد فعال می‌شود">تأیید و بازکردن قفل</button>`:''}</div></td></tr>`).join('')||`<tr><td colspan="6">${state.errors.operations?'وضعیت رسیدها نامعلوم است.':state.loaded.has('operations')?(state.receipts.length?'رسیدی با این فیلتر نیست.':'رسیدی ثبت نشده است.'):'در حال خواندن رسیدها…'}</td></tr>`}</tbody></table></div></section><section class="panel"><div class="panel-heading"><div><h2>Audit دریافتی</h2><p>Audit ثبت رویداد است، نه اثبات تکمیل عملیات.</p></div></div><div class="table-wrap"><table><thead><tr><th>رویداد</th><th>منبع</th><th>ارائه‌دهنده</th><th>جزئیات</th><th>زمان</th></tr></thead><tbody>${state.audit.map(a=>`<tr><td>${text(auditNames[a.a]||a.a)}</td><td><bdi>${text(a.id)}</bdi></td><td>${text(a.p)}</td><td>${text(a.to)}</td><td><bdi>${text(a.t)}</bdi></td></tr>`).join('')||'<tr><td colspan="5">رویدادی دریافت نشده است.</td></tr>'}</tbody></table></div></section>${intakePanel()}</div>`;}
function activityPanel(){return `<section class="panel"><div class="panel-heading"><h2>آخرین رویدادهای Audit</h2><button class="link-btn" data-action="navigate" data-page="operations">مشاهدهٔ همه</button></div><div class="activity-list">${state.audit.slice(0,3).map(a=>`<div class="activity">${icon('clock')}<div><p>${text(auditNames[a.a]||a.a)}</p><small><bdi>${text(a.id)}</bdi> · ${text(a.t)}</small></div></div>`).join('')||(state.loaded.has('audit')?'<p class="empty">رویدادی دریافت نشده است.</p>':state.errors.audit?'':'<p class="help-text">در حال دریافت تاریخچه…</p>')}</div></section>`;}

function deliveryState(notification) {
  if (notification?.deadLettered===true) return 'stopped';
  if (notification?.delivered===true) return 'delivered';
  return knownNumber(notification?.nextAttemptAt)!=null?'retrying':'unconfirmed';
}

async function inspectWarning(providerId,id) {
  reviews.receipt='all';
  const warning=state.warnings.find(row=>row.providerId===providerId&&row.id===id);
  reviews.receiptRead=warning&&isOperationRead(warning)?'read':'unread';
  navigate('operations');
  await inspectOperation(providerId,id);
}
async function inspectOperation(providerId,id) {
  if(!providerId||!id||!client.authenticated)return;
  const stamp=state.session;
  const route=location.hash;
  try {
    const data=await client.request('/api/operation?'+new URLSearchParams({providerId,id}));
    if(stamp!==state.session||state.page!=='operations'||location.hash!==route)return;
    if(!data.operation||(data.operation.id&&data.operation.id!==id)||(data.operation.providerId&&data.operation.providerId!==providerId)){
      toast('این رسید در دسترس نیست.');return;
    }
    mergeServerOperations([{...data.operation,id,providerId}]);
    render();
    const selector=`[data-receipt-id="${CSS.escape(id)}"][data-receipt-provider="${CSS.escape(providerId)}"] button[data-action="receipt"]`;
    const button=document.querySelector(selector);
    if(button instanceof HTMLElement)button.focus();
  } catch(error) {
    if(stamp===state.session&&state.page==='operations'&&location.hash===route)toast(error instanceof ApiError?error.message:'خواندن رسید ناموفق بود.');
  }
}

function deliverySummary(notification) {
  const delivery=notification || {};
  const attempts=knownNumber(delivery.attempts);
  const next=knownNumber(delivery.nextAttemptAt);
  const status=deliveryState(delivery);
  const labels={stopped:'ارسال متوقف شد',delivered:'تحویل در دست‌کم یک کانال',retrying:'در انتظار ارسال مجدد دوباره',unconfirmed:'تحویل تأیید نشده'};
  const reasons={'attempts-exhausted':'سقف تلاش','sends-unacked-limit':'سقف ارسال بدون تأیید','permanent':'رد دائمی مقصد','provider-removed':'حساب حذف‌شده'};
  const reason=status==='stopped' && Object.hasOwn(reasons,delivery.reason) ? reasons[delivery.reason] : '';
  return `<div class="delivery-summary" data-delivery-state="${status}"><span class="badge ${status==='delivered'?'':status==='unconfirmed'?'neutral':'warn'}">${labels[status]}</span>
    ${attempts!=null?`<small>${fa(attempts)} تلاش</small>`:''}${reason?`<small>${reason}</small>`:''}
    ${status==='retrying'?`<small>تلاش بعدی: ${timestamp(next)}</small>`:''}</div>`;
}

function alertsPage() {
  const failed=!!state.errors.warnings||!!state.errors.servers;
  const warnings=state.warnings.filter(w=>matchesReadFilter(w,reviews.warningRead)&&
    (reviews.delivery==='all'||deliveryState(w.notification)===reviews.delivery));
  const fallback=failed?'وضعیت دریافت هشدارها کامل نیست.':state.warnings.length?'هشداری با این فیلتر نیست.':'هشداری در دادهٔ دریافتی نیست.';
  return `<div class="page-stack">${client.role==='admin'?plannedReviews(state.servers,workspace.metadata,esc)+reminderPanel(state.servers,workspace.metadata,esc,fa,money,workspace.labels):''}<section class="panel"><div class="panel-heading"><div>
    <h2>هشدارهای عملیات</h2><p>وضعیت تحویل اعلان و رسید عملیات را بررسی کنید.</p></div><div class="review-filters">${reviewFilter('delivery',deliveryFilters)}${reviewFilter('warningRead',readFilters)}</div></div>
    <div class="alert-list">${warnings.map(w=>`<article class="alert-item">${icon('warning')}<div>
      <h3><bdi>${text(w.providerId)} / ${text(w.serverId)}</bdi></h3><p>${text(w.warning)}</p>
      <p>شناسهٔ عملیات: <bdi>${text(w.id)}</bdi></p>${statusBadge(w.state||'unknown')}
      ${deliverySummary(w.notification)}
      <div class="row settings-actions"><button class="link-btn" data-action="warning-receipt" data-id="${esc(w.id)}" data-provider="${esc(w.providerId)}">بررسی رسید عملیات</button>${markReadButton(w)}</div>
    </div></article>`).join('')||`<p class="empty">${fallback}</p>`}</div></section>${coveragePanel()}</div>`;
}

return { inspectOperation, isOperationRead, operationsPage, alertsPage, activityPanel, mergeServerOperations, receiptIdentity, matchesActionConfirmation, markOperationRead, inspectWarning };
}
