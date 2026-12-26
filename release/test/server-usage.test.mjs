import test from 'node:test';
import assert from 'node:assert/strict';
import {serverMetadata} from '../src/server-metadata.js';
import {usageTemplate,readUsageReport} from '../src/server-usage.js';
import {serverReminders,serverInsights} from '../../ui-prototype/server-insights.js';

const now=Date.UTC(2026,11,6,16);
const scope={provider:'aws',account:'dc_audit',serverId:'i-abcdef12',region:'us-east-1'};
const report=usageTemplate(scope,now);
report.complete=true;
report.days.forEach((row,i)=>{row[1]=0.1;row[2]=(i===4?12:1)*2**30;});
const usageReport=JSON.stringify(report),settings={usageReport,spendLimitUsd:0.5,trafficGiB:16};
const server={id:scope.serverId,providerId:scope.account,provider:scope.provider,region:scope.region,cost:99};
test('complete UTC resource observations separate spend from rates and NetworkOut from account totals',t=>{
  t.mock.timers.enable({apis:['Date'],now});
  const r=readUsageReport(usageReport,scope,now);
  assert.equal(r.spendUsd,0.5);
  assert.equal(r.trafficGiB,16);
  assert.equal(r.through,'2026-12-05');
  assert.equal(r.trend.spike,true);
  assert.equal(r.networkHistory[0].at,Date.UTC(2026,11,2)-1);
  assert.deepEqual(serverReminders(server,settings,now),['spend','network']);
  assert.deepEqual(serverReminders(server,{...settings,spendLimitUsd:1},now),['network']);
  assert.deepEqual(serverReminders(server,{...settings,muteCost:true,maintenanceUntil:now+1},now),['network']);
  assert.deepEqual(serverReminders(server,settings,now+86400000),[]);
  const html=serverInsights(server,settings,String,String,String);
  assert.match(html,/NetworkOut/);
  assert.match(html,/data-spend/);
  assert.match(html,/جهش/);
  assert.doesNotMatch(html,/پوشش یا داده/);
});

test('missing days, stale, partial, wrong scope, wrong metric and mixed units cannot trigger alerts',()=>{
  for(const patch of [{complete:false},{region:'us-east-2'},{account:'dc_other'},{serverId:'i-11223344'},
    {cost:'account-USD'},{cost:'forecast'},{traffic:'NetworkIn'},{currency:'EUR'},{NextPageToken:'token'},
    {days:report.days.slice(1)},{days:[report.days[1],...report.days.slice(1)]},
    ...[[-1,1],[0,-1],[0,1.2],[0,null],['1',0],[0,2**53],[null,1],[0.0000001,1]].map(pair=>({
      days:[['2026-12-01',...pair],...report.days.slice(1)]}))]){
    assert.equal(readUsageReport(JSON.stringify({...report,...patch}),scope,now),null,JSON.stringify(patch));
  }
  for(const at of [now-86400000,now+86400000,Date.UTC(2027,0,6),Date.UTC(2026,11,1)]){
    assert.equal(readUsageReport(usageReport,scope,at),null);
  }
  for(const provider of ['do','linode']){
    const owner={...scope,provider,serverId:'42',region:null};
    const data=usageTemplate(owner,now);
    data.complete=true;
    data.days.forEach(row=>{row[1]=0;});
    assert.equal(readUsageReport(JSON.stringify(data),owner,now).spendUsd,0);
    assert.equal(readUsageReport(JSON.stringify({...report,...owner}),owner,now),null);
  }
});

test('metadata and scheduled signals preserve attribution, maintenance, quiet hours, deduplication and deletion',async()=>{
  const store=new Map();
  const tx={get:key=>structuredClone(store.get(key)),put:(key,value)=>store.set(key,structuredClone(value)),
    list:({prefix})=>new Map([...store].filter(([key])=>key.startsWith(prefix)))};
  const call=(action,body={},at=now)=>serverMetadata(tx,{userId:'123',action,...body},at);
  const save=(data,revision)=>call('metadata',{account:scope.account,serverId:scope.serverId,providerType:'aws',
    providerRegion:scope.region,metadata:JSON.stringify(data),revision});
  const claim=async(body={},at=now)=>(await call('signals',{accounts:[scope.account],rows:[],scopes:[scope],...body},at)).alerts;
  assert.equal((await save({...settings,usageReport:'{}'})).ok,false);
  assert.equal((await save({...settings,maintenanceUntil:now+1,muteCost:true})).ok,true);
  const [item]=(await call('list')).items;
  assert.equal(item.networkHistory.length,5);
  assert.deepEqual(await claim({quiet:true}),[]);
  assert.deepEqual(await claim({scopes:[{...scope,region:'us-east-2'}]}),[]);
  assert.deepEqual(await claim({},now+86400000),[]);
  const [first]=await claim();
  assert.match(first.text,/NetworkOut 16.00/);
  assert.match(first.text,/جهش/);
  assert.doesNotMatch(first.text,/USD/);
  const [second]=await claim({},now+1);
  assert.match(second.text,/0.50 \/ 0.5 USD/);
  assert.doesNotMatch(second.text,/NetworkOut/);
  assert.deepEqual(await claim({},now+2),[]);
  assert.equal((await save({},item.revision)).ok,true);
  assert.equal((await call('list')).items[0].networkHistory,undefined);
});
