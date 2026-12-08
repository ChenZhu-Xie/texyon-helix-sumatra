const fs=require('node:fs'),path=require('node:path'),net=require('node:net'),assert=require('node:assert/strict');
const {SmartBuild}=require('./smart-build.cjs');
const out=path.resolve(__dirname,'../.runtime/io-pipe-'+Date.now()),root=path.join(out,'src');fs.mkdirSync(root,{recursive:true});
fs.writeFileSync(path.join(root,'main.tex'),String.raw`\documentclass{article}\begin{document}ResponsiveAAAA\end{document}`);
fs.writeFileSync(path.join(root,'asset.dat'),Buffer.alloc(32*1024*1024,65));
const pipe='\\\\.\\pipe\\io-pipe-'+process.pid,modeFile=path.join(out,'mode.json');fs.writeFileSync(modeFile,JSON.stringify({mode:'hybrid'}));
const config=path.join(out,'config.json');fs.writeFileSync(config,JSON.stringify({root,primary:'main.tex',output:path.join(out,'result.pdf'),modeFile,pipe,previewWarmupDelayMs:60000}));
const snapshot=SmartBuild.prototype.snapshotAsync,cancel=SmartBuild.prototype.cancelWarmup,build=SmartBuild.prototype.build;
let armed=false,inFlight=false,tracked=false,start,end,received,sent;const builds=[];
SmartBuild.prototype.snapshotAsync=async function(...args){
 const watch=armed&&!tracked;if(watch){tracked=true;inFlight=true;start=performance.now();}
 try{return await snapshot.apply(this,args);}finally{if(watch){end=performance.now();inFlight=false;}}
};
SmartBuild.prototype.cancelWarmup=function(){if(armed&&inFlight)received=performance.now();return cancel.call(this);};
SmartBuild.prototype.build=async function(...args){const result=await build.apply(this,args);if(armed)builds.push(result);return result;};
process.argv[2]=config;require('./helix-build-service.cjs');
const request=data=>new Promise((resolve,reject)=>{let response='';const s=net.connect(pipe,()=>s.write(JSON.stringify(data)+'\n'));s.on('data',b=>response+=b);s.on('error',reject);s.on('end',()=>{try{const r=JSON.parse(response);if(r.error)throw Error(r.error);resolve(r);}catch(e){reject(e);}});});
const delay=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{try{
 await delay(50);await request({});armed=true;
 const first=request({});const waitStart=Date.now();while(!inFlight){if(Date.now()-waitStart>10000)throw Error('Snapshot not entered');await delay(1);}
 sent=performance.now();const jump=request({jump:true});const results=await Promise.all([first,jump]);
 assert.ok(received>=sent&&received<end,'New pipe request must be accepted while worker snapshot is running');
 assert.equal(builds[0].stage,'during-snapshot');assert.ok(results.every(x=>x.coalescedRequests===2&&x.synctex));
 assert.match(require('node:child_process').execFileSync('pdftotext',[results[0].output,'-'],{encoding:'utf8',windowsHide:true}),/ResponsiveAAAA/);
 fs.writeFileSync(path.join(out,'results.json'),JSON.stringify({assetMiB:32,snapshotMs:end-start,receiveDelayMs:received-sent,acceptedWhileSnapshot:true,obsoleteStage:builds[0].stage,coalesced:2},null,2));
 console.log('PASS new pipe request accepted during actual snapshot, old batch skipped, latest SyncTeX output '+out);
}finally{await request({stop:true});SmartBuild.prototype.snapshotAsync=snapshot;SmartBuild.prototype.cancelWarmup=cancel;SmartBuild.prototype.build=build;}})().catch(e=>{console.error(e);process.exitCode=1;});
