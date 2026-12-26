import {groupOffers,offerExample,displayOffers} from './offer-review.js';
// One file represents one account (one region for EC2). Historical joins use typed IDs
// and an explicit deletion record, never names or the absence of a server.
const maxBytes=4*1024*1024;
const kinds=['ip','volume','snapshot'];
const labels={ip:'نشانی IP',volume:'دیسک',snapshot:'اسنپ‌شات'};
const sources={
  aws:['Reservations','Addresses','Volumes','Snapshots'],
  do:['droplets','reserved_ips','volumes','snapshots'],
  linode:['instances','ips','volumes','snapshots']
};
const example={
  provider:'do',complete:true,observedAt:'2026-11-03T12:00:00Z',
  droplets:[{id:42}],reserved_ips:[{ip:'192.0.2.7',droplet:null}],
  volumes:[{id:'12345678-abcd-1234-abcd-123456789012',droplet_ids:[]}],
  snapshots:[{id:35,resource_type:'droplet',resource_id:41}],
  deletions:[{serverId:41,deletedAt:'2026-11-01T12:00:00Z',resources:[{kind:'ip',id:'192.0.2.7'}]}],
  charges:[{kind:'ip',id:'192.0.2.7',monthlyUsd:2}]
};

const object=row=>row!==null&&typeof row==='object'&&!Array.isArray(row);
const id=value=>typeof value==='string'?value:Number.isSafeInteger(value)?String(value):'';
export const serverId=(provider,value)=>(provider==='aws'?/^i-[a-f0-9]{1,32}$/:/^[1-9]\d{0,18}$/).test(id(value))?id(value):'';
export function resourceId(provider,kind,value){
  const key=id(value);
  if(provider==='aws'){
    const prefix={ip:'eipalloc-',volume:'vol-',snapshot:'snap-'}[kind];
    return prefix&&key.startsWith(prefix)&&/^[a-f0-9]{1,32}$/.test(key.slice(prefix.length))?key:'';
  }
  if(kind==='ip')return /^\d{1,3}(\.\d{1,3}){3}$/.test(key)&&key.split('.').every(part=>Number(part)<=255)?key:'';
  if(provider==='do'&&(kind==='volume'||(kind==='snapshot'&&key.includes('-'))))
    return /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(key)?key.toLowerCase():'';
  return /^[1-9]\d{0,18}$/.test(key)?key:'';
}
export function instant(value){
  if(typeof value!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,3})?Z$/.test(value))return NaN;
  const ms=Date.parse(value);
  return Number.isFinite(ms)&&new Date(ms).toISOString().slice(0,19)===value.slice(0,19)?ms:NaN;
}
function partial(page){
  return Boolean(page?.NextToken||page?.IsTruncated||page?.partial||page?.errors||page?.error||
    page?.links?.pages?.next||page?.links?.pages?.prev||page?.pages>1||page?.page>1);
}

function describe(provider,kind,row){
  if(kind==='snapshot'){
    const source=provider==='do'&&row.resource_type==='droplet'?serverId(provider,row.resource_id):
      provider==='linode'?serverId(provider,row.linode_id):'';
    return {id:row.SnapshotId??row.id,state:'snapshot',source};
  }
  if(kind==='ip'&&provider==='aws'){
    const attached=row.AssociationId||row.NetworkInterfaceId||row.InstanceId||row.PrivateIpAddress;
    return {id:row.AllocationId,state:attached?'attached':row.Domain==='vpc'&&row.PublicIp?'free':'unknown'};
  }
  if(kind==='ip'&&provider==='do'){
    return {id:row.ip,state:row.droplet===null&&!row.locked?'free':row.droplet?.id?'attached':'unknown'};
  }
  if(provider==='linode'){
    const direct=row.linode_id;
    const eligible=kind==='ip'?row.public===true:row.status==='active';
    const state=direct||row.linode_ids?.length?'attached':direct===null&&eligible&&
      (row.linode_ids===undefined||Array.isArray(row.linode_ids))?'free':'unknown';
    return {id:kind==='ip'?row.address:row.id,state};
  }
  const attachments=provider==='aws'?row.Attachments:row.droplet_ids;
  const ready=provider==='aws'?row.State==='available':!row.locked;
  return {id:provider==='aws'?row.VolumeId:row.id,state:!Array.isArray(attachments)?'unknown':
    attachments.length?'attached':ready?'free':'unknown'};
}

export function compareOffers(input,now=Date.now()){
  if(!(instant(input?.observedAt)<=now))throw Error('date');
  return {observedAt:input.observedAt,groups:groupOffers(input)};
}

function retainedCosts(findings){
  let priced=0,unpriced=0,total=0;
  for(const item of findings){
    if(!item.deletedServerId)continue;
    if(item.monthlyUsd===null){unpriced++;continue;}
    priced++;
    total+=item.monthlyUsd;
  }
  return {knownMonthlyUsd:priced?Number(total.toFixed(6)):null,priced,unpriced};
}

export function auditResources(input,now=Date.now()){
  if(!object(input)||typeof input.provider!=='string'||!Object.hasOwn(sources,input.provider))throw Error('provider');
  const provider=input.provider;
  const observed=instant(input.observedAt);
  let complete=input.complete===true&&!partial(input)&&observed<=now;
  let skipped=0;
  const [serversKey,...resourceKeys]=sources[provider];
  let resourceLists=0;
  function list(key){
    const page=input[key];
    // Each native response is nested under its own collection name.
    // Never follow a provider URL or infer completeness from a final page.
    let rows=Array.isArray(page)?page:page?.data;
    if(!Array.isArray(page)&&object(page)){
      if(provider==='linode'&&Array.isArray(page.responses)){
        const pages=page.responses;
        if(!pages.length||pages.length>500||Object.keys(page).length!==1)throw Error('pages');
        rows=[];
        for(const [i,entry] of pages.entries()){
          if(!Array.isArray(entry?.data))throw Error('page');
          if(entry.page!==i+1||entry.pages!==pages.length||entry.results!==pages[0].results||
            entry.errors||entry.error||entry.partial||entry.NextToken||entry.IsTruncated)complete=false;
          for(const item of entry.data)rows.push(item);
        }
        if(rows.length!==pages[0].results)complete=false;
      }else if(provider!=='linode'&&Object.hasOwn(page,key)){
        if(Object.hasOwn(page,'data'))throw Error('ambiguous');
        rows=page[key];
      }
    }
    if(!Array.isArray(rows)){complete=false;return [];}
    if(key!==serversKey)resourceLists++;
    if(partial(page)||[page?.results,page?.meta?.total,input.meta?.[key]?.total].some(n=>n!=null&&n!==rows.length))complete=false;
    return rows;
  }
  const servers=new Set();
  const register=row=>{
    const key=serverId(provider,provider==='aws'?row?.InstanceId:row?.id);
    if(!key||servers.has(key)){complete=false;skipped++;return;}
    servers.add(key);
  };
  for(const entry of list(serversKey)){
    if(provider!=='aws')register(entry);
    else if(Array.isArray(entry?.Instances))entry.Instances.forEach(register);
    else{complete=false;skipped++;}
  }
  const index=new Map();
  for(const [i,key] of resourceKeys.entries()){
    const kind=kinds[i];
    for(const row of list(key)){
      const info=object(row)?describe(provider,kind,row):null;
      const code=resourceId(provider,kind,info?.id);
      if(!code){complete=false;skipped++;continue;}
      const ref=kind+'/'+code;
      if(index.has(ref)){complete=false;skipped++;index.set(ref,null);continue;}
      index.set(ref,{kind,id:code,state:info.state,source:info.source||''});
    }
  }
  if(!resourceLists)throw Error('resources');
  if(index.size>10000)throw Error('limit');
  const deleted=new Set(),owners=new Map(),costs=new Map();
  if(complete)for(const record of Array.isArray(input.deletions)?input.deletions:[]){
    const owner=serverId(provider,record?.serverId);
    if(!owner||servers.has(owner)||!(instant(record.deletedAt)<observed))continue;
    deleted.add(owner);
    for(const link of Array.isArray(record.resources)?record.resources:[]){
      if(!kinds.includes(link?.kind))continue;
      const ref=link.kind+'/'+resourceId(provider,link.kind,link.id);
      if(!index.has(ref))continue;
      owners.set(ref,owners.has(ref)&&owners.get(ref)!==owner?'':owner);
    }
  }
  for(const rate of Array.isArray(input.charges)?input.charges:[]){
    if(!kinds.includes(rate?.kind))continue;
    const ref=rate.kind+'/'+resourceId(provider,rate.kind,rate.id);
    const amount=rate.monthlyUsd;
    costs.set(ref,!costs.has(ref)&&Number.isFinite(amount)&&amount>=0&&amount<=1000000?amount:null);
  }
  const findings=[];
  for(const [ref,item] of index){
    if(!item||item.state==='attached')continue;
    const owner=owners.has(ref)?owners.get(ref):item.source;
    const retained=item.state!=='unknown'&&deleted.has(owner)&&(!item.source||item.source===owner);
    findings.push({kind:item.kind,id:item.id,state:item.state,deletedServerId:retained?owner:null,
      monthlyUsd:retained?costs.get(ref)??null:null});
  }
  findings.sort((a,b)=>Number(Boolean(b.deletedServerId))-Number(Boolean(a.deletedServerId)));
  return {provider,observedAt:Number.isFinite(observed)?input.observedAt:null,complete,skipped,findings,retained:retainedCosts(findings)};
}

export function resourcePanel(esc){
  return `<section class="panel settings-panel" data-resource-review>
    <h2>منابع بدون اتصال و هزینه‌های احتمالی پس از حذف</h2>
    <p class="help-text">یک فایل JSON بدون کلید و رمز از یک حساب (برای AWS یک منطقه) انتخاب کنید. بررسی فقط در همین صفحه انجام می‌شود. با خروج از صفحه یا به‌روزرسانی آن، نتیجه پاک می‌شود.</p>
    <p class="help-text">برای جمع‌آوری دوره‌ای فقط‌خواندنی، راهنمای <bdi dir="ltr">RESOURCE-INVENTORY.fa.md</bdi> را در بسته ببینید. فایل <bdi dir="ltr">*.inventory.json</bdi> را اینجا باز کنید. زمان آخرین مشاهده را بررسی کنید.</p>
    <details><summary>ساختار فایل و نمونهٔ آزمایشی</summary>
      <p>برای هر ارائه‌دهنده، چهار فهرست سرورها، IP، دیسک‌ها و اسنپ‌شات‌ها را در یک فایل بگذارید. فهرست خالی را فقط پس از اطمینان از خالی بودن آن وارد کنید.</p>
      ${Object.entries(sources).map(([name,keys])=>`<p dir="ltr" style="overflow-wrap:anywhere">${name} · ${keys.join(', ')}</p>`).join('')}
      <p>برای AWS فهرست Instances در هر Reservations، برای Linode آرایه یا شیء data و برای DigitalOcean آرایه وارد کنید. پس از تجمیع همهٔ صفحات، complete را true و observedAt را زمان مشاهده به وقت UTC بگذارید.</p>
      <p>می‌توانید پاسخ کامل AWS یا DigitalOcean را نیز زیر کلید همان فهرست قرار دهید، مانند <bdi dir="ltr">"Volumes": {"Volumes":[]}</bdi>. برای صفحات Linode، پاسخ‌ها را به ترتیب در آرایهٔ <bdi dir="ltr">responses</bdi> زیر هر کلید بگذارید. شماره، تعداد صفحات و تعداد کل بررسی می‌شوند.</p>
      <p>در deletions فقط حذف قطعی با شناسه و زمان ثبت شود. ارتباط پیشین هر منبع باید در resources ثبت شود یا از شناسهٔ مبدأ اسنپ‌شات Droplet مشخص باشد. هزینهٔ ماهانه فقط از charges فایل خوانده می‌شود. اعداد نمونه فرضی‌اند.</p>
      <pre dir="ltr" style="white-space:pre-wrap;overflow-wrap:anywhere">${esc(JSON.stringify(example,null,2))}</pre>
    </details>
    ${offerExample(esc)}
    <div class="workspace-form"><label>فایل منابع یا پلن‌ها، حداکثر 4 مگابایت<input type="file" class="field" data-resource-file accept=".json,application/json"></label>
      <button type="button" class="btn small" data-clear-review>پاک کردن گزارش</button></div>
    <div data-resource-results aria-live="polite"></div></section>`;
}

function displayReview(output,report){
  const {provider,complete,skipped,findings}=report;
  const note=document.createElement('p');
  const date=report.observedAt?' · '+report.observedAt:'';
  note.textContent=provider+date+' · '+(complete?'فهرست طبق اعلام فایل کامل است.':'اطلاعات ناقص است. بررسی ارتباط با حذف انجام نشد.')+
    (skipped?' ردیف نامعتبر یا تکراری «'+skipped+'»':'');
  const summary=document.createElement('p');
  summary.textContent='بدون اتصال در فایل «'+findings.filter(row=>row.state==='free').length+
    '» · مرتبط با حذف «'+findings.filter(row=>row.deletedServerId).length+
    '» · اسنپ‌شات‌ها ممکن است برای بازیابی لازم باشند. هزینه‌ها قطعی نیستند.';
  const list=document.createElement('ul');
  list.className='workspace-list';
  const costs=document.createElement('p');
  const {knownMonthlyUsd,priced,unpriced}=report.retained;
  costs.textContent='جمع نرخ ماهانهٔ منابع مرتبط با حذف با قیمت مشخص · '+
    (knownMonthlyUsd===null?'نامشخص':knownMonthlyUsd+' USD')+
    ' · دارای نرخ '+priced+' · بدون نرخ '+unpriced+' · این برآورد مبلغ صورتحساب نیست.';
  output.replaceChildren(note,summary,costs,list);
  let offset=0;
  const more=document.createElement('button');
  more.type='button';
  more.className='btn small';
  more.textContent='نمایش موارد بیشتر';
  output.append(more);
  function show(){
    for(const row of findings.slice(offset,offset+50)){
      const line=document.createElement('li');
      line.style.overflowWrap='anywhere';
      const status=row.state==='free'?'بدون اتصال':row.state==='snapshot'?'بررسی نیاز به نگه‌داری':'اتصال نامشخص';
      line.textContent=labels[row.kind]+' · '+row.id+' · '+status+(row.deletedServerId?
        ' · سرور حذف‌شده '+row.deletedServerId+' · '+(row.monthlyUsd==null?'هزینه نامشخص':row.monthlyUsd+' USD در ماه'):'');
      list.append(line);
    }
    offset+=50;
    more.hidden=offset>=findings.length;
  }
  more.addEventListener('click',show);
  show();
}

export function initResourcePanel(){
  let generation=0;
  document.addEventListener('click',event=>{
    if(!(event.target instanceof Element)||!event.target.closest('[data-clear-review]'))return;
    generation++;
    event.target.closest('[data-resource-review]')?.querySelector('[data-resource-results]')?.replaceChildren();
  });
  document.addEventListener('change',async event=>{
    const field=event.target;
    if(!(field instanceof HTMLInputElement)||!field.hasAttribute('data-resource-file'))return;
    const file=field.files?.[0];
    const output=field.closest('[data-resource-review]')?.querySelector('[data-resource-results]');
    field.value='';
    if(!file||!output)return;
    const request=++generation;
    output.textContent='در حال بررسی فایل…';
    try{
      if(file.size>maxBytes)throw Error('limit');
      const raw=await file.text();
      if(request!==generation||!output.isConnected)return;
      const input=JSON.parse(raw);
      if(input?.format==='madar-offers-v1')displayOffers(output,compareOffers(input));
      else displayReview(output,auditResources(input));
    }catch{
      if(request===generation&&output.isConnected)output.textContent='فایل معتبر نیست یا از سقف حجم یا تعداد منابع عبور کرده است. ساختار نمونه را بررسی کنید.';
    }
  });
}
