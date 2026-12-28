import {capabilities} from '../release/src/provider-capabilities.js';
// Only retain a short, session-local list of issue codes. The caller resets on sign-out.
export function accountIssues(row,previous=[]){
  if(row.status==='complete'&&!row.reason)return previous;
  const current={reason:row.reason||(row.status==='partial'?'partial-pages':'read-failed'),at:row.attemptedAt};
  return [current,...previous.filter(entry=>entry.at!==current.at||entry.reason!==current.reason)].slice(0,5);
}

export function accountHealth(row,issues,causes,esc,fa,timestamp){
  const delay=Number.isFinite(row.elapsedMs)&&row.elapsedMs>=0?fa(row.elapsedMs)+' میلی‌ثانیه':'نامشخص';
  const access=['unauthorized','invalid-credentials'].includes(row.reason)?'احراز هویت رد شد':
    row.reason==='permission-denied'?'مجوز خواندن رد شد':
    row.status==='complete'?'دسترسی خواندن تأیید شد':'وضعیت دسترسی نامشخص';
  return `<small data-account-latency>زمان دریافت فهرست ${delay} · ${access}</small>
    ${issues.length?`<details class="account-issues"><summary>خطاهای اخیر این نشست (${fa(issues.length)})</summary>
      <ul>${issues.map(issue=>`<li>${timestamp(issue.at)} · ${esc(Object.hasOwn(causes,issue.reason)?causes[issue.reason]:causes['read-failed'])}</li>`).join('')}</ul></details>`:''}`;
}

export function snapshotNotes(provider){
  const guidance={
    backup:'اسنپ‌شات بخشی از سرویس بکاپ است. برای بازیابی، در ربات همان سرور و نسخهٔ موفق را بررسی کنید. بازیابی، داده‌های دیسک را بازنویسی می‌کند.',
    volume:'نسخه‌های EBS به دیسک‌های متصل مربوط‌اند. ساخت دیسک تازه از یک نسخه، سرور را خودکار بازیابی نمی‌کند.',
    image:'حداقل ظرفیت دیسک، اندازهٔ فضای مصرفی اسنپ‌شات نیست. گزینهٔ نصب مجدد سیستم‌عامل برای بازیابی این نسخه نیست.'
  };
  return `<div class="snapshot-notes"><p>${guidance[capabilities(provider)?.restore]||''}</p>
    <p>نگه‌داری نسخه ممکن است هزینه داشته باشد. نرخ و تاریخ انقضا از حساب دریافت نشده‌اند. زمان‌بندی و حذف خودکار در مدار متوقف‌اند.</p></div>`;
}

export function comparisonTable(selected,other,region,regionalRate,esc,fa,money){
  if(!selected||!other||selected.s===other.s)return '';
  const plans=[selected,other];
  const quantity=(value,unit)=>Number.isFinite(value)&&value>0?fa(value)+' '+unit:'—';
  const price=(value,precision)=>Number.isFinite(value)&&value>=0?money(value,'USD',precision):'—';
  /** @type {Array<[string,(plan:any)=>string]>} */
  const rows=[
    ['ماهانه',plan=>price(regionalRate(plan,region).monthly,2)],
    ['ساعتی',plan=>price(regionalRate(plan,region).hourly,4)],
    ['پردازنده',plan=>quantity(plan.c,'vCPU')],
    ['حافظه',plan=>quantity(plan.m,'MB')],
    ['دیسک',plan=>quantity(plan.d,'GB')],
    ['ترافیک',plan=>quantity(plan.tr,'TB')]
  ];
  return `<table aria-label="مقایسهٔ پلن‌ها در منطقهٔ انتخابی"><thead><tr><th scope="col">مشخصات</th>
    ${plans.map(plan=>`<th scope="col"><bdi>${esc(plan.s)}</bdi></th>`).join('')}</tr></thead>
    <tbody>${rows.map(([label,format])=>`<tr><th scope="row">${label}</th>${plans.map(plan=>`<td><bdi dir="ltr">${format(plan)}</bdi></td>`).join('')}</tr>`).join('')}</tbody></table>
    <p class="help-text">خط تیره یعنی مقدار اعلام نشده است. ترافیک پلن سهمیهٔ باقی‌ماندهٔ حساب را نشان نمی‌دهد.</p>`;
}


export function backupVersionCount(row,fa){
  if(Number.isSafeInteger(row.snapshotsKept)&&row.snapshotsKept>=0)return fa(row.snapshotsKept);
  return Number.isSafeInteger(row.verifiedMinimum)&&row.verifiedMinimum>0?
    'حداقل '+fa(row.verifiedMinimum)+' نسخهٔ معتبر · فهرست کامل در دسترس نیست':'شمارش در دسترس نیست';
}

function localNumber(input){
  return String(input??'').trim().replace(/[۰-۹٠-٩]/g,c=>String(c.charCodeAt(0)%16)).replace('٫','.');
}
export function recoveryEstimate(minimum,target,storage,host,months){
  const number=(input,duration=false)=>{
    const value=localNumber(input);
    if(!value&&!duration)return null;
    if(!/^(?:0|[1-9]\d{0,6})(?:\.\d{1,4})?$/.test(value))throw Error('عدد معتبر با حداکثر چهار رقم اعشار وارد کنید.');
    const n=Number(value);
    if(duration&&(!Number.isInteger(n)||n<1||n>120))throw Error('مدت باید بین 1 تا 120 ماه کامل باشد.');
    return n;
  };
  const min=number(minimum),size=number(target),a=number(storage),b=number(host),period=number(months,true);
  if(size===0)throw Error('ظرفیت مقصد باید بیشتر از صفر باشد.');
  const compatible=!min||size===null?null:size>=min;
  const units=a===null||b===null?null:(Math.round(a*10000)+Math.round(b*10000))*period;
  return {compatible,total:units===null?null:(Math.round(units/100)/100).toFixed(2)};
}

function recoveryFields(sn){
  const aws=!!sn.volumeId;
  const min=aws?sn.volumeSizeGiB:sn.minDiskGB;
  const limit=Number.isFinite(min)&&min>0?String(min):'';
  return `<div class="workspace-form" data-recovery-check data-minimum="${limit}">
    <p class="help-text">برآورد محلی برای مقصد آزمایشی جداگانه است. مبلغ ماهانهٔ کامل را از حساب وارد کنید. مالیات و هزینهٔ انتقال لحاظ نمی‌شوند.</p>
    <label>ظرفیت دیسک مقصد (${aws?'GiB':'GB'})<input class="field" dir="ltr" inputmode="decimal" data-size maxlength="12"></label>
    <label>نگهداری نسخه (دلار در ماه)<input class="field" dir="ltr" inputmode="decimal" data-storage maxlength="12"></label>
    <label>هزینهٔ مقصد (دلار در ماه)<input class="field" dir="ltr" inputmode="decimal" data-host maxlength="12"></label>
    <label>تعداد ماه<input class="field" inputmode="numeric" data-months value="1" maxlength="3"></label>
    <output aria-live="polite">ظرفیت و هزینه هنوز بررسی نشده‌اند.</output>
  </div>`;
}
export function initRecoveryCheck(){
  document.addEventListener('input',event=>{
    if(!(event.target instanceof HTMLInputElement))return;
    const box=event.target.closest('[data-recovery-check]');
    if(!(box instanceof HTMLElement))return;
    const read=field=>{const input=box.querySelector('[data-'+field+']');return input instanceof HTMLInputElement?input.value:'';};
    const out=box.querySelector('output');
    try{
      const r=recoveryEstimate(box.dataset.minimum,read('size'),read('storage'),read('host'),read('months'));
      const size=r.compatible===null?'سازگاری ظرفیت نامشخص است.':r.compatible?'ظرفیت از حداقل اعلام‌شده کمتر نیست.':'ظرفیت مقصد کافی نیست.';
      out.textContent=size+' '+(r.total===null?'هزینه نامشخص است.':'برآورد کل '+r.total+' دلار');
    }catch(e){out.textContent=e.message;}
  });
}

export function snapshotList(state,esc,fa,restore=false){
  const warning=state.partial?'<p class="demo-warning" role="status">فهرست ناقص است. برای بررسی همهٔ نسخه‌ها به حساب ارائه‌دهنده مراجعه کنید.</p>':'';
  if(!state.items.length)return warning||'<p class="empty" style="padding:18px">نسخه‌ای در فهرست دریافتی این سرور وجود ندارد.</p>';
  const labels={available:'آماده',pending:'در حال آماده‌سازی',failed:'ناموفق'};
  const size=sn=>[
    Number.isFinite(sn.sizeGB)&&sn.sizeGB>=0?fa(sn.sizeGB)+' GB':'',
    Number.isFinite(sn.minDiskGB)&&sn.minDiskGB>0?'حداقل '+fa(sn.minDiskGB)+' GB':'',
    Number.isFinite(sn.volumeSizeGiB)&&sn.volumeSizeGiB>0?'ظرفیت دیسک '+fa(sn.volumeSizeGiB)+' GiB':''
  ].filter(Boolean).join(' · ')||'—';
  return warning+`<div class="table-wrap"><table><thead><tr><th>نام / شناسه</th><th>وضعیت نسخه</th><th>حجم / دیسک</th><th>زمان ایجاد</th><th>بررسی بازیابی</th></tr></thead>
    <tbody>${state.items.map(sn=>`<tr><td><bdi>${esc(sn.name||'—')}</bdi><br><bdi>${esc(sn.id??'—')}</bdi></td>
    <td>${Object.hasOwn(labels,sn.status)?labels[sn.status]:'نامشخص'}</td><td><bdi class="detail-label">${size(sn)}</bdi></td>
    <td><bdi>${esc(sn.created_at||'—')}</bdi></td>
    <td>${sn.status==='available'&&sn.id!=null?`<details><summary>پیش از بازیابی</summary>
      ${sn.volumeId?`<p>دیسک مبدأ <bdi>${esc(sn.volumeId)}</bdi></p>`:''}
      <p>شناسهٔ نسخه، حساب، منطقه، سازگاری دیسک و هزینهٔ مقصد را در حساب ارائه‌دهنده بررسی کنید. نخست روی مقصد جداگانه صحت داده‌ها را بیازمایید.</p>
      ${recoveryFields(sn)}
      ${restore&&!state.partial&&/^[1-9]\d*$/.test(String(sn.id))?`<button class="btn small" type="button" data-action="prepare-action" data-verb="restore" data-backup="${esc(String(sn.id))}">بررسی و بازیابی</button>`:''}
      </details>`:'آمادگی تأیید نشده'}</td></tr>`).join('')}</tbody></table></div>`;
}
