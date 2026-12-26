import {readFile,writeFile} from 'node:fs/promises';
import {isDeepStrictEqual} from 'node:util';
import {verifyConfig} from './setup.mjs';
import {pathToFileURL} from 'node:url';
import {verifyEvidence} from './release-manifest.mjs';

// Code-only stage: preserve the recorded configuration including lifecycle, routes and cron.
export function stageConfig(recorded,proposed){
  if(verifyConfig(recorded).length||verifyConfig(proposed).length||
    !isDeepStrictEqual(recorded,proposed)||recorded.find_additional_modules)
    throw Error('Configuration mismatch. Review resources and lifecycle separately.');
  return {...structuredClone(recorded),keep_vars:true,no_bundle:true};
}

const sha=/^[a-f0-9]{64}$/;
const versionId=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

// Never construct a URL from a version ID. Both modes can reach production bindings.
export function previewTarget(metadata,url){
  if(metadata?.has_preview===true && typeof url==='string' &&
     /^https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev\/?$/.test(url)){
    return {mode:'version-url',url};
  }
  return {mode:'version-override'};
}
export function stagedReleasePlan(baseline,evidence,upload={}){
  const candidateHash=evidence?.artifacts?.['release/dist/deploy/worker.mjs']?.sha256;
  if(!baseline||!/^[a-z0-9][a-z0-9-]*$/.test(baseline.worker)||baseline.trafficPercent!==100||
     !versionId.test(baseline.versionId)||!sha.test(baseline.code?.sha256||'')){
    throw Error('A known baseline version carrying 100% is required.');
  }
  if(evidence?.status!=='passed'||!sha.test(candidateHash||'')||candidateHash===baseline.code.sha256){
    throw Error('A distinct release candidate with passing evidence is required.');
  }
  return {
    schemaVersion:1,worker:baseline.worker,
    baseline:{version:baseline.version,versionId:baseline.versionId,sha256:baseline.code.sha256},
    candidate:{sha256:candidateHash,scope:'local-verification-only'},
    steps:[
      {stage:'version-check',target:previewTarget(upload.metadata,upload.url),traffic:0,awsMigration:false,gates:['exact-bundle','unchanged-bindings','public-sign-in-only','no-provider-mutations']},
      {stage:'small-rollout',traffic:5,awsMigration:false,gates:['configuration-diff','webhook','public-panel','runtime-errors']},
      {stage:'full-rollout',traffic:100,awsMigration:false,gates:['same-bundle','healthy-canary','rollback-candidate']},
      {stage:'aws-account-migration',traffic:100,awsMigration:true,gates:['all-instances-compatible','reviewed-preview-digest','retired-key-evidence','no-active-locks']}
    ]
  };
}

// Pure decision, never invokes Wrangler or changes traffic.
export function rolloutDecision(plan,traffic,proof={}){
  if(![0,5,100].includes(traffic))throw Error('Unexpected traffic split');
  const ready=proof.sha256===plan.candidate.sha256 && proof.baselineId===plan.baseline.versionId &&
    proof.errors===0 && proof.providerWrites===0 && proof.settingsMatch===true && proof.publicPanel===true &&
    Number.isSafeInteger(proof.events) && proof.events>0 &&
    (traffic===0 || (proof.webhook===true && proof.scheduled===true));
  if(!ready)return traffic===0?'hold':'review-rollback';
  return traffic===0?'review-5':traffic===5?'review-100':'complete';
}

// Replay only the code rollout in memory. There is no provider, network or
// traffic adapter. Evidence for a different version or stage never advances.
export function rehearseRollout(plan,{candidateId,startedAt,proofs,rollback}){
  const splits=[0,5,100];
  if(!versionId.test(candidateId)||candidateId===plan.baseline.versionId||
     !Number.isSafeInteger(startedAt)||startedAt<0||!Array.isArray(proofs)||proofs.length>splits.length||
     !isDeepStrictEqual(plan.steps.filter(step=>step.awsMigration===false).map(s=>s.traffic),splits))
    throw Error('Invalid code-only rehearsal');
  let last=startedAt;
  const stages=[];
  const result=value=>({mode:'simulation',stages,result:value});
  const matches=(p,traffic,digest)=>p?.worker===plan.worker && p.traffic===traffic &&
    p.candidateId===candidateId && p.baselineId===plan.baseline.versionId &&
    p.sha256===digest && p.settingsMatch===true && p.providerWrites===0 &&
    Number.isSafeInteger(p.observedAt) && p.observedAt>last;
  for(const [i,traffic] of splits.entries()){
    if(i>=proofs.length)return result('await-'+traffic);
    const proof=proofs[i];
    if(!matches(proof,traffic,plan.candidate.sha256))return result('manual-review');
    last=proof.observedAt;
    stages.push(traffic);
    const decision=rolloutDecision(plan,traffic,proof);
    if(decision==='hold')return result('hold');
    if(decision==='review-rollback'){
      if(!rollback)return result('verify-rollback');
      if(!matches(rollback,0,plan.baseline.sha256)||rollback.versionId!==plan.baseline.versionId||
         rolloutDecision({...plan,candidate:plan.baseline},100,rollback)!=='complete')return result('manual-review');
      stages.push(0);
      return result('rolled-back');
    }
  }
  return result('complete');
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  if(process.argv[2]==='--rehearse'){
    if(process.argv.length!==4)throw Error('Provide one local rehearsal JSON file');
    const input=JSON.parse(await readFile(process.argv[3],'utf8'));
    const plan=stagedReleasePlan(input.baseline,await verifyEvidence());
    const result=rehearseRollout(plan,input);
    console.log(JSON.stringify(result));
    if(result.result!=='complete')process.exitCode=1;
  }else if(process.argv[2]==='--config'){
    if(process.argv.length!==5)throw Error('Provide recorded and proposed private JSON files');
    const [a,b]=await Promise.all(process.argv.slice(3).map(async path=>JSON.parse(await readFile(path,'utf8'))));
    const config=stageConfig(a,b);
    await writeFile(new URL('../wrangler.candidate.private.json',import.meta.url),JSON.stringify(config,null,2)+'\n',{flag:'wx',mode:0o600});
    console.log('Wrote release/wrangler.candidate.private.json locally. Review before use.');
  }else{
  if(![3,4].includes(process.argv.length))throw Error('Usage: node scripts/plan-staged-release.mjs <sanitized-baseline.json> [upload-metadata.json]');
  const baseline=JSON.parse(await readFile(process.argv[2],'utf8'));
  console.log(JSON.stringify(stagedReleasePlan(baseline,await verifyEvidence(),process.argv[3]?JSON.parse(await readFile(process.argv[3],'utf8')):{}),null,2));
  }
}
