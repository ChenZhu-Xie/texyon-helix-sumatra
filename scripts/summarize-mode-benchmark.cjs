const fs=require('node:fs'),path=require('node:path');
const base=path.resolve(process.argv[2]),output=process.argv[3];
const bases=[base,...process.argv.slice(4).map(p=>path.resolve(p))];
const metadata=bases.map(p=>JSON.parse(fs.readFileSync(path.join(p,'run.json'))));
const os=require('node:os');
if(metadata.some(m=>m.schema===2)){require('./summarize-phase-benchmark.cjs').summarize(bases,output);return;}
function resources(dir){
 const monitor=JSON.parse(fs.readFileSync(path.join(dir,'result.json')));
 const samples=fs.readFileSync(path.join(dir,'resources.csv'),'utf8').trim().split(/\r?\n/).slice(1).map(l=>{const [epoch,elapsed,cpu,privateMiB,rss,processes]=l.split(',').map(Number);return {epoch,elapsed,cpu,privateMiB,rss,processes};});
 function cpuAt(t){const i=samples.findIndex(s=>s.epoch>=t);if(i<0)return samples.at(-1).cpu;if(!i)return samples[0].cpu;const a=samples[i-1],b=samples[i];return a.cpu+(b.cpu-a.cpu)*(t-a.epoch)/(b.epoch-a.epoch);}
 return {monitor,interval(a,b){const s=samples.filter(s=>s.epoch>=a&&s.epoch<=b);return {cpuSeconds:cpuAt(b)-cpuAt(a),peakWorkingSetMiB:s.length?Math.max(...s.map(x=>x.rss)):null,peakPrivateMiB:s.length?Math.max(...s.map(x=>x.privateMiB)):null,samples:s.length,cpuApproximate:true};}};
}
function cleanError(s){return s?.split(/; see |: [A-Z]:\\/)[0];}
function cleanTrace(t){return Object.fromEntries(['kind','requested','op','ms','status','backend','elapsedMs','timings','runs','rerun','reusedPrefix','shipouts','pageCount','published','referenceStatus','warnings','reason','passes','publication','benefit'].filter(k=>t[k]!==undefined).map(k=>[k,t[k]]));}
// Supplying an existing .bbl excludes native bibliography preparation from the
// pure-engine initial row. A pure preview also supplies no SyncTeX for a jump.
function comparable(mode,row){return mode!=='texyon'||(row.label!=='initial'&&!row.label.startsWith('jump-')&&!/^(bib-title|citation-|unchanged-after-bib|save-after-jump|unchanged-final)/.test(row.label));}
const runs=[];
for(const sample of ['short-pdflatex','short-xelatex','thesis-xelatex'])for(const mode of ['hybrid','latexmk','texyon']){
 const candidates=bases.map((p,i)=>path.join(p,metadata[i].directories?.[sample+'-'+mode]||sample+'-'+mode)).reverse();
 const dir=candidates.find(p=>fs.existsSync(path.join(p,'measurements.json'))&&fs.existsSync(path.join(p+'-monitor','result.json')));if(!dir)continue;
 const measurements=path.join(dir,'measurements.json');
 const raw=JSON.parse(fs.readFileSync(measurements)),r=resources(dir+'-monitor');
 let failureEvidence;
 if(raw.error){
  const state=path.join(dir,'.smart-build-result'),messages=[];
  if(fs.existsSync(state))for(const name of fs.readdirSync(state).filter(n=>n.startsWith('session-'))){
   const log=path.join(state,name,'engine.log');if(fs.existsSync(log))for(const line of fs.readFileSync(log,'utf8').split(/\r?\n/))if(/memory allocation of \d+ bytes failed/.test(line))messages.push(line);
  }
  if(messages.length)failureEvidence={source:'engine.log',messages:[...new Set(messages)],meaning:'Engine reported an allocation failure; observed Job peak alone does not establish a specific Windows allocation-limit cause.'};
 }
 runs.push({sample,mode,engine:raw.engine,sourceSha256:raw.sourceSha256,bibliographyRounds:raw.bibliographyRounds||2,idleMs:raw.idleMs||3000,warmups:raw.warmups,completed:raw.completed||false,error:cleanError(raw.error),monitor:r.monitor,
  failureEvidence,idle:raw.idle.map(i=>({...i,resources:r.interval(i.startEpochMs,i.endEpochMs)})),
  fullPassCheck:raw.fullPassCheck?{...raw.fullPassCheck,resources:r.interval(raw.fullPassCheck.startEpochMs,raw.fullPassCheck.endEpochMs)}:undefined,
  rows:raw.rows.map((row,index)=>({label:row.label,totalMs:row.totalMs,status:row.status,backend:row.backend,error:cleanError(row.error),verificationError:cleanError(row.verificationError),referenceStatus:row.referenceStatus,requiresFinal:row.requiresFinal,synctex:row.synctex,warnings:row.warnings,reason:row.reason,passes:row.passes,publication:row.publication,timings:row.timings,latexmkRuns:row.latexmkRuns,biberRan:mode==='latexmk'?!!row.directBiberLogMtimeMs&&row.directBiberLogMtimeMs!==raw.rows[index-1]?.directBiberLogMtimeMs:row.latexmkRuns.some(n=>n.startsWith('biber ')),trace:row.trace.map(cleanTrace),verification:row.verification,resources:r.interval(row.startEpochMs,row.endEpochMs)}))});
}
const valid=r=>!r.error&&r.verification?.bodyCurrent&&r.verification?.referencesCurrent;
const comparisons=[];
for(const hybrid of runs.filter(r=>r.mode==='hybrid')){
 const others=runs.filter(r=>r.sample===hybrid.sample&&r.mode!=='hybrid');
 for(const h of hybrid.rows){
  const peers=others.map(run=>({mode:run.mode,row:run.rows.find(r=>r.label===h.label)})).filter(p=>p.row);
  const eligible=peers.filter(p=>valid(p.row)&&comparable(p.mode,p.row)),best=eligible.reduce((b,p)=>!b||p.row.totalMs<b.row.totalMs?p:b,null);
  const native=peers.find(p=>p.mode==='latexmk');
  comparisons.push({sample:hybrid.sample,label:h.label,hybridMs:h.totalMs,valid:valid(h),validMeaning:'Current controlled body markers and benchmark bibliography only; not full-document convergence or layout equivalence.',hybridPages:h.verification?.pages,textMatchesLatexmk:native?.row.verification&&h.verification?h.verification.textSha256===native.row.verification.textSha256:null,latexmkPages:native?.row.verification?.pages,paginationMatchesLatexmk:native?.row.verification&&h.verification?h.verification.pages===native.row.verification.pages:null,latexmkMs:native?.row.totalMs,ratioToLatexmk:native&&valid(h)&&valid(native.row)?h.totalMs/native.row.totalMs:null,deltaToLatexmkMs:native&&valid(h)&&valid(native.row)?h.totalMs-native.row.totalMs:null,bestMode:best?.mode,bestMs:best?.row.totalMs,ratioToBest:best&&valid(h)?h.totalMs/best.row.totalMs:null,excludedPeers:peers.filter(p=>!valid(p.row)||!comparable(p.mode,p.row)).map(p=>({mode:p.mode,error:p.row.error||(!valid(p.row)?'stale bibliography or body':'different work: supplied bibliography, no SyncTeX, or invalid preceding reference state')}))});
 }
}
const groupLabel=s=>s.replace(/-\d+$/,'');
const groups=[];
for(const sample of [...new Set(runs.map(r=>r.sample))]){
 const labels=[...new Set(comparisons.filter(c=>c.sample===sample).map(c=>groupLabel(c.label)))];
 for(const label of labels){const rows=comparisons.filter(c=>c.sample===sample&&groupLabel(c.label)===label),times=mode=>{const run=runs.find(r=>r.sample===sample&&r.mode===mode);return run?.rows.filter(r=>groupLabel(r.label)===label&&valid(r)&&comparable(mode,r)).map(r=>r.totalMs)||[];};
  const mean=a=>a.length?a.reduce((a,b)=>a+b)/a.length:null;
  const byMode=Object.fromEntries(['hybrid','latexmk','texyon'].map(mode=>{const values=times(mode);return [mode,{count:values.length,meanMs:mean(values),minMs:values.length?Math.min(...values):null,maxMs:values.length?Math.max(...values):null}];}));
  groups.push({sample,label,byMode,ratioMeanToLatexmk:byMode.hybrid.meanMs&&byMode.latexmk.meanMs?byMode.hybrid.meanMs/byMode.latexmk.meanMs:null,maxObservedRatioToLatexmk:Math.max(...rows.map(r=>r.ratioToLatexmk||0)),maxObservedRatioToBest:Math.max(...rows.map(r=>r.ratioToBest||0))});
 }
}
const result={schema:1,date:metadata[0].started.slice(0,10),environment:{os:os.type()+' '+os.release(),cpu:os.cpus()[0].model.trim(),logicalProcessors:os.cpus().length,totalMemoryGiB:os.totalmem()/1073741824,node:process.version},metadata,method:'Persistent Helix named-pipe service. Sources/assets initially identical; auxiliaries private per mode. Two equal-length edit rounds, one insertion/deletion and checkpoint-loss edit per position. Short articles: two bibliography/citation rounds; thesis: one. No UI/reader/client startup in timed interval. Inspections and report writes excluded. Pure TeXyoN uses supplied hybrid-generated bbl after expected clean-no-bbl rejection; bibliography-stale outputs excluded from performance ratios. Ratios describe observed service latency; controlled-marker validation and equal page counts do not establish full-document convergence or cross-engine layout equivalence. New engine/auxiliary state, warm OS caches; sequential fixed mode order, desktop load uncontrolled. CPU interpolated from 250ms samples; sub-sample requests cannot support precise CPU/peak claims.',runs,comparisons,groups};
const json=JSON.stringify(result,null,2);
if(output)fs.writeFileSync(output,json+'\n');else console.log(json);
