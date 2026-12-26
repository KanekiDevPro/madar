// Local exercise for the real export and import CLIs. No provider credentials or network routes.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp, readFile, writeFile, rm} from 'node:fs/promises';
import {join,dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {tmpdir} from 'node:os';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';

const parent=resolve(tmpdir());
const dir=await mkdtemp(join(parent,'madar-kv-fixture-'));
assert.equal(dirname(dir),parent);
const file=join(dir,'test.kv-export.jsonl');
const start=()=>new Miniflare(convertV4MiniflareOptions({
  host:'127.0.0.1', cf:false, port:0, modules:true, resourcePersistencePath:dir,
  kvNamespaces:['ORIGIN','DESTINATION'],
  script:'export default {fetch(){return new Response(null,{status:404})}}',
  outboundService:()=>{throw Error('Unexpected outbound request');}
}));
let mf,server,writes=0,pages=0;
const expiration=Math.floor(Date.now()/1000)+3600;
const samples=[
  ['fixture:binary',Buffer.from([0,255,1,128]),{metadata:{kind:'bytes'},expiration}],
  ['fixture:تهران',Buffer.from('نمونهٔ محلی'),{}],
  ['fixture:array',Buffer.from('[1,2,3]'),{metadata:{kind:'list'}}]
];
async function check(kv){
  for(const [name,value,opts] of samples){
    const row=await kv.getWithMetadata(name,'arrayBuffer');
    assert.deepEqual(Buffer.from(row.value),value);
    assert.deepEqual(row.metadata??null,opts.metadata??null);
  }
  const listed=await kv.list();
  assert.equal(listed.keys.find(k=>k.name===samples[0][0]).expiration,expiration);
}
try{
  mf=start();
  const src=await mf.getKVNamespace('ORIGIN');
  const dest=await mf.getKVNamespace('DESTINATION');
  for(const [name,value,opts] of samples)await src.put(name,value,opts);
  await dest.put('unrelated','keep');
  server=createServer(async(req,res)=>{
    try{
      const url=new URL(req.url,'http://localhost');
      const prefix='/accounts/local/storage/kv/namespaces/';
      assert.equal(req.headers.authorization,'Bearer simulated-local');
      assert.ok(url.pathname.startsWith(prefix));
      const path=url.pathname.slice(prefix.length);
      if(req.method==='GET'&&path==='from/keys'){
        const result=await src.list({limit:2,cursor:url.searchParams.get('cursor')||undefined});
        pages++;
        res.end(JSON.stringify({success:true,result:result.keys,result_info:{cursor:result.cursor}}));
      }else if(req.method==='GET'&&path.startsWith('from/values/')){
        const value=await src.get(decodeURIComponent(path.slice('from/values/'.length)),'arrayBuffer');
        res.end(Buffer.from(value));
      }else if(req.method==='PUT'&&path==='to/bulk'){
        let raw='';
        req.setEncoding('utf8');
        for await(const part of req)raw+=part;
        const rows=JSON.parse(raw);
        assert.equal(rows.length,1);
        const [{key,value,base64,metadata,expiration:expiry}]=rows;
        assert.equal(base64,true);
        await dest.put(key,Buffer.from(value,'base64'),{metadata,expiration:expiry});
        writes++;
        res.end(JSON.stringify({success:true,result:{successful_key_count:1}}));
      }else{res.writeHead(404).end();}
    }catch{res.writeHead(500).end();}
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const api='http://127.0.0.1:'+server.address().port;
  const run=(kind,...extra)=>promisify(execFile)(process.execPath,[
    fileURLToPath(new URL('../scripts/kv-'+kind+'.mjs',import.meta.url)),
    '--api-base',api,'--account','local','--namespace',kind==='export'?'from':'to','--file',file,...extra
  ],{timeout:25000,env:{...process.env,CF_KV_API_TOKEN:'simulated-local'}});
  await run('export');
  assert.equal(pages,2);
  await run('import');
  const apply=()=>run('import','--apply','--confirm','to');
  const backup=await readFile(file,'utf8');
  await writeFile(file,backup.replace('fixture:binary','fixture:changed'));
  await assert.rejects(apply(),/checksum-mismatched/);
  assert.equal(writes,0);
  await writeFile(file,backup);
  await apply();
  assert.equal(writes,samples.length);
  await check(src);
  await check(dest);
  await mf.dispose();
  mf=start();
  const restored=await mf.getKVNamespace('DESTINATION');
  await check(restored);
  assert.equal(await restored.get('unrelated'),'keep');
  assert.equal((await restored.list()).keys.length,4);
  console.log(JSON.stringify({localOnly:true,pages,writes,restarted:true,corruptionRejected:true,extraKeyRetained:true}));
}finally{
  server?.close();
  await mf?.dispose();
  await rm(dir,{recursive:true,force:true});
}
