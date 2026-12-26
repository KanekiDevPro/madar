import test from 'node:test';
import assert from 'node:assert/strict';
import {stagedReleasePlan} from '../scripts/plan-staged-release.mjs';

const baseline={worker:'madar',version:169,versionId:'11111111-1111-1111-1111-111111111111',
  trafficPercent:100,code:{sha256:'a'.repeat(64)}};
const evidence={status:'passed',artifacts:{'release/dist/deploy/worker.mjs':{sha256:'b'.repeat(64)}}};

test('a staged plan pins both artifacts and forbids moving AWS state before all traffic is on the candidate',()=>{
  const plan=stagedReleasePlan(baseline,evidence);
  assert.equal(plan.baseline.sha256,'a'.repeat(64));
  assert.equal(plan.candidate.sha256,'b'.repeat(64));
  assert.deepEqual(plan.steps.map(step=>step.traffic),[0,5,100,100]);
  assert.deepEqual(plan.steps.map(step=>step.awsMigration),[false,false,false,true]);
  assert.throws(()=>stagedReleasePlan({...baseline,trafficPercent:50},evidence));
  assert.throws(()=>stagedReleasePlan(baseline,{...evidence,status:'failed'}));
});

test('preview URL requires provider metadata and a reported https endpoint',async()=>{
 const {previewTarget}=await import('../scripts/plan-staged-release.mjs');
 const url='https://11111111-madar.demo.workers.dev';
 for(const [meta,endpoint] of [[{},url],[{has_preview:false},url],[{has_preview:true},null],[{has_preview:true},'http://localhost']]){
   assert.deepEqual(previewTarget(meta,endpoint),{mode:'version-override'});
 }
 assert.deepEqual(previewTarget({has_preview:true},url),{mode:'version-url',url});
});
test('deployed module only exposes production entry points',async()=>{
 const exports=await import('../dist/deploy/worker.mjs');
 assert.deepEqual(Object.keys(exports).sort(),['ControlPlane','default']);
});

test('rollout decisions require full proof and do not execute operations',async()=>{
 const {rolloutDecision}=await import('../scripts/plan-staged-release.mjs');
 const plan=stagedReleasePlan(baseline,evidence);
 const ok={sha256:'b'.repeat(64),baselineId:baseline.versionId,settingsMatch:true,publicPanel:true,
   webhook:true,scheduled:true,events:3,errors:0,providerWrites:0};
 assert.equal(rolloutDecision(plan,0,ok),'review-5');
 assert.equal(rolloutDecision(plan,5,ok),'review-100');
 assert.equal(rolloutDecision(plan,100,ok),'complete');
 for(const patch of [{events:0},{sha256:'a'.repeat(64)},{scheduled:false},{errors:1},
  {webhook:false},{settingsMatch:false},{publicPanel:false},{providerWrites:1},{baselineId:'stale'}]){
   assert.equal(rolloutDecision(plan,5,{...ok,...patch}),'review-rollback');
 }
 assert.equal(rolloutDecision(plan,0,{}),'hold');
 assert.throws(()=>rolloutDecision(plan,50,ok));
});

test('stage config preserves recorded resource identities and rejects drift before upload',async()=>{
 const {stageConfig}=await import('../scripts/plan-staged-release.mjs');
 const cfg={name:'madar',main:'dist/deploy/worker.mjs',compatibility_date:'2026-10-01',
   durable_objects:{bindings:[{name:'CONTROL_PLANE',class_name:'ControlPlane'}]},
   kv_namespaces:[{binding:'KV',id:'1'.repeat(32)}],triggers:{crons:[]},
   migrations:[{tag:'first',new_sqlite_classes:['ControlPlane']}]};
 const result=stageConfig(cfg,cfg);
 assert.equal(result.no_bundle,true);assert.equal(result.keep_vars,true);
 assert.deepEqual(result.migrations,cfg.migrations);
 for(const patch of [{name:'other'},{migrations:[]},{triggers:{crons:['*/3 * * * *']}},{r2_buckets:[]},
   {kv_namespaces:[{binding:'KV',id:'2'.repeat(32)}]},{vars:{AWS_AUTO_OPEN_SG:'true'}},{compatibility_date:'2026-10-02'}]){
   assert.throws(()=>stageConfig(cfg,{...cfg,...patch}));
 }
});

test('offline rollout rehearses the exact plan and verifies recovery without changing traffic',async()=>{
 const {rehearseRollout}=await import('../scripts/plan-staged-release.mjs');
 const plan=stagedReleasePlan(baseline,evidence);
 const candidateId='22222222-2222-2222-2222-222222222222';
 const proofs=[0,5,100].map((traffic,i)=>({traffic,candidateId,worker:plan.worker,observedAt:101+i,
   sha256:plan.candidate.sha256,baselineId:baseline.versionId,settingsMatch:true,publicPanel:true,
   webhook:true,scheduled:true,events:3,errors:0,providerWrites:0}));
 const run=(rows,rollback)=>rehearseRollout(plan,{candidateId,startedAt:100,proofs:rows,rollback});
 assert.deepEqual(run(proofs),{mode:'simulation',stages:[0,5,100],result:'complete'});
 assert.equal(run([]).result,'await-0');
 assert.equal(run(proofs.slice(0,1)).result,'await-5');
 assert.equal(run(proofs.slice(0,2)).result,'await-100');
 assert.equal(run([{...proofs[0],publicPanel:false}]).result,'hold');
 for(const patch of [{candidateId:baseline.versionId},{traffic:100},{worker:'other'},{sha256:'c'.repeat(64)},
     {observedAt:101},{observedAt:null},{baselineId:'other'},{settingsMatch:false},{providerWrites:1}]){
   assert.equal(run([proofs[0],{...proofs[1],...patch}]).result,'manual-review');
 }
 const fail=[proofs[0],{...proofs[1],errors:1},proofs[2]];
 assert.equal(run(fail).result,'verify-rollback');
 const rollback={...proofs[2],traffic:0,versionId:baseline.versionId,sha256:baseline.code.sha256};
 assert.deepEqual(run(fail,rollback),{mode:'simulation',stages:[0,5,0],result:'rolled-back'});
 for(const patch of [{observedAt:102},{webhook:false},{versionId:candidateId},{events:0},{sha256:plan.candidate.sha256}]){
   assert.equal(run(fail,{...rollback,...patch}).result,'manual-review');
 }
 assert.throws(()=>run([...proofs,proofs[2]]));
 assert.throws(()=>rehearseRollout(plan,{candidateId:baseline.versionId,startedAt:100,proofs}));
 assert.throws(()=>rehearseRollout({...plan,steps:plan.steps.slice(1)},{candidateId,startedAt:100,proofs}));
});
