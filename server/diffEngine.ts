import { atomicText, TransactionManager, type FileWrite } from "./transactions.js";
import fs from "fs";
import path from "path";
import crypto from "crypto";
import { diffLines } from "diff";
import chokidar, { type FSWatcher } from "chokidar";
import { parseCodeBlocks } from "./blockParser.js";
import { detectLanguage, ProjectScanner } from "./scanner.js";
import type {
  ChangePlanSummary,
  DiffLine,
  DiffSource,
  FeatureChangeGroup,
  FileTreeNode,
  PendingBlockDiff,
} from "./types.js";

function encodeSnapName(relPath: string): string {
  return crypto.createHash("sha1").update(relPath).digest("hex") + ".snap";
}

export class DiffEngine {
  readonly transactions: TransactionManager;
  private baselineExists = new Map<string, boolean>();
  private proposals = new Map<string, {base: string; content: string;reason?:string;source?:DiffSource}>();
  private scanner: ProjectScanner;
  private snapshotsDir: string;
  private reasonsByFile = new Map<string, { reason: string; source: DiffSource }>();
  private globalActiveAgent: { source: DiffSource; reason: string; expiresAt: number } | null = null;
  private pendingByFile = new Map<string, PendingBlockDiff[]>();
  private watcher: FSWatcher | null = null;
  private onChangeCallback: ((filePath: string, diffs: PendingBlockDiff[]) => void) | null = null;
  private suppressWatchUntil = new Map<string, number>();

  constructor(scanner: ProjectScanner) {
    this.scanner = scanner;
    this.transactions = new TransactionManager(scanner);
    this.transactions.recover();
    this.snapshotsDir = path.join(scanner.ideDir, "snapshots");
    fs.mkdirSync(this.snapshotsDir, { recursive: true });
    const index = path.join(this.snapshotsDir, "index.json");
    if (fs.existsSync(index)) this.baselineExists = new Map(JSON.parse(fs.readFileSync(index, "utf8")));
    const saved = path.join(scanner.ideDir, "proposals.json");
    if (fs.existsSync(saved)) {
      const entries: Array<[string, {base: string; content: string;reason?:string;source?:DiffSource}]> = JSON.parse(fs.readFileSync(saved, "utf8"));
      this.proposals = new Map(entries);
    }
  }

  private persistProposals() {
    const file = path.join(this.scanner.ideDir, "proposals.json");
    atomicText(file,JSON.stringify([...this.proposals]));
  }

  private workingFile(relPath: string) {
    const abs = this.scanner.resolveSafePath(relPath);
    const read = this.scanner.readTextFile(relPath) ?? (abs && !fs.existsSync(abs) && this.baselineExists.has(relPath)
      ? {content: "", sizeBytes: 0, lineCount: 0, language: detectLanguage(relPath)} : null);
    const proposal = this.proposals.get(relPath);
    return read && proposal ? {...read, content: proposal.content} : read;
  }

  private snapPath(relPath: string): string {
    return path.join(this.snapshotsDir, encodeSnapName(relPath));
  }

  /**
   * Proactively warm baseline snapshots for all project files at startup so that
   * ANY agent (Antigravity, Codex, Claude Code, custom LLM API, external scripts)
   * editing ANY file immediately triggers Cursor-style Red/Green Diff blocks!
   */
  warmBaselines() {
    const tree = this.scanner.scanTree(new Map(), Number.POSITIVE_INFINITY);
    const walk = (nodes: FileTreeNode[]) => {
      for (const n of nodes) {
        if (n.type === "file") {
          const sp = this.snapPath(n.path);
          if (!fs.existsSync(sp)) {
            const read = this.scanner.readTextFile(n.path);
            if (read) {
              this.setBaseline(n.path, read.content,true,false);
            }
          } else {
            if (!this.baselineExists.has(n.path)) this.baselineExists.set(n.path,true);
          }
        } else if (n.children) {
          walk(n.children);
        }
      }
    };
    walk(tree);
    atomicText(path.join(this.snapshotsDir,"index.json"),JSON.stringify([...this.baselineExists]));
    for (const rel of this.baselineExists.keys()) this.recomputeFileDiffs(rel);
  }

  ensureBaseline(relPath: string): string | null {
    const sp = this.snapPath(relPath);
    if (fs.existsSync(sp)) {
      return fs.readFileSync(sp, "utf-8");
    }
    const read = this.scanner.readTextFile(relPath);
    if (!read) return null;
    this.setBaseline(relPath, read.content);
    return read.content;
  }

  setBaseline(relPath: string, content: string, exists = true, flush=true) {
    atomicText(this.snapPath(relPath),content);
    this.baselineExists.set(relPath, exists);
    if(flush) atomicText(path.join(this.snapshotsDir,"index.json"),JSON.stringify([...this.baselineExists]));
  }

  markNextChangeReason(relPath: string, reason: string, source: DiffSource = "antigravity") {
    this.reasonsByFile.set(relPath, { reason, source });
  }

  /**
   * Mark a workspace-wide active agent turn (e.g. Codex CLI / Claude Code / Antigravity)
   * so any file it touches in the next window gets attributed to that agent!
   */
  markWorkspaceAgentActivity(source: DiffSource, reason: string, ttlMs = 120_000) {
    this.globalActiveAgent = { source, reason, expiresAt: Date.now() + ttlMs };
  }

  startWatching(onChange: (filePath: string, diffs: PendingBlockDiff[]) => void) {
    this.onChangeCallback = onChange;
    this.watcher = chokidar.watch(this.scanner.projectRoot, {
      ignored:(absolute,stats)=>{
        const rel=path.relative(this.scanner.projectRoot,absolute).replace(/\\/g,"/");
        return !!rel && (rel.endsWith(".tmp")||this.scanner.excluded(rel,stats?.isDirectory()));
      },
      followSymlinks:false,
      persistent: true,
      ignoreInitial: true,
      awaitWriteFinish: { stabilityThreshold: 180, pollInterval: 50 },
    });

    const handleDiskEvent = (absPath: string, isNewFile: boolean) => {
      const relPath = path.relative(this.scanner.projectRoot, absPath).replace(/\\/g, "/");
      if(!this.scanner.sourcePath(relPath)||relPath.endsWith(".tmp"))return;

      if (isNewFile && !fs.existsSync(this.snapPath(relPath))) {
        // Brand new file created by an agent -> baseline is empty string so all lines show green!
        this.setBaseline(relPath, "", false);
      }

      const diffs = this.recomputeFileDiffs(relPath);
      this.onChangeCallback?.(relPath, diffs);
    };

    this.watcher.on("change", (p) => handleDiskEvent(p, false));
    this.watcher.on("add", (p) => handleDiskEvent(p, true));
    this.watcher.on("unlink", (p) => handleDiskEvent(p, false));
    return this.watcher;
  }

  stopWatching() {
    this.watcher?.close().catch(() => {});
  }

  private resolveAttribution(relPath: string): { reason: string; source: DiffSource } {
    const proposal=this.proposals.get(relPath);
    if(proposal?.source&&proposal.reason)return {reason:proposal.reason,source:proposal.source};
    const specific = this.reasonsByFile.get(relPath);
    if (specific) return specific;
    return {
      reason: "外部已写入修改，来源待确认。",
      source: "external",
    };
  }

  recomputeFileDiffs(relPath: string): PendingBlockDiff[] {
    const baseline = this.ensureBaseline(relPath);
    const current = this.workingFile(relPath);
    if (baseline === null || !current) {
      this.reasonsByFile.delete(relPath);
      this.pendingByFile.delete(relPath);
      return [];
    }

    const absPath = this.scanner.resolveSafePath(relPath);
    const exists = Boolean(absPath && fs.existsSync(absPath));
    const baselineExists = this.baselineExists.get(relPath) ?? true;
    if (baseline === current.content && exists === baselineExists) {
      this.reasonsByFile.delete(relPath);
      this.pendingByFile.delete(relPath);
      return [];
    }

    const blocks = parseCodeBlocks(current.content, detectLanguage(relPath), relPath);
    const changes = diffLines(baseline, current.content);
    const meta = this.resolveAttribution(relPath);

    const hunks: PendingBlockDiff[] = [];
    let oldLineCursor = 1;
    let newLineCursor = 1;

    let i = 0;
    while (i < changes.length) {
      const part = changes[i];
      const partLines = part.value.replace(/\r\n/g, "\n").split("\n");
      if (partLines[partLines.length - 1] === "") partLines.pop();

      if (!part.added && !part.removed) {
        oldLineCursor += partLines.length;
        newLineCursor += partLines.length;
        i++;
        continue;
      }

      const hunkOldStart = oldLineCursor;
      const hunkNewStart = newLineCursor;
      const removedLines: string[] = [];
      const addedLines: string[] = [];
      const diffLineItems: DiffLine[] = [];

      while (i < changes.length && (changes[i].added || changes[i].removed)) {
        const cur = changes[i];
        const lines = cur.value.replace(/\r\n/g, "\n").split("\n");
        if (lines[lines.length - 1] === "") lines.pop();

        if (cur.removed) {
          for (const l of lines) {
            removedLines.push(l);
            diffLineItems.push({ type: "remove", content: l, oldLine: oldLineCursor++ });
          }
        } else if (cur.added) {
          for (const l of lines) {
            addedLines.push(l);
            diffLineItems.push({ type: "add", content: l, newLine: newLineCursor++ });
          }
        }
        i++;
      }

      const hunkOldEnd = Math.max(hunkOldStart, oldLineCursor - 1);
      const hunkNewEnd = Math.max(hunkNewStart, newLineCursor - 1);

      const matchedBlock =
        blocks.find((b) => hunkNewStart <= b.endLine && hunkNewEnd >= b.startLine) ??
        blocks[blocks.length - 1];

      const hunkId = `diff-${crypto
        .createHash("sha1")
        .update(JSON.stringify([baseline,current.content,relPath,exists,baselineExists,this.proposals.has(relPath),hunkNewStart,hunkNewEnd,hunkOldStart,hunkOldEnd]))
        .digest("hex")
        .slice(0, 24)}`;

      hunks.push({
        mode: this.proposals.has(relPath) ? "proposal" : "external-written",
        id: hunkId,
        filePath: relPath,
        blockId: matchedBlock?.id,
        blockName: matchedBlock?.name ?? path.basename(relPath),
        startLine: hunkNewStart,
        endLine: hunkNewEnd,
        oldStartLine: hunkOldStart,
        oldEndLine: hunkOldEnd,
        oldCode: removedLines.join("\n"),
        newCode: addedLines.join("\n"),
        lines: diffLineItems,
        summary: `修改了 ${matchedBlock?.name ?? relPath}（+${addedLines.length} / -${removedLines.length} 行）`,
        reason: meta.reason,
        source: meta.source,
        createdAt: new Date().toISOString(),
        additions: addedLines.length,
        deletions: removedLines.length,
      });
    }

    if (!hunks.length && exists !== baselineExists) {
      hunks.push({id: `exist-${encodeSnapName(`${relPath}:${exists}:${baselineExists}`)}`, mode: "external-written",
        filePath: relPath, blockName: path.basename(relPath), startLine: 1, endLine: 1,
        oldStartLine: 1, oldEndLine: 1, oldCode: "", newCode: "", lines: [],
        summary: exists ? "新增空文件" : "删除空文件", source: "external", createdAt: new Date().toISOString(), additions: 0, deletions: 0});
    }
    if (hunks.length > 0) {
      this.pendingByFile.set(relPath, hunks);
    } else {
      this.reasonsByFile.delete(relPath);
      this.pendingByFile.delete(relPath);
    }
    return hunks;
  }

  getPendingDiffsForFile(relPath: string): PendingBlockDiff[] {
    return this.recomputeFileDiffs(relPath);
  }

  getAllPendingDiffs(): PendingBlockDiff[] {
    const all: PendingBlockDiff[] = [];
    for (const [relPath] of this.pendingByFile) {
      all.push(...this.recomputeFileDiffs(relPath));
    }
    return all;
  }

  getPendingCountMap(): Map<string, number> {
    const map = new Map<string, number>();
    for (const [file, list] of this.pendingByFile) {
      if (list.length > 0) map.set(file, list.length);
    }
    return map;
  }

  /** IDs bind the complete baseline and working content. Never widen an empty selection. */
  private prepareDecision(relPath: string, ids: string[], action: "accept" | "reject") {
    if(!this.scanner.sourcePath(relPath))throw new Error("审批路径无效");
    const diskBefore=this.transactions.read(relPath);
    const hunks = this.recomputeFileDiffs(relPath);
    if (!ids.length || ids.some(id => !hunks.some(h => h.id === id))) {
      throw new Error("审批冲突：修改已过期或未选择修改，请刷新后重试");
    }
    const proposal = this.proposals.get(relPath);
    if (proposal && !(action==="reject" && hunks.every(h=>ids.includes(h.id))) && this.scanner.readTextFile(relPath)?.content !== proposal.base) throw new Error("审批冲突：提案生成后原文件已变化");
    const baseline = this.ensureBaseline(relPath);
    const current = this.workingFile(relPath);
    const abs = this.scanner.resolveSafePath(relPath);
    if (baseline === null || !current || !abs) throw new Error("文件不可读取");
    const selected = new Set(ids);
    const changes = diffLines(baseline, current.content);
    let result = "";
    let index = 0;
    for (let i = 0; i < changes.length;) {
      const part = changes[i];
      if (!part.added && !part.removed) { result += part.value; i++; continue; }
      let before = "", after = "";
      while (i < changes.length && (changes[i].added || changes[i].removed)) {
        const change = changes[i++];
        if (change.removed) before += change.value;
        else after += change.value;
      }
      const hunk = hunks[index++];
      if (!hunk) throw new Error("Diff 范围不一致");
      const chosen = selected.has(hunk.id);
      result += action === "accept" ? (chosen ? after : before) : (chosen ? before : after);
    }
    if(this.transactions.read(relPath)!==diskBefore)throw new Error("文件已变化");
    return { relPath, abs, result, current: diskBefore ?? undefined,
      allSelected: hunks.every(h => selected.has(h.id)),
      diskExists: fs.existsSync(abs), baseExists: this.baselineExists.get(relPath) ?? true };
  }

  acceptHunk(relPath: string, diffId: string): PendingBlockDiff[] {
    this.applyGroupDecision("accept", [{filePath: relPath, diffId}]);
    return this.recomputeFileDiffs(relPath);
  }

  rejectHunk(relPath: string, diffId: string): PendingBlockDiff[] {
    this.applyGroupDecision("reject", [{filePath: relPath, diffId}]);
    return this.recomputeFileDiffs(relPath);
  }

  /**
   * Group all pending hunks across the workspace into coherent Feature Change Groups
   * ("变更整体思路") so the user can review what features were changed and Accept/Reject by feature!
   */
  buildChangePlanSummary(): ChangePlanSummary {
    const all = this.getAllPendingDiffs();
    if (all.length === 0) {
      return {
        overallRationale: "当前工作区没有待审阅的修改。任何智能体（Antigravity / Codex / Claude / LLM API）修改代码后，会自动按功能归类展示在这里。",
        totalFeatures: 0,
        totalFiles: 0,
        totalHunks: 0,
        totalAdditions: 0,
        totalDeletions: 0,
        groups: [],
      };
    }

    // Group hunks by functional domain / semantic file role
    const bucketMap = new Map<
      string,
      {
        title: string;
        rationale: string;
        source: DiffSource;
        files: Set<string>;
        highlights: Set<string>;
        items: FeatureChangeGroup["items"];
        additions: number;
        deletions: number;
      }
    >();

    const classifyFeature = (d: PendingBlockDiff): { key: string; title: string; rationale: string } => {
      const dir = path.dirname(d.filePath);
      const groupName = dir && dir !== "." ? `${dir} 模块功能变更` : "根目录修改";
      return {
        key: JSON.stringify([d.source==="external"?dir:"",d.source,d.reason]),
        title: d.source==="external"?groupName:"提案修改",
        rationale: d.reason || `集中调整 ${groupName} 相关逻辑与实现细节。`,
      };
    };

    for (const d of all) {
      const cls = classifyFeature(d);
      let bucket = bucketMap.get(cls.key);
      if (!bucket) {
        bucket = {
          title: cls.title,
          rationale: cls.rationale,
          source: d.source,
          files: new Set<string>(),
          highlights: new Set<string>(),
          items: [],
          additions: 0,
          deletions: 0,
        };
        bucketMap.set(cls.key, bucket);
      }
      bucket.files.add(d.filePath);
      bucket.highlights.add(`${path.basename(d.filePath)} :: ${d.blockName}`);
      bucket.items.push({
        filePath: d.filePath,
        diffId: d.id,
        blockName: d.blockName,
        additions: d.additions,
        deletions: d.deletions,
      });
      bucket.additions += d.additions;
      bucket.deletions += d.deletions;
    }

    const groups: FeatureChangeGroup[] = Array.from(bucketMap.entries()).map(([id, b]) => ({
      id,
      title: b.title,
      rationale: b.rationale,
      source: b.source,
      files: Array.from(b.files),
      highlights: Array.from(b.highlights).slice(0, 6),
      items: b.items,
      hunkCount: b.items.length,
      additions: b.additions,
      deletions: b.deletions,
    }));

    const uniqueFiles = new Set(all.map((d) => d.filePath));
    const totalAdditions = all.reduce((acc, d) => acc + d.additions, 0);
    const totalDeletions = all.reduce((acc, d) => acc + d.deletions, 0);

    const featureNames = groups.map((g) => `「${g.title}」`).join("、");
    return {
      overallRationale: `本轮变更共涵盖 ${groups.length} 项功能（${featureNames}），涉及 ${uniqueFiles.size} 个文件、${all.length} 处代码块（+${totalAdditions} / -${totalDeletions} 行）。你可以按下方功能列表逐项审阅并一键确认或回滚。`,
      totalFeatures: groups.length,
      totalFiles: uniqueFiles.size,
      totalHunks: all.length,
      totalAdditions,
      totalDeletions,
      groups,
    };
  }

  /**
   * Batch accept or reject a list of {filePath, diffId} belonging to a single feature group.
   */
  applyGroupDecision(
    action: "accept" | "reject",
    items: Array<{ filePath: string; diffId: string }>
  ): { touchedFiles: string[]; allDiffs: PendingBlockDiff[] } {
    if (!items.length || !["accept", "reject"].includes(action)) throw new Error("请选择明确的审批范围");
    const byFile = new Map<string, string[]>();
    for (const item of items) {
      if (!item || typeof item.filePath !== "string" || typeof item.diffId !== "string") throw new Error("无效审批参数");
      byFile.set(item.filePath, [...(byFile.get(item.filePath) ?? []), item.diffId]);
    }
    // Validate every file before the first write. Each file is calculated from one version.
    const prepared = [...byFile].map(([file, ids]) => this.prepareDecision(file, ids, action));
    for (const change of prepared) {
      if (this.scanner.readTextFile(change.relPath)?.content !== change.current) throw new Error("审批冲突：磁盘内容已变化");
    }
    const nextProposals = new Map([...this.proposals].map(([key,value])=>[key,{...value}]));
    const nextExists = new Map(this.baselineExists);
    const writes: FileWrite[] = [];
    const add = (absolute: string, after: string | null) => {
      const relative = path.relative(this.scanner.projectRoot,absolute).replace(/\\/g,"/");
      const source=prepared.find(item=>item.abs===absolute);
      writes.push({path:relative,before:source ? source.current ?? null : this.transactions.read(relative),after});
    };
    for (const change of prepared) {
      const proposal = nextProposals.get(change.relPath);
      if (proposal) {
        if (action === "accept") {
          add(change.abs,change.result); add(this.snapPath(change.relPath),change.result);
          nextExists.set(change.relPath,true); proposal.base = change.result;
        } else proposal.content=change.result;
        if(proposal.base===proposal.content) nextProposals.delete(change.relPath);
      } else if(action === "accept") {
        add(this.snapPath(change.relPath),change.result);
        nextExists.set(change.relPath,change.diskExists || !change.allSelected);
      } else add(change.abs,change.allSelected && !change.baseExists ? null : change.result);
    }
    add(path.join(this.snapshotsDir,"index.json"),JSON.stringify([...nextExists]));
    add(path.join(this.scanner.ideDir,"proposals.json"),JSON.stringify([...nextProposals]));
    this.transactions.commit(writes);
    this.proposals=nextProposals; this.baselineExists=nextExists;
    for(const change of prepared) this.recomputeFileDiffs(change.relPath);
    return { touchedFiles: [...byFile.keys()], allDiffs: this.getAllPendingDiffs() };
  }

  commitWorkspace(writes: FileWrite[], metadata: FileWrite[]) {
    const nextExists = new Map(this.baselineExists);
    const all = [...writes];
    for(const write of writes) {
      if(!this.scanner.sourcePath(write.path))throw new Error("无效文件路径");
      if(fs.existsSync(this.snapPath(write.path)) && this.recomputeFileDiffs(write.path).length) throw new Error(`请先审批已有外部差异：${write.path}`);
      if(this.proposals.has(write.path)) throw new Error(`文件已有待审提案：${write.path}`);
      const snap = path.relative(this.scanner.projectRoot,this.snapPath(write.path)).replace(/\\/g,"/");
      all.push({path:snap,before:this.transactions.read(snap),after:write.after ?? ""});
      nextExists.set(write.path,write.after!==null);
    }
    const index = path.relative(this.scanner.projectRoot,path.join(this.snapshotsDir,"index.json")).replace(/\\/g,"/");
    all.push({path:index,before:this.transactions.read(index),after:JSON.stringify([...nextExists])},...metadata);
    const id=this.transactions.commit(all);
    this.baselineExists=nextExists;
    for(const write of writes) {
      const diffs=this.recomputeFileDiffs(write.path);
      this.onChangeCallback?.(write.path,diffs);
    }
    return id;
  }

  applyProposedFileContent(
    relPath: string,
    newContent: string,
    reason: string,
    source: DiffSource = "antigravity"
  ): PendingBlockDiff[] {
    const abs = this.scanner.resolveSafePath(relPath);
    if (!abs) throw new Error("Invalid file path");
    if (typeof newContent !== "string" || newContent.includes("\0") || Buffer.byteLength(newContent)>512*1024) throw new Error("newContent 必须为不超过 512 KiB 的文本");
    const disk = this.scanner.readTextFile(relPath);
    if (!disk) throw new Error("目前提案仅支持已有可读文本文件");
    const prior = this.proposals.get(relPath);
    if (prior) throw new Error("该文件已有待审提案，请先审批或拒绝");
    if(newContent===disk.content)return [];
    if (!prior && this.recomputeFileDiffs(relPath).length) throw new Error("请先审批已有外部修改，再创建提案");
    this.ensureBaseline(relPath);
    this.proposals.set(relPath, {base: disk.content, content: newContent,reason,source});
    this.persistProposals();
    this.markNextChangeReason(relPath, reason, source);
    const diffs = this.recomputeFileDiffs(relPath);
    this.onChangeCallback?.(relPath, diffs);
    return diffs;
  }
}
