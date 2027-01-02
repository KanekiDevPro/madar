import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

// Usage: node ui-prototype/panel-matrix-test.mjs [--html path/to/dashboard.html]
// BROWSER_ENGINES selects comma-separated engines. MADAR_MATRIX_FLEET_SIZE enables timing.
const { values } = parseArgs({ options: { html: { type: 'string' } } });
const validEngines = ['chromium', 'firefox', 'webkit'];
const engines = [...new Set((process.env.BROWSER_ENGINES ?? validEngines.join(',')).split(',').map(value => value.trim()).filter(Boolean))];
assert(engines.length && engines.every(engine => validEngines.includes(engine)), 'BROWSER_ENGINES must contain chromium, firefox or webkit');
const fleetSize = Number(process.env.MADAR_MATRIX_FLEET_SIZE || 0);
assert(Number.isInteger(fleetSize) && (fleetSize === 0 || (fleetSize >= 100 && fleetSize <= 5000)), 'MADAR_MATRIX_FLEET_SIZE must be 0 or an integer from 100 to 5000');

// Slow, isolated runners can split cases. Default runs always use the entire suite.
const shard = process.env.MADAR_MATRIX_SHARD ?? '1/1';
const [part, parts] = shard.split('/').map(Number);
assert(/^[1-9]\d*\/[1-9]\d*$/.test(shard) && part <= parts && parts <= 10, 'Invalid MADAR_MATRIX_SHARD, expected i/n with 1 <= i <= n <= 10');
const slow = process.env.MADAR_MATRIX_SLOW === '1';
const artifactPath = values.html ?? process.env.MADAR_PANEL_HTML;
const artifact = artifactPath ? resolve(artifactPath) : fileURLToPath(new URL('./connected-dist/dashboard.html', import.meta.url));
const html = await readFile(artifact, 'utf8');
const script = html.match(/<script>([\s\S]*?)<\/script>/)?.[1];
assert(script, 'The built connected dashboard must contain its bundled script');
const scriptHash = createHash('sha256').update(script).digest('base64');
assert(html.includes(`script-src 'sha256-${scriptHash}'`), 'The HTML CSP must authorize the exact built script');
const playwrightModule = process.env.MADAR_PLAYWRIGHT_MODULE;
const playwright = await import(playwrightModule
  ? pathToFileURL(resolve(playwrightModule)).href
  : new URL('../release/node_modules/playwright/index.mjs', import.meta.url).href);

// Playwright fulfills every HTTP request from memory. No listening server or
// provider credentials are required, and unmatched requests fail closed.
const origin = 'http://localhost:18746';
const credentials = { admin: 'matrix-test-admin', viewer: 'matrix-test-viewer' };
const bootstrapInput = 'matrix-one-time-link';
const bootstrapSession = 'sess_matrix_session';
const hostile = '<img src="/matrix-never-load" onerror="window.matrixInjected=true">';
const recordedFailure = 'matrix-inventory-upstream-503';
const widths = [320, 390, 768, 1024, 1440, 1920];
const normalPages = ['overview', 'servers', 'traffic', 'billing', 'operations', 'alerts', 'settings'];
const providers = [
  { id: 'dc_matrix_first', name: 'Matrix DO One', type: 'do' },
  { id: 'dc_matrix_second', name: 'Matrix DO Two', type: 'do' },
  { id: 'dc_matrix_aws', name: 'Matrix AWS', type: 'aws' },
  { id: 'dc_matrix_linode', name: 'Matrix Linode', type: 'linode' },
];
const sample = {
  id: '42', name: 'matrix-first', providerId: providers[0].id, provider: 'do', providerName: providers[0].name,
  region: 'fra1', regionName: 'Frankfurt', ip: '192.0.2.13', distro: 'Ubuntu', status: 'active', rawState: 'active',
  vcpu: 2, ram: 4, price: null, trafficUsedGB: 0,
  trafficMeta: { inputUnit: 'Mbps', source: 'DO Monitoring', status: 'partial', reason: 'partial-coverage',
    coverage: { requestedSeconds: 1000, coveredSeconds: 800, percent: 80, validSampleCount: 5 } },
};
const servers = [
  sample,
  { ...sample, name: 'matrix-second', providerId: providers[1].id, providerName: providers[1].name, ip: '192.0.2.14' },
  { ...sample, id: 'i-matrix', name: 'matrix-transition', providerId: providers[2].id, provider: 'aws', providerName: providers[2].name,
    status: 'pending', rawState: 'stopping', ip: null, trafficUsedGB: null, trafficMeta: null },
  { ...sample, id: '84', name: hostile, providerId: providers[3].id, provider: 'linode', providerName: providers[3].name, trafficMeta: null },
];

async function installFixture(context, inventory = servers) {
  const fixture = { requests: [], violations: [], inventoryStatus: 200, recordedFailure: false, actionStatus: 202 };
  await context.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    const reject = reason => {
      fixture.violations.push(`${method} ${url.origin}${url.pathname} ${reason}`);
      return route.abort('blockedbyclient');
    };
    if (url.origin !== origin) return reject('outside fixture origin');
    if (url.pathname === '/' && method === 'GET') {
      return route.fulfill({ contentType: 'text/html; charset=utf-8', body: html });
    }
    if (url.pathname === '/favicon.ico' && method === 'GET') return route.fulfill({ status: 204 });
    if (!url.pathname.startsWith('/api/')) return reject('unexpected resource');

    const key = request.headers()['x-auth-key'];
    const idempotency = request.headers()['idempotency-key'];
    const body = request.postDataJSON();
    fixture.requests.push({ method, path: url.pathname, key, idempotency, body });
    if ([...url.searchParams.keys()].some(name => /key|token|session|bootstrap|password/i.test(name))) {
      return reject('credential in API URL');
    }
    if (request.headers().cookie) return reject('unexpected credential cookie');

    const reply = (json, status = 200) => route.fulfill({ json, status, headers: { 'cache-control': 'no-store' } });
    const endpoint = `${method} ${url.pathname}`;
    if (endpoint === 'POST /api/bootstrap') {
      if (key || body?.bootstrap !== bootstrapInput) return reject('unexpected bootstrap request');
      return reply({ ok: true, session: bootstrapSession, expiresAt: Date.now() + 60_000 });
    }
    const role = key === credentials.admin || key === bootstrapSession ? 'admin' : key === credentials.viewer ? 'viewer' : null;
    if (!role) {
      if (endpoint === 'GET /api/auth') return reply({ ok: false }, 401);
      return reject('missing verified fixture credential');
    }
    if (role !== 'admin' && ['/api/backup/status', '/api/intake', '/api/create-server'].includes(url.pathname)) {
      return reject('viewer requested an admin route');
    }

    switch (endpoint) {
      case 'GET /api/auth': return reply({ ok: true, authenticated: true, role });
      case 'GET /api/servers':
        if (fixture.inventoryStatus !== 200) return reply({ ok: false, message: hostile }, fixture.inventoryStatus);
        return reply({ ok: true, servers: inventory, providers:inventory.length?providers:[], operationWarnings: [],
          ...(fixture.recordedFailure ? { lastError: { context: 'matrix-inventory', message: `${recordedFailure} ${hostile}`, at: Date.now() } } : {}) });
      case 'GET /api/workspace': return reply({ ok: true, labels: [], templates: [] });
      case 'GET /api/operator-access':
        return role === 'admin' ? reply({ ok: true, grants: [], requests: [] }) : reject('viewer requested operator access');
      case 'GET /api/account-reports': return reply({ ok: true, accounts: [] });
      case 'GET /api/audit': return reply({ ok: true, audit: [] });
      case 'GET /api/prefs': return reply({ ok: true, prefs: { views: [], density: 'comfortable' }, updatedAt: null, revision: '0' });
      case 'GET /api/connections':
        if(key!==bootstrapSession)return reject('expected Telegram sign-in');
        return reply({ok:true,revision:'a'.repeat(64),legacy:1,sessions:[{created:Date.now(),current:true,expires:Date.now()+60000}],accounts:[{id:'dc_local',name:'Demo',type:'do'}],regions:['us-east-1']});
      case 'POST /api/connections/update':
        if(key!==bootstrapSession)return reject('expected Telegram sign-in');
        return reply(body.action==='add'?{ok:true,bot:'fixture_bot'}:{ok:true});
      case 'GET /api/favorites':
        if (key !== bootstrapSession) return reject('favorites require the Telegram fixture session');
        return reply({ ok: true, items: [] });
      case 'GET /api/billing':
        return reply({ ok: true, billing: { accounts: [{ provider: 'do', providerId: providers[0].id,
          providerName: providers[0].name, mtdUsage: 12.34, balance: 20, currency: 'USD', periodKind: 'calendar-mtd',
          periodStart: '2026-11-01', freshness: { fetchedAt: Date.now() } }] } });
      case 'GET /api/operation': return reply({ ok: true, operations: [] });
      case 'GET /api/intake': return reply({ ok: true, intakes: [] });
      case 'GET /api/backup/status': return reply({ ok: true, coverage: 'complete', rpoMs: 86_400_000, scopes: [] });
      case 'POST /api/revoke': return reply({ ok: true, revoked: key === bootstrapSession });
      case 'POST /api/action':
        if (body?.action === 'snaps' && !idempotency) return reply({ ok: true, snapshots: [] });
        if (role !== 'admin' || body?.action !== 'shutdown') return reject('unexpected provider operation');
        return fixture.actionStatus === 202
          ? reply({ ok: true, operationState: 'accepted', operationId: idempotency }, 202)
          : reply({ ok: false, unknown: true, operationState: 'unknown' }, fixture.actionStatus);
      default: return reject('unrecognized fixture API');
    }
  });
  return fixture;
}

const pageContent = page => page.locator('#page-content');
const serverLink = (page, name) => pageContent(page).locator('[data-action="detail"]').filter({ hasText: name });
const loginButton = page => pageContent(page).locator('button[data-action="login"]');
const refreshButton = page => page.locator('#refresh-button');
const newServerButton = page => page.locator('#new-server-button');
const authDialog = page => page.locator('#auth-dialog');
const actionRequests = fixture => fixture.requests.filter(request => request.path === '/api/action' && request.body?.action !== 'snaps');

async function signIn(page, credential, { failure = false, empty = false } = {}) {
  if (!(await authDialog(page).isVisible())) await loginButton(page).click();
  if(failure)await authDialog(page).locator('#auth-input').fill('dummy-before-switch');
  await authDialog(page).locator('#auth-mode').selectOption('static');
  if(failure)assert.equal(await authDialog(page).locator('#auth-input').inputValue(),'');
  await authDialog(page).locator('#auth-input').fill(credential);
  await authDialog(page).locator('button[type="submit"]').click();
  if (failure) {
    await page.waitForFunction(() => document.querySelector('#auth-error')?.textContent.trim());
    assert.equal(await authDialog(page).locator('#auth-input').inputValue(), '');
    assert.equal(await authDialog(page).locator('#auth-mode').inputValue(),'static');
    assert.equal(await page.evaluate(()=>document.activeElement.id),'auth-input');
    assert.equal(await authDialog(page).locator('#auth-input').getAttribute('aria-invalid'),'true');
    return;
  }
  await authDialog(page).waitFor({ state: 'hidden' });
  if(empty)await page.locator('[data-first-account]').waitFor();
  else await serverLink(page, 'matrix-first').waitFor();
}

async function navigate(page, name) {
  const desktop = page.locator(`#desktop-nav [data-page="${name}"]`);
  if (await desktop.isVisible()) {
    await desktop.click();
  } else {
    await page.locator('button[data-action="menu"]').click();
    await page.locator(`#mobile-nav [data-page="${name}"]`).click();
  }
  // The navigation updates focus even when the target page is already active.
  await page.waitForFunction(() => document.activeElement?.id === 'page-title');
}

async function checkLayout(page, label) {
  const dimensions = await page.evaluate(() => {
    const { clientWidth, scrollWidth } = document.documentElement;
    const modal = document.querySelector('dialog[open]')?.getBoundingClientRect();
    return { clientWidth, scrollWidth, modalLeft: modal?.left, modalRight: modal?.right };
  });
  assert(dimensions.scrollWidth <= dimensions.clientWidth + 1, `${label} document width ${dimensions.scrollWidth} exceeds ${dimensions.clientWidth}`);
  if (dimensions.modalLeft != null) {
    assert(dimensions.modalLeft >= -1 && dimensions.modalRight <= dimensions.clientWidth + 1, `${label} dialog extends beyond the viewport`);
  }
}

async function switchTheme(page, theme) {
  if ((await page.locator('html').getAttribute('data-theme') || 'light') !== theme) await page.locator('#theme-button').click();
  assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme), theme);
}

async function checkNoCredentialPersistence(page, values = Object.values(credentials)) {
  const storage = await page.evaluate(() => [
    ...Object.entries(localStorage).flat(), ...Object.entries(sessionStorage).flat(), document.cookie,
  ].join('\n'));
  const dom = await page.locator('html').innerHTML();
  for (const value of values) {
    assert(!`${page.url()}\n${storage}\n${dom}`.includes(value), 'fixture credential leaked into URL, browser storage, cookie or DOM');
  }
}

// GPU compositing can change a few antialiased edge pixels by one RGB level.
// Reject geometry, alpha, larger colour changes and widespread differences.
async function sameDialog(page,before,after){
  if(before.equals(after))return true;
  return page.evaluate(async images=>{
    async function decode(data){
      const bytes=Uint8Array.from(atob(data),c=>c.charCodeAt(0));
      const image=await createImageBitmap(new Blob([bytes],{type:'image/png'}));
      const canvas=document.createElement('canvas');
      canvas.width=image.width;
      canvas.height=image.height;
      const ctx=canvas.getContext('2d');
      ctx.drawImage(image,0,0);
      image.close();
      return ctx.getImageData(0,0,canvas.width,canvas.height);
    }
    const [a,b]=await Promise.all(images.map(decode));
    if(a.width!==b.width||a.height!==b.height)return false;
    let changed=0;
    for(let i=0;i<a.data.length;i+=4){
      if(a.data[i+3]!==b.data[i+3])return false;
      const delta=Math.max(...[0,1,2].map(k=>Math.abs(a.data[i+k]-b.data[i+k])));
      if(delta>1||(delta===1&&++changed>32))return false;
    }
    return true;
  },[before.toString('base64'),after.toString('base64')]);
}

async function firstVisit(page,fixture,width){
  // A 1280x720 viewport at 200% provides 640x360 CSS pixels.
  await page.setViewportSize({width,height:360});
  await page.goto(origin);
  // Cold WebKit can still be laying out the RTL page when the button first appears.
  const openLogin=async()=>{
    await loginButton(page).click({timeout:slow ? 150000 : 15000});
    await authDialog(page).waitFor({state:'visible'});
    await page.evaluate(async()=>{await document.fonts.ready;});
  };
  await openLogin();
  await checkLayout(page,'compact login');
  const capture=()=>authDialog(page).screenshot({animations:'disabled',caret:'hide'});
 const baseline=await capture();
  await page.keyboard.press('Escape');
  await authDialog(page).waitFor({state:'hidden'});
  await openLogin();
  const replay=await capture();
  assert(await sameDialog(page,baseline,replay),'login dialog changed after reopen');
  await signIn(page,credentials[width===640?'admin':'viewer'],{empty:true});
  const card=page.locator('[data-first-account]');
  assert.match(await card.innerText(),width===640?/افزودن حساب/:/از مدیر/);
  await card.locator('[data-guide]').click();
  await page.locator('dialog[open]').waitFor();
  await checkLayout(page,'guide');
  await page.keyboard.press('Escape');
  await page.locator('dialog[open]').waitFor({state:'hidden'});
  assert.equal(actionRequests(fixture).length,0);
}

async function checkCards(page,role){
  const rows=await page.locator('.dashboard-stack > .metrics').evaluateAll(groups=>
    groups.map(group=>Array.from(group.children,el=>{
      const {left,right,width,top,bottom}=el.getBoundingClientRect();
      return {left,right,width,top,bottom,border:getComputedStyle(el).borderRadius};
    })));
  assert.equal(rows.length,2);
  for(const cards of rows){
    assert.equal(cards.length,cards===rows[0]&&role==='viewer'?3:4);
    cards.forEach((a,i)=>{
      assert(a.width>0 && a.border!=='0px');
      if(cards.length===3&&i===2&&a.top>cards[0].top){
        assert(Math.abs(a.width-(Math.max(...cards.slice(0,2).map(c=>c.right))-Math.min(...cards.slice(0,2).map(c=>c.left))))<2);
      }else assert(Math.abs(a.width-cards[0].width)<2);
      if(role==='admin')assert(Math.abs(a.left-rows[1][i].left)<2);
      for(const b of cards.slice(i+1))assert(a.right<=b.left||b.right<=a.left||a.bottom<=b.top||b.bottom<=a.top,'overlapping cards');
    });
  }
}

async function responsive(page, fixture, width) {
  await page.goto(origin);
  await loginButton(page).waitFor();
  await page.evaluate(() => document.fonts.ready);
  assert.equal(await page.locator('html').getAttribute('dir'), 'rtl');
  assert.equal(await newServerButton(page).isDisabled(), true);
  assert.equal(fixture.requests.length, 0);
  await checkLayout(page, 'signed out');

  const role = [390, 1024, 1920].includes(width) ? 'admin' : 'viewer';
  await loginButton(page).click();
  await checkLayout(page, 'login dialog');
  await signIn(page, credentials[role]);
  assert.equal(await newServerButton(page).isDisabled(), role !== 'admin');
  assert.equal(fixture.requests.some(request => request.path === '/api/billing'), false, 'billing should be lazy');
  const pages = role === 'admin' ? [...normalPages, 'backups'] : normalPages;
  for (const theme of ['light', 'dark']) {
    await switchTheme(page, theme);
    for (const name of pages) {
      await navigate(page, name);
      if (name === 'traffic') await pageContent(page).getByText(providers[0].name, { exact: true }).first().waitFor();
      if (name === 'billing') await pageContent(page).getByText('12.34 USD', { exact: true }).waitFor();
      await checkLayout(page, `${theme} ${name}`);
      if(name==='settings'){
        assert.match(await page.locator('[data-session-scope]').innerText(),/رمز ثابت|static password/i);
        assert.equal(await page.locator('[data-action=account-security]').count(),0);
      }
      if(name==='overview')await checkCards(page,role);
      if (name === 'servers') {
        await serverLink(page, 'matrix-second').click();
        const detail = page.locator('#detail-dialog');
        await detail.getByRole('heading', { name: 'matrix-second' }).waitFor();
        assert((await detail.innerText()).includes(providers[1].id));
        await checkLayout(page, `${theme} detail`);
        await page.keyboard.press('Escape');
        await detail.waitFor({ state: 'hidden' });
      }
    }
  }
  if (role === 'viewer') {
    assert.equal(await page.locator('#desktop-nav [data-page="backups"], #mobile-nav [data-page="backups"]').count(), 0);
    assert(!fixture.requests.some(request => ['/api/backup/status', '/api/intake'].includes(request.path)));
  }
  assert.equal(actionRequests(fixture).length, 0);
  await checkNoCredentialPersistence(page);
}

async function viewerReadsAndErrors(page, fixture) {
  await page.goto(origin);
  await signIn(page, 'matrix-wrong-fixture-key', { failure: true });
  assert.deepEqual(fixture.requests.map(request => request.path), ['/api/auth']);
  await signIn(page, credentials.viewer);
  await navigate(page, 'servers');
  assert.equal(await newServerButton(page).isDisabled(), true);
  assert.equal(await newServerButton(page).getAttribute('aria-keyshortcuts'), null);
  await page.keyboard.press('n');
  assert.equal(await page.locator('#create-dialog').isVisible(), false);

  const search = page.locator('#fleet-search:visible, #global-search:visible, #mobile-search:visible');
  await page.keyboard.press('/');
  assert.equal(await search.evaluate(element => document.activeElement === element), true);
  await page.keyboard.press('t');
  assert.equal(await search.inputValue(), 't');
  assert.notEqual(await page.locator('html').getAttribute('data-theme'), 'dark');
  await search.fill('matrix-second');
  await serverLink(page, 'matrix-second').waitFor();
  await serverLink(page, 'matrix-first').waitFor({ state: 'hidden' });
  await search.fill('');
  await serverLink(page, hostile).waitFor();
  assert.equal(await pageContent(page).locator('img').count(), 0);
  assert.equal(await page.evaluate(() => window.matrixInjected), undefined);

  await page.locator('#page-title').focus();
  await page.keyboard.press('t');
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
  assert.equal(await page.locator('#palette-dialog, [data-action="palette"]').count(), 0);
  // WebKit can keep focus on the page landmark when a card is tapped.
  await page.locator('#main').focus();
  const opener = serverLink(page, 'matrix-second');
  await opener.click();
  const detail = page.locator('#detail-dialog');
  await detail.getByRole('heading', { name: 'matrix-second' }).waitFor();
  assert.equal(await detail.locator('[data-verb="shutdown"]').isDisabled(), true);
  await Promise.all([
    page.waitForResponse(response => response.url() === `${origin}/api/action`),
    detail.locator('[data-tab="snaps"]').click(),
  ]);
  const [snapshot] = fixture.requests.filter(request => request.body?.action === 'snaps');
  assert.deepEqual(snapshot.body, { providerId: providers[1].id, serverId: '42', action: 'snaps' });
  assert.equal(snapshot.idempotency, undefined);
  await page.keyboard.press('Escape');
  await detail.waitFor({ state: 'hidden' });
  await opener.and(page.locator(':focus')).waitFor({ state: 'attached' });

  fixture.recordedFailure = true;
  await refreshButton(page).click();
  const lastError = page.locator('[data-last-error]');
  await lastError.waitFor();
  assert((await lastError.innerText()).includes(recordedFailure));
  assert.equal(await lastError.locator('img').count(), 0);
  fixture.recordedFailure = false;
  fixture.inventoryStatus = 503;
  await refreshButton(page).click();
  await pageContent(page).getByRole('alert').first().waitFor();
  await serverLink(page, 'matrix-second').waitFor({ state: 'hidden' });
  fixture.inventoryStatus = 200;
  const recovered = page.waitForResponse(response => response.url() === `${origin}/api/servers` && response.ok());
  await refreshButton(page).click();
  await recovered;
  await pageContent(page).getByRole('alert').first().waitFor({ state: 'hidden' });
  await serverLink(page, 'matrix-second').waitFor();
  await lastError.waitFor({ state: 'hidden' });

  fixture.inventoryStatus = 401;
  await refreshButton(page).click();
  await loginButton(page).waitFor();
  assert.equal(await pageContent(page).locator('[data-action="detail"]').count(), 0);
  assert.equal(await newServerButton(page).isDisabled(), true);
  assert.equal(actionRequests(fixture).length, 0);
  await checkNoCredentialPersistence(page);
}

async function firstConnection(page,fixture) {
  await page.goto(origin+'/#bootstrap='+bootstrapInput+'&accounts');
  const dialog=page.locator('dialog[open]:has(#security-body)');
  await dialog.locator('[name=token]').waitFor();
  assert.equal(new URL(page.url()).hash,'#settings');
  assert.match(await page.locator('[data-session-scope]').innerText(),/تلگرام|Telegram/);
  const token='private-fixture-only';
  await dialog.locator('[name=token]').fill(token);
  await dialog.locator('form button').click();
  const link=dialog.locator('a[href^="https://t.me/"]');
  await link.waitFor();
  assert.equal(await link.getAttribute('href'),'https://t.me/fixture_bot?start=accounts');
  assert.equal(await dialog.locator('[name=token]').inputValue(),'');
  assert.equal(fixture.requests.filter(r=>r.path==='/api/connections/update').length,1);
  await checkNoCredentialPersistence(page,[bootstrapInput,bootstrapSession,token]);
  await page.keyboard.press('Escape');
  await dialog.waitFor({state:'detached'});
}

async function accountSecurity(page,fixture) {
  await page.goto(origin+'/#bootstrap='+bootstrapInput);
  await serverLink(page,'matrix-first').waitFor();
  await navigate(page,'settings');
  await page.locator('[data-action=account-security]').first().click();
  const dialog=page.locator('dialog[open]:has(#security-body)');
  const target=dialog.locator('[name=target]');
  const fixtureToken='offline-test-secret';
  const updates=()=>fixture.requests.filter(r=>r.path==='/api/connections/update').map(r=>r.body);
  await target.selectOption('dc_local');
  await dialog.locator('[name=token]').fill(fixtureToken);
  await dialog.locator('form button').click();
  await target.waitFor();
  assert.deepEqual(updates(),[{type:'do',providerId:'dc_local',action:'rotate',revision:'a'.repeat(64),token:fixtureToken}]);
  assert.equal(await dialog.locator('[name=token]').inputValue(),'');
  await checkNoCredentialPersistence(page,[fixtureToken]);
  assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await dialog.locator('[name=type]').selectOption('aws');
  assert.equal(await dialog.locator('input[type=password]').count(),2);
  page.once('dialog',d=>d.accept());
  await dialog.locator('button[value=others]').click();
  await target.waitFor();
  assert.deepEqual(updates()[1],{action:'others',revision:'a'.repeat(64)});
  await page.keyboard.press('Escape');
  await dialog.waitFor({state:'detached'});
}

async function adminOperationsAndBootstrap(page, fixture) {
  await page.goto(`${origin}/?key=matrix-undisclosed-query#bootstrap=${bootstrapInput}`);
  await serverLink(page, 'matrix-first').waitFor();
  assert.equal(new URL(page.url()).search + new URL(page.url()).hash, '', 'bootstrap and legacy URL credentials must be scrubbed after load');
  assert.deepEqual(fixture.requests.slice(0, 2).map(request => [request.path, request.key]), [
    ['/api/bootstrap', undefined], ['/api/auth', bootstrapSession],
  ]);
  await checkNoCredentialPersistence(page, [bootstrapInput, bootstrapSession, 'matrix-undisclosed-query']);
  await navigate(page, 'servers');
  await page.keyboard.press('n');
  const createDialog = page.locator('#create-dialog');
  await createDialog.waitFor();
  await page.keyboard.press('Escape');
  await createDialog.waitFor({ state: 'hidden' });

  const detail = page.locator('#detail-dialog');
  const actionForm = page.locator('#action-form');
  await serverLink(page, 'matrix-transition').click();
  assert.equal(await detail.locator('[data-verb="shutdown"]').isDisabled(), true);
  await page.keyboard.press('Escape');
  await serverLink(page, 'matrix-second').click();
  await detail.locator('[data-verb="shutdown"]').click();
  await actionForm.waitFor();
  await page.keyboard.press('Escape');
  await actionForm.waitFor({ state: 'hidden' });
  assert.equal(actionRequests(fixture).length, 0, 'cancel sent an operation');

  fixture.actionStatus = 503;
  await detail.locator('[data-verb="shutdown"]').click();
  await Promise.all([
    page.waitForResponse(response => response.url() === `${origin}/api/action` && response.status() === 503),
    actionForm.locator('button[type="submit"]').click(),
  ]);
  assert.equal(actionRequests(fixture).length, 1);
  const [operation] = actionRequests(fixture);
  assert.deepEqual(operation.body, { providerId: providers[1].id, serverId: '42', action: 'shutdown' });
  assert.match(operation.idempotency, /^[A-Za-z0-9_-]{8,64}$/);
  await detail.locator('[data-detail-receipt]').getByText(/نامعلوم/).first().waitFor();
  assert.equal(await detail.locator('[data-verb="shutdown"]').isDisabled(), true);
  await page.keyboard.press('Escape');

  fixture.actionStatus = 202;
  await serverLink(page, 'matrix-first').click();
  await detail.locator('[data-verb="shutdown"]').click();
  await Promise.all([
    page.waitForResponse(response => response.url() === `${origin}/api/action` && response.status() === 202),
    actionForm.locator('button[type="submit"]').click(),
  ]);
  const [, accepted] = actionRequests(fixture);
  assert.deepEqual(accepted.body, { providerId: providers[0].id, serverId: '42', action: 'shutdown' });
  assert.match(accepted.idempotency, /^[A-Za-z0-9_-]{8,64}$/);
  assert.notEqual(accepted.idempotency, operation.idempotency);
  await detail.locator('[data-detail-receipt]').getByText(/تکمیل تأیید نشده/).first().waitFor();
  await page.keyboard.press('Escape');
  await navigate(page, 'settings');
  await Promise.all([
    page.waitForResponse(response=>response.url()===origin+'/api/revoke'),
    page.locator('button[data-action="logout"]').click(),
  ]);
  await loginButton(page).waitFor();
  assert.equal(await pageContent(page).locator('[data-action="detail"]').count(), 0);
  assert.equal(fixture.requests.filter(request => request.path === '/api/revoke').length, 1);
  await checkNoCredentialPersistence(page, [bootstrapInput, bootstrapSession]);
}

const fleetName = index => `matrix-fleet-${String(index).padStart(5, '0')}`;
const millis = start => Math.round(performance.now() - start);

async function fleetSmoke(page) {
  await page.goto(origin);
  const start = performance.now();
  await signIn(page, credentials.viewer);
  const signInAndInventoryMs = millis(start);
  await navigate(page, 'servers');
  const searchStart = performance.now();
  const target = fleetName(fleetSize - 1);
  await page.locator('#fleet-search:visible, #global-search:visible, #mobile-search:visible').fill(target);
  await serverLink(page, target).waitFor();
  await serverLink(page, 'matrix-first').waitFor({ state: 'hidden' });
  const searchMs = millis(searchStart);
  await checkLayout(page, 'fleet search');
  return { serverCount: fleetSize, signInAndInventoryMs, searchMs };
}

async function scenario(browser, name, width, run, inventory) {
  const start = performance.now();
  const context = await browser.newContext({
    viewport: { width, height: width < 700 ? 844 : 1000 }, serviceWorkers: 'block', reducedMotion: 'reduce',
  });
  let fixture;
  try {
    fixture = await installFixture(context, inventory);
    const page = await context.newPage();
    page.setDefaultTimeout(slow ? 150000 : 6000);
    const runtimeErrors = [];
    page.on('pageerror', error => runtimeErrors.push(error.message));
    await page.addInitScript(() => {
      window.matrixCspViolations = [];
      document.addEventListener('securitypolicyviolation', event => window.matrixCspViolations.push(event.violatedDirective));
    });
    const metrics = await run(page, fixture, width);
    assert.deepEqual(fixture.violations, [], 'unexpected or off-origin requests');
    assert.deepEqual(runtimeErrors, [], 'uncaught browser errors');
    assert.deepEqual(await page.evaluate(() => window.matrixCspViolations), [], 'CSP violations');
    return { name, width, status: 'passed', ms: millis(start), ...metrics };
  } catch (error) {
    const violations = fixture?.violations.length ? { violations: fixture.violations } : {};
    return failed(name, error, { width, ms: millis(start), ...violations });
  } finally {
    await context.close();
  }
}

function failed(name, error, details = {}) {
  const lines = String(error.message).split('\n').map(line => line.trim()).filter(Boolean);
  const launchErrors = lines.filter(line => /\[err\].*error|<process did exit>/i.test(line));
  const summary = launchErrors.length ? [lines[0], ...launchErrors] : lines.slice(0, 4);
  return { name, status: 'failed', ...details, error: summary.join(' ').slice(0, 620) };
}

async function runEngine(engine) {
  let browser;
  try {
    browser = await playwright[engine].launch({...(slow ? {timeout:240000} : {}),headless:true,...(engine==='chromium'&&process.env.MADAR_CHROMIUM_PATH?{executablePath:process.env.MADAR_CHROMIUM_PATH}:{})});
    const cases = [];
    let index = 0;
    const run = async (...args) => {
      if (index++ % parts !== part - 1) return;
      const result = await scenario(browser, ...args);
      cases.push(result);
      if (slow) console.error(engine, result.name, result.width, result.status);
    };
    for(const width of [320,640])await run('first-visit-reopen',width,firstVisit,[]);
    for (const width of widths) await run('responsive-light-dark', width, responsive);
    await run('viewer-reads-keyboard-errors', 390, viewerReadsAndErrors);
    await run('first-account-return',390,firstConnection);
    await run('mobile-accounts-and-sessions',390,accountSecurity);
    await run('admin-bootstrap-cancel-idempotency', 1440, adminOperationsAndBootstrap);
    if (fleetSize) {
      const inventory = [sample, ...Array.from({ length: fleetSize - 1 }, (_, index) =>
        ({ ...sample, id: String(100 + index), name: fleetName(index + 1) }))];
      await run('large-fleet-timing', 1440, fleetSmoke, inventory);
    }
    return { engine, cases };
  } catch (error) {
    return { engine, cases: [failed('engine setup', error)] };
  } finally {
    await browser?.close();
  }
}

// Avoid competing for the same CI CPUs during the first layout of three cold engines.
const results = [];
for (const engine of engines) results.push(await runEngine(engine));
const cases = results.flatMap(result => result.cases);
const passed = cases.filter(result => result.status === 'passed').length;
console.log(JSON.stringify({ artifact, scriptHash, shard, passed, failed: cases.length - passed, results }, null, 2));
if (passed !== cases.length) process.exitCode = 1;
