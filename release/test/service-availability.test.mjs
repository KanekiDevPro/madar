import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {checkServices} from '../scripts/service-availability.mjs';

const url='https://web.example.com/healthz';
const allow=(...targets)=>targets.flatMap(target=>['--allow',target]);
const publicIP='93.184.216.34';

test('reject the whole allowlist before DNS or HTTPS on any invalid target',async()=>{
  let calls=0;
  const fail=()=>{calls++;throw Error()};
  const network={resolver:{resolve4:fail},send:fail};
  for(const args of [[],[url],['--allow'],['--unknown',url],allow(url,url),
    allow(...Array.from({length:9},(_,i)=>'https://web'+i+'.example.com/health')),
    ...['http://web.example.com/health','https://localhost/health','https://a.local/health',
      'https://127.1/health','https://[::1]/health','https://10.0.0.1/health','https://0x7f000001/health',
      'https://*.example.com/health','https://web.example.com:444/health','https://user:secret@web.example.com/health',
      'https://@web.example.com/health','https://web.example.com/../health','https://web.example.com/admin',
      url+'?token=secret',url+'#frag',url+'\n'].map(bad=>allow(url,bad))]){
    await assert.rejects(checkServices(args,network));
  }
  assert.equal(calls,0);
});

test('private, mixed, reserved and non-IPv4 DNS answers never reach the transport',async()=>{
  let calls=0;
  for(const address of ['10.0.0.1','127.0.0.1','169.254.169.254','172.31.1.1','192.168.0.1',
    '100.64.0.1','0.0.0.0','198.18.0.1','203.0.113.1','224.0.0.1','255.255.255.255','::1','::ffff:127.0.0.1']){
    const report=await checkServices(allow(url),{
      resolver:{resolve4:async()=>[publicIP,address]},send:()=>{calls++;throw Error()}
    });
    assert.equal(report.results[0].state,'blocked',address);
  }
  assert.equal(calls,0);
});

test('one pinned HTTPS GET per target, ordered anonymous results, no retries or redirects',async()=>{
  const names=[],requests=[],statuses=[204,302,503];
  let closed=0;
  const report=await checkServices(allow(url,'https://api.example.com/ready','https://web.example.com/livez'),{
    resolver:{async resolve4(name){names.push(name);return [publicIP]}},
    send(options,respond){
      requests.push(options);
      respond({statusCode:statuses.shift(),headers:{location:'https://other.example.com/'},destroy(){closed++}});
      return new EventEmitter();
    }
  });
  assert.deepEqual(names,['web.example.com.','api.example.com.','web.example.com.']);
  assert.deepEqual(requests.map(r=>r.path),['/healthz','/ready','/livez']);
  requests.forEach((request,i)=>{
    assert.equal(request.hostname,publicIP);
    assert.equal(request.port,443);
    assert.equal(request.servername,names[i].slice(0,-1));
    assert.deepEqual(request.headers,{Host:request.servername,'Cache-Control':'no-store'});
    assert.equal(request.rejectUnauthorized,true);
    assert.equal(request.agent,false);
    assert.equal(request.auth,undefined);
  });
  assert.equal(closed,3);
  assert.deepEqual(report.results.map(({state,status})=>[state,status]),
    [['available',204],['http-error',302],['http-error',503]]);
  assert.ok(report.results.every(row=>Number.isInteger(row.elapsedMs)&&row.elapsedMs>=0));
  assert.doesNotMatch(JSON.stringify(report),/example|93\.184|healthz/);
});

test('DNS failure, TLS errors and early close stay anonymous and do not stop later checks',async()=>{
  let lookup=0;
  const report=await checkServices(allow(url,'https://web.example.com/readyz','https://web.example.com/ready'),{
    resolver:{async resolve4(){if(!lookup++)throw Error('private DNS detail');return [publicIP]}},
    send(){
      const request=new EventEmitter();
      queueMicrotask(()=>lookup===2?request.emit('error',Error('private TLS detail')):request.emit('close'));
      return request;
    }
  });
  assert.deepEqual(report.results.map(row=>row.state),['error','error','error']);
  assert.doesNotMatch(JSON.stringify(report),/private|example/);
});

test('the same five-second deadline cancels stalled DNS and HTTPS',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  for(const stage of ['dns','https']){
    let cancel,aborted=false;
    const pending=checkServices(allow(url),{
      resolver:{
        resolve4:()=>stage==='dns'?new Promise((_,reject)=>{cancel=reject}):Promise.resolve([publicIP]),
        cancel:()=>cancel?.(Error('cancelled'))
      },
      send({signal}){
        const request=new EventEmitter();
        signal.addEventListener('abort',()=>{aborted=true;request.emit('error',Error('cancelled'))});
        return request;
      }
    });
    await Promise.resolve();
    t.mock.timers.tick(5000);
    assert.equal((await pending).results[0].state,'timeout');
    assert.equal(aborted,stage==='https');
  }
});
