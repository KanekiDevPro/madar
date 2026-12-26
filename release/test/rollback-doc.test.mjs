import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
test('rollback guide covers lifecycle blockers, forward repair and each data-loss category',async()=>{
 const text=await fs.readFile('ROLLBACK.fa.md','utf8');
 for(const term of ['lifecycle','forward-fix','ENCRYPTION_KEY','KV','audit','checkpoint','deny','watch','cron','Secrets','namespace','۱۰۰','rollback'])assert.ok(text.includes(term),`missing ${term}`);
 assert.match(text,/حذف.*namespace.*از دست/s);assert.match(text,/KV.*DO.*برنمی/s);
 assert.ok(text.includes('https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/'));
 assert.ok(text.includes('https://developers.cloudflare.com/durable-objects/reference/durable-object-class-migrations-legacy/'));
});
