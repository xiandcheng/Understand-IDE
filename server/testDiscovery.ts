import {defaultPython,executionEnv} from "./localOptions.js";
import fs from "node:fs";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import { ProjectScanner } from "./scanner.js";
import { workspaceFiles } from "./workspaces.js";
import { hashText } from "./blockParser.js";
import type { TestRunResult } from "./types.js";

export interface TestPlan {
  runner: "pytest" | "vitest" | "jest" | "node" | "none";
  files: string[];
  executable: string;
  args: string[];
}
export function discoverTests(
  root: string,
  filePath: string,
  python?: string,
  node?:string,
): TestPlan {
  const sources = workspaceFiles(root);
  const files = Object.keys(sources);
  const stem = path
    .basename(filePath)
    .replace(/\.[^.]+$/, "")
    .replace(/\.(test|spec)$/, "")
    .replace(/^test_/, "")
    .replace(/_test$/, "");
  const tests = files
    .filter((file) => {
      if (file.endsWith(".py") !== filePath.endsWith(".py")) return false;
      if (!/\.(?:py|[cm]?[jt]sx?)$/i.test(filePath)) return false;
      const name = path.basename(file);
      if (
        file !== filePath &&
        /^test_.*\.py$|_test\.py$|\.(test|spec)\.[cm]?[jt]sx?$/.test(name)
      ) {
        const source = sources[file] ?? "";
        if (filePath.endsWith(".py")) {
          const module = filePath.slice(0, -3).replaceAll("/", ".");
          if (
            [...source.matchAll(/^\s*(?:from|import)\s+([\w.]+)/gm)].some(
              (match) => match[1] === module || match[1] === stem,
            )
          )
            return true;
        } else {
          const target = filePath.replace(/\.[^.]+$/, "");
          if (
            [
              ...source.matchAll(
                /(?:\bfrom\s*|\brequire\s*\(\s*|\bimport\s*\(\s*)["'](\.[^"']+)["']/g,
              ),
            ].some(
              (match) =>
                path.posix
                  .join(path.posix.dirname(file), match[1])
                  .replace(/\.[cm]?[jt]sx?$/, "") === target,
            )
          )
            return true;
        }
      }
      return (
        name === `test_${stem}.py` ||
        name === `${stem}_test.py` ||
        new RegExp(
          `^${stem.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\.(test|spec)\\.[cm]?[jt]sx?$`,
        ).test(name)
      );
    })
    .sort();
  if (tests.some((file) => file.startsWith("-")))
    throw new Error("测试文件名不能以 - 开头");
  if (!tests.length)
    return { runner: "none", files: [], executable: "", args: [] };
  if (filePath.endsWith(".py"))
    return {
      runner: "pytest",
      files: tests.filter((f) => f.endsWith(".py")),
      executable: python || defaultPython(),
      args: ["-m", "pytest", ...tests.filter((f) => f.endsWith(".py")), "-q"],
    };
  let dependencies: Record<string, unknown> = {};
  const pkg = path.join(root, "package.json");
  if (fs.existsSync(pkg)) {
    const data = JSON.parse(fs.readFileSync(pkg, "utf8"));
    dependencies = { ...data.dependencies, ...data.devDependencies };
  }
  if (dependencies.vitest)
    return {
      runner: "vitest",
      files: tests,
      executable: node||process.execPath,
      args: [
        path.join(root, "node_modules/vitest/vitest.mjs"),
        "run",
        ...tests,
      ],
    };
  if (dependencies.jest)
    return {
      runner: "jest",
      files: tests,
      executable: node||process.execPath,
      args: [
        path.join(root, "node_modules/jest/bin/jest.js"),
        "--runInBand",
        "--runTestsByPath",
        ...tests,
      ],
    };
  return {
    runner: "node",
    files: tests,
    executable: node||process.execPath,
    args: ["--test", "--test-reporter=tap", ...tests],
  };
}
export async function runDiscoveredTests(
  scanner: ProjectScanner,
  filePath: string,
  options: { signal?: AbortSignal; timeoutMs?: number; python?: string;node?:string } = {},
): Promise<TestRunResult> {
  if (!scanner.sourcePath(filePath)) throw new Error("无效测试目标");
  const started = Date.now(),
    plan = discoverTests(scanner.projectRoot, filePath, options.python,options.node);
  const version = () =>
    hashText(JSON.stringify(workspaceFiles(scanner.projectRoot)));
  const targetVersion = version();
  const base = {
    id: crypto.randomUUID(),
    filePath,
    testType: "unit" as const,
    targetVersion,
    createdAt: new Date().toISOString(),
    command: [plan.executable, ...plan.args]
      .map((a) => JSON.stringify(a))
      .join(" "),
  };
  const early = (
    status: TestRunResult["status"],
    output: string,
  ): TestRunResult => ({
    ...base,
    status,
    output,
    passed: false,
    exitCode: -1,
    durationMs: Date.now() - started,
  });
  if (options.signal?.aborted) return early("cancelled", "测试已取消");
  if (!plan.files.length)
    return early(
      "no-tests",
      "未发现同名或直接导入的关联测试；未执行功能测试。可将测试命名为 test_<模块>.py 或 <模块>.test.ts。",
    );
  if (
    ["vitest", "jest"].includes(plan.runner) &&
    !fs.existsSync(plan.args[0] ?? "")
  )
    return early(
      "environment-missing",
      `候选工作区缺少 ${plan.runner}，请在隔离目录准备依赖后重试。`,
    );
  return new Promise((resolve) => {
    let stdout = "",
      stderr = "",
      settled = false,
      timedOut = false,
      cancelled = false;
    const environment: NodeJS.ProcessEnv=executionEnv(scanner.projectRoot,plan.executable);
    environment.CI = "1";
    environment.NODE_ENV = "test";
    const child = spawn(plan.executable, plan.args, {
      cwd: scanner.projectRoot,
      shell: false,
      windowsHide: true,
      detached: process.platform !== "win32",
      env: environment,
    });
    const terminate = () => {
      if (!child.pid) return;
      if (process.platform === "win32")
        spawnSync("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], {
          windowsHide: true,
          stdio: "ignore",
        });
      else {
        try {
          process.kill(-child.pid, "SIGKILL");
        } catch {
          child.kill();
        }
      }
    };
    const stop = () => {
      cancelled = true;
      terminate();
    };
    options.signal?.addEventListener("abort", stop, { once: true });
    const timer = setTimeout(() => {
      timedOut = true;
      terminate();
    }, options.timeoutMs ?? 20_000);
    const finish = (code: number, status: TestRunResult["status"]) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", stop);
      if (status === "passed" && plan.runner === "node") {
        const cases = [...stdout.matchAll(/^# Subtest: (.+)$/gm)].map((match) =>
          match[1]?.trim(),
        );
        const onlyFileWrappers = cases.every((name) =>
          plan.files.some(
            (file) =>
              name === file || name === path.resolve(scanner.projectRoot, file),
          ),
        );
        if (
          !cases.length ||
          onlyFileWrappers ||
          /# pass 0(?:\r?\n|$)/.test(stdout)
        )
          status = "no-tests";
      }
      if (
        status === "passed" &&
        plan.runner === "pytest" &&
        !/\b[1-9]\d* passed\b/.test(stdout)
      )
        status = "no-tests";
      try {
        if (version() !== targetVersion) status = "stale";
      } catch (error) {
        status = "stale";
        stderr += `\n无法验证测试后工作区版本：${String(error)}`;
      }
      resolve({
        ...base,
        status,
        passed: status === "passed",
        exitCode: code,
        durationMs: Date.now() - started,
        output: `${plan.runner} 关联测试（文件名或导入匹配，非覆盖率证明）：${status}\n${stdout}\n${stderr}`,
      });
    };
    child.stdout.on("data", (data) => {
      stdout = (stdout + data).slice(-100000);
    });
    child.stderr.on("data", (data) => {
      stderr = (stderr + data).slice(-100000);
    });
    child.on("error", (error) => {
      stderr += error.message;
      finish(-1, "environment-missing");
    });
    child.on("close", (code) =>
      finish(
        code ?? -1,
        cancelled
          ? "cancelled"
          : timedOut
            ? "timeout"
            : code === 0
              ? "passed"
              : plan.runner === "pytest" && code === 5
                ? "no-tests"
                : /No module named pytest/.test(stderr)
                  ? "environment-missing"
                  : "failed",
      ),
    );
  });
}
