import {syntaxBoundaries} from "./syntaxTree.js";
import crypto from "crypto";
import type { CodeBlock, DynamicFileAnalysis } from "./types.js";

const ACCENT_COLORS = [
  "#3574F0", // JetBrains Blue
  "#57965C", // PyCharm Green
  "#A97BFF", // Vivid Purple
  "#E09F3E", // Warm Amber
  "#2FA4A9", // Crisp Teal
  "#CF5B56", // Coral Red
];

export function hashText(text: string): string {
  return crypto.createHash("sha256").update(text).digest("hex").slice(0, 12);
}

export function extractCalls(code: string, ownName: string): string[] {
  const matches = code.match(/\b([a-zA-Z_][a-zA-Z0-9_]*)\s*\(/g) ?? [];
  const skip = new Set([
    ownName,
    "if",
    "for",
    "while",
    "switch",
    "catch",
    "return",
    "def",
    "class",
    "function",
    "async",
    "await",
    "print",
    "len",
    "str",
    "int",
    "float",
    "dict",
    "list",
    "set",
    "tuple",
    "range",
    "super",
    "typeof",
    "console",
    "require",
    "import",
    "new",
  ]);
  const found = new Set<string>();
  for (const m of matches) {
    const id = m.replace(/\s*\($/, "");
    if (!skip.has(id) && id.length > 1) {
      found.add(id);
    }
    if (found.size >= 10) break;
  }
  return Array.from(found);
}

export function inferTags(code: string, kind: CodeBlock["kind"], name: string, language: string): string[] {
  const tags: string[] = [];
  if (kind === "imports") tags.push("依赖导入");
  if (kind === "class") tags.push("类定义");
  if (kind === "type") tags.push("类型契约");
  if (kind === "config") tags.push("配置/常量");

  if (/\basync\b/.test(code)) tags.push("异步");
  if (/\bexport\b/.test(code)) tags.push("导出");
  if (/^(test_|it\(|describe\()|Test/.test(name) || /\b(pytest|vitest|expect\(|assert\b)/.test(code)) {
    tags.push("测试");
  }
  if (/\b(fetch|axios|requests\.|httpx|http\.|WebSocket|router\.|app\.(get|post|put|delete|use)|@app\.)/.test(code)) {
    tags.push("网络/路由");
  }
  if (/\b(redis|sql|SELECT |INSERT |prisma|mongoose|fs\.|readFile|writeFile|open\()/.test(code)) {
    tags.push("I/O 副作用");
  } else if (kind === "function" || kind === "method") {
    if (/\breturn\b/.test(code) && !/\b(this\.|self\.|console\.|print\()/.test(code)) {
      tags.push("纯函数");
    }
  }
  if (/\b(useState|useEffect|useMemo|useCallback|useRef)\b/.test(code)) tags.push("React 状态");
  if (/<[A-Z][A-Za-z0-9]*|<div|<section|<header|<aside|<form/.test(code)) tags.push("UI 渲染");
  if (/\b(try\s*[:{]|except\b|catch\s*\(|raise\b|throw\b)/.test(code)) tags.push("错误处理");
  if (tags.length === 0) {
    tags.push(language === "python" ? "逻辑块" : "代码块");
  }
  return tags.slice(0, 3);
}

interface Boundary {
  parent?:string;
  start: number; // 0-indexed line
  kind: CodeBlock["kind"];
  name: string;
  signature: string;
}

function parsePythonBoundaries(lines: string[]): Boundary[] {
  const boundaries: Boundary[] = [];
  let importStart = -1;
  let importEnd = -1;

  for (let idx = 0; idx < lines.length; idx++) {
    const trimmed = lines[idx].trim();
    if (/^(import\s+|from\s+\S+\s+import\s+)/.test(trimmed)) {
      if (importStart === -1) importStart = idx;
      importEnd = idx;
    } else if (
      importStart !== -1 &&
      trimmed !== "" &&
      !trimmed.startsWith("#") &&
      !trimmed.startsWith(")") &&
      !trimmed.startsWith(",")
    ) {
      break;
    }
  }
  if (importStart !== -1) {
    boundaries.push({
      start: 0,
      kind: "imports",
      name: "Imports & Module Setup",
      signature: lines[importStart].trim(),
    });
  }

  for (let idx = Math.max(0, importEnd + 1); idx < lines.length; idx++) {
    const raw = lines[idx];
    const trimmed = raw.trim();
    if (!trimmed) continue;

    // Section banner comments like # === ... === or # --- ... ---
    if (/^#\s*[=-]{2,}\s*(.+?)\s*[=-]*$/.test(trimmed)) {
      const label = trimmed.replace(/^#\s*[=-]+\s*/, "").replace(/\s*[=-]+$/, "").trim();
      if (label.length >= 2) {
        boundaries.push({ start: idx, kind: "section", name: label.slice(0, 36), signature: trimmed });
        continue;
      }
    }
    if (trimmed.startsWith("#")) continue;

    const indent = raw.length - raw.trimStart().length;

    if (trimmed.startsWith("@") && indent <= 4) {
      let look = idx + 1;
      while (look < lines.length && (lines[look].trim().startsWith("@") || lines[look].trim() === "")) {
        look++;
      }
      if (look < lines.length) {
        const nextLine = lines[look].trim();
        const defMatch = nextLine.match(/^(?:async\s+)?def\s+([a-zA-Z_][a-zA-Z0-9_]*)\s*\(/);
        const classMatch = nextLine.match(/^class\s+([a-zA-Z_][a-zA-Z0-9_]*)/);
        if (defMatch) {
          boundaries.push({
            start: idx,
            kind: indent === 0 ? "function" : "method",
            name: defMatch[1],
            signature: nextLine,
          });
          idx = look;
          continue;
        }
        if (classMatch && indent === 0) {
          boundaries.push({ start: idx, kind: "class", name: classMatch[1], signature: nextLine });
          idx = look;
          continue;
        }
      }
    }

    if (indent === 0) {
      const classMatch = trimmed.match(/^class\s+([a-zA-Z_][a-zA-Z0-9_]*)/);
      if (classMatch) {
        boundaries.push({ start: idx, kind: "class", name: classMatch[1], signature: trimmed });
        continue;
      }
      const defMatch = trimmed.match(/^(?:async\s+)?def\s+([a-zA-Z_][a-zA-Z0-9_]*)\s*\(/);
      if (defMatch) {
        boundaries.push({ start: idx, kind: "function", name: defMatch[1], signature: trimmed });
        continue;
      }
      if (/^if\s+__name__\s*==/.test(trimmed)) {
        boundaries.push({ start: idx, kind: "section", name: "__main__ 入口", signature: trimmed });
        continue;
      }
    } else if (indent === 4) {
      const methodMatch = trimmed.match(/^(?:async\s+)?def\s+([a-zA-Z_][a-zA-Z0-9_]*)\s*\(/);
      if (methodMatch) {
        boundaries.push({ start: idx, kind: "method", name: methodMatch[1], signature: trimmed });
      }
    }
  }

  return boundaries;
}

function parseTsJsBoundaries(lines: string[]): Boundary[] {
  const boundaries: Boundary[] = [];
  let importStart = -1;
  let importEnd = -1;

  for (let idx = 0; idx < lines.length; idx++) {
    const trimmed = lines[idx].trim();
    if (/^import\s+/.test(trimmed) || /^import\s*\{/.test(trimmed)) {
      if (importStart === -1) importStart = idx;
      importEnd = idx;
      while (importEnd < lines.length && !lines[importEnd].includes("from ") && !lines[importEnd].trim().endsWith(";")) {
        importEnd++;
      }
      idx = importEnd;
    } else if (
      importStart !== -1 &&
      trimmed !== "" &&
      !trimmed.startsWith("//") &&
      !trimmed.startsWith("/*") &&
      !trimmed.startsWith("*")
    ) {
      break;
    }
  }

  if (importStart !== -1) {
    boundaries.push({
      start: 0,
      kind: "imports",
      name: "Imports & Dependencies",
      signature: lines[importStart].trim(),
    });
  }

  let insideClass = false;
  let insideComponent = false;

  for (let idx = Math.max(0, importEnd + 1); idx < lines.length; idx++) {
    const raw = lines[idx];
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const indent = raw.length - raw.trimStart().length;

    // Recognize clean section comments like `// === REST API ===` or `{/* 1. Top Toolbar */}`
    const sectionComment = trimmed.match(/^\/\/\s*={2,}\s*(.+?)\s*={0,}$/);
    if (sectionComment && indent <= 2) {
      boundaries.push({
        start: idx,
        kind: "section",
        name: sectionComment[1].trim().slice(0, 36),
        signature: trimmed,
      });
      continue;
    }
    if (trimmed.startsWith("//") || trimmed.startsWith("*")) continue;

    if (indent === 0) {
      if (trimmed === "}" || trimmed === "};") {
        insideClass = false;
        insideComponent = false;
      }

      const classMatch = trimmed.match(
        /^(?:export\s+(?:default\s+)?)?(?:abstract\s+)?class\s+([A-Za-z_$][A-Za-z0-9_$]*)/
      );
      if (classMatch) {
        insideClass = true;
        insideComponent = false;
        boundaries.push({ start: idx, kind: "class", name: classMatch[1], signature: trimmed });
        continue;
      }

      const fnMatch = trimmed.match(
        /^(?:export\s+(?:default\s+)?)?(?:async\s+)?function\s+([A-Za-z_$][A-Za-z0-9_$]*)/
      );
      if (fnMatch) {
        insideComponent = /^[A-Z]/.test(fnMatch[1]);
        boundaries.push({ start: idx, kind: "function", name: fnMatch[1], signature: trimmed });
        continue;
      }

      const arrowMatch = trimmed.match(
        /^(?:export\s+)?const\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*(?::[^=]+)?=\s*(?:async\s+)?(?:\([^)]*\)|[A-Za-z_$][A-Za-z0-9_$]*)\s*=>/
      );
      if (arrowMatch) {
        insideComponent = /^[A-Z]/.test(arrowMatch[1]) || trimmed.includes("React.FC");
        boundaries.push({ start: idx, kind: "function", name: arrowMatch[1], signature: trimmed });
        continue;
      }

      // Express / HTTP routes at top level: app.get("/api/...", ...)
      const routeMatch = trimmed.match(/^(?:app|router)\.(get|post|put|delete|patch|use)\s*\(\s*["'`]([^"'`]+)["'`]/);
      if (routeMatch) {
        boundaries.push({
          start: idx,
          kind: "function",
          name: `${routeMatch[1].toUpperCase()} ${routeMatch[2]}`,
          signature: trimmed,
        });
        continue;
      }

      const typeMatch = trimmed.match(/^(?:export\s+)?(?:interface|type|enum)\s+([A-Za-z_$][A-Za-z0-9_$]*)/);
      if (typeMatch) {
        boundaries.push({ start: idx, kind: "type", name: typeMatch[1], signature: trimmed });
        continue;
      }

      const exportConstObj = trimmed.match(/^export\s+(?:default\s+)?(?:const|let)\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*=/);
      if (exportConstObj) {
        boundaries.push({ start: idx, kind: "config", name: exportConstObj[1], signature: trimmed });
        continue;
      }
    } else if (insideClass && indent === 2) {
      // Support both single-line and multi-line TypeScript/JS class method signatures
      const methodMatch = trimmed.match(
        /^(?:public\s+|private\s+|protected\s+)?(?:static\s+)?(?:async\s+)?([A-Za-z_$][A-Za-z0-9_$]*)\s*\(/
      );
      if (
        methodMatch &&
        !["if", "for", "while", "switch", "catch", "return", "throw", "super", "new"].includes(methodMatch[1]) &&
        !trimmed.endsWith(";")
      ) {
        boundaries.push({ start: idx, kind: "method", name: methodMatch[1], signature: trimmed });
      }
    } else if (insideComponent && indent === 2) {
      // Split React components naturally into internal handlers, effects, and JSX return!
      const innerFn = trimmed.match(/^(?:const|function)\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*(?:=\s*(?:async\s*)?\(|\()/);
      if (innerFn && !trimmed.includes("useState") && !trimmed.includes("useIdeStore")) {
        boundaries.push({ start: idx, kind: "method", name: innerFn[1], signature: trimmed });
        continue;
      }
      if (/^useEffect\s*\(/.test(trimmed)) {
        boundaries.push({ start: idx, kind: "section", name: "副作用监听 (useEffect)", signature: trimmed });
        continue;
      }
      if (/^return\s*\($/.test(trimmed) || /^return\s*</.test(trimmed)) {
        boundaries.push({ start: idx, kind: "section", name: "JSX 视图渲染", signature: trimmed });
        continue;
      }
    }
  }

  return boundaries;
}

function parseGenericCodeBoundaries(lines: string[]): Boundary[] {
  const boundaries: Boundary[] = [];
  for (let idx = 0; idx < lines.length; idx++) {
    const raw = lines[idx];
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const indent = raw.length - raw.trimStart().length;
    if (indent > 0) continue;

    const goRustMatch = trimmed.match(/^(?:pub\s+)?(?:async\s+)?(?:func|fn)\s+(?:\([^)]+\)\s*)?([A-Za-z_][A-Za-z0-9_]*)/);
    if (goRustMatch) {
      boundaries.push({ start: idx, kind: "function", name: goRustMatch[1], signature: trimmed });
      continue;
    }
    const structMatch = trimmed.match(/^(?:pub\s+)?(?:struct|impl|trait|type|class|interface)\s+([A-Za-z_][A-Za-z0-9_]*)/);
    if (structMatch) {
      boundaries.push({ start: idx, kind: "class", name: structMatch[1], signature: trimmed });
      continue;
    }
    const mdHeading = trimmed.match(/^#{1,3}\s+(.+)$/);
    if (mdHeading) {
      boundaries.push({ start: idx, kind: "section", name: mdHeading[1].slice(0, 40), signature: trimmed });
    }
  }
  return boundaries;
}

/**
 * Automatically sub-split overly large blocks (> 55 lines) at natural blank-line / comment boundaries
 * so users NEVER see an overwhelming 200-line wall of code even before running LLM dynamic chunking.
 */
function subdivideLargeBoundaries(lines: string[], boundaries: Boundary[], maxBlockLines = 55): Boundary[] {
  const refined: Boundary[] = [];

  for (let i = 0; i < boundaries.length; i++) {
    const curr = boundaries[i];
    const nextStart = i + 1 < boundaries.length ? boundaries[i + 1].start : lines.length;
    const span = nextStart - curr.start;
    refined.push(curr);

    if (span <= maxBlockLines) continue;

    // Look for clean split points inside [curr.start + 18, nextStart - 14]
    let chunkStart = curr.start;
    let partIndex = 2;

    while (nextStart - chunkStart > maxBlockLines) {
      const target = chunkStart + 38;
      let bestSplit = -1;
      let bestScore = -1;

      const searchLo = Math.max(chunkStart + 16, target - 14);
      const searchHi = Math.min(nextStart - 12, target + 16);

      for (let lineIdx = searchLo; lineIdx <= searchHi; lineIdx++) {
        const prevLine = (lines[lineIdx - 1] ?? "").trim();
        const curLine = (lines[lineIdx] ?? "").trim();
        if (!curLine) continue;

        let score = 0;
        // Prefer splitting right after a blank line
        if (prevLine === "") score += 5;
        // Strongly prefer splitting right before a comment banner or JSX comment
        if (curLine.startsWith("//") || curLine.startsWith("#") || curLine.startsWith("{/*")) score += 6;
        // Prefer splitting at lower indentation (outer logical step)
        const indent = lines[lineIdx].length - lines[lineIdx].trimStart().length;
        if (indent <= 4) score += 3;
        else if (indent <= 8) score += 1;

        // Slight preference for closeness to target
        score -= Math.abs(lineIdx - target) * 0.08;

        if (score > bestScore) {
          bestScore = score;
          bestSplit = lineIdx;
        }
      }

      if (bestSplit === -1 || bestSplit <= chunkStart + 8) break;

      const curTrimmed = lines[bestSplit].trim();
      const commentLabel = curTrimmed
        .replace(/^(\{\/\*\s*|\/\/\s*|#\s*)/, "")
        .replace(/\s*\*\/\}$/, "")
        .trim();

      const subName =
        (curTrimmed.startsWith("//") || curTrimmed.startsWith("#") || curTrimmed.startsWith("{/*")) &&
        commentLabel.length >= 2 &&
        commentLabel.length <= 32
          ? `${curr.name} · ${commentLabel}`
          : `${curr.name} (阶段 ${partIndex})`;

      refined.push({
        start: bestSplit,
        kind: curr.kind === "imports" ? "section" : curr.kind,
        name: subName,
        signature: curTrimmed,
      });

      chunkStart = bestSplit;
      partIndex++;
    }
  }

  return refined;
}

/**
 * Materialize validated CodeBlock[] from an AI/Agent dynamic chunking analysis,
 * guaranteeing 100% lossless line coverage even if the file changed slightly.
 */
export function buildBlocksFromDynamicAnalysis(
  content: string,
  language: string,
  analysis: DynamicFileAnalysis
): CodeBlock[] {
  const lines = content.split(/\r\n|\n|\r/);
  const totalLines = lines.length;

  const sorted = [...analysis.blocks]
    .filter((b) => b.startLine >= 1 && b.endLine >= b.startLine && b.startLine <= totalLines)
    .sort((a, b) => a.startLine - b.startLine);

  if (sorted.length === 0) {
    return parseCodeBlocks(content, language, analysis.filePath);
  }

  const blocks: CodeBlock[] = [];
  let cursor = 1;

  for (let i = 0; i < sorted.length; i++) {
    const item = sorted[i];
    const start = Math.max(cursor, item.startLine);
    const end = Math.min(totalLines, i === sorted.length - 1 ? Math.max(item.endLine, totalLines) : item.endLine);

    if (start > cursor) {
      // Fill gap so no source line is ever lost
      const gapCode = lines.slice(cursor - 1, start - 1).join("\n");
      if (gapCode.trim().length > 0) {
        blocks.push({
          id: `blk-gap-${cursor}`,
          kind: "section",
          name: `补充逻辑段 L${cursor}-${start - 1}`,
          signature: lines[cursor - 1]?.trim() || "",
          startLine: cursor,
          endLine: start - 1,
          code: gapCode,
          contentHash: hashText(gapCode),
          tags: inferTags(gapCode, "section", "section", language),
          calls: extractCalls(gapCode, ""),
          accentColor: ACCENT_COLORS[blocks.length % ACCENT_COLORS.length],
          chunkSource: analysis.generatedBy === "heuristic" ? "structural" : "ai-dynamic",
        });
      }
    }

    if (start <= end) {
      const slice = lines.slice(start - 1, end);
      const code = slice.join("\n");
      blocks.push({
        id: item.id || `blk-ai-${i}`,
        kind: item.kind || "section",
        name: item.name || `代码块 ${i + 1}`,
        signature: slice.find((l) => l.trim().length > 0)?.trim() || item.name,
        startLine: start,
        endLine: end,
        code,
        contentHash: hashText(code),
        tags: item.tags?.length ? item.tags.slice(0, 3) : inferTags(code, item.kind, item.name, language),
        calls: extractCalls(code, item.name),
        accentColor: ACCENT_COLORS[blocks.length % ACCENT_COLORS.length],
        chunkSource: analysis.generatedBy === "heuristic" ? "structural" : "ai-dynamic",
      });
      cursor = end + 1;
    }
  }

  return blocks;
}

export function parseCodeBlocks(content: string, language: string, filePath: string): CodeBlock[] {
  const lines = content.split(/\r\n|\n|\r/);
  if (lines.length === 0 || (lines.length === 1 && lines[0] === "")) {
    return [
      {
        id: "block-0",
        kind: "section",
        name: "空文件",
        signature: filePath,
        startLine: 1,
        endLine: 1,
        code: "",
        contentHash: hashText(""),
        tags: ["空文件"],
        calls: [],
        accentColor: ACCENT_COLORS[0],
        chunkSource: "structural",
      },
    ];
  }

  const syntax=["python","typescript","javascript","jsx","tsx"].includes(language)?syntaxBoundaries(content,language,lines):null;
  let boundaries: Boundary[] = [];
  if(syntax?.length)boundaries=syntax;
  else if (language === "python") {
    boundaries = parsePythonBoundaries(lines);
  } else if (["typescript", "tsx", "javascript", "jsx"].includes(language)) {
    boundaries = parseTsJsBoundaries(lines);
  } else {
    boundaries = parseGenericCodeBoundaries(lines);
  }

  const seen = new Set<number>();
  boundaries = boundaries
    .filter((b) => {
      if (seen.has(b.start)) return false;
      seen.add(b.start);
      return true;
    })
    .sort((a, b) => a.start - b.start);

  if (boundaries.length === 0) {
    boundaries = [{ start: 0, kind: "section", name: filePath.split("/").pop() || "主逻辑", signature: lines[0]?.trim() || "" }];
  } else if (boundaries[0].start > 0) {
    const firstNonEmpty = lines.slice(0, boundaries[0].start).find((l) => l.trim().length > 0);
    if (firstNonEmpty) {
      boundaries.unshift({
        start: 0,
        kind: "config",
        name: "模块头部与配置",
        signature: firstNonEmpty.trim(),
      });
    } else {
      boundaries[0].start = 0;
    }
  }

  // Natural sub-splitting so large components/functions never stay as giant monolith blocks
  if(!syntax) boundaries = subdivideLargeBoundaries(lines, boundaries, 52);
  const identities=new Map<string,number>();
  const parents=new Map<string,string>();

  const blocks: CodeBlock[] = [];
  for (let i = 0; i < boundaries.length; i++) {
    const curr = boundaries[i];
    const nextStart = i + 1 < boundaries.length ? boundaries[i + 1].start : lines.length;
    const endIdx = nextStart - 1;
    const slice = lines.slice(curr.start, endIdx + 1);
    const code = slice.join("\n");
    const identity=hashText(JSON.stringify([filePath,curr.parent,curr.kind,curr.name]));
    const occurrence=identities.get(identity)??0;
    identities.set(identity,occurrence+1);
    const blockId="blk-"+identity+"-"+occurrence;
    const parentBlockId=curr.parent?parents.get(curr.parent):undefined;
    parents.set(curr.name,blockId);
    blocks.push({
      id: blockId,parentBlockId,
      kind: curr.kind,
      name: curr.name,
      signature: curr.signature,
      startLine: curr.start + 1,
      endLine: endIdx + 1,
      code,
      contentHash: hashText(code),
      tags: inferTags(code, curr.kind, curr.name, language),
      calls: extractCalls(code, curr.name),
      accentColor: ACCENT_COLORS[i % ACCENT_COLORS.length],
      chunkSource: "structural",
    });
  }

  return blocks;
}
