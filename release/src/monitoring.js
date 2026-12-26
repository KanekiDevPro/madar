import { runScheduledSignals } from './scheduled-signals.js';
import { recentObservation } from './account-reports.js';
import { monitorSummary } from './telegram-reports.js';
import { readAdapterFor } from './provider-read.js';
import { sha256Hex } from './security.js';

const ERR_STREAK_ALERT = 3;      // هشدار بعد از ۳ دوره متوالی خطای API یک دیتاسنتر
const AUTH_REMINDER_MS = 6 * 3600000;
const CONNECTION_REMINDER_MS = 24 * 3600000;
const FLAP_WINDOW_MS = 30 * 60 * 1000;  // پنجره ناپایداری سرور
const FLAP_N = 3;                // تعداد تغییر وضعیت در پنجره برای تشخیص flap
const FLAP_MUTE_MS = 60 * 60 * 1000;    // سکوت هشدار بعد از flap

const MON_OUTBOX_MAX = 20;

function formatDuration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '';
  const m = Math.round(ms / 60000);
  if (m < 60) return `${m} دقیقه`;
  const h = Math.floor(m / 60);
  return `${h} ساعت و ${m % 60} دقیقه`;
}

// The scheduler supplies a fresh deadline with each call. Only shared services
// are captured here. Per-user state and the delivery queue stay local to a tick.
export function createMonitoring({
  getAdminIds, getProviders, hasTime, getKv, safeKvGet, safeKvPut, noteError,
  readQuietHours, duringQuietHours, sendTelegramMessage, escapeHtml,
  readAccountReports, recordAccountObservation, controlCall, mapLimit,
  listServersForStatus, awsNormalize, normalizeServer, getLinodeAccountTransfer,
  getDigitalOceanTraffic, getLinodeTraffic, formatServerForWeb, linodeTypePrice, linodeRegionPrices,
  awsKeys, refreshAwsAccount, saveAwsBill, normalizeBillingSnapshot, apiRequest, BILLING_CURRENCY
}) {
  // ---------- مانیتورینگ دوره‌ای (cron) ----------
  async function loadMonState(userId, env) {
    const base = { servers: {}, traffic: {}, bal: {}, debt: {}, budget: {}, budgetEarly: {}, accountSeen: {}, auth: {}, skip: {}, awsBill: {}, errStreak: {}, errAlertAt: {} };
    const raw = await safeKvGet(`mon_state_${userId}`, env);
    if (!raw) return base;
    try {
      const s = JSON.parse(raw);
      if (s && typeof s === 'object') { for (const k of Object.keys(base)) if (!s[k] || typeof s[k] !== 'object') s[k] = {}; return s; }
    } catch (e) { await noteError(userId, 'monitor:state', e, env); }
    return base;
  }

  async function runAccountReports(env){
    if(!env.BOT_TOKEN)return;
    for(const userId of getAdminIds(env)){
      if(!hasTime(env,5000))break;
      if(duringQuietHours(await readQuietHours(userId,env)))continue;
      const accounts=await readAccountReports(userId,await getProviders(userId,env),env);
      const monitor=await loadMonState(userId,env);
      const rows=[];
      const reserved=[];
      for(const account of accounts||[]){
        if(rows.length>=8||!['daily','weekly'].includes(account.frequency))continue;
        const latest=recentObservation(account.points,account.frequency);
        if(!latest)continue;
        const scope={op:'account-report',account:account.id,frequency:account.frequency};
        const claimed=await controlCall(env,userId,'auth',{...scope,action:'reserve'});
        if(!claimed.ok)continue;
        reserved.push({...scope,period:claimed.period});
        const values=[];
        if(latest.cost)values.push(latest.cost.value.toFixed(2)+' '+latest.cost.currency+(latest.cost.partial?' (ناقص)':''));
        if(latest.transfer)values.push(latest.transfer.used.toFixed(2)+' GiB'+
          (latest.transfer.source==='sampled-egress'?' (خروجی مشاهده‌شدهٔ نمونه)':''));
        rows.push('• '+escapeHtml(String(account.name).slice(0,60))+' · '+values.join(' · ')+' · '+latest.day+'\n'+monitorSummary(monitor,account.id));
      }
      if(!rows.length)continue;
      let status='unknown';
      try{if(await sendTelegramMessage(userId,'<b>خلاصهٔ حساب‌های مدار</b>\n\n'+rows.join('\n'),env))status='sent';}
      finally{await mapLimit(reserved,3,entry=>controlCall(env,userId,'auth',{...entry,action:'delivery',status}));}
    }
  }

  async function runMonitoring(env) {
    for (const userId of getAdminIds(env)) {
      if (!hasTime(env, 20000)) break;
      try { await runMonitoringForUser(userId, env); }
      catch (e) { console.error(`Monitoring error for ${userId}:`, (e?.message || '').substring(0, 200)); }
    }
  }

  async function runMonitoringForUser(userId, env) {
    if (!getKv(env) || !env.BOT_TOKEN) return;
    if ((await safeKvGet(`mon_enabled_${userId}`, env)) === '0') return;
    const providers = await getProviders(userId, env);
    if (!providers.length) return;

    const state = await loadMonState(userId, env);
    const nowIso = new Date().toISOString();
    const month = nowIso.slice(0, 7), day = nowIso.slice(0, 10);
    const budgetUsd = Number(await safeKvGet(`budget_${userId}`, env)) || 0;
    const reports=await readAccountReports(userId,providers,env);
    const silentAccounts=new Set((reports||[]).filter(report=>report.routine===false).map(report=>report.id));
    const selected=(await controlCall(env,userId,'auth',{op:'server-meta',action:'subscriptions'})).items||[];
    const inventory=new Map(selected.filter(item=>item.due).map(item=>[item.account+':'+item.serverId,null]));
    let currentAccount='';
    let changed = false;
    // Telegram is best-effort here: a failed send must never abort the run
    // before mon_state is saved, otherwise every alert of the tick is replayed
    // next time and monitoring wedges. Failed alerts wait in a capped outbox.
    if (!Array.isArray(state.outbox)) state.outbox = [];
    const quietActive=duringQuietHours(await readQuietHours(userId,env));
    let telegramDown = false;
    const notify = async (t, routine=false) => {
      if(routine&&silentAccounts.has(currentAccount))return true;
      if(routine&&quietActive){
        if(!Array.isArray(state.quietOutbox))state.quietOutbox=[];
        if(!state.quietOutbox.includes(t)){
          state.quietOutbox.push(t);
          if(state.quietOutbox.length>MON_OUTBOX_MAX){
            state.quietOutbox.shift();
            state.quietDropped=(Number(state.quietDropped)||0)+1;
          }
        }
        changed=true;
        return true;
      }
      if (!telegramDown) {
        try { await sendTelegramMessage(userId, t, env); return true; }
        catch (e) { telegramDown = true; await noteError(userId, 'monitor:notify', e, env); }
      }
      state.outbox.push(t);
      if (state.outbox.length > MON_OUTBOX_MAX) state.outbox.splice(0, state.outbox.length - MON_OUTBOX_MAX);
      changed = true;
      return false;
    };
    const notifyBudget=async (key,usage,label)=>{
      if(budgetUsd<=0||!Number.isFinite(usage)||state.budget[key]===month)return;
      const exceeded=usage>=budgetUsd;
      if(!exceeded&&(usage<budgetUsd*0.8||state.budgetEarly[key]===month))return;
      const alerts=exceeded?state.budget:state.budgetEarly;
      const title=exceeded?'عبور از بودجه ماهانه':'نزدیک سقف بودجه ماهانه';
      alerts[key]=month;
      changed=true;
      await notify(`💵 <b>${title}</b>\n\n🌐 حساب: ${label}\n📊 مصرف ماه جاری: <b>$${usage.toFixed(2)}</b> (بودجه: $${budgetUsd})`,!exceeded);
    };
    if (state.outbox.length) {
      const pending = state.outbox.splice(0); changed = true;
      for (const t of pending) await notify(t);
    }
    if(!quietActive&&Array.isArray(state.quietOutbox)&&state.quietOutbox.length){
      const title='🔔 <b>خلاصهٔ اعلان‌ها پس از ساعات سکوت</b>';
      const more=state.quietDropped?`\n${Number(state.quietDropped)} اعلان قدیمی‌تر خارج از ظرفیت نگه‌داری بود.`:'';
      let digest=title+more;
      for(const notice of state.quietOutbox){
        if(typeof notice!=='string')continue;
        if(digest.length+notice.length>3500){
          await notify(digest);
          digest=title;
        }
        digest+='\n\n'+notice;
      }
      if(digest!==title)await notify(digest);
      delete state.quietOutbox;
      delete state.quietDropped;
      changed=true;
    }

    // AWS billing is account-level: several AWS datacenters (one per region)
    // can share one key pair, so Cost Explorer runs once per account per hour.
    const awsAccount = {};
    for (const p of providers) if (p.type === 'aws') awsAccount[p.id] = 'aws:' + (await sha256Hex(awsKeys(env, p).id || p.id)).slice(0, 16);

    // پاکسازی رکوردهای پرووایدرهای حذف‌شده
    const providerIds = new Set(providers.map(p => p.id));
    const liveKeys = new Set([...providerIds, ...Object.values(awsAccount)]);
    for (const bucket of ['skip', 'bal', 'debt', 'budget', 'budgetEarly', 'accountSeen', 'auth', 'traffic', 'awsBill', 'errStreak', 'errAlertAt']) {
      for (const k of Object.keys(state[bucket])) if (!liveKeys.has(k)) { delete state[bucket][k]; changed = true; }
    }
    for (const k of Object.keys(state.servers)) if (!providerIds.has(k.split('|')[0])) { delete state.servers[k]; changed = true; }
    // مایگریشن یک‌باره: sidهای قدیمی AWS بدون ریجن، بی‌صدا بازسازی می‌شوند (بدون هشدار اشتباه)
    if (!state.awsSidV2) {
      state.awsSidV2 = true; changed = true;
      for (const k of Object.keys(state.servers)) {
        const seg = k.split('|');
        if (seg.length === 2 && providers.some(pp => pp.type === 'aws' && pp.id === seg[0])) delete state.servers[k];
      }
    }

    try {
    for (const p of providers) {
      if (!hasTime(env, 15000)) break;
      if (p.tokenError || p.awsInvalid) continue;
      currentAccount=p.id;
      const isDO = p.type === 'do';
      const dcLabel = `${escapeHtml(p.name)} (${p.type.toUpperCase()})`;
      const res = await listServersForStatus(p, env);
      if (res.error) {
        const now=Date.now();
        if (res.status===401||res.status===403) {
          const last=state.auth[p.id];
          // Older monitoring state used a boolean for an already reported outage.
          if (last===true) { state.auth[p.id]=now; changed=true; }
          else if (!last||now-last>=AUTH_REMINDER_MS) {
            state.auth[p.id]=now; changed=true;
            await notify(`🔑 <b>توکن دیتاسنتر کار نمی‌کند!</b>\n\n🌐 دیتاسنتر: ${dcLabel}\nخطا: ${res.status}\n\nمانیتورینگ این دیتاسنتر تا رفع مشکل متوقف است. اعتبار را در «⚙️ تنظیمات → مدیریت دیتاسنترها» بررسی کنید.`);
          }
          if(state.errStreak[p.id]){
            if(state.errStreak[p.id]>=ERR_STREAK_ALERT&&!state.errAlertAt[p.id])state.errAlertAt[p.id]=now;
            delete state.errStreak[p.id]; changed=true;
          }
          continue;
        }
        const streak = (state.errStreak[p.id] || 0) + 1;
        if (state.errStreak[p.id] !== streak) { state.errStreak[p.id] = streak; changed = true; }
        const last=state.errAlertAt[p.id];
        if(!last&&streak>ERR_STREAK_ALERT)state.errAlertAt[p.id]=now;
        if(streak>=ERR_STREAK_ALERT&&(!last?streak===ERR_STREAK_ALERT:now-last>=CONNECTION_REMINDER_MS)){
          state.errAlertAt[p.id]=now; changed=true;
          await notify(`🔌 <b>خطای مکرر API دیتاسنتر!</b>

🌐 دیتاسنتر: ${dcLabel}
${streak} دوره متوالی بدون پاسخ معتبر.

اگر ادامه داشت، اعتبار و وضعیت سرویس را بررسی کنید؛ با وصل شدن، پیام بازیابی می‌آید.`);
        }
        continue;
      }
      if(Date.now()-(Number(state.accountSeen[p.id])||0)>=15*60*1000){
        state.accountSeen[p.id]=Date.now();
        changed=true;
      }
      if (state.errStreak[p.id]||state.errAlertAt[p.id]) {
        const hadAlert=state.errAlertAt[p.id]||state.errStreak[p.id]>=ERR_STREAK_ALERT;
        delete state.errStreak[p.id]; delete state.errAlertAt[p.id]; changed=true;
        if (hadAlert) await notify(`✅ API دیتاسنتر ${dcLabel} دوباره پاسخ می‌دهد.`);
      }
      if (state.auth[p.id]) { delete state.auth[p.id]; changed = true; await notify(`✅ اعتبار دیتاسنتر ${dcLabel} دوباره کار می‌کند.`); }
      let list = isDO ? (res.droplets || []) : p.type === 'aws' ? (res.list || []) : (res.data || []);
      // اسکوپ مانیتورینگ AWS = دیتاسنتر+ریجن (سوییچ ریجن هشدار حذف اشتباه ندهد)
      const scopePrefix = p.type === 'aws' ? `${p.id}|${p.region}|` : `${p.id}|`;
      // لیست خالیِ مشکوک (قبلاً سرور دیده شده) یک بار راستی‌آزمایی می‌شود
      if (p.type === 'aws' && list.length === 0 && hasTime(env, 8000)) {
        const trackedN = Object.keys(state.servers).filter(k => k.startsWith(scopePrefix)).length;
        if (trackedN > 0) {
          const reList = await listServersForStatus(p, env);
          if (!reList.error && (reList.list || []).length > 0) {
            console.error(`AWS empty-list anomaly recovered: dc=${p.id} region=${p.region}`);
            list = reList.list;
          }
        }
      }

      // Incomplete inventory is never authoritative (Phase 4 §3): skip the
      // disappearance sweep, keep last-known-good state, and log telemetry so
      // the gap is visible. A later complete scan clears the skip flag.
      if (res.incomplete && !state.skip[p.id]) {
        console.error(`Monitoring incomplete inventory: user=${userId} dc=${p.id} type=${p.type} reason=${res.malformed ? 'malformed' : res.budget ? 'budget' : res.truncated ? 'truncated-at-bound' : res.pageError === true ? 'error' : 'page-' + res.pageError}`);
      }
      // A complete multi-page scan IS authoritative (pagination now follows all
      // pages); only truncated/incomplete inventories skip reconciliation.
      const tooMany = !!res.truncated || !!res.incomplete;
      if (tooMany && !state.skip[p.id]) { state.skip[p.id] = true; changed = true; }
      else if (!tooMany && state.skip[p.id]) { delete state.skip[p.id]; changed = true; }

      const seen = new Set();
      for (const raw of list) {
        const norm = p.type === 'aws' ? awsNormalize(raw, p.region) : normalizeServer(raw, p.type);
        const sid = p.type === 'aws' ? `${p.id}|${p.region}|${norm.id}` : `${p.id}|${norm.id}`;
        seen.add(sid);
        if(!tooMany&&inventory.has(p.id+':'+norm.id)&&!/^(terminated|shutting-down)$/.test(norm.rawState||''))inventory.set(p.id+':'+norm.id,{p,norm});
        const up = norm.status !== 'off'; // انتقالی‌ها هشدار خاموشی نمی‌گیرند (در خلاصه جدا شمرده می‌شوند)
        const prev = state.servers[sid];
        if (prev && prev.up !== up) {
          const quiet = await safeKvGet(`mon_quiet_${userId}_${p.id}_${norm.id}`, env);
          const nowMs = Date.now();
          const flaps = Array.isArray(prev.flaps) ? prev.flaps.filter(t => Number.isFinite(t) && nowMs - t < FLAP_WINDOW_MS) : [];
          flaps.push(nowMs);
          const muted = Number.isFinite(prev.mutedUntil) && nowMs < prev.mutedUntil;
          const flapping = !muted && flaps.length >= FLAP_N;
          prev.flaps = flaps;
          if (flapping) prev.mutedUntil = nowMs + FLAP_MUTE_MS;
          if (!quiet && !muted && flapping) await notify(`📳 <b>سرور ناپایدار است!</b>

🖥 سرور: <b>${escapeHtml(norm.name)}</b>
🌐 دیتاسنتر: ${dcLabel}
${flaps.length} تغییر وضعیت در ۳۰ دقیقه اخیر.

هشدارهای این سرور ۱ ساعت متوقف شد.`);
          // AWS terminal states are reported as terminated, never as "turned
          // off": terminated/shutting-down instances will never come back.
          const isAwsTerminal = p.type === 'aws' && /^(terminated|shutting-down)$/i.test(String(norm.rawState || ''));
          if (!quiet && !muted && !flapping) {
            if (isAwsTerminal) await notify(`🗑 <b>سرور Terminate شد</b>

🖥 سرور: <b>${escapeHtml(norm.name)}</b>
🌐 دیتاسنتر: ${dcLabel}
🆔 ID: <code>${escapeHtml(norm.id)}</code>`);
            else if (!up) await notify(`🔴 <b>سرور خاموش شد!</b>\n\n🖥 سرور: <b>${escapeHtml(norm.name)}</b>\n🌐 دیتاسنتر: ${dcLabel}\n🆔 ID: <code>${escapeHtml(norm.id)}</code>${norm.ip ? `\n🌐 IP: <code>${escapeHtml(norm.ip)}</code>` : ''}`,true);
            else await notify(`🟢 <b>سرور دوباره روشن شد</b>\n\n🖥 سرور: <b>${escapeHtml(norm.name)}</b>\n🌐 دیتاسنتر: ${dcLabel}${prev.since ? `\n⏱ مدت خاموشی: ~${formatDuration(Date.now() - prev.since)}` : ''}`,true);
          }
        }
        if (!prev || prev.up !== up || prev.name !== norm.name) {
          state.servers[sid] = { up, name: norm.name, since: (!prev || prev.up !== up) ? Date.now() : prev.since };
          if (prev && prev.flaps) state.servers[sid].flaps = prev.flaps;
          if (prev && Number.isFinite(prev.mutedUntil)) state.servers[sid].mutedUntil = prev.mutedUntil;
          changed = true;
        }
        if (state.servers[sid] && state.servers[sid].misses) { delete state.servers[sid].misses; changed = true; }
      }

      // سرورهایی که از لیست حذف شده‌اند
      if (!state.skip[p.id]) {
        for (const sid of Object.keys(state.servers)) {
          if (!sid.startsWith(scopePrefix) || seen.has(sid)) continue;
          const rec = state.servers[sid];
          // Require TWO consecutive absent ticks before a removal alert: a fresh
          // droplet/instance can be momentarily invisible during eventual
          // consistency right after create, and an empty/error-thinned list must
          // never produce a "server was deleted" error for a running server.
          if (!rec.misses) { rec.misses = 1; changed = true; continue; }
          const serverId = (p.type === 'aws' ? sid.split('|')[2] : sid.split('|')[1]) || '?';
          const quiet = await safeKvGet(`mon_quiet_${userId}_${p.id}_${serverId}`, env);
          if (!quiet) await notify(`⚠️ <b>سرور از لیست حذف شد</b> (خارج از ربات)\n\n🖥 سرور: <b>${escapeHtml(rec.name)}</b>\n🌐 دیتاسنتر: ${dcLabel}\n🆔 ID: <code>${escapeHtml(serverId)}</code>\n\nاگر خودتان حذف نکرده‌اید، حساب را بررسی کنید.`);
          delete state.servers[sid];
          changed = true;
        }
      }

      // ترافیک: استخر کل حساب Linode (یک درخواست به‌جای یکی برای هر سرور)؛ هشدار یک بار در ماه
      if (p.type === 'linode' && hasTime(env, 8000)) {
        const tr = await getLinodeAccountTransfer(p, env);
        if(tr)await recordAccountObservation(userId,p.id,{transferUsedGb:tr.usedGb,transferQuotaGb:tr.quotaGb},env);
        if (tr && tr.quotaGb > 0 && (tr.usedGb / tr.quotaGb) >= 0.9 && state.traffic[p.id] !== month) {
          state.traffic[p.id] = month; changed = true;
          await notify(`⚠️ <b>ترافیک حساب نزدیک سقف!</b>\n\n🌐 دیتاسنتر: ${dcLabel}\n📶 مصرف استخر: <b>${tr.usedGb} GB</b> از <b>${tr.quotaGb} GB</b> (${((tr.usedGb / tr.quotaGb) * 100).toFixed(1)}%)\n\nبعد از عبور از سقف، ترافیک مازاد فاکتور می‌شود.`);
        }
      }

      // AWS billing: حداکثر ساعتی یک بار برای هر کاربر (داده سطح حساب است؛
      // هر query از Cost Explorer هزینه دارد ($0.01 برای primary view) ولی بودجه cron رعایت می‌شود.
      // FIX(billing): daily → hourly so the panel's «بروزرسانی» age stays ≤ 1h.)
      const hourTag = day + 'T' + String(new Date().getUTCHours()).padStart(2, '0');
      const acct = awsAccount[p.id];
      if (p.type === 'aws' && !p.awsInvalid && !p.tokenError && state.awsBill[acct] !== hourTag && hasTime(env, 25000)) {
        try {
          const billCache = await refreshAwsAccount(userId,p,env);
          if (billCache.ok || billCache.mtdUnblended != null || (billCache.freeTop && billCache.freeTop.length)) {
            // Every datacenter of the same account shows the same account bill.
            for (const q of providers) if (awsAccount[q.id] === acct) await saveAwsBill(userId, q, billCache, env);
          }
          state.awsBill[acct] = hourTag; changed = true;
          if (billCache.ok && !billCache.error) {
            const over = (billCache.freeTop || []).filter(x => x.pctForecast >= 0.8).slice(0, 5);
            if (over.length) {
              let warnFt = `🎁 <b>مصرف Free Tier نزدیک سقف!</b> (سطح حساب)`;
              for (const o of over) warnFt += `
• ${escapeHtml(o.service)} — ${Math.round(o.pctForecast * 100)}% پیش‌بینی (${o.forecast}/${o.limit} ${escapeHtml(o.unit)})`;
              await notify(warnFt);
            }
            await notifyBudget(acct,billCache.mtdUnblended,dcLabel);
            const observation=normalizeBillingSnapshot('aws',{cache:billCache},{nowISO:nowIso});
            if(!observation.error)for(const alias of providers.filter(q=>awsAccount[q.id]===acct)){
              await recordAccountObservation(userId,alias.id,{...observation,at:Date.parse(observation.freshness.fetchedAt||nowIso)},env);
            }
          }
        } catch (e) { console.error(`AWS billing cron error:`, (e?.message || '').substring(0, 120)); }
      }
      // مالی: روزی یک بار — بدهی روی تغییر وضعیت و اعلان هر آستانهٔ بودجه یک بار در ماه
      if ((p.type === 'do' || p.type === 'linode') && state.bal[p.id] !== day && hasTime(env, 8000)) {
        const bres = await readAdapterFor(p.type).balance({ request: path => apiRequest(p, path, 'GET', null, env) });
        if (!bres.error) {
          const owed = bres.owed;        // مثبت = بدهی
          const mtd = bres.mtd; // مصرف ماه
          if (Number.isFinite(owed)) {
            const inDebt = owed > 0.005;
            if (inDebt && !state.debt[p.id]) {
              state.debt[p.id] = true; changed = true;
              await notify(`🔴 <b>بدهی پرداخت‌نشده!</b>\n\n🌐 دیتاسنتر: ${dcLabel}\n💳 مبلغ: <b>$${owed.toFixed(2)}</b>\n\nاگر پرداخت انجام نشود، سرویس‌ها ممکن است تعلیق شوند.`);
            } else if (!inDebt && state.debt[p.id]) {
              delete state.debt[p.id]; changed = true;
              await notify(`✅ بدهی دیتاسنتر ${dcLabel} تسویه شد.`);
            }
          }
          await notifyBudget(p.id,mtd,dcLabel);
          await recordAccountObservation(userId,p.id,{
            mtdUsage:mtd,currency:BILLING_CURRENCY,periodKind:isDO?'calendar-month':'provider-current',periodStart:isDO?month+'-01':null
          },env);
          state.bal[p.id] = day; changed = true;
        }
      }
    }
    if(hasTime(env,8000))await runScheduledSignals(userId,env,inventory,providers,quietActive,selected,{
      hasTime, controlCall, getDigitalOceanTraffic, getLinodeTraffic, formatServerForWeb,
      linodeTypePrice, linodeRegionPrices, apiRequest, sendTelegramMessage, escapeHtml, noteError
    });
    } finally {
      delete state.awsBillDay;
      if (changed) await safeKvPut(`mon_state_${userId}`, JSON.stringify(state), env);
    }
  }

  return { loadMonState, runMonitoring, runMonitoringForUser, runAccountReports };
}
