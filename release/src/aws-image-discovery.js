import { resolveProviderLocation } from './provider-locations.js';

export function createAwsImageDiscovery({ awsDefaultRegion, isValidAwsRegion, AWS_INSTANCE_TYPES, awsEnvReady, hasTime, resolveAwsPrice, noteError, awsDiscoverAmis, AWS_AMIS, awsRegionName }){
// =====================================================================================
// بخش AWS EC2 (V5) — همه‌ی منطق اختصاصی AWS اینجاست؛ کد DO/Linode دست‌نخورده ماند.
// اعتبار هر دیتاسنتر (access key id + secret) رمزنگاری‌شده در KV است و بر
// Secrets ورکر اولویت دارد؛ رکوردهای قدیمی بدون کلید همان Secrets را دارند.
// Secret هرگز لاگ، تلگرام یا KV به‌صورت plaintext ذخیره نمی‌شود.
// =====================================================================================

// ---------- کاتالوگ AWS: تایپ‌ها ثابت + AMI زنده (DescribeImages) با fallback منطقه‌ای ----------
async function fetchAwsCatalog(provider, env) {
  const region = provider.region || awsDefaultRegion(env);
  if (!isValidAwsRegion(region)) return null;
  const sizes = AWS_INSTANCE_TYPES.map(t => ({ ...t, approx: true }));
  if (awsEnvReady(env, provider) && hasTime(env, 15000)) {
    // Phase 8.6: upgrade static approx prices with exact Price List values.
    // Bounded (deadline-gated, per-size try/catch): any failure keeps the
    // static approx entry, and the display label follows the resolved price.
    await Promise.all(sizes.map(async (s) => {
      try {
        const r = await resolveAwsPrice(s.s, region, env, provider);
        if (r && r.source === 'price-list' && r.price != null) {
          s.p = r.price;
          if (r.hourly != null) Object.assign(s,{ph:r.hourly});
          s.approx = false;
          if (typeof s.n === 'string' && /~\$[\d.]+/.test(s.n)) s.n = s.n.replace(/~\$[\d.]+/, '$' + r.price);
        }
      } catch (e) { await noteError(null, 'price:schedule', e, env); }
    }));
  }
  let images = [];
  if (hasTime(env, 8000)) {
    try {
      const live = await awsDiscoverAmis({ ...provider, region }, env, '24.04', 8);
      if (!live.error && Array.isArray(live.images) && live.images.length) images = live.images;
    } catch (e) { await noteError(null, 'aws:ami-discovery', e, env); }
  }
  if (!images.length) images = (AWS_AMIS[region] || []).map(a => ({ ...a }));
  if (!images.length || !sizes.length) return null;
  return { regions: [{ s: region, n: awsRegionName(region), location: resolveProviderLocation('aws', region) }], sizes, images };
}

return { fetchAwsCatalog };
}
