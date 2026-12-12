# texyon-helix-sumatra

验证 TeXyoN 的常驻增量排版能否接入 Windows 本地 PDF 阅读器，后续再集成 Helix。

**当前是技术验证原型，不是日常编辑插件。** 已验证同一引擎进程增量排版 → 完整 PDF 导出 → 原子替换文件 → SumatraPDF 自动刷新。没有修改 TeXyoN，没有安装 VS Code，没有修改全局 Helix、texlab 或 Sumatra 设置。

2026-12-04 本机 80 页纯文字样本的完整链路约 0.50–0.69 秒（包含 GUI 轮询与截图验证开销），两轮共 12 次刷新均保持第 40 页。排版本身可以很快，但完整 PDF 导出和阅读器重载限制了端到端延迟。详见 [验证报告](docs/probe-report.md)。

## 复现

要求 Windows x64、PowerShell 7、Node.js 22+、`pdftotext` 在 PATH，以及 SumatraPDF。测试使用 SumatraPDF 3.6.1；`just` 可选。

```powershell
just setup
just probe
```

等价命令：

```powershell
pwsh -NoProfile -File scripts/setup.ps1
node scripts/probe.cjs
```

setup 下载官方 `vscode-v0.4.0` VSIX 到 `.tools`，校验固定 SHA-256，解压其中未修改的原生引擎、资源包和协议客户端。无需安装 VS Code，也不使用 Scoop 安装 TeXyoN。这是本项目的测试部署方式，并非上游推荐的独立安装接口。

probe 生成 3 页和 80 页样本，测试首页／中间／末尾修改，每种 3 次，并保存 JSON 指标、源文件、PDF 和日志到 `.runtime/probe-<时间戳>`。它逐份检查 PDF 中的新标记，并比较最终增量 PDF 与完整重排 PDF 的提取文本。

将输出目录代入下一步，传入 Sumatra 的**实际 exe**路径，而非包管理器 shim：

```powershell
# 单独测文件更新到阅读器刷新
just viewer '.runtime/probe-<时间戳>/80-pages' 'C:/path/to/SumatraPDF.exe'

# 同一常驻引擎连续修改第 40 页，测完整链路
just live '.runtime/probe-<时间戳>/80-pages' 'C:/path/to/SumatraPDF.exe'
```

也可以直接调用：

```powershell
pwsh -NoProfile -File scripts/viewer-probe.ps1 `
  -SampleDirectory '.runtime/probe-<时间戳>/80-pages' `
  -Sumatra 'C:/path/to/SumatraPDF.exe' -Live
```

GUI 测试会打开独立 profile 的 Sumatra 窗口，结束后只关闭测试窗口。运行期间不要移动、缩放、最小化或操作这个窗口；像素对比依赖稳定的窗口尺寸。截图仅取该测试窗口，输出留在 `.runtime`。如果失败，检查该次测试目录里的截图、日志和错误，不把失败结果当作通过。

## 真实论文兼容性入口

2026-12-04 的真实博士论文测试发现了外部图片路径问题；将图件复制到测试目录、改为相对路径后，已能导出整篇预览 PDF。字体和引用尚有警告，不能作为最终构建。详见 [论文测试报告](docs/thesis-probe-report.md)。

`just project 'path/to/main.tex'` 在 `.runtime/project-<时间戳>` 中复制现有 XeLaTeX `.fls` 记录的项目内输入，测试首次排版与导出。需要源文件旁有 `.fls`；不会修改原论文。首次失败后，仅补入本机 `kpsewhich` 找到的 njuthesis 类文件族再试一次，不覆盖引擎自带 LaTeX 核心。项目外的绝对资源路径仍依赖本机环境；这不是可移植打包器。

这是兼容性门槛检查，还不是任意论文的增量性能测试。`just project` 使用内存保护启动器；默认整个 Node/TeXyoN 进程树提交内存上限 3 GiB，系统可用物理内存低于 4 GiB 或运行超过 120 秒时终止测试。操作系统拒绝超额分配可能导致引擎退出；以非零退出码及日志记录，不当作通过。测试串行运行。

为排除旧辅助文件干扰，可用 `--clean-aux`，保留 `.bbl`，跳过 `.aux/.toc/.out/.lof/.lot/.thm`。本机论文的路径适配示例（PowerShell）：

```powershell
# 仅复制副本，不启动引擎；desktop-root 是论文使用的 Desktop 目录。
node scripts/project-probe.cjs 'path/to/njuthesis-sample.tex' --clean-aux --desktop-root 'D:/C2D/Desktop' --stage-only
# 将上一命令输出的 STAGED 路径传入。字体配置只在当前会话生效。
$env:FONTCONFIG_FILE = 'E:/Runtime/texlive/2024/texmf-var/fonts/conf/fonts.conf'
./scripts/bounded-probe.ps1 -Script scripts/thesis-slice-probe.cjs `
  -ScriptArguments @('.runtime/project-<时间戳>/project','whole') `
  -MemoryMiB 4096 -TimeoutSeconds 240
```

`--desktop-root` 仅针对本论文：复制 `.fls` 中该 Desktop 下 `article_fig` 的图件，并将副本的 `\getenv[\Desktop]{Desktop}` 改为本地相对目录；不会修改原论文。切片模式 `front`、`chapter0` 到 `chapter5` 用于缩小故障范围。`whole` 保留整篇正文，首次编译后在文档开头插入并修改可见标记，验证同一引擎的 PDF 导出与 checkpoint 复用；没有稳定引用或最终构建的一致性保证。

编译入口要求经内存保护启动器运行；最高允许 6 GiB，启动前还需额外 4 GiB 可用内存余量。`bounded-*/result.json` 保存上限回读、退出码和峰值提交内存，stdout/stderr 日志同目录保存。

GUI 测试 profile 显式设置 `ReuseInstance = false`，并检查新窗口属于启动所得 PID、PID 不在已有 Sumatra 进程中、命令行使用测试 profile。`-new-window` 本身只表示新窗口。进程隔离证据写入 `results.json` 的 `isolation` 字段。

离线重放其他 PDF 对时可传 `-Page 1 -ExpectedPages <页数>`，需要 `pdfinfo` 校验两份 PDF 的页数。`-PageLabel` 可指定与物理页序不同的工具栏标签（本次论文首页为空，使用 `-PageLabel ''`）；`-CaptureTop 180` 可排除临时缩放提示，默认只比较中间三分之一区域。`-FullWidthCapture` 仅用于必要时扩展截图区域，可能包含书签和提示。`-Live` 仍仅支持原 80 页样本。

## XeLaTeX / TeXyoN 对照与资源采样

早期 compile 阶段的增量结果与资源表见 [历史对照报告](docs/comparison-report.md)。它未采用当前逐次 fullPass 收敛的完整请求口径；日常编辑性能应优先参考下面的新矩阵，同时考虑常驻内存代价。

短篇 pdfLaTeX、短篇 XeLaTeX、整篇博论三模式对照见[最后一轮逐场景矩阵](docs/current-mode-benchmark-report.md)：固定 `24e8316`、生产默认 deferred 和官方引擎，8 个支持组合、265 次主请求完成，首次预览与稳定产物分别成表，后台收敛/取消及资源另列。hybrid 本轮全部交付原生产物，缓存更快，但未测得常驻预览收益；纯 TeXyoN 长篇文末首次约 5.8–6.0 秒，稳定约 45–50 秒，Job 提交峰值约 3.67 GiB。博论 latexmk 两次因系统空闲内存余量不足中断，均保留原始记录，恢复后在新副本完整重跑，未拼接选样。跨日结果的封面日期差异明确保留：短篇 68 对原始文本和页数一致，博论 31 对只差两行日期、页数一致。默认仍为 latexmk；旧文献和纯模式跳转拒绝不算有效性能。旧 blocking 数据见 [7f1bdec 固定快照](docs/mode-benchmark-7f1bdec-report.md)，更早的 [0958a81](docs/mode-benchmark-0958a81-report.md) 仍保留。复现用 `just benchmark-current '.runtime/new-benchmark'`，要求干净的已提交工作区，Job 上限及系统余量各 4 GiB，论文与原始结果只写 `.runtime`。行为说明见[智能构建](docs/smart-build.md)。

`scripts/compare-probe.cjs` 对同一 staged 副本预置文首、中间、末尾三个等长标记。支持 `xelatex`（直接运行 xelatex.exe -no-pdf，再直接运行 xdvipdfmx.exe）、`texyon`（一次常驻进程）、`latexmk`（日常自动多轮构建）。每个模式在自己的目录中生成辅助文件，修改原论文前必须先制作副本。

新增原生内存保护器 `scripts/bounded-runner.cs`，编译后直接执行 `.exe`，不需要 PowerShell 监控进程。以下是 cmd 命令行示例；二进制和结果只存 `.runtime`：

```bat
"%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /target:exe /platform:x64 /r:System.Web.Extensions.dll /out:.runtime\bounded-runner.exe scripts\bounded-runner.cs
set FONTCONFIG_FILE=E:\Runtime\texlive\2024\texmf-var\fonts\conf\fonts.conf
.runtime\bounded-runner.exe 4096 1200 .runtime\native-texyon-compare node.exe scripts\compare-probe.cjs .runtime\project-<时间戳>\project texyon
```

一次仅运行一个测试。将模式和结果目录分别换为 `xelatex`、`latexmk` 即可对比；输出目录应使用新名字，避免覆盖旧数据。使用 latexmk 前还须把论文的 `referfence` 目录复制到 staged 项目，供 Biber 使用。脚本没有自动补齐所有任意项目依赖的能力。

原生保护器维持 4 GiB 系统物理内存余量，进程树提交内存上限最高 6 GiB；使用 Windows API 每 250 ms 记录累计 CPU 时间、进程私有内存、工作集和活动进程数。`resources.csv` 用于阶段分析，`result.json` 包含整体峰值和 CPU 总量。工作集相加可能重复计算共享页；提交内存与物理内存不能混为一谈。

`node scripts/summarize-comparison.cjs <原生保护器结果目录> ...` 输出带各阶段 CPU/内存指标的 JSON；CPU 秒用采样边界插值估算。平均核心数 = CPU 秒 / 墙钟秒，整机百分比还需除以逻辑处理器数。三秒等待区间用于观察常驻内存，未计入编辑耗时。

## 实现文件

新增[智能构建实验入口](docs/smart-build.md)：auto 首先交付 latexmk 完整结果，空闲时在预算内准备 TeXyoN，只有通过 `fullPass/rerun` 收敛检查的预览才会发布。文献更新直接返回原生结果；Helix 保存与跳转共享原生辅助状态和发布路径。支持磁盘保存监听、连续请求合并、仅同步变化文本和空闲释放引擎。纯 TeXyoN 的自备 bbl 仍不能证明文献源已更新。

本机 Helix 默认已切为 `latexmk`。可选 hybrid 现会复用映射后的 SyncTeX，未变化时避免重写文件，并依据实际准备/预览耗时、额外原生更新及驻留内存判断是否保留引擎。数据与策略边界见[发布缓存和收益策略](docs/hybrid-policy-report.md)。升级时先执行 `just build-runner` 更新本机资源查询入口。

2026-12-08 新增有成本上限的预热超时冷却/空闲重试、同步阶段内容读取复用、Helix 连续保存合并和原生回退减负，TeXyoN 引擎不变。实现、真实管道验证和 A/B 边界见[四项宿主优化](docs/hybrid-host-improvements.md)；`just test-host` 串行运行相关回归。预览仍需 fullPass 收敛，内存门槛不放宽。

2026-12-09 增加[过时预览提前退出与项目准备预算](docs/hybrid-stale-and-project-budget.md)：在每次引擎操作之间跳过旧请求的后续工作，最新普通预览可复用健康会话；跨配置保留的准备账本默认限制为每个 30 分钟窗口六次、30 秒，窗口结束后重新评估，不强行终止原生构建。

同日继续完成无效预热的扫描前判断、快照/哈希及 SyncTeX 转换的单任务后台线程处理，目的为减少新保存和取消被同步工作阻塞。冷启动及额外内存也计入验证，详见[宿主优化记录](docs/hybrid-host-improvements.md)。内容校验和最终发布仍受原有正确性保护。

后续增加流式验证、过时扫描的协作取消、扫描前预算预留及逐文件异步工作副本同步。独立进程测量显示验证内存下降；异步副本同步以少量额外阶段耗时换取更低阻塞，具体样本和限制见同一记录的最新章节。

继续完成缓存命中时的源码延迟加载，以及从扫描开始计算的预热全流程截止时间；缓存与等长编辑对照、扫描超时的内存/账本保护和完整回归见同一[宿主优化记录](docs/hybrid-host-improvements.md)。三模式矩阵仍明确标为改动前固定基线，不将针对性收益推广到所有编辑场景。

最新补充独占源码缓冲的直接转移、TeXyoN 工作副本异步同步，以及使用小缓冲/暂存文件的原生发布。最终仍逐字节复核输入和产物；内存下降与约 12–17 ms 的部分路径耗时增加均列入同一记录。官方引擎、协议和默认模式未改。

继续复用入口的产物摘要以减少发布准备的重复哈希，并用可回收的常驻采样进程在引擎操作边界检查内存。采样器改为直接查询 Windows 当前工作集后，四次检查累计约从 89 降到 1.3 ms，针对性短篇预览均值从 316 降到 243 ms；具体条件、采样器内存和保护限制见同一[优化记录](docs/hybrid-host-improvements.md)。需用 `just build-runner` 更新本机 runner，512 MiB 策略阈值和 Helix 默认 latexmk 保持不变。

继续完成少量历史配置的评估缓存、流式 SyncTeX 映射和预览缓存 PDF 的分块校验。针对性对照中，真实博论映射的 Job 提交峰值约从 260 降到 112 MiB，耗时约持平，但 CPU 时间增加约 19%；大 PDF 缓存验证也减少了整文件缓冲。配置失效规则、实际收益与限制见同一[优化记录](docs/hybrid-host-improvements.md)及[测量数据](docs/hybrid-history-stream-results.json)。

2026-12-10 起，普通 TeXyoN 预览默认先 compile/export 显示未收敛结果，空闲后补 fullPass 收敛并更新同一 PDF；新保存可取消后台任务。`convergence` 明确区分 pending/converged/failed，最终构建和 hybrid 跳转仍使用可靠原生产物，可设 `previewConvergence: "blocking"` 恢复旧行为。博论纯 TeXyoN 两次文末临时预览约 5.7 秒，后台仍需约 40 秒且 Job 提交峰值约 3.45 GiB，不能据此声称默认 hybrid 已适合长篇常驻；短篇多一次导出也增加稳定结果总成本。实现、对照与限制见[优化记录](docs/hybrid-host-improvements.md)、[适配器说明](docs/smart-build.md)。本次未改官方协议，Helix 默认仍为 latexmk。

最后一轮全量测评使用 schema 2：分别记录首份 PDF 与同一输入的稳定产物，保留所有旧场景，另加真实后台 fullPass 期间的连续保存；后台准备、收敛、取消、CPU 和内存单列。纯 TeXyoN 缺 bbl/跳转拒绝及旧文献不当作有效性能结果。复现仍用 `just benchmark-current`、summarize/report 脚本；旧 blocking 数据归档为 [7f1bdec 固定快照](docs/mode-benchmark-7f1bdec-report.md)，不会与新口径混算。

生产功能以 `f358a9b` 的行为冻结，之后以缺陷修复和回归维护为主。可靠辅助状态协议、引擎内存改造和新的调度功能均不继续接入默认；资源门槛及 Helix 默认 latexmk 保留。

配置 `engine` 可选 `xelatex`（默认）、`pdflatex`、`lualatex`。后两者走对应的 latexmk 模式，共享调度优化，不使用 TeXyoN。资产和文献变化保守使用原生构建，由 latexmk 判断需要重新运行的规则。

- `scripts/setup.ps1`：固定版本下载和校验。
- `scripts/probe.cjs`：引擎排版／PDF 导出测量。
- `scripts/live-probe.cjs`：GUI 测试使用的常驻引擎 JSON-lines 驱动。
- `scripts/viewer-probe.ps1`：原子替换、GUI 像素确认与当前页检查。
- `docs/`：实际测试数据和结论。
- `src/`、`examples/`、`test/`、`windows/`：后续功能开发预留。

当前脚本固定使用 80 页生成样本进行 GUI 测试，不接收任意论文项目，没有文件监听、编辑器 buffer 同步或双向跳转适配。直接导出当前排版不自动稳定交叉引用；不能当作最终出版构建。

Helix 已接入串行构建与共享发布状态。2026-12-07 补查了后台准备的路由和内存入口，并在隔离源码副本上验证辅助状态查询协议；见[本地协议实验](docs/aux-state-experiment.md)。实验不替换日常引擎，Helix 默认继续使用 latexmk。

机器配置使用 `*.local.json` 等忽略文件。`.tools/`、`.runtime/`、生成 PDF 和同步文件不提交；源码、依赖锁文件与共享配置可提交。

## 上游与许可

- [TeXyoN](https://github.com/texyon-org/texyon)，[固定测试版本](https://github.com/texyon-org/texyon/releases/tag/vscode-v0.4.0)。
- [预览协议](https://github.com/texyon-org/texyon/blob/vscode-v0.4.0/crates/preview_protocol/src/session.rs)，[当前 PDF 导出实现](https://github.com/texyon-org/texyon/blob/vscode-v0.4.0/crates/live_preview/src/session.rs)。
- 同级 `typst-zed-sumatra` 是后续同步映射适配的参考，本次没有复用其源码。

本仓库不提交上游二进制或协议客户端源码。测试在运行时加载官方包内的 `engine.js`；该客户端为 MIT，上游打包的原生引擎包含 MuPDF/dvipdfmx，按 AGPL v3 或更高版本分发。下载目录保留原始许可证和第三方声明。
