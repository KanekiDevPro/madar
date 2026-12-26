
export function createPanelRender({ state, client }){
/** @param {Element} root */
function prepareDataTables(root) {
  for(const wrapper of root.querySelectorAll('.table-wrap:not(.server-table)')){
    const table=wrapper.querySelector('table');
    const columns=Array.from(table?.tHead?.rows[0]?.cells||[]);
    if(!table||!columns.length)continue;
    const title=table.getAttribute('aria-label')||wrapper.closest('.panel')?.querySelector('.panel-heading h2')?.textContent?.trim()||wrapper.closest('[data-snaps-panel]')?.querySelector('strong')?.textContent?.trim()||'جدول داده‌ها';
    wrapper.setAttribute('data-readable-table',title);
    wrapper.setAttribute('role','region');
    wrapper.setAttribute('aria-label',title);
    wrapper.setAttribute('tabindex','0');
    // Keep associations when the narrow layout presents table rows as cards.
    table.setAttribute('role','table');
    table.setAttribute('aria-label',title);
    for(const group of table.querySelectorAll('thead,tbody,tfoot'))group.setAttribute('role','rowgroup');
    for(const row of table.rows)row.setAttribute('role','row');
    for(const column of columns){column.scope='col';column.setAttribute('role','columnheader');}
    for(const body of table.tBodies)for(const row of body.rows)for(const [index,cell] of Array.from(row.cells).entries()){
      cell.setAttribute('role','cell');
      if(cell.colSpan>1||!columns[index]?.textContent?.trim())continue;
      const label=document.createElement('span');
      label.className='table-cell-label';
      label.setAttribute('aria-hidden','true');
      label.textContent=columns[index].textContent.trim();
      cell.prepend(label);
    }
  }
}
let settingsDraftSession=-1;
function renderContent(root, html) {
  const active=document.activeElement;
  const track=active instanceof HTMLElement && root.contains(active);
  const attributes=track?Array.from(active.attributes).filter(attr=>attr.name==='id'||attr.name==='name'||attr.name.startsWith('data-')):[];
  const selector=attributes.length ? active.localName + attributes.map(attr=>
    `[${attr.name}="${CSS.escape(attr.value)}"]`).join('') : '';
  const draft=root.id==='detail-dialog'&&root.open?
    root.querySelector('details[open][data-server-settings] form[data-workspace-form="metadata"]'):null;
  // Account and operator reads finish independently while an admin may already be typing.
  const settings=root.id==='page-content'&&state.page==='settings'&&client.role==='admin';
  const keep=settings&&settingsDraftSession===state.session;
  const keyForm=keep?root.querySelector('form[data-workspace-form="save-key"]'):null;
  const rules=keep?root.querySelector('form[data-review-rules]')?.closest('details'):null;
  if(root.id==='page-content')settingsDraftSession=settings?state.session:-1;
  root.innerHTML=html;
  if(keyForm)root.querySelector('form[data-workspace-form="save-key"]')?.replaceWith(keyForm);
  if(rules)root.querySelector('form[data-review-rules]')?.closest('details')?.replaceWith(rules);
  if(draft){
    const form=root.querySelector('form[data-workspace-form="metadata"]');
    if(form&&form.dataset.key===draft.dataset.key&&form.dataset.revision===draft.dataset.revision){
      form.closest('details').open=true;
      for(const field of draft.querySelectorAll('input,textarea,select')){
        const replacement=form.elements.namedItem(field.name);
        if(!replacement)continue;
        if(field.type==='checkbox')replacement.checked=field.checked;
        else replacement.value=field.value;
      }
    }
  }
  prepareDataTables(root);
  if (!selector) return;
  const replacement=root.querySelector(selector);
  if (!(replacement instanceof HTMLElement) || replacement.matches(':disabled')) return;
  replacement.focus({preventScroll:true});
  if (active instanceof HTMLInputElement && active.type==='search' &&
      replacement instanceof HTMLInputElement && active.selectionStart!=null && active.selectionEnd!=null) {
    replacement.setSelectionRange(active.selectionStart,active.selectionEnd,active.selectionDirection);
  }
}

return { renderContent };
}
