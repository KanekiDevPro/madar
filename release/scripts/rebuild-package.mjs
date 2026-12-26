import fs from 'node:fs/promises';
import path from 'node:path';
import {spawn,spawnSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import assert from 'node:assert/strict';
import {projectRoot,verifyEvidence,sha} from './release-manifest.mjs';
const release=path.join(projectRoot,'release'),evidence=await verifyEvidence();
assert.ok(process.env.npm_execpath,'Run through npm run verify:package');
const archive=path.join(release,'managedatacenter-release.zip');
// A short, fresh OS temp path avoids Windows executable path-length failures.
const extraction=await fs.mkdtemp(path.join(tmpdir(),'mdc-'));
let keepExtraction=false,cleaned=false,result=null;
try {
const py=spawnSync(process.env.PYTHON||'python',['-c',`import sys,zipfile,json,hashlib
from pathlib import Path
archive,dest=sys.argv[1:]
with zipfile.ZipFile(archive) as z:
 assert z.testzip() is None
 names=z.namelist()
 assert len(names)==len(set(names))
 for n in names:
  p=Path(n)
  assert not p.is_absolute() and '..' not in p.parts and n.startswith('managedatacenter-release/')
 manifest=json.loads(z.read('managedatacenter-release/release/PACKAGE-CONTENTS.json'))
 assert set(names)=={'managedatacenter-release/'+p for p in manifest['files']}|{'managedatacenter-release/release/PACKAGE-CONTENTS.json'}
 for p,v in manifest['files'].items():
  b=z.read('managedatacenter-release/'+p)
  assert len(b)==v['bytes'] and hashlib.sha256(b).hexdigest()==v['sha256'],p
 z.extractall(dest)
print('PASS archive content hashes and safe extraction')`,archive,extraction],{stdio:'inherit'});
if(py.error)throw py.error;assert.equal(py.status,0,'ZIP verification failed');
const cwd=path.join(extraction,'managedatacenter-release/release');
async function npm(name,args){
 const log=path.join(release,'verification','package-'+name+'.log');const stream=(await import('node:fs')).createWriteStream(log);
 const child=spawn(process.execPath,[process.env.npm_execpath,...args],{cwd,stdio:['ignore','pipe','pipe'],env:{...process.env,MADAR_PREVIEW_ORIGIN:process.env.MADAR_REBUILD_ORIGIN||'http://127.0.0.1:18747'}});
 child.stdout.pipe(stream,{end:false});child.stderr.pipe(stream,{end:false});
 const status=await new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',resolve);});await new Promise(r=>stream.end(r));assert.equal(status,0,name+' failed; inspect '+log);
 console.log('PASS clean extraction '+name);
}
await npm('install',['ci','--no-audit','--no-fund']);
await npm('verify',['run','verify:release']);
const hash=sha(await fs.readFile(path.join(cwd,'dist/managedatacenter.mjs')));
assert.equal(hash,evidence.artifacts['release/dist/managedatacenter.mjs'].sha256,'Clean rebuild artifact differs');
result={status:'passed',workerSha256:hash,archiveSha256:sha(await fs.readFile(archive)),scope:'ZIP hashes, npm ci, complete local fixture gate and byte-identical Worker rebuild; no deployment'};
} catch(error) {
 // Keep the extraction only when verification failed, so the failure can be inspected.
 keepExtraction=true;
 console.error('Clean extraction kept for diagnosis: '+extraction);
 throw error;
} finally {
 if(!keepExtraction) {
  try { await fs.rm(extraction,{recursive:true,force:true,maxRetries:5,retryDelay:200}); cleaned=true; }
  catch(error) { console.error('Temporary extraction cleanup failed ('+extraction+'): '+error.message); }
 }
}
result.extractionCleaned=cleaned;
result.extraction=cleaned?null:extraction;
await fs.writeFile(path.join(release,'package-rebuild-verification.json'),JSON.stringify(result,null,2)+'\n');
console.log('PASS source ZIP rebuilt and fully tested; identical Worker SHA-256 '+result.workerSha256);
console.log(cleaned?'PASS temporary extraction removed':'WARN temporary extraction kept: '+extraction);
