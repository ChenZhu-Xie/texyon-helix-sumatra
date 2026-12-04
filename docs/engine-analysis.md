# TeXyoN v0.4.0：重排与内存分析

分析基于已有的两轮博士论文基准原始协议报告、250 ms 进程树资源采样，以及官方 `vscode-v0.4.0` 源码。没有修改或重编译引擎，没有新的 CPU 调用栈/堆分配采样。本报告将协议级定位与原生 profiling 区分开；不优化 PDF 导出。

可复算数据见 [engine-analysis-results.json](engine-analysis-results.json)。提取命令：`node scripts/analyze-engine-reports.cjs .runtime/compare-texyon-1796372361835`。脚本只提取数值指标，不提交论文内容、日志或页面载荷。

## 1. 中前段修改为什么慢

以下 compile 总耗时不含 PDF 导出，单位秒；同一基准稳定后 205 页，修改点在物理第 13、88、205 页。

| 修改点 | compile | 引擎 texMs | 页面分析 | shipouts | 重放命令计数 | replayRung |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 文首，第 1 轮 | 33.109 | 32.989 | 0.105 | 205 | 2,061,058,948 | 0 |
| 文首，第 2 轮 | 33.320 | 33.215 | 0.100 | 205 | 2,061,058,948 | 0 |
| 中间，第 1 轮 | 17.791 | 17.721 | 0.059 | 136 | 1,087,004,267 | 4 |
| 中间，第 2 轮 | 19.256 | 19.193 | 0.060 | 145 | 1,178,827,664 | 4 |
| 末尾，第 1 轮 | 0.227 | 0.215 | 0.008 | 3 | 40,782,624 | 40 |
| 末尾，第 2 轮 | 0.352 | 0.341 | 0.007 | 5 | 41,282,849 | 43 |

中间修改约 99.6% 的 compile 时间在引擎调用中。每轮 pagesRendered=0；raster=true 在此会话表示按需绘制，viewport=null 没有请求页面像素。因此本次中间修改不是栅格渲染耗时。仍会进行页面分析/指纹计算：pagesFingerprinted=205，但只耗约 60 ms，优先优化它收益有限。

源码中 `texMs` 是 `self.engine.compile(...)` 整体耗时，包括选择 checkpoint、恢复状态、执行文档、checkpoint 维护及结果整理，并非纯 TeX 主循环时间。见 [processor.rs](https://github.com/texyon-org/texyon/blob/vscode-v0.4.0/crates/live_preview/src/processor.rs#L352)。不能据这些指标断言恢复或 journal 开销各占多少。

恢复逻辑从后往前找最新的可恢复且输入约束仍有效的 fence；其有效性依据已经读过的源文件前缀、读到 EOF 等状态，而不是简单按修改所在 PDF 页选 checkpoint。见 [checkpoint.rs](https://github.com/texyon-org/texyon/blob/vscode-v0.4.0/crates/engine_xetex/src/preview/checkpoint.rs#L281)、[replay/fence.rs](https://github.com/texyon-org/texyon/blob/vscode-v0.4.0/crates/engine_xetex/src/preview/replay/fence.rs#L116)。

本次中间编辑选择 rung 4，末尾编辑选择 rung 40/43。rung 是保留梯子的索引，不是页码，且梯子会淘汰节点，不能直接比较它们的绝对源位置。中间编辑仍执行约完整重排一半的命令并 shipout 136–145 页，这足以解释大部分位置差异，但无法仅凭输出确定更靠近编辑点的 fence 是未创建、被淘汰，还是因读入约束而失效。

恢复后调用 run_document；本次 viewport=null，不使用视口暂停。见 [preview/session.rs](https://github.com/texyon-org/texyon/blob/vscode-v0.4.0/crates/engine_xetex/src/preview/session.rs#L465)。前缀复用不等于任意局部修改只排一页，也不能把协议的 changed 页面列表当成实际执行范围。

checkpoint 淘汰有软目标、硬限制、近期节点/保护节点策略，并按执行时钟间距和年龄选点，见 [checkpoint.rs](https://github.com/texyon-org/texyon/blob/vscode-v0.4.0/crates/engine_xetex/src/preview/checkpoint.rs#L421)。这使“加大 checkpoint 预算能否保留更近起点”成为合理实验，但尚无对照证据支持直接增大。6 GiB Job 上限与 256 MiB checkpoint 预算是两个独立参数。

下一步最有价值的插桩：分别统计 fence 检索、rewind/restore、run_document、checkpoint capture/合并/淘汰耗时；每个 fence 记录执行时钟、已输出页数、输入水位、失效原因。现有 replayCommands 是扫描器 logical_clock 差值，不是 CPU 指令数，不能按它推算每条宏或机器指令成本。随后再用带符号 CPU 采样判断宏展开、journal 写屏障、断行、字体 shaping 等各自占比。

## 2. 数 GiB 内存是什么

| 已测指标 | 数值 | 能说明什么 |
| --- | ---: | --- |
| 首次 compile 峰值私有内存 | 3023.27 MiB | 在首次 PDF export 前已经很大 |
| 首次 export 峰值私有内存 | 3352.46 MiB | 导出增加压力，但不是全部来源 |
| checkpoint 梯子记账 | 约 253 MiB | 远小于进程树总内存 |
| 后续 compile 峰值私有内存 | 约 3.3–3.5 GiB | 常驻状态/保留容量值得检查 |
| 整轮峰值提交内存 | 3663.2 MiB | 包含 Node 和原生引擎，不是单一缓存 |

checkpointBytes 来自 `CheckpointLadder::accounted_bytes()`，计入 bundle、fence、undo delta、容器 allowance，并对共享 hyphen table 去重，见 [checkpoint.rs](https://github.com/texyon-org/texyon/blob/vscode-v0.4.0/crates/engine_xetex/src/preview/checkpoint.rs#L491)。这是明确范围的内部估算，不是 allocator/OS 统计；不能用总内存减去它后，直接把差值归类为图片或字体。也不能把削减 checkpoint 预算理解为等比例减少总内存。

源码中确有以下存储，需要分开测量，目前没有各自的字节数：

- 当前 EngineState：mem/token、eqtb、输入、字符串、字体、hyphenation、shipout、SyncTeX 等，见 [state.rs](https://github.com/texyon-org/texyon/blob/vscode-v0.4.0/crates/engine_xetex/src/state.rs#L21)。
- 活跃 journal 与基础数组容量。JournaledVec 的恢复使用 resize，缩短 length 不等于释放 capacity；“保留高水位容量”是机制上的可能性，不是已经证实的主要来源，见 [journal.rs](https://github.com/texyon-org/texyon/blob/vscode-v0.4.0/crates/engine_xetex/src/preview/journal.rs#L411)。
- 引擎内存 I/O、源文件快照、XDV、页面分析结果与同步索引。
- 字体/图片资源缓存及 native 库分配。资源 provider 使用缓存，见 [resources.rs](https://github.com/texyon-org/texyon/blob/vscode-v0.4.0/crates/live_preview/src/resources.rs#L171)。
- MuPDF 后端使用 FZ_STORE_UNLIMITED，见 [shim.c](https://github.com/texyon-org/texyon/blob/vscode-v0.4.0/crates/preview_render/src/backend_mupdf/shim.c#L71)。但本次没有栅格绘制页，因此不能仅凭无限 store 设置认定其为主因，更不能推断改成固定 store 上限就能解决数 GiB 占用。
- Node 的协议缓冲、PDF 字节以及原生 allocator 保留空间。进程树采样没有做 allocator 或调用栈归属分析。

supportBytes=0 只是协议报告中相应 support 输入的计数，不代表没有字体/宏包/图片内存。工作集也不等于私有提交。不同阶段的峰值并非同一瞬间，不能相减得到精确的组件占用，更不能据几轮增长宣称泄漏。

下一步内存插桩应在 open、首次 compile 后（尚未 export）、fullPass 后、中间编辑后、末尾编辑后、export 后、close 后记录：每个 PID 的 private/working set；基础数组 len/capacity；活跃 journal 与已封存 delta；源文件/XDV/辅助文件字节；页面索引与资源缓存；MuPDF store 和 native 字体对象。在此基础上用堆分配采样确认“仍存活对象”和“allocator 未归还页面”。单纯关闭进程会释放全部内存，不能区分这些来源。

## 判断

已经定位到应该深入的层：重排成本在 engine.compile 内，而非页面分析和栅格绘制；大部分内存压力在第一次 PDF 导出前已经存在。下一步应做一个仅增加诊断的 v0.4.0 构建，先补上述计时与容量计数，再决定优化 checkpoint 布局、journal、当前状态或资源缓存。当前证据不足以给出字体/图片内存占比，也不足以承诺具体加速倍数。本轮未改调度器或 TeXyoN 行为。
