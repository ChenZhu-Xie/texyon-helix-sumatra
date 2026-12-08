const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {performance}=require('node:perf_hooks'),{ContentReads}=require('./content-reads.cjs');
if(process.env.TEXYON_BOUNDED_JOB!=='1')throw Error('Use bounded runner');
const [action,configFile,moduleFile,output,environmentFile]=process.argv.slice(2),runtime=path.resolve(__dirname,'../.runtime');
const config=JSON.parse(fs.readFileSync(configFile));
for(const file of [config.root,config.output,output]){const rel=path.relative(runtime,path.resolve(file));if(!rel||rel.startsWith('..')||path.isAbsolute(rel))throw Error('Use .runtime');}
const environment=JSON.parse(fs.readFileSync(environmentFile));for(const name of ['PATH','FONTCONFIG_FILE','TEXINPUTS','BIBINPUTS']){if(environment[name]===undefined)delete process.env[name];else process.env[name]=environment[name];}
const hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex'),{SmartBuild}=require(path.resolve(moduleFile)),b=new SmartBuild(config),rows=[];
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function measured(operation){
 let next=performance.now()+2,maxDelayMs=0;const timer=setInterval(()=>{const t=performance.now();maxDelayMs=Math.max(maxDelayMs,t-next);next=t+2;},2);
 await wait(20);const cpu=process.cpuUsage(),start=performance.now();let result;
 try{result=await operation();}finally{const wallMs=performance.now()-start,usage=process.cpuUsage(cpu);await wait(20);clearInterval(timer);rows.push({label:rows.length?'warm':'first',wallMs,cpuMs:(usage.user+usage.system)/1000,maxDelayMs});}
 return result;
}
(async()=>{try{
 let reference;
 if(action==='snapshot'){
  for(let i=0;i<6;i++){
   const snapshot=await measured(()=>b.snapshotAsync());
   for(const [name,bytes] of Object.entries(snapshot.files))assert.equal(hash(bytes),snapshot.manifest[name]);
   const current=JSON.stringify({key:snapshot.key,manifest:snapshot.manifest});if(reference)assert.equal(current,reference);else reference=current;
   rows.at(-1).io=snapshot.io;
  }
 }else if(action==='preview-stage'){
  const s=await b.snapshotAsync();reference=JSON.stringify({key:s.key,manifest:s.manifest});b.work=path.join(b.state,'probe-preview');fs.mkdirSync(b.work,{recursive:true});fs.mkdirSync(b.nativeWork,{recursive:true});
  // Baseline stage algorithm copied from 0694991:start; engine open/compile and
  // snapshot creation are deliberately outside this staging-only comparison.
  const stage=()=>{
   if(b.stagePreviewInputs)return b.stagePreviewInputs(s);
   for(const [name,bytes] of Object.entries(s.files)){const dest=path.join(b.work,name);fs.mkdirSync(path.dirname(dest),{recursive:true});fs.writeFileSync(dest,bytes);}
   if(s.bibliography&&!b.config.pureTeXyoN)for(const name of fs.readdirSync(b.nativeWork).filter(n=>n.endsWith('.bbl')))fs.copyFileSync(path.join(b.nativeWork,name),path.join(b.work,name));
  };
  for(let i=0;i<6;i++){
   await measured(stage);const reads=new ContentReads({streaming:true});for(const [name,digest] of Object.entries(s.manifest))assert.equal(reads.digest(path.join(b.work,name)),digest);
  }
 }else if(action==='cached-request'){
  await b.build('final');const expected=new ContentReads({streaming:true}).digest(b.output);reference=JSON.stringify({key:b.cache.key,pdfHash:expected});
  for(let i=0;i<6;i++){
   const result=await measured(()=>b.build('final'));assert.equal(result.status,'skipped');assert.equal(result.synctex,true);assert.equal(new ContentReads({streaming:true}).digest(b.output),expected);
   rows.at(-1).publication={...b.lastPublication};if(b.lastPublicationIO)rows.at(-1).io=structuredClone(b.lastPublicationIO);
  }
 }else if(['publication-reused','publication-written'].includes(action)){
  const s=await b.snapshotAsync({contents:false}),reads=new ContentReads({streaming:true}),pdfHash=reads.digest(b.nativePdf);assert.ok(pdfHash,'Requires staged native artifacts');
  await b.publishNativeAsync(s);const syncOutput=b.output.replace(/\.pdf$/i,'.synctex.gz'),syncHash=new ContentReads({streaming:true}).digest(syncOutput);
  reference=JSON.stringify({key:s.key,pdfHash,syncHash,pdfBytes:fs.statSync(b.nativePdf).size});
  for(let i=0;i<6;i++){
   if(action==='publication-written')fs.writeFileSync(b.output,'%PDF-previous disposable output\n');
   await measured(()=>b.publishNativeAsync(s));const verify=new ContentReads({streaming:true});assert.equal(verify.digest(b.output),pdfHash);assert.equal(verify.digest(syncOutput),syncHash);
   rows.at(-1).publication={...b.lastPublication};if(b.lastPublicationIO)rows.at(-1).io=structuredClone(b.lastPublicationIO);
  }
 }else throw Error('Unknown action');
 await b.close();fs.writeFileSync(output,JSON.stringify({action,module:moduleFile,environmentKey:hash(JSON.stringify(environment)),reference:JSON.parse(reference),rows,completed:true},null,2));console.log('PASS '+action+' '+output);
}finally{await b.close();}})().catch(error=>{console.error(error);process.exitCode=1;});
