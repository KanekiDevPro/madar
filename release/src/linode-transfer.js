export function createLinodeTransfer({ apiRequest, asBillNum }){
// FIX: the instance transfer endpoint reports MIXED units (per the current
// official reference "Get this month's network transfer stats"):
//   used     -> BYTES  (raw byte count for the billing cycle)
//   quota    -> GB     (what this Linode adds to the account pool)
//   billable -> GB     (overage beyond the pool)
// The Phase 8.9 "both are GB" assumption multiplied the byte count by 1e9 and
// the panel rendered garbage like "269702461215 GB / 4000 GB". Per Akamai's
// billing docs, compute network transfer uses BASE-2 GB (1 GB = 2^30 bytes),
// so the bytes→GB normalization uses 1073741824 (same base the pool's GB
// numbers use) — card usage and card quota finally share one scale.
const LINODE_GB = 1073741824;
async function getLinodeTraffic(provider, linodeId, env, options = {}) {
  try {
    const res = await apiRequest(provider, `/linode/instances/${linodeId}/transfer`, 'GET', null, env, null, options);
    if (res.error) return { usedBytes: null, quotaBytes: null, usedGb: null, quotaGb: null, billableGb: null, error: true, unavailable: true };
    const usedRaw = asBillNum(res.used_bytes != null ? res.used_bytes : res.used);
    const usedBytes = usedRaw != null && Number.isFinite(usedRaw) && usedRaw >= 0 ? Math.round(usedRaw) : null;
    const quotaRaw = asBillNum(res.quota);
    const quotaGb = quotaRaw != null && Number.isFinite(quotaRaw) && quotaRaw >= 0 ? quotaRaw : null;
    const billableRaw = asBillNum(res.billable);
    const billableGb = billableRaw != null && Number.isFinite(billableRaw) && billableRaw >= 0 ? billableRaw : null;
    const usedGb = usedBytes != null ? Math.round((usedBytes / LINODE_GB) * 100) / 100 : null;
    const quotaBytes = quotaGb != null ? Math.round(quotaGb * LINODE_GB) : null;
    if (usedBytes == null) return { usedBytes: null, quotaBytes, usedGb: null, quotaGb, billableGb, error: false, unavailable: true };
    return { usedBytes, quotaBytes, usedGb, quotaGb, billableGb, error: false, unavailable: false };
  } catch (e) {
    console.error(`Linode traffic exception id=${linodeId} err=${e.message}`);
    return { usedBytes: null, quotaBytes: null, usedGb: null, quotaGb: null, error: true, unavailable: true };
  }
}
// استخر ترافیک کل حساب Linode (used/quota هر دو GB)
// Phase 8.9: also preserves region_transfers[] (per-region used/quota/billable
// in GB) so the UI can show selected-region traffic instead of mislabeling
// the account-wide pool as region-specific. Region key is `region` (docs),
// tolerated as `id` for shape drift. Missing billable stays null (unknown).
async function getLinodeAccountTransfer(provider, env) {
  const res = await apiRequest(provider, '/account/transfer', 'GET', null, env);
  if (res.error) return null;
  // Official /account/transfer is GB. Never infer units from magnitude.
  const number = x => { const n=asBillNum(x);return n!=null&&n>=0?n:null; };
  const gb = (obj,key) => obj[key+'_bytes']!=null ? (number(obj[key+'_bytes'])==null?null:number(obj[key+'_bytes'])/LINODE_GB) : number(obj[key]);
  const used=gb(res,'used'),quota=gb(res,'quota');
  if(used==null||quota==null)return null;
  const regions={};
  for(const r of res.region_transfers||[]) if(r&&(r.id||r.region)) regions[r.id||r.region]={usedGb:gb(r,'used'),quotaGb:gb(r,'quota'),billableGb:gb(r,'billable')};
  return {usedGb:used,quotaGb:quota,billableGb:gb(res,'billable'),regionTransfers:Object.keys(regions).length?regions:null};
}

return { getLinodeTraffic, getLinodeAccountTransfer };
}
