import {test} from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/worker.js';
import {context,environment} from './helpers.mjs';
test('install assets have Persian standalone scope, correctly sized PNGs and no private caches',async()=>{
 const e=environment(),get=p=>worker.fetch(new Request('https://test.example'+p),e,context);
 const manifest=await (await get('/manifest.webmanifest')).json();
 assert.equal(manifest.id,'/');assert.equal(manifest.scope,'/');
 assert.equal(manifest.dir,'rtl');assert.equal(manifest.lang,'fa');assert.equal(manifest.start_url,'/');
 for(const size of [192,512]){
  const item=manifest.icons.find(x=>x.sizes===size+'x'+size&&x.type==='image/png');
  const r=await get(item.src);
  assert.equal(r.headers.get('content-type'),'image/png');
  const blob=Buffer.from(await r.arrayBuffer());
  assert.equal(blob.readUInt32BE(16),size);assert.equal(blob.readUInt32BE(20),size);
 }
 const sw=await (await get('/sw.js')).text();
 assert.doesNotMatch(sw,/caches\.|localStorage|indexedDB/);
 assert.match(sw,/no-store/);assert.match(sw,/navigate/);
});