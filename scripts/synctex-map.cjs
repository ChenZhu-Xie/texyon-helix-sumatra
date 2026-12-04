const path=require('node:path'),zlib=require('node:zlib');

// Rebase only staged project inputs. Recompute byte anchors because UTF-8
// path lengths change; offsets are measured from the preceding anchor start.
function mapSyncTeX(bytes,work,root,files){
 let offset=0,previousAnchor=0,mapped=0;
 const text=zlib.gunzipSync(bytes).toString('utf8');
 const lines=text.split('\n').map(line=>{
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
 return zlib.gzipSync(Buffer.from(lines.join('\n')));
}
module.exports={mapSyncTeX};
