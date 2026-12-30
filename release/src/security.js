// Security primitives: hashing, HMAC, AES-GCM token vault, password
// generation, constant-time comparison and session token helpers.
// Extracted from worker.js (audit 2026-11-10, finding #4 first step) —
// behavior preserved verbatim; the suite is the pin.
import { isValidProvisionPassword } from './password-policy.js';
const enc = new TextEncoder();

async function sha256Hex(data) {
  const buf = typeof data === 'string' ? enc.encode(data) : data;
  const h = await crypto.subtle.digest('SHA-256', buf);
  return [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, '0')).join('');
}
async function hmacBytes(keyBytes, data) {
  const key = await crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, typeof data === 'string' ? enc.encode(data) : data);
  return new Uint8Array(sig);
}

async function safeEqual(a, b) {
  try {
    const enc = new TextEncoder();
    const ha = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(String(a))));
    const hb = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(String(b))));
    let diff = 0;
    for (let i = 0; i < ha.length; i++) diff |= ha[i] ^ hb[i];
    return diff === 0;
  } catch (e) { return false; }
}

// ---------- امنیت: رمزنگاری توکن ----------
async function getEncryptionKey(env, usages) {
  if (!env.ENCRYPTION_KEY) return null;
  try {
    const enc = new TextEncoder().encode(env.ENCRYPTION_KEY);
    const hash = await crypto.subtle.digest('SHA-256', enc);
    return await crypto.subtle.importKey('raw', hash, { name: 'AES-GCM' }, false, usages || ['encrypt', 'decrypt']);
  } catch (e) { console.error('Encryption key import failed'); return null; }
}
async function getHmacKey(env) {
  if (!env.ENCRYPTION_KEY) return null;
  try {
    const enc = new TextEncoder().encode('cbmac:' + env.ENCRYPTION_KEY);
    const hash = await crypto.subtle.digest('SHA-256', enc);
    return await crypto.subtle.importKey('raw', hash, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
  } catch (e) { console.error('HMAC key import failed'); return null; }
}
async function encryptToken(token, env) {
  // Fail closed: missing key or AES-GCM failure must never yield plaintext.
  // Callers treat null as "do not persist, tell the user".
  const key = await getEncryptionKey(env);
  if (!key) { console.error('Token encrypt refused: no ENCRYPTION_KEY'); return null; }
  try {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(token));
    const combined = new Uint8Array(iv.length + cipher.byteLength);
    combined.set(iv, 0);
    combined.set(new Uint8Array(cipher), iv.length);
    let binary = '';
    combined.forEach(b => binary += String.fromCharCode(b));
    return 'enc:' + btoa(binary);
  } catch (e) { console.error('Token encrypt failed'); return null; }
}
async function decryptToken(stored, env) {
  if (!stored || !stored.startsWith('enc:')) return stored;
  const key = await getEncryptionKey(env);
  if (!key) { console.error('Encrypted token found but no ENCRYPTION_KEY set'); return null; }
  try {
    const binary = atob(stored.slice(4));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12) }, key, bytes.slice(12));
    return new TextDecoder().decode(plain);
  } catch (e) { console.error('Token decrypt failed'); return null; }
}

// ---------- رمز امن ----------
function isValidPassword(p) {
  return isValidProvisionPassword(p);
}

async function hmacHex(key, data) {
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(String(data)));
  return [...new Uint8Array(sig)].map(b => b.toString(16).padStart(2, '0')).join('');
}

function newSessionToken() {
  // 128-bit crypto-random bearer, URL-safe, unguessable (never sequential).
  return 'sess_' + randToken22();
}
function randToken22() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function b64urlEncode(str) { return btoa(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
function b64urlDecode(str) { return atob(String(str).replace(/-/g, '+').replace(/_/g, '/')); }
function sessionMacInput(id, payloadB64) { return 'session|' + id + '|' + payloadB64; }

function safeEqualStr(a, b) {
  const x = String(a || ''), y = String(b || '');
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return diff === 0;
}

export { safeEqual, safeEqualStr, sha256Hex, hmacBytes, hmacHex, getEncryptionKey, getHmacKey, encryptToken, decryptToken, isValidPassword, newSessionToken, randToken22, b64urlEncode, b64urlDecode, sessionMacInput };
