import {chromium} from '../release/node_modules/playwright/index.mjs';
import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
const dir=path.dirname(fileURLToPath(import.meta.url)),origin=process.env.MADAR_PREVIEW_ORIGIN||'http://127.0.0.1:18744';
const browser=await chromium.launch(process.env.MADAR_CHROMIUM_PATH?{executablePath:process.env.MADAR_CHROMIUM_PATH,headless:true}:{channel:process.env.BROWSER_CHANNEL===''?undefined:process.env.BROWSER_CHANNEL||'msedge',headless:true});
const context=await browser.newContext({viewport:{width:1440,height:1000},acceptDownloads:true});
const page=await context.newPage(),checks=[],errors=[],posts=[],requests=[],consoleErrors=[];
let expectPreferenceConflict=false;
page.on('pageerror',e=>errors.push(e.message));
page.on('console',m=>{
  if(m.type()!=='error')return;
  if(expectPreferenceConflict&&m.location().url===origin+'/api/prefs/save'&&
    /responded with a status of 409/.test(m.text())){
    expectPreferenceConflict=false;
    return;
  }
  consoleErrors.push(m.text());
});
page.on('request',r=>{requests.push(r.url());if(r.method()==='POST'&&r.url().includes('/api/'))posts.push({url:r.url(),body:r.postDataJSON(),headers:r.headers()});});
const check=async(name,fn)=>{await fn();checks.push({name,passed:true});console.log('PASS '+name);};
const retiredCommandControls='.palette-trigger, #palette-dialog, [data-action="palette"], [aria-keyshortcuts~="Control+K"], [aria-keyshortcuts~="Meta+K"]';
async function assertCommandRemoved(){
  assert.equal(await page.locator(retiredCommandControls).count(),0);
  const keyboard=await page.locator('#page-title').evaluate(heading=>['ctrlKey','metaKey'].map(modifier=>
    heading.dispatchEvent(new KeyboardEvent('keydown',{key:'k',[modifier]:true,bubbles:true,cancelable:true}))));
  assert.deepEqual(keyboard,[true,true],'the panel no longer intercepts the browser’s command shortcuts');
  assert.equal(await page.locator('dialog[open]').count(),0);
}
async function checkReviewSelects(){
  const selects=page.locator('select[data-review-filter]');
  await selects.first().waitFor();
  // A receipt response can replace both controls before a locator's handles
  // are measured. Query and inspect the current controls in one DOM task.
  const boxes=await page.evaluate(()=>[...document.querySelectorAll('select[data-review-filter]')].map(node=>{
    const wrap=node.parentElement;
    const arrow=getComputedStyle(wrap,'::after'),field=getComputedStyle(node),rect=node.getBoundingClientRect();
    return {rtl:field.direction,appearance:field.appearance,inset:arrow.left,decoration:arrow.pointerEvents,
      padded:parseFloat(field.paddingLeft)>parseFloat(arrow.left)+parseFloat(arrow.width),
      fits:rect.left>=0&&rect.right<=innerWidth&&rect.height>=44};
  }));
  assert.equal(boxes.length,2);
  for(const box of boxes)assert.deepEqual(box,{rtl:'rtl',appearance:'none',inset:'16px',decoration:'none',padded:true,fits:true});
}
const nav=async pageName=>{await page.locator(`#desktop-nav [data-page="${pageName}"]`).click();};
const authenticate=async(password='local-admin')=>{await page.locator('#page-content').getByRole('button',{name:'ورود به پنل',exact:true}).click();await page.locator('#auth-mode').selectOption('static');await page.locator('#auth-input').fill(password);await page.locator('#auth-form button[type="submit"]').click();await page.waitForFunction(()=>document.getElementById('connection-label').textContent!=='ورود');};
const login=async(password)=>{await authenticate(password);await page.locator('.server-name, .server-card').first().waitFor();};
const reload=async()=>{await page.unrouteAll();await page.goto(origin,{waitUntil:'networkidle'});};
function csvRecords(content){const rows=[];let row=[],field='',quoted=false;const source=content.replace(/^\ufeff/,'');for(let i=0;i<source.length;i++){const c=source[i];if(c==='"'){if(quoted&&source[i+1]==='"'){field+='"';i++;}else quoted=!quoted;}else if(!quoted&&c===','){row.push(field);field='';}else if(!quoted&&c==='\r'&&source[i+1]==='\n'){row.push(field);rows.push(row);row=[];field='';i++;}else field+=c;}row.push(field);rows.push(row);assert.equal(quoted,false);const header=rows.shift();assert.ok(rows.every(r=>r.length===header.length));return rows.map(r=>Object.fromEntries(header.map((key,i)=>[key,r[i]])));}
const downloadCsv=async()=>{const [download]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'CSV',exact:true}).click()]);assert.equal(download.suggestedFilename(),'madar-servers.csv');return fs.readFile(await download.path(),'utf8');};
const base={id:'42',providerId:'dc_one',provider:'do',providerName:'Account One',name:'DO-collision',region:'fra1',regionName:'Frankfurt',ip:'192.0.2.1',status:'active',rawState:'active',vcpu:1,ram:'1',price:null,trafficUsedGB:0,distro:'Ubuntu',trafficMeta:{confidence:'estimate',source:'DO monitoring'}};
const inventory={ok:true,servers:[base,{...base,providerId:'dc_two',name:'DO-second-account',ip:'192.0.2.2'},{...base,id:'43',provider:'aws',providerId:'dc_aws',providerName:'AWS fixture',name:'AWS-stopping',status:'pending',rawState:'stopping',ip:null,trafficUsedGB:null}],providers:[{id:'dc_one',name:'Account One',type:'do'},{id:'dc_two',name:'Account Two',type:'do'},{id:'dc_aws',name:'AWS fixture',type:'aws'}],partialProviders:[{providerId:'dc_two',reason:'partial-pages'}],truncated:true,operationWarnings:[]};
async function addEmptyConnections(){
  await page.route('**/api/servers',async route=>{
    const response=await route.fetch();
    const data=await response.json();
    const providers=[...data.providers,{id:'dc_aws',name:'AWS test account',type:'aws'},{id:'dc_ln',name:'Linode test account',type:'linode'}];
    await route.fulfill({response,json:{...data,providers}});
  });
  await page.locator('#refresh-button').click();
  await page.waitForFunction(()=>!document.getElementById('refresh-button').disabled);
}
try{
 await page.goto(origin,{waitUntil:'networkidle'});
 await check('The command launcher is absent and browser shortcuts are left alone',assertCommandRemoved);
 await check('Final HTML hash CSP and signed-out page has no fixture resources',async()=>{const response=await context.request.get(origin);const html=await response.text();const script=html.match(/<script>([\s\S]*?)<\/script>/)[1];const hash=createHash('sha256').update(script).digest('base64');assert.ok(response.headers()['content-security-policy'].includes(hash));assert.ok(!response.headers()['content-security-policy'].includes("script-src 'unsafe-inline'"));assert.equal(await page.locator('.server-name, .server-card').count(),0);assert.equal(requests.filter(u=>u.includes('/api/')).length,0);assert.equal(await page.locator('#new-server-button').isDisabled(),true);assert.equal(await page.locator('#new-server-button').getAttribute('aria-keyshortcuts'),null,'signed out has no create shortcut to announce');assert.equal(await page.locator('#global-search').getAttribute('aria-keyshortcuts'),null,'signed out cannot use the / shortcut');assert.equal(await page.locator('#mobile-search').getAttribute('aria-keyshortcuts'),null);});
 await check('Pending sign-in clears input, prevents duplicates and supports Escape',async()=>{
  let release;
  const gate=new Promise(resolve=>{release=resolve;});
  const hold=async route=>{await gate;await route.fulfill({json:{ok:true,authenticated:true,role:'admin'}}).catch(()=>{});};
  await page.route('**/api/auth',hold);
  try{
   await page.click('#page-content [data-action=login]');
   await page.selectOption('#auth-mode','static');
   await page.fill('#auth-input','local-viewer');
   await Promise.all([page.waitForRequest(origin+'/api/auth'),page.click('#auth-form button[type=submit]')]);
   assert.equal(await page.inputValue('#auth-input'),'');
   assert.equal(await page.locator('#auth-form button[type=submit]').isDisabled(),true);
   assert.equal(await page.locator('#auth-form').getAttribute('aria-busy'),'true');
   await page.keyboard.press('Escape');
   await page.locator('#auth-dialog').waitFor({state:'hidden'});
  }finally{release();await page.unroute('**/api/auth',hold);}
  await page.waitForLoadState('networkidle');
  assert.equal(await page.locator('#connection-label').innerText(),'ورود');
  assert.equal(await page.locator('#auth-input').count(),0);
 });
 await check('Actual local workerd auth, inventory and audit execute under CSP',async()=>{await login();assert.equal(await page.locator('#connection-label').innerText(),'نشست فعال');assert.match(await page.locator('.server-name, .server-card').innerText(),/atlas-api-fixture/);assert.deepEqual(errors,[]);});
 await check('Preferences recover a failed read, save only the edited field and require Worker confirmation',async()=>{
  await reload();
  const savedView={id:'view_first',name:'نمای قبلی',query:'',filter:'all',view:'table'};
  const stored={ok:true,prefs:{density:'comfortable',views:[savedView]},updatedAt:'2026-11-01T00:00:00.000Z'};
  let reads=0;
  await page.route('**/api/prefs',route=>++reads===1
    ?route.fulfill({status:503,json:{error:true}})
    :route.fulfill({json:stored}));
  await login();
  await nav('servers');
  const meta=page.locator('[data-prefs-meta]');
  await page.waitForFunction(()=>document.querySelector('[data-prefs-meta]')?.dataset.prefsSource);
  assert.equal(await meta.getAttribute('data-prefs-source'),'unavailable');
  assert.equal(await page.locator('[data-action="save-view"]').isDisabled(),true);
  await page.locator('[data-action="prefs-retry"]').click();
  await page.getByRole('button',{name:savedView.name,exact:true}).waitFor();
  assert.equal(reads,2);
  const writes=[];
  await page.route('**/api/prefs/save',route=>{
    const patch=route.request().postDataJSON();
    writes.push(patch);
    if(writes.length===1)return route.fulfill({json:{...stored,prefs:{density:'compact',views:[{...savedView,name:'نمای همگام'}]}}});
    if(writes.length===2)return route.fulfill({json:{ok:true}}); // no canonical preferences
    return route.fulfill({json:{...stored,prefs:{density:patch.density,views:[savedView]}}});
  });
  await page.keyboard.press('d');
  await page.getByRole('button',{name:'نمای همگام',exact:true}).waitFor();
  assert.deepEqual(writes[0],{density:'compact'});
  await page.getByRole('button',{name:'حذف نمای نمای همگام',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('[data-prefs-meta]')?.dataset.prefsSource==='unavailable');
  assert.deepEqual(writes[1],{views:'[]'});
  assert.doesNotMatch(await page.locator('#toast').innerText(),/^نما حذف شد/);
  await page.locator('[data-action="prefs-retry"]').click();
  await page.getByRole('button',{name:savedView.name,exact:true}).waitFor();
  await page.keyboard.press('d');
  await page.waitForFunction(()=>document.querySelector('[data-prefs-meta]')?.dataset.prefsSource==='worker'&&document.documentElement.dataset.density==='compact');
  assert.deepEqual(writes[2],{density:'compact'});
  await reload();await login();
 });
 await check('Desktop header keeps navigation, search and actions inside mid-width viewports',async()=>{
  for(const width of [1210,1280]){
   await page.setViewportSize({width,height:900});
   // A background inventory response can replace the menu. Select and
   // measure all current nodes together, without retaining detached handles.
   const layout=await page.evaluate(async()=>{
    await document.fonts.ready;
    const selectors=['#desktop-nav [data-page="settings"]','#global-search','#theme-button','#bell-dot'];
    const boxes=selectors.map(selector=>{
     const node=document.querySelector(selector);
     const r=(node.id==='bell-dot'?node.parentElement:node).getBoundingClientRect();
     return {selector,left:r.left,right:r.right,width:r.width};
    });
    return {scrollWidth:document.documentElement.scrollWidth,boxes};
   });
   assert.equal(layout.scrollWidth,width);
   for(const rect of layout.boxes){
    assert.ok(rect.width>0&&rect.left>=0&&rect.right<=width,JSON.stringify(rect)+' at '+width);
   }
  }
  await page.setViewportSize({width:1440,height:1000});
 });
 await check('A recorded background failure is visible in the panel and absent after a clean refresh',async()=>{await page.route('**/api/servers',route=>route.fulfill({json:{...inventory,lastError:{context:'price:inventory',message:'upstream 502 from provider',at:Date.now()}}}));await page.locator('#refresh-button').click();await page.waitForFunction(()=>document.querySelector('#page-content').textContent.includes('price:inventory'));const note=await page.locator('[data-last-error]').innerText();assert.match(note,/آخرین خطای ثبت‌شده/);assert.match(note,/price:inventory/);assert.match(note,/upstream 502 from provider/);await page.unroute('**/api/servers');await page.locator('#refresh-button').click();await page.waitForFunction(()=>!document.getElementById('refresh-button').disabled);assert.equal(await page.locator('[data-last-error]').count(),0,'a clean response must not keep showing an old failure');});
 await check('Lazy billing uses actual local API accounts without fabricated historic chart',async()=>{assert.equal(requests.filter(u=>u.includes('/api/billing')).length,0);await nav('billing');await page.waitForFunction(()=>document.querySelector('#page-content').textContent.includes('12.34'));assert.match(await page.locator('#page-content').innerText(),/20\.00/);await nav('overview');assert.match(await page.locator('#page-content').innerText(),/پوشش زمانی و تاریخچهٔ خروجی مشاهده‌شدهٔ حساب‌ها/);assert.equal(await page.locator('.chart-svg').count(),0);await page.screenshot({path:path.join(dir,'connected-desktop.png'),fullPage:true});});
 await check('Different account currencies or periods never produce a combined total',async()=>{await page.route('**/api/billing',route=>route.fulfill({json:{ok:true,billing:{aggregate:{value:20,currency:'USD',comparablePeriods:true},accounts:[{providerId:'one',providerName:'USD account',provider:'do',mtdUsage:10,currency:'USD',periodKind:'calendar-month',periodStart:'2026-10-01'},{providerId:'two',providerName:'EUR account',provider:'linode',mtdUsage:10,currency:'EUR',periodKind:'calendar-month',periodStart:'2026-10-01'}]}}}));await nav('billing');await page.getByRole('button',{name:'دریافت مالی',exact:true}).click();await page.waitForFunction(()=>document.querySelector('#page-content').textContent.includes('EUR account'));assert.match(await page.locator('.table-footer').innerText(),/جمع قابل‌مقایسه: —/);await page.unroute('**/api/billing');await nav('overview');});
 await check('DO sampled traffic includes numeric temporal coverage and explicit unavailable cause',async()=>{await nav('servers');await page.getByRole('button',{name:'نمای جدول',exact:true}).click();await page.locator('.server-name, .server-card').first().click();await page.getByRole('button',{name:'شبکه و مصرف',exact:true}).click();assert.match(await page.locator('#detail-dialog').innerText(),/پوشش زمانی/);assert.match(await page.locator('#detail-dialog').innerText(),/فقط بخشی از بازه/);assert.match(await page.locator('#detail-dialog').innerText(),/1,200/);await page.keyboard.press('Escape');const r=await context.request.get(origin+'/api/servers',{headers:{'X-Auth-Key':'local-admin'}});const data=await r.json();assert.equal(data.servers[0].trafficMeta.inputUnit,'Mbps');assert.equal(data.servers[0].trafficMeta.coverage.coveredSeconds,1200);await page.route('**/api/servers',route=>route.fulfill({json:{...data,servers:[{...data.servers[0],trafficUsedGB:null,trafficMeta:{...data.servers[0].trafficMeta,status:'error',reason:'permission-denied',reasonMessage:'دسترسی Monitoring رد شد (403)؛ مجوز monitoring:read را بررسی کنید.'}}]}}));await page.locator('#refresh-button').click();await page.waitForFunction(()=>document.querySelector('#page-content').textContent.includes('monitoring:read'));assert.match(await page.locator('#page-content').innerText(),/monitoring:read/);await page.unroute('**/api/servers');await page.locator('#refresh-button').click();await page.waitForFunction(()=>!document.getElementById('refresh-button').disabled);await nav('overview');});
 await check('Actual workerd snapshot produces low-coverage badge and auditable CSV download',async()=>{
  await nav('alerts');assert.equal(await page.locator('[data-coverage-panel] [data-coverage-alert="low-coverage"]').count(),1);assert.match(await page.locator('[data-coverage-panel]').innerText(),/90%/);assert.match(await page.locator('[data-coverage-panel]').innerText(),/نه افت نسبت به گذشته/);assert.equal(await page.locator('#bell-dot').isHidden(),false);
  await nav('servers');const before=requests.length,content=await downloadCsv();assert.equal(requests.length,before);const [row]=csvRecords(content);assert.equal(row.traffic_input_unit,'Mbps');assert.equal(row.traffic_output_unit,'GiB');assert.equal(row.traffic_gib,'0.42');assert.equal(row.traffic_covered_seconds,'1200');assert.equal(row.traffic_valid_sample_count,'3');assert.equal(row.traffic_status,'partial');assert.equal(row.traffic_reason,'partial-coverage');assert.equal(row.traffic_coverage_alert,'low-coverage');assert.equal(row.traffic_alert_basis,'since-creation-in-month');assert.equal(row.traffic_creation_status,'known');assert.match(row.traffic_assumptions,/no extrapolation/);assert.ok(Date.parse(row.traffic_period_end_utc)>Date.parse(row.traffic_period_start_utc));assert.ok(Number.isFinite(Date.parse(row.exported_at_utc)));assert.ok(!content.includes('local-fixture-token'));await fs.writeFile(path.join(dir,'traffic-audit-sample.csv'),content);await nav('alerts');await page.screenshot({path:path.join(dir,'traffic-alerts-desktop.png'),fullPage:true});
 });
 await check('Quality alerts handle threshold, missing metadata and recovery per account without locking operations',async()=>{
  const meta={inputUnit:'Mbps',status:'partial',source:'DO monitoring',confidence:'sampled-estimate',period:'calendar-month',periodStart:'2026-10-01T00:00:00.000Z',periodEnd:'2026-10-13T00:00:00.000Z',coverage:{requestedSeconds:1000,coveredSeconds:899.99,missingSeconds:100.01,percent:90,validSampleCount:3},reason:'partial-coverage',reasonMessage:'<img src=x onerror="window.__qualityXss=true">'};
  let snapshot={...inventory,partialProviders:[],truncated:false,servers:[{...base,name:'below-threshold',trafficUsedGB:0,trafficMeta:meta},{...base,providerId:'dc_two',name:'at-threshold',trafficUsedGB:0,trafficMeta:{...meta,coverage:{...meta.coverage,coveredSeconds:900,percent:90}}},{...base,id:'43',name:'no-data',trafficUsedGB:null,trafficMeta:{...meta,status:'error',reason:'permission-denied',reasonMessage:'دسترسی Monitoring رد شد (403)',upstreamStatus:403}},{...base,id:'44',name:'unknown-coverage',trafficUsedGB:0,trafficMeta:null},{...base,id:'45',provider:'linode',name:'non-do',trafficUsedGB:null}]};
  await page.route('**/api/servers',route=>route.fulfill({json:snapshot}));await page.locator('#refresh-button').click();await page.waitForFunction(()=>!document.getElementById('refresh-button').disabled);await nav('alerts');assert.equal(await page.locator('[data-coverage-panel] .alert-item').count(),3);assert.equal(await page.locator('[data-coverage-panel] [data-coverage-alert="low-coverage"]').count(),1);assert.equal(await page.locator('[data-coverage-panel] [data-coverage-alert="traffic-unavailable"]').count(),1);assert.equal(await page.locator('[data-coverage-panel] [data-coverage-alert="coverage-unknown"]').count(),1);assert.equal(await page.locator('[data-coverage-panel] img').count(),0);assert.equal(await page.evaluate(()=>window.__qualityXss),undefined);assert.ok(!(await page.locator('[data-coverage-panel]').innerText()).includes('at-threshold'));
  await page.locator('[data-coverage-panel] .alert-item').first().getByRole('button',{name:'جزئیات سرور'}).click();assert.equal(await page.locator('#detail-title').innerText(),'below-threshold');assert.equal(await page.locator('#detail-dialog [data-verb="shutdown"]').isDisabled(),false);await page.keyboard.press('Escape');
  snapshot={...snapshot,servers:snapshot.servers.filter(s=>s.provider==='do').map(s=>({...s,trafficUsedGB:0,trafficMeta:{...meta,status:'ok',reason:null,reasonMessage:null,coverage:{requestedSeconds:1000,coveredSeconds:1000,percent:100}}}))};await page.locator('#refresh-button').click();await page.waitForFunction(()=>!document.getElementById('refresh-button').disabled);assert.equal(await page.locator('[data-coverage-panel] .alert-item').count(),0);assert.equal(await page.locator('#bell-dot').isHidden(),true);assert.equal(await page.locator('#desktop-nav [data-page="alerts"] .count').count(),0);
  await page.unroute('**/api/servers');await page.locator('#refresh-button').click();await page.waitForFunction(()=>!document.getElementById('refresh-button').disabled);await nav('overview');
 });
 await check('Downloaded CSV preserves account identity, null/zero, reason and filter with hostile fields escaped',async()=>{
  const meta={inputUnit:'Mbps',status:'partial',confidence:'sampled-estimate',source:'DO monitoring',period:'calendar-month',periodStart:'2026-10-01T00:00:00.000Z',periodEnd:'2026-10-13T00:00:00.000Z',reason:'partial-coverage',reasonMessage:'فقط بخشی, از "بازه"\nپوشش دارد',coverage:{requestedSeconds:1000,coveredSeconds:800,missingSeconds:200,percent:80,validSampleCount:3}};
  await page.route('**/api/servers',route=>route.fulfill({json:{...inventory,servers:[{...base,name:'=HYPERLINK("evil")',trafficUsedGB:0,trafficMeta:meta},{...base,providerId:'dc_two',name:'missing',trafficUsedGB:null,trafficMeta:{...meta,status:'error',reason:'permission-denied',reasonMessage:'@hostile',upstreamStatus:403}},{...base,id:'43',provider:'aws',providerId:'dc_aws',name:'aws',trafficUsedGB:null,trafficMeta:null}]}}));await page.locator('#refresh-button').click();await page.waitForFunction(()=>!document.getElementById('refresh-button').disabled);await nav('servers');const rows=csvRecords(await downloadCsv());assert.equal(rows.length,3);assert.equal(rows[0].name,"'=HYPERLINK(\"evil\")");assert.equal(rows[0].traffic_gib,'0');assert.equal(rows[1].traffic_gib,'');assert.equal(rows[0].serverId,rows[1].serverId);assert.notEqual(rows[0].providerId,rows[1].providerId);assert.equal(rows[0].traffic_coverage_percent,'80');assert.equal(rows[0].traffic_reason_message,meta.reasonMessage);assert.equal(rows[1].traffic_reason_message,"'@hostile");assert.equal(rows[1].traffic_reason,'permission-denied');assert.equal(rows[1].traffic_upstream_status,'403');assert.equal(rows[2].traffic_input_unit,'');assert.equal(rows[2].traffic_coverage_alert,'');await page.locator('[data-filter="do"]').click();assert.equal(csvRecords(await downloadCsv()).length,2);await page.locator('[data-filter="all"]').click();await page.unroute('**/api/servers');await page.locator('#refresh-button').click();await page.waitForFunction(()=>!document.getElementById('refresh-button').disabled);await nav('overview');
 });
 await check('New droplet gets separate month and lifetime coverage with no false alert; gaps and invalid dates remain visible',async()=>{
  const start='2026-10-01T00:00:00.000Z',created='2026-10-13T00:00:00.000Z',end='2026-10-13T00:20:00.000Z',monthly={requestedSeconds:1038000,coveredSeconds:1200,missingSeconds:1036800,percent:0.12,validSampleCount:3};
  const creation={status:'known',reason:null,createdAt:created,periodStart:created,periodEnd:end,coverage:{requestedSeconds:1200,coveredSeconds:1200,missingSeconds:0,percent:100}};
  const meta={inputUnit:'Mbps',status:'partial',source:'DO monitoring',confidence:'sampled-estimate',period:'calendar-month',periodStart:start,periodEnd:end,coverage:monthly,creationCoverage:creation,reason:'partial-coverage',reasonMessage:'فقط بخشی از ماه پوشش دارد'};
  let snapshot={...inventory,partialProviders:[],truncated:false,servers:[{...base,name:'young-full',createdAt:created,trafficUsedGB:0,trafficMeta:meta}]};
  await page.route('**/api/servers',route=>route.fulfill({json:snapshot}));await page.locator('#refresh-button').click();await page.waitForFunction(()=>!document.getElementById('refresh-button').disabled);await nav('servers');await page.getByRole('button',{name:'نمای جدول',exact:true}).click();assert.match(await page.locator('#page-content').innerText(),/پوشش زمانی از آغاز ماه/);assert.match(await page.locator('#page-content').innerText(),/پوشش پس از ایجاد در ماه: 100%/);assert.equal(await page.locator('[data-coverage-alert]').count(),0);const [r]=csvRecords(await downloadCsv());assert.equal(Object.keys(r).length,53);assert.equal(r.traffic_coverage_percent,'0.12');assert.equal(r.traffic_creation_coverage_percent,'100');assert.equal(r.traffic_created_at_utc,created);assert.equal(r.traffic_creation_period_start_utc,created);assert.equal(r.traffic_alert_basis,'since-creation-in-month');assert.equal(r.traffic_coverage_alert,'');await fs.writeFile(path.join(dir,'traffic-creation-audit-sample.csv'),await downloadCsv());
  await page.locator('.server-name, .server-card').click();await page.getByRole('button',{name:'شبکه و مصرف',exact:true}).click();assert.match(await page.locator('#detail-dialog').innerText(),/پوشش زمانی از آغاز ماه/);assert.match(await page.locator('#detail-dialog').innerText(),/پوشش پس از ایجاد در ماه/);assert.match(await page.locator('#detail-dialog').innerText(),/100%/);await page.screenshot({path:path.join(dir,'traffic-creation-coverage.png'),fullPage:true});await page.keyboard.press('Escape');await nav('alerts');assert.equal(await page.locator('[data-coverage-panel] .alert-item').count(),0);assert.equal(await page.locator('#bell-dot').isHidden(),true);
  snapshot={...snapshot,servers:[{...snapshot.servers[0],name:'young-gap',trafficMeta:{...meta,creationCoverage:{...creation,coverage:{...creation.coverage,coveredSeconds:600,missingSeconds:600,percent:50}}}}]};await page.locator('#refresh-button').click();await page.waitForFunction(()=>!document.getElementById('refresh-button').disabled);assert.equal(await page.locator('[data-coverage-panel] [data-coverage-alert="low-coverage"]').count(),1);assert.match(await page.locator('[data-coverage-panel]').innerText(),/50%/);assert.match(await page.locator('[data-coverage-panel]').innerText(),/پس از ایجاد در ماه جاری/);
  for(const [status,reason]of [['invalid','creation-time-invalid'],['future','creation-time-future'],['unknown','creation-time-missing']]){snapshot={...snapshot,servers:[{...snapshot.servers[0],trafficMeta:{...meta,creationCoverage:{status,reason,coverage:null}}}]};await page.locator('#refresh-button').click();await page.waitForFunction(()=>!document.getElementById('refresh-button').disabled);assert.match(await page.locator('[data-coverage-panel]').innerText(),/ماهانه \(جایگزین\)/);assert.match(await page.locator('[data-coverage-panel]').innerText(),/پوشش پس از ایجاد در ماه: نامعلوم/);assert.equal(await page.locator('[data-coverage-panel] .alert-item').count(),1);}
  await nav('traffic');assert.match(await page.locator('#page-content').innerText(),/پوشش پس از ایجاد در ماه/);await page.unroute('**/api/servers');await page.locator('#refresh-button').click();await page.waitForFunction(()=>!document.getElementById('refresh-button').disabled);await nav('overview');
 });
 await check('No browser storage, no token query strings or foreign requests',async()=>{assert.equal(await page.evaluate(()=>localStorage.length+sessionStorage.length),0);assert.ok(requests.every(u=>new URL(u).origin===origin));assert.ok(requests.every(u=>!/[?&](key|token|session)=/.test(u)));});
 await check('Viewer cannot invoke mutation and backend also denies direct request',async()=>{await reload();await login('local-viewer');assert.equal(await page.locator('#new-server-button').isDisabled(),true);assert.equal(await page.locator('#new-server-button').getAttribute('aria-keyshortcuts'),null,'viewers cannot use N, so it must not be announced');assert.equal(await page.locator('#refresh-button').getAttribute('aria-keyshortcuts'),'R');await page.keyboard.press('n');assert.equal(await page.locator('#create-dialog').evaluate(node=>node.open),false,'the role gate must reject N for a viewer');await page.locator('.server-name, .server-card').click();assert.equal(await page.locator('#detail-dialog [data-verb="shutdown"]').isDisabled(),true);await page.keyboard.press('Escape');await nav('servers');const [csv]=csvRecords(await downloadCsv());assert.equal(csv.traffic_coverage_alert,'low-coverage');const response=await context.request.post(origin+'/api/action',{headers:{'X-Auth-Key':'local-viewer',Origin:origin},data:{providerId:'dc_local',serverId:'42',action:'shutdown'}});assert.equal(response.status(),403);const foreign=await context.request.post(origin+'/api/action',{headers:{'X-Auth-Key':'local-admin',Origin:'https://foreign.invalid'},data:{providerId:'dc_local',serverId:'42',action:'shutdown'}});assert.equal(foreign.status(),403);});
 await reload();await page.route('**/api/servers',route=>route.fulfill({json:inventory}));await login();await nav('servers');
 await check('Composite account/server IDs select exact resource; transitional states disabled',async()=>{await page.locator('.server-name, .server-card').nth(1).click();assert.equal(await page.locator('#detail-title').innerText(),'DO-second-account');assert.match(await page.locator('#detail-dialog').innerText(),/dc_two/);await page.keyboard.press('Escape');await page.locator('.server-name, .server-card').nth(2).click();assert.match(await page.locator('#detail-dialog').innerText(),/stopping/);assert.equal(await page.locator('#detail-dialog [data-verb="shutdown"]').isDisabled(),true);await page.keyboard.press('Escape');});
 await check('Null price not zero; measured zero traffic displayed; partial inventory visible',async()=>{await page.getByRole('button',{name:'نمای جدول',exact:true}).click();const rows=await page.locator('.server-table tbody tr').allTextContents();assert.match(rows[0],/0 GiB/);assert.ok(!rows[0].includes('0.00 USD'));assert.match(await page.locator('#page-content').innerText(),/فهرست ناقص/);});
 await check('Mutation cancellation sends nothing; accepted uses exact account and idempotency once',async()=>{let actionCalls=0;await page.route('**/api/action',route=>{actionCalls++;return route.fulfill({status:202,json:{ok:true,operationState:'accepted',operationId:route.request().headers()['idempotency-key']}});});const before=posts.filter(p=>p.url.endsWith('/api/action')).length;await page.locator('.server-name, .server-card').nth(1).click();await page.getByRole('button',{name:'خاموش‌کردن',exact:true}).click();await page.getByRole('button',{name:'انصراف',exact:true}).click();assert.equal(posts.filter(p=>p.url.endsWith('/api/action')).length,before);await page.getByRole('button',{name:'خاموش‌کردن',exact:true}).click();await page.getByRole('button',{name:'تأیید و ارسال یک‌باره'}).click();await page.waitForFunction(()=>document.getElementById('toast').textContent.includes('پذیرفته'));assert.equal(actionCalls,1);const post=posts.at(-1);assert.equal(post.body.providerId,'dc_two');assert.equal(post.body.serverId,'42');assert.match(post.headers['idempotency-key'],/^[A-Za-z0-9_-]{8,64}$/);assert.match(await page.locator('#detail-dialog').innerText(),/active/);assert.equal(await page.locator('#detail-dialog [data-verb="shutdown"]').isDisabled(),true);await page.keyboard.press('Escape');await nav('operations');assert.match(await page.locator('#page-content').innerText(),/تکمیل تأیید نشده/);});
 await check('Unknown network outcome blocks retry, creates unknown receipt and never removes resource',async()=>{await nav('servers');await page.unroute('**/api/action');let count=0;await page.route('**/api/action',route=>{count++;return route.fulfill({status:400,json:{error:true,unknown:true,operationState:'unknown'}});});await page.locator('.server-name, .server-card').first().click();await page.getByRole('button',{name:'حذف سرور',exact:true}).click();await page.locator('#confirm-name').fill('wrong');await page.getByRole('button',{name:'تأیید و ارسال یک‌باره'}).click();assert.equal(count,0);await page.locator('#confirm-name').fill('DO-collision');await page.getByRole('button',{name:'تأیید و ارسال یک‌باره'}).click();await page.waitForFunction(()=>document.getElementById('toast').textContent.includes('نتیجهٔ عملیات نامعلوم'));assert.equal(count,1);assert.equal(await page.locator('#detail-dialog [data-verb="destroy"]').isDisabled(),true);await page.keyboard.press('Escape');assert.equal(await page.locator('.server-name, .server-card').count(),3);await nav('operations');assert.match(await page.locator('#page-content').innerText(),/نامعلوم/);});
 await reload();const hostile='<img src=x onerror="window.__xss=true">';await page.route('**/api/servers',route=>route.fulfill({json:{...inventory,servers:[{...base,name:hostile}],operationWarnings:[{providerId:'dc_one',serverId:'42',id:'warn',state:'unknown',warning:hostile}]}}));await page.route('**/api/audit',route=>route.fulfill({json:{ok:true,audit:[{a:hostile,id:hostile,p:hostile,to:hostile,t:hostile}]}}));await login();
 await check('Hostile API fields escaped and persistent warning cannot be dismissed via fake ack',async()=>{assert.equal(await page.locator('#page-content img').count(),0);await nav('alerts');assert.ok((await page.locator('#page-content').innerText()).includes(hostile));assert.equal(await page.locator('#page-content img').count(),0);assert.equal(await page.locator('[data-action="ack"]').count(),0);await nav('operations');assert.equal(await page.locator('#page-content img').count(),0);await nav('servers');assert.ok((await page.locator('#page-content').innerText()).includes('<img src=x'),'hostile server name must render as text, never markup');assert.equal(await page.locator('#page-content img').count(),0);assert.equal(await page.evaluate(()=>window.__xss),undefined);});
 await check('CSV neutralizes formula names and contains composite identifiers',async()=>{await page.unroute('**/api/servers');await page.route('**/api/servers',route=>route.fulfill({json:{...inventory,servers:[{...base,name:'=HYPERLINK("evil")'}],operationWarnings:[]}}));await page.locator('#refresh-button').click();await nav('servers');const [download]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'CSV',exact:true}).click()]);const content=await fs.readFile(await download.path(),'utf8');assert.match(content,/'=HYPERLINK/);assert.match(content,/dc_one/);});
 await reload();await login();
 await check('Scoped catalog, region-aware creation, secret not retained, no fake AWS creation',async()=>{let created=0;await page.route('**/api/create-server',route=>{created++;return route.fulfill({status:202,json:{ok:true,operationState:'accepted',operationId:route.request().headers()['idempotency-key'],count:1,requested:1,partial:false,servers:[{id:'99'}],notification:{delivered:false}}});});await page.getByRole('button',{name:'سرور جدید',exact:true}).click();await page.locator('#create-provider').selectOption('dc_local');await page.locator('#create-ssh-key').waitFor();assert.ok(requests.some(u=>u.includes('/api/catalog?providerId=dc_local')));await page.locator('#create-name').fill('new-fixture');assert.equal(await page.locator('#create-password').count(),0);await page.locator('[name="confirm"]').check();await page.getByRole('button',{name:'ارسال ساخت یک‌باره'}).click();await page.waitForFunction(()=>document.getElementById('toast').textContent.includes('نتیجهٔ ساخت'));assert.equal(created,1);const post=posts.at(-1);assert.equal(post.body.providerId,'dc_local');assert.equal(post.body.providerType,'do');assert.equal(post.body.count,1);assert.equal(Object.hasOwn(post.body,'password'),false);assert.match(post.headers['idempotency-key'],/^[A-Za-z0-9_-]{8,64}$/);assert.equal(await page.locator('#create-password').count(),0);assert.ok(!(await page.locator('body').innerText()).includes('FixturePass123456'));});
 await check('401 clears private views and returns to signed-out state',async()=>{await page.route('**/api/servers',route=>route.fulfill({status:401,json:{error:true}}));await page.locator('#refresh-button').click();await page.locator('#page-content').getByRole('button',{name:'ورود به پنل',exact:true}).waitFor();assert.equal(await page.locator('.server-name, .server-card').count(),0);assert.equal(await page.locator('#new-server-button').isDisabled(),true);assert.equal(await page.locator('#bell-dot').isHidden(),true);assert.equal(await page.locator('[data-coverage-panel]').count(),0);});
 await reload();await login();
 await check('Static login identifies the owner scope and local sign-out keeps the password valid',async()=>{
  await nav('settings');
  assert.match(await page.locator('[data-session-scope]').innerText(),/رمز ثابت/);
  assert.equal(await page.locator('[data-action=account-security]').count(),0);
  await page.getByRole('button',{name:'خروج محلی',exact:true}).click();
  await page.locator('#toast').filter({hasText:'رمز ثابت با خروج باطل نمی‌شود'}).waitFor();
  await login();
 });
 await reload();
 await check('Bot entry scrubs the link and shows inventory while audit is still pending',async()=>{
  const authGate=Promise.withResolvers(), inventoryGate=Promise.withResolvers(), auditGate=Promise.withResolvers();
  // Settings reads these admin endpoints. A synthetic session has no real
  // Worker record and would otherwise trigger an unrelated 401 during logout.
  for(const [path,json] of Object.entries({
    'operator-access':{grants:[],requests:[]},'account-reports':{accounts:[]}
  }))await page.route('**/api/'+path,route=>route.fulfill({json:{ok:true,...json}}));
  await page.route('**/api/bootstrap',async route=>{await authGate.promise;await route.fulfill({json:{ok:true,session:'sess_fixture-only',expiresAt:Date.now()+60000}});});
  await page.route('**/api/auth',route=>route.fulfill({json:{ok:true,authenticated:true,role:'admin'}}));
  await page.route('**/api/servers',async route=>{await inventoryGate.promise;await route.fulfill({json:inventory});});
  await page.route('**/api/audit',async route=>{await auditGate.promise;await route.fulfill({json:{ok:true,audit:[]}});});
  await page.route('**/api/prefs',route=>route.fulfill({json:{ok:true,prefs:{density:'comfortable',views:[]},updatedAt:null}}));
  await page.route('**/api/favorites',route=>route.fulfill({json:{ok:true,items:[]}}));
  await page.route('**/api/workspace',route=>route.fulfill({json:{ok:true,labels:[],templates:[]}}));
  await page.route('**/api/backup/status',route=>route.fulfill({json:{ok:true,rpoMs:86400000,scopes:[]}}));
  try{
   await page.goto(origin+'/?bootstrap=fixture.seal#servers',{waitUntil:'domcontentloaded'});
   await page.getByRole('status').filter({hasText:'در حال بررسی لینک ورود ربات'}).waitFor();
   assert.equal(await page.locator('#page-content [data-action="login"]').count(),0);
   assert.equal(new URL(page.url()).searchParams.has('bootstrap'),false);
   authGate.resolve();
   await page.getByRole('status').filter({hasText:'در حال دریافت فهرست سرورها'}).waitFor();
   assert.equal(await page.locator('#fleet-summary').isVisible(),false);
   inventoryGate.resolve();
   await page.locator('.server-name, .server-card').first().waitFor();
   assert.equal(await page.locator('#refresh-button').isDisabled(),true);
   auditGate.resolve();
   await page.waitForFunction(()=>!document.querySelector('#refresh-button').disabled);
   assert.ok(!(await page.locator('body').innerText()).includes('sess_fixture-only'));
   assert.equal(await page.evaluate(()=>localStorage.length+sessionStorage.length),0);
  }finally{authGate.resolve();inventoryGate.resolve();auditGate.resolve();}
 });
 await check('Logout clears private data before the server replies and reports unconfirmed revocation',async()=>{
  let release;
  const gate=new Promise(resolve=>{release=resolve;});
  await page.route('**/api/revoke',async route=>{
   await gate;
   await route.fulfill({status:503,json:{ok:false}});
  });
  await nav('settings');
  try{
   await page.locator('[data-action=account-security]').waitFor();
   await Promise.all([page.waitForRequest(origin+'/api/revoke'),page.getByRole('button',{name:'خروج و ابطال نشست'}).click()]);
   await page.locator('#page-content').getByRole('button',{name:'ورود به پنل',exact:true}).waitFor();
   assert.equal(await page.locator('#connection-label').innerText(),'ورود');
   assert.equal(await page.locator('[data-action=logout], #detail-dialog [data-verb]').count(),0);
   assert.match(await page.locator('#toast').innerText(),/در حال بررسی ابطال نشست/);
  }finally{release();}
  await page.locator('#toast').filter({hasText:'ابطال سمت سرور تأیید نشد'}).waitFor({state:'visible'});
 });
 await check('First account opens only after Telegram login and returns to the bot without forwarding credentials',async()=>{
  await page.unroute('**/api/revoke');
  await page.route('**/api/bootstrap',route=>route.fulfill({json:{ok:true,session:'sess_local-only',expiresAt:Date.now()+60000}}),{times:1});
  await page.route('**/api/auth',route=>route.fulfill({json:{ok:true,authenticated:true,role:'admin'}}),{times:1});
  await page.route('**/api/connections',route=>route.fulfill({json:{ok:true,revision:'fixture',accounts:[],regions:[],sessions:[]}}));
  await page.route('**/api/connections/update',route=>route.fulfill({json:{ok:true,bot:'fixture_bot'}}),{times:1});
  try{
    await page.goto('about:blank');
    await page.goto(origin+'/#bootstrap=fixture.seal&accounts',{waitUntil:'domcontentloaded'});
    const security=page.locator('#security-body');
    await security.locator('[name=token]').waitFor();
    assert.equal(new URL(page.url()).hash,'#settings');
    assert.match(await page.locator('[data-session-scope]').innerText(),/تلگرام|Telegram/);
    await security.locator('[name=token]').fill('local-only-canary');
    await security.locator('form button').click();
    const link=page.locator('dialog[open] a[href^="https://t.me/"]');
    await link.waitFor();
    assert.equal(await link.getAttribute('href'),'https://t.me/fixture_bot?start=accounts');
    assert.equal(await security.locator('[name=token]').inputValue(),'');
    assert.ok(!(await page.locator('body').innerText()).includes('local-only-canary'));
    assert.equal(await page.evaluate(()=>sessionStorage.length+localStorage.length),0);
    await page.locator('#security-close').click();
  }finally{await page.unroute('**/api/connections');}
 });
 await check('A rejected bot link restores the manual login form',async()=>{
  await page.route('**/api/bootstrap',route=>route.fulfill({status:401,json:{error:true}}));
  await page.goto(origin+'/?bootstrap=invalid.fixture',{waitUntil:'networkidle'});
  await page.locator('#page-content [data-action="login"]').click();
  await page.locator('#auth-input').waitFor();
  assert.equal(await page.locator('.entry-loading').count(),0);
  assert.equal(new URL(page.url()).searchParams.has('bootstrap'),false);
 });
 await reload();
 // Deterministic prefs state for this scenario: clear any record left by an
 // earlier run (the API call itself is covered by the server tests).
 const prefsAuth={'X-Auth-Key':'local-admin',Origin:origin};
 const {revision}=await (await context.request.get(origin+'/api/prefs',{headers:prefsAuth})).json();
 assert.equal((await context.request.post(origin+'/api/prefs/reset',{headers:prefsAuth,data:{revision}})).status(),200);
 await login();
 await check('Density, saved views and bulk actions work against the real local API',async()=>{
  // View chips update optimistically. Wait for the write and the panel's
  // acknowledgement before checking persisted state or editing another view.
  const saveAndConfirm=async trigger=>{
   const [response]=await Promise.all([
    page.waitForResponse(r=>r.url()===origin+'/api/prefs/save'&&r.request().method()==='POST'),
    trigger()
   ]);
   assert.equal(response.status(),200,'preference write must succeed');
   await page.locator('[data-prefs-meta][data-prefs-source="worker"]').waitFor({state:'attached'});
  };
  await addEmptyConnections();
  // Table-driven dispatch: N opens creation for an admin, while a single-key
  // shortcut must stay inert behind the dialog and cannot change theme text.
  await page.keyboard.press('n');assert.equal(await page.locator('#create-dialog').evaluate(node=>node.open),true);await page.keyboard.press('t');assert.equal(await page.locator('#create-dialog').evaluate(node=>node.open),true);assert.equal(await page.evaluate(()=>document.documentElement.dataset.theme),undefined,'single-key shortcuts must not fire behind a dialog');await page.keyboard.press('Escape');assert.equal(await page.locator('#create-dialog').evaluate(node=>node.open),false);
  await page.keyboard.press('t');await page.waitForFunction(()=>document.documentElement.dataset.theme==='dark');await page.keyboard.press('t');await page.waitForFunction(()=>document.documentElement.dataset.theme==='light');
  await assertCommandRemoved();
  const macPlatform=await page.evaluate(()=>/mac/i.test(navigator.userAgent||navigator.platform||''));
  await nav('servers');
  await page.waitForFunction(()=>{const node=document.querySelector('[data-prefs-meta]');return !!node&&(node.dataset.prefsSource==='worker'||node.dataset.prefsSource==='defaults');});
  assert.match(await page.locator('[data-prefs-meta]').innerText(),/ترجیحات پیش‌فرض/);assert.equal(await page.locator('.saved-views .view-chip[data-action="apply-view"]').count(),0);
  const sourceBefore=await page.locator('[data-prefs-meta]').getAttribute('data-prefs-source');await nav('settings');assert.equal(await page.locator('[data-action="prefs-reset-open"]').isDisabled(),sourceBefore!=='worker');
  // Shortcuts are documented on the settings page, with this platform's modifier.
  const shortcutPanel=page.locator('[data-shortcuts]');assert.equal(await shortcutPanel.isVisible(),true);assert.equal(await shortcutPanel.locator('.shortcut-row').count(),6);const shortcutText=(await shortcutPanel.innerText()).replace(/\s+/g,' ');assert.match(shortcutText,/میانبرهای صفحه‌کلید/);assert.doesNotMatch(shortcutText,/(⌘|Ctrl) ?\+ ?K/);assert.match(shortcutText,/جستجوی سرورها/);assert.match(shortcutText,/تازه‌سازی داده‌ها/);assert.match(shortcutText,/اعمال نمای فوکوس‌شده/);assert.match(shortcutText,macPlatform?/⌘ ?\+ ?Enter/:/Ctrl ?\+ ?Enter/);
  await nav('servers');
  // Accessible toolbar hints describe the remaining shortcuts.
  assert.equal(await page.locator('#refresh-button').getAttribute('aria-keyshortcuts'),'R');assert.equal(await page.locator('#theme-button').getAttribute('aria-keyshortcuts'),'T');assert.equal(await page.locator('#new-server-button').getAttribute('aria-keyshortcuts'),'N');assert.equal(await page.locator('[data-action="density"]').count(),0);assert.equal(await page.locator('.segmented:has([data-action="view"]) button').count(),2);assert.equal(await page.locator('#global-search').getAttribute('aria-keyshortcuts'),'/');assert.equal(await page.locator('#mobile-search').getAttribute('aria-keyshortcuts'),'/');
  // The search keycap is decorative because the input announces its shortcut.
  // input already carries aria-keyshortcuts, so the kbd must not join its name.
  const searchHint=page.locator('.fleet-search kbd');assert.equal(await searchHint.innerText(),'/');assert.equal(await searchHint.isVisible(),true);assert.equal(await searchHint.getAttribute('aria-hidden'),'true');
  // The announced shortcut must really move focus, not just exist as an attribute.
  await page.keyboard.press('/');assert.equal(await page.locator('#fleet-search').evaluate(node=>node===document.activeElement),true);await page.locator('#page-title').click();
  await nav('settings');const densitySetting=page.locator('[data-setting="density"]');assert.equal(await densitySetting.getAttribute('aria-keyshortcuts'),'D');await densitySetting.check();await nav('servers');await page.waitForFunction(()=>document.documentElement.dataset.density==='compact');await page.waitForFunction(()=>document.querySelector('[data-prefs-meta]')?.dataset.prefsSource==='worker');assert.match(await page.locator('[data-prefs-meta]').innerText(),/آخرین به‌روزرسانی ترجیحات/);const storedDensity=await(await context.request.get(origin+'/api/prefs',{headers:{'X-Auth-Key':'local-admin'}})).json();assert.equal(storedDensity.prefs.density,'compact');
  await saveAndConfirm(()=>page.keyboard.press('d'));await page.waitForFunction(()=>document.documentElement.dataset.density==='comfortable');await page.locator('[data-prefs-source="worker"]').waitFor();
  await saveAndConfirm(()=>page.keyboard.press('d'));await page.waitForFunction(()=>document.documentElement.dataset.density==='compact');
  await page.locator('[data-filter="linode"]').click();await page.locator('[data-action="save-view"]').click();await page.locator('#view-name').fill('فقط Linode');
  await saveAndConfirm(()=>page.locator('#view-form button[type="submit"]').click());
  await page.getByRole('button',{name:'فقط Linode',exact:true}).waitFor();
  await page.locator('[data-filter="all"]').click();assert.equal(await page.locator('[data-filter="linode"]').getAttribute('aria-pressed'),'false');await page.getByRole('button',{name:'فقط Linode',exact:true}).click();assert.equal(await page.locator('[data-filter="linode"]').getAttribute('aria-pressed'),'true');
  const storedViews=await(await context.request.get(origin+'/api/prefs',{headers:{'X-Auth-Key':'local-admin'}})).json();assert.equal(storedViews.prefs.views.length,1);assert.equal(storedViews.prefs.views[0].name,'فقط Linode');assert.equal(storedViews.prefs.views[0].filter,'linode');
  await page.locator('[data-filter="aws"]').click();await page.locator('[data-action="save-view"]').click();await page.locator('#view-name').fill('AWS فقط');
  await saveAndConfirm(()=>page.locator('#view-form button[type="submit"]').click());
  await page.getByRole('button',{name:'AWS فقط',exact:true}).waitFor();
  await page.locator('[data-action="views-manage"]').click();assert.equal(await page.locator('#views-dialog .view-row').count(),2);
  // Applying from the manager must not close it: operators can preview a view and
  // keep renaming or reordering in the same dialog.
  await page.locator('#views-dialog .view-row').nth(0).getByRole('button',{name:'اعمال',exact:true}).click();assert.equal(await page.locator('#views-dialog').evaluate(node=>node.open),true);assert.equal(await page.locator('[data-filter="linode"]').getAttribute('aria-pressed'),'true');assert.match(await page.locator('#views-dialog .view-row').nth(0).innerText(),/فعال/);assert.equal(await page.locator('#views-dialog .view-row').nth(0).getByRole('button',{name:'اعمال',exact:true}).count(),0);
  // Ctrl+Enter applies the focused row without leaving the dialog or the field.
  // The hint must name the key this platform actually has, not always "Ctrl".
  assert.match(await page.locator('#views-dialog .help-text').innerText(),macPlatform?/⌘\+Enter/:/Ctrl\+Enter/);assert.match(await page.locator('#views-dialog .view-row').nth(1).locator('[data-action="view-apply"]').getAttribute('title'),macPlatform?/⌘\+Enter/:/Ctrl\+Enter/);
  await page.locator('#views-dialog .view-row').nth(1).locator('input[name="name"]').focus();await page.keyboard.press('Control+Enter');assert.equal(await page.locator('[data-filter="aws"]').getAttribute('aria-pressed'),'true');assert.equal(await page.locator('#views-dialog').evaluate(node=>node.open),true);assert.match(await page.locator('#views-dialog .view-row').nth(1).innerText(),/فعال/);assert.equal(await page.locator('#views-dialog .view-row').nth(1).getByRole('button',{name:'اعمال',exact:true}).count(),0);assert.equal(await page.locator('#views-dialog .view-row').nth(0).getByRole('button',{name:'اعمال',exact:true}).count(),1);assert.equal(await page.locator('#views-dialog .view-row').nth(1).locator('input[name="name"]').evaluate(node=>node===document.activeElement),true);
  // The same shortcut on an already-applied row reports it instead of pretending
  // to apply it again, and the focused row never gets renamed by accident.
  await page.keyboard.press('Control+Enter');await page.waitForFunction(()=>document.getElementById('toast').textContent.includes('همین حالا فعال است'));assert.equal(await page.locator('#views-dialog .view-row').nth(1).locator('input[name="name"]').inputValue(),'AWS فقط');
  await page.locator('#views-dialog .view-row').nth(0).locator('input[name="name"]').fill('AWS فقط');await page.locator('#views-dialog .view-row').nth(0).locator('button[type="submit"]').click();assert.match(await page.locator('#views-error').innerText(),/تکراری/);
  await page.locator('#views-dialog .view-row').nth(0).locator('input[name="name"]').fill('Linode فعال');
  await saveAndConfirm(()=>page.locator('#views-dialog .view-row').nth(0).locator('button[type="submit"]').click());
  await page.waitForFunction(()=>[...document.querySelectorAll('.saved-views .view-chip')].some(node=>node.textContent.trim()==='Linode فعال'));
  const renamed=await(await context.request.get(origin+'/api/prefs',{headers:{'X-Auth-Key':'local-admin'}})).json();assert.deepEqual(renamed.prefs.views.map(view=>view.name),['Linode فعال','AWS فقط']);
  await saveAndConfirm(()=>page.locator('#views-dialog .view-row').nth(0).locator('[data-action="view-move"][data-dir="1"]').click());
  await page.waitForFunction(()=>{const chips=[...document.querySelectorAll('.saved-views .view-chip[data-action="apply-view"]')];return chips.length===2&&chips[0].textContent.trim()==='AWS فقط';});
  const reordered=await(await context.request.get(origin+'/api/prefs',{headers:{'X-Auth-Key':'local-admin'}})).json();assert.deepEqual(reordered.prefs.views.map(view=>view.name),['AWS فقط','Linode فعال']);
  await saveAndConfirm(()=>page.locator('#views-dialog .view-row').nth(1).locator('[data-action="view-delete"]').click());
  await page.waitForFunction(()=>document.querySelectorAll('#views-dialog .view-row').length===1);await page.locator('#views-dialog').getByRole('button',{name:'بستن',exact:true}).click();assert.equal(await page.locator('.saved-views .view-chip[data-action="apply-view"]').count(),1);
  await saveAndConfirm(()=>page.getByRole('button',{name:'حذف نمای AWS فقط',exact:true}).click());
  await page.waitForFunction(()=>document.querySelectorAll('.saved-views .view-chip[data-action="apply-view"]').length===0);const clearedViews=await(await context.request.get(origin+'/api/prefs',{headers:{'X-Auth-Key':'local-admin'}})).json();assert.deepEqual(clearedViews.prefs.views,[]);
  await page.locator('[data-filter="all"]').click();
  const twoServers={...inventory,servers:[{...base,id:'71',name:'bulk-one',status:'active',rawState:'active'},{...base,id:'72',name:'bulk-two',status:'active',rawState:'active'}],partialProviders:[],truncated:false,operationWarnings:[]};
  await page.route('**/api/servers',route=>route.fulfill({json:twoServers}));await page.locator('#refresh-button').click();await page.waitForFunction(()=>document.querySelectorAll('.server-name, .server-card').length===2);
  const actions=[];await page.route('**/api/action',route=>{const key=route.request().headers()['idempotency-key'];actions.push({body:route.request().postDataJSON(),key});return route.fulfill({status:202,json:{ok:true,operationState:'accepted',operationId:key}});});
  await page.getByRole('checkbox',{name:'انتخاب bulk-one',exact:true}).check();
  await page.getByRole('checkbox',{name:'انتخاب bulk-two',exact:true}).check();
  await page.waitForFunction(()=>!!document.querySelector('[data-bulk-bar]'));
  await page.locator('[data-action="bulk-start"][data-verb="shutdown"]').click();assert.equal(await page.locator('#bulk-dialog .bulk-list li').count(),2);await page.locator('[data-action="bulk-run"]').click();await page.waitForFunction(()=>document.getElementById('toast').textContent.includes('درخواست پذیرفته شد'));
  assert.equal(actions.length,2);assert.deepEqual(actions.map(entry=>entry.body.serverId).sort(),['71','72']);assert.equal(new Set(actions.map(entry=>entry.key)).size,2);assert.ok(actions.every(entry=>entry.body.action==='shutdown'&&entry.body.providerId==='dc_one'));
  await page.unroute('**/api/action');await page.unroute('**/api/servers');await page.locator('#refresh-button').click();await page.waitForFunction(()=>!document.getElementById('refresh-button').disabled);
  await nav('settings');assert.equal(await page.locator('[data-action="prefs-reset-open"]').isDisabled(),false);await page.locator('[data-action="prefs-reset-open"]').click();assert.equal(await page.locator('#confirm-dialog').evaluate(node=>node.open),true);await page.locator('[data-action="prefs-reset"]').click();await page.waitForFunction(()=>document.getElementById('toast').textContent.includes('به پیش‌فرض بازگشت'));assert.equal(await page.locator('[data-action="prefs-reset-open"]').isDisabled(),true);
  const cleared=await(await context.request.get(origin+'/api/prefs',{headers:{'X-Auth-Key':'local-admin'}})).json();assert.equal(cleared.updatedAt,null);assert.deepEqual(cleared.prefs,{density:'comfortable',views:[]});
  await nav('servers');assert.equal(await page.evaluate(()=>document.documentElement.dataset.density),'comfortable');assert.match(await page.locator('[data-prefs-meta]').innerText(),/ترجیحات پیش‌فرض/);assert.equal(await page.locator('.saved-views .view-chip[data-action="apply-view"]').count(),0);
 });
 await check('Every shortcut row in the shared table is exercised from its data',async()=>{
  await addEmptyConnections();
  // Read the rows the table rendered and require a browser scenario for each:
  // adding or removing a table entry fails this check until coverage matches.
  await nav('settings');const rows=await page.locator('[data-shortcut]').evaluateAll(nodes=>nodes.map(node=>({id:node.getAttribute('data-shortcut'),keys:[...node.querySelectorAll('.shortcut-keys .shortcut-key')].map(key=>key.textContent)})));
  const ids=rows.map(row=>row.id),meta=Object.fromEntries(rows.map(row=>[row.id,row.keys]));assert.equal(new Set(ids).size,ids.length,'shortcut ids must be unique');assert.ok(ids.every(id=>meta[id].length>0),'every row must render at least one keycap');
  // Chords are built from those keycaps, not from constants here. The mapping is
  // explicit so a new label fails loudly instead of silently becoming a key
  // Playwright cannot press. ⌘/Ctrl both map to Control because the app accepts
  // either modifier and headless Edge is Windows.
  const KEY_MAP={'⌘':'Control','Ctrl':'Control','Enter':'Enter','/':'/','R':'r','T':'t','D':'d','N':'n'};
  const unmapped=[...new Set(Object.values(meta).flat().filter(label=>!KEY_MAP[label]))];
  assert.deepEqual(unmapped,[],`rendered keycaps without a Playwright mapping: ${unmapped.join(', ')}; add them to KEY_MAP`);
  const keyFor=label=>KEY_MAP[label];
  const chord=id=>meta[id].map(keyFor).join('+');
  const scenarios={
   search:async()=>{await page.locator('#page-title').click();await page.keyboard.press(chord('search'));assert.equal(await page.locator('#global-search').evaluate(node=>node===document.activeElement),true);await page.evaluate(()=>document.activeElement instanceof HTMLElement&&document.activeElement.blur());},
   refresh:async()=>{await nav('overview');const seen=page.waitForRequest(request=>request.url().includes('/api/servers'));await page.keyboard.press(chord('refresh'));await seen;await page.waitForFunction(()=>!document.getElementById('refresh-button').disabled);},
   theme:async()=>{const before=await page.evaluate(()=>document.documentElement.dataset.theme||'light');await page.keyboard.press(chord('theme'));await page.waitForFunction(value=>document.documentElement.dataset.theme!==value,before);await page.keyboard.press(chord('theme'));await page.waitForFunction(value=>document.documentElement.dataset.theme===value,before);},
   density:async()=>{
    await nav('settings');
    const before=await page.evaluate(()=>document.documentElement.dataset.density);
    await page.keyboard.press(chord('density'));
    await page.waitForFunction(value=>document.documentElement.dataset.density!==value,before);
    await page.locator('[data-prefs-source="worker"]').waitFor();
    await page.keyboard.press(chord('density'));
    await page.waitForFunction(value=>document.documentElement.dataset.density===value,before);
    await page.locator('[data-prefs-source="worker"]').waitFor();
   },
   create:async()=>{await page.keyboard.press(chord('create'));assert.equal(await page.locator('#create-dialog').evaluate(node=>node.open),true);await page.keyboard.press('Escape');assert.equal(await page.locator('#create-dialog').evaluate(node=>node.open),false);},
   'apply-view':async()=>{await nav('servers');await page.locator('[data-filter="aws"]').click();await page.locator('[data-action="save-view"]').click();await page.locator('#view-name').fill('میانبر داده‌محور');await page.locator('#view-form button[type="submit"]').click();await page.getByRole('button',{name:'میانبر داده‌محور',exact:true}).waitFor();await page.locator('[data-filter="all"]').click();await page.locator('[data-action="views-manage"]').click();await page.locator('#views-dialog .view-row input[name="name"]').focus();await page.keyboard.press(chord('apply-view'));assert.equal(await page.locator('[data-filter="aws"]').getAttribute('aria-pressed'),'true');assert.equal(await page.locator('#views-dialog').evaluate(node=>node.open),true);await page.keyboard.press('Escape');await page.getByRole('button',{name:'حذف نمای میانبر داده‌محور',exact:true}).click();await page.waitForFunction(()=>document.querySelectorAll('.saved-views .view-chip[data-action="apply-view"]').length===0);await page.locator('[data-prefs-source="worker"]').waitFor();},
  };
  for(const id of ids){assert.ok(scenarios[id],`no browser scenario for shortcut row ${id}`);await scenarios[id]();}
  assert.deepEqual(Object.keys(scenarios).sort(),[...ids].sort(),'every scenario must map to a rendered shortcut row');
  // Leave the list in its default filter; the mobile check searches across all providers.
  await nav('servers');await page.locator('[data-filter="all"]').click();await page.unroute('**/api/servers');
 });
 await check('390px and 320px mobile pages and dialogs without document overflow',async()=>{for(const width of [390,320]){await page.setViewportSize({width,height:844});for(const id of ['servers','traffic','billing','operations','alerts','backups','settings','overview']){await page.getByRole('button',{name:'باز کردن منو'}).click();await page.locator(`#mobile-nav [data-page="${id}"]`).click();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false, id+' at '+width);await assertCommandRemoved();if(['alerts','operations'].includes(id))await checkReviewSelects();
  if(['traffic','billing','operations'].includes(id)){
    // Read the current DOM in one evaluation. Responses may replace receipt
    // rows between resolving a locator and inspecting its element handles.
    const tables=await page.evaluate(()=>[...document.querySelectorAll('#page-content [data-readable-table]')].map(node=>({
      width:node.clientWidth,scroll:node.scrollWidth,role:node.getAttribute('role'),name:node.getAttribute('aria-label'),
      layout:getComputedStyle(node.querySelector('tbody tr')).display,
      hiddenLabels:[...node.querySelectorAll('.table-cell-label')].filter(label=>getComputedStyle(label).display!=='block'||!label.textContent.trim()).map(label=>label.textContent),
    })));
    assert.ok(tables.length,id+' has data tables');
    for(const table of tables){
      assert.equal(table.scroll,table.width,id+' table at '+width);
      assert.equal(table.role,'region');
      assert.ok(table.name,id+' table name at '+width);
      assert.deepEqual(table.hiddenLabels,[],id+' table labels at '+width);
      assert.equal(table.layout,'grid');
    }
  }
  if(id==='servers'){await page.getByRole('button',{name:'نمای جدول',exact:true}).click();assert.equal(await page.locator('.server-table tbody tr').first().evaluate(node=>getComputedStyle(node).display),'grid');await page.getByRole('checkbox',{name:'انتخاب همهٔ نتیجه‌ها',exact:true}).waitFor();}}if(width===390)await page.screenshot({path:path.join(dir,'connected-mobile.png'),fullPage:true});}assert.equal(await page.locator('.mobile-search kbd').innerText(),'/');assert.equal(await page.locator('.mobile-search kbd').isVisible(),false,'small screens hide the search keycap');assert.equal(await page.locator('.mobile-search kbd').evaluate(node=>getComputedStyle(node).display),'none');assert.equal(await page.locator('.mobile-search kbd').getAttribute('aria-hidden'),'true');await page.locator('#mobile-search').fill('atlas');await page.locator('.server-name, .server-card').click();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);await page.keyboard.press('Escape');await page.setViewportSize({width:800,height:900});assert.equal(await page.locator('.fleet-search kbd').isVisible(),true,'the active fleet search keycap returns above the small-screen breakpoint');});
 await check('Bot intake review lists stale rows and closes them',async()=>{
  await page.setViewportSize({width:1440,height:1000});
  let intakeStatus='processing';
  await page.route('**/api/intake',route=>route.fulfill({json:{ok:true,intakes:[{id:'9001',kind:'message',userId:'123',receivedAt:Date.now()-600000,status:intakeStatus}],staleAfterMs:300000}}));
  await page.route('**/api/intake/close',route=>{intakeStatus='done';return route.fulfill({json:{ok:true}});});
  await nav('operations');
  await page.locator('[data-action="intake-close"][data-id="9001"]').waitFor();
  await page.locator('[data-action="intake-close"][data-id="9001"]').click();
  await page.waitForFunction(()=>!document.querySelector('[data-action="intake-close"][data-id="9001"]'));
  assert.match(await page.locator('#page-content').innerText(),/انجام‌شده/);
  await page.unroute('**/api/intake');await page.unroute('**/api/intake/close');
 });
 await check('Unavailable intake keeps last visible data and an explicit retry state, with no data crossing sessions',async()=>{
  let down=false;
  await page.route('**/api/intake',route=>down
   ? route.fulfill({status:503,json:{ok:false,code:'INTAKE_UNAVAILABLE'}})
   : route.fulfill({json:{ok:true,intakes:[{id:'ledger-regression-42',kind:'message',receivedAt:Date.now()-600000,status:'processing'}]}}));
  await nav('operations');
  const intake=page.locator('[data-intake-panel]');
  await intake.getByText('ledger-regression-42',{exact:true}).waitFor();
  down=true;
  await nav('operations');
  await intake.getByRole('alert').waitFor({timeout:3500});
  assert.equal(await intake.getByText('ledger-regression-42',{exact:true}).count(),1);
  assert.equal(await intake.locator('[data-action="intake-close"]').isDisabled(),true);
  down=false;
  await intake.getByRole('button',{name:'تلاش دوباره'}).click();
  await intake.getByRole('alert').waitFor({state:'hidden'});
  await nav('settings');assert.match(await page.locator('[data-session-scope]').innerText(),/رمز ثابت|static password/i);
  assert.equal(await page.locator('[data-action=account-security]').count(),0);
  await page.locator('[data-action="logout"]').click();
  await page.locator('#page-content').getByRole('button',{name:'ورود به پنل',exact:true}).waitFor();
  await login('local-viewer');
  await nav('settings');assert.match(await page.locator('[data-session-scope]').innerText(),/مشاهده‌گر|Viewers/);
  assert.equal(await page.locator('[data-action=account-security]').count(),0);
  await nav('operations');
  assert.equal(await intake.count(),0);
  assert.equal(await page.getByText('ledger-regression-42',{exact:true}).count(),0);
  await page.unroute('**/api/intake');
 });
 await check('Overview prioritizes operational status and backup health uses only the admin read route',async()=>{
  await reload();
  const recorded=new Date(Date.now()-3600000).toISOString();
  let down=false;
  await page.route('**/api/backup/status',route=>down
   ? route.fulfill({status:503,json:{ok:false}})
   : route.fulfill({json:{ok:true,rpoMs:86400000,scopes:[
    {scope:'auth-v2',status:'current',lastBackupAt:recorded,count:3,due:false,snapshotsKept:1},
    {scope:'do:missing-fixture',status:'missing',lastBackupAt:null,count:null,due:true,snapshotsKept:0},
    {scope:'do:unavailable-fixture',status:'unavailable',lastBackupAt:null,count:null,due:null,snapshotsKept:null},
   ]}}));
  await page.route('**/api/servers',route=>route.fulfill({json:{...inventory,operationWarningsStatus:'unavailable'}}));
  await login();
  const overview=page.locator('[data-overview-status]');
  const warningMetric=page.locator('.metric').filter({hasText:'هشدارهای عملیات'});
  assert.match(await warningMetric.innerText(),/—.*مورد/s);
  assert.match(await warningMetric.innerText(),/دریافت کامل نشد/);
  await overview.locator('time').first().waitFor({timeout:3500});
  const statusLayout=await overview.evaluate(node=>{
    const lower=node.parentElement.querySelector('.metrics:not([data-overview-status])');
    return {
      above:node.getBoundingClientRect().bottom<=lower.getBoundingClientRect().top,
      cards:[node,lower].map(row=>Array.from(row.children,card=>{
        const {x,width}=card.getBoundingClientRect();
        const style=getComputedStyle(card);
        return [x,width,style.borderRadius,style.border,style.padding,style.backgroundColor];
      })),
    };
  });
  assert.ok(statusLayout.above);
  assert.equal(statusLayout.cards[0].length,4);
  assert.deepEqual(statusLayout.cards[0],statusLayout.cards[1]);
  assert.equal(await page.locator('#page-content .hero').count(),0);
  await overview.locator('[data-page="backups"]').click();
  const panel=page.locator('[data-backup-panel]');
  await panel.locator('[data-backup-status="current"]').waitFor();
  assert.equal(await panel.locator('[data-backup-status="missing"]').count(),1);
  assert.equal(await panel.locator('[data-backup-status="unavailable"]').count(),1);
  down=true;
  await panel.getByRole('button',{name:'به‌روزرسانی وضعیت'}).click();
  await panel.getByRole('alert').waitFor();
  assert.equal(await panel.locator('[data-backup-status="current"]').count(),1);
  await nav('settings');await page.locator('[data-action="logout"]').click();
  await page.locator('#page-content').getByRole('button',{name:'ورود به پنل',exact:true}).waitFor();
  const reads=requests.filter(url=>url.endsWith('/api/backup/status')).length;
  await login('local-viewer');
  assert.equal(await page.locator('#desktop-nav [data-page="backups"]').count(),0);
  assert.equal(await overview.locator('.metric').count(),3);
  assert.equal(await overview.locator('[data-page="backups"]').count(),0);
  await overview.locator('[data-page="alerts"]').click();
  await page.locator('#desktop-nav [data-page="alerts"][aria-current="page"]').waitFor();
  assert.equal(requests.filter(url=>url.endsWith('/api/backup/status')).length,reads);
  await page.unroute('**/api/backup/status');await page.unroute('**/api/servers');
 });
 await check('Notification delivery separates confirmed, retrying and stopped attempts',async()=>{
  await reload();
  const warning={id:'delivery-fixture',providerId:'dc_one',serverId:'42',state:'unknown',warning:'Fixture warning'};
  await page.route('**/api/servers',route=>route.fulfill({json:{...inventory,operationWarnings:[
   {...warning,notification:{delivered:true,attempts:1}},
   {...warning,id:'retry-fixture',notification:{nextAttemptAt:Date.now()+60000,attempts:2}},
   {...warning,id:'halted-fixture',notification:{deadLettered:true,attempts:6,reason:'attempts-exhausted'}},
  ]}}));
  await login();
  await nav('alerts');
  const deliveries=page.locator('[data-delivery-state]');
  assert.deepEqual(await deliveries.evaluateAll(nodes=>nodes.map(node=>node.dataset.deliveryState)),['delivered','retrying','stopped']);
  assert.equal(await deliveries.nth(1).locator('time').count(),1);
  assert.match(await deliveries.nth(2).innerText(),/سقف تلاش/);
  await page.unroute('**/api/servers');
 });
 await check('Reading an operation hides it from both default lists and survives a reload',async()=>{
  await reload();
  const warning={id:'read-fixture',providerId:'dc_one',serverId:'42',action:'shutdown',state:'unknown',warning:'Warning to read'};
  let read=false;
  await page.route('**/api/servers',route=>route.fulfill({json:{...inventory,operationWarnings:[{...warning,read}]}}));
  await page.route('**/api/operation',route=>route.fulfill({json:{ok:true,operations:[{...warning,read}]}}));
  await page.route('**/api/operation/read',route=>{
   assert.deepEqual(route.request().postDataJSON(),{providerId:'dc_one',serverId:'42',operationId:warning.id});
   read=true;
   return route.fulfill({json:{ok:true,read:true}});
  });
  await login();await nav('alerts');
  await page.locator('.alert-item').filter({hasText:warning.warning}).getByRole('button',{name:'خوانده شد',exact:true}).click();
  await page.getByText(warning.warning,{exact:true}).waitFor({state:'hidden'});
  await nav('operations');
  const receipt=page.locator('[data-receipt-id="read-fixture"]');
  await page.locator('[data-operations-panel] table tbody tr').first().waitFor();
  assert.equal(await receipt.count(),0);
  await checkReviewSelects();await page.locator('[data-review-filter="receiptRead"]').selectOption('read');await receipt.waitFor();
  await page.goto(origin,{waitUntil:'networkidle'});await login();await nav('alerts');
  assert.equal(await page.getByText(warning.warning,{exact:true}).count(),0);
  await checkReviewSelects();await page.locator('[data-review-filter="warningRead"]').selectOption('read');
  await page.getByText(warning.warning,{exact:true}).waitFor();
  await page.unrouteAll();
 });
 await check('Server results and provider filters follow the validated account list',async()=>{
  await reload();
  await page.route('**/api/servers',route=>route.fulfill({json:{
   ...inventory,providers:[inventory.providers[0]],servers:[base,inventory.servers[2]],
  }}));
  await login();await nav('servers');
  assert.equal(await page.locator('.server-name, .server-card').count(),1);
  assert.equal(await page.locator('#page-content [data-filter="aws"]').count(),0);
  assert.equal(await page.locator('#page-content [data-filter="linode"]').count(),0);
  await page.unrouteAll();
 });
 await check('Keyboard focus returns after filters and a refreshed drawer, and mobile refresh has a name',async()=>{
  await reload();await login();await nav('servers');
  const filter=page.locator('#page-content [data-filter="do"]');
  await filter.focus();await page.keyboard.press('Space');
  // Background inventory reads can replace the nodes between Playwright calls.
  // Observe the selected state and real keyboard focus on the same live element.
  await page.locator('#page-content [data-filter="do"][aria-pressed="true"]:focus').waitFor({timeout:5000});
  const firstServer=page.locator('.server-name, .server-card').first();
  await firstServer.focus();await page.keyboard.press('Enter');
  await page.locator('#detail-dialog').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('#detail-dialog').waitFor({state:'hidden'});
  await firstServer.and(page.locator(':focus')).waitFor({timeout:5000});
  await page.setViewportSize({width:390,height:844});
  await page.getByRole('button',{name:'به‌روزرسانی',exact:true}).waitFor();
  await page.setViewportSize({width:1440,height:1000});
 });
 await check('Browser back and forward navigate inside the authorized panel',async()=>{
  await nav('servers');await nav('alerts');
  assert.equal(new URL(page.url()).hash,'#alerts');
  await page.goBack();
  await page.waitForFunction(()=>document.getElementById('breadcrumb').textContent==='سرورها');
  await page.goForward();
  await page.waitForFunction(()=>document.getElementById('breadcrumb').textContent==='مرکز هشدارها');
 });
 await check('Closing a deep-linked drawer removes its target before the next refresh',async()=>{
  await page.unrouteAll();
  await page.goto(origin+'/#servers/'+encodeURIComponent(JSON.stringify(['dc_local','42'])));
  await page.reload();
  await login();
  const drawer=page.locator('#detail-dialog');
  await drawer.waitFor();
  assert.match(await drawer.locator('#detail-title').innerText(),/atlas-api-fixture/);
  await page.keyboard.press('Escape');
  await page.waitForFunction(()=>location.hash==='#servers');
  await page.locator('#refresh-button').click();
  await page.waitForFunction(()=>!document.getElementById('refresh-button').disabled);
  assert.equal(await drawer.isVisible(),false);
 });
 await check('Inventory account filter and optional columns behave independently',async()=>{
  await page.route('**/api/servers',route=>route.fulfill({json:inventory}));
  await page.locator('#refresh-button').click();
  await page.waitForFunction(()=>!document.getElementById('refresh-button').disabled);
  await nav('servers');await page.getByRole('button',{name:'نمای جدول',exact:true}).click();await page.locator('[data-filter="all"]').click();
  await page.locator('.fleet-controls > summary').click();
  await page.locator('[data-fleet-filter="account"]').focus();
  await page.locator('[data-fleet-filter="account"]').selectOption('dc_two');
  assert.equal(await page.locator('.server-name, .server-card').count(),1);
  assert.match(await page.locator('.server-name, .server-card').innerText(),/DO-second-account/);
  assert.equal(await page.locator('[data-fleet-filter="account"]').evaluate(node=>document.activeElement===node),true);
  const search=page.locator('#fleet-search');
  await search.fill('۱۹۲.۰.۲.۲');
  assert.equal(await page.locator('.server-name, .server-card').count(),1);
  await search.fill('٤٢');
  assert.equal(await page.locator('.server-name, .server-card').count(),1);
  await search.fill('');
  await page.locator('[data-fleet-filter="region"]').selectOption('fra1');
  await page.locator('[data-fleet-filter="status"]').selectOption('active');
  await page.locator('[data-fleet-filter="sort"]').selectOption('region');
  await page.locator('[data-action="save-view"]').click();
  await page.locator('#view-name').fill('فقط حساب دوم آزمایشی');
  await page.locator('#view-form button[type=submit]').click();
  await page.locator('[data-prefs-source="worker"]').waitFor();
  await page.locator('[data-action="fleet-reset"]').click();
  assert.ok(await page.locator('.server-name, .server-card').count()>1);
  const saved=page.getByRole('button',{name:'فقط حساب دوم آزمایشی',exact:true});
  await saved.click();
  assert.equal(await saved.getAttribute('aria-pressed'),'true');
  for(const [field,value] of Object.entries({account:'dc_two',region:'fra1',status:'active',sort:'region'})){
    assert.equal(await page.locator('[data-fleet-filter="'+field+'"]').inputValue(),value);
  }
  assert.equal(await page.locator('.server-name, .server-card').count(),1);
  await page.getByRole('button',{name:'حذف نمای فقط حساب دوم آزمایشی',exact:true}).click();
  await page.locator('[data-prefs-source="worker"]').waitFor();
  const snapshot=await (await context.request.get(origin+'/api/prefs',{headers:prefsAuth})).json();
  const anotherTab=await context.request.post(origin+'/api/prefs/save',{
    headers:prefsAuth,data:{revision:snapshot.revision,density:'compact'}
  });
  assert.equal(anotherTab.status(),200);
  await page.locator('[data-action="save-view"]').click();
  await page.locator('#view-name').fill('نمای با نسخهٔ قدیمی');
  expectPreferenceConflict=true;
  const [conflict]=await Promise.all([
    page.waitForResponse(response=>response.url()===origin+'/api/prefs/save'&&response.request().method()==='POST'),
    page.locator('#view-form button[type=submit]').click()
  ]);
  assert.equal(conflict.status(),409);
  assert.equal((await conflict.json()).code,'PREFERENCES_CONFLICT');
  await page.locator('[data-prefs-source="conflict"]').waitFor();
  await page.locator('[data-action="prefs-retry"]').click();
  await page.locator('[data-prefs-source="worker"]').waitFor();
  assert.equal(await page.getByRole('button',{name:'نمای با نسخهٔ قدیمی',exact:true}).count(),0);
  assert.equal(await page.locator('html').getAttribute('data-density'),'compact');
  await page.getByText('ستون‌های جدول',{exact:true}).click();
  await page.locator('[data-fleet-column="traffic"]').uncheck();
  assert.equal(await page.locator('.server-table .server-traffic').isVisible(),false);
  await page.locator('[data-fleet-column="traffic"]').check();
  assert.equal(await page.locator('.server-table .server-traffic').isVisible(),true);
  await page.unroute('**/api/servers');
 });
 await check('A Telegram receipt link preserves the exact read receipt through sign-in',async()=>{
  const receipt={id:'fixture-deeplink',providerId:'dc_local',serverId:'42',state:'succeeded',action:'reboot',read:true};
  const hash='#operations/'+encodeURIComponent(JSON.stringify([receipt.providerId,receipt.id]));
  const queries=[];
  await reload();
  await page.route('**/api/operation**',route=>{
   const params=new URL(route.request().url()).searchParams;
   if(!params.has('id'))return route.fulfill({json:{ok:true,operations:[]}});
   queries.push([params.get('providerId'),params.get('id')]);
   return route.fulfill({json:{ok:true,operation:receipt}});
  });
  await page.goto(origin+'/'+hash,{waitUntil:'networkidle'});
  assert.deepEqual(queries,[]);
  assert.equal(new URL(page.url()).hash,hash);
  await authenticate();
  const row=page.locator('[data-receipt-id="fixture-deeplink"][data-receipt-provider="dc_local"]');
  await row.waitFor();
  assert.deepEqual(queries,[[receipt.providerId,receipt.id]]);
  assert.equal(new URL(page.url()).hash,hash);
  assert.equal(await page.locator('[data-review-filter="receiptRead"]').inputValue(),'all');
  await reload();
  await login();
 });
 await check('A receipt click keeps the original account and ID during asynchronous reordering',async()=>{
  const earlier={id:'earlier-receipt',providerId:'dc_local',serverId:'42',state:'accepted',action:'reboot',dispatchedAt:'2026-10-01T10:00:00Z'};
  const later={...earlier,id:'newer-receipt',providerId:'dc_other',dispatchedAt:'2026-10-02T10:00:00Z'};
  let second=false,release;
  const gate=new Promise(resolve=>release=resolve);
  const queries=[];
  await page.route('**/api/operation**',route=>{
   const params=new URL(route.request().url()).searchParams;
   if(params.has('id')){
    queries.push([params.get('providerId'),params.get('id')]);
    return route.fulfill({json:{ok:true,operation:earlier}});
   }
   return route.fulfill({json:{ok:true,operations:second?[later,earlier]:[earlier]}});
  });
  await page.route('**/api/intake',async route=>{
   if(second)await gate;
   return route.fulfill({json:{ok:true,intakes:[]}});
  });
  try{
   await nav('operations');
   const receipt=page.locator('[data-receipt-id="earlier-receipt"] [data-action="receipt"]');
   await receipt.waitFor();
   await page.waitForFunction(()=>document.querySelector('[data-intake-panel]').textContent.includes('ورودی نیمه‌کاره‌ای نیست'));
   second=true;
   const listed=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/operation'&&!new URL(response.url()).search);
   await nav('operations');
   await listed;
   await receipt.click();
   await page.waitForFunction(()=>document.getElementById('toast').textContent.includes('وضعیت رسید'));
   assert.deepEqual(queries,[['dc_local','earlier-receipt']]);
  }finally{release();await page.unroute('**/api/operation**');await page.unroute('**/api/intake');}
 });
 await check('Bilingual guide and opt-in comparison limit survive changes and reset',async()=>{
  await page.goto(origin,{waitUntil:'networkidle'});
  await page.locator('[data-guide]').first().click();
  for(let i=0;i<3;i++)await page.locator('[data-next]').click();
  await login();
  await page.locator('.spending [data-action=billing-refresh]').click();
  const input=page.locator('[data-limit]');
  await input.fill('20');
  assert.match(await page.locator('.ring').innerText(),/62%/);
  const checkDigits=async()=>{
    const content=await page.locator('.dashboard-stack').innerText();
    assert.doesNotMatch(content,/[۰-۹٠-٩٫٬]/);
    assert.match(content,/12\.34 USD/);
    assert.match(await page.locator('[data-overview-status] time').innerText(),/[0-9]+:[0-9]+/);
  };
  await checkDigits();
  await page.click('[data-locale-toggle]');
  assert.equal(await page.locator('html').getAttribute('dir'),'ltr');
  assert.equal(await page.innerText('#page-title'),'Overview');
  assert.equal(await input.inputValue(),'20');
  await checkDigits();
  assert.match(await page.locator('.ring').innerText(),/62%/);
  await page.click('[data-locale-toggle]');
  assert.equal(await page.locator('html').getAttribute('dir'),'rtl');
  assert.equal(await page.innerText('#page-title'),'نمای کلی');
  await checkDigits();
  await reload();await login();
  await page.locator('.spending [data-action=billing-refresh]').click();
  assert.equal(await input.inputValue(),'');
  await input.fill('20');
  const changeLimit=async selector=>{
   const [response]=await Promise.all([page.waitForResponse(res=>res.url()===origin+'/api/prefs/save'),page.click(selector)]);
   assert.equal(response.status(),200);
  };
  await changeLimit('[data-save-limit]');
  await page.waitForSelector('[data-delete-limit]:enabled');
  const notice=page.locator('#toast');
  await notice.waitFor({state:'visible'});
  assert.equal(await notice.getAttribute('role'),'status');
  assert.equal(await notice.evaluate(node=>getComputedStyle(node).pointerEvents),'none');
  await page.click('[data-locale-toggle]');
  await page.locator('#desktop-nav [data-page=settings]').click({trial:true,timeout:2500});
  await page.click('[data-locale-toggle]');
  await reload();await login();
  await page.locator('.spending [data-action=billing-refresh]').click();
  await page.waitForSelector('[data-delete-limit]:enabled');
  assert.equal(await input.inputValue(),'20');
  await changeLimit('[data-delete-limit]');
  await page.waitForSelector('[data-save-limit]:enabled');
  assert.equal(await input.inputValue(),'');
  await page.click('[data-locale-toggle]');
  await page.locator('.server-name, .server-card').first().click();
  await page.locator('#detail-dialog .backup-state').first().waitFor();
  assert.match(await page.locator('#detail-dialog .backup-state').first().innerText(),/^(Enabled|Disabled|Via EBS snapshots)$/);
  await page.locator('#detail-dialog [data-verb="destroy"]').click();
  const confirm=page.locator('#confirm-dialog');
  assert.equal(await confirm.locator('#confirm-title').innerText(),'Confirm deletion');
  assert.match(await confirm.innerText(),/cause downtime or erase data/);
  await confirm.locator('#confirm-name').fill('deliberately-wrong');
  const submissions=posts.length;
  await confirm.locator('button[type="submit"]').click();
  assert.match(await confirm.locator('#action-error').innerText(),/does not match/);
  assert.equal(posts.length,submissions);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.click('[data-locale-toggle]');
 });
 await check('No script errors, CSP violations or unexpected console errors',async()=>{assert.deepEqual(errors,[]);assert.deepEqual(consoleErrors.filter(m=>!m.includes('400 (Bad Request)')&&!m.includes('401 (Unauthorized)')&&!m.includes('503 (Service Unavailable)')),[]);assert.ok(requests.every(u=>new URL(u).origin===origin));});
}finally{
 await fs.writeFile(path.join(dir,'connected-browser-results.json'),JSON.stringify({checks,errors,consoleErrors,requests,scope:'Real Edge, final hash CSP, local workerd + local fixture APIs; cloud accounts not contacted'},null,2)+'\n');await browser.close();
}
