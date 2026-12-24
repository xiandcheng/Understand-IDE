import { createServer } from "vite";
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import assert from "node:assert/strict";
import net from "node:net";
const root = fs.mkdtempSync(path.join(os.tmpdir(), "Understand dev "));
const probe = net.createServer();
probe.listen(0, "127.0.0.1");
await once(probe, "listening");
const port = probe.address().port;
await new Promise((resolve) => probe.close(resolve));
const child = spawn(
  process.execPath,
  ["--import", "tsx", "server/index.ts", root],
  {
    env: { ...process.env, PORT: String(port), UNDERSTAND_REQUIRE_TOKEN: "0" },
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  },
);
let vite;
let ws;
try {
  fs.writeFileSync(path.join(root, "sample.js"), "export const x=1;");
  const serverUrl = "http://127.0.0.1:" + port;
  let ready = false;
  for (let i = 0; i < 80; i++) {
    try {
      if ((await fetch(serverUrl + "/api/status")).ok) {
        ready = true;
        break;
      }
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.ok(ready);
  vite = await createServer({
    optimizeDeps: { noDiscovery: true, include: [] },
    configFile: "web/vite.config.ts",
    server: {
      port: 0,
      // This probe checks HMR injection, not file changes. Avoid creating
      // watchers and background transforms while tearing down the Vite server.
      watch: null,
      preTransformRequests: false,
      proxy: {
        "/api": { target: serverUrl },
        "/ws": { target: serverUrl.replace("http", "ws"), ws: true },
      },
    },
  });
  await vite.listen();
  const url = "http://127.0.0.1:" + vite.httpServer.address().port;
  assert.match(await (await fetch(url)).text(), /@vite\/client/);
  assert.match(
    await (await fetch(url + "/src/App.tsx")).text(),
    /import.meta.hot/,
  );
  assert.equal(
    (
      await (
        await fetch(url + "/api/file?path=sample.js", {
          headers: { origin: url },
        })
      ).json()
    ).content,
    "export const x=1;",
  );
  ws = new WebSocket(url.replace("http", "ws") + "/ws");
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("ws timeout")), 5000);
    ws.onmessage = (e) => {
      try {
        assert.equal(JSON.parse(e.data).event, "status");
      } catch (error) {
        reject(error);
      }
      ws.onclose = () => {
        clearTimeout(timer);
        resolve();
      };
      ws.close();
    };
    ws.onerror = reject;
  });
} finally {
  try {
    ws?.close();
    if (vite) {
      vite.httpServer.closeAllConnections();
      await Promise.race([
        vite.close(),
        new Promise((_, reject) =>
          setTimeout(
            () => reject(new Error("Vite shutdown timed out")),
            5000,
          ).unref(),
        ),
      ]);
    }
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      const exit = once(child, "exit");
      child.kill();
      await exit;
    }
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    fs.rmSync(root, { recursive: true, force: true });
  }
}
console.log(
  "PASS dev: TS backend, Vite HMR client, React hot module, API + WebSocket proxy",
);
