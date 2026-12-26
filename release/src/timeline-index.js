import {sha256Hex} from './security.js';

// Keep this derived range after the ordinary, ASCII storage keys.
export const timelineIndexPrefix='\ufffftimeline:';
export const timelineIndexLimit=2000;

export const timelineScope=(userId,providerId,serverId)=>sha256Hex(JSON.stringify([userId,providerId,serverId]));

export function timelineTime(receipt) {
  for(const value of [receipt.dispatchedAt,receipt.steps?.[0]?.at,receipt.ts]){
    if(typeof value!=='number'&&!(typeof value==='string'&&value.trim()))continue;
    const timestamp=new Date(value).getTime();
    if(Number.isFinite(timestamp))return timestamp;
  }
  return null;
}

export function compareTimelinePositions(left,right) {
  const byDate=(right.at??-Infinity)-(left.at??-Infinity);
  return byDate || (left.key<right.key?-1:left.key>right.key?1:0);
}

const tuple=row=>row?.id&&row.userId&&row.providerId&&row.serverId!=null ?
  JSON.stringify([String(row.userId),row.providerId,String(row.serverId)]) : null;

export function indexedReceiptStorage(tx){
  async function indexChange(key,next){
    if(typeof key!=='string'||!key.startsWith('operation:'))return;
    const previous=await tx.get(key);
    const before=tuple(previous),after=tuple(next);
    const oldAt=before?timelineTime(previous):null,newAt=after?timelineTime(next):null;
    if(before===after&&oldAt===newAt)return;
    for(const scope of new Set([before,after].filter(Boolean))){
      const indexKey=timelineIndexPrefix+await sha256Hex(scope);
      const saved=await tx.get(indexKey);
      if(!Array.isArray(saved))continue;
      const nextIndex=saved.filter(position=>position.key!==key);
      if(scope===after)nextIndex.push({key,at:newAt});
      if(!nextIndex.length||nextIndex.length>timelineIndexLimit)await tx.delete(indexKey);
      else await tx.put(indexKey,nextIndex.sort(compareTimelinePositions));
    }
  }
  return {
    get:key=>tx.get(key),
    list:options=>tx.list(options),
    async put(key,value){await indexChange(key,value);return tx.put(key,value);},
    async delete(key){await indexChange(key,null);return tx.delete(key);}
  };
}
