import test from 'node:test';
import assert from 'node:assert/strict';
import {badgePreview,labelPlan} from '../scripts/github-readiness.mjs';
import {MADAR_VERSION} from '../src/version.js';

test('label proposal never renames, deletes or overwrites existing labels',()=>{
 const initial=labelPlan().labels;
 assert.equal(initial.length,9);
 assert.ok(initial.every(row=>/^[0-9a-f]{6}$/.test(row.color)&&row.description));
 assert.deepEqual(labelPlan(initial).create,[]);
 const plan=labelPlan([{name:'Bug'},{name:'private-triage'}]);
 assert.deepEqual(plan.keep,['bug']);
 assert.equal(plan.create.length,8);
 assert.throws(()=>labelPlan([{}]));
});

test('badges require a matching successful run, commit, tag and published release',()=>{
 const repository='sample/madar',commit='a'.repeat(40);
 const run={repository,id:123,workflow:'ci.yml',status:'completed',conclusion:'success',head_sha:commit};
 const release={repository,commit,tag_name:'v'+MADAR_VERSION,draft:false,prerelease:MADAR_VERSION.includes('-'),published_at:'2026-01-01T00:00:00Z'};
 const input={repository,commit,run,release};
 const sample=badgePreview(input);
 assert.ok(sample.ci.includes('/actions/workflows/ci.yml/badge.svg'));
 assert.ok(sample.release.includes('/releases/tag/'+release.tag_name));
 for(const patch of [{run:null},{release:null},{commit:'b'.repeat(40)},{run:{...run,conclusion:'failure'}},
   {run:{...run,repository:'other/app'}},{release:{...release,draft:true}},
   {release:{...release,tag_name:'v0.0.1'}},{release:{...release,published_at:null}}]){
    assert.throws(()=>badgePreview({...input,...patch}));
 }
 const invalid='owner/../demo';
 assert.throws(()=>badgePreview({repository:invalid,commit,run:{...run,repository:invalid},release:{...release,repository:invalid}}));
});
