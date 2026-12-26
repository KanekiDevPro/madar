import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
test('isolated Telegram delivery has no provider calls and panels have no top-level DOM side effects',async()=>{
 const src=await readFile(new URL('../src/telegram-delivery.js',import.meta.url),'utf8');
 assert.doesNotMatch(src,/apiRequest\(|ec2Query\(/);
 for(const [name,method] of [['telegram-delivery','createTelegramDelivery'],['panel-bootstrap','createPanelBootstrap'],
   ['panel-exchange','createPanelExchange'],['operator-requests','createOperatorRequests'],['cron-tasks','createCronTasks']]){
   const m=await import('../src/'+name+'.js');assert.equal(typeof m[method],'function');
 }
 for(const name of ['status-panel','activity-panel','fleet-panel','panel-render']){
   const m=await import('../../ui-prototype/'+name+'.js');assert.equal(Object.keys(m).length,1);
 }
});

test('provider modules and Telegram menus load independently of the Worker',async()=>{
 for(const name of ['aws-transport','aws-costs','aws-instances','aws-ondemand','linode-transfer','linode-availability',
   'provider-locations','provider-plans','telegram-action-menu','telegram-aws-menu','telegram-create-menu',
   'telegram-inventory','telegram-settings-menu','telegram-snapshot-menu','telegram-dashboard']){
   const file=new URL('../src/'+name+'.js',import.meta.url);
   const src=await readFile(file,'utf8');
   assert.doesNotMatch(src,/from ['"]\.\/worker\.js/);
   assert.ok(Object.keys(await import(file.href)).length);
 }
});

test('AWS errors omit raw response text, hostile codes and object prototype properties',async()=>{
 const {normalizeAwsError}=await import('../src/aws-responses.js');
 for(const code of ['__proto__','constructor','toString','<bad>','NewServiceException']){
   const message=normalizeAwsError(code,'fixture-sensitive');
   assert.equal(typeof message,'string');
   assert.doesNotMatch(message,/fixture-sensitive|<bad>|__proto__|constructor|toString/);
 }
 assert.match(normalizeAwsError('AccessDenied','fixture-sensitive'),/دسترسی/);
});

test('provider and navigation modules have explicit boundaries and import without dispatching',async()=>{
 for(const name of ['telegram-navigation','provider-catalogs','provider-details','provider-inventory','provider-snapshots','provider-polling','provider-workflow','telegram-aws-actions','linode-restore','aws-provisioning','aws-image-discovery','telegram-audit','telegram-aws-list','timed-actions']){
   const file=new URL('../src/'+name+'.js',import.meta.url);
   const src=await readFile(file,'utf8');
   assert.doesNotMatch(src,/from ['"]\.\/worker\.js/);
   assert.ok(Object.keys(await import(file.href)).length);
 }
});
