import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import worker,{__testHooks as h} from '../src/worker.js';
import {environment,context,request} from './helpers.mjs';

const status = e => worker.fetch(request('/api/backup/status?scope=shared'),e,context)
  .then(r=>r.json()).then(r=>r.scopes[0]);

test('the optional archive receives the same verified snapshot as KV',async()=>{
  const e=environment();
  const archive=new Map();
  e.BACKUP_ARCHIVE={put:async (key,value,options)=>{
    assert.equal(options.sha256,createHash('sha256').update(value).digest('hex'));
    archive.set(key,value);
    return {key};
  }};
  await h.runScheduledBackup(e);
  const [key]=(await e.KV.list({prefix:'scheduled-backup:auth-v2:'})).keys;
  assert.ok(key);
  assert.equal(archive.size,1);
  const [[object,body]]=[...archive];
  assert.match(object,/^madar\/control-plane\/auth-v2\/.+\.json$/);
  assert.equal(body,await e.KV.get(key.name));
  const result=await status(e);
  assert.equal(result.archiveStatus,'copied');
  assert.equal(result.status,'current');
});

test('the archive lifecycle policy only expires unfinished uploads under the backup prefix',async()=>{
  const {rules}=JSON.parse(await readFile(new URL('../scripts/r2-backup-lifecycle.json',import.meta.url),'utf8'));
  assert.equal(rules.length,1);
  assert.deepEqual(rules[0].conditions,{prefix:'madar/control-plane/'});
  assert.equal(rules[0].enabled,true);
  assert.deepEqual(rules[0].abortMultipartUploadsTransition.condition,{type:'Age',maxAge:7*86400});
  assert.equal(rules[0].deleteObjectsTransition,undefined);
});

test('an archive outage preserves the KV backup and retries only the original stored snapshot',async t=>{
  t.mock.timers.enable({apis:['Date']});
  const e=environment();
  e.SCHEDULED_BACKUP_MIN_INTERVAL_MS=String(2*60*60*1000);
  const attempts=[];
  e.BACKUP_ARCHIVE={put:async (key,value)=>{
    attempts.push({key,value});
    if(attempts.length===1)throw new Error('fixture archive outage');
    return {key};
  }};
  await h.runScheduledBackup(e);
  const first=await status(e);
  assert.equal(first.status,'current');
  assert.equal(first.archiveStatus,'failed');
  t.mock.timers.tick(60*60*1000-1);
  await h.runScheduledBackup(e);
  assert.equal(attempts.length,1);
  t.mock.timers.tick(1);
  await h.runScheduledBackup(e);
  assert.equal(attempts.length,2);
  assert.deepEqual(attempts[0],attempts[1]);
  const next=await status(e);
  assert.equal(next.lastBackupAt,first.lastBackupAt);
  assert.equal(next.archiveStatus,'copied');
});
