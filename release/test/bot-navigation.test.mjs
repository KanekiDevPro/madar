import {createTelegramActionMenu} from '../src/telegram-action-menu.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/worker.js';
import { environment, mockNetwork, provider, request, context } from './helpers.mjs';

function fixture({denyDelete=false, operator=false, offline=false}={}) {
  const env = environment();
  let seq = 17300;
  const calls = mockNetwork(url => offline&&String(url).endsWith('/linode/instances/42')
    ?Response.json({id:42,status:'offline'})
    :operator && String(url).startsWith('https://api.linode.com/')
    ? Response.json({id:42,label:'test-server',status:'running'})
    : denyDelete&&String(url).endsWith('/deleteMessage')
    ?Response.json({ok:false,description:'private-fixture'},{status:403})
    :Response.json({ok:true, result:{message_id:seq}}));
  const payloads = method => calls.filter(c=>c.url.endsWith('/'+method)).map(c=>JSON.parse(c.body));
  async function send(text,{user=123,type='private',button=false,chat=user}={}) {
    const id=++seq, from={id:user}, message={message_id:id,from,chat:{id:chat,type}};
    const body=button ? {callback_query:{from,id:'nav-'+id,message,data:text}} : {message:{...message,text}};
    const pending=[], start=calls.length;
    const response=await worker.fetch(new Request('https://audit.invalid/',{
      method:'POST',headers:{'content-type':'application/json','X-Telegram-Bot-Api-Secret-Token':'fixture-secret'},
      body:JSON.stringify({update_id:id,...body})
    }),env,{waitUntil:p=>pending.push(p)});
    assert.equal(response.status,200);
    for (const task of pending) await task;
    const outgoing=calls.slice(start).filter(c=>/\/(sendMessage|editMessageText)$/.test(c.url));
    return outgoing.length ? JSON.parse(outgoing.at(-1).body) : null;
  }
  return {env,send,calls,payloads};
}
const actions = message => message.reply_markup.inline_keyboard.flat().map(button=>button.callback_data);

test('English bot handles stale controls, unavailable AWS and invalid account without changing navigation',async()=>{
  const {send}=fixture();
  await send('/language en');
  for(const key of ['aws_health','inf|aaaaaaaaaaaa.bbbbbbbbbbbb','aws_rotate_pick']){
    const result=await send(key,{button:true});
    assert.ok(result?.text,key);
    assert.doesNotMatch(result.text,/[آ-ی]/,key);
    for(const b of result.reply_markup?.inline_keyboard.flat()||[])assert.doesNotMatch(b.text,/[آ-ی]/);
  }
});

test('account setup and old buttons direct admins to the panel, never to chat',async()=>{
  for(const lang of ['fa','en']){
    const {send,calls}=fixture();
    await send('/language '+lang);
    for(const key of ['/start','/help setup','add_dc_menu','add_dc_do','add_dc_linode','add_dc_aws','aws_add_all']){
      const msg=await send(key,{button:!key.startsWith('/')});
      assert.match(msg.text,lang==='fa'?/نفرستید/:/never send|do not send/i);
      if(key!=='/start')assert.ok(actions(msg).includes('connect_accounts'));
    }
    assert(calls.every(c=>new URL(c.url).hostname==='api.telegram.org'));
  }
});

test('first account guidance, inactive account and unavailable storage remain distinct', async()=>{
  const {env,send}=fixture();
  const first=await send('/start');
  assert.match(first.text,/مدار/);
  assert.deepEqual(actions(first),['connect_accounts','settings']);
  assert.ok(!actions(first).includes('create_start'));
  await env.KV.put('providers_123',JSON.stringify([provider]));
  const inactive=await send('/start');
  assert.ok(actions(inactive).includes('settings'));
  for(const cmd of ['/accounts','/start accounts'])assert.ok(actions(await send(cmd)).includes('switch_dc_'+provider.id));
  assert.equal(await env.KV.get('active_provider_123'),null);
  await env.KV.put('active_provider_123',provider.id);
  const active=await send('/start');
  assert.match(active.text,/Audit/);
  for(const key of ['list_droplets','create_start','all_status','billing_menu','live_connect','settings']) {
    assert.ok(actions(active).includes(key),key);
  }
  await env.KV.put('providers_123','invalid');
  const unavailable=await send('/start');
  assert.match(unavailable.text,/دسترس نیست/);
  assert.ok(actions(unavailable).includes('diagnostics'));
  for(const menu of [first,inactive,active,unavailable]){
    assert.ok(actions(menu).includes('settings'));
    for(const key of ['manage_dcs','language','help:index','help:setup'])assert.ok(!actions(menu).includes(key));
  }
  const settings=await send('settings',{button:true});
  for(const key of ['manage_dcs','language','help:index','main_menu'])assert.ok(actions(settings).includes(key));
});

test('language persists per private admin chat and updates command labels, help links and account menus', async()=>{
  const {env,send,payloads}=fixture();
  env.PANEL_URL='https://panel.invalid/?secret=discard#old';
  const state=JSON.stringify({k:'wiz',stage:'name'});
  await env.KV.put('st_123',state);
  const chooser=await send('/language');
  assert.ok(actions(chooser).includes('language:en'));
  assert.match((await send('language:en',{button:true})).text,/English/);
  const registered=payloads('setMyCommands').at(-1);
  assert.deepEqual(registered.scope,{type:'chat',chat_id:123});
  for(const command of ['start','help','diagnostics','about','language']) {
    assert.match(registered.commands.find(c=>c.command===command).description,/^[A-Za-z]/);
  }
  const guide=await send('/help@MadarBot servers');
  assert.match(guide.text,/\/find 192\.0\.2\.42/);
  assert.match(guide.text,/https:\/\/panel.invalid\/#servers/);
  assert.doesNotMatch(guide.text,/discard|old/);
  assert.match((await send('/about')).text,/Madar/);
  assert.equal(await env.KV.get('st_123'),state);
  assert.match((await send('/start')).text,/first cloud account/i);
  assert.match((await send('add_dc_menu',{button:true})).text,/Add (a cloud )?account/i);
  assert.match((await send('/start',{user:456})).text,/مدار/);
  await send('/language unsupported');
  assert.match((await send('/start')).text,/Madar/);
  await send('/language fa');
  assert.match((await send('/help')).text,/راهنمای فرمان‌ها/);
});

test('diagnostics use a fixed summary without provider access, raw identifiers, URLs or errors',async()=>{
  const {env,send,calls}=fixture();
  await send('/language en');
  await env.KV.put('st_123','sensitive-state');
  await env.KV.put('providers_123',JSON.stringify([{...provider,name:'private-account',token:'private-token'}]));
  env.PANEL_URL='https://secret.invalid/hidden?token=private';
  const report=await send('/diagnostics');
  assert.match(report.text,/Diagnostics/i);
  assert.match(report.text,/KV/);
  assert.doesNotMatch(report.text,/123|sensitive|private-account|private-token|secret.invalid|https?:|fixture|local-test|dc_audit|href|admin/i);
  assert.equal(await env.KV.get('st_123'),'sensitive-state');
  assert.ok(calls.every(c=>c.url.startsWith('https://api.telegram.org/') && !c.url.endsWith('/getWebhookInfo')));
  assert.equal(await send('/diagnostics',{type:'group'}),null);
  assert.equal(await send('/about',{user:999}),null);
  assert.equal(await send('language:en',{button:true,type:'group',user:456}),null);
  assert.match((await send('/start',{user:456})).text,/مدار/);
});

test('receipt and history distinguish accepted requests from verified completion',async()=>{
  const {env,send}=fixture({offline:true});
  await env.KV.put('providers_123',JSON.stringify([provider]));
  const scope=(await import('node:crypto')).createHash('sha256').update('fixture-account').digest('hex');
  const {data}=env.CONTROL_PLANE.get('v2:linode:'+scope);
  const row={id:'local-101',providerId:provider.id,userId:'123',action:'shutdown',serverId:'42',state:'accepted',ts:new Date().toISOString()};
  data.set('operation:'+row.id,row);
  const receipt='/receipt '+provider.id+' '+row.id;
  await send('/language en');
  assert.match((await send('/ops')).text,/Accepted/);
  for(const command of [receipt,'/ops'])assert.match((await send(command)).text,/Completion verified after review/);
  await send('/language fa');
  assert.match((await send(receipt)).text,/تکمیل پس از استعلام تأیید شد/);
});

test('private health and operations guidance respect the selected language',async()=>{
  const {send}=fixture();
  await send('/language en');
  const health=await send('/health');
  assert.match(health.text,/Madar health/);
  assert.match(health.text,/Scheduler/);
  assert.match(health.text,/No cloud accounts configured/);
  assert.match((await send('/ops')).text,/Recent Madar receipts/);
  assert.match((await send('/receipt invalid')).text,/Usage/);
  await send('/language fa');
  assert.match((await send('/health')).text,/سلامت ربات مدار/);
});

import {botCommands} from '../src/bot-i18n.js';

test('all registered commands respond in English for an empty private demo account', async()=>{
 for(const {command} of botCommands({})){
  const {send,calls}=fixture();
  await send('/language en');
  const message=await send('/'+command);
  assert.ok(message?.text,command);
  const labels=message.reply_markup?.inline_keyboard?.flat().map(b=>b.text)||[];
  assert.doesNotMatch([message.text,...labels].join(' ').replaceAll('فارسی',''),/[آ-ی]/,command);
  assert.ok(calls.every(c=>c.url.startsWith('https://api.telegram.org/')),command);
 }
});

test('custom login codes are removed without being repeated, random codes remain selectable',async()=>{
 for(const language of ['fa','en']){
  const {send,payloads}=fixture();
  await send('/language '+language);
  const custom=await send('/password test<9&>');
  assert.doesNotMatch(custom.text,/test|&lt;9/);
    assert.match(custom.text,/\/password/);
    assert.equal((await send('/password 123456')).text.includes('123456'),false);
  await send('/ramz@fixture x');
  const deleted=payloads('deleteMessage');
  assert.deepEqual(deleted.map(item=>item.message_id),[17302,17303,17304]);
  const generated=await send('/password');
    assert.match(generated.text,/<code>[A-Z2-9]{10}<\/code>/);
  assert.equal(payloads('deleteMessage').length,3);
 }
});

test('first-account menu returns through accounts and settings without provider calls',async()=>{
 for(const language of ['fa','en']){
  const {send,calls}=fixture();
  await send('/language '+language);
  let menu=await send('/start');
  for(const button of ['settings','manage_dcs','add_dc_menu','manage_dcs','settings','main_menu']){
   assert.ok(actions(menu).includes(button),button);
   menu=await send(button,{button:true});
   assert.ok(menu?.text,button);
   const buttons=actions(menu).filter(Boolean);
   assert.ok(buttons.every(data=>Buffer.byteLength(data)<=64));
   assert.equal(new Set(buttons).size,buttons.length);
  }
  assert.deepEqual(actions(menu),['connect_accounts','settings']);
  assert.ok(calls.every(c=>c.url.startsWith('https://api.telegram.org/')));
 }
});

test('a failed command cleanup warns without logging the Telegram response',async()=>{
 const {send,payloads}=fixture({denyDelete:true});
 const messages=[],original=console.error;
 console.error=(...args)=>messages.push(args.join(' '));
 try{await send('/ramz fixture9');}finally{console.error=original;}
 assert.match(payloads('sendMessage')[0].text,/حذف خودکار/);
 assert.doesNotMatch(JSON.stringify([messages,payloads('sendMessage')]),/private-fixture|fixture9/);
});

test('bilingual help round trips, version, warning errors and cancellation',async()=>{
  const {env,send}=fixture();
  const tap=key=>send(key,{button:true});
  for(const lang of ['fa','en']){
    await tap('language:'+lang);
    const menu=await send('/help');
    const topics=actions(menu).filter(k=>k?.startsWith('help:')&&k!=='help:index');
    assert.ok(topics.length>=4);
    for(const k of topics){
      const section=await tap(k);
      assert.ok(section.text.length<4096);
      for(const btn of section.reply_markup.inline_keyboard.flat()){
        assert.ok([...btn.text].length<=64);
        assert.ok(Buffer.byteLength(btn.callback_data||'')<=64);
      }
      assert.ok(actions(section).includes('help:index'));
      assert.equal((await tap('help:index')).text,menu.text);
    }
    assert.ok((await send('/about')).text.includes((await import('../src/version.js')).MADAR_VERSION));
    await env.KV.put('st_123',JSON.stringify({k:'add_dc',type:'do'}));
    await send('/cancel');
    assert.equal(await env.KV.get('st_123'),null);
  }
  for(const cmd of ['/ack 999','/ack missing x y','/code']){
    assert.doesNotMatch((await send(cmd)).text,/[\u0600-\u06FF]/);
  }
});

test('private AWS input and expired callbacks keep guidance localized without echoing input',async()=>{
  const {env,send,calls}=fixture({denyDelete:true});
  await send('language:en',{button:true});
  await env.KV.put('st_123',JSON.stringify({k:'aws_keys',stage:'id',region:'us-east-1'}));
  for(const value of ['invalid-fixture-id','AKIAIOSFODNN7EXAMPLE','bad-fixture-secret']){
    await env.KV.put('st_123',JSON.stringify({k:'aws_keys',stage:'secret',region:'us-east-1'}));
    const msg=await send(value);
    assert.ok(/delete/i.test(msg.text),msg.text.slice(0,15));
    assert(!JSON.stringify(msg).includes(value));
    assert.doesNotMatch(JSON.stringify(msg),/[\u0600-\u06ff]/);
  }
  assert.equal(await env.KV.get('st_123'),null);
  await env.KV.put('st_123',JSON.stringify({k:'wiz',stage:'pwd',pv:'changed'}));
  const interrupted=await send('not-a-real-password');
  assert.match(interrupted.text,/delete your message manually/i);
  assert(!interrupted.text.includes('not-a-real-password'));
  const id=crypto.randomUUID();
  await env.KV.put('bot-find:123:'+id,JSON.stringify({rawTerm:'private-invalid',expires:Date.now()-1}));
  for(const key of [id,crypto.randomUUID(),'bad']){
    const res=await send('find:'+key+':2',{button:true});
    assert.match(res.text,/Search expired/);
    assert(!res.text.includes('private-invalid'));
  }
  assert(calls.every(c=>new URL(c.url).hostname==='api.telegram.org'));
});

test('localized snapshot controls preserve provider and immutable snapshot references',async()=>{
  const {createTelegramSnapshotMenu}=await import('../src/telegram-snapshot-menu.js');
  let response;
  const menu=createTelegramSnapshotMenu({SNAP_PAGE_SIZE:1,escapeHtml:v=>v,truncate:v=>v,
    cbTag:async(_u,action,pid,id,ref)=>[action,pid,id,ref].join('|'),cbInfo:async()=>'info',
    cbAsk:async()=> 'ask',editTelegramMessage:async(_chat,_id,text,_env,kb)=>{response={text,kb};}});
  for(const [type,action,state] of [['linode','snaprst','successful'],['do','snapuse','available'],['aws','snapvol','available']]){
    const stored={items:[{name:'Test',id:'10',state},{name:'Other',id:'11',state}],restorable:type==='linode'};
    const render=lang=>menu.renderSnapListPage(1,1,{type,id:'dc_test'},'42',stored,0,{__botLanguage:lang}).then(()=>response);
    const en=await render('en'),fa=await render('fa');
    const callbacks=v=>v.kb.flat().map(x=>x.callback_data);
    assert.deepEqual(callbacks(en),callbacks(fa));
    assert(callbacks(en).includes(action+'|dc_test|42|ref:10'));
    assert.doesNotMatch(JSON.stringify(en),/[آ-ی]/);
    assert.match(fa.text,/اسنپ/);
  }
});

test('token setup links point to settings and never establish a chat prompt',async()=>{
  for(const lang of ['fa','en']){
    const {env,send,calls}=fixture();
    await send('language:'+lang,{button:true});
    const prompt=await send('add_dc_do',{button:true});
    assert.match(prompt.text,lang==='fa'?/تنظیمات/:/Settings/);
    await env.KV.delete('st_123');
    assert.equal(await send('expired-fixture-only'),null);
    const all=await send('aws_add_all',{button:true});
    assert.match(all.text,lang==='fa'?/تنظیمات/:/Settings/);
    assert(!calls.some(c=>String(c.body).includes('expired-fixture-only')));
    assert(calls.every(c=>new URL(c.url).hostname==='api.telegram.org'));
  }
});

test('legacy credential prompts are retired, including failed Telegram cleanup',async()=>{
  const {env,send,calls}=fixture({denyDelete:true});
  await send('language:en',{button:true});
  for(const type of ['do','linode','aws']){
    const prompt=await send('add_dc_'+type,{button:true});
    assert.match(prompt.text,/Settings/);
    assert.equal(await env.KV.get('st_123'),null);
    await env.KV.put('st_123',JSON.stringify({k:'add_dc',type}));
    const result=await send('fake-99');
    assert.match(result.text,/delete your message/i);
    assert(!result.text.includes('fake-99'));
    assert.equal(await env.KV.get('st_123'),null);
  }
  assert(calls.every(c=>new URL(c.url).hostname==='api.telegram.org'));
});

test('English operator review keeps the correct actions after access revocation', async()=>{
  const {env,send,calls}=fixture({operator:true});
  await env.KV.put('providers_123',JSON.stringify([provider]));
  await send('/language en');
  assert.match((await send('/requests missing')).text,/requestId/);
  assert.match((await send('/grant dc_audit 789 operator')).text,/operator/i);
  await send('/request dc_audit 42 reboot',{user:789});
  const pending=await send('/requests');
  assert.match(pending.text,/Pending review/);
  assert.doesNotMatch(pending.text,/[آ-ی]/);
  const id=pending.text.match(/<code>([a-f0-9-]{36})<\/code>/)[1];
  assert.deepEqual(actions(pending),['decision:approve:'+id,'decision:reject:'+id]);
  assert.deepEqual(pending.reply_markup.inline_keyboard.flat().map(b=>b.text),['Approve 1','Reject 1']);
  await send('/grant dc_audit 789 off');
  const stale=await send('/requests');
  assert.match(stale.text,/access changed or revoked/);
  assert.deepEqual(actions(stale),['decision:reject:'+id]);
  assert.match((await send('decision:approve:'+id,{button:true})).text,/cannot be verified/);
  assert.match((await send('/requests '+id)).text,/removed from the review queue/);
  assert.match((await send('/requests')).text,/No requests/);
  assert.ok(calls.every(c=>c.url.startsWith('https://api.telegram.org/')||(c.url.startsWith('https://api.linode.com/')&&c.method==='GET')));
});

test('confirmation and permanent deletion retain the same target and warnings in both languages',async()=>{
  const results=[];
  const menu=createTelegramActionMenu({
    ACTION_NAMES:{snapshot:'اسنپ‌شات'},isValidCbProviderId:()=>true, escapeHtml:String,
    editTelegramMessage:async(_,__,text,env,buttons)=>results.push({text,buttons}),
    cbExec:async(user,p,action,id)=>[user,p,action,id].join('|'),cbInfo:async(user,p,id)=>[user,p,id].join('|'),
    getBasicDetails:async()=>({name:'demo'}),setState:async()=>true,pvKey:()=> 'dc_example'
  });
  for(const lang of ['fa','en']){
    const env={__botLanguage:lang};
    await menu.showConfirmAction(1,2,'snapshot','42','',null,env,'dc_example','7');
    await menu.startDestroyConfirm(1,2,'7',{id:'dc_example'},'42',env);
  }
  assert.match(results[0].text,/اسنپ‌شات/);
  assert.match(results[1].text,/قابل بازگشت نیست/);
  assert.match(results[2].text,/Take a snapshot/);
  assert.match(results[3].text,/cannot be undone[\s\S]*exact server name/);
  for(let i=0;i<2;i++){
    assert.deepEqual(results[i].buttons.flat().map(b=>b.callback_data),results[i+2].buttons.flat().map(b=>b.callback_data));
    assert.doesNotMatch(results[i+2].text,/[\u0600-\u06ff]/);
  }
  assert.match(results[0].buttons[0][0].text,/اسنپ‌شات/);
  assert.match(results[2].buttons[0][0].text,/Take a snapshot/);
  assert.match(results[0].text,/هزینه/);
  assert.match(results[2].text,/charge/i);
  assert.equal(results[2].buttons[0][0].callback_data,'7|dc_example|snapshot|42');
});

test('sensitive confirmations explain downtime, loss and charges before consent',async()=>{
  let text;
  const menu=createTelegramActionMenu({
    ACTION_NAMES:{},isValidCbProviderId:()=>true,escapeHtml:String,
    editTelegramMessage:async(_,__,message)=>{text=message;},cbExec:async()=> 'fixture',cbInfo:async()=> 'back'
  });
  for(const [action,fa,en] of [['reboot',/در دسترس/,/unavailable/],['shutdown',/هزینه/,/charges/],
    ['disable_backups',/برای همیشه/,/permanently/],['enable_backups',/هزینه/,/charges/]]){
    for(const lang of ['fa','en']){
      await menu.showConfirmAction(1,2,action,'42','',null,{__botLanguage:lang},'dc_demo','7');
      assert.match(text,lang==='en'?en:fa);
    }
  }
});

test('creation receipts retain regional pricing and English through IP allocation and timeout',async()=>{
  const {creationPrice}=await import('../src/telegram-create-menu.js');
  const {__testHooks:{renderSingleIpText,renderBatchIpText}}=await import('../src/worker.js');
  const size={p:12,regionPrices:{fra1:{monthly:'14'},demo:{monthly:0}}};
  assert.equal(creationPrice(size,'fra1'),14);
  assert.equal(creationPrice(size,'demo'),0);
  assert.equal(creationPrice(size,'nyc1'),12);
  for(const timedOut of [true,false]){
    const item={en:true,baseName:'lab',serverId:'42',timedOut,items:[{name:'node',id:42}]};
    for(const format of [renderSingleIpText,renderBatchIpText]){
      const text=format(item);
      assert.match(text,timedOut?/timed out/:/Waiting/);
      assert.doesNotMatch(text,/[\u0600-\u06ff]/);
      assert.match(format({...item,en:false}),/ایجاد شد/);
    }
  }
});

test('panel access requires a matching private chat and a clean HTTPS address; token stays in the fragment',async()=>{
  const {env,send,calls}=fixture();
  env.PANEL_URL='https://panel.invalid';
  for(const options of [{type:'group'},{type:null},{chat:456}]){
    assert.equal(await send('live_connect',{button:true,...options}),null);
    assert.equal(await send('connect_accounts',{button:true,...options}),null);
    assert.equal(await send('/password',options),null);
  }
  for(const address of ['http://panel.invalid','https://fixture@panel.invalid','https://panel.invalid/?x=1','https://panel.invalid/#fragment']){
    env.PANEL_URL=address;
    await send('live_connect',{button:true});
  }
  assert.equal([...env.KV.data.keys()].filter(k=>k.startsWith('liveboot_')).length,0);
  env.PANEL_URL='https://panel.invalid/';
  const message=await send('live_connect',{button:true});
  const link=new URL(message.reply_markup.inline_keyboard[0][0].url);
  assert.equal(link.origin,'https://panel.invalid');
  assert.equal(link.search,'');
  assert.match(link.hash,/^#bootstrap=[\w-]+\.[\w-]+$/);
  const connect=await send('connect_accounts',{button:true});
  const panel=new URL(connect.reply_markup.inline_keyboard[0][0].url);
  assert.equal(panel.origin,'https://panel.invalid');
  assert.equal(panel.search,'');
  assert.match(panel.hash,/^#bootstrap=[\w-]+\.[\w-]+&accounts$/);
  assert.ok(calls.every(c=>c.redirect==='manual'));
});

test('consuming a generated code deletes its bot reply and resets the bootstrap attempt counter', async()=>{
  const {send,env,payloads}=fixture();
  const exchange=password=>worker.fetch(request('/api/bootstrap',{password},'',{'CF-Connecting-IP':'192.0.2.44'}),env,context);
  const reply=await send('/password');
  const code=reply.text.match(/<code>([A-Z2-9]{10})<\/code>/)[1];
  for(let i=0;i<14;i++)assert.equal((await exchange('invalid-code')).status,401);
  assert.equal((await exchange(code)).status,200);
  assert.ok(payloads('deleteMessage').some(m=>Number(m.chat_id)===123 && m.message_id===17301));
  assert.equal((await exchange(code)).status,401);
  for(let i=0;i<14;i++)assert.equal((await exchange('invalid-code')).status,401);
  assert.equal((await exchange('invalid-code')).status,429);
});
