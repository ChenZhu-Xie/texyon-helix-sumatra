// One active save and one merged pending batch. Every client gets the newest
// completed batch; a jump requirement survives subsequent ordinary saves.
class SaveQueue {
 constructor(run,onIdle=()=>{}){this.run=run;this.onIdle=onIdle;this.pending=null;this.active=false;this.closed=false;this.idleWaiters=[];this.revision=0;}
 get busy(){return this.active||!!this.pending;}
 enqueue(request={}){
  if(this.closed)return Promise.reject(Error('Build service is stopping'));
  this.revision++;
  const result=new Promise((resolve,reject)=>{
   if(!this.pending)this.pending={jump:false,waiters:[]};
   this.pending.jump||=!!request.jump;this.pending.waiters.push({resolve,reject});
  });
  queueMicrotask(()=>void this.drain());return result;
 }
 async drain(){
  if(this.active||!this.pending)return;this.active=true;
  try{
   while(this.pending){
    const batch=this.pending,revision=this.revision;this.pending=null;let result,error;
    try{result=await this.run({jump:batch.jump},{isSuperseded:()=>this.revision!==revision});}catch(e){error=e;}
    if(this.pending){
     this.pending.jump||=batch.jump;this.pending.waiters=batch.waiters.concat(this.pending.waiters);
     continue;
    }
    for(const client of batch.waiters)error?client.reject(error):client.resolve({...result,coalescedRequests:batch.waiters.length});
   }
  }finally{
   this.active=false;
   for(const resolve of this.idleWaiters.splice(0))resolve();
   if(!this.closed)this.onIdle();
  }
 }
 close(){this.closed=true;return this.busy?new Promise(resolve=>this.idleWaiters.push(resolve)):Promise.resolve();}
}
module.exports={SaveQueue};
