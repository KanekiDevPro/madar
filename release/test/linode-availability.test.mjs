import test from 'node:test';
import assert from 'node:assert/strict';
import worker,{__testHooks as h} from '../src/worker.js';
import {environment,request,mockCreateNetwork, mockNetwork,provider as baseProvider} from './helpers.mjs';
// token 'fixture' matches the account-scope seed in the shared test environment,
// so the atomic create lease can be acquired exactly as in production.
const p={...baseProvider,type:'linode',name:'Linode 1'};
const cat={
  regions:[{s:'it-mil',n:'🇮🇹 میلان'},{s:'eu-central',n:'🇩🇪 فرانکفورت'},{s:'us-east',n:'🇺🇸 نیوآرک'}],
  sizes:[{s:'g6-standard-1',n:'💎 1 vCPU | 2GB | 50GB | $10/mo',p:10}],
  images:[{s:'linode/ubuntu24.04',n:'🟢 Ubuntu 24.04 LTS'}]
};
const rows=[
  {region:'it-mil',plan:'g6-standard-1',available:false},
  {region:'eu-central',plan:'g6-standard-1',available:true},
  {region:'us-east',plan:'g6-standard-1',available:true},
  {region:'id-cgk',plan:'g6-standard-1',available:true},
  {region:'eu-west',plan:'g6-standard-2',available:true}
];
const availabilityResponse=()=>Response.json({data:rows,page:1,pages:1,results:rows.length});

test('the availability probe asks the documented endpoint for this plan only',async()=>{
  const e=environment();
  const calls=mockNetwork(()=>availabilityResponse());
  const avail=await h.linodePlanAvailability(p,'g6-standard-1',e);
  assert.ok(avail,'a documented answer is parsed');
  assert.equal(calls.length,1,'one request, no pagination loop');
  assert.equal(calls[0].method,'GET');
  assert.match(calls[0].url,/^https:\/\/api\.linode\.com\/v4\/regions\/availability\?page_size=500$/);
  assert.deepEqual(JSON.parse(calls[0].headers['X-Filter']),{plan:'g6-standard-1'});
  assert.deepEqual([...avail.no],['it-mil']);
  assert.deepEqual([...avail.yes].sort(),['eu-central','id-cgk','us-east']);
  assert.notEqual(await e.KV.get(h.linodeAvailKey(p.id,'g6-standard-1')),null,'the verdict is cached');
});

test('a cached verdict avoids a second request',async()=>{
  const e=environment();
  const calls=mockNetwork(()=>availabilityResponse());
  await h.linodePlanAvailability(p,'g6-standard-1',e);
  const again=await h.linodePlanAvailability(p,'g6-standard-1',e);
  assert.equal(calls.length,1,'the cache is used inside its TTL');
  assert.deepEqual([...again.no],['it-mil']);
});

test('an unreadable or unrelated answer is unknown, never a verdict',async()=>{
  for (const handler of [
    ()=>Response.json({errors:[{reason:'denied'}]},{status:403}),
    ()=>Response.json({data:[]}),
    ()=>Response.json({data:[{region:'it-mil',plan:'other-plan',available:false}]}),
    ()=>{throw Error('network down')}
  ]) {
    const e=environment();
    mockNetwork(handler);
    assert.equal(await h.linodePlanAvailability(p,'g6-standard-1',e),null);
  }
});

test('a conflict lists real alternatives from this catalog, nearest continent first',async()=>{
  const e=environment();
  mockNetwork(()=>availabilityResponse());
  const c=await h.linodeRegionConflict(p,'g6-standard-1','it-mil',cat,e);
  assert.ok(c);
  assert.equal(c.regionLabel,'🇮🇹 میلان');
  assert.equal(c.planLabel,'💎 1 vCPU | 2GB | 50GB | $10/mo');
  const slugs=c.alternatives.map(a=>a.s);
  assert.ok(!slugs.includes('it-mil'),'the rejected region is never suggested');
  assert.ok(!slugs.includes('id-cgk'),'a region outside the account catalog is not suggested');
  assert.deepEqual(slugs.sort(),['eu-central','us-east']);
  assert.equal(slugs[0],'eu-central','same-continent alternatives come first');
  const msg=h.linodeConflictBotText(c);
  assert.match(msg,/این پلن در این منطقه ارائه نمی‌شود/);
  assert.match(msg,/🇩🇪 فرانکفورت — <code>eu-central<\/code>/);
  assert.match(msg,/➕ تلاش مجدد/);
  assert.doesNotMatch(msg,/خطا \(400\)/,'the opaque status text is replaced, not appended');
  const short=h.linodeConflictShortText(c);
  assert.match(short,/ارائه نمی‌شود/);
  assert.match(short,/eu-central/);
});

test('a plan the API says is offered here keeps the original error untouched',async()=>{
  const e=environment();
  mockNetwork(()=>availabilityResponse());
  assert.equal(await h.linodeRegionConflict(p,'g6-standard-1','eu-central',cat,e),null,'no false unavailability claim');
});

test('a plan with no alternative region says so instead of inventing one',async()=>{
  const e=environment();
  mockNetwork(()=>Response.json({data:[{region:'it-mil',plan:'g6-standard-1',available:false}]}));
  const c=await h.linodeRegionConflict(p,'g6-standard-1','it-mil',cat,e);
  const msg=h.linodeConflictBotText(c);
  assert.match(msg,/پلن دیگری انتخاب کنید/);
  assert.doesNotMatch(msg,/✅ همین پلن/,'no alternative list when there is none');
});

test('web create turns a rejected plan/region into the clear message',async()=>{
  const e=environment();
  await h.saveProviders('123',[p],e);
  await e.KV.put('catalog5_linode_'+p.id,JSON.stringify(cat));
  const calls=mockCreateNetwork((url,opts)=>{
    if(url.includes('api.telegram.org'))return Response.json({ok:true,result:{message_id:1}});
    if(url.includes('/regions/availability'))return availabilityResponse();
    if(String(opts.method)==='POST'&&url.includes('/linode/instances'))return Response.json({errors:[{reason:'Invalid type for region'}]},{status:400});
    return Response.json({data:[]});
  });
  let r;
  await h.runWithLock('123',p.id+':create',e,async()=>{
    r=await h.handleApiCreateServerCore(request('/api/create-server',{providerId:p.id,providerType:'linode',name:'audit-vm',region:'it-mil',size:'g6-standard-1',image:'linode/ubuntu24.04',password:'AuditPassword234'}),e);
  });
  const body=await r.json();
  assert.equal(body.count,0);
  assert.equal(Array.isArray(body.failed),true);
  assert.match(body.failed[0].message,/ارائه نمی‌شود/);
  assert.match(body.failed[0].message,/eu-central/);
  assert.ok(calls.some(c=>String(c.url).includes('/regions/availability')),'the verdict came from the API, not from a guess');
});
