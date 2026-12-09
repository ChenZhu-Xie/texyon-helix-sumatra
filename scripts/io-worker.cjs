const {parentPort,isMarkedAsUntransferable}=require('node:worker_threads');
const {SmartBuild}=require('./smart-build.cjs');
const {ContentReads}=require('./content-reads.cjs');
const {mapSyncTeXStream}=require('./synctex-map.cjs');
parentPort.on('message',async({id,op,args,cancelBuffer})=>{
 const cancelFlag=new Int32Array(cancelBuffer),check=()=>{if(Atomics.load(cancelFlag,0))throw Object.assign(Error('Obsolete I/O task'),{code:'IO_CANCELLED'});};let reads;
 try{
  check();
  const transfer=[];let result;
  if(op==='snapshot'){
   for(const name of ['PATH','FONTCONFIG_FILE','TEXINPUTS','BIBINPUTS']){
    if(args.environment[name]===undefined)delete process.env[name];else process.env[name]=args.environment[name];
   }
   const host=Object.assign(Object.create(SmartBuild.prototype),{config:args.config,root:args.root,primary:args.primary,cache:{dependencies:args.dependencies}});reads=new ContentReads({streaming:true,check});
   let lazy=args.contents==='cache-aware'&&args.cacheKeys.length>0;
   if(lazy&&args.primaryHashes.every(Boolean)){
    const primary=require('node:path').join(host.root,host.primary);reads.read(primary);
    // The usual main-file edit already disproves all candidate snapshots.
    // Go straight to full contents rather than scanning assets twice.
    if(!args.primaryHashes.includes(reads.digest(primary)))lazy=false;
   }
   result=host.snapshot(undefined,reads,{contents:args.contents!==false&&!lazy});
   if(lazy&&!args.cacheKeys.includes(result.key)){
    result.files={};
    for(const [name,digest] of Object.entries(result.manifest)){
     check();const file=require('node:path').join(host.root,name),bytes=reads.read(file);
     // Re-reading released content must validate its actual bytes, never reuse
     // the earlier digest for a potentially changed buffer.
     reads.entries.get(reads.key(file)).digest=undefined;
     if(!bytes||reads.digest(file)!==digest)throw Error('Inputs changed while loading; save again');
     result.files[name]=bytes;
    }
   }
   if(args.settleDependencies)result.settled=host.contextualize({...result},reads,args.settleDependencies);
   if(result.settled)delete result.settled.files;
   reads.stats.contentBytes=0;
   reads.stats.copiedTransferBytes=0;
   if(result.files){
    // readBytes uses independent ArrayBuffers. Transfer only an exact, unique,
    // transferable allocation; pooled or partial views retain the copy fallback.
    const seen=new Set();
    for(const [name,bytes] of Object.entries(result.files)){
     check();reads.stats.contentBytes+=bytes.length;
     const owned=bytes.buffer instanceof ArrayBuffer&&bytes.byteOffset===0&&bytes.byteLength===bytes.buffer.byteLength&&!seen.has(bytes.buffer)&&typeof isMarkedAsUntransferable==='function'&&!isMarkedAsUntransferable(bytes.buffer);
     const data=owned?bytes:Uint8Array.from(bytes);if(!owned)reads.stats.copiedTransferBytes+=bytes.length;
     seen.add(data.buffer);result.files[name]=data;transfer.push(data.buffer);
    }
   }else delete result.files;
   result.io=reads.stats;
  }else if(op==='synctex'){
   const bytes=await mapSyncTeXStream(Buffer.from(args.bytes.buffer,args.bytes.byteOffset,args.bytes.byteLength),args.work,args.root,Object.fromEntries(args.inputs.map(name=>[name,null])),check);
   const data=bytes.byteOffset===0&&bytes.byteLength===bytes.buffer.byteLength&&typeof isMarkedAsUntransferable==='function'&&!isMarkedAsUntransferable(bytes.buffer)?bytes:Uint8Array.from(bytes);result=data;transfer.push(data.buffer);
  }else throw Error('Unknown I/O task');
  check();parentPort.postMessage({id,result},transfer);
 }catch(error){parentPort.postMessage({id,error:{message:error.message,code:error.code,io:reads?.stats}});}
});
