import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { ProjectScanner } from "../server/scanner.js";
import { DiffEngine } from "../server/diffEngine.js";
import { AiAnalyzerService } from "../server/aiAnalyzer.js";
import { AntigravityBridge } from "../server/antigravityBridge.js";

for (const provider of ["codex", "claude"] as const)
  test(`${provider} adapter executes fixture only inside isolated cwd`, async (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "provider isolation "));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    fs.writeFileSync(path.join(root, "source.py"), "original");
    const fixture = path.join(root, "provider-fixture.mjs");
    fs.writeFileSync(
      fixture,
      'import fs from "node:fs";fs.writeFileSync("source.py","candidate");fs.writeFileSync("created.py","new");console.log(process.cwd());',
    );
    const scanner = new ProjectScanner(root),
      diff = new DiffEngine(scanner);
    diff.warmBaselines();
    const bridge = new AntigravityBridge(
      scanner,
      diff,
      new AiAnalyzerService(scanner),
    );
    bridge.updateSettings({
      agentProvider: provider,
      codexCommand: fixture,
      claudeCommand: fixture,
    });
    const result = await bridge.dispatchTask({
      kind: "modify",
      prompt: "change source",
      filePath: "source.py",
    });
    assert.equal(result.status, "done");
    assert.ok(result.workspaceId);
    assert.equal(
      fs.readFileSync(path.join(root, "source.py"), "utf8"),
      "original",
    );
    assert.equal(fs.existsSync(path.join(root, "created.py")), false);
    const task = bridge.workspaces.get(result.workspaceId);
    assert.equal(task.status, "review");
    assert.equal(task.changes.length, 2);
  });
test("Antigravity remote task is queued in isolation without unsafe dispatch", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "remote isolation "));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, "source.py"), "original");
  const scanner = new ProjectScanner(root),
    diff = new DiffEngine(scanner);
  const bridge = new AntigravityBridge(
    scanner,
    diff,
    new AiAnalyzerService(scanner),
  );
  bridge.updateSettings({
    agentProvider: "antigravity",
    antigravityAddress: "127.0.0.1:1",
    antigravityToken: "fixture-token",
  });
  const result = await bridge.dispatchTask({
    kind: "modify",
    prompt: "edit",
    filePath: "source.py",
  });
  assert.equal(result.status, "queued");
  assert.ok(result.workspaceId);
  assert.equal(
    fs.readFileSync(path.join(root, "source.py"), "utf8"),
    "original",
  );
  assert.equal(bridge.workspaces.get(result.workspaceId).status, "queued");
});

import http from "node:http";
import { once } from "node:events";
import { runDiscoveredTests } from "../server/testDiscovery.js";
test("loopback LLM: atomic proposal, generated contract, real failure, repair and approval", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "loopback provider "));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const source = path.join(root, "calc.cjs");
  fs.writeFileSync(source, "exports.add=(a,b)=>a;");
  const responses = [
    {
      files: [
        { path: "calc.cjs", content: "invalid partial" },
        { path: "../unsafe", content: "fail" },
      ],
    },
    {
      files: [
        { path: "calc.cjs", content: "exports.add=(a,b)=>a-b;" },
        { path: "notes.md", content: "sum" },
      ],
    },
    {
      content:
        'const {test}=require("node:test");test("sum",()=>require("node:assert/strict").equal(require("./calc.cjs").add(2,3),5))',
    },
    { content: "exports.add=(a,b)=>a+b;" },
  ];
  const requests: string[] = [];
  const endpoint = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      requests.push(body);
      res.end(
        JSON.stringify({
          choices: [
            { message: { content: JSON.stringify(responses.shift()) } },
          ],
        }),
      );
    });
  });
  endpoint.listen(0, "127.0.0.1");
  await once(endpoint, "listening");
  t.after(() => {
    endpoint.close();
  });
  const address = endpoint.address();
  assert.ok(address && typeof address !== "string");
  const scanner = new ProjectScanner(root),
    diff = new DiffEngine(scanner);
  diff.warmBaselines();
  const bridge = new AntigravityBridge(
    scanner,
    diff,
    new AiAnalyzerService(scanner),
  );
  bridge.updateSettings({
    agentProvider: "llm-api",
    llmBaseUrl: "http://127.0.0.1:" + address.port,
    llmApiKey: "fixture",
  });
  const dispatch = () =>
    bridge.dispatchTask({
      kind: "modify",
      filePath: "calc.cjs",
      prompt: "sum",
    });
  const bad = await dispatch();
  assert.equal(bad.status, "error");
  assert.ok(bad.workspaceId);
  assert.deepEqual(bridge.workspaces.get(bad.workspaceId).changes, []);
  const task = await dispatch();
  assert.ok(task.workspaceId);
  const id = task.workspaceId;
  assert.equal(bridge.workspaces.get(id).changes.length, 2);
  const signal = new AbortController().signal;
  await bridge.generateTest(id, "calc.cjs", "2 + 3 = 5", signal);
  await assert.rejects(
    bridge.generateTest(id, "calc.cjs", "replace", signal),
    /拒绝覆盖/,
  );
  const result = await bridge.repairWorkspace(id, "calc.cjs", 2, signal);
  assert.deepEqual(
    result.rounds.map((r) => r.result.status),
    ["failed", "passed"],
  );
  assert.equal(requests.length, 4);
  assert.match(requests[2] ?? "", /2 \+ 3 = 5/);
  assert.equal(fs.readFileSync(source, "utf8"), "exports.add=(a,b)=>a;");
  const review = bridge.workspaces.get(id);
  assert.equal(review.changes.length, 3);
  bridge.workspaces.decide(id, review.revision, "accept");
  assert.equal(fs.readFileSync(source, "utf8"), "exports.add=(a,b)=>a+b;");
});
test("discover a differently named test through its relative import", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "import contract "));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, "tests"));
  fs.writeFileSync(path.join(root, "value.cjs"), "module.exports=1");
  fs.writeFileSync(
    path.join(root, "tests", "contract.test.cjs"),
    'require("node:test").test("contract",()=>require("node:assert/strict").equal(require("../value.cjs"),1))',
  );
  assert.equal(
    (await runDiscoveredTests(new ProjectScanner(root), "value.cjs")).status,
    "passed",
  );
});
