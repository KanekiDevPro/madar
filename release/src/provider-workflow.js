export function createProviderWorkflow({POLL_INTERVAL_MS, actionAdapterFor, apiRequest, awsDescribeInstance, ec2Query, getBasicDetails, hasTime, parseReturnOk}){
async function waitAwsState(provider, env, serverId, wanted, attempts = 3) {
  for (let i = 0; i < attempts; i++) {
    const det = await awsDescribeInstance(provider, env, serverId);
    if (!det.error && String(det.instance.state || '').toLowerCase() === wanted) return wanted;
    if (i === attempts - 1 || !hasTime(env, POLL_INTERVAL_MS)) break;
    await new Promise(r => setTimeout(r, POLL_INTERVAL_MS));
  }
  const det = await awsDescribeInstance(provider, env, serverId);
  return !det.error && String(det.instance.state || '').toLowerCase() === wanted ? wanted : null;
}
async function waitDoOff(provider, serverId, env, attempts = 3) {
  for (let i = 0; i < attempts; i++) {
    const d = await getBasicDetails(provider, serverId, env);
    if (!d.error && d.status === 'off') return 'off';
    if (i === attempts - 1 || !hasTime(env, POLL_INTERVAL_MS)) break;
    await new Promise(r => setTimeout(r, POLL_INTERVAL_MS));
  }
  return null;
}
function reqOf(req) { return [req.path, req.method, req.body]; }
// Executes ONE workflow step with the shared receipt bookkeeping (dispatch/
// pending ride inside ec2Query/apiRequest). Returns {ok:true}, or
// {ok:true,continuation:true} when the verification budget ran out (the
// receipt stays resumable), or {error:true,...}.
async function runWorkflowStep(step, provider, serverId, param, env) {
  const isAws = provider.type === 'aws';
  const adapter = actionAdapterFor(provider.type);
  try {
    let r;
    if (step === 'stop') {
      r = isAws ? await ec2Query(provider, env, 'StopInstances', { 'InstanceId.1': serverId })
        : await apiRequest(provider, ...reqOf(adapter.power(serverId, 'shutdown')), env);
      if (r.error || (isAws && !parseReturnOk(r.xml || ''))) return { error: true, unknown: !!r.unknown, message: r.message || 'پاسخ دیتاسنتر موفق نبود.' };
      const done = isAws ? await waitAwsState(provider, env, serverId, 'stopped') === 'stopped' : await waitDoOff(provider, serverId, env) === 'off';
      return done ? { ok: true } : { ok: true, continuation: true };
    }
    if (step === 'resize') {
      r = isAws ? await ec2Query(provider, env, 'ModifyInstanceAttribute', { 'InstanceId': serverId, 'InstanceType.Value': param })
        : await apiRequest(provider, ...reqOf(adapter.resize(serverId, param)), env);
    } else if (step === 'start') {
      r = isAws ? await ec2Query(provider, env, 'StartInstances', { 'InstanceId.1': serverId })
        : await apiRequest(provider, ...reqOf(adapter.power(serverId, 'poweron')), env);
    } else {
      return { error: true, message: 'مرحلهٔ عملیات مشخص نیست.' };
    }
    if (r.error || (isAws && !parseReturnOk(r.xml || ''))) return { error: true, unknown: !!r.unknown, message: r.message || 'پاسخ دیتاسنتر موفق نبود.' };
    return { ok: true };
  } catch (e) {
    return { error: true, unknown: true, message: 'تکمیل مرحلهٔ عملیات تأیید نشد. پیش از تکرار، رسید را بررسی کنید.' };
  }
}
// Read-only observation of the workflow-relevant state of a resource.
async function observeResource(provider, serverId, env) {
  try {
    if (provider.type === 'aws') {
      const det = await awsDescribeInstance(provider, env, serverId);
      if (det.error) return null;
      return { state: String(det.instance.state || '').toLowerCase(), instanceType: det.instance.instanceType || null };
    }
    const d = await getBasicDetails(provider, serverId, env);
    if (d.error) return null;
    return { state: d.status === 'off' ? 'off' : d.status === 'active' ? 'active' : String(d.status), size: d.plan || null };
  } catch { return null; }
}

return {runWorkflowStep,observeResource};
}
