// The file represents one price snapshot in monthly USD. It is never merged
// into account inventory, persisted, or used to suggest an automatic change.
const fields=['provider','region','plan','cpu','ramMiB','diskGB','transferGB','arch','monthlyUsd'];
const token=value=>typeof value==='string'&&/^[a-z0-9][a-z0-9_.-]{0,63}$/i.test(value);
const example={format:'madar-offers-v1',observedAt:'2026-11-03T12:00:00Z',currency:'USD',offers:[
  {provider:'do',region:'nyc3',plan:'example-a',cpu:1,ramMiB:1024,diskGB:25,transferGB:1000,arch:'x86_64',monthlyUsd:6},
  {provider:'linode',region:'us-east',plan:'example-b',cpu:1,ramMiB:1024,diskGB:25,transferGB:1000,arch:'x86_64',monthlyUsd:5}
]};

export function groupOffers(input){
  if(input.format!=='madar-offers-v1'||input.currency!=='USD'||Object.keys(input).length!==4||
    !Array.isArray(input.offers)||!input.offers.length||input.offers.length>1000)throw Error('offers');
  const buckets=new Map(),seen=new Set();
  for(const row of input.offers){
    if(!row||Object.keys(row).length!==fields.length||!fields.every(k=>Object.hasOwn(row,k))||
      !['aws','do','linode'].includes(row.provider)||!token(row.region)||!token(row.plan)||
      !['arm64','x86_64'].includes(row.arch)||!['cpu','ramMiB','diskGB','transferGB'].every(k=>
        Number.isSafeInteger(row[k])&&row[k]>0&&row[k]<=100000000)||
      !Number.isFinite(row.monthlyUsd)||row.monthlyUsd<=0||row.monthlyUsd>1000000)throw Error('offer');
    const id=[row.provider,row.region,row.plan].join('/');
    if(seen.has(id))throw Error('duplicate');
    seen.add(id);
    const spec=[row.cpu,row.ramMiB,row.diskGB,row.transferGB,row.arch].join('/');
    if(!buckets.has(spec))buckets.set(spec,[]);
    buckets.get(spec).push(row);
  }
  return [...buckets.values()].filter(group=>new Set(group.map(s=>s.provider+'/'+s.region)).size>=2)
    .map(group=>group.sort((a,b)=>a.monthlyUsd-b.monthlyUsd));
}

export function offerExample(esc){
  return `<details><summary>مقایسهٔ پلن‌های پیشنهادی بین مناطق · نمونهٔ فایل</summary>
    <p>حداکثر 1000 پلن از یک تاریخ با نرخ ماهانهٔ دلار، با احتساب دیسک و ترافیک درج‌شده و پیش از مالیات وارد کنید. فقط ظرفیت‌های برابر در دو منطقه یا ارائه‌دهنده مقایسه می‌شوند. کارایی، کیفیت شبکه و هزینهٔ مصرف بیشتر ممکن است تفاوت داشته باشد. ارقام نمونه فرضی‌اند.</p>
    <pre data-offer-example dir="ltr" style="white-space:pre-wrap;overflow-wrap:anywhere">${esc(JSON.stringify(example,null,2))}</pre>
  </details>`;
}

export function displayOffers(output,{groups,observedAt}){
  const heading=document.createElement('p');
  heading.textContent='تاریخ نرخ‌های فایل '+observedAt+' · تعداد گروه‌های قابل مقایسه '+groups.length;
  output.replaceChildren(heading);
  const list=document.createElement('ul');
  list.className='workspace-list history-scroll';
  list.tabIndex=0;
  for(const group of groups){
    const row=document.createElement('li'),spec=group[0];
    row.style.overflowWrap='anywhere';
    const title=document.createElement('bdi');
    title.dir='ltr';
    title.textContent=spec.cpu+' vCPU · '+spec.ramMiB+' MiB RAM · '+spec.diskGB+' GB disk · '+spec.transferGB+' GB transfer · '+spec.arch;
    row.append(title);
    for(const offer of group){
      const rate=document.createElement('div');
      rate.dir='ltr';
      rate.textContent=[offer.provider,offer.region,offer.plan,offer.monthlyUsd+' USD/month'].join(' · ');
      row.append(rate);
    }
    list.append(row);
  }
  output.append(list);
}
