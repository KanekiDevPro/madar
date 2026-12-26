import { sha256Hex } from './security.js';
import { timelineIndexPrefix } from './timeline-index.js';

const LINK = 'aws-scope-link';
const MIGRATION = 'aws-scope-migration';
export const AWS_SCOPE_REGISTRY = 'aws-scope-registry';
const HASH = /^[a-f0-9]{64}$/;
const MAX_ROWS = 1000;
const MAX_BYTES = 512 * 1024;
const LEASE_MS = 45_000;
const encoder = new TextEncoder();

export const awsScopeName = value => typeof value === 'string' && value.startsWith('aws:') && HASH.test(value.slice(4));
const deny = reason => ({ok:false,reason});
const snapshotDigest = (plan,entries) => sha256Hex(JSON.stringify([plan,entries]));

export async function parseAwsScopePlan(raw) {
  let value;
  try { value = JSON.parse(raw || 'null'); } catch { return null; }
  const hashes = value?.legacyKeyHashes;
  if (!HASH.test(value?.accountFingerprint || '') || !Array.isArray(hashes) || !hashes.length || hashes.length > 8 ||
      hashes.some(hash => typeof hash !== 'string' || !HASH.test(hash) || hash === value.accountFingerprint) ||
      new Set(hashes).size !== hashes.length) return null;
  const target = 'aws:' + value.accountFingerprint;
  const sources = hashes.map(hash => 'aws:' + hash).sort();
  return {target,sources,fingerprint:value.accountFingerprint,id:await sha256Hex(JSON.stringify([target,sources]))};
}

function movable(key) {
  return key === 'billing-attempt' || key === 'legalhold' ||
    /^(operation|effect|protected|idem|audit|restore):/.test(key);
}

function derived(key) {
  return key === 'billing-cache' || key === 'janitor:retention';
}

async function readSource(tx) {
  const entries = [];
  let scanned = 0, bytes = 0, cursor;
  for (;;) {
    const page = await tx.list({limit:8,end:timelineIndexPrefix,...(cursor ? {startAfter:cursor} : {})});
    if (!page.size) return {ok:true,entries};
    for (const pair of page) {
      const [key] = pair;
      cursor = key;
      if (key === LINK) continue;
      if (++scanned > MAX_ROWS) return deny('migration-too-large');
      if (key.startsWith('lease:')) return deny('active-lease');
      if (derived(key)) continue;
      if (!movable(key)) return deny('unexpected-record');
      bytes += encoder.encode(JSON.stringify(pair)).length;
      if (bytes > MAX_BYTES) return deny('migration-too-large');
      entries.push(pair);
    }
  }
}

function mergeSnapshots(snapshots) {
  const rows = new Map();
  let bytes = 0;
  const counts = {receipts:0,uncertainties:0,protected:0,records:0};
  for (const snapshot of snapshots) {
    for (const [key,value] of snapshot.entries) {
      if (rows.has(key)) {
        const prior = rows.get(key);
        if (key === 'billing-attempt') rows.set(key,Math.max(prior,value));
        else if (key.startsWith('protected:') && prior && value) continue;
        else if (JSON.stringify(prior)!==JSON.stringify(value)) return deny('record-conflict');
        continue;
      }
      bytes += encoder.encode(JSON.stringify([key,value])).length;
      if (rows.size >= MAX_ROWS || bytes > MAX_BYTES) return deny('migration-too-large');
      rows.set(key,value);
      if (key.startsWith('operation:')) counts.receipts++;
      if (key.startsWith('effect:')) counts.uncertainties++;
      if (key.startsWith('protected:')) counts.protected++;
    }
  }
  counts.records = rows.size;
  return {ok:true,counts,entries:[...rows]};
}

export async function awsScopeRouting(tx) {
  const link = await tx.get(LINK);
  if (link) return {ok:false,reason:'aws-scope-moved',target:link.target};
  const migration = await tx.get(MIGRATION);
  if (migration && migration.phase!=='ready') return deny('aws-migration-pending');
  return null;
}

export async function awsMigrationStorage(tx, b, now, deliveryActive) {
  if (b.op==='aws-scope-registry') {
    if (b.enable===true) await tx.put(AWS_SCOPE_REGISTRY,true);
    return {ok:true,enabled:await tx.get(AWS_SCOPE_REGISTRY)===true};
  }
  if (b.op === 'aws-scope-locate') {
    const link = await tx.get(LINK);
    const state = await tx.get(MIGRATION);
    return {ok:true,target:link?.target || null,phase:state?.phase || null,plan:state?.plan || null,counts:state?.counts || null};
  }
  if (b.op === 'aws-scope-source') {
    if (!awsScopeName(b.target) || !HASH.test(b.plan || '')) return deny('invalid-plan');
    if (await tx.get(MIGRATION)) return deny('source-is-target');
    const existing = await tx.get(LINK);
    if (existing && (existing.target!==b.target || (b.action!=='adopt' && existing.plan!==b.plan))) return deny('scope-already-linked');
    if (b.action === 'preview') return readSource(tx);
    if (b.action === 'adopt') {
      if (existing) return {ok:true};
      if ((await tx.list({limit:1})).size) return deny('candidate-has-history');
      await tx.put(LINK,{target:b.target,plan:b.plan});
      return {ok:true};
    }
    if (!Number.isSafeInteger(b.until) || b.until<=now) return deny('migration-lease');
    if (b.action === 'thaw') {
      if (existing) await tx.delete(LINK);
      return {ok:true};
    }
    if (b.action !== 'freeze') return deny('invalid-action');
    const snapshot = await readSource(tx);
    if (deliveryActive()) return deny('active-delivery');
    if (snapshot.ok && !existing) await tx.put(LINK,{target:b.target,plan:b.plan});
    return snapshot;
  }

  if (!HASH.test(b.plan || '') || typeof b.run !== 'string' || !b.run) return deny('invalid-plan');
  const state = await tx.get(MIGRATION);
  if (state?.phase==='ready') return state.plan===b.plan ? {ok:true,phase:'ready',counts:state.counts} : deny('target-already-active');
  if (b.op === 'aws-scope-begin') {
    if (state?.phase==='pending' && state.plan!==b.plan) return deny('different-pending-plan');
    if (state?.until>now) return deny('migration-in-progress');
    if ((await tx.list({limit:2})).size > (state ? 1 : 0)) return deny('target-not-empty');
    const until = now + LEASE_MS;
    await tx.put(MIGRATION,{phase:'pending',plan:b.plan,run:b.run,until});
    return {ok:true,phase:'pending',until};
  }
  if (!state || state.plan!==b.plan || state.run!==b.run || state.until<=now) return deny('migration-lease');
  if (b.op === 'aws-scope-end') {
    // Keep a fence on the target for requests that resolved a source link
    // immediately before the abort removed it.
    await tx.put(MIGRATION,{phase:b.aborted===true ? 'aborted' : 'pending',plan:b.plan});
    return {ok:true};
  }
  if (b.op === 'aws-scope-commit') {
    if (!Array.isArray(b.entries) || b.entries.length>MAX_ROWS ||
        b.entries.some(pair=>!Array.isArray(pair)||pair.length!==2||typeof pair[0]!=='string'||!movable(pair[0])) ||
        encoder.encode(JSON.stringify(b.entries)).length>MAX_BYTES+MAX_ROWS+2) return deny('invalid-snapshot');
    if (await snapshotDigest(b.plan,b.entries)!==b.previewDigest) return deny('invalid-snapshot');
    for (const [key,value] of b.entries) await tx.put(key,value);
    await tx.put(MIGRATION,{phase:'ready',plan:b.plan,counts:b.counts});
    return {ok:true,phase:'ready',counts:b.counts};
  }
  return deny('invalid-op');
}

// One bounded migration at a time per destination. If the commit response is
// lost, leave source links intact until a retry can read the durable result.
export async function migrateAwsScope(plan, action, rpc, approvedPreview) {
  const target = await rpc(plan.target,{op:'aws-scope-locate'});
  if (!target.ok) return target;
  if (target.phase==='ready') return target.plan===plan.id && action!=='abort'
    ? {ok:true,phase:'ready',counts:target.counts} : deny('target-already-active');
  if (action==='abort' && (!target.phase || target.phase==='aborted')) return {ok:true,phase:'aborted'};
  const snapshots = async (sourceAction, until) => {
    const results = [];
    // Stay under the runtime's limit for simultaneous outbound connections.
    for (let start=0; start<plan.sources.length; start+=4) {
      const group = await Promise.all(plan.sources.slice(start,start+4).map(source =>
        rpc(source,{op:'aws-scope-source',action:sourceAction,target:plan.target,plan:plan.id,until})));
      results.push(...group);
    }
    return results;
  };
  const combine = results => results.find(result=>!result.ok) || mergeSnapshots(results);
  if (action!=='abort') {
    const preview = combine(await snapshots('preview',undefined));
    if (!preview.ok) return preview;
    const previewDigest=await snapshotDigest(plan.id,preview.entries);
    if (action==='preview') return {ok:true,phase:'preview',counts:preview.counts,sources:plan.sources.length,previewDigest};
    if (!HASH.test(approvedPreview || '')) return deny('preview-required');
    if (approvedPreview!==previewDigest) return deny('preview-changed');
  }
  const run = crypto.randomUUID();
  const targetCall = (op, extra = {}) => rpc(plan.target,{op,plan:plan.id,run,...extra});
  const started = await targetCall('aws-scope-begin');
  if (!started.ok) return started;
  if (started.phase==='ready') return action==='abort' ? deny('target-already-active') : started;
  const thaw = async () => {
    const results = await snapshots('thaw',started.until);
    const aborted = results.every(result=>result.ok);
    const ended = await targetCall('aws-scope-end',{aborted});
    return aborted && ended.ok;
  };
  if (action==='abort') return await thaw() ? {ok:true,phase:'aborted'} : deny('retry-abort');
  // Once a migration can activate, an unlinked key must be checked against
  // its STS account even after the temporary plan is removed.
  const registry = await rpc(AWS_SCOPE_REGISTRY,{op:'aws-scope-registry',enable:true});
  if (!registry.ok) {
    await targetCall('aws-scope-end');
    return registry;
  }
  const frozen = combine(await snapshots('freeze',started.until));
  if (!frozen.ok) return await thaw() ? frozen : deny('retry-abort');
  if (await snapshotDigest(plan.id,frozen.entries)!==approvedPreview) {
    return deny(await thaw() ? 'preview-changed' : 'retry-abort');
  }
  const result = await targetCall('aws-scope-commit',{entries:frozen.entries,counts:frozen.counts,previewDigest:approvedPreview});
  if (!result.ok) {
    if (result.reason==='invalid-snapshot' && await thaw()) return result;
    // Release only the runner lease. Never thaw after an ambiguous commit.
    await targetCall('aws-scope-end');
    return result;
  }
  return result;
}
