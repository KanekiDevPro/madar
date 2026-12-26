// ---------- دیپلوی گیت‌دار: «نسخهٔ دیپلوی همان کامیت verified» ----------
// جریان الزامی: درخت تمیز → npm run check (بیلد/typecheck/تست) → مطابقت هشِ
// باندل و منابع با build-info تازه ← ثبت کامیت در build-info → wrangler deploy
// با config ثبت‌شده ← نگاشت version id به کامیت در dist/deploy-info.json.
// منطق تصمیم به‌صورت خالص در predeployGate است تا بدون git/شبکه تست شود؛
// هیچ escape پنهانی وجود ندارد — bypass صریح فقط با --force ثبت و چاپ می‌شود.
import {execFileSync} from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {sourceManifest} from './release-manifest.mjs';

const sha = b => crypto.createHash('sha256').update(b).digest('hex');

/** هش منابع درختِ فعلی، با همان فرمول build-connected (مستقل از build-info). */
export async function currentSourceSha256(root) {
  return sha(Buffer.from(JSON.stringify(await sourceManifest(root))));
}

/**
 * قاعدهٔ خالص گیت؛ همهٔ ورودی‌ها پیش‌محاسبه‌اند.
 * @param {{statusLines: string[], checkExit: number, buildInfo: object|null,
 *   sourceSha256: string, workerSha256: string, commit: string|null}} i
 * @returns {{ok: boolean, reasons: string[]}}
 */
export function predeployGate(i) {
  const reasons = [];
  if (i.commit == null) reasons.push('no-commit: مخزن گیت در دسترس نیست؛ نسخهٔ بدون کامیت دیپلوی نمی‌شود.');
  const dirty = (i.statusLines || []).filter(Boolean);
  if (dirty.length) reasons.push('dirty-tree: تغییراتِ committedنشده در مخزن است («نسخهٔ دیپلوی همان کامیت» یعنی اول کامیت یا پاکسازی). ' + dirty.length + ' مورد، مثل: ' + dirty[0]);
  if (Number(i.checkExit) !== 0) reasons.push('check-failed: npm run check (بیلد/typecheck/تست) سبز نشد؛ باندل verified نیست.');
  const bi = i.buildInfo;
  if (!bi || typeof bi !== 'object' || bi.schemaVersion !== 2) reasons.push('stale-build: dist/build-info.json (schemaVersion 2) تازه نیست — npm run check بیلد تازه نساخته است.');
  else {
    if (i.sourceSha256 && bi.sourceSha256 !== i.sourceSha256) reasons.push('source-drift: hash منابعِ درخت با build-info فرق دارد؛ باندل از منبع دیگری است.');
    if (i.workerSha256 && bi.workerSha256 !== i.workerSha256) reasons.push('bundle-drift: hash dist/deploy/worker.mjs با build-info فرق دارد؛ باندل تازه ساخته نشده است.');
  }
  return {ok: reasons.length === 0, reasons};
}

function git(args, cwd) { return execFileSync('git', args, {cwd, encoding: 'utf8'}).trim(); }

export async function gatedDeploy({root, release, force = false, deployVersion}) {
  // Always validate the explicit deployment file, regardless of Git overrides.
  execFileSync(process.execPath,['scripts/setup.mjs','--installed','--config','wrangler.deploy.json'],{cwd:release,stdio:'inherit'});
  // 1) درخت تمیز: هر فایل modified/untracked (خارج از .gitignore) یعنی باندل
  // ممکن است محتوایی بیرون از کامیت داشته باشد؛ بایست و اول کامیت.
  let status = [];
  try { status = git(['status', '--porcelain'], root).split(/\n/); } catch { status = null; }
  if (status === null) throw new Error('not-a-git-repo: مخزن گیت در دسترس نیست (کامیت مرجع ندارد).');
  let commit = null;
  try { commit = git(['rev-parse', 'HEAD'], root); } catch {}
  // 2) check سبز = بیلد تازه dist/deploy + build-info تازه.
  const checkExit = (() => {
    try { execFileSync('npm', ['run', 'check'], {cwd: release, stdio: 'inherit', shell: process.platform === 'win32'}); return 0; }
    catch (e) { console.error('FAIL ' + (e && e.message || '')); return 1; }
  })();
  // 3) مطابقت هش‌ها با build-info تازه (باندل تازهٔ همین درخت). هش منابع از
  // خود درخت محاسبه می‌شود، نه از build-info، تا مقایسه واقعاً چیزی را بسنجد.
  let buildInfo = null, sourceSha256 = '', workerSha256 = '';
  try {
    buildInfo = JSON.parse(fs.readFileSync(path.join(release, 'dist/build-info.json'), 'utf8'));
    sourceSha256 = await currentSourceSha256(root);
    workerSha256 = sha(fs.readFileSync(path.join(release, 'dist/deploy/worker.mjs')));
  } catch (e) { buildInfo = null; // stale-build در گیت ثبت می‌شود
  }
  // check خودش build و تست اجرا می‌کند؛ هر فایل ردیابی‌شده‌ای که در این فاصله
  // تغییر کرده باشد هم یعنی باندل با کامیت یکی نیست.
  let statusAfter = [];
  try { statusAfter = git(['status', '--porcelain'], root).split(/\n/); } catch { statusAfter = ['?? git status failed after check']; }
  const gate = predeployGate({statusLines: [...new Set([...status, ...statusAfter])], checkExit, buildInfo, sourceSha256, workerSha256, commit});
  if (!gate.ok) {
    if (!force) {
      for (const r of gate.reasons) console.error('⛔ ' + r);
      console.error('دیپلوی متوقف شد. (bypass: node scripts/deploy.mjs --force — به‌صورت صریح ثبت می‌شود)');
      return {ok: false, gate};
    }
    console.error('⚠️ --force: دیپلوی با شکستِ گیت اجرا می‌شود — ' + gate.reasons.join(' | '));
  }
  // 4) ثبت کامیت در build-info (متادیتا کنار باندل، نه داخل باندل).
  const stamped = {...buildInfo, gitCommit: commit, verifiedCheck: 'pass', stampedAt: new Date().toISOString()};
  fs.writeFileSync(path.join(release, 'dist/build-info.json'), JSON.stringify(stamped, null, 2) + '\n');
  // 5) دیپلوی با config ثبت‌شدهٔ حساب واقعی.
  const out = execFileSync(process.execPath, [wranglerBin(release), 'deploy', '--config', 'wrangler.deploy.json'], {cwd: release, encoding: 'utf8'});
  console.log(out.slice(-400));
  const versionId = (out.match(/Current Version ID:\s*(\S+)/) || [])[1] || null;
  // 6) نگاشت version id → کامیت برای اثر دیپلوی.
  fs.writeFileSync(path.join(release, 'dist/deploy-info.json'), JSON.stringify({commit, versionId, deployedAt: new Date().toISOString(), workerSha256}, null, 2) + '\n');
  console.log(versionId ? ('نسخهٔ ' + versionId + ' با کامیت ' + (commit || 'بدون کامیت').slice(0, 10) + ' نگاشت شده (dist/deploy-info.json).') : '⚠️ version id از خروجی wrangler خواندنی نشد.');
  return {ok: true, versionId, commit, forced: force && gate.reasons.length > 0};
}

function wranglerBin(release) {
  // مسیر CLI wrangler بدون نیاز به shell.
  return path.join(release, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const release = path.resolve(here, '..');
  const root = (() => { try { return git(['rev-parse', '--show-toplevel'], release); } catch { return release; } })();
  const force = process.argv.includes('--force');
  gatedDeploy({root, release, force}).then(r => {
    if (!r.ok) { process.exitCode = 1; }
  }).catch(e => { console.error('Deploy failed:', e && e.message || e); process.exitCode = 1; });
}
