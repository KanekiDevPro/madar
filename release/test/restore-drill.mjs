// Two independent SQLite stores, no provider credentials or network access.
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {verifyBackupEntries} from '../src/control-plane.js';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve,dirname} from 'node:path';

const root=resolve(tmpdir()), dir=await mkdtemp(join(root,'madar-drill-'));
assert.equal(dirname(dir),root);
let external=0, runtime;
const open=async store=>{
  runtime=new Miniflare(convertV4MiniflareOptions({
    host:'127.0.0.1',port:0,cf:false,modules:true,scriptPath:'dist/managedatacenter.mjs',
    resourcePersistencePath:join(dir,store),compatibilityDate:'2026-10-01',
    durableObjects:{CONTROL_PLANE:{className:'ControlPlane',useSQLite:true}},
    outboundService:()=>{external++;throw new Error('Outbound calls disabled');}
  }));
  const ns=await runtime.getDurableObjectNamespace('CONTROL_PLANE');
  return async(scope,body)=>{
    const stub=ns.get(ns.idFromName('fixture:'+scope));
    const r=await stub.fetch('https://control/',{method:'POST',body:JSON.stringify({userId:'123',...body})});
    assert.equal(r.status,200);
    return r.json();
  };
};
const good=({entries,total,digest,auditOnly})=>verifyBackupEntries(entries,total,total,digest,false,auditOnly);
const scopes=['first','second'], now=Date.now(), snapshots=[];
try{
  let call=await open('source');
  for(const scope of scopes){
    await call(scope,{op:'operation',id:'same-id',value:{state:'unknown',serverId:'42',providerId:scope,warning:'Unverified',workflow:'resize',plannedSteps:['stop','resize','start']}});
    await call(scope,{op:'legalhold',enabled:true,reason:scope});
    await call(scope,{op:'deny',id:'revoked',until:now+3600000});
    await call(scope,{op:'deny',id:'expired',until:now-1000});
    const page=await call(scope,{op:'backup'});
    assert.equal(page.done,true);
    assert.equal(page.total,4);
    assert.equal(await good(page),true);
    snapshots.push(page);
  }
  // A grant from an older backup must stay revoked after a restore.
  const grant={op:'botaccess',action:'set',target:'789',account:'dc_audit',role:'operator',scope:'linode:'+'a'.repeat(64)};
  assert.equal((await call('access',grant)).ok,true);
  const {grants}=await call('access',{op:'botaccess',action:'list',userId:'789'});
  const request={op:'botrequests',action:'add',userId:'789',owner:'123',account:grant.account,scope:grant.scope,grantId:grants[0].id,serverId:'42',verb:'reboot'};
  assert.equal((await call('access',request)).ok,true);
  const audit=await call('access',{op:'backup'});
  assert.equal(audit.auditOnly.count,2);
  assert.equal((await call('access',{...grant,role:'off'})).ok,true);
  async function checkAccess(mode){
    const result=await call('access',{op:'restore',entries:audit.entries,mode,apply:true});
    assert.equal(result.skipped,2);
    assert.equal(result.created,0);
    assert.equal((await call('access',request)).reason,'operator-required');
    assert.deepEqual((await call('access',{op:'botaccess',action:'list',userId:'789'})).grants,[]);
  }
  await checkAccess('replace');
  await runtime.dispose();
  call=await open('destination');
  await checkAccess('create');
  const started=performance.now();
  assert.equal((await call('access',request)).reason,'operator-required');
  assert.equal((await call('access',{op:'backup'})).total,0);
  for(const [i,scope] of scopes.entries()){
    const page=snapshots[i];
    const restore=async(snapshot,apply)=>{
      assert.equal(await good(snapshot),true,'bad snapshot');
      return call(scope,{op:'restore',entries:snapshot.entries,apply});
    };
    const broken=structuredClone(page);
    broken.entries.at(-1)[1].providerId='other';
    await assert.rejects(restore(broken,true),/bad snapshot/);
    await assert.rejects(restore({...page,entries:page.entries.slice(1)},true),/bad snapshot/);
    assert.equal((await restore(page,false)).created,4);
    assert.equal((await call(scope,{op:'backup'})).total,0);
    assert.equal((await restore(page,true)).created,4);
    assert.equal((await restore(page,true)).skipped,4);
  }
  const restoreMs=Math.round(performance.now()-started);
  await runtime.dispose();
  call=await open('destination');
  for(const [i,scope] of scopes.entries()){
    assert.equal((await call(scope,{op:'backup'})).digest,snapshots[i].digest);
    assert.equal((await call(scope,{op:'legalholdget'})).hold.reason,scope);
    // Restoring a backup must not resurrect signed sessions. Verify that
    // the denial expiry itself still works once a live session is registered.
    for(const id of ['expired','revoked']){
      assert.equal((await call(scope,{op:'denycheck',id})).denied,true);
      assert.equal((await call(scope,{op:'session-register',id,exp:Date.now()+60000})).ok,true);
    }
    assert.equal((await call(scope,{op:'denycheck',id:'expired'})).denied,false);
    assert.equal((await call(scope,{op:'denycheck',id:'revoked'})).denied,true);
    const rec=(await call(scope,{op:'operation',id:'same-id'})).operation;
    assert.equal(rec.providerId,scope);
    assert.equal(rec.restoredWorkflow.pending,true);
    assert.equal((await call(scope,{op:'acquire',resource:'42'})).reason,'uncertain');
  }
  assert.equal(external,0);
  console.log(JSON.stringify({stores:2,scopes:3,records:8,auditOnlySkipped:2,restarted:true,digestsMatched:2,restoreMs,external}));
}finally{
  await runtime?.dispose();
  await rm(dir,{recursive:true,force:true,maxRetries:3});
}
