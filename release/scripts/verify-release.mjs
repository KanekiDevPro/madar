import fs from 'node:fs/promises';
import path from 'node:path';
import {spawn} from 'node:child_process';
import assert from 'node:assert/strict';
import {projectRoot,sourceManifest,hashes,outputs,reports,sha} from './release-manifest.mjs';
const root=path.join(projectRoot,'release'),checks=[];
const previewOrigin=process.env.MADAR_PREVIEW_ORIGIN||'http://127.0.0.1:18744';
await fs.mkdir(path.join(root,'verification'),{recursive:true});
await fs.rm(path.join(root,'artifact-verification.json'),{force:true});
const source=await sourceManifest();
async function run(name,args,cwd=root){
 const log='release/verification/'+name+'.log';const stream=(await import('node:fs')).createWriteStream(path.join(projectRoot,log));
 const p=spawn(process.execPath,args,{cwd,stdio:['ignore','pipe','pipe']});
 p.stdout.pipe(stream,{end:false});p.stderr.pipe(stream,{end:false});
 const exitCode=await new Promise((resolve,reject)=>{p.once('error',reject);p.once('close',resolve);});await new Promise(resolve=>stream.end(resolve));
 const bytes=await fs.readFile(path.join(projectRoot,log));process.stdout.write(bytes);assert.equal(exitCode,0,name+' failed; see '+log);checks.push({name,exitCode,log,logSha256:sha(bytes)});
}
let server;
try{
 await run('build',['build.mjs']);const artifacts=await hashes(outputs);
 await run('backend-types',['node_modules/typescript/bin/tsc','--noEmit']);
 await run('ui-types',['node_modules/typescript/bin/tsc','-p','tsconfig.ui.json']);
 const tests=(await fs.readdir(path.join(root,'test'))).filter(p=>p.endsWith('.test.mjs')).sort().map(p=>'test/'+p);
 process.env.MADAR_BACKUP_DRILL_REPORT=path.join(root,'backup-drill.json');
 await run('backend-tests',['--import','./test/block-external-fetch.mjs','--test',...tests]);
 delete process.env.MADAR_BACKUP_DRILL_REPORT;
 await run('client-tests',['--import','./test/block-external-fetch.mjs','--test','../ui-prototype/overview-visuals.test.mjs','../ui-prototype/panel-format.test.mjs','../ui-prototype/panel-locale.test.mjs','../ui-prototype/api-client.test.mjs','../ui-prototype/resource-review.test.mjs','../ui-prototype/observation.test.mjs','../ui-prototype/network-review.test.mjs','../ui-prototype/server-insights.test.mjs','../ui-prototype/panel-insights.test.mjs']);
 await run('runtime-core',['test/runtime.mjs']);
 await run('runtime-restore',['test/restore-drill.mjs']);
 await run('runtime-madar',['../ui-prototype/connected-runtime-test.mjs']);
 await run('runtime-traffic',['../ui-prototype/traffic-runtime-test.mjs']);
 // Never reuse a server of unknown provenance for release verification.
 let occupied=false;try{await fetch(previewOrigin,{signal:AbortSignal.timeout(1000)});occupied=true;}catch{}
 assert.equal(occupied,false,'Preview port occupied; select a free MADAR_PREVIEW_ORIGIN without disturbing other servers');
 const stream=(await import('node:fs')).createWriteStream(path.join(root,'verification/preview.log'));
 server=spawn(process.execPath,['../ui-prototype/connected-preview.mjs'],{cwd:root,stdio:['ignore','pipe','pipe']});server.stdout.pipe(stream);server.stderr.pipe(stream);let serverError;server.once('error',e=>serverError=e);
 let ready=false;for(let i=0;i<80;i++){if(serverError)throw serverError;if(server.exitCode!==null)throw Error('Fixture server stopped; inspect verification/preview.log');try{const response=await fetch(previewOrigin,{signal:AbortSignal.timeout(1000)});if(response.ok&&(await response.text()).includes('connection-button')){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,250));}assert.ok(ready,'Fixture HTTP readiness failed');
 await run('browser-madar',['../ui-prototype/connected-browser-test.mjs']);
 await run('browser-stability',['../ui-prototype/stability-browser-test.mjs']);
 await run('browser-bulk',['../ui-prototype/bulk-browser-test.mjs']);
 await run('browser-workspace',['../ui-prototype/workspace-browser-test.mjs']);
 await run('browser-mobile',['test/mobile-install.mjs']);
 assert.deepEqual(await sourceManifest(),source,'Source changed during verification');assert.deepEqual(await hashes(outputs),artifacts,'Artifact changed during verification');
 await fs.writeFile(path.join(root,'artifact-verification.json'),JSON.stringify({schemaVersion:2,status:'passed',verifiedAt:new Date().toISOString(),source,artifacts,reports:await hashes(reports),checks,scope:'Local fixtures only; real workerd/SQLite/browser. No deployment, live account, restore or performance claim.'},null,2)+'\n');
 console.log('PASS canonical release verified against exact source and artifact hashes');
}finally{if(server&&server.exitCode===null){server.kill();await Promise.race([new Promise(r=>server.once('close',r)),new Promise(r=>setTimeout(r,5000))]);}}
