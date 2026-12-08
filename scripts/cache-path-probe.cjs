const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {performance}=require('node:perf_hooks'),{execFileSync}=require('node:child_process');
if(process.env.TEXYON_BOUNDED_JOB!=='1')throw Error('Use bounded runner');
const [action,configFile,moduleFile,output,environmentFile]=process.argv.slice(2),runtime=path.resolve(__dirname,'../.runtime');
const config=JSON.parse(fs.readFileSync(configFile));
for(const file of [config.root,config.output,output]){const rel=path.relative(runtime,path.resolve(file));if(!rel||rel.startsWith('..')||path.isAbsolute(rel))throw Error('Use .runtime');}
const environment=JSON.parse(fs.readFileSync(environmentFile));for(const name of ['PATH','FONTCONFIG_FILE','TEXINPUTS','BIBINPUTS']){if(environment[name]===undefined)delete process.env[name];else process.env[name]=environment[name];}
const hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex'),{SmartBuild}=require(path.resolve(moduleFile)),b=new SmartBuild(config),rows=[];
const original=b.snapshotAsync;let phases=[];
b.snapshotAsync=async function(...args){const result=await original.apply(this,args);phases.push({requestedContents:args[0]?.contents,hasFiles:!!result.files,key:result.key,inputCount:Object.keys(result.manifest).length,dependencyCount:(this.cache.dependencies||[]).length,io:result.io});return result;};
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
(async()=>{try{
 if(action==='prepare'){const result=await b.build('final');rows.push(result);}
 else for(let i=0;i<(action==='edits'?3:6);i++){
  if(action==='edits'){
   const main=path.join(b.root,b.primary),source=fs.readFileSync(main,'utf8');assert.match(source,/CacheBody[AB]{4}/);
   fs.writeFileSync(main,source.replace(/CacheBody[AB]{4}/,source.includes('CacheBodyAAAA')?'CacheBodyBBBB':'CacheBodyAAAA'));
  }else assert.equal(action,'cached');
  const expected=action==='cached'?hash(fs.readFileSync(b.output)):undefined;
  let next=performance.now()+2,maxDelayMs=0;const timer=setInterval(()=>{const t=performance.now();maxDelayMs=Math.max(maxDelayMs,t-next);next=t+2;},2);
  await wait(20);phases=[];const cpu=process.cpuUsage(),start=performance.now();let result,wallMs,usage;
  try{result=await b.build('final');wallMs=performance.now()-start;usage=process.cpuUsage(cpu);}finally{await wait(20);clearInterval(timer);}
  assert.equal(result.synctex,true);assert.equal(result.status,action==='edits'?'built':'skipped');
  if(expected)assert.equal(hash(fs.readFileSync(b.output)),expected);
  const text=execFileSync('pdftotext',['-layout',b.output,'-'],{encoding:'utf8',windowsHide:true,maxBuffer:32*1024*1024});
  if(action==='edits')assert.ok(text.includes(fs.readFileSync(path.join(b.root,b.primary),'utf8').match(/CacheBody[AB]{4}/)[0]));
  rows.push({label:i?'warm':'cold',wallMs,cpuMs:(usage.user+usage.system)/1000,maxDelayMs,status:result.status,timings:result.timings,phases,normalizedTextSha256:hash(text.replaceAll(/CacheBody[AB]{4}/g,'CacheBodyXXXX'))});
 }
 await b.close();fs.writeFileSync(output,JSON.stringify({action,module:moduleFile,environmentKey:hash(JSON.stringify(environment)),rows,completed:true},null,2));console.log('PASS '+action+' '+output);
}finally{await b.close();}})().catch(error=>{console.error(error);process.exitCode=1;});
