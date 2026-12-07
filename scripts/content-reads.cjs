const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
// A synchronous phase only. Create a fresh view after awaiting a compiler or
// engine operation; metadata never substitutes for content validation.
class ContentReads {
 constructor(){this.entries=new Map();this.stats={reads:0,bytes:0,hashes:0};}
 entry(file){
  const absolute=path.resolve(file),key=process.platform==='win32'?absolute.toLowerCase():absolute;
  if(!this.entries.has(key)){
   let bytes;try{bytes=fs.readFileSync(absolute);}catch(e){if(e.code!=='ENOENT')throw e;}
   if(bytes){this.stats.reads++;this.stats.bytes+=bytes.length;}
   this.entries.set(key,{bytes,exists:bytes!==undefined});
  }
  return this.entries.get(key);
 }
 read(file){
  const entry=this.entry(file);entry.retain=true;
  if(entry.exists&&!entry.bytes){entry.bytes=fs.readFileSync(file);this.stats.reads++;this.stats.bytes+=entry.bytes.length;}
  return entry.bytes;
 }
 digest(file,retain=false){
  const entry=this.entry(file);if(!entry.exists)return null;
  if(retain)entry.retain=true;
  if(!entry.digest){entry.digest=crypto.createHash('sha256').update(entry.bytes).digest('hex');this.stats.hashes++;}
  if(!entry.retain)entry.bytes=undefined;
  return entry.digest;
 }
 matches(file,digest,retain=false){return !!digest&&this.digest(file,retain)===digest;}
}
module.exports={ContentReads};
