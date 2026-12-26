import { b64urlDecode, b64urlEncode, getHmacKey, hmacHex, safeEqual, sha256Hex } from './security.js';

export const trafficBatchLimit = 40;
const ticketLifetime = 5 * 60_000;
const encode = value => b64urlEncode(JSON.stringify(value));

export async function trafficTicket(key, owner, provider, servers, offset=0, total=servers.length, run=crypto.randomUUID().replaceAll('-',''), runAt=Date.now()) {
  const resources=servers.slice(0,trafficBatchLimit).map(server=>[server.id,server.createdAt]);
  if (!key || !provider.token || !resources.length) return null;
  const fingerprint=await sha256Hex(provider.token);
  const payload=encode([owner,provider.id,fingerprint,Date.now()+ticketLifetime,resources,offset,total,run,runAt]);
  return {providerId:provider.id,serverIds:resources.map(([id])=>id),ticket:payload+'.'+await hmacHex(key,'inventory-traffic:'+payload)};
}

export async function openTrafficTicket(key, owner, ticket) {
  if (!key || typeof ticket!=='string') return null;
  const match=/^([A-Za-z0-9_-]{1,7900})\.([a-f0-9]{64})$/.exec(ticket);
  if (!match || !await safeEqual(match[2],await hmacHex(key,'inventory-traffic:'+match[1]))) return null;
  try {
    const [userId,providerId,fingerprint,expires,resources,offset,total,run,runAt]=JSON.parse(b64urlDecode(match[1]));
    if (userId!==owner || expires<=Date.now() || !Number.isSafeInteger(expires) ||
        !Array.isArray(resources) || !resources.length || resources.length>trafficBatchLimit) return null;
    return {providerId,fingerprint,resources,offset,total,run,runAt};
  } catch { return null; }
}

export async function trafficTicketKey(env) {
  return getHmacKey(env);
}
