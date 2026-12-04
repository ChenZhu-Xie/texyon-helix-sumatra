const fs=require('node:fs'),path=require('node:path'),net=require('node:net');
const {spawn}=require('node:child_process');const {SmartBuild}=require('./smart-build.cjs');
if(process.env.TEXYON_BOUNDED_JOB!=='1')throw Error('Use bounded runner');
const config=JSON.parse(fs.readFileSync(process.argv[2]));let builder,previousMode,queue=Promise.resolve(),warmupTimer,stopping=false;
let lastUse=Date.now(),busy=0;
function run(exe,args,cwd){return new Promise((resolve,reject)=>{const p=spawn(exe,args,{cwd,windowsHide:true,stdio:'ignore'});p.once('error',reject);p.once('exit',c=>c===0?resolve():reject(Error(exe+' exited '+c)));});}
const server=net.createServer(socket=>{
 let data='';socket.on('data',chunk=>{data+=chunk;if(data.length>65536){socket.destroy();return;}if(!data.includes('\n'))return;
  socket.removeAllListeners('data');let request;try{request=JSON.parse(data);}catch{socket.end(JSON.stringify({error:'Invalid request'}));return;}
  clearTimeout(warmupTimer);builder?.cancelWarmup();
  busy++;const task=queue.then(async()=>{
   if(request.stop){stopping=true;if(builder)await builder.close();server.close();return {status:'stopped'};}
   const mode=JSON.parse(fs.readFileSync(config.modeFile)).mode;
   if(!['hybrid','latexmk','texyon'].includes(mode))throw Error('Invalid build mode');
   if(previousMode!==mode){if(builder)await builder.close();builder=null;previousMode=mode;}
   const engine=config.engine||'xelatex';
   if(mode==='latexmk'){
    if(builder)await builder.close();
    await run('latexmk.exe',[{xelatex:'-xelatex',pdflatex:'-pdf',lualatex:'-lualatex'}[engine],'-interaction=nonstopmode','-halt-on-error','-file-line-error','-synctex=1',config.primary],config.root);
    return {output:path.join(config.root,config.primary.replace(/\.tex$/,'.pdf')),synctex:true,mode};
   }
   if(!builder)builder=new SmartBuild({...config,unifiedOutput:mode==='hybrid'});
   const result=await builder.build(mode==='hybrid'&&request.jump?'final':'preview');if(result.status==='superseded')throw Error('Source changed; save again');
   return {...result,synctex:result.synctex===true,mode};
  }).finally(()=>{busy--;lastUse=Date.now();});queue=task.catch(()=>{});task.then(r=>{
   socket.end(JSON.stringify(r));
   if(!stopping&&!busy&&previousMode==='hybrid'&&(config.engine||'xelatex')==='xelatex')warmupTimer=setTimeout(()=>{
    if(busy||stopping)return;
    const current=builder;busy++;
    const warm=queue.then(()=>current.warmup()).catch(e=>console.error('Preview warmup: '+e.message)).finally(()=>busy--);
    queue=warm;
   },config.previewWarmupDelayMs??1000);
  },e=>socket.end(JSON.stringify({error:e.message})));
 });socket.on('error',()=>{});
});
server.on('error',e=>{console.error(e.message);process.exitCode=1;});server.listen(config.pipe);
setInterval(()=>{const free=require('node:os').freemem()/1048576;
 const idleMs=Math.min(free>=8192?1800000:300000,builder?.previewIdleLimitMs()??Infinity);
 if(!busy&&builder?.engine&&(free<5120||Date.now()-lastUse>idleMs)){busy++;queue=queue.then(()=>{builder.notePreviewIdle();return builder.close();}).finally(()=>busy--).catch(e=>console.error(e.message));}
},5000).unref();
