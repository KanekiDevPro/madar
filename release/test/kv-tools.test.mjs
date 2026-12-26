import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
const run=(script,args,env={})=>new Promise(resolve=>{const p=spawn(process.execPath,['scripts/'+script,...args],{env:{...process.env,...env},stdio:['ignore','pipe','pipe']});let out='';p.stdout.on('data',b=>out+=b);p.stderr.on('data',b=>out+=b);p.on('close',code=>resolve({code,out}))});
test('CLI export is GET-only, paginates, preserves binary/metadata/expiration and import is opt-in',async()=>{
 const dir=await mkdtemp(path.join(tmpdir(),'kv-tools-'));const calls=[];const writes=[];const exp=Math.floor(Date.now()/1000)+3600;
 const server=createServer(async(req,res)=>{calls.push({method:req.method,url:req.url});res.setHeader('Content-Type','application/json');if(req.method==='GET'&&req.url.includes('/keys'))return res.end(JSON.stringify({success:true,result:req.url.includes('cursor=next')?[{name:'unicode/کلید',expiration:exp,metadata:{kind:'binary'}}]:[{name:'empty'}],result_info:{cursor:req.url.includes('cursor=next')?'':'next'}}));if(req.method==='GET'){res.setHeader('Content-Type','application/octet-stream');return res.end(req.url.endsWith('/empty')?Buffer.alloc(0):Buffer.from([0,255,1,128]))}let body='';for await(const b of req)body+=b;writes.push(JSON.parse(body));res.end(JSON.stringify({success:true,result:{successful_key_count:1,unsuccessful_keys:[]}}))});await new Promise(r=>server.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${server.address().port}/client/v4`;const file=path.join(dir,'backup.kv-export.jsonl');const opts=['--account','account','--namespace','namespace','--file',file,'--api-base',base];const env={CF_KV_API_TOKEN:'fixture-not-real'};
 try{
  const r=await run('kv-export.mjs',opts,env);assert.equal(r.code,0,r.out);assert.ok(calls.every(c=>c.method==='GET'));assert.equal(calls.filter(c=>c.url.includes('/keys')).length,2);
  const lines=(await readFile(file,'utf8')).trim().split('\n').map(JSON.parse);assert.equal(lines[0].format,'managedatacenter-kv-v1');assert.equal(lines.at(-1).count,2);assert.equal(lines[2].expiration,exp);assert.deepEqual(lines[2].metadata,{kind:'binary'});assert.deepEqual(Buffer.from(lines[2].value,'base64'),Buffer.from([0,255,1,128]));
  assert.notEqual((await run('kv-export.mjs',opts,env)).code,0,'never overwrite existing backup');
  const n=calls.length;const dry=await run('kv-import.mjs',opts,env);assert.equal(dry.code,0,dry.out);assert.equal(calls.length,n,'dry run makes no API requests');
  assert.notEqual((await run('kv-import.mjs',[...opts,'--apply'],env)).code,0);assert.equal(calls.length,n);
  const imported=await run('kv-import.mjs',[...opts,'--apply','--confirm','namespace'],env);assert.equal(imported.code,0,imported.out);assert.equal(writes.length,2);assert.equal(writes[1][0].base64,true);assert.equal(writes[1][0].expiration,exp);assert.deepEqual(writes[1][0].metadata,{kind:'binary'});
  await writeFile(file,lines.slice(0,-1).map(JSON.stringify).join('\n')+'\n');const bad=await run('kv-import.mjs',[...opts,'--apply','--confirm','namespace'],env);assert.notEqual(bad.code,0);assert.equal(writes.length,2,'no partial import of incomplete file');
 }finally{await new Promise(r=>server.close(r));await rm(dir,{recursive:true,force:true})}
});
test('CLI export fails on value fetch error and never leaves a complete-looking file',async()=>{
 const dir=await mkdtemp(path.join(tmpdir(),'kv-fail-'));const file=path.join(dir,'bad.kv-export.jsonl');const methods=[];const server=createServer((req,res)=>{methods.push(req.method);if(req.url.includes('/keys'))res.end(JSON.stringify({success:true,result:[{name:'gone'}],result_info:{cursor:''}}));else {res.statusCode=404;res.end('gone')}});await new Promise(r=>server.listen(0,'127.0.0.1',r));try{const r=await run('kv-export.mjs',['--account','a','--namespace','n','--file',file,'--api-base',`http://127.0.0.1:${server.address().port}`],{CF_KV_API_TOKEN:'fixture'});assert.notEqual(r.code,0);assert.match(r.out,/HTTP 404/);assert.equal(methods.length,2);await assert.rejects(readFile(file));assert.ok(methods.every(m=>m==='GET'))}finally{await new Promise(r=>server.close(r));await rm(dir,{recursive:true,force:true})}
});
