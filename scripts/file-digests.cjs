const fs=require('node:fs'),crypto=require('node:crypto');
// Serial callers only: one reusable chunk, no whole-file result cache. A digest
// obtained before an await is a candidate; publication still rechecks content.
class FileDigests {
 constructor(){this.chunk=Buffer.allocUnsafe(256*1024);this.stats={files:0,bytes:0,chunkBytes:this.chunk.length};}
 async digest(file){
  let handle;try{handle=await fs.promises.open(file,'r');}catch(error){if(error.code==='ENOENT')return null;throw error;}
  try{
   const digest=crypto.createHash('sha256');this.stats.files++;
   for(;;){const {bytesRead}=await handle.read(this.chunk,0,this.chunk.length,null);if(!bytesRead)break;digest.update(this.chunk.subarray(0,bytesRead));this.stats.bytes+=bytesRead;}
   return digest.digest('hex');
  }finally{await handle.close();}
 }
}
module.exports={FileDigests};
