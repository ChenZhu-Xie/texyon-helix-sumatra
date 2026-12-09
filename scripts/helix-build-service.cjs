const fs=require('node:fs'),path=require('node:path'),net=require('node:net');
const {spawn}=require('node:child_process');const {SmartBuild}=require('./smart-build.cjs');
const {SaveQueue}=require('./save-queue.cjs');
if(process.env.TEXYON_BOUNDED_JOB!=='1')throw Error('Use bounded runner');
const config=JSON.parse(fs.readFileSync(process.argv[2]));let builder,previousMode,queue=Promise.resolve(),warmupTimer,stopping=false;
let lastUse=Date.now(),busy=0;
function run(exe,args,cwd){return new Promise((resolve,reject)=>{const p=spawn(exe,args,{cwd,windowsHide:true,stdio:'ignore'});p.once('error',reject);p.once('exit',c=>c===0?resolve():reject(Error(exe+' exited '+c)));});}
function exclusive(fn){const task=queue.then(fn);queue=task.catch(()=>{});return task;}
function prepare(delay=config.previewWarmupDelayMs??1000){
 clearTimeout(warmupTimer);
 if(!stopping&&!saves.busy&&!busy&&builder?.needsConvergence()){
  const current=builder,revision=saves.revision;
  warmupTimer=setTimeout(()=>{
   if(stopping||saves.busy||busy)return;
   busy++;exclusive(()=>current.converge({isSuperseded:()=>stopping||saves.revision!==revision||builder!==current})).then(r=>{console.log(JSON.stringify(r));}).catch(e=>console.error('Preview convergence: '+e.message)).finally(()=>busy--);
  },config.previewConvergenceDelayMs??1000);return;
 }
 if(stopping||saves.busy||busy||previousMode!=='hybrid'||(config.engine||'xelatex')!=='xelatex')return;
 delay=builder.warmupScheduleDelayMs(delay);if(delay===null)return;
 warmupTimer=setTimeout(()=>{
  if(stopping||saves.busy||busy)return;
  const current=builder;busy++;let result;
  exclusive(()=>current.warmup()).then(r=>{result=r;}).catch(e=>console.error('Preview warmup: '+e.message)).finally(()=>{
   busy--;const retry=current.warmupRetryDelayMs(result);if(retry!==null)prepare(Math.max(1000,retry));
  });
 },delay);
}
const saves=new SaveQueue((request,control)=>exclusive(async()=>{
 const mode=JSON.parse(fs.readFileSync(config.modeFile)).mode;
 if(!['hybrid','latexmk','texyon'].includes(mode))throw Error('Invalid build mode');
 if(mode==='texyon'&&request.jump)throw Error('Pure TeXyoN cannot provide SyncTeX; select hybrid or latexmk for jumping');
 if(previousMode!==mode){if(builder)await builder.close();builder=null;previousMode=mode;}
 const engine=config.engine||'xelatex';
 if(mode==='latexmk'){
  if(builder)await builder.close();
  await run('latexmk.exe',[{xelatex:'-xelatex',pdflatex:'-pdf',lualatex:'-lualatex'}[engine],'-interaction=nonstopmode','-halt-on-error','-file-line-error','-synctex=1',config.primary],config.root);
  return {output:path.join(config.root,config.primary.replace(/\.tex$/,'.pdf')),synctex:true,mode};
 }
 if(!builder)builder=new SmartBuild({...config,unifiedOutput:mode==='hybrid'});
 const result=await builder.build(mode==='hybrid'&&request.jump?'final':'preview',control);if(result.status==='superseded')throw Error('Source changed; save again');
 return {...result,synctex:result.synctex===true,mode};
}).finally(()=>{lastUse=Date.now();}),()=>prepare());
let stopTask;
const server=net.createServer(socket=>{
 let data='';socket.on('data',chunk=>{data+=chunk;if(data.length>65536){socket.destroy();return;}if(!data.includes('\n'))return;
  socket.removeAllListeners('data');let request;try{request=JSON.parse(data);if(!request||typeof request!=='object'||Array.isArray(request))throw Error('Invalid request');}catch{socket.end(JSON.stringify({error:'Invalid request'}));return;}
  clearTimeout(warmupTimer);builder?.cancelConvergence();builder?.cancelWarmup();
  let task;
  if(request.stop){stopping=true;task=stopTask??=(async()=>{await saves.close();return exclusive(async()=>{if(builder)await builder.close();server.close();return {status:'stopped'};});})();}
  else {task=saves.enqueue(request);builder?.cancelObsoleteIO();}
  task.then(r=>socket.end(JSON.stringify(r)),e=>socket.end(JSON.stringify({error:e.message})));
 });socket.on('error',()=>{});
});
server.on('error',e=>{console.error(e.message);process.exitCode=1;});server.listen(config.pipe);
setInterval(()=>{const free=require('node:os').freemem()/1048576;
 const idleMs=Math.min(free>=8192?1800000:300000,builder?.previewIdleLimitMs()??Infinity);
 if(!stopping&&!saves.busy&&!busy&&builder?.engine&&(free<5120||Date.now()-lastUse>idleMs)){busy++;exclusive(()=>{builder.notePreviewIdle();return builder.close();}).finally(()=>busy--).catch(e=>console.error(e.message));}
},5000).unref();
