# 本轮代码审查

重点审查可靠性主链路；尚未完成每个前端组件及全部开源项目核心源码的逐行审查。

|编号|级别|位置/原因与复现|修复及验证|
|---|---|---|---|
|R01|P0|BlockPairView 多 hunk 传 undefined，路由扩大到整文件|块/文件提交明确 IDs，缺参 400；独立包接口验证|
|R02|P0|diffEngine 逐个重算导致 ID 漂移，split/join 损失 CRLF|单版本原始片段批量拼接；原回归失败后通过|
|R03|P0|旧审批和重复审批静默成功|ID 绑定版本，冲突 409；回归与 HTTP 验证|
|R04|P0|applyProposedFileContent 直接写源文件|已有文本文件改持久化提案；部分审批/重启/人工改动冲突测试通过，主动派发见 R14|
|R05|P0|loadDynamicAnalysis 不检查 hash、persona、范围|失效结果不加载，UI 标注结构推断；测试覆盖过期、越界、旧缓存|
|R06|P0|runBlockTest 语法或文件存在当功能通过|分类执行器，真实 JSON 解析，unsupported 不通过；真实子进程测试|
|R07|P1|warmBaselines 400 限制|移除数量和预热深度上限；406 文件测试通过|
|R08|P1|忽略 unlink，空文件和不存在混淆|存在性索引、unlink；删除重启恢复、新增拒绝移除、空文件测试通过|
|R09|P1|800ms 抑制窗口遗漏快速外部写入|移除事件抑制逻辑；10 次连续写入与目录移动回归通过|
|R10|P1|分类硬编码 settings.py 为 IDE UI|改目录分组；删除全局时间窗来源推断；未声称语义分组|
|R11|P0|整页保存更新基准，误确认其他修改|保存仅刷新差异；比较 baseContent，冲突拒绝；独立包测试|
|R12|P1|刷新覆盖编辑草稿/旧解释请求覆盖新文件|按路径保存内存草稿、离开提醒，旧解释及跨文件请求结果丢弃；Chrome 切换阅读模式后草稿仍在|
|R13|P1|路径检查只比较字符串；非 UTF8 损坏风险|拒绝符号链接路径和非 UTF8 无损往返失败的文本；尚缺专项平台测试|
|R14|P0|antigravityBridge.dispatchTask 原 cwd 可直接改源码，排队也提示完成|workspaces.create 分配副本，CLI 夹具、Antigravity 排队、本机模型接口验证通过|
|R15|P0|diffEngine.applyGroupDecision 写完文件一后进程退出会留下半批修改|transactions.commit 与 recover 覆盖源文件、快照和任务。真实进程中断回滚、并发改动冲突回归通过|
|R16|P0|workspaces.decide 审阅后再次编辑副本，旧页面可能确认未看过的版本|收集版本号和内容双检查，过期、重复操作测试通过。已接受任务可生成反向审批|
|R17|P0|diffEngine.applyProposedFileContent 二次提案覆盖旧版本，手改后旧提案无法退出|拒绝覆盖已有提案，允许完整放弃旧提案，保留手改。回归通过|
|R18|P1|App 与 BlockPairView 按相交行定位导致跨块审批，候选和磁盘坐标不同|限制为块内完整差异，提案按旧坐标展示。类型和构建通过，复杂跨块视觉回归仍待补|
|R19|P0|testDiscovery.runDiscoveredTests 空文件和未发现用例可能误报功能通过|识别 Node 空套件、pytest 无用例、缺环境、退出码和过期。真实 Node、pytest 及变更测试通过|
|R20|P1|repairLoop.repairCandidate 测试可能被当作修复目标、无限重试|禁止改目标测试，最多三次，有取消和版本保护。真实失败后复测、上限测试通过|
|R21|P1|aiAnalyzer.runLlmDynamicAnalysis 旧结果晚到或无效 JSON 覆盖缓存|序号、来源、版本及 Zod 结构校验。乱序和非法输出回归通过|
|R22|P1|diffEngine.startWatching 匹配绝对路径中的 build，导致整个工程被跳过|改用相对排除规则。含 build 的临时目录连续写入与移动测试通过|
|R23|P1|scripts/smoke-dev.mjs 代理连接未完全关闭导致验证进程滞留|等待 WebSocket 关闭、回收子进程。复测退出码 0|

遗留事项包括旧快照缺少路径索引时无法反推离线删除、同工程多服务的内存状态竞争、大工程同步扫描及未受系统隔离的脚本。移动和重命名按成对删除与新增处理。详细范围见 [开发计划](DEVELOPMENT_PLAN.md)。
