const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {SmartBuild}=require('./smart-build.cjs');
const out=path.resolve(__dirname,'../.runtime/project-preparation-'+Date.now()),root=path.join(out,'src');fs.mkdirSync(root,{recursive:true});
const main=path.join(root,'main.tex'),bib=path.join(root,'refs.bib');
const source=macro=>String.raw`\documentclass{article}\usepackage[backend=biber]{biblatex}\addbibresource{refs.bib}\newcommand{\ProjectVersion}{${macro}}\begin{document}\ProjectVersion\cite{one}\printbibliography\end{document}`;
fs.writeFileSync(main,source('VersionAAAA'));fs.writeFileSync(bib,'@book{one,author={Author, Alice},title={TitleAAAA},year={2020}}');
const config={root,primary:'main.tex',output:path.join(out,'result.pdf'),previewBudgetMs:100,previewPolicy:{projectPreparationLimit:2,projectPreparationLimitMs:2000}},rows=[];
let b=new SmartBuild(config);const originalRequest=b.request;
// Ensure a cold preparation consumes its real 100 ms timer instead of relying
// on CPU speed; later project admission must refuse to even enter the engine.
function stall(builder){builder.request=async function(message){if(this.warming&&message.op==='compile'){await new Promise(resolve=>this.engine.process.once('exit',resolve));throw Error('Injected cold preparation stall');}return originalRequest.call(this,message);};}
async function attempt(label){const before=fs.readFileSync(b.output),start=Date.now(),result=await b.warmup();assert.deepEqual(fs.readFileSync(b.output),before);assert.equal(b.engine,null);rows.push({label,elapsedMs:Date.now()-start,...result,project:{...b.performancePolicy.state.project}});return result;}
(async()=>{try{
 await b.build('final');stall(b);assert.equal((await attempt('first-configuration')).reason,'preview-timeout-cooldown');
 const firstKey=b.performancePolicy.state.key;fs.writeFileSync(main,source('VersionBBBB'));await b.build('final');
 assert.notEqual(b.performancePolicy.state.key,firstKey);assert.equal((await attempt('changed-preamble')).reason,'preview-timeout-cooldown');
 assert.equal(b.performancePolicy.state.project.attempts,2);
 const secondConfigKey=b.performancePolicy.state.key;
 fs.writeFileSync(main,source('VersionAAAA'));await b.build('final');assert.equal(b.performancePolicy.state.key,firstKey);assert.equal(b.performancePolicy.state.timeouts,1,'Real preamble toggle restores earlier failed evaluation');
 assert.equal(b.performancePolicy.decision(firstKey).reason,'preview-cooldown');assert.equal(b.performancePolicy.state.project.attempts,2);
 fs.writeFileSync(main,source('VersionBBBB'));await b.build('final');assert.equal(b.performancePolicy.state.key,secondConfigKey);assert.equal(b.performancePolicy.state.timeouts,1);
 const secondKey=b.performancePolicy.state.key;fs.writeFileSync(bib,'@book{one,author={Author, Alice},title={TitleBBBB},year={2020}}');await b.build('final');assert.notEqual(b.performancePolicy.state.key,secondKey);
 b.start=async()=>{throw Error('Exhausted project must not start an engine');};
 assert.equal((await attempt('changed-bibliography')).reason,'preview-project-budget');
 assert.match(require('node:child_process').execFileSync('pdftotext',[b.output,'-'],{encoding:'utf8',windowsHide:true}),/TitleBBBB/);
 const ledger={...b.performancePolicy.state.project};await b.close();
 b=new SmartBuild({...config,previewPolicy:{...config.previewPolicy,minSavingMs:101}});await b.build('final');
 assert.deepEqual(b.performancePolicy.state.project,ledger);b.start=async()=>{throw Error('Restart/config change must not bypass project budget');};
 assert.equal((await attempt('restart-and-policy-change')).reason,'preview-project-budget');
 const was=process.env.BIBINPUTS;process.env.BIBINPUTS=(was||'')+';.';
 try{await b.build('final');assert.equal((await attempt('changed-environment')).reason,'preview-project-budget');}finally{if(was===undefined)delete process.env.BIBINPUTS;else process.env.BIBINPUTS=was;}
 assert.equal(b.performancePolicy.state.project.attempts,2);assert.equal(b.performancePolicy.state.disabled,undefined,'Project cap expires rather than permanently disabling configuration');
 fs.writeFileSync(path.join(out,'results.json'),JSON.stringify({rows,ledger:b.performancePolicy.state.project},null,2));
 console.log('PASS project budget survives real preamble/bib/environment changes and restart/policy changes '+out);
}finally{await b.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
