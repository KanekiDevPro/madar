// ---------- دفتر خطاهای بی‌صدا ----------
// پیش‌تر چند مسیر best-effort با `catch {}` خطا را کامل دور می‌ریختند: کاربر
// فقط «داده نیست» می‌دید و هیچ نشانی از علت نداشت. این ماژول آخرین خطاهای
// عملیاتی را (حداکثر ۵ مورد، ۲۴ ساعت) در KV نگه می‌دارد تا پنل و ربات بتوانند
// یک خط صادق نشان دهند.
// قواعد:
// - context ثابت و کوتاه است (مثل 'price:inventory')، نه پیام کاربر.
// - پیام خطا پیش از ذخیره پاک‌سازی می‌شود (توکن/هدر/کلید/url-credential).
// - نوشتن خطا هرگز نباید مسیر اصلی را بشکند؛ فراخوان همه‌چیز را try می‌کند.
// - throttle در حافظهٔ isolate جلوی سیل نوشتن (مثلاً ۴۰ سرور با قیمت ناموفق)
//   را می‌گیرد؛ در نتیجه آخرین وضعیت پایدار می‌ماند، نه هزار نسخه از یک خطا.

export const LAST_ERROR_KEY_PREFIX = 'last_errors_';
export const LAST_ERROR_KEEP = 5;
export const LAST_ERROR_TTL = 86400;
export const ERROR_THROTTLE_MS = 60000;

/** @param {unknown} value @param {number} max */
export function sanitizeErrorText(value, max = 240) {
  const source = value == null
    ? ''
    : (typeof value === 'object' && value !== null && 'message' in value ? String(value.message || '') : String(value));
  // Do not try to reconstruct a partially quoted password, key or POST body.
  // Drop the entire diagnostic if it looks like a credential assignment.
  if (/\b(?:root[_-]?pass(?:word)?|password|pwd|bootstrap|api[_-]?key|aws[_-]?secret(?:accesskey)?|bot[_-]?token|x-telegram-bot-api-secret-token)["']?\s*[:=]|api\.telegram\.org\/bot|-----BEGIN [A-Z ]*PRIVATE KEY-----/i.test(source)) {
    return '[redacted]';
  }
  const cleaned = source
    .replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer ***')
    .replace(/\bX-Auth-Key\s*:\s*[^\s,;]+/gi, 'X-Auth-Key: ***')
    .replace(/\b(?:AKIA|ASIA|AGPA|AIDA)[0-9A-Z]{16}\b/g, '***')
    .replace(/\beyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\b/g, '***')
    .replace(/([?&](?:token|key|secret|password|access_token)=)[^&\s]+/gi, '$1***')
    .replace(/\b[A-Fa-f0-9]{32,}\b/g, '***')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.slice(0, max);
}

/** @param {{context:string,error:unknown,at?:number}} input */
export function errorEntry({ context, error, at = Date.now() }) {
  return { context: sanitizeErrorText(context, 64) || 'unknown', message: sanitizeErrorText(error) || 'unknown error', at };
}

/**
 * Dedupes repeated notes for the same context inside one isolate.
 * @param {number} windowMs
 * @param {number} maxKeys
 */
export function createErrorThrottle(windowMs = ERROR_THROTTLE_MS, maxKeys = 300) {
  const seen = new Map();
  return {
    /** @param {string} key @param {number} now */
    shouldRecord(key, now = Date.now()) {
      const last = seen.get(key) || 0;
      if (now - last < windowMs) return false;
      seen.set(key, now);
      if (seen.size > maxKeys) {
        let oldestKey = null, oldestAt = Infinity;
        for (const [k, at] of seen) if (at < oldestAt) { oldestAt = at; oldestKey = k; }
        if (oldestKey != null) seen.delete(oldestKey);
      }
      return true;
    },
    reset() { seen.clear(); },
  };
}

/**
 * @param {{read:(key:string)=>Promise<string|null|undefined>, write:(key:string,value:string)=>Promise<unknown>, userId:string|number|undefined, context:string, error:unknown, now?:number, keep?:number}} input
 */
export async function recordError({ read, write, userId, context, error, now = Date.now(), keep = LAST_ERROR_KEEP }) {
  const target = String(userId == null ? 'system' : userId);
  const entry = errorEntry({ context, error, at: now });
  let list = await readErrors({read,userId:target});
  // Same context replaces its older entry: five distinct contexts are more
  // useful than five copies of one repeating failure.
  list = [entry, ...list.filter(e => e.context !== entry.context)].slice(0, Math.max(1, keep));
  await write(LAST_ERROR_KEY_PREFIX + target, JSON.stringify(list));
  return entry;
}

/** @param {{read:(key:string)=>Promise<string|null|undefined>, userId:string|number|undefined}} input */
export async function readErrors({ read, userId }) {
  const target = String(userId == null ? 'system' : userId);
  try {
    const raw = await read(LAST_ERROR_KEY_PREFIX + target);
    const parsed = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(e => e && typeof e === 'object' && typeof e.context === 'string')
      .map(e => errorEntry({context:e.context, error:e.message, at:Number(e.at)||0}));
  } catch {
    return [];
  }
}

/** @param {{read:(key:string)=>Promise<string|null|undefined>, userId:string|number|undefined}} input */
export async function readLatestError({ read, userId }) {
  const list = await readErrors({ read, userId });
  return list.length ? list[0] : null;
}
