# 智能构建适配器（实验入口）

`scripts/smart-build.cjs` 提供可复用的 `SmartBuild` 类与单次命令行入口；`scripts/smart-watch.cjs` 提供监听磁盘保存的常驻入口。未修改 TeXyoN，未增加编辑器未保存 buffer 同步或 Sumatra 自动启动。

## 调度规则

| 情况 | 行为 |
| --- | --- |
| 输入与已发布 PDF 的 SHA-256 均未变化 | 跳过构建，跨进程保留缓存 |
| 无参考文献，preview | 常驻 TeXyoN 增量 compile → export，另存 `.preview.pdf` |
| 默认 auto，final | latexmk → XeLaTeX，执行所需的辅助工具和多轮构建 |
| 显式 route=texyon，无参考文献，final | compile → fullPass，直到 rerun=false，再 export |
| 含参考文献，final | 隔离工作目录中运行 latexmk.exe，由其调度 XeLaTeX、Biber/BibTeX、PDF 导出 |
| 含参考文献，preview，仅正文变化 | 复用已生成 bbl 和常驻 TeXyoN，直接增量预览 |
| 含参考文献，preview，文献或常见引用命令变化 | 先完成上述 final，再把生成的 bbl 装入新的 TeXyoN 会话 |
| route=latexmk，任何模式 | 只走 latexmk / 配置的引擎，不启动 TeXyoN |
| engine=pdflatex 或 lualatex，任何模式 | latexmk -pdf 或 -lualatex；共享缓存、请求合并和过期结果保护 |
| 图片/PDF 资产变动，preview | 刷新预览、保守重启 TeXyoN，但不单独触发文献完整构建 |
| 非 TeX 文件改变或源文件删除 | 重启 TeXyoN 会话，避免缓存旧资产 |
| 错误、输入在构建中变化、原生路径 5 轮仍不收敛 | 拒绝发布，保留原 PDF |

参考官方包 `vscode-v0.4.0/extension/extension.js` 的 `MAX_EXPORT_PASSES = 5` 与 `fullPass/rerun` 循环。增量 compile 不等同于重新读入辅助文件；final 必须执行 fullPass。与上游达到轮数上限后继续导出不同，本适配器在仍有 rerun 时拒绝发布。

该版本常驻协议没有导出内存中 `.bcf/.aux` 的接口，不能凭已有 bbl 声称支持完整 Biber 调度。因此完整文献路径使用 latexmk，不是 TeXyoN 原生文献支持。现在将优化放在调度层：正文编辑复用上次文献结果，跳过完整构建，保留常驻增量能力。TeXyoN 不调用本机 xelatex.exe，两条链路的排版结果不能假设完全相同。

`engine` 可设为 `xelatex`（默认）、`pdflatex` 或 `lualatex`，并非自动读取编辑器的 magic comment。`route` 可设为 `auto`（默认）、`latexmk`（严格使用配置引擎、低常驻内存）或 `texyon`（仅允许 engine=xelatex；无文献 final 也尝试原生收敛，文献仍由 latexmk 处理）。非 XeLaTeX 项目的预览请求使用正式 latexmk 链路，不获得 TeXyoN checkpoint 增量排版收益，但仍共享无变化跳过、请求合并、异步执行、失败和过期结果保护。小样本已验证 pdfLaTeX/LuaLaTeX 实际被调用，不能据此推断特定项目的加速比。默认 auto 不按未经测量的机器资源阈值自动猜测。

文献变化提示包括非 tex 输入（排除 PDF/PNG/JPEG/GIF/BMP/TIFF/EPS/SVG 渲染资产）、同样排除渲染资产的已跟踪外部依赖，以及 tex 中名称含 cite/bibliography/bibresource 的命令及其参数。`.bib`、宏包、类文件、未知文件类型仍保守触发；渲染资产仍进入完整输入哈希，变化会令正式构建缓存失效并刷新预览。此规则假设这些扩展名用于图件，不支持把图像扩展名文件当作宏代码或文献数据库。它是调度提示而非 TeX 解析器；自定义宏、条件引用、跨行复杂参数可能漏检。因此所有 TeXyoN preview 都报告 `referenceStatus: preview-not-validated`，输入与正式 PDF 不一致时返回 `requiresFinal: true`。正式 final 执行完整调度（或命中已验证缓存）。文献重建前会关闭常驻引擎，避免两条重型链路同时占用内存。

调度回归新增检查：含文献正文修改后引擎对象不变、不产生新的 latexmk 日志，PDF 中正文更新；文献标题修改后重建并检查预览新标题；纯 latexmk 模式不创建 TeXyoN 引擎。生成的 bbl 也使用哈希校验，避免复用被失败构建改写的文献结果。本次调度优化没有重复整篇论文性能基准，下方论文耗时是此前完整构建测试，不代表新预览耗时。

latexmk 成功退出是其依赖收敛判断；论文可能仍有标签变化、缺少引用等警告，返回 `warnings: true`，详细信息留在工作目录日志中。不会把此状态称为引用全部正确；仍请求 Biber 则拒绝发布。

## 使用

本机 dotfiles 的共享开关：`D:/C2D/dotfiles/helix/latex/mode.json`，默认 `hybrid`，也可设 `latexmk` 或 `texyon`。手动入口是同目录 `build.cjs`，接收项目 JSON 及 preview/final/watch；也可在项目 JSON 增加 `modeFile` 指向该文件。手动 watch 切换后需重启。

Helix 保存入口已切换为 dotfiles 的 `latex/save.cjs`，通过 named pipe 调用本仓库 `helix-build-service.cjs`，每次请求读取 mode.json，模式变化时关闭旧引擎。服务由原生保护器启动，6 GiB 上限，最长一小时。latexmk 模式在原项目目录构建；hybrid/texyon 保存请求使用隔离预览。显式跳转时 hybrid/latexmk 生成原路径 PDF 和 SyncTeX，再调用原 helix-viewer.mjs，保留 typst-zed-sumatra 的 ViewerBridge.exe 和 profile；纯 texyon 只通过 bridge 打开预览，不伪造按行跳转。普通保存不自动打开阅读器。详见 dotfiles 的 latex/README.md。

验证：mode-regression 完整回归通过；save-service-test 验证三模式切换、同服务无变化跳过、hybrid 跳转构建的 SyncTeX 文件，退出码 0。实际 dotfiles 保存客户端已运行并验证默认 hybrid 和缓存跳过；Helix TOML 解析通过，APPDATA 配置链接指向该仓库。未做 Helix/Sumatra GUI 跳转测试。

共享开关的 texyon 是严格纯引擎模式：禁止文献回退；含文献 final 拒绝执行，preview 必须提供主文件同名 bbl 且引用未验证。旧的 route=texyon 保留其原有文献回退行为，避免悄悄改变现有项目；使用 modeFile 才启用上述三选一语义。

先按 README 准备固定版本与原生内存保护器。配置 JSON 示例（所有路径使用绝对路径；输出必须在源目录外）：

```json
{
  "root": "D:/test/staged-thesis",
  "primary": "njuthesis-sample.tex",
  "output": "D:/test/output/thesis.pdf",
  "route": "auto",
  "engine": "xelatex",
  "extraDependencies": []
}
```

cmd 示例，使用实际 node.exe 路径可以再省去 PATH 查找：

```bat
set FONTCONFIG_FILE=E:\Runtime\texlive\2024\texmf-var\fonts\conf\fonts.conf
.runtime\bounded-runner.exe 6144 1200 .runtime\smart-run-001 node.exe scripts\smart-build.cjs D:\test\build.local.json final
```

模式可换为 `preview`。CLI 每次结束都会关闭引擎；需要常驻增量时在同一个受保护 Node 进程中创建 `new SmartBuild(config)`，反复 `await builder.build('preview')`，结束时 `await builder.close()`。同一实例的任务串行排队，输出目录文件锁拒绝同时构建。进程被强制终止可能留下 `build.lock`，确认原进程已退出后才可移除该锁。

也可以用常驻监听入口（cmd，保护器此例最多运行一小时）：

```bat
.runtime\bounded-runner.exe 6144 3600 .runtime\watch-run-001 node.exe scripts\smart-watch.cjs D:\test\build.local.json
```

启动后自动请求预览；项目目录保存会触发后续预览。可在配置中增加 `"watch": {"debounceMs": 300, "idleMs": 300000}`，单位毫秒，idleMs=0 禁用空闲释放。只保留一个运行任务和一个待执行请求；连续编辑合并，待执行的 final 不被 preview 覆盖。已开始的 final 不会因新编辑被取消；输入变化时拒绝发布旧结果，由后续请求处理最新输入。

按用户要求，保护器现在允许 6 GiB（6144 MiB）进程树提交内存，上述入口使用此上限；并非预分配 6 GiB。启动前要求至少 10 GiB 可用物理内存（6 GiB 预算 + 4 GiB 余量），运行期间系统余量阈值仍为 4 GiB。需重新编译 bounded-runner.exe 才能使用新上限，旧 PowerShell 入口的允许上限也同步更新；历史测试的 4 GiB 数据保持原样。

向输出旁 `.smart-build-<文件名>/request.json` 写入 `{"id":1,"mode":"final"}` 可请求正式构建，mode 也可为 preview 或 stop。每次使用不同 id；推荐先写临时文件再重命名为 request.json。stop 等当前任务结束后关闭服务。不通过 stdin 控制，因为保护器关闭了子进程 stdin。不要让多个监听实例管理同一个输出；也不要同时以 CLI 操作同一输出，正式请求通过 request.json 发送。

默认采用自适应空闲策略，每五秒检查：可用物理内存至少 8 GiB 时保留引擎最多 30 分钟；低于 8 GiB 时空闲 5 分钟释放；低于 5 GiB 时尝试立即释放未在编译且无待执行请求的引擎。这是可配置的启发式策略，未宣称阈值最优。显式 watch.idleMs 仍使用固定超时，0 禁用超时释放但保留内存压力释放。可配置 warmIdleMs、constrainedIdleMs、retainFreeMiB、releaseFreeMiB；省略 idleMs 或设为 null 才启用自适应策略。正在编译时由保护器的 4 GiB 系统余量和 Job 内存上限兜底。尚未实现运行中无损切换后端；需要稳定低内存时配置 route=latexmk。监听只覆盖源目录，项目外依赖变化需要显式请求构建；构建时仍校验已跟踪的外部依赖。监听错误写 stderr，不保证网络目录文件事件可靠。

TeXyoN 协议仍发送完整文件 revision 表，但仅变化的 tex 更新 revision、传输文本和写入工作副本；首次会话发送全部文本。输入快照仍按内容哈希读取项目，未引入仅凭时间戳判断内容的缓存。过期预览在 compile 后、export 后分别检查：前者跳过导出，后者丢弃导出结果；保留已接受的引擎快照以便处理最新输入。PDF export 实现未改动。

结果新增 timings（首次快照、同步、compile、export 或 latexmk 毫秒数）、syncedFiles 和 syncedBytes。timings 不覆盖所有阶段，不能简单相加替代 elapsedMs。latexmk 通过异步直接子进程运行，监听在完整构建期间仍能接收编辑事件。

快照优化：普通 TeXyoN 预览从四次完整源目录扫描减少为三次（构建开始、compile 后、export 后）。export 后的检查直接用于紧接着的同步发布，无异步间隔，不再重复扫描；latexmk 完成后用已经验证的项目字节计算新依赖缓存，避免再次读取整个项目。仍重新读取外部依赖；未引入跨构建的时间戳缓存。运行中的外部程序仍可能与文件检查发生竞争，文件系统快照并非事务。

本轮回归 `.runtime/route-assets-engines-final` 通过：50.45 秒，Job 峰值提交内存 425.66 MiB，上限 6144 MiB。样本实际引用新增 PDF 图件，预览刷新未新增 latexmk 调用，随后正式构建确实重新执行；三次源目录扫描有断言。pdfLaTeX/LuaLaTeX 分别验证实际编译规则、PDF 正文、无变化跳过和不启动 TeXyoN，并拒绝非 XeLaTeX 与 route=texyon 的不兼容组合。本轮未重测整篇论文耗时，不据此宣称长文加速比。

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
