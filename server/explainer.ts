import fs from "fs";
import path from "path";
import type {
  AppSettings,
  BlockExplanation,
  CodeBlock,
  DynamicFileAnalysis,
  LangCode,
  OutputFlowDetail,
  ParamFlowItem,
  PendingBlockDiff,
  PersonaMode,
} from "./types.js";

interface ExplanationCache {
  entries: Record<string, BlockExplanation>;
}

function splitIdentifier(name: string): string[] {
  return name
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

const VERB_MAP_ZH: Record<string, string> = {
  get: "获取",
  fetch: "拉取",
  load: "加载",
  read: "读取",
  set: "设置",
  update: "更新",
  save: "保存",
  write: "写入",
  create: "创建",
  make: "构建",
  build: "构建",
  init: "初始化",
  start: "启动",
  stop: "停止",
  run: "执行",
  parse: "解析",
  format: "格式化",
  render: "渲染",
  handle: "处理",
  on: "响应",
  verify: "校验",
  validate: "验证",
  check: "检查",
  is: "判断是否为",
  has: "检测是否包含",
  find: "查找",
  search: "搜索",
  delete: "删除",
  remove: "移除",
  sync: "同步",
  send: "发送",
  dispatch: "派发",
  apply: "应用",
  accept: "确认更新",
  reject: "拒绝回滚",
  recompute: "重新计算",
  compute: "计算",
  calculate: "计算",
  test: "测试",
  scan: "扫描",
  ensure: "确保",
  resolve: "解析定位",
  trigger: "触发",
  constructor: "构造函数初始化",
};

function guessChineseTitle(block: CodeBlock): string {
  if (block.kind === "imports") return "模块依赖导入";
  if (block.kind === "config") return block.name === "模块头部与配置" ? "模块配置与常量" : `配置定义：${block.name}`;
  if (block.kind === "type") return `类型契约：${block.name}`;
  if (block.kind === "class") return `核心类：${block.name}`;
  if (block.name === "constructor") return "类构造函数初始化";
  if (block.name === "__main__ 入口") return "程序主入口";
  if (/[\u4e00-\u9fa5]/.test(block.name)) return block.name;

  const words = splitIdentifier(block.name);
  if (words.length > 0) {
    const first = words[0].toLowerCase();
    if (Object.prototype.hasOwnProperty.call(VERB_MAP_ZH, first)) {
      const rest = words.slice(1).join(" ");
      return rest ? `${VERB_MAP_ZH[first]} ${rest}` : `${VERB_MAP_ZH[first]}逻辑`;
    }
  }
  return `代码块：${block.name}`;
}

function extractLeadingDoc(code: string): string | null {
  const pyDoc = code.match(/"""([\s\S]*?)"""|'''([\s\S]*?)'''/);
  if (pyDoc) {
    const txt = (pyDoc[1] || pyDoc[2] || "").trim().split("\n")[0]?.trim();
    if (txt) return txt;
  }
  const jsDoc = code.match(/\/\*\*([\s\S]*?)\*\//);
  if (jsDoc) {
    const cleaned = jsDoc[1]
      .split("\n")
      .map((l) => l.replace(/^\s*\*\s?/, "").trim())
      .filter((l) => l && !l.startsWith("@"));
    if (cleaned[0]) return cleaned[0];
  }
  const topLines = code.split("\n").slice(0, 3).join("\n");
  const singleComment = topLines.match(/^\s*(?:\/\/|#)\s*(.+)/m);
  if (singleComment) {
    const text = singleComment[1].trim();
    if (text.length > 6 && !/^(ignore|eslint|ts-ignore|ts-expect-error|TODO|FIXME)/i.test(text)) {
      return text;
    }
  }
  return null;
}

/**
 * Parse detailed parameter flow items from signature + body inspection:
 * name, type annotation, default value, source, and how it is actually used inside the block!
 */
function extractDetailedParamFlow(block: CodeBlock, language: LangCode): ParamFlowItem[] {
  const isEn = language === "en";
  const isJa = language === "ja";
  const items: ParamFlowItem[] = [];

  if (block.kind === "imports") {
    const mods = Array.from(
      new Set(
        Array.from(block.code.matchAll(/from\s+["'`]([^"'`]+)["'`]|^import\s+([A-Za-z0-9_.]+)/gm))
          .map((m) => m[1] || m[2])
          .filter((v): v is string => Boolean(v) && v !== "type")
      )
    ).slice(0, 6);
    return [
      {
        name: mods.length > 0 ? mods.join(", ") : "External / Local Modules",
        type: "Module",
        source: isEn ? "Node / workspace module registry" : isJa ? "モジュールレジストリ" : "外部依赖包 / 本地项目模块",
        usage: isEn
          ? "Loaded once at module initialization and injected into downstream functions in this file."
          : isJa
            ? "モジュール初期化時に読み込まれ、ファイル内の後続ロジックに供給されます。"
            : "在模块加载阶段一次性引入，供本文件后续类、函数与路由直接调用。",
      },
    ];
  }

  // Extract raw parameter block across first 5 lines (supports multi-line TS/Python signatures)
  const headerSlice = block.code.split("\n").slice(0, 6).join(" ");
  const sigMatch = headerSlice.match(/\(([^)]{1,260})\)/);
  const rawParams = sigMatch ? sigMatch[1].trim() : "";

  if (rawParams) {
    // Split top-level commas (respecting nested <> {} [])
    const parts: string[] = [];
    let depth = 0;
    let current = "";
    for (const ch of rawParams) {
      if ("<{[(".includes(ch)) depth++;
      else if (">}])".includes(ch)) depth = Math.max(0, depth - 1);
      if (ch === "," && depth === 0) {
        if (current.trim()) parts.push(current.trim());
        current = "";
      } else {
        current += ch;
      }
    }
    if (current.trim()) parts.push(current.trim());

    for (const p of parts.slice(0, 6)) {
      const cleaned = p.replace(/^\s*(?:readonly\s+|public\s+|private\s+)?/, "").trim();
      if (!cleaned || cleaned === "self" || cleaned === "cls" || cleaned.startsWith("_")) continue;

      const eqSplit = cleaned.split("=");
      const defaultVal = eqSplit.length > 1 ? eqSplit.slice(1).join("=").trim() : undefined;
      const left = eqSplit[0].trim();
      const colonIdx = left.indexOf(":");
      const rawName = (colonIdx >= 0 ? left.slice(0, colonIdx) : left).replace(/\?$/, "").trim();
      const optional = left.includes("?") || Boolean(defaultVal);
      const rawType = colonIdx >= 0 ? left.slice(colonIdx + 1).trim() : "inferred";

      // Inspect how rawName is used in the block body
      const bodyLines = block.code.split("\n").slice(1);
      const idName = rawName.replace(/[^a-zA-Z0-9_$]/g, "");
      const usageHints: string[] = [];
      if (idName.length > 1) {
        const refRegex = new RegExp(`\\b${idName}\\b`);
        const guardLine = bodyLines.find((l) => /if\s*\(/.test(l) && refRegex.test(l));
        const callLine = bodyLines.find((l) => new RegExp(`[A-Za-z0-9_]+\\([^)]*\\b${idName}\\b`).test(l));
        const returnLine = bodyLines.find((l) => /\breturn\b/.test(l) && refRegex.test(l));

        if (guardLine) usageHints.push(isEn ? "checked in conditional guard" : "参与条件守卫/合法性判断");
        if (callLine) usageHints.push(isEn ? "forwarded to downstream call" : "透传给下游函数参与计算或 I/O");
        if (returnLine) usageHints.push(isEn ? "contributes to return value" : "直接参与最终返回值拼装");
      }

      const defaultNote = defaultVal ? (isEn ? ` (default: ${defaultVal})` : `（默认 ${defaultVal}）`) : "";
      items.push({
        name: rawName,
        type: `${rawType}${optional ? " (可选)" : ""}`,
        source:
          block.kind === "method"
            ? isEn
              ? "Passed by caller invoking this class method"
              : "由外部调用当前类方法时传入"
            : isEn
              ? "Passed in by upstream caller"
              : "由上游调用方直接传参",
        usage:
          usageHints.length > 0
            ? `${usageHints.join(" → ")}${defaultNote}`
            : isEn
              ? `Consumed inside ${block.name}${defaultNote}`
              : `在 ${block.name} 内部用于驱动核心逻辑${defaultNote}`,
      });
    }
  }

  // Also check React store / props / req.body / req.query inputs when signature had no explicit params
  if (items.length === 0) {
    const storeMatch = block.code.match(/useIdeStore\(\)/);
    const reqBody = block.code.match(/req\.(body|query|params)/);
    const thisRefs = Array.from(block.code.matchAll(/this\.([A-Za-z_][A-Za-z0-9_]*)/g))
      .map((m) => `this.${m[1]}`)
      .filter((v, i, arr) => arr.indexOf(v) === i)
      .slice(0, 3);

    if (reqBody) {
      items.push({
        name: `req.${reqBody[1]}`,
        type: "HTTP Payload",
        source: isEn ? "Incoming HTTP request from Web UI" : "由前端网页通过 HTTP 接口传入",
        usage: isEn ? "Parsed and validated before invoking backend service." : "解构提取请求参数并校验后，转交后端核心服务执行。",
      });
    } else if (storeMatch) {
      items.push({
        name: "useIdeStore()",
        type: "Zustand Global State",
        source: isEn ? "Subscribed from global React store" : "从全局状态树订阅读取",
        usage: isEn ? "Provides reactive IDE state and action dispatchers to this UI block." : "提供当前打开文件、语言、Diff 列表与操作回调，驱动界面响应更新。",
      });
    } else if (thisRefs.length > 0) {
      items.push({
        name: thisRefs.join(", "),
        type: "Instance State",
        source: isEn ? "Class instance fields (this)" : "读取当前类实例内部成员变量",
        usage: isEn ? "Supplies persistent state/dependencies to this block." : "提供持久化状态、依赖服务或缓存句柄，无需调用方重复传参。",
      });
    } else {
      items.push({
        name: isEn ? "Module Context" : "当前上下文",
        type: "Implicit",
        source: isEn ? "Local file scope / constants" : "来自同文件作用域常量或上一步局部变量",
        usage: isEn ? "No explicit external parameters required." : "无显式外部入参，直接复用文件内上下文配置与状态。",
      });
    }
  }

  return items;
}

function extractDetailedOutputFlow(block: CodeBlock, language: LangCode): OutputFlowDetail {
  const isEn = language === "en";
  const headerSlice = block.code.split("\n").slice(0, 4).join(" ");
  const tsRet = headerSlice.match(/\)\s*:\s*([^{=>\n]+?)(?:\s*\{|\s*=>)/);
  const pyRet = headerSlice.match(/\)\s*->\s*([^:\n]+)/);
  const explicitRet = (tsRet?.[1] || pyRet?.[1])?.trim();

  const returnMatches = Array.from(block.code.matchAll(/\breturn\s+([^\n;]{1,80})/g)).map((m) => m[1].trim());
  const hasJsx = /<[A-Za-z][^>]*>/.test(block.code) && /\breturn\b/.test(block.code);
  const hasResJson = /res\.json\(([^)]{1,60})\)/.exec(block.code);
  const hasNullReturn = returnMatches.some((r) => /^(null|undefined|None|\[\]|\{\}|false)$/.test(r));

  // Side effects detection
  const sideEffects: string[] = [];
  if (/\bfs\.(writeFile|mkdir|unlink|rm)/.test(block.code)) sideEffects.push(isEn ? "Writes/modifies local disk files" : "读写本地磁盘文件或缓存快照");
  if (/\bbroadcast\(|\bws\.send\(/.test(block.code)) sideEffects.push(isEn ? "Pushes live WebSocket events to browser" : "通过 WebSocket 向网页端实时推流状态");
  if (/\bfetch\(|axios\.|requests\./.test(block.code)) sideEffects.push(isEn ? "Sends external HTTP API request" : "发起 HTTP 网络请求调用外部服务/API");
  if (/\bset\(|setState|set[A-Z][A-Za-z]+\(/.test(block.code)) sideEffects.push(isEn ? "Updates reactive UI state" : "更新前端响应式状态并触发重绘");
  if (/\bspawn\(|execSync\(/.test(block.code)) sideEffects.push(isEn ? "Spawns local CLI/test subprocess" : "启动本地命令行子进程执行测试或 Agent");
  if (sideEffects.length === 0) {
    sideEffects.push(isEn ? "No external side effects (pure logic / read-only)" : "无外部副作用（纯计算或只读操作）");
  }

  let returnType = explicitRet || (hasJsx ? "JSX.Element" : hasResJson ? "HTTP JSON Response" : returnMatches.length > 0 ? "Computed Value" : "void");
  let description = "";
  let destination = "";

  if (block.kind === "imports") {
    returnType = "Module Bindings";
    description = isEn ? "Binds imported symbols into file scope." : "将外部库和内部模块符号绑定到当前文件作用域。";
    destination = isEn ? "Consumed by all functions and classes below." : "供本文件下方所有类、函数与组件直接使用。";
  } else if (hasResJson) {
    description = isEn
      ? `Responds with JSON payload \`${hasResJson[1]}\` (and 4xx/5xx error JSON on failure).`
      : `成功时通过 HTTP JSON 返回 \`${hasResJson[1]}\`；参数非法或执行失败时返回对应 4xx/5xx 错误状态码与错误消息。`;
    destination = isEn ? "Sent directly to the Web IDE frontend API client." : "直接返回给前端 `api.ts` 并更新界面状态。";
  } else if (hasJsx) {
    description = isEn
      ? "Renders structured dark-mode PyCharm UI DOM nodes based on current state."
      : "根据当前状态渲染对应的 PyCharm 风格界面结构、按钮与交互反馈。";
    destination = isEn ? "Mounted into the browser DOM via React." : "交由 React 渲染到浏览器可视工作区。";
  } else if (returnMatches.length > 0) {
    const sample = returnMatches.slice(0, 2).map((r) => `\`${r.slice(0, 48)}\``).join(" / ");
    description = isEn
      ? `Returns ${sample}${hasNullReturn ? " (returns null/empty fallback when guard fails)" : ""}.`
      : `计算完成后返回 ${sample}${hasNullReturn ? "；若前置条件或校验未通过，则提前返回空值/默认值安全兜底" : ""}。`;
    destination = isEn
      ? "Returned to upstream caller to drive next workflow step."
      : "交回给上游调用方，用于后续数据处理、Diff 渲染或响应前端请求。";
  } else {
    description = isEn
      ? "Does not return a value; completes work via state updates or side effects."
      : "无显式返回值，主要通过更新内部状态、写入缓存或触发回调完成任务。";
    destination = isEn ? "Side effects take effect immediately in memory/disk/UI." : "执行结果直接作用于内存状态、本地文件或界面联动。";
  }

  return { returnType, description, destination, sideEffects };
}

function extractExecutionSteps(block: CodeBlock, language: LangCode): string[] {
  const isEn = language === "en";
  const steps: string[] = [];
  const code = block.code;

  if (block.kind === "imports") {
    const count = code.split("\n").filter((l) => /\b(import|from|require)\b/.test(l)).length;
    return [
      isEn
        ? `Imports ${Math.max(1, count)} external and workspace dependencies required by this module.`
        : `按顺序导入当前模块依赖的 ${Math.max(1, count)} 项外部库与本地核心模块。`,
    ];
  }

  if (/\bif\s*\(!|if\s+not\s+/.test(code)) {
    steps.push(
      isEn
        ? "1. Input & Guard Validation: Checks missing/invalid inputs early and exits safely before heavy work."
        : "前置守卫校验：先检查输入参数、路径或前置状态是否合法，不满足时提前拦截返回。"
    );
  }
  if (/\bfor\s*\(|\bfor\s+\w+\s+in\b|\.map\(|\.filter\(|\.reduce\(/.test(code)) {
    steps.push(
      isEn
        ? "Iterative Transformation: Walks through collection items to filter, transform, or aggregate structured results."
        : "循环遍历与数据加工：逐项扫描数组/行集合，完成过滤、结构映射或聚合计算。"
    );
  }
  if (/\btry\s*[:{]/.test(code)) {
    steps.push(
      isEn
        ? "Fault-Tolerant Execution: Wraps I/O or external calls inside try/catch so errors are caught gracefully."
        : "容错保护执行：通过 try/catch 包裹关键 I/O 或外部接口调用，防止异常中断主流程。"
    );
  }
  if (block.calls.length > 0) {
    const topCalls = block.calls.slice(0, 4).join(" → ");
    steps.push(
      isEn
        ? `Core Delegation: Coordinates downstream helpers (${topCalls}) to complete the main operation.`
        : `核心步骤编排：依次调用 \`${topCalls}\` 完成数据流转与核心逻辑。`
    );
  }
  if (/\breturn\b/.test(code)) {
    steps.push(
      isEn
        ? "Result Assembly: Packages processed data into the expected contract and returns it to the caller."
        : "组装并输出：将处理完成的数据按约定结构封装并返回给调用方。"
    );
  }

  if (steps.length === 0) {
    steps.push(
      isEn
        ? `Executes ${block.name} logic across lines ${block.startLine}–${block.endLine}.`
        : `顺序执行 L${block.startLine}–L${block.endLine} 中定义的 ${block.name} 核心声明与配置逻辑。`
    );
  }

  return steps.slice(0, 4);
}

function buildHeuristicExplanation(
  block: CodeBlock,
  language: LangCode,
  persona: PersonaMode,
  pendingDiff?: PendingBlockDiff
): BlockExplanation {
  const doc = extractLeadingDoc(block.code);
  const paramFlow = extractDetailedParamFlow(block, language);
  const steps = extractExecutionSteps(block, language);
  const outputFlow = extractDetailedOutputFlow(block, language);

  const title =
    language === "en"
      ? block.kind === "imports"
        ? "Module Imports"
        : block.name
      : language === "bilingual"
        ? `${guessChineseTitle(block)} / ${block.name}`
        : guessChineseTitle(block);

  const summary =
    doc ??
    (language === "en"
      ? `Handles "${block.name}" (L${block.startLine}–L${block.endLine}) — ${outputFlow.description}`
        : `负责「${guessChineseTitle(block)}」（L${block.startLine}–L${block.endLine}），接收 ${paramFlow.map((p) => p.name).slice(0, 2).join("、")} 并输出 ${outputFlow.returnType}。`);

  const sourceLabel =
    pendingDiff?.source === "codex"
      ? "Codex"
      : pendingDiff?.source === "claude"
        ? "Claude Code"
        : pendingDiff?.source === "llm-api"
          ? "LLM API"
          : "Antigravity";

  const changeSummary = pendingDiff
    ? `${sourceLabel} 本次变更（+${pendingDiff.additions} / -${pendingDiff.deletions} 行）：${pendingDiff.reason || pendingDiff.summary}`
    : undefined;

  return {
    blockId: block.id,
    contentHash: block.contentHash,
    language,
    persona,
    title,
    summary,
    bullets: steps,
    paramFlow,
    steps,
    outputFlow,
    notes: /\btry\s*[:{]|raise\b|throw\b/.test(block.code)
      ? [language === "en" ? "Contains explicit error handling — check fallback behavior on failure." : "包含显式异常处理分支，调用或修改时需关注失败兜底逻辑。"]
      : undefined,
    inputs: paramFlow.map((p) => p.name).join(", "),
    outputs: outputFlow.returnType,
    sideEffects: outputFlow.sideEffects,
    changeSummary,
    generatedBy: "heuristic",
  };
}

export class ExplainerService {
  private sequences=new Map<string,number>();
  private cachePath: string;
  private cache: ExplanationCache = { entries: {} };

  constructor(ideDir: string) {
    this.cachePath = path.join(ideDir, "explanations.json");
    this.loadCache();
  }

  private loadCache() {
    try {
      if (fs.existsSync(this.cachePath)) {
        this.cache = JSON.parse(fs.readFileSync(this.cachePath, "utf-8")) as ExplanationCache;
      }
    } catch {
      this.cache = { entries: {} };
    }
  }

  private saveCache() {
    try {
      fs.mkdirSync(path.dirname(this.cachePath), { recursive: true });
      fs.writeFileSync(this.cachePath, JSON.stringify(this.cache, null, 2), "utf-8");
    } catch {
      // ignore
    }
  }

  private key(filePath: string, blockId: string, contentHash: string, language: LangCode, persona: PersonaMode): string {
    return `${filePath}::${blockId}::${contentHash}::${language}::${persona}`;
  }

  getExplanationsForFile(
    filePath: string,
    blocks: CodeBlock[],
    language: LangCode,
    persona: PersonaMode,
    pendingDiffs: PendingBlockDiff[],
    dynamicAnalysis?: DynamicFileAnalysis | null,
    cachedOnly=false
  ): Record<string, BlockExplanation> {
    const result: Record<string, BlockExplanation> = {};

    for (const block of blocks) {
      const diff = pendingDiffs.find(
        (d) => d.blockId === block.id || (d.startLine <= block.endLine && d.endLine >= block.startLine)
      );
      const sourceLabel =
        diff?.source === "codex"
          ? "Codex"
          : diff?.source === "claude"
            ? "Claude Code"
            : diff?.source === "llm-api"
              ? "LLM API"
              : diff?.source==="external"?"外部修改":"Antigravity";
      const diffText = diff
        ? `${sourceLabel} 本次变更（+${diff.additions} / -${diff.deletions} 行）：${diff.reason || diff.summary}`
        : undefined;

      // 1. Prefer AI/Agent dynamic analysis if matching this block & language
      const dynMatch =
        dynamicAnalysis && dynamicAnalysis.language === language && dynamicAnalysis.persona === persona
          ? dynamicAnalysis.blocks.find((b) => b.id === block.id || (b.startLine === block.startLine && b.endLine === block.endLine))
          : undefined;

      if (dynMatch?.explanation && (!cachedOnly || dynamicAnalysis?.generatedBy!=="heuristic")) {
        const e = dynMatch.explanation;
        result[block.id] = {
          blockId: block.id,
          contentHash: block.contentHash,
          language,
          persona,
          title: e.title,
          summary: e.summary,
          bullets: e.steps ?? [],
          paramFlow: e.paramFlow ?? [],
          steps: e.steps ?? [],
          outputFlow: e.outputFlow ?? extractDetailedOutputFlow(block, language),
          notes: e.notes,
          changeSummary: diffText,
          generatedBy: dynamicAnalysis?.generatedBy ?? "llm",
        };
        continue;
      }

      // 2. Check per-block cache
      const k = this.key(filePath, block.id, block.contentHash, language, persona);
      const cached = this.cache.entries[k];
      if (cached && cached.paramFlow && cached.outputFlow && (!cachedOnly || cached.generatedBy!=="heuristic")) {
        result[block.id] = {
          ...cached,
          changeSummary: diffText ?? cached.changeSummary,
        };
        continue;
      }

      // 3. Rich local structural fallback with detailed paramFlow / steps / outputFlow
      if (!cachedOnly) result[block.id] = buildHeuristicExplanation(block, language, persona, diff);
    }

    return result;
  }

  saveCustomExplanation(filePath: string, exp: BlockExplanation) {
    const k = this.key(filePath, exp.blockId, exp.contentHash, exp.language, exp.persona);
    this.cache.entries[k] = exp;
    this.saveCache();
  }

  async explainBlockWithLLM(
    filePath: string,
    block: CodeBlock,
    language: LangCode,
    persona: PersonaMode,
    settings: AppSettings
  ): Promise<BlockExplanation> {
    if (!settings.llmApiKey || !settings.llmBaseUrl) {
      return buildHeuristicExplanation(block, language, persona);
    }

    const key=this.key(filePath,block.id,block.contentHash,language,persona);
    const seq=(this.sequences.get(key)??0)+1;this.sequences.set(key,seq);
    const langLabel =
      language === "zh"
        ? "Simplified Chinese (简体中文)"
        : language === "en"
          ? "English"
          : language === "ja"
            ? "Japanese (日本語)"
            : "Bilingual Chinese + English";

    const url = `${settings.llmBaseUrl.replace(/\/$/, "")}/chat/completions`;
    const resp = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${settings.llmApiKey}`,
      },
      body: JSON.stringify({
        model: settings.llmModel || "gpt-4o-mini",
        temperature: 0.2,
        response_format: { type: "json_object" },
        messages: [
          {
            role: "system",
            content: `You are an expert code mentor. Output strict JSON with crystal-clear parameter flow, execution steps, and output details:
{
  "title": string,
  "summary": string,
  "paramFlow": [{"name": string, "type": string, "source": string, "usage": string}],
  "steps": string[],
  "outputFlow": {"returnType": string, "description": string, "destination": string, "sideEffects": string[]},
  "notes": string[]
}
Language: ${langLabel}.`,
          },
          {
            role: "user",
            content: `File: ${filePath} (L${block.startLine}-L${block.endLine})\nBlock: ${block.name}\n\n\`\`\`\n${block.code}\n\`\`\``,
          },
        ],
      }),
    });

    if (!resp.ok) {
      throw new Error(`LLM request failed (${resp.status})`);
    }
    const data = (await resp.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const rawText = data.choices?.[0]?.message?.content ?? "{}";
    const parsed = JSON.parse(rawText) as Partial<BlockExplanation>;

    const fallback = buildHeuristicExplanation(block, language, persona);
    const explanation: BlockExplanation = {
      blockId: block.id,
      contentHash: block.contentHash,
      language,
      persona,
      title: parsed.title || fallback.title,
      summary: parsed.summary || fallback.summary,
      bullets: Array.isArray(parsed.steps) && parsed.steps.length ? parsed.steps : fallback.steps,
      paramFlow: Array.isArray(parsed.paramFlow) && parsed.paramFlow.length ? parsed.paramFlow : fallback.paramFlow,
      steps: Array.isArray(parsed.steps) && parsed.steps.length ? parsed.steps : fallback.steps,
      outputFlow: parsed.outputFlow?.description ? parsed.outputFlow : fallback.outputFlow,
      notes: Array.isArray(parsed.notes) ? parsed.notes : fallback.notes,
      generatedBy: "llm",
    };

    if(this.sequences.get(key)!==seq)throw new Error("解释已过期");
    this.saveCustomExplanation(filePath, explanation);
    return explanation;
  }
}
