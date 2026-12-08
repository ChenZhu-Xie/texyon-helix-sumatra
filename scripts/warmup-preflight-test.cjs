const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {SmartBuild}=require('./smart-build.cjs');
const out=path.resolve(__dirname,'../.runtime/warmup-preflight-'+Date.now()),root=path.join(out,'src');fs.mkdirSync(root,{recursive:true});
const main=path.join(root,'main.tex'),source=n=>String.raw`\documentclass{article}\newcommand{\Version}{${n}}\begin{document}\Version\end{document}`;fs.writeFileSync(main,source('AAAA'));
const b=new SmartBuild({root,primary:'main.tex',output:path.join(out,'result.pdf'),previewPolicy:{paybackEdits:10000,minSavingMs:0,minSavingRatio:0}}),rows=[];
(async()=>{try{
 await b.build('final');await b.close();const real=b.snapshotAsync;let scans=0;
 b.snapshotAsync=async()=>{scans++;throw Error('Rejected warmup must not scan inputs');};
 b.performancePolicy.state.cooldownUntil=Date.now()+10000;
 assert.equal((await b.warmup()).reason,'preview-cooldown');assert.ok(b.warmupScheduleDelayMs(1000)>9000);assert.equal(scans,0);rows.push({case:'cooldown',scans});
 delete b.performancePolicy.state.cooldownUntil;
 b.performancePolicy.state.project={windowStart:Date.now(),spentMs:30000,attempts:6};
 assert.equal((await b.warmup()).reason,'preview-project-budget');assert.ok(b.warmupScheduleDelayMs(1000)>1700000);assert.equal(scans,0);rows.push({case:'project-budget',scans});
 delete b.performancePolicy.state.project;delete b.performancePolicy.state.retryPending;
 b.warmupGate={scopeKey:b.performancePolicy.state.key,reason:'preview-settle-cost',until:Date.now()+30000};const expires=b.warmupGate.until;
 assert.equal((await b.warmup()).reason,'preview-settle-cost');assert.equal(b.warmupGate.until,expires,'Skipped calls must not extend the hint forever');assert.equal(scans,0);rows.push({case:'known-disabled',scans});
 // Expiration forces a real content check; a foreground configuration change
 // invalidates an unexpired hint rather than inheriting the old rejection.
 b.snapshotAsync=async function(...args){scans++;return real.apply(this,args);};b.warmupGate.until=Date.now()-1;
 b.disablePreview(b.snapshot(),'preview-settle-cost');assert.equal((await b.warmup()).reason,'preview-settle-cost');assert.ok(scans>0);rows.push({case:'expired-hint-rescans',scans});
 fs.writeFileSync(main,source('BBBB'));await b.build('preview');assert.equal(b.warmupGate,null);
 const warm=await b.warmup();assert.equal(warm.status,'warmup-ready');assert.ok(b.engine);rows.push({case:'changed-preamble-recovers',status:warm.status});
 const resident=b.engine,saved=fs.readFileSync(b.output),scan=b.snapshotAsync;
 const spentBefore=b.performancePolicy.state.project.spentMs,attemptsBefore=b.performancePolicy.state.project.attempts,scansBefore=b.performancePolicy.state.project.scans;
 b.snapshotAsync=async function(...args){const result=scan.apply(this,args);this.cancelWarmup();return result;};
 try{
  assert.equal((await b.warmup()).status,'warmup-cancelled');assert.equal(b.engine,resident);assert.deepEqual(fs.readFileSync(b.output),saved);
  const project=b.performancePolicy.state.project;assert.ok(project.spentMs>spentBefore);assert.equal(project.attempts,attemptsBefore);assert.equal(project.scans,scansBefore+1);assert.equal(project.active,undefined);
  assert.deepEqual(JSON.parse(fs.readFileSync(b.profileFile)).project,project,'Cancelled scan cost is persisted');
  rows.push({case:'cancel-during-snapshot',enginePreserved:true,scanCostMs:project.spentMs-spentBefore,scans:project.scans});
 }finally{b.snapshotAsync=scan;}
 fs.writeFileSync(path.join(out,'results.json'),JSON.stringify({rows},null,2));console.log('PASS zero input scans for cheap gates, bounded hint lifetime and foreground config recovery '+out);
}finally{await b.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
