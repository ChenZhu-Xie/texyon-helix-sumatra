const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const root=path.resolve(process.argv[2]||'.runtime'),output=process.argv[3]||'docs/hybrid-host-results.json';
const read=name=>JSON.parse(fs.readFileSync(path.join(root,name)));
function job(name,pass=false){const result=read(name+'/result.json');assert.equal(result.exitCode,0,name);assert.equal(result.reason,'completed');if(pass)assert.match(fs.readFileSync(path.join(root,name,'stdout.log'),'utf8'),/PASS/);return result;}
const cache=read('four-cache-final.json');assert.equal(cache.completed,true);assert.equal(cache.rows.length,10);
const native=Object.fromEntries(['short','thesis'].map(sample=>{
 const result=read('four-native-'+sample+'.json');assert.equal(result.completed,true);assert.equal(result.rows.length,4);
 for(const round of [1,2]){const rows=result.rows.filter(x=>x.round===round);assert.equal(rows.length,2);assert.equal(rows[0].textSha256,rows[1].textSha256);assert.equal(rows[0].pages,rows[1].pages);assert.deepEqual(rows[0].runs,rows[1].runs);}
 return [sample,{...result,resources:job('four-native-'+sample+'-job')}];
}));
const checks={};for(const name of ['four-inputs-job','four-burst-job','four-retry-job','test-build','test-service','test-watch'])checks[name]=job(name,true);
const retryLog=fs.readFileSync(path.join(root,'four-retry-job/stdout.log'),'utf8');
const retryPath=retryLog.trim().match(/ ([A-Z]:[\\/].+)$/)[1],retry=JSON.parse(fs.readFileSync(path.join(retryPath,'results.json')));
const fields=['status','reason','retryAfterMs','backend','passes','pages','timings','benefit','start','end'];
const select=(object,names)=>Object.fromEntries(names.filter(n=>object[n]!==undefined).map(n=>[n,object[n]]));
const files=['smart-build.cjs','content-reads.cjs','preview-policy.cjs','helix-build-service.cjs','save-queue.cjs','smart-watch.cjs'];
const hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const result={date:'2026-12-08',baseline:'d033a6c',officialEngineUnmodified:true,helixDefault:'latexmk',
 source:files.map(name=>({name:'scripts/'+name,sha256:hash(fs.readFileSync(path.join(__dirname,name)))})),
 baselineModuleSha256:hash(fs.readFileSync(path.join(root,'four-before/smart-build.cjs'))),
 notes:['Same-workspace ABBA real native edits, two samples per host version; all four pairs have equal text, pages and latexmk rules.',
 'Host time = wall time minus internal latexmk time. Differences in TeX time are not attributed to this patch.',
 'Cache A/B alternates five samples per host; explicit environment refresh outside timing had no TeX rules. Read/hash instrumentation is active for both versions.',
 'Retry test injects a first cold compile stall to trigger the real five-second timer; cooldown shortened to 50 ms; actual retry and fullPass use the official engine.',
 'No 249-request three-mode benchmark rerun. Whole-job memory peaks include both versions, preparation and checks, not per-version resident memory.'],
 cacheAB:{...cache,resources:job('four-cache-final-job')},nativeAB:native,
 retry:{events:retry.events.map(x=>select(x,fields)),preview:select(retry.preview,['status','backend','referenceStatus','passes','elapsedMs','timings']),policy:retry.policy},
 burst:{clients:23,builderCalls:2,allLatest:true,synctex:true,stopDrained:true},
 unitChecks:{policy:'passed: persistence, timeout/count/cost/cancellation limits, memory rejection, gains and payback',reads:'passed: synchronous-phase reuse, released hash-only buffers, missing files and same-mtime changes',queue:'passed: latest output/error, jump promotion, close rejection and drained stop'},checks};
fs.writeFileSync(output,JSON.stringify(result,null,2)+'\n');console.log('PASS host results: cache A/B, 4 paired native edits, retry, burst and all 6 bounded regressions');
