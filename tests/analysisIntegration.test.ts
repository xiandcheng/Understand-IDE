import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ProjectScanner } from "../server/scanner.js";
import { AiAnalyzerService } from "../server/aiAnalyzer.js";
import { ExplainerService } from "../server/explainer.js";
import type { AppSettings } from "../server/types.js";

test("save reanalysis preserves language/persona variants and labels local inference truthfully", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "analysis variants "));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(
    path.join(root, "score.py"),
    "def score(x):\n    return x+5\n",
  );
  const scanner = new ProjectScanner(root),
    analyzer = new AiAnalyzerService(scanner),
    explainer = new ExplainerService(scanner.ideDir);
  const settings: AppSettings = {
    agentProvider: "inbox",
    codexCommand: "",
    claudeCommand: "",
    llmBaseUrl: "",
    llmApiKey: "",
    llmModel: "",
    antigravityAddress: "",
    antigravityToken: "",
    antigravityProjectId: "",
    defaultLanguage: "zh",
    defaultPersona: "developer",
  };
  await analyzer.reanalyzeAfterSave(
    "score.py",
    "zh",
    "developer",
    settings,
    explainer,
  );
  await analyzer.reanalyzeAfterSave(
    "score.py",
    "en",
    "beginner",
    settings,
    explainer,
  );
  await analyzer.reanalyzeAfterSave(
    "score.py",
    "ja",
    "architect",
    settings,
    explainer,
  );
  assert.ok(analyzer.loadDynamicAnalysis("score.py", "ja", "architect"));
  const chinese = analyzer.loadDynamicAnalysis("score.py", "zh", "developer");
  assert.ok(chinese);
  assert.equal(analyzer.sourceLabel(chinese), "本地推断");
  assert.equal(
    analyzer.sourceLabel({
      ...chinese,
      generatedBy: "llm",
      analysisAgent: "codex",
    }),
    "Codex",
  );
  assert.equal(
    analyzer.sourceLabel({
      ...chinese,
      generatedBy: "llm",
      analysisAgent: "claude",
    }),
    "Claude Code",
  );
  assert.equal(
    analyzer.sourceLabel({
      ...chinese,
      generatedBy: "llm",
      analysisAgent: "llm-api",
      analysisModel: "sample-model",
    }),
    "sample-model",
  );
  assert.equal(
    analyzer.sourceLabel({ ...chinese, generatedBy: "llm" }),
    "AI · 来源未记录",
  );
  const saved = analyzer.getAnalysisPath("score.py", "zh", "developer");
  assert.equal(saved.endsWith(".zh.json"), true);
  assert.equal("persona" in JSON.parse(fs.readFileSync(saved, "utf8")), false);
  assert.doesNotMatch(
    analyzer.buildAgentAnalysisPrompt(
      "score.py",
      "foo",
      "zh",
      "developer",
      settings,
    ),
    /视角|persona/i,
  );
  const legacy = saved.replace(".zh.json", ".zh.developer.json");
  fs.renameSync(saved, legacy);
  assert.ok(analyzer.loadDynamicAnalysis("score.py", "zh", "developer"));
  assert.equal(chinese.generatedBy, "heuristic");
  assert.ok(chinese.blocks[0]?.contentHash);
  assert.ok(analyzer.loadDynamicAnalysis("score.py", "en", "beginner"));
  fs.writeFileSync(
    path.join(root, "score.py"),
    "def score(x):\n    return x-5\n",
  );
  assert.equal(
    analyzer.loadDynamicAnalysis("score.py", "zh", "developer"),
    null,
  );
  await analyzer.reanalyzeAfterSave(
    "score.py",
    "zh",
    "developer",
    settings,
    explainer,
  );
  assert.ok(analyzer.loadDynamicAnalysis("score.py", "zh", "developer"));
  assert.equal(
    analyzer.loadDynamicAnalysis("score.py", "en", "beginner"),
    null,
  );
});

test("out-of-order responses, malformed JSON and gaps cannot replace the latest analysis", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "analysis concurrency "));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, "x.js"), "let x=1;\nx++;");
  const analyzer = new AiAnalyzerService(new ProjectScanner(root));
  const responses: ((value: Response) => void)[] = [];
  const restore = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = restore;
  });
  globalThis.fetch = () =>
    new Promise<Response>((resolve) => responses.push(resolve));
  const run = () =>
    analyzer.runLlmDynamicAnalysis(
      "x.js",
      "let x=1;\nx++;",
      "zh",
      "developer",
      {
        llmBaseUrl: "http://127.0.0.1",
        llmApiKey: "fixture",
        llmModel: "test",
        agentProvider: "inbox",
        codexCommand: "",
        claudeCommand: "",
        antigravityAddress: "",
        antigravityToken: "",
        antigravityProjectId: "",
        defaultLanguage: "zh",
        defaultPersona: "developer",
      },
    );
  const block = {
    id: "v2",
    kind: "section",
    name: "x",
    tags: [],
    startLine: 1,
    endLine: 2,
    explanation: {
      title: "x",
      summary: "x",
      steps: [],
      paramFlow: [],
      outputFlow: {
        returnType: "",
        description: "",
        destination: "",
        sideEffects: [],
      },
    },
  };
  const send = (i: number, content: string) =>
    responses[i]?.(Response.json({ choices: [{ message: { content } }] }));
  const old = run(),
    latest = run();
  send(1, JSON.stringify({ blocks: [block] }));
  await latest;
  send(0, JSON.stringify({ blocks: [{ ...block, id: "v1" }] }));
  await assert.rejects(old, /更新的分析/);
  for (const invalid of [
    "{",
    JSON.stringify({ blocks: [{ ...block, startLine: 2 }] }),
    JSON.stringify({ blocks: [block, block] }),
  ]) {
    const pending = run();
    send(responses.length - 1, invalid);
    await assert.rejects(pending);
  }
  assert.equal(
    analyzer.loadDynamicAnalysis("x.js", "zh", "developer")?.blocks[0]?.id,
    "v2",
  );
});
