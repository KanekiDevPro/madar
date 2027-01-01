import {responseMessage} from '../release/src/operation-messages.js';
/** @typedef {{ok?:boolean,error?:boolean,message?:string,session?:string,expiresAt?:number,role?:string,authenticated?:boolean,operationState?:string,operationId?:string,unknown?:boolean,timeout?:boolean,[key:string]:any}} ApiData */
import {savedFleetFilters} from '../release/src/panel-view.js';

export class ApiError extends Error {
  /** @param {string} message @param {number} status @param {ApiData} data @param {boolean} uncertain */
  constructor(message,status=0,data={},uncertain=false){super(message);this.name='ApiError';this.status=status;this.data=data;this.uncertain=uncertain;}
}
/** @param {{origin:string,fetchImpl?:typeof fetch,onUnauthorized?:()=>void,timeoutMs?:number}} options */
export function createApiClient({origin,fetchImpl=fetch,onUnauthorized=()=>{},timeoutMs=32000}){
  const base=new URL(origin);
  if(!['http:','https:'].includes(base.protocol))throw new ApiError('پنل باید از همان origin سرویس و روی HTTP(S) باز شود.');
  if(base.protocol!=='https:'&&!['localhost','127.0.0.1','[::1]'].includes(base.hostname))throw new ApiError('اتصال غیرمحلی باید HTTPS باشد.');
  let token='',role='',epoch=0;
  const pending=new Set();
  function reset(){epoch++;for(const controller of pending)controller.abort();pending.clear();token='';role='';}
  /** @param {string} path @param {{method?:string,body?:any,key?:string,public?:boolean,candidate?:string,summary?:boolean}} options */
  async function request(path,options={}){
    const method=options.method||'GET',url=new URL(path,base.origin);
    const getRoutes=['/api/auth','/api/diag','/api/servers','/api/billing','/api/audit','/api/catalog','/api/operation','/api/prefs','/api/intake','/api/backup/status','/api/favorites','/api/workspace','/api/connections','/api/operator-access','/api/account-reports'];
    const postRoutes=['/api/bootstrap','/api/revoke','/api/action','/api/create-server','/api/operation/ack','/api/operation/read','/api/prefs/save','/api/prefs/reset','/api/intake/close','/api/server-traffic','/api/workspace/save','/api/connections/update','/api/operator-access/update','/api/account-reports/settings'];
    if(!path.startsWith('/api/')||url.origin!==base.origin||url.hash||url.username||url.password||!(method==='GET'?getRoutes:method==='POST'?postRoutes:[]).includes(url.pathname))throw new ApiError('مسیر یا روش API مجاز نیست.');
    const params={ '/api/servers':['providerId'], '/api/billing':['provider'], '/api/catalog':['providerId','region'], '/api/operation':['providerId','id','serverId','cursor'] }[url.pathname]||[];
    for(const key of url.searchParams.keys())if(!params.includes(key))throw new ApiError('پارامتر URL مجاز نیست.');
    if(url.searchParams.has('cursor')&&(!url.searchParams.has('serverId')||url.searchParams.has('id')||
      url.searchParams.getAll('cursor').length!==1||!/^[A-Za-z0-9_-]{1,3000}$/.test(url.searchParams.get('cursor')||'')))throw new ApiError('نشانی ادامهٔ تاریخچه معتبر نیست.');
    const publicRoute=['/api/bootstrap','/api/diag'].includes(url.pathname);
    if(options.public&&!publicRoute)throw new ApiError('این مسیر به احراز هویت نیاز دارد.');
    const key=options.candidate??token;
    if(!publicRoute&&!key)throw new ApiError('ابتدا وارد شوید.',401);
    if(method==='GET'&&['/api/intake','/api/backup/status','/api/operator-access'].includes(url.pathname)&&role!=='admin')throw new ApiError('دسترسی فقط برای مدیر.',403);
    if(['/api/favorites','/api/connections','/api/connections/update'].includes(url.pathname)&&(role!=='admin'||!token.startsWith('sess_')))throw new ApiError('با نشست ربات تلگرام وارد شوید.',403);
    const snapshotRead=url.pathname==='/api/action'&&options.body?.action==='snaps';
    const adminPost=method==='POST'&&['/api/action','/api/create-server','/api/operation/ack','/api/intake/close','/api/workspace/save','/api/connections/update','/api/operator-access/update','/api/account-reports/settings'].includes(url.pathname)&&!snapshotRead;
    const mutation=method==='POST'&&['/api/action','/api/create-server'].includes(url.pathname)&&!snapshotRead;
    if(adminPost&&role!=='admin')throw new ApiError('دسترسی فقط‌خواندنی است.',403);
    if(mutation&&(!options.key||!/^[A-Za-z0-9_-]{8,64}$/.test(options.key)))throw new ApiError('کلید عملیات لازم است.');
    const headers=new Headers({'Accept':'application/json'});
    if(url.pathname==='/api/servers'&&options.summary)headers.set('X-Madar-Inventory','summary');
    if(!publicRoute)headers.set('X-Auth-Key',key);
    if(method==='POST')headers.set('Content-Type','application/json');
    if(mutation)headers.set('Idempotency-Key',options.key);
    const controller=new AbortController(),stamp=epoch;
    // Revoke only the detached credential, even if a new login starts meanwhile.
    const detached=url.pathname==='/api/revoke'&&!!options.candidate;
    if(!detached)pending.add(controller);
    const timer=setTimeout(()=>controller.abort(),timeoutMs);
    try{
      const response=await fetchImpl(url.href,{method,headers,body:method==='POST'?JSON.stringify(options.body||{}):undefined,signal:controller.signal,credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer'});
      if(!detached&&stamp!==epoch)throw new ApiError('پاسخ متعلق به نشست قبلی است.');
      if(response.status===401&&!publicRoute&&!options.candidate){reset();onUnauthorized();throw new ApiError('نشست منقضی شده است. دوباره وارد شوید.',401);}
      if(!(response.headers.get('Content-Type')||'').includes('application/json'))throw new ApiError('پاسخ غیر JSON دریافت شد.',response.status,{},mutation);
      /** @type {ApiData} */ const data=await response.json();
      if(!detached&&stamp!==epoch)throw new ApiError('پاسخ متعلق به نشست قبلی است.',response.status,data);
      if(!response.ok||data.error||data.ok===false){
        const declinedCreate=url.pathname==='/api/create-server' && response.status===503 &&
        data.error===true && data.safeToRetry===true && !!options.key && data.operationId===options.key &&
        data.operationState==='not-started' && !data.duplicate && !data.unknown && !data.effect && !data.timeout;
      const uncertain=mutation&&(!!data.unknown||!!data.timeout||!!data.effect||data.operationState==='unknown'||(response.status>=500&&!declinedCreate));
        const message=responseMessage(response.status,uncertain);
        throw new ApiError(message,response.status,data,uncertain);
      }
      return data;
    }catch(error){
      if(error instanceof ApiError)throw error;
      throw new ApiError(mutation?'نتیجهٔ عملیات نامعلوم است؛ بدون تکرار، در دیتاسنتر بررسی کنید.':'دریافت پاسخ ممکن نشد؛ اتصال یا زمان انتظار را بررسی کنید.',0,{},mutation);
    }finally{clearTimeout(timer);pending.delete(controller);}
  }
  /** @param {string} candidate */async function authenticate(candidate){
    reset();
    const clean=candidate.trim();if(!clean)throw new ApiError('رمز یا نشست خالی است.');
    const data=await request('/api/auth',{candidate:clean});
    if(data.ok!==true||data.authenticated!==true||!['admin','viewer'].includes(data.role))throw new ApiError('قرارداد احراز هویت معتبر نیست.');
    token=clean;role=data.role;return data;
  }
  /** @param {{password?:string,bootstrap?:string}} body */async function bootstrap(body){
    reset();const data=await request('/api/bootstrap',{method:'POST',body,public:true});
    if(data.ok!==true||typeof data.session!=='string'||!data.session.startsWith('sess_'))throw new ApiError('نشست معتبر دریافت نشد.');
    await authenticate(data.session);return {expiresAt:data.expiresAt};
  }
  async function logout(){
    const candidate=token;
    reset();
    if(!candidate)return {ok:true,revoked:false};
    const result=await request('/api/revoke',{method:'POST',body:{},candidate});
    if(result.ok!==true||result.revoked!==candidate.startsWith('sess_'))
      throw new ApiError('ابطال نشست تأیید نشد.');
    return result;
  }
  return {request,authenticate,bootstrap,logout,reset,get role(){return role;},get authenticated(){return !!token;},get telegramSession(){return role==='admin'&&token.startsWith('sess_');}};
}
/**
 * Panel preferences are presentation-only, so both roles may read and save them;
 * `adminPost` and `mutation` stay unchanged: saving a view never claims an
 * idempotency key or a provider operation.
 * @param {any} data
 */
export function normalizePanelPrefs(data){
  const prefs=data?.prefs;
  if(!prefs||typeof prefs!=='object'||!Array.isArray(prefs.views))throw new ApiError('قرارداد ترجیحات پنل معتبر نیست.');
  const views=[];
  for(const view of prefs.views){
    if(views.length>=8)break;
    if(!view||typeof view!=='object'||typeof view.id!=='string'||typeof view.name!=='string')continue;
    const name=view.name.trim();if(!name)continue;
    views.push({id:view.id.slice(0,40),name:name.slice(0,32),filter:['all','do','aws','linode'].includes(view.filter)?view.filter:'all',query:typeof view.query==='string'?view.query.slice(0,64):'',view:view.view==='cards'?'cards':'table',...savedFleetFilters(view)});
  }
  return {density:prefs.density==='compact'?'compact':'comfortable',views};
}
/**
 * Only a server-issued ISO timestamp counts as proof of a stored preference;
 * a missing or unparsable value means the panel is running on defaults.
 * @param {any} data
 * @returns {string|null}
 */
export function panelPrefsUpdatedAt(data){
  const value=data?.updatedAt;
  if(typeof value!=='string'||!value)return null;
  return Number.isFinite(Date.parse(value))?value:null;
}
/** @param {unknown} v */export function knownNumber(v){if(v==null||!['string','number'].includes(typeof v)||(typeof v==='string'&&!v.trim()))return null;const n=Number(v);return Number.isFinite(n)?n:null;}
/** @param {any} raw */export function normalizeServer(raw){
  if(!raw||typeof raw.id!=='string'||typeof raw.providerId!=='string'||!['do','aws','linode'].includes(raw.provider))throw new ApiError('قرارداد منبع نامعتبر است.');
  return {...raw,key:JSON.stringify([raw.providerId,raw.id]),cpu:knownNumber(raw.vcpu),ram:knownNumber(raw.ram),cost:knownNumber(raw.price),traffic:knownNumber(raw.trafficUsedGB),city:raw.regionName||raw.region||'—',os:raw.distro||'—',created:raw.createdAt||null};
}
/** @param {string} v */export function csvCell(v){const text=String(v??'');return '"'+(/^[\s]*[=+\-@\t\r]/.test(text)?"'":'')+text.replace(/"/g,'""')+'"';}

// UI-only policy: lifetime within this calendar month when known; otherwise
// explicit monthly fallback. Not a historical drop or billing guarantee.
export const DO_COVERAGE_THRESHOLD = 90;
/** @param {any} meta */export function doCoverageBasis(meta){
  const creation=meta?.creationCoverage;
  if(['known','not-yet-elapsed'].includes(creation?.status))return {basis:'since-creation-in-month',coverage:creation.coverage,reason:creation.reason||null};
  return {basis:'calendar-month-fallback',coverage:meta?.coverage,reason:creation?.reason||'creation-time-missing'};
}
/** @param {any} server */export function doCoverageAlert(server){
  if(server.provider!=='do')return null;
  const meta=server.trafficMeta,traffic=knownNumber(server.traffic);
  const basis=doCoverageBasis(meta);
  const alert=(code,percent=null)=>({code,percent,threshold:DO_COVERAGE_THRESHOLD,basis:basis.basis,basisReason:basis.reason});
  if(traffic==null||traffic<0||['error','unavailable'].includes(meta?.status))return alert('traffic-unavailable');
  const requested=knownNumber(basis.coverage?.requestedSeconds),covered=knownNumber(basis.coverage?.coveredSeconds);
  if(requested==null||requested<=0||covered==null||covered<=0||covered>requested||!['ok','partial'].includes(meta?.status))return alert('coverage-unknown');
  const percent=covered/requested*100;
  return percent<DO_COVERAGE_THRESHOLD?alert('low-coverage',percent):null;
}

// Preserve the original nine columns; append explicit provenance and quality.
export const SERVER_CSV_COLUMNS = ['name','providerId','serverId','provider','region','ip','state','plan_monthly_usd','traffic_gib',
  'traffic_output_unit','traffic_input_unit','traffic_source','traffic_confidence','traffic_status',
  'traffic_period','traffic_period_start_utc','traffic_period_end_utc','traffic_retrieved_at_utc',
  'traffic_coverage_percent','traffic_requested_seconds','traffic_covered_seconds','traffic_missing_seconds',
  'traffic_sample_count','traffic_valid_sample_count','traffic_invalid_sample_count','traffic_duplicate_sample_count',
  'traffic_conflicting_timestamp_count','traffic_interval_count','traffic_rejected_gap_count','traffic_cadence_seconds','traffic_max_gap_seconds',
  'traffic_first_sample_at_utc','traffic_last_sample_at_utc','traffic_reason','traffic_reason_message','traffic_upstream_status',
  'traffic_assumptions','traffic_quota_meaning','traffic_value_precision','traffic_coverage_alert','traffic_alert_threshold_percent','exported_at_utc',
  'traffic_creation_status','traffic_creation_reason','traffic_created_at_utc','traffic_creation_period_start_utc','traffic_creation_period_end_utc',
  'traffic_creation_coverage_percent','traffic_creation_requested_seconds','traffic_creation_covered_seconds','traffic_creation_missing_seconds',
  'traffic_alert_basis','traffic_alert_basis_reason'];
/** @param {any[]} servers @param {string} exportedAt */export function buildServersCsv(servers,exportedAt=new Date().toISOString()){
  const rows=servers.map(s=>{
    const m=s.trafficMeta||{},c=m.coverage||{},creation=m.creationCoverage||{},cc=creation.coverage||{},alert=doCoverageAlert(s),basis=doCoverageBasis(m);
    const n=value=>knownNumber(value)??'';
    return [s.name,s.providerId,s.id,s.provider,s.region,s.ip||'',s.rawState||s.status,n(s.cost),n(s.traffic),
      'GiB',m.inputUnit,m.source,m.confidence,m.status,m.period,m.periodStart,m.periodEnd,m.retrievedAt,
      n(c.percent),n(c.requestedSeconds),n(c.coveredSeconds),n(c.missingSeconds),n(c.sampleCount),n(c.validSampleCount),
      n(c.invalidSampleCount),n(c.duplicateSampleCount),n(c.conflictingTimestampCount),n(c.intervalCount),n(c.rejectedGapCount),
      n(c.cadenceSeconds),n(c.maxGapSeconds),c.firstSampleAt,c.lastSampleAt,m.reason,m.reasonMessage,n(m.upstreamStatus),
      m.assumptions,m.quotaMeaning,s.provider==='do'?'rounded-to-0.01-GiB; not billed usage':'as returned by API',
      alert?.code,s.provider==='do'?DO_COVERAGE_THRESHOLD:'',exportedAt,
      creation.status,creation.reason,creation.createdAt,creation.periodStart,creation.periodEnd,
      n(cc.percent),n(cc.requestedSeconds),n(cc.coveredSeconds),n(cc.missingSeconds),
      s.provider==='do'?basis.basis:'',s.provider==='do'?basis.reason:''];
  });
  return '\ufeff'+[SERVER_CSV_COLUMNS,...rows].map(row=>row.map(value=>csvCell(String(value??''))).join(',')).join('\r\n');
}

/** @param {any} receipt @param {any} operation */
export function matchesReceipt(receipt,operation){
  return !!receipt?.id && !!receipt.providerId && receipt.serverId!=null &&
    operation?.id===receipt.id && operation.providerId===receipt.providerId &&
    operation.serverId!=null && String(operation.serverId)===String(receipt.serverId);
}
