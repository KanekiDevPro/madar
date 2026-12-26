import test from 'node:test';
import assert from 'node:assert/strict';
import {panelNumber, persianDateLocale} from './panel-format.js';

test('decimal, grouping and zero use Latin digits',()=>{
  assert.equal(panelNumber.format(12345.678),'12,345.68');
  assert.equal(panelNumber.format(0),'0');
  assert.equal(panelNumber.format(-3.7),'-3.7');
});
test('Persian calendar and time keep Latin digits',()=>{
  const date=new Intl.DateTimeFormat(persianDateLocale,{timeZone:'UTC',dateStyle:'medium',timeStyle:'short'});
  assert.equal(date.resolvedOptions().calendar,'persian');
  const display=date.format(Date.UTC(2026,11,17,13,25));
  assert.match(display,/1405/);
  assert.match(display,/13:25/);
  assert.doesNotMatch(display,/[۰-۹٠-٩]/);
});
