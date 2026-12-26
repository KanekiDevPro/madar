import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inspect } from '../scripts/doctor.mjs';

function fixture() {
  const manifest = { devDependencies: { esbuild: '^1.0.0' } };
  const files = {
    'package.json': manifest,
    'package-lock.json': { packages: { '': structuredClone(manifest), 'node_modules/esbuild': { version: '1.2.0' } } }
  };
  return { files, read: file => files[file], exists: () => true, node: '22.19.0' };
}
const results = options => inspect(options).map(([ok]) => ok);

test('doctor accepts a fresh clone and only checks installed packages on request', () => {
  const local = fixture();
  assert.deepEqual(results(local), [true, true, true]);
  local.installed = true;
  assert.equal(results(local).at(-1), false);
  local.files['node_modules/esbuild/package.json'] = { version: '1.1.0' };
  assert.equal(results(local).at(-1), false);
  local.files['node_modules/esbuild/package.json'].version = '1.2.0';
  assert.equal(results(local).at(-1), true);
});

test('doctor enforces the minimum Node version required by the frozen toolchain', () => {
  const local = fixture();
  for (const node of ['22.12.0', '22.16.0', '22.18.9']) {
    assert.equal(results({ ...local, node })[0], false, node);
  }
  for (const node of ['22.19.0', '22.24.0', '24.0.0']) {
    assert.equal(results({ ...local, node })[0], true, node);
  }
});

test('doctor detects an old Node, missing UI and stale or unreadable lockfile', () => {
  const local = fixture();
  local.files['package.json'].devDependencies.esbuild = '^2.0.0';
  assert.deepEqual(results({ ...local, node: '22.11.9', exists: file => !file.includes('ui-prototype') }), [false, false, false]);
  assert.deepEqual(results({ ...local, read: () => null, node: '24.0.0' }), [true, true, false]);
});

test('doctor explains the failing step without reading credentials',async()=>{
 const {remedies}=await import('../scripts/doctor.mjs');
 assert.deepEqual(remedies(inspect(fixture())),[]);
 const missing=inspect({...fixture(),exists:()=>false,installed:true});
 assert.match(remedies(missing).join(' '),/ui-prototype.*npm ci/);
 assert.match(remedies(missing,true).join(' '),/پوشه/);
});
