# 开源参考记录 · 0.6.0

核对了以下仓库的 README、GitHub 标注的许可证与所列核心模块的相关实现片段。本轮按关键函数抽查，未逐行审计整个项目。链接指向上游当前分支，未来可能变化。仅参考设计，未复制这些模块或引入它们的运行时。

|仓库和查看的源码|许可|观察和本项目取舍|
|---|---|---|
|[Understand-Anything](https://github.com/KnowifyLab/Understand-Anything) · [tree-sitter-plugin.ts](https://raw.githubusercontent.com/KnowifyLab/Understand-Anything/HEAD/understand-anything-plugin/packages/core/src/plugins/tree-sitter-plugin.ts)|MIT|配置化语法解析、按语言加载。采用按语言解析和回退，以 Babel 与 Python ast 保留便携性，未打包 Tree-sitter WASM|
|[vibe-kanban](https://github.com/BloopAI/vibe-kanban) · [worktree_manager.rs](https://raw.githubusercontent.com/BloopAI/vibe-kanban/HEAD/crates/worktree-manager/src/worktree_manager.rs)|Apache-2.0|ensure_worktree_exists 按工作区路径协调创建。采用独立任务目录与审批锁，统一文本副本以兼容非 Git 和未提交状态|
|[continue](https://github.com/continuedev/continue) · [manager.ts](https://raw.githubusercontent.com/continuedev/continue/HEAD/extensions/vscode/src/diff/vertical/manager.ts)|Apache-2.0|按文件 handler 处理选中差异范围。采用版本绑定的明确差异列表，避免耦合 VS Code 编辑器|
|[explain-changes-mcp](https://github.com/vltansky/explain-changes-mcp) · [index.ts](https://raw.githubusercontent.com/vltansky/explain-changes-mcp/HEAD/packages/mcp/src/index.ts)|MIT|writeToExtension 把差异解释写给扩展。本项目通过任务及差异记录关联原因，沿用 HTTP 和 WebSocket，未启动 MCP 服务|
|[aider](https://github.com/Aider-AI/aider) · [base_coder.py](https://raw.githubusercontent.com/Aider-AI/aider/HEAD/aider/coders/base_coder.py)|Apache-2.0|区分 lint、测试命令和反馈重试。采用固定执行器和有上限的失败修复，避免直接执行任意命令字符串|
|[codedocent](https://github.com/clanker-lover/codedocent) · [analyzer.py](https://raw.githubusercontent.com/clanker-lover/codedocent/HEAD/codedocent/analyzer.py)|MIT|节点分析、缓存和 analyze_no_ai 分支。采用本地推断来源标识与分块缓存，未强制安装 Ollama|
|[codex](https://github.com/openai/codex) · [message_processor.rs](https://raw.githubusercontent.com/openai/codex/HEAD/codex-rs/app-server/src/message_processor.rs)|Apache-2.0|请求反序列化、旧字段校验和初始化。原生会话接入参照 [App Server 文档](https://developers.openai.com/codex/app-server/)，分析入口参照 [CLI 参数](https://developers.openai.com/codex/cli/reference/)|
|[TDAD](https://github.com/zd8899/TDAD) · [TestWorkflowHandlers.ts](https://raw.githubusercontent.com/zd8899/TDAD/HEAD/src/vscode-integration/providers/handlers/TestWorkflowHandlers.ts)|MIT|测试生成、执行和自动化分开。采用待审测试与单独运行按钮，未引入编辑器工作流画布|
|[floorplan](https://github.com/haydenschmitty/floorplan) · [graph-query.js](https://raw.githubusercontent.com/haydenschmitty/floorplan/HEAD/skills/floorplan/assets/graph-query.js)|MIT|find 按模块、文件、端点和符号建立搜索范围。保留已有结构图、目录与文件阅读，尚无端点级业务地图|

许可列只记录仓库元数据。若后续引入任何上游代码，需针对具体版本核对许可证、归属和依赖声明。

## 0.4.0 图谱和主题

- 参考本地 Understand-Anything 仪表板的分层容器、节点聚焦、平移和逐级浏览方式。项目使用自有 React 与 SVG 布局。
- [Obsidian 局部图谱](https://help.obsidian.md/plugins/graph) 用于参考以当前文件为中心的邻接浏览。[React Flow 树形布局](https://reactflow.dev/examples/layout/dagre) 用于参考节点尺寸和间距处理。
- [Cosmic Cliffs in the Carina Nebula, NIRCam](https://science.nasa.gov/asset/webb/cosmic-cliffs-in-the-carina-nebula-nircam-image/) 由 NASA、ESA、CSA、STScI 提供。离线包含 NASA 托管的 2000 × 1158 像素 PNG，CSS 在显示时降低亮度和饱和度。

## 0.6.0 终端组件

- [xterm.js](https://github.com/xtermjs/xterm.js) 提供终端渲染与大小适配。所用包为 @xterm/xterm 和 @xterm/addon-fit。
- [node-pty](https://github.com/microsoft/node-pty) 提供本地伪终端。便携目录 dist/server/vendor/node-pty 保留相关许可证文件。
