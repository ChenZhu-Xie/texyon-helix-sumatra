const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {performance}=require('node:perf_hooks');
if(process.env.TEXYON_BOUNDED_JOB!=='1')throw Error('Use bounded runner');
const [action,fixtureFile,moduleFile,output]=process.argv.slice(2),runtime=path.resolve(__dirname,'../.runtime');
const fixture=JSON.parse(fs.readFileSync(fixtureFile));
for(const file of [output,fixtureFile,...(action==='map'?[fixture.nativeSync]:[fixture.root,fixture.output])]){
 const relative=path.relative(runtime,path.resolve(file));if(!relative||relative.startsWith('..')||path.isAbsolute(relative))throw Error('Use disposable .runtime fixtures');
}
const {SmartBuild}=require(path.resolve(moduleFile)),rows=[],hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');let inputKey;
(async()=>{
 const b=action==='map'?Object.assign(Object.create(SmartBuild.prototype),{nativeWork:fixture.work,root:fixture.root}):new SmartBuild(fixture);
 try{
  if(action==='map'){
   const bytes=fs.readFileSync(fixture.nativeSync);inputKey=hash(bytes);
   for(let i=0;i<4;i++){
    global.gc?.();const cpu=process.cpuUsage(),start=performance.now(),mapped=await b.mapSyncTeXAsync(bytes,fixture.inputs),wallMs=performance.now()-start,usage=process.cpuUsage(cpu);
    rows.push({wallMs,cpuMs:(usage.user+usage.system)/1000,bytes:mapped.length,sha256:hash(mapped)});
   }
   assert.equal(new Set(rows.map(row=>row.sha256)).size,1);
  }else if(action==='preview-cache'){
   // Opaque PDF-header fixture isolates the cache path; it is not rendering.
   const snapshot=await b.snapshotAsync({contents:false});b.previewKey=snapshot.key;b.previewOutput=b.output;b.previewHash=new(require('./content-reads.cjs').ContentReads)({streaming:true}).digest(b.output);inputKey=hash(snapshot.key+b.previewHash);
   for(let i=0;i<6;i++){
    global.gc?.();const cpu=process.cpuUsage(),start=performance.now(),result=await b.build('preview'),wallMs=performance.now()-start,usage=process.cpuUsage(cpu);
    assert.equal(result.status,'skipped');rows.push({wallMs,cpuMs:(usage.user+usage.system)/1000});
   }
  }else throw Error('Unknown action');
 }finally{await b.ioTask?.close();if(action!=='map')await b.close();}
 fs.writeFileSync(output,JSON.stringify({action,module:moduleFile,inputKey,rows,completed:true},null,2));console.log('PASS '+action+' '+output);
})().catch(error=>{console.error(error);process.exitCode=1;});
