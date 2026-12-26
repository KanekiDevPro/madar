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
