
export function createAwsCatalog({ resolveProviderLocation }){
// =====================================================================================
// AWS EC2 adapter — Cloudflare Workers compatible (no Node APIs, no dependencies)
// Companion module to worker.js (V5). All secrets stay server-side (env only).
// Nothing here logs or returns AWS_SECRET_ACCESS_KEY.
// =====================================================================================

// ---------- Region allowlist ----------
const AWS_DEFAULT_REGION = 'eu-west-1';
const AWS_REGIONS = [
  { s: 'eu-west-1', n: '🇮🇪 ایرلند' },
  { s: 'eu-central-1', n: '🇩🇪 فرانکفورت' },
  { s: 'eu-west-2', n: '🇬🇧 لندن' },
  { s: 'eu-west-3', n: '🇫🇷 پاریس' },
  { s: 'eu-north-1', n: '🇸🇪 استکهلم' },
  { s: 'eu-south-1', n: '🇮🇹 میلان' },
  { s: 'us-east-1', n: '🇺🇸 ویرجینیا' },
  { s: 'us-east-2', n: '🇺🇸 اوهایو' },
  { s: 'us-west-1', n: '🇺🇸 کالیفرنیا' },
  { s: 'us-west-2', n: '🇺🇸 اورگن' },
  { s: 'ap-southeast-1', n: '🇸🇬 سنگاپور' },
  { s: 'ap-southeast-2', n: '🇦🇺 سیدنی' },
  { s: 'ap-northeast-1', n: '🇯🇵 توکیو' },
  { s: 'ap-northeast-2', n: '🇰🇷 سئول' },
  { s: 'ap-south-1', n: '🇮🇳 بمبئی' },
  { s: 'sa-east-1', n: '🇧🇷 سائوپائولو' },
  { s: 'ca-central-1', n: '🇨🇦 کانادا' },
  { s: 'af-south-1', n: '🇿🇦 کیپ‌تاون' },
  { s: 'me-south-1', n: '🇧🇭 بحرین' },
  { s: 'me-central-1', n: '🇦🇪 امارات' }
];
const AWS_REGION_SET = new Set(AWS_REGIONS.map(r => r.s));
function isValidAwsRegion(s) { return AWS_REGION_SET.has(String(s || '')); }
function awsRegionName(s) { const f = AWS_REGIONS.find(r => r.s === s); return f ? f.n : String(s || '—'); }

// ---------- Instance-type catalog (hardcoded) ----------
// NOTE: no live DescribeInstanceTypes discovery is implemented — this static table is the
// single source of truth for plans/prices, validated only against user-selected slugs.
// p = approximate $/month (on-demand hourly * 730), m = RAM in MB, c = vCPU
const AWS_FAMILIES = {
  b: { icon: '⚡️', n: 'Burstable (T3/T2)', d: 'CPU اعتباری؛ ارزان برای بارهای کم‌مصرف و ناپیوسته' },
  g: { icon: '💎', n: 'General Purpose (M5/M6i)', d: 'تعادل CPU/RAM؛ مناسب کارهای عمومی سرور' },
  c: { icon: '🚀', n: 'Compute-Optimized (C5/C6g)', d: 'CPU قوی نسبت به RAM؛ مناسب پردازش و API' },
  r: { icon: '🧠', n: 'Memory-Optimized (R5)', d: 'RAM زیاد نسبت به CPU؛ مناسب دیتابیس و کش' }
};
const AWS_INSTANCE_TYPES = [
  { s: 't3.nano', f: 'b', arch: 'x86_64', c: 2, m: 512, p: 3.8, n: '⚡️ t3.nano | 2 vCPU | 0.5GB | ~$3.8/mo' },
  { s: 't3.micro', f: 'b', arch: 'x86_64', c: 2, m: 1024, p: 7.6, n: '⚡️ t3.micro | 2 vCPU | 1GB | ~$7.6/mo' },
  { s: 't3.small', f: 'b', arch: 'x86_64', c: 2, m: 2048, p: 15.2, n: '⚡️ t3.small | 2 vCPU | 2GB | ~$15.2/mo' },
  { s: 't3.medium', f: 'b', arch: 'x86_64', c: 2, m: 4096, p: 30.4, n: '⚡️ t3.medium | 2 vCPU | 4GB | ~$30.4/mo' },
  { s: 't3.large', f: 'b', arch: 'x86_64', c: 2, m: 8192, p: 60.7, n: '⚡️ t3.large | 2 vCPU | 8GB | ~$60.7/mo' },
  { s: 't3.xlarge', f: 'b', arch: 'x86_64', c: 4, m: 16384, p: 121.5, n: '⚡️ t3.xlarge | 4 vCPU | 16GB | ~$121.5/mo' },
  { s: 't2.micro', f: 'b', arch: 'x86_64', c: 1, m: 1024, p: 8.5, n: '⚡️ t2.micro | 1 vCPU | 1GB | ~$8.5/mo' },
  { s: 't2.small', f: 'b', arch: 'x86_64', c: 1, m: 2048, p: 17.0, n: '⚡️ t2.small | 1 vCPU | 2GB | ~$17/mo' },
  { s: 'm5.large', f: 'g', arch: 'x86_64', c: 2, m: 8192, p: 70.1, n: '💎 m5.large | 2 vCPU | 8GB | ~$70.1/mo' },
  { s: 'm5.xlarge', f: 'g', arch: 'x86_64', c: 4, m: 16384, p: 140.2, n: '💎 m5.xlarge | 4 vCPU | 16GB | ~$140.2/mo' },
  { s: 'm5.2xlarge', f: 'g', arch: 'x86_64', c: 8, m: 32768, p: 280.3, n: '💎 m5.2xlarge | 8 vCPU | 32GB | ~$280.3/mo' },
  { s: 'm6i.large', f: 'g', arch: 'x86_64', c: 2, m: 8192, p: 70.1, n: '💎 m6i.large | 2 vCPU | 8GB | ~$70.1/mo' },
  { s: 'm6i.xlarge', f: 'g', arch: 'x86_64', c: 4, m: 16384, p: 140.2, n: '💎 m6i.xlarge | 4 vCPU | 16GB | ~$140.2/mo' },
  { s: 'c5.large', f: 'c', arch: 'x86_64', c: 2, m: 4096, p: 62.1, n: '🚀 c5.large | 2 vCPU | 4GB | ~$62.1/mo' },
  { s: 'c5.xlarge', f: 'c', arch: 'x86_64', c: 4, m: 8192, p: 124.1, n: '🚀 c5.xlarge | 4 vCPU | 8GB | ~$124.1/mo' },
  { s: 'c5.2xlarge', f: 'c', arch: 'x86_64', c: 8, m: 16384, p: 248.2, n: '🚀 c5.2xlarge | 8 vCPU | 16GB | ~$248.2/mo' },
  { s: 'c6g.large', f: 'c', arch: 'arm64', c: 2, m: 4096, p: 49.6, n: '🚀 c6g.large (ARM) | 2 vCPU | 4GB | ~$49.6/mo' },
  { s: 'c6g.xlarge', f: 'c', arch: 'arm64', c: 4, m: 8192, p: 99.3, n: '🚀 c6g.xlarge (ARM) | 4 vCPU | 8GB | ~$99.3/mo' },
  { s: 'r5.large', f: 'r', arch: 'x86_64', c: 2, m: 16384, p: 91.98, n: '🧠 r5.large | 2 vCPU | 16GB | ~$92/mo' },
  { s: 'r5.xlarge', f: 'r', arch: 'x86_64', c: 4, m: 32768, p: 183.96, n: '🧠 r5.xlarge | 4 vCPU | 32GB | ~$184/mo' },
  { s: 'r5.2xlarge', f: 'r', arch: 'x86_64', c: 8, m: 65536, p: 367.92, n: '🧠 r5.2xlarge | 8 vCPU | 64GB | ~$368/mo' },
  { s: 't4g.nano', f: 'b', arch: 'arm64', c: 2, m: 512, p: 3.1, n: '⚡️ t4g.nano (ARM) | 2 vCPU | 0.5GB | ~$3.1/mo' }
];
const AWS_TYPE_MAP = new Map(AWS_INSTANCE_TYPES.map(t => [t.s, t]));
function isValidInstanceType(s) { return AWS_TYPE_MAP.has(String(s || '')); }
function awsTypeInfo(s) { return AWS_TYPE_MAP.get(String(s || '')) || null; }
function awsArchOfType(slug) {
  const t = AWS_TYPE_MAP.get(String(slug || ''));
  if (t && t.arch) return t.arch;
  const s = String(slug || '').toLowerCase();
  if (/^(t4g|m6g|m7g|c6g|c7g|r6g|r7g|r6gd|a1)[.-]?/.test(s)) return 'arm64';
  return 'x86_64';
}
function awsArchLabel(a) { return a === 'arm64' ? 'ARM64' : 'x86_64'; }
function awsFamilyFromType(slug) {
  const t = AWS_TYPE_MAP.get(String(slug || ''));
  if (t) return t.f;
  const s = String(slug || '').toLowerCase();
  if (/^(t2|t3|t3a|t4g)/.test(s)) return 'b';
  if (/^m[5-9]|^m6|^m7/.test(s)) return 'g';
  if (/^c[5-9]|^c6|^c7/.test(s)) return 'c';
  if (/^r[5-9]|^r6|^r7|^x[12]/.test(s)) return 'r';
  return 'g';
}

// ---------- AMI catalog (region-aware fallback; refreshed live via DescribeImages) ----------
// Canonical (owner 099720109477) Ubuntu images. IDs change per release — live discovery
// is preferred; these are last-known-good fallbacks only.
const AWS_AMIS = {
  'eu-west-1': [
    { s: 'ami-0c9ef930279b3a0d4', n: '🟢 Ubuntu 24.04 LTS (amd64)' },
    { s: 'ami-0b6e1b56dbcfb87fa', n: '🟢 Ubuntu 22.04 LTS (amd64)' }
  ],
  'eu-central-1': [
    { s: 'ami-02003f9f0fde924ea', n: '🟢 Ubuntu 24.04 LTS (amd64)' },
    { s: 'ami-0faab6bdbac9486fb', n: '🟢 Ubuntu 22.04 LTS (amd64)' }
  ],
  'eu-west-2': [
    { s: 'ami-093cb9fb2d34920ad', n: '🟢 Ubuntu 24.04 LTS (amd64)' },
    { s: 'ami-03e7b9fb2a70cfb2e', n: '🟢 Ubuntu 22.04 LTS (amd64)' }
  ],
  'us-east-1': [
    { s: 'ami-04b70fa74e45c3917', n: '🟢 Ubuntu 24.04 LTS (amd64)' },
    { s: 'ami-053b0d53c279acc90', n: '🟢 Ubuntu 22.04 LTS (amd64)' }
  ]
};
const AMI_ID_RE = /^ami-[0-9a-f]{8,17}$/;
function isValidAmiId(s) { return AMI_ID_RE.test(String(s || '')); }
function awsFallbackCatalog(region) {
  const reg = isValidAwsRegion(region) ? region : AWS_DEFAULT_REGION;
  return {
    regions: [{ s: reg, n: awsRegionName(reg), location: resolveProviderLocation('aws', reg) }],
    sizes: AWS_INSTANCE_TYPES.map(t => ({ ...t, approx: true })),
    images: (AWS_AMIS[reg] || []).map(a => ({ arch: 'x86_64', ...a })),
    fallback: true
  };
}

// ---------- ID / resource validators (allowlist-first) ----------
const AWS_INSTANCE_ID_RE = /^i-[0-9a-f]{8,17}$/;
const AWS_SG_RE = /^sg-[0-9a-f]{8,17}$/;
const AWS_SUBNET_RE = /^subnet-[0-9a-f]{8,17}$/;
const AWS_KEYNAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,254}$/;
function isValidAwsInstanceId(s) { return AWS_INSTANCE_ID_RE.test(String(s || '')); }
function isValidSgId(s) { return AWS_SG_RE.test(String(s || '')); }
function isValidSubnetId(s) { return AWS_SUBNET_RE.test(String(s || '')); }
function isValidKeyName(s) { return AWS_KEYNAME_RE.test(String(s || '')); }

return { isValidAwsRegion, isValidSgId, AWS_DEFAULT_REGION, isValidAwsInstanceId, awsTypeInfo, awsArchOfType, isValidSubnetId, isValidKeyName, AWS_FAMILIES, awsFamilyFromType, awsFallbackCatalog, isValidInstanceType, awsArchLabel, AWS_REGIONS, awsRegionName, AWS_INSTANCE_TYPES, AWS_AMIS, isValidAmiId };
}
