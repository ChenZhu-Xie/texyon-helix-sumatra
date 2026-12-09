const path=require('node:path'),zlib=require('node:zlib');
const {Readable,Writable}=require('node:stream'),{pipeline}=require('node:stream/promises'),{StringDecoder}=require('node:string_decoder');

// Rebase only staged project inputs. Recompute byte anchors because UTF-8
// path lengths change; offsets are measured from the preceding anchor start.
function mapSyncTeX(bytes,work,root,files,check=()=>{}){
 check();let offset=0,previousAnchor=0,mapped=0,lineNumber=0;
 const text=zlib.gunzipSync(bytes).toString('utf8');
 check();
 const lines=text.split('\n').map(line=>{
  if((lineNumber++&1023)===0)check();
  const input=line.match(/^Input:(\d+):(.+?)(\r?)$/);
  if(input){
   const absolute=path.resolve(work,input[2]),relative=path.relative(work,absolute);
   const name=relative.split(path.sep).join('/');
   if(relative&&!relative.startsWith('..'+path.sep)&&!path.isAbsolute(relative)&&Object.hasOwn(files,name)){
    line=`Input:${input[1]}:${path.join(root,relative).replaceAll('\\','/')}${input[3]}`;mapped++;
   }
  }else if(/^!\d+\r?$/.test(line)){
   line='!'+(offset-previousAnchor)+(line.endsWith('\r')?'\r':'');previousAnchor=offset;
  }
  offset+=Buffer.byteLength(line)+1;return line;
 });
 if(!mapped)throw Error('SyncTeX does not name any staged project source');
 check();const result=zlib.gzipSync(Buffer.from(lines.join('\n')));check();return result;
}
// Keep the synchronous implementation as a diagnostic/reference. Production
// mapping bounds decompressed buffers and applies stream backpressure instead
// of retaining the entire text, split-line array and joined text together.
async function mapSyncTeXStream(bytes,work,root,files,check=()=>{}){
 check();let offset=0,previousAnchor=0,mapped=0,lineNumber=0;
 const rewrite=line=>{
  if((lineNumber++&1023)===0)check();
  const input=line.match(/^Input:(\d+):(.+?)(\r?)$/);
  if(input){
   const relative=path.relative(work,path.resolve(work,input[2])),name=relative.split(path.sep).join('/');
   if(relative&&!relative.startsWith('..'+path.sep)&&!path.isAbsolute(relative)&&Object.hasOwn(files,name)){
    line=`Input:${input[1]}:${path.join(root,relative).replaceAll('\\','/')}${input[3]}`;mapped++;
   }
  }else if(/^!\d+\r?$/.test(line)){
   line='!'+(offset-previousAnchor)+(line.endsWith('\r')?'\r':'');previousAnchor=offset;
  }
  offset+=Buffer.byteLength(line)+1;return line;
 };
 const chunks=[];
 await pipeline(
  Readable.from((function*(){for(let i=0;i<bytes.length;i+=65536){check();yield bytes.subarray(i,i+65536);}})()),
  zlib.createGunzip({chunkSize:65536}),
  async function*(source){
   const decoder=new StringDecoder('utf8');let pending='';
   const limit=1024*1024;
   for await(const chunk of source){
    check();const text=pending+decoder.write(chunk),output=[];let start=0,end;
    while((end=text.indexOf('\n',start))!==-1){
     if(end-start>limit)throw Error('SyncTeX line exceeds 1 Mi characters');
     output.push(rewrite(text.slice(start,end))+'\n');start=end+1;
    }
    pending=text.slice(start);if(pending.length>limit)throw Error('SyncTeX line exceeds 1 Mi characters');
    if(output.length)yield Buffer.from(output.join(''));
   }
   pending+=decoder.end();if(pending.length>limit)throw Error('SyncTeX line exceeds 1 Mi characters');
   if(pending)yield Buffer.from(rewrite(pending));
   check();if(!mapped)throw Error('SyncTeX does not name any staged project source');
  },
  zlib.createGzip({chunkSize:65536}),
  new Writable({write(chunk,encoding,callback){try{check();chunks.push(chunk);callback();}catch(error){callback(error);}}})
 );
 check();return Buffer.concat(chunks);
}
module.exports={mapSyncTeX,mapSyncTeXStream};
