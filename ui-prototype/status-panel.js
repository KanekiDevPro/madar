import { persianDateLocale } from './panel-format.js';
import { visuals } from './overview-visuals.js';
import { knownNumber } from './api-client.js';
import { comparableBillingPeriods } from '../release/src/billing-period.js';
import { backupVersionCount } from './panel-insights.js';
import { ApiError } from './api-client.js';
import { accountHealth } from './panel-insights.js';
export function createStatusPanel({ icon, fixture, state, fa, money, unreadWarnings, text, esc, serverPanel, activityPanel, alertCount, accountReads, client, render, loadSection, pendingAccountReads, accountHistory, logo }){
function entryLoading(label){
  return `<section class="panel entry-loading"><p role="status">${label}</p><div class="entry-placeholders" aria-hidden="true"><i></i><i></i><i></i></div></section>`;
}
function loginPage(){return `<section class="panel settings-panel login-panel"><div class="row">${icon('shield')}<h2>ورود به فضای کاری</h2></div><p class="help-text">با رمز یک‌بارمصرف ربات تلگرام یا رمز پنل وارد شوید. با بارگذاری دوبارهٔ صفحه، ورود مجدد لازم است.</p><button class="btn primary" data-action="login">ورود به پنل</button> <button type="button" class="btn" data-guide>راهنمای شروع</button>${fixture?'<div class="demo-warning">برای پیش‌نمایش محلی: رمز مدیر <bdi>local-admin</bdi> و مشاهده‌گر <bdi>local-viewer</bdi> ساختگی هستند.</div>':''}</section>`;}
/** @param {string} label @param {string} value @param {string} unit @param {string} footer */function metric(label,value,unit,footer){return `<article class="metric"><div class="metric-top">${icon(({'سرورهای روشن':'server','هزینهٔ این دوره':'wallet','ترافیک مشاهده‌شده':'chart','هشدارهای عملیات':'bell'})[label])}${label}</div><div class="metric-value"><bdi>${value}</bdi>${unit?`<small><bdi>${unit}</bdi></small>`:''}</div><div class="metric-foot">${footer}</div></article>`;}
function comparableAggregate() {
  const result=state.billing?.aggregate;
  const accounts=Array.isArray(state.billing?.accounts)?state.billing.accounts.filter(a=>knownNumber(a.mtdUsage)!=null):[];
  if (!accounts.length || result?.comparablePeriods===false || !comparableBillingPeriods(accounts)) return null;
  return accounts.every(a=>a.currency===result?.currency) ? result : null;
}
function costNote(total) {
  if (state.errors.billing) return 'دریافت هزینه‌ها ناموفق بود';
  if (!state.billing) return 'هزینه‌ها هنوز دریافت نشده‌اند';
  if (!total || knownNumber(total.value) == null) return 'هزینه‌ها قابل جمع نیستند';
  return total.partial ? 'فقط حساب‌های دارای داده' : 'جمع هزینهٔ حساب‌ها';
}
function metrics(){const known=state.servers.filter(s=>s.traffic!=null&&s.traffic>=0),sum=known.reduce((n,s)=>n+s.traffic,0),agg=state.errors.billing?null:comparableAggregate();return `<section class="metrics">${metric('سرورهای روشن',state.loaded.has('servers')?fa(state.servers.filter(s=>s.status==='active').length):'—','از '+fa(state.servers.length)+' سرور',state.partial.length?'فهرست ناقص':'طبق گزارش دیتاسنتر')}${metric('هزینهٔ این دوره',agg?money(agg.value,agg?.currency||'USD'):'—','',costNote(agg))}${metric('ترافیک مشاهده‌شده',known.length?fa(sum):'—','GiB',fa(known.length)+' از '+fa(state.servers.length)+' منبع · جمع جزئی')}${metric('هشدارهای عملیات',state.loaded.has('servers')&&!state.errors.warnings&&!state.errors.servers?fa(unreadWarnings().length):'—','مورد',state.errors.warnings||state.errors.servers?'دریافت کامل نشد':'هشدار خوانده‌نشده')}</section>`;}
function priorityReview() {
  const warnings=unreadWarnings();
  if (!warnings.length) return '';
  return `<section class="panel priority-review"><div class="panel-heading">
    <h2>موارد نیازمند بررسی</h2><button class="link-btn" data-action="navigate" data-page="alerts">همهٔ هشدارها</button></div>
    <ul>${warnings.slice(0,2).map(w=>`<li>${icon('warning')}<span>${text(w.warning)}</span>
      <button class="btn small" data-action="warning-receipt" data-id="${esc(w.id)}" data-provider="${esc(w.providerId)}">بررسی رسید</button></li>`).join('')}</ul></section>`;
}

function firstAccount(){
  if(!state.loaded.has('servers')||state.errors.servers||state.busy||state.partial.length||
     state.providers.length||state.servers.length||accountReads.size)return '';
  const admin=client.role==='admin';
  return `<section class="panel settings-panel" data-first-account aria-labelledby="first-account-title">
    <h2 id="first-account-title">حسابی برای نمایش پیدا نشد</h2>
    <p class="help-text">${admin?'در گفت‌وگوی خصوصی ربات، منوی شروع را باز کنید و افزودن حساب را بزنید. سپس فهرست را تازه کنید.':'از مدیر بخواهید دسترسی و اتصال حساب را بررسی کند.'}</p>
    <button type="button" class="btn" data-guide>راهنمای شروع</button>
  </section>`;
}
function overview() {
  return `<div class="dashboard-stack">${firstAccount()}${overviewStatus()}${metrics()}${priorityReview()}${visuals(state,comparableAggregate(),esc,fa,money)}${serverPanel(true)}
    <div class="overview-grid">${connectionsPanel()}${activityPanel()}</div>${telemetryPanel()}</div>`;
}
function telemetryPanel() {
  return `<section class="panel telemetry-summary"><div class="row">${icon('chart')}<div>
    <h2>ترافیک و کیفیت داده</h2><p>پوشش زمانی و تاریخچهٔ خروجی مشاهده‌شدهٔ حساب‌ها</p></div></div>
    <button class="link-btn" data-action="navigate" data-page="traffic">مشاهدهٔ ترافیک ${icon('arrow')}</button></section>`;
}

/** @param {string|number|null} input */
function timestamp(input) {
  if (input === null || input === '') return '—';
  const time = new Date(input);
  return Number.isFinite(time.getTime())
    ? `<time dir="rtl" datetime="${time.toISOString()}">${esc(time.toLocaleString(persianDateLocale, {dateStyle:'medium',timeStyle:'short'}))}</time>`
    : '—';
}

function overviewStatus() {
  const inventoryLabel=state.errors.servers ? 'دریافت ناموفق'
    : state.partial.length ? 'فهرست ناقص' : state.inventoryAt ? 'دریافت شد' : 'در حال دریافت';
  const count=alertCount();
  const unknown=!!state.errors.servers || !!state.errors.warnings || !state.loaded.has('servers');
  const alertNote=count ? 'مورد نیازمند بررسی' : unknown ? 'وضعیت نامعلوم' : 'موردی گزارش نشده';
  const backupIssues=state.backups?.scopes.filter(row=>row.status==='overdue'||row.status==='missing').length;
  const unavailable=state.backups?.scopes.some(row=>row.status==='unavailable');
  const incomplete=!!state.errors.backups || state.backups?.coverage==='partial' || unavailable;
  const backupNote=incomplete ? 'بررسی کامل نشد' : !state.backups ? 'در حال بررسی'
    : backupIssues ? 'حوزه نیازمند بررسی' : state.backups.scopes.length ? 'در بازهٔ هدف' : 'وضعیت نامعلوم';
  const connections=state.providers.length>0;
  return `<section class="metrics overview-status" data-overview-status aria-labelledby="overview-status-title">
    <article class="metric">
      <h2 class="metric-top" id="overview-status-title">${icon('server')}وضعیت زیرساخت</h2>
      <div class="metric-value">${connections?fa(accountReads.size):'—'}</div>
      <div class="metric-foot">${connections?'اتصال ثبت‌شده':inventoryLabel}</div>
    </article>
    <article class="metric">
      <div class="metric-top">${icon('clock')}آخرین همگام‌سازی</div>
      <div class="metric-value sync-state">${inventoryLabel}</div>
      <div class="metric-foot">${timestamp(state.inventoryAt)}</div>
    </article>
    <button class="metric status-link" data-action="navigate" data-page="alerts">
      <span class="metric-top">${icon('bell')}مرکز هشدارها</span>
      <span class="metric-value${count||unknown?' status-warning':''}">${!count&&unknown?'—':fa(count)}</span>
      <span class="metric-foot">${alertNote}</span>
    </button>
    ${client.role==='admin'?`<button class="metric status-link" data-action="navigate" data-page="backups">
      <span class="metric-top">${icon('shield')}پشتیبان‌گیری</span>
      <span class="metric-value${backupIssues||incomplete?' status-warning':''}">${!incomplete&&state.backups?.scopes.length?fa(backupIssues):'—'}</span>
      <span class="metric-foot">${backupNote}</span>
    </button>`:''}
  </section>`;
}

const backupLabels = {
  current:'در بازهٔ هدف', overdue:'گذشته از بازهٔ هدف', missing:'نسخهٔ معتبر پیدا نشد', unavailable:'وضعیت در دسترس نیست',
};
const archiveLabels = {disabled:'اتصال R2 فعال نیست',copied:'نسخه ذخیره شد',failed:'آخرین کپی ناموفق',unconfirmed:'ثبت کپی تأیید نشده'};

function backupPage() {
  const data=state.backups;
  const error=state.errors.backups;
  const rank={overdue:0,missing:1,unavailable:2,current:3};
  const rows=(data?.scopes||[]).slice().sort((a,b)=>rank[a.status]-rank[b.status]);
  return `<section class="panel backup-panel" data-backup-panel>
    <div class="panel-heading"><div><h2>سلامت بکاپ کنترل‌پلن</h2>
    <p>${data ? 'هدف فاصلهٔ بکاپ: '+fa(data.rpoMs/3600000)+' ساعت' : 'زمان و وضعیت آخرین نسخهٔ معتبر هر حوزه'}</p></div>
    <div class="row"><button class="btn small" data-workspace-action="recovery-export" ${data?'':'disabled'}>دریافت گزارش بازیابی</button>
    <button class="btn small" data-action="backup-refresh"${state.backupBusy?' disabled':''}>${icon('refresh')} به‌روزرسانی وضعیت</button></div></div>
    ${error?`<div class="section-feedback"><p role="alert">خواندن وضعیت بکاپ ممکن نشد.${data?' آخرین وضعیت دریافت‌شده نمایش داده می‌شود.':''}</p></div>`:''}
    ${data?.coverage==='partial'?'<div class="section-feedback"><p role="status">وضعیت بکاپ برای همهٔ حساب‌ها قابل بررسی نبود.</p></div>':''}
    ${rows.length?`<div class="backup-grid">${rows.map(row=>`<article class="backup-scope" data-backup-status="${esc(row.status)}">
      <div class="row"><h3>${row.scope==='auth-v2'?'حوزهٔ مشترک':`<bdi>${esc(row.scopeName||row.scope)}</bdi>`}</h3>
      <span class="badge ${row.status==='current'?'':'warn'}">${backupLabels[row.status]}</span></div>
      <dl><div><dt>آخرین بکاپ معتبر</dt><dd>${timestamp(row.lastBackupAt)}</dd></div>
      <div><dt>تعداد رکوردها</dt><dd>${fa(row.count)}</dd></div>
      <div><dt>نسخه‌های موجود</dt><dd>${backupVersionCount(row,fa)}</dd></div>
      <div><dt>آخرین اجرای بازیابی</dt><dd>${row.lastRestore?`${timestamp(row.lastRestore.at)} · ${fa(row.lastRestore.created)} بازیابی · ${fa(row.lastRestore.rejected)} رد`:
       row.restoreStatus==='unavailable'?'در دسترس نیست':'اجرایی ثبت نشده'}</dd></div>
      ${Object.hasOwn(archiveLabels,row.archiveStatus)?`<div><dt>آرشیو مستقل</dt><dd>${row.archiveReadBack?'ذخیره و بازخوانی شد':archiveLabels[row.archiveStatus]}</dd></div>`:''}</dl>
    </article>`).join('')}</div>`:!error?`<p class="empty" role="status">${state.backupBusy||!data?'در حال بررسی وضعیت بکاپ…':'هیچ حوزه‌ای گزارش نشده است.'}</p>`:''}
  </section>`;
}

async function loadBackupHealth() {
  if (client.role !== 'admin' || state.backupBusy) return;
  const stamp=state.session;
  state.backupBusy=true;
  render();
  await loadSection('backups', async ()=>{
    const data=await client.request('/api/backup/status');
    const rpoMs=knownNumber(data.rpoMs);
    if (!rpoMs || rpoMs<0 || !Array.isArray(data.scopes) || data.scopes.some(row=>!row||typeof row.scope!=='string')) {
      throw new ApiError('قرارداد وضعیت بکاپ معتبر نیست.');
    }
    if (stamp===state.session) state.backups={rpoMs,coverage:data.coverage==='partial'?'partial':'complete',scopes:data.scopes.map(row=>({
      ...row,status:Object.hasOwn(backupLabels,row.status)?row.status:'unavailable',
    }))};
  });
  if (stamp!==state.session) return;
  state.backupBusy=false;
  render();
}
function connectionsPanel(){
  const labels={complete:'کامل',partial:'ناقص',unavailable:'در دسترس نیست'};
  const causes={'permission-denied':'دسترسی خواندن رد شد','unauthorized':'احراز هویت رد شد','invalid-credentials':'مشخصات اتصال نامعتبر است','identity-unavailable':'هویت حساب تأیید نشد','rate-limited':'سقف درخواست ارائه‌دهنده پر شد','time-budget':'مهلت دریافت پایان یافت','invalid-response':'پاسخ ارائه‌دهنده نامعتبر بود','partial-pages':'دریافت صفحه‌های بعدی کامل نشد',truncated:'فهرست به سقف دریافت رسید','read-failed':'خواندن فهرست ممکن نشد',exception:'خواندن فهرست ممکن نشد'};
  const items=Array.from(accountReads.values(),p=>{
    const target=p.aliasOf||p.id;
    const pending=pendingAccountReads.has(target);
    const aliasLabel=p.aliasOf?'همان حساب «'+(accountReads.get(p.aliasOf)?.name||p.aliasOf)+'»؛ نتیجه از اتصال اصلی دریافت شده است.':'';
    const count=state.servers.filter(s=>s.providerId===target).length;
    const lastComplete=accountHistory.get(p.id)?.lastComplete;
    const finances=state.errors.billing?null:state.billing?.accounts?.find(row=>row.providerId===target);
    const credit=finances&&!finances.error&&!finances.freshness?.stale?finances.availableCredit??finances.creditRemaining:null;
    const showAttempt=p.status!=='complete'||p.reason||p.attemptedAt!==lastComplete;
    return `<div class="provider-item account-inventory" data-account-read="${esc(p.id)}">
      ${logo(p.type)}
      <div class="provider-info">
        <b dir="auto" translate="no">${esc(p.name||p.id)}</b>
        <small><bdi>${esc(p.id)}</bdi>${p.status==='unavailable'?'':' · '+fa(count)+' منبع دریافت‌شده'}</small>
        ${aliasLabel?'<small>'+esc(aliasLabel)+'</small>':''}
        ${showAttempt?`<small>آخرین تلاش ${timestamp(p.attemptedAt)}${p.reason?' · '+esc(causes[p.reason]||causes['read-failed']):''}</small>`:''}
        ${accountHealth(p,accountHistory.get(p.id)?.issues||[],causes,esc,fa,timestamp)}
        ${credit==null?'':`<small>اعتبار گزارش‌شده <bdi dir="ltr">${money(credit,finances.currency||'USD')}</bdi> · ${timestamp(finances.freshness?.fetchedAt)}</small>`}
        <small data-last-complete>${lastComplete?'آخرین دریافت کامل '+timestamp(lastComplete):'زمان دریافت کامل در دسترس نیست'}</small>
      </div>
      <div class="account-read-actions">
        <span class="badge ${p.status==='complete'?'neutral':'warn'}">${labels[p.status]}</span>
        <button class="btn small" data-action="account-retry" data-account="${esc(target)}" ${state.busy||state.mutating||pending?'disabled':''}>${pending?'در حال دریافت…':'دریافت دوباره'}<span class="context-only"> <bdi>${esc(accountReads.get(target)?.name||target)}</bdi></span></button>
      </div>
    </div>`;
  }).join('');
  return `<section class="panel"><div class="panel-heading"><div><h2>اتصال‌های ثبت‌شده</h2><p>سلامت اتصال، زمان دریافت و خطاهای اخیر هر حساب</p></div></div><div class="provider-list">${items||'<p class="empty">اتصالی دریافت نشده است.</p>'}</div></section>`;
}

return { timestamp, loadBackupHealth, overview, backupPage, entryLoading, loginPage, priorityReview, telemetryPanel, comparableAggregate, connectionsPanel };
}
