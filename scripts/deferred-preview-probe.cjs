const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {performance}=require('node:perf_hooks');
if(process.env.TEXYON_BOUNDED_JOB!=='1')throw Error('Use bounded runner');
const [kind,configFile,moduleFile,output,environmentFile]=process.argv.slice(2),runtime=path.resolve(__dirname,'../.runtime'),config=JSON.parse(fs.readFileSync(configFile));
for(const file of [config.root,config.output,output]){const rel=path.relative(runtime,path.resolve(file));if(!rel||rel.startsWith('..')||path.isAbsolute(rel))throw Error('Use disposable .runtime paths');}
const environment=JSON.parse(fs.readFileSync(environmentFile));for(const name of ['PATH','FONTCONFIG_FILE','TEXINPUTS','BIBINPUTS']){if(environment[name]===undefined)delete process.env[name];else process.env[name]=environment[name];}
const {SmartBuild}=require(path.resolve(moduleFile)),b=new SmartBuild(config),rows=[],hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const request=b.request.bind(b);let ops=[];b.request=async m=>{const start=performance.now(),result=await request(m);ops.push({op:m.op,ms:performance.now()-start,rerun:result.rerun});return result;};
const main=path.join(b.root,b.primary),warnings=path.join(path.dirname(output),'pdf-text-warnings.log');
function inspect(file){const result=require('node:child_process').spawnSync('pdftotext',['-layout',file,'-'],{encoding:'utf8',windowsHide:true,maxBuffer:32*1024*1024});if(result.status!==0)throw Error('PDF extraction failed');if(result.stderr)fs.appendFileSync(warnings,result.stderr);return {text:result.stdout,pages:(result.stdout.match(/\f/g)||[]).length};}
let reference;
async function measured(label){
 ops=[];const cpu=process.cpuUsage(),start=performance.now(),preview=await b.build('preview'),firstMs=performance.now()-start,usage=process.cpuUsage(cpu),foregroundOps=ops;
 assert.equal(preview.backend,'texyon');assert.equal(preview.status,'built');
 const displayed=inspect(preview.output),source=fs.readFileSync(main,'utf8'),token=kind==='thesis'?source.match(/BENCHEND[AB]{4}/)[0]:source.match(/Probe\d{4}/)[0];assert.ok(displayed.text.includes(token));
 ops=[];let settled,settleMs=0;
 if(preview.requiresConvergence){const t=performance.now();settled=await b.converge();settleMs=performance.now()-t;assert.equal(settled.status,'converged');assert.ok(!foregroundOps.some(op=>op.op==='fullPass'));}
 const stable=inspect(preview.output),normalized=hash(stable.text.replaceAll(/Probe\d{4}|BENCHEND[AB]{4}/g,'EDITMARKER'));
 if(reference)assert.equal(normalized,reference);else reference=normalized;
 rows.push({label,firstMs,settleMs,timeToStableMs:firstMs+settleMs,foregroundCpuMs:(usage.user+usage.system)/1000,convergence:preview.convergence||'converged',firstPages:displayed.pages,stablePages:stable.pages,foregroundOps,backgroundOps:ops,memoryChecks:preview.timings?.memoryChecks,normalizedStableTextSha256:normalized});
 fs.writeFileSync(output,JSON.stringify({kind,module:moduleFile,environmentKey:hash(JSON.stringify(environment)),rows,completed:false},null,2));
}
(async()=>{try{
 if(kind==='short'){await b.build('final');assert.equal((await b.warmup()).status,'warmup-ready');}
 else {assert.equal(kind,'thesis');await measured('cold-first-preview');}
 for(let i=0;i<(kind==='short'?3:2);i++){
  const source=fs.readFileSync(main,'utf8');
  if(kind==='short'){const token=source.match(/Probe\d{4}/)[0];fs.writeFileSync(main,source.replace(token,'Probe'+String(Number(token.slice(5))+1).padStart(4,'0')));}
  else{const token=source.match(/BENCHEND[AB]{4}/)[0];fs.writeFileSync(main,source.replace(token,token.endsWith('AAAA')?'BENCHENDBBBB':'BENCHENDAAAA'));}
  await measured('end-edit-'+(i+1));
 }
 let validation;
 if(kind==='thesis'){
  const before=inspect(b.previewOutput),pass=await b.request({op:'fullPass'});assert.equal(pass.rerun,false);const pdf=await b.request({op:'export',now:1700000000}),file=path.join(path.dirname(output),'validation.pdf');fs.writeFileSync(file,pdf.data);const after=inspect(file);assert.equal(after.text,before.text);assert.equal(after.pages,before.pages);validation={rerun:false,textMatches:true,pages:after.pages};
 }
 await b.close();fs.writeFileSync(output,JSON.stringify({kind,module:moduleFile,environmentKey:hash(JSON.stringify(environment)),rows,validation,completed:true},null,2));console.log('PASS '+kind+' deferred-preview timing '+output);
}finally{await b.close();}})().catch(error=>{console.error(error);process.exitCode=1;});
