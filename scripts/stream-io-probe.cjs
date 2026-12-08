const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {performance}=require('node:perf_hooks');
if(process.env.TEXYON_BOUNDED_JOB!=='1')throw Error('Use bounded runner');
const [kind,configFile,moduleFile,output,environmentFile]=process.argv.slice(2),runtime=path.resolve(__dirname,'../.runtime');
const config=JSON.parse(fs.readFileSync(configFile));
for(const file of [config.root,config.output,output]){const rel=path.relative(runtime,path.resolve(file));if(!rel||rel.startsWith('..')||path.isAbsolute(rel))throw Error('Use disposable .runtime paths');}
if(environmentFile){const environment=JSON.parse(fs.readFileSync(environmentFile));for(const name of ['PATH','FONTCONFIG_FILE','TEXINPUTS','BIBINPUTS']){if(environment[name]===undefined)delete process.env[name];else process.env[name]=environment[name];}}
const {SmartBuild}=require(path.resolve(moduleFile)),b=new SmartBuild(config),rows=[];
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function measured(label,op){
 let next=performance.now()+2,maxDelayMs=0;
 const timer=setInterval(()=>{const now=performance.now();maxDelayMs=Math.max(maxDelayMs,now-next);next=now+2;},2);
 await wait(20);const cpu=process.cpuUsage(),start=performance.now();let value;
 try{value=await op();}finally{const wallMs=performance.now()-start,usage=process.cpuUsage(cpu);await wait(20);clearInterval(timer);rows.push({label,wallMs,cpuMs:(usage.user+usage.system)/1000,maxDelayMs,rssMiB:process.memoryUsage().rss/1048576});}
 return value;
}
(async()=>{try{
 let reference;
 if(kind==='validation'){
  for(let i=0;i<6;i++){
   const snapshot=await measured(i?'warm':'cold',()=>b.snapshotAsync({contents:false}));
  const current=JSON.stringify({key:snapshot.key,contextKey:snapshot.contextKey,manifest:snapshot.manifest,bibliographyKey:snapshot.bibliographyKey,bibliography:snapshot.bibliography});
   if(reference)assert.equal(current,reference);else reference=current;
   rows.at(-1).io=snapshot.io;
  }
 }else if(kind==='stage'||kind==='stage-async'){
  const snapshot=await b.snapshotAsync();reference=JSON.stringify({key:snapshot.key,manifest:snapshot.manifest});
  const stage=()=>kind==='stage'?b.stageNativeInputs(snapshot):b.stageNativeInputsAsync(snapshot);
  await measured('first',stage);
  for(let i=0;i<5;i++)await measured('verify',stage);
  // Corruption of the staged workspace must still be repaired by content.
  const staged=path.join(b.nativeWork,b.primary);fs.writeFileSync(staged,'Damaged staged source');
  await measured('repair',stage);assert.deepEqual(fs.readFileSync(staged),snapshot.files[b.primary]);
 }else throw Error('Unknown probe kind');
 await b.close();assert.equal(b.ioTask.worker,null);
 const environmentKey=require('node:crypto').createHash('sha256').update(JSON.stringify(Object.fromEntries(['PATH','FONTCONFIG_FILE','TEXINPUTS','BIBINPUTS'].map(name=>[name,process.env[name]])))).digest('hex');
 fs.writeFileSync(output,JSON.stringify({kind,module:moduleFile,environmentKey,rows,reference:JSON.parse(reference),completed:true},null,2));
 console.log('PASS '+kind+' '+output);
}finally{await b.close();}})().catch(error=>{console.error(error);process.exitCode=1;});
