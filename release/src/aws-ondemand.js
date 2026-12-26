export function createAwsOndemand({ awsTypeInfo, isValidAwsRegion, awsEnvReady, safeKvGet, noteError, awsJson, safeKvPut }){
// ---------- Phase 8.6: authoritative AWS Price List resolver ----------
// Single source of exact EC2 On-Demand plan prices. The static
// AWS_INSTANCE_TYPES table remains the plan ALLOWLIST (creation validation,
// specs) and the explicitly-approximate fallback — never the authority when
// an exact price is available.
//
// Authoritative contract (AWS Price List Query API, GetProducts):
// - Transport: existing awsJson() JSON-protocol SigV4 (no new signer).
// - Endpoint region us-east-1 (api.pricing.us-east-1.amazonaws.com); the
//   signing region is the ENDPOINT region, never the EC2 region. The target
//   EC2 region is selected via the `location` product filter instead.
// - Exact-match dimensions (all TERM_MATCH): instanceType, location
//   (EC2 code -> Price List display name via AWS_PRICING_LOCATION),
//   operatingSystem=Linux, tenancy=Shared, preInstalledSw=NA,
//   capacitystatus=Used. The Worker only ever launches default shared-tenancy
//   Linux instances, so these constants encode the audited launch contract.
// - Post-match guards (never substring/first-pick): usagetype must end with
//   `BoxUsage:<type>`; exactly one OnDemand price dimension with unit 'Hrs'
//   and a single USD pricePerUnit entry; finite hourly > 0; any NextToken
//   (pagination) or second distinct price means ambiguity -> no exact match.
// - Monthly = hourly * 730 (established $/mo convention), rounded to cents.
// - Cache: KV `awsprice_v1_<region>_<type>` (region+type in key: prices are
//   regional, never shared across regions), 24h TTL. Rationale: published
//   On-Demand list prices change rarely, so 24h bounds staleness while the
//   per-(region,type) key prevents cross-region bleed; KV TTL is a backstop,
//   freshness is enforced by the embedded `at` timestamp. IAM needs
//   pricing:GetProducts in addition to the existing EC2 rights.
// - Any failure (no creds, unknown plan/region, missing location mapping,
//   transport error, dimension mismatch, ambiguity, non-USD/non-Hrs) falls
//   back to the static table (approx:true, source 'static-table') or to
//   unavailable (null) when even the table has no entry. Never 0/$5/$6.
const AWS_PRICE_TTL = 86400;
const AWS_PRICE_HOURS_PER_MONTH = 730;
const PRICING = { service: 'pricing', region: 'us-east-1', json: '1.1', target: 'AWSPriceListService', host: 'api.pricing.us-east-1.amazonaws.com' };
// EC2 region code -> Price List `location` display name (authoritative AWS
// display strings). A region missing here resolves to unavailable — never guessed.
const AWS_PRICING_LOCATION = {
  'eu-west-1': 'EU (Ireland)',
  'eu-central-1': 'EU (Frankfurt)',
  'eu-west-2': 'EU (London)',
  'eu-west-3': 'EU (Paris)',
  'eu-north-1': 'EU (Stockholm)',
  'eu-south-1': 'EU (Milan)',
  'us-east-1': 'US East (N. Virginia)',
  'us-east-2': 'US East (Ohio)',
  'us-west-1': 'US West (N. California)',
  'us-west-2': 'US West (Oregon)',
  'ap-southeast-1': 'Asia Pacific (Singapore)',
  'ap-southeast-2': 'Asia Pacific (Sydney)',
  'ap-northeast-1': 'Asia Pacific (Tokyo)',
  'ap-northeast-2': 'Asia Pacific (Seoul)',
  'ap-south-1': 'Asia Pacific (Mumbai)',
  'sa-east-1': 'South America (Sao Paulo)',
  'ca-central-1': 'Canada (Central)',
  'af-south-1': 'Africa (Cape Town)',
  'me-south-1': 'Middle East (Bahrain)',
  'me-central-1': 'Middle East (UAE)'
};
function awsPriceCacheKey(region, type) {
  return `awsprice_v1_${String(region || '').trim()}_${String(type || '').trim()}`;
}
function awsStaticPriceFallback(info) {
  return {
    price: info && info.p != null ? Number(info.p) : null,
    approx: true, source: 'static-table', currency: 'USD', unit: null, hourly: null
  };
}
// Display helpers: exact prices never wear the "~" approximate marker.
function awsPriceText(p, approx) {
  if (p == null) return null;
  return approx === false ? `$${p}` : `~$${p}`;
}
function awsPriceCaption(approx) {
  return approx === false ? 'هزینه‌ی ماهانه' : 'هزینه‌ی تقریبی ماهانه';
}
// Deterministic SKU match over one GetProducts response. Returns the hourly
// USD rate or null (no match / ambiguity). Never throws.
function extractAwsHourly(data, type) {
  try {
    const list = data && Array.isArray(data.PriceList) ? data.PriceList : null;
    if (!list || !list.length) return null;
    if (data.NextToken != null) return null;
    const found = [];
    for (const raw of list) {
      let prod = null;
      try { prod = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch { continue; }
      const a = prod && prod.product && prod.product.attributes;
      if (!a) continue;
      if (String(a.instanceType || '') !== type) continue;
      if (String(a.operatingSystem || '') !== 'Linux') continue;
      if (String(a.tenancy || '') !== 'Shared') continue;
      if (String(a.preInstalledSw || '') !== 'NA') continue;
      if (String(a.capacitystatus || '') !== 'Used') continue;
      if (!String(a.usagetype || '').endsWith(`BoxUsage:${type}`)) continue;
      const od = prod.terms && prod.terms.OnDemand;
      if (!od || typeof od !== 'object') continue;
      for (const tk of Object.keys(od)) {
        const dims = od[tk] && od[tk].priceDimensions;
        if (!dims || typeof dims !== 'object') continue;
        for (const dk of Object.keys(dims)) {
          const d = dims[dk];
          if (!d || d.unit !== 'Hrs') continue;
          const pp = d.pricePerUnit && typeof d.pricePerUnit === 'object' ? d.pricePerUnit : null;
          const keys = pp ? Object.keys(pp) : [];
          if (keys.length !== 1 || keys[0] !== 'USD') continue;
          const h = Number(pp.USD);
          if (Number.isFinite(h) && h > 0) found.push(h);
        }
      }
    }
    if (found.length !== 1) return null;
    return found[0];
  } catch { return null; }
}
// ONE authoritative AWS price resolver. Returns
// { price, approx, source, currency, unit, hourly } with source in
// {'price-list','static-table','unavailable'}. Never throws, never 0.
async function resolveAwsPrice(instanceType, region, env, provider) {
  const type = String(instanceType || '').trim();
  const reg = String(region || '').trim();
  const info = awsTypeInfo(type);
  const unavailable = { price: null, approx: false, source: 'unavailable', currency: 'USD', unit: 'Hrs', hourly: null };
  if (!info || !isValidAwsRegion(reg)) return unavailable;
  const location = AWS_PRICING_LOCATION[reg];
  if (!location) return unavailable;
  if (!awsEnvReady(env, provider)) return awsStaticPriceFallback(info);
  const key = awsPriceCacheKey(reg, type);
  try {
    const raw = await safeKvGet(key, env);
    if (raw) {
      const c = JSON.parse(raw);
      if (c && Number.isFinite(Number(c.hourly)) && Number(c.hourly) > 0
        && c.currency === 'USD' && c.unit === 'Hrs'
        && (Date.now() - Number(c.at || 0)) < AWS_PRICE_TTL * 1000) {
        const hourly = Number(c.hourly);
        return { price: Math.round(hourly * AWS_PRICE_HOURS_PER_MONTH * 100) / 100, approx: false, source: 'price-list', currency: 'USD', unit: 'Hrs', hourly };
      }
    }
  } catch (e) { await noteError(null, 'price:cache-read', e, env); }
  const r = await awsJson(env, PRICING, 'GetProducts', {
    ServiceCode: 'AmazonEC2', FormatVersion: 'aws_v1', MaxResults: 100,
    Filters: [
      { Type: 'TERM_MATCH', Field: 'instanceType', Value: type },
      { Type: 'TERM_MATCH', Field: 'location', Value: location },
      { Type: 'TERM_MATCH', Field: 'operatingSystem', Value: 'Linux' },
      { Type: 'TERM_MATCH', Field: 'tenancy', Value: 'Shared' },
      { Type: 'TERM_MATCH', Field: 'preInstalledSw', Value: 'NA' },
      { Type: 'TERM_MATCH', Field: 'capacitystatus', Value: 'Used' }
    ]
  }, provider);
  const hourly = !r.error ? extractAwsHourly(r.data, type) : null;
  if (hourly == null) return awsStaticPriceFallback(info);
  try {
    await safeKvPut(key, JSON.stringify({ hourly, currency: 'USD', unit: 'Hrs', at: Date.now() }), env, AWS_PRICE_TTL);
  } catch (e) { await noteError(null, 'price:cache', e, env); }
  return { price: Math.round(hourly * AWS_PRICE_HOURS_PER_MONTH * 100) / 100, approx: false, source: 'price-list', currency: 'USD', unit: 'Hrs', hourly };
}

return { resolveAwsPrice, awsPriceCaption, awsPriceText, awsPriceCacheKey };
}
