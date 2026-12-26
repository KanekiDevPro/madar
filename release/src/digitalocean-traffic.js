// DigitalOcean documents bandwidth rates in decimal Mbps, not byte counters.
// https://docs.digitalocean.com/reference/pydo/reference/monitoring/get_droplet_bandwidth_metrics/
export const DO_TRAFFIC_REASONS = {
  'invalid-unit': 'تنظیم واحد ناسازگار است؛ API رسمی DigitalOcean بر حسب Mbps است.',
  'unauthorized': 'اعتبار توکن Monitoring پذیرفته نشد (401).',
  'permission-denied': 'دسترسی Monitoring رد شد (403)؛ مجوز monitoring:read را بررسی کنید.',
  'not-found': 'منبع یا مسیر Monitoring یافت نشد (404).',
  'rate-limited': 'سقف درخواست Monitoring پر شده است (429).',
  'upstream-error': 'سرویس Monitoring خطای سمت سرور داد.',
  'upstream-rejected': 'درخواست Monitoring پذیرفته نشد.',
  'timeout': 'مهلت دریافت Monitoring تمام شد.',
  'transport-or-response-error': 'ارتباط یا پاسخ Monitoring معتبر نبود.',
  'invalid-response': 'ساختار پاسخ Monitoring با قرارداد matrix سازگار نیست.',
  'no-series': 'Monitoring هیچ سری داده‌ای برنگرداند؛ این به معنی مصرف صفر نیست.',
  'series-mismatch': 'سری‌ها با شناسهٔ سرور، رابط public یا جهت outbound مطابقت ندارند.',
  'ambiguous-series': 'بیش از یک سری منطبق برگشت؛ جمع‌زدن بدون قرارداد روشن ممکن است دوباره‌شماری کند.',
  'no-samples': 'سری موجود است اما نمونه‌ای ندارد؛ مصرف نامعلوم است.',
  'invalid-samples': 'نمونه‌های معتبر کافی موجود نیستند.',
  'insufficient-samples': 'کمتر از دو نمونهٔ زمانی معتبر موجود است.',
  'outside-period': 'نمونه‌ها بازهٔ درخواستی را پوشش نمی‌دهند.',
  'gaps-too-large': 'فاصلهٔ نمونه‌ها برای تخمین قابل‌اتکا بیش از حد مجاز محلی است.',
  'partial-coverage': 'فقط بخشی از بازه پوشش دارد؛ مصرف گزارش‌شده تخمین همین قسمت است.',
  'budget-exhausted': 'بودجهٔ زمانی درخواست برای دریافت ترافیک کافی نبود.',
  'enrichment-limit': 'این سرور خارج از سقف دریافت ترافیک در این درخواست است.',
};
/** @param {unknown} value */
function number(value) {
  if ((typeof value !== 'number' && typeof value !== 'string') || String(value).trim() === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}
/** @param {any[]} values @param {{start:number,end:number,unit?:string,maxGapSeconds?:number}} options */
export function analyzeBandwidth(values, {start, end, unit = 'Mbps', maxGapSeconds}) {
  const factors = {Mbps: 1000000 / 8, bps: 1 / 8, bytesPerSecond: 1};
  const requestedSeconds = Math.max(0, end - start);
  const coverage = {requestedSeconds, coveredSeconds: 0, missingSeconds: requestedSeconds, percent: 0,
    sampleCount: Array.isArray(values) ? values.length : 0, validSampleCount: 0, invalidSampleCount: 0,
    duplicateSampleCount: 0, conflictingTimestampCount: 0, intervalCount: 0, rejectedGapCount: 0,
    cadenceSeconds: /** @type {number|null} */ (null), maxGapSeconds: 300,
    firstSampleAt: /** @type {string|null} */ (null), lastSampleAt: /** @type {string|null} */ (null)};
  const result = (reason, usedBytes = null) => ({usedBytes, reason, coverage});
  if (!Object.hasOwn(factors, unit)) return result('invalid-unit');
  if (!Array.isArray(values) || values.length > 50000 || !Number.isFinite(start) || !Number.isFinite(end) || requestedSeconds <= 0) return result('invalid-samples');
  if (!values.length) return result('no-samples');
  /** @type {Map<number,number|null>} */ const map = new Map();
  for (const value of values) {
    const ts = Array.isArray(value) ? number(value[0]) : null;
    const rate = Array.isArray(value) ? number(value[1]) : null;
    // Invalid known timestamps remain barriers: do not interpolate over them.
    if (ts == null || ts < 0 || ts > 8640000000000) { coverage.invalidSampleCount++; continue; }
    const valid = rate != null && rate >= 0;
    if (!valid) coverage.invalidSampleCount++;
    if (map.has(ts)) {
      coverage.duplicateSampleCount++;
      if (map.get(ts) !== rate || !valid) { if (map.get(ts) != null) coverage.conflictingTimestampCount++; map.set(ts, null); }
    } else map.set(ts, valid ? rate : null);
  }
  const points = [...map].sort(([a], [b]) => a - b);
  const valid = points.filter(([, rate]) => rate != null);
  coverage.validSampleCount = valid.length;
  if (valid.length) {
    coverage.firstSampleAt = new Date(valid[0][0] * 1000).toISOString();
    coverage.lastSampleAt = new Date(valid.at(-1)[0] * 1000).toISOString();
  }
  if (valid.length < 2) return result(coverage.invalidSampleCount || coverage.conflictingTimestampCount ? 'invalid-samples' : 'insufficient-samples');
  const spacings = [];
  for (let i = 1; i < points.length; i++) if (points[i - 1][1] != null && points[i][1] != null) spacings.push(points[i][0] - points[i - 1][0]);
  spacings.sort((a, b) => a - b);
  coverage.cadenceSeconds = spacings.length ? spacings[Math.floor((spacings.length - 1) / 2)] : null;
  // Sampling step is not an API contract. Infer observed cadence, tolerate at
  // most 3 steps, hard-cap at 30 minutes; never extrapolate missing intervals.
  coverage.maxGapSeconds = maxGapSeconds ?? Math.min(1800, Math.max(300, (coverage.cadenceSeconds || 0) * 3));
  let bytes = 0, overlapping = 0;
  for (let i = 1; i < points.length; i++) {
    const [t0, r0] = points[i - 1], [t1, r1] = points[i], dt = t1 - t0;
    const left = Math.max(start, t0), right = Math.min(end, t1);
    if (right <= left) continue;
    overlapping++;
    if (r0 == null || r1 == null) continue;
    if (dt > coverage.maxGapSeconds) { coverage.rejectedGapCount++; continue; }
    const a = r0 + (r1 - r0) * (left - t0) / dt;
    const b = r0 + (r1 - r0) * (right - t0) / dt;
    bytes += (a + b) / 2 * (right - left) * factors[unit];
    coverage.coveredSeconds += right - left;
    coverage.intervalCount++;
  }
  coverage.missingSeconds = requestedSeconds - coverage.coveredSeconds;
  coverage.percent = Math.round(coverage.coveredSeconds / requestedSeconds * 10000) / 100;
  if (!coverage.coveredSeconds) return result(!overlapping ? 'outside-period' : coverage.rejectedGapCount ? 'gaps-too-large' : 'invalid-samples');
  if (!Number.isSafeInteger(Math.round(bytes))) return result('invalid-samples');
  return result(coverage.missingSeconds > 0 ? 'partial-coverage' : null, Math.round(bytes));
}
/** @param {any[]} values @param {number} start @param {number} end @param {unknown} createdAt @param {number} [maxGapSeconds] */
export function creationCoverage(values, start, end, createdAt, maxGapSeconds) {
  const base = {status:'unknown', reason:'creation-time-missing', createdAt:null, periodStart:null,
    periodEnd:new Date(end * 1000).toISOString(), coverage:null};
  if (createdAt == null || createdAt === '') return base;
  // DO created_at is ISO UTC. Reject normalized impossible dates and local dates.
  if (typeof createdAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(createdAt)) return {...base,status:'invalid',reason:'creation-time-invalid'};
  const ms = Date.parse(createdAt);
  if (!Number.isFinite(ms)) return {...base,status:'invalid',reason:'creation-time-invalid'};
  const iso = new Date(ms).toISOString();
  const canonical = createdAt.replace(/(?:\.(\d{1,3}))?Z$/, (_, fraction) => '.' + (fraction || '').padEnd(3,'0') + 'Z');
  if (canonical !== iso) return {...base,status:'invalid',reason:'creation-time-invalid'};
  if (ms / 1000 > end) return {...base,status:'future',reason:'creation-time-future',createdAt:iso};
  const effectiveStart = Math.max(start, ms / 1000);
  // Keep exactly the same gap policy as the monthly calculation; only clip
  // accepted intervals to the resource's expected lifetime inside this month.
  const analyzed = analyzeBandwidth(values, {start:effectiveStart,end,maxGapSeconds});
  return {...base,status:effectiveStart === end ? 'not-yet-elapsed' : 'known',
    reason:effectiveStart === end ? 'no-elapsed-time' : null, createdAt:iso,
    periodStart:new Date(effectiveStart * 1000).toISOString(),
    coverage:{...analyzed.coverage,percent:effectiveStart === end ? null : analyzed.coverage.percent}};
}
/** @param {string|null} reason @param {number} start @param {number} end @param {unknown} [createdAt] */
export function unavailableDoTraffic(reason, start, end, createdAt) {
  const analyzed = analyzeBandwidth([], {start, end});
  return {usedBytes: null, quotaBytes: null, unavailable: true, error: false,
    status: 'unavailable', confidence: 'unknown', reason, reasonMessage: DO_TRAFFIC_REASONS[reason] || null,
    periodStart: new Date(start * 1000).toISOString(), periodEnd: new Date(end * 1000).toISOString(),
    unit: 'Mbps', outputUnit: 'GiB', coverage: analyzed.coverage,
    creationCoverage:creationCoverage([],start,end,createdAt)};
}
/** @param {any} provider @param {string|number} dropletId @param {any} env @param {(endpoint:string)=>Promise<any>} request @param {unknown} [createdAt] */
export async function collectDigitalOceanTraffic(provider, dropletId, env, request, createdAt) {
  const now = new Date(), end = Math.floor(now.getTime() / 1000), start = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1) / 1000;
  const fail = reason => unavailableDoTraffic(reason, start, end, createdAt);
  // The official endpoint is Mbps. Legacy alternate-unit settings fail closed
  // rather than interpreting documented rates at a wildly different scale.
  if (env.DO_BANDWIDTH_UNIT != null && String(env.DO_BANDWIDTH_UNIT).trim() && String(env.DO_BANDWIDTH_UNIT).trim() !== 'Mbps') return fail('invalid-unit');
  const response = await request(`/monitoring/metrics/droplet/bandwidth?host_id=${encodeURIComponent(String(dropletId))}&interface=public&direction=outbound&start=${start}&end=${end}`);
  if (response?.error) {
    const reason = response.timeout ? 'timeout' : response.status === 401 ? 'unauthorized' : response.status === 403 ? 'permission-denied'
      : response.status === 404 ? 'not-found' : response.status === 429 ? 'rate-limited'
      : response.status >= 500 ? 'upstream-error' : response.status ? 'upstream-rejected' : 'transport-or-response-error';
    return {...fail(reason), status: 'error', error: true, upstreamStatus: response.status || null};
  }
  if (!response || (response.status != null && response.status !== 'success') || (response.data?.resultType != null && response.data.resultType !== 'matrix') || !Array.isArray(response.data?.result) || response.data.result.length > 32) return fail('invalid-response');
  const series = response.data.result;
  if (!series.length) return fail('no-series');
  const matching = series.filter(s => s && (!s.metric || ['host_id', 'interface', 'direction'].every(k => s.metric[k] == null || String(s.metric[k]) === ({host_id: String(dropletId), interface: 'public', direction: 'outbound'})[k])));
  if (!matching.length) return fail('series-mismatch');
  // There is no documented disjoint-series billing contract: don't sum aliases.
  if (matching.length !== 1) return fail('ambiguous-series');
  if (!Array.isArray(matching[0].values)) return fail('invalid-response');
  const analyzed = analyzeBandwidth(matching[0].values, {start, end});
  return {...fail(analyzed.reason), ...analyzed,
    creationCoverage:creationCoverage(matching[0].values,start,end,createdAt,analyzed.coverage.maxGapSeconds),
    unavailable: analyzed.usedBytes == null,
    reasonMessage: DO_TRAFFIC_REASONS[analyzed.reason] || null,
    status: analyzed.usedBytes == null ? 'unavailable' : analyzed.reason ? 'partial' : 'ok',
    confidence: analyzed.usedBytes == null ? 'unknown' : 'sampled-estimate',
    seriesCount: series.length, matchedSeriesCount: matching.length,
    assumptions: 'Trapezoidal interpolation over accepted adjacent samples only; no extrapolation. Cadence inferred with a 1800-second hard gap cap. Monthly coverage is calendar-month temporal coverage; creation coverage clips the same accepted intervals to max(month start, verified created_at). Neither guarantees retention or billing completeness. Deleted resources and billing exclusions are not included.'};
}
/** @param {any} traffic */
export function doTrafficMeta(traffic) {
  return {source: 'DO monitoring (integrated public outbound)', period: 'calendar-month',
    unit: 'GiB (2^30 bytes)', inputUnit: 'Mbps', confidence: traffic.confidence,
    status: traffic.status, reason: traffic.reason, reasonMessage: traffic.reasonMessage,
    coverage: traffic.coverage, creationCoverage:traffic.creationCoverage,
    periodStart: traffic.periodStart, periodEnd: traffic.periodEnd,
    upstreamStatus: traffic.upstreamStatus || null, assumptions: traffic.assumptions || null,
    retrievedAt: new Date().toISOString(), quotaMeaning: 'unknown; team accrued quota cannot be inferred from plans'};
}
