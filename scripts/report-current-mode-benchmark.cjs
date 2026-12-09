// Render every measured service request; keep rejected/stale work explicit.
const fs=require('node:fs');
const data=JSON.parse(fs.readFileSync(process.argv[2]));
if(data.schema===2){require('./report-phase-benchmark.cjs').report(data,process.argv[3]);return;}
const names={initial:'首次，无 aux/bbl','clean-no-bbl':'无 bbl 请求','unchanged-initial':'首次构建后原样保存','warm-edit':'预热用注释修改','unchanged-1':'第一轮正文后原样保存','unchanged-2':'第二轮正文后原样保存','global-preamble':'导言区宏修改','unchanged-after-bib':'文献操作后原样保存','jump-first':'首次显式跳转','jump-unchanged':'无变化重复跳转','save-after-jump':'跳转后文末正文保存','unchanged-final':'最后原样保存'};
function name(label){
 if(names[label])return names[label];
 let m=label.match(/^body-(start|middle|end)-(\d)$/);if(m)return {start:'文首',middle:'文中',end:'文末'}[m[1]]+'等长正文，第 '+m[2]+' 轮';
 m=label.match(/^(insert|delete|restart)-(start|middle|end)$/);if(m)return {start:'文首',middle:'文中',end:'文末'}[m[2]]+{insert:'长段插入',delete:'长段删除',restart:'失去常驻引擎后修改'}[m[1]];
 m=label.match(/^(bib-title|citation-add|citation-remove)-(\d)$/);if(m)return {'bib-title':'文献标题修改','citation-add':'增加引用集合','citation-remove':'删除引用集合'}[m[1]]+'，第 '+m[2]+' 轮';
 throw Error('Unknown scenario '+label);
}
const modes=['hybrid','latexmk','texyon'],lines=['# 当前生产版三模式测评','',data.date+' 开始。生产实现 `'+data.metadata.at(-1).sourceCommit.slice(0,7)+'`，固定官方 TeXyoN vscode-v0.4.0；未启用本地辅助状态协议补丁。单位为秒，每格为单次服务请求墙钟。','',
'## 口径','',
'沿用旧测评的同一份四页英文短篇（pdfLaTeX / XeLaTeX）和整篇 staged 博论，调用真实 Helix named-pipe 保存服务，独立副本、独立辅助状态，按 hybrid → latexmk → TeXyoN 串行运行。计时包含快照、同步、必要的 Biber/TeX、导出与发布，不包含客户端启动、Helix、防抖、阅读器刷新、PDF 检查和报告写入。后台准备单列，未摊入前台耗时。','',
'等长正文和短篇文献操作各两轮，表中逐次列出；其余多数仅一次。长段约 6.7 KB。失去常驻状态的场景在计时前关闭引擎，保留 latexmk 辅助文件；不等于首次无 aux 构建。引用集合通过 nocite 增删，未逐位置测行内引用。原样保存允许缓存命中，不等于强制重新排版；额外 fullPass + export 仅在有常驻引擎时执行。','',
'所有预览发布前均由生产实现执行 fullPass，直到 rerun=false。纯 TeXyoN 的 bbl 由 hybrid 首次构建后提供，不计外部文献准备成本，此后不替它更新。表中“旧文献”是不可接受的输出，不是等价工作的低延迟；第二轮恢复初始文献后偶尔重新匹配，也不表示它支持文献更新。纯 TeXyoN 的跳转请求不生成 SyncTeX，不与另外两列的跳转能力等价。','',
'短篇和长篇均使用 4096 MiB Job 进程树提交内存硬限，启动要求额外 4096 MiB 系统空闲物理内存，运行时低于该余量即终止。每 250 ms 采样资源。两次空闲窗口延长至七秒，覆盖默认一秒准备延迟和五秒预算；与旧测评三秒窗口不同。固定模式顺序、系统缓存已热、桌面负载未隔离，不能把单次差值当成保证的最坏延迟或全部归因于宿主开销。',''];
const checks=data.runs.flatMap(r=>r.fullPassCheck?[r.fullPassCheck]:[]),matched=data.comparisons.filter(x=>x.textMatchesLatexmk&&x.paginationMatchesLatexmk).length;
const expectedRequests=data.runs.reduce((n,r)=>n+new Set(data.runs.filter(x=>x.sample===r.sample).flatMap(x=>x.rows.map(y=>y.label)).filter(label=>label!=='clean-no-bbl'||r.mode==='texyon')).size,0);
const summary=['## 本轮结论','',
'共 '+data.runs.length+' 个组合、'+data.runs.reduce((n,r)=>n+r.rows.length,0)+' 次请求，其中 '+data.runs.flatMap(r=>r.rows).filter(x=>x.label==='clean-no-bbl'&&x.error).length+' 次为纯 TeXyoN 缺少 bbl 的预期拒绝。hybrid 与直接 latexmk 共 '+data.comparisons.length+' 对对应输出，其中 '+matched+' 对提取文本和页数一致。'+checks.length+' 次额外 fullPass 检查中，'+checks.filter(x=>x.rerun===false&&x.textMatchesIncremental).length+' 次返回 rerun=false 且提取文本相同。纯模式的辅助状态稳定不能证明其供应文献已随源文件更新。',''];
const failed=data.runs.filter(r=>!r.completed||r.error);
if(!failed.length)summary.push('本轮所有已列组合完成；pdfLaTeX / TeXyoN 不支持，未启动。纯 TeXyoN 的旧文献输出仍属于无效结果，完成请求不代表提供了等价功能。','');
if(failed.length){
 summary.push('**本轮未完整跑完**：'+(data.runs.length-failed.length)+' 个组合完成，'+failed.length+' 个组合失败；按同一场景矩阵共计划 '+expectedRequests+' 次请求，'+(expectedRequests-data.runs.reduce((n,r)=>n+r.rows.length,0))+' 次未执行。表中失败与未执行均不作为有效性能结果。','');
 for(const r of failed){const last=r.rows.at(-1);summary.push(r.sample+' / '+r.mode+' 在 `'+last.label+'` 失败：'+(last.error||r.error)+'。Job 提交内存峰值 '+r.monitor.peakJobMiB.toFixed(1)+' MiB。'+(r.failureEvidence?r.failureEvidence.messages.join('；')+'。分配失败日志与 Job 峰值不足以单独判定具体的 Windows 内存限制原因。':'')+' 未提高内存上限、未重启后补测剩余行。','');}
}
summary.push('本表固定被测提交，包含该提交已有的宿主优化；各轮实现、回归与针对性对照见 [宿主优化记录](hybrid-host-improvements.md)。不同轮次的桌面负载与缓存未隔离，不能把矩阵之间的差值全部归因于代码改动。','');
for(const sample of ['short-pdflatex','short-xelatex','thesis-xelatex']){
 const candidates=data.comparisons.filter(x=>x.sample===sample&&Number.isFinite(x.ratioToLatexmk));
 if(!candidates.length)continue;const worst=candidates.reduce((a,b)=>a.ratioToLatexmk>b.ratioToLatexmk?a:b);
 summary.push(sample+'：hybrid 相对直接 latexmk 的本轮最大比例退化在“'+name(worst.label)+'”，'+(worst.hybridMs/1000).toFixed(3)+' 对 '+(worst.latexmkMs/1000).toFixed(3)+' 秒，慢 '+((worst.ratioToLatexmk-1)*100).toFixed(1)+'%，多 '+(worst.deltaToLatexmkMs/1000).toFixed(3)+' 秒。这是观察值，不是最坏延迟保证。','');
}
const hybridRows=data.runs.filter(r=>r.mode==='hybrid').flatMap(r=>r.rows),previewCount=hybridRows.filter(x=>x.backend==='texyon').length;
summary.push('hybrid 计时请求中 '+previewCount+' 次交付 TeXyoN 结果，'+hybridRows.filter(x=>x.backend?.startsWith('latexmk')).length+' 次交付原生结果（包含缓存命中）。后台准备结果和累计成本在下表单列，不能把后台准备成功当成已经测得随后正文的增量收益。','',
'需要同时比较位置、常驻状态、收敛工作及文献/SyncTeX 能力，不能仅凭原样保存的缓存延迟判断默认模式。不同辅助状态和系统负载还会影响原生阶段本身；附加阶段计时只能说明其量级，不能解释全部模式间差值。','');
if(!previewCount)summary.push('本轮 hybrid 没有测得常驻 TeXyoN 预览的正文收益。后台准备的成功、取消、停用与超预算结果见下表；准备成功不代表下一次请求使用了 TeXyoN。配置作用域变化可以重新评估，项目累计账本是否保留以被测提交实现为准。','');
if(!previewCount)summary.push('按这轮默认策略，hybrid 的明确优势是有效原生产物缓存；需要实际排版时主要仍回退 latexmk。它保留后台准备的 CPU、时间和内存成本，因此本轮不支持把 hybrid 当成普遍更快、更省资源的默认方案；Helix 默认继续为 latexmk。','');
lines.splice(4,0,...summary);
for(const sample of ['short-pdflatex','short-xelatex','thesis-xelatex']){
 const runs=data.runs.filter(r=>r.sample===sample);if(!runs.length)continue;
 lines.push('## '+{'short-pdflatex':'短篇 pdfLaTeX','short-xelatex':'短篇 XeLaTeX','thesis-xelatex':'长篇 XeLaTeX 博论'}[sample],'','| 场景 | hybrid | 纯 latexmk | 纯 TeXyoN |','|---|---:|---:|---:|');
 const labels=[...new Set(runs.flatMap(r=>r.rows.map(x=>x.label)))];
 if(labels.includes('clean-no-bbl')){labels.splice(labels.indexOf('clean-no-bbl'),1);labels.unshift('clean-no-bbl');}
 for(const label of labels){const cells=modes.map(mode=>{
  const row=runs.find(r=>r.mode===mode)?.rows.find(x=>x.label===label);if(!row)return sample==='short-pdflatex'&&mode==='texyon'?'不支持，跳过':'—';
  const time=(row.totalMs/1000).toFixed(3);if(row.error)return (label==='clean-no-bbl'?'拒绝':'失败')+'（'+time+'）';
  if(row.verificationError)return '检查失败（'+time+'）';
  if(mode==='texyon'){
   if(!row.verification?.referencesCurrent)return '旧文献（'+time+'）';
   if(/^(bib-title|citation-|unchanged-after-bib)/.test(label))return '旧 bbl 恰好匹配（'+time+'）';
   if(label==='initial')return time+'〔已有 bbl〕';
   if(label.startsWith('jump-')||label==='save-after-jump'||label==='unchanged-final')return time+'〔无 SyncTeX〕';
  }
  return time;
 });lines.push('| '+name(label)+' | '+cells.join(' | ')+' |');}
 const full=modes.map(mode=>{const check=runs.find(r=>r.mode===mode)?.fullPassCheck;return check?(check.totalMs/1000).toFixed(3)+'；rerun='+check.rerun+'；文本'+(check.textMatchesIncremental?'相同':'不同'):'未执行';});
 lines.push('| 额外无修改 fullPass + 导出 | '+full.join(' | ')+' |','');
}
lines.push('## 原生路径的附加阶段','',
'下表为 hybrid 请求总计减去其内部 latexmk 阶段的差，包含快照、隔离目录同步、校验、发布和服务应答等。只统计真正启动原生构建的请求。它不是独立测得的纯路由开销，也不能用来替代上一表的模式间总耗时差异；独立工作目录、辅助状态与桌面负载的影响未做交替 A/B 隔离。','',
'| 样本 | 请求数 | 平均秒数 | 最小–最大秒数 |','|---|---:|---:|---:|');
for(const r of data.runs.filter(x=>x.mode==='hybrid')){
 const values=r.rows.filter(x=>Number.isFinite(x.timings?.latexmkMs)).map(x=>x.totalMs-x.timings.latexmkMs);
 if(values.length)lines.push('| '+r.sample+' | '+values.length+' | '+(values.reduce((a,b)=>a+b)/values.length/1000).toFixed(3)+' | '+(Math.min(...values)/1000).toFixed(3)+'–'+(Math.max(...values)/1000).toFixed(3)+' |');
}
lines.push('','## 资源','', '整轮峰值和 Job CPU 包含测试驱动、PDF 检查和后台准备；工作集采样间隔 250 ms。空闲窗口的峰值可能包含后台准备，并非稳定常驻值。纯模式部分请求做了不同或无效工作，不能把整轮 CPU 当作等价编译工作量的效率比。','', '| 样本 / 模式 | Job 峰值提交 MiB | 采样峰值工作集 MiB | 七秒空闲窗口工作集峰值 MiB | Job CPU 秒 |','|---|---:|---:|---:|---:|');
for(const r of data.runs)lines.push('| '+r.sample+' / '+r.mode+' | '+r.monitor.peakJobMiB.toFixed(1)+' | '+r.monitor.sampledPeakWorkingSetMiB.toFixed(1)+' | '+r.idle.map(x=>x.resources.peakWorkingSetMiB?.toFixed(1)??'—').join(' / ')+' | '+r.monitor.cpuSeconds.toFixed(1)+' |');
lines.push('','## 后台准备','', '| 样本 | 结果 | 次数 | 累计秒数 |','|---|---|---:|---:|');
for(const r of data.runs.filter(x=>x.mode==='hybrid')){
 const groups=new Map();for(const w of r.warmups||[]){const key=w.status+(w.reason?'：'+w.reason:'');const g=groups.get(key)||{n:0,ms:0};g.n++;g.ms+=w.endEpochMs-w.startEpochMs;groups.set(key,g);}
 for(const [key,g]of groups)lines.push('| '+r.sample+' | '+key+' | '+g.n+' | '+(g.ms/1000).toFixed(3)+' |');
 if(!groups.size)lines.push('| '+r.sample+' | 未调用 | 0 | 0 |');
}
const expected=[...new Set(data.metadata.flatMap(x=>x.samples))].reduce((n,s)=>n+(s==='short-pdflatex'?2:3),0);
if(data.runs.length!==expected||data.runs.some(r=>!r.completed||r.error))lines.push('','存在缺失或未完成的组合，见 JSON 中的 completed/error，不能将表格视为完整矩阵。');
const examples=data.runs.filter(r=>r.mode==='texyon').flatMap(run=>{const row=run.rows.find(r=>r.label==='body-end-1');return row&&!row.error?[{run,row}]:[];});
if(examples.length){
 lines.push('','## 剩余优化的边界','', '下表取纯 TeXyoN 第一轮文末等长编辑，按协议请求分解。fullPass 累计包含所有收敛轮次；总计还含快照、同步和发布。不能用 compile 一项代替有效预览的完整时间。','', '| 样本 | 完整请求秒 | compile 秒 | fullPass 累计秒 / 轮数 | export 秒 |','|---|---:|---:|---:|---:|');
 for(const {run,row}of examples){const ops=row.trace.filter(t=>t.kind==='request'),total=op=>ops.filter(t=>t.op===op).reduce((s,t)=>s+t.ms,0)/1000;lines.push('| '+run.sample+' | '+(row.totalMs/1000).toFixed(3)+' | '+total('compile').toFixed(3)+' | '+total('fullPass').toFixed(3)+' / '+ops.filter(t=>t.op==='fullPass').length+' | '+total('export').toFixed(3)+' |');}
 lines.push('','这轮已先完成内存采样的低成本改动：四次实时检查由 .NET 进程信息读取改为直接查询 Windows 当前工作集，保留所有检查与阈值；针对性 A/B 的二十次预览见 [采样数据](hybrid-native-memory-results.json)，不能把它的收益配置或小样本耗时混入本矩阵。','',
 '剩余宿主方向包括进一步改变文件/发布缓冲结构、减少扫描或调整后台预算；它们需要额外正确性与内存权衡。博论已测的原生附加阶段约为亚秒量级，而收敛与导出是数十秒量级，继续微调宿主不能消除这些引擎工作。若要明显改善长篇增量收益，应重点评估可靠辅助状态协议、收敛和导出本身；此前的 [本地协议实验](aux-state-experiment.md)仍与正式引擎分开。已有 raster=false 整篇探索没有证明省时省内存，见 [历史对比](comparison-report.md)，本轮没有据此改默认。','',
 '上一轮固定实现见 [0958a81 报告](mode-benchmark-0958a81-report.md)。本轮若未复现其分配失败，只能说明本轮在既定限制下完成，不能据一次前后结果宣称根治引擎分配问题；不同轮次未做交替控制。');
}
lines.push('','## 验证与复现','',
'每份 PDF 检查当前三处正文标记、插入段落、受控文献标题与引用集合。提取文本和页数不能证明全部字形正确，也不证明 TeXyoN 与本机 XeLaTeX 排版等价；博论原有字体和缺失引用警告不在本轮修复范围内。亚采样周期请求的 CPU 和内存峰值不精确。','',
'完整重复样本、路由、阶段耗时、额外 fullPass、页数和资源见 [JSON 数据](current-mode-benchmark-results.json)。此前的本地协议实验单列于 [实验报告](aux-state-experiment.md)，没有混入本表。所有论文、PDF 和逐项原始日志留在忽略的 .runtime 中。','',
'```powershell',
"just benchmark-current '.runtime/new-current-benchmark'",
"node scripts/summarize-mode-benchmark.cjs '.runtime/new-current-benchmark' 'docs/current-mode-benchmark-results.json'",
"node scripts/report-current-mode-benchmark.cjs 'docs/current-mode-benchmark-results.json' 'docs/current-mode-benchmark-report.md'",
'```','',
'运行入口默认复用 .runtime/m5/fixtures 中有源码哈希的既有样本；缺少样本时先按原测评流程准备。输出目录必须是新的 .runtime 子目录，保持短路径，避免 XeTeX 的 Windows 路径长度限制。');
const report=lines.join('\n')+'\n';if(process.argv[3])fs.writeFileSync(process.argv[3],report);else process.stdout.write(report);
