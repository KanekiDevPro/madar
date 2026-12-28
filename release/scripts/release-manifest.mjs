import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
export const projectRoot=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
export const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
export const requiredChecks=['build','backend-types','ui-types','backend-tests','client-tests','runtime-core','runtime-restore','runtime-madar','runtime-traffic','browser-madar','browser-stability','browser-bulk','browser-workspace','browser-mobile'];
export const reports=['release/runtime-results.json','release/backup-drill.json','ui-prototype/connected-runtime-results.json','ui-prototype/traffic-runtime-results.json','ui-prototype/connected-browser-results.json','ui-prototype/stability-browser-results.json'];
export const outputs=['release/dist/managedatacenter.mjs','release/dist/managedatacenter.txt','release/dist/deploy/worker.mjs','release/dist/dashboard.html'];
export async function sourcePaths(root=projectRoot){
 const files=[];
 const walk=async dir=>{for(const e of (await fs.readdir(path.join(root,dir),{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name))){const p=dir+'/'+e.name;assert.ok(!e.isSymbolicLink(),'Symlink forbidden: '+p);if(e.isDirectory()&&['graphify-out','__pycache__'].includes(e.name))continue;if(e.isDirectory())await walk(p);else if(e.isFile()&&p!=='release/src/dashboard.generated.js')files.push(p);}};
 for(const dir of ['release/src','release/test','release/scripts'])await walk(dir);
 for(const p of ['LICENSE','THIRD_PARTY_NOTICES.md','docs/Vazirmatn-OFL.txt','docs/Apache-2.0.txt','release/package.json','release/package-lock.json','release/tsconfig.json','release/tsconfig.ui.json','release/tailwind.config.cjs','release/wrangler.jsonc','release/build.mjs','release/build-legacy.mjs','release/.gitignore','.github/workflows/ci.yml'])files.push(p);
 for(const e of await fs.readdir(path.join(root,'release')))if(e.endsWith('.fa.md'))files.push('release/'+e);
 for(const file of ['panel-format.js','panel-format.test.mjs','panel-locale.js','panel-locale.test.mjs','madar.css','overview-visuals.js','overview-visuals.test.mjs','fleet-panel.js','panel-render.js','status-panel.js','activity-panel.js','offer-review.js','resource-review.js','resource-review.test.mjs','observation.js','observation.test.mjs','network-review.js','network-review.test.mjs','server-insights.js','server-insights.test.mjs','panel-insights.js','panel-install.js','panel-insights.test.mjs','workspace-panels.js','account-report-panels.js','workspace-browser-test.mjs'])files.push('ui-prototype/'+file);
 for(const p of ['index.html','vazirmatn.woff2','country-flags.woff2','COUNTRY-FLAGS-LICENSE.md','api-client.js','connected-app.js','connected.css','build-connected.mjs','connected-preview.mjs','connected-runtime-test.mjs','connected-browser-test.mjs','stability-browser-test.mjs','traffic-runtime-test.mjs','api-client.test.mjs','run-browser-tests.mjs','bulk-browser-test.mjs','inventory-browser-test.mjs','panel-matrix-test.mjs','CONNECTED.fa.md'])files.push('ui-prototype/'+p);
 return [...new Set(files)].sort();
}
export async function hashes(paths,root=projectRoot){const out={};for(const p of paths){const file=path.join(root,p);assert.ok(!(await fs.lstat(file)).isSymbolicLink(),'Symlink forbidden');const bytes=await fs.readFile(file);out[p]={bytes:bytes.length,sha256:sha(bytes)};}return out;}
export async function sourceManifest(root=projectRoot){return hashes(await sourcePaths(root),root);}
export async function verifyEvidence(root=projectRoot){
 const evidence=JSON.parse(await fs.readFile(path.join(root,'release/artifact-verification.json'),'utf8'));
 assert.equal(evidence.schemaVersion,2);assert.equal(evidence.status,'passed');
 assert.deepEqual(evidence.source,await sourceManifest(root),'Source changed since verification');
 assert.deepEqual(evidence.artifacts,await hashes(outputs,root),'Artifacts changed since verification');
 assert.deepEqual(evidence.checks.map(c=>c.name),requiredChecks,'Missing or unexpected release checks');
 assert.ok(evidence.checks.every(c=>c.exitCode===0),'Failed release checks');
 assert.deepEqual(evidence.reports,await hashes(reports,root),'Test reports changed since verification');
 for(const c of evidence.checks){const bytes=await fs.readFile(path.join(root,c.log));assert.equal(sha(bytes),c.logSha256,'Check log changed');}
 const blobs=await Promise.all(outputs.slice(0,3).map(p=>fs.readFile(path.join(root,p))));assert.ok(blobs.every(b=>b.equals(blobs[0])),'Worker outputs differ');
 return evidence;
}
