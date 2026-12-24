import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import net from "node:net";
import { createHash } from "node:crypto";

// Guard recovery and task state before touching a project's IDE data.
// The kernel releases Windows named pipes and Linux abstract sockets on exit.
export function withProjectLock(root: string, start: () => void) {
  const real = fs.realpathSync.native(root);
  const id = createHash("sha256")
    .update(process.platform === "win32" ? real.toLowerCase() : real)
    .digest("hex")
    .slice(0, 32);
  const name = "understand-ide-" + id;
  const endpoint =
    process.platform === "win32"
      ? "\\\\.\\pipe\\" + name
      : process.platform === "linux"
        ? "\0" + name
        : path.join(os.tmpdir(), name + ".sock");
  const lock = net.createServer((socket) => socket.destroy());
  lock.on("error", (error: NodeJS.ErrnoException) => {
    if (error.code === "EADDRINUSE")
      console.error("项目已有运行中的 Understand-IDE 服务，请使用现有窗口。");
    else console.error("无法锁定项目", error.message);
    process.exitCode = 1;
  });
  lock.listen({ path: endpoint, exclusive: true }, () => {
    lock.unref();
    process.once("exit", () => lock.close());
    start();
  });
}
