import {chromium} from 'playwright';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
// Test the local demo only. No credentials or hosted services.
const origin=process.env.MADAR_PREVIEW_ORIGIN||'http://127.0.0.1:18744';
assert(/^http:\/\/127\.0\.0\.1:\d+$/.test(origin));
const preview=fileURLToPath(new URL('../../ui-prototype/connected-preview.mjs',import.meta.url));
const child=spawn(process.execPath,[preview,'--demo'],{stdio:['ignore','pipe','inherit']});
let browser;
try{
 await new Promise((resolve,reject)=>{child.stdout.once('data',resolve);child.once('error',reject);child.once('exit',()=>reject(new Error('Demo exited before startup')))});
 browser=await chromium.launch({executablePath:process.env.MADAR_CHROMIUM_PATH});
 const p=await browser.newPage({colorScheme:'light',viewport:{width:1440,height:1040}});
 p.setDefaultTimeout(12000);
 const errors=[];
 p.on('pageerror',e=>{console.log(e.message);errors.push(e.message)});
 await p.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
 await p.goto(origin,{waitUntil:'networkidle'});

 const source=await fs.readFile(new URL('../node_modules/axe-core/axe.min.js',import.meta.url),'utf8');
 await p.evaluate(source);
 const results=[];
 async function check(label){
   await p.evaluate(()=>document.fonts.ready);
   await p.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
   const layout=await p.evaluate(()=>({lang:document.documentElement.lang,dir:document.documentElement.dir,
     overflow:document.documentElement.scrollWidth>innerWidth}));
   assert.equal(layout.overflow,false,label+' viewport overflow');
   assert.equal(layout.dir,layout.lang==='en'?'ltr':'rtl',label+' direction');
   const rows=await p.evaluate(async()=> (await axe.run({runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']}})).violations.map(v=>[v.id,v.impact,v.nodes.length,v.nodes.slice(0,3).map(n=>[n.target,n.failureSummary])]));
   results.push({label,rows});
   if(rows.length)console.error(label,JSON.stringify(rows));
 }
 await check('landing');
 await p.locator('#page-content [data-action=login]').click();
 await check('dialog');
 const auth=p.getByRole('dialog',{name:'ورود به مدار'});
 assert.match(await auth.ariaSnapshot(),/combobox "روش ورود"/);
 for(const key of ['Tab','Tab','Shift+Tab','Shift+Tab','Shift+Tab']){
   await p.keyboard.press(key);
   assert.ok(await auth.evaluate(el=>el.contains(document.activeElement)),'Keyboard escaped sign-in dialog');
 }
 await p.keyboard.press('Escape');
 await auth.waitFor({state:'hidden'});
 assert.ok(await p.locator('#page-content [data-action=login]').evaluate(el=>el===document.activeElement));
 await p.keyboard.press('Enter');
 await auth.waitFor();
 await p.selectOption('#auth-mode','static');await p.fill('#auth-input','local-admin');await p.click('#auth-form button[type=submit]');
 await p.locator('.server-name, .server-card').first().waitFor({state:'attached'});
 for(const [language,theme] of [['fa','light'],['fa','dark'],['en','dark'],['en','light']]){
  if(await p.locator('html').getAttribute('lang')!==language)await p.click('[data-locale-toggle]');
  if((await p.locator('html').getAttribute('data-theme')||'light')!==theme)await p.click('#theme-button');
  const lang=language+'-'+theme;
  assert.equal(await p.locator('html').getAttribute('lang'),language);
  assert.equal(await p.locator('html').getAttribute('data-theme')||'light',theme);
  for(const name of ['overview','servers','billing','traffic','operations','alerts','backups','settings']){
    await p.click('#desktop-nav [data-page='+name+']');
    await p.waitForLoadState('networkidle');
    const current=p.locator('#desktop-nav [aria-current=page]');
    await current.waitFor({state:'visible'});
    assert.equal(await current.count(),1);
    assert.equal(await current.getAttribute('data-page'),name);
    await check(lang+'-'+name);
    // Wait for the responsive layout and the role tree to agree after resizing.
    const namedCurrent=current.and(p.getByRole('button',{name:/\S/})).and(p.locator('[data-page="'+name+'"]'));
    await namedCurrent.waitFor();
    // A late data refresh may detach the nav node during the snapshot. Reacquire
    // only on an empty tree. A non-empty but incorrectly labelled button still fails.
    let snapshot=await namedCurrent.ariaSnapshot();
    for(let frame=0;!snapshot && frame<3;frame++){
      await p.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>resolve())));
      snapshot=await namedCurrent.ariaSnapshot();
    }
    assert.match(snapshot,/button ".+"/,lang+' '+name);
    await p.setViewportSize({width:390,height:844});
    await check(lang+'-'+name+'-mobile');
    if(name==='traffic'){
      const scroll=p.locator('[data-transfer-insights] > .history-scroll');
      await scroll.focus();
      assert(await scroll.evaluate(el=>document.activeElement===el),'Traffic history must receive keyboard focus');
    }
    await p.setViewportSize({width:1440,height:1040});
    if(name==='servers'){
      await p.locator('.server-name, .server-card').first().click();
      await p.locator('#detail-dialog[open]').waitFor();await check(lang+'-detail');
      await p.keyboard.press('Escape');
    }
  }
 }
 console.log('checked',results.length,'violations',results.reduce((n,v)=>v.rows.length+n,0));
 assert.deepEqual(errors,[]);
 assert.equal(results.length,70);
 assert(results.every(result=>result.rows.length===0),'Accessibility regression in the demo');
}finally{await browser?.close();child.kill();}
