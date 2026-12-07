const assert=require('node:assert/strict');
const {SaveQueue}=require('./save-queue.cjs');
const tick=()=>new Promise(r=>setImmediate(r));
(async()=>{
 let finish,revision=1;const calls=[];
 const queue=new SaveQueue(async request=>{
  calls.push({...request,revision});
  if(calls.length===1)await new Promise(r=>finish=r);
  return {revision};
 });
 const clients=[queue.enqueue({jump:true})];await tick();assert.ok(finish);
 revision=2;for(let i=0;i<30;i++)clients.push(queue.enqueue());
 finish();const results=await Promise.all(clients);
 assert.deepEqual(calls,[{jump:true,revision:1},{jump:true,revision:2}]);
 assert.ok(results.every(x=>x.revision===2&&x.coalescedRequests===31));await queue.close();
 await assert.rejects(queue.enqueue(),/stopping/);
 // A newer revision can repair a failed/stale in-flight build. No client
 // receives the discarded failure or an older successful output.
 let rejectFirst;const recoveryCalls=[];
 const recovery=new SaveQueue(async request=>{recoveryCalls.push(request);if(recoveryCalls.length===1)await new Promise((_,reject)=>rejectFirst=reject);return {status:'built'};});
 const a=recovery.enqueue();await tick();const b=recovery.enqueue({jump:true});rejectFirst(Error('Old source failed'));
 assert.equal((await a).status,'built');assert.equal((await b).status,'built');assert.equal(recoveryCalls.length,2);
 assert.equal(recoveryCalls[1].jump,true);await recovery.close();
 const failed=new SaveQueue(async()=>{throw Error('Current source failed');});
 await assert.rejects(failed.enqueue(),/Current source failed/);await failed.close();
 let release;const stopping=new SaveQueue(async()=>{await new Promise(r=>release=r);return {status:'built'};});
 const pending=stopping.enqueue();await tick();let closed=false;const stopped=stopping.close().then(()=>closed=true);
 await tick();assert.equal(closed,false);release();assert.equal((await pending).status,'built');await stopped;assert.equal(closed,true);
 console.log('PASS merged saves, jump promotion, latest result/error and drain-before-stop');
})().catch(e=>{console.error(e);process.exitCode=1;});
