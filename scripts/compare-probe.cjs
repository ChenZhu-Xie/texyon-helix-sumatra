// Run serially through bounded-probe.ps1; every mode gets a private project.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {execFileSync}=require('node:child_process');
const {performance}=require('node:perf_hooks');
const [input,mode]=process.argv.slice(2);
const raster=!process.argv.includes('--no-raster');
const quick=process.argv.includes('--quick');
if(process.env.TEXYON_BOUNDED_JOB!=='1'||!['xelatex','texyon','latexmk'].includes(mode))throw Error('Use bounded-probe with staged input and xelatex|texyon|latexmk');
const repo=path.resolve(__dirname,'..'),base=path.resolve(input),runtime=path.join(repo,'.runtime');
const relative=path.relative(runtime,base);
if(!relative||relative.startsWith('..')||path.isAbsolute(relative))throw Error('Input must be staged in .runtime');
const out=path.join(runtime,`compare-${mode}-${Date.now()}`),root=path.join(out,'project');
fs.cpSync(base,root,{recursive:true});
const primary='njuthesis-sample.tex',stem='njuthesis-sample';
const sources={};
sources[primary]=fs.readFileSync(path.join(root,primary),'utf8')
 .replace('\\include{./chapters/chapter0.tex}','\\noindent BENCHSTARTAAAA\\par\n\\include{./chapters/chapter0.tex}')
 .replace('\\include{./chapters/chapter3.tex}','\\noindent BENCHMIDDLEAAAA\\par\n\\include{./chapters/chapter3.tex}')
 .replace('\\end{document}','\\par\\noindent BENCHENDAAAA\\par\n\\end{document}');
fs.writeFileSync(path.join(root,primary),sources[primary]);
const initialHash=crypto.createHash('sha256').update(sources[primary]).digest('hex');
const result={mode,raster,quick,initialSourceSha256:initialHash,rows:[],note:'Engine-specific auxiliary state; same starting sources/assets/bbl. No cross-engine layout equivalence claim.'};
const save=()=>fs.writeFileSync(path.join(out,'results.json'),JSON.stringify(result,null,2));
console.log(`OUTPUT ${out}`);save();
function cli(exe,args,label){
 const fd=fs.openSync(path.join(out,`${label}.log`),'w');
 try{return execFileSync(exe,args,{cwd:root,windowsHide:true,stdio:['ignore',fd,fd],timeout:mode==='latexmk'?600000:180000});}finally{fs.closeSync(fd);}
}
function inspect(file){
 const text=execFileSync('pdftotext',['-layout',file,'-'],{encoding:'utf8',windowsHide:true,maxBuffer:32*1024*1024});
 const markers=sources[primary].match(/BENCH(?:START|MIDDLE|END)[AB]{4}/g);
 for(const token of markers)if(!text.includes(token))throw Error(`Missing ${token}`);
 return {pdfPages:(text.match(/\f/g)||[]).length,textSha256:crypto.createHash('sha256').update(text).digest('hex'),markerPages:markers.map(token=>({token,page:text.slice(0,text.indexOf(token)).split('\f').length})),pdfBytes:fs.statSync(file).size};
}
let engine,revision=0;
async function request(m){let timer;try{return await Promise.race([engine.request(m),new Promise((_,reject)=>{timer=setTimeout(()=>{engine.process.kill();reject(Error(`Timeout ${m.op}`));},180000);})]);}finally{clearTimeout(timer);}}
async function run(label,full=false){
 fs.writeFileSync(path.join(root,primary),sources[primary]);
 const startEpochMs=Date.now(),start=performance.now();let compiled,finished,report;
 const pdf=path.join(out,`${label}.pdf`);
 if(mode==='texyon'){
  report=await request(full?{op:'fullPass'}:{op:'compile',files:{[primary]:++revision},texts:{[primary]:sources[primary]},edits:{},viewport:null});
  compiled=performance.now();
  if(!report.published||report.tailPending||report.aborted||report.outcome==='errors'||report.diagnostics?.append?.some(d=>d.severity==='error'))throw Error(`Failed compile ${label}`);
  const exported=await request({op:'export',now:1700000000});
  if(exported.status!=='exported')throw Error('Failed export');
  fs.writeFileSync(pdf,exported.data);finished=performance.now();
 }else if(mode==='xelatex'){
  cli('xelatex.exe',['-no-pdf','-synctex=1','-interaction=nonstopmode','-halt-on-error',primary],`${label}-tex`);compiled=performance.now();
  cli('xdvipdfmx.exe',['-o',pdf,`${stem}.xdv`],`${label}-pdf`);finished=performance.now();
 }else{
  cli('latexmk.exe',['-xelatex','-silent','-synctex=1','-interaction=nonstopmode','-halt-on-error',primary],label);
  finished=performance.now();fs.copyFileSync(path.join(root,`${stem}.pdf`),pdf);
 }
 if(report)fs.writeFileSync(path.join(out,`${label}-report.json`),JSON.stringify(report));
 const row={label,startEpochMs,endEpochMs:startEpochMs+finished-start,compileMs:compiled?compiled-start:null,exportMs:compiled?finished-compiled:null,totalMs:finished-start,reusedPrefix:report?.reusedPrefix,shipouts:report?.shipouts,rerun:report?.rerun,checkpointBytes:report?.checkpointBytes,checkpointRungs:report?.checkpointRungs,...inspect(pdf)};
 result.rows.push(row);save();console.log(JSON.stringify(row));return row;
}
(async()=>{try{
 if(mode==='texyon'){
  const ext=path.join(repo,'.tools/texyon-v0.4.0/extension');const {NativeEngine}=require(path.join(ext,'engine.js'));
  const start=performance.now();
  engine=new NativeEngine(path.join(ext,'bin/texyon.exe'),{cwd:root,pack:path.join(ext,'pack'),checkpointMib:256,onExit:()=>{},onStderr:s=>fs.appendFileSync(path.join(out,'engine.log'),s)});
  result.pid=engine.process.pid;
  const opened=await request({op:'open',format:'latex',primary,root,raster,buildDate:1700000000});if(opened.status!=='ok')throw Error('Open failed');
  result.openMs=performance.now()-start;
 }
 await run('initial');
 await run('warm-1',mode==='texyon');
 if(mode!=='latexmk'&&!quick)await run('warm-2',mode==='texyon');
 result.idleStartEpochMs=Date.now();save();
 await new Promise(resolve=>setTimeout(resolve,3000));
 result.idleEndEpochMs=Date.now();save();
 for(let round=1;round<=(quick?1:2);round++)for(const position of (quick?['END']:['END','MIDDLE','START'])){
  sources[primary]=sources[primary].replace(new RegExp(`BENCH${position}[AB]{4}`),`BENCH${position}${round===1?'BBBB':'AAAA'}`);
  await run(`${position.toLowerCase()}-${round}`);
 }
 if(mode==='texyon'&&!quick){
   const incremental=result.rows.at(-1);const full=await run('final-full',true);
   result.finalIncrementalMatchesFullText=incremental.textSha256===full.textSha256;
 }
 result.passed=true;
}catch(e){result.error=String(e);process.exitCode=1;console.error(e);}
finally{if(engine)await engine.close();save();console.log(JSON.stringify({passed:result.passed,error:result.error}));}})();
