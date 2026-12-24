# Understand-IDE · Codex 协作与项目建立规范（AGENTS.md）

本仓库提供 **Understand-IDE**（PyCharm 风格网页版代码理解与多智能体协作工作台）。当你以 **Codex** 身份为任意目标项目建立索引、分析代码或修改逻辑时，请严格遵循以下约定：

---

## 一、目标项目数据存放位置（兼容 Understand-Anything）

- 优先检测 `<PROJECT_DIR>/.understand-anything/`，若存在则将数据写入 `<PROJECT_DIR>/.understand-anything/ide/`；
- 否则统一写入 `<PROJECT_DIR>/.ua/ide/`：
  - `meanings.json`：每个文件夹与核心文件的多语言含义（参考 `prompts/project-meanings.md`）。
  - `overview.json`：项目整体思路框架（分层架构、核心运行链路、技术栈）。
  - `analysis/` 保留旧版分析。新增按需结果存放于 `insights/`，由工作台管理。

## 二、项目初始化和按需分析

1. 初始化、打开、切换语言和保存只更新本地结构。代码块连续覆盖源码，较长函数按逻辑分段。文件夹和文件思维图取自目录树、静态依赖和代码块。不要初始化逐块解释或批量生成文字分析。
2. 用户点击「分析代码块」后只解释选中片段的参数、步骤和输出。点击「文件思路」后只总结该文件的整体流程。遵循 `prompts/chunk-and-explain.md` 中对应模式和本次任务的交接路径。
3. 修改任务使用独立副本，只提交一份整体思路。在「变更整体思路」查看说明，使用「版本映照」核对源码及候选内容，保留审批与恢复记录。未经用户要求不推送。

## 三、启动 Understand-IDE

```powershell
# 对当前项目或任意目标项目启动
node "<UNDERSTAND_IDE_ROOT>/bin/launch.mjs" "<PROJECT_DIR>" --port 4178
```
