import { persianDateLocale } from './panel-format.js';
const roles={viewer:'مشاهده‌گر',operator:'اپراتور'};
const verbs={reboot:'راه‌اندازی مجدد',shutdown:'خاموش‌کردن',poweron:'روشن‌کردن'};

export function protectionBadge(state){
  if(state==='on')return '<span class="badge success" data-protection-state="on">محافظت فعال</span>';
  if(state==='unknown')return '<span class="badge neutral" data-protection-state="unknown">محافظت نامشخص</span>';
  return '';
}

export function operatorCenter(state,providers,servers,esc){
  if(!state.loaded)return `<section class="panel settings-panel"><h2>مجوزها و درخواست‌های اپراتور</h2>
    <p role="status">${state.loading?'در حال خواندن…':state.error?'دریافت اطلاعات ممکن نشد.':'مجوزهای ربات و صف درخواست‌ها'}</p>
    <button class="btn small" data-workspace-action="access-retry" ${state.loading?'disabled':''}>دریافت مجوزها</button></section>`;
  const accountName=id=>providers.find(p=>p.id===id)?.name||id;
  const accountOptions=providers.map(p=>`<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('');
  const grants=state.grants.map(grant=>`<li class="workspace-item">
    <span><bdi>${esc(grant.target)}</bdi> · ${esc(accountName(grant.providerId))} · ${esc(roles[grant.role])}</span>
    <button class="btn small" data-workspace-action="access-revoke" data-provider="${esc(grant.providerId)}" data-target="${esc(grant.target)}">لغو دسترسی</button>
  </li>`).join('');
  const requests=state.requests.map(item=>{
    const recipients=state.grants.filter(g=>g.providerId===item.providerId&&g.role==='operator'&&String(g.target)!==String(item.requestedBy));
    const key=JSON.stringify([item.providerId,item.serverId]);
    const server=servers.find(row=>row.key===key);
    return `<li class="workspace-item"><span><bdi>${esc(server?.name||item.serverId)}</bdi> · ${esc(verbs[item.verb])}
      <small>${esc(item.statusLabel)} · <bdi>${esc(item.requestedBy)}</bdi></small></span>
      <div class="row">${server&&item.status==='pending'?`<button class="btn small" data-workspace-action="request-detail" data-key="${esc(key)}">بررسی سرور</button>`:''}
      <button class="btn small" data-workspace-action="request-close" data-id="${esc(item.id)}">بستن درخواست</button></div>
      <form class="workspace-form" data-workspace-form="decision" data-id="${esc(item.id)}">
        ${item.status==='pending'&&recipients.length?`<label>گیرندهٔ ارجاع<select class="field" name="target">
          <option value="">فقط بازگشت به درخواست‌کننده</option>${recipients.map(g=>`<option value="${esc(g.target)}">${esc(g.target)}</option>`).join('')}</select></label>`:''}
        <label>توضیح برای اپراتور<input class="field" name="reason" maxlength="200" placeholder="برای رد یا ارجاع الزامی است"></label>
        ${item.status==='pending'?'<button class="btn small" value="approve">تأیید بدون اجرا</button><button class="btn small" value="refer">ارجاع برای پیگیری</button>':''}
        <button class="btn small" value="reject">رد درخواست</button>
      </form></li>`;
  }).join('');
  const decisions={approve:'تأیید بدون اجرا',reject:'رد',refer:'ارجاع',close:'بسته'};
  const history=(state.history||[]).slice(0,25).map(row=>`<li><bdi>${esc(accountName(row.providerId))} / ${esc(row.serverId)}</bdi> · ${esc(verbs[row.verb]||row.verb)} · ${esc(decisions[row.decision]||row.decision)} · ${row.assignedTo?' · گیرنده '+esc(row.assignedTo)+' · ':''}${esc(row.reason||'')} <small>${esc(new Date(row.decidedAt).toLocaleString(persianDateLocale))}</small></li>`).join('');
  return `<section class="panel settings-panel workspace-section"><h2>مجوزها و درخواست‌های اپراتور</h2>
    <form data-workspace-form="grant" class="workspace-form">
      <label>حساب <select class="field" name="providerId" required><option value="">انتخاب حساب</option>${accountOptions}</select></label>
      <label>شناسهٔ تلگرام <input class="field" name="target" inputmode="numeric" dir="ltr" pattern="[1-9][0-9]{0,15}" maxlength="16" required></label>
      <label>نقش <select class="field" name="role"><option value="viewer">مشاهده‌گر</option><option value="operator">اپراتور</option></select></label>
      <button class="btn primary" type="submit" ${providers.length?'':'disabled'}>ثبت دسترسی</button>
    </form>
    <h3>دسترسی‌های فعال</h3><ul class="workspace-list">${grants||'<li class="muted">دسترسی فعالی ثبت نشده است.</li>'}</ul>
    <h3>صف بررسی</h3><ul class="workspace-list">${requests||'<li class="muted">درخواستی در صف نیست.</li>'}</ul>
    ${history?`<details><summary>سابقهٔ تصمیم‌ها</summary><ul>${history}</ul></details>`:''}
  </section>`;
}

export function templateList(templates,esc){
  if(!templates.length)return '';
  return `<section class="panel settings-panel"><h2>قالب‌های ساخت سرور</h2><ul class="workspace-list">${templates.map(t=>`<li class="workspace-item">
    <span><bdi>${esc(t.name)}</bdi><small><bdi dir="ltr">${esc(t.region)} · ${esc(t.size)} · ${esc(t.image)}</bdi></small></span>
    <button class="btn small" data-workspace-action="template-delete" data-id="${esc(t.id)}">حذف قالب</button></li>`).join('')}</ul></section>`;
}
