# 智能构建适配器（实验入口）

`scripts/smart-build.cjs` 增加可复用的 `SmartBuild` 类与单次命令行入口；未修改 TeXyoN，也尚未接入编辑器保存事件或 Sumatra 自动启动。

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
| route=latexmk，任何模式 | 只走 latexmk / XeLaTeX，不启动 TeXyoN |
| 非 TeX 文件改变或源文件删除 | 重启 TeXyoN 会话，避免缓存旧资产 |
| 错误、输入在构建中变化、原生路径 5 轮仍不收敛 | 拒绝发布，保留原 PDF |

参考官方包 `vscode-v0.4.0/extension/extension.js` 的 `MAX_EXPORT_PASSES = 5` 与 `fullPass/rerun` 循环。增量 compile 不等同于重新读入辅助文件；final 必须执行 fullPass。与上游达到轮数上限后继续导出不同，本适配器在仍有 rerun 时拒绝发布。

该版本常驻协议没有导出内存中 `.bcf/.aux` 的接口，不能凭已有 bbl 声称支持完整 Biber 调度。因此完整文献路径使用 latexmk，不是 TeXyoN 原生文献支持。现在将优化放在调度层：正文编辑复用上次文献结果，跳过完整构建，保留常驻增量能力。TeXyoN 不调用本机 xelatex.exe，两条链路的排版结果不能假设完全相同。

`route` 可设为 `auto`（默认）、`latexmk`（严格 XeLaTeX、低常驻内存）或 `texyon`（无文献 final 也尝试原生收敛，文献仍由 latexmk 处理）。默认 auto 根据请求模式、文献变化和缓存状态分流，不按未经测量的机器资源阈值自动猜测。低内存时应选 latexmk；原生保护器仍负责内存硬限制。

文献变化提示包括非 tex 输入、已跟踪外部依赖，以及 tex 中名称含 cite/bibliography/bibresource 的命令及其参数。它是保守调度提示而非 TeX 解析器；自定义宏、条件引用、跨行复杂参数可能漏检，也可能误触发完整构建。因此所有 TeXyoN preview 都报告 `referenceStatus: preview-not-validated`，输入与正式 PDF 不一致时返回 `requiresFinal: true`，绝不把快速预览提升为正式构建。正式 final 无条件采用完整调度（或命中已验证缓存）。文献重建前会关闭常驻引擎，避免两条重型链路同时占用内存。

调度回归新增检查：含文献正文修改后引擎对象不变、不产生新的 latexmk 日志，PDF 中正文更新；文献标题修改后重建并检查预览新标题；纯 latexmk 模式不创建 TeXyoN 引擎。生成的 bbl 也使用哈希校验，避免复用被失败构建改写的文献结果。本次调度优化没有重复整篇论文性能基准，下方论文耗时是此前完整构建测试，不代表新预览耗时。

latexmk 成功退出是其依赖收敛判断；论文可能仍有标签变化、缺少引用等警告，返回 `warnings: true`，详细信息留在工作目录日志中。不会把此状态称为引用全部正确；仍请求 Biber 则拒绝发布。

## 使用

先按 README 准备固定版本与原生内存保护器。配置 JSON 示例（所有路径使用绝对路径；输出必须在源目录外）：

```json
{
  "root": "D:/test/staged-thesis",
  "primary": "njuthesis-sample.tex",
  "output": "D:/test/output/thesis.pdf",
  "route": "auto",
  "extraDependencies": []
}
```

cmd 示例，使用实际 node.exe 路径可以再省去 PATH 查找：

```bat
set FONTCONFIG_FILE=E:\Runtime\texlive\2024\texmf-var\fonts\conf\fonts.conf
.runtime\bounded-runner.exe 4096 1200 .runtime\smart-run-001 node.exe scripts\smart-build.cjs D:\test\build.local.json final
```

模式可换为 `preview`。CLI 每次结束都会关闭引擎；需要常驻增量时在同一个受保护 Node 进程中创建 `new SmartBuild(config)`，反复 `await builder.build('preview')`，结束时 `await builder.close()`。同一实例的任务串行排队，输出目录文件锁拒绝同时构建。进程被强制终止可能留下 `build.lock`，确认原进程已退出后才可移除该锁。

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
