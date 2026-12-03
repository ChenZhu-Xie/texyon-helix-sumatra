# 真实博士论文与进程隔离测试

2026-12-04；基于提交 d8f6a162，官方未修改的 TeXyoN vscode-v0.4.0。

## 结论

后续串行测试已通过：把外部图片复制到测试目录并改写副本路径后，未修改的 TeXyoN 能导出整篇论文；两次常驻修改导出均为 202 页。原始失败记录保留在下文。不能把纯文字样本的速度外推到论文，也不能将预览 PDF 当作最终出版构建。

## 后续实测：路径适配、内存保护与整篇导出

仅修改 `.runtime` 副本：排除旧 aux/toc/out 等辅助文件，保留 bbl；从原 `.fls` 复制 Desktop/article_fig 下的 16 个图件，改写副本 `\Desktop` 为 `assets/desktop`。字体配置使用当前进程环境中的 TeX Live Fontconfig 文件。原论文、其未提交修改和 TeXyoN 引擎均未改动。

定位实验：第二章前 83 行可以在约 7.3 秒内排出 4 页；包含首个图环境的前 90 行在 60 秒诊断时限内未完成。把该 PDF 原样复制到测试目录、改为相对路径后，同样前 90 行在约 7.0 秒内完成。这证明该停顿可由路径适配消除；没有进一步区分 shell 路径变量、绝对路径权限或引擎资源查找的底层根因。

第一章副本首次 4 页，加入文首标记后 6 页，两次增量编译约 3.3–3.4 秒、导出约 2.0 秒。第二章副本首次 59 页，加入文首标记后 64 页，增量编译约 16.9–17.4 秒、导出约 2.7 秒。拆分后的引用状态及页数不代表原论文版式。

整篇测试在同一引擎 PID 99308 中运行，未在修改间插入 fullPass。第一次修改在 `\begin{document}` 后插入 `PROBEAAAA`，第二次同长度替换为 `PROBEBBBB`，均由 pdftotext 确认对应标记存在。因此这里只测了靠近文首的修改，尚未测正文中段/末尾或跨文件编辑。

| 阶段 | 页数 | 编译秒 | 导出秒 | PDF bytes | checkpoint 复用 |
|---|---:|---:|---:|---:|---|
| 首次 | 190 | 45.61 | 6.68 | 28,490,594 | 否 |
| 插入标记 | 202 | 38.72 | 6.30 | 28,727,046 | 是 |
| 同长度替换 | 202 | 39.48 | 6.50 | 28,727,560 | 是 |

首次 190 页到后续 202 页包含标记插入和引用状态变化；没有证明与原 XeLaTeX 202 页成品逐页一致。首次报告有 3428 条 warning，包括字体替代、未定义引用、PDF 字符串处理和要求重跑 Biber。GUI 截图的书签也可见格式异常。无 error 诊断不等于出版质量通过。

内存保护使用 Windows Job Object，限制整个 Node/TeXyoN 进程树的提交内存，另每轮检查系统可用物理内存，低于 4 GiB 就终止。最初嵌套结构体赋值未生效，被 256 MiB 子进程分配测试发现后修正；修正前的几次小样本只有低内存保护，不能称为硬上限测试。最终实现回读并验证配置 flag 8704；超额分配测试返回非零退出码。依据：[Microsoft Job memory limit](https://learn.microsoft.com/en-us/windows/win32/api/winnt/ns-winnt-jobobject_basic_limit_information)。

整篇在 3 GiB 上限下约 45 秒发生分配失败并退出，峰值记录 3072.02 MiB。4 GiB 上限下三轮完成，总耗时 146.85 秒，峰值提交内存 **3649.79 MiB（约 3.56 GiB）**。提交内存不是物理常驻内存；没有同时运行第二个引擎。测试后引擎均退出，可用物理内存恢复到约 10 GiB。

## 后续实测：202 页 PDF 的 Sumatra 重载

使用上述第二、三轮导出的真实 PDF，离线交替原子替换固定路径。Sumatra 新进程 PID 81684，窗口归属和 profile 命令行均核验；此次没有预先运行的其他 Sumatra，因此“与 Zed 分身同时运行不串窗”的证据仍来自前一轮 PID 70368/50812 的测试。

六次真实像素匹配耗时 **1566、1793、2146、1647、2211、1776 ms**，即 **1.57–2.21 秒**。固定在物理第 1 页，页标签为空；截图均验证目标标记。最初按数字页码的断言失败，后改为定位工具栏最左 Edit 并明确传空标签。一次全宽截图比对受临时缩放提示干扰而失败，缩放提示消失后画面已显示正确标记；最终缩小为中间三分之一区域并从 y=180 开始，排除提示后六次通过。

这是“常驻编译与导出”和“离线 PDF 重载”的分阶段验证，没有测整篇连续 live 引擎到 GUI 的端到端时间。不能把两个阶段的独立测量相加后称为实测端到端延迟，也未验证全篇所有页面或无闪烁。

本地记录：

- `.runtime/bounded-1796332946509/`：3 GiB 保护下失败。
- `.runtime/bounded-1796333002618/`：4 GiB 保护下完成。
- `.runtime/slice-1796333002710-whole/`：三轮报告和 PDF。
- 同目录 `viewer-1796333303654/`：六次重载通过、截图及 PID 证据。
- `.runtime/bounded-1796332828885/`：256 MiB 分配失败保护测试。

复现入口见 README。原始诊断与论文内容仍只保存在被忽略的 `.runtime`。

## 论文兼容性

输入是同级 `NJU_thesis_doctor__xcz/docs/njuthesis-sample.tex`，现有 XeLaTeX PDF 为 202 页、28,717,689 bytes。通过 `.fls` 复制项目内实际输入到本仓库 `.runtime`，不改原论文。外部绝对路径资源仍依赖本机。首次失败后的重试只补充本机安装的 njuthesis 类文件族，未替换 TeXyoN 核心。

| 条件 | 结果 |
|---|---|
| 保留现有辅助文件；默认字体环境 | 首次约 42.31 秒，0 页，`published=false`，XeTeX aborted；补充类文件后的请求 180 秒超时 |
| 指定本机 TeX Live Fontconfig 配置；保留辅助文件 | 首次约 12.33 秒，0 页，同类引用错误；后续重试由测试者主动终止，不计作超时 |
| 指定 Fontconfig；排除 aux/toc/out/lof/lot/thm，保留 bbl | 首次编译 180 秒超时，无 PDF |

前两轮返回的首批 error 位于 `chapters/chapter1.tex:16`，包括 `Argument of \\@firstoffive has an extra }`、`Paragraph ended before \\@@cref@gettype was complete` 和 `Undefined control sequence`。这定位了引用解析相关症状，但没有证明最终根因。原始报告的 `outcome=warnings` 与实际 error diagnostics 不一致，测试入口同时检查 diagnostics，不能仅按 outcome 判断成功。

原论文还使用本机字体、外部图片路径、通过 shell/kpsewhich 获取的路径及自定义宏包。当前结果不足以区分全部兼容性问题，也不足以判定长文性能上限。下一步应先缩减引用错误的复现样本、核对宏包版本和路径解析，再测首页／中间／末尾修改。

本地原始记录：

- `.runtime/project-1796331538182/results.json`
- `.runtime/project-1796331777784/results.json`
- `.runtime/project-1796331828075/results.json`

这些日志包含论文内容相关诊断，未提交到仓库。

## SumatraPDF 进程隔离

测试版本 3.6.1。已有 Typst/Zed 分身 PID 70368，程序为 `SumatraPDF-Zed-1.exe`。测试 profile 显式设置 `ReuseInstance = false`、`RestoreSession = false`，核对启动 PID、窗口归属及命令行 profile。

- 80 页 live 测试窗口 PID 50812，与已有 Zed 分身不同；常驻引擎 PID 75120。
- 六次真实画面匹配耗时：645、621、727、617、658、662 ms；均保持第 40 页、同一引擎和 checkpoint 复用。
- 当时另有论文兼容性测试运行，因此这组数据仅作回归通过证据，不用于性能比较。
- 另用现有 202 页 XeLaTeX PDF 验证打开行为，窗口归属新 PID 26024，Zed 分身仍运行。这不是 TeXyoN PDF 导出或论文刷新成功的证据。
- 此次打开请求物理第 101 页，工具栏显示印刷页码 89。最初按 101 检查工具栏的断言失败；随后用 `pdftotext -f 101 -l 101` 确认该页页脚确为 89。未来长文 GUI 测试须处理 PDF page labels。
- 测试窗口已关闭，已有 Zed 分身保留。

本地证据：`.runtime/probe-1796327633433/80-pages/viewer-1796331580107/results.json`、同目录截图，以及 `.runtime/thesis-viewer-isolation.json`。

官方参数说明：[命令行参数](https://www.sumatrapdfreader.org/docs/Command-line-arguments)、[窗口与进程复用](https://www.sumatrapdfreader.org/docs/Tabs-and-windows)。`-new-window` 表示新窗口；独立 profile 本身也不是进程隔离的充分证据，应核验 PID。
