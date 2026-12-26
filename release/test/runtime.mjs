import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {__testHooks} from '../src/worker.js';
const started=Date.now();
const mf=new Miniflare(convertV4MiniflareOptions({modules:true,scriptPath:'dist/managedatacenter.mjs',compatibilityDate:'2026-10-01',kvNamespaces:['KV'],r2Buckets:['BACKUP_ARCHIVE'],durableObjects:{CONTROL_PLANE:{className:'ControlPlane',useSQLite:true}},bindings:{ADMIN_ID:'123,456',ENCRYPTION_KEY:'fixture-runtime-key',APP_ORIGIN:'http://localhost',WEBHOOK_SECRET:'fixture',BOT_TOKEN:'fixture'}}));
const checks=[];
const check=(name,fn)=>Promise.resolve().then(fn).then(()=>checks.push({name,passed:true}));
try{
 const cp=await mf.getDurableObjectNamespace('CONTROL_PLANE');const stub=cp.get(cp.idFromName('v2:auth-v2'));
 const rpc=async b=>(await stub.fetch('https://control/',{method:'POST',body:JSON.stringify(b)})).json();
 await check('real SQLite DO atomic password consumption (30 concurrent)',async()=>{const h=createHash('sha256').update('ABCD23456').digest('hex');await rpc({op:'pwdput',h,u:'123',exp:Date.now()+60000});const r=await Promise.all(Array.from({length:30},()=>rpc({op:'pwdverify',h})));assert.equal(r.filter(x=>x.ok).length,1)});
 await check('same resource lock exclusion and independent resources',async()=>{const one=await rpc({op:'acquire',resource:'42'});assert.equal((await rpc({op:'acquire',resource:'42'})).ok,false);assert.equal((await rpc({op:'acquire',resource:'43'})).ok,true);await rpc({op:'release',resource:'42',token:one.token});assert.equal((await rpc({op:'acquire',resource:'42'})).ok,true)});
 await check('interrupted dispatch release remains uncertain in real DO',async()=>{const one=await rpc({op:'acquire',resource:'interrupted',operationId:'receipt-one'});await rpc({op:'dispatch',resource:'interrupted',token:one.token});await rpc({op:'release',resource:'interrupted',token:one.token});assert.equal((await rpc({op:'acquire',resource:'interrupted'})).reason,'uncertain');assert.equal((await rpc({op:'ack',resource:'interrupted',operationId:'wrong'})).ok,false);assert.equal((await rpc({op:'ack',resource:'interrupted',operationId:'receipt-one'})).ok,true)});
 await check('workerd alarm recovery persists unknown checkpoint without cloud replay',async()=>{const a=await rpc({op:'acquire',resource:'recovery-runtime',operationId:'runtime-cut'});await rpc({op:'dispatch',resource:'recovery-runtime',token:a.token,step:{action:'restore'}});await rpc({op:'pending',resource:'recovery-runtime',token:a.token,receipt:{kind:'provider-response',ids:[91]}});await rpc({op:'release',resource:'recovery-runtime',token:a.token});await rpc({op:'recover'});const rec=await rpc({op:'operation',id:'runtime-cut'});assert.equal(rec.operation.state,'unknown');assert.equal(rec.operation.steps[0].receipt.ids[0],91);assert.match(rec.operation.warning,/تأیید نشده.*خاموش/);assert.equal((await rpc({op:'acquire',resource:'recovery-runtime'})).reason,'uncertain')});
 await check('real DO billing budget excludes concurrent paid query attempts',async()=>{const r=await Promise.all(Array.from({length:20},()=>rpc({op:'billingattempt'})));assert.equal(r.filter(x=>x.ok).length,1)});
 let token;
 await check('complete local password bootstrap without static passwords',async()=>{const h=createHash('sha256').update('EFGH23456').digest('hex');await rpc({op:'pwdput',h,u:'123',exp:Date.now()+60000});const r=await mf.dispatchFetch('http://localhost/api/bootstrap',{method:'POST',headers:{Origin:'http://localhost','Content-Type':'application/json'},body:JSON.stringify({password:'EFGH23456'})});const d=await r.json();assert.equal(r.status,200);assert.equal(d.ok,true);token=d.session;assert.equal((await mf.dispatchFetch('http://localhost/api/auth',{headers:{'X-Auth-Key':token}})).status,200);assert.equal((await mf.dispatchFetch('http://localhost/api/bootstrap',{method:'POST',headers:{Origin:'http://localhost','Content-Type':'application/json'},body:JSON.stringify({password:'EFGH23456'})})).status,401)});
 await check('foreign Origin mutation 403 and unsigned API 401',async()=>{assert.equal((await mf.dispatchFetch('http://localhost/api/revoke',{method:'POST',headers:{'X-Auth-Key':token,Origin:'https://evil.invalid'},body:'{}'})).status,403);assert.equal((await mf.dispatchFetch('http://localhost/api/servers')).status,401)});
 await check('logout revokes old bearer through runtime API',async()=>{assert.equal((await mf.dispatchFetch('http://localhost/api/revoke',{method:'POST',headers:{'X-Auth-Key':token,Origin:'http://localhost'},body:'{}'})).status,200);assert.equal((await mf.dispatchFetch('http://localhost/api/auth',{headers:{'X-Auth-Key':token}})).status,401)});
 await check('session admin cannot read another admin inventory or audit',async()=>{const kv=await mf.getKVNamespace('KV');await kv.put('providers_456',JSON.stringify([{id:'dc_foreign',type:'linode',name:'foreign',token:'fake'}]));const h=createHash('sha256').update('ISOLATE234').digest('hex');await rpc({op:'pwdput',h,u:'123',exp:Date.now()+60000});const r=await mf.dispatchFetch('http://localhost/api/bootstrap',{method:'POST',headers:{Origin:'http://localhost','Content-Type':'application/json'},body:JSON.stringify({password:'ISOLATE234'})});const d=await r.json();const fleet=await (await mf.dispatchFetch('http://localhost/api/servers',{headers:{'X-Auth-Key':d.session}})).json();assert.deepEqual(fleet.servers,[]);await rpc({op:'auditappend',userId:'456',entry:{a:'foreign'}});const audit=await (await mf.dispatchFetch('http://localhost/api/audit',{headers:{'X-Auth-Key':d.session}})).json();assert.ok(audit.audit.every(x=>x.a!=='foreign'))});
 await check('legacy KV audit imports once through API in real SQLite DO',async()=>{const kv=await mf.getKVNamespace('KV');const old=[{t:'2026-09-01T00:00:00Z',a:'resize',id:'legacy-42',p:'linode'}];await kv.put('audit_123',JSON.stringify(old));const h=createHash('sha256').update('LEGACY234').digest('hex');await rpc({op:'pwdput',h,u:'123',exp:Date.now()+60000});const d=await (await mf.dispatchFetch('http://localhost/api/bootstrap',{method:'POST',headers:{Origin:'http://localhost','Content-Type':'application/json'},body:JSON.stringify({password:'LEGACY234'})})).json();for(let i=0;i<2;i++){const r=await (await mf.dispatchFetch('http://localhost/api/audit',{headers:{'X-Auth-Key':d.session}})).json();assert.equal(r.audit.filter(x=>x.id==='legacy-42').length,1)}assert.equal(await kv.get('audit_123'),JSON.stringify(old))});
 await check('HTML CSP hash matches compiled script, no external CDN or inline events',async()=>{const r=await mf.dispatchFetch('http://localhost/');const html=await r.text();assert.equal(r.status,200);assert.match(r.headers.get('Content-Type'),/text\/html/);const script=[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];assert.equal(script.length,1);const hash=createHash('sha256').update(script[0][1]).digest('base64');assert.ok(r.headers.get('Content-Security-Policy').includes(hash));assert.ok(!/\son(?:click|change|input)=/.test(html));assert.ok(!html.includes('cdn.tailwindcss.com'))});
 await check('real SQLite DO retention prunes expired records and preserves unknown receipts',async()=>{const past=Date.now()-1000;await rpc({op:'pwdput',h:'retention-pwd',u:'123',exp:past});await rpc({op:'deny',id:'retention-session',until:past});await rpc({op:'lbput',key:'retention-link',value:{u:'123'},exp:past});assert.equal((await rpc({op:'claim',key:'retention-idem'})).ok,true);const lease=await rpc({op:'acquire',resource:'retention-lock',operationId:'retention-op'});await rpc({op:'dispatch',resource:'retention-lock',token:lease.token});await rpc({op:'release',resource:'retention-lock',token:lease.token});const pruned={};for(let i=0;i<21;i++){const r=await rpc({op:'retention'});const t=r.retention;if(t&&t.deleted)pruned[t.prefix]=(pruned[t.prefix]||0)+t.deleted}assert.ok(pruned['pwd:']>=1,'expired one-time password record should be pruned');assert.ok(pruned['deny:']>=1,'expired deny record should be pruned');assert.ok(pruned['lb:']>=1,'expired bootstrap link should be pruned');assert.equal((await rpc({op:'claim',key:'retention-idem'})).ok,false,'a live idempotency claim must survive retention');assert.equal((await rpc({op:'acquire',resource:'retention-lock'})).reason,'uncertain','an unknown receipt must keep its resource locked');const rec=await rpc({op:'operation',id:'retention-op'});assert.equal(rec.operation.state,'unknown')});
 await check('real SQLite DO intake ledger dedupes and never replays an interrupted update',async()=>{assert.equal((await rpc({op:'intake',id:'runtime-9001',kind:'message',userId:'123'})).ok,true);assert.equal((await rpc({op:'intake',id:'runtime-9001',kind:'message',userId:'123'})).reason,'processing');assert.equal((await rpc({op:'intakedone',id:'runtime-9001'})).ok,true);assert.equal((await rpc({op:'intake',id:'runtime-9001',kind:'message',userId:'123'})).reason,'duplicate');assert.equal((await rpc({op:'intake',id:'runtime-9002',kind:'callback',userId:'123'})).ok,true);const stale=await rpc({op:'intakestale',afterMs:60000});assert.equal(stale.total,0,'neither a completed nor a just-claimed intake is stale')});
 await check('real SQLite DO exposes the durable delivery record for a warning',async()=>{const lease=await rpc({op:'acquire',resource:'runtime-delivery',operationId:'runtime-delivery-1'});await rpc({op:'dispatch',resource:'runtime-delivery',token:lease.token,userId:'123',step:{action:'reboot'}});await rpc({op:'release',resource:'runtime-delivery',token:lease.token});const w=await rpc({op:'warnings',userId:'123'});const rec=w.warnings.find(x=>x.id==='runtime-delivery-1');assert.ok(rec,'the durable warning is listed for its owner');assert.equal(rec.notification.delivered,false);assert.equal(rec.notification.deadLettered,false);assert.equal(rec.notification.attempts,0);assert.equal(rec.notification.reason,null)});
 let drill=null;
 await check('real SQLite DO backup drill: export, restore into a second namespace, identical digest',async()=>{const dst=cp.get(cp.idFromName('v2:backup-drill-target'));const call=(stub,b)=>stub.fetch('https://control/',{method:'POST',body:JSON.stringify(b)}).then(r=>r.json());await call(stub,{op:'pwdput',h:'drill-pwd',u:'123',exp:Date.now()+60000});await call(stub,{op:'lbput',key:'drill-link',value:{u:'123'},exp:Date.now()+60000});await call(stub,{op:'deny',id:'drill-deny',until:Date.now()+60000});await call(stub,{op:'claim',key:'drill-idem'});await call(stub,{op:'auditappend',userId:'123',entry:{a:'reboot',id:'42'}});const lease=await call(stub,{op:'acquire',resource:'drill-42',operationId:'drill-receipt'});await call(stub,{op:'dispatch',resource:'drill-42',token:lease.token,userId:'123',step:{action:'reboot'}});await call(stub,{op:'release',resource:'drill-42',token:lease.token});const t0=Date.now();const entries=[];for(let page=0;page<10;page++){const r=await call(stub,{op:'backup',page,pageSize:200});entries.push(...r.entries);if(r.done)break}const exportMs=Date.now()-t0;const before=await call(stub,{op:'backupdigest'});const t1=Date.now();const restored=await call(dst,{op:'restore',entries,mode:'create',apply:true});const restoreMs=Date.now()-t1;const after=await call(dst,{op:'backupdigest'});assert.equal(restored.applied,true);assert.equal(restored.rejected,0);assert.equal(after.restorable,before.restorable);assert.equal(after.digest,before.digest,'the restored namespace reproduces the source restorable digest');const locked=await call(dst,{op:'acquire',resource:'drill-42'});assert.equal(locked.reason,'uncertain','a restored unresolved receipt still blocks mutation');const missing=await call(dst,{op:'operation',id:'drill-receipt',userId:'123'});assert.equal(missing.operation.state,'unknown');drill={records:{total:before.count,restorable:before.restorable},exportMs,restoreMs,totalMs:exportMs+restoreMs,digest:before.digest,match:after.digest===before.digest}});
 await check('verified scheduled snapshot matches real local R2 and KV copies',async()=>{
  const KV=await mf.getKVNamespace('KV');
  const BACKUP_ARCHIVE=await mf.getR2Bucket('BACKUP_ARCHIVE');
  await __testHooks.runScheduledBackup({ADMIN_ID:'123',KV,CONTROL_PLANE:cp,BACKUP_ARCHIVE});
  const prefix='scheduled-backup:auth-v2:';
  const {keys}=await KV.list({prefix});
  assert.equal(keys.length,1);
  const body=await KV.get(keys[0].name);
  const snapshot=JSON.parse(body);
  const output=await BACKUP_ARCHIVE.get('madar/control-plane/auth-v2/'+snapshot.takenAt+'.json');
  assert.ok(snapshot.count>0);
  assert.ok(output);
  assert.equal(await output.text(),body);
 });
 let providerRecovery=[];
 await check('R2 archive recovery preserves unresolved receipts across AWS, DigitalOcean and Linode scopes',async()=>{
  const KV=await mf.getKVNamespace('KV'), BACKUP_ARCHIVE=await mf.getR2Bucket('BACKUP_ARCHIVE');
  const env={ADMIN_ID:'123',KV,CONTROL_PLANE:cp,BACKUP_ARCHIVE,ENCRYPTION_KEY:'fixture-runtime-key',
    AWS_ACCESS_KEY_ID:'AKIAIOSFODNN7EXAMPLE',AWS_SECRET_ACCESS_KEY:'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY'};
  const providers=[
   {id:'dc_do',name:'Fixture DO',type:'do',token:'fixture-do',accountId:'do-account'},
   {id:'dc_lin',name:'Fixture Linode',type:'linode',token:'fixture-linode',accountId:'lin-account'},
   {id:'dc_aws',name:'Fixture AWS',type:'aws',region:'eu-central-1',regions:['eu-central-1']}
  ];
  assert.equal(await __testHooks.saveProviders('123',providers,env),true);
  for (const provider of providers) {
   if (provider.token) await KV.put('account_scope_'+createHash('sha256').update(provider.token).digest('hex'),provider.accountId);
  }
  const call=(scope,body)=>cp.get(cp.idFromName('v2:'+scope)).fetch('https://control/',{method:'POST',body:JSON.stringify(body)}).then(response=>response.json());
  const grants=[];
  for (const provider of providers) {
   const scope=await __testHooks.providerScope(provider,env,{offline:true});
   const resource=provider.type==='aws'?'i-0123456789abcdef0':'42';
   const grant={op:'botaccess',action:'set',userId:'123',target:'789',account:provider.id,role:'operator',scope};
   assert.equal((await rpc(grant)).ok,true);
   grants.push(grant);
   const access=(await rpc({op:'botaccess',action:'list',userId:'789'})).grants.find(row=>row.providerId===provider.id);
   const add={op:'botrequests',action:'add',owner:'123',userId:'789',account:provider.id,scope,grantId:access.id,serverId:resource,verb:'reboot'};
   const decided=await rpc(add);
   assert.equal((await rpc({op:'botrequests',action:'approve',userId:'123',id:decided.id})).ok,true);
   assert.equal((await rpc(add)).ok,true);
   assert.equal((await call(scope,{op:'legalhold',enabled:true,userId:'123',reason:'fixture recovery'})).ok,true);
   const operationId='archive-'+provider.type;
   const lease=await call(scope,{op:'acquire',resource,operationId});
   assert.equal((await call(scope,{op:'dispatch',resource,token:lease.token,providerId:provider.id,userId:'123',step:{action:'reboot'}})).ok,true);
   assert.equal((await call(scope,{op:'release',resource,token:lease.token})).ok,true);
  }
  await __testHooks.runScheduledBackup({...env,SCHEDULED_BACKUP_MIN_INTERVAL_MS:0});
  const marker=JSON.parse(await KV.get('scheduled-backup-last:auth-v2'));
  assert.equal(marker.archive?.readBack,true);
  const object=await BACKUP_ARCHIVE.get('madar/control-plane/auth-v2/'+new Date(marker.takenAt).toISOString()+'.json');
  const shared=JSON.parse(await object.text());
  const audit=shared.entries.filter(([key])=>/^bot-(access|requests|decisions):/.test(key));
  assert.equal(audit.length,3);
  assert.equal(shared.auditOnly.digest,createHash('sha256').update(JSON.stringify(audit)).digest('hex'));
  for(const [,items] of audit)assert.deepEqual(items.map(row=>row.providerId).sort(),['dc_aws','dc_do','dc_lin']);
  for(const grant of grants)assert.equal((await rpc({...grant,role:'off'})).ok,true);
  for(const [target,mode] of [['auth-v2','replace'],['fixture-review-only','create']]){
   const check=await call(target,{op:'restore',mode,apply:true,entries:audit});
   assert.equal(check.skipped,3);
   assert.equal(check.created,0);
   assert.deepEqual((await call(target,{op:'botaccess',action:'list',userId:'789'})).grants,[]);
  }
  for(const action of ['list','history'])assert.deepEqual((await call('fixture-review-only',{op:'botrequests',action,userId:'123'})).items,[]);
  const pending=(await rpc({op:'botrequests',action:'list',userId:'123'})).items;
  assert.equal(pending.length,3);
  for(const row of pending)assert.equal((await rpc({op:'botrequests',action:'approve',userId:'123',id:row.id})).reason,'access-changed');
  for (const provider of providers) {
   const scope=await __testHooks.providerScope(provider,env,{offline:true});
   const destination='fixture-archive-restore-'+provider.type;
   const prefix='madar/control-plane/'+encodeURIComponent(scope)+'/';
   const {objects}=await BACKUP_ARCHIVE.list({prefix});
   assert.equal(objects.length,1);
   const archive=await BACKUP_ARCHIVE.get(objects[0].key);
   const snapshot=JSON.parse(await archive.text());
   assert.equal(snapshot.scope,scope);
   const preview=await call(destination,{op:'restore',mode:'create',entries:snapshot.entries});
   assert.equal(preview.applied,false);
   assert.equal((await call(destination,{op:'backupdigest'})).count,0);
   const apply=await call(destination,{op:'restore',mode:'create',apply:true,entries:snapshot.entries});
   assert.equal(apply.created,snapshot.restorable);
   assert.equal((await call(destination,{op:'backupdigest'})).digest,snapshot.digest);
   assert.equal((await call(destination,{op:'retentionpreview'})).legalHold,true);
   const retry=await call(destination,{op:'restore',mode:'create',apply:true,entries:snapshot.entries});
   assert.equal(retry.created,0);
   assert.equal((await call(destination,{op:'backupdigest'})).digest,snapshot.digest);
   const {operation}=await call(destination,{op:'operation',id:'archive-'+provider.type,userId:'123'});
   assert.equal(operation.state,'unknown');
   assert.equal((await call(destination,{op:'acquire',resource:operation.serverId})).reason,'uncertain');
   providerRecovery.push({provider:provider.type,records:apply.created,digestMatches:true,uncertaintyPreserved:true,holdPreserved:true,operatorReviewOnly:true,replayCreated:retry.created});
  }
 });
 console.log(JSON.stringify({runtime:'workerd SQLite Durable Objects + local KV and R2',checks,elapsedMs:Date.now()-started,drill,providerRecovery},null,2));await fs.writeFile('runtime-results.json',JSON.stringify({checks,elapsedMs:Date.now()-started,drill,providerRecovery},null,2));
}finally{await mf.dispose()}
