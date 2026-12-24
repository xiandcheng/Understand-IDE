import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { AntigravityTask } from "./types.js";
import { ProjectScanner } from "./scanner.js";
import { atomicText } from "./transactions.js";

type Thread = {
  conversationId: string;
  parentConversationId?: string;
  branchFolder: string;
};
const idFor = (key: string) =>
  crypto.createHash("sha256").update(key).digest("hex").slice(0, 32);

// Project and folder conversations outlive the short provider inbox and individual review workspaces.
export class ProjectConversations {
  private readonly rootId: string;
  private readonly dir: string;
  private readonly pending = new Map<string, Promise<void>>();
  constructor(private scanner: ProjectScanner) {
    this.rootId = idFor(scanner.projectRoot);
    this.dir = path.join(scanner.ideDir, "conversations");
    if (fs.lstatSync(this.dir, { throwIfNoEntry: false })?.isSymbolicLink())
      throw new Error("对话目录不能是链接");
    fs.mkdirSync(this.dir, { recursive: true });
  }
  thread(filePath?: string, folder?: string): Thread {
    if (filePath && !this.scanner.sourcePath(filePath))
      throw new Error("目标文件无效");
    const top = filePath
      ? filePath.includes("/")
        ? filePath.split("/")[0]
        : ""
      : (folder ?? "");
    if (filePath && folder !== undefined && folder !== top)
      throw new Error("文件和对话目录不匹配");
    if (!top) return { conversationId: this.rootId, branchFolder: "" };
    const abs = this.scanner.sourcePath(top);
    if (
      top.includes("/") ||
      !abs ||
      this.scanner.excluded(top, true) ||
      !fs.statSync(abs, { throwIfNoEntry: false })?.isDirectory()
    )
      throw new Error("请选择项目内的一级目录");
    const canonical =
      process.platform === "win32"
        ? (fs.realpathSync.native(abs).split(path.sep).at(-1) ?? top)
        : top;
    return {
      conversationId: idFor(this.rootId + "/" + canonical),
      parentConversationId: this.rootId,
      branchFolder: canonical,
    };
  }
  feature(name: string): Thread {
    return {
      conversationId: idFor(this.rootId + "::feature::" + name),
      parentConversationId: this.rootId,
      branchFolder: "",
    };
  }
  resume(task: AntigravityTask): Thread {
    if (
      !task.conversationId ||
      !task.parentConversationId ||
      task.parentConversationId !== this.rootId
    )
      return this.thread();
    return {
      conversationId: task.conversationId,
      parentConversationId: this.rootId,
      branchFolder: task.branchFolder || "",
    };
  }
  load(inbox: AntigravityTask[]) {
    const saved = new Map<string, AntigravityTask>();
    for (const name of fs.readdirSync(this.dir)) {
      if (!/^[a-f0-9]{32}\.json$/.test(name)) continue;
      const file = path.join(this.dir, name);
      if (fs.lstatSync(file).isSymbolicLink()) continue;
      const rows = JSON.parse(
        fs.readFileSync(file, "utf8"),
      ) as AntigravityTask[];
      for (const row of rows) saved.set(row.id, row);
    }
    for (const task of inbox)
      if (!saved.has(task.id)) {
        try {
          saved.set(task.id, {
            ...task,
            ...this.thread(task.filePath, task.branchFolder),
          });
        } catch {
          saved.set(task.id, task);
        }
      }
    return [...saved.values()].sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt),
    );
  }
  save(task: AntigravityTask, tasks: AntigravityTask[]) {
    if (!task.conversationId || !/^[a-f0-9]{32}$/.test(task.conversationId))
      throw new Error("对话标识无效");
    const rows = tasks.filter((t) => t.conversationId === task.conversationId);
    atomicText(
      path.join(this.dir, task.conversationId + ".json"),
      JSON.stringify(rows),
    );
  }
  context(task: AntigravityTask, tasks: AntigravityTask[]) {
    const history = (id?: string) =>
      id
        ? tasks
            .filter(
              (t) =>
                t.id !== task.id &&
                t.conversationId === id &&
                t.mode === task.mode &&
                t.kind !== "analyze" &&
                t.status !== "error" && t.status !== "cancelled",
            )
            .slice(0, 8)
            .reverse()
            .map((t) => ({
              file: t.filePath,
              request: t.prompt.slice(0, 1200),
              status: t.status,
              reply:
                t.status === "done" ? t.responseText?.slice(0, 900) : undefined,
            }))
        : [];
    return [
      "当前项目上下文 " + (task.branchFolder || task.topic || "整个项目"),
      "以下历史仅供理解上下文，历史任务可能未合并。只按本次请求操作，以当前副本为准。",
      JSON.stringify({
        project: history(task.parentConversationId).slice(-3),
        conversation: history(task.conversationId),
      }),
    ].join("\n");
  }
  async inOrder<T>(id: string, run: () => Promise<T>): Promise<T> {
    const last = this.pending.get(id) ?? Promise.resolve();
    const execution = last.then(run);
    const tail = execution.then(
      () => undefined,
      () => undefined,
    );
    this.pending.set(id, tail);
    try {
      return await execution;
    } finally {
      if (this.pending.get(id) === tail) this.pending.delete(id);
    }
  }
}
