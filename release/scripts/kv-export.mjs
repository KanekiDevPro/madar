import {open,link,unlink,copyFile,constants} from 'node:fs/promises';
import {createHash,randomUUID} from 'node:crypto';
import {options,api,jsonResult} from './kv-common.mjs';
let temp;
try {
 const o=options();
 if(o.help)console.log('kv-export: --account ID --namespace ID --file backup.kv-export.jsonl; CF_KV_API_TOKEN requires KV Read only. Never writes or deletes remote data.');
 else {
  if(o.apply||o.confirm)throw Error('Export never accepts write options');
  const request=api(o);temp=o.file+'.partial-'+randomUUID();const file=await open(temp,'wx',0o600);let count=0;const hash=createHash('sha256');
  try {
   await file.write(JSON.stringify({format:'managedatacenter-kv-v1',account:o.account,namespace:o.namespace,startedAt:new Date().toISOString(),consistency:'non-atomic; pause writers for coherent backup'})+'\n');
   let cursor='';const cursors=new Set();const names=new Set();
   do {
    const page=await jsonResult(await request('GET','/keys?limit=1000'+(cursor?'&cursor='+encodeURIComponent(cursor):'')));
    if(!Array.isArray(page.result))throw Error('Invalid key list');
    for(const key of page.result) {
     if(names.has(key.name))throw Error('Duplicate key during listing; retry with writers paused');names.add(key.name);
     const r=await request('GET','/values/'+encodeURIComponent(key.name));
     const expiration=r.headers.get('expiration')?Number(r.headers.get('expiration')):key.expiration;
     const row={type:'key',key:key.name,base64:true,value:Buffer.from(await r.arrayBuffer()).toString('base64'),...(expiration!==undefined?{expiration}:{}),...(key.metadata!==undefined?{metadata:key.metadata}:{})};
     const line=JSON.stringify(row)+'\n';await file.write(line);hash.update(line);count++;
    }
    cursor=page.result_info?.cursor||'';
    if(cursor&&cursors.has(cursor))throw Error('Repeated pagination cursor');cursors.add(cursor);
   }while(cursor);
   await file.write(JSON.stringify({type:'end',count,sha256:hash.digest('hex'),finishedAt:new Date().toISOString()})+'\n');await file.sync();
  }finally{await file.close()}
  // Hard link is atomic and refuses an existing destination, unlike rename on Unix.
  try{await link(temp,o.file);}
  catch(error){
   // Some Windows sandboxes disallow hard links. Never overwrite another export.
   if(process.platform!=='win32'||!['EPERM','ENOTSUP'].includes(error.code))throw error;
   await copyFile(temp,o.file,constants.COPYFILE_EXCL);
  }
  await unlink(temp);temp=undefined;
  console.log(`Exported ${count} keys. Sensitive local backup; not an atomic snapshot. No remote writes or deletes.`);
 }
}catch(e){console.error('Export failed:',e.message);process.exitCode=1}
finally{if(temp)await unlink(temp).catch(()=>{})}
