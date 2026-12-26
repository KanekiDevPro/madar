import { readFileSync, statSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const base = new URL('../', import.meta.url);
const required = [
  'build.mjs', 'src/worker.js', 'src/control-plane.js',
  '../ui-prototype/index.html', '../ui-prototype/build-connected.mjs',
  '../ui-prototype/connected-preview.mjs', '../ui-prototype/connected-app.js',
  '../ui-prototype/connected.css', '../ui-prototype/madar.css', '../ui-prototype/panel-format.js','../ui-prototype/panel-locale.js', '../ui-prototype/overview-visuals.js', '../ui-prototype/api-client.js',
  '../ui-prototype/vazirmatn.woff2', '../ui-prototype/country-flags.woff2'
];

function readJSON(file) {
  try { return JSON.parse(readFileSync(new URL(file, base), 'utf8')); }
  catch { return null; }
}
function present(file) {
  try { return statSync(new URL(file, base)).isFile(); }
  catch { return false; }
}

// Reads package metadata only. No installs, .env files, port probes or cloud APIs.
export function inspect({ node = process.versions.node, read = readJSON, exists = present, installed = false } = {}) {
  const [major, minor] = node.split('.').map(Number);
  const manifest = read('package.json');
  const packages = read('package-lock.json')?.packages;
  const pinned = packages?.[''];
  const deps = Object.keys(manifest?.devDependencies ?? {});
  const matches = deps.length > 0 && !!pinned &&
    ['dependencies', 'devDependencies'].every(key => isDeepStrictEqual(manifest[key] ?? {}, pinned[key] ?? {})) &&
    deps.every(name => !!packages['node_modules/' + name]?.version);
  const checks = [
    [major > 22 || (major === 22 && minor >= 19), 'Node.js >= 22.19.0', 'Node.js نسخهٔ ۲۲٫۱۹ یا بالاتر'],
    [required.every(exists), 'Core files in release/ and ui-prototype/', 'فایل‌های اصلی هر دو پوشه'],
    [matches, 'Dependency declarations match lockfile', 'تطابق فهرست وابستگی‌ها با فایل قفل']
  ];
  if (installed) {
    const current = matches && deps.every(name => {
      const key = 'node_modules/' + name;
      return read(key + '/package.json')?.version === packages[key].version;
    });
    checks.push([current, 'Direct dev dependencies installed at locked versions (npm ci)', 'نصب نسخه‌های قفل‌شدهٔ وابستگی‌های مستقیم توسعه با npm ci']);
  }
  return checks;
}

export function remedies(checks,fa=false) {
  const fixes=[
    ['Use Node 22.19 or a newer supported release. Reopen the terminal.', 'نسخهٔ Node را به 22.19 یا جدیدتر ارتقا دهید و ترمینال را دوباره باز کنید.'],
    ['Extract the whole archive. Keep release and ui-prototype side by side.', 'پوشه‌های release و ui-prototype را کنار هم از آرشیو اصلی استخراج کنید.'],
    ['Restore package.json and package-lock.json from the same revision.', 'هر دو فایل بسته و قفل را از یک نسخه بازیابی کنید.'],
    ['Run npm ci in a fresh release directory, then retry --installed.', 'از یک پوشهٔ تازهٔ release با npm ci نصب کنید و بررسی --installed را تکرار کنید.']
  ];
  return checks.flatMap(([ok],i)=>ok || !fixes[i] ? [] : [fixes[i][Number(fa)]]);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  if (args.some(arg => !['--fa', '--installed'].includes(arg))) {
    console.error('Usage: node scripts/doctor.mjs [--installed] [--fa]');
    process.exitCode = 2;
  } else {
    const checks=inspect({ installed: args.includes('--installed') });
    for(const hint of remedies(checks,args.includes('--fa')))console.error(hint);
    for (const [pass, en, fa] of checks) {
      console.log(pass ? '[OK]' : '[FAIL]', args.includes('--fa') ? fa : en);
      if (!pass) process.exitCode = 1;
    }
  }
}
