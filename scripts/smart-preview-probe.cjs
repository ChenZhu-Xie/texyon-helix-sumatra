// Only use disposable .runtime fixtures; restores the input after the probe.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');const {SmartBuild}=require('./smart-build.cjs');
if(process.env.TEXYON_BOUNDED_JOB!=='1')throw Error('Use bounded-runner.exe');
const config=JSON.parse(fs.readFileSync(process.argv[2]));
if(!path.resolve(config.root).includes(path.sep+'.runtime'+path.sep))throw Error('Disposable runtime fixture required');
const builder=new SmartBuild(config),main=path.join(config.root,config.primary),original=fs.readFileSync(main),rows=[];
const report=path.join(builder.state,'preview-probe-'+Date.now()+'.json');
const edit=marker=>fs.writeFileSync(main,original.toString().replace('\\end{document}',marker+'\n\\end{document}'));
(async()=>{try{
 rows.push({label:'baseline',...await builder.build('final')});
 const warmed=await builder.warmup();rows.push({label:'prepare',...warmed});
 edit('SmartTailAAAA');rows.push({label:'first-preview',...await builder.build('preview')});const engine=builder.engine;
 edit('SmartTailBBBB');const result=await builder.build('preview');rows.push({label:'tail-edit',...result});
 if(warmed.status==='warmup-ready'){assert.equal(builder.engine,engine);assert.equal(result.syncedFiles,1);}
 else assert.match(result.backend,/latexmk/);
 const text=execFileSync('pdftotext',[result.output,'-'],{encoding:'utf8',windowsHide:true,maxBuffer:32*1024*1024,stdio:['ignore','pipe','ignore']});
 assert.match(text,/SmartTailBBBB/);assert.doesNotMatch(text,/SmartTailAAAA/);
 console.log('PASS '+report);
}finally{fs.writeFileSync(main,original);await builder.close();fs.writeFileSync(report,JSON.stringify(rows,null,2));console.log(JSON.stringify(rows));}})().catch(e=>{console.error(e);process.exitCode=1;});
