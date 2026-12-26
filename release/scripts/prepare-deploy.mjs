import {liveControlExport} from './setup.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

export function prepare(base,template) {
 if(/__FILL_/.test(JSON.stringify(template)))throw Error('Fill the four template values first');
 const modern=base && Object.hasOwn(base,'exports');
 if(!base || base.env || Object.hasOwn(template,'exports') ||
    (modern && (Object.hasOwn(base,'migrations') || !liveControlExport(base.exports))))throw Error('Use a flattened current environment config; env/exports requires manual reconciliation');
 if(template.name!==base.name)throw Error('Worker name mismatch: refusing new target');
 const existingKv=base.kv_namespaces?.find(x=>x.binding==='KV');
 const kv=template.kv_namespaces?.[0];
 if(!kv || !/^[a-f0-9]{32}$/i.test(kv.id) || existingKv?.id!==kv.id)throw Error('KV id must match existing KV binding; no namespace is created');
 if(!Array.isArray(template.triggers?.crons)||template.triggers.crons.some(x=>typeof x!=='string'||x.trim().split(/\s+/).length!==5))throw Error('Supply the recorded five-field cron expression(s), or [] if none');
 const tag=template.migrations?.[0]?.tag;
 if(typeof tag!=='string'||!tag.trim())throw Error('Supply a unique next migration tag');
 const migrations=base.migrations||[];
 if(!Array.isArray(migrations)||migrations.some(x=>!x.tag)||new Set(migrations.map(x=>x.tag)).size!==migrations.length)throw Error('Invalid recorded migration history');
 const bindings=base.durable_objects?.bindings||[];
 if(bindings.some(x=>!x.script_name&&x.class_name!=='ControlPlane'))throw Error('Existing local Durable Object class is unexported by this release; stop and preserve its code manually');
 const cp=bindings.find(x=>x.name==='CONTROL_PLANE');
 if(cp&&(cp.class_name!=='ControlPlane'||cp.script_name))throw Error('CONTROL_PLANE is external or uses a different class; stop');
 const creates=migrations.filter(x=>[...(x.new_classes||[]),...(x.new_sqlite_classes||[])].includes('ControlPlane'));
 const touches=migrations.some(x=>(x.deleted_classes||[]).includes('ControlPlane')||(x.renamed_classes||[]).some(r=>r.from==='ControlPlane'||r.to==='ControlPlane')||(x.transferred_classes||[]).some(r=>r.from==='ControlPlane'||r.to==='ControlPlane'));
 if(modern&&!cp)throw Error('Recorded exports require the existing CONTROL_PLANE binding');
 if(touches||creates.length>1||(!modern&&cp&&creates.length!==1)||(!cp&&creates.length))throw Error('ControlPlane history is ambiguous; reconcile live class/backend before deployment');
 if(!cp&&migrations.some(x=>x.tag===tag))throw Error('Next migration tag is already used');
 // Explicitly retain current resource bindings/routes/vars/cron-related options.
 const out=structuredClone(base);
 delete out.$schema;delete out.build;delete out.no_bundle;delete out.find_additional_modules;
 out.main='dist/deploy/worker.mjs';out.compatibility_date=template.compatibility_date;
 out.durable_objects={...out.durable_objects,bindings:cp?bindings:[...bindings,{name:'CONTROL_PLANE',class_name:'ControlPlane'}]};
 if(!modern)out.migrations=cp?migrations:[...migrations,{tag,new_sqlite_classes:['ControlPlane']}];
 out.triggers={...out.triggers,crons:template.triggers.crons};
 return out;
}

if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href) {
 try {
  const args=process.argv.slice(2);if(args.length!==1)throw Error('Usage: node scripts/prepare-deploy.mjs backups/existing-config.json (strict JSON, recorded and flattened)');
  const base=JSON.parse(await fs.readFile(args[0],'utf8'));
  const template=JSON.parse(await fs.readFile('wrangler.jsonc','utf8'));
  const out=prepare(base,template);
  await fs.writeFile('wrangler.deploy.json',JSON.stringify(out,null,2)+'\n',{flag:'wx',mode:0o600});
  console.log('Created wrangler.deploy.json locally; no network, no deployment. Review all bindings, routes, vars, flags and history against the recorded live configuration. Existing ControlPlane: no new migration.');
 }catch(e){console.error('Configuration preparation failed:',e.message);process.exitCode=1}
}
