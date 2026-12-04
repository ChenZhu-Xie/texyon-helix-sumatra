// Focused actual-service regression on the same fixtures as mode-benchmark.
const fs=require('node:fs'),path=require('node:path'),net=require('node:net'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {SmartBuild}=require('./smart-build.cjs');
if(process.env.TEXYON_BOUNDED_JOB!=='1')throw Error('Use bounded runner');
const [fixtureFile,output]=process.argv.slice(2),fixture=JSON.parse(fs.readFileSync(fixtureFile)),out=path.resolve(output);
const runtime=path.resolve(__dirname,'../.runtime'),relative=path.relative(runtime,out);
if(!relative||relative.startsWith('..')||path.isAbsolute(relative)||fs.existsSync(out))throw Error('Choose a new .runtime subdirectory');
const root=path.join(out,'src');fs.cpSync(fixture.root,root,{recursive:true});
const primary=path.join(root,fixture.primary),bib=path.join(root,'mode-bench.bib'),modeFile=path.join(out,'mode.json'),pipe='\\\\.\\pipe\\hybrid-fix-'+process.pid;
fs.writeFileSync(modeFile,JSON.stringify({mode:'hybrid'}));
const config=path.join(out,'config.json');fs.writeFileSync(config,JSON.stringify({root,primary:fixture.primary,engine:fixture.engine,output:path.join(out,'doc.pdf'),modeFile,pipe,previewWarmupDelayMs:100}));
const result={sample:fixture.sample,rows:[],warmups:[]};let builder;
const nativeBuild=SmartBuild.prototype.build,nativeWarmup=SmartBuild.prototype.warmup;
SmartBuild.prototype.build=function(...args){builder=this;return nativeBuild.apply(this,args);};
SmartBuild.prototype.warmup=async function(){const start=Date.now(),r=await nativeWarmup.call(this);result.warmups.push({...r,elapsedMs:Date.now()-start,previewPolicy:this.performancePolicy?.state&&JSON.parse(JSON.stringify(this.performancePolicy.state))});save();return r;};
function save(){fs.writeFileSync(path.join(out,'results.json'),JSON.stringify(result,null,2));}
process.argv[2]=config;require('./helix-build-service.cjs');
function request(data){return new Promise((resolve,reject)=>{let response='';const s=net.connect(pipe,()=>s.write(JSON.stringify(data)+'\n'));s.on('data',b=>response+=b);s.on('error',reject);s.on('end',()=>{try{const r=JSON.parse(response);if(r.error)throw Error(r.error);resolve(r);}catch(e){reject(e);}});});}
const logCount=()=>builder?fs.readdirSync(builder.state).filter(n=>n.startsWith('latexmk-')).length:0;
async function run(label,data={}){
 const before=logCount(),start=Date.now(),r=await request(data),end=Date.now();
 const text=execFileSync('pdftotext',['-layout',r.output,'-'],{encoding:'utf8',windowsHide:true,maxBuffer:32*1024*1024,stdio:['ignore','pipe','ignore']});
 const source=fs.readFileSync(primary,'utf8'),markers=source.match(/BENCH(?:START|MIDDLE|END)[AB]{4}/g);
 for(const marker of markers)assert.ok(text.includes(marker));
 const title=fs.readFileSync(bib,'utf8').match(/title=\{(BenchAlpha[A-Z]+)\}/)[1];assert.ok(text.includes(title));
 const row={label,startEpochMs:start,endEpochMs:end,totalMs:end-start,newNativeCalls:logCount()-before,...r,pages:(text.match(/\f/g)||[]).length,bodyCurrent:true,referencesCurrent:true,previewPolicy:builder?.performancePolicy?.state&&JSON.parse(JSON.stringify(builder.performancePolicy.state))};
 if(fixture.sample.startsWith('thesis'))assert.equal(row.pages,205);
 result.rows.push(row);save();console.log(JSON.stringify({label,ms:row.totalMs,backend:r.backend,status:r.status,newNativeCalls:row.newNativeCalls,pages:row.pages}));
 return row;
}
const delay=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{try{
 await delay(50);const first=await run('initial');assert.equal(first.backend.includes('latexmk'),true);
 const jump=await run('jump-after-initial',{jump:true});assert.equal(jump.newNativeCalls,0);assert.equal(jump.output,first.output);assert.equal(jump.synctex,true);
 if(fixture.engine==='xelatex'){
  const start=Date.now();while(!result.warmups.some(r=>['warmup-ready','warmup-disabled'].includes(r.status))){if(Date.now()-start>12000)throw Error('Warmup not completed');await delay(20);}
 }
 fs.writeFileSync(primary,fs.readFileSync(primary,'utf8').replace('BENCHENDAAAA','BENCHENDBBBB'));await run('body-end');
 const afterBody=await run('jump-after-body',{jump:true});assert.equal(afterBody.output,first.output);
 fs.writeFileSync(bib,fs.readFileSync(bib,'utf8').replace('BenchAlphaAAAA','BenchAlphaBBBB'));
 const edited=await run('bib-title');assert.equal(edited.backend.includes('latexmk'),true);assert.equal(edited.newNativeCalls,1);assert.equal(edited.synctex,true);assert.equal(edited.timings.compileMs,undefined);
 const afterBib=await run('jump-after-bib',{jump:true});assert.equal(afterBib.newNativeCalls,0);
 fs.writeFileSync(primary,fs.readFileSync(primary,'utf8').replace('BENCHENDBBBB','BENCHENDAAAA'));const saved=await run('save-after-jump');assert.equal(saved.output,first.output);
 const unchanged=await run('unchanged');assert.equal(unchanged.status,'skipped');assert.equal(unchanged.newNativeCalls,0);
 assert.equal(fs.existsSync(path.join(root,fixture.primary.replace('.tex','.pdf'))),false);
 result.completed=true;
}catch(e){result.error=e.stack;process.exitCode=1;}
finally{await request({stop:true});save();}})().catch(e=>{console.error(e);process.exitCode=1;});
