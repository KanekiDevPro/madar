import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {chromium} from '../release/node_modules/playwright/index.mjs';

const origin = process.env.MADAR_PREVIEW_ORIGIN || 'http://127.0.0.1:18744';
const html = await readFile(new URL('../release/dist/dashboard.html', import.meta.url), 'utf8');
const browser = await chromium.launch(process.env.MADAR_CHROMIUM_PATH?{executablePath:process.env.MADAR_CHROMIUM_PATH,headless:true}:{channel:process.env.BROWSER_CHANNEL === '' ? undefined : process.env.BROWSER_CHANNEL || 'msedge'});
const page = await browser.newPage({viewport:{width:1440,height:1000}});
const first = {id:'dc_one',type:'do',name:'حساب اول',group:'one'};
const second = {id:'dc_two',type:'linode',name:'حساب دوم',group:'two'};
const read = (account,status,at,reason=null) => ({...account,status,reason,attemptedAt:'2026-10-01T'+at+':00:00.000Z'});
const server = (account,name,region) => ({provider:account.type,providerId:account.id,providerName:account.name,id:'42',name,region,regionName:region,status:'active'});
const pack = (accountReads,servers) => ({ok:true,accountReads,servers,providers:accountReads.filter(r=>r.status!=='unavailable'),operationWarnings:[],partialProviders:accountReads.filter(r=>r.reason).map(r=>({providerId:r.id,reason:r.reason}))});
const initial = read(first,'complete','01'), healthy = read(second,'complete','01');
const other = server(second,'other-account','us-east');
let full = pack([initial,healthy],[server(first,'first-server','fra1'),other]), scoped, gate;
let favoritesUnavailable = false;
const favoriteAlias = 'نام‌کوتاه <img src=invalid> ' + 'x'.repeat(22);
const requests = [];
const nav = name => page.locator('#desktop-nav [data-page="'+name+'"]').click();
const refresh = async () => { await page.locator('#refresh-button').click(); await page.waitForFunction(()=>!document.getElementById('refresh-button').disabled); };
const account = page.locator('[data-account-read="dc_one"]');
const completedAt = () => account.locator('[data-last-complete] time').getAttribute('datetime');
const retry = () => account.getByRole('button');
const rows = page.locator('.server-name, .server-card');
const login = async (mode = 'static') => {
  await page.locator('#page-content').getByRole('button',{name:'ورود به پنل',exact:true}).click();
  await page.locator('#auth-mode').selectOption(mode);
  await page.locator('#auth-input').fill(mode === 'static' ? 'local-admin' : '123456');
  await page.locator('#auth-form button[type=submit]').click();
  await page.locator('.provider-item').first().waitFor();
};
try {
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === '/') return route.fulfill({contentType:'text/html; charset=utf-8',body:html});
    requests.push(url.pathname+url.search);
    if (url.pathname === '/api/servers') {
      if (!url.search) return route.fulfill({json:full});
      assert.equal(url.searchParams.get('providerId'),first.id);
      const result = scoped;
      if (gate) await gate;
      return route.fulfill({json:result}).catch(()=>{});
    }
    if (url.pathname === '/api/auth') return route.fulfill({json:{ok:true,authenticated:true,role:'admin'}});
    if (url.pathname === '/api/bootstrap') return route.fulfill({json:{ok:true,session:'sess_favorites_fixture'}});
    if (url.pathname === '/api/favorites') return favoritesUnavailable
      ? route.fulfill({status:503,json:{ok:false}})
      : route.fulfill({json:{ok:true,items:[{providerId:first.id,serverId:'42',alias:favoriteAlias}]}});
    return route.fulfill({json:{ok:true,audit:[],prefs:{},views:[],scopes:[]}});
  });
  await page.goto(origin);
  await login();
  await nav('servers');
  await page.locator('[data-filter="do"]').click();
  await page.locator('.fleet-controls > summary').click();
  await page.locator('[data-fleet-filter="account"]').selectOption(first.id);
  await page.locator('[data-fleet-filter="region"]').selectOption('fra1');
  await page.locator('input[data-select]').last().check();
  full = pack([read(first,'unavailable','02','permission-denied'),healthy],[other]);
  await refresh();
  assert.equal(await page.locator('[data-fleet-filter="account"]').inputValue(),first.id);
  assert.equal(await page.locator('[data-fleet-filter="region"]').inputValue(),'fra1');
  assert.match(await page.locator('[data-fleet-filter="account"] option:checked').innerText(),/حساب اول.*در دسترس نیست/);
  assert.equal(await page.locator('[data-filter="do"]').getAttribute('aria-pressed'),'true');
  assert.equal(await rows.count(),0);
  await page.getByRole('button',{name:'نمایش همهٔ حساب‌ها و مناطق'}).click();
  assert.equal(await rows.count(),1);
  assert.equal(await page.locator('input[data-select]:checked').count(),0);

  await nav('overview');
  assert.match(await account.innerText(),/دسترسی.*رد/);
  assert.equal(await completedAt(),initial.attemptedAt);
  for (const width of [320,390,1440]) {
    await page.setViewportSize({width,height:900});
    const layout=await account.evaluate(node=>{
      const bounds=node.getBoundingClientRect();
      const lines=[...node.querySelectorAll('.provider-info small')].map(n=>n.getBoundingClientRect());
      const action=node.querySelector('button').getBoundingClientRect();
      return {fits:bounds.left>=0&&bounds.right<=innerWidth&&action.left>=bounds.left-1&&action.right<=bounds.right+1,
        separated:lines.every((line,i)=>!i||line.top>=lines[i-1].bottom-1)};
    });
    assert.deepEqual(layout,{fits:true,separated:true},'account details are readable at '+width+'px');
  }
  const before = requests.length;
  scoped = pack([read(first,'partial','03','partial-pages')],[server(first,'current-page','fra1')]);
  await retry().click();
  await page.waitForFunction(()=>document.querySelector('[data-account-read="dc_one"]')?.textContent.includes('ناقص'));
  assert.deepEqual(requests.slice(before),['/api/servers?providerId=dc_one']);
  assert.equal(await completedAt(),initial.attemptedAt);
  assert.equal(await rows.count(),2);
  assert.match((await rows.allTextContents()).join(' '),/current-page/);
  assert.match((await rows.allTextContents()).join(' '),/other-account/);

  scoped = pack([read(first,'complete','04')],[]);
  await retry().click();
  await page.waitForFunction(()=>document.querySelector('[data-account-read="dc_one"] [data-last-complete] time')?.getAttribute('datetime')?.includes('T04:'));
  assert.equal(await rows.count(),1);
  assert.equal(await completedAt(),scoped.accountReads[0].attemptedAt);

  let release;
  gate = new Promise(resolve=>release=resolve);
  scoped = pack([read(first,'complete','05')],[server(first,'late-response','fra1')]);
  await Promise.all([page.waitForRequest(req=>req.url().includes('providerId=dc_one')),retry().click()]);
  assert.equal(await retry().isDisabled(),true);
  full = pack([read(first,'unavailable','06','read-failed'),healthy],[other]);
  await refresh();
  release();
  gate=null;
  await page.waitForLoadState('networkidle');
  assert.equal(await rows.count(),1);
  assert.equal(await completedAt(),'2026-10-01T04:00:00.000Z');
  assert.doesNotMatch(await page.locator('#page-content').innerText(),/late-response/);
  scoped = pack([read({...first,group:second.group},'complete','07')],[server(first,'alias-copy','us-east')]);
  await retry().click();
  await account.locator('button[data-account="dc_two"]').waitFor();
  assert.equal(await rows.count(),1);
  assert.match(await account.innerText(),/همان حساب/);
  assert.equal(await account.locator('button').getAttribute('data-account'),second.id);
  // A new sign-in can use the Worker's confirmed timestamp without reusing the previous session.
  full=pack([{...read(first,'unavailable','08','permission-denied'),lastCompleteAt:'2026-09-29T04:00:00.000Z'},healthy],[other]);
  await page.reload();
  await login();
  assert.equal(await completedAt(),'2026-09-29T04:00:00.000Z');
  console.log('PASS selected scope, confirmed reads, one-account retry, aliases and superseded replies');

  assert.equal(requests.includes('/api/favorites'),false,'static login does not read Telegram favorites');
  full=pack([initial,healthy],[server(first,'first-server','fra1'),other]);
  await page.reload();
  await login('password');
  await nav('servers');
  const favorite = page.locator('[data-bot-favorite]');
  const favoriteFilter = page.locator('[data-favorites-filter]');
  await favorite.waitFor();
  assert.match(await favorite.innerText(),/نام‌کوتاه <img src=invalid>/);
  assert.equal(await favorite.locator('img').count(),0);
  assert.equal(await rows.count(),2,'same-ID server on the other account remains unpinned');
  const search = page.locator('#fleet-search');
  await search.fill('نام‌کوتاه');
  assert.equal(await rows.count(),1,'search matches the Telegram alias');
  await search.fill('');
  await favoriteFilter.check();
  assert.equal(await rows.count(),1);
  for (const width of [320,390,1440]) {
    await page.setViewportSize({width,height:900});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth),true);
  }
  await page.getByRole('button',{name:'نمای جدول',exact:true}).click();
  await favorite.waitFor();
  assert.equal(await rows.count(),1);
  favoritesUnavailable = true;
  await refresh();
  await page.waitForFunction(()=>document.querySelector('[data-favorites-status]')?.textContent.includes('خواندن علاقه‌مندی‌ها ممکن نشد.'));
  assert.equal(await favoriteFilter.isChecked(),true,'a failed read does not broaden the filter');
  assert.equal(await rows.count(),0);
  await favoriteFilter.uncheck();
  assert.equal(await rows.count(),2,'ordinary inventory stays available');
  await page.goto(origin+'/?check=static-favorites');
  await login();
  await nav('servers');
  assert.equal(await favorite.count(),0);
  assert.equal(await favoriteFilter.count(),0);
  console.log('PASS Telegram favorites are private to the session, searchable and explicitly unavailable on request failure');
} finally { await browser.close(); }
