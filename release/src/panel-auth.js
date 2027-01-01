import {safeEqualStr} from './security.js';

export const API_PRINCIPAL=Symbol('verified-api-principal');
export const API_BODY=Symbol('validated-api-body');

export function credential(request){
  return String(request.headers.get('X-Auth-Key')||(request.headers.get('Authorization')||'').replace(/^Bearer\s+/i,'')).trim();
}

export function sameOrigin(request,env){
  const origin=request.headers.get('Origin');
  if(!origin)return !['cross-site','same-site'].includes(request.headers.get('Sec-Fetch-Site'));
  const expected=env.APP_ORIGIN||env.PANEL_URL||env.DASHBOARD_URL||new URL(request.url).origin;
  try{return origin===new URL(expected).origin;}catch{return false;}
}

export async function verifyPanelPrincipal(request,env,openSession,adminIds){
  const candidate=credential(request);
  if(!candidate||candidate.length>2048)return null;
  if(candidate.startsWith('sess_')){
    const session=await openSession(candidate,env);
    return session?Object.freeze({userId:session.userId,role:'admin',kind:'session',sessionId:session.sessionId,expiresAt:session.expiresAt}):null;
  }
  const userId=adminIds(env)[0];
  if(!userId)return null;
  // The lower privilege wins when two static passwords coincide.
  if(env.DASHBOARD_READONLY_PASSWORD&&safeEqualStr(candidate,String(env.DASHBOARD_READONLY_PASSWORD)))
    return Object.freeze({userId,role:'viewer',kind:'static'});
  if(env.DASHBOARD_PASSWORD&&safeEqualStr(candidate,String(env.DASHBOARD_PASSWORD)))
    return Object.freeze({userId,role:'admin',kind:'static'});
  return null;
}

import {getHmacKey,randToken22,b64urlEncode,b64urlDecode,hmacHex,sessionMacInput} from './security.js';
const SESSION_TTL=3600;

export function panelSessions(getAdminIds,controlCall){
async function mintSession(userId, env) {
  // Pre-registry sessions require a fresh Telegram login.
  // Expiry, membership and revocation are checked on every request.
  try {
    const key = await getHmacKey(env);
    if (!key) return null;
    const id = randToken22();
    const exp = Date.now() + SESSION_TTL * 1000;
    const payload = b64urlEncode(JSON.stringify({ u: String(userId), e: exp }));
    const mac = (await hmacHex(key, sessionMacInput(id, payload))).slice(0, 32);
    const registered=await controlCall(env,userId,'auth',{op:'session-register',id,exp});
  if(!registered.ok)return null;
  return { token: `sess_${id}.${payload}.${mac}`, exp };
  } catch (e) { console.error('mintSession failed:', e.message); return null; }
}
async function openSession(candidate, env) {
  try {
    const m = /^sess_([A-Za-z0-9\-_]{22})\.([A-Za-z0-9\-_]+)\.([0-9a-f]{16}|[0-9a-f]{32})$/.exec(String(candidate || ''));
    if (m) {
      // Signed session integrity, expiry and admin membership, with mandatory
      // strongly consistent revocation check. Control-plane outages fail closed.
      const key = await getHmacKey(env);
      if (!key) return null;
      const mac = (await hmacHex(key, sessionMacInput(m[1], m[2]))).slice(0, m[3].length);
      if (!safeEqualStr(mac, m[3])) return null;
      let o; try { o = JSON.parse(b64urlDecode(m[2])); } catch { return null; }
      if (!o || typeof o !== 'object' || !o.u) return null;
      if (!(Number(o.e) > Date.now())) return null;
      if (!getAdminIds(env).includes(String(o.u))) return null;
      try {
        const r = await controlCall(env, String(o.u), 'auth', { op: 'denycheck', id: m[1] });
        if (!r || r.ok !== true || r.denied !== false) return null;
      } catch { return null; }
      return { userId: String(o.u), sessionId:m[1], expiresAt: Number(o.e) };
    }
    if (!/^sess_[A-Za-z0-9\-_]{22}$/.test(String(candidate || ''))) return null;
    // Legacy KV sessions are intentionally revoked on migration to atomic auth.
    return null;

  } catch { return null; }
}

  return {mintSession,openSession};
}
