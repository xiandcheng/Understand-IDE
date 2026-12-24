import path from "node:path";
import { createHash } from "node:crypto";
import { z } from "zod";
import { parseSymbols, pythonSymbols } from "./syntaxTree.js";
import { atomicText } from "./transactions.js";
import type { ProjectScanner } from "./scanner.js";
import { readData, dataFile } from "./usage.js";
import type { FileTreeNode, LangCode } from "./types.js";

export const fingerprint = (data: unknown) =>
  createHash("sha256").update(JSON.stringify(data)).digest("hex");
const row = z.object({
  path: z.string(),
  hash: z.string(),
  chars: z.number(),
  syntax: z.boolean(),
  symbols: z.array(z.string()),
  imports: z.array(z.string()),
  doc: z.boolean(),
});
export type IndexRow = z.infer<typeof row>;
const index = z.object({ version: z.number(), rows: z.array(row) });
const excluded =
  /(?:^|\/)(?:.*\.lock|.*lock\.json|pnpm-lock\.yaml|.*\.min\.[^.]+|.*\.map|.*\.generated\.[^.]+|(?:secrets?|credentials?|id_rsa|id_ed25519)(?:\..*)?)$/i;
const entry =
  /(?:^|\/)(?:main|index|server|app|cli|__main__|launch|manage)\.[^.]+$/i;
const tests = /(^|\/)(tests?\/|test_)|[._](test|spec)\./i;
const safe = (text: string) =>
  text.replace(
    /(?:bearer\s+|sk-|gh[pousr]_)[\w.-]{12,}|(?:api[_-]?key|secret|password|token)\s*[:=]\s*\S+/gi,
    "[redacted]",
  );
function symbols(nodes: ReturnType<typeof parseSymbols>) {
  return (
    nodes?.map(
      (n) => (n.parent ? n.parent + "." : "") + n.name + "@" + n.line,
    ) ?? []
  );
}
function docs(content: string) {
  const heads = content.split(/\r?\n/).filter((l) => /^#{1,3}\s+/.test(l));
  const lead = content
    .split(/\r?\n\r?\n/)
    .find((p) => /^[\p{L}]/u.test(p.trim()) && p.length <= 450);
  return [...heads, ...(lead ? [lead] : [])].map(safe);
}
function flatten(tree: FileTreeNode[]): FileTreeNode[] {
  return tree.flatMap((n) =>
    n.type === "file" ? [n] : flatten(n.children ?? []),
  );
}
export function buildIndex(scanner: ProjectScanner) {
  const file = dataFile(scanner, "structure-index.json");
  const previous = readData(file, index, { version: 1, rows: [] });
  const prior = new Map(
    (previous.version === 1 ? previous.rows : []).map((r) => [r.path, r]),
  );
  const content = new Map<string, string>();
  const tree = scanner.scanTree(new Map(), Infinity, (name, code) => {
    if (!excluded.test(name)) content.set(name, code);
  });
  const graph = scanner.getProjectOverview(new Map(), true, tree).graph;
  const edges =
    graph?.edges.filter((e) => content.has(e.from) && content.has(e.to)) ?? [];
  const imports = new Map<string, string[]>();
  for (const e of edges) {
    const list = imports.get(e.from) ?? [];
    list.push(e.to);
    imports.set(e.from, list);
  }
  const rows: IndexRow[] = [];
  const pending: IndexRow[] = [];
  for (const f of flatten(tree)) {
    const code = content.get(f.path);
    if (code === undefined) continue;
    const hash = fingerprint(code);
    const old = prior.get(f.path);
    const dependencies = (imports.get(f.path) ?? []).sort();
    if (old?.hash === hash) {
      rows.push({ ...old, imports: dependencies });
      continue;
    }
    const item: IndexRow = {
      path: f.path,
      hash,
      chars: code.length,
      syntax: false,
      doc: f.language === "markdown" || /\.md$/i.test(f.path),
      symbols: f.exports ?? [],
      imports: dependencies,
    };
    if (item.doc) item.symbols = docs(code);
    if (f.language === "python") pending.push(item);
    if (["typescript", "tsx", "javascript", "jsx"].includes(f.language)) {
      try {
        const nodes = parseSymbols(code, f.language);
        if (nodes) {
          item.symbols = symbols(nodes);
          item.syntax = true;
        }
      } catch {
        /* Use scanner exports for invalid or incomplete syntax. */
      }
    }
    rows.push(item);
  }
  for (let i = 0; i < pending.length; i += 24) {
    const group = pending.slice(i, i + 24);
    const results = pythonSymbols(group.map((r) => content.get(r.path) ?? ""));
    group.forEach((r, j) => {
      const nodes = results[j];
      if (nodes) {
        r.symbols = symbols(nodes);
        r.syntax = true;
      }
    });
  }
  rows.sort((a, b) => a.path.localeCompare(b.path));
  const next = { version: 1, rows };
  if (
    JSON.stringify(previous) !== JSON.stringify(next) ||
    !previous.rows.length
  ) {
    atomicText(file, JSON.stringify(next));
    atomicText(
      dataFile(scanner, "dependency-graph.json"),
      JSON.stringify(edges),
    );
  }
  return { rows, content };
}
export function outline(r: IndexRow, scanner: ProjectScanner, lang: LangCode) {
  return [
    r.path,
    r.imports,
    r.symbols,
    ...(scanner.savedMeaning(r.path, lang)
      ? [safe(scanner.savedMeaning(r.path, lang) ?? "")]
      : []),
  ];
}
export function coreFiles(rows: IndexRow[]) {
  const source = rows.filter(
    (r) =>
      !r.doc &&
      !tests.test(r.path) &&
      /\.(?:py|[cm]?[jt]sx?|go|rs|java|cpp|rb|php|cs|swift|kt)$/i.test(r.path),
  );
  const hubs = new Map<string, number>();
  for (const r of rows)
    for (const d of r.imports) hubs.set(d, (hubs.get(d) ?? 0) + 1);
  const core = source.filter(
    (r) =>
      entry.test(r.path) ||
      (hubs.get(r.path) ?? 0) >= 2 ||
      r.imports.length >= 2,
  );
  return (core.length ? core : source).map((r) => r.path);
}
function words(s: string) {
  const list =
    s
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .toLowerCase()
      .match(/[a-z0-9]{3,}|[\u4e00-\u9fff]+/g) ?? [];
  const result = new Set<string>();
  for (const w of list) {
    if (
      [
        "test",
        "tests",
        "src",
        "function",
        "the",
        "and",
        "for",
        "import",
        "增加",
        "功能",
        "修改",
        "代码",
        "项目",
      ].includes(w)
    )
      continue;
    result.add(w);
    if (/[\u4e00-\u9fff]/.test(w))
      for (let i = 0; i < w.length - 1; i++) result.add(w.slice(i, i + 2));
  }
  return result;
}
export function related(
  rows: IndexRow[],
  prompt: string,
  target: string | undefined,
  labels: Map<string, string>,
) {
  const tokens = words(prompt);
  const matches = rows
    .map((row) => {
      const name = path.basename(row.path);
      const file = words(row.path),
        symbols = words(row.symbols.join(" ")),
        notes = words(labels.get(row.path) ?? "");
      let points =
        target === row.path || prompt.includes(row.path)
          ? 100
          : prompt.includes(name)
            ? 20
            : 0;
      for (const t of tokens)
        points +=
          (file.has(t) ? 5 : 0) +
          (symbols.has(t) ? 3 : 0) +
          (notes.has(t) ? 4 : 0);
      return { row, points };
    })
    .filter((r) => r.points > 0)
    .sort((a, b) => b.points - a.points);
  const seeds = matches.length
    ? matches.slice(0, 5).map((m) => m.row.path)
    : coreFiles(rows).slice(0, 4);
  const chosen = new Set(seeds);
  for (const r of rows) {
    if (seeds.includes(r.path)) for (const file of r.imports) chosen.add(file);
    if (r.imports.some((f) => seeds.includes(f))) chosen.add(r.path);
  }
  return rows.filter((r) => chosen.has(r.path));
}
