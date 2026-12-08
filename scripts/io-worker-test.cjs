const fs=require('node:fs'),path=require('node:path'),zlib=require('node:zlib'),assert=require('node:assert/strict');
const {SmartBuild}=require('./smart-build.cjs'),{IOTask}=require('./io-task.cjs');
const out=path.resolve(__dirname,'../.runtime/io-worker-test-'+Date.now()),root=path.join(out,'src');fs.mkdirSync(root,{recursive:true});
const main=path.join(root,'main.tex'),extra=path.join(out,'external.dat');fs.writeFileSync(main,'AAAA');fs.writeFileSync(extra,Buffer.alloc(8*1024*1024,65));
const b=new SmartBuild({root,primary:'main.tex',output:path.join(out,'result.pdf'),extraDependencies:[extra,extra]});
const wait=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{try{
 const original=b.snapshot(),asyncSnapshot=await b.snapshotAsync();assert.equal(asyncSnapshot.key,original.key);assert.deepEqual(asyncSnapshot.manifest,original.manifest);assert.deepEqual(asyncSnapshot.files,original.files);assert.equal(asyncSnapshot.io.reads,2);
 const lean=await b.snapshotAsync({contents:false});assert.equal(lean.files,undefined);assert.equal(lean.key,original.key);
 const env=process.env.TEXINPUTS;process.env.TEXINPUTS='worker-test-new-environment';
 try{const changed=await b.snapshotAsync();assert.equal(changed.key,b.snapshot().key);assert.notEqual(changed.key,original.key);}finally{if(env===undefined)delete process.env.TEXINPUTS;else process.env.TEXINPUTS=env;}
 const times=fs.statSync(main);fs.writeFileSync(main,'BBBB');fs.utimesSync(main,times.atime,times.mtime);assert.notEqual((await b.snapshotAsync()).key,original.key);
 const bytes=zlib.gzipSync(Buffer.from('SyncTeX Version:1\nInput:1:'+path.join(b.nativeWork,'main.tex')+'\n!0\nContent:\n!0\n'));
 const expected=require('./synctex-map.cjs').mapSyncTeX(bytes,b.nativeWork,root,{'main.tex':null});assert.deepEqual(await b.mapSyncTeXAsync(bytes,['main.tex']),expected);
 await assert.rejects(b.mapSyncTeXAsync(Buffer.from('corrupt'),['main.tex']));
 assert.deepEqual(await b.mapSyncTeXAsync(bytes,['main.tex']),expected,'Worker remains usable after a task error');
 const first=b.snapshotAsync();await assert.rejects(b.snapshotAsync(),/Concurrent I\/O/);await first;
 await wait(2200);assert.equal(b.ioTask.worker,null,'Idle worker released');
 const cancelled=b.snapshotAsync();const rejected=assert.rejects(cancelled,/closed/);await b.close();await rejected;
 assert.equal((await b.snapshotAsync()).key,b.snapshot().key,'A closed worker can restart');
 console.log('PASS async/sync hashes, transferred bytes, lean validation, fresh env/content, bounded tasks, errors/close/idle '+out);
}finally{await b.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
