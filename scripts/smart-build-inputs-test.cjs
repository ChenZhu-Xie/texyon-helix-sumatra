const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {SmartBuild}=require('./smart-build.cjs');
const out=path.resolve(__dirname,'../.runtime/input-check-'+Date.now()),root=path.join(out,'src');fs.mkdirSync(root,{recursive:true});
const main=path.join(root,'main.tex'),extra=path.join(out,'external.dat');
const source=word=>String.raw`\documentclass{article}\begin{document}${word}\input{chapter}\end{document}`;
fs.writeFileSync(main,source('BodyAAAA'));fs.writeFileSync(path.join(root,'chapter.tex'),'ChapterAAAA');fs.writeFileSync(extra,'ExtraAAAA');
const b=new SmartBuild({root,primary:'main.tex',output:path.join(out,'result.pdf'),extraDependencies:[extra,extra]});
const text=()=>execFileSync('pdftotext',[b.output,'-'],{encoding:'utf8',windowsHide:true});
function rewrite(file,bytes){const times=fs.statSync(file);fs.writeFileSync(file,bytes);fs.utimesSync(file,times.atime,times.mtime);}
(async()=>{try{
 await b.build('preview');const originalSnapshot=b.snapshotAsync;const phases=[];
 b.snapshotAsync=async function(...args){const result=await originalSnapshot.apply(this,args);phases.push(result);return result;};
 let cached;try{cached=await b.build('preview');}finally{b.snapshotAsync=originalSnapshot;}
 assert.equal(cached.status,'skipped');assert.equal(phases.length,2,'Entry and fresh publication checks only');
 assert.equal(b.lastPublicationIO.reusedCandidates,2,'Entry hashes seed preparation only; final verification remains fresh');
 for(const phase of phases){assert.equal(phase.io.reads,3+b.cache.dependencies.length,'Two sources and one external dependency, deduplicated');assert.equal(phase.files,undefined,'Unchanged native output must not load source buffers');assert.equal(phase.io.contentBytes,0);}
 const baseline=b.snapshot();rewrite(main,source('BodyBBBB'));assert.notEqual(b.snapshot().key,baseline.key);assert.equal((await b.build('preview')).status,'built');assert.match(text(),/BodyBBBB/);
 // Failed preparation retry advice must not keep re-reading a dirty project
 // every second. Memory deferral uses a whole cooldown before another check.
 const policy=b.performancePolicy,scope=b.policyKey(b.snapshot());policy.native(scope,2000,1);policy.timedOut(scope,5000);
 assert.equal(b.warmupRetryDelayMs({status:'warmup-deferred'}),null);
 assert.equal(b.warmupRetryDelayMs({status:'warmup-deferred',reason:'system-memory-reserve'}),policy.options.cooldownMs);
 policy.scope('reset-test-only');
 const externalKey=b.snapshot().key;rewrite(extra,'ExtraBBBB');assert.notEqual(b.snapshot().key,externalKey);await b.build('preview');
 // An externally damaged staged input is detected by content even if its
 // timestamp, length and source manifest still appear unchanged.
 rewrite(path.join(b.nativeWork,'chapter.tex'),'ChapterXXXX');rewrite(main,source('BodyCCCC'));
 await b.build('preview');assert.match(text(),/ChapterAAAA/);assert.doesNotMatch(text(),/ChapterXXXX/);
 const published=fs.readFileSync(b.output);rewrite(main,source('BodyDDDD'));let changed=false;
 const watcher=fs.watch(b.state,(_,name)=>{
  if(!changed&&String(name).startsWith('latexmk-')){changed=true;rewrite(main,source('BodyEEEE'));}
 });
 try{await assert.rejects(b.build('final'),/Inputs changed while building/);}finally{watcher.close();}
 assert.equal(changed,true);assert.deepEqual(fs.readFileSync(b.output),published,'Stale native work must not replace the PDF');
 await b.build('final');assert.match(text(),/BodyEEEE/);
 console.log('PASS two source/external reads, same-mtime changes, staged corruption and edit-during-native guard '+out);
}finally{await b.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
