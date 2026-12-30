import assert from 'node:assert/strict';
import {chromium} from '../release/node_modules/playwright/index.mjs';

const origin=process.env.MADAR_PREVIEW_ORIGIN||'http://127.0.0.1:18744';
const channel=process.env.BROWSER_CHANNEL===''?undefined:process.env.BROWSER_CHANNEL||'msedge';
const browser=await chromium.launch(process.env.MADAR_CHROMIUM_PATH?{executablePath:process.env.MADAR_CHROMIUM_PATH,headless:true}:{channel,headless:true});
const testId=name=>'[data-workspace-action="'+name+'"]';

async function login(page){
  await page.goto(origin+'/#servers');
  await page.locator('#page-content [data-action="login"]').click();
  await page.locator('#auth-mode').selectOption('static');
  await page.locator('#auth-input').fill('local-admin');
  await page.locator('#auth-form button[type="submit"]').click();
  await page.locator('#page-content [data-action="detail"]').first().waitFor();
}
function responseFor(page,path){
  return page.waitForResponse(response=>new URL(response.url()).pathname===path&&response.request().method()==='POST');
}
async function phoneOrDesktopPage(width){
  const page=await browser.newPage({viewport:{width,height:900}});
  page.setDefaultTimeout(12000);
  await page.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  return page;
}

try{
  const page=await phoneOrDesktopPage(1440);
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  const traffic=[];
  page.on('response',response=>{
    if(new URL(response.url()).pathname==='/api/server-traffic')traffic.push(response.status());
  });
  await login(page);
  await page.locator('#page-content [data-action="detail"]').first().click();
  const detail=page.locator('#detail-dialog');
  const label=detail.locator('[data-workspace-form="label"]');
  await label.getByRole('textbox').fill('گروه آزمایشی');
  const [labelResponse]=await Promise.all([responseFor(page,'/api/workspace/save'),label.getByRole('button',{name:'ذخیرهٔ برچسب'}).click()]);
  assert.equal(labelResponse.status(),200);
  await detail.getByText('گروه آزمایشی',{exact:true}).waitFor();
  const metadata=detail.locator('[data-workspace-form="metadata"]');
  await metadata.locator('..').locator(':scope > summary').click();
  await metadata.locator('[name=note]').fill('سرور تست <b>متن</b>');
  await metadata.locator('[name=budgetUsd]').fill('12');
  await metadata.locator('[name=planVerb]').selectOption('reboot');
  await metadata.locator('[name=planAt]').fill(new Date(Date.now()+3*86400000).toISOString().slice(0,16));
  await metadata.locator('[name=planApproved]').check();
  const [metadataResponse]=await Promise.all([responseFor(page,'/api/workspace/save'),metadata.locator('button[type=submit]').click()]);
  assert.equal(metadataResponse.status(),200);
  const result=await metadataResponse.json();
  assert.equal(result.metadata[0].budgetUsd,12);
  assert.equal(result.metadata[0].note,'سرور تست <b>متن</b>');
  assert.equal(await metadata.locator('textarea').inputValue(),result.metadata[0].note);
  assert.equal(result.metadata[0].plan.verb,'reboot');
  await detail.locator('[data-initial-verb="reboot"]').waitFor({state:'attached'});
  if(!await metadata.isVisible())await metadata.locator('..').locator(':scope > summary').click();
  await metadata.locator('[name=note]').fill('یادداشت تازه');
  assert.equal(await metadata.locator('[name=planApproved]').isChecked(),false);
  const [edited]=await Promise.all([responseFor(page,'/api/workspace/save'),metadata.locator('button[type=submit]').click()]);
  const kept=(await edited.json()).metadata[0];
  assert.deepEqual(kept.plan,result.metadata[0].plan);
  assert.equal(kept.note,'یادداشت تازه');
  await detail.locator('[data-revision="'+kept.revision+'"]').waitFor({state:'attached'});
  if(!await metadata.isVisible())await metadata.locator('..').locator(':scope > summary').click();
  await metadata.locator('[name=planVerb]').selectOption('');
  const [cancel]=await Promise.all([responseFor(page,'/api/workspace/save'),metadata.locator('button[type=submit]').click()]);
  assert.equal((await cancel.json()).metadata[0].plan,null);
  await detail.locator('[data-initial-verb=""]').waitFor({state:'attached'});
  console.log('PASS private metadata round trip and confirmed reminder, note edit, cancellation');
  await detail.getByRole('button',{name:'بستن جزئیات'}).click();
  await page.locator('#fleet-search').fill('گروه آزمایشی');
  assert.equal(await page.locator('#page-content [data-action="detail"]').count(),1);
  assert.deepEqual(traffic,[200]);
  console.log('PASS deferred traffic and server label search in the local panel');

  await page.locator('#new-server-button').click();
  await page.locator('#create-provider').selectOption('dc_local');
  await page.locator('#create-image option').first().waitFor({state:'attached'});
  await page.locator('#create-ssh-key').fill('ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl fixture');
  await page.locator('#workspace-template-name').fill('قالب آزمایشی');
  const createWrites=[];
  page.on('request',request=>{
    if(new URL(request.url()).pathname==='/api/create-server')createWrites.push(request.method());
  });
  const [saved]=await Promise.all([responseFor(page,'/api/workspace/save'),page.locator(testId('template-save')).click()]);
  assert.equal(saved.status(),200);
  assert.equal(saved.request().postDataJSON().password,undefined);
  assert.ok(!saved.request().postData().includes('ssh-ed25519'));
  await page.locator('#create-dialog [aria-label="بستن ساخت"]').click();
  await page.locator('#new-server-button').click();
  await page.locator('#workspace-template').selectOption({label:'قالب آزمایشی'});
  await page.locator(testId('template-apply')).click();
  await page.locator('#create-ssh-key').waitFor();
  assert.equal(await page.locator('#create-ssh-key').inputValue(),'');
  assert.equal(await page.locator('#create-dialog [name=confirm]').isChecked(),false);
  assert.deepEqual(createWrites,[]);
  await page.locator('#create-dialog [aria-label="بستن ساخت"]').click();
  console.log('PASS create template restores choices without credentials or a create request');

  let finishRead;
  const pendingAccess=new Promise(resolve=>{finishRead=resolve;});
  await page.route('**/api/operator-access',async route=>{
    await pendingAccess;
    await route.continue();
  },{times:1});
  await page.locator('#desktop-nav [data-page=settings]').click();
  const keyForm=page.locator('[data-workspace-form="save-key"]');
  await keyForm.locator('[name=keyLabel]').fill('local-fixture');
  const key='ssh-ed25519 '+Buffer.concat([Buffer.from('0000000b','hex'),Buffer.from('ssh-ed25519'),Buffer.from('00000020','hex'),Buffer.alloc(32,42)]).toString('base64');
  await keyForm.locator('[name=publicKey]').fill(key);
  finishRead();
  await page.locator('[data-workspace-form="grant"]').waitFor();
  assert.equal(await keyForm.locator('[name=keyLabel]').inputValue(),'local-fixture');
  assert.equal(await keyForm.locator('[name=publicKey]').inputValue(),key);
  const [stored]=await Promise.all([responseFor(page,'/api/workspace/save'),keyForm.locator('button').click()]);
  assert.equal(stored.status(),200);
  await page.getByText(/^SHA256:/).first().waitFor();
  await page.locator(testId('key-edit')).click();
  assert.equal(await keyForm.locator('[name=publicKey]').inputValue(),key);
  await keyForm.locator('[name=keyLabel]').fill('renamed');
  const [renamed]=await Promise.all([responseFor(page,'/api/workspace/save'),keyForm.locator('button').click()]);
  const renamedKeys=(await renamed.json()).keys;
  assert.equal(renamedKeys.length,1);
  assert.equal(renamedKeys[0].name,'renamed');
  assert.equal(renamedKeys[0].id,(await stored.json()).keys[0].id);
  const [download]=await Promise.all([page.waitForEvent('download'),page.locator(testId('key-export')).click()]);
  assert.equal(download.suggestedFilename(),'madar-public.pub');
  assert.equal((await (await import('node:fs/promises')).readFile(await download.path(),'utf8')),key+'\n');
  await download.delete();
  const [deleted]=await Promise.all([responseFor(page,'/api/workspace/save'),page.locator(testId('key-remove')).click()]);
  assert.deepEqual((await deleted.json()).keys,[]);
  const rules=page.locator('[data-review-rules]');
  await rules.locator('..').locator('summary').click();
  await rules.locator('[name=rules1]').fill('tcp 443 0.0.0.0/0');
  await rules.locator('button[type=submit]').click();
  assert.match(await rules.locator('output').innerText(),/هشدار/);
  await rules.locator('[data-reverse]').click();
  assert.equal(await rules.locator('[name=rules0]').inputValue(),'tcp 443 0.0.0.0/0');
  await rules.locator('[name=rules1]').fill('tcp 443 192.0.2.0/24');
  await rules.locator('button[type=submit]').click();
  await rules.locator('[name=probe]').fill('tcp 443 203.0.113.4');
  await rules.locator('button[type=submit]').click();
  assert.equal(await rules.locator('[data-download-rules]').isDisabled(),true);
  assert.match(await rules.locator('output').innerText(),/حذف دسترسی ضروری/);
  await rules.locator('[name=probe]').fill('tcp 443 192.0.2.8');
  await rules.locator('button[type=submit]').click();
  const [proposal]=await Promise.all([page.waitForEvent('download'),rules.locator('[data-download-rules]').click()]);
  const data=JSON.parse(await (await import('node:fs/promises')).readFile(await proposal.path(),'utf8'));
  assert.ok(!JSON.stringify(data).includes('192.0.2.8'));
  assert.deepEqual(data.proposed[0].source_addresses,['192.0.2.0/24']);
  await proposal.delete();
  await rules.locator('[name=rules1]').fill('tcp 8443 192.0.2.0/24');
  assert.equal(await rules.locator('[data-download-rules]').isDisabled(),true);
  console.log('PASS local SSH key library and offline inbound rule preview');
  const grant=page.locator('[data-workspace-form="grant"]');
  await grant.locator('[name=providerId]').selectOption('dc_local');
  await grant.locator('[name=target]').fill('789');
  await grant.locator('[name=role]').selectOption('operator');
  const [granted]=await Promise.all([responseFor(page,'/api/operator-access/update'),grant.getByRole('button',{name:'ثبت دسترسی'}).click()]);
  assert.equal(granted.status(),200);
  await page.locator(testId('access-revoke')+'[data-target=\'789\']').click();
  await page.getByText('دسترسی فعالی ثبت نشده است.',{exact:true}).waitFor();
  const settings=page.locator('[data-report-form][data-provider=dc_local]');
  await settings.locator('[name=frequency]').selectOption('daily');
  await settings.locator('[name=routine]').uncheck();
  const [scheduled]=await Promise.all([responseFor(page,'/api/account-reports/settings'),settings.getByRole('button',{name:'ذخیره',exact:true}).click()]);
  assert.equal(scheduled.status(),200);
  assert.equal(scheduled.request().postDataJSON().routine,false);
  await page.locator('#desktop-nav [data-page=billing]').click();
  await page.getByRole('heading',{name:'تاریخچهٔ هزینهٔ مشاهده‌شده'}).waitFor();
  assert.deepEqual(errors,[]);
  console.log('PASS grant, revoke, report settings and billing history in the local panel');

  await page.locator('#desktop-nav [data-page=backups]').click();
  const [report]=await Promise.all([page.waitForEvent('download'),page.locator(testId('recovery-export')).click()]);
  assert.equal(report.suggestedFilename(),'madar-recovery-report.json');
  console.log('PASS local recovery status export');

  const optional=await phoneOrDesktopPage(1280);
  const posts=[];
  await optional.route('**/api/workspace',async route=>{
    const res=await route.fetch();
    return route.fulfill({response:res,json:{...await res.json(),linodeRestore:true,timedPower:true,metadata:[]}});
  });
  await optional.route('**/api/servers*',async route=>{
    const res=await route.fetch(),value=await res.json();
    return route.fulfill({response:res,json:{...value,providers:[{id:'dc_ln',type:'linode',name:'Linode Local'}],servers:[{...value.servers[0],id:'97',provider:'linode',providerName:'Linode Local',providerId:'dc_ln',name:'ln-fixture-97',status:'off',rawState:'offline',protection:'off'}]}});
  });
  await optional.route('**/api/action',route=>{
    const b=route.request().postDataJSON();
    if(b.action==='snaps')return route.fulfill({json:{ok:true,snapshots:[{id:'72',name:'fixture-backup',status:'available'}]}});
    posts.push(b);
    return route.fulfill({status:202,json:{ok:true,operationState:'accepted',operationId:route.request().headers()['idempotency-key']}});
  });
  await login(optional);
  await optional.locator('#page-content [data-action="detail"]').first().click();
  const dlg=optional.locator('#detail-dialog');
  await dlg.locator('[name=planExecute]').waitFor({state:'attached'});
  assert.equal(await dlg.locator('[name=planExecute]').isChecked(),false);
  await dlg.locator('[data-tab="snaps"]').click();
  await dlg.locator('[data-snaps-panel] details summary').first().click();
  const estimate=dlg.locator('[data-recovery-check]');
  await estimate.locator('[data-storage]').fill('۱٫۲۵');
  await estimate.locator('[data-host]').fill('۳');
  await estimate.locator('[data-months]').fill('۲');
  assert.match(await estimate.locator('output').innerText(),/8\.50/);
  assert.equal(posts.length,0);
  await dlg.locator('[data-verb=restore]').click();
  await optional.locator('#confirm-name').fill('wrong');
  await optional.locator('[name=confirmOverwrite]').check();
  await optional.locator('#action-submit').click();
  assert.equal(posts.length,0);
  await optional.locator('#confirm-name').fill('ln-fixture-97');
  await Promise.all([responseFor(optional,'/api/action'),optional.locator('#action-submit').click()]);
  assert.equal(posts.length,1);
  assert.deepEqual([posts[0].action,posts[0].serverId,posts[0].confirmName,posts[0].param],['restore','97','ln-fixture-97','72']);
  await optional.close();
  console.log('PASS opt-in scheduling defaults off and a mock Linode restore requires exact confirmation');
  const narrow=await phoneOrDesktopPage(390);
  await login(narrow);
  await narrow.locator('#page-content [data-action="detail"]').first().click();
  await narrow.locator('#detail-dialog [data-workspace-form="label"]').waitFor();
  assert.equal(await narrow.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  console.log('PASS workspace controls fit the mobile viewport');
}finally{
  await browser.close();
}
