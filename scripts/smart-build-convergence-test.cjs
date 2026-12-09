const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),zlib=require('node:zlib');
const {execFileSync}=require('node:child_process');
const {SmartBuild}=require('./smart-build.cjs');
const out=path.resolve(__dirname,'../.runtime/sf-'+Date.now()),root=path.join(out,'source files');fs.mkdirSync(root,{recursive:true});
const main=path.join(root,'main.tex'),bib=path.join(root,'refs.bib');
const source=String.raw`\documentclass{article}
\usepackage[backend=biber]{biblatex}
\addbibresource{refs.bib}
\begin{document}
BodyAAAA.\input{chapter}\label{first} Reference \ref{first}. Citation \cite{alpha}.
\printbibliography
\end{document}`;
fs.writeFileSync(main,source);fs.writeFileSync(path.join(root,'chapter.tex'),'ChapterAAAA.');
fs.writeFileSync(bib,'@book{alpha,author={Alpha, Alice},title={OriginalTitle},year={2020}}');
// Correctness assertions must not depend on noisy performance thresholds;
// policy math is tested separately and the real service probe uses defaults.
const config={root,primary:'main.tex',output:path.join(out,'document.pdf'),previewConvergence:'blocking',unifiedOutput:true,previewBudgetMs:10000,previewPolicy:{paybackEdits:10000,minSavingMs:0,minSavingRatio:0}};
const b=new SmartBuild(config),rows=[];
const text=file=>execFileSync('pdftotext',['-layout',file,'-'],{encoding:'utf8',windowsHide:true});
const logs=()=>fs.readdirSync(b.state).filter(n=>n.startsWith('latexmk-')).length;
async function build(label,mode='preview'){const r=await b.build(mode);rows.push({label,...r});fs.writeFileSync(path.join(out,'results.json'),JSON.stringify(rows,null,2));return r;}
(async()=>{try{
 const first=await build('first-native');assert.match(first.backend,/latexmk/);assert.equal(b.engine,null);assert.equal(first.synctex,true);assert.match(text(first.output),/OriginalTitle/);
 assert.equal(fs.existsSync(path.join(root,'main.pdf')),false);
 const firstMtime=fs.statSync(first.output).mtimeMs;
 const count=logs();const jump=await build('jump-cache','final');assert.equal(jump.status,'skipped');assert.equal(jump.output,first.output);assert.equal(logs(),count);
 assert.deepEqual(jump.publication,{mapping:'reused',pdf:'reused',synctex:'reused',mtimeRefreshed:false});assert.equal(fs.statSync(jump.output).mtimeMs,firstMtime);
 const reopened=new SmartBuild(config);try{const cached=await reopened.build();assert.equal(cached.status,'skipped');assert.equal(cached.publication.mapping,'reused');assert.equal(cached.publication.pdf,'reused');}finally{await reopened.close();}
 fs.writeFileSync(path.join(b.state,'mapped.synctex.gz'),'corrupt');assert.equal((await build('mapped-corruption-repaired','final')).publication.mapping,'mapped');
 const unchangedBytes=fs.readFileSync(first.output),future=new Date(Date.now()+2000);fs.utimesSync(main,future,future);
 const touched=await build('identical-source-touched','final');assert.equal(touched.publication.pdf,'reused');assert.equal(touched.publication.mtimeRefreshed,true);assert.deepEqual(fs.readFileSync(first.output),unchangedBytes);assert.ok(fs.statSync(first.output).mtimeMs>=fs.statSync(main).mtimeMs);
 const syncfile=first.output.replace('.pdf','.synctex.gz'),sync=zlib.gunzipSync(fs.readFileSync(syncfile)).toString();
 assert.ok(sync.includes(main.replaceAll('\\','/')));
 let previous=0;for(const m of sync.matchAll(/^!(\d+)$/gm)){const offset=Buffer.byteLength(sync.slice(0,m.index));assert.equal(+m[1],offset-previous);previous=offset;}
 const unicode=require('./synctex-map.cjs').mapSyncTeX(fs.readFileSync(b.nativeSync),b.nativeWork,path.join(out,'源 文件'),b.snapshot().files);
 const unicodeText=zlib.gunzipSync(unicode).toString();assert.ok(unicodeText.includes('源 文件'));
 previous=0;for(const m of unicodeText.matchAll(/^!(\d+)$/gm)){const offset=Buffer.byteLength(unicodeText.slice(0,m.index));assert.equal(+m[1],offset-previous);previous=offset;}
 const forward=execFileSync('synctex.exe',['view','-i','5:0:'+main,'-o',first.output],{encoding:'utf8',windowsHide:true});assert.match(forward,/Page:1/);
 const back=execFileSync('synctex.exe',['edit','-o','1:150:140:'+first.output],{encoding:'utf8',windowsHide:true});assert.ok(back.replaceAll('\\','/').includes(root.replaceAll('\\','/')));
 const os=require('node:os'),free=os.freemem,snapshot=b.snapshotAsync;os.freemem=()=>4400*1048576;b.snapshotAsync=()=>{throw Error('Low-memory warmup must not read sources');};
 try{const deferred=await b.warmup();assert.equal(deferred.reason,'system-memory-reserve');assert.equal(b.engine,null);assert.equal(logs(),count);assert.deepEqual(fs.readFileSync(first.output),unchangedBytes);}finally{os.freemem=free;b.snapshotAsync=snapshot;}
 const warm=await b.warmup();assert.equal(warm.status,'warmup-ready');assert.ok(warm.passes>=1);const engine=b.engine;assert.equal(logs(),count);
 fs.writeFileSync(main,source.replace('BodyAAAA','BodyBBBB'));const preview=await build('converged-preview');assert.equal(preview.backend,'texyon');assert.equal(preview.referenceStatus,'converged');assert.ok(preview.passes>=1);assert.equal(preview.output,first.output);assert.equal(preview.synctex,false);assert.equal(b.engine,engine);assert.equal(fs.existsSync(syncfile),false);assert.match(text(preview.output),/BodyBBBB/);assert.equal(logs(),count);
 const readFile=fs.readFileSync;fs.readFileSync=function(file,...args){assert.notEqual(path.resolve(String(file)),path.resolve(preview.output),'Preview cache validation must not allocate the whole PDF');return readFile.call(this,file,...args);};
 try{assert.equal((await build('preview-cache-streamed')).status,'skipped');}finally{fs.readFileSync=readFile;}
 const goodPreview=fs.readFileSync(preview.output),previewTimes=fs.statSync(preview.output),damagedPreview=Buffer.from(goodPreview);damagedPreview[Math.floor(damagedPreview.length/2)]^=1;fs.writeFileSync(preview.output,damagedPreview);fs.utimesSync(preview.output,previewTimes.atime,previewTimes.mtime);
 const recoveredPreview=await build('same-size-preview-corruption');assert.equal(recoveredPreview.status,'built');assert.equal(recoveredPreview.backend,'texyon');assert.match(text(recoveredPreview.output),/BodyBBBB/);assert.notDeepEqual(fs.readFileSync(preview.output),damagedPreview);
 const validation=await b.request({op:'fullPass'});assert.equal(validation.rerun,false);
 const pdf=await b.request({op:'export',now:1700000000});const checked=path.join(out,'check.pdf');fs.writeFileSync(checked,pdf.data);assert.equal(text(checked),text(preview.output));
 const afterJump=await build('jump-after-preview','final');assert.equal(afterJump.output,preview.output);assert.equal(afterJump.synctex,true);assert.equal(b.engine,engine);
 fs.writeFileSync(main,source.replace('BodyAAAA','BodyCCCC'));const after=await build('save-after-jump');assert.equal(after.backend,'texyon');assert.equal(b.engine,engine);assert.match(text(after.output),/BodyCCCC/);
 fs.writeFileSync(bib,'@book{alpha,author={Alpha, Alice},title={UpdatedTitle},year={2021}}\n@book{beta,author={Beta, Bob},title={NewEntryTitle},year={2022}}');
 const changed=await build('bib-change');assert.match(changed.backend,/latexmk/);assert.equal(b.engine,null);assert.match(text(changed.output),/UpdatedTitle/);assert.doesNotMatch(text(changed.output),/OriginalTitle/);
 fs.writeFileSync(main,fs.readFileSync(main,'utf8').replace('\\cite{alpha}','\\cite{alpha,beta}'));const citation=await build('cite-added');assert.match(text(citation.output),/NewEntryTitle/);assert.equal(b.engine,null);
 const before=fs.readFileSync(citation.output);fs.writeFileSync(main,source.replace('BodyAAAA','\\unknowncommand'));await assert.rejects(b.build());assert.deepEqual(fs.readFileSync(citation.output),before);
 fs.writeFileSync(main,source);await build('repair');
 fs.unlinkSync(b.nativeSync);const repaired=await build('sync-regenerated','final');assert.equal(repaired.synctex,true);assert.ok(fs.existsSync(b.nativeSync));
 fs.writeFileSync(b.nativeSync,'corrupt');assert.equal((await build('sync-corruption-repaired','final')).synctex,true);assert.doesNotThrow(()=>zlib.gunzipSync(fs.readFileSync(b.nativeSync)));
 fs.writeFileSync(b.nativePdf,'corrupt');const repairedPdf=await build('pdf-corruption-repaired','final');assert.match(text(repairedPdf.output),/BodyAAAA/);
 const tiny=new SmartBuild({...config,output:path.join(out,'budget.pdf'),previewBudgetMs:100});
 try{await tiny.build();const old=fs.readFileSync(tiny.output);const disabled=await tiny.warmup();assert.equal(disabled.status,'warmup-disabled');assert.equal(tiny.engine,null);assert.deepEqual(fs.readFileSync(tiny.output),old);assert.equal((await tiny.warmup()).status,'warmup-disabled');}finally{await tiny.close();}
 await b.close();const original=b.request.bind(b);let compiling;
 b.request=async m=>{if(m.op==='compile')compiling=true;return original(m);};
 let warmFinished=false;const warming=b.warmup().finally(()=>{warmFinished=true;});while(!compiling){assert.equal(warmFinished,false,'Preparation must reach compile');await new Promise(r=>setTimeout(r,5));}b.cancelWarmup();assert.equal((await warming).status,'warmup-cancelled');assert.equal(b.engine,null);assert.equal((await b.build()).status,'skipped');b.request=original;
 const pureRoot=path.join(out,'pure');fs.mkdirSync(pureRoot);fs.writeFileSync(path.join(pureRoot,'main.tex'),String.raw`\documentclass{article}\begin{document}Hello\label{first} Ref \ref{first}.\end{document}`);
 const pure=new SmartBuild({root:pureRoot,primary:'main.tex',output:path.join(out,'pure.pdf'),previewConvergence:'blocking',route:'texyon',pureTeXyoN:true});
 try{const p=await pure.build('preview');assert.equal(p.referenceStatus,'converged');assert.equal((await pure.request({op:'fullPass'})).rerun,false);
  const saved=fs.readFileSync(p.output);fs.appendFileSync(path.join(pureRoot,'main.tex'),'\n% changed\n');let full=0;pure.request=async m=>{if(m.op==='fullPass'){full++;return {status:'passed',rerun:true};}if(m.op==='export')throw Error('Must not publish');return {};};
  await assert.rejects(pure.build('preview'),/Not converged/);assert.equal(full,5);assert.deepEqual(fs.readFileSync(p.output),saved);
 }finally{await pure.close();}
 await b.warmup();const request=b.request.bind(b);let editOnce=true;
 b.request=async m=>{const r=await request(m);if(m.op==='compile'&&editOnce){editOnce=false;fs.writeFileSync(path.join(root,'chapter.tex'),'ChapterBBBB.');}return r;};
 fs.appendFileSync(main,'\n% changed\n');assert.equal((await b.build('preview')).status,'superseded');b.request=request;
 const current=await b.build('preview');assert.match(text(current.output),/ChapterBBBB/);
 // Real resource-based rejection must release the engine and preserve the
 // native PDF; it must not export a high-residency preview first.
 await b.close();await b.build('final');const savedNative=fs.readFileSync(b.output),usage=b.memoryUsage;
 b.memoryUsage=async()=>1024;const rejected=await b.warmup();assert.equal(rejected.reason,'preview-memory-budget');assert.equal(b.engine,null);assert.deepEqual(fs.readFileSync(b.output),savedNative);b.memoryUsage=usage;
 const lock=path.join(b.state,'build.lock');fs.writeFileSync(lock,'test');try{await assert.rejects(b.build(),/Build locked/);}finally{fs.unlinkSync(lock);}
 const modeFile=path.join(out,'mode.json');
 for(const [mode,route] of [['hybrid','auto'],['latexmk','latexmk'],['texyon','texyon']]){
  fs.writeFileSync(modeFile,JSON.stringify({mode}));const routed=new SmartBuild({...config,modeFile,output:path.join(out,'mode-'+mode+'.pdf')});
  assert.equal(routed.config.route,route);if(mode==='texyon'){assert.equal(routed.config.pureTeXyoN,true);await assert.rejects(routed.build('final'),/Pure TeXyoN cannot validate bibliography/);await assert.rejects(routed.build('preview'),/requires a supplied bbl/);}await routed.close();
 }
 assert.throws(()=>new SmartBuild({...config,engine:'pdflatex',route:'texyon'}),/requires engine=xelatex/);
 const strict=new SmartBuild({...config,route:'latexmk',output:path.join(out,'strict.pdf')});
 try{await strict.build();const existing=fs.readdirSync(strict.state);strict.snapshotAsync=()=>{throw Error('Strict warmup must not read sources');};assert.equal((await strict.warmup()).status,'warmup-deferred');assert.equal(strict.engine,null);assert.deepEqual(fs.readdirSync(strict.state),existing);}finally{await strict.close();}
 for(const engine of ['pdflatex','lualatex']){const other=new SmartBuild({root:pureRoot,primary:'main.tex',output:path.join(out,engine+'.pdf'),engine});try{const r=await other.build('preview');assert.equal(r.reason,'strict-'+engine);assert.ok(r.runs.includes(engine));assert.equal((await other.warmup()).status,'warmup-deferred');assert.equal(other.engine,null);}finally{await other.close();}}
 console.log('PASS '+out);
}finally{await b.close();fs.writeFileSync(path.join(out,'results.json'),JSON.stringify(rows,null,2));}})().catch(e=>{console.error(e);process.exitCode=1;});
