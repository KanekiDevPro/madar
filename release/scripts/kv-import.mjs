import {open} from 'node:fs/promises';
import {options,api,jsonResult,inspectBackup} from './kv-common.mjs';
try {
 const o=options();
 if(o.help)console.log('kv-import: --account ID --namespace ID --file backup.kv-export.jsonl [--apply --confirm TARGET_NAMESPACE_ID]. Default: validate locally, no network. Apply overwrites existing keys; never deletes extras.');
 else {
  // Hold an open descriptor through validation/import; prevent replacement between passes.
  const file=await open(o.file,'r');
  try {
   const before=await file.stat();const checked=await inspectBackup(file);const after=await file.stat();
   if(before.size!==after.size||before.mtimeMs!==after.mtimeMs)throw Error('Backup changed during validation');
   if(!o.apply)console.log(`Validated ${checked.count} keys; dry run only, no network. Source ${checked.header.namespace}; target ${o.namespace}.`);
   else {
    if(o.confirm!==o.namespace)throw Error('--apply requires --confirm matching TARGET namespace; existing values will be overwritten');
    const request=api(o);let written=0,expired=0;
    await inspectBackup(file,async row=>{
     // Absolute expirations must not be extended; entries near expiry cannot be imported safely.
     if(row.expiration!==undefined&&row.expiration<Math.floor(Date.now()/1000)+60){expired++;return}
     const {type,key,value,base64,expiration,metadata}=row;
     const d=await jsonResult(await request('PUT','/bulk',[{key,value,base64,...(expiration!==undefined?{expiration}:{}),...(metadata!==undefined?{metadata}:{})}]));
     if(d.result?.unsuccessful_keys?.length || d.result?.successful_key_count!==1)throw Error('KV import incomplete; stopped without retry');
     written++;
    });
    console.log(`Imported ${written} keys; skipped ${expired} expired/within-60s records. No deletes. Import is not atomic; partial writes remain if interrupted.`);
   }
  }finally{await file.close()}
 }
}catch(e){console.error('Import failed:',e.message);process.exitCode=1}
