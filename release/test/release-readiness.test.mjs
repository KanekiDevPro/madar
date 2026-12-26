import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareReadiness} from '../scripts/release-readiness.mjs';
import {alertWebhook,archiveReadiness,watchHeartbeat,checkHeartbeat} from '../scripts/recovery-check.mjs';
import {archiveDrill} from '../scripts/archive-drill.mjs';
import {binding} from './helpers.mjs';
import {readFile,writeFile,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const policy=JSON.parse(await readFile(new URL('../scripts/r2-backup-lifecycle.json',import.meta.url)));
const base={name:'fixture',triggers:{crons:['*/3 * * * *']},vars:{APP_MODE:'local'},r2_buckets:[{binding:'OTHER',bucket_name:'other'}],migrations:[{tag:'one'}]};
test('readiness does not deploy, overwrite, mutate or implicitly enable options',()=>{
 const original=structuredClone(base);
 const result=prepareReadiness(base,policy,{bucket:'test-archive',heartbeat:true});
 assert.deepEqual(base,original);
 assert.deepEqual(result.config.migrations,base.migrations);
 assert.equal(result.config.vars.PUBLIC_CRON_HEALTH,'1');
 assert.equal(result.config.r2_buckets[0].binding,'OTHER');
 assert.equal(result.archive.ok,true);
 assert.equal(result.archive.remoteVerified,false);
 assert.deepEqual(prepareReadiness(result.config,policy,{bucket:'test-archive'}).config,result.config);
 assert.deepEqual(prepareReadiness(base,policy).config,base);
 for(const bucket of ['a','other','NOT-A-BUCKET','a/b','bucket-'])assert.throws(()=>prepareReadiness(base,policy,{bucket}));
 assert.throws(()=>prepareReadiness(result.config,policy,{bucket:'wrong'}));
 assert.throws(()=>prepareReadiness(base,{rules:[]},{bucket:'valid'}));
 assert.throws(()=>prepareReadiness({...base,triggers:{}},policy,{heartbeat:true}));
 assert.throws(()=>prepareReadiness({...base,env:{}},policy,{heartbeat:true}));
});

test('offline checks reject ambiguous archive destinations, extra transitions and malformed cron fields',()=>{
  const archive={binding:'BACKUP_ARCHIVE',bucket_name:'fixture-archive'};
  const config={...base,r2_buckets:[archive]};
  for(const diff of [
    {vars:{BACKUP_ARCHIVE:'collision'}},
    {r2_buckets:[archive,{binding:'OTHER',bucket_name:archive.bucket_name}]},
    {r2_buckets:[archive,{binding:'OTHER',preview_bucket_name:archive.bucket_name}]},
    {r2_buckets:[{...archive,remote:'true'}]}
  ]){
    assert.equal(archiveReadiness({...config,...diff},policy).ok,false);
    assert.throws(()=>prepareReadiness({...config,...diff},policy,{bucket:archive.bucket_name}));
  }
  assert.equal(archiveReadiness(config,{rules:[{...policy.rules[0],storageClassTransitions:[{}]}]}).ok,false);
  for(const crons of [[' '],['* *'],['__CRON__ * * * *']]){
    assert.throws(()=>prepareReadiness({...config,triggers:{crons}},policy,{heartbeat:true}));
  }
});

test('watcher rejects cached and oversized success responses from a proxy',async()=>{
  for(const response of [
    Response.json({ok:true},{headers:{Age:'60'}}),
    new Response(' '.repeat(1024)+'{"ok":true}',{headers:{'Content-Type':'application/json'}})
  ])assert.equal((await checkHeartbeat('https://monitor.invalid',async()=>response)).ok,false);
});

test('independent watcher retries both transitions, deduplicates successes and never exposes webhook details',async()=>{
  const origin='https://monitor.invalid',endpoint='https://notify.invalid/hooks/private-token';
  for(const bad of [origin,'http://notify.invalid','https://user@notify.invalid','https://notify.invalid/#private']){
    assert.throws(()=>alertWebhook(origin,bad));
  }
  const events=[],failures=[],sent=[],probes=[200,503,503,503,200,200,200];
  const controller=new AbortController();
  const notify=alertWebhook(origin,endpoint,async(url,options)=>{
    sent.push({url:String(url),options});
    if(sent.length===1)throw Error(endpoint);
    return new Response(null,{status:sent.length===3?429:204});
  });
  await watchHeartbeat(origin,{
    signal:controller.signal,notify,report:row=>events.push(row),failed:row=>failures.push(row),
    probe:source=>checkHeartbeat(source,async()=>{
      const status=probes.shift();
      return Response.json({ok:status===200},{status});
    }),
    pause:async()=>{if(!probes.length)controller.abort();}
  });
  assert.deepEqual(events.map(row=>row.state),['healthy','unavailable','recovered']);
  assert.deepEqual(failures.map(row=>row.state),['unavailable','recovered']);
  assert.doesNotMatch(JSON.stringify({events,failures}),/private-token|invalid/);
  const ids=sent.map(row=>row.options.headers['Idempotency-Key']);
  assert.ok(ids[0]&&ids[2]);
  assert.deepEqual(ids,[ids[0],ids[0],ids[2],ids[2]]);
  assert.notEqual(ids[0],ids[2]);
  for(const [index,{url,options}] of sent.entries()){
    assert.equal(url,endpoint);
    assert.equal(options.method,'POST');
    assert.equal(options.credentials,'omit');
    assert.equal(options.redirect,'error');
    assert.deepEqual(JSON.parse(options.body),{monitor:'madar-cron',...events[index<2?1:2],unavailableSince:events[1].at});
  }
});

test('a missed outage is summarized on recovery without retrying a stale failure',async()=>{
  const controller=new AbortController(),sent=[],probes=[false,true,true];
  await watchHeartbeat('https://monitor.invalid',{
    signal:controller.signal,probe:async()=>({ok:probes.shift()}),report:()=>{},failed:()=>{},
    notify:async event=>{sent.push(event);return event.state==='recovered';},
    pause:async()=>{if(!probes.length)controller.abort();}
  });
  assert.deepEqual(sent.map(row=>row.state),['unavailable','recovered']);
  assert.equal(sent[1].unavailableSince,sent[0].at);
});

test('offline R2 drill checks independent bytes, path, record integrity, audit-only entries and a multi-page restore',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'madar-archive-'));
  t.after(()=>rm(dir,{force:true,recursive:true}));
  const kv=join(dir,'kv.json'),r2=join(dir,'r2.json');
  const source=binding().get('fixture');
  for(let i=0;i<612;i++)source.data.set('deny:'+i,{until:i});
  source.data.set('bot-access:fixture',[{role:'operator'}]);
  source.data.set('pwd:fixture',{exp:0});
  source.data.set('legalhold',{enabled:true,by:'user',reason:'private',at:1});
  const capture=await (await source.fetch('https://control/',{method:'POST',body:JSON.stringify({op:'scheduledbackup'})})).json();
  const snapshot={...capture,scope:'test/scope',version:2,takenAt:new Date().toISOString()};
  const objectKey='madar/control-plane/test%2Fscope/'+snapshot.takenAt+'.json';
  const save=async data=>Promise.all([kv,r2].map(path=>writeFile(path,JSON.stringify(data))));
  await save(snapshot);
  const drill=()=>archiveDrill(kv,r2,objectKey);
  assert.deepEqual(await drill(),{ok:true,scope:'offline-restore',remoteVerified:false,restored:613,skipped:2,within24h:true});
  assert.equal((await archiveDrill(kv,kv,objectKey)).failedAt,'inputs');
  assert.equal((await archiveDrill(kv,r2,objectKey+'x')).failedAt,'snapshot');
  await writeFile(r2,JSON.stringify(snapshot)+'\n');
  assert.equal((await drill()).failedAt,'copy');
  for(const diff of [{digest:'invalid'},{auditOnly:null},{count:0}]){
    await save({...snapshot,...diff});
    assert.equal((await drill()).failedAt,'digest');
  }
  await save({...snapshot,truncated:true});
  assert.equal((await drill()).failedAt,'snapshot');
});
