import test from 'node:test';
import assert from 'node:assert/strict';
import worker,{__testHooks as h} from '../src/worker.js';
import {environment,context,request,mockNetwork,provider} from './helpers.mjs';

const status=async(e,route='status')=>(await (await worker.fetch(request('/api/backup/'+route+'?scope=shared'),e,context)).json()).scopes[0];
const prefix='scheduled-backup:auth-v2:';
test('quota fallback checks recent entries individually, ignores missing copies and corrupt versions',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.UTC(2026,10,10)});
  const e=environment();
  e.SCHEDULED_BACKUP_MIN_INTERVAL_MS=0;
  e.KV.list=async()=>{throw Error('429')};
  for(let i=1;i<=3;i++){
    e.CONTROL_PLANE.get('v2:auth-v2').data.set('deny:test',{until:i});
    await h.runScheduledBackup(e);
    t.mock.timers.tick(1000);
  }
  const keys=[...e.KV.data.keys()].filter(key=>key.startsWith(prefix)).sort();
  assert.equal(keys.length,3);
  const current=await status(e);
  assert.equal(current.snapshotsKept,null);
  assert.equal(current.verifiedMinimum,3);
  await e.KV.delete(keys[1]);
  await e.KV.put(keys[2],'{}');
  const fallback=await status(e);
  assert.equal(fallback.verifiedMinimum,1);
  assert.equal(fallback.lastBackupAt,keys[0].slice(prefix.length));
  const preview=await status(e,'retention/preview');
  assert.equal(preview.snapshotsKept,null);
  assert.equal(preview.verifiedMinimum,1);
  assert.equal(preview.lastHealthyBackup.key,keys[0]);
});
test('incomplete KV pages never authorize pruning or produce an exact count',async()=>{
  const e=environment();
  const old=Array.from({length:18},(_,i)=>prefix+new Date(1000+i).toISOString());
  for(const key of old)await e.KV.put(key,'{}');
  e.KV.list=async()=>({keys:old.map(name=>({name})),list_complete:false,cursor:'next'});
  await h.runScheduledBackup(e);
  assert.equal((await status(e)).snapshotsKept,null);
  assert.ok(old.every(key=>e.KV.data.has(key)));
});
test('R2 readback mismatch never reports a copied backup',async()=>{
  const e=environment();
  e.BACKUP_ARCHIVE={put:async key=>({key}),get:async()=>({text:async()=>'{}'})};
  await h.runScheduledBackup(e);
  const row=await status(e);
  assert.equal(row.status,'current');
  assert.equal(row.archiveStatus,'failed');
});
test('an opt-in heartbeat returns only a boolean and fails closed on absent, failed, stale or invalid cron runs',async()=>{
  const e=environment();
  const ping=()=>worker.fetch(new Request('https://audit.invalid/healthz'),e,context);
  assert.equal((await ping()).status,404);
  e.PUBLIC_CRON_HEALTH='1';
  const data=e.CONTROL_PLANE.get('v2:auth-v2').data;
  const now=Date.now();
  for(const latest of [null,{started:now,finished:now,failed:['private']},{started:0,finished:now-721000,failed:[]},{started:now,finished:now+20000,failed:[]}]){
    data.set('cron:latest',latest);
    const response=await ping();
    assert.equal(response.status,503);
    assert.deepEqual(await response.json(),{ok:false});
  }
  data.set('cron:latest',{started:now-1000,finished:now,failed:[]});
  const response=await ping();
  assert.equal(response.status,200);
  assert.deepEqual(await response.json(),{ok:true});
  assert.match(response.headers.get('Cache-Control'),/no-store/);
});
test('DigitalOcean snapshots distinguish unknown availability, partial lists and minimum disk',async()=>{
  const e=environment();
  await e.KV.put('providers_123',JSON.stringify([{...provider,type:'do',accountId:'fixture-do'}]));
  mockNetwork(url=>url.includes('/snapshots?')?Response.json({snapshots:[
    {resource_id:42,resource_type:'droplet',id:11,min_disk_size:20,size_gigabytes:1.25},
    {resource_id:42,resource_type:'volume',id:12,status:'available'},
    {resource_id:42,resource_type:'droplet',id:13,status:'available'}
  ],links:{pages:{next:'https://invalid.example/'}}}):Response.json({droplet:{id:42,name:'fixture',status:'off'}}));
  const response=await worker.fetch(request('/api/action',{providerId:provider.id,serverId:'42',action:'snaps'}),e,context);
  const body=await response.json();
  assert.equal(response.status,200,JSON.stringify(body));
  assert.deepEqual(body.snapshots.map(s=>[s.id,s.status]),[[11,'unknown'],[13,'available']]);
  assert.equal(body.snapshots[0].sizeGB,1.25);
  assert.equal(body.snapshots[0].minDiskGB,20);
  assert.equal(body.partial,true);
});

test('offline R2 readiness refuses ambiguous bindings, deletion or invalid prefix even with an enabled lifecycle',async()=>{
  const {archiveReadiness}=await import('../scripts/recovery-check.mjs');
  const {readFile}=await import('node:fs/promises');
  const policy=JSON.parse(await readFile(new URL('../scripts/r2-backup-lifecycle.json',import.meta.url),'utf8'));
  const row={binding:'BACKUP_ARCHIVE',bucket_name:'fixture-backup'};
  const cfg={r2_buckets:[row]};
  assert.equal(archiveReadiness(cfg,policy).ok,true);
  for(const config of [{},{r2_buckets:[row,row]},{r2_buckets:[{...row,remote:true}]},{r2_buckets:[{...row,bucket_name:'__FILL_BUCKET__'}]}]){
    assert.equal(archiveReadiness(config,policy).ok,false);
  }
  for(const diff of [{deleteObjectsTransition:{}},{enabled:false},{conditions:{prefix:'madar/'}}]){
    assert.equal(archiveReadiness(cfg,{rules:[{...policy.rules[0],...diff}]}).ok,false);
  }
});
test('the monitor requires a fresh JSON success and never follows redirects or sends credentials',async()=>{
  const {checkHeartbeat}=await import('../scripts/recovery-check.mjs');
  const fixture=async(url,options)=>{
    assert.equal(String(url),'https://audit.invalid/healthz');
    assert.equal(options.redirect,'error');
    assert.equal(options.credentials,'omit');
    return Response.json({ok:true});
  };
  assert.equal((await checkHeartbeat('https://audit.invalid',fixture)).ok,true);
  for(const bad of ['https://token@audit.invalid','http://audit.invalid','https://audit.invalid/?key=secret']){
    assert.equal((await checkHeartbeat(bad,async()=>Response.json({ok:true}))).ok,false);
  }
  for(const result of [new Response('login'),Response.json({ok:true},{status:503}),Response.json({ok:false}),Response.json({ok:true,extra:'unexpected'})]){
    assert.equal((await checkHeartbeat('https://audit.invalid',async()=>result)).ok,false);
  }
});

test('external health loop reports failure and recovery once and never overlaps checks',async()=>{
  const {watchHeartbeat}=await import('../scripts/recovery-check.mjs');
  const controller=new AbortController(),events=[];
  const probes=[true,false,false,true,true];
  let busy=false;
  await watchHeartbeat('https://fixture.invalid',{
    signal:controller.signal,
    probe:async()=>{assert.equal(busy,false);busy=true;await Promise.resolve();busy=false;return {ok:probes.shift()};},
    pause:async()=>{if(!probes.length)controller.abort();},
    report:({state})=>events.push(state)
  });
  assert.deepEqual(events,['healthy','unavailable','recovered']);
});
