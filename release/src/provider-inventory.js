import { checkCreateNames } from './provider-create.js';
import { readAdapterFor } from './provider-read.js';

export function createProviderInventory({ apiRequest, hasTime, awsDescribeAllInstances, MAX_SERVERS_SCAN }){
// ---------- لیست خام سرورها برای خلاصه/مانیتورینگ (هر پرووایدر مسیر خودش) ----------
// Bounded multi-page inventory scan (Phase 4 §3). Follows the provider's own
// pagination (DO `links.pages` + `meta.total`, Linode `page`/`pages`) up to
// INV_PAGES_MAX pages of INV_PAGE_SIZE. ANY later-page failure (error,
// timeout, 404, malformed metadata) yields `incomplete: true` with the items
// collected so far — an incomplete inventory is NEVER an authoritative empty
// or complete inventory. Callers must skip destructive reconciliation and
// preserve last-known-good state when `incomplete` is set.
const INV_PAGE_SIZE = 100;
const INV_PAGES_MAX = 6; // 600 items: beyond this the fleet is `truncated`
// Use a separate budget for preflight. The six-page dashboard cap must not
// silently admit a duplicate or permanently disable creation on larger accounts.
async function checkAccountNames(provider,names,env){
  const type=provider.type;
  return checkCreateNames(type,names,async()=>{
    let total, pages, page=0;
    const inventory=await readAdapterFor(type).listAll({
      pageSize:INV_PAGE_SIZE, maxPages:100,
      hasTime:ms=>hasTime(env,ms),
      request:async path=>{
        const res=await apiRequest(provider,path,'GET',null,env,null,{retry:false});
        if(!res||res.error)return res;
        page++;
        const count=type==='do'?res.meta?.total:res.results;
        if(count!==undefined&&(!Number.isSafeInteger(count)||count<0))return {error:true};
        if(page===1){total=count;pages=res.pages;}
        if(total!==count)return {error:true};
        if(type==='linode'&&(
          !Number.isSafeInteger(pages)||pages<1||res.pages!==pages||
          (res.page!==undefined&&res.page!==page)
        ))return {error:true};
        const rows=type==='do'?res.droplets:res.data;
        if(!Array.isArray(rows)||rows.length>INV_PAGE_SIZE)return {error:true};
        if(type==='do'&&count===undefined&&rows.length===INV_PAGE_SIZE&&!res.links?.pages?.next)return {error:true};
        return res;
      }
    });
    const rows=type==='do'?inventory.droplets:inventory.data;
    if(total!==undefined&&total!==rows?.length)return {error:true};
    return inventory;
  });
}

async function listServersForStatus(p, env) {
  if (p.type === 'aws') {
    if (p.awsInvalid) return { error: true, status: 0, message: '❌ تنظیمات AWS نامعتبر است.' };
    const r = await awsDescribeAllInstances(p, env, MAX_SERVERS_SCAN);
    if (r.error) return { error: true, status: r.status || 0, message: r.message };
    return { ok: true, list: r.instances || [], truncated: !!r.truncated };
  }
  return readAdapterFor(p.type).listAll({
    request:path=>apiRequest(p,path,'GET',null,env),
    hasTime:ms=>hasTime(env,ms),
    maxPages:INV_PAGES_MAX,pageSize:INV_PAGE_SIZE
  });
}

return { checkAccountNames, listServersForStatus, INV_PAGES_MAX, INV_PAGE_SIZE };
}
