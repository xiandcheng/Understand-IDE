import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { ProjectScanner } from "../server/scanner.js";
import { DiffEngine } from "../server/diffEngine.js";
import { AiAnalyzerService } from "../server/aiAnalyzer.js";
import { AntigravityBridge } from "../server/antigravityBridge.js";
import { parseCodeBlocks } from "../server/blockParser.js";
import { Insights } from "../server/insights.js";

const summary = {
  title: "入口",
  summary: "计算订单",
  steps: ["读取参数", "返回结果"],
};
const blockResult = {
  ...summary,
  paramFlow: [],
  outputFlow: {
    returnType: "int",
    description: "返回数字",
    destination: "调用方",
    sideEffects: [],
  },
};
test("analysis is opt-in, scoped, deduplicated, persistent and invalidated by source or language", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ide-insight-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const filePath = "app.py";
  const content =
    "def total():\n    return 10\n\ndef unrelated():\n    return 12345\n";
  fs.writeFileSync(path.join(root, filePath), content);
  const scanner = new ProjectScanner(root);
  const bridge = new AntigravityBridge(
    scanner,
    new DiffEngine(scanner),
    new AiAnalyzerService(scanner),
  );
  const insights = new Insights(scanner, bridge);
  const scope = {
    filePath,
    content,
    lang: "zh" as const,
    blocks: parseCodeBlocks(content, "python", filePath),
  };
  const block = scope.blocks[0];
  assert.ok(block && !block.code.includes("unrelated"));
  const requests: string[] = [];
  let answer: unknown = blockResult;
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    requests.push(body);
    res.end(
      JSON.stringify({
        choices: [{ message: { content: JSON.stringify(answer) } }],
      }),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const address = server.address();
  assert.ok(address && typeof address === "object");
  bridge.updateSettings({
    agentProvider: "llm-api",
    llmBaseUrl: "http://127.0.0.1:" + address.port,
    llmApiKey: "fixture",
  });
  assert.deepEqual(insights.read(scope).explanations, {});
  assert.equal(requests.length, 0);
  await Promise.all([
    insights.request(scope, block),
    insights.request(scope, block),
  ]);
  await insights.request(scope, block);
  assert.equal(requests.length, 1);
  assert.doesNotMatch(requests[0], /unrelated/);
  assert.equal(
    insights.read(scope).explanations[block.id].title,
    summary.title,
  );
  assert.ok(!insights.read(scope).fileIdea);
  answer = summary;
  await insights.request(scope);
  assert.equal(requests.length, 2);
  assert.match(requests[1], /unrelated/);
  const loaded = new Insights(scanner, bridge).read(scope);
  assert.equal(loaded.fileIdea?.summary, summary.summary);
  assert.equal(Object.keys(loaded.explanations).length, 1);
  assert.deepEqual(
    insights.read({ ...scope, content: content + "# edited" }).explanations,
    {},
  );
  const other = { ...scope, lang: "ja" as const };
  assert.ok(!insights.read(other).fileIdea);
  await assert.rejects(insights.request(other, block), /格式无效/);
  assert.deepEqual(insights.read(other).explanations, {});
  bridge.updateSettings({ agentProvider: "inbox" });
  assert.equal((await insights.request(other)).status, "queued");
  const id = insights.read(other).pendingInsights.file;
  assert.ok(id);
  const copy = new ProjectScanner(bridge.workspaces.get(id).root);
  fs.writeFileSync(
    path.join(copy.ideDir, "insight.json"),
    JSON.stringify(summary),
  );
  assert.equal(insights.read(other).fileIdea?.title, summary.title);
});

for (const provider of ["codex", "claude"] as const) {
  test(
    provider +
      " returns a selected block analysis inside its isolated workspace",
    async (t) => {
      const root = fs.mkdtempSync(path.join(os.tmpdir(), "ide-cli-insight-"));
      t.after(() => fs.rmSync(root, { recursive: true, force: true }));
      const filePath = "lib.py",
        content = "def total():\n    return 10\n";
      fs.writeFileSync(path.join(root, filePath), content);
      const cmd = path.join(root, "fixture.cjs");
      fs.writeFileSync(
        cmd,
        [
          'const fs=require("node:fs");',
          'const input=fs.readFileSync(0,"utf8");',
          'if(!input.includes("insight.json")||!input.includes("return 10"))process.exit(2);',
          'fs.writeFileSync(".ua/ide/insight.json",' +
            JSON.stringify(JSON.stringify(blockResult)) +
            ");",
        ].join("\n"),
      );
      const scanner = new ProjectScanner(root);
      const bridge = new AntigravityBridge(
        scanner,
        new DiffEngine(scanner),
        new AiAnalyzerService(scanner),
      );
      bridge.updateSettings({
        agentProvider: provider,
        codexCommand: cmd,
        claudeCommand: cmd,
      });
      const service = new Insights(scanner, bridge);
      const scope = {
        filePath,
        content,
        lang: "zh" as const,
        blocks: parseCodeBlocks(content, "python", filePath),
      };
      const b = scope.blocks[0];
      assert.ok(b);
      assert.equal((await service.request(scope, b)).status, "ready");
      assert.equal(service.read(scope).explanations[b.id].title, summary.title);
      assert.equal(
        fs.existsSync(path.join(scanner.ideDir, "insight.json")),
        false,
      );
      assert.equal(bridge.workspaces.summaries()[0].changeCount, 0);
    },
  );
}
