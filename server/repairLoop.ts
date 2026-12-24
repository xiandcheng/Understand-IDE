import fs from "node:fs";
import path from "node:path";
import { ProjectScanner } from "./scanner.js";
import { workspaceFiles } from "./workspaces.js";
import { runDiscoveredTests, discoverTests } from "./testDiscovery.js";
import { atomicText } from "./transactions.js";
import type { TestRunResult } from "./types.js";

export interface RepairRound {
  attempt: number;
  result: TestRunResult;
  before: string;
  after?: string;
}
/** Repair only the requested source. The caller supplies a provider; tests/contracts are immutable. */
export async function repairCandidate(
  root: string,
  filePath: string,
  maxAttempts: number,
  repair: (input: {
    source: string;
    failure: TestRunResult;
    signal: AbortSignal;
  }) => Promise<string>,
  signal?: AbortSignal,
  python?: string,
  node?:string,
) {
  if (!Number.isInteger(maxAttempts) || maxAttempts < 0 || maxAttempts > 3)
    throw new Error("修复次数必须为 0–3");
  const scanner = new ProjectScanner(root),
    abs = scanner.sourcePath(filePath);
  if (!abs || !fs.existsSync(abs)) throw new Error("无效修复文件");
  const plan = discoverTests(root, filePath,python,node);
  if (
    plan.files.includes(filePath) ||
    /(^|\/)(?:tests?|__tests__|test_[^/]+)(\/|$)|(_test|\.test|\.spec)\./i.test(
      filePath,
    )
  )
    throw new Error("不能自动修改验收测试");
  const combined = AbortSignal.any([
    AbortSignal.timeout(120000),
    ...(signal ? [signal] : []),
  ]);
  const rounds: RepairRound[] = [];
  const history = path.join(scanner.ideDir, `repair-${Date.now()}.json`);
  for (let attempt = 0; attempt <= maxAttempts; attempt++) {
    const before = fs.readFileSync(abs, "utf8");
    const result = await runDiscoveredTests(scanner, filePath, {
      signal: combined,
      python,node,
    });
    const round: RepairRound = { attempt, result, before };
    rounds.push(round);
    atomicText(history, JSON.stringify(rounds));
    if (
      result.status !== "failed" ||
      attempt === maxAttempts ||
      combined.aborted
    )
      break;
    const frozen = workspaceFiles(root);
    const after = await repair({
      source: before,
      failure: result,
      signal: combined,
    });
    if (combined.aborted) throw new Error("自动修复已取消或超过总时限");
    if (JSON.stringify(workspaceFiles(root)) !== JSON.stringify(frozen))
      throw new Error("修复期间工作区变化，拒绝覆盖");
    if (typeof after !== "string") throw new Error("模型未返回完整源文件");
    atomicText(abs, after);
    round.after = after;
    atomicText(history, JSON.stringify(rounds));
  }
  return { rounds, history };
}
