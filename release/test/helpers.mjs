import {createHash} from 'node:crypto';
import { ControlPlane } from '../src/control-plane.js';
export class KV {
  constructor() { this.data = new Map(); }
  async get(k) { return this.data.get(k) ?? null; }
  async put(k,v) { this.data.set(k,v); }
  async delete(k) { this.data.delete(k); }
  async list({prefix}) { return {keys:[...this.data.keys()].filter(k=>k.startsWith(prefix)).map(name=>({name})),list_complete:true}; }
}
export function binding(env = {}) {
  const actors = new Map();
  return { actors, idFromName:name=>name, get(id) {
    if (!actors.has(id)) {
      const data = new Map();
      const tx = { get:async k=>structuredClone(data.get(k)), put:async(k,v)=>data.set(k,structuredClone(v)), delete:async k=>data.delete(k),
        async list({prefix='',reverse=false,limit=1000,startAfter=null,end=null}={}) {
          const cursor = startAfter === null ? null : Buffer.from(startAfter);
          const rows = [...data]
            .filter(([key]) => key.startsWith(prefix))
            .map(entry => ({entry, key:Buffer.from(entry[0])}))
            .filter(({key}) => end === null || Buffer.compare(key,Buffer.from(end)) < 0)
            .filter(({key}) => cursor === null || Buffer.compare(key, cursor) > 0)
            .sort((a, b) => reverse ? Buffer.compare(b.key, a.key) : Buffer.compare(a.key, b.key));
          return new Map(rows.slice(0, limit).map(({entry}) => entry));
        },
      };
      let queue = Promise.resolve(), alarmAt = null;
      const storage = {transaction(fn){const result=queue.then(()=>fn(tx));queue=result.catch(()=>{});return result;}, setAlarm:t=>{alarmAt=t;}, getAlarm:()=>alarmAt};
      const actor = new ControlPlane({storage}, env);
      actors.set(id, {data, actor, alarmAt:()=>alarmAt, fetch:(url,opts)=>actor.fetch(new Request(url,opts))});
    }
    return actors.get(id);
  }};
}
export function environment() { const kv=new KV();kv.data.set('account_scope_'+createHash('sha256').update('fixture').digest('hex'),'fixture-account');return {KV:kv,CONTROL_PLANE:binding(),ADMIN_ID:'123,456',ENCRYPTION_KEY:'local-test-key-not-production',DASHBOARD_PASSWORD:'admin',DASHBOARD_READONLY_PASSWORD:'viewer',BOT_TOKEN:'fixture',WEBHOOK_SECRET:'fixture-secret',APP_ORIGIN:'https://audit.invalid'}; }
export const context = {waitUntil:p=>p.catch(()=>{})};
export function request(path,body,key='admin',extra={}) { return new Request('https://audit.invalid'+path,{method:body?'POST':'GET',headers:{'Content-Type':'application/json','X-Auth-Key':key,'Origin':'https://audit.invalid','Idempotency-Key':crypto.randomUUID(),...extra},...(body?{body:JSON.stringify(body)}:{})}); }
export function mockNetwork(handler) { const calls=[];globalThis.fetch=async(url,opts={})=>{calls.push({url:String(url),...opts});return handler(String(url),opts)};return calls; }
export const provider={id:'dc_audit',type:'linode',name:'Audit',token:'fixture'};

// These fixtures start with no name conflicts. Keep every read visible in
// the call log and delegate all other requests to the scenario under test.
export function mockCreateNetwork(handler) {
  return mockNetwork((url,opts)=>{
    if(opts.method==='GET'&&url.includes('/linode/instances?'))return Response.json({data:[],pages:1,page:1,results:0});
    if(opts.method==='GET'&&url.includes('/droplets?'))return Response.json({droplets:[],meta:{total:0}});
    return handler(url,opts);
  });
}
