import test from 'node:test';
import assert from 'node:assert/strict';
import {predeployGate} from '../scripts/deploy.mjs';

const good = {
  statusLines: [],
  checkExit: 0,
  buildInfo: {schemaVersion: 2, sourceSha256: 'SRC', workerSha256: 'WRK'},
  sourceSha256: 'SRC',
  workerSha256: 'WRK',
  commit: 'abc123'
};

test('گیت برای نسخهٔ واجد شرایط open است', () => {
  const g = predeployGate(good);
  assert.deepEqual(g, {ok: true, reasons: []});
});

test('درخت ناتمام (modified یا untracked) دیپلوی را متوقف می‌کند — «نسخهٔ دیپلوی همان کامیت»', () => {
  const g = predeployGate({...good, statusLines: [' M release/src/worker.js', '?? release/tmp.txt']});
  assert.equal(g.ok, false);
  assert.equal(g.reasons.length, 1);
  assert.match(g.reasons[0], /dirty-tree/);
  assert.match(g.reasons[0], /worker\.js/);
});

test('چک سبزنشده، بیلد کهنه (schemaVersion نادرست یا فقدان) و هش ناتطابق هرکدام با دلیل مختص خودش رد می‌شوند', () => {
  const fail = predeployGate({...good, checkExit: 1});
  assert.equal(fail.ok, false);
  assert.match(fail.reasons[0], /check-failed/);
  const stale = predeployGate({...good, buildInfo: {schemaVersion: 1}});
  assert.equal(stale.ok, false);
  assert.match(stale.reasons[0], /stale-build/);
  const none = predeployGate({...good, buildInfo: null});
  assert.equal(none.ok, false);
  assert.match(none.reasons[0], /stale-build/);
  const srcDrift = predeployGate({...good, sourceSha256: 'OTHER'});
  assert.match(srcDrift.reasons.find(r => /source-drift/.test(r)), /source-drift/);
  const bundleDrift = predeployGate({...good, workerSha256: 'OTHER'});
  assert.equal(bundleDrift.ok, false);
  assert.match(bundleDrift.reasons.find(r => /bundle-drift/.test(r)), /bundle-drift/);
});

test('کامیت نال: مخزن بدون HEAD هرگز باندل نمی‌گیرد', () => {
  const g = predeployGate({...good, commit: null});
  assert.equal(g.ok, false);
  assert.match(g.reasons[0], /no-commit/);
});

test('همهٔ دلایل باهم جمع می‌شوند تا تصمیم قابل خواندن باشد', () => {
  const g = predeployGate({...good, statusLines: [' M a.js'], checkExit: 1, workerSha256: 'X', commit: null});
  assert.equal(g.reasons.length, 4);
});
