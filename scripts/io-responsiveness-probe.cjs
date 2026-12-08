const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {performance}=require('node:perf_hooks');
if(process.env.TEXYON_BOUNDED_JOB!=='1')throw Error('Use bounded runner');
const [configFile,beforeModule,output]=process.argv.slice(2),runtime=path.resolve(__dirname,'../.runtime');
const config={...JSON.parse(fs.readFileSync(configFile)),unifiedOutput:true};
for(const file of [config.root,config.output,output]){const rel=path.relative(runtime,path.resolve(file));if(!rel||rel.startsWith('..')||path.isAbsolute(rel))throw Error('Use .runtime');}
const Before=require(path.resolve(beforeModule)).SmartBuild,After=require('./smart-build.cjs').SmartBuild;
const before=new Before(config),after=new After(config),map=require('./synctex-map.cjs').mapSyncTeX;
const wait=ms=>new Promise(r=>setTimeout(r,ms)),hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const rows=[],result={baseline:'728a6b9',rows,note:'Single-builder snapshots and SyncTeX conversion on an existing disposable thesis. Alternating order, five samples each. 2 ms main-loop timer delay includes actual filesystem/CPU scheduling; wall time and lag measured separately. Cache/environment refresh and idle-worker wait outside timing; no viewer timings. Rejected warmup may write its profile but must not start an engine.'};
async function measured(version,kind,operation){
 let next=performance.now()+2,maxLagMs=0,ticks=0;
 const timer=setInterval(()=>{const now=performance.now();maxLagMs=Math.max(maxLagMs,now-next);next=now+2;ticks++;},2);
 await wait(10);const cpu=process.cpuUsage(),start=performance.now();let value;
 try{value=await operation();}finally{const elapsedMs=performance.now()-start,usage=process.cpuUsage(cpu);await wait(10);clearInterval(timer);rows.push({version,kind,elapsedMs,cpuMs:(usage.user+usage.system)/1000,maxLagMs,ticks,rssMiB:process.memoryUsage().rss/1048576});}
 return value;
}
(async()=>{try{
 const expected=before.snapshot(),raw=fs.readFileSync(before.nativeSync),inputs=Object.keys(expected.files),reference=hash(map(raw,before.nativeWork,before.root,expected.files));
 const cold=await measured('after','cold-snapshot',()=>after.snapshotAsync({contents:false}));assert.equal(cold.key,expected.key);
 for(const kind of ['snapshot','synctex'])for(let round=1;round<=5;round++)for(const version of round%2?['before','after']:['after','before']){
  if(kind==='snapshot'){
   const snapshot=await measured(version,kind,()=>version==='before'?before.snapshot():after.snapshotAsync({contents:false}));assert.equal(snapshot.key,expected.key);assert.deepEqual(snapshot.manifest,expected.manifest);
  }else{
   const bytes=await measured(version,kind,()=>version==='before'?map(raw,before.nativeWork,before.root,expected.files):after.mapSyncTeXAsync(raw,inputs));assert.equal(hash(bytes),reference);
  }
 }
 const refreshed=await before.build('final');result.preparation={status:refreshed.status,runs:refreshed.runs};
 after.cache=JSON.parse(fs.readFileSync(after.cacheFile));
 for(const b of [before,after]){b.cache.previewPolicy=undefined;b.performancePolicy.state.project={windowStart:Date.now(),spentMs:30000,attempts:6};}
 for(let round=1;round<=5;round++)for(const version of round%2?['before','after']:['after','before']){
  const b=version==='before'?before:after,r=await measured(version,'warmup-rejected',()=>b.warmup());assert.equal(r.reason,'preview-project-budget');assert.equal(b.engine,null);
 }
 await wait(2200);assert.equal(after.ioTask.worker,null,'Idle worker must exit');result.completed=true;
 console.log(JSON.stringify(rows));
}catch(error){result.error=error.stack;throw error;}
finally{await before.close();await after.close();fs.writeFileSync(output,JSON.stringify(result,null,2));}})().catch(e=>{console.error(e);process.exitCode=1;});
