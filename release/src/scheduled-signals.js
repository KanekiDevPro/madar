import {capabilities} from './provider-capabilities.js';
import { transferTrend } from './transfer-trend.js';
import { accountReportStorage } from './account-reports.js';
import {readUsageReport} from './server-usage.js';

const interval=6*3600000;
const verbs={reboot:'راه‌اندازی مجدد',poweron:'روشن‌کردن',shutdown:'خاموش‌کردن',snapshot:'اسنپ‌شات'};
const period=ms=>new Date(ms).toISOString().slice(0,7);
const cap=6;
const due=(item,now)=>!item.monitor?.at||now-item.monitor.at>=interval||period(item.monitor.at)!==period(now);

export function subscriptions(items,now){
  return items.filter(item=>item.plan||item.budgetUsd||item.trafficGiB||item.sampleTraffic)
    .map(item=>({account:item.account,serverId:item.serverId,revision:item.revision,
      at:item.monitor?.at||0,traffic:!!(item.trafficGiB||item.sampleTraffic),cost:!!item.budgetUsd,
      due:due(item,now)})).sort((a,b)=>a.at-b.at);
}

function updateMonitor(item,row,now){
  const source=row.approxTraffic?'instance-egress':'instance-transfer';
  const day=new Date(now).toISOString().slice(0,10);
  const traffic=Number.isFinite(row.trafficGiB)&&row.trafficGiB>=0?row.trafficGiB:null;
  const history=(item.monitor?.history||[]).filter(point=>point.day.startsWith(period(now))&&(traffic==null||point.day!==day));
  if(traffic!=null)history.push({day,transfer:{at:now,used:traffic,source}});
  return {...item.monitor,at:now,traffic,history:history.slice(-9),cost:row.cost??null,
    approx:row.approx===true,approxTraffic:row.approxTraffic===true};
}

function spikeDetails(trend,scope,unit){
  return 'جهش ترافیک '+scope+' · نرخ روزانه '+trend.latest.toFixed(2)+' در برابر میانهٔ '+trend.median.toFixed(2)+' '+unit;
}

function reportAlerts(item,scope,now,monitor,lines){
  if(!item.usageReport||!scope)return;
  const report=readUsageReport(item.usageReport,{...scope,account:item.account,serverId:item.serverId},now);
  if(!report)return;
  const {through,spendUsd,trafficGiB,trend}=report;
  const {maintenanceUntil,muteCost,muteTraffic,spendLimitUsd}=item;
  const suffix=' · گزارش دستی تا پایان '+through+' UTC';
  const key=period(now)+':'+spendLimitUsd;
  if(!(maintenanceUntil>now&&muteCost)&&spendLimitUsd&&spendUsd!=null&&spendUsd>=spendLimitUsd&&monitor.spendKey!==key){
    lines.push('هزینهٔ منتسب به سرور '+spendUsd.toFixed(2)+' / '+spendLimitUsd+' USD'+suffix);
    monitor.spendKey=key;
  }
  if(trafficGiB==null||maintenanceUntil>now&&muteTraffic)return;
  const limit=period(now)+':'+item.trafficGiB;
  if(item.trafficGiB&&trafficGiB>=item.trafficGiB&&monitor.networkKey!==limit){
    lines.push('CloudWatch NetworkOut '+trafficGiB.toFixed(2)+' / '+item.trafficGiB+' GiB'+suffix);
    monitor.networkKey=limit;
  }
  if(item.trafficGiB&&trend?.spike&&monitor.networkSpikeDay!==through){
    lines.push(spikeDetails(trend,'CloudWatch NetworkOut','GiB')+suffix);
    monitor.networkSpikeDay=through;
  }
}

// Called inside the same transaction as history writes. Reread settings so
// cancellation, maintenance and account silence take effect before reservation.
export async function reserveSignals(tx,b,now,keyFor,observe){
  if(!Array.isArray(b.rows)||b.rows.length>4||!Array.isArray(b.accounts))return {ok:false};
  const {accounts}=await accountReportStorage(tx,{userId:b.userId,action:'read',accounts:b.accounts},now);
  const allowed=new Set(accounts.filter(a=>a.routine!==false&&!b.quiet).map(a=>a.id));
  const alerts=[];
  const scopes=new Map((b.scopes||[]).map(s=>[s.account,s]));
  for(const row of b.rows){
    const key=keyFor(row),item=await tx.get(key);
    if(!item||item.revision!==row.revision||!due(item,now))continue;
    await observe(row);
    const latest=await tx.get(key);
    latest.monitor=updateMonitor(item,row,now);
    await tx.put(key,latest);
  }
  if(!allowed.size)return {ok:true,alerts};
  const items=(await tx.list({prefix:'workspace:meta:'+b.userId+':',limit:200})).values();
  for(const item of items){
    if(!allowed.has(item.account)||alerts.length>=cap)continue;
    const monitor=item.monitor||{},lines=[];
    reportAlerts(item,scopes.get(item.account),now,monitor,lines);
    const {plan,maintenanceUntil,muteCost,muteTraffic,budgetUsd,trafficGiB}=item;
    if(plan&&!plan.execute&&plan.at<=now&&verbs[plan.verb]&&monitor.review!==plan.verb+plan.at){
      lines.push('موعد بررسی '+verbs[plan.verb]+' · '+new Date(plan.at).toISOString().slice(0,16)+' UTC · عملیاتی اجرا نشده است. تأیید جداگانه در پنل لازم است.');
      monitor.review=plan.verb+plan.at;
    }
    if(!due(item,now)){
      const month=period(now);
      if(!(maintenanceUntil>now&&muteTraffic)&&(trafficGiB||item.sampleTraffic)&&monitor.traffic!=null){
        const trend=transferTrend(monitor.history,now,true);
        const day=trend?.spike?new Date(trend.at).toISOString().slice(0,10):null;
        if(trend?.spike&&monitor.spikeDay!==day){
          lines.push(spikeDetails(trend,monitor.approxTraffic?'خروجی تخمینی سرور':'سرور','GiB'));
          monitor.spikeDay=day;
        }
      }
      if(!(maintenanceUntil>now&&muteCost)&&budgetUsd&&Number.isFinite(monitor.cost)&&monitor.cost>=budgetUsd&&monitor.costKey!==month+':'+budgetUsd){
        lines.push('نرخ ماهانهٔ پلن '+(monitor.approx?'تقریبی ':'')+monitor.cost.toFixed(2)+' / '+budgetUsd+' USD · مبلغ صورتحساب نیست.');
        monitor.costKey=month+':'+budgetUsd;
      }
      if(!(maintenanceUntil>now&&muteTraffic)&&trafficGiB&&Number.isFinite(monitor.traffic)&&monitor.traffic>=trafficGiB&&monitor.trafficKey!==month+':'+trafficGiB){
        lines.push('ترافیک '+(monitor.approxTraffic?'تخمینی خروجی ':'')+monitor.traffic.toFixed(2)+' / '+trafficGiB+' GiB');
        monitor.trafficKey=month+':'+trafficGiB;
      }
    }
    if(!lines.length)continue;
    alerts.push({account:item.account,serverId:item.serverId,text:lines.join('\n')});
    await tx.put(keyFor(item),{...item,monitor});
  }
  for(const account of accounts){
    if(alerts.length>=cap||!allowed.has(account.id))continue;
    const trend=transferTrend(account.points,now);
    if(!trend?.spike)continue;
    const day=new Date(trend.at).toISOString().slice(0,10);
    const key='traffic-spike:'+b.userId+':'+account.id;
    if(await tx.get(key)===day)continue;
    alerts.push({account:account.id,text:spikeDetails(trend,trend.pool?'استخر حساب':'خروجی تخمینی نمونه',trend.pool?'GB':'GiB')+' · '+day+' UTC'});
    await tx.put(key,day);
  }
  return {ok:true,alerts};
}

export function sampledEgress(data){
  if(!['ok','partial'].includes(data?.status)||data.error||data.unavailable||!Number.isFinite(data.usedBytes)||data.usedBytes<0)return null;
  const creation=data.creationCoverage;
  const coverage=['known','not-yet-elapsed'].includes(creation?.status)?creation.coverage:data.coverage;
  const {requestedSeconds:r,coveredSeconds:c}=coverage||{};
  if(!Number.isFinite(r)||!Number.isFinite(c)||r<=0||c>r||c/r<0.9)return null;
  return Number((data.usedBytes/2**30).toFixed(2));
}

async function sample(item,p,norm,env,services){
  const {ip,region,plan,vcpu,ram,disk}=services.formatServerForWeb(norm,p);
  const {traffic,rate}=capabilities(p.type);
  const row={account:p.id,serverId:String(norm.id),revision:item.revision,ip,region,plan,vcpu,ram,disk,
    approx:rate==='estimate',approxTraffic:traffic==='egress-estimate',cost:norm.priceMonthly,trafficGiB:null};
  if(item.traffic&&traffic==='transfer'){
    const data=await services.getLinodeTraffic(p,row.serverId,env,{retry:false});
    if(!data.error&&!data.unavailable)row.trafficGiB=data.usedGb;
  }else if(item.traffic&&traffic==='egress-estimate'){
    row.trafficGiB=sampledEgress(await services.getDigitalOceanTraffic(p,row.serverId,env,norm.createdAt));
  }
  if(item.cost&&rate==='regional'&&/^[a-z0-9-]{1,80}$/i.test(plan)&&services.hasTime(env,8000)){
    const type=await services.apiRequest(p,'/linode/types/'+plan,'GET',null,env,null,{retry:false});
    if(!type.error&&(!type.id||type.id===plan)){
      const regional=services.linodeRegionPrices(type)?.[region];
      row.cost=regional?regional.monthly:services.linodeTypePrice(type)?.monthly;
    }
  }
  return row;
}

export async function runScheduledSignals(userId,env,inventory,providers,quiet,selected,services){
  const {controlCall,hasTime,sendTelegramMessage,escapeHtml,noteError}=services;
  const call=body=>controlCall(env,userId,'auth',{op:'server-meta',...body});
  const rows=[];
  for(const item of selected){
    if(rows.length>=4||!hasTime(env,8000))break;
    const live=inventory.get(item.account+':'+item.serverId);
    const rules=capabilities(live?.p?.type);
    if(!rules||!item.due||(!item.cost&&(!item.traffic||!rules.traffic)))continue;
    if(live.p.type!=='aws'&&!/^\d+$/.test(item.serverId))continue;
    try{rows.push(await sample(item,live.p,live.norm,env,services));}
    catch(error){await noteError(userId,'monitor:sample',error,env);
      rows.push({account:item.account,serverId:item.serverId,revision:item.revision});
    }
  }
  const scopes=providers.map(p=>({account:p.id,provider:p.type,region:p.type==='aws'?p.region:null}));
  const claimed=await call({action:'signals',rows,accounts:providers.map(p=>p.id),scopes,quiet:quiet||!hasTime(env,4000)});
  if(!claimed.ok||!claimed.alerts.length)return;
  const lines=claimed.alerts.map(a=>'• <code>'+escapeHtml(a.account+(a.serverId?' / '+String(a.serverId).slice(0,80):''))+'</code>\n'+escapeHtml(a.text));
  // An ambiguous Telegram response must not replay an old or cancelled review.
  try{await sendTelegramMessage(userId,'<b>یادآوری‌های پایش مدار</b>\n\n'+lines.join('\n\n'),env);}
  catch(error){await noteError(userId,'monitor:signals',error,env);}
}
