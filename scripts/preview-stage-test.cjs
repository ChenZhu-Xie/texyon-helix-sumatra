const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{execFileSync}=require('node:child_process');
const {SmartBuild}=require('./smart-build.cjs');
if(process.env.TEXYON_BOUNDED_JOB!=='1')throw Error('Use bounded runner');
const out=path.resolve(__dirname,'../.runtime/preview-stage-'+Date.now()),root=path.join(out,'src');fs.mkdirSync(root,{recursive:true});
const main=path.join(root,'main.tex'),chapter=path.join(root,'chapter.tex'),source=n=>String.raw`\documentclass{article}\begin{document}Main${n}.\input{chapter}\end{document}`;
fs.writeFileSync(main,source('AAAA'));fs.writeFileSync(chapter,'ChapterAAAA.');
const b=new SmartBuild({root,primary:'main.tex',output:path.join(out,'document.pdf'),unifiedOutput:true,previewPolicy:{paybackEdits:10000,minSavingMs:0,minSavingRatio:0}});
(async()=>{try{
 await b.build('final');assert.equal((await b.warmup()).status,'warmup-ready');const resident=b.engine,saved=fs.readFileSync(b.output),write=fs.promises.writeFile;
 fs.writeFileSync(main,source('BBBB'));fs.writeFileSync(chapter,'ChapterBBBB.');let obsolete=false;
 fs.promises.writeFile=async function(file,...args){const result=await write.call(this,file,...args);if(file===path.join(b.work,'chapter.tex'))obsolete=true;return result;};
 let result;try{result=await b.build('preview',{isSuperseded:()=>obsolete});}finally{fs.promises.writeFile=write;}
 assert.equal(result.stage,'during-preview-stage');assert.equal(b.engine,resident);assert.deepEqual(fs.readFileSync(b.output),saved);
 // Revert a partly written file to the accepted engine version. The next
 // staging must repair disk state even though engine.last already matches it.
 fs.writeFileSync(main,source('CCCC'));fs.writeFileSync(chapter,'ChapterAAAA.');
 const latest=await b.build('preview');assert.equal(b.engine,resident);assert.equal(latest.backend,'texyon');assert.equal(latest.referenceStatus,'provisional');assert.equal(latest.requiresConvergence,true);
 assert.equal(fs.readFileSync(path.join(b.work,'chapter.tex'),'utf8'),'ChapterAAAA.');
 const text=execFileSync('pdftotext',[b.output,'-'],{encoding:'utf8',windowsHide:true});assert.match(text,/MainCCCC/);assert.match(text,/ChapterAAAA/);assert.doesNotMatch(text,/BBBB/);
 fs.writeFileSync(path.join(out,'results.json'),JSON.stringify({skippedAt:result.stage,enginePreserved:true,partialStagingRepaired:true,latest:{backend:latest.backend,passes:latest.passes}},null,2));
 console.log('PASS partial async preview staging cancellation, resident reuse and reverted-input repair '+out);
}finally{await b.close();}})().catch(error=>{console.error(error);process.exitCode=1;});
