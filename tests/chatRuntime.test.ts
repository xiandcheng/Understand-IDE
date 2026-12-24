import { affectedBy } from "../web/src/impact.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { ProjectScanner } from "../server/scanner.js";
import { DiffEngine } from "../server/diffEngine.js";
import { AiAnalyzerService } from "../server/aiAnalyzer.js";
import { AntigravityBridge } from "../server/antigravityBridge.js";
import {
  CodexSessions,
  resolveDesktopProject,
} from "../server/codexSessions.js";
import {
  localRuntimes,
  codexCatalog,
  codexSelection,
} from "../server/localOptions.js";
import { chatKind } from "../server/autoRoute.js";
import type { AntigravityTask } from "../server/types.js";

function sample(t: import("node:test").TestContext) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ide 本机 "));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, "orders"));
  fs.mkdirSync(path.join(root, "billing"));
  fs.writeFileSync(path.join(root, "orders", "first.py"), "total = 1");
  fs.writeFileSync(path.join(root, "orders", "next.py"), "total = 2");
  fs.writeFileSync(path.join(root, "billing", "price.py"), "total = 3");
  const scanner = new ProjectScanner(root);
  const make = () =>
    new AntigravityBridge(
      scanner,
      new DiffEngine(scanner),
      new AiAnalyzerService(scanner),
    );
  const bridge = make();
  bridge.updateSettings({ agentProvider: "inbox" });
  return { root, scanner, make, bridge };
}
test("routing separates information, features and explicit paths, and remembers them after restart", async (t) => {
  const { bridge, make } = sample(t);
  assert.equal(chatKind("怎么增加预售功能？"), "ask");
  assert.equal(chatKind("不要修改源码，介绍下流程"), "ask");
  assert.equal(chatKind("这个项目是怎么实现的"), "ask");
  assert.equal(chatKind("当前项目支持哪些功能"), "ask");
  assert.equal(chatKind("Do not edit anything, explain the change"), "ask");
  const root = await bridge.chat("这个项目是做什么的");
  assert.equal(root.kind, "ask");
  assert.equal(root.parentConversationId, undefined);
  const feature = await bridge.chat("增加预售功能");
  assert.equal(feature.kind, "modify");
  assert.equal(feature.parentConversationId, root.conversationId);
  const follow = await bridge.chat("继续补充异常处理");
  assert.equal(feature.conversationId, follow.conversationId);
  const change = await bridge.chat("修改 orders/first.py");
  const other = await bridge.chat("修改 billing/price.py");
  assert.notEqual(other.conversationId, change.conversationId);
  const next = make();
  assert.equal(
    (await next.chat("修改 orders/next.py")).conversationId,
    change.conversationId,
  );
  assert.equal(
    (await next.chat("完善预售功能")).conversationId,
    feature.conversationId,
  );
});
test("native project fork and resume bind new copies and send the selected model to every turn", async (t) => {
  const { root, scanner } = sample(t);
  const cli = path.join(root, "rpc.cjs");
  fs.writeFileSync(
    cli,
    [
      'const rl=require("node:readline").createInterface({input:process.stdin});',
      "const send=m=>console.log(JSON.stringify(m));let created=false;",
      'rl.on("line",line=>{const {id,method,params:p}=JSON.parse(line);if(!id)return;',
      'if(method==="project/list")return send({id,result:{data:[]}});',
      'if(method==="project/create")return send({id,result:{project:{id:"desktop",roots:p.roots}}});',
      'if(method==="thread/metadata/update")return send({id,result:{thread:{projectId:p.projectId}}});',
      'if(method==="thread/fork"&&p.threadId!=="parent")process.exit(3);',
      'if(method==="thread/start")created=true;if(method==="thread/resume"&&(created||!["child","parent"].includes(p.threadId)))process.exit(4);',
      'if(["thread/start","thread/fork","thread/resume"].includes(method))return send({id,result:{cwd:p.cwd,model:p.model,thread:{id:method==="thread/start"?"parent":method==="thread/fork"?"child":p.threadId,forkedFromId:method==="thread/fork"?"parent":undefined}}});',
      'if(method==="turn/start"){',
      "const {cwd,model,sandboxPolicy:s,threadId}=p;",
      'send({id,result:{turn:{id:"turn"}}});',
      'send({method:"item/completed",params:{threadId,item:{type:"agentMessage",text:JSON.stringify([cwd,model,s.type,s.writableRoots,p.approvalPolicy])}}});',
      'return send({method:"turn/completed",params:{threadId,turn:{status:"completed"}}});}',
      "send({id,result:{}});});",
    ].join("\n"),
  );
  const ask: AntigravityTask = {
    mode: "codex",
    conversationId: "project",
    id: "q",
    kind: "ask",
    prompt: "question",
    status: "running",
    createdAt: "",
  };
  const first = path.join(root, "read-only");
  fs.mkdirSync(first);
  const answer = await new CodexSessions(root, scanner.ideDir).run(
    cli,
    ask,
    first,
    "question",
    "default",
  );
  assert.deepEqual(JSON.parse(answer), [
    first,
    "default",
    "readOnly",
    null,
    "never",
  ]);
  assert.equal(ask.codexThreadId, "parent");
  for (const [i, model] of ["first", "other"].entries()) {
    const task: AntigravityTask = {
      mode: "codex",
      conversationId: "folder",
      parentConversationId: "project",
      id: "t",
      kind: "modify",
      prompt: "adjust",
      status: "running",
      createdAt: "",
    };
    task.codexEffort = "medium";
    const cwd = path.join(root, "isolated-" + i);
    fs.mkdirSync(cwd);
    const response = await new CodexSessions(root, scanner.ideDir).run(
      cli,
      task,
      cwd,
      "test",
      model,
    );
    assert.deepEqual(JSON.parse(response), [
      cwd,
      model,
      "workspaceWrite",
      [cwd],
      "never",
    ]);
    assert.equal(task.codexParentId, "parent");
    assert.equal(task.codexProjectId, "desktop");
    assert.equal(task.codexThreadId, "child");
  }
});
test("model catalog hides private entries and CLI receives only one model argument", async (t) => {
  const { bridge, root } = sample(t);
  fs.writeFileSync(
    path.join(root, "models_cache.json"),
    JSON.stringify({
      models: [
        { slug: "test-visible", visibility: "list" },
        { slug: "private", visibility: "hide" },
      ],
    }),
  );
  fs.writeFileSync(path.join(root, "config.toml"), 'model = "test-visible"');
  assert.deepEqual(codexCatalog(root), {
    models: [{ id: "test-visible", name: "test-visible" }],
    defaultModel: "test-visible",
  });
  const file = path.join(root, "cli.cjs");
  fs.writeFileSync(
    file,
    'const args=process.argv;console.log(JSON.stringify([args[args.indexOf("--model")+1],args[args.indexOf("--sandbox")+1]]));',
  );
  bridge.updateSettings({
    agentProvider: "codex",
    codexCommand: file,
    codexModel: "test-visible",
  });
  const reply = await bridge.chat("这个项目是做什么的");
  assert.deepEqual(JSON.parse(reply.responseText || "null"), [
    "test-visible",
    "read-only",
  ]);
});
test("selected Python and Node runtimes execute saved code only in a fresh copy", async (t) => {
  const { root, bridge } = sample(t);
  const runtimes = localRuntimes(root);
  assert.ok(
    runtimes.some(
      (r) => r.kind === "node" && r.isDefault && r.path === process.execPath,
    ),
  );
  const pythonPath = runtimes.find(
    (r) => r.kind === "python" && r.isDefault,
  )?.path;
  assert.ok(pythonPath);
  bridge.updateSettings({ pythonPath, nodePath: process.execPath });
  fs.writeFileSync(
    path.join(root, "test-run.py"),
    'import sys\nprint(sys.executable)\nopen("marker","w").write("only in copy")',
  );
  fs.writeFileSync(
    path.join(root, "example.js"),
    "console.log(process.execPath);process.exitCode=4;",
  );
  const py = await bridge.runBlockTest("test-run.py", undefined, true);
  assert.equal(py.testType, "run");
  assert.equal(py.status, "passed", py.output);
  assert.ok(py.output.toLowerCase().includes(pythonPath.toLowerCase()));
  assert.equal(fs.existsSync(path.join(root, "marker")), false);
  const node = await bridge.runBlockTest("example.js", undefined, true);
  assert.equal(node.status, "failed");
  assert.equal(node.exitCode, 4);
  assert.ok(node.output.includes(process.execPath));
  await assert.rejects(() =>
    bridge.runBlockTest("../test-run.py", undefined, true),
  );
});

test("desktop projects use the exact root and reasoning levels follow the selected model", async (t) => {
  const { root } = sample(t);
  const id = await resolveDesktopProject(
    {
      request: async (method, params) => {
        assert.equal(method, "project/list");
        return "cursor" in params && params.cursor
          ? { data: [{ id: "target", roots: [{ path: root }] }] }
          : {
              data: [
                { id: "unrelated", roots: [{ path: path.dirname(root) }] },
              ],
              nextCursor: "page-2",
            };
      },
    },
    root,
  );
  assert.equal(id, "target");
  fs.writeFileSync(
    path.join(root, "config.toml"),
    'model = "m"\nmodel_reasoning_effort = "high"',
  );
  fs.writeFileSync(
    path.join(root, "models_cache.json"),
    JSON.stringify({
      models: [
        {
          slug: "m",
          supported_reasoning_levels: [{ effort: "low" }, { effort: "high" }],
        },
        {
          slug: "other",
          default_reasoning_level: "medium",
          supported_reasoning_levels: [{ effort: "medium" }],
        },
      ],
    }),
  );
  const catalog = codexCatalog(root);
  assert.equal(codexSelection({}, catalog).effort, "high");
  assert.equal(codexSelection({ codexEffort: "low" }, catalog).effort, "low");
  assert.equal(
    codexSelection({ codexModel: "other", codexEffort: "high" }, catalog)
      .effort,
    "medium",
  );
});

test("cancel stops an individual Codex task, releases the queue, and preserves the original project", async (t) => {
  const { root, bridge } = sample(t);
  const file = path.join(root, "slow.cjs");
  fs.writeFileSync(file, "setInterval(()=>{},1000);");
  bridge.updateSettings({ agentProvider: "codex", codexCommand: file });
  const turn = bridge.chat("修改 orders/first.py");
  await new Promise((resolve) => setTimeout(resolve, 150));
  const task = bridge.getTasks()[0];
  assert.equal(task.status, "running");
  assert.equal(bridge.cancelCodex(task.id), true);
  assert.equal((await turn).status, "cancelled");
  assert.equal(bridge.cancelCodex(task.id), false);
  assert.equal(
    fs.readFileSync(path.join(root, "orders", "first.py"), "utf8"),
    "total = 1",
  );
  bridge.updateSettings({ agentProvider: "inbox" });
  assert.equal((await bridge.chat("修改 orders/next.py")).status, "queued");
});
test("evidence becomes stale after subsequent source changes and across restarts", async (t) => {
  const { root, bridge, make } = sample(t);
  fs.writeFileSync(path.join(root, "a.js"), "module.exports=3;");
  fs.writeFileSync(
    path.join(root, "a.test.js"),
    'require("node:test")("check",()=>require("node:assert").equal(require("./a.js"),3));',
  );
  const result = await bridge.runBlockTest("a.js");
  assert.equal(result.testType, "unit");
  assert.equal(bridge.getTestResults()[0].status, "passed", result.output);
  fs.appendFileSync(path.join(root, "a.test.js"), "\n// new contract");
  assert.equal(bridge.getTestResults()[0].status, "stale");
  assert.equal(make().getTestResults()[0].passed, false);
});
test("change impact follows direct and indirect imports without duplicating cyclic links", () => {
  const edges = [
    { from: "ui", to: "api" },
    { from: "api", to: "service" },
    { from: "test", to: "service" },
    { from: "service", to: "ui" },
    { from: "test", to: "api" },
  ];
  assert.deepEqual(
    affectedBy(["service"], edges).map((v) => [v.file, v.depth]),
    [
      ["api", 1],
      ["test", 1],
      ["ui", 2],
    ],
  );
});

test("reopening the IDE reconciles the project chat with final review decisions", async (t) => {
  const { bridge, make } = sample(t);
  const task = await bridge.chat("修改 orders/first.py");
  assert.ok(task.workspaceId);
  const copy = bridge.workspaces.get(task.workspaceId);
  fs.writeFileSync(path.join(copy.root, "orders", "first.py"), "total=10");
  const reviewed = bridge.workspaces.collect(copy.id);
  bridge.workspaces.decide(copy.id, reviewed.revision, "accept");
  const restored = make()
    .getTasks()
    .find((row) => row.id === task.id);
  assert.equal(restored?.reviewState, "accepted");
  assert.deepEqual(restored?.changedPaths, ["orders/first.py"]);
});

test("retrying pytest with another local environment leaves the saved interpreter untouched", async (t) => {
  const { root, bridge, make } = sample(t);
  const alternate = localRuntimes(root).find(
    (r) => r.kind === "python" && r.hasPytest,
  );
  assert.ok(alternate, "test environment requires pytest");
  const missing = path.join(root, "missing-python");
  bridge.updateSettings({ pythonPath: missing });
  fs.writeFileSync(
    path.join(root, "test_retry.py"),
    "def test_ok():\n    assert 3 + 4 == 7\n",
  );
  assert.equal(
    (await bridge.runBlockTest("test_retry.py")).status,
    "environment-missing",
  );
  const result = await bridge.runBlockTest(
    "test_retry.py",
    undefined,
    false,
    alternate.path,
  );
  assert.equal(result.status, "passed", result.output);
  assert.equal(bridge.getSettings().pythonPath, missing);
  assert.equal(make().getSettings().pythonPath, missing);
});
