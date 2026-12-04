const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');const {SmartBuild}=require('./smart-build.cjs');
const base=path.resolve(process.argv[2]);if(!base.includes(path.sep+'.runtime'+path.sep))throw Error('Use staged project');
const out=path.resolve(__dirname,'../.runtime/smart-thesis-'+Date.now()),root=path.join(out,'source');fs.cpSync(base,root,{recursive:true});
const primary='njuthesis-sample.tex';
// Test genuinely without a pre-generated bibliography, in a disposable copy.
for(const name of fs.readdirSync(root))if(name.endsWith('.bbl'))fs.unlinkSync(path.join(root,name));
const main=path.join(root,primary);let text=fs.readFileSync(main,'utf8');
text=text.replace('\\begin{document}','\\addbibresource{smart-test.bib}\n\\begin{document}').replace('\\printbibliography','\\nocite{smartalpha}\n\\printbibliography');
assert.ok(text.includes('\\nocite{smartalpha}'));fs.writeFileSync(main,text);
const bib=path.join(root,'smart-test.bib');fs.writeFileSync(bib,'@book{smartalpha,author={Tester, Alice},title={SmartOriginalTitle},year={2020}}');
const b=new SmartBuild({root,primary,output:path.join(out,'final.pdf')});const rows=[];
const extracted=()=>execFileSync('pdftotext',[path.join(out,'final.pdf'),'-'],{encoding:'utf8',windowsHide:true,maxBuffer:32*1024*1024,stdio:['ignore','pipe','ignore']});
async function run(label){const r=await b.build();rows.push({label,...r});fs.writeFileSync(path.join(out,'results.json'),JSON.stringify(rows,null,2));console.log(JSON.stringify({label,...r}));return r;}
(async()=>{try{
 console.log('OUTPUT '+out);
 await run('clean');assert.match(extracted(),/SmartOriginalTitle/);
 assert.equal((await run('no-change')).status,'skipped');
 fs.writeFileSync(bib,'@book{smartalpha,author={Tester, Alice},title={SmartUpdatedTitle},year={2020}}\n@book{smartbeta,author={Tester, Bob},title={SmartNewEntryTitle},year={2021}}');
 await run('bib-modified');assert.match(extracted(),/SmartUpdatedTitle/);assert.doesNotMatch(extracted(),/SmartOriginalTitle/);
 fs.writeFileSync(main,text.replace('\\nocite{smartalpha}','\\nocite{smartalpha,smartbeta}'));
 await run('citation-added');assert.match(extracted(),/SmartNewEntryTitle/);
 console.log('PASS '+out);
}finally{await b.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
