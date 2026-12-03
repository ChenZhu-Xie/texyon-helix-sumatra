# 真实博士论文与进程隔离测试

2026-12-04；基于提交 d8f6a162，官方未修改的 TeXyoN vscode-v0.4.0。

## 结论

SumatraPDF 独立进程和 80 页增量刷新通过。真实博士论文未通过首次排版，尚无该论文的增量性能结论。不能把纯文字样本的速度外推到论文。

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
