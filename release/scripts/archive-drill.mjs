import {readFile,stat} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {verifyBackupEntries} from '../src/control-plane.js';
import {binding} from '../test/helpers.mjs';

// Both files are raw exports. No R2 credentials, network clients or live destinations.
export async function archiveDrill(kvPath,r2Path,objectKey){
  const result={ok:false,scope:'offline-restore',remoteVerified:false};
  let step='inputs';
  try{
    const [kv,r2]=await Promise.all([kvPath,r2Path].map(path=>stat(path,{bigint:true})));
    if(!kv.isFile()||!r2.isFile()||kv.size>9n*1024n*1024n||r2.size>9n*1024n*1024n||
       (kv.dev===r2.dev&&kv.ino===r2.ino))throw Error();
    step='copy';
    const [original,copy]=await Promise.all([readFile(kvPath),readFile(r2Path)]);
    if(!original.equals(copy))throw Error();
    step='snapshot';
    const snapshot=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(copy));
    const {scope,takenAt,entries,count,digest,restorable,auditOnly}=snapshot;
    if(snapshot.version!==2||snapshot.truncated!==false||typeof scope!=='string'||!scope||
       new Date(takenAt).toISOString()!==takenAt||Date.parse(takenAt)>Date.now()||
       objectKey!=='madar/control-plane/'+encodeURIComponent(scope)+'/'+takenAt+'.json')throw Error();
    step='digest';
    if(!await verifyBackupEntries(entries,count,restorable,digest,false,auditOnly))throw Error();

    // Use a fresh, disposable instance of the real ControlPlane with in-memory storage.
    const target=binding().get('offline-drill');
    const call=async body=>(await target.fetch('https://control/',{method:'POST',body:JSON.stringify(body)})).json();
    for(const apply of [false,true]){
      step=apply?'restore':'preview';
      let created=0;
      for(let i=0;i<entries.length;i+=200){
        const page=entries.slice(i,i+200);
        const row=await call({op:'restore',mode:'create',entries:page,apply});
        if(!row.ok||row.applied!==apply||row.rejected!==0||row.created+row.skipped!==page.length)throw Error();
        created+=row.created;
      }
      if(created!==restorable||(!apply&&target.data.size))throw Error();
    }
    step='readback';
    // Exclude only the restore log. Its extra rows can exceed the scheduled scan cap.
    const recovered=[...target.data].filter(([key])=>!key.startsWith('restore:'));
    if(!await verifyBackupEntries(recovered,restorable,restorable,digest))throw Error();
    return {...result,ok:true,restored:restorable,skipped:count-restorable,within24h:Date.now()-Date.parse(takenAt)<=86400000};
  }catch{return {...result,failedAt:step};}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  if(process.argv.length!==5){
    console.error('Usage: node scripts/archive-drill.mjs <kv-file> <r2-file> <object-key>');
    process.exitCode=2;
  }else{
    const result=await archiveDrill(...process.argv.slice(2));
    console.log(JSON.stringify(result));
    if(!result.ok)process.exitCode=1;
  }
}
