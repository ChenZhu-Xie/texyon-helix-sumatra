const fs=require('node:fs'),path=require('node:path'),net=require('node:net'),assert=require('node:assert/strict');
const {SmartBuild}=require('./smart-build.cjs');
const out=path.resolve(__dirname,'../.runtime/stale-preview-'+Date.now()),root=path.join(out,'src');fs.mkdirSync(root,{recursive:true});
const main=path.join(root,'main.tex'),source=n=>String.raw`\documentclass{article}\begin{document}Revision${n}.\label{first} Ref \ref{first}.\end{document}`;
fs.writeFileSync(main,source(0));const modeFile=path.join(out,'mode.json'),pipe='\\\\.\\pipe\\stale-preview-'+process.pid;
fs.writeFileSync(modeFile,JSON.stringify({mode:'hybrid'}));const config=path.join(out,'config.json');
fs.writeFileSync(config,JSON.stringify({root,primary:'main.tex',output:path.join(out,'result.pdf'),previewConvergence:'blocking',pipe,modeFile,previewWarmupDelayMs:60000,previewPolicy:{paybackEdits:10000,minSavingMs:0,minSavingRatio:0,projectPreparationLimit:100,projectPreparationLimitMs:1000000}}));
const originalBuild=SmartBuild.prototype.build,originalRequest=SmartBuild.prototype.request;let builder,gate,release,held=false,ops=[],builds=[];
SmartBuild.prototype.build=async function(...args){builder=this;const result=await originalBuild.apply(this,args);builds.push({requested:args[0],...result,engineOps:ops.filter(op=>['compile','fullPass','export'].includes(op))});return result;};
SmartBuild.prototype.request=async function(message){
 if(!this.warming)ops.push(message.op);
 const response=await originalRequest.call(this,message);
 if(!this.warming&&message.op===(gate==='compile-error'?'compile':gate)&&!held){
  held=true;await new Promise(resolve=>release=resolve);
  if(gate==='compile-error')throw Error('Stale request failed');
  if(gate==='fullPass')return {...response,rerun:true};
 }
 return response;
};
process.argv[2]=config;require('./helix-build-service.cjs');
const request=data=>new Promise((resolve,reject)=>{let response='';const s=net.connect(pipe,()=>s.write(JSON.stringify(data)+'\n'));s.on('data',b=>response+=b);s.on('error',reject);s.on('end',()=>{try{const r=JSON.parse(response);if(r.error)throw Error(r.error);resolve(r);}catch(e){reject(e);}});});
const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function until(test){const start=Date.now();while(!test()){if(Date.now()-start>20000)throw Error('Timed out '+gate);await delay(5);}}
const rows=[];
(async()=>{try{
 await delay(50);await request({});
 for(const [index,stage]of ['compile','fullPass','export','compile-error'].entries()){
  await builder.build('final');assert.equal((await builder.warmup()).status,'warmup-ready');const saved=fs.readFileSync(builder.output),resident=builder.engine;
  gate=stage;held=false;release=null;ops=[];builds=[];fs.writeFileSync(main,source(index+1));
  const first=request({});await until(()=>release);const wantsJump=stage!=='fullPass',latest=stage==='fullPass'?index+101:index+1;
  if(!wantsJump)fs.writeFileSync(main,source(latest));
  const joined=request({jump:wantsJump});await delay(30);
  assert.deepEqual(fs.readFileSync(builder.output),saved,'Held preview has not replaced native PDF');release();
  const responses=await Promise.all([first,joined]);const stale=builds.find(x=>x.status==='superseded');
  assert.equal(stale?.reason,'newer-request');assert.equal(stale.stage,stage==='compile-error'?'error':'after-'+stage);
  const engineOps=stale.engineOps;
  assert.deepEqual(engineOps,{compile:['compile'],'compile-error':['compile'],fullPass:['compile','fullPass'],export:['compile','fullPass','export']}[stage]);
  assert.ok(responses.every(x=>x.synctex===wantsJump&&x.coalescedRequests===2));assert.equal(responses[0].output,responses[1].output);
  if(!wantsJump){assert.equal(builder.engine,resident);assert.equal(responses[0].referenceStatus,'converged');assert.ok(responses[0].passes>=1);}
  assert.match(require('node:child_process').execFileSync('pdftotext',[responses[0].output,'-'],{encoding:'utf8',windowsHide:true}),new RegExp('Revision'+latest));
  rows.push({stage,skippedAt:stale.stage,engineOps,coalescedRequests:responses[0].coalescedRequests,synctex:wantsJump,newestPreviewReused:!wantsJump});gate=null;
 }
 // No callback flag is injected into production: actual pipe arrivals advanced
 // SaveQueue's revision above. A final request must still complete native work.
 let older=false;fs.writeFileSync(main,source(5));const native=await builder.build('final',{isSuperseded:()=>older=true});
 assert.match(native.backend,/latexmk/);assert.equal(native.synctex,true);assert.equal(older,false,'Native builds do not consult preview cancellation');
 fs.writeFileSync(path.join(out,'results.json'),JSON.stringify({rows,nativeCompleted:true},null,2));
 console.log('PASS real pipe supersession at compile/fullPass/export, no stale publication, jump and native completion '+out);
}finally{release?.();await request({stop:true});SmartBuild.prototype.build=originalBuild;SmartBuild.prototype.request=originalRequest;}})().catch(e=>{console.error(e);process.exitCode=1;});
