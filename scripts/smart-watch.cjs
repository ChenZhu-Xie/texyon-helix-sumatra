const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {SmartBuild}=require('./smart-build.cjs');

// At most one active build and one pending request. Final dominates preview.
class BuildScheduler {
 constructor(builder,{debounceMs=300,idleMs=300000,onResult=()=>{},onError=()=>{}}={}){
  Object.assign(this,{builder,debounceMs,idleMs,onResult,onError});this.pending=null;this.active=null;this.stopped=false;
 }
 request(mode='preview'){
  if(this.stopped)return;
  if(!['preview','final'].includes(mode))throw Error('Invalid build mode');
  this.pending=this.pending==='final'?'final':mode;
  clearTimeout(this.idleTimer);clearTimeout(this.timer);
  this.timer=setTimeout(()=>this.drain(),mode==='final'?0:this.debounceMs);
 }
 async drain(){
  if(this.active||!this.pending||this.stopped)return;
  const mode=this.pending;this.pending=null;
  this.active=(async()=>{
   try{const result=await this.builder.build(mode);this.onResult(result);
    if(result.status==='superseded')this.request(mode);
   }catch(e){this.onError(e);}
  })();
  await this.active;this.active=null;
  if(this.pending&&!this.stopped){clearTimeout(this.timer);this.timer=setTimeout(()=>this.drain(),this.debounceMs);}
  else if(this.idleMs>0&&!this.stopped)this.idleTimer=setTimeout(()=>this.release(),this.idleMs);
 }
 async release(){
  if(this.active||this.pending||this.stopped||!this.builder.engine)return;
  this.active=this.builder.close();try{await this.active;}catch(e){this.onError(e);}finally{this.active=null;}
  this.onResult({status:'engine-released'});
  if(this.pending)this.timer=setTimeout(()=>this.drain(),this.debounceMs);
 }
 async stop(){this.stopped=true;this.pending=null;clearTimeout(this.timer);clearTimeout(this.idleTimer);await this.active;await this.builder.close();}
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
 const memoryTimer=setInterval(()=>{if(os.freemem()<5*1024**3)void scheduler.release();},5000);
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
