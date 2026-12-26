// Bug-hunt campaign 2026-11 — Task 6 (API contract domain).
// Positive regression pins for R03 (JSON null / non-object bodies are typed
// 400s, never unhandled exceptions) and R07 (method allowlist is exact).
// The roadmap's fix note pins the contract family: 400/405/413 JSON with
// stable error codes, no stack traces or secrets.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/worker.js';
import { environment, context, request, mockNetwork } from './helpers.mjs';

const ORIGIN = 'https://audit.invalid';

function rawRequest(path, method, body, headers = {}) {
  return new Request(ORIGIN + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Auth-Key': 'admin', Origin: ORIGIN, ...headers },
    ...(body !== undefined ? { body } : {}),
  });
}

test('R03 pin: a JSON null body is a typed 400, never an unhandled exception', async () => {
  const e = environment();
  mockNetwork(() => { throw new Error('network must stay unused'); });
  const r = await worker.fetch(rawRequest('/api/action', 'POST', 'null'), e, context);
  const d = await r.json();
  assert.equal(r.status, 400);
  assert.equal(d.error, true);
  assert.equal(d.code, 'INVALID_BODY');
  assert.ok(!JSON.stringify(d).includes('at '), 'error body must not leak stack traces');
});

test('R03 pin: unknown body fields are a typed 400 with stable error code', async () => {
  const e = environment();
  mockNetwork(() => { throw new Error('network must stay unused'); });
  const r = await worker.fetch(rawRequest('/api/action', 'POST', JSON.stringify({ sneaky: 'field' })), e, context);
  const d = await r.json();
  assert.equal(r.status, 400);
  assert.equal(d.code, 'INVALID_FIELD');
});

test('R07 pin: a wrong method is 405 with an Allow header, and mutates nothing', async () => {
  const e = environment();
  const calls = mockNetwork(() => { throw new Error('network must stay unused'); });
  const r = await worker.fetch(
    rawRequest('/api/action', 'PUT', JSON.stringify({ providerId: 'dc_audit', serverId: '42', action: 'reboot' })),
    e, context);
  assert.equal(r.status, 405);
  const allow = r.headers.get('Allow') || '';
  assert.ok(allow.includes('POST'), '405 must advertise the allowed method via Allow');
  const d = await r.json();
  assert.equal(d.code, 'METHOD_NOT_ALLOWED');
  assert.equal(calls.length, 0, 'a rejected method must never reach a provider');
});

test('contract pin: an oversized body is a typed 413, not a crash', async () => {
  const e = environment();
  mockNetwork(() => { throw new Error('network must stay unused'); });
  const big = JSON.stringify({ providerId: 'x'.repeat(70000) });
  const r = await worker.fetch(rawRequest('/api/action', 'POST', big), e, context);
  assert.equal(r.status, 413);
  const d = await r.json();
  assert.equal(d.code, 'BODY_TOO_LARGE');
});
