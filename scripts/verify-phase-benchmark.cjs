const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto'),{execFileSync}=require('node:child_process');
const [input,base]=process.argv.slice(2),data=JSON.parse(fs.readFileSync(input)),meta=data.metadata[0];assert.equal(data.schema,2);assert.equal(meta.schema,2);
function labels(sample,mode){
 const list=mode==='texyon'?['clean-no-bbl']:[];list.push('initial','unchanged-initial','warm-edit');
 for(let round=1;round<=2;round++)list.push(...['end','middle','start'].map(pos=>'body-'+pos+'-'+round),'unchanged-'+round);
 list.push('burst-first','burst-latest');for(const pos of ['end','middle','start'])list.push('insert-'+pos,'delete-'+pos);
 list.push(...['end','middle','start'].map(pos=>'restart-'+pos),'global-preamble');
 for(let round=1;round<=(sample.startsWith('thesis')?1:2);round++)list.push('bib-title-'+round,'citation-add-'+round,'citation-remove-'+round);
 list.push('unchanged-after-bib','jump-first','jump-unchanged','save-after-jump','unchanged-final');return list;
}
const sha=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
let planned=0;for(const sample of meta.samples)for(const mode of ['hybrid','latexmk','texyon'])if(sample!=='short-pdflatex'||mode!=='texyon')planned+=labels(sample,mode).length;
assert.equal(data.plannedRequests,planned);let count=0;
for(const run of data.runs){
 assert.ok(!(run.sample==='short-pdflatex'&&run.mode==='texyon'));const expected=labels(run.sample,run.mode);assert.deepEqual(run.rows.map(row=>row.label),expected.slice(0,run.rows.length));count+=run.rows.length;
 const dir=path.join(base,meta.directories[run.sample+'-'+run.mode]),config=JSON.parse(fs.readFileSync(path.join(dir,'config.json')));
 assert.equal(config.previewPolicy,undefined,'Do not loosen benefit/memory thresholds');assert.equal(config.previewBudgetMs,undefined);assert.equal(config.convergenceBudgetMs,undefined);assert.equal(config.previewConvergence,undefined,'Measure production default');
 assert.equal(run.monitor.memoryLimitMiB,4096);assert.equal(run.monitor.reserveMiB,4096);assert.equal(run.monitor.verifiedLimitFlags,8704);
 const fixture=JSON.parse(fs.readFileSync(path.join('.runtime/m5/fixtures',run.sample+'.json')));assert.equal(fixture.sourceSha256,run.sourceSha256);
 if(run.completed){assert.equal(run.rows.length,expected.length);assert.equal(run.error,undefined);assert.equal(run.monitor.exitCode,0);assert.equal(run.monitor.reason,'completed');assert.ok(run.monitor.peakJobMiB<4096);}
 for(const row of run.rows){
  if(row.expectedRefusal){assert.ok(run.mode==='texyon');assert.match(row.error,row.label==='clean-no-bbl'?/requires a supplied bbl/:/cannot provide SyncTeX/);continue;}
  if(row.error||row.verificationError){assert.equal(run.completed,false);continue;}
  assert.ok(row.verification.bodyCurrent);assert.ok(row.firstMs>0);assert.equal(fs.statSync(path.join(dir,row.label+'.pdf')).size,row.verification.pdfBytes);
  if(row.stable?.status==='ready'){
   assert.ok(row.stable.totalMs>=row.firstMs-2);assert.ok(row.stable.verification.bodyCurrent);
   if(run.mode!=='texyon'&&run.completed)assert.ok(row.stable.verification.referencesCurrent);
   if(row.requiresConvergence){assert.equal(row.firstConvergence,'pending');assert.equal(row.stable.convergence,'converged');assert.ok(row.stable.backgroundMs>0);assert.ok(!row.trace.some(t=>t.kind==='request'&&t.op==='fullPass'));}
   else assert.equal(row.stable.totalMs,row.firstMs);
  }else if(row.label==='burst-first')assert.ok(row.requiresConvergence);
 }
 for(const event of run.convergences){
  if(event.status==='converged'){
   const ops=event.trace.filter(t=>t.kind==='request'),lastPass=ops.filter(t=>t.op==='fullPass').at(-1);assert.equal(lastPass.rerun,false);assert.equal(ops.at(-1).op,'export');
  }
 }
}
for(const peer of data.comparisons)if(peer.stableValid){
 assert.ok(peer.stableRatio>0);const h=data.runs.find(r=>r.sample===peer.sample&&r.mode==='hybrid').rows.find(r=>r.label===peer.label).stable.verification,l=data.runs.find(r=>r.sample===peer.sample&&r.mode==='latexmk').rows.find(r=>r.label===peer.label).stable.verification;
 assert.equal(peer.stableTextMatchesLatexmk,h.textSha256===l.textSha256);assert.equal(peer.stablePagesMatchLatexmk,h.pages===l.pages);
 assert.ok(peer.stablePagesMatchLatexmk,'Stable hybrid/native page counts must match');assert.ok(peer.stableTextMatchesLatexmk||peer.stableCoverDateNormalizedMatches,'Stable text must match exactly or pass the explicit cover-date audit');
 if(peer.stableCoverDateNormalizedMatches!==null){assert.equal(peer.stableCoverDateNormalizedMatches,h.coverDateNormalizedTextSha256===l.coverDateNormalizedTextSha256);for(const v of [h,l]){assert.equal(v.coverDateAudit.length,2);assert.ok(v.coverDateAudit.every(change=>change.line<=100));assert.equal(new Set(v.coverDateAudit.map(change=>change.language)).size,2);}}
}
const complete=data.runs.length===8&&data.runs.every(run=>run.completed);
for(const a of data.interruptedAttempts||[]){
 const original=meta.interruptedAttempts.find(e=>e.directory===a.directory),raw=JSON.parse(fs.readFileSync(path.join(base,a.directory,'measurements.json'))),monitor=JSON.parse(fs.readFileSync(path.join(base,original.monitor,'result.json')));
 assert.equal(a.reason,monitor.reason);assert.equal(a.completedRequests,raw.rows.length);assert.equal(a.monitor.reserveMiB,4096);assert.equal(a.monitor.memoryLimitMiB,4096);assert.equal(a.monitor.verifiedLimitFlags,8704);assert.deepEqual(a.rows.map(row=>row.label),labels(a.sample,a.mode).slice(0,raw.rows.length));assert.equal(meta.directories[a.sample+'-'+a.mode]===a.directory,false,'Interrupted partial run is not selected for primary matrix');
}
if(complete){assert.equal(count,planned);assert.equal(data.runs.flatMap(run=>run.rows).filter(row=>row.expectedRefusal).length,6);}
assert.equal(sha('.runtime/bounded-runner.exe'),meta.runnerSha256);assert.equal(sha('.tools/texyon-v0.4.0/extension/bin/texyon.exe'),meta.engineSha256);
for(const file of ['scripts/smart-build.cjs','scripts/preview-policy.cjs','scripts/helix-build-service.cjs','scripts/smart-watch.cjs','scripts/memory-probe.cjs','scripts/bounded-runner.cs','scripts/mode-benchmark.cjs']){
 const expected=execFileSync('git',['rev-parse',meta.sourceCommit+':'+file],{encoding:'utf8'}).trim();assert.equal(execFileSync('git',['hash-object','--path='+file,file],{encoding:'utf8'}).trim(),expected,file+' frozen');
}
console.log('PASS phase benchmark integrity: '+count+'/'+planned+' requests; '+data.runs.filter(run=>run.completed).length+'/'+data.runs.length+' combinations complete; default policies, stable comparisons and frozen source/binaries verified');
