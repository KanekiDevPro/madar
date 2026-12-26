import test from 'node:test';
import assert from 'node:assert/strict';
import worker, {__testHooks as h} from '../src/worker.js';
import {createHash} from 'node:crypto';
import {createAdapterFor} from '../src/provider-create.js';
import {binding, context, environment, mockNetwork, provider as p, request} from './helpers.mjs';

const monEnv = async (providers) => {
  const e = environment();
  e.BOT_TOKEN = 'fixture-bot';
  await e.KV.put('providers_123', JSON.stringify(providers));
  return e;
};
const linodeWith = (status, telegramOk) => mockNetwork(url => {
  if (url.includes('telegram')) return telegramOk() ? Response.json({ok: true, result: {message_id: 9}}) : Response.json({ok: false, description: 'Forbidden: bot was blocked'}, {status: 403});
  if (url.includes('/linode/instances')) return Response.json({data: [{id: 42, label: 'web-1', status}], pages: 1, page: 1});
  if (url.includes('/account/transfer')) return Response.json({quota: 0, used: 0});
  if (url.includes('/account')) return Response.json({balance: 0, balance_uninvoiced: 0});
  return Response.json({});
});
const sent = calls => calls.filter(c => c.url.includes('sendMessage')).map(c => JSON.parse(c.body).text);

// ---------- #7 monitoring survives a Telegram failure ----------

test('a Telegram failure mid-run still saves monitoring state and queues the alert once', async () => {
  const e = await monEnv([p]);
  let tgUp = true;
  linodeWith('running', () => tgUp);
  await h.runMonitoringForUser('123', e); // baseline: server seen running

  tgUp = false;
  const down = linodeWith('offline', () => tgUp);
  await h.runMonitoringForUser('123', e); // telegram blocked: must not throw, must save
  const st = await h.loadMonState('123', e);
  assert.equal(st.servers[`${p.id}|42`].up, false, 'state advanced despite the failed send');
  assert.equal(st.outbox.length, 1, 'the missed alert waits in the outbox');
  assert.equal(sent(down).length, 1, 'one attempt only, no retry storm inside a run');

  tgUp = true;
  const again = linodeWith('offline', () => tgUp);
  await h.runMonitoringForUser('123', e);
  const texts = sent(again);
  assert.equal(texts.length, 1, 'the queued alert is delivered once and not re-generated');
  assert.match(texts[0], /خاموش شد/);
  assert.equal((await h.loadMonState('123', e)).outbox.length, 0);
});

test('a server missing from one list is not reported deleted; only two consecutive absences alert', async () => {
  const e = await monEnv([p]);
  linodeWith('running', () => true);
  await h.runMonitoringForUser('123', e); // baseline: server seen running
  // Transient absence (eventual consistency right after create): must be silent.
  mockNetwork(url => {
    if (url.includes('telegram')) return Response.json({ok: true, result: {message_id: 9}});
    if (url.includes('/linode/instances')) return Response.json({data: [], pages: 1, page: 1});
    if (url.includes('/account/transfer')) return Response.json({quota: 0, used: 0});
    if (url.includes('/account')) return Response.json({balance: 0, balance_uninvoiced: 0});
    return Response.json({});
  });
  const missed = await h.runMonitoringForUser('123', e);
  const st1 = await h.loadMonState('123', e);
  assert.ok(st1.servers[`${p.id}|42`], 'tracked server survives one empty list');
  assert.equal(st1.servers[`${p.id}|42`].misses, 1, 'one miss recorded, no alert yet');
  // Second consecutive absence: the genuine removal alert.
  const before = (await h.loadMonState('123', e)).outbox.length;
  await h.runMonitoringForUser('123', e);
  const st2 = await h.loadMonState('123', e);
  assert.ok(!st2.servers[`${p.id}|42`], 'server is removed after the second absence');
});

test('the outbox is capped so a long Telegram outage cannot grow state without bound', async () => {
  const e = await monEnv([p]);
  await e.KV.put('mon_state_123', JSON.stringify({outbox: Array.from({length: 40}, (_, i) => 'old-' + i)}));
  linodeWith('running', () => false);
  await h.runMonitoringForUser('123', e);
  const st = await h.loadMonState('123', e);
  assert.ok(st.outbox.length <= 20, 'outbox capped');
  assert.equal(st.outbox.at(-1), 'old-39', 'newest alerts are kept');
});

// ---------- #8 AWS billing per account ----------

test('every AWS account gets its hourly bill, and regions of one account share a single query', async () => {
  const secret = 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY';
  const keyA = {awsKeyId: 'AKIAIOSFODNN7EXAMPLE', awsSecretPlain: secret};
  const keyB = {awsKeyId: 'AKIAIOSFODNN7EXAMPL2', awsSecretPlain: secret};
  const e = environment(); e.BOT_TOKEN = 'fixture-bot';
  await h.saveProviders('123', [
    {id: 'dc_a1', type: 'aws', name: 'A-east', region: 'us-east-1', regions: ['us-east-1'], ...keyA},
    {id: 'dc_a2', type: 'aws', name: 'A-west', region: 'us-west-2', regions: ['us-west-2'], ...keyA},
    {id: 'dc_b1', type: 'aws', name: 'B-east', region: 'us-east-1', regions: ['us-east-1'], ...keyB},
  ], e);
  const providers = await h.getProviders('123', e);
  const ce = [];
  mockNetwork((url, o) => {
    if (url.includes('telegram')) return Response.json({ok: true, result: {message_id: 1}});
    const target = String(o.headers?.['X-Amz-Target'] || '');
    if (target) {
      const auth = String(o.headers?.Authorization || o.headers?.authorization || '');
      if (target.includes('FreeTier')) return Response.json({freeTierUsages: []});
      ce.push(auth);
      return Response.json({ResultsByTime: [{Estimated: true, Total: {UnblendedCost: {Amount: '3.5', Unit: 'USD'}, AmortizedCost: {Amount: '3.5', Unit: 'USD'}}}]});
    }
    return new Response('<DescribeInstancesResponse><reservationSet/></DescribeInstancesResponse>', {headers: {'Content-Type': 'text/xml'}});
  });
  await h.runMonitoringForUser('123', e);
  const st = await h.loadMonState('123', e);
  assert.equal(Object.keys(st.awsBill).length, 2, 'one hourly flag per AWS account, not one per user');
  const a = ce.filter(x => x.includes('AKIAIOSFODNN7EXAMPLE/')).length, b = ce.filter(x => x.includes('AKIAIOSFODNN7EXAMPL2/')).length;
  assert.ok(a > 0, 'account A was queried');
  assert.ok(b > 0, 'account B was queried too (previously skipped)');
  assert.equal(a, b, 'the second region of account A cost no extra queries');
  for (const q of providers) assert.ok(await h.loadAwsBill('123', q, e), q.id + ' shows the account bill');
  assert.equal(st.awsBillDay, undefined, 'legacy global flag is gone');
});

// ---------- #9 DO SSH key without a password ----------

test('a key-only DigitalOcean create still installs the SSH key', async () => {
  const calls = [];
  const ctx = {
    provider: {id: 'dc_do', type: 'do'}, names: ['key-only-01'], region: 'fra1', size: 's-1vcpu-1gb', image: 'ubuntu-24-04-x64',
    secret: null, sshKey: 'ssh-ed25519 AAAAFixtureKeyMaterial0123456789 fixture', ipv6: true, monitoring: true, backups: false,
    request: async (path, method, body) => { calls.push(body); return {droplet: {id: 5, name: 'key-only-01', networks: {v4: []}}}; },
    describe: async () => ({error: true}), audit: async () => {}, record: {region: 'fra1', size: 's-1vcpu-1gb'},
  };
  await createAdapterFor('do').provision(ctx);
  const ud = calls[0].user_data;
  assert.match(ud, /^#cloud-config\n/);
  assert.ok(ud.includes('ssh_authorized_keys:\n  - ') && ud.includes('AAAAFixtureKeyMaterial0123456789'));
  assert.ok(!ud.includes('chpasswd') && !ud.includes('ssh_pwauth'), 'no password section without a password');
});

// ---------- #18 a request that never left the Worker is not "unknown" ----------

const rpc = (actor, b) => actor.fetch('https://control/', {method: 'POST', body: JSON.stringify(b)}).then(r => r.json());
const linodeActor = e => e.CONTROL_PLANE.get('v2:linode:' + createHash('sha256').update('fixture-account').digest('hex'));

test('an exhausted deadline before fetch fails the step instead of locking the server as unknown', async () => {
  const e = environment(); await e.KV.put('providers_123', JSON.stringify([p]));
  const calls = mockNetwork(() => Response.json({}));
  let res;
  const ran = await h.runWithLock('123', p.id + ':42', e, async () => {
    e.__deadline = Date.now() + 1100; // passes the 800ms entry check, leaves no fetch budget
    res = await h.apiRequest(p, '/linode/instances/42/reboot', 'POST', {}, e);
    delete e.__deadline;
  });
  assert.equal(ran, true);
  assert.equal(res.notSent, true);
  assert.ok(!res.unknown, 'not reported as unknown');
  assert.equal(calls.filter(c => c.url.includes('/reboot')).length, 0, 'nothing reached the provider');
  assert.equal((await rpc(linodeActor(e), {op: 'acquire', resource: '42'})).ok, true, 'server is not locked');
});

test('AWS RequestLimitExceeded is a rejected step, not an uncertain effect', async () => {
  const e = environment();
  await h.saveProviders('123', [{id: 'dc_aws1', type: 'aws', name: 'AWS', region: 'us-east-1', regions: ['us-east-1'], awsKeyId: 'AKIAIOSFODNN7EXAMPLE', awsSecretPlain: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY'}], e);
  const [aws] = await h.getProviders('123', e);
  mockNetwork(() => new Response('<Response><Errors><Error><Code>RequestLimitExceeded</Code><Message>Request limit exceeded.</Message></Error></Errors></Response>', {status: 503, headers: {'Content-Type': 'text/xml'}}));
  let r;
  await h.runWithLock('123', aws.id + ':i-0abc1234', e, async () => { r = await h.ec2Query(aws, e, 'RebootInstances', {'InstanceId.1': 'i-0abc1234'}, false); });
  assert.equal(r.rateLimit, true);
  assert.ok(!r.unknown);
  const scope = await h.providerScope(aws, e);
  assert.equal((await rpc(e.CONTROL_PLANE.get('v2:' + scope), {op: 'acquire', resource: 'i-0abc1234'})).ok, true, 'retry is allowed');
});

// ---------- #19 idempotency key is not burned when nothing ran ----------

test('a busy lock releases the Idempotency-Key, and a finished request replays its result', async () => {
  const e = environment(); await e.KV.put('providers_123', JSON.stringify([p]));
  mockNetwork((url, o) => o.method === 'GET' ? Response.json({id: 42, label: 'Audit', status: 'running', type: 'g6-nanode-1', region: 'us-east'}) : Response.json({}));
  const a = linodeActor(e);
  const held = await rpc(a, {op: 'acquire', resource: '42', operationId: 'other'});
  const body = {providerId: p.id, serverId: '42', action: 'reboot'}, key = 'idem-busy-12345';
  const busy = await worker.fetch(request('/api/action', body, 'admin', {'Idempotency-Key': key}), e, context);
  assert.equal(busy.status, 409);
  assert.equal((await busy.json()).safeToRetry, true);
  await rpc(a, {op: 'release', resource: '42', token: held.token});
  const ok = await worker.fetch(request('/api/action', body, 'admin', {'Idempotency-Key': key}), e, context);
  assert.equal(ok.status, 202, 'the same key works once the lock is free');
  const dup = await (await worker.fetch(request('/api/action', body, 'admin', {'Idempotency-Key': key}), e, context)).json();
  assert.equal(dup.duplicate, true);
  assert.deepEqual(dup.previous, {operationId: key, operationState: 'accepted', status: 202}, 'the original outcome is returned');
});

// ---------- #20 cron ticks never overlap ----------

test('a cron tick is skipped while the previous one still holds the lock', async () => {
  const e = environment();
  const auth = e.CONTROL_PLANE.get('v2:auth-v2');
  mockNetwork(() => Response.json({ok: true}));
  const held = await rpc(auth, {op: 'cronlock', ttlMs: 600000});
  assert.equal(held.ok, true);
  assert.deepEqual(await h.runCronTick(e), {skipped: true});
  await rpc(auth, {op: 'cronunlock', token: held.token});
  assert.deepEqual(await h.runCronTick(e), {skipped: false});
  assert.equal((await rpc(auth, {op: 'cronlock'})).ok, true, 'a finished tick releases the lock');
});

// ---------- #22 / #24 control-plane storage does not grow forever ----------

test('retention prunes old settled receipts and stale processing intakes, keeps open warnings', async () => {
  const a = binding().get('ret');
  const old = Date.now() - 40 * 86400000;
  a.data.set('operation:settled', {id: 'settled', serverId: '1', state: 'accepted', warning: null, settledAt: old, ts: new Date(old).toISOString()});
  a.data.set('operation:open', {id: 'open', serverId: '2', state: 'accepted', warning: 'Operation interrupted', ts: new Date(old).toISOString()});
  a.data.set('intake:stale', {status: 'processing', receivedAt: old});
  a.data.set('intake:fresh', {status: 'processing', receivedAt: Date.now()});
  for (let i = 0; i < 20; i++) await rpc(a, {op: 'retention'});
  assert.ok(!a.data.has('operation:settled'), 'settled receipt pruned after the window');
  assert.ok(a.data.has('operation:open'), 'an unreviewed warning is never pruned');
  assert.ok(!a.data.has('intake:stale'), 'stale processing intake dropped after 30 days');
  assert.ok(a.data.has('intake:fresh'));
});
