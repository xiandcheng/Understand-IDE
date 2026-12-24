# 架构与数据流 · 1.0.0

|位置|职责|
|---|---|
|`bin/launch.mjs`、`scripts/`|解析目标目录、端口和令牌，优先加载 bundle。构建、安装技能和独立验证|
|`web/src/App.tsx`、`store.ts`、`api.ts`|布局、标签、请求序号、令牌、WebSocket 通知与重连|
|`web/src/components/`|Starfield 星空主题，SidebarExplorer 目录与 MindMap 思维图，ArchitectureGraphView 架构图，BlockPairView 与 FloatingExplainPopover 默认阅读，ReadingView 对照和笔记，FullPageEditor 草稿，WorkspaceReview 任务审批|
|`server/index.ts`、`workspaceRoutes.ts`|Express 与 ws，同源校验、API 参数检查、单工作区运行互斥及取消|
|`scanner.ts`、`syntaxTree.ts`、`blockParser.ts`|路径与排除规则、静态依赖、Python ast 和 Babel 解析、语句边界切块和稳定标识|
|`aiAnalyzer.ts`、`explainer.ts`|旧版动态分析兼容和缓存校验|
|`antigravityBridge.ts`、`workspaces.ts`|Provider 选择、派发、收集与版本审批|
|`diffEngine.ts`、`transactions.ts`|快照、监听、差异重算、预写日志和回滚|
|`testRunner.ts`、`testDiscovery.ts`、`repairLoop.ts`|语法检查、关联测试执行与有限修复|

## 分层分析与记忆

- POST /api/knowledge/preview 调用 projectIndex.ts 与 projectKnowledge.ts，只在本地计算分析范围、版本与增量材料。POST /api/knowledge/run 要求同一范围、版本和语言，重新核对摘要指纹，然后使用独立副本派发。只更新本地结构时不需要 Agent。
- 由服务端核对链路引用路径和版本，再把结果写入项目记忆。overviewSync.ts 将有效链路投影到整体框架图，保留旧 overview.json。静态摘要和模型推断均不表示实际执行。
- GET /api/usage 返回项目累计、各范围汇总与最近 50 条用量。只合计有来源的上报，缓存命中不记模型请求。费用估算采用用户填写的平均单价，仅在浏览器计算。

## 项目会话

ProjectChat 只显示一条时间线和一个输入框。POST /api/chat 仅接收 prompt。autoRoute.ts 判断提问与修改意图，结合目录、功能和最近改动选择上下文。conversations.ts 管理稳定标识、持久化和同一会话任务顺序。ide/conversations 保留旧记录，ide/codex-sessions.json 映射本项目专属的原生会话 ID。codexSessions.ts 通过本地标准输入输出创建、派生和续接 Codex 会话。要求返回的目录与当前独立副本一致，失败时停止。

GET /api/local-options 通过 localOptions.ts 读取本机模型缓存和运行环境。POST /api/settings 保存项目级选择。POST /api/run-file 调用 testRunner.ts 在副本执行保存版本，结果保存为 run。运行记录独立于检查统计。testDiscovery.ts 和 repairLoop.ts 复用选择的解释器。

## 本机终端、同步和版本

- projectLock.ts 在服务读取恢复数据之前根据规范化根路径取得系统级互斥。Windows 使用命名管道，Linux 使用抽象 Unix socket。其他系统使用临时目录的 socket。旧版本进程不使用该锁。不要混用不同版本同时服务同一项目。
- terminal.ts 先校验本机来源和已有访问令牌，再通过同源 POST 获取 15 秒单次票据。终端使用专用 WebSocket，不向其他页面广播命令与输出。每服务至多 4 个会话。按需加载 xterm 和 node-pty。页面断开或关闭后释放 PTY。终端直接使用用户权限，独立工作区仅用于 Agent 和测试。不要把本地服务反向代理到公网。
- overviewSync.ts 通过 POST /api/overview/refresh 重扫实际导入、导出和文件结构。保留原始手工分层，使用已接受且文件版本仍匹配的任务创建可高亮的功能。overview-sync.json 存放文件哈希和功能摘要。GET 不派发分析。待更新计数按路径去重，首次有旧缓存时参考修改时间，首次没有缓存时列出尚无记录的文件。
- impact.ts 从已有静态导入图反向遍历，遇循环和重复路径只保留首次命中。结果是测试候选线索。测试结果展示前复核版本。发现式测试对照工作区文件集合，文件检查和脚本运行对照单个文件，原始退出码和记录保留。

## 数据流

打开文件时读取当前文本。模型缓存须匹配文件、内容、语言与提示词版本，块范围连续覆盖全文。解析失败回退本地分块。保存时核对 baseContent，只更新磁盘与分块，不请求模型。过期模型响应不得替换新结果。insights.ts 仅在显式请求时派发，按文件路径、完整内容、语言、分析偏好分开缓存，代码块再核对 ID、位置和内容。相同请求合并，响应缺字段或源码变化均不会替换现有结果。跨文件依赖变化尚无完整反向失效。

直接写原件的外部工具由 chokidar 监听。每次审批传精确的文件和差异 ID，按文件一次重算，保留原换行。既有文本提案保存在 proposals.json，生成时不写原件。完整拒绝失效提案后重新计算人工改动。

主动派发先创建独立副本，收集新增、删除和修改，移动对应删除加新增。每次收集生成新的 revision。审批时再次比较副本、原文件和已有待审差异。通过后用同一事务写入原件、快照、索引和任务状态。拒绝只改元数据。恢复生成新的反向任务，须再次批准。

事务用 PID 锁协调，写前保存 prepared 日志，逐文件临时写入、fsync、替换，成功标记 committed。崩溃重启在加载快照前逆序恢复。若任何文件出现第三种内容，标记 conflict 并暂停，保留现场。多文件在写入过程中可能被其他进程观察，无法保证断电时所有文件同时可见或阻止任意外部写入。

测试发现读取副本，按同名或简单直接导入匹配。测试前后比较文本内容，变更标 stale。子进程使用参数数组、受限环境和超时。自动修复只允许修改目标源文件，每轮重新执行测试，保留输入版本和输出。缺测试、超时、取消、环境缺失或版本变化会停止修复。

## 存储

已有 `.understand-anything/` 时优先使用，否则选 `.ua/`。其中 `ide/` 保存 settings、meanings、analysis、snapshots、transactions、proposals 和 test-history。`workspaces/<id>/` 下 base.json 保存基准，project 是副本，task.json 是任务与候选，results.json 保留最近十次操作。副本自己的 ide 目录保存修复轮次。任务队列记录在数据根目录 antigravity-inbox.json。

文件树与副本读取根目录 .gitignore 和 .uaignore。单文件阅读上限 512 KiB，副本跳过超过 2,000,000 字节、二进制、链接及受排除内容，总量限制 50,000,000 字节和 10,000 个文件。收集时无法读取的候选会阻止审批。副本和日志不会自动清除。
