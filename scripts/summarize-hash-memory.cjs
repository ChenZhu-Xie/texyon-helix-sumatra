const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const root=path.resolve(process.argv[2]||'.runtime'),output=process.argv[3]||'docs/hybrid-hash-memory-results.json',probes={},checks={},summary=[];
const read=file=>JSON.parse(fs.readFileSync(path.join(root,file)));
function job(name){const r=read(name+'/result.json');assert.equal(r.exitCode,0,name);assert.equal(r.reason,'completed');assert.equal(r.reserveMiB,4096);assert.ok(r.peakJobMiB<r.memoryLimitMiB);assert.match(fs.readFileSync(path.join(root,name,'stdout.log'),'utf8'),/PASS/);return r;}
const cases=['cached-thesis','cached-assets','preview'];
for(const name of cases)for(const version of ['before','after']){
 const runs=[];
 for(let round=1;round<=2;round++){
  const key=name+'-'+version+'-'+round,p=read('hm-'+key+'.json');assert.ok(p.completed);assert.equal(p.rows.length,5);const resource=job('hm-'+key+'-job');probes[key]={...p,resource};runs.push(probes[key]);
 }
 const rows=runs.flatMap(x=>x.rows),times=rows.map(x=>x.wallMs).sort((a,b)=>a-b),checks=rows.flatMap(x=>x.memoryChecks||[]);
 summary.push({name,version,count:rows.length,meanMs:times.reduce((n,x)=>n+x,0)/times.length,maxMs:times.at(-1),medianMs:(times[4]+times[5])/2,meanCpuMs:rows.reduce((n,x)=>n+x.cpuMs,0)/rows.length,maxTimerDelayMs:Math.max(...rows.map(x=>x.maxDelayMs)),meanMemoryQueries:rows.reduce((n,x)=>n+x.memoryQueries,0)/rows.length,meanMemoryCheckMs:checks.reduce((n,x)=>n+x.elapsedMs,0)/rows.length,peakJobMiB:Math.max(...runs.map(x=>x.resource.peakJobMiB))});
}
assert.equal(new Set(Object.values(probes).map(x=>x.environmentKey)).size,1);
for(const name of cases)for(let round=1;round<=2;round++)assert.deepEqual(probes[name+'-before-'+round].rows.map(x=>x.normalizedTextSha256),probes[name+'-after-'+round].rows.map(x=>x.normalizedTextSha256));
for(const name of ['cached-thesis','cached-assets'])for(let round=1;round<=2;round++)for(const row of probes[name+'-after-'+round].rows)assert.equal(row.publicationIO.reusedCandidates,2);
for(let round=1;round<=2;round++)for(const row of probes['preview-after-'+round].rows){assert.ok(row.memoryQueries>=4);assert.deepEqual([...new Set(row.memoryChecks.map(x=>x.stage))],['before-compile','after-compile','after-fullPass','after-export']);}
for(const name of ['four-inputs-job','four-burst-job','four-retry-job','stale-preview-job','project-preparation-job','io-worker-job','warmup-preflight-job','warmup-deadline-job','io-pipe-job','publication-io-job','preview-stage-job','memory-guard-job','test-build','test-service','test-watch'])checks[name]=job(name);
function detail(name){const log=fs.readFileSync(path.join(root,name,'stdout.log'),'utf8').trim();return JSON.parse(fs.readFileSync(path.join(log.match(/ ([A-Z]:[\\/].+)$/)[1],'results.json')));}
const memory=detail('memory-guard-job'),publication=detail('publication-io-job');assert.ok(memory.rows.filter(x=>x.case.startsWith('growth-')).every(x=>x.nativeFallback&&x.oldPreviewPreserved));assert.ok(publication.rows.some(x=>x.case==='entry-candidates-revalidated'&&x.preserved));
assert.ok(memory.rows.some(x=>x.case==='persistent-sampler-lifecycle'&&x.oneProcessReused&&x.recovers));assert.ok(memory.rows.some(x=>x.case==='closed-engine-pipe'&&x.hostSurvived&&x.samplerClosed));
const names=['smart-build.cjs','content-reads.cjs','memory-probe.cjs','bounded-runner.cs'];
fs.writeFileSync(output,JSON.stringify({date:'2026-12-09',baseline:'f4f1b40',officialEngineUnmodified:true,helixDefault:'latexmk',source:names.map(name=>({name:'scripts/'+name,sha256:crypto.createHash('sha256').update(fs.readFileSync(path.join(__dirname,name))).digest('hex')})),bounds:{memoryMiB:512,memoryCheckTimeoutMs:1500,probeJobMiB:3072,reserveMiB:4096,hashChunkKiB:256},summary,probes,memory,publication,checks,
 notes:['Two rounds, five measured requests per process, separate old/new processes with reversed order in round 2. Ten observations per case/version do not establish p95/p99 or a worst latency bound. OS caches and desktop load are uncontrolled.',
 'Candidates from the current input read view only seed publication preparation; final source and output content validation remains fresh. No new retained file buffers or mtime-only cache.',
 'Preview measurements use a tiny cross-reference article and permissive benefit thresholds (paybackEdits=10000, minSavingMs/Ratio=0, poorSamples=100) to retain both engines for timing; default 512 MiB/5 s limits remain. This is not a default-route or long-thesis speed comparison.',
 'Memory sampling uses one persistent bounded-runner memory-stream process per resident builder, closed with the engine, cancellation or deadline. Its own working set is added to Node RSS and engine working set. Checks before compile and after compile/fullPass/export force refresh; other incidental reads may use the existing 10 s cache.',
 'Per-request cpuMs is the Node process (including worker threads), not the TeX engine or external sampler. Whole-Job CPU/commit includes preparation and verification. Neither is isolated engine CPU or stable resident memory.',
 'Growth rejection tests use real engine operations with injected memory readings; they establish guard ordering and preservation, not detection of every real memory spike. No check can interrupt or cap an in-flight engine allocation; Job protection remains separate.',
 'Invalid sampler data clears the stale sample. Warmup sampler failure cools down and retries; confirmed over-budget state disables preview according to existing policy. Pure TeXyoN is outside hybrid policy and unchanged.',
 'No full three-mode matrix rerun.']},null,2)+'\n');
console.log('PASS hash/memory evidence: 60 measured requests, 12 serial A/B Jobs and 15 bounded regression Jobs');
