# 智能构建适配器（实验入口）

`scripts/smart-build.cjs` 提供可复用的 `SmartBuild` 类与单次命令行入口；`scripts/smart-watch.cjs` 提供监听磁盘保存的常驻入口。未修改 TeXyoN，未增加编辑器未保存 buffer 同步或 Sumatra 自动启动。

## 调度规则

| 情况 | 行为 |
| --- | --- |
| 输入与已发布 PDF 的 SHA-256 均未变化 | 跳过构建，跨进程保留缓存 |
| auto，首次 preview 或引擎尚未准备好 | 返回原生完整构建结果，不在响应前再跑 TeXyoN |
| 默认 auto，final | latexmk → XeLaTeX，执行所需的辅助工具和多轮构建 |
| 显式 route=texyon，无参考文献，final | compile → fullPass，直到 rerun=false，再 export |
| 含参考文献，final | 隔离工作目录中运行 latexmk.exe，由其调度 XeLaTeX、Biber/BibTeX、PDF 导出 |
| auto，preview，引擎已准备好且仅正文变化 | compile → export，先发布未收敛预览；空闲后 fullPass 收敛并更新同一 PDF |
| 含参考文献，preview，文献或常见引用命令变化 | 完成 final 后直接返回其 PDF/SyncTeX，当前响应不再生成第二份预览 |
| route=latexmk，任何模式 | 只走 latexmk / 配置的引擎，不启动 TeXyoN |
| engine=pdflatex 或 lualatex，任何模式 | latexmk -pdf 或 -lualatex；共享缓存、请求合并和过期结果保护 |
| 图片/PDF 资产变动，preview | 原生完整构建；latexmk 自行决定是否需要重新处理文献 |
| 非 TeX 文件改变或源文件删除 | 重启 TeXyoN 会话，避免缓存旧资产 |
| 前台编译错误或输入在构建中变化 | 拒绝该次发布，保留已显示 PDF |
| 后台收敛错误、超预算或五轮仍未稳定 | 保留临时预览并返回失败状态，关闭引擎；hybrid 下次保存原生回退，显式 final/跳转仍走可靠构建 |

默认 `previewConvergence: "deferred"`，成功且完整的 compile 后先 export 并显示 PDF，此时可能存在旧页码、旧目录或尚未稳定的引用。返回 `convergence: "pending"`、`requiresConvergence: true`，普通引用状态为 `referenceStatus: "provisional"`，不能当作 final。缓存命中保留这一状态，不会把“文件没变化”升级为“已收敛”。`sourceKey` 对应本次输入内容与上下文；内容哈希和过时版本检查仍保留。设置 `previewConvergence: "blocking"` 可恢复每次发布前等待收敛的行为。

服务/watch 空闲后补做 fullPass，最多五轮，直到 rerun=false，再导出并替换同一预览路径，返回 `status: "converged"`、`convergence: "converged"`。后台操作前后检查输入；异步等待后重新按内容验证，旧版本不能覆盖新版本。新保存、final、跳转或停止先取消后台操作；优先发送官方 cancel，原生操作一秒内不响应则终止该引擎。正常取消可继续复用会话；中断后续预览依然标为未收敛。后台失败返回 `convergence-failed`，保留临时 PDF 并暴露 `convergence: "failed"`，不无限重试。收敛只能说明 TeXyoN 自身辅助状态稳定，不代表文献来源已验证、两个引擎排版相同或所有字形正确。

默认 `previewConvergenceDelayMs: 1000`；`convergenceBudgetMs` 未设置时，hybrid 使用现有 previewBudgetMs（五秒），纯 TeXyoN 使用 180 秒。新配置不自动放宽内存或准备预算。后台超时并不让未收敛预览变成可靠产物；后续显式 final/跳转仍可交付原生结果。低层单次 CLI 的 preview 只发布临时结果然后关闭；手动嵌入方须调用 `await builder.converge()` 或使用 blocking，服务/watch 才自动安排后台任务。

保存服务先交付原生结果，空闲一秒后尝试准备 TeXyoN；deferred 下准备只完整 compile，不导出或替换 PDF，也不等待 fullPass。新请求会中断准备。`previewBudgetMs` 默认 5000，限制准备和一次前台预览的整段耗时。长篇首次 compile 仍超过五秒或内存超过默认 512 MiB 时，hybrid 仍原生回退；不能据纯 TeXyoN 的快速临时预览宣称默认 hybrid 已适合数 GiB 常驻。严格纯模式不受 hybrid 的收益与资源回退策略影响。

auto 还通过 `preview-policy.cjs` 依据实测决定是否准备和保留引擎。原生耗时用完整调用时间除以本次 XeLaTeX 轮数，取当前配置下已观察到的最小值，作为保守的单轮参考；这不是与每种编辑逐一配对的性能测量。deferred 准备使用 compile 耗时作为下界，blocking 使用 fullPass 均值。实际前台预览包含 compile、必要收敛、export、资源查询及检查；后台收敛全部墙钟（含取消/失败）另记入 `convergenceMs`、准备债务并扣减累计收益，不能因为前台更快就将后台工作当成免费。两个实际预览连续未达到默认 20% 且至少 100 ms 的节省要求则停用；准备成本按最多八次后续编辑回收评估。默认阈值为启发式，策略键升级使旧 blocking 评估不阻断 deferred，项目总预算仍保留。

同一份预览若随后又要求原生更新，其额外成本也计入；至少出现两次且达到预览次数的一半时，停用原因是 `preview-frequent-native-refresh`。准备两次被新请求取消则冷却五分钟，避免连续编辑期间反复启动。还未回收准备成本的引擎空闲一分钟就释放并冷却；已经回收成本的仍遵循原有自适应空闲/内存压力策略。

`bounded-runner.exe memory-stream` 通过一个可回收的采样进程读取当前工作集，包含采样器自身与 Node RSS，前台 compile 前后、export 后和后台 fullPass 后强制刷新；其他附带查询最多缓存十秒。512 MiB 以上则停止保留预览引擎；这不是整个进程树的硬内存上限，也可能重复统计共享页。未知内存值时先关闭引擎并冷却，不假定资源为零。继续由原有 Job 保护器限制整个进程树。升级源代码后先运行 `just build-runner` 更新本机二进制。

诊断保存在输出旁 `.smart-build-<文件名>/preview-profile.json`，包含原生参考、准备成本、实际预览耗时、节省估计、驻留内存和停用/冷却状态。它按环境、非 TeX 输入及主文件导言区内容隔离；正文变化不重置，相关配置/文献/宏包或导言区变化后重新评估。已有原生缓存但还没有性能样本时，不盲目准备，等待下一次实际原生构建。纯 TeXyoN 和显式纯路线不使用收益回退。

该版本常驻协议没有导出内存中 `.bcf/.aux` 的接口，也没有廉价的 compile 辅助文件变化检查。不能凭已有 bbl 声称支持完整 Biber 调度，不能仅凭页数稳定声称引用收敛。因此文献更新直接交付 latexmk 结果，TeXyoN 必须用完整重排证明自身辅助文件稳定。TeXyoN 不调用本机 xelatex.exe，两条链路的排版结果不能假设完全相同。

`engine` 可设为 `xelatex`（默认）、`pdflatex` 或 `lualatex`，并非自动读取编辑器的 magic comment。`route` 可设为 `auto`（默认）、`latexmk`（严格使用配置引擎、低常驻内存）或 `texyon`（仅允许 engine=xelatex；无文献 final 也尝试原生收敛，文献仍由 latexmk 处理）。非 XeLaTeX 项目的预览请求使用正式 latexmk 链路，不获得 TeXyoN checkpoint 增量排版收益，但仍共享无变化跳过、请求合并、异步执行、失败和过期结果保护。小样本已验证 pdfLaTeX/LuaLaTeX 实际被调用，不能据此推断特定项目的加速比。auto 的收益策略使用实际测量和可配置阈值；这些默认阈值仍是启发式，不是经过广泛项目验证的最优值。

文献变化提示包括非 tex 输入（排除 PDF/PNG/JPEG/GIF/BMP/TIFF/EPS/SVG 渲染资产）、同样排除渲染资产的已跟踪外部依赖，以及 tex 中名称含 cite/bibliography/bibresource 的命令及其参数。这是调度提示而非 TeX 解析器；自定义宏、条件引用、复杂参数可能漏检，正式构建始终交由原生工具处理。结果 `referenceStatus`：原生为 `native`，通过 TeXyoN 收敛检查为 `converged`；纯 TeXyoN 含文献仍为 `supplied-bibliography-not-validated`，不保证提供的 bbl 与文献源对应。TeXyoN 预览与原生完整结果对应不同输入时仍返回 `requiresFinal: true`。

阻塞收敛回归保留在 `smart-build-convergence-test.cjs`，使用显式 blocking；新默认路径由 `deferred-preview-test.cjs`、`deferred-service-test.cjs` 覆盖真实预览、延后收敛、后台取消、同时间戳变化、失败/超时/超内存、文献更新、跳转和恢复。`just test-host` 串行运行这两类路径。固定 `7f1bdec` 的三模式矩阵采用旧 blocking 口径，不能当作新默认 deferred 的即时预览耗时。

latexmk 成功退出是其依赖收敛判断；论文可能仍有标签变化、缺少引用等警告，返回 `warnings: true`，详细信息留在工作目录日志中。不会把此状态称为引用全部正确；仍请求 Biber 则拒绝发布。

## 使用

本机 dotfiles 的共享开关：`D:/C2D/dotfiles/helix/latex/mode.json`，默认已改为 `latexmk`，`hybrid` 和 `texyon` 可选。Helix 下一次保存读取新开关；手动入口是同目录 `build.cjs`，接收项目 JSON 及 preview/final/watch，也可在项目 JSON 增加 `modeFile` 指向开关。手动 watch 切换后需重启。

Helix 保存入口为 dotfiles 的 `latex/save.cjs`，通过 named pipe 调用本仓库 `helix-build-service.cjs`，每次请求读取 mode.json，模式变化时关闭旧引擎。纯 latexmk 模式保留原目录行为。**hybrid 保存与跳转共用同一个 SmartBuild、隔离目录中的 `final` 状态和已发布 PDF 路径**，不再在原项目目录另建第二套 aux/bbl。跳转返回当前原生结果；输入无变化则复用缓存。正文变化但文献和依赖未失效时，跳转保留可用的 TeXyoN 引擎。两条引擎链路仍有各自辅助状态，不能跨引擎直接混用 aux。

`synctex-map.cjs` 将原生 SyncTeX 中属于项目副本的 Input 路径映射回原源码，并按 UTF-8 字节数重算 `!` 锚点；与发布 PDF 使用相同文件名。TeXyoN 预览替换该 PDF 时移除旧 SyncTeX，不冒用其他排版的坐标。hybrid 显式跳转会恢复/构建匹配的原生 PDF 和 SyncTeX。保存客户端已有的 record/jump 接口无需更改，原 ViewerBridge/profile 保留。纯 TeXyoN 显式 jump 现在拒绝并提示切到 hybrid/latexmk；普通保存仍返回预览。尚未进行 Helix/Sumatra GUI 跳转验证；本机 synctex CLI 的中文路径正向查询有编码限制，不能由 ASCII/空格路径的 CLI 成功推断所有 GUI 路径成功。

映射后的 SyncTeX 现在按原生 SyncTeX 内容、根目录映射和输入文件清单缓存到 `mapped.synctex.gz`，关联元数据在 `mapped-synctex.json`；跨进程复用，缓存损坏则重建。原生缓存命中仍校验输入、原生 PDF/SyncTeX 和发布文件的内容哈希，但不重复解压映射，也不重写相同的发布 PDF/SyncTeX。原文内容相同但保存时间变新时，仅更新 PDF 时间戳，兼容阅读器跳转前的新鲜度检查。结果 `publication` 标明 mapping/pdf/synctex 是复用还是写入。针对性 A/B 和策略回归见[收益策略与发布缓存](hybrid-policy-report.md)。

验证入口：`smart-build-test.cjs` 检查构建和收敛，`helix-build-service-test.cjs` 检查真实 named pipe 服务的模式切换、统一 PDF、缓存跳转和后台准备，`smart-watch-test.cjs` 检查监听调度与空闲释放。GUI 仍未验证。下方保留的历史耗时及旧回归结果不代表本次策略。

共享开关的 texyon 是严格纯引擎模式：禁止文献回退；含文献 final 拒绝执行，preview 必须提供主文件同名 bbl 且引用未验证。旧的 route=texyon 保留其原有文献回退行为，避免悄悄改变现有项目；使用 modeFile 才启用上述三选一语义。

先按 README 准备固定版本与原生内存保护器。配置 JSON 示例（所有路径使用绝对路径；输出必须在源目录外）：

```json
{
  "root": "D:/test/staged-thesis",
  "primary": "njuthesis-sample.tex",
  "output": "D:/test/output/thesis.pdf",
  "route": "auto",
  "engine": "xelatex",
  "previewPolicy": {
    "minSavingRatio": 0.2,
    "minSavingMs": 100,
    "maxResidentMiB": 512,
    "paybackEdits": 8
  },
  "extraDependencies": []
}
```

cmd 示例，使用实际 node.exe 路径可以再省去 PATH 查找：

```bat
set FONTCONFIG_FILE=E:\Runtime\texlive\2024\texmf-var\fonts\conf\fonts.conf
.runtime\bounded-runner.exe 6144 1200 .runtime\smart-run-001 node.exe scripts\smart-build.cjs D:\test\build.local.json final
```

模式可换为 `preview`。CLI 每次结束都会关闭引擎；在同一受保护 Node 进程中复用 `new SmartBuild(config)` 时，可在原生结果交付后调用 `await builder.warmup()`，随后 `build('preview')` 先返回未收敛结果，空闲时 `await builder.converge()`。Helix 服务与 watch 自动管理准备和收敛；手工调用方可用 `cancelWarmup()`、`cancelConvergence()` 中断后台工作。结束时 `await builder.close()`。任务串行排队，输出目录文件锁拒绝同时构建。强制终止可能留下 `build.lock`，确认原进程已退出后才可移除。

也可以用常驻监听入口（cmd，保护器此例最多运行一小时）：

```bat
.runtime\bounded-runner.exe 6144 3600 .runtime\watch-run-001 node.exe scripts\smart-watch.cjs D:\test\build.local.json
```

启动后自动请求预览；项目目录保存会触发后续预览。可在配置中增加 `"watch": {"debounceMs": 300, "idleMs": 300000}`，单位毫秒，idleMs=0 禁用空闲释放。只保留一个运行任务和一个待执行请求；连续编辑合并，待执行的 final 不被 preview 覆盖。已开始的 final 不会因新编辑被取消；输入变化时拒绝发布旧结果，由后续请求处理最新输入。

按用户要求，保护器现在允许 6 GiB（6144 MiB）进程树提交内存，上述入口使用此上限；并非预分配 6 GiB。启动前要求至少 10 GiB 可用物理内存（6 GiB 预算 + 4 GiB 余量），运行期间系统余量阈值仍为 4 GiB。需重新编译 bounded-runner.exe 才能使用新上限，旧 PowerShell 入口的允许上限也同步更新；历史测试的 4 GiB 数据保持原样。

向输出旁 `.smart-build-<文件名>/request.json` 写入 `{"id":1,"mode":"final"}` 可请求正式构建，mode 也可为 preview 或 stop。每次使用不同 id；推荐先写临时文件再重命名为 request.json。stop 等当前任务结束后关闭服务。不通过 stdin 控制，因为保护器关闭了子进程 stdin。不要让多个监听实例管理同一个输出；也不要同时以 CLI 操作同一输出，正式请求通过 request.json 发送。

默认采用自适应空闲策略，每五秒检查：可用物理内存至少 8 GiB 时保留引擎最多 30 分钟；低于 8 GiB 时空闲 5 分钟释放；低于 5 GiB 时尝试立即释放未在编译且无待执行请求的引擎。这是可配置的启发式策略，未宣称阈值最优。显式 watch.idleMs 仍使用固定超时，0 禁用超时释放但保留内存压力释放。可配置 warmIdleMs、constrainedIdleMs、retainFreeMiB、releaseFreeMiB；省略 idleMs 或设为 null 才启用自适应策略。正在编译时由保护器的 4 GiB 系统余量和 Job 内存上限兜底。尚未实现运行中无损切换后端；需要稳定低内存时配置 route=latexmk。监听只覆盖源目录，项目外依赖变化需要显式请求构建；构建时仍校验已跟踪的外部依赖。监听错误写 stderr，不保证网络目录文件事件可靠。

TeXyoN 协议仍发送完整文件 revision 表，但仅变化的 tex 更新 revision、传输文本和写入工作副本；首次会话发送全部文本。输入快照仍按内容哈希读取项目，未引入仅凭时间戳判断内容的缓存。过期预览在 compile 后、export 后分别检查：前者跳过导出，后者丢弃导出结果；保留已接受的引擎快照以便处理最新输入。PDF export 实现未改动。

timings 包含首次快照、同步、compile、settle（fullPass 循环）、export 或 latexmk 毫秒数，另有 syncedFiles 和 syncedBytes。timings 不覆盖所有阶段，不能简单相加替代 elapsedMs。latexmk 通过异步直接子进程运行，监听在完整构建期间仍能接收编辑事件。

TeXyoN 预览在构建开始、compile 后、收敛后和 export 后检查快照；准备过程不导出，省去最后一次。export 后检查直接用于同步发布，无异步间隔；原生结果用已检查的项目字节计算依赖缓存。仍读取外部依赖，不引入仅凭时间戳的缓存；文件系统快照并非事务。

历史回归 `.runtime/route-assets-engines-final`（旧预览策略）：50.45 秒、峰值提交 425.66 MiB，当时图件变更直接刷新 TeXyoN、只扫描三次。当前图件变化保守使用原生构建，不能继续用这条旧回归声称不增加 latexmk 调用。pdfLaTeX/LuaLaTeX 路由及不兼容组合检查保留在现行测试中。

## 调度优化验证（2026-12-04）

真实引擎回归验证：多文件项目只发送变化文件，稳定文件 revision 保持不变；compile 期间修改源文件会得到 superseded 且不执行 export，随后增量编译的 PDF 包含最新内容。监听测试覆盖连续请求合并、final 优先、磁盘保存自动刷新、同一引擎复用、空闲释放、请求文件触发正式构建。

论文副本实测（`.runtime/optimize-thesis-preview`）：

| 阶段 | 同步文件数 | 同步文本字节 | compile | export | 总耗时 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 首次预览 | 7 | 1,386,929 | 43.555 s | 6.220 s | 50.145 s |
| 末尾正文修改 | 1 | 28,069 | 0.194 s | 5.587 s | 6.089 s |

末尾修改复用同一引擎和排版前缀；同步文本量相对于再次发送全部文本减少约 98%。PDF 文本检查确认新标记存在、旧标记消失。整次探测峰值提交内存 3466.05 MiB，采样峰值工作集 3446.47 MiB。源文件在测试后恢复。该副本新增过文献测试条目，预览为 191 页；未声称与其他基准逐页等价或引用已经收敛。

这证明减少了同步与重复工作，不证明单次完整 PDF 刷新显著提速；导出仍占主要耗时，遵照当前范围没有优化导出。输入快照本次约 62–70 ms，仍完整读入并哈希，不用不可靠的时间戳捷径。真实论文探测后只追加了不保留上一轮源文件 Buffer、超时清理及 CLI 入口识别修正，最终小样本回归负责覆盖这些代码路径的常规运行；未重复整篇性能基准。

最终回归 `.runtime/optimize-regression-final` 通过（42.33 秒）；真实 CLI 启动、生成预览和 request.json 停止在 `.runtime/optimize-watch-cli` 通过。6 GiB 保护器重新编译后，`.runtime/optimize-watch-6g` 监听回归通过（6.30 秒），Job 上限回读验证为 6144 MiB、系统余量 4096 MiB；这是配置与运行验证，未刻意分配 6 GiB 内存。超时 taskkill 分支未单独注入故障测试。

链路为保护器 exe → Node → 原生 TeXyoN，或 Node → latexmk.exe → TeX 工具；适配器不启动 cmd/PowerShell，不使用轮询监控脚本。latexmk 内部如何启动工具由其自己决定。

## 输入与缓存边界

源目录应为完整的 staged 副本，使用相对资源路径。适配器复制目录，拒绝符号链接，忽略隐藏项、node_modules、tmp、build 与生成的辅助文件。已有 bbl 可提供初始输入，但文献工作区中的后续 bbl 由文献工具管理。原论文不被写入。

缓存涵盖项目文件、latexmk 的 fls 外部输入、bcf 外部文献源、显式 extraDependencies、相关环境变量及 UTC 日期。它不是任意 TeX 程序的完整依赖分析器：原生路径不能枚举所有外部字体/宏包；TeX 发行版或工具升级后应换新的输出状态目录。工具、字体和宏包内容变化不保证自动失效；外部依赖应显式列入 extraDependencies。绝对路径、动态生成依赖和自定义构建规则须单独验证。

工作目录与日志位于输出旁 `.smart-build-<文件名>`，常驻会话目录保留供诊断，不自动删除。preview 与正式 PDF 分开发布；此入口尚不发布 SyncTeX。

## 验证

`scripts/smart-build-test.cjs` 覆盖从零文献、无变化跳过、正文变化跳过 Biber、文献标题更新、新引用、重启缓存、失败保留旧 PDF；同时测试真实 TeXyoN 的 final/preview，以及注入持续 rerun 时第 5 轮拒绝发布和文件锁拒绝并发。

`scripts/smart-thesis-test.cjs <staged-project>` 只修改新副本，移除初始 bbl 后完整构建，再更新文献标题并新增引用；使用 pdftotext 校验 PDF 中的实际条目，不以退出码代替内容检查。测试统一通过 bounded-runner.exe 串行运行，进程树提交内存上限 4 GiB，并保留 4 GiB 系统可用内存余量。

2026-12-04 整篇博士论文测试通过，结果保存在本机 `.runtime/smart-thesis-1796375114915`，资源日志在 `.runtime/smart-final-thesis`：

| 操作 | 耗时（秒） | XeLaTeX 次数 | Biber 次数 | PDF 导出次数 |
| --- | ---: | ---: | ---: | ---: |
| 从零，无初始 bbl | 186.66 | 4 | 1 | 1 |
| 无变化 | 跳过 | 0 | 0 | 0 |
| 修改文献标题、数据库加入尚未引用的条目 | 87.66 | 2 | 1 | 1 |
| 正文新增该条目的引用 | 148.28 | 4 | 1 | 1 |

全程墙钟 427.84 秒、CPU 420.16 秒、采样峰值工作集 527.11 MiB、Job 峰值提交内存 571.77 MiB。此表测的是适配器的 latexmk 文献回退路径，不是 TeXyoN 性能；测试输入增加了文献条目，不能直接与先前预览基准计算加速比。正文仅改文字跳过 Biber 由小样本单独验证。

新增条目的首次出现、标题替换后旧标题消失、新增引用后新条目出现均经 PDF 文本断言通过。原论文仍缺 `OriginDependenceMaterial`、`berryChapterConicalDiffraction2007`，并有持续标签警告，所以结果均报告 warnings；这不等于修复了原论文所有引用。

最终版本小样本回归也通过：`.runtime/smart-test-1796375565807`，保护器记录 `.runtime/smart-final-regression`；31.07 秒，峰值提交内存 423.65 MiB。包含文献 preview 读取新 bbl、真实原生 final/preview、5 次仍 rerun 的拒绝发布、失败保留 PDF、并发锁等断言。整篇论文测试在最后补充文件锁、工作区源文件清单及缓存上下文键之前运行；最后这些调度保护由本轮回归验证，未为纯调度调整重复整篇论文基准。

调度生命周期诊断：原生构建结果 timings.lifecycle 记录 started/reused、重启原因及变化文件，timings.engineStartMs 记录会话启动耗时（不含首次 compile）。释放事件记录 reason、空闲时长、可用内存和关闭耗时。watch 的 stdout 由保护器在进程退出后保存到 stdout.log，未新增遥测服务。.runtime/adaptive-idle-test 回归通过，模拟时钟验证高内存保留、低内存缩短、压力释放及待执行任务保护；真实引擎验证启动/复用和固定超时释放，未做长时间真实空闲性能基准。
