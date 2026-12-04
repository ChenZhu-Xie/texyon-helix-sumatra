const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {BuildScheduler,watch}=require('./smart-watch.cjs');
const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function until(test){const start=Date.now();while(!test()){if(Date.now()-start>30000)throw Error('Timed out');await delay(20);}}
(async()=>{
 let finish;const calls=[],results=[];
 const scheduler=new BuildScheduler({build:async mode=>{calls.push(mode);if(calls.length===1)await new Promise(r=>finish=r);return {status:'built'};},close:async()=>{}},{debounceMs:10,idleMs:0,onResult:r=>results.push(r),onError:e=>{throw e;}});
 for(let i=0;i<30;i++)scheduler.request();await until(()=>finish);
 for(let i=0;i<30;i++)scheduler.request();scheduler.request('final');scheduler.request();finish();
 await until(()=>results.length===2);assert.deepEqual(calls,['preview','final']);await scheduler.stop();
 const out=path.resolve(__dirname,'../.runtime/watch-test-'+Date.now()),root=path.join(out,'src');fs.mkdirSync(root,{recursive:true});
 const main=path.join(root,'main.tex');const source=t=>String.raw`\documentclass{article}\begin{document}${t}\end{document}`;
 fs.writeFileSync(main,source('WatchAAAA'));
 const events=[],errors=[];const service=watch({root,primary:'main.tex',output:path.join(out,'main.pdf'),watch:{debounceMs:100,idleMs:1000}},{onResult:r=>events.push(r),onError:e=>errors.push(e)});
 try{
  await until(()=>events.some(r=>r.status==='built'));const first=service.builder.engine;
  for(let i=0;i<10;i++)fs.writeFileSync(main,source('WatchBBBB'));
  await until(()=>events.filter(r=>r.status==='built').length===2);assert.equal(service.builder.engine,first);
  const text=require('node:child_process').execFileSync('pdftotext',[path.join(out,'main.preview.pdf'),'-'],{encoding:'utf8',windowsHide:true});assert.match(text,/WatchBBBB/);
  await until(()=>events.some(r=>r.status==='engine-released'));assert.equal(service.builder.engine,null);
  fs.writeFileSync(service.commandFile,JSON.stringify({id:1,mode:'final'}));
  await until(()=>events.some(r=>r.backend==='latexmk-xelatex-biber'));assert.equal(errors.length,0);
  console.log('PASS '+out);fs.writeFileSync(path.join(out,'results.json'),JSON.stringify(events,null,2));
 }finally{await service.stop();fs.writeFileSync(path.join(out,'diagnostics.json'),JSON.stringify({events,errors:errors.map(e=>e.message)},null,2));}
})().catch(e=>{console.error(e);process.exitCode=1;});
