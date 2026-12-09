const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
// A synchronous phase only. Create a fresh view after awaiting a compiler or
// engine operation; metadata never substitutes for content validation.
class ContentReads {
 constructor({streaming=false,check=()=>{}}={}){this.entries=new Map();this.stats={reads:0,bytes:0,hashes:0,maxReadBufferBytes:0,streamedFiles:0};this.streaming=streaming;this.check=check;}
 key(file){const absolute=path.resolve(file);return process.platform==='win32'?absolute.toLowerCase():absolute;}
 cachedDigest(file){const entry=this.entries.get(this.key(file));return entry?.exists===false?null:entry?.digest;}
 entry(file){
  this.check();const absolute=path.resolve(file),key=this.key(file);
  if(!this.entries.has(key)){
   let bytes;try{bytes=this.readBytes(absolute);}catch(e){if(e.code!=='ENOENT')throw e;}
   if(bytes){this.stats.reads++;this.stats.bytes+=bytes.length;this.stats.maxReadBufferBytes=Math.max(this.stats.maxReadBufferBytes,bytes.length);}
   this.entries.set(key,{bytes,exists:bytes!==undefined});
  }
  return this.entries.get(key);
 }
 read(file){
  const entry=this.entry(file);entry.retain=true;
  if(entry.exists&&!entry.bytes){entry.bytes=this.readBytes(file);this.stats.reads++;this.stats.bytes+=entry.bytes.length;this.stats.maxReadBufferBytes=Math.max(this.stats.maxReadBufferBytes,entry.bytes.length);}
  return entry.bytes;
 }
 readBytes(file){
  if(!this.streaming)return fs.readFileSync(file);
  const fd=fs.openSync(file,'r');
  try{
   const bytes=Buffer.allocUnsafeSlow(fs.fstatSync(fd).size);let offset=0;
   while(offset<bytes.length){this.check();const count=fs.readSync(fd,bytes,offset,Math.min(256*1024,bytes.length-offset),null);if(!count)break;offset+=count;}
   this.check();const extra=Buffer.allocUnsafe(1);
   if(fs.readSync(fd,extra,0,1,null))throw Error('Input grew while reading; save again');
   return bytes.subarray(0,offset);
  }finally{fs.closeSync(fd);}
 }
 digest(file,retain=false){
  if(this.streaming&&!retain&&!this.entries.has(this.key(file)))this.streamDigest(file);
  const entry=this.entry(file);if(!entry.exists)return null;
  if(retain)entry.retain=true;
  if(!entry.digest){
   const digest=crypto.createHash('sha256');
   if(this.streaming)for(let offset=0;offset<entry.bytes.length;offset+=256*1024){this.check();digest.update(entry.bytes.subarray(offset,offset+256*1024));}
   else digest.update(entry.bytes);
   entry.digest=digest.digest('hex');this.stats.hashes++;
  }
  if(!entry.retain)entry.bytes=undefined;
  return entry.digest;
 }
 streamDigest(file){
  this.check();let fd;
  try{fd=fs.openSync(file,'r');}catch(error){if(error.code!=='ENOENT')throw error;this.entries.set(this.key(file),{exists:false});return;}
  try{
   this.chunk??=Buffer.allocUnsafe(256*1024);const digest=crypto.createHash('sha256');let count;
   this.stats.reads++;this.stats.streamedFiles++;this.stats.maxReadBufferBytes=Math.max(this.stats.maxReadBufferBytes,this.chunk.length);
   while((this.check(),count=fs.readSync(fd,this.chunk,0,this.chunk.length,null))>0){digest.update(this.chunk.subarray(0,count));this.stats.bytes+=count;}
   this.entries.set(this.key(file),{exists:true,digest:digest.digest('hex')});this.stats.hashes++;
  }finally{fs.closeSync(fd);}
 }
 release(file){const entry=this.entries.get(this.key(file));if(entry){entry.bytes=undefined;entry.retain=false;}}
 matches(file,digest,retain=false){return !!digest&&this.digest(file,retain)===digest;}
}
module.exports={ContentReads};
