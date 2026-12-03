// Compatibility gate for an existing LaTeX project; originals are read-only.
// Copy recorded project inputs from its XeLaTeX .fls, never its output PDF.
const fs = require('node:fs');
const path = require('node:path');
const {performance} = require('node:perf_hooks');
const {execFileSync} = require('node:child_process');
const source = path.resolve(process.argv[2] || '');
if (!source.endsWith('.tex')) throw Error('Usage: node scripts/project-probe.cjs path/to/main.tex');
const original = path.dirname(source), primary = path.basename(source);
const cleanAux = process.argv.includes('--clean-aux');
let sourceText = fs.readFileSync(source, 'utf8');
const desktopIndex = process.argv.indexOf('--desktop-root');
if(desktopIndex>=0 && (!process.argv[desktopIndex+1] || process.argv[desktopIndex+1].startsWith('--'))) throw Error('--desktop-root requires a directory');
const desktopRoot = desktopIndex>=0 ? path.resolve(process.argv[desktopIndex+1]) : null;
const out = path.resolve(__dirname, '../.runtime', `project-${Date.now()}`);
const root = path.join(out, 'project');
fs.mkdirSync(root, {recursive:true});
const manifest = new Set([source]);
const fls = source.replace(/\.tex$/, '.fls');
const assets=[];
for (const line of fs.readFileSync(fls, 'utf8').split(/\r?\n/)) {
  if (!line.startsWith('INPUT ')) continue;
  const file = path.resolve(original, line.slice(6));
  if(cleanAux && /\.(aux|toc|out|lof|lot|thm)$/i.test(file)) continue;
  const relative = path.relative(original, file);
  if (!relative.startsWith('..') && !path.isAbsolute(relative) && fs.existsSync(file)) manifest.add(file);
  if(desktopRoot) {
    const asset=path.relative(desktopRoot,file);
    if(!path.isAbsolute(asset) && /^article_fig[\\/]/i.test(asset) && !assets.some(a=>a.file===file)) assets.push({file,relative:asset});
  }
}
for (const file of manifest) {
  const dest = path.join(root, path.relative(original, file));
  fs.mkdirSync(path.dirname(dest), {recursive:true}); fs.copyFileSync(file, dest);
}
if(desktopRoot) {
  const definition='\\getenv[\\Desktop]{Desktop}';
  if(!sourceText.includes(definition))throw Error('Expected thesis Desktop definition is missing');
  sourceText=sourceText.replace(definition,'\\def\\Desktop{assets/desktop}');
  fs.writeFileSync(path.join(root,primary),sourceText);
  for(const asset of assets) {
    const dest=path.join(root,'assets/desktop',asset.relative);
    fs.mkdirSync(path.dirname(dest),{recursive:true});fs.copyFileSync(asset.file,dest);
  }
}
fs.writeFileSync(path.join(out,'staging.json'),JSON.stringify({primary,cleanAux,desktopAdapted:!!desktopRoot,assetPaths:assets.map(a=>a.relative),copiedInputs:manifest.size},null,2));
if(process.argv.includes('--stage-only')) {console.log(`STAGED ${root}`);process.exit(0);}
if(process.env.TEXYON_BOUNDED_JOB!=='1')throw Error('Use scripts/bounded-probe.ps1 for compilation, or --stage-only to copy inputs without starting an engine');
const extension = path.resolve(__dirname, '../.tools/texyon-v0.4.0/extension');
const {NativeEngine} = require(path.join(extension, 'engine.js'));
const log = fs.createWriteStream(path.join(out, 'engine.log'));
const engine = new NativeEngine(path.join(extension, 'bin/texyon.exe'), {
  cwd:root, pack:path.join(extension, 'pack'), checkpointMib:256,
  onExit:()=>{}, onStderr:s=>log.write(s)
});
const results = {release:'vscode-v0.4.0', copiedInputs:manifest.size, pid:engine.process.pid,
  cleanAux, fontconfigFile:process.env.FONTCONFIG_FILE || null, attempts:[]};
async function request(message) {
  let timer;
  try { return await Promise.race([engine.request(message), new Promise((_,reject)=>{
    timer=setTimeout(()=>{engine.process.kill();reject(Error(`Timeout: ${message.op}`));},180000);
  })]); } finally {clearTimeout(timer);}
}
(async()=>{
  console.log(`OUTPUT ${out}`);
  try {
    results.open=await request({op:'open', format:'latex', primary, root, raster:true, buildDate:1700000000});
    if(results.open.status!=='ok') throw Error(JSON.stringify(results.open));
    for (let revision=1; revision<=2; revision++) {
      const start=performance.now();
      let report;
      try {
        report=await request({op:'compile',files:{[primary]:revision},texts:{[primary]:sourceText},edits:{},viewport:null});
      } catch(error) {
        results.attempts.push({label:revision===1?'project-inputs':'local-class-dependencies',compileMs:performance.now()-start,error:String(error)});
        throw error;
      }
      results.attempts.push({label:revision===1?'project-inputs':'local-class-dependencies',compileMs:performance.now()-start,report});
      fs.writeFileSync(path.join(out,'results.json'),JSON.stringify(results,null,2));
      console.log(JSON.stringify({revision,compileMs:performance.now()-start,published:report.published,pageCount:report.pageCount,outcome:report.outcome,aborted:report.aborted}));
      const hasErrors = report.diagnostics?.append?.some(d=>d.severity==='error');
      if(report.published && report.pageCount>0 && report.outcome!=='errors' && !hasErrors && !report.tailPending) {
        const startExport=performance.now();
        const pdf=await request({op:'export',now:1700000000});
        if(pdf.status!=='exported') throw Error(JSON.stringify(pdf));
        if(Buffer.from(pdf.data.subarray(0,5)).toString()!=='%PDF-') throw Error('Export is not a PDF');
        fs.writeFileSync(path.join(out,'initial.pdf'),pdf.data);
        results.exportMs=performance.now()-startExport;
        results.initialExportPassed=true;
        break;
      }
      if(revision===1) {
        // The installed thesis class is outside the project. Make just that
        // class family available locally; do not shadow the engine's LaTeX core.
        const cls=execFileSync('kpsewhich',['njuthesis.cls'],{encoding:'utf8',windowsHide:true}).trim();
        if(!cls) break;
        for(const name of fs.readdirSync(path.dirname(cls)).filter(n=>/^njuthesis.*\.(cls|def)$/.test(n))) {
          const target=path.join(root,name);
          if(!fs.existsSync(target)) fs.copyFileSync(path.join(path.dirname(cls),name),target);
        }
      }
    }
  } catch(error) {results.error=String(error);process.exitCode=1;}
  finally {
    await engine.close();
    if(engine.process.exitCode===null) engine.process.kill();
    log.end();
    fs.writeFileSync(path.join(out,'results.json'),JSON.stringify(results,null,2));
    console.log(JSON.stringify({output:out,initialExportPassed:!!results.initialExportPassed,error:results.error}));
    if(!results.initialExportPassed) process.exitCode=1;
  }
})();
