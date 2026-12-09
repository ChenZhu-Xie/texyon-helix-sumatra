const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const root=path.resolve(process.argv[2]||'.runtime'),output=process.argv[3]||'docs/hybrid-history-stream-results.json',probes={},checks={},summary=[];
const read=name=>JSON.parse(fs.readFileSync(path.join(root,name)));
function job(name){const result=read(name+'/result.json');assert.equal(result.exitCode,0,name);assert.equal(result.reason,'completed');assert.equal(result.reserveMiB,4096);assert.ok(result.peakJobMiB<result.memoryLimitMiB);assert.match(fs.readFileSync(path.join(root,name,'stdout.log'),'utf8'),/PASS/);return result;}
for(const name of ['thesis','pressure','cache'])for(const version of ['before','after']){
 const runs=[];
 for(let round=1;round<=2;round++){
  const key=name+'-'+version+'-'+round,p=read('hs-'+key+'.json');assert.ok(p.completed);assert.match(p.inputKey,/^[a-f0-9]{64}$/);assert.equal(p.rows.length,name==='cache'?6:4);
  probes[key]={...p,resource:job('hs-'+key+'-job')};runs.push(probes[key]);
 }
 const rows=runs.flatMap(run=>run.rows.slice(1));
 summary.push({name,version,count:rows.length,meanMs:rows.reduce((n,row)=>n+row.wallMs,0)/rows.length,maxMs:Math.max(...rows.map(row=>row.wallMs)),meanCpuMs:rows.reduce((n,row)=>n+row.cpuMs,0)/rows.length,coldMs:runs.map(run=>run.rows[0].wallMs),peakJobMiB:Math.max(...runs.map(run=>run.resource.peakJobMiB))});
}
for(const name of ['thesis','pressure']){
 const digests=new Set(Object.entries(probes).filter(([key])=>key.startsWith(name+'-')).flatMap(([,run])=>run.rows.map(row=>row.sha256)));
 assert.equal(digests.size,1,name+' must have identical gzip output in both versions and rounds');
}
for(const name of ['thesis','pressure','cache'])assert.equal(new Set(Object.entries(probes).filter(([key])=>key.startsWith(name+'-')).map(([,run])=>run.inputKey)).size,1,name+' input identity');
for(const name of ['four-inputs-job','four-burst-job','four-retry-job','stale-preview-job','project-preparation-job','io-worker-job','synctex-stream-job','warmup-preflight-job','warmup-deadline-job','io-pipe-job','publication-io-job','preview-stage-job','memory-guard-job','test-build','test-service','test-watch'])checks[name]=job(name);
const names=['preview-policy.cjs','synctex-map.cjs','io-worker.cjs','smart-build.cjs','history-stream-probe.cjs'];
fs.writeFileSync(output,JSON.stringify({date:'2026-12-09',baseline:'8302aa537e4eecbea29b3deec05dad9e3eb74fe9',officialEngineUnmodified:true,helixDefault:'latexmk',source:names.map(name=>({name:'scripts/'+name,sha256:crypto.createHash('sha256').update(fs.readFileSync(path.join(__dirname,name))).digest('hex')})),bounds:{memoryMiB:512,configHistoryLimit:4,configHistoryMs:1800000,workerHeapMiB:128,probeJobMiB:3072,reserveMiB:4096,previewHashChunkKiB:256,synctexMaxLineCharacters:1048576},fixtures:read('history-stream/fixtures.json'),summary,probes,checks,
 notes:['Two serial rounds, before/after then after/before; map probes use four requests (first separately reported), preview cache six (first separately reported). Six warm map and ten warm cache samples per version are insufficient for p95/p99 or worst-case guarantees. Desktop load and OS caches are not isolated.',
 'Mapping uses the production worker, bounded to 128 MiB old-generation heap, and validates gzip output byte for byte across both versions. Warm samples reuse one worker. Job peaks include cold worker startup, input/output buffers, checks and GC; Node --expose-gc collects before timed requests. They are commit peaks, not steady RSS or a 512 MiB policy enforcement measurement.',
 'The real thesis mapping uses previously compiled native SyncTeX; the 12 MiB synthetic record fixture and 64 MiB opaque PDF-header cache fixture are I/O/memory probes, not rendering or full-build benchmarks. Cache fixtures validate unchanged source and full PDF content without invoking the engine.',
 'Streaming bounds decompressed chunks and pending lines, with backpressure, UTF-8/CRLF preservation, recomputed byte anchors and cooperative cancellation. Compressed input and output remain buffered; arbitrary compressed sizes are not constant-memory. Lines over 1 Mi characters fail without publishing partial output.',
 'Policy retains four inactive exact-scope evaluations by LRU for 30 minutes from last departure, plus the active scope. Options, environment, preamble and bibliography context still determine scope; engine readiness is never restored. Project reservations, failures and scan costs stay in one shared ledger. History limit may be 0..16; duration 0 disables historical reuse. New default options cause a one-time policy-key change for pre-upgrade measurements.',
 'Full just test-host passed (sixteen bounded regression Jobs plus policy/save-queue/content-read units). After selecting 64 KiB zlib chunks, stream, worker, publication and real-build/SyncTeX/convergence suites passed again, serially. Correctness includes real bibliography/preamble toggles, restart/crash reservations, final source/artifact revalidation, same-size same-mtime preview corruption repair, real SyncTeX forward/inverse lookup, cancellation, memory guards and convergence.',
 'No full three-mode matrix rerun and no claim that these host changes accelerate every compile or fix engine-internal allocation failures.']},null,2)+'\n');
console.log('PASS history/stream evidence: 56 requests, 12 A/B Jobs, 16 bounded regression Jobs');
