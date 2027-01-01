import test from 'node:test';
import assert from 'node:assert/strict';
import {createApiClient,ApiError,matchesReceipt,normalizeServer,normalizePanelPrefs,panelPrefsUpdatedAt,knownNumber,csvCell,doCoverageAlert,doCoverageBasis,DO_COVERAGE_THRESHOLD,buildServersCsv,SERVER_CSV_COLUMNS} from './api-client.js';
const origin='https://panel.invalid';
test('a viewer can request one server timeline without dispatching or reconciling an operation',async()=>{
  const {client,calls,setResponder}=setup();
  setResponder(()=>Response.json({ok:true,authenticated:true,role:'viewer'}));
  await client.authenticate('viewer');
  setResponder(()=>Response.json({ok:true,operations:[]}));
  const data=await client.request('/api/operation?providerId=dc_local&serverId=42');
  assert.deepEqual(data.operations,[]);
  assert.equal(calls.at(-1).options.method,'GET');
  assert.equal(new URL(calls.at(-1).url).search,'?providerId=dc_local&serverId=42');
  const cursor='next-page_2026';
  await client.request('/api/operation?providerId=dc_local&serverId=42&cursor='+cursor);
  assert.equal(new URL(calls.at(-1).url).searchParams.get('cursor'),cursor);
  const count=calls.length;
  await assert.rejects(client.request('/api/operation?providerId=dc_local&cursor='+cursor),ApiError);
  await assert.rejects(client.request('/api/operation?providerId=dc_local&serverId=42&cursor=x&cursor=y'),ApiError);
  assert.equal(calls.length,count);
});
const setup=()=>{const calls=[];let responder=()=>Response.json({ok:true,authenticated:true,role:'admin'});const client=createApiClient({origin,fetchImpl:async(url,options)=>{calls.push({url,options});return responder(url,options);}});return {client,calls,setResponder:fn=>responder=fn};};
test('same origin, fixed methods and exact query allowlist reject arbitrary endpoints',async()=>{const {client,calls}=setup();for(const path of ['https://evil.invalid/api/auth','//evil.invalid/api/auth','/api/auth?key=secret','/api/servers?bootstrap=secret','/api/servers#token','/api/../','/api/bot-message'])await assert.rejects(client.request(path),ApiError);assert.equal(calls.length,0);assert.throws(()=>createApiClient({origin:'http://external.invalid'}),ApiError);});
test('auth stays memory-only and transport never redirects or retries',async()=>{const {client,calls}=setup();await client.authenticate('  secret  ');await client.request('/api/servers');const call=calls[1];assert.equal(new Headers(call.options.headers).get('X-Auth-Key'),'secret');assert.equal(call.options.redirect,'error');assert.equal(call.options.credentials,'omit');assert.equal(call.options.cache,'no-store');assert.equal(new URL(call.url).search,'');client.reset();await assert.rejects(client.request('/api/servers'));assert.equal(calls.length,2);});
test('viewer mutation blocked before network; auth role must be recognized',async()=>{const {client,calls,setResponder}=setup();setResponder(()=>Response.json({ok:true,authenticated:true,role:'viewer'}));await client.authenticate('viewer');await assert.rejects(client.request('/api/action',{method:'POST',body:{action:'shutdown'},key:'valid-key-123'}),e=>e.status===403);assert.equal(calls.length,1);setResponder(()=>Response.json({ok:true,authenticated:true,role:'unexpected'}));await assert.rejects(client.authenticate('key'));assert.equal(client.authenticated,false);});
test('mutation requires idempotency and sends precisely one request; timeouts uncertain',async()=>{const {client,calls,setResponder}=setup();await client.authenticate('secret');await assert.rejects(client.request('/api/action',{method:'POST',body:{action:'shutdown'}}));setResponder(()=>{throw Error('network down');});await assert.rejects(client.request('/api/action',{method:'POST',body:{providerId:'dc_one',serverId:'42',action:'shutdown'},key:'once-key-123'}),e=>e.uncertain===true);assert.equal(calls.length,2);assert.equal(new Headers(calls[1].options.headers).get('Idempotency-Key'),'once-key-123');});
test('unauthorized clears memory and calls expiry handler',async()=>{let expired=0;let count=0;const client=createApiClient({origin,onUnauthorized:()=>expired++,fetchImpl:async()=>++count===1?Response.json({ok:true,authenticated:true,role:'admin'}):Response.json({error:true},{status:401})});await client.authenticate('secret');await assert.rejects(client.request('/api/servers'));assert.equal(client.authenticated,false);assert.equal(expired,1);});
test('bootstrap validates issued session and logout failure still clears memory',async()=>{let n=0;const client=createApiClient({origin,fetchImpl:async()=>{n++;if(n===1)return Response.json({ok:true,session:'sess_fixture',expiresAt:Date.now()+60000});if(n===2)return Response.json({ok:true,authenticated:true,role:'admin'});return Response.json({ok:false},{status:503});}});await client.bootstrap({password:'fixture'});assert.equal(client.authenticated,true);await assert.rejects(client.logout());assert.equal(client.authenticated,false);});
test('non-JSON unauthorized also expires session, explicit uncertainty is preserved',async()=>{let expired=0,n=0;const client=createApiClient({origin,onUnauthorized:()=>expired++,fetchImpl:async()=>++n===1?Response.json({ok:true,authenticated:true,role:'admin'}):new Response('expired',{status:401})});await client.authenticate('key');await assert.rejects(client.request('/api/servers'));assert.equal(client.authenticated,false);assert.equal(expired,1);const setupClient=setup();await setupClient.client.authenticate('key');setupClient.setResponder(()=>Response.json({error:true,effect:{operationId:'old'}},{status:409}));await assert.rejects(setupClient.client.request('/api/action',{method:'POST',body:{action:'reboot'},key:'safe-key-123'}),e=>e.uncertain===true);});
test('old inflight read cannot restore a revoked session',async()=>{let resolve;const {client,setResponder}=setup();await client.authenticate('secret');setResponder(()=>new Promise(r=>resolve=r));const response=client.request('/api/servers');client.reset();resolve(Response.json({ok:true,servers:[{name:'private'}]}));await assert.rejects(response);});
test('null remains unknown, measured zero remains zero and composite identities never collide',()=>{assert.equal(knownNumber(null),null);assert.equal(knownNumber(''),null);assert.equal(knownNumber(false),null);assert.equal(knownNumber(0),0);const one=normalizeServer({id:'42',providerId:'one',provider:'do',price:null,trafficUsedGB:0});const two=normalizeServer({id:'42',providerId:'two',provider:'do'});assert.notEqual(one.key,two.key);assert.equal(one.cost,null);assert.equal(one.traffic,0);});
test('CSV cells neutralize spreadsheet formulas and escape quotes',()=>{assert.equal(csvCell('=SUM(1,2)'),`"'=SUM(1,2)"`);assert.equal(csvCell('  @danger'),`"'  @danger"`);assert.equal(csvCell('a"b'),'"a""b"');});
const covered=(seconds,traffic=0)=>({provider:'do',traffic,trafficMeta:{status:seconds===1000?'ok':'partial',coverage:{requestedSeconds:1000,coveredSeconds:seconds,percent:seconds/10}}});
test('coverage threshold is strict, uses unrounded seconds, measured zero is data',()=>{
 assert.equal(DO_COVERAGE_THRESHOLD,90);
 for(const seconds of [900,1000])assert.equal(doCoverageAlert(covered(seconds)),null);
 assert.equal(doCoverageAlert(covered(899.99)).code,'low-coverage');
 assert.equal(doCoverageAlert({...covered(800),trafficMeta:{...covered(800).trafficMeta,coverage:{requestedSeconds:1000,coveredSeconds:800,percent:100}}}).percent,80);
 assert.equal(doCoverageAlert({...covered(800),provider:'aws'}),null);
 assert.equal(doCoverageAlert({...covered(800),provider:'linode'}),null);
});
test('unavailable and unknown coverage are distinct and fail closed on invalid metadata',()=>{
 for(const traffic of [null,undefined,-1])assert.equal(doCoverageAlert({...covered(1000),traffic}).code,'traffic-unavailable');
 for(const status of ['error','unavailable'])assert.equal(doCoverageAlert({...covered(1000),trafficMeta:{status}}).code,'traffic-unavailable');
 for(const coverage of [null,{}, {requestedSeconds:0,coveredSeconds:0},{requestedSeconds:1000,coveredSeconds:1001},{requestedSeconds:1000,coveredSeconds:null},{requestedSeconds:1000,coveredSeconds:0}])assert.equal(doCoverageAlert({provider:'do',traffic:0,trafficMeta:{status:'partial',coverage}}).code,'coverage-unknown');
 assert.equal(doCoverageAlert({provider:'do',traffic:0}).code,'coverage-unknown');
 assert.equal(doCoverageAlert(covered(800)).code,'low-coverage');assert.equal(doCoverageAlert(covered(1000)),null);
});
test('creation basis avoids false alerts for young droplets, falls back explicitly and respects unknown data',()=>{
 const fresh={...covered(100),trafficMeta:{...covered(100).trafficMeta,creationCoverage:{status:'known',reason:null,coverage:{requestedSeconds:100,coveredSeconds:100,percent:100}}}};
 assert.equal(doCoverageAlert(fresh),null);assert.equal(doCoverageBasis(fresh.trafficMeta).basis,'since-creation-in-month');
 fresh.trafficMeta.creationCoverage.coverage.coveredSeconds=89.99;assert.equal(doCoverageAlert(fresh).code,'low-coverage');assert.equal(doCoverageAlert(fresh).basis,'since-creation-in-month');
 fresh.trafficMeta.creationCoverage.coverage.coveredSeconds=90;assert.equal(doCoverageAlert(fresh),null);
 assert.equal(doCoverageAlert({...fresh,traffic:null}).code,'traffic-unavailable');
 for(const [status,reason]of [['unknown','creation-time-missing'],['invalid','creation-time-invalid'],['future','creation-time-future']]){const fallback={...fresh,trafficMeta:{...fresh.trafficMeta,creationCoverage:{status,reason,coverage:null}}};assert.equal(doCoverageAlert(fallback).basis,'calendar-month-fallback');assert.equal(doCoverageAlert(fallback).basisReason,reason);}
 for(const creationCoverage of [{status:'known',coverage:null},{status:'not-yet-elapsed',reason:'no-elapsed-time',coverage:{requestedSeconds:0,coveredSeconds:0,percent:null}}])assert.equal(doCoverageAlert({...fresh,trafficMeta:{...fresh.trafficMeta,creationCoverage}}).code,'coverage-unknown');
});
test('CSV preserves original monthly columns and appends lifetime basis even when there is no alert',()=>{
 const meta={...covered(100).trafficMeta,creationCoverage:{status:'known',reason:null,createdAt:'2026-10-13T00:00:00.000Z',periodStart:'2026-10-13T00:00:00.000Z',periodEnd:'2026-10-13T00:01:40.000Z',coverage:{requestedSeconds:100,coveredSeconds:100,missingSeconds:0,percent:100}}};
 const [header,row]=parseCsv(buildServersCsv([{provider:'do',traffic:0,trafficMeta:meta}]));const r=Object.fromEntries(header.map((h,i)=>[h,row[i]]));assert.equal(header.length,53);assert.equal(header[41],'exported_at_utc');assert.equal(r.traffic_coverage_percent,'10');assert.equal(r.traffic_requested_seconds,'1000');assert.equal(r.traffic_creation_coverage_percent,'100');assert.equal(r.traffic_creation_requested_seconds,'100');assert.equal(r.traffic_alert_basis,'since-creation-in-month');assert.equal(r.traffic_coverage_alert,'');assert.equal(r.traffic_creation_reason,'');assert.equal(r.traffic_created_at_utc,meta.creationCoverage.createdAt);
 const [fallbackHeader,fallbackRow]=parseCsv(buildServersCsv([covered(100)]));const fallback=Object.fromEntries(fallbackHeader.map((h,i)=>[h,fallbackRow[i]]));assert.equal(fallback.traffic_alert_basis,'calendar-month-fallback');assert.equal(fallback.traffic_alert_basis_reason,'creation-time-missing');assert.equal(fallback.traffic_creation_coverage_percent,'');
});
// Parse quoted fields independently, including embedded comma/newline/quotes.
function parseCsv(content){const rows=[];let row=[],field='',quoted=false;const source=content.replace(/^\ufeff/,'');for(let i=0;i<source.length;i++){const ch=source[i];if(ch==='"'){if(quoted&&source[i+1]==='"'){field+='"';i++;}else quoted=!quoted;}else if(!quoted&&ch===','){row.push(field);field='';}else if(!quoted&&ch==='\r'&&source[i+1]==='\n'){row.push(field);rows.push(row);row=[];field='';i++;}else field+=ch;}row.push(field);rows.push(row);assert.equal(quoted,false);return rows;}
test('CSV appends audit provenance, coverage, causes and policy; null is blank and zero retained',()=>{
 const at='2026-10-13T00:00:00.000Z',meta={source:'DO monitoring',inputUnit:'Mbps',confidence:'sampled-estimate',status:'partial',period:'calendar-month',periodStart:'2026-10-01T00:00:00.000Z',periodEnd:at,retrievedAt:at,reason:'partial-coverage',reasonMessage:'فقط بخشی, از "بازه"\nپوشش دارد',assumptions:'not billing',quotaMeaning:'unknown',coverage:{requestedSeconds:1000,coveredSeconds:800,missingSeconds:200,percent:80,sampleCount:3,validSampleCount:3,invalidSampleCount:0,duplicateSampleCount:0,conflictingTimestampCount:0,intervalCount:2,rejectedGapCount:0,cadenceSeconds:400,maxGapSeconds:1200,firstSampleAt:at,lastSampleAt:at}};
 const s=normalizeServer({id:'42',providerId:'one',provider:'do',name:'=SUM(1,2)',price:null,trafficUsedGB:0,trafficMeta:meta});
 const missing=normalizeServer({...s,providerId:'two',trafficUsedGB:null,trafficMeta:{...meta,status:'error',reason:'permission-denied',reasonMessage:'@hostile',upstreamStatus:403,coverage:null}});
 const csv=buildServersCsv([s,missing],at);assert.ok(csv.startsWith('\ufeff'));const [header,...rows]=parseCsv(csv);assert.deepEqual(header,SERVER_CSV_COLUMNS);assert.equal(new Set(header).size,header.length);assert.deepEqual(header.slice(0,9),['name','providerId','serverId','provider','region','ip','state','plan_monthly_usd','traffic_gib']);assert.ok(rows.every(row=>row.length===header.length));
 const [one,two]=rows.map(row=>Object.fromEntries(header.map((h,i)=>[h,row[i]])));
 assert.equal(one.name,"'=SUM(1,2)");assert.equal(one.plan_monthly_usd,'');assert.equal(one.traffic_gib,'0');assert.equal(two.traffic_gib,'');assert.equal(one.traffic_output_unit,'GiB');assert.equal(one.traffic_input_unit,'Mbps');assert.equal(one.traffic_coverage_percent,'80');assert.equal(one.traffic_covered_seconds,'800');assert.equal(one.traffic_invalid_sample_count,'0');assert.equal(one.traffic_period_start_utc,meta.periodStart);assert.equal(one.traffic_period_end_utc,at);assert.equal(one.exported_at_utc,at);assert.equal(one.traffic_reason_message,meta.reasonMessage);assert.equal(two.traffic_reason_message,"'@hostile");assert.equal(two.traffic_upstream_status,'403');assert.equal(two.traffic_coverage_percent,'');assert.equal(one.traffic_coverage_alert,'low-coverage');assert.equal(two.traffic_coverage_alert,'traffic-unavailable');assert.equal(one.traffic_alert_threshold_percent,'90');assert.match(one.traffic_value_precision,/rounded-to-0.01-GiB/);assert.equal(one.traffic_assumptions,'not billing');
});
test('CSV contains no raw token and no fabricated metadata for other providers',()=>{const rows=parseCsv(buildServersCsv([{provider:'aws',id:'42',providerId:'aws-one',traffic:null,cost:0,token:'must-not-export',trafficMeta:{source:'unavailable'}}],'2026-10-13T00:00:00.000Z'));const r=Object.fromEntries(rows[0].map((h,i)=>[h,rows[1][i]]));assert.equal(r.plan_monthly_usd,'0');assert.equal(r.traffic_gib,'');assert.equal(r.traffic_input_unit,'');assert.equal(r.traffic_coverage_alert,'');assert.equal(r.traffic_alert_threshold_percent,'');assert.ok(!JSON.stringify(rows).includes('must-not-export'));assert.equal(parseCsv(buildServersCsv([])).length,1);});
test('panel preferences are readable and writable for viewer without claiming an operation',async()=>{
 const {client,calls,setResponder}=setup();
 setResponder(url=>url.endsWith('/api/prefs')?Response.json({ok:true,prefs:{density:'compact',views:[{id:'view_alpha',name:'DO فعال',filter:'do',view:'cards',query:'api'}]},updatedAt:'2026-10-25T00:00:00.000Z'}):url.endsWith('/api/prefs/save')||url.endsWith('/api/prefs/reset')?Response.json({ok:true,prefs:{density:'comfortable',views:[]},updatedAt:null}):Response.json({ok:true,authenticated:true,role:'viewer'}));
 await client.authenticate('viewer');
 const read=normalizePanelPrefs(await client.request('/api/prefs'));
 assert.equal(read.density,'compact');assert.deepEqual(read.views,[{id:'view_alpha',name:'DO فعال',filter:'do',query:'api',view:'cards'}]);
 await client.request('/api/prefs/save',{method:'POST',body:{density:'comfortable',views:'[]'}});
 const call=calls.at(-1);assert.equal(new Headers(call.options.headers).get('Idempotency-Key'),null);assert.equal(new Headers(call.options.headers).get('X-Auth-Key'),'viewer');
 const reset=normalizePanelPrefs(await client.request('/api/prefs/reset',{method:'POST',body:{}}));
 assert.deepEqual(reset,{density:'comfortable',views:[]});
 assert.equal(new Headers(calls.at(-1).options.headers).get('Idempotency-Key'),null);
 assert.throws(()=>normalizePanelPrefs({ok:true}),ApiError);
 assert.equal(panelPrefsUpdatedAt({updatedAt:'2026-10-25T00:00:00.000Z'}),'2026-10-25T00:00:00.000Z');
 for(const updatedAt of [null,undefined,'','not-a-date',42,{}])assert.equal(panelPrefsUpdatedAt({updatedAt}),null);
 assert.deepEqual(normalizePanelPrefs({prefs:{density:'weird',views:[{id:'a',name:'  '},{id:'b',name:'x'.repeat(40),filter:'aws',query:7,view:'cards'}]}}),{density:'comfortable',views:[{id:'b',name:'x'.repeat(32),filter:'aws',query:'',view:'cards'}]});
});
test('snaps read-only action permitted for viewer without idempotency key; operation ack requires admin',async()=>{
 const {client,calls,setResponder}=setup();
 setResponder((url,options)=>url.endsWith('/api/auth')?Response.json({ok:true,authenticated:true,role:'viewer'}):Response.json({ok:true,snapshots:[{id:'snap-1',name:'s1',status:'available'}]}));
 await client.authenticate('viewer');
 const snapsRes=await client.request('/api/action',{method:'POST',body:{providerId:'dc_one',serverId:'42',action:'snaps'}});
 assert.equal(snapsRes.snapshots.length,1);
 assert.equal(new Headers(calls.at(-1).options.headers).get('Idempotency-Key'),null);
 await assert.rejects(client.request('/api/operation/ack',{method:'POST',body:{providerId:'dc_one',serverId:'42',operationId:'op-1'}}),e=>e.status===403);
});

test('safe localized status messages distinguish throttling and uncertain mutations',async()=>{
  const {client,setResponder}=setup();
  await client.authenticate('secret');
  const unauthorized=setup();
  await unauthorized.client.authenticate('secret');
  unauthorized.setResponder(()=>Response.json({error:true},{status:401}));
  await assert.rejects(unauthorized.client.request('/api/servers'),e=>e.status===401&&/نشست/.test(e.message));
  for(const [status,pattern] of [[403,/دسترسی/],[404,/پیدا/],[409,/تغییر/],[429,/محدود/],[503,/موقت/]]){
    setResponder(()=>Response.json({error:true,message:'provider-secret'},{status}));
    await assert.rejects(client.request('/api/servers'),e=>pattern.test(e.message)&&!e.message.includes('provider-secret'));
  }
  await assert.rejects(client.request('/api/action',{method:'POST',body:{action:'reboot'},key:'safe-key-123'}),e=>e.uncertain&&/نامعلوم/.test(e.message));
});

test('sign-out detaches old reads immediately and cannot clear a newer login',async()=>{
  const {client,calls,setResponder}=setup();
  await client.authenticate('sess_previous');
  let finish;
  setResponder(()=>new Promise(resolve=>{finish=resolve;}));
  const signOut=client.logout();
  assert.equal(client.authenticated,false);
  assert.equal(calls.at(-1).options.headers.get('X-Auth-Key'),'sess_previous');
  setResponder(()=>Response.json({ok:true,authenticated:true,role:'viewer'}));
  await client.authenticate('next');
  finish(Response.json({ok:true,revoked:true}));
  assert.equal((await signOut).revoked,true);
  assert.equal(client.role,'viewer');
});
test('revocation requires an explicit boolean and a signed session requires true',async()=>{
  for(const data of [{ok:true,revoked:'yes'},{revoked:true},{ok:true,revoked:false}]){
    const {client,setResponder}=setup();
    await client.authenticate('sess_fixture');
    setResponder(()=>Response.json(data));
    await assert.rejects(client.logout(),ApiError);
    assert.equal(client.authenticated,false);
  }
});
test('only the snapshot listing route can use the read-only action exception',async()=>{
  const {client,calls,setResponder}=setup();
  setResponder(()=>Response.json({ok:true,authenticated:true,role:'viewer'}));
  await client.authenticate('viewer');
  const options={method:'POST',body:{action:'snaps'}};
  await client.request('/api/action',options);
  for(const path of ['/api/create-server','/api/workspace/save','/api/operator-access/update'])
    await assert.rejects(client.request(path,options),error=>error.status===403);
  assert.equal(calls.length,2);
});

test('only a matching create refusal before dispatch can disambiguate 503',async()=>{
  const {client,calls,setResponder}=setup();
  await client.authenticate('local-admin');
  const key='fixture-1234';
  for(const patch of [{},{operationId:undefined},{operationId:'wrong-id'},{unknown:true},{timeout:true},{effect:true},{duplicate:true},{safeToRetry:false},{operationState:'failed'}]){
    setResponder(()=>Response.json({error:true,operationId:key,operationState:'not-started',safeToRetry:true,...patch},{status:503}));
    await assert.rejects(client.request('/api/create-server',{method:'POST',key,body:{}}),e=>e.uncertain===(Object.keys(patch).length!==0));
  }
  assert.equal(calls.filter(c=>new URL(c.url).pathname==='/api/create-server').length,9);
});

test('a receipt read must match all three identifiers before status or locks change',()=>{
  const receipt={id:'operation-1',providerId:'dc_test',serverId:'42'};
  assert.ok(matchesReceipt(receipt,{...receipt,serverId:42}));
  for(const patch of [{id:undefined},{providerId:undefined},{serverId:null},{id:'other'},{providerId:'dc_else'},{serverId:'43'}]){
    assert.equal(matchesReceipt(receipt,{...receipt,...patch}),false);
  }
});
