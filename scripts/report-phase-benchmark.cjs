const fs=require('node:fs');
const modes=['hybrid','latexmk','texyon'],samples=['short-pdflatex','short-xelatex','thesis-xelatex'];
const titles={'short-pdflatex':'短篇 pdfLaTeX','short-xelatex':'短篇 XeLaTeX','thesis-xelatex':'长篇 XeLaTeX 博论'};
const names={initial:'首次，无 aux/bbl','clean-no-bbl':'无 bbl 请求','unchanged-initial':'首次构建后原样保存','warm-edit':'预热用注释修改','unchanged-1':'第一轮正文后原样保存','unchanged-2':'第二轮正文后原样保存','global-preamble':'导言区宏修改','unchanged-after-bib':'文献操作后原样保存','jump-first':'首次显式跳转','jump-unchanged':'无变化重复跳转','save-after-jump':'跳转后文末正文保存','unchanged-final':'最后原样保存','burst-first':'连续保存：先显示旧版本，暂不等收敛','burst-latest':'连续保存：后台开始后保存最新版本'};
function name(label){
 if(names[label])return names[label];let m=label.match(/^body-(start|middle|end)-(\d)$/);if(m)return {start:'文首',middle:'文中',end:'文末'}[m[1]]+'等长正文，第 '+m[2]+' 轮';
 m=label.match(/^(insert|delete|restart)-(start|middle|end)$/);if(m)return {start:'文首',middle:'文中',end:'文末'}[m[2]]+{insert:'长段插入',delete:'长段删除',restart:'失去常驻引擎后修改'}[m[1]];
 m=label.match(/^(bib-title|citation-add|citation-remove)-(\d)$/);if(m)return {'bib-title':'文献标题修改','citation-add':'增加引用集合','citation-remove':'删除引用集合'}[m[1]]+'，第 '+m[2]+' 轮';throw Error('Unknown scenario '+label);
}
const seconds=ms=>Number.isFinite(ms)?(ms/1000).toFixed(3):'—';
function report(data,output){
 const count=data.runs.reduce((n,r)=>n+r.rows.length,0),failed=data.runs.filter(r=>!r.completed||r.error),pairs=data.comparisons.filter(c=>c.stableValid),matched=pairs.filter(c=>c.stableTextMatchesLatexmk&&c.stablePagesMatchLatexmk),hybrid=data.runs.filter(r=>r.mode==='hybrid').flatMap(r=>r.rows),checks=data.runs.filter(r=>r.fullPassCheck);
 const lines=['# 最后一轮三模式全量测评：先显示与最终稳定','',data.date+' 开始；固定提交 `'+data.metadata.at(-1).sourceCommit.slice(0,7)+'`，生产默认 deferred，官方 TeXyoN vscode-v0.4.0。未改引擎/协议，未放宽内存、准备、收益和收敛预算。','',
  '## 结果与边界','',
  '已记录 '+data.runs.length+' 个支持组合、'+count+' / '+data.plannedRequests+' 次计划请求，'+(data.runs.length-failed.length)+' 个组合完成。'+data.runs.flatMap(r=>r.rows).filter(r=>r.expectedRefusal).length+' 次为缺 bbl 或纯 TeXyoN 跳转的预期拒绝；pdfLaTeX / TeXyoN 不支持，跳过。失败与未执行不作为有效性能结果。','',
  'hybrid / latexmk 有 '+pairs.length+' 对可比较的稳定输出，其中 '+matched.length+' 对提取文本和页数一致。连续保存的第一份临时预览若被更新取代，没有稳定结果，不能混入稳定速度比。'+checks.length+' 次额外 fullPass 检查中，'+checks.filter(r=>r.fullPassCheck.rerun===false&&r.fullPassCheck.textMatchesIncremental).length+' 次返回 rerun=false 且文本一致。','',
  'hybrid 前台交付 TeXyoN '+hybrid.filter(r=>r.backend==='texyon').length+' 次，原生 '+hybrid.filter(r=>r.backend?.startsWith('latexmk')).length+' 次（包含缓存）。默认仍为 latexmk；结论应同时看预览延迟、稳定时间、后台工作和资源，不以未收敛预览替代可靠结果。',''];
 for(const sample of samples){
  const rows=data.comparisons.filter(c=>c.sample===sample&&Number.isFinite(c.stableRatio));if(!rows.length)continue;const worst=rows.reduce((a,b)=>a.stableRatio>b.stableRatio?a:b);
  lines.push(titles[sample]+'：本轮 hybrid 稳定结果的最大比例为 latexmk 的 '+worst.stableRatio.toFixed(3)+' 倍，场景“'+name(worst.label)+'”，'+seconds(worst.stableHybridMs)+' / '+seconds(worst.stableLatexmkMs)+' 秒。单轮观察不构成最坏保证。','');
 }
 for(const r of failed)lines.push('**未完成**：'+r.sample+' / '+r.mode+'，'+(r.error||'未记录完成')+'；Job 峰值 '+r.monitor.peakJobMiB?.toFixed(1)+' MiB。'+(r.failureMessages||[]).join('；')+' 未提高上限或重启后补齐剩余行。','');
 lines.push('## 口径','',
  '首次可见时间到真实 named-pipe 请求返回、首份 PDF 已发布为止，排除编辑器/客户端启动及阅读器绘制。† 表示未收敛；文件内容和正文标记已检查，但页数、目录、引用可能尚未稳定。首次请求返回不代表读者已看到 GUI 刷新。','',
  '稳定时间从同一请求开始，到真实服务的空闲收敛任务返回为止，包含默认一秒空闲等待、fullPass、必要重复轮次、再次导出与发布。原生结果首次时间=稳定时间。为保存首份 PDF，驱动在两阶段之间复制一次文件，开销保存在 JSON；PDF 文本检查放在稳定计时之后。后台 CPU/内存独立列出，不把延后的工作视作免费。','',
  '沿用原四页短篇和 205 页基准博论、独立源/辅助状态，固定 hybrid→latexmk→TeXyoN 串行。两轮等长正文，三处长段插入/删除、失去常驻状态、导言区、文献/引用、缓存及跳转全部保留。新增两次连续保存：第一份不等收敛，尽可能在真实后台 fullPass 开始后提交最新版本，不人为延长或暂停引擎。未观察到可取消后台时如实标注，原生路径也执行同样两次保存。','',
  '纯 TeXyoN 首次排版使用 hybrid 事先生成的 bbl，该成本不算作纯引擎工作，此后不更新；其内部收敛不证明文献与源一致。稳定表的“旧文献”属于无效结果；第二轮恢复初始文献后恰好匹配也不代表支持 Biber。纯 TeXyoN 显式跳转由生产服务拒绝，不能当作低延迟跳转。','',
  '所有重任务串行，4 GiB Job 提交硬限、4 GiB 系统空闲余量、250 ms 资源采样；七秒空闲窗口含后台准备，并非稳定常驻。桌面负载和 OS 缓存未隔离，固定模式顺序，绝大多数场景单次。CPU 由采样插值，亚采样周期不精确；整 Job 包含准备、驱动和 PDF 校验。没有 p95/p99 或最坏延迟保证，也不能将与历史矩阵的差值全部归因于代码。','');
 for(const sample of samples){
  const runs=data.runs.filter(r=>r.sample===sample);if(!runs.length)continue;const labels=[...new Set(runs.flatMap(r=>r.rows.map(row=>row.label)))];if(labels.includes('clean-no-bbl')){labels.splice(labels.indexOf('clean-no-bbl'),1);labels.unshift('clean-no-bbl');}
  for(const phase of ['first','stable']){
   lines.push('## '+titles[sample]+'：'+(phase==='first'?'首次可见预览':'稳定结果完成'),'','| 场景 | hybrid | 纯 latexmk | 纯 TeXyoN |','|---|---:|---:|---:|');
   for(const label of labels){const cells=modes.map(mode=>{
    const row=runs.find(r=>r.mode===mode)?.rows.find(r=>r.label===label);if(!row)return sample==='short-pdflatex'&&mode==='texyon'?'不支持，跳过':'未执行';
    if(row.error)return (row.expectedRefusal?'拒绝':'失败')+'（'+seconds(row.firstMs)+'）';if(row.verificationError)return '检查失败';
    if(phase==='first')return seconds(row.firstMs)+(row.firstConvergence==='pending'?'†':'')+(mode==='texyon'&&label==='initial'?'〔已有 bbl〕':'')+(!row.verification?.referencesCurrent?'〔引用暂不匹配〕':'');
    if(row.stable?.status!=='ready')return {'superseded':'被新版本取代','not-awaited':'未等待','uninspected-before-new-save':'已结束，未验稳定产物','failed':'收敛失败','not-completed':'未完成'}[row.stable?.status]||'无稳定结果';
    return (!row.stable.verification?.referencesCurrent?'旧文献（':'')+seconds(row.stable.totalMs)+(!row.stable.verification?.referencesCurrent?'）':'')+(mode==='texyon'&&label==='initial'?'〔已有 bbl〕':'');
   });lines.push('| '+name(label)+' | '+cells.join(' | ')+' |');}
   lines.push('');
  }
 }
 lines.push('## 资源与累计 CPU','','| 样本 / 模式 | Job 提交峰值 MiB | 工作集采样峰值 MiB | Job CPU 秒 | 空闲窗口工作集峰值 MiB |','|---|---:|---:|---:|---:|');
 for(const r of data.runs)lines.push('| '+r.sample+' / '+r.mode+' | '+r.monitor.peakJobMiB?.toFixed(1)+' | '+r.monitor.sampledPeakWorkingSetMiB?.toFixed(1)+' | '+r.monitor.cpuSeconds?.toFixed(1)+' | '+r.idle.map(i=>i.resources?.peakWorkingSetMiB?.toFixed(1)||'—').join(' / ')+' |');
 lines.push('','## 后台准备与收敛','','下表为任务墙钟累计与该任务区间的近似 CPU；CPU 包含同进程测试驱动，短区间不能精确拆分。后台与前台区间在取消场景可能重叠，不可直接相加当作整轮 CPU。','', '| 样本 / 模式 | 任务与状态 | 次数 | 累计墙钟秒 | 近似 CPU 秒 | 工作集峰值 MiB |','|---|---|---:|---:|---:|---:|');
 for(const r of data.runs)for(const kind of ['warmups','convergences']){
  const groups=new Map();for(const e of r[kind]){const key=(kind==='warmups'?'准备':'收敛')+' / '+(e.status||'error')+(e.reason?' / '+e.reason:''),g=groups.get(key)||{n:0,ms:0,cpu:0,rss:0};g.n++;g.ms+=e.endEpochMs-e.startEpochMs;g.cpu+=e.resources?.cpuSeconds||0;g.rss=Math.max(g.rss,e.resources?.peakWorkingSetMiB||0);groups.set(key,g);}
  for(const [key,g]of groups)lines.push('| '+r.sample+' / '+r.mode+' | '+key+' | '+g.n+' | '+seconds(g.ms)+' | '+g.cpu.toFixed(3)+' | '+(g.rss?g.rss.toFixed(1):'—')+' |');
 }
 lines.push('','## 连续保存与后台取消','','| 样本 / 模式 | 首份临时预览 | 观察到 fullPass 运行 | 后台结果 | 新请求到旧后台结束秒 | 最新首次 / 稳定秒 |','|---|---|---|---|---:|---:|');
 for(const r of data.runs)for(const c of r.cancellation)lines.push('| '+r.sample+' / '+r.mode+' | '+(c.previewPending?'有':'无：原生路径')+' | '+(c.observedRunning?'是':'否')+' | '+(c.backgroundStatus||'无可取消后台')+' | '+seconds(c.cancelToBackgroundExitMs)+' | '+seconds(c.latestFirstMs)+' / '+seconds(c.latestStableMs)+' |');
 lines.push('','## 验证与冻结','','生产实现已完成先显示/后收敛及配套保护，本轮之后冻结功能，以修复问题为主。可靠辅助状态协议和引擎内存改造保留为实验，不接入默认。Helix 默认继续 latexmk。','',
  '正文三处标记、长段内容、受控文献标题、引用集合与页数均检查；临时产物即使标记正确也不能称为收敛。文本提取可能漏字，不证明全部字形/像素或跨引擎排版等价。原有字体和缺失引用警告不在本轮修复范围内。','',
  '完整逐次路由、阶段耗时、初始与稳定检查、失败原因、资源、后台事件和版本指纹见 [JSON 数据](current-mode-benchmark-results.json)。旧 blocking 矩阵见 [7f1bdec 固定快照](mode-benchmark-7f1bdec-report.md)，更早的 [0958a81](mode-benchmark-0958a81-report.md) 仍保留。新旧交付语义不同，不能直接比较单列耗时。','',
  '```powershell',"just benchmark-current '.runtime/new-final-benchmark'","node scripts/summarize-mode-benchmark.cjs '.runtime/new-final-benchmark' 'docs/current-mode-benchmark-results.json'","node scripts/report-current-mode-benchmark.cjs 'docs/current-mode-benchmark-results.json' 'docs/current-mode-benchmark-report.md'",'```','',
  '运行要求干净且已提交的工作区，既有哈希样本位于 .runtime/m5/fixtures，输出使用新的短 .runtime 路径。论文、PDF 和逐项原始日志不提交。');
 const report=lines.join('\n')+'\n';if(output)fs.writeFileSync(output,report);else process.stdout.write(report);return report;
}
module.exports={report};
