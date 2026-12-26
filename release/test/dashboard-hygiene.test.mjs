// Audit round 2026-11-11 (owner review findings). Pins for the web dashboard
// source (release/src/dashboard.html) and worker source hygiene. Structural
// pins are regex-level regression locks (documented as such); the behavioral
// pins live in regression-providers / backup-scheduled test files.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const html = fs.readFileSync(new URL('../src/dashboard.html', import.meta.url), 'utf8');
const workerSrc = fs.readFileSync(new URL('../src/worker.js', import.meta.url), 'utf8');

// Ids may be created at runtime (el.id = 'x'); those count as existing.
function idExists(id) {
  return html.includes(`id="${id}"`) || html.includes(`id='${id}'`)
    || new RegExp(`\\.id\\s*=\\s*'${id}'`).test(html)
    || new RegExp(`\\.id\\s*=\\s*"${id}"`).test(html);
}

test('audit pin: every getElementById target in the dashboard exists (copy-IP footer crashed on a stale id)', () => {
  const refs = [...html.matchAll(/getElementById\('([^']+)'\)|getElementById\("([^"]+)"\)/g)].map(m => m[1] || m[2]);
  const missing = [...new Set(refs)].filter(id => !idExists(id));
  assert.deepEqual(missing, [], 'stale getElementById ids: ' + missing.join(', '));
});

test('audit pin: the web create password is required and the hint matches the backend policy', () => {
  assert.ok(!/id="createServerPass"[^>]*اختیاری/.test(html), 'backend rejects empty passwords (400); the field must not promise "optional"');
  assert.ok(/id="createServerPass"[^>]*required/.test(html), 'the field must be marked required');
});

test('audit pin: the Linode password prompt matches the backend minimum (PASS_MIN = 12)', () => {
  assert.ok(!html.includes('حداقل ۸'), 'prompt promised 8 chars but the backend requires 12');
  assert.ok(html.includes('حداقل ۱۲'), 'prompt must state the real minimum');
});

test('audit pin: regionFilter ships no hardcoded regions; options come from the live server list', () => {
  const sel = /<select id="regionFilter"[\s\S]*?<\/select>/.exec(html);
  assert.ok(sel, 'regionFilter select exists');
  const opts = [...sel[0].matchAll(/<option[^>]*value="([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(opts, ['all'], 'hardcoded regions hide servers from other regions; build options from data');
  assert.ok(html.includes('syncRegionFilter('), 'the dynamic builder must be wired into the render path');
});

test('audit pin: resize plans are filtered by CPU arch like the image list (ARM plan was offered to x86)', () => {
  assert.ok(/cat\.sizes\|\|\[\]\)\{[^}]*modalNormArch/.test(html), 'the sizes loop must guard on modalNormArch(current.arch)');
});

test('audit pin: openCreateServerModal guards the AWS-only case instead of opening a dead form', () => {
  assert.ok(html.includes('!hasDo && !hasLinode'), 'AWS-only accounts must get a notice, not the do/linode form');
});

test('audit pin: every showConfirmAction call passes all 9 parameters (providerId was dropped in one call)', () => {
  const counts = [];
  let i = workerSrc.indexOf('showConfirmAction(');
  while (i !== -1) {
    const isDeclaration = /\bfunction\s*$/.test(workerSrc.slice(Math.max(0, i - 12), i));
    let depth = 0, commas = 0;
    for (let j = i + 'showConfirmAction('.length; j < workerSrc.length; j++) {
      const c = workerSrc[j];
      if (c === '(') depth++;
      else if (c === ')') { if (depth === 0) break; depth--; }
      else if (c === ',' && depth === 0) commas++;
    }
    if (!isDeclaration) counts.push(commas + 1);
    i = workerSrc.indexOf('showConfirmAction(', i + 1);
  }
  assert.ok(counts.length >= 5, 'expected several call sites');
  assert.ok(counts.every(n => n === 9), 'call sites with wrong arity: ' + counts.join(','));
});
