export class ApiFault extends Error {
  constructor(code, status, message) { super(message); this.code = code; this.status = status; }
}
export const API_METHODS = Object.freeze({
  '/api/auth': 'GET', '/api/diag': 'GET', '/api/trust/diag': 'GET',
  '/api/bootstrap': 'POST', '/api/revoke': 'POST', '/api/servers': 'GET', '/api/server-traffic': 'POST',
  '/api/billing': 'GET', '/api/audit': 'GET', '/api/catalog': 'GET', '/api/favorites': 'GET',
  '/api/operation': 'GET', '/api/operation/ack': 'POST', '/api/operation/read': 'POST', '/api/action': 'POST', '/api/create-server': 'POST',
  '/api/alert': 'POST', '/api/bot-message': 'POST',
  // Panel preferences are presentation state only (density, saved views) and
  // never touch providers; they are split into read/write paths so each route
  // keeps exactly one HTTP method like every other API route.
  '/api/prefs': 'GET', '/api/prefs/save': 'POST', '/api/prefs/reset': 'POST',
  // Bot intake review (FINDINGS row 02): admin-only list of the durable
  // intake ledger plus a close action for interrupted updates.
  '/api/intake': 'GET', '/api/intake/close': 'POST',
  // ControlPlane disaster recovery: read-only paged export and an
  // admin-only restore that is a dry run unless `apply` is true.
  '/api/backup': 'GET', '/api/backup/restore': 'POST', '/api/backup/status': 'GET', '/api/backup/retention/preview': 'GET', '/api/backup/legalhold': 'POST',
  '/api/aws/scope-migration': 'POST',
  '/api/workspace': 'GET', '/api/workspace/save': 'POST',
  '/api/connections':'GET', '/api/connections/update':'POST',
  '/api/operator-access': 'GET', '/api/operator-access/update': 'POST',
  '/api/account-reports': 'GET', '/api/account-reports/settings': 'POST',
});
const fields = {
  '/api/account-reports/settings': { providerId: 64, frequency: 10, routine: true },
  '/api/workspace/save': { publicKey: 1024, metadata: 4500, revision: 36, action: 20, providerId: 64, serverId: 64, name: 40, id: 36, region: 128, size: 128, image: 128 },
  '/api/connections/update': { action: 20, type: 10, providerId: 64, keyId: 40, secret: 128, region: 40, token: 512, revision: 64 },
  '/api/operator-access/update': { reason: 200, action: 10, providerId: 64, target: 16, role: 10, id: 36 },
  '/api/server-traffic': { ticket: 8000 },
  '/api/bootstrap': { password: 64, bootstrap: 2048 }, '/api/revoke': {},
  '/api/operation/ack': { providerId: 64, serverId: 64, operationId: 64 },
  '/api/operation/read': { providerId: 64, serverId: 64, operationId: 64 },
  '/api/action': { providerId: 64, serverId: 64, action: 32, param: 128, password: 64, confirmName: 128 },
  '/api/create-server': { providerId: 64, providerType: 16, name: 63, region: 128, size: 128, image: 128, password: 64, sshPublicKey: 1024, count: 2, ipv6: true, monitoring: true, backups: true, retryOf: 64 },
  '/api/alert': { message: 2000 }, '/api/bot-message': { message: 2000 },
  '/api/prefs/save': { density: 16, periodLimit: 16, views: 4096, revision: 36 },
  '/api/prefs/reset': { revision: 36 },
  '/api/intake/close': { id: 64 },
  // `entries` is a structured [[key, value], ...] list; the descriptor caps its
  // size and key shape so the flat string/boolean rules stay unchanged.
  '/api/backup/restore': { scope: 16, providerId: 64, mode: 16, apply: true, entries: {maxItems: 200, maxKeyLength: 200} },
  '/api/backup/legalhold': { scope: 16, providerId: 64, enabled: true, reason: 200 },
  '/api/aws/scope-migration': { providerId: 64, action: 16, previewDigest: 64 },
};
const bodyLimits = { '/api/backup/restore': 262144 };
const required = { '/api/operation/ack': ['providerId', 'serverId', 'operationId'], '/api/operation/read': ['providerId', 'serverId', 'operationId'], '/api/action': ['providerId', 'serverId', 'action'], '/api/create-server': ['providerType', 'name', 'region', 'size', 'image'], '/api/bot-message': ['message'] };
const queryFields = { '/api/servers': ['providerId'], '/api/billing': ['provider'], '/api/catalog': ['providerId', 'region'], '/api/operation': ['providerId', 'id', 'serverId', 'cursor'],  '/api/backup': ['page', 'prefix', 'scope', 'providerId'], '/api/backup/status': ['scope', 'providerId'], '/api/backup/retention/preview': ['scope', 'providerId'] };
export function validateApiQuery(url) {
  const seen = new Set();
  for (const [key, value] of url.searchParams) {
    const validValue = key === 'cursor' ? /^[A-Za-z0-9_-]{1,3000}$/.test(value) : value && value.length <= 64;
    if (!(queryFields[url.pathname] || []).includes(key) || seen.has(key) || !validValue) throw new ApiFault('INVALID_QUERY', 400, 'پارامترهای درخواست معتبر نیستند.');
    seen.add(key);
  }
  if (seen.has('cursor') && (!seen.has('serverId') || seen.has('id'))) throw new ApiFault('INVALID_QUERY', 400, 'ادامهٔ فهرست به تاریخچهٔ همین سرور نیاز دارد.');
  const provider = url.searchParams.get('provider');
  if (provider && !['do', 'linode', 'aws'].includes(provider)) throw new ApiFault('INVALID_QUERY', 400, 'دیتاسنتر معتبر نیست.');
}
export async function readApiBody(request, pathname) {
  const max = bodyLimits[pathname] || 65536;
  if (Number(request.headers.get('Content-Length')) > max) throw new ApiFault('BODY_TOO_LARGE', 413, 'حجم درخواست بیش از حد مجاز است.');
  const reader = request.body?.getReader();
  let size = 0; const chunks = [];
  if (reader) {
    try {
      for (;;) {
        const { done, value } = await reader.read(); if (done) break;
        size += value.byteLength;
        if (size > max) { await reader.cancel(); throw new ApiFault('BODY_TOO_LARGE', 413, 'حجم درخواست بیش از حد مجاز است.'); }
        chunks.push(value);
      }
    } finally { reader.releaseLock(); }
  }
  const bytes = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  let body;
  try { body = JSON.parse(new TextDecoder().decode(bytes)); } catch { throw new ApiFault('INVALID_JSON', 400, 'ساختار JSON درخواست معتبر نیست.'); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ApiFault('INVALID_BODY', 400, 'درخواست باید یک شیء JSON باشد.');
  const schema = fields[pathname] || {};
  for (const [key, value] of Object.entries(body)) {
    if (!Object.hasOwn(schema, key)) throw new ApiFault('INVALID_FIELD', 400, 'درخواست شامل فیلد ناشناخته است.');
    const rule = schema[key];
    if (rule && typeof rule === 'object') {
      if (!Array.isArray(value) || value.length > rule.maxItems) throw new ApiFault('INVALID_FIELD', 400, 'فهرست رکوردهای پشتیبان معتبر نیست.');
      for (const item of value) {
        if (!Array.isArray(item) || item.length !== 2 || typeof item[0] !== 'string' || !item[0] || item[0].length > rule.maxKeyLength || /[\x00-\x1f]/.test(item[0])) throw new ApiFault('INVALID_FIELD', 400, 'رکورد پشتیبان معتبر نیست.');
      }
    } else if (key === 'count') {
      if (!((typeof value === 'number' && Number.isInteger(value)) || (typeof value === 'string' && /^\d{1,2}$/.test(value))) || Number(value) < 1 || Number(value) > 10) throw new ApiFault('INVALID_FIELD', 400, 'تعداد معتبر نیست.');
    } else if (rule === true ? typeof value !== 'boolean' : typeof value !== 'string' || value.length > rule || /[\x00-\x1f]/.test(value)) {
      throw new ApiFault('INVALID_FIELD', 400, 'نوع یا طول یکی از فیلدها معتبر نیست.');
    }
  }
  for (const key of required[pathname] || []) if (typeof body[key] !== 'string' || !body[key].trim()) throw new ApiFault('MISSING_FIELD', 400, 'یکی از فیلدهای الزامی ارسال نشده است.');
  return body;
}
