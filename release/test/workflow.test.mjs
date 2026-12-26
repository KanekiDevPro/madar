// Plan Task 2 — pure workflow planning and evidence-gated resume decisions.
// FINDINGS.fa.md rows 02/36. No I/O here: the worker supplies read-only
// observations; this module decides. Safety rules under test:
//   - a server that was off before the workflow is never auto-started;
//   - continuation happens only over directly verified step outcomes;
//   - unknown / contradicted / inconclusive evidence always holds the flow.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planResizeWorkflow, evidenceSatisfied, resumeDecision } from '../src/workflow.js';

test('plan keeps stopped servers stopped', () => {
  for (const type of ['aws', 'do']) {
    const plan = planResizeWorkflow({ type, initialState: 'stopped' });
    assert.deepEqual(plan.steps, ['resize'], type);
    assert.equal(plan.restorePower, false, type);
  }
});

test('plan runs stop-resize-start for running aws/do', () => {
  for (const type of ['aws', 'do']) {
    const plan = planResizeWorkflow({ type, initialState: 'running' });
    assert.deepEqual(plan.steps, ['stop', 'resize', 'start'], type);
    assert.equal(plan.restorePower, true, type);
  }
});

test('linode online resize plans no stop', () => {
  const plan = planResizeWorkflow({ type: 'linode', initialState: 'running', onlineResize: true });
  assert.deepEqual(plan.steps, ['resize']);
  assert.equal(plan.restorePower, false);
});

test('evidence: observed stopped verifies a stop step', () => {
  assert.equal(evidenceSatisfied('stop', { provider: 'aws', observed: { state: 'stopped' } }), 'verified');
  assert.equal(evidenceSatisfied('stop', { provider: 'do', observed: { state: 'off' } }), 'verified');
});

test('evidence: running instance contradicts a stop step', () => {
  assert.equal(evidenceSatisfied('stop', { provider: 'aws', observed: { state: 'running' } }), 'contradicted');
  assert.equal(evidenceSatisfied('resize', { provider: 'aws', observed: { instanceType: 't3.medium' }, targetPlan: 't3.large' }), 'contradicted');
  assert.equal(evidenceSatisfied('start', { provider: 'aws', observed: { state: 'stopped' } }), 'contradicted');
});

test('evidence: transitions and missing observations are inconclusive', () => {
  assert.equal(evidenceSatisfied('stop', { provider: 'aws', observed: { state: 'stopping' } }), 'inconclusive');
  assert.equal(evidenceSatisfied('resize', { provider: 'aws', observed: {}, targetPlan: 't3.large' }), 'inconclusive');
});

test('resume holds on unknown step', () => {
  const plan = planResizeWorkflow({ type: 'aws', initialState: 'running' });
  const r = resumeDecision({ plan, stepStates: ['accepted', 'unknown', null], evidence: ['verified', null, null] });
  assert.equal(r.action, 'hold');
  assert.ok(r.reason);
});

test('resume continues only over verified steps', () => {
  const plan = planResizeWorkflow({ type: 'aws', initialState: 'running' });
  const done = resumeDecision({ plan, stepStates: ['accepted', null, null], evidence: ['verified', null, null] });
  assert.equal(done.action, 'execute-step');
  assert.equal(done.nextStep, 'resize');
  const doneAll = resumeDecision({ plan, stepStates: ['accepted', 'accepted', 'accepted'], evidence: ['verified', 'verified', 'verified'] });
  assert.equal(doneAll.action, 'complete');
  const broken = resumeDecision({ plan, stepStates: ['accepted', 'accepted', null], evidence: ['verified', 'contradicted', null] });
  assert.equal(broken.action, 'hold');
});

test('resume never starts when restorePower is false', () => {
  const plan = planResizeWorkflow({ type: 'do', initialState: 'stopped' });
  assert.deepEqual(plan.steps, ['resize']);
  const r = resumeDecision({ plan, stepStates: ['accepted'], evidence: ['verified'] });
  assert.equal(r.action, 'complete');
  // A plan without restorePower must never produce a start step under any input.
  assert.ok(!plan.steps.includes('start'));
});
