// B01/B03: self-contained runner for the browser layer. Starts the local
// preview (workerd + KV + DO fixtures), waits until it serves, runs the
// browser test suites, then tears the server down — so `npm run test:browser`
// works without a manually started terminal. Honors MADAR_PREVIEW_ORIGIN.
//
// An occupied port belongs to another run or service. The published PID
// confirms ownership of our preview after startup.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));
const origin = process.env.MADAR_PREVIEW_ORIGIN || 'http://127.0.0.1:18744';
const serverInfo = path.join(dir, 'connected-server-info.json');
const suites = ['connected-browser-test.mjs', 'stability-browser-test.mjs', 'bulk-browser-test.mjs'];

function killTree(pid) {
  if (!pid) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/F', '/T', '/PID', String(pid)], { stdio: 'ignore' });
  } else {
    try { process.kill(-pid, 'SIGTERM'); } catch { try { process.kill(pid, 'SIGTERM'); } catch {} }
  }
}

async function responds() {
  try {
    const response = await fetch(origin, {signal:AbortSignal.timeout(1000)});
    await response.body?.cancel();
    return true;
  } catch { return false; }
}

async function waitFor(fn, timeoutMs, what) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await fn()) return;
    await new Promise(r => setTimeout(r, 500));
  }
  throw new Error('Timed out waiting for ' + what);
}

if (await responds()) throw new Error('Preview port already in use. Choose a free MADAR_PREVIEW_ORIGIN: ' + origin);
const server = spawn(process.execPath, [path.join(dir, 'connected-preview.mjs')], {
  stdio: 'ignore',
  detached: process.platform !== 'win32',
});
let exitCode = 0;
try {
  await waitFor(responds, 60000, 'the preview server at ' + origin);
  // The info file is written slightly after the socket starts serving; wait
  // for OUR pid to be published. A foreign listener never publishes it, so
  // this doubles as the loud ownership failure.
  await waitFor(async () => {
    try { return Number(JSON.parse(await fs.readFile(serverInfo, 'utf8')).pid) === server.pid; } catch { return false; }
  }, 15000, 'this runner\'s preview to publish its pid (a foreign server holds ' + origin + ')');
  for (const suite of suites) {
    const code = await new Promise(resolve => {
      const p = spawn(process.execPath, [path.join(dir, suite)], { stdio: 'inherit' });
      p.on('exit', c => resolve(c ?? 1));
    });
    if (code !== 0) { exitCode = code; break; }
  }
} finally {
  if (server.exitCode === null && server.signalCode === null) killTree(server.pid);
  await waitFor(async () => !(await responds()), 15000, 'teardown to release ' + origin).catch(() => {});
}
process.exit(exitCode);
