import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {tmpdir} from 'node:os';
import path from 'node:path';
test('import skips absolute expired entries and fails on unsuccessful bulk keys without retry',async()=>{
 const dir=await mkdtemp(path.join(tmpdir(),'kv-expiry-'));const file=path.join(dir,'test.kv-export.jsonl');let calls=0;
 const server=createServer((req,res)=>{calls++;res.setHeader('Content-Type','application/json');res.end(JSON.stringify({success:true,result:{successful_key_count:0,unsuccessful_keys:['live']}}))});await new Promise(r=>server.listen(0,'127.0.0.1',r));
 try{
  const records=[{type:'key',key:'expired',base64:true,value:'',expiration:1},{type:'key',key:'live',base64:true,value:'eA=='}].map(r=>JSON.stringify(r)+'\n').join('');
  await writeFile(file,JSON.stringify({format:'managedatacenter-kv-v1',namespace:'n',account:'a'})+'\n'+records+JSON.stringify({type:'end',count:2,sha256:createHash('sha256').update(records).digest('hex')})+'\n');
  const result=await new Promise(resolve=>{const p=spawn(process.execPath,['scripts/kv-import.mjs','--account','a','--namespace','n','--file',file,'--api-base',`http://127.0.0.1:${server.address().port}`,'--apply','--confirm','n'],{env:{...process.env,CF_KV_API_TOKEN:'fixture'},stdio:['ignore','pipe','pipe']});let out='';p.stderr.on('data',b=>out+=b);p.on('close',code=>resolve({code,out}))});
  assert.notEqual(result.code,0);assert.match(result.out,/incomplete/);assert.equal(calls,1);
 }finally{await new Promise(r=>server.close(r));await rm(dir,{recursive:true,force:true})}
});
