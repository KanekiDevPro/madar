const second=1000;
const maximum=3600*second;

export function providerRetryAt(headers,now=Date.now()) {
  const retry=headers.get('Retry-After');
  let until=0;
  if (retry) until=/^\d+$/.test(retry) ? now+Number(retry)*second : Date.parse(retry);
  if (!(until>now)) {
    const reset=headers.get('RateLimit-Reset') ?? headers.get('X-RateLimit-Reset');
    if (reset && /^\d{10}$/.test(reset)) until=Number(reset)*second;
  }
  return Math.min(now+maximum,until>now ? until : now+2*second);
}

export async function rateWindow(tx,now,until) {
  const key='provider-retry-until';
  const saved=await tx.get(key);
  const valid=Number.isSafeInteger(until)&&until>now&&until<=now+maximum;
  const next=valid?Math.max(until,saved||0):saved;
  if (valid&&next!==saved) await tx.put(key,next);
  return {ok:true,retryAfterSeconds:next>now?Math.ceil((next-now)/second):0};
}
