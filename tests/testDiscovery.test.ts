import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ProjectScanner } from "../server/scanner.js";
import { runDiscoveredTests, discoverTests } from "../server/testDiscovery.js";
import { repairCandidate } from "../server/repairLoop.js";

function setup(t: test.TestContext) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "真实测试 "));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, "calc.cjs"), "exports.add=(a,b)=>a-b;");
  fs.writeFileSync(
    path.join(root, "calc.test.cjs"),
    'const {test}=require("node:test");const assert=require("node:assert/strict");test("business: sum",()=>assert.equal(require("./calc.cjs").add(2,3),5));',
  );
  return root;
}
test("discovers and executes real failing unit test instead of syntax success", async (t) => {
  const root = setup(t);
  const result = await runDiscoveredTests(new ProjectScanner(root), "calc.cjs");
  assert.equal(result.status, "failed");
  assert.notEqual(result.exitCode, 0);
  assert.match(result.output, /business: sum/);
});
test("repair loop executes independent contract before and after candidate change", async (t) => {
  const root = setup(t),
    contract = fs.readFileSync(path.join(root, "calc.test.cjs"), "utf8");
  const result = await repairCandidate(root, "calc.cjs", 2, async (input) => {
    assert.equal(input.failure.status, "failed");
    return "exports.add=(a,b)=>a+b;";
  });
  assert.equal(result.rounds.length, 2);
  assert.equal(result.rounds[0]?.result.status, "failed");
  assert.equal(result.rounds[1]?.result.status, "passed");
  assert.equal(
    fs.readFileSync(path.join(root, "calc.test.cjs"), "utf8"),
    contract,
  );
  assert.ok(fs.existsSync(result.history));
});
test("repair limits attempts and never modifies test target", async (t) => {
  const root = setup(t);
  let attempts = 0;
  const result = await repairCandidate(root, "calc.cjs", 2, async () => {
    attempts++;
    return "exports.add=(a,b)=>a-b;";
  });
  assert.equal(attempts, 2);
  assert.equal(result.rounds.length, 3);
  assert.equal(result.rounds.at(-1)?.result.status, "failed");
  await assert.rejects(() =>
    repairCandidate(root, "calc.test.cjs", 1, async () => ""),
  );
});
test("missing tests and missing declared runner are explicit", async (t) => {
  const root = setup(t),
    scanner = new ProjectScanner(root);
  assert.equal(
    (await runDiscoveredTests(scanner, "other.js")).status,
    "no-tests",
  );
  fs.writeFileSync(
    path.join(root, "package.json"),
    JSON.stringify({ devDependencies: { vitest: "*" } }),
  );
  assert.equal(discoverTests(root, "calc.cjs").runner, "vitest");
  assert.equal(
    (await runDiscoveredTests(scanner, "calc.cjs")).status,
    "environment-missing",
  );
});
test("timeout and cancellation produce no success", async (t) => {
  const root = setup(t);
  fs.writeFileSync(
    path.join(root, "calc.test.cjs"),
    "setTimeout(()=>{},30000);",
  );
  const scanner = new ProjectScanner(root);
  assert.equal(
    (await runDiscoveredTests(scanner, "calc.cjs", { timeoutMs: 200 })).status,
    "timeout",
  );
  const controller = new AbortController();
  controller.abort();
  assert.equal(
    (
      await runDiscoveredTests(scanner, "calc.cjs", {
        signal: controller.signal,
      })
    ).status,
    "cancelled",
  );
});
test("pytest discovery executes actual Python business assertions", async (t) => {
  const root = setup(t);
  fs.writeFileSync(
    path.join(root, "score.py"),
    "def add(a,b):\n    return a-b\n",
  );
  fs.writeFileSync(
    path.join(root, "test_score.py"),
    "from score import add\ndef test_sum():\n    assert add(2,3) == 5\n",
  );
  const scanner = new ProjectScanner(root);
  const wrong = await runDiscoveredTests(scanner, "score.py");
  assert.equal(wrong.status, "failed", wrong.output);
  assert.equal(wrong.exitCode, 1);
  fs.writeFileSync(
    path.join(root, "score.py"),
    "def add(a,b):\n    return a+b\n",
  );
  const correct = await runDiscoveredTests(scanner, "score.py");
  assert.equal(correct.status, "passed", correct.output);
});
test("empty Node test file is no-tests, never a successful functional test", async (t) => {
  const root = setup(t);
  fs.writeFileSync(path.join(root, "calc.test.cjs"), "// no assertions\n");
  const result = await runDiscoveredTests(new ProjectScanner(root), "calc.cjs");
  assert.equal(result.status, "no-tests", result.output);
});

test("wrong Python path returns missing environment and never passes", async (t) => {
  const root = setup(t);
  fs.writeFileSync(
    path.join(root, "test_calc.py"),
    "def test_ok(): assert True",
  );
  fs.writeFileSync(path.join(root, "calc.py"), "pass");
  const result = await runDiscoveredTests(new ProjectScanner(root), "calc.py", {
    python: path.join(root, "missing-python"),
  });
  assert.equal(result.status, "environment-missing");
  assert.equal(result.passed, false);
});
test("test mutation invalidates even successful evidence", async (t) => {
  const root = setup(t);
  fs.writeFileSync(
    path.join(root, "calc.test.cjs"),
    'require("node:test").test("mutation",()=>require("node:fs").writeFileSync("calc.cjs","new"))',
  );
  const result = await runDiscoveredTests(new ProjectScanner(root), "calc.cjs");
  assert.equal(result.exitCode, 0);
  assert.equal(result.status, "stale");
  assert.equal(result.passed, false);
});
