import {createReadStream} from 'node:fs';
import {createInterface} from 'node:readline';
import {createHash} from 'node:crypto';

export function options(args=process.argv.slice(2)) {
 const out={};
 for(let i=0;i<args.length;i++) {
  const key=args[i];
  if(!['--account','--namespace','--file','--api-base','--confirm','--apply','--help'].includes(key)||out[key.slice(2)]!==undefined)throw Error('Unknown or duplicate option');
  out[key.slice(2)]=['--apply','--help'].includes(key)?true:args[++i];
  if(out[key.slice(2)]===undefined)throw Error('Missing option value');
 }
 if(out.help)return out;
 if(!out.account||!out.namespace||!out.file?.endsWith('.kv-export.jsonl'))throw Error('Require --account, --namespace and --file ending in .kv-export.jsonl');
 const base=new URL(out['api-base']||'https://api.cloudflare.com/client/v4');
 if(base.username||base.password||base.search||base.hash)throw Error('Invalid API URL');
 if(base.origin!=='https://api.cloudflare.com'&&!(['127.0.0.1','localhost','[::1]'].includes(base.hostname)&&base.protocol==='http:'))throw Error('API override restricted to local test server');
 out.base=base.href.replace(/\/$/,'')+`/accounts/${encodeURIComponent(out.account)}/storage/kv/namespaces/${encodeURIComponent(out.namespace)}`;
 return out;
}
export function api(o) {
 const token=process.env.CF_KV_API_TOKEN;
 if(!token)throw Error('Set CF_KV_API_TOKEN in your local environment (never in arguments)');
 return async(method,suffix,body)=>{
  const r=await fetch(o.base+suffix,{method,headers:{Authorization:'Bearer '+token,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,redirect:'error',signal:AbortSignal.timeout(60000)});
  if(!r.ok)throw Error(`KV API HTTP ${r.status}; stopped without retry`);
  return r;
 };
}
export async function jsonResult(response) {
 const d=await response.json();
 if(d.success!==true)throw Error('KV API reported failure');
 return d;
}
export async function inspectBackup(file,onRecord) {
 const hash=createHash('sha256');let header,footer,count=0;const names=new Set();
 const input=typeof file==='string'?createReadStream(file,{encoding:'utf8'}):createReadStream('',{fd:file.fd,encoding:'utf8',start:0,autoClose:false});const lines=createInterface({input,crlfDelay:Infinity});
 try {
  for await(const line of lines) {
   if(footer)throw Error('Unexpected content after backup footer');
   const row=JSON.parse(line);
   if(!header){if(row.format!=='managedatacenter-kv-v1'||!row.namespace||!row.account)throw Error('Invalid backup header');header=row;continue}
   if(row.type==='end'){footer=row;continue}
   if(row.type!=='key'||typeof row.key!=='string'||!row.key||Buffer.byteLength(row.key)>512||names.has(row.key)||row.base64!==true||typeof row.value!=='string'||Buffer.from(row.value,'base64').toString('base64')!==row.value||Buffer.from(row.value,'base64').length>25*1024*1024)throw Error('Invalid or duplicate KV record');
   if(row.expiration!==undefined&&(!Number.isSafeInteger(row.expiration)||row.expiration<=0))throw Error('Invalid absolute expiration');
   if(row.metadata!==undefined&&(typeof row.metadata!=='object'||row.metadata===null||Array.isArray(row.metadata)||Buffer.byteLength(JSON.stringify(row.metadata))>1024))throw Error('Invalid KV metadata');
   names.add(row.key);hash.update(line+'\n');count++;if(onRecord)await onRecord(row);
  }
 } finally { lines.close();if(typeof file==='string')input.destroy(); }
 if(!header||!footer||footer.count!==count||footer.sha256!==hash.digest('hex'))throw Error('Incomplete or checksum-mismatched backup');
 return {header,count};
}
