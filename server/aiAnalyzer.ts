import { atomicText } from "./transactions.js";
import {z} from "zod";
import fs from "fs";
import path from "path";
import crypto from "crypto";
import { fileURLToPath } from "url";
import { hashText, parseCodeBlocks } from "./blockParser.js";
import { ExplainerService } from "./explainer.js";
import { ProjectScanner } from "./scanner.js";
import type { AppSettings, DynamicFileAnalysis, LangCode, PersonaMode } from "./types.js";

const currentDir =
  typeof __dirname !== "undefined" ? __dirname : path.dirname(fileURLToPath(import.meta.url));

function findDefaultPromptFile(): string {
  const candidates = [
    path.resolve(currentDir, "../../prompts/chunk-and-explain.md"),
    path.resolve(currentDir, "../prompts/chunk-and-explain.md"),
    path.resolve(process.cwd(), "prompts/chunk-and-explain.md"),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return candidates[0];
}

const blockSchema=z.object({
  id:z.string().min(1),name:z.string(),tags:z.array(z.string()),
  kind:z.enum(["imports","class","function","method","type","config","section"]),
  explanation:z.object({title:z.string(),summary:z.string(),steps:z.array(z.string()),
    paramFlow:z.array(z.object({name:z.string(),type:z.string(),source:z.string(),usage:z.string()})),
    outputFlow:z.object({returnType:z.string(),description:z.string(),destination:z.string(),sideEffects:z.array(z.string())}),
    notes:z.array(z.string()).optional()})
});
export class AiAnalyzerService {
  private promptVersion="";
  private allowPreviousDefault=false;
  setPrompt(prompt:string){
    this.promptVersion=hashText(prompt);
    this.allowPreviousDefault=prompt===this.getDefaultPrompt();
  }
  private requests = new Map<string, number>();
  private scanner: ProjectScanner;
  public readonly analysisDir: string;

  constructor(scanner: ProjectScanner) {
    this.scanner = scanner;
    this.analysisDir = path.join(scanner.ideDir, "analysis");
    fs.mkdirSync(this.analysisDir, { recursive: true });
  }

  getDefaultPrompt(): string {
    const p = findDefaultPromptFile();
    try {
      if (fs.existsSync(p)) return fs.readFileSync(p, "utf-8");
    } catch {
      // ignore
    }
    return "将文件按人类自然阅读逻辑动态切分为语义代码块（每块 8-45 行），并为每块输出清晰的传参过程(paramFlow)、执行步骤(steps)、输出与副作用(outputFlow)。";
  }

  getWorkspacePrompt(): string {
    const file=path.join(path.dirname(findDefaultPromptFile()),"agent-workspace.md");
    return fs.existsSync(file) ? fs.readFileSync(file,"utf8") : "仅在指定独立工作区修改，运行真实测试，保留候选等待审批；不要推送远程。";
  }

  getEffectivePrompt(settings: AppSettings): string {
    return settings.analysisPrompt?.trim() || this.getDefaultPrompt();
  }

  getAnalysisPath(relPath: string, lang?: LangCode, persona?: PersonaMode): string {
    if(lang && !["zh","en","ja","bilingual"].includes(lang)||persona && !["developer","beginner","architect"].includes(persona))throw new Error("无效分析参数");
    const id = crypto.createHash("sha1").update(relPath.replace(/\\/g, "/")).digest("hex");
    return path.join(this.analysisDir,id+(lang&&persona?"."+lang+(persona==="developer"?"":"."+persona):"")+".json");
  }

  sourceLabel(value:DynamicFileAnalysis|null){
    if(!value||value.generatedBy==="heuristic")return "本地推断";
    if(value.analysisAgent==="codex")return "Codex";
    if(value.analysisAgent==="claude")return "Claude Code";
    if(value.analysisAgent==="antigravity"||value.generatedBy==="antigravity")return "Antigravity";
    return typeof value.analysisModel==="string" && value.analysisModel.trim()?value.analysisModel.slice(0,80):"AI · 来源未记录";
  }

  hasDynamicAnalysis(relPath: string): boolean {
    return fs.existsSync(this.getAnalysisPath(relPath));
  }

  loadDynamicAnalysis(relPath: string, lang?: LangCode, persona?: PersonaMode): DynamicFileAnalysis | null {
    const variant = this.getAnalysisPath(relPath,lang,persona);
    const legacy=variant.replace(/\.json$/,".developer.json");
      const p = fs.existsSync(variant) ? variant : lang&&persona==="developer"&&fs.existsSync(legacy)?legacy:this.getAnalysisPath(relPath);
    if (!fs.existsSync(p)) return null;
    try {
      const raw = JSON.parse(fs.readFileSync(p, "utf-8")) as DynamicFileAnalysis;
      raw.persona??="developer";
      if (Array.isArray(raw.blocks) && raw.blocks.length > 0) {
        const read = this.scanner.readTextFile(relPath);
        if (!read || raw.fileHash !== hashText(read.content) || raw.filePath !== relPath) return null;
        // The former default template was published with both LF and CRLF.
        const previousDefault=this.allowPreviousDefault&&["1faaaa20173a", "016acfec7651"].includes(raw.analysisVersion??"");
        if(this.promptVersion&&raw.analysisVersion!==this.promptVersion&&!previousDefault)return null;
        if ((lang && raw.language !== lang) || (persona && raw.persona !== persona)) return null;
        this.validateRanges(raw, read.content);
        return raw;
      }
      return null;
    } catch {
      return null;
    }
  }

  private validateRanges(analysis: DynamicFileAnalysis, content: string) {
    const lineCount = content.split(/\r\n|\n|\r/).length;
    let next = 1;
    const ids = new Set<string>();
    for (const block of analysis.blocks) {
      if (!blockSchema.safeParse(block).success || !Number.isInteger(block.startLine) || !Number.isInteger(block.endLine) ||
          block.startLine !== next || block.endLine < next || block.endLine > lineCount ||
          typeof block.id !== "string" || ids.has(block.id) || !block.explanation ||
          typeof block.explanation.summary !== "string") throw new Error("分析切块范围或解释无效");
      ids.add(block.id);
      next = block.endLine + 1;
    }
    if (next !== lineCount + 1) throw new Error("分析未覆盖完整文件");
  }

  saveDynamicAnalysis(relPath: string, analysis: DynamicFileAnalysis) {
    const read = this.scanner.readTextFile(relPath);
    if (!read || analysis.fileHash !== hashText(read.content)) throw new Error("源码已变化，丢弃过期分析结果");
    this.validateRanges(analysis, read.content);
    const p = this.getAnalysisPath(relPath);
    fs.mkdirSync(this.analysisDir, { recursive: true });
    const lines=read.content.split(/\r\n|\n|\r/);
    analysis={...analysis,analysisVersion:this.promptVersion || analysis.analysisVersion,blocks:analysis.blocks.map(block=>({...block,contentHash:hashText(lines.slice(block.startLine-1,block.endLine).join("\n"))}))};
    const serialized=JSON.stringify(analysis, (key,value)=>key==="persona"&&value==="developer"?undefined:value,2);
    atomicText(this.getAnalysisPath(relPath,analysis.language,analysis.persona),serialized);
    atomicText(p,serialized);
    if (analysis.fileMeaning) {
      this.scanner.saveCustomMeaning(relPath, analysis.fileMeaning);
    }
  }

  /**
   * Automatically re-analyze a file right after the user saves manual edits:
   * - If LLM API is configured, runs full LLM dynamic chunking + explanation refresh.
   * - Otherwise performs smart incremental block reconciliation: preserves unchanged AI blocks
   *   and refreshes changed/new blocks with up-to-date paramFlow / steps / outputFlow.
   */
  async reanalyzeAfterSave(
    relPath: string,
    lang: LangCode,
    persona: PersonaMode,
    settings: AppSettings,
    explainer: ExplainerService
  ): Promise<{ mode: "llm" | "incremental"; updatedBlocks: string[]; message: string }> {
    const read = this.scanner.readTextFile(relPath);
    if (!read) throw new Error("文件不存在或无法读取");

    // 1. Prefer full LLM dynamic re-analysis when LLM API credentials are configured
    const online=Boolean(settings.llmBaseUrl && settings.llmApiKey && ["auto","llm-api"].includes(settings.agentProvider));
    if (online) {
      const key=[relPath,lang,persona].join(":");
      const request=(this.requests.get(key)??0)+1;
      const version=this.promptVersion;
      try {
        const analysis = await this.runLlmDynamicAnalysis(relPath, read.content, lang, persona, settings);
        return {
          mode: "llm",
          updatedBlocks: analysis.blocks.map((b) => b.name),
          message: `已保存并由 AI 动态重新分析全部 ${analysis.blocks.length} 个代码块 ✓`,
        };
      } catch {
        if(this.requests.get(key)!==request||version!==this.promptVersion||this.scanner.readTextFile(relPath)?.content!==read.content)
          return {mode:"incremental",updatedBlocks:[],message:"已保存，较新的分析请求或文件版本已取代本次分析"};
        // Fall through cleanly to incremental local reconciliation
      }
    }

    // 2. Smart incremental block reconciliation: reuse unchanged cached blocks, refresh changed ones
    const previousRaw = (() => {
      const variant=this.getAnalysisPath(relPath,lang,persona);
      const legacy=variant.replace(/\.json$/,".developer.json");
      const p = fs.existsSync(variant) ? variant : lang&&persona==="developer"&&fs.existsSync(legacy)?legacy:this.getAnalysisPath(relPath);
      if (!fs.existsSync(p)) return null;
      try {
        return JSON.parse(fs.readFileSync(p, "utf-8")) as DynamicFileAnalysis;
      } catch {
        return null;
      }
    })();

    const prevByName = new Map<string, DynamicFileAnalysis["blocks"][number]>();
    if (Array.isArray(previousRaw?.blocks) && previousRaw?.filePath===relPath && (!this.promptVersion||previousRaw.analysisVersion===this.promptVersion) && previousRaw.language === lang && (previousRaw.persona??"developer") === persona) {
      for (const b of previousRaw.blocks) {
        if(blockSchema.safeParse(b).success)prevByName.set(b.name+"|"+b.contentHash,b);
      }
    }

    const freshBlocks = parseCodeBlocks(read.content, read.language, relPath);
    const freshExplanations = explainer.getExplanationsForFile(relPath, freshBlocks, lang, persona, [], null);
    const updatedBlocks: string[] = [];

    const reconciledBlocks: DynamicFileAnalysis["blocks"] = freshBlocks.map((blk) => {
      const prev = prevByName.get(blk.name+"|"+blk.contentHash);
      const freshExp = freshExplanations[blk.id];
      const prevUnchanged =
        prev &&
        prev.contentHash === blk.contentHash;

      if (prevUnchanged && prev.explanation) {
        return {
          ...prev,
          id: blk.id,
          startLine: blk.startLine,
          endLine: blk.endLine,
        };
      }

      updatedBlocks.push(blk.name);
      return {
        id: blk.id,
        kind: blk.kind,
        name: blk.name,
        startLine: blk.startLine,
        endLine: blk.endLine,
        tags: blk.tags,
        explanation: {
          title: freshExp?.title ?? blk.name,
          summary: freshExp?.summary ?? "",
          paramFlow: freshExp?.paramFlow ?? [],
          steps: freshExp?.steps ?? [],
          outputFlow: freshExp?.outputFlow ?? {
            returnType: "void",
            description: "执行完毕",
            destination: "当前作用域",
            sideEffects: ["无外部副作用"],
          },
          notes: freshExp?.notes,
        },
      };
    });

    const nextAnalysis: DynamicFileAnalysis = {
      filePath: relPath,
      fileHash: hashText(read.content),
      language: lang,
      persona,
      generatedBy: "heuristic",
      updatedAt: new Date().toISOString(),
      fileMeaning: previousRaw?.fileMeaning ?? this.scanner.getFileMeaning(relPath),
      blocks: reconciledBlocks,
    };

    this.saveDynamicAnalysis(relPath, nextAnalysis);
    return {
      mode: "incremental",
      updatedBlocks,
      message: `已保存并更新本地结构推断（AI 分析不可用，更新 ${updatedBlocks.length} 个代码块结构与传参/输出解释）✓`,
    };
  }

  buildNumberedSource(content: string): string {
    return content
      .split(/\r\n|\n|\r/)
      .map((line, i) => `L${i + 1}: ${line}`)
      .join("\n");
  }

  /**
   * Build the exact establishment prompt to hand to Antigravity, Codex, Claude Code, or an LLM API
   * for dynamic semantic chunking + crystal-clear Param/Output explanations.
   */
  buildAgentAnalysisPrompt(
    relPath: string,
    content: string,
    lang: LangCode,
    persona: PersonaMode,
    settings: AppSettings
  ): string {
    const basePrompt = this.getEffectivePrompt(settings);
    const outPath = this.getAnalysisPath(relPath);
    const langLabel =
      lang === "zh"
        ? "简体中文"
        : lang === "en"
          ? "English"
          : lang === "ja"
            ? "日本語"
            : "中英双语（中文为主，附关键英文术语）";

    return [
      basePrompt,
      "",
      "---",
      `目标文件：${relPath}`,
      `目标解释语言：${langLabel}`,
      `请将最终符合上述 JSON 格式的动态切块与深度解释结果直接写入文件：${outPath}`,
      `注意：JSON 顶层需包含 filePath="${relPath}", fileHash="${hashText(content)}", language="${lang}", generatedBy="llm", updatedAt="${new Date().toISOString()}"，以及 fileMeaning 和 blocks 数组。`,
      "",
      "带行号的源码如下：",
      "```",
      this.buildNumberedSource(content),
      "```",
    ].join("\n");
  }

  /**
   * Direct LLM API dynamic chunking & deep explanation (returns immediately & caches to .ua/ide/analysis/).
   */
  async runLlmDynamicAnalysis(
    relPath: string,
    content: string,
    lang: LangCode,
    persona: PersonaMode,
    settings: AppSettings
  ): Promise<DynamicFileAnalysis> {
    if (!settings.llmBaseUrl || !settings.llmApiKey) {
      throw new Error("未配置 LLM API（请在设置中填写 Base URL 与 API Key，或切换到 Antigravity / Codex 模式）");
    }

    const requestKey=`${relPath}:${lang}:${persona}`;
    const sequence=(this.requests.get(requestKey) ?? 0)+1;
    this.requests.set(requestKey,sequence);
    const basePrompt = this.getEffectivePrompt(settings);
    const langLabel =
      lang === "zh" ? "简体中文" : lang === "en" ? "English" : lang === "ja" ? "日本語" : "中英双语";

    const url = `${settings.llmBaseUrl.replace(/\/$/, "")}/chat/completions`;
    const resp = await fetch(url, {
      signal:AbortSignal.timeout(90000),
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${settings.llmApiKey}`,
      },
      body: JSON.stringify({
        model: settings.llmModel || "gpt-4o-mini",
        temperature: 0.15,
        response_format: { type: "json_object" },
        messages: [
          {
            role: "system",
            content: `${basePrompt}\n\nTarget output language: ${langLabel}.`,
          },
          {
            role: "user",
            content: `请对以下文件（${relPath}）进行动态语义切块，并输出详尽的传参过程、执行步骤与输出解释：\n\n${this.buildNumberedSource(content)}`,
          },
        ],
      }),
    });

    if (!resp.ok) {
      const txt = await resp.text();
      throw new Error(`LLM 动态切块失败 (HTTP ${resp.status}): ${txt.slice(0, 180)}`);
    }

    const data = (await resp.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const rawJson = data.choices?.[0]?.message?.content ?? "{}";
    const parsed = JSON.parse(rawJson) as {
      fileMeaning?: Record<string, string>;
      blocks?: DynamicFileAnalysis["blocks"];
    };

    if (!Array.isArray(parsed.blocks) || parsed.blocks.length === 0) {
      throw new Error("模型未返回有效的 blocks 切块数组");
    }

    const analysis: DynamicFileAnalysis = {
      filePath: relPath,
      fileHash: hashText(content),
      language: lang,
      persona,
      generatedBy: "llm",
      analysisAgent:"llm-api",analysisModel:settings.llmModel || "gpt-4o-mini",
      updatedAt: new Date().toISOString(),
      fileMeaning: parsed.fileMeaning,
      blocks: parsed.blocks,
    };

    if((this.promptVersion && this.promptVersion!==hashText(basePrompt)) || this.requests.get(requestKey)!==sequence) throw new Error("已有更新的分析请求，丢弃旧响应");
    this.saveDynamicAnalysis(relPath, analysis);
    return analysis;
  }
}
