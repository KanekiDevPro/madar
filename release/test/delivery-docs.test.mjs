import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
test('README documents canonical reproducible gates and retained safety guides',async()=>{
 const text=await fs.readFile('README.fa.md','utf8');
 for(const s of ['npm ci','npm run release','verify:release','package:release','build:legacy','artifact-verification.json','PACKAGE-CONTENTS.json','DEPLOY-EXISTING.fa.md','ROLLBACK.fa.md','KV-BACKUP.fa.md','legacy-kv.test.mjs','recovery.test.mjs','unknown','چهار'])assert.ok(text.includes(s),'missing '+s);
 assert.ok(!text.includes('npx wrangler deploy --no-bundle --keep-vars'));assert.ok(!text.includes('cron در این قالب هر ۳ دقیقه است'));
});
test('49 findings retain original IDs and corrected claims all identify direct evidence',async()=>{
 const text=await fs.readFile('FINDINGS.fa.md','utf8');const rows=text.split('\n').filter(x=>/^\| \d{2} \|/.test(x));
 assert.deepEqual(rows.map(r=>r.split('|')[1].trim()),Array.from({length:49},(_,i)=>String(i+1).padStart(2,'0')));
 for(const row of rows){const parts=row.split('|');if(parts[2].includes('اصلاح'))assert.match(parts[3],/\b(W|O|C|F|A|B|R|UI|L|REC|D)\b/,'no direct evidence: '+row)}
 assert.match(rows[10],/L/);assert.match(rows[1],/REC/);assert.ok(text.includes('legacy-kv.test.mjs'));assert.ok(text.includes('recovery-alarm.test.mjs'));
});
