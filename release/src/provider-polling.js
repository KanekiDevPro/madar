export function createProviderPolling({apiRequest,budget,delay,POLL_INTERVAL_MS}){
async function pollDoAction(provider, dropletId, actionId, env, wantMs = 20000) {
  const deadline = Date.now() + budget(env, wantMs);
  for (;;) {
    const res = await apiRequest(provider, `/droplets/${dropletId}/actions/${actionId}`, 'GET', null, env);
    if (res.error) {
      // خطای قطعی سمت کلاینت (مثلاً 404) → ادامه‌ی poll بی‌فایده است
      if (res.status && res.status < 500 && res.status !== 429) return { error: true, message: res.message };
    } else {
      const action = res.action || res;
      if (action.status === 'completed') return { success: true, action };
      if (action.status === 'errored') return { error: true, message: '❌ عملیات با خطا مواجه شد.' };
    }
    if (Date.now() + POLL_INTERVAL_MS > deadline) return { error: true, timeout: true, message: '⏳ عملیات بیش از حد طول کشید.' };
    await delay(POLL_INTERVAL_MS);
  }
}
async function pollLinodeStatus(provider, linodeId, env, checkFn, wantMs = 20000) {
  const deadline = Date.now() + budget(env, wantMs);
  for (;;) {
    const res = await apiRequest(provider, `/linode/instances/${linodeId}`, 'GET', null, env);
    if (res.error) {
      if (res.status && res.status < 500 && res.status !== 429) return { error: true, message: res.message };
    } else if (checkFn(res)) {
      return { success: true, data: res };
    }
    if (Date.now() + POLL_INTERVAL_MS > deadline) return { error: true, timeout: true, message: '⏳ عملیات Linode بیش از حد طول کشید.' };
    await delay(POLL_INTERVAL_MS);
  }
}
const waitForLinodeOffline = (p, id, env, ms) => pollLinodeStatus(p, id, env, d => d.status === 'offline', ms);
const waitForLinodeRunning = (p, id, env, ms) => pollLinodeStatus(p, id, env, d => d.status === 'running', ms);

return {pollDoAction,pollLinodeStatus,waitForLinodeOffline,waitForLinodeRunning};
}
