const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const root=path.resolve(process.argv[2]||'.runtime'),output=process.argv[3]||'docs/hybrid-io-results.json';
const read=name=>JSON.parse(fs.readFileSync(path.join(root,name)));
const probe=read('io-responsive.json');assert.equal(probe.completed,true);assert.equal(probe.rows.length,31);
const checks={};for(const name of ['four-inputs-job','four-burst-job','four-retry-job','stale-preview-job','project-preparation-job','io-worker-job','warmup-preflight-job','io-pipe-job','test-build','test-service','test-watch','io-responsive-job']){
 const result=read(name+'/result.json');assert.equal(result.exitCode,0,name);assert.equal(result.reason,'completed');assert.equal(result.reserveMiB,4096);assert.ok(result.peakJobMiB<result.memoryLimitMiB);
 if(name!=='io-responsive-job')assert.match(fs.readFileSync(path.join(root,name,'stdout.log'),'utf8'),/PASS/);
 checks[name]=result;
}
function detail(name){const log=fs.readFileSync(path.join(root,name,'stdout.log'),'utf8').trim();return JSON.parse(fs.readFileSync(path.join(log.match(/ ([A-Z]:[\\/].+)$/)[1],'results.json')));}
const gates=detail('warmup-preflight-job'),pipe=detail('io-pipe-job');assert.ok(pipe.acceptedWhileSnapshot);assert.ok(['after-snapshot','during-snapshot'].includes(pipe.obsoleteStage));
assert.ok(gates.rows.slice(0,3).every(x=>x.scans===0));assert.ok(gates.rows.some(x=>x.case==='changed-preamble-recovers'&&x.status==='warmup-ready'));assert.ok(gates.rows.some(x=>x.case==='cancel-during-snapshot'&&x.enginePreserved));
const summary=[];for(const kind of ['cold-snapshot','snapshot','synctex','warmup-rejected'])for(const version of ['before','after']){
 const rows=probe.rows.filter(x=>x.kind===kind&&x.version===version);if(!rows.length)continue;
 const mean=key=>rows.reduce((n,x)=>n+x[key],0)/rows.length;
 summary.push({kind,version,count:rows.length,meanMs:mean('elapsedMs'),meanCpuMs:mean('cpuMs'),maxTimerDelayMs:Math.max(...rows.map(x=>x.maxLagMs)),meanMaxTimerDelayMs:mean('maxLagMs')});
}
const files=['smart-build.cjs','io-worker.cjs','io-task.cjs','helix-build-service.cjs','smart-watch.cjs'];
const result={date:'2026-12-09',baseline:'728a6b9',officialEngineUnmodified:true,helixDefault:'latexmk',source:files.map(name=>({name:'scripts/'+name,sha256:crypto.createHash('sha256').update(fs.readFileSync(path.join(__dirname,name))).digest('hex')})),
 bounds:{activeIOTasksPerBuilder:1,workerOldGenerationMiB:128,workerIdleMs:2000,probeJobMiB:3072,reserveMiB:4096},summary,probe,gates,pipe,checks,
 notes:['Snapshot manifests/keys and mapped gzip bytes match the sync reference; no mtime-only content cache.',
 'Main-loop delay uses a 2 ms timer and includes Windows scheduling granularity. This is not a service SLA or TeX/reader acceleration measurement.',
 'Cold thread startup and warmed work are separate. Whole-job RSS/commit covers both versions and verification, not isolated per-version memory.',
 'Input bytes transfer only when needed; validation returns hashes. Hashing and mapping work still consume CPU; staging and final publication retain synchronous portions.',
 'Cheap configuration hints expire in 30 seconds; new foreground configuration invalidates them. Real preparation always validates content.',
 'No full three-mode benchmark rerun.']};
fs.writeFileSync(output,JSON.stringify(result,null,2)+'\n');console.log('PASS I/O evidence: 31 samples, zero-scan gates, actual pipe reception and 12 bounded jobs');
const reportFile=path.join(__dirname,'../docs/hybrid-host-improvements.md');
let report=fs.readFileSync(reportFile,'utf8');
for(const [kind,label] of [['snapshot','博论快照/哈希'],['synctex','博论 SyncTeX 重转换'],['warmup-rejected','已耗尽项目预算的预热']]){
 const before=summary.find(x=>x.kind===kind&&x.version==='before'),after=summary.find(x=>x.kind===kind&&x.version==='after');
 const row='| '+label+' | '+[before.meanMs,after.meanMs,before.maxTimerDelayMs,after.maxTimerDelayMs].map(x=>x.toFixed(2)+' ms').join(' | ')+' |';
 const old=report.split('\n').find(line=>line.startsWith('| '+label+' |'));assert.ok(old,'Report row '+label);report=report.replace(old,row);
}
fs.writeFileSync(reportFile,report);
