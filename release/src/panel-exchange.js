import { sha256Hex } from './security.js';
import { API_PRINCIPAL } from './panel-auth.js';
export function createPanelExchange({ newCbToken, toAsciiDigits, controlCall, jsonResponse, getKv, getAdminIds, safeKvGet, safeKvPut, BOOTFAIL_MAX, authAttemptResponse, apiBody, mintSession, bootThrottleReset, addAudit, splitCbSeal, openLiveBootstrap, safeKvDelete, livebootKey, attemptBootDelete, writeLiveBootCleanMarker, authenticatePrincipal }){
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
  return r.ok && r.u ? {u:String(r.u),...(r.message?{message:r.message}:{})} : null;
}
async function handleConnectDiag(request, env) {
  // Public diagnostics are bounded and read-only. No KV writes, probes or login histories.
  return jsonResponse({ok:!!env.CONTROL_PLANE&&!!getKv(env)&&!!env.ENCRYPTION_KEY&&getAdminIds(env).length>0,origin:new URL(request.url).origin,
    controlPlaneBackend:env.CONTROL_PLANE?'durable-object':null,
    controlPlaneRoundtrip:env.CONTROL_PLANE?'configured':'not-configured',
    encryptionKeySet:!!env.ENCRYPTION_KEY,adminConfigured:getAdminIds(env).length,
    kvReadWrite:getKv(env)?'configured':'not-configured',codeLoginAvailable:!!env.CONTROL_PLANE});
}
async function rememberCodeMessage(env,userId,pwd,chat,msg){
  if(!Number.isSafeInteger(msg)||msg<=0)return;
  const h=await sha256Hex(pwd);
  const attached=await controlCall(env,userId,'auth',{op:'pwdmessage',h,message:{chat,msg}});
  if(!attached.ok){await attemptBootDelete(chat,msg,env);return;}
  await writeLiveBootCleanMarker(newCbToken(),{userId,chat,msg},env,Date.now()+CONNECT_PWD_TTL_MS);
}
async function handleApiBootstrap(request, env, ctx) {
  // One-time exchange: a bootstrap token minted for a Telegram-authenticated
  // admin becomes a short-lived server-side session. POST-only so a token
  // sitting in a URL/query can never validate (no credential in URLs/logs).
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const attempt = await controlCall(env,'connect','auth',{op:'attempt',key:await sha256Hex('bootstrap:'+ip),limit:BOOTFAIL_MAX});
  if (!attempt.ok) return authAttemptResponse(attempt);
  const fail = async (..._unused) => {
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
    if(v.message)await attemptBootDelete(v.message.chat,v.message.msg,env);
    if (!getAdminIds(env).includes(String(v.u))) return fail('pwd-user-not-admin');
    const sess = await mintSession(String(v.u), env);
    if (!sess) return jsonResponse({ error: true, message: 'ایجاد نشست ممکن نشد.' }, 500);
    await bootThrottleReset(ip, env);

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
  const principal = env[API_PRINCIPAL] ?? await authenticatePrincipal(request,env);
  if (!principal) return jsonResponse({ error: true, message: 'ابتدا وارد حساب شوید.' }, 401);
  if (principal?.kind === 'session') {
    const r = await controlCall(env, principal.userId, 'auth', { op: 'deny', id: principal.sessionId, until: principal.expiresAt });
    return jsonResponse({ ok:r.ok === true, revoked:r.ok === true, ...(r.ok ? {} : {message:'ابطال نشست تأیید نشد؛ دوباره تلاش کنید.'}) }, r.ok ? 200 : 503);
  }
  return jsonResponse({ ok: true, revoked: false }, 200);
}

return { rememberCodeMessage, setConnectPassword, handleConnectDiag, handleApiBootstrap, handleApiRevoke, verifyConnectPassword };
}
