import {Miniflare,convertV4MiniflareOptions} from '../release/node_modules/miniflare/dist/src/index.js';
import fs from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
const origin='http://localhost',checks=[],outbound=[];
const mf=new Miniflare(convertV4MiniflareOptions({modules:true,scriptPath:fileURLToPath(new URL('../release/dist/managedatacenter.mjs',import.meta.url)),compatibilityDate:'2026-10-01',kvNamespaces:['KV'],durableObjects:{CONTROL_PLANE:{className:'ControlPlane',useSQLite:true}},bindings:{ADMIN_ID:'123,456',ENCRYPTION_KEY:'fixture-runtime-only',APP_ORIGIN:origin,DASHBOARD_PASSWORD:'admin',DASHBOARD_READONLY_PASSWORD:'viewer'},outboundService:async request=>{
 outbound.push({url:request.url,method:request.method});
 const url=new URL(request.url);if(url.hostname!=='api.digitalocean.com')throw Error('Outbound denied');
 if(url.pathname==='/v2/droplets'&&request.headers.get('authorization')==='Bearer rejected-provider')return Response.json({message:'Invalid token'},{status:401});
 if(url.pathname==='/v2/droplets')return Response.json({droplets:request.headers.get('authorization')==='Bearer empty-provider'?[]:[{id:42,name:'fixture',status:'active',region:{slug:'fra1'}}]});
 if(url.pathname==='/v2/droplets/42')return Response.json({droplet:{id:42,name:'fixture',status:'active',region:{slug:'fra1'},networks:{v4:[]},size_slug:'s-1vcpu-1gb',size:{price_monthly:6}}});
 if(url.pathname==='/v2/droplets/42/actions'&&request.method==='POST')return Response.json({action:{id:100,status:'in-progress'}});
 throw Error('Unlisted fixture request');
}}));
const check=async(name,fn)=>{await fn();checks.push({name,passed:true});console.log('PASS '+name);};
const fetch=(path,token='',body,extra={})=>mf.dispatchFetch(origin+path,{method:body?'POST':'GET',headers:{'X-Auth-Key':token,Origin:origin,'Content-Type':'application/json',...extra},...(body?{body:JSON.stringify(body)}:{})});
try{
 const cp=await mf.getDurableObjectNamespace('CONTROL_PLANE'),kv=await mf.getKVNamespace('KV');const auth=cp.get(cp.idFromName('v2:auth-v2'));
 const rpc=async body=>(await auth.fetch('https://control/',{method:'POST',body:JSON.stringify(body)})).json();
 const bootstrap=async(user,password)=>{await rpc({op:'pwdput',u:user,h:createHash('sha256').update(password).digest('hex'),exp:Date.now()+60000});return (await fetch('/api/bootstrap','',{password})).json();};
 let one,two;
 await check('candidate HTML has matching script hash and no demo data',async()=>{const response=await fetch('/');const html=await response.text();const script=html.match(/<script>([\s\S]*?)<\/script>/)[1];assert.ok(response.headers.get('Content-Security-Policy').includes(createHash('sha256').update(script).digest('base64')));assert.ok(!html.includes('atlas-api-01'));assert.ok(!html.includes('data-fixture="true"'));assert.match(response.headers.get('Cache-Control'),/no-store/);});
 await check('signed-out data rejected, foreign-origin POST rejected, viewer mutations forbidden',async()=>{assert.equal((await fetch('/api/servers')).status,401);assert.equal((await fetch('/api/revoke','admin',{}, {Origin:'https://foreign.invalid'})).status,403);assert.equal((await fetch('/api/action','viewer',{providerId:'dc_one',serverId:'42',action:'shutdown'})).status,403);});
 await check('complete one-time password exchange and reuse denied',async()=>{one=await bootstrap('123','OneFixture234');assert.equal(one.ok,true);assert.equal((await fetch('/api/auth',one.session)).status,200);assert.equal((await fetch('/api/bootstrap','',{password:'OneFixture234'})).status,401);two=await bootstrap('456','TwoFixture234');assert.equal(two.ok,true);});
 await check('two principals audit and inventory isolation uses unchanged backend',async()=>{await rpc({op:'auditappend',userId:'123',entry:{a:'one-private',id:'one'}});await rpc({op:'auditappend',userId:'456',entry:{a:'two-private',id:'two'}});for(const [token,own,foreign]of [[one.session,'one-private','two-private'],[two.session,'two-private','one-private']]){const audit=await (await fetch('/api/audit',token)).json();assert.ok(audit.audit.some(a=>a.a===own));assert.ok(!audit.audit.some(a=>a.a===foreign));}await kv.put('providers_123',JSON.stringify([{id:'dc_one',name:'local',type:'do',token:'fixture-provider'}]));const second=await (await fetch('/api/servers',two.session)).json();assert.deepEqual(second.servers,[]);});
 await check('actual fixture power action returns accepted receipt, exact idempotency replay denied',async()=>{await kv.put('account_scope_'+createHash('sha256').update('fixture-provider').digest('hex'),'fixture-account');const body={providerId:'dc_one',serverId:'42',action:'shutdown'};const first=await fetch('/api/action',one.session,body,{'Idempotency-Key':'fixture-action-123'});assert.equal(first.status,202);const data=await first.json();assert.equal(data.operationState,'accepted');const operation=await (await fetch('/api/operation?providerId=dc_one&id=fixture-action-123',one.session)).json();assert.equal(operation.operation.state,'accepted');assert.equal((await fetch('/api/action',one.session,body,{'Idempotency-Key':'fixture-action-123'})).status,409);assert.equal(outbound.filter(c=>c.method==='POST').length,1);});
 await check('inventory keeps an authenticated empty account and excludes rejected credentials',async()=>{
   const providers=[
     {id:'dc_one',name:'working',type:'do',token:'fixture-provider'},
     {id:'dc_empty',name:'empty',type:'do',token:'empty-provider'},
     {id:'dc_rejected',name:'rejected',type:'do',token:'rejected-provider'},
   ];
   await kv.put('providers_123',JSON.stringify(providers));
   await kv.put('account_scope_'+createHash('sha256').update('empty-provider').digest('hex'),'empty-account');
   const inventory=await (await fetch('/api/servers',one.session)).json();
   assert.deepEqual(inventory.providers.map(provider=>provider.id),['dc_one','dc_empty']);
   assert.deepEqual(inventory.servers.map(server=>server.providerId),['dc_one']);
   assert.ok(inventory.partialProviders.some(provider=>provider.providerId==='dc_rejected'));
 });
 await check('panel read marker persists for the same role without acknowledging the operation',async()=>{
   const body={providerId:'dc_one',serverId:'42',operationId:'fixture-action-123'};
   assert.equal((await fetch('/api/operation/read',one.session,{...body,serverId:'41'})).status,404);
   assert.equal((await fetch('/api/operation/read',two.session,body)).status,404);
   assert.equal((await fetch('/api/operation/read',one.session,body)).status,200);
   assert.equal((await fetch('/api/operation/read',one.session,body)).status,200);
   const later=await bootstrap('123','LaterFixture234');
   const operation=async token=>(await (await fetch('/api/operation',token)).json()).operations.find(row=>row.id===body.operationId);
   assert.equal((await operation(later.session)).read,true);
   assert.equal((await operation(later.session)).reviewed,false);
   assert.equal((await operation('viewer')).read,false);
   const scope=cp.get(cp.idFromName('v2:do:'+createHash('sha256').update('fixture-account').digest('hex')));
   const call=async input=>(await scope.fetch('https://control/',{method:'POST',body:JSON.stringify({userId:'123',...input})})).json();
   const id='panel-warning-123';
   await call({op:'operation',id,value:{providerId:'dc_one',serverId:'43',state:'unknown',warning:'Needs review'}});
   await call({op:'uncertain',operationId:id,resource:'43'});
   const marked=await fetch('/api/operation/read','viewer',{providerId:'dc_one',serverId:'43',operationId:id});
   assert.equal(marked.status,200);
   const warnings=(await (await fetch('/api/servers','viewer')).json()).operationWarnings;
   assert.equal(warnings.find(row=>row.id===id).read,true);
   assert.equal((await call({op:'uncertainty',resource:'43'})).uncertain.operationId,id);
 });
 await check('server revoke invalidates bearer without deleting other principal session',async()=>{const result=await fetch('/api/revoke',one.session,{});assert.equal((await result.json()).revoked,true);assert.equal((await fetch('/api/auth',one.session)).status,401);assert.equal((await fetch('/api/auth',two.session)).status,200);});
 assert.ok(outbound.every(c=>new URL(c.url).hostname==='api.digitalocean.com'));
}finally{await fs.writeFile(new URL('./connected-runtime-results.json',import.meta.url),JSON.stringify({checks,scope:'Actual workerd, local SQLite DO and KV; all outbound requests handled by fixture callback'},null,2)+'\n');await mf.dispose();}
