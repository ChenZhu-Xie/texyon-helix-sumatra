const assert=require('node:assert/strict'),path=require('node:path'),zlib=require('node:zlib');
const {mapSyncTeX,mapSyncTeXStream}=require('./synctex-map.cjs');
const work=path.resolve('stage'),root=path.resolve('源 文件'),files={'main.tex':null};
function anchors(text){let previous=0;for(const m of text.matchAll(/^!(\d+)\r?$/gm)){const offset=Buffer.byteLength(text.slice(0,m.index));assert.equal(+m[1],offset-previous);previous=offset;}}
(async()=>{
 for(const newline of ['\n','\r\n'])for(const finalNewline of ['',newline]){
  // Force multibyte and CRLF boundaries across 16 KiB decompressor chunks.
  const text=['SyncTeX Version:1','x'.repeat(16350)+'中文路径','Input:1:'+path.join(work,'main.tex'),'Input:2:'+path.resolve('outside.tex'),'!0','Content:','中文'.repeat(15000),'!0','}1','!0'].join(newline)+finalNewline;
  const raw=zlib.gzipSync(Buffer.from(text)),expected=mapSyncTeX(raw,work,root,files),actual=await mapSyncTeXStream(raw,work,root,files);
  assert.deepEqual(actual,expected,'Streaming output must match diagnostic gzip byte for byte');anchors(zlib.gunzipSync(actual).toString());
 }
 const invalid=Buffer.concat([Buffer.from('Input:1:'+path.join(work,'main.tex')+'\n'),Buffer.from([0xe4,0xb8]),Buffer.from('\n!0')]);
 assert.deepEqual(await mapSyncTeXStream(zlib.gzipSync(invalid),work,root,files),mapSyncTeX(zlib.gzipSync(invalid),work,root,files));
 await assert.rejects(mapSyncTeXStream(Buffer.from('corrupt'),work,root,files));
 await assert.rejects(mapSyncTeXStream(zlib.gzipSync(Buffer.from('!0\n')),work,root,files),/does not name/);
 await assert.rejects(mapSyncTeXStream(zlib.gzipSync(Buffer.from('x'.repeat(1024*1024+1))),work,root,files),/line exceeds/);
 const raw=zlib.gzipSync(Buffer.from('Input:1:'+path.join(work,'main.tex')+'\n'+('!0\ncontent\n').repeat(100000)));
 const badCRC=Buffer.from(raw);badCRC[badCRC.length-8]^=1;
 await assert.rejects(mapSyncTeXStream(badCRC,work,root,files),/data check/,'CRC failure after decoded records must reject the entire result');
 let calls=0;await assert.rejects(mapSyncTeXStream(raw,work,root,files,()=>{if(++calls===15)throw Object.assign(Error('Cancelled'),{code:'IO_CANCELLED'});}),{code:'IO_CANCELLED'});
 assert.ok(calls<30,'Cancellation interrupts the stream before consuming the whole file');
 assert.deepEqual(await mapSyncTeXStream(raw,work,root,files),mapSyncTeX(raw,work,root,files),'Recovery after abort');
 console.log('PASS streaming SyncTeX bytes, UTF-8/CRLF, anchors, malformed input, bounded lines and cancellation');
})().catch(error=>{console.error(error);process.exitCode=1;});
