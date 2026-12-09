const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {SmartBuild}=require('./smart-build.cjs');

// At most one active build and one pending request. Final dominates preview.
class BuildScheduler {
 constructor(builder,{debounceMs=300,idleMs=null,warmIdleMs=1800000,constrainedIdleMs=300000,retainFreeMiB=8192,releaseFreeMiB=5120,freeMiB=()=>os.freemem()/1048576,now=()=>Date.now(),onResult=()=>{},onError=()=>{}}={}){
  for(const value of [debounceMs,warmIdleMs,constrainedIdleMs,retainFreeMiB,releaseFreeMiB,...(idleMs===null?[]:[idleMs])])if(!Number.isFinite(value)||value<0)throw Error('Invalid idle policy');
  Object.assign(this,{builder,debounceMs,idleMs,warmIdleMs,constrainedIdleMs,retainFreeMiB,releaseFreeMiB,freeMiB,now,onResult,onError});this.pending=null;this.active=null;this.stopped=false;this.idleSince=this.now();this.revision=0;
 }
 request(mode='preview'){
  if(this.stopped)return;
  if(!['preview','final'].includes(mode))throw Error('Invalid build mode');
  this.revision++;
  clearTimeout(this.prepareTimer);this.builder.cancelWarmup?.();
  this.builder.cancelConvergence?.();
  this.builder.cancelObsoleteIO?.();
  this.pending=this.pending==='final'?'final':mode;
  clearTimeout(this.idleTimer);clearTimeout(this.timer);
  this.timer=setTimeout(()=>this.drain(),mode==='final'?0:this.debounceMs);
 }
 async drain(){
  if(this.active||!this.pending||this.stopped)return;
  const mode=this.pending,revision=this.revision;this.pending=null;
  this.active=(async()=>{
   try{const result=await this.builder.build(mode,{isSuperseded:()=>this.stopped||this.revision!==revision});this.onResult(result);
    if(result.status==='superseded'&&!this.pending&&!this.stopped)this.request(mode);
    else if(this.builder.needsConvergence?.())this.settle();
    else if(result.synctex&&this.builder.texEngine==='xelatex'&&(this.builder.config.route||'auto')==='auto')this.prepare(1000);
   }catch(e){this.onError(e);}
  })();
  await this.active;this.active=null;
  if(this.pending&&!this.stopped){clearTimeout(this.timer);this.timer=setTimeout(()=>this.drain(),this.debounceMs);}
  else if(!this.stopped){this.idleSince=this.now();if(this.idleMs>0)this.idleTimer=setTimeout(()=>this.checkIdle(),this.idleMs);}
 }
 prepare(delay){
  clearTimeout(this.prepareTimer);
  if(this.builder.warmupScheduleDelayMs)delay=this.builder.warmupScheduleDelayMs(delay);
  if(delay===null)return;
  this.prepareTimer=setTimeout(()=>{
   if(this.active||this.pending||this.stopped)return;
   let result;this.active=this.builder.warmup().then(r=>{result=r;this.onResult(r);}).catch(this.onError).finally(()=>{
    this.active=null;this.idleSince=this.now();
    if(this.pending)void this.drain();
    else {const retry=this.builder.warmupRetryDelayMs?.(result);if(retry!==null&&retry!==undefined&&!this.stopped)this.prepare(Math.max(1000,retry));}
   });
  },delay);
 }
 settle(){
  clearTimeout(this.prepareTimer);const revision=this.revision;
  this.prepareTimer=setTimeout(()=>{
   if(this.active||this.pending||this.stopped||!this.builder.needsConvergence?.())return;
   this.active=this.builder.converge({isSuperseded:()=>this.stopped||this.revision!==revision}).then(this.onResult).catch(this.onError).finally(()=>{
    this.active=null;this.idleSince=this.now();if(this.pending)void this.drain();
   });
  },this.builder.config.previewConvergenceDelayMs??1000);
 }
 async checkIdle(){
  if(this.active||this.pending||this.stopped||!this.builder.engine)return;
  const freeMiB=this.freeMiB(),idleForMs=this.now()-this.idleSince;
  if(freeMiB<this.releaseFreeMiB)return this.release('memory-pressure',{freeMiB,idleForMs});
  const benefitLimit=this.builder.previewIdleLimitMs?.()??Infinity;
  if(idleForMs>=benefitLimit)return this.release('preview-benefit-idle',{idleForMs,idleLimitMs:benefitLimit});
  const limit=this.idleMs===null?(freeMiB>=this.retainFreeMiB?this.warmIdleMs:this.constrainedIdleMs):this.idleMs;
  if(limit>0&&idleForMs>=limit)return this.release(this.idleMs===null?'adaptive-idle':'fixed-idle',{freeMiB,idleForMs,idleLimitMs:limit});
 }
 async release(reason='manual',details={}){
  if(this.active||this.pending||this.stopped||!this.builder.engine)return;
  const start=this.now();let released=false;
  if(['preview-benefit-idle','memory-pressure'].includes(reason))this.builder.notePreviewIdle?.();
  this.active=this.builder.close();try{await this.active;released=true;}catch(e){this.onError(e);}finally{this.active=null;}
  if(released)this.onResult({status:'engine-released',reason,elapsedMs:this.now()-start,...details});
  if(this.pending)this.timer=setTimeout(()=>this.drain(),this.debounceMs);
 }
 async stop(){this.stopped=true;this.pending=null;clearTimeout(this.timer);clearTimeout(this.idleTimer);clearTimeout(this.prepareTimer);this.builder.cancelConvergence?.();this.builder.cancelWarmup?.();await this.active;await this.builder.close();}
}

function watch(config,{onResult=r=>console.log(JSON.stringify(r)),onError=e=>console.error(e.message)}={}){
 const builder=new SmartBuild(config),scheduler=new BuildScheduler(builder,{...config.watch,onResult,onError});
 const watchers=[];let stopped=false;
 const stop=async()=>{if(stopped)return;stopped=true;for(const w of watchers)w.close();clearInterval(memoryTimer);await scheduler.stop();};
 // Hidden/generated inputs are ignored by SmartBuild; spurious events are cheap cache hits.
 watchers.push(fs.watch(builder.root,{recursive:true},()=>scheduler.request()));
 const commandFile=path.join(builder.state,'request.json');let lastCommand;
 watchers.push(fs.watch(builder.state,(event,name)=>{
  if(String(name)!=='request.json')return;
  try{const command=JSON.parse(fs.readFileSync(commandFile));
   if(command.id===undefined||command.id===lastCommand)return;
   if(!['preview','final','stop'].includes(command.mode))throw Error('Invalid request.json mode');
   lastCommand=command.id;if(command.mode==='stop')void stop();else scheduler.request(command.mode);
  }catch(e){if(e.code!=='ENOENT'&&!(e instanceof SyntaxError))onError(e);}
 }));
 for(const w of watchers)w.on('error',onError);
 // Release idle memory before the job protector's 4 GiB free-memory threshold.
 const memoryTimer=setInterval(()=>void scheduler.checkIdle(),5000);
 scheduler.request();
 return {builder,scheduler,stop,commandFile};
}
module.exports={BuildScheduler,watch};
if(require.main===module||(process.argv[1]&&path.resolve(process.argv[1])===__filename)){
 if(process.env.TEXYON_BOUNDED_JOB!=='1')throw Error('Run using bounded-runner.exe');
 const service=watch(JSON.parse(fs.readFileSync(process.argv[2])));
 console.log(JSON.stringify({status:'watching',commandFile:service.commandFile}));
 for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>void service.stop());
}
