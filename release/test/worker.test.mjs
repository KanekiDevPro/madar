import test from 'node:test';
import assert from 'node:assert/strict';
import worker,{__testHooks as h} from '../src/worker.js';
import {environment,context,request,mockCreateNetwork, mockNetwork,provider as p} from './helpers.mjs';
const seed=async(e)=>e.KV.put('providers_123',JSON.stringify([p]));
test('session login independent of static passwords; revocation and outage fail closed',async()=>{
 const e=environment();delete e.DASHBOARD_PASSWORD;delete e.DASHBOARD_READONLY_PASSWORD;
 const s=await h.mintSession('123',e);assert.equal((await worker.fetch(request('/api/auth',null,s.token),e,context)).status,200);
 assert.equal((await worker.fetch(request('/api/revoke',{},s.token),e,context)).status,200);
 assert.equal((await worker.fetch(request('/api/auth',null,s.token),e,context)).status,401);
 const next=await h.mintSession('123',e);e.CONTROL_PLANE.get=()=>{throw Error('outage')};assert.equal(await h.openSession(next.token,e),null);
});
test('viewer normalized whitespace cannot become admin or mutate',async()=>{
 const e=environment();const r=await worker.fetch(request('/api/auth',null,'viewer\u00a0'),e,context);assert.equal((await r.json()).role,'viewer');
 assert.equal((await worker.fetch(request('/api/action',{providerId:p.id,serverId:'42',action:'reboot'},'viewer\u00a0'),e,context)).status,403);
});
test('public diagnostics read-only, foreign-origin mutations denied',async()=>{
 const e=environment();const before=e.KV.data.size;const r=await worker.fetch(request('/api/diag',null,''),e,context);assert.equal(r.status,200);assert.equal(e.KV.data.size,before);assert.equal(e.CONTROL_PLANE.actors.size,0);
 assert.equal((await worker.fetch(request('/api/bootstrap',{password:'anything'},'',{Origin:'https://evil.invalid'}),e,context)).status,403);
});
test('password stale KV mirror cannot replay; 20 concurrent consumers',async()=>{
 const e=environment();assert.equal(await h.setConnectPassword(e,'123','ABCD23456'),true);
 const r=await Promise.all(Array.from({length:20},()=>h.verifyConnectPassword('ABCD23456',e)));assert.equal(r.filter(Boolean).length,1);
 await e.KV.put('connectpwd',JSON.stringify({h:'ignored',u:'123',exp:Date.now()+60000}));assert.equal(await h.verifyConnectPassword('ABCD23456',e),null);
});
test('sequential own mutations and another resource work without one-hour block',async()=>{
 const e=environment();await seed(e);let calls=mockNetwork(()=>Response.json({}));
 let a,b;await h.runWithLock('123',p.id+':42',e,async()=>{a=await h.apiRequest(p,'/linode/instances/42/shutdown','POST',{},e);b=await h.apiRequest(p,'/linode/instances/42/boot','POST',{},e)});
 assert.ok(!a.error&&!b.error);assert.equal(calls.length,2);
 assert.equal(await h.runWithLock('123',p.id+':43',e,async()=>{}),true);
});
test('Telegram 403 is not API success',async()=>{
 const e=environment();mockNetwork(()=>new Response('{"ok":false}',{status:403}));const r=await worker.fetch(request('/api/alert',{message:'test'}),e,context);assert.equal(r.status,500);assert.equal((await r.json()).ok,undefined);
});
test('Linode backup parser preserves automatic and manual successful backups',async()=>{
 const e=environment();mockNetwork(()=>Response.json({automatic:[{id:11,status:'successful'}],snapshot:{current:{id:12,status:'successful'}}}));
 const out=await h.executeDirectAction('123',p,'snaps','42',null,e);assert.deepEqual(out.snapshots.map(s=>s.id),[11,12]);assert.ok(out.snapshots.every(s=>s.status==='available'));
});
test('live catalog creation accepts plan outside old fallback and creates all batch members',async()=>{
 const e=environment();await seed(e);await e.KV.put('catalog5_linode_'+p.id,JSON.stringify({regions:[{s:'us-east'}],sizes:[{s:'g6-standard-6',p:96}],images:[{s:'linode/ubuntu24.04'}]}));let created=0;
 mockCreateNetwork((url,o)=>{if(url.includes('api.telegram.org'))return Response.json({ok:true,result:{message_id:1}});if(o.method==='POST'){created++;return Response.json({id:40+created,label:'audit-'+created,ipv4:['192.0.2.1']})}return Response.json({id:40+created,label:'audit-'+created,status:'running',specs:{},ipv4:['192.0.2.1']})});
 let r;await h.runWithLock('123',p.id+':create',e,async()=>r=await h.handleApiCreateServerCore(request('/api/create-server',{providerId:p.id,providerType:'linode',name:'audit',region:'us-east',size:'g6-standard-6',image:'linode/ubuntu24.04',password:'AuditPassword234',count:3}),e));
 const out=await r.json();assert.equal(out.count,3);assert.equal(out.requested,3);assert.equal(out.partial,false);assert.equal(created,3);
});
test('Cost Explorer request uses documented names',async()=>{
 const e=environment();e.AWS_ACCESS_KEY_ID='test';e.AWS_SECRET_ACCESS_KEY='test';const calls=mockNetwork(()=>Response.json({ResultsByTime:[]}));await h.fetchMonthSpend(e);assert.deepEqual(JSON.parse(calls[0].body).Metrics,['UnblendedCost','AmortizedCost']);
});
test('audit does not leak another principal and root secret not persisted in watch',async()=>{
 const e=environment();await e.KV.put('audit_456',JSON.stringify([{id:'foreign'}]));const s=await h.mintSession('123',e);assert.deepEqual((await (await worker.fetch(request('/api/audit',null,s.token),e,context)).json()).audit,[]);
 await h.registerIpWatch('123',p,123,1,{serverId:'42',passPart:'AuditPassword234'},e);assert.ok(!JSON.stringify([...e.KV.data]).includes('AuditPassword234'));
});
// Integration: a real KV provider list goes through getProviders, the stored
// AWS verdict and the Telegram edit. The healthy screen must be built with no
// explanatory note at all - the earlier failure was a fixed legend that made a
// normal menu look like a warning.
test('datacenter menu built from KV carries no note the state does not need',async()=>{
 const e=environment();
 const keyId='AKIAIOSFODNN7EXAMPLE';
 await h.saveProviders('123',[
  {id:'dc_do1',type:'do',name:'DO 1',token:'do-fixture-token'},
  {id:'dc_aws1',type:'aws',name:'AWS 1',region:'us-east-1',awsKeyId:keyId,awsSecretPlain:'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY'}
 ],e);
 await h.saveAwsHealth('dc_aws1',{s:'ok',at:new Date().toISOString(),k:keyId},e);
 const calls=mockNetwork(()=>Response.json({ok:true,result:{message_id:7}}));
 await h.showDatacentersMenu('123',7,'123',e);
 const edit=calls.find(c=>String(c.url).includes('editMessageText'));
 assert.ok(edit,'the menu is rendered as one Telegram edit');
 const payload=JSON.parse(edit.body);
 assert.equal(payload.chat_id,'123');assert.equal(payload.message_id,7);
 assert.match(payload.text,/📦 <b>۲ دیتاسنتر ثبت‌شده<\/b>/);
 assert.match(payload.text,/• <b>DO 1<\/b> · DO/);
 assert.match(payload.text,/• <b>AWS 1<\/b> · AWS — ✅ کلید/,'the AWS row carries its last recorded key verdict');
 assert.match(payload.text,/🔑 <b>سلامت کلید AWS<\/b> \(آخرین بررسی\)/);
 assert.match(payload.text,/✅ AWS 1 — کلید دیتاسنتر سالم/);
 assert.doesNotMatch(payload.text,/قابل رمزگشایی/,'healthy keys need no decryption note');
 assert.doesNotMatch(payload.text,/⚠️/,`no warning sign on a healthy menu: ${payload.text}`);
 const rows=payload.reply_markup.inline_keyboard;
 const buttons=rows.flat().map(b=>b.text);
 assert.ok(!buttons.some(t=>t.includes('⚠️')),'healthy datacenter buttons carry no warning flag');
 assert.ok(buttons.includes('DO 1'),'the type lives in the text, not repeated in every button');
 assert.ok(buttons.includes('AWS 1'));
 assert.deepEqual(rows[0].map(b=>b.callback_data),['switch_dc_dc_do1','del_dc_ask_dc_do1'],'switch and delete share one compact row');
 // طرحِ دو سطحی: هر صفحه فقط یک کار — افزودن و ابزار AWS دکمه‌های پهنِ منوهای خودشان را دارند.
 assert.deepEqual(rows[2].map(b=>b.callback_data),['add_dc_menu'],'add is one full-width submenu button');
 assert.deepEqual(rows[3].map(b=>b.callback_data),['aws_tools'],'AWS tools live in their own submenu');
 // The active datacenter moves to the top of both the list and the keyboard.
 await e.KV.put('active_provider_123','dc_aws1');
 const more=mockNetwork(()=>Response.json({ok:true,result:{message_id:8}}));
 await h.showDatacentersMenu('123',8,'123',e);
 const second=JSON.parse(more.find(c=>String(c.url).includes('editMessageText')).body);
 assert.match(second.text,/• <b>AWS 1<\/b> · AWS — 🎯 فعال · ✅ کلید/);
 assert.equal(second.reply_markup.inline_keyboard[0][0].text,'✅ AWS 1','the active datacenter is the first button');
});

test('settings menu describes the state it is showing',async()=>{
 const on=h.formatSettingsText(true,50);
 assert.match(on,/⏰ مانیتورینگ: <b>✅ روشن<\/b> — هر ۳ دقیقه/);
 assert.match(on,/هشدارها: خاموش\/روشن شدن سرور/);
 assert.match(on,/💵 بودجه ماهانه هر DC: <b>\$50<\/b> — اگر هزینهٔ ماه جاری/);
 const off=h.formatSettingsText(false,0);
 assert.match(off,/⏰ مانیتورینگ: <b>❌ خاموش<\/b> — هیچ هشدار خودکاری ارسال نمی‌شود/);
 assert.match(off,/💵 بودجه ماهانه هر DC: <b>خاموش<\/b> — هشدار عبور از بودجه ارسال نمی‌شود/);
 assert.doesNotMatch(off,/هر ۳ دقیقه/,'a disabled monitor must not claim it runs');
 assert.doesNotMatch(off,/هشدارها:/,'the capability list belongs to the ON state');
 assert.doesNotMatch(off,/یک بار در ماه/,'a zero budget sends no monthly warning');
});

test('settings menu puts the two state toggles side by side',async()=>{
 const e=environment();
 await e.KV.put('mon_enabled_123','0');
 await e.KV.put('budget_123','50');
 const calls=mockNetwork(()=>Response.json({ok:true,result:{message_id:9}}));
 await h.showSettings('123',9,'123',e);
 const payload=JSON.parse(calls.find(c=>String(c.url).includes('editMessageText')).body);
 const rows=payload.reply_markup.inline_keyboard;
 assert.equal(rows.length,4);
 assert.deepEqual(rows[1].map(b=>b.callback_data),['language','help:index']);
 assert.equal(rows[0][0].callback_data,'manage_dcs');
 assert.deepEqual(rows[2].map(b=>b.callback_data),['mon_toggle','budget_cycle'],'the toggles share a row');
 assert.equal(rows[2][0].text,'⏰ مانیتورینگ: ❌');
 assert.equal(rows[2][1].text,'💵 بودجه: $50');
 assert.equal(rows[3][0].callback_data,'main_menu');
 assert.ok(!rows.flat().some(b=>b.text.includes('بودجه ماهانه هر DC')),'the long label moved into the text');
 assert.match(payload.text,/💵 بودجه ماهانه هر DC: <b>\$50<\/b>/,'the full sentence is still available');
});

test('Linode region price exceptions never hide plans from a location',async()=>{
 const sizes=h.curateLinodeTypes([
  {id:'g6-standard-1',class:'standard',vcpus:1,memory:2048,disk:51200,transfer:2000,price:{hourly:0.015,monthly:10},region_prices:[{id:'id-cgk',hourly:0.021,monthly:14}]},
  {id:'g6-dedicated-2',class:'dedicated',vcpus:2,memory:4096,disk:81920,transfer:4000,price:{hourly:0.045,monthly:30}}
 ]);
 assert.equal(sizes.length,2);
 const std=sizes.find(s=>s.s==='g6-standard-1');
 assert.equal(std.rg,undefined,'region_prices is a price list, not an availability allowlist');
 assert.deepEqual(std.regionPrices,{'id-cgk':{monthly:14,hourly:0.021}},'the local price override is kept');
 for (const region of ['us-east','eu-central','id-cgk','de-fra-2']) assert.equal(h.sizeFitsRegion(std,region),true,`plan hidden in ${region}`);
});

test('a cached Linode catalog from before the region fix stops hiding plans',async()=>{
 const e=environment();
 await e.KV.put('catalog5_linode_'+p.id,JSON.stringify({regions:[{s:'us-east'}],sizes:[{s:'g6-standard-1',p:10,rg:['id-cgk']}],images:[]}));
 const cat=await h.getCatalog({...p,type:'linode'},e);
 assert.equal(cat.sizes[0].rg,undefined);
 assert.equal(h.sizeFitsRegion(cat.sizes[0],'us-east'),true);
});

test('/warnings lists durable open uncertainties across providers and a numbered /ack closes them',async()=>{
 const e=environment();await seed(e);
 // یک عملیات واقعی dispatch اجرا می‌کنیم تا رکورد هشدار در ledger دوام‌دار ساخته شود.
 // (از همان scope واقعی provider که مسیر production استفاده می‌کند، و بعد از قطع شبکهٔ وسط عملیات
 //  همان مسیر 'uncertain' که بخش execute از خطا صدا می‌زند رکورد را unknown می‌کند.)
 const eCtl={...e,__accountScope:await h.providerScope(p,e)};
 const l=await h.controlCall(eCtl,'123',p.id,{op:'acquire',resource:'42',operationId:'op-warn-1'});
 assert.ok(l.ok);
 await h.controlCall(eCtl,'123',p.id,{op:'dispatch',token:l.token,resource:'42',userId:'123',step:{action:'reboot',target:'42'}});
 await h.controlCall(eCtl,'123',p.id,{op:'uncertain',token:l.token,resource:'42'});
 await h.controlCall(eCtl,'123',p.id,{op:'release',token:l.token});
 const {items,unavailable}=await h.refreshWarningsList('123',e);
 assert.deepEqual(unavailable,[]);
 assert.deepEqual(items.map(w=>w.operationId),['op-warn-1']);
 assert.equal(items[0].serverId,'42');assert.equal(items[0].providerId,p.id);assert.equal(items[0].deadLettered,false);
 const text=h.formatWarningsList(items);
 assert.match(text,/هشدارهای در انتظار بررسی: 1/);
 assert.match(text,/op: op-warn-1/);
 assert.match(text,/\/ack 1/);
 assert.ok(await h.storeWarningsList('123',items,e));
 assert.deepEqual(await h.loadWarningsList('123',e),items);
 assert.equal((await h.ackByIndex('123','1',e)).reason,'reconciliation-required');
 await h.controlCall(eCtl,'123',p.id,{op:'reconcile',id:'op-warn-1',outcome:'unknown',evidence:{kind:'linode-instance',serverId:'42',status:'offline',reason:'no-definitive-completion-proof'}});
 // بستن با شمارهٔ فهرست، بدون دست‌نویسی شناسه‌های بلند.
 const ack=await h.ackByIndex('123','1',e);
 assert.equal(ack.ok,true);
 assert.deepEqual((await h.refreshWarningsList('123',e)).items,[],'the acked warning leaves the open list');
 // شمارهٔ خارج از فهرست نشانهٔ خطای قابل درک برمی‌گرداند و رکورد دیگری را باز نمی‌بندد.
 assert.equal((await h.ackByIndex('123','9',e)).reason,'not-in-list');
 assert.equal((await h.ackByIndex('123','0',e)).reason,'not-in-list');
});

test('datacenter menu shows credentials note only when state matches it',async()=>{
 const dc={name:'AWS 1',type:'aws'};
 const healthy=h.formatDatacentersMenuText([dc],['✅ AWS 1 — کلید دیتاسنتر سالم — لحظاتی پیش']);
 assert.match(healthy,/📦 <b>۱ دیتاسنتر ثبت‌شده<\/b>/);
 assert.match(healthy,/• <b>AWS 1<\/b> · AWS/);
 assert.doesNotMatch(healthy,/قابل رمزگشایی/,'healthy credentials must not carry the decryption note');
 assert.doesNotMatch(healthy,/توکن قابل رمزگشایی نیست/,'the old fixed icon legend is gone');
 assert.match(healthy,/🔑 <b>سلامت کلید AWS<\/b> \(آخرین بررسی\)/);
 assert.match(healthy,/✅ AWS 1 — کلید دیتاسنتر سالم/);
 const active=h.formatDatacentersMenuText([{id:'a',name:'DC A',type:'linode'},{id:'b',name:'DC B',type:'do'}],[],{activeId:'b'});
 assert.match(active,/• <b>DC B<\/b> · DO — 🎯 فعال/);
 assert.match(active,/• <b>DC A<\/b> · LINODE/);
 const tagged=h.formatDatacentersMenuText([{id:'a',name:'AWS 1',type:'aws'}],[],{healthIcon:{a:'⚠️'}});
 assert.match(tagged,/— ⚠️ کلید/,'an AWS row shows its last key verdict');
 const one=h.formatDatacentersMenuText([{...dc,tokenError:true}]);
 assert.match(one,/⚠️ اعتبار ذخیره‌شدهٔ یک دیتاسنتر قابل رمزگشایی نیست/);
 assert.doesNotMatch(one,/🔑 <b>سلامت کلید AWS/,'no AWS verdict section without AWS health lines');
 const two=h.formatDatacentersMenuText([{...dc,tokenError:true},{...dc,awsCredError:true,name:'AWS 2'}]);
 assert.match(two,/⚠️ اعتبار ذخیره‌شدهٔ 2 دیتاسنتر قابل رمزگشایی نیست/);
 assert.equal(h.formatDatacentersMenuText([]),'🌐 <b>مدیریت دیتاسنترها</b>\n\nهنوز دیتاسنتری اضافه نکرده‌اید.');
});
