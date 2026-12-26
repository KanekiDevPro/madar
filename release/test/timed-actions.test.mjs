import test from 'node:test';
import assert from 'node:assert/strict';
import worker,{__testHooks as h} from '../src/worker.js';
import {environment,context,request,mockNetwork,provider} from './helpers.mjs';
async function setup(t){
 const env=environment();
 t.mock.timers.enable({apis:['Date'],now:Date.UTC(2026,10,10)});
 await env.KV.put('providers_123',JSON.stringify([provider]));
 const owner=(await h.mintSession('123',env)).token;
 const plan={at:Date.now()+180000,verb:'reboot',approved:true,execute:true,confirmId:'42'};
 const save=(value,revision='')=>worker.fetch(request('/api/workspace/save',{providerId:provider.id,serverId:'42',action:'metadata',metadata:JSON.stringify({plan:value}),revision},owner),env,context);
 const list=async()=> (await h.controlCall(env,'123','auth',{op:'server-meta',action:'list'})).items[0];
 const posts=[];
 mockNetwork((url,o)=>{
  if(url.includes('telegram'))return Response.json({ok:true,result:{message_id:2}});
  if(o.method==='POST'){posts.push(url);return Response.json({});}
  if(url.endsWith('/linode/instances/42'))return Response.json({id:42,label:'fixture',status:'running',region:'eu-central',ipv4:[]});
  throw Error('unexpected endpoint');
 });
 return {env,plan,save,list,posts,run:()=>h.runTimedActions(env)};
}
test('timed actions require server rollout, typed target, owner confirmation, supported action and cancellable revision',async t=>{
 const {env,plan,save,list,run,posts}=await setup(t);
 assert.equal((await save(plan)).status,400);
 env.TIMED_POWER_ACTIONS='1';
 for(const bad of [{confirmId:'41'},{verb:'destroy'},{verb:'snapshot'},{approved:false}])assert.equal((await save({...plan,...bad})).status,400);
 assert.equal((await save(plan)).status,200);
 assert.equal((await save(null,(await list()).revision)).status,200);
 t.mock.timers.tick(190000);
 await run();assert.deepEqual(posts,[]);
});
test('concurrent scheduled ticks dispatch a confirmed power action at most once through the guarded executor',async t=>{
 const {env,plan,save,list,run,posts}=await setup(t);
 env.TIMED_POWER_ACTIONS='1';
 assert.equal((await save(plan)).status,200);
 await run();assert.deepEqual(posts,[]);
 t.mock.timers.tick(190000);
 await Promise.all([run(),run()]);
 await run();
 assert.equal(posts.length,1);
 assert.match(posts[0],/instances\/42\/reboot$/);
 const saved=await list();
 assert.equal(saved.plan,null);
 assert.equal(saved.lastTimed.state,'accepted');
});
test('expired, disabled and identity-changed jobs never dispatch',async t=>{
 const {env,plan,save,list,run,posts}=await setup(t);
 env.TIMED_POWER_ACTIONS='1';assert.equal((await save(plan)).status,200);
 t.mock.timers.tick(190000);
 env.TIMED_POWER_ACTIONS='0';await run();assert.deepEqual(posts,[]);
 env.TIMED_POWER_ACTIONS='1';
 await env.KV.put('providers_123',JSON.stringify([{...provider,accountId:'changed'}]));
 await run();assert.deepEqual(posts,[]);
 assert.equal((await list()).lastTimed.state,'blocked');
 await env.KV.put('providers_123',JSON.stringify([provider]));
 assert.equal((await save({...plan,at:Date.now()+180000},(await list()).revision)).status,200);
 t.mock.timers.tick(1800000);
 await run();
 assert.deepEqual(posts,[]);assert.equal((await list()).lastTimed.state,'expired');
});

test('restoring workspace data without a one-use grant never authorizes a mutation',async t=>{
 const {env,plan,save,list,run,posts}=await setup(t);
 env.TIMED_POWER_ACTIONS='1';assert.equal((await save(plan)).status,200);
 const db=env.CONTROL_PLANE.get('v2:auth-v2').data;
 const key=[...db.keys()].find(k=>k.startsWith('timer-approval:'));
 assert.ok(key);
 db.delete(key);
 t.mock.timers.tick(190000);
 await run();
 assert.deepEqual(posts,[]);
 assert.equal((await list()).lastTimed.state,'blocked');
});

test('protection enabled after scheduling blocks the job without provider mutation',async t=>{
 const {env,plan,save,list,run,posts}=await setup(t);
 env.TIMED_POWER_ACTIONS='1';
 assert.equal((await save(plan)).status,200);
 const scope=await h.providerScope(provider,env);
 const guard=await h.controlCall({...env,__accountScope:scope},'123',provider.id,{op:'resourceprotection',resource:'42',enabled:true});
 assert.equal(guard.enabled,true);
 t.mock.timers.tick(190000);await run();
 assert.deepEqual(posts,[]);
 assert.equal((await list()).lastTimed.state,'blocked');
});
