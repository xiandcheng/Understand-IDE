import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { createHash } from "node:crypto";
import path from "node:path";
import fs from "node:fs";
import { z } from "zod";
import { atomicText } from "./transactions.js";
import type { AntigravityTask } from "./types.js";

const thread = z.object({
  thread: z.object({
    id: z.string().min(1),
    projectId: z.string().nullish(),
    forkedFromId: z.string().nullable().optional(),
  }),
  cwd: z.string(),
  model: z.string().optional(),
});
const event = z.object({
  id: z.union([z.number(), z.string()]).optional(),
  method: z.string().optional(),
  params: z.unknown().optional(),
  result: z.unknown().optional(),
  error: z.object({ message: z.string() }).optional(),
});
const completion = z.object({
  threadId: z.string(),
  turn: z.object({
    status: z.string(),
    error: z.object({ message: z.string() }).nullish(),
  }),
});
const message = z.object({
  threadId: z.string(),
  item: z.object({ type: z.literal("agentMessage"), text: z.string() }),
});

type Pending = {
  resolve: (v: unknown) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
};
export function cliEnv(cwd: string) {
  return {
    ...Object.fromEntries(
      Object.entries(process.env).filter(
        ([key]) =>
          !/^(?:PROJECT_DIR|GRAPH_DIR|GIT_DIR|GIT_WORK_TREE|UNDERSTAND_.*|ANTIGRAVITY_.*|NODE_TEST_CONTEXT|PWD|INIT_CWD|CODEX_THREAD_ID|CODEX_SESSION_ID)$/i.test(
            key,
          ),
      ),
    ),
    GIT_CEILING_DIRECTORIES: path.dirname(cwd),
  };
}

// One private stdio connection per turn. Only thread IDs persist between workspaces.
class Client {
  private readonly child;
  private readonly closed: Promise<void>;
  private seq = 0;
  private requests = new Map<number, Pending>();
  private notify?: (method: string, params: unknown) => void;
  private failure?: Error;
  private rejectTurn?: (error: Error) => void;
  constructor(command: string, root: string) {
    const script = /\.[cm]?js$/i.test(command);
    this.child = spawn(
      script ? process.execPath : command,
      [...(script ? [command] : []), "app-server", "--listen", "stdio://"],
      { cwd: root, env: cliEnv(root), shell: false, windowsHide: true },
    );
    this.child.stderr.resume();
    this.child.on("error", (e) => this.fail(e));
    this.child.stdin.on("error", (e) => this.fail(e));
    this.closed = new Promise((resolve) =>
      this.child.once("close", () => {
        this.fail(new Error("Codex 会话服务已退出"));
        resolve();
      }),
    );
    createInterface({ input: this.child.stdout }).on("line", (line) => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(line);
      } catch {
        return;
      }
      const item = event.safeParse(parsed).data;
      if (!item) return;
      if (item.method) {
        if (item.id !== undefined) {
          // No interactive permission grants, auth exchanges or tool execution in the web proxy.
          this.send({
            id: item.id,
            error: {
              code: -32601,
              message: "Interactive requests unavailable",
            },
          });
        } else this.notify?.(item.method, item.params);
        return;
      }
      if (typeof item.id !== "number") return;
      const pending = this.requests.get(item.id);
      if (!pending) return;
      this.requests.delete(item.id);
      clearTimeout(pending.timer);
      if (item.error)
        pending.reject(new Error(item.error.message.slice(0, 500)));
      else pending.resolve(item.result);
    });
  }
  private fail(error: Error) {
    this.failure = error;
    for (const r of this.requests.values()) {
      clearTimeout(r.timer);
      r.reject(error);
    }
    this.requests.clear();
    this.rejectTurn?.(error);
  }
  private send(value: unknown) {
    this.child.stdin.write(JSON.stringify(value) + "\n");
  }
  request(method: string, params: object) {
    return new Promise<unknown>((resolve, reject) => {
      if (this.failure) {
        reject(this.failure);
        return;
      }
      const id = ++this.seq;
      const timer = setTimeout(() => {
        this.requests.delete(id);
        reject(new Error("Codex 未响应 " + method));
      }, 30000);
      this.requests.set(id, { resolve, reject, timer });
      this.send({ method, id, params });
    });
  }
  async init() {
    await this.request("initialize", {
      // Local project identity APIs are capability-gated on current Codex hosts.
      capabilities: { experimentalApi: true },
      clientInfo: {
        name: "understand_ide",
        title: "Understand-IDE",
        version: "0.6.0",
      },
    });
    this.send({ method: "initialized", params: {} });
  }
  async turn(
    id: string,
    cwd: string,
    prompt: string,
    model: string | undefined,
    readOnly: boolean,
    effort?: string,
    progress?: (label: string, preview?: string) => void,
    signal?: AbortSignal,
    meter?: (value:number)=>void,
  ) {
    signal?.throwIfAborted();
    let preview = "",
      reported = 0;
    let reply = "";
    let turnId = "";
    return new Promise<string>((resolve, reject) => {
      const interrupt = () => {
        if (turnId)
          this.send({
            method: "turn/interrupt",
            id: ++this.seq,
            params: { threadId: id, turnId },
          });
        finish(
          new Error(
            signal?.aborted
              ? "已取消"
              : "Codex 超过 10 分钟未完成，请检查连接与副本",
          ),
        );
      };
      const timer = setTimeout(interrupt, 600000);
      signal?.addEventListener("abort", interrupt, { once: true });
      const finish = (error?: Error) => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", interrupt);
        this.notify = undefined;
        this.rejectTurn = undefined;
        if (error) reject(error);
        else resolve(reply.trim());
      };
      this.rejectTurn = finish;
      const totals=new Set<number>();
      this.notify = (method, params) => {
        if(method==="thread/tokenUsage/updated"){
          const notice=z.object({threadId:z.string(),turnId:z.string(),tokenUsage:z.object({total:z.object({totalTokens:z.number().int().nonnegative()}),last:z.object({totalTokens:z.number().int().nonnegative()})})}).safeParse(params).data;
          if(notice?.threadId===id && (!turnId||turnId===notice.turnId) && !totals.has(notice.tokenUsage.total.totalTokens)){
            totals.add(notice.tokenUsage.total.totalTokens);
            meter?.(notice.tokenUsage.last.totalTokens);
          }
          return;
        }
        if (method === "item/agentMessage/delta") {
          const part = z
            .object({ threadId: z.string(), delta: z.string() })
            .safeParse(params).data;
          if (part?.threadId === id) {
            preview = (preview + part.delta).slice(-2400);
            if (Date.now() - reported > 200) {
              reported = Date.now();
              progress?.("正在生成回复…", preview);
            }
          }
          return;
        }
        const notice = z
          .object({
            threadId: z.string(),
            willRetry: z.boolean().optional(),
            item: z.object({ type: z.string() }).optional(),
          })
          .safeParse(params).data;
        if (notice?.threadId === id) {
          if (method === "error" && notice.willRetry)
            progress?.("连接中断，Codex 正在重试…");
          if (method === "item/started") {
            const stage = notice.item?.type;
            if (stage === "commandExecution") progress?.("正在执行命令…");
            if (stage === "fileChange") progress?.("正在修改副本…");
            if (stage === "agentMessage") {
              preview = "";
              reported = 0;
              progress?.("正在生成回复…");
            }
            if (stage === "reasoning") progress?.("正在思考…");
          }
        }
        if (method === "item/completed") {
          const entry = message.safeParse(params).data;
          if (entry?.threadId === id) reply = entry.item.text;
        }
        if (method === "turn/completed") {
          const entry = completion.safeParse(params).data;
          if (entry?.threadId !== id) return;
          if (entry.turn.status === "completed") finish();
          else
            finish(
              new Error(entry.turn.error?.message || "Codex 未完成本轮请求"),
            );
        }
      };
      void this.request("turn/start", {
        threadId: id,
        cwd,
        model: model || undefined,
        effort,
        approvalPolicy: "never",
        sandboxPolicy: readOnly
          ? { type: "readOnly", networkAccess: false }
          : {
              type: "workspaceWrite",
              writableRoots: [cwd],
              networkAccess: false,
              excludeSlashTmp: true,
              excludeTmpdirEnvVar: true,
            },
        input: [{ type: "text", text: prompt }],
      })
        .then((data) => {
          turnId =
            z.object({ turn: z.object({ id: z.string() }) }).safeParse(data)
              .data?.turn.id ?? "";
        })
        .catch(finish);
    });
  }
  async close() {
    this.child.stdin.end();
    const timer = setTimeout(() => this.child.kill(), 1800);
    try {
      await this.closed;
    } finally {
      clearTimeout(timer);
    }
  }
}

const project = z.object({
  id: z.string().min(1),
  roots: z.array(z.object({ path: z.string() })),
});
const projects = z.object({
  data: z.array(project),
  nextCursor: z.string().nullish(),
});
const ordinaryPath = (p: string) => p.replace(/^\\\\\?\\/, "");
const sameRoot = (a: string, b: string) =>
  path.relative(ordinaryPath(a), ordinaryPath(b)) === "";
export async function resolveDesktopProject(
  client: Pick<Client, "request">,
  root: string,
) {
  const matches = (p: z.infer<typeof project>) =>
    p.roots.some((r) => sameRoot(r.path, root));
  let cursor: string | undefined;
  for (let page = 0; page < 50; page++) {
    const list = projects.parse(
      await client.request("project/list", { cursor, limit: 100 }),
    );
    const found = list.data.find(matches);
    if (found) return found.id;
    if (!list.nextCursor) {
      const key = createHash("sha256")
        .update(process.platform === "win32" ? root.toLowerCase() : root)
        .digest("hex");
      const result = z
        .object({ project })
        .parse(
          await client.request("project/create", {
            name: path.basename(root) || root,
            roots: [{ path: root }],
            idempotencyKey: key,
          }),
        );
      if (!matches(result.project)) throw new Error("Codex 项目目录不一致");
      return result.project.id;
    }
    cursor = list.nextCursor;
  }
  throw new Error("Codex 项目过多，请先在桌面端打开项目");
}
const index = z.object({
  parent: z.string(),
  branches: z.record(z.string(), z.string()),
});
type Index = z.infer<typeof index>;
export class CodexSessions {
  private readonly file: string;
  private serial: Promise<void> = Promise.resolve();
  constructor(
    private readonly projectRoot: string,
    ideDir: string,
  ) {
    this.file = path.join(ideDir, "codex-sessions.json");
  }
  private async open(
    client: Client,
    command: string,
    task: AntigravityTask,
    cwd: string,
    model: string | undefined,
    readOnly: boolean,
  ) {
    const config = {
      approvalPolicy: "never",
      sandbox: readOnly ? "read-only" : "workspace-write",
      cwd,
      model: model || undefined,
    };
    if (fs.lstatSync(this.file, { throwIfNoEntry: false })?.isSymbolicLink())
      throw new Error("会话文件不能是链接");
    const ids: Index = fs.existsSync(this.file)
      ? index.parse(JSON.parse(fs.readFileSync(this.file, "utf8")))
      : { parent: "", branches: {} };
    const save = () => atomicText(this.file, JSON.stringify(ids));
    const name = path.basename(this.projectRoot);
    const title = (rpc: Client, threadId: string, label: string) =>
      rpc.request("thread/name/set", { threadId, name: label.slice(0, 100) });
    // Match the actual project root, never the disposable working directory.
    // Desktop metadata is optional for CLIs without project APIs.
    const projectId = await resolveDesktopProject(
      client,
      this.projectRoot,
    ).catch((error) => {
      console.warn(
        "Codex 项目未关联",
        error instanceof Error ? error.message.slice(0, 280) : "未知错误",
      );
      return undefined;
    });
    if (!ids.parent) {
      // A loaded thread keeps its original cwd on resume. Close the bootstrap
      // connection before opening the first read-only question in a copy.
      const bootstrap = new Client(command, cwd);
      try {
        await bootstrap.init();
        const parent = thread.parse(
          await bootstrap.request("thread/start", {
            ...config,
            cwd: this.projectRoot,
            projectId,
            sandbox: "read-only",
          }),
        );
        ids.parent = parent.thread.id;
        await bootstrap.request("thread/inject_items", {
          threadId: ids.parent,
          items: [
            {
              type: "message",
              role: "developer",
              content: [
                {
                  type: "input_text",
                  text: "Understand-IDE 项目会话。各轮提供独立副本。只在本轮指定副本中操作，不使用历史目录，不自动合并。",
                },
              ],
            },
          ],
        });
        await title(bootstrap, ids.parent, name + " · 项目对话");
      } finally {
        await bootstrap.close();
      }
      save();
    }
    const key = task.parentConversationId ? task.conversationId : undefined;
    const existing = key ? ids.branches[key] : ids.parent;
    const current = thread.parse(
      existing
        ? await client.request("thread/resume", {
            ...config,
            threadId: existing,
            excludeTurns: true,
          })
        : await client.request("thread/fork", {
            ...config,
            threadId: ids.parent,
            excludeTurns: true,
          }),
    );
    if (
      !sameRoot(cwd, current.cwd) ||
      (existing && existing !== current.thread.id)
    )
      throw new Error("Codex 没有绑定当前副本，本轮已停止");
    if (key && !existing) {
      if (
        current.thread.forkedFromId &&
        current.thread.forkedFromId !== ids.parent
      )
        throw new Error("Codex 项目父会话不匹配");
      ids.branches[key] = current.thread.id;
      save();
      await title(
        client,
        current.thread.id,
        name +
          " · " +
          (task.branchFolder || task.topic || task.prompt).slice(0, 50),
      );
    }
    task.codexProjectId = current.thread.projectId || undefined;
    if (projectId && !current.thread.projectId) {
      try {
        const assigned = await client.request("thread/metadata/update", {
          threadId: current.thread.id,
          projectId,
        });
        task.codexProjectId = z
          .object({ thread: z.object({ projectId: z.literal(projectId) }) })
          .safeParse(assigned).data?.thread.projectId;
      } catch (error) {
        console.warn(
          "Codex 项目归属未更新",
          error instanceof Error ? error.message.slice(0, 280) : "未知错误",
        );
      }
    }
    task.codexThreadId = current.thread.id;
    task.codexParentId = key ? ids.parent : undefined;
    task.codexModel = model || current.model;
    return current.thread.id;
  }
  async run(
    command: string,
    task: AntigravityTask,
    cwd: string,
    prompt: string,
    model?: string,
    progress?: (label: string, preview?: string) => void,
    signal?: AbortSignal,
    meter?: (value:number)=>void,
  ) {
    const client = new Client(command, cwd);
    try {
      await client.init();
      const readOnly = task.kind === "ask" || task.kind === "explain";
      const opened = this.serial.then(() =>
        this.open(client, command, task, cwd, model, readOnly),
      );
      this.serial = opened.then(
        () => undefined,
        () => undefined,
      );
      const id = await opened;
      signal?.throwIfAborted();
      progress?.("已派发，等待 Codex 响应…");
      return await client.turn(
        id,
        cwd,
        prompt,
        model,
        readOnly,
        task.codexEffort,
        progress,
        signal,
        meter,
      );
    } finally {
      await client.close();
    }
  }
}
