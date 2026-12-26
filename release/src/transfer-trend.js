const DAY=86_400_000;
const positive=n=>Number.isFinite(n)&&n>0;
const nonnegative=n=>Number.isFinite(n)&&n>=0;
const dateValid=ms=>Number.isSafeInteger(ms)&&Number.isFinite(new Date(ms).getTime());
const dayString=ms=>new Date(ms).toISOString().slice(0,10);

// Only use the final continuous run of comparable daily observations.
// A missing day, a changed sample population or a meter reset starts a new run.
export function transferTrend(points,now=Date.now(),instance=false){
  const rows=(points||[]).filter(p=>p?.transfer).slice(-9);
  const last=rows.at(-1)?.transfer;
  if(!last||!dateValid(last.at)||last.at>now||now-last.at>1.5*DAY||
    dayString(last.at).slice(0,7)!==dayString(now).slice(0,7))return null;
  const pool=last.source==='account-pool';
  if(instance&&!['instance-transfer','instance-egress'].includes(last.source))return null;
  if(!instance&&!pool&&!(last.source==='sampled-egress'&&/^[a-f0-9]{64}$/.test(last.sampleSet)&&
    positive(last.sampled)&&last.available>=last.sampled))return null;
  const run=[];
  for(const point of rows.reverse()){
    const t=point.transfer, next=run[0];
    if(!dateValid(t.at)||dayString(t.at)!==point.day||point.day.slice(0,7)!==dayString(now).slice(0,7)||
      !nonnegative(t.used)||t.source!==last.source||
      (pool?t.quota!==last.quota:t.sampleSet!==last.sampleSet||t.sampled!==last.sampled||t.available!==last.available)||
      (next&&(next.used<t.used||next.at-t.at<DAY/2||next.at-t.at>1.5*DAY||
        dayString(t.at+DAY)!==dayString(next.at))))break;
    run.unshift(t);
  }
  if(!run.length)return null;
  const rates=run.slice(1).map((t,i)=>(t.used-run[i].used)*DAY/(t.at-run[i].at));
  const prior=rates.slice(0,-1).sort((a,b)=>a-b);
  const median=prior.length>=3?(prior[Math.floor((prior.length-1)/2)]+prior[Math.floor(prior.length/2)])/2:null;
  const latest=rates.at(-1)??null;
  const spike=median===null?null:latest>=Math.max(1,3*median);
  const average=rates.length>=3?(last.used-run[0].used)*DAY/(last.at-run[0].at):null;
  let outcome='unknown',eta=null;
  if(pool&&positive(last.quota)){
    const left=last.quota-last.used;
    if(left<=0)outcome='reached';
    else if(positive(average)){
      const predicted=last.at+DAY*left/average;
      const d=new Date(last.at),reset=Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,1);
      if(predicted>=reset)outcome='next-month';
      else if(predicted<=now)outcome='refresh';
      else{outcome='expected';eta=predicted;}
    }
  }
  return {pool,count:run.length,at:last.at,latest,median,average,spike,outcome,eta};
}

