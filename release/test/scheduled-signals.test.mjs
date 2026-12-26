import test from 'node:test';
import assert from 'node:assert/strict';
import {__testHooks as hooks} from '../src/worker.js';
import {environment,mockNetwork,provider} from './helpers.mjs';

async function setup(t,count=2){
  const env=environment(),time=Date.parse('2026-11-16T10:00:00Z');
  t.mock.timers.enable({apis:['Date'],now:time});
  await env.KV.put('providers_123',JSON.stringify([provider]));
  const calls=mockNetwork(url=>{
    if(url.includes('telegram'))return Response.json({ok:true,result:{message_id:5}});
    if(url.includes('/linode/types/'))return Response.json({price:{monthly:6},region_prices:[{id:'us-west',monthly:18}]});
    if(/instances\/\d+\/transfer/.test(url))return Response.json({used_bytes:12*2**30});
    if(url.includes('/linode/instances'))return Response.json({data:Array.from({length:count},(_,i)=>({
      id:i+1,status:'running',ipv4:['192.0.2.1'],type:'g6-standard',region:'us-west'
    })),pages:1,page:1});
    if(url.includes('/account/transfer'))return Response.json({quota:1000,used:250});
    return Response.json({balance:0,balance_uninvoiced:0});
  });
  const rpc=(action,fields={},user='123')=>hooks.controlCall(env,user,'auth',{op:'server-meta',action,...fields});
  const save=(id,data,revision,user)=>rpc('metadata',{serverId:String(id),account:provider.id,metadata:JSON.stringify(data),revision},user);
  const run=()=>hooks.runMonitoringForUser('123',env);
  const messages=()=>calls.filter(c=>c.url.includes('sendMessage')).map(c=>JSON.parse(c.body).text);
  const reads=()=>calls.filter(c=>/instances\/\d+\/transfer/.test(c.url));
  return {env,time,calls,save,rpc,run,reads,messages};
}

test('cron reads only selected instances, records scoped samples, deduplicates rate and usage alerts',async t=>{
  const {save,rpc,run,reads,messages,calls}=await setup(t);
  await save(1,{trafficGiB:10,budgetUsd:15,note:'private'});
  await save(2,{note:'note only'});
  await save(2,{trafficGiB:1},undefined,'456');
  await run();await run();
  assert.equal(reads().length,1);
  assert.equal((await rpc('list')).items[0].history[0].trafficGiB,12);
  assert.equal((await rpc('list',{},'456')).items[0].history.length,0);
  assert.match(messages().join(' '),/18.00/);
  assert.match(messages().join(' '),/12.00/);
  assert.doesNotMatch(messages().join(' '),/private/);
  t.mock.timers.tick(86400000);
  await run();
  assert.equal((await rpc('list')).items[0].history.length,2);
  assert.equal(messages().length,1);
  assert.ok(calls.every(c=>c.url.includes('telegram')||c.method==='GET'));
});

test('maintenance ends selectively, cancelled reviews cannot be delivered and confirmed reviews never run',async t=>{
  const {save,run,rpc,messages,calls,time}=await setup(t);
  const plan={at:time+60000,verb:'reboot',approved:true};
  await save(1,{plan,muteCost:true,maintenanceUntil:time+120000,budgetUsd:15,trafficGiB:2});
  await save(2,{plan});
  const {items}=await rpc('list');
  await save(2,{},items[1].revision);
  t.mock.timers.tick(61000);
  await run();
  assert.match(messages().join(' '),/راه‌اندازی مجدد/);
  assert.doesNotMatch(messages().join(' '),/18.00|dc_audit \/ 2/);
  assert.match(messages().join(' '),/12.00/);
  t.mock.timers.tick(60000);
  await run();await run();
  assert.match(messages().at(-1),/18.00/);
  assert.equal(messages().join('').split('راه‌اندازی مجدد').length,2);
  assert.ok(calls.every(c=>c.url.includes('telegram')||c.method==='GET'));
});

test('limit four probes per user and rotate eligible servers across ticks under account silence',async t=>{
  const {env,save,reads,run,messages}=await setup(t,7);
  for(let i=1;i<=7;i++)await save(i,{trafficGiB:1});
  await hooks.controlCall(env,'123','auth',{op:'account-report',action:'settings',account:provider.id,routine:false,frequency:'off'});
  await run();assert.equal(reads().length,4);
  await run();assert.equal(reads().length,7);
  assert.equal(messages().length,0);
});

test('account traffic spike uses comparable days and is claimed once even without the panel',async t=>{
  const {env,run,messages,time}=await setup(t);
  for(let i=4;i>0;i--)await hooks.recordAccountObservation('123',provider.id,{at:time-i*86400000,transferUsedGb:10-i,transferQuotaGb:1000},env);
  await run();await run();await run();
  assert.equal(messages().length,1);
  assert.match(messages()[0],/جهش/);
});

test('quiet hours defer current alerts, skip a cancelled review and do not leak queued text',async t=>{
  const {env,save,rpc,run,reads,messages,time}=await setup(t);
  await env.KV.put('bot-quiet-hours:123',JSON.stringify({start:780,end:840}));
  await save(1,{trafficGiB:2,plan:{at:time+1000,verb:'shutdown',approved:true}});
  t.mock.timers.tick(2000);
  await run();
  assert.equal(messages().length,0);
  const first=(await rpc('list')).items[0];
  assert.equal(first.history[0].trafficGiB,12);
  assert.equal(first.monitor,undefined);
  await save(1,{trafficGiB:2},first.revision);
  t.mock.timers.tick(3600000);
  await run();
  assert.equal(messages().length,1);
  assert.doesNotMatch(messages()[0],/خاموش/);
  assert.equal(reads().length,1);
});

test('DigitalOcean sampling requires valid coverage for at least 90% of the expected lifetime',async()=>{
  const {sampledEgress}=await import('../src/scheduled-signals.js');
  const row={status:'partial',usedBytes:2**30,coverage:{requestedSeconds:100,coveredSeconds:89}};
  assert.equal(sampledEgress(row),null);
  const creationCoverage={status:'known',coverage:{requestedSeconds:90,coveredSeconds:81}};
  assert.equal(sampledEgress({...row,creationCoverage}),1);
  assert.equal(sampledEgress({...row,creationCoverage,error:true}),null);
  assert.equal(sampledEgress({...row,creationCoverage,usedBytes:0}),0);
  assert.equal(sampledEgress({...row,creationCoverage,usedBytes:null}),null);
});

test('opt-in without threshold can detect a spike on one server under a stable account, and a mute excludes that spike',async t=>{
  const {time,save,rpc}=await setup(t);
  await save(1,{sampleTraffic:true});
  await save(2,{sampleTraffic:true,muteTraffic:true,maintenanceUntil:time+86400000});
  const {items}=await rpc('subscriptions');
  const claim=amount=>rpc('signals',{accounts:[provider.id],rows:items.map(item=>({...item,trafficGiB:amount}))});
  t.mock.timers.setTime(time-4*86400000);
  for(const n of [1,2,3,4]){
    assert.deepEqual((await claim(n)).alerts,[]);
    t.mock.timers.tick(86400000);
  }
  const signals=await Promise.all([claim(40),claim(40)]);
  const alerts=signals.flatMap(result=>result.alerts);
  assert.equal(alerts.length,1);
  assert.equal(alerts[0].serverId,'1');
  assert.match(alerts[0].text,/جهش/);
  t.mock.timers.tick(3600000);
  assert.deepEqual((await claim(40)).alerts,[]);
});

test('unrelated edits keep a due reminder, cannot create or revive it without approval',async t=>{
 const {save,rpc,time}=await setup(t);
 const plan={at:time+60000,verb:'reboot',approved:true};
 assert.equal((await save(1,{keepPlan:true})).ok,false);
 assert.equal((await save(1,{plan})).ok,true);
 const current=async()=> (await rpc('list')).items[0];
 const initial=await current();
 t.mock.timers.tick(90000);
 assert.equal((await save(1,{keepPlan:true,plan},initial.revision)).ok,false);
 assert.equal((await save(1,{note:'ok',keepPlan:true},initial.revision)).ok,true);
 const changed=await current();
 assert.equal(changed.note,'ok');
 assert.deepEqual(changed.plan,initial.plan);
 assert.equal((await save(1,{},changed.revision)).ok,true);
 assert.equal((await save(1,{keepPlan:true},changed.revision)).ok,false);
 assert.equal((await current()).plan,null);
});
