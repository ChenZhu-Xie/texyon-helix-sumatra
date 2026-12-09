const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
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
 for(const sample of ['short-pdflatex','short-xelatex','thesis-xelatex'])for(const mode of ['hybrid','latexmk','texyon']){
  const dirs=bases.flatMap((base,index)=>metadata[index].directories[sample+'-'+mode]?[path.join(base,metadata[index].directories[sample+'-'+mode])]:[]).reverse(),dir=dirs.find(dir=>fs.existsSync(path.join(dir,'measurements.json'))&&fs.existsSync(path.join(dir+'-monitor','result.json')));if(!dir)continue;
  const raw=JSON.parse(fs.readFileSync(path.join(dir,'measurements.json'))),r=resources(dir+'-monitor');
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
    stableTextMatchesLatexmk:stableValid?row.stable.verification.textSha256===peer.stable.verification.textSha256:null,stablePagesMatchLatexmk:stableValid?row.stable.verification.pages===peer.stable.verification.pages:null});
  }
 }
 const planned=metadata[0].samples.reduce((n,sample)=>n+(sample==='short-pdflatex'?2:3)*(sample.startsWith('thesis')?31:34)+(sample==='short-pdflatex'?0:1),0);
 const result={schema:2,date:metadata[0].started.slice(0,10),metadata,environment:{os:os.type()+' '+os.release(),cpu:os.cpus()[0].model.trim(),logicalProcessors:os.cpus().length,totalMemoryGiB:os.totalmem()/1073741824,node:process.version},plannedRequests:planned,
  method:'Unmodified persistent Helix service with deferred production defaults. First means response with the first published file, not GUI paint. Stable means the same input finished the real idle convergence task, with wall time including idle delay, input/output checks and second export. Copying the first artifact happens between milestones (copy cost retained), PDF extraction after stable is outside timing. Native first=stable. Two equal-length edit rounds, all prior scenarios and one real two-save background-preemption pair per supported combination; burst-first intentionally does not wait for stable. Pure TeXyoN supplied bbl prepared once by hybrid, no Biber cost included and stale bibliography remains invalid; pure jumps are expected refusals. Fixed serial hybrid/latexmk/texyon order, private auxiliaries, warm OS caches, uncontrolled desktop load. 4 GiB Job cap and 4 GiB reserve unchanged. Resource CPU is interpolated from 250ms samples; short intervals are approximate. Whole-Job CPU/peaks include driver and validation. No reader/client/UI timing, no tail-latency guarantee.',
  runs,comparisons};
 const json=JSON.stringify(result,null,2)+'\n';if(output)fs.writeFileSync(output,json);else process.stdout.write(json);return result;
}
module.exports={summarize};
