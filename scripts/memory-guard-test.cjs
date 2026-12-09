const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{execFileSync}=require('node:child_process');
const {SmartBuild}=require('./smart-build.cjs');
if(process.env.TEXYON_BOUNDED_JOB!=='1')throw Error('Use bounded runner');
const out=path.resolve(__dirname,'../.runtime/memory-guard-'+Date.now()),root=path.join(out,'src');fs.mkdirSync(root,{recursive:true});
const main=path.join(root,'main.tex'),source=n=>String.raw`\documentclass{article}\begin{document}Memory${n}.\label{first} Ref \ref{first}.\end{document}`;
fs.writeFileSync(main,source('AAAA'));const rows=[];
const config={root,primary:'main.tex',previewConvergence:'blocking',previewPolicy:{paybackEdits:10000,minSavingMs:0,minSavingRatio:0}};
(async()=>{
 const probe=new(require('./memory-probe.cjs').MemoryProbe)();
 try{
  const actual=await probe.query(process.pid),child=probe.child;assert.equal(actual.pid,process.pid);assert.ok(actual.workingSetMiB>0&&actual.samplerWorkingSetMiB>0);
  const touched=Buffer.alloc(64*1024*1024,73),grown=await probe.query(process.pid);assert.ok(grown.workingSetMiB-actual.workingSetMiB>48,'Fresh native sampling observes touched pages');
  assert.ok(Math.abs(grown.workingSetMiB-process.memoryUsage().rss/1048576)<8,'Native working set agrees with the current Node working set');assert.equal(touched.at(-1),73);
  await assert.rejects(probe.query(0));await assert.rejects(probe.query(2147483647));assert.equal((await probe.query(process.pid)).pid,process.pid,'Failed opens do not poison following queries');
  const pending=probe.query(process.pid);await assert.rejects(probe.query(process.pid),/Concurrent/);await pending;assert.equal(probe.child,child);
  await assert.rejects(probe.query(-1));assert.equal((await probe.query(process.pid)).pid,process.pid);
  const cancelled=probe.query(process.pid),rejected=assert.rejects(cancelled,/closed/);await probe.close();await rejected;assert.equal(probe.child,null);
  assert.equal((await probe.query(process.pid)).pid,process.pid);rows.push({case:'persistent-sampler-lifecycle',samplerMiB:actual.samplerWorkingSetMiB,oneProcessReused:true,recovers:true});
 }finally{await probe.close();}
 const cached=new SmartBuild({...config,output:path.join(out,'sampler.pdf')});
 try{
  cached.engine={process:{pid:1001},close:async()=>{}};let queries=0;
  cached.readEngineMemory=async pid=>{queries++;return {pid,workingSetMiB:10};};
  await cached.memoryUsage();await cached.memoryUsage();assert.equal(queries,1);
  await cached.memoryUsage({fresh:true});assert.equal(queries,2,'Forced refresh bypasses a young cache');
  cached.readEngineMemory=async pid=>({pid:pid+1,workingSetMiB:10});assert.equal(await cached.memoryUsage({fresh:true}),null);assert.equal(cached.memorySample,null);
  cached.readEngineMemory=async pid=>{cached.engine={process:{pid:pid+1},close:async()=>{}};return {pid,workingSetMiB:10};};assert.equal(await cached.memoryUsage({fresh:true}),null);
  cached.readEngineMemory=async()=>{throw Error('Sampling failed');};assert.equal(await cached.memoryUsage({fresh:true}),null);assert.equal(cached.memorySample,null);
  rows.push({case:'forced-refresh-and-invalid-sample',cachedQueries:1,forcedQueries:1,invalidCleared:true});
 }finally{await cached.close();}
 for(const [index,target] of ['compile','fullPass','export'].entries()){
  fs.writeFileSync(main,source('AAAA'));const b=new SmartBuild({...config,output:path.join(out,'stage-'+index+'.pdf')});
  try{
   let armed=false,lastOp,queries=0,saved,highObserved=false;const request=b.request;
   b.request=async function(message){const result=await request.call(this,message);lastOp=message.op;return result;};
   b.readEngineMemory=async pid=>{
    queries++;const high=armed&&lastOp===target;
    if(high){highObserved=true;assert.deepEqual(fs.readFileSync(b.output),saved,'No preview was published before memory rejection');}
    return {pid,workingSetMiB:high?1024:10};
   };
   await b.build('final');assert.equal((await b.warmup()).status,'warmup-ready');const resident=b.engine;saved=fs.readFileSync(b.output);
   b.memorySample={pid:resident.process.pid,time:Date.now(),engineMiB:10};const beforeQueries=queries;armed=true;lastOp=null;
   const ops=[];b.request=async function(message){ops.push(message.op);return request.call(this,message).then(result=>{lastOp=message.op;return result;});};
   fs.writeFileSync(main,source('BBBB'));const result=await b.build('preview');
   assert.ok(highObserved);assert.equal(result.reason,'preview-memory-budget');assert.match(result.backend,/latexmk/);assert.equal(b.engine,null);
   assert.deepEqual(ops,{compile:['compile'],fullPass:['compile','fullPass'],export:['compile','fullPass','export']}[target]);
   assert.match(execFileSync('pdftotext',[b.output,'-'],{encoding:'utf8',windowsHide:true}),/MemoryBBBB/);
   rows.push({case:'growth-after-'+target,queries:queries-beforeQueries,ops,reason:result.reason,nativeFallback:true,oldPreviewPreserved:true});
  }finally{await b.close();}
 }
 const unavailable=new SmartBuild({...config,output:path.join(out,'unavailable.pdf')});
 try{
  await unavailable.build('final');const saved=fs.readFileSync(unavailable.output);unavailable.readEngineMemory=async()=>{throw Error('Forced sample failure');};
  const result=await unavailable.warmup();assert.equal(result.reason,'preview-memory-unavailable');assert.equal(result.retryAfterMs,unavailable.performancePolicy.options.cooldownMs);
  assert.equal(unavailable.performancePolicy.state.disabled,undefined);assert.equal(unavailable.performancePolicy.state.retryPending,true);assert.equal(unavailable.cache.previewPolicy,undefined);
  assert.equal(unavailable.engine,null);assert.deepEqual(fs.readFileSync(unavailable.output),saved);assert.equal((await unavailable.warmup()).reason,'preview-cooldown');
  rows.push({case:'unavailable-sample-cools-down',reason:result.reason,retryAfterMs:result.retryAfterMs,permanentDisabled:false});
 }finally{await unavailable.close();}
 const broken=new SmartBuild({...config,output:path.join(out,'broken-pipe.pdf')});
 try{
  await broken.build('final');assert.equal((await broken.warmup()).status,'warmup-ready');const saved=fs.readFileSync(broken.output),engine=broken.engine;
  engine.process.stdin.emit('error',Object.assign(Error('Injected closed engine pipe'),{code:'EPIPE'}));assert.equal(engine.closed,true);await broken.close();assert.deepEqual(fs.readFileSync(broken.output),saved);assert.equal(broken.memoryProbe.child,null);
  rows.push({case:'closed-engine-pipe',hostSurvived:true,samplerClosed:true});
 }finally{await broken.close();}
 fs.writeFileSync(path.join(out,'results.json'),JSON.stringify({rows},null,2));console.log('PASS fresh memory guard after real compile/fullPass/export, cached refresh, invalid identity and temporary sampler failure '+out);
})().catch(error=>{console.error(error);process.exitCode=1;});
