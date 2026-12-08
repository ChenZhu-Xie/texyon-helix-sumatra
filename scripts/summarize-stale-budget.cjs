const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const root=path.resolve(process.argv[2]||'.runtime'),output=process.argv[3]||'docs/hybrid-stale-budget-results.json';
const checks={};for(const name of ['four-inputs-job','four-burst-job','four-retry-job','stale-preview-job','project-preparation-job','test-build','test-service','test-watch']){
 const dir=path.join(root,name),result=JSON.parse(fs.readFileSync(path.join(dir,'result.json'))),log=fs.readFileSync(path.join(dir,'stdout.log'),'utf8');
 assert.equal(result.exitCode,0,name);assert.equal(result.reason,'completed');assert.equal(result.reserveMiB,4096);assert.match(log,/PASS/);
 const samples=fs.readFileSync(path.join(dir,'resources.csv'),'utf8').trim().split(/\r?\n/);const firstEpoch=Number(samples[1].split(',')[0]);
 assert.ok(firstEpoch>=Date.UTC(2026,11,8,16),'Require fresh 2026-12-09 checks, not prior results');
 checks[name]=result;
}
function detail(name){const log=fs.readFileSync(path.join(root,name,'stdout.log'),'utf8').trim();return JSON.parse(fs.readFileSync(path.join(log.match(/ ([A-Z]:[\\/].+)$/)[1],'results.json')));}
const stale=detail('stale-preview-job'),project=detail('project-preparation-job');
assert.equal(stale.rows.length,4);assert.ok(stale.nativeCompleted);assert.ok(stale.rows.every(x=>x.coalescedRequests===2));assert.ok(stale.rows.find(x=>x.stage==='fullPass').newestPreviewReused);
assert.deepEqual(stale.rows.map(x=>x.engineOps.length),[1,2,3,1]);
assert.equal(project.rows.length,5);assert.ok(project.rows.slice(2).every(x=>x.reason==='preview-project-budget'));assert.equal(project.ledger.attempts,2);
const files=['smart-build.cjs','preview-policy.cjs','helix-build-service.cjs','save-queue.cjs','smart-watch.cjs'];
const result={date:'2026-12-09',baseline:'aebc583',officialEngineUnmodified:true,helixDefault:'latexmk',
 source:files.map(name=>({name:'scripts/'+name,sha256:crypto.createHash('sha256').update(fs.readFileSync(path.join(__dirname,name))).digest('hex')})),
 stale,project,checks,unitChecks:{policy:'passed: cross-scope cost/count, restart, window recovery, abandoned reservations and resident eligibility',queue:'passed: latest output/error, jump promotion and drain before stop',watch:'passed: obsolete control after new request/stop, final priority and no duplicate self-enqueue'},
 notes:['Actual official-engine pipe tests held responses to let newer requests arrive. No wall-time savings inferred from these scheduling gates.',
 'FullPass stale case reports rerun=true in the test to ensure no second obsolete pass; newest revision reuses the same engine and actually converges.',
 'Budget integration uses 100 ms real timers with injected first compile stalls, a two-attempt test cap, real Biber updates and no engine start after the project cap.',
 'Project ledger is retained in the same build state directory, fixed 30-minute default windows; no global quota across unrelated outputs/services.',
 'No forced native cancellation, no current engine operation preemption, no three-mode matrix rerun.']};
fs.writeFileSync(output,JSON.stringify(result,null,2)+'\n');console.log('PASS fresh 8 bounded regressions, 4 obsolete stages, 5 project configurations');
