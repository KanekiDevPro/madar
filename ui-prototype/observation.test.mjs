import test from 'node:test';
import assert from 'node:assert/strict';
import {parseObservation,activitySummary,idleReview,observationPanel,observationReport} from './observation.js';

const now=Date.UTC(2026,11,10,12,0,0);
const fixture=(overrides={})=>({
  format:'madar-observation-v1',samples:[40,20,0].map(seconds=>({
    at:now-seconds*1000,intervalSec:20,cpuPct:4.99,memoryPct:29.99,diskPct:50,networkBps:1023,
    services:['active','inactive','failed','unknown'],links:{up:1,down:0,unknown:0},...overrides
  }))
});
const read=value=>parseObservation(JSON.stringify(value),now);

test('accepts bounded chronological samples and localized numeric report',()=>{
  const samples=read(fixture());
  const summary=activitySummary(samples,now);
  assert.equal(summary.duration,60);
  assert.equal(summary.quiet,true);
  const html=observationReport(samples,20,now);
  assert.match(html,/20 USD/);
  assert.match(html,/فعال/);
  assert.match(html,/خطا/);
  assert.ok(html.indexOf('12:00:00')<html.indexOf('11:59:40'));
  assert.doesNotMatch(observationReport(samples,null,now),/USD/);
});
test('missing values stay unknown and cannot imply a quiet server',()=>{
  for(const fields of [{cpuPct:null},{memoryPct:null},{networkBps:null},{links:null},{links:{up:0,unknown:2,down:1}}]){
    const samples=read(fixture(fields));
    assert.equal(activitySummary(samples,now).quiet,false);
    assert.doesNotMatch(observationReport(samples,10,now),/USD/);
  }
  const unknown=read(fixture({diskPct:null,services:[]}));
  assert.match(observationReport(unknown,null,now),/سرویسی برای بررسی انتخاب نشده/);
});
test('stale, future, short and mixed activity histories do not trigger a low-use indicator',()=>{
  const data=fixture();
  const samples=read(data);
  assert.equal(activitySummary(samples,now+86_400_001).quiet,false);
  assert.equal(activitySummary(samples,now-1).quiet,false);
  assert.equal(activitySummary(samples.slice(-2),now).quiet,false);
  assert.equal(activitySummary(samples.map(s=>({...s,intervalSec:10})),now).quiet,false);
  for(const spec of [{cpuPct:5},{memoryPct:30},{networkBps:1024}]){
    const data=fixture();
    Object.assign(data.samples[0],spec);
    assert.equal(activitySummary(read(data),now).quiet,false);
  }
});
test('malformed, oversized, extra identity fields and untrusted states are rejected',()=>{
  for(const text of ['{',null,'[1]',JSON.stringify(fixture())+' '.repeat(65536),' '.repeat(65537),'آ'.repeat(33000)]){
    assert.throws(()=>parseObservation(text,now),/invalid-observation/);
  }
  for(const data of [null,{},[],{...fixture(),format:'v0'},{...fixture(),hostname:'test'},
    {...fixture(),samples:[]},{...fixture(),samples:Array(121).fill(fixture().samples[0])}]){
    assert.throws(()=>read(data),/invalid-observation/);
  }
  const bad=[{cpuPct:'0'},{networkBps:-1},{memoryPct:false},{diskPct:100.1},{links:{up:1,down:2}},
    {links:{up:1.1,down:0,unknown:1}},{links:{up:0,down:0,unknown:-1}},{ip:'127.0.0.1'},
    {services:['<img src=x>']},{services:['constructor']},{services:Array(9).fill('active')},
    {services:undefined},{intervalSec:0},{intervalSec:3601},{at:now+300001}];
  for(const patch of bad)assert.throws(()=>read(fixture(patch)),/invalid-observation/);
});
test('rejects counter intervals that overlap, skip time or change service order length',()=>{
  for(const change of [{at:now},{at:now-45_000},{intervalSec:10},{services:['active']}]){
    const data=fixture();
    Object.assign(data.samples[1],change);
    assert.throws(()=>read(data),/invalid-observation/);
  }
});
test('the file picker does not embed a server identity, account or file name',()=>{
  const html=observationPanel({name:'test-secret',providerName:'test-account',cost:12,ip:'1.2.3.4'},String);
  assert.doesNotMatch(html,/test-secret|test-account|1\.2\.3\.4|<form/);
  assert.match(html,/data-rate="12"/);
  assert.match(html,/type="file"/);
  assert.match(observationPanel({cost:'" onclick="oops'},String),/data-rate=""/);
});

const history=(count=288)=>({
  format:'madar-observation-v2',samples:Array.from({length:count},(_,i)=>({
    at:now-(count-i-1)*300000,intervalSec:300,cpuPct:2,memoryPct:15,diskPct:40,networkBps:200,
    services:['active'],links:{up:1,down:0,unknown:0}
  }))
});
test('only a complete day of quiet, healthy samples qualifies for a sustained review',()=>{
  const samples=read(history());
  assert.equal(activitySummary(samples,now).sustained,true);
  assert.equal(activitySummary(samples.slice(1),now).sustained,false);
  for(const patch of [{services:['failed']},{services:['unknown']},{services:['inactive']},{cpuPct:5},{networkBps:null},{diskPct:null}]){
    assert.equal(activitySummary([{...samples[0],...patch},...samples.slice(1)],now).sustained,false);
  }
  assert.equal(activitySummary(samples,now+86400001).sustained,false);
  assert.match(observationReport(samples,10,now),/کم‌فعالیتی پایدار/);
  assert.doesNotMatch(observationReport(samples,null,now),/کم‌فعالیتی پایدار/);
});
test('multi-day history summarizes all samples, caps table, retains service failures and rejects oversized histories',()=>{
  const data=history(2016);
  data.samples[0].services=['failed'];
  data.samples[1].services=['unknown'];
  data.samples[0].cpuPct=90;
  const html=observationReport(read(data),10,now);
  assert.match(html,/خطا 1 · نامعلوم 1/);
  assert.match(html,/90%/);
  assert.ok((html.match(/<tr>/g)||[]).length<=130);
  assert.throws(()=>read(history(2017)),/invalid-observation/);
  assert.throws(()=>read({...history(),format:'madar-observation-v1'}),/invalid-observation/);
  assert.throws(()=>read({...history(),host:'private'}),/invalid-observation/);
});

test('historical review prices only the longest complete day or longer, even with later activity',()=>{
  const data=history(580);
  data.samples[288].cpuPct=20;
  data.samples[579].networkBps=2000;
  for(const s of data.samples)s.services=['running','listening'];
  const samples=read(data);
  const result=idleReview(samples,30,now);
  assert.equal(result.from,samples[288].at);
  assert.equal(result.to,samples[578].at);
  assert.equal(result.seconds,290*300);
  assert.ok(Math.abs(result.usd-290/288)<1e-9);
  assert.equal(activitySummary(samples,now).sustained,false);
  const html=observationReport(samples,30,now);
  assert.match(html,/1\.01 USD/);
  assert.match(html,/ماه 30 روزه/);
  assert.match(html,/در حال گوش‌دادن/);
  for(const price of [null,-2,0,Infinity,'10']){
    assert.equal(idleReview(samples,price,now).usd,null);
    assert.doesNotMatch(observationReport(samples,price,now),/USD/);
  }
  assert.equal(idleReview(samples,30,now+86400001),null);
  assert.equal(idleReview(samples,30,now-1),null);
});

test('incomplete evidence, service concerns and spikes break a run even when total quiet time exceeds a day',()=>{
  for(const patch of [{cpuPct:5},{diskPct:null},{services:['unknown']},{services:['failed']},
    {services:['not-running']},{links:{up:0,down:1,unknown:0}},{networkBps:null}]){
    const data=history(500);
    Object.assign(data.samples[249],patch);
    const samples=read(data);
    assert.equal(idleReview(samples,30,now),null);
    assert.doesNotMatch(observationReport(samples,30,now),/ماه 30 روزه/);
  }
});

test('local link and unit diagnostics distinguish failed, missing, and observed operational states',()=>{
  const data=fixture({services:['not-running','unknown','listening','running']});
  data.samples[1].links={up:0,down:1,unknown:1};
  data.samples[2].links={up:0,down:1,unknown:0};
  const html=observationReport(read(data),null,now);
  assert.match(html,/حداقل یک رابط وصل 1 · همه قطع 1 · نامعلوم 1/);
  assert.match(html,/همهٔ رابط‌ها قطع‌اند/);
  assert.match(html,/گزارش محلی سرویس‌های شمارهٔ 1/);
  assert.match(html,/شمارهٔ 2 نام واحد/);
  assert.match(html,/آخرین اختلال ثبت‌شده/);
  const panel=observationPanel({},String);
  assert.match(panel,/--watch rolling.json --service nginx.service --health/);
  assert.match(panel,/دسترسی اینترنتی سنجیده نمی‌شود/);
});
