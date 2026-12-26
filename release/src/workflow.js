// ---------- موتور workflow امن (FINDINGS rows 02/36) ----------
// برنامه‌ریزی مراحل تغییر سایز و تصمیم «ادامه» با شواهد. این ماژول هیچ I/O
// ندارد: worker مشاهدات فقط‌خواندنی provider را می‌آورد و این‌جا تصمیم می‌گیرد.
//
// سیاست امنیت (اینواریانت پروژه حفظ می‌شود):
//   * سروری که پیش از workflow خاموش بوده هرگز خودکار روشن نمی‌شود (restorePower).
//   * ادامه فقط روی مراحلی که نتیجه‌شان با شواهد مستقیم provider «verified» شده.
//   * unknown / contradicted / inconclusive → توقف + هشدار؛ هرگز ادامه کور.

/** @param {{type:'aws'|'do'|'linode', initialState:'running'|'stopped', onlineResize?:boolean}} input */
export function planResizeWorkflow({ type, initialState, onlineResize = false }) {
  if (type === 'linode' && onlineResize) return { steps: ['resize'], restorePower: false };
  if (initialState === 'running') return { steps: ['stop', 'resize', 'start'], restorePower: true };
  return { steps: ['resize'], restorePower: false };
}

const POWERED_ON = { aws: 'running', do: 'active', linode: 'running' };
const POWERED_OFF = { aws: 'stopped', do: 'off', linode: 'offline' };
const TRANSITIONING = { aws: ['stopping', 'pending'], do: ['new'], linode: ['booting', 'shutting_down', 'rebooting', 'provisioning', 'migrating'] };

/**
 * راستی‌آزمایی نتیجه یک مرحله از مشاهده فقط‌خواندنی وضعیت واقعی.
 * @param {'stop'|'resize'|'start'} step
 * @param {{provider:'aws'|'do'|'linode', observed:{state?:string,instanceType?:string,size?:string,plan?:string}, targetPlan?:string|null}} input
 * @returns {'verified'|'contradicted'|'inconclusive'}
 */
export function evidenceSatisfied(step, { provider, observed = {}, targetPlan = null }) {
  if (step === 'resize') {
    const current = provider === 'aws' ? observed.instanceType : (observed.size ?? observed.plan);
    if (!targetPlan || current == null || current === '') return 'inconclusive';
    return String(current) === String(targetPlan) ? 'verified' : 'contradicted';
  }
  const state = String(observed.state || '').toLowerCase();
  if (!state) return 'inconclusive';
  if (step === 'stop') {
    if (state === POWERED_OFF[provider]) return 'verified';
    return (TRANSITIONING[provider] || []).includes(state) ? 'inconclusive' : 'contradicted';
  }
  if (step === 'start') {
    if (state === POWERED_ON[provider]) return 'verified';
    return (TRANSITIONING[provider] || []).includes(state) ? 'inconclusive' : 'contradicted';
  }
  return 'inconclusive';
}

/** هم‌سازی گام‌های receipt (dispatch) با گام‌های برنامه workflow. */
const RECEIPT_STEP_ALIASES = {
  StopInstances: 'stop', shutdown: 'stop',
  ModifyInstanceAttribute: 'resize', resize: 'resize',
  StartInstances: 'start', power_on: 'start',
};
export function mapReceiptStep(action) { return RECEIPT_STEP_ALIASES[action] || null; }

/**
 * تصمیم ادامه workflow بر اساس وضعیت مراحل و شواهد.
 * stepStates/evidence هم‌راستای plan.steps؛ مقدار null یعنی «هنوز اجرا نشده».
 * قاعده: verified → بعدی؛ هر مرحله اجراشده بدون verified → hold؛ اولین مرحله
 * اجرا‌نشده (با تأیید همه قبلی‌ها) → execute-step؛ همه verified → complete.
 * @param {{plan:{steps:string[],restorePower:boolean}, stepStates:(string|null)[], evidence:('verified'|'contradicted'|'inconclusive'|null)[]}} input
 * @returns {{action:'execute-step'|'complete'|'hold', nextStep?:string, reason:string}}
 */
export function resumeDecision({ plan, stepStates = [], evidence = [] }) {
  for (let i = 0; i < plan.steps.length; i++) {
    const state = stepStates[i] ?? null;
    const ev = evidence[i] ?? null;
    if (ev === 'verified') continue;
    if (state != null) return { action: 'hold', reason: `step ${plan.steps[i]} is ${state} without verifying evidence` };
    return { action: 'execute-step', nextStep: plan.steps[i], reason: 'all prior steps verified' };
  }
  return { action: 'complete', reason: 'every step verified' };
}
