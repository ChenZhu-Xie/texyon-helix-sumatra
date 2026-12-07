# hybrid 调度补查与本地辅助状态协议实验

2026-12-07。本次范围是补查已有的发布缓存、收益与资源调度策略，并在本地修改、编译 TeXyoN 验证长篇增量收益。Helix 默认继续为 latexmk；日常使用的 `.tools` 引擎和协议客户端没有修改，也没有建立 GitHub fork。此前的[三模式矩阵](mode-benchmark-report.md)和[缓存/收益策略](hybrid-policy-report.md)仍是对应的历史测量，本次不是新的三模式重测。

## 调度补查

`warmup` 现在要求启用 hybrid 自适应策略。直接调用纯 latexmk、纯 TeXyoN 或非 XeLaTeX 构建器的预热入口也会跳过，不再依赖服务端是否安排了预热。后台启动还要求系统空闲物理内存至少为 4096 MiB 加预览预算，默认是 4608 MiB。两项检查都在读取源码和资源快照之前，避免拒绝预热前先把整篇资源读入内存。已有的前台优先、取消准备、五秒预算、收益扣账、512 MiB 常驻阈值和空闲释放继续生效。

回归新增两项：纯 latexmk 原生构建后调用预热，不启动引擎且不新增状态文件；模拟仅有 4400 MiB 空闲内存时推迟 hybrid 预热，保留原生 PDF 和构建次数。发布缓存与既有收敛、跳转、文献更新保护一起回归。

## 实验协议

在固定的 `vscode-v0.4.0` 源码副本增加可选请求 `{"op":"auxiliaryState"}`，返回 `stable`、`baselineEstablished` 和 `changedFiles`。既有 MessagePack 客户端可直接传送新消息，不需要修改客户端；旧引擎没有这个能力。实验保持协议版本 3，仅在显式指定的本地实验二进制上使用，正式发布前应另做能力协商或协议版本设计。

只有完整、成功且 `rerun=false` 的 fullPass 可以建立基线。后续完整增量编译必须从同一个已验证基线出发，且所有已写入辅助文件的指纹保持一致，才能继续报告稳定。新增、删除或改变辅助文件、部分执行、取消或编译错误都会使该基线失效；失效后连续两次辅助文件相等也不能自行恢复。恢复仍需 fullPass。沿用上游 fullPass 的指纹范围，仅排除日志和 XDV，不以页数或正文标记代替收敛判断。导出使用独立 I/O，不改变这组指纹。

这只能检验当前会话内的辅助状态，不能证明外部 Biber 输入、动态文件或环境没有变化。宿主仍须保留现有内容哈希、文献上下文检查及必要的会话重启。此次实验没有给生产构建器开放省略 fullPass 的开关。

## 结果

以下为候选请求的秒数与其发布前必须执行的收敛 fullPass 数。候选时间包含 compile、状态查询、必要收敛及完整 PDF 导出，不含进程启动、复制、提取文本、验证 fullPass 和阅读器刷新。均为本机单次场景记录，不是重复统计；短篇取复验，博论正文位置取主测，分页及跨文件取新会话补测，不能据此比较两个二进制的性能差异。

| 场景 | 短篇 XeLaTeX：秒 / fullPass 数 | 博论 XeLaTeX：秒 / fullPass 数 | 状态 |
|---|---:|---:|---|
| 首次排版与收敛 | 1.567 / 2 | 200.946 / 3 | 未建立基线，必须收敛 |
| 文末正文第一次修改 | 0.186 / 0 | 5.287 / 0 | 保持稳定；特意不补验证轮次 |
| 文末正文连续第二次修改 | 0.164 / 0 | 5.224 / 0 | 保持稳定，对照通过 |
| 中部正文修改 | 0.184 / 0 | 21.624 / 0 | 保持稳定，对照通过 |
| 开头正文修改 | 0.184 / 0 | 39.167 / 0 | 保持稳定，对照通过 |
| 新增标签 | 0.589 / 1 | 39.712 / 1 | 正确失效，收敛后对照通过 |
| 原始 `newpage` 用例 | 0.918 / 1，4→5 页 | 40.973 / 0，仍 205 页 | 短篇失效；博论没有实际增页，对照通过 |
| 强制插入两页有内容的分页 | 0.576 / 1，4→6 页 | 110.301 / 2，205→207 页 | 正确失效，收敛后对照通过 |
| 新增 `input` 子文件 | 0.163 / 0 | 4.941 / 0 | 保持稳定，子文件标记与对照通过 |
| 继续修改该子文件 | 0.165 / 0 | 4.840 / 0 | 保持稳定，子文件标记与对照通过 |
| 补测会话的首次排版与收敛 | — | 152.943 / 3 | 独立初始基线，对照通过 |
| 故意引入未定义命令 | 失效、不导出 | 失效、不导出 | 不复用稳定证书 |

主测的博论在原始分页用例上曾因“必须失效”的断言中止：该位置恰在正文起始空页，直接 `newpage` 没有实际增页。补测没有略过它，而是先导出候选并执行 fullPass 对照，确认文本和 205 页均一致；随后改用有内容的两次分页，并断言页数确实增加。旧断言失败也保存在数据中，没有将其当成协议通过结果。

两次短篇、博论主测和补测合计 29 个导出候选；26 个各有一次 fullPass 对照，其余三个是故意保留的连续编辑链第一步。所有 26 个对照都返回 `rerun=false`，提取文本哈希和页数一致；新增插入内容及子文件的新标记也通过。每个重复样本、阶段耗时、辅助变化文件和资源汇总都保存在 [aux-state-results.json](aux-state-results.json)，没有合并为平均值。

正文编辑省下的工作具有实际潜力：博论文末候选 5.224 秒，其后验证用的一轮 fullPass 单独耗时 34.513 秒；子文件编辑候选 4.840 秒，其后验证轮次 35.070 秒。这里没有声称这是接入生产 hybrid 后的 A/B 加速比。29 次状态查询往返为 0.112–0.520 ms，**不包含 compile 内部新增指纹检测的成本**；本次没有用相同本地构建的未修改引擎隔离测量该成本。

| 完整试验进程树 | 峰值提交 MiB | 采样峰值工作集 MiB | 提交硬上限 MiB |
|---|---:|---:|---:|
| 首次 release 构建，单作业 | 991.7 | 980.9 | 3072 |
| 短篇复验 | 236.1 | 240.1 | 4096 |
| 博论主测 | 3506.3 | 3484.6 | 4096 |
| 博论补测 | 3522.9 | 3504.6 | 4096 |

峰值提交约 3.44 GiB，全部重任务串行；保护器另保留 4096 MiB 系统空闲物理内存。资源表覆盖整份试验，包含验证和文本提取，并不是每次候选的常驻或 CPU 成本。本次没有进行内存 A/B，不能声称更省内存。博论测试的工作集同样达到数 GiB，不宜据此放开生产的 512 MiB 预览保留策略。测试进程已经退出。

**前两项调度与缓存工作已补查，本地协议方向值得继续研究，但尚不适合直接启用为博论默认路径。** 长篇首次收敛仍贵，中前部重排和完整 PDF 导出成本仍在；文末约五秒也未稳定满足现有五秒预算。当前生产 hybrid 继续要求 fullPass，Helix 继续默认 latexmk。无需 GitHub fork 就能保存本地补丁并编译验证，但要长期集成仍需维护版本补丁，并设计正式的能力协商或协议版本。

## 检查结果及限制

- 生产策略单测、真实构建/收敛与 SyncTeX 回归、真实服务以及 watch 调度全部通过。新增的低内存与纯 latexmk 预热用例还断言不能调用源码快照读取。
- 新增状态机 8 项及消息往返 1 项通过；协议 crate 全部 9 项通过。改动的两个库通过 release Clippy（所有目标、无依赖、警告视为错误）及全 workspace 格式检查。
- 上游 `live_preview` 全部单测在本机为 66 通过、4 失败。恢复未修改源码、更新文件时间确保 Cargo 重新编译后，对照为 58 通过、同样 4 失败，均为 Windows 路径测试；新增 8 项均通过。失败名称在 JSON，未把完整上游单测标为全过。
- 上游原生会话检查的路径比较将 `chapters/one.tex` 与 Windows 返回的反斜杠形式直接比较，官方和实验引擎均在同处失败。仅在本地 `xtask` 测试比较中规范化分隔符后，全部会话检查通过，包括增量编辑、导出、SyncTeX、诊断、链接、命令及栅格渲染；这项测试修正不改变引擎。
- 上游像素 differential 的 nested 样本对两种引擎都通过 10 次编辑；article 样本对两种引擎都在 `main.tex:15` 第一次编辑出现第 1 页差异。本轮未定位该本机基线差异，不能声称全面像素等价。
- 保留的博论 PDF 在文本提取时出现 `Adobe-GB1` 映射及 `C0_0` 字体警告。文本对照只覆盖可提取部分，可能漏字。最终探测脚本会将这些信息保存在 `pdf-text-warnings.log`，先前行数据没有该字段；本次没有以文本哈希相等证明全部字形正确。

## 复现及边界

所有源文件、依赖、目标文件、论文副本和 PDF 都位于忽略的 `.runtime`。源码补丁由 `scripts/prepare-aux-experiment.cjs` 从首次保留的原文重新应用，再执行 `cargo fmt --all`；原文保存在 `.runtime/aux-original`，文件指纹保存在 `.runtime/aux-patch-manifest.json`。此脚本只允许操作 `.runtime` 内的副本。

本机 Rust 1.98.1，MSVC 静态运行库。原生依赖使用上游 `vcpkg-binaries` release 的 `vcpkg-x86_64-pc-windows-msvc.tar`，解压每个 binary-cache zip 到 `.runtime/protocol-deps/installed/x64-windows-static-release`；根据 CONTROL 的每个包/特性段重建 `installed/vcpkg/status` 的 `Status: install ok installed`，根据 zip 文件清单重建 `installed/vcpkg/info/*.list`，创建 `.vcpkg-root` 和 `installed/vcpkg/updates`。Harfbuzz 使用该标签引用的子模块提交，补齐源码包中空缺的子模块目录。MuPDF 符号本地化还需要 `rustup component add llvm-tools-preview`。

| 输入 | 固定标识 / SHA-256 |
|---|---|
| TeXyoN 源码 | `vscode-v0.4.0` / `3cfbb8349b9938bf1c5ceb0edbdd66dd1859b73b9570e7519a40b810af2febc1` |
| vcpkg 缓存 tar | `01b69c9431ae04cfb165b2e8f4c69a08d676483b8e2914f67f857b0fae12e083` |
| Harfbuzz | `b42511e071162fe76102f613a6ccc009726c99af` |

准备依赖后串行运行，构建仅一个 Cargo/C++ 作业，进程树提交内存上限 3072 MiB；长篇探测上限 4096 MiB。保护器要求启动时预留额外 4096 MiB 空闲物理内存，运行时低于该值即结束整个测试进程树。

```powershell
just build-runner
just aux-prepare
just aux-build
just aux-clippy
just aux-test-focused
just aux-probe '.runtime/m5/fixtures/short-xelatex.json' '.runtime/mode-benchmark-20261205-main/short-xelatex-hybrid/initial-bibliography.bbl' '.runtime/aux-short-new'
just aux-probe '.runtime/m5/fixtures/thesis-xelatex.json' '.runtime/m5/th/initial-bibliography.bbl' '.runtime/aux-thesis-new'
# 单独复现空页分页诊断、强制分页及后续跨文件场景：
just aux-probe '.runtime/m5/fixtures/thesis-xelatex.json' '.runtime/m5/th/initial-bibliography.bbl' '.runtime/aux-thesis-tail-new' page-tail
just test-policy
just test-build
just test-service
just test-watch
```

探测使用既有带文献样本及预先生成的 bbl，固定构建日期。每个要验证的候选结果再补跑 fullPass，对比文本哈希和页数；该对照工作不计入候选请求耗时。它不是三模式重测，也没有执行 Biber 重建或论文像素等价验证；同引擎 fullPass 一致不能证明与 TeX Live 排版等价，也不替代文献、字体警告的检查。实验版为本地非 PGO release，不能把绝对时间直接与之前的官方二进制样本相比。
