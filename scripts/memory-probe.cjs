const path=require('node:path'),{spawn}=require('node:child_process');
// One line in/out, one active query, no queue or retained project buffers.
class MemoryProbe {
 async query(pid){
  if(this.closing)await this.closing;
  if(this.pending)throw Error('Concurrent memory queries are not allowed');
  if(!this.child){
   const child=this.child=spawn(path.resolve(__dirname,'../.runtime/bounded-runner.exe'),['memory-stream'],{windowsHide:true,stdio:['pipe','pipe','ignore']});let buffer='';
   child.stdout.setEncoding('utf8');child.stdout.on('data',chunk=>{
    if(this.child!==child)return;buffer+=chunk;if(buffer.length>4096){this.close(Error('Invalid memory response'));return;}
    const end=buffer.indexOf('\n');if(end<0)return;const line=buffer.slice(0,end);buffer=buffer.slice(end+1);
    const pending=this.pending;if(!pending){this.close(Error('Unexpected memory response'));return;}
    this.pending=null;clearTimeout(pending.timer);
    try{const data=JSON.parse(line);if(data.error)throw Error(data.error);pending.resolve(data);}catch(error){pending.reject(error);}
   });
   const failed=error=>{if(this.child===child)this.close(error);};
   child.once('error',failed);child.once('exit',code=>failed(Error('Memory sampler exited '+code)));child.stdin.on('error',failed);
  }
  return new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>this.close(Error('Memory sampling timed out')),1500);this.pending={resolve,reject,timer};this.child.stdin.write(String(pid)+'\n');
  });
 }
 async close(error=Error('Memory sampler closed')){
  const child=this.child;this.child=null;
  if(this.pending){const p=this.pending;this.pending=null;clearTimeout(p.timer);p.reject(error);}
  if(child){
   const closing=this.closing=new Promise(resolve=>{child.once('close',resolve);child.stdin.destroy();child.kill();});
   try{await closing;}finally{if(this.closing===closing)this.closing=null;}
  }else if(this.closing)await this.closing;
 }
}
module.exports={MemoryProbe};
