import {icons} from './install-icons.js';

const manifest={
  id:'/',scope:'/',start_url:'/',display:'standalone',
  name:'مدار | مدیریت سرورها',short_name:'مدار',lang:'fa',dir:'rtl',
  background_color:'#0b1020',theme_color:'#0b1020',
  icons:[
    ...[192,512].map(size=>({src:`/app-${size}.png`,sizes:`${size}x${size}`,type:'image/png',purpose:'any'})),
    {src:'/app-512.png',sizes:'512x512',type:'image/png',purpose:'maskable'},
    {src:'/app-icon.svg',sizes:'any',type:'image/svg+xml',purpose:'any'}
  ]
};
const offline=`self.addEventListener('install',event=>event.waitUntil(self.skipWaiting()));
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));
self.addEventListener('fetch',event=>{
  const req=event.request;
  if(req.mode!=='navigate'||req.method!=='GET'||new URL(req.url).pathname!=='/')return;
  event.respondWith(fetch(req).catch(()=>new Response(
    '<!doctype html><html lang="fa" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>مدار</title><h1>ارتباط قطع است</h1><p>داده‌های پنل آفلاین ذخیره نمی‌شوند. پس از اتصال دوباره وارد شوید.</p><a href="/">تلاش دوباره</a><section lang="en" dir="ltr"><h2>Offline</h2><p>Panel data is not saved offline. Reconnect and sign in again.</p><a href="/">Retry</a></section></html>',
    {status:503,headers:{'Content-Type':'text/html;charset=utf-8','Cache-Control':'no-store'}})));
});`;

export function installAsset(path){
  const reply=(content,type)=>new Response(content,{headers:{'Content-Type':type,'Cache-Control':'no-cache','X-Content-Type-Options':'nosniff'}});
  if(path==='/manifest.webmanifest')return reply(JSON.stringify(manifest),'application/manifest+json');
  if(path==='/app-icon.svg')return reply('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 192 192"><rect width="192" height="192" rx="40" fill="#0b1020"/><path d="M46 110h100M46 82h100" stroke="#22d3ee" stroke-width="14"/><circle cx="63" cy="82" r="5" fill="white"/><circle cx="63" cy="110" r="5" fill="white"/></svg>','image/svg+xml');
  if(path==='/sw.js')return reply(offline,'text/javascript');
  if(path==='/app-192.png'||path==='/app-512.png'){
    const encoded=path==='/app-192.png'?icons[192]:icons[512];
    return reply(Uint8Array.from(atob(encoded),c=>c.charCodeAt(0)),'image/png');
  }
  return null;
}
