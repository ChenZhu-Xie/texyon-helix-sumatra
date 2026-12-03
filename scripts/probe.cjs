// Experimental measurement harness, not a production editor integration.
// Uses the unmodified client shipped in the pinned official VSIX.
const fs = require('node:fs');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const assert = require('node:assert/strict');
const {performance} = require('node:perf_hooks');
const repo = path.resolve(__dirname, '..');
const extension = path.join(repo, '.tools/texyon-v0.4.0/extension');
const {NativeEngine} = require(path.join(extension, 'engine.js'));
const output = path.join(repo, '.runtime', `probe-${Date.now()}`);
fs.mkdirSync(output, {recursive:true});
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const results = {release:'vscode-v0.4.0', protocol:3, node:process.version, output, cases:[]};
const rounded = n => Math.round(n * 100) / 100;

function document(pages) {
  return ['\\documentclass{article}', '\\begin{document}', ...Array.from({length:pages}, (_,i) => [
    `\\noindent {\\Huge Page ${i+1}: MARK${String(i+1).padStart(3,'0')}AAAA}\\par`,
    ...Array.from({length:18}, (_,j) => `Paragraph ${j+1}. A stable paragraph of text for measuring incremental typesetting. The quick brown fox jumps over the lazy dog.\\par`),
    ...(i+1<pages ? ['\\newpage'] : [])
  ].join('\n')), '\\end{document}', ''].join('\n');
}

async function runCase(pages) {
  const root = path.join(output, `${pages}-pages`);
  fs.mkdirSync(root);
  const log = fs.createWriteStream(path.join(root, 'engine.log'));
  const engine = new NativeEngine(path.join(extension, 'bin/texyon.exe'), {
    cwd:root, pack:path.join(extension, 'pack'), checkpointMib:256,
    onExit:()=>{}, onStderr:text=>log.write(text)
  });
  async function request(message) {
    let timer;
    try {
      const result = await Promise.race([engine.request(message), new Promise((_,reject)=>{
        timer=setTimeout(()=>{engine.process.kill();reject(Error(`Timeout: ${message.op}`));},120000);
      })]);
      if(result.status==='error')throw Error(result.message);
      return result;
    } finally {clearTimeout(timer);}
  }
  const record={pagesRequested:pages,pid:engine.process.pid, samples:[]};
  results.cases.push(record);
  try {
    let start=performance.now();
    const opened=await request({op:'open',format:'latex',primary:'main.tex',root,raster:true,buildDate:1700000000});
    assert.equal(opened.status,'ok');
    record.openMs=rounded(performance.now()-start);
    let text=document(pages), revision=0;
    async function compile(label, full=false) {
      fs.writeFileSync(path.join(root,'main.tex'),text);
      start=performance.now();
      const report=await request(full ? {op:'fullPass'} : {
        op:'compile',files:{'main.tex':++revision},texts:{'main.tex':text},edits:{},viewport:null
      });
      const compileMs=performance.now()-start;
      assert.equal(report.published,true,JSON.stringify(report));
      assert.notEqual(report.outcome,'errors',JSON.stringify(report.diagnostics));
      assert.equal(report.tailPending,false);
      start=performance.now();
      const pdf=await request({op:'export',now:1700000000});
      const exportMs=performance.now()-start;
      assert.equal(pdf.status,'exported');
      assert.equal(Buffer.from(pdf.data.subarray(0,5)).toString(),'%PDF-');
      start=performance.now();
      const file=path.join(root,`${label}.pdf`);
      fs.writeFileSync(file,pdf.data);
      const publishMs=performance.now()-start;
      const extracted=execFileSync('pdftotext',['-layout',file,'-'],{encoding:'utf8',windowsHide:true});
      for(const token of text.match(/MARK\d{3}[A-Z]{4}/g))assert.ok(extracted.includes(token),`Missing ${token} in ${file}`);
      const sample={label,compileMs:rounded(compileMs),exportMs:rounded(exportMs),publishMs:rounded(publishMs),totalMs:rounded(compileMs+exportMs+publishMs),
        texMs:report.texMs,analyzeMs:report.analyzeMs,renderMs:report.renderMs,reusedPrefix:report.reusedPrefix,replayRung:report.replayRung,
        checkpointRungs:report.checkpointRungs,checkpointBytes:report.checkpointBytes,pageCount:report.pageCount,shipouts:report.shipouts,
        changed:report.changed,pdfBytes:pdf.data.length};
      record.samples.push(sample);
      fs.writeFileSync(path.join(output,'results.json'),JSON.stringify(results,null,2));
      console.log(JSON.stringify({pages,...sample}));
      return {file,extracted};
    }
    await compile('initial');
    await compile('warm-full',true);
    let last;
    for (const [position,page] of [['end',pages],['middle',Math.ceil(pages/2)],['start',1]]) {
      for(let i=0;i<3;i++) {
        const prefix=`MARK${String(page).padStart(3,'0')}`;
        text=text.replace(new RegExp(`${prefix}[A-Z]{4}`),`${prefix}${['BBBB','CCCC','DDDD'][i]}`);
        last=await compile(`${position}-${i+1}`);
      }
    }
    const full=await compile('final-full',true);
    assert.equal(last.extracted,full.extracted,'Incremental PDF text differs from full pass');
    record.incrementalMatchesFullText=true;
    // Keep an easy-to-find PDF pair for the separate viewer reload experiment.
    fs.copyFileSync(path.join(root,'initial.pdf'),path.join(root,'viewer-before.pdf'));
    fs.copyFileSync(full.file,path.join(root,'viewer-after.pdf'));
  } finally {
    await engine.close();
    await sleep(100);
    if(engine.process.exitCode===null)engine.process.kill();
    log.end();
    fs.writeFileSync(path.join(output,'results.json'),JSON.stringify(results,null,2));
  }
}
(async()=>{
  console.log(`OUTPUT ${output}`);
  for(const pages of [3,80])await runCase(pages);
  console.log(`PASS ${path.join(output,'results.json')}`);
})().catch(error=>{console.error(error);process.exitCode=1;});
