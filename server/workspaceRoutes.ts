import type { Express } from "express";
import { AntigravityBridge } from "./antigravityBridge.js";
import { ProjectScanner } from "./scanner.js";
import { runDiscoveredTests, discoverTests } from "./testDiscovery.js";
import { atomicText } from "./transactions.js";
import path from "node:path";
import fs from "node:fs";
import { z } from "zod";

export function registerWorkspaceRoutes(
  app: Express,
  bridge: AntigravityBridge,
  onAccept?:()=>void,
) {
  const active = new Map<string, AbortController>();
  const idle = (id: string) => {
    if (active.has(id))
      throw new Error("工作区正在测试/修复，请完成或取消后再操作");
  };
  app.get("/api/workspaces", (req, res) => {
    const tasks =
      req.query.summary === "1"
        ? bridge.workspaces.summaries()
        : bridge.workspaces.list().map(({ base, ...task }) => task);
    res.json(
      tasks.map((task) => ({ ...task, operationRunning: active.has(task.id) })),
    );
  });
  app.get("/api/workspaces/:id", (req, res) => {
    try {
      const { base, ...task } = bridge.workspaces.get(req.params.id);
      const log = path.join(path.dirname(task.root), "results.json");
      const history = fs.existsSync(log)
        ? JSON.parse(fs.readFileSync(log, "utf8"))
        : [];
      res.json({ ...task, history, operationRunning: active.has(task.id) });
    } catch (error) {
      res.status(404).json({ error: String(error) });
    }
  });
  app.post("/api/workspaces/:id/collect", (req, res) => {
    try {
      idle(req.params.id);
      const { base, ...task } = bridge.workspaces.collect(req.params.id);
      res.json(task);
    } catch (error) {
      res.status(409).json({ error: String(error) });
    }
  });
  app.post("/api/workspaces/:id/restore", (req, res) => {
    try {
      idle(req.params.id);
      const task = bridge.workspaces.restoreProposal(
        req.params.id,
        req.body.revision,
      );
      res.json({ id: task.id });
    } catch (error) {
      res.status(409).json({ error: String(error) });
    }
  });
  app.post("/api/workspaces/:id/decision", (req, res) => {
    try {
      idle(req.params.id);
      if (
        typeof req.body.revision !== "string" ||
        !["accept", "reject"].includes(req.body.action)
      )
        throw new Error("revision/action 必填");
      const { base, ...task } = bridge.workspaces.decide(
        req.params.id,
        req.body.revision,
        req.body.action,
      );
      if(task.status==="accepted"||task.status==="rejected")bridge.recordDecision(task.id,task.status,task.changes.map(c=>c.path));
      if(task.status==="accepted")onAccept?.();
      res.json(task);
    } catch (error) {
      res.status(409).json({ error: String(error) });
    }
  });
  app.post("/api/workspaces/:id/cancel", (req, res) => {
    active.get(req.params.id)?.abort();
    res.json({ ok: true });
  });
  app.post("/api/workspaces/:id/test-plan", (req, res) => {
    try {
      const task = bridge.workspaces.get(req.params.id);
      if (typeof req.body.filePath !== "string")
        throw new Error("filePath 必填");
      res.json(
        discoverTests(
          task.root,
          req.body.filePath,
          bridge.getSettings().pythonPath,bridge.getSettings().nodePath,
        ),
      );
    } catch (error) {
      res.status(400).json({ error: String(error) });
    }
  });
  for (const operation of ["test", "repair", "generate"] as const)
    app.post(`/api/workspaces/:id/${operation}`, async (req, res) => {
      let controller: AbortController | undefined;
      try {
        idle(req.params.id);
        const task = bridge.workspaces.get(req.params.id);
        if (!["review", "queued", "interrupted"].includes(task.status))
          throw new Error("任务当前不可执行检查");
        if (typeof req.body.filePath !== "string")
          throw new Error("filePath 必填");
        controller = new AbortController();
        active.set(task.id, controller);
        if (
          req.body.revision !== undefined &&
          req.body.revision !== task.revision
        )
          throw new Error("工作区已更新，请重新加载");
        const result =
          operation === "generate"
            ? await bridge.generateTest(
                task.id,
                req.body.filePath,
                z.string().trim().min(1).max(5000).parse(req.body.requirement),
                controller.signal,
              )
            : operation === "repair"
              ? await bridge.repairWorkspace(
                  task.id,
                  req.body.filePath,
                  req.body.maxAttempts ?? 2,
                  controller.signal,
                )
              : await runDiscoveredTests(
                  new ProjectScanner(task.root),
                  req.body.filePath,
                  {
                    signal: controller.signal,
                    python: bridge.getSettings().pythonPath,node:bridge.getSettings().nodePath,
                  },
                );
        const log = path.join(path.dirname(task.root), "results.json");
        const history = fs.existsSync(log)
          ? JSON.parse(fs.readFileSync(log, "utf8"))
          : [];
        history.unshift({
          operation,
          filePath: req.body.filePath,
          createdAt: new Date().toISOString(),
          result,
        });
        atomicText(log, JSON.stringify(history.slice(0, 10)));
        res.json(result);
      } catch (error) {
        res.status(400).json({ error: String(error) });
      } finally {
        if (controller) active.delete(req.params.id);
      }
    });
}
