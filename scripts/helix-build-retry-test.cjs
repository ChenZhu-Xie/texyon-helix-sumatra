const fs=require('node:fs'),path=require('node:path'),net=require('node:net'),assert=require('node:assert/strict');
const {SmartBuild}=require('./smart-build.cjs');
const out=path.resolve(__dirname,'../.runtime/service-retry-'+Date.now()),root=path.join(out,'src');fs.mkdirSync(root,{recursive:true});
fs.writeFileSync(path.join(root,'main.tex'),String.raw`\documentclass{article}\begin{document}RetryAAAA.\end{document}`);
const modeFile=path.join(out,'mode.json'),pipe='\\\\.\\pipe\\service-retry-'+process.pid;fs.writeFileSync(modeFile,JSON.stringify({mode:'hybrid'}));
const config=path.join(out,'config.json');fs.writeFileSync(config,JSON.stringify({root,primary:'main.tex',output:path.join(out,'result.pdf'),pipe,modeFile,previewWarmupDelayMs:50,previewPolicy:{cooldownMs:50}}));
const requestOriginal=SmartBuild.prototype.request,warmOriginal=SmartBuild.prototype.warmup,events=[];let inject=true,builder;
SmartBuild.prototype.request=async function(message){
 if(this.warming&&message.op==='compile'&&inject){inject=false;await new Promise(resolve=>this.engine.process.once('exit',resolve));throw Error('Injected first cold preparation stall');}
 return requestOriginal.call(this,message);
};
SmartBuild.prototype.warmup=async function(){builder=this;const start=Date.now(),result=await warmOriginal.call(this);events.push({start,end:Date.now(),...result});return result;};
process.argv[2]=config;require('./helix-build-service.cjs');
const request=data=>new Promise((resolve,reject)=>{let response='';const s=net.connect(pipe,()=>s.write(JSON.stringify(data)+'\n'));s.on('data',b=>response+=b);s.on('error',reject);s.on('end',()=>{try{const r=JSON.parse(response);if(r.error)throw Error(r.error);resolve(r);}catch(e){reject(e);}});});
const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function until(test){const start=Date.now();while(!test()){if(Date.now()-start>30000)throw Error('Timed out: '+JSON.stringify(events));await delay(20);}}
(async()=>{try{
 await delay(50);const initial=await request({}),bytes=fs.readFileSync(initial.output);
 await until(()=>events.length>=1);assert.equal(events[0].reason,'preview-timeout-cooldown');assert.equal(builder.engine,null);assert.deepEqual(fs.readFileSync(initial.output),bytes);
 await until(()=>events.length>=2);assert.equal(events[1].status,'warmup-ready');assert.ok(events[1].start>=events[0].end+50);
 assert.equal(builder.performancePolicy.state.timeouts,1);assert.ok(builder.performancePolicy.state.debtMs>=events[0].end-events[0].start-100);
 assert.deepEqual(fs.readFileSync(initial.output),bytes,'Idle preparation must not export another PDF');
 await delay(1200);assert.equal(events.length,2,'A successful retry must not start another preparation loop');
 fs.writeFileSync(path.join(root,'main.tex'),String.raw`\documentclass{article}\begin{document}RetryBBBB.\end{document}`);
 const preview=await request({});assert.equal(preview.backend,'texyon');assert.equal(preview.referenceStatus,'provisional');assert.equal(preview.requiresConvergence,true);
 console.log('PASS real timeout -> idle retry without another save -> immediate provisional preview '+out);
 fs.writeFileSync(path.join(out,'results.json'),JSON.stringify({events,preview,policy:builder.performancePolicy.state},null,2));
}finally{await request({stop:true});SmartBuild.prototype.request=requestOriginal;SmartBuild.prototype.warmup=warmOriginal;}})().catch(e=>{console.error(e);process.exitCode=1;});
