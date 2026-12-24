import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { ProjectScanner } from "../server/scanner.js";
import { DiffEngine } from "../server/diffEngine.js";
import { AiAnalyzerService } from "../server/aiAnalyzer.js";
import { AntigravityBridge } from "../server/antigravityBridge.js";

function fixture(t: test.TestContext) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "项目对话 "));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const file of [
    "main.py",
    "core/nested/a.py",
    "core/b.py",
    "services/b.py",
  ]) {
    const dest = path.join(root, file);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, "x=1");
  }
  const scanner = new ProjectScanner(root);
  const make = () =>
    new AntigravityBridge(
      scanner,
      new DiffEngine(scanner),
      new AiAnalyzerService(scanner),
    );
  const bridge = make();
  bridge.updateSettings({ agentProvider: "inbox" });
  return { bridge, make, root };
}

test("folder conversations retain parent and sibling context across restarts but never mix unrelated folders", async (t) => {
  const { bridge, make } = fixture(t);
  const parent = await bridge.dispatchTask({
    kind: "command",
    prompt: "project-instruction",
  });
  const first = await bridge.dispatchTask({
    kind: "modify",
    filePath: "core/nested/a.py",
    prompt: "core-only",
  });
  const other = await bridge.dispatchTask({
    kind: "modify",
    filePath: "services/b.py",
    prompt: "services-secret",
  });
  const next = make();
  const second = await next.dispatchTask({
    kind: "optimize",
    filePath: "core/b.py",
    prompt: "followup",
  });
  const add = await next.dispatchTask({
    kind: "modify",
    branchFolder: "core",
    prompt: "add file",
  });
  assert.equal(first.parentConversationId, parent.conversationId);
  assert.equal(first.branchFolder, "core");
  assert.ok(first.conversationId);
  assert.equal(second.conversationId, first.conversationId);
  assert.equal(add.conversationId, first.conversationId);
  assert.notEqual(other.conversationId, first.conversationId);
  assert.notEqual(first.workspaceId, second.workspaceId);
  assert.ok(add.workspaceId);
  const context = next.workspaces.get(add.workspaceId).output ?? "";
  assert.match(context, /project-instruction/);
  assert.match(context, /core-only/);
  assert.match(context, /followup/);
  assert.doesNotMatch(context, /services-secret/);
  await assert.rejects(() =>
    next.dispatchTask({
      kind: "modify",
      filePath: "core/b.py",
      branchFolder: "services",
      prompt: "bad",
    }),
  );
  await assert.rejects(() =>
    next.dispatchTask({
      kind: "command",
      branchFolder: "../core",
      prompt: "bad",
    }),
  );
  const another = fixture(t);
  assert.notEqual(
    (
      await another.bridge.dispatchTask({
        kind: "modify",
        branchFolder: "core",
        prompt: "new",
      })
    ).conversationId,
    first.conversationId,
  );
});

test("simultaneous CLI requests within one branch receive ordered prior replies", async (t) => {
  const { root, bridge } = fixture(t);
  const cli = path.join(root, "fixture.mjs");
  fs.writeFileSync(
    cli,
    'let data="";for await(const chunk of process.stdin)data+=chunk;console.log(data.includes("first-turn")&&data.includes("new-turn")&&data.includes("previous-response")?"resumed":"previous-response");',
  );
  bridge.updateSettings({ agentProvider: "codex", codexCommand: cli });
  const [a, b] = await Promise.all(
    ["first-turn", "new-turn"].map((prompt) =>
      bridge.dispatchTask({ kind: "modify", filePath: "core/b.py", prompt }),
    ),
  );
  assert.equal(a.conversationId, b.conversationId);
  assert.match(b.responseText ?? "", /resumed/);
});
