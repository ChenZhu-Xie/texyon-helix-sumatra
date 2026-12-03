// Diagnose a staged njuthesis project without modifying the original thesis.
// Run through bounded-probe.ps1. A slice is NOT an equivalent full thesis.
const fs=require('node:fs'), path=require('node:path');
const {execFileSync}=require('node:child_process');
const {performance}=require('node:perf_hooks');
const [input,mode]=process.argv.slice(2);
if(process.env.TEXYON_BOUNDED_JOB!=='1')throw Error('Run through scripts/bounded-probe.ps1');
if(!input || !/^(front|chapter[0-5]|whole)$/.test(mode||'')) throw Error('Expected staged project directory and front|chapter0..5|whole');
const repo=path.resolve(__dirname,'..');
const base=path.resolve(input);
const runtime=path.join(repo,'.runtime');
const relative=path.relative(runtime,base);
if(relative.startsWith('..') || path.isAbsolute(relative) || !relative) throw Error('Input must be a staged directory below .runtime');
const root=path.join(runtime,`slice-${Date.now()}-${mode}`);
fs.cpSync(base,root,{recursive:true});
const primary='njuthesis-sample.tex';
let text=fs.readFileSync(path.join(root,primary),'utf8');
if(mode==='front')text=text.split('\\mainmatter')[0]+'\\end{document}';
if(mode.startsWith('chapter'))text=text.split('\\begin{document}')[0]+'\\begin{document}\\mainmatter\\include{chapters/'+mode+'}\\end{document}';
fs.writeFileSync(path.join(root,primary),text);
const ext=path.join(repo,'.tools/texyon-v0.4.0/extension');
const {NativeEngine}=require(path.join(ext,'engine.js'));
const engine=new NativeEngine(path.join(ext,'bin/texyon.exe'),{cwd:root,pack:path.join(ext,'pack'),checkpointMib:256,onExit:()=>{},onStderr:s=>fs.appendFileSync(path.join(root,'stderr.log'),s)});
const result={mode,pid:engine.process.pid,subset:mode!=='whole',samples:[]};
const save=()=>fs.writeFileSync(path.join(root,'result.json'),JSON.stringify(result,null,2));
console.log(`OUTPUT ${root}`); save();
async function request(message) {
 let timer;
 try {return await Promise.race([engine.request(message),new Promise((_,reject)=>{timer=setTimeout(()=>{engine.process.kill();reject(Error(`Timeout: ${message.op}`));},90000);})]);}
 finally {clearTimeout(timer);}
}
(async()=>{try {
 const open=await request({op:'open',format:'latex',primary,root,raster:true,buildDate:1700000000});
 if(open.status!=='ok')throw Error(JSON.stringify(open));
 for(let rev=1;rev<=3;rev++) {
   // A visible, same-length marker after the preamble allows repeatable edits.
   // Added only after the first compile of the unmodified slice body.
   const current=rev===1?text:text.replace('\\begin{document}',`\\begin{document}\\noindent PROBE${rev===2?'AAAA':'BBBB'}\\par`);
   const start=performance.now();
   const report=await request({op:'compile',files:{[primary]:rev},texts:{[primary]:current},edits:{},viewport:null});
   const compiled=performance.now();
   fs.writeFileSync(path.join(root,`report-${rev}.json`),JSON.stringify(report,null,2));
   const errors=report.diagnostics?.append?.filter(d=>d.severity==='error')||[];
   const sample={revision:rev,compileMs:compiled-start,pageCount:report.pageCount,published:report.published,aborted:report.aborted,reusedPrefix:report.reusedPrefix,errors:errors.slice(0,8)};
   result.samples.push(sample); save();
   if(!report.published || report.tailPending || report.aborted || errors.length || report.outcome==='errors')throw Error('Compile failed; inspect report');
   const pdf=await request({op:'export',now:1700000000});
   sample.exportMs=performance.now()-compiled;
   if(pdf.status!=='exported')throw Error('Export failed');
   const file=path.join(root,`revision-${rev}.pdf`);
   fs.writeFileSync(file,pdf.data);
   sample.pdfBytes=pdf.data.length;
   if(rev>1) {
     const extracted=execFileSync('pdftotext',['-layout',file,'-'],{encoding:'utf8',windowsHide:true,maxBuffer:16*1024*1024});
     if(!extracted.includes(`PROBE${rev===2?'AAAA':'BBBB'}`))throw Error('Export missing edited marker');
     sample.markerVerified=true;
   }
   save(); console.log(JSON.stringify(sample));
 }
 result.passed=true;
}catch(error){result.error=String(error);process.exitCode=1;}
finally {await engine.close();save();console.log(JSON.stringify({passed:!!result.passed,error:result.error}));}})();
