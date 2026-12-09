// Actual persistent Helix save service, disposable sources, serial measurements.
const fs=require('node:fs'),path=require('node:path'),net=require('node:net');
const {execFileSync}=require('node:child_process');
const {performance}=require('node:perf_hooks');
const crypto=require('node:crypto');
const repo=path.resolve(__dirname,'..'),runtime=path.join(repo,'.runtime');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
function disposable(p){const r=path.relative(runtime,path.resolve(p));if(!r||r.startsWith('..')||path.isAbsolute(r))throw Error('Use a disposable .runtime subdirectory');}
const aux=/\.(aux|bbl|bcf|blg|log|fls|fdb_latexmk|xdv|synctex(?:\.gz)?|toc|out|lof|lot|thm|run\.xml|pdf)$/i;
function copySource(source,target){fs.cpSync(source,target,{recursive:true,filter:f=>{const n=path.basename(f);return !n.startsWith('.')&&!['tmp','build','LOCAL_APPDATA_FONTCONFIG_CACHE'].includes(n)&&(!aux.test(n)||(/\.pdf$/i.test(n)&&n!=='njuthesis-sample.pdf'));}});}
function bibliography(title='BenchAlphaAAAA') {return `@book{benchalpha,author={Benchmark, Alice},title={${title}},year={2020}}\n@book{benchbeta,author={Benchmark, Bob},title={BenchBetaTitle},year={2021}}\n`;}
function shortSource(){
 const paragraphs=Array.from({length:8},(_,i)=>`Paragraph ${i+1}. `+('A reproducible article contains equations, references and ordinary prose. '.repeat(5))+'\\par\n').join('');
 return String.raw`\documentclass{article}
\usepackage[backend=biber]{biblatex}
\addbibresource{mode-bench.bib}
\newcommand{\BenchGlobal}{GlobalAAAA}
\begin{document}
\section{Beginning}
\noindent BENCHSTARTAAAA\par\BenchGlobal\par
% INSERT-START
`+paragraphs+String.raw`\clearpage\section{Middle}
\noindent BENCHMIDDLEAAAA\par
% INSERT-MIDDLE
`+paragraphs+String.raw`\clearpage\section{End}
`+paragraphs+String.raw`\noindent BENCHENDAAAA\par
% INSERT-END
\nocite{benchalpha}
\printbibliography
\end{document}
`;
}
function prepare(base,out){
 disposable(out);fs.mkdirSync(out,{recursive:true});
 for(const sample of ['short-pdflatex','short-xelatex','thesis-xelatex']){
  const root=path.join(out,sample);fs.mkdirSync(root);
  let tex,primary;
  if(sample.startsWith('thesis')){
   copySource(base,root);primary='njuthesis-sample.tex';tex=fs.readFileSync(path.join(root,primary),'utf8');
   for(const p of ['START','MIDDLE','END'])if(!tex.includes(`BENCH${p}AAAA`))throw Error('Use the previously compared thesis source');
   tex=tex.replace('\\begin{document}','\\addbibresource{mode-bench.bib}\n\\newcommand{\\BenchGlobal}{GlobalAAAA}\n\\begin{document}');
   tex=tex.replace('BENCHSTARTAAAA\\par','BENCHSTARTAAAA\\par\\BenchGlobal\\par\n% INSERT-START');
   tex=tex.replace('BENCHMIDDLEAAAA\\par','BENCHMIDDLEAAAA\\par\n% INSERT-MIDDLE');
   tex=tex.replace('BENCHENDAAAA\\par','BENCHENDAAAA\\par\n% INSERT-END');
   tex=tex.replace('\\printbibliography','\\nocite{benchalpha}\n\\printbibliography');
  }else{primary='main.tex';tex=shortSource();}
  fs.writeFileSync(path.join(root,primary),tex);fs.writeFileSync(path.join(root,'mode-bench.bib'),bibliography());
  fs.writeFileSync(path.join(out,sample+'.json'),JSON.stringify({sample,root,primary,engine:sample.endsWith('pdflatex')?'pdflatex':'xelatex',sourceSha256:hash(tex)},null,2));
 }
 console.log(out);
}
async function benchmark(fixtureFile,mode,out){
 if(process.env.TEXYON_BOUNDED_JOB!=='1')throw Error('Use bounded-runner.exe');
 disposable(out);const fixture=JSON.parse(fs.readFileSync(fixtureFile));
 if(fs.existsSync(out))throw Error('Choose a new benchmark output directory');
 if(mode==='texyon'&&fixture.engine!=='xelatex')throw Error('Do not benchmark unsupported pdfLaTeX/TeXyoN');
 const root=path.join(out,'source');copySource(fixture.root,root);
 const main=path.join(root,fixture.primary),bib=path.join(root,'mode-bench.bib');
 const sourceSha256=hash(fs.readFileSync(main));
 if(sourceSha256!==fixture.sourceSha256)throw Error('Fixture source hash mismatch');
 const modeFile=path.join(out,'mode.json'),pipe='\\\\.\\pipe\\mode-bench-'+process.pid;
 fs.writeFileSync(modeFile,JSON.stringify({mode}));
 const configFile=path.join(out,'config.json');fs.writeFileSync(configFile,JSON.stringify({root,primary:fixture.primary,engine:fixture.engine,output:path.join(out,'result.pdf'),modeFile,pipe}));
 const bibliographyRounds=fixture.sample.startsWith('thesis')?1:2;
 const idleMs=Number(process.env.TEXYON_BENCH_IDLE_MS||3000);if(!Number.isFinite(idleMs)||idleMs<3000||idleMs>30000)throw Error('Invalid benchmark idle period');
 const result={schema:2,sample:fixture.sample,mode,engine:fixture.engine,sourceSha256,rows:[],idle:[],warmups:[],convergences:[],cancellation:[],idleMs,rounds:2,bibliographyRounds};
 const save=()=>fs.writeFileSync(path.join(out,'measurements.json'),JSON.stringify(result,null,2));
 const {SmartBuild}=require('./smart-build.cjs');let builder,trace=[],backgroundTrace;
 const originalBuild=SmartBuild.prototype.build,originalRequest=SmartBuild.prototype.request,originalRun=SmartBuild.prototype.run;
 const originalWarmup=SmartBuild.prototype.warmup;
 SmartBuild.prototype.warmup=async function(){const startEpochMs=Date.now();try{const r=await originalWarmup.call(this);result.warmups.push({startEpochMs,endEpochMs:Date.now(),...r});save();return r;}catch(e){result.warmups.push({startEpochMs,endEpochMs:Date.now(),error:e.message});save();throw e;}};
 SmartBuild.prototype.build=async function(...args){
  builder=this;if(args[0]!=='settle')return originalBuild.apply(this,args);
  const key=this.pendingPreview?.key,startEpochMs=Date.now(),started=performance.now(),ownTrace=[];backgroundTrace=ownTrace;
  try{const r=await originalBuild.apply(this,args);result.convergences.push({key,startEpochMs,endEpochMs:Date.now(),wallMs:performance.now()-started,...r,trace:ownTrace});save();return r;}
  catch(error){result.convergences.push({key,startEpochMs,endEpochMs:Date.now(),wallMs:performance.now()-started,error:error.message,trace:ownTrace});save();throw error;}
  finally{backgroundTrace=null;}
 };
 SmartBuild.prototype.run=async function(...args){const sink=args[0]==='settle'?backgroundTrace:trace,r=await originalRun.apply(this,args);sink?.push({kind:'build',requested:args[0],...r});return r;};
 SmartBuild.prototype.request=async function(m){const sink=this.runMode==='settle'?backgroundTrace:trace,t=performance.now(),r=await originalRequest.call(this,m);sink?.push({kind:'request',op:m.op,ms:performance.now()-t,status:r.status,rerun:r.rerun,reusedPrefix:r.reusedPrefix,shipouts:r.shipouts,pageCount:r.pageCount,published:r.published});return r;};
 process.argv[2]=configFile;require('./helix-build-service.cjs');
 const request=data=>new Promise((resolve,reject)=>{let response='';const s=net.connect(pipe,()=>s.write(JSON.stringify(data)+'\n'));s.on('data',b=>response+=b);s.on('error',reject);s.on('end',()=>{try{resolve(JSON.parse(response));}catch(e){reject(e);}});});
 const latexLogs=()=>{
  const state=path.join(out,'.smart-build-result');if(!fs.existsSync(state))return [];
  return fs.readdirSync(state).filter(n=>n.startsWith('latexmk-')).map(n=>path.join(state,n));
 };
 let priorText='';
 function inspect(file,source=fs.readFileSync(main,'utf8'),bibText=fs.readFileSync(bib,'utf8')){
  const text=execFileSync('pdftotext',['-layout',file,'-'],{encoding:'utf8',windowsHide:true,maxBuffer:32*1024*1024,stdio:['ignore','pipe','ignore']});
  const markers=source.match(/BENCH(?:START|MIDDLE|END)[AB]{4}/g)||[];
  const missing=markers.filter(m=>!text.includes(m)),obsolete=['START','MIDDLE','END'].map(p=>'BENCH'+p+(source.includes('BENCH'+p+'AAAA')?'BBBB':'AAAA')).filter(m=>text.includes(m));
  const title=bibText.match(/title=\{(BenchAlpha[A-Z]+)\}/)[1],beta=source.includes('\\nocite{benchalpha,benchbeta}');
  const referenceChecks={titleCurrent:text.includes(title),oldTitleAbsent:!text.includes(title.endsWith('AAAA')?'BenchAlphaBBBB':'BenchAlphaAAAA'),citationSetCurrent:beta===text.includes('BenchBetaTitle')};
  const global=source.includes('{GlobalBBBB}')?'GlobalBBBB':'GlobalAAAA';
  const insertTokens=[...source.matchAll(/INSERTED(?:START|MIDDLE|END)[AB]{4}/g)].map(m=>m[0]);
  const insertionSetCurrent=['START','MIDDLE','END'].every(p=>source.includes('INSERTED'+p+'AAAA')===text.includes('INSERTED'+p+'AAAA'));
  const bodyCurrent=!missing.length&&!obsolete.length&&text.includes(global)&&insertTokens.every(m=>text.includes(m))&&insertionSetCurrent;
  const pages=(text.match(/\f/g)||[]).length;
  priorText=text;
  return {pages,pdfBytes:fs.statSync(file).size,textSha256:hash(text),bodyCurrent,insertionSetCurrent,missing,obsolete,referenceChecks,referencesCurrent:Object.values(referenceChecks).every(Boolean),markerPages:markers.map(token=>({token,page:text.slice(0,text.indexOf(token)).split('\f').length}))};
 }
 async function run(label,data={},options={}){
  trace=[];const logsBefore=new Set(latexLogs());
  if(options.dropResident&&builder)await builder.close();
  const source=fs.readFileSync(main,'utf8'),bibText=fs.readFileSync(bib,'utf8');
  const startEpochMs=Date.now(),start=performance.now();let response;
  try{response=await request(data);}catch(e){response={error:e.message};}
  const totalMs=performance.now()-start,endEpochMs=startEpochMs+totalMs;
  const row={label,startEpochMs,endEpochMs,totalMs,...response,trace:trace.slice()};
  if(response.output&&!response.error){
   // Preserve the first published file before the real service timer can
   // replace it. PDF extraction is deferred until the timed stable milestone.
   const pdf=path.join(out,label+'.pdf'),copyAt=performance.now();fs.copyFileSync(response.output,pdf);row.firstArtifactCopyMs=performance.now()-copyAt;
   if(response.requiresConvergence&&options.waitStable!==false){
    const deadline=performance.now()+200000;
    while(!row.stable){
     const event=result.convergences.find(e=>e.key===response.sourceKey&&e.startEpochMs>=endEpochMs-5);
     if(event){
      row.stable={status:event.status==='converged'?'ready':event.status==='superseded'||event.status==='convergence-cancelled'?'superseded':'failed',endEpochMs:event.endEpochMs,totalMs:event.endEpochMs-startEpochMs,backgroundMs:event.wallMs,reason:event.reason||event.error,convergence:event.convergence};
      if(row.stable.status==='ready'){const stableFile=path.join(out,label+'-stable.pdf');fs.copyFileSync(response.output,stableFile);row.stable.verification=inspect(stableFile,source,bibText);}
     }else if(performance.now()>deadline)row.stable={status:'not-completed',reason:'benchmark-wait-limit'};
     else await new Promise(resolve=>setTimeout(resolve,5));
    }
   }else row.stable={status:response.requiresConvergence?'not-awaited':'ready',endEpochMs:response.requiresConvergence?undefined:endEpochMs,totalMs:response.requiresConvergence?undefined:totalMs,backgroundMs:0,convergence:response.convergence||'native'};
   const stableText=priorText;
   try{row.verification=inspect(pdf,source,bibText);if(row.stable.status==='ready'&&!row.stable.verification)row.stable.verification=row.verification;}catch(e){row.verificationError=e.message;}
   // Extra fullPass validation must compare with the last stable file, not
   // the provisional export which may legitimately have a different page count.
   if(row.stable.status==='ready'&&response.requiresConvergence)priorText=stableText;
  }
  let logs=latexLogs().filter(f=>!logsBefore.has(f));
  if(mode==='latexmk'||data.jump){const f=path.join(root,path.basename(fixture.primary,'.tex')+'.fdb_latexmk');row.nativeDatabasePresent=fs.existsSync(f);}
  row.latexmkRuns=logs.flatMap(f=>[...fs.readFileSync(f,'utf8').matchAll(/Run number \d+ of rule '([^']+)'/g)].map(m=>m[1]));
  // The direct service intentionally discards subprocess stdout; its .log/.blg
  // timestamps provide Biber invocation evidence without changing production.
  const blg=path.join(root,path.basename(fixture.primary,'.tex')+'.blg');
  row.directBiberLogMtimeMs=fs.existsSync(blg)?fs.statSync(blg).mtimeMs:null;
  result.rows.push(row);save();
  fs.appendFileSync(path.join(path.dirname(out),'progress.jsonl'),JSON.stringify({sample:fixture.sample,mode,label,totalMs,convergence:row.convergence,stableMs:row.stable?.totalMs,stableStatus:row.stable?.status,error:row.error,bodyCurrent:row.verification?.bodyCurrent,referencesCurrent:row.stable?.verification?.referencesCurrent})+'\n');
  console.log(JSON.stringify({sample:fixture.sample,mode,label,totalMs,convergence:row.convergence,stableMs:row.stable?.totalMs,stableStatus:row.stable?.status,error:row.error,body:row.verification?.bodyCurrent,references:row.stable?.verification?.referencesCurrent}));
  if(row.verificationError)throw Error(label+': PDF verification failed: '+row.verificationError);
  if(row.error&&!options.allowError)throw Error(label+': '+row.error);
  if(row.verification&&!row.verification.bodyCurrent)throw Error(label+': stale/missing body');
  if(mode!=='texyon'&&row.stable?.verification&&!row.stable.verification.referencesCurrent)throw Error(label+': stale bibliography');
  return row;
 }
 function edit(from,to){const s=fs.readFileSync(main,'utf8');if(!s.includes(from))throw Error('Missing edit target '+from);fs.writeFileSync(main,s.replace(from,to));}
 async function idle(label){const a=Date.now();await new Promise(r=>setTimeout(r,idleMs));result.idle.push({label,startEpochMs:a,endEpochMs:Date.now()});save();}
 try{
  await new Promise(r=>setTimeout(r,100));
  if(mode==='texyon'){
   const refused=await run('clean-no-bbl',{}, {allowError:true});
   if(!/requires a supplied bbl/.test(refused.error||''))throw Error('Expected missing-bibliography rejection');
   // Supplied bibliography is prepared once by the hybrid fixture, not timed as
   // TeXyoN work. Never synthesize a current bibliography after a .bib edit.
   const runMetadata=JSON.parse(fs.readFileSync(path.join(path.dirname(out),'run.json')));
   const seed=path.join(path.dirname(out),runMetadata.directories?.[fixture.sample+'-hybrid']||fixture.sample+'-hybrid','initial-bibliography.bbl');
   fs.copyFileSync(seed,path.join(root,path.basename(fixture.primary,'.tex')+'.bbl'));
  }
  await run('initial');
  if(mode==='hybrid')fs.copyFileSync(path.join(out,'.smart-build-result','final',path.basename(fixture.primary,'.tex')+'.bbl'),path.join(out,'initial-bibliography.bbl'));
  await run('unchanged-initial');
  // Prime a second revision and let background preparation settle before the
  // body-edit series. Preparation cost remains recorded outside request timing.
  fs.appendFileSync(main,'\n% benchmark warm-up revision\n');await run('warm-edit');
  await idle('resident');
  for(let round=1;round<=2;round++){
   const old=round===1?'AAAA':'BBBB',next=round===1?'BBBB':'AAAA';
   for(const pos of ['END','MIDDLE','START']){
    edit('BENCH'+pos+old,'BENCH'+pos+next);await run(`body-${pos.toLowerCase()}-${round}`);
   }
   await run('unchanged-'+round);
  }
  // Two real saves with no synthetic hold. If there is a pending preview,
  // attempt the second save while its background native fullPass is running.
  // Report misses/unsupported routes rather than fabricating a cancellation.
  edit('BENCHENDAAAA','BENCHENDBBBB');const burst=await run('burst-first',{}, {waitStable:false});
  const cancelStart=Date.now();let observedRunning=false;
  if(burst.requiresConvergence){
   while(Date.now()-cancelStart<5000){
    if(builder?.runMode==='settle'&&builder.convergenceOperation==='fullPass'){observedRunning=true;break;}
    if(result.convergences.some(e=>e.key===burst.sourceKey&&e.startEpochMs>=burst.endEpochMs-5))break;
    await new Promise(resolve=>setTimeout(resolve,1));
   }
  }
  edit('BENCHENDBBBB','BENCHENDAAAA');const latest=await run('burst-latest');
  const event=result.convergences.find(e=>e.key===burst.sourceKey&&e.startEpochMs>=burst.endEpochMs-5);
  if(burst.requiresConvergence&&event)burst.stable={status:event.status==='converged'?'uninspected-before-new-save':event.status==='convergence-cancelled'||event.status==='superseded'?'superseded':'failed',reason:event.reason||event.error,backgroundMs:event.wallMs};
  result.cancellation.push({first:'burst-first',latest:'burst-latest',previewPending:!!burst.requiresConvergence,observedRunning,backgroundStatus:event?.status,backgroundReason:event?.reason,cancelToBackgroundExitMs:event?Math.max(0,event.endEpochMs-latest.startEpochMs):null,latestFirstMs:latest.totalMs,latestStableMs:latest.stable?.totalMs});save();
  for(const pos of ['END','MIDDLE','START']){
   const block='\\par INSERTED'+pos+'AAAA\\par\n'+('Additional text changes paragraph lengths and downstream pagination. '.repeat(100))+'\\par\n';
   edit('% INSERT-'+pos,block+'% INSERT-'+pos);await run('insert-'+pos.toLowerCase());
   edit(block,'');await run('delete-'+pos.toLowerCase());
  }
  for(const pos of ['END','MIDDLE','START']){
   edit('BENCH'+pos+'AAAA','BENCH'+pos+'BBBB');await run('restart-'+pos.toLowerCase(),{}, {dropResident:true});
  }
  edit('{GlobalAAAA}','{GlobalBBBB}');await run('global-preamble');
  for(let round=1;round<=bibliographyRounds;round++){
   fs.writeFileSync(bib,bibliography(round===1?'BenchAlphaBBBB':'BenchAlphaAAAA'));await run('bib-title-'+round);
   edit('\\nocite{benchalpha}','\\nocite{benchalpha,benchbeta}');await run('citation-add-'+round);
   edit('\\nocite{benchalpha,benchbeta}','\\nocite{benchalpha}');await run('citation-remove-'+round);
  }
  await run('unchanged-after-bib');
  // Explicit forward-search request uses the service's real native path.
  for(const label of ['jump-first','jump-unchanged']){
   const jump=await run(label,{jump:true},{allowError:mode==='texyon'});
   if(mode==='texyon'&&!/cannot provide SyncTeX/.test(jump.error||''))throw Error('Expected pure TeXyoN jump refusal');
  }
  edit('BENCHENDBBBB','BENCHENDAAAA');await run('save-after-jump');
  await run('unchanged-final');
  await idle('final-resident');
  if(builder?.engine&&builder.previewConverged&&builder.previewKey){
   trace=[];
   const before=priorText,t=performance.now(),startEpochMs=Date.now();
   const full=await builder.request({op:'fullPass'});builder.check(full);
   const pdf=await builder.request({op:'export',now:Math.floor(Date.now()/1000)});
   const endEpochMs=Date.now(),totalMs=performance.now()-t;
   const file=path.join(out,'fullpass-validation.pdf');fs.writeFileSync(file,pdf.data);
   const text=execFileSync('pdftotext',['-layout',file,'-'],{encoding:'utf8',windowsHide:true,maxBuffer:32*1024*1024,stdio:['ignore','pipe','ignore']});
   result.fullPassCheck={startEpochMs,endEpochMs,totalMs,trace,rerun:full.rerun,textMatchesIncremental:text===before,body:inspect(file)};save();
  }else result.fullPassCheckSkipped='No resident, published converged TeXyoN preview; native output is not this session';
  result.completed=true;
 }catch(e){result.error=e.stack;process.exitCode=1;}
 finally{await request({stop:true});save();}
}
const [action,...args]=process.argv.slice(2);
if(action==='prepare')prepare(path.resolve(args[0]),path.resolve(args[1]));
else if(action==='run')benchmark(path.resolve(args[0]),args[1],path.resolve(args[2])).catch(e=>{console.error(e);process.exitCode=1;});
else throw Error('prepare thesis-stage output-directory | run fixture.json hybrid|latexmk|texyon output-directory');
