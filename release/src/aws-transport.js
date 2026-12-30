import {uncertainMessage} from './operation-messages.js';
import { hmacBytes, sha256Hex } from './security.js';
import { tagVal, parseSecurityGroupsXml, parseGroupId, parseEc2Error, normalizeAwsError, parseSnapshotIds, parseVolumeId } from './aws-responses.js';
import { awsScopeName } from './aws-scope-migration.js';
import { providerRetryAt } from './provider-cooldown.js';

export function createAwsTransport({ isValidAwsRegion, fetchTimeoutMs, isValidSgId, AWS_DEFAULT_REGION, providerCooldown, recordAwsHealthFromFailure, clearAwsHealthOnSuccess, mutationGuard, controlCall }){
// ---------- SigV4 (Workers-compatible, SubtleCrypto only) ----------
const enc = new TextEncoder();
function awsAmzDate(d) {
  const x = d || new Date();
  const p = (n, l = 2) => String(n).padStart(l, '0');
  return `${x.getUTCFullYear()}${p(x.getUTCMonth() + 1)}${p(x.getUTCDate())}T${p(x.getUTCHours())}${p(x.getUTCMinutes())}${p(x.getUTCSeconds())}Z`;
}
async function awsV4Signature({ secretAccessKey, dateStamp, region, service, stringToSign }) {
  const kDate = await hmacBytes(enc.encode('AWS4' + secretAccessKey), dateStamp);
  const kRegion = await hmacBytes(kDate, region);
  const kService = await hmacBytes(kRegion, service);
  const kSigning = await hmacBytes(kService, 'aws4_request');
  const sig = await hmacBytes(kSigning, stringToSign);
  return [...sig].map(b => b.toString(16).padStart(2, '0')).join('');
}
// Builds signed headers for an EC2 Query POST. Returns {url, headers, body}.
// Generic SigV4 signer for any AWS service (Query + JSON protocols).
// Signs host + x-amz-date (+ session token); Content-Type / X-Amz-Target stay unsigned.
async function awsSignService({ service, region, host = undefined, method = 'POST', path = '/', query = '', payload = '', accessKeyId, secretAccessKey, sessionToken, now = undefined }) {
  if (!accessKeyId || !secretAccessKey) throw new Error('missing-credentials');
  if (!service || !region) throw new Error('invalid-service');
  const h = host || `${service}.${region}.amazonaws.com`;
  const amzDate = awsAmzDate(now);
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = await sha256Hex(payload);
  const headersToSign = { host: h, 'x-amz-date': amzDate };
  if (sessionToken) headersToSign['x-amz-security-token'] = sessionToken;
  const signedNames = Object.keys(headersToSign).sort();
  const NL2 = '\n';
  const canonicalHeaders = signedNames.map(k => `${k}:${String(headersToSign[k]).trim()}${NL2}`).join('');
  const canonicalRequest = [method, path, query, canonicalHeaders, signedNames.join(';'), payloadHash].join(NL2);
  const scope = `${dateStamp}/${region}/${service}/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, await sha256Hex(canonicalRequest)].join(NL2);
  const signature = await awsV4Signature({ secretAccessKey, dateStamp, region, service, stringToSign });
  const headers = {
    'X-Amz-Date': amzDate,
    Authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${signedNames.join(';')}, Signature=${signature}`
  };
  if (sessionToken) headers['X-Amz-Security-Token'] = sessionToken;
  return { url: `https://${h}${path}${query ? `?${query}` : ''}`, headers };
}
// AWS credentials resolve per datacenter first, then fall back to the Worker
// secrets used by older installations. Provider credentials are only ever held
// in memory (decrypted) and at rest as AES-GCM ciphertext in KV.
function awsKeys(env, provider) {
  const storedId = provider && provider.type === 'aws' ? String(provider.awsKeyId || '').trim() : '';
  const storedSecret = provider && provider.type === 'aws' ? String(provider.awsSecretPlain || '').trim() : '';
  if (storedId && storedSecret) return { id: storedId, secret: storedSecret, session: String(provider.awsSessionPlain || '').trim() };
  const id = String(env.AWS_ACCESS_KEY_ID || env.AWS_ACCESS_KEY || '').trim();
  const secret = String(env.AWS_SECRET_ACCESS_KEY || env.AWS_SECRET_KEY || '').trim();
  const session = String(env.AWS_SESSION_TOKEN || '').trim();
  return { id, secret, session };
}
async function awsSignEc2({ region, accessKeyId, secretAccessKey, sessionToken, action, params, now = undefined }) {
  if (!isValidAwsRegion(region)) throw new Error('invalid-region');
  const bodyParams = { Action: action, Version: '2016-11-15', ...params };
  const body = Object.keys(bodyParams).sort().map(k => `${encodeURIComponent(k)}=${encodeURIComponent(bodyParams[k])}`).join('&');
  const signed = await awsSignService({ service: 'ec2', region, method: 'POST', path: '/', query: '', payload: body, accessKeyId, secretAccessKey, sessionToken, now });
  signed.headers['Content-Type'] = 'application/x-www-form-urlencoded; charset=utf-8';
  return { url: signed.url, headers: signed.headers, body };
}

// A successful EC2 listing proves access, but it cannot identify the AWS
// account behind credentials (for example when the account has no instances).
// Keep this fingerprint separate from the existing operational actor address.
async function awsCallerFingerprint(provider, env) {
  const region = provider.region || awsDefaultRegion(env);
  if (!awsEnvReady(env, provider) || !isValidAwsRegion(region)) return null;
  const { id, secret, session } = awsKeys(env, provider);
  const body = 'Action=GetCallerIdentity&Version=2011-06-15';
  try {
    const signed = await awsSignService({
      service: 'sts', region, payload: body, accessKeyId: id, secretAccessKey: secret, sessionToken: session
    });
    const timeout = fetchTimeoutMs(env, 3500);
    if (!timeout) return null;
    const response = await fetch(signed.url, {
      method: 'POST', body, redirect: 'manual', signal: AbortSignal.timeout(timeout),
      headers: { ...signed.headers, 'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8' }
    });
    if (!response.ok) return null;
    const xml = await response.text();
    const result = xml.match(/<GetCallerIdentityResult>([\s\S]*?)<\/GetCallerIdentityResult>/)?.[1];
    if (xml.length > 8192 || !result) return null;
    const account = tagVal(result, 'Account');
    const arn = tagVal(result, 'Arn');
    if (!account || !/^\d{12}$/.test(account) || !arn) return null;
    const parts = arn.split(':', 6);
    if (parts[0] !== 'arn' || parts[1] !== 'aws' || !['iam', 'sts'].includes(parts[2]) || parts[3] || parts[4] !== account || !parts[5]) return null;
    return sha256Hex(`aws-account:${account}`);
  } catch {
    return null;
  }
}
const OPEN_SG_NAME = 'open-all-traffic-sg';
// All-traffic SG is provisioned ONLY with explicit admin opt-in (AWS_AUTO_OPEN_SG=true).
// Auto-creating a 0.0.0.0/0 all-ports group by default would be a dangerous firewall
// downgrade, so without the flag the bot keeps using the configured/default SG.
function awsAutoOpenSgEnabled(env) {
  return String(env.AWS_AUTO_OPEN_SG || '').trim().toLowerCase() === 'true';
}
async function awsEnsureOpenAllSg(provider, env, vpcId) {
  if (!vpcId) return { error: true, message: '❌ VPC مشخص نیست.' };
  const filt = { 'Filter.1.Name': 'vpc-id', 'Filter.1.Value.1': vpcId, 'Filter.2.Name': 'group-name', 'Filter.2.Value.1': OPEN_SG_NAME };
  const desc = await ec2Query(provider, env, 'DescribeSecurityGroups', filt);
  if (desc.error) return desc;
  const found = parseSecurityGroupsXml(desc.xml).find(g => g.name === OPEN_SG_NAME);
  if (found) return { ok: true, groupId: found.id, existed: true };
  const mk = await ec2Query(provider, env, 'CreateSecurityGroup', { GroupName: OPEN_SG_NAME, GroupDescription: 'Allow all inbound traffic', VpcId: vpcId });
  if (mk.error) {
    if (mk.code === 'InvalidGroup.Duplicate') { // race: created concurrently
      const re = await ec2Query(provider, env, 'DescribeSecurityGroups', filt);
      if (!re.error) {
        const f2 = parseSecurityGroupsXml(re.xml).find(g => g.name === OPEN_SG_NAME);
        if (f2) return { ok: true, groupId: f2.id, existed: true };
      }
    }
    return mk;
  }
  const gid = parseGroupId(mk.xml);
  if (!gid || !isValidSgId(gid)) return { error: true, message: '❌ شناسه Security Group ساخته‌شده خوانده نشد.' };
  const ing = await ec2Query(provider, env, 'AuthorizeSecurityGroupIngress', { GroupId: gid, 'IpPermissions.1.IpProtocol': '-1', 'IpPermissions.1.IpRanges.1.CidrIp': '0.0.0.0/0' });
  if (ing.error && ing.code !== 'InvalidPermission.Duplicate') return ing;
  return { ok: true, groupId: gid, existed: false };
}
// ---------- EC2 Query transport (timeout + retry + deadline aware) ----------
function awsCreds(env, provider) {
  return awsKeys(env, provider);
}
function awsEnvReady(env, provider) {
  if (provider && provider.awsCredError) return false;
  const { id, secret } = awsCreds(env, provider);
  return !!(id && secret);
}
// AWS access key IDs are public-ish identifiers, but a malformed value still
// means the stored pair cannot authenticate; treat it as missing, not valid.
function isValidAwsAccessKeyId(value) {
  return typeof value === 'string' && /^(AKIA|ASIA|AGPA|AIDA|AROA|ANPA|ANVA)[A-Z0-9]{12,20}$/.test(value.trim());
}
function isValidAwsSecretAccessKey(value) {
  return typeof value === 'string' && /^[A-Za-z0-9/+]{30,128}$/.test(value.trim());
}
function awsDefaultRegion(env) {
  const r = String(env.AWS_REGION || AWS_DEFAULT_REGION).trim();
  return isValidAwsRegion(r) ? r : AWS_DEFAULT_REGION;
}
function awsTimeoutMs(env, def = 12000) {
  // No minimum floor: an exhausted budget yields 0 and ec2Raw fails fast.
  return fetchTimeoutMs(env, def);
}
// Low-level: signed Query call → {ok, xml, status} ; never throws credentials in messages.
async function ec2Raw(provider, env, action, params) {
  const region = provider.region || awsDefaultRegion(env);
  if (!isValidAwsRegion(region)) return { error: true, notSent: true, message: '❌ ریجن AWS نامعتبر است.' };
  if (provider.awsCredError) return { error: true, status: 0, notSent: true, credError: true, message: '❌ کلیدهای AWS این دیتاسنتر قابل رمزگشایی نیستند (ENCRYPTION_KEY تغییر کرده؟). کلیدها را دوباره ثبت کنید.' };
  const { id, secret, session } = awsCreds(env, provider);
  if (!id || !secret) return { error: true, status: 0, notSent: true, message: '❌ اعتبار AWS این دیتاسنتر تنظیم نشده است؛ از «مدیریت دیتاسنترها» کلیدهای دسترسی را ثبت کنید.' };
  const scope=(awsScopeName(env.__accountScope)?env.__accountScope:'aws:'+await sha256Hex(id))+'|ec2|'+region;
  const cooldown=await providerCooldown(env,scope);
  if(cooldown)return {error:true,rateLimit:true,status:429,retryAfterSeconds:cooldown,notSent:true,message:'محدودیت درخواست AWS فعال است.'};
  let signed;
  try {
    signed = await awsSignEc2({ region, accessKeyId: id, secretAccessKey: secret, sessionToken: session || undefined, action, params });
  } catch (e) {
    return { error: true, status: 0, notSent: true, message: e && e.message === 'invalid-region' ? '❌ ریجن AWS نامعتبر است.' : '❌ خطا در امضای درخواست ' };
  }
  const ec2Timeout = awsTimeoutMs(env);
  if (!(ec2Timeout > 0)) return { error: true, timeout: true, notSent: true, message: '⏳ زمان عملیات تمام شد.' };
  try {
    const res = await fetch(signed.url, {
      redirect: 'manual', method: 'POST', headers: signed.headers, body: signed.body,
      signal: AbortSignal.timeout(ec2Timeout)
    });
    const xml = await res.text();
    if (!res.ok) {
      const parsed = parseEc2Error(xml || '', res.status);
      if (res.status === 429 || /^(?:RequestLimitExceeded|Throttl(?:ing|ed)\w*)$/.test(parsed.code)) {
        const wait=await providerCooldown(env,scope,providerRetryAt(res.headers));
        return {error:true,rateLimit:true,status:res.status,retryAfterSeconds:wait,code:parsed.code,message:normalizeAwsError(parsed.code,parsed.message)};
      }
      console.error(`AWS error: action=${action} region=${region} status=${res.status} code=${parsed.code}`);
      await recordAwsHealthFromFailure(provider, parsed.code, env);
      return { error: true, status: res.status, code: parsed.code, message: normalizeAwsError(parsed.code, parsed.message) };
    }
    await clearAwsHealthOnSuccess(provider, env);
    return { ok: true, xml, status: res.status };
  } catch (e) {
    const msg = String((e && e.message) || e);
    console.error(`AWS network error: action=${action} region=${region} err=${msg.substring(0, 120)}`);
    return { error: true, timeout: /timeout|abort/i.test(msg), message: 'ارتباط با AWS برقرار نشد.' };
  }
}
// Retry policy: reads, DryRun probes (no mutation by definition), and the
// provider-idempotent TerminateInstances may retry once on 5xx/rate-limit.
// Mutations (Run/Modify/Start/Stop/Reboot/Create/...) NEVER auto-retry: a
// timed-out request may already have applied, and a blind retry would risk a
// duplicate side effect. Callers reconcile explicitly instead.
const EC2_SAFE_RETRY_ACTIONS = new Set([
  'DescribeInstances', 'DescribeImages', 'DescribeSubnets',
  'DescribeSecurityGroups', 'DescribeVolumes', 'DescribeSnapshots',
  'DescribeKeyPairs', 'DescribeInstanceTypes', 'TerminateInstances'
]);
function ec2Retryable(action, params) {
  if (params && (params.DryRun === 'true' || params.DryRun === true)) return true;
  return EC2_SAFE_RETRY_ACTIONS.has(action);
}
async function ec2Query(provider, env, action, params, allowRetry = true) {
  if(!/^(Describe|Get)/.test(action) && Object.entries(params||{}).some(([k,v])=>/^InstanceId(?:\.\d+)?$/.test(k)&&String(v)!==env.__controlResource))return {error:true,message:'تغییر منبعی غیر از سرور انتخاب‌شده مجاز نیست.'};
  if(!/^(Describe|Get)/.test(action) && !await mutationGuard(env.__controlUser,provider,params?.['InstanceId.1']||params?.InstanceId||env.__controlResource||'',env))return {error:true,message:'قفل ایمنی AWS معتبر نیست یا سرور محافظت شده است.'};
  const mutating=!/^(Describe|Get)/.test(action) && !params?.DryRun;
  if(mutating && !(await controlCall(env,env.__controlUser,provider.id,{op:'dispatch',step:{action,target:env.__controlResource}})).ok)return {error:true,message:'ثبت قصد عملیات ناموفق بود.'};
  let r = await ec2Raw(provider, env, action, params);
  if(mutating&&!r.error){
    const volume=action==='CreateVolume'?parseVolumeId(r.xml||''):null;
    const ids=action==='CreateSnapshots'||action==='CreateSnapshot'?parseSnapshotIds(r.xml):
      /^vol-[a-f0-9]{8,17}$/.test(volume||'')?[volume]:[];
    env.__providerAction={kind:'aws-query',action,ids};
    if(!(await controlCall(env,env.__controlUser,provider.id,{op:'pending',receipt:env.__providerAction})).ok)return {error:true,unknown:true,message:uncertainMessage};
  }
  // Not sent, or throttled by AWS (RequestLimitExceeded is an explicit "not
  // executed"): the step failed and a retry is safe.
  if(mutating&&r.error&&(r.notSent||r.rateLimit)){await controlCall(env,env.__controlUser,provider.id,{op:'pending',rejected:true});return r;}
  if(mutating&&r.error&&(r.timeout||!r.status||r.status>=500)) {r.unknown=true;r.message=uncertainMessage;await controlCall(env,env.__controlUser,provider.id,{op:'uncertain'});return r;}
  if (r.error && !r.rateLimit && allowRetry && ec2Retryable(action, params) && r.status >= 500) {
    const rem = env && env.__deadline ? env.__deadline - Date.now() : 0;
    if (rem > 5000) {
      await new Promise(res => setTimeout(res, 1200));
      r = await ec2Raw(provider, env, action, params);
    }
  }
  if(mutating && r.error && r.status && r.status<500)await controlCall(env,env.__controlUser,provider.id,{op:'pending',rejected:true});
  return r;
}

return { awsCallerFingerprint, ec2Query, awsAutoOpenSgEnabled, awsEnsureOpenAllSg, awsKeys, awsSignService, isValidAwsAccessKeyId, isValidAwsSecretAccessKey, awsEnvReady, awsDefaultRegion, awsSignEc2, awsCreds };
}
