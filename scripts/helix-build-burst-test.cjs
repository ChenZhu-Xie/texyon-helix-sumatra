const fs=require('node:fs'),path=require('node:path'),net=require('node:net'),assert=require('node:assert/strict');
const {SmartBuild}=require('./smart-build.cjs');
const out=path.resolve(__dirname,'../.runtime/service-burst-'+Date.now()),root=path.join(out,'src');fs.mkdirSync(root,{recursive:true});
const source=word=>String.raw`\documentclass{article}\begin{document}${word}\end{document}`,main=path.join(root,'main.tex');fs.writeFileSync(main,source('InitialAAAA'));
const modeFile=path.join(out,'mode.json'),pipe='\\\\.\\pipe\\service-burst-'+process.pid;fs.writeFileSync(modeFile,JSON.stringify({mode:'hybrid'}));
const config=path.join(out,'config.json');fs.writeFileSync(config,JSON.stringify({root,primary:'main.tex',output:path.join(out,'result.pdf'),pipe,modeFile,previewWarmupDelayMs:60000}));
const original=SmartBuild.prototype.build,calls=[];let hold=false,release;
SmartBuild.prototype.build=async function(mode,control){calls.push(mode);if(hold){hold=false;await new Promise(r=>release=r);}return original.call(this,mode,control);};
process.argv[2]=config;require('./helix-build-service.cjs');
const request=data=>new Promise((resolve,reject)=>{let response='';const s=net.connect(pipe,()=>s.write(JSON.stringify(data)+'\n'));s.on('data',b=>response+=b);s.on('error',reject);s.on('end',()=>{try{const r=JSON.parse(response);if(r.error)throw Error(r.error);resolve(r);}catch(e){reject(e);}});});
const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function until(test){const start=Date.now();while(!test()){if(Date.now()-start>30000)throw Error('Timed out');await delay(5);}}
let stopped=false;
(async()=>{try{
 await delay(50);await request({});calls.length=0;
 hold=true;fs.writeFileSync(main,source('OldRevision'));const first=request({});await until(()=>release);
 fs.writeFileSync(main,source('LatestAAAA'));const clients=[first,...Array.from({length:20},()=>request({})),request({jump:true}),request({})];
 await delay(50);release();release=null;const results=await Promise.all(clients);
 assert.deepEqual(calls,['preview','final']);assert.ok(results.every(x=>x.coalescedRequests===23&&x.synctex));
 assert.equal(new Set(results.map(x=>x.output)).size,1);assert.match(require('node:child_process').execFileSync('pdftotext',[results[0].output,'-'],{encoding:'utf8',windowsHide:true}),/LatestAAAA/);
 calls.length=0;hold=true;fs.writeFileSync(main,source('LastRevision'));const saving=request({});await until(()=>release);
 const jumping=request({jump:true});let stoppedEarly=false;const stopping=request({stop:true}).then(r=>{stoppedEarly=true;return r;});
 await delay(50);assert.equal(stoppedEarly,false);release();release=null;
 assert.equal((await saving).synctex,true);assert.equal((await jumping).synctex,true);assert.equal((await stopping).status,'stopped');stopped=true;
 assert.deepEqual(calls,['preview','final']);console.log('PASS 23 pipe clients -> 2 builds, latest text, promoted SyncTeX and drained stop '+out);
}finally{SmartBuild.prototype.build=original;if(!stopped){release?.();await request({stop:true});}}})().catch(e=>{console.error(e);process.exitCode=1;});
