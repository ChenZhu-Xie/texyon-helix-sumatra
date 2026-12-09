const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const root=path.resolve(process.argv[2]||'.runtime'),output=process.argv[3]||'docs/hybrid-artifact-io-results.json';
const read=file=>JSON.parse(fs.readFileSync(path.join(root,file))),probes={},checks={},summary=[];
function job(name){const r=read(name+'/result.json');assert.equal(r.exitCode,0,name);assert.equal(r.reason,'completed');assert.equal(r.reserveMiB,4096);assert.ok(r.peakJobMiB<r.memoryLimitMiB);assert.match(fs.readFileSync(path.join(root,name,'stdout.log'),'utf8'),/PASS/);return r;}
const cases=['snapshot-assets','stage-assets','thesis-reused','thesis-written','large-reused','large-written','cache-thesis'];
for(const name of cases)for(const version of ['before','after']){
 const key=name+'-'+version,p=read('artifact-'+key+'.json');assert.equal(p.completed,true);assert.equal(p.rows.length,6);const resource=job('artifact-'+key+'-job');probes[key]={...p,resource};
 const rows=p.rows.slice(1);summary.push({name,version,count:rows.length,firstMs:p.rows[0].wallMs,meanMs:rows.reduce((n,x)=>n+x.wallMs,0)/rows.length,meanCpuMs:rows.reduce((n,x)=>n+x.cpuMs,0)/rows.length,maxTimerDelayMs:Math.max(...rows.map(x=>x.maxDelayMs)),peakJobMiB:resource.peakJobMiB,sampledPeakRSSMiB:resource.sampledPeakWorkingSetMiB});
}
for(const name of cases)assert.deepEqual(probes[name+'-before'].reference,probes[name+'-after'].reference);
assert.equal(new Set(Object.values(probes).map(x=>x.environmentKey)).size,1);
assert.ok(probes['snapshot-assets-after'].rows.every(x=>x.io.copiedTransferBytes===0));
for(const name of cases.filter(x=>x.includes('reused')||x.includes('written')))assert.ok(probes[name+'-after'].rows.every(x=>x.io.final.maxReadBufferBytes<=256*1024));
for(const name of ['four-inputs-job','four-burst-job','four-retry-job','stale-preview-job','project-preparation-job','io-worker-job','warmup-preflight-job','warmup-deadline-job','io-pipe-job','publication-io-job','preview-stage-job','test-build','test-service','test-watch'])checks[name]=job(name);
function detail(name){const log=fs.readFileSync(path.join(root,name,'stdout.log'),'utf8').trim();return JSON.parse(fs.readFileSync(path.join(log.match(/ ([A-Z]:[\\/].+)$/)[1],'results.json')));}
const publication=detail('publication-io-job'),staging=detail('preview-stage-job');for(const name of ['source-changed','native-changed','staged-pdf-changed','staged-synctex-changed','mapped-cache-changed','invalid-pdf'])assert.ok(publication.rows.some(x=>x.case===name&&x.preserved));assert.ok(staging.enginePreserved&&staging.partialStagingRepaired);
assert.ok(publication.rows.some(x=>x.case==='hinted-same-mtime-pdf-repair'&&x.repaired));assert.ok(publication.rows.some(x=>x.case==='hint-repair-rechecks-sources'&&x.preserved));
const names=['smart-build.cjs','io-worker.cjs','file-digests.cjs'];
fs.writeFileSync(output,JSON.stringify({date:'2026-12-09',baseline:'0694991',officialEngineUnmodified:true,helixDefault:'latexmk',source:names.map(name=>({name:'scripts/'+name,sha256:crypto.createHash('sha256').update(fs.readFileSync(path.join(__dirname,name))).digest('hex')})),bounds:{ioTasksPerBuilder:1,fileOperationsPerBuilder:1,hashChunkKiB:256,workerOldGenerationMiB:128,workerIdleMs:2000,probeJobMiB:3072,reserveMiB:4096},summary,probes,publication,staging,checks,
 notes:['84 samples, six per process (one first timed sample and five more). Publication and cached-request probes are primed outside timing; the first sample is not a cold-start guarantee. Old/new modules execute in separate serial processes with a frozen environment; desktop load and OS caches are not isolated.',
 'Publication uses the existing real thesis PDF/SyncTeX, plus a 64 MiB opaque file with a PDF header. The latter is a memory/IO fixture, not a valid rendered document or reader/TeX benchmark. Each published byte digest matches its native reference.',
 'Publication-written forces a PDF replacement, while an unchanged SyncTeX can be reused. Publication-reused verifies outputs without rewriting them. Mapping/source validation remain included.',
 'Preview-stage compares the copied 0694991:start file-copy algorithm to stagePreviewInputs, excluding engine open/compile and input snapshot timing. Whole Job memory includes snapshot creation and verification, so staging memory is not isolated.',
 'Exact independent transferable input buffers move without copying; pooled, shared or partial buffers retain a safe copy fallback. This does not reduce source bytes required by the compiler or engine checkpoints.',
 'Final synchronous content hashes and atomic renames remain. Smaller buffers and asynchronous preparation do not eliminate event-loop blocking or guarantee lower total time. PDF/SyncTeX renames remain two individual filesystem operations, not a two-file transaction.',
 'Prior successful publication hashes and file sizes only guide staging. Reused targets still get final content hashes; same-sized corruption triggers a bounded repair followed by fresh input and output validation.',
 'New staging tracks physical workspace content separately from accepted engine state, so a partially staged cancelled request can be repaired even if the latest source reverts.',
 'No full three-mode or end-to-end compile matrix rerun.']},null,2)+'\n');
console.log('PASS artifact I/O evidence: 84 samples, equal outputs, safe cancellation, 14 probe Jobs and 14 regression Jobs');
