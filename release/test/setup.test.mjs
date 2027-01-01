import {test} from 'node:test';
import assert from 'node:assert/strict';
import {freshConfig,saveFresh,verifyConfig,verifyLock} from '../scripts/setup.mjs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {MADAR_VERSION} from '../src/version.js';
const lock=JSON.parse(readFileSync(new URL('../package-lock.json',import.meta.url)));
test('guided setup builds a new offline config and never overwrites an installation',()=>{
  const dir=mkdtempSync(join(tmpdir(),'madar-install-'));
  try{
    const config=freshConfig('example-01','b'.repeat(32));
    assert.deepEqual(verifyConfig(config),[]);
    assert.deepEqual(config.triggers.crons,[]);
    assert.equal(config.vars,undefined);
    for(const args of [['../oops','a'.repeat(32)],['abc','private-canary']])assert.throws(()=>freshConfig(...args));
    saveFresh(config,dir);
    assert.throws(()=>saveFresh(freshConfig('example-02','c'.repeat(32)),dir),{code:'EEXIST'});
    assert.deepEqual(JSON.parse(readFileSync(join(dir,'wrangler.deploy.json'),'utf8')),config);
  }finally{rmSync(dir,{recursive:true,force:true});}
});
const example={name:'demo',main:'dist/deploy/worker.mjs',compatibility_date:'2026-10-01',
  kv_namespaces:[{binding:'KV',id:'a'.repeat(32)}],
  durable_objects:{bindings:[{name:'CONTROL_PLANE',class_name:'ControlPlane'}]},
  migrations:[{tag:'v1',new_sqlite_classes:['ControlPlane']}],triggers:{crons:['*/3 * * * *']}};
test('offline preflight accepts the local template only after configuration',()=>{
  assert.deepEqual(verifyConfig(example),[]);
  assert.ok(verifyConfig(JSON.parse(readFileSync(new URL('../wrangler.jsonc',import.meta.url)))).length);
  for(const change of [{name:'__FILL_NAME__'},{main:'other.js'},{kv_namespaces:[]},{migrations:[]},
    {durable_objects:{bindings:[{name:'CONTROL_PLANE',class_name:'ControlPlane',script_name:'remote'}]}},
    {vars:{BOT_TOKEN:'private-canary'}},{vars:{AWS_SCOPE_MIGRATION_PLAN:'private-canary'}},
    {env:{}},{triggers:{crons:['not a valid schedule']}}]){
    const result=verifyConfig({...example,...change});
    assert.ok(result.length);assert(!JSON.stringify(result).includes('private-canary'));
  }
});
test('lock metadata matches app and detects unpinned or non-registry dependencies',()=>{
 assert.equal(lock.version,MADAR_VERSION);assert.equal(lock.packages[''].version,MADAR_VERSION);
 assert.equal(verifyLock(lock),true);
 for(const invalid of [{integrity:''},{resolved:'file:demo'},{resolved:'https://registry.npmjs.org.example.invalid/'}]){
  const copy=structuredClone(lock); Object.assign(copy.packages['node_modules/playwright'],invalid);
  assert.equal(verifyLock(copy),false);
 }
});

test('bundled modules must come from their declared, integrity-checked npm archive',()=>{
 const archive='node_modules/@tailwindcss/oxide-wasm32-wasi';
 const path=archive+'/node_modules/tslib';
 assert.equal(lock.packages[path]?.inBundle,true);
 assert.equal(verifyLock(lock),true);
 for(const tamper of [
   p=>delete p[archive],
   p=>p[archive].integrity='',
   p=>p[archive].resolved='file:local',
   p=>p[archive].bundleDependencies=[],
   p=>delete p[archive].dependencies.tslib,
   p=>p[path].resolved='https://example.invalid/fake.tgz',
   p=>p[path].integrity='',
   p=>p[path].link=true,
   p=>p[path].version='',
   p=>p['node_modules/playwright']={version:'1.0.0',inBundle:true},
 ]){
   const copy=structuredClone(lock);
   tamper(copy.packages);
   assert.equal(verifyLock(copy),false,String(tamper));
 }
});

test('preflight rejects malformed bindings, nested private variables and duplicate control migrations',()=>{
  for(const patch of [
    {vars:{services:[{AWS_ACCESS_KEY_ID:'canary'}]}},{vars:{api_key:'canary'}},
    {kv_namespaces:[null]},{durable_objects:{bindings:{}}},{migrations:[null]},
    {migrations:[{tag:'v1',new_classes:['ControlPlane'],new_sqlite_classes:['ControlPlane']}]},
    {compatibility_date:'2026-02-31'}, {triggers:{crons:['x x x x x']}}
  ]){
    const issues=verifyConfig({...example,...patch});
    assert(issues.length);assert(!JSON.stringify(issues).includes('canary'));
  }
  assert.deepEqual(verifyConfig({...example,vars:{AWS_KEY_NAME:'key-pair',CONFIG:{mode:'demo'}}}),[]);
});

test('one local ControlPlane lifecycle with an explicit storage backend',async()=>{
  const {migrations,...base}=example;
  const {prepare}=await import('../scripts/prepare-deploy.mjs');
  const modern={...base,exports:{ControlPlane:{type:'durable-object',storage:'sqlite'}}};
  assert.deepEqual(verifyConfig(modern),[]);
  assert.deepEqual(prepare(modern,example).exports,modern.exports);
  assert.equal('migrations' in prepare(modern,example),false);
  for(const invalid of [base,{...modern,migrations},{...modern,migrations:[]},{...example,exports:null},
    {...modern,exports:{ControlPlane:{type:'durable-object'}}},
    {...modern,exports:{ControlPlane:{...modern.exports.ControlPlane,deleted:true}}},
    {...modern,exports:{...modern.exports,Other:{type:'durable-object',storage:'sqlite'}}}]){
    assert.ok(verifyConfig(invalid).length);
    assert.throws(()=>prepare(invalid,example));
  }
});

test('English confirmation preserves cost, escaped identifiers and the original callback',async()=>{
 const {createTelegramCreateMenu}=await import('../src/telegram-create-menu.js');
 const {createTelegramAwsMenu}=await import('../src/telegram-aws-menu.js');
 const st={name:'node<',s:0,r:0,i:0,v:'1'};
 const cat={regions:[{n:'Paris',s:'fr'}],sizes:[{n:'Small',s:'s1',p:5,regionPrices:{fr:{monthly:8}}}],images:[{n:'Debian',s:'ami'}]};
 const common={stCount:()=>1,escapeHtml:s=>s.replaceAll('<','&lt;')};
 const menu=createTelegramCreateMenu({...common,stOk:()=>true,wizCb:(...a)=>a.join('|'),sizeFamily:()=> 'shared',familyLabel:()=> 'Shared'});
 const aws=createTelegramAwsMenu({...common,awsFamilyFromType:()=> 'general',AWS_FAMILIES:{},awsPriceText:()=>'$5',awsPriceCaption:()=> 'هزینه'});
 const en=menu.buildConfirmText('do',cat,st,null,true);
 assert.match(en,/node&lt;/);assert.match(en,/\$8/);assert.doesNotMatch(en,/[آ-ی]/);
 assert.match(menu.buildConfirmText('do',cat,st,null),/تایید/);
 assert.equal(menu.confirmButtons(st,'fixture-id',true)[0][0].callback_data,menu.confirmButtons(st,'fixture-id')[0][0].callback_data);
 assert.equal(menu.confirmButtons(st,'fixture-id',true)[0][1].text,'❌ Cancel');
 const text=aws.buildAwsConfirmText(cat,st,{subnetId:'sub',sgIds:['sg'],keyCount:0},null,true);
 assert.match(text,/SSH/);assert.doesNotMatch(text,/[آ-ی]/);
});

test('local cron checks reject impossible numeric fields and empty lists of values',()=>{
  const issues=expr=>verifyConfig({...example,triggers:{crons:[expr]}});
  for (const expr of ['60 * * * *','1 24 * * *','0 1 0 * *','0 1 1 13 *','*/0 * * * *','1,,2 * * * *','0 12 1-32 * *','1/0 * * * *'])
    assert.ok(issues(expr).includes('triggers.crons'),expr);
  for (const expr of ['*/3 * * * *','2,30 0-12/2 1 * MON-FRI','0 12 L * *','0 0 * JAN MON#2'])
    assert.deepEqual(issues(expr),[],expr);
});
test('fresh installs build generated imports before npm test and keep fixtures offline',()=>{
  const {scripts}=JSON.parse(readFileSync(new URL('../package.json',import.meta.url)));
  assert.equal(scripts.pretest,'npm run build');
  assert.ok(scripts.test.includes('block-external-fetch.mjs'));
});
