import test from 'node:test';
import assert from 'node:assert/strict';
import {ControlPlane} from '../src/control-plane.js';
const fixture=()=>{const data=new Map(),alarms=[];const tx={get:async k=>structuredClone(data.get(k)),put:async(k,v)=>data.set(k,structuredClone(v)),delete:async k=>data.delete(k),list:async({prefix='' }={})=>new Map([...data].filter(([k])=>k.startsWith(prefix)))};return {data,alarms,state:{storage:{transaction:fn=>fn(tx),setAlarm:async n=>alarms.push(n),getAlarm:async()=>alarms.at(-1)||null}}}};
test('restart alarm records unknown and retries a transient Telegram failure without replaying cloud mutation',async()=>{
 const f=fixture();f.data.set('lease:42',{until:Date.now()-1,dispatched:true,operationId:'cut'});f.data.set('operation:cut',{id:'cut',serverId:'42',userId:'123',state:'dispatching',steps:[{state:'dispatching'}],warning:'Server may remain offline'});
 let calls=0;globalThis.fetch=async(url,opts)=>{assert.match(String(url),/^https:\/\/api.telegram.org\//);calls++;return Response.json(calls===1?{ok:false,description:'Internal Server Error'}:{ok:true,result:{message_id:9}},{status:calls===1?500:200})};
 const restarted=new ControlPlane(f.state,{BOT_TOKEN:'fixture'});await restarted.alarm();assert.equal(f.data.get('operation:cut').state,'unknown');assert.ok(f.alarms.length);assert.notEqual(f.data.get('operation:cut').notification?.delivered,true);
 assert.equal(f.data.get('operation:cut').notification.attempts,1,'the failed attempt and its backoff are recorded');
 assert.ok(f.data.get('operation:cut').notification.nextAttemptAt>Date.now(),'a transient failure is deferred, not retried immediately');
 // Time passes: the backoff window is over, so the next alarm delivers.
 f.data.set('operation:cut',{...f.data.get('operation:cut'),notification:{...f.data.get('operation:cut').notification,nextAttemptAt:Date.now()-1}});
 await restarted.alarm();assert.equal(f.data.get('operation:cut').notification.delivered,true);await restarted.alarm();assert.equal(calls,2);
 const foreign=await restarted.fetch(new Request('https://control/',{method:'POST',body:JSON.stringify({op:'warnings',userId:'456'})})).then(r=>r.json());assert.deepEqual(foreign.warnings,[]);
});

test('delivery respects each chat language, falls back on KV failure and leaves evidence intact', async t => {
  const {warningText,uncertainOperation}=await import('../src/operation-messages.js');
  const f=fixture(), messages=new Map();
  f.data.set('lease:create',{until:Date.now()-1,dispatched:true,operationId:'cut'});
  f.data.set('operation:cut',{id:'cut',serverId:'create',userId:'123',state:'dispatching',steps:[{state:'dispatching'}],warning:uncertainOperation('create')});
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    const {chat_id,text}=JSON.parse(opts.body);
    messages.set(String(chat_id),text);
    return Response.json({ok:true,result:{message_id:1}});
  });
  const KV={async get(key){if(key==='bot-language:456')return 'en';throw Error('unavailable')}};
  const service=new ControlPlane(f.state,{BOT_TOKEN:'fixture',DELIVERY_CHAT_IDS:'456,123',KV});
  await service.alarm();
  await service.alarm();
  assert.equal(globalThis.fetch.mock.callCount(),2);
  assert.match(messages.get('123'),/ساخت سرور.*\nرسید: cut/);
  assert.match(messages.get('456'),/Creation is unconfirmed.*\nReceipt: cut/);
  assert.doesNotMatch(messages.get('456'),/Server ID|[\u0600-\u06ff]/);
  assert.equal(warningText('Custom message','create',true),'Custom message');
});
