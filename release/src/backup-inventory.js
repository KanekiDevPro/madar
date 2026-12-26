const RECENT_LIMIT=3;

// Marker timestamps are hints only. Never let a marker choose a different KV prefix.
export function recentTimestamps(marker, now=Date.now()){
  const older=Array.isArray(marker?.recent)?marker.recent.slice(0,RECENT_LIMIT):[];
  return [...new Set([marker?.takenAt,...older])]
    .filter(t=>Number.isSafeInteger(t)&&t>=0&&t<=now)
    .sort((a,b)=>b-a).slice(0,RECENT_LIMIT);
}

// The existing cleanup budget allows one KV page. A partial page cannot be
// used for pruning, nor can it tell the operator the number of retained files.
export async function listBackupKeys(kv,prefix){
  try{
    const page=await kv.list({prefix,limit:200});
    if(page?.list_complete!==true||!Array.isArray(page.keys))return null;
    const names=new Set();
    for(const row of page.keys){
      const key=row?.name;
      if(typeof key!=='string'||!key.startsWith(prefix))return null;
      const date=new Date(key.slice(prefix.length));
      if(prefix+date.toISOString()!==key||date.getTime()>Date.now())return null;
      names.add(key);
    }
    return [...names].sort();
  }catch{return null}
}

export async function backupInventory(names,marker,prefix,verify){
  const direct=recentTimestamps(marker).map(t=>prefix+new Date(t).toISOString());
  const complete=names!=null&&(!direct.length||names.includes(direct[0]));
  const candidates=complete?[...names].reverse():[...new Set([...direct,...(names||[]).slice(-RECENT_LIMIT)])].sort().reverse();
  let last=null,verifiedMinimum=0;
  for(const key of candidates){
    const result=await verify(key);
    if(!result)continue;
    last??=result;
    verifiedMinimum++;
    if(complete)break;
  }
  return {last,snapshotsKept:complete?names.length:null,verifiedMinimum:verifiedMinimum||null};
}
