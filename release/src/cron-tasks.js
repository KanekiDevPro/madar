import { runScheduledJobs } from './scheduled-jobs.js';
export function createCronTasks({ runTimedActions,runAccountReports, runMonitoring, runSchedSnapshots, safeKvGet, migrateLegacyKv, safeKvPut, runIpWatches, runIntakeAudit, resumeWorkflows, runControlRetention, runScheduledBackup, runDeliveryWatchdog, runLiveBootCleanup, controlCall, withDeadline, MON_BUDGET_MS }){
// One cron tick. The live schedule fires every 3 minutes while a run may use
// MON_BUDGET_MS (9 min), so ticks are single-flight through the ControlPlane:
// a tick that finds the previous one still running is skipped instead of
// racing it on mon_state (duplicate alerts, lost updates). Jobs run in
// parallel inside the tick, each with its own deadline, and one failing job
// never stops the others.
/** @type {Array<[string, (env: any) => Promise<unknown>]>} */
const CRON_JOBS = [
  ['TimedPower',env=>runTimedActions(env)],
  ['AccountReports', env => runAccountReports(env)],
  ['Monitoring', env => runMonitoring(env)],
  ['SchedSnap', env => runSchedSnapshots(env)],
  ['LegacyKv', async env => {
    // Resume unfinished pages immediately. Recheck completed legacy scans hourly.
    const key='migration:watch-v2:last-complete';
    const age=Date.now()-Number(await safeKvGet(key,env));
    if(age>=0&&age<3600000)return;
    const r = await migrateLegacyKv(env);
    if(r.ok&&r.complete)await safeKvPut(key,String(Date.now()),env,3600);
    if (!r.ok) throw Error('Legacy watch cleanup incomplete'); }],
  ['IpWatch', env => runIpWatches(env)],
  // Intake audit: interrupted Telegram updates stay durable and are reported.
  ['IntakeAudit', env => runIntakeAudit(env)],
  // Evidence-gated continuation of interrupted resize workflows (FINDINGS 36/02).
  ['WorkflowResume', env => resumeWorkflows(env)],
  // Bounded retention passes over ControlPlane records (never touches unknown receipts, leases, effects or audit).
  ['Retention', env => runControlRetention(env)],
  ['ScheduledBackup', env => runScheduledBackup(env)],
  // Watchdog: a warning sent more than N times without ack is dead-lettered.
  ['DeliveryWatchdog', env => runDeliveryWatchdog(env)],
  // Expired bootstrap messages + consumed-marker retries.
  ['BootCleanup', env => runLiveBootCleanup(env)],
];
function runCronTick(env){
  return runScheduledJobs(env,CRON_JOBS,controlCall,withDeadline,MON_BUDGET_MS);
}

return { runCronTick };
}
