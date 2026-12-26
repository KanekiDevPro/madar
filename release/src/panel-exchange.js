import { sha256Hex } from './security.js';
import { b64urlDecode } from './security.js';
export function createPanelExchange({ toAsciiDigits, controlCall, jsonResponse, getKv, getAdminIds, safeKvGet, safeKvPut, BOOTFAIL_MAX, authAttemptResponse, apiBody, mintSession, bootThrottleReset, addAudit, splitCbSeal, openLiveBootstrap, safeKvDelete, livebootKey, attemptBootDelete, writeLiveBootCleanMarker, isAuthorized }){
const CONNECT_PWD_TTL_MS = 300000;      // 5 minutes, per spec
// Password consumption is authoritative in the control plane; no KV fallback.
async function setConnectPassword(env, userId, pwd) {
  const h = await sha256Hex(toAsciiDigits(String(pwd).trim()));
  const r = await controlCall(env, userId, 'auth', {op:'pwdput',h,u:String(userId),exp:Date.now()+CONNECT_PWD_TTL_MS});
  return r.ok === true;
}
async function verifyConnectPassword(pwd, env) {
  const h=await sha256Hex(toAsciiDigits(String(pwd).trim()));
  const r=await controlCall(env,'connect','auth',{op:'pwdverify',h});
  return r.ok && r.u ? {u:String(r.u)} : null;
}
async function handleConnectDiag(request, env) {
  // Public diagnostics are bounded and read-only. No KV writes, probes or login histories.
  return jsonResponse({ok:!!env.CONTROL_PLANE&&!!getKv(env)&&!!env.ENCRYPTION_KEY&&getAdminIds(env).length>0,origin:new URL(request.url).origin,
    controlPlaneBackend:env.CONTROL_PLANE?'durable-object':null,
    controlPlaneRoundtrip:env.CONTROL_PLANE?'configured':'not-configured',
    encryptionKeySet:!!env.ENCRYPTION_KEY,adminConfigured:getAdminIds(env).length,
    kvReadWrite:getKv(env)?'configured':'not-configured',codeLoginAvailable:!!env.CONTROL_PLANE});
}
async function logExchange(env, ip, outcome, reason) {
  // Global (not per-IP) tail of recent login exchanges. A VPN/proxy can change
  // the caller IP between the panel attempt and opening /api/diag, which used
  // to hide the recorded failure. This log closes that blind spot.
  try {
    let arr = [];
    try { arr = JSON.parse(await safeKvGet('lastex', env) || '[]'); } catch (e) {}
    if (!Array.isArray(arr)) arr = [];
    arr.push({ at: new Date().toISOString(), ip: String(ip || '').split('.').pop() || '?', outcome, reason: String(reason || '') });
    await safeKvPut('lastex', JSON.stringify(arr.slice(-5)), env, 3600);
  } catch (e) {}
}
async function handleApiBootstrap(request, env, ctx) {
  // One-time exchange: a bootstrap token minted for a Telegram-authenticated
  // admin becomes a short-lived server-side session. POST-only so a token
  // sitting in a URL/query can never validate (no credential in URLs/logs).
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const attempt = await controlCall(env,'connect','auth',{op:'attempt',key:await sha256Hex('bootstrap:'+ip),limit:BOOTFAIL_MAX});
  if (!attempt.ok) return authAttemptResponse(attempt);
  const fail = async (reason, detail) => {
    // Attempt budget was reserved atomically before credential verification.
    // Record WHY this exchange failed (category + short detail, never secrets)
    // so /api/diag can show the admin the exact cause instead of a guess.
    try { await safeKvPut('lastconn_' + String(ip).slice(0, 64), JSON.stringify({ reason: String(reason || 'unknown'), detail: String(detail || '').slice(0, 160), at: Date.now() }), env, 3600); } catch (e) {}
    await logExchange(env, ip, 'fail', reason);
    return jsonResponse({ ok: false, error: true, message: 'پیوند ورود نامعتبر یا منقضی شده است.' }, 401);
  };
  const body = await apiBody(request, env);
  // Manual /password exchange: durable consume-once, five-minute, admin-bound.
  // The removed /code command and KV mirrors cannot authorize a session.
  // Persian/Arabic keyboard digits (۰۱۲۳۴۵۶۷۸۹ / ٠١٢٣٤٥٦٧٨٩) are normalized
  // to ASCII so a password typed with a Farsi keyboard works exactly the same.
  const pwd = body && typeof body.password === 'string' ? toAsciiDigits(body.password.trim()) : '';
  if (pwd) {
    if (pwd.length < 4 || pwd.length > 64) return fail('pwd-format');
    const v = await verifyConnectPassword(pwd, env);
    if (!v) return fail('pwd-not-found');
    if (!getAdminIds(env).includes(String(v.u))) return fail('pwd-user-not-admin');
    const sess = await mintSession(String(v.u), env);
    if (!sess) return jsonResponse({ error: true, message: 'ایجاد نشست ممکن نشد.' }, 500);
    await bootThrottleReset(ip, env);
    await logExchange(env, ip, 'ok', 'password');
    await addAudit(String(v.u), env, { a: 'live_bootstrap_password', id: 'NOC-WEB', p: 'webauth' });
    return jsonResponse({ ok: true, session: sess.token, expiresAt: sess.exp, adminId: String(v.u) }, 200);
  }
  const wire = body && typeof body.bootstrap === 'string' ? body.bootstrap.trim() : '';
  const parts = splitCbSeal(wire);
  if (!parts) return fail('link-format');
  let aud = '';
  try { aud = new URL(request.url).origin; } catch { return fail('link-aud'); }
  const whyOpts = {};
  const opened = await openLiveBootstrap(parts.token, parts.seal, aud, env, whyOpts);
  if (!opened) return fail('link-' + (whyOpts.reason || 'invalid'));
  const consumed=await controlCall(env,opened.userId,'auth',{op:'lbconsume',key:opened.token});
  // Replay or unavailable authoritative storage fails closed. KV mirrors
  // never substitute for the durable consume operation.
  if(!consumed.ok)return fail('link-replay');
  // Single-use: consume BEFORE minting the session so a replay finds nothing.
  await safeKvDelete(livebootKey(opened.token), env);
  try { await controlCall(env, opened.userId, 'auth', { op: 'lbdel', key: opened.token }); } catch (e) {}
  const sess = await mintSession(opened.userId, env);
  if (!sess) return jsonResponse({ error: true, message: 'ایجاد نشست ممکن نشد.' }, 500);
  await bootThrottleReset(ip, env);
  await logExchange(env, ip, 'ok', 'link');
  // Best-effort origin-message cleanup (Phase 7.1). Deletion is NOT part of
  // authentication correctness: any outcome below still returns success.
  // Identifiers come solely from the MAC-verified record, never the browser.
  const cleanup = attemptBootDelete(opened.chat, opened.msg, env).then(result => {
    if (result === 'retryable') return writeLiveBootCleanMarker(opened.token, opened, env);
  });
  if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(cleanup);
  else await cleanup;
  await addAudit(opened.userId, env, { a: 'live_bootstrap', id: 'NOC-WEB', p: 'webauth' });
  // Secret isolation: the response carries ONLY the session bearer plus
  // metadata — never DASHBOARD_PASSWORD, WEBHOOK_SECRET, or provider tokens.
  return jsonResponse({ ok: true, session: sess.token, expiresAt: sess.exp, adminId: opened.userId }, 200);
}

async function handleApiRevoke(request, env) {
  if (!await isAuthorized(request, env)) return jsonResponse({ error: true, message: 'ابتدا وارد حساب شوید.' }, 401);
  const hKey = request.headers.get('X-Auth-Key') || (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  const candidate = String(hKey || '').trim();
  const sm = /^sess_([A-Za-z0-9\-_]{22})\.([A-Za-z0-9\-_]+)\.([0-9a-f]{16}|[0-9a-f]{32})$/.exec(candidate);
  if (sm) {
    // Stateless session: revoke via the strongly consistent deny list.
    let until = Date.now() + 86400000;
    try { const o = JSON.parse(b64urlDecode(sm[2])); if (Number(o.e) > Date.now()) until = Number(o.e); } catch {}
    const r = await controlCall(env, 'sessions', 'auth', { op: 'deny', id: sm[1], until });
    return jsonResponse({ ok:r.ok === true, revoked:r.ok === true, ...(r.ok ? {} : {message:'ابطال نشست تأیید نشد؛ دوباره تلاش کنید.'}) }, r.ok ? 200 : 503);
  }
  if (/^sess_[A-Za-z0-9\-_]{22}$/.test(candidate)) {
    await safeKvDelete(candidate, env);
    return jsonResponse({ ok: true, revoked: true }, 200);
  }
  return jsonResponse({ ok: true, revoked: false }, 200);
}

return { setConnectPassword, handleConnectDiag, handleApiBootstrap, handleApiRevoke, verifyConnectPassword };
}
