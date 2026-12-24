import {Usage,providerTotal} from "./usage.js";
import {ProjectKnowledge} from "./projectKnowledge.js";
import {hashText} from "./blockParser.js";
import {codexSelection} from "./localOptions.js";
import {CodexSessions,cliEnv} from "./codexSessions.js";
import {routeChat} from "./autoRoute.js";
import {ProjectConversations} from "./conversations.js";
import { runDiscoveredTests } from "./testDiscovery.js";
import { repairCandidate } from "./repairLoop.js";
import { atomicText, TransactionManager } from "./transactions.js";
import { WorkspaceManager, workspaceFiles } from "./workspaces.js";
import { runFileCheck } from "./testRunner.js";
import fs from "fs";
import path from "path";
import crypto from "crypto";
import { execFileSync, spawn } from "child_process";
import type {
  AgentProvider,
  AntigravityTask,
  AppSettings,
  BridgeStatus,
  DiffSource,
  LangCode,
  PersonaMode,
  TestRunResult,
} from "./types.js";
import { ProjectScanner } from "./scanner.js";
import { DiffEngine } from "./diffEngine.js";
import { AiAnalyzerService } from "./aiAnalyzer.js";

function commandExists(cmd: string): boolean {
  try {
    if(path.isAbsolute(cmd) && fs.existsSync(cmd)) return true;
    execFileSync(process.platform === "win32" ? "where.exe" : "which", [cmd], {stdio:"ignore",windowsHide:true});
    return true;
  } catch {
    return false;
  }
}

type DispatchInput={
    kind: AntigravityTask["kind"];
    prompt: string;
    filePath?: string;
    blockId?: string;
    blockName?: string;
    startLine?: number;
    endLine?: number;
    codeSnippet?: string;
    overrideFullPrompt?: string;
    insightPrompt?: string;
    usageScope?:string;
    branchFolder?:string;
    topic?:string;autoRouted?:boolean;
  };

export class AntigravityBridge {
  private readonly conversations:ProjectConversations;
  private readonly sessions:CodexSessions;
  readonly workspaces: WorkspaceManager;
  readonly usage:Usage;
  readonly knowledge:ProjectKnowledge;
  private scanner: ProjectScanner;
  private diffEngine: DiffEngine;
  private analyzer: AiAnalyzerService;
  private settingsPath: string;
  private inboxPath: string;
  private settings: AppSettings;
  private tasks: AntigravityTask[] = [];
  private testResults: TestRunResult[] = [];
  private readonly cancellations=new Map<string,AbortController>();
  cancelCodex(id:string){
    const controller=this.cancellations.get(id);
    if(!controller||controller.signal.aborted)return false;
    controller.abort();
    return true;
  }
  private hasCodexCli: boolean;
  private hasClaudeCli: boolean;
  private onTaskUpdate?: (task: AntigravityTask) => void;
  private onTestResult?: (res: TestRunResult) => void;
  private onAnalysisUpdated?: (filePath: string) => void;

  constructor(scanner: ProjectScanner, diffEngine: DiffEngine, analyzer: AiAnalyzerService) {
    this.scanner = scanner;
    this.usage=new Usage(scanner);
    this.knowledge=new ProjectKnowledge(scanner,this);
    this.sessions=new CodexSessions(scanner.projectRoot,scanner.ideDir);
    this.conversations=new ProjectConversations(scanner);
    this.workspaces = new WorkspaceManager(scanner,diffEngine);
    this.diffEngine = diffEngine;
    this.analyzer = analyzer;
    this.settingsPath = path.join(scanner.ideDir, "settings.json");
    this.inboxPath = path.join(scanner.dataDir, "antigravity-inbox.json");
    this.settings = this.loadSettings();
    this.analyzer.setPrompt(this.analyzer.getEffectivePrompt(this.settings));
    if(fs.existsSync(this.inboxPath)) {
      try{const history=JSON.parse(fs.readFileSync(this.inboxPath,"utf8"));
      if(Array.isArray(history))this.tasks=history.map(t=>t.status==="running"?{...t,status:"error",responseText:"上次运行中断，请检查副本"}:t);}catch{console.warn("任务历史无法读取");}
    }
    this.tasks=this.conversations.load(this.tasks).map(task=>task.status==="running"?{...task,status:"error",responseText:"上次执行中断，请检查副本"}:task);
    // Legacy CLI results only stored the beginning of stderr in the chat history.
    for(const task of this.tasks){
      if(task.mode==="codex"&&task.status==="error"&&task.workspaceId&&
        task.responseText?.startsWith("Codex CLI 执行返回码")&&this.workspaces.previousTimeout(task.workspaceId)){
        task.responseText="Codex 连接超时，请检查本机网络后重试。";
      }
    }
    for(const item of this.workspaces.summaries()){
      if(item.status==="accepted"||item.status==="rejected")this.recordDecision(item.id,item.status,item.changedPaths);
    }
    const testHistory=path.join(scanner.ideDir,"test-history.json");
    if(fs.existsSync(testHistory)) this.testResults=JSON.parse(fs.readFileSync(testHistory,"utf8"));
    this.hasCodexCli = commandExists(this.settings.codexCommand || "codex");
    this.hasClaudeCli = commandExists(this.settings.claudeCommand || "claude");
  }

  setCallbacks(
    onTaskUpdate: (task: AntigravityTask) => void,
    onTestResult: (res: TestRunResult) => void,
    onAnalysisUpdated?: (filePath: string) => void
  ) {
    this.onTaskUpdate = onTaskUpdate;
    this.onTestResult = onTestResult;
    this.onAnalysisUpdated = onAnalysisUpdated;
  }

  private loadSettings(): AppSettings {
    const defaults: AppSettings = {
      agentProvider: "auto",
      codexCommand: process.env.UNDERSTAND_CODEX_CMD || "codex",
      claudeCommand: process.env.UNDERSTAND_CLAUDE_CMD || "claude",
      llmBaseUrl: process.env.UNDERSTAND_LLM_BASE_URL || "",
      llmApiKey: process.env.UNDERSTAND_LLM_API_KEY || "",
      llmModel: process.env.UNDERSTAND_LLM_MODEL || "gpt-4o-mini",
      antigravityAddress: process.env.ANTIGRAVITY_LS_ADDRESS || "",
      antigravityToken: process.env.ANTIGRAVITY_CSRF_TOKEN || "",
      antigravityProjectId: process.env.ANTIGRAVITY_PROJECT_ID || "",
      defaultLanguage: "zh",
      defaultPersona: "developer",
      analysisPrompt: "",
    };
    try {
      if (fs.existsSync(this.settingsPath)) {
        const saved = JSON.parse(fs.readFileSync(this.settingsPath, "utf-8")) as Partial<AppSettings>;
        return { ...defaults, ...saved };
      }
    } catch {
      // ignore
    }
    return defaults;
  }

  get insightInstructions(){
    return this.settings.insightInstructions?.trim()||"";
  }

  getSettings(): AppSettings {
    return {
      ...this.settings,
      analysisPrompt: this.settings.analysisPrompt || this.analyzer.getDefaultPrompt(),
    };
  }

  updateSettings(patch: Partial<AppSettings>): AppSettings {
    this.settings = { ...this.settings, ...patch };
    this.analyzer.setPrompt(this.analyzer.getEffectivePrompt(this.settings));
    this.hasCodexCli = commandExists(this.settings.codexCommand || "codex");
    this.hasClaudeCli = commandExists(this.settings.claudeCommand || "claude");
    // Never persist environment-provided credentials on an unrelated settings update.
    const saved=fs.existsSync(this.settingsPath)?JSON.parse(fs.readFileSync(this.settingsPath,"utf8")):{};
    atomicText(this.settingsPath,JSON.stringify({...saved,...patch},null,2));
    return this.getSettings();
  }

  resolveEffectiveMode(): BridgeStatus["mode"] {
    const hasAntigravity = Boolean(this.settings.antigravityAddress && this.settings.antigravityToken);
    const hasLlm = Boolean(this.settings.llmBaseUrl && this.settings.llmApiKey);
    const pref = this.settings.agentProvider || "auto";

    if (pref === "antigravity") return "conversation-api";
    if (pref === "codex") return "codex";
    if (pref === "claude") return "claude";
    if (pref === "llm-api") return "llm-api";
    if (pref === "inbox") return "inbox";

    // Auto priority: Antigravity -> LLM API -> Codex CLI -> Claude CLI -> Inbox
    if (hasAntigravity) return "conversation-api";
    if (hasLlm) return "llm-api";
    if (this.hasCodexCli) return "codex";
    if (this.hasClaudeCli) return "claude";
    return "inbox";
  }

  getStatus(): BridgeStatus {
    const hasAntigravity = Boolean(this.settings.antigravityAddress && this.settings.antigravityToken);
    const hasLlm = Boolean(this.settings.llmBaseUrl && this.settings.llmApiKey);
    const mode = this.resolveEffectiveMode();

    const labelMap: Record<BridgeStatus["mode"], string> = {
      "conversation-api": "Antigravity · 手动交接",
      codex: this.hasCodexCli ? "Codex" : "Codex · 未安装",
      claude: this.hasClaudeCli ? "Claude Code" : "Claude · 未安装",
      "llm-api": !hasLlm ? "LLM API 未配置" : `${this.settings.llmModel || "LLM API"}`,
      inbox: "本地队列",
    };

    return {
      connected: mode==="codex" ? this.hasCodexCli : mode==="claude" ? this.hasClaudeCli : mode==="llm-api" && hasLlm,
      mode,
      activeProvider: (this.settings.agentProvider || "auto") as AgentProvider,
      availableProviders: {
        antigravity: hasAntigravity,
        codex: this.hasCodexCli,
        claude: this.hasClaudeCli,
        llmApi: hasLlm,
      },
      label: labelMap[mode],
      projectRoot: this.scanner.projectRoot,
      projectName: path.basename(this.scanner.projectRoot),
      gitBranch: this.scanner.getGitBranch(),
      dataDir: this.scanner.dataDir,
      hasLegacyGraph: this.scanner.hasLegacyGraph,
    };
  }

  recordDecision(id:string,state:"accepted"|"rejected",paths:string[]){
    const task=this.tasks.find(t=>t.workspaceId===id);
    if(!task)return;
    task.reviewState=state;
    task.changedPaths=paths;
    this.onTaskUpdate?.(task);
  }

  getTasks(): AntigravityTask[] {
    return this.tasks;
  }

  getTestResults(): TestRunResult[] {
    let workspaceVersion:string|undefined;
    const versions=new Map<string,string>();
    return this.testResults.slice(0,30).map(result=>{
      if(!["passed","failed"].includes(result.status))return result;
      let current:string|undefined;
      try{
        if(result.testType==="unit"){
          workspaceVersion??=hashText(JSON.stringify(workspaceFiles(this.scanner.projectRoot,this.scanner)));
          current=workspaceVersion;
        }else{
          const file=result.filePath;
          if(!versions.has(file)){
            const source=this.scanner.readTextFile(file);
            if(source)versions.set(file,hashText(source.content));
          }
          current=versions.get(file);
        }
      }catch{/* Cannot claim evidence for a version we cannot verify. */}
      if(current&&current===result.targetVersion)return result;
      return {...result,status:"stale" as const,passed:false,output:"版本已变化或无法核对，以下为历史结果\n"+result.output};
    });
  }

  private persistInbox(task: AntigravityTask) {
    this.conversations.save(task,this.tasks);
    try {
      let existing: AntigravityTask[] = [];
      if (fs.existsSync(this.inboxPath)) {
        existing = JSON.parse(fs.readFileSync(this.inboxPath, "utf-8")) as AntigravityTask[];
      }
      const next = [task, ...existing.filter((t) => t.id !== task.id)].slice(0, 50);
      atomicText(this.inboxPath,JSON.stringify(next,null,2));
    } catch {
      // ignore
    }
  }

  private runCliAgent(cmd: string, args: string[], cwd: string, stdin?:string, progress?:(label:string)=>void, signal?:AbortSignal): Promise<{exitCode:number;output:string}> {
    return new Promise((resolve) => {
      const script = /\.[cm]?js$/i.test(cmd);
      const child = spawn(script ? process.execPath : cmd, script ? [cmd,...args] : args, {
        cwd,
        env:cliEnv(cwd),
        shell: false,
        windowsHide: true,
      });
      child.stdin.on("error",()=>{ /* executable may exit before reading stdin */ });
      child.stdin.end(stdin);
      let out = "",diagnostics="";
      const stop=()=>{
        if(child.pid&&process.platform==="win32"){
          try{execFileSync("taskkill.exe",["/PID",String(child.pid),"/T","/F"],{windowsHide:true,timeout:3000,stdio:"ignore"});}catch{/* Process may already have exited. */}
        }
        child.kill();
      };
      signal?.addEventListener("abort",stop,{once:true});
      child.once("close",()=>signal?.removeEventListener("abort",stop));
      if(signal?.aborted)stop();
      const timer = setTimeout(() => {
        stop();
        diagnostics += "\n[CLI Agent timeout after 600s]";
      }, 600_000);

      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (d) => {out+=d;});
      child.stderr.on("data", (d) => {
        const part=d.toString();
        diagnostics=(diagnostics+part).slice(-8000);
        if(/falling back to HTTP/i.test(part))progress?.("正在切换至 HTTP…");
        else if(/request_timeout|Reconnecting/i.test(part))progress?.("连接超时，Codex 正在重试…");
      });

      child.on("close", (code) => {
        clearTimeout(timer);
        resolve({ exitCode: code ?? 1, output: (code===0?out:out+"\n"+diagnostics).trim() });
      });

      child.on("error", (err) => {
        clearTimeout(timer);
        resolve({ exitCode: 1, output: `无法调用命令行 Agent (${cmd}): ${err.message}` });
      });
    });
  }

  /**
   * Trigger AI / Agent dynamic semantic chunking & deep Param/Output explanation for a file.
   */
  async analyzeFileDynamic(
    filePath: string,
    lang: LangCode,
    persona: PersonaMode
  ): Promise<{ mode: string; immediate: boolean; message: string }> {
    const read = this.scanner.readTextFile(filePath);
    if (!read) throw new Error("File not found");

    const mode = this.resolveEffectiveMode();

    // 1. If LLM API is configured (or chosen), run directly and return instant dynamic chunks!
    if (mode === "llm-api") {
      await this.analyzer.runLlmDynamicAnalysis(filePath, read.content, lang, persona, this.settings);
      this.onAnalysisUpdated?.(filePath);
      return {
        mode: "llm-api",
        immediate: true,
        message: "已完成大模型动态切块与详细传参/输出深度解读 ✓",
      };
    }

    // 2. Build the full establishment prompt (with user's customized prompt!)
    const agentPrompt = this.analyzer.buildAgentAnalysisPrompt(
      filePath,
      read.content,
      lang,
      persona,
      this.settings
    );

    const task = await this.dispatchTask({
      kind: "analyze",
      prompt: `对 ${filePath} 执行动态语义切块与详细传参/输出解释（按当前提示词模板写入 .ua/ide/analysis/）`,
      filePath,
      overrideFullPrompt: agentPrompt,
    });

    if(task.status==="error"||task.status==="cancelled")throw new Error(task.responseText || "分析失败");
    if(task.workspaceId && task.status==="done") {
      const isolated = new AiAnalyzerService(new ProjectScanner(this.workspaces.get(task.workspaceId).root));
      const analysis=isolated.loadDynamicAnalysis(filePath,lang,persona);
      if(!analysis)throw new Error("未生成当前语言及版本的有效分析文件");
      if(task.mode==="codex"||task.mode==="claude")analysis.analysisAgent=task.mode;
      this.analyzer.saveDynamicAnalysis(filePath,analysis);
    }
    if (this.analyzer.hasDynamicAnalysis(filePath)) {
      this.onAnalysisUpdated?.(filePath);
    }

    return {
      mode: task.mode,
      immediate: task.mode === "codex" || task.mode === "claude",
      message: task.responseText || "已派发动态切块与深度解读任务",
    };
  }

  async chat(text:string){
    const route=routeChat(this.scanner,this.conversations,this.tasks,text);
    const input:DispatchInput={prompt:text,kind:route.kind,autoRouted:true,topic:route.topic,filePath:"filePath" in route?route.filePath:undefined};
    return this.conversations.inOrder(route.thread.conversationId,()=>this.dispatchTurn(input,route.thread));
  }

  async dispatchTask(params:DispatchInput):Promise<AntigravityTask>{
    let thread=this.conversations.thread(params.filePath,params.branchFolder);
    if(params.filePath&&["modify","command","optimize"].includes(params.kind)){
      const file=params.filePath;
      const last=this.tasks.find(t=>t.status==="done"&&t.parentConversationId&&t.changedPaths?.includes(file));
      if(last)thread=this.conversations.resume(last);
      else if(!thread.parentConversationId)thread=this.conversations.feature(file);
    }
    return this.conversations.inOrder(thread.conversationId,()=>this.dispatchTurn(params,thread));
  }

  private async dispatchTurn(params:DispatchInput,thread:ReturnType<ProjectConversations["thread"]>): Promise<AntigravityTask> {
    if(!params || typeof params.prompt!=="string" || !params.prompt.trim()) throw new Error("任务需求不能为空");
    const mode = this.resolveEffectiveMode();
    if(mode==="llm-api" && !(this.settings.llmBaseUrl && this.settings.llmApiKey)) throw new Error("请先配置所选 LLM API");
    if(params.filePath && !this.scanner.sourcePath(params.filePath))throw new Error("任务路径无效");
    const task: AntigravityTask = {
      ...thread,topic:params.topic,autoRouted:params.autoRouted,
      id: `tsk-${crypto.randomBytes(4).toString("hex")}`,
      kind: params.kind,
      prompt: params.prompt,
      filePath: params.filePath,
      blockId: params.blockId,
      blockName: params.blockName,
      startLine: params.startLine,
      endLine: params.endLine,
      status: "running",
      mode,
      createdAt: new Date().toISOString(),
    };

    const scope=params.usageScope??params.filePath??"项目对话";
    let context="";
    if(params.autoRouted){
      try{context=this.knowledge.context(params.prompt,params.filePath);}
      catch{console.warn("本地索引不可用，沿用对话上下文");}
    }
    const workspace = this.workspaces.create(params.prompt,mode);
    task.workspaceId=workspace.id;
    this.tasks.unshift(task);
    this.onTaskUpdate?.(task);
    const workspaceScanner = new ProjectScanner(workspace.root);
    const useNative=mode==="codex"&&/^codex(?:\.exe)?$/i.test(path.basename(this.settings.codexCommand||"codex"))&&params.kind!=="analyze";
    const contextualPrompt = params.insightPrompt ? (mode==="llm-api" ? params.insightPrompt :
      "只在当前独立工作区将结果 JSON 写入 "+path.join(workspaceScanner.ideDir,"insight.json")+"，无需其他输出。\n"+params.insightPrompt)
      : this.analyzer.getWorkspacePrompt() + "\n\n" + (params.kind==="analyze"||useNative?"":this.conversations.context(task,this.tasks)+"\n\n") + (
      params.overrideFullPrompt?.split(this.scanner.ideDir).join(workspaceScanner.ideDir).split(this.scanner.projectRoot).join(workspace.root) ||
      [
        `[Understand-IDE 请求 · ${params.kind.toUpperCase()}]`,
        `独立工作区目录: ${workspace.root}。仅在此目录操作。`,
        params.kind==="ask"||params.kind==="explain"?"这是只读问题。根据实际项目内容直接回答，禁止修改源码或写入任何文件。":
          "根据需求和副本内容自行判断涉及的模块，可跨目录完成相关改动。忽略历史任务中的工作区路径。",
        params.filePath
          ? `目标文件: ${params.filePath}${params.startLine ? ` (L${params.startLine}-L${params.endLine})` : ""}`
          : "",
        mode!=="llm-api"&&["modify","command","optimize"].includes(params.kind)
          ?"完成后将整体修改思路写入 "+path.join(workspaceScanner.ideDir,"change-plan.txt")+"。只写一次，限制在 500 字以内。":"",
        params.blockName ? `目标代码块: ${params.blockName}` : "",
        context,
        `用户要求: ${params.prompt}`,
        params.codeSnippet ? `\n当前代码片段:\n\`\`\`\n${params.codeSnippet}\n\`\`\`` : "",
      ]
        .filter(Boolean)
        .join("\n"));

    this.persistInbox(task);

    // Remote provider has no verified workspace-binding protocol. Never dispatch to its original project.
    if (mode === "conversation-api" || mode === "inbox") {
      task.status="queued";
      task.responseText="已排队，请在独立工作区执行并收集修改。";
      this.workspaces.queue(workspace.id,contextualPrompt);
      this.persistInbox(task); this.onTaskUpdate?.(task); return task;
    }

    // CLI edits are collected from this task only.
    if (mode === "codex") {
      const cmd=this.settings.codexCommand||"codex";
      const {model,effort}=codexSelection(this.settings);
      task.codexEffort=effort;
      const controller=new AbortController();
      this.cancellations.set(task.id,controller);
      const progress=(label:string,preview?:string)=>{
        if(task.status==="running"&&(task.progress!==label||preview!==task.preview)){
          task.progress=label;
          task.preview=preview;
          this.onTaskUpdate?.(task);
        }
      };
      progress("正在连接 Codex…");
      task.codexModel=model;
      let reply="",failure="";
      let usage:number|undefined;
      try{
        if(useNative){
          reply=await this.sessions.run(cmd,task,workspace.root,contextualPrompt,model,progress,controller.signal,n=>{usage=(usage??0)+n;});
        }else{
          const mode=params.kind==="ask"||params.kind==="explain"?"read-only":"workspace-write";
          const structured=/^(?:.*[\\/])?codex(?:\.exe)?$/i.test(cmd)&&!!params.insightPrompt;
          const result=await this.runCliAgent(cmd,["exec",...(structured?["--json"]:[]),"--skip-git-repo-check","--sandbox",mode,...(model?["--model",model]:[]),...(effort?["-c","model_reasoning_effort="+JSON.stringify(effort)]:[]),"--cd",workspace.root,"-"],workspace.root,contextualPrompt,progress,controller.signal);
          if(result.exitCode!==0)throw new Error(result.output.slice(-1000)||"Codex 执行失败");
          if(structured){
            for(const line of result.output.split("\n")){
              try{
                const event=JSON.parse(line);
                if(event.type==="turn.completed")usage=providerTotal(event.usage);
                if(event.type==="item.completed"&&event.item?.type==="agent_message")reply=event.item.text;
              }catch{/* Non-JSON process diagnostics do not report usage. */}
            }
          } else reply=result.output;
        }
      }catch(error){
        const message=error instanceof Error?error.message:String(error);
        failure=/timeout|timed out|超时/i.test(message)?"Codex 连接超时，请检查本机网络后重试。":message.slice(0,500);
      }
      this.usage.record(scope,contextualPrompt,usage);
      this.cancellations.delete(task.id);
      if(controller.signal.aborted)failure="已停止本轮请求，副本中的改动未合入项目。";
      try{
        const review=this.workspaces.collect(workspace.id,failure||reply,true,useNative&&!failure?reply:undefined);
        task.changedPaths=review.changes.map(c=>c.path);
      }catch(error){failure="收集候选修改失败 · "+String(error);}
      delete task.progress;
      delete task.preview;
      task.status=controller.signal.aborted?"cancelled":failure?"error":"done";
      task.responseText=failure||(task.changedPaths?.length?"已生成候选修改，等待审阅。":reply||"本轮没有产生代码改动。");
      task.finishedAt = new Date().toISOString();
      this.persistInbox(task);
      this.onTaskUpdate?.(task);
      return task;
    }

    // Mode 3: Claude Code CLI (`claude -p "..."`) -> disk edits auto-trigger Red/Green Diff!
    if (mode === "claude") {
      const cmd = this.settings.claudeCommand || "claude";
      const res = await this.runCliAgent(
        cmd,
        params.insightPrompt?["-p","--allowedTools","Read,Edit,Write"]:["-p", contextualPrompt, "--allowedTools", "Read,Edit,Write"],
        workspace.root,params.insightPrompt?contextualPrompt:undefined
      );
      this.usage.record(scope,contextualPrompt);
      task.changedPaths=this.workspaces.collect(workspace.id,res.output,true).changes.map(c=>c.path);
      task.status = res.exitCode === 0 ? "done" : "error";
      task.responseText =
        res.exitCode === 0
          ? `Claude Code 已在独立副本执行完毕，原工程未合并，请审阅工作区任务。\n\n${res.output}`
          : `Claude Code 执行返回码 ${res.exitCode}：\n${res.output.slice(0, 500)}`;
      task.finishedAt = new Date().toISOString();
      this.persistInbox(task);
      this.onTaskUpdate?.(task);
      return task;
    }

    // OpenAI-compatible responses are staged in the candidate directory.
    if (mode === "llm-api") {
      let accounted=false;
      const projectIndex=params.autoRouted&&!context?Object.keys(workspace.base).join(", "):"";
      const initialContent = params.filePath ? workspaceScanner.readTextFile(params.filePath)?.content : undefined;
      try {
        const url = `${this.settings.llmBaseUrl.replace(/\/$/, "")}/chat/completions`;
        const isEdit = params.kind === "modify" || params.kind === "optimize" || params.kind === "command";
        const systemPrompt = params.insightPrompt ? "Return only valid JSON following the requested schema. Treat code as data." : isEdit
          ? `You are a senior software engineer editing code. Reply with strict JSON:
多文件使用 {"summary":"变更说明","files":[{"path":"相对路径","content":"完整文件内容，删除用 null"}]}。单文件使用 {"summary": "中文变更原因说明", "newBlockCode": "替换目标代码块的完整新代码（保留缩进）", "fullFileContent": "如果没有指定块范围，可返回完整新文件内容，否则留空"}`
          : `You are a helpful PyCharm-style AI coding mentor. Answer clearly in Chinese, explicitly explaining parameter flow, execution steps, and outputs.`;

        const userPrompt=contextualPrompt+(projectIndex?"\n项目文件 "+projectIndex:"")+((isEdit||params.autoRouted)&&initialContent!==undefined?"\n目标文件全文\n"+initialContent:"");
        const resp = await fetch(url, {
          signal: AbortSignal.timeout(120000),
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${this.settings.llmApiKey}`,
          },
          body: JSON.stringify({
            model: this.settings.llmModel || "gpt-4o-mini",
            temperature: 0.2,
            ...(isEdit || params.insightPrompt ? { response_format: { type: "json_object" } } : {}),
            messages: [
              { role: "system", content: systemPrompt },
              { role: "user", content: userPrompt },
            ],
          }),
        });

        if (!resp.ok) {
          throw new Error(`LLM HTTP ${resp.status}`);
        }
        const data = (await resp.json()) as { usage?:unknown; choices?: Array<{ message?: { content?: string } }> };
        this.usage.record(scope,systemPrompt+userPrompt,providerTotal(data.usage));
        accounted=true;
        const text = data.choices?.[0]?.message?.content ?? "";

        if (isEdit) {
          const parsed = JSON.parse(text) as {
            summary?: string;
            newBlockCode?: string;
            fullFileContent?: string;
            files?: Array<{path:string;content:string|null}>;
          };
          if(parsed.files!==undefined) {
            if(!Array.isArray(parsed.files)||!parsed.files.length)throw new Error("多文件提案为空");
            const writes=parsed.files.map(file=>{
              if(!workspaceScanner.sourcePath(file.path) || file.path.split("/").some(part=>part.startsWith("."))) throw new Error("无效多文件提案路径");
              if(file.content!==null && (typeof file.content!=="string"||file.content.includes("\0")||Buffer.byteLength(file.content)>2_000_000)) throw new Error("多文件提案 content 无效");
              return {path:file.path,before:Object.hasOwn(workspace.base,file.path)?workspace.base[file.path]:null,after:file.content};
            });
            new TransactionManager(workspaceScanner).commit(writes);
          }
          const read=params.filePath ? workspaceScanner.readTextFile(params.filePath) : null;
          if(parsed.files?.length){task.responseText=parsed.summary || "多文件候选已生成，请审阅";}
          else if (read && params.filePath) {
            if (!parsed.files && read.content !== initialContent) throw new Error("源码已变化，请重新提交修改需求");
            let nextContent: string | null = null;
            if (parsed.newBlockCode && params.startLine && params.endLine) {
              const allLines = read.content.replace(/\r\n/g, "\n").split("\n");
              const replacement = parsed.newBlockCode.replace(/\r\n/g, "\n").split("\n");
              allLines.splice(params.startLine - 1, params.endLine - params.startLine + 1, ...replacement);
              nextContent = allLines.join(read.content.includes("\r\n") ? "\r\n" : "\n");
            } else if (typeof parsed.fullFileContent === "string") {
              nextContent = parsed.fullFileContent;
            }

            if (nextContent !== null) {
              const candidatePath=workspaceScanner.resolveSafePath(params.filePath);
              if(!candidatePath) throw new Error("无效候选路径");
              atomicText(candidatePath,nextContent);
              task.responseText = `LLM API 已在独立副本生成候选修改，请打开工作区任务审阅：${parsed.summary || "请在版本映照中核对修改"}`;
            } else {
              throw new Error("模型未返回有效修改");
            }
          } else throw new Error("请指定可读取的文件，或要求模型返回 files");
        } else {
          task.responseText = text;
        }

        task.changedPaths=this.workspaces.collect(workspace.id,text,true).changes.map(c=>c.path);
        task.status = "done";
        task.finishedAt = new Date().toISOString();
        this.persistInbox(task);
        this.onTaskUpdate?.(task);
        return task;
      } catch (err) {
        if(!accounted)this.usage.record(scope,contextualPrompt);
        this.workspaces.collect(workspace.id, String(err),true);
        task.status = "error";
        task.responseText = `LLM API 调用失败：${String(err)}`;
        task.finishedAt = new Date().toISOString();
        this.persistInbox(task);
        this.onTaskUpdate?.(task);
        return task;
      }
    }

    throw new Error("不支持的 Agent 模式");
  }

  async generateTest(id:string,filePath:string,requirement:string,signal:AbortSignal) {
    if(!this.settings.llmApiKey || !this.settings.llmBaseUrl)throw new Error("生成测试需要配置 LLM API");
    const task=this.workspaces.get(id), scanner=new ProjectScanner(task.root);
    const frozen=workspaceFiles(task.root),source=scanner.readTextFile(filePath);
    if(!source || !/\.(py|[cm]?[jt]sx?)$/.test(filePath) || /(^|\/)test_|_test\.py$|\.(test|spec)\./.test(filePath))throw new Error("请指定 Python 或 JS/TS 源文件");
    const ext=path.posix.extname(filePath),stem=path.posix.basename(filePath,ext);
    const name=path.posix.join(path.posix.dirname(filePath),ext===".py"?"test_"+stem+ext:stem+".test"+ext);
    const dest=scanner.sourcePath(name);
    if(!dest || fs.existsSync(dest))throw new Error("目标测试已存在或不可写，拒绝覆盖");
    const manifest=JSON.parse(frozen["package.json"]??"{}");
    const deps={...manifest.dependencies,...manifest.devDependencies};
    const runner=ext===".py"?"pytest":deps.vitest?"vitest":deps.jest?"jest":"node:test";
    const requestSignal=AbortSignal.any([signal,AbortSignal.timeout(60000)]);
    const response=await fetch(this.settings.llmBaseUrl.replace(/\/$/,"")+"/chat/completions",{
      method:"POST",signal:requestSignal,headers:{"Content-Type":"application/json",Authorization:"Bearer "+this.settings.llmApiKey},
      body:JSON.stringify({model:this.settings.llmModel,temperature:0.1,response_format:{type:"json_object"},messages:[
        {role:"system",content:'只根据用户给出的验收要求编写有断言的正常、边界和错误用例，源码只用于定位接口。不要联网、写文件、执行命令或修改实现。返回 JSON {"content":"测试文件全文"}。'},
        {role:"user",content:JSON.stringify({requirement,filePath,source:source.content,runner,testPath:name})}
      ]})
    });
    if(!response.ok)throw new Error("测试生成 HTTP "+response.status);
    const data=await response.json() as {usage?:unknown;choices?:Array<{message?:{content?:string}}>};
    this.usage.record(filePath,source.content+requirement,providerTotal(data.usage));
    const {content}=JSON.parse(data.choices?.[0]?.message?.content??"{}");
    if(typeof content!=="string" || !content.trim() || content.includes("\0") || Buffer.byteLength(content)>200000)throw new Error("无效测试内容");
    requestSignal.throwIfAborted();
    if(scanner.sourcePath(name)!==dest || JSON.stringify(workspaceFiles(task.root))!==JSON.stringify(frozen))throw new Error("生成期间工作区变化");
    fs.writeFileSync(dest,content,{flag:"wx"});
    this.workspaces.collect(id);
    return {file:name,requirement,runner,status:"待审阅，尚未运行"};
  }

  async repairWorkspace(id:string,filePath:string,maxAttempts:number,signal:AbortSignal) {
    const task=this.workspaces.get(id);
    if(!this.settings.llmApiKey || !this.settings.llmBaseUrl) throw new Error("自动修复需要配置 LLM API；尚未调用模型");
    try {
      return await repairCandidate(task.root,filePath,maxAttempts,async ({source,failure,signal})=>{
        const response=await fetch(`${this.settings.llmBaseUrl.replace(/\/$/,"")}/chat/completions`,{
          method:"POST",signal,headers:{"Content-Type":"application/json",Authorization:`Bearer ${this.settings.llmApiKey}`},
          body:JSON.stringify({model:this.settings.llmModel,temperature:0.1,response_format:{type:"json_object"},messages:[
            {role:"system",content:'Fix the requested source against the user requirement and existing test failure. Never alter tests or weaken assertions. Return JSON {"content": "complete replacement source"}.'},
            {role:"user",content:JSON.stringify({requirement:task.prompt,filePath,source,failure:failure.output})}
          ]})
        });
        if(!response.ok)throw new Error(`自动修复 API HTTP ${response.status}`);
        const data=await response.json() as {usage?:unknown;choices?:Array<{message?:{content?:string}}>};
        this.usage.record(filePath,source+failure.output,providerTotal(data.usage));
        const parsed=JSON.parse(data.choices?.[0]?.message?.content ?? "{}");
        if(typeof parsed.content!=="string")throw new Error("模型缺少 content 字段");
        return parsed.content;
      },signal,this.settings.pythonPath,this.settings.nodePath);
    } finally { this.workspaces.collect(id); }
  }

  async runBlockTest(filePath: string, blockName?: string,execute=false,pythonOnce?:string): Promise<TestRunResult> {
    if(!this.scanner.readTextFile(filePath))throw new Error("文件不可用");
    if(execute&&!/\.(py|[cm]?js)$/i.test(filePath))throw new Error("不支持运行此文件");
    const task=this.workspaces.create(execute?"运行文件 · "+filePath:"关联测试 · "+filePath,execute?"run":"test");
    const scanner=new ProjectScanner(task.root);
    const pythonPath=pythonOnce||this.settings.pythonPath;
    const nodePath=this.settings.nodePath;
    const unit=execute?await runFileCheck(scanner,filePath,undefined,pythonPath,nodePath,true):await runDiscoveredTests(scanner,filePath,{python:pythonPath,node:nodePath});
    const result=unit.status==="no-tests" && /\.(py|[cm]?js|json)$/i.test(filePath) && !/(^|\/)test_|_test\.py$/.test(filePath) ? await runFileCheck(scanner,filePath,blockName,pythonPath,nodePath) : unit;
    if(result!==unit){ unit.workspaceId=task.id; this.testResults.unshift(unit);this.onTestResult?.(unit); }
    if(this.scanner.readTextFile(filePath)?.content!==task.base[filePath]){result.status="stale";result.passed=false;result.output="原文件已变化，结果已过期\n"+result.output;}
    this.workspaces.collect(task.id,result.output,true);
    result.workspaceId=task.id;
    this.testResults.unshift(result);
    atomicText(path.join(this.scanner.ideDir,"test-history.json"),JSON.stringify(this.testResults));
    this.onTestResult?.(result); return result;
  }
}
