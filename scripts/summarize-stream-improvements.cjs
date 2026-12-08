const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const root=path.resolve(process.argv[2]||'.runtime'),output=process.argv[3]||'docs/hybrid-stream-results.json';
const read=file=>JSON.parse(fs.readFileSync(path.join(root,file))),probes={},checks={};
function job(name){
 const r=read(name+'/result.json');assert.equal(r.exitCode,0,name);assert.equal(r.reason,'completed');assert.equal(r.reserveMiB,4096);assert.ok(r.peakJobMiB<r.memoryLimitMiB);
 assert.match(fs.readFileSync(path.join(root,name,'stdout.log'),'utf8'),/PASS/);return r;
}
const summaries=[];
for(const name of ['th-before','th-after','assets-before','assets-after','stage-thesis','stage-thesis-async','stage-assets','stage-assets-async']){
 const probe=read('stream-'+name+'.json');assert.equal(probe.completed,true);const resource=job('stream-'+name+'-job');probes[name]={...probe,resource};
 const rows=probe.rows.filter(x=>['warm','verify'].includes(x.label));assert.equal(rows.length,5);
 summaries.push({name,count:rows.length,coldOrFirstMs:probe.rows[0].wallMs,meanMs:rows.reduce((n,x)=>n+x.wallMs,0)/rows.length,meanCpuMs:rows.reduce((n,x)=>n+x.cpuMs,0)/rows.length,maxTimerDelayMs:Math.max(...rows.map(x=>x.maxDelayMs)),peakJobMiB:resource.peakJobMiB,sampledPeakRSSMiB:resource.sampledPeakWorkingSetMiB});
}
assert.equal(new Set(Object.values(probes).map(x=>x.environmentKey)).size,1,'Freeze environment across separate processes');
for(const [a,b]of [['th-before','th-after'],['assets-before','assets-after']])assert.deepEqual(probes[a].reference,probes[b].reference);
for(const [a,b]of [['stage-thesis','stage-thesis-async'],['stage-assets','stage-assets-async']])assert.deepEqual(probes[a].reference,probes[b].reference);
for(const name of ['four-inputs-job','four-burst-job','four-retry-job','stale-preview-job','project-preparation-job','io-worker-job','warmup-preflight-job','io-pipe-job','test-build','test-service','test-watch'])checks[name]=job(name);
function detail(name){const log=fs.readFileSync(path.join(root,name,'stdout.log'),'utf8').trim();return JSON.parse(fs.readFileSync(path.join(log.match(/ ([A-Z]:[\\/].+)$/)[1],'results.json')));}
const gates=detail('warmup-preflight-job'),pipe=detail('io-pipe-job');assert.equal(pipe.obsoleteStage,'during-snapshot');assert.ok(pipe.acceptedWhileSnapshot);
const cancelled=gates.rows.find(x=>x.case==='cancel-during-snapshot');assert.ok(cancelled.enginePreserved&&cancelled.scanCostMs>0);
const names=['smart-build.cjs','content-reads.cjs','preview-policy.cjs','io-task.cjs','io-worker.cjs','synctex-map.cjs','helix-build-service.cjs','smart-watch.cjs'];
const result={date:'2026-12-09',baseline:'884383d',officialEngineUnmodified:true,helixDefault:'latexmk',source:names.map(name=>({name:'scripts/'+name,sha256:crypto.createHash('sha256').update(fs.readFileSync(path.join(__dirname,name))).digest('hex')})),
 bounds:{ioTasksPerBuilder:1,streamChunkKiB:256,workerOldGenerationMiB:128,workerIdleMs:2000,probeJobMiB:3072,reserveMiB:4096},summaries,probes,gates,pipe,checks,
 notes:['Old/new validation uses separate processes, a frozen environment, one cold plus five warm samples per process. Memory is independent per Job; filesystem cache and desktop load are not isolated.',
 'Thesis reads 282 files/52,669,322 bytes per validation. Artificial asset fixture has 128 MiB source assets plus a 64 MiB external dependency; it is not a real thesis compile.',
 'Validation streams binary assets/external dependencies; routing regex still reads one text file whole at a time. Full source snapshots still retain project inputs needed by the compiler.',
 'Staging compares the retained previous synchronous algorithm with the production async algorithm, on an existing disposable workspace. First calls are not guaranteed cold copies; five verify samples and damaged-source repair are separate.',
 'Cooperative cancellation checks file/chunk and mapping boundaries. It does not interrupt an executing TeX engine request, gzip call or single filesystem syscall.',
 'Cancelled initial warmup scans retain healthy engines/workers and settle the persisted project reservation; interrupted processes retain the full reservation. Engine-attempt count does not increase until actual preparation.',
 'No full three-mode or end-to-end compile benchmark rerun. Timer delay has Windows scheduling noise.']};
fs.writeFileSync(output,JSON.stringify(result,null,2)+'\n');
console.log('PASS streaming evidence: 52 samples, equal independent-process snapshots, 8 probe Jobs and 11 regression Jobs');
