import {sha256Hex} from './security.js';
import {trafficBatchLimit} from './inventory-traffic.js';

const MAX_DAYS=31;
const HOUR=3_600_000;
const DAY=24*HOUR;
const frequencies=['off','daily','weekly'];
const validId=value=>/^dc_[A-Za-z0-9-]{1,40}$/.test(value||'');

export function normalizeObservation(row,now=Date.now()){
  const at=Number.isSafeInteger(row.at)&&row.at<=now+60_000 ? row.at : now;
  const date=new Date(at);
  if(!Number.isFinite(date.getTime()))return null;
  const cost=Number.isFinite(row.mtdUsage)&&/^[A-Z]{3}$/.test(row.currency||'')?
    {value:row.mtdUsage,currency:row.currency,period:String(row.periodKind||'unknown').slice(0,40),
      start:typeof row.periodStart==='string'?row.periodStart.slice(0,10):null,partial:row.partial===true,at}:null;
  const transfer=Number.isFinite(row.transferUsedGb)&&row.transferUsedGb>=0?
    {used:row.transferUsedGb,quota:Number.isFinite(row.transferQuotaGb)&&row.transferQuotaGb>=0?row.transferQuotaGb:null,
      source:row.transferSource==='sampled-egress'?'sampled-egress':'account-pool',
      sampled:Number.isSafeInteger(row.sampled)?row.sampled:null,available:Number.isSafeInteger(row.available)?row.available:null,
      sampleSet:/^[a-f0-9]{64}$/.test(row.sampleSet||'')?row.sampleSet:null,at}:null;
  return cost||transfer ? {day:date.toISOString().slice(0,10),cost,transfer} : null;
}

export async function accountReportStorage(tx,body,now){
  const prefix='account-report:'+body.userId+':';
  const defaults={frequency:'off',routine:true,points:[]};
  if(body.action==='read'){
    const ids=[...new Set(Array.isArray(body.accounts)?body.accounts:[])].filter(validId);
    const accounts=await Promise.all(ids.map(async id=>{
      const saved=await tx.get(prefix+id);
      return {id,...defaults,...saved,points:Array.isArray(saved?.points)?saved.points:[]};
    }));
    return {ok:true,accounts};
  }
  if(!validId(body.account))return {ok:false};
  const key=prefix+body.account;
  const stored={...defaults,...await tx.get(key)};
  if(!Array.isArray(stored.points))stored.points=[];
  if(body.action==='settings'&&frequencies.includes(body.frequency)&&typeof body.routine==='boolean'){
    await tx.put(key,{...stored,frequency:body.frequency,routine:body.routine});
    return {ok:true};
  }
  if(body.action==='reserve'){
    if(stored.frequency!==body.frequency||!['daily','weekly'].includes(body.frequency))return {ok:false};
    const period=reportPeriod(body.frequency,now);
    if(stored.delivery?.[body.frequency]?.period===period)return {ok:false};
    const delivery={...stored.delivery,[body.frequency]:{period,status:'pending',at:now}};
    await tx.put(key,{...stored,delivery});
    return {ok:true,period};
  }
  if(body.action==='delivery'){
    const delivery=stored.delivery?.[body.frequency];
    if(delivery?.period!==body.period||!['sent','unknown'].includes(body.status))return {ok:false};
    await tx.put(key,{...stored,delivery:{...stored.delivery,[body.frequency]:{...delivery,status:body.status,at:now}}});
    return {ok:true};
  }
  if(body.action==='transfer-page'){
    const row=await mergeTransferPages(tx,'traffic-pending:'+body.userId+':'+body.account,body.row,now);
    if(!row)return {ok:true,changed:false};
    body={...body,action:'observe',row};
  }
  if(body.action!=='observe')return {ok:false};
  const sample=normalizeObservation(body.row||{},now);
  if(!sample)return {ok:true,changed:false};
  const minDay=new Date(now-(MAX_DAYS-1)*DAY).toISOString().slice(0,10);
  if(sample.day<minDay)return {ok:true,changed:false};
  const existing=stored.points.find(row=>row.day===sample.day);
  const due=(before,next)=>next&&(!before||next.at-before.at>=HOUR);
  const cost=due(existing?.cost,sample.cost)?sample.cost:existing?.cost??null;
  const transfer=due(existing?.transfer,sample.transfer)?sample.transfer:existing?.transfer??null;
  if(existing&&cost===existing.cost&&transfer===existing.transfer)return {ok:true,changed:false};
  const points=stored.points.filter(row=>row.day!==sample.day&&row.day>=minDay);
  points.push({day:sample.day,cost,transfer});
  points.sort((a,b)=>a.day.localeCompare(b.day));
  await tx.put(key,{...stored,points:points.slice(-MAX_DAYS)});
  return {ok:true,changed:true};
}

export function reportPeriod(frequency,now=Date.now()){
  const day=new Date(now);
  if(frequency==='weekly')day.setUTCDate(day.getUTCDate()-((day.getUTCDay()+6)%7));
  return day.toISOString().slice(0,10);
}

export function recentObservation(points,frequency,now=Date.now()){
  const limit=frequency==='weekly'?7*DAY:2*DAY;
  return [...points].reverse().find(point=>
    [point.cost?.at,point.transfer?.at].some(at=>Number.isFinite(at)&&now-at<limit));
}

// One temporary record per account, outside exported account history. A later
// refresh supersedes unfinished work. Keep only page totals and set digests.
async function mergeTransferPages(tx,key,row,now){
  const {run,runAt,total,offset,sampled,sampleSet,transferUsedGb}=row||{};
  const size=trafficBatchLimit;
  if(!/^[a-f0-9]{32}$/.test(run||'')||!Number.isSafeInteger(runAt)||runAt>now+60000||now-runAt>300000||
     Math.floor(runAt/DAY)!==Math.floor(now/DAY)||!Number.isSafeInteger(total)||total<=size||total>size*500||
     !Number.isSafeInteger(offset)||offset<0||offset>=total||offset%size||
     !Number.isSafeInteger(sampled)||sampled<0||sampled>Math.min(size,total-offset)||
     !Number.isFinite(transferUsedGb)||transferUsedGb<0||(!sampled&&transferUsedGb!==0)||
     !/^[0-9a-f]{64}$/.test(sampleSet||''))return null;
  const last=await tx.get(key);
  if(last&&(last.runAt>runAt||(last.runAt===runAt&&last.run!==run)))return null;
  const state=last?.run===run?last:{run,runAt,total,pages:{}};
  if(state.done||state.total!==total||state.runAt!==runAt||state.pages[offset])return null;
  state.pages[offset]={sampled,sampleSet,transferUsedGb};
  const pages=Object.values(state.pages);
  if(pages.length<Math.ceil(total/size)){
    await tx.put(key,state);
    return null;
  }
  await tx.put(key,{run,runAt,done:true});
  const count=pages.reduce((n,p)=>n+p.sampled,0);
  if(!count)return null;
  return {at:runAt,transferUsedGb:Number(pages.reduce((n,p)=>n+p.transferUsedGb,0).toFixed(2)),
    transferSource:'sampled-egress',sampled:count,available:total,
    sampleSet:await sha256Hex(pages.map(p=>p.sampleSet).join(','))};
}
