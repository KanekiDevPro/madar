import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import worker,{__testHooks as hooks} from '../src/worker.js';
import {environment,provider,mockNetwork,request,context} from './helpers.mjs';

function deliver(env,id,text,user=123,chatType='private') {
  const pending=[];
  const request=new Request('https://audit.invalid/',{
    method:'POST',
    headers:{'content-type':'application/json','X-Telegram-Bot-Api-Secret-Token':'fixture-secret'},
    body:JSON.stringify({update_id:id,message:{message_id:id,from:{id:user},chat:{id:user,type:chatType},text}})
  });
  const response=worker.fetch(request,env,{waitUntil(promise){pending.push(promise);}});
  return {response,async settle(){for(let i=0;i<pending.length;i++)await pending[i];}};
}
const intake=env=>env.CONTROL_PLANE.get('v2:auth-v2');
const account=env=>env.CONTROL_PLANE.get('v2:linode:'+createHash('sha256').update('fixture-account').digest('hex'));
const telegramOk=()=>Response.json({ok:true,result:{message_id:1234}});
const messages=calls=>calls.filter(call=>call.url.endsWith('/sendMessage')).map(call=>JSON.parse(call.body).text);

test('the datacenter menu links to account inventory status without embedding credentials',async()=>{
  const env=environment(),pending=[];
  await env.KV.put('providers_123',JSON.stringify([provider]));
  const calls=mockNetwork(telegramOk);
  const update={update_id:8290,callback_query:{id:'query-inventory',from:{id:123},data:'manage_dcs',message:{message_id:10,chat:{id:123,type:'private'}}}};
  const response=await worker.fetch(new Request('https://audit.invalid/',{method:'POST',headers:{'content-type':'application/json','X-Telegram-Bot-Api-Secret-Token':'fixture-secret'},body:JSON.stringify(update)}),env,{waitUntil:p=>pending.push(p)});
  assert.equal(response.status,200);
  for(let i=0;i<pending.length;i++)await pending[i];
  const menu=calls.filter(c=>c.url.endsWith('/editMessageText')).map(c=>JSON.parse(c.body).text).join('\n');
  assert.match(menu,/href="https:\/\/audit\.invalid\/#overview">وضعیت موجودی حساب‌ها در پنل</);
});

test('Telegram gets a retryable failure if durable admission fails, then a redelivery runs only once',async()=>{
  const env=environment(),actor=intake(env),fetch=actor.fetch;
  let outage=true;
  actor.fetch=(url,options)=>outage&&JSON.parse(options.body).op==='intake'
    ? Promise.resolve(Response.json({ok:false},{status:503}))
    : fetch(url,options);
  const calls=mockNetwork(telegramOk);
  const rejected=deliver(env,8101,'/cancel');
  assert.equal((await rejected.response).status,503);
  await rejected.settle();
  assert.equal(actor.data.has('intake:8101'),false);
  assert.equal(calls.length,0);
  outage=false;
  const accepted=deliver(env,8101,'/cancel');
  assert.equal((await accepted.response).status,200);
  assert.ok(actor.data.has('intake:8101'));
  const duplicate=deliver(env,8101,'/cancel');
  assert.equal((await duplicate.response).status,200);
  await accepted.settle();await duplicate.settle();
  assert.equal(messages(calls).length,1);
});

test('failure to answer Telegram is visible on the intake record and never triggers a replay',async()=>{
  const env=environment(),actor=intake(env);
  const calls=mockNetwork(()=>Response.json({ok:false,description:'fixture Telegram unavailable'},{status:503}));
  const accepted=deliver(env,8102,'/cancel');
  assert.equal((await accepted.response).status,200);
  await accepted.settle();
  const result=actor.data.get('intake:8102');
  assert.equal(result.status,'failed');
  assert.equal(result.delivery,'failed');
  assert.equal(JSON.stringify(result).includes('/cancel'),false);
  const before=calls.length;
  const duplicate=deliver(env,8102,'/cancel');
  assert.equal((await duplicate.response).status,200);
  await duplicate.settle();
  assert.equal(calls.length,before);
});

test('warnings report an unavailable ledger without claiming there are no warnings',async()=>{
  const env=environment();
  await env.KV.put('providers_123',JSON.stringify([provider]));
  const actor=account(env),fetch=actor.fetch;
  actor.fetch=(url,options)=>JSON.parse(options.body).op==='warnings'
    ? Promise.resolve(Response.json({ok:false},{status:503}))
    : fetch(url,options);
  const calls=mockNetwork(telegramOk);
  const update=deliver(env,8103,'/warnings');
  await update.response;await update.settle();
  assert.match(messages(calls).join('\n'),/دسترس نیست|ناموفق/);
  assert.doesNotMatch(messages(calls).join('\n'),/هیچ هشدار/);
});

test('Telegram acknowledges an exact receipt only after reconciliation',async()=>{
  const env=environment();
  await env.KV.put('providers_123',JSON.stringify([provider]));
  const actor=account(env);
  const operation={id:'fixture-operation',state:'unknown',action:'shutdown',serverId:'42',providerId:provider.id,userId:'123'};
  actor.data.set('operation:fixture-operation',operation);
  actor.data.set('effect:42',{kind:'uncertain',operationId:operation.id});
  let canObserve=false;
  const calls=mockNetwork(url=>url.includes('api.linode.com')
    ? canObserve?Response.json({id:42,status:'offline'}):new Response(null,{status:503})
    : telegramOk());
  const command=`/ack ${provider.id} 42 fixture-operation`;
  const held=deliver(env,8104,command);
  await held.response;await held.settle();
  assert.ok(actor.data.has('effect:42'));
  assert.match(messages(calls).at(-1),/استعلام/);
  const probe=deliver(env,8133,'/receipt dc_audit fixture-operation');
  await probe.response;await probe.settle();
  assert.equal(actor.data.get('operation:fixture-operation').reconciliation.evidence.reason,'probe-error');
  const blocked=deliver(env,8134,command);
  await blocked.response;await blocked.settle();
  assert.ok(actor.data.has('effect:42'));
  canObserve=true;
  const observed=deliver(env,8135,'/receipt dc_audit fixture-operation');
  await observed.response;await observed.settle();
  const unlocked=deliver(env,8105,command);
  await unlocked.response;await unlocked.settle();
  assert.equal(actor.data.has('effect:42'),false);
  assert.equal(actor.data.get('operation:fixture-operation').reviewed,true);
});

test('panel receipt history reports missing account identity even when the other receipts are available',async()=>{
  const env=environment();
  const missing={...provider,id:'dc_unknown',token:'unverified-fixture'};
  await env.KV.put('providers_123',JSON.stringify([provider,missing]));
  const actor=account(env);
  actor.data.set('operation:visible',{id:'visible',state:'succeeded',serverId:'42',providerId:provider.id,userId:'123'});
  mockNetwork(()=>new Response(null,{status:401}));
  const response=await worker.fetch(request('/api/operation'),env,context);
  assert.equal(response.status,200);
  const report=await response.json();
  assert.equal(report.unavailable,1);
  assert.deepEqual(report.operations.map(operation=>operation.id),['visible']);
});

test('a provider registry outage does not block the panel password command',async()=>{
  const env=environment(),get=env.KV.get.bind(env.KV);
  env.KV.get=async key=>{
    if(key==='providers_123')throw Error('fixture provider registry down');
    return get(key);
  };
  const calls=mockNetwork(telegramOk);
  const update=deliver(env,8106,'/password');
  await update.response;await update.settle();
  assert.ok([...intake(env).data.keys()].some(key=>key.startsWith('pwd:')));
  assert.match(messages(calls).join('\n'),/رمز/);
});

test('IP tracking fails visibly and never indexes a missing watch',async()=>{
  const env=environment(),put=env.KV.put.bind(env.KV);
  env.KV.put=async(key,value)=>{
    if(key.startsWith('ipwatch_'))throw Error('fixture watch write refusal');
    return put(key,value);
  };
  assert.equal(await hooks.registerIpWatch('123',provider,123,1,{serverId:42,name:'fixture'},env),false);
  assert.equal([...env.KV.data.keys()].some(key=>key.startsWith('ipwatchs_')),false);
});

test('bot health shows webhook backlog and handling failures without publishing webhook details',async()=>{
  const env=environment();
  intake(env).data.set('intake:8080',{id:'8080',userId:'123',kind:'message',receivedAt:Date.now()-400000,status:'failed',delivery:'failed'});
  const calls=mockNetwork(url=>url.endsWith('/getWebhookInfo')
    ? Response.json({ok:true,result:{url:'https://audit.invalid/private-marker',pending_update_count:7,last_error_message:'private-marker'}})
    : telegramOk());
  const update=deliver(env,8107,'/health');
  await update.response;await update.settle();
  const body=messages(calls).join('\n');
  assert.match(body,/در صف تلگرام:.*7/);
  assert.match(body,/پردازش ناموفق:.*1/);
  assert.doesNotMatch(body,/private-marker/);
});

test('recent operations are visible from Telegram with a receipt-specific link',async()=>{
  const env={...environment(),PANEL_URL:'https://audit.invalid/'};
  await env.KV.put('providers_123',JSON.stringify([provider]));
  account(env).data.set('operation:own-receipt',{id:'own-receipt',state:'accepted',providerId:provider.id,serverId:'42',userId:'123',action:'shutdown',password:'internal-only-marker'});
  account(env).data.set('operation:other-receipt',{id:'other-receipt',state:'accepted',providerId:provider.id,serverId:'84',userId:'456'});
  const calls=mockNetwork(telegramOk);
  const update=deliver(env,8108,'/ops');
  await update.response;await update.settle();
  const body=messages(calls).join('\n');
  assert.match(body,/own-receipt/);
  assert.match(body,/#operations\//);
  assert.doesNotMatch(body,/other-receipt|internal-only-marker/);
});

test('server timeline filters by user, account and server before the limit and leaves receipts untouched',async()=>{
  const env=environment(),actor=account(env);
  await env.KV.put('providers_123',JSON.stringify([provider,{...provider,id:'dc_alias'}]));
  const base={userId:'123',providerId:provider.id,serverId:'42',state:'accepted'};
  const put=(id,props)=>actor.data.set('operation:'+id,{...base,id,...props});
  for(let i=0;i<110;i++)put('newer-'+i,{serverId:'17',ts:'2026-12-03T00:00:00Z'});
  put('other-account',{providerId:'dc_alias'});
  put('other-owner',{userId:'456'});
  put('unbound',{providerId:null});
  put('legacy',{action:'shutdown',source:'unexpected',private:'secret-fixture'});
  put('bot-step',{steps:[{action:'reboot',at:Date.parse('2026-12-01T00:00:00Z')}],source:'telegram'});
  put('uncertain',{dispatchedAt:'2026-12-02T00:00:00Z',action:'resize',state:'unknown',reconciliation:{outcome:'succeeded'}});
  const before=structuredClone([...actor.data]),network=mockNetwork(()=>assert.fail('timeline must read the ledger only'));
  const path='/api/operation?providerId=dc_audit&serverId=42';
  const response=await worker.fetch(request(path,null,'viewer'),env,context);
  assert.equal(response.status,200);
  const {operations}=await response.json();
  assert.deepEqual(operations.map(row=>row.id),['uncertain','bot-step','legacy']);
  assert.equal(operations[0].state,'unknown');
  assert.equal(operations[1].at,'2026-12-01T00:00:00.000Z');
  assert.equal(operations[1].source,'telegram');
  assert.equal(operations[2].at,null);
  assert.equal(operations[2].source,null);
  assert.doesNotMatch(JSON.stringify(operations),/secret-fixture/);
  assert.equal(network.length,0);
  assert.deepEqual([...actor.data].filter(([key])=>key.startsWith('operation:')),before);
  const empty=await worker.fetch(request(path.replace('42','99')),env,context);
  assert.deepEqual((await empty.json()).operations,[]);
  for(const query of ['serverId=42','providerId=dc_audit&serverId=create','providerId=dc_audit&serverId=42&id=legacy']){
    assert.equal((await worker.fetch(request('/api/operation?'+query),env,context)).status,400);
  }
  actor.fetch=async()=>Response.json({ok:false},{status:503});
  assert.equal((await worker.fetch(request(path),env,context)).status,503);
});

test('Telegram server detail opens the scoped timeline and offers a route back',async()=>{
  const env={...environment(),PANEL_URL:'https://audit.invalid/'};
  await env.KV.put('providers_123',JSON.stringify([provider]));
  const calls=mockNetwork(url=>{
    if(url.endsWith('/linode/instances/42'))return Response.json({id:42,label:'timeline-server',status:'running',region:'eu-central'});
    return url.includes('api.telegram.org')?telegramOk():Response.json({});
  });
  async function press(data,id) {
    const pending=[];
    const response=await worker.fetch(new Request('https://audit.invalid/',{method:'POST',
      headers:{'content-type':'application/json','X-Telegram-Bot-Api-Secret-Token':'fixture-secret'},
      body:JSON.stringify({update_id:id,callback_query:{id:String(id),from:{id:123},data,message:{message_id:7,chat:{id:123,type:'private'}}}})}),
      env,{waitUntil:p=>pending.push(p)});
    assert.equal(response.status,200);
    for(const task of pending)await task;
    return JSON.parse(calls.filter(call=>call.url.endsWith('/editMessageText')).at(-1).body);
  }
  const detail=await press('info|dc_audit|42',8841);
  const button=detail.reply_markup.inline_keyboard.flat().find(item=>/تاریخچه/.test(item.text));
  assert.ok(button,'server detail must offer its own operation timeline');
  account(env).data.set('operation:selected',{id:'selected',serverId:'42',providerId:provider.id,userId:'123',state:'accepted',action:'shutdown'});
  account(env).data.set('operation:other',{id:'other',serverId:'42',providerId:'dc_alias',userId:'123',state:'succeeded'});
  const screen=await press(button.callback_data,8842);
  assert.match(screen.text,/selected/);
  assert.match(screen.text,/پذیرفته/);
  assert.match(screen.text,/#operations\//);
  assert.doesNotMatch(screen.text,/other|تکمیل تأییدشد/);
  assert.ok(screen.reply_markup.inline_keyboard.flat().some(item=>/بازگشت|جزئیات/.test(item.text)));
  account(env).data.clear();
  assert.match((await press(button.callback_data,8843)).text,/رسیدی ثبت نشده/);
  account(env).fetch=async()=>Response.json({ok:false},{status:503});
  assert.match((await press(button.callback_data,8844)).text,/دسترس نیست/);
});

test('Telegram search and personal favorites use exact account identity',async()=>{
  const env=environment();
  await env.KV.put('providers_123',JSON.stringify([provider]));
  const server={id:42,label:'madar-production',status:'running',region:'eu-central',ipv4:['192.0.2.42']};
  const calls=mockNetwork(url=>{
    const path=new URL(url).pathname;
    if(path==='/v4/linode/instances/42')return Response.json(server);
    if(path==='/v4/linode/instances')return Response.json({data:[server],page:1,pages:1,results:1});
    return telegramOk();
  });
  for(const [id,command] of [[8109,'/find ۱۹۲.۰.۲.۴۲'],[8110,'/pin dc_audit 42 مدار اصلی'],[8111,'/favorites'],[8132,'/find مدار اصلی']]){
    const update=deliver(env,id,command);await update.response;await update.settle();
  }
  const [results,pin,favorites,aliasSearch]=messages(calls);
  assert.match(results,/madar-production/);
  assert.match(results,/dc_audit/);
  assert.match(pin,/علاقه‌مندی/);
  assert.match(favorites,/مدار اصلی/);
  assert.match(aliasSearch,/madar-production/);
  assert.match(aliasSearch,/مدار اصلی/);
  const drop=deliver(env,8112,'/unpin dc_audit 42');
  await drop.response;await drop.settle();
  const list=deliver(env,8113,'/favorites');
  await list.response;await list.settle();
  assert.doesNotMatch(messages(calls).at(-1),/madar-production/);
});

test('quiet hours defer routine monitoring notices and send one digest when disabled',async()=>{
  const env=environment();
  const parts=new Intl.DateTimeFormat('en',{timeZone:'Asia/Tehran',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts();
  const now=+parts.find(part=>part.type==='hour').value*60 + +parts.find(part=>part.type==='minute').value;
  const clock=minutes=>{
    const m=(minutes+1440)%1440;
    return String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0');
  };
  await env.KV.put('providers_123',JSON.stringify([provider]));
  await env.KV.put('mon_state_123',JSON.stringify({servers:{'dc_audit|42':{up:true,name:'quiet-fixture'}}}));
  const server={id:42,label:'quiet-fixture',status:'offline',region:'eu-central'};
  const calls=mockNetwork(url=>url.includes('api.linode.com')
    ? Response.json({data:[server],page:1,pages:1,results:1})
    : telegramOk());
  const enable=deliver(env,8114,`/quiet ${clock(now-1)} ${clock(now+5)}`);
  await enable.response;await enable.settle();
  assert.match(messages(calls).at(-1),/تهران/);
  await hooks.runMonitoringForUser('123',env);
  assert.doesNotMatch(messages(calls).join('\n'),/سرور خاموش شد/);
  const disable=deliver(env,8115,'/quiet off');
  await disable.response;await disable.settle();
  await hooks.runMonitoringForUser('123',env);
  assert.equal(messages(calls).filter(text=>text.includes('سرور خاموش شد')).length,1);
  assert.match(messages(calls).at(-1),/خلاصهٔ اعلان‌ها/);
});

test('production protection holds the same server lock in the bot and web API',async()=>{
  const env=environment();
  await env.KV.put('providers_123',JSON.stringify([provider]));
  const calls=mockNetwork(url=>url.includes('api.linode.com')
    ? Response.json({id:42,label:'production',status:'running'})
    : telegramOk());
  const action=deliver(env,8116,'/protect dc_audit 42 on');
  await action.response;await action.settle();
  assert.match(messages(calls).at(-1),/محافظت.*فعال/);
  assert.equal(await hooks.runWithLock('123','dc_audit:42',env,()=>{
    assert.fail('protected bot operation reached the provider');
  }),false);
  const web=await worker.fetch(request('/api/action',{providerId:'dc_audit',serverId:'42',action:'shutdown'}),env,context);
  assert.equal(web.status,409);
  assert.equal((await web.json()).code,'RESOURCE_PROTECTED');
  assert.equal(calls.filter(call=>call.url.includes('api.linode.com')&&call.method!=='GET').length,0);
  const off=deliver(env,8117,'/protect dc_audit 42 off');
  await off.response;await off.settle();
  assert.equal(await hooks.runWithLock('123','dc_audit:42',env,()=>{}),true);
});

test('Telegram reports missing backups and time-bounded costs without inventing totals',async()=>{
  const env=environment();
  await env.KV.put('providers_123',JSON.stringify([{...provider,type:'do',name:'Production DO'}]));
  const calls=mockNetwork(url=>{
    const path=new URL(url).pathname;
    if(path==='/v2/account')return Response.json({account:{uuid:'fixture-account'}});
    if(path==='/v2/customers/my/balance')return Response.json({month_to_date_usage:'12.34',account_balance:'-5',generated_at:'2026-12-01T08:00:00Z'});
    return telegramOk();
  });
  for(const [id,command] of [[8118,'/backup'],[8119,'/cost do']]){
    const update=deliver(env,id,command);await update.response;await update.settle();
  }
  const [backup,cost]=messages(calls);
  assert.match(backup,/کنترل‌پلن/);
  assert.match(backup,/نسخهٔ تأییدشده پیدا نشد/);
  assert.match(cost,/Production DO/);
  assert.match(cost,/12\.34 USD/);
  assert.match(cost,/بازه|دوره/);
});

test('operational bot reports link directly to the corresponding signed-in panel section',async()=>{
  const env=environment();
  env.PANEL_URL='https://panel.example.invalid/?token=fixture#wrong';
  const calls=mockNetwork(telegramOk);
  for(const [id,command,page] of [
    [8400,'/health','overview'],
    [8401,'/warnings','alerts'],
    [8402,'/backup','backups'],
    [8403,'/cost','billing']
  ]){
    const update=deliver(env,id,command);
    assert.equal((await update.response).status,200);
    await update.settle();
    const message=messages(calls).at(-1);
    assert.match(message,new RegExp('href="https://panel\\.example\\.invalid/#'+page+'"'));
    assert.doesNotMatch(message,/token=|fixture|#wrong/);
  }
  env.PANEL_URL='http://panel.example.invalid/';
  const update=deliver(env,8404,'/warnings');
  await update.response;
  await update.settle();
  assert.doesNotMatch(messages(calls).at(-1),/href=/);
  assert.equal(calls.filter(call=>!call.url.startsWith('https://api.telegram.org/')).length,0);
});

test('private command help and its keyboard preserve an in-progress wizard',async()=>{
  const env=environment();
  const state=JSON.stringify({k:'wiz',stage:'name',pv:'dc_audit'});
  await env.KV.put('st_123',state);
  const calls=mockNetwork(telegramOk);
  const update=deliver(env,8405,'/help');
  await update.response;
  await update.settle();
  assert.equal(await env.KV.get('st_123'),state);
  const payload=JSON.parse(calls.filter(c=>c.url.endsWith('/sendMessage')).at(-1).body);
  assert.match(payload.text,/راهنمای فرمان‌ها/);
  const callback=payload.reply_markup.inline_keyboard.flat().find(button=>button.text==='سرورها');
  assert.ok(callback);

  const pending=[];
  const topic={update_id:8406,callback_query:{id:'help-topic',from:{id:123},data:callback.callback_data,message:{message_id:1234,chat:{id:123,type:'private'}}}};
  const response=await worker.fetch(new Request('https://audit.invalid/',{method:'POST',headers:{'content-type':'application/json','X-Telegram-Bot-Api-Secret-Token':'fixture-secret'},body:JSON.stringify(topic)}),env,{waitUntil:p=>pending.push(p)});
  assert.equal(response.status,200);
  for(let i=0;i<pending.length;i++)await pending[i];
  const detail=JSON.parse(calls.filter(c=>c.url.endsWith('/editMessageText')).at(-1).body);
  assert.match(detail.text,/<code>\/find 192\.0\.2\.42<\/code>/);
  assert.match(detail.text,/href="https:\/\/audit\.invalid\/#servers"/);
  assert.equal(await env.KV.get('st_123'),state);
  const texts=messages(calls).length;
  for(const [id,user,chat] of [[8407,123,'supergroup'],[8408,789,'private']]){
    const denial=deliver(env,id,'/help',user,chat);
    await denial.response;
    await denial.settle();
  }
  assert.equal(messages(calls).length,texts);
  assert.equal(calls.filter(call=>/editMessageText|sendMessage/.test(call.url)).length,2);
});

test('a scoped bot operator can submit a request for review but cannot change a server',async()=>{
  const env=environment();
  await env.KV.put('providers_123',JSON.stringify([provider,{...provider,id:'dc_hidden',name:'Hidden account'}]));
  const calls=mockNetwork(url=>url.includes('api.linode.com')
    ? Response.json({id:42,label:'protected-target',status:'running'})
    : telegramOk());
  async function send(id,text,user=123,chatType='private'){
    const update=deliver(env,id,text,user,chatType);await update.response;await update.settle();
    return messages(calls).at(-1);
  }
  assert.match(await send(8120,'/grant dc_audit 789 viewer'),/مشاهده‌گر/);
  assert.doesNotMatch(await send(8121,'/accounts',789),/dc_hidden/);
  assert.match(await send(8122,'/request dc_audit 42 reboot',789),/اپراتور/);
  assert.match(await send(8123,'/grant dc_audit 789 operator'),/اپراتور/);
  assert.match(await send(8124,'/request dc_audit 42 reboot',789),/درخواست.*ثبت/);
  assert.match(await send(8125,'/requests'),/dc_audit/);
  assert.equal(calls.filter(call=>call.url.includes('api.linode.com')&&call.method!=='GET').length,0);
  const beforeChange=messages(calls).length;
  await send(8130,'/accounts',789,'supergroup');
  await env.KV.put('providers_123',JSON.stringify([{...provider,accountId:'different-account'}]));
  await send(8131,'/accounts',789);
  assert.equal(messages(calls).length,beforeChange);
  await env.KV.put('providers_123',JSON.stringify([provider]));
  await send(8126,'/grant dc_audit 789 off');
  const before=messages(calls).length;
  await send(8127,'/accounts',789);
  await send(8128,'/accounts',789,'supergroup');
  assert.equal(messages(calls).length,before);
});

test('request review marks revoked, replaced and legacy operator grants without dispatching',async()=>{
  const env=environment();
  await env.KV.put('providers_123',JSON.stringify([provider]));
  const calls=mockNetwork(url=>url.includes('api.linode.com')
    ? Response.json({id:42,label:'production',status:'running'})
    : telegramOk());
  let id=8400;
  async function send(text,user=123){
    const update=deliver(env,id++,text,user);
    assert.equal((await update.response).status,200);
    await update.settle();
    return messages(calls).at(-1);
  }
  await send('/grant dc_audit 789 operator');
  await send('/request dc_audit 42 reboot',789);
  const initial=await send('/requests');
  assert.match(initial,/در انتظار بررسی/);
  const requestId=initial.match(/<code>([a-f0-9-]{36})<\/code>/)[1];
  await send('/grant dc_audit 789 operator');
  assert.match(await send('/requests'),/در انتظار بررسی/);
  await env.KV.put('providers_123',JSON.stringify([{...provider,accountId:'different-account'}]));
  assert.match(await send('/requests'),/هویت حساب تغییر کرده/);
  await env.KV.put('providers_123',JSON.stringify([]));
  assert.match(await send('/requests'),/حساب از فهرست حذف شده/);
  await env.KV.put('providers_123',JSON.stringify([provider]));
  await send('/grant dc_audit 789 viewer');
  assert.match(await send('/requests'),/دسترسی اپراتور لغو یا تغییر کرده/);
  await send('/grant dc_audit 789 operator');
  const after=await send('/requests');
  assert.match(after,new RegExp(requestId));
  assert.match(after,/دسترسی اپراتور لغو یا تغییر کرده/);
  assert.doesNotMatch(after,/در انتظار بررسی/);
  await send('/request dc_audit 42 reboot',789);
  assert.match(await send('/requests'),/در انتظار بررسی/);
  await send('/grant dc_audit 789 off');
  const actor=intake(env);
  const raw=actor.data.get('bot-requests:123');
  actor.data.set('bot-requests:123',[{...raw[0],grantId:undefined},...raw.slice(1)]);
  assert.match(await send('/requests'),/درخواست قدیمی است و باید دوباره ثبت شود/);
  assert.match(await send('/requests '+requestId),/از صف بررسی برداشته شد/);
  assert.doesNotMatch(await send('/requests'),new RegExp(requestId));
  assert.equal(calls.filter(call=>call.url.includes('api.linode.com')&&call.method!=='GET').length,0);
});

test('monthly budget notices fire once at 80% and once at the full limit',async()=>{
  const env=environment();
  await env.KV.put('providers_123',JSON.stringify([{...provider,type:'do'}]));
  await env.KV.put('budget_123','100');
  let mtd=81;
  const calls=mockNetwork(url=>{
    if(url.includes('api.digitalocean.com')){
      if(new URL(url).pathname==='/v2/customers/my/balance'){
        return Response.json({month_to_date_usage:String(mtd),account_balance:'0'});
      }
      return Response.json({droplets:[],links:{}});
    }
    return telegramOk();
  });
  for(const usage of [79,81,90,110,120]){
    mtd=usage;
    const state=await hooks.loadMonState('123',env);
    state.bal={};
    await env.KV.put('mon_state_123',JSON.stringify(state));
    await hooks.runMonitoringForUser('123',env);
  }
  assert.equal(messages(calls).filter(text=>text.includes('نزدیک سقف بودجه')).length,1);
  assert.equal(messages(calls).filter(text=>text.includes('عبور از بودجه')).length,1);
  assert.match(messages(calls).find(text=>text.includes('نزدیک سقف بودجه')),/81\.00/);
  assert.match(messages(calls).find(text=>text.includes('عبور از بودجه')),/110\.00/);
});

test('persistent provider failures remind at different intervals and clear on recovery',async()=>{
  const env=environment();
  await env.KV.put('providers_123',JSON.stringify([provider]));
  let status=403;
  const calls=mockNetwork(url=>url.includes('api.linode.com')
    ? status===200?Response.json({data:[],page:1,pages:1,results:0}):new Response('{}',{status})
    : telegramOk());
  async function scan(){await hooks.runMonitoringForUser('123',env);}
  async function ageAlert(bucket,hours){
    const state=await hooks.loadMonState('123',env);
    state[bucket]||={};
    state[bucket].dc_audit=Date.now()-hours*3600000;
    await env.KV.put('mon_state_123',JSON.stringify(state));
  }
  await scan();
  await ageAlert('auth',5);
  await scan();
  assert.equal(messages(calls).filter(text=>text.includes('توکن دیتاسنتر کار نمی‌کند')).length,1);
  await ageAlert('auth',7);
  await scan();
  assert.equal(messages(calls).filter(text=>text.includes('توکن دیتاسنتر کار نمی‌کند')).length,2);
  assert.equal(messages(calls).filter(text=>text.includes('خطای مکرر API')).length,0);
  status=200;
  await scan();
  status=400;
  for(let attempt=0;attempt<3;attempt++)await scan();
  assert.equal(messages(calls).filter(text=>text.includes('خطای مکرر API')).length,1);
  await ageAlert('errAlertAt',7);
  await scan();
  assert.equal(messages(calls).filter(text=>text.includes('خطای مکرر API')).length,1);
  await ageAlert('errAlertAt',25);
  await scan();
  assert.equal(messages(calls).filter(text=>text.includes('خطای مکرر API')).length,2);
  status=200;
  await scan();
  assert.match(messages(calls).at(-1),/دوباره پاسخ می‌دهد/);
});
