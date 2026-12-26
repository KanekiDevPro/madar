import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {createServer} from 'node:http';
import {execFile} from 'node:child_process';
import {once} from 'node:events';
import {promisify} from 'node:util';
import {projectRoot,sourcePaths,sourceManifest,hashes,outputs,reports,requiredChecks,sha,verifyEvidence} from '../scripts/release-manifest.mjs';

test('the source archive includes the standalone browser test runner', async () => {
 assert.ok((await sourcePaths()).includes('ui-prototype/run-browser-tests.mjs'));
});

test('the standalone browser runner leaves an occupied port alone', async () => {
 const root = await fs.mkdtemp(path.join(tmpdir(), 'madar-runner-'));
 const server = createServer((_req, res) => res.end('another local service'));
 try {
  const runner = path.join(root, 'run-browser-tests.mjs');
  await fs.copyFile(path.join(projectRoot, 'ui-prototype/run-browser-tests.mjs'), runner);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  await assert.rejects(promisify(execFile)(process.execPath, [runner], {
   timeout:3000, env:{...process.env, MADAR_PREVIEW_ORIGIN:origin},
  }), error => error.code === 1 && /already in use/i.test(error.stderr));
  assert.equal(await (await fetch(origin)).text(), 'another local service');
 } finally {
  await new Promise(resolve => server.close(resolve));
  await fs.rm(root, {recursive:true, force:true});
 }
});

test('release gate rejects stale source, artifact, log/report and incomplete checks; source inventory includes untracked modules and sibling UI',async()=>{
 const root=await fs.mkdtemp(path.join(tmpdir(),'madar-gate-'));
 try{
 const files=await sourcePaths();for(const p of ['release/src/digitalocean-traffic.js','release/src/api-contract.js','release/test/stability.test.mjs','ui-prototype/connected-app.js','ui-prototype/build-connected.mjs','ui-prototype/vazirmatn.woff2','.github/workflows/ci.yml'])assert.ok(files.includes(p),p);
 for(const wf of ['.github/workflows/ci.yml']){
  const yml=await fs.readFile(path.join(projectRoot,wf),'utf8');
  assert.match(yml,/npm ci/);assert.match(yml,/npm run release/);assert.match(yml,/npm run verify:package/);
  assert.ok(!/wrangler\s+deploy/i.test(yml),'CI must never deploy to live accounts');
 }
 for(const p of files){await fs.mkdir(path.dirname(path.join(root,p)),{recursive:true});await fs.copyFile(path.join(projectRoot,p),path.join(root,p));}
 await assert.rejects(()=>verifyEvidence(root));
 for(const p of outputs){await fs.mkdir(path.dirname(path.join(root,p)),{recursive:true});await fs.writeFile(path.join(root,p),'fixture-artifact');}
 for(const p of reports){await fs.mkdir(path.dirname(path.join(root,p)),{recursive:true});await fs.writeFile(path.join(root,p),JSON.stringify({checks:[{passed:true}]}));}
 const checks=[];for(const name of requiredChecks){const log='release/verification/'+name+'.log';await fs.mkdir(path.dirname(path.join(root,log)),{recursive:true});await fs.writeFile(path.join(root,log),'passed');checks.push({name,exitCode:0,log,logSha256:sha(Buffer.from('passed'))});}
 const evidence={schemaVersion:2,status:'passed',source:await sourceManifest(root),artifacts:await hashes(outputs,root),reports:await hashes(reports,root),checks};const ep=path.join(root,'release/artifact-verification.json');await fs.writeFile(ep,JSON.stringify(evidence));await verifyEvidence(root);
 for(const p of ['release/src/worker.js',outputs[0],checks[0].log,reports[0]]){const original=await fs.readFile(path.join(root,p));await fs.appendFile(path.join(root,p),'tampered');await assert.rejects(()=>verifyEvidence(root));await fs.writeFile(path.join(root,p),original);}
 await fs.writeFile(ep,JSON.stringify({...evidence,checks:checks.slice(0,-1)}));await assert.rejects(()=>verifyEvidence(root));
 await fs.writeFile(ep,JSON.stringify({...evidence,checks:checks.map((c,i)=>i?c:{...c,exitCode:1})}));await assert.rejects(()=>verifyEvidence(root));
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
