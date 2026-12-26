import test from 'node:test';
import assert from 'node:assert/strict';
import {historyPanel,projectionText,reportSeries} from './account-report-panels.js';
import {accountHealth,accountIssues,comparisonTable,snapshotNotes} from './panel-insights.js';
import {setupInstall,installPanel} from './panel-install.js';

const escape=value=>String(value).replaceAll('<','&lt;');
const money=(value,unit='USD')=>value+' '+unit;
const transfer=(day,used,source='account-pool',sampleSet=null)=>({day,transfer:{source,used,sampleSet}});
const points=[transfer('2026-11-01',4),transfer('2026-10-31',122),transfer('2026-11-02',10),transfer('2026-11-04',16)];

test('Reports select the last observation per UTC day, Monday week and calendar month',()=>{
  const series=group=>reportSeries([...points,null,transfer('2026-02-30',1),transfer('2026-11-05',null)],'traffic',group);
  assert.deepEqual(series('daily').points.map(r=>r.transfer.used),[122,4,10,16]);
  assert.deepEqual(series('weekly').points.map(r=>r.transfer.used),[4,16]);
  assert.deepEqual(series('monthly').points.map(r=>r.transfer.used),[122,16]);
  assert.deepEqual(series('monthly').comparable.map(r=>r.transfer.used),[16]);
});
test('Comparisons isolate samples, pool totals, prior months and currencies',()=>{
  const rows=[...points,transfer('2026-11-05',0,'sampled-egress','a'),transfer('2026-11-06',1,'sampled-egress','b'),transfer('2026-11-07',3,'sampled-egress','a')];
  assert.deepEqual(reportSeries(rows,'traffic','daily').comparable.map(r=>r.transfer.used),[0,3]);
  const cost=points.map(({day},i)=>({day,cost:{currency:i===0?'EUR':'USD',period:'calendar-mtd',start:'2026-11-01',value:i,partial:i===1}}));
  assert.deepEqual(reportSeries(cost,'cost','daily').comparable.map(r=>r.cost.value),[2,3]);
  const html=historyPanel({accounts:[{name:'<bad>',id:'id',points:rows}]},'traffic',escape,String,money);
  assert.match(html,/GiB/);
  assert.match(html,/122 GB/);
  assert.doesNotMatch(html,/<bad>|NaN|Infinity/);
});
test('The API estimate is shown only for eligible billing rows',()=>{
  const row={provider:'do',periodKind:'calendar-mtd',periodStart:'2026-11-01',currency:'USD',mtdUsage:10,projectedEom:{value:30,daysInMonth:30,elapsedDays:10}};
  assert.match(projectionText(row,String,money),/30 USD/);
  for(const change of [{provider:'linode'},{partial:true},{freshness:{stale:true}},{error:true},{mtdUsage:null},{periodStart:null},{projectedEom:null}]){
    assert.doesNotMatch(projectionText({...row,...change},String,money),/USD/);
  }
  const html=historyPanel({selected:'b',accounts:[{id:'a'},{id:'b'}]},'cost',escape,String,money,[{...row,providerId:'a'}]);
  assert.doesNotMatch(html,/30 USD/);
});
test('A recovered account retains only its recent error codes without echoing provider input',()=>{
  let issues=[];
  for(let i=0;i<8;i++)issues=accountIssues({status:'unavailable',reason:'<bad>',attemptedAt:String(i)},issues);
  assert.deepEqual(issues.map(entry=>entry.at),['7','6','5','4','3']);
  const row={status:'complete',elapsedMs:0};
  assert.deepEqual(accountIssues(row,issues),issues);
  const html=accountHealth(row,issues,{'read-failed':'error'},escape,String,String);
  assert.match(html,/0 میلی/);
  assert.doesNotMatch(html,/<bad>/);
});
test('Snapshot guidance does not expose an unverified disk action',()=>{
  for(const p of ['do','aws','linode']){
    assert.match(snapshotNotes(p),/هزینه/);
    assert.doesNotMatch(snapshotNotes(p),/button|data-action/);
  }
});
test('Comparison uses regional pricing without assuming a monthly price or missing quota',()=>{
  const a={s:'<a>',regionPrices:{eu:{monthly:24,hourly:0.04}},p:10,c:2,d:16,m:512,tr:2};
  const b={s:'b',ph:0.012};
  const html=comparisonTable(a,b,'eu',(p,r)=>p.regionPrices?.[r]||{monthly:p.p,hourly:p.ph},escape,String,money);
  for(const value of ['24 USD','0.012 USD','2 vCPU','16 GB','512 MB','2 TB','—'])assert(html.includes(value));
  assert.doesNotMatch(html,/<a>|10 USD|undefined/);
});
test('Install registration is HTTPS-only and uses fixed same-origin URLs',()=>{
  const events={},requests=[];
  globalThis.window={isSecureContext:true,matchMedia:()=>({matches:false}),addEventListener:(name,cb)=>events[name]=cb};
  globalThis.document={querySelector:()=>null,createElement:()=>({}),addEventListener:()=>{},head:{append:item=>requests.push(item.href)}};
  globalThis.location={protocol:'http:'};
  Object.defineProperty(navigator,'serviceWorker',{configurable:true,value:{register:async url=>requests.push(url)}});
  try{
    setupInstall();
    assert.deepEqual(requests,[]);
    location.protocol='https:';
    setupInstall();
    assert.deepEqual(requests,['/manifest.webmanifest','/sw.js']);
    assert.doesNotMatch(installPanel(),/data-install-app/);
    events.beforeinstallprompt({prompt(){},preventDefault(){}});
    assert.match(installPanel(),/data-install-app/);
    events.appinstalled();
    assert.equal(installPanel(),'');
  }finally{
    delete navigator.serviceWorker;
    delete globalThis.window;
    delete globalThis.document;
    delete globalThis.location;
  }
});
test('Snapshot review separates minimum disk, volume capacity, availability, partial results and actual charges',async()=>{
  const {snapshotList,backupVersionCount}=await import('./panel-insights.js');
  assert.match(backupVersionCount({snapshotsKept:null,verifiedMinimum:2},String),/حداقل 2/);
  assert.equal(backupVersionCount({snapshotsKept:0},String),'0');
  assert.doesNotMatch(backupVersionCount({snapshotsKept:null},String),/0/);
  const items=[{id:1,name:'<bad>',status:'unknown',sizeGB:1.25,minDiskGB:20,priceMonthly:22},
    {id:2,status:'available',volumeSizeGiB:50},{id:3,status:'pending'},{id:4,status:'failed'}];
  const html=snapshotList({partial:true,items},escape,String);
  for(const phrase of ['فهرست ناقص','نامشخص','1.25 GB','حداقل 20 GB','50 GiB','آماده','در حال آماده‌سازی','ناموفق','هزینه'])assert.ok(html.includes(phrase),phrase);
  assert.doesNotMatch(html,/<bad>|22|button|data-action|undefined/);
  assert.doesNotMatch(snapshotList({partial:true,items:[]},escape,String),/ثبت نشده/);
});

test('restore review requires an eligible snapshot, full list and explicit capability',async()=>{
 const {snapshotList}=await import('./panel-insights.js');
 const state={items:[{id:91,status:'available'},{id:92,status:'pending'},{id:93,status:'unknown'}]};
 assert.doesNotMatch(snapshotList(state,String,String),/data-backup/);
 assert.doesNotMatch(snapshotList({...state,partial:true},String,String,true),/data-backup/);
 const view=snapshotList(state,String,String,true);
 assert.match(view,/data-backup="91"/);
 assert.doesNotMatch(view,/data-backup="9[23]"/);
});

test('offline recovery checks use user-entered prices only and reject incompatible target capacity',async()=>{
 const {recoveryEstimate}=await import('./panel-insights.js');
 assert.equal(recoveryEstimate('۲۰','۳۰','۱٫۲۵','۳','۲').total,'8.50');
 assert.equal(recoveryEstimate('','30','','0','1').total,null);
 assert.equal(recoveryEstimate('','30','0','0','1').total,'0.00');
 assert.equal(recoveryEstimate('','30','3','1','1').compatible,null);
 assert.equal(recoveryEstimate('30','20','1','2','1').compatible,false);
 for(const val of ['-2','2e3','0x10','NaN','1.123456','<script>'])assert.throws(()=>recoveryEstimate('1','10',val,'0','1'));
 assert.throws(()=>recoveryEstimate('1','10','1','2','0'));
});
