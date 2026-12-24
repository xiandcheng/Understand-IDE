import { fileURLToPath } from "node:url";
import path from "node:path";
import fs from "node:fs";
import { createRequire } from "node:module";
import { randomBytes } from "node:crypto";
import type { WebSocket } from "ws";
import type { IPty } from "node-pty";
import { z } from "zod";
import type { AppSettings } from "./types.js";
import { executionEnv } from "./localOptions.js";

const screen = {
  cols: z.number().int().min(2).max(500),
  rows: z.number().int().min(1).max(200),
};
const message = z.discriminatedUnion("type", [
  z.object({ type: z.literal("start"), ...screen }).strict(),
  z.object({ type: z.literal("resize"), ...screen }).strict(),
  z.object({ type: z.literal("input"), data: z.string().max(65536) }).strict(),
]);

export function terminalEnv(root: string, settings: Partial<AppSettings>) {
  const env: Record<string, string> = {};
  for (const [key, val] of Object.entries(process.env)) {
    if (
      val &&
      !/^(?:PATH|NODE_OPTIONS|NODE_PATH|PROJECT_DIR|GRAPH_DIR|PWD|INIT_CWD|GIT_DIR|GIT_WORK_TREE|CONDA_PREFIX|VIRTUAL_ENV|CODEX_.*|UNDERSTAND_.*|ANTIGRAVITY_.*)$|TOKEN|SECRET|PASSWORD|API_KEY/i.test(
        key,
      )
    )
      env[key] = val;
  }
  const python = settings.pythonPath;
  const local: NodeJS.ProcessEnv = executionEnv(root, python || "");
  if (local.CONDA_PREFIX) env.CONDA_PREFIX = local.CONDA_PREFIX;
  if (local.VIRTUAL_ENV) env.VIRTUAL_ENV = local.VIRTUAL_ENV;
  env.PATH = [
    settings.nodePath ? path.dirname(settings.nodePath) : "",
    local.PATH,
  ]
    .filter(Boolean)
    .join(path.delimiter);
  env.TERM = "xterm-256color";
  env.PYTHONUTF8 = "1";
  return env;
}

export class TerminalService {
  private tickets = new Map<string, number>();
  private active = new Set<WebSocket>();
  issue() {
    for (const [ticket, until] of this.tickets)
      if (until < Date.now()) this.tickets.delete(ticket);
    if (this.tickets.size >= 32 || this.active.size >= 4)
      throw new Error("终端数量已达上限");
    const ticket = randomBytes(32).toString("hex");
    this.tickets.set(ticket, Date.now() + 15000);
    return ticket;
  }
  consume(ticket: string) {
    const expiry = this.tickets.get(ticket);
    this.tickets.delete(ticket);
    return !!expiry && expiry > Date.now() && this.active.size < 4;
  }
  attach(socket: WebSocket, root: string, settings: AppSettings) {
    this.active.add(socket);
    let pty: IPty | undefined;
    let closed = false;
    const finish = () => {
      if (closed) return;
      closed = true;
      clearTimeout(deadline);
      this.active.delete(socket);
      const child = pty;
      pty = undefined;
      try {
        child?.kill();
      } catch {
        /* Already exited */
      }
    };
    const deadline = setTimeout(() => socket.terminate(), 10000);
    socket.once("close", finish);
    socket.once("error", () => {
      finish();
      socket.terminate();
    });
    socket.on("message", (chunk, binary) => {
      if (closed) return;
      if (binary || !Buffer.isBuffer(chunk) || chunk.length > 100000)
        return socket.close(1009, "invalid input");
      let data: unknown;
      try {
        data = JSON.parse(chunk.toString());
      } catch {
        return socket.close(1007);
      }
      const m = message.safeParse(data).data;
      if (!m) return socket.close(1008);
      try {
        if (m.type === "start" && !pty) {
          clearTimeout(deadline);
          const req = createRequire(import.meta.url);
          const vendor = path.join(
            path.dirname(fileURLToPath(import.meta.url)),
            "vendor",
            "node-pty",
          );
          const driver: typeof import("node-pty") = req(
            fs.existsSync(vendor) ? vendor : "node-pty",
          );
          const windows = process.platform === "win32";
          const shell = windows
            ? path.join(
                process.env.SystemRoot || "C:\\Windows",
                "System32",
                "WindowsPowerShell",
                "v1.0",
                "powershell.exe",
              )
            : fs.existsSync("/bin/bash")
              ? "/bin/bash"
              : "/bin/sh";
          const args = windows
            ? ["-NoLogo", "-NoProfile"]
            : shell === "/bin/bash"
              ? ["--noprofile", "--norc", "-i"]
              : ["-i"];
          pty = driver.spawn(shell, args, {
            cwd: root,
            cols: m.cols,
            rows: m.rows,
            env: terminalEnv(root, settings),
            name: "xterm-256color",
          });
          pty.onData((data) => {
            if (socket.readyState !== 1) return;
            if (socket.bufferedAmount > 4 * 1024 * 1024) {
              socket.close(1013, "output too large");
              return;
            }
            socket.send(data);
          });
          pty.onExit(({ exitCode }) => {
            pty = undefined;
            if (socket.readyState === 1) socket.close(1000, "exit " + exitCode);
          });
        } else if (m.type === "resize" && pty) pty.resize(m.cols, m.rows);
        else if (m.type === "input" && pty) pty.write(m.data);
        else socket.close(1008);
      } catch (error) {
        console.warn(
          "Terminal unavailable:",
          error instanceof Error ? error.message : "unknown",
        );
        socket.close(1011, "terminal unavailable");
      }
    });
  }
  close() {
    for (const socket of this.active) socket.terminate();
  }
}
