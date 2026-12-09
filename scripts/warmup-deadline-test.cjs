const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {performance}=require('node:perf_hooks'),{SmartBuild}=require('./smart-build.cjs');
if(process.env.TEXYON_BOUNDED_JOB!=='1')throw Error('Use bounded runner');
const out=path.resolve(__dirname,'../.runtime/warmup-deadline-'+Date.now()),root=path.join(out,'src');fs.mkdirSync(root,{recursive:true});
fs.writeFileSync(path.join(root,'main.tex'),String.raw`\documentclass{article}\begin{document}Deadline\end{document}`);
const extra=path.join(out,'large.dat'),fd=fs.openSync(extra,'w');try{fs.ftruncateSync(fd,512*1024*1024);}finally{fs.closeSync(fd);}
const rows=[],b=new SmartBuild({root,primary:'main.tex',output:path.join(out,'document.pdf'),extraDependencies:[extra],previewBudgetMs:100});
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
(async()=>{try{
 const resident={process:{kill(){throw Error('Initial scan must not kill a resident engine');}},close:async()=>{}};b.engine=resident;
 const start=performance.now(),scan=await b.warmup(),elapsedMs=performance.now()-start;
 assert.equal(scan.reason,'preview-scan-timeout-cooldown');assert.ok(elapsedMs>=90&&elapsedMs<1500);
 assert.equal(b.engine,resident);assert.equal(b.ioTask.worker,null);assert.equal(b.performancePolicy.state.project.attempts,0);
 assert.ok(b.performancePolicy.state.project.spentMs>=90);assert.equal(b.performancePolicy.state.project.active,undefined);
 assert.deepEqual(JSON.parse(fs.readFileSync(b.profileFile)).project,b.performancePolicy.state.project);
 const restored=new SmartBuild(b.config);try{assert.equal(restored.warmupPreflight().reason,'preview-scan-cooldown');assert.deepEqual(restored.performancePolicy.state.project,b.performancePolicy.state.project);}finally{await restored.close();}
 rows.push({case:'actual-large-dependency-scan',elapsedMs,...scan,enginePreserved:true,project:{...b.performancePolicy.state.project}});
 const scans=b.performancePolicy.state.project.scans;assert.equal((await b.warmup()).reason,'preview-scan-cooldown');assert.equal(b.performancePolicy.state.project.scans,scans);
 // A controlled compile stall checks that a slow entry snapshot consumes the
 // same deadline as engine work. Real engine/convergence tests run separately.
 const c=new SmartBuild({root,primary:'main.tex',output:path.join(out,'controlled.pdf'),previewBudgetMs:300});
 try{
  const snapshot=c.snapshot();c.performancePolicy.native(c.policyKey(snapshot),2000,1);c.validCache=()=>true;
  const original=c.snapshotAsync;c.snapshotAsync=async function(...args){await wait(80);return original.apply(this,args);};
  let release,remainingMs;
  c.start=async function(){await this.close();this.engine={process:{kill(){release?.();}},close:async()=>{}};};
  c.memoryUsage=async()=>10; // Controlled engine has no OS process; sampler is tested separately.
  c.request=async function(){remainingMs=this.warmupDeadline-performance.now();await new Promise(resolve=>release=resolve);throw Error('Controlled compile stall');};
  const t=performance.now(),result=await c.warmup(),totalMs=performance.now()-t;
  assert.equal(result.reason,'preview-timeout-cooldown');assert.ok(remainingMs>0&&remainingMs<220);assert.ok(totalMs>=290&&totalMs<1500);
  assert.equal(c.engine,null);assert.equal(c.warmupDeadline,undefined);rows.push({case:'scan-and-engine-share-deadline',totalMs,remainingAtCompileMs:remainingMs,...result});
 }finally{await c.close();}
 fs.writeFileSync(path.join(out,'results.json'),JSON.stringify({rows},null,2));console.log('PASS actual scan deadline, preserved resident, persisted cost and one shared engine deadline '+out);
}finally{await b.close();}})().catch(error=>{console.error(error);process.exitCode=1;});
