import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import worker,{__testHooks as h} from '../src/worker.js';
import {binding,environment,context,request,provider as p} from './helpers.mjs';

const post = (cp,b) => cp.get(cp.idFromName('v2:auth-v2')).fetch('https://control/',{method:'POST',body:JSON.stringify(b)}).then(r=>r.json());
const dataOf = cp => { cp.get(cp.idFromName('v2:auth-v2')); return cp.actors.get('v2:auth-v2').data; };

// A realistic ControlPlane mix: durable receipts with an unresolved warning,
// audit, dedupe, deny, one-time password, bootstrap link, intake and locks.
async function seedRealistic(cp) {
  const now = Date.now();
  await post(cp,{op:'pwdput',h:'into-backup-hash',u:'123',exp:now+60000});
  await post(cp,{op:'lbput',key:'into-backup-link',value:{u:'123'},exp:now+60000});
  await post(cp,{op:'deny',id:'session-into-backup',until:now+60000});
  await post(cp,{op:'claim',key:'update-into-backup'});
  await post(cp,{op:'auditappend',userId:'123',entry:{a:'reboot',id:'42',p:'linode'}});
  await post(cp,{op:'intake',id:'555',kind:'message',userId:'123'});
  const lease = await post(cp,{op:'acquire',resource:'42',operationId:'drill-op-1'});
  await post(cp,{op:'dispatch',resource:'42',token:lease.token,userId:'123',step:{action:'reboot'}});
  await post(cp,{op:'release',resource:'42',token:lease.token});
  await post(cp,{op:'backupdigest'});
}

async function exportAll(cp, prefix = '') {
  const entries = [];
  for (let page = 0; page < 20; page++) {
    const r = await post(cp,{op:'backup', page, prefix, pageSize:200});
    assert.equal(r.ok,true);
    entries.push(...r.entries);
    if (r.done) return {entries, total:r.total, truncated:r.truncated};
  }
  throw new Error('export did not finish');
}

test('manual backup exports auditable grant and request records without restoring either',async()=>{
  const cp=binding();
  const grant={op:'botaccess',action:'set',userId:'123',target:'789',account:'dc_audit',role:'operator',scope:'linode:'+'a'.repeat(64)};
  assert.equal((await post(cp,grant)).ok,true);
  const {grants}=await post(cp,{op:'botaccess',action:'list',userId:'789'});
  const add={op:'botrequests',action:'add',userId:'789',owner:'123',account:grant.account,scope:grant.scope,grantId:grants[0].id,serverId:'42',verb:'reboot'};
  assert.equal((await post(cp,add)).ok,true);
  const backup=await post(cp,{op:'backup'});
  assert.deepEqual(backup.entries.map(([key])=>key),['bot-access:789','bot-requests:123']);
  assert.equal(backup.auditOnly.count,2);
  assert.equal((await post(cp,{op:'backup',prefix:'bot-requests:'})).auditOnly.count,1);
  const digest=await post(cp,{op:'backupdigest'});
  assert.equal(digest.restorable,0);
  assert.deepEqual(digest.auditOnly,backup.auditOnly);

  assert.equal((await post(cp,{...grant,role:'off'})).ok,true);
  const target=binding();
  for(const [destination,mode] of [[cp,'replace'],[target,'create']]){
    const result=await post(destination,{op:'restore',entries:backup.entries,mode,apply:true});
    assert.equal(result.skipped,2);
    assert.equal(result.created,0);
    assert.equal(result.rejected,0);
    assert.equal(dataOf(destination).has('bot-access:789'),false);
    assert.equal((await post(destination,add)).reason,'operator-required');
  }
  assert.equal(dataOf(target).has('bot-requests:123'),false);
  assert.equal((await post(cp,{op:'botrequests',action:'list',userId:'123'})).items[0].reviewState,'access-changed');
});

test('a backup page is paged, key-sorted and never exports credential material',async()=>{
  const cp = binding();
  await seedRealistic(cp);
  const first = await post(cp,{op:'backup',page:0,pageSize:5});
  assert.equal(first.ok,true);
  assert.equal(first.entries.length,5);
  assert.equal(first.pageSize,5);
  assert.ok(first.total > 5);
  assert.equal(first.done,false);
  const keys = first.entries.map(([k])=>k);
  assert.deepEqual(keys,[...keys].sort(),'entries are key-sorted for a stable digest');
  const pwd = (await exportAll(cp)).entries.find(([k])=>k==='pwd:into-backup-hash');
  assert.equal(pwd[1].redacted,true,'a one-time password hash is never exported in usable form');
  assert.ok(pwd[1].exp > Date.now(),'its expiry is kept so the operator can see what was skipped');
  const link = (await exportAll(cp)).entries.find(([k])=>k==='lb:into-backup-link');
  assert.equal(link[1].redacted,true,'a bootstrap link is never exported');
  assert.equal((await post(cp,{op:'backup',prefix:'evil:'})).reason,'invalid-prefix');
});

test('restore is create-only by default and refuses unsafe or unknown records',async()=>{
  const cp = binding();
  await post(cp,{op:'deny',id:'existing',until:Date.now()+60000});
  const entries = [
    ['deny:existing',{until:Date.now()+999999}],
    ['deny:fresh',{until:Date.now()+999999}],
    ['evil:injected',{until:0}],
    ['lease:42',{token:'forged',until:Date.now()+600000}],
    ['effect:42',{kind:'cleared',at:0,operationId:'forged'}],
    ['pwd:hash',{h:'hash',u:'123',exp:Date.now()+60000}],
    ['lb:link',{v:{u:'123'},exp:Date.now()+60000}],
    ['pwd:redacted',{redacted:true,exp:Date.now()+60000}],
  ];
  const before = dataOf(cp).get('deny:existing').until;
  const dry = await post(cp,{op:'restore',entries,mode:'create',apply:false});
  assert.equal(dry.ok,true);
  assert.equal(dry.applied,false);
  assert.equal(dry.created,1,'only the new allowlisted denial record is accepted');
  assert.equal(dry.rejected,5,'unknown prefix, live safety markers and hand-written credentials are refused');
  assert.equal(dry.skipped,2,'an existing key and a redacted credential placeholder are skipped');
  assert.equal(dataOf(cp).has('deny:fresh'),false,'a dry run writes nothing');
  assert.equal(dataOf(cp).get('deny:existing').until,before);
  const applied = await post(cp,{op:'restore',entries,mode:'create',apply:true});
  assert.equal(applied.applied,true);
  assert.equal(dataOf(cp).has('deny:fresh'),true);
  assert.equal(dataOf(cp).get('deny:existing').until,before,'create mode keeps the existing record untouched');
  for (const key of ['evil:injected','lease:42','effect:42','pwd:hash','lb:link','pwd:redacted']) {
    assert.equal(dataOf(cp).has(key),false,`${key} must never be written from a dump`);
  }
  assert.deepEqual(applied.conflicts,['deny:existing']);
  const replace = await post(cp,{op:'restore',entries:[['deny:existing',{until:1}]],mode:'replace',apply:true});
  assert.equal(replace.created,0);
  assert.deepEqual(replace.conflicts,['deny:existing']);
  assert.equal(dataOf(cp).get('deny:existing').until,before,'replace cannot shorten a denial');
  assert.equal(dataOf(cp).has('lease:42'),false,'replace mode still refuses live safety markers');
  assert.equal([...dataOf(cp).keys()].some(k=>k.startsWith('restore:')),true,'an applied restore is recorded durably');
});

test('shared restore cannot revive a revoked signed session',async()=>{
  const e=environment();
  const first=(await h.mintSession('123',e)).token;
  const other=(await h.mintSession('123',e)).token;
  const http=(token,path,body=null)=>worker.fetch(request(path,body,token),e,context);
  assert.equal((await http(first,'/api/revoke',{})).status,200);
  const key='deny:'+first.slice(5).split('.')[0];
  const store=dataOf(e.CONTROL_PLANE);
  const original=store.get(key).until;
  const restore=async(entries,apply)=>(await http(other,'/api/backup/restore',
    {scope:'shared',mode:'replace',entries,apply})).json();
  for(const apply of [false,true]){
    const result=await restore([[key,{until:1}]],apply);
    assert.equal((await http(first,'/api/auth')).status,401);
    assert.equal(store.get(key).until,original);
    assert.deepEqual(result.conflicts,[key]);
    assert.equal(result.skipped,1);
  }
  const longer={until:original+60000};
  assert.equal((await restore([[key,longer]],true)).created,1);
  assert.deepEqual(store.get(key),longer);
  assert.equal((await http(other,'/api/auth')).status,200);
});

test('invalid denials are rejected and duplicate entries cannot roll back a longer denial',async()=>{
  const cp=binding(),key='deny:checked',later={until:Date.now()+60000};
  const invalid=[['deny:',later],...[null,[],{}, {until:'9'}, {until:-1}, {until:1.2}].map(v=>[key,v])];
  for(const apply of [false,true]){
    const r=await post(cp,{op:'restore',entries:[...invalid,[key,later],[key,{until:0}]],mode:'replace',apply});
    assert.equal(r.rejected,invalid.length);
    assert.equal(r.created,1);
    assert.deepEqual(r.conflicts,[key]);
    assert.deepEqual(dataOf(cp).get(key),apply?later:undefined);
  }
});

test('restore drill: export from one ControlPlane, restore into an empty one, digests match',async()=>{
  const source = binding(), target = binding();
  await seedRealistic(source);
  const started = Date.now();
  const {entries,total} = await exportAll(source);
  const exportMs = Date.now() - started;
  const before = await post(source,{op:'backupdigest'});
  assert.equal(before.count,total);
  assert.ok(before.restorable < before.count,'credential rows are excluded from the restorable digest');

  const restoreStarted = Date.now();
  const restored = await post(target,{op:'restore',entries,mode:'create',apply:true});
  const restoreMs = Date.now() - restoreStarted;
  assert.equal(restored.applied,true);
  assert.ok(restored.created >= before.restorable,'every restorable record is written');
  assert.equal(restored.rejected,0,'a dump produced by this build never contains refused records');

  const after = await post(target,{op:'backupdigest'});
  assert.equal(after.digest,before.digest,'the restored namespace has the same restorable digest');
  assert.equal(after.restorable,before.restorable);

  // The receipt survives the round trip with its safety state intact.
  const rc = await post(target,{op:'operation',id:'drill-op-1',userId:'123'});
  assert.equal(rc.operation.state,'unknown');
  assert.equal(rc.operation.userId,'123');
  assert.match(rc.operation.warning,/تأیید نشده.*خاموش/);
  assert.equal((await post(target,{op:'acquire',resource:'42'})).reason,'uncertain','the lock state is restored by its own marker');
  for (const key of ['pwd:into-backup-hash','lb:into-backup-link','evil:injected']) {
    assert.equal(dataOf(target).has(key),false,`${key} must not appear in the restored namespace`);
  }
  const audit = await post(target,{op:'auditlist',userId:'123'});
  assert.equal(audit.audit.length,1,'audit history is part of the backup');

  // Record the drill's measured numbers as evidence instead of a claim.
  const report = {
    drill:'ControlPlane export → empty namespace restore, local fixtures',
    records:{total, restorable:before.restorable},
    measured:{exportMs, restoreMs, totalMs:exportMs+restoreMs},
    integrity:{sourceDigest:before.digest, restoredDigest:after.digest, match:before.digest===after.digest},
    rpo:'no scheduled backup exists yet: exposure is the time since the operator last exported a scope',
    rto:'measured export+restore of this dataset in the local fixture environment',
    excluded:['pwd: (one-time password hashes)','lb: (bootstrap links)','lease:/effect: (live safety markers)','restore: (restore bookkeeping)'],
  };
  // Only the release gate records evidence; a plain `npm test` must never
  // rewrite a tracked report and break the next package verification.
  if (process.env.MADAR_BACKUP_DRILL_REPORT) await fs.writeFile(process.env.MADAR_BACKUP_DRILL_REPORT, JSON.stringify(report,null,2)+'\n');
  assert.ok(report.measured.totalMs < 10000,'the local drill stays in the seconds range');
});

// --- API surface: admin-only, dry run by default -------------------------------

async function adminEnv(){
  const e = environment();
  await e.KV.put('providers_123', JSON.stringify([p]));
  return e;
}
const auth = async (e,userId='123') => (await h.mintSession(userId, e)).token;

test('the backup endpoints are admin-only and preview before applying',async()=>{
  const e = await adminEnv();
  const token = await auth(e);
  assert.equal((await worker.fetch(request('/api/backup?scope=shared',null,token),e,context)).status,200,'admin can export');
  assert.equal((await worker.fetch(request('/api/backup?scope=shared',null,'viewer'),e,context)).status,403,'a viewer cannot export the control plane');
  assert.equal((await worker.fetch(request('/api/backup?scope=shared',null,'nobody'),e,context)).status,401);
  assert.equal((await worker.fetch(request('/api/backup?scope=shared&page=abc',null,token),e,context)).status,400);
  assert.equal((await worker.fetch(request('/api/backup?scope=nonsense',null,token),e,context)).status,400);
  assert.equal((await worker.fetch(request('/api/backup?scope=account&providerId=missing',null,token),e,context)).status,400);

  const exported = await (await worker.fetch(request('/api/backup?scope=shared',null,token),e,context)).json();
  assert.equal(exported.ok,true);
  assert.equal(exported.scope,'auth-v2');
  assert.ok(Array.isArray(exported.entries));

  // The DO holds the untouched denial record from earlier in this test file's env.
  const entries = [['deny:api-restore',{until:Date.now()+60000}]];
  const dry = await (await worker.fetch(request('/api/backup/restore',{scope:'shared',entries},token),e,context)).json();
  assert.equal(dry.applied,false,'a restore request without apply only previews');
  const applied = await (await worker.fetch(request('/api/backup/restore',{scope:'shared',entries,apply:true},token),e,context)).json();
  assert.equal(applied.applied,true);
  assert.equal(applied.created,1);
  assert.equal((await worker.fetch(request('/api/backup/restore',{scope:'shared',entries,apply:true},'viewer'),e,context)).status,403,'a viewer cannot restore');
  assert.equal((await worker.fetch(request('/api/backup/restore',{scope:'shared',entries,bogus:true},token),e,context)).status,400,'unknown fields are rejected');
  assert.equal((await worker.fetch(request('/api/backup/restore',{scope:'shared',entries:[['deny:x'],['ok']]},token),e,context)).status,400,'malformed entries are rejected');
  assert.equal((await worker.fetch(request('/api/backup/restore',{scope:'shared',entries},token,{Origin:'https://evil.invalid'}),e,context)).status,403,'a restore is same-origin only');
  const audit = await (await worker.fetch(request('/api/audit',null,token),e,context)).json();
  assert.equal(audit.audit.some(x=>x.a==='restore_backup'),true,'an applied restore is auditable');
});


test('a reissued grant cannot approve or refer an older request after recovery',async()=>{
  const cp=binding();
  const grant={op:'botaccess',action:'set',userId:'123',target:'789',account:'dc_audit',role:'operator',scope:'linode:'+'b'.repeat(64)};
  const current=async()=> (await post(cp,{op:'botaccess',action:'list',userId:'789'})).grants[0].id;
  await post(cp,grant);
  const grantId=await current();
  const request={op:'botrequests',action:'add',userId:'789',owner:'123',account:grant.account,scope:grant.scope,grantId,serverId:'42',verb:'reboot'};
  const {id}=await post(cp,request);
  assert.ok(id);
  const saved=await post(cp,{op:'backup'});
  await post(cp,{...grant,role:'off'});
  await post(cp,grant);
  assert.notEqual(await current(),grantId);
  const replay=await post(cp,{op:'restore',entries:saved.entries,mode:'replace',apply:true});
  assert.equal(replay.created,0);
  assert.equal((await post(cp,request)).reason,'operator-required');
  const review={op:'botrequests',userId:'123',id};
  for(const action of ['approve','refer'])
    assert.equal((await post(cp,{...review,action,reason:'test'})).reason,'access-changed');
  assert.equal((await post(cp,{...review,action:'history'})).items.length,0);
  assert.equal((await post(cp,{...review,action:'list'})).items[0].reviewState,'access-changed');
});

test('revoked session cannot apply an already previewed restore',async()=>{
  const e=await adminEnv();
  const token=await auth(e);
  const entries=[['deny:postpreview',{until:Date.now()+60000}]];
  const replay=apply=>worker.fetch(request('/api/backup/restore',{scope:'shared',entries,apply},token),e,context);
  const preview=await replay(false);
  assert.equal(preview.status,200);
  assert.equal((await preview.json()).applied,false);
  const sid=token.slice(5).split('.')[0];
  assert.equal((await post(e.CONTROL_PLANE,{op:'deny',id:sid,until:Date.now()+60000})).ok,true);
  assert.equal((await replay(true)).status,401);
  assert.equal(dataOf(e.CONTROL_PLANE).has('deny:postpreview'),false);
});
