const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const root=path.resolve(process.argv[2]||'.runtime'),output=process.argv[3]||'docs/hybrid-native-memory-results.json',probes={},checks={},summary=[];
const read=name=>JSON.parse(fs.readFileSync(path.join(root,name)));
function job(name){const result=read(name+'/result.json');assert.equal(result.exitCode,0,name);assert.equal(result.reason,'completed');assert.equal(result.reserveMiB,4096);assert.ok(result.peakJobMiB<result.memoryLimitMiB);assert.match(fs.readFileSync(path.join(root,name,'stdout.log'),'utf8'),/PASS/);return result;}
for(const version of ['before','after']){
 const runs=[];
 for(let round=1;round<=2;round++){
  const key=version+'-'+round,p=read('nm-'+key+'.json');assert.ok(p.completed);assert.equal(p.rows.length,5);probes[key]={...p,resource:job('nm-'+key+'-job')};runs.push(probes[key]);
 }
 const rows=runs.flatMap(run=>run.rows);
 for(const row of rows){assert.equal(row.memoryQueries,4);assert.deepEqual(row.memoryChecks.map(check=>check.stage),['before-compile','after-compile','after-fullPass','after-export']);}
 summary.push({version,count:rows.length,meanMs:rows.reduce((n,row)=>n+row.wallMs,0)/rows.length,maxMs:Math.max(...rows.map(row=>row.wallMs)),meanChecksMs:rows.reduce((n,row)=>n+row.memoryChecks.reduce((n,check)=>n+check.elapsedMs,0),0)/rows.length,peakJobMiB:Math.max(...runs.map(run=>run.resource.peakJobMiB))});
}
assert.equal(new Set(Object.values(probes).map(run=>run.environmentKey)).size,1);assert.equal(new Set(Object.values(probes).flatMap(run=>run.rows.map(row=>row.normalizedTextSha256))).size,1);
for(const name of ['four-inputs-job','four-burst-job','four-retry-job','stale-preview-job','project-preparation-job','io-worker-job','synctex-stream-job','warmup-preflight-job','warmup-deadline-job','io-pipe-job','publication-io-job','preview-stage-job','memory-guard-job','test-build','test-service','test-watch'])checks[name]=job(name);
fs.writeFileSync(output,JSON.stringify({date:'2026-12-09',baseline:'60eaa4b',officialEngineUnmodified:true,helixDefault:'latexmk',source:['bounded-runner.cs','memory-guard-test.cjs'].map(name=>({name:'scripts/'+name,sha256:crypto.createHash('sha256').update(fs.readFileSync(path.join(__dirname,name))).digest('hex')})),bounds:{memoryMiB:512,samplerTimeoutMs:1500,probeJobMiB:3072,reserveMiB:4096},summary,probes,checks,notes:[
 'Four fresh operation-boundary samples remain in every measured preview. Only memory-stream uses native per-process working-set queries; one-shot memory and bounded Job enforcement/monitoring are unchanged. Each query opens a new limited-query handle and closes it in finally. Sampler own working set is still included.',
 'Two serial rounds, before/after then after/before, five previews per process. Exact baseline scripts and runner are preserved separately. Existing fixed environment, incrementing equal-length markers, PDF extraction and normalized text equality checks are reused.',
 'The small article uses permissive benefit thresholds only to retain resident engines (paybackEdits=10000,minSavingMs/Ratio=0,poorSamples=100); default memory and five-second budget remain. This is not a default-route or long-thesis speedup.',
 'Full host regression passes. Added checks cover invalid/unopenable PIDs, recovery, a touched 64 MiB increase and agreement with Node RSS; existing tests cover over-budget rejection after real engine operations, sampler failure, cancellation/close, PID validation, and EPIPE.',
 'Ten observations per version do not support p95/p99 or worst-case guarantees; desktop load and OS caches are not isolated. Job commit peaks include preparation, engine, sampler and PDF verification. No change to native engine allocation behavior.'
 ]},null,2)+'\n');console.log('PASS native memory evidence: 20 previews, 4 A/B Jobs, 16 regression Jobs');
