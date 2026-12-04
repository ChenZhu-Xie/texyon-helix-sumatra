const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {SmartBuild}=require('./smart-build.cjs');
const out=path.resolve(__dirname,'../.runtime/smart-test-'+Date.now());fs.mkdirSync(out,{recursive:true});
const root=path.join(out,'sources');fs.mkdirSync(root);
const tex=String.raw`\documentclass{article}
\usepackage{graphicx}
\usepackage[backend=biber]{biblatex}
\addbibresource{refs.bib}
\begin{document}
BodyAAAA. Citation \cite{alpha}.\IfFileExists{figure.pdf}{\includegraphics[width=1cm]{figure.pdf}}{}\printbibliography
\end{document}`;
fs.writeFileSync(path.join(root,'main.tex'),tex);
fs.writeFileSync(path.join(root,'refs.bib'),'@book{alpha,author={Alpha, Alice},title={OriginalTitle},year={2020}}\n');
const builder=new SmartBuild({root,primary:'main.tex',output:path.join(out,'main.pdf')});
const rows=[];const text=()=>execFileSync('pdftotext',[path.join(out,'main.pdf'),'-'],{encoding:'utf8',windowsHide:true});
async function build(label){const r=await builder.build();rows.push({label,...r});fs.writeFileSync(path.join(out,'results.json'),JSON.stringify(rows,null,2));console.log(JSON.stringify({label,...r}));return r;}
(async()=>{try{
 await build('clean-no-bbl');assert.match(text(),/OriginalTitle/);
 const modeFile=path.join(out,'mode.json');fs.writeFileSync(modeFile,JSON.stringify({mode:'texyon'}));
 const pure=new SmartBuild({root,primary:'main.tex',output:path.join(out,'pure.pdf'),modeFile});
 assert.equal(pure.config.pureTeXyoN,true);
 try{await assert.rejects(pure.build('final'),/Pure TeXyoN cannot validate bibliography/);
  assert.equal(fs.existsSync(path.join(pure.state,'final')),false);
 }finally{await pure.close();}
 for(const [mode,route] of [['hybrid','auto'],['latexmk','latexmk']]){fs.writeFileSync(modeFile,JSON.stringify({mode}));assert.equal(new SmartBuild({root,primary:'main.tex',output:path.join(out,mode+'.pdf'),modeFile}).config.route,route);}
 assert.equal((await build('unchanged')).status,'skipped');
 fs.writeFileSync(path.join(root,'main.tex'),tex.replace('BodyAAAA','BodyBBBB'));
 const body=await build('body-only');assert.match(text(),/BodyBBBB/);
 assert.doesNotMatch(fs.readFileSync(body.log,'utf8'),/Run number \d+ of rule 'biber/);
 fs.writeFileSync(path.join(root,'refs.bib'),'@book{alpha,author={Alpha, Alice},title={UpdatedTitle},year={2021}}\n@book{beta,author={Beta, Bob},title={NewEntryTitle},year={2022}}');
 await build('bib-title-change');assert.match(text(),/UpdatedTitle/);assert.doesNotMatch(text(),/OriginalTitle/);
 fs.writeFileSync(path.join(root,'main.tex'),tex.replace('\\cite{alpha}','\\cite{alpha,beta}'));
 await build('new-citation');assert.match(text(),/NewEntryTitle/);
 const bibPreview=await builder.build('preview');
 assert.match(execFileSync('pdftotext',[bibPreview.output,'-'],{encoding:'utf8',windowsHide:true}),/NewEntryTitle/);
 const engine=builder.engine,logCount=fs.readdirSync(builder.state).filter(n=>n.startsWith('latexmk-')).length;
 fs.writeFileSync(path.join(root,'main.tex'),fs.readFileSync(path.join(root,'main.tex'),'utf8').replace('BodyAAAA','BodyCCCC'));
 const fast=await builder.build('preview');assert.equal(fast.requiresFinal,true);assert.equal(builder.engine,engine);
 assert.equal(fs.readdirSync(builder.state).filter(n=>n.startsWith('latexmk-')).length,logCount);
 assert.match(execFileSync('pdftotext',[fast.output,'-'],{encoding:'utf8',windowsHide:true}),/BodyCCCC/);
 // A valid PDF asset changes the input snapshot but not bibliography readiness.
 fs.copyFileSync(path.join(out,'main.pdf'),path.join(root,'figure.pdf'));
 const imagePreview=await builder.build('preview');assert.equal(imagePreview.requiresFinal,true);
 assert.notEqual(builder.engine,engine);
 assert.equal(fs.readdirSync(builder.state).filter(n=>n.startsWith('latexmk-')).length,logCount);
 assert.equal((await builder.build()).status,'built');
 await builder.build();
 fs.writeFileSync(path.join(root,'refs.bib'),fs.readFileSync(path.join(root,'refs.bib'),'utf8').replace('UpdatedTitle','PreviewUpdatedTitle'));
 const refreshed=await builder.build('preview');assert.notEqual(builder.engine,engine);
 assert.match(execFileSync('pdftotext',[refreshed.output,'-'],{encoding:'utf8',windowsHide:true}),/PreviewUpdatedTitle/);
 await builder.close();
 const restarted=new SmartBuild({root,primary:'main.tex',output:path.join(out,'main.pdf')});
 try{assert.equal((await restarted.build()).status,'skipped');}finally{await restarted.close();}
 const old=fs.readFileSync(path.join(out,'main.pdf'));
 fs.writeFileSync(path.join(root,'main.tex'),tex.replace('BodyAAAA','\\unknowncommand'));
 await assert.rejects(builder.build());assert.deepEqual(fs.readFileSync(path.join(out,'main.pdf')),old);
 const plainRoot=path.join(out,'plain');fs.mkdirSync(plainRoot);fs.writeFileSync(path.join(plainRoot,'main.tex'),String.raw`\documentclass{article}\begin{document}HelloAAAA.\label{first} Reference \ref{first}.\end{document}`);
 const plain=new SmartBuild({root:plainRoot,primary:'main.tex',output:path.join(out,'plain.pdf'),route:'texyon'});
 fs.writeFileSync(path.join(plainRoot,'chapter.tex'),'ChapterAAAA.');
 fs.writeFileSync(path.join(plainRoot,'main.tex'),fs.readFileSync(path.join(plainRoot,'main.tex'),'utf8').replace('HelloAAAA.','HelloAAAA.\\input{chapter}'));
 try{
  const final=await plain.build();assert.equal(final.backend,'texyon');assert.ok(final.passes>=1&&final.passes<=5);
  assert.equal((await plain.build()).status,'skipped');
  fs.writeFileSync(path.join(plainRoot,'main.tex'),fs.readFileSync(path.join(plainRoot,'main.tex'),'utf8').replace('HelloAAAA','HelloBBBB'));
  const nativeSnapshot=plain.snapshot.bind(plain);let snapshots=0;
  plain.snapshot=(...args)=>{snapshots++;return nativeSnapshot(...args);};
  const preview=await plain.build('preview');assert.equal(preview.mode,'preview');
  assert.equal(snapshots,3);plain.snapshot=nativeSnapshot;
  assert.equal(preview.syncedFiles,1);
  assert.match(execFileSync('pdftotext',[preview.output,'-'],{encoding:'utf8',windowsHide:true}),/HelloBBBB/);
  const settled=await plain.build();assert.ok(settled.passes>=1);
  const nativeRequest=plain.request.bind(plain);let exports=0,editDuringCompile=true;
  plain.request=async m=>{const r=await nativeRequest(m);if(m.op==='export')exports++;
   if(m.op==='compile'&&editDuringCompile){editDuringCompile=false;fs.writeFileSync(path.join(plainRoot,'chapter.tex'),'ChapterBBBB.');}return r;};
  fs.appendFileSync(path.join(plainRoot,'main.tex'),'\n% obsolete\n');
  assert.equal((await plain.build('preview')).status,'superseded');assert.equal(exports,0);
  const latest=await plain.build('preview');assert.equal(latest.syncedFiles,1);
  assert.match(execFileSync('pdftotext',[latest.output,'-'],{encoding:'utf8',windowsHide:true}),/ChapterBBBB/);
  plain.request=nativeRequest;
  const saved=fs.readFileSync(plain.output);let fullPasses=0;
  fs.appendFileSync(path.join(plainRoot,'main.tex'),'\n% force new snapshot\n');
  plain.request=async m=>{if(m.op==='fullPass'){fullPasses++;return {status:'passed',rerun:true};}if(m.op==='export')throw Error('Must not export');return {};};
  await assert.rejects(plain.build(),/Not converged/);assert.equal(fullPasses,5);
  assert.deepEqual(fs.readFileSync(plain.output),saved);
  const lock=path.join(plain.state,'build.lock');fs.writeFileSync(lock,'test');
  try{await assert.rejects(plain.build(),/Build locked/);}finally{fs.unlinkSync(lock);}
 }finally{await plain.close();}
 const strict=new SmartBuild({root:plainRoot,primary:'main.tex',output:path.join(out,'strict.pdf'),route:'latexmk'});
 try{const r=await strict.build('preview');assert.equal(r.reason,'strict-xelatex');assert.equal(strict.engine,null);assert.equal((await strict.build()).status,'skipped');}finally{await strict.close();}
 for(const engine of ['pdflatex','lualatex']){
  const other=new SmartBuild({root:plainRoot,primary:'main.tex',output:path.join(out,engine+'.pdf'),engine});
  try{const r=await other.build('preview');assert.equal(r.reason,'strict-'+engine);assert.equal(other.engine,null);
   assert.ok(r.runs.includes(engine));assert.equal((await other.build()).status,'skipped');
   assert.match(execFileSync('pdftotext',[r.output,'-'],{encoding:'utf8',windowsHide:true}),/ChapterBBBB/);
  }finally{await other.close();}
 }
 assert.throws(()=>new SmartBuild({root:plainRoot,primary:'main.tex',output:path.join(out,'invalid.pdf'),engine:'lualatex',route:'texyon'}),/requires engine=xelatex/);
 console.log('PASS '+out);
}finally{await builder.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
