import { panelNumber } from './panel-format.js';
// Schematic markers for known regions only. Coordinates are in the local SVG, never geocoded remotely.
const locations=[
 ['fra1 eu-central eu-central-1 de-fra de-fra-2',302,82],['sgp1 ap-south ap-southeast-1 sg-sin sg-sin-2',465,164],
 ['nyc1 nyc2 nyc3 us-east',162,98],['us-east-1 us-iad us-iad-2 ric1',159,106],['us-east-2',148,100],
 ['us-ord',137,95],['us-mia',156,130],['mkc1',124,101],['mem1',132,111],
 ['sfo1 sfo2 sfo3 us-west us-west-1',80,101],['us-west-2',79,88],['us-sea',81,80],['us-lax',89,113],
 ['ams2 ams3 nl-ams',294,76],['lon1 eu-west eu-west-2 gb-lon',278,76],['es-mad',280,99],['no-osl-1',304,55],
 ['tor1 ca-central',148,85],['ca-central-1',160,81],['blr1',420,150],['ap-west ap-south-1 in-bom-2',411,142],['in-maa',429,149],
 ['syd1 ap-southeast ap-southeast-2',544,220],['au-mel',532,228],['ap-northeast ap-northeast-1 jp-tyo-3',531,110],
 ['jp-osa',523,115],['ap-northeast-2',510,106],['id-cgk',473,178],['af-south-1',327,229],['me-central-1',385,127],['me-south-1',377,123],
 ['it-mil eu-south-1',310,95],['se-sto eu-north-1',317,55],['fr-par fr-par-2 eu-west-3',288,90],
 ['eu-west-1',265,74],['sa-east-1 br-gru',190,209],['us-central',123,119],['us-southeast atl1',146,115]
];
 const paths=['M25 53l16-14 43-7 18 7 15-9 40-14 26 13 13 18-29 8-8 14 18 6 11-20 10 3 16 23-12 13-17 2-18 15-18 9-7 13-8-9-24-1-8 11 15 14 25 7 4 12-14-5-16-9-14-5-11-12-16-10-13-24-10-5-6-30-19-2-18 8z','M138 150l11-8 23 4 11 10 16 5 18 14-8 20-16 6-6 22-12 12-9 29-7 1-4-24 1-33-15-11-11-24z','M182 16l23-9 35 2 17 11-17 20-22 7-9 11-10-23z','M280 107l37-4 9 11 18 4 12 24 19-4-11 24-10 12 3 20-22 38-17 4-11-30-4-15 1-18-9-9-26-2-14-18 10-27z','M267 98l9-13 13 2-5-9 13-7 10 3 6-11-14 2 6-14 16-12 5 12-3 9 8 2 4-17 27-10 16 6 25-14 39 2 10-9 31 7 18 8 27-6 37 9 33 4-21 9-16 22-8-13-12 4-2 14-22 16 8 13-21 19-15-1-9 15 14 13-9 10-17-14-3-13-12-3-15 7-12 29-7-6-10-32-27-10 11 13-27 11-11-24-9-23-12-4-11 8-14-5-12-11 1 14-9-8-10 9z','M484 218l7-24 19-5 14-13 7 11 11-8 15 27-4 21-10 13-14-12-12-7-28 8z','M456 154l18 9 13 13 21-2-6-10-19 6-12-1 8 12 19 4-28-2z','M523 123l10-22 8-8-5 20zM358 213l6-19 10-4-6 22zM558 257l24-22-6 17zM268 72l7-14 7 15-7 4z'];

const copy=(fa,en)=>`<span lang="fa" translate="no" class="bi-fa">${fa}</span><span lang="en" translate="no" class="bi-en">${en}</span>`;
export function footprint(servers) {
  const points=new Map();
  let missing=0;
  for(const {region} of servers){
    const loc=locations.find(([keys])=>String(keys).split(' ').includes(String(region).toLowerCase()));
    if(!loc){missing++;continue;}
    const point=points.get(loc)||{x:loc[1],y:loc[2],count:0,regions:new Set()};
    point.count++;
    point.regions.add(region);
    points.set(loc,point);
  }
  return {points:[...points.values()],missing};
}
export function budgetPercent(total,limit){
  return !total||total.partial||total.comparablePeriods===false||!Number.isFinite(total.value)||total.value<0||
   !Number.isFinite(limit)||limit<=0||!Number.isFinite(total.value/limit*100) ? null : Math.round(total.value/limit*100);
}
let budget;
export function clearDraftLimit(){budget=null;}
function spend(total,amount,fa){
  const pct=budgetPercent(total,amount);
  return `<svg viewBox="0 0 44 44" aria-hidden="true"><circle cx="22" cy="22" r="18" stroke="var(--line)"/>
    ${pct==null?'':`<circle cx="22" cy="22" r="18" pathLength="100" stroke="${pct>100?'var(--red)':'var(--brand)'}" stroke-dasharray="${Math.min(pct,100)} 100" transform="rotate(-90 22 22)"/>`}</svg>
    <bdi>${pct==null?'—':fa(pct)+'%'}</bdi>`;
}
export function visuals(state,total,esc,fa,money){
  const {points,missing}=footprint(state.servers);
  const known=state.servers.filter(s=>Number.isFinite(s.traffic)&&s.traffic>=0).sort((a,b)=>b.traffic-a.traffic).slice(0,4);
  const max=known[0]?.traffic||1;
  const cost=state.errors.billing?null:total;
  const canCompare=budgetPercent(cost,1)!=null;
  if(budget?.session!==state.session) budget=null;
  const saved=state.periodLimit||'';
  const sameCurrency=saved&&saved.slice(0,3)===cost?.currency;
  const limit=budget&&budget.currency===cost?.currency?budget.amount:(sameCurrency?Number(saved.slice(4)):null);
  const editable=state.prefsStatus==='ready'&&!state.prefsSaving;
  const disabled=editable?'':'disabled';
  return `<div class="insights">
    <section class="panel signals"><div class="insight-title"><h2>${copy('بیشترین ترافیک خروجی','Top outbound traffic')}</h2>
    <button class="link-btn" data-action="navigate" data-page="traffic">${copy('گزارش','Report')}</button></div>
    ${known.length?`<ol>${known.map(s=>`<li><bdi translate="no">${esc(s.name)}</bdi><bdi dir="ltr">${fa(s.traffic)} GiB</bdi>
      <div><i style="inline-size:${100*s.traffic/max}%"></i></div></li>`).join('')}</ol>`:`<p>${copy('هنوز دادهٔ ترافیک دریافت نشده است.','No traffic data received yet.')}</p>`}
    <small>${copy('بازهٔ اندازه‌گیری سرورها ممکن است متفاوت باشد.','Available observations may cover different periods')}</small></section>
    <section class="panel geo"><div class="insight-title"><h2>${copy('پراکندگی سرورها','Server locations')}</h2><bdi>${fa(state.servers.length-missing)} / ${fa(state.servers.length)}</bdi></div>
    <svg class="world" viewBox="0 0 608 274" aria-hidden="true"><defs><pattern width="6" height="6" patternUnits="userSpaceOnUse" id="mapDots"><circle cx="3" cy="3" r="2.2" fill="currentColor"/></pattern></defs><g fill="url(#mapDots)">${paths.map(d=>'<path d="'+d+'"/>').join('')}</g>
    ${points.map(p=>`<g transform="translate(${p.x} ${p.y})" fill="var(--brand)"><title>${esc([...p.regions].join(', '))} · ${fa(p.count)}</title><circle r="18" opacity=".2"/><circle r="8" stroke="var(--surface)" stroke-width="3"/></g>`).join('')}</svg>
    <small>${copy('موقعیت تقریبی','Approximate locations')} · ${points.slice(0,4).map(p=>`<bdi>${esc([...p.regions].join('/'))} × ${fa(p.count)}</bdi>`).join(' · ')}
    ${points.length>4?' · +'+fa(points.length-4):''} ${missing?fa(missing)+' '+copy('بدون موقعیت','unmapped'):''}</small></section>
    <section class="panel spending"><div class="insight-title"><h2>${copy('بودجهٔ دوره','Period budget')}</h2>
    <button class="link-btn" data-action="navigate" data-page="billing">${copy('هزینه‌ها','Costs')}</button></div>
    ${!state.loaded.has('billing')||state.errors.billing?
     `<p>${copy('هزینهٔ حساب‌ها را دریافت کنید تا ببینید چقدر از بودجه مانده است.','Load period usage to compare it with a spending limit.')}</p>
     <button class="btn" data-action="billing-refresh" ${state.busy?'disabled':''}>${copy('دریافت هزینهٔ دوره','Load period costs')}</button>`:canCompare?`<div class="spend-summary"><div class="ring">${spend(cost,limit,fa)}</div><bdi>${money(cost.value,cost.currency)}</bdi></div>
    <label>${copy('سقف مقایسه','Comparison limit')} <bdi>${esc(cost.currency)}</bdi>
    <input dir="ltr" data-limit type="number" min="0.01" max="999999999.99" step="0.01" aria-describedby="limit-note" inputmode="decimal" placeholder="—" value="${limit??''}"></label>
    <small id="limit-note">${saved?copy('ذخیره‌شده برای این نقش','Saved for this role')+' <bdi dir="ltr">'+esc(saved.replace(':',' '))+'</bdi>':copy('تا زمان ذخیره فقط در این نشست','Session only until saved')}</small>
    <div class="limit-actions"><button class="btn small" type="button" data-save-limit ${disabled}>${copy('ذخیرهٔ سقف','Save limit')}</button>
    ${saved?`<button class="btn small" type="button" data-delete-limit ${disabled}>${copy('پاک‌کردن سقف','Clear limit')}</button>`:''}</div>`:
    `<p>${copy('برای مقایسه، هزینهٔ کامل حساب‌ها با ارز و دورهٔ یکسان لازم است.','Requires complete costs in one currency and billing period.')}</p>`}</section></div>`;
}
function guide(){
  const dialog=document.createElement('dialog');
  dialog.className='modal start-guide';
  dialog.setAttribute('aria-labelledby','guide-title');
  const en=document.documentElement.lang==='en';
  const signedIn=!document.documentElement.hasAttribute('data-panel-signed-out');
  const steps=en?[
    signedIn?['Check your role','Open Settings and check your role. Viewer access lets you inspect servers without changing them.']:
      ['Choose your sign-in method','Use a single-use code from /password in your private bot chat. For a static password, choose Panel password.'],
    ['Find a server','Open Servers. Search by name, IP or ID. Check the account and region before choosing an action.'],
    ['Track the result','Open Operations to see the receipt. If the result is unknown, check the provider before retrying.']
  ]:[
    signedIn?['نقش خود را بررسی کنید','در تنظیمات، نقش حساب را ببینید. مشاهده‌گر می‌تواند مشخصات سرورها را بدون تغییر آن‌ها بررسی کند.']:
      ['روش ورود را انتخاب کنید','برای کد یک‌بارمصرف در گفت‌وگوی خصوصی ربات <bdi dir="ltr">/password</bdi> را بزنید. برای رمز ثابت، گزینهٔ «رمز ثابت پنل» را انتخاب کنید.'],
    ['سرور را پیدا کنید','در صفحهٔ سرورها نام، IP یا شناسه را جست‌وجو کنید. پیش از هر اقدام، حساب و منطقه را در جزئیات بررسی کنید.'],
    ['نتیجه را پیگیری کنید','در تاریخچهٔ عملیات رسید را باز کنید. اگر نتیجه نامعلوم بود، پیش از تکرار وضعیت را در دیتاسنتر بررسی کنید.']
  ];
  let i=0;
  function show(){
    dialog.innerHTML=`<div translate="no"><small>${i+1} / ${steps.length}</small><h2 id="guide-title" tabindex="-1" aria-live="polite">${steps[i][0]}</h2>
     <p>${steps[i][1]}</p><div class="row"><button class="btn" data-dismiss>${en?'Close':'بستن'}</button>
     ${i?`<button class="btn" data-prev>${en?'Back':'قبلی'}</button>`:''}
     <button class="btn primary" data-next>${i===steps.length-1?(en?'Finish':'پایان'):(en?'Next':'بعدی')}</button></div></div>`;
    dialog.querySelector('h2').focus();
  }
  dialog.onclick=e=>{
    if(!(e.target instanceof Element))return;
    if(e.target.matches('[data-dismiss]'))dialog.close();
    if(e.target.matches('[data-prev]')){i--;show();}
    if(e.target.matches('[data-next]')){if(i===steps.length-1)dialog.close();else{i++;show();}}
  };
  dialog.onclose=()=>dialog.remove();
  document.body.append(dialog);
  show();dialog.showModal();dialog.querySelector('h2').focus();
}
export function setupOverview(state,saveLimit){
  document.addEventListener('click',e=>{
    const button=e.target instanceof Element&&e.target.closest('[data-save-limit],[data-delete-limit]');
    if(!button||state.prefsSaving||state.prefsStatus!=='ready')return;
    if(button.hasAttribute('data-delete-limit'))return saveLimit('');
    const input=button.closest('.spending').querySelector('[data-limit]');
    if(!(input instanceof HTMLInputElement))return;
    if(!input.value){input.focus();return;}
    if(!input.reportValidity())return;
    const total=state.billing?.aggregate;
    if(!state.errors.billing&&budgetPercent(total,input.valueAsNumber)!=null){
      saveLimit(total.currency+':'+input.valueAsNumber.toFixed(2));
    }
  });
  document.addEventListener('click',e=>{if(e.target instanceof Element&&e.target.closest('[data-guide]'))guide();});
  document.addEventListener('input',e=>{
    const input=e.target;
    if(!(input instanceof HTMLInputElement)||!input.matches('[data-limit]'))return;
    const amount=input.validity.valid?input.valueAsNumber:null;
    const total=state.billing?.aggregate;
    budget={amount:amount>0?amount:null,currency:total?.currency,session:state.session};
    input.closest('.spending').querySelector('.ring').innerHTML=spend(total,budget.amount,n=>panelNumber.format(n));
  });
}
