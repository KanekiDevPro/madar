// Isolated browser fixture. No server, preview artifact or external URL required.
import {chromium} from 'playwright';
import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';

const js=await build({entryPoints:[fileURLToPath(new URL('../../ui-prototype/server-insights.js',import.meta.url))],
  format:'iife',globalName:'insights',bundle:true,write:false});
const browser=await chromium.launch({headless:true,...(process.env.MADAR_CHROMIUM_PATH?
  {executablePath:process.env.MADAR_CHROMIUM_PATH}:{channel:process.env.BROWSER_CHANNEL||'msedge'})});
try{
  const page=await browser.newPage({viewport:{width:390,height:820}});
  await page.route('**/*',route=>route.abort());
  await page.clock.setFixedTime(new Date('2026-12-06T18:00:00Z'));
  await page.setContent('<main dir="rtl"></main>');
  await page.addScriptTag({content:js.outputFiles[0].text});
  await page.evaluate(()=>{
    const server={provider:'aws',providerId:'dc_demo',region:'us-east-1',id:'i-12345678',key:'demo',cost:90};
    const main=document.querySelector('main');
    main.innerHTML=insights.metadataForm(server,null,String);
    main.querySelector('form').onsubmit=event=>{
      event.preventDefault();
      const data=new FormData(event.target);
      const meta={usageReport:data.get('usageReport'),trafficGiB:Number(data.get('trafficGiB')),spendLimitUsd:Number(data.get('spendLimitUsd'))};
      main.innerHTML=insights.serverInsights(server,meta,String,String,String);
    };
  });
  await page.locator('[data-server-settings]>summary').click();
  await page.locator('details:has(> [data-usage-template]) > summary').click();
  const report=JSON.parse(await page.locator('[data-usage-template]').textContent());
  assert.equal(report.days.length,5);
  assert.equal(report.complete,false);
  report.complete=true;
  report.days.forEach((row,i)=>{row[1]=0.2;row[2]=(i===4?8:1)*2**30;});
  await page.fill('[name=usageReport]',JSON.stringify(report));
  await page.fill('[name=spendLimitUsd]','1');
  await page.fill('[name=trafficGiB]','10');
  await page.click('button[type=submit]');
  assert.equal(await page.locator('.demo-warning').count(),2);
  await page.click('[data-network-trend] summary');
  assert.equal(await page.locator('[data-network-trend] tbody tr').count(),5);
  assert.match(await page.locator('[data-network-trend] tbody tr').first().innerText(),/2026-12-05\s+8\s+12/);
  console.log('PASS offline report entry, cost and NetworkOut thresholds, daily breakdown');
}finally{await browser.close();}
