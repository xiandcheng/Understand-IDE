import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { createServer } from "node:http";
import { ProjectScanner } from "../server/scanner.js";
import { AiAnalyzerService } from "../server/aiAnalyzer.js";
import { DiffEngine } from "../server/diffEngine.js";
import { AntigravityBridge } from "../server/antigravityBridge.js";
import { Insights } from "../server/insights.js";
import { parseCodeBlocks } from "../server/blockParser.js";
import { providerTotal } from "../server/usage.js";
import { selection } from "../server/projectKnowledge.js";

function fixture(t: test.TestContext) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "knowledge-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  function write(p: string, s: string) {
    const dest = path.join(root, p);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, s);
  }
  write("main.py", "from core.product import Order\nprint(Order().buy())\n");
  write(
    "core/product.py",
    "class Order:\n    def buy(self):\n        return 349238\n",
  );
  write("core/util.ts", "export function helper(){return 20}");
  write("README.md", "# Sample docs\n\nProject notes");
  write(".env", "SECRET=doNotSend");
  write("credentials.json", '{"bearer":"bad"}');
  write("pnpm-lock.yaml", "never");
  write(".uaignore", "ignored.py\n");
  write("ignored.py", "never");
  const scanner = new ProjectScanner(root);
  const bridge = new AntigravityBridge(
    scanner,
    new DiffEngine(scanner),
    new AiAnalyzerService(scanner),
  );
  bridge.updateSettings({ agentProvider: "inbox" });
  return { scanner, bridge, write, k: bridge.knowledge };
}
const smart = selection.parse({ mode: "smart" });
test("project preview indexes AST, secrets stay excluded, local and preview create no task", async (t) => {
  const { bridge, k, scanner } = fixture(t);
  const input = { ...smart, mode: "local" as const };
  const p = k.preview(input);
  assert.equal(p.sentChars, 0);
  assert.deepEqual(
    p.files.sort(),
    ["README.md", "core/product.py", "core/util.ts", "main.py"].sort(),
  );
  await k.run(input, p.revision);
  assert.equal(bridge.getTasks().length, 0);
  assert.match(
    fs.readFileSync(path.join(scanner.ideDir, "structure-index.json"), "utf8"),
    /Order.buy@2/,
  );
  assert.throws(() => k.preview({ ...smart, folder: ".." }));
  assert.equal(
    selection.safeParse({ ...smart, max_tokens: 512 }).success,
    false,
  );
  assert.equal(k.preview({ ...smart, folder: "core" }).files.length, 2);
  assert.ok(k.preview({ ...smart, mode: "deep" }).core.includes("main.py"));
});
test("single language, manual handoff, deduplication, memory, compact delta and stale preview", async (t) => {
  const { bridge, k, write } = fixture(t);
  const initial = k.preview(smart);
  const [x, y] = await Promise.all([
    k.run(smart, initial.revision),
    k.run(smart, initial.revision),
  ]);
  assert.ok(x.queued);
  assert.equal(x.queued, y.queued);
  assert.equal(bridge.getTasks().length, 1);
  const { target } = bridge.workspaces.insightLocation(x.queued);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(
    target,
    JSON.stringify({
      summary: "订单模块",
      flows: [
        { title: "预售", steps: ["锁价"], keyFiles: ["core/product.py"] },
      ],
    }),
  );
  const completed = await k.run(smart, initial.revision);
  assert.equal(completed.result?.summary, "订单模块");
  const again = await k.run(smart, initial.revision);
  assert.equal(again.sentChars, 0);
  assert.equal(bridge.usage.read().hits, 1);
  assert.match(k.context("添加预售退款"), /Order.buy/);
  assert.equal(k.preview({ ...smart, lang: "ja" }).result, undefined);
  write(
    "core/product.py",
    "class Order:\n    def buy(self):\n        return 30\n",
  );
  await assert.rejects(k.run(smart, initial.revision), /版本/);
  const fresh = k.preview(smart);
  assert.ok(!fresh.result);
  assert.deepEqual(fresh.changed.sort(), ["core/product.py", "main.py"]);
});
test("API prompt contains structure only unless deep is requested, tracks reported usage without generation caps", async (t) => {
  const { bridge, k } = fixture(t);
  const calls: string[] = [];
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    calls.push(body);
    res.end(
      JSON.stringify({
        usage: { prompt_tokens: 38, completion_tokens: 15 },
        choices: [
          {
            message: {
              content: JSON.stringify({ summary: "本地项目", flows: [] }),
            },
          },
        ],
      }),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const addr = server.address();
  assert.ok(addr && typeof addr === "object");
  bridge.updateSettings({
    agentProvider: "llm-api",
    llmBaseUrl: "http://127.0.0.1:" + addr.port,
    llmApiKey: "fixture",
  });
  for (const mode of ["smart", "deep"] as const) {
    const choice = { ...smart, mode };
    const preview = k.preview(choice);
    await k.run(choice, preview.revision);
  }
  assert.equal(calls.length, 2);
  assert.match(calls[0], /Sample docs/);
  assert.doesNotMatch(
    calls[0],
    /349238|print\(|max_tokens|max_output_tokens|doNotSend/,
  );
  assert.match(calls[1], /print\(/);
  assert.equal(bridge.usage.read().tokens, 106);
  assert.equal(providerTotal({}), undefined);
});
test("block cache follows an intact function across line shifts and rejects changes to it", async (t) => {
  const { bridge, scanner, write } = fixture(t);
  const service = new Insights(scanner, bridge);
  const scope = (content: string) => {
    write("utils.py", content);
    return {
      filePath: "utils.py",
      content,
      lang: "zh" as const,
      blocks: parseCodeBlocks(content, "python", "utils.py"),
    };
  };
  const first = scope(
    "def first():\n    return 1\n\ndef second():\n    return 2\n",
  );
  const second = first.blocks.find((b) => b.name === "second");
  assert.ok(second);
  await service.request(first, second);
  const id = service.read(first).pendingInsights[second.id];
  const { target } = bridge.workspaces.insightLocation(id);
  fs.writeFileSync(
    target,
    JSON.stringify({
      title: "第二个函数",
      summary: "返回二",
      steps: ["返回"],
      paramFlow: [],
      outputFlow: {
        returnType: "int",
        description: "数字",
        destination: "调用方",
        sideEffects: [],
      },
    }),
  );
  assert.ok(service.read(first).explanations[second.id]);
  const after = scope(
    "def first():\n    a=4\n    return a\n\ndef second():\n    return 2\n",
  );
  assert.ok(service.read(after).explanations[second.id]);
  const next = scope(after.content.replace("return 2", "return 6"));
  assert.equal(service.read(next).explanations[second.id], undefined);
});

test("delayed handoff cannot attach an out-of-scope flow and can be corrected", async (t) => {
  const { k, bridge } = fixture(t);
  const choice = { ...smart, folder: "core" };
  const view = k.preview(choice);
  const pending = await k.run(choice, view.revision);
  assert.ok(pending.queued);
  const { target } = bridge.workspaces.insightLocation(pending.queued);
  const save = (file: string) =>
    fs.writeFileSync(
      target,
      JSON.stringify({
        summary: "模块",
        flows: [{ title: "流程", steps: ["步骤"], keyFiles: [file] }],
      }),
    );
  save("main.py");
  await assert.rejects(k.run(choice, view.revision), /范围以外/);
  assert.equal(k.preview(choice).result, undefined);
  save("core/product.py");
  assert.equal(
    (await k.run(choice, view.revision)).result?.flows[0].keyFiles[0],
    "core/product.py",
  );
  assert.equal(bridge.getTasks().length, 1);
});
test("manual memory survives restart, removed files do not leak into the next delta", async (t) => {
  const { scanner, bridge, k } = fixture(t);
  const view = k.preview(smart);
  const pending = await k.run(smart, view.revision);
  assert.ok(pending.queued);
  const { target } = bridge.workspaces.insightLocation(pending.queued);
  fs.writeFileSync(
    target,
    JSON.stringify({ summary: "OLD_MEMORY_MARKER", flows: [] }),
  );
  await k.run(smart, view.revision);
  const fresh = new ProjectScanner(scanner.projectRoot);
  const restored = new AntigravityBridge(
    fresh,
    new DiffEngine(fresh),
    new AiAnalyzerService(fresh),
  );
  assert.equal(
    restored.knowledge.preview(smart).result?.summary,
    "OLD_MEMORY_MARKER",
  );
  fs.unlinkSync(path.join(scanner.projectRoot, "core", "util.ts"));
  const updated = restored.knowledge.preview(smart);
  assert.ok(!updated.result);
  assert.deepEqual(updated.deleted, ["core/util.ts"]);
  assert.deepEqual(updated.changed, updated.files);
  const queued = await restored.knowledge.run(smart, updated.revision);
  assert.ok(queued.queued);
  const next = restored.workspaces.get(queued.queued);
  const prompt = next.output ?? "";
  assert.match(prompt, /Order.buy/);
  assert.doesNotMatch(prompt, /OLD_MEMORY_MARKER|core\\?\/util.ts/);
});
