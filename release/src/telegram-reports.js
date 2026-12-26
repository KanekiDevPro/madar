// Keep complete HTML lines together. Cap strings at the field's source before escaping.
export function reportChunks(lines,max=3700) {
  const chunks=[];
  let current='';
  for(const line of lines){
    if(current && current.length+line.length+1>max){chunks.push(current);current='';}
    current+=(current?'\n':'')+line;
  }
  if(current)chunks.push(current);
  return chunks;
}

export function receiptFilters(args){
  const filters={};
  for(const arg of args){
    if(!filters.day && /^\d{4}-\d\d-\d\d$/.test(arg)){
      const parsed=new Date(arg);
      if(!Number.isFinite(parsed.getTime())||parsed.toISOString().slice(0,10)!==arg)return null;
      filters.day=arg;
    }else if(!filters.resourceFilter&&/^server=(?:[0-9]{1,32}|i-[0-9a-f]{8,17})$/.test(arg)){
      filters.resourceFilter=arg.slice(7);
    }else if(!filters.operationType && /^[a-z][a-z0-9_-]{0,48}$/i.test(arg)){
      filters.operationType=arg.toLowerCase();
    }else return null;
  }
  return filters;
}

export function searchPage(query){
  const match=query.trim().match(/^(.*?)\s+--page=(\d{1,6})$/);
  return {term:(match?match[1]:query).trim(),page:match?Number(match[2]):1};
}

export function monitorSummary(state,account){
  const rows=Object.entries(state.servers).filter(([key,row])=>key.startsWith(account+'|')&&row&&!row.misses);
  const up=rows.filter(([,row])=>row.up===true).length;
  const down=rows.filter(([,row])=>row.up===false).length;
  const alerts=[];
  if(state.auth[account])alerts.push('خطای اعتبار');
  if(state.errStreak[account])alerts.push(Number(state.errStreak[account])+' خطای پیاپی API');
  const seen=state.accountSeen[account];
  const date=Number.isFinite(seen)&&Number.isFinite(new Date(seen).getTime())?new Date(seen).toISOString().slice(0,16).replace('T',' ')+' UTC':'';
  const status=rows.length?`روشن یا در حال تغییر ${up} · خاموش ${down} · نامشخص ${rows.length-up-down}`:'وضعیت سرورها نامعلوم';
  return ['آخرین پایش',date,status,...alerts].filter(Boolean).join(' · ');
}

export function trafficTrend(history,en=false){
  const valid=(Array.isArray(history)?history:[]).filter(row=>row?.at!=null&&Number.isFinite(row.trafficGiB)&&row.trafficGiB>=0&&Number.isFinite(new Date(row.at).getTime()));
  const points=valid.sort((a,b)=>new Date(a.at).getTime()-new Date(b.at).getTime()).slice(-14);
  const lines=en?['<b>Server traffic trend · GiB</b>','Panel and monitoring samples · UTC']:['<b>روند مصرف سرور · GiB</b>','نمونه‌های ثبت‌شدهٔ پنل و پایش · UTC'];
  let previous=null;
  for(const point of points){
    const stamp=new Date(point.at).toISOString();
    const delta=previous?point.trafficGiB-previous.value:0;
    const change=previous&&previous.month===stamp.slice(0,7)&&delta>=0?' · +'+delta.toFixed(2):'';
    lines.push(stamp.slice(0,16).replace('T',' ')+' · '+point.trafficGiB.toFixed(2)+change);
    previous={month:stamp.slice(0,7),value:point.trafficGiB};
  }
  if(points.length<2)lines.push(en?'At least two samples are required to show a change.':'برای نمایش تغییر مصرف، دست‌کم دو نمونه لازم است.');
  return lines.join('\n');
}
