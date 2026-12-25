import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { spawn, execFileSync, spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import { once } from "node:events";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "Understand 便携验证 "));
const portable = path.join(root, "portable");
const project = path.join(root, "中文 project");
if (process.argv.includes("--zip")) {
  fs.mkdirSync(portable);
  execFileSync(
    "python",
    [
      "-m",
      "zipfile",
      "-e",
      fileURLToPath(new URL("../dist/standalone.zip", import.meta.url)),
      portable,
    ],
    { windowsHide: true },
  );
} else
  fs.cpSync(new URL("../dist/standalone", import.meta.url), portable, {
    recursive: true,
  });
fs.mkdirSync(project);
fs.writeFileSync(
  path.join(project, "sample.py"),
  "def add(a,b):\n    return a+b\n",
);
assert.equal(fs.existsSync(path.join(portable, "node_modules")), false);
if (process.platform === "win32" && process.argv.includes("--zip")) {
  const check = spawnSync(
    path.join(portable, "Understand-IDE.exe"),
    ["--smoke", project],
    { windowsHide: true, timeout: 40000 },
  );
  assert.equal(
    check.status,
    0,
    String(check.error ?? "Windows launcher verification failed"),
  );
  console.log(
    "PASS Windows launcher: bundled runtime, isolated startup, ephemeral port and authenticated API",
  );
}
const probe = net.createServer();
probe.listen(0, "127.0.0.1");
await once(probe, "listening");
const port = probe.address().port;
await new Promise((resolve) => probe.close(resolve));
const token = randomUUID();
const codexHome = path.join(root, "local-client");
fs.mkdirSync(codexHome);
fs.writeFileSync(
  path.join(codexHome, "models_cache.json"),
  JSON.stringify({
    models: [
      {
        slug: "fixture-text",
        display_name: "Fixture text",
        supported_reasoning_levels: [{ effort: "low" }, { effort: "medium" }],
        visibility: "list",
      },
      { slug: "hidden", visibility: "hide" },
    ],
  }),
);
const child = spawn(
  process.execPath,
  [
    path.join(portable, "bin/launch.mjs"),
    project,
    "--port",
    String(port),
    "--token",
  ],
  {
    cwd: portable,
    env: {
      ...process.env,
      CODEX_HOME: codexHome,
      UNDERSTAND_ACCESS_TOKEN: token,
      UNDERSTAND_LLM_API_KEY: "",
      UNDERSTAND_LLM_BASE_URL: "",
      UNDERSTAND_AGENT_PROVIDER: "inbox",
    },
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  },
);
let logs = "";
child.stdout.on("data", (d) => (logs += d));
child.stderr.on("data", (d) => (logs += d));
const base = `http://127.0.0.1:${port}`;
const fetch = (url, options = {}) =>
  globalThis.fetch(url, {
    ...options,
    headers: { ...options.headers, "x-understand-token": token },
  });
const post = (url, data) =>
  fetch(base + url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
try {
  let ready = false;
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(base + "/api/status")).ok) {
        ready = true;
        break;
      }
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.ok(ready, logs);
  const duplicate = spawnSync(
    process.execPath,
    [path.join(portable, "bin/launch.mjs"), project, "--port", "0"],
    { cwd: portable, windowsHide: true, timeout: 7000, encoding: "utf8" },
  );
  assert.equal(duplicate.status, 1, duplicate.stderr);
  assert.match(duplicate.stderr, /项目已有运行中的 Understand-IDE 服务/);
  assert.equal((await fetch(base + "/api/status")).status, 200);
  assert.equal((await globalThis.fetch(base + "/api/status")).status, 401);
  assert.equal(
    (
      await fetch(base + "/api/status", {
        headers: { origin: "http://not-local.invalid" },
      })
    ).status,
    403,
  );
  assert.match(await (await fetch(base)).text(), /<html/);
  const detail = await (await fetch(base + "/api/file?path=sample.py")).json();
  assert.deepEqual(detail.explanations, {});
  assert.equal(
    (await post("/api/diffs/demo", { filePath: "sample.py" })).status,
    404,
  );
  assert.equal(detail.content, "def add(a,b):\n    return a+b\n");
  assert.equal(
    (await post("/api/diffs/reject", { filePath: "sample.py" })).status,
    400,
  );
  const response = await post("/api/agent/apply-patch", {
    filePath: "sample.py",
    newContent: "def add(a,b):\n    return a-b\n",
  });
  assert.equal(response.status, 200);
  const { diffs } = await response.json();
  assert.equal(diffs.length, 1);
  assert.equal(
    fs.readFileSync(path.join(project, "sample.py"), "utf8"),
    detail.content,
  );
  assert.equal(
    (
      await post("/api/diffs/accept", {
        filePath: "sample.py",
        diffId: diffs[0].id,
      })
    ).status,
    200,
  );
  assert.match(fs.readFileSync(path.join(project, "sample.py"), "utf8"), /a-b/);
  assert.equal(
    (
      await post("/api/diffs/accept", {
        filePath: "sample.py",
        diffId: diffs[0].id,
      })
    ).status,
    409,
  );
  assert.equal(
    (
      await post("/api/file/save", {
        path: "sample.py",
        content: "overwrite",
        baseContent: detail.content,
      })
    ).status,
    409,
  );
  assert.equal(
    (await post("/api/settings", { agentProvider: "inbox" })).status,
    200,
  );
  const created = await (
    await post("/api/antigravity/send", {
      kind: "modify",
      prompt: "isolated task",
      filePath: "sample.py",
    })
  ).json();
  assert.equal(created.status, "queued");
  assert.ok(created.workspaceId);
  let workspaces = await (await fetch(base + "/api/workspaces")).json();
  const workspace = workspaces.find((t) => t.id === created.workspaceId);
  assert.ok(workspace);
  fs.writeFileSync(
    path.join(workspace.root, "sample.py"),
    "def add(a,b):\n    return a+b\n",
  );
  fs.writeFileSync(
    path.join(workspace.root, ".ua", "ide", "change-plan.txt"),
    "调整计算并分离常量",
  );
  fs.writeFileSync(path.join(workspace.root, "added.py"), "value=1\n");
  const review = await (
    await post(`/api/workspaces/${workspace.id}/collect`, {})
  ).json();
  assert.equal(review.changes.length, 2);
  const summaries = await (
    await fetch(base + "/api/workspaces?summary=1")
  ).json();
  assert.equal(
    summaries.find((w) => w.id === workspace.id).rationale,
    "调整计算并分离常量",
  );
  const noTests = await (
    await post(`/api/workspaces/${workspace.id}/test`, {
      filePath: "sample.py",
    })
  ).json();
  assert.equal(noTests.status, "no-tests");
  assert.match(fs.readFileSync(path.join(project, "sample.py"), "utf8"), /a-b/);
  assert.equal(
    (
      await post(`/api/workspaces/${workspace.id}/decision`, {
        action: "accept",
        revision: review.revision,
      })
    ).status,
    200,
  );
  assert.match(
    fs.readFileSync(path.join(project, "sample.py"), "utf8"),
    /a\+b/,
  );
  assert.equal(fs.existsSync(path.join(project, "added.py")), true);
  assert.equal(
    (
      await post(`/api/workspaces/${workspace.id}/decision`, {
        action: "accept",
        revision: review.revision,
      })
    ).status,
    409,
  );
  const socket = new WebSocket(`ws://127.0.0.1:${port}/ws?token=${token}`);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.close();
      reject(new Error("WebSocket timeout"));
    }, 3000);
    socket.onmessage = (event) => {
      clearTimeout(timer);
      assert.equal(JSON.parse(event.data).event, "status");
      socket.close();
      resolve();
    };
    socket.onerror = reject;
  });
  if (process.argv.includes("--browser")) {
    for (const rel of [
      "core/first.py",
      "core/second.py",
      "services/other.py",
    ]) {
      const file = path.join(project, rel);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, "x = 1");
    }
    const { chromium } = await import("playwright-core");
    const browser = await chromium.launch({
      channel: "chrome",
      headless: true,
    });
    try {
      const page = await browser.newPage({
        viewport: { width: 1440, height: 900 },
      });
      page.setDefaultTimeout(6000);
      const errors = [];
      page.on("pageerror", (error) => errors.push(String(error)));
      try {
        await page.goto(base + "/?token=" + token);
        await page
          .getByRole("button", { name: /^sample\.py/ })
          .first()
          .click();
        const mode = page.getByLabel("阅读模式");
        await mode.waitFor();
        const click = async (name) =>
          page.getByRole("button", { name, exact: true }).first().click();
        const card = page.locator(".code-block-card").first();
        const popover = page.locator('[aria-label="代码块功能解释浮窗"]');
        await card.hover();
        await page.waitForTimeout(1150);
        assert.equal(await popover.count(), 0);
        assert.equal(await page.getByText(/模拟 Diff|变更队列/).count(), 0);
        await click("切换主题");
        assert.equal(
          await page.locator("html").getAttribute("data-theme"),
          "night",
        );
        await click("切换主题");
        const sky = page.locator("canvas.starfield");
        assert.ok(await sky.isVisible());
        const frame = () => sky.evaluate((c) => c.toDataURL());
        const before = await frame();
        await page.waitForTimeout(350);
        assert.notEqual(before === (await frame()), true);
        await page.emulateMedia({ reducedMotion: "reduce" });
        await page.waitForTimeout(200);
        const still = await frame();
        await page.waitForTimeout(200);
        assert.equal(still === (await frame()), true);
        await page.emulateMedia({ reducedMotion: "no-preference" });
        await click("core 思维图");
        await page
          .getByLabel("目录思维图")
          .locator(".map-node")
          .filter({ hasText: "first.py" })
          .click();
        await page
          .getByLabel("文件思维图")
          .locator(".map-node")
          .first()
          .click();
        await mode.waitFor();
        await click("sample.py 思维图");
        await page
          .getByLabel("文件思维图")
          .locator(".map-node")
          .first()
          .click();
        await card.getByText("分析代码块").waitFor();
        assert.equal(
          await page.locator("option").filter({ hasText: "视角" }).count(),
          0,
        );
        await page
          .getByRole("button", { name: "整体框架图", exact: true })
          .click();
        await page
          .getByText(/整体架构框架图/)
          .first()
          .waitFor();
        const tasksBeforeSync = (
          await (await fetch(base + "/api/antigravity/tasks")).json()
        ).tasks.length;
        await click("项目分析");
        const analysis = page.getByRole("dialog", { name: "项目分析" });
        await analysis.getByText("开始分析", { exact: true }).waitFor();
        await analysis.getByRole("button", { name: /深度/ }).click();
        await analysis.getByText(/将发送/).waitFor();
        await analysis.getByRole("button", { name: /极速/ }).click();
        await analysis.getByRole("button", { name: "更新本地索引" }).click();
        await page.getByText("本地结构已更新", { exact: true }).waitFor();
        await analysis.getByRole("button", { name: "用量记录" }).click();
        await analysis
          .getByText("已上报 Token", { exact: false })
          .first()
          .waitFor();
        await page.keyboard.press("Escape");
        await analysis.waitFor({ state: "hidden" });
        await page.getByRole("button", { name: "更新思路图" }).click();
        await page.getByText(/已更新项目、目录和文件思路图/).waitFor();
        assert.deepEqual(
          (await (await fetch(base + "/api/overview")).json()).pendingPaths,
          [],
        );
        assert.equal(
          (await (await fetch(base + "/api/antigravity/tasks")).json()).tasks
            .length,
          tasksBeforeSync,
        );
        assert.equal(
          await page.getByText("项目整体思路框架", { exact: true }).count(),
          0,
        );
        await page
          .getByRole("button", { name: "代码结构", exact: true })
          .click();
        await page.getByRole("button", { name: "当前 Agent" }).click();
        const preferences = page.getByRole("dialog", { name: "Agent 设置" });
        assert.match(await preferences.innerText(), /尚未分析/);
        assert.match(await preferences.innerText(), /本地队列/);
        assert.equal(await preferences.locator("input:visible").count(), 0);
        await preferences.getByText("高级设置").click();
        await preferences.getByLabel("派发方式").selectOption("codex");
        const model = preferences.getByLabel("Codex 模型", { exact: true });
        await model.selectOption("fixture-text");
        assert.equal(await model.locator("option").count(), 2);
        await preferences.getByLabel("思考程度").selectOption("medium");
        const interpreter = preferences.getByLabel("Python 环境");
        await interpreter.selectOption({ index: 1 });
        const chosen = await interpreter.inputValue();
        assert.ok(chosen);
        await preferences.getByLabel("派发方式").selectOption("inbox");
        await preferences
          .getByRole("button", { name: "保存", exact: true })
          .click();
        await preferences.waitFor({ state: "hidden" });
        const settings = await (await fetch(base + "/api/settings")).json();
        assert.equal(settings.codexModel, "fixture-text");
        assert.equal(settings.pythonPath, chosen);
        assert.equal(settings.codexEffort, "medium");
        assert.equal(
          (await post("/api/settings", { codexEffort: "high" })).status,
          400,
        );
        assert.equal((await post("/api/terminal-ticket", {})).status, 403);
        assert.equal(
          (
            await post("/api/antigravity/test", {
              filePath: "sample.py",
              pythonOnce: path.join(root, "unknown.exe"),
            })
          ).status,
          400,
        );
        const terminal = page.getByRole("region", { name: "项目终端" });
        // WebSocket "open" precedes PowerShell startup on fresh Windows runners.
        let shellOutput = "";
        page.on("websocket", (socket) => {
          if (!socket.url().includes("/ws?terminal=")) return;
          socket.on("framereceived", ({ payload }) => {
            shellOutput = (shellOutput + payload.toString()).slice(-2048);
          });
        });
        const screenText = () =>
          shellOutput
            .replace(/\x1b\][^\x07]*\x07/g, "")
            .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")
            .trim();
        await page
          .getByRole("button", { name: "终端", exact: true })
          .first()
          .click();
        await terminal.locator(".xterm-screen").waitFor();
        await terminal.getByText("已连接", { exact: true }).waitFor();
        if (process.platform === "win32") {
          for (let poll = 0; poll < 240 && !screenText().endsWith(">"); poll++)
            await page.waitForTimeout(125);
          assert.ok(
            screenText().endsWith(">"),
            "PowerShell prompt unavailable: " + screenText(),
          );
        }
        const marker = path.join(project, "terminal-marker.txt");
        await terminal.locator(".xterm-screen").click();
        await page.keyboard.type("echo IDE_PTY_READY > terminal-marker.txt", {
          delay: 15,
        });
        await page.keyboard.press("Enter");
        for (let poll = 0; poll < 80 && !fs.existsSync(marker); poll++)
          await page.waitForTimeout(125);
        assert.ok(
          fs.existsSync(marker),
          "Test command did not create its marker: " + screenText(),
        );
        assert.match(
          fs.readFileSync(marker).toString().replaceAll("\0", ""),
          /IDE_PTY_READY/,
        );
        await terminal.getByRole("button", { name: "关闭终端" }).click();
        fs.unlinkSync(marker);
        assert.equal(
          (
            await post("/api/settings", {
              nodePath: path.join(root, "unlisted.exe"),
            })
          ).status,
          400,
        );
        assert.equal(
          (await post("/api/settings", { codexModel: "--invalid option" }))
            .status,
          400,
        );
        for (const name of ["parallel", "text", "flow"]) {
          await mode.selectOption(name);
          await page.locator(".reader article").first().waitFor();
        }
        await page
          .getByText(/个人笔记/)
          .first()
          .click();
        await page.locator(".reader textarea").first().fill("阅读验证");
        const editor = page.getByLabel("源码编辑器", { exact: true });
        async function openEditor() {
          await mode.selectOption("edit");
          // Draft and source are populated by the editor's effect after mount.
          await editor.waitFor();
          await page.waitForFunction(() =>
            Boolean(
              document.querySelector('textarea[aria-label="源码编辑器"]')
                ?.value,
            ),
          );
        }
        await openEditor();
        assert.match(await editor.inputValue(), /a\+b/);
        await editor.fill("def add(a,b):\n    return a+b+0\n");
        await mode.selectOption("text");
        assert.equal(
          await page.locator(".reader textarea").first().inputValue(),
          "阅读验证",
        );
        await openEditor();
        assert.match(await editor.inputValue(), /a\+b\+0/);
        assert.equal(
          fs.readFileSync(path.join(project, "sample.py"), "utf8"),
          detail.content,
        );
        await page.getByRole("button", { name: /独立工作区/ }).click();
        await page.getByText(/副本目录/).waitFor();
        await page.getByRole("button", { name: "生成恢复提案" }).click();
        await page.getByRole("button", { name: "接受全部 2 个文件" }).waitFor();
        await page.getByRole("button", { name: "拒绝任务" }).click();
        await page.getByText(/操作完成 · reject/).waitFor();
        assert.equal(
          fs.readFileSync(path.join(project, "sample.py"), "utf8"),
          detail.content,
        );
        await page.getByRole("button", { name: "关闭工作区审阅" }).click();
        await page
          .getByRole("button", { name: /项目对话/ })
          .first()
          .click();
        assert.equal(
          await page.getByRole("navigation", { name: "项目对话分支" }).count(),
          0,
        );
        const chat = page.getByRole("log", { name: "项目消息" });
        const send = async (text) => {
          await page.getByLabel("项目消息输入").fill(text);
          await page.getByRole("button", { name: "发送请求" }).click();
          await chat.getByText(text, { exact: true }).waitFor();
          await page.waitForFunction(
            () =>
              document.querySelector('[aria-label="项目消息输入"]')?.value ===
              "",
          );
        };
        await send("这个项目是做什么的？");
        await send("修改 core/first.py 的校验");
        await page
          .locator("aside")
          .getByRole("button", { name: /^other\.py/ })
          .first()
          .click();
        await chat.getByText("修改 core/first.py 的校验").waitFor();
        await send("修改 core/second.py 的逻辑");
        await send("继续增加错误处理");
        await send("修改 services/other.py");
        assert.equal(await chat.getByText("这个项目是做什么的？").count(), 1);
        const userTurns = (
          await (await fetch(base + "/api/antigravity/tasks")).json()
        ).tasks.filter((t) => t.autoRouted);
        assert.equal(
          userTurns.find((t) => t.prompt.includes("做什么")).kind,
          "ask",
        );
        assert.equal(userTurns[0].branchFolder, "services");
        assert.equal(
          (await post("/api/chat", { prompt: "test", branchFolder: "core" }))
            .status,
          400,
        );
        const turns = (
          await (await fetch(base + "/api/antigravity/tasks")).json()
        ).tasks.filter((t) => t.branchFolder === "core");
        assert.equal(turns.length, 3);
        assert.equal(new Set(turns.map((t) => t.conversationId)).size, 1);
        assert.equal(new Set(turns.map((t) => t.workspaceId)).size, 3);
        await page
          .getByRole("button", { name: "调整侧栏宽度" })
          .press("ArrowRight");
        await page.getByRole("button", { name: "专注", exact: true }).click();
        await page.setViewportSize({ width: 390, height: 844 });
        await page.getByRole("button", { name: "退出专注" }).click();
        await page.getByTitle("项目结构与文件含义").click();
        await click("core 思维图");
        await page.locator(".map-frame[data-stack=true]").waitFor();
        assert.equal(await page.locator(".explorer").isVisible(), false);
        await click("代码结构");
        await page.setViewportSize({ width: 1440, height: 900 });
        await click("sample.py");
        await page.mouse.move(0, 0);
        await card.getByText("分析代码块").click();
        await card.getByText("等待回传").waitFor();
        const deliver = async (answer) => {
          const current = await (await fetch(base + "/api/workspaces")).json();
          const copy = current.find(
            (t) =>
              t.status === "queued" &&
              t.output?.includes("insight.json") &&
              !fs.existsSync(path.join(t.root, ".ua", "ide", "insight.json")),
          );
          assert.ok(copy);
          fs.writeFileSync(
            path.join(copy.root, ".ua", "ide", "insight.json"),
            JSON.stringify(answer),
          );
        };
        const summary = {
          title: "加法验证",
          summary: "返回两个数字的和",
          steps: ["相加并返回"],
        };
        await deliver({
          ...summary,
          paramFlow: [],
          outputFlow: {
            returnType: "int",
            description: "和",
            destination: "调用者",
            sideEffects: [],
          },
        });
        await page.mouse.move(0, 0);
        await card.getByText("查看分析").waitFor({ timeout: 9500 });
        await card.hover();
        await page.waitForTimeout(650);
        assert.equal(await popover.count(), 0);
        await popover.waitFor({ timeout: 1200 });
        assert.match(await popover.innerText(), /返回两个数字的和/);
        await page.keyboard.press("Escape");
        await click("文件思路");
        await page.locator("header.topbar").getByText("等待回传").waitFor();
        await deliver(summary);
        await page
          .locator("header.topbar")
          .getByText("文件思路")
          .waitFor({ timeout: 9500 });
        await page
          .getByRole("dialog", { name: "文件整体思路" })
          .getByText(summary.summary)
          .waitFor();
        await page.keyboard.press("Escape");
        const beforeSave = await (
          await fetch(base + "/api/antigravity/tasks")
        ).json();
        const saved = await post("/api/file/save-and-analyze", {
          path: "sample.py",
          content: detail.content + "# edited\n",
          baseContent: detail.content,
          rationale: "补充调用说明",
        });
        assert.equal(saved.status, 200);
        const afterSave = await (
          await fetch(base + "/api/antigravity/tasks")
        ).json();
        assert.equal(beforeSave.tasks.length, afterSave.tasks.length);
        const updated = await (
          await fetch(base + "/api/file?path=sample.py")
        ).json();
        assert.deepEqual(updated.explanations, {});
        assert.equal(updated.fileIdea, undefined);
        await click("变更整体思路");
        await page.locator(".change-plan").getByText("补充调用说明").waitFor();
        await click("运行当前文件");
        await page
          .getByText(/运行文件：passed/)
          .first()
          .waitFor();
        const recent = (
          await (await fetch(base + "/api/antigravity/tasks")).json()
        ).tests[0];
        assert.equal(recent.testType, "run");
        assert.ok(recent.command.includes(JSON.stringify(chosen)));
        await page.goto(base + "/?view=framework&token=" + token);
        await click("项目分析");
        await analysis
          .getByRole("button", { name: "开始分析", exact: true })
          .click();
        await analysis.getByText(/已交给独立工作区/).waitFor();
        const task = (
          await (await fetch(base + "/api/antigravity/tasks")).json()
        ).tasks[0];
        assert.equal(task.kind, "analyze");
        const taskDir = path.join(
          project,
          ".ua",
          "ide",
          "workspaces",
          task.workspaceId,
          "project",
          ".ua",
          "ide",
        );
        fs.mkdirSync(taskDir, { recursive: true });
        fs.writeFileSync(
          path.join(taskDir, "insight.json"),
          JSON.stringify({
            summary: "结构样例",
            flows: [
              {
                title: "样例路径",
                steps: ["核对加法"],
                keyFiles: ["sample.py"],
              },
            ],
          }),
        );
        await click("收集结果");
        await analysis.getByText("结构样例").waitFor();
        await analysis.getByRole("button", { name: /样例路径/ }).click();
        await page
          .locator(".map-flow-summary")
          .filter({ hasText: "核对加法" })
          .waitFor();
        await page.reload();
        await page.getByRole("button", { name: /AI · 样例路径/ }).waitFor();
        assert.deepEqual(errors, []);
        console.log(
          "PASS Chrome: project analysis modes, local index, usage, themes, folder and file mind maps, opt-in analysis, hover delay, file insights, automatic routing, one project chat, Codex model and reasoning mapping, interactive terminal, manual map sync, local runtime, graph, token, file tree, reading modes, personal notes, draft retention, review, resize, focus",
        );
      } catch (error) {
        console.error(
          errors,
          (await page.locator("body").innerText()).slice(0, 1200),
        );
        throw error;
      }
    } finally {
      await browser.close();
    }
  }
  console.log(
    "PASS standalone: isolated no-node_modules startup, HTML, file API, explicit review scope, proposal isolation, accept, stale conflict, save conflict, workspace queue/collect/multi-file review/test, WebSocket",
  );
} finally {
  if (child.exitCode === null && child.signalCode === null) {
    const done = once(child, "exit");
    child.kill();
    await done;
  }
  assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
  fs.rmSync(root, { recursive: true, force: true });
}
