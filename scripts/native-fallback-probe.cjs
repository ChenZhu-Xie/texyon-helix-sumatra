// Alternate host versions on the same disposable native workspace. Keep TeX
// work, host overhead, I/O and paired output checks separate.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {execFileSync}=require('node:child_process'),{performance}=require('node:perf_hooks');
if(process.env.TEXYON_BOUNDED_JOB!=='1')throw Error('Use bounded runner');
const [configFile,beforeModule,outputFile,roundsText='2']=process.argv.slice(2),rounds=Number(roundsText);
assert.ok(Number.isInteger(rounds)&&rounds>=1&&rounds<=5);
const config={...JSON.parse(fs.readFileSync(configFile)),unifiedOutput:true},runtime=path.resolve(__dirname,'../.runtime');
for(const file of [config.root,config.output,outputFile]){const rel=path.relative(runtime,path.resolve(file));if(!rel||rel.startsWith('..')||path.isAbsolute(rel))throw Error('Use .runtime only');}
const main=path.join(config.root,config.primary),original=fs.readFileSync(main,'utf8');assert.ok(/BENCHEND[AB]{4}/.test(original));
const Before=require(path.resolve(beforeModule)).SmartBuild,After=require('./smart-build.cjs').SmartBuild;
const b=new Before(config),a=new After(config),builders={before:b,after:a},result={rows:[],rounds,beforeSha256:crypto.createHash('sha256').update(fs.readFileSync(beforeModule)).digest('hex'),note:'Same workspace and original bbl; real one-marker edits; host versions alternate ABBA. Timings instrument readFileSync/createHash for both versions; extraction and output checks excluded. Not a complete three-mode rerun.'};
const hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const verify=()=>{const text=execFileSync('pdftotext',['-layout',config.output,'-'],{encoding:'utf8',windowsHide:true,maxBuffer:32*1024*1024,stdio:['ignore','pipe','ignore']});assert.ok(text.includes(fs.readFileSync(main,'utf8').match(/BENCHEND[AB]{4}/)[0]));return {textSha256:hash(text),pages:(text.match(/\f/g)||[]).length};};
(async()=>{try{
 await b.build('final'); // Match today's environment before timed comparisons.
 for(let round=1;round<=rounds;round++)for(const version of round%2?['before','after']:['after','before']){
  fs.writeFileSync(main,original.replace(/BENCHEND[AB]{4}/,round%2?'BENCHENDBBBB':'BENCHENDAAAA'));
  // Both versions must run the same marker edit from the opposite baseline.
  const baseline=fs.readFileSync(main,'utf8').replace(/BENCHEND[AB]{4}/,round%2?'BENCHENDAAAA':'BENCHENDBBBB');
  fs.writeFileSync(main,baseline);const setup=new Before(config);try{await setup.build('final');}finally{await setup.close();}
  fs.writeFileSync(main,original.replace(/BENCHEND[AB]{4}/,round%2?'BENCHENDBBBB':'BENCHENDAAAA'));
  // Reload the current native cache after the other host advanced it.
  const builder=builders[version];builder.cache=JSON.parse(fs.readFileSync(builder.cacheFile));
  const read=fs.readFileSync,createHash=crypto.createHash,io={reads:0,bytes:0,hashes:0};
  fs.readFileSync=function(file,...args){const bytes=read.call(this,file,...args);io.reads++;io.bytes+=Buffer.isBuffer(bytes)?bytes.length:Buffer.byteLength(bytes);return bytes;};
  crypto.createHash=function(...args){io.hashes++;return createHash.apply(this,args);};
  const cpu=process.cpuUsage(),start=performance.now();let response,totalMs,usage;
  try{response=await builder.build('preview');totalMs=performance.now()-start;usage=process.cpuUsage(cpu);}finally{fs.readFileSync=read;crypto.createHash=createHash;}
  assert.equal(response.status,'built');assert.match(response.backend,/latexmk/);assert.ok(response.timings.latexmkMs>0);assert.equal(builder.engine,null);
  const row={round,version,totalMs,latexmkMs:response.timings.latexmkMs,hostMs:totalMs-response.timings.latexmkMs,nodeCpuMs:(usage.user+usage.system)/1000,io,runs:response.runs,...verify()};
  result.rows.push(row);fs.writeFileSync(outputFile,JSON.stringify(result,null,2));console.log(JSON.stringify(row));
 }
 for(let round=1;round<=rounds;round++){const pair=result.rows.filter(x=>x.round===round);assert.equal(pair[0].textSha256,pair[1].textSha256);assert.equal(pair[0].pages,pair[1].pages);assert.deepEqual(pair[0].runs,pair[1].runs);}
 result.completed=true;
}finally{fs.writeFileSync(main,original);await a.close();await b.close();fs.writeFileSync(outputFile,JSON.stringify(result,null,2));}})().catch(e=>{console.error(e);process.exitCode=1;});
