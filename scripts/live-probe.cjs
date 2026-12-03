// JSON-lines helper for viewer-probe.ps1. Experimental, fixed 80-page fixture.
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const {performance} = require('node:perf_hooks');
const assert = require('node:assert/strict');
const extension=path.resolve(__dirname,'../.tools/texyon-v0.4.0/extension');
const {NativeEngine}=require(path.join(extension,'engine.js'));
const [source,output]=process.argv.slice(2);
const root=path.dirname(path.resolve(output));
let text=fs.readFileSync(source,'utf8'), revision=0;
assert.match(text,/MARK040[A-Z]{4}/);
const engine=new NativeEngine(path.join(extension,'bin/texyon.exe'),{
  cwd:root,pack:path.join(extension,'pack'),checkpointMib:256,
  onExit:()=>{},onStderr:s=>process.stderr.write(s)
});
async function request(message) {
  let timer;
  try {
    const r=await Promise.race([engine.request(message),new Promise((_,reject)=>{
      timer=setTimeout(()=>{engine.process.kill();reject(Error(`Timeout: ${message.op}`));},120000);
    })]);
    if(r.status==='error')throw Error(r.message);
    return r;
  } finally {clearTimeout(timer);}
}
const round=n=>Math.round(n*100)/100;
(async()=>{
  try {
    const opened=await request({op:'open',format:'latex',primary:'main.tex',root,raster:true,buildDate:1700000000});
    assert.equal(opened.status,'ok');
    for await(const line of readline.createInterface({input:process.stdin})) {
      const {marker}=JSON.parse(line);
      assert.match(marker,/^[A-Z]{4}$/);
      text=text.replace(/MARK040[A-Z]{4}/,`MARK040${marker}`);
      const start=performance.now();
      fs.writeFileSync(path.join(root,'main.tex'),text);
      const r=await request({op:'compile',files:{'main.tex':++revision},texts:{'main.tex':text},edits:{},viewport:null});
      assert.equal(r.published,true);
      assert.notEqual(r.outcome,'errors');
      assert.equal(r.tailPending,false);
      const compiled=performance.now();
      const pdf=await request({op:'export',now:1700000000});
      assert.equal(pdf.status,'exported');
      const exported=performance.now();
      fs.writeFileSync(`${output}.staged`,pdf.data);
      fs.renameSync(`${output}.staged`,output);
      process.stdout.write(JSON.stringify({marker,pid:engine.process.pid,pageCount:r.pageCount,
        reusedPrefix:r.reusedPrefix,replayRung:r.replayRung,changed:r.changed,
        compileMs:round(compiled-start),exportMs:round(exported-compiled),
        publishMs:round(performance.now()-exported),backendMs:round(performance.now()-start)})+'\n');
    }
  } finally {await engine.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
