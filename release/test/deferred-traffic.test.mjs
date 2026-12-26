import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/worker.js';
import {environment, context, request, mockNetwork, provider} from './helpers.mjs';

test('summary inventory does not probe transfer and its ticket only reads authorized server traffic',async()=>{
  const env=environment();
  await env.KV.put('providers_123',JSON.stringify([provider]));
  const server={id:42,label:'fixture',status:'running',region:'us-east',type:'g6-nanode-1',ipv4:['192.0.2.42'],specs:{vcpus:1,memory:1024,disk:25600}};
  const calls=mockNetwork(url=>{
    if (url.includes('/transfer')) return Response.json({used:0,quota:1000,billable:0});
    if (url.includes('/linode/instances?')) return Response.json({data:[server],pages:1});
    return Response.json({error:true},{status:404});
  });
  const inventory=await (await worker.fetch(request('/api/servers',null,'admin',{'X-Madar-Inventory':'summary'}),env,context)).json();
  assert.equal(inventory.servers.length,1);
  assert.equal(inventory.servers[0].trafficUsedGB,null);
  assert.equal(calls.filter(call=>call.url.includes('/transfer')).length,0);
  assert.equal(inventory.trafficTickets.length,1);
  const {ticket}=inventory.trafficTickets[0];
  const wrong=await worker.fetch(request('/api/server-traffic',{ticket:ticket.replace(/^./,'X')}),env,context);
  assert.equal(wrong.status,400);
  const response=await worker.fetch(request('/api/server-traffic',{ticket}),env,context);
  assert.equal(response.status,200);
  const result=await response.json();
  assert.equal(result.items[0].trafficUsedGB,0,'measured zero survives deferred loading');
  assert.equal(result.items[0].providerId,provider.id);
  assert.equal(result.items[0].id,'42');
  assert.equal((await worker.fetch(request('/api/server-traffic',{ticket},'viewer'),env,context)).status,200);
  assert.equal(calls.filter(call=>call.url.includes('/linode/instances?')).length,1,'deferred traffic does not re-list the inventory');
  await env.KV.put('providers_123',JSON.stringify([{...provider,token:'other-account'}]));
  const obsolete=await worker.fetch(request('/api/server-traffic',{ticket}),env,context);
  assert.equal(obsolete.status,409);
  assert.equal(calls.filter(call=>call.url.includes('/transfer')).length,2);
});
