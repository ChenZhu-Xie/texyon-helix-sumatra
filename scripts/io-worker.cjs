const {parentPort}=require('node:worker_threads');
const {SmartBuild}=require('./smart-build.cjs');
const {ContentReads}=require('./content-reads.cjs');
const {mapSyncTeX}=require('./synctex-map.cjs');
parentPort.on('message',({id,op,args})=>{
 try{
  const transfer=[];let result;
  if(op==='snapshot'){
   for(const name of ['PATH','FONTCONFIG_FILE','TEXINPUTS','BIBINPUTS']){
    if(args.environment[name]===undefined)delete process.env[name];else process.env[name]=args.environment[name];
   }
   const host=Object.assign(Object.create(SmartBuild.prototype),{config:args.config,root:args.root,primary:args.primary,cache:{dependencies:args.dependencies}}),reads=new ContentReads();
   result=host.snapshot(undefined,reads);
   if(args.settleDependencies)result.settled=host.contextualize({...result},reads,args.settleDependencies);
   if(result.settled)delete result.settled.files;
   if(args.contents){
    // Exact-sized transfer buffers avoid cloning a pooled Buffer's whole slab.
    for(const [name,bytes] of Object.entries(result.files)){const data=Uint8Array.from(bytes);result.files[name]=data;transfer.push(data.buffer);}
   }else delete result.files;
   result.io=reads.stats;
  }else if(op==='synctex'){
   const bytes=mapSyncTeX(Buffer.from(args.bytes.buffer,args.bytes.byteOffset,args.bytes.byteLength),args.work,args.root,Object.fromEntries(args.inputs.map(name=>[name,null])));
   const data=Uint8Array.from(bytes);result=data;transfer.push(data.buffer);
  }else throw Error('Unknown I/O task');
  parentPort.postMessage({id,result},transfer);
 }catch(error){parentPort.postMessage({id,error:{message:error.message,code:error.code}});}
});
