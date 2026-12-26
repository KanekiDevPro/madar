// Web and Telegram share provider request shapes. Telegram defers IP
// reconciliation to its background watcher and leaves backups unchanged.
export function yamlSingleQuoted(s) {
  return `'${String(s == null ? '' : s).replace(/'/g, "''")}'`;
}

// Reconcile نوعاً best-effort است: دادهٔ معتبر provider برنده است و
// پاسخ ساخت fallback می‌ماند؛ هیچ‌گاه موفقیت را به IP گره نمی‌زند.
async function reconcile(describe, id) {
  try {
    const det = await describe(id);
    return !det.error && det.id ? det : null;
  } catch {
    return null;
  }
}

const doAdapter = {
  type: 'do',
  async provision(ctx) {
    const { provider, names, region, size, image, secret, sshKey, ipv6, monitoring, backups, request, describe, audit, record } = ctx;
    const body = {
      region,
      size,
      image,
      monitoring: monitoring !== false,
      ipv6: ipv6 !== false,
    };
    if (!ctx.deferredIp) body.backups = backups === true;
    if (names.length > 1) body.names = names;
    else body.name = names[0];
    // Structured quoting (defense in depth; the charset policy already
    // excludes quotes, so this can never break YAML). The SSH key is written
    // whether or not a password was chosen: a key-only droplet must still be
    // reachable with that key.
    const keyBlock = sshKey ? `ssh_authorized_keys:\n  - ${yamlSingleQuoted(sshKey)}\n` : '';
    if (secret) {
      body.user_data = `#cloud-config\nchpasswd:\n  expire: false\n  users:\n    - name: root\n      password: ${yamlSingleQuoted(secret)}\n      type: text\nssh_pwauth: true\n${keyBlock}`;
    } else if (keyBlock) {
      body.user_data = `#cloud-config\n${keyBlock}`;
    }
    const res = await request('/droplets', 'POST', body);
    if (res.error) {
      return { abort: { message: res.message || 'خطا در ایجاد دراپلت DigitalOcean', unknown: !!res.unknown || !!res.timeout } };
    }
    const created = [];
    const droplets = res.droplets || (res.droplet ? [res.droplet] : []);
    for (const d of droplets) {
      // Phase 8.2 reconciliation: direct re-read of the created resource
      // (read-only, best-effort). Authoritative data wins.
      const re = ctx.deferredIp ? null : await reconcile(describe, d.id);
      const ip = re?.ip || d.networks?.v4?.find(n => n.type === 'public')?.ip_address || null;
      created.push({ id: d.id, name: re?.name || d.name, ip, provider: 'do', providerId: provider.id, region: record.region, size: record.size });
      await audit({ a: 'create', id: String(d.id), p: provider.type, to: record.size });
    }
    const returned = new Set(droplets.map(item => String(item.name || '').toLowerCase()));
    const failed = names.length > 1 ? names.filter(name => !returned.has(name.toLowerCase())).map(name => ({
      name, unknown:true, message:'وضعیت ساخت در پاسخ دیتاسنتر مشخص نیست. پیش از تلاش دوباره، حساب را بررسی کنید.'
    })) : [];
    return { created, failed };
  },
};

const linodeAdapter = {
  type: 'linode',
  async provision(ctx) {
    const { provider, names, region, size, image, secret, sshKey, backups, request, describe, audit, record } = ctx;
    const created = [];
    const failed = [];
    let conflict = null;
    for (const name of names) {
      const body = {
        label: name,
        region,
        type: size,
        image,
        root_pass: secret,
        booted: true,
        ...(ctx.deferredIp ? {} : { backups_enabled: backups === true }),
        ...(sshKey ? { authorized_keys: [sshKey] } : {}),
      };
      const res = await request('/linode/instances', 'POST', body);
      if (!res.error && res.id) {
        const re = ctx.deferredIp ? null : await reconcile(describe, res.id);
        created.push({ id: res.id, name: re?.name || res.label || name, ip: re?.ip || res.ipv4?.[0] || null, provider: 'linode', providerId: provider.id, region: record.region, size: record.size });
        await audit({ a: 'create', id: String(res.id), p: provider.type, to: record.size });
        continue;
      }
      // The plan/region conflict is resolved at most once per batch: the
      // answer is deterministic for the same region+plan, and a second lookup
      // would just repeat the same provider reads.
      if (!conflict && !res.timeout && !res.unknown && res.status >= 400 && res.status < 500) {
        conflict = await ctx.regionConflict();
      }
      failed.push({ name, message: conflict ? ctx.conflictShortText(conflict) : (res.message || 'ساخت ناموفق'), unknown: !!res.timeout || !!res.unknown });
      if (res.timeout || res.unknown) {
        // Never dispatch the rest of the batch after an uncertain member.
        for (const skipped of names.slice(names.indexOf(name) + 1)) failed.push({ name: skipped, message: 'با توجه به نامعلوم بودن نتیجهٔ مورد قبلی، درخواست ارسال نشد.', unknown: false, notDispatched: true });
        break;
      }
    }
    return { created, failed };
  },
};

const ADAPTERS = Object.freeze({ do: doAdapter, linode: linodeAdapter });

// A provider without an adapter cannot be created from the web panel; the
// caller must fail closed instead of guessing a request shape.
export function createAdapterFor(type) {
  return Object.hasOwn(ADAPTERS, type) ? ADAPTERS[type] : null;
}

export const CREATE_ADAPTER_TYPES = Object.freeze(Object.keys(ADAPTERS));

// Both entry points call this inside their create lease. Incomplete reads
// cannot establish uniqueness. Keep unrelated inventory out of the response.
export async function checkCreateNames(type,names,readInventory){
  const unavailable={ok:false,unavailable:true,message:'بررسی نام سرورها کامل نشد. درخواستی برای ساخت ارسال نشد. دوباره تلاش کنید.'};
  if(type!=='do'&&type!=='linode')return unavailable;
  let inventory;
  try{inventory=await readInventory();}catch{return unavailable;}
  if(!inventory?.ok||inventory.error||inventory.incomplete||inventory.truncated)return unavailable;
  const entries=type==='do'?inventory.droplets:inventory.data;
  if(!Array.isArray(entries))return unavailable;
  const requested=new Map(names.map(n=>[n.toLowerCase(),n]));
  if(!names.length||requested.size!==names.length)return unavailable;
  for(const item of entries){
    const label=type==='do'?item?.name:item?.label;
    if(typeof label!=='string'||!label.trim()||!/^\d+$/.test(String(item?.id)))return unavailable;
    const name=requested.get(label.trim().toLowerCase());
    if(name)return {ok:false,id:item.id,name,message:`سروری با نام ${name} از قبل وجود دارد. نام دیگری انتخاب کنید.`};
  }
  return {ok:true};
}
