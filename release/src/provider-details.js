import { resolveProviderLocation } from './provider-locations.js';
import { analyzeBandwidth, collectDigitalOceanTraffic, unavailableDoTraffic } from './digitalocean-traffic.js';

export function createProviderDetails({ awsNormalize, isValidServerId, awsDescribeInstance, apiRequest }){
// ---------- نرمالایزر ----------
function normalizeServer(raw, providerType) {
  if (providerType === 'aws') return awsNormalize(raw);
  if (providerType === 'do') {
    const ipv4 = raw.networks?.v4?.find(n => n.type === 'public');
    return {
      id: raw.id, name: raw.name || 'N/A', status: raw.status, ip: ipv4?.ip_address,
      ipv6: raw.networks?.v6?.[0]?.ip_address || null,
      region: raw.region?.slug || raw.region?.name || 'N/A',
      location: resolveProviderLocation('do', raw.region?.slug || raw.region?.name, { name: raw.region?.name }),
      plan: raw.size_slug || 'N/A', os: `${raw.image?.distribution || ''} ${raw.image?.name || ''}`.trim() || raw.image?.slug || 'N/A',
      cpu: raw.vcpus, ram: raw.memory ? (raw.memory / 1024).toFixed(1) : null, disk: raw.disk,
      backups: !!raw.features?.includes('backups'),
      priceMonthly: typeof raw.size?.price_monthly === 'number' ? raw.size.price_monthly : null,
      priceHourly: typeof raw.size?.price_hourly === 'number' ? raw.size.price_hourly : null,
      createdAt: raw.created_at || null
    };
  }
  return {
    id: raw.id, name: raw.label || 'N/A',
    // وضعیت‌های انتقالی خام می‌مانند تا UI 🟡 نشان دهد و مانیتورینگ آن‌ها را خاموشی حساب نکند
    status: raw.status === 'running' ? 'active' : (raw.status === 'offline' ? 'off' : raw.status),
    ip: raw.ipv4?.[0], ipv6: raw.ipv6 || null,
    region: raw.region || 'N/A', location: resolveProviderLocation('linode', raw.region), plan: raw.type || 'N/A', os: raw.image || 'N/A',
    cpu: raw.specs?.vcpus, ram: raw.specs?.memory ? (raw.specs.memory / 1024).toFixed(1) : null,
    disk: raw.specs?.disk ? Math.round(raw.specs.disk / 1024) : null, // Linode دیسک را به MB می‌دهد
    backups: !!raw.backups?.enabled,
    priceMonthly: null,
    createdAt: raw.created || null
  };
}

// ---------- جزئیات سرور (یک مسیر مشترک) ----------
async function getBasicDetails(provider, serverId, env) {
  if (!provider || !isValidServerId(serverId)) return { error: true, message: '❌ شناسه سرور نامعتبر است.' };
  if (provider.type === 'aws') {
    const r = await awsDescribeInstance(provider, env, serverId);
    if (r.error) return { error: true, message: r.message };
    return awsNormalize(r.instance, provider.region);
  }
  const isDO = provider.type === 'do';
  const res = await apiRequest(provider, isDO ? `/droplets/${serverId}` : `/linode/instances/${serverId}`, 'GET', null, env);
  if (res.error) return { error: true, message: res.message };
  const raw = isDO ? res.droplet : res;
  if (!raw || !raw.id) return { error: true, message: '❌ سرور یافت نشد.' };
  return normalizeServer(raw, provider.type);
}

// ---------- ترافیک ----------
function integrateBandwidth(values, endTs, unit = null) {
  // Legacy numerical helper remains explicit-unit and 300-second bounded.
  return analyzeBandwidth(values, {start:0, end:endTs, unit, maxGapSeconds:300}).usedBytes;
}
async function getDigitalOceanTraffic(provider, dropletId, env, createdAt = null) {
  return collectDigitalOceanTraffic(provider, dropletId, env,
    endpoint => apiRequest(provider, endpoint, 'GET', null, env, null, {retry:false}), createdAt);
}
function skippedDoTraffic(reason, createdAt = null) {
  const now=new Date(), end=Math.floor(now.getTime()/1000), start=Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),1)/1000;
  return unavailableDoTraffic(reason,start,end,createdAt);
}

return { getBasicDetails, getDigitalOceanTraffic, skippedDoTraffic, normalizeServer, integrateBandwidth };
}
