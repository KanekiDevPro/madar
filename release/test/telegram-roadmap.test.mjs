import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import worker,{__testHooks as hooks} from '../src/worker.js';
import {context,request,environment,provider,mockNetwork} from './helpers.mjs';
import {trafficTrend,monitorSummary,receiptFilters} from '../src/telegram-reports.js';

const server=id=>({id,label:'madar-'+id,status:'running',region:'eu-central',ipv4:['192.0.2.'+id]});
const buttons=msg=>msg?.reply_markup?.inline_keyboard.flat().map(item=>item.callback_data)||[];
async function fixture(accounts=[provider]){
  const env=environment();
  await env.KV.put('providers_123',JSON.stringify(accounts));
  await env.KV.put('active_provider_123',provider.id);
  let seq=65200,blockNotice=false;
  const records=Array.from({length:23},(_,i)=>server(i+1));
  const calls=mockNetwork((url,opts)=>{
    const {hostname,pathname}=new URL(url);
    if(hostname==='api.digitalocean.com'&&pathname==='/v2/droplets'){
      return Response.json(opts.method==='POST'?{droplet:{id:77,name:'lab-node',networks:{v4:[{type:'public',ip_address:'192.0.2.77'}]}}}:{droplets:[],meta:{total:0}});
    }
    if(hostname==='api.linode.com'){
      if(opts.method==='POST'&&pathname.endsWith('/instances'))return Response.json(server(42));
      return Response.json(pathname.endsWith('/42')?server(42):{data:records,pages:1,page:1,results:records.length});
    }
    if(hostname!=='api.telegram.org')throw new Error('unexpected mock destination');
    if(blockNotice&&String(JSON.parse(opts.body).chat_id)==='789')return Response.json({ok:false},{status:403});
    return Response.json({ok:true,result:{message_id:seq}});
  });
  const messages=()=>calls.filter(c=>/sendMessage|editMessageText/.test(c.url)).map(c=>JSON.parse(c.body));
  const send=async(text,user=123,callback=false)=>{
    const id=++seq,from={id:user},message={message_id:id,from,chat:{id:user,type:'private'}};
    const update=callback?{callback_query:{from,id:'cb-'+id,message,data:text}}:{message:{...message,text}};
    const req=new Request('https://audit.invalid/',{method:'POST',headers:{'content-type':'application/json',
      'X-Telegram-Bot-Api-Secret-Token':'fixture-secret'},body:JSON.stringify({update_id:id,...update})});
    const pending=[];
    assert.equal((await worker.fetch(req,env,{waitUntil:p=>pending.push(p)})).status,200);
    for(const task of pending)await task;
    return messages().at(-1);
  };
  return {send,env,calls,messages,block:()=>{blockNotice=true;},auth:env.CONTROL_PLANE.get('v2:auth-v2').data};
}

test('Telegram health reads all accounts and search continuation is scoped to the admin',async()=>{
  const accounts=Array.from({length:16},(_,i)=>({...provider,id:'dc_account'+i,name:'Scope-'+i}));
  const {env,send,calls}=await fixture(accounts);
  const health=await send('/health');
  assert.match(health.text,/Scope-15/);
  assert.equal(calls.filter(c=>c.url.includes('api.linode.com')).length,16);
  const match=await send('/find Scope-15');
  assert.match(match.text,/madar-10/);
  assert.doesNotMatch(match.text,/madar-11/);
  const [next]=buttons(match);
  assert.ok(Buffer.byteLength(next)<=64);
  assert.match((await send(next,456,true)).text,/منقضی/);
  const second=await send(next,123,true);
  assert.match(second.text,/madar-11/);
  assert.doesNotMatch(second.text,/madar-21/);
  assert.match((await send(buttons(second)[1],123,true)).text,/madar-23/);
  assert.match((await send(buttons(second)[0],123,true)).text,/madar-10/);
  assert.equal([...env.KV.data].filter(([key])=>key.startsWith('bot-find:')).some(([,data])=>data.includes('fixture')),false);
});

test('delegated search recomputes grants on each explicit page',async()=>{
  const {send,messages}=await fixture();
  await send('/grant dc_audit 789 viewer');
  assert.match((await send('/find dc_audit madar',789)).text,/--page=2/);
  const second=await send('/find dc_audit madar --page=۲',789);
  assert.match(second.text,/madar-11/);
  assert.doesNotMatch(second.text,/href/);
  await send('/grant dc_audit 789 off');
  const before=messages().length;
  await send('/find dc_audit madar --page=2',789);
  assert.equal(messages().length,before);
});

test('admin shortcut whitelist, ownership, dispatch, reset',async()=>{
  const {send}=await fixture();
  await send('/menu health requests');
  await send('/menu password destroy');
  assert.deepEqual(buttons(await send('/start')).slice(0,2),['quick:health','quick:requests']);
  assert.equal(buttons(await send('/start',456)).includes('quick:health'),false);
  assert.match((await send('quick:requests',123,true)).text,/درخواستی در صف/);
  await send('/menu reset');
  assert.equal(buttons(await send('/start')).includes('quick:health'),false);
});

test('decisions recheck revocation, record once on competing reviews, notify only requester and never execute',async()=>{
  const {send,auth,calls,messages}=await fixture();
  await send('/grant dc_audit 789 operator');
  await send('/request dc_audit 42 reboot',789);
  const [approve,reject]=buttons(await send('/requests'));
  await send(approve,456,true);
  assert.equal(auth.has('bot-decisions:123'),false);
  await send('/grant dc_audit 789 off');
  await send('/grant dc_audit 789 operator');
  await send(approve,123,true);
  assert.equal(auth.has('bot-decisions:123'),false);
  await send(reject,123,true);
  assert.equal(auth.get('bot-decisions:123')[0].decision,'reject');
  await send('/request dc_audit 42 shutdown',789);
  const [a,r]=buttons(await send('/requests'));
  await Promise.all([send(a,123,true),send(r,123,true)]);
  assert.equal(auth.get('bot-decisions:123').length,2);
  assert.equal(messages().filter(m=>String(m.chat_id)==='789'&&m.text.includes('اجرا نشد')).length,2);
  assert.equal(calls.filter(c=>c.url.includes('api.linode.com')&&c.method!=='GET').length,0);
});

test('notice delivery failure does not roll back a completed approval or retry it',async()=>{
  const {send,block,auth}=await fixture();
  await send('/grant dc_audit 789 operator');
  await send('/request dc_audit 42 reboot',789);
  const [approve]=buttons(await send('/requests'));
  block();
  assert.match((await send(approve,123,true)).text,/تحویل نتیجه/);
  assert.equal(auth.get('bot-decisions:123')[0].decision,'approve');
  await send(approve,123,true);
  assert.equal(auth.get('bot-decisions:123').length,1);
});

test('operation date and action are combined before applying display limit',async()=>{
  const {send,env}=await fixture();
  const actor=env.CONTROL_PLANE.get('v2:linode:'+createHash('sha256').update('fixture-account').digest('hex'));
  const put=(id,action,day)=>actor.data.set('operation:'+id,{userId:'123',providerId:provider.id,id,action,ts:day+'T12:00:00Z'});
  for(let i=0;i<30;i++)put('later'+i,'reboot','2026-12-02');
  put('desired','reboot','2026-12-01');
  put('unrelated','shutdown','2026-12-01');
  const result=await send('/ops 2026-12-01 reboot');
  assert.match(result.text,/desired/);
  assert.doesNotMatch(result.text,/later|unrelated/);
  actor.data.set('operation:exact',{userId:'123',providerId:provider.id,id:'exact',action:'reboot',serverId:'42',ts:'2026-12-01T12:00:00Z'});
  const specific=await send('/ops 2026-12-01 reboot server=42');
  assert.match(specific.text,/exact/);
  assert.doesNotMatch(specific.text,/desired|later|unrelated/);
  assert.equal(receiptFilters(['2026-02-30']),null);
});

test('saved template validates against active catalog and requires a saved SSH key, with no provisioning',async()=>{
  const {send,env,calls,auth}=await fixture();
  const id=crypto.randomUUID();
  const sample={name:'Minimal',providerId:provider.id,region:'eu-central',image:'linode/debian12',size:'g6-nanode-1',id};
  auth.set('workspace:123',{templates:[sample]});
  const key='catalog5_linode_dc_audit';
  const catalog={regions:[{s:sample.region,n:'EU'}],sizes:[{s:sample.size,n:'Nano'}],images:[{s:sample.image,n:'Debian'}]};
  await env.KV.put(key,JSON.stringify(catalog));
  assert.ok(buttons(await send('create_start',123,true)).includes('template:'+id));
  assert.match((await send('template:'+id,123,true)).text,/Minimal/);
  assert.match((await send('sample-node')).text,/SSH/);
  await send('we|sample-node|0|0|0|1|0|1',123,true);
  assert.equal(await env.KV.get('st_123'),null);
  await env.KV.put(key,JSON.stringify({...catalog,sizes:[]}));
  assert.match((await send('template:'+id,123,true)).text,/سازگار نیست/);
  assert.equal(calls.some(c=>c.url.includes('api.linode.com')),false);
});

test('summaries isolate accounts and trend deltas ignore month rollover, resets and missing samples',()=>{
  const state={servers:{'dc1|42':{up:true},'dc2|43':{up:false}},auth:{},errStreak:{dc1:2},accountSeen:{}};
  const summary=monitorSummary(state,'dc1');
  assert.match(summary,/روشن یا در حال تغییر 1 · خاموش 0/);
  assert.match(summary,/2 خطای پیاپی/);
  const trend=trafficTrend([{at:'2026-11-30',trafficGiB:1},{at:'2026-12-01',trafficGiB:3},
    {at:'2026-12-02',trafficGiB:null},{at:'2026-12-03',trafficGiB:0},{at:'2026-12-04',trafficGiB:1}]);
  assert.match(trend,/\+1\.00/);
  assert.doesNotMatch(trend,/\+2\.00|2026-12-02/);
});

test('trend reads scoped measured samples, and weekly report includes status and current errors once',async()=>{
  const {send,auth,env,messages}=await fixture();
  const history=[{at:Date.parse('2026-12-01'),trafficGiB:5},{at:Date.parse('2026-12-02'),trafficGiB:9}];
  auth.set('workspace:meta:123:dc_audit:42',{account:provider.id,serverId:'42',history});
  auth.set('workspace:meta:456:dc_audit:42',{account:provider.id,serverId:'42',history:[{at:Date.now(),trafficGiB:77}]});
  const result=await send('/trend dc_audit ۴۲');
  assert.match(result.text,/\+4\.00/);
  assert.doesNotMatch(result.text,/77\.00/);
  await env.KV.put('mon_state_123',JSON.stringify({servers:{'dc_audit|42':{up:false}},errStreak:{dc_audit:2}}));
  auth.set('account-report:123:dc_audit',{frequency:'weekly',points:[]});
  await hooks.recordAccountObservation('123',provider.id,{mtdUsage:0,currency:'USD'},env);
  await hooks.runAccountReports(env);
  await hooks.runAccountReports(env);
  const summaries=messages().filter(row=>row.text.includes('خلاصهٔ حساب'));
  assert.equal(summaries.length,1);
  assert.match(summaries[0].text,/خاموش 1/);
  assert.match(summaries[0].text,/2 خطای پیاپی/);
});

test('panel reasons are required, escaped in Telegram and review records are owner scoped',async()=>{
  const {send,env,auth,messages}=await fixture();
  await send('/grant dc_audit 789 operator');
  await send('/request dc_audit 42 reboot',789);
  const token=(await hooks.mintSession('123',env)).token;
  const api=(body,key=token)=>worker.fetch(request('/api/operator-access'+(body?'/update':''),body,key),env,context);
  const [{id}]=auth.get('bot-requests:123');
  assert.equal((await api({action:'refer',id,reason:'  '})).status,400);
  const reason='بررسی <ops>';
  const response=await api({action:'refer',id,reason});
  assert.equal(response.status,200);
  assert.equal((await response.json()).notified,true);
  assert.match(messages().at(-1).text,/&lt;ops&gt;/);
  const history=(await (await api()).json()).history;
  assert.equal(history[0].reason,reason);
  assert.equal(history[0].decision,'refer');
  assert.equal(history[0].scope,undefined);
  const other=(await hooks.mintSession('456',env)).token;
  assert.deepEqual((await (await api(null,other)).json()).history,[]);
});

test('a grant replaced between review and commit cannot authorize a stale approval',async()=>{
  const {send,env,auth,messages}=await fixture();
  await send('/grant dc_audit 789 operator');
  await send('/request dc_audit 42 reboot',789);
  const [approve]=buttons(await send('/requests'));
  const actor=env.CONTROL_PLANE.get('v2:auth-v2'),post=actor.fetch;
  let replaced=false;
  actor.fetch=async(url,options)=>{
    const body=JSON.parse(options.body);
    if(body.op==='botrequests'&&body.action==='approve'){
      const [previous]=auth.get('bot-access:789');
      auth.set('bot-access:789',[{...previous,id:crypto.randomUUID()}]);
      replaced=true;
    }
    return post(url,options);
  };
  const before=messages().filter(row=>String(row.chat_id)==='789').length;
  await send(approve,123,true);
  assert.equal(replaced,true);
  assert.equal(auth.get('bot-requests:123').length,1);
  assert.equal(auth.has('bot-decisions:123'),false);
  assert.equal(messages().filter(row=>String(row.chat_id)==='789').length,before);
});

test('targeted referral requires another current operator on the same scope and notifies both parties once',async()=>{
 const {send,env,auth,messages}=await fixture();
 await send('/grant dc_audit 789 operator');
 await send('/grant dc_audit 788 viewer');
 await send('/request dc_audit 42 reboot',789);
 const key=(await hooks.mintSession('123',env)).token;
 const [{id}]=auth.get('bot-requests:123');
 const refer=target=>worker.fetch(request('/api/operator-access/update',{action:'refer',target,id,reason:'check'},key),env,context);
 for(const target of ['788','789','777'])assert.equal((await refer(target)).status,409);
 assert.equal(auth.get('bot-requests:123').length,1);
 await send('/grant dc_audit 788 operator');
 const before=messages().length;
 const res=await refer('788');
 assert.equal(res.status,200);
 assert.equal((await res.json()).assignedNotified,true);
 assert.equal(auth.get('bot-decisions:123')[0].assignedTo,'788');
 assert.deepEqual(messages().slice(before).map(x=>String(x.chat_id)).sort(),['788','789']);
 assert.equal((await refer('788')).status,409);
 assert.equal(messages().length,before+2);
});

test('English connected-account screens keep names, links and read-only menu navigation',async()=>{
 for(const command of ['/status','/find madar','/trend dc_audit 42','/backup','/cost','/protect dc_audit 42','/requests','/log','/ops','/health','list_droplets','create_start','billing_menu','settings','manage_dcs']){
   const {send,calls}=await fixture();
   await send('/language en');
   const message=await send(command,123,!command.startsWith('/'));
   assert.ok(message?.text,command);
   const labels=message.reply_markup?.inline_keyboard?.flat().map(b=>b.text)||[];
   assert.doesNotMatch([message.text,...labels].join(' '),/[آ-ی]/,command);
   assert.ok(calls.filter(c=>c.url.includes('api.linode.com')).every(c=>!c.method||c.method==='GET'));
 }
});

test('image catalog ignores malformed numeric IDs while keeping valid public images',async()=>{
 const {linodeCreateImages}=await import('../src/catalog-images.js');
 const result=linodeCreateImages([{id:123},{id:'linode/test',status:'available',label:'Test'}],[]);
 assert.equal(result.length,1);
 assert.equal(result[0].s,'linode/test');
});

test('delegated language changes require a current grant and never install admin menus',async()=>{
 const {send,env,messages,calls}=await fixture();
 await send('/language en',789);
 assert.equal(messages().length,0);
 await send('/grant dc_audit 789 viewer');
 assert.match((await send('/language',789)).text,/\/language en/);
 await send('/language en',789);
 assert.equal(await env.KV.get('bot-language:789'),'en');
 assert.match((await send('/accounts',789)).text,/viewer/i);
 assert.match((await send('/request dc_audit 42 reboot',789)).text,/operator/i);
 await send('/language bad',789);
 await send('/grant dc_audit 789 off');
 const before=messages().length;
 await send('/language fa',789);
 assert.equal(messages().length,before);
 assert.equal(await env.KV.get('bot-language:789'),'en');
 assert.equal(calls.some(c=>c.url.endsWith('setMyCommands')),false);
});

test('operator notices use the requester language independently of the administrator',async()=>{
 for(const action of ['approve','reject','close']){
  for(const english of [true,false]){
   const {send,auth,messages,env}=await fixture();
   await send('/grant dc_audit 789 operator');
   if(english)await env.KV.put('bot-language:789','en');
   else await send('/language en');
   await send('/request dc_audit 42 reboot',789);
   const [{id}]=auth.get('bot-requests:123');
   const start=messages().length;
   const reply=action==='close'?await send('/requests '+id):await send('decision:'+action+':'+id,123,true);
   const notices=messages().slice(start).filter(row=>String(row.chat_id)==='789');
   assert.equal(notices.length,1);
   assert.match(notices[0].text,english?/No operation was run/:/هیچ عملیاتی اجرا نشد/);
   if(english)assert.doesNotMatch(notices[0].text,/[آ-ی]/);
   assert.match(reply.text,english?/هیچ عملیاتی اجرا نشد/:/No operation was run/);
  }
 }
});

test('panel referral selects each recipient locale and preserves the escaped reason',async()=>{
 for(const enId of [788,789]){
  const {send,auth,messages,env}=await fixture();
  for(const user of [788,789])await send('/grant dc_audit '+user+' operator');
  await env.KV.put('bot-language:'+enId,'en');
  await send('/request dc_audit 42 reboot',789);
  const [{id}]=auth.get('bot-requests:123');
  const token=(await hooks.mintSession('123',env)).token;
  const start=messages().length;
  const response=await worker.fetch(request('/api/operator-access/update',{action:'refer',target:'788',id,reason:'سلام <a>'},token),env,context);
  assert.equal(response.status,200);
  const rows=messages().slice(start);
  assert.equal(rows.length,2);
  for(const user of [788,789]){
   const {text}=rows.find(row=>String(row.chat_id)===String(user));
   assert.match(text,user===enId?/No operation was run/:/هیچ عملیاتی اجرا نشد/);
   assert.match(text,/سلام &lt;a&gt;/);
   assert.doesNotMatch(text,/<a>/);
  }
 }
});

test('a missing language store falls back to Persian without repeating the decision',async()=>{
 const {send,env,auth,messages}=await fixture();
 await send('/language en');
 await send('/grant dc_audit 789 operator');
 await send('/language en',789);
 assert.equal(await env.KV.get('bot-language:789'),'en');
 await send('/request dc_audit 42 reboot',789);
 const [{id}]=auth.get('bot-requests:123');
 const get=env.KV.get.bind(env.KV),put=env.KV.put.bind(env.KV);
 env.KV.put=async(key,...args)=>{
   if(key==='bot-language:789')throw new Error('fixture unavailable');
   return put(key,...args);
 };
 assert.match((await send('/language fa',789)).text,/Could not save/);
 assert.equal(await get('bot-language:789'),'en');
 env.KV.get=async(key,...args)=>{
   if(key==='bot-language:789')throw new Error('fixture unavailable');
   return get(key,...args);
 };
 const start=messages().length;
 const reply=await send('decision:reject:'+id,123,true);
 assert.match(reply.text,/Request rejected/);
 await send('decision:reject:'+id,123,true);
 const notices=messages().slice(start).filter(row=>String(row.chat_id)==='789');
 assert.equal(notices.length,1);
 assert.match(notices[0].text,/درخواست رد شد/);
 assert.equal(auth.get('bot-decisions:123').length,1);
});

test('an invalid referral returns the recipient error in the active bot language',async()=>{
 const {createOperatorRequests}=await import('../src/operator-requests.js');
 const id='11223344-1234-1234-1234-112233445566';
 const {decideOperatorRequest}=createOperatorRequests({
   controlCall:async(_env,_u,_k,body)=>body.action==='list'?
     {ok:true,items:[{id,providerId:'dc_example',reviewState:'pending',scope:'s'}]}:
     {ok:false,reason:'invalid-recipient'},
   getProviders:async()=>[{id:'dc_example'}],providerScope:async()=>'s',
   matchesGrantScope:()=>true,mapLimit:async(items,_n,fn)=>Promise.all(items.map(fn))
 });
 for(const lang of ['en','fa']){
   const result=await decideOperatorRequest('123',id,'refer','follow-up',{__botLanguage:lang},'telegram','789');
   assert.equal(result.status,409);
   assert.match(result.message,lang==='en'?/another operator/:/گیرنده/);
 }
});

test('legacy Telegram secrets and stale Linode confirmations never reach a message, provider or watch',async()=>{
  const {send,env,calls,messages}=await fixture();
  const marker='Synthetic'+crypto.randomUUID().replaceAll('-','');
  await env.KV.put('st_123',JSON.stringify({k:'wiz',stage:'pwd',pv:'linode|dc_audit'}));
  await send(marker);
  assert.ok(calls.some(c=>c.url.endsWith('/deleteMessage')));
  assert.equal(await env.KV.get('st_123'),null);
  for(const command of ['ask|dc_audit|password_reset|42','exec|dc_audit|password_reset|42',
    'menu_rebuild|dc_audit|42','exec|dc_audit|rebuild|42|linode/debian12']){
    const sent=await send(command,123,true);
    assert.match(sent.text,/#servers/);
    assert.ok(buttons(sent).includes('live_connect'));
  }
  for(const en of [true,false])for(const render of [hooks.renderSingleIpText,hooks.renderBatchIpText]){
    const result=render({en,baseName:'lab',items:[{name:'lab',id:1}],passPart:marker});
    assert.ok(!result.includes(marker));
  }
  assert.ok(!JSON.stringify(messages()).includes(marker));
  assert.ok(!calls.some(c=>c.url.includes('api.linode.com')));
});

test('Linode Telegram creation confirms the selected SSH fingerprint and rechecks ownership before dispatch',async()=>{
  for(const remove of [true,false]){
    const {send,env,calls,auth,messages}=await fixture();
    const {sshFingerprint}=await import('../src/ssh-public.js');
    const publicKey='ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl';
    const key={id:crypto.randomUUID(),name:'Personal',publicKey,fingerprint:await sshFingerprint(publicKey)};
    auth.set('workspace:123',{keys:[key]});
    await env.KV.put('catalog5_linode_dc_audit',JSON.stringify({regions:[{s:'eu-central',n:'EU'}],
      sizes:[{s:'g6-nanode-1',n:'Nano'}],images:[{s:'linode/debian12',n:'Debian'}]}));
    await send('create_start',123,true);
    await send('lab-node');
    const ask=await send('wi|lab-node|0|0|0',123,true);
    assert.ok(buttons(ask).includes('wssh|'+key.id));
    const count=await send('wssh|'+key.id,123,true);
    const confirm=await send(buttons(count)[0],123,true);
    assert.ok(confirm.text.includes(key.fingerprint));
    const go=buttons(confirm)[0];
    assert.match(go,/^wgo\|/);
    if(remove) auth.set('workspace:123',{keys:[]});
    const oldWizard=await env.KV.get('st_123');
    await send(go,123,true);
    if(!remove){
      assert.match(messages().at(-1).text,/ایجاد شد/);
      // A second click gets its own callback ID, even if KV still has the confirmation.
      await env.KV.put('st_123',oldWizard);
      await send(go,123,true);
    }
    const posts=calls.filter(c=>c.url.includes('api.linode.com')&&c.method==='POST');
    assert.equal(posts.length,remove?0:1);
    if(!remove){
      const body=JSON.parse(posts[0].body);
      assert.deepEqual(body.authorized_keys,[publicKey]);
      assert.equal(Object.hasOwn(body,'root_pass'),false);
    }
    assert.doesNotMatch(JSON.stringify(messages()),/tg-spoiler|wp\|ask/);
  }
});

test('DigitalOcean Telegram creation needs no password and writes no login material to metadata',async()=>{
  const {send,env,calls,messages}=await fixture([{...provider,type:'do'}]);
  await env.KV.put('catalog5_do_dc_audit',JSON.stringify({
    regions:[{s:'fra1',n:'Frankfurt'}],sizes:[{s:'s-1vcpu-1gb',n:'Basic',rg:['fra1']}],
    images:[{s:'ubuntu-24-04-x64',n:'Ubuntu'}]
  }));
  await send('create_start',123,true);
  await send('lab-node');
  const ipv6=await send('wi|lab-node|0|0|0',123,true);
  const count=await send(buttons(ipv6)[0],123,true);
  const confirm=await send(buttons(count)[0],123,true);
  assert.match(confirm.text,/DigitalOcean/);
  assert.match(buttons(confirm)[0],/^wgo\|/);
  await send(buttons(confirm)[0],123,true);
  const posts=calls.filter(c=>new URL(c.url).hostname==='api.digitalocean.com'&&c.method==='POST');
  assert.equal(posts.length,1);
  assert.equal('user_data' in JSON.parse(posts[0].body),false);
  assert.doesNotMatch(JSON.stringify(messages()),/tg-spoiler|wp\|ask|root_pass|chpasswd/);
});
