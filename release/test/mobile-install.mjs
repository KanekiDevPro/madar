import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { environment,context } from './helpers.mjs';
import worker from '../dist/deploy/worker.mjs';
import './block-external-fetch.mjs';

// A secure, in-memory browser origin backed by the packaged Worker. Nothing
// is installed on the host. The native install prompt is outside this test.
const env=environment();
const origin=env.APP_ORIGIN;
const browser=await chromium.launch({headless:true,...(process.env.MADAR_CHROMIUM_PATH?
  {executablePath:process.env.MADAR_CHROMIUM_PATH}:process.env.BROWSER_CHANNEL?{channel:process.env.BROWSER_CHANNEL}:{})});
try{
 const ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
 let offline=false;
 const seen=new Set(), errors=[];
 await ctx.route('**/*',async route=>{
   const request=route.request();
   const url=new URL(request.url());
   if(url.origin!==origin||offline)return route.abort();
   seen.add(url.pathname);
   const reply=await worker.fetch(new Request(url,{method:request.method(),headers:request.headers(),body:request.postDataBuffer()}),env,context);
   return route.fulfill({status:reply.status,headers:Object.fromEntries(reply.headers),body:Buffer.from(await reply.arrayBuffer())});
 });
 const page=await ctx.newPage();
 page.setDefaultTimeout(8000);
 page.on('pageerror',e=>errors.push(e.message));
 await page.goto(origin);
 await page.getByRole('heading',{name:'ورود به مدار',exact:true}).waitFor();
 await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
 const manifest=await page.evaluate(async()=>{
   const m=await (await fetch(document.querySelector('link[rel=manifest]').href)).json();
   const images=await Promise.all(m.icons.map(async i=>{const img=new Image();img.src=i.src;await img.decode();return img.naturalWidth;}));
   return {dir:m.dir,scope:m.scope,start:m.start_url,display:m.display,images};
 });
 assert.equal(manifest.dir,'rtl');assert.equal(manifest.display,'standalone');
 assert.equal(manifest.scope,'/');assert.equal(manifest.start,'/');
 for(const size of [192,512])assert.ok(manifest.images.includes(size));
 assert.ok(seen.has('/sw.js'));
 const panel=page.locator('[data-install-panel]');
 const installButton=panel.getByRole('button');
 assert.equal(await panel.count(),1);
 const prompt=outcome=>page.evaluate(outcome=>{
   const event=new Event('beforeinstallprompt',{cancelable:true});
   Object.assign(event,{
     prompt(){ window.promptCalls=(window.promptCalls||0)+1; if(outcome==='error')throw Error('mock'); },
     userChoice:Promise.resolve({outcome})
   });
   return !window.dispatchEvent(event);
 },outcome);
 // An OS prompt can remain open. Repeated taps must not start another install.
 await page.evaluate(()=>{
   const event=new Event('beforeinstallprompt',{cancelable:true});
   Object.assign(event,{prompt(){window.waitingCalls=(window.waitingCalls||0)+1;},
     userChoice:new Promise(resolve=>{window.finishInstall=()=>resolve({outcome:'dismissed'});})});
   window.dispatchEvent(event);
 });
 await installButton.focus();
 await page.keyboard.press('Enter');
 assert.equal(await installButton.getAttribute('aria-disabled'),'true');
 assert.equal(await panel.getAttribute('aria-busy'),'true');
 await page.keyboard.press('Enter');
 assert.equal(await page.evaluate(()=>window.waitingCalls),1);
 await page.evaluate(()=>window.finishInstall());
 await panel.getByRole('status').filter({hasText:'لغو'}).waitFor();
 assert.notEqual(await panel.getAttribute('aria-busy'),'true');
 assert.ok(await prompt('dismissed'));
 await installButton.focus();
 await page.keyboard.press('Enter');
 await panel.getByRole('status').filter({hasText:'لغو'}).waitFor();
 assert.equal(await panel.getByRole('status').evaluate(el=>el===document.activeElement),true);
 assert.equal(await installButton.count(),0);
 await page.locator('[data-locale-toggle]').click();
 assert.match(await panel.ariaSnapshot(),/Installation dismissed/);
 assert.ok(await prompt('error'));
 await installButton.click();
 await panel.getByText('Check installation in the browser menu.').waitFor();
 assert.ok(await prompt('accepted'));
 await installButton.click();
 await panel.getByText('Installation accepted.').waitFor();
 assert.equal(await page.evaluate(()=>window.promptCalls),3);
 await page.evaluate(()=>window.dispatchEvent(new Event('appinstalled')));
 assert.equal(await installButton.count(),0);
 assert.equal(await prompt('dismissed'),false);
 await page.locator('[data-locale-toggle]').click();
 const standalone=await ctx.newPage();
 await standalone.addInitScript(()=>Object.defineProperty(navigator,'standalone',{value:true}));
 await standalone.goto(origin);
 await standalone.getByRole('heading',{name:'ورود به مدار',exact:true}).waitFor();
 assert.equal(await standalone.locator('[data-install-panel]').count(),0);
 await standalone.close();
 const apple=await ctx.newPage();
 await apple.addInitScript(()=>Object.defineProperty(navigator,'standalone',{value:false}));
 await apple.goto(origin);
 await apple.getByText(/اشتراک‌گذاری/).first().waitFor({timeout:3000});
 await apple.close();
 offline=true;
 const fallback=await page.reload({waitUntil:'domcontentloaded'});
 assert.equal(fallback.status(),503);
 await page.getByRole('link',{name:'Retry'}).waitFor();
 await page.getByRole('heading',{name:'ارتباط قطع است'}).waitFor();
 assert.equal(await page.evaluate(async()=>(await caches.keys()).length),0);
 offline=false;
 await page.getByRole('link',{name:'تلاش دوباره'}).click();
 await page.getByRole('heading',{name:'ورود به مدار',exact:true}).waitFor();
 assert.deepEqual(errors,[]);
 console.log('PASS mobile manifest, icons, controlled offline fallback, no cached panel and reconnect');
} finally {await browser.close();}
