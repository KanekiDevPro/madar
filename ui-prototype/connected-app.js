import { MADAR_VERSION } from '../release/src/version.js';
import { panelNumber, persianDateLocale } from './panel-format.js';
import { createFleetPanel } from './fleet-panel.js';
import { createActivityPanel } from './activity-panel.js';
import { createStatusPanel } from './status-panel.js';
import { createPanelRender } from './panel-render.js';
import {requireStopped,supportsAction} from '../release/src/provider-capabilities.js';
import {initObservationPanel,observationPanel} from './observation.js';
import {initResourcePanel,resourcePanel} from './resource-review.js';
import {initRulePanel,rulePanel} from './network-review.js';
import {trafficInsights,billingInsights,serverInsights,metadataForm,sshFingerprint} from './server-insights.js';
import {imageSelectionError} from '../release/src/catalog-images.js';
import {savedFleetFilters} from '../release/src/panel-view.js';
import {createApiClient,ApiError,matchesReceipt,knownNumber,normalizeServer,normalizePanelPrefs,panelPrefsUpdatedAt,doCoverageAlert,doCoverageBasis,DO_COVERAGE_THRESHOLD,buildServersCsv} from './api-client.js';
import ICONS from './connected-dist/design-icons.js';
import {isValidProvisionPassword} from '../release/src/password-policy.js';
import {operatorCenter,protectionBadge,templateList} from './workspace-panels.js';
import {historyPanel,reportSettings,projectionText} from './account-report-panels.js';
import {initRecoveryCheck,accountIssues,snapshotNotes,snapshotList,comparisonTable} from './panel-insights.js';
import { installPanelLocale } from './panel-locale.js';
import {validPeriodLimit} from "../release/src/panel-view.js";
import { setupOverview, clearDraftLimit } from './overview-visuals.js';
import {installPanel,setupInstall} from './panel-install.js';
const filterLabels={all:'همه',do:'DigitalOcean',aws:'AWS',linode:'Linode'};
const defaultServerView='cards';
const searchIds=['fleet-search','global-search','mobile-search'];
/** @type {HTMLInputElement|null} */
let composingFleetSearch=null;
/** @param {string} id */function el(id){const node=document.getElementById(id);if(!node)throw new Error('Missing element '+id);return node;}
/** @param {string} id */function dialog(id){const node=el(id);if(!(node instanceof HTMLDialogElement))throw new Error('Missing dialog '+id);return node;}
/** @param {unknown} value */function esc(value){return String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
/** @param {unknown} value */function text(value){return value==null||value===''?'—':esc(value);}
/** @param {unknown} value */function fa(value){const n=knownNumber(value);return n==null?'—':panelNumber.format(n);}
/** @param {unknown} value @param {string} currency @param {number} precision */function money(value,currency='USD',precision=2){const n=knownNumber(value);return n==null?'—':new Intl.NumberFormat('en-US',{minimumFractionDigits:precision,maximumFractionDigits:precision}).format(n)+' '+esc(currency);}
/** @param {string} name */function icon(name){return `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]||ICONS.grid}</svg>`;}
/** @param {string} provider */function logo(provider){const p=brands[provider]||{mark:'?',name:'Unknown'};return `<span class="provider-logo ${['do','aws','linode'].includes(provider)?provider:''}">${p.mark}</span>`;}
const brands={do:{name:'DigitalOcean',mark:'D'},aws:{name:'Amazon Web Services',mark:'aws'},linode:{name:'Linode / Akamai',mark:'L'}};
const navItems=[['overview','نمای کلی','grid'],['servers','سرورها','server'],['traffic','ترافیک و شبکه','chart'],['billing','هزینه و اعتبار','wallet'],['operations','تاریخچهٔ عملیات','clock'],['alerts','مرکز هشدارها','bell'],['backups','پشتیبان‌گیری','shield'],['settings','تنظیمات','settings']];
const subtitles={overview:'وضعیت سرورها، مصرف و موارد نیازمند بررسی.',servers:'جستجو، انتخاب و مدیریت سرورهای متصل.',traffic:'برآورد مصرف سرورها و سهمیهٔ جداگانهٔ هر حساب.',billing:'مصرف دوره، مانده و اعتبار گزارش‌شدهٔ هر حساب.',operations:'پیگیری نتیجه و شواهد درخواست‌های ثبت‌شده.',alerts:'هشدارهای فعال، پوشش داده و موارد نیازمند بررسی.',backups:'سلامت نسخه‌های زمان‌بندی‌شدهٔ کنترل‌پلن.',settings:'اتصال‌های ابری، نمایش پنل و تنظیمات این نشست.'};
/** @type {{page:string,query:string,filter:string,view:string,density:string,dark:boolean,servers:any[],providers:any[],warnings:any[],partial:any[],intakes:any[],operationsBusy:boolean,inventoryAt:number|null,backups:{rpoMs:number,coverage:string,scopes:any[]}|null,backupBusy:boolean,billing:any,audit:any[],receipts:any[],snaps:Record<string,any>,errors:Record<string,string>,loaded:Set<string>,busy:boolean,session:number,periodLimit:string,selected:string,tab:string,pending:any,catalog:any,catalogProvider:string,catalogLoading:boolean,blocked:Map<string,string>,createBlocked:Map<string,string>,expiresAt:number|null,mutating:boolean,authBusy:boolean,lastError:any|null,prefsStatus:string,prefsSaving:boolean,prefsRevision:number,prefsUpdatedAt:string|null,views:any[],selectedKeys:Set<string>}} */
const state={page:'overview',query:'',filter:'all',view:defaultServerView,density:'comfortable',dark:false,servers:[],providers:[],warnings:[],partial:[],intakes:[],operationsBusy:false,inventoryAt:null,backups:null,backupBusy:false,billing:null,audit:[],receipts:[],snaps:{},errors:{},loaded:new Set(),busy:false,session:0,periodLimit:'',selected:'',tab:'info',pending:null,catalog:null,catalogProvider:'',catalogLoading:false,blocked:new Map(),createBlocked:new Map(),expiresAt:null,mutating:false,authBusy:false,lastError:null,prefsStatus:'idle',prefsSaving:false,prefsRevision:0,prefsUpdatedAt:null,views:[],selectedKeys:new Set()};
const fixture=document.documentElement.dataset.fixture==='true';
const client=createApiClient({origin:location.origin,onUnauthorized:()=>expire()});
let toastTimer,expiryTimer;
const fleet={account:'',status:'',region:'',sort:'original',favoriteOnly:false};
const botFavorites={items:new Map(),status:'idle'};
const workspace={labels:new Map(),metadata:new Map(),linodeRestore:false,timedPower:false,keys:[],templates:[],loaded:false,loading:false};
const operatorAccess={grants:[],requests:[],history:[],loaded:false,loading:false,error:false};
const accountReports={accounts:[],selected:'',group:'daily',loaded:false,loading:false,error:false};
const accountReads=new Map(), accountHistory=new Map(), pendingAccountReads=new Set(), warningAccounts=new Set();
const scopeNames={account:'',region:''};
let inventoryGeneration=0;
const fleetColumns={region:true,resources:true,traffic:true,price:true};
const fleetCollator=new Intl.Collator('fa-IR',{numeric:true,sensitivity:'base'});
const defaultReviews={receipt:'all',delivery:'all',receiptRead:'unread',warningRead:'unread'};
const reviews={...defaultReviews};
const readReceipts=new Set();
const pendingReads=new Set();
/** @type {{key:string,loading:boolean,error:boolean,operations:any[],complete:boolean,nextCursor:string|null}|null} */
let detailTimeline=null;

async function loadDetailTimeline(older=false) {
  const server=state.servers.find(s=>s.key===state.selected);
  if(!client.authenticated||!server||detailTimeline?.key===server.key&&detailTimeline.loading)return;
  const previous=older&&detailTimeline?.key===server.key?detailTimeline:null;
  if(older&&!previous?.nextCursor)return;
  const request={
    key:server.key,loading:true,error:false,operations:previous?.operations||[],
    complete:previous?.complete??true,nextCursor:previous?.nextCursor||null
  };
  detailTimeline=request;
  renderDetail();
  try {
    const query=new URLSearchParams({providerId:server.providerId,serverId:server.id});
    if(previous?.nextCursor)query.set('cursor',previous.nextCursor);
    const data=await client.request('/api/operation?'+query);
    if(!Array.isArray(data.operations)||data.ok!==true)throw new Error();
    const seen=new Set(request.operations.map(row=>row.id));
    const appended=[];
    for(const row of data.operations){
      if(!row?.id||row.providerId!==server.providerId||String(row.serverId)!==server.id||seen.has(row.id))continue;
      seen.add(row.id);
      appended.push(row);
    }
    request.operations=[...request.operations,...appended];
    request.complete=data.complete!==false;
    request.nextCursor=request.complete&&typeof data.nextCursor==='string'&&data.nextCursor!==previous?.nextCursor&&
      /^[A-Za-z0-9_-]{1,3000}$/.test(data.nextCursor)?data.nextCursor:null;
  } catch {
    request.error=true;
  } finally {
    request.loading=false;
    const drawer=dialog('detail-dialog');
    if(detailTimeline===request&&drawer.open&&state.selected===server.key&&state.tab==='timeline'){
      const restoreFocus=older&&(document.activeElement===document.body||document.activeElement===drawer);
      renderDetail();
      if(restoreFocus){
        const firstNewLink=drawer.querySelectorAll('.server-timeline a')[previous?.operations.length||0];
        const fallback=drawer.querySelector('[data-action="older-timeline"]')||drawer.querySelector('[data-action="refresh-timeline"]');
        const focus=firstNewLink||fallback;
        if(focus instanceof HTMLElement)focus.focus();
      }
    }
  }
}

function timelinePanel() {
  const timeline=detailTimeline?.key===state.selected?detailTimeline:null;
  const loading=!timeline||timeline.loading;
  let content='';
  if(timeline?.operations.length)content='<ol class="server-timeline">'+timeline.operations.map(row=>{
    const source=({telegram:'تلگرام',panel:'پنل'})[row.source];
    const at=row.at&&Number.isFinite(Date.parse(row.at))?timestamp(row.at):'';
    const link='#operations/'+encodeURIComponent(JSON.stringify([row.providerId,row.id]));
    return `<li><div><strong>${text(auditNames[row.action]||row.action)}</strong> ${statusBadge(row.state)}</div><small>${[at,source].filter(Boolean).join(' · ')}</small><a href="${esc(link)}" aria-label="رسید ${esc(row.id)}"><bdi>${esc(row.id)}</bdi></a></li>`;
  }).join('')+'</ol>';
  if(loading)content+='<p role="status">در حال دریافت تاریخچهٔ عملیات…</p>';
  else if(timeline.error)content+='<p class="demo-warning" role="alert">دریافت تاریخچهٔ عملیات ممکن نشد. دوباره تلاش کنید.</p>';
  else if(!timeline.complete)content+='<p class="demo-warning" role="status">بخشی از رسیدها بررسی شد. ترتیب کل تاریخچه تأیید نشده است.</p>';
  else if(!timeline.operations.length)content='<p>برای این سرور رسیدی ثبت نشده است.</p>';
  const older=timeline?.nextCursor?`<button class="btn small" data-action="older-timeline" ${loading?'disabled':''}>رسیدهای قدیمی‌تر</button>`:'';
  return `<section data-server-timeline><div class="row"><strong>رسیدهای این سرور</strong><button class="btn small" data-action="refresh-timeline" ${loading?'disabled':''}>تازه‌سازی تاریخچه</button></div>${content}${older}</section>`;
}
function visibleNavItems() { return navItems.filter(([id]) => id !== 'backups' || client.role === 'admin'); }

const { renderContent } = createPanelRender({ state, client });


function panelRoute() {
  const [page,encoded,...rest]=location.hash.slice(1).split('/');
  if (rest.length || !navItems.some(([id])=>id===page) || (encoded && !['servers','operations'].includes(page))) return {page:'overview',key:null};
  if (!encoded || encoded.length>1200) return {page,key:null};
  try {
    const key=decodeURIComponent(encoded);
    const parts=JSON.parse(key);
    if (key.length<=300 && Array.isArray(parts) && parts.length===2 && parts.every(part=>typeof part==='string'&&part.length)) {
      if(page==='operations'&&(!/^dc_[A-Za-z0-9-]{1,40}$/.test(parts[0])||!/^[A-Za-z0-9_-]{1,64}$/.test(parts[1])))return {page,key:null};
      return {page,key};
    }
  } catch {}
  return {page,key:null};
}

function setPanelRoute(page, mode='push', key=null) {
  const wanted='#'+page+(key ? '/'+encodeURIComponent(key) : '');
  if (location.hash===wanted || mode==='none') return;
  if (mode==='replace') history.replaceState(null,'',wanted);
  else history.pushState(null,'',wanted);
}

function openLinkedServer() {
  const {page,key}=panelRoute();
  if (page!=='servers' || !key || !client.authenticated || state.page!=='servers') return;
  const drawer=dialog('detail-dialog');
  if (drawer.open && state.selected===key) return;
  if (drawer.open) drawer.close();
  if (state.servers.some(server=>server.key===key)) showDetail(key);
}

async function copyServerLink() {
  if (!state.selected || !client.authenticated) return;
  const stamp=state.session;
  const key=state.selected;
  const url=new URL(location.pathname,location.origin);
  url.hash='servers/'+encodeURIComponent(key);
  try {
    await navigator.clipboard.writeText(url.href);
    if(stamp===state.session)toast('پیوند سرور کپی شد.');
  } catch {
    const field=document.getElementById('server-share-url');
    if (stamp===state.session && key===state.selected && field instanceof HTMLInputElement) {
      field.parentElement.hidden=false;
      field.value=url.href;
      field.select();
    }
  }
}
/** @param {string} message */function toast(message){el('toast').textContent=message;el('toast').hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>el('toast').hidden=true,6000);}
function clearPrivate(){
  accountDialog?.close();
  clearTimeout(toastTimer);el('toast').hidden=true;el('toast').textContent='';
  state.prefsRevision=0;state.catalogLoading=false;
  Object.assign(accountReports,{accounts:[],selected:'',group:'daily',loaded:false,loading:false,error:false});
  Object.assign(workspace,{labels:new Map(),metadata:new Map(),linodeRestore:false,timedPower:false,keys:[],templates:[],loaded:false,loading:false});
  Object.assign(operatorAccess,{grants:[],requests:[],history:[],loaded:false,loading:false,error:false});
  botFavorites.items.clear();
  botFavorites.status='idle';
  detailTimeline=null;composingFleetSearch=null;state.session++;accountReads.clear();accountHistory.clear();pendingAccountReads.clear();warningAccounts.clear();resetFleetControls();Object.assign(fleetColumns,{region:true,resources:true,traffic:true,price:true});Object.assign(reviews,defaultReviews);readReceipts.clear();pendingReads.clear();state.servers=[];state.providers=[];state.warnings=[];state.partial=[];state.intakes=[];state.operationsBusy=false;state.inventoryAt=null;state.backups=null;state.backupBusy=false;state.page='overview';state.query='';state.filter='all';state.view=defaultServerView;state.selected='';state.tab='info';syncSearchInputs();state.billing=null;state.audit=[];state.receipts=[];state.snaps={};state.errors={};state.loaded.clear();state.blocked.clear();state.createBlocked.clear();state.pending=null;state.catalog=null;state.lastError=null;state.busy=false;state.mutating=false;state.expiresAt=null;state.prefsStatus='idle';state.prefsSaving=false;prefsWrite=Promise.resolve(null);state.prefsUpdatedAt=null;state.periodLimit='';clearDraftLimit();state.views=[];state.selectedKeys.clear();state.density='comfortable';document.documentElement.dataset.density='comfortable';clearTimeout(expiryTimer);for(const node of document.querySelectorAll('dialog')){node.close();if(node.id!=='menu-dialog')node.innerHTML='';}}
function clearPanelRoute(){if(location.hash)history.replaceState(null,'',location.pathname+location.search);}
function expire(){clearPrivate();clearPanelRoute();render();toast('نشست معتبر نیست؛ دوباره وارد شوید.');}
function expireAtDeadline(){if(state.expiresAt!=null&&Date.now()>=state.expiresAt){client.reset();expire();}}
function canMutate(){expireAtDeadline();return client.role==='admin'&&!state.mutating&&!state.authBusy;}
function hydrate(){document.querySelectorAll('[data-icon]').forEach(node=>node.innerHTML=icon(node.getAttribute('data-icon')));}
/** @param {string} page @param {'push'|'replace'|'none'} mode */
function navigate(page, mode='push', loadBillingOnEntry=true) {
  if (!visibleNavItems().some(([id]) => id === page)) return;
  const changed=state.page!==page;
  state.page = page;
  if (client.authenticated) setPanelRoute(page,mode);
  dialog('menu-dialog').close();
  render();
  if(changed) window.scrollTo({top:0});
  el('page-title').focus({preventScroll:true});
  if (loadBillingOnEntry && client.authenticated && ['billing','traffic'].includes(page) && !state.loaded.has('billing')) void loadBilling();
  if (client.authenticated && page === 'operations') void loadOperations();
  if (page === 'backups' && !state.loaded.has('backups')) void loadBackupHealth();
  if (page === 'settings' && client.role==='admin') void loadOperatorAccess();
  if (['billing','traffic','settings'].includes(page)&&!accountReports.loaded)void loadAccountReports();
}

function syncPanelRoute(loadBillingOnEntry=true) {
  if (!client.authenticated) return;
  const route=panelRoute();
  if ((route.page!=='servers'||!route.key) && dialog('detail-dialog').open) dialog('detail-dialog').close();
  if(route.page==='operations'&&route.key){
    reviews.receipt='all';
    reviews.receiptRead='all';
    navigate('operations','none');
    const [providerId,id]=JSON.parse(route.key);
    void inspectOperation(providerId,id);
    return;
  }
  navigate(visibleNavItems().some(([id])=>id===route.page)?route.page:'overview','none',loadBillingOnEntry);
  openLinkedServer();
}
function coverageAlerts(){return state.servers.filter(s=>!s.trafficPending&&doCoverageAlert(s));}
function unreadWarnings(){return state.warnings.filter(warning=>!isOperationRead(warning));}
function alertCount(){return unreadWarnings().length+coverageAlerts().length;}
function render(){
  const count=alertCount();
  // Selection is scoped to servers that still exist; a refresh that drops a
  // server (or a logout) can never leave a stale target for a bulk action.
  const liveKeys=new Set(state.servers.map(s=>s.key));for(const key of [...state.selectedKeys])if(!liveKeys.has(key))state.selectedKeys.delete(key);
  document.documentElement.dataset.density=state.density;
  const nav=visibleNavItems().map(([id,label,name])=>`<button data-action="navigate" data-page="${id}" ${state.page===id?'aria-current="page"':''}>${icon(name)}${label}${id==='alerts'&&count?`<span class="count">${fa(count)}</span>`:''}</button>`).join('');
  renderContent(el('desktop-nav'),nav);renderContent(el('mobile-nav'),nav);el('bell-dot').hidden=!count;
  const signedIn=client.authenticated;
  document.documentElement.toggleAttribute('data-panel-signed-out',!signedIn);
  const label=navItems.find(n=>n[0]===state.page)[1];el('breadcrumb').textContent=label;el('page-title').textContent=signedIn?label:botEntryPending?'در حال ورود به مدار':'ورود به مدار';el('eyebrow').textContent=fixture?'آزمون محلی با API ساختگی':'مدیریت یکپارچهٔ زیرساخت';el('page-subtitle').textContent=signedIn?subtitles[state.page]:'مدیریت سرورها و حساب‌های ابری';
  el('connection-label').textContent=client.authenticated?(client.role==='viewer'?'فقط‌خواندنی':'نشست فعال'):'ورود';el('connection-button').setAttribute('aria-label',client.authenticated?'مدیریت نشست':'ورود به پنل');
  el('workspace-count').textContent=signedIn?(state.loaded.has('servers')?fa(accountReads.size)+' اتصال ثبت‌شده':'اتصال‌های زیرساخت'):'ورود لازم است';el('profile-role').textContent=client.role==='admin'?'مدیر':client.role==='viewer'?'فقط‌خواندنی':'وارد نشده';
  const create=el('new-server-button');
  if(create instanceof HTMLButtonElement){
    create.hidden=client.authenticated&&!['overview','servers'].includes(state.page);
    create.disabled=!client.authenticated||client.role!=='admin'||state.mutating;
  }
  const refresh=el('refresh-button');refresh.setAttribute('aria-label','به‌روزرسانی');if(refresh instanceof HTMLButtonElement)refresh.disabled=!client.authenticated||state.busy||state.mutating;
  refresh.hidden=client.authenticated&&state.page==='backups';
  const pages={overview,servers:serversPage,traffic:trafficPage,billing:billingPage,operations:operationsPage,alerts:alertsPage,backups:backupPage,settings:settingsPage};
  const errors=Object.entries(state.errors).filter(([section])=>!['operations','intake','backups'].includes(section)).map(([section,message])=>`<div class="demo-warning" role="alert">${esc(section)}: ${esc(message)}</div>`).join('');
  // آخرین خطای بی‌صدای ثبت‌شده در Worker؛ بدون خطا هیچ جعبه‌ای ساخته نمی‌شود تا
  // «هیچ خطایی نیست» با «بررسی نشده» اشتباه گرفته نشود.
  const lastError=state.lastError?.message?`<div class="demo-warning" role="status" data-last-error>آخرین خطای ثبت‌شده${state.lastError.context?` · ${esc(state.lastError.context)}`:''}: ${esc(state.lastError.message)}${state.lastError.at?` · ${esc(new Date(state.lastError.at).toLocaleString(persianDateLocale))}`:''}</div>`:'';
  const page=el('page-content');
  page.dataset.panelPage=state.page;
  const fleetPage=client.authenticated&&state.page==='servers';
  document.documentElement.toggleAttribute('data-fleet-page',fleetPage);
  const summary=el('fleet-summary');
  const waitingForInventory=signedIn&&!state.loaded.has('servers')&&!state.errors.servers&&['overview','servers','alerts'].includes(state.page);
  summary.hidden=!fleetPage||waitingForInventory;
  summary.innerHTML=fleetPage&&!waitingForInventory?fleetSummary():'';
  // Replacing a composing input interrupts the native IME. Refresh the list
  // when composition ends, while still allowing sign-out to clear it at once.
  if(fleetPage&&composingFleetSearch&&document.activeElement===composingFleetSearch)return;
  for(const [column,visible] of Object.entries(fleetColumns)) page.toggleAttribute('data-hide-'+column,!visible);
  renderContent(page,client.authenticated?`${fixture?'<div class="info-box" style="margin-bottom:18px">محیط آزمون محلی: پاسخ‌ها fixture هستند؛ هیچ تماس با حساب ابری انجام نمی‌شود.</div>':''}${state.busy&&!waitingForInventory?'<p class="help-text" role="status">در حال دریافت داده…</p>':''}${errors}${lastError}${waitingForInventory?entryLoading('در حال دریافت فهرست سرورها…'):pages[state.page]()}`:botEntryPending?entryLoading('در حال بررسی لینک ورود ربات…'):loginPage()+installPanel());hydrate();applyToolbarShortcutHints();
  const selectAll=document.querySelector('input[data-select="all"]');
  if(selectAll instanceof HTMLInputElement)selectAll.indeterminate=selectAll.hasAttribute('data-mixed');
}

const { timestamp, loadBackupHealth, overview, backupPage, entryLoading, loginPage, priorityReview, telemetryPanel, comparableAggregate, connectionsPanel } = createStatusPanel({ icon, fixture, state, fa, money, unreadWarnings, text, esc, serverPanel:(compact=false)=>serverPanel(compact), activityPanel:()=>activityPanel(), alertCount, accountReads, client, render, loadSection, pendingAccountReads, accountHistory, logo });


const { statusBadge, resetFleetControls, serversPage, fleetSummary, serverPanel, filteredServers } = createFleetPanel({ state, fleet, botFavorites, brands, workspace, fleetCollator, accountReads, scopeNames, icon, esc, fleetColumns, client, logo, text, serverWorkspaceBadges, fa, coverageBadge, trafficQuality, money, filterLabels, viewsBar, priorityReview, bulkBar });

function coverageBadge(server){const alert=doCoverageAlert(server);if(!alert)return '';const labels={'low-coverage':'پوشش پایین نمونه‌ها','traffic-unavailable':'دادهٔ ترافیک ناموجود','coverage-unknown':'پوشش نامعلوم'};return `<span class="badge warn" data-coverage-alert="${alert.code}">${labels[alert.code]}${alert.percent!=null?' · '+fa(alert.percent)+'%':''} · ${alert.basis==='since-creation-in-month'?'پس از ایجاد در ماه':'ماهانه (جایگزین)'}</span>`;}
function coveragePanel(){const list=coverageAlerts();return `<section class="panel" data-coverage-panel><div class="panel-heading"><div><h2>هشدار کیفیت ترافیک DigitalOcean</h2><p>آستانهٔ محلی: پوشش کمتر از ${fa(DO_COVERAGE_THRESHOLD)}%؛ نبود داده و پوشش نامعلوم نیز هشدار دارند.</p></div><span class="badge warn">${fa(list.length)}</span></div><p class="help-text" style="padding:0 20px">مبنای هشدار، پوشش پس از ایجاد در ماه جاری است؛ اگر زمان ایجاد قابل‌اعتماد نباشد پوشش ماهانه جایگزین می‌شود. ارزیابی همین snapshot است، نه افت نسبت به گذشته یا سلامت صورتحساب. با دریافت بعدی دوباره محاسبه می‌شود؛ هشدار پایدار backend یا قفل عملیات نیست.</p><div class="alert-list">${list.map(s=>`<article class="alert-item">${icon('warning')}<div><h3><bdi>${esc(s.name)}</bdi></h3><p><bdi>${esc(s.providerId)} / ${esc(s.id)}</bdi></p>${coverageBadge(s)}<p>${trafficQuality(s.trafficMeta)}</p><p><bdi>${text(s.trafficMeta?.periodStart)} — ${text(s.trafficMeta?.periodEnd)}</bdi></p><button class="link-btn" data-action="detail" data-key="${esc(s.key)}">جزئیات سرور</button></div></article>`).join('')||`<p class="empty">${state.loaded.has('servers')?'در دادهٔ دریافتی هشدار پوشش وجود ندارد؛ این تضمین کامل‌بودن داده نیست.':'داده هنوز دریافت نشده است.'}</p>`}</div></section>`;}
function creationReason(meta){return ({'creation-time-missing':'زمان ایجاد موجود نیست','creation-time-invalid':'زمان ایجاد نامعتبر است','creation-time-future':'زمان ایجاد بعد از پایان بازه است','no-elapsed-time':'هنوز زمانی از ایجاد نگذشته است'})[meta?.creationCoverage?.reason]||'زمان ایجاد قابل‌اعتماد نیست';}
function trafficQuality(meta){if(!meta)return 'کیفیت نامعلوم';const coverage=meta.coverage,creation=meta.creationCoverage,cc=creation?.coverage,basis=doCoverageBasis(meta);return (meta.reasonMessage?esc(meta.reasonMessage)+' ':'')+(coverage&&typeof coverage==='object'?`پوشش زمانی از آغاز ماه: ${fa(coverage.percent)}% · ${fa(coverage.coveredSeconds)} از ${fa(coverage.requestedSeconds)} ثانیه · ${fa(coverage.validSampleCount)} نمونهٔ معتبر`:'پوشش ماهانه نامعلوم')+'<br>'+(['known','not-yet-elapsed'].includes(creation?.status)?`پوشش پس از ایجاد در ماه: ${fa(cc?.percent)}${cc?.percent!=null?'%':''} · ${fa(cc?.coveredSeconds)} از ${fa(cc?.requestedSeconds)} ثانیه · آغاز UTC ${text(creation.periodStart)}${creation.reason?' · '+creationReason(meta):''}`:`پوشش پس از ایجاد در ماه: نامعلوم · ${creationReason(meta)}`)+`<br>مبنای هشدار: ${basis.basis==='since-creation-in-month'?'پس از ایجاد در ماه جاری':'ماهانه (جایگزین)'}`;}
function trafficPage(){const accounts=state.providers.map(p=>{const list=state.servers.filter(s=>s.providerId===p.id),known=list.filter(s=>s.traffic!=null&&s.traffic>=0),sum=known.reduce((n,s)=>n+s.traffic,0);return `<article class="panel traffic-card"><div class="row">${logo(p.type)}<h2>${esc(p.name)}</h2></div><div class="big"><bdi>${known.length?fa(sum)+' GiB':'—'}</bdi></div><p>${fa(known.length)} از ${fa(list.length)} سرور؛ جمع مشاهده‌شده، نه مصرف صورتحساب.</p><span class="badge ${known.length<list.length?'warn':'info'}" style="margin-top:10px">${p.type==='do'?'Monitoring تخمینی':'دادهٔ دریافتی'}</span></article>`;}).join('');const billingAccounts=Array.isArray(state.billing?.accounts)?state.billing.accounts:[];return `<div class="page-stack"><div class="info-box">سهمیهٔ DigitalOcean از پلن‌ها حدس زده نمی‌شود. جمع مصرف ناقص، با پوشش صریح نمایش داده می‌شود؛ هیچ pool بین حساب‌ها جمع نمی‌شود.</div>${coveragePanel()}<div class="traffic-grid">${accounts||'<p class="muted">حسابی دریافت نشده است.</p>'}</div><section class="panel"><div class="panel-heading"><h2>استخرهای حساب گزارش‌شده</h2><button class="btn small" data-action="billing-refresh">دریافت مالی / ترنسفر</button></div><div class="table-wrap"><table><thead><tr><th>حساب</th><th>مصرف</th><th>سهمیه</th><th>وضعیت</th></tr></thead><tbody>${billingAccounts.map(a=>`<tr><td>${text(a.providerName)} <small>${text(a.providerId)}</small></td><td>${a.provider==='linode'?fa(a.transferUsedGb):'—'} ${a.provider==='linode'?'GB':''}</td><td>${a.provider==='linode'?fa(a.transferQuotaGb):'—'} ${a.provider==='linode'?'GB':''}</td><td>${a.error?'خطای دریافت':a.provider==='linode'?'گزارش یک حساب':'pool معتبر در API موجود نیست'}</td></tr>`).join('')||'<tr><td colspan="4">دادهٔ مالی هنوز دریافت نشده است.</td></tr>'}</tbody></table></div></section><section class="panel"><div class="panel-heading"><h2>پوشش زمانی و علت دادهٔ هر Droplet</h2></div><div class="table-wrap"><table><thead><tr><th>سرور / حساب</th><th>مصرف مشاهده‌شده</th><th>کیفیت و علت</th><th>بازهٔ UTC</th></tr></thead><tbody>${state.servers.filter(s=>s.provider==='do').map(s=>`<tr><td><bdi>${esc(s.name)}</bdi><small style="display:block">${esc(s.providerId)} / ${esc(s.id)}</small></td><td>${s.traffic==null?'—':fa(s.traffic)+' GiB'}</td><td style="white-space:normal;min-width:220px">${trafficQuality(s.trafficMeta)}</td><td><small>${text(s.trafficMeta?.periodStart)}<br>${text(s.trafficMeta?.periodEnd)}</small></td></tr>`).join('')||'<tr><td colspan="4">Droplet دریافت نشده است.</td></tr>'}</tbody></table></div></section>${telemetryPanel()}${historyPanel(accountReports,'traffic',esc,fa,money)}${trafficInsights(accountReports,esc,fa)}</div>`;}
const billingPeriods={'calendar-mtd':'ماه تقویمی جاری','ce-month-window':'بازهٔ Cost Explorer','billing-uninvoiced':'صورتحساب صادرنشده'};
function billingPage() {
  const b=state.billing;
  const accounts=Array.isArray(b?.accounts)?b.accounts:[];
  const aggregate=comparableAggregate();
  return `<div class="page-stack"><section class="panel"><div class="panel-heading"><div>
    <h2>مصرف و ماندهٔ حساب‌ها</h2><p>بازه و زمان دریافت کنار رقم هر حساب نمایش داده می‌شود.</p></div>
    <button class="btn small" data-action="billing-refresh"${state.busy?' disabled':''}>${icon('refresh')} دریافت مالی</button></div>
    <div class="table-wrap"><table aria-label="وضعیت مالی حساب‌ها"><thead><tr><th>حساب</th><th>مصرف دوره</th><th>پیش‌بینی پایان ماه</th><th>مانده</th><th>اعتبار گزارش‌شده</th><th>دوره</th><th>تازگی و کیفیت</th></tr></thead>
    <tbody>${accounts.map(a=>{
      const balance=knownNumber(a.balance);
      const quality=a.error?'خطا':a.partial?'ناقص':a.providerEstimated||a.invoiceConfidence==='provider-estimated'?'برآورد ارائه‌دهنده':null;
      const label=Object.hasOwn(billingPeriods,a.periodKind)?billingPeriods[a.periodKind]:'دورهٔ نامعلوم';
      return `<tr><td><strong>${text(a.providerName)}</strong><small class="billing-note"><bdi>${text(a.providerId)}</bdi></small></td>
        <td><bdi>${money(a.mtdUsage,a.currency||'USD')}</bdi></td>
        <td class="projection-cell">${projectionText(state.errors.billing?null:a,fa,money)}</td>
        <td><bdi>${money(a.balance,a.currency||'USD')}</bdi>${a.provider==='do'&&balance!=null?`<small class="billing-note">${balance<0?'اعتبار حساب':balance>0?'بدهی':'تسویه'}</small>`:''}</td>
        <td><bdi>${money(a.availableCredit??a.creditRemaining,a.currency||'USD')}</bdi></td><td>${label}
        <small class="billing-note"><bdi>${a.periodStart?text(a.periodStart):'—'}${a.periodEnd?' ← '+text(a.periodEnd):''}</bdi></small></td>
        <td>${quality?`<span class="badge warn">${quality}</span>`:''}${a.freshness?.stale?'<span class="badge warn">دادهٔ قدیمی</span>':''}
        <small class="billing-note">${timestamp(a.freshness?.fetchedAt??null)}</small></td></tr>`;
    }).join('')||'<tr><td colspan="7">دادهٔ مالی دریافت نشده است.</td></tr>'}</tbody></table></div>
    <div class="table-footer"><span>جمع قابل‌مقایسه: <bdi>${money(aggregate?.value,aggregate?.currency||'USD')}</bdi>${b?.aggregate?.partial?' · ناقص':''}</span>
    ${b?.aggregate?.comparablePeriods===false?'<span>دوره‌ها یا ارزها قابل جمع نیستند.</span>':''}</div></section>
    ${billingInsights(state.servers,esc,fa,money)}${client.role==='admin'?resourcePanel(esc):''}
    ${historyPanel(accountReports,'cost',esc,fa,money,state.errors.billing?[]:accounts)}
    <section class="panel settings-panel"><h2>بودجهٔ ماهانه</h2><p class="help-text">تنظیم بودجه و هشدار عبور از آن در تنظیمات ربات تلگرام انجام می‌شود.</p></section></div>`;
}
function serverActionReason(server, verb) {
  if(server.protection==='on')return 'محافظت این سرور فعال است.';
  if (client.role!=='admin') return 'این اقدام فقط برای مدیر مجاز است.';
  if (pendingAccountReads.has(server.providerId)) return 'دریافت تازهٔ این حساب در جریان است.';
  if (state.mutating || state.authBusy) return 'عملیاتی در حال پردازش است.';
  if (state.blocked.has(server.key) || state.warnings.some(w=>w.providerId===server.providerId && String(w.serverId)===server.id)) return 'ابتدا رسید عملیات قبلی را بررسی کنید.';
  if (!['active','off'].includes(server.status)) return 'تا پایان تغییر وضعیت سرور صبر کنید.';
  if (requireStopped(server.provider,verb)&&server.status!=='off') return 'این اقدام به سرور خاموش نیاز دارد.';
  if (!supportsAction(server.provider,verb)) return 'این اقدام برای این دیتاسنتر در پنل در دسترس نیست.';
  if ((verb==='poweron'&&server.status==='active')||(verb==='shutdown'&&server.status==='off')) return 'وضعیت سرور از زمان انتخاب اقدام عوض شده است.';
  return '';
}

const auditNames={create:'ساخت سرور',shutdown:'خاموش‌کردن',poweron:'روشن‌کردن',reboot:'راه‌اندازی مجدد',destroy:'حذف',resize:'تغییر اندازه',rebuild:'نصب مجدد',restore:'بازیابی بکاپ',snapshot:'درخواست اسنپ‌شات',rename:'تغییر نام',password_reset:'ریست رمز root',enable_backups:'روشن‌کردن بکاپ خودکار',disable_backups:'خاموش‌کردن بکاپ خودکار',acknowledge:'تأیید بررسی عملیات',live_bootstrap:'ورود یک‌بارمصرف',live_bootstrap_password:'ورود با رمز اتصال',bot_message:'پیام به مدیر'};
/** @param {any} rec */function reconciliationSummary(rec){if(!rec||typeof rec!=='object')return 'هنوز بررسی نشده';const ev=rec.evidence||{},outcome=({succeeded:'تأیید تکمیل',failed:'تأیید شکست',pending:'در جریان',unknown:'شواهد ناکافی'})[rec.outcome]||rec.outcome||'—';const detail=ev.kind==='do-action'?`DO action #${ev.actionId} (${ev.status||ev.reason||'—'})`:ev.kind==='create-resources'?(Array.isArray(ev.resources)?ev.resources.map(r=>`${r.id}:${r.status}`).join(', '):ev.reason||'—'):ev.kind==='resource-absent'?`${ev.provider}:${ev.serverId} (404)`:ev.kind==='aws-snapshots'?(Array.isArray(ev.snapshots)?ev.snapshots.map(s=>`${s.id}:${s.state}`).join(', '):ev.reason||'—'):ev.kind==='aws-instance'?`${ev.instanceId} (${ev.state||ev.instanceType||ev.name||ev.reason||'—'})`:ev.kind==='linode-instance'?`${ev.serverId} (${ev.status||ev.type||ev.image||ev.label||(ev.backupsEnabled!=null?'backups:'+ev.backupsEnabled:null)||ev.reason||'—'})`:ev.kind==='linode-backup'?`backup #${ev.backupId} (${ev.status})`:ev.kind==='do-droplet'?`${ev.serverId} (${ev.name||'—'})`:ev.reason||'—';return `${esc(outcome)} · <bdi>${esc(detail)}</bdi>`;}
/** @param {any} op */function normalizeOperationReceipt(op){const action=op.action||op.steps?.at(-1)?.action||'mutation',rec=op.reconciliation||null,stateVal=op.state==='accepted'&&rec?.outcome==='succeeded'?'succeeded':String(op.state||'unknown');return {id:String(op.id||''),providerId:String(op.providerId||''),serverId:String(op.serverId||''),action,param:op.param||null,status:stateVal,reconciliation:rec,reviewed:!!op.reviewed,read:op.read===true,dispatchedAt:op.dispatchedAt||op.ts||''};}

const { inspectOperation, isOperationRead, operationsPage, alertsPage, activityPanel, mergeServerOperations, receiptIdentity, matchesActionConfirmation, markOperationRead, inspectWarning } = createActivityPanel({ readReceipts, esc, pendingReads, state, client, render, toast, normalizeOperationReceipt, text, reviews, auditNames, statusBadge, reconciliationSummary, canMutate, icon, navigate, fa, timestamp, workspace, money, coveragePanel });

function shortcutsPanel(){
  const key=label=>`<kbd class="shortcut-key">${esc(label)}</kbd>`;
  const rows=SHORTCUTS.map(shortcut=>{
    const keys=shortcutKeys(shortcut.id).map(key).join('<span aria-hidden="true">+</span>');
    return `<div class="shortcut-row" data-shortcut="${esc(shortcut.id)}"><span>${esc(shortcut.help)}</span><span class="shortcut-keys" dir="ltr">${keys}</span></div>`;
  }).join('');
  return `<section class="panel settings-panel" data-shortcuts style="grid-column:1/-1"><h2>میانبرهای صفحه‌کلید</h2><p class="help-text">میانبرهای اصلی بیرون از فیلدهای ورودی و پنجره‌های باز کار می‌کنند. میانبر ساخت سرور برای مدیر و میانبر اعمال نما برای ردیف انتخاب‌شده در پنجرهٔ مدیریت نماهاست.</p><div class="shortcut-grid">${rows}</div></section>`;
}
/** @type {HTMLDialogElement|null} */
let accountDialog=null;
async function openAccountSecurity(){
  if(!client.telegramSession||!canMutate()||accountDialog)return;
  const stamp=state.session;
  const t=(fa,en)=>document.documentElement.lang==='en'?en:fa;
  const modal=document.createElement('dialog');
  accountDialog=modal;
  modal.className='panel settings-panel';
  modal.setAttribute('aria-labelledby','account-heading');
  modal.style.maxWidth='min(32rem, 94vw)';
  const valid=()=>modal.open&&stamp===state.session&&client.telegramSession;
  modal.addEventListener('close',()=>{
    modal.replaceChildren();
    modal.remove();
    if(accountDialog===modal)accountDialog=null;
  },{once:true});
  modal.innerHTML='<h2 id="account-heading">'+t('حساب‌ها و نشست‌ها','Accounts and sessions')+'</h2>'+
    '<button type="button" class="btn" id="security-close">'+t('بستن','Close')+'</button><div id="security-body"></div><p role="status"></p>';
  document.body.append(modal);
  const area=modal.querySelector('#security-body');
  const note=modal.querySelector('[role=status]');
  modal.querySelector('#security-close').addEventListener('click',()=>modal.close());
  modal.showModal();
  let revision='',busy=false;
  async function loadAccounts(){
    note.textContent=t('در حال دریافت…','Loading…');
    try{
      const result=await client.request('/api/connections');
      if(!valid())return;
      revision=result.revision;
      const options=result.accounts.map(a=>'<option value="'+esc(a.id)+'">'+esc(a.name)+' · '+esc(a.type)+'</option>').join('');
      area.innerHTML='<p>'+t('نشست‌های فعال','Active sessions')+' ('+result.sessions.length+')</p>'+
        result.sessions.map(s=>'<div class="setting-row"><span>'+(s.current?t('این دستگاه','This device'):t('ورود','Signed in'))+'</span><bdi dir="ltr">'+esc(new Date(s.created).toISOString().slice(0,16).replace('T',' '))+' UTC</bdi></div>').join('')+
        '<div class="row settings-actions"><button class="btn" value="others">'+t('خروج سایر نشست‌ها','Sign out other sessions')+'</button><button class="btn" value="all">'+t('خروج از همه','Sign out everywhere')+'</button></div>'+
        (result.legacy?'<p>'+t('حساب دارای اطلاعات رمزگذاری‌نشده','Accounts with plaintext credentials')+' · '+result.legacy+'</p><button class="btn" value="encrypt">'+t('رمزگذاری اطلاعات قدیمی','Encrypt stored credentials')+'</button>':'')+
        '<form autocomplete="off"><label>'+t('حساب','Account')+'<select class="field" name="target"><option value="">'+t('افزودن حساب','Add account')+'</option>'+options+'</select></label>'+
        '<label>'+t('ارائه‌دهنده','Provider')+'<select class="field" name="type"><option value="do">DigitalOcean</option><option value="linode">Linode</option><option value="aws">AWS</option></select></label>'+
        '<div id="credential-fields"></div><p class="help-text">'+t('برای تعویض کلید، حساب قبلی را انتخاب کنید. حساب تازه را در ربات فعال کنید.','Select an existing account to replace its key. Activate new accounts in the bot.')+'</p>'+
        '<button class="btn primary">'+t('بررسی و ذخیره','Verify and save')+'</button></form>';
      const form=area.querySelector('form');
      const fields=area.querySelector('#credential-fields');
      const provider=/** @type {HTMLSelectElement} */(form.querySelector('select[name=type]'));
      const target=/** @type {HTMLSelectElement} */(form.querySelector('select[name=target]'));
      const password=(name,label)=>'<label>'+label+'<input dir="ltr" type="password" required autocomplete="off" autocapitalize="none" spellcheck="false" class="field" name="'+name+'"></label>';
      function choose(){
        const account=result.accounts.find(a=>a.id===target.value);
        provider.disabled=!!account;
        if(account)provider.value=account.type;
        fields.innerHTML=provider.value==='aws'?
          '<label>'+t('منطقه','Region')+'<select class="field" name="region" dir="ltr">'+result.regions.map(r=>'<option '+(r===account?.region?'selected':'')+'>'+esc(r)+'</option>').join('')+'</select></label>'+
          password('keyId','Access Key ID')+password('secret','Secret Access Key'):password('token','API token');
      }
      choose();
      target.onchange=provider.onchange=choose;
      form.onsubmit=e=>{
        e.preventDefault();
        if(!valid()||busy)return;
        const body=Object.fromEntries(new FormData(form));
        body.type=provider.value;
        if(target.value)body.providerId=target.value;
        delete body.target;
        const action=target.value?'rotate':'add';
        form.reset();
        fields.replaceChildren();
        void submit(action,body);
      };
      note.textContent='';
    }catch{if(valid())note.textContent=t('اطلاعات دریافت نشد. پنجره را ببندید و دوباره تلاش کنید.','Could not load accounts. Close and try again.');}
  }
  async function submit(action,values={}){
    if(!valid()||busy||!canMutate())return;
    busy=true;
    area.replaceChildren();
    note.textContent=t('در حال بررسی…','Verifying…');
    try{
      const saved=await client.request('/api/connections/update',{method:'POST',body:{...values,action,revision}});
      if(!valid())return;
      if(action==='all'){modal.close();client.reset();expire();return;}
      await loadAccounts();
      if(!valid())return;
      if(action==='add'){
        note.textContent=t('حساب ذخیره شد. در ربات /accounts را بزنید و حساب تازه را برای فعال‌سازی انتخاب کنید.','Account saved. Send /accounts in the bot and select the new account to activate it.');
        if(typeof saved.bot==='string'&&/^[A-Za-z][A-Za-z0-9_]{1,28}bot$/i.test(saved.bot)){
          const link=document.createElement('a');
          link.href='https://t.me/'+saved.bot+'?start=accounts';
          link.rel='noopener noreferrer';link.target='_blank';link.className='btn small';
          link.textContent=t('فعال‌کردن در ربات','Activate in bot');
          note.append(' ',link);
        }
      }else toast(t('تغییر ثبت شد.','Saved.'));
    }catch(err){
      if(!valid())return;
      await loadAccounts();
      if(valid())note.textContent=err instanceof ApiError&&err.status===409?
        t('فهرست را قبل از تلاش دوباره بررسی کنید.','Review the updated list before retrying.'):
        t('تغییر تأیید نشد. اعتبار کلید و هویت حساب را بررسی کنید.','Could not confirm the change. Check credentials and account identity.');
    }finally{busy=false;}
  }
  area.addEventListener('click',event=>{
    if(!(event.target instanceof HTMLButtonElement))return;
    const action=event.target.value;
    if(!['others','all','encrypt'].includes(action))return;
    if(confirm(event.target.textContent+'?'))void submit(action);
  });
  await loadAccounts();
}

function sessionScope(){
  const en=document.documentElement.lang==='en';
  if(client.telegramSession)return en?'Telegram session · Your accounts and sessions':'نشست تلگرام · حساب‌ها و نشست‌های شما';
  return en?'Both static passwords use the first administrator’s accounts. Viewers may see multiple accounts. Signing out does not invalidate the password.':'رمز ثابت، چه برای مدیر و چه برای مشاهده‌گر، به حساب‌های اولین مدیر پنل مربوط است. مشاهده‌گر می‌تواند اطلاعات چند حساب را بخواند. خروج، رمز را باطل نمی‌کند.';
}

function settingsPage() {
  return `<div class="settings-grid"><section class="panel settings-panel"><h2>نمایش</h2>
    <div class="setting-row"><span>تم تیره</span><input type="checkbox" class="toggle" data-setting="theme" aria-label="تم تیره" ${state.dark?'checked':''}></div>
    <div class="setting-row"><span>نمای کارتی سرورها</span><input type="checkbox" class="toggle" data-setting="cards" aria-label="نمای کارتی" ${state.view==='cards'?'checked':''}></div>
    <label class="setting-row"><span>فاصلهٔ فشرده در فهرست سرورها</span><input type="checkbox" class="toggle" data-setting="density" aria-keyshortcuts="D" ${state.density==='compact'?'checked':''} ${canEditPrefs()?'':'disabled'}></label>
    <div class="setting-row"><span>ترجیحات ذخیره‌شده</span><div class="row">${prefsMeta()}
    <button class="btn small" data-action="prefs-reset-open" ${state.prefsStatus!=='ready'||state.prefsSaving||!state.prefsUpdatedAt?'disabled':''}>بازگرداندن به پیش‌فرض</button></div></div></section>
    <section class="panel settings-panel"><h2>حساب و نشست</h2><div class="setting-row"><span>نسخهٔ مدار</span><bdi dir="ltr" data-app-version translate="no">v${MADAR_VERSION}</bdi></div><div class="setting-row"><span>نقش</span>
    <strong>${client.role==='admin'?'مدیر':'فقط‌خواندنی'}</strong></div>
    <p class="help-text" data-session-scope>${sessionScope()}</p>
    <p class="help-text">با بارگذاری دوبارهٔ صفحه، ورود مجدد لازم است.</p>
    <div class="row settings-actions"><button class="btn" data-action="logout">${client.telegramSession?'خروج و ابطال نشست':'خروج محلی'}</button>
      <button class="btn small" data-action="diag">تشخیص پیکربندی</button></div>${client.telegramSession?'<button class="btn" data-action="account-security">'+(document.documentElement.lang==='en'?'Accounts and sessions':'حساب‌ها و نشست‌ها')+'</button>':''}${installPanel()}</section>${connectionsPanel()}${client.role==='admin'?
        operatorCenter(operatorAccess,state.providers,state.servers,esc)+templateList(workspace.templates,esc)+keyPanel()+rulePanel()+reportSettings(accountReports,esc):''}<details class="panel settings-panel terms">
          <summary>راهنمای اصطلاحات پنل</summary>
          <dl><dt>رسید عملیات</dt><dd>پذیرش درخواست به معنی پایان موفق آن نیست.</dd>
          <dt>نتیجهٔ نامعلوم</dt><dd>قبل از تکرار، رسید و وضعیت سرور را در دیتاسنتر بررسی کنید.</dd>
          <dt>پوشش ناقص</dt><dd>مصرف بخشی از بازه گزارش نشده است. عدد نمایش‌داده‌شده کل دوره نیست.</dd>
          <dt>سقف مقایسه</dt><dd>فقط برای مقایسهٔ هزینه در پنل است و جلوی هزینه یا کار سرور را نمی‌گیرد.</dd></dl>
        </details><button class="btn" data-guide>راهنمای شروع</button>${shortcutsPanel()}</div>`;
}

function serverWorkspaceBadges(server){
  const label=workspace.labels.get(server.key);
  return protectionBadge(server.protection)+(label?` <span class="badge neutral"><bdi>${esc(label)}</bdi></span>`:'');
}

function serverLabelEditor(server){
  if(client.role!=='admin'||!workspace.loaded)return '';
  return `<form data-workspace-form="label" data-key="${esc(server.key)}" class="workspace-form">
    <label>برچسب سرور <input class="field" name="label" maxlength="40" value="${esc(workspace.labels.get(server.key)||'')}" dir="auto"></label>
    <button class="btn small" type="submit">ذخیرهٔ برچسب</button>
    ${workspace.labels.has(server.key)?'<button class="btn small" type="button" data-workspace-action="label-clear">حذف برچسب</button>':''}
  </form>`;
}

const sessionCurrent=stamp=>stamp===state.session&&client.authenticated;
function applyWorkspace(data){
  if(!Array.isArray(data.labels)||!Array.isArray(data.templates))throw new ApiError('اطلاعات فضای کار معتبر نیست.');
  workspace.labels=new Map(data.labels.map(row=>[JSON.stringify([row.providerId,row.serverId]),row.name]));
  workspace.templates=data.templates;
  workspace.keys=Array.isArray(data.keys)?data.keys:[];
  workspace.linodeRestore=data.linodeRestore===true;
  workspace.timedPower=data.timedPower===true;
  workspace.metadata=new Map((data.metadata||[]).map(row=>[JSON.stringify([row.account,String(row.serverId)]),row]));
  workspace.loaded=true;
}
async function loadWorkspace(){
  if(workspace.loaded||workspace.loading)return;
  const stamp=state.session;
  workspace.loading=true;
  try{
    const data=await client.request('/api/workspace');
    if(sessionCurrent(stamp)){applyWorkspace(data);render();if(dialog('detail-dialog').open)renderDetail();}
  }catch{}finally{if(sessionCurrent(stamp))workspace.loading=false;}
}
async function loadOperatorAccess(){
  if(operatorAccess.loading||client.role!=='admin')return;
  const stamp=state.session;
  operatorAccess.loading=true;
  if(state.page==='settings')render();
  try{
    const data=await client.request('/api/operator-access');
    if(sessionCurrent(stamp)&&Array.isArray(data.grants)&&Array.isArray(data.requests)){
      Object.assign(operatorAccess,{grants:data.grants,requests:data.requests,history:data.history||[],loaded:true,error:false});
    }
  }catch{if(sessionCurrent(stamp))Object.assign(operatorAccess,{loaded:false,error:true});}
  finally{if(sessionCurrent(stamp)){operatorAccess.loading=false;if(state.page==='settings')render();}}
}

async function loadAccountReports(){
  if(accountReports.loading||!client.authenticated)return;
  const stamp=state.session;
  accountReports.loading=true;
  try{
    const data=await client.request('/api/account-reports');
    if(sessionCurrent(stamp)&&Array.isArray(data.accounts)){
      Object.assign(accountReports,{accounts:data.accounts,loaded:true,error:false});
    }
  }catch{if(sessionCurrent(stamp))accountReports.error=true;}
  finally{if(sessionCurrent(stamp)){
    accountReports.loading=false;
    if(['billing','traffic','settings'].includes(state.page))render();
  }}
}

function exportRecoveryReport(){
  if(!state.backups)return;
  const scopes=state.backups.scopes.map(row=>({account:row.scopeName,backupStatus:row.status,
    archiveStatus:row.archiveStatus,lastVerifiedBackup:row.lastBackupAt,restoreStatus:row.restoreStatus,
    lastAppliedRestore:row.lastRestore?{at:row.lastRestore.at,created:row.lastRestore.created,skipped:row.lastRestore.skipped,rejected:row.lastRestore.rejected}:null}));
  const url=URL.createObjectURL(new Blob([JSON.stringify({capturedAt:new Date().toISOString(),coverage:state.backups.coverage,scopes},null,2)],{type:'application/json'}));
  const link=document.createElement('a');
  link.href=url;link.download='madar-recovery-report.json';link.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}

async function updateWorkspace(body){
  const stamp=state.session;
  const data=await client.request('/api/workspace/save',{method:'POST',body});
  if(!sessionCurrent(stamp))return;
  applyWorkspace(data);
  render();
  if(dialog('detail-dialog').open)renderDetail();
  refreshTemplateOptions();
  toast('فضای کار به‌روز شد.');
}

async function updateOperator(body){
  const stamp=state.session;
  const result=await client.request('/api/operator-access/update',{method:'POST',body});
  if(!sessionCurrent(stamp))return;
  await loadOperatorAccess();
  if(sessionCurrent(stamp))toast(result.message||'تغییر ثبت شد.');
}

function templateOptions(){
  const accounts=new Set(state.providers.map(p=>p.id));
  return '<option value="">انتخاب قالب</option>'+workspace.templates.filter(t=>accounts.has(t.providerId))
    .map(t=>`<option value="${esc(t.id)}">${esc(t.name)}</option>`).join('');
}
function refreshTemplateOptions(){
  const select=document.getElementById('workspace-template');
  if(select instanceof HTMLSelectElement)select.innerHTML=templateOptions();
}
async function applyWorkspaceTemplate(){
  const picker=el('workspace-template'), account=el('create-provider');
  if(!(picker instanceof HTMLSelectElement)||!(account instanceof HTMLSelectElement))return;
  const template=workspace.templates.find(row=>row.id===picker.value);
  if(!template||![...account.options].some(option=>option.value===template.providerId))return;
  const stamp=state.session;
  account.value=template.providerId;
  await loadCatalog(template.providerId);
  const active=()=>sessionCurrent(stamp)&&dialog('create-dialog').open&&picker.isConnected&&
    picker.value===template.id&&account.value===template.providerId;
  if(!active())return;
  const region=document.getElementById('create-region');
  if(!(region instanceof HTMLSelectElement)||![...region.options].some(o=>o.value===template.region)){
    return toast('منطقهٔ قالب در فهرست این حساب نیست.');
  }
  region.value=template.region;
  await refreshRegionalPlans();
  if(!active()||region.value!==template.region)return;
  const size=document.getElementById('create-size');
  if(!(size instanceof HTMLSelectElement)||![...size.options].some(o=>o.value===template.size))return toast('پلن قالب در این منطقه موجود نیست.');
  size.value=template.size;
  updateCreateImages();
  const image=document.getElementById('create-image');
  if(!(image instanceof HTMLSelectElement)||![...image.options].some(o=>o.value===template.image))return toast('سیستم‌عامل قالب برای این پلن موجود نیست.');
  image.value=template.image;
  clearCreateConsent();
  renderCreateReview();
  toast('قالب اعمال شد. اطلاعات ورود و تأیید ساخت را وارد کنید.');
}

async function saveWorkspaceTemplate(){
  const form=el('create-form'), name=el('workspace-template-name');
  if(!(form instanceof HTMLFormElement)||!(name instanceof HTMLInputElement)||!name.value.trim())return name.focus();
  const data=new FormData(form);
  const draft=Object.fromEntries(['providerId','region','size','image'].map(key=>[key,String(data.get(key)||'')]));
  if(Object.values(draft).some(value=>!value))return toast('حساب، منطقه، پلن و سیستم‌عامل را انتخاب کنید.');
  await updateWorkspace({action:'save-template',name:name.value,...draft});
  name.value='';
}

document.addEventListener('submit',event=>{
  const form=event.target;
  if(form instanceof HTMLFormElement&&form.hasAttribute('data-report-form')&&client.role==='admin'){
    event.preventDefault();
    const data=new FormData(form);
    const stamp=state.session;
    void client.request('/api/account-reports/settings',{method:'POST',body:{
      providerId:form.dataset.provider,frequency:String(data.get('frequency')),routine:data.has('routine')
    }}).then(()=>{if(sessionCurrent(stamp)){toast('تنظیم گزارش ذخیره شد.');return loadAccountReports();}})
      .catch(error=>toast(error.message));
    return;
  }
  if(!(form instanceof HTMLFormElement)||!form.dataset.workspaceForm||client.role!=='admin')return;
  event.preventDefault();
  const data=new FormData(form);
  if(form.dataset.workspaceForm==='grant'){
    void updateOperator({action:'grant',providerId:String(data.get('providerId')),target:String(data.get('target')),role:String(data.get('role'))})
      .catch(error=>toast(error.message));
  }
  if(form.dataset.workspaceForm==='decision'){
    if(!(event.submitter instanceof HTMLButtonElement))return;
    const action=event.submitter.value;
    const reason=String(data.get('reason')||'').trim();
    if(!reason&&['reject','refer'].includes(action)){toast('لطفاً دلیل را وارد کنید.');return;}
    const button=event.submitter;
    button.disabled=true;
    void updateOperator({action,id:form.dataset.id,reason,...(action==='refer'?{target:String(data.get('target')||'')}:{})}).catch(error=>toast(error.message)).finally(()=>{button.disabled=false;});
    return;
  }
  if(form.dataset.workspaceForm==='save-key'){
    const publicKey=String(data.get('publicKey')||'').trim();
    const stamp=state.session;
    void sshFingerprint(publicKey).then(async fp=>{
      if(!sessionCurrent(stamp))return;
      if(!fp){toast('کلید عمومی OpenSSH معتبر نیست.');return;}
      await updateWorkspace({action:'save-key',publicKey,name:String(data.get('keyLabel')||'')});
      const current=new FormData(form);
      if(sessionCurrent(stamp)&&current.get('publicKey')===data.get('publicKey')&&current.get('keyLabel')===data.get('keyLabel'))form.reset();
    }).catch(error=>toast(error.message));
    return;
  }
  if(form.dataset.workspaceForm==='metadata'){
    const server=state.servers.find(row=>row.key===form.dataset.key);
    if(!server)return;
    const value=name=>data.get(name)?Number(data.get(name)):null;
    const verb=String(data.get('planVerb')||'');
    const at=Date.parse(String(data.get('planAt')));
    const execute=data.has('planExecute');
    const keepPlan=verb&&execute===(form.dataset.automatic==='true')&&verb===form.dataset.initialVerb&&data.get('planAt')===form.dataset.initialAt;
    if(verb&&!keepPlan&&(!data.has('planApproved')||!Number.isFinite(at)||at<=Date.now())){
      toast('موعد آینده را انتخاب و ثبت آن را تأیید کنید.');return;
    }
    const confirmId=String(data.get('planTarget')||'').trim();
    if(verb&&execute&&!keepPlan&&(!workspace.timedPower||confirmId!==String(server.id)||!['reboot','poweron','shutdown'].includes(verb)||at<Date.now()+60000||at>Date.now()+604800000)){
      toast('اقدام برق، شناسهٔ دقیق سرور و زمان بین یک دقیقه تا هفت روز آینده را بررسی کنید.');return;
    }
    const metadata=JSON.stringify({...(keepPlan?{keepPlan:true}:{plan:verb?{at,verb,approved:true,...(execute?{execute,confirmId}:{})}:null}),note:data.get('note')||'',budgetUsd:value('budgetUsd'),
      spendLimitUsd:value('spendLimitUsd'),usageReport:String(data.get('usageReport')||'').trim(),
      groupBudgetUsd:value('groupBudgetUsd'),trafficGiB:value('trafficGiB'),expiresOn:data.get('expiresOn')||'',
      maintenanceUntil:data.get('maintenanceUntil')?Date.parse(String(data.get('maintenanceUntil'))):null,
      sampleTraffic:data.has('sampleTraffic'),muteCost:data.has('muteCost'),muteTraffic:data.has('muteTraffic')});
    void updateWorkspace({action:'metadata',providerId:server.providerId,serverId:String(server.id),metadata,revision:form.dataset.revision||''})
      .catch(error=>toast(error.message));
    return;
  }
  if(form.dataset.workspaceForm==='label'){
    const server=state.servers.find(row=>row.key===form.dataset.key);
    if(server)void updateWorkspace({action:'label',providerId:server.providerId,serverId:server.id,name:String(data.get('label')||'')})
      .catch(error=>toast(error.message));
  }
});

document.addEventListener('click',event=>{
  if(!(event.target instanceof Element)||client.role!=='admin')return;
  const button=event.target.closest('[data-workspace-action]');
  if(!(button instanceof HTMLButtonElement)||button.disabled)return;
  const {workspaceAction,provider,target,id,key}=button.dataset;
  let task;
  if(workspaceAction==='key-edit'||workspaceAction==='key-export'){
    const saved=workspace.keys.find(row=>row.id===id);
    if(!saved)return;
    if(workspaceAction==='key-edit'){
      const form=document.querySelector('[data-workspace-form="save-key"]');
      const label=form?.querySelector('[name=keyLabel]'),value=form?.querySelector('[name=publicKey]');
      if(label instanceof HTMLInputElement&&value instanceof HTMLInputElement){
        label.value=saved.name;value.value=saved.publicKey;label.focus();label.select();
      }
    }else{
      const url=URL.createObjectURL(new Blob([saved.publicKey+'\n'],{type:'text/plain'}));
      const link=document.createElement('a');
      link.download='madar-public.pub';link.href=url;link.click();
      setTimeout(()=>URL.revokeObjectURL(url),10000);
    }
    return;
  }
  if(workspaceAction==='key-remove')task=updateWorkspace({action:'delete-key',id});
  if(workspaceAction==='access-retry')task=loadOperatorAccess();
  if(workspaceAction==='recovery-export')exportRecoveryReport();
  if(workspaceAction==='access-revoke')task=updateOperator({action:'grant',providerId:provider,target,role:'off'});
  if(workspaceAction==='request-close')task=updateOperator({action:'close',id});
  if(workspaceAction==='request-detail'&&key){navigate('servers');showDetail(key);}
  if(workspaceAction==='template-apply')task=applyWorkspaceTemplate();
  if(workspaceAction==='template-save')task=saveWorkspaceTemplate();
  if(workspaceAction==='template-delete')task=updateWorkspace({action:'delete-template',id});
  if(workspaceAction==='label-clear'){
    const server=state.servers.find(row=>row.key===button.closest('form')?.dataset.key);
    if(server)task=updateWorkspace({action:'label',providerId:server.providerId,serverId:server.id,name:''});
  }
  if(task){
    button.disabled=true;
    void task.catch(error=>toast(error.message)).finally(()=>{if(button.isConnected)button.disabled=false;});
  }
});
document.addEventListener('change',event=>{
  const select=event.target;
  if(!(select instanceof HTMLSelectElement))return;
  const chooseAccount=select.hasAttribute('data-report-account');
  if(!chooseAccount&&!select.hasAttribute('data-report-group'))return;
  if(chooseAccount)accountReports.selected=select.value;
  else accountReports.group=select.value;
  render();
  const next=document.querySelector(chooseAccount?'[data-report-account]':'[data-report-group]');
  if(next instanceof HTMLSelectElement)next.focus({preventScroll:true});
});
/** @param {string} section @param {()=>Promise<any>} operation */async function loadSection(section,operation){const stamp=state.session;try{const data=await operation();if(stamp!==state.session||!client.authenticated)return;delete state.errors[section];state.loaded.add(section);return data;}catch(error){if(stamp===state.session&&client.authenticated)state.errors[section]=error instanceof ApiError?error.message:'خطای دریافت داده';}}
function updateAccountRead(row) {
  const prior=accountHistory.get(row.id);
  const sameAccount=prior&&(!row.group||!prior.group||row.group===prior.group);
  const times=[sameAccount?prior.lastComplete:null,row.lastCompleteAt,row.status==='complete'?row.attemptedAt:null]
    .filter(value=>typeof value==='string'&&Number.isFinite(Date.parse(value)));
  const lastComplete=times.length?new Date(Math.max(...times.map(value=>Date.parse(value)))).toISOString():null;
  accountHistory.set(row.id,{group:row.group||(sameAccount?prior.group:null),lastComplete,issues:accountIssues(row,sameAccount?prior.issues:[])});
  accountReads.set(row.id,row);
}
function syncInventoryDialogs(){
  if(dialog('detail-dialog').open){
    if(state.servers.some(s=>s.key===state.selected))renderDetail();
    else{dialog('detail-dialog').close();state.selected='';}
  }
  if(state.pending?.key&&!state.servers.some(s=>s.key===state.pending.key)){
    dialog('confirm-dialog').close();state.pending=null;
  }
}
function applyInventory(data, accountId=''){
  if(!Array.isArray(data.servers)||!Array.isArray(data.providers))throw new ApiError('پاسخ فهرست سرورها معتبر نیست.');
  const inScope=row=>!accountId||row.id===accountId;
  const valid=row=>row&&typeof row.id==='string'&&Object.hasOwn(brands,row.type)&&inScope(row);
  const providers=data.providers.filter(valid);
  const issues=Array.isArray(data.partialProviders)?data.partialProviders.filter(row=>!accountId||row.providerId===accountId):[];
  const records=(Array.isArray(data.accountReads)?data.accountReads:[]).filter(row=>valid(row)&&['complete','partial','unavailable'].includes(row.status));
  const available=new Map(providers.map(p=>[p.id,p.type]));
  const attemptedAt=typeof data.retrievedAt==='string'&&Number.isFinite(Date.parse(data.retrievedAt))?data.retrievedAt:null;
  for(const p of providers){
    if(records.some(row=>row.id===p.id))continue;
    const issue=issues.find(row=>row.providerId===p.id);
    records.push({...p,status:issue||data.truncated&&!issues.length?'partial':'complete',reason:issue?.reason||null,attemptedAt});
  }
  if(accountId&&!records.some(row=>row.id===accountId))throw new ApiError('پاسخ این حساب معتبر نیست.');
  const servers=data.servers.map(normalizeServer);
  if(!accountId)accountReads.clear();
  const previous=accountId?state.servers.filter(s=>s.providerId!==accountId):[];
  for(const row of records){
    if(row.status==='unavailable')available.delete(row.id);
    const sameGroup=accountId&&row.group&&row.status!=='unavailable'&&[...accountReads.values()].find(p=>p.id!==accountId&&!p.aliasOf&&p.status!=='unavailable'&&p.group===row.group);
    if(sameGroup){
      available.delete(row.id);
      updateAccountRead({...sameGroup,id:row.id,name:row.name,aliasOf:sameGroup.id});
    }else{
      updateAccountRead(row);
      if(accountId){
        for(const alias of accountReads.values())if(alias.aliasOf===accountId)updateAccountRead({...row,id:alias.id,name:alias.name,aliasOf:accountId});
      }
    }
  }
  const retained=accountId?state.providers.filter(p=>p.id!==accountId):[];
  state.providers=[...retained,...providers.filter(p=>available.has(p.id))];
  const current=servers.filter(s=>available.get(s.providerId)===s.provider);
  state.servers=[...new Map([...previous,...current].map(s=>[s.key,s])).values()];
  state.partial=[...(accountId?state.partial.filter(row=>row.providerId!==accountId):[]),...issues];
  if(data.truncated&&!state.partial.length&&!accountId)state.partial=[{reason:'truncated'}];
  if(!accountId){
    state.inventoryAt=Date.now();
    state.lastError=data.lastError&&typeof data.lastError.message==='string'?data.lastError:null;
    warningAccounts.clear();
  }else warningAccounts.delete(accountId);
  state.warnings=[...(accountId?state.warnings.filter(row=>row.providerId!==accountId):[]),...(data.operationWarnings||[]).filter(row=>!accountId||row.providerId===accountId)];
  if(data.operationWarningsStatus==='unavailable'){
    const ids=(data.warningErrors||[]).map(x=>x.providerId);
    for(const id of ids.length?ids:[accountId||'*'])warningAccounts.add(id);
  }
  if(warningAccounts.size)state.errors.warnings='خواندن هشدارهای عملیات کامل نشد؛ نبود هشدار به معنی سلامت نیست.';
  else delete state.errors.warnings;
  syncInventoryDialogs();
  if(Array.isArray(data.trafficTickets))void loadDeferredTraffic(data.trafficTickets);
}
async function loadDeferredTraffic(tickets){
  const stamp=state.session,generation=inventoryGeneration;
  const current=()=>client.authenticated&&stamp===state.session&&generation===inventoryGeneration;
  const batches=[];
  for(const batch of tickets){
    if(!Array.isArray(batch.serverIds)||typeof batch.ticket!=='string')continue;
    const ids=new Set(batch.serverIds);
    const pending=new Map();
    state.servers=state.servers.map(server=>{
      if(server.providerId!==batch.providerId||!ids.has(server.id))return server;
      const row={...server,trafficPending:true};
      pending.set(server.key,row);
      return row;
    });
    if(pending.size)batches.push({ticket:batch.ticket,pending});
  }
  for(const {ticket,pending} of batches){
    if(!current())return;
    let items=[];
    try{
      const data=await client.request('/api/server-traffic',{method:'POST',body:{ticket}});
      if(Array.isArray(data.items))items=data.items;
    }catch{}
    if(!current())return;
    const patches=new Map(items.map(row=>[JSON.stringify([row.providerId,row.id]),row]));
    state.servers=state.servers.map(server=>{
      if(pending.get(server.key)!==server)return server;
      const row=patches.get(server.key);
      return {...server,trafficPending:false,...(row?{traffic:knownNumber(row.trafficUsedGB),
        trafficUsedGB:knownNumber(row.trafficUsedGB),trafficQuotaGB:knownNumber(row.trafficQuotaGB),
        trafficMeta:row.trafficMeta}: {})};
    });
    if(['servers','overview','traffic'].includes(state.page))render();
    if(dialog('detail-dialog').open)renderDetail();
  }
}
function markInventoryUnavailable(id='',reason='read-failed'){
  const attemptedAt=new Date().toISOString();
  state.servers=state.servers.filter(s=>id&&s.providerId!==id);
  state.providers=state.providers.filter(p=>id&&p.id!==id);
  for(const p of accountReads.values()){
    if(!id||p.id===id||p.aliasOf===id)updateAccountRead({...p,status:'unavailable',reason,attemptedAt,elapsedMs:null});
  }
  state.partial=[...accountReads.values()].filter(p=>p.status!=='complete').map(p=>({providerId:p.id,reason:p.reason}));
  syncInventoryDialogs();
}
async function retryAccount(id){
  if(!client.authenticated||state.busy||state.mutating||pendingAccountReads.has(id)||!accountReads.has(id))return;
  const stamp=state.session,generation=inventoryGeneration;
  const current=()=>client.authenticated&&stamp===state.session&&generation===inventoryGeneration;
  pendingAccountReads.add(id);render();
  try{
    const data=await client.request('/api/servers?providerId='+encodeURIComponent(id),{summary:true});
    if(current())applyInventory(data,id);
  }catch(error){
    if(current())markInventoryUnavailable(id);
  }finally{
    if(current()){pendingAccountReads.delete(id);render();syncInventoryDialogs();}
  }
}
async function loadFavorites() {
  if (!client.telegramSession || botFavorites.status === 'loading') return;
  const session = state.session;
  const current = () => session === state.session && client.telegramSession;
  botFavorites.status = 'loading';
  botFavorites.items.clear();
  try {
    const data = await client.request('/api/favorites');
    if (!current()) return;
    if (data.ok !== true || !Array.isArray(data.items)) throw new ApiError('پاسخ علاقه‌مندی‌ها معتبر نیست.');
    for (const item of data.items) {
      if (typeof item?.providerId !== 'string' || typeof item?.serverId !== 'string') continue;
      botFavorites.items.set(JSON.stringify([item.providerId,item.serverId]), typeof item.alias === 'string' ? item.alias.slice(0,50) : null);
    }
    botFavorites.status = 'ready';
  } catch {
    if (current()) botFavorites.status = 'error';
  } finally {
    if (current() && state.page === 'servers') render();
  }
}
async function refresh(){if(!client.authenticated||state.busy||state.mutating)return;const stamp=state.session;
 const firstInventory=!state.loaded.has('servers');
 inventoryGeneration++;pendingAccountReads.clear();
 state.busy=true;
 void loadFavorites();
 void loadWorkspace();
 render();
 const inventory=loadSection('servers',async()=>{
   try{
     const data=await client.request('/api/servers',{summary:true});
     if(stamp===state.session)applyInventory(data);
     return data;
   }catch(error){
     if(stamp===state.session)markInventoryUnavailable();
     throw error;
   }
 });
 const audit=loadSection('audit',async()=>{const data=await client.request('/api/audit');if(!Array.isArray(data.audit))throw new ApiError('قرارداد audit معتبر نیست.');if(stamp===state.session)state.audit=data.audit;return data;})
 await inventory;
 if(stamp!==state.session||!client.authenticated)return;
 if(firstInventory){render();openLinkedServer();}
 await audit;
 if(stamp!==state.session||!client.authenticated)return;
 state.busy=false;render();await loadPrefs();
 if(stamp!==state.session||!client.authenticated)return;
 if(dialog('detail-dialog').open){if(state.servers.some(s=>s.key===state.selected))renderDetail();else{dialog('detail-dialog').close();state.selected='';}}if(['billing','traffic'].includes(state.page))await loadBilling();if(state.page==='operations')await loadOperations();if(['overview','backups'].includes(state.page))void loadBackupHealth();openLinkedServer();}
async function loadOperations() {
  if (!client.authenticated || state.operationsBusy) return;
  const stamp = state.session;
  const current = () => stamp === state.session && client.authenticated;
  state.operationsBusy = true;
  render();
  const operations = loadSection('operations', async () => {
    const data = await client.request('/api/operation');
    if (!Array.isArray(data.operations)) throw new ApiError('قرارداد رسیدهای عملیات معتبر نیست.');
    if (current()) mergeServerOperations(data.operations);
    if (Number(data.unavailable)>0) throw new ApiError('تاریخچهٔ عملیات بعضی حساب‌ها در دسترس نیست.');
  });
  const intake = client.role === 'admin' ? loadSection('intake', async () => {
    const data = await client.request('/api/intake');
    if (!Array.isArray(data.intakes)) throw new ApiError('قرارداد ورودی‌های ربات معتبر نیست.');
    if (current()) state.intakes = data.intakes;
  }) : undefined;
  await Promise.all([operations, intake]);
  if (!current()) return;
  state.operationsBusy = false;
  render();
  if (dialog('detail-dialog').open) renderDetail();
}
async function closeIntake(id){if(!id)return;try{await client.request('/api/intake/close',{method:'POST',body:{id:String(id)}});toast('ورودی بسته شد.');}catch{toast('بستن ورودی ناموفق بود.');}await loadOperations();}
async function loadBilling(){if(!client.authenticated||state.busy||state.mutating)return;const stamp=state.session;state.busy=true;render();await loadSection('billing',async()=>{const data=await client.request('/api/billing');if(!data.billing||!Array.isArray(data.billing.accounts))throw new ApiError('قرارداد مالی معتبر نیست.');if(stamp===state.session){state.billing=data.billing;void loadAccountReports();}return data;});if(stamp!==state.session)return;state.busy=false;render();}
function showLogin(){
  if(state.authBusy||client.authenticated)return;
  const owner=dialog('auth-dialog');
  owner.innerHTML=`<form method="post" id="auth-form" aria-busy="false">
    <div class="dialog-header"><div><h2 id="auth-title">ورود به مدار</h2><p>روش ورود خود را انتخاب کنید.</p></div>
    <button type="button" id="auth-close" class="icon-btn" data-action="close" aria-label="بستن ورود">${icon('close')}</button></div>
    <div class="dialog-body">
      <label class="field-label" for="auth-mode">روش ورود</label>
      <span class="create-select-wrap"><select class="field" id="auth-mode" name="mode"><option value="password">کد یک‌بارمصرف ربات</option><option value="static">رمز ثابت پنل</option></select></span>
      <label class="field-label" for="auth-input">رمز</label>
      <input class="field" id="auth-input" name="password" type="password" autocomplete="one-time-code" required maxlength="64" aria-describedby="auth-help auth-error">
      <p id="auth-help" class="help-text">کد را با فرمان <bdi dir="ltr">/password</bdi> از ربات بگیرید.</p>
      <p id="auth-error" class="form-error" role="alert"></p>
    </div>
    <div class="dialog-footer"><span id="auth-progress" role="status"></span><button class="btn primary" type="submit">ورود</button></div>
  </form>`;
  const mode=el('auth-mode'),input=el('auth-input');
  if(!(mode instanceof HTMLSelectElement&&input instanceof HTMLInputElement))return;
  const clearError=()=>{input.removeAttribute('aria-invalid');el('auth-error').textContent='';};
  input.addEventListener('input',clearError);
  mode.addEventListener('change',()=>{
    clearError();input.value='';
    const otp=mode.value==='password';
    input.maxLength=otp?64:2048;
    input.autocomplete=otp?'one-time-code':'current-password';
    el('auth-help').innerHTML=otp?'کد را با فرمان <bdi dir="ltr">/password</bdi> از ربات بگیرید.':'رمز ثابت، چه برای مدیر و چه برای مشاهده‌گر، به حساب‌های اولین مدیر پنل مربوط است. مشاهده‌گر می‌تواند اطلاعات چند حساب را بخواند. خروج، رمز را باطل نمی‌کند.';
  });
  owner.showModal();
  mode.focus();
}
function cancelSignIn(){
  if(!state.authBusy||!dialog('auth-dialog').open)return;
  client.reset();state.authBusy=false;clearPrivate();render();
}
dialog('auth-dialog').addEventListener('cancel',cancelSignIn);
/** @param {HTMLFormElement} form */
async function login(form){
  if(state.authBusy||client.authenticated)return;
  const input=el('auth-input'),mode=el('auth-mode'),submit=form.querySelector('button[type="submit"]');
  if(!(input instanceof HTMLInputElement&&mode instanceof HTMLSelectElement&&submit instanceof HTMLButtonElement))return;
  const stamp=state.session;
  const busy=/** @param {boolean} value */value=>{
    state.authBusy=value;
    form.setAttribute('aria-busy',String(value));
    input.disabled=mode.disabled=submit.disabled=value;
    el('auth-progress').textContent=value?'در حال ورود به مدار':'';
  };
  let secret=input.value;
  input.value='';input.removeAttribute('aria-invalid');el('auth-error').textContent='';
  busy(true);
  el('auth-close').focus({preventScroll:true});
  let deadline=null;
  try{
    if(mode.value==='password'){
      secret=secret.replace(/[۰-۹]/g,v=>String('۰۱۲۳۴۵۶۷۸۹'.indexOf(v))).replace(/[٠-٩]/g,v=>String('٠١٢٣٤٥٦٧٨٩'.indexOf(v)));
      const meta=await client.bootstrap({password:secret.trim()});
      deadline=meta.expiresAt||null;
    }else await client.authenticate(secret);
  }catch(error){
    if(stamp!==state.session)return;
    client.reset();busy(false);
    el('auth-error').textContent=error instanceof ApiError?error.message:'ورود ناموفق';
    if(error instanceof ApiError&&error.status===401)input.setAttribute('aria-invalid','true');
    input.focus();return;
  }finally{secret='';}
  if(stamp!==state.session)return;
  state.authBusy=false;clearPrivate();state.expiresAt=deadline;
  if(deadline!=null)expiryTimer=setTimeout(()=>{client.reset();expire();},Math.max(0,deadline-Date.now()));
  syncPanelRoute(false);render();void refresh();
}
async function logout(){
  if(state.authBusy||!client.authenticated)return;
  const revocation=client.logout();
  clearPrivate();clearPanelRoute();render();
  el('connection-button').focus();
  const stamp=state.session;
  toast('خروج محلی انجام شد. در حال بررسی ابطال نشست…');
  let message;
  try{
    const result=await revocation;
    message=result.revoked?'نشست سمت سرور باطل شد.':'خروج محلی انجام شد؛ رمز ثابت با خروج باطل نمی‌شود.';
  }catch{message='خروج محلی انجام شد؛ ابطال سمت سرور تأیید نشد.';}
  if(stamp===state.session&&!client.authenticated)toast(message);
}
/** @param {string} key */function showDetail(key){if(!state.servers.some(s=>s.key===key))return;detailTimeline=null;state.selected=key;state.tab='info';renderDetail();dialog('detail-dialog').showModal();}
/** @param {any} s */async function loadSnaps(s){if(!s||!client.authenticated)return;const stamp=state.session;state.snaps[s.key]={loading:true,items:[],error:''};if(dialog('detail-dialog').open&&state.selected===s.key&&state.tab==='snaps')renderDetail();try{const data=await client.request('/api/action',{method:'POST',body:{providerId:s.providerId,serverId:s.id,action:'snaps'}});if(stamp!==state.session||!client.authenticated)return;if(!Array.isArray(data.snapshots))throw new ApiError('قرارداد لیست اسنپ‌شات معتبر نیست.');state.snaps[s.key]={loading:false,items:data.snapshots,partial:data.partial===true,error:'',loaded:true};}catch(error){if(stamp!==state.session||!client.authenticated)return;state.snaps[s.key]={loading:false,items:[],error:error instanceof ApiError?error.message:'خطا در دریافت اسنپ‌شات‌ها',loaded:false};}if(dialog('detail-dialog').open&&state.selected===s.key)renderDetail();}
function renderDetail(){const s=state.servers.find(s=>s.key===state.selected);if(!s)return;const warnings=state.warnings.some(w=>w.providerId===s.providerId&&String(w.serverId)===s.id),blocked=state.blocked.has(s.key)||warnings;const receiptIdx=state.receipts.findIndex(r=>r.providerId===s.providerId&&String(r.serverId)===s.id),receipt=receiptIdx>=0?state.receipts[receiptIdx]:null;const receiptCard=receipt?`<div class="panel" data-detail-receipt style="margin-top:16px;padding:12px 14px;background:var(--soft)"><div class="row" style="justify-content:space-between;flex-wrap:wrap;gap:8px"><div><small class="muted">آخرین رسید عملیات این سرور</small><div style="margin-top:4px"><strong>${text(auditNames[receipt.action]||receipt.action)}${receipt.param?' (<bdi>'+esc(receipt.param)+'</bdi>)':''}</strong> · ${statusBadge(receipt.status)}${receipt.reviewed?' <span class="badge neutral">تأییدشده</span>':''}</div></div><div class="row" style="gap:6px"><button class="btn small" data-action="receipt" data-receipt-key="${esc(receiptIdentity(receipt))}">استعلام فقط‌خواندنی رسید</button>${receipt.status==='unknown'&&!receipt.reviewed&&canMutate()?`<button class="btn small" data-action="prepare-ack" data-receipt-key="${esc(receiptIdentity(receipt))}" ${receipt.reconciliation?.reviewReady?'':'disabled'} title="پس از استعلام موفق و بررسی شواهد فعال می‌شود">تأیید و بازکردن قفل</button>`:''}</div></div><p class="help-text" style="margin-top:8px">شواهد reconciliation: ${reconciliationSummary(receipt.reconciliation)} · شناسه: <bdi>${esc(receipt.id)}</bdi></p></div>`:'';const rows=state.tab==='network'?[['IP',s.ip],['خروجی',s.traffic==null?'—':fa(s.traffic)+' GiB'],['منبع',s.trafficMeta?.source],['دقت',s.trafficMeta?.confidence],['دوره',s.trafficMeta?.period],['زمان دریافت',s.trafficMeta?.retrievedAt],['وضعیت نمونه‌برداری',s.trafficMeta?.status],['علت / محدودیت',s.trafficMeta?.reasonMessage],['پوشش زمانی از آغاز ماه',s.trafficMeta?.coverage ? fa(s.trafficMeta.coverage.percent)+'%' : null],['پوشش پس از ایجاد در ماه',s.trafficMeta?.creationCoverage?.coverage?.percent!=null?fa(s.trafficMeta.creationCoverage.coverage.percent)+'%':'نامعلوم'],['ثانیه‌های پوشش / انتظار پس از ایجاد',s.trafficMeta?.creationCoverage?.coverage?fa(s.trafficMeta.creationCoverage.coverage.coveredSeconds)+' / '+fa(s.trafficMeta.creationCoverage.coverage.requestedSeconds):'نامعلوم'],['آغاز پوشش پس از ایجاد UTC',s.trafficMeta?.creationCoverage?.periodStart],['زمان ایجاد تأییدشده UTC',s.trafficMeta?.creationCoverage?.createdAt],['مبنای هشدار',doCoverageBasis(s.trafficMeta).basis==='since-creation-in-month'?'پس از ایجاد در ماه جاری':'ماهانه (جایگزین)'],['وضعیت زمان ایجاد',s.trafficMeta?.creationCoverage?.status==='known'?'معتبر':creationReason(s.trafficMeta)],['ثانیهٔ پوشش‌داده‌شده',fa(s.trafficMeta?.coverage?.coveredSeconds)],['تعداد نمونهٔ معتبر',fa(s.trafficMeta?.coverage?.validSampleCount)],['فاصلهٔ معمول نمونه',fa(s.trafficMeta?.coverage?.cadenceSeconds)],['آغاز بازهٔ UTC',s.trafficMeta?.periodStart],['پایان بازهٔ UTC',s.trafficMeta?.periodEnd]]:[['حساب',s.providerName],['شناسهٔ حساب',s.providerId],['وضعیت',s.rawState||s.status],['پلن',s.plan],['CPU / RAM',fa(s.cpu)+' vCPU / '+fa(s.ram)+' GB'],['OS',s.os],['دیسک',s.disk],['بکاپ خودکار',s.provider==='aws'?'از طریق EBS Snapshot':s.backups?'فعال':'غیرفعال'],['زمان ایجاد',s.created]];const canSnap=s.provider!=='do'||s.status==='off',canResize=s.provider==='linode'||s.status==='off',canRebuild=s.provider!=='aws',canResetPwd=s.provider!=='aws'&&(s.provider!=='linode'||s.status==='off'),canBackupToggle=s.provider!=='aws',backupVerb=s.backups?'disable_backups':'enable_backups',backupLabel=s.backups?'خاموش‌کردن بکاپ خودکار':'روشن‌کردن بکاپ خودکار';const snapState=state.snaps[s.key]||{loading:false,items:[],error:'',loaded:false};const snapsHtml=`<div data-snaps-panel><div class="row" style="justify-content:space-between;flex-wrap:wrap;gap:8px;margin-bottom:12px"><div><strong>اسنپ‌شات‌ها و بکاپ‌های موجود</strong><p class="help-text">بکاپ خودکار: ${s.provider==='aws'?'در AWS از EBS Snapshot استفاده می‌شود':s.backups?'فعال':'غیرفعال'}</p></div><div class="row" style="gap:6px"><button class="btn small" data-action="refresh-snaps" ${snapState.loading?'disabled':''}>به‌روزرسانی لیست</button>${canBackupToggle?`<button class="btn small" data-action="prepare-action" data-verb="${backupVerb}" ${!canMutate()||blocked||!['active','off'].includes(s.status)?'disabled':''}>${backupLabel}</button>`:''}</div></div>${snapshotNotes(s.provider)}${snapState.loading?'<p class="help-text">در حال دریافت لیست اسنپ‌شات‌ها از دیتاسنتر…</p>':snapState.error?`<div class="demo-warning" role="alert">${esc(snapState.error)}</div>`:snapshotList(snapState,esc,fa,workspace.linodeRestore&&s.provider==='linode'&&canMutate()&&!serverActionReason(s,'restore'))}</div>`;renderContent(dialog('detail-dialog'),`<div class="dialog-header">${logo(s.provider)}<div><h2 id="detail-title"><bdi>${esc(s.name)}</bdi></h2><p><bdi>${esc(s.providerName)} · ${esc(s.city)} · ${text(s.ip)}</bdi></p><p><bdi>${esc(s.providerId)} / ${esc(s.id)}</bdi> ${statusBadge(s.status)} ${serverWorkspaceBadges(s)}</p></div><button class="icon-btn" data-action="close" aria-label="بستن جزئیات">${icon('close')}</button></div><div class="detail-tabs"><button data-action="detail-tab" data-tab="info" aria-pressed="${state.tab==='info'}">مشخصات</button><button data-action="detail-tab" data-tab="network" aria-pressed="${state.tab==='network'}">شبکه و مصرف</button><button data-action="detail-tab" data-tab="snaps" aria-pressed="${state.tab==='snaps'}">اسنپ‌شات‌ها و بکاپ</button><button data-action="detail-tab" data-tab="timeline" aria-pressed="${state.tab==='timeline'}">تاریخچهٔ عملیات</button></div><div class="dialog-body"><div class="server-link"><button type="button" class="link-btn" data-action="copy-server-link">کپی پیوند سرور</button><label hidden>پیوند سرور <input id="server-share-url" class="field" readonly dir="ltr"></label></div>${state.tab==='timeline'?timelinePanel():`${state.tab==='snaps'?snapsHtml:`${state.tab==='network'?coverageBadge(s):''}<div class="detail-grid">${rows.map(([label,v])=>`<div><label>${label}</label><strong><bdi${label==='بکاپ خودکار'?' class="backup-state"':['مبنای هشدار','وضعیت زمان ایجاد','علت / محدودیت','پوشش پس از ایجاد در ماه','ثانیه‌های پوشش / انتظار پس از ایجاد'].includes(label)?' class="detail-label"':''}>${text(v)}</bdi></strong></div>`).join('')}</div>${state.tab==='info'?serverLabelEditor(s)+(client.role==='admin'?observationPanel(s,esc):'')+serverInsights(s,workspace.metadata.get(s.key),esc,fa,money)+(client.role==='admin'&&workspace.loaded?metadataForm(s,workspace.metadata.get(s.key),esc,workspace.labels.get(s.key),workspace.timedPower):''):''}`}${receiptCard}${blocked?'<div class="demo-warning">عملیات این سرور قفل است. ابتدا رسید قبلی یا هشدار را بررسی کنید. عملیات خودکار تکرار نمی‌شود.</div>':''}${client.role!=='admin'||!['active','off'].includes(s.status)?`<p class="help-text">${esc(serverActionReason(s,'reboot'))}</p>`:''}<div class="detail-actions">${detailActionButtons(s,[['reboot','راه‌اندازی مجدد',true],[s.status==='off'?'poweron':'shutdown',s.status==='off'?'روشن‌کردن':'خاموش‌کردن',true],['snapshot','ساخت اسنپ‌شات',canSnap],['resize','تغییر سایز',canResize],['rename','تغییر نام',true]])}</div>
 <div class="detail-danger"><span>اقدام‌های حساس</span><div class="detail-actions">${detailActionButtons(s,[['rebuild','نصب مجدد',canRebuild],['password_reset','ریست رمز',canResetPwd],['destroy','حذف سرور',true]])}</div></div>`}</div>`);hydrate();}
function detailActionButtons(server, actions) {
  return actions.map(([verb,label,available])=>{
    const reason=serverActionReason(server,verb)||(!available?'این اقدام برای وضعیت یا حساب فعلی در دسترس نیست.':'');
    return `<button class="btn ${verb==='destroy'?'danger':''}" data-action="prepare-action" data-verb="${verb}"${reason?` disabled title="${esc(reason)}"`:''}>${label}</button>`;
  }).join('');
}

/** @param {string} verb */async function prepareAction(verb,backup=''){const s=state.servers.find(s=>s.key===state.selected);if(!s||!canMutate()||serverActionReason(s,verb)||!['restore','shutdown','poweron','reboot','destroy','snapshot','resize','rebuild','rename','password_reset','enable_backups','disable_backups'].includes(verb))return;if(verb==='restore'&&(!workspace.linodeRestore||!/^[1-9]\d*$/.test(backup)))return;
state.pending={key:s.key,verb};const extra=verb==='restore'?`<p class="demo-warning">بازیابی نسخهٔ <bdi>${esc(backup)}</bdi> محتوای فعلی دیسک را بازنویسی می‌کند. سرور خودکار روشن نمی‌شود.</p>
<input type="hidden" name="param" value="${esc(backup)}"><label class="field-label" for="confirm-name">نام دقیق سرور</label>
<input class="field" id="confirm-name" name="confirmName" required autocomplete="off"><label><input type="checkbox" required name="confirmOverwrite"> بازنویسی دیسک را تأیید می‌کنم</label>`:verb==='destroy'?'<label class="field-label" for="confirm-name">نام دقیق فعلی سرور را وارد کنید</label><input class="field" name="confirmName" id="confirm-name" autocomplete="off" required>':verb==='snapshot'?`${snapshotNotes(s.provider)}<label class="field-label" for="action-param">نام اسنپ‌شات (حروف انگلیسی، اعداد، خط تیره یا زیرخط)</label><input class="field" name="param" id="action-param" dir="ltr" autocomplete="off" maxlength="63" required value="snap-${esc(s.id)}">`:verb==='rename'?`<label class="field-label" for="action-param">نام جدید سرور (${s.provider==='do'?'3 تا 20 کاراکتر: حروف کوچک انگلیسی، عدد و خط تیره':'3 تا 32 کاراکتر: حروف انگلیسی، عدد، نقطه، خط تیره و زیرخط'})</label><input class="field" name="param" id="action-param" dir="ltr" autocomplete="off" maxlength="32" required value="${esc(s.name)}">`:verb==='password_reset'?(s.provider==='linode'?'<label class="field-label" for="action-password">رمز جدید انتخابی root (12 تا 64 کاراکتر، حرف و عدد)</label><input class="field" name="password" id="action-password" type="password" minlength="12" maxlength="64" autocomplete="new-password" required>':'<p class="help-text">در DigitalOcean رمز جدید توسط دیتاسنتر تولید و به ایمیل صاحب حساب ارسال می‌شود.</p>'):verb==='resize'?'<div id="resize-fields"><p class="help-text">در حال دریافت پلن‌های مجاز از catalog حساب…</p></div>':verb==='rebuild'?'<div id="rebuild-fields"><p class="help-text">در حال دریافت سیستم‌عامل‌های مجاز از catalog حساب…</p></div>':'';dialog('confirm-dialog').innerHTML=`<form method="post" id="action-form"><div class="dialog-header"><h2 id="confirm-title">تأیید ${text(auditNames[verb])}</h2><button class="icon-btn" type="button" data-action="close" aria-label="بستن تأیید">${icon('close')}</button></div><div class="dialog-body"><p>حساب: <bdi>${esc(s.providerName)} (${esc(s.providerId)})</bdi></p><p>سرور: <bdi>${esc(s.name)} / ${esc(s.id)}</bdi> · پلن فعلی: <bdi>${esc(s.plan)}</bdi></p><div class="demo-warning">${fixture?'این محیط fixture است؛ سرویس ابری فراخوانی نمی‌شود.':'این اقدام واقعی است و ممکن است هزینه، قطعی یا از دست رفتن داده داشته باشد.'} هیچ retry خودکار یا تغییر خوش‌بینانه انجام نمی‌شود.</div>${extra}<p id="action-error" class="form-error" role="alert"></p></div><div class="dialog-footer"><button class="btn" type="button" data-action="close">انصراف</button><button class="btn primary" type="submit" id="action-submit" ${['resize','rebuild'].includes(verb)?'disabled':''}>تأیید و ارسال یک‌باره</button></div></form>`;dialog('confirm-dialog').showModal();if(verb==='resize'||verb==='rebuild'){const stamp=state.session;try{const data=await client.request('/api/catalog?'+new URLSearchParams({providerId:s.providerId}));if(stamp!==state.session||state.pending?.verb!==verb||state.pending?.key!==s.key||!dialog('confirm-dialog').open)return;const cat=data.catalogs?.[s.provider];if(verb==='resize'){const curArch=s.arch||(s.provider==='aws'&&/^(t4g|m6g|m7g|c6g|c7g|r6g|r7g|r6gd|a1)[.-]?/i.test(String(s.plan||''))?'arm64':'x86_64');const sizes=(Array.isArray(cat?.sizes)?cat.sizes:[]).filter(sz=>sz&&sz.s&&sz.s!==s.plan&&(!Array.isArray(sz.rg)||!sz.rg.length||!s.region||s.region==='—'||sz.rg.includes(s.region))&&(s.provider!=='aws'||!sz.arch||sz.arch===curArch));if(!sizes.length)throw new ApiError('پلن سازگار دیگری در catalog این حساب یافت نشد.');el('resize-fields').innerHTML=`<label class="field-label" for="action-param">پلن مقصد (سازگار با منطقه و معماری)</label><select class="field" name="param" id="action-param" required>${sizes.map(sz=>{const mp=sz.regionPrices?.[s.region]?.monthly??sz.p;return `<option value="${esc(sz.s)}">${esc(sz.n||sz.s)}${mp!=null?' · '+money(mp)+' / ماه':''}</option>`;}).join('')}</select>`;}else{const images=Array.isArray(cat?.images)?cat.images.filter(i=>i&&i.s):[];if(!images.length)throw new ApiError('سیستم‌عامل مجازی در catalog این حساب یافت نشد.');el('rebuild-fields').innerHTML=`<label class="field-label" for="action-param">سیستم‌عامل مقصد (تمام داده‌های فعلی دیسک پاک می‌شود)</label><select class="field" name="param" id="action-param" required>${images.map(i=>`<option value="${esc(i.s)}">${esc(i.n||i.s)}</option>`).join('')}</select>${s.provider==='linode'?'<label class="field-label" for="action-password">رمز جدید انتخابی root (12 تا 64 کاراکتر، حرف و عدد)</label><input class="field" name="password" id="action-password" type="password" minlength="12" maxlength="64" autocomplete="new-password" required>':''}<label class="field-label" for="confirm-name">برای نصب مجدد، نام دقیق فعلی سرور را وارد کنید</label><input class="field" name="confirmName" id="confirm-name" autocomplete="off" required>`;}const btn=el('action-submit');if(btn instanceof HTMLButtonElement)btn.disabled=!canMutate();}catch(error){if(stamp===state.session&&state.pending?.verb===verb&&dialog('confirm-dialog').open){const node=el(verb==='resize'?'resize-fields':'rebuild-fields');node.innerHTML=`<p class="form-error">${esc(error instanceof ApiError?error.message:'دریافت catalog ناموفق')}</p>`;}}}}
/** @param {HTMLFormElement} form */async function submitAction(form){const pending=state.pending,s=state.servers.find(s=>s.key===pending?.key);if(!pending||!s||!canMutate())return;const reason=serverActionReason(s,pending.verb);if(reason){el('action-error').textContent=reason;return;}const fd=new FormData(form),name=String(fd.get('confirmName')||''),param=String(fd.get('param')||'').trim();let password=String(fd.get('password')||'');if(['destroy','rebuild','restore'].includes(pending.verb)&&name!==s.name){el('action-error').textContent='نام دقیق سرور مطابقت ندارد.';return;}if(pending.verb==='snapshot'&&(!param||param.length>63||!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(param))){el('action-error').textContent='نام اسنپ‌شات معتبر نیست (فقط حروف انگلیسی، عدد، نقطه، خط تیره و زیرخط).';return;}if(pending.verb==='resize'&&(!param||param===s.plan)){el('action-error').textContent='پلن مقصد معتبر و متفاوت از پلن فعلی انتخاب کنید.';return;}if(pending.verb==='rebuild'&&!param){el('action-error').textContent='سیستم‌عامل مقصد را انتخاب کنید.';return;}if(pending.verb==='rename'){const normName=s.provider==='do'?param.toLowerCase():param;const validName=s.provider==='do'?/^[a-z0-9]([a-z0-9-]{1,18}[a-z0-9])$/.test(normName):normName.length>=3&&normName.length<=32&&/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(normName);if(!validName||normName===s.name){el('action-error').textContent='نام جدید معتبر و متفاوت از نام فعلی وارد کنید.';return;}}if((pending.verb==='password_reset'||pending.verb==='rebuild')&&s.provider==='linode'&&!isValidProvisionPassword(password)){el('action-error').textContent='رمز: 12 تا 64 نویسه، حرف و عدد؛ فقط حروف انگلیسی، اعداد و !@#$%^&*._-';return;}const finalParam=pending.verb==='rename'&&s.provider==='do'?param.toLowerCase():param;const stamp=state.session,id=crypto.randomUUID();state.pending=null;state.mutating=true;state.blocked.set(s.key,id);const body={providerId:s.providerId,serverId:s.id,action:pending.verb,...(['destroy','rebuild','restore'].includes(pending.verb)?{confirmName:name}:{}),...(['snapshot','resize','rebuild','rename','restore'].includes(pending.verb)?{param:finalParam}:{}),...(password?{password}:{})};form.reset();dialog('confirm-dialog').close();const receipt={id,providerId:s.providerId,serverId:s.id,action:pending.verb,param:finalParam||null,status:'dispatching',dispatchedAt:new Date().toISOString()};state.receipts.unshift(receipt);render();renderDetail();try{const data=await client.request('/api/action',{method:'POST',body,key:id});if(stamp!==state.session)return;if(!matchesActionConfirmation(data,id))throw new ApiError('وضعیت این درخواست تأیید نشد. پیش از تکرار، رسید را بررسی کنید.',0,{},true);
receipt.status=data.operationState;if(receipt.status==='succeeded')releaseReceipt(receipt);toast(data.operationState==='succeeded'?'تکمیل عملیات تأیید شد.':'درخواست پذیرفته شد؛ تکمیل هنوز تأیید نشده است.');
}catch(error){if(stamp!==state.session)return;const settled=settledActionRejection(error,id);receipt.status=settled?'failed':'unknown';if(settled)state.blocked.delete(s.key);toast(error instanceof ApiError?error.message:'ارسال ناموفق');}finally{delete body.password;password='';if(stamp===state.session){state.mutating=false;render();if(dialog('detail-dialog').open)renderDetail();}}}
/** @param {string} key */function prepareAck(key){const receipt=state.receipts.find(row=>receiptIdentity(row)===key);if(!receipt||!canMutate()||receipt.status!=='unknown'||receipt.reviewed||!receipt.reconciliation?.reviewReady)return;state.pending={kind:'ack',id:receipt.id,providerId:receipt.providerId,serverId:receipt.serverId};dialog('confirm-dialog').innerHTML=`<form id="ack-form"><div class="dialog-header"><h2 id="confirm-title">تأیید بررسی و بازکردن قفل عملیات نامعلوم</h2><button class="icon-btn" type="button" data-action="close" aria-label="بستن تأیید">${icon('close')}</button></div><div class="dialog-body"><p>حساب / منبع: <bdi>${esc(receipt.providerId)} / ${esc(receipt.serverId)}</bdi></p><p>شواهد ثبت‌شدهٔ Reconciliation: ${reconciliationSummary(receipt.reconciliation)}</p><div class="demo-warning">فقط پس از بررسی واقعی وضعیت منبع در دیتاسنتر و شواهد بالا این قفل را باز کنید. برای تأیید، شناسهٔ دقیق عملیات (<bdi>${esc(receipt.id)}</bdi>) را وارد کنید.</div><label class="field-label" for="ack-operation-id">شناسهٔ دقیق عملیات</label><input class="field" name="operationId" id="ack-operation-id" dir="ltr" autocomplete="off" required><p id="ack-error" class="form-error" role="alert"></p></div><div class="dialog-footer"><button class="btn" type="button" data-action="close">انصراف</button><button class="btn primary" type="submit">ثبت تأیید و بازکردن قفل</button></div></form>`;dialog('confirm-dialog').showModal();}
/** @param {HTMLFormElement} form */async function submitAck(form){const pending=state.pending,receipt=pending?.kind==='ack'?state.receipts.find(row=>row.id===pending.id&&row.providerId===pending.providerId&&row.serverId===pending.serverId):null;if(!receipt||!canMutate())return;const typed=String(new FormData(form).get('operationId')||'').trim();if(typed!==receipt.id){el('ack-error').textContent='شناسهٔ عملیات واردشده مطابقت ندارد.';return;}const stamp=state.session;state.pending=null;state.mutating=true;dialog('confirm-dialog').close();render();try{await client.request('/api/operation/ack',{method:'POST',body:{providerId:receipt.providerId,serverId:String(receipt.serverId),operationId:receipt.id}});if(stamp!==state.session)return;const current=state.receipts.find(row=>receiptIdentity(row)===receiptIdentity(receipt));
if(current)current.reviewed=true;readReceipts.add(receiptIdentity(receipt));state.warnings=state.warnings.filter(w=>w.id!==receipt.id||w.providerId!==receipt.providerId||String(w.serverId)!==String(receipt.serverId));releaseReceipt(receipt);toast('تأیید بررسی ثبت و قفل نتیجهٔ نامعلوم برداشته شد.');}catch(error){if(stamp!==state.session)return;toast(error instanceof ApiError?error.data?.message||error.message:'تأیید عملیات ناموفق بود.');}finally{if(stamp===state.session){state.mutating=false;render();if(dialog('detail-dialog').open)renderDetail();}}}
function releaseReceipt(receipt) {
  const key=JSON.stringify([receipt.providerId,String(receipt.serverId)]);
  const create=receipt.action==='create' && receipt.serverId==='create';
  const locks=create?state.createBlocked:state.blocked;
  const resource=create?receipt.providerId:key;
  if(locks.get(resource)!==receipt.id)return;
  state.warnings=state.warnings.filter(w=>w.id!==receipt.id||w.providerId!==receipt.providerId||String(w.serverId)!==String(receipt.serverId));
  if(!state.warnings.some(w=>w.providerId===receipt.providerId && String(w.serverId)===String(receipt.serverId)))
    locks.delete(resource);
}
/** @param {string} key */
async function readReceipt(key) {
  const requested=state.receipts.find(row=>receiptIdentity(row)===key);
  const stamp=state.session;
  if (!requested || !client.authenticated) return;
  try {
    const data=await client.request('/api/operation?'+new URLSearchParams({providerId:requested.providerId,id:requested.id}));
    if (stamp!==state.session) return;
    const receipt=state.receipts.find(row=>receiptIdentity(row)===key);
    const operation=data.operation;
    if (matchesReceipt(receipt,operation)) {
      const rec=operation.reconciliation;
      receipt.status=operation.state==='accepted'&&rec?.outcome==='succeeded'?'succeeded':String(operation.state||'unknown');
      receipt.reconciliation=rec||null;
      receipt.reviewed=!!operation.reviewed;
      receipt.read=receipt.read||operation.read===true;
      if(receipt.status==='succeeded'||receipt.reviewed)releaseReceipt(receipt);
      toast(receipt.status==='succeeded'?'تکمیل عملیات با شواهد ارائه‌دهنده تأیید شد.':'وضعیت رسید به‌روزرسانی شد.');
    } else toast('رسید این عملیات تأیید نشد.');
    render();
    if(dialog('detail-dialog').open) renderDetail();
  } catch(error) {
    if(stamp===state.session)toast(error instanceof ApiError?error.message:'خواندن رسید ناموفق بود.');
  }
}
async function newServer(){if(!canMutate())return;const providers=state.providers.filter(p=>['do','linode'].includes(p.type)&&!state.createBlocked.has(p.id));dialog('create-dialog').innerHTML=`<form method="post" id="create-form"><div class="dialog-header"><div><h2 id="create-title">ساخت سرور</h2><p>حساب و منطقه را انتخاب کنید و خلاصهٔ سفارش را مرور کنید.</p></div><button class="icon-btn" type="button" data-action="close" aria-label="بستن ساخت">${icon('close')}</button></div><div class="dialog-body"><label class="field-label" for="create-provider">حساب</label><span class="create-select-wrap"><select class="field" id="create-provider" name="providerId"><option value="">انتخاب حساب</option>${providers.map(p=>`<option value="${esc(p.id)}">${esc(p.name)} / ${esc(p.id)}</option>`).join('')}</select></span><div class="workspace-form"><label>قالب ساخت <select class="field" id="workspace-template">${templateOptions()}</select></label><button type="button" class="btn small" data-workspace-action="template-apply">اعمال قالب</button></div><div id="catalog-fields"><p class="help-text">${providers.length?'ابتدا یک حساب DigitalOcean یا Linode را انتخاب کنید.':'حساب سازگار و آمادهٔ ساخت پیدا نشد. اتصال‌ها یا رسیدهای نامعلوم را بررسی کنید.'}</p></div><p class="form-error" id="create-error" role="alert"></p></div><div class="dialog-footer"><button class="btn" type="button" data-action="close">انصراف</button><button class="btn primary" type="submit" id="create-submit" disabled>ارسال ساخت یک‌باره</button></div></form>`;state.catalog=null;state.catalogProvider='';dialog('create-dialog').showModal();}
const countryNames = new Intl.DisplayNames(['fa'], {type:'region', fallback:'none'});
let catalogRequest = 0;

function regionOption(region) {
  const location = region.location || {};
  const code = location.countryCode;
  const group = /^[A-Z]{2}$/.test(code || '') ? countryNames.of(code) : null;
  const label = String(region.n || region.s).replace(/^(?:\p{Regional_Indicator}{2}|🌐)\s*/u,'');
  const city = location.cityName || label;
  const legacyFlag = String(region.n || '').match(/^\p{Regional_Indicator}{2}/u)?.[0];
  const title = [location.flag || legacyFlag || '🌐', city, ...(city === region.s ? [] : ['·',region.s])].join(' ');
  return { id:region.s, group:group || 'سایر مناطق', title };
}

function imageOption(image) {
  const raw = image.n || image.s;
  const title = image.family && image.family !== 'نرم‌افزار آماده' && !raw.toLowerCase().includes(image.family.toLowerCase())
    ? image.family+' '+raw : raw;
  const family = image.family || String(title+' '+image.s).match(/Ubuntu|Debian|AlmaLinux|Rocky(?:\s?Linux)?|CentOS|Fedora|openSUSE|Alpine|Arch Linux|Gentoo|Kali|Slackware|Oracle Linux/i)?.[0] || 'سایر ایمیج‌ها';
  return { id:image.s, group:family, title };
}

function fillGroups(select, entries, emptyLabel, previous = select.value) {
  const groups = new Map();
  for (const item of entries) {
    if (!groups.has(item.group)) {
      const group = document.createElement('optgroup');
      group.label = item.group;
      groups.set(item.group,group);
    }
    const option = new Option(item.detail ? item.title+' · '+item.detail : item.title,item.id);
    if (item.detail) {
      option.dataset.planName=item.title;
      option.dataset.planRate=item.detail;
    }
    option.dir = 'rtl';
    groups.get(item.group).append(option);
  }
  select.replaceChildren(...groups.values());
  select.disabled = !entries.length;
  if (!entries.length) select.add(new Option(emptyLabel,''));
  else if (entries.some(item=>item.id===previous)) select.value=previous;
}

/** @param {string} providerId */
async function loadCatalog(providerId) {
  const p=state.providers.find(item=>item.id===providerId), stamp=state.session, requestId=++catalogRequest;
  const active=()=>requestId===catalogRequest && stamp===state.session && providerId===state.catalogProvider && dialog('create-dialog').open;
  state.catalogProvider=providerId;
  state.catalog=null;
  const submit=el('create-submit'), fields=el('catalog-fields');
  if(submit instanceof HTMLButtonElement) submit.disabled=true;
  el('create-error').textContent='';
  fields.innerHTML=`<p role="status" class="help-text">${p?'در حال دریافت مناطق، پلن‌ها و سیستم‌عامل‌ها…':'برای دیدن گزینه‌های ساخت، یک حساب انتخاب کنید.'}</p>`;
  if(!p) return;
  try {
    const data=await client.request('/api/catalog?'+new URLSearchParams({providerId}));
    if(!active()) return;
    const cat=data.catalogs?.[p.type];
    const images=cat?.createImages ?? cat?.images;
    const sizes=Array.isArray(cat?.sizes)?cat.sizes.concat(cat.hourlySizes || []):null;
    if(![cat?.regions,sizes,images].every(entries=>Array.isArray(entries)&&entries.length))
      throw new ApiError('فهرست ساخت این حساب کامل دریافت نشد. حساب را دوباره انتخاب کنید.');
    state.catalog={...cat,images,sizes};
    const sourceNote=cat.fallback || cat.source==='fallback'
      ? 'فهرست جایگزین نمایش داده می‌شود. موجودی و قیمت روز حساب تأیید نشده است.'
      : 'گزینه‌ها از فهرست این حساب گرفته شده‌اند. موجودی نهایی هنگام ساخت مشخص می‌شود.';
    fields.innerHTML=`<p class="help-text">${sourceNote} ${cat.imagesPartial?'بخشی از فهرست ایمیج‌ها دریافت شده است.':''}</p>
      <label class="field-label" for="create-name">نام سرور</label>
      <input class="field" id="create-name" name="name" required maxlength="63" autocomplete="off" dir="ltr">
      <div class="create-grid">
        <div><label class="field-label" for="create-region">منطقه و دیتاسنتر</label><span class="create-select-wrap"><select class="field" id="create-region" name="region" required></select></span></div>
        <div><label class="field-label" for="create-size">پلن در منطقه</label><span class="create-select-wrap plan-select-wrap"><select class="field" id="create-size" name="size" required aria-describedby="create-plan-status"></select><span class="plan-selected" aria-hidden="true"><span id="create-plan-name"></span><small id="create-plan-rate"></small></span></span></div>
      </div>
      <p class="help-text" id="create-plan-status" role="status"></p>
      <details id="create-compare" class="plan-compare" hidden>
        <summary>مقایسهٔ پلن‌ها در این منطقه</summary>
        <label class="field-label" for="compare-size">مقایسهٔ پلن انتخابی با</label>
        <select class="field" id="compare-size"></select>
        <div id="compare-table" aria-live="polite"></div>
      </details>
      ${images.length>8?'<label class="field-label" for="create-image-search">جست‌وجوی سیستم‌عامل</label><input type="search" class="field" id="create-image-search" autocomplete="off" dir="auto" placeholder="نام توزیع یا نسخه" aria-controls="create-image">':''}
      <label class="field-label" for="create-image">سیستم‌عامل و نسخه</label>
      <span class="create-select-wrap"><select class="field" id="create-image" name="image" required aria-describedby="create-image-status"></select></span>
      <p class="help-text" id="create-image-status" role="status"></p>
      <div class="workspace-form"><label>نام قالب <input class="field" id="workspace-template-name" maxlength="40" dir="auto"></label><button class="btn small" type="button" data-workspace-action="template-save">ذخیرهٔ قالب از این انتخاب‌ها</button></div><div id="create-review" class="create-review" hidden></div>
      ${p.type==='linode'?`<label class="field-label" for="create-password">رمز root (اگر کلید SSH وارد نمی‌کنید، الزامی است)</label>
      <input class="field" id="create-password" name="password" type="password" minlength="12" maxlength="64" autocomplete="new-password" dir="ltr">
      <p class="help-text">رمز باید 12 تا 64 نویسه و شامل حرف و عدد باشد. آن را پیش از ساخت در جای امن ذخیره کنید.</p>`:`<p class="help-text">برای ورود، کلید عمومی SSH وارد کنید یا از روش پیش‌فرض DigitalOcean استفاده کنید.</p>`}
      ${workspace.keys.length?`<label>کلید عمومی ذخیره‌شده<select class="field" id="saved-ssh"><option value="">انتخاب یا ورود دستی</option>${workspace.keys.map(k=>`<option value="${esc(k.id)}">${esc(k.name)}</option>`).join('')}</select></label>`:''}
      <label class="field-label" for="create-ssh-key">کلید عمومی SSH (اختیاری)</label>
      <input class="field" id="create-ssh-key" name="sshPublicKey" type="text" maxlength="1024" autocomplete="off" dir="ltr" placeholder="ssh-ed25519 AAAAC3… user@host"><output id="ssh-fingerprint" dir="ltr" style="overflow-wrap:anywhere"></output>
      <div class="demo-warning">${fixture?'شبیه‌سازی محلی':'ساخت واقعی و هزینه‌زا'} · یک سرور، IPv6 روشن، بکاپ و پایش اختیاری خاموش.</div>
      <label class="field-label create-consent"><input type="checkbox" name="confirm" required> حساب و هزینهٔ ساخت را بررسی و تأیید کردم.</label>`;
    fillGroups(el('create-region'),cat.regions.map(regionOption),'منطقه‌ای موجود نیست');
    await refreshRegionalPlans();
  } catch(error) {
    if(active()) fields.textContent=error instanceof ApiError?error.message:'دریافت فهرست ساخت ناموفق بود.';
  }
}

/** @param {{regionPrices?:Record<string,{monthly:number,hourly:number}>,p?:number,ph?:number}} plan @param {string} region */
function regionalRate(plan,region){return plan.regionPrices?.[region]||{monthly:plan.p,hourly:plan.ph};}
/** @param {unknown} value @param {number} precision */
function compactUsd(value,precision){
  const amount=knownNumber(value);
  return amount==null?'—':new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',minimumFractionDigits:precision,maximumFractionDigits:precision}).format(amount);
}
function clearCreateConsent() {
  const consent=document.querySelector('#create-form [name="confirm"]');
  if(consent instanceof HTMLInputElement) consent.checked=false;
}
let regionRequest = 0;
async function refreshRegionalPlans() {
  const catalog = state.catalog, select = el('create-region');
  if (!catalog || !(select instanceof HTMLSelectElement)) return;
  const providerId = state.catalogProvider, region = select.value, seq = ++regionRequest;
  clearCreateConsent();
  if (state.providers.find(p=>p.id===providerId)?.type !== 'linode') { updatePlans(); return; }
  const status = el('create-plan-status'), size = el('create-size');
  if (!(size instanceof HTMLSelectElement)) return;
  const previous = size.value;
  size.replaceChildren(new Option('در حال استعلام…',''));
  size.disabled = true;
  status.textContent = 'در حال بررسی موجودی پلن‌های این منطقه در Linode…';
  updateCreateImages();
  let availability = null;
  try {
    const data = await client.request('/api/catalog?'+new URLSearchParams({providerId,region}));
    if (Array.isArray(data.availability?.available) && Array.isArray(data.availability?.unavailable)) availability = data.availability;
  } catch { /* The creation API rechecks availability before dispatch. */ }
  if (seq!==regionRequest || catalog!==state.catalog || !select.isConnected || !dialog('create-dialog').open) return;
  status.textContent = availability
    ? 'پلن‌هایی که Linode برای این منطقه ناموجود اعلام کرده، حذف شده‌اند.'
    : 'استعلام موجودی این منطقه پاسخ نداد. دیتاسنتر هنگام ساخت دوباره بررسی می‌شود.';
  updatePlans(availability,previous);
}

function createPlanName(plan) {
  return String(plan.n || plan.s).replace(/\s*\|\s*\$[\d,.]+\/(?:mo|h)$/,'');
}
// Keys come from the provider catalog's existing plan-family field.
const planFamilyNames = {
  r:'پایهٔ استاندارد', i:'پایهٔ پریمیوم اینتل', a:'پایهٔ پریمیوم ای‌ام‌دی',
  s:'پردازندهٔ اشتراکی', d:'پردازندهٔ اختصاصی', p:'پردازندهٔ پریمیوم',
  h:'حافظهٔ بالا', o:'بهینه برای ذخیره‌سازی', u:'پردازندهٔ گرافیکی', b:'سرور فیزیکی'
};
function updatePlans(availability=null, previous=null) {
  const region=el('create-region'), select=el('create-size');
  if(!(region instanceof HTMLSelectElement)||!(select instanceof HTMLSelectElement)||!state.catalog) return;
  const prior=previous ?? select.value;
  const sizes=state.catalog.sizes.filter(s=>(!Array.isArray(s.rg)||!s.rg.length||s.rg.includes(region.value))
    && !availability?.unavailable.includes(s.s));
  const options=sizes.map(s=>{
    const rate=regionalRate(s,region.value);
    const monthly=knownNumber(rate.monthly);
    const hourlyText='ساعتی \u2066'+compactUsd(rate.hourly,4)+'\u2069';
    const prices=monthly==null ? hourlyText : 'ماهانه \u2066'+compactUsd(monthly,2)+'\u2069 · '+hourlyText;
    const label=createPlanName(s).replace(/^\p{Extended_Pictographic}\uFE0F?\s+/u,'');
    const unknown=availability && !availability.available.includes(s.s) ? ' · موجودی تأیید نشده' : '';
    return {id:s.s, group:planFamilyNames[s.f] || 'سایر پلن‌ها', title:`\u2068${label}\u2069`, detail:prices+unknown};
  });
  fillGroups(select,options,'پلنی در این منطقه موجود نیست',prior);
  clearCreateConsent();
  updateCreateImages();
}

function renderPlanComparison(){
  const size=el('create-size'),compare=el('compare-size'),region=el('create-region');
  if(!(size instanceof HTMLSelectElement)||!(compare instanceof HTMLSelectElement)||!(region instanceof HTMLSelectElement))return;
  const others=Array.from(size.options).filter(option=>option.value&&option.value!==size.value);
  const container=el('create-compare'),table=el('compare-table');
  container.hidden=!size.value||!others.length;
  if(container.hidden){compare.replaceChildren();table.replaceChildren();return;}
  if(container.dataset.selection!==size.value||container.dataset.region!==region.value||!compare.value){
    const prior=compare.value;
    compare.replaceChildren(...others.map(option=>new Option(option.value,option.value)));
    if(others.some(option=>option.value===prior))compare.value=prior;
    container.dataset.selection=size.value;
    container.dataset.region=region.value;
  }
  const find=id=>state.catalog?.sizes.find(item=>item.s===id);
  table.innerHTML=comparisonTable(find(size.value),find(compare.value),region.value,regionalRate,esc,fa,money);
}

function updateCreateImages() {
  const region=el('create-region'), size=el('create-size'), select=el('create-image');
  if(!(region instanceof HTMLSelectElement)||!(size instanceof HTMLSelectElement)||!(select instanceof HTMLSelectElement)||!state.catalog) return;
  renderPlanComparison();
  const selected=size.selectedOptions[0];
  el('create-plan-name').textContent=selected?.dataset.planName || selected?.textContent || '';
  el('create-plan-rate').textContent=selected?.dataset.planRate || '';
  const search=document.getElementById('create-image-search');
  const query=search instanceof HTMLInputElement?search.value.trim().toLowerCase():'';
  const plan=state.catalog.sizes.find(item=>item.s===size.value);
  const compatible=plan?state.catalog.images.filter(i=>!imageSelectionError(i,region.value,plan)):[];
  const entries=compatible.map(imageOption).filter(i=>!query||[i.title,i.group,i.id].some(term=>String(term).toLowerCase().includes(query)));
  const previous=select.value;
  fillGroups(select,entries,'گزینه‌ای برای انتخاب وجود ندارد');
  if(select.value!==previous) clearCreateConsent();
  el('create-image-status').textContent=entries.length?`${fa(entries.length)} گزینه برای این منطقه و پلن`:
    (compatible.length?'نتیجه‌ای پیدا نشد. نام یا نسخهٔ دیگری جست‌وجو کنید.':'برای مشاهدهٔ سیستم‌عامل‌ها، منطقه یا پلن دیگری انتخاب کنید.');
  const submit=el('create-submit');
  if(submit instanceof HTMLButtonElement) submit.disabled=!entries.length||!canMutate();
  renderCreateReview();
}

function renderCreateReview() {
  const form=document.getElementById('create-form');
  const review=document.getElementById('create-review');
  if (!(form instanceof HTMLFormElement) || !review) return;
  const data=new FormData(form);
  const provider=state.providers.find(p=>p.id===data.get('providerId'));
  const region=String(data.get('region')||'');
  const plan=state.catalog?.sizes?.find(item=>item.s===data.get('size'));
  const selectedRegion=state.catalog?.regions.find(item=>item.s===region);
  review.hidden=!provider||!plan||!selectedRegion||!data.get('image');
  if (review.hidden) return;
  const rate=regionalRate(plan,region);
  const rows=[['حساب',provider.name||provider.id],['منطقه',regionOption(selectedRegion).title],['پلن',createPlanName(plan)+(plan.n&&plan.n!==plan.s?' · '+plan.s:'')],['سیستم‌عامل',imageOption(state.catalog.images.find(image=>image.s===data.get('image'))).title]];
  review.innerHTML=`<h3>خلاصهٔ پیش از ارسال</h3><dl>${rows.map(([label,value])=>
    `<dt>${label}</dt><dd><bdi>${text(value)}</bdi></dd>`).join('')}
    <dt>نرخ ماهانه</dt><dd><bdi dir="ltr">${knownNumber(rate.monthly)==null?'اعلام نشده':money(rate.monthly)}</bdi></dd>
    <dt>نرخ ساعتی</dt><dd><bdi dir="ltr">${money(rate.hourly,'USD',4)}</bdi></dd></dl>`;
}

/** @param {HTMLFormElement} form */async function submitCreate(form){if(!canMutate()||!state.catalog)return;const data=new FormData(form),providerId=String(data.get('providerId')),p=state.providers.find(p=>p.id===providerId);if(!p||providerId!==state.catalogProvider||state.createBlocked.has(providerId))return;let password=p.type==='linode'?String(data.get('password')||''):'';const sshKey=String(data.get('sshPublicKey')||'').trim();
  if(p.type==='linode'&&!password&&!sshKey){el('create-error').textContent='یک کلید عمومی SSH یا رمز root وارد کنید.';return;}
  if(password&&!isValidProvisionPassword(password)){el('create-error').textContent='رمز: 12 تا 64 نویسه، حرف و عدد؛ فقط حروف انگلیسی، اعداد و !@#$%^&*._-';return;}if(sshKey&&!/^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp(256|384|521)|sk-ssh-ed25519@openssh\.com|sk-ecdsa-sha2-nistp256@openssh\.com)\s+[A-Za-z0-9+/=]{20,800}(\s+[A-Za-z0-9._@-]{1,128})?$/.test(sshKey)){el('create-error').textContent='کلید عمومی SSH معتبر نیست (قالب استاندارد OpenSSH مانند ssh-ed25519 لازم است).';return;}const body={providerId,providerType:p.type,name:String(data.get('name')).trim(),region:String(data.get('region')),size:String(data.get('size')),image:String(data.get('image')),...(password?{password}:{}),...(sshKey?{sshPublicKey:sshKey}:{}),count:1,ipv6:true,backups:false,monitoring:false};if(!data.get('confirm'))return;const stamp=state.session,id=crypto.randomUUID(),receipt={id,providerId,serverId:'create',action:'create',status:'dispatching',dispatchedAt:new Date().toISOString()};form.reset();dialog('create-dialog').close();dialog('create-dialog').innerHTML='';state.catalog=null;state.createBlocked.set(providerId,id);state.mutating=true;state.receipts.unshift(receipt);render();try{const result=await client.request('/api/create-server',{method:'POST',key:id,body});if(stamp!==state.session)return;receipt.status=result.operationState||'unknown';toast('نتیجهٔ ساخت: '+fa(result.count)+' از '+fa(result.requested)+'؛ فهرست را تازه‌سازی و تکمیل را بررسی کنید.');}catch(error){if(stamp!==state.session)return;const declined=settledActionRejection(error,id)||(
  error instanceof ApiError&&error.status===503&&!error.uncertain&&error.data.error===true&&
  error.data.operationId===id&&error.data.operationState==='not-started'&&error.data.safeToRetry===true&&
  !error.data.effect&&!error.data.unknown&&!error.data.duplicate&&!error.data.timeout);
  receipt.status=declined?'failed':'unknown';if(declined)releaseReceipt(receipt);toast(error instanceof ApiError?error.message:'ساخت ناموفق');}finally{body.password='';password='';if(stamp===state.session){state.mutating=false;render();}}}
function exportCsv(){const blob=new Blob([buildServersCsv(filteredServers())],{type:'text/csv;charset=utf-8'});const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='madar-servers.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
function setTheme(){state.dark=!state.dark;
  try { localStorage.setItem('madar.appearance',state.dark?'dark':'light'); } catch {}document.documentElement.dataset.theme=state.dark?'dark':'light';el('theme-button').setAttribute('aria-pressed',String(state.dark));el('theme-button').setAttribute('aria-label',state.dark?'فعال کردن تم روشن':'فعال کردن تم تیره');el('theme-button').dataset.icon=state.dark?'sun':'moon';if(state.page==='settings')render();else hydrate();}
async function diagnose(){try{const data=await client.request('/api/diag',{public:true});toast(data.ok?'پیکربندی اولیه موجود است؛ این نتیجه آزمون کامل سلامت نیست.':'پیکربندی اولیه ناقص است.');}catch{toast('تشخیص پیکربندی ممکن نشد.');}}
// ---------- ترجیحات ظاهری: چگالی، نماها و بودجهٔ ذخیره‌شده ----------

function currentViewName(){return (state.query?state.query.slice(0,16)+' · ':'')+(filterLabels[state.filter]||'همه')+(state.view==='cards'?' · کارتی':'');}
function viewMatches(view){
  return !!view && view.filter===state.filter && (view.query||'')===state.query &&
    (view.view||'table')===state.view && (view.account||'')===fleet.account &&
    (view.region||'')===fleet.region && (view.status||'')===fleet.status &&
    (view.sort||'original')===fleet.sort && (view.favoriteOnly===true)===fleet.favoriteOnly;
}
function syncSearchInputs(){for(const id of searchIds){const node=document.getElementById(id);if(node instanceof HTMLInputElement&&node.value!==state.query)node.value=state.query;}}
function focusServerSearch(){
  const search=searchIds.map(id=>document.getElementById(id)).find(node=>node instanceof HTMLInputElement&&node.getClientRects().length);
  search?.focus();
}
function applySearch(input){
  if(!(input instanceof HTMLInputElement)||!input.isConnected||!searchIds.includes(input.id))return false;
  if(state.page==='servers'&&state.query===input.value)return false;
  state.query=input.value;
  const moved=state.page!=='servers';
  const start=input.selectionStart,end=input.selectionEnd,direction=input.selectionDirection;
  if(moved)setPanelRoute('servers');
  state.page='servers';
  syncSearchInputs();
  render();
  if(moved){
    const search=document.getElementById('fleet-search');
    if(search instanceof HTMLInputElement){
      search.focus({preventScroll:true});
      if(start!=null&&end!=null)search.setSelectionRange(start,end,direction);
    }
  }
  return true;
}
let savedPrefsRevision;
const canEditPrefs=()=>client.authenticated&&state.prefsStatus==='ready'&&!state.prefsSaving;
/** @param {any} data @param {string} kind @param {{density?:string,views?:string,periodLimit?:string}} patch */
function applyPrefsResponse(data, kind, patch={}) {
  const prefs=normalizePanelPrefs(data), updatedAt=panelPrefsUpdatedAt(data);
  if(data.ok!==true||!['comfortable','compact'].includes(data.prefs.density)||
      (data.updatedAt!=null&&!updatedAt)||prefs.views.length!==data.prefs.views.length||
      (kind==='save'&&!updatedAt)||
      (kind==='reset'&&(data.updatedAt!==null||prefs.density!=='comfortable'||prefs.views.length))) {
    throw new ApiError('پاسخ ترجیحات پنل معتبر نیست.');
  }
  // The Worker returns its full canonical record even for a one-field edit.
  // Reject a save that did not acknowledge the submitted field.
  const limit=data.prefs.periodLimit===undefined?'':data.prefs.periodLimit;
  if(!validPeriodLimit(limit)||(kind==='reset'&&limit!=='')||
      (patch.periodLimit!==undefined&&limit!==patch.periodLimit)||(patch.density!==undefined&&prefs.density!==patch.density)||
      (patch.views!==undefined&&JSON.stringify(prefs.views)!==patch.views)) {
    throw new ApiError('تغییر ترجیحات توسط Worker تأیید نشد.');
  }
  if(kind==='reset'||patch.periodLimit!==undefined||limit!==state.periodLimit)clearDraftLimit();
  state.periodLimit=limit;
  state.density=prefs.density;
  state.views=prefs.views;
  state.prefsUpdatedAt=updatedAt;
  savedPrefsRevision=typeof data.revision==='string'?data.revision:undefined;
  state.prefsStatus='ready';
  document.documentElement.dataset.density=prefs.density;
}
async function loadPrefs() {
  if(!client.authenticated||state.prefsSaving||['loading','ready'].includes(state.prefsStatus))return;
  savedPrefsRevision=undefined;
  const session=state.session,revision=state.prefsRevision;
  state.prefsStatus='loading';
  render();
  try {
    const data=await client.request('/api/prefs');
    if(session!==state.session||revision!==state.prefsRevision)return;
    applyPrefsResponse(data,'read');
  } catch {
    if(session!==state.session||revision!==state.prefsRevision)return;
    state.prefsStatus='unavailable';
  }
  render();
}
/** @type {Promise<boolean|null>} */
let prefsWrite=Promise.resolve(null);
function persistPrefs(kind, body) {
  if(!client.authenticated)return Promise.resolve(null);
  const session=state.session,revision=++state.prefsRevision;
  const current=()=>client.authenticated&&state.session===session;
  state.prefsSaving=true;
  render();
  prefsWrite=prefsWrite.then(async()=>{
    if(!current())return null;
    try {
      const data=await client.request('/api/prefs/'+kind,{method:'POST',body:{...body,revision:savedPrefsRevision}});
      if(!current()||revision!==state.prefsRevision)return null;
      applyPrefsResponse(data,kind,body);
      return true;
    } catch (error) {
      if(!current()||revision!==state.prefsRevision)return null;
      if(error instanceof ApiError&&error.status===409&&error.data.code==='PREFERENCES_CONFLICT'){
        state.prefsStatus='conflict';
        if(kind==='reset'&&dialog('confirm-dialog').open)dialog('confirm-dialog').close();
        if(dialog('views-dialog').open)dialog('views-dialog').close();
        toast('ترجیحات در نشست دیگری تغییر کرده‌اند. پیش از تغییر دوباره، آن‌ها را بخوانید.');
        return null;
      }
      state.prefsStatus='unavailable';
      return false;
    } finally {
      if(current()&&revision===state.prefsRevision){state.prefsSaving=false;render();}
    }
  });
  return prefsWrite;
}
async function setDensity(compact){
  const density=compact?'compact':'comfortable';
  if(!canEditPrefs()||state.density===density){
    render();
    return;
  }
  state.density=density;
  document.documentElement.dataset.density=density;
  if(await persistPrefs('save',{density})===false)toast('ذخیرهٔ چگالی در Worker تأیید نشد.');
}
// The stored timestamp is the operator's only proof that these preferences came
// back from the Worker instead of silently falling back to defaults.
function prefsUpdatedLabel(){if(!state.prefsUpdatedAt)return '';const when=new Date(state.prefsUpdatedAt);return Number.isFinite(when.getTime())?when.toLocaleString(persianDateLocale,{dateStyle:'short',timeStyle:'short'}):'—';}
function prefsMeta(){
  if(!client.authenticated)return '';
  if(state.prefsSaving)return '<span class="views-meta" data-prefs-meta>در حال ذخیرهٔ ترجیحات…</span>';
  if(state.prefsStatus==='conflict')return '<span class="views-meta" data-prefs-meta data-prefs-source="conflict" role="status">ترجیحات در نشست دیگری تغییر کرده‌اند.</span> <button class="btn small" data-action="prefs-retry">خواندن دوبارهٔ ترجیحات</button>';
  if(state.prefsStatus==='unavailable')return '<span class="views-meta" data-prefs-meta data-prefs-source="unavailable" role="status">ترجیحات ذخیره‌شده تأیید نشد.</span> <button class="btn small" data-action="prefs-retry">خواندن دوبارهٔ ترجیحات</button>';
  if(state.prefsStatus!=='ready')return '<span class="views-meta" data-prefs-meta>در حال خواندن ترجیحات…</span>';
  if(!state.prefsUpdatedAt)return '<span class="views-meta" data-prefs-meta data-prefs-source="defaults" title="هیچ ترجیحی در Worker ذخیره نشده است">ترجیحات پیش‌فرض · ذخیره‌نشده</span>';
  const label=prefsUpdatedLabel();
  return `<span class="views-meta" data-prefs-meta data-prefs-source="worker" title="از حافظهٔ Worker · ${esc(state.prefsUpdatedAt)}">آخرین به‌روزرسانی ترجیحات: <bdi>${esc(label)}</bdi></span>`;
}
function viewsBar(){const chips=state.views.map((view,index)=>`<span class="view-chip-group"><button class="view-chip" data-action="apply-view" data-index="${index}" aria-pressed="${viewMatches(view)}" title="${esc(filterLabels[view.filter]||'همه')}${view.query?' · '+esc(view.query):''}"><span translate="no">${esc(view.name)}</span></button><button class="view-chip remove" data-action="delete-view" ${canEditPrefs()?'':'disabled'} data-index="${index}" aria-label="حذف نمای ${esc(view.name)}">${icon('close')}</button></span>`).join('');return `<div class="saved-views" aria-label="نماهای ذخیره‌شده">${chips}<button class="view-chip add" data-action="save-view" ${!canEditPrefs()||state.views.length>=8?'disabled':''} title="ذخیرهٔ فیلتر، جستجو و چیدمان فعلی">${icon('plus')} نما</button>${state.views.length?`<button class="view-chip add" data-action="views-manage" ${canEditPrefs()?'':'disabled'} title="تغییر نام و ترتیب نماها">${icon('settings')} مدیریت</button>`:''}${prefsMeta()}</div>`;}
function applyView(index){
  const view=state.views[index];
  if(!view)return false;
  resetFleetControls();
  Object.assign(fleet,savedFleetFilters(view));
  state.filter=Object.hasOwn(filterLabels,view.filter)?view.filter:'all';
  state.query=view.query||'';
  state.view=view.view==='cards'?'cards':'table';
  state.page='servers';
  syncSearchInputs();
  render();
  if(dialog('views-dialog').open)renderViewsDialog();
  return true;
}
// Applying from the manager keeps the dialog open, so the row list is rebuilt in
// place; focus returns to that row's name field instead of dropping to the body.
function applyViewFromManager(index){const view=state.views[index];if(!view)return;
  // The manager renders "فعال" instead of an apply button for the current view,
  // so only the keyboard path can reach an already-applied row; it says so
  // instead of re-rendering the page with a misleading "applied" toast.
  if(viewMatches(view)){toast(`نمای «${view.name}» همین حالا فعال است.`);return;}
  if(!applyView(index))return;const row=dialog('views-dialog').querySelectorAll('.view-row')[index];const input=row?.querySelector('input');if(input instanceof HTMLElement)input.focus();toast(`نمای «${view.name}» اعمال شد.`);}
// The shortcut accepts Ctrl or ⌘, so the hint names the key the operator
// actually has; reading it from the platform avoids telling a Mac user to press
// Ctrl while every other hint in the panel stays unchanged.
function modKeyLabel(){const mac=/mac/i.test(navigator.userAgent||navigator.platform||'');return mac?'⌘':'Ctrl';}
// One table drives keyboard dispatch, toolbar hints and the settings help list.
const outsideFields=event=>event.target instanceof Element&&!event.target.closest('input,select,textarea')&&!document.querySelector('dialog[open]');
const singleReady=event=>client.authenticated&&outsideFields(event);
const singleKey=(event,key)=>!event.ctrlKey&&!event.metaKey&&!event.altKey&&event.key.length===1&&event.key.toLowerCase()===key;
// The row under focus, not just the dialog: the footer button leaves the
// shortcut inert instead of applying a view the operator is not looking at.
function viewRowAt(event){const node=dialog('views-dialog'),target=event.target instanceof Element?event.target:null;if(!node.open||!target||!node.contains(target))return -1;const row=target.closest('.view-row'),index=Number(row?.getAttribute('data-index')??NaN);return row&&Number.isInteger(index)?index:-1;}
const SHORTCUTS=[
  {id:'search',help:'جستجوی سرورها',keys:['/'],
    matches:event=>event.key==='/',
    allowed:outsideFields,
    run:focusServerSearch},
  {id:'refresh',help:'تازه‌سازی داده‌ها',keys:['R'],
    matches:event=>singleKey(event,'r'),
    allowed:singleReady,
    run:()=>void refresh()},
  {id:'theme',help:'تم تیره / روشن',keys:['T'],
    matches:event=>singleKey(event,'t'),
    allowed:singleReady,
    run:()=>setTheme()},
  {id:'density',help:'چگالی فهرست',keys:['D'],
    matches:event=>singleKey(event,'d'),
    allowed:singleReady,
    run:()=>setDensity(state.density!=='compact')},
  {id:'create',help:'ساخت سرور جدید (فقط مدیر)',keys:['N'],
    matches:event=>singleKey(event,'n'),
    allowed:event=>singleReady(event)&&client.role==='admin',
    run:()=>void newServer()},
  {id:'apply-view',help:'اعمال نمای فوکوس‌شده در مدیریت نماها',keys:['Enter'],mod:true,
    matches:event=>event.key==='Enter'&&(event.ctrlKey||event.metaKey)&&!event.altKey,
    allowed:event=>viewRowAt(event)>=0,
    run:event=>applyViewFromManager(viewRowAt(event))}
];
const shortcutById=id=>SHORTCUTS.find(shortcut=>shortcut.id===id);
// Keycaps as a person types them on this platform (⌘ or Ctrl first).
function shortcutKeys(id){const shortcut=shortcutById(id);return shortcut?[...(shortcut.mod?[modKeyLabel()]:[]),...shortcut.keys]:[];}
// The value aria-keyshortcuts needs: Meta/Control named in full, keys joined by +.
function shortcutAria(id){const shortcut=shortcutById(id);if(!shortcut)return '';return shortcut.mod?`${modKeyLabel()==='⌘'?'Meta':'Control'}+${shortcut.keys.join('+')}`:shortcut.keys.join(' ');}
// Only advertise toolbar shortcuts the signed-in role can use.
function applyToolbarShortcutHints(){
  // The visible search box depends on the active page and viewport.
  const hint=(id,allowed)=>allowed?shortcutAria(id):'';
  const hints=[
    ['theme-button',hint('theme',client.authenticated)],
    ['refresh-button',hint('refresh',client.authenticated)],
    ['new-server-button',hint('create',client.authenticated&&client.role==='admin')],
    ['global-search',hint('search',client.authenticated)],
    ['mobile-search',hint('search',client.authenticated)],
    ['fleet-search',hint('search',client.authenticated)]
  ];
  for(const [id,value] of hints){const node=document.getElementById(id);if(!node)continue;if(value)node.setAttribute('aria-keyshortcuts',value);else node.removeAttribute('aria-keyshortcuts');}
}
function openViewDialog(){if(!client.authenticated){showLogin();return;}if(!canEditPrefs())return;if(state.views.length>=8){toast('حداکثر 8 نما ذخیره می‌شود؛ یکی را حذف کنید.');return;}dialog('view-dialog').innerHTML=`<form id="view-form"><div class="dialog-header"><div><h2 id="view-title">ذخیرهٔ نمای فعلی</h2><p>فیلتر، جستجو و چیدمان همین صفحه</p></div><button type="button" class="icon-btn" data-action="close" aria-label="بستن ذخیرهٔ نما">${icon('close')}</button></div><div class="dialog-body"><p class="help-text">فیلتر: ${esc(filterLabels[state.filter]||'همه')}${state.query?` · جستجو: «${esc(state.query)}»`:''} · ${state.view==='cards'?'کارتی':'جدولی'}. نما روی حساب نشست فعلی در Worker ذخیره می‌شود.</p><label class="field-label" for="view-name">نام نما</label><input class="field" id="view-name" name="name" required maxlength="32" autocomplete="off" value="${esc(currentViewName())}"><p id="view-error" class="form-error" role="alert"></p></div><div class="dialog-footer"><button class="btn" type="button" data-action="close">انصراف</button><button class="btn primary" type="submit">ذخیرهٔ نما</button></div></form>`;dialog('view-dialog').showModal();const input=el('view-name');if(input instanceof HTMLInputElement){input.focus();input.select();}}
async function saveView(form){
  if(!canEditPrefs())return;
  const name=String(new FormData(form).get('name')||'').trim();
  if(name.length<1||name.length>32){
    el('view-error').textContent='نام نما باید 1 تا 32 نویسه باشد.';
    return;
  }
  const views=state.views.filter(view=>view.name!==name).slice(0,7);
  views.push({
    id:'view_'+crypto.randomUUID().replace(/-/g,'').slice(0,12),
    name,filter:state.filter,query:state.query.slice(0,64),view:state.view,
    ...savedFleetFilters(fleet)
  });
  form.reset();
  dialog('view-dialog').close();
  state.views=views;
  render();
  const ok=await persistPrefs('save',{views:JSON.stringify(state.views)});
  if(ok===null)return;
  toast(ok?'نما ذخیره شد.':'نما فقط در این نشست ماند؛ ذخیره در Worker ممکن نشد.');
}
async function deleteView(index){if(!canEditPrefs()||!state.views[index])return;state.views=state.views.filter((_,i)=>i!==index);render();if(dialog('views-dialog').open)renderViewsDialog();const ok=await persistPrefs('save',{views:JSON.stringify(state.views)});if(ok===null)return;if(dialog('views-dialog').open)renderViewsDialog();toast(ok?'نما حذف شد.':'نما فقط از این نشست حذف شد؛ ذخیره در Worker ممکن نشد.');}
// Rename/reorder controls live in one manager dialog: no drag-and-drop, so the
// feature also works with a keyboard and a screen reader, and every mutation
// goes through the same preferences contract.
function renderViewsDialog(){
  const rows=state.views.map((view,index)=>`<li class="view-row" data-index="${index}"><form class="view-row-name" data-view-form data-index="${index}"><input class="field" name="name" maxlength="32" required autocomplete="off" aria-label="نام نمای ${esc(view.name)}" value="${esc(view.name)}"><button class="btn small" type="submit">ذخیرهٔ نام</button></form><div class="view-row-actions">${viewMatches(view)?'<span class="badge view-row-active" title="همان فیلتر فعلی صفحه">فعال</span>':`<button class="btn small" type="button" data-action="view-apply" data-index="${index}" title="اعمال این نما (${modKeyLabel()}+Enter)">اعمال</button>`}<button class="icon-btn" type="button" data-action="view-move" data-index="${index}" data-dir="-1" ${index===0?'disabled':''} aria-label="جابه‌جایی «${esc(view.name)}» به بالا">↑</button><button class="icon-btn" type="button" data-action="view-move" data-index="${index}" data-dir="1" ${index===state.views.length-1?'disabled':''} aria-label="جابه‌جایی «${esc(view.name)}» به پایین">↓</button><button class="icon-btn" type="button" data-action="view-delete" data-index="${index}" aria-label="حذف نمای ${esc(view.name)}">${icon('close')}</button></div></li>`).join('');
  dialog('views-dialog').innerHTML=`<div class="dialog-header"><div><h2 id="views-title">مدیریت نماهای ذخیره‌شده</h2><p>${fa(state.views.length)} نما · ترتیب فهرست، ترتیب چیپ‌هاست</p></div><button class="icon-btn" data-action="close" aria-label="بستن مدیریت نماها">${icon('close')}</button></div><div class="dialog-body">${state.views.length?`<ul class="view-list">${rows}</ul>`:'<p class="empty" style="padding:18px">نمایی ذخیره نشده است.</p>'}<p id="views-error" class="form-error" role="alert"></p><p class="help-text">تغییر نام و ترتیب فقط روی حساب همین نشست و در Worker ذخیره می‌شود؛ فیلترها و دادهٔ سرور دست‌نخورده می‌مانند. برای اعمال سریع، مکان‌نما را در هر ردیف بگذارید و <kbd>${modKeyLabel()}</kbd>+<kbd>Enter</kbd> بزنید.</p></div><div class="dialog-footer"><button class="btn" data-action="close">بستن</button></div>`;
}
function openViewsDialog(){if(!client.authenticated)return;renderViewsDialog();dialog('views-dialog').showModal();}
async function renameView(form){if(!canEditPrefs())return;const index=Number(form.dataset.index),name=String(new FormData(form).get('name')||'').trim(),view=state.views[index],error=document.getElementById('views-error');if(!view||!error)return;if(name.length<1||name.length>32||/[\x00-\x1f]/.test(name)){error.textContent='نام نما باید 1 تا 32 نویسه و بدون نویسهٔ کنترلی باشد.';return;}if(name===view.name){error.textContent='';return;}if(state.views.some((item,i)=>i!==index&&item.name===name)){error.textContent='نام تکراری است؛ برای هر نما یک نام یکتا انتخاب کنید.';return;}error.textContent='';state.views=state.views.map((item,i)=>i===index?{...item,name}:item);render();renderViewsDialog();const ok=await persistPrefs('save',{views:JSON.stringify(state.views)});if(ok===null)return;if(dialog('views-dialog').open)renderViewsDialog();toast(ok?'نام نما ذخیره شد.':'نام نما فقط در این نشست تغییر کرد؛ ذخیره در Worker ممکن نشد.');}
async function moveView(index,dir){if(!canEditPrefs())return;const target=index+dir;if(!Number.isInteger(index)||!Number.isInteger(dir)||target<0||target>=state.views.length)return;const next=[...state.views];[next[index],next[target]]=[next[target],next[index]];state.views=next;render();renderViewsDialog();const ok=await persistPrefs('save',{views:JSON.stringify(state.views)});if(ok===null)return;if(dialog('views-dialog').open)renderViewsDialog();if(!ok)toast('ترتیب نما فقط در این نشست اعمال شد؛ ذخیره در Worker ممکن نشد.');}
function openPrefsReset(){if(!client.authenticated)return;const node=dialog('confirm-dialog');node.innerHTML=`<div class="dialog-header"><div><h2 id="confirm-title">بازگرداندن ترجیحات نمایش</h2><p>چگالی، نماها و بودجهٔ ذخیره‌شده</p></div><button class="icon-btn" data-action="close" aria-label="بستن بازگردانی ترجیحات">${icon('close')}</button></div><div class="dialog-body"><p>با این کار ترجیحات نمایش این حساب از Worker پاک می‌شود: چگالی به «عادی» برمی‌گردد و همهٔ نماها و بودجهٔ مقایسه‌ای حذف می‌شوند.</p><div class="info-box" style="margin-top:12px">هیچ دادهٔ سرور، حساب ارائه‌دهنده یا تنظیم ابری تغییر نمی‌کند.</div><p class="help-text">${state.prefsUpdatedAt?`نسخهٔ ذخیره‌شده: <bdi>${esc(prefsUpdatedLabel())}</bdi> · ${esc(state.prefsUpdatedAt)}`:'در حال حاضر ترجیح ذخیره‌شده‌ای وجود ندارد؛ این اقدام فقط همین نشست را به پیش‌فرض برمی‌گرداند.'}</p><p id="prefs-reset-error" class="form-error" role="alert"></p></div><div class="dialog-footer"><button class="btn" type="button" data-action="close">انصراف</button><button class="btn primary" type="button" data-action="prefs-reset">بازگرداندن ترجیحات</button></div>`;node.showModal();}
async function runPrefsReset(){if(!canEditPrefs())return;const ok=await persistPrefs('reset',{});if(ok===null)return;if(ok){if(dialog('confirm-dialog').open)dialog('confirm-dialog').close();toast('ترجیحات نمایش به پیش‌فرض بازگشت.');}else{const error=document.getElementById('prefs-reset-error');if(error)error.textContent='پاک‌کردن ترجیحات تأیید نشد؛ تنظیمات فعلی حفظ شد.';}}
// ---------- اقدام گروهی ----------
const BULK_ACTIONS={shutdown:{label:'خاموش‌کردن',statuses:['active']},poweron:{label:'روشن‌کردن',statuses:['off']},reboot:{label:'راه‌اندازی مجدد',statuses:['active']}};
let includedHiddenScope='';
function bulkSelection(list=filteredServers()){
  const visible=list.filter(s=>state.selectedKeys.has(s.key));
  const visibleKeys=new Set(list.map(s=>s.key));
  const hidden=state.servers.filter(s=>state.selectedKeys.has(s.key)&&!visibleKeys.has(s.key));
  const scope=JSON.stringify([state.session,state.filter,state.query,fleet.account,fleet.status,fleet.region,hidden.map(s=>s.key)]);
  if(includedHiddenScope!==scope)includedHiddenScope='';
  const includeHidden=hidden.length>0&&includedHiddenScope===scope;
  return {visible,hidden,scope,includeHidden,selected:includeHidden?[...visible,...hidden]:visible};
}
function bulkEligibility(server,verb){
  if(!server)return 'در فهرست فعلی نیست';
  if(state.blocked.has(server.key)||state.warnings.some(w=>w.providerId===server.providerId&&String(w.serverId)===server.id))return 'قفل عملیات';
  return BULK_ACTIONS[verb].statuses.includes(server.status)?'':'وضعیت نامناسب';
}
function bulkBar(list){
  const {visible,hidden,includeHidden,selected}=bulkSelection(list);
  if(!visible.length&&!hidden.length)return '';
  const admin=client.role==='admin';
  const writable=admin&&!state.mutating&&!state.busy&&!state.errors.servers&&!state.errors.warnings;
  return `<div class="bulk-bar" data-bulk-bar>
    <div class="bulk-scope"><span role="status"><strong>${fa(visible.length)} انتخاب در نتیجه‌های فعلی</strong>${hidden.length?` · <span class="muted">${fa(hidden.length)} انتخاب خارج از نتیجه‌ها</span>`:''}</span>
    ${admin&&hidden.length?`<label><input type="checkbox" data-bulk-include-hidden ${includeHidden?'checked':''} ${state.mutating?'disabled':''}> افزودن انتخاب‌های خارج از نتیجه‌ها</label>`:''}</div>
    <div class="row">${Object.entries(BULK_ACTIONS).map(([verb,spec])=>{
      const eligible=selected.filter(s=>!bulkEligibility(s,verb)).length;
      return `<button class="btn small" data-action="bulk-start" data-verb="${verb}" ${!writable||!eligible?'disabled':''}>${esc(spec.label)} · ${fa(eligible)}</button>`;
    }).join('')}<button class="btn small" data-action="clear-selection">پاک‌کردن</button></div>
  </div>`;
}
function bulkDestination(server,qualifier){
  return `<bdi>${esc(server.name)}</bdi><small><bdi>${esc(server.providerName)} / ${esc(server.providerId)} / ${esc(server.id)}</bdi>${qualifier?' · '+esc(qualifier):''}</small>`;
}
function openBulk(verb){
  if(!canMutate()||state.busy||state.errors.servers||state.errors.warnings||!Object.hasOwn(BULK_ACTIONS,verb))return;
  const {selected,hidden,includeHidden}=bulkSelection();
  const hiddenKeys=new Set(hidden.map(s=>s.key));
  const assessed=selected.map(server=>({server,reason:bulkEligibility(server,verb)}));
  const targets=assessed.filter(({reason})=>!reason).map(({server})=>server);
  const skipped=assessed.filter(({reason})=>reason);
  if(!targets.length)return;
  state.pending={kind:'bulk',verb,targets};
  const node=dialog('bulk-dialog');
  node.innerHTML=`<div class="dialog-header">
    <div><h2 id="bulk-title">${esc(BULK_ACTIONS[verb].label)} برای ${fa(targets.length)} سرور</h2><p>هر درخواست جداگانه و یکتاست؛ پذیرش، تکمیل نیست</p></div>
    <button class="icon-btn" data-action="close" aria-label="بستن اقدام گروهی">${icon('close')}</button>
  </div><div class="dialog-body">
    <ul class="bulk-list" aria-label="مقصدهای اقدام">${targets.map(s=>`<li data-bulk-target>${bulkDestination(s,hiddenKeys.has(s.key)?'خارج از نتیجه‌ها':'')}</li>`).join('')}</ul>
    ${skipped.length?`<p class="help-text">${fa(skipped.length)} انتخاب واجد شرایط ارسال نیست.</p><ul class="bulk-list" aria-label="انتخاب‌های فاقد شرایط">${skipped.map(({server,reason})=>`<li data-bulk-ineligible>${bulkDestination(server,reason)}</li>`).join('')}</ul>`:''}
    ${hidden.length&&!includeHidden?`<p class="help-text">${fa(hidden.length)} انتخاب خارج از نتیجه‌ها در این اقدام گنجانده نشده است.</p>`:''}
    <p class="help-text">اگر نتیجهٔ یکی از درخواست‌ها نامعلوم باشد، ارسال بقیه برای بررسی در دیتاسنتر متوقف می‌شود.</p>
    <p id="bulk-error" class="form-error" role="alert"></p>
  </div><div class="dialog-footer">
    <button class="btn" type="button" data-action="close">انصراف</button>
    <button class="btn primary" type="button" data-action="bulk-run">تأیید و ارسال ${fa(targets.length)} درخواست</button>
  </div>`;
  node.showModal();
}
function bulkDestinationChanged(confirmed,verb){
  const current=state.servers.find(s=>s.key===confirmed.key);
  return Boolean(bulkEligibility(current,verb))||current.name!==confirmed.name||
    current.providerName!==confirmed.providerName||current.provider!==confirmed.provider;
}
function settledActionRejection(error,id){
  if(!(error instanceof ApiError)||error.uncertain)return false;
  const data=error.data;
  return data.error===true&&data.safeToRetry===true&&data.operationId===id&&
    !data.unknown&&!data.timeout&&!data.effect&&!data.duplicate&&
    ((error.status===400&&data.operationState==='failed')||
    ([400,409].includes(error.status)&&data.operationState==='not-started'));
}
async function runBulk(){
  const pending=state.pending,node=dialog('bulk-dialog');
  if(!pending||pending.kind!=='bulk'||!node.open||!canMutate())return;
  const errorNode=el('bulk-error'),submit=node.querySelector('[data-action="bulk-run"]');
  if(!(submit instanceof HTMLButtonElement)||submit.disabled)return;
  if(state.busy){errorNode.textContent='تازه‌سازی در جریان است؛ سپس دوباره تأیید کنید.';return;}
  submit.disabled=true;
  errorNode.textContent='';
  await refresh();
  if(state.pending!==pending||!node.open||!canMutate())return;
  if(state.errors.servers||state.errors.warnings){
    errorNode.textContent='بررسی وضعیت مقصدها کامل نشد؛ دوباره تلاش کنید.';
    submit.disabled=false;
    return;
  }
  const {verb,targets}=pending;
  const changed=targets.filter(s=>bulkDestinationChanged(s,verb));
  if(changed.length){
    errorNode.textContent='وضعیت یا مشخصات این مقصدها تغییر کرده است. انتخاب را دوباره بررسی و تأیید کنید. '+changed.map(s=>s.name).join('، ');
    return;
  }
  state.pending=null;
  state.mutating=true;
  node.close();
  render();
  const stamp=state.session;
  let accepted=0,rejected=0,unknown=0;
  for(const server of targets){
    expireAtDeadline();
    if(stamp!==state.session||client.role!=='admin')return;
    if(bulkDestinationChanged(server,verb))break;
    const id=crypto.randomUUID();
    state.blocked.set(server.key,id);
    const receipt={id,providerId:server.providerId,serverId:server.id,action:verb,param:null,status:'dispatching',dispatchedAt:new Date().toISOString()};
    state.receipts.unshift(receipt);
    render();
    try{
      const data=await client.request('/api/action',{method:'POST',body:{providerId:server.providerId,serverId:server.id,action:verb},key:id});
      if(stamp!==state.session)return;
      if(matchesActionConfirmation(data,id)){
        receipt.status=data.operationState;
        if(receipt.status==='succeeded')releaseReceipt(receipt);
        accepted++;
      }else{
        receipt.status='unknown';
        unknown++;
      }
    }catch(error){
      if(stamp!==state.session)return;
      const settled=settledActionRejection(error,id);
      receipt.status=settled?'failed':'unknown';
      if(settled){
        state.blocked.delete(server.key);
        rejected++;
      }else{
        unknown++;
      }
    }
    if(unknown)break;
  }
  state.mutating=false;
  await refresh();
  if(stamp!==state.session)return;
  const remaining=targets.length-accepted-rejected-unknown;
  toast(`${fa(accepted)} درخواست پذیرفته شد · ${fa(rejected)} ردشده · ${fa(unknown)} نامعلوم · ${fa(remaining)} ارسال‌نشده.${unknown?' نتیجه نامعلوم را پیش از تکرار در دیتاسنتر بررسی کنید.':''}`);
}
dialog('bulk-dialog').addEventListener('close',()=>{
  if(!dialog('bulk-dialog').open&&state.pending?.kind==='bulk')state.pending=null;
});
document.addEventListener('click',event=>{if(!(event.target instanceof Element))return;const button=event.target.closest('button[data-action]');if(!(button instanceof HTMLButtonElement)||button.disabled)return;const d=button.dataset;switch(d.action){case 'account-security':void openAccountSecurity();break;case'navigate':navigate(d.page);break;case'login':client.authenticated?navigate('settings'):showLogin();break;case'logout':void logout();break;case'menu':dialog('menu-dialog').showModal();break;case'close':{const owner=button.closest('dialog');if(owner.id==='auth-dialog')cancelSignIn();owner.close();break;}case'theme':setTheme();break;case'refresh':void refresh();break;case'billing-refresh':void loadBilling();break;case'backup-refresh':void loadBackupHealth();break;case'operations-retry':void loadOperations();break;case'intake-close':void closeIntake(d.id);break;case'diag':void diagnose();break;case'filter':state.filter=d.filter;render();break;case'scope-all':state.filter='all';fleet.account='';fleet.region='';render();break;case'account-retry':void retryAccount(d.account);break;case'fleet-reset':resetFleetControls();render();break;case'view':state.view=d.view;render();break;case'detail':showDetail(d.key);break;case'copy-server-link':void copyServerLink();break;case'detail-tab':state.tab=d.tab;renderDetail();if(state.tab==='timeline')void loadDetailTimeline();if(state.tab==='snaps'){const srv=state.servers.find(x=>x.key===state.selected);if(srv&&!state.snaps[srv.key]?.loaded&&!state.snaps[srv.key]?.loading)void loadSnaps(srv);}{const tab=dialog('detail-dialog').querySelector(`[data-tab="${state.tab}"]`);if(tab instanceof HTMLElement)tab.focus();}break;case'refresh-timeline':void loadDetailTimeline();break;case'older-timeline':void loadDetailTimeline(true);break;case'refresh-snaps':{const srv=state.servers.find(x=>x.key===state.selected);if(srv)void loadSnaps(srv);}break;case'prepare-action':void prepareAction(d.verb,d.backup);break;case'prepare-ack':prepareAck(d.receiptKey);break;case'new-server':void newServer();break;case'export':exportCsv();break;case'receipt':void readReceipt(d.receiptKey);break;case'mark-read':void markOperationRead(d.receiptKey);break;case'warning-receipt':void inspectWarning(d.provider,d.id);break;case'save-view':openViewDialog();break;case'apply-view':applyView(Number(d.index));break;case'delete-view':void deleteView(Number(d.index));break;case'bulk-start':openBulk(d.verb);break;case'bulk-run':void runBulk();break;case'clear-selection':state.selectedKeys.clear();render();break;case'views-manage':openViewsDialog();break;case'view-move':void moveView(Number(d.index),Number(d.dir));break;case'view-delete':void deleteView(Number(d.index));break;case'view-apply':applyViewFromManager(Number(d.index));break;case'prefs-retry':void loadPrefs();break;case'prefs-reset-open':openPrefsReset();break;case'prefs-reset':void runPrefsReset();break;}});
document.addEventListener('input',event=>{const input=event.target;if(input instanceof HTMLInputElement && input.id==='create-image-search'){updateCreateImages();return;}if(!(event instanceof InputEvent&&event.isComposing))applySearch(input);});
document.addEventListener('compositionstart',event=>{
  if(event.target instanceof HTMLInputElement&&event.target.id==='fleet-search')composingFleetSearch=event.target;
});
document.addEventListener('compositionend',event=>{
  const flush=!!composingFleetSearch&&event.target===composingFleetSearch;
  if(flush)composingFleetSearch=null;
  if(!applySearch(event.target)&&flush&&state.page==='servers')render();
});
document.addEventListener('change',event=>{const input=event.target;if(!(input instanceof HTMLInputElement||input instanceof HTMLSelectElement))return;if(input instanceof HTMLInputElement&&input.hasAttribute('data-bulk-include-hidden')){includedHiddenScope=input.checked?bulkSelection().scope:'';render();return;}if(input instanceof HTMLInputElement&&typeof input.dataset.select==='string'){const key=input.dataset.select;if(key==='all'){for(const s of filteredServers()){if(input.checked)state.selectedKeys.add(s.key);else state.selectedKeys.delete(s.key);}}else if(input.checked)state.selectedKeys.add(key);else state.selectedKeys.delete(key);render();return;}if(input instanceof HTMLInputElement&&Object.hasOwn(fleetColumns,input.dataset.fleetColumn||'')){
 fleetColumns[input.dataset.fleetColumn]=input.checked;render();return;
 }if(input instanceof HTMLSelectElement&&Object.hasOwn(reviews,input.dataset.reviewFilter||'')){
 reviews[input.dataset.reviewFilter]=input.value;render();return;
 }if(input instanceof HTMLInputElement&&input.hasAttribute('data-favorites-filter')){
 fleet.favoriteOnly=input.checked;
 render();return;
 }if(input instanceof HTMLSelectElement&&Object.hasOwn(fleet,input.dataset.fleetFilter||'')){
 const key=input.dataset.fleetFilter;
 if(Object.hasOwn(scopeNames,key))scopeNames[key]=input.selectedOptions[0]?.textContent||input.value;
 fleet[key]=input.value;
 render();return;
 }if(input.id==='create-provider'){const review=document.getElementById('create-review');if(review)review.hidden=true;void loadCatalog(input.value);}else if(input.id==='compare-size')renderPlanComparison();else if(input.id==='create-region')void refreshRegionalPlans();else if(input.id==='create-size'){clearCreateConsent();updateCreateImages();}else if(input.id==='create-image'){clearCreateConsent();renderCreateReview();}else if(input.dataset.setting==='theme')setTheme();else if(input.dataset.setting==='density'&&input instanceof HTMLInputElement)setDensity(input.checked);else if(input.dataset.setting==='cards')state.view=input instanceof HTMLInputElement&&input.checked?'cards':'table';});
document.addEventListener('submit',event=>{if(!(event.target instanceof HTMLFormElement))return;event.preventDefault();const form=event.target;if(typeof form.dataset.viewForm==='string')void renameView(form);if(form.id==='view-form')void saveView(form);if(form.id==='auth-form')void login(form);if(form.id==='action-form')void submitAction(form);if(form.id==='ack-form')void submitAck(form);if(form.id==='create-form')void submitCreate(form);});
for(const id of ['auth-dialog','create-dialog','confirm-dialog'])dialog(id).addEventListener('close',()=>{if(dialog(id).open)return;if(id==='create-dialog'){dialog(id).innerHTML='';state.catalog=null;state.catalogProvider='';}if(id==='auth-dialog')dialog(id).innerHTML='';if(id==='confirm-dialog'){state.pending=null;dialog(id).replaceChildren();}});
document.addEventListener('keydown',event=>{
  // The table is the only dispatch path: each entry already encodes its chord
  // and the context it may run in, so there is no second source of truth here.
  const shortcut=SHORTCUTS.find(item=>item.matches(event)&&item.allowed(event));
  if(!shortcut)return;
  event.preventDefault();
  shortcut.run(event);
});
dialog('detail-dialog').addEventListener('close',()=>{
  if (!client.authenticated || dialog('detail-dialog').open) return;
  const key=state.selected;
  if (key && panelRoute().key===key) setPanelRoute('servers','replace');
  if (document.querySelector('dialog[open]')) return;
  const target=key&&document.querySelector(`#page-content [data-action="detail"][data-key="${CSS.escape(key)}"]`);
  const active = document.activeElement;
  if (target instanceof HTMLElement && (active === document.body || active === el('main'))) {
    target.focus({preventScroll:true});
  }
});
window.addEventListener('popstate',()=>{if(location.hash!=='#main')syncPanelRoute();});
document.addEventListener('visibilitychange',expireAtDeadline);
// Capture only the existing one-time bootstrap parameter and remove it before any API call.
const initialUrl=new URL(location.href);
const connectAccounts=initialUrl.hash.startsWith('#bootstrap=') && initialUrl.hash.endsWith('&accounts');
let bootstrap=initialUrl.hash.startsWith('#bootstrap=')
  ? initialUrl.hash.slice('#bootstrap='.length,connectAccounts?-'&accounts'.length:undefined)
  : initialUrl.searchParams.get('bootstrap');
initialUrl.searchParams.delete('bootstrap');initialUrl.searchParams.delete('key');
const entryRoute=panelRoute();
initialUrl.hash=connectAccounts ? 'settings' : entryRoute.key ? entryRoute.page+'/'+encodeURIComponent(entryRoute.key)
  : navItems.some(([id])=>initialUrl.hash==='#'+id) ? initialUrl.hash : '';
if(initialUrl.href!==location.href)history.replaceState(null,'',initialUrl.pathname+initialUrl.search+initialUrl.hash);
installPanelLocale();
setupOverview(state, async periodLimit=>{
  if(!canEditPrefs()||!validPeriodLimit(periodLimit))return;
  const saved=await persistPrefs('save',{periodLimit});
  if(saved===null)return;
  toast(saved?(periodLimit?'بودجه ذخیره شد.':'بودجهٔ ذخیره‌شده پاک شد.'):'ذخیرهٔ بودجه تأیید نشد.');
  const node=document.querySelector('[data-limit]');
  if(node instanceof HTMLInputElement&&document.activeElement===document.body)node.focus({preventScroll:true});
});
try {
  if ((localStorage.getItem('madar.appearance') || (matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'))==='dark') setTheme();
} catch {}
if(!fixture)setupInstall();
let botEntryPending=Boolean(bootstrap);
state.authBusy=botEntryPending;
render();
window.addEventListener('pagehide',()=>{
  client.reset();state.authBusy=false;botEntryPending=false;clearPrivate();render();
});
if(bootstrap){const stamp=state.session;const exchange=client.bootstrap({bootstrap});bootstrap=null;
exchange.then(meta=>{if(stamp!==state.session)return;botEntryPending=false;state.authBusy=false;state.expiresAt=meta.expiresAt||null;if(state.expiresAt!=null)expiryTimer=setTimeout(()=>{client.reset();expire();},Math.max(0,state.expiresAt-Date.now()));syncPanelRoute(false);render();if(connectAccounts)void openAccountSecurity();void refresh();}).catch(()=>{if(stamp!==state.session)return;botEntryPending=false;state.authBusy=false;client.reset();clearPrivate();render();toast('لینک اتصال تأیید نشد؛ لینک یا رمز تازه از ربات بگیرید.');});}

document.addEventListener('input',async event=>{
  const input=event.target;
  if(!(input instanceof HTMLInputElement)||input.id!=='create-ssh-key')return;
  const output=document.getElementById('ssh-fingerprint');
  if(!output)return;
  output.textContent='';
  const value=input.value.trim();
  if(!value)return;
  const digest=await sshFingerprint(value).catch(()=>null);
  if(output.isConnected&&input.value.trim()===value)output.textContent=digest||'کلید نامعتبر است';
});

function keyPanel(){
  return `<section class="panel settings-panel"><h2>کلیدهای عمومی SSH</h2>
    <p class="help-text">حداکثر 20 کلید برای استفاده در فرم ساخت. برای تغییر نام، همان کلید را با نام تازه ذخیره کنید. کلید خصوصی وارد نکنید. حذف از این فهرست، دسترسی سرور را تغییر نمی‌دهد.</p>
    <ul class="workspace-list">${workspace.keys.map(k=>`<li class="workspace-item"><span>${esc(k.name)} <bdi dir="ltr" style="overflow-wrap:anywhere">${esc(k.fingerprint)}</bdi></span><span class="button-row" style="display:flex;gap:6px;flex-wrap:wrap"><button class="btn small" type="button" data-workspace-action="key-edit" data-id="${esc(k.id)}">ویرایش نام</button><button class="btn small" type="button" data-workspace-action="key-export" data-id="${esc(k.id)}">دریافت کلید عمومی</button><button class="btn small" type="button" data-workspace-action="key-remove" data-id="${esc(k.id)}">حذف از فهرست</button></span></li>`).join('')}</ul>
    <form data-workspace-form="save-key" class="workspace-form"><label>نام کلید<input name="keyLabel" class="field" required maxlength="40"></label>
    <label>کلید عمومی<input name="publicKey" class="field" dir="ltr" autocomplete="off" required maxlength="1024" placeholder="ssh-ed25519 …"></label>
    <button type="submit" class="btn small">ذخیرهٔ کلید عمومی</button></form></section>`;
}
document.addEventListener('change',event=>{
  const select=event.target;
  if(!(select instanceof HTMLSelectElement)||select.id!=='saved-ssh')return;
  const input=document.getElementById('create-ssh-key');
  if(input instanceof HTMLInputElement){
    input.value=workspace.keys.find(k=>k.id===select.value)?.publicKey||'';
    input.dispatchEvent(new Event('input',{bubbles:true}));
  }
});
initObservationPanel();
initResourcePanel();
initRulePanel();
initRecoveryCheck();
