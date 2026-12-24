import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { ProjectScanner } from "./scanner.js";
import { DiffEngine } from "./diffEngine.js";
import { atomicText, type FileWrite } from "./transactions.js";

export interface WorkspaceTask {
  id: string;
  prompt: string;
  provider: string;
  root: string;
  status:
    "running" | "queued" | "review" | "accepted" | "rejected" | "interrupted";
  revision: string;
  base: Record<string, string>;
  changes: FileWrite[];
  createdAt: string;
  output?: string;
  rationale?:string;
}
const excluded = new Set([
  ".git",
  ".ua",
  ".understand-anything",
  "node_modules",
  ".venv",
  "venv",
  "dist",
  "build",
  "__pycache__",
  ".pytest_cache",
  ".aws",
  ".ssh",
  ".npmrc",
  ".pypirc",
  ".netrc",
]);
export function workspaceFiles(
  root: string,
  source?: ProjectScanner,
): Record<string, string> {
  const files: Record<string, string> = Object.create(null);
  let bytes = 0,
    count = 0;
  const walk = (directory: string, relative: string) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (excluded.has(entry.name.toLowerCase()) || /^\.env/i.test(entry.name))
        continue;
      const rel = relative ? `${relative}/${entry.name}` : entry.name;
      if (source?.excluded(rel, entry.isDirectory())) continue;
      const abs = path.join(directory, entry.name);
      if (source && entry.isSymbolicLink()) continue;
      if (entry.isSymbolicLink())
        throw new Error(`工作区不支持符号链接：${rel}`);
      if (entry.isDirectory()) {
        walk(abs, rel);
        continue;
      }
      if (!entry.isFile()) continue;
      const size = fs.statSync(abs).size;
      if (source && size > 2_000_000) continue;
      if (size > 2_000_000) throw new Error(`文件超过隔离副本上限：${rel}`);
      const buffer = fs.readFileSync(abs);
      const text = buffer.toString("utf8");
      if (buffer.includes(0) || !Buffer.from(text).equals(buffer)) {
        if (source) continue;
        throw new Error(`工作区暂不支持二进制/非 UTF8：${rel}`);
      }
      bytes += buffer.length;
      if (bytes > 50_000_000 || ++count > 10000)
        throw new Error("工作区超过 50MB/10000 文件上限");
      files[rel] = text;
    }
  };
  walk(root, "");
  return files;
}

export class WorkspaceManager {
  readonly directory: string;
  constructor(
    private scanner: ProjectScanner,
    private diff: DiffEngine,
  ) {
    this.directory = path.join(scanner.ideDir, "workspaces");
    fs.mkdirSync(this.directory, { recursive: true });
    for (const info of this.summaries())
      if (info.status === "running") {
        const task = this.get(info.id);
        task.status = "interrupted";
        this.save(task);
      }
  }
  private file(id: string) {
    if (!/^[a-f0-9-]{36}$/.test(id)) throw new Error("无效工作区 ID");
    return path.join(this.directory, id, "task.json");
  }
  private serialize(task: WorkspaceTask) {
    const { base, ...metadata } = task;
    return JSON.stringify(
      fs.existsSync(this.baseFile(task.id)) ? metadata : task,
    );
  }
  private baseFile(id: string) {
    return path.join(path.dirname(this.file(id)), "base.json");
  }
  private save(task: WorkspaceTask) {
    atomicText(this.file(task.id), this.serialize(task));
  }
  private metadata(id: string) {
    const task = JSON.parse(
      fs.readFileSync(this.file(id), "utf8"),
    ) as WorkspaceTask;
    if (task.id !== id) throw new Error("任务标识不匹配");
    for (const dir of [
      this.directory,
      path.join(this.directory, id),
      path.join(this.directory, id, "project"),
    ]) {
      if (fs.lstatSync(dir, { throwIfNoEntry: false })?.isSymbolicLink())
        throw new Error("工作区目录不能是链接");
    }
    task.root = path.join(this.directory, id, "project");
    return task;
  }
  previousTimeout(id:string){
    try {
      const {provider,output}=this.metadata(id);
      return provider==="codex" && /(?:CLI Agent timeout|timed out|连接超时)/i.test(output||"");
    } catch { return false; }
  }
  insightLocation(id:string){
    const {root,status,provider}=this.metadata(id);
    if(status==="rejected")throw new Error("任务已拒绝");
    const target=this.scanner.resolveSafePath(path.relative(this.scanner.projectRoot,path.join(root,".ua","ide","insight.json")));
    if(!target)throw new Error("分析结果路径无效");
    return {target,provider};
  }
  get(id: string): WorkspaceTask {
    const task = this.metadata(id);
    task.base ??= JSON.parse(fs.readFileSync(this.baseFile(id), "utf8"));
    return task;
  }
  summaries() {
    return fs
      .readdirSync(this.directory)
      .filter(
        (id) => /^[a-f0-9-]{36}$/.test(id) && fs.existsSync(this.file(id)),
      )
      .map((id) => {
        const { base, changes, output, ...info } = this.metadata(id);
        let rationale = info.rationale||info.prompt;
        if (output && info.provider==="llm-api") {
          try {
            const parsed=JSON.parse(output);
            if (typeof parsed?.summary==="string"&&parsed.summary.trim()) rationale=parsed.summary.trim();
          } catch { /* A repair log may contain plain text. */ }
        }
        return { ...info, changeCount: changes.length, changedPaths:changes.map(c=>c.path), rationale };
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  list(): WorkspaceTask[] {
    return fs
      .readdirSync(this.directory)
      .filter(
        (id) => /^[a-f0-9-]{36}$/.test(id) && fs.existsSync(this.file(id)),
      )
      .map((id) => this.get(id));
  }
  create(prompt: string, provider: string) {
    const base = workspaceFiles(this.scanner.projectRoot, this.scanner);
    const id = crypto.randomUUID(),
      root = path.join(this.directory, id, "project");
    fs.mkdirSync(root, { recursive: true });
    for (const [rel, content] of Object.entries(base)) {
      const dest = path.join(root, rel);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, content, { flag: "wx", mode: 0o600 });
    }
    const task: WorkspaceTask = {
      id,
      prompt,
      provider,
      root,
      status: "running",
      revision: crypto.randomUUID(),
      base,
      changes: [],
      createdAt: new Date().toISOString(),
    };
    atomicText(this.baseFile(id), JSON.stringify(base));
    this.save(task);
    return task;
  }
  collect(id: string, output?: string, providerFinished = false, summary?:string) {
    const task = this.get(id);
    if (task.status === "running" && !providerFinished)
      throw new Error("Agent 尚在运行，不能提前收集/审批");
    if (["accepted", "rejected"].includes(task.status))
      throw new Error("任务已审批");
    const current = workspaceFiles(task.root);
    task.changes = [
      ...new Set([...Object.keys(task.base), ...Object.keys(current)]),
    ]
      .sort()
      .flatMap((rel) => {
        const before = Object.hasOwn(task.base, rel) ? task.base[rel] : null,
          after = current[rel] ?? null;
        return before === after ? [] : [{ path: rel, before, after }];
      });
    task.revision = crypto.randomUUID();
    task.status = "review";
    task.output = output ?? task.output;
    if(task.changes.length && ["codex","claude","inbox","conversation-api"].includes(task.provider)){
      if(summary?.trim())task.rationale=summary.trim().slice(0,800);
      const meta=path.join(task.root,".ua","ide","change-plan.txt");
      const file=this.scanner.resolveSafePath(path.relative(this.scanner.projectRoot,meta));
      if(file){
        const stat=fs.statSync(file,{throwIfNoEntry:false});
        if(stat?.isFile()&&stat.size<=8192)task.rationale=fs.readFileSync(file,"utf8").trim().slice(0,800);
      }
    }
    this.save(task);
    return task;
  }
  queue(id: string, output: string) {
    const task = this.get(id);
    task.status = "queued";
    task.output = output;
    this.save(task);
    return task;
  }
  restoreProposal(id: string, revision: string) {
    const original = this.get(id);
    if (
      original.status !== "accepted" ||
      original.revision !== revision ||
      !original.changes.length
    )
      throw new Error("仅能为已接受的版本生成恢复提案");
    for (const change of original.changes) {
      if (
        !this.scanner.sourcePath(change.path) ||
        this.diff.transactions.read(change.path) !== change.after
      )
        throw new Error("原文件已变化，停止恢复 " + change.path);
    }
    const task = this.create("恢复任务 " + id + " 之前的版本", "restore");
    for (const change of original.changes) {
      const file = path.join(task.root, change.path);
      if (change.before === null) fs.rmSync(file, { force: true });
      else atomicText(file, change.before);
    }
    return this.collect(task.id, "恢复仍需独立审批", true);
  }
  decide(id: string, revision: string, action: "accept" | "reject") {
    const task = this.get(id);
    if (
      task.status !== "review" ||
      task.revision !== revision ||
      !["accept", "reject"].includes(action)
    )
      throw new Error("任务审批已过期或状态无效");
    // Freeze the reviewed candidate. Collect must be repeated if it changed after review.
    if (action === "accept") {
      const current = workspaceFiles(task.root);
      const reviewed: Record<string, string> = Object.assign(
        Object.create(null),
        task.base,
      );
      for (const change of task.changes) {
        if (change.after === null) delete reviewed[change.path];
        else reviewed[change.path] = change.after;
      }
      if (
        JSON.stringify(Object.entries(current).sort()) !==
        JSON.stringify(Object.entries(reviewed).sort())
      )
        throw new Error("候选工作区已变化，请重新收集审阅");
      for (const change of task.changes)
        if (!this.scanner.sourcePath(change.path))
          throw new Error("审批路径不在扫描范围内");
    }
    const relative = path
      .relative(this.scanner.projectRoot, this.file(id))
      .replace(/\\/g, "/");
    const before = this.diff.transactions.read(relative);
    if (
      !before ||
      JSON.parse(before).revision !== revision ||
      JSON.parse(before).status !== "review"
    )
      throw new Error("审批状态已改变");
    task.status = action === "accept" ? "accepted" : "rejected";
    const metadata = { path: relative, before, after: this.serialize(task) };
    if (action === "accept")
      this.diff.commitWorkspace(task.changes, [metadata]);
    else this.diff.transactions.commit([metadata]);
    return task;
  }
}
