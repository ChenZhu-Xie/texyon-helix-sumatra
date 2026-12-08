const path=require('node:path');
const {Worker}=require('node:worker_threads');
// One worker and one job per builder. Idle workers expire; no task queue can
// accumulate whole-project buffers behind a compiler.
class IOTask {
 constructor(){this.sequence=0;}
 async run(op,args,{cancellable=false}={}){
  if(this.closing)await this.closing;
  if(this.pending)throw Error('Concurrent I/O tasks are not allowed');
  clearTimeout(this.idleTimer);
  if(!this.worker){
   const worker=this.worker=new Worker(path.join(__dirname,'io-worker.cjs'),{resourceLimits:{maxOldGenerationSizeMb:128}});
   worker.on('message',message=>{
    if(this.worker!==worker||!this.pending||message.id!==this.pending.id)return;
    const pending=this.pending;this.pending=null;clearTimeout(pending.timer);worker.unref();
    this.idleTimer=setTimeout(()=>void this.close(),2000);this.idleTimer.unref();
    if(message.error||Atomics.load(pending.cancelFlag,0)){
     const error=Error(message.error?.message||'Obsolete I/O task');error.code=Atomics.load(pending.cancelFlag,0)?'IO_CANCELLED':message.error?.code;error.op=pending.op;error.io=message.error?.io;pending.reject(error);
    }else pending.resolve(message.result);
   });
   const failed=error=>{if(this.worker!==worker)return;this.worker=null;if(this.pending){const p=this.pending;this.pending=null;clearTimeout(p.timer);p.reject(error);}};
   worker.on('error',failed);worker.on('exit',code=>failed(Error('I/O worker exited '+code)));
  }
  const worker=this.worker;worker.ref();const id=++this.sequence;
  return new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>void this.close(Error('I/O task timed out')),120000);
   const cancelFlag=new Int32Array(new SharedArrayBuffer(4));this.pending={id,op,resolve,reject,timer,cancelFlag,cancellable};
   try{worker.postMessage({id,op,args,cancelBuffer:cancelFlag.buffer});}catch(error){this.pending=null;clearTimeout(timer);worker.unref();reject(error);void this.close();}
  });
 }
 cancel(){if(!this.pending?.cancellable)return false;Atomics.store(this.pending.cancelFlag,0,1);return true;}
 async close(error=Error('I/O worker closed')){
  clearTimeout(this.idleTimer);const worker=this.worker;this.worker=null;
  if(this.pending){const p=this.pending;this.pending=null;clearTimeout(p.timer);p.reject(error);}
  if(worker){
   const closing=this.closing=worker.terminate();
   try{await closing;}finally{if(this.closing===closing)this.closing=null;}
  }else if(this.closing)await this.closing;
 }
}
module.exports={IOTask};
