import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/worker.js';
import {environment,context,request,mockNetwork,provider} from './helpers.mjs';

test('web restore is opt-in and bound to the same inactive Linode, successful backup, name and duplicate guard',async()=>{
 const e=environment();
 await e.KV.put('providers_123',JSON.stringify([provider]));
 let status='running',ready=false;
 const writes=[];
 mockNetwork((url,o)=>{
  if(o.method==='POST'){writes.push(url);return Response.json({});}
  if(url.endsWith('/backups'))return Response.json({automatic:[{id:91,status:ready?'successful':'pending'}]});
  return Response.json({id:42,status,label:'unit-test',ipv4:[]});
 });
 const body={action:'restore',providerId:provider.id,serverId:'42',param:'91',confirmName:'unit-test'};
 const call=(extras={},key=crypto.randomUUID(),role='admin')=>worker.fetch(request('/api/action',{...body,...extras},role,{'Idempotency-Key':key}),e,context);
 assert.ok((await call()).status>=400);
 e.PANEL_LINODE_RESTORE='1';
 assert.ok((await call()).status>=400);
 status='offline';
 for(const extras of [{},{param:'99'},{confirmName:'wrong'},{param:'0'},{param:'../1'}])assert.ok((await call(extras)).status>=400);
 ready=true;
 assert.equal((await call({},crypto.randomUUID(),'viewer')).status,403);
 assert.deepEqual(writes,[]);
 const key=crypto.randomUUID();
 assert.equal((await call({},key)).status,202);
 assert.ok((await call({},key)).status>=400);
 assert.equal(writes.length,1);
 assert.match(writes[0],/instances\/42\/backups\/91\/restore$/);
});
