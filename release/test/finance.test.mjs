import test from 'node:test';
import assert from 'node:assert/strict';
import worker,{__testHooks as h} from '../src/worker.js';
import {comparableBillingPeriods} from '../src/billing-period.js';
import {environment,context,request,mockNetwork,provider} from './helpers.mjs';
test('AWS GetCredits uses documented JSON 1.0 operation and preserves grant restrictions',async()=>{
 const e=environment();Object.assign(e,{AWS_ACCOUNT_ID:'123456789012',AWS_ACCESS_KEY_ID:'fixture',AWS_SECRET_ACCESS_KEY:'fixture'});
 const calls=mockNetwork(()=>Response.json({credits:[{creditId:'one',remainingAmount:{currencyAmount:'12.5',currencyCode:'USD'},creditStatus:'ENABLED',applicableProductNames:['EC2'],creditSharingType:'NONE',endDate:Math.floor(Date.now()/1000)+86400}]}));
 const out=await h.awsCreditBalance(e);assert.equal(out.remaining,12.5);assert.equal(out.conditional,true);assert.deepEqual(out.credits[0].services,['EC2']);
 assert.equal(calls[0].url,'https://billing.us-east-1.amazonaws.com/');assert.equal(calls[0].headers['X-Amz-Target'],'AWSBilling.GetCredits');assert.match(calls[0].headers['Content-Type'],/1\.0/);assert.equal(JSON.parse(calls[0].body).accountId,'123456789012');
});
test('AWS missing account and denied credits stay unknown, not zero',async()=>{const e=environment();assert.equal((await h.awsCreditBalance(e)).error,true);});
test('rate integration explicit units, sorted samples, gaps and no extrapolation',async()=>{
 assert.equal(h.integrateBandwidth([[60,'8'],[0,'8']],600,'Mbps'),60000000);
 assert.equal(h.integrateBandwidth([[0,'8'],[60,'8']],600,'bps'),60);
 assert.equal(h.integrateBandwidth([[0,'8'],[60,'8']],600,null),null);
 assert.equal(h.integrateBandwidth([[0,8],[3600,8]],3600,'Mbps'),null);
 const e=environment();e.DO_BANDWIDTH_UNIT='Mbps';const p={...provider,type:'do'};
 const now=Math.floor(Date.now()/1000);
 mockNetwork(()=>Response.json({status:'success',data:{resultType:'matrix',result:[{metric:{host_id:'42',interface:'public',direction:'outbound'},values:[[now-60,8],[now,8]]}]}}));
 const out=await h.getDigitalOceanTraffic(p,'42',e);assert.equal(out.usedBytes,60000000);assert.equal(out.quotaBytes,null);assert.equal(out.confidence,'sampled-estimate');assert.equal(out.coverage.coveredSeconds,60);
});
test('missing DO unit uses documented Mbps, not an environment guess',async()=>{const e=environment(),now=Math.floor(Date.now()/1000);const calls=mockNetwork(()=>Response.json({data:{result:[{values:[[now-60,0],[now,0]]}]}}));const out=await h.getDigitalOceanTraffic({...provider,type:'do'},'42',e);assert.equal(calls.length,1);assert.equal(out.usedBytes,0);assert.equal(out.unavailable,false);assert.equal(out.unit,'Mbps');});
test('Linode resolver uses exact region hourly and monthly price',async()=>{
 const e=environment();await e.KV.put('catalog5_linode_'+provider.id,JSON.stringify({regions:[{s:'us-east'}],images:[],sizes:[{s:'g6-nanode-1',p:5,h:0.007,regionPrices:{'us-east':{monthly:8,hourly:0.012}}}]}));
 const out=await h.priceForPlan({...provider,region:'us-east'},'g6-nanode-1',e);assert.equal(out.price,8);assert.equal(out.hourly,0.012);assert.equal(out.approx,false);
});
test('conditional promotions never added to general balance; provider estimates not exact',()=>{
 const out=h.normalizeBillingSnapshot('linode',{balance:'-10',balance_uninvoiced:'20',active_promotions:[{credit_remaining:'90',credit_monthly_cap:'5'}],transfer:{}},{nowISO:new Date().toISOString()});assert.equal(out.availableCredit,10);assert.equal(out.promoCreditRemaining,90);assert.equal(out.invoiceConfidence,'provider-estimated');
 const a=h.normalizeBillingSnapshot('aws',{cache:{mtdUnblended:4,unit:'EUR',providerEstimated:true,updatedAt:new Date().toISOString()}},{nowISO:new Date().toISOString()});assert.equal(a.mtdUsage,null);assert.equal(a.currency,'EUR');assert.equal(a.providerEstimated,true);
});
test('two DO aliases counted once, incompatible periods not summed',async()=>{
 const e=environment();await e.KV.put('providers_123',JSON.stringify([{...provider,type:'do'},{...provider,id:'dc_second',type:'do'},{...provider,id:'dc_ln'}]));
 mockNetwork(url=>{if(url.includes('digitalocean')){if(url.endsWith('/account'))return Response.json({account:{uuid:'same'}});if(url.endsWith('/balance'))return Response.json({month_to_date_usage:'5',account_balance:'0'});return Response.json({status:{balance:'20'}})}if(url.endsWith('/account'))return Response.json({euuid:'ln-account',balance_uninvoiced:'3',balance:'0'});return Response.json({used:1,quota:10,billable:0})});
 const out=await (await worker.fetch(request('/api/billing'),e,context)).json();assert.equal(out.billing.snapshots.do.mtdUsage,5);assert.equal(out.billing.accountAliases.length,1);assert.equal(out.billing.aggregate.value,null);assert.equal(out.billing.aggregate.comparablePeriods,false);
});
test('two Linode accounts with unconfirmed invoice windows retain individual amounts without a combined total',async()=>{
 const e=environment();
 await e.KV.put('providers_123',JSON.stringify([
  {...provider,id:'dc_first',token:'fixture-linode-first'},
  {...provider,id:'dc_second',token:'fixture-linode-second'},
 ]));
 mockNetwork((url,options)=>{
  const first=options.headers?.Authorization==='Bearer fixture-linode-first';
  if(url.endsWith('/account'))return Response.json({euuid:first?'linode-first':'linode-second',balance_uninvoiced:first?'3':'5',balance:'0'});
  return Response.json({used:1,quota:10,billable:0});
 });
 const response=await worker.fetch(request('/api/billing'),e,context);
 assert.equal(response.status,200);
 const {billing}=await response.json();
 assert.deepEqual(billing.accounts.map(row=>row.mtdUsage),[3,5]);
 assert.equal(billing.aggregate.comparablePeriods,false);
 assert.equal(billing.aggregate.value,null);
 assert.equal(billing.snapshots.linode.invoiceEstimate,null);
});
test('mapLimit bounds concurrency and preserves item order',async()=>{
 let current=0,peak=0;const out=await h.mapLimit(Array.from({length:40},(_,i)=>i),4,async i=>{current++;peak=Math.max(peak,current);await new Promise(r=>setTimeout(r,2));current--;return i*2});assert.equal(peak,4);assert.deepEqual(out,Array.from({length:40},(_,i)=>i*2));
});

test('financial windows compare both ends, period type and currency',()=>{
 const aws={currency:'USD',periodKind:'ce-month-window',periodStart:'2026-11-01',periodEnd:'2026-11-24'};
 assert.equal(comparableBillingPeriods([aws,{...aws}]),true);
 assert.equal(comparableBillingPeriods([aws,{...aws,periodEnd:'2026-11-23'}]),false);
 assert.equal(comparableBillingPeriods([aws,{...aws,currency:'EUR'}]),false);
 const doMonth={...aws,periodKind:'calendar-mtd',periodEnd:null};
 assert.equal(comparableBillingPeriods([doMonth,{...doMonth}]),true);
 assert.equal(comparableBillingPeriods([doMonth,{...doMonth,periodStart:'2026-10-01'}]),false);
});
