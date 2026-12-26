export function cronHealthLabel(status,now=Date.now(),en=false){
  const last=status?.latest;
  if(!last)return en?'Scheduler: no result yet.':'زمان‌بندی: هنوز نتیجه‌ای در دسترس نیست.';
  const duration=Math.round((last.finished-last.started)/1000);
  if(en){
    const status=last.failed.length?last.failed.length+' failed jobs':'no reported errors';
    return 'Scheduler finished: '+new Date(last.finished).toISOString()+' · '+duration+' s · '+status+(now-last.finished>12*60000?' · delayed over 12 minutes':'');
  }
  const summary=last.failed.length?'با خطا در '+last.failed.length+' وظیفه':'بدون خطای گزارش‌شده';
  const delay=now-last.finished>12*60000?' · تأخیر بیش از ۱۲ دقیقه':'';
  return 'آخرین پایان زمان‌بندی: '+new Date(last.finished).toISOString()+' · '+duration+' ثانیه · '+summary+delay;
}

export async function runScheduledJobs(env,CRON_JOBS,controlCall,withDeadline,MON_BUDGET_MS) {
  const lock = await controlCall(env, 'cron', 'auth', { op: 'cronlock', ttlMs: MON_BUDGET_MS + 60000 });
  if (!lock.ok) { console.warn('Cron tick skipped: previous run still active' + (lock.reason && lock.reason !== 'busy' ? ' (' + lock.reason + ')' : '')); return { skipped: true }; }
  const failed=[];
  try {
    await Promise.allSettled(CRON_JOBS.map(([name, job]) => Promise.resolve().then(() => job(withDeadline(env, MON_BUDGET_MS))).catch(e => {
      failed.push(name);
      console.error(name + ' error:', (e?.message || '').substring(0, 200));
    })));
  } finally {
    await controlCall(env, 'cron', 'auth', { op: 'cronunlock', token: lock.token,failed });
  }
  return { skipped: false };
}

