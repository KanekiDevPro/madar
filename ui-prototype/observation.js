import { panelNumber } from './panel-format.js';
// Local import only. No identifiers are accepted from the observation file.
// The selected server supplies a listed monthly rate, never an identity match.
const MAX_BYTES=1024*1024;
const STATES=new Map([
  ['active','فعال'],['inactive','غیرفعال'],['failed','خطا'],['activating','در حال شروع'],
  ['deactivating','در حال توقف'],['reloading','در حال بازخوانی'],['unknown','نامعلوم'],
  ['running','در حال اجرا'],['listening','در حال گوش‌دادن'],['not-running','فعال بدون اجرای مورد انتظار']
]);
const operational=state=>['active','running','listening'].includes(state);
const lowUse=s=>s.cpuPct!=null&&s.cpuPct<5&&s.memoryPct!=null&&s.memoryPct<30&&
  s.networkBps!=null&&s.networkBps<1024&&s.links?.up>0;
const eligible=s=>lowUse(s)&&s.diskPct!=null&&s.services.every(operational);
const DAY=86_400_000;
const f=n=>n==null?'—':panelNumber.format(n);
const time=ms=>new Date(ms).toISOString().slice(0,19).replace('T',' ');
const fields=(obj,keys)=>!!obj&&typeof obj==='object'&&!Array.isArray(obj)&&
  Object.keys(obj).length===keys.length&&keys.every(k=>Object.hasOwn(obj,k));
const valid=(n,limit)=>n===null||(Number.isFinite(n)&&n>=0&&n<=limit);
const percentage=n=>n==null?'—':f(n)+'%';

function requireFormat(ok){
  if(!ok)throw new Error('invalid-observation');
}

export function parseObservation(text,now=Date.now()){
  requireFormat(typeof text==='string'&&text.length>0&&text.length<=MAX_BYTES&&
    new TextEncoder().encode(text).length<=MAX_BYTES);
  let data;
  try{data=JSON.parse(text);}catch{throw new Error('invalid-observation');}
  const history=data?.format==='madar-observation-v2';
  requireFormat(fields(data,['format','samples'])&&(history||
    (data.format==='madar-observation-v1'&&new TextEncoder().encode(text).length<=64*1024))&&
    Array.isArray(data.samples)&&data.samples.length>=1&&data.samples.length<=(history?2016:120));
  let previous=null;
  for(const s of data.samples){
    requireFormat(fields(s,['at','intervalSec','cpuPct','memoryPct','diskPct','networkBps','links','services']));
    requireFormat(Number.isSafeInteger(s.at)&&s.at>=946684800000&&s.at<=now+300000&&
      Number.isFinite(s.intervalSec)&&s.intervalSec>=0.5&&s.intervalSec<=3600);
    if(history)requireFormat(s.intervalSec>=299&&s.intervalSec<=330);
    requireFormat(valid(s.cpuPct,100)&&valid(s.memoryPct,100)&&valid(s.diskPct,100)&&
      valid(s.networkBps,Number.MAX_SAFE_INTEGER));
    requireFormat(s.links===null||(fields(s.links,['up','down','unknown'])&&
      Object.values(s.links).every(n=>Number.isSafeInteger(n)&&n>=0&&n<=1_000_000)));
    requireFormat(Array.isArray(s.services)&&s.services.length<=8&&s.services.every(state=>STATES.has(state)));
    if(previous){
      requireFormat(s.at>previous.at&&s.services.length===previous.services.length);
      // The collector measures contiguous monotonic intervals. Reject overlapping
      // or discontinuous samples rather than treating them as one observation.
      requireFormat(Math.abs(s.at-previous.at-1000*s.intervalSec)<=250);
    }
    previous=s;
  }
  return data.samples;
}

export function activitySummary(samples,now=Date.now()){
  const latest=samples.at(-1);
  const duration=samples.reduce((sum,s)=>sum+s.intervalSec,0);
  const stale=now-latest.at>DAY;
  const enough=samples.length>=3&&duration>=60;
  const complete=samples.every(s=>s.cpuPct!=null&&s.memoryPct!=null&&s.networkBps!=null&&s.links?.up>0);
  const quiet=!stale&&latest.at<=now&&enough&&complete&&samples.every(lowUse);
  const sustained=quiet&&duration>=86400&&samples.length>=288&&samples.every(eligible);
  return {latest,duration,stale,enough,complete,quiet,sustained};
}

// A snapshot cannot establish that a machine is unused. Count only contiguous
// windows with complete evidence; missing readings and unit issues break a run.
export function idleReview(samples,listedUsd,now=Date.now()){
  if(samples.length<288||samples.at(-1).at>now||now-samples.at(-1).at>DAY)return null;
  let start=0,seconds=0,best=null;
  for(const [index,s] of samples.entries()){
    if(!eligible(s)){
      start=index+1;
      seconds=0;
      continue;
    }
    seconds+=s.intervalSec;
    if(index-start+1>=288&&seconds>=86400&&(!best||seconds>=best.seconds)){
      best={from:Math.round(samples[start].at-samples[start].intervalSec*1000),to:s.at,seconds};
    }
  }
  if(!best)return null;
  const usd=Number.isFinite(listedUsd)&&listedUsd>0?listedUsd*(best.seconds/(30*86400)):null;
  return {...best,usd};
}

function reviewText(samples,listedUsd,now){
  const review=idleReview(samples,listedUsd,now);
  if(!review)return '';
  const cost=review.usd==null?'نرخ ماهانه برای برآورد هزینه در دسترس نیست.':
    `با نرخ ماهانهٔ فعلی و فرض ماه 30 روزه، سهم این بازه از هزینهٔ پلن حدود <bdi dir="ltr">${review.usd<0.01?'&lt; 0.01':f(review.usd)} USD</bdi> است. این مبلغ صورت‌حساب یا صرفه‌جویی قطعی نیست.`;
  return `<div class="demo-warning"><strong>بازبینی ظرفیت · طولانی‌ترین بازهٔ کم‌فعالیت ${f(review.seconds/3600)} ساعت</strong>
    <p><bdi dir="ltr">${time(review.from)} – ${time(review.to)} UTC</bdi></p>
    <p>${cost}</p><p>پیش از تغییر پلن، نقش سرور، کارهای زمان‌بندی‌شده و نیاز به آماده‌باش را با مسئول سرویس بررسی کنید. این گزارش عملیاتی اجرا نمی‌کند.</p></div>`;
}

function serviceList(states){
  return states.map((value,index)=>`<span class="badge ${operational(value)?'success':['failed','not-running','inactive'].includes(value)?'warn':'neutral'}">${f(index+1)} · ${STATES.get(value)}</span>`).join(' ')||'—';
}
function linksText(links){
  return links?`وصل ${f(links.up)} · قطع ${f(links.down)} · نامعلوم ${f(links.unknown)}`:'—';
}
function localHealth(samples){
  const connected=samples.filter(s=>s.links?.up>0).length;
  const disconnected=samples.filter(s=>s.links?.up===0&&s.links.unknown===0&&s.links.down>0).length;
  const uncertain=samples.length-connected-disconnected;
  const latest=samples.at(-1);
  const issues=latest.services.flatMap((state,i)=>['failed','inactive','not-running'].includes(state)?[f(i+1)]:[]);
  const unknown=latest.services.flatMap((state,i)=>state==='unknown'?[f(i+1)]:[]);
  return `<p>وضعیت شبکه در نمونه‌ها · حداقل یک رابط وصل ${f(connected)} · همه قطع ${f(disconnected)} · نامعلوم ${f(uncertain)}</p>
    ${latest.links?.up===0&&latest.links.down>0&&!latest.links.unknown?'<p class="demo-warning">در آخرین نمونه همهٔ رابط‌ها قطع‌اند. اتصال شبکهٔ میزبان را بررسی کنید.</p>':''}
    ${issues.length?`<p class="demo-warning">وضعیت مورد انتظار برقرار نیست. تنظیمات و گزارش محلی سرویس‌های شمارهٔ ${issues.join('، ')} را بررسی کنید.</p>`:''}
    ${unknown.length?`<p class="help-text">برای سرویس‌های شمارهٔ ${unknown.join('، ')} نام واحد و مجوز خواندن وضعیت را بررسی کنید.</p>`:''}`;
}
function meter(value,label){
  if(value==null)return '—';
  return `<meter min="0" max="100" value="${value}" class="history-meter" aria-label="${label}"></meter> ${percentage(value)}`;
}

function historySummary(samples){
  if(samples.length<2)return '';
  const peak=key=>{
    const values=samples.map(s=>s[key]).filter(Number.isFinite);
    return values.length?Math.max(...values):null;
  };
  const services=samples[0].services.map((_,i)=>{
    const count=state=>f(samples.filter(s=>s.services[i]===state).length);
    const active=samples.filter(s=>operational(s.services[i])).length;
    const lastIssue=samples.slice().reverse().find(s=>['failed','not-running','inactive'].includes(s.services[i]));
    return `<li>سرویس ${f(i+1)} · فعال ${f(active)} · غیرفعال ${count('inactive')} · خطا ${count('failed')} · نامعلوم ${count('unknown')} · بدون اجرای مورد انتظار ${count('not-running')}
      ${lastIssue?` · آخرین اختلال ثبت‌شده <bdi dir="ltr">${time(lastIssue.at)} UTC</bdi>`:''}</li>`;
  });
  return `<p>بیشترین مقدار ثبت‌شده در کل بازه · پردازنده ${percentage(peak('cpuPct'))} · حافظه ${percentage(peak('memoryPct'))} · دیسک ${percentage(peak('diskPct'))} · شبکه ${f(peak('networkBps'))} بایت در ثانیه</p>
    ${services.length?`<p>تعداد نمونه‌های هر وضعیت، بدون حالت‌های گذرا</p><ul>${services.join('')}</ul>`:''}
    ${samples.length>120?'<p>جدول فقط 120 نمونهٔ آخر را نشان می‌دهد. همهٔ نمونه‌ها در تحلیل لحاظ شده‌اند.</p>':''}`;
}

export function observationReport(samples,listedUsd,now=Date.now()){
  const {latest,duration,stale,enough,complete,quiet,sustained}=activitySummary(samples,now);
  const priced=Number.isFinite(listedUsd)&&listedUsd>0;
  let activity='';
  if(stale)activity='بیش از یک روز از آخرین نمونه گذشته است. برای بررسی فعالیت، فایل تازه وارد کنید.';
  else if(latest.at>now)activity='زمان نمونه از ساعت این دستگاه جلوتر است. ساعت سرور را بررسی کنید.';
  else if(!enough)activity='برای بررسی کم‌فعالیتی، دست‌کم 3 نمونهٔ پیوسته در مجموع 60 ثانیه لازم است.';
  else if(!complete)activity='برای بررسی کم‌فعالیتی، دادهٔ پردازنده، حافظه و شبکه با دست‌کم یک رابط وصل در هر نمونه لازم است.';
  else if(quiet)activity='در تمام نمونه‌ها فعالیت کمی دیده شد. این بازه به‌تنهایی بلااستفاده بودن سرور را ثابت نمی‌کند.'+
    (priced?` برای بررسی هزینه، نرخ ماهانهٔ پلن سرور انتخابی <bdi dir="ltr">${f(listedUsd)} USD</bdi> است.`:'');
  else activity='شرایط کم‌فعالیتی در تمام نمونه‌ها برقرار نبود.';
  if(sustained&&priced)activity='کم‌فعالیتی پایدار در دست‌کم یک شبانه‌روز · '+activity;
  const rows=samples.slice(-120).reverse().map(s=>`<tr>
    <td><bdi dir="ltr">${time(s.at)}</bdi><br>${f(s.intervalSec)} ثانیه</td>
    <td>${meter(s.cpuPct,'پردازنده')}</td><td>${meter(s.memoryPct,'حافظه')}</td><td>${meter(s.diskPct,'دیسک ریشه')}</td>
    <td>${f(s.networkBps)}</td><td>${linksText(s.links)}</td><td>${serviceList(s.services)}</td></tr>`).join('');
  return `<p role="status">${f(samples.length)} نمونه در ${f(duration)} ثانیه · آخرین مشاهده <bdi dir="ltr">${time(latest.at)} UTC</bdi></p>
    <div class="detail-grid">
      <div><label>پردازنده</label><strong>${percentage(latest.cpuPct)}</strong></div>
      <div><label>حافظه</label><strong>${percentage(latest.memoryPct)}</strong></div>
      <div><label>دیسک ریشه</label><strong>${percentage(latest.diskPct)}</strong></div>
      <div><label>دریافت و ارسال (بایت در ثانیه)</label><strong>${f(latest.networkBps)}</strong></div>
    </div>
    <p>رابط‌های محلی · ${linksText(latest.links)}</p>
    <p>سرویس‌های محلی · ${latest.services.length?serviceList(latest.services):'سرویسی برای بررسی انتخاب نشده است.'}</p>
    ${localHealth(samples)}
    <p class="help-text">شمارهٔ سرویس به ترتیب گزینه‌های <bdi dir="ltr">--service</bdi> است. وضعیت محلی سرویس و رابط، دسترسی کاربران از بیرون را تأیید نمی‌کند.</p>
    <p class="${stale||quiet?'demo-warning':'help-text'}">${activity}</p>
    ${reviewText(samples,listedUsd,now)}
    <p class="help-text">معیار بررسی در هر نمونه، پردازندهٔ زیر 5%، حافظهٔ زیر 30% و مجموع دریافت و ارسال زیر 1024 بایت در ثانیه است. خط تیره یعنی داده موجود نیست.</p>
    ${historySummary(samples)}
    <div class="history-scroll" tabindex="0" role="region" aria-label="نمونه‌های محلی لینوکس"><table aria-label="نمونه‌های محلی لینوکس"><thead><tr>
      <th>پایان بازه (UTC)</th><th>پردازنده</th><th>حافظه</th><th>دیسک ریشه</th><th>شبکه (بایت در ثانیه)</th><th>رابط‌ها</th><th>سرویس‌ها</th>
    </tr></thead><tbody>${rows}</tbody></table></div>`;
}

export function observationPanel(s,esc){
  const price=Number.isFinite(s?.cost)&&s.cost>0?s.cost:'';
  return `<details data-observation data-rate="${esc(price)}" style="overflow-wrap:anywhere;min-inline-size:0">
    <summary class="link-btn">پایش محلی لینوکس · ورود فایل</summary>
    <p class="help-text">فایل JSON ابزار <bdi dir="ltr">server-observation.py</bdi> را از همین سرور انتخاب کنید. فایل شناسه ندارد و تطبیق آن با سرور به عهدهٔ شماست. داده فقط در این نما خوانده می‌شود و با بستن یا بازسازی جزئیات پاک می‌شود.</p>
    <details><summary>روش تهیهٔ فایل</summary>
      <p class="help-text">در لینوکس با پایتون 3.7 یا جدیدتر، ابزار پوشهٔ <bdi dir="ltr">release/scripts</bdi> را اجرا کنید. در صورت نیاز برای هر سرویس محلی یک گزینهٔ <bdi dir="ltr">--service</bdi> با نام واقعی آن، پیش از علامت خروجی اضافه کنید.</p>
      <code dir="ltr" style="display:block;overflow-wrap:anywhere">python3 server-observation.py --samples 3 --interval 20 &gt; observation.json</code>
      <p class="help-text">نمونهٔ گزینهٔ اختیاری <bdi dir="ltr">--service nginx.service</bdi> است. فایل را خودتان به دستگاهی که پنل روی آن باز است منتقل کنید.</p>
      <p class="help-text">برای ثبت سابقهٔ 1 تا 168 ساعت با فاصلهٔ پنج دقیقه، نمونهٔ زیر را به‌جای دستور بالا اجرا کنید. خروجی پس از پایان بازه آماده می‌شود. بررسی کم‌فعالیتی پایدار به یک روز دادهٔ کامل با دست‌کم 288 نمونه و فعال بودن همهٔ واحدهای انتخابی نیاز دارد.</p>
      <code dir="ltr" style="display:block;overflow-wrap:anywhere">python3 server-observation.py --history-hours 24 --service app.socket &gt; history.json</code>
      <p class="help-text">برای ثبت پیوسته در یک پوشهٔ خصوصی نام فایلی تازه انتخاب کنید. تا توقف با <bdi dir="ltr">Ctrl+C</bdi> هر پنج دقیقه فایل به‌روز می‌شود و تا 2016 نمونهٔ آخر (حدود هفت روز) را نگه می‌دارد. وقفه یا تغییر ساعت، بازه را از نو آغاز می‌کند. برای مشاهدهٔ دادهٔ تازه فایل را دوباره وارد کنید.</p>
      <code dir="ltr" style="display:block;overflow-wrap:anywhere">python3 server-observation.py --watch rolling.json --service nginx.service --health</code>
      <p class="help-text">گزینهٔ <bdi dir="ltr">--health</bdi> فقط برای واحدهای انتخابی (حداکثر هشت مورد)، بارگذاری و اجرای سرویس دائمی یا گوش‌دادن و اجرای سوکت را در systemd بررسی می‌کند. برای کار یک‌باره این گزینه را حذف کنید. پاسخ برنامه و دسترسی اینترنتی سنجیده نمی‌شود.</p>
    </details>
    <div class="workspace-form">
      <label>فایل مشاهدات (حداکثر 1 مِبی‌بایت)
        <input type="file" data-observation-file accept=".json,application/json" style="min-width:0;width:100%;max-width:100%" autocomplete="off"></label>
      <button type="button" class="btn small" data-observation-clear>پاک کردن</button>
    </div>
    <div data-observation-results></div>
  </details>`;
}

// A new selection, closing the dialog or replacing the panel invalidates any
// pending read. Never retain files, file names or readings in application state.
const pending=new WeakMap();
function clearPanel(panel){
  pending.delete(panel);
  panel.querySelector('[data-observation-file]').value='';
  panel.querySelector('[data-observation-results]').replaceChildren();
}
async function loadFile(input){
  const panel=input.closest('[data-observation]');
  const result=panel?.querySelector('[data-observation-results]');
  if(!result)return;
  const file=input.files?.[0];
  clearPanel(panel);
  if(!file)return;
  const stamp={};
  pending.set(panel,stamp);
  result.textContent='در حال بررسی فایل…';
  try{
    requireFormat(file.size>0&&file.size<=MAX_BYTES);
    const samples=parseObservation(await file.text());
    if(pending.get(panel)!==stamp||!panel.isConnected)return;
    result.innerHTML=observationReport(samples,Number(panel.dataset.rate));
  }catch{
    if(pending.get(panel)!==stamp||!panel.isConnected)return;
    result.innerHTML='<p role="alert" class="form-error">قالب، زمان نمونه‌ها یا حجم فایل معتبر نیست. خروجی اصلی ابزار را انتخاب کنید.</p>';
  }finally{
    if(pending.get(panel)===stamp)pending.delete(panel);
  }
}

let initialized=false;
export function initObservationPanel(){
  if(initialized)return;
  initialized=true;
  document.addEventListener('change',event=>{
    const input=event.target;
    if(input instanceof HTMLInputElement&&input.hasAttribute('data-observation-file'))void loadFile(input);
  });
  document.addEventListener('click',event=>{
    const button=event.target instanceof Element&&event.target.closest('[data-observation-clear]');
    if(button)clearPanel(button.closest('[data-observation]'));
  });
  document.addEventListener('close',event=>{
    if(event.target instanceof HTMLDialogElement)event.target.querySelectorAll('[data-observation]').forEach(clearPanel);
  },true);
}

