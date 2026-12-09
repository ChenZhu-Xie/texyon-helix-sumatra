const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{execFileSync}=require('node:child_process');
const {SmartBuild}=require('./smart-build.cjs');
if(process.env.TEXYON_BOUNDED_JOB!=='1')throw Error('Use bounded runner');
const out=path.resolve(__dirname,'../.runtime/deferred-preview-'+Date.now()),root=path.join(out,'src');fs.mkdirSync(root,{recursive:true});
const main=path.join(root,'main.tex'),source=n=>String.raw`\documentclass{article}\begin{document}Deferred${n}. Ref \ref{first}.\section{Target}\label{first}\end{document}`;
fs.writeFileSync(main,source('AAAA'));const rows=[];
const b=new SmartBuild({root,primary:'main.tex',output:path.join(out,'result.pdf'),unifiedOutput:true,previewPolicy:{paybackEdits:10000,minSavingMs:0,minSavingRatio:0,poorSamples:100}});
const text=file=>execFileSync('pdftotext',[file,'-'],{encoding:'utf8',windowsHide:true});
(async()=>{try{
 await b.build('final');assert.equal((await b.warmup()).passes,0,'Warmup need not settle before becoming usable');const resident=b.engine;
 const request=b.request.bind(b);let ops=[];b.request=async m=>{ops.push(m.op);return request(m);};
 fs.writeFileSync(main,source('BBBB'));const first=await b.build('preview');assert.deepEqual(ops,['compile','export']);assert.equal(first.convergence,'pending');assert.equal(first.referenceStatus,'provisional');assert.equal(first.requiresFinal,true);assert.equal(first.synctex,false);assert.match(text(first.output),/DeferredBBBB/);
 assert.equal(fs.existsSync(first.output.replace('.pdf','.synctex.gz')),false);assert.equal(b.engine,resident);assert.equal(b.needsConvergence(),true);
 const again=await b.build('preview');assert.equal(again.status,'skipped');assert.equal(again.convergence,'pending');
 ops=[];const converged=await b.converge();assert.equal(converged.status,'converged');assert.equal(converged.convergence,'converged');assert.ok(converged.passes>=1);assert.equal(b.needsConvergence(),false);assert.equal(b.engine,resident);
 assert.deepEqual(ops.filter(op=>op!=='fullPass'),['export']);assert.equal((await b.build('preview')).convergence,'converged');const validation=await request({op:'fullPass'});assert.equal(validation.rerun,false);
 const checked=await request({op:'export',now:1700000000}),checkedFile=path.join(out,'check.pdf');fs.writeFileSync(checkedFile,checked.data);assert.equal(text(checkedFile),text(first.output));
 rows.push({case:'preview-first',foregroundOps:['compile','export'],pendingCache:true,backgroundPasses:converged.passes,validatedText:true,engineReused:true});
 // Cancel a real fullPass through the adapter, then reuse the same session.
 fs.writeFileSync(main,source('CCCC'));await b.build('preview');const saved=fs.readFileSync(b.output),nativeRequest=resident.request.bind(resident);let begun;const began=new Promise(resolve=>begun=resolve);
 resident.request=m=>{const task=nativeRequest(m);if(m.op==='fullPass')begun();return task;};
 ops=[];const settling=b.converge();await began;b.cancelConvergence();const cancelled=await settling;assert.equal(cancelled.status,'convergence-cancelled');assert.deepEqual(fs.readFileSync(b.output),saved);assert.ok(!ops.includes('export'));assert.equal(b.engine,resident);
 resident.request=nativeRequest;fs.writeFileSync(main,source('DDDD'));await b.build('preview');assert.equal(b.engine,resident);assert.equal((await b.converge()).status,'converged');assert.match(text(b.output),/DeferredDDDD/);
 rows.push({case:'cooperative-cancel',status:cancelled.status,engineReused:true,latestValidated:true});
 // Change the real source during background export, keeping length and mtime.
 fs.writeFileSync(main,source('EEEE'));await b.build('preview');const provisional=fs.readFileSync(b.output),times=fs.statSync(main);let changed=false;
 b.request=async m=>{const result=await request(m);if(b.runMode==='settle'&&m.op==='export'&&!changed){changed=true;fs.writeFileSync(main,source('FFFF'));fs.utimesSync(main,times.atime,times.mtime);}return result;};
 assert.equal((await b.converge()).status,'superseded');assert.deepEqual(fs.readFileSync(b.output),provisional);b.request=request;await b.build('preview');assert.equal((await b.converge()).status,'converged');assert.match(text(b.output),/DeferredFFFF/);
 rows.push({case:'same-mtime-background-change',staleOutputPreserved:true,latestValidated:true});
 // A nonconverging background pass must preserve the provisional PDF, expose
 // failure and leave explicit native final/jump able to deliver correctness.
 fs.writeFileSync(main,source('GGGG'));await b.build('preview');const pending=fs.readFileSync(b.output);let full=0;
 b.request=async m=>m.op==='fullPass'?(full++,{status:'passed',rerun:true}):request(m);
 assert.equal((await b.converge()).status,'convergence-failed');assert.equal(full,5);assert.deepEqual(fs.readFileSync(b.output),pending);assert.equal(b.previewStatus().convergence,'failed');assert.equal((await b.converge()).convergence,'failed','No resident engine cannot erase a failed state');b.request=request;
 const final=await b.build('final');assert.equal(final.synctex,true);assert.match(text(final.output),/DeferredGGGG/);assert.equal(b.pendingPreview,null);
 rows.push({case:'failed-settle-native-final',preserved:true,finalSynctex:true});
 // Background memory rejection does not replace the displayed preview. An
 // unchanged ordinary save after losing this engine must fall back natively.
 await b.warmup();fs.writeFileSync(main,source('Iiii'));await b.build('preview');const beforeMemory=fs.readFileSync(b.output),readMemory=b.readEngineMemory;let lastOp;
 b.request=async m=>{const response=await request(m);lastOp=m.op;return response;};b.readEngineMemory=async pid=>({pid,workingSetMiB:lastOp==='fullPass'?1024:10});
 const memoryFailure=await b.converge();assert.equal(memoryFailure.reason,'preview-memory-budget');assert.equal(b.engine,null);assert.deepEqual(fs.readFileSync(b.output),beforeMemory);b.readEngineMemory=readMemory;b.request=request;
 const repaired=await b.build('preview');assert.match(repaired.backend,/latexmk/);assert.equal(repaired.synctex,true);assert.match(text(repaired.output),/DeferredIiii/);
 rows.push({case:'background-memory-and-unchanged-save',preserved:true,nativeFallback:true});
 b.performancePolicy.state.disabled=undefined;delete b.cache.previewPolicy;
 // The kill fallback bounds an unresponsive cancellation independently of
 // normal engine-operation timeouts; the last published PDF stays available.
 await b.warmup();fs.writeFileSync(main,source('HHHH'));await b.build('preview');const blockedEngine=b.engine,keep=fs.readFileSync(b.output),oldRequest=blockedEngine.request.bind(blockedEngine);let entered;
 const enteredTask=new Promise(resolve=>entered=resolve);blockedEngine.cancel=()=>{};
 blockedEngine.request=m=>{if(m.op!=='fullPass')return oldRequest(m);entered();return new Promise((resolve,reject)=>blockedEngine.process.once('exit',()=>reject(Error('Killed blocked operation'))));};
 const blocked=b.converge();await enteredTask;const cancelAt=Date.now();b.cancelConvergence();assert.equal((await blocked).status,'convergence-cancelled');assert.ok(Date.now()-cancelAt<2500);assert.equal(b.engine,null);assert.deepEqual(fs.readFileSync(b.output),keep);
 rows.push({case:'bounded-cancel-fallback',elapsedMs:Date.now()-cancelAt,preserved:true});
 // A background deadline exposes failed convergence and does not immediately
 // reschedule another expensive pass forever.
 b.config.convergenceBudgetMs=100;fs.writeFileSync(main,source('Jjjj'));await b.build('final');await b.warmup();fs.writeFileSync(main,source('Kkkk'));await b.build('preview');
 const deadlineEngine=b.engine,deadlineRequest=deadlineEngine.request.bind(deadlineEngine),deadlinePdf=fs.readFileSync(b.output);deadlineEngine.request=m=>m.op==='fullPass'?new Promise((resolve,reject)=>deadlineEngine.process.once('exit',()=>reject(Error('Deadline kill')))):deadlineRequest(m);deadlineEngine.cancel=()=>{};
 const timeout=await b.converge();assert.equal(timeout.status,'convergence-failed');assert.equal(timeout.reason,'convergence-budget');assert.equal(b.needsConvergence(),false);assert.deepEqual(fs.readFileSync(b.output),deadlinePdf);
 rows.push({case:'background-deadline',failed:true,noRetryLoop:true,preserved:true});
 assert.ok(b.performancePolicy.state.convergenceMs>0,'Background cost is included in policy debt');
 console.log('PASS deferred preview, pending cache, eventual convergence, cooperative/fallback cancellation, same-mtime changes and native final '+out);
}finally{await b.close();fs.writeFileSync(path.join(out,'results.json'),JSON.stringify({rows},null,2));}})().catch(error=>{console.error(error);process.exitCode=1;});
