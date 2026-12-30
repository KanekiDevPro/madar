export function createAwsCosts({ fetchTimeoutMs, awsKeys, awsSignService, asBillNum, round2 }){
// ===== aws-billing.js =====
// =====================================================================================
// AWS billing adapter — Cost Explorer + Free Tier, zero-dependency, Workers-compatible.
// Uses the generic SigV4 signer from aws.js (JSON protocol). No secrets logged/stored.
// Cost note: each GetCostAndUsage call bills ~$0.01 → refresh at most daily + on demand.
// =====================================================================================


const CE = { service: 'ce', region: 'us-east-1', json: '1.1', target: 'AWSInsightsIndexService' };
const FT = { service: 'freetier', region: 'us-east-1', json: '1.0', target: 'AWSFreeTierService' };

function timeoutMs(env, def = 12000) {
  // Billing transport shares the centralized clamp (no forced floor).
  return fetchTimeoutMs(env, def);
}
function billRemainingMs(env) { return env && env.__deadline ? env.__deadline - Date.now() : 1e9; }

// ---------- UTC date helpers (no regex) ----------
function pad2(n) { return String(n).padStart(2, '0'); }
function utcDayISO(d) {
  const x = d || new Date();
  return `${x.getUTCFullYear()}-${pad2(x.getUTCMonth() + 1)}-${pad2(x.getUTCDate())}`;
}
function monthStartISO(d) {
  const x = d || new Date();
  return `${x.getUTCFullYear()}-${pad2(x.getUTCMonth() + 1)}-01`;
}
function addDaysISO(iso, days) {
  const x = new Date(`${iso}T00:00:00Z`);
  return utcDayISO(new Date(x.getTime() + days * 86400000));
}
// Strict YYYY-MM-DD validation without regex.
function isValidDateISO(s) {
  const parts = String(s || '').split('-');
  if (parts.length !== 3) return false;
  const [ys, ms, ds] = parts;
  if (ys.length !== 4 || ms.length !== 2 || ds.length !== 2) return false;
  const ok = (v) => v.length && [...v].every(c => c >= '0' && c <= '9');
  if (!ok(ys) || !ok(ms) || !ok(ds)) return false;
  const y = Number(ys), m = Number(ms), d = Number(ds);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}
function daysUntil(expiryISO, nowISO) {
  const end = new Date(`${expiryISO}T00:00:00Z`).getTime();
  const now = new Date(`${nowISO || utcDayISO()}T00:00:00Z`).getTime();
  return Math.ceil((end - now) / 86400000);
}

// ---------- JSON transport ----------
function jsonErrorCode(body) {
  const t = body && (body.__type || body.code) ? String(body.__type || body.code) : '';
  return t.includes('#') ? t.split('#').pop() : (t || '');
}
async function awsJson(env, spec, targetAction, body, provider) {
  if (provider && provider.awsCredError) return { error: true, status: 0, credError: true, message: '❌ کلیدهای AWS این دیتاسنتر قابل رمزگشایی نیستند؛ کلیدها را دوباره ثبت کنید.' };
  const keys = awsKeys(env, provider);
  if (!keys.id || !keys.secret) return { error: true, status: 0, message: '❌ اعتبار AWS تنظیم نشده است؛ کلیدهای دسترسی را از «مدیریت دیتاسنترها» ثبت کنید.' };
  if (billRemainingMs(env) < 800) return { error: true, timeout: true, message: '⏳ زمان عملیات تمام شد.' };
  let signed;
  try {
    signed = await awsSignService({
      service: spec.service, region: spec.region, host: spec.host || undefined, method: 'POST', path: '/', query: '',
      payload: JSON.stringify(body), accessKeyId: keys.id, secretAccessKey: keys.secret,
      sessionToken: keys.session || undefined
    });
  } catch (e) {
    return { error: true, status: 0, message: '❌ خطا در امضای درخواست ' };
  }
  try {
    const res = await fetch(signed.url, {
      redirect: 'manual', method: 'POST',
      headers: {
        ...signed.headers,
        'Content-Type': `application/x-amz-json-${spec.json}`,
        'X-Amz-Target': `${spec.target}.${targetAction}`
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs(env))
    });
    const text = await res.text();
    let parsed = null;
    try { parsed = text.trim() ? JSON.parse(text) : null; } catch { parsed = null; }
    if (!res.ok) {
      const code = jsonErrorCode(parsed) || `HTTP_${res.status}`;
      const msg = parsed && parsed.message ? String(parsed.message).substring(0, 200).replace(/[<>&]/g, '') : '';
      if (res.status === 429) return { error: true, rateLimit: true, status: 429, code, message: '⚠️ لیمیت درخواست AWS پر شده؛ کمی بعد تلاش کنید.' };
      console.error(`AWS JSON error: svc=${spec.service} op=${targetAction} status=${res.status} code=${code}`);
      return { error: true, status: res.status, code, message: msg ? `❌ خطای AWS (${code}):${msg}` : `❌ خطای AWS (${code})` };
    }
    return { ok: true, status: res.status, data: parsed };
  } catch (e) {
    const msg = String((e && e.message) || e);
    console.error(`AWS JSON network error: svc=${spec.service} op=${targetAction} err=${msg.substring(0, 120)}`);
    return { error: true, timeout: /timeout|abort/i.test(msg), message: `❌ خطای شبکه: ${msg.substring(0, 150).replace(/[<>&]/g, '')}` };
  }
}

// ---------- Cost Explorer: month-to-date spend ----------
function parseMonthTotals(data) {
  const t = data?.ResultsByTime?.[0]?.Total || {};
  const num = (v) => { const n = Number(v?.Amount); return Number.isFinite(n) ? n : null; };
  return {
    unblended: num(t.UnblendedCost),
    amortized: num(t.AmortizedCost),
    unit: t.UnblendedCost?.Unit || t.AmortizedCost?.Unit || null,
    estimated: data?.ResultsByTime?.some(t=>t.Estimated===true)===true
  };
}
/** @returns {Promise<{ok?:boolean,error?:boolean,status?:number,timeout?:boolean,rateLimit?:boolean,code?:string,message?:string,periodStart?:string,periodEnd?:string,unblended?:number,amortized?:number,unit?:string,estimated?:boolean}>} */
async function fetchMonthSpend(env, todayISO, provider) {
  const today = todayISO || utcDayISO();
  const body = {
    TimePeriod: { Start: today.slice(0,7)+'-01', End: addDaysISO(today, 1) },
    Granularity: 'MONTHLY',
    Metrics: ['UnblendedCost', 'AmortizedCost']
  };
  const r = await awsJson(env, CE, 'GetCostAndUsage', body, provider);
  if (r.error) return r;
  const t = parseMonthTotals(r.data);
  return { ok: true, ...t, periodStart: today.slice(0,7)+'-01', periodEnd: today };
}

// ---------- Cost Explorer: credit consumption over a window (RECORD_TYPE=Credit) ----------
function parseCreditTotal(data) {
  let sum = 0, found = false, unit = 'USD';
  for (const rb of data?.ResultsByTime || []) {
    const v = rb?.Total?.UnblendedCost || rb?.Total?.AmortizedCost;
    const n = Number(v?.Amount);
    if (Number.isFinite(n)) { sum += n; found = true; unit = v.Unit || unit; }
  }
  if (!found) return { used: 0, unit };
  return { used: Math.max(0, Math.round(-sum * 100) / 100), unit };
}
async function fetchCreditUsed(env, startISO, endISO, provider) {
  const body = {
    TimePeriod: { Start: startISO, End: endISO },
    Granularity: 'MONTHLY',
    Filter: { Dimensions: { Key: 'RECORD_TYPE', Values: ['Credit'] } },
    Metrics: ['UnblendedCost']
  };
  const r = await awsJson(env, CE, 'GetCostAndUsage', body, provider);
  if (r.error) return r;
  return { ok: true, ...parseCreditTotal(r.data) };
}

// ---------- Free Tier usage ----------
function summarizeFreeTier(usages, topN = 5) {
  const rows = (usages || [])
    .filter(u => u && Number(u.limit) > 0)
    .map(u => {
      const limit = Number(u.limit);
      const actual = Number(u.actualUsageAmount) || 0;
      const forecast = Number(u.forecastedUsageAmount) || 0;
      return {
        service: String(u.service || '?'),
        operation: String(u.operation || ''),
        unit: String(u.unit || ''),
        desc: String(u.description || ''),
        actual, forecast, limit,
        pctActual: actual / limit,
        pctForecast: forecast / limit
      };
    })
    .sort((a, b) => b.pctForecast - a.pctForecast);
  return { top: rows.slice(0, topN), count: rows.length };
}
async function fetchFreeTier(env, provider) {
  const all = [];
  let token = null;
  for (let page = 0; page < 3; page++) {
    if (billRemainingMs(env) < 5000) break;
    const body = { maxResults: 100, ...(token ? { nextToken: token } : {}) };
    const r = await awsJson(env, FT, 'GetFreeTierUsage', body, provider);
    if (r.error) return r;
    all.push(...(r.data?.freeTierUsages || []));
    token = r.data?.nextToken || null;
    if (!token) break;
  }
  return { ok: true, usages: all };
}

// ---------- Combined refresh (deadline-aware, partial results allowed) ----------
const BILL_DENIED = new Set(['AccessDeniedException', 'UnauthorizedException', 'AccessDenied', 'UnauthorizedOperation', 'AccessDeniedFault']);
function friendlyBillError(code, fallback) {
  if (!BILL_DENIED.has(String(code || ''))) return fallback || null;
  return '⛔️ اعتبار AWS مجوز صورت‌حساب ندارد. به IAM این دو مجوز را بدهید: ce:GetCostAndUsage و freetier:GetFreeTierUsage';
}
// AWS Billing GetCredits: preserve provider-reported grants and restrictions.
// Missing permission/account/schema leaves credit unknown, never a guessed grant.
async function awsCreditBalance(env, provider) {
  if(!/^\d{12}$/.test(String(env.AWS_ACCOUNT_ID||'')))return {error:true,message:'AWS_ACCOUNT_ID لازم است.'};
  const now=new Date(),start=new Date(Date.UTC(now.getUTCFullYear()-1,now.getUTCMonth(),now.getUTCDate()+1));
  const r=await awsJson(env,{service:'billing',region:'us-east-1',host:'billing.us-east-1.amazonaws.com',json:'1.0',target:'AWSBilling'},'GetCredits',{accountId:String(env.AWS_ACCOUNT_ID),startDate:Math.floor(start.getTime()/1000),endDate:Math.floor(now.getTime()/1000),payerAccountFlag:false},provider);
  if(r.error)return r;
  if(!Array.isArray(r.data?.credits))return {error:true,message:'ساختار credits نامعتبر است.'};
  const credits=r.data.credits.map(c=>{
    const end = typeof c.endDate === 'number' && Number.isFinite(c.endDate) ? c.endDate * 1000 : NaN;
    const expiry = Number.isFinite(end) && Math.abs(end) <= 8640000000000000 ? new Date(end).toISOString() : null;
    const eligibility = c.creditStatus === 'DISABLED' || expiry && end <= now.getTime() ? 'ineligible' : c.creditStatus === 'ENABLED' && expiry ? 'enabled-not-expired' : 'unknown';
    return {id:c.creditId,status:c.creditStatus,remaining:asBillNum(c.remainingAmount?.currencyAmount),currency:c.remainingAmount?.currencyCode||null,expiry,eligibility,services:c.applicableProductNames||[],sharing:c.creditSharingType||null};
  });
  const known=credits.every(c=>c.remaining!=null&&c.remaining>=0&&c.currency==='USD');
  const eligible=credits.filter(c=>c.eligibility==='enabled-not-expired');
  const unknown=credits.some(c=>c.eligibility==='unknown');
  return {ok:true,credits,totalReported:known?round2(credits.reduce((n,c)=>n+c.remaining,0)):null,remaining:known&&!unknown?round2(eligible.reduce((n,c)=>n+c.remaining,0)):null,conditionalUnknown:unknown,conditional:true};
}
async function refreshAwsBilling(env, cfg, todayISO, provider) {
  const spend=await fetchMonthSpend(env,todayISO,provider);
  const out={updatedAt:new Date().toISOString(),periodStart:monthStartISO(),periodEnd:spend.periodEnd,ok:!spend.error,partial:false};
  if(spend.error)return {...out,error:friendlyBillError(spend.code,spend.message)};
  Object.assign(out,{mtdUnblended:spend.unblended,mtdAmortized:spend.amortized,unit:spend.unit,providerEstimated:spend.estimated,costBasis:'provider-reported unblended cost, including provider-applied adjustments; not final invoice'});
  if(billRemainingMs(env)>6000){
    const credits=await awsCreditBalance(env,provider);
    if(credits.ok){out.credits=credits.credits;out.creditTotalReported=credits.totalReported;out.creditEligibilityUnknown=credits.conditionalUnknown;out.creditBalance=credits.remaining;out.creditRemaining=credits.remaining;out.creditRemainingSource='AWSBilling.GetCredits enabled, not expired; service/sharing restrictions still conditional';}
    else{out.creditError=credits.message;out.partial=true;}
  }else out.partial=true;
  if(billRemainingMs(env)>6000){const ft=await fetchFreeTier(env,provider);if(!ft.error){const v=summarizeFreeTier(ft.usages,5);out.freeTop=v.top;out.freeCount=v.count;}else out.partial=true;}
  // One extra paid CE query on refresh; group only by documented SERVICE.
  if(billRemainingMs(env)>6000){const q=await awsJson(env,CE,'GetCostAndUsage',{TimePeriod:{Start:monthStartISO(),End:addDaysISO(todayISO||utcDayISO(),1)},Granularity:'MONTHLY',Metrics:['UnblendedCost'],GroupBy:[{Type:'DIMENSION',Key:'SERVICE'}]},provider);
    if(!q.error){out.services=(q.data?.ResultsByTime||[]).flatMap(t=>t.Groups||[]).map(g=>({name:g.Keys?.[0]||'?',amount:asBillNum(g.Metrics?.UnblendedCost?.Amount),unit:g.Metrics?.UnblendedCost?.Unit||null}));if(q.data?.NextPageToken){out.partial=true;out.serviceCoverage='first-page-only';}}else out.partial=true;
  }
  return out;
}

return { awsJson, isValidDateISO, daysUntil, monthStartISO, awsCreditBalance, refreshAwsBilling, fetchMonthSpend, fetchCreditUsed };
}
