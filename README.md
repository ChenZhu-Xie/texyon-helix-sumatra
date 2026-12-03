# texyon-helix-sumatra

Windows 本地 TeXyoN、Helix 与 SumatraPDF 集成仓库。

当前只创建仓库骨架，尚未实现或验证集成功能。此目录未执行 `git init`，由用户手动初始化后继续开发。

## 目标与开发顺序

1. 保存后编译：Helix / texlab 调用 TeXyoN，生成 PDF 和标准 SyncTeX。
2. 双向跳转：Helix 定位到 SumatraPDF；SumatraPDF 通过 texlab 定位到已有 Helix 会话。
3. 后续探索常驻 TeXyoN 预览协议、增量 PDF 发布和未保存 buffer 同步。此阶段需要另行实现桥接并测量性能，不承诺与内置预览相同的延迟。

TeXyoN 先作为固定版本的外部依赖使用，不在这里复制引擎源码。若现有协议不足，再单独 fork 上游引擎。

## 目录

- `scripts/`：安装、配置和启动脚本。
- `src/`：后续需要的适配或桥接实现。
- `windows/`：Windows 专用启动器与集成代码。
- `examples/`：可提交的最小 LaTeX 示例源码。
- `test/`：集成及回归测试。
- `docs/`：开发方案、使用说明和验证记录。
- `.tools/`：本机下载的依赖，忽略，不预先创建。
- `.runtime/`：生成文件、日志、token 和测试产物，忽略，不预先创建。

## 版本控制约定

- 机器路径和本机设置放在 `*.local.json` 或 `*.local.toml` 等被忽略的文件中。
- 可分享的配置模板使用 `*.example.json` / `*.example.toml`；不要包含凭据。
- 提交源码、脚本、配置模板、依赖版本/校验信息及依赖锁文件。
- 不提交下载的工具、运行状态、生成 PDF、SyncTeX 或 LaTeX 中间文件。
- `.helix/`、`.zed/` 等共享编辑器配置不整体忽略；提交前检查其中的机器路径。
- PDF 默认忽略。确需纳入版本控制的测试夹具，应添加明确的路径例外。

## 参考

- 上游引擎：https://github.com/texyon-org/texyon
- 同级参考仓库：`../typst-zed-sumatra`，参考其 Sumatra 适配与版本一致性检查思路。
- texlab 预览与反向搜索：https://github.com/latex-lsp/texlab/wiki/Previewing

这里尚无安装命令或测试入口；待用户初始化仓库后实现。
