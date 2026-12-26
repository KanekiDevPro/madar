import fs from 'node:fs/promises';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {projectRoot,sourcePaths,outputs,hashes,verifyEvidence} from './release-manifest.mjs';
const evidence=await verifyEvidence();
const paths=[...await sourcePaths(),...outputs,'release/dist/build-info.json','release/src/dashboard.generated.js','release/artifact-verification.json',...evidence.checks.map(c=>c.log),
 'release/runtime-results.json','release/backup-drill.json','ui-prototype/connected-runtime-results.json','ui-prototype/traffic-runtime-results.json','ui-prototype/connected-browser-results.json','ui-prototype/stability-browser-results.json'];
const manifest={schemaVersion:2,rootDirectory:'managedatacenter-release',files:await hashes([...new Set(paths)].sort())};
await fs.writeFile(path.join(projectRoot,'release/PACKAGE-CONTENTS.json'),JSON.stringify(manifest,null,2)+'\n');
const result=spawnSync(process.env.PYTHON||'python',['scripts/package-release.py','--manifest','PACKAGE-CONTENTS.json'],{cwd:path.join(projectRoot,'release'),stdio:'inherit'});
if(result.error)throw result.error;if(result.status!==0)throw Error('Package creation failed: '+result.status);
