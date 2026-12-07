// Compare cached publication only. Default refuses a rebuild; explicit refresh
// prepares today's environment before measurement and records that work apart.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {performance}=require('node:perf_hooks');
const [configFile,beforeModule,outputFile,mode='final',preparation='existing']=process.argv.slice(2);
assert.ok(['final','preview'].includes(mode));
assert.ok(['existing','refresh'].includes(preparation));
if(process.env.TEXYON_BOUNDED_JOB!=='1')throw Error('Use bounded runner');
const config={...JSON.parse(fs.readFileSync(configFile)),unifiedOutput:true};
const runtime=path.resolve(__dirname,'../.runtime');
for(const file of [config.root,config.output,outputFile]){const rel=path.relative(runtime,path.resolve(file));if(!rel||rel.startsWith('..')||path.isAbsolute(rel))throw Error('Only disposable runtime inputs/outputs');}
const Before=require(path.resolve(beforeModule)).SmartBuild,After=require('./smart-build.cjs').SmartBuild;
const builders={before:new Before(config),after:new After(config)},result={mode,rows:[]};
(async()=>{try{
 if(preparation==='refresh'){
  const prepared=await builders.before.build('final');result.preparation={status:prepared.status,runs:prepared.runs,elapsedMs:prepared.elapsedMs};
  for(const b of Object.values(builders))b.cache=JSON.parse(fs.readFileSync(b.cacheFile));
 }
 for(const b of Object.values(builders))assert.ok(b.validCache(b.snapshot()),'Requires a valid native cache; refuses a rebuild');
 for(const b of Object.values(builders))assert.equal((await b.build(mode)).status,'skipped');
 for(let round=1;round<=5;round++)for(const name of round%2?['before','after']:['after','before']){
  const b=builders[name],read=fs.readFileSync,crypto=require('node:crypto'),createHash=crypto.createHash;
  const io={reads:0,bytes:0,hashes:0,sourceReads:0},prefix=path.resolve(config.root).toLowerCase()+path.sep;
  fs.readFileSync=function(file,...args){const bytes=read.call(this,file,...args);io.reads++;io.bytes+=Buffer.isBuffer(bytes)?bytes.length:Buffer.byteLength(bytes);if(typeof file==='string'&&path.resolve(file).toLowerCase().startsWith(prefix))io.sourceReads++;return bytes;};
  crypto.createHash=function(...args){io.hashes++;return createHash.apply(this,args);};
  const cpu=process.cpuUsage(),start=performance.now();let r,elapsedMs,usage;
  try{r=await b.build(mode);elapsedMs=performance.now()-start;usage=process.cpuUsage(cpu);}finally{fs.readFileSync=read;crypto.createHash=createHash;}
  assert.equal(r.status,'skipped');assert.equal(b.engine,null);
  if(name==='after'){assert.equal(r.publication.mapping,'reused');assert.equal(r.publication.pdf,'reused');assert.equal(r.publication.synctex,'reused');}
  result.rows.push({round,implementation:name,elapsedMs,cpuMs:(usage.user+usage.system)/1000,io,publication:r.publication});
 }
 result.completed=true;fs.writeFileSync(outputFile,JSON.stringify(result,null,2));
 console.log(JSON.stringify(result));
}finally{for(const b of Object.values(builders))await b.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
