// ---------- لایهٔ آداپتور پرووایدر (مسیرهای خواندن) ----------
// سه خواندنی مشترک — فهرست سرورها با صفحه‌بندی کامل، کاتالوگ ساخت، و
// صورت‌حساب/موجودی — برای DO و Linode این‌جا زندگی می‌کنند. AWS پروتکل
// جداگانه (SigV4/XML و Cost Explorer) دارد و در worker می‌ماند.
// بدنهٔ درخواست‌ها، ترتیب صفحه‌ها، حالت‌های incomplete/truncated و متن خطاها
// عیناً از worker منتقل شده‌اند تا رفتار تغییر نکند؛ فقط نام‌ها به ctx تزریق
// می‌شوند تا این ماژول به worker وابسته (و دایره‌ای) نشود.

// Image collections are paginated (DO 200 per page, Linode 500) and the
// curated catalog looks up named slugs, so reading only page 1 silently drops
// OS images once an account holds more than one page of private/shared images.
// Follow the provider's own continuation signal, bounded by a page cap.
async function collectImages({ request, path, listKey, next, pageSize, maxPages }) {
  const images = [];
  for (let page = 1; page <= maxPages; page++) {
    const r = await request(path(page, pageSize));
    if (!r || r.error || !Array.isArray(r[listKey])) return page === 1 ? { error: true } : { images, truncated: true };
    images.push(...r[listKey]);
    if (!next(r, page)) return { images, truncated: false };
  }
  return { images, truncated: true };
}

export function inventoryReadReason(result) {
  const status = result.status || result.pageError;
  if (status === 401) return 'unauthorized';
  if (status === 403) return 'permission-denied';
  if (status === 429) return 'rate-limited';
  if (result.budget || result.timeout) return 'time-budget';
  if (result.malformed) return 'invalid-response';
  if (result.truncated) return 'truncated';
  return result.pageError ? 'partial-pages' : 'read-failed';
}

const DO_ADAPTER = {
  type: 'do',

  async catalog({ request, curate }) {
    // Official v2 reference: /v2/sizes takes only `per_page` and `page`, and a
    // size carries ONE `price_monthly`/`price_hourly` pair (prices are not
    // quoted per region). Do not fan out /sizes?region=… — that filter does not
    // exist, so every probe would return the same global list.
    const [regRes, sizeRes, distRes, appRes] = await Promise.all([
      request('/regions?per_page=200'),
      request('/sizes?per_page=200'),
      collectImages({
        request, listKey: 'images', pageSize: 200, maxPages: 2,
        path: (page, size) => `/images?type=distribution&per_page=${size}&page=${page}`,
        next: r => !!(r.links && r.links.pages && r.links.pages.next),
      }),
      collectImages({
        request, listKey: 'images', pageSize: 200, maxPages: 3,
        path: (page, size) => `/images?type=application&per_page=${size}&page=${page}`,
        next: r => !!(r.links && r.links.pages && r.links.pages.next),
      }),
    ]);
    if (regRes.error || sizeRes.error || distRes.error || appRes.error) return null;
    const regions = curate.regions(regRes.regions);
    const sizes = curate.sizes(sizeRes.sizes);
    const images = curate.images(distRes.images, appRes.images);
    const createImages = curate.createImages?.(distRes.images, appRes.images, images);
    const botImages = images.length ? images : (createImages || []).slice(0, 1);
    if (!regions.length || !sizes.length || !botImages.length) return null;
    return { regions, sizes, images: botImages, ...(createImages ? { createImages } : {}),
      ...(distRes.truncated || appRes.truncated ? { imagesPartial: true } : {}) };
  },

  async listAll({ request, hasTime, maxPages, pageSize }) {
    const out = [];
    const seen = new Set();
    let total = null;
    for (let page = 1; page <= maxPages; page++) {
      if (!hasTime(8000)) return { ok: true, droplets: out, meta: { total: total == null ? out.length : total }, incomplete: true, budget: true };
      const r = await request(`/droplets?per_page=${pageSize}&page=${page}`);
      // Page-1 failure stays a hard error (existing fail-closed path: no state
      // touched). Only later-page failures degrade to incomplete-partial.
      if (page === 1 && (!r || r.error || !Array.isArray(r.droplets))) {
        return { error: true, status: r?.status || 0, malformed: !r?.error, budget: !!r?.timeout, message: r?.message || '❌ خطا در دریافت لیست.' };
      }
      if (r?.error) return { ok: true, droplets: out, meta: { total: total == null ? out.length : total }, incomplete: true, pageError: r.status || true };
      if (!r || !Array.isArray(r.droplets)) return { ok: true, droplets: out, meta: { total: total == null ? out.length : total }, incomplete: true, malformed: true };
      for (const d of r.droplets) {
        const id = d && (d.id ?? d.slug);
        if (id != null) { if (seen.has(id)) continue; seen.add(id); }
        out.push(d);
      }
      const mTotal = Number(r.meta && r.meta.total);
      if (Number.isFinite(mTotal)) total = mTotal;
      const next = r.links && r.links.pages && r.links.pages.next;
      // The provider's `next` link is the authoritative continuation signal;
      // `total` is advisory (stale under mid-scan deletion, inflated by
      // cross-page duplicates which are collapsed above). Natural termination
      // (no next) is complete even if the advisory total disagrees.
      if (!next) break;
      if (page === maxPages) return { ok: true, droplets: out, meta: { total: total == null ? out.length : total }, incomplete: true, truncated: true };
    }
    return { ok: true, droplets: out, meta: { total: total == null ? out.length : total }, incomplete: false };
  },

  async loadServers({ provider, env, request, price, format, normalize, mapLimit, hasTime, traffic, doTrafficMeta, skippedDoTraffic, max, maxPages, pageSize }) {
    const r = await DO_ADAPTER.listAll({ request, hasTime: at => hasTime(env, at), maxPages, pageSize });
    if (r.error || !Array.isArray(r.droplets) || [401,403].includes(r.pageError) ||
        (!r.droplets.length && (r.budget || r.malformed || r.pageError))) {
      return { servers: [], partial: inventoryReadReason(r), connected: false };
    }
    const primary = r.droplets.slice(0, max);
    const formatted = await mapLimit(primary, 4, async d => {
      const norm = normalize(d, 'do');
      if (norm.priceMonthly == null || norm.priceHourly == null) {
        const pr = await price(norm.plan, norm.region);
        if (pr.price != null) { norm.priceMonthly = pr.price; norm.priceApprox = pr.approx === true; }
        if (pr.hourly != null) norm.priceHourly = pr.hourly;
      }
      const tf = hasTime(env, 2500) ? await traffic.do(d.id, norm.createdAt) : skippedDoTraffic('budget-exhausted', norm.createdAt);
      // Phase 8.7: unknown traffic stays null (never 0, never a guessed
      // quota). The plan transfer allowance is only real when the live API
      // provides it; a measured zero stays zero.
      let usedGb = null;
      if (tf && !tf.error && !tf.unavailable && tf.usedBytes != null) {
        usedGb = Number((tf.usedBytes / 1073741824).toFixed(2));
      }
      // Team accrued quota cannot be inferred from a current plan's monthly
      // allowance; billing display uses GiB (2^30 bytes).
      const srv = format(norm, provider);
      srv.trafficUsedGB = usedGb;
      srv.trafficQuotaGB = null;
      srv.trafficDisplay = usedGb != null ? `${usedGb} GiB (تخمین بازهٔ مشاهده‌شده)` : null;
      srv.trafficMeta = doTrafficMeta(tf);
      return srv;
    });
    // Servers beyond the enrichment cap still list (specs/prices), only
    // traffic stays unknown (null) — never a fake zero.
    const rest = r.droplets.slice(max);
    const restFormatted = await Promise.all(rest.map(async d => {
      const norm = normalize(d, 'do');
      if (norm.priceMonthly == null || norm.priceHourly == null) {
        const pr = await price(norm.plan, norm.region);
        if (pr.price != null) { norm.priceMonthly = pr.price; norm.priceApprox = pr.approx === true; }
        if (pr.hourly != null) norm.priceHourly = pr.hourly;
      }
      return { ...format(norm, provider), trafficMeta: doTrafficMeta(skippedDoTraffic('enrichment-limit', norm.createdAt)) };
    }));
    return { servers: [...formatted, ...restFormatted], partial: r.incomplete ? inventoryReadReason(r) : null, connected: true };
  },

  async balance({ request, probePrepay = true }) {
    const r = await request('/customers/my/balance');
    // Phase 8.9: prepayment credit has its own authoritative source.
    // /prepayment_config returns {config, status}; older setups may only serve
    // /prepayment_status. Either feeds billing prepay; failure leaves prepay
    // null (unknown, never $0) without failing the balance read.
    let prepay = null;
    if (!r.error && probePrepay) {
      try {
        // Auxiliary probe: fail fast (no 5xx retry) so billing never waits on
        // prepayment endpoints; absence leaves prepay null (unknown).
        const pc = await request('/customers/my/prepayment_config', 'GET', null, null, { retry: false });
        if (!pc.error) prepay = pc;
        else {
          const ps = await request('/customers/my/prepayment_status', 'GET', null, null, { retry: false });
          if (!ps.error) prepay = ps;
        }
      } catch {}
    }
    return {
      error: !!r.error,
      message: r.message,
      input: { ...r, prepay },
      mtd: parseFloat(r.month_to_date_usage),
      owed: parseFloat(r.account_balance),
      generatedAt: r.generated_at || null,
    };
  },

  async billing({ provider, request, nowISO, normalize }) {
    const b = await DO_ADAPTER.balance({ request });
    const snap = b.error
      ? normalize('do', null, { nowISO, error: b.message || 'unavailable' })
      : normalize('do', b.input, { nowISO });
    snap.providerId = provider.id;
    snap.providerName = provider.name || 'DO';
    return { snapshot: snap };
  },
};

const LINODE_ADAPTER = {
  type: 'linode',

  async catalog({ request, curate }) {
    // An authenticated /v4/images response mixes public (linode/*), private
    // (private/*) and shared (shared/*) images; the catalog only curates the
    // public ones, which can sit past page 1. page_size max is 500.
    const [regRes, typeRes, imgRes] = await Promise.all([
      request('/regions?page_size=200'),
      request('/linode/types?page_size=200'),
      collectImages({
        request, listKey: 'data', pageSize: 500, maxPages: 3,
        path: (page, size) => `/images?page_size=${size}&page=${page}`,
        next: (r, page) => Number(r.pages) > page,
      }),
    ]);
    if (regRes.error || typeRes.error || imgRes.error) return null;
    const regions = curate.regions(regRes.data);
    const sizes = curate.sizes(typeRes.data);
    const hourlySizes = curate.hourlySizes?.(typeRes.data);
    const images = curate.images(imgRes.images);
    const createImages = curate.createImages?.(imgRes.images, images);
    const botImages = images.length ? images : (createImages || []).slice(0, 1);
    if (!regions.length || (!sizes.length && !hourlySizes?.length) || !botImages.length) return null;
    return { regions, sizes, ...(hourlySizes?.length ? { hourlySizes } : {}), images: botImages, ...(createImages ? { createImages } : {}),
      ...(imgRes.truncated ? { imagesPartial: true } : {}) };
  },

  async listAll({ request, hasTime, maxPages, pageSize }) {
    const out = [];
    const seen = new Set();
    for (let page = 1; page <= maxPages; page++) {
      if (!hasTime(8000)) return { ok: true, data: out, page: 1, pages: page, results: out.length, incomplete: true, budget: true };
      const r = await request(`/linode/instances?page_size=${pageSize}&page=${page}`);
      if (page === 1 && (!r || r.error || !Array.isArray(r.data))) {
        return { error: true, status: r?.status || 0, malformed: !r?.error, budget: !!r?.timeout, message: r?.message || '❌ خطا در دریافت لیست.' };
      }
      if (r?.error) return { ok: true, data: out, page: 1, pages: page, results: out.length, incomplete: true, pageError: r.status || true };
      if (!r || !Array.isArray(r.data)) return { ok: true, data: out, page: 1, pages: page, results: out.length, incomplete: true, malformed: true };
      for (const d of r.data) {
        const id = d && (d.id ?? d.label);
        if (id != null) { if (seen.has(id)) continue; seen.add(id); }
        out.push(d);
      }
      const pages = Number(r.pages);
      if (!Number.isFinite(pages) || pages < 1) return { ok: true, data: out, page: 1, pages: page, results: out.length, incomplete: true, malformed: true };
      if (page >= pages) return { ok: true, data: out, page: 1, pages, results: out.length, incomplete: false };
    }
    return { ok: true, data: out, page: 1, pages: maxPages + 1, results: out.length, incomplete: true, truncated: true };
  },

  async loadServers({ provider, env, request, price, format, normalize, mapLimit, hasTime, traffic, max, maxPages, pageSize }) {
    const r = await LINODE_ADAPTER.listAll({ request, hasTime: at => hasTime(env, at), maxPages, pageSize });
    if (r.error || !Array.isArray(r.data) || [401,403].includes(r.pageError) ||
        (!r.data.length && (r.budget || r.malformed || r.pageError))) {
      return { servers: [], partial: inventoryReadReason(r), connected: false };
    }
    const primary = r.data.slice(0, max);
    const formatted = await mapLimit(primary, 4, async d => {
      const norm = normalize(d, 'linode');
      if (norm.priceMonthly == null || norm.priceHourly == null) {
        const pr = await price(norm.plan, norm.region);
        if (pr.price != null) { norm.priceMonthly = pr.price; norm.priceApprox = pr.approx === true; }
        if (pr.hourly != null) norm.priceHourly = pr.hourly;
      }
      let tf = null;
      if (hasTime(env, 2500)) tf = await traffic.linode(d.id);
      // Phase 8.7: unknown traffic stays null (never 0, never 1000 GB).
      // A measured zero stays zero. The endpoint's `used` is BYTES while
      // `quota` is GB; getLinodeTraffic returns both on one scale.
      let usedGb = null;
      let quotaGb = null;
      if (tf && !tf.error && tf.usedGb != null) usedGb = tf.usedGb;
      if (tf && !tf.error && tf.quotaGb != null) quotaGb = tf.quotaGb;
      const srv = format(norm, provider);
      srv.trafficUsedGB = usedGb;
      srv.trafficQuotaGB = quotaGb;
      srv.trafficDisplay = usedGb != null && quotaGb != null ? `${usedGb} GiB / ${quotaGb} GiB` : (usedGb != null ? `${usedGb} GiB` : null);
      return srv;
    });
    const rest = r.data.slice(max);
    const restFormatted = await Promise.all(rest.map(async d => {
      const norm = normalize(d, 'linode');
      if (norm.priceMonthly == null || norm.priceHourly == null) {
        const pr = await price(norm.plan, norm.region);
        if (pr.price != null) { norm.priceMonthly = pr.price; norm.priceApprox = pr.approx === true; }
        if (pr.hourly != null) norm.priceHourly = pr.hourly;
      }
      return format(norm, provider);
    }));
    return { servers: [...formatted, ...restFormatted], partial: r.incomplete ? inventoryReadReason(r) : null, connected: true };
  },

  async balance({ request, transfer }) {
    const r = await request('/account');
    const tr = transfer ? await transfer() : null;
    return {
      error: !!r.error,
      message: r.message,
      input: r,
      transfer: tr,
      mtd: parseFloat(r.balance_uninvoiced),
      owed: parseFloat(r.balance),
      generatedAt: r.updated || null,
    };
  },

  async billing({ provider, request, nowISO, normalize, transfer }) {
    const b = await LINODE_ADAPTER.balance({ request, transfer });
    const snap = b.error
      ? normalize('linode', null, { nowISO, error: b.message || 'unavailable' })
      : normalize('linode', { ...b.input, transfer: b.transfer }, { nowISO });
    snap.providerId = provider.id;
    snap.providerName = provider.name || 'Linode';
    return { snapshot: snap };
  },
};

const ADAPTERS = Object.freeze({ do: DO_ADAPTER, linode: LINODE_ADAPTER });

export function readAdapterFor(type) {
  return Object.hasOwn(ADAPTERS, type) ? ADAPTERS[type] : null;
}

export const READ_ADAPTER_TYPES = Object.freeze(Object.keys(ADAPTERS));
