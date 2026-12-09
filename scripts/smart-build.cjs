// Conservative build coordinator for the pinned, unmodified preview protocol.
// Final bibliography builds use latexmk: protocol 3 cannot export Biber's .bcf.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {spawn}=require('node:child_process');
const {performance}=require('node:perf_hooks');
const {ContentReads}=require('./content-reads.cjs');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
// Rendering assets cannot supply bibliography configuration in the supported workflow.
const renderAsset=n=>/\.(pdf|png|jpe?g|gif|bmp|tiff?|eps|svg)$/i.test(n);
class SmartBuild {
 constructor(config){
  config=require('./build-mode.cjs').resolveMode(config);
  this.config=config;this.root=path.resolve(config.root);this.primary=config.primary;
  if(config.previewConvergence!==undefined&&!['deferred','blocking'].includes(config.previewConvergence))throw Error('previewConvergence must be deferred or blocking');
  for(const name of ['previewConvergenceDelayMs','convergenceBudgetMs'])if(config[name]!==undefined&&(!Number.isFinite(config[name])||config[name]<0))throw Error('Invalid '+name);
  if(config.convergenceBudgetMs!==undefined&&config.convergenceBudgetMs<100)throw Error('convergenceBudgetMs must be at least 100');
  this.texEngine=config.engine||'xelatex';
  if(!['xelatex','pdflatex','lualatex'].includes(this.texEngine))throw Error('engine must be xelatex, pdflatex or lualatex');
  if(this.texEngine!=='xelatex'&&config.route==='texyon')throw Error('TeXyoN route requires engine=xelatex');
  if(config.route&&!['auto','latexmk','texyon'].includes(config.route))throw Error('route must be auto, latexmk or texyon');
  if(!this.primary||path.basename(this.primary)!==this.primary||!this.primary.endsWith('.tex'))throw Error('primary must be a .tex filename in the source root');
  this.output=path.resolve(config.output);this.state=path.join(path.dirname(this.output),'.smart-build-'+path.basename(this.output,'.pdf'));
  if(!this.output.endsWith('.pdf')||this.output.toLowerCase().startsWith(this.root.toLowerCase()+path.sep))throw Error('PDF output must be outside source root');
  fs.mkdirSync(this.state,{recursive:true});this.engine=null;this.revision=0;this.last=null;this.previewKey=null;this.queue=Promise.resolve();
  this.nativeWork=path.join(this.state,'final');this.nativePdf=path.join(this.nativeWork,path.basename(this.primary,'.tex')+'.pdf');
  this.nativeSync=this.nativePdf.replace(/\.pdf$/i,'.synctex.gz');this.previewReady=false;
  this.previewBudgetMs=config.previewBudgetMs??5000;
  if(!Number.isFinite(this.previewBudgetMs)||this.previewBudgetMs<100)throw Error('previewBudgetMs must be at least 100');
  this.cacheFile=path.join(this.state,'cache.json');
  try{this.cache=JSON.parse(fs.readFileSync(this.cacheFile));}catch{this.cache={};}
  this.profileFile=path.join(this.state,'preview-profile.json');let profile={};try{profile=JSON.parse(fs.readFileSync(this.profileFile));}catch{}
  this.performancePolicy=new (require('./preview-policy.cjs').PreviewPolicy)(config.previewPolicy,profile);
 }
 snapshot(knownFiles,reads=new ContentReads(),{contents=true}={}){
  const files=knownFiles||{},manifest={},hints={};let bibliography=false,preambleHash;
  const accept=(name,file,known)=>{
   const textual=/\.(tex|sty|cls|def)$/i.test(name),bytes=known||(contents||textual?reads.read(file):undefined);
   const digest=known?hash(known):reads.digest(file);if(digest===null)throw Error('Input disappeared: '+file);
   if(contents)files[name]=bytes;manifest[name]=digest;
   if(name===this.primary)preambleHash=hash(bytes.toString().split('\\begin{document}')[0]);
   bibliography||=/\.bib$/i.test(name)||(textual&&/biblatex|\\bibliography\b/.test(bytes.toString()));
   // Preserve the full-text routing hint exactly; release each text file after
   // parsing it. Binary assets and external dependencies need only chunk hashes.
   if(!renderAsset(name))hints[name]=name.endsWith('.tex')?[...bytes.toString().matchAll(/\\[a-zA-Z@]*(?:cite|bibliography|bibresource)[a-zA-Z@]*\*?(?:\s*\[[^\]]*\])*(?:\s*\{[^}]*\})?/gi)].map(m=>m[0]):digest;
   if(!contents&&!known)reads.release(file);
  };
  const visit=(dir,prefix='')=>{for(const entry of fs.readdirSync(dir,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))){
   reads.check();if(entry.isSymbolicLink())throw Error('Symlinks require an explicit staged copy');
   if(entry.name.startsWith('.')||['node_modules','tmp','build','LOCAL_APPDATA_FONTCONFIG_CACHE'].includes(entry.name))continue;
   const rel=prefix+entry.name;
   if(entry.isDirectory())visit(path.join(dir,entry.name),rel+'/');
   else if(rel!==this.primary.replace(/\.tex$/,'.pdf')&&!/\.(aux|bcf|blg|log|fls|fdb_latexmk|xdv|synctex(?:\.gz)?|toc|out|lof|lot|thm|run\.xml)$/i.test(rel)){
    accept(rel,path.join(dir,entry.name));
   }
  }};if(!knownFiles)visit(this.root);
  if(knownFiles)for(const [name,bytes] of Object.entries(knownFiles))accept(name,path.join(this.root,name),bytes);
  if(!Object.hasOwn(manifest,this.primary))throw Error('Primary source missing');
  // A routing hint, not a TeX parser. Custom citation macros still require final.
  const bibliographyKey=hash(JSON.stringify(Object.entries(hints)));
  return this.contextualize({...(contents?{files}:{}),manifest,bibliography,bibliographyKey,preambleHash},reads);
 }
 contextualize(source,reads,dependencies=this.cache.dependencies||[]){
  const external={};for(const dep of new Set([...dependencies,...(this.config.extraDependencies||[])]))external[dep]=reads.digest(dep);
  const context={config:this.config,adapter:6,environment:{PATH:process.env.PATH,FONTCONFIG_FILE:process.env.FONTCONFIG_FILE,TEXINPUTS:process.env.TEXINPUTS,BIBINPUTS:process.env.BIBINPUTS},day:new Date().toISOString().slice(0,10)};
  const contextKey=hash(JSON.stringify({...context,external}));
  const bibliographyContextKey=hash(JSON.stringify({...context,external:Object.fromEntries(Object.entries(external).filter(([n])=>!renderAsset(n)))}));
  return {...source,key:hash(JSON.stringify({manifest:source.manifest,contextKey})),contextKey,bibliographyContextKey};
 }
 async snapshotAsync({contents=true,settleDependencies,cancellable=['preview','warmup'].includes(this.runMode)}={}){
  this.checkWarmupDeadline();
  this.ioTask??=new(require('./io-task.cjs').IOTask)();
  const environment=Object.fromEntries(['PATH','FONTCONFIG_FILE','TEXINPUTS','BIBINPUTS'].map(name=>[name,process.env[name]]));
  const cacheKeys=contents==='cache-aware'?[this.cache.key,this.previewKey].filter(Boolean):[];
  const primaryHashes=cacheKeys.map(key=>key===this.cache.key?this.cache.manifest?.[this.primary]:this.last?.key===key?this.last.manifest[this.primary]:undefined);
  const result=await this.ioTask.run('snapshot',{config:this.config,root:this.root,primary:this.primary,dependencies:this.cache.dependencies||[],settleDependencies,contents,cacheKeys,primaryHashes,environment},{cancellable});
  this.checkWarmupDeadline();
  if(result.files)for(const [name,bytes] of Object.entries(result.files))result.files[name]=Buffer.from(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  return result;
 }
 async mapSyncTeXAsync(raw,inputs){
  this.ioTask??=new(require('./io-task.cjs').IOTask)();
  const bytes=await this.ioTask.run('synctex',{bytes:raw,work:this.nativeWork,root:this.root,inputs},{cancellable:['preview','warmup'].includes(this.runMode)});
  return Buffer.from(bytes.buffer,bytes.byteOffset,bytes.byteLength);
 }
 async request(message){this.checkWarmupDeadline();let timer;const engine=this.engine,settling=this.runMode==='settle';if(settling)this.convergenceOperation=message.op;
  try{const result=await Promise.race([engine.request(message),new Promise((_,reject)=>{timer=setTimeout(()=>{engine.process.kill();reject(Error(`Timeout ${message.op}`));},180000);})]);this.checkWarmupDeadline();return result;}
  finally{clearTimeout(timer);if(settling){this.convergenceOperation=null;clearTimeout(this.convergenceKillTimer);this.convergenceKillTimer=null;}}
 }
 async close(){await this.memoryProbe?.close();if(this.engine){const e=this.engine;this.engine=null;await e.close();}await this.ioTask?.close();this.last=null;this.revisions={};this.workManifest={};this.previewReady=false;this.memorySample=null;}
 get adaptive(){return !this.config.pureTeXyoN&&(this.config.route||'auto')==='auto'&&this.texEngine==='xelatex';}
 get deferredPreview(){return this.config.previewConvergence!=='blocking';}
 previewStatus(){return {convergence:this.previewConverged?'converged':this.convergenceFailed?'failed':'pending',requiresConvergence:!this.previewConverged,referenceStatus:this.config.pureTeXyoN&&this.previewBibliography?'supplied-bibliography-not-validated':this.previewConverged?'converged':'provisional'};}
 needsConvergence(){return !!(this.pendingPreview&&this.engine&&!this.previewConverged&&!this.convergenceFailed);}
 converge(control={}){return this.build('settle',control);}
 cancelConvergence(){
  if(this.runMode!=='settle')return false;
  this.convergenceCancelled=true;this.ioTask?.cancel();
  const engine=this.engine;
  if(this.convergenceOperation&&engine){
   engine.cancel();
   // Cancel is cooperative. A stuck native operation must not hold new saves.
   this.convergenceKillTimer??=setTimeout(()=>{if(this.engine===engine&&this.convergenceOperation)engine.process.kill();},1000);
  }
  return true;
 }
 async settlePreview(){
  const target=this.pendingPreview,start=Date.now(),timings={};this.convergenceCancelled=false;
  if(!target||!this.engine)return {status:'convergence-deferred',reason:'no-resident-preview',...this.previewStatus()};
  this.convergenceFailed=false;
  const check=()=>{if(this.convergenceCancelled||this.isSuperseded?.()||this.pendingPreview!==target)throw Object.assign(Error('Convergence superseded'),{code:'CONVERGENCE_CANCELLED'});};
  const budget=this.config.convergenceBudgetMs??(this.adaptive?this.previewBudgetMs:180000);
  const timer=setTimeout(()=>{this.convergenceTimedOut=true;this.cancelConvergence();},budget);this.convergenceTimedOut=false;
  let s,passes=0;
  try{
   check();s=await this.snapshotAsync({contents:false,cancellable:true});check();
   if(s.key!==target.key||this.last?.key!==s.key)return {status:'superseded',reason:'convergence-inputs-changed'};
   await this.guardPreviewMemory('before-convergence',timings);check();
   let report;const settleStart=performance.now();
   do{
    check();report=await this.request({op:'fullPass'});check();this.check(report);
    await this.guardPreviewMemory('after-fullPass',timings);check();passes++;
    if(report.status!=='passed'||typeof report.rerun!=='boolean')throw Error('Invalid fullPass response');
   }while(report.rerun&&passes<5);
   timings.settleMs=performance.now()-settleStart;
   if(report.rerun)throw Error('Not converged after 5 fullPass requests');
   if((await this.snapshotAsync({contents:false,cancellable:true})).key!==s.key)return {status:'superseded',reason:'convergence-inputs-changed'};check();
   const exportStart=performance.now(),pdf=await this.request({op:'export',now:Math.floor(Date.now()/1000)});check();
   if(pdf.status!=='exported')throw Error('Export failed');timings.exportMs=performance.now()-exportStart;
   await this.guardPreviewMemory('after-export',timings);check();
   const current=await this.snapshotAsync({contents:false,cancellable:true});check();
   if(current.key!==s.key)return {status:'superseded',reason:'convergence-inputs-changed'};
   const output=this.publish(pdf.data,s,'preview',current);this.previewHash=hash(pdf.data);this.previewConverged=true;this.pendingPreview=null;
   return {status:'converged',backend:'texyon',output,sourceKey:s.key,synctex:false,requiresFinal:!this.validCache(s),...this.previewStatus(),passes,timings,elapsedMs:Date.now()-start};
  }catch(error){
   if(this.convergenceTimedOut&&!this.isSuperseded?.()){
    this.convergenceFailed=true;await this.close();return {status:'convergence-failed',reason:'convergence-budget',requiresFinal:true,...this.previewStatus(),elapsedMs:Date.now()-start};
   }
   if(this.convergenceCancelled||this.isSuperseded?.()){
    if(this.engine?.closed)await this.close();
    return {status:'convergence-cancelled',reason:this.convergenceTimedOut?'convergence-budget':'newer-request',elapsedMs:Date.now()-start};
   }
   this.convergenceFailed=true;await this.close();
   return {status:'convergence-failed',reason:error.message,requiresFinal:true,...this.previewStatus(),elapsedMs:Date.now()-start};
  }finally{
   clearTimeout(timer);clearTimeout(this.convergenceKillTimer);this.convergenceKillTimer=null;
   if(s&&this.adaptive){this.performancePolicy.background(this.policyKey(s),Date.now()-start);this.saveProfile();}
  }
 }
 policyKey(s){return hash(JSON.stringify({version:3,options:this.performancePolicy.options,context:s.contextKey,preamble:s.preambleHash??hash(s.files[this.primary].toString().split('\\begin{document}')[0]),nonTex:Object.entries(s.manifest).filter(([n])=>!n.endsWith('.tex'))}));}
 checkWarmupDeadline(){if(this.warmupDeadline!==undefined&&performance.now()>=this.warmupDeadline){this.warmupExpired=true;throw Object.assign(Error('Warmup deadline exceeded'),{code:'WARMUP_TIMEOUT'});}}
 saveProfile(){fs.writeFileSync(this.profileFile+'.staged',JSON.stringify(this.performancePolicy.state,null,2));fs.renameSync(this.profileFile+'.staged',this.profileFile);}
 previewIdleLimitMs(){return this.adaptive?this.performancePolicy.idleLimit():Infinity;}
 warmupPreflight(){
  if(!this.adaptive)return {status:'warmup-deferred'};
  if(require('node:os').freemem()/1048576<4096+this.performancePolicy.options.maxResidentMiB)return {status:'warmup-deferred',reason:'system-memory-reserve',retryAfterMs:this.performancePolicy.options.cooldownMs};
  const project=this.performancePolicy.projectDecision(this.previewBudgetMs);
  if(!project.allowed){
   if(!this.performancePolicy.state.retryPending){this.performancePolicy.state.retryPending=true;this.saveProfile();}
   return {status:'warmup-disabled',reason:project.reason,retryAfterMs:project.retryAfterMs};
  }
  const cooldown=this.performancePolicy.state.cooldownUntil-Date.now();
  if(cooldown>0)return {status:'warmup-disabled',reason:'preview-cooldown',retryAfterMs:cooldown};
  if(this.warmupGate?.until>Date.now())return {status:'warmup-disabled',reason:this.warmupGate.reason,retryAfterMs:this.warmupGate.until-Date.now()};
  return null;
 }
 warmupScheduleDelayMs(delay){
  const gate=this.warmupPreflight();return gate?gate.retryAfterMs===undefined?null:Math.max(delay,gate.retryAfterMs):delay;
 }
 warmupRetryDelayMs(result){
  if(!this.adaptive)return null;
  const retry=this.performancePolicy.retryDelay(this.previewBudgetMs);
  if(retry===null)return null;
  if(result?.status==='warmup-deferred')return result.reason==='system-memory-reserve'?Math.max(1000,this.performancePolicy.options.cooldownMs):null;
  return retry;
 }
 notePreviewIdle(){if(this.adaptive){this.performancePolicy.idle();this.saveProfile();}}
 async readEngineMemory(pid){
  this.memoryProbe??=new(require('./memory-probe.cjs').MemoryProbe)();return this.memoryProbe.query(pid);
 }
 async memoryUsage({fresh=false}={}){
  const pid=this.engine?.process.pid;if(!pid)return null;
  if(!fresh&&this.memorySample?.pid===pid&&Date.now()-this.memorySample.time<this.performancePolicy.options.memorySampleMs)return this.memorySample.engineMiB+process.memoryUsage().rss/1048576;
  try{
   const data=await this.readEngineMemory(pid);
   const samplerMiB=data.samplerWorkingSetMiB??0;
   if(data.pid!==pid||this.engine?.process.pid!==pid||!Number.isFinite(data.workingSetMiB)||data.workingSetMiB<=0||!Number.isFinite(samplerMiB)||samplerMiB<0){this.memorySample=null;return null;}
   this.memorySample={pid,time:Date.now(),engineMiB:data.workingSetMiB+samplerMiB};return this.memorySample.engineMiB+process.memoryUsage().rss/1048576;
  }catch{this.memorySample=null;return null;}
 }
 async guardPreviewMemory(stage,timings){
  if(!this.adaptive)return;
  const start=performance.now(),resident=await this.memoryUsage({fresh:true});this.checkWarmupDeadline();
  if(this.runMode==='warmup'&&this.warmupCancelled)throw Error('Preview preparation interrupted');
  (timings.memoryChecks??=[]).push({stage,residentMiB:resident,elapsedMs:performance.now()-start});
  const decision=this.performancePolicy.memory(resident);
  if(!decision.allowed)throw Object.assign(Error(decision.reason),{memoryDecision:decision});
 }
 disablePreview(s,reason){this.cache.previewPolicy={key:this.policyKey(s),reason};fs.writeFileSync(this.cacheFile,JSON.stringify(this.cache,null,2));}
 cancelObsoleteIO(){if(this.runMode==='preview'&&this.isSuperseded?.())return this.ioTask?.cancel()||false;return false;}
 cancelWarmup(){if(this.preparing||this.warming){this.warmupCancelled=true;this.ioTask?.cancel();if(this.warming){this.engine?.process.kill();void this.memoryProbe?.close();void this.ioTask?.close(Error('Preview preparation cancelled'));}}}
 async warmup(){
  this.warmupCancelled=false;this.preparing=true;
  try{
   const result=await this.build('warmup');
   // A local configuration rejection is only a short scheduling hint. A
   // foreground content check can invalidate it immediately; it expires even
   // without a save, so old configuration never blocks new inputs forever.
   if(result.status==='warmup-disabled'&&result.retryAfterMs===undefined)this.warmupGate={scopeKey:this.performancePolicy.state.key,reason:result.reason,until:Date.now()+30000};
   return result;
  }
  catch(e){if(this.warmupCancelled)return {status:'warmup-cancelled'};throw e;}
  finally{this.preparing=false;}
 }
 async start(s){
  await this.close();this.checkPreviewIO();this.work=path.join(this.state,'session-'+Date.now());await fs.promises.mkdir(this.work);
  await this.stagePreviewInputs(s);
  this.checkPreviewIO();const ext=path.resolve(__dirname,'../.tools/texyon-v0.4.0/extension');
  const {NativeEngine}=require(path.join(ext,'engine.js'));
  this.engine=new NativeEngine(path.join(ext,'bin/texyon.exe'),{cwd:this.work,pack:path.join(ext,'pack'),checkpointMib:256,onExit:()=>{},onStderr:t=>fs.appendFileSync(path.join(this.work,'engine.log'),t)});
  // A killed engine can close stdin before its exit event arrives. Translate
  // that transport error into the adapter's normal rejected requests instead
  // of letting an unhandled EPIPE terminate the host.
  const engine=this.engine;engine.process.stdin.on('error',error=>{engine.fail(error);engine.process.kill();});
  const opened=await this.request({op:'open',format:'latex',primary:this.primary,root:this.work,raster:true,buildDate:Math.floor(Date.now()/1000)});
  if(opened.status!=='ok')throw Error('Open failed');this.last=null;
 }
 checkPreviewIO(){
  this.checkWarmupDeadline();
  if(this.runMode==='warmup'&&this.warmupCancelled)throw Error('Preview preparation interrupted');
  if(this.runMode==='preview'&&this.isSuperseded?.())throw Object.assign(Error('Obsolete preview staging'),{code:'IO_CANCELLED',op:'preview-stage'});
 }
 async stagePreviewInputs(s,{incremental=false}={}){
  const io=fs.promises,directories=new Set();this.workManifest??={};
  for(const [name,bytes] of Object.entries(s.files)){
   this.checkPreviewIO();if(incremental&&(!name.endsWith('.tex')||this.workManifest[name]===s.manifest[name]))continue;
   const dest=path.join(this.work,name),directory=path.dirname(dest);
   if(!directories.has(directory)){await io.mkdir(directory,{recursive:true});directories.add(directory);this.checkPreviewIO();}
   await io.writeFile(dest,bytes);this.workManifest[name]=s.manifest[name];this.checkPreviewIO();
  }
  if(!incremental&&s.bibliography&&!this.config.pureTeXyoN){
   for(const name of (await io.readdir(this.nativeWork)).filter(n=>n.endsWith('.bbl'))){this.checkPreviewIO();await io.copyFile(path.join(this.nativeWork,name),path.join(this.work,name));this.checkPreviewIO();}
  }
 }
 stageNativeInputs(s,reads=new ContentReads()){
  const work=this.nativeWork;fs.mkdirSync(work,{recursive:true});
  const manifestFile=path.join(work,'.source-manifest.json');let old={};
  try{old=JSON.parse(fs.readFileSync(manifestFile));}catch{}
  for(const name of Object.keys(old))if(!s.files[name]){const dest=path.resolve(work,name);if(dest.startsWith(work+path.sep)&&fs.existsSync(dest))fs.unlinkSync(dest);}
  const directories=new Set();for(const [name,bytes] of Object.entries(s.files)){
   // Let Biber own generated bbl after its first run.
   const dest=path.join(work,name);if(/\.bbl$/i.test(name)&&fs.existsSync(dest))continue;
   const directory=path.dirname(dest);if(!directories.has(directory)){fs.mkdirSync(directory,{recursive:true});directories.add(directory);}
   if(!reads.matches(dest,s.manifest[name]))fs.writeFileSync(dest,bytes);
  }
  const encodedManifest=JSON.stringify(s.manifest);if(!fs.existsSync(manifestFile)||fs.readFileSync(manifestFile,'utf8')!==encodedManifest)fs.writeFileSync(manifestFile,encodedManifest);
 }
 async stageNativeInputsAsync(s){
  const io=fs.promises,work=this.nativeWork,manifestFile=path.join(work,'.source-manifest.json');await io.mkdir(work,{recursive:true});
  let old={};try{old=JSON.parse(await io.readFile(manifestFile,'utf8'));}catch{}
  for(const name of Object.keys(old))if(!s.files[name]){
   const dest=path.resolve(work,name);if(dest.startsWith(work+path.sep))try{await io.unlink(dest);}catch(error){if(error.code!=='ENOENT')throw error;}
  }
  // One open input and one fixed-size hash buffer. Do not retain another copy
  // of staged assets or queue writes for all files at once.
  const chunk=Buffer.allocUnsafe(256*1024),directories=new Set();
  const digest=async file=>{
   let handle;try{handle=await io.open(file,'r');}catch(error){if(error.code==='ENOENT')return null;throw error;}
   try{
    const hash=crypto.createHash('sha256');let bytesRead;
    while(({bytesRead}=await handle.read(chunk,0,chunk.length,null)),bytesRead)hash.update(chunk.subarray(0,bytesRead));
    return hash.digest('hex');
   }finally{await handle.close();}
  };
  for(const [name,bytes] of Object.entries(s.files)){
   const dest=path.join(work,name);if(/\.bbl$/i.test(name)){try{await io.access(dest);continue;}catch(error){if(error.code!=='ENOENT')throw error;}}
   const directory=path.dirname(dest);if(!directories.has(directory)){await io.mkdir(directory,{recursive:true});directories.add(directory);}
   if(await digest(dest)!==s.manifest[name])await io.writeFile(dest,bytes);
  }
  const encoded=JSON.stringify(s.manifest);let current;try{current=await io.readFile(manifestFile,'utf8');}catch(error){if(error.code!=='ENOENT')throw error;}
  if(current!==encoded)await io.writeFile(manifestFile,encoded);
 }
 publish(bytes,s,kind,checkedSnapshot){
  if((checkedSnapshot||this.snapshot()).key!==s.key)throw Error('Inputs changed while building; stale output not published');
  if(Buffer.from(bytes.subarray?bytes.subarray(0,5):bytes.slice(0,5)).toString()!=='%PDF-')throw Error('Invalid PDF');
  const target=kind==='preview'&&!this.config.unifiedOutput?this.output.replace(/\.pdf$/i,'.preview.pdf'):this.output;
  if(kind==='preview')fs.rmSync(target.replace(/\.pdf$/i,'.synctex.gz'),{force:true});
  fs.writeFileSync(target+'.staged',bytes);fs.renameSync(target+'.staged',target);this.publicationHashes=undefined;return target;
 }
 validCache(s,reads=new ContentReads({streaming:true})){const file=this.cache.backend==='texyon'?this.output:this.nativePdf;return this.cache.key===s.key&&reads.matches(file,this.cache.pdfHash)&&(this.cache.backend==='texyon'||reads.matches(this.nativeSync,this.cache.syncHash));}
 publishNative(s,{reads=new ContentReads(),checkedSnapshot}={}){
  const {mapSyncTeX}=require('./synctex-map.cjs');
  const raw=reads.read(this.nativeSync),pdf=reads.read(this.nativePdf),pdfHash=reads.digest(this.nativePdf);
  if(!raw||!pdf)throw Error('Native PDF/SyncTeX missing');
  const key=hash(JSON.stringify({version:1,root:this.root,work:this.nativeWork,syncHash:reads.digest(this.nativeSync),inputs:Object.keys(s.manifest).sort()}));
  const mappedFile=path.join(this.state,'mapped.synctex.gz'),metadataFile=path.join(this.state,'mapped-synctex.json');
  let sync,metadata,mapping='reused';
  try{metadata=JSON.parse(fs.readFileSync(metadataFile));if(metadata.key===key&&reads.matches(mappedFile,metadata.hash,true))sync=reads.read(mappedFile);}catch{}
  if(!sync){
   sync=mapSyncTeX(raw,this.nativeWork,this.root,s.files||s.manifest);metadata={key,hash:hash(sync)};mapping='mapped';
   fs.writeFileSync(mappedFile+'.staged',sync);fs.renameSync(mappedFile+'.staged',mappedFile);
   fs.writeFileSync(metadataFile+'.staged',JSON.stringify(metadata));fs.renameSync(metadataFile+'.staged',metadataFile);
  }
  const checked=checkedSnapshot||this.snapshot();if(checked.key!==s.key)throw Error('Inputs changed while building; stale output not published');
  const matches=(file,digest)=>reads.matches(file,digest);
  const publication={mapping,pdf:'reused',synctex:'reused',mtimeRefreshed:false};
  const output=this.output,syncOutput=output.replace(/\.pdf$/i,'.synctex.gz');
  if(!matches(output,pdfHash)){this.publish(pdf,s,'final',checked);publication.pdf='written';}
  if(!matches(syncOutput,metadata.hash)){
   fs.writeFileSync(syncOutput+'.staged',sync);fs.renameSync(syncOutput+'.staged',syncOutput);publication.synctex='written';
  }
  // Viewer readiness also checks mtime. A content-identical save may advance
  // source mtime: refresh only PDF metadata, never rewrite its unchanged bytes.
  const newest=Math.max(...Object.keys(s.manifest).filter(n=>n.endsWith('.tex')).map(n=>fs.statSync(path.join(this.root,n)).mtimeMs));
  if(fs.statSync(output).mtimeMs<newest){const time=new Date(Math.max(Date.now(),Math.ceil(newest)));fs.utimesSync(output,time,time);publication.mtimeRefreshed=true;}
  this.lastPublication=publication;
  return output;
 }
 async publishNativeAsync(s,{reads=new ContentReads(),settleDependencies}={}){
  const io=fs.promises,digests=new(require('./file-digests.cjs').FileDigests)();
  // Capture BOTH candidates before the first await. They can avoid duplicate
  // preparation reads but cannot replace the fresh final publication hashes.
  const candidates={pdf:reads.cachedDigest(this.nativePdf),synctex:reads.cachedDigest(this.nativeSync)};
  const reusedCandidates=Object.values(candidates).filter(x=>x!==undefined).length;
  const pdfHash=candidates.pdf!==undefined?candidates.pdf:await digests.digest(this.nativePdf),syncHash=candidates.synctex!==undefined?candidates.synctex:await digests.digest(this.nativeSync);
  if(!syncHash||!pdfHash)throw Error('Native PDF/SyncTeX missing');
  const key=hash(JSON.stringify({version:1,root:this.root,work:this.nativeWork,syncHash,inputs:Object.keys(s.manifest).sort()}));
  const mappedFile=path.join(this.state,'mapped.synctex.gz'),metadataFile=path.join(this.state,'mapped-synctex.json');let mapped=false;
  let metadata;try{metadata=JSON.parse(await io.readFile(metadataFile,'utf8'));}catch{}
  if(metadata?.key!==key||await digests.digest(mappedFile)!==metadata.hash){
   const raw=await io.readFile(this.nativeSync),sync=await this.mapSyncTeXAsync(raw,Object.keys(s.manifest));metadata={key,hash:hash(sync)};mapped=true;
   await io.writeFile(mappedFile+'.staged',sync);await io.rename(mappedFile+'.staged',mappedFile);
   await io.writeFile(metadataFile+'.staged',JSON.stringify(metadata));await io.rename(metadataFile+'.staged',metadataFile);
  }
  const plans=[{source:this.nativePdf,target:this.output,hash:pdfHash,kind:'pdf'},{source:mappedFile,target:this.output.replace(/\.pdf$/i,'.synctex.gz'),hash:metadata.hash,kind:'synctex'}],staged=[];
  const prepare=async plan=>{plan.write=true;plan.staged=plan.target+'.staged';staged.push(plan.staged);await io.copyFile(plan.source,plan.staged);};
  try{
   for(const plan of plans){
    // A previous successful publication is only a staging hint. Every reused
    // target still gets a fresh final hash, including same-mtime corruption.
    plan.write=false;
    if(this.publicationHashes?.[plan.kind]===plan.hash){
     let target;try{target=await io.stat(plan.target);}catch(error){if(error.code!=='ENOENT')throw error;}
     if(target?.size!==(await io.stat(plan.source)).size)await prepare(plan);
    }else if(await digests.digest(plan.target)!==plan.hash)await prepare(plan);
   }
   let checked;
   for(let attempt=0;attempt<2;attempt++){
    checked=await this.snapshotAsync({contents:false,settleDependencies});
    if(checked.key!==s.key)throw Error('Inputs changed while building; stale output not published');
    // Nothing observed across an await is trusted. Rehash native/mapped outputs
    // and every candidate before either rename; use only bounded buffers.
    reads.entries.clear();reads.streaming=true;
    if(!reads.matches(this.nativePdf,pdfHash)||!reads.matches(this.nativeSync,syncHash)||!reads.matches(mappedFile,metadata.hash))throw Error('Native output changed while checking; save again');
    const repair=[];
    for(const plan of plans)if(!reads.matches(plan.staged||plan.target,plan.hash)){
     if(plan.write)throw Error('Publication candidate changed while checking; save again');repair.push(plan);
    }
    if(!repair.length)break;
    if(attempt)throw Error('Publication target changed repeatedly; save again');
    for(const plan of repair)await prepare(plan);
    // Repair awaited filesystem work: repeat source AND output validation.
   }
   if(plans[0].write){
    const header=Buffer.allocUnsafe(5),fd=fs.openSync(plans[0].staged,'r');let count;try{count=fs.readSync(fd,header,0,5,0);}finally{fs.closeSync(fd);}if(count!==5||header.toString()!=='%PDF-')throw Error('Invalid PDF');
   }
   const newest=Math.max(...Object.keys(s.manifest).filter(n=>n.endsWith('.tex')).map(n=>fs.statSync(path.join(this.root,n)).mtimeMs));
   const publication={mapping:mapped?'mapped':'reused',pdf:'reused',synctex:'reused',mtimeRefreshed:false};
   for(const plan of plans)if(plan.write){fs.renameSync(plan.staged,plan.target);publication[plan.kind]='written';}
   if(fs.statSync(this.output).mtimeMs<newest){const time=new Date(Math.max(Date.now(),Math.ceil(newest)));fs.utimesSync(this.output,time,time);publication.mtimeRefreshed=true;}
   this.publicationHashes={pdf:pdfHash,synctex:metadata.hash};this.lastPublication=publication;this.lastPublicationIO={reusedCandidates,asynchronous:digests.stats,final:reads.stats};
   return {output:this.output,settled:checked.settled?{...checked.settled,files:s.files}:undefined};
  }finally{for(const file of staged)try{await io.unlink(file);}catch(error){if(error.code!=='ENOENT')throw error;}}
 }
 build(mode='final',control={}){
  if(mode!=='settle')this.cancelConvergence();
  const task=this.queue.then(async()=>{
   const lock=path.join(this.state,'build.lock');let fd;
   try{fd=fs.openSync(lock,'wx');}catch(e){if(e.code==='EEXIST')throw Error('Build locked: '+lock);throw e;}
   try{
    this.isSuperseded=control.isSuperseded;this.warmupStartedAt=null;this.warmupExpired=false;fs.writeFileSync(fd,String(process.pid));return await this.run(mode);
   }catch(error){
    if(error.code==='IO_CANCELLED'&&this.runMode==='preview'&&this.isSuperseded?.())return {status:'superseded',backend:'texyon',reason:'newer-request',stage:'during-'+error.op};
    if(error.code==='IO_CANCELLED'&&mode==='warmup'&&this.warmupCancelled)return {status:'warmup-cancelled'};
    if(mode==='warmup'&&this.warmupExpired){
     await this.ioTask?.close();
     if(this.warmupCancelled)return {status:'warmup-cancelled'};
     return this.performancePolicy.scanTimedOut(Date.now()-this.warmupStartedAt);
    }
    throw error;
   }finally{
    clearTimeout(this.warmupTimer);this.warmupDeadline=undefined;
    try{if(mode==='warmup'&&this.warmupStartedAt!==null){this.performancePolicy.finishPreparation(Date.now()-this.warmupStartedAt);this.saveProfile();}}
    finally{this.runMode=null;this.isSuperseded=null;fs.closeSync(fd);fs.unlinkSync(lock);}
   }
  }).catch(async e=>{await this.close();this.last=null;this.previewKey=null;throw e;});this.queue=task.catch(()=>{});return task;
 }
 async run(mode,prepared){
  if(!['final','preview','warmup','settle'].includes(mode))throw Error('mode must be final, preview, warmup or settle');
  this.runMode=mode;
  if(mode==='settle')return this.settlePreview();
  const obsolete=()=>mode==='preview'&&this.isSuperseded?.();
  const superseded=stage=>({status:'superseded',backend:'texyon',reason:'newer-request',stage});
  if(obsolete())return superseded('before-build');
  if(mode==='preview'&&(this.config.route==='latexmk'||this.texEngine!=='xelatex'))return {...await this.run('final'),requestedMode:'preview',reason:'strict-'+this.texEngine};
  if(mode==='warmup'){
   if(this.warmupCancelled)return {status:'warmup-cancelled'};
   const gate=this.warmupPreflight();if(gate)return gate;
   const admission=this.performancePolicy.beginScan(this.previewBudgetMs);if(!admission.allowed)return {status:'warmup-disabled',reason:admission.reason,retryAfterMs:admission.retryAfterMs};
   this.warmupStartedAt=Date.now();this.warmupDeadline=performance.now()+this.previewBudgetMs;
   this.warmupTimer=setTimeout(()=>{
    this.warmupExpired=true;if(this.warming){this.engine?.process.kill();void this.memoryProbe?.close();}
    void this.ioTask?.close(Object.assign(Error('Warmup deadline exceeded'),{code:'WARMUP_TIMEOUT'}));
   },this.previewBudgetMs);this.saveProfile();
  }
  const start=prepared?.start??Date.now(),snapshotStart=performance.now(),reads=prepared?.reads||new ContentReads({streaming:true});
  let s=prepared?.snapshot||await this.snapshotAsync({contents:mode==='warmup'?true:'cache-aware'});const timings=prepared?.timings||{snapshotMs:performance.now()-snapshotStart};
  if(obsolete())return superseded('after-snapshot');
  if(mode==='warmup'&&this.warmupCancelled)return {status:'warmup-cancelled'};
  if(this.adaptive&&this.warmupGate?.scopeKey!==this.policyKey(s))this.warmupGate=null;
  const redirect=()=>this.run('final',{snapshot:s,reads,start,timings});
  if(this.config.pureTeXyoN&&s.bibliography&&mode==='final')throw Error('Pure TeXyoN cannot validate bibliography; use preview with a supplied bbl, or select hybrid/latexmk');
  if(mode==='final'&&this.validCache(s,reads)){const output=this.cache.backend==='texyon'?this.output:(await this.publishNativeAsync(s,{reads})).output;this.pendingPreview=null;this.previewKey=null;return {status:'skipped',backend:this.cache.backend,warnings:this.cache.warnings||false,synctex:this.cache.backend!=='texyon',referenceStatus:this.cache.backend==='texyon'?'converged':'native',output,publication:this.cache.backend==='texyon'?undefined:this.lastPublication};}
  if(mode==='preview'&&(!this.adaptive||this.previewConverged||this.engine&&!this.convergenceFailed)&&this.previewKey===s.key&&this.previewOutput&&reads.matches(this.previewOutput,this.previewHash))return {status:'skipped',backend:'texyon',...this.previewStatus(),requiresFinal:!this.validCache(s,reads),synctex:false,output:this.previewOutput,sourceKey:s.key};
  const bblFile=path.join(this.state,'final',path.basename(this.primary,'.tex')+'.bbl');
  const bibliographyReady=()=>this.cache.bibliographyKey===s.bibliographyKey&&this.cache.bibliographyContextKey===s.bibliographyContextKey&&reads.matches(bblFile,this.cache.bblHash);
  if(mode==='warmup'){
   const valid=this.validCache(s,reads);this.checkWarmupDeadline();
   if(!valid)return {status:'warmup-deferred'};
   if(this.cache.previewPolicy?.key===this.policyKey(s))return {status:'warmup-disabled',reason:this.cache.previewPolicy.reason};
   if(this.engine&&this.previewReady&&this.last?.key===s.key)return {status:'warmup-ready'};
   const decision=this.performancePolicy.preparation(this.policyKey(s),this.previewBudgetMs);this.saveProfile();
   if(!decision.allowed)return {status:'warmup-disabled',reason:decision.reason};
  }
  if(mode==='preview'&&!this.config.pureTeXyoN&&(this.config.route||'auto')==='auto'){
   const changed=this.last?Object.keys({...this.last.manifest,...s.manifest}).filter(n=>this.last.manifest[n]!==s.manifest[n]):[];
   const decision=this.performancePolicy.decision(this.policyKey(s));
   if(!decision.allowed&&this.engine){await this.close();return {...await this.run('final'),requestedMode:'preview',reason:decision.reason};}
   const reason=this.validCache(s,reads)?'native-cache':s.bibliography&&!bibliographyReady()?'bibliography-changed':!decision.allowed?decision.reason:!this.engine||!this.previewReady?'preview-not-ready':changed.some(n=>!s.manifest[n]||!n.endsWith('.tex'))||this.last.contextKey!==s.contextKey?'preview-inputs-changed':null;
   if(reason)return {...await redirect(),requestedMode:'preview',reason};
  }
  if(mode==='preview'&&s.bibliography&&!this.config.pureTeXyoN&&!bibliographyReady())return {...await redirect(),requestedMode:'preview',reason:'bibliography-changed'};
  if(!s.files){
   const loadStart=performance.now(),loaded=await this.snapshotAsync();
   if(loaded.key!==s.key)throw Error('Inputs changed while loading; save again');
   s=loaded;reads.entries.clear();timings.contentLoadMs=performance.now()-loadStart;
   if(obsolete())return superseded('after-content-load');
  }
  if(mode==='final'&&(s.bibliography||this.config.route!=='texyon')){
   const replacesPreview=this.previewKey===s.key;
   // Persistent isolated workspace lets latexmk skip Biber/TeX when appropriate.
   // Never claim that these are TeXyoN passes.
   if(this.engine&&(!bibliographyReady()||this.last?.contextKey!==s.contextKey)){await this.close();return this.run('final');}
   const stageStart=performance.now(),work=this.nativeWork;await this.stageNativeInputsAsync(s);reads.entries.clear();timings.stageInputsMs=performance.now()-stageStart;
   const log=path.join(this.state,'latexmk-'+Date.now()+'.log'),fd=fs.openSync(log,'w');
   const buildStart=performance.now();
   try{await new Promise((resolve,reject)=>{
    const option={xelatex:'-xelatex',pdflatex:'-pdf',lualatex:'-lualatex'}[this.texEngine];
    const damaged=!reads.matches(this.nativePdf,this.cache.pdfHash)||!reads.matches(this.nativeSync,this.cache.syncHash);
    const force=fs.existsSync(path.join(work,path.basename(this.primary,'.tex')+'.fdb_latexmk'))&&damaged?['-g']:[];
    const child=spawn('latexmk.exe',[option,...force,'-synctex=1','-interaction=nonstopmode','-halt-on-error',this.primary],{cwd:work,windowsHide:true,stdio:['ignore',fd,fd]});
    reads.entries.clear();
    const timer=setTimeout(()=>{
     if(!child.pid)return;
     const killer=spawn('taskkill.exe',['/PID',String(child.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'});
     killer.once('error',()=>child.kill());
    },600000);
    child.once('error',e=>{clearTimeout(timer);reject(e);});
    child.once('close',(code,signal)=>{clearTimeout(timer);code===0?resolve():reject(Error(`latexmk failed (${code??signal}); see ${log}`));});
   });}finally{fs.closeSync(fd);}timings.latexmkMs=performance.now()-buildStart;
   const stem=path.basename(this.primary,'.tex');const texlog=fs.readFileSync(path.join(work,stem+'.log'),'utf8');
   if(/Please \(re\)run Biber/.test(texlog))throw Error('Final build still requests Biber');
   const publicationReads=new ContentReads({streaming:true});
   const dependencies=new Set();
   const fls=path.join(work,stem+'.fls');
   const candidates=new Set();if(fs.existsSync(fls))for(const line of fs.readFileSync(fls,'utf8').split(/\r?\n/))if(line.startsWith('INPUT ')){
    const dep=path.resolve(work,line.slice(6));if(!dep.toLowerCase().startsWith(work.toLowerCase()+path.sep))candidates.add(dep);
   }
   for(const dep of candidates)if(fs.existsSync(dep)&&fs.statSync(dep).isFile())dependencies.add(dep);
   // Biber's data sources are not necessarily present in XeTeX's .fls.
   const bcf=path.join(work,stem+'.bcf');
   if(fs.existsSync(bcf))for(const match of fs.readFileSync(bcf,'utf8').matchAll(/<bcf:datasource\b[^>]*>([^<]+)<\/bcf:datasource>/g)){
    const name=match[1].replace(/&amp;/g,'&').replace(/&quot;/g,'"').replace(/&apos;/g,"'").replace(/&lt;/g,'<').replace(/&gt;/g,'>');
    const dep=path.resolve(work,name);if(!dep.toLowerCase().startsWith(work.toLowerCase()+path.sep)){if(!fs.existsSync(dep))throw Error('Untracked bibliography data source: '+name);dependencies.add(dep);}
   }
   let newBblHash=publicationReads.digest(bblFile);
   if(this.engine&&this.cache.bblHash!==newBblHash){await this.close();publicationReads.entries.clear();newBblHash=publicationReads.digest(bblFile);}
   const {settled}=await this.publishNativeAsync(s,{reads:publicationReads,settleDependencies:[...dependencies]});
   this.cache={previewPolicy:this.cache.previewPolicy,manifest:s.manifest,dependencies:[...dependencies],pdfHash:publicationReads.digest(this.nativePdf),syncHash:publicationReads.digest(this.nativeSync),backend:this.texEngine==='xelatex'?'latexmk-xelatex-biber':'latexmk-'+this.texEngine,warnings:/undefined references|undefined on input|missing or unavailable|Label\(s\) may have changed/i.test(texlog)};
   this.cache.key=settled.key;
   this.cache.bibliographyKey=s.bibliographyKey;this.cache.contextKey=settled.contextKey;this.cache.bibliographyContextKey=settled.bibliographyContextKey;
   this.cache.bblHash=newBblHash;
   fs.writeFileSync(this.cacheFile,JSON.stringify(this.cache,null,2));this.bblWork=work;this.previewKey=null;this.pendingPreview=null;
   const runs=[...fs.readFileSync(log,'utf8').matchAll(/Run number \d+ of rule '([^']+)'/g)].map(m=>m[1]);
   if(this.adaptive){
    const key=this.policyKey(settled);this.performancePolicy.native(key,Date.now()-start,runs.filter(n=>n===this.texEngine).length);
    if(replacesPreview&&!this.performancePolicy.nativeAfterPreview(key,Date.now()-start).allowed)await this.close();
    this.saveProfile();
   }
   return {status:'built',backend:this.cache.backend,elapsedMs:Date.now()-start,timings,warnings:this.cache.warnings,runs,log,synctex:true,referenceStatus:'native',output:this.output,publication:this.lastPublication};
  }
  let budgetExpired=false;
  reads.entries.clear();
  const warming=mode==='warmup';this.warming=warming;
  const budgetTimer=!warming&&!this.config.pureTeXyoN&&(this.config.route||'auto')==='auto'?setTimeout(()=>{budgetExpired=true;this.engine?.process.kill();void this.memoryProbe?.close();void this.ioTask?.close(Error('Preview budget exceeded'));},this.previewBudgetMs):null;
  try{
  this.checkWarmupDeadline();
  const changed=this.last?Object.keys({...this.last.manifest,...s.manifest}).filter(n=>this.last.manifest[n]!==s.manifest[n]):[];
  const restartReasons=[];
  if(!this.engine)restartReasons.push('no-resident-engine');
  if(changed.some(n=>!s.files[n]))restartReasons.push('source-deleted');
  if(changed.some(n=>!n.endsWith('.tex')))restartReasons.push('non-tex-input-changed');
  if(this.last&&this.last.contextKey!==s.contextKey)restartReasons.push('external-input-or-context-changed');
  const lifecycle={action:restartReasons.length?'started':'reused',reasons:restartReasons,changedFiles:changed};
  if(restartReasons.length){const openedAt=performance.now();await this.start(s);timings.engineStartMs=performance.now()-openedAt;}
  if(warming&&this.warmupCancelled)throw Error('Preview preparation interrupted');
  if(obsolete())return superseded('after-open');
  await this.guardPreviewMemory('before-compile',timings);
  if(obsolete())return superseded('before-compile');
  timings.lifecycle=lifecycle;
  // Bibliography bytes were installed before opening this session.
  if(s.bibliography&&!this.config.pureTeXyoN&&!bibliographyReady())throw Error('Bibliography baseline unavailable');
  if(s.bibliography&&this.config.pureTeXyoN&&!s.files[path.basename(this.primary,'.tex')+'.bbl'])throw Error('Pure TeXyoN bibliography preview requires a supplied bbl');
  const syncStart=performance.now(),texts={},files={};let syncedBytes=0;
  if(this.last)await this.stagePreviewInputs(s,{incremental:true});
  for(const [n,b]of Object.entries(s.files))if(n.endsWith('.tex')){
   if(!this.last||this.last.manifest[n]!==s.manifest[n]){
    texts[n]=b.toString();syncedBytes+=b.length;this.revisions[n]=++this.revision;
   }
   files[n]=this.revisions[n];
  }
  timings.syncMs=performance.now()-syncStart;
  const compileStart=performance.now();
  let report=await this.request({op:'compile',files,texts,edits:{},viewport:null});
  timings.compileMs=performance.now()-compileStart;this.last={key:s.key,manifest:s.manifest,contextKey:s.contextKey};
  this.check(report);
  if(obsolete())return superseded('after-compile');
  await this.guardPreviewMemory('after-compile',timings);
  if(obsolete())return superseded('after-compile');
  let passes=0;
  // Keep the accepted engine snapshot, but do not export an obsolete preview.
  if((await this.snapshotAsync({contents:false})).key!==s.key)return {status:'superseded',backend:'texyon',timings};
  if(!this.deferredPreview||mode==='final'){
   const settleStart=performance.now();
   do{
    if(obsolete())return superseded('before-fullPass');
    report=await this.request({op:'fullPass'});
    this.check(report);
    if(obsolete())return superseded('after-fullPass');
    await this.guardPreviewMemory('after-fullPass',timings);
    if(obsolete())return superseded('after-fullPass');
    passes++;if(report.status!=='passed'||typeof report.rerun!=='boolean')throw Error('Invalid fullPass response');
   }while(report.rerun&&passes<5);
   timings.settleMs=performance.now()-settleStart;
   if(report.rerun)throw Error('Not converged after 5 fullPass requests; PDF not published');
  }
  if((await this.snapshotAsync({contents:false})).key!==s.key)return {status:'superseded',backend:'texyon',timings};
  if(obsolete())return superseded('before-export');
  this.previewReady=true;
  if(warming){
   let benefit;
   if(this.adaptive){
    const resident=await this.memoryUsage();if(budgetExpired||this.warmupCancelled)throw Error('Preview preparation interrupted');
    if((await this.snapshotAsync({contents:false})).key!==s.key){this.previewReady=false;return {status:'superseded',backend:'texyon',timings};}
    if(budgetExpired||this.warmupCancelled)throw Error('Preview preparation interrupted');
    benefit=this.performancePolicy.warm(this.policyKey(s),Date.now()-start,timings.settleMs??timings.compileMs,passes||1,resident);this.saveProfile();
    if(!benefit.allowed){if(!benefit.temporary)this.disablePreview(s,benefit.reason);await this.close();return {status:'warmup-disabled',reason:benefit.reason};}
   }
   return {status:'warmup-ready',backend:'texyon',passes,pages:report.pageCount,timings,benefit};
  }
  if(obsolete())return superseded('before-export');
  const exportStart=performance.now();
  const pdf=await this.request({op:'export',now:Math.floor(Date.now()/1000)});
  if(obsolete())return superseded('after-export');
  if(pdf.status!=='exported')throw Error('Export failed');
  timings.exportMs=performance.now()-exportStart;
  await this.guardPreviewMemory('after-export',timings);
  if(obsolete())return superseded('after-export');
  const resident=this.adaptive&&mode==='preview'?await this.memoryUsage():null;
  if(obsolete())return superseded('before-publication');
  const checkedSnapshot=await this.snapshotAsync({contents:false});
  if(obsolete())return superseded('before-publication');
  if(mode==='preview'&&checkedSnapshot.key!==s.key)return {status:'superseded',backend:'texyon',timings};
  if(this.adaptive&&mode==='preview'){
   if(budgetExpired)throw Error('Preview budget exceeded');
   const decision=this.performancePolicy.preview(this.policyKey(s),Date.now()-start,resident);this.saveProfile();
   if(!decision.allowed){if(!decision.temporary)this.disablePreview(s,decision.reason);await this.close();clearTimeout(budgetTimer);return {...await this.run('final'),requestedMode:'preview',reason:decision.reason};}
  }
  const output=this.publish(pdf.data,s,mode,checkedSnapshot);
  if(mode==='final'){this.cache={key:s.key,manifest:s.manifest,pdfHash:hash(pdf.data),backend:'texyon',passes};fs.writeFileSync(this.cacheFile,JSON.stringify(this.cache,null,2));}
  else{this.previewKey=s.key;this.previewOutput=output;this.previewHash=hash(pdf.data);this.previewConverged=passes>0;this.previewBibliography=s.bibliography;this.convergenceFailed=false;this.pendingPreview=this.previewConverged?null:{key:s.key};}
  return {status:'built',backend:'texyon',mode,synctex:false,requiresFinal:mode==='preview'&&!this.validCache(s),...(mode==='preview'?this.previewStatus():{convergence:'converged',requiresConvergence:false,referenceStatus:'converged'}),sourceKey:s.key,passes,reusedPrefix:report.reusedPrefix,pages:report.pageCount,elapsedMs:Date.now()-start,timings,syncedFiles:Object.keys(texts).length,syncedBytes,output};
  }catch(e){
   if(e.code==='IO_CANCELLED'&&obsolete())return superseded('during-'+e.op);
   await this.close();this.previewKey=null;
   if(obsolete())return superseded('error');
   if(warming&&this.warmupCancelled){if(this.adaptive){this.performancePolicy.cancelled(this.policyKey(s),Date.now()-start);this.saveProfile();}return {status:'warmup-cancelled'};}
   if(!this.config.pureTeXyoN&&(this.config.route||'auto')==='auto'){
    let reason=e.message,recovery;
    if(budgetExpired||(warming&&this.warmupExpired)){
     recovery=this.performancePolicy.timedOut(this.policyKey(s),Date.now()-start);reason=recovery.reason;this.saveProfile();
     if(!recovery.temporary)this.disablePreview(s,reason);
    }else if(e.memoryDecision){
     if(!e.memoryDecision.temporary)this.disablePreview(s,reason);
     else if(warming)this.performancePolicy.state.retryPending=true;
     this.saveProfile();
     if(warming)return {status:'warmup-disabled',reason,...(e.memoryDecision.temporary?{retryAfterMs:this.performancePolicy.options.cooldownMs}:{})};
    }else this.disablePreview(s,reason);
    if(warming)return {status:'warmup-disabled',reason,...(recovery?.temporary?{retryAfterMs:recovery.retryAfterMs}:{} )};
    return {...await this.run('final'),requestedMode:'preview',reason};
   }
   throw e;
  }finally{
   clearTimeout(budgetTimer);this.warming=false;
  }
 }
 check(r){if(r.aborted||r.tailPending||r.outcome==='errors'||r.diagnostics?.append?.some(d=>d.severity==='error')||r.published===false)throw Error('TeXyoN compilation failed; PDF not published');}
}
module.exports={SmartBuild};
if(require.main===module||(process.argv[1]&&path.resolve(process.argv[1])===__filename)){
 if(process.env.TEXYON_BOUNDED_JOB!=='1')throw Error('Run using bounded-runner.exe');
 const config=JSON.parse(fs.readFileSync(process.argv[2]));const builder=new SmartBuild(config);
 (async()=>{try{console.log(JSON.stringify(await builder.build(process.argv[3]||'final')));}finally{await builder.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
}
