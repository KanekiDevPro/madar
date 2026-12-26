import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
const mf=new Miniflare(convertV4MiniflareOptions({modules:true,scriptPath:'dist/managedatacenter.mjs',compatibilityDate:'2026-10-01',host:'127.0.0.1',port:18742,kvNamespaces:['KV'],durableObjects:{CONTROL_PLANE:{className:'ControlPlane',useSQLite:true}},bindings:{ADMIN_ID:'123',ENCRYPTION_KEY:'local-preview-key',APP_ORIGIN:'http://127.0.0.1:18742',DASHBOARD_PASSWORD:'local-preview',DASHBOARD_READONLY_PASSWORD:'local-viewer',BOT_TOKEN:'fixture',WEBHOOK_SECRET:'fixture'}}));
console.log(JSON.stringify({pid:process.pid,url:String(await mf.ready)}));
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,async()=>{await mf.dispose();process.exit(0)});
