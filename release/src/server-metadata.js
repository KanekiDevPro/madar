import {subscriptions,reserveSignals} from './scheduled-signals.js';
import {readUsageReport} from './server-usage.js';
const dimensions=['ip','region','plan','vcpu','ram','disk'];
const amounts=['trafficGiB','budgetUsd','groupBudgetUsd','spendLimitUsd'];
const day=86400000;

function parseMetadata(json,current,now,body){
  let data;
  try{data=JSON.parse(json);}catch{return null;}
  if(!data||typeof data!=='object'||Array.isArray(data))return null;
  const {note='',expiresOn='',maintenanceUntil=null,muteCost=false,muteTraffic=false,sampleTraffic=false}=data;
  if(typeof note!=='string'||note.length>500||typeof expiresOn!=='string'||
    typeof sampleTraffic!=='boolean'||typeof muteCost!=='boolean'||typeof muteTraffic!=='boolean')return null;
  if(expiresOn&&(!/^\d{4}-\d\d-\d\d$/.test(expiresOn)||!Number.isFinite(Date.parse(expiresOn))||
    new Date(expiresOn).toISOString().slice(0,10)!==expiresOn))return null;
  if(maintenanceUntil!=null&&(!Number.isSafeInteger(maintenanceUntil)||maintenanceUntil<=0||maintenanceUntil>253402300799999))return null;
  let plan=null;
  if(data.keepPlan===true){
    if(!current?.plan||Object.hasOwn(data,'plan'))return null;
    plan=current.plan;
  }else if(data.keepPlan!=null)return null;
  else if(data.plan!=null){
    const {verb,at,approved}=data.plan;
    if(!['poweron','shutdown','reboot','snapshot'].includes(verb)||approved!==true||
      !Number.isSafeInteger(at)||at<=now||at>now+366*day)return null;
    plan={verb,at};
    if(data.plan.execute===true){
      if(!body.approvalScope||!['reboot','shutdown','poweron'].includes(verb)||
        data.plan.confirmId!==String(body.serverId)||at<now+60000||at>now+7*day)return null;
      plan={...plan,execute:true};
    }else if(data.plan.execute!=null&&data.plan.execute!==false)return null;
  }
  const out={plan,sampleTraffic,note:note.trim(),expiresOn,maintenanceUntil,muteCost,muteTraffic};
  const usageReport=data.usageReport??'';
  if(typeof usageReport!=='string')return null;
  if(usageReport){
    if(usageReport===current?.usageReport){
      // A note edit may preserve a stale report without refreshing it.
      out.usageReport=current.usageReport;
      out.networkHistory=current.networkHistory;
    }else{
      const scope={provider:body.providerType,account:body.account,serverId:body.serverId,
        region:body.providerType==='aws'?body.providerRegion:null};
      const report=readUsageReport(usageReport,scope,now);
      if(!report)return null;
      out.usageReport=report.canonical;
      if(report.networkHistory.length)out.networkHistory=report.networkHistory;
    }
  }
  for(const key of amounts){
    const n=data[key]??null;
    if(n!=null&&(!Number.isFinite(n)||n<0.01||n>1e8))return null;
    out[key]=n;
  }
  return out;
}

export async function serverMetadata(tx,b,now){
  const prefix='workspace:meta:'+b.userId+':';
  const keyFor=row=>prefix+row.account+':'+row.serverId;
  // This separate one-use approval is deliberately outside all backup prefixes.
  const approvalKey=row=>'timer-approval:'+b.userId+':'+row.account+':'+row.serverId;
  if(b.action==='take-timer'){
    const key=keyFor(b),row=await tx.get(key),approval=await tx.get(approvalKey(b));
    if(!row?.plan?.execute||row.revision!==b.revision||row.plan.at>now)return {ok:false};
    const approved=approval?.id&&approval.at===row.plan.at&&approval.verb===row.plan.verb&&
      b.scope&&approval.scope===b.scope&&['shutdown','poweron','reboot'].includes(row.plan.verb);
    const state=now-row.plan.at>600000?'expired':approved?'claimed':'blocked';
    const lastTimed={verb:row.plan.verb,at:row.plan.at,state,id:approval?.id||null};
    await tx.delete(approvalKey(b));
    await tx.put(key,{...row,plan:null,lastTimed,revision:crypto.randomUUID()});
    return {ok:state==='claimed',...lastTimed};
  }
  if(b.action==='finish-timer'){
    const key=keyFor(b),row=await tx.get(key);
    if(!b.id||row?.lastTimed?.id!==b.id||row.lastTimed.state!=='claimed'||
      !['accepted','blocked','failed','unknown'].includes(b.state))return {ok:false};
    await tx.put(key,{...row,lastTimed:{...row.lastTimed,state:b.state}});
    return {ok:true};
  }
  if(b.action==='list'||b.action==='subscriptions'){
    const items=[...(await tx.list({prefix,limit:200})).values()];
    return {ok:true,items:b.action==='subscriptions'?subscriptions(items,now):items.map(({monitor,...fields})=>fields)};
  }
  if(b.action==='signals')return reserveSignals(tx,b,now,keyFor,row=>
    serverMetadata(tx,{userId:b.userId,action:'observe',rows:[row]},now));
  if(b.action==='observe'){
    // Only record resources explicitly enrolled by the owner.
    if(!Array.isArray(b.rows)||b.rows.length>200)return {ok:false};
    for(const row of b.rows){
      const key=keyFor(row);
      const item=await tx.get(key);
      if(!item)continue;
      const last=item.history.at(-1);
      const point={at:now};
      for(const name of dimensions)point[name]=row[name]??last?.[name]??null;
      const changed=!last||dimensions.some(k=>point[k]!==last[k]);
      const sameDay=last&&Math.floor(last.at/day)===Math.floor(now/day);
      const measured=Number.isFinite(row.trafficGiB)&&row.trafficGiB>=0;
      if(measured)point.trafficGiB=row.trafficGiB;
      if(!changed&&sameDay){
        if(!measured||last.trafficGiB===point.trafficGiB)continue;
        item.history.pop();
      }
      item.history=[...item.history.slice(-30),point];
      await tx.put(key,item);
    }
    return {ok:true};
  }
  if(b.action!=='metadata')return {ok:false};
  const key=keyFor(b),current=await tx.get(key);
  if((current?.revision||'')!==(b.revision||''))return {ok:false,reason:'stale'};
  const fields=parseMetadata(b.metadata,current,now,b);
  if(!fields)return {ok:false,reason:'invalid'};
  if(!current&&(await tx.list({prefix,limit:200})).size>=200)return {ok:false,reason:'capacity'};
  const monitor={...current?.monitor};
  if(current?.trafficGiB!==fields.trafficGiB||current?.budgetUsd!==fields.budgetUsd||current?.sampleTraffic!==fields.sampleTraffic)delete monitor.at;
  if(fields.plan?.execute&&fields.plan!==current?.plan){
    await tx.put(approvalKey(b),{id:crypto.randomUUID(),scope:b.approvalScope,verb:fields.plan.verb,at:fields.plan.at});
  }else if(!fields.plan?.execute&&current?.plan?.execute)await tx.delete(approvalKey(b));
  await tx.put(key,{...fields,...(current?.lastTimed?{lastTimed:current.lastTimed}:{}),monitor,account:b.account,serverId:b.serverId,revision:crypto.randomUUID(),history:current?.history||[]});
  return {ok:true};
}
