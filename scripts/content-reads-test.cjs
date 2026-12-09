const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {ContentReads}=require('./content-reads.cjs');
const out=path.resolve(__dirname,'../.runtime/read-test-'+Date.now());fs.mkdirSync(out,{recursive:true});
const file=path.join(out,'input'),missing=path.join(out,'missing');fs.writeFileSync(file,'AAAA');
const first=new ContentReads(),digest=first.digest(file);assert.equal(first.stats.reads,1);assert.equal(first.stats.hashes,1);
assert.equal(first.cachedDigest(file),digest);assert.equal(first.cachedDigest(missing),undefined);assert.equal(first.stats.reads,1,'Digest lookup must not perform I/O');
assert.equal(first.entry(file).bytes,undefined,'Hash-only dependencies must release buffers');
assert.equal(first.digest(file),digest);assert.equal(first.stats.reads,1);assert.equal(first.stats.hashes,1);
const retained=new ContentReads();assert.equal(retained.matches(file,digest,true),true);assert.equal(retained.read(file).toString(),'AAAA');assert.equal(retained.stats.reads,1);
assert.equal(retained.digest(missing),null);assert.equal(retained.matches(missing,digest),false);
assert.equal(retained.cachedDigest(missing),null);retained.entries.clear();assert.equal(retained.cachedDigest(file),undefined,'No candidate crosses a cleared read view');
const time=fs.statSync(file);fs.writeFileSync(file,'BBBB');fs.utimesSync(file,time.atime,time.mtime);
assert.notEqual(new ContentReads().digest(file),digest,'Next phase must validate contents despite equal metadata');
const large=path.join(out,'large.dat');fs.writeFileSync(large,Buffer.alloc(3*1024*1024,65));
const streaming=new ContentReads({streaming:true}),expected=new ContentReads().digest(large);
assert.equal(streaming.digest(large),expected);assert.equal(streaming.digest(large),expected);assert.equal(streaming.stats.reads,1);
assert.equal(streaming.stats.maxReadBufferBytes,256*1024);assert.equal(streaming.entries.get(streaming.key(large)).bytes,undefined);
assert.equal(streaming.digest(missing),null);assert.deepEqual(streaming.read(large),fs.readFileSync(large));
let checks=0,opened=0,closed=0;const open=fs.openSync,close=fs.closeSync;
fs.openSync=function(...args){opened++;return open.apply(this,args);};fs.closeSync=function(...args){closed++;return close.apply(this,args);};
try{
 const cancel=new ContentReads({streaming:true,check:()=>{if(++checks===5)throw Error('Cancelled chunk read');}});
 assert.throws(()=>cancel.digest(large),/Cancelled chunk/);assert.ok(cancel.stats.bytes>0&&cancel.stats.bytes<3*1024*1024);
 assert.equal(opened,closed,'Cancellation must close the open source file');
}finally{fs.openSync=open;fs.closeSync=close;}
console.log('PASS content reuse, released dependency buffers, missing files and same-mtime changes');
