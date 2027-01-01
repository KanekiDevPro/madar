import { getHmacKey } from './security.js';
import { hmacHex } from './security.js';
import { safeEqualStr } from './security.js';
import { sha256Hex } from './security.js';
export function createPanelBootstrap({ getKv, newCbToken, safeKvGet, safeKvPut, controlCall, isValidCbToken, getAdminIds, tgApi, safeKvDelete, safeKvListKeys }){
// ---------- One-time Live Sync bootstrap (Phase 7) ----------
// A Telegram-authenticated admin (private chat, ADMIN_ID member) mints a
// single-use, short-lived, purpose- and audience-bound token. The dashboard
// exchanges it (POST /api/bootstrap only) for a short-lived server-side
// session. A bare numeric Telegram ID can never authenticate: it carries no
// MAC, no registry record, and no purpose claim.
const LIVEBOOT_TTL = 1800;  // 30 minutes, single use (5 min burned users who opened the link late)
const BOOTFAIL_MAX = 15;    // max CONSECUTIVE failed exchanges per window per IP (any success resets)
function livebootKey(token) { return `liveboot_${token}`; }
function livebootMacInput(token, o) {
  // MAC covers the deletion pair too: a tampered chat/message can never
  // redirect cleanup at an unrelated Telegram message (fails closed).
  return `liveboot|${token}|${o.u}|${o.aud}|${o.purpose}|${o.exp}|${o.chat ?? ''}|${o.msg ?? ''}`;
}
async function mintLiveBootstrap(userId, aud, env, meta) {
  try {
    if (!env || !getKv(env)) return null;
    if (!aud || !/^https:\/\//.test(String(aud))) return null;
    const hkey = await getHmacKey(env);
    if (!hkey) { console.error('mintLiveBootstrap refused: no HMAC key'); return null; }
    const token = newCbToken();
    const now = Date.now();
    const chat = meta && Number.isFinite(Number(meta.chat)) ? Number(meta.chat) : null;
    const msg = meta && Number.isFinite(Number(meta.msg)) ? Number(meta.msg) : null;
    const rec = { u: String(userId), purpose: 'live_bootstrap', aud: String(aud), exp: now + LIVEBOOT_TTL * 1000, chat, msg };
    // Blind put-if-absent: token is crypto-random, so a collision means a
    // replay of our own mint — regenerate instead of overwriting.
    if (await safeKvGet(livebootKey(token), env)) return mintLiveBootstrap(userId, aud, env, meta);
    const mac = await hmacHex(hkey, livebootMacInput(token, rec));
    rec.mac = mac.slice(0, 32);
    rec.seal = rec.mac.slice(0, 12); // wire tag mirrors the callback convention
    if (!(await safeKvPut(livebootKey(token), JSON.stringify(rec), env, LIVEBOOT_TTL))) return null;
    // Strongly-consistent mirror (D1/DO): KV alone is eventually consistent
    // cross-colo (up to ~60s), which used to reject a fresh link opened
    // seconds after mint on another Cloudflare location. Best-effort — if the
    // control plane is unavailable, the KV record still works as before.
    const saved=await controlCall(env,userId,'auth',{op:'lbput',key:token,value:rec,exp:rec.exp});
    if(!saved.ok)return null;
    return { token, seal: rec.seal };
  } catch (e) { console.error('mintLiveBootstrap failed:', e.message); return null; }
}
async function openLiveBootstrap(token, seal, aud, env, opts) {
  const why = r => { if(opts) opts.reason = r; return null; };
  // Pure verification (no consumption): registry record must exist, bind the
  // same admin, carry the live_bootstrap purpose, match this request origin,
  // be unexpired, and carry a valid MAC under the per-worker HMAC key.
  // Cleanup mode ({ forCleanup: true }) skips expiry/audience (the record is
  // already dead; only authenticity + shape matter for safe deletion).
  try {
    const cleanup = !!(opts && opts.forCleanup);
    // opts.reason receives the exact failure category (surfaced via /api/diag);
    // every return null below is unchanged behavior.
    // Failure helper is outside try so catch uses the same scope.
    if (!isValidCbToken(token) || !seal) return why('bad-format');
    let raw = await safeKvGet(livebootKey(token), env);
    if (!raw) {
      // KV propagation gap: this record was minted moments ago, possibly in a
      // different Cloudflare location. The control-plane mirror (D1/DO) is
      // strongly consistent — fall back before declaring the link dead.
      try {
        const r = await controlCall(env, 'connect', 'auth', { op: 'lbget', key: token });
        if (r && r.ok && r.value) raw = typeof r.value === 'string' ? r.value : JSON.stringify(r.value);
      } catch (e) {}
      if (!raw) return why('not-found');
    }
    let o;
    try { o = JSON.parse(raw); } catch { return null; }
    if (!o || typeof o !== 'object') return why('bad-record');
    if (o.purpose !== 'live_bootstrap') return why('purpose');
    if (!o.u || !getAdminIds(env).includes(String(o.u))) return why('user-not-admin');
    if (!cleanup && !safeEqualStr(String(o.aud || ''), String(aud))) return why('aud');
    if (!cleanup && !(Number(o.exp) > Date.now())) return why('expired');
    const hkey = await getHmacKey(env);
    if (!hkey) return why('no-key');
    const mac = await hmacHex(hkey, livebootMacInput(token, o));
    // Wire seal must equal BOTH the recomputed MAC prefix and the stored seal
    // (constant-time compare; registry tampering fails the first).
    if (!safeEqualStr(mac.slice(0, 12), String(seal))) return why('mac');
    if (!safeEqualStr(String(o.seal || o.mac || '').slice(0, 12), String(seal))) return why('mac');
    return { userId: String(o.u), token, chat: o.chat, msg: o.msg, exp: Number(o.exp) };
  } catch { return why('error'); }
}
async function bootThrottleReset(ip, env) {
  return controlCall(env,'connect','auth',{op:'throttle',key:await sha256Hex('bootstrap:'+ip),mode:'reset'});
}
// ---------- Bootstrap message lifecycle (Phase 7.1) ----------
// The bootstrap record is authoritative for chat/message: neither value ever
// comes from the browser. Deletion is best-effort cleanup and never affects
// authentication correctness.
async function attemptBootDelete(chat, msg, env) {
  // Returns 'deleted' | 'gone' | 'permanent' | 'retryable' | 'skipped'.
  // Logs carry no identifiers, no tokens, no secrets.
  if (!Number.isFinite(Number(chat)) || !Number.isFinite(Number(msg))) return 'skipped';
  let r;
  try {
    r = await tgApi(env, 'deleteMessage', { chat_id: Number(chat), message_id: Number(msg) });
  } catch (e) { console.error('boot cleanup: delete transport failure'); return 'retryable'; }
  if (r && r.ok) return 'deleted';
  const t = String((r && r.text) || '');
  const st = (r && r.status) || 0;
  if (/message to delete not found|message not found|message to edit not found/i.test(t)) return 'gone';
  if (st === 429 || st >= 500) { console.error('boot cleanup: delete retryable upstream'); return 'retryable'; }
  if (/blocked by the user|bot was blocked|chat not found|forbidden|not enough rights|can[’']t delete|can not delete|message can[’']t be deleted/i.test(t)) return 'gone-permanent';
  if (st === 400) return 'gone-permanent';
  console.error('boot cleanup: delete unclassified upstream');
  return 'retryable'; // unknown → conservative retry, bounded by attempts/TTL
}
const LIVEBOOT_CLEAN_TTL = 3600;      // retry window for a failed immediate delete
const LIVEBOOT_CLEAN_MAX_ATTEMPTS = 5;
const LIVEBOOT_CLEAN_MAX_KEYS = 100;  // bound per scheduled pass
function livebootCleanKey(token) { return `liveboot_clean_${token}`; }
function livebootConsumedMacInput(token, o) {
  const base = `liveboot-consumed|${token}|${o.u}|${o.chat ?? ''}|${o.msg ?? ''}|${o.exp}`;
  return o.after ? base+'|'+o.after : base;
}
async function writeLiveBootCleanMarker(token, opened, env, after=0) {
  // Consumed-token retry marker (NOT a second registry: no auth value, no
  // wire format, only the cleanup pass reads it).
  try {
    if (!Number.isFinite(Number(opened.chat)) || !Number.isFinite(Number(opened.msg))) return false;
    const hkey = await getHmacKey(env);
    if (!hkey) return false;
    const rec = { u: String(opened.userId), purpose: 'live_bootstrap_consumed', chat: Number(opened.chat), msg: Number(opened.msg), after, attempts: 1, exp: Date.now() + LIVEBOOT_CLEAN_TTL * 1000 };
    const mac = await hmacHex(hkey, livebootConsumedMacInput(token, rec));
    rec.mac = mac.slice(0, 32);
    return safeKvPut(livebootCleanKey(token), JSON.stringify(rec), env, LIVEBOOT_CLEAN_TTL);
  } catch { return false; }
}
async function verifyLiveBootCleanMarker(name, env) {
  try {
    const token = String(name).slice('liveboot_clean_'.length);
    if (!isValidCbToken(token)) return null;
    const raw = await safeKvGet(name, env);
    if (!raw) return null;
    let o;
    try { o = JSON.parse(raw); } catch { return null; }
    if (!o || typeof o !== 'object') return null;
    if (o.purpose !== 'live_bootstrap_consumed') return null;
    if (!o.u || !getAdminIds(env).includes(String(o.u))) return null;
    if (!Number.isFinite(Number(o.chat)) || !Number.isFinite(Number(o.msg))) return null;
    if (!(Number(o.exp) > 0) || !(Number(o.attempts) >= 0)) return null;
    const hkey = await getHmacKey(env);
    if (!hkey) return null;
    const mac = await hmacHex(hkey, livebootConsumedMacInput(token, o));
    if (!safeEqualStr(mac.slice(0, 32), String(o.mac || ''))) return null;
    return { userId: String(o.u), token, after:Number(o.after)||0, chat: Number(o.chat), msg: Number(o.msg), attempts: Number(o.attempts) };
  } catch { return null; }
}
async function cleanOneLiveBoot(name, env) {
  // Idempotent single-record pass. Malformed/unrelated records are ignored
  // (their KV TTL evaporates them); nothing here throws to the caller.
  try {
    if (String(name).startsWith('liveboot_clean_')) {
      const m = await verifyLiveBootCleanMarker(name, env);
      if (!m || m.after>Date.now()) return; // tampered or malformed → ignore, never act
      if (m.attempts >= LIVEBOOT_CLEAN_MAX_ATTEMPTS) { await safeKvDelete(name, env); return; }
      const res = await attemptBootDelete(m.chat, m.msg, env);
      if (res === 'retryable') {
        const raw = await safeKvGet(name, env);
        if (!raw) return;
        let o;
        try { o = JSON.parse(raw); } catch { return; }
        o.attempts = m.attempts + 1;
        await safeKvPut(name, JSON.stringify(o), env, LIVEBOOT_CLEAN_TTL);
        return;
      }
      await safeKvDelete(name, env); // deleted/gone/permanent/skipped → retire
      return;
    }
    if (!String(name).startsWith('liveboot_')) return;
    const token = String(name).slice('liveboot_'.length);
    const raw = await safeKvGet(name, env);
    if (!raw) return;
    let o;
    try { o = JSON.parse(raw); } catch { return; } // malformed → ignore
    if (!o || typeof o !== 'object' || o.purpose !== 'live_bootstrap') return;
    const seal = String(o.seal || '');
    const opened = await openLiveBootstrap(token, seal, null, env, { forCleanup: true });
    if (!opened) return; // tampered/foreign → ignore (never act on it)
    if (Number(opened.exp) > Date.now()) return; // unexpired → untouched
    const res = await attemptBootDelete(opened.chat, opened.msg, env);
    if (res === 'retryable') return; // leave record (TTL bounds); next pass retries
    await safeKvDelete(name, env);
  } catch (e) { console.error('boot cleanup record error'); }
}
async function runLiveBootCleanup(env) {
  // Scheduled janitor: expired bootstrap messages + consumed-marker retries.
  // Bounded, additive, never touches unrelated keys, never throws outward.
  try {
    const keys = await safeKvListKeys('liveboot_', env);
    if (!keys) return;
    let n = 0;
    for (const name of keys) {
      if (n >= LIVEBOOT_CLEAN_MAX_KEYS) break;
      n++;
      await cleanOneLiveBoot(name, env);
    }
  } catch (e) { console.error('boot cleanup pass error'); }
}

return { BOOTFAIL_MAX, bootThrottleReset, openLiveBootstrap, livebootKey, attemptBootDelete, writeLiveBootCleanMarker, runLiveBootCleanup, mintLiveBootstrap };
}
