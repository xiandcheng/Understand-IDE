# Understand-IDE 1.0.0 交接

## 1.0.0 首次分析与便携启动

- 先读 [发行说明](RELEASE.md)。项目无 Git 元数据。本次仅生成本地交付物，不自动上传。工作流按标签建立草稿，线上未执行。
- server/projectIndex.ts 汇集源文件指纹、Python 批量语法树、Babel 符号、文档和项目内依赖。server/projectKnowledge.ts 实现选择范围、差量提示、待交接收集与记忆。server/usage.ts 汇总真实上报，缺少数据独立标识。不要根据估算量终止请求。
- server/insights.ts 延用旧缓存，增加可跨行号复用的块解释。server/overviewSync.ts 按版本附加分析链路。web/src/components/AnalysisPanel.tsx 提供独立的项目分析和用量入口。
- 入口为 bin/understand-ide.mjs、bin/launch.mjs 和 scripts/Launcher.cs。打包需 Windows x64、Node.js、.NET Framework 编译器。开发依赖不放入便携包。默认桌面启动不使用固定端口。
- 下一步优先验证大仓库扫描延迟和导入别名，补齐更多模型的用量协议。手动交接只在相同模式和范围收集，自动化验证未调用个人模型账号。

## 0.6.0 终端、会话、思路图和测试证据

- 新增左栏终端，默认操作真实项目。构建时将 node-pty 的本地模块和辅助进程放在 dist/server/vendor 内。浏览器端单独分包。Windows 便携包包含 Windows 预编译文件，其他平台需要匹配的原生模块，未实机验证。
- 模型思考程度和项目归属参见 AGENT_INTEGRATION.md。Codex 的项目归属与执行目录独立。程序使用本机 App Server 项目能力，未改桌面数据库。桌面项目清单可能未同步，本轮验证发现最近聊天可查，但未确认侧栏以树展示。
- 点击「更新思路图」复用已接受的任务说明，在 ide/overview-sync.json 持久化关联。保留原 overview.json。测试覆盖拒绝、删除、新目录、缓存内容更新、哈希过期。影响范围仅依据静态引用。
- 任务状态支持执行阶段、公开回复片段、停止 Codex 操作，测试过期会单列。服务按根路径互斥，测试请新建临时目录。后续重点是流式断线恢复、历史清理、工作区依赖与测试证据细化。
- 「运行与测试」中遇到 Python 单元测试环境缺失时，点「仅本次换环境重测」，再选检测到 pytest 的解释器。服务端重新校验路径，使用新的独立副本运行，保留原来的失败记录和默认解释器。探测只读常用安装目录，特殊的用户级包路径可能无法识别。
- Windows 下运行过终端的服务可能持续占用本机模块。重新构建会跳过内容相同的二进制文件。升级 node-pty 等导致内容变化时，先确认工作区和终端空闲，关闭正在使用旧模块的服务后再构建。

## 0.5.0 项目对话、模型映射与本地运行

- 打开 /?file=main.py&chat=1 进入统一对话，或用 /?file=main.py&settings=1 查看模型与运行环境。网页没有分支选择器。后台负责目录与功能判断。升级保留旧记录，不自动重试失败请求。
- 标准 Codex 命令使用本地 App Server。保留 ide/conversations 和 ide/codex-sessions.json，避免丢失历史和关联。工作台创建专属父会话。其他客户端中已打开的对话不会被接管。代理报错时先检查 CLI 登录、连接、权限和版本，避免重复派发。
- 模型与运行路径保存在项目设置。测试见 tests/chatRuntime.test.ts。刷新仅做本机探测，实际启动在用户选择运行或测试时进行。打包测试使用临时模型目录与临时项目，不需要个人账号。
- 下方各版本说明保留历史行为，当前操作以 README 和 AGENT_INTEGRATION 为准。

## 0.4.0 星空与按需分析

- 使用原有 React 19、Vite 和本地 Node 架构。星云文件位于 web/public，主题变量在 stars.css。Starfield 负责按帧绘制，MindMap 负责目录、文件和代码块，ArchitectureGraphView 展示分层和核心流程。支持 `/?view=map&file=main.py` 和 `/?view=framework`。
- 本地分块不请求模型。旧分析按路径、哈希、语言和版本校验。新结果由 insights.ts 写入项目 IDE 数据目录的 insights 子目录。文件思路与代码块独立。点击触发，结果可复用，悬停 1 秒才展示。参考 AGENT_INTEGRATION.md。
- 桌面和移动端都通过「变更整体思路」审阅修改。外部编辑保留块级与文件级选择，独立工作区一次审批一批文件。修改摘要由 Agent 或编辑者提供，缺失时显示需求或来源，不额外调用模型。模拟入口已删除。
- 重新发布时从仓库根目录启动，防止 Windows 锁住 dist/standalone。保留用户目录及现有配置。此工作区没有 Git 元数据。

## 0.3.1 更新

移除了独立视角选择和重复的侧栏概览，整体框架图继续使用 overview.json。分析按语言生成，兼容旧缓存。analysisAgent 和 analysisModel 标明文件生成来源，当前派发方式由服务器独立返回。设置默认仅展示两者。目录分支由 server/conversations.ts、ProjectChat.tsx 和 store.ts 管理。保留 ide/conversations 数据，避免丢失分支对话。重建时从项目根目录启动服务，避免 Windows 占用 dist/standalone 目录。

## 入口和命令

源码在 `server/` 与 `web/src/`，入口分别为 index.ts 与 App.tsx。`dist/` 由构建产生，禁止手改 bundle。开发时使用独立可写的目标项目。

```powershell
pnpm install --frozen-lockfile
$env:PROJECT_DIR = "C:\path\to\project"
pnpm dev
```

前端 http://127.0.0.1:5178，后端 4178。发布时从源码根目录依次执行以下命令。

```powershell
pnpm lint
pnpm typecheck
pnpm test
pnpm test:dev
pnpm build
pnpm test:standalone
.\scripts\package-standalone.ps1
pnpm pack:cli
pnpm test:release
```

生产版用 `node bin/launch.mjs "目标目录" --port 4178 --token`。独立入口为 `dist/standalone/bin/launch.mjs`。最终 `dist/standalone.zip` 解压后在包根执行相同命令。release 测试通过 Python 解压，使用已安装的 Chrome 验证，安装技能脚本仅供手动使用。

## 核心约束

- 先阅读 [架构](ARCHITECTURE.md)、[审查](CODE_REVIEW.md)、[测试](TEST_REPORT.md)。不要清理用户 .ua、.understand-anything、settings、meanings、analysis、未提交源文件或工作区。
- 统一用文本副本保留 Git 脏工作树和普通目录。原件直接写入只适用于手动保存或外部工具。任务修改由 workspaces 和 workspaceRoutes 负责，diffEngine 管理行级审批，transactions 包含原件及状态。收集时冻结版本。反向恢复必须再次审批。
- 启动恢复先于快照加载。遇到 conflict 时停止服务，备份整个目标目录和日志，对照 transactions 中 before、after 和磁盘第三版本。先另存人工内容，经确认后使冲突路径回到日志中可识别版本，再重启核查回滚和重新合并。不可删日志强行启动。请勿同时开两个服务处理同一工程。
- 调整 AI 逻辑时同步 prompts、两份技能、前后端类型及接口。Antigravity/inbox 保留 queued 交接。受信进程才能在副本内运行，切勿把副本描述为系统沙箱。
- 测试入口为 testDiscovery、testRunner、repairLoop。用 tests/providers.test.ts 中的本机回环接口做联调，避免使用个人凭据。语法、未发现测试、超时、环境问题、过期必须分开。浏览器检查保留草稿和任务拒绝后的磁盘状态。

## 下一次从这里继续

1. 优先处理运行环境隔离、候选依赖加载、跨平台锁验证与历史体积。现有副本位于工程数据目录内，普通进程仍能主动访问工程外路径。任务副本和事务日志无自动清理。
2. 增加真实 Vitest/Jest 执行矩阵与依赖准备，扩展测试关联和历史版本检查。为大工程建立异步增量扫描及依赖失效。
3. 按 [计划](DEVELOPMENT_PLAN.md) 推进 App Server 断线续接、行内评论、需求与测试证据追踪，补齐剩余浏览器验收项。
