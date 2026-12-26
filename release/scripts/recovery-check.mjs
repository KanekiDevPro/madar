import {setTimeout as sleep} from 'node:timers/promises';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {randomUUID} from 'node:crypto';

export function archiveReadiness(config,policy){
  const bindings=Array.isArray(config?.r2_buckets)?config.r2_buckets.filter(row=>row?.binding==='BACKUP_ARCHIVE'):[];
  const bucket=bindings[0]?.bucket_name;
  const binding=bindings.length===1 && !config.env && [undefined,false].includes(bindings[0].remote) &&
    !config.r2_buckets.some(row=>row!==bindings[0] && (row?.bucket_name===bucket||row?.preview_bucket_name===bucket)) &&
    !Object.hasOwn(config.vars??{},'BACKUP_ARCHIVE') &&
    typeof bucket==='string' && /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket);
  const rules=policy?.rules, rule=rules?.[0], abort=rule?.abortMultipartUploadsTransition?.condition;
  const lifecycle=Array.isArray(rules)&&rules.length===1&&rule?.enabled===true&&rule.conditions?.prefix==='madar/control-plane/'&&
    Object.keys(rule).every(key=>['id','enabled','conditions','abortMultipartUploadsTransition'].includes(key)) &&
    Object.keys(rule.conditions).length===1 && abort?.type==='Age' && abort.maxAge===7*86400;
  return {ok:binding&&lifecycle,binding,lifecycle,scope:'local-config-only',remoteVerified:false};
}

// Use once per scheduler tick. No default URL, credentials, response bodies or redirects.
export async function checkHeartbeat(origin,send=fetch){
  try{
    const base=new URL(origin);
    if(base.username||base.password||base.search||base.hash||base.pathname!=='/'||
      !(base.protocol==='https:'||(base.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(base.hostname))))return {ok:false};
    const result=await send(new URL('/healthz',base),{credentials:'omit',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(8000)});
    if(result.status!==200||!/^application\/json(?:;|$)/i.test(result.headers.get('content-type')||'')||
       Number(result.headers.get('age'))!==0){
      await result.body?.cancel();
      return {ok:false};
    }
    // Bound even a chunked or decompressed response from a misconfigured proxy.
    const chunks=[];
    let size=0;
    for await(const chunk of result.body){
      size+=chunk.byteLength;
      if(size>1024)return {ok:false};
      chunks.push(chunk);
    }
    const value=JSON.parse(Buffer.concat(chunks).toString('utf8'));
    return {ok:value?.ok===true&&Object.keys(value).length===1};
  }catch{return {ok:false}}
}

// The receiver can deduplicate ambiguous deliveries by Idempotency-Key.
export function alertWebhook(origin,endpoint,send=fetch){
  const url=new URL(endpoint);
  if(url.protocol!=='https:'||url.username||url.password||url.hash||
     url.hostname===new URL(origin).hostname)throw Error('Use an independent HTTPS receiver.');
  return async ({id,state,at,unavailableSince},signal)=>{
    const timeout=AbortSignal.timeout(8000);
    const result=await send(url,{
      method:'POST',credentials:'omit',redirect:'error',cache:'no-store',
      signal:signal?AbortSignal.any([timeout,signal]):timeout,
      headers:{'Content-Type':'application/json','Idempotency-Key':id},
      body:JSON.stringify({monitor:'madar-cron',state,at,unavailableSince})
    });
    await result.body?.cancel();
    return result.ok;
  };
}

// Run on an independent host. Only transitions are printed, without URLs or credentials.
export async function watchHeartbeat(origin,{
  signal,probe=checkHeartbeat,pause=()=>sleep(60000,undefined,{signal}),report=event=>console.log(JSON.stringify(event)),
  notify,failed=event=>console.error(JSON.stringify(event))
}={}){
  let previous,unavailableSince,pending;
  while(!signal?.aborted){
    const {ok}=await probe(origin);
    if(signal?.aborted)return;
    if(ok!==previous){
      const state=ok?(previous===false?'recovered':'healthy'):'unavailable';
      const at=new Date().toISOString();
      await report({state,at});
      if(!ok)unavailableSince=at;
      // Retry only the latest state. A recovery still carries the start of a missed outage.
      if(notify&&state!=='healthy')pending={state,at,unavailableSince,id:randomUUID()};
      previous=ok;
    }
    if(pending){
      let delivered=false;
      try{delivered=await notify(pending,signal);}catch{}
      if(signal?.aborted)return;
      if(delivered)pending=undefined;
      else await failed({notification:'failed',state:pending.state,at:new Date().toISOString()});
    }
    try{await pause();}catch(error){if(!signal?.aborted)throw error;}
  }
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [mode,input,policy,...rest]=process.argv.slice(2);
  const json=async path=>JSON.parse(await readFile(path,'utf8'));
  try{
    if(!input||rest.length||!['archive','heartbeat','watch'].includes(mode)||mode!=='archive'&&policy)throw Error();
    if(mode==='watch'){
      const origin=new URL(input);
      if(origin.protocol!=='https:'||origin.username||origin.password||origin.search||origin.hash||origin.pathname!=='/')throw Error();
      const controller=new AbortController();
      for(const event of ['SIGINT','SIGTERM'])process.once(event,()=>controller.abort());
      const endpoint=process.env.MADAR_ALERT_WEBHOOK;
      const notify=endpoint===undefined?undefined:alertWebhook(origin.origin,endpoint);
      await watchHeartbeat(origin.origin,{signal:controller.signal,notify});
    }else{
      const result=mode==='archive'?archiveReadiness(await json(input),await json(policy||new URL('./r2-backup-lifecycle.json',import.meta.url))):await checkHeartbeat(input);
      console.log(JSON.stringify(result));
      if(!result.ok)process.exitCode=1;
    }
  }catch{
    console.error('Use archive <flat-config.json> [lifecycle.json] or heartbeat <origin> or watch <https-origin>. Check local JSON inputs and optional MADAR_ALERT_WEBHOOK.');
    process.exitCode=2;
  }
}
