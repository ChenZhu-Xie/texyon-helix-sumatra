// Extract counters only: never copy thesis text, diagnostics or page payloads.
const fs=require('node:fs'),path=require('node:path');
const dir=path.resolve(process.argv[2]);
const comparison=JSON.parse(fs.readFileSync(path.resolve(__dirname,'../docs/comparison-results.json')));
const run=comparison.runs.find(r=>r.mode==='texyon'&&r.rows.length);
const fields=['texMs','analyzeMs','renderMs','replayRung','replayCommands','checkpointBytes','checkpointRungs','shipouts','pagesFingerprinted','pagesRendered','supportFiles','supportBytes','reusedPrefix'];
const rows=run.rows.map(row=>{
 const report=JSON.parse(fs.readFileSync(path.join(dir,row.label+'-report.json')));
 for(const key of fields)if(report[key]===undefined)throw Error('Missing '+key);
 return {label:row.label,compileMs:row.compileMs,exportMs:row.exportMs,...Object.fromEntries(fields.map(k=>[k,report[k]])),engineShare:report.texMs/row.compileMs,compilePeakPrivateMiB:row.compileResources.peakPrivateMiB,exportPeakPrivateMiB:row.exportResources.peakPrivateMiB};
});
console.log(JSON.stringify({version:'vscode-v0.4.0',basis:'Existing two-round thesis benchmark; no new native profiling performed',rows},null,2));
