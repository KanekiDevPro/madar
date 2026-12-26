import test from 'node:test';
import assert from 'node:assert/strict';
import worker,{__testHooks as hooks} from '../src/worker.js';
import {environment,context,request,provider,mockNetwork} from './helpers.mjs';

async function fixture(){
 const env=environment();
 await env.KV.put('providers_123',JSON.stringify([provider]));
 const owner=(await hooks.mintSession('123',env)).token;
 const other=(await hooks.mintSession('456',env)).token;
 const api=(path,body,key=owner)=>worker.fetch(request(path,body,key),env,context);
 return {env,api,owner,other};
}

test('workspace labels are scoped and reusable create templates never store credentials',async()=>{
 const {api,other}=await fixture();
 const label={action:'label',providerId:provider.id,serverId:'42',name:'تولید'};
 assert.equal((await api('/api/workspace/save',label,'viewer')).status,403);
 assert.equal((await api('/api/workspace/save',label,other)).status,404);
 assert.equal((await api('/api/workspace/save',label)).status,200);
 const draft={action:'save-template',name:'پلن آزمایشی',providerId:provider.id,region:'us-east',size:'g6-nanode-1',image:'linode/ubuntu24.04'};
 assert.equal((await api('/api/workspace/save',{...draft,password:'never-store'})).status,400);
 assert.equal((await api('/api/workspace/save',draft)).status,200);
 const stored=await (await api('/api/workspace')).json();
 assert.deepEqual(stored.labels,[{providerId:provider.id,serverId:'42',name:'تولید'}]);
 assert.equal(stored.templates.length,1);
 assert.equal(stored.templates[0].image,draft.image);
 assert.deepEqual((await (await api('/api/workspace',null,other)).json()).labels,[]);
 assert.deepEqual((await (await api('/api/workspace',null,'viewer')).json()).templates,[]);
 assert.equal((await api('/api/workspace/save',{...label,name:''})).status,200);
});

test('operator center protects owner data and revoking a grant does not revalidate an old request',async()=>{
 const {env,api,other}=await fixture();
 const calls=mockNetwork(()=>Response.json({ok:true,result:{message_id:7}}));
 const path='/api/operator-access', update=path+'/update';
 const grant={action:'grant',providerId:provider.id,target:'789',role:'operator'};
 assert.equal((await api(path,null,'viewer')).status,403);
 assert.equal((await api(update,grant,other)).status,404);
 assert.equal((await api(update,grant)).status,200);
 const actor=env.CONTROL_PLANE.get('v2:auth-v2');
 const rpc=body=>actor.fetch('https://control/',{method:'POST',body:JSON.stringify(body)}).then(r=>r.json());
 const grantInfo=(await rpc({op:'botaccess',action:'list',userId:'789'})).grants[0];
 const pending=await rpc({op:'botrequests',action:'add',userId:'789',owner:'123',account:provider.id,scope:grantInfo.scope,
   grantId:grantInfo.id,serverId:'42',verb:'reboot'});
 assert.equal(pending.ok,true);
 const current=await (await api(path)).json();
 assert.equal(current.grants[0].target,'789');
 assert.equal(current.requests[0].status,'pending');
 assert.deepEqual((await (await api(path,null,other)).json()).grants,[]);
 assert.equal((await api(update,{...grant,role:'off'})).status,200);
 assert.equal((await api(update,grant)).status,200);
 const revoked=await (await api(path)).json();
 assert.equal(revoked.requests[0].status,'access-changed');
 assert.equal((await api(update,{action:'close',id:pending.id},other)).status,404);
 assert.equal((await api(update,{action:'close',id:pending.id})).status,200);
 assert.equal((await (await api(path)).json()).requests.length,0);
 assert.ok(calls.some(call=>call.method==='POST'&&new URL(call.url).hostname==='api.telegram.org'));
});
