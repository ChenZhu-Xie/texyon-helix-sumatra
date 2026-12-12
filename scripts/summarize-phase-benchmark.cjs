const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const crypto=require('node:crypto'),{spawnSync}=require('node:child_process');
const cleanError=value=>value?.split(/; see |: [A-Z]:\\/)[0];
const fields=['kind','requested','op','ms','status','backend','elapsedMs','timings','runs','rerun','reusedPrefix','shipouts','pageCount','published','referenceStatus','warnings','reason','passes','publication','benefit','convergence','requiresConvergence','sourceKey'];
const trace=list=>(list||[]).map(t=>Object.fromEntries(fields.filter(key=>t[key]!==undefined).map(key=>[key,t[key]])));
function resources(dir){
 const monitor=JSON.parse(fs.readFileSync(path.join(dir,'result.json'))),samples=fs.readFileSync(path.join(dir,'resources.csv'),'utf8').trim().split(/\r?\n/).slice(1).map(line=>{const [epoch,elapsed,cpu,privateMiB,rss,processes]=line.split(',').map(Number);return {epoch,elapsed,cpu,privateMiB,rss,processes};});
 const cpuAt=t=>{const index=samples.findIndex(row=>row.epoch>=t);if(index<0)return samples.at(-1)?.cpu||0;if(!index)return samples[0].cpu;const a=samples[index-1],b=samples[index];return a.cpu+(b.cpu-a.cpu)*(t-a.epoch)/(b.epoch-a.epoch);};
 return {monitor,interval(a,b){if(!Number.isFinite(a)||!Number.isFinite(b))return null;const rows=samples.filter(row=>row.epoch>=a&&row.epoch<=b);return {cpuSeconds:cpuAt(b)-cpuAt(a),peakWorkingSetMiB:rows.length?Math.max(...rows.map(row=>row.rss)):null,peakPrivateMiB:rows.length?Math.max(...rows.map(row=>row.privateMiB)):null,samples:rows.length,cpuApproximate:true};}};
}
const valid=row=>row?.bodyCurrent&&row?.referencesCurrent;
function summarize(bases,output){
 const metadata=bases.map(base=>JSON.parse(fs.readFileSync(path.join(base,'run.json')))),runs=[];
 const dates=[...new Set(metadata.flatMap(meta=>[meta.started,meta.resumed,meta.resumedAgain].filter(Boolean).map(value=>value.slice(0,10))))];
 const coverDates=dates.flatMap(date=>{const [year,month,day]=date.split('-').map(Number);return [{date,language:'en',text:new Date(Date.UTC(year,month-1,day)).toLocaleDateString('en-US',{timeZone:'UTC',year:'numeric',month:'long',day:'numeric'})},{date,language:'zh',text:year+' 年 '+month+' 月 '+day+' 日'}];});
 function coverDateCheck(file,verification){
  if(dates.length<2||!verification)return verification;
  const result=spawnSync('pdftotext',['-layout',file,'-'],{encoding:'utf8',windowsHide:true,maxBuffer:32*1024*1024});if(result.status!==0)throw Error('Date audit PDF extraction failed');
  const sha=text=>crypto.createHash('sha256').update(text).digest('hex');if(sha(result.stdout)!==verification.textSha256)throw Error('Saved artifact differs from recorded verification');
  const lines=result.stdout.split('\n'),changes=[];
  for(let index=0;index<Math.min(lines.length,100);index++){const match=coverDates.find(candidate=>candidate.text===lines[index].trim());if(match){changes.push({line:index+1,date:match.date,language:match.language});lines[index]=lines[index].replace(match.text,'<COVER-DATE>');}}
  if(changes.length!==2||new Set(changes.map(change=>change.language)).size!==2)throw Error('Expected exactly two cover dates for cross-day audit');
  return {...verification,coverDateNormalizedTextSha256:sha(lines.join('\n')),coverDateAudit:changes};
 }
 for(const sample of ['short-pdflatex','short-xelatex','thesis-xelatex'])for(const mode of ['hybrid','latexmk','texyon']){
  const dirs=bases.flatMap((base,index)=>metadata[index].directories[sample+'-'+mode]?[path.join(base,metadata[index].directories[sample+'-'+mode])]:[]).reverse(),dir=dirs.find(dir=>fs.existsSync(path.join(dir,'measurements.json'))&&fs.existsSync(path.join(dir+'-monitor','result.json')));if(!dir)continue;
  const raw=JSON.parse(fs.readFileSync(path.join(dir,'measurements.json'))),r=resources(dir+'-monitor');
  if(sample==='thesis-xelatex'&&dates.length>1)for(const row of raw.rows)if(row.stable?.status==='ready')row.stable.verification=coverDateCheck(path.join(dir,row.label+(row.requiresConvergence?'-stable':'')+'.pdf'),row.stable.verification);
  const failureMessages=[],state=path.join(dir,'.smart-build-result');
  if(raw.error&&fs.existsSync(state))for(const name of fs.readdirSync(state).filter(name=>name.startsWith('session-'))){const log=path.join(state,name,'engine.log');if(fs.existsSync(log))for(const line of fs.readFileSync(log,'utf8').split(/\r?\n/))if(/memory allocation of \d+ bytes failed/.test(line))failureMessages.push(line);}
  runs.push({sample,mode,engine:raw.engine,sourceSha256:raw.sourceSha256,completed:!!raw.completed,error:cleanError(raw.error),failureMessages:[...new Set(failureMessages)],monitor:r.monitor,idleMs:raw.idleMs,bibliographyRounds:raw.bibliographyRounds,
   warmups:raw.warmups.map(w=>({...w,resources:r.interval(w.startEpochMs,w.endEpochMs)})),
   convergences:raw.convergences.map(e=>{const {output,trace:rawTrace,error,...rest}=e;return {...rest,error:cleanError(error),trace:trace(rawTrace),resources:r.interval(e.startEpochMs,e.endEpochMs)};}),
   cancellation:raw.cancellation,idle:raw.idle.map(i=>({...i,resources:r.interval(i.startEpochMs,i.endEpochMs)})),
   fullPassCheckSkipped:raw.fullPassCheckSkipped,fullPassCheck:raw.fullPassCheck?{...raw.fullPassCheck,trace:trace(raw.fullPassCheck.trace),resources:r.interval(raw.fullPassCheck.startEpochMs,raw.fullPassCheck.endEpochMs)}:undefined,
   rows:raw.rows.map((row,index)=>({label:row.label,firstMs:row.totalMs,firstConvergence:row.convergence||(row.synctex?'native':undefined),referenceStatus:row.referenceStatus,requiresConvergence:!!row.requiresConvergence,requiresFinal:row.requiresFinal,status:row.status,backend:row.backend,synctex:row.synctex,sourceKey:row.sourceKey,error:cleanError(row.error),expectedRefusal:!!row.error&&(row.label==='clean-no-bbl'||mode==='texyon'&&row.label.startsWith('jump-')),verificationError:cleanError(row.verificationError),warnings:row.warnings,reason:row.reason,passes:row.passes,timings:row.timings,publication:row.publication,firstArtifactCopyMs:row.firstArtifactCopyMs,
    verification:row.verification,stable:row.stable?{...row.stable,resources:r.interval(row.startEpochMs,row.stable.endEpochMs)}:undefined,trace:trace(row.trace),latexmkRuns:row.latexmkRuns,
    biberRan:mode==='latexmk'?!!row.directBiberLogMtimeMs&&row.directBiberLogMtimeMs!==raw.rows[index-1]?.directBiberLogMtimeMs:row.latexmkRuns.some(name=>name.startsWith('biber ')),resources:r.interval(row.startEpochMs,row.endEpochMs)}))});
 }
 const comparisons=[];
 for(const h of runs.filter(run=>run.mode==='hybrid')){
  const native=runs.find(run=>run.sample===h.sample&&run.mode==='latexmk');
  for(const row of h.rows){const peer=native?.rows.find(peer=>peer.label===row.label),stableValid=row.stable?.status==='ready'&&peer?.stable?.status==='ready'&&valid(row.stable.verification)&&valid(peer.stable.verification);
   comparisons.push({sample:h.sample,label:row.label,firstHybridMs:row.firstMs,firstLatexmkMs:peer?.firstMs,firstProvisional:row.firstConvergence==='pending',firstBodyCurrent:row.verification?.bodyCurrent,firstReferencesCurrent:row.verification?.referencesCurrent,
    firstDisplayRatio:!row.error&&!peer?.error&&row.verification?.bodyCurrent&&peer?.verification?.bodyCurrent?row.firstMs/peer.firstMs:null,
    stableValid,stableHybridMs:row.stable?.status==='ready'?row.stable.totalMs:null,stableLatexmkMs:peer?.stable?.status==='ready'?peer.stable.totalMs:null,stableRatio:stableValid?row.stable.totalMs/peer.stable.totalMs:null,
    stableTextMatchesLatexmk:stableValid?row.stable.verification.textSha256===peer.stable.verification.textSha256:null,stableCoverDateNormalizedMatches:stableValid&&row.stable.verification.coverDateNormalizedTextSha256&&peer.stable.verification.coverDateNormalizedTextSha256?row.stable.verification.coverDateNormalizedTextSha256===peer.stable.verification.coverDateNormalizedTextSha256:null,stablePagesMatchLatexmk:stableValid?row.stable.verification.pages===peer.stable.verification.pages:null});
  }
 }
 const interruptedAttempts=bases.flatMap((base,index)=>(metadata[index].interruptedAttempts||[]).map(attempt=>{
  const raw=JSON.parse(fs.readFileSync(path.join(base,attempt.directory,'measurements.json'))),r=resources(path.join(base,attempt.monitor));
  return {...attempt,completedRequests:raw.rows.length,monitor:r.monitor,rows:raw.rows.map(row=>({label:row.label,firstMs:row.totalMs,stable:row.stable,verification:row.verification,timings:row.timings,resources:r.interval(row.startEpochMs,row.endEpochMs)}))};
 }));
 const planned=metadata[0].samples.reduce((n,sample)=>n+(sample==='short-pdflatex'?2:3)*(sample.startsWith('thesis')?31:34)+(sample==='short-pdflatex'?0:1),0);
 const result={schema:2,date:metadata[0].started.slice(0,10),metadata,environment:{os:os.type()+' '+os.release(),cpu:os.cpus()[0].model.trim(),logicalProcessors:os.cpus().length,totalMemoryGiB:os.totalmem()/1073741824,node:process.version},plannedRequests:planned,
  method:'Unmodified persistent Helix service with deferred production defaults. First means response with the first published file, not GUI paint. Stable means the same input finished the real idle convergence task, with wall time including idle delay, input/output checks and second export. Copying the first artifact happens between milestones (copy cost retained), PDF extraction after stable is outside timing. Native first=stable. Two equal-length edit rounds, all prior scenarios and one real two-save background-preemption pair per supported combination; burst-first intentionally does not wait for stable. Pure TeXyoN supplied bbl prepared once by hybrid, no Biber cost included and stale bibliography remains invalid; pure jumps are expected refusals. Fixed serial hybrid/latexmk/texyon order, private auxiliaries, warm OS caches, uncontrolled desktop load. 4 GiB Job cap and 4 GiB reserve unchanged. Resource CPU is interpolated from 250ms samples; short intervals are approximate. Whole-Job CPU/peaks include driver and validation. No reader/client/UI timing, no tail-latency guarantee.',
  interruptedAttempts,runs,comparisons};
 const json=JSON.stringify(result,null,2)+'\n';if(output)fs.writeFileSync(output,json);else process.stdout.write(json);return result;
}
module.exports={summarize};
