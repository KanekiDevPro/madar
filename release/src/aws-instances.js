import { parseInstancesXml, normalizeAwsError, parseSubnetsXml, parseSecurityGroupsXml, parseKeyPairsXml, parseImagesXml } from './aws-responses.js';

export function createAwsInstances({ ec2Query, isValidAwsInstanceId, awsTypeInfo, resolveProviderLocation, awsArchOfType, isValidSubnetId, isValidSgId, isValidKeyName, awsAutoOpenSgEnabled, noteError, awsEnsureOpenAllSg }){
// ---------- High-level EC2 operations ----------
async function awsDescribeInstances(provider, env, instanceIds, opts) {
  // instanceIds=null/empty = full scan with NextToken pagination (bounded by
  // opts.limit, default LIST parity 50). Explicit id lists keep the old
  // single-call shape — EC2 returns those directly without pagination.
  const ids = Array.isArray(instanceIds) ? instanceIds.filter(Boolean) : [];
  if (ids.length) {
    const params = {};
    ids.slice(0, 50).forEach((id, i) => { params[`InstanceId.${i + 1}`] = id; });
    const r = await ec2Query(provider, env, 'DescribeInstances', params);
    if (r.error) return r;
    return { ok: true, instances: parseInstancesXml(r.xml) };
  }
  const limit = Math.max(1, Math.min(1000, Number((opts && opts.limit) || 50)));
  return awsDescribeAllInstances(provider, env, limit);
}
// Full scan with NextToken pagination, up to limit+1 (the +1 only detects truncation).
// Cross-page duplicates (same instanceId repeated by EC2 across pages) are
// collapsed by instanceId so a repeated item can never double-count or cause
// a second mutation of the same resource (Phase 3 §4: 150-instance scenario).
async function awsDescribeAllInstances(provider, env, limit = 100) {
  const out = [];
  const seen = new Set();
  let token = null;
  for (let page = 0; page < 10; page++) {
    // AWS rejects MaxResults below 5 for DescribeInstances (InvalidParameterValue).
    const params = { 'MaxResults': String(Math.max(5, Math.min(100, limit + 1))) };
    if (token) params.NextToken = token;
    const r = await ec2Query(provider, env, 'DescribeInstances', params);
    if (r.error) return r;
    for (const inst of parseInstancesXml(r.xml)) {
      const id = inst && inst.instanceId;
      if (id) {
        if (seen.has(id)) continue;
        seen.add(id);
      }
      out.push(inst);
    }
    const m = r.xml.match(/<nextToken>([^<]*)<\/nextToken>/);
    token = m ? m[1].trim() : null;
    if (!token || out.length > limit) break;
  }
  return { ok: true, instances: out.slice(0, limit), truncated: out.length > limit || !!token, partialReason: token ? 'page-cap-or-resource-limit' : null };
}
// Paginated tag:Name scan for duplicate-name detection. Follows NextToken so a
// match beyond the first page is still found; bounded to 5 pages (reads only).
async function awsDescribeByName(provider, env, name) {
  const out = [];
  let token = null;
  for (let page = 0; page < 5; page++) {
    const params = { 'Filter.1.Name': 'tag:Name', 'Filter.1.Value.1': name, 'MaxResults': '100' };
    if (token) params.NextToken = token;
    const r = await ec2Query(provider, env, 'DescribeInstances', params);
    if (r.error) return r;
    out.push(...parseInstancesXml(r.xml));
    const m = r.xml.match(/<nextToken>([^<]*)<\/nextToken>/);
    token = m ? m[1].trim() : null;
    if (!token) break;
  }
  if (token) return {error:true,truncated:true,message:'جست‌وجوی نام تکراری کامل نشد. ساخت سرور متوقف شد.'};
  return { ok: true, instances: out };
}
async function awsDescribeInstance(provider, env, instanceId) {
  if (!isValidAwsInstanceId(instanceId)) return { error: true, message: '❌ شناسه نمونه AWS نامعتبر است.' };
  const r = await awsDescribeInstances(provider, env, [instanceId]);
  if (r.error) {
    if (r.code === 'InvalidInstanceID.NotFound' || r.code === 'InvalidInstanceIDNotFound' || r.code === 'InvalidInstanceID_NotFound') {
      return { error: true, status: 404, message: normalizeAwsError(r.code, '') };
    }
    return r;
  }
  const list = r.instances || [];
  // Strict identity: an explicit-id Describe must resolve to the requested
  // instance. Fall back to the single result only when EC2 returned exactly
  // one (the requested id) — never an arbitrary first element (Phase 3 §4/§8).
  const inst = list.find(x => x.instanceId === instanceId) || (list.length === 1 ? list[0] : undefined);
  if (!inst) return { error: true, status: 404, message: '❌ نمونه‌ای با این شناسه یافت نشد.' };
  return { ok: true, instance: inst };
}
// terminated → 'off' so monitoring first reports "turned off", then disappearance → "deleted"
function awsStateToStatus(state) {
  const s = String(state || '').toLowerCase();
  if (s === 'running') return 'active';
  if (s === 'stopped' || s === 'terminated' || s === 'shutting-down') return 'off';
  return s || 'pending';
}
function awsNormalize(inst, region) {
  const info = awsTypeInfo(inst.instanceType);
  const diskGb = null; // EBS sizes vary; resolved via DescribeVolumes on demand
  return {
    id: inst.instanceId, name: inst.name || inst.instanceId || 'N/A',
    status: awsStateToStatus(inst.state),
    rawState: inst.state || null,
    ip: inst.publicIp || null, ipv6: null,
    privateIp: inst.privateIp || null, publicDns: inst.publicDns || null,
    region: region || 'N/A', location: resolveProviderLocation('aws', region), az: inst.az || null,
    arch: inst.arch || awsArchOfType(inst.instanceType),
    plan: inst.instanceType || 'N/A', os: inst.imageId || 'N/A',
    ami: inst.imageId || null,
    cpu: info ? info.c : null, ram: info ? (info.m / 1024).toFixed(1) : null, disk: diskGb,
    backups: false, keyName: inst.keyName || null,
    subnetId: inst.subnetId || null, vpcId: inst.vpcId || null,
    priceMonthly: info ? info.p : null,
    createdAt: inst.launchTime || null
  };
}
const AWS_POLL_RESERVE_MS = 3500; // حداقل بودجه‌ی باقی‌مانده برای پیام نهایی تلگرام
const AWS_POLL_MAX_ITERS = 8;       // سقف Describe در هر اجرا (محدودیت ۵۰ ساب‌ریکوئست ورکر)
async function awsPollState(provider, env, instanceId, want, wantMs = 20000, pollMs = 4500) {
  const wants = Array.isArray(want) ? want : [want];
  const start = Date.now();
  for (let iter = 0; iter < AWS_POLL_MAX_ITERS; iter++) {
    const elapsed = Date.now() - start;
    const left = env && env.__deadline ? env.__deadline - Date.now() : (wantMs - elapsed);
    // خروج زودهنگام: بودجه‌ی کافی برای رندر پیام تلگرام بماند
    if (elapsed >= wantMs || left < AWS_POLL_RESERVE_MS + 1500) {
      return { error: true, timeout: true, message: '⏳ عملیات AWS بیش از حد طول کشید.' };
    }
    const r = await awsDescribeInstance(provider, env, instanceId);
    if (!r.error && wants.includes(String(r.instance.state || '').toLowerCase())) return { success: true, instance: r.instance };
    if (r.error && r.status && r.status < 500 && r.status !== 429 && r.status !== 404) return { error: true, message: r.message };
    if (iter < AWS_POLL_MAX_ITERS - 1) await new Promise(res => setTimeout(res, pollMs));
  }
  return { error: true, timeout: true, message: '⏳ عملیات AWS بیش از حد طول کشید.' };
}
// Network resolution: explicit provider config > env defaults > discovery (default VPC).
// Never creates VPCs or subnets. The all-traffic SG opt-in provisions only in
// the execution path (provision:true under runWithLock); read-only pre-checks
// pass provision:false and get a planned marker instead.
/** @returns {Promise<{ok?:boolean,error?:boolean,message?:string,subnetId?:string,sgPlanned?:boolean,subnets?:Array<{id:string}>,sgIds?:string[],keyName?:string,notes?:string[],keys?:Array<{name:string}>}>} */
async function awsResolveNetwork(provider, env, { provision = true } = {}) {
  const notes = [];
  let subnetId = provider.subnetId || String(env.AWS_SUBNET_ID || '').trim() || null;
  let sgIds = Array.isArray(provider.sgIds) && provider.sgIds.length ? provider.sgIds.slice()
    : String(env.AWS_SECURITY_GROUP_ID || '').split(',').map(s => s.trim()).filter(Boolean);
  let keyName = provider.keyName || String(env.AWS_KEY_NAME || '').trim() || null;
  if (subnetId && !isValidSubnetId(subnetId)) return { error: true, message: '❌ شناسه Subnet نامعتبر است.' };
  for (const g of sgIds) if (!isValidSgId(g)) return { error: true, message: '❌ شناسه Security Group نامعتبر است.' };
  if (keyName && !isValidKeyName(keyName)) return { error: true, message: '❌ نام Key Pair نامعتبر است.' };
  // Candidate subnets: every public subnet of the default VPC (multi-AZ retry pool).
  // Explicit subnetId stays primary; siblings are appended as fallbacks.
  let subnets = [];
  let vpcId = null;
  if (!subnetId || !sgIds.length || awsAutoOpenSgEnabled(env)) {
    const sn = await ec2Query(provider, env, 'DescribeSubnets', { 'Filter.1.Name': 'default-for-az', 'Filter.1.Value.1': 'true' });
    if (!sn.error) {
      const all = parseSubnetsXml(sn.xml);
      subnets = all.filter(s => s.mapPublic).concat(all.filter(s => !s.mapPublic));
      if (!subnetId && subnets.length) { subnetId = subnets[0].id; notes.push('auto-subnet'); }
      vpcId = ((subnets.find(s => s.id === subnetId) || subnets[0]) || {}).vpcId || null;
    }
  }
  if (subnetId) {
    if (!subnets.some(s => (s.id || s) === subnetId)) subnets.unshift({ id: subnetId, vpcId, az: null });
    if (!vpcId) {
      const one = await ec2Query(provider, env, 'DescribeSubnets', { 'SubnetId.1': subnetId });
      if (!one.error) vpcId = (parseSubnetsXml(one.xml)[0] || {}).vpcId || null;
    }
    if (subnets.length < 2 && vpcId) {
      try {
        const sib = await ec2Query(provider, env, 'DescribeSubnets', { 'Filter.1.Name': 'vpc-id', 'Filter.1.Value.1': vpcId });
        if (!sib.error) {
          for (const s of parseSubnetsXml(sib.xml)) {
            if (s.mapPublic && !subnets.some(x => (x.id || x) === s.id)) subnets.push(s);
          }
        }
      } catch (e) { await noteError(null, 'aws:subnets', e, env); }
    }
  }
  // All-traffic SG provisioning — ONLY with explicit admin opt-in (AWS_AUTO_OPEN_SG=true).
  if (awsAutoOpenSgEnabled(env)) {
    if (!vpcId) return { error: true, message: '❌ VPC برای ساخت Security Group مشخص نیست.' };
    if (!provision) {
      // Read-only pre-check (confirm screen): mutationGuard rejects mutating
      // calls outside runWithLock, so the SG is planned here, created later.
      notes.push('open-sg-planned');
    } else {
      const sg = await awsEnsureOpenAllSg(provider, env, vpcId);
      if (sg.error) return sg;
      sgIds = [sg.groupId];
      notes.push(sg.existed ? 'open-sg-exists' : 'open-sg-created');
    }
  } else if (!sgIds.length) {
    const sg = await ec2Query(provider, env, 'DescribeSecurityGroups', vpcId ? { 'Filter.1.Name': 'vpc-id', 'Filter.1.Value.1': vpcId } : {});
    if (!sg.error) {
      const groups = parseSecurityGroupsXml(sg.xml);
      // No arbitrary first-group fallback (Phase 4 §9): only the VPC's
      // group literally named 'default' is auto-attached. Anything else
      // requires explicit AWS_SECURITY_GROUP_ID — fail closed otherwise.
      const def = groups.find(g => g.name === 'default');
      if (def) { sgIds = [def.id]; notes.push('auto-sg'); }
    }
  }
  if (!subnetId) return { error: true, message: '❌ ساب‌نت مشخص نیست. AWS_SUBNET_ID را در Secrets تنظیم کنید.' };
  if (!sgIds.length && !notes.includes('open-sg-planned')) return { error: true, message: '❌ Security Group مشخص نیست. AWS_SECURITY_GROUP_ID را در Secrets تنظیم کنید.' };
  let allKeys = (keyName && isValidKeyName(keyName)) ? [keyName] : [];
  if (!keyName) {
    const kp = await ec2Query(provider, env, 'DescribeKeyPairs', {});
    if (!kp.error) {
      const keys = parseKeyPairsXml(kp.xml).map(k => k.name).filter(n => isValidKeyName(n)).slice(0, 20);
      allKeys = keys;
      // Deterministic selection (Phase 5 §10): EC2 key order is not a stable
      // contract, so an arbitrary keys[0] is never picked silently. A sole
      // key is unambiguous and auto-attached; with several, the admin picks
      // explicitly (wkc flow) or creation proceeds keyless (SSM).
      if (keys.length === 1) { keyName = keys[0]; notes.push('auto-key'); }
    }
  }
  return { ok: true, subnetId, subnets, sgIds, keyName, notes, keys: allKeys, sgPlanned: notes.includes('open-sg-planned') };
}
// Short button-safe AMI labels (Telegram callback buttons can't fit full image names).
// Returns {k (dedupe key per distro+release), label}. Unknown names fall back truncated.
function awsShortAmiName(rawName) {
  const n = String(rawName || '');
  let m = n.match(/ubuntu-(\w+)-(\d+\.\d+)/i);
  if (m) return { k: `ubuntu-${m[2]}`, label: `🟢 Ubuntu ${m[2]}` };
  m = n.match(/debian[^\d]*(\d+)/i);
  if (m) return { k: `debian-${m[1]}`, label: `🔴 Debian ${m[1]}` };
  m = n.match(/(almalinux|rocky)[^\d]*(\d+)/i);
  if (m) return { k: `${m[1].toLowerCase()}-${m[2]}`, label: `🟠 ${m[1][0].toUpperCase() + m[1].slice(1).toLowerCase()} ${m[2]}` };
  return { k: n.slice(0, 60), label: `💿 ${n.slice(0, 40)}` };
}
// Live AMI discovery (Canonical owner), newest Ubuntu server images first.
async function awsDiscoverAmis(provider, env, release = '24.04', limit = 6) {
  const params = {
    'Owner.1': '099720109477',
    'Filter.1.Name': 'name', 'Filter.1.Value.1': `ubuntu/images/hvm-ssd-gp3/ubuntu-*-${release}-amd64-server-*`,
    'Filter.2.Name': 'state', 'Filter.2.Value.1': 'available',
    'Filter.3.Name': 'virtualization-type', 'Filter.3.Value.1': 'hvm'
  };
  const r = await ec2Query(provider, env, 'DescribeImages', params);
  if (r.error) return r;
  // Newest build first (by YYYYMMDD in the image name); dedupe to one button per distro+release.
  const dateOf = (n) => { const m = String(n || '').match(/(\d{8})(?!.*\d)/); return m ? m[1] : ''; };
  const imgs = parseImagesXml(r.xml).sort((a, b) => dateOf(b.name).localeCompare(dateOf(a.name)) || (a.name < b.name ? 1 : -1));
  const seen = new Set();
  const out = [];
  for (const i of imgs) {
    const short = awsShortAmiName(i.name);
    if (seen.has(short.k)) continue;
    seen.add(short.k);
    out.push({ s: i.id, n: short.label, arch: i.arch || null });
    if (out.length >= limit) break;
  }
  return { ok: true, images: out };
}

return { awsDescribeAllInstances, awsNormalize, awsDescribeInstance, awsResolveNetwork, awsDiscoverAmis, awsDescribeInstances, awsDescribeByName, awsPollState };
}
