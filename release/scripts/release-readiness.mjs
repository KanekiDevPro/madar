import {readFile,writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {parseArgs} from 'node:util';
import {archiveReadiness} from './recovery-check.mjs';

export function prepareReadiness(base,policy,{bucket,heartbeat=false}={}){
  if(!base?.name||base.env||base.name.startsWith('__')||!Array.isArray(base.r2_buckets??[]))throw Error('Use the recorded flat configuration.');
  const config=structuredClone(base);
  if(heartbeat){
    const crons=config.triggers?.crons;
    if(!Array.isArray(crons)||!crons.length||!crons.every(c=>typeof c==='string'&&!c.includes('__')&&c.trim().split(/\s+/).length===5))throw Error('Verify cron first.');
    if(config.vars?.PUBLIC_CRON_HEALTH!=null&&config.vars.PUBLIC_CRON_HEALTH!=='1')throw Error('Existing health policy conflicts.');
    config.vars={...config.vars,PUBLIC_CRON_HEALTH:'1'};
  }
  if(bucket!==undefined){
    if(typeof bucket!=='string'||!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket))throw Error('Invalid bucket.');
    const bindings=config.r2_buckets??=[];
    for(const row of bindings){
      if(row.binding==='BACKUP_ARCHIVE' ? row.bucket_name!==bucket||row.remote===true : row.bucket_name===bucket)throw Error('Conflicting archive binding.');
    }
    if(!bindings.some(b=>b.binding==='BACKUP_ARCHIVE'))bindings.push({binding:'BACKUP_ARCHIVE',bucket_name:bucket});
  }
  const archive=archiveReadiness(config,policy);
  if(bucket!==undefined&&!archive.ok)throw Error('Verify lifecycle policy and bindings.');
  return {config,archive,heartbeat:config.vars?.PUBLIC_CRON_HEALTH==='1'};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    const {values,positionals}=parseArgs({allowPositionals:true,options:{bucket:{type:'string'},heartbeat:{type:'boolean'}}});
    if(positionals.length!==2||(!values.bucket&&!values.heartbeat))throw Error();
    const json=async p=>JSON.parse(await readFile(p,'utf8'));
    const {config,archive,heartbeat}=prepareReadiness(await json(positionals[0]),await json(new URL('./r2-backup-lifecycle.json',import.meta.url)),values);
    await writeFile(positionals[1],JSON.stringify(config,null,2)+'\n',{mode:0o600,flag:'wx'});
    console.log(JSON.stringify({archive,heartbeat,deployed:false}));
  }catch{console.error('Check input, cron, bindings and a new output path. Usage: release-readiness.mjs recorded.json new.json [--bucket NAME] [--heartbeat]');process.exitCode=1;}
}
