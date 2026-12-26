// Local-only. Importing this module never reads credentials or starts a scan.
import {execFile} from 'node:child_process';
import {promisify,parseArgs} from 'node:util';
import {setTimeout as sleep} from 'node:timers/promises';
import {createHash,randomUUID} from 'node:crypto';
import {readFile,writeFile,rename,unlink,lstat} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {auditResources,serverId,resourceId,instant} from '../../ui-prototype/resource-review.js';

const limit=4*1024*1024;
const validate=value=>{if(!value)throw Error('Invalid or incomplete inventory');return value;};
const rows=value=>{validate(Array.isArray(value));return value;};
function fields(record,allowed){
  validate(record&&typeof record==='object'&&!Array.isArray(record)&&
    Object.keys(record).every(key=>allowed.includes(key)));
}
function prepare(config,now){
  fields(config,['provider','accountId','region','deletions','charges']);
  const {provider,accountId,region,deletions=[],charges=[]}=config;
  validate(['aws','do','linode'].includes(provider)&&typeof accountId==='string');
  if(provider==='aws'){
    validate(/^\d{12}$/.test(accountId)&&typeof region==='string'&&/^[a-z]{2}(-[a-z]+){1,3}-\d+$/.test(region));
  }else{
    validate(region===undefined&&(provider==='do'?/^[a-z0-9]{40}$/i:
      /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i).test(accountId));
  }
  const scope=createHash('sha256').update([provider,accountId,region].join('/')).digest('hex');
  function ref(row){
    validate(['ip','volume','snapshot'].includes(row.kind)&&resourceId(provider,row.kind,row.id));
  }
  for(const entry of rows(deletions)){
    fields(entry,['serverId','deletedAt','resources']);
    validate(serverId(provider,entry.serverId)&&instant(entry.deletedAt)<now);
    for(const link of rows(entry.resources??[])){
      fields(link,['kind','id']);
      ref(link);
    }
  }
  for(const rate of rows(charges)){
    fields(rate,['kind','id','monthlyUsd']);
    ref(rate);
    validate(Number.isFinite(rate.monthlyUsd)&&rate.monthlyUsd>=0&&rate.monthlyUsd<=1e6);
  }
  return {provider,region,scope,deletions,charges,observedAt:new Date(now).toISOString()};
}

async function getJson(url,token){
  validate(token);
  const response=await fetch(url,{method:'GET',headers:{Authorization:'Bearer '+token},
    redirect:'error',signal:AbortSignal.timeout(30000)});
  validate(response.status===200);
  const chunks=[];
  let size=0;
  for await(const chunk of response.body){
    size+=chunk.length;
    validate(size<=limit*4);
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString());
}
async function awsJson(args){
  const {stdout}=await promisify(execFile)('aws',args,{timeout:90000,maxBuffer:limit*8,windowsHide:true,
    env:{...process.env,AWS_IGNORE_CONFIGURED_ENDPOINT_URLS:'true',AWS_EC2_METADATA_DISABLED:'true'}});
  return JSON.parse(stdout);
}
function checked(page){
  validate(page&&typeof page==='object'&&!page.error&&!page.errors&&!page.partial&&
    !page.incomplete&&!page.truncated&&!page.IsTruncated&&page.NextToken==null);
  return page;
}
async function pages(get,path,key){
  const ocean=Boolean(key);
  const all=[];
  let total,count;
  for(let n=1;n<=500;n++){
    // Never forward a bearer token to a provider-supplied continuation URL.
    const result=await get(path+(ocean?'?per_page=200':'?page_size=100')+'&page='+n);
    const data=rows(result[key||'data']);
    const size=ocean?result.meta?.total:result.results;
    if(n===1){total=size;count=result.pages;}
    validate(Number.isSafeInteger(total)&&total>=0&&total<=10000&&total===size);
    all.push(...data);
    validate(all.length<=total);
    if(ocean){
      const next=result.links?.pages?.next;
      validate((next==null||typeof next==='string')&&Boolean(next)===(all.length<total));
      if(!next)return all;
    }else{
      validate(result.page===n&&Number.isSafeInteger(count)&&count>=n&&count===result.pages);
      validate((n<count)===(all.length<total));
      if(n===count)return all;
    }
    validate(data.length);
  }
  throw Error('Page limit reached');
}
const numeric=id=>validate(serverId('do',id));
const owner=id=>id===null?null:numeric(id);
function locked(row){
  validate(row.locked===undefined||typeof row.locked==='boolean');
  return row.locked===true;
}
async function ocean(get,accountId){
  const {account}=await get('/account');
  validate((account.team==null?account.uuid:account.team.uuid)===accountId);
  const list=key=>pages(get,'/'+key,key);
  const droplets=(await list('droplets')).map(row=>({id:numeric(row.id)}));
  const reserved_ips=(await list('reserved_ips')).map(row=>({
    ip:row.ip,droplet:row.droplet===null?null:{id:numeric(row.droplet.id)},locked:locked(row)
  }));
  const volumes=(await list('volumes')).map(row=>({
    id:row.id,droplet_ids:rows(row.droplet_ids).map(numeric),locked:locked(row)
  }));
  const snapshots=(await list('snapshots')).map(row=>{
    validate(['droplet','volume'].includes(row.resource_type));
    return {id:row.id,resource_type:row.resource_type,
      ...(row.resource_type==='droplet'?{resource_id:numeric(row.resource_id)}:{})};
  });
  return {droplets,reserved_ips,volumes,snapshots};
}

async function linode(get,accountId){
  validate((await get('/account')).euuid===accountId);
  const instances=[],snapshots=[];
  for(const row of await pages(get,'/linode/instances')){
    const id=numeric(row.id);
    instances.push({id});
    validate(typeof row.backups?.enabled==='boolean');
    if(!row.backups.enabled)continue;
    const {snapshot}=await get('/linode/instances/'+id+'/backups');
    for(const item of [snapshot.current,snapshot.in_progress]){
      if(item!==null)snapshots.push({id:numeric(item.id),linode_id:id});
    }
  }
  const ips=[];
  for(const row of await pages(get,'/networking/ips')){
    validate(['ipv4','ipv6','ipv6/pool','ipv6/range'].includes(row.type));
    if(row.type!=='ipv4')continue;
    validate(typeof row.public==='boolean');
    // A zero owner can mean another service such as a NodeBalancer. Never treat it as free.
    if(row.public)ips.push({address:row.address,public:true,linode_id:row.linode_id===0?0:owner(row.linode_id)});
  }
  const volumes=(await pages(get,'/volumes')).map(row=>({
    id:numeric(row.id),status:row.status==='active'?'active':'other',linode_id:owner(row.linode_id),
    ...(row.linode_ids===undefined?{}:{linode_ids:rows(row.linode_ids).map(numeric)})
  }));
  return {instances,snapshots,ips,volumes};
}

async function ec2(aws,accountId,region){
  // CLI v2 automatically paginates JSON. Reject any leftover token or partial result.
  const run=async(...args)=>checked(await aws([...args,'--region',region,'--output','json',
    '--no-cli-pager','--no-cli-auto-prompt']));
  const identity=async()=>validate((await run('sts','get-caller-identity')).Account===accountId);
  await identity();
  const Reservations=rows((await run('ec2','describe-instances')).Reservations).map(row=>{
    validate(row.OwnerId===accountId);
    return {Instances:rows(row.Instances).map(item=>({InstanceId:item.InstanceId}))};
  });
  const Addresses=rows((await run('ec2','describe-addresses')).Addresses).map(row=>({
    AllocationId:row.AllocationId,Domain:row.Domain==='vpc'?'vpc':'unknown',
    PublicIp:Boolean(resourceId('do','ip',row.PublicIp)),
    AssociationId:Boolean(row.AssociationId||row.InstanceId||row.NetworkInterfaceId||row.PrivateIpAddress)
  }));
  const Volumes=rows((await run('ec2','describe-volumes')).Volumes).map(row=>({
    VolumeId:row.VolumeId,State:row.State==='available'?'available':'other',
    Attachments:rows(row.Attachments).length?[{}]:[]
  }));
  const Snapshots=rows((await run('ec2','describe-snapshots','--owner-ids','self')).Snapshots).map(row=>{
    validate(row.OwnerId===accountId);
    return {SnapshotId:row.SnapshotId};
  });
  await identity();
  return {Reservations,Addresses,Volumes,Snapshots};
}

export async function collect(config,{now=Date.now(),get,aws}){
  const input=prepare(config,now);
  const read=async path=>checked(await get(path,config.provider));
  const resources=config.provider==='aws'?await ec2(aws,config.accountId,config.region):
    config.provider==='do'?await ocean(read,config.accountId):await linode(read,config.accountId);
  const inventory={...input,...resources,complete:true};
  const report=auditResources(inventory,now);
  validate(report.complete);
  const output={...inventory,report};
  validate(Buffer.byteLength(JSON.stringify(output))<=limit);
  return output;
}

export async function captureFile(path,clients){
  const info=await lstat(path);
  validate(info.isFile()&&info.size<=limit&&path.endsWith('.json')&&!path.endsWith('.inventory.json'));
  const config=JSON.parse(await readFile(path,'utf8'));
  const target=path.slice(0,-5)+'.inventory.json';
  const {scope}=prepare(config,clients.now??Date.now());
  try{
    const previous=await lstat(target);
    validate(previous.isFile()&&previous.size<=limit);
    const old=JSON.parse(await readFile(target,'utf8'));
    validate(old.scope===scope&&old.complete===true&&old.report?.complete===true);
  }catch(error){
    if(error.code!=='ENOENT')throw error;
  }
  const result=await collect(config,clients);
  const tmp=target+'.'+randomUUID()+'.tmp';
  try{
    await writeFile(tmp,JSON.stringify(result),{flag:'wx',mode:0o600});
    await rename(tmp,target);
  }finally{
    await unlink(tmp).catch(()=>{});
  }
  return result.report;
}

export async function run(args,{capture=captureFile,wait=sleep}={}){
  const {values}=parseArgs({args,options:{capture:{type:'boolean'},config:{type:'string'},
    'interval-minutes':{type:'string'}}});
  validate(values.capture&&values.config);
  const interval=values['interval-minutes'];
  validate(interval===undefined||(/^\d+$/.test(interval)&&Number(interval)>=15&&Number(interval)<=1440));
  const clients={aws:awsJson,get:(path,provider)=>provider==='do'?
    getJson('https://api.digitalocean.com/v2'+path,process.env.DIGITALOCEAN_ACCESS_TOKEN):
    getJson('https://api.linode.com/v4'+path,process.env.LINODE_TOKEN)};
  do{
    const report=await capture(values.config,clients);
    console.log('Inventory saved',report.provider,report.observedAt,'review',report.findings.length,
      'retained',report.retained.priced+report.retained.unpriced);
    if(interval===undefined)return;
    await wait(Number(interval)*60000);
  }while(true);
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{await run(process.argv.slice(2));}
  catch{
    console.error('Inventory stopped. Check config, account, permissions and pagination. See RESOURCE-INVENTORY.fa.md.');
    process.exitCode=1;
  }
}
