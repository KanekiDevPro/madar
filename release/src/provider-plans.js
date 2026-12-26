export function createProviderPlans({ resolveProviderLocation, DEDICATED_SUB, MAX_SIZE_PRICE, SIZE_FAMILIES, familyFromSlug, SIZES_PER_FAMILY, familyInfo, gbLabel, imageEmoji, LINODE_CLASS_FAMILY }){
function curateDoRegions(regions) {
  return (regions || []).filter(r => r && r.available && r.slug).map(r => ({ s: r.slug, n: `${resolveProviderLocation('do', r.slug).flag} ${r.name || r.slug}`.trim(), location: resolveProviderLocation('do', r.slug, { name: r.name }) }));
}
function dedicatedSubLabel(slug) {
  const s = String(slug || '').toLowerCase();
  const pref = Object.keys(DEDICATED_SUB).sort((a, b) => b.length - a.length).find(p => s.startsWith(p + '-') || s === p);
  if (pref) return DEDICATED_SUB[pref];
  const short = s.split('-')[0] || '';
  return short ? `${short.toUpperCase()} ` : '';
}
// همه‌ی پلن‌های API بدون حذف کلاس خاصی؛ فقط رکوردهای نامعتبر (بدون قیمت/بدون vCPU) کنار می‌روند.
// سایزی که available=false دارد ولی لیست ریجن دارد هم نگه داشته می‌شود (در بعضی ریجن‌ها موجود است؛
// فیلتر ریجن در نمایش اعمال می‌شود). سایزهای DO همراه با لیست ریجن‌های مجاز (rg) ذخیره می‌شوند.
function curateDoSizes(sizes) {
  const usable = (sizes || []).filter(x => x && x.slug && typeof x.price_monthly === 'number'
    && x.price_monthly > 0 && x.price_monthly <= MAX_SIZE_PRICE && x.vcpus > 0
    && (x.available || (Array.isArray(x.regions) && x.regions.length)));
  const picked = [];
  for (const f of Object.keys(SIZE_FAMILIES.do)) {
    const fam = usable.filter(x => familyFromSlug('do', x.slug) === f).sort((a, b) => a.price_monthly - b.price_monthly || a.vcpus - b.vcpus);
    if (f === 'd') {
      // در خانواده‌ی اختصاصی، ترکیبی از c-/g-/m- (هر زیرگروه حداقل یکی) تا تنوع حفظ شود؛
      // پیشوندهای ناشناخته‌ی آینده در سبد x نگه داشته می‌شوند تا هیچ سایزی حذف نشود
      const groups = { c: [], g: [], m: [], x: [] };
      for (const x of fam) { const k = x.slug[0]; if (groups[k]) groups[k].push(x); else groups.x.push(x); }
      let i = 0;
      while (picked.filter(x => familyFromSlug('do', x.slug) === 'd').length < SIZES_PER_FAMILY) {
        let added = false;
        for (const k of ['c', 'g', 'm', 'x']) { if (groups[k][i]) { picked.push(groups[k][i]); added = true; } }
        if (!added) break;
        i++;
      }
    } else {
      for (const x of fam.slice(0, SIZES_PER_FAMILY)) picked.push(x);
    }
  }
  return picked.map(x => {
    const f = familyFromSlug('do', x.slug);
    const icon = familyInfo('do', f).icon;
    let sub = '';
    if (f === 'd') sub = dedicatedSubLabel(x.slug);
    else if (f === 'o') sub = 'Storage-Opt ';
    else if (f === 'u') sub = 'GPU ';
    const diskType = (f === 'i' || f === 'a' || f === 'o' || f === 'u') ? 'NVMe' : 'SSD';
    return {
      s: x.slug, f, p: x.price_monthly, d: x.disk, tr: x.transfer, c: x.vcpus, m: x.memory,
      ph: (typeof x.price_hourly === 'number' && x.price_hourly > 0) ? x.price_hourly : undefined,
      n: `${icon} ${sub}${x.vcpus} vCPU | ${gbLabel(x.memory)} | ${x.disk}GB ${diskType} | $${x.price_monthly}/mo`,
      rg: Array.isArray(x.regions) ? x.regions : undefined
    };
  });
}
function curateDoImages(distImages, appImages) {
  const dist = (distImages || []).filter(i => i && i.status === 'available' && i.slug);
  const apps = (appImages || []).filter(i => i && i.status === 'available' && i.slug);
  const pref = ['ubuntu-24-04-x64', 'ubuntu-22-04-x64', 'debian-12-x64'];
  const out = [];
  for (const slug of pref) {
    const f = dist.find(i => i.slug === slug);
    if (f) out.push({ s: f.slug, n: `${imageEmoji(f.distribution)} ${String(f.name || slug).replace(/\s*x64$/i, '')}` });
  }
  const docker = apps.find(i => i.slug.startsWith('docker-'));
  if (docker) out.push({ s: docker.slug, n: '🐳 Docker 1-Click' });
  return out;
}
// فقط ریجن‌های core که Linode می‌پذیرند (ریجن‌های distributed پلن‌های عادی را رد می‌کنند) + پرچم با country حروف کوچک
function curateLinodeRegions(regions) {
  return (regions || [])
    .filter(r => r && r.id && (!r.site_type || r.site_type === 'core') && (!Array.isArray(r.capabilities) || r.capabilities.includes('Linodes')))
    .map(r => {
      const city = String(r.label || r.id).split(',')[0];
      const location = resolveProviderLocation('linode', r.id, { label: r.label, country: r.country });
      return { s: r.id, n: `${location.flag} ${city}`.trim(), location };
    });
}
// Phase 8.9: the Linode type response has shipped the base price under both
// `price` (current live shape) and `pricing` (older docs/SDKs). Read both so a
// shape change cannot silently zero out every plan price (the post-8.8 `—`).
function linodeTypePrice(t) {
  if (!t) return null;
  const p = (t.price && typeof t.price === 'object') ? t.price : ((t.pricing && typeof t.pricing === 'object') ? t.pricing : null);
  if (!p) return null;
  const monthly = Number(p.monthly);
  const hourly = p.hourly == null ? NaN : Number(p.hourly);
  if (p.monthly == null && Number.isFinite(hourly) && hourly > 0) return { monthly: null, hourly };
  if (!Number.isFinite(monthly) || monthly <= 0 || monthly > MAX_SIZE_PRICE) return null;
  return { monthly, hourly: Number.isFinite(hourly) && hourly >= 0 ? hourly : null };
}
// Phase 8.9: robust region_prices normalization. Accepts the documented array
// of {id, hourly, monthly}, an array of {region, price:{hourly,monthly}}, or a
// plain {regionId: {hourly,monthly}} map. Never invents a price.
function linodeRegionPrices(t) {
  const raw = t && t.region_prices;
  if (!raw) return null;
  const out = {};
  const put = (id, h, mo) => {
    if (!id) return;
    const monthly = Number(mo), hourly = h == null ? NaN : Number(h);
    out[String(id)] = {
      monthly: Number.isFinite(monthly) && monthly > 0 ? monthly : null,
      hourly: Number.isFinite(hourly) && hourly >= 0 ? hourly : null
    };
  };
  if (Array.isArray(raw)) {
    for (const r of raw) {
      if (!r || typeof r !== 'object') continue;
      const p = (r.price && typeof r.price === 'object') ? r.price : r;
      put(r.id || r.region, p.hourly, p.monthly);
    }
  } else if (typeof raw === 'object') {
    for (const [id, v] of Object.entries(raw)) {
      if (!v || typeof v !== 'object') continue;
      const p = (v.price && typeof v.price === 'object') ? v.price : v;
      put(id, p.hourly, p.monthly);
    }
  }
  const keys = Object.keys(out);
  return keys.length ? out : null;
}
function curateLinodeTypes(types, hourlyOnly = false) {
  // همه‌ی کلاس‌های پلن Linode پوشش داده می‌شوند (shared / dedicated / highmem / premium / gpu / metal / accelerated / ...).
  // به‌جای لیست سفید، فقط رکوردهای فاقد قیمت/vCPU حذف می‌شوند تا کلاس‌های جدید آینده هم بیایند.
  const usable = (types || []).filter(t => {
    const price = t?.class && t.id && t.vcpus > 0 ? linodeTypePrice(t) : null;
    return price && (price.monthly === null) === hourlyOnly;
  });
  const rateKey = hourlyOnly ? 'hourly' : 'monthly';
  // کلاس شناخته‌شده از روی جدول، کلاس جدید از روی slug — در هر صورت چیزی حذف نمی‌شود
  const classFamily = (cls, id) => LINODE_CLASS_FAMILY[cls] || familyFromSlug('linode', id || '');
  const picked = [];
  for (const f of Object.keys(SIZE_FAMILIES.linode)) {
    const fam = usable.filter(t => classFamily(t.class, t.id) === f).sort((a, b) => linodeTypePrice(a)[rateKey] - linodeTypePrice(b)[rateKey] || a.vcpus - b.vcpus);
    for (const t of fam.slice(0, SIZES_PER_FAMILY)) picked.push(t);
  }
  return picked.map(t => {
    const f = classFamily(t.class, t.id);
    const icon = familyInfo('linode', f).icon;
    const sub = t.class === 'nanode' ? 'Nanode ' : t.class === 'premium' ? 'Premium ' : (t.class === 'gpu' || t.class === 'accelerated') ? 'GPU ' : t.class === 'metal' ? 'Metal ' : '';
    // Phase 8.7: preserve the authoritative hourly price alongside monthly and
    // mark live provenance explicitly (approx:false, source live-api). Currency
    // is assumed USD (Linode bills in USD; no currency field in the response).
    const base = linodeTypePrice(t);
    const baseMonthly = base.monthly;
    const hourly = base.hourly;
    // region_prices lists ONLY the regions whose price differs from the base
    // price (price exceptions such as id-cgk), never every region that offers
    // the plan. It is a pricing override map, so it must not become a region
    // allowlist: doing that hid every base-priced plan in us-east, eu-central,
    // ... and the plan list looked incomplete per location. Availability stays
    // unknown here (fail OPEN downstream, the API rejects a truly unavailable
    // combination) and regionPrices is used only to quote the local price.
    const regionPrices = linodeRegionPrices(t) || undefined;
    return {
      s: t.id, f, p: baseMonthly, diskMB: t.disk, d: Math.round((t.disk || 0) / 1024), tr: t.transfer ? Number((t.transfer / 1000).toFixed(1)) : undefined, c: t.vcpus, m: t.memory,
      ph: hourly, priceMonthly: baseMonthly, priceHourly: hourly,
      regionPrices,
      currency: 'USD', currencySource: 'assumed-usd', approx: false, source: 'live-api',
      n: `${icon} ${sub}${t.vcpus} vCPU | ${gbLabel(t.memory)} | ${Math.round((t.disk || 0) / 1024)}GB | $${hourlyOnly ? hourly : baseMonthly}/${hourlyOnly ? 'h' : 'mo'}`
    };
  });
}
function curateLinodeImages(images) {
  const usable = (images || []).filter(i => i && !i.deprecated && i.status === 'available' && String(i.id || '').startsWith('linode/'));
  const pref = ['linode/ubuntu24.04', 'linode/ubuntu22.04', 'linode/debian12', 'linode/almalinux9', 'linode/rockylinux9'];
  const out = [];
  for (const slug of pref) {
    const f = usable.find(i => i.id === slug);
    if (f) out.push({ s: f.id, n: `${imageEmoji(f.label)} ${f.label || slug}` });
  }
  if (out.length < 2) {
    for (const f of usable.slice(0, 8)) {
      if (!out.find(o => o.s === f.id)) out.push({ s: f.id, n: `${imageEmoji(f.label)} ${f.label || f.id}` });
      if (out.length >= 8) break;
    }
  }
  return out;
}

return { curateDoRegions, curateDoSizes, curateDoImages, curateLinodeRegions, curateLinodeTypes, curateLinodeImages, linodeTypePrice, linodeRegionPrices };
}
