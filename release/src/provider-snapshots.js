import { tagVal, parseVolumesXml, parseSnapshotsXml } from './aws-responses.js';

export function createProviderSnapshots({ apiRequest, formatDate, ec2Query, hasTime=(_env,_ms)=>true }){
// لیست یکپارچه: {ok, items:[{id,name,sub}], noDelete?, note?} یا {error, message, needEnable?}
async function listSnapshotsForServer(provider, serverId, env) {
  if (provider.type==='do'||provider.type==='aws') {
    const result=await panelSnapshots(provider,serverId,env);
    if(result.error)return result;
    const items=result.snapshots.map(row=>{
      const size=row.sizeGB??row.volumeSizeGiB;
      const labels={available:'آماده',pending:'در حال آماده‌سازی',failed:'ناموفق',unknown:'نامشخص'};
      return {id:String(row.id),state:row.status,name:row.name,region:row.region||null,created:row.created_at,
        sizeGb:size??null,startTime:row.created_at,
        sub:[size!=null?size+(provider.type==='aws'?' GiB':' GB'):'',row.region,labels[row.status],formatDate(row.created_at)].filter(Boolean).join(' · ')};
    });
    return {ok:true,items,note:result.partial?'فهرست نسخه‌ها ناقص است. پیش از اقدام دوباره بررسی کنید.':null};
  }
  if (provider.type === 'linode') {
    const det = await apiRequest(provider, `/linode/instances/${serverId}`, 'GET', null, env);
    if (det.error) return { error: true, message: det.message };
    if (!det.backups || !det.backups.enabled) return { error: true, needEnable: true };
    const res = await apiRequest(provider, `/linode/instances/${serverId}/backups`, 'GET', null, env);
    if (res.error) return { error: true, message: res.message };
    const items = [];
    const cand = res.snapshot ? [res.snapshot.current, res.snapshot.in_progress].filter(b => b && b.id) : [];
    for (const one of cand) {
      items.push({
        id: String(one.id),
        name: String(one.label || `snapshot-${one.id}`),
        state: one.status || null,
        sub: `${one.type || 'snapshot'} · ${one.status || ''} · ${formatDate(one.created) || ''}`.trim()
      });
    }
    const autos = Array.isArray(res.automatic) ? res.automatic : [];
    return {
      ok: true, items, noDelete: true,
      note: `حذف تکی اسنپ‌شات در API لینود نیست${autos.length ? `؛ ${autos.length} بکاپ خودکار فقط نمایشی است` : ''}. با «📸 گرفتن جدید» جایگزین می‌شود.`
    };
  }
  return { error:true, message:'ارائه‌دهنده پشتیبانی نمی‌شود.' };
}

async function panelSnapshots(provider,serverId,env){
  const snapshots=[],seen=new Set();
  const invalid={error:true,message:'فهرست اسنپ‌شات‌ها معتبر نیست.'};
  const incomplete=()=>({ok:true,snapshots,partial:true});
  if(provider.type==='linode'){
        const res = await apiRequest(provider, `/linode/instances/${serverId}/backups`, 'GET', null, env);
        if (res.error) return { error: true, message: res.message };
        const items = [...(Array.isArray(res.automatic) ? res.automatic : []), ...[res.snapshot?.current,res.snapshot?.in_progress].filter(Boolean)];
        const seenIds = new Set();
        const list = [];
        for (const b of items) {
          if (!b || b.id == null || seenIds.has(String(b.id))) continue;
          seenIds.add(String(b.id));
          list.push({
            id: b.id, name: b.label || (b.type === 'auto' ? 'بکاپ خودکار' : `نسخهٔ ${b.id}`),
            created_at: b.created || null,
            status: ['successful','completed','finished'].includes(b.status) ? 'available' :
              ['in-progress','pending'].includes(b.status) ? 'pending' : ['failed','canceled'].includes(b.status)?'failed':'unknown'
          });
        }
        list.sort((a, b2) => String(b2.created_at || '').localeCompare(String(a.created_at || '')));
        return { ok: true, snapshots: list };
  }
  if(provider.type==='do'){
    let read=0;
    for(let page=1;page<=10;page++){
      if(page>1&&!hasTime(env,5000))return incomplete();
      const path='/snapshots?per_page=100'+(page===1?'':'&page='+page);
      const res=await apiRequest(provider,path,'GET',null,env);
      if(res.error||!Array.isArray(res.snapshots))return page>1?incomplete():res.error?{error:true,message:res.message}:invalid;
      let fresh=0;
      for(const row of res.snapshots){
        if(row?.id==null)return incomplete();
        if(seen.has(String(row.id)))continue;
        seen.add(String(row.id));fresh++;read++;
        if(row.resource_type!=='droplet'||String(row.resource_id)!==String(serverId))continue;
        snapshots.push({id:row.id,name:row.name||String(row.id),created_at:row.created_at||null,
          region:Array.isArray(row.regions)?row.regions[0]||null:null,
          status:['available','failed','pending'].includes(row.status)?row.status:'unknown',
          minDiskGB:Number.isFinite(row.min_disk_size)&&row.min_disk_size>0?row.min_disk_size:null,
          sizeGB:Number.isFinite(row.size_gigabytes)&&row.size_gigabytes>=0?row.size_gigabytes:null});
      }
      if(!res.links?.pages?.next)return {ok:true,snapshots,partial:res.meta?.total>read};
      if(!fresh)return incomplete();
    }
    return incomplete();
  }
  if(provider.type!=='aws')return invalid;
  const volumeIds=new Set();
  let calls=0;
  async function pages(action,params,collect){
    let token='';
    const tokens=new Set();
    do {
      if(++calls>12||!hasTime(env,5000))return {partial:true};
      const result=await ec2Query(provider,env,action,{...params,...(token?{NextToken:token}:{})});
      if(result.error||!result.xml)return {error:true,message:result.message||invalid.message};
      collect(result.xml);
      token=tagVal(result.xml,'nextToken');
      if(token&&tokens.has(token))return {partial:true};
      tokens.add(token);
    }while(token);
    return {};
  }
  const volumes=await pages('DescribeVolumes',{'Filter.1.Name':'attachment.instance-id','Filter.1.Value.1':serverId},xml=>{
    for(const v of parseVolumesXml(xml)){
      if(v.id&&v.attachments.some(a=>a.instanceId===serverId))volumeIds.add(v.id);
    }
  });
  if(volumes.error)return volumes;
  if(volumes.partial)return incomplete();
  const ids=[...volumeIds];
  for(let start=0;start<ids.length;start+=20){
    const params={'OwnerIds.1':'self','Filter.1.Name':'volume-id'};
    ids.slice(start,start+20).forEach((id,i)=>{params['Filter.1.Value.'+(i+1)]=id;});
    const result=await pages('DescribeSnapshots',params,xml=>{
      for(const row of parseSnapshotsXml(xml)){
        if(!row.id||!volumeIds.has(row.volumeId)||seen.has(row.id))continue;
        seen.add(row.id);
        snapshots.push({id:row.id,name:row.name||row.desc||row.id,created_at:row.startTime||null,
          status:row.state==='completed'?'available':row.state==='error'?'failed':row.state==='pending'?'pending':'unknown',
          volumeSizeGiB:row.sizeGb>0?row.sizeGb:null,volumeId:row.volumeId});
      }
    });
    if(result.error)return snapshots.length?incomplete():result;
    if(result.partial)return incomplete();
  }
  return {ok:true,snapshots,partial:false};
}

// حذف: {ok} یا {error, message, gone?} — gone یعنی قبلاً حذف شده بود (تمیز، بدون خطای تکراری)
async function deleteSnapshotForServer(provider, snap, env) {
  if (provider.type === 'do') {
    const res = await apiRequest(provider, `/snapshots/${encodeURIComponent(snap.id)}`, 'DELETE', null, env);
    if (res.error) {
      if (res.status === 404) return { error: true, gone: true, message: 'قبلاً حذف شده بود.' };
      return { error: true, message: res.message };
    }
    return { ok: true };
  }
  if (provider.type === 'aws') {
    const res = await ec2Query(provider, env, 'DeleteSnapshot', { SnapshotId: snap.id });
    if (res.error) {
      if (res.code === 'InvalidSnapshot.NotFound') return { error: true, gone: true, message: 'قبلاً حذف شده بود.' };
      return { error: true, message: res.message };
    }
    return { ok: true };
  }
  return { error: true, message: 'ℹ️ حذف اسنپ‌شات برای این پرووایدر پشتیبانی نمی‌شود.' };
}

return { deleteSnapshotForServer, listSnapshotsForServer, panelSnapshots };
}
