export function createLinodeAvailability({ safeKvGet, noteError, apiRequest, safeKvPut, LINODE_AVAIL_TTL, resolveProviderLocation, escapeHtml }){
// ---------- موجودبودن پلن Linode در هر منطقه ----------
// /linode/types هیچ فهرست موجودبودن به تفکیک منطقه ندارد؛ /regions/availability
// دارد ({region, plan, available}). این endpoint فقط وقتی پرسیده می‌شود که ساخت
// با خطای 4xx رد شده باشد، و پاسخش کش می‌شود؛ پس مسیر موفق هیچ درخواست اضافه‌ای
// نمی‌دهد و در عوض خطای مبهم «خطا (400)» به یک حکم واقعی تبدیل می‌شود.
async function linodeRegionalPlans(provider, region, env) {
  if (!/^[a-z0-9-]{1,64}$/.test(region)) return null;
  const key = 'lnregion_' + provider.id + '_' + region;
  const cached = await safeKvGet(key, env);
  if (cached) {
    try {
      const value = JSON.parse(cached);
      if (Array.isArray(value.available) && Array.isArray(value.unavailable)) return value;
    } catch (err) { await noteError(null, 'linode:region-plans', err, env); }
  }
  const response = await apiRequest(provider, '/regions/'+region+'/availability', 'GET', null, env);
  if (!Array.isArray(response.data)) return null;
  const rows = response.data.filter(row=>row?.region===region && typeof row.plan==='string' && typeof row.available==='boolean');
  if (!rows.length) return null;
  const availability = {
    available: rows.filter(row=>row.available).map(row=>row.plan),
    unavailable: rows.filter(row=>!row.available).map(row=>row.plan)
  };
  await safeKvPut(key, JSON.stringify(availability), env, 90);
  return availability;
}

function linodeAvailKey(providerId, plan) { return `lnavail_${providerId}_${plan}`; }
async function linodePlanAvailability(provider, plan, env) {
  if (!provider || provider.type !== 'linode' || provider.tokenError || !plan) return null;
  const key = linodeAvailKey(provider.id, plan);
  const cached = await safeKvGet(key, env);
  if (cached) {
    try {
      const c = JSON.parse(cached);
      if (c && Number.isFinite(c.at) && Array.isArray(c.yes) && Array.isArray(c.no)) {
        return { yes: new Set(c.yes), no: new Set(c.no), checkedAt: c.at };
      }
    } catch (e) { await noteError(null, 'linode:availability-cache', e, env); }
  }
  const r = await apiRequest(provider, '/regions/availability?page_size=500', 'GET', null, env, { 'X-Filter': JSON.stringify({ plan: String(plan) }) });
  if (r.error || !Array.isArray(r.data)) return null;
  const yes = new Set(), no = new Set();
  for (const row of r.data) {
    if (!row || String(row.plan) !== String(plan)) continue;
    const region = String(row.region || '');
    if (!region) continue;
    if (row.available === true) yes.add(region);
    else if (row.available === false) no.add(region);
  }
  // پاسخ آمده ولی درباره‌ی همین پلن چیزی نگفته: نامعلوم، نه «موجود» و نه «موجود نیست».
  if (!yes.size && !no.size) return null;
  const checkedAt = Date.now();
  await safeKvPut(key, JSON.stringify({ at: checkedAt, yes: [...yes], no: [...no] }), env, LINODE_AVAIL_TTL);
  return { yes, no, checkedAt };
}
// فقط وقتی حکم «در این منطقه نیست» از API آمده باشد مقدار برمی‌گرداند؛ در هر
// حالت دیگری null است تا خطای اصلی دست‌نخورده بماند (هیچ حدسی زده نمی‌شود).
async function linodeRegionConflict(provider, plan, regionSlug, cat, env) {
  if (!plan || !regionSlug) return null;
  const avail = await linodePlanAvailability(provider, plan, env);
  if (!avail || !avail.no.has(String(regionSlug))) return null;
  const catRegions = cat && Array.isArray(cat.regions) ? cat.regions : [];
  const regionRec = slug => catRegions.find(x => x && String(x.s) === String(slug)) || null;
  const planRec = cat && Array.isArray(cat.sizes) ? cat.sizes.find(x => x && String(x.s) === String(plan)) : null;
  const hereLoc = resolveProviderLocation('linode', regionSlug);
  const same = [], other = [];
  for (const slug of avail.yes) {
    const rec = regionRec(slug);
    if (!rec) continue; // منطقه‌ای که کاتالوگ همین حساب نشان نمی‌دهد پیشنهاد نمی‌شود
    const item = { s: slug, n: rec.n || slug };
    (resolveProviderLocation('linode', slug).continent === hereLoc.continent ? same : other).push(item);
  }
  return {
    plan,
    planLabel: planRec ? planRec.n : plan,
    regionSlug: String(regionSlug),
    regionLabel: (regionRec(regionSlug) || {}).n || String(regionSlug),
    alternatives: [...same, ...other],
    checkedAt: avail.checkedAt
  };
}
function linodeConflictBotText(c, limit = 6) {
  const alts = c.alternatives.slice(0, limit);
  let out = `❌ ساخت سرور ناموفق بود.\n\n🧩 پلن: <b>${escapeHtml(c.planLabel)}</b>\n📍 منطقه: <b>${escapeHtml(c.regionLabel)}</b>\n\nاین پلن در این منطقه ارائه نمی‌شود (تأیید از API لینود).`;
  if (alts.length) {
    out += `\n\n✅ همین پلن در این مناطق ارائه می‌شود:\n${alts.map(a => `• ${escapeHtml(a.n)} — <code>${escapeHtml(a.s)}</code>`).join('\n')}`;
    out += `\n\nاز «➕ تلاش مجدد» همین پلن را در یکی از این مناطق انتخاب کنید.`;
  } else {
    out += `\n\nℹ️ منطقهٔ دیگری با همین پلن در کاتالوگ این حساب پیدا نشد؛ پلن دیگری انتخاب کنید.`;
  }
  return out;
}
// نسخهٔ یک‌خطی برای پیام JSON پنل (بدون HTML).
function linodeConflictShortText(c, limit = 4) {
  const alts = c.alternatives.slice(0, limit);
  const list = alts.length ? alts.map(a => `${a.n} (${a.s})`).join('، ') : 'پیدا نشد';
  return `پلن «${c.planLabel}» در منطقهٔ ${c.regionLabel} ارائه نمی‌شود؛ مناطق جایگزین با همین پلن: ${list}`;
}

return { linodeRegionalPlans, linodeRegionConflict, linodeConflictShortText, linodeConflictBotText, linodeAvailKey, linodePlanAvailability };
}
