// Experimental binary only. This never changes the production engine/config.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const {performance}=require('node:perf_hooks');
if(process.env.TEXYON_BOUNDED_JOB!=='1')throw Error('Use bounded runner');
const [fixtureFile,binaryFile,seedFile,output,selection='all']=process.argv.slice(2);
assert.ok(['all','page-tail'].includes(selection));
const fixture=JSON.parse(fs.readFileSync(fixtureFile)),binary=path.resolve(binaryFile),out=path.resolve(output);
const repo=path.resolve(__dirname,'..'),runtime=path.join(repo,'.runtime'),rel=path.relative(runtime,out);
if(!rel||rel.startsWith('..')||path.isAbsolute(rel)||fs.existsSync(out))throw Error('New .runtime output directory required');
if(!binary.startsWith(runtime+path.sep))throw Error('Use an isolated experimental binary');
const root=path.join(out,'src');fs.cpSync(fixture.root,root,{recursive:true});
const primary=fixture.primary,main=path.join(root,primary),stem=path.basename(primary,'.tex');
fs.copyFileSync(seedFile,path.join(root,stem+'.bbl'));
let source=fs.readFileSync(main,'utf8').replace('BENCHSTARTAAAA\\par','BENCHSTARTAAAA\\par\\label{auxfirst} Reference \\pageref{auxfirst}.\\par');
if(selection==='page-tail')source=source.replace('BENCHSTARTAAAA','BENCHSTARTBBBB').replace('BENCHMIDDLEAAAA','BENCHMIDDLEBBBB').replace('\\end{document}','\\par New label.\\label{auxnew}\\par\n\\end{document}');
fs.writeFileSync(main,source);
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const result={sample:fixture.sample,selection,experimental:true,binarySha256:hash(fs.readFileSync(binary)),patchManifest:JSON.parse(fs.readFileSync(path.join(runtime,'aux-patch-manifest.json'))),rows:[],seedBibliographySha256:hash(fs.readFileSync(seedFile)),note:'Supplied bbl only; not bibliography regeneration. Timed shortcut excludes validation, text extraction and report writes. Reference text equality is not pixel equivalence. Stable means generated-file fingerprints preserved a prior verified full pass within one session.'};
const save=()=>fs.writeFileSync(path.join(out,'results.json'),JSON.stringify(result,null,2));
const ext=path.join(repo,'.tools/texyon-v0.4.0/extension');const {NativeEngine}=require(path.join(ext,'engine.js'));
const engine=new NativeEngine(binary,{cwd:root,pack:path.join(ext,'pack'),checkpointMib:256,onExit:()=>{},onStderr:s=>fs.appendFileSync(path.join(out,'engine.log'),s)});
let revision=0,files={},texts={};
async function request(m){let timer;try{return await Promise.race([engine.request(m),new Promise((_,reject)=>{timer=setTimeout(()=>{engine.process.kill();reject(Error('Timeout '+m.op));},180000);})]);}finally{clearTimeout(timer);}}
function check(r){assert.ok(r.published);assert.ok(!r.aborted&&!r.tailPending&&r.outcome!=='errors');assert.ok(!r.diagnostics?.append?.some(d=>d.severity==='error'));}
const extract=file=>{
 const r=spawnSync('pdftotext',['-layout',file,'-'],{encoding:'utf8',windowsHide:true,maxBuffer:32*1024*1024,stdio:['ignore','pipe','pipe']});
 if(r.error)throw r.error;assert.equal(r.status,0,'pdftotext must succeed');
 if(r.stderr)fs.appendFileSync(path.join(out,'pdf-text-warnings.log'),path.basename(file)+'\n'+r.stderr);
 const text=r.stdout;return {text,sha256:hash(text),pages:(text.match(/\f/g)||[]).length,warnings:!!r.stderr};
};
async function compile(){
 const next={};for(const name of Object.keys({...files,[primary]:1})){
  const text=fs.readFileSync(path.join(root,name),'utf8');if(texts[name]!==text){texts[name]=text;files[name]=++revision;next[name]=text;}
 }
 return request({op:'compile',files,texts:next,edits:{},viewport:null});
}
async function run(label,{expectInvalidation=false,validate=true}={}){
 const startEpochMs=Date.now(),t=performance.now(),report=await compile(),compileMs=performance.now()-t;check(report);
 const q=performance.now(),aux=await request({op:'auxiliaryState'}),queryMs=performance.now()-q;assert.equal(aux.status,'auxiliaryState');
 let passes=0,r=report;const settle=performance.now();
 if(!aux.stable){do{r=await request({op:'fullPass'});check(r);passes++;assert.equal(r.status,'passed');}while(r.rerun&&passes<5);assert.equal(r.rerun,false,'Five passes did not converge');}
 const settleMs=performance.now()-settle,e=performance.now(),pdf=await request({op:'export',now:1700000000});assert.equal(pdf.status,'exported');
 const exportMs=performance.now()-e,totalMs=performance.now()-t,endEpochMs=startEpochMs+totalMs;
 const file=path.join(out,label+'.pdf');fs.writeFileSync(file,pdf.data);const extracted=extract(file);
 for(const marker of source.match(/BENCH(?:START|MIDDLE|END)[AB]{4}/g))assert.ok(extracted.text.includes(marker),label+' missing '+marker);
 for(const marker of ['INSERTION','INSERTIONTWO'])if(source.includes(marker))assert.ok(extracted.text.includes(marker),label+' missing '+marker);
 if(files['aux-chapter.tex'])assert.ok(extracted.text.includes(fs.readFileSync(path.join(root,'aux-chapter.tex'),'utf8').match(/Cross[AB]{4}/)[0]),'Child file text must be current');
 const row={label,startEpochMs,endEpochMs,compileMs,queryMs,settleMs,exportMs,totalMs,aux,passes,pages:extracted.pages,textSha256:extracted.sha256,textExtractionWarnings:extracted.warnings,reusedPrefix:report.reusedPrefix,shipouts:report.shipouts};
 result.rows.push(row);save();console.log(JSON.stringify({label,totalMs,compileMs,queryMs,stable:aux.stable,changed:aux.changedFiles,passes,pages:row.pages}));
 if(validate){const v=performance.now(),full=await request({op:'fullPass'});check(full);row.validationFullPassMs=performance.now()-v;row.validationRerun=full.rerun;
  const control=await request({op:'export',now:1700000000});const controlFile=path.join(out,label+'-full.pdf');fs.writeFileSync(controlFile,control.data);const verified=extract(controlFile);
  row.validationTextMatches=extracted.sha256===verified.sha256;row.validationPages=verified.pages;row.validationTextExtractionWarnings=verified.warnings;save();assert.equal(full.rerun,false,label+' shortcut was not converged');assert.equal(row.validationTextMatches,true,label+' fullPass changes output');
 }
 if(expectInvalidation)assert.equal(aux.stable,false,label+' must invalidate baseline');
 return row;
}
function edit(from,to){assert.ok(source.includes(from));source=source.replace(from,to);fs.writeFileSync(main,source);}
(async()=>{try{
 assert.equal((await request({op:'open',format:'latex',primary,root,raster:true,buildDate:1700000000})).status,'ok');
 const unknown=await request({op:'auxiliaryState'});assert.equal(unknown.stable,false);
 await run(selection==='all'?'initial':'focus-initial',{expectInvalidation:true});
 if(selection==='all'){
 edit('BENCHENDAAAA','BENCHENDBBBB');await run('tail-1',{validate:false});
 edit('BENCHENDBBBB','BENCHENDAAAA');await run('tail-2');
 edit('BENCHMIDDLEAAAA','BENCHMIDDLEBBBB');await run('middle');
 edit('BENCHSTARTAAAA','BENCHSTARTBBBB');await run('head');
 edit('\\end{document}','\\par New label.\\label{auxnew}\\par\n\\end{document}');await run('new-label',{expectInvalidation:true});
 }else{
  edit('BENCHSTARTBBBB','\\newpage INSERTION\\par BENCHSTARTBBBB');await run('empty-page-break');
  edit('\\newpage INSERTION\\par BENCHSTARTBBBB','BENCHSTARTBBBB');
 }
 const previousPages=result.rows.at(-1).pages;
 edit('BENCHSTARTBBBB','INSERTION\\par\\newpage INSERTIONTWO\\par\\newpage BENCHSTARTBBBB');
 const inserted=await run('page-insert',{expectInvalidation:true});assert.ok(inserted.pages>previousPages,'Page insertion must increase the page count');
 edit('\\end{document}','\\input{aux-chapter}\n\\end{document}');fs.writeFileSync(path.join(root,'aux-chapter.tex'),'CrossAAAA.\\par');files['aux-chapter.tex']=0;await run('cross-file-add');
 fs.writeFileSync(path.join(root,'aux-chapter.tex'),'CrossBBBB.\\par');await run('cross-file-edit');
 edit('\\end{document}','\\undefinedAuxExperimentCommand\n\\end{document}');const bad=await compile();assert.ok(bad.outcome==='errors'||bad.aborted||bad.published===false||bad.diagnostics?.append?.some(d=>d.severity==='error'));assert.equal((await request({op:'auxiliaryState'})).stable,false);
 result.errorInvalidatesBaseline=true;result.completed=true;
}catch(e){result.error=e.stack;process.exitCode=1;console.error(e.message);}
finally{await engine.close();save();}})();
