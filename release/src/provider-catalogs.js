import { readAdapterFor } from './provider-read.js';
import { doCreateImages, linodeCreateImages } from './catalog-images.js';
import { withCatalogLocation } from './provider-locations.js';

export function createProviderCatalogs({ fetchAwsCatalog, apiRequest, hasTime, curateDoRegions, curateDoSizes, curateDoImages, curateLinodeRegions, curateLinodeTypes, curateLinodeImages, safeKvGet, noteError, safeKvPut, CATALOG_TTL, awsFallbackCatalog, FALLBACK_CATALOGS }){
async function fetchCatalog(provider, env) {
  try {
    if (provider.type === 'aws') return fetchAwsCatalog(provider, env);
    const adapter = readAdapterFor(provider.type);
    if (!adapter) return null;
    return await adapter.catalog({
      request: (path, method = 'GET', body = null, extra = null, opts = null) => apiRequest(provider, path, method, body, env, extra, opts),
      hasTime: at => hasTime(env, at),
      curate: provider.type === 'do'
        ? { regions: curateDoRegions, sizes: curateDoSizes, images: curateDoImages, createImages: doCreateImages }
        : { regions: curateLinodeRegions, sizes: curateLinodeTypes, hourlySizes: types=>curateLinodeTypes(types,true), images: curateLinodeImages, createImages: linodeCreateImages }
    });
  } catch (e) {
    console.error('fetchCatalog error:', e.message);
    return null;
  }
}
async function getCatalog(provider, env) {
  if (!provider) return null;
  const awsCatSuffix = provider.type === 'aws' ? `_${provider.region}` : '';
  const key = `catalog5_${provider.type}_${provider.id}${awsCatSuffix}`; // کش جدا برای هر دیتاسنتر (فرمت ۵؛ برای AWS شامل ریجن فعال)
  const cached = await safeKvGet(key, env);
  if (cached) {
    try {
      const c = JSON.parse(cached);
      if (c && Array.isArray(c.regions) && c.regions.length) {
        // Catalogs cached before the region_prices fix carry a region allowlist
        // built from a price-exception list. Strip it on read so a stale hour
        // of cache cannot keep hiding plans from locations.
        if (provider.type === 'linode' && Array.isArray(c.sizes)) {
          for (const s of c.sizes) if (s && s.rg) delete s.rg;
        }
        return c;
      }
    } catch (e) { await noteError(null, 'catalog:cache', e, env); }
  }
  const cat = hasTime(env, 8000) ? await fetchCatalog(provider, env) : null;
  if (cat) {
    await safeKvPut(key, JSON.stringify(cat), env, CATALOG_TTL);
    return cat;
  }
  if (provider.type === 'aws') return awsFallbackCatalog(provider.region);
  const fb = FALLBACK_CATALOGS[provider.type] || null;
  if (!fb) return null;
  return { ...fb, regions: (fb.regions || []).map(r => withCatalogLocation(provider.type, r)) };
}

return { getCatalog };
}
