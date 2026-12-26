// A signed-in owner supplies normalized daily totals. No credentials, raw
// billing exports, account-wide totals or live provider requests belong here.
import {transferTrend} from './transfer-trend.js';

const DAY=86_400_000;
const iso=at=>new Date(at).toISOString().slice(0,10);
const fields=['provider','account','serverId','region','complete','cost','traffic','days'];

export function usageTemplate(scope,now=Date.now()){
  const count=new Date(now).getUTCDate()-1;
  const aws=scope.provider==='aws';
  return {...scope,complete:false,cost:'resource-USD',traffic:aws?'CloudWatch.NetworkOut.Sum.Bytes':null,
    days:Array.from({length:count},(_,i)=>[iso(now-(count-i)*DAY),null,null])};
}

// Each date must occur once, in order, including zero days. An absent series
// must be explicitly null throughout, never filled from a rate or forecast.
export function readUsageReport(raw,scope,now=Date.now()){
  if(typeof raw!=='string'||raw.length>2200)return null;
  let data;
  try{data=JSON.parse(raw);}catch{return null;}
  if(!data||data.complete!==true||Object.keys(data).length!==fields.length||
    !fields.every(key=>Object.hasOwn(data,key)))return null;
  const {provider,account,serverId,region,cost,traffic,days}=data;
  const aws=provider==='aws';
  if(!['aws','linode','do'].includes(provider)||provider!==scope.provider||account!==scope.account||
    serverId!==scope.serverId||region!==scope.region||typeof serverId!=='string'||
    (aws?(!/^i-(?:[a-f0-9]{8}|[a-f0-9]{17})$/.test(serverId)||typeof region!=='string'||!region):(!/^\d+$/.test(serverId)||region!==null)))return null;
  if((cost===null&&traffic===null)||(cost!==null&&cost!=='resource-USD')||
    (traffic!==null&&(!aws||traffic!=='CloudWatch.NetworkOut.Sum.Bytes')))return null;
  if(!Array.isArray(days)||!days.length||days.length!==new Date(now).getUTCDate()-1)return null;
  let micros=0,total=0;
  const history=[];
  for(const [i,row] of days.entries()){
    const at=Math.floor(now/DAY)*DAY-(days.length-i-1)*DAY-1;
    if(!Array.isArray(row)||row.length!==3||row[0]!==iso(at))return null;
    const [,usd,bytes]=row;
    if(cost){
      if(!Number.isFinite(usd)||usd<0||usd>1e8||Math.round(usd*1e6)/1e6!==usd)return null;
      micros+=Math.round(usd*1e6);
    }else if(usd!==null)return null;
    if(traffic){
      if(!Number.isSafeInteger(bytes)||bytes<0||!Number.isSafeInteger(total+bytes))return null;
      total+=bytes;
      history.push({at,trafficGiB:total/2**30});
    }else if(bytes!==null)return null;
  }
  const trend=history.length?transferTrend(history.map(p=>({day:iso(p.at),
    transfer:{source:'instance-egress',used:p.trafficGiB,at:p.at}})),now,true):null;
  return {through:days.at(-1)[0],spendUsd:cost?micros/1e6:null,trafficGiB:traffic?total/2**30:null,
    networkHistory:history,trend,canonical:JSON.stringify(data)};
}
