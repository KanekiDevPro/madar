import test, {after, before} from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from '../release/node_modules/playwright/index.mjs';

const origin=process.env.MADAR_PREVIEW_ORIGIN||'http://127.0.0.1:18744';
const base={id:'71',providerId:'dc_one',provider:'do',providerName:'DigitalOcean One',name:'bulk-live-one',region:'fra1',regionName:'Frankfurt',ip:'192.0.2.1',status:'active',rawState:'active',vcpu:1,ram:'1',price:null,trafficUsedGB:0,distro:'Ubuntu'};
const inventory={ok:true,servers:[base,{...base,id:'72',name:'bulk-live-two'},{...base,id:'73',provider:'linode',providerId:'dc_two',providerName:'Linode Two',name:'bulk-hidden'},{...base,id:'74',name:'bulk-off',status:'off',rawState:'off'}],providers:[{id:'dc_one',name:'DigitalOcean One',type:'do'},{id:'dc_two',name:'Linode Two',type:'linode'}],operationWarnings:[]};
let browser;
before(async()=>{browser=await chromium.launch(process.env.MADAR_CHROMIUM_PATH?{executablePath:process.env.MADAR_CHROMIUM_PATH,headless:true}:{channel:process.env.BROWSER_CHANNEL===''?undefined:process.env.BROWSER_CHANNEL||'msedge',headless:true});});
after(async()=>{await browser?.close();});

async function setup(t, viewer=false){
  const page=await browser.newPage({viewport:{width:1440,height:960}});
  t.after(()=>page.close());
  let snapshot=inventory;
  await page.route('**/api/servers',route=>route.fulfill({json:snapshot}));
  await page.goto(origin);
  await page.locator('#page-content [data-action="login"]').click();
  await page.locator('#auth-mode').selectOption('static');
  await page.locator('#auth-input').fill(viewer?'local-viewer':'local-admin');
  await page.locator('#auth-form button[type="submit"]').click();
  await page.locator('.server-name').first().waitFor();
  await page.locator('#desktop-nav [data-page="servers"]').click();
  return {page,setInventory(data){snapshot=data;}};
}

const selectAll=page=>page.locator('[data-select="all"]');
const run=page=>page.locator('#bulk-dialog [data-action="bulk-run"]');
const action=(page,verb='shutdown')=>page.locator(`[data-action="bulk-start"][data-verb="${verb}"]`);
const confirmed=page=>page.locator('#bulk-dialog [data-bulk-target] > bdi').allTextContents();
const select=(page,name)=>page.getByRole('checkbox',{name:`انتخاب ${name}`,exact:true});
const filter=(page,provider)=>page.locator(`[data-filter="${provider}"]`);
const refreshDone=page=>page.waitForFunction(()=>!document.getElementById('refresh-button').disabled);

test('cards and table share per-server selection, a mixed select-all, and bulk access',async t=>{
  const {page}=await setup(t);
  assert.equal(await page.getByRole('button',{name:'نمای کارت',exact:true}).getAttribute('aria-pressed'),'true');
  assert.equal(await page.locator('#desktop-nav').evaluate(nav=>nav.closest('header')?.classList.contains('topbar')),true);
  const columns=()=>page.locator('.cards-grid').evaluate(node=>getComputedStyle(node).gridTemplateColumns.split(' ').length);
  assert.equal(await columns(),3);
  await page.setViewportSize({width:820,height:900});
  assert.equal(await columns(),2);
  await page.setViewportSize({width:390,height:844});
  assert.equal(await columns(),1);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
  await page.setViewportSize({width:1440,height:960});
  const search=page.getByRole('searchbox',{name:'جست‌وجوی فهرست سرورها'});
  await search.fill('bulk-live');
  assert.equal(await page.locator('.server-card-item').count(),2);
  await search.and(page.locator(':focus')).waitFor({timeout:5000});
  await search.fill('');
  // A background refresh may replace the field before composition starts.
  // Start the IME and capture its actual target in the same browser task.
  const composingInput=await page.evaluateHandle(()=>{
    const node=document.activeElement;
    if(!(node instanceof HTMLInputElement) || node.id!=='fleet-search')throw new Error('Fleet search lost focus before composition');
    node.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));
    node.value='bulk-live';
    node.dispatchEvent(new InputEvent('input',{bubbles:true,isComposing:true}));
    return node;
  });
  await page.locator('#refresh-button').evaluate(button=>button.click());
  await refreshDone(page);
  assert.equal(await composingInput.evaluate(node=>node.isConnected&&document.activeElement===node),true);
  assert.equal(await page.locator('.server-card-item').count(),4,'wait for composition to finish before filtering');
  await composingInput.evaluate(node=>node.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'bulk-live'})));
  await composingInput.dispose();
  assert.equal(await page.locator('.server-card-item').count(),2);
  await search.fill('');
  await select(page,'bulk-live-one').check();
  await page.locator('[data-action="view"][data-view="table"]').click();
  assert.equal(await select(page,'bulk-live-one').count(),1,'the selected card has a checkbox');
  assert.equal(await select(page,'bulk-live-one').isChecked(),true);
  assert.equal(await selectAll(page).evaluate(node=>node.indeterminate),true);
  await page.locator('[data-action="view"][data-view="cards"]').click();
  await selectAll(page).check();
  assert.equal(await select(page,'bulk-hidden').isChecked(),true);
  assert.equal(await page.locator('#detail-dialog').evaluate(node=>node.open),false);
  await page.locator('.server-card').first().click();
  assert.equal(await page.locator('#detail-dialog').evaluate(node=>node.open),true);
  await page.keyboard.press('Escape');
  await page.locator('[data-action="view"][data-view="table"]').click();
  assert.equal(await selectAll(page).isChecked(),true);
  await selectAll(page).uncheck();
  assert.equal(await page.locator('tbody input:checked').count(),0);
});

test('filter changes exclude hidden selections by default and an explicit opt-in shows exact targets',async t=>{
  const {page}=await setup(t);
  await selectAll(page).check();
  await filter(page,'do').click();
  await action(page).click();
  assert.equal(await page.locator('#bulk-dialog .bulk-list').first().locator('li').count(),2,'hidden selection must not enter the confirmation by default');
  assert.deepEqual(await confirmed(page),['bulk-live-one','bulk-live-two']);
  assert.match(await page.locator('#bulk-dialog [data-bulk-ineligible]').innerText(),/bulk-off/);
  await page.keyboard.press('Escape');
  await page.locator('[data-bulk-include-hidden]').check();
  await action(page).click();
  assert.deepEqual(await confirmed(page),['bulk-live-one','bulk-live-two','bulk-hidden']);
  await page.keyboard.press('Escape');
  await filter(page,'linode').click();
  assert.equal(await page.locator('[data-bulk-include-hidden]').isChecked(),false,'the opt-in scope resets for a different filter');
});

test('a filter change leaves an open confirmation bound to the same exact targets',async t=>{
  const {page}=await setup(t);
  await selectAll(page).check();
  await filter(page,'do').click();
  const sent=[];
  await page.route('**/api/action',route=>{
    sent.push(route.request().postDataJSON().serverId);
    return route.fulfill({status:202,json:{ok:true,operationState:'accepted',operationId:route.request().headers()['idempotency-key']}});
  });
  await action(page).click();
  await filter(page,'linode').evaluate(node=>node.click());
  await run(page).click();
  await refreshDone(page);
  assert.deepEqual(sent,['71','72']);
});

test('inventory changes require a fresh confirmation before any request is submitted',async t=>{
  const {page,setInventory}=await setup(t);
  await filter(page,'do').click();
  await selectAll(page).check();
  let requests=0;
  await page.route('**/api/action',route=>{
    requests++;
    return route.fulfill({status:202,json:{ok:true,operationState:'accepted',operationId:route.request().headers()['idempotency-key']}});
  });
  await action(page).click();
  setInventory({...inventory,servers:inventory.servers.map(s=>s.id==='72'?{...s,status:'off',rawState:'off'}:s)});
  await page.locator('#refresh-button').evaluate(node=>node.click());
  await refreshDone(page);
  await run(page).click();
  await page.waitForFunction(()=>document.querySelector('#bulk-error').textContent.includes('bulk-live-two'));
  assert.equal(requests,0);
  assert.equal(await page.locator('#bulk-dialog').evaluate(node=>node.open),true);
  assert.equal(await run(page).isDisabled(),true);
  assert.deepEqual(await confirmed(page),['bulk-live-one','bulk-live-two']);
  assert.match(await page.locator('#bulk-error').innerText(),/bulk-live-two/);
});

test('only a proven rejection releases its local lock and a later ambiguous failure halts dispatch',async t=>{
  const {page,setInventory}=await setup(t);
  setInventory({...inventory,servers:[...inventory.servers,{...base,id:'75',name:'bulk-unsent'}]});
  await page.locator('#refresh-button').click();
  await refreshDone(page);
  await filter(page,'do').click();
  await selectAll(page).check();
  const sent=[];
  await page.route('**/api/action',route=>{
    const id=route.request().postDataJSON().serverId;
    const key=route.request().headers()['idempotency-key'];
    sent.push(id);
    return route.fulfill({status:400,json:id==='71'?{error:true,operationId:key,operationState:'failed',safeToRetry:true}:{error:true,operationId:key,operationState:'failed'}});
  });
  await action(page).click();
  await run(page).click();
  await refreshDone(page);
  assert.deepEqual(sent,['71','72']);
  assert.equal(await action(page).isDisabled(),false);
  assert.match(await page.locator('#toast').innerText(),/0 درخواست پذیرفته شد · 1 ردشده · 1 نامعلوم · 1 ارسال‌نشده/);
  await action(page).click();
  assert.deepEqual(await confirmed(page),['bulk-live-one','bulk-unsent'],'the settled rejection and the unsubmitted server remain eligible');
  assert.match(await page.locator('#bulk-dialog [data-bulk-ineligible]').allTextContents().then(values=>values.join(' ')),/bulk-live-two/);
});

test('viewers can select in cards without dispatching a mutation',async t=>{
  const {page}=await setup(t,true);
  await page.locator('[data-action="view"][data-view="cards"]').click();
  await selectAll(page).check();
  assert.equal(await select(page,'bulk-hidden').isChecked(),true);
  assert.equal(await action(page).isDisabled(),true);
  assert.equal(await page.locator('#bulk-dialog').evaluate(node=>node.open),false);
});

test('a success reply for a different operation stops the remaining bulk destinations',async t=>{
  const {page}=await setup(t);
  await filter(page,'do').click();
  await selectAll(page).check();
  const sent=[];
  await page.route('**/api/action',route=>{
    sent.push(route.request().postDataJSON().serverId);
    return route.fulfill({status:202,json:{ok:true,operationState:'accepted',operationId:'other-operation'}});
  });
  await action(page).click();
  await run(page).click();
  await refreshDone(page);
  assert.deepEqual(sent,['71']);
  await page.getByText(/نتیجه نامعلوم/).first().waitFor();
  assert.match(await page.locator('#toast').innerText(),/0 درخواست پذیرفته شد · 0 ردشده · 1 نامعلوم · 1 ارسال‌نشده/);
});
