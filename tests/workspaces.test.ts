import { OverviewSync } from "../server/overviewSync.js";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { ProjectScanner } from "../server/scanner.js";
import { DiffEngine } from "../server/diffEngine.js";
import { WorkspaceManager } from "../server/workspaces.js";
import { TransactionManager } from "../server/transactions.js";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

function setup(t: test.TestContext) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "隔离 project "));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, "a.py"), "original");
  fs.writeFileSync(path.join(root, "b.py"), "second");
  const scanner = new ProjectScanner(root),
    diff = new DiffEngine(scanner);
  diff.warmBaselines();
  return { root, scanner, diff, manager: new WorkspaceManager(scanner, diff) };
}
test("isolated multi-file add/delete/edit approved together and duplicate review refused", (t) => {
  const { root, manager } = setup(t);
  const task = manager.create("change", "codex");
  fs.writeFileSync(path.join(task.root, "a.py"), "candidate");
  fs.unlinkSync(path.join(task.root, "b.py"));
  fs.writeFileSync(path.join(task.root, "new.py"), "new");
  const review = manager.collect(task.id, undefined, true);
  assert.equal(review.changes.length, 3);
  assert.equal(fs.readFileSync(path.join(root, "a.py"), "utf8"), "original");
  manager.decide(task.id, review.revision, "accept");
  assert.equal(fs.readFileSync(path.join(root, "a.py"), "utf8"), "candidate");
  assert.equal(fs.existsSync(path.join(root, "b.py")), false);
  assert.equal(fs.readFileSync(path.join(root, "new.py"), "utf8"), "new");
  assert.throws(() => manager.decide(task.id, review.revision, "accept"));
});
test("concurrent workspace cannot overwrite accepted or manual changes", (t) => {
  const { root, manager } = setup(t);
  const task = manager.create("change", "claude");
  fs.writeFileSync(path.join(task.root, "a.py"), "candidate");
  const review = manager.collect(task.id, undefined, true);
  fs.writeFileSync(path.join(root, "a.py"), "manual");
  assert.throws(() => manager.decide(task.id, review.revision, "accept"));
  assert.equal(manager.get(task.id).status, "review");
  assert.equal(fs.readFileSync(path.join(root, "a.py"), "utf8"), "manual");
});
test("write failure rolls back all files and retains journal evidence", (t) => {
  const { root, scanner } = setup(t);
  const tx = new TransactionManager(scanner);
  assert.throws(() =>
    tx.commit(
      [
        { path: "a.py", before: "original", after: "A" },
        { path: "b.py", before: "second", after: "B" },
      ],
      (i) => {
        if (i === 0) throw new Error("disk fault");
      },
    ),
  );
  assert.equal(fs.readFileSync(path.join(root, "a.py"), "utf8"), "original");
  assert.equal(fs.readFileSync(path.join(root, "b.py"), "utf8"), "second");
});
test("restart rolls back interrupted prepared journal; conflict preserves manual edits", (t) => {
  const { root, scanner } = setup(t);
  const file = path.join(scanner.ideDir, "transactions", "crash.json");
  fs.writeFileSync(
    file,
    JSON.stringify({
      id: "crash",
      state: "prepared",
      writes: [
        { path: "a.py", before: "original", after: "A" },
        { path: "b.py", before: "second", after: "B" },
      ],
    }),
  );
  fs.writeFileSync(path.join(root, "a.py"), "A");
  new TransactionManager(scanner).recover();
  assert.equal(fs.readFileSync(path.join(root, "a.py"), "utf8"), "original");
  fs.writeFileSync(
    file,
    JSON.stringify({
      id: "crash",
      state: "prepared",
      writes: [{ path: "a.py", before: "original", after: "A" }],
    }),
  );
  fs.writeFileSync(path.join(root, "a.py"), "manual");
  assert.throws(() => new TransactionManager(scanner).recover());
  assert.equal(fs.readFileSync(path.join(root, "a.py"), "utf8"), "manual");
});
test("candidate changed after collection must be reviewed again", (t) => {
  const { manager } = setup(t);
  const task = manager.create("change", "llm-api");
  const review = manager.collect(task.id, undefined, true);
  fs.writeFileSync(path.join(task.root, "a.py"), "late");
  assert.throws(() => manager.decide(task.id, review.revision, "accept"));
});
test("real process exit mid-transaction is recovered on restart with stale lock", (t) => {
  const { root, scanner } = setup(t);
  const transactionUrl = pathToFileURL(
    path.resolve("server/transactions.ts"),
  ).href;
  const scannerUrl = pathToFileURL(path.resolve("server/scanner.ts")).href;
  const script = `import {TransactionManager} from ${JSON.stringify(transactionUrl)};import {ProjectScanner} from ${JSON.stringify(scannerUrl)};const tx=new TransactionManager(new ProjectScanner(${JSON.stringify(root)}));tx.commit([{path:'a.py',before:'original',after:'A'},{path:'b.py',before:'second',after:'B'}],i=>{if(i===0)process.exit(91)});`;
  const result = spawnSync(
    process.execPath,
    ["--import", "tsx", "--input-type=module", "-e", script],
    { cwd: process.cwd(), encoding: "utf8", windowsHide: true },
  );
  assert.equal(result.status, 91, result.stderr);
  assert.equal(fs.readFileSync(path.join(root, "a.py"), "utf8"), "A");
  new TransactionManager(scanner).recover();
  assert.equal(fs.readFileSync(path.join(root, "a.py"), "utf8"), "original");
  assert.equal(fs.readFileSync(path.join(root, "b.py"), "utf8"), "second");
});

test("binary assets are skipped at creation, never treated as reviewed deletes or replacements", (t) => {
  const { root, manager, scanner, diff } = setup(t);
  fs.writeFileSync(path.join(root, "logo.png"), Buffer.from([0, 1, 2]));
  const task = manager.create("assets", "inbox");
  assert.equal(fs.existsSync(path.join(task.root, "logo.png")), false);
  const restarted = new WorkspaceManager(scanner, diff);
  assert.equal(restarted.summaries()[0]?.status, "interrupted");
  fs.writeFileSync(path.join(task.root, "a.py"), Buffer.from([0, 1]));
  assert.throws(() => restarted.collect(task.id), /UTF8/);
  assert.equal(fs.readFileSync(path.join(root, "a.py"), "utf8"), "original");
});

import { once } from "node:events";
test("real watcher in a build-named directory follows bursts and moves, respects root ignore", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "build source "));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, ".uaignore"), "ignored.py\n");
  const file = path.join(root, "old.py");
  fs.writeFileSync(file, "original");
  const scanner = new ProjectScanner(root),
    engine = new DiffEngine(scanner);
  engine.warmBaselines();
  const seen = new Set<string>();
  const watcher = engine.startWatching((rel) => seen.add(rel));
  t.after(async () => {
    await watcher.close();
  });
  await once(watcher, "ready");
  for (let n = 1; n <= 10; n++) fs.writeFileSync(file, "update=" + n);
  fs.writeFileSync(path.join(root, "ignored.py"), "ignored");
  async function waitFor(condition: () => boolean) {
    for (let i = 0; i < 100 && !condition(); i++)
      await new Promise((resolve) => setTimeout(resolve, 50));
    assert.ok(condition());
  }
  await waitFor(() => seen.has("old.py"));
  assert.equal(
    engine.getPendingDiffsForFile("old.py")[0]?.newCode,
    "update=10",
  );
  fs.mkdirSync(path.join(root, "src"));
  fs.renameSync(file, path.join(root, "src", "new.py"));
  await waitFor(
    () =>
      seen.has("src/new.py") &&
      engine.getPendingDiffsForFile("old.py")[0]?.newCode === "",
  );
  assert.equal(seen.has("ignored.py"), false);
  engine.applyGroupDecision(
    "reject",
    engine
      .getAllPendingDiffs()
      .map((d) => ({ filePath: d.filePath, diffId: d.id })),
  );
  assert.equal(fs.readFileSync(file, "utf8"), "original");
  assert.equal(fs.existsSync(path.join(root, "src", "new.py")), false);
});
test("dirty Git working copy can move files via shadow copy without staging changes", (t) => {
  const { root, manager } = setup(t);
  const git = (...args: string[]) => {
    const result = spawnSync("git", args, { cwd: root, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };
  git("init", "-q");
  git("add", "a.py", "b.py");
  const index = git("ls-files", "--stage");
  fs.writeFileSync(path.join(root, "a.py"), "user change");
  const task = manager.create("move", "codex");
  assert.equal(fs.existsSync(path.join(task.root, ".git")), false);
  assert.equal(
    fs.readFileSync(path.join(task.root, "a.py"), "utf8"),
    "user change",
  );
  fs.mkdirSync(path.join(task.root, "lib"));
  fs.renameSync(
    path.join(task.root, "b.py"),
    path.join(task.root, "lib", "renamed.py"),
  );
  const review = manager.collect(task.id, undefined, true);
  manager.decide(task.id, review.revision, "accept");
  assert.equal(
    fs.readFileSync(path.join(root, "lib", "renamed.py"), "utf8"),
    "second",
  );
  assert.equal(fs.readFileSync(path.join(root, "a.py"), "utf8"), "user change");
  assert.equal(git("ls-files", "--stage"), index);
});

test("restore is a new reviewed inverse batch, refuses newer edits", (t) => {
  const { root, manager } = setup(t);
  const task = manager.create("update", "inbox");
  fs.writeFileSync(path.join(task.root, "a.py"), "v2");
  fs.unlinkSync(path.join(task.root, "b.py"));
  fs.writeFileSync(path.join(task.root, "c.py"), "added");
  const review = manager.collect(task.id, undefined, true);
  manager.decide(task.id, review.revision, "accept");
  const restore = manager.restoreProposal(task.id, review.revision);
  assert.equal(fs.readFileSync(path.join(root, "a.py"), "utf8"), "v2");
  assert.equal(restore.changes.length, 3);
  manager.decide(restore.id, restore.revision, "accept");
  assert.equal(fs.readFileSync(path.join(root, "a.py"), "utf8"), "original");
  assert.equal(fs.readFileSync(path.join(root, "b.py"), "utf8"), "second");
  assert.equal(fs.existsSync(path.join(root, "c.py")), false);
  assert.throws(
    () => manager.restoreProposal(task.id, review.revision),
    /已变化/,
  );
});

test("manual mind map sync preserves curated layers and consumes only accepted feature evidence", (t) => {
  const { manager, root, scanner } = setup(t);
  const custom = JSON.stringify({
    projectName: "custom",
    generatedBy: "ai",
    layers: [
      {
        id: "base",
        name: "base",
        color: "#abc",
        role: "root",
        directories: ["."],
        entryFiles: [{ path: "b.py", label: "removed" }],
      },
    ],
    flows: [{ id: "old", title: "old", steps: ["step"], keyFiles: ["b.py"] }],
    graph: { nodes: [{ path: "b.py" }], edges: [] },
  });
  fs.writeFileSync(path.join(scanner.ideDir, "overview.json"), custom);
  const sync = new OverviewSync(scanner, manager);
  const map = new Map<string, number>();
  const file = path.join(scanner.ideDir, "overview-sync.json");
  const reject = manager.create("rejected", "codex");
  fs.writeFileSync(path.join(reject.root, "ignored.py"), "nothing");
  const denied = manager.collect(reject.id, undefined, true);
  manager.decide(denied.id, denied.revision, "reject");
  const task = manager.create("增加预售功能", "codex");
  fs.mkdirSync(path.join(task.root, "services"));
  fs.writeFileSync(
    path.join(task.root, "services", "presale.py"),
    "def reserve(): pass",
  );
  fs.writeFileSync(
    path.join(task.root, "a.py"),
    "from services.presale import reserve",
  );
  fs.unlinkSync(path.join(task.root, "b.py"));
  const rev = manager.collect(task.id, undefined, true, "预留商品。到货扣减。");
  assert.equal(sync.get(map).flows.length, 1);
  assert.equal(fs.existsSync(file), false);
  assert.ok(
    !sync.get(map, true).flows.some((f) => f.id.startsWith("accepted:")),
  );
  manager.decide(task.id, rev.revision, "accept");
  const pending = sync.get(map);
  assert.deepEqual(pending.pendingPaths, [
    "a.py",
    "b.py",
    "services/presale.py",
  ]);
  assert.ok(!pending.featureLabels?.["a.py"]);
  const result = sync.get(map, true);
  assert.deepEqual(result.pendingPaths, []);
  assert.equal(result.featureLabels?.services, "增加预售功能");
  assert.equal(result.flows.length, 1);
  assert.deepEqual(result.flows[0].steps, ["预留商品", "到货扣减"]);
  assert.deepEqual(result.graph?.edges, [
    { from: "a.py", to: "services/presale.py", label: "imports" },
  ]);
  assert.equal(result.graph?.nodes.length, 2);
  assert.equal(result.layers[0].name, "base");
  assert.equal(
    fs.readFileSync(path.join(scanner.ideDir, "overview.json"), "utf8"),
    custom,
  );
  fs.writeFileSync(
    path.join(root, "a.py"),
    "from services.presale import release",
  );
  const reloaded = new OverviewSync(scanner, manager).get(map);
  assert.deepEqual(reloaded.pendingPaths, ["a.py"]);
  assert.deepEqual(reloaded.flows[0].keyFiles, ["services/presale.py"]);
});
