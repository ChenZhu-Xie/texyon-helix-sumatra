const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict'),cp=require('node:child_process');
const {performance}=require('node:perf_hooks');
if(process.env.TEXYON_BOUNDED_JOB!=='1')throw Error('Use bounded runner');
const [action,configFile,moduleFile,output,environmentFile]=process.argv.slice(2),runtime=path.resolve(__dirname,'../.runtime');
const config=JSON.parse(fs.readFileSync(configFile));
for(const file of [config.root,config.output,output]){const rel=path.relative(runtime,path.resolve(file));if(!rel||rel.startsWith('..')||path.isAbsolute(rel))throw Error('Use disposable .runtime paths');}
const environment=JSON.parse(fs.readFileSync(environmentFile));for(const name of ['PATH','FONTCONFIG_FILE','TEXINPUTS','BIBINPUTS']){if(environment[name]===undefined)delete process.env[name];else process.env[name]=environment[name];}
let memoryQueries=0;const exec=cp.execFile;cp.execFile=function(exe,args,...rest){if(String(exe).endsWith('bounded-runner.exe')&&args[0]==='memory')memoryQueries++;return exec.call(this,exe,args,...rest);};
const {SmartBuild}=require(path.resolve(moduleFile)),b=new SmartBuild(config),rows=[],hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
if(b.readEngineMemory){const sample=b.readEngineMemory;b.readEngineMemory=function(...args){memoryQueries++;return sample.apply(this,args);};}
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
(async()=>{try{
 const preparation=await b.build('final');let warm;
 if(action==='preview'){warm=await b.warmup();assert.equal(warm.status,'warmup-ready');assert.ok(b.engine);}
 else assert.equal(action,'cached');
 let reference;const main=path.join(b.root,b.primary);
 for(let i=0;i<5;i++){
  if(action==='preview'){const source=fs.readFileSync(main,'utf8'),token=source.match(/Probe(?:[AB]{4}|\d{4})/);assert.ok(token);const next=(Number(token[0].slice(5))||0)+1;fs.writeFileSync(main,source.replace(token[0],'Probe'+String(next).padStart(4,'0')));}
  let next=performance.now()+2,maxDelayMs=0;const timer=setInterval(()=>{const t=performance.now();maxDelayMs=Math.max(maxDelayMs,t-next);next=t+2;},2);
  await wait(20);const cpu=process.cpuUsage(),queries=memoryQueries,start=performance.now();let result,wallMs,usage;
  try{result=await b.build(action==='preview'?'preview':'final');wallMs=performance.now()-start;usage=process.cpuUsage(cpu);}finally{await wait(20);clearInterval(timer);}
  assert.equal(result.status,action==='preview'?'built':'skipped');if(action==='preview'){assert.equal(result.backend,'texyon');assert.equal(result.referenceStatus,'converged');}else assert.equal(result.synctex,true);
  const text=cp.execFileSync('pdftotext',['-layout',b.output,'-'],{encoding:'utf8',windowsHide:true,maxBuffer:32*1024*1024,stdio:['ignore','pipe','ignore']});
  if(action==='preview')assert.ok(text.includes(fs.readFileSync(main,'utf8').match(/Probe(?:[AB]{4}|\d{4})/)[0]));
  const normalizedTextSha256=hash(text.replaceAll(/Probe(?:[AB]{4}|\d{4})/g,'ProbeXXXX'));if(reference)assert.equal(normalizedTextSha256,reference);else reference=normalizedTextSha256;
  rows.push({wallMs,cpuMs:(usage.user+usage.system)/1000,maxDelayMs,memoryQueries:memoryQueries-queries,memoryChecks:result.timings?.memoryChecks,publicationIO:action==='cached'?structuredClone(b.lastPublicationIO):undefined,normalizedTextSha256});
 }
 await b.close();fs.writeFileSync(output,JSON.stringify({action,module:moduleFile,environmentKey:hash(JSON.stringify(environment)),preparation:{status:preparation.status},warm:warm?{status:warm.status,timings:warm.timings}:undefined,rows,completed:true},null,2));console.log('PASS '+action+' '+output);
}finally{await b.close();cp.execFile=exec;}})().catch(error=>{console.error(error);process.exitCode=1;});
