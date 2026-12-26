import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {actionAdapterFor, ACTION_ADAPTER_TYPES} from '../src/provider-actions.js';
import {validMutationResponse} from '../src/provider-contract.js';
import worker from '../src/worker.js';
import {environment, context, request, mockNetwork} from './helpers.mjs';

const src = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');

test('action adapter registry covers the providers with a shared action shape', () => {
  assert.deepEqual([...ACTION_ADAPTER_TYPES], ['do', 'linode']);
  assert.equal(actionAdapterFor('do').type, 'do');
  assert.equal(actionAdapterFor('linode').type, 'linode');
  // AWS actions are SigV4/XML and stay on their own executor.
  assert.equal(actionAdapterFor('aws'), null);
  assert.equal(actionAdapterFor('__proto__'), null);
  assert.equal(actionAdapterFor('constructor'), null);
});

test('every action shape targets an endpoint the official provider reference documents', () => {
  const doA = actionAdapterFor('do');
  for (const req of [doA.power('7','reboot'), doA.resize('7','s-1'), doA.rebuild('7','img'), doA.snapshot('7','snap'), doA.rename('7','n'), doA.passwordReset('7')]) {
    assert.match(req.path, /^\/droplets\/7\/actions$/, 'the v2 API only documents droplet actions for mutations');
  }
  const lnA = actionAdapterFor('linode');
  for (const req of [lnA.power('7','reboot'), lnA.resize('7','t'), lnA.rebuild('7','img','Passw0rd!Passw0rd'), lnA.snapshot('7','snap'), lnA.passwordReset('7','Passw0rd!Passw0rd')]) {
    assert.match(req.path, /^\/linode\/instances\/7\/(boot|reboot|shutdown|resize|rebuild|backups|password)$/);
  }
  assert.deepEqual(lnA.rename('7','n'), {path:'/linode/instances/7', method:'PUT', body:{label:'n'}});
});

test('the mutation contract rejects the undocumented DigitalOcean PUT', () => {
  assert.equal(validMutationResponse('do', '/droplets/7', 'PUT', {droplet:{id:7, name:'x'}}, 200), false);
  assert.equal(validMutationResponse('do', '/droplets/7/actions', 'POST', {action:{id:1, status:'in-progress'}}, 201), true);
});

test('power requests map to each provider endpoint and action name', () => {
  const doA = actionAdapterFor('do');
  assert.deepEqual(doA.power('7', 'poweron'), {path:'/droplets/7/actions', method:'POST', body:{type:'power_on'}});
  assert.deepEqual(doA.power('7', 'shutdown'), {path:'/droplets/7/actions', method:'POST', body:{type:'shutdown'}});
  assert.deepEqual(doA.power('7', 'reboot'), {path:'/droplets/7/actions', method:'POST', body:{type:'reboot'}});
  assert.equal(doA.power('7', 'resize'), null);

  const lnA = actionAdapterFor('linode');
  assert.deepEqual(lnA.power('7', 'poweron'), {path:'/linode/instances/7/boot', method:'POST', body:{}});
  assert.deepEqual(lnA.power('7', 'shutdown'), {path:'/linode/instances/7/shutdown', method:'POST', body:{}});
  assert.deepEqual(lnA.power('7', 'reboot'), {path:'/linode/instances/7/reboot', method:'POST', body:{}});
  assert.equal(lnA.power('7', 'destroy'), null);
});

test('resize requests keep the disk and record the stopped-instance requirement', () => {
  const doA = actionAdapterFor('do');
  assert.equal(doA.requiresStoppedResize, true);
  assert.deepEqual(doA.resize('7', 's-1vcpu-1gb'), {path:'/droplets/7/actions', method:'POST', body:{type:'resize', disk:false, size:'s-1vcpu-1gb'}});

  const lnA = actionAdapterFor('linode');
  assert.equal(lnA.requiresStoppedResize, false);
  assert.deepEqual(lnA.resize('7', 'g6-standard-1'), {path:'/linode/instances/7/resize', method:'POST', body:{type:'g6-standard-1'}});
});

test('rebuild, snapshot, rename and password reset requests keep each provider shape', () => {
  const doA = actionAdapterFor('do');
  assert.equal(doA.acceptsRootPassword, false);
  assert.deepEqual(doA.rebuild('7', 'ubuntu-24-04', 'IgnoredPass123'), {path:'/droplets/7/actions', method:'POST', body:{type:'rebuild', image:'ubuntu-24-04'}});
  assert.deepEqual(doA.snapshot('7', 'snap-1'), {path:'/droplets/7/actions', method:'POST', body:{type:'snapshot', name:'snap-1'}});
  // The v2 reference documents only GET and DELETE on /v2/droplets/{id}, so a
  // rename is the asynchronous `rename` Droplet action — one shape, not two.
  assert.deepEqual(doA.rename('7', 'web-02'), {path:'/droplets/7/actions', method:'POST', body:{type:'rename', name:'web-02'}});
  assert.equal(doA.renameAction, undefined, 'a second rename shape lets the paths diverge again');
  assert.deepEqual(doA.passwordReset('7', 'IgnoredPass123'), {path:'/droplets/7/actions', method:'POST', body:{type:'password_reset'}});
  assert.equal(doA.requiresStoppedSnapshot, true);
  assert.equal(doA.requiresStoppedPasswordReset, false);

  const lnA = actionAdapterFor('linode');
  assert.equal(lnA.acceptsRootPassword, true);
  assert.deepEqual(lnA.rebuild('7', 'linode/ubuntu24.04', 'FixturePass123'), {path:'/linode/instances/7/rebuild', method:'POST', body:{image:'linode/ubuntu24.04', root_pass:'FixturePass123'}});
  assert.deepEqual(lnA.snapshot('7', 'snap-1'), {path:'/linode/instances/7/backups', method:'POST', body:{label:'snap-1'}});
  assert.deepEqual(lnA.rename('7', 'ln-02'), {path:'/linode/instances/7', method:'PUT', body:{label:'ln-02'}});
  assert.equal(lnA.renameAction, undefined, 'the action-style rename was DO-only');
  assert.deepEqual(lnA.passwordReset('7', 'FixturePass123'), {path:'/linode/instances/7/password', method:'POST', body:{root_pass:'FixturePass123'}});
  assert.equal(lnA.requiresStoppedSnapshot, false);
  assert.equal(lnA.requiresStoppedPasswordReset, true);
});

test('worker builds action requests only through the adapter', async () => {
  const workerSource = await fs.readFile(path.join(src, 'worker.js'), 'utf8');
  assert.ok(workerSource.includes('actionAdapterFor(provider.type)'));
  // The duplicated shapes that used to live in the web executor and the bot
  // executor must not come back.
  assert.ok(!workerSource.includes("disk: false, size: param"), 'DO resize payload is duplicated');
  assert.ok(!workerSource.includes("${id}/resize`"), 'Linode resize endpoint is duplicated');
  assert.ok(!workerSource.includes("pw.do"), 'bot power payload mapping is duplicated');
  assert.ok(!workerSource.includes("const doAct = action === 'poweron'"));
  for (const shape of ["type: 'power_on'", "type: 'rebuild'", "type: 'snapshot'", "type: 'password_reset'", "type: 'rename'", "/rebuild`", "/password`"]) {
    assert.equal(workerSource.split(shape).length - 1, 0, `duplicated action shape: ${shape}`);
  }
});

test('POST /api/action sends the DigitalOcean power shape end to end', async () => {
  const env = environment();
  const p = {id:'dc_act', type:'do', name:'Act', token:'fixture'};
  await env.KV.put('providers_123', JSON.stringify([p]));
  const calls = mockNetwork((url, o) => {
    if (url.includes('telegram')) return Response.json({ok:true, result:{message_id:1}});
    if (o.method === 'GET') return Response.json({droplet:{id:7, name:'web-01', status:'active', size_slug:'s-1vcpu-1gb', region:{slug:'fra1'}}});
    return Response.json({action:{id:99, status:'in-progress'}});
  });
  const res = await worker.fetch(request('/api/action', {providerId:p.id, serverId:'7', action:'poweron'}, 'admin', {'Idempotency-Key':'act-poweron-123'}), env, context);
  const data = await res.json();
  assert.equal(res.status, 202);
  assert.equal(data.ok, true);
  const post = calls.find(c => c.method === 'POST' && String(c.url).endsWith('/droplets/7/actions'));
  assert.ok(post, 'the DO action endpoint was called');
  assert.deepEqual(JSON.parse(post.body), {type:'power_on'});
});

test('POST /api/action sends the Linode reboot shape end to end', async () => {
  const env = environment();
  const p = {id:'dc_ln', type:'linode', name:'Ln', token:'fixture'};
  await env.KV.put('providers_123', JSON.stringify([p]));
  const calls = mockNetwork((url, o) => {
    if (url.includes('telegram')) return Response.json({ok:true, result:{message_id:1}});
    if (o.method === 'GET') return Response.json({id:8, label:'ln-01', status:'running', type:'g6-standard-1', region:'eu-central'});
    return Response.json({});
  });
  const res = await worker.fetch(request('/api/action', {providerId:p.id, serverId:'8', action:'reboot'}, 'admin', {'Idempotency-Key':'act-reboot-123'}), env, context);
  assert.equal(res.status, 202);
  const post = calls.find(c => c.method === 'POST' && String(c.url).endsWith('/linode/instances/8/reboot'));
  assert.ok(post, 'the Linode reboot endpoint was called');
  assert.equal(post.body, '{}');
});

test('POST /api/action rebuild on Linode sends the image and the chosen root password', async () => {
  const env = environment();
  const p = {id:'dc_rb', type:'linode', name:'Rb', token:'fixture'};
  await env.KV.put('providers_123', JSON.stringify([p]));
  await env.KV.put('catalog5_linode_' + p.id, JSON.stringify({regions:[{s:'eu-central'}], sizes:[{s:'g6-standard-1'}], images:[{s:'linode/ubuntu24.04'}]}));
  const calls = mockNetwork((url, o) => {
    if (url.includes('telegram')) return Response.json({ok:true, result:{message_id:1}});
    if (o.method === 'GET') return Response.json({id:8, label:'ln-01', status:'running', type:'g6-standard-1', region:'eu-central'});
    return Response.json({id:8, label:'ln-01', status:'rebuilding'});
  });
  const res = await worker.fetch(request('/api/action', {providerId:p.id, serverId:'8', action:'rebuild', param:'linode/ubuntu24.04', password:'FixtureRebuild123', confirmName:'ln-01'}, 'admin', {'Idempotency-Key':'act-rebuild-123'}), env, context);
  assert.equal(res.status, 202);
  const post = calls.find(c => c.method === 'POST' && String(c.url).endsWith('/linode/instances/8/rebuild'));
  assert.ok(post, 'the Linode rebuild endpoint was called');
  assert.deepEqual(JSON.parse(post.body), {image:'linode/ubuntu24.04', root_pass:'FixtureRebuild123'});
  const data = await res.json();
  assert.ok(!JSON.stringify(data).includes('FixtureRebuild123'), 'the root password is never echoed');
});

test('POST /api/action rename on DigitalOcean uses the documented rename action', async () => {
  const env = environment();
  const p = {id:'dc_rn', type:'do', name:'Rn', token:'fixture'};
  await env.KV.put('providers_123', JSON.stringify([p]));
  const calls = mockNetwork((url, o) => {
    if (url.includes('telegram')) return Response.json({ok:true, result:{message_id:1}});
    if (String(url).includes('/actions/')) return Response.json({action:{id:77, status:'completed'}});
    if (o.method === 'GET') return Response.json({droplet:{id:7, name:'web-01', status:'active', size_slug:'s-1vcpu-1gb', region:{slug:'fra1'}}});
    return Response.json({action:{id:77, status:'in-progress'}});
  });
  const res = await worker.fetch(request('/api/action', {providerId:p.id, serverId:'7', action:'rename', param:'web-02'}, 'admin', {'Idempotency-Key':'act-rename-123'}), env, context);
  assert.equal(res.status, 202);
  const post = calls.find(c => c.method === 'POST' && String(c.url).endsWith('/droplets/7/actions'));
  assert.ok(post, 'the Droplet rename action was called');
  assert.deepEqual(JSON.parse(post.body), {type:'rename', name:'web-02'});
  assert.ok(!calls.some(c => c.method === 'PUT'), 'no undocumented PUT /v2/droplets/{id} is sent');
  // The action is asynchronous, so the executor waits on its receipt before
  // the mutation is recorded as accepted.
  assert.ok(calls.some(c => c.method === 'GET' && String(c.url).includes('/droplets/7/actions/77')), 'the rename action is polled');
  const data = await res.json();
  assert.equal(data.ok, true);
});

test('POST /api/action password_reset on DigitalOcean sends the action shape', async () => {
  const env = environment();
  const p = {id:'dc_pw', type:'do', name:'Pw', token:'fixture'};
  await env.KV.put('providers_123', JSON.stringify([p]));
  const calls = mockNetwork((url, o) => {
    if (url.includes('telegram')) return Response.json({ok:true, result:{message_id:1}});
    if (o.method === 'GET') return Response.json({droplet:{id:7, name:'web-01', status:'active', size_slug:'s-1vcpu-1gb', region:{slug:'fra1'}}});
    return Response.json({action:{id:101, status:'in-progress'}});
  });
  const res = await worker.fetch(request('/api/action', {providerId:p.id, serverId:'7', action:'password_reset'}, 'admin', {'Idempotency-Key':'act-password-123'}), env, context);
  assert.equal(res.status, 202);
  const post = calls.find(c => c.method === 'POST' && String(c.url).endsWith('/droplets/7/actions'));
  assert.ok(post, 'the DO password reset action was called');
  assert.deepEqual(JSON.parse(post.body), {type:'password_reset'});
});

test('DO resize runs the full workflow on a live droplet and resizes alone when off', async () => {
  const seed = async () => {
    const env = environment();
    const p = {id:'dc_rz', type:'do', name:'Rz', token:'fixture'};
    await env.KV.put('providers_123', JSON.stringify([p]));
    await env.KV.put('catalog5_do_' + p.id, JSON.stringify({regions:[{s:'fra1'}], sizes:[{s:'s-1vcpu-1gb', p:5}], images:[{s:'ubuntu-24-04'}]}));
    return {env, p};
  };

  const on = await seed();
  let onPower = 'active';
  const onCalls = mockNetwork((url, o) => {
    if (o.method === 'GET') return Response.json({droplet:{id:7, name:'web-01', status:onPower, size_slug:'s-1vcpu-1gb', region:{slug:'fra1'}}});
    const body = o.body ? JSON.parse(o.body) : {};
    if (body.type === 'shutdown') onPower = 'off';
    if (body.type === 'power_on') onPower = 'active';
    return Response.json({action:{id:100, status:'in-progress'}});
  });
  const onRes = await worker.fetch(request('/api/action', {providerId:on.p.id, serverId:'7', action:'resize', param:'s-1vcpu-1gb'}, 'admin', {'Idempotency-Key':'act-resize-on-123'}), on.env, context);
  assert.equal(onRes.status, 202);
  assert.deepEqual(onCalls.filter(c => c.method === 'POST').map(c => JSON.parse(c.body).type), ['shutdown', 'resize', 'power_on'], 'a live droplet gets the stop-resize-start workflow');

  const off = await seed();
  const offCalls = mockNetwork((url, o) => {
    if (o.method === 'GET') return Response.json({droplet:{id:7, name:'web-01', status:'off', size_slug:'s-1vcpu-1gb', region:{slug:'fra1'}}});
    return Response.json({action:{id:100, status:'in-progress'}});
  });
  const offRes = await worker.fetch(request('/api/action', {providerId:off.p.id, serverId:'7', action:'resize', param:'s-1vcpu-1gb'}, 'admin', {'Idempotency-Key':'act-resize-off-123'}), off.env, context);
  assert.equal(offRes.status, 202);
  const post = offCalls.find(c => c.method === 'POST' && String(c.url).endsWith('/droplets/7/actions'));
  assert.ok(post, 'the resize endpoint was called');
  assert.deepEqual(JSON.parse(post.body), {type:'resize', disk:false, size:'s-1vcpu-1gb'});
});

test('Linode snapshot explains a disabled Backups service instead of a bare provider 400', async () => {
  const seed = async () => {
    const env = environment();
    const p = {id:'dc_snap', type:'linode', name:'Snap', token:'fixture'};
    await env.KV.put('providers_123', JSON.stringify([p]));
    return {env, p};
  };
  const inst = enabled => ({id:8, label:'ln-01', status:'running', type:'g6-standard-1', region:'eu-central', backups:{enabled}});

  const off = await seed();
  const offCalls = mockNetwork(() => Response.json(inst(false)));
  const offRes = await worker.fetch(request('/api/action', {providerId:off.p.id, serverId:'8', action:'snapshot'}, 'admin', {'Idempotency-Key':'act-snap-off-123'}), off.env, context);
  const offData = await offRes.json();
  assert.equal(offRes.status, 400);
  assert.match(offData.message, /Backups/);
  assert.ok(!offCalls.some(c => c.method === 'POST'), 'no snapshot request is sent while Backups is off');

  const on = await seed();
  const onCalls = mockNetwork((url, o) => o.method === 'GET'
    ? Response.json(inst(true))
    : Response.json({id:12, label:'snap-x', status:'successful', type:'manual'}));
  const onRes = await worker.fetch(request('/api/action', {providerId:on.p.id, serverId:'8', action:'snapshot'}, 'admin', {'Idempotency-Key':'act-snap-on-123'}), on.env, context);
  assert.equal(onRes.status, 202);
  const post = onCalls.find(c => c.method === 'POST' && String(c.url).endsWith('/linode/instances/8/backups'));
  assert.ok(post, 'the documented snapshot endpoint is called when Backups is on');
  assert.ok(JSON.parse(post.body).label, 'the snapshot label is sent');
});
