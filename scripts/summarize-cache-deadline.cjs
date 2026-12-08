const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const root=path.resolve(process.argv[2]||'.runtime'),output=process.argv[3]||'docs/hybrid-cache-deadline-results.json';
const read=file=>JSON.parse(fs.readFileSync(path.join(root,file))),checks={},probes={},summary=[];
function job(name){const r=read(name+'/result.json');assert.equal(r.exitCode,0,name);assert.equal(r.reason,'completed');assert.equal(r.reserveMiB,4096);assert.ok(r.peakJobMiB<r.memoryLimitMiB);assert.match(fs.readFileSync(path.join(root,name,'stdout.log'),'utf8'),/PASS/);return r;}
for(const name of ['four-inputs-job','four-burst-job','four-retry-job','stale-preview-job','project-preparation-job','io-worker-job','warmup-preflight-job','warmup-deadline-job','io-pipe-job','test-build','test-service','test-watch'])checks[name]=job(name);
for(const name of ['assets-before','assets-after','assets-edits-before','assets-edits-after','thesis-before','thesis-after']){
 const p=read('lazy-'+name+'.json');assert.equal(p.completed,true);const resource=job('lazy-'+name+'-job');probes[name]={...p,resource};
 const rows=p.action==='edits'?p.rows:p.rows.slice(1);
 summary.push({name,count:rows.length,coldMs:p.rows[0].wallMs,meanMs:rows.reduce((n,x)=>n+x.wallMs,0)/rows.length,meanCpuMs:rows.reduce((n,x)=>n+x.cpuMs,0)/rows.length,maxTimerDelayMs:Math.max(...rows.map(x=>x.maxDelayMs)),peakJobMiB:resource.peakJobMiB,sampledPeakRSSMiB:resource.sampledPeakWorkingSetMiB});
}
assert.equal(new Set(Object.values(probes).map(x=>x.environmentKey)).size,1);
for(const [a,b]of [['assets-before','assets-after'],['assets-edits-before','assets-edits-after'],['thesis-before','thesis-after']]){
 assert.deepEqual(probes[a].rows.map(x=>x.normalizedTextSha256),probes[b].rows.map(x=>x.normalizedTextSha256));
}
for(const name of ['assets-after','thesis-after'])for(const row of probes[name].rows){assert.equal(row.phases.length,2);assert.ok(row.phases.every(x=>!x.hasFiles&&x.io.contentBytes===0));}
for(const row of probes['assets-edits-after'].rows){const phase=row.phases[0];assert.ok(phase.hasFiles&&phase.io.reads===phase.inputCount+phase.dependencyCount,'Main edit uses one input scan');}
const log=fs.readFileSync(path.join(root,'warmup-deadline-job/stdout.log'),'utf8').trim(),deadline=JSON.parse(fs.readFileSync(path.join(log.match(/ ([A-Z]:[\\/].+)$/)[1],'results.json')));
assert.equal(deadline.rows[0].enginePreserved,true);assert.equal(deadline.rows[0].project.attempts,0);assert.equal(deadline.rows[1].reason,'preview-timeout-cooldown');
const files=['smart-build.cjs','io-worker.cjs','preview-policy.cjs'];
fs.writeFileSync(output,JSON.stringify({date:'2026-12-09',baseline:'0958a81',helixDefault:'latexmk',officialEngineUnmodified:true,source:files.map(name=>({name:'scripts/'+name,sha256:crypto.createHash('sha256').update(fs.readFileSync(path.join(__dirname,name))).digest('hex')})),summary,probes,deadline,checks,
 notes:['Actual final-build requests with existing native cache and SyncTeX; separate old/new processes, frozen environment, one cold plus five warm cache-hit requests each. Three equal-length main-file edits each include real latexmk.',
 'All requests validate content. Cache hits transfer zero source bytes, then repeat lean input validation before native publication. Corrupt/missing outputs still load content and rebuild.',
 'Main-file mismatch bypasses the lean scan. Other cache misses can re-read input content after probing; this memory/throughput tradeoff is not a universal edit-speed improvement.',
 'Job peak commitment is kernel recorded; RSS is sampled every 250 ms and includes PDF inspection/driver. System caches and desktop load are uncontrolled.',
 'Warmup budget starts before initial snapshot and is shared with engine preparation. Synchronous syscalls and cleanup can overrun the nominal deadline; this is not a strict real-time guarantee.',
 'Full three-mode matrix uses the frozen 0958a81 baseline before these two changes; do not attribute its results to the new cache/deadline implementation.']},null,2)+'\n');
console.log('PASS cache/deadline evidence: 24 cache requests, 6 edits, one shared deadline and 12 bounded regression Jobs');
