import {Miniflare,convertV4MiniflareOptions} from '../release/node_modules/miniflare/dist/src/index.js';
import fs from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
const origin=process.env.MADAR_PREVIEW_ORIGIN||'http://127.0.0.1:18744';
const localUrl=new URL(origin);
if(localUrl.hostname!=='127.0.0.1'||localUrl.protocol!=='http:'||localUrl.pathname!=='/')throw Error('Preview requires a loopback HTTP origin');
const fixture={id:'42',name:'atlas-api-fixture',status:'active',region:{slug:'fra1',name:'Frankfurt'},size_slug:'s-1vcpu-1gb',size:{price_monthly:6,price_hourly:0.009},vcpus:1,memory:1024,disk:25,networks:{v4:[{type:'public',ip_address:'192.0.2.42'}]},image:{distribution:'Ubuntu',name:'24.04'},created_at:'2026-10-01T00:00:00Z'};
const demo=process.argv.includes('--demo');
const droplets=demo ? [
 ['atlas-api','fra1','Frankfurt'],['edge-cache','sgp1','Singapore'],['queue-west','sfo3','San Francisco'],
 ['north-db','nyc3','New York'],['backup-01','ams3','Amsterdam'],['media','lon1','London']
].map(([name,slug,city],index)=>({...fixture,name,id:String(42+index),status:index===4?'off':'active',
 region:{slug,name:city},networks:{v4:[{type:'public',ip_address:'192.0.2.'+(42+index)}]}})) : [fixture];
// Use the exact production entry module, with fixture-only outbound service.
const artifact=fileURLToPath(new URL('../release/dist/managedatacenter.mjs',import.meta.url));
const mf=new Miniflare(convertV4MiniflareOptions({modules:true,scriptPath:artifact,compatibilityDate:'2026-10-01',host:'127.0.0.1',port:Number(localUrl.port),kvNamespaces:['KV'],durableObjects:{CONTROL_PLANE:{className:'ControlPlane',useSQLite:true}},bindings:{ADMIN_ID:'123',ENCRYPTION_KEY:'madar-fixture-only',APP_ORIGIN:origin,DASHBOARD_PASSWORD:'local-admin',DASHBOARD_READONLY_PASSWORD:'local-viewer'},outboundService:async request=>{
 const url=new URL(request.url);
 if(url.hostname!=='api.digitalocean.com')throw new Error('External requests denied in local fixture preview');
 if(url.pathname==='/v2/droplets')return Response.json({droplets,meta:{total:droplets.length}});
 const droplet=droplets.find(item=>url.pathname==='/v2/droplets/'+item.id);
 if(droplet&&request.method==='GET')return Response.json({droplet});
 if(url.pathname==='/v2/monitoring/metrics/droplet/bandwidth'){const end=Number(url.searchParams.get('end'));const rate=demo?[320,152,87,235,60,120][Number(url.searchParams.get("host_id"))-42]||2:2;return Response.json({status:'success',data:{resultType:'matrix',result:[{metric:{host_id:url.searchParams.get('host_id'),interface:'public',direction:'outbound'},values:[[end-1200,String(rate)],[end-600,String(rate*2)],[end,String(rate)]]}]}});}
 if(url.pathname==='/v2/account')return Response.json({account:{uuid:'local-fixture-team'}});
 if(url.pathname==='/v2/customers/my/balance')return Response.json({month_to_date_usage:'12.34',account_balance:'-20',month_to_date_balance:'-7.66',generated_at:new Date().toISOString()});
 if(url.pathname.includes('prepayment'))return Response.json({balance:'20'});
 if(url.pathname==='/v2/snapshots')return Response.json({snapshots:[{id:'snap-42-1',resource_type:'droplet',resource_id:'42',name:'fixture-snap-01',created_at:'2026-10-14T10:00:00Z',status:'available',min_disk_size:25}]});
 if(/^\/v2\/droplets\/\d+\/actions\/\d+$/.test(url.pathname)||/^\/v2\/actions\/\d+$/.test(url.pathname))return Response.json({action:{id:101,status:'completed',type:'reboot',completed_at:'2026-10-16T00:00:00Z'}});
 if(request.method==='POST')return Response.json({action:{id:101,status:'in-progress'}});
 if(request.method==='DELETE')return new Response(null,{status:204});
 throw new Error('Unlisted fixture path: '+url.pathname);
}}));
const kv=await mf.getKVNamespace('KV');
await kv.put('providers_123',JSON.stringify([{id:'dc_local',type:'do',name:demo?'DigitalOcean · Demo':'DigitalOcean — fixture محلی',token:'local-fixture-token'}]));
await kv.put('account_scope_'+createHash('sha256').update('local-fixture-token').digest('hex'),'local-fixture-team');
await kv.put('catalog5_do_dc_local',JSON.stringify({regions:[{s:'fra1',n:'Frankfurt'}],sizes:[{s:'s-1vcpu-1gb',n:'Basic 1GB',p:6,ph:.009,rg:['fra1']}],images:[{s:'ubuntu-24-04-x64',n:'Ubuntu 24.04'}]}));
await kv.put('audit_123',JSON.stringify([{a:'snapshot',id:'42',p:'do',to:'fixture',t:'2026-10-12T00:00:00Z'}]));
// Execute the exact canonical artifact, without a wrapper or rebundling.
// Cloud requests are all fixture intercepted; the preview never uses real credentials.
const address=await mf.ready;
const info={pid:process.pid,url:String(address),scope:'Local workerd + fixture network; no cloud accounts'};
await fs.writeFile(new URL('./connected-server-info.json',import.meta.url),JSON.stringify(info,null,2)+'\n');
console.log(JSON.stringify(info));
if(demo) console.log('Madar demo | '+origin+' | Admin: local-admin | Viewer: local-viewer | Simulated data only. Ctrl+C to exit.');
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,async()=>{await mf.dispose();process.exit(0);});
