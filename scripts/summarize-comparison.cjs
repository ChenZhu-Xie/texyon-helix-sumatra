const fs=require('node:fs'),path=require('node:path');
const runs=process.argv.slice(2);
function summarize(dir){
 const runner=JSON.parse(fs.readFileSync(path.join(dir,'result.json')));
 const stdout=fs.readFileSync(path.join(dir,'stdout.log'),'utf8');
 const match=stdout.match(/^OUTPUT (.+)$/m);if(!match)throw Error(`Missing output path in ${dir}`);
 const results=JSON.parse(fs.readFileSync(path.join(match[1].trim(),'results.json')));
 const samples=fs.readFileSync(path.join(dir,'resources.csv'),'utf8').trim().split(/\r?\n/).slice(1).map(l=>{const [epoch,elapsed,cpu,privateMiB,rss,processes]=l.split(',').map(Number);return {epoch,elapsed,cpu,privateMiB,rss,processes};});
 function cpuAt(t){let i=samples.findIndex(s=>s.epoch>=t);if(i<0)return samples.at(-1).cpu;if(i===0)return samples[0].cpu;const a=samples[i-1],b=samples[i];return a.cpu+(b.cpu-a.cpu)*(t-a.epoch)/(b.epoch-a.epoch);}
 function interval(a,b){const s=samples.filter(s=>s.epoch>=a&&s.epoch<=b);const cpu=cpuAt(b)-cpuAt(a);return {cpuSeconds:cpu,averageCores:cpu/((b-a)/1000),machineCpuPercent:cpu/((b-a)/1000)/runner.logicalProcessors*100,peakPrivateMiB:s.length?Math.max(...s.map(x=>x.privateMiB)):null,peakWorkingSetMiB:s.length?Math.max(...s.map(x=>x.rss)):null};}
 const rows=results.rows.map(row=>({...row,resources:interval(row.startEpochMs,row.endEpochMs),compileResources:row.compileMs?interval(row.startEpochMs,row.startEpochMs+row.compileMs):null,exportResources:row.compileMs?interval(row.startEpochMs+row.compileMs,row.endEpochMs):null}));
 return {mode:results.mode,raster:results.raster,quick:results.quick,passed:results.passed,error:results.error,initialSourceSha256:results.initialSourceSha256,openMs:results.openMs,finalIncrementalMatchesFullText:results.finalIncrementalMatchesFullText,runner,idle:results.idleEndEpochMs?interval(results.idleStartEpochMs,results.idleEndEpochMs):null,rows};
}
console.log(JSON.stringify({sampling:'250 ms job-wide cumulative CPU, summed process working sets and private bytes. Phase CPU interpolated at boundaries; shared pages may be counted more than once in summed working sets.',runs:runs.map(summarize)},null,2));
