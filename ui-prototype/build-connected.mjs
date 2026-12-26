import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import crypto from 'node:crypto';
import {MADAR_VERSION} from '../release/src/version.js';
import {build} from '../release/node_modules/esbuild/lib/main.js';
import {pathToFileURL} from 'node:url';
import {sourceManifest,sha} from '../release/scripts/release-manifest.mjs';
export async function buildConnected(){
const dir=path.dirname(fileURLToPath(import.meta.url)),root=path.dirname(dir),out=path.join(dir,'connected-dist');
await fs.mkdir(out,{recursive:true});
const prototype=await fs.readFile(path.join(dir,'index.html'),'utf8');
const connectedStyles=await fs.readFile(path.join(dir,'connected.css'),'utf8')+'\n'+await fs.readFile(path.join(dir,'madar.css'),'utf8');
const icons=prototype.match(/const icons=(.*);\n/)[1];
await fs.writeFile(path.join(out,'design-icons.js'),'export default '+icons+';\n');
if(JSON.parse(await fs.readFile(path.join(root,'release/package.json'),'utf8')).version!==MADAR_VERSION)
  throw Error('Update release/src/version.js to match package.json');
const bundle=await build({entryPoints:[path.join(dir,'connected-app.js')],bundle:true,format:'iife',platform:'browser',target:'es2022',write:false,legalComments:'none'});
const script=bundle.outputFiles[0].text.replace(/<\/script/gi,'<\\/script');
const hash=crypto.createHash('sha256').update(script).digest('base64');
const fontBase64=(await fs.readFile(path.join(dir,'vazirmatn.woff2'))).toString('base64');
const flagFont=(await fs.readFile(path.join(dir,'country-flags.woff2'))).toString('base64');
const fontCss=`@font-face{font-family:'Vazirmatn';src:url(data:font/woff2;base64,${fontBase64}) format('woff2');font-weight:100 900;font-style:normal;font-display:swap}
/*! Twemoji flag artwork by Twitter and contributors, CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/). Font subset by TalkJS (https://github.com/talkjs/country-flag-emoji-polyfill). */
@font-face{font-family:'Twemoji Country Flags';src:url(data:font/woff2;base64,${flagFont}) format('woff2');font-display:swap;unicode-range:U+1F1E6-1F1FF}`;
const csp=`default-src 'none'; script-src 'sha256-${hash}'; style-src 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; manifest-src 'self'; worker-src 'self'; font-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'`;
let html=prototype.replace(/<script>[\s\S]*?<\/script>/,()=>'<script>'+script+'</script>')
 .replace(/<meta http-equiv="Content-Security-Policy"[^>]+>/,`<meta http-equiv="Content-Security-Policy" content="${csp}">`)
 .replace('<style>','<style>\n'+fontCss+'\n')
 .replace('</style>',()=>connectedStyles+'\n</style>')
 .replaceAll("'Segoe UI'", "'Vazirmatn','Segoe UI'")
 .replace('<title>مدار — نمونهٔ پنل چندابری</title>','<title>مدار — پنل متصل چندابری</title>')
 .replace(/<aside class="sidebar"[\s\S]*?<\/aside>\s*/, '')
 .replace('<header class="topbar">',`<header class="topbar">
   <div class="brand connected-brand"><span class="brand-mark" aria-hidden="true"><svg viewBox="0 0 40 40" fill="none" stroke="currentColor" stroke-width="2.8"><circle cx="20" cy="20" r="14"/><ellipse cx="20" cy="20" rx="21" ry="7" transform="rotate(-38 20 20)"/><circle cx="20" cy="20" r="3" fill="currentColor" stroke="none"/></svg></span><strong>مدار</strong></div>
   <nav class="nav" id="desktop-nav" aria-label="ناوبری اصلی"></nav>`)
 .replace('<nav class="nav" id="mobile-nav"></nav>','<nav class="nav" id="mobile-nav" aria-label="ناوبری اصلی"></nav><p class="menu-workspace"><span id="workspace-count">ورود لازم است</span> · <span id="profile-role">وارد نشده</span></p>')
 .replace('<div class="top-actions">','<div class="top-actions"><button type="button" class="icon-btn language" data-locale-toggle aria-label="EN · English" translate="no">EN</button>')
 .replace('<span class="demo-tag">دادهٔ نمایشی</span>','<button class="btn small" data-action="login" id="connection-button"><span id="connection-label">ورود</span></button>')
 .replace('data-action="refresh"','data-action="refresh" id="refresh-button"')
 .replace('data-action="new-server"','data-action="new-server" id="new-server-button"')
 .replace('</button></div></div><div class="mobile-only mobile-search">','</button></div><dl class="fleet-summary" id="fleet-summary" hidden></dl></div><div class="mobile-only mobile-search">')
 .replace('id="page-title"','id="page-title" tabindex="-1"')
 .replace('مدار / نمونهٔ طراحی مستقل · بدون اتصال به API','مدار')
 .replace('طراحی برای تمرکز. ساخته‌شده برای زیرساخت.','')
 .replace('محیط نمایشی','پنل متصل')
 .replace('هیچ داده‌ای از حساب واقعی خوانده یا تغییر داده نمی‌شود.','نقش نشست توسط API تأیید می‌شود؛ درخواست‌ها فقط به همین origin.')
 .replace('<div id="toast"','<dialog id="auth-dialog" class="modal" aria-labelledby="auth-title"></dialog>\n<div id="toast"');
await fs.writeFile(path.join(out,'dashboard.html'),html);
const moduleContent=`export const SCRIPT_HASH=${JSON.stringify(hash)};\nexport default ${JSON.stringify(html)};\n`;
await build({stdin:{contents:"export {default, ControlPlane} from './release/src/worker.js';",resolveDir:root,sourcefile:'production-entry.js'},outfile:path.join(out,'managedatacenter-madar.mjs'),bundle:true,format:'esm',platform:'browser',target:'es2022',sourcemap:false,legalComments:'none',plugins:[{name:'madar-dashboard-only',setup(b){b.onResolve({filter:/dashboard\.generated\.js$/},()=>({path:'madar-dashboard',namespace:'madar'}));b.onLoad({filter:/.*/,namespace:'madar'},()=>({contents:moduleContent,loader:'js'}));}}]});
await fs.copyFile(path.join(out,'managedatacenter-madar.mjs'),path.join(out,'managedatacenter-madar.txt'));
await fs.writeFile(path.join(out,'build-info.json'),JSON.stringify({scriptHash:hash,csp,backend:'release/src/worker.js; canonical Madar stability build',files:['dashboard.html','managedatacenter-madar.mjs','managedatacenter-madar.txt'],sha256:crypto.createHash('sha256').update(await fs.readFile(path.join(out,'managedatacenter-madar.mjs'))).digest('hex')},null,2)+'\n');
const release=path.join(root,'release'),dist=path.join(release,'dist');
await fs.mkdir(path.join(dist,'deploy'),{recursive:true});
for(const file of ['managedatacenter.mjs','managedatacenter.txt','deploy/worker.mjs'])await fs.copyFile(path.join(out,'managedatacenter-madar.mjs'),path.join(dist,file));
await fs.copyFile(path.join(out,'dashboard.html'),path.join(dist,'dashboard.html'));
await fs.writeFile(path.join(release,'src/dashboard.generated.js'),moduleContent);
const source=await sourceManifest(root),pkg=JSON.parse(await fs.readFile(path.join(release,'package.json'),'utf8'));
await fs.writeFile(path.join(dist,'build-info.json'),JSON.stringify({schemaVersion:2,version:pkg.version,target:'madar',sourceSha256:sha(Buffer.from(JSON.stringify(source))),workerSha256:sha(await fs.readFile(path.join(dist,'managedatacenter.mjs'))),source},null,2)+'\n');
console.log('Built canonical Madar Worker: release/dist/managedatacenter.mjs (MJS/TXT/deploy identical).');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)await buildConnected();
