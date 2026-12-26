import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {billingInsights,comparablePlans,groupBudgets,metadataForm,reminderPanel,serverInsights,
  serverReminders,serverTrafficHistory,sshFingerprint,trafficInsights,transferTrend} from './server-insights.js';

const DAY=86_400_000, now=Date.UTC(2026,10,12,12);
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;');
const fa=n=>String(n);
const money=n=>n+' USD';
function daily(values,quota=150,at=now){
  return values.map((used,i)=>{
    const ms=at-(values.length-i-1)*DAY;
    return {day:new Date(ms).toISOString().slice(0,10),transfer:{at:ms,used,quota,source:'account-pool'}};
  });
}
const base={provider:'do',providerName:'Ocean',key:'k1',name:'test',providerId:'dc_1',id:'1',cpu:1,ram:2,disk:'50 GB',region:'ams',plan:'a1',cost:10,status:'off'};
const other={...base,provider:'linode',providerName:'L',providerId:'dc_2',key:'k2',cost:8};

test('pool forecast uses deltas and elapsed UTC time, including a spike against the preceding median',()=>{
  const points=daily([50,60,70,80,120]);
  const t=transferTrend(points,now);
  assert.equal(t.median,10);
  assert.equal(t.latest,40);
  assert.equal(t.average,17.5);
  assert.equal(t.spike,true);
  assert.equal(t.outcome,'expected');
  assert.equal(t.eta,now+(30/17.5)*DAY);
  assert.equal(points[0].transfer.used,50);
  points[4].transfer.at-=DAY/4;
  assert.equal(transferTrend(points,now).latest,40/.75);
});
test('samples require a matching server set and never imply a billed quota',()=>{
  const rows=daily([0,1,2,3,8]);
  for(const p of rows)Object.assign(p.transfer,{source:'sampled-egress',sampled:1,available:2,sampleSet:'a'.repeat(64)});
  const t=transferTrend(rows,now);
  assert.equal(t.spike,true);
  assert.equal(t.outcome,'unknown');
  assert.equal(t.eta,null);
  rows[2].transfer.sampleSet='b'.repeat(64);
  assert.equal(transferTrend(rows,now).count,2);
  delete rows.at(-1).transfer.sampleSet;
  assert.equal(transferTrend(rows,now),null);
});
test('resets, missing days, changing quotas and month boundaries end the trend',()=>{
  const points=daily([0,20,40,60,80]);
  const reset=daily([50,51,4,7,8]);
  assert.equal(transferTrend(reset,now).count,3);
  assert.equal(transferTrend(reset,now).eta,null);
  points[2].transfer.quota=200;
  assert.equal(transferTrend(points,now).count,2);
  points.splice(2,1);
  assert.equal(transferTrend(points,now).count,2);
  const first=Date.UTC(2026,11,1);
  assert.equal(transferTrend(daily([50,60,70,80],150,first),first).count,1);
  assert.equal(transferTrend(daily([0,0,0,0,0.01]),now).spike,false);
});
test('stale or missing data, near rollover and already reached limits avoid speculative dates',()=>{
  const rows=daily([0,1,2,3]);
  assert.equal(transferTrend(rows,now+2*DAY),null);
  assert.equal(transferTrend(rows,now-1),null);
  assert.equal(transferTrend([],now),null);
  assert.equal(transferTrend(rows,now).outcome,'next-month');
  assert.equal(transferTrend(daily([0,1,2,3],null),now).outcome,'unknown');
  assert.equal(transferTrend(daily([0,1,2,3],3),now).outcome,'reached');
  assert.equal(transferTrend(daily([0,1,2,3],3.5),now+DAY).outcome,'refresh');
  assert.equal(transferTrend(daily([1,1,1,1]),now).outcome,'unknown');
  assert.equal(transferTrend(daily([4,4,4,4],0),now).outcome,'unknown');
  assert.doesNotMatch(trafficInsights({accounts:[{name:'<img>',points:rows}]},esc,fa),/<img>/);
  assert.equal(trafficInsights({accounts:[],loading:true},esc,fa),'');
});
test('rate comparisons match complete capacity and deduplicate same plan within account/region',()=>{
  assert.deepEqual(comparablePlans([base,{...base,id:'2'},other]),[[other,{...base,id:'2'}]]);
  for(const mismatch of [{disk:null},{disk:'40 GB'},{cpu:2},{ram:1},{cost:null},{provider:'do'},{arch:'arm64'},{plan:'—'}]){
    assert.deepEqual(comparablePlans([base,{...other,...mismatch}]),[]);
  }
  const html=billingInsights([base,{...other,status:'active',priceApprox:true},{...base,name:'awsOff',provider:'aws',cost:5},
    {...base,name:'noPrice',cost:null}],esc,fa,money);
  assert.match(html,/data-key="k1"/);
  assert.doesNotMatch(html,/data-key="k2"|awsOff|noPrice/);
  assert.match(html,/≈ 8 USD/);
});
test('renewal boundaries are UTC and invalid dates do not turn into reminders',()=>{
  for(const [expiresOn,want] of [['2026-11-04','expired'],['2026-11-12','today'],['2026-11-19','renew'],['2026-11-20',null],['2026-02-30',null],['',null]]){
    assert.deepEqual(serverReminders(other,{expiresOn},now),want?[want]:[]);
  }
});
test('maintenance mutes only selected panel reminders and stops at the chosen time',()=>{
  const s={...other,traffic:100};
  const meta={budgetUsd:8,trafficGiB:100,expiresOn:'2026-11-13',maintenanceUntil:now+1,muteTraffic:true};
  assert.deepEqual(serverReminders(s,meta,now),['renew','cost']);
  assert.deepEqual(serverReminders(s,{...meta,muteCost:true,muteTraffic:false},now),['renew','traffic']);
  assert.deepEqual(serverReminders(s,meta,now+1),['renew','cost','traffic']);
  assert.deepEqual(serverReminders({...s,trafficPending:true,cost:null},meta,now+2),['renew']);
  assert.deepEqual(serverReminders({...base,traffic:101},meta,now+2),['renew','cost']);
  const doMeta={status:'partial',coverage:{requestedSeconds:100,coveredSeconds:95}};
  assert.deepEqual(serverReminders({...base,traffic:101,trafficMeta:doMeta},meta,now+2),['renew','cost','traffic']);
});
test('group budgets aggregate members with identical labels and handle conflicts, missing prices and rounding',()=>{
  const labelMap=new Map([['k1','<tag>'],['k2','<tag>']]);
  const meta=new Map([['k1',{groupBudgetUsd:18}]]);
  const servers=[base,other,{...base,key:'other'}];
  const [row]=groupBudgets(servers,meta,labelMap);
  assert.equal(row.status,'reached');
  assert.equal(row.total,18);
  assert.equal(row.count,2);
  assert.equal(groupBudgets([base,{...other,cost:null}],meta,labelMap)[0].status,'partial');
  meta.set('k2',{groupBudgetUsd:20});
  assert.equal(groupBudgets(servers,meta,labelMap)[0].status,'conflict');
  assert.doesNotMatch(reminderPanel(servers,meta,esc,fa,money,labelMap),/<tag>/);
  meta.delete('k2');
  meta.set('k1',{groupBudgetUsd:0.3});
  assert.equal(groupBudgets([{...base,cost:0.1},{...other,cost:0.2}],meta,labelMap)[0].status,'reached');
});
test('form and history escape stored input and disambiguate account identity',()=>{
  const m={note:'</textarea><img>',history:[{at:now,ip:'<img>',plan:'a1'},{at:now+DAY,ip:'1.2.3.4'}]};
  const form=metadataForm({...other,key:'" onfocus="bad'},m,esc,'<tag>');
  assert.doesNotMatch(form,/<img>|<tag>|" onfocus=/);
  assert.match(form,/name="groupBudgetUsd"/);
  assert.doesNotMatch(metadataForm(base,null,esc),/name="groupBudgetUsd"/);
  const panel=serverInsights(base,m,esc,fa,money);
  assert.ok(panel.indexOf('1.2.3.4')<panel.indexOf('a1'));
  assert.doesNotMatch(panel,/<img>/);
  assert.equal(serverInsights(base,null,esc,fa,money),'');
});
test('historical server traffic only compares adjacent counters within one UTC calendar month',()=>{
  const points=[18.21,16.1,33,null,25,24].map((trafficGiB,index)=>({at:Date.UTC(2026,11,5-index),trafficGiB}));
  assert.deepEqual(serverTrafficHistory(points),[2.11,null,null,null,null,null]);
  assert.deepEqual(serverTrafficHistory([{at:now}]),[]);
  const panel=serverInsights(other,{history:points},esc,n=>n==null?'—':String(n),money);
  assert.match(panel,/18\.21 \/ 2\.11/);
  assert.match(panel,/16\.1 \/ —/);
});
test('SSH digest covers the exact wire blob, rejects mismatched type and malformed fields',async()=>{
  const data=Buffer.concat([Buffer.from('0000000b','hex'),Buffer.from('ssh-ed25519'),Buffer.from('00000020','hex'),Buffer.alloc(32,42)]);
  const key='ssh-ed25519 '+data.toString('base64');
  const expected='SHA256:'+createHash('sha256').update(data).digest('base64').replace(/=+$/,'');
  assert.equal(await sshFingerprint(key+' admin@host'),expected);
  for(const invalid of [key.replace('ed25519','rsa'),key.slice(0,-4),key+'\n'+key,key+'AAAA',null,'ssh-ed25519 AAAAAA','-----BEGIN PRIVATE KEY-----']){
    assert.equal(await sshFingerprint(invalid),null);
  }
});

