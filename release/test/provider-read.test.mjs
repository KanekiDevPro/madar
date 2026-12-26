import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {readAdapterFor, READ_ADAPTER_TYPES} from '../src/provider-read.js';

const src = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');
const always = () => true;
const never = () => false;

test('read adapter registry covers DO and Linode only', () => {
  assert.deepEqual([...READ_ADAPTER_TYPES], ['do', 'linode']);
  assert.equal(readAdapterFor('do').type, 'do');
  assert.equal(readAdapterFor('linode').type, 'linode');
  assert.equal(readAdapterFor('aws'), null, 'AWS keeps its SigV4/XML readers');
  assert.equal(readAdapterFor('__proto__'), null);
});

test('DO inventory follows next links, collapses duplicates and reports completeness', async () => {
  const pages = [
    {droplets:[{id:1},{id:2}], meta:{total:3}, links:{pages:{next:'...page=2'}}},
    {droplets:[{id:2},{id:3}], meta:{total:3}},
  ];
  const seen = [];
  const out = await readAdapterFor('do').listAll({
    request: async p => { seen.push(p); return pages.shift(); },
    hasTime: always, maxPages: 5, pageSize: 200,
  });
  assert.deepEqual(seen, ['/droplets?per_page=200&page=1', '/droplets?per_page=200&page=2']);
  assert.deepEqual(out.droplets.map(d => d.id), [1, 2, 3]);
  assert.equal(out.incomplete, false);
  assert.equal(out.meta.total, 3);
});

test('DO continues when the next page exists even if the advisory total has been reached', async () => {
  const result = await readAdapterFor('do').listAll({
    request: async path => path.endsWith('page=1')
      ? {droplets:[{id:1}], meta:{total:1}, links:{pages:{next:'page2'}}}
      : {error:true,status:403},
    hasTime: always, maxPages: 2, pageSize: 200,
  });
  assert.equal(result.incomplete,true);
  assert.equal(result.pageError,403);
});

test('DO inventory keeps provider failure modes distinct', async () => {
  const first = await readAdapterFor('do').listAll({
    request: async () => ({error:true, status:500, message:'provider down'}),
    hasTime: always, maxPages: 5, pageSize: 200,
  });
  assert.equal(first.error, true);
  assert.equal(first.status, 500);

  const budget = await readAdapterFor('do').listAll({
    request: async () => { throw Error('must not be called'); },
    hasTime: never, maxPages: 5, pageSize: 200,
  });
  assert.deepEqual(budget, {ok:true, droplets:[], meta:{total:0}, incomplete:true, budget:true});

  const later = await readAdapterFor('do').listAll({
    request: async p => p.endsWith('page=1')
      ? {droplets:[{id:1}], meta:{total:4}, links:{pages:{next:'page=2'}}}
      : {error:true, status:503},
    hasTime: always, maxPages: 5, pageSize: 200,
  });
  assert.deepEqual(later.droplets.map(d => d.id), [1]);
  assert.equal(later.incomplete, true);
  assert.equal(later.pageError, 503);

  const truncated = await readAdapterFor('do').listAll({
    request: async () => ({droplets:[{id:9}], meta:{total:999}, links:{pages:{next:'more'}}}),
    hasTime: always, maxPages: 2, pageSize: 200,
  });
  assert.equal(truncated.incomplete, true);
  assert.equal(truncated.truncated, true);
});

test('Linode inventory trusts page count and reports malformed pages', async () => {
  const out = await readAdapterFor('linode').listAll({
    request: async p => p.endsWith('page=1')
      ? {data:[{id:1},{id:2}], pages:2}
      : {data:[{id:2},{id:3}], pages:2},
    hasTime: always, maxPages: 5, pageSize: 500,
  });
  assert.deepEqual(out.data.map(d => d.id), [1, 2, 3]);
  assert.equal(out.incomplete, false);
  assert.equal(out.pages, 2);

  const malformed = await readAdapterFor('linode').listAll({
    request: async () => ({data:[{id:1}]}),
    hasTime: always, maxPages: 5, pageSize: 500,
  });
  assert.equal(malformed.incomplete, true);
  assert.equal(malformed.malformed, true);
});

test('DO catalog reads one documented price list and follows image pages', async () => {
  const seen = [];
  const out = await readAdapterFor('do').catalog({
    request: async (p) => {
      seen.push(p);
      if (p === '/regions?per_page=200') return {regions:[{slug:'fra1'},{slug:'nyc1'}]};
      if (p === '/sizes?per_page=200') return {sizes:[{slug:'s-1', price_monthly:5, price_hourly:0.007}]};
      if (p.startsWith('/images?type=distribution')) {
        if (p.endsWith('page=1')) return {images:[{slug:'ubuntu'}], links:{pages:{next:'page=2'}}};
        return {images:[{slug:'debian'}], links:{pages:{}}};
      }
      if (p.startsWith('/images?type=application')) return {images:[{slug:'docker-20-04'}], links:{pages:{}}};
      return {error:true, status:500};
    },
    hasTime: always,
    curate: {
      regions: rs => rs.map(r => ({s:r.slug})),
      sizes: ss => ss.map(s => ({s:s.slug})),
      images: (d, a) => [...d, ...a].map(i => ({s:i.slug})),
    },
  });
  assert.deepEqual(out.regions, [{s:'fra1'}, {s:'nyc1'}]);
  // No invented per-region override: /v2/sizes documents a single price per size.
  assert.deepEqual(out.sizes, [{s:'s-1'}]);
  assert.deepEqual(out.images, [{s:'ubuntu'}, {s:'debian'}, {s:'docker-20-04'}]);
  assert.ok(seen.every(p => !p.includes('region=')), 'no undocumented /sizes?region= probe is sent');
  assert.equal(seen.filter(p => p.startsWith('/sizes')).length, 1);
});

test('Linode catalog pages the image collection until the documented page count', async () => {
  const seen = [];
  const out = await readAdapterFor('linode').catalog({
    request: async (p) => {
      seen.push(p);
      if (p.startsWith('/regions')) return {data:[{id:'eu-central'}]};
      if (p.startsWith('/linode/types')) return {data:[{id:'g6-standard-1'}]};
      if (p.startsWith('/images')) return p.endsWith('page=1')
        ? {data:[{id:'private/one'}], pages:2}
        : {data:[{id:'linode/ubuntu24.04'}], pages:2};
      return {error:true, status:500};
    },
    hasTime: always,
    curate: {regions:x=>x, sizes:x=>x, images:d=>d.map(i=>({s:i.id}))},
  });
  assert.deepEqual(out.images, [{s:'private/one'}, {s:'linode/ubuntu24.04'}]);
  assert.deepEqual(seen.filter(p => p.startsWith('/images')), ['/images?page_size=500&page=1', '/images?page_size=500&page=2']);
});

test('catalog returns null instead of a partial catalog when any request fails or time is out', async () => {
  const base = {
    curate: {regions:x=>x, sizes:x=>x, images:(d)=>d},
  };
  const failed = await readAdapterFor('do').catalog({
    ...base,
    request: async p => p.startsWith('/regions') ? {regions:[{s:'fra1'}]}
      : p.startsWith('/sizes') ? {sizes:[{s:'s-1'}]}
      : {error:true},
    hasTime: always,
  });
  assert.equal(failed, null);

  const linode = await readAdapterFor('linode').catalog({
    ...base,
    request: async p => {
      if (p.startsWith('/regions')) return {data:[{id:'eu-central'}]};
      if (p.startsWith('/linode/types')) return {data:[{id:'g6-standard-1'}]};
      return {data:[{id:'linode/ubuntu24.04'}]};
    },
    hasTime: never,
  });
  assert.deepEqual(linode, {regions:[{id:'eu-central'}], sizes:[{id:'g6-standard-1'}], images:[{id:'linode/ubuntu24.04'}]});
});

test('DO billing feeds prepayment into the shared normalizer and keeps unknowns null', async () => {
  const calls = [];
  const seen = [];
  const normalize = (type, input, opts) => { seen.push({type, input, opts}); return {type, input, opts}; };
  const out = await readAdapterFor('do').billing({
    provider:{id:'dc_read', name:'DO Read'},
    nowISO:'2026-01-01T00:00:00.000Z',
    normalize,
    request: async (p, method, body, extra, opts) => {
      calls.push({p, opts});
      if (p === '/customers/my/balance') return {month_to_date_balance:'12.50'};
      if (p === '/customers/my/prepayment_config') return {config:{amount:10}, status:{active:true}};
      return {error:true};
    },
  });
  assert.equal(out.snapshot.type, 'do');
  assert.deepEqual(out.snapshot.input.prepay, {config:{amount:10}, status:{active:true}});
  assert.equal(out.snapshot.providerId, 'dc_read');
  assert.equal(out.snapshot.providerName, 'DO Read');
  assert.deepEqual(seen[0].opts, {nowISO:'2026-01-01T00:00:00.000Z'});
  assert.ok(calls.filter(c => c.p.startsWith('/customers/my/prepayment')) .every(c => c.opts && c.opts.retry === false));

  const fallbackCalls = [];
  await readAdapterFor('do').billing({
    provider:{id:'dc2'},
    nowISO:'2026-01-01T00:00:00.000Z',
    normalize: () => ({}),
    request: async p => {
      fallbackCalls.push(p);
      if (p === '/customers/my/balance') return {month_to_date_balance:'1'};
      if (p === '/customers/my/prepayment_config') return {error:true, status:404};
      if (p === '/customers/my/prepayment_status') return {active:false};
      throw Error('unexpected ' + p);
    },
  });
  assert.ok(fallbackCalls.includes('/customers/my/prepayment_status'));
});

test('billing error paths keep the provider error message for the normalizer', async () => {
  const seen = [];
  const out = await readAdapterFor('do').billing({
    provider:{id:'dc3', name:''},
    nowISO:'now',
    normalize: (type, input, opts) => { seen.push({type, input, opts}); return {}; },
    request: async p => p === '/customers/my/balance' ? {error:true, message:'token revoked'} : {error:true},
  });
  assert.equal(out.snapshot.providerName, 'DO');
  assert.deepEqual(seen[0], {type:'do', input:null, opts:{nowISO:'now', error:'token revoked'}});

  const linodeSeen = [];
  const ln = await readAdapterFor('linode').billing({
    provider:{id:'dc4', name:'LN'},
    nowISO:'now',
    normalize: (type, input) => { linodeSeen.push({type, input}); return {}; },
    request: async p => { assert.equal(p, '/account'); return {balance_uninvoiced:'4'}; },
    transfer: async () => ({usedGb:1, quotaGb:2}),
  });
  assert.deepEqual(linodeSeen[0], {type:'linode', input:{balance_uninvoiced:'4', transfer:{usedGb:1, quotaGb:2}}});
  assert.equal(ln.snapshot.providerName, 'LN');
});

test('balance keeps the existing semantics and can skip the prepayment probe', async () => {
  const calls = [];
  const doBal = await readAdapterFor('do').balance({
    request: async (p, method, body, extra, opts) => {
      calls.push({p, opts});
      if (p === '/customers/my/balance') return {account_balance:'-3.5', month_to_date_usage:'7.25', generated_at:'2026-01-02T00:00:00Z'};
      return {config:{amount:20}};
    },
  });
  assert.equal(doBal.error, false);
  assert.equal(doBal.owed, -3.5);
  assert.equal(doBal.mtd, 7.25);
  assert.equal(doBal.generatedAt, '2026-01-02T00:00:00Z');
  assert.deepEqual(doBal.input.prepay, {config:{amount:20}});

  const gated = [];
  await readAdapterFor('do').balance({
    request: async p => { gated.push(p); return {account_balance:'0'}; },
    probePrepay: false,
  });
  assert.deepEqual(gated, ['/customers/my/balance'], 'the caller time budget still suppresses the wallet probe');

  const lnBal = await readAdapterFor('linode').balance({
    request: async p => { assert.equal(p, '/account'); return {balance:'4', balance_uninvoiced:'9.5', updated:'2026-01-02T00:00:00Z'}; },
    transfer: async () => ({usedGb:1, quotaGb:5}),
  });
  assert.equal(lnBal.owed, 4);
  assert.equal(lnBal.mtd, 9.5);
  assert.deepEqual(lnBal.transfer, {usedGb:1, quotaGb:5});
});

test('worker keeps inventory/catalog/billing endpoints only in the read adapter', async () => {
  const worker = await fs.readFile(path.join(src, 'worker.js'), 'utf8');
  assert.ok(worker.includes('readAdapterFor('));
  for (const endpoint of [
    "'/droplets?per_page=",
    "'/linode/instances?page_size=",
    "'/regions?per_page=200'",
    "'/sizes?per_page=200'",
    "'/linode/types?page_size=200'",
    "'/customers/my/balance'",
    "'/customers/my/prepayment_config'",
  ]) {
    assert.equal(worker.split(endpoint).length - 1, 0, `duplicated read endpoint: ${endpoint}`);
  }
});
