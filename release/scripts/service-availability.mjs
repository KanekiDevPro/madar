// One local, opt-in pass. Never derive targets from the panel or server inventory.
import {Resolver} from 'node:dns/promises';
import {get} from 'node:https';
import {BlockList,isIPv4} from 'node:net';
import {pathToFileURL} from 'node:url';

const deadlineMs=5000;
const blocked=new BlockList();
for(const [address,prefix] of [
  ['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],
  ['169.254.0.0',16],['172.16.0.0',12],['192.0.0.0',24],['192.0.2.0',24],
  ['192.88.99.0',24],['192.168.0.0',16],['198.18.0.0',15],['198.51.100.0',24],
  ['203.0.113.0',24],['224.0.0.0',3]
])blocked.addSubnet(address,prefix);

function allowlist(args){
  if(!args.length||args.length>16||args.length%2)throw Error();
  const targets=[];
  for(let i=0;i<args.length;i+=2){
    const raw=args[i+1];
    if(args[i]!=='--allow'||raw.length>280)throw Error();
    const {hostname,pathname}=new URL(raw);
    // Reject even empty userinfo, URL normalization, encoded separators and explicit ports.
    if(raw!=='https://'+hostname+pathname||hostname.length>253||
      !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(hostname)||
      /\.(?:localhost|local|lan|internal|onion|home\.arpa)$/.test(hostname)||
      !['/health','/healthz','/ready','/readyz','/livez'].includes(pathname)||
      targets.some(t=>t.hostname===hostname&&t.pathname===pathname))throw Error();
    targets.push({hostname,pathname});
  }
  return targets;
}

async function check({hostname,pathname},resolver,send){
  const controller=new AbortController();
  const timer=setTimeout(()=>{
    controller.abort();
    resolver.cancel();
  },deadlineMs);
  try{
    const addresses=await resolver.resolve4(hostname+'.');
    controller.signal.throwIfAborted();
    if(!addresses.length||addresses.some(ip=>!isIPv4(ip)||blocked.check(ip)))return {state:'blocked'};
    // Pin the validated address. Preserve the original TLS certificate check, SNI and Host.
    const status=await new Promise((resolve,reject)=>{
      send({
        hostname:addresses[0],servername:hostname,path:pathname,port:443,agent:false,
        headers:{Host:hostname,'Cache-Control':'no-store'},rejectUnauthorized:true,
        signal:controller.signal,maxHeaderSize:8192
      },response=>{
        // node:https does not follow redirects. Do not buffer or log the response body.
        resolve(response.statusCode);
        response.destroy();
      }).once('error',reject).once('close',()=>reject(Error('Closed before response')));
    });
    return {state:status>=200&&status<300?'available':'http-error',status};
  }catch(error){
    return {state:controller.signal.aborted||error.code==='ETIMEOUT'||error.code==='ETIMEDOUT'?'timeout':'error'};
  }finally{
    clearTimeout(timer);
  }
}

export async function checkServices(args,{resolver=new Resolver({timeout:deadlineMs,tries:1}),send=get}={}){
  const targets=allowlist(args); // Validate the entire list before any DNS lookup.
  const results=[];
  for(const target of targets){
    const start=performance.now();
    const result=await check(target,resolver,send);
    results.push({...result,elapsedMs:Math.round(performance.now()-start)});
  }
  return {format:'madar-service-availability-v1',at:Date.now(),results};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    const report=await checkServices(process.argv.slice(2));
    console.log(JSON.stringify(report));
    if(report.results.some(row=>row.state!=='available'))process.exitCode=1;
  }catch{
    console.error('Use --allow https://service.example.com/healthz per target (1–8 distinct URLs).');
    process.exitCode=2;
  }
}
