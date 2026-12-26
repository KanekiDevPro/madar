import {capabilities} from './provider-capabilities.js';
// ---------- لایهٔ آداپتور پرووایدر (مسیر اقدام‌ها) ----------
// شکل HTTP هر اقدام مشترک (قدرت، تغییر سایز، نصب مجدد، اسنپ‌شات، تغییر نام و
// ریست رمز) فقط این‌جا تعریف می‌شود. مسیر پنل وب (executeDirectAction)، ربات
// (executeAction)، جریان تغییر نام متنی و اسنپ‌شات زمان‌بندی‌شده همه همین
// سازنده‌ها را صدا می‌زنند تا endpoint و payload در چند جا واگرا نشود.
// پیش‌شرط‌ها، polling، قفل ایمنی و متن پیام‌ها نزد فراخوان می‌مانند؛ پس رفتار
// عوض نشده است.
//
// پذیره‌های پرووایدر (capabilities) تفاوت‌های واقعی را بیان می‌کنند:
// - requiresStoppedResize / requiresStoppedSnapshot: DO فقط در حالت خاموش
//   تغییر سایز می‌دهد و اسنپ‌شات می‌گیرد.
// - requiresStoppedPasswordReset: Linode فقط برای ماشین خاموش رمز را عوض می‌کند.
// - acceptsRootPassword: Linode رمز روت را در بدنهٔ rebuild/password می‌گیرد؛
//   DO رمز را از طریق ایمیل حساب می‌فرستد و فیلدی نمی‌پذیرد.
const DO_POWER = Object.freeze({ reboot: 'reboot', shutdown: 'shutdown', poweron: 'power_on' });
const LINODE_POWER = Object.freeze({ reboot: 'reboot', shutdown: 'shutdown', poweron: 'boot' });

const doAdapter = {
  type: 'do',
  ...capabilities('do'),
  power(serverId, action) {
    const type = DO_POWER[action];
    if (!type) return null;
    return { path: `/droplets/${serverId}/actions`, method: 'POST', body: { type } };
  },
  resize(serverId, plan) {
    // disk:false keeps the existing disk; only CPU/RAM change.
    return { path: `/droplets/${serverId}/actions`, method: 'POST', body: { type: 'resize', disk: false, size: plan } };
  },
  rebuild(serverId, image) {
    return { path: `/droplets/${serverId}/actions`, method: 'POST', body: { type: 'rebuild', image } };
  },
  snapshot(serverId, name) {
    return { path: `/droplets/${serverId}/actions`, method: 'POST', body: { type: 'snapshot', name } };
  },
  rename(serverId, name) {
    // The v2 reference exposes only GET/DELETE on /v2/droplets/{id}; renaming
    // is documented as the asynchronous `rename` Droplet action. Callers that
    // need the settled name poll the returned action.
    return { path: `/droplets/${serverId}/actions`, method: 'POST', body: { type: 'rename', name } };
  },
  passwordReset(serverId) {
    return { path: `/droplets/${serverId}/actions`, method: 'POST', body: { type: 'password_reset' } };
  },
};

const linodeAdapter = {
  type: 'linode',
  ...capabilities('linode'),
  power(serverId, action) {
    const endpoint = LINODE_POWER[action];
    if (!endpoint) return null;
    return { path: `/linode/instances/${serverId}/${endpoint}`, method: 'POST', body: {} };
  },
  resize(serverId, plan) {
    return { path: `/linode/instances/${serverId}/resize`, method: 'POST', body: { type: plan } };
  },
  rebuild(serverId, image, rootPassword) {
    return { path: `/linode/instances/${serverId}/rebuild`, method: 'POST', body: { image, root_pass: rootPassword } };
  },
  snapshot(serverId, name) {
    return { path: `/linode/instances/${serverId}/backups`, method: 'POST', body: { label: name } };
  },
  rename(serverId, name) {
    // Official v4 reference: PUT /v4/linode/instances/{id} accepts `label` and
    // answers with the updated Linode (synchronous).
    return { path: `/linode/instances/${serverId}`, method: 'PUT', body: { label: name } };
  },
  passwordReset(serverId, rootPassword) {
    return { path: `/linode/instances/${serverId}/password`, method: 'POST', body: { root_pass: rootPassword } };
  },
};

const ADAPTERS = Object.freeze({ do: doAdapter, linode: linodeAdapter });

export function actionAdapterFor(type) {
  return Object.hasOwn(ADAPTERS, type) ? ADAPTERS[type] : null;
}

export const ACTION_ADAPTER_TYPES = Object.freeze(Object.keys(ADAPTERS));
