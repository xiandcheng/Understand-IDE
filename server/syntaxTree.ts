import { parse } from "@babel/parser";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import type { CodeBlock } from "./types.js";

interface Boundary {
  start: number;
  name: string;
  kind: CodeBlock["kind"];
  signature: string;
  parent?: string;
}
type SymbolNode = {
  line: number;
  end: number;
  name: string;
  kind: CodeBlock["kind"];
  body: number[];
  parent?: string;
};
const cache = new Map<string, SymbolNode[] | null>();
const pythonScript = String.raw`
import sys,ast,json
sources=json.loads(sys.stdin.buffer.read().decode("utf-8-sig"))
rows=[]
def walk(node,parent=None):
    for n in ast.iter_child_nodes(node):
        if isinstance(n,(ast.ClassDef,ast.FunctionDef,ast.AsyncFunctionDef)):
            kind="class" if isinstance(n,ast.ClassDef) else "method" if isinstance(node,ast.ClassDef) else "function"
            rows.append(dict(line=min([n.lineno]+[i.lineno for i in n.decorator_list]),end=n.end_lineno,name=n.name,kind=kind,parent=parent,body=[s.lineno for s in n.body if not isinstance(s,(ast.ClassDef,ast.FunctionDef,ast.AsyncFunctionDef))]))
            walk(n,n.name)
        else: walk(n,parent)
result=[]
for source in sources:
    rows=[]
    try:
        walk(ast.parse(source.lstrip(chr(0xfeff))))
        result.append(rows)
    except (ValueError, SyntaxError, RecursionError, OverflowError):
        result.append(None)
print(json.dumps(result))
`;
export function pythonSymbols(sources: string[]): (SymbolNode[] | null)[] {
  const child = spawnSync(
    process.env.UNDERSTAND_PYTHON || "python",
    ["-I", "-S", "-c", pythonScript],
    {
      input: JSON.stringify(sources),
      timeout: sources.length > 1 ? 8000 : 2000,
      maxBuffer: 16 * 1024 * 1024,
      windowsHide: true,
      encoding: "utf8",
    },
  );
  return child.status === 0
    ? JSON.parse(child.stdout)
    : sources.map(() => null);
}
export function parseSymbols(
  content: string,
  language: string,
): SymbolNode[] | null {
  if (language === "python") return pythonSymbols([content])[0] ?? null;
  const tree = parse(content, {
    sourceType: "unambiguous",
    plugins: [
      "decorators-legacy",
      ...(language === "tsx" || language === "jsx" || language === "javascript"
        ? ["jsx" as const]
        : []),
      ...(language === "typescript" || language === "tsx"
        ? ["typescript" as const]
        : []),
    ],
  });
  const rows: SymbolNode[] = [];
  function visit(node: unknown, parent?: string) {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const item of node) visit(item, parent);
      return;
    }
    if (!("type" in node) || typeof node.type !== "string") return;
    const n = node as {
      type: string;
      id?: { name?: string };
      key?: { name?: string };
      loc?: { start: { line: number }; end: { line: number } };
      init?: { type: string; body?: unknown };
      body?: unknown;
    };
    const arrow =
      n.type === "VariableDeclarator" &&
      ["ArrowFunctionExpression", "FunctionExpression"].includes(
        n.init?.type ?? "",
      );
    const kind =
      n.type === "ClassDeclaration"
        ? "class"
        : n.type === "ClassMethod"
          ? "method"
          : n.type === "FunctionDeclaration" || arrow
            ? "function"
            : n.type === "TSInterfaceDeclaration" ||
                n.type === "TSTypeAliasDeclaration"
              ? "type"
              : null;
    const name = n.id?.name ?? n.key?.name;
    if (kind && n.loc && name) {
      const block = (arrow ? n.init?.body : n.body) as
        | { type: string; body?: Array<{ loc?: { start: { line: number } } }> }
        | undefined;
      const body =
        block?.type === "BlockStatement"
          ? (block.body?.map((x) => x.loc?.start.line ?? 0) ?? [])
          : [];
      rows.push({
        name,
        kind,
        parent,
        line: n.loc.start.line,
        end: n.loc.end.line,
        body,
      });
      parent = name;
    }
    for (const value of Object.values(n)) visit(value, parent);
  }
  visit(tree.program);
  return rows;
}
export function syntaxBoundaries(
  content: string,
  language: string,
  lines: string[],
): Boundary[] | null {
  const key = createHash("sha256")
    .update(language)
    .update(content)
    .digest("hex");
  if (!cache.has(key)) {
    if (cache.size >= 128) cache.delete(cache.keys().next().value ?? "");
    try {
      cache.set(key, parseSymbols(content, language));
    } catch {
      cache.set(key, null);
    }
  }
  const symbols = cache.get(key);
  if (!symbols) return null;
  const boundaries: Boundary[] = [];
  for (const symbol of symbols) {
    const { name, kind, parent, line, end } = symbol;
    boundaries.push({
      start: line - 1,
      name,
      kind,
      signature: lines[line - 1]?.trim() ?? "",
      parent,
    });
    let cursor = line;
    for (const next of symbol.body) {
      if (end - cursor < 45 || next - cursor < 22 || end - next < 6) continue;
      const signature = lines[next - 1]?.trim() ?? "";
      boundaries.push({
        start: next - 1,
        name: name + " · " + signature.slice(0, 35),
        kind: "section",
        signature,
        parent: name,
      });
      cursor = next;
    }
  }
  return boundaries;
}
