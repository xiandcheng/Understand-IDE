import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ProjectScanner } from "../server/scanner.js";
import { DiffEngine } from "../server/diffEngine.js";
import { AiAnalyzerService } from "../server/aiAnalyzer.js";
import { hashText } from "../server/blockParser.js";
import { runFileCheck } from "../server/testRunner.js";

function fixture(t: test.TestContext, base: string) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "理解 IDE "));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, "sample.py");
  fs.writeFileSync(file, base);
  const engine = new DiffEngine(new ProjectScanner(root));
  engine.warmBaselines();
  return { root, file, engine };
}
test("reject two noncontiguous hunks preserves another function and exact CRLF", (t) => {
  const base =
    "def first(x):\r\n    x += 1\r\n    x *= 2\r\n    x += 3\r\n    return x\r\n\r\ndef second(x):\r\n    return x - 5";
  const { file, engine } = fixture(t, base);
  fs.writeFileSync(
    file,
    base
      .replace("+= 1", "+= 10")
      .replace("+= 3", "+= 30")
      .replace("- 5", "- 50"),
  );
  const diffs = engine.getPendingDiffsForFile("sample.py");
  assert.equal(diffs.length, 3);
  engine.applyGroupDecision(
    "reject",
    diffs.slice(0, 2).map((d) => ({ filePath: d.filePath, diffId: d.id })),
  );
  assert.equal(fs.readFileSync(file, "utf8"), base.replace("- 5", "- 50"));
});
test("stale or empty batch is refused without changing files", (t) => {
  const { file, engine } = fixture(t, "a\nb\nc\n");
  fs.writeFileSync(file, "A\nb\nc\n");
  const [diff] = engine.getPendingDiffsForFile("sample.py");
  assert.ok(diff);
  fs.appendFileSync(file, "manual\n");
  assert.throws(() => engine.rejectHunk("sample.py", diff.id));
  assert.throws(() => engine.applyGroupDecision("reject", []));
  assert.equal(fs.readFileSync(file, "utf8"), "A\nb\nc\nmanual\n");
});
test("all 406 source files receive baselines", (t) => {
  const { root, engine } = fixture(t, "original\n");
  for (let i = 0; i < 406; i++)
    fs.writeFileSync(path.join(root, `f${i}.py`), "old\n");
  engine.warmBaselines();
  for (let i = 0; i < 406; i++)
    fs.writeFileSync(path.join(root, `f${i}.py`), "new\n");
  for (let i = 0; i < 406; i++)
    assert.equal(engine.getPendingDiffsForFile(`f${i}.py`).length, 1);
});
test("proposal stays off disk, survives restart, supports partial accept then reject", (t) => {
  const { root, file, engine } = fixture(t, "a\nb\nc\n");
  engine.applyProposedFileContent("sample.py", "A\nb\nC\n", "test");
  assert.equal(fs.readFileSync(file, "utf8"), "a\nb\nc\n");
  const restored = new DiffEngine(new ProjectScanner(root));
  restored.warmBaselines();
  const diffs = restored.getPendingDiffsForFile("sample.py");
  assert.equal(diffs.length, 2);
  assert.equal(diffs[0]?.mode, "proposal");
  const first = diffs[0];
  assert.ok(first);
  restored.acceptHunk("sample.py", first.id);
  assert.equal(fs.readFileSync(file, "utf8"), "A\nb\nc\n");
  const remaining = restored.getPendingDiffsForFile("sample.py")[0];
  assert.ok(remaining);
  restored.rejectHunk("sample.py", remaining.id);
  assert.equal(fs.readFileSync(file, "utf8"), "A\nb\nc\n");
  assert.equal(restored.getPendingDiffsForFile("sample.py").length, 0);
});
test("proposal conflict preserves subsequent manual edits", (t) => {
  const { file, engine } = fixture(t, "old");
  const [diff] = engine.applyProposedFileContent("sample.py", "new", "test");
  assert.ok(diff);
  assert.throws(
    () => engine.applyProposedFileContent("sample.py", "overwrite", "test"),
    /已有待审/,
  );
  fs.writeFileSync(file, "manual");
  assert.throws(() => engine.acceptHunk("sample.py", diff.id));
  engine.rejectHunk("sample.py", diff.id);
  assert.equal(
    engine.getPendingDiffsForFile("sample.py")[0]?.mode,
    "external-written",
  );
  assert.equal(fs.readFileSync(file, "utf8"), "manual");
});
test("multi-file preflight prevents partial changes on stale IDs", (t) => {
  const { root, file, engine } = fixture(t, "old");
  fs.writeFileSync(path.join(root, "second.py"), "old");
  engine.warmBaselines();
  fs.writeFileSync(file, "new");
  fs.writeFileSync(path.join(root, "second.py"), "new");
  const [diff] = engine.getPendingDiffsForFile("sample.py");
  assert.ok(diff);
  assert.throws(() =>
    engine.applyGroupDecision("reject", [
      { filePath: "sample.py", diffId: diff.id },
      { filePath: "second.py", diffId: "stale" },
    ]),
  );
  assert.equal(fs.readFileSync(file, "utf8"), "new");
});
test("analysis rejects stale content, legacy hashless data and invalid ranges", (t) => {
  const { root, file } = fixture(t, "return_value = 5");
  const analyzer = new AiAnalyzerService(new ProjectScanner(root));
  const analysis = {
    filePath: "sample.py",
    fileHash: hashText("return_value = 5"),
    language: "zh" as const,
    persona: "developer" as const,
    generatedBy: "llm" as const,
    updatedAt: new Date().toISOString(),
    blocks: [
      {
        id: "one",
        kind: "config" as const,
        name: "value",
        startLine: 1,
        endLine: 1,
        tags: [],
        explanation: {
          title: "赋值",
          summary: "五",
          paramFlow: [],
          steps: [],
          outputFlow: {
            returnType: "none",
            description: "",
            destination: "",
            sideEffects: [],
          },
        },
      },
    ],
  };
  analyzer.saveDynamicAnalysis("sample.py", analysis);
  assert.ok(analyzer.loadDynamicAnalysis("sample.py", "zh", "developer"));
  assert.equal(
    analyzer.loadDynamicAnalysis("sample.py", "ja", "developer"),
    null,
  );
  assert.equal(
    analyzer.loadDynamicAnalysis("sample.py", "zh", "beginner"),
    null,
  );
  const block = analysis.blocks[0];
  assert.ok(block);
  assert.throws(() =>
    analyzer.saveDynamicAnalysis("sample.py", {
      ...analysis,
      blocks: [{ ...block, endLine: 3 }],
    }),
  );
  fs.writeFileSync(file, "return_value = -5");
  assert.equal(analyzer.loadDynamicAnalysis("sample.py"), null);
  assert.throws(() => analyzer.saveDynamicAnalysis("sample.py", analysis));
  fs.writeFileSync(
    analyzer.getAnalysisPath("sample.py"),
    JSON.stringify({ ...analysis, fileHash: undefined }),
  );
  assert.equal(analyzer.loadDynamicAnalysis("sample.py"), null);
});
test("real JSON validation fails invalid input and labels syntax success", async (t) => {
  const { root } = fixture(t, "x=1");
  const scanner = new ProjectScanner(root);
  fs.writeFileSync(path.join(root, "input.json"), "{invalid}");
  const bad = await runFileCheck(scanner, "input.json");
  assert.equal(bad.passed, false);
  assert.notEqual(bad.exitCode, 0);
  fs.writeFileSync(path.join(root, "input.json"), "{}");
  const good = await runFileCheck(scanner, "input.json");
  assert.equal(good.testType, "syntax");
  assert.equal(good.status, "passed");
  assert.match(good.output, /尚未执行功能测试/);
});
test("logically wrong JS only passes syntax; unsupported files never pass", async (t) => {
  const { root } = fixture(t, "x=1");
  const scanner = new ProjectScanner(root);
  fs.writeFileSync(
    path.join(root, "wrong.js"),
    "function add(a,b) { return a-b; }",
  );
  const result = await runFileCheck(scanner, "wrong.js");
  assert.equal(result.testType, "syntax");
  assert.match(result.output, /尚未执行功能测试/);
  fs.writeFileSync(path.join(root, "note.txt"), "hello");
  assert.equal((await runFileCheck(scanner, "note.txt")).passed, false);
});
for (const content of ["", "\ufeffa\r\nb\r\n", "no final newline"]) {
  test(`deleted file restores exact content after restart: ${JSON.stringify(content)}`, (t) => {
    const { root, file } = fixture(t, content);
    fs.unlinkSync(file);
    const engine = new DiffEngine(new ProjectScanner(root));
    engine.warmBaselines();
    const [diff] = engine.getAllPendingDiffs();
    assert.ok(diff);
    engine.rejectHunk("sample.py", diff.id);
    assert.equal(fs.readFileSync(file, "utf8"), content);
  });
  test(`reject new file removes it rather than leaving empty: ${JSON.stringify(content)}`, (t) => {
    const { file, engine } = fixture(t, content);
    engine.setBaseline("sample.py", "", false);
    const [diff] = engine.getPendingDiffsForFile("sample.py");
    assert.ok(diff);
    engine.rejectHunk("sample.py", diff.id);
    assert.equal(fs.existsSync(file), false);
  });
}
test("accepting deletion persists missing-file baseline", (t) => {
  const { root, file, engine } = fixture(t, "original");
  fs.unlinkSync(file);
  const [diff] = engine.getPendingDiffsForFile("sample.py");
  assert.ok(diff);
  engine.acceptHunk("sample.py", diff.id);
  const restored = new DiffEngine(new ProjectScanner(root));
  restored.warmBaselines();
  assert.deepEqual(restored.getAllPendingDiffs(), []);
});
test("Python syntax success is not functional success; syntax errors fail", async (t) => {
  const { root, file } = fixture(t, "def add(a,b):\n    return a-b\n");
  const scanner = new ProjectScanner(root);
  const wrong = await runFileCheck(scanner, "sample.py");
  assert.equal(wrong.status, "passed");
  assert.equal(wrong.testType, "syntax");
  assert.match(wrong.output, /尚未执行功能测试/);
  fs.writeFileSync(file, "def broken(:\n");
  const invalid = await runFileCheck(scanner, "sample.py");
  assert.equal(invalid.status, "failed");
  assert.notEqual(invalid.exitCode, 0);
});
