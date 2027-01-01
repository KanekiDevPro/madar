import {botLanguageKey} from './bot-i18n.js';
import {uncertainOperation,warningText} from './operation-messages.js';
import {serverMetadata} from './server-metadata.js';
import { awsMigrationStorage, awsScopeRouting } from './aws-scope-migration.js';
import { rateWindow } from './provider-cooldown.js';
import { compareTimelinePositions, indexedReceiptStorage, timelineIndexLimit, timelineIndexPrefix, timelineScope, timelineTime } from './timeline-index.js';
import { workspaceProfile } from './workspace-profile.js';
import { accountReportStorage } from './account-reports.js';

// ---------------------------------------------------------------------------
// Retention: bounded, expiry-driven pruning for records that carry their own
// expiry. This pass never removes safety evidence:
//   * `lease:` and `effect:` are cleared only by their own protocol
//     (release / recover / reconcile / ack);
//   * an `operation:` receipt is removable only when it is terminal, explicitly
//     reviewed, warning-free, unreferenced by a live lease and older than the
//     operation window, so unknown/accepted/dispatching receipts and any
//     receipt still awaiting operator review survive indefinitely;
//   * `audit:` entries are append-only evidence and are not pruned here.
// Each pass examines at most RETENTION_BUDGET_KEYS keys of a single prefix and
// persists its cursor, so a large namespace drains across successive cron ticks
// instead of inside one long storage transaction.
// ---------------------------------------------------------------------------
const RETENTION_BUDGET_KEYS = 200;
const STABLE_OBSERVED_STATES = new Set(['active','off','running','offline','stopped']);
function matchesOperatorGrant(grant,item,owner){
  return grant?.id===item.grantId&&grant?.owner===owner&&grant?.providerId===item.providerId&&
    grant?.scope===item.scope&&grant?.role==='operator';
}
export function hasReceiptReviewEvidence(rec) {
  const evidence=rec?.evidence;
  if(!rec?.checkedAt||!evidence?.kind)return false;
  if(rec.outcome==='succeeded'||rec.outcome==='failed')return !evidence.reason;
  return rec.outcome==='unknown'&&evidence.reason==='no-definitive-completion-proof'&&
    ['aws-instance','linode-instance','do-droplet'].includes(evidence.kind)&&
    STABLE_OBSERVED_STATES.has(evidence.state||evidence.status);
}
// The Durable Object storage caps a single `list()` at 1000 keys. Scans that
// must see EVERY record page through `listAll` below; anything less silently
// starves whatever lives past the first page (B02: delivery alarm and
// /warnings stopped at 1000 receipts).
const LIST_PAGE = 1000;
const LIST_CEILING = 50000;
const OPERATION_PREFIX = 'operation:';

function timelineEntry(receipt) {
  const stamp=timelineTime(receipt);
  const action=receipt.action||receipt.workflow||receipt.steps?.at(-1)?.action||'mutation';
  const state=receipt.state==='accepted'&&receipt.reconciliation?.outcome==='succeeded'?'succeeded':receipt.state||'unknown';
  return {id:receipt.id,providerId:receipt.providerId,serverId:String(receipt.serverId),
    action:String(action).slice(0,100),state,at:stamp===null?null:new Date(stamp).toISOString(),
    source:['panel','telegram'].includes(receipt.source)?receipt.source:null};
}

function encodeTimelineCursor(value) {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decodeTimelineCursor(cursor, scope) {
  if (typeof cursor !== 'string' || !/^[A-Za-z0-9_-]{1,3000}$/.test(cursor)) return null;
  try {
    const bytes = Uint8Array.from(atob(cursor.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
    const position = JSON.parse(new TextDecoder('utf-8', {fatal:true, ignoreBOM:true}).decode(bytes));
    if (position?.scope !== scope || typeof position.key !== 'string' || !position.key.startsWith(OPERATION_PREFIX)) return null;
    if (position.at !== null && (!Number.isSafeInteger(position.at) || Math.abs(position.at) > 8640000000000000)) return null;
    return position;
  } catch {
    return null;
  }
}

async function pageServerTimeline(tx, b, limit) {
  const userId = String(b.userId);
  const scope=await timelineScope(userId,b.providerId,b.serverId);
  const cursor = b.cursor === undefined ? null : decodeTimelineCursor(b.cursor, scope);
  if (b.cursor !== undefined && !cursor) return {ok:false, reason:'invalid-cursor'};
  const matches=row=>row?.id&&row.userId===userId&&row.providerId===b.providerId&&String(row.serverId)===b.serverId;
  const indexKey=timelineIndexPrefix+scope;
  const saved=await tx.get(indexKey);
  if(Array.isArray(saved)){
    const page=saved.filter(position=>!cursor||compareTimelinePositions(position,cursor)>0).slice(0,limit+1);
    const rows=await Promise.all(page.slice(0,limit).map(position=>tx.get(position.key)));
    if(rows.every(matches))return {ok:true,operations:rows.map(timelineEntry),complete:true,
      nextCursor:page.length>limit?encodeTimelineCursor({...page[limit-1],scope}):null};
  }
  const newest = [];
  const positions=[];
  let startAfter;
  let scanned = 0;
  let complete = false;
  // Receipts have random keys. Read bounded batches, retaining only the
  // newest page and one lookahead for the selected user, account and server.
  while (scanned < LIST_CEILING) {
    const batchSize = Math.min(LIST_PAGE, LIST_CEILING - scanned);
    const page = await tx.list({prefix:OPERATION_PREFIX, limit:batchSize, ...(startAfter ? {startAfter} : {})});
    for (const [key, row] of page) {
      startAfter = key;
      if (!matches(row)) continue;
      const entry = timelineEntry(row);
      const position = {at:entry.at === null ? null : Date.parse(entry.at), key};
      if(positions.length<=timelineIndexLimit)positions.push(position);
      if (cursor && compareTimelinePositions(position, cursor) <= 0) continue;
      const index = newest.findIndex(item => compareTimelinePositions(position, item.position) < 0);
      if (index !== -1) newest.splice(index, 0, {entry, position});
      else if (newest.length <= limit) newest.push({entry, position});
      if (newest.length > limit + 1) newest.pop();
    }
    scanned += page.size;
    if (page.size < batchSize) {
      complete = true;
      break;
    }
  }
  if (!complete) {
    const overflow = await tx.list({prefix:OPERATION_PREFIX, limit:1, startAfter});
    complete = overflow.size === 0;
  }
  if(complete&&positions.length&&positions.length<=timelineIndexLimit)await tx.put(indexKey,positions.sort(compareTimelinePositions));
  const operations = newest.slice(0, limit).map(item => item.entry);
  // If the scan was partial, unseen keys may belong anywhere in date order.
  const nextCursor = complete && newest.length > limit
    ? encodeTimelineCursor({...newest[limit - 1].position, scope})
    : null;
  return {ok:true, operations, nextCursor, complete};
}

/** Paginated, key-ordered scan of one prefix; ceiling only guards memory. */
async function listAll(tx, prefix, ceiling = LIST_CEILING) {
  const out = new Map();
  let startAfter = null;
  for (;;) {
    const rows = await tx.list({ prefix, limit: LIST_PAGE, ...(startAfter ? { startAfter } : {}) });
    for (const [k, v] of rows) out.set(k, v);
    if (rows.size < LIST_PAGE || out.size >= ceiling) break;
    startAfter = [...rows.keys()].at(-1);
  }
  return out;
}
const RETENTION_OPERATION_MS = 30 * 86400000;
const RETENTION_BILLING_ATTEMPT_MS = 7 * 86400000;
const RETENTION_INTAKE_MS = 7 * 86400000;
const RETENTION_RESTORE_MS = 90 * 86400000;
const RETENTION_WINDOW = {
  'idem:': (r, now) => Number.isFinite(r?.until) && r.until <= now,
  'deny:': (r, now) => Number.isFinite(r?.until) && r.until <= now,
  'pwd:': (r, now) => Number.isFinite(r?.exp) && r.exp <= now,
  'lb:': (r, now) => Number.isFinite(r?.exp) && r.exp <= now,
  'throttle:': (r, now) => Number.isFinite(r?.until) && r.until <= now,
  'billing-attempt': (r, now) => Number.isFinite(r) && now - r > RETENTION_BILLING_ATTEMPT_MS,
  // Completed intakes age out after 7 days. A `processing` record is evidence
  // of an interrupted handler; it is kept for the 30-day evidence window and
  // then dropped so the intake audit stops reporting it forever.
  'intake:': (r, now) => Number.isFinite(r?.receivedAt) && now - r.receivedAt > (r?.status === 'done' ? RETENTION_INTAKE_MS : RETENTION_OPERATION_MS),
  'restore:': (r, now) => Number.isFinite(r?.at) && now - r.at > RETENTION_RESTORE_MS,
};

/**
 * Old receipts that need nobody's attention any more: terminal and reviewed,
 * or an accepted single-request action that `settle` closed (no warning was
 * ever left open). Unreviewed evidence is never pruned, and live leases still
 * own their receipts.
 */
function expiredOperation(rec, now, liveOperationIds) {
  if (!rec || typeof rec !== 'object' || Array.isArray(rec)) return false;
  const settled = rec.state === 'accepted' && Number.isFinite(rec.settledAt) && !rec.warning;
  if (!settled) {
    if (!['succeeded', 'failed'].includes(rec.state)) return false;
    if (rec.reviewed !== true) return false;
    if (rec.warning) return false;
  }
  if (liveOperationIds.has(rec.id)) return false;
  const at = Date.parse(rec.dispatchedAt || rec.ts || rec.reviewedAt || '');
  return Number.isFinite(at) && now - at > RETENTION_OPERATION_MS;
}

async function retentionPreviewStep(tx, now) {
  // Preview: report exactly what a retention pass would delete, without
  // deleting anything. Bounded per prefix so large namespaces stay readable;
  // callers re-request to see the next page.
  const prefixes = [...Object.keys(RETENTION_WINDOW), 'operation:'];
  const hold = await tx.get('legalhold');
  if (hold && hold.enabled === true) {
    return { ok: true, legalHold: true, preview: { reason: 'legal-hold', prefixes: [] } };
  }
  const liveOperationIds = new Set([...(await listAll(tx, 'lease:')).values()].map(l => l?.operationId).filter(Boolean));
  const out = [];
  for (const prefix of prefixes) {
    const rows = await tx.list({ prefix, limit: RETENTION_BUDGET_KEYS });
    const expired = RETENTION_WINDOW[prefix];
    let deletable = 0;
    const sample = [];
    for (const [key, rec] of rows) {
      const removable = expired ? expired(rec, now) : expiredOperation(rec, now, liveOperationIds);
      if (removable) { deletable++; if (sample.length < 5) sample.push(key); }
    }
    out.push({ prefix, scanned: rows.size, deletable, sample, truncated: rows.size >= RETENTION_BUDGET_KEYS });
  }
  return { ok: true, legalHold: false, preview: { prefixes: out, totals: { deletable: out.reduce((a, p) => a + p.deletable, 0) } } };
}

async function retentionStep(tx, now) {
  // Legal hold freezes all retention pruning for this scope: evidence is kept
  // until the hold is explicitly lifted (see `legalhold` op).
  const hold = await tx.get('legalhold');
  if (hold && hold.enabled === true) return { ok: true, retention: { skipped: true, reason: 'legal-hold', by: hold.by || null } };
  const prefixes = [...Object.keys(RETENTION_WINDOW), 'operation:'];
  const saved = await tx.get('janitor:retention');
  const index = Number.isInteger(saved?.i) && saved.i >= 0 && saved.i < prefixes.length ? saved.i : 0;
  const prefix = prefixes[index];
  const startAfter = typeof saved?.cursor === 'string' && saved.cursor ? saved.cursor : null;
  const rows = await tx.list({ prefix, ...(startAfter ? {startAfter} : {}), limit: RETENTION_BUDGET_KEYS });
  const liveOperationIds = prefix === 'operation:'
    ? new Set([...(await listAll(tx, 'lease:')).values()].map(l => l?.operationId).filter(Boolean))
    : new Set();
  const expired = RETENTION_WINDOW[prefix];
  let scanned = 0, deleted = 0, cursor = startAfter;
  for (const [key, rec] of rows) {
    scanned++;
    cursor = key;
    const removable = expired ? expired(rec, now) : expiredOperation(rec, now, liveOperationIds);
    if (removable) { await tx.delete(key); deleted++; }
  }
  const finished = rows.size < RETENTION_BUDGET_KEYS;
  const nextIndex = finished ? (index + 1) % prefixes.length : index;
  await tx.put('janitor:retention', {i: nextIndex, cursor: finished ? null : cursor});
  return {ok: true, retention: {prefix, scanned, deleted, finished, next: prefixes[nextIndex]}};
}

// ---------------------------------------------------------------------------
// Durable notification delivery (outbox). Every operation warning carries its
// own delivery record, so an isolate restart cannot lose it. Attempts are
// bounded, spaced with exponential backoff plus jitter, and a permanent
// rejection (blocked bot, missing chat) is dead-lettered instead of being
// retried forever. Delivery never mutates provider state.
// ---------------------------------------------------------------------------
const DELIVERY_MIN_DELAY_MS = 60000;
const DELIVERY_MAX_DELAY_MS = 600000;
const DELIVERY_MAX_ATTEMPTS = 6;
const DELIVERY_ALARM_FLOOR_MS = 30000;
// حداکثر ارسالِ مجاز یک هشدار بدون ack در کل عمر آن؛ از کرون با
// env.DELIVERY_MAX_SENDS قابل تنظیم است. سقف تلاشِ خطا جدا است و در
// DELIVERY_MAX_ATTEMPTS محدود می‌شود.
const DELIVERY_DEFAULT_MAX_SENDS = 5;

function deliveryRecord(rec) { const d = rec?.notification; return d && typeof d === 'object' ? d : {}; }
function pendingDeliveryAt(rec) {
  if (!rec?.warning || rec.reviewed) return null;
  const d = deliveryRecord(rec);
  if (d.delivered === true || d.deadLettered === true) return null;
  return Number(d.nextAttemptAt || 0);
}
function pendingDelivery(rec, now) { const at = pendingDeliveryAt(rec); return at != null && at <= now; }
function earliest(a, b) { if (a == null) return b; if (b == null) return a; return Math.min(a, b); }

/** Telegram retry_after (seconds), or null when the body carries none. */
export function parseRetryAfterSeconds(body) {
  const m = String(body || '').match(/retry_after["']?\s*[:=]\s*(\d+)/i);
  const n = m ? Number(m[1]) : NaN;
  return Number.isFinite(n) && n >= 0 && n <= 3600 ? n : null;
}

/** Exponential backoff with jitter; a provider retry_after wins when present. */
export function deliveryDelayMs(attempts, retryAfterSeconds) {
  if (Number.isFinite(retryAfterSeconds)) return Math.min(DELIVERY_MAX_DELAY_MS, Math.max(1000, retryAfterSeconds * 1000));
  const base = DELIVERY_MIN_DELAY_MS * 2 ** Math.max(0, attempts - 1);
  return Math.min(DELIVERY_MAX_DELAY_MS, base + Math.floor(Math.random() * 15000));
}

/** A permanent rejection must stop retrying; anything else is transient. */
export function classifyDeliveryFailure(status, body) {
  const text = String(body || '').toLowerCase();
  if (Number(status) === 403) return 'permanent';
  if (/bot was blocked|user is deactivated|chat not found|bot can't initiate|bot was kicked|peer_id_invalid/.test(text)) return 'permanent';
  return 'transient';
}

// ---------------------------------------------------------------------------
// Backup / restore. The dump is a paged, key-sorted snapshot of the records
// this Durable Object owns. Two hard rules:
//   * credential material is never exported in a usable form and is never
//     written back (`pwd:` hashes and `lb:` bootstrap links are short-lived
//     and get reissued by a fresh login);
//   * a restore never invents keys outside the known prefixes and never writes
//     live safety markers (`lease:`/`effect:`), which only their own protocol
//     may create — otherwise a dump could silently clear an unknown state.
// Restore is create-only by default; overwriting needs an explicit mode.
// ---------------------------------------------------------------------------
const MANUAL_BACKUP_SCAN_MAX = 1000;
const SCHEDULED_BACKUP_SCAN_MAX = 4000;
const SCHEDULED_BACKUP_PAGE_SIZE = 16;
const SCHEDULED_BACKUP_ENTRY_BYTES_MAX = 8 * 1024 * 1024;
const BACKUP_PAGE_MAX = 500;
const BACKUP_ENTRY_MAX = 200;
const BACKUP_REDACT_PREFIXES = ['pwd:', 'lb:'];
// Old permissions or pending actions must never take effect after a restore.
// Keep them in the export for review and use a separate integrity digest.
const BACKUP_AUDIT_ONLY_PREFIXES = ['bot-access:', 'bot-requests:', 'bot-decisions:'];
// Live safety markers and restore bookkeeping are never part of a dump: their
// own protocol owns them, and writing them from an old file could hide an
// unknown state. They are counted so the operator knows what was left out.
const BACKUP_EXCLUDED_PREFIXES = ['lease:', 'effect:', 'restore:'];
const BACKUP_WRITE_BLOCKED = ['lease:', 'effect:', 'pwd:', 'lb:'];
const BACKUP_PREFIXES = ['operation:', 'effect:', 'lease:', 'idem:', 'deny:', 'pwd:', 'lb:', 'throttle:',
  'intake:', 'audit:', 'janitor:', 'migration:', 'restore:', 'billing-cache', 'billing-attempt', 'bot-favorites:',
  'protected:', 'workspace:', 'account-report:', ...BACKUP_AUDIT_ONLY_PREFIXES];
const LEGACY_BACKUP_LOCK = 'cron:lock';
const BACKUP_LEGAL_HOLD = 'legalhold';

async function digestOf(entries) {
  const bytes = new TextEncoder().encode(JSON.stringify(entries));
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(hash)].map(b => b.toString(16).padStart(2, '0')).join('');
}

function backupRedacted(key) { return BACKUP_REDACT_PREFIXES.some(p => key.startsWith(p)); }
function backupAuditOnly(key) { return BACKUP_AUDIT_ONLY_PREFIXES.some(p => key.startsWith(p)); }
function backupExcluded(key) { return BACKUP_EXCLUDED_PREFIXES.some(p => key.startsWith(p)); }
function backupEntry(key, value) {
  // Restore provenance belongs to this namespace, not the portable digest.
  if (key.startsWith(OPERATION_PREFIX) && value?.restoredWorkflow) {
    const receipt = { ...value };
    if (receipt.restoredWorkflow.originalState) receipt.state = receipt.restoredWorkflow.originalState;
    delete receipt.restoredWorkflow;
    return [key, receipt];
  }
  return [key, backupRedacted(key) ? {redacted:true, exp:Number.isFinite(value?.exp) ? value.exp : null} : value];
}
// The restore digest only covers entries the target can reproduce. Audit-only
// access and request records have a separate digest and credentials are redacted.
function restorableEntries(entries) {
  return entries.filter(([key, value]) => !backupAuditOnly(key) && value?.redacted !== true);
}
async function auditOnlyMetadata(entries) {
  const rows = entries.filter(([key]) => backupAuditOnly(key));
  return rows.length ? {count:rows.length, digest:await digestOf(rows)} : null;
}
function backupAllowed(key) { return key === BACKUP_LEGAL_HOLD || BACKUP_PREFIXES.some(p => key.startsWith(p)); }
function backupPrefixAllowed(prefix) { return prefix === BACKUP_LEGAL_HOLD || BACKUP_PREFIXES.includes(prefix); }
function validBackupHold(hold) {
  return hold?.enabled === true && typeof hold.by === 'string' && typeof hold.reason === 'string' && Number.isFinite(hold.at);
}
function validRedaction(value) {
  return value?.redacted === true && Object.keys(value).length === 2 && Object.hasOwn(value, 'exp') &&
    (value.exp === null || Number.isFinite(value.exp));
}

/** @param {{count:number,digest:string}|null} [auditOnly] */
export async function verifyBackupEntries(entries, count, restorable, digest, legacy = false, auditOnly = null) {
  if (!Array.isArray(entries) || entries.length !== count || entries.length > SCHEDULED_BACKUP_SCAN_MAX) return false;
  let previous = null;
  for (const entry of entries) {
    if (!Array.isArray(entry) || entry.length !== 2) return false;
    const [key, value] = entry;
    if (typeof key !== 'string' || backupExcluded(key)) return false;
    if (!backupAllowed(key) && !(legacy && key === LEGACY_BACKUP_LOCK)) return false;
    if (previous !== null && key <= previous) return false;
    if (backupRedacted(key) ? !validRedaction(value) : value?.redacted === true) return false;
    if (key === BACKUP_LEGAL_HOLD && !validBackupHold(value)) return false;
    previous = key;
  }
  const data = restorableEntries(entries);
  const actualAudit = await auditOnlyMetadata(entries);
  if (actualAudit ? actualAudit.count !== auditOnly?.count || actualAudit.digest !== auditOnly?.digest : auditOnly != null) return false;
  return data.length === restorable && await digestOf(data) === digest;
}

async function backupSnapshot(tx, prefix) {
  const rows = await tx.list({prefix, end:timelineIndexPrefix, limit: MANUAL_BACKUP_SCAN_MAX});
  const truncated = rows.size === MANUAL_BACKUP_SCAN_MAX &&
    (await tx.list({prefix, end:timelineIndexPrefix, limit:1, startAfter:[...rows.keys()].at(-1)})).size > 0;
  const all = [...rows.keys()].sort();
  const keys = all.filter(key => backupAllowed(key) && !backupExcluded(key));
  const entries = keys.map(key => backupEntry(key, rows.get(key)));
  return {keys, entries, excluded: all.length - keys.length, truncated};
}

async function backupPage(tx, b) {
  const prefix = String(b.prefix || '');
  if (prefix && !backupPrefixAllowed(prefix)) return {ok:false, reason:'invalid-prefix'};
  const pageSize = Math.max(1, Math.min(BACKUP_PAGE_MAX, Number(b.pageSize) || BACKUP_ENTRY_MAX));
  const page = Math.max(0, Math.min(9999, Number(b.page) || 0));
  const snap = await backupSnapshot(tx, prefix);
  const entries = snap.entries.slice(page * pageSize, page * pageSize + pageSize);
  const auditOnly = await auditOnlyMetadata(entries);
  return {ok:true, prefix, page, pageSize, total: snap.keys.length, excluded: snap.excluded, truncated: snap.truncated,
    done: (page + 1) * pageSize >= snap.keys.length, redacted: entries.filter(([, v]) => v?.redacted === true).length,
    entries, digest: await digestOf(restorableEntries(entries)), ...(auditOnly ? {auditOnly} : {})};
}

async function backupDigest(tx, b, includeEntries = false) {
  const prefix = String(b.prefix || '');
  if (prefix && !backupPrefixAllowed(prefix)) return {ok:false, reason:'invalid-prefix'};
  const entries = [];
  const encoder = new TextEncoder();
  let scanned = 0, excluded = 0, bytes = 2; // The JSON array brackets.
  let startAfter;
  for (;;) {
    // A one-row lookahead distinguishes an exact fit from a partial snapshot.
    // Small pages avoid materializing many large values at once.
    const limit = Math.min(SCHEDULED_BACKUP_PAGE_SIZE, SCHEDULED_BACKUP_SCAN_MAX - scanned + 1);
    const rows = await tx.list({prefix, startAfter, limit, end:timelineIndexPrefix, noCache:true});
    for (const [key, value] of rows) {
      startAfter = key;
      if (++scanned > SCHEDULED_BACKUP_SCAN_MAX) return {ok:false, reason:'snapshot-record-limit', truncated:true};
      if (!backupAllowed(key) || backupExcluded(key)) {
        excluded++;
        continue;
      }
      const entry = backupEntry(key, value);
      bytes += encoder.encode(JSON.stringify(entry)).byteLength + (entries.length ? 1 : 0);
      if (bytes > SCHEDULED_BACKUP_ENTRY_BYTES_MAX) return {ok:false, reason:'snapshot-byte-limit', truncated:true};
      entries.push(entry);
    }
    if (rows.size < limit) break;
  }
  // Storage cursors use UTF-8 ordering. Keep the JS string order of existing
  // snapshots for verification and stable digests.
  entries.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  const data = restorableEntries(entries);
  const auditOnly = await auditOnlyMetadata(entries);
  return {ok:true, prefix, count: entries.length, restorable: data.length, excluded, truncated:false,
    digest: await digestOf(data), ...(auditOnly ? {auditOnly} : {}), ...(includeEntries ? {entries} : {})};
}

async function restoreEntries(tx, b, now) {
  const entries = Array.isArray(b.entries) ? b.entries : null;
  if (!entries) return {ok:false, reason:'invalid-entries'};
  if (entries.length > BACKUP_ENTRY_MAX * 3) return {ok:false, reason:'too-many-entries'};
  const apply = b.apply === true;
  const mode = b.mode === 'replace' ? 'replace' : 'create';
  let created = 0, skipped = 0, rejected = 0;
  const conflicts = [];
  const pending = new Map(); // Preview must see earlier rows in this same import too.
  for (const pair of entries) {
    if (!Array.isArray(pair) || pair.length !== 2 || typeof pair[0] !== 'string' || !pair[0]) { rejected++; continue; }
    const key = pair[0];
    const value = pair[1];
    // Audit-only and redacted rows are expected in exports and skipped.
    // Direct writes of credentials and live safety markers are rejected.
    if (key === LEGACY_BACKUP_LOCK || backupAuditOnly(key) || value?.redacted === true) { skipped++; continue; }
    if (!backupAllowed(key) || BACKUP_WRITE_BLOCKED.some(p => key.startsWith(p))) { rejected++; continue; }
    if (key === BACKUP_LEGAL_HOLD && !validBackupHold(value)) { rejected++; continue; }
    const denial = key.startsWith('deny:');
    if (denial && (!key.slice(5).trim() || !Number.isSafeInteger(value?.until) || value.until < 0)) {
      rejected++;
      continue;
    }
    const existing = pending.has(key) ? pending.get(key) : await tx.get(key);
    const exists = existing !== undefined && existing !== null;
    const receipt = key.startsWith(OPERATION_PREFIX);
    if (exists && (mode !== 'replace' || (key === BACKUP_LEGAL_HOLD && existing.enabled === true) ||
        (denial && existing.until >= value.until) ||
        (receipt && existing.warning && !existing.reviewed))) {
      skipped++;
      if (conflicts.length < 20) conflicts.push(key);
      continue;
    }
    // A receipt is historical evidence, never authorization to replay a plan.
    let restored = value;
    if (receipt && value?.workflow === 'resize') {
      const inFlight = !value.reviewed && value.warning && ['dispatching','accepted'].includes(value.state);
      restored = { ...value, restoredWorkflow: { pending: true } };
      if (inFlight) {
        // Leases are never imported. Preserve the portable state for digest
        // verification until the first fresh, explicit inspection.
        restored.restoredWorkflow.originalState = value.state;
        restored.state = 'unknown';
      }
    }
    pending.set(key, restored);
    if (apply) await tx.put(key, restored);
    created++;
  }
  if (apply) await tx.put('restore:' + String(now).padStart(16, '0') + ':' + crypto.randomUUID(), {at: now, mode, created, skipped, rejected, source: String(b.source || 'api').slice(0, 64)});
  return {ok:true, applied: apply, mode, created, skipped, rejected, conflicts};
}

async function appendAuditEntry(tx, userId, entry, now) {
  const prefix = 'audit:' + userId + ':';
  const id = String(now).padStart(16, '0') + ':' + crypto.randomUUID();
  await tx.put(prefix + id, entry);
  const keys = [...(await listAll(tx, prefix)).keys()];
  for (const key of keys.slice(0, Math.max(0, keys.length - 200))) await tx.delete(key);
}

// All state changes below occur in a storage transaction; KV is never authoritative.
// Each operator's registered inventory has its own actor. Store only completed
// read times and connection scopes, so a failed read cannot resurrect a server.
async function updateInventoryFreshness(tx, input) {
  const registered = new Set(input.registered);
  const stored = await tx.get('inventory-complete') || [];
  const entries = new Map(stored.map(item => [item.id, item]));
  let changed = false;
  for (const item of stored) {
    if (!registered.has(item.id) && item.at < input.startedAt) {
      entries.delete(item.id);
      changed = true;
    }
  }
  const lastComplete = {};
  for (const read of input.reads) {
    if (!registered.has(read.id)) continue;
    let latest = entries.get(read.id);
    if (Number.isSafeInteger(read.completeAt) && read.completeAt > (latest?.at || 0)) {
      latest = {id:read.id, scope:read.scope, group:read.group || null, at:read.completeAt};
      entries.set(read.id, latest);
      changed = true;
    }
    const sameConnection = latest && latest.scope === read.scope && (!read.group || !latest.group || latest.group === read.group);
    lastComplete[read.id] = sameConnection ? latest.at : null;
  }
  if (changed) await tx.put('inventory-complete', [...entries.values()]);
  return {ok:true, lastComplete};
}

export class ControlPlane {
  constructor(state, env = {}) { this.state = state; this.env = env; }
  deliveryActive = false;
  async alarm() {
    if (this.deliveryActive) return;
    this.deliveryActive = true;
    try {
      if (await this.state.storage.transaction(tx => awsScopeRouting(tx))) return;
      await this.processAlarm();
    } finally {
      this.deliveryActive = false;
    }
  }
  async processAlarm() {
    await this.fetch(new Request('https://control/', {method:'POST',body:JSON.stringify({op:'recover'})}));
    const rows = await this.state.storage.transaction(tx => listAll(tx, 'operation:'));
    const now = Date.now();
    let nextAt = null;
    for (const [key, snapshot] of rows) {
      if (!pendingDelivery(snapshot, now)) {
        const due = pendingDeliveryAt(snapshot);
        if (due != null) nextAt = earliest(nextAt, due);
        continue;
      }
      // An earlier send can yield to a review or a completed workflow. A
      // live lease also carries a provisional warning between provider calls.
      const {rec, lease} = await this.state.storage.transaction(async tx => ({
        rec: await tx.get(key), lease: await tx.get('lease:' + snapshot.serverId)
      }));
      if (!pendingDelivery(rec, now)) continue;
      if (lease?.operationId === rec.id && lease?.until > now) {
        nextAt = earliest(nextAt, lease.until);
        continue;
      }
      const delivery = deliveryRecord(rec);
      const attempts = Number(delivery.attempts || 0) + 1;
      const base = {attempts, lastAttemptAt: now};
      const extraChats = String(this.env.DELIVERY_CHAT_IDS || '').split(',').map(s => s.trim()).filter(Boolean);
      const chats = [...new Set([String(rec.userId || ''), ...extraChats])].filter(Boolean);
      const webhookUrl = String(this.env.DELIVERY_WEBHOOK_URL || '').trim();
      if ((!this.env.BOT_TOKEN || !rec.userId) && !webhookUrl) {
        // A configuration gap is not a delivery failure: keep the warning and
        // retry slowly instead of dead-lettering it for a missing token.
        const next = now + DELIVERY_MAX_DELAY_MS;
        await this.markDelivery(key, {...base, nextAttemptAt: next, lastError: 'no-bot-token'});
        nextAt = earliest(nextAt, next);
        continue;
      }
      // Multi-channel fan-out (FINDINGS row 02): primary Telegram chat, extra
      // chats and an optional webhook share one backoff and ONE sends counter,
      // so the watchdog cap spans every channel. Channels settle INDEPENDENTLY:
      // a delivered or dead-lettered channel is never re-sent while the others
      // retry.
      const priorChannels = (delivery.channels && typeof delivery.channels === 'object') ? delivery.channels : {};
      const priorTg = Array.isArray(priorChannels.telegram) ? priorChannels.telegram : [];
      const settled = entry => !!(entry && (entry.delivered || entry.deadLettered));
      const tgEntry = c => channels.telegram.find(x => x && String(x.chatId) === String(c));
      const chatTargets = chats.filter(c => !settled(priorTg.find(x => x && String(x.chatId) === String(c))));
      const webhookPending = !!webhookUrl && !settled(priorChannels.webhook);
      let sends = 0, lastError = '', firstMessageId = delivery.messageId ?? priorTg.find(x => x?.delivered)?.messageId ?? null;
      const channels = { telegram: [...priorTg], webhook: priorChannels.webhook || null };
      const upsert = entry => { const i = channels.telegram.findIndex(x => x && String(x.chatId) === String(entry.chatId)); if (i >= 0) channels.telegram[i] = entry; else channels.telegram.push(entry); };
      const warning = warningText(rec.warning, rec.serverId);
      if (this.env.BOT_TOKEN) {
        for (const chatId of chatTargets) {
          sends++;
          let en = false;
          try { en = (await this.env.KV?.get(botLanguageKey(chatId))) === 'en'; }
          catch { /* Keep delivering alerts if the language preference is unavailable. */ }
          const textBody = [
            '⚠️ ' + warningText(rec.warning, rec.serverId, en),
            (en ? 'Receipt: ' : 'رسید: ') + rec.id,
            (en ? 'Account: ' : 'حساب: ') + (rec.providerId || (en ? 'unknown' : 'نامشخص')),
            ...(rec.serverId === 'create' ? [] : [(en ? 'Server ID: ' : 'شناسهٔ سرور: ') + rec.serverId])
          ].join('\n');
          try {
            const response = await fetch(`https://api.telegram.org/bot${this.env.BOT_TOKEN}/sendMessage`, {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({chat_id:chatId,text:textBody}),signal:AbortSignal.timeout(8000)});
            // Telegram echoes the original text and chat metadata. Truncating
            // the acknowledgment before parsing turns success into a retry.
            const body = await response.text();
            let data = null;
            try { data = JSON.parse(body); } catch { /* non-JSON body */ }
            if (response.ok && data?.ok === true && Number.isSafeInteger(data.result?.message_id) && data.result.message_id >= 0) {
              firstMessageId = firstMessageId ?? data.result.message_id;
              upsert({chatId, delivered: true, messageId: data.result.message_id});
            } else {
              const permanent = classifyDeliveryFailure(response.status, body.slice(0, 500)) === 'permanent';
              upsert({chatId, deadLettered: permanent});
              lastError = body.slice(0, 200);
            }
          } catch (e) {
            upsert({chatId, error: 'network'});
            lastError = String(e?.message || 'network').slice(0, 200);
          }
          // Persist success before yielding to a slower target. If the
          // isolate restarts mid-round, only unfinished channels remain.
          if (tgEntry(chatId)?.delivered && (chatId !== chatTargets.at(-1) || webhookPending)) {
            await this.markDelivery(key, {...base, sends: Number(delivery.sends || 0) + sends, messageId:firstMessageId, channels});
          }
        }
      }
      if (webhookPending) {
        sends++;
        try {
          const payload = JSON.stringify({ warning, operationId: rec.id, providerId: rec.providerId || null, serverId: rec.serverId, userId: rec.userId });
          const headers = { 'Content-Type': 'application/json' };
          const secret = String(this.env.DELIVERY_WEBHOOK_SECRET || '').trim();
          if (secret) {
            const cryptoKey = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
            const sig = await crypto.subtle.sign('HMAC', cryptoKey, new TextEncoder().encode(payload));
            headers['X-Madar-Signature'] = [...new Uint8Array(sig)].map(b => b.toString(16).padStart(2, '0')).join('');
          }
          const response = await fetch(webhookUrl, { method: 'POST', headers, body: payload, signal: AbortSignal.timeout(8000) });
          if (response.ok) {
            channels.webhook = { delivered: true };
          } else {
            const body = (await response.text()).slice(0, 500);
            const permanent = classifyDeliveryFailure(response.status, body) === 'permanent';
            channels.webhook = { deadLettered: permanent };
            lastError = body.slice(0, 200);
          }
        } catch (e) {
          channels.webhook = { error: 'network' };
          lastError = String(e?.message || 'network').slice(0, 200);
        }
      }
      // Every real send is counted so the cron watchdog can cap how many
      // times an un-acknowledged warning may reach any channel at all.
      const totalSends = Number(delivery.sends || 0) + sends;
      const allSettled = chats.every(c => settled(tgEntry(c))) && (!webhookUrl || settled(channels.webhook));
      const anyDelivered = chats.some(c => tgEntry(c) && tgEntry(c).delivered) || !!(channels.webhook && channels.webhook.delivered);
      if (allSettled) {
        await this.markDelivery(key, anyDelivered
          ? {...base, delivered: true, sends: totalSends, messageId: firstMessageId, channels, nextAttemptAt: null, lastError: null}
          : {...base, deadLettered: true, reason: 'permanent', sends: totalSends, channels, nextAttemptAt: null, lastError});
        continue;
      }
      if (attempts >= DELIVERY_MAX_ATTEMPTS) {
        await this.markDelivery(key, {...base, deadLettered: true, reason: 'attempts-exhausted', sends: totalSends, channels, nextAttemptAt: null, lastError});
        continue;
      }
      const delay = deliveryDelayMs(attempts, parseRetryAfterSeconds(lastError));
      const next = now + delay;
      await this.markDelivery(key, {...base, sends: totalSends, channels, nextAttemptAt: next, lastError});
      nextAt = earliest(nextAt, next);
    }
    const leases=await this.state.storage.transaction(tx=>tx.list({prefix:'lease:'}));
    // Wake at the earliest pending delivery, but never spin: the alarm has a floor.
    const schedule = [leases.size ? now + 180000 : null, nextAt].filter(v => v != null).sort((a, b) => a - b)[0];
    if (schedule != null) await this.state.storage.setAlarm(Math.max(now + DELIVERY_ALARM_FLOOR_MS, schedule));
  }
  async markDelivery(key, patch) {
    await this.state.storage.transaction(async tx => {
      const current = await tx.get(key);
      if (!current) return;
      await tx.put(key, {...current, notification: {...deliveryRecord(current), ...patch}});
    });
  }

  async fetch(request) {
    let b;
    try { b = await request.json(); } catch { return Response.json({ ok: false, reason: 'invalid-json' }, { status: 400 }); }
    if (!b || typeof b !== 'object' || Array.isArray(b) || typeof b.op !== 'string') return Response.json({ok:false,reason:'invalid-body'},{status:400});
    const now = Date.now();
    const result = await this.state.storage.transaction(async storage => {
      const tx=indexedReceiptStorage(storage);
      if (b.op.startsWith('aws-scope-')) return awsMigrationStorage(tx,b,Date.now(),()=>this.deliveryActive);
      if (b.op==='provider-rate') return rateWindow(tx,now,b.until);
      const routing = await awsScopeRouting(tx);
      if (routing) return routing;
      if (b.op==='server-meta') return serverMetadata(tx,b,now);
      if (b.op==='workspace-profile') return workspaceProfile(tx,b);
      if (b.op==='account-report') return accountReportStorage(tx,b,now);
      if (b.op === 'inventory-freshness') return updateInventoryFreshness(tx, b);
      if (b.op === 'panel-prefs') {
        const key = 'panel-preferences';
        const stored = await tx.get(key);
        if (b.action === 'read') return { ok:true, record:stored || null };
        if (!['save','reset'].includes(b.action)) return { ok:false, reason:'invalid-action' };
        if ((b.revision ?? '0') !== (stored?.revision ?? '0')) return { ok:false, reason:'revision-conflict' };
        const reset = b.action === 'reset';
        const current = stored?.prefs ?? b.legacy;
        const prefs = reset ? { density:'comfortable', views:[] } : { ...current, ...b.patch };
        const record = { prefs, updatedAt:reset ? null : new Date(now).toISOString(), revision:crypto.randomUUID() };
        await tx.put(key, record);
        return { ok:true, record };
      }
      const resource = String(b.resource || 'account');
      const leaseKey = 'lease:' + resource;
      const effectKey = 'effect:' + resource;
      if (b.op==='resource-protection-list') {
        return {ok:true,ids:[...(await listAll(tx,'protected:')).keys()].map(key=>key.slice(10))};
      }
      if (b.op === 'resourceprotection') {
        if(!/^(?:[0-9]{1,64}|i-[0-9a-f]{8,17})$/i.test(resource))return {ok:false,reason:'invalid-resource'};
        const key='protected:'+resource;
        const previous=await tx.get(key);
        if(b.enabled==null)return {ok:true,enabled:!!previous};
        if(typeof b.enabled!=='boolean')return {ok:false,reason:'invalid-protection'};
        const lease=await tx.get(leaseKey);
        if(lease&&lease.until>now)return {ok:false,reason:'busy'};
        if(b.enabled)await tx.put(key,{enabledAt:now,userId:String(b.userId)});
        else await tx.delete(key);
        return {ok:true,enabled:b.enabled,changed:!!previous!==b.enabled};
      }
      if (b.op === 'acquire') {
        const effect = await tx.get(effectKey);
        if (effect) return { ok: false, reason: effect.kind, effect };
        if(await tx.get('protected:'+resource))return {ok:false,reason:'protected'};
        const old = await tx.get(leaseKey);
        if (old && old.until > now) return { ok: false, reason: 'busy' };
        if (old?.dispatched || old?.needsReview) {
          await tx.put(effectKey, { kind: 'uncertain', at: now, operationId: old.operationId });
          return { ok: false, reason: 'uncertain' };
        }
        // A restored namespace has durable receipts but no in-memory lock, so
        // the marker is re-derived from them: an unreviewed warning on this
        // resource still blocks mutation after a restore instead of silently
        // unlocking. Only an explicit /ack clears it.
        for (const [, rec] of await listAll(tx, 'operation:')) {
          if (!rec?.warning || rec.reviewed || String(rec.serverId) !== resource) continue;
          // A provider-accepted or rejected create is not uncertainty: only a
          // receipt with no provider response (unknown) may wedge 'create'.
          if (resource === 'create' && rec.state !== 'unknown') continue;
          const marker = { kind: 'uncertain', at: now, operationId: rec.id };
          await tx.put(effectKey, marker);
          return { ok: false, reason: 'uncertain', effect: marker };
        }
        const token = crypto.randomUUID();
        await tx.put(leaseKey, { token, until: now + 180000, operationId: b.operationId || token });
        return { ok: true, token };
      }
      if (b.op === 'guard' || b.op === 'dispatch' || b.op === 'renew') {
        const lease = await tx.get(leaseKey);
        if (!lease || lease.token !== b.token || lease.until < now + 5000) return { ok: false, reason: 'lease' };
        if (await tx.get(effectKey)) return { ok: false, reason: 'uncertain' };
        if (b.op === 'dispatch') {
          if(lease.dispatched)return {ok:false,reason:'step-in-flight'};
          const id=lease.operationId, key='operation:'+id;
          const prior=await tx.get(key)||{id,userId:String(b.userId||''),serverId:resource,steps:[],...(b.source==='telegram'?{source:'telegram'}:{})};
          const step={action:String(b.step?.action||'mutation'),target:String(b.step?.target||resource),state:'dispatching',at:now};
          const warning=String(b.step?.warning||uncertainOperation(resource));
          await tx.put(key,{...prior,providerId:b.providerId||prior.providerId,userId:String(b.userId||prior.userId||''),id,steps:[...(prior.steps||[]),step],warning,state:'dispatching',reviewed:false});
          await tx.put(leaseKey,{...lease,dispatched:true,needsReview:true});
        }
        if (b.op === 'renew') await tx.put(leaseKey, { ...lease, until: now + 180000 });
        return { ok: true };
      }
      if (b.op === 'release') {
        const lease = await tx.get(leaseKey);
        if (lease?.token === b.token) {
          if(lease.dispatched && !await tx.get(effectKey)) await tx.put(effectKey,{kind:'uncertain',at:now,operationId:lease.operationId});
          const key='operation:'+lease.operationId,rec=await tx.get(key);
          if(rec && lease.dispatched)await tx.put(key,{...rec,state:'unknown',steps:(rec.steps||[]).map(s=>s.state==='dispatching'?{...s,state:'unknown'}:s)});
          await tx.delete(leaseKey);
        }
        return { ok: true };
      }
      if (b.op === 'pending') {
        // Accepted provider effects are tracked in receipts, not installation-wide blockers.
        const lease = await tx.get(leaseKey);
        if (lease?.token !== b.token) return {ok:false,reason:'lease'};
        const key='operation:'+lease.operationId,rec=await tx.get(key);
        if(rec){const steps=[...(rec.steps||[])];const step=steps.at(-1);if(step)steps[steps.length-1]={...step,state:b.rejected?'failed':'accepted',receipt:b.receipt||null};await tx.put(key,{...rec,steps,state:b.rejected?'failed':'accepted',warning:b.rejected&&steps.every(s=>s.state==='failed')?null:rec.warning});}
        await tx.put(leaseKey, { ...lease, dispatched: false });
        return { ok: true };
      }
      if (b.op === 'settle') {
        // The caller finished a single-request workflow (reboot, power,
        // destroy, rename) and the provider accepted every step: there is no
        // later step left that could leave the server offline, so the
        // receipt's warning is cleared instead of being turned into a lock by
        // recover. Anything not fully accepted stays exactly as it is.
        const lease = await tx.get(leaseKey);
        if (!lease || lease.token !== b.token || lease.dispatched) return { ok: false, reason: 'lease' };
        if (await tx.get(effectKey)) return { ok: false, reason: 'uncertain' };
        const key = 'operation:' + lease.operationId, rec = await tx.get(key);
        const steps = rec?.steps || [];
        if (!rec || rec.state !== 'accepted' || !steps.length || !steps.every(s => s.state === 'accepted')) return { ok: true, settled: false };
        await tx.put(key, { ...rec, warning: null, settledAt: now });
        await tx.put(leaseKey, { ...lease, needsReview: false });
        return { ok: true, settled: true };
      }
      if (b.op === 'recover') {
        for(const [key,lease] of await listAll(tx,'lease:')) {
          if(lease.until>now)continue;
          if(lease.dispatched||lease.needsReview){
            const resource=key.slice(6);
            // An expired create lease without a dispatched step means the
            // provider already answered (pending received): not uncertainty.
            if(resource==='create'&&!lease.dispatched){await tx.delete(key);continue;}
            await tx.put('effect:'+resource,{kind:'uncertain',at:now,operationId:lease.operationId});const opKey='operation:'+lease.operationId,rec=await tx.get(opKey);if(rec&&!['succeeded','failed'].includes(rec.state))await tx.put(opKey,{...rec,state:'unknown',steps:(rec.steps||[]).map(s=>s.state==='dispatching'?{...s,state:'unknown'}:s)});}
          await tx.delete(key);
        }
        for(const [key,rec] of await listAll(tx,'operation:')) {
          const active=await tx.get('lease:'+rec.serverId);
          if(!active&&!rec.reviewed&&rec.warning&&rec.state==='accepted'&&rec.serverId!=='create'){await tx.put(key,{...rec,state:'unknown'});await tx.put('effect:'+rec.serverId,{kind:'uncertain',at:now,operationId:rec.id});}
        }
        return {ok:true};
      }
      if (b.op === 'reconcile') {
        const key='operation:'+b.id,rec=await tx.get(key);
        if(!rec)return {ok:true,operation:null};
        if(rec.userId&&String(b.userId)!==rec.userId)return {ok:false,reason:'owner'};
        // Restore can race a cron tick which already read the old receipt.
        if (b.resume === true && rec.restoredWorkflow) return {ok:false,reason:'restored-workflow'};
        // Keep the receipt ineligible for cron even after a fresh observation.
        const review = rec.restoredWorkflow ? {restoredWorkflow:{pending:false}} : {};
        const outcome=b.outcome||'unknown',reconciliation={outcome,checkedAt:new Date(now).toISOString(),evidence:b.evidence||null};
        const steps=Array.isArray(b.steps)?b.steps:rec.steps;
        if(rec.state==='unknown'||rec.reviewed){
          let updated={...rec,...review,reconciliation,steps};
          if (b.resume === true) {
            const eff = await tx.get(effectKey);
            if (eff && eff.operationId === rec.id) await tx.delete(effectKey);
            updated = { ...updated, reviewed: true, reviewedAt: now, reviewedBy: 'evidence-resume', ...(outcome === 'succeeded' ? { warning: null } : {}) };
          }
          await tx.put(key,updated);return {ok:true,operation:updated};
        }
        const nextState=outcome==='failed'?'failed':rec.state;
        const warning=outcome==='succeeded'||(outcome==='failed'&&steps?.every(s=>s.state==='failed'))?null:rec.warning;
        const updated={...rec,...review,state:nextState,warning,reconciliation,steps};
        await tx.put(key,updated);
        if (b.resume === true) {
          // Evidence-gated workflow continuation (FINDINGS 36/02): the caller
          // proved every EXECUTED step through direct read-only provider
          // observations. This operation's own wedge is released with the
          // evidence recorded (reviewedBy: evidence-resume); a later dispatch
          // re-opens review if the continuation runs into trouble again. An
          // effect marker belonging to a different operation is never touched.
          const eff = await tx.get(effectKey);
          if (eff && eff.operationId === rec.id) await tx.delete(effectKey);
          await tx.put(key, { ...updated, reviewed: true, reviewedAt: now, reviewedBy: 'evidence-resume', ...(outcome === 'succeeded' ? { warning: null } : {}) });
        }
        if((outcome==='succeeded'||(outcome==='failed'&&steps?.every(s=>s.state==='failed')))&&rec.serverId){
          const lk='lease:'+rec.serverId,lease=await tx.get(lk);
          if(lease?.operationId===rec.id&&!lease.dispatched)await tx.put(lk,{...lease,needsReview:false});
        }
        return {ok:true,operation:updated};
      }
      if (b.op === 'warnings') {
        const rows=await listAll(tx,'operation:');
        return {ok:true,warnings:[...rows.values()].filter(r=>r.warning&&!r.reviewed&&r.userId===String(b.userId)).map(r=>{const d=deliveryRecord(r);return {id:r.id,providerId:r.providerId,serverId:r.serverId,state:r.state,warning:warningText(r.warning,r.serverId),read:r.panelRead?.[b.role]===true,notification:{delivered:d.delivered===true,messageId:d.messageId??null,attempts:Number(d.attempts||0),deadLettered:d.deadLettered===true,reason:d.reason||null,nextAttemptAt:d.nextAttemptAt??null,lastError:d.lastError||null}}})};
      }
      if (b.op === 'panelread') {
        const key = 'operation:' + b.operationId;
        const receipt = await tx.get(key);
        if (!receipt || (receipt.userId && receipt.userId !== String(b.userId)) ||
            (receipt.providerId && receipt.providerId !== b.providerId) ||
            String(receipt.serverId) !== resource || !['admin','viewer'].includes(b.role)) {
          return {ok:false,reason:'receipt-not-found'};
        }
        if (receipt.panelRead?.[b.role] !== true) {
          await tx.put(key,{...receipt,panelRead:{...receipt.panelRead,[b.role]:true}});
        }
        return {ok:true,read:true};
      }
      if (b.op === 'uncertain') {
        const lease=await tx.get(leaseKey),id=b.operationId||lease?.operationId||null;
        const key='operation:'+id,rec=await tx.get(key);if(rec)await tx.put(key,{...rec,state:'unknown',steps:(rec.steps||[]).map(s=>s.state==='dispatching'?{...s,state:'unknown'}:s)});
        await tx.put(effectKey, { kind: 'uncertain', at: now, operationId: id });
        return { ok: true };
      }
      if (b.op === 'uncertainty') return { ok: true, uncertain: await tx.get(effectKey) || null, pending: null };
      if (b.op === 'action-rejection') {
        // A failed response can still have a lease or an unresolved warning.
        // Inspect the exact receipt and all blockers together before certifying it.
        // A different request may still be validating the resource. A fresh
      // attempt must acquire its own lease, even after a definitive refusal.
      const lease = await tx.get(leaseKey);
      const otherPreflight = b.operationState === 'not-started' && lease?.until > now &&
        lease.operationId && lease.operationId !== b.operationId && !lease.dispatched && !lease.needsReview;
      if ((lease && !otherPreflight) || await tx.get(effectKey)) return { ok: true, safeToRetry: false };
        const rec = await tx.get('operation:' + b.operationId);
        const definitive = b.operationState === 'not-started'
          ? !rec && !await tx.get('idem:action:' + b.operationId)
          : b.operationState === 'failed' && rec?.state === 'failed' &&
            rec.providerId === b.providerId && String(rec.serverId) === resource &&
            rec.userId === String(b.userId) && !rec.warning &&
            (rec.steps || []).every(step => step.state === 'failed');
        if (!definitive) return { ok: true, safeToRetry: false };
        const rows = await listAll(tx, 'operation:');
        const warning = [...rows.values()].some(row => row.warning && !row.reviewed && String(row.serverId) === resource);
        return { ok: true, safeToRetry: !warning };
      }
      if (b.op === 'ack') {
        const effect = await tx.get(effectKey);
        if (effect && b.operationId !== effect.operationId) return { ok: false, reason: 'effect-mismatch' };
        const key='operation:'+b.operationId,rec=await tx.get(key);
        // A restored warning blocks acquire even before the first attempt
        // materializes an effect. Review must not require a new mutation.
        if (!effect && !(b.requireReconciled && rec?.workflow === 'resize' && rec.restoredWorkflow &&
            rec.id === b.operationId && rec.userId === String(b.userId) && rec.providerId === b.providerId &&
            rec.warning && !rec.reviewed && !(await tx.get(leaseKey)))) return {ok:false,reason:'effect-mismatch'};
        if (b.requireReconciled && rec &&
            ((rec.userId && rec.userId !== String(b.userId)) ||
             (rec.providerId && rec.providerId !== b.providerId) ||
             String(rec.serverId) !== resource)) return {ok:false,reason:'effect-mismatch'};
        if (b.requireReconciled && (rec?.restoredWorkflow?.pending || !hasReceiptReviewEvidence(rec?.reconciliation))) return { ok: false, reason: 'reconciliation-required' };
        await tx.delete(effectKey);
        if(rec)await tx.put(key,{...rec,reviewed:true,reviewedAt:now});
        return { ok: true, operation: rec ? { ...rec, reviewed: true, reviewedAt: now } : null };
      }
      if (b.op === 'operations') {
        const limit = Math.max(1, Math.min(200, Math.trunc(Number(b.limit) || 100)));
        if (b.serverId !== undefined) return pageServerTimeline(tx, b, limit);
        const rows = await listAll(tx, OPERATION_PREFIX);
        const list = [...rows.values()]
          .filter(r => r && typeof r === 'object' && (!r.userId || r.userId === String(b.userId)))
          .filter(r => (!b.resourceFilter || String(r.serverId)===b.resourceFilter) &&
            (!b.operationType || r.action===b.operationType) &&
            (!b.day || (timelineTime(r)!=null && new Date(timelineTime(r)).toISOString().slice(0,10)===b.day)))
          .sort((a, c) => String(c.dispatchedAt || c.ts || '').localeCompare(String(a.dispatchedAt || a.ts || '')))
          .slice(0, limit);
        return { ok: true, operations: list };
      }
      if (b.op === 'claim') {
        const key = 'idem:' + b.key;
        const old = await tx.get(key);
        if (old && old.until > now) return { ok: false, reason: 'duplicate', previous: old.state, result: old.result || null };
        await tx.put(key, { state: 'claimed', at: now, until: now + 7 * 86400000 });
        return { ok: true };
      }
      if (b.op === 'claimdone') {
        // The claimed request finished: keep a small result summary so a
        // repeated Idempotency-Key gets the original outcome back.
        const key = 'idem:' + b.key, old = await tx.get(key);
        if (!old || old.state !== 'claimed') return { ok: false, reason: 'not-claimed' };
        const r = b.result && typeof b.result === 'object' ? b.result : {};
        const result = { operationId: r.operationId != null ? String(r.operationId).slice(0, 80) : null, operationState: r.operationState != null ? String(r.operationState).slice(0, 20) : null, status: Number(r.status) || null };
        await tx.put(key, { ...old, state: 'done', result, doneAt: now });
        return { ok: true };
      }
      if (b.op === 'cronlock') {
        // Single-flight for the cron tick: the live schedule (every 3 min) is
        // shorter than a run's budget, so a run that is still busy makes the
        // next tick skip instead of racing it on mon_state and alerts.
        const old = await tx.get('cron:lock');
        if (old && old.until > now) return { ok: false, reason: 'busy', since: old.at };
        const token = crypto.randomUUID();
        await tx.put('cron:lock', { token, at: now, until: now + Math.max(60000, Math.min(15 * 60000, Number(b.ttlMs) || 600000)) });
        return { ok: true, token };
      }
      if(b.op==='cronstatus')return {ok:true,latest:await tx.get('cron:latest')||null};
      if (b.op === 'cronunlock') {
        const old = await tx.get('cron:lock');
        if (old && old.token === b.token){
          if(Array.isArray(b.failed))await tx.put('cron:latest',{started:old.at,finished:now,failed:b.failed.slice(0,20)});
          await tx.delete('cron:lock');
        }
        return { ok: true };
      }
      if (b.op === 'unclaim') {
        // Nothing ran (lock busy or unavailable): the key is free to retry.
        const key = 'idem:' + b.key, old = await tx.get(key);
        if (!old || old.state !== 'claimed') return {ok:false,reason:'not-claimed'};
      await tx.delete(key);
        return { ok: true };
      }
      if (b.op === 'deny') {
      await tx.put('deny:' + b.id, { until: Number(b.until) });
      const key='sessions:'+b.userId;
      const sessions=await tx.get(key);
      if(sessions)await tx.put(key,sessions.filter(s=>s.id!==b.id && s.exp>now));
      return { ok: true };
    }
      // Serialize account-list writers across Telegram and panel isolates. Only digests enter storage.
    if(b.op==='providers-claim'||b.op==='providers-release'){
      const key='provider-write:'+b.userId;
      const head=await tx.get(key);
      if(b.op==='providers-release'){
        if(!head?.claim||head.claim!==b.claim)return {ok:false};
        await tx.put(key,{revision:b.saved?head.next:head.revision});
        return {ok:true};
      }
      if(head?.claim && head.until>now)return {ok:false,reason:'busy'};
      if(head && head.revision!==b.expected && head.next!==b.expected)return {ok:false,reason:'stale'};
      await tx.put(key,{revision:b.expected,next:b.next,claim:b.claim,until:now+120000});
      return {ok:true};
    }
    if(['session-register','sessions-list','sessions-revoke','denycheck'].includes(b.op)){
      const key='sessions:'+b.userId;
      let sessions=((await tx.get(key))||[]).filter(s=>s.exp>now);
      if(b.op==='denycheck'){
        const d=await tx.get('deny:'+b.id);
        return {ok:true,denied:!!d&&d.until>now||!sessions.some(s=>s.id===b.id)};
      }
      if(b.op==='session-register'){
        sessions=[{id:b.id,created:now,exp:b.exp},...sessions].slice(0,32);
      }
      if(b.op==='sessions-revoke'){
        sessions=sessions.filter(s=>b.keep===s.id);
      }
      if(b.op!=='sessions-list')await tx.put(key,sessions);
      return {ok:true,sessions:sessions.map(s=>({created:s.created,expires:s.exp,current:s.id===b.keep}))};
    }

      if (b.op === 'pwdput') {
        const key = 'pwd:' + b.h;
        const old = await tx.get(key);
        if (old && old.exp > now) return { ok: false, reason: 'password-already-active' };
        const latest='pwd-current:'+b.u;
    const previous=await tx.get(latest);
    if(previous)await tx.delete('pwd:'+previous);
    await tx.put(latest,b.h);
    await tx.put(key, { h: b.h, u: b.u, exp: b.exp, at: now });
        return { ok: true };
      }
      if (b.op === 'pwdverify') {
        const key = 'pwd:' + b.h, p = await tx.get(key);
        if (!p || p.exp <= now) return { ok: false, reason: 'invalid' };
        await tx.delete(key);
        if(await tx.get('pwd-current:'+p.u)!==b.h)return {ok:false,reason:'superseded'};
    await tx.delete('pwd-current:'+p.u);
    return { ok: true, u: p.u, message:p.message };
      }
      if (b.op === 'pwdmessage') {
      const key='pwd:'+b.h, code=await tx.get(key);
      if(!code||code.u!==b.userId||code.exp<=now)return {ok:false};
      await tx.put(key,{...code,message:b.message});
      return {ok:true};
    }
    if (b.op === 'pwdpeek') return { ok: true, pwd: null };
      if (b.op === 'pwddel') { if (b.h) await tx.delete('pwd:' + b.h); return { ok: true }; }
      if (b.op === 'lbput') { await tx.put('lb:' + b.key, { v: b.value, exp: b.exp }); return { ok: true }; }
      if (b.op === 'lbget' || b.op === 'lbconsume') {
        const key = 'lb:' + b.key, r = await tx.get(key);
        if (!r || r.exp <= now) return { ok: false, reason: 'invalid' };
        if (b.op === 'lbconsume') await tx.delete(key);
        return { ok: true, value: r.v };
      }
      if (b.op === 'lbdel') { await tx.delete('lb:' + b.key); return { ok: true }; }
      if(b.op==='billingcache') {
        if(b.value)await tx.put('billing-cache',b.value);
        return {ok:true,cache:await tx.get('billing-cache')||null};
      }
      if(b.op==='billingattempt') {
        const at=await tx.get('billing-attempt');
        if(at&&now-at<3600000)return {ok:false,reason:'hourly-budget'};
        await tx.put('billing-attempt',now);return {ok:true};
      }
      if (b.op === 'operation') {
        const key = 'operation:' + b.id;
        const old=await tx.get(key);
        if(old?.userId&&String(b.userId)!==old.userId)return {ok:false,reason:'owner'};
        if (b.value) await tx.put(key, { ...old,...b.value,id:b.id,userId:String(b.userId),state:old?.state==='unknown'?'unknown':b.value.state,ts: new Date(now).toISOString() });
        return { ok: true, operation: await tx.get(key) || null };
      }
      if (b.op === 'auditimport') {
        const marker = 'migration:audit-kv-v1:' + b.userId;
        if (await tx.get(marker)) return {ok:true};
        if (!Array.isArray(b.entries)) return {ok:false,reason:'invalid-audit'};
        // Legacy arrays are newest-first. Stable keys sort before new appends.
        for (let i=0;i<b.entries.length;i++) {
          const entry=b.entries[i];
          if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return {ok:false,reason:'invalid-audit'};
          const stamp=Number.isFinite(Date.parse(entry.t))?Math.min(now-1,Date.parse(entry.t)):0;
          await tx.put('audit:'+b.userId+':'+String(stamp).padStart(16,'0')+':legacy:'+String(b.entries.length-i).padStart(8,'0'),entry);
        }
        await tx.put(marker,true);
        const imported = await listAll(tx, 'audit:' + b.userId + ':');
        const importedKeys = [...imported.keys()];
        if (importedKeys.length > 200) for (const k of importedKeys.slice(0, importedKeys.length - 200)) await tx.delete(k);
        return {ok:true};
      }
      if (b.op === 'auditappend') {
        await appendAuditEntry(tx, b.userId, b.entry, now);
        return { ok: true };
      }
      if (b.op === 'auditlist') {
        const rows = await tx.list({ prefix: 'audit:' + b.userId + ':', reverse: true, limit: 200 });
        return { ok: true, audit: [...rows.values()] };
      }
      if (b.op === 'backup') return await backupPage(tx, b);
      if (b.op === 'backupdigest') return await backupDigest(tx, b);
      if (b.op === 'scheduledbackup') return await backupDigest(tx, b, true);
      if (b.op === 'lastbackuprestore') {
        const rows = await tx.list({prefix:'restore:',limit:1,reverse:true});
        const record = rows.values().next().value;
        const restore = Number.isFinite(record?.at)
          ? {at:record.at, created:record.created, skipped:record.skipped, rejected:record.rejected} : null;
        return {ok:true,restore};
      }
      if (b.op === 'restore') return await restoreEntries(tx, b, now);
      if (b.op === 'intake') {
        // Durable intake ledger. No message body or credential is stored: only
        // identity, kind and timing, so an interrupted handler is visible
        // without creating a new secret-retention surface.
        if (!b.id) return {ok:false, reason:'invalid-id'};
        const key = 'intake:' + String(b.id);
        const old = await tx.get(key);
        if (old) return {ok:false, reason: old.status === 'processing' ? 'processing' : 'duplicate'};
        await tx.put(key, {id:String(b.id), kind:String(b.kind || 'update'), userId:String(b.userId || ''), receivedAt: now, status:'processing'});
        return {ok:true};
      }
      if (b.op === 'intakedone' || b.op === 'intakeclose') {
        const key = 'intake:' + String(b.id || '');
        const old = await tx.get(key);
        if (!old) return {ok:false, reason:'unknown-intake'};
        if (old.status === 'done' || (b.op === 'intakedone' && old.status !== 'processing')) return {ok:true};
        const status = b.op === 'intakedone' && b.outcome === 'failed' ? 'failed' : 'done';
        const delivery = ['delivered','failed','not-attempted'].includes(b.delivery) ? b.delivery : old.delivery;
        await tx.put(key, {
          ...old, status, doneAt: now,
          ...(delivery ? {delivery} : {}),
          ...(b.op === 'intakeclose' ? {reviewedAt:now} : {})
        });
        if (b.op === 'intakeclose') {
          await appendAuditEntry(tx, b.userId, {a:'intake-close',id:String(b.id),t:new Date(now).toISOString()}, now);
        }
        return {ok:true};
      }
      if (b.op === 'intakelist') {
        // Panel review surface (FINDINGS row 02): newest-first intake rows.
        const rows = await listAll(tx, 'intake:');
        const list = [...rows.values()]
          .filter(row=>!b.ownOnly||row.userId===String(b.userId))
          .sort((a,c)=>(Number(c?.receivedAt)||0)-(Number(a?.receivedAt)||0))
          .slice(0,50);
        return { ok: true, intakes: list };
      }
      if (b.op === 'intakestale') {
        const cutoff = now - Math.max(60000, Number(b.afterMs) || 300000);
        const limit = Math.max(1, Math.min(100, Number(b.limit) || 20));
        const rows = await listAll(tx, 'intake:');
        const stale = [...rows.values()].filter(r => r?.status === 'processing' && Number(r.receivedAt) <= cutoff);
        return {ok:true, total: stale.length, stale: stale.slice(0, limit)};
      }
      if (b.op === 'botfavorites') {
        const key='bot-favorites:'+String(b.userId);
        const stored=await tx.get(key);
        const items=Array.isArray(stored)?stored:[];
        if(b.action==='list')return {ok:true,items};
        const favorite=b.favorite;
        if(!favorite||!/^dc_[A-Za-z0-9-]{1,40}$/.test(favorite.providerId)||typeof favorite.serverId!=='string'||
            !/^(?:[0-9]{1,64}|i-[0-9a-f]{8,17})$/i.test(favorite.serverId)){
          return {ok:false,reason:'invalid-favorite'};
        }
        const next=items.filter(item=>item.providerId!==favorite.providerId||item.serverId!==favorite.serverId);
        if(b.action==='add'){
          if(next.length>=30)return {ok:false,reason:'favorite-limit'};
          const alias=String(favorite.alias||'').trim().slice(0,50);
          next.unshift({providerId:favorite.providerId,serverId:favorite.serverId,name:String(favorite.name||favorite.serverId).slice(0,100),...(alias?{alias}:{})});
        }
        else if(b.action!=='remove')return {ok:false,reason:'invalid-action'};
        await tx.put(key,next);
        return {ok:true,changed:next.length!==items.length};
      }
      if (b.op === 'botaccess') {
        if(b.action==='by-owner'){
          const grants=[];
          for(const [key,entries] of await listAll(tx,'bot-access:')){
            if(!Array.isArray(entries))continue;
            for(const grant of entries)if(grant.owner===String(b.userId))grants.push({
              target:key.slice(11),providerId:grant.providerId,role:grant.role
            });
          }
          return {ok:true,grants};
        }
        if(b.action==='list'){
          const grants=await tx.get('bot-access:'+String(b.userId));
          return {ok:true,grants:Array.isArray(grants)?grants:[]};
        }
        if(b.action!=='set'||!/^[0-9]{1,16}$/.test(String(b.target||''))||
            !/^dc_[A-Za-z0-9-]{1,40}$/.test(b.account)||!['viewer','operator','off'].includes(b.role)||
            (b.role!=='off'&&!/^(?:do|linode|aws):[a-f0-9]{64}$/.test(b.scope))){
          return {ok:false,reason:'invalid-grant'};
        }
        const key='bot-access:'+String(b.target),previous=await tx.get(key);
        const grants=Array.isArray(previous)?previous:[];
        const owner = String(b.userId);
        const previousGrant = grants.find(grant=>grant.owner===owner&&grant.providerId===b.account);
        const next=grants.filter(grant=>grant.owner!==owner||grant.providerId!==b.account);
        if(b.role!=='off'){
          if(next.length>=20)return {ok:false,reason:'grant-limit'};
          const sameGrant = previousGrant?.scope===b.scope && previousGrant?.role===b.role;
          const id = (sameGrant && previousGrant.id) || crypto.randomUUID();
          next.push({id,owner,providerId:b.account,scope:b.scope,role:b.role});
        }
        if(next.length)await tx.put(key,next);
        else await tx.delete(key);
        return {ok:true};
      }
      if (b.op === 'botrequests') {
        const add=b.action==='add';
        const owner=String(add?b.owner||'':b.userId);
        if(!/^[0-9]{1,16}$/.test(owner))return {ok:false,reason:'invalid-owner'};
        const key='bot-requests:'+owner,raw=await tx.get(key);
        const pending=(Array.isArray(raw)?raw:[]).filter(item=>now-item.createdAt<7*86400000);
        if(b.action==='list'){
          const grantsByRequester = new Map();
          const items = [];
          for (const item of pending) {
            if (!item.grantId || !item.scope) {
              items.push({...item,reviewState:'legacy'});
              continue;
            }
            const requester = String(item.requestedBy);
            if (!grantsByRequester.has(requester)) {
              const grants = await tx.get('bot-access:'+requester);
              grantsByRequester.set(requester,Array.isArray(grants)?grants:[]);
            }
            const valid = grantsByRequester.get(requester).some(grant=>matchesOperatorGrant(grant,item,owner));
            items.push({...item,reviewState:valid?'pending':'access-changed'});
          }
          return {ok:true,items};
        }
        if(['history','approve','reject','refer','close'].includes(b.action)){
          const historyKey='bot-decisions:'+owner,previous=await tx.get(historyKey);
          const items=Array.isArray(previous)?previous:[];
          if(b.action==='history')return {ok:true,items};
          const item=pending.find(entry=>entry.id===b.id);
          if(!item)return {ok:false,reason:'request-not-found'};
          const reason=typeof b.reason==='string'?b.reason.trim():'';
          if(reason.length>200||(['reject','refer'].includes(b.action)&&!reason))return {ok:false,reason:'invalid-reason'};
          // Decisions are review records only. Never dispatch a provider operation.
          if(['approve','refer'].includes(b.action)){
            const grants=await tx.get('bot-access:'+String(item.requestedBy));
            if(!item.grantId||!item.scope||!Array.isArray(grants)||!grants.some(grant=>matchesOperatorGrant(grant,item,owner)))return {ok:false,reason:'access-changed'};
          }
          const {id,providerId,serverId,verb,requestedBy,createdAt}=item;
          const assignedTo=b.action==='refer'?String(b.assignedTo||''):'';
          if(assignedTo){
            if(!/^[0-9]{1,16}$/.test(assignedTo)||assignedTo===String(requestedBy)||assignedTo===owner)
              return {ok:false,reason:'invalid-recipient'};
            const recipients=await tx.get('bot-access:'+assignedTo);
            if(!Array.isArray(recipients)||!recipients.some(g=>g.id&&g.owner===owner&&g.providerId===providerId&&
              g.scope===item.scope&&g.role==='operator'))return {ok:false,reason:'invalid-recipient'};
          }
          const entry={id,providerId,serverId,verb,requestedBy,createdAt,decision:b.action,reason,decidedAt:now,
            ...(assignedTo?{assignedTo}:{})};
          await tx.put(historyKey,[entry,...items].slice(0,60));
          await tx.put(key,pending.filter(row=>row.id!==id));
          return {ok:true,entry};
        }
        if(!add||!['reboot','shutdown','poweron'].includes(b.verb)||
          !/^(?:[0-9]{1,64}|i-[0-9a-f]{8,17})$/i.test(String(b.serverId||''))){
          return {ok:false,reason:'invalid-request'};
        }
        const grantKey = 'bot-access:'+String(b.userId);
        const grants=await tx.get(grantKey);
        const grant = Array.isArray(grants) && grants.find(grant=>
          grant.id===b.grantId&&grant.owner===owner&&grant.providerId===b.account&&
          grant.scope===b.scope&&grant.role==='operator'
        );
        if(!grant)return {ok:false,reason:'operator-required'};
        if(pending.length>=20)return {ok:false,reason:'request-limit'};
        // Give a pre-upgrade grant a durable identity on its first verified use.
        if (!grant.id) {
          grant.id = crypto.randomUUID();
          await tx.put(grantKey,grants);
        }
        const id=crypto.randomUUID();
        await tx.put(key,[{id,providerId:b.account,scope:grant.scope,grantId:grant.id,serverId:String(b.serverId),verb:b.verb,requestedBy:String(b.userId),createdAt:now},...pending]);
        return {ok:true,id};
      }
      if (b.op === 'attempt') {
        const key = 'throttle:' + b.key;
        const old = await tx.get(key);
        const t = old && old.until > now ? old : {n:0,until:now+300000};
        const limit = Math.max(1,Math.min(180,Number(b.limit)||15));
        if (t.n >= limit) return {ok:false,reason:'rate-limit',retryAfterSeconds:Math.max(1,Math.ceil((t.until-now)/1000))};
        await tx.put(key,{...t,n:t.n+1});
        return {ok:true,retryAfterSeconds:Math.max(1,Math.ceil((t.until-now)/1000))};
      }
      if (b.op === 'throttle') {
        const key = 'throttle:' + b.key;
        let t = await tx.get(key);
        if (!t || t.until <= now) t = { n: 0, until: now + 300000 };
        if (b.mode === 'add') { t.n++; await tx.put(key, t); }
        if (b.mode === 'reset') { await tx.delete(key); t = { n: 0, until: now }; }
        return { ok: true, n: t.n, retryAfterSeconds: Math.max(0, Math.ceil((t.until - now) / 1000)) };
      }
      if (b.op === 'purge') {
        // End-of-life for a provider connection: the datacenter record has
        // been deleted and no lease it holds can ever be resolved again, so
        // leaving its safety markers or pending warning deliveries in place
        // would keep dead alarm cycles alive and block nothing useful.
        // Rules:
        //   * explicit confirm required — the same fail-closed pattern as a
        //     restore apply;
        //   * leases and effect markers are removed (their protocol can no
        //     longer run: the provider record it guards against is gone);
        //   * pending Telegram warnings are closed as dead-lettered with
        //     reason 'provider-removed' instead of silently dropped — the
        //     receipt and its retry counter survive as evidence;
        //   * warnings for a different userId are never touched, and terminal
        //     receipts stay where they are (retention owns their lifecycle).
        //   * warningsOnly: the namespace is still owned by another live
        //     connection, so locks stay and only this provider's own pending
        //     warnings are closed.
        if (b.confirm !== true) return { ok: false, reason: 'confirm-required' };
        const warningsOnly = b.warningsOnly === true;
        if (warningsOnly && !b.providerId) return { ok: false, reason: 'provider-required' };
        const purged = { leases: 0, effects: 0, warningsClosed: 0 };
        if (!warningsOnly) {
          for (const [key] of await listAll(tx, 'lease:')) { await tx.delete(key); purged.leases++; }
          for (const [key] of await listAll(tx, 'effect:')) { await tx.delete(key); purged.effects++; }
        }
        for (const [key, rec] of await listAll(tx, 'operation:')) {
          const d = deliveryRecord(rec);
          if (!rec?.warning || rec.reviewed || d.delivered === true || d.deadLettered === true) continue;
          if (rec.userId && String(b.userId) && String(rec.userId) !== String(b.userId)) continue;
          if (warningsOnly && String(rec.providerId || '') !== String(b.providerId)) continue;
          await tx.put(key, { ...rec, notification: { ...d, deadLettered: true, reason: 'provider-removed', nextAttemptAt: null, lastAttemptAt: now } });
          purged.warningsClosed++;
        }
        return { ok: true, purged };
      }
      if (b.op === 'watchdog') {
        // پایش کرون (دفاع دوم پس از سقف تلاش): هشداری که بدون ack بیش از N بار
        // به تلگرام ارسال شده دیگر نباید هرگز دوباره پخش شود — همان الگوی
        // تکرارِ چندروزهٔ هشدار ae46ffae. بستن با دلیل ثبت می‌شود نه حذف، تا
        // شواهد و شمارنده‌ها باقی بمانند؛ reviewed و dead-letter شده‌ها دست‌نخورده‌اند.
        const maxSends = Math.max(1, Math.min(100, Number(b.maxSends ?? this.env.DELIVERY_MAX_SENDS) || DELIVERY_DEFAULT_MAX_SENDS));
        const maxAttempts = Math.max(1, Math.min(100, Number(b.maxAttempts ?? this.env.DELIVERY_MAX_ATTEMPTS) || DELIVERY_MAX_ATTEMPTS));
        const closed = [];
        for (const [key, rec] of await listAll(tx, 'operation:')) {
          const d = deliveryRecord(rec);
          if (!rec?.warning || rec.reviewed || d.deadLettered === true) continue;
          let reason = null;
          if (Number(d.sends || 0) > maxSends) reason = 'sends-unacked-limit';
          else if (Number(d.attempts || 0) > maxAttempts) reason = 'attempts-exhausted';
          if (!reason) continue;
          await tx.put(key, { ...rec, notification: {...d, deadLettered: true, reason, nextAttemptAt: null, lastAttemptAt: now } });
          closed.push({ id: String(rec.id || key.slice('operation:'.length)), reason });
        }
        return { ok: true, watchdog: { maxSends, maxAttempts, closed, closedCount: closed.length } };
      }
      if (b.op === 'retention') return await retentionStep(tx, now);
      if (b.op === 'retentionpreview') return await retentionPreviewStep(tx, now);
      if (b.op === 'legalhold') {
        const enabled = b.enabled === true;
        const reason = typeof b.reason === 'string' ? b.reason.slice(0, 200) : '';
        if (enabled) await tx.put('legalhold', { enabled: true, reason, by: String(b.userId || ''), at: now });
        else await tx.delete('legalhold');
        return { ok: true, legalHold: enabled, reason };
      }
      if (b.op === 'legalholdget') {
        const hold = await tx.get('legalhold');
        return { ok: true, legalHold: !!(hold && hold.enabled === true), hold: hold || null };
      }
      if (b.op === 'health') return { ok: true };
      if (b.op === 'lbsweep') {
        for (const [key, value] of await tx.list({ prefix: 'lb:', limit: 100 })) if (value.exp <= now) await tx.delete(key);
        return { ok: true };
      }
      return { ok: false, reason: 'invalid-op' };
    });
    if((result.reason!=='aws-scope-moved'&&result.reason!=='aws-migration-pending'&&
      ['acquire','dispatch','uncertain','pending'].includes(b.op)||
      result.ok&&result.phase==='ready'&&b.op==='aws-scope-commit')&&this.state.storage.setAlarm){
      const current=this.state.storage.getAlarm?await this.state.storage.getAlarm():null;
      if(!current)await this.state.storage.setAlarm(now+(b.op==='aws-scope-commit'?1000:185000));
    }
    return Response.json(result);
  }
}
