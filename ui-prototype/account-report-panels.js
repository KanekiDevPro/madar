function measure(point,kind){
  return kind==='cost'?point.cost?.value:point.transfer?.used;
}

const groupLabels={daily:'روزانه',weekly:'هفتگی',monthly:'ماهانه'};

// Report values are cumulative observations. Keep the final sample per UTC bucket.
export function reportSeries(rows,kind,group){
  const periods=new Map();
  for(const row of Array.isArray(rows)?rows:[]){
    if(!/^\d{4}-\d{2}-\d{2}$/.test(row?.day)||!Number.isFinite(measure(row,kind)))continue;
    const day=new Date(row.day+'T00:00:00Z');
    if(!Number.isFinite(day.getTime())||day.toISOString().slice(0,10)!==row.day)continue;
    if(group==='weekly')day.setUTCDate(day.getUTCDate()-((day.getUTCDay()+6)%7));
    const key=day.toISOString().slice(0,group==='monthly'?7:10);
    if(!periods.has(key)||periods.get(key).day<row.day)periods.set(key,row);
  }
  const points=[...periods.values()].sort((a,b)=>a.day.localeCompare(b.day));
  const latest=points.at(-1);
  const comparable=points.filter(point=>{
    if(point===latest)return true;
    if(kind==='cost'){
      const a=point.cost,b=latest.cost;
      return a.currency===b.currency&&a.period===b.period&&a.start&&a.start===b.start&&
        !a.partial&&!b.partial&&['calendar-mtd','ce-month-window'].includes(a.period);
    }
    const a=point.transfer,b=latest.transfer;
    return a.source===b.source&&(a.source==='account-pool'||a.sampleSet&&a.sampleSet===b.sampleSet)
      &&point.day.slice(0,7)===latest.day.slice(0,7);
  });
  return {points,comparable};
}

function reading(point,kind,fa,money){
  if(kind==='cost')return money(point.cost.value,point.cost.currency);
  return fa(point.transfer.used)+(point.transfer.source==='sampled-egress'?' GiB':' GB');
}

function historyChart(series,comparable,kind,esc,fa,money){
  const last=series.at(-1);
  const points=series.filter(point=>kind==='cost'?point.cost.currency===last.cost.currency:point.transfer.source===last.transfer.source);
  const values=points.map(point=>measure(point,kind));
  const low=Math.min(0,...values),high=Math.max(0,...values);
  const span=high-low||1;
  const baseline=100*high/span;
  const latest=points.at(-1);
  const bars=points.map((point,i)=>{
    const value=values[i],y=100*(high-value)/span;
    return `<span class="${comparable.includes(point)?'current':'other'}" title="${esc(point.day)} · ${reading(point,kind,fa,money)}"><i style="top:${Math.min(y,baseline)}%;height:${Math.abs(y-baseline)}%"></i></span>`;
  }).join('');
  return `<figure class="report-chart">
    <figcaption>آخرین مشاهده <strong><bdi dir="ltr">${reading(latest,kind,fa,money)}</bdi></strong>
      <small>${fa(points.length)} مشاهدهٔ هم‌واحد${points.length>comparable.length?' · خاکستری برای دوره یا پوشش متفاوت':''}</small></figcaption>
    <div dir="ltr" class="report-bars" aria-hidden="true" style="--zero:${baseline}%">${bars}</div>
    <div dir="ltr" class="report-dates"><span>${esc(points[0].day)}</span>${points.length>1?`<span>${esc(latest.day)}</span>`:''}</div>
  </figure>`;
}

export function projectionText(row,fa,money){
  if(row?.periodKind==='billing-uninvoiced'||row?.provider==='linode')return 'بازهٔ صورتحساب با ماه تقویمی تطابق قطعی ندارد.';
  const estimate=row?.projectedEom;
  if(!row||row.error||row.partial||row.freshness?.stale||!Number.isFinite(row.mtdUsage)||
    !['calendar-mtd','ce-month-window'].includes(row.periodKind)||!row.periodStart||
    !/^[A-Z]{3}$/.test(row.currency)||!Number.isFinite(estimate?.value)||
    !Number.isInteger(estimate.elapsedDays)||!Number.isInteger(estimate.daysInMonth)||
    estimate.elapsedDays<1||estimate.daysInMonth<estimate.elapsedDays||estimate.daysInMonth>31||estimate.daysInMonth<28)
    return 'دادهٔ معتبر و تازه کافی نیست.';
  return `<bdi dir="ltr">${money(estimate.value,row.currency)}</bdi>
    <small class="billing-note">برآورد بر پایهٔ ${fa(estimate.elapsedDays)} روز از ${fa(estimate.daysInMonth)} روز، پیش از کسر اعتبار</small>`;
}

export function historyPanel(report,kind,esc,fa,money,billing=[]){
  const accounts=report.accounts;
  const account=accounts.find(row=>row.id===report.selected)||accounts[0];
  const group=Object.hasOwn(groupLabels,report.group)?report.group:'daily';
  const {points,comparable}=reportSeries(account?.points,kind,group);
  const peak=Math.max(1,...comparable.map(point=>Math.abs(measure(point,kind))));
  const label=kind==='cost'?'تاریخچهٔ هزینهٔ مشاهده‌شده':'تاریخچهٔ ترافیک مشاهده‌شده';
  const forecast=kind==='cost'&&account?billing.find(row=>row.providerId===account.id):null;
  return `<section class="panel history-panel"><div class="panel-heading"><div><h2>${label}</h2>
    <p>آخرین مشاهدهٔ هر ${group==='weekly'?'هفته از دوشنبه':group==='monthly'?'ماه میلادی':'روز'} به وقت UTC از حداکثر 31 روز ثبت‌شده</p></div>
    <div class="report-controls"><label>حساب <select class="field" data-report-account ${accounts.length?'':'disabled'}>${accounts.map(row=>`<option value="${esc(row.id)}" ${account?.id===row.id?'selected':''}>${esc(row.name)}</option>`).join('')}</select></label>
    <label>نمای گزارش <select class="field" data-report-group>${Object.entries(groupLabels).map(([id,name])=>`<option value="${id}" ${group===id?'selected':''}>${name}</option>`).join('')}</select></label></div></div>
    ${report.loading?'<p role="status">در حال خواندن گزارش‌ها…</p>':report.error?' <p role="alert">دریافت تاریخچه ممکن نشد.</p>':''}
    ${forecast?`<p class="report-forecast">پیش‌بینی پایان ماه · ${projectionText(forecast,fa,money)}</p>`:''}
    ${points.length?`${historyChart(points,comparable,kind,esc,fa,money)}<div class="table-wrap history-scroll" tabindex="0" role="region" aria-label="${label}"><table aria-label="${label}"><thead><tr><th>روز مشاهده</th><th>مقدار</th><th>مقایسه در دورهٔ جاری</th><th>بازه یا پوشش</th></tr></thead><tbody>
    ${points.slice().reverse().map(point=>{
      const value=measure(point,kind);
      const detail=kind==='cost'?(point.cost.start||'بازهٔ شروع نامشخص')+(point.cost.partial?' · ناقص':''):
        point.transfer.source==='sampled-egress'?`نمونهٔ خروجی · ${fa(point.transfer.sampled)} از ${fa(point.transfer.available)} سرور`:
          point.transfer.quota==null?'استخر حساب':`استخر حساب · سهمیهٔ ${fa(point.transfer.quota)} GB`;
      return `<tr><td><bdi dir="ltr">${esc(point.day)}</bdi></td>
        <td><bdi dir="ltr">${reading(point,kind,fa,money)}</bdi></td>
        <td>${comparable.includes(point)?`<meter class="history-meter" max="${peak}" value="${Math.abs(value)}" aria-label="قدر مطلق مقدار نسبت به بیشترین مشاهده در دوره"></meter>`:'—'}</td>
        <td>${esc(detail)}</td></tr>`;
    }).join('')}</tbody></table></div>`:!report.loading&&!report.error?'<p class="empty">برای این حساب هنوز نمونه‌ای ثبت نشده است.</p>':''}
  </section>`;
}

export function reportSettings(report,esc){
  if(!report.accounts.length)return '';
  return `<section class="panel settings-panel"><h2>گزارش و اعلان حساب‌ها</h2>
    ${report.accounts.map(row=>`<form class="workspace-form" data-report-form data-provider="${esc(row.id)}">
      <strong><bdi>${esc(row.name)}</bdi></strong>
      <label>خلاصهٔ تلگرام <select class="field" name="frequency">${Object.entries({off:'خاموش',daily:'روزانه',weekly:'هفتگی'}).map(([id,label])=>
        `<option value="${id}" ${row.frequency===id?'selected':''}>${label}</option>`).join('')}</select></label>
      <label class="select-results"><span><input name="routine" type="checkbox" ${row.routine?'checked':''}> اعلان‌های معمول</span></label>
      ${row.delivery?.[row.frequency]?`<small>آخرین خلاصه · ${row.delivery[row.frequency].status==='sent'?'ارسال شد':'تحویل تأیید نشده'}</small>`:''}
      <button class="btn small" type="submit">ذخیره</button></form>`).join('')}</section>`;
}
