import { persianDateLocale } from './panel-format.js';
import {doCoverageAlert} from './api-client.js';
import {readUsageReport,usageTemplate} from '../release/src/server-usage.js';

const DAY=86_400_000;
const positive=n=>Number.isFinite(n)&&n>0;
const nonnegative=n=>Number.isFinite(n)&&n>=0;
const dateValid=ms=>Number.isSafeInteger(ms)&&Number.isFinite(new Date(ms).getTime());
const utc=ms=>new Date(ms).toISOString().slice(0,16).replace('T',' ');
const dateField=ms=>dateValid(ms)?new Date(ms-new Date(ms).getTimezoneOffset()*60_000).toISOString().slice(0,16):'';
const dayString=ms=>utc(ms).slice(0,10);
const renderRate=(s,money)=>`<bdi dir="ltr">${s.priceApprox?'≈ ':''}${money(s.cost)}</bdi>`;
const link=(s,esc)=>`<button class="link-btn" data-action="detail" data-key="${esc(s.key)}" type="button"><bdi>${esc(s.name)}</bdi></button> <small><bdi>${esc(s.providerName||s.providerId)} / ${esc(s.id)}</bdi></small>`;

import {transferTrend} from '../release/src/transfer-trend.js';
export {transferTrend};

export function trafficInsights(report,esc,fa){
  if(report.loading||report.error||!report.accounts?.length)return '';
  const rows=report.accounts.map(account=>{
    const t=transferTrend(account.points);
    const name=`<th scope="row"><bdi>${esc(account.name||account.id)}</bdi></th>`;
    if(!t)return `<tr>${name}<td colspan="4">نمونهٔ تازه و معتبر برای این ماه در دسترس نیست.</td></tr>`;
    const unit=t.pool?'GB':'GiB';
    const rate=n=>n==null?'—':`<bdi>${fa(n)} ${unit}</bdi>`;
    const forecast={'reached':'سهمیه مصرف شده','refresh':'نیاز به نمونهٔ تازه','next-month':'تا پایان ماه بعید است',
      'expected':`<bdi dir="ltr">${t.eta?utc(t.eta):''}</bdi>`,'unknown':t.pool?'داده یا نرخ کافی نیست':'بدون سهمیهٔ حساب'}[t.outcome];
    return `<tr>${name}<td>${t.pool?'استخر حساب':'خروجی نمونه'} · ${fa(t.count)} روز<br><small dir="ltr">${utc(t.at)}</small></td>
      <td>${rate(t.latest)} / ${rate(t.median)} ${t.spike?'<span class="badge warn">جهش مشاهده‌شده</span>':''}</td>
      <td>${rate(t.average)}</td><td>${forecast}</td></tr>`;
  }).join('');
  return `<section class="panel" data-transfer-insights><div class="panel-heading"><div><h2 id="transfer-trends-title">روند روزانه و زمان احتمالی اتمام سهمیه</h2>
    <p>نرخ آخرین بازه با میانهٔ 3 تا 7 بازهٔ روزانهٔ قبل مقایسه می‌شود. نشان جهش برای نرخ حداقل سه برابر میانه و حداقل یک واحد در روز است.</p>
    <p>تخمین تا پایان ماه با فرض ثابت ماندن میانگین حداقل 3 بازه است. تغییر پوشش می‌تواند بر خروجی نمونه اثر بگذارد. زمان‌ها به UTC هستند.</p></div></div>
    <div class="history-scroll" tabindex="0" role="region" aria-labelledby="transfer-trends-title"><table><thead><tr><th>حساب</th><th>مبنای محاسبه و آخرین نمونه</th><th>نرخ اخیر / میانه</th><th>میانگین روزانه</th><th>اتمام سهمیه</th></tr></thead><tbody>${rows}</tbody></table></div></section>`;
}

export function comparablePlans(servers){
  const groups=new Map();
  for(const s of servers){
    if(!positive(s.cpu)||!positive(s.ram)||!positive(s.cost)||!/^\d+(\.\d+)? GB$/.test(s.disk)||!positive(parseFloat(s.disk)))continue;
    if(!s.plan||['—','N/A'].includes(s.plan)||!s.region||['—','N/A'].includes(s.region))continue;
    const specs=JSON.stringify([s.cpu,s.ram,parseFloat(s.disk),s.arch||'']);
    if(!groups.has(specs))groups.set(specs,new Map());
    groups.get(specs).set(JSON.stringify([s.providerId,s.region,s.plan,s.cost,s.priceApprox]),s);
  }
  return [...groups.values()].map(g=>[...g.values()].sort((a,b)=>a.cost-b.cost))
    .filter(group=>new Set(group.map(s=>s.provider)).size>1);
}

export function billingInsights(servers,esc,fa,money){
  if(!servers.length)return '';
  // AWS compute prices describe a running instance and exclude retained storage.
  const stopped=servers.filter(s=>s.status==='off'&&['do','linode'].includes(s.provider)&&positive(s.cost)).sort((a,b)=>b.cost-a.cost);
  const groups=comparablePlans(servers);
  const plans=groups.map(group=>group.map((s,i)=>`<tr>
    ${i===0?`<th scope="rowgroup" rowspan="${group.length}"><bdi dir="ltr">${fa(s.cpu)} vCPU · ${fa(s.ram)} GB RAM · ${esc(s.disk)}</bdi></th>`:''}
    <td><bdi>${esc(s.providerName||s.providerId)} · ${esc(s.provider)}</bdi></td>
    <td><bdi>${esc(s.region)} / ${esc(s.plan)}</bdi></td><td>${renderRate(s,money)}</td></tr>`).join('')).map(rows=>`<tbody>${rows}</tbody>`).join('');
  return `<section class="panel settings-panel" data-idle-insights><h2>سرورهای خاموش با پلن پولی</h2>
    <p class="help-text">DigitalOcean و Linode · نرخ ماهانهٔ پلن برای بررسی هزینهٔ احتمالی است. زمان آخرین استفاده و مبلغ واقعی صورتحساب در فهرست موجود نیست.</p>
    ${stopped.length?`<ul class="workspace-list history-scroll">${stopped.map(s=>`<li class="workspace-item"><span>${link(s,esc)}</span>${renderRate(s,money)}</li>`).join('')}</ul>`:'<p class="muted">در فهرست دریافتی موردی با نرخ مشخص پیدا نشد.</p>'}</section>
    <section class="panel" data-comparable-plans><div class="panel-heading"><div><h2>مقایسهٔ پلن‌های موجود بین ارائه‌دهندگان</h2>
    <p>گروه‌بندی بر اساس تعداد پردازنده، حافظه و دیسک گزارش‌شده است. کارایی، ترافیک و هزینه‌های جانبی می‌تواند متفاوت باشد. علامت ≈ نرخ تقریبی را نشان می‌دهد.</p></div></div>
    ${plans?`<div class="history-scroll" tabindex="0" role="region" aria-label="مقایسهٔ پلن‌ها"><table><thead><tr><th>ظرفیت</th><th>حساب</th><th>منطقه / پلن</th><th>نرخ ماهانه</th></tr></thead>${plans}</table></div>`:'<p class="empty">پلن هم‌ظرفیت با نرخ مشخص از دو ارائه‌دهنده پیدا نشد.</p>'}</section>`;
}

const usageScope=s=>({provider:s.provider,account:s.providerId,serverId:String(s.id),region:s.provider==='aws'?s.region:null});
const usage=(s,meta,now)=>readUsageReport(meta?.usageReport,usageScope(s),now);

function reportForm(s,meta,esc){
  const template=usageTemplate(usageScope(s));
  return `<details style="min-width:0;width:100%"><summary class="link-btn">گزارش دستی هزینهٔ سرور${s.provider==='aws'?' و خروجی AWS':''}</summary>
    <p class="help-text">هر ردیف شامل تاریخ UTC، هزینهٔ منتسب به همین سرور به دلار و مجموع بایت خروجی NetworkOut در یک روز است. برای ستون بدون داده، نام سنجه و همهٔ مقدارهای آن را null بگذارید. جمع حساب، نرخ پلن و پیش‌بینی را وارد نکنید.</p>
    <p class="help-text">از ابتدای ماه تا پایان دیروز همهٔ روزها را کامل کنید و فقط پس از بررسی، complete را true بگذارید. ذخیره، گزارش را در فضای مدیر جایگزین می‌کند. برای حذف، کادر را خالی کنید. هیچ کلیدی وارد نکنید.</p>
    ${template.days.length?`<pre style="white-space:pre-wrap;overflow-wrap:anywhere" data-usage-template dir="ltr">${esc(JSON.stringify(template))}</pre>`:'<p>هنوز یک روز کامل از ماه نگذشته است.</p>'}
    <label>گزارش JSON<input class="field" dir="ltr" type="text" maxlength="2200" name="usageReport" autocomplete="off" value="${esc(meta?.usageReport||'')}"></label>
    </details>`;
}

export function metadataForm(s,meta,esc,groupLabel='',timedPower=false){
  const available=timedPower&&['do','linode'].includes(s.provider);
  const statuses={claimed:'در حال بررسی یا نتیجهٔ نامعلوم',accepted:'درخواست پذیرفته شد',failed:'ناموفق',unknown:'نتیجه نامعلوم',blocked:'مسدود',expired:'منقضی'};
  const numeric=(name,label)=>`<label>${label}<input class="field" name="${name}" type="number" min="0.01" max="100000000" step="0.01" dir="ltr" value="${esc(meta?.[name]??'')}"></label>`;
  return `<details data-server-settings><summary class="link-btn">یادداشت، بودجه و یادآوری سرور</summary>
    <form data-workspace-form="metadata" data-automatic="${meta?.plan?.execute===true}" data-initial-verb="${esc(meta?.plan?.verb||'')}" data-initial-at="${dateField(meta?.plan?.at)}" data-revision="${esc(meta?.revision||'')}" data-key="${esc(s.key)}" class="workspace-form" style="overflow-wrap:anywhere">
    <p class="help-text">با نخستین ذخیره، ثبت سابقهٔ IP، مشخصات و ترافیک این سرور هنگام دریافت اطلاعات آغاز می‌شود. حداکثر 31 مشاهده نگه داشته می‌شود.</p>
    <label style="width:100%">کاربرد، مسئول و توضیحات
      <textarea class="field" style="height:auto;font:inherit" rows="3" dir="auto" maxlength="500" name="note">${esc(meta?.note||'')}</textarea></label>
    ${numeric('budgetUsd','سقف نرخ ماهانه (USD)')}
    ${numeric('spendLimitUsd','سقف هزینهٔ منتسب به سرور در گزارش دستی ماه جاری (USD)')}
    ${numeric('trafficGiB','آستانهٔ ترافیک (GiB)')}
    ${reportForm(s,meta,esc)}
    ${['do','linode'].includes(s.provider)?`<label><span><input name="sampleTraffic" type="checkbox" ${meta?.sampleTraffic?'checked':''}> ثبت دوره‌ای ترافیک حتی بدون آستانه</span></label>`:''}
    <p class="help-text">با مانیتورینگ فعال، آستانهٔ ترافیک یا انتخاب ثبت دوره‌ای، نمونه‌برداری لینود و DigitalOcean را بدون باز کردن پنل فعال می‌کند. فاصلهٔ معمول نمونه‌ها 6 ساعت است. تاریخچه در ربات با /trend قابل مشاهده است.</p>
    ${groupLabel?numeric('groupBudgetUsd','سقف گروه «'+esc(groupLabel)+'» (USD)'):''}
    <label>تاریخ تمدید (UTC)<input class="field" name="expiresOn" type="date" dir="ltr" value="${esc(meta?.expiresOn||'')}"></label>
    <p class="help-text">یادآوری در پنل از 7 روز قبل شروع می‌شود. بودجهٔ گروه بر اساس نرخ پلن است. برای حذف هر مقدار، کادر آن را خالی کنید. ${groupLabel?'سقف گروه را روی یک عضو ثبت کنید. این سقف برای برچسب جاری همان عضو است.':'برای بودجهٔ گروه، ابتدا برچسب سرور را ذخیره کنید.'}</p>
    <label>پایان نگه‌داری (وقت محلی)<input class="field" name="maintenanceUntil" type="datetime-local" dir="ltr" value="${dateField(meta?.maintenanceUntil)}"></label>
    <label><span><input name="muteCost" type="checkbox" ${meta?.muteCost?'checked':''}> سکوت هزینهٔ سرور</span></label>
    <label><span><input name="muteTraffic" type="checkbox" ${meta?.muteTraffic?'checked':''}> سکوت ترافیک سرور</span></label>
    <p class="help-text">سکوت انتخابی هزینه یا ترافیک این سرور تا پایان نگه‌داری در پنل و ربات اعمال می‌شود. هشدارهای حیاتی، حساب و موعد بررسی مستقل‌اند.</p>
    <fieldset style="min-width:0;max-width:100%"><legend>زمان‌بندی بررسی عملیات</legend>
      <p class="help-text">موعد در صفحهٔ هشدارها نمایش داده می‌شود. اگر پایش و اعلان عادی فعال باشد، ربات هم یادآوری می‌کند. پیام در ساعات سکوت به تعویق می‌افتد. در حالت یادآوری عملیاتی اجرا نمی‌شود. برای لغو، «بدون برنامه» را ذخیره کنید.</p>
      <label>اقدام<select name="planVerb" class="field"><option value="">بدون برنامه</option>
        ${Object.entries(actionLabels).map(([key,label])=>`<option value="${key}" ${meta?.plan?.verb===key?'selected':''}>${label}</option>`).join('')}</select></label>
      <label>موعد محلی<input class="field" dir="ltr" name="planAt" type="datetime-local" value="${dateField(meta?.plan?.at)}"></label>
      ${available||meta?.plan?.execute?`<label><input type="checkbox" name="planExecute" ${meta?.plan?.execute?'checked':''}> اجرای خودکار یک‌باره در موعد</label>
      <p class="help-text">${available?'فقط روشن، خاموش یا راه‌اندازی مجدد در یک دقیقه تا هفت روز آینده. امکان وقفهٔ سرویس وجود دارد. تا ده دقیقه پس از موعد اجرا می‌شود و بعد منقضی خواهد شد.':'اجرای خودکار فعلاً غیرفعال است. برای لغو، بدون برنامه را ذخیره کنید.'}</p>
      <label>برای تأیید اجرا شناسهٔ سرور <bdi dir="ltr">${esc(s.id)}</bdi> را وارد کنید<input class="field" name="planTarget" dir="ltr" autocomplete="off"></label>`:''}
      ${meta?.lastTimed?`<p>آخرین اجرای زمان‌دار · ${esc(actionLabels[meta.lastTimed.verb]||'—')} · ${esc(statuses[meta.lastTimed.state]||'نامشخص')} · <bdi dir="ltr">${esc(meta.lastTimed.id||'—')}</bdi></p>`:''}
      <label><input type="checkbox" name="planApproved"> ثبت موعد جدید یا تغییر آن را تأیید می‌کنم</label>
    </fieldset>
    <button class="btn small" type="submit">ذخیرهٔ تنظیمات سرور</button></form></details>`;
}

function expiryDays(value,now){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(value))return null;
  const at=Date.parse(value+'T00:00:00Z');
  if(!dateValid(at)||dayString(at)!==value)return null;
  return Math.floor(at/DAY)-Math.floor(now/DAY);
}

function measuredTraffic(s){
  if(!['do','linode'].includes(s.provider)||s.trafficPending||!nonnegative(s.traffic)||doCoverageAlert(s))return null;
  return s.traffic;
}

export function serverReminders(s,meta,now=Date.now()){
  if(!meta)return [];
  const items=[];
  const days=expiryDays(meta.expiresOn,now);
  if(days!==null&&days<=7)items.push(days<0?'expired':days===0?'today':'renew');
  const muted=dateValid(meta.maintenanceUntil)&&meta.maintenanceUntil>now;
  const report=usage(s,meta,now);
  if(!(muted&&meta.muteCost)&&positive(meta.spendLimitUsd)&&report?.spendUsd>=meta.spendLimitUsd)items.push('spend');
  if(!(muted&&meta.muteTraffic)&&positive(meta.trafficGiB)&&report?.trafficGiB>=meta.trafficGiB)items.push('network');
  if(!(muted&&meta.muteCost)&&positive(meta.budgetUsd)&&nonnegative(s.cost)&&s.cost>=meta.budgetUsd)items.push('cost');
  if(!(muted&&meta.muteTraffic)&&positive(meta.trafficGiB)&&measuredTraffic(s)>=meta.trafficGiB)items.push('traffic');
  return items;
}

function reminderText(item,s,meta,esc,fa,money){
  if(item==='network'||item==='spend'){
    const report=usage(s,meta,Date.now());
    if(!report)return '';
    const text=item==='network'?`CloudWatch NetworkOut <bdi dir="ltr">${fa(report.trafficGiB)} / ${fa(meta.trafficGiB)} GiB</bdi>`:
      `هزینهٔ منتسب به سرور <bdi dir="ltr">${money(report.spendUsd)} / ${money(meta.spendLimitUsd)}</bdi>`;
    return text+' · گزارش دستی تا '+report.through+' UTC';
  }
  if(item==='cost')return `نرخ ماهانهٔ پلن ${renderRate(s,money)} · سقف <bdi>${money(meta.budgetUsd)}</bdi>`;
  if(item==='traffic')return `ترافیک ${s.provider==='do'?'تخمینی':'مشاهده‌شده'} <bdi dir="ltr">${fa(s.traffic)} / ${fa(meta.trafficGiB)} GiB</bdi>`;
  const label={expired:'موعد تمدید گذشته',today:'موعد تمدید امروز',renew:'تمدید در 7 روز آینده'}[item];
  return `${label} · <bdi dir="ltr">${esc(meta.expiresOn)} UTC</bdi>`;
}

export function groupBudgets(servers,metaMap,labelMap){
  const groups=new Map();
  for(const s of servers){
    const name=labelMap?.get(s.key);
    if(!name)continue;
    if(!groups.has(name))groups.set(name,{name,caps:new Set(),total:0,unknown:0,count:0,approx:false});
    const row=groups.get(name);
    const cap=metaMap.get(s.key)?.groupBudgetUsd;
    if(positive(cap))row.caps.add(cap);
    if(nonnegative(s.cost))row.total+=Math.round(s.cost*100);
    else row.unknown++;
    row.count++;
    row.approx ||= s.priceApprox===true;
  }
  return [...groups.values()].filter(g=>g.caps.size).map(({caps,total,...g})=>{
    const cap=caps.size===1?[...caps][0]:null;
    return {...g,cap,total:total/100,status:cap==null?'conflict':total>=Math.round(cap*100)?'reached':g.unknown?'partial':'below'};
  });
}

export function reminderPanel(servers,metaMap,esc,fa,money,labelMap=new Map()){
  if(!metaMap?.size)return '';
  const now=Date.now();
  const rows=servers.map(s=>{
    const meta=metaMap.get(s.key);
    const items=serverReminders(s,meta,now);
    if(!items.length)return '';
    return `<li class="workspace-item"><span>${link(s,esc)}</span><span>${items.map(item=>reminderText(item,s,meta,esc,fa,money)).join('<br>')}</span></li>`;
  }).join('');
  const groups=groupBudgets(servers,metaMap,labelMap).map(g=>{
    const status={conflict:'چند سقف متفاوت ثبت شده است. فقط یک سقف نگه دارید.',reached:'رسیدن به سقف',partial:'نرخ ناقص',below:'زیر سقف در فهرست دریافتی'}[g.status];
    return `<li class="workspace-item"><span>گروه <bdi>${esc(g.name)}</bdi> · ${fa(g.count)} سرور
      <small>${g.unknown?fa(g.unknown)+' نرخ نامعلوم · ':''}${status}</small></span>
      <bdi dir="ltr">${g.approx?'≈ ':''}${money(g.total)}${g.cap==null?'':' / '+money(g.cap)}</bdi></li>`;
  }).join('');
  if(!rows&&!groups)return '';
  return `<section class="panel settings-panel workspace-section" data-reminder-panel><h2>یادآوری سرورها و بودجهٔ گروه‌ها</h2>
    <p class="help-text">سقف گروه بر اساس نرخ ماهانهٔ پلن‌هاست. اعضای هر گروه برچسب یکسان دارند. هزینهٔ منتسب به سرور از گزارش دستی خوانده می‌شود.</p>
    <ul class="workspace-list history-scroll">${rows}${groups}</ul></section>`;
}

export function serverInsights(s,meta,esc,fa,money){
  if(!meta)return '';
  const now=Date.now();
  const items=serverReminders(s,meta,now);
  const muted=[meta.muteCost?'هزینه':'',meta.muteTraffic?'ترافیک':''].filter(Boolean);
  const history=Array.isArray(meta.history)?meta.history.filter(p=>dateValid(p?.at)).sort((a,b)=>b.at-a.at):[];
  const traffic=serverTrafficHistory(history);
  const report=usage(s,meta,now);
  const field=v=>v==null||v===''?'—':esc(v);
  return `<div data-server-insights>
    ${meta.usageReport&&!report?'<p class="help-text">گزارش دستی قدیمی یا نامعتبر است. هشدارهای آن تا ثبت گزارش تازه متوقف می‌شوند.</p>':''}
    ${positive(meta.spendLimitUsd)&&report?.spendUsd==null?'<p class="help-text">بررسی سقف هزینه به گزارش کامل همین سرور نیاز دارد.</p>':''}
    ${report?.spendUsd!=null?`<p data-spend>هزینهٔ منتسب به سرور تا پایان ${report.through} UTC · ${money(report.spendUsd)} · گزارش دستی، پیش از تسویهٔ نهایی</p>`:''}
    ${report?.trafficGiB!=null?`<details data-network-trend><summary class="link-btn">CloudWatch NetworkOut · ${fa(report.trafficGiB)} GiB · گزارش دستی تا ${report.through} UTC ${report.trend?.spike?'· جهش مصرف':''}</summary>
      <p class="help-text">خروجی شبکهٔ نمونه ممکن است شامل ترافیک داخلی باشد. این مقدار مبنای محاسبهٔ هزینهٔ خروجی نیست.</p>
      <div class="history-scroll" tabindex="0" role="region" aria-label="تاریخچهٔ ترافیک"><table><thead><tr><th>روز UTC</th><th>خروجی روز (GiB)</th><th>جمع ماه (GiB)</th></tr></thead>
      <tbody>${report.networkHistory.map((p,i,rows)=>`<tr><td>${dayString(p.at)}</td><td>${fa(p.trafficGiB-(rows[i-1]?.trafficGiB||0))}</td><td>${fa(p.trafficGiB)}</td></tr>`).reverse().join('')}</tbody></table></div></details>`:''}
    ${meta.note?`<p style="white-space:pre-wrap;overflow-wrap:anywhere" dir="auto">${esc(meta.note)}</p>`:''}
    ${items.map(item=>`<p class="demo-warning">${reminderText(item,s,meta,esc,fa,money)}</p>`).join('')}
    ${positive(meta.budgetUsd)&&!nonnegative(s.cost)?'<p class="help-text">نرخ پلن برای بررسی بودجه موجود نیست.</p>':''}
    ${positive(meta.trafficGiB)&&measuredTraffic(s)==null&&report?.trafficGiB==null?'<p class="help-text">پوشش یا دادهٔ کافی برای بررسی آستانهٔ ترافیک در دسترس نیست.</p>':''}
    ${dateValid(meta.maintenanceUntil)&&meta.maintenanceUntil>now&&muted.length?`<p class="help-text">سکوت ${muted.join(' و ')} تا <bdi dir="ltr">${utc(meta.maintenanceUntil)} UTC</bdi></p>`:''}
    ${history.length?`<details><summary class="link-btn">تاریخچهٔ IP و مشخصات · ${fa(history.length)} مشاهده</summary>
      ${traffic.length?`<p class="help-text">ترافیک ${s.provider==='do'?'تخمینی':'مشاهده‌شده'} بر حسب GiB از ابتدای ماه. افزایش فقط بین دو مشاهدهٔ متوالی همان ماه و در صورت کاهش نیافتن شمارنده نمایش داده می‌شود.</p>`:''}
      <div class="history-scroll" tabindex="0" role="region" aria-label="تاریخچهٔ IP و مشخصات"><table><thead><tr><th>زمان مشاهده (UTC)</th><th>IP</th><th>منطقه / پلن</th><th>vCPU / RAM (GB) / دیسک</th>${traffic.length?'<th>ترافیک / افزایش (GiB)</th>':''}</tr></thead>
      <tbody>${history.map((p,index)=>`<tr><td dir="ltr">${utc(p.at)}</td><td dir="ltr">${field(p.ip)}</td><td dir="ltr">${field(p.region)} / ${field(p.plan)}</td><td dir="ltr">${field(p.vcpu)} / ${field(p.ram)} / ${field(p.disk)}</td>
        ${traffic.length?`<td dir="ltr">${fa(p.trafficGiB)} / ${fa(traffic[index])}</td>`:''}</tr>`).join('')}</tbody></table></div></details>`:''}</div>`;
}

// Input is newest first. Never bridge a missing observation or a meter reset.
export function serverTrafficHistory(history){
  if(!history.some(p=>nonnegative(p.trafficGiB)))return [];
  return history.map((p,i)=>{
    const previous=history[i+1];
    if(!previous||!nonnegative(p.trafficGiB)||!nonnegative(previous.trafficGiB)||
      p.at<=previous.at||p.trafficGiB<previous.trafficGiB||
      dayString(p.at).slice(0,7)!==dayString(previous.at).slice(0,7))return null;
    return Math.round((p.trafficGiB-previous.trafficGiB)*100)/100;
  });
}

// OpenSSH fingerprints cover the decoded wire blob, excluding the comment.
// Check field boundaries and type before presenting a digest for comparison.
export {sshFingerprint} from '../release/src/ssh-public.js';

const actionLabels={reboot:'راه‌اندازی مجدد',shutdown:'خاموش‌کردن',poweron:'روشن‌کردن',snapshot:'اسنپ‌شات'};
export function plannedReviews(servers,metaMap,esc){
  const rows=servers.filter(s=>metaMap.get(s.key)?.plan).map(s=>{
    const {at,verb,execute}=metaMap.get(s.key).plan;
    return `<li class="workspace-item"><span><bdi>${esc(s.name)} · ${esc(s.providerName)}</bdi> · ${execute?'اجرای زمان‌دار':'یادآوری'} · ${esc(actionLabels[verb])} · ${esc(new Date(at).toLocaleString(persianDateLocale))}</span>
      <button class="btn small" data-workspace-action="request-detail" data-key="${esc(s.key)}">${at<=Date.now()?'موعد رسیده · بررسی':'ویرایش یا لغو'}</button></li>`;
  });
  return rows.length?`<section class="panel settings-panel"><h2>موعدهای عملیات</h2><ul class="workspace-list">${rows.join('')}</ul></section>`:'';
}
