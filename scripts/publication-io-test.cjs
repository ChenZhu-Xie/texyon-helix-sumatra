const fs=require('node:fs'),path=require('node:path'),zlib=require('node:zlib'),assert=require('node:assert/strict');
const {SmartBuild}=require('./smart-build.cjs');
const {ContentReads}=require('./content-reads.cjs');
if(process.env.TEXYON_BOUNDED_JOB!=='1')throw Error('Use bounded runner');
const out=path.resolve(__dirname,'../.runtime/publication-io-'+Date.now()),root=path.join(out,'src');fs.mkdirSync(root,{recursive:true});
const main=path.join(root,'main.tex'),source=String.raw`\documentclass{article}\begin{document}PublishAAAA\end{document}`;fs.writeFileSync(main,source);
const b=new SmartBuild({root,primary:'main.tex',output:path.join(out,'document.pdf')}),rows=[];
(async()=>{try{
 await b.build('final');const s=await b.snapshotAsync({contents:false}),pdf=fs.readFileSync(b.output),syncOutput=b.output.replace(/\.pdf$/i,'.synctex.gz'),sync=fs.readFileSync(syncOutput),nativePdf=fs.readFileSync(b.nativePdf),nativeSync=fs.readFileSync(b.nativeSync),snapshot=b.snapshotAsync;
 async function rejected(label,setup,inject,pattern){
  setup();let entered=false;b.snapshotAsync=async function(...args){entered=true;inject();return snapshot.apply(this,args);};
  try{
   await assert.rejects(b.publishNativeAsync(s),pattern);assert.ok(entered||label==='invalid-pdf');
   assert.deepEqual(fs.readFileSync(b.output),pdf,'PDF preserved: '+label);assert.deepEqual(fs.readFileSync(syncOutput),sync,'SyncTeX preserved: '+label);
   assert.equal(fs.existsSync(b.output+'.staged'),false);assert.equal(fs.existsSync(syncOutput+'.staged'),false);rows.push({case:label,preserved:true});
  }finally{b.snapshotAsync=snapshot;fs.writeFileSync(main,source);fs.writeFileSync(b.nativePdf,nativePdf);fs.writeFileSync(b.nativeSync,nativeSync);}
 }
 const nextPdf=()=>fs.writeFileSync(b.nativePdf,Buffer.concat([nativePdf,Buffer.from('\n% next publication\n')]));
 const cachedReads=new ContentReads({streaming:true});assert.equal(b.validCache(s,cachedReads),true);
 const cachedFiles=cachedReads.stats.reads;await b.publishNativeAsync(s,{reads:cachedReads});assert.equal(b.lastPublicationIO.reusedCandidates,2);assert.equal(cachedFiles,2);
 rows.push({case:'entry-digests-reused',candidates:b.lastPublicationIO.reusedCandidates,asynchronousFiles:b.lastPublicationIO.asynchronous.files});
 const staleReads=new ContentReads({streaming:true});assert.equal(b.validCache(s,staleReads),true);fs.appendFileSync(b.nativePdf,'\n% changed after entry check\n');
 try{await assert.rejects(b.publishNativeAsync(s,{reads:staleReads}),/Native output changed/);assert.deepEqual(fs.readFileSync(b.output),pdf);assert.deepEqual(fs.readFileSync(syncOutput),sync);rows.push({case:'entry-candidates-revalidated',preserved:true});}
 finally{fs.writeFileSync(b.nativePdf,nativePdf);}
 await rejected('source-changed',nextPdf,()=>{const t=fs.statSync(main);fs.writeFileSync(main,source.replace('AAAA','BBBB'));fs.utimesSync(main,t.atime,t.mtime);},/Inputs changed/);
 await rejected('native-changed',nextPdf,()=>fs.appendFileSync(b.nativePdf,'\n% unexpected native change\n'),/Native output changed/);
 await rejected('staged-pdf-changed',nextPdf,()=>fs.writeFileSync(b.output+'.staged','corrupt'),/Publication candidate changed/);
 await rejected('staged-synctex-changed',()=>{nextPdf();fs.writeFileSync(b.nativeSync,zlib.gzipSync(Buffer.concat([zlib.gunzipSync(nativeSync),Buffer.from('\n')])));},()=>fs.writeFileSync(syncOutput+'.staged','corrupt'),/Publication candidate changed/);
 await rejected('mapped-cache-changed',nextPdf,()=>fs.writeFileSync(path.join(b.state,'mapped.synctex.gz'),'corrupt'),/Native output changed/);
 await rejected('invalid-pdf',()=>fs.writeFileSync(b.nativePdf,'not a PDF'),()=>{},/Invalid PDF/);
 await b.publishNativeAsync(s);assert.deepEqual(fs.readFileSync(b.output),pdf);assert.deepEqual(fs.readFileSync(syncOutput),sync);
 for(const [file,original,kind] of [[b.output,pdf,'pdf'],[syncOutput,sync,'synctex']]){
  const times=fs.statSync(file),damaged=Buffer.from(original);damaged[damaged.length-1]^=1;fs.writeFileSync(file,damaged);fs.utimesSync(file,times.atime,times.mtime);
  await b.publishNativeAsync(s);assert.deepEqual(fs.readFileSync(file),original);assert.equal(b.lastPublication[kind],'written');rows.push({case:'hinted-same-mtime-'+kind+'-repair',repaired:true});
 }
 const damaged=Buffer.from(pdf);damaged[damaged.length-1]^=1;fs.writeFileSync(b.output,damaged);let validations=0;
 b.snapshotAsync=async function(...args){if(++validations===2)fs.writeFileSync(main,source.replace('AAAA','BBBB'));return snapshot.apply(this,args);};
 try{await assert.rejects(b.publishNativeAsync(s),/Inputs changed/);assert.equal(validations,2);assert.deepEqual(fs.readFileSync(b.output),damaged);rows.push({case:'hint-repair-rechecks-sources',preserved:true});}
 finally{b.snapshotAsync=snapshot;fs.writeFileSync(main,source);fs.writeFileSync(b.output,pdf);}
 assert.ok(b.lastPublicationIO.final.maxReadBufferBytes<=256*1024);rows.push({case:'recovery',publication:b.lastPublication,io:b.lastPublicationIO});
 fs.writeFileSync(path.join(out,'results.json'),JSON.stringify({rows},null,2));console.log('PASS staged native publication, same-mtime edits, output/candidate corruption, invalid PDF and bounded final reads '+out);
}finally{await b.close();}})().catch(error=>{console.error(error);process.exitCode=1;});
