function architecture(entry) {
  for (const value of [entry?.arch, entry?.s, entry?.n]) {
    const text = String(value || '').toLowerCase();
    if (/x86[_-]64|amd64|(?:^|[^a-z])x64(?:[^a-z]|$)/.test(text)) return 'x64';
    if (/arm64|aarch64|(?:^|[^a-z])arm(?:[^a-z0-9]|$)/.test(text)) return 'arm';
  }
  return null;
}

export function planImageCompatible(plan, image) {
  const planArch = architecture(plan);
  const imageArch = architecture(image);
  return !(planArch && imageArch && planArch !== imageArch);
}

export function imageSelectionError(image, region, plan) {
  if (Array.isArray(image.rg) && !image.rg.includes(region)) return 'این سیستم‌عامل در منطقهٔ انتخابی ارائه نمی‌شود.';
  if (Number.isFinite(plan.diskMB) && Number.isFinite(image.minDiskMB) && plan.diskMB < image.minDiskMB)
    return 'دیسک پلن برای این سیستم‌عامل کافی نیست.';
  if (Number.isFinite(plan.d) && Number.isFinite(image.minDiskGB) && plan.d < image.minDiskGB)
    return 'دیسک پلن برای این سیستم‌عامل کافی نیست.';
  if (!planImageCompatible(plan, image)) return 'ناسازگاری معماری CPU بین پلن و سیستم‌عامل.';
  return '';
}

function uniqueImages(images, preferred) {
  const byId = new Map(images.map(image=>[image.s, image]));
  const ids = new Set([...preferred.map(image=>image.s), ...byId.keys()]);
  return Array.from(ids, id=>byId.get(id)).filter(Boolean);
}

export function doCreateImages(distributions, applications, preferred) {
  const usable = image => image?.slug && image.status === 'available' && image.public !== false;
  const docker = applications.find(image => usable(image) && image.slug.startsWith('docker-'));
  const images = [...distributions.filter(usable), ...(docker ? [docker] : [])].map(image => ({
    s: image.slug,
    n: image === docker ? 'Docker 1-Click' : (image.name || image.slug),
    family: image === docker ? 'نرم‌افزار آماده' : (image.distribution || null),
    ...(Array.isArray(image.regions) ? { rg: image.regions } : {}),
    ...(Number.isFinite(image.min_disk_size) ? { minDiskGB: image.min_disk_size } : {})
  }));
  return uniqueImages(images, preferred);
}

export function linodeCreateImages(images, preferred) {
  const available = images.filter(image => typeof image?.id === 'string' && image.id.startsWith('linode/') && !image.deprecated &&
    image.is_public !== false && image.status === 'available');
  return uniqueImages(available.map(image => ({
    s: image.id, n: image.label || image.id, family: image.vendor || null,
    ...(Number.isFinite(image.size) ? { minDiskMB: image.size } : {}),
    ...(image.architecture ? { arch: image.architecture } : {})
  })), preferred);
}
