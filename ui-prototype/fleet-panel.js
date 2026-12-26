
export function createFleetPanel({ state, fleet, botFavorites, brands, workspace, fleetCollator, accountReads, scopeNames, icon, esc, fleetColumns, client, logo, text, serverWorkspaceBadges, fa, coverageBadge, trafficQuality, money, filterLabels, viewsBar, priorityReview, bulkBar }){
function normalizeFleetSearch(value) {
  return String(value??'').trim().toLowerCase()
    .replace(/[۰-۹]/g,digit=>String(digit.charCodeAt(0)-0x06f0))
    .replace(/[٠-٩]/g,digit=>String(digit.charCodeAt(0)-0x0660))
    .replace(/[يى]/g,'ی').replace(/ك/g,'ک');
}
function filteredServers() {
  const query=normalizeFleetSearch(state.query);
  const advanced=state.page==='servers';
  const servers=state.servers.filter(s=>(state.filter==='all'||s.provider===state.filter)&&
    (!advanced||((!fleet.account||s.providerId===fleet.account)&&(!fleet.status||s.status===fleet.status)&&(!fleet.region||s.region===fleet.region)))&&
    (!advanced||!fleet.favoriteOnly||botFavorites.items.has(s.key))&&
    (!query||[s.id,s.name,s.ip,s.ipv6,s.city,s.region,s.os,s.providerId,s.providerName,brands[s.provider]?.name,botFavorites.items.get(s.key),workspace.labels.get(s.key)]
      .some(value=>normalizeFleetSearch(value).includes(query))));
  if (!advanced || fleet.sort==='original') return servers;
  const key={name:'name',region:'city',status:'status'}[fleet.sort];
  return servers.sort((a,b)=>fleetCollator.compare(a[key],b[key])||fleetCollator.compare(a.name,b.name));
}

function scopeRegions(){return state.servers.filter(s=>s.region&&(!fleet.account||s.providerId===fleet.account)&&(state.filter==='all'||s.provider===state.filter));}
function unavailableScope(){
  return (state.filter!=='all'&&!state.providers.some(p=>p.type===state.filter))||
    (fleet.account&&!state.providers.some(p=>p.id===fleet.account))||
    (fleet.region&&!scopeRegions().some(s=>s.region===fleet.region));
}
function fleetControls() {
  const accounts=Object.fromEntries(state.providers.map(p=>[p.id,p.name||p.id]));
  const regions=Object.fromEntries(scopeRegions().map(s=>[s.region,s.city||s.region]));
  if(fleet.account&&!Object.hasOwn(accounts,fleet.account)) accounts[fleet.account]=(accountReads.get(fleet.account)?.name||scopeNames.account||fleet.account)+' · در دسترس نیست';
  if(fleet.region&&!Object.hasOwn(regions,fleet.region)) regions[fleet.region]=(scopeNames.region||fleet.region)+' · در دسترس نیست';
  /** @type {Array<[string,string,Record<string,string>]>} */
  const options=[
    ['account','حساب',{'':'همهٔ حساب‌ها',...accounts}],
    ['status','وضعیت',{'':'همهٔ وضعیت‌ها',active:'روشن',off:'خاموش',pending:'انتقالی'}],
    ['region','منطقه',{'':'همهٔ مناطق',...regions}],
    ['sort','مرتب‌سازی',{original:'ترتیب دریافت',name:'نام سرور',region:'منطقه',status:'وضعیت'}],
  ];
  const columnMenu=document.querySelector('.fleet-columns');
  const prior=document.querySelector('.fleet-controls');
  const expanded=prior instanceof HTMLDetailsElement&&prior.open;
  const hasFilters=!!(fleet.account||fleet.status||fleet.region||fleet.sort!=='original');
  const names={region:'منطقه',resources:'منابع',traffic:'ترافیک',price:'نرخ پلن'};
  return `<details class="fleet-controls"${expanded?' open':''}><summary class="btn" data-focus-key="fleet-filter-summary">فیلترها${hasFilters?' · فعال':''} ${icon('chevron')}</summary>
    <div class="fleet-fields">${options.map(([key,label,values])=>
    `<label>${label}<select class="field" name="fleet-${key}" data-fleet-filter="${key}">${Object.entries(values).map(([value,title])=>
      `<option value="${esc(value)}"${fleet[key]===value?' selected':''}>${esc(title)}</option>`).join('')}</select></label>`).join('')}
    <details class="fleet-columns"${columnMenu instanceof HTMLDetailsElement&&columnMenu.open?' open':''}><summary class="btn small" data-focus-key="fleet-columns">ستون‌های جدول</summary>
    <div>${Object.entries(names).map(([key,label])=>`<label><input type="checkbox" data-fleet-column="${key}"${fleetColumns[key]?' checked':''}> ${label}</label>`).join('')}</div></details>
    ${hasFilters?'<button class="btn small" data-action="fleet-reset">پاک‌کردن فیلترهای جزئی</button>':''}</div></details>`;
}

function resetFleetControls() {scopeNames.account='';scopeNames.region='';Object.assign(fleet,{account:'',status:'',region:'',sort:'original',favoriteOnly:false});}
/** @param {string} status */function statusBadge(status){const pair={active:['روشن',''],off:['خاموش','neutral'],pending:['انتقالی','info'],accepted:['پذیرفته‌شده، تکمیل تأیید نشده','info'],succeeded:['تکمیل‌شده (شواهد provider)',''],unknown:['نامعلوم؛ بررسی لازم','warn'],failed:['ناموفق','danger'],dispatching:['درحال ارسال','info']}[status]||[status||'نامعلوم','neutral'];return `<span class="badge ${pair[1]}">${esc(pair[0])}</span>`;}
function serverCheckbox(server,className=''){
  return `<input type="checkbox" class="${className}" data-select="${esc(server.key)}" aria-label="انتخاب ${esc(server.name)}" ${state.selectedKeys.has(server.key)?'checked':''}>`;
}
function favoriteDisplay(server) {
  if (!botFavorites.items.has(server.key)) return '';
  const alias = botFavorites.items.get(server.key);
  return `<small class="muted" data-bot-favorite>${alias ? 'نام تلگرام · <bdi>'+esc(alias)+'</bdi>' : 'علاقه‌مندی ربات'}</small>`;
}
function favoriteFilter() {
  if (!client.telegramSession && !fleet.favoriteOnly) return '';
  const unavailable = !client.telegramSession
    ? 'برای مشاهدهٔ علاقه‌مندی‌ها از طریق ربات تلگرام وارد شوید.'
    : botFavorites.status === 'error'
      ? 'خواندن علاقه‌مندی‌ها ممکن نشد. دکمهٔ به‌روزرسانی را بزنید.'
      : botFavorites.status !== 'ready' ? 'در حال دریافت علاقه‌مندی‌ها…' : '';
  const disabled = !!unavailable && !fleet.favoriteOnly;
  return `<label class="select-results"><input type="checkbox" data-favorites-filter data-focus-key="favorites-filter"
    ${fleet.favoriteOnly?'checked':''} ${disabled?'disabled':''}> فقط علاقه‌مندی‌های ربات</label>
    ${unavailable?`<small class="muted" role="status" data-favorites-status>${unavailable}</small>`:''}`;
}
function serverCard(server){
  const alias = botFavorites.items.get(server.key);
  return `<article class="server-card-item" data-selected="${state.selectedKeys.has(server.key)}">
    <div class="card-account"><span>${logo(server.provider)}<bdi>${text(server.providerName)}</bdi></span>
      <label class="card-select">${serverCheckbox(server)}</label></div>
    <button type="button" class="server-card" data-action="detail" data-key="${esc(server.key)}"><span class="context-only"><bdi>${esc(server.providerName)}</bdi></span>
      <span class="card-identity"><strong><bdi>${esc(server.name)}</bdi></strong>${statusBadge(server.status)}</span>
      ${serverWorkspaceBadges(server)}
      ${favoriteDisplay(server)}
      <span class="card-address"><span>${icon('globe')} <bdi>${text(server.city)}</bdi></span><bdi dir="ltr">${text(server.ip)}</bdi></span>
      <span class="card-foot"><span><bdi dir="ltr">${fa(server.cpu)} vCPU</bdi> · <bdi dir="ltr">${fa(server.ram)} GB</bdi></span><span class="card-detail">جزئیات ${icon('arrow')}</span></span>
    </button>
  </article>`;
}
function serverPanel(compact=false){
  const all=filteredServers(),list=compact?all.slice(0,4):all;
  const content=list.length?(state.view==='cards'&&!compact
    ?`<div class="cards-grid">${list.map(serverCard).join('')}</div>`
    :`<div class="table-wrap server-table"><table aria-label="فهرست سرورها">
      <thead><tr>${compact?'':'<th class="select-col" aria-label="انتخاب"></th>'}<th class="col-identity">نام / حساب</th><th class="col-status">وضعیت</th><th class="col-region">منطقه</th><th class="col-resources">منابع</th><th class="col-traffic">خروجی مشاهده‌شده</th><th class="col-price">نرخ پلن / ماه</th></tr></thead>
      <tbody>${list.map(s=>`<tr data-selected="${!compact&&state.selectedKeys.has(s.key)}">
        ${compact?'':`<td class="select-col">${serverCheckbox(s)}</td>`}
        <td class="server-identity"><button class="server-name" data-action="detail" data-key="${esc(s.key)}">${logo(s.provider)}<span><strong><bdi>${esc(s.name)}</bdi></strong><small><bdi>${esc(s.providerName)}</bdi> · <bdi dir="ltr">${text(s.ip)}</bdi></small>${compact?'':favoriteDisplay(s)}${serverWorkspaceBadges(s)}</span></button></td>
        <td class="server-status">${statusBadge(s.status==='pending'?s.rawState||s.status:s.status)}</td>
        <td class="server-region" data-label="منطقه"><bdi>${esc(s.city)}</bdi><small class="muted region-code"><bdi dir="ltr">${esc(s.region)}</bdi></small></td>
        <td class="server-resources" data-label="منابع"><bdi dir="ltr">${fa(s.cpu)} vCPU / ${fa(s.ram)} GB</bdi></td>
        <td class="server-traffic" data-label="ترافیک">${s.trafficPending?'<small role="status">در حال دریافت ترافیک…</small>':''}<bdi dir="ltr">${s.traffic==null?'—':fa(s.traffic)+' GiB'}</bdi><small class="muted" style="display:block">${s.provider==='do'?coverageBadge(s)+(compact?'':` <span class="server-traffic-details">${trafficQuality(s.trafficMeta)}</span>`):text(s.trafficMeta?.confidence)}</small></td>
        <td class="server-price" data-label="نرخ ماهانه"><bdi dir="ltr">${s.priceApprox?'~':''}${money(s.cost)}</bdi></td>
      </tr>`).join('')}</tbody>
    </table></div>`):`<div class="empty">${!compact&&fleet.favoriteOnly&&botFavorites.status!=='ready'
      ? 'نتایج پس از دریافت علاقه‌مندی‌ها نمایش داده می‌شوند.'
      : state.loaded.has('servers') ? 'سروری با این فیلتر دریافت نشده است.' : 'اطلاعات هنوز دریافت نشده است.'}</div>`;
  const selectedVisible=all.filter(s=>state.selectedKeys.has(s.key)).length;
  const selectAll=!compact&&all.length?`<label class="select-results"><input type="checkbox" data-select="all" aria-label="انتخاب همهٔ نتیجه‌ها" ${selectedVisible===all.length?'checked':selectedVisible?'data-mixed':''}> انتخاب همهٔ نتیجه‌ها</label>`:'';
  const filters=`<div class="filters" role="group" aria-label="ارائه‌دهندهٔ ابری">${Object.entries(filterLabels).filter(([id])=>id==='all'||id===state.filter||state.providers.some(provider=>provider.type===id)).map(([id,label])=>`<button class="filter" data-action="filter" data-filter="${id}" aria-pressed="${state.filter===id}">${label}${id!=='all'&&!state.providers.some(p=>p.type===id)?' · در دسترس نیست':''}</button>`).join('')}</div>`;
  if(compact) return `<section class="panel server-inventory"><div class="panel-heading"><div><h2>سرورها</h2><p>${state.partial.length?'فهرست ناقص؛ '+fa(state.partial.length)+' اتصال مشکل دارد.':'جستجو و فیلتر منابع متصل'}</p></div>
    <button class="link-btn" data-action="navigate" data-page="servers">همهٔ سرورها ${icon('chevron')}</button></div>
    <div class="toolbar">${filters}</div>${content}<div class="table-footer"><span>${fa(list.length)} از ${fa(all.length)} نتیجه</span><span>نامعلوم با صفر متفاوت است.</span></div></section>`;
  return `<section class="server-inventory fleet-inventory" aria-label="فهرست سرورها">
    <div class="fleet-toolbar">${filters}
      <label class="searchbox fleet-search">${icon('search')}<input id="fleet-search" type="search" dir="auto" aria-label="جست‌وجوی فهرست سرورها" placeholder="جست‌وجو" value="${esc(state.query)}"><kbd aria-hidden="true">/</kbd></label>
      <div class="segmented" aria-label="چیدمان فهرست"><button data-action="view" data-view="cards" aria-label="نمای کارت" aria-pressed="${state.view==='cards'}">${icon('grid')}</button><button data-action="view" data-view="table" aria-label="نمای جدول" aria-pressed="${state.view==='table'}">${icon('list')}</button></div>
      ${fleetControls()}
    </div>
    ${unavailableScope()?'<div class="demo-warning" role="status">بخشی از محدودهٔ انتخابی در دسترس نیست. <button class="link-btn" data-action="scope-all">نمایش همهٔ حساب‌ها و مناطق</button></div>':''}
    <div class="fleet-views">${viewsBar()}<button class="btn small" data-action="export" ${filteredServers().some(server=>server.trafficPending)?'disabled title="در حال دریافت ترافیک خروجی"':''}>${icon('download')} CSV</button></div>
    ${priorityReview()}
    <div class="fleet-selection"><span>${fleet.favoriteOnly&&botFavorites.status!=='ready'?'—':fa(all.length)} نتیجه</span>${favoriteFilter()}${selectAll}</div>${bulkBar(all)}${content}
  </section>`;
}
function fleetSummary(){
  const loaded=state.loaded.has('servers');
  const stats=[['سرور دریافت‌شده',loaded?fa(state.servers.length):'—'],['حساب متصل',loaded?fa(state.providers.length):'—'],['سرور روشن',loaded?fa(state.servers.filter(s=>s.status==='active').length):'—']];
  return stats.map(([label,value])=>`<div><dt>${label}</dt><dd>${value}</dd></div>`).join('');
}
function serversPage(){
  return `<div class="page-stack fleet-workspace">${state.partial.length?'<div class="info-box">فهرست ناقص است؛ از بعضی اتصال‌ها دادهٔ کامل نرسیده است.</div>':''}${serverPanel()}</div>`;
}

return { statusBadge, resetFleetControls, serversPage, fleetSummary, serverPanel, filteredServers };
}
