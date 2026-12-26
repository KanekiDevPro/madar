import {sshFingerprint} from './ssh-public.js';
const option=/^[A-Za-z0-9][A-Za-z0-9_.:+/-]{0,127}$/;

export async function workspaceProfile(tx,body){
  const key='workspace:'+body.userId;
  const previous=await tx.get(key);
  const labels=Array.isArray(previous?.labels)?previous.labels:[];
  const templates=Array.isArray(previous?.templates)?previous.templates:[];
  const keys=Array.isArray(previous?.keys)?previous.keys:[];
  const current={labels,templates,keys};
  if(body.action==='read')return {ok:true,...current};
  const name=typeof body.name==='string'?body.name.trim():null;
  if(body.action==='save-key'&&name&&name.length<=40){
    const fingerprint=await sshFingerprint(body.publicKey);
    if(!fingerprint)return {ok:false,reason:'invalid-key'};
    const saved=keys.find(row=>row.fingerprint===fingerprint);
    if(!saved&&keys.length>=20)return {ok:false,reason:'key-limit'};
    current.keys=[...keys.filter(row=>row.fingerprint!==fingerprint),{
      id:saved?.id||crypto.randomUUID(),name,fingerprint,publicKey:body.publicKey.trim().split(/ +/).slice(0,2).join(' ')
    }];
  }else if(body.action==='delete-key'&&keys.some(row=>row.id===body.id)){
    current.keys=keys.filter(row=>row.id!==body.id);
  }else if(body.action==='label'&&name!==null&&name.length<=40){
    const next=labels.filter(row=>row.providerId!==body.account||row.serverId!==body.serverId);
    if(name)next.push({providerId:body.account,serverId:body.serverId,name});
    if(next.length>200)return {ok:false,reason:'label-limit'};
    current.labels=next;
  }else if(body.action==='save-template'&&name&&name.length<=40&&
      [body.region,body.size,body.image].every(value=>typeof value==='string'&&option.test(value))){
    const previous=templates.find(row=>row.providerId===body.account&&row.name===name);
    const next=templates.filter(row=>row.id!==previous?.id);
    next.push({id:previous?.id||crypto.randomUUID(),name,providerId:body.account,region:body.region,size:body.size,image:body.image});
    if(next.length>12)return {ok:false,reason:'template-limit'};
    current.templates=next;
  }else if(body.action==='delete-template'&&/^[a-f0-9-]{36}$/.test(body.id||'')){
    current.templates=templates.filter(row=>row.id!==body.id);
  }else return {ok:false,reason:'invalid-workspace-entry'};
  await tx.put(key,current);
  return {ok:true,...current};
}
