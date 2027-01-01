// Offline setup. Only an explicitly named, non-secret configuration is read.
import {createInterface} from 'node:readline/promises';
import {execFileSync} from 'node:child_process';
import {writeFileSync,readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {parseArgs} from 'node:util';
import {inspect,remedies} from './doctor.mjs';
import {MADAR_VERSION} from '../src/version.js';
const read=file=>JSON.parse(readFileSync(file,'utf8').replace(/^\uFEFF/,''));
export function verifyLock(lock){
  const entries=Object.entries(lock?.packages??{}).filter(([name])=>name);
  const registryArchive=dep=>!!dep?.version && !dep.link && !dep.inBundle &&
    /^sha512-[A-Za-z0-9+/]{86}==$/.test(dep.integrity) &&
    /^https:\/\/registry\.npmjs\.org\/[^?#\\\s]+\.tgz$/.test(dep.resolved);
  function verifiedEntry([path,dep]){
    if(dep?.inBundle!==true)return registryArchive(dep);
    // npm ships these files inside the parent's tarball, without a separate URL or digest.
    if(!dep.version || dep.link || Object.hasOwn(dep,'resolved') || Object.hasOwn(dep,'integrity'))return false;
    const [owner,name,...nested]=path.split('/node_modules/');
    if(!name || nested.length || !/^(?:@[\w.-]+\/)?[\w-][\w.-]*$/.test(name))return false;
    const parent=lock.packages[owner];
    return registryArchive(parent) && Array.isArray(parent.bundleDependencies) &&
      parent.bundleDependencies.includes(name) && Object.hasOwn(parent.dependencies??{},name);
  }
  return lock?.version===MADAR_VERSION && lock.packages?.['']?.version===MADAR_VERSION &&
    entries.length>0 && entries.every(verifiedEntry);
}
function privateVariable(value){
  if(!value || typeof value!=='object')return false;
  return Object.entries(value).some(([key,nested])=>
    /TOKEN|SECRET|PASSWORD|ENCRYPTION_KEY|AWS_SCOPE_MIGRATION_PLAN|ACCESS_KEY_ID|API_KEY|PRIVATE_KEY/i.test(key)
    || privateVariable(nested));
}
function validDate(value){
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
  const date=new Date(value);
  return Number.isFinite(date.valueOf())&&date.toISOString().slice(0,10)===value;
}
export function liveControlExport(entries){
  const entry=entries?.ControlPlane;
  return !!entry && Object.keys(entries).length===1 && Object.keys(entry).length===2 &&
    entry.type==='durable-object' && ['sqlite','legacy-kv'].includes(entry.storage);
}
// Catch numeric mistakes locally. Leave provider-specific day syntax to Wrangler.
function plausibleCron(expr){
  if(typeof expr!=='string')return false;
  const fields=expr.trim().toUpperCase().split(/\s+/);
  const bounds=[[0,59],[0,23],[1,31],[1,12],[1,7]];
  return fields.length===5&&fields.every((field,i)=>{
    if(i===3)field=field.replace(/JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC/g,'1');
    if(i===4)field=field.replace(/SUN|MON|TUE|WED|THU|FRI|SAT/g,'1');
    const [low,high]=bounds[i];
    return field.split(',').every(part=>{
      if((i===2||i===4)&&/[LW#?]/.test(part))return /^[0-9LW#?*-]+$/.test(part);
      const match=/^(\*|\d+)(?:-(\d+))?(?:\/(\d+))?$/.exec(part);
      if(!match||Number(match[3])===0)return false;
      if(match[1]==='*')return !match[2];
      return [match[1],match[2]].filter(Boolean).every(value=>+value>=low&&+value<=high);
    });
  });
}

export function verifyConfig(c){
  if(!c||typeof c!=='object')return ['JSON'];
  const issues=[];
  const requireField=(test,label)=>{if(!test)issues.push(label);};
  requireField(!c.env&&!c.build,'flat configuration');
  requireField(/^[a-z0-9][a-z0-9-]{0,62}$/.test(c.name??''),'name');
  requireField(c.main==='dist/deploy/worker.mjs','main');
  requireField(validDate(c.compatibility_date),'compatibility_date');
  const kv=Array.isArray(c.kv_namespaces)?c.kv_namespaces.filter(x=>x?.binding==='KV'):[];
  requireField(kv.length===1&&/^[0-9a-f]{32}$/i.test(kv[0].id),'KV');
  const cp=Array.isArray(c.durable_objects?.bindings)?c.durable_objects.bindings.filter(x=>x?.name==='CONTROL_PLANE'):[];
  requireField(cp.length===1&&cp[0].class_name==='ControlPlane'&&!cp[0].script_name,'CONTROL_PLANE');
  if(Object.hasOwn(c,'exports')){
    requireField(!Object.hasOwn(c,'migrations')&&liveControlExport(c.exports),'ControlPlane exports (one lifecycle only)');
  }else{
  const migrations=Array.isArray(c.migrations)?c.migrations:[];
  const classLists=['new_classes','new_sqlite_classes','deleted_classes','renamed_classes','transferred_classes'];
  requireField(migrations.every(x=>x&&typeof x==='object'&&classLists.every(k=>!(k in x)||Array.isArray(x[k]))&&typeof x.tag==='string'&&x.tag.trim()&&!x.tag.includes('__'))&&
    new Set(migrations.map(x=>x.tag)).size===migrations.length&&
    migrations.flatMap(x=>[...x.new_classes??[],...x.new_sqlite_classes??[]]).filter(name=>name==='ControlPlane').length===1&&
    !migrations.some(x=>x.deleted_classes?.includes('ControlPlane')||x.renamed_classes?.length||x.transferred_classes?.length),'ControlPlane migration history');
  }
  const crons=c.triggers?.crons;
  requireField(Array.isArray(crons)&&crons.every(plausibleCron),'triggers.crons');
  requireField(!privateVariable(c.vars),'private variables or migration plan');
  return issues;
}
// Only fresh, isolated installations. No upgrade history, cloud calls or secrets.
export function freshConfig(name,id){
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(name) || !/^[a-f0-9]{32}$/i.test(id))
    throw new Error('Invalid Worker name or KV ID');
  const config=read(new URL('../wrangler.jsonc',import.meta.url));
  config.name=name;
  config.kv_namespaces[0].id=id;
  config.migrations[0].tag='v1';
  config.triggers.crons=[];
  if(verifyConfig(config).length)throw new Error('Invalid configuration');
  return config;
}
export function saveFresh(config,dir){
  const file=resolve(dir,'wrangler.deploy.json');
  writeFileSync(file,JSON.stringify(config,null,2)+'\n',{flag:'wx',mode:0o600});
}
async function newInstall(fa){
  const say=(en,local)=>console.log(fa?local:en);
  if(!process.stdin.isTTY || !process.stdout.isTTY){
    say('Open an interactive terminal in release/.','ترمینال تعاملی را در پوشهٔ release باز کنید.');
    process.exitCode=1;return;
  }
  const dir=fileURLToPath(new URL('../',import.meta.url));
  try{
    execFileSync('git',['rev-parse','--verify','HEAD'],{cwd:dir,stdio:'ignore'});
    if(execFileSync('git',['status','--porcelain'],{cwd:dir,encoding:'utf8'}).trim())throw new Error();
  }catch{
    say('Use a clean Git checkout for installation. ZIP users can run npm run demo.','برای نصب، نسخهٔ تمیز را با Git بگیرید. برای آزمایش فایل ZIP از npm run demo استفاده کنید.');
    process.exitCode=1;return;
  }
  say('New installations only. Use a new Worker name and an empty KV namespace. Never paste a password, key or token here.',
      'فقط نصب تازه. نام ورکر جدید و شناسهٔ KV خالی را آماده کنید. اینجا رمز، کلید یا توکن وارد نکنید.');
  // Keep the console in line mode. Restoring raw input on Windows can require another Enter to exit.
  const rl=createInterface({input:process.stdin,output:process.stdout,terminal:false});
  try{
    const name=(await rl.question(fa?'نام ورکر جدید (مثلاً madar-demo) › ':'New Worker name (e.g. madar-demo) › ')).trim();
    const id=(await rl.question(fa?'شناسهٔ KV جدید (۳۲ رقم هگز) › ':'New KV namespace ID (32 hex digits) › ')).trim();
    const config=freshConfig(name,id);
    say('Local file only · '+name+' · KV …'+id.slice(-4)+' · new SQLite ControlPlane · schedules off',
        'فقط فایل محلی · '+name+' · KV …'+id.slice(-4)+' · ControlPlane جدید · زمان‌بندی خاموش');
    if((await rl.question(fa?'برای ساخت فایل محلی yes بنویسید › ':'Type yes to create the local file › ')).trim()!=='yes'){
      say('Cancelled.','لغو شد.');return;
    }
    saveFresh(config,dir);
    say('Created wrangler.deploy.json. No network requests. Verify first, then follow docs/field-guide.md. Enter secrets only in Worker settings.',
        'فایل wrangler.deploy.json ساخته شد. برای بررسی از دستور زیر استفاده کنید. ادامه در docs/field-guide.md است. مقادیر محرمانه را فقط در تنظیمات ورکر وارد کنید.');
    console.log('npm run setup -- --installed --config wrangler.deploy.json'+(fa?' --fa':''));
  }catch(error){
    if(error.code!=='EEXIST')throw error;
    say('wrangler.deploy.json already exists. Use --config to check it.','فایل wrangler.deploy.json از قبل موجود است. آن را با --config بررسی کنید.');
    process.exitCode=1;
  }finally{rl.close();}
}
async function main(){
  const {values}=parseArgs({options:{new:{type:'boolean'},fa:{type:'boolean'},config:{type:'string'},installed:{type:'boolean'}}});
  const fa=values.fa, rows=inspect({installed:values.installed||values.new});
  if(values.new&&values.config!==undefined)throw new Error('Choose new or existing configuration');
  for(const hint of remedies(rows,fa))console.error(hint);
  rows.push([verifyLock(read(new URL('../package-lock.json',import.meta.url))),'Pinned registry packages and SHA-512 metadata','بررسی مبدأ بسته‌ها و هش در فایل قفل']);
  if(values.config!==undefined){
    const issues=verifyConfig(read(values.config));
    rows.push([!issues.length,'Worker configuration','ساختار تنظیمات ورکر']);
    if(issues.length)console.error(issues.join(', '));
    if(issues.includes('triggers.crons'))console.error(fa?
      'پنج بخش زمان‌بندی را بررسی کنید. دقیقه از 0 تا 59 و ساعت از 0 تا 23 است. برای نصب بدون زمان‌بندی از [] استفاده کنید.':
      'Check the five cron fields. Minutes range from 0 to 59 and hours from 0 to 23. Use [] for an unscheduled installation.');
  }
  for(const [ok,en,persian] of rows)console.log(ok?'✓':'×',fa?persian:en);
  if(rows.some(([pass])=>!pass)){process.exitCode=1;return;}
  if(values.new)return newInstall(fa);
  if(values.config!==undefined)console.log(fa?'تنها ساختار محلی بررسی شد. اتصال منابع و اسرار را جداگانه تأیید کنید.':'Local structure only. Verify live bindings, secrets and history separately.');
  else console.log(fa?'از پوشهٔ release اجرا کنید. پس از باز شدن پنل، رمز ثابت پنل و local-viewer را انتخاب کنید.':'From release/ run the following. Choose Panel password and use local-viewer.');
  if(values.config===undefined)console.log(values.installed?'npm run demo':'npm ci\nnpm run setup -- --installed\nnpm run demo');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  try{await main();}catch{console.error(process.argv.includes('--fa')?'آرگومان‌ها، مسیر فایل و قالب JSON را بررسی کنید.':'Check arguments, file path and JSON.');
    console.error('npm run setup -- [--fa] [--installed] [--new | --config FILE]');process.exitCode=2;}
}
