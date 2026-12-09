const fs=require('node:fs'),path=require('node:path'),net=require('node:net'),assert=require('node:assert/strict'),{execFileSync}=require('node:child_process');
const {SmartBuild}=require('./smart-build.cjs');
if(process.env.TEXYON_BOUNDED_JOB!=='1')throw Error('Use bounded runner');
const out=path.resolve(__dirname,'../.runtime/deferred-service-'+Date.now()),root=path.join(out,'src');fs.mkdirSync(root,{recursive:true});
const main=path.join(root,'main.tex'),source=n=>String.raw`\documentclass{article}\usepackage[backend=biber]{biblatex}\addbibresource{refs.bib}\begin{document}Service${n}. Ref \ref{first}.\section{Target}\label{first}\cite{one}\printbibliography\end{document}`;
fs.writeFileSync(main,source('AAAA'));const bib=path.join(root,'refs.bib');fs.writeFileSync(bib,'@book{one,author={Author, Alice},title={TitleAAAA},year={2020}}');
const pipe='\\\\.\\pipe\\deferred-service-'+process.pid,modeFile=path.join(out,'mode.json'),config=path.join(out,'config.json');fs.writeFileSync(modeFile,JSON.stringify({mode:'hybrid'}));
fs.writeFileSync(config,JSON.stringify({root,primary:'main.tex',output:path.join(out,'result.pdf'),pipe,modeFile,previewWarmupDelayMs:60000,previewConvergenceDelayMs:100,previewPolicy:{paybackEdits:10000,minSavingMs:0,minSavingRatio:0,poorSamples:100}}));
const build=SmartBuild.prototype.build;let b;const events=[],rows=[];
SmartBuild.prototype.build=async function(mode,...args){b=this;const result=await build.call(this,mode,...args);events.push({mode,...result});return result;};
process.argv[2]=config;require('./helix-build-service.cjs');
const request=data=>new Promise((resolve,reject)=>{let response='';const socket=net.connect(pipe,()=>socket.write(JSON.stringify(data)+'\n'));socket.on('data',bytes=>response+=bytes);socket.on('error',reject);socket.on('end',()=>{try{const result=JSON.parse(response);if(result.error)throw Error(result.error);resolve(result);}catch(error){reject(error);}});});
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(test){const start=Date.now();while(!test()){if(Date.now()-start>30000)throw Error('Timed out');await wait(5);}}
const text=file=>execFileSync('pdftotext',[file,'-'],{encoding:'utf8',windowsHide:true});
(async()=>{try{
 await wait(50);await request({});assert.equal((await b.warmup()).status,'warmup-ready');const resident=b.engine;
 fs.writeFileSync(main,source('BBBB'));const quick=await request({});assert.equal(quick.convergence,'pending');assert.equal(quick.passes,0);assert.match(text(quick.output),/ServiceBBBB/);
 await until(()=>events.some(e=>e.status==='converged'));assert.equal(b.previewStatus().convergence,'converged');assert.equal(b.engine,resident);assert.equal((await request({})).convergence,'converged');
 rows.push({case:'service-automatic-settle',previewPending:true,finalConverged:true});
 // Hold the real response to make a pending native fullPass deterministic.
 // Real pipe arrivals cancel this background task; merged saves choose latest.
 let begun,release;const began=new Promise(resolve=>begun=resolve),originalRequest=b.request.bind(b);let held=false;
 b.request=async m=>{const response=await originalRequest(m);if(b.runMode==='settle'&&m.op==='fullPass'&&!held){held=true;begun();await new Promise(resolve=>release=resolve);}return response;};
 fs.writeFileSync(main,source('CCCC'));assert.equal((await request({})).convergence,'pending');await began;
 fs.writeFileSync(main,source('DDDD'));const clients=Array.from({length:6},()=>request({}));await wait(30);assert.equal(b.convergenceCancelled,true);release();const latest=await Promise.all(clients);b.request=originalRequest;
 assert.ok(latest.every(r=>r.coalescedRequests===6&&r.convergence==='pending'));assert.equal(b.engine,resident);assert.match(text(latest[0].output),/ServiceDDDD/);assert.doesNotMatch(text(latest[0].output),/ServiceCCCC/);
 await until(()=>b.previewStatus().convergence==='converged');
 const beforeFinal=b.performancePolicy.state.convergenceMs;assert.ok(beforeFinal>0);const jump=await request({jump:true});assert.equal(jump.synctex,true);assert.ok(fs.existsSync(jump.output.replace('.pdf','.synctex.gz')));
 rows.push({case:'background-preempted-by-six-saves',latestValidated:true,engineReused:true,finalSynctex:true});
 // Native bibliography rebuild still returns one current PDF directly.
 fs.writeFileSync(bib,'@book{one,author={Author, Alice},title={TitleBBBB},year={2020}}');const bibliography=await request({});assert.match(bibliography.backend,/latexmk/);assert.match(text(bibliography.output),/TitleBBBB/);assert.doesNotMatch(text(bibliography.output),/TitleAAAA/);assert.equal(b.pendingPreview,null);
 fs.writeFileSync(modeFile,JSON.stringify({mode:'texyon'}));await assert.rejects(request({jump:true}),/cannot provide SyncTeX/);
 // Supply bibliography only to demonstrate pure-mode provisional status; it
 // never claims native bibliography validation even after internal convergence.
 fs.copyFileSync(path.join(b.nativeWork,'main.bbl'),path.join(root,'main.bbl'));const pure=await request({});assert.equal(pure.referenceStatus,'supplied-bibliography-not-validated');assert.equal(pure.convergence,'pending');
 await until(()=>b.previewStatus().convergence==='converged');assert.equal((await request({})).referenceStatus,'supplied-bibliography-not-validated');
 rows.push({case:'bibliography-and-pure-mode',nativeBibliographyCurrent:true,pureJumpRefused:true,pureBibliographyUnvalidated:true});
 console.log('PASS actual pipe preview/settle, merged saves preempt background, current bibliography and pure-mode status '+out);
}finally{await request({stop:true});SmartBuild.prototype.build=build;fs.writeFileSync(path.join(out,'results.json'),JSON.stringify({rows},null,2));}})().catch(error=>{console.error(error);process.exitCode=1;});
