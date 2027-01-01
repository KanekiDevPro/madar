import {chromium} from '../release/node_modules/playwright/index.mjs';
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
const origin=process.env.MADAR_PREVIEW_ORIGIN||'http://127.0.0.1:18744',browser=await chromium.launch(process.env.MADAR_CHROMIUM_PATH?{executablePath:process.env.MADAR_CHROMIUM_PATH,headless:true}:{channel:process.env.BROWSER_CHANNEL===''?undefined:process.env.BROWSER_CHANNEL||'msedge',headless:true});
const page=await browser.newPage({viewport:{width:1440,height:1000}}),checks=[],errors=[];
page.on('pageerror',e=>errors.push(e.message));
const check=async(name,fn)=>{await fn();checks.push({name,passed:true});console.log('PASS '+name);};
await page.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
try{
 await page.goto(origin,{waitUntil:'networkidle'});await page.locator('#page-content').getByRole('button',{name:'ورود به پنل',exact:true}).click();await page.locator('#auth-mode').selectOption('static');await page.locator('#auth-input').fill('local-admin');await page.locator('#auth-form button[type=submit]').click();await page.locator('.server-name, .server-card').first().waitFor();
 await check('Server timeline loads on demand, isolates the selected account and distinguishes empty and failed reads',async()=>{
  const routeMask='**/api/operation?*serverId=*';
  const replies=Array.from({length:6},()=>Promise.withResolvers());
  let count=0;
  await page.route(routeMask,async route=>{
    await route.fulfill(await replies[count++].promise);
  });
  await page.locator('[data-action=detail]').first().click();
  const drawer=page.locator('#detail-dialog');
  const tab=drawer.getByRole('button',{name:'تاریخچهٔ عملیات',exact:true});
  assert.equal(await tab.count(),1,'server detail must offer a timeline tab');
  const [req]=await Promise.all([page.waitForRequest(routeMask),tab.click()]);
  const panel=drawer.locator('[data-server-timeline]');
  await panel.getByRole('status').waitFor();
  assert.equal(req.method(),'GET');
  assert.deepEqual(Object.fromEntries(new URL(req.url()).searchParams),{providerId:'dc_local',serverId:'42'});
  replies[0].resolve({json:{ok:true,complete:true,nextCursor:'by-date-then-id',operations:[
    {id:'receipt-selected',providerId:'dc_local',serverId:'42',action:'reboot',state:'accepted',source:'telegram',at:'2026-12-01T12:34:56.000Z'},
    {id:'other-account',providerId:'dc_other',serverId:'42',action:'reboot',state:'succeeded'}
  ]}});
  await panel.getByText('receipt-selected',{exact:true}).waitFor();
  assert.match(await panel.innerText(),/پذیرفته‌شده/);
  assert.match(await panel.innerText(),/تلگرام/);
  assert.equal(await panel.locator('time').getAttribute('datetime'),'2026-12-01T12:34:56.000Z');
  assert.doesNotMatch(await panel.innerText(),/other-account/);
  const more=panel.getByRole('button',{name:'رسیدهای قدیمی‌تر',exact:true});
  const [continued]=await Promise.all([page.waitForRequest(routeMask),more.click({timeout:1500})]);
  assert.deepEqual(Object.fromEntries(new URL(continued.url()).searchParams),{providerId:'dc_local',serverId:'42',cursor:'by-date-then-id'});
  replies[1].resolve({status:503,json:{error:true}});
  await panel.getByRole('alert').waitFor();
  assert.match(await panel.innerText(),/receipt-selected/,'a failed next page keeps already loaded receipts');
  await more.click();
  replies[2].resolve({json:{ok:true,complete:true,nextCursor:null,operations:[
    {id:'receipt-older',providerId:'dc_local',serverId:'42',action:'shutdown',state:'succeeded'}
  ]}});
  await panel.getByText('receipt-older',{exact:true}).waitFor();
  assert.match(await panel.innerText(),/receipt-selected/);
  assert.equal(await more.count(),0);
  assert.equal(await panel.locator('a:focus').innerText(),'receipt-older');
  const refresh=panel.getByRole('button',{name:'تازه‌سازی تاریخچه'});
  await refresh.click();replies[3].resolve({status:503,json:{error:true}});
  await panel.getByRole('alert').waitFor();
  assert.doesNotMatch(await panel.innerText(),/رسیدی ثبت نشده/);
  await refresh.click();replies[4].resolve({json:{ok:true,complete:false,nextCursor:null,operations:[]}});
  await panel.getByText(/بخشی از رسیدها بررسی شد/).waitFor();
  assert.doesNotMatch(await panel.innerText(),/رسیدی ثبت نشده/);
  await refresh.click();replies[5].resolve({json:{ok:true,operations:[]}});
  await panel.getByText(/رسیدی ثبت نشده/).waitFor();
  await page.keyboard.press('Escape');
  await page.unroute(routeMask);
  assert.equal(count,6);
 });
 await check('U01 selected regional monthly/hourly quote is readable before consent',async()=>{
 const regions=[{s:'fra1',n:'Frankfurt',location:{countryCode:'DE',cityName:'Frankfurt',flag:'🇩🇪'}},{s:'nyc1',n:'New York',location:{countryCode:'US',cityName:'New York',flag:'🇺🇸'}}];
 const images=[{s:'ubuntu',n:'Ubuntu'}];
 const createImages=[...images,{s:'fedora-new',n:'Fedora Cloud',family:'Fedora',rg:['fra1'],minDiskGB:50},...Array.from({length:7},(_,i)=>({s:'debian-'+i,n:'Debian '+i,family:'Debian'}))];
 const sizes=[{s:'basic',n:'Basic | $6/mo',f:'r',p:6,ph:.009,d:25,rg:['fra1','nyc1'],regionPrices:{fra1:{monthly:8,hourly:.012},nyc1:{monthly:10,hourly:.016}}},{s:'large',n:'Large',f:'d',d:80,p:20,ph:.03}];
 await page.route('**/api/catalog?*',route=>route.fulfill({json:{ok:true,catalogs:{do:{source:'fixture-region-price',regions,images,createImages,sizes}}}}));
 await page.getByRole('button',{name:'سرور جدید',exact:true}).click();await page.locator('#create-provider').selectOption('dc_local');await page.locator('#create-size option').first().waitFor({state:'attached'});
 const quote=page.locator('#create-review');
 assert.match(await quote.innerText(),/8\.00 USD/);
 assert.match(await quote.innerText(),/0\.0120 USD/);
 assert.doesNotMatch(await quote.innerText(),/6\.00 USD/);
 assert.match(await page.locator('#create-size').innerText(),/Basic.*8\.00.*0\.0120/);
 assert.doesNotMatch(await quote.innerText(),/\$6\/mo/);
 assert.ok(await quote.evaluate(node=>Boolean(node.compareDocumentPosition(document.querySelector('[name=confirm]')) & Node.DOCUMENT_POSITION_FOLLOWING)));
 await page.locator('#create-region').selectOption('nyc1');
 assert.match(await quote.innerText(),/10\.00 USD/);
 assert.match(await quote.innerText(),/0\.0160 USD/);
 });
 await check('Create form filters official images by region and disk on desktop and mobile and clears changed consent',async()=>{
   for(const viewport of [{width:1440,height:1000},{width:390,height:844}]){
     await page.setViewportSize(viewport);
     const image=page.locator('#create-image'), search=page.locator('#create-image-search');
     const region=page.locator('#create-region'), size=page.locator('#create-size');
     const flagFont=await region.evaluate(async select=>{
       const faces=await document.fonts.load('16px "Twemoji Country Flags"','🇩🇪');
       return faces.some(face=>face.status==='loaded') && getComputedStyle(select).fontFamily.includes('Twemoji Country Flags');
     });
     assert.ok(flagFont,'country flags render with the bundled font');
     assert.match(await region.locator('optgroup').first().getAttribute('label'),/آلمان/);
     assert.match(await region.locator('option[value=fra1]').innerText(),/🇩🇪.*Frankfurt.*fra1/);
     assert.deepEqual(await size.locator('optgroup').evaluateAll(groups=>groups.map(g=>g.label)),['پایهٔ استاندارد','پردازندهٔ اختصاصی']);
     assert.equal(await size.locator('option').first().getAttribute('dir'),'rtl');
     await region.selectOption('fra1');
     await size.focus();
     await page.keyboard.press('End');
     assert.equal(await size.inputValue(),'large');
     assert.match(await page.locator('#create-plan-name').innerText(),/Large/);
     assert.match(await page.locator('#create-plan-rate').innerText(),/20\.00/);
     await search.fill('fedora');
     assert.equal(await image.inputValue(),'fedora-new');
     assert.match(await page.locator('#create-review').innerText(),/Fedora/);
     await page.locator('[name=confirm]').check();
     await region.selectOption('nyc1');
     assert.equal(await page.locator('[name=confirm]').isChecked(),false);
     assert.equal(await page.locator('#create-submit').isDisabled(),true);
     assert.match(await page.locator('#create-image-status').innerText(),/نتیجه‌ای پیدا نشد/);
     await region.selectOption('fra1');
     await size.selectOption('basic');
     assert.equal(await image.isDisabled(),true);
     await search.fill('');
     assert.equal(await image.inputValue(),'ubuntu');
     assert.equal(await page.locator('#create-submit').isEnabled(),true);
     assert.ok(await page.locator('#create-dialog').evaluate(n=>n.scrollWidth<=n.clientWidth+1));
   }
   await page.setViewportSize({width:1440,height:1000});
 });

 await check('DO omits passwords and offers a retry after a safe rejection',async()=>{
 let posted=0;await page.route('**/api/create-server',route=>{posted++;assert.equal('password' in route.request().postDataJSON(),false);return route.fulfill({status:400,json:{ok:false,error:true,operationId:route.request().headers()['idempotency-key'],operationState:'failed',safeToRetry:true}});});
 await page.locator('#create-name').fill('test-fixture');assert.equal(await page.locator('#create-password').count(),0);await page.locator('[name=confirm]').check();await page.getByRole('button',{name:'ارسال ساخت یک‌باره'}).click();

 await page.waitForFunction(()=>document.getElementById('toast').textContent.includes('پذیرفته نشد'));assert.equal(posted,1);
 await page.getByRole('button',{name:'سرور جدید',exact:true}).click();assert.equal(await page.locator('#create-provider option[value=dc_local]').count(),1);await page.keyboard.press('Escape');
 });
 const data=await (await page.request.get(origin+'/api/servers',{headers:{'X-Auth-Key':'local-admin'}})).json();
 await check('Linode region changes exclude unavailable plans and explain unknown inventory',async()=>{
   await page.route('**/api/servers',route=>route.fulfill({json:{...data,providers:[...data.providers,{id:'dc_ln',type:'linode',name:'Linode Local'}]}}));
   await page.locator('#refresh-button').click();
   await page.waitForFunction(()=>!document.getElementById('refresh-button').disabled);
   const catalog={source:'fixture',regions:[{s:'eu-central',n:'Frankfurt'},{s:'nl-ams',n:'Amsterdam'}],sizes:['basic','premium','gpu'].map(s=>({s,n:s,p:10,f:{basic:'s',premium:'p',gpu:'u'}[s]})),hourlySizes:[{s:'dedicated-hourly',n:'Dedicated | $1.5/h',ph:1.5,p:null}],images:[{s:'linode/debian12',n:'Debian 12'}]};
   const handler=route=>{
     const region=new URL(route.request().url()).searchParams.get('region');
     return route.fulfill({json:region ? {ok:true,availability:region==='eu-central'?{available:['basic','dedicated-hourly'],unavailable:['gpu']}:null}:{ok:true,catalogs:{linode:catalog}}});
   };
   await page.route('**/api/catalog?*',handler);
   await page.getByRole('button',{name:'سرور جدید',exact:true}).click();
   await page.locator('#create-provider').selectOption('dc_ln');
   await page.locator('#create-size option[value="basic"]').waitFor({state:'attached'});
   assert.equal(await page.locator('#create-size option[value="gpu"]').count(),0);
   assert.deepEqual(await page.locator('#create-size optgroup').evaluateAll(groups=>groups.map(g=>g.label)),['پردازندهٔ اشتراکی','پردازندهٔ پریمیوم','سایر پلن‌ها']);
   assert.match(await page.locator('#create-size option[value="premium"]').innerText(),/موجودی تأیید نشده/);
   await page.locator('#create-size').selectOption('dedicated-hourly');
   assert.match(await page.locator('#create-review').innerText(),/اعلام نشده/);
   assert.match(await page.locator('#create-review').innerText(),/1\.5000 USD/);
   await page.locator('#create-region').selectOption('nl-ams');
   await page.locator('#create-size option[value="gpu"]').waitFor({state:'attached'});
   assert.match(await page.locator('#create-plan-status').innerText(),/استعلام.*پاسخ نداد/);
   await page.keyboard.press('Escape');
   await page.unroute('**/api/catalog?*',handler);
   await page.unroute('**/api/servers');
 });

 await check('RTL server table contains long traffic notes, names and dates at desktop, tablet and phone widths',async()=>{
   const coverage={percent:99.51,coveredSeconds:324334,requestedSeconds:325911,validSampleCount:4031};
   const record={...data.servers[0],name:'Server-Node-'+'Milan1234567890'.repeat(5),regionName:'Frankfurt 1',
     trafficMeta:{...data.servers[0].trafficMeta,reasonMessage:'فقط بخشی از بازه پوشش زمانی در این ماه دارد. '.repeat(3),
       coverage,creationCoverage:{status:'known',coverage,periodStart:'2026-12-01T00:00:00.000Z'}}};
   const handler=route=>route.fulfill({json:{...data,servers:[record]}});
   await page.route('**/api/servers',handler);
   await page.locator('#refresh-button').click();
   await page.waitForFunction(()=>!document.getElementById('refresh-button').disabled);
   await page.locator('#desktop-nav [data-page=servers]').click();
   await page.getByRole('button',{name:'نمای جدول',exact:true}).click();
   const wrapper=page.locator('.fleet-inventory .server-table');
   await wrapper.getByRole('button',{name:new RegExp('Server-Node-')}).waitFor();
   for(const width of [1536,1280,1024,768,390,320]){
     await page.setViewportSize({width,height:900});
     const overflowing=await wrapper.evaluate(w=>{
       if(w.scrollWidth>w.clientWidth+1)return 'table';
       for(const cell of w.querySelectorAll('tbody td')){
         if(!cell.getClientRects().length)continue;
         const bounds=cell.getBoundingClientRect();
         const walker=document.createTreeWalker(cell,NodeFilter.SHOW_TEXT);
         while(walker.nextNode()){
           const range=document.createRange();
           range.selectNodeContents(walker.currentNode);
           if([...range.getClientRects()].some(r=>r.width && (r.left<bounds.left-2 || r.right>bounds.right+2)))return cell.className;
         }
       }
       return null;
     });
     assert.equal(overflowing,null,'overflow at '+width);
   }
   await page.setViewportSize({width:1440,height:1000});
   await page.unroute('**/api/servers',handler);
   await page.locator('#refresh-button').click();
   await page.waitForFunction(()=>!document.getElementById('refresh-button').disabled);
 });

 await check('U02 open drawer refreshes together with inventory snapshot',async()=>{
 await page.locator('#desktop-nav [data-page=servers]').click();await page.getByRole('button',{name:'نمای جدول',exact:true}).click();let release;const gate=new Promise(resolve=>release=resolve);await page.route('**/api/servers',async route=>{await gate;await route.fulfill({json:{...data,servers:[{...data.servers[0],trafficUsedGB:42,trafficMeta:{...data.servers[0].trafficMeta,reasonMessage:'UPDATED-STABILITY-MARKER'}}]}});});
 await page.locator('#refresh-button').click();await page.locator('.server-name, .server-card').first().click();await page.getByRole('button',{name:'شبکه و مصرف',exact:true}).click();assert.ok(!(await page.locator('#detail-dialog').innerText()).includes('UPDATED-STABILITY-MARKER'));release();await page.waitForFunction(()=>!document.getElementById('refresh-button').disabled);
 assert.match(await page.locator('#page-content').innerText(),/UPDATED-STABILITY-MARKER/);assert.match(await page.locator('#detail-dialog').innerText(),/UPDATED-STABILITY-MARKER/);await page.keyboard.press('Escape');await page.unroute('**/api/servers');
 });
 await check('R02 storage outage hides unavailable inventory and shows explicit error',async()=>{
 await page.route('**/api/servers',route=>route.fulfill({status:503,json:{ok:false,error:true,code:'STORAGE_UNAVAILABLE',requestId:'fixture-storage-error'}}));await page.locator('#refresh-button').click();await page.waitForFunction(()=>!document.getElementById('refresh-button').disabled);
 assert.equal(await page.locator('.server-name, .server-card').count(),0);assert.match(await page.locator('#page-content [role=alert]').innerText(),/servers/);await page.unroute('**/api/servers');await page.locator('#refresh-button').click();await page.waitForFunction(()=>!document.getElementById('refresh-button').disabled);
 });
 await check('U02 removed resource safely closes drawer after complete refresh',async()=>{
 await page.locator('.server-name, .server-card').click();await page.route('**/api/servers',route=>route.fulfill({json:{...data,servers:[],count:0}}));await page.keyboard.press('Escape');
 // Open while the in-flight list is still visible, reproducing the original race.
 let release;const gate=new Promise(resolve=>release=resolve);await page.unroute('**/api/servers');await page.route('**/api/servers',async route=>{await gate;await route.fulfill({json:{...data,servers:[],count:0}});}); await page.locator('#refresh-button').click();await page.locator('.server-name, .server-card').click();release();await page.waitForFunction(()=>!document.getElementById('refresh-button').disabled);assert.equal(await page.locator('#detail-dialog').evaluate(n=>n.open),false);
 });
 await check('Vazirmatn self-hosted webfont loads cleanly under CSP without external font network calls',async()=>{
  await page.unroute('**/api/servers');await page.locator('#refresh-button').click();await page.waitForFunction(()=>!document.getElementById('refresh-button').disabled);
  const fontOk=await page.evaluate(async()=>{await document.fonts.ready;return document.fonts.check('14px Vazirmatn');});
  assert.equal(fontOk,true);
  const bodyFont=await page.evaluate(()=>getComputedStyle(document.body).fontFamily);
  assert.match(bodyFont,/Vazirmatn/i);
  // A background refresh can replace the list between locating handles
  // and measuring them. Select and read live nodes in one browser task.
  await page.locator('.server-name strong').first().waitFor({state:'attached'});
  const weights=await page.evaluate(()=>Object.fromEntries(Array.from(
   document.querySelectorAll('#page-title, .server-name strong, .server-name small'),
   node=>[node.id||node.tagName.toLowerCase(),{family:getComputedStyle(node).fontFamily,weight:getComputedStyle(node).fontWeight}]
  )));
  assert.ok(weights.strong&&weights.small,'Expected both server name and metadata');
  assert.equal(weights['page-title'].weight,'700');
  assert.equal(weights.strong.weight,'700');
  assert.equal(weights.small.weight,'400');
  assert.ok(Object.values(weights).every(({family})=>/^["']?Vazirmatn/i.test(family)));
 });
 await check('Read-only receipt reconciliation updates receipt badge and displays provider evidence in drawer and operations without unlocking unknown',async()=>{
let submitted;
  await page.route('**/api/action',route=>{submitted=route.request().postDataJSON();return route.fulfill({status:202,json:{ok:true,operationState:'accepted',operationId:route.request().headers()['idempotency-key']}});});
  await page.locator('.server-name, .server-card').first().click();await page.getByRole('button',{name:'راه‌اندازی مجدد',exact:true}).click();await page.getByRole('button',{name:'تأیید و ارسال یک‌باره'}).click();
  await page.waitForFunction(()=>document.getElementById('toast').textContent.includes('پذیرفته'));
  assert.equal(await page.locator('[data-detail-receipt]').count(),1);
  assert.match(await page.locator('[data-detail-receipt]').innerText(),/هنوز بررسی نشده/);
  await page.route('**/api/operation?*',route=>route.fulfill({json:{ok:true,operation:{providerId:submitted.providerId,serverId:submitted.serverId,id:new URL(route.request().url()).searchParams.get('id'),state:'accepted',reconciliation:{outcome:'succeeded',checkedAt:'2026-10-16T00:00:00Z',evidence:{kind:'do-action',actionId:101,status:'completed'}}}}}));
  await page.locator('[data-detail-receipt]').getByRole('button',{name:'استعلام فقط‌خواندنی رسید',exact:true}).click();
  await page.waitForFunction(()=>document.getElementById('toast').textContent.includes('تکمیل عملیات با شواهد ارائه‌دهنده تأیید شد'));
  assert.match(await page.locator('[data-detail-receipt]').innerText(),/تکمیل‌شده \(شواهد provider\)/);
  assert.match(await page.locator('[data-detail-receipt]').innerText(),/DO action #101 \(completed\)/);
  assert.ok(await page.getByRole('button',{name:'راه‌اندازی مجدد',exact:true}).isEnabled());
  await page.keyboard.press('Escape');
  await page.locator('#desktop-nav [data-page=operations]').click();
  assert.match(await page.locator('#page-content').innerText(),/تکمیل‌شده \(شواهد provider\)/);
  assert.match(await page.locator('#page-content').innerText(),/DO action #101 \(completed\)/);
  await page.unroute('**/api/action');await page.unroute('**/api/operation?*');
 });
 await check('Snapshot and resize enforce provider power state, catalog plans, safety lock and drawer receipt probe',async()=>{
  const posts=[];
  await page.route('**/api/action',route=>{posts.push({body:route.request().postDataJSON(),headers:route.request().headers()});return route.fulfill({status:202,json:{ok:true,operationState:'accepted',operationId:route.request().headers()['idempotency-key']}});});
  await page.route('**/api/catalog?*',route=>route.fulfill({json:{ok:true,catalogs:{do:{source:'fixture-resize',regions:[{s:'fra1',n:'Frankfurt'}],images:[{s:'ubuntu',n:'Ubuntu'}],sizes:[{s:'s-1vcpu-1gb',n:'Basic 1GB',p:6,ph:.009,rg:['fra1']},{s:'s-2vcpu-4gb',n:'Basic 4GB',p:24,ph:.036,rg:['fra1'],regionPrices:{fra1:{monthly:24,hourly:.036}}}]}}}}));
  // Active DO droplet cannot snapshot or resize until status==='off'
  await page.locator('#desktop-nav [data-page=servers]').click();
  await page.route('**/api/servers',route=>route.fulfill({json:{...data,servers:[{...data.servers[0],id:'88',name:'do-active-88',status:'active',rawState:'active'},{...data.servers[0],id:'89',name:'do-off-89',status:'off',rawState:'off'},{...data.servers[0],id:'90',name:'do-off-90',status:'off',rawState:'off'}]}}));
  await page.locator('#refresh-button').click();await page.waitForFunction(()=>!document.getElementById('refresh-button').disabled);
  await page.locator('.server-name, .server-card').nth(0).click();
  assert.equal(await page.locator('#detail-dialog [data-verb="snapshot"]').isDisabled(),true);
  assert.equal(await page.locator('#detail-dialog [data-verb="resize"]').isDisabled(),true);
  await page.keyboard.press('Escape');
  // Off DO droplet can create snapshot and gets locked + receipt in drawer
  await page.locator('.server-name, .server-card').nth(1).click();
  assert.equal(await page.locator('#detail-dialog [data-verb="snapshot"]').isDisabled(),false);
  await page.locator('#detail-dialog [data-verb="snapshot"]').click();
  await page.locator('#action-param').fill('bad name!');
  await page.locator('#action-submit').click();
  assert.equal(posts.length,0);
  assert.match(await page.locator('#action-error').innerText(),/نام اسنپ‌شات معتبر نیست/);
  await page.locator('#action-param').fill('snap-do-89');
  await page.locator('#action-submit').click();
  await page.waitForFunction(()=>document.getElementById('toast').textContent.includes('پذیرفته'));
  assert.equal(posts.length,1);
  assert.equal(posts[0].body.action,'snapshot');
  assert.equal(posts[0].body.param,'snap-do-89');
  assert.equal(posts[0].body.serverId,'89');
  assert.equal(await page.locator('#detail-dialog [data-verb="snapshot"]').isDisabled(),true);
  assert.match(await page.locator('[data-detail-receipt]').innerText(),/snap-do-89/);
  await page.keyboard.press('Escape');
  // Off DO droplet can resize using catalog target plan (excluding current plan)
  await page.locator('.server-name, .server-card').nth(2).click();
  assert.equal(await page.locator('#detail-dialog [data-verb="resize"]').isDisabled(),false);
  await page.locator('#detail-dialog [data-verb="resize"]').click();
  await page.locator('#action-param option').first().waitFor({state:'attached'});
  assert.equal(await page.locator('#action-param option[value="s-1vcpu-1gb"]').count(),0);
  assert.equal(await page.locator('#action-param').inputValue(),'s-2vcpu-4gb');
  await page.locator('#action-submit').click();
  await page.waitForFunction(()=>document.getElementById('toast').textContent.includes('پذیرفته'));
  assert.equal(posts.length,2);
  assert.equal(posts[1].body.action,'resize');
  assert.equal(posts[1].body.param,'s-2vcpu-4gb');
  assert.equal(posts[1].body.serverId,'90');
  assert.equal(await page.locator('#detail-dialog [data-verb="resize"]').isDisabled(),true);
  assert.match(await page.locator('[data-detail-receipt]').innerText(),/s-2vcpu-4gb/);
  await page.keyboard.press('Escape');
  await page.unroute('**/api/action');await page.unroute('**/api/catalog?*');await page.unroute('**/api/servers');
 });
 await check('Snapshots tab (snaps + backup toggle), rebuild, rename, DO and Linode password_reset, persistent history, safe web ack and SSH key provisioning',async()=>{
  const posts=[];
  await page.route('**/api/action',async route=>{
   const b=route.request().postDataJSON();
   posts.push({url:route.request().url(),body:b,headers:route.request().headers()});
   if(b.action==='snaps')return route.fulfill({status:200,json:{ok:true,snapshots:[{id:'snap-42-1',name:'fixture-snap-01',created_at:'2026-10-14T10:00:00Z',status:'available',minDiskGB:25}]}});
   return route.fulfill({status:202,json:{ok:true,operationState:'accepted',operationId:route.request().headers()['idempotency-key']}});
  });
  await page.route('**/api/catalog?*',route=>route.fulfill({json:{ok:true,catalogs:{do:{source:'fixture-cat',regions:[{s:'fra1',n:'Frankfurt'}],images:[{s:'ubuntu-24-04-x64',n:'Ubuntu 24.04'}],sizes:[{s:'s-1vcpu-1gb',n:'Basic 1GB',p:6,ph:.009,rg:['fra1']}]},linode:{source:'fixture-ln',regions:[{s:'nl-ams',n:'Amsterdam'}],images:[{s:'linode/ubuntu24.04',n:'Ubuntu 24.04 LTS'}],sizes:[{s:'g6-standard-1',n:'Linode 2GB',p:12,ph:.018,rg:['nl-ams']}]}}}}));
  await page.route('**/api/operation',route=>{
   const u=new URL(route.request().url());
   if(!u.searchParams.get('id'))return route.fulfill({json:{ok:true,operations:[{id:'persisted-unknown-99',providerId:'dc_local',serverId:'94',action:'shutdown',state:'unknown',dispatchedAt:'2026-10-19T00:00:00Z',reconciliation:null,reviewed:false}]}});
   return route.fulfill({json:{ok:true,operation:{id:'persisted-unknown-99',providerId:'dc_local',serverId:'94',action:'shutdown',state:'unknown',reconciliation:{outcome:'succeeded',reviewReady:true,checkedAt:'2026-10-19T00:05:00Z',evidence:{kind:'do-action',actionId:777,status:'completed'}},reviewed:false}}});
  });
  await page.route('**/api/operation?*id=*',route=>route.fulfill({json:{ok:true,operation:{id:'persisted-unknown-99',providerId:'dc_local',serverId:'94',action:'shutdown',state:'unknown',reconciliation:{outcome:'succeeded',reviewReady:true,checkedAt:'2026-10-19T00:05:00Z',evidence:{kind:'do-action',actionId:777,status:'completed'}},reviewed:false}}}));
  let ackCalls=0;
  await page.route('**/api/operation/ack',route=>{ackCalls++;return route.fulfill({status:200,json:{ok:true,acknowledged:true,operationId:'persisted-unknown-99'}});});
  await page.route('**/api/servers',route=>route.fulfill({json:{...data,providers:[{id:'dc_local',type:'do',name:'DO Local'},{id:'dc_ln',type:'linode',name:'Linode Local'}],operationWarnings:[{id:'persisted-unknown-99',providerId:'dc_local',serverId:'94',state:'unknown',warning:'Operation interrupted'}],servers:[
   {...data.servers[0],id:'91',name:'do-snap-91',status:'active',rawState:'active',backups:false},
   {...data.servers[0],id:'92',name:'do-rename-92',status:'active',rawState:'active',backups:true},
   {...data.servers[0],id:'93',provider:'linode',providerId:'dc_ln',providerName:'Linode Local',name:'ln-rebuild-93',status:'off',rawState:'offline',backups:false},
   {...data.servers[0],id:'94',name:'do-locked-94',status:'off',rawState:'off',backups:false},
   {...data.servers[0],id:'95',provider:'linode',providerId:'dc_ln',providerName:'Linode Local',name:'ln-pw-95',status:'off',rawState:'offline',backups:false},
   {...data.servers[0],id:'96',name:'do-pw-96',status:'active',rawState:'active',backups:false}
  ]}}));
  await page.locator('#refresh-button').click();await page.waitForFunction(()=>!document.getElementById('refresh-button').disabled);
  await page.locator('#desktop-nav [data-page=servers]').click();
  // 1. Snaps tab loads snapshots list and enables auto-backup
  await page.locator('.server-name, .server-card').nth(0).click();
  await page.locator('#detail-dialog [data-tab="snaps"]').click();
  await page.waitForFunction(()=>document.querySelector('[data-snaps-panel]')?.textContent.includes('fixture-snap-01'));
  assert.match(await page.locator('[data-snaps-panel]').innerText(),/fixture-snap-01/);
  assert.equal(posts.filter(p=>p.body.action==='snaps').length,1);
  await page.locator('[data-snaps-panel] [data-verb="enable_backups"]').click();
  await page.locator('#action-submit').click();
  await page.waitForFunction(()=>document.getElementById('toast').textContent.includes('پذیرفته'));
  assert.equal(posts.at(-1).body.action,'enable_backups');
  await page.keyboard.press('Escape');
  // 2. Rename validates hostname and dispatches
  await page.locator('.server-name, .server-card').nth(1).click();
  await page.locator('#detail-dialog [data-verb="rename"]').click();
  await page.locator('#action-param').fill(' do-rename-92 ');
  await page.locator('#action-submit').click();
  assert.match(await page.locator('#action-error').innerText(),/متفاوت از نام فعلی/);
  await page.locator('#action-param').fill('do-renamed-ok');
  await page.locator('#action-submit').click();
  await page.waitForFunction(()=>document.getElementById('toast').textContent.includes('پذیرفته'));
  assert.equal(posts.at(-1).body.action,'rename');
  assert.equal(posts.at(-1).body.param,'do-renamed-ok');
  await page.keyboard.press('Escape');
  // 3. Linode rebuild validates confirmName + password + image from catalog and scrubs secret
  await page.locator('.server-name, .server-card').nth(2).click();
  await page.locator('#detail-dialog [data-verb="rebuild"]').click();
  await page.locator('#action-param option').first().waitFor({state:'attached'});
  await page.locator('#action-password').fill('RebuildPass123!');
  await page.locator('#confirm-name').fill('ln-rebuild-93');
  await page.locator('#action-submit').click();
  await page.waitForFunction(()=>document.getElementById('toast').textContent.includes('پذیرفته'));
  assert.equal(posts.at(-1).body.action,'rebuild');
  assert.equal(posts.at(-1).body.param,'linode/ubuntu24.04');
  assert.equal(posts.at(-1).body.password,'RebuildPass123!');
  assert.ok(!(await page.locator('body').innerText()).includes('RebuildPass123!'));
  await page.keyboard.press('Escape');
  // 4. DO password_reset needs no secret (provider emails it) and never sends a password
  await page.locator('.server-name, .server-card',{hasText:'do-pw-96'}).click();
  await page.locator('#detail-dialog [data-verb="password_reset"]').click();
  assert.match(await page.locator('#confirm-dialog').innerText(),/ایمیل صاحب حساب/);
  assert.equal(await page.locator('#action-password').count(),0);
  await page.locator('#action-submit').click();
  await page.waitForFunction(()=>document.getElementById('toast').textContent.includes('پذیرفته'));
  assert.equal(posts.at(-1).body.action,'password_reset');
  assert.equal(posts.at(-1).body.serverId,'96');
  assert.equal('password' in posts.at(-1).body,false);
  await page.keyboard.press('Escape');
  // 5. Linode password_reset requires an off host and a valid root password, secret never rendered
  await page.locator('.server-name, .server-card',{hasText:'ln-pw-95'}).click();
  await page.locator('#detail-dialog [data-verb="password_reset"]').click();
  const before=posts.length;
  await page.locator('#action-password').fill('CancelledPass123');
  await page.keyboard.press('Escape');
  await page.locator('#action-password').waitFor({state:'detached'});
  await page.locator('#detail-dialog [data-verb="password_reset"]').click();
  assert.equal(await page.locator('#action-password').inputValue(),'');
  await page.locator('#action-password').fill('abcdefghijkl');
  await page.locator('#action-submit').click();
  assert.equal(posts.length,before);
  assert.match(await page.locator('#action-error').innerText(),/رمز: 12 تا 64 نویسه/);
  assert.equal(await page.locator('#action-password').inputValue(),'abcdefghijkl');
  await page.locator('#action-password').fill('ResetPass12345');
  await page.locator('#action-submit').click();
  await page.waitForFunction(()=>document.getElementById('toast').textContent.includes('پذیرفته'));
  assert.equal(posts.at(-1).body.action,'password_reset');
  assert.equal(posts.at(-1).body.serverId,'95');
  assert.equal(posts.at(-1).body.password,'ResetPass12345');
  assert.ok(!(await page.locator('body').innerText()).includes('ResetPass12345'));
  await page.keyboard.press('Escape');
  // 6. Persistent operation history + safe web ack gated on reconciliation + exact operationId
  await page.locator('#desktop-nav [data-page=operations]').click();
  await page.waitForFunction(()=>document.getElementById('page-content')?.textContent.includes('persisted-unknown-99'));
  assert.match(await page.locator('#page-content').innerText(),/persisted-unknown-99/);
  const ackBtn=page.locator('[data-action="prepare-ack"]').first();
  assert.equal(await ackBtn.isDisabled(),true);
  await page.getByRole('button',{name:'استعلام رسید',exact:true}).last().click();
  await page.waitForFunction(()=>!document.querySelector('[data-action="prepare-ack"]').disabled);
  await ackBtn.click();
  await page.locator('#ack-operation-id').fill('wrong');
  await page.locator('#ack-form button[type="submit"]').click();
  assert.equal(ackCalls,0);
  await page.locator('#ack-operation-id').fill('persisted-unknown-99');
  await page.locator('#ack-form button[type="submit"]').click();
  await page.waitForFunction(()=>document.getElementById('toast').textContent.includes('قفل نتیجهٔ نامعلوم برداشته شد'));
  assert.equal(ackCalls,1);
  // 7. SSH-key-first provisioning validates OpenSSH public key and sends sshPublicKey
  const createPosts=[];
  await page.route('**/api/create-server',route=>{createPosts.push(route.request().postDataJSON());return route.fulfill({status:202,json:{ok:true,operationState:'accepted',operationId:route.request().headers()['idempotency-key'],count:1,requested:1}});});
  await page.locator('#desktop-nav [data-page="servers"]').click();
  await page.getByRole('button',{name:'سرور جدید',exact:true}).click();
  await page.locator('#create-provider').selectOption('dc_ln');
  await page.locator('#create-ssh-key').waitFor();
  await page.locator('#create-name').fill('ln-ssh-node');
  await page.locator('[name="confirm"]').check();
  const submit=page.getByRole('button',{name:'ارسال ساخت یک‌باره'});
  await submit.click();
  assert.match(await page.locator('#create-error').innerText(),/کلید عمومی SSH یا رمز/);
  await page.locator('#create-password').fill('Fixture:Password123');
  await submit.click();
  assert.equal(createPosts.length,0);
  assert.equal(await page.locator('#create-password').inputValue(),'Fixture:Password123');
  assert.match(await page.locator('#create-error').innerText(),/فقط حروف/);
  await page.locator('#create-password').fill('ValidPass123456!');
  await page.locator('#create-ssh-key').fill('invalid-ssh-key');
  await page.locator('[name="confirm"]').check();
  await page.getByRole('button',{name:'ارسال ساخت یک‌باره'}).click();
  assert.equal(createPosts.length,0);
  assert.match(await page.locator('#create-error').innerText(),/کلید عمومی SSH معتبر نیست/);
  const validSsh='ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl ops@madar';
  await page.locator('#create-password').fill('');
  await page.locator('#create-ssh-key').fill(validSsh);
  await page.getByRole('button',{name:'ارسال ساخت یک‌باره'}).click();
  await page.waitForFunction(()=>document.getElementById('toast').textContent.includes('نتیجهٔ ساخت'));
  assert.equal(createPosts.length,1);
  assert.equal(createPosts[0].sshPublicKey,validSsh);
  assert.equal('password' in createPosts[0],false);
  await page.unroute('**/api/action');await page.unroute('**/api/catalog?*');await page.unroute('**/api/operation');await page.unroute('**/api/operation?*id=*');await page.unroute('**/api/operation/ack');await page.unroute('**/api/servers');await page.unroute('**/api/create-server');
 });
 assert.deepEqual(errors,[]);
}finally{await fs.writeFile(new URL('./stability-browser-results.json',import.meta.url),JSON.stringify({checks,errors,scope:'Actual Edge UI; loopback workerd and bounded fixture JSON; no live cloud'},null,2)+'\n');await browser.close();}
await import('./inventory-browser-test.mjs');
