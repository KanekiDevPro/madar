import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import path from 'node:path';
const fixture=()=>({name:'existing-worker',compatibility_date:'2025-01-01',kv_namespaces:[{binding:'KV',id:'a'.repeat(32)},{binding:'OTHER',id:'b'.repeat(32)}],vars:{APP_ORIGIN:'https://existing.invalid'},triggers:{crons:['*/5 * * * *']},durable_objects:{bindings:[{name:'OTHER_DO',class_name:'Old',script_name:'existing-helper'}]},migrations:[{tag:'old-v1',new_classes:['Old']}],routes:[{pattern:'existing.invalid/*',zone_name:'existing.invalid'}]});
const template=async()=>JSON.parse(await fs.readFile('wrangler.jsonc','utf8'));
const filled=async()=>{const t=await template();t.name='existing-worker';t.kv_namespaces[0].id='a'.repeat(32);t.triggers.crons=['*/5 * * * *'];t.migrations[0].tag='next-v2';return t};
test('template requires exactly four explicit user values, none guessed',async()=>{
 const text=await fs.readFile('wrangler.jsonc','utf8');const slots=[...text.matchAll(/__FILL_[A-Z_]+__/g)].map(m=>m[0]);assert.deepEqual(slots.sort(),['__FILL_CRON__','__FILL_KV_ID__','__FILL_NAME__','__FILL_NEXT_MIGRATION_TAG__'].sort());
});
test('new class appends migration while preserving bindings vars cron routes and history',async()=>{
 const {prepare}=await import('../scripts/prepare-deploy.mjs');const base=fixture(),original=structuredClone(base);const t=await filled();const out=prepare(base,t);
 assert.deepEqual(base,original);assert.deepEqual(out.migrations,[...base.migrations,{tag:'next-v2',new_sqlite_classes:['ControlPlane']}]);assert.deepEqual(out.vars,base.vars);assert.deepEqual(out.routes,base.routes);assert.deepEqual(out.kv_namespaces,base.kv_namespaces);assert.equal(out.durable_objects.bindings.length,2);assert.equal(out.main,'dist/deploy/worker.mjs');
});
for(const kind of ['new_sqlite_classes','new_classes'])test(`existing ${kind} ControlPlane is never recreated or converted`,async()=>{
 const {prepare}=await import('../scripts/prepare-deploy.mjs');const b=fixture();b.durable_objects.bindings.push({name:'CONTROL_PLANE',class_name:'ControlPlane'});b.migrations.push({tag:'existing-cp',[kind]:['ControlPlane']});const out=prepare(b,await filled());assert.deepEqual(out.migrations,b.migrations);
});
test('prepare CLI writes private local configuration once without overwriting',async()=>{
 const dir=await fs.mkdtemp(path.join(tmpdir(),'deploy-config-'));
 try{await fs.writeFile(path.join(dir,'wrangler.jsonc'),JSON.stringify(await filled()));await fs.writeFile(path.join(dir,'existing.json'),JSON.stringify(fixture()));
 const cmd=[path.resolve('scripts/prepare-deploy.mjs'),'existing.json'];const r=spawnSync(process.execPath,cmd,{cwd:dir,encoding:'utf8'});assert.equal(r.status,0,r.stderr);assert.deepEqual(JSON.parse(await fs.readFile(path.join(dir,'wrangler.deploy.json'),'utf8')), (await import('../scripts/prepare-deploy.mjs')).prepare(fixture(),await filled()));assert.notEqual(spawnSync(process.execPath,cmd,{cwd:dir}).status,0);
 }finally{await fs.rm(dir,{recursive:true,force:true})}
});
test('reject placeholders, reused migration tags, wrong target, external class and unknown lifecycle',async()=>{
 const {prepare}=await import('../scripts/prepare-deploy.mjs');const b=fixture();assert.throws(()=>prepare(b,JSON.parse('{"name":"__FILL_NAME__"}')));
 const t=await filled();t.migrations[0].tag='old-v1';assert.throws(()=>prepare(b,t),/tag/);t.migrations[0].tag='next-v2';t.name='wrong';assert.throws(()=>prepare(b,t),/name/);t.name=b.name;
 b.durable_objects.bindings.push({name:'CONTROL_PLANE',class_name:'ControlPlane',script_name:'foreign'});assert.throws(()=>prepare(b,t),/external/);delete b.durable_objects.bindings[1].script_name;assert.throws(()=>prepare(b,t),/history/);
 b.exports={ControlPlane:{storage:'sqlite'}};assert.throws(()=>prepare(b,t),/exports/);
 delete b.exports;b.durable_objects.bindings.pop();delete b.durable_objects.bindings[0].script_name;assert.throws(()=>prepare(b,t),/unexported/);
});
