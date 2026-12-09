const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {BuildScheduler,watch}=require('./smart-watch.cjs');
const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function until(test){const start=Date.now();while(!test()){if(Date.now()-start>30000)throw Error('Timed out');await delay(20);}}
(async()=>{
 let clock=0,free=10000;const releases=[];
 const fake={engine:{},close:async()=>{fake.engine=null;}};
 const adaptive=new BuildScheduler(fake,{now:()=>clock,freeMiB:()=>free,onResult:r=>releases.push(r)});
 clock=300001;await adaptive.checkIdle();assert.ok(fake.engine);
 free=7000;await adaptive.checkIdle();assert.equal(fake.engine,null);assert.equal(releases[0].reason,'adaptive-idle');
 fake.engine={};clock=1800001;free=10000;await adaptive.checkIdle();assert.equal(fake.engine,null);
 fake.engine={};clock=1;free=5000;adaptive.pending='preview';await adaptive.checkIdle();assert.ok(fake.engine);
 adaptive.pending=null;await adaptive.checkIdle();assert.equal(releases[2].reason,'memory-pressure');await adaptive.stop();
 let benefitIdleMarked=false;const unproven={engine:{},previewIdleLimitMs:()=>1000,notePreviewIdle:()=>{benefitIdleMarked=true;},close:async()=>{unproven.engine=null;}};
 const benefit=new BuildScheduler(unproven,{now:()=>clock,freeMiB:()=>10000,onResult:r=>releases.push(r)});clock+=1001;
 await benefit.checkIdle();assert.equal(unproven.engine,null);assert.equal(benefitIdleMarked,true);assert.equal(releases.at(-1).reason,'preview-benefit-idle');await benefit.stop();
 let finish;const calls=[],results=[],controls=[];
 const scheduler=new BuildScheduler({build:async(mode,control)=>{calls.push(mode);controls.push(control);if(calls.length===1)await new Promise(r=>finish=r);return {status:control.isSuperseded()?'superseded':'built'};},close:async()=>{}},{debounceMs:10,idleMs:0,onResult:r=>results.push(r),onError:e=>{throw e;}});
 for(let i=0;i<30;i++)scheduler.request();await until(()=>finish);
 for(let i=0;i<30;i++)scheduler.request();scheduler.request('final');scheduler.request();assert.equal(controls[0].isSuperseded(),true);finish();
 await until(()=>results.length===2);assert.deepEqual(calls,['preview','final']);assert.equal(results[0].status,'superseded');assert.equal(controls[1].isSuperseded(),false);await scheduler.stop();assert.equal(controls[1].isSuperseded(),true);
 let attempts=0;const retries=[],retryBuilder={warmup:async()=>({status:++attempts===1?'warmup-disabled':'warmup-ready'}),warmupRetryDelayMs:result=>result.status==='warmup-disabled'?0:null,close:async()=>{}};
 const retryScheduler=new BuildScheduler(retryBuilder,{onResult:r=>retries.push(r),onError:e=>{throw e;}});
 retryScheduler.prepare(0);await until(()=>retries.length===2);await delay(50);assert.equal(attempts,2);await retryScheduler.stop();
 const out=path.resolve(__dirname,'../.runtime/watch-test-'+Date.now()),root=path.join(out,'src');fs.mkdirSync(root,{recursive:true});
 const main=path.join(root,'main.tex');const source=t=>String.raw`\documentclass{article}\begin{document}${t}\end{document}`;
 fs.writeFileSync(main,source('WatchAAAA'));
 const events=[],errors=[];const service=watch({root,primary:'main.tex',output:path.join(out,'main.pdf'),previewConvergenceDelayMs:100,watch:{debounceMs:100,idleMs:1000}},{onResult:r=>events.push(r),onError:e=>errors.push(e)});
 try{
  await until(()=>events.some(r=>r.status==='warmup-ready'));const first=service.builder.engine;
  assert.equal(events.find(r=>r.status==='warmup-ready').timings.lifecycle.action,'started');
  for(let i=0;i<10;i++)fs.writeFileSync(main,source('WatchBBBB'));
  await until(()=>events.filter(r=>r.status==='built').length===2);assert.equal(service.builder.engine,first);
  assert.equal(events.filter(r=>r.status==='built')[1].timings.lifecycle.action,'reused');
  const text=require('node:child_process').execFileSync('pdftotext',[path.join(out,'main.preview.pdf'),'-'],{encoding:'utf8',windowsHide:true});assert.match(text,/WatchBBBB/);
  assert.equal(events.filter(r=>r.status==='built')[1].convergence,'pending');await until(()=>events.some(r=>r.status==='converged'));assert.equal(service.builder.previewStatus().convergence,'converged');
  await until(()=>events.some(r=>r.status==='engine-released'));assert.equal(service.builder.engine,null);
  const nativeCount=events.filter(r=>r.backend==='latexmk-xelatex-biber').length;
  fs.writeFileSync(service.commandFile,JSON.stringify({id:1,mode:'final'}));
  await until(()=>events.filter(r=>r.backend==='latexmk-xelatex-biber').length>nativeCount);assert.equal(errors.length,0);
  console.log('PASS '+out);fs.writeFileSync(path.join(out,'results.json'),JSON.stringify(events,null,2));
 }finally{await service.stop();fs.writeFileSync(path.join(out,'diagnostics.json'),JSON.stringify({events,errors:errors.map(e=>e.message)},null,2));}
})().catch(e=>{console.error(e);process.exitCode=1;});
