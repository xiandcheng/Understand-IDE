import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { z } from "zod";
import type { ProjectScanner } from "./scanner.js";
import type { WorkspaceManager } from "./workspaces.js";
import type { ProjectOverview, ArchitectureFlow } from "./types.js";
import { atomicText } from "./transactions.js";

const manifest = z.object({
  syncedAt: z.string(),
  hashes: z.record(z.string(), z.string()),
  features: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      steps: z.array(z.string()),
      keyFiles: z.array(z.string()),
    }),
  ),
});
const digest = (s: string) => createHash("sha256").update(s).digest("hex");

// Only store local evidence. The author's overview and existing AI explanations stay intact.
export class OverviewSync {
  constructor(
    private scanner: ProjectScanner,
    private workspaces: WorkspaceManager,
    private knowledge?: import("./projectKnowledge.js").ProjectKnowledge,
  ) {}
  private features(hashes: Record<string, string>) {
    const features: ArchitectureFlow[] = [];
    for (const task of this.workspaces.summaries()) {
      if (
        task.status !== "accepted" ||
        ["run", "test", "restore"].includes(task.provider) ||
        !task.changeCount
      )
        continue;
      const current = this.workspaces
        .get(task.id)
        .changes.filter(
          (c) => c.after !== null && hashes[c.path] === digest(c.after),
        );
      const files = current.map((c) => c.path);
      if (!files.length) continue;
      const title = task.prompt.trim().split(/\r?\n/)[0].slice(0, 42);
      const steps = (task.rationale || title)
        .trim()
        .slice(0, 800)
        .split(/(?:\r?\n|。)+/)
        .filter(Boolean);
      features.push({
        id: "accepted:" + task.id,
        title,
        steps,
        keyFiles: files,
      });
    }
    return features;
  }
  get(pending: Map<string, number>, refresh = false): ProjectOverview {
    const file = path.join(this.scanner.ideDir, "overview-sync.json");
    if (fs.lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink())
      throw new Error("不能使用链接保存思路图");
    let saved: z.infer<typeof manifest> | undefined;
    if (fs.existsSync(file)) {
      try {
        saved = manifest.parse(JSON.parse(fs.readFileSync(file, "utf8")));
      } catch {
        /* Rebuild on the next explicit refresh. */
      }
    }
    const hashes: Record<string, string> = Object.create(null);
    const tree = this.scanner.scanTree(pending, Infinity, (name, content) => {
      hashes[name] = digest(content);
    });
    const knowledgeFlows = this.knowledge?.flows(hashes);
    const base = this.scanner.getProjectOverview(
      pending,
      refresh || !!saved || !!knowledgeFlows?.length,
      tree,
    );
    if (refresh) {
      const features = this.features(hashes);
      saved = { syncedAt: new Date().toISOString(), hashes, features };
      atomicText(file, JSON.stringify(saved));
    }
    const changed = new Set<string>();
    if (saved) {
      for (const name of [
        ...Object.keys(hashes),
        ...Object.keys(saved.hashes),
      ]) {
        if (hashes[name] !== saved.hashes[name]) changed.add(name);
      }
    } else {
      const custom = fs.statSync(
        path.join(this.scanner.ideDir, "overview.json"),
        { throwIfNoEntry: false },
      );
      for (const name of Object.keys(hashes)) {
        if (
          !custom ||
          (fs.statSync(path.join(this.scanner.projectRoot, name), {
            throwIfNoEntry: false,
          })?.mtimeMs ?? 0) > custom.mtimeMs
        )
          changed.add(name);
      }
      for (const node of base.graph?.nodes ?? [])
        if (!Object.hasOwn(hashes, node.path)) changed.add(node.path);
    }
    const labels: Record<string, string> = Object.create(null);
    const features: ArchitectureFlow[] = [];
    for (const feature of saved?.features ?? []) {
      const keyFiles = feature.keyFiles.filter(
        (p) => Object.hasOwn(hashes, p) && !changed.has(p),
      );
      if (!keyFiles.length) continue;
      features.push({ ...feature, keyFiles });
      for (const filePath of keyFiles) {
        const parts = filePath.split("/");
        while (parts.length) {
          labels[parts.join("/")] ??= feature.title;
          parts.pop();
        }
      }
    }
    for (const node of base.graph?.nodes ?? []) {
      if (labels[node.path])
        node.meaning = labels[node.path] + " · " + node.meaning;
    }
    return {
      ...base,
      flows: [...features, ...base.flows],
      knowledgeFlows,
      syncedAt: saved?.syncedAt,
      featureLabels: labels,
      pendingPaths: [...changed].sort(),
    };
  }
}
