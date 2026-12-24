import ignore from "ignore";
import fs from "fs";
import path from "path";
import { execSync } from "child_process";
import type {
  ArchitectureFlow,
  ArchitectureLayer,
  FileTreeNode,
  OverviewGraphEdge,
  OverviewGraphNode,
  ProjectOverview,
} from "./types.js";

const IGNORED_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  ".next",
  ".nuxt",
  ".venv",
  "venv",
  "__pycache__",
  ".ua",
  ".understand-anything",
  ".my-ua",
  ".pytest_cache",
  ".mypy_cache",
  ".idea",
  ".vscode",
  "coverage",
  "target",
  ".turbo",
]);

const IGNORED_FILES = new Set([
  "pnpm-lock.yaml",
  "package-lock.json",
  "yarn.lock",
  "Cargo.lock",
  "poetry.lock",
  ".DS_Store",
  "Thumbs.db",
]);

const MAX_FILE_BYTES = 512 * 1024;

export function detectLanguage(filePath: string): string {
  const ext = path.extname(filePath).slice(1).toLowerCase();
  const map: Record<string, string> = {
    py: "python",
    ts: "typescript",
    tsx: "tsx",
    js: "javascript",
    jsx: "jsx",
    mjs: "javascript",
    cjs: "javascript",
    json: "json",
    md: "markdown",
    css: "css",
    scss: "css",
    html: "markup",
    yml: "yaml",
    yaml: "yaml",
    go: "go",
    rs: "rust",
    java: "java",
    c: "c",
    h: "c",
    cpp: "cpp",
    hpp: "cpp",
    cs: "csharp",
    sh: "bash",
    ps1: "powershell",
    sql: "sql",
    toml: "toml",
  };
  return map[ext] ?? "text";
}

const DIR_MEANING_HINTS: Record<string, { zh: string; en: string; ja: string }> = {
  src: { zh: "核心源码目录", en: "Core source code", ja: "コアソースコード" },
  server: { zh: "后端服务与接口层", en: "Backend server & API", ja: "バックエンドサーバー" },
  web: { zh: "前端界面与交互模块", en: "Web frontend UI", ja: "Webフロントエンド" },
  client: { zh: "客户端应用源码", en: "Client application", ja: "クライアントアプリ" },
  components: { zh: "可复用 UI 组件库", en: "Reusable UI components", ja: "再利用UIコンポーネント" },
  pages: { zh: "页面路由视图", en: "Page route views", ja: "ページビュー" },
  api: { zh: "接口路由与控制器", en: "API routes & handlers", ja: "APIルート" },
  auth: { zh: "用户认证与权限校验", en: "Authentication & authorization", ja: "認証・認可" },
  billing: { zh: "计费与订单流水", en: "Billing & payment flows", ja: "課金・決済処理" },
  utils: { zh: "通用工具函数库", en: "Shared utility helpers", ja: "共通ユーティリティ" },
  lib: { zh: "核心库与基础封装", en: "Core libraries", ja: "コアライブラリ" },
  hooks: { zh: "自定义 Hooks 与生命周期", en: "Custom hooks", ja: "カスタムフック" },
  models: { zh: "数据模型与 Schema", en: "Data models & schemas", ja: "データモデル" },
  services: { zh: "核心业务逻辑服务", en: "Business domain services", ja: "ビジネスサービス" },
  tests: { zh: "自动化测试用例集", en: "Automated test suite", ja: "自動テストスイート" },
  test: { zh: "单元测试与验证", en: "Unit tests", ja: "単体テスト" },
  scripts: { zh: "自动化构建与运维脚本", en: "Automation & build scripts", ja: "自動化スクリプト" },
  docs: { zh: "架构与使用文档", en: "Project documentation", ja: "ドキュメント" },
  skills: { zh: "Agent 技能定义目录", en: "Agent skill definitions", ja: "エージェントスキル" },
  agents: { zh: "子代理角色配置", en: "Subagent definitions", ja: "サブエージェント定義" },
  packages: { zh: "Monorepo 子包集合", en: "Monorepo packages", ja: "モノレポパッケージ" },
  bin: { zh: "命令行启动入口", en: "CLI executables", ja: "CLI起動スクリプト" },
  assets: { zh: "静态图标与媒体资源", en: "Static assets & media", ja: "静的アセット" },
  config: { zh: "环境与系统配置", en: "Configuration files", ja: "設定ファイル" },
};

const FILE_MEANING_HINTS: Record<string, { zh: string; en: string; ja: string }> = {
  "package.json": { zh: "Node 项目依赖与脚本清单", en: "Node manifest & scripts", ja: "パッケージ定義・スクリプト" },
  "tsconfig.json": { zh: "TypeScript 编译与路径配置", en: "TypeScript compiler config", ja: "TypeScriptコンパイル設定" },
  "vite.config.ts": { zh: "Vite 构建与开发代理配置", en: "Vite build & dev proxy", ja: "Viteビルド・プロキシ設定" },
  "README.md": { zh: "项目说明与快速上手指南", en: "Project overview & guide", ja: "プロジェクト概要・ガイド" },
  "requirements.txt": { zh: "Python 依赖包清单", en: "Python dependencies", ja: "Python依存パッケージ" },
  "pyproject.toml": { zh: "Python 项目元信息与构建配置", en: "Python project metadata", ja: "Pythonプロジェクト設定" },
  "main.py": { zh: "Python 应用主入口", en: "Python main entry point", ja: "Pythonメインエントリー" },
  "app.py": { zh: "Web 服务应用入口", en: "Web application entry", ja: "Webアプリ起動口" },
  "index.ts": { zh: "模块统一导出或服务入口", en: "Module barrel or entry", ja: "モジュールエントリー" },
  "main.tsx": { zh: "React 前端挂载启动入口", en: "React root mount entry", ja: "Reactマウント入口" },
  "App.tsx": { zh: "应用根组件与主布局", en: "Root application layout", ja: "ルートUIコンポーネント" },
  "store.ts": { zh: "全局状态管理中心", en: "Global state store", ja: "グローバル状態管理" },
  "types.ts": { zh: "核心数据结构与类型定义", en: "Core type definitions", ja: "型定義ファイル" },
  "api.ts": { zh: "前后端接口请求封装", en: "API client wrapper", ja: "APIクライアント" },
  "index.css": { zh: "全局样式与主题变量", en: "Global styles & theme", ja: "グローバルスタイル" },
};

function inferFileMeaningFromContent(
  name: string,
  relPath: string,
  content: string,
  language: string
): { meaning: Record<string, string>; exports: string[]; detail: string } {
  const exports: string[] = [];
  if (language === "python") {
    for (const m of content.matchAll(/^(?:async\s+)?(?:def|class)\s+([A-Za-z_][A-Za-z0-9_]*)/gm)) {
      if (!m[1].startsWith("_")) exports.push(m[1]);
      if (exports.length >= 6) break;
    }
  } else if (["typescript", "tsx", "javascript", "jsx"].includes(language)) {
    for (const m of content.matchAll(/^export\s+(?:default\s+)?(?:async\s+)?(?:function|class|const|interface|type)\s+([A-Za-z_$][A-Za-z0-9_$]*)/gm)) {
      exports.push(m[1]);
      if (exports.length >= 6) break;
    }
  }

  // Exact filename hint
  if (FILE_MEANING_HINTS[name]) {
    const h = FILE_MEANING_HINTS[name];
    return {
      meaning: { zh: h.zh, en: h.en, ja: h.ja, bilingual: `${h.zh} / ${h.en}` },
      exports,
      detail: exports.length > 0 ? `核心导出：${exports.join(", ")}` : h.zh,
    };
  }

  // Check top docstring or comment
  const pyDoc = content.match(/^\s*(?:"""|''')([\s\S]*?)(?:"""|''')/);
  if (pyDoc && pyDoc[1].trim()) {
    const first = pyDoc[1].trim().split("\n")[0].trim().slice(0, 48);
    return {
      meaning: { zh: first, en: first, ja: first, bilingual: first },
      exports,
      detail: exports.length > 0 ? `${first}（导出：${exports.join(", ")}）` : first,
    };
  }

  const lower = name.toLowerCase();
  let zh = "";
  let en = "";
  let ja = "";

  if (lower.includes("test") || lower.includes("spec")) {
    zh = `自动化测试：${name.replace(/\.(test|spec)\.[^.]+$/, "")}`;
    en = `Test suite for ${name}`;
    ja = `テストスイート (${name})`;
  } else if (lower.includes("diff")) {
    zh = "差异对比与变更审阅逻辑";
    en = "Diff computation & review";
    ja = "差分比較・レビュー処理";
  } else if (lower.includes("bridge") || lower.includes("client") || lower.includes("api")) {
    zh = "通信桥接与接口调用模块";
    en = "Bridge & API integration";
    ja = "通信ブリッジ・API連携";
  } else if (lower.includes("parser") || lower.includes("ast") || lower.includes("scanner")) {
    zh = "代码解析与结构扫描引擎";
    en = "Code parser & scanner";
    ja = "コード解析・スキャナー";
  } else if (lower.includes("explain")) {
    zh = "多语言代码解释生成引擎";
    en = "Multi-language code explainer";
    ja = "多言語コード解説エンジン";
  } else if (lower.includes("auth") || lower.includes("token")) {
    zh = "身份认证与令牌管理";
    en = "Authentication & tokens";
    ja = "認証・トークン管理";
  } else if (lower.includes("modal") || lower.includes("drawer") || lower.includes("panel") || lower.includes("bar") || lower.includes("dock") || lower.includes("explorer") || lower.includes("view") || lower.includes("editor")) {
    const stem = name.replace(/\.[^.]+$/, "");
    zh = `界面组件：${stem}`;
    en = `UI component: ${stem}`;
    ja = `UIコンポーネント: ${stem}`;
  } else if (exports.length > 0) {
    zh = `提供 ${exports.slice(0, 2).join("、")} 等核心逻辑`;
    en = `Exports ${exports.slice(0, 2).join(", ")}`;
    ja = `${exports.slice(0, 2).join("・")} を提供`;
  } else {
    const dirName = path.basename(path.dirname(relPath));
    zh = dirName && dirName !== "." ? `${dirName} 模块源码文件` : `${language} 源码文件`;
    en = `${language} source module`;
    ja = `${language} ソースファイル`;
  }

  return {
    meaning: { zh, en, ja, bilingual: `${zh} / ${en}` },
    exports,
    detail: exports.length > 0 ? `${zh} · 核心符号：${exports.join(", ")}` : zh,
  };
}

export class ProjectScanner {
  public readonly projectRoot: string;
  public readonly dataDir: string;
  public readonly ideDir: string;
  public readonly hasLegacyGraph: boolean;
  private graphSummaries = new Map<string, string>();
  private customMeanings: Record<string, Record<string, string>> = {};
  private rules = ignore();
  private customMeaningsPath: string;

  constructor(projectRoot: string) {
    this.projectRoot = path.resolve(projectRoot);
    // Follow Understand-Anything data directory convention:
    // Prefer .understand-anything if it already exists, otherwise use .ua
    const legacyDir = path.join(this.projectRoot, ".understand-anything");
    const uaDir = path.join(this.projectRoot, ".ua");
    this.dataDir = fs.existsSync(legacyDir) ? legacyDir : uaDir;
    this.ideDir = path.join(this.dataDir, "ide");
    for(const dir of [this.dataDir,this.ideDir])if(fs.lstatSync(dir,{throwIfNoEntry:false})?.isSymbolicLink())throw new Error("不允许数据目录链接");
    fs.mkdirSync(this.ideDir, { recursive: true });
    for(const file of [".gitignore",".uaignore"]){
      const abs=this.resolveSafePath(file);
      if(abs && fs.existsSync(abs) && fs.statSync(abs).isFile())this.rules.add(fs.readFileSync(abs,"utf8"));
    }

    const graphPath = path.join(this.dataDir, "knowledge-graph.json");
    this.hasLegacyGraph = fs.existsSync(graphPath);
    if (this.hasLegacyGraph) {
      this.importLegacyGraphSummaries(graphPath);
    }

    this.customMeaningsPath = path.join(this.ideDir, "meanings.json");
    this.loadCustomMeanings();
  }

  private importLegacyGraphSummaries(graphPath: string) {
    try {
      const raw = JSON.parse(fs.readFileSync(graphPath, "utf-8")) as {
        nodes?: Array<{ type?: string; filePath?: string; summary?: string }>;
      };
      for (const node of raw.nodes ?? []) {
        if (node.type === "file" && node.filePath && node.summary) {
          const norm = node.filePath.replace(/\\/g, "/");
          this.graphSummaries.set(norm, node.summary.slice(0, 64));
        }
      }
    } catch {
      // ignore malformed legacy graph
    }
  }

  private loadCustomMeanings() {
    try {
      if (fs.existsSync(this.customMeaningsPath)) {
        this.customMeanings = JSON.parse(fs.readFileSync(this.customMeaningsPath, "utf-8")) as Record<
          string,
          Record<string, string>
        >;
      }
    } catch {
      this.customMeanings = {};
    }
  }

  saveCustomMeaning(relPath: string, meaning: Record<string, string>) {
    this.customMeanings[relPath] = { ...(this.customMeanings[relPath] ?? {}), ...meaning };
    fs.writeFileSync(this.customMeaningsPath, JSON.stringify(this.customMeanings, null, 2), "utf-8");
  }

  getGitBranch(): string {
    try {
      return execSync("git rev-parse --abbrev-ref HEAD", {
        cwd: this.projectRoot,
        stdio: ["ignore", "pipe", "ignore"],
      })
        .toString("utf-8")
        .trim();
    } catch {
      return "workspace";
    }
  }

  excluded(rel:string,directory=false){
    return typeof rel!=="string" || !rel || /[\\:\x00-\x1f]/.test(rel) || rel.split("/").some(segment=>
      !segment || segment==="." || segment===".." || IGNORED_DIRS.has(segment.toLowerCase()) ||
      /^(?:\.env(?:\.|$)|\.aws$|\.ssh$|\.npmrc$|\.pypirc$|\.netrc$|\.codex$|\.claude$|datasets?$|weights?$|.*\.(?:pem|pfx|key|safetensors|ckpt|pt|pth|onnx)$)/i.test(segment) ||
      (process.platform==="win32" && /[. ]$/.test(segment))) || this.rules.ignores(rel+(directory?"/":""));
  }
  sourcePath(rel:string){
    return this.excluded(rel) ? null : this.resolveSafePath(rel);
  }
  resolveSafePath(relPath: string): string | null {
    if (typeof relPath!=="string" || !relPath || relPath.includes("\0") || path.isAbsolute(relPath)) return null;
    const normalized = path.normalize(relPath);
    if (normalized === "." || normalized === ".." || normalized.startsWith(`..${path.sep}`)) return null;
    const abs = path.resolve(this.projectRoot, normalized);
    const back = path.relative(this.projectRoot, abs);
    if (!back || back === ".." || back.startsWith(`..${path.sep}`) || path.isAbsolute(back)) return null;
    // Reject symlink/junction traversal before any file operation.
    let cursor = this.projectRoot;
    for (const segment of back.split(path.sep)) {
      cursor = path.join(cursor, segment);
      try { if (fs.lstatSync(cursor).isSymbolicLink()) return null; }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") return null; }
    }
    return abs;
  }

  readTextFile(relPath: string): { content: string; sizeBytes: number; lineCount: number; language: string } | null {
    const abs = this.sourcePath(relPath);
    if (!abs || !fs.existsSync(abs)) return null;
    const stat = fs.statSync(abs);
    if (!stat.isFile() || stat.size > MAX_FILE_BYTES) return null;
    const buf = fs.readFileSync(abs);
    if (buf.includes(0)) return null;
    const content = buf.toString("utf-8");
    if (!Buffer.from(content, "utf8").equals(buf)) return null;
    return {
      content,
      sizeBytes: buf.byteLength,
      lineCount: content ? content.split(/\r\n|\n|\r/).length : 0,
      language: detectLanguage(relPath),
    };
  }

  savedMeaning(file:string, lang:string) {
    const summary=this.customMeanings[file]?.[lang] ?? this.graphSummaries.get(file);
    return typeof summary==="string"?summary:undefined;
  }
  getFileMeaning(relPath: string): Record<string, string> {
    if (this.customMeanings[relPath]) return this.customMeanings[relPath];
    const fromGraph = this.graphSummaries.get(relPath);
    if (fromGraph) {
      return { zh: fromGraph, en: fromGraph, ja: fromGraph, bilingual: fromGraph };
    }
    const read = this.readTextFile(relPath);
    if (!read) return { zh: "源码文件", en: "Source file", ja: "ソースファイル", bilingual: "源码文件 / Source file" };
    return inferFileMeaningFromContent(path.basename(relPath), relPath, read.content, read.language).meaning;
  }

  scanTree(pendingCountByFile: Map<string, number>, maxDepth = Number.POSITIVE_INFINITY, onFile?:(file:string,content:string)=>void): FileTreeNode[] {
    const walk = (dirAbs: string, relBase: string, depth: number): FileTreeNode[] => {
      if (depth > maxDepth) return [];
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(dirAbs, { withFileTypes: true });
      } catch {
        return [];
      }

      const dirs: FileTreeNode[] = [];
      const files: FileTreeNode[] = [];

      for (const entry of entries) {
        if (entry.name.startsWith(".") && entry.name !== ".env.example" && entry.name !== ".antigravity-plugin") {
          continue;
        }
        const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
        if(this.excluded(rel,entry.isDirectory()))continue;
        const abs = path.join(dirAbs, entry.name);

        if (entry.isDirectory()) {
          if (IGNORED_DIRS.has(entry.name)) continue;
          const children = walk(abs, rel, depth + 1);
          if (children.length === 0 && depth > 1) continue;
          const lower = entry.name.toLowerCase();
          const hint = DIR_MEANING_HINTS[lower];
          const custom = this.customMeanings[rel];
          const fileCount = children.filter((c) => c.type === "file").length;
          const dirPending = children.reduce((acc, c) => acc + (c.pendingDiffCount ?? 0), 0);

          const meaning =
            custom ??
            (hint
              ? { zh: hint.zh, en: hint.en, ja: hint.ja, bilingual: `${hint.zh} / ${hint.en}` }
              : {
                  zh: `${entry.name} 模块目录（${children.length} 项）`,
                  en: `${entry.name} module (${children.length} items)`,
                  ja: `${entry.name} モジュール (${children.length} 件)`,
                  bilingual: `${entry.name} 目录 / ${entry.name} module`,
                });

          dirs.push({
            id: `dir:${rel}`,
            name: entry.name,
            path: rel,
            type: "dir",
            language: "dir",
            meaning,
            detail: `${meaning.zh} · 包含 ${fileCount} 个直属文件`,
            hasPendingDiff: dirPending > 0,
            pendingDiffCount: dirPending,
            status: dirPending > 0 ? "modified" : "clean",
            children,
          });
        } else if (entry.isFile()) {
          if (IGNORED_FILES.has(entry.name)) continue;
          const ext = path.extname(entry.name).toLowerCase();
          if ([".png", ".jpg", ".jpeg", ".gif", ".ico", ".woff", ".woff2", ".ttf", ".zip", ".tgz", ".pdf", ".exe", ".dll", ".wasm"].includes(ext)) {
            continue;
          }
          const read = this.readTextFile(rel);
          if (!read) continue;

          onFile?.(rel,read.content);
          const inferred = inferFileMeaningFromContent(entry.name, rel, read.content, read.language);
          const graphSummary = this.graphSummaries.get(rel);
          const custom = this.customMeanings[rel];
          const meaning =
            custom ??
            (graphSummary
              ? { zh: graphSummary, en: graphSummary, ja: graphSummary, bilingual: graphSummary }
              : inferred.meaning);

          const pendingDiffCount = pendingCountByFile.get(rel) ?? 0;
          files.push({
            id: `file:${rel}`,
            name: entry.name,
            path: rel,
            type: "file",
            language: read.language,
            meaning,
            detail: inferred.detail,
            sizeBytes: read.sizeBytes,
            lineCount: read.lineCount,
            exports: inferred.exports,
            hasPendingDiff: pendingDiffCount > 0,
            pendingDiffCount,
            status: pendingDiffCount > 0 ? "modified" : "clean",
          });
        }
      }

      dirs.sort((a, b) => a.name.localeCompare(b.name));
      files.sort((a, b) => a.name.localeCompare(b.name));
      return [...dirs, ...files];
    };

    return walk(this.projectRoot, "", 0);
  }

  /**
   * Build live file nodes & real import dependency edges mapped onto the overview's layers
   * (inspired by Understand-Anything's clean layered framework graph).
   */
  private buildOverviewGraph(
    allFiles: FileTreeNode[],
    layers: ArchitectureLayer[]
  ): { nodes: OverviewGraphNode[]; edges: OverviewGraphEdge[] } {
    const fileSet = new Set(allFiles.map((f) => f.path));
    const fallbackLayerId = layers[0]?.id ?? "layer-root";

    const resolveLayerId = (relPath: string): string => {
      for (const layer of layers) {
        if (layer.entryFiles.some((ef) => ef.path === relPath)) return layer.id;
      }
      const topDir = relPath.includes("/") ? relPath.split("/")[0] : ".";
      for (const layer of layers) {
        if (layer.directories.includes(topDir)) return layer.id;
      }
      return fallbackLayerId;
    };

    const nodes: OverviewGraphNode[] = allFiles
      .filter((f) => f.language !== "markdown" && f.language !== "json" && f.language !== "text")
      .map((f) => ({
        id: f.path,
        path: f.path,
        name: f.name,
        layerId: resolveLayerId(f.path),
        meaning: f.meaning.zh || f.meaning.en || f.name,
        language: f.language,
        lineCount: f.lineCount ?? 0,
        exports: f.exports ?? [],
        hasPendingDiff: Boolean(f.hasPendingDiff),
      }));

    // If a project only has docs/configs, fall back to all files
    if (nodes.length === 0) {
      for (const f of allFiles) {
        nodes.push({
          id: f.path,
          path: f.path,
          name: f.name,
          layerId: resolveLayerId(f.path),
          meaning: f.meaning.zh || f.meaning.en || f.name,
          language: f.language,
          lineCount: f.lineCount ?? 0,
          exports: f.exports ?? [],
          hasPendingDiff: Boolean(f.hasPendingDiff),
        });
      }
    }

    const nodeSet = new Set(nodes.map((n) => n.path));
    const edgeSeen = new Set<string>();
    const edges: OverviewGraphEdge[] = [];

    const tryResolveTarget = (fromPath: string, spec: string): string | null => {
      const fromDir = path.posix.dirname(fromPath);
      const candidates: string[] = [];

      if (spec.startsWith(".")) {
        const base = path.posix.normalize(path.posix.join(fromDir, spec));
        const stripped = base.replace(/\.(js|mjs|cjs|ts|tsx|jsx)$/, "");
        candidates.push(
          base,
          `${stripped}.ts`,
          `${stripped}.tsx`,
          `${stripped}.js`,
          `${stripped}.jsx`,
          `${stripped}.py`,
          `${stripped}/index.ts`,
          `${stripped}/index.tsx`,
          `${stripped}/index.js`
        );
      } else {
        // Python dotted module path like `core.pricing` or `services.inventory`
        const asPath = spec.replace(/\./g, "/");
        candidates.push(`${asPath}.py`, `${asPath}/__init__.py`, `${asPath}.ts`, `${asPath}.js`);
      }

      for (const c of candidates) {
        if (nodeSet.has(c) && fileSet.has(c) && c !== fromPath) return c;
      }
      return null;
    };

    for (const node of nodes) {
      const read = this.readTextFile(node.path);
      if (!read) continue;
      const specs: string[] = [];

      if (node.language === "python") {
        for (const m of read.content.matchAll(/^\s*from\s+([A-Za-z0-9_.]+)\s+import\b/gm)) {
          if (m[1]) specs.push(m[1]);
        }
        for (const m of read.content.matchAll(/^\s*import\s+([A-Za-z0-9_.]+)/gm)) {
          if (m[1]) specs.push(m[1]);
        }
      } else if (["typescript", "tsx", "javascript", "jsx"].includes(node.language)) {
        for (const m of read.content.matchAll(/(?:from|import)\s+["'](\.[^"']+)["']/g)) {
          if (m[1]) specs.push(m[1]);
        }
      }

      for (const spec of specs) {
        const target = tryResolveTarget(node.path, spec);
        if (!target) continue;
        const key = `${node.path}->${target}`;
        if (edgeSeen.has(key)) continue;
        edgeSeen.add(key);
        edges.push({ from: node.path, to: target, label: "imports" });
      }
    }

    return { nodes, edges };
  }

  /**
   * Build the project's overall architectural framework ("项目整体思路框架"):
   * Loads custom AI-generated `.ua/ide/overview.json` when present, otherwise derives
   * an accurate layered architecture, entry files, tech stack, and core flows from the live codebase.
   */
  getProjectOverview(pendingMap: Map<string, number>, live=false,tree=this.scanTree(pendingMap)): ProjectOverview {
    const allFiles: FileTreeNode[] = [];
    const topDirs: FileTreeNode[] = [];
    const walk = (nodes: FileTreeNode[], depth: number) => {
      for (const n of nodes) {
        if (n.type === "dir" && depth === 0) topDirs.push(n);
        if (n.type === "file") allFiles.push(n);
        if (n.children) walk(n.children, depth + 1);
      }
    };
    walk(tree, 0);

    const customOverviewPath = path.join(this.ideDir, "overview.json");
    if (fs.existsSync(customOverviewPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(customOverviewPath, "utf-8")) as ProjectOverview;
        if (parsed && Array.isArray(parsed.layers) && parsed.layers.length > 0) {
          if(live){
            const paths=new Set(allFiles.map(f=>f.path));
            const layers=parsed.layers.map(layer=>({...layer,entryFiles:layer.entryFiles.filter(e=>paths.has(e.path))}));
            const assigned=new Set(layers.flatMap(l=>l.directories));
            const entries=new Set(layers.flatMap(l=>l.entryFiles.map(e=>e.path)));
            const newcomers=topDirs.filter(d=>!assigned.has(d.path)&&!allFiles.some(f=>f.path.startsWith(d.path+"/")&&entries.has(f.path)));
            for(const dir of newcomers){
              layers.push({id:"folder:"+dir.path,name:dir.name,role:dir.meaning.zh,color:"#719FFA",directories:[dir.path],entryFiles:[]});
            }
            const graph=this.buildOverviewGraph(allFiles,layers);
            for(const n of graph.nodes){
              const layer=layers.find(l=>l.id===n.layerId);
              if(layer&&!entries.has(n.path))layer.entryFiles.push({path:n.path,label:n.meaning});
            }
            const flows=(parsed.flows??[]).map(flow=>({...flow,keyFiles:flow.keyFiles.filter(p=>paths.has(p))})).filter(flow=>flow.keyFiles.length);
            return {projectName:parsed.projectName,generatedBy:parsed.generatedBy,graph,layers,flows};
          }
          return {
            projectName:parsed.projectName,layers:parsed.layers,flows:parsed.flows??[],generatedBy:parsed.generatedBy,
            graph: parsed.graph?.nodes?.length ? parsed.graph : this.buildOverviewGraph(allFiles, parsed.layers),
          };
        }
      } catch {
        // fallback to live derivation
      }
    }

    const pickEntries = (pred: (f: FileTreeNode) => boolean, limit = 4) =>
      allFiles
        .filter(pred)
        .slice(0, limit)
        .map((f) => ({ path: f.path, label: `${f.name} · ${f.meaning.zh || f.meaning.en}` }));

    // Build layered architecture dynamically from real directories
    const layers: ArchitectureLayer[] = [];

    const entryFiles = pickEntries(
      (f) => /^(bin\/|main\.|app\.|index\.|manage\.py|launch\.)/.test(f.path) || f.path.startsWith("skills/") || f.path.startsWith(".codex/"),
      4
    );
    if (entryFiles.length > 0) {
      layers.push({
        id: "layer-entry",
        name: "1. 启动入口与插件技能层",
        role: "负责 CLI 一键启动、项目路径解析、插件/Codex/Antigravity 技能接入与提示词模板加载。",
        color: "#E09F3E",
        directories: topDirs
          .filter((d) => ["bin", "skills", "prompts", ".antigravity-plugin", ".codex", "scripts"].includes(d.name))
          .map((d) => d.name),
        entryFiles,
      });
    }

    const uiFiles = pickEntries(
      (f) => f.path.startsWith("web/") || f.path.startsWith("client/") || f.path.startsWith("frontend/") || f.path.includes("/components/"),
      5
    );
    if (uiFiles.length > 0) {
      layers.push({
        id: "layer-ui",
        name: "2. 前端交互与工作台视图层",
        role: "组织页面、组件和用户交互。",
        color: "#3574F0",
        directories: topDirs.filter((d) => ["web", "client", "frontend", "src"].includes(d.name)).map((d) => d.name),
        entryFiles: uiFiles,
      });
    }

    const serverFiles = pickEntries(
      (f) => f.path.startsWith("server/") || f.path.startsWith("api/") || f.path.startsWith("backend/"),
      6
    );
    if (serverFiles.length > 0) {
      layers.push({
        id: "layer-core",
        name: "3. 后端桥接、解析与核心引擎层",
        role: "提供接口、服务与业务逻辑。",
        color: "#57965C",
        directories: topDirs.filter((d) => ["server", "api", "backend", "packages"].includes(d.name)).map((d) => d.name),
        entryFiles: serverFiles,
      });
    }

    if (layers.length === 0) {
      // Generic fallback layered view by top-level directories
      topDirs.slice(0, 5).forEach((d, idx) => {
        const colors = ["#3574F0", "#57965C", "#A97BFF", "#E09F3E", "#2FA4A9"];
        layers.push({
          id: `layer-dir-${idx}`,
          name: `${idx + 1}. ${d.name} 模块`,
          role: d.meaning.zh || d.meaning.en || `${d.name} 核心功能目录`,
          color: colors[idx % colors.length],
          directories: [d.name],
          entryFiles: pickEntries((f) => f.path.startsWith(`${d.name}/`), 4),
        });
      });
    }

    if(layers.length===0&&allFiles.length){
      layers.push({id:"layer-root",name:"项目文件",role:"根目录",color:"#8bafff",directories:["."],entryFiles:pickEntries(()=>true)});
    }
    // Core data / execution flows
    const flows: ArchitectureFlow[] = [];
    if (allFiles.some((f) => f.path.includes("blockParser")) && allFiles.some((f) => f.path.includes("explainer"))) {
      flows.push({
        id: "flow-read",
        title: "代码理解与动态切块主链路",
        steps: [
          "扫描目录并生成文件夹/文件中文含义",
          "优先加载 .ua/ide/analysis 动态切块（否则自动结构化细分块）",
          "点选单个代码块或文件思路，按需请求分析",
          "悬停查看已有分析，支持切换语言",
        ],
        keyFiles: ["server/scanner.ts", "server/blockParser.ts", "server/aiAnalyzer.ts", "server/explainer.ts"].filter((p) =>
          allFiles.some((f) => f.path === p)
        ),
      });
    }
    if (allFiles.some((f) => f.path.includes("diffEngine"))) {
      flows.push({
        id: "flow-diff",
        title: "多 Agent / API 修改 → 版本映照 审批闭环",
        steps: [
          "启动时预热全仓基准快照，实时监听磁盘变更",
          "网页下发指令给 Antigravity / Codex / Claude / LLM API",
          "在副本收集候选修改，在变更整体思路中汇总",
          "用户在「变更整体思路」按功能一键确认或无损回滚",
        ],
        keyFiles: ["server/antigravityBridge.ts", "server/diffEngine.ts", "web/src/components/BottomDock.tsx"].filter((p) =>
          allFiles.some((f) => f.path === p)
        ),
      });
    }
    if (flows.length === 0) {
      flows.push({
        id: "flow-general",
        title: "项目主干执行流",
        steps: [
          "从入口文件初始化运行环境与配置",
          "加载核心业务模块处理输入参数",
          "完成逻辑计算与持久化/界面输出",
        ],
        keyFiles: allFiles.slice(0, 3).map((f) => f.path),
      });
    }

    const projectName = path.basename(this.projectRoot);
    return {
      projectName,
      layers,
      flows,
      graph: this.buildOverviewGraph(allFiles, layers),
      generatedBy: "structural",
    };
  }
}
