import test from 'node:test';
import assert from 'node:assert/strict';
import worker, { __testHooks as h } from '../src/worker.js';
import { environment, mockNetwork, provider, request } from './helpers.mjs';

test('DigitalOcean catalog and create use provider image region and disk constraints', async () => {
  const env = environment();
  const account = { ...provider, type: 'do' };
  await env.KV.put('providers_123', JSON.stringify([account]));
  const dist = [
    { slug: 'ubuntu-24-04-x64', name: 'Ubuntu 24.04', distribution: 'Ubuntu', status: 'available' },
    { slug: 'fedora-new-x64', name: 'Fedora Cloud', distribution: 'Fedora', status: 'available', regions: ['fra1'], min_disk_size: 40 },
    { slug: 'private-test', public: false, status: 'available' }
  ];
  const sizes = [25,50].map(disk=>({slug:'s-'+disk, price_monthly:10, disk, vcpus:1, memory:1024, available:true, regions:['fra1','nyc1']}));
  const calls = mockNetwork(url=>{
    if (url.includes('/regions?')) return Response.json({regions:['fra1','nyc1'].map(slug=>({slug,available:true}))});
    if (url.includes('/sizes?')) return Response.json({sizes});
    if (url.includes('/images?')) return Response.json({images:url.includes('type=distribution')?dist:[]});
    throw new Error('Unexpected request: '+url);
  });
  const res = await worker.fetch(request('/api/catalog?providerId='+account.id),env,{});
  const cat = (await res.json()).catalogs.do;
  assert.deepEqual(cat.createImages.map(i=>i.s),['ubuntu-24-04-x64','fedora-new-x64']);
  assert.deepEqual(cat.images.map(i=>i.s),['ubuntu-24-04-x64']);
  for (const [region,size,reason] of [['nyc1','s-50',/منطقه/],['fra1','s-25',/دیسک/]]) {
    const result = await h.handleApiCreateServerCore(request('/api/create-server',{
      providerId:account.id,providerType:'do',name:'audit-create',password:'Example_123456',image:'fedora-new-x64',region,size
    }),env);
    assert.equal(result.status,400);
    assert.match((await result.json()).message,reason);
  }
  assert.ok(calls.every(call=>(call.method||'GET')==='GET'));
});

test('Linode web catalog includes available official images outside the bot shortlist', async () => {
  const env = environment();
  const ids=['linode/ubuntu24.04','linode/debian12','linode/fedora-new','private/42','linode/deprecated'];
  mockNetwork(url=>{
    if(url.includes('/regions?')) return Response.json({data:[{id:'eu-central',country:'de',label:'Frankfurt, DE'}]});
    if(url.includes('/linode/types?')) return Response.json({data:[{id:'g6-standard-1',class:'standard',price:{monthly:12,hourly:0.018},vcpus:1,memory:2048,disk:51200},{id:'gpu-hourly',class:'gpu',price:{monthly:null,hourly:1.5},vcpus:8,memory:8192,disk:102400}]});
    if(url.includes('/images?')) return Response.json({data:ids.map(id=>({id,label:id.slice(id.indexOf('/')+1),status:'available',deprecated:id.endsWith('deprecated')})),pages:1});
    throw new Error('Unexpected request: '+url);
  });
  const cat = await h.getCatalog(provider,env);
  assert.deepEqual(cat.sizes.map(p=>p.s),['g6-standard-1']);
  assert.deepEqual(cat.hourlySizes.map(p=>[p.s,p.p,p.ph]),[['gpu-hourly',null,1.5]]);
  assert.deepEqual(cat.createImages.map(i=>i.s),ids.slice(0,3));
  assert.deepEqual(cat.images.map(i=>i.s),ids.slice(0,2));
});

test('Linode regional availability uses the documented array, caches it and blocks an unavailable create', async()=>{
  const env=environment();
  await h.saveProviders('123',[provider],env);
  const region='eu-central',size='g6-standard-1',image='linode/debian12';
  await env.KV.put('catalog5_linode_'+provider.id,JSON.stringify({regions:[{s:region}],sizes:[{s:size}],images:[{s:image}]}));
  const calls=mockNetwork(url=>{
    assert.ok(url.endsWith('/regions/eu-central/availability'));
    return Response.json([{region,plan:size,available:false},{region,plan:'premium',available:true},{region:'other',plan:'ignored',available:false}]);
  });
  const response=await worker.fetch(request('/api/catalog?providerId='+provider.id+'&region='+region),env,{});
  assert.equal(response.status,200);
  assert.deepEqual((await response.json()).availability,{available:['premium'],unavailable:[size]});
  const result=await h.handleApiCreateServerCore(request('/api/create-server',{providerId:provider.id,providerType:'linode',name:'audit-vm',region,size,image,password:'AuditPassword234'}),env);
  assert.equal(result.status,400);
  assert.match((await result.json()).message,/منطقه/);
  assert.equal(calls.length,1);
  assert.equal(calls[0].method,'GET');
});

