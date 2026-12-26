import test from 'node:test';
import assert from 'node:assert/strict';
import worker,{__testHooks as h} from '../src/worker.js';
import {environment,provider,request,context,mockNetwork} from './helpers.mjs';

test('old indexed and unindexed watch records containing root passwords are deleted, not rendered',async()=>{
 const e=environment();const secret='LegacyRoot234!';
 await e.KV.put('ipwatch_123_42',JSON.stringify({serverId:'42',providerId:provider.id,passPart:secret}));
 await e.KV.put('ipwatch_456_99',JSON.stringify({serverId:'99',providerId:provider.id,passPart:secret}));
 await e.KV.put('ipwatchidx_123',JSON.stringify(['42']));
 const calls=mockNetwork(()=>{throw Error('migration must not call providers')});
 assert.equal(await h.loadIpWatch('123','42',e),null);
 assert.equal(await e.KV.get('ipwatch_123_42'),null);
 assert.equal((await h.migrateLegacyKv(e)).ok,true);
 assert.equal(await e.KV.get('ipwatch_456_99'),null);assert.equal(calls.length,0);
 assert.ok(!JSON.stringify([...e.KV.data]).includes(secret));
});
test('watch migration is paginated and retries failed deletions without advancing cursor',async()=>{
 const e=environment();let fail=true;const cursors=[];
 e.KV.list=async({cursor})=>{cursors.push(cursor||'');return cursor?{keys:[{name:'ipwatch_123_b'}],list_complete:true}:{keys:[{name:'ipwatch_123_a'}],cursor:'next',list_complete:false}};
 for(const s of ['a','b'])await e.KV.put('ipwatch_123_'+s,JSON.stringify({serverId:s,passPart:'secret'}));
 const del=e.KV.delete.bind(e.KV);e.KV.delete=async k=>{if(fail)throw Error('fixture deletion outage');return del(k)};
 assert.equal((await h.migrateLegacyKv(e)).ok,false);fail=false;
 assert.equal((await h.migrateLegacyKv(e)).ok,true);assert.equal((await h.migrateLegacyKv(e)).ok,true);
 assert.deepEqual(cursors,['','','next']);assert.equal(await e.KV.get('ipwatch_123_b'),null);
});
test('current v2 watches survive cleanup, sensitive or malformed watches do not',async()=>{
 const e=environment();await h.registerIpWatch('123',provider,123,1,{serverId:42,name:'new'},e);
 await e.KV.put('ipwatch_123_bad','{broken');
 await e.KV.put('ipwatch_123_unsafe',JSON.stringify({v:2,serverId:'unsafe',passPart:'root-secret'}));
 assert.equal((await h.migrateLegacyKv(e)).ok,true);
 assert.equal((await h.loadIpWatch('123',provider.id+':42',e)).v,2);
 assert.equal(await e.KV.get('ipwatch_123_bad'),null);assert.equal(await e.KV.get('ipwatch_123_unsafe'),null);
});
test('legacy schedule keyed by server id remains scoped to provider and survives round trip',async()=>{
 const e=environment();const cfg={pid:provider.id,type:'linode',interval:'daily',keep:3,enabled:true,lastRun:'2026-09-01T00:00:00Z',retryAt:null,lastStatus:'ok'};
 await e.KV.put('snapsched_123',JSON.stringify({'42':cfg}));
 const migrated=await h.loadSchedSnap('123',e);assert.equal(migrated[provider.id+':42'].serverId,'42');assert.equal(migrated[provider.id+':42'].lastRun,cfg.lastRun);
 migrated['dc_other:42']={...cfg,pid:'dc_other',serverId:'42'};assert.equal(await h.saveSchedSnap('123',migrated,e),true);assert.deepEqual(await h.loadSchedSnap('123',e),migrated);
});
test('legacy audit imports once atomically under concurrent reads and remains owner-scoped',async()=>{
 const e=environment();const old=[{t:'2026-09-02T00:00:00Z',a:'resize',p:'linode',id:'42'},{t:'2026-09-01T00:00:00Z',a:'create',p:'linode',id:'42'}];
 await e.KV.put('audit_123',JSON.stringify(old));await e.KV.put('audit_456',JSON.stringify([{...old[0],id:'foreign'}]));
 const rows=await Promise.all(Array.from({length:8},()=>worker.fetch(request('/api/audit'),e,context).then(r=>r.json())));
 for(const r of rows)assert.deepEqual(r.audit,old);
 assert.equal(await h.addAudit('123',e,{a:'reboot',id:'42'}),true);
 const r=await worker.fetch(request('/api/audit'),e,context).then(r=>r.json());assert.equal(r.audit.length,3);assert.equal(r.audit[0].a,'reboot');assert.equal(await e.KV.get('audit_123'),JSON.stringify(old));
});
test('audit migration fails closed on unavailable control plane, preserving source for retry',async()=>{
 const e=environment();await e.KV.put('audit_123',JSON.stringify([{a:'create',id:42}]));delete e.CONTROL_PLANE;
 assert.equal((await worker.fetch(request('/api/audit'),e,context)).status,503);assert.ok(await e.KV.get('audit_123'));
});
test('old KV sessions require reauthentication; existing signed sessions survive unchanged key and revocation check',async()=>{
 const e=environment();const old='sess_'+'a'.repeat(22);await e.KV.put(old,JSON.stringify({u:'123',exp:Date.now()+60000}));
 assert.equal(await h.openSession(old,e),null);const signed=await h.mintSession('123',e);assert.equal((await h.openSession(signed.token,e)).userId,'123');
 assert.equal((await h.openSession(signed.token,{...e})).userId,'123');assert.equal(await h.openSession(signed.token,{...e,ENCRYPTION_KEY:'changed'}),null);
});
